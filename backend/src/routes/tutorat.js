const express = require('express');
const { getDb } = require('../db/connection');
const { auth, hasRole } = require('../middleware/auth');
const { peut, requirePerm, rolePole, poleImpose, horsPerimetre, comptesAvec } = require('../permissions');
const { notifierConcernes } = require('../services/notify');
const { sendEmail } = require('../services/email');
const { ROLES_RESTREINTS } = require('../config');

const router = express.Router();

// Création des fiches : RESPONSABLE DE FORMATION (son pôle), validée par le Chef div. Technopédagogie.
// Le Responsable pédagogique ne crée PAS (il délibère côté évaluations) — contrôle sur le rôle
// RÉEL (req.user.role), pour ne pas laisser passer l'héritage RP → RF.
// (permissions : voir permissions.js)
function creationAutorisee(req, res, next) {
  if (!peut(req.user, 'tutorat.creer')) {
    return res.status(403).json({ error: 'La création des fiches de tutorat est réservée aux Responsables de formation.' });
  }
  next();
}
// Section « PLATEFORMES ET TUTORATS » (indicateurs + état) : Chef div. Technopédagogie
// = permission tutorat.valider. Modification des fiches (tutorat.suivre) : le Chef
// division DFE (évaluations) a aussi la main.
const HORS_PERIMETRE = 'Cette fiche n\'appartient pas à votre pôle.';

// Tout est OK quand plateforme + cours disponibles et les 3 enrôlements effectifs
function toutEstOK(t) {
  return t.plateforme_cours === 'DISPONIBLE' && t.cours === 'DISPONIBLES'
    && t.enrolement_tuteurs === 'TERMINE' && t.enrolement_etudiants === 'TERMINE'
    && t.enrolement_enseignants === 'TERMINE';
}

/* Plages TUTORAT du Planning annuel (activités typées sur le segment du pôle) */
const POLE_SEGMENT_T = { SEJA: 'PSEJA', STN: 'PSTN', LSHE: 'PLSHE' };
function plagesTutorat(db, annee_id, poleId) {
  const pole = db.prepare('SELECT code FROM poles WHERE id = ?').get(poleId);
  if (!pole) return [];
  return db.prepare(`
    SELECT date_debut, date_fin, libelle FROM planning_activites
    WHERE annee_id = ? AND type = 'TUTORAT' AND segment = ?
    ORDER BY date_debut
  `).all(annee_id, POLE_SEGMENT_T[pole.code] || '—');
}
// CONTRAINTE DES PLAGES = OPTION pilotée par le DIRECTEUR DES (paramètre
// contrainte_plages, page Référentiel). Activée : une plage TUTORAT doit exister
// pour le pôle et les dates doivent s'y inscrire. Désactivée : plages indicatives.
const { getParam } = require('./parametres');
function controlePlageTutorat(db, { annee_id, pole_id, date_debut, date_fin }) {
  if (getParam(db, 'contrainte_plages') !== '1') return null; // option désactivée par le DES
  const plages = plagesTutorat(db, annee_id, pole_id);
  if (plages.length === 0) {
    return "Contrainte des plages active : aucune plage de tutorat n'est définie au Planning annuel pour ce pôle. Créez d'abord l'activité (type Tutorat), ou demandez au Directeur DES de désactiver la contrainte.";
  }
  const ok = plages.some(p => date_debut >= p.date_debut && (date_fin || date_debut) <= p.date_fin);
  if (ok) return null;
  const liste = plages.map(p => `${p.date_debut} → ${p.date_fin}`).join(' ; ');
  return `Contrainte des plages active : le tutorat doit se tenir dans les plages du Planning annuel (${liste}).`;
}

function notifierComptes(db, users, titre, message) {
  const ins = db.prepare('INSERT INTO notifications (user_id, titre, message, type, lien) VALUES (?, ?, ?, ?, ?)');
  users.forEach(u => ins.run(u.id, titre, message, 'TUTORAT', '/tutorat'));
  return users;
}

