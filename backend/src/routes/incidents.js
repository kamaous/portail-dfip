const express = require('express');
const { getDb } = require('../db/connection');
const { auth } = require('../middleware/auth');
const { peut, requirePerm, poleImpose, horsPerimetre } = require('../permissions');
const { sendEmail, templates } = require('../services/email');

const router = express.Router();

// GET /api/incidents
router.get('/', auth, (req, res) => {
  const db = getDb();
  const { statut, gravite, pole_id } = req.query;

  let query = `
    SELECT i.*,
      sp.nom as signale_par_nom, sp.prenom as signale_par_prenom,
      aa.nom as assigne_a_nom, aa.prenom as assigne_a_prenom,
      p.nom as pole_nom, pf.nom as filiere_nom
    FROM incidents i
    JOIN users sp ON sp.id = i.signale_par
    LEFT JOIN users aa ON aa.id = i.assigne_a
    LEFT JOIN poles p ON p.id = i.pole_id
    LEFT JOIN promo_filieres pf ON pf.id = i.promo_filiere_id
    WHERE 1=1
  `;
  const params = [];

  if (statut) { query += ' AND i.statut = ?'; params.push(statut); }
  if (gravite) { query += ' AND i.gravite = ?'; params.push(gravite); }
  if (pole_id) { query += ' AND i.pole_id = ?'; params.push(pole_id); }

  // Membres de pôle voient leurs incidents + ceux de leur pôle
  if (req.user.role === 'MEMBRE_POLE') {
    query += ' AND (i.signale_par = ? OR i.assigne_a = ? OR i.pole_id = ?)';
    params.push(req.user.id, req.user.id, req.user.pole_id || -1);
  }

  if (poleImpose(req.user) !== null) { query += ' AND (i.pole_id = ? OR i.signale_par = ?)'; params.push(poleImpose(req.user), req.user.id); }
  query += " ORDER BY CASE i.gravite WHEN 'CRITIQUE' THEN 1 WHEN 'HAUTE' THEN 2 WHEN 'MOYENNE' THEN 3 ELSE 4 END, i.created_at DESC";
  res.json(db.prepare(query).all(...params));
});

// GET /api/incidents/stats
router.get('/stats', auth, (req, res) => {
  const db = getDb();
  const total = db.prepare('SELECT COUNT(*) as cnt FROM incidents').get();
  const ouverts = db.prepare("SELECT COUNT(*) as cnt FROM incidents WHERE statut = 'OUVERT'").get();
  const byGravite = db.prepare('SELECT gravite, COUNT(*) as cnt FROM incidents GROUP BY gravite').all();
  const byStatut = db.prepare('SELECT statut, COUNT(*) as cnt FROM incidents GROUP BY statut').all();
  res.json({ total: total.cnt, ouverts: ouverts.cnt, by_gravite: byGravite, by_statut: byStatut });
});

// GET /api/incidents/:id
router.get('/:id', auth, (req, res) => {
  const db = getDb();
  const incident = db.prepare(`
    SELECT i.*,
      sp.nom as signale_par_nom, sp.prenom as signale_par_prenom,
      aa.nom as assigne_a_nom, aa.prenom as assigne_a_prenom,
      p.nom as pole_nom
    FROM incidents i
    JOIN users sp ON sp.id = i.signale_par
    LEFT JOIN users aa ON aa.id = i.assigne_a
    LEFT JOIN poles p ON p.id = i.pole_id
    WHERE i.id = ?
  `).get(req.params.id);

  if (!incident) return res.status(404).json({ error: 'Incident non trouvé' });

  const commentaires = db.prepare(`
    SELECT ic.*, u.nom, u.prenom, u.role
    FROM incident_commentaires ic
    JOIN users u ON u.id = ic.user_id
    WHERE ic.incident_id = ?
    ORDER BY ic.created_at ASC
  `).all(req.params.id);

  const historique = db.prepare(`
    SELECT ih.*, u.nom, u.prenom FROM incident_historique ih
    LEFT JOIN users u ON u.id = ih.par
    WHERE ih.incident_id = ? ORDER BY ih.created_at DESC
  `).all(req.params.id);

  res.json({ ...incident, commentaires, historique });
});

