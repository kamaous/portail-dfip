/* ===== RBAC — PERMISSIONS DU PORTAIL =====
   Deux familles de comptes :
   - RÔLES STANDARDS (Directeur, Chef de division, Responsable…) : leurs droits sont
     ceux du catalogue ci-dessous (« roles »). Ils reproduisent les règles métier et ne
     se modifient pas depuis l'interface.
   - PROFILS créés par l'administrateur avec leurs propres permissions (profils.permissions
     non nul). Principe : TOUT CE QUI N'EST PAS COCHÉ EST REFUSÉ. Leur rôle interne est
     « PROFIL », inconnu des contrôles par rôle, qui refusent donc par défaut.
   Les profils sans permissions (créés avant le RBAC) gardent leur fonctionnement :
   ils héritent des droits de leur rôle de base.

   Ce qui n'est PAS dans le catalogue n'est pas délégable : gestion des profils,
   suppression de comptes, options du Directeur DES, validation des suppressions par le
   Vice-Recteur. */

const { ROLES, ROLE_ALIAS } = require('./config');

const ROLE_PROFIL = 'PROFIL'; // rôle interne d'un profil à permissions propres
const METIER = ['DIRECTEUR', 'ADMIN_PORTAIL', 'CHEF_SERVICE', 'CHEF_DIV_TECHNOPEDAGOGIE', 'CHEF_DIV_EVALUATION',
  'RESPONSABLE_POLE', 'RESPONSABLE_PEDAGOGIQUE', 'RESPONSABLE_FORMATION'];
const DIR = ['DIRECTEUR', 'ADMIN_PORTAIL'];
const TOUS = [...ROLES, ...Object.values(ROLE_ALIAS)];

