const express = require('express');
const { getDb } = require('../db/connection');
const { auth, requireRole } = require('../middleware/auth');
const { ROLES, ROLE_LABELS } = require('../config');
const { CATALOGUE, ROLES_VERROUILLES, normaliser, permissionsRole, droitsRole, resoudreDroits } = require('../permissions');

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
  const db = getDb();
  // Comptes concernés par un rôle : ceux qui le portent + ceux d'un profil qui en hérite
  const nb = db.prepare(`SELECT COUNT(*) c FROM users u WHERE u.actif = 1 AND u.supprime_le IS NULL
    AND (u.role = ? OR u.role IN (SELECT code FROM profils WHERE permissions IS NULL AND base_role = ?))`);
  res.json({
    modules: CATALOGUE.map(m => ({ module: m.module, label: m.label, permissions: m.permissions.map(([code, label]) => ({ code, label })) })),
    roles: ROLES.map(r => {
      const d = droitsRole(db, r);
      return { role: r, label: ROLE_LABELS[r] || r, permissions: d.permissions, origine: d.origine, modifie: d.modifie,
        verrouille: ROLES_VERROUILLES.includes(r), nb_utilisateurs: nb.get(r, r).c };
    }),
    historique: db.prepare(`SELECT a.id, a.detail, a.created_at, u.prenom, u.nom FROM audit_logs a
      LEFT JOIN users u ON u.id = a.user_id WHERE a.module = 'ROLES' ORDER BY a.id DESC LIMIT 30`).all(),
  });
});

// PUT /api/profils/roles/:role — permissions d'un rôle standard (ADMIN).
// { permissions: [...] } les remplace ; { permissions: null } rétablit les droits d'origine.
router.put('/roles/:role', auth, requireRole('ADMIN_PORTAIL'), (req, res) => {
  const { role } = req.params;
  const { permissions } = req.body;
  if (!ROLES.includes(role)) return res.status(404).json({ error: 'Rôle inconnu' });
  if (ROLES_VERROUILLES.includes(role)) return res.status(403).json({ error: 'Ce rôle est verrouillé : ses droits ne se modifient pas.' });
  if (permissions !== null && !Array.isArray(permissions)) return res.status(400).json({ error: 'Liste de permissions attendue' });
  const origine = permissionsRole(role);
  const liste = permissions === null ? origine : normaliser(permissions);
  if (!liste.length) return res.status(400).json({ error: 'Cochez au moins une permission' });

  const db = getDb();
  const avant = droitsRole(db, role).permissions;
  const plus = liste.filter(p => !avant.includes(p)), moins = avant.filter(p => !liste.includes(p));
  if (plus.length || moins.length) {
    db.transaction(() => {
      if (liste.join() === origine.join()) db.prepare('DELETE FROM roles_droits WHERE role = ?').run(role);
      else db.prepare(`INSERT INTO roles_droits (role, permissions, modifie_par) VALUES (?, ?, ?)
        ON CONFLICT(role) DO UPDATE SET permissions = excluded.permissions, modifie_par = excluded.modifie_par, modifie_le = datetime('now')`)
        .run(role, JSON.stringify(liste), req.user.id);
      const libelle = (code) => CATALOGUE.flatMap(m => m.permissions).find(([c]) => c === code)?.[1] || code;
      db.prepare('INSERT INTO audit_logs (user_id, action, module, detail) VALUES (?, ?, ?, ?)')
        .run(req.user.id, permissions === null ? 'RETABLIR_ROLE' : 'UPDATE_ROLE', 'ROLES',
          `${ROLE_LABELS[role] || role}${permissions === null ? ' — droits d\'origine rétablis' : ''} : ${[...plus.map(p => `+ ${libelle(p)}`), ...moins.map(p => `− ${libelle(p)}`)].join(' ; ')}`);
    })();
  }
  res.json({ role, permissions: liste, plus, moins });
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