// Types officiels d'incidents et de conséquences
const TYPES_INCIDENT = ['GREVE', 'FETE', 'FERIE', 'EVENEMENT', 'INCIDENT_TECHNIQUE', 'AUTRE'];
const CONSEQ_EVAL = ['REPORT', 'ANNULATION', 'RALLONGE', 'ARRET', 'AUTRE'];

// POST /api/incidents
// Remontée d'incidents réservée aux : Responsables pédagogiques des pôles,
// Chef division DFE (formations & évaluations), Chef division Technopédagogie (+ direction/admin)
router.post('/', auth, requirePerm('incidents.declarer'), (req, res) => {
  const { titre, description, type_incident, gravite, pole_id, promo_filiere_id, module,
          date_incident, date_debut, date_fin, assigne_a,
          consequence_examens, consequence_tutorat, consequence_calendrier,
          conseq_eval, conseq_tutorat, promotion_id, formation_id, niveau, semestre_code, session_num,
          ref_type, ref_id } = req.body;
  if (!titre || !description) return res.status(400).json({ error: 'Nom et description détaillée requis' });
  if (horsPerimetre(req.user, pole_id, 'incidents.declarer')) return res.status(403).json({ error: 'Choisissez votre pôle : votre profil y est limité.' });
  if (type_incident && !TYPES_INCIDENT.includes(type_incident) && !['ACADEMIQUE', 'ADMINISTRATIF', 'TECHNIQUE', 'COMPORTEMENT', 'RETARD', 'REPORT_EXAMEN', 'ANNULATION_EXAMEN'].includes(type_incident)) {
    return res.status(400).json({ error: 'Type d\'incident invalide' });
  }
  if (conseq_eval && !CONSEQ_EVAL.includes(conseq_eval)) {
    return res.status(400).json({ error: 'Conséquence évaluations invalide' });
  }

  const db = getDb();

  // Auto-assigner au Directeur si gravité critique et pas d'assignation
  let assigneId = assigne_a || null;
  if (!assigneId && gravite === 'CRITIQUE') {
    const directeur = db.prepare("SELECT id FROM users WHERE role = 'DIRECTEUR' AND actif = 1 LIMIT 1").get();
    assigneId = directeur?.id || null;
  }

  // Pôle(s) concerné(s) : un id, une LISTE d'ids (un incident créé par pôle),
  // ou rien = « Tous les pôles » (incident général, visible partout)
  const polesCibles = (Array.isArray(pole_id) ? pole_id : [pole_id]).filter(Boolean);
  const cibles = polesCibles.length ? polesCibles : [null];

  const insert = db.prepare(`
    INSERT INTO incidents (titre, description, type_incident, gravite, signale_par, assigne_a,
      pole_id, promo_filiere_id, module, date_incident, date_debut, date_fin,
      consequence_examens, consequence_tutorat, consequence_calendrier,
      conseq_eval, conseq_tutorat, promotion_id, formation_id, niveau, semestre_code, session_num,
      ref_type, ref_id)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const crees = [];
  for (const cible of cibles) {
    const result = insert.run(titre, description, type_incident || 'AUTRE', gravite || 'FAIBLE', req.user.id, assigneId,
      cible || null, promo_filiere_id || null, module || null,
      date_incident || date_debut || null, date_debut || null, date_fin || null,
      consequence_examens || null, consequence_tutorat || null, consequence_calendrier || null,
      conseq_eval || null, conseq_tutorat || null,
      promotion_id || null, formation_id || null, niveau || null, semestre_code || null, session_num || null,
      ['TUTORAT', 'SESSION_EXAMEN'].includes(ref_type) ? ref_type : null, ref_id || null);
    crees.push(db.prepare('SELECT * FROM incidents WHERE id = ?').get(result.lastInsertRowid));
  }
  const incident = crees[0];
  const suffixePoles = cibles.length > 1 ? ` (${cibles.length} pôles)` : '';

  // Notifier l'assigné (une seule fois, même pour plusieurs pôles)
  if (assigneId) {
    const assigne = db.prepare('SELECT * FROM users WHERE id = ?').get(assigneId);
    if (assigne) {
      db.prepare(`INSERT INTO notifications (user_id, titre, message, type, lien) VALUES (?, ?, ?, ?, ?)`)
        .run(assigne.id, '🚨 Incident signalé', `${req.user.prenom} ${req.user.nom} : "${titre}"${suffixePoles}`, 'INCIDENT', `/incidents/${incident.id}`);
      const tpl = templates.nouvelIncident(assigne, req.user, incident);
      sendEmail({ to: assigne.email, ...tpl });
    }
  }

  // Notifier le Directeur pour tout incident grave (une seule fois)
  if (['CRITIQUE', 'HAUTE'].includes(gravite || 'FAIBLE')) {
    const directeurs = db.prepare("SELECT * FROM users WHERE role IN ('DIRECTEUR', 'CHEF_SERVICE') AND actif = 1").all();
    directeurs.forEach(d => {
      if (d.id !== assigneId) {
        db.prepare(`INSERT INTO notifications (user_id, titre, message, type, lien) VALUES (?, ?, ?, ?, ?)`)
          .run(d.id, '⚠️ Incident grave signalé', `Gravité ${gravite} : "${titre}"${suffixePoles}`, 'ALERTE', `/incidents/${incident.id}`);
      }
    });
  }

  db.prepare(`INSERT INTO audit_logs (user_id, action, module, detail) VALUES (?, ?, ?, ?)`)
    .run(req.user.id, 'CREATE_INCIDENT', 'INCIDENTS', `${titre}${suffixePoles}`);

  res.status(201).json(crees.length === 1 ? incident : crees);
});

// PUT /api/incidents/:id/statut
/* GET /api/incidents/:id/cibles — éléments impactés candidats pour la résolution :
   évaluations et fiches tutorat du périmètre de l'incident (pôle, période de
   chevauchement) auxquels la décision pourra s'appliquer AUTOMATIQUEMENT. */
router.get('/:id/cibles', auth, (req, res) => {
  const db = getDb();
  const inc = db.prepare('SELECT * FROM incidents WHERE id = ?').get(req.params.id);
  if (!inc) return res.status(404).json({ error: 'Incident non trouvé' });
  const debut = inc.date_debut || inc.date_incident;
  const fin = inc.date_fin || debut;
  const toucheEval = !!(inc.conseq_eval || inc.consequence_examens);
  const toucheTutorat = !!(inc.conseq_tutorat || inc.consequence_tutorat);
  const toutType = !toucheEval && !toucheTutorat; // aucune conséquence précisée → proposer les deux

  let evaluations = [];
  if (toucheEval || toutType) {
    let sql = `
      SELECT se.id, se.date_demarrage, se.date_fin_prevue, se.heure_debut, se.heure_fin,
             se.session_num, se.niveau, se.semestre_code, se.etat, se.activite_id,
             f.code as fc, f.nom as fn, p.code as pc, pr.code as promo
      FROM sessions_examen se
      LEFT JOIN formations f ON f.id = se.formation_id
      LEFT JOIN poles p ON p.id = se.pole_id
      LEFT JOIN promotions pr ON pr.id = se.promotion_id
      WHERE se.etat NOT IN ('ANNULE')`;
    const params = [];
    if (inc.pole_id) { sql += ' AND se.pole_id = ?'; params.push(inc.pole_id); }
    if (debut) { sql += ' AND se.date_demarrage IS NOT NULL AND se.date_demarrage <= ? AND COALESCE(se.date_fin_prevue, se.date_demarrage) >= ?'; params.push(fin, debut); }
    sql += ' ORDER BY se.date_demarrage LIMIT 40';
    evaluations = db.prepare(sql).all(...params).map(e => ({
      type: 'SESSION_EXAMEN', id: e.id,
      libelle: `${e.pc || ''} · ${e.fc || e.fn || 'Formation —'} ${e.promo || ''} ${e.niveau || ''} ${e.semestre_code || ''} · ${e.date_demarrage || '—'} → ${e.date_fin_prevue || '—'}${e.heure_debut ? ` (${e.heure_debut}-${e.heure_fin || ''})` : ''}${e.etat === 'SUSPENDU' ? ' ⏸' : ''}${e.activite_id ? ' · 🔗 issue du planning' : ''}`,
      lie: inc.ref_type === 'SESSION_EXAMEN' && inc.ref_id === e.id,
    }));
  }

  let tutorats = [];
  if (toucheTutorat || toutType) {
    let sql = `
      SELECT t.id, t.date_debut, t.date_fin, t.niveau, t.semestre_code,
             f.code as fc, f.nom as fn, p.code as pc, pr.code as promo
      FROM tutorat t
      LEFT JOIN formations f ON f.id = t.formation_id
      LEFT JOIN poles p ON p.id = t.pole_id
      LEFT JOIN promotions pr ON pr.id = t.promotion_id
      WHERE t.statut_fiche != 'REJETEE'`;
    const params = [];
    if (inc.pole_id) { sql += ' AND t.pole_id = ?'; params.push(inc.pole_id); }
    if (debut) { sql += ' AND t.date_debut IS NOT NULL AND t.date_debut <= ? AND COALESCE(t.date_fin, t.date_debut) >= ?'; params.push(fin, debut); }
    sql += ' ORDER BY t.date_debut LIMIT 40';
    tutorats = db.prepare(sql).all(...params).map(t => ({
      type: 'TUTORAT', id: t.id,
      libelle: `${t.pc || ''} · ${t.fc || t.fn || 'Formation —'} ${t.promo || ''} ${t.niveau || ''} ${t.semestre_code || ''} · ${t.date_debut || '—'} → ${t.date_fin || '—'}`,
      lie: inc.ref_type === 'TUTORAT' && inc.ref_id === t.id,
    }));
  }

  res.json({ evaluations, tutorats });
});

/* POST /api/incidents/:id/resoudre — RÉSOLUTION DÉCISIONNELLE du Directeur DFIP.
   La décision est appliquée AUTOMATIQUEMENT aux éléments impactés : les cibles[]
   cochées dans la boîte de dialogue (évaluations / fiches tutorat du périmètre),
   sinon l'élément lié à l'incident.
   - PROLONGER : fin + N jours       - REPORTER  : période décalée (durée conservée)
   - FIN_SEULE : nouvelle fin        - SUSPENDRE / ANNULER : changement d'état
   - INTACT    : dates conservées, décision documentée */
router.post('/:id/resoudre', auth, requirePerm('incidents.resoudre'), (req, res) => {
  const { decision, jours, nouvelle_date, nouvelle_fin, resolution, cibles } = req.body;
  if (!['PROLONGER', 'REPORTER', 'ANNULER', 'SUSPENDRE', 'FIN_SEULE', 'INTACT'].includes(decision)) {
    return res.status(400).json({ error: 'Décision invalide' });
  }
  if (!resolution?.trim()) {
    return res.status(400).json({ error: 'La description documentée de la résolution est obligatoire.' });
  }
  const db = getDb();
  const inc = db.prepare('SELECT * FROM incidents WHERE id = ?').get(req.params.id);
  if (!inc) return res.status(404).json({ error: 'Incident non trouvé' });

  if (horsPerimetre(req.user, inc.pole_id, 'incidents.resoudre')) return res.status(403).json({ error: 'Cet incident n\'appartient pas à votre pôle.' });

  const addJours = (dateStr, n) => {
    const d = new Date(`${dateStr}T00:00:00`); d.setDate(d.getDate() + n);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };
  const actions = [];

  // Cibles : cochées dans la boîte de dialogue, sinon l'élément lié à l'incident
  const listeCibles0 = (Array.isArray(cibles) && cibles.length
    ? cibles.filter(c => ['TUTORAT', 'SESSION_EXAMEN'].includes(c.type) && c.id)
    : (inc.ref_type && inc.ref_id ? [{ type: inc.ref_type, id: inc.ref_id }] : []));
  // Profil limité à un pôle : seules les fiches de son pôle
  const listeCibles = listeCibles0.filter(c => (poleImpose(req.user) === null && !req.user.ajouts.has('incidents.resoudre'))
    || !horsPerimetre(req.user, db.prepare(`SELECT pole_id FROM ${c.type === 'TUTORAT' ? 'tutorat' : 'sessions_examen'} WHERE id = ?`).get(c.id)?.pole_id, 'incidents.resoudre'));

  for (const cible of listeCibles) {
    if (cible.type === 'TUTORAT') {
      const t = db.prepare(`
        SELECT t.*, f.code as fc, f.nom as fn, p.code as pc, pr.code as promo
        FROM tutorat t LEFT JOIN formations f ON f.id = t.formation_id
        LEFT JOIN poles p ON p.id = t.pole_id LEFT JOIN promotions pr ON pr.id = t.promotion_id
        WHERE t.id = ?`).get(cible.id);
      if (!t) continue;
      const lbl = `tutorat ${[t.pc, t.fc || t.fn, t.promo, t.niveau].filter(Boolean).join(' ')}`;
      if (decision === 'PROLONGER' && Number(jours) > 0 && t.date_fin) {
        const nf = addJours(t.date_fin, Number(jours));
        db.prepare("UPDATE tutorat SET date_fin = ?, updated_at = datetime('now') WHERE id = ?").run(nf, t.id);
        actions.push(`${lbl} : fin prolongée de ${Number(jours)} j (${t.date_fin} → ${nf})`);
      } else if (decision === 'REPORTER' && nouvelle_date && t.date_debut) {
        const delta = Math.round((Date.parse(nouvelle_date) - Date.parse(t.date_debut)) / 86400000);
        const nf = t.date_fin ? addJours(t.date_fin, delta) : null;
        db.prepare("UPDATE tutorat SET date_debut = ?, date_fin = COALESCE(?, date_fin), updated_at = datetime('now') WHERE id = ?")
          .run(nouvelle_date, nf, t.id);
        actions.push(`${lbl} : reporté au ${nouvelle_date} (décalage ${delta} j)`);
      } else if (decision === 'FIN_SEULE' && nouvelle_fin) {
        db.prepare("UPDATE tutorat SET date_fin = ?, updated_at = datetime('now') WHERE id = ?").run(nouvelle_fin, t.id);
        actions.push(`${lbl} : fin modifiée (${t.date_fin || '—'} → ${nouvelle_fin})`);
      } else if (decision === 'ANNULER') {
        db.prepare("UPDATE tutorat SET observations = COALESCE(observations, '') || ' [ARRÊTÉ suite à incident #' || ? || ']', updated_at = datetime('now') WHERE id = ?")
          .run(inc.id, t.id);
        actions.push(`${lbl} : arrêt documenté dans la fiche`);
      } else if (decision === 'SUSPENDRE') {
        db.prepare("UPDATE tutorat SET observations = COALESCE(observations, '') || ' [SUSPENDU suite à incident #' || ? || ']', updated_at = datetime('now') WHERE id = ?")
          .run(inc.id, t.id);
        actions.push(`${lbl} : suspension documentée dans la fiche`);
      }
    } else {
      const s = db.prepare(`
        SELECT se.*, f.code as fc, f.nom as fn, p.code as pc, pr.code as promo
        FROM sessions_examen se LEFT JOIN formations f ON f.id = se.formation_id
        LEFT JOIN poles p ON p.id = se.pole_id LEFT JOIN promotions pr ON pr.id = se.promotion_id
        WHERE se.id = ?`).get(cible.id);
      if (!s) continue;
      const lbl = `évaluation ${[s.pc, s.fc || s.fn, s.promo, s.niveau, s.semestre_code].filter(Boolean).join(' ')}`;
      if (decision === 'PROLONGER' && Number(jours) > 0 && s.date_fin_prevue) {
        const nf = addJours(s.date_fin_prevue, Number(jours));
        db.prepare("UPDATE sessions_examen SET date_fin_prevue = ?, updated_at = datetime('now') WHERE id = ?").run(nf, s.id);
        actions.push(`${lbl} : fin prolongée de ${Number(jours)} j (${s.date_fin_prevue} → ${nf})`);
      } else if (decision === 'REPORTER' && nouvelle_date && s.date_demarrage) {
        const delta = Math.round((Date.parse(nouvelle_date) - Date.parse(s.date_demarrage)) / 86400000);
        const nf = s.date_fin_prevue ? addJours(s.date_fin_prevue, delta) : null;
        db.prepare("UPDATE sessions_examen SET date_demarrage = ?, date_fin_prevue = COALESCE(?, date_fin_prevue), updated_at = datetime('now') WHERE id = ?")
          .run(nouvelle_date, nf, s.id);
        actions.push(`${lbl} : reportée au ${nouvelle_date} (décalage ${delta} j)`);
      } else if (decision === 'FIN_SEULE' && nouvelle_fin) {
        db.prepare("UPDATE sessions_examen SET date_fin_prevue = ?, updated_at = datetime('now') WHERE id = ?").run(nouvelle_fin, s.id);
        actions.push(`${lbl} : fin modifiée (${s.date_fin_prevue || '—'} → ${nouvelle_fin})`);
      } else if (decision === 'ANNULER') {
        db.prepare("UPDATE sessions_examen SET etat = 'ANNULE', updated_at = datetime('now') WHERE id = ?").run(s.id);
        actions.push(`${lbl} : ANNULÉE`);
      } else if (decision === 'SUSPENDRE') {
        db.prepare("UPDATE sessions_examen SET etat = 'SUSPENDU', updated_at = datetime('now') WHERE id = ?").run(s.id);
        actions.push(`${lbl} : SUSPENDUE`);
      }
    }
  }

  const LBL = { PROLONGER: `Prolongation${Number(jours) > 0 ? ` de ${Number(jours)} j` : ''}`, REPORTER: `Report${nouvelle_date ? ` au ${nouvelle_date}` : ''}`, ANNULER: 'Annulation', SUSPENDRE: 'Suspension', FIN_SEULE: `Nouvelle date de fin${nouvelle_fin ? ` : ${nouvelle_fin}` : ''}`, INTACT: 'Dates conservées' };
  const texte = `[Décision DFIP : ${LBL[decision]}] ${resolution.trim()}${actions.length ? ` · Effets appliqués : ${actions.join(' ; ')}` : ''}`;
  db.prepare("UPDATE incidents SET statut = 'RESOLU', resolution = ?, date_resolution = datetime('now'), updated_at = datetime('now') WHERE id = ?")
    .run(texte, inc.id);

  const signalePar = db.prepare('SELECT * FROM users WHERE id = ?').get(inc.signale_par);
  if (signalePar) {
    db.prepare('INSERT INTO notifications (user_id, titre, message, type, lien) VALUES (?, ?, ?, ?, ?)')
      .run(signalePar.id, '✅ Incident résolu — décision du DFIP', `"${inc.titre}" : ${LBL[decision]}. ${resolution.trim()}`, 'SUCCES', '/incidents');
    sendEmail({
      to: signalePar.email,
      subject: '[SUIVI PÉDAGOGIQUE] Incident résolu — décision du Directeur',
      html: `<p>L'incident "<strong>${inc.titre}</strong>" a été résolu.</p><p><strong>Décision : ${LBL[decision]}</strong></p><p>${resolution.trim()}</p>${actions.length ? `<p>Effets appliqués : ${actions.join(' ; ')}</p>` : ''}`,
    });
  }
  db.prepare('INSERT INTO audit_logs (user_id, action, module, detail) VALUES (?, ?, ?, ?)')
    .run(req.user.id, 'RESOUDRE_INCIDENT', 'INCIDENTS', `#${inc.id} ${LBL[decision]}`);

  // Historisation structurée de la décision (affichée dans la fiche incident)
  db.prepare('INSERT INTO incident_historique (incident_id, decision, detail, avant, apres, par) VALUES (?, ?, ?, ?, ?, ?)')
    .run(inc.id, LBL[decision], resolution.trim(),
      actions.length ? actions.map(a => a.split('(')[1]?.split('→')[0]?.trim() || '').filter(Boolean).join(' ; ') || null : null,
      actions.length ? actions.join(' ; ') : null, req.user.id);

  res.json({ message: `Incident résolu — ${LBL[decision]}`, actions });
});

