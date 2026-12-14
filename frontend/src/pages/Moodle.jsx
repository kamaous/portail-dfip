import { useEffect, useMemo, useState } from 'react';
import api from '../lib/api';
import toast from 'react-hot-toast';
import { Plus, Download, RefreshCw, GraduationCap, ExternalLink, ChevronDown, ChevronsUpDown, ChevronsDownUp } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { peut } from '../lib/permissions';

/* SUIVI MOODLE — le rapport du plugin « Suivi des formations » (block_ls_training) des
   plateformes liées, affiché dans le portail : mêmes vues, mêmes chiffres. */

const VUES = [['progression', 'Progression'], ['animateurs', 'Animateurs'], ['etudiants', 'Étudiants et assiduité'],
  ['sessions', 'Séances virtuelles'], ['quiz', 'Tentatives de quiz'], ['alertes', 'Alertes d\'absence'],
  ['activite', 'Qui a fait quoi'], ['journal', 'Journal des actions']];
const TYPES_ACTION = { read: 'Consultation', create: 'Création ou dépôt', update: 'Modification', delete: 'Suppression' };
const PALETTE = ['#2563eb', '#16a34a', '#ea580c', '#7c3aed', '#0d9488', '#db2777'];
const ETATS_GROUPE = { autoformation: 'Autoformation', demarrage: 'Démarrage en cours', a_venir: 'À venir' };
const PROFILS = { student: 'Étudiant', other: 'Animateur' };

