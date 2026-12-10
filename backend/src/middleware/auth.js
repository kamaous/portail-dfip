const jwt = require('jsonwebtoken');
const { JWT_SECRET, ROLE_HERITAGE, ROLES_VISITEURS, ROLE_ALIAS } = require('../config');
const { getDb } = require('../db/connection');
const { resoudreDroits, accesProfil, accesRetire } = require('../permissions');

/* Rôles effectifs d'un utilisateur (alias + héritage inclus).
   Ex: RESPONSABLE_PEDAGOGIQUE → [RESPONSABLE_PEDAGOGIQUE, RESPONSABLE_POLE, RESPONSABLE_FORMATION]
       COORDONNATEUR → [COORDONNATEUR, ADMIN_PORTAIL] */
function rolesEffectifs(role) {
  const set = new Set([role]);
  if (ROLE_ALIAS[role]) set.add(ROLE_ALIAS[role]);
  for (const r of [...set]) (ROLE_HERITAGE[r] || []).forEach(h => set.add(h));
  return [...set];
}
function hasRole(user, ...roles) {
  if (!user) return false;
  const eff = rolesEffectifs(user.role);
  return roles.some(r => eff.includes(r));
}

/* Les rôles « visiteurs » n'ont accès qu'à la consultation du planning annuel */
const VISITEUR_ALLOW = [
  '/api/auth/',                      // me, logout, heartbeat, changement de mot de passe
  '/api/planning',                   // planning + périmètre + plages (GET)
  '/api/dashboard/annees',           // sélecteur d'année du planning
  '/api/calendrier-academique/',     // fériés & vacances (bandes du planning)
  '/api/poles',                      // référentiel en lecture (page Référentiel du Vice-Recteur)
];
function accesVisiteurAutorise(req) {
  const url = req.originalUrl.split('?')[0];
  if (url.startsWith('/api/auth/')) return true;
  // Vice-Recteur : validation des demandes de suppression du référentiel
  // (la route elle-même exige le rôle VICE_RECTEUR pour décider)
  if (url.startsWith('/api/referentiel')) {
    return req.method === 'GET' || (req.method === 'POST' && /\/decider$/.test(url));
  }
  if (req.method !== 'GET') return false;
  return VISITEUR_ALLOW.some(p => url.startsWith(p));
}

// Hiérarchie : RECTEUR > VICE_RECTEUR > DIRECTEUR > CHEF_* > RESPONSABLE_* > membres > lecteurs
const ROLE_LEVEL = {
  RECTEUR: 7,
  VICE_RECTEUR: 6,
  DIRECTEUR: 5,
  DIRECTEUR_DES: 5,
  CHEF_SERVICE: 4,
  CHEF_DIV_TECHNOPEDAGOGIE: 4,
  CHEF_DIV_EVALUATION: 4,
  RESPONSABLE_POLE: 3,
  RESPONSABLE_PEDAGOGIQUE: 3,
  RESPONSABLE_FORMATION: 3,
  MEMBRE_POLE: 3,
  SCOLARITE: 3,
  ENSEIGNANT: 2,
  ETUDIANT: 1,
  ADMIN_PORTAIL: 10 // accès spécial admin
};