router.put('/:id/statut', auth, (req, res) => {
  const { statut, resolution } = req.body;
  const db = getDb();
  const incident = db.prepare('SELECT * FROM incidents WHERE id = ?').get(req.params.id);
  if (!incident) return res.status(404).json({ error: 'Incident non trouvé' });

  // Profil à permissions : résolution cochée, ou incident qui lui est assigné
  if ((req.user.perso || req.user.retraits.has('incidents.resoudre')) && incident.assigne_a !== req.user.id
      && (!peut(req.user, 'incidents.resoudre') || horsPerimetre(req.user, incident.pole_id))) {
    return res.status(403).json({ error: 'Accès refusé — permission insuffisante' });
  }

  const date_resolution = statut === 'RESOLU' ? "datetime('now')" : 'NULL';
  db.prepare(`
    UPDATE incidents SET statut = ?, resolution = ?,
      date_resolution = ${statut === 'RESOLU' ? date_resolution : 'NULL'},
      updated_at = datetime('now')
    WHERE id = ?
  `).run(statut, resolution || null, req.params.id);

  if (statut === 'RESOLU') {
    const signalePar = db.prepare('SELECT * FROM users WHERE id = ?').get(incident.signale_par);
    if (signalePar) {
      db.prepare(`INSERT INTO notifications (user_id, titre, message, type) VALUES (?, ?, ?, ?)`)
        .run(signalePar.id, '✅ Incident résolu', `"${incident.titre}" a été résolu.`, 'SUCCES');
      sendEmail({
        to: signalePar.email,
        subject: '[SUIVI PÉDAGOGIQUE] Incident résolu',
        html: `<p>L'incident "<strong>${incident.titre}</strong>" a été résolu.</p>${resolution ? `<p>Résolution : ${resolution}</p>` : ''}`
      });
    }
  }

  res.json({ message: 'Statut mis à jour' });
});

