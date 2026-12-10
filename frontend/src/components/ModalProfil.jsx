import { useEffect, useState } from 'react';
import api from '../lib/api';
import toast from 'react-hot-toast';

/* Création / modification d'un PROFIL (administrateur).
   Deux façons : choisir les permissions une à une (RBAC), ou hériter d'un rôle existant. */
export default function ModalProfil({ profil, onClose, onDone }) {
  const edition = !!profil;
  const [f, setF] = useState({
    nom: profil?.nom || '', description: profil?.description || '',
    base_role: profil?.base_role || '', actif: profil ? profil.actif : 1,
    perimetre: profil?.perimetre || 'POLE',
  });
  const [choisi, setChoisi] = useState(!edition || !!profil.perso); // permissions choisies (sinon héritées du rôle)
  const [perms, setPerms] = useState(() => new Set(profil?.permissions || []));
  const [cat, setCat] = useState(null);
  const [envoi, setEnvoi] = useState(false);

  useEffect(() => {
    api.get('/profils/catalogue').then(r => setCat(r.data)).catch(() => { toast.error('Chargement impossible'); onClose(); });
  }, []);
  if (!cat) return null;

  const droitsRole = (role) => cat.roles.find(r => r.role === role)?.permissions || [];
  function choisirRole(role) {
    setF(x => ({ ...x, base_role: role }));
    if (choisi && role) setPerms(new Set(droitsRole(role)));
  }
  function basculer(code, voir) {
    setPerms(p => {
      const n = new Set(p);
      if (n.has(code)) {
        n.delete(code);
        if (code === voir) [...n].filter(c => c.split('.')[0] === code.split('.')[0]).forEach(c => n.delete(c)); // sans voir, pas d'action
      } else { n.add(code); if (voir) n.add(voir); }
      return n;
    });
  }
  function basculerModule(m) {
    setPerms(p => {
      const n = new Set(p);
      const tout = m.permissions.every(x => n.has(x.code));
      m.permissions.forEach(x => (tout ? n.delete(x.code) : n.add(x.code)));
      return n;
    });
  }

  async function submit(e) {
    e.preventDefault();
    if (!f.nom.trim()) return toast.error('Le nom du profil est requis');
    if (!f.base_role) return toast.error('Choisissez un rôle de départ');
    if (choisi && !perms.size) return toast.error('Cochez au moins une permission');
    setEnvoi(true);
    const corps = { ...f, permissions: choisi ? [...perms] : null };
    try {
      if (edition) await api.put(`/profils/${profil.id}`, corps); else await api.post('/profils', corps);
      toast.success(edition ? 'Profil modifié — effet immédiat pour les comptes rattachés' : 'Profil créé — il apparaît maintenant dans la liste des rôles');
      onDone();
    } catch (err) { toast.error(err.response?.data?.error || 'Erreur'); }
    finally { setEnvoi(false); }
  }

  const Choix = ({ nom, actif, onClick, titre, texte }) => (
    <label className={`flex items-start gap-2 border rounded-xl p-3 cursor-pointer ${actif ? 'border-[#1e3a5f] bg-blue-50/50' : 'border-slate-200'}`}>
      <input type="radio" name={nom} checked={actif} onChange={onClick} className="mt-1 !w-auto accent-[#1e3a5f]" />
      <span><span className="text-sm font-medium text-slate-800 block">{titre}</span><span className="text-xs text-slate-500">{texte}</span></span>
    </label>
  );

  return (
    <div className="fixed inset-0 bg-black/40 z-50 flex items-center justify-center p-4">
      <form onSubmit={submit} className="bg-white rounded-2xl w-full max-w-3xl shadow-2xl max-h-[92vh] flex flex-col">
        <div className="flex items-center justify-between p-5 border-b shrink-0">
          <h2 className="font-semibold text-slate-800">{edition ? 'Modifier le profil' : 'Nouveau profil'}</h2>
          <button type="button" onClick={onClose} aria-label="Fermer" className="text-slate-400 hover:text-slate-600">✕</button>
        </div>
        <div className="p-5 space-y-4 overflow-y-auto nav-scroll">
          <div className="grid sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="profil-nom" className="text-sm font-medium text-slate-700 block mb-1">Nom du profil *</label>
              <input id="profil-nom" type="text" value={f.nom} onChange={e => setF(x => ({ ...x, nom: e.target.value }))} placeholder="Ex : Assistant DFE" autoFocus />
            </div>
            <div>
              <label htmlFor="profil-desc" className="text-sm font-medium text-slate-700 block mb-1">Description</label>
              <input id="profil-desc" type="text" value={f.description} onChange={e => setF(x => ({ ...x, description: e.target.value }))} placeholder="À quoi sert ce profil" />
            </div>
          </div>
          <div className="grid sm:grid-cols-2 gap-3">
            <Choix nom="mode" actif={choisi} onClick={() => setChoisi(true)} titre="Choisir les permissions" texte="Vous cochez ce que le profil peut voir et faire. Le reste est refusé." />
            <Choix nom="mode" actif={!choisi} onClick={() => setChoisi(false)} titre="Copier un rôle existant" texte="Exactement les mêmes droits que ce rôle." />
          </div>
          <div>
            <label htmlFor="profil-role" className="text-sm font-medium text-slate-700 block mb-1">{choisi ? 'Partir du rôle *' : 'Rôle à copier *'}</label>
            <select id="profil-role" value={f.base_role} onChange={e => choisirRole(e.target.value)}>
              <option value="">Choisir…</option>
              {cat.roles.map(r => <option key={r.role} value={r.role}>{r.label}</option>)}
            </select>
            {choisi && <p className="text-xs text-slate-500 mt-1">Ses permissions sont cochées ci-dessous : ajustez-les librement. Changer de rôle recoche tout.</p>}
          </div>

          {choisi && (
            <>
              <div>
                <p className="text-sm font-medium text-slate-700 mb-1">Périmètre</p>
                <div className="grid sm:grid-cols-2 gap-3">
                  <Choix nom="perimetre" actif={f.perimetre === 'POLE'} onClick={() => setF(x => ({ ...x, perimetre: 'POLE' }))} titre="Son pôle" texte="Fiches, évaluations, incidents et planning du pôle du compte. À définir sur chaque compte." />
                  <Choix nom="perimetre" actif={f.perimetre === 'TOUS'} onClick={() => setF(x => ({ ...x, perimetre: 'TOUS' }))} titre="Tous les pôles" texte="Le profil voit et agit sur toute l'université." />
                </div>
                {f.perimetre === 'POLE' && <p className="text-xs text-slate-500 mt-1">Le tableau de bord et les statistiques restent globaux.</p>}
              </div>
              <div>
                <p className="text-sm font-medium text-slate-700 mb-1">Permissions <span className="text-slate-400 font-normal">({perms.size} cochée{perms.size > 1 ? 's' : ''})</span></p>
                <div className="grid sm:grid-cols-2 gap-3">
                  {cat.modules.map(m => {
                    const voir = m.permissions.find(x => x.code === `${m.module}.voir`)?.code;
                    return (
                      <fieldset key={m.module} className="border border-slate-200 rounded-xl p-3">
                        <legend className="px-1 text-xs font-semibold text-slate-700">
                          {m.label}
                          <button type="button" onClick={() => basculerModule(m)} className="ml-2 font-medium text-blue-700 hover:underline">
                            {m.permissions.every(x => perms.has(x.code)) ? 'tout retirer' : 'tout cocher'}
                          </button>
                        </legend>
                        <div className="space-y-1.5">
                          {m.permissions.map(x => {
                            const voirDe = m.permissions.find(y => y.code === `${x.code.split('.')[0]}.voir`)?.code || voir;
                            return (
                              <label key={x.code} className="flex items-start gap-2 text-sm text-slate-700 cursor-pointer">
                                <input type="checkbox" checked={perms.has(x.code)} onChange={() => basculer(x.code, x.code.split('.')[0] === voirDe?.split('.')[0] ? voirDe : null)} className="mt-0.5 !w-auto accent-[#1e3a5f]" />
                                {x.label}
                              </label>
                            );
                          })}
                        </div>
                      </fieldset>
                    );
                  })}
                </div>
                <p className="text-xs text-slate-500 mt-2">
                  La gestion des profils, la suppression de comptes et les options du Directeur DES restent réservées à leurs titulaires.
                </p>
              </div>
            </>
          )}
          {edition && (
            <label className="flex items-center gap-2 text-sm text-slate-700">
              <input type="checkbox" checked={!!f.actif} onChange={e => setF(x => ({ ...x, actif: e.target.checked ? 1 : 0 }))} className="!w-auto accent-[#1e3a5f]" />
              Profil actif <span className="text-xs text-slate-400">(désactivé : les comptes rattachés n'ont plus accès)</span>
            </label>
          )}
        </div>
        <div className="flex gap-2 p-4 border-t shrink-0">
          <button type="button" onClick={onClose} className="btn-secondary flex-1">Annuler</button>
          <button type="submit" disabled={envoi} className="btn-primary flex-1">{envoi ? '…' : edition ? 'Enregistrer' : 'Créer le profil'}</button>
        </div>
      </form>
    </div>
  );
}
