/* ===== BLOCAGE DES COMPTES après des connexions échouées =====
   Réglé par l'administrateur (page « Blocage des comptes »), rangé dans
   parametres.blocage_comptes. Sans réglage enregistré : 3 tentatives, déblocage
   par un administrateur uniquement. */

const DEFAUTS = {
  actif: true,          // false : aucun compte n'est plus bloqué (la pause anti-robots par adresse IP demeure)
  tentatives: 3,        // échecs consécutifs avant blocage
  duree: 0,             // minutes avant déblocage automatique ; 0 = déblocage manuel seulement
  oubli: 0,             // minutes après lesquelles les échecs sont oubliés ; 0 = jamais (sauf connexion réussie)
  recuperation: false,  // « Mot de passe oublié » débloque aussi le compte
  alerter: true,        // notification aux administrateurs et à la direction
};
const BORNES = { tentatives: [2, 20], duree: [0, 10080], oubli: [0, 10080] };
const NOMS = { tentatives: 'Nombre de tentatives', duree: 'Durée du blocage', oubli: 'Oubli des échecs' };

function reglages(db) {
  const row = db.prepare("SELECT valeur FROM parametres WHERE cle = 'blocage_comptes'").get();
  if (!row) return { ...DEFAUTS };
  try { return { ...DEFAUTS, ...JSON.parse(row.valeur) }; } catch { return { ...DEFAUTS }; }
}

// Réglages reçus du front → { valeur } ou { erreur }
function valider(corps) {
  const valeur = {};
  for (const c of ['actif', 'recuperation', 'alerter']) {
    if (typeof corps?.[c] !== 'boolean') return { erreur: 'Réglages incomplets' };
    valeur[c] = corps[c];
  }
  for (const [c, [min, max]] of Object.entries(BORNES)) {
    if (!Number.isInteger(corps[c]) || corps[c] < min || corps[c] > max) return { erreur: `${NOMS[c]} : valeur entre ${min} et ${max}` };
    valeur[c] = corps[c];
  }
  return { valeur };
}

// Blocages temporaires arrivés à leur terme. Un compte bloqué sans date (avant cette version) attend l'administrateur.
function leverExpires(db) {
  const r = reglages(db);
  if (!r.duree) return;
  const finis = db.prepare("SELECT id, email FROM users WHERE bloque = 1 AND bloque_le IS NOT NULL AND datetime(bloque_le) <= datetime('now', ?)").all(`-${r.duree} minutes`);
  for (const u of finis) {
    db.prepare('UPDATE users SET bloque = 0, tentatives_echouees = 0 WHERE id = ?').run(u.id);
    db.prepare('INSERT INTO audit_logs (user_id, action, module, detail) VALUES (?, ?, ?, ?)').run(u.id, 'COMPTE_DEBLOQUE', 'AUTH', `${u.email} — fin du blocage temporaire`);
  }
}

// Message montré à la personne dont le compte est bloqué
function messageBloque(db, user) {
  const r = reglages(db);
  const suites = [];
  if (r.duree && user.bloque_le) {
    const reste = Math.max(1, Math.ceil((Date.parse(`${user.bloque_le.replace(' ', 'T')}Z`) + r.duree * 60000 - Date.now()) / 60000));
    suites.push(`réessayez dans ${reste < 120 ? `${reste} minute${reste > 1 ? 's' : ''}` : `${Math.ceil(reste / 60)} heures`}`);
  }
  if (r.recuperation) suites.push('récupérez votre mot de passe');
  suites.push('contactez l\'administrateur pour le débloquer');
  const texte = suites.length > 1 ? `${suites.slice(0, -1).join(', ')} ou ${suites[suites.length - 1]}` : suites[0];
  return `Compte bloqué après trop de tentatives de connexion échouées : ${texte}.`;
}

module.exports = { DEFAUTS, reglages, valider, leverExpires, messageBloque };
