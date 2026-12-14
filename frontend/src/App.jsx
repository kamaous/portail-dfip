import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { Toaster } from 'react-hot-toast';
import { AuthProvider, useAuth } from './context/AuthContext';
import Layout from './components/Layout';
import Login from './pages/Login';
import BlocageComptes from './pages/BlocageComptes';
import ServeurEnvoi from './pages/ServeurEnvoi';
import ChangePassword from './pages/ChangePassword';
import { MotDePasseOublie, ReinitialiserMotDePasse } from './pages/MotDePasseOublie';
import Dashboard from './pages/Dashboard';
import Taches from './pages/Taches';
import Incidents from './pages/Incidents';
import Tutorat from './pages/Tutorat';
import Evaluations from './pages/Evaluations';
import Reunions from './pages/Reunions';
import Resume from './pages/Resume';
import Prevision from './pages/Prevision';
import PlanningPublic from './pages/PlanningPublic';
import ResumePublic from './pages/ResumePublic';
import Rapport from './pages/Rapport';
import Statistiques from './pages/Statistiques';
import CalendrierExamens from './pages/CalendrierExamens';
import Referentiel from './pages/Referentiel';
import Moodle from './pages/Moodle';
import { peut, ajoute, retire, pageAccueil } from './lib/permissions';

// Rôles « visiteurs » : lecture seule du planning annuel uniquement
export const ROLES_VISITEURS = ['RECTEUR', 'VICE_RECTEUR', 'DIRECTEUR_DES', 'SCOLARITE', 'MEMBRE_POLE', 'ENSEIGNANT', 'ETUDIANT'];
const ROLES_METIER = ['DIRECTEUR', 'ADMIN_PORTAIL', 'CHEF_SERVICE', 'CHEF_DIV_TECHNOPEDAGOGIE', 'CHEF_DIV_EVALUATION', 'RESPONSABLE_POLE', 'RESPONSABLE_PEDAGOGIQUE', 'RESPONSABLE_FORMATION'];
import CalendrierAcademique from './pages/CalendrierAcademique';
import PlanningAnnuel from './pages/PlanningAnnuel';
import Utilisateurs from './pages/Utilisateurs';
import Poles from './pages/Poles';
import Connexions from './pages/Connexions';
import Roles from './pages/Roles';

// roles : rôles standards admis ; perm : permission(s) exigée(s) d'un profil à permissions propres
// (et de tous quand roles n'est pas précisé)
function ProtectedRoute({ children, roles, perm }) {
  const { user, loading } = useAuth();

  if (loading) return (
    <div className="min-h-screen flex items-center justify-center bg-slate-100">
      <div className="w-10 h-10 border-4 border-[#1e3a5f] border-t-transparent rounded-full animate-spin" />
    </div>
  );

  if (!user) return <Navigate to="/login" replace />;
  // Mot de passe à changer OBLIGATOIREMENT : seule la page de changement est accessible
  // (le serveur bloque de toute façon toutes les autres API)
  if (user.must_change_password && window.location.pathname !== '/changer-mot-de-passe') {
    return <Navigate to="/changer-mot-de-passe" replace />;
  }
  const perms = [].concat(perm || []);
  const permise = !perm || peut(user, ...perms);
  // Rôle standard : sa liste d'origine, corrigée des ajouts / retraits de l'administrateur
  const admis = user.perso || !roles ? permise
    : (roles.includes(user.role) && !retire(user, ...perms)) || ajoute(user, ...perms);
  if (!admis) return <Navigate to={user.perso ? pageAccueil(user) : '/'} replace />;
  return children;
}

