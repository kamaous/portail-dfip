const express = require('express');
const bcrypt = require('bcryptjs');
const { getDb } = require('../db/connection');
const { auth, requireRole } = require('../middleware/auth');
const { sendEmail, templates } = require('../services/email');
const { ROLE_LABELS, ROLES } = require('../config');
const { requirePerm, delegue } = require('../permissions');

const router = express.Router();

/* Anti-escalade : un profil ou un rôle à qui l'administrateur a délégué la gestion des comptes gère les comptes ordinaires seulement — jamais la
   direction, les administrateurs, ni un compte portant un profil personnalisé. */
const { leverExpires } = require('../blocage');
const { oublierTentatives } = require('./auth');
const ROLES_SENSIBLES = ['ADMIN_PORTAIL', 'COORDONNATEUR', 'DIRECTEUR', 'DIRECTEUR_DES', 'DIRECTEUR_DEVES', 'RECTEUR', 'VICE_RECTEUR'];
function compteReserve(req, ...roles) {
  return delegue(req.user, 'utilisateurs.gerer') && roles.filter(Boolean).some(r => !ROLES.includes(r) || ROLES_SENSIBLES.includes(r));
}
const refusReserve = (res) => res.status(403).json({ error: 'Compte ou rôle réservé à la direction : contactez l\'administrateur.' });

// GET /api/users — liste tous les utilisateurs (DIRECTEUR + ADMIN)
router.get('/', auth, requirePerm('utilisateurs.voir'), (req, res) => {
  const db = getDb();
  leverExpires(db);
  const users = db.prepare(`
    SELECT u.id, u.nom, u.prenom, u.email, u.role, u.service, u.actif, u.pole_id, u.eno_id,
           u.must_change_password, u.bloque, u.created_at, p.nom as pole_nom
    FROM users u
    LEFT JOIN poles p ON p.id = u.pole_id
    WHERE u.supprime_le IS NULL
    ORDER BY u.nom
  `).all();
  // Libellés des profils personnalisés (rôles hors référentiel)
  const profilsMap = Object.fromEntries(db.prepare('SELECT code, nom FROM profils').all().map(p => [p.code, p.nom]));
  res.json(users.map(u => ({ ...u, role_label: ROLE_LABELS[u.role] || profilsMap[u.role] || u.role })));
});

// GET /api/users/online — utilisateurs en ligne
router.get('/online', auth, (req, res) => {
  const db = getDb();
  const onlines = db.prepare(`
    SELECT s.user_id, s.connected_at, s.last_activity, s.ip_address,
           u.nom, u.prenom, u.role,
           ROUND((julianday('now') - julianday(s.connected_at)) * 24 * 60, 0) as minutes_connecte
    FROM user_sessions s
    JOIN users u ON u.id = s.user_id
    WHERE s.actif = 1
      AND datetime(s.last_activity) > datetime('now', '-15 minutes')
    ORDER BY s.last_activity DESC
  `).all();
  res.json(onlines.map(u => ({ ...u, role_label: ROLE_LABELS[u.role] || u.role })));
});

// GET /api/users/sessions — historique des sessions (ADMIN + DIRECTEUR)
router.get('/sessions', auth, requirePerm('connexions.voir'), (req, res) => {
  const db = getDb();
  const limit = parseInt(req.query.limit) || 50;
  const sessions = db.prepare(`
    SELECT s.*, u.nom, u.prenom, u.role,
           ROUND((julianday(COALESCE(s.disconnected_at, 'now')) - julianday(s.connected_at)) * 24 * 60, 1) as duree_minutes
    FROM user_sessions s
    JOIN users u ON u.id = s.user_id
    ORDER BY s.connected_at DESC
    LIMIT ?
  `).all(limit);
  res.json(sessions);
});

// GET /api/users/visites — nombre total de visites (connexions) du portail
router.get('/visites', auth, requirePerm('connexions.voir'), (req, res) => {
  const db = getDb();
  res.json({
    total: db.prepare('SELECT COUNT(*) as c FROM user_sessions').get().c,
    ce_mois: db.prepare("SELECT COUNT(*) as c FROM user_sessions WHERE connected_at >= date('now', 'start of month')").get().c,
    aujourdhui: db.prepare("SELECT COUNT(*) as c FROM user_sessions WHERE date(connected_at) = date('now')").get().c,
  });
});

