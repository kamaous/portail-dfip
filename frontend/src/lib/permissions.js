/* RBAC côté interface : le serveur envoie la liste des permissions du compte (user.permissions)
   et refuse de toute façon ce qui n'est pas permis — ici on masque simplement. */
export const peut = (user, ...perms) => perms.some(p => !!user?.permissions?.includes(p));

// Profil à permissions propres limité à un pôle
export const limitePole = (user) => !!user?.perso && user.perimetre === 'POLE';

// Première page accessible d'un profil à permissions propres
const PAGES = [['tableau.voir', '/'], ['resume.voir', '/resume'], ['tutorat.voir', '/tutorat'], ['evaluations.voir', '/evaluations'],
  ['incidents.voir', '/incidents'], ['statistiques.voir', '/statistiques'], ['moodle.lier', '/moodle'], ['moodle.voir_tout', '/moodle'],
  ['referentiel.voir', '/referentiel'], ['utilisateurs.voir', '/utilisateurs']];
export const pageAccueil = (user) => (PAGES.find(([p]) => peut(user, p)) || [null, '/planning'])[1];
