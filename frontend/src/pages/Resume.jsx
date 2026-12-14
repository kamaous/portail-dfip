import { useEffect, useMemo, useState } from 'react';
import api from '../lib/api';
import { BookOpen, ClipboardCheck, FlaskConical, Gavel, RefreshCw } from 'lucide-react';
import { progressionDates, etatTutoratAuto } from './Tutorat';
import { progressionEval } from './Evaluations';
import BoutonExportPdf from '../components/ExportPdf';

/* Module RÉSUMÉ — inspiré du classeur « Calendrier académique UN-CHK » :
   - Volets Tutorat / Évaluations (filtre principal)
   - Onglet DFIP (affiché par défaut) : « Suivi de la programmation des évaluations »
     (filtres Promotion + Semestre + Programme + Statut du suivi)
   - Onglets STN / SEJA / LSHE : « SUIVI DE L'EXÉCUTION » du pôle, par niveau
     (filtres Promotion + Semestre)                                            */

const POLES_SEG = {
  SEJA: { color: '#ea580c', light: '#fdeee3' },
  STN: { color: '#16a34a', light: '#e8f6ec' },
  LSHE: { color: '#6d28d9', light: '#f0e9fb' },
  DFIP: { color: '#1e3a5f', light: '#e8eef5' },
};
// Ordre d'affichage des rubriques : DFIP d'abord (vue par défaut), puis STN, SEJA, LSHE
const ONGLETS_ORDRE = ['DFIP', 'STN', 'SEJA', 'LSHE'];
const ordrePole = (a, b) => {
  const ia = ONGLETS_ORDRE.indexOf(a), ib = ONGLETS_ORDRE.indexOf(b);
  return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) || String(a).localeCompare(String(b));
};
const NIVEAUX_ORDRE = ['L1', 'L2', 'L3', 'M1', 'M2'];
const NIVEAU_LABEL = { L1: 'LICENCE 1', L2: 'LICENCE 2', L3: 'LICENCE 3', M1: 'MASTER 1', M2: 'MASTER 2' };
const ETAT_TUT = {
  PAS_DEMARRE: ['En attente de démarrage', 'bg-slate-100 text-slate-600'],
  PRET: ['Prêt pour démarrage', 'bg-teal-100 text-teal-700'],
  EN_COURS: ['En cours', 'bg-blue-100 text-blue-700'],
  TERMINE: ['Terminé', 'bg-green-100 text-green-700'],
};
const SESSION_LABEL = { 1: 'Normale', 2: 'Rattrapage', 3: 'Spéciale' };
const STATUTS_SUIVI = ['Examen à programmer', 'Examen programmé', 'Évaluations en cours', 'Examen terminé', 'Terminé et délibéré', 'Examen suspendu', 'Examen annulé'];

const progTut = progressionDates; // quota tutorat : 10 % validation + 90 % durée écoulée
const progEval = progressionEval; // quota éval : réception 10 · date 15 · implémentation 25 · terminées 20 · délibération 30

/* Durée d'une évaluation en jours calendaires, bornes incluses, à partir de la plage
   saisie à la création (date de démarrage → date de clôture) */
const dureeJours = (e) => {
  if (!e.date_demarrage || !e.date_fin_prevue) return null;
  const n = Math.round((new Date(e.date_fin_prevue) - new Date(e.date_demarrage)) / 86400000) + 1;
  return n > 0 ? n : null;
};
const fmtDuree = (e) => { const n = dureeJours(e); return n ? `${n} j` : '—'; };

const fmtSemestre = (x) => x.niveau && x.semestre_code ? `${x.niveau}-Semestre ${x.semestre_code.replace('S', '')}` : (x.semestre_code || '—');
const nomProgramme = (x) => x.formation_code || x.formation_nom || (x.pole_code ? `${x.pole_code} (pôle)` : '(pôle entier)');

/* Regroupement par semestre à l'intérieur d'un niveau (S1, S2… dans l'ordre),
   l'ordre des lignes à l'intérieur de chaque semestre est conservé */
function parSemestre(items) {
  const cles = [...new Set(items.map(x => x.semestre_code || ''))]
    .sort((a, b) => (a === '') - (b === '') || a.localeCompare(b, 'fr', { numeric: true }));
  return cles.map(sem => {
    const deSem = items.filter(x => (x.semestre_code || '') === sem);
    return { sem, label: sem ? fmtSemestre(deSem[0]) : 'Semestre non précisé', items: deSem };
  });
}

/* Ligne d'en-tête d'un semestre (sous la ligne du niveau) */
function LigneSemestre({ label, detail, colSpan, pct }) {
  return (
    <tr className="bg-blue-50/60 border-y border-blue-100">
      <td colSpan={pct === undefined ? colSpan : colSpan - 1} className="pl-8 pr-4 py-1.5 text-[12.5px] font-bold text-[#1e3a5f]">
        <span className="inline-block w-1.5 h-4 rounded-full bg-[#1e3a5f]/60 align-middle mr-2" />
        {label} <span className="font-medium text-slate-500 text-[11.5px]">— {detail}</span>
      </td>
      {pct !== undefined && <td className="px-4 py-1.5"><Barre pct={pct} /></td>}
    </tr>
  );
}

