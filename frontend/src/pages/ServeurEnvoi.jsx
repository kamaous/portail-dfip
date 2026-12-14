import { useEffect, useState } from 'react';
import api from '../lib/api';
import toast from 'react-hot-toast';
import { Send, CheckCircle2, XCircle, Info } from 'lucide-react';
import { useAuth } from '../context/AuthContext';

/* SERVEUR D'ENVOI (SMTP) — administrateur : serveur utilisé pour tous les emails du portail
   (comptes, mots de passe oubliés, tâches, incidents, évaluations, réunions, rappels…). */

const SECURITES = [['starttls', 'STARTTLS (port 587 en général)'], ['ssl', 'SSL/TLS (port 465 en général)'], ['aucune', 'Aucune (réseau interne seulement)']];
const PORT_CONSEILLE = { starttls: 587, ssl: 465, aucune: 25 };
const dateHeure = (d) => (d ? new Date(d.includes('T') ? d : `${d.replace(' ', 'T')}Z`).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' }) : '');

function Champ({ label, aide, children }) {
  return (
    <label className="block text-sm font-medium text-slate-700">
      {label}
      <div className="mt-1">{children}</div>
      {aide && <span className="block text-xs font-normal text-slate-500 mt-1">{aide}</span>}
    </label>
  );
}

export default function ServeurEnvoi() {
  const { user } = useAuth();
  const [etat, setEtat] = useState(null);
  const [f, setF] = useState(null);
  const [mdp, setMdp] = useState('');
  const [effacer, setEffacer] = useState(false);
  const [destinataire, setDestinataire] = useState(user?.email || '');
  const [envoi, setEnvoi] = useState(false);
  const [essai, setEssai] = useState(null); // { ok, message }

  const recevoir = (d) => { setEtat(d); setF(d.reglages); setMdp(''); setEffacer(false); };
  useEffect(() => {
    api.get('/parametres/smtp').then(r => recevoir(r.data)).catch(err => toast.error(err.response?.data?.error || 'Chargement impossible'));
  }, []);

  if (!f) return <p className="text-sm text-slate-500">Chargement…</p>;

  const maj = (patch) => setF(x => ({ ...x, ...patch }));
  const champs = ['actif', 'hote', 'port', 'securite', 'utilisateur', 'expediteur_nom', 'expediteur_adresse', 'repondre_a'];
  const modifie = champs.some(c => f[c] !== etat.reglages[c]) || mdp !== '' || effacer;
  const corps = () => ({ ...f, port: Number(f.port), mot_de_passe: mdp, effacer_mot_de_passe: effacer });

  async function enregistrer(e) {
    e.preventDefault();
    if (f.actif && !etat.reglages.actif && !essai?.ok && !confirm('Activer ce serveur sans l\'avoir essayé ?\n\nSi les réglages sont faux, plus aucun email du portail ne partira (mots de passe oubliés, notifications…).')) return;
    setEnvoi(true);
    try {
      recevoir((await api.put('/parametres/smtp', corps())).data);
      toast.success('Réglages enregistrés');
    } catch (err) { toast.error(err.response?.data?.error || 'Erreur'); }
    finally { setEnvoi(false); }
  }

  async function essayer() {
    setEnvoi(true); setEssai(null);
    try {
      const r = await api.post('/parametres/smtp/essai', { ...corps(), destinataire });
      setEssai({ ok: true, message: `${r.data.message}. Vérifiez sa réception (et le dossier des indésirables).` });
      api.get('/parametres/smtp').then(x => setEtat(e => ({ ...e, historique: x.data.historique })));
    } catch (err) {
      setEssai({ ok: false, message: err.response?.data?.error || 'Essai impossible' });
    } finally { setEnvoi(false); }
  }

  const fichier = etat.fichier;
  const d = etat.dernier_envoi;
  return (
    <div className="space-y-5 max-w-4xl">
      <div>
        <h1 className="text-2xl font-bold text-slate-800">Serveur d'envoi des emails</h1>
        <p className="text-sm text-slate-500">Serveur SMTP utilisé pour tous les emails du portail : création de compte, mot de passe oublié, tâches, incidents, évaluations, réunions et rappels.</p>
      </div>

      <div className={`card !p-4 text-sm flex items-start gap-3 ${etat.reglages.actif ? 'bg-green-50 border border-green-200 text-green-900' : 'bg-slate-50 border border-slate-200 text-slate-700'}`}>
        <Info size={18} className="shrink-0 mt-0.5" />
        <div>
          {etat.reglages.actif
            ? <>En service : <strong>{etat.reglages.hote}:{etat.reglages.port}</strong>, expéditeur <strong>{etat.reglages.expediteur_adresse}</strong>.</>
            : <>En service : le serveur du fichier de configuration du portail, <strong>{fichier.hote}:{fichier.port}</strong> avec le compte <strong>{fichier.utilisateur || '—'}</strong>{fichier.mot_de_passe_defini ? '' : ' (sans mot de passe : aucun email ne peut partir)'}.</>}
          {d && (
            <span className={`block mt-1 ${d.ok ? 'text-green-700' : 'text-red-700'}`}>
              Dernier envoi : {d.ok ? 'réussi' : 'en échec'} le {dateHeure(d.date)}{d.erreur ? ` — ${d.erreur}` : ''}
            </span>
          )}
        </div>
      </div>

      <form onSubmit={enregistrer} className="card space-y-5">
        <label className="flex items-start gap-3 cursor-pointer">
          <input type="checkbox" role="switch" checked={f.actif} onChange={e => maj({ actif: e.target.checked })} className="sr-only peer" />
          <span aria-hidden="true" className={`mt-0.5 w-11 h-6 rounded-full shrink-0 p-0.5 transition-colors peer-focus-visible:ring-2 peer-focus-visible:ring-blue-500 peer-focus-visible:ring-offset-2 ${f.actif ? 'bg-green-600' : 'bg-slate-300'}`}>
            <span className={`block w-5 h-5 rounded-full bg-white shadow transition-transform ${f.actif ? 'translate-x-5' : ''}`} />
          </span>
          <span>
            <span className="block text-sm font-medium text-slate-800">Utiliser le serveur ci-dessous</span>
            <span className="block text-xs text-slate-500">Désactivé : le portail envoie avec le serveur de son fichier de configuration.</span>
          </span>
        </label>

        <div className="grid sm:grid-cols-[1fr_8rem] gap-4">
          <Champ label="Adresse du serveur SMTP" aide="Fournie par la DITSI ou le fournisseur de messagerie.">
            <input type="text" value={f.hote} onChange={e => maj({ hote: e.target.value })} placeholder="smtp.unchk.sn" autoComplete="off" spellCheck={false} />
          </Champ>
          <Champ label="Port">
            <input type="number" min={1} max={65535} value={f.port} onChange={e => maj({ port: e.target.value === '' ? '' : Number(e.target.value) })} />
          </Champ>
        </div>
        <Champ label="Sécurité de la connexion">
          <select value={f.securite} onChange={e => maj({ securite: e.target.value, port: PORT_CONSEILLE[e.target.value] })}>
            {SECURITES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
        </Champ>
        {f.securite === 'aucune' && (
          <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">Sans chiffrement, l'identifiant, le mot de passe et le contenu des emails circulent en clair : à réserver à un relais du réseau interne de l'université.</p>
        )}

        <div className="grid sm:grid-cols-2 gap-4">
          <Champ label="Identifiant du compte d'envoi" aide="Laissez vide si le serveur n'exige pas d'identification.">
            <input type="text" value={f.utilisateur} onChange={e => maj({ utilisateur: e.target.value })} autoComplete="off" spellCheck={false} />
          </Champ>
          <Champ label="Mot de passe" aide={etat.reglages.mot_de_passe_defini && !effacer ? 'Enregistré (jamais affiché). Laissez vide pour le garder.' : 'Pour Gmail : un « mot de passe d\'application ».'}>
            <input type="password" value={mdp} onChange={e => { setMdp(e.target.value); setEffacer(false); }} autoComplete="new-password"
              placeholder={etat.reglages.mot_de_passe_defini && !effacer ? '••••••••' : ''} />
          </Champ>
        </div>
        {etat.reglages.mot_de_passe_defini && (
          <label className="flex items-center gap-2 text-xs text-slate-600">
            <input type="checkbox" checked={effacer} onChange={e => { setEffacer(e.target.checked); if (e.target.checked) setMdp(''); }} />
            Effacer le mot de passe enregistré
          </label>
        )}

        <div className="grid sm:grid-cols-2 gap-4">
          <Champ label="Nom de l'expéditeur">
            <input type="text" value={f.expediteur_nom} onChange={e => maj({ expediteur_nom: e.target.value })} maxLength={100} />
          </Champ>
          <Champ label="Adresse de l'expéditeur" aide="Souvent la même que l'identifiant : le serveur peut refuser une autre adresse.">
            <input type="email" value={f.expediteur_adresse} onChange={e => maj({ expediteur_adresse: e.target.value })} placeholder="suivipedagogique@unchk.edu.sn" />
          </Champ>
        </div>
        <Champ label="Adresse de réponse (facultatif)" aide="Les réponses des destinataires arrivent à cette adresse.">
          <input type="email" value={f.repondre_a} onChange={e => maj({ repondre_a: e.target.value })} placeholder="dfip@unchk.edu.sn" />
        </Champ>

        <div className="border-t border-slate-100 pt-4 space-y-3">
          <p className="text-sm font-medium text-slate-800">Essayer ces réglages</p>
          <div className="flex flex-wrap items-center gap-2">
            <input type="email" value={destinataire} onChange={e => setDestinataire(e.target.value)} aria-label="Destinataire de l'email d'essai" className="!w-72 max-w-full" placeholder="Adresse du destinataire" />
            <button type="button" onClick={essayer} disabled={envoi || !f.hote || !f.expediteur_adresse || !destinataire} className="btn-secondary flex items-center gap-2">
              <Send size={15} /> Envoyer un email d'essai
            </button>
          </div>
          <p className="text-xs text-slate-500">L'essai utilise les valeurs du formulaire sans les enregistrer.</p>
          {essai && (
            <p role="status" className={`text-sm flex items-start gap-2 ${essai.ok ? 'text-green-700' : 'text-red-700'}`}>
              {essai.ok ? <CheckCircle2 size={16} className="shrink-0 mt-0.5" /> : <XCircle size={16} className="shrink-0 mt-0.5" />} {essai.message}
            </p>
          )}
        </div>

        <div className="flex justify-end gap-2 border-t border-slate-100 pt-4">
          <button type="button" onClick={() => recevoir(etat)} disabled={!modifie || envoi} className="btn-secondary">Annuler</button>
          <button type="submit" disabled={!modifie || envoi} className="btn-primary">Enregistrer</button>
        </div>
      </form>

      {etat.historique.length > 0 && (
        <div className="card">
          <h2 className="font-semibold text-slate-800 mb-3">Historique</h2>
          <ul className="divide-y divide-slate-100">
            {etat.historique.map(h => (
              <li key={h.id} className="py-2 text-sm">
                <p className="text-slate-700">{h.detail}</p>
                <p className="text-xs text-slate-400">{[h.prenom, h.nom].filter(Boolean).join(' ')} · {dateHeure(h.created_at)}</p>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