// [code, libellé, rôles standards qui la possèdent]
const CATALOGUE = [
  { module: 'general', label: 'Général', permissions: [
    ['tableau.voir', 'Voir le tableau de bord', METIER],
    ['tableau.exporter', 'Exporter les statistiques (Excel)', ['RECTEUR', 'VICE_RECTEUR', 'DIRECTEUR', 'CHEF_SERVICE', 'CHEF_DIV_TECHNOPEDAGOGIE', 'CHEF_DIV_EVALUATION', 'ADMIN_PORTAIL']],
    ['resume.voir', 'Voir le Résumé et le rapport PDF', METIER],
    ['prevision.voir', 'Voir la Prévision', METIER],
    ['taches.voir', 'Utiliser les tâches', METIER],
    ['reunions.voir', 'Utiliser les réunions', METIER],
  ] },
  { module: 'planning', label: 'Planning annuel et calendrier', permissions: [
    ['planning.voir', 'Voir le planning annuel', TOUS],
    ['planning.saisir', 'Ajouter des activités au planning (modifications soumises au Directeur)', [...DIR, 'RESPONSABLE_PEDAGOGIQUE']],
    ['planning.valider', 'Valider les demandes de modification du planning', ['DIRECTEUR']],
    ['calendrier.voir', 'Voir les jours fériés et vacances', METIER],
    ['calendrier.gerer', 'Ajouter / supprimer des jours fériés', DIR],
  ] },
  { module: 'tutorat', label: 'Tutorat', permissions: [
    ['tutorat.voir', 'Voir les fiches de tutorat', METIER],
    ['tutorat.creer', 'Créer des fiches', ['RESPONSABLE_FORMATION', 'CHEF_DIV_TECHNOPEDAGOGIE', ...DIR]],
    ['tutorat.valider', 'Valider / rejeter les fiches soumises', ['CHEF_DIV_TECHNOPEDAGOGIE', ...DIR]],
    ['tutorat.suivre', 'Renseigner les fiches (plateformes, cours, enrôlements)', ['CHEF_DIV_TECHNOPEDAGOGIE', 'CHEF_DIV_EVALUATION', ...DIR]],
    ['tutorat.supprimer', 'Supprimer des fiches', ['CHEF_DIV_TECHNOPEDAGOGIE', 'CHEF_DIV_EVALUATION', ...DIR]],
  ] },
  { module: 'evaluations', label: 'Évaluations', permissions: [
    ['evaluations.voir', 'Voir les évaluations', METIER],
    ['evaluations.creer', 'Créer des évaluations', ['RESPONSABLE_FORMATION', 'CHEF_DIV_EVALUATION', ...DIR]],
    ['evaluations.suivre', 'Valider et renseigner le suivi (épreuves, implémentation, état)', ['CHEF_DIV_EVALUATION', ...DIR]],
    ['evaluations.deliberer', 'Enregistrer les délibérations', ['RESPONSABLE_PEDAGOGIQUE']],
    ['evaluations.supprimer', 'Supprimer des évaluations', ['CHEF_DIV_EVALUATION', ...DIR]],
  ] },
  { module: 'incidents', label: 'Incidents et signalements', permissions: [
    ['incidents.voir', 'Voir les incidents', METIER],
    ['incidents.declarer', 'Déclarer un incident', ['RESPONSABLE_PEDAGOGIQUE', 'CHEF_DIV_EVALUATION', 'CHEF_DIV_TECHNOPEDAGOGIE', ...DIR]],
    ['incidents.resoudre', 'Résoudre un incident (décision)', DIR],
    ['signalements.creer', 'Signaler un problème sur une fiche', ['RESPONSABLE_FORMATION', 'RESPONSABLE_PEDAGOGIQUE']],
    ['signalements.traiter', 'Traiter les signalements', ['RESPONSABLE_PEDAGOGIQUE', ...DIR]],
  ] },
  { module: 'moodle', label: 'Suivi Moodle', permissions: [
    ['moodle.lier', 'Lier ses plateformes Moodle et voir leur suivi', ['RESPONSABLE_FORMATION', 'RESPONSABLE_PEDAGOGIQUE', ...DIR]],
    ['moodle.voir_tout', 'Voir les plateformes liées par les autres', DIR],
  ] },
  { module: 'statistiques', label: 'Statistiques et ENO', permissions: [
    ['statistiques.voir', 'Voir les statistiques', [...METIER, 'CHARGE_SCOLARITE', 'DIRECTEUR_DEVES']],
    ['statistiques.gerer_eno', 'Ajouter et modifier les ENO', [...DIR, 'DIRECTEUR_DEVES']],
    ['statistiques.effectifs', 'Saisir les effectifs', ['DIRECTEUR_DES']],
  ] },
  { module: 'administration', label: 'Administration', permissions: [
    ['referentiel.voir', 'Voir le référentiel (pôles, formations, promotions)', [...DIR, 'CHEF_SERVICE', 'VICE_RECTEUR', 'DIRECTEUR_DEVES']],
    ['referentiel.creer', 'Ajouter des pôles, formations, promotions', ['DIRECTEUR_DES']],
    ['referentiel.modifier', 'Modifier le référentiel', DIR],
    ['utilisateurs.voir', 'Voir les comptes', [...DIR, 'CHEF_SERVICE']],
    ['utilisateurs.gerer', 'Créer et modifier les comptes (hors direction et administrateurs)', DIR],
    ['connexions.voir', 'Voir l\'historique des connexions', DIR],
  ] },
];

const PAR_CODE = new Map();
for (const m of CATALOGUE) for (const [code, label, roles] of m.permissions) PAR_CODE.set(code, { code, label, roles, module: m.module });

// Une action suppose de voir son module : « tutorat.creer » entraîne « tutorat.voir »
function normaliser(liste) {
  const s = new Set((Array.isArray(liste) ? liste : []).filter(c => PAR_CODE.has(c)));
  for (const c of [...s]) {
    const voir = `${c.split('.')[0]}.voir`;
    if (PAR_CODE.has(voir)) s.add(voir);
  }
  return [...PAR_CODE.keys()].filter(c => s.has(c)); // ordre stable du catalogue
}

// Permissions d'un rôle standard (son rôle propre + son alias : DES = Directeur)
function permissionsRole(role) {
  const cible = ROLE_ALIAS[role];
  return [...PAR_CODE.values()].filter(p => p.roles.includes(role) || (cible && p.roles.includes(cible))).map(p => p.code);
}

/* Droits d'un compte : { role, roleBase, profil, perso, permissions:Set, perimetre }
   Renvoie null si le profil n'existe plus ou est désactivé (sauf si tolerant). */
