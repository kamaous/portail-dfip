/* Serveur d'envoi des emails (SMTP), réglé par l'administrateur.
   Réglages dans parametres.smtp (JSON). Le mot de passe y est chiffré (AES-256-GCM, clé
   dérivée du secret du serveur) et n'est JAMAIS renvoyé au navigateur.
   Tant que le réglage n'est pas activé, le portail envoie comme avant, avec le serveur
   du fichier de configuration (config.js / config.secrets.js). */
const crypto = require('crypto');
const nodemailer = require('nodemailer');
const { SMTP, JWT_SECRET } = require('./config');

const CLE = Buffer.from(crypto.hkdfSync('sha256', JWT_SECRET, '', 'smtp-mot-de-passe', 32));
function chiffrer(texte) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', CLE, iv);
  const data = Buffer.concat([c.update(String(texte), 'utf8'), c.final()]);
  return ['v1', iv.toString('base64'), c.getAuthTag().toString('base64'), data.toString('base64')].join(':');
}
function dechiffrer(valeur) {
  if (!valeur) return '';
  try {
    const [, iv, tag, data] = String(valeur).split(':').map((x, i) => (i ? Buffer.from(x, 'base64') : x));
    const d = crypto.createDecipheriv('aes-256-gcm', CLE, iv, { authTagLength: 16 });
    d.setAuthTag(tag);
    return Buffer.concat([d.update(data), d.final()]).toString('utf8');
  } catch {
    return ''; // secret du serveur changé : le mot de passe doit être saisi à nouveau
  }
}

const SECURITES = ['starttls', 'ssl', 'aucune'];
// Adresse et nom de l'expéditeur du fichier de configuration : '"Nom" <adresse>'
const fromConfig = /^"?([^"<]*)"?\s*<([^>]+)>$/.exec(SMTP.from || '') || [];
const DEFAUTS = {
  actif: false,
  hote: '',
  port: 587,
  securite: 'starttls',
  utilisateur: '',
  expediteur_nom: (fromConfig[1] || 'SUIVI PÉDAGOGIQUE - UnCHK').trim(),
  expediteur_adresse: '',
  repondre_a: '',
};

function lire(db) {
  const row = db.prepare("SELECT valeur FROM parametres WHERE cle = 'smtp'").get();
  if (!row) return { ...DEFAUTS, mot_de_passe_chiffre: '' };
  try {
    const v = JSON.parse(row.valeur);
    return { ...DEFAUTS, ...v };
  } catch {
    return { ...DEFAUTS, mot_de_passe_chiffre: '' };
  }
}

/* Réglages pour le navigateur : sans le mot de passe */
function pourFront(db) {
  const { mot_de_passe_chiffre, ...r } = lire(db);
  return {
    reglages: { ...r, mot_de_passe_defini: !!mot_de_passe_chiffre && !!dechiffrer(mot_de_passe_chiffre) },
    fichier: { hote: SMTP.host, port: SMTP.port, utilisateur: SMTP.user, expediteur: SMTP.from, mot_de_passe_defini: !!SMTP.pass },
    dernier_envoi: dernierEnvoi,
  };
}