// POST /api/incidents/:id/commentaires
router.post('/:id/commentaires', auth, (req, res) => {
  const { contenu } = req.body;
  if (!contenu) return res.status(400).json({ error: 'Contenu requis' });

  const db = getDb();
  db.prepare('INSERT INTO incident_commentaires (incident_id, user_id, contenu) VALUES (?, ?, ?)').run(req.params.id, req.user.id, contenu);

  const incident = db.prepare('SELECT * FROM incidents WHERE id = ?').get(req.params.id);
  if (incident) {
    const notifId = incident.signale_par === req.user.id ? incident.assigne_a : incident.signale_par;
    if (notifId) {
      db.prepare(`INSERT INTO notifications (user_id, titre, message, type, lien) VALUES (?, ?, ?, ?, ?)`)
        .run(notifId, 'Nouveau commentaire', `Sur l'incident "${incident.titre}"`, 'INCIDENT', `/incidents/${req.params.id}`);
    }
  }

  res.status(201).json({ message: 'Commentaire ajouté' });
});

// DELETE /api/incidents/:id
/* PUT /api/incidents/:id — MODIFICATION d'un incident (correction d'erreurs de saisie).
   Autorisé au DÉCLARANT tant que l'incident n'est pas résolu, et à la Direction/Admin. */
