const express = require('express');
const { getDb } = require('../db/connection');
const { auth, requireRole } = require('../middleware/auth');

const blocage = require('../blocage');
const smtp = require('../smtp');

const router = express.Router();

/* ===== Paramètres de plateforme =====
   contrainte_plages : '1' = les fiches de tutorat et les évaluations doivent
   s'inscrire dans les plages du Planning annuel (et une plage doit exister) ;
   '0' = plages purement indicatives (création libre).
   contrainte_vacances : '1' (défaut) = création d'évaluations INTERDITE durant
   les vacances scolaires ; '0' = autorisée. Les jours FÉRIÉS restent, eux,
   TOUJOURS bloquants (non concernés par cette option).
   controle_capacite : '1' (défaut) = la capacité d'accueil des ENO est contrôlée :
   une évaluation qui dépasse la capacité est REFUSÉE (scission G1 / G2 proposée) ;
   '0' = évaluations programmées sans tenir compte des effectifs ni des capacités,
   un simple avertissement signale le dépassement.
   SEUL LE DIRECTEUR DES active ou désactive ces options. */

const DEFAUTS = { contrainte_plages: '0', contrainte_vacances: '1', controle_capacite: '1' };

function getParam(db, cle) {
  const row = db.prepare('SELECT valeur FROM parametres WHERE cle = ?').get(cle);
  return row ? row.valeur : (DEFAUTS[cle] ?? null);
}

function setParam(db, cle, valeur, userId) {
  db.prepare(`
    INSERT INTO parametres (cle, valeur, modifie_par, modifie_le) VALUES (?, ?, ?, datetime('now'))
    ON CONFLICT(cle) DO UPDATE SET valeur = excluded.valeur, modifie_par = excluded.modifie_par, modifie_le = excluded.modifie_le
  `).run(cle, valeur, userId);
}

// Lecture (tous les utilisateurs connectés — l'UI adapte ses messages)
router.get('/contrainte-plages', auth, (req, res) => {
  res.json({ active: getParam(getDb(), 'contrainte_plages') === '1' });
});

// Bascule : Directeur DES uniquement (rôle réel — l'alias DIRECTEUR ne suffit pas,
// requireRole('DIRECTEUR_DES') ne matche que le vrai DES)
router.put('/contrainte-plages', auth, requireRole('DIRECTEUR_DES'), (req, res) => {
  const db = getDb();
  const active = req.body.active === true || req.body.active === 1 || req.body.active === '1';
  setParam(db, 'contrainte_plages', active ? '1' : '0', req.user.id);
  db.prepare('INSERT INTO audit_logs (user_id, action, module, detail) VALUES (?, ?, ?, ?)')
    .run(req.user.id, 'PARAM_CONTRAINTE_PLAGES', 'PARAMETRES', active ? 'ACTIVÉE' : 'DÉSACTIVÉE');
  res.json({ active });
});

router.get('/contrainte-vacances', auth, (req, res) => {
  res.json({ active: getParam(getDb(), 'contrainte_vacances') !== '0' });
});
router.put('/contrainte-vacances', auth, requireRole('DIRECTEUR_DES'), (req, res) => {
  const db = getDb();
  const active = req.body.active === true || req.body.active === 1 || req.body.active === '1';
  setParam(db, 'contrainte_vacances', active ? '1' : '0', req.user.id);
  db.prepare('INSERT INTO audit_logs (user_id, action, module, detail) VALUES (?, ?, ?, ?)')
    .run(req.user.id, 'PARAM_CONTRAINTE_VACANCES', 'PARAMETRES', active ? 'ACTIVÉE' : 'DÉSACTIVÉE');
  res.json({ active });
});

