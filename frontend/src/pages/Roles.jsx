import { useEffect, useMemo, useState } from 'react';
import { Lock, RotateCcw, RefreshCw } from 'lucide-react';
import api from '../lib/api';
import toast from 'react-hot-toast';
import GrillePermissions from '../components/GrillePermissions';

/* RÔLES ET PERMISSIONS (administrateur) : permissions des rôles d'origine du portail.
   Un rôle non modifié suit les règles d'origine ; tout changement est réversible et historisé. */
const pluriel = (n) => `${n} compte${n > 1 ? 's' : ''}`;

export default function Roles() {
  const [cat, setCat] = useState(null);
  const [erreur, setErreur] = useState(false);
  const [choix, setChoix] = useState(null);          // code du rôle affiché
  const [perms, setPerms] = useState(new Set());
  const [confirmation, setConfirmation] = useState(null); // null | 'enregistrer' | 'retablir'
  const [envoi, setEnvoi] = useState(false);

  async function charger(role) {
    setErreur(false);
    try {
      const { data } = await api.get('/profils/catalogue');
      setCat(data);
      const r = data.roles.find(x => x.role === role) || data.roles.find(x => !x.verrouille && x.nb_utilisateurs) || data.roles[0];
      setChoix(r.role);
      setPerms(new Set(r.permissions));
    } catch { setErreur(true); }
  }
  useEffect(() => { charger(); }, []);

  const libelles = useMemo(() => Object.fromEntries((cat?.modules || []).flatMap(m => m.permissions.map(p => [p.code, p.label]))), [cat]);
  const role = cat?.roles.find(r => r.role === choix);

  if (erreur) return (
    <div className="card text-center space-y-3">
      <p className="text-slate-600">Les rôles n'ont pas pu être chargés.</p>
      <button onClick={() => charger(choix)} className="btn-secondary inline-flex items-center gap-2"><RefreshCw size={15} /> Réessayer</button>
    </div>
  );
  if (!role) return <p className="text-slate-400 text-sm">Chargement…</p>;

  const actuelles = new Set(role.permissions);
  const origine = new Set(role.origine);
  const difference = (cible) => ({ plus: [...cible].filter(p => !actuelles.has(p)), moins: [...actuelles].filter(p => !cible.has(p)) });
  const modif = difference(perms);
  const enCours = modif.plus.length + modif.moins.length > 0;
  const aConfirmer = confirmation === 'retablir' ? difference(origine) : modif;

  function choisir(r) {
    if (r.role === choix) return;
    if (enCours && !confirm(`Vos modifications de « ${role.label} » ne sont pas enregistrées. Les abandonner ?`)) return;
    setChoix(r.role);
    setPerms(new Set(r.permissions));
  }

  async function enregistrer() {
    setEnvoi(true);
    try {
      await api.put(`/profils/roles/${role.role}`, { permissions: confirmation === 'retablir' ? null : [...perms] });
      toast.success(confirmation === 'retablir' ? 'Droits d\'origine rétablis' : 'Permissions enregistrées');
      setConfirmation(null);
      await charger(role.role);
    } catch (err) { toast.error(err.response?.data?.error || 'Erreur'); }
    finally { setEnvoi(false); }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-800">Rôles et permissions</h1>
        <p className="text-slate-500 text-sm">Ce que chaque rôle du portail peut voir et faire. Les profils que vous créez se règlent dans Utilisateurs.</p>
      </div>

      <div className="grid xl:grid-cols-[280px_minmax(0,1fr)] gap-4 items-start">
        {/* Téléphone : liste déroulante — bureau : liste */}
        <select aria-label="Rôle" className="xl:hidden" value={choix} onChange={e => choisir(cat.roles.find(r => r.role === e.target.value))}>
          {cat.roles.map(r => <option key={r.role} value={r.role}>{r.label}{r.modifie ? ' (modifié)' : ''}</option>)}
        </select>
        <div className="card !p-2 hidden xl:block">
          {cat.roles.map(r => (
            <button key={r.role} onClick={() => choisir(r)} aria-current={r.role === choix || undefined}
              className={`w-full text-left rounded-xl px-3 py-2 text-sm flex items-center gap-2 ${r.role === choix ? 'bg-[#1e3a5f] text-white' : 'text-slate-700 hover:bg-slate-100'}`}>
              <span className="flex-1 min-w-0">
                <span className="block">{r.label}</span>
                <span className={`block text-xs ${r.role === choix ? 'text-blue-100' : 'text-slate-400'}`}>{pluriel(r.nb_utilisateurs)}</span>
              </span>
              {r.modifie && <span className="badge bg-amber-100 text-amber-800 text-[10px]">Modifié</span>}
              {r.verrouille && <Lock size={14} className="shrink-0 opacity-60" aria-label="Verrouillé" />}
            </button>
          ))}
        </div>

        <div className="space-y-4 min-w-0">
          <div className="card space-y-4">
            <div className="flex items-start gap-3 flex-wrap">
              <div className="flex-1 min-w-0">
                <h2 className="font-semibold text-slate-800">{role.label}</h2>
                <p className="text-sm text-slate-500">{pluriel(role.nb_utilisateurs)} · {perms.size} permission{perms.size > 1 ? 's' : ''}</p>
              </div>
              {role.modifie && (
                <button onClick={() => setConfirmation('retablir')} className="btn-secondary flex items-center gap-2 text-sm"><RotateCcw size={14} /> Rétablir les droits d'origine</button>
              )}
            </div>
            {role.verrouille && (
              <p className="text-sm bg-slate-50 text-slate-600 rounded-xl p-3 flex gap-2"><Lock size={16} className="shrink-0 mt-0.5" /> Rôle verrouillé : il garde tous ses droits, pour que l'administration du portail reste toujours possible.</p>
            )}
            <GrillePermissions modules={cat.modules} perms={perms} setPerms={setPerms} origine={origine} lecture={role.verrouille} />
            <p className="text-xs text-slate-500">
              Retirer un module le masque dans le menu et bloque ses actions. Une permission ajoutée à un rôle de pôle ne vaut que pour son pôle.
              Restent réservés : la gestion des rôles et des profils, la suppression de comptes, les options du Directeur DES et la validation des suppressions par le Vice-Recteur.
            </p>
          </div>

          {enCours && (
            <div className="sticky bottom-0 bg-white border border-slate-200 rounded-2xl shadow-lg p-3 flex items-center gap-3 flex-wrap">
              <p className="text-sm text-slate-600 flex-1">{modif.plus.length} ajout(s), {modif.moins.length} retrait(s) non enregistré(s)</p>
              <button onClick={() => setPerms(new Set(role.permissions))} className="btn-secondary">Annuler</button>
              <button onClick={() => (perms.size ? setConfirmation('enregistrer') : toast.error('Cochez au moins une permission'))} className="btn-primary">Enregistrer…</button>
            </div>
          )}

          {cat.historique.length > 0 && (
            <div className="card">
              <h2 className="font-semibold text-slate-800 mb-2">Historique</h2>
              <ul className="divide-y divide-slate-100">
                {cat.historique.map(h => (
                  <li key={h.id} className="py-2 text-sm">
                    <p className="text-slate-700">{h.detail}</p>
                    <p className="text-xs text-slate-400">{h.prenom} {h.nom} · {new Date(`${h.created_at.replace(' ', 'T')}Z`).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' })}</p>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </div>

      {confirmation && (
        <div className="fixed inset-0 bg-black/40 z-50 flex items-center justify-center p-4">
          <div role="dialog" aria-modal="true" aria-labelledby="titre-confirmation" className="bg-white rounded-2xl w-full max-w-lg shadow-2xl max-h-[90vh] flex flex-col">
            <h2 id="titre-confirmation" className="font-semibold text-slate-800 p-5 border-b border-slate-200">{confirmation === 'retablir' ? 'Rétablir les droits d\'origine' : 'Enregistrer les permissions'} — {role.label}</h2>
            <div className="p-5 space-y-3 overflow-y-auto text-sm">
              {aConfirmer.plus.length > 0 && <div><p className="font-medium text-green-800">Le rôle pourra :</p><ul className="list-disc pl-5 text-slate-700">{aConfirmer.plus.map(p => <li key={p}>{libelles[p]}</li>)}</ul></div>}
              {aConfirmer.moins.length > 0 && <div><p className="font-medium text-red-800">Le rôle ne pourra plus :</p><ul className="list-disc pl-5 text-slate-700">{aConfirmer.moins.map(p => <li key={p}>{libelles[p]}</li>)}</ul></div>}
              <p className="text-slate-600">{role.nb_utilisateurs ? <><strong>{pluriel(role.nb_utilisateurs)}</strong> {role.nb_utilisateurs > 1 ? 'concernés' : 'concerné'}, avec effet immédiat.</> : 'Aucun compte n\'utilise ce rôle pour le moment.'}</p>
            </div>
            <div className="flex gap-2 p-4 border-t border-slate-200">
              <button onClick={() => setConfirmation(null)} className="btn-secondary flex-1" autoFocus>Annuler</button>
              <button onClick={enregistrer} disabled={envoi} className="btn-primary flex-1">{envoi ? '…' : confirmation === 'retablir' ? 'Rétablir' : 'Enregistrer'}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