router.put('/:id', auth, (req, res) => {
  const db = getDb();
  const inc = db.prepare('SELECT * FROM incidents WHERE id = ?').get(req.params.id);
  if (!inc) return res.status(404).json({ error: 'Incident non trouvé' });
  const estDirection = ['DIRECTEUR', 'ADMIN_PORTAIL'].includes(req.user.role);
  const estDeclarant = inc.signale_par === req.user.id;
  if (!estDirection && !(estDeclarant && inc.statut !== 'RESOLU')) {
    return res.status(403).json({ error: inc.statut === 'RESOLU'
      ? 'Incident résolu : seul le Directeur DFIP peut encore le modifier.'
      : 'Seul le déclarant (ou la Direction) peut modifier cet incident.' });
  }
  if (req.body.conseq_eval && !CONSEQ_EVAL.includes(req.body.conseq_eval)) {
    return res.status(400).json({ error: 'Conséquence évaluations invalide' });
  }
  const CHAMPS = ['titre', 'description', 'type_incident', 'gravite', 'pole_id', 'assigne_a',
    'date_incident', 'date_debut', 'date_fin', 'conseq_eval', 'conseq_tutorat',
    'consequence_examens', 'consequence_tutorat', 'consequence_calendrier',
    'promotion_id', 'formation_id', 'niveau', 'semestre_code', 'session_num'];
  const sets = [], vals = [];
  for (const c of CHAMPS) if (c in req.body) { sets.push(`${c}=?`); vals.push(req.body[c] === '' ? null : req.body[c]); }
  if (!sets.length) return res.status(400).json({ error: 'Aucun champ à modifier' });
  vals.push(inc.id);
  db.prepare(`UPDATE incidents SET ${sets.join(', ')}, updated_at=datetime('now') WHERE id=?`).run(...vals);
  db.prepare('INSERT INTO audit_logs (user_id, action, module, detail) VALUES (?, ?, ?, ?)')
    .run(req.user.id, 'UPDATE_INCIDENT', 'INCIDENTS', `#${inc.id} ${req.body.titre || inc.titre}`);
  res.json(db.prepare('SELECT * FROM incidents WHERE id = ?').get(inc.id));
});

/* Suppression : déclarant tant que non résolu, Direction/Admin toujours */
router.delete('/:id', auth, (req, res) => {
  const db = getDb();
  const inc = db.prepare('SELECT * FROM incidents WHERE id = ?').get(req.params.id);
  if (!inc) return res.status(404).json({ error: 'Incident non trouvé' });
  const estDirection = ['DIRECTEUR', 'ADMIN_PORTAIL'].includes(req.user.role);
  const estDeclarant = inc.signale_par === req.user.id;
  if (!estDirection && !(estDeclarant && inc.statut !== 'RESOLU')) {
    return res.status(403).json({ error: inc.statut === 'RESOLU'
      ? 'Incident résolu : seul le Directeur DFIP peut le supprimer.'
      : 'Seul le déclarant (ou la Direction) peut supprimer cet incident.' });
  }
  db.prepare('DELETE FROM incidents WHERE id = ?').run(req.params.id);
  db.prepare('INSERT INTO audit_logs (user_id, action, module, detail) VALUES (?, ?, ?, ?)')
    .run(req.user.id, 'DELETE_INCIDENT', 'INCIDENTS', `#${inc.id} ${inc.titre}`);
  res.json({ message: 'Incident supprimé' });
});

module.exports = router;