/* Statut du suivi (colonne DFIP), déduit de l'état réel de l'évaluation */
function statutSuivi(e) {
  if (e.etat === 'SUSPENDU') return ['Examen suspendu', 'bg-violet-100 text-violet-700'];
  if (e.etat === 'ANNULE') return ['Examen annulé', 'bg-red-100 text-red-700'];
  if (e.delib_etat === 'TERMINEE') return ['Terminé et délibéré', 'bg-green-100 text-green-700'];
  if (e.etat_eval === 'EVAL_TERMINEES') return ['Examen terminé', 'bg-emerald-100 text-emerald-700'];
  if (e.etat_eval === 'EVAL_EN_COURS') return ['Évaluations en cours', 'bg-amber-100 text-amber-700'];
  if (e.date_programmation) return ['Examen programmé', 'bg-blue-100 text-blue-700'];
  return ['Examen à programmer', 'bg-slate-100 text-slate-600'];
}

function Barre({ pct }) {
  const c = pct >= 1 ? 'bg-green-500' : pct >= 0.6 ? 'bg-blue-500' : pct >= 0.3 ? 'bg-amber-500' : 'bg-red-400';
  return (
    <div className="flex items-center gap-2 min-w-28">
      <div className="h-2 bg-slate-100 rounded-full overflow-hidden flex-1">
        <div className={`h-full rounded-full transition-all duration-500 ${c}`} style={{ width: `${Math.round(pct * 100)}%` }} />
      </div>
      <span className="text-xs font-bold text-slate-600 w-9 text-right">{Math.round(pct * 100)}%</span>
    </div>
  );
}

function Filtre({ value, onChange, children }) {
  return (
    <select value={value} onChange={e => onChange(e.target.value)}
      className={`!w-auto !py-1.5 !text-xs ${value ? '!border-blue-400 !bg-blue-50 font-semibold' : ''}`}>
      {children}
    </select>
  );
}

export default function Resume() {
  const [tutorats, setTutorats] = useState([]);
  const [evals, setEvals] = useState([]);
  const [poles, setPoles] = useState([]);
  const [incidents, setIncidents] = useState([]);
  const [loading, setLoading] = useState(true);

  function load() {
    setLoading(true);
    Promise.all([
      api.get('/tutorat'), api.get('/evaluations'), api.get('/poles'),
      api.get('/incidents').catch(() => ({ data: [] })),
    ]).then(([t, e, p, i]) => {
      // Le Résumé ne suit que les FICHES DE FORMATIONS : les entrées de niveau
      // pôle (issues du planning annuel, sans formation) n'y figurent pas.
      setTutorats(t.data.filter(x => x.statut_fiche !== 'REJETEE' && x.formation_id));
      setEvals(e.data.filter(x => x.formation_id));
      setPoles(p.data);
      setIncidents(i.data);
    }).finally(() => setLoading(false));
  }
  useEffect(load, []);

  return <ResumeCorps tutorats={tutorats} evals={evals} poles={poles} incidents={incidents} loading={loading} onRefresh={load} />;
}

/* Corps du module — partagé entre la vue connectée (Resume, ci-dessus) et la vue
   PUBLIQUE sans compte (ResumePublic.jsx, données servies par /api/public/resume,
   sans aucune donnée nominative). `publicMode` masque l'export PDF (route
   authentifiée) et adapte le libellé du bouton d'actualisation. */
