import { useEffect, useState } from 'react';
import api from '../lib/api';
import toast from 'react-hot-toast';
import { ClipboardList } from 'lucide-react';

/* POPUP D'INVITATION — juste après la création ou la validation d'une fiche, le chef
   concerné est invité à la renseigner (tutorat : Technopédagogie ; évaluation : DFE).
   Plusieurs fiches : elles défilent l'une après l'autre. « Plus tard » ferme sans rien changer. */

const ENROLEMENT = { EN_ATTENTE: 'Pas encore', EN_COURS: 'En cours (partiel)', TERMINE: 'Enrôlement effectif' };
const SESSIONS = { 1: 'Session Normale', 2: 'Session de Rattrapage', 3: 'Session Spéciale' };
const MODULES = {
  tutorat: {
    titre: 'Renseigner la fiche de tutorat', url: '/tutorat',
    intro: 'Indiquez où en sont la plateforme, les cours et les enrôlements.',
    champs: [
      ['plateforme_cours', 'Plateforme de cours', { PAS_DISPONIBLE: 'Pas encore disponible', EN_DEPLOIEMENT: 'En cours', DISPONIBLE: 'Disponible' }],
      ['cours', 'Cours', { INDISPONIBLES: 'Pas encore disponible', EN_COURS: 'En cours', DISPONIBLES: 'Disponible' }],
      ['enrolement_tuteurs', 'Enrôlement des tuteurs', ENROLEMENT],
      ['enrolement_etudiants', 'Enrôlement des étudiants', ENROLEMENT],
      ['enrolement_enseignants', 'Enrôlement des enseignants concepteurs', ENROLEMENT],
      ['observations', 'Observations', 'texte'],
    ],
  },
  evaluations: {
    titre: 'Renseigner la fiche d\'évaluation', url: '/evaluations',
    intro: 'Indiquez où en sont la réception et l\'implémentation des épreuves.',
    champs: [
      ['reception_epreuves', 'Réception des épreuves', { PAS_DISPONIBLE: 'Pas encore disponible', EN_COURS_COLLECTE: 'En cours de collecte', DISPONIBLE: 'Disponible' }],
      ['date_programmation', 'Date prévue pour l\'évaluation', 'date'],
      ['implementation_epreuves', 'Implémentation des épreuves', { PAS_ENCORE: 'Pas encore', EN_COURS: 'En cours', TERMINE: 'Terminé' }],
      ['observations', 'Observations', 'texte'],
    ],
  },
};

export default function InvitationFiche({ module, ids, onClose }) {
  const cfg = MODULES[module];
  const [fiches, setFiches] = useState(null);
  const [i, setI] = useState(0);
  const [saisie, setSaisie] = useState({});
  const [erreur, setErreur] = useState('');
  const [envoi, setEnvoi] = useState(false);

  useEffect(() => {
    api.get(cfg.url).then(r => {
      const trouvees = r.data.filter(x => ids.includes(x.id));
      if (trouvees.length) setFiches(trouvees); else onClose();
    }).catch(onClose);
  }, []);

  const f = fiches?.[i];
  if (!f) return null;
  const suite = () => { setSaisie({}); setErreur(''); if (i + 1 < fiches.length) setI(i + 1); else onClose(); };
  const valeur = (c) => saisie[c] ?? f[c] ?? '';

  async function enregistrer(e) {
    e.preventDefault();
    const patch = Object.fromEntries(Object.entries(saisie).filter(([c, v]) => v !== (f[c] ?? '')));
    if (!Object.keys(patch).length) return suite();
    setEnvoi(true);
    try {
      const r = await api.put(`${cfg.url}/${f.id}`, patch);
      toast.success('Fiche renseignée');
      if (r.data?.avertissement) toast(r.data.avertissement, { icon: '⚠️', duration: 8000 });
      suite();
    } catch (err) { setErreur(err.response?.data?.error || 'Enregistrement impossible'); }
    finally { setEnvoi(false); }
  }

  const details = [f.promotion_code, f.niveau, f.semestre_code, module === 'evaluations' && SESSIONS[f.session_num],
    module === 'evaluations' ? `${f.date_demarrage || '—'} → ${f.date_fin_prevue || '—'}` : `${f.date_debut || '—'} → ${f.date_fin || '—'}`].filter(Boolean);

  return (
    <div className="fixed inset-0 bg-black/40 z-[60] flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-label={cfg.titre}>
      <form key={f.id} onSubmit={enregistrer} className="bg-white rounded-2xl w-full max-w-lg shadow-2xl max-h-[90vh] overflow-y-auto">
        <div className="p-5 border-b sticky top-0 bg-white z-10 flex items-start gap-3">
          <span className="w-10 h-10 rounded-xl bg-blue-50 text-blue-700 flex items-center justify-center shrink-0"><ClipboardList size={20} /></span>
          <div className="min-w-0 flex-1">
            <h2 className="font-semibold text-slate-800">{cfg.titre}</h2>
            <p className="text-xs text-slate-500">{cfg.intro}</p>
          </div>
          {fiches.length > 1 && <span className="badge bg-slate-100 text-slate-600 shrink-0">{i + 1} / {fiches.length}</span>}
        </div>
        <div className="p-5 space-y-4">
          <div className="bg-slate-50 rounded-xl px-3.5 py-2.5">
            <p className="text-sm font-semibold text-slate-800">{f.formation_nom || f.pole_nom || f.pole_code}</p>
            <p className="text-xs text-slate-500">{details.join(' · ')}</p>
          </div>
          {cfg.champs.map(([c, label, type]) => (
            <div key={c}>
              <label htmlFor={`inv-${c}`} className="text-sm font-medium text-slate-700 block mb-1">{label}</label>
              {type === 'texte' ? (
                <textarea id={`inv-${c}`} rows={2} value={valeur(c)} onChange={e => setSaisie(s => ({ ...s, [c]: e.target.value }))} className="resize-y" />
              ) : type === 'date' ? (
                <input id={`inv-${c}`} type="date" value={valeur(c)} onChange={e => setSaisie(s => ({ ...s, [c]: e.target.value }))} />
              ) : (
                <select id={`inv-${c}`} value={valeur(c)} onChange={e => setSaisie(s => ({ ...s, [c]: e.target.value }))}>
                  {!valeur(c) && <option value="">Choisir…</option>}
                  {Object.entries(type).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                </select>
              )}
            </div>
          ))}
          {erreur && <p role="alert" className="bg-red-50 border border-red-100 text-red-700 rounded-xl p-3 text-xs">{erreur}</p>}
          <div className="flex gap-2 pt-1">
            <button type="button" onClick={onClose} className="btn-secondary">Plus tard</button>
            {i + 1 < fiches.length && <button type="button" onClick={suite} className="btn-secondary">Passer</button>}
            <button type="submit" disabled={envoi} className="btn-primary flex-1">
              {envoi ? 'Enregistrement…' : i + 1 < fiches.length ? 'Enregistrer et continuer' : 'Enregistrer'}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}