// GET /api/tutorat — suivi par Pôle/Filière/Semestre
router.get('/', auth, (req, res) => {
  const db = getDb();
  const { annee_id, pole_id, etat } = req.query;

  let query = `
    SELECT t.*,
      aa.libelle as annee_libelle,
      p.nom as pole_nom, p.code as pole_code,
      f.nom as formation_nom, f.code as formation_code, f.cycle as formation_cycle,
      pr.code as promotion_code,
      cb.nom as created_by_nom, cb.prenom as created_by_prenom
    FROM tutorat t
    JOIN annees_academiques aa ON aa.id = t.annee_id
    LEFT JOIN poles p ON p.id = t.pole_id
    LEFT JOIN formations f ON f.id = t.formation_id
    LEFT JOIN promotions pr ON pr.id = t.promotion_id
    JOIN users cb ON cb.id = t.created_by
    WHERE 1=1
  `;
  const params = [];
  if (annee_id) { query += ' AND t.annee_id = ?'; params.push(annee_id); }
  if (pole_id) { query += ' AND t.pole_id = ?'; params.push(pole_id); }
  if (etat) { query += ' AND t.etat_tutorat = ?'; params.push(etat); }
  // Rôles restreints (enseignants, étudiants, responsables...) : uniquement leur pôle
  if (ROLES_RESTREINTS.includes(req.user.role) && req.user.pole_id) {
    query += ' AND t.pole_id = ?'; params.push(req.user.pole_id);
  }
  if (poleImpose(req.user) !== null) { query += ' AND t.pole_id = ?'; params.push(poleImpose(req.user)); }
  query += ' ORDER BY t.updated_at DESC';
  res.json(db.prepare(query).all(...params));
});

// PUT /api/tutorat/demarrage-global — date de démarrage globale du tutorat (par année)
router.put('/demarrage-global', auth, requirePerm('tutorat.valider'), (req, res) => {
  if (poleImpose(req.user) !== null || (rolePole(req.user) && req.user.ajouts.has('tutorat.valider'))) return res.status(403).json({ error: 'Date commune à tous les pôles : réservée aux profils sans limite de pôle.' });
  const { annee_id, date } = req.body;
  if (!annee_id) return res.status(400).json({ error: 'annee_id requis' });
  const db = getDb();
  db.prepare('UPDATE annees_academiques SET date_demarrage_tutorat = ? WHERE id = ?').run(date || null, annee_id);
  if (date) {
    notifierConcernes({
      titre: 'Démarrage global du tutorat',
      message: `La date de démarrage globale du tutorat est fixée au ${date}.`,
      type: 'TUTORAT',
      lien: '/tutorat',
    });
  }
  db.prepare('INSERT INTO audit_logs (user_id, action, module, detail) VALUES (?, ?, ?, ?)')
    .run(req.user.id, 'SET_DEMARRAGE_TUTORAT', 'TUTORAT', date || 'effacée');
  res.json(db.prepare('SELECT * FROM annees_academiques WHERE id = ?').get(annee_id));
});

// GET /api/tutorat/stats
router.get('/stats', auth, (req, res) => {
  const db = getDb();
  const { annee_id } = req.query;
  const cond = annee_id ? 'WHERE annee_id = ?' : '';
  const params = annee_id ? [annee_id] : [];
  res.json({
    total: db.prepare(`SELECT COUNT(*) as cnt FROM tutorat ${cond}`).get(...params).cnt,
    by_etat: db.prepare(`SELECT etat_tutorat as etat, COUNT(*) as cnt FROM tutorat ${cond} GROUP BY etat_tutorat`).all(...params),
  });
});

// GET /api/tutorat/plages?annee_id=&pole_id= — plages TUTORAT autorisées (pour l'UI)
router.get('/plages', auth, (req, res) => {
  const db = getDb();
  const annee_id = req.query.annee_id
    || db.prepare('SELECT id FROM annees_academiques WHERE active = 1 LIMIT 1').get()?.id;
  if (!req.query.pole_id || !annee_id) return res.json([]);
  res.json(plagesTutorat(db, annee_id, req.query.pole_id));
});

const FIELDS = ['plateforme_cours', 'cours', 'enrolement_tuteurs', 'enrolement_etudiants',
  'enrolement_enseignants', 'etat_tutorat', 'date_debut', 'date_fin',
  'date_demarree_le', 'date_terminee_le', 'observations'];