router.get('/controle-capacite', auth, (req, res) => {
  res.json({ active: getParam(getDb(), 'controle_capacite') !== '0' });
});
router.put('/controle-capacite', auth, requireRole('DIRECTEUR_DES'), (req, res) => {
  const db = getDb();
  const active = req.body.active === true || req.body.active === 1 || req.body.active === '1';
  setParam(db, 'controle_capacite', active ? '1' : '0', req.user.id);
  db.prepare('INSERT INTO audit_logs (user_id, action, module, detail) VALUES (?, ?, ?, ?)')
    .run(req.user.id, 'PARAM_CONTROLE_CAPACITE', 'PARAMETRES', active ? 'ACTIVÉ' : 'DÉSACTIVÉ');
  res.json({ active });
});

/* Blocage des comptes après des connexions échouées : réglages de l'administrateur */
function etatBlocage(db) {
  blocage.leverExpires(db);
  return {
    reglages: blocage.reglages(db),
    defauts: blocage.DEFAUTS,
    comptes: db.prepare('SELECT id, nom, prenom, email, bloque_le, tentatives_echouees FROM users WHERE bloque = 1 AND actif = 1 AND supprime_le IS NULL ORDER BY bloque_le DESC').all(),
    historique: db.prepare(`SELECT a.id, a.detail, a.created_at, u.nom, u.prenom FROM audit_logs a LEFT JOIN users u ON u.id = a.user_id
      WHERE a.action = 'PARAM_BLOCAGE' ORDER BY a.id DESC LIMIT 20`).all(),
  };
}
router.get('/blocage-comptes', auth, requireRole('ADMIN_PORTAIL'), (req, res) => res.json(etatBlocage(getDb())));

router.put('/blocage-comptes', auth, requireRole('ADMIN_PORTAIL'), (req, res) => {
  const { valeur, erreur } = blocage.valider(req.body);
  if (erreur) return res.status(400).json({ error: erreur });
  const db = getDb();
  const avant = blocage.reglages(db);
  const texte = (c, v) => (typeof v === 'boolean' ? (v ? 'oui' : 'non') : c === 'tentatives' ? String(v) : v ? `${v} min` : c === 'duree' ? 'jusqu\'à l\'administrateur' : 'jamais');
  const noms = { actif: 'Blocage actif', tentatives: 'Tentatives', duree: 'Durée', oubli: 'Oubli des échecs', recuperation: 'Déblocage par récupération', alerter: 'Alerte' };
  const change = Object.keys(noms).filter(c => avant[c] !== valeur[c]);
  if (change.length) {
    db.transaction(() => {
      setParam(db, 'blocage_comptes', JSON.stringify(valeur), req.user.id);
      // Les nouvelles règles partent de zéro : personne n'est bloqué par d'anciens échecs
      db.prepare('UPDATE users SET tentatives_echouees = 0 WHERE bloque = 0 AND tentatives_echouees > 0').run();
      db.prepare('INSERT INTO audit_logs (user_id, action, module, detail) VALUES (?, ?, ?, ?)')
        .run(req.user.id, 'PARAM_BLOCAGE', 'PARAMETRES', change.map(c => `${noms[c]} : ${texte(c, avant[c])} → ${texte(c, valeur[c])}`).join(' · '));
    })();
  }
  res.json(etatBlocage(db));
});

/* Serveur d'envoi des emails (SMTP) : réglages de l'administrateur.
   Le mot de passe n'est jamais renvoyé ; laissé vide, il est conservé. */
function etatSmtp(db) {
  return {
    ...smtp.pourFront(db),
    historique: db.prepare(`SELECT a.id, a.detail, a.created_at, u.nom, u.prenom FROM audit_logs a LEFT JOIN users u ON u.id = a.user_id
      WHERE a.action IN ('PARAM_SMTP', 'ESSAI_SMTP') ORDER BY a.id DESC LIMIT 20`).all(),
  };
}
router.get('/smtp', auth, requireRole('ADMIN_PORTAIL'), (req, res) => res.json(etatSmtp(getDb())));

