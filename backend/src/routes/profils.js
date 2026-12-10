const express = require('express');
const { getDb } = require('../db/connection');
const { auth, requireRole } = require('../middleware/auth');
const { ROLES, ROLE_LABELS } = require('../config');
const { CATALOGUE, normaliser, permissionsRole, resoudreDroits } = require('../permissions');

const router = express.Router();

/* ===== PROFILS PERSONNALISÉS (Administrateur) =====
   Un profil = un nom + une description + des PRIVILÈGES hérités d'un rôle de
   base. Le code du profil est stocké dans users.role ; le middleware le résout
   vers le rôle de base pour tous les contrôles d'accès. Le PÉRIMÈTRE est celui
   du rôle de base, appliqué au pôle / à l'ENO affectés au compte. */

const slug = (s) => 'PROFIL_' + String(s).toUpperCase()
  .normalize('NFD').replace(/[̀-ͯ]/g, '')
  .replace(/[^A-Z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40);

/* Droits d'un profil (RBAC) :
   - permissions absentes / null : droits hérités du rôle de base (fonctionnement d'origine) ;
   - permissions = liste : seules ces permissions comptent. Le rôle choisi comme modèle est
     gardé dans modele_role ; base_role devient ETUDIANT (simple lecture du planning), pour
     qu'un retour à une version antérieure du portail ne donne jamais plus de droits. */
const PERIMETRES = ['POLE', 'TOUS'];
function droitsDemandes(body, prev = {}) {
  if (body.permissions === undefined) {
    // Seul un profil hérité change de rôle de base ; celui à permissions propres le garde.
    return { permissions: prev.permissions ?? null, perimetre: prev.perimetre ?? null, modele_role: prev.modele_role ?? null,
      base_role: prev.permissions != null ? prev.base_role : (body.base_role || prev.base_role) };
  }
  if (body.permissions === null) {
    return { permissions: null, perimetre: null, modele_role: null, base_role: body.base_role || prev.modele_role || prev.base_role };
  }
  return { permissions: JSON.stringify(normaliser(body.permissions)),
    perimetre: PERIMETRES.includes(body.perimetre) ? body.perimetre : (prev.perimetre || 'POLE'),
    modele_role: ROLES.includes(body.base_role) ? body.base_role : (prev.modele_role || null), base_role: 'ETUDIANT' };
}

// GET /api/profils/catalogue — permissions existantes et droits de chaque rôle (ADMIN)
router.get('/catalogue', auth, requireRole('ADMIN_PORTAIL'), (req, res) => {
  res.json({
    modules: CATALOGUE.map(m => ({ module: m.module, label: m.label, permissions: m.permissions.map(([code, label]) => ({ code, label })) })),
    roles: ROLES.map(r => ({ role: r, label: ROLE_LABELS[r] || r, permissions: permissionsRole(r) })),
  });
});

// GET /api/profils — liste (tous les connectés : nécessaire aux libellés)
router.get('/', auth, (req, res) => {
  const db = getDb();
  const profils = db.prepare(`
    SELECT p.*, (SELECT COUNT(*) FROM users u WHERE u.role = p.code AND u.actif = 1) as nb_utilisateurs
    FROM profils p ORDER BY p.nom
  `).all();
  res.json(profils.map(p => {
    const perso = p.permissions !== null;
    const base = perso ? (p.modele_role || p.base_role) : p.base_role;
    return { ...p, perso, base_role: base, base_role_label: ROLE_LABELS[base] || base,
      permissions: perso ? [...resoudreDroits(db, { role: p.code }, true).permissions] : null };
  }));
});

// POST /api/profils — création (ADMIN uniquement)
router.post('/', auth, requireRole('ADMIN_PORTAIL'), (req, res) => {
  const { nom, description, base_role, permissions } = req.body;
  if (!nom?.trim()) return res.status(400).json({ error: 'Nom du profil requis' });
  if (!ROLES.includes(base_role)) return res.status(400).json({ error: 'Rôle de base invalide' });
  if (Array.isArray(permissions) && !normaliser(permissions).length) return res.status(400).json({ error: 'Cochez au moins une permission' });
  const db = getDb();
  const d = droitsDemandes(req.body);
  const code = slug(nom);
  try {
    const r = db.prepare('INSERT INTO profils (code, nom, description, base_role, permissions, perimetre, modele_role, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(code, nom.trim(), description?.trim() || null, d.base_role, d.permissions, d.perimetre, d.modele_role, req.user.id);
    db.prepare('INSERT INTO audit_logs (user_id, action, module, detail) VALUES (?, ?, ?, ?)')
      .run(req.user.id, 'CREATE_PROFIL', 'PROFILS', `${nom} (${d.permissions ? `permissions : ${JSON.parse(d.permissions).join(', ')} ; périmètre ${d.perimetre}` : `privilèges : ${base_role}`})`);
    res.status(201).json(db.prepare('SELECT * FROM profils WHERE id = ?').get(r.lastInsertRowid));
  } catch (e) {
    if (String(e.message).includes('UNIQUE')) return res.status(409).json({ error: 'Un profil avec un nom équivalent existe déjà' });
    throw e;
  }
});

// PUT /api/profils/:id — édition (ADMIN) : nom, description, privilèges, actif
// (le code ne change pas : les comptes existants restent rattachés)
router.put('/:id', auth, requireRole('ADMIN_PORTAIL'), (req, res) => {
  const db = getDb();
  const p = db.prepare('SELECT * FROM profils WHERE id = ?').get(req.params.id);
  if (!p) return res.status(404).json({ error: 'Profil introuvable' });
  const { nom, description, base_role, actif } = req.body;
  if (base_role !== undefined && !ROLES.includes(base_role)) {
    return res.status(400).json({ error: 'Rôle de base invalide' });
  }
  if (Array.isArray(req.body.permissions) && !normaliser(req.body.permissions).length) {
    return res.status(400).json({ error: 'Cochez au moins une permission' });
  }
  const d = droitsDemandes(req.body, p);
  db.prepare('UPDATE profils SET nom = ?, description = ?, base_role = ?, actif = ?, permissions = ?, perimetre = ?, modele_role = ? WHERE id = ?')
    .run(nom?.trim() || p.nom, description !== undefined ? (description?.trim() || null) : p.description,
      d.base_role, actif !== undefined ? (actif ? 1 : 0) : p.actif, d.permissions, d.perimetre, d.modele_role, p.id);
  db.prepare('INSERT INTO audit_logs (user_id, action, module, detail) VALUES (?, ?, ?, ?)')
    .run(req.user.id, 'UPDATE_PROFIL', 'PROFILS', `${p.nom}${d.permissions !== p.permissions ? ` (permissions : ${d.permissions ? JSON.parse(d.permissions).join(', ') : `rôle ${d.base_role}`})` : d.base_role !== p.base_role ? ` (privilèges ${p.base_role} → ${d.base_role})` : ''}`);
  res.json(db.prepare('SELECT * FROM profils WHERE id = ?').get(p.id));
});

// DELETE /api/profils/:id — suppression (ADMIN) : refusée si des comptes l'utilisent
router.delete('/:id', auth, requireRole('ADMIN_PORTAIL'), (req, res) => {
  const db = getDb();
  const p = db.prepare('SELECT * FROM profils WHERE id = ?').get(req.params.id);
  if (!p) return res.status(404).json({ error: 'Profil introuvable' });
  const n = db.prepare('SELECT COUNT(*) as c FROM users WHERE role = ? AND supprime_le IS NULL').get(p.code).c;
  if (n > 0) return res.status(409).json({ error: `Impossible : ${n} compte(s) utilisent ce profil. Réaffectez-les d'abord.` });
  db.prepare('DELETE FROM profils WHERE id = ?').run(p.id);
  db.prepare('INSERT INTO audit_logs (user_id, action, module, detail) VALUES (?, ?, ?, ?)')
    .run(req.user.id, 'DELETE_PROFIL', 'PROFILS', p.nom);
  res.json({ message: 'Profil supprimé' });
});

module.exports = { router };
