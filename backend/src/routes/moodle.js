const express = require('express');
const { getDb } = require('../db/connection');
const { auth } = require('../middleware/auth');
const { peut, requirePerm } = require('../permissions');
const { chiffrer, dechiffrer, normaliserUrl, rapport, ErreurMoodle } = require('../services/moodle');

const router = express.Router();

/* ===== SUIVI MOODLE =====
   Chaque utilisateur lie ses plateformes avec le code de liaison créé dans Moodle.
   Le code est chiffré en base et n'est JAMAIS renvoyé au navigateur. Le rapport est
   celui du compte Moodle qui a créé le code (ses cours seulement). */

const LIRE = `SELECT m.id, m.user_id, m.nom, m.url, m.compte_moodle, m.created_at,
  TRIM(COALESCE(u.prenom, '') || ' ' || u.nom) as proprietaire
  FROM moodle_liaisons m JOIN users u ON u.id = m.user_id`;
const pourFront = (req, m) => ({ ...m, mien: m.user_id === req.user.id });

function journal(db, req, action, detail) {
  db.prepare('INSERT INTO audit_logs (user_id, action, module, detail) VALUES (?, ?, ?, ?)').run(req.user.id, action, 'MOODLE', detail);
}
function repondreErreur(res, e) {
  if (e instanceof ErreurMoodle) return res.status(422).json({ error: e.message });
  console.error('Moodle :', e.message);
  res.status(500).json({ error: 'Erreur inattendue pendant la lecture de Moodle.' });
}

router.get('/plateformes', auth, requirePerm('moodle.lier', 'moodle.voir_tout'), (req, res) => {
  const rows = getDb().prepare(`${LIRE} WHERE m.user_id = ? OR ? = 1 ORDER BY m.user_id = ? DESC, m.nom`)
    .all(req.user.id, peut(req.user, 'moodle.voir_tout') ? 1 : 0, req.user.id);
  res.json(rows.map(m => pourFront(req, m)));
});

// Liaison : la connexion est testée AVANT l'enregistrement
router.post('/plateformes', auth, requirePerm('moodle.lier'), async (req, res) => {
  try {
    const nom = String(req.body.nom || '').trim().slice(0, 80);
    const code = String(req.body.code || '').trim();
    if (!nom || !code) return res.status(400).json({ error: 'Nom et code de liaison requis' });
    const url = normaliserUrl(req.body.url);
    const db = getDb();
    if (db.prepare('SELECT id FROM moodle_liaisons WHERE user_id = ? AND url = ?').get(req.user.id, url)) {
      return res.status(409).json({ error: 'Vous avez déjà lié cette plateforme.' });
    }
    const test = await rapport(url, code);
    const r = db.prepare('INSERT INTO moodle_liaisons (user_id, nom, url, jeton, compte_moodle) VALUES (?, ?, ?, ?, ?)')
      .run(req.user.id, nom, url, chiffrer(code), String(test.site.compte || '').slice(0, 120));
    journal(db, req, 'MOODLE_LIER', url);
    res.status(201).json(pourFront(req, db.prepare(`${LIRE} WHERE m.id = ?`).get(r.lastInsertRowid)));
  } catch (e) {
    if (String(e.message).includes('UNIQUE')) return res.status(409).json({ error: 'Vous avez déjà lié cette plateforme.' });
    repondreErreur(res, e);
  }
});

// Renommer, ou remplacer le code (l'adresse ne change pas : le code ne part jamais vers un autre site)
router.put('/plateformes/:id', auth, requirePerm('moodle.lier'), async (req, res) => {
  try {
    const db = getDb();
    const m = db.prepare('SELECT * FROM moodle_liaisons WHERE id = ? AND user_id = ?').get(req.params.id, req.user.id);
    if (!m) return res.status(404).json({ error: 'Plateforme introuvable' });
    const code = String(req.body.code || '').trim();
    const test = code ? await rapport(m.url, code) : null;
    db.prepare("UPDATE moodle_liaisons SET nom = ?, jeton = ?, compte_moodle = ?, updated_at = datetime('now') WHERE id = ?")
      .run(String(req.body.nom || '').trim().slice(0, 80) || m.nom, code ? chiffrer(code) : m.jeton,
        test ? String(test.site.compte || '').slice(0, 120) : m.compte_moodle, m.id);
    journal(db, req, 'MOODLE_MODIFIER', m.url);
    res.json(pourFront(req, db.prepare(`${LIRE} WHERE m.id = ?`).get(m.id)));
  } catch (e) { repondreErreur(res, e); }
});

router.delete('/plateformes/:id', auth, requirePerm('moodle.lier', 'moodle.voir_tout'), (req, res) => {
  const db = getDb();
  const m = db.prepare('SELECT * FROM moodle_liaisons WHERE id = ?').get(req.params.id);
  if (!m || (m.user_id !== req.user.id && req.user.role !== 'ADMIN_PORTAIL')) return res.status(404).json({ error: 'Plateforme introuvable' });
  db.prepare('DELETE FROM moodle_liaisons WHERE id = ?').run(m.id);
  journal(db, req, 'MOODLE_DELIER', m.url);
  res.json({ message: 'Plateforme retirée du portail' });
});

router.get('/plateformes/:id/rapport', auth, requirePerm('moodle.lier', 'moodle.voir_tout'), async (req, res) => {
  try {
    const m = getDb().prepare('SELECT * FROM moodle_liaisons WHERE id = ?').get(req.params.id);
    if (!m || (m.user_id !== req.user.id && !peut(req.user, 'moodle.voir_tout'))) return res.status(404).json({ error: 'Plateforme introuvable' });
    let code;
    try { code = dechiffrer(m.jeton); } catch { throw new ErreurMoodle('Code de liaison illisible : saisissez-le à nouveau.'); }
    const { from, to, courseid, categoryid } = req.query;
    const date = (d) => (/^\d{4}-\d{2}-\d{2}$/.test(d || '') ? d : '');
    // Le plugin Moodle ne lit que les 90 derniers jours
    if (date(from) && Date.now() - Date.parse(date(from)) > 91 * 86400000) throw new ErreurMoodle('Période limitée aux 90 derniers jours : choisissez une date de début plus récente.');
    res.json(await rapport(m.url, code, { from: date(from), to: date(to), courseid: Number(courseid) || '', categoryid: Number(categoryid) || '' }));
  } catch (e) { repondreErreur(res, e); }
});

module.exports = router;