const jourIso = (decalage = 0) => {
  const d = new Date(); d.setDate(d.getDate() + decalage);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const dateHeure = (t) => (t ? new Date(t * 1000).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' }) : '—');
const dateSeule = (t) => (t ? new Date(t * 1000).toLocaleDateString('fr-FR') : '—');
function duree(s) {
  if (s === null || s === undefined) return '—';
  const m = Math.round(s / 60);
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}`;
}
const pourcent = (p) => (p === null || p === undefined ? '—' : `${Math.round(p * 10) / 10} %`);

/* Tableau triable, filtré par la recherche, exportable en CSV (ouvrable dans Excel).
   colonnes : [clé, titre, { rendu?, texte? }] ; tri et CSV utilisent texte(l) s'il existe, sinon l[clé]. */
function Tableau({ colonnes, lignes, recherche, nomFichier, vide = 'Aucune donnée pour ces filtres.' }) {
  const [tri, setTri] = useState(null); // [clé, sens]
  const [limite, setLimite] = useState(200);
  const brut = (l, c) => l[c];
  const texte = (l, [c, , o]) => { const v = o?.texte ? o.texte(l) : l[c]; return v === null || v === undefined ? '' : String(v); };
  const visibles = useMemo(() => {
    const q = recherche.trim().toLowerCase();
    let r = q ? lignes.filter(l => colonnes.some(c => texte(l, c).toLowerCase().includes(q))) : lignes;
    if (tri) {
      const [c, sens] = tri;
      r = [...r].sort((a, b) => {
        const x = brut(a, c), y = brut(b, c);
        if (x === y) return 0;
        if (x === null || x === undefined) return 1;
        if (y === null || y === undefined) return -1;
        return sens * (typeof x === 'string' ? x.localeCompare(y, 'fr', { numeric: true }) : (x > y ? 1 : -1));
      });
    }
    return r;
  }, [lignes, recherche, tri]);

  function exporter() {
    const cellule = (v) => `"${(/^[\s]*[=+@-]/.test(v) ? `'${v}` : v).replace(/"/g, '""')}"`;
    const csv = [colonnes.map(c => cellule(c[1])), ...visibles.map(l => colonnes.map(c => cellule(texte(l, c))))].map(r => r.join(';')).join('\r\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob(['﻿', csv], { type: 'text/csv;charset=utf-8' }));
    a.download = `${nomFichier}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  if (!visibles.length) return <p className="text-sm text-slate-400 py-8 text-center">{vide}</p>;
  return (
    <div className="space-y-2">
      <div className="flex items-center text-xs text-slate-500">
        {visibles.length} ligne{visibles.length > 1 ? 's' : ''}
        <button onClick={exporter} className="ml-auto btn-secondary !py-1.5 !px-3 text-xs flex items-center gap-1.5"><Download size={13} /> Exporter (CSV)</button>
      </div>
      <div className="card !p-0 defil-tableau nav-scroll">
        <table className="w-full text-sm min-w-[640px]">
          <thead className="bg-slate-50 border-b border-slate-200">
            <tr>
              {colonnes.map(([c, titre]) => (
                <th key={c} className="text-left px-3 py-2.5 table-header" aria-sort={tri?.[0] === c ? (tri[1] > 0 ? 'ascending' : 'descending') : 'none'}>
                  <button onClick={() => setTri(t => [c, t?.[0] === c ? -t[1] : 1])} className="font-inherit uppercase tracking-inherit">
                    {titre}{tri?.[0] === c ? (tri[1] > 0 ? ' ▲' : ' ▼') : ''}
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {visibles.slice(0, limite).map((l, i) => (
              <tr key={i} className="hover:bg-slate-50">
                {colonnes.map(c => <td key={c[0]} className="px-3 py-2 text-slate-700">{c[2]?.rendu ? c[2].rendu(l) : (texte(l, c) || '—')}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {visibles.length > limite && <button onClick={() => setLimite(n => n + 500)} className="btn-secondary w-full text-xs">Afficher plus de lignes ({visibles.length - limite} restantes)</button>}
    </div>
  );
}

/* Courbe des séances par semaine */
function Semaines({ points, titre }) {
  const max = Math.max(1, ...points.map(p => p.n));
  const L = 640, H = 130, g = 24, b = 22;
  const x = (i) => g + (points.length > 1 ? (i * (L - g - 10)) / (points.length - 1) : (L - g) / 2);
  const y = (n) => 10 + (1 - n / max) * (H - b - 10);
  return (
    <figure className="card mt-3">
      <figcaption className="text-xs font-semibold text-slate-600 mb-2">Régularité hebdomadaire — {titre}</figcaption>
      <svg viewBox={`0 0 ${L} ${H}`} className="w-full max-h-40" role="img" aria-label={`Séances par semaine : ${points.map(p => `${p.s} ${p.n}`).join(', ')}`}>
        {[0, max].map(n => <g key={n}><line x1={g} x2={L} y1={y(n)} y2={y(n)} stroke="#e2e8f0" /><text x={g - 6} y={y(n) + 3} fontSize="10" textAnchor="end" fill="#64748b">{n}</text></g>)}
        <polyline points={points.map((p, i) => `${x(i)},${y(p.n)}`).join(' ')} fill="none" stroke="#1e3a5f" strokeWidth="2" />
        {points.map((p, i) => <g key={i}><circle cx={x(i)} cy={y(p.n)} r="3.5" fill="#1e3a5f"><title>{`${p.s} : ${p.n} séance(s)`}</title></circle><text x={x(i)} y={H - 6} fontSize="10" textAnchor="middle" fill="#64748b">{p.s}</text></g>)}
      </svg>
    </figure>
  );
}

function Progression({ d, recherche }) {
  const lignes = d.sequences.map(s => ({ ...s, coursNom: d.cours[s.cours], taux: s.attendus ? (100 * s.acheves) / s.attendus : null }));
  let n = 0;
  return (
    <div className="space-y-6">
      {d.progression.map((g, gi) => (
        <section key={gi}>
          {g.rubrique && (
            <h3 className="font-semibold text-slate-800 border-b border-slate-200 pb-2 mb-3">
              {g.contexte.length > 0 && <span className="font-normal text-slate-400">{g.contexte.join(' › ')} › </span>}
              {g.nom || 'Autres cours'}
              {g.etat && <span className="font-normal text-sm text-slate-400"> ({ETATS_GROUPE[g.etat]})</span>}
            </h3>
          )}
          <div className="grid sm:grid-cols-2 xl:grid-cols-3 gap-4">
            {g.cartes.map((c, ci) => {
              const couleur = PALETTE[n++ % PALETTE.length];
              return (
                <div key={ci} className="card min-w-0">
                  {c.libelles.length > 0 && <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">{c.libelles.join(' · ')}</p>}
                  <p className="font-semibold text-slate-800 mb-2">{c.titre}</p>
                  {c.cours.map((x, i) => (
                    <div key={i} className="grid grid-cols-[minmax(0,9rem)_1fr_auto] gap-2 items-center text-sm my-1.5">
                      <span className="truncate text-slate-600" title={x.nom}>{x.nom}</span>
                      <span className="h-2 rounded-full bg-slate-100 overflow-hidden" title={x.progression === null ? 'Progression non renseignée' : `Progression : ${pourcent(x.progression)}`}>
                        <span className="block h-full rounded-full" style={{ width: `${Math.max(0, Math.min(100, x.progression || 0))}%`, background: couleur }} />
                      </span>
                      <span className="text-xs text-slate-500 text-right whitespace-nowrap tabular-nums">
                        {x.virtuel ? <><strong className="text-slate-700">{x.seances}</strong> séance{x.seances > 1 ? 's' : ''} · {duree(x.secondes)}</> : <em>Autoformation</em>}
                      </span>
                    </div>
                  ))}
                </div>
              );
            })}
          </div>
          {g.semaines.length > 0 && <Semaines points={g.semaines} titre={g.nom || 'Tous les cours'} />}
        </section>
      ))}
      <section>
        <h3 className="font-semibold text-slate-800 mb-3">Achèvement des activités par séquence</h3>
        <Tableau recherche={recherche} nomFichier="moodle-sequences" lignes={lignes} colonnes={[
          ['coursNom', 'Cours'], ['nom', 'Séquence'], ['attendus', 'Achèvements attendus'], ['acheves', 'Achevés'],
          ['taux', 'Progression', { texte: l => pourcent(l.taux) }]]} />
      </section>
    </div>
  );
}

function Seances({ d, recherche }) {
  const [cle, setCle] = useState(null);
  const s = cle && d.sessions.find(x => x.cle === cle);
  const nom = (id) => d.utilisateurs[id] || ['Non renseigné', ''];
  if (s) {
    const vus = new Map(s.acteurs.map(a => [String(a[0]), a]));
    d.etudiants.filter(e => e.cours === s.cours && !vus.has(String(e.id))).forEach(e => vus.set(String(e.id), [e.id, 'student', null, null, 0, false]));
    const lignes = [...vus.values()].map(([id, kind, debut, fin, secondes, present]) => ({
      prenom: nom(id)[0], nom: nom(id)[1], profil: PROFILS[kind] || 'Non renseigné', debut, fin, secondes, present: present ? 1 : 0 }))
      .sort((a, b) => b.present - a.present || a.nom.localeCompare(b.nom, 'fr'));
    return (
      <div className="space-y-3">
        <button onClick={() => setCle(null)} className="text-sm text-blue-700 hover:underline">← Toutes les séances</button>
        <p className="text-sm text-slate-700"><strong>{s.nom}</strong> · {d.cours[s.cours]} · {dateHeure(s.debut)}</p>
        <Tableau recherche={recherche} nomFichier="moodle-seance" lignes={lignes} colonnes={[
          ['prenom', 'Prénom'], ['nom', 'Nom'], ['profil', 'Profil'],
          ['debut', 'Entrée', { texte: l => dateHeure(l.debut) }], ['fin', 'Sortie', { texte: l => dateHeure(l.fin) }],
          ['secondes', 'Temps de présence', { texte: l => duree(l.secondes) }],
          ['present', 'Présent', { texte: l => (l.present ? 'Oui' : 'Non'), rendu: l => <Pastille ok={!!l.present} oui="Présent" non="Absent" /> }]]} />
      </div>
    );
  }
  return (
    <Tableau recherche={recherche} nomFichier="moodle-seances"
      lignes={d.sessions.map(x => ({ ...x, coursNom: d.cours[x.cours], comptee: x.comptee ? 1 : 0 })).sort((a, b) => (b.debut || 0) - (a.debut || 0))}
      colonnes={[['coursNom', 'Cours'], ['nom', 'Activité'], ['outil', 'Outil'],
        ['debut', 'Début', { texte: l => dateHeure(l.debut) }], ['fin', 'Fin', { texte: l => dateHeure(l.fin) }],
        ['duree', 'Durée', { texte: l => duree(l.duree) }],
        ['comptee', 'Comptabilisée', { texte: l => (l.comptee ? 'Oui' : 'Non'), rendu: l => <Pastille ok={!!l.comptee} oui="Oui" non="Non" /> }],
        ['cle', 'Participants', { texte: () => '', rendu: l => <button onClick={() => setCle(l.cle)} className="text-blue-700 hover:underline">Voir</button> }]]} />
  );
}

const Pastille = ({ ok, oui, non }) => <span className={`badge ${ok ? 'bg-green-100 text-green-700' : 'bg-red-100 text-red-700'}`}>{ok ? oui : non}</span>;

function Etudiants({ d, recherche, alertes }) {
  const lignes = d.etudiants.filter(e => !alertes || e.absent > 0).map(e => ({ ...e,
    prenom: d.utilisateurs[e.id]?.[0], nom: d.utilisateurs[e.id]?.[1], coursNom: d.cours[e.cours] }))
    .sort((a, b) => (alertes ? b.absent - a.absent : b.present - a.present) || (a.nom || '').localeCompare(b.nom || '', 'fr'));
  return (
    <Tableau recherche={recherche} nomFichier={alertes ? 'moodle-alertes' : 'moodle-etudiants'} lignes={lignes}
      vide={alertes ? 'Aucune absence sur cette période.' : undefined}
      colonnes={[['prenom', 'Prénom'], ['nom', 'Nom'], ['coursNom', 'Cours'], ['seances', 'Séances'], ['present', 'Présences'],
        ['absent', 'Absences'], ['progression', 'Progression', { texte: l => pourcent(l.progression) }]]} />
  );
}

function Animateurs({ d, recherche }) {
  const lignes = d.animateurs.map(a => ({ ...a, nom: (d.utilisateurs[a.id] || ['Non renseigné']).join(' '),
    coursNoms: a.cours.map(c => d.cours[c]).filter(Boolean).join(', '), actif: a.actif ? 1 : 0 }));
  return (
    <>
      <p className="text-xs text-slate-500 mb-3">Séances animées calculées depuis les présences aux salles virtuelles. Un animateur est inactif après {d.seuil_inactivite} jour(s) sans séance.</p>
      <Tableau recherche={recherche} nomFichier="moodle-animateurs" lignes={lignes} colonnes={[
        ['nom', 'Nom'], ['seances', 'Séances animées'], ['coursNoms', 'Cours couverts'],
        ['derniere', 'Dernière séance', { texte: l => dateSeule(l.derniere) }],
        ['actif', 'Statut', { texte: l => (l.actif ? 'Actif' : 'Inactif'),
          rendu: l => <Pastille ok={!!l.actif} oui="Actif" non={l.jours === null ? 'Inactif' : `Inactif ${l.jours} j`} /> }]]} />
    </>
  );
}

function Quiz({ d, recherche }) {
  const ETAT = { finished: 'Terminée', inprogress: 'En cours', overdue: 'En retard', abandoned: 'Abandonnée', submitted: 'Remise' };
  return (
    <Tableau recherche={recherche} nomFichier="moodle-quiz"
      lignes={d.quiz.map(q => ({ ...q, participant: (d.utilisateurs[q.id] || ['Non renseigné']).join(' '), coursNom: d.cours[q.cours], etat: ETAT[q.etat] || q.etat }))}
      colonnes={[['participant', 'Participant'], ['coursNom', 'Cours'], ['nom', 'Quiz'], ['tentative', 'Tentative'], ['etat', 'État'],
        ['debut', 'Début', { texte: l => dateHeure(l.debut) }], ['fin', 'Fin', { texte: l => dateHeure(l.fin) }], ['duree', 'Durée', { texte: l => duree(l.duree) }]]} />
  );
}

/* Rapport d'activité (journal de Moodle) : noms et rôles dans le cours, ni email ni adresse IP.
   Envoyé par le plugin à partir de la version 1.6.0. */
function AvisActivite({ a }) {
  if (!a) return <div className="card text-sm text-slate-600">Cette plateforme n'envoie pas encore l'activité : le plugin « Suivi des formations » doit être mis à jour en version 1.6.0 ou plus.</div>;
  if (!a.disponible) return <div className="card text-sm text-amber-800 bg-amber-50 border border-amber-200">Le journal standard de Moodle n'est pas activé sur cette plateforme : l'activité ne peut pas être lue.</div>;
  if (!a.cours_lisibles.length) return <div className="card text-sm text-slate-600">Le compte Moodle lié n'a le droit de lire les journaux d'aucun de ces cours (permission « Voir les journaux du cours »).</div>;
  return null;
}
const nomDe = (d, id) => (id ? (d.utilisateurs[id] || ['Non renseigné']).join(' ') : '');

function QuiAFaitQuoi({ d, recherche }) {
  const a = d.activite;
  if (!a || !a.disponible || !a.cours_lisibles.length) return <AvisActivite a={a} />;
  const lignes = a.resume.map(l => ({ ...l, nom: nomDe(d, l.id), role: l.roles.join(', ') || 'Sans rôle dans le cours', coursNom: d.cours[l.cours] }));
  return (
    <>
      <p className="text-xs text-slate-500 mb-3">Nombre d'actions de chaque personne par cours sur la période, d'après le journal de Moodle ({a.total.toLocaleString('fr-FR')} actions au total). Seuls les cours dont le compte lié peut lire les journaux sont comptés.</p>
      <Tableau recherche={recherche} nomFichier="moodle-qui-a-fait-quoi" lignes={lignes} vide="Aucune action enregistrée sur cette période."
        colonnes={[['nom', 'Nom'], ['role', 'Rôle'], ['coursNom', 'Cours'], ['total', 'Actions'], ['consultations', 'Consultations'],
          ['creations', 'Créations et dépôts'], ['modifications', 'Modifications'], ['suppressions', 'Suppressions'],
          ['derniere', 'Dernière action', { texte: l => dateHeure(l.derniere) }]]} />
    </>
  );
}

function JournalActions({ d, recherche }) {
  const a = d.activite;
  // Hooks d'abord (toujours appelés), puis l'éventuel avis
  const roles = useMemo(() => Object.fromEntries((a?.resume || []).map(l => [`${l.id}:${l.cours}`, l.roles.join(', ') || 'Sans rôle dans le cours'])), [a]);
  const lignes = useMemo(() => (a?.journal || []).map(([date, id, cours, action, objet, type, concerne], i) => ({
    cle: i, date, nom: nomDe(d, id), role: roles[`${id}:${cours}`] || '', coursNom: d.cours[cours], action, objet,
    type: TYPES_ACTION[type] || type, concerne: nomDe(d, concerne),
  })), [a, d, roles]);
  if (!a || !a.disponible || !a.cours_lisibles.length) return <AvisActivite a={a} />;
  return (
    <>
      <p className="text-xs text-slate-500 mb-3">Chaque action enregistrée par Moodle : qui, quand, dans quel cours, sur quelle activité.
        {a.tronque && <strong className="text-amber-700"> Les {a.journal.length.toLocaleString('fr-FR')} plus récentes sur {a.total.toLocaleString('fr-FR')} : réduisez la période ou choisissez un cours pour tout voir.</strong>}</p>
      <Tableau recherche={recherche} nomFichier="moodle-journal" lignes={lignes} vide="Aucune action enregistrée sur cette période."
        colonnes={[['date', 'Date', { texte: l => dateHeure(l.date) }], ['nom', 'Personne'], ['role', 'Rôle'], ['coursNom', 'Cours'],
          ['action', 'Action'], ['objet', 'Activité'], ['type', 'Type'], ['concerne', 'Personne concernée']]} />
    </>
  );
}

function Rapport({ plateforme }) {
  const [filtres, setFiltres] = useState({ courseid: '', categoryid: '', from: jourIso(-29), to: jourIso() });
  const [d, setD] = useState(null);
  const [erreur, setErreur] = useState('');
  const [chargement, setChargement] = useState(true);
  const [vue, setVue] = useState('progression');
  const [recherche, setRecherche] = useState('');
  const [tour, setTour] = useState(0);

  useEffect(() => {
    const ctl = new AbortController();
    setChargement(true); setErreur('');
    api.get(`/moodle/plateformes/${plateforme.id}/rapport`, { params: filtres, signal: ctl.signal })
      .then(r => { setD(r.data); setChargement(false); })
      .catch(err => { if (ctl.signal.aborted) return; setErreur(err.response?.data?.error || 'Chargement impossible'); setChargement(false); });
    return () => ctl.abort();
  }, [plateforme.id, filtres, tour]);

  const maj = (patch) => setFiltres(f => ({ ...f, ...patch }));
  const r = d?.resume;
  return (
    <div className="space-y-4">
      <div className="card grid grid-cols-2 lg:grid-cols-5 gap-3">
        <label className="text-xs text-slate-500">Cours
          <select value={filtres.courseid} onChange={e => maj({ courseid: e.target.value })}>
            <option value="">Tous les cours</option>
            {d?.filtres.cours.map(c => <option key={c.id} value={c.id}>{c.nom}</option>)}
          </select></label>
        <label className="text-xs text-slate-500">Catégorie
          <select value={filtres.categoryid} onChange={e => maj({ categoryid: e.target.value })}>
            <option value="">Toutes</option>
            {d?.filtres.categories.map(c => <option key={c.id} value={c.id}>{'— '.repeat(Math.max(0, c.niveau - 1))}{c.nom}</option>)}
          </select></label>
        <label className="text-xs text-slate-500">Du
          <input type="date" value={filtres.from} min={jourIso(-89)} max={filtres.to} onChange={e => e.target.value && maj({ from: e.target.value })} /></label>
        <label className="text-xs text-slate-500">Au
          <input type="date" value={filtres.to} min={filtres.from} onChange={e => e.target.value && maj({ to: e.target.value })} /></label>
        <label className="text-xs text-slate-500">Rechercher
          <input type="search" value={recherche} onChange={e => setRecherche(e.target.value)} placeholder="Nom, cours…" /></label>
      </div>

      {erreur && (
        <div role="alert" className="card border border-amber-200 bg-amber-50 text-sm text-amber-900 flex items-center gap-3 flex-wrap">
          {erreur}
          <button onClick={() => setTour(t => t + 1)} className="btn-secondary !py-1.5 text-xs ml-auto">Réessayer</button>
        </div>
      )}
      {chargement && <p className="text-sm text-slate-500 flex items-center gap-2"><RefreshCw size={14} className="animate-spin" /> Lecture de {plateforme.nom}…</p>}
      {!erreur && d?.vide && <div className="card text-sm text-slate-600">Le compte Moodle « {d.site.compte} » n'a aucun cours à suivre : il doit être inscrit comme enseignant dans un cours.</div>}

      {!erreur && d && !d.vide && (
        <div className={`space-y-4 ${chargement ? 'opacity-50' : ''}`}>
          <dl className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
            {[['Séances', r.sessions], ['Durée totale', duree(r.seconds)], ['Durée moyenne', duree(r.average)], ['Étudiants', r.students], ['Présences', r.present], ['Absences', r.absent]].map(([l, v]) => (
              <div key={l} className="card !p-4"><dt className="text-xs text-slate-500">{l}</dt><dd className="text-xl font-bold text-slate-800 tabular-nums">{v}</dd></div>
            ))}
          </dl>
          <div className="flex gap-1.5 flex-wrap" role="tablist">
            {VUES.map(([v, l]) => (
              <button key={v} role="tab" aria-selected={vue === v} onClick={() => setVue(v)}
                className={`px-3.5 py-2 rounded-xl text-sm font-medium ${vue === v ? 'bg-[#1e3a5f] text-white' : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-50'}`}>{l}</button>
            ))}
          </div>
          {vue === 'progression' && <Progression d={d} recherche={recherche} />}
          {vue === 'animateurs' && <Animateurs d={d} recherche={recherche} />}
          {vue === 'etudiants' && <Etudiants key="e" d={d} recherche={recherche} />}
          {vue === 'sessions' && <Seances d={d} recherche={recherche} />}
          {vue === 'quiz' && <Quiz d={d} recherche={recherche} />}
          {vue === 'alertes' && <Etudiants key="a" d={d} recherche={recherche} alertes />}
          {vue === 'activite' && <QuiAFaitQuoi d={d} recherche={recherche} />}
          {vue === 'journal' && <JournalActions d={d} recherche={recherche} />}
        </div>
      )}
    </div>
  );
}