// POST /api/users — créer un utilisateur (ADMIN + DIRECTEUR)
router.post('/', auth, requirePerm('utilisateurs.gerer'), (req, res) => {
  const { nom, prenom, email, role, pole_id, eno_id, service, password } = req.body;
  if (!nom || !email || !role) return res.status(400).json({ error: 'Champs requis manquants' });
  if (compteReserve(req, role)) return refusReserve(res);

  const tmpPassword = password || `UnCHK@${Math.floor(1000 + Math.random() * 9000)}`;
  const hash = bcrypt.hashSync(tmpPassword, 10);
  const db = getDb();

  try {
    const result = db.prepare(`
      INSERT INTO users (nom, prenom, email, password_hash, role, pole_id, eno_id, service)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(nom, prenom || '', email.toLowerCase().trim(), hash, role, pole_id || null, eno_id || null, service || null);

    const newUser = db.prepare('SELECT * FROM users WHERE id = ?').get(result.lastInsertRowid);

    // Notification email
    const tpl = templates.bienvenue({ ...newUser, prenom: prenom || nom }, tmpPassword, ROLE_LABELS[role] || role);
    sendEmail({ to: email, ...tpl });

    // Notification interne
    db.prepare(`INSERT INTO notifications (user_id, titre, message, type) VALUES (?, ?, ?, ?)`)
      .run(result.lastInsertRowid, 'Bienvenue !', `Votre compte ${ROLE_LABELS[role]} a été créé.`, 'INFO');

    db.prepare(`INSERT INTO audit_logs (user_id, action, module, detail) VALUES (?, ?, ?, ?)`)
      .run(req.user.id, 'CREATE_USER', 'USERS', `${nom} ${prenom} (${role})`);

    const { password_hash, ...safe } = newUser;
    res.status(201).json({ ...safe, tmp_password: tmpPassword, role_label: ROLE_LABELS[role] });
  } catch (err) {
    if (err.message.includes('UNIQUE')) return res.status(409).json({ error: 'Cet email est déjà utilisé' });
    throw err;
  }
});

// PUT /api/users/:id — modifier un utilisateur (TOUS les champs, email et mot de passe inclus)
router.put('/:id', auth, requirePerm('utilisateurs.gerer'), (req, res) => {
  const { nom, prenom, email, role, pole_id, eno_id, service, actif, password } = req.body;
  const db = getDb();

  const prev = db.prepare('SELECT * FROM users WHERE id = ? AND supprime_le IS NULL').get(req.params.id);
  if (!prev) return res.status(404).json({ error: 'Utilisateur introuvable' });
  if (compteReserve(req, prev.role, role)) return refusReserve(res);

  // Email modifiable : normalisé + unicité contrôlée
  const nouvelEmail = (email || prev.email).toLowerCase().trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(nouvelEmail)) {
    return res.status(400).json({ error: 'Adresse email invalide' });
  }
  if (nouvelEmail !== prev.email &&
      db.prepare('SELECT id FROM users WHERE email = ? AND id != ?').get(nouvelEmail, req.params.id)) {
    return res.status(409).json({ error: 'Cet email est déjà utilisé par un autre compte' });
  }

  // Mot de passe optionnel : s'il est fourni, il est définitif (choisi par l'admin)
  const mdp = (password || '').trim();
  if (mdp && mdp.length < 6) {
    return res.status(400).json({ error: 'Mot de passe trop court (6 caractères minimum)' });
  }

  db.prepare(`
    UPDATE users SET nom=?, prenom=?, email=?, role=?, pole_id=?, eno_id=?, service=?, actif=?, updated_at=datetime('now')
    WHERE id=?
  `).run(nom ?? prev.nom, prenom ?? prev.prenom ?? '', nouvelEmail, role || prev.role,
    pole_id || null, eno_id !== undefined ? (eno_id || null) : prev.eno_id, service || null, actif !== undefined ? actif : 1, req.params.id);

  if (mdp) {
    // Mot de passe posé par l'administration = mot de passe PAR DÉFAUT :
    // l'utilisateur devra le changer à sa première connexion
    db.prepare("UPDATE users SET password_hash = ?, must_change_password = 1 WHERE id = ?")
      .run(bcrypt.hashSync(mdp, 10), req.params.id);
  }

  const changements = [
    nouvelEmail !== prev.email && `email ${prev.email} → ${nouvelEmail}`,
    (role && role !== prev.role) && `rôle ${prev.role} → ${role}`,
    mdp && 'mot de passe modifié',
  ].filter(Boolean).join(', ');
  db.prepare(`INSERT INTO audit_logs (user_id, action, module, detail) VALUES (?, ?, ?, ?)`)
    .run(req.user.id, 'UPDATE_USER', 'USERS', `id=${req.params.id}${changements ? ` (${changements})` : ''}`);

  res.json({ message: 'Utilisateur mis à jour' });
});

// DELETE /api/users/:id — désactiver (soft delete)
router.delete('/:id', auth, requireRole('ADMIN_PORTAIL'), (req, res) => {
  const db = getDb();
  db.prepare(`UPDATE users SET actif = 0, updated_at = datetime('now') WHERE id = ?`).run(req.params.id);
  // Fermer toutes les sessions
  db.prepare(`UPDATE user_sessions SET actif = 0, disconnected_at = datetime('now') WHERE user_id = ?`).run(req.params.id);
  res.json({ message: 'Utilisateur désactivé' });
});

/* POST /api/users/:id/supprimer — SUPPRESSION du compte (ADMIN uniquement)
   - aucun historique (compte créé par erreur, jamais utilisé) → suppression réelle ;
   - sinon le compte est RETIRÉ : invisible dans les listes, connexion impossible,
     email libéré (l'original est conservé dans email_origine), sessions fermées.
     La ligne reste pour que les fiches, incidents, journaux… gardent leur auteur :
     aucune donnée métier n'est perdue. */
const TABLES_PERSONNELLES = ['user_sessions', 'notifications', 'password_resets', 'moodle_liaisons'];
function referencesMetier(db, userId) {
  const refs = [];
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all();
  for (const { name } of tables) {
    if (TABLES_PERSONNELLES.includes(name)) continue;
    for (const fk of db.prepare(`PRAGMA foreign_key_list("${name}")`).all()) {
      if (fk.table !== 'users') continue;
      const n = db.prepare(`SELECT COUNT(*) c FROM "${name}" WHERE "${fk.from}" = ?`).get(userId).c;
      if (n) refs.push({ table: name, colonne: fk.from, n });
    }
  }
  return refs;
}

router.post('/:id/supprimer', auth, requireRole('ADMIN_PORTAIL'), (req, res) => {
  const db = getDb();
  const u = db.prepare('SELECT * FROM users WHERE id = ? AND supprime_le IS NULL').get(req.params.id);
  if (!u) return res.status(404).json({ error: 'Utilisateur introuvable' });
  if (u.id === req.user.id) return res.status(400).json({ error: 'Vous ne pouvez pas supprimer votre propre compte.' });
  if (['ADMIN_PORTAIL', 'COORDONNATEUR'].includes(u.role)) {
    const autres = db.prepare(`SELECT COUNT(*) c FROM users WHERE role IN ('ADMIN_PORTAIL','COORDONNATEUR')
      AND actif = 1 AND supprime_le IS NULL AND id != ?`).get(u.id).c;
    if (!autres) return res.status(409).json({ error: 'Impossible de supprimer le dernier administrateur actif.' });
  }

  const refs = referencesMetier(db, u.id);
  const nom = `${u.prenom || ''} ${u.nom}`.trim();
  db.transaction(() => {
    db.prepare("UPDATE user_sessions SET actif = 0, disconnected_at = datetime('now') WHERE user_id = ? AND actif = 1").run(u.id);
    if (refs.length === 0) {
      for (const t of TABLES_PERSONNELLES) db.prepare(`DELETE FROM ${t} WHERE user_id = ?`).run(u.id);
      db.prepare('DELETE FROM users WHERE id = ?').run(u.id);
    } else {
      db.prepare('DELETE FROM moodle_liaisons WHERE user_id = ?').run(u.id); // codes d'accès du compte retiré
      db.prepare("UPDATE password_resets SET used_at = datetime('now') WHERE user_id = ? AND used_at IS NULL").run(u.id);
      db.prepare(`
        UPDATE users SET actif = 0, bloque = 0, tentatives_echouees = 0,
          email_origine = email, email = ?, password_hash = ?,
          supprime_le = datetime('now'), supprime_par = ?, updated_at = datetime('now')
        WHERE id = ?
      `).run(`compte-supprime-${u.id}-${Date.now()}@supprime.invalid`,
        bcrypt.hashSync(require('crypto').randomBytes(32).toString('hex'), 10), req.user.id, u.id);
    }
    db.prepare('INSERT INTO audit_logs (user_id, action, module, detail) VALUES (?, ?, ?, ?)')
      .run(req.user.id, 'DELETE_USER', 'USERS',
        `${nom} <${u.email}> — ${refs.length ? `retiré, historique conservé (${refs.map(r => `${r.table}:${r.n}`).join(', ')})` : 'supprimé (aucun historique)'}`);
  })();

  res.json({
    message: refs.length
      ? `Compte de ${nom} supprimé. Son historique (fiches, actions…) est conservé ; son adresse email peut être réutilisée.`
      : `Compte de ${nom} supprimé définitivement (il n'avait aucun historique).`,
    historique_conserve: refs.length > 0,
  });
});

// POST /api/users/:id/debloquer — lève le blocage après des tentatives échouées (ADMIN + DIRECTEUR)
router.post('/:id/debloquer', auth, requirePerm('utilisateurs.gerer'), (req, res) => {
  const db = getDb();
  const u = db.prepare('SELECT * FROM users WHERE id = ? AND supprime_le IS NULL').get(req.params.id);
  if (!u) return res.status(404).json({ error: 'Utilisateur introuvable' });
  if (compteReserve(req, u.role)) return refusReserve(res);
  db.prepare("UPDATE users SET bloque = 0, tentatives_echouees = 0, updated_at = datetime('now') WHERE id = ?").run(u.id);
  db.prepare('INSERT INTO audit_logs (user_id, action, module, detail) VALUES (?, ?, ?, ?)')
    .run(req.user.id, 'COMPTE_DEBLOQUE', 'USERS', u.email);
  oublierTentatives(u.email);
  db.prepare('INSERT INTO notifications (user_id, titre, message, type) VALUES (?, ?, ?, ?)')
    .run(u.id, '🔓 Compte débloqué', 'Votre compte a été débloqué par l\'administration. Vous pouvez vous reconnecter.', 'SECURITE');
  res.json({ message: 'Compte débloqué' });
});

// POST /api/users/:id/reset-password (ADMIN + DIRECTEUR)
// L'admin peut fournir son propre mot de passe ({ password }) — sinon un temporaire est généré.
router.post('/:id/reset-password', auth, requirePerm('utilisateurs.gerer'), (req, res) => {
  const choisi = (req.body?.password || '').trim();
  if (choisi && choisi.length < 6) return res.status(400).json({ error: 'Mot de passe trop court (6 caractères minimum)' });
  const tmpPassword = choisi || `UnCHK@${Math.floor(1000 + Math.random() * 9000)}`;
  const hash = bcrypt.hashSync(tmpPassword, 10);
  const db = getDb();
  const cible = db.prepare('SELECT id, role FROM users WHERE id = ?').get(req.params.id);
  if (!cible) return res.status(404).json({ error: 'Utilisateur introuvable' });
  if (compteReserve(req, cible.role)) return refusReserve(res);

  db.prepare(`
    UPDATE users SET password_hash = ?, must_change_password = 1, updated_at = datetime('now')
    WHERE id = ?
  `).run(hash, req.params.id); // tout mot de passe posé par l'admin doit être changé à la 1re connexion

  const user = db.prepare('SELECT * FROM users WHERE id = ? AND supprime_le IS NULL').get(req.params.id);
  sendEmail({
    to: user.email,
    subject: '[SUIVI PÉDAGOGIQUE] Réinitialisation de votre mot de passe',
    html: `<p>Bonjour ${user.prenom} ${user.nom},</p><p>Votre mot de passe a été réinitialisé. Nouveau mot de passe temporaire : <strong>${tmpPassword}</strong></p><p>Veuillez le changer à votre prochaine connexion.</p>`
  });

  res.json({ message: 'Mot de passe réinitialisé', tmp_password: tmpPassword });
});

module.exports = router;
