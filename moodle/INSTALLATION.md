# Relier un Moodle au portail Suivi pédagogique

Un seul plugin : **Suivi des formations** (`block_ls_training` 1.5.0 ou plus récent), Moodle 4.3.3 minimum.
À faire **une fois par plateforme**, par l'administrateur du Moodle, après sauvegarde de la base.

## Nouvelle plateforme

*Administration du site → Plugins → Installer des plugins* : déposer `block_ls_training-1.5.0.zip`, puis valider.

## Plateforme qui a déjà les deux anciens plugins

Ne désinstallez **pas** « Suivi des formations » : le nouveau ZIP le met à jour.

1. Vérifier que le portail est en v3.26 ou plus récent.
2. Déposer `block_ls_training-1.5.0.zip` comme ci-dessus et confirmer la mise à jour.
3. Dans le portail, vérifier que *Suivi Moodle* affiche toujours le rapport.
4. *Plugins → Vue d'ensemble des plugins* : désinstaller **Liaison avec le portail Suivi pédagogique** (`local_dfipsuivi`).

Réglages, présences importées et codes de liaison sont conservés.

## Chaque responsable de formation

1. dans Moodle : *Préférences → Liaison avec le portail Suivi pédagogique → Créer mon code de liaison* ;
2. dans le portail : *Suivi Moodle → Lier une plateforme*, puis coller le code.

Son compte Moodle doit être enseignant dans les cours à suivre (ou gestionnaire).
Pour couper l'accès : « Supprimer mon code » dans Moodle.