export function ResumeCorps({ tutorats, evals, poles, incidents, loading, onRefresh, publicMode }) {
  const [onglet, setOnglet] = useState('DFIP');
  const [volet, setVolet] = useState('TUTORAT'); // TUTORAT | EVALUATIONS (onglets pôles)
  const [fPromo, setFPromo] = useState('');
  const [fSem, setFSem] = useState('');
  const [fProg, setFProg] = useState('');      // DFIP : programme
  const [fStatut, setFStatut] = useState('');  // DFIP : statut du suivi

  const promotions = useMemo(() =>
    [...new Set([...tutorats, ...evals].map(x => x.promotion_code).filter(Boolean))].sort(), [tutorats, evals]);
  const semestres = useMemo(() =>
    [...new Set([...tutorats, ...evals].map(x => x.semestre_code).filter(Boolean))].sort(), [tutorats, evals]);
  const programmes = useMemo(() =>
    [...new Set(evals.map(nomProgramme))].sort(), [evals]);

  const okPromoSem = (x) => (!fPromo || x.promotion_code === fPromo) && (!fSem || x.semestre_code === fSem);
  const tutoratsF = useMemo(() => tutorats.filter(okPromoSem), [tutorats, fPromo, fSem]);
  const evalsF = useMemo(() => evals.filter(okPromoSem), [evals, fPromo, fSem]);
  // DFIP : filtres supplémentaires Programme + Statut du suivi
  const evalsDfip = useMemo(() => evalsF.filter(e =>
    (!fProg || nomProgramme(e) === fProg) && (!fStatut || statutSuivi(e)[0] === fStatut)), [evalsF, fProg, fStatut]);

  const pole = poles.find(p => p.code === onglet);
  const seg = POLES_SEG[onglet] || POLES_SEG.DFIP;
  const estDfip = onglet === 'DFIP';
  // Le volet Tutorat / Évaluations s'applique PARTOUT, y compris à l'onglet DFIP
  const voletEval = volet === 'EVALUATIONS';

  /* ===== Données onglet pôle (volet Tutorat ou Évaluations) ===== */
  const itemsPole = voletEval
    ? evalsF.filter(e => e.pole_code === onglet)
    : tutoratsF.filter(t => t.pole_code === onglet);
  // Rangement comme l'onglet DFIP : PROMOTION → NIVEAU → programmes
  const parPromo = [...new Set(itemsPole.map(x => x.promotion_code || '—'))]
    .sort((a, b) => b.localeCompare(a, 'fr', { numeric: true })) // P13 avant P12…
    .map(promo => {
      const dePromo = itemsPole.filter(x => (x.promotion_code || '—') === promo);
      const niveaux = [...NIVEAUX_ORDRE.filter(n => dePromo.some(x => x.niveau === n)),
        ...(dePromo.some(x => !NIVEAUX_ORDRE.includes(x.niveau)) ? [null] : [])];
      return {
        promo, items: dePromo,
        niveaux: niveaux.map(niv => ({
          niv, items: dePromo.filter(x => niv === null ? !NIVEAUX_ORDRE.includes(x.niveau) : x.niveau === niv)
            .sort((a, b) => (a.semestre_code || '').localeCompare(b.semestre_code || '', 'fr', { numeric: true })
              || nomProgramme(a).localeCompare(nomProgramme(b))),
        })),
      };
    });
  const majPole = itemsPole.reduce((m, x) => ((x.updated_at || x.created_at || '') > m ? (x.updated_at || x.created_at) : m), '');

  /* ===== Données onglet DFIP : programmation des évaluations =====
     Structuration hiérarchique PROMOTIONS → PÔLES → NIVEAUX (formations en lignes) */
  const evalsProg = [...evalsDfip].sort((a, b) => {
    const da = a.date_programmation || a.date_demarrage || '9999';
    const db_ = b.date_programmation || b.date_demarrage || '9999';
    return da.localeCompare(db_);
  });
  const groupesDfip = (() => {
    const promos = [...new Set(evalsProg.map(e => e.promotion_code || '—'))]
      .sort((a, b) => b.localeCompare(a, 'fr', { numeric: true })); // P13 avant P12…
    return promos.map(promo => {
      const dePromo = evalsProg.filter(e => (e.promotion_code || '—') === promo);
      const poles_ = [...new Set(dePromo.map(e => e.pole_code || '—'))].sort(ordrePole);
      return {
        promo, total: dePromo.length,
        terminees: dePromo.filter(e => e.etat_eval === 'EVAL_TERMINEES' || e.delib_etat === 'TERMINEE').length,
        deliberees: dePromo.filter(e => e.delib_etat === 'TERMINEE').length,
        poles: poles_.map(pc => {
          const dePole = dePromo.filter(e => (e.pole_code || '—') === pc);
          const niveaux = [...NIVEAUX_ORDRE.filter(n => dePole.some(e => e.niveau === n)),
            ...(dePole.some(e => !NIVEAUX_ORDRE.includes(e.niveau)) ? [null] : [])];
          return {
            pole: pc, total: dePole.length,
            niveaux: niveaux.map(niv => ({
              niv,
              items: dePole.filter(e => niv === null ? !NIVEAUX_ORDRE.includes(e.niveau) : e.niveau === niv),
            })),
          };
        }),
      };
    });
  })();
  const nbProgrammees = evalsDfip.filter(e => e.date_programmation).length;
  const nbTerminees = evalsDfip.filter(e => e.etat_eval === 'EVAL_TERMINEES').length;
  const nbDeliberees = evalsDfip.filter(e => e.delib_etat === 'TERMINEE').length;
  const nbReportees = incidents.filter(i => i.conseq_eval === 'REPORT').length;
  // Jours d'examens (somme des durées) et durée moyenne — évaluations non annulées à dates valides
  const durees = evalsDfip.filter(e => e.etat !== 'ANNULE').map(dureeJours).filter(Boolean);
  const totalJoursExamens = durees.reduce((s, n) => s + n, 0);
  const dureeMoyenne = durees.length ? totalJoursExamens / durees.length : 0;

  /* ===== Onglet DFIP, volet TUTORAT : même hiérarchie Promotions → Pôles → Niveaux ===== */
  const tutosDfip = tutoratsF.filter(t => !fProg || nomProgramme(t) === fProg)
    .sort((a, b) => (a.date_debut || '9999').localeCompare(b.date_debut || '9999'));
  const groupesDfipTut = (() => {
    const promos = [...new Set(tutosDfip.map(t => t.promotion_code || '—'))]
      .sort((a, b) => b.localeCompare(a, 'fr', { numeric: true }));
    return promos.map(promo => {
      const dePromo = tutosDfip.filter(t => (t.promotion_code || '—') === promo);
      const poles_ = [...new Set(dePromo.map(t => t.pole_code || '—'))].sort(ordrePole);
      return {
        promo, total: dePromo.length,
        enCours: dePromo.filter(t => etatTutoratAuto(t) === 'EN_COURS').length,
        termines: dePromo.filter(t => etatTutoratAuto(t) === 'TERMINE').length,
        poles: poles_.map(pc => {
          const dePole = dePromo.filter(t => (t.pole_code || '—') === pc);
          const niveaux = [...NIVEAUX_ORDRE.filter(n => dePole.some(t => t.niveau === n)),
            ...(dePole.some(t => !NIVEAUX_ORDRE.includes(t.niveau)) ? [null] : [])];
          return {
            pole: pc, total: dePole.length,
            niveaux: niveaux.map(niv => ({
              niv,
              items: dePole.filter(t => niv === null ? !NIVEAUX_ORDRE.includes(t.niveau) : t.niveau === niv),
            })),
          };
        }),
      };
    });
  })();
  const nbTutValidees = tutosDfip.filter(t => t.statut_fiche === 'VALIDEE' || !t.statut_fiche).length;
  const nbTutEnCours = tutosDfip.filter(t => etatTutoratAuto(t) === 'EN_COURS').length;
  const nbTutTermines = tutosDfip.filter(t => etatTutoratAuto(t) === 'TERMINE').length;
  const nbTutSoumises = tutosDfip.filter(t => t.statut_fiche === 'SOUMISE').length;
  /* Encart : programmes en cours avec leur taux d'exécution (tutorat en cours) */
  const enCours = tutoratsF.filter(t => etatTutoratAuto(t) === 'EN_COURS')
    .sort((a, b) => progTut(b) - progTut(a)).slice(0, 6);

  if (loading) return (
    <div className="flex items-center justify-center h-64">
      <div className="w-8 h-8 border-4 border-blue-600 border-t-transparent rounded-full animate-spin" />
    </div>
  );

  return (
    <div className="space-y-5">
      <div className="flex items-start justify-between flex-wrap gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-800">Résumé — Suivi de l'exécution</h1>
          <p className="text-slate-500 text-sm">Remontée des activités par pôle et suivi de la programmation des évaluations (DFIP)</p>
        </div>
        <div className="flex items-center gap-2">
          {!publicMode && <BoutonExportPdf />}
          <button onClick={onRefresh} className="btn-secondary flex items-center gap-2"><RefreshCw size={15} /> Actualiser</button>
        </div>
      </div>

      {/* Onglets façon classeur + volets + filtres */}
      <div className="card !p-3 space-y-2.5 barre-collante">
        <div className="flex flex-wrap items-center gap-2">
          {ONGLETS_ORDRE.map(k => {
            const s = POLES_SEG[k];
            const actif = onglet === k;
            return (
              <button key={k} onClick={() => setOnglet(k)}
                className={`flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-semibold border-2 transition-all ${actif ? 'text-white shadow-md scale-105' : 'bg-white hover:scale-[1.02]'}`}
                style={actif ? { background: s.color, borderColor: s.color } : { color: s.color, borderColor: `${s.color}55` }}>
                {k === 'DFIP' ? <ClipboardCheck size={15} /> : <BookOpen size={15} />} {k}
              </button>
            );
          })}

          {/* Volets Tutorat / Évaluations — pour les pôles ET pour l'onglet DFIP, placés à l'écart des rubriques */}
          <div className="flex rounded-xl border border-slate-200 overflow-hidden ml-auto">
            {[['TUTORAT', BookOpen, 'Tutorat'], ['EVALUATIONS', FlaskConical, 'Évaluations']].map(([v, Icon, label]) => (
              <button key={v} onClick={() => setVolet(v)}
                className={`flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium transition-colors ${volet === v ? 'bg-[#1e3a5f] text-white' : 'bg-white text-slate-600 hover:bg-slate-50'}`}>
                <Icon size={14} /> {label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[11px] font-bold uppercase tracking-wide text-slate-400">Filtres :</span>
          <Filtre value={fPromo} onChange={setFPromo}>
            <option value="">Toutes promotions</option>
            {promotions.map(p => <option key={p} value={p}>{p}</option>)}
          </Filtre>
          <Filtre value={fSem} onChange={setFSem}>
            <option value="">Tous semestres</option>
            {semestres.map(s => <option key={s} value={s}>{s}</option>)}
          </Filtre>
          {estDfip && (
            <>
              <Filtre value={fProg} onChange={setFProg}>
                <option value="">Tous programmes</option>
                {programmes.map(p => <option key={p} value={p}>{p}</option>)}
              </Filtre>
              <Filtre value={fStatut} onChange={setFStatut}>
                <option value="">Tous statuts du suivi</option>
                {STATUTS_SUIVI.map(s => <option key={s} value={s}>{s}</option>)}
              </Filtre>
            </>
          )}
          {(fPromo || fSem || fProg || fStatut) && (
            <button onClick={() => { setFPromo(''); setFSem(''); setFProg(''); setFStatut(''); }}
              className="text-xs text-blue-600 hover:underline">Réinitialiser</button>
          )}
        </div>
      </div>

      {!estDfip ? (
        /* ================== ONGLET PÔLE : SUIVI DE L'EXÉCUTION ================== */
        <div className="card !p-0 overflow-clip">
          <div className="px-5 py-4 text-white" style={{ background: `linear-gradient(135deg, ${seg.color}, ${seg.color}cc)` }}>
            <p className="text-[11px] font-bold uppercase tracking-wider text-white/70">
              Suivi de l'exécution — {voletEval ? 'évaluations' : 'tutorat'}
            </p>
            <h2 className="font-bold text-lg leading-tight">{pole?.nom || onglet}</h2>
            <div className="flex flex-wrap gap-x-6 gap-y-1 mt-1.5 text-xs text-white/85">
              <span>Responsable pédagogique : <strong>{pole?.responsable_pedagogique ? `${pole.responsable_pedagogique.prenom} ${pole.responsable_pedagogique.nom}` : '—'}</strong></span>
              <span>Dernière mise à jour : <strong>{majPole ? majPole.slice(0, 16) : '—'}</strong></span>
              <span>{itemsPole.length} {voletEval ? 'évaluation(s)' : 'programme(s)'} suivi(s)</span>
            </div>
          </div>

          <div className="defil-tableau nav-scroll">
            <table className="w-full text-sm min-w-[760px]">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200">
                  <th className="text-left px-4 py-2.5 table-header">Programme</th>
                  <th className="text-left px-4 py-2.5 table-header">Semestre</th>
                  <th className="text-left px-4 py-2.5 table-header">Date de début</th>
                  <th className="text-left px-4 py-2.5 table-header">Date de fin</th>
                  {voletEval && <th className="text-right px-4 py-2.5 table-header">Durée (jours)</th>}
                  <th className="text-left px-4 py-2.5 table-header">État</th>
                  <th className="text-left px-4 py-2.5 table-header w-44">Progression</th>
                </tr>
              </thead>
              <tbody>
                {parPromo.map(gp => {
                  const prog = voletEval ? progEval : progTut;
                  const estTermine = x => voletEval
                    ? x.etat_eval === 'EVAL_TERMINEES' || x.delib_etat === 'TERMINEE'
                    : etatTutoratAuto(x) === 'TERMINE';
                  return [
                    /* En-tête de promotion (comme l'onglet DFIP) */
                    <tr key={`promo-${gp.promo}`} style={{ background: '#1e3a5f' }}>
                      <td colSpan={voletEval ? 5 : 4} className="px-4 py-2 font-bold text-white text-sm tracking-wide">
                        🎓 PROMOTION {gp.promo}
                      </td>
                      <td colSpan={2} className="px-4 py-2 text-right text-[11px] font-semibold text-blue-100">
                        {gp.items.length} {voletEval ? 'évaluation(s)' : 'programme(s)'} · {gp.items.filter(estTermine).length} terminé(s)
                      </td>
                    </tr>,
                    ...gp.niveaux.flatMap(({ niv, items }) => {
                  const pctNiv = items.reduce((s, x) => s + prog(x), 0) / items.length;
                  const termines = items.filter(estTermine).length;
                  return [
                    /* Ligne d'agrégat du niveau (comme la ligne LICENCE 1 du classeur) */
                    <tr key={`promo-${gp.promo}-niv-${niv}`} style={{ background: seg.light }}>
                      <td colSpan={voletEval ? 5 : 4} className="px-4 py-2 font-bold text-sm" style={{ color: seg.color }}>
                        {niv ? NIVEAU_LABEL[niv] : 'AUTRES'}
                      </td>
                      <td className="px-4 py-2 text-xs font-semibold" style={{ color: seg.color }}>
                        {items.length} {voletEval ? 'évaluation(s)' : 'programme(s)'} · {termines} terminé(s)
                      </td>
                      <td className="px-4 py-2"><Barre pct={pctNiv} /></td>
                    </tr>,
                    ...parSemestre(items).flatMap(gs => [
                      <LigneSemestre key={`promo-${gp.promo}-niv-${niv}-sem-${gs.sem}`} label={gs.label} colSpan={voletEval ? 7 : 6}
                        pct={gs.items.reduce((s, x) => s + prog(x), 0) / gs.items.length}
                        detail={`${gs.items.length} ${voletEval ? 'évaluation(s)' : 'programme(s)'} · ${gs.items.filter(estTermine).length} terminé(s)`} />,
                      ...gs.items.map(x => {
                      const [lbl, cls] = voletEval ? statutSuivi(x) : (ETAT_TUT[etatTutoratAuto(x)] || ETAT_TUT.PAS_DEMARRE);
                      const debut = voletEval ? x.date_demarrage : x.date_debut;
                      const fin = voletEval ? x.date_fin_prevue : x.date_fin;
                      return (
                        <tr key={x.id} className="border-b border-slate-50 hover:bg-slate-50/60">
                          <td className="px-4 py-2">
                            <span className="font-medium text-slate-800" title={x.formation_nom || ''}>{nomProgramme(x)}</span>
                            {voletEval && <span className="text-xs text-slate-400"> · S{x.session_num} {SESSION_LABEL[x.session_num]}</span>}
                            {voletEval && x.type_evaluation === 'DEVOIR' && <span className="badge bg-cyan-100 text-cyan-700 text-[10px] ml-1.5">Devoir</span>}
                            {x.activite_id && <span title="Issue du planning annuel"> 🔗</span>}
                          </td>
                          <td className="px-4 py-2 text-slate-600 whitespace-nowrap">{fmtSemestre(x)}</td>
                          <td className="px-4 py-2 text-slate-600 whitespace-nowrap tabular-nums">{debut || '—'}</td>
                          <td className="px-4 py-2 text-slate-600 whitespace-nowrap tabular-nums">{fin || '—'}</td>
                          {voletEval && <td className="px-4 py-2 text-right text-slate-700 font-medium whitespace-nowrap tabular-nums">{fmtDuree(x)}</td>}
                          <td className="px-4 py-2">
                            <span className={`badge ${cls} text-[11px]`}>{lbl}</span>
                            {voletEval && x.delib_etat === 'TERMINEE' && <Gavel size={12} className="inline ml-1.5 text-green-600" />}
                          </td>
                          <td className="px-4 py-2"><Barre pct={voletEval ? progEval(x) : progTut(x)} /></td>
                        </tr>
                      );
                    })]),
                  ];
                    }),
                  ];
                })}
                {itemsPole.length === 0 && (
                  <tr><td colSpan={voletEval ? 7 : 6} className="px-4 py-10 text-center text-slate-400">
                    Aucune {voletEval ? 'évaluation' : 'fiche de tutorat'} pour ce pôle avec ces filtres
                  </td></tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      ) : voletEval ? (
        /* ================== ONGLET DFIP · volet ÉVALUATIONS : PROGRAMMATION ================== */
        <>
          <div className="card !p-0 overflow-clip">
            <div className="px-5 py-4 text-white" style={{ background: 'linear-gradient(135deg, #1e3a5f, #2563eb)' }}>
              <p className="text-[11px] font-bold uppercase tracking-wider text-white/70">Suivi de la programmation des évaluations</p>
              <h2 className="font-bold text-lg leading-tight">Direction de la Formation et de l'Ingénierie pédagogique (DFIP)</h2>
              <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3 mt-3">
                {[['Effectif', evalsDfip.length], ['Programmées', nbProgrammees], ['Terminées', nbTerminees], ['Délibérées', nbDeliberees], ['Reportées', nbReportees],
                  ['Jours d\'examens', `${totalJoursExamens} j`, `Somme des durées de ${durees.length} évaluation(s) (hors annulées)`],
                  ['Durée moyenne', `${dureeMoyenne.toLocaleString('fr-FR', { maximumFractionDigits: 1 })} j`, 'Durée moyenne d\'une évaluation, à partir des plages saisies'],
                ].map(([l, v, info]) => (
                  <div key={l} title={info || ''} className="bg-white/12 border border-white/20 rounded-xl px-3 py-2 text-center">
                    <p className="text-xl font-bold tabular-nums">{v}</p>
                    <p className="text-[11px] text-white/75 uppercase tracking-wide">{l}</p>
                  </div>
                ))}
              </div>
            </div>

            <div className="defil-tableau nav-scroll">
              <table className="w-full text-sm min-w-[820px]">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200">
                    <th className="text-left px-4 py-2.5 table-header">Semestre</th>
                    <th className="text-left px-4 py-2.5 table-header">Arrêté le</th>
                    <th className="text-left px-4 py-2.5 table-header">Programme</th>
                    <th className="text-left px-4 py-2.5 table-header">Session</th>
                    <th className="text-left px-4 py-2.5 table-header">Statut du suivi</th>
                    <th className="text-left px-4 py-2.5 table-header">Fin examen</th>
                    <th className="text-right px-4 py-2.5 table-header">Durée (jours)</th>
                  </tr>
                </thead>
                <tbody>
                  {/* Hiérarchie : PROMOTION → PÔLE → NIVEAU → formations */}
                  {groupesDfip.map(g => [
                    <tr key={`promo-${g.promo}`} style={{ background: '#1e3a5f' }}>
                      <td colSpan={4} className="px-4 py-2 font-bold text-white text-sm tracking-wide">
                        🎓 PROMOTION {g.promo}
                      </td>
                      <td colSpan={3} className="px-4 py-2 text-right text-[11px] font-semibold text-blue-100">
                        {g.total} évaluation(s) · {g.terminees} terminée(s) · {g.deliberees} délibérée(s)
                      </td>
                    </tr>,
                    ...g.poles.map(gp => {
                      const seg = POLES_SEG[gp.pole] || { color: '#64748b', light: '#f1f5f9' };
                      return [
                        <tr key={`promo-${g.promo}-pole-${gp.pole}`} style={{ background: seg.light }}>
                          <td colSpan={4} className="px-4 py-1.5 font-bold text-[13px]" style={{ color: seg.color }}>
                            <span className="inline-block w-2 h-2 rounded-full mr-2" style={{ background: seg.color }} />
                            Pôle {gp.pole}
                          </td>
                          <td colSpan={3} className="px-4 py-1.5 text-right text-[11px] font-semibold" style={{ color: seg.color }}>
                            {gp.total} évaluation(s)
                          </td>
                        </tr>,
                        ...gp.niveaux.map(gn => [
                          <tr key={`promo-${g.promo}-pole-${gp.pole}-niv-${gn.niv || 'autres'}`} className="bg-slate-50 border-b border-slate-200">
                            <td colSpan={7} className="px-6 py-1 text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                              {gn.niv ? NIVEAU_LABEL[gn.niv] : 'Autres niveaux'} <span className="font-normal normal-case">— {gn.items.length} formation(s) évaluée(s)</span>
                            </td>
                          </tr>,
                          ...parSemestre(gn.items).flatMap(gs => [
                            <LigneSemestre key={`promo-${g.promo}-pole-${gp.pole}-niv-${gn.niv || 'autres'}-sem-${gs.sem}`} label={gs.label} colSpan={7}
                              detail={`${gs.items.length} évaluation(s) · ${gs.items.filter(e => e.etat_eval === 'EVAL_TERMINEES' || e.delib_etat === 'TERMINEE').length} terminée(s)`} />,
                            ...gs.items.map(e => {
                            const [lbl, cls] = statutSuivi(e);
                            const pc = POLES_SEG[e.pole_code]?.color || '#64748b';
                            return (
                              <tr key={e.id} className="border-b border-slate-50 hover:bg-slate-50/60">
                                <td className="px-4 py-2 text-slate-600 whitespace-nowrap">{fmtSemestre(e)}</td>
                                <td className="px-4 py-2 whitespace-nowrap tabular-nums font-medium text-slate-800">{e.date_programmation || '—'}</td>
                                <td className="px-4 py-2">
                                  <span className="inline-block w-2 h-2 rounded-full mr-1.5" style={{ background: pc }} />
                                  <span className="font-medium text-slate-800" title={e.formation_nom || ''}>{nomProgramme(e)}</span>
                                  {e.type_evaluation === 'DEVOIR' && <span className="badge bg-cyan-100 text-cyan-700 text-[10px] ml-1.5">Devoir</span>}
                                  {e.activite_id && <span title="Issue du planning annuel"> 🔗</span>}
                                </td>
                                <td className="px-4 py-2 text-slate-600">{SESSION_LABEL[e.session_num]}</td>
                                <td className="px-4 py-2">
                                  <span className={`badge ${cls} text-[11px]`}>{lbl}</span>
                                  {e.delib_etat === 'TERMINEE' && <Gavel size={12} className="inline ml-1.5 text-green-600" />}
                                </td>
                                <td className="px-4 py-2 text-slate-600 whitespace-nowrap tabular-nums">{e.date_fin_prevue || '—'}</td>
                                <td className="px-4 py-2 text-right text-slate-700 font-medium whitespace-nowrap tabular-nums"
                                  title={e.date_demarrage ? `${e.date_demarrage} → ${e.date_fin_prevue || '?'}` : ''}>{fmtDuree(e)}</td>
                              </tr>
                            );
                          })]),
                        ]),
                      ];
                    }),
                  ])}
                  {evalsProg.length === 0 && (
                    <tr><td colSpan={7} className="px-4 py-10 text-center text-slate-400">Aucune évaluation pour ces filtres</td></tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

        </>
      ) : (
        /* ================== ONGLET DFIP · volet TUTORAT : SUIVI DU TUTORAT ================== */
        <>
          <div className="card !p-0 overflow-clip">
            <div className="px-5 py-4 text-white" style={{ background: 'linear-gradient(135deg, #1e3a5f, #0d9488)' }}>
              <p className="text-[11px] font-bold uppercase tracking-wider text-white/70">Suivi du tutorat</p>
              <h2 className="font-bold text-lg leading-tight">Direction de la Formation et de l'Ingénierie pédagogique (DFIP)</h2>
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 mt-3">
                {[['Effectif', tutosDfip.length], ['Validées', nbTutValidees], ['À valider', nbTutSoumises], ['En cours', nbTutEnCours], ['Terminés', nbTutTermines]].map(([l, v]) => (
                  <div key={l} className="bg-white/12 border border-white/20 rounded-xl px-3 py-2 text-center">
                    <p className="text-xl font-bold tabular-nums">{v}</p>
                    <p className="text-[11px] text-white/75 uppercase tracking-wide">{l}</p>
                  </div>
                ))}
              </div>
            </div>

            <div className="defil-tableau nav-scroll">
              <table className="w-full text-sm min-w-[820px]">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200">
                    <th className="text-left px-4 py-2.5 table-header">Semestre</th>
                    <th className="text-left px-4 py-2.5 table-header">Date de début</th>
                    <th className="text-left px-4 py-2.5 table-header">Date de fin</th>
                    <th className="text-left px-4 py-2.5 table-header">Programme</th>
                    <th className="text-left px-4 py-2.5 table-header">État</th>
                    <th className="text-left px-4 py-2.5 table-header w-44">Progression</th>
                  </tr>
                </thead>
                <tbody>
                  {/* Hiérarchie : PROMOTION → PÔLE → NIVEAU → fiches de tutorat */}
                  {groupesDfipTut.map(g => [
                    <tr key={`tpromo-${g.promo}`} style={{ background: '#1e3a5f' }}>
                      <td colSpan={4} className="px-4 py-2 font-bold text-white text-sm tracking-wide">
                        🎓 PROMOTION {g.promo}
                      </td>
                      <td colSpan={2} className="px-4 py-2 text-right text-[11px] font-semibold text-blue-100">
                        {g.total} fiche(s) · {g.enCours} en cours · {g.termines} terminé(s)
                      </td>
                    </tr>,
                    ...g.poles.map(gp => {
                      const seg = POLES_SEG[gp.pole] || { color: '#64748b', light: '#f1f5f9' };
                      return [
                        <tr key={`tpromo-${g.promo}-pole-${gp.pole}`} style={{ background: seg.light }}>
                          <td colSpan={4} className="px-4 py-1.5 font-bold text-[13px]" style={{ color: seg.color }}>
                            <span className="inline-block w-2 h-2 rounded-full mr-2" style={{ background: seg.color }} />
                            Pôle {gp.pole}
                          </td>
                          <td colSpan={2} className="px-4 py-1.5 text-right text-[11px] font-semibold" style={{ color: seg.color }}>
                            {gp.total} fiche(s)
                          </td>
                        </tr>,
                        ...gp.niveaux.map(gn => [
                          <tr key={`tpromo-${g.promo}-pole-${gp.pole}-niv-${gn.niv || 'autres'}`} className="bg-slate-50 border-b border-slate-200">
                            <td colSpan={6} className="px-6 py-1 text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                              {gn.niv ? NIVEAU_LABEL[gn.niv] : 'Autres niveaux'} <span className="font-normal normal-case">— {gn.items.length} programme(s) suivi(s)</span>
                            </td>
                          </tr>,
                          ...parSemestre(gn.items).flatMap(gs => [
                            <LigneSemestre key={`tpromo-${g.promo}-pole-${gp.pole}-niv-${gn.niv || 'autres'}-sem-${gs.sem}`} label={gs.label} colSpan={6}
                              pct={gs.items.reduce((s, t) => s + progTut(t), 0) / gs.items.length}
                              detail={`${gs.items.length} programme(s) · ${gs.items.filter(t => etatTutoratAuto(t) === 'EN_COURS').length} en cours · ${gs.items.filter(t => etatTutoratAuto(t) === 'TERMINE').length} terminé(s)`} />,
                            ...gs.items.map(t => {
                            const [lbl, cls] = ETAT_TUT[etatTutoratAuto(t)] || ETAT_TUT.PAS_DEMARRE;
                            const pc = POLES_SEG[t.pole_code]?.color || '#64748b';
                            return (
                              <tr key={t.id} className="border-b border-slate-50 hover:bg-slate-50/60">
                                <td className="px-4 py-2 text-slate-600 whitespace-nowrap">{fmtSemestre(t)}</td>
                                <td className="px-4 py-2 text-slate-600 whitespace-nowrap tabular-nums">{t.date_debut || t.date_demarree_le || '—'}</td>
                                <td className="px-4 py-2 text-slate-600 whitespace-nowrap tabular-nums">{t.date_fin || t.date_terminee_le || '—'}</td>
                                <td className="px-4 py-2">
                                  <span className="inline-block w-2 h-2 rounded-full mr-1.5" style={{ background: pc }} />
                                  <span className="font-medium text-slate-800" title={t.formation_nom || ''}>{nomProgramme(t)}</span>
                                  {t.statut_fiche === 'SOUMISE' && <span className="badge bg-amber-100 text-amber-800 text-[10px] ml-1.5">⏳ À valider</span>}
                                  {t.activite_id && <span title="Issue du planning annuel"> 🔗</span>}
                                </td>
                                <td className="px-4 py-2"><span className={`badge ${cls} text-[11px]`}>{lbl}</span></td>
                                <td className="px-4 py-2"><Barre pct={progTut(t)} /></td>
                              </tr>
                            );
                          })]),
                        ]),
                      ];
                    }),
                  ])}
                  {tutosDfip.length === 0 && (
                    <tr><td colSpan={6} className="px-4 py-10 text-center text-slate-400">Aucune fiche de tutorat pour ces filtres</td></tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Encart : programmes en cours avec leurs taux d'exécution */}
          {enCours.length > 0 && (
            <div className="card">
              <h3 className="text-sm font-bold text-slate-700 uppercase tracking-wide mb-3">
                Semestres des programmes en cours — taux d'exécution
              </h3>
              <div className="space-y-2">
                {enCours.map(t => (
                  <div key={t.id} className="flex items-center gap-3">
                    <span className="text-xs text-slate-500 w-32 shrink-0 whitespace-nowrap">{fmtSemestre(t)}</span>
                    <span className="text-sm font-medium text-slate-800 w-44 truncate shrink-0" title={t.formation_nom}>
                      {nomProgramme(t)}
                    </span>
                    <Barre pct={progTut(t)} />
                    <span className="text-[11px] text-slate-400 shrink-0">{t.pole_code}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