function resoudreDroits(db, user, tolerant = false) {
  let roleBase = user.role;
  let profil = null;
  if (!ROLES.includes(user.role)) {
    profil = db.prepare(`SELECT * FROM profils WHERE code = ?${tolerant ? '' : ' AND actif = 1'}`).get(user.role);
    if (!profil) return null;
    roleBase = profil.base_role;
    if (profil.permissions !== null && profil.permissions !== undefined) {
      let liste = [];
      try { liste = JSON.parse(profil.permissions); } catch { /* illisible : aucun droit */ }
      return { role: ROLE_PROFIL, roleBase: ROLE_PROFIL, profil, perso: true,
        permissions: new Set(normaliser(liste)), perimetre: profil.perimetre === 'TOUS' ? 'TOUS' : 'POLE' };
    }
  }
  return { role: ROLE_ALIAS[roleBase] || roleBase, roleBase, profil, perso: false,
    permissions: new Set(permissionsRole(roleBase)), perimetre: null };
}

const peut = (user, perm) => !!user?.permissions?.has?.(perm);

function requirePerm(...perms) {
  return (req, res, next) => {
    if (!req.user) return res.status(401).json({ error: 'Non authentifié' });
    if (!perms.some(p => peut(req.user, p))) return res.status(403).json({ error: 'Accès refusé — permission insuffisante' });
    next();
  };
}

/* ---- Périmètre de pôle des profils (-1 = profil limité à un pôle mais compte sans pôle) ---- */
const poleImpose = (user) => (user?.perso && user.perimetre === 'POLE') ? (user.pole_id || -1) : null;
function horsPerimetre(user, pole_id) {
  const p = poleImpose(user);
  return p !== null && Number(pole_id) !== p;
}

/* ---- Accès aux API d'un profil : module → permissions (au moins une). Absent = refusé. ---- */
const LIBRES = ['/api/auth/', '/api/notifications', '/api/poles', '/api/planning', '/api/calendrier-academique',
  '/api/dashboard/annees', '/api/parametres', '/api/referentiel', '/api/profils'];
const ACCES = [
  ['/api/dashboard', ['tableau.voir']],
  ['/api/export', ['tableau.exporter']],
  ['/api/tutorat', ['tutorat.voir'], ['resume.voir', 'prevision.voir']],
  ['/api/evaluations', ['evaluations.voir'], ['resume.voir', 'prevision.voir', 'statistiques.voir']],
  ['/api/sessions', ['evaluations.voir'], ['resume.voir']],
  ['/api/incidents', ['incidents.voir'], ['resume.voir', 'tutorat.voir', 'evaluations.voir']],
  ['/api/signalements', ['signalements.creer', 'signalements.traiter'], ['tutorat.voir', 'evaluations.voir']],
  ['/api/taches', ['taches.voir']],
  ['/api/reunions', ['reunions.voir']],
  ['/api/prevision', ['prevision.voir']],
  ['/api/statistiques', ['statistiques.voir'], ['utilisateurs.voir']],
  ['/api/users/online', ['connexions.voir', 'utilisateurs.voir']],
  ['/api/users', ['utilisateurs.voir', 'connexions.voir']],
  ['/api/moodle', ['moodle.lier', 'moodle.voir_tout']],
];
const sousChemin = (url, p) => url === p || url.startsWith(p.endsWith('/') ? p : `${p}/`);
function accesProfil(user, req) {
  const url = req.originalUrl.split('?')[0].toLowerCase().replace(/\/{2,}/g, '/');
  if (LIBRES.some(p => sousChemin(url, p))) return true;
  const regle = ACCES.find(([p]) => sousChemin(url, p));
  if (!regle) return false;
  const [, perms, enLecture = []] = regle;
  return [...perms, ...(req.method === 'GET' ? enLecture : [])].some(p => peut(user, p));
}

// Comptes actifs à prévenir : le rôle standard concerné + les profils qui ont la permission
function comptesAvec(db, roleStandard, perm, pole_id) {
  return db.prepare('SELECT * FROM users WHERE actif = 1 AND supprime_le IS NULL').all().filter(u => {
    if (u.role === roleStandard) return true;
    if (ROLES.includes(u.role)) return false;
    const d = resoudreDroits(db, u);
    if (!d) return false;
    if (!d.perso) return d.roleBase === roleStandard;
    return d.permissions.has(perm) && (d.perimetre === 'TOUS' || u.pole_id === pole_id);
  });
}

module.exports = { CATALOGUE, ROLE_PROFIL, normaliser, permissionsRole, resoudreDroits, peut, requirePerm,
  poleImpose, horsPerimetre, accesProfil, comptesAvec };
