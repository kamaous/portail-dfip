# Relier un Moodle au portail Suivi pédagogique

À faire **une fois par plateforme**, par l'administrateur du Moodle.

1. Installer d'abord **Suivi des formations** (`block_ls_training` 1.4.0 ou plus récent), Moodle 4.3.3 minimum.
2. *Administration du site → Plugins → Installer des plugins* : déposer `local_dfipsuivi-1.0.0.zip`, puis valider.

Le plugin compagnon ne modifie rien dans Moodle : il donne au portail une lecture du rapport,
limitée aux cours de la personne qui crée le code. Aucune adresse e-mail n'est transmise.

Ensuite, chaque responsable de formation :

1. dans Moodle : *Préférences → Liaison avec le portail Suivi pédagogique → Créer mon code de liaison* ;
2. dans le portail : *Suivi Moodle → Lier une plateforme*, puis coller le code.

Son compte Moodle doit être enseignant dans les cours à suivre (ou gestionnaire).
Pour couper l'accès : « Supprimer mon code » dans Moodle.