router.put('/smtp', auth, requireRole('ADMIN_PORTAIL'), (req, res) => {
  const db = getDb();
  const avant = smtp.lire(db);
  const { valeur, erreur } = smtp.valider(req.body, avant);
  if (erreur) return res.status(400).json({ error: erreur });
  const noms = { actif: 'Serveur du portail', hote: 'Serveur', port: 'Port', securite: 'Sécurité', utilisateur: 'Identifiant',
    expediteur_nom: 'Nom de l\'expéditeur', expediteur_adresse: 'Adresse de l\'expéditeur', repondre_a: 'Réponses à' };
  const texte = (c, v) => (c === 'actif' ? (v ? 'activé' : 'désactivé') : v === '' ? '(vide)' : String(v));
  const change = Object.keys(noms).filter(c => avant[c] !== valeur[c]).map(c => `${noms[c]} : ${texte(c, avant[c])} → ${texte(c, valeur[c])}`);
  if (avant.mot_de_passe_chiffre !== valeur.mot_de_passe_chiffre) change.push(valeur.mot_de_passe_chiffre ? 'Mot de passe modifié' : 'Mot de passe effacé');
  if (change.length) {
    db.transaction(() => {
      setParam(db, 'smtp', JSON.stringify(valeur), req.user.id);
      db.prepare('INSERT INTO audit_logs (user_id, action, module, detail) VALUES (?, ?, ?, ?)')
        .run(req.user.id, 'PARAM_SMTP', 'PARAMETRES', change.join(' · '));
    })();
  }
  res.json(etatSmtp(db));
});

// Essai avec les valeurs du formulaire (sans les enregistrer) : 10 essais par 10 minutes et par administrateur
const essais = new Map();
router.post('/smtp/essai', auth, requireRole('ADMIN_PORTAIL'), async (req, res) => {
  const maintenant = Date.now();
  const recents = (essais.get(req.user.id) || []).filter(t => maintenant - t < 10 * 60 * 1000);
  if (recents.length >= 10) return res.status(429).json({ error: 'Trop d\'essais : patientez quelques minutes.' });
  essais.set(req.user.id, [...recents, maintenant]);

  const db = getDb();
  const { valeur, erreur } = smtp.valider({ ...req.body, actif: true }, smtp.lire(db));
  if (erreur) return res.status(400).json({ error: erreur });
  const destinataire = String(req.body.destinataire || '').trim();
  if (!smtp.EMAIL.test(destinataire) || destinataire.length > 254) return res.status(400).json({ error: 'Adresse du destinataire de l\'essai invalide' });
  const html = `<div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto;border:1px solid #e5e7eb;border-radius:8px;overflow:hidden">
    <div style="background:#1e3a5f;padding:20px;text-align:center"><h1 style="color:#fff;margin:0;font-size:18px">SUIVI PÉDAGOGIQUE - UnCHK</h1></div>
    <div style="padding:28px"><p>Cet email confirme que le portail peut envoyer des messages avec le serveur <strong>${valeur.hote}</strong>.</p>
    <p style="font-size:13px;color:#475569">Essai demandé depuis Administration → Serveur d'envoi.</p></div></div>`;
  try {
    await smtp.essayer(valeur, destinataire, html);
    db.prepare('INSERT INTO audit_logs (user_id, action, module, detail) VALUES (?, ?, ?, ?)')
      .run(req.user.id, 'ESSAI_SMTP', 'PARAMETRES', `Essai réussi : ${valeur.hote}:${valeur.port} → ${destinataire}`);
    res.json({ ok: true, message: `Email d'essai envoyé à ${destinataire}` });
  } catch (err) {
    const message = smtp.expliquer(err);
    db.prepare('INSERT INTO audit_logs (user_id, action, module, detail) VALUES (?, ?, ?, ?)')
      .run(req.user.id, 'ESSAI_SMTP', 'PARAMETRES', `Essai échoué : ${valeur.hote}:${valeur.port} — ${message}`);
    res.status(422).json({ error: message });
  }
});

module.exports = { router, getParam };