function AppRoutes() {
  const { user } = useAuth();

  return (
    <Routes>
      <Route path="/login" element={user ? <Navigate to="/" replace /> : <Login />} />
      <Route path="/mot-de-passe-oublie" element={user ? <Navigate to="/" replace /> : <MotDePasseOublie />} />
      <Route path="/reinitialiser-mot-de-passe" element={<ReinitialiserMotDePasse />} />
      <Route path="/changer-mot-de-passe" element={
        <ProtectedRoute><ChangePassword /></ProtectedRoute>
      } />

      {/* Accès PUBLIC (sans compte) : planning annuel et résumé en lecture seule */}
      <Route path="/public" element={<PlanningPublic />} />
      <Route path="/resume-public" element={<ResumePublic />} />

      <Route path="/" element={
        <ProtectedRoute>
          {(user?.perso && !peut(user, 'tableau.voir')) || retire(user, 'tableau.voir')
            ? <Navigate to={pageAccueil(user)} replace />
            : ROLES_VISITEURS.includes(user?.role) && !ajoute(user, 'tableau.voir')
            ? <Navigate to="/planning" replace />
            : <Layout><Dashboard /></Layout>}
        </ProtectedRoute>
      } />
      {/* Rapport PDF imprimable (hors mise en page du portail) */}
      <Route path="/rapport" element={
        <ProtectedRoute perm="resume.voir" roles={ROLES_METIER}><Rapport /></ProtectedRoute>
      } />
      {/* Calendrier d'examens imprimable par cursus */}
      <Route path="/calendrier-examens" element={
        <ProtectedRoute perm="evaluations.voir" roles={ROLES_METIER}><CalendrierExamens /></ProtectedRoute>
      } />
      <Route path="/statistiques" element={
        <ProtectedRoute perm="statistiques.voir" roles={[...ROLES_METIER, 'CHARGE_SCOLARITE', 'DIRECTEUR_DEVES']}>
          <Layout><Statistiques /></Layout>
        </ProtectedRoute>
      } />
      {/* Référentiel : gestion DES + validation des suppressions par le Vice-Recteur */}
      <Route path="/referentiel" element={
        <ProtectedRoute perm="referentiel.voir" roles={[...ROLES_METIER, 'VICE_RECTEUR', 'DIRECTEUR_DEVES']}>
          <Layout><Referentiel /></Layout>
        </ProtectedRoute>
      } />
      <Route path="/resume" element={
        <ProtectedRoute perm="resume.voir" roles={ROLES_METIER}>
          <Layout><Resume /></Layout>
        </ProtectedRoute>
      } />
      <Route path="/prevision" element={
        <ProtectedRoute perm="prevision.voir" roles={ROLES_METIER}>
          <Layout><Prevision /></Layout>
        </ProtectedRoute>
      } />
      <Route path="/taches" element={
        <ProtectedRoute perm="taches.voir" roles={ROLES_METIER}>
          <Layout><Taches /></Layout>
        </ProtectedRoute>
      } />
      <Route path="/tutorat" element={
        <ProtectedRoute perm="tutorat.voir" roles={ROLES_METIER}>
          <Layout><Tutorat /></Layout>
        </ProtectedRoute>
      } />
      <Route path="/evaluations" element={
        <ProtectedRoute perm="evaluations.voir" roles={ROLES_METIER}>
          <Layout><Evaluations /></Layout>
        </ProtectedRoute>
      } />
      {/* Anciennes URLs : redirections */}
      <Route path="/examens" element={<Navigate to="/evaluations" replace />} />
      <Route path="/sessions" element={<Navigate to="/evaluations" replace />} />
      <Route path="/calendriers" element={<Navigate to="/" replace />} />
      <Route path="/incidents" element={
        <ProtectedRoute perm="incidents.voir" roles={ROLES_METIER}>
          <Layout><Incidents /></Layout>
        </ProtectedRoute>
      } />
      <Route path="/reunions" element={
        <ProtectedRoute perm="reunions.voir" roles={ROLES_METIER}>
          <Layout><Reunions /></Layout>
        </ProtectedRoute>
      } />
      <Route path="/calendrier-academique" element={
        <ProtectedRoute perm="calendrier.voir" roles={ROLES_METIER}>
          <Layout><CalendrierAcademique /></Layout>
        </ProtectedRoute>
      } />
      <Route path="/planning" element={
        <ProtectedRoute>
          <Layout><PlanningAnnuel /></Layout>
        </ProtectedRoute>
      } />
      <Route path="/utilisateurs" element={
        <ProtectedRoute perm="utilisateurs.voir" roles={['DIRECTEUR', 'CHEF_SERVICE', 'ADMIN_PORTAIL']}>
          <Layout><Utilisateurs /></Layout>
        </ProtectedRoute>
      } />
      <Route path="/roles" element={
        <ProtectedRoute roles={['ADMIN_PORTAIL']}>
          <Layout><Roles /></Layout>
        </ProtectedRoute>
      } />
      <Route path="/blocage-comptes" element={
        <ProtectedRoute roles={['ADMIN_PORTAIL']}>
          <Layout><BlocageComptes /></Layout>
        </ProtectedRoute>
      } />
      <Route path="/serveur-envoi" element={
        <ProtectedRoute roles={['ADMIN_PORTAIL']}>
          <Layout><ServeurEnvoi /></Layout>
        </ProtectedRoute>
      } />
      <Route path="/moodle" element={
        <ProtectedRoute perm={['moodle.lier', 'moodle.voir_tout']}>
          <Layout><Moodle /></Layout>
        </ProtectedRoute>
      } />
      <Route path="/poles" element={
        <ProtectedRoute>
          <Layout><Poles /></Layout>
        </ProtectedRoute>
      } />
      <Route path="/connexions" element={
        <ProtectedRoute perm="connexions.voir" roles={['DIRECTEUR', 'ADMIN_PORTAIL']}>
          <Layout><Connexions /></Layout>
        </ProtectedRoute>
      } />

      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <AppRoutes />
        <Toaster position="top-right" toastOptions={{
          className: 'text-sm',
          style: { borderRadius: '10px', fontFamily: 'Inter, system-ui, sans-serif' }
        }} />
      </AuthProvider>
    </BrowserRouter>
  );
}