const EMAIL = /^[^\s@<>()",;:\\]+@[^\s@<>()",;:\\]+\.[^\s@<>()",;:\\]+$/;
const HOTE = /^(?=.{1,253}$)([a-zA-Z0-9]([a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)(\.[a-zA-Z0-9]([a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)*$/;

/* Contrôle d'un formulaire. mot_de_passe : '' = garder celui enregistré ;
   effacer_mot_de_passe : true = le supprimer. */
function valider(corps, actuel) {
  const b = corps || {};
  const texte = (v, max) => (typeof v === 'string' ? v.trim() : '').slice(0, max + 1);
  const v = {
    actif: b.actif === true,
    hote: texte(b.hote, 253),
    port: Number(b.port),
    securite: b.securite,
    utilisateur: texte(b.utilisateur, 254),
    expediteur_nom: texte(b.expediteur_nom, 100),
    expediteur_adresse: texte(b.expediteur_adresse, 254),
    repondre_a: texte(b.repondre_a, 254),
  };
  if (v.hote && !HOTE.test(v.hote) && !/^\d{1,3}(\.\d{1,3}){3}$/.test(v.hote)) return { erreur: 'Adresse du serveur invalide (exemple : smtp.unchk.sn)' };
  if (!Number.isInteger(v.port) || v.port < 1 || v.port > 65535) return { erreur: 'Port invalide (1 à 65535, souvent 587 ou 465)' };
  if (!SECURITES.includes(v.securite)) return { erreur: 'Sécurité de connexion invalide' };
  if (v.utilisateur.length > 254) return { erreur: 'Identifiant trop long' };
  if (v.expediteur_nom.length > 100 || /[\r\n"<>]/.test(v.expediteur_nom)) return { erreur: 'Nom de l\'expéditeur invalide (100 caractères au plus, sans guillemets ni chevrons)' };
  if (v.expediteur_adresse && !EMAIL.test(v.expediteur_adresse)) return { erreur: 'Adresse de l\'expéditeur invalide' };
  if (v.repondre_a && !EMAIL.test(v.repondre_a)) return { erreur: 'Adresse de réponse invalide' };
  if (typeof b.mot_de_passe === 'string' && b.mot_de_passe.length > 500) return { erreur: 'Mot de passe trop long' };

  let chiffre = actuel?.mot_de_passe_chiffre || '';
  if (b.effacer_mot_de_passe === true) chiffre = '';
  else if (typeof b.mot_de_passe === 'string' && b.mot_de_passe !== '') chiffre = chiffrer(b.mot_de_passe);
  v.mot_de_passe_chiffre = chiffre;

  if (v.actif) {
    if (!v.hote) return { erreur: 'Indiquez l\'adresse du serveur SMTP' };
    if (!v.expediteur_adresse) return { erreur: 'Indiquez l\'adresse de l\'expéditeur' };
    if (v.utilisateur && !chiffre) return { erreur: 'Indiquez le mot de passe du compte d\'envoi' };
  }
  return { valeur: v };
}

/* Options nodemailer d'un réglage */
function options(r) {
  const mdp = dechiffrer(r.mot_de_passe_chiffre);
  return {
    host: r.hote,
    port: r.port,
    secure: r.securite === 'ssl',
    requireTLS: r.securite === 'starttls',
    ignoreTLS: r.securite === 'aucune',
    auth: r.utilisateur ? { user: r.utilisateur, pass: mdp } : undefined,
    connectionTimeout: 15000,
    greetingTimeout: 15000,
    socketTimeout: 30000,
  };
}
const expediteur = (r) => `"${r.expediteur_nom || DEFAUTS.expediteur_nom}" <${r.expediteur_adresse}>`;

/* Transport en service : réglage de l'administrateur s'il est activé, sinon le fichier de configuration.
   Mis en cache ; recréé quand les réglages changent. */
let cache = { cle: null, transport: null, from: null, replyTo: null };
function transportActuel(db) {
  const r = lire(db);
  const cle = r.actif ? JSON.stringify(r) : 'fichier';
  if (cache.cle !== cle) {
    if (cache.transport) cache.transport.close();
    cache = r.actif
      ? { cle, transport: nodemailer.createTransport(options(r)), from: expediteur(r), replyTo: r.repondre_a || undefined }
      : { cle, transport: nodemailer.createTransport({ host: SMTP.host, port: SMTP.port, secure: SMTP.secure, auth: { user: SMTP.user, pass: SMTP.pass } }), from: SMTP.from, replyTo: undefined };
  }
  return cache;
}

/* Dernier envoi (réussi ou non), affiché à l'administrateur — en mémoire seulement */
let dernierEnvoi = null;
function noterEnvoi(ok, erreur) {
  dernierEnvoi = { ok, date: new Date().toISOString(), erreur: ok ? null : String(erreur || '').slice(0, 300) };
}

/* Essai : connexion + email réel vers un destinataire, avec les réglages du formulaire (non enregistrés) */
async function essayer(r, destinataire, html) {
  const t = nodemailer.createTransport(options(r));
  try {
    await t.verify();
    await t.sendMail({ from: expediteur(r), replyTo: r.repondre_a || undefined, to: destinataire,
      subject: '[SUIVI PÉDAGOGIQUE] Essai du serveur d\'envoi', html });
  } finally {
    t.close();
  }
}

/* Message d'erreur compréhensible, sans détail technique superflu */
function expliquer(err) {
  const code = err?.code || '';
  const rc = err?.responseCode;
  if (code === 'EAUTH' || rc === 535 || rc === 534) return 'Identifiant ou mot de passe refusé par le serveur.';
  if (code === 'ETIMEDOUT' || code === 'ECONNECTION' && /timeout/i.test(err.message)) return 'Le serveur ne répond pas (délai dépassé) : vérifiez l\'adresse, le port et le pare-feu.';
  if (code === 'EDNS' || /ENOTFOUND|EAI_AGAIN/.test(err?.message || '')) return 'Serveur introuvable : vérifiez son adresse.';
  if (/ECONNREFUSED/.test(err?.message || '')) return 'Connexion refusée : vérifiez le port.';
  if (code === 'ETLS' || /SSL|TLS|certificate|wrong version/i.test(err?.message || '')) return 'Échec de la connexion sécurisée : vérifiez la sécurité choisie (STARTTLS sur 587, SSL/TLS sur 465).';
  if (rc && rc >= 500) return `Envoi refusé par le serveur (${rc}) : ${String(err.response || '').slice(0, 200)}`;
  return `Échec : ${String(err?.message || err).slice(0, 200)}`;
}

module.exports = { DEFAUTS, SECURITES, EMAIL, lire, pourFront, valider, transportActuel, noterEnvoi, essayer, expliquer };
