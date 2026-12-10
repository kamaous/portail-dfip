/* Accès au rapport d'un Moodle lié (plugin « Suivi des formations », block_ls_training) + chiffrement des codes de liaison.
   Les adresses sont saisies par des utilisateurs : HTTPS seulement, jamais une adresse du
   réseau interne (contrôlée au moment de la connexion), pas de redirection, délai et taille limités. */
const https = require('https');
const http = require('http');
const dns = require('dns');
const net = require('net');
const crypto = require('crypto');
const { JWT_SECRET } = require('../config');

// Tests sur le poste de développement uniquement (Moodle local en http) — jamais en production
const TEST_LOCAL = process.env.MOODLE_TEST_LOCAL === '1';
const DELAI_MS = 60 * 1000;
const TAILLE_MAX = 20 * 1024 * 1024;

const CLE = Buffer.from(crypto.hkdfSync('sha256', JWT_SECRET, '', 'moodle-liaisons', 32));
function chiffrer(texte) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', CLE, iv);
  const data = Buffer.concat([c.update(String(texte), 'utf8'), c.final()]);
  return ['v1', iv.toString('base64'), c.getAuthTag().toString('base64'), data.toString('base64')].join(':');
}
function dechiffrer(valeur) {
  const [, iv, tag, data] = String(valeur).split(':').map((x, i) => (i ? Buffer.from(x, 'base64') : x));
  const d = crypto.createDecipheriv('aes-256-gcm', CLE, iv, { authTagLength: 16 });
  d.setAuthTag(tag);
  return Buffer.concat([d.update(data), d.final()]).toString('utf8');
}

const interdites = new net.BlockList();
for (const [a, n] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16],
  ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15],
  ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 3]]) interdites.addSubnet(a, n, 'ipv4');
// IPv6 : seul l'espace public 2000::/3 est admis (hors tunnels qui encapsulent de l'IPv4)
const publiques6 = new net.BlockList();
publiques6.addSubnet('2000::', 3, 'ipv6');
const tunnels6 = new net.BlockList();
for (const [a, n] of [['2001::', 32], ['2002::', 16], ['2001:db8::', 32]]) tunnels6.addSubnet(a, n, 'ipv6');
function adressePublique(ip) {
  const v = net.isIP(ip);
  if (v === 4) return !interdites.check(ip, 'ipv4');
  if (v === 6) return publiques6.check(ip, 'ipv6') && !tunnels6.check(ip, 'ipv6');
  return false;
}

class ErreurMoodle extends Error {}

// Adresse normalisée (https://hote[/chemin]) ou exception avec un message clair
function normaliserUrl(saisie) {
  const texte = String(saisie || '').trim();
  let u;
  try { u = new URL(/^[a-z]+:\/\//i.test(texte) ? texte : `https://${texte}`); }
  catch { throw new ErreurMoodle('Adresse Moodle invalide (exemple : https://moodle.unchk.sn)'); }
  if (u.protocol !== 'https:' && !(TEST_LOCAL && u.protocol === 'http:')) throw new ErreurMoodle('L\'adresse Moodle doit commencer par https://');
  if (u.username || u.password) throw new ErreurMoodle('Adresse Moodle invalide : ne mettez pas d\'identifiant dans l\'adresse.');
  const hote = u.hostname.replace(/^\[|\]$/g, '');
  if (!TEST_LOCAL) {
    if (u.port) throw new ErreurMoodle('Adresse Moodle invalide : port non autorisé.');
    if (net.isIP(hote) || !hote.includes('.')) throw new ErreurMoodle('Indiquez le nom du site Moodle (exemple : https://moodle.unchk.sn)');
  }
  const chemin = u.pathname.replace(/\/(index\.php|my|login|local\/dfipsuivi|blocks\/ls_training)(\/.*)?$/i, '').replace(/\/+$/, '');
  return `${u.origin}${chemin}`;
}

// Résolution DNS contrôlée : la connexion utilise l'adresse vérifiée (pas de seconde résolution)
function resolutionSure(hote, options, cb) {
  dns.lookup(hote, { ...options, all: true }, (err, liste) => {
    if (err) return cb(err);
    if (!TEST_LOCAL && !liste.every(a => adressePublique(a.address))) {
      return cb(new ErreurMoodle('Cette adresse n\'est pas un site public.'));
    }
    if (options.all) return cb(null, liste);
    cb(null, liste[0].address, liste[0].family);
  });
}

// Plugin unique (block_ls_training 1.5+), puis ancien plugin compagnon s'il est encore en place
const CHEMINS = ['/blocks/ls_training/portail_api.php', '/local/dfipsuivi/api.php'];
async function rapport(urlBase, code, params = {}) {
  try { return await appeler(urlBase + CHEMINS[0], code, params); } catch (e) {
    if (!e.pageAbsente) throw e;
    return appeler(urlBase + CHEMINS[1], code, params);
  }
}

function appeler(adresse, code, params) {
  const corps = new URLSearchParams({ ...Object.fromEntries(Object.entries(params).filter(([, v]) => v)), key: code }).toString();
  const u = new URL(adresse);
  // Réponse qui ne vient pas du plugin : il n'est pas installé à cette adresse
  const absente = (message) => Object.assign(new ErreurMoodle(message), { pageAbsente: true });
  return new Promise((resolve, reject) => {
    const req = (u.protocol === 'https:' ? https : http).request(u, {
      method: 'POST', lookup: resolutionSure, agent: false,
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'Content-Length': Buffer.byteLength(corps), Accept: 'application/json' },
    }, (res) => {
      const morceaux = [];
      let taille = 0;
      res.on('error', reject);
      res.on('data', (m) => {
        taille += m.length;
        if (taille > TAILLE_MAX) return req.destroy(new ErreurMoodle('Rapport trop volumineux : choisissez un cours ou une période plus courte.'));
        morceaux.push(m);
      });
      res.on('end', () => {
        if (res.statusCode >= 300 && res.statusCode < 400) return reject(absente('Ce site redirige vers une autre adresse : copiez l\'adresse exacte affichée dans Moodle.'));
        let json;
        try { json = JSON.parse(Buffer.concat(morceaux).toString('utf8')); } catch { /* traité plus bas */ }
        if (json?.error || json?.errorcode) {
          if (/^invalid(key|user)|^expiredkey|^ipmismatch/i.test(String(json.errorcode || ''))) {
            return reject(new ErreurMoodle('Code de liaison refusé par Moodle : créez un nouveau code dans Moodle, puis mettez-le à jour ici.'));
          }
          return reject(new ErreurMoodle(`Réponse de Moodle : ${String(json.error || json.errorcode).slice(0, 300)}`));
        }
        if (res.statusCode === 404) return reject(absente('Le plugin « Suivi des formations » (version 1.5 ou plus récente) n\'est pas installé sur ce Moodle.'));
        if (res.statusCode !== 200 || !json?.site) return reject(absente('Réponse inattendue de ce site : vérifiez l\'adresse Moodle.'));
        resolve(json);
      });
    });
    const minuteur = setTimeout(() => req.destroy(new ErreurMoodle('Ce Moodle met trop de temps à répondre.')), DELAI_MS);
    req.on('close', () => clearTimeout(minuteur));
    req.on('error', (e) => reject(e instanceof ErreurMoodle ? e
      : new ErreurMoodle('Connexion impossible à ce Moodle : vérifiez l\'adresse ou réessayez plus tard.')));
    req.end(corps);
  });
}

module.exports = { chiffrer, dechiffrer, normaliserUrl, adressePublique, rapport, ErreurMoodle };