function auth(req, res, next) {
  const header = req.headers['authorization'];
  if (!header) return res.status(401).json({ error: 'Token manquant' });

  const token = header.split(' ')[1];
  if (!token) return res.status(401).json({ error: 'Token invalide' });

  try {
    const payload = jwt.verify(token, JWT_SECRET);
    const db = getDb();

    // Vérifier que la session est toujours active
    const session = db.prepare(
      'SELECT id FROM user_sessions WHERE token_jti = ? AND actif = 1'
    ).get(payload.jti);

    if (!session) return res.status(401).json({ error: 'Session expirée ou invalide' });

    // Mettre à jour last_activity
    db.prepare(
      "UPDATE user_sessions SET last_activity = datetime('now') WHERE token_jti = ?"
    ).run(payload.jti);

    // Vérifier que l'utilisateur est toujours actif
    const user = db.prepare('SELECT * FROM users WHERE id = ? AND actif = 1').get(payload.id);
    if (!user) return res.status(401).json({ error: 'Compte désactivé' });

    // PROFILS PERSONNALISÉS : un rôle absent du référentiel est un profil créé
    // par l'administrateur → il hérite des PRIVILÈGES de son rôle de base
    // (le périmètre pôle/ENO reste celui affecté au compte).
    // S'il porte ses PROPRES PERMISSIONS (RBAC), seules celles-ci comptent.
    const droits = resoudreDroits(db, user);
    if (!droits) {
      return res.status(403).json({ error: 'Profil désactivé ou inconnu — contactez l\'administrateur.' });
    }
    const { roleBase, profil } = droits;

    // Alias de droits : le rôle est traité comme son rôle cible partout dans l'API
    // (COORDONNATEUR → ADMIN_PORTAIL, DIRECTEUR_DES → DIRECTEUR) ; role_reel conserve l'original.
    req.user = {
      ...payload, ...user,
      role: droits.role,
      permissions: droits.permissions,
      perso: droits.perso,
      perimetre: droits.perimetre,
      ajouts: droits.ajouts,       // rôle modifié par l'administrateur : permissions ajoutées…
      retraits: droits.retraits,   // … et retirées par rapport à l'origine
      role_reel: user.role,
      profil_nom: profil?.nom || null,
      session_id: session.id,
      roles_effectifs: droits.perso ? [user.role] : profil ? [user.role, ...rolesEffectifs(roleBase)] : rolesEffectifs(user.role),
    };

    // Mot de passe à changer OBLIGATOIREMENT (première connexion / mot de passe par
    // défaut) : seul /api/auth/* reste accessible tant que ce n'est pas fait.
    if (user.must_change_password && !req.originalUrl.split('?')[0].startsWith('/api/auth/')) {
      return res.status(403).json({ error: 'Vous devez changer votre mot de passe avant de continuer.', mdp_a_changer: true });
    }

    // Profil à permissions propres : seuls les modules cochés sont accessibles
    if (droits.perso && !accesProfil(req.user, req)) {
      return res.status(403).json({ error: 'Accès refusé — votre profil ne donne pas accès à ce module.' });
    }

    // Rôle standard dont l'administrateur a retiré l'accès à ce module
    if (!droits.perso && accesRetire(req.user, req)) {
      return res.status(403).json({ error: 'Accès refusé — votre rôle ne donne plus accès à ce module.' });
    }
    // Rôle limité (visiteur, ENO, DEVES) auquel l'administrateur a ajouté ce module
    const ouvert = droits.ajouts.size > 0 && accesProfil(req.user, req);

    // Visiteurs (Recteur, Vice-Recteur, DES, Scolarité, Membres, Enseignants, Étudiants) :
    // lecture seule du planning annuel uniquement. (roleBase couvre aussi les profils.)
    if (!ouvert && ROLES_VISITEURS.includes(roleBase) && !accesVisiteurAutorise(req)) {
      return res.status(403).json({ error: 'Accès visiteur : consultation du planning annuel uniquement.' });
    }

    // Chargé de la Scolarité (ENO) : module Statistiques (capacités de SON ENO) + planning en lecture
    if (!ouvert && roleBase === 'CHARGE_SCOLARITE') {
      const url = req.originalUrl.split('?')[0];
      const ok = url.startsWith('/api/auth/')
        || url.startsWith('/api/statistiques')
        || (req.method === 'GET' && (url.startsWith('/api/planning') || url.startsWith('/api/dashboard/annees') || url.startsWith('/api/calendrier-academique/')));
      if (!ok) return res.status(403).json({ error: 'Accès Chargé de scolarité : module Statistiques (votre ENO) uniquement.' });
    }

    // Directeur DEVES : module Statistiques (ajout/gestion des ENO) + planning en lecture
    if (!ouvert && roleBase === 'DIRECTEUR_DEVES') {
      const url = req.originalUrl.split('?')[0];
      const ok = url.startsWith('/api/auth/')
        || url.startsWith('/api/statistiques')
        || url.startsWith('/api/referentiel')
        || (req.method === 'GET' && (url.startsWith('/api/planning') || url.startsWith('/api/poles') || url.startsWith('/api/dashboard/annees') || url.startsWith('/api/calendrier-academique/')));
      if (!ok) return res.status(403).json({ error: 'Accès Directeur DEVES : module Statistiques (ENO et capacités) uniquement.' });
    }

    next();
  } catch (err) {
    return res.status(401).json({ error: 'Token expiré ou invalide' });
  }
}

function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user) return res.status(401).json({ error: 'Non authentifié' });
    // Tient compte de l'héritage de rôles (Responsable pédagogique = Dir. pôle + Resp. formation)
    if (!roles.some(r => req.user.roles_effectifs.includes(r))) {
      return res.status(403).json({ error: 'Accès refusé — rôle insuffisant' });
    }
    next();
  };
}

function requireMinRole(minRole) {
  return (req, res, next) => {
    if (!req.user) return res.status(401).json({ error: 'Non authentifié' });
    const userLevel = ROLE_LEVEL[req.user.role] || 0;
    const minLevel = ROLE_LEVEL[minRole] || 0;
    if (!req.user.roles_effectifs.includes('ADMIN_PORTAIL') && userLevel < minLevel) {
      return res.status(403).json({ error: 'Accès refusé — niveau insuffisant' });
    }
    next();
  };
}

module.exports = { auth, requireRole, requireMinRole, hasRole, rolesEffectifs, ROLE_LEVEL };
