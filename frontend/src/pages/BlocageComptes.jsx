import { useEffect, useState } from 'react';
import api from '../lib/api';
import toast from 'react-hot-toast';
import { Lock, Unlock, AlertTriangle } from 'lucide-react';

/* BLOCAGE DES COMPTES (administrateur) : règles appliquées aux connexions échouées. */

const MINUTES = [[15, '15 minutes'], [30, '30 minutes'], [60, '1 heure'], [240, '4 heures'], [720, '12 heures'], [1440, '24 heures']];
const dateHeure = (d) => (d ? new Date(`${d.replace(' ', 'T')}Z`).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' }) : 'date inconnue');

function Interrupteur({ actif, onChange, titre, aide }) {
  return (
    <label className="flex items-start gap-3 cursor-pointer py-3">
      <input type="checkbox" role="switch" checked={actif} onChange={e => onChange(e.target.checked)} className="sr-only peer" />
      <span aria-hidden="true" className={`mt-0.5 w-11 h-6 rounded-full shrink-0 p-0.5 transition-colors peer-focus-visible:ring-2 peer-focus-visible:ring-blue-500 peer-focus-visible:ring-offset-2 ${actif ? 'bg-green-600' : 'bg-slate-300'}`}>
        <span className={`block w-5 h-5 rounded-full bg-white shadow transition-transform ${actif ? 'translate-x-5' : ''}`} />
      </span>
      <span>
        <span className="block text-sm font-medium text-slate-800">{titre}</span>
        <span className="block text-xs text-slate-500">{aide}</span>
      </span>
    </label>
  );
}

export default function BlocageComptes() {
  const [etat, setEtat] = useState(null);
  const [f, setF] = useState(null);
  const [envoi, setEnvoi] = useState(false);
  const recevoir = (d) => { setEtat(d); setF(d.reglages); };
  const charger = () => api.get('/parametres/blocage-comptes').then(r => setEtat(r.data));

  useEffect(() => {
    api.get('/parametres/blocage-comptes').then(r => recevoir(r.data)).catch(err => toast.error(err.response?.data?.error || 'Chargement impossible'));
  }, []);

  if (!f) return <p className="text-sm text-slate-500">Chargement…</p>;

  const maj = (patch) => setF(x => ({ ...x, ...patch }));
  const cles = Object.keys(etat.defauts);
  const modifie = cles.some(c => f[c] !== etat.reglages[c]);
  const parDefaut = cles.every(c => f[c] === etat.defauts[c]);
  const choix = (v) => (v && !MINUTES.some(([m]) => m === v) ? [...MINUTES, [v, `${v} minutes`]] : MINUTES);

  async function enregistrer() {
    if (etat.reglages.actif && !f.actif && !confirm('Désactiver le blocage des comptes ?\n\nUne personne qui essaie de deviner un mot de passe ne sera plus arrêtée que par une pause de 15 minutes après 8 échecs depuis la même adresse.')) return;
    setEnvoi(true);
    try {
      recevoir((await api.put('/parametres/blocage-comptes', f)).data);
      toast.success('Réglages enregistrés');
    } catch (err) { toast.error(err.response?.data?.error || 'Erreur'); }
    finally { setEnvoi(false); }
  }

  async function debloquer(comptes) {
    if (!confirm(comptes.length > 1 ? `Débloquer les ${comptes.length} comptes ?` : `Débloquer le compte de ${comptes[0].prenom || ''} ${comptes[0].nom} ?`)) return;
    try {
      for (const c of comptes) await api.post(`/users/${c.id}/debloquer`);
      toast.success(comptes.length > 1 ? 'Comptes débloqués' : 'Compte débloqué');
    } catch (err) { toast.error(err.response?.data?.error || 'Erreur'); }
    charger();
  }

  return (
    <div className="space-y-5 max-w-3xl">
      <div>
        <h1 className="text-2xl font-bold text-slate-800">Blocage des comptes</h1>
        <p className="text-slate-500 text-sm">Protection des comptes contre les essais répétés de mots de passe</p>
      </div>

      <div className="card">
        <Interrupteur actif={f.actif} onChange={v => maj({ actif: v })} titre="Bloquer les comptes après des connexions échouées"
          aide={f.actif ? `Au ${f.tentatives || '…'}e échec, le compte ne peut plus se connecter.` : 'Aucun compte ne sera plus bloqué.'} />
        {!f.actif && (
          <p className="text-sm bg-amber-50 border border-amber-200 text-amber-900 rounded-xl p-3 flex gap-2">
            <AlertTriangle size={16} className="shrink-0 mt-0.5" />
            Protection réduite : il ne reste qu'une pause de 15 minutes après 8 échecs depuis la même adresse. Les comptes déjà bloqués le restent jusqu'à leur déblocage.
          </p>
        )}
        <fieldset disabled={!f.actif} className={`divide-y divide-slate-100 ${f.actif ? '' : 'opacity-50'}`}>
          <div className="grid sm:grid-cols-3 gap-4 py-4">
            <label className="text-sm font-medium text-slate-700">Nombre de tentatives
              <input type="number" min={2} max={20} value={f.tentatives} onChange={e => maj({ tentatives: e.target.value === '' ? '' : Number(e.target.value) })} className="mt-1" />
              <span className="block text-xs font-normal text-slate-500 mt-1">Entre 2 et 20.</span>
            </label>
            <label className="text-sm font-medium text-slate-700">Durée du blocage
              <select value={f.duree} onChange={e => maj({ duree: Number(e.target.value) })} className="mt-1">
                <option value={0}>Déblocage manuel</option>
                {choix(f.duree).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </select>
              <span className="block text-xs font-normal text-slate-500 mt-1">Vous pouvez débloquer un compte à tout moment.</span>
            </label>
            <label className="text-sm font-medium text-slate-700">Oublier les échecs après
              <select value={f.oubli} onChange={e => maj({ oubli: Number(e.target.value) })} className="mt-1">
                <option value={0}>Jamais</option>
                {choix(f.oubli).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </select>
              <span className="block text-xs font-normal text-slate-500 mt-1">Une connexion réussie remet toujours à zéro.</span>
            </label>
          </div>
          <Interrupteur actif={f.recuperation} onChange={v => maj({ recuperation: v })} titre="« Mot de passe oublié » débloque le compte"
            aide="La personne se débloque seule avec le lien reçu par email, en choisissant un nouveau mot de passe." />
          <Interrupteur actif={f.alerter} onChange={v => maj({ alerter: v })} titre="Prévenir l'administration"
            aide="Notification dans le portail aux administrateurs et à la direction à chaque blocage." />
        </fieldset>
        <div className="flex items-center gap-2 flex-wrap pt-4 border-t border-slate-100">
          {!parDefaut && <button onClick={() => maj(etat.defauts)} className="text-sm text-blue-700 hover:underline">Remettre les réglages d'origine</button>}
          <button onClick={() => setF(etat.reglages)} disabled={!modifie} className="btn-secondary ml-auto disabled:opacity-50">Annuler</button>
          <button onClick={enregistrer} disabled={!modifie || envoi} className="btn-primary disabled:opacity-50">{envoi ? 'Enregistrement…' : 'Enregistrer'}</button>
        </div>
      </div>

      <div className="card">
        <div className="flex items-center gap-3 flex-wrap mb-2">
          <h2 className="font-semibold text-slate-800 flex items-center gap-2"><Lock size={16} /> Comptes bloqués ({etat.comptes.length})</h2>
          {etat.comptes.length > 1 && <button onClick={() => debloquer(etat.comptes)} className="btn-secondary !py-1.5 text-xs ml-auto">Tout débloquer</button>}
        </div>
        {etat.comptes.length === 0 ? <p className="text-sm text-slate-500">Aucun compte bloqué.</p> : (
          <ul className="divide-y divide-slate-100">
            {etat.comptes.map(c => (
              <li key={c.id} className="py-2.5 flex items-center gap-3 flex-wrap">
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-medium text-slate-800 break-words">{c.prenom} {c.nom}</p>
                  <p className="text-xs text-slate-500 break-all">{c.email} · bloqué : {dateHeure(c.bloque_le)}</p>
                </div>
                <button onClick={() => debloquer([c])} className="btn-secondary !py-1.5 text-xs flex items-center gap-1.5"><Unlock size={13} /> Débloquer</button>
              </li>
            ))}
          </ul>
        )}
      </div>

      {etat.historique.length > 0 && (
        <div className="card">
          <h2 className="font-semibold text-slate-800 mb-2">Historique des réglages</h2>
          <ul className="divide-y divide-slate-100">
            {etat.historique.map(h => (
              <li key={h.id} className="py-2 text-sm">
                <p className="text-slate-700">{h.detail}</p>
                <p className="text-xs text-slate-400">{h.prenom} {h.nom} · {dateHeure(h.created_at)}</p>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