// POST /api/tutorat — création par un Responsable de formation (→ SOUMISE au Chef div. Technopédagogie)
// La fiche se crée avec DATE DE DÉBUT + DURÉE EN SEMAINES : la date de fin est
// calculée (début + semaines × 7 − 1 jour). date_fin explicite acceptée en compat.
router.post('/', auth, creationAutorisee, (req, res) => {
  const b = req.body;
  if (!b.annee_id) return res.status(400).json({ error: 'annee_id requis' });
  if (!b.pole_id || !b.promotion_id || !b.formation_id || !b.niveau || !b.semestre_code) {
    return res.status(400).json({ error: 'Pôle, promotion, formation, niveau et semestre requis' });
  }
  if (!b.date_debut) {
    return res.status(400).json({ error: 'La date de début du tutorat est requise' });
  }
  if (b.duree_semaines !== undefined && b.duree_semaines !== null && b.duree_semaines !== '') {
    const sem = Number(b.duree_semaines);
    if (!Number.isInteger(sem) || sem < 1 || sem > 52) {
      return res.status(400).json({ error: 'Durée invalide : entre 1 et 52 semaines' });
    }
    const d = new Date(`${b.date_debut}T00:00:00`);
    d.setDate(d.getDate() + sem * 7 - 1);
    b.date_fin = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }
  if (!b.date_fin) {
    return res.status(400).json({ error: 'La durée (en semaines) ou la date de fin est requise' });
  }
  const db = getDb();

  // Le Responsable de formation ne crée que pour SON pôle
  const estRFCreation = req.user.role === 'RESPONSABLE_FORMATION';
  if ((estRFCreation && req.user.pole_id !== parseInt(b.pole_id)) || horsPerimetre(req.user, b.pole_id, 'tutorat.creer')) {
    return res.status(403).json({ error: 'Vous ne pouvez créer des fiches que pour votre pôle.' });
  }

  // Cadrage par les plages TUTORAT du Planning annuel (si définies pour le pôle)
  const errPlage = controlePlageTutorat(db, {
    annee_id: b.annee_id, pole_id: parseInt(b.pole_id),
    date_debut: b.date_debut, date_fin: b.date_fin,
  });
  if (errPlage) return res.status(422).json({ error: errPlage, hors_plage: true });

  // Soumise si créée par un responsable de formation, validée d'office sinon
  const soumise = !peut(req.user, 'tutorat.valider');
  const statut_fiche = soumise ? 'SOUMISE' : 'VALIDEE';

  const r = db.prepare(`
    INSERT INTO tutorat (annee_id, pole_id, promotion_id, formation_id, niveau, semestre_code,
      date_debut, date_fin, statut_fiche, observations, created_by)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    b.annee_id, b.pole_id, b.promotion_id, b.formation_id, b.niveau, b.semestre_code,
    b.date_debut, b.date_fin, statut_fiche, b.observations || null, req.user.id
  );

  if (soumise) {
    const formation = db.prepare('SELECT nom FROM formations WHERE id = ?').get(b.formation_id);
    const chefs = notifierComptes(db, comptesAvec(db, 'CHEF_DIV_TECHNOPEDAGOGIE', 'tutorat.valider', parseInt(b.pole_id)), '📥 Fiche tutorat à valider',
      `${req.user.prenom} ${req.user.nom} a soumis une fiche tutorat : ${formation?.nom || ''} (${b.niveau} ${b.semestre_code}).`);
    chefs.forEach(c => sendEmail({
      to: c.email,
      subject: '[SUIVI PÉDAGOGIQUE] Fiche tutorat à valider',
      html: `<p>Une nouvelle fiche de suivi tutorat attend votre validation : <strong>${formation?.nom || ''}</strong> (${b.niveau} ${b.semestre_code}), du ${b.date_debut} au ${b.date_fin}.</p>`,
    }));
  }

  db.prepare('INSERT INTO audit_logs (user_id, action, module, detail) VALUES (?, ?, ?, ?)')
    .run(req.user.id, 'CREATE_TUTORAT', 'TUTORAT', `Fiche #${r.lastInsertRowid} (${statut_fiche})`);

  res.status(201).json(db.prepare('SELECT * FROM tutorat WHERE id = ?').get(r.lastInsertRowid));
});

// POST /api/tutorat/:id/valider — validation de la fiche par le Chef div. Technopédagogie
router.post('/:id/valider', auth, requirePerm('tutorat.valider'), (req, res) => {
  const { decision } = req.body; // VALIDEE | REJETEE
  if (!['VALIDEE', 'REJETEE'].includes(decision)) return res.status(400).json({ error: 'Décision invalide' });
  const db = getDb();
  const t = db.prepare('SELECT * FROM tutorat WHERE id = ?').get(req.params.id);
  if (!t) return res.status(404).json({ error: 'Fiche introuvable' });
  if (horsPerimetre(req.user, t.pole_id, 'tutorat.valider')) return res.status(403).json({ error: HORS_PERIMETRE });
  if (t.statut_fiche !== 'SOUMISE') return res.status(409).json({ error: 'Cette fiche a déjà été traitée' });

  db.prepare("UPDATE tutorat SET statut_fiche = ?, valide_par = ?, date_validation = datetime('now'), updated_at = datetime('now') WHERE id = ?")
    .run(decision, req.user.id, req.params.id);

  // Notifier le responsable de formation créateur
  const createur = db.prepare('SELECT * FROM users WHERE id = ?').get(t.created_by);
  if (createur) {
    const formation = t.formation_id ? db.prepare('SELECT nom FROM formations WHERE id = ?').get(t.formation_id) : null;
    const msg = decision === 'VALIDEE'
      ? `Votre fiche tutorat ${formation?.nom || ''} (${t.niveau} ${t.semestre_code}) a été validée — le suivi PLATEFORMES ET TUTORATS démarre.`
      : `Votre fiche tutorat ${formation?.nom || ''} (${t.niveau} ${t.semestre_code}) a été rejetée.`;
    db.prepare('INSERT INTO notifications (user_id, titre, message, type, lien) VALUES (?, ?, ?, ?, ?)')
      .run(createur.id, decision === 'VALIDEE' ? '✅ Fiche tutorat validée' : '❌ Fiche tutorat rejetée', msg, 'TUTORAT', '/tutorat');
    sendEmail({ to: createur.email, subject: `[SUIVI PÉDAGOGIQUE] Fiche tutorat ${decision === 'VALIDEE' ? 'validée' : 'rejetée'}`, html: `<p>${msg}</p>` });
  }

  res.json(db.prepare('SELECT * FROM tutorat WHERE id = ?').get(req.params.id));
});

// PUT /api/tutorat/:id — mise à jour (indicateurs = Chef div. Technopédagogie ; dates = créateur aussi)
router.put('/:id', auth, (req, res) => {
  const db = getDb();
  const prev = db.prepare('SELECT * FROM tutorat WHERE id = ?').get(req.params.id);
  if (!prev) return res.status(404).json({ error: 'Fiche introuvable' });

  if (horsPerimetre(req.user, prev.pole_id, 'tutorat.suivre', 'tutorat.creer')) return res.status(403).json({ error: HORS_PERIMETRE });
  const estChef = peut(req.user, 'tutorat.suivre');
  const estCreateurRF = !req.user.retraits.has('tutorat.creer') && (hasRole(req.user, 'RESPONSABLE_FORMATION') || peut(req.user, 'tutorat.creer')) && prev.created_by === req.user.id;
  if (!estChef && !estCreateurRF) {
    return res.status(403).json({ error: 'Modification réservée aux Chefs de division, à la Direction et au créateur de la fiche.' });
  }

  const INDICATEURS = ['plateforme_cours', 'cours', 'enrolement_tuteurs', 'enrolement_etudiants',
    'enrolement_enseignants', 'etat_tutorat', 'date_demarree_le', 'date_terminee_le'];
  const champsDemandes = FIELDS.filter(f => f in req.body);

  // Le responsable de formation créateur ne peut ajuster que les dates prévues et observations
  if (!estChef && champsDemandes.some(f => INDICATEURS.includes(f))) {
    return res.status(403).json({ error: 'Seul le Chef de division Technopédagogie met à jour la section PLATEFORMES ET TUTORATS.' });
  }

  // Fiche issue du planning annuel : ses dates sont pilotées par l'activité liée
  if (prev.activite_id && ['date_debut', 'date_fin'].some(f => f in req.body)) {
    return res.status(409).json({ error: 'Cette fiche est liée au Planning annuel : modifiez les dates de l\'activité dans le planning.' });
  }

  // Les dates modifiées doivent rester dans les plages TUTORAT du Planning annuel
  if (['date_debut', 'date_fin'].some(f => f in req.body)) {
    const errPlage = controlePlageTutorat(db, {
      annee_id: prev.annee_id, pole_id: prev.pole_id,
      date_debut: req.body.date_debut ?? prev.date_debut,
      date_fin: req.body.date_fin ?? prev.date_fin,
    });
    if (errPlage) return res.status(422).json({ error: errPlage, hors_plage: true });
  }

  // Les indicateurs ne se remplissent qu'après validation de la fiche
  if (estChef && prev.statut_fiche === 'SOUMISE' && champsDemandes.some(f => INDICATEURS.includes(f))) {
    return res.status(409).json({ error: 'Validez d\'abord la fiche avant de renseigner PLATEFORMES ET TUTORATS.' });
  }

  // Verrou métier : l'état tutorat reste « En attente de démarrage » tant que tout n'est pas OK
  if (req.body.etat_tutorat && req.body.etat_tutorat !== 'PAS_DEMARRE') {
    const apres = { ...prev, ...req.body };
    if (!toutEstOK(apres)) {
      return res.status(422).json({
        error: 'Tout doit être OK avant de démarrer : plateforme disponible, cours disponibles et les 3 enrôlements effectifs.',
        verrou_etat: true,
      });
    }
  }

  const sets = [];
  const vals = [];
  for (const f of champsDemandes) { sets.push(`${f}=?`); vals.push(req.body[f]); }
  if (sets.length) {
    vals.push(req.params.id);
    db.prepare(`UPDATE tutorat SET ${sets.join(', ')}, updated_at=datetime('now') WHERE id=?`).run(...vals);
  }

  // Modification par le créateur (Responsable pédagogique) d'une fiche déjà validée :
  // la fiche repasse SOUMISE et le Chef division Technopédagogie doit la re-valider.
  if (!estChef && sets.length > 0 && prev.statut_fiche === 'VALIDEE') {
    db.prepare("UPDATE tutorat SET statut_fiche = 'SOUMISE', updated_at = datetime('now') WHERE id = ?").run(req.params.id);
    const filiere = prev.formation_id ? db.prepare('SELECT nom FROM formations WHERE id = ?').get(prev.formation_id) : null;
    const chefs = comptesAvec(db, 'CHEF_DIV_TECHNOPEDAGOGIE', 'tutorat.valider', prev.pole_id);
    const ins = db.prepare('INSERT INTO notifications (user_id, titre, message, type, lien) VALUES (?, ?, ?, ?, ?)');
    for (const c of chefs) {
      const msg = `${req.user.prenom} ${req.user.nom} a modifié la fiche tutorat ${filiere?.nom || ''} (${prev.niveau || ''} ${prev.semestre_code || ''}) : elle repasse en attente de votre validation.`;
      ins.run(c.id, '📝 Fiche tutorat modifiée — à revalider', msg, 'TUTORAT', '/tutorat');
      sendEmail({ to: c.email, subject: '[SUIVI PÉDAGOGIQUE] Fiche tutorat modifiée — à revalider', html: `<p>${msg}</p>` });
    }
  }

  // Notifier si l'état global du tutorat change
  if (req.body.etat_tutorat && req.body.etat_tutorat !== prev.etat_tutorat) {
    const labels = { PAS_DEMARRE: 'Pas encore démarré', EN_COURS: 'En cours', TERMINE: 'Terminé' };
    const filiere = prev.formation_id ? db.prepare('SELECT nom FROM formations WHERE id = ?').get(prev.formation_id) : null;
    notifierConcernes({
      pole_id: prev.pole_id,
      titre: 'Tutorat — changement d\'état',
      message: `Le tutorat${filiere ? ` (${filiere.nom})` : ''} est maintenant : ${labels[req.body.etat_tutorat]}.`,
      type: 'TUTORAT',
      lien: '/tutorat',
    });
  }

  res.json(db.prepare('SELECT * FROM tutorat WHERE id = ?').get(req.params.id));
});

// POST /api/tutorat/:id/signaler-retard — créer un incident lié au non-respect des dates
router.post('/:id/signaler-retard', auth, requirePerm('tutorat.suivre'), (req, res) => {
  const db = getDb();
  const t = db.prepare('SELECT * FROM tutorat WHERE id = ?').get(req.params.id);
  if (!t) return res.status(404).json({ error: 'Fiche introuvable' });
  if (horsPerimetre(req.user, t.pole_id, 'tutorat.suivre', 'tutorat.supprimer')) return res.status(403).json({ error: HORS_PERIMETRE });

  const filiere = t.formation_id ? db.prepare('SELECT nom FROM formations WHERE id = ?').get(t.formation_id) : null;
  const { description, consequence_tutorat, consequence_calendrier } = req.body;

  const titre = `Retard tutorat${filiere ? ` — ${filiere.nom}` : ''}${t.promotion_id ? ` (${db.prepare('SELECT code FROM promotions WHERE id = ?').get(t.promotion_id)?.code || ''})` : ''}`;
  const r = db.prepare(`
    INSERT INTO incidents (titre, description, type_incident, gravite, statut, signale_par,
      pole_id, date_debut, date_incident, consequence_tutorat, consequence_calendrier, ref_type, ref_id)
    VALUES (?, ?, 'RETARD', 'HAUTE', 'OUVERT', ?, ?, date('now'), date('now'), ?, ?, 'TUTORAT', ?)
  `).run(titre,
    description || `Les dates du tutorat (début: ${t.date_debut || '—'}, fin: ${t.date_fin || '—'}) n'ont pas été respectées.`,
    req.user.id, t.pole_id || null,
    consequence_tutorat || 'Fin prolongée', consequence_calendrier || null, t.id);

  notifierConcernes({
    pole_id: t.pole_id,
    titre: `🚨 ${titre}`,
    message: `Un retard a été signalé sur le tutorat${filiere ? ` (${filiere.nom})` : ''}.`,
    type: 'INCIDENT',
    lien: '/incidents',
  });

  db.prepare('INSERT INTO audit_logs (user_id, action, module, detail) VALUES (?, ?, ?, ?)')
    .run(req.user.id, 'CREATE_INCIDENT', 'TUTORAT', titre);

  res.status(201).json(db.prepare('SELECT * FROM incidents WHERE id = ?').get(r.lastInsertRowid));
});

// DELETE /api/tutorat/:id
// Suppression : Directeur DFIP, Admin, Chef div Technopédagogie, Chef div DFE
router.delete('/:id', auth, requirePerm('tutorat.supprimer'), (req, res) => {
  const db = getDb();
  const t = db.prepare('SELECT id, activite_id, pole_id FROM tutorat WHERE id = ?').get(req.params.id);
  if (!t) return res.status(404).json({ error: 'Fiche introuvable' });
  if (horsPerimetre(req.user, t.pole_id, 'tutorat.suivre', 'tutorat.supprimer')) return res.status(403).json({ error: HORS_PERIMETRE });
  if (t.activite_id) {
    return res.status(409).json({ error: 'Fiche liée au Planning annuel : supprimez l\'activité dans le planning.' });
  }
  db.prepare('DELETE FROM tutorat WHERE id = ?').run(req.params.id);
  db.prepare('INSERT INTO audit_logs (user_id, action, module, detail) VALUES (?, ?, ?, ?)')
    .run(req.user.id, 'DELETE_TUTORAT', 'TUTORAT', `id=${req.params.id}`);
  res.json({ message: 'Fiche supprimée' });
});

module.exports = router;