function ModalLiaison({ plateforme, onClose, onDone }) {
  const [f, setF] = useState({ nom: plateforme?.nom || '', url: plateforme?.url || '', code: '' });
  const [erreur, setErreur] = useState('');
  const [envoi, setEnvoi] = useState(false);
  const base = (/^https?:\/\//i.test(f.url.trim()) ? f.url.trim() : `https://${f.url.trim()}`).replace(/\/+$/, '');

  async function submit(e) {
    e.preventDefault();
    setEnvoi(true); setErreur('');
    try {
      const r = plateforme ? await api.put(`/moodle/plateformes/${plateforme.id}`, f) : await api.post('/moodle/plateformes', f);
      toast.success(plateforme ? 'Plateforme mise à jour' : 'Plateforme liée');
      onDone(r.data);
    } catch (err) { setErreur(err.response?.data?.error || 'Liaison impossible'); setEnvoi(false); }
  }
  return (
    <div className="fixed inset-0 bg-black/40 z-50 flex items-center justify-center p-4">
      <form onSubmit={submit} autoComplete="off" className="bg-white rounded-2xl w-full max-w-lg shadow-2xl max-h-[90vh] overflow-y-auto">
        <div className="flex items-center justify-between p-5 border-b">
          <h2 className="font-semibold text-slate-800">{plateforme ? 'Modifier la plateforme' : 'Lier une plateforme Moodle'}</h2>
          <button type="button" onClick={onClose} aria-label="Fermer" className="text-slate-400 hover:text-slate-600">✕</button>
        </div>
        <div className="p-5 space-y-4">
          <div>
            <label htmlFor="m-nom" className="text-sm font-medium text-slate-700 block mb-1">Nom *</label>
            <input id="m-nom" type="text" required maxLength={80} value={f.nom} onChange={e => setF(x => ({ ...x, nom: e.target.value }))} placeholder="Ex : Moodle Licence 3" />
          </div>
          <div>
            <label htmlFor="m-url" className="text-sm font-medium text-slate-700 block mb-1">Adresse du Moodle *</label>
            <input id="m-url" type="text" required disabled={!!plateforme} value={f.url} onChange={e => setF(x => ({ ...x, url: e.target.value }))} placeholder="https://moodle.unchk.sn" />
            {!plateforme && f.url.trim() && (
              <a href={`${base}/blocks/ls_training/portail.php`} target="_blank" rel="noreferrer" className="text-xs text-blue-700 hover:underline inline-flex items-center gap-1 mt-1">
                Obtenir mon code dans ce Moodle <ExternalLink size={11} />
              </a>
            )}
          </div>
          <div>
            <label htmlFor="m-code" className="text-sm font-medium text-slate-700 block mb-1">Code de liaison {plateforme ? '(vide : inchangé)' : '*'}</label>
            <input id="m-code" type="password" autoComplete="new-password" required={!plateforme} value={f.code} onChange={e => setF(x => ({ ...x, code: e.target.value }))} />
            <p className="text-xs text-slate-500 mt-1">Dans Moodle : Préférences → Liaison avec le portail Suivi pédagogique. Le code est conservé chiffré.</p>
          </div>
          {!plateforme && <p className="text-xs text-slate-500 bg-slate-50 rounded-xl p-3">La Direction et l'administrateur du portail pourront aussi consulter le suivi de cette plateforme.</p>}
          {erreur && <p role="alert" className="bg-red-50 border border-red-100 text-red-700 rounded-xl p-3 text-xs">{erreur}</p>}
          <div className="flex gap-2">
            <button type="button" onClick={onClose} className="btn-secondary flex-1">Annuler</button>
            <button type="submit" disabled={envoi} className="btn-primary flex-1">{envoi ? 'Vérification…' : plateforme ? 'Enregistrer' : 'Lier'}</button>
          </div>
        </div>
      </form>
    </div>
  );
}

/* Une plateforme liée, pliable. Le rapport n'est lu dans Moodle qu'à la première ouverture,
   puis reste en place une fois replié : filtres et onglet choisis sont conservés. */
function Plateforme({ p, ouverte, onBascule, onModifier, onRetirer }) {
  const [vue, setVue] = useState(ouverte);
  useEffect(() => { if (ouverte) setVue(true); }, [ouverte]);
  return (
    <section>
      <div className={`flex items-center gap-x-4 gap-y-1 flex-wrap bg-white border rounded-2xl px-2 py-1.5 ${ouverte ? 'border-slate-300' : 'border-slate-200'}`}>
        <h2 className="flex-1 min-w-[14rem]">
          <button type="button" onClick={onBascule} aria-expanded={ouverte} aria-controls={`moodle-${p.id}`}
            className="w-full flex items-center gap-3 text-left rounded-xl px-2 py-2 hover:bg-slate-50">
            <ChevronDown size={18} className={`shrink-0 text-slate-400 transition-transform ${ouverte ? '' : '-rotate-90'}`} />
            <span className="min-w-0">
              <span className="block font-semibold text-slate-800 truncate">{p.nom}</span>
              {!p.mien && <span className="block text-xs text-slate-500 truncate">{p.proprietaire}</span>}
            </span>
          </button>
        </h2>
        <span className="flex items-center gap-3 flex-wrap text-xs text-slate-500 px-2 py-1">
          <a href={p.url} target="_blank" rel="noreferrer" className="hover:underline inline-flex items-center gap-1 break-all">{p.url.replace(/^https?:\/\//, '')} <ExternalLink size={11} className="shrink-0" /></a>
          {onModifier && <button onClick={onModifier} className="text-blue-700 hover:underline">Modifier</button>}
          {onRetirer && <button onClick={onRetirer} className="text-red-600 hover:underline">Retirer</button>}
        </span>
      </div>
      <div id={`moodle-${p.id}`} hidden={!ouverte} className="pt-4 pb-3">
        {(vue || ouverte) && <Rapport plateforme={p} />}
      </div>
    </section>
  );
}

export default function Moodle() {
  const { user } = useAuth();
  const [liste, setListe] = useState(null);
  // Plateformes dépliées, mémorisées sur ce navigateur ; null = première visite
  const memoire = `moodle_ouvertes_${user?.id}`;
  const [ouvertes, setOuvertes] = useState(() => {
    try { const v = JSON.parse(localStorage.getItem(memoire)); return Array.isArray(v) ? v : null; } catch { return null; }
  });
  function ouvrir(ids) {
    setOuvertes(ids);
    try { localStorage.setItem(memoire, JSON.stringify(ids)); } catch { /* stockage indisponible : simple confort */ }
  }
  const [modal, setModal] = useState(null); // null | 'new' | plateforme
  const peutLier = peut(user, 'moodle.lier');

  function load() {
    api.get('/moodle/plateformes').then(r => setListe(r.data))
      .catch(err => { setListe([]); toast.error(err.response?.data?.error || 'Chargement impossible'); });
  }
  useEffect(() => load(), []);

  // Première visite : la première plateforme est dépliée
  const actives = ouvertes ?? (liste || []).slice(0, 1).map(x => x.id);
  const nbOuvertes = (liste || []).filter(x => actives.includes(x.id)).length;

  async function retirer(p) {
    if (!confirm(`Retirer « ${p.nom} » du portail ?\nRien n'est modifié dans Moodle.`)) return;
    try { await api.delete(`/moodle/plateformes/${p.id}`); toast.success('Plateforme retirée'); load(); }
    catch (err) { toast.error(err.response?.data?.error || 'Erreur'); }
  }

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-800">Suivi Moodle</h1>
          <p className="text-slate-500 text-sm">Progression, séances virtuelles et assiduité de vos plateformes</p>
        </div>
        {peutLier && <button onClick={() => setModal('new')} className="btn-primary flex items-center gap-2"><Plus size={16} /> Lier une plateforme</button>}
      </div>

      {liste?.length === 0 && (
        <div className="card text-center py-12">
          <GraduationCap size={36} className="mx-auto text-slate-300 mb-3" />
          <p className="font-medium text-slate-700">Aucune plateforme liée</p>
          <p className="text-sm text-slate-500 mt-1">Liez votre Moodle pour retrouver ici son suivi des formations.</p>
        </div>
      )}
      {liste?.length > 1 && (
        <div className="flex items-center gap-2 flex-wrap">
          <span className="text-sm text-slate-500 mr-auto w-full sm:w-auto">{liste.length} plateformes liées</span>
          <button onClick={() => ouvrir(liste.map(x => x.id))} disabled={nbOuvertes === liste.length} className="btn-secondary !py-1.5 !px-3 text-xs flex items-center gap-1.5 disabled:opacity-50"><ChevronsUpDown size={14} /> Tout déplier</button>
          <button onClick={() => ouvrir([])} disabled={nbOuvertes === 0} className="btn-secondary !py-1.5 !px-3 text-xs flex items-center gap-1.5 disabled:opacity-50"><ChevronsDownUp size={14} /> Tout réduire</button>
        </div>
      )}
      {liste?.length > 0 && (
        <div className="space-y-3">
          {liste.map(x => (
            <Plateforme key={x.id} p={x} ouverte={actives.includes(x.id)}
              onBascule={() => ouvrir(actives.includes(x.id) ? actives.filter(i => i !== x.id) : [...actives, x.id])}
              onModifier={x.mien ? () => setModal(x) : null}
              onRetirer={x.mien || user?.role === 'ADMIN_PORTAIL' ? () => retirer(x) : null} />
          ))}
        </div>
      )}
      {modal && <ModalLiaison plateforme={modal === 'new' ? null : modal} onClose={() => setModal(null)} onDone={(x) => { setModal(null); if (!actives.includes(x.id)) ouvrir([...actives, x.id]); load(); }} />}
    </div>
  );
}
