/* RBAC côté interface : le serveur envoie la liste des permissions du compte (user.permissions)
   et refuse de toute façon ce qui n'est pas permis — ici on masque simplement. */
export const peut = (user, ...perms) => perms.some(p => !!user?.permissions?.includes(p));

// Rôle standard modifié par l'administrateur : permissions ajoutées / retirées
export const ajoute = (user, ...perms) => perms.some(p => !!user?.ajouts?.includes(p));
export const retire = (user, ...perms) => perms.some(p => !!user?.retraits?.includes(p)) && !peut(user, ...perms);
// Permission accordée en plus des règles d'origine (profil à permissions, ou rôle modifié)
export const delegue = (user, perm) => peut(user, perm) && (!!user?.perso || ajoute(user, perm));
export const rolePole = (user) => ['RESPONSABLE_POLE', 'RESPONSABLE_PEDAGOGIQUE', 'RESPONSABLE_FORMATION', 'MEMBRE_POLE'].includes(user?.role);

// Compte limité à son pôle : profil à permissions propres, ou rôle de pôle à qui perm a été ajoutée
export const limitePole = (user, perm) => (!!user?.perso && user.perimetre === 'POLE') || (!!perm && rolePole(user) && ajoute(user, perm));

// Première page accessible d'un profil à permissions propres
const PAGES = [['tableau.voir', '/'], ['resume.voir', '/resume'], ['tutorat.voir', '/tutorat'], ['evaluations.voir', '/evaluations'],
  ['incidents.voir', '/incidents'], ['statistiques.voir', '/statistiques'], ['moodle.lier', '/moodle'], ['moodle.voir_tout', '/moodle'],
  ['referentiel.voir', '/referentiel'], ['utilisateurs.voir', '/utilisateurs']];
export const pageAccueil = (user) => (PAGES.find(([p]) => peut(user, p)) || [null, '/planning'])[1];
