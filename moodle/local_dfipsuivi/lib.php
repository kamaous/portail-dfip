<?php
// This file is part of Moodle - https://moodle.org/
// Distribué sous licence GNU GPL v3 ou ultérieure.

/**
 * Lien vers le code de liaison dans les préférences de l'utilisateur.
 */
function local_dfipsuivi_extend_navigation_user_settings($navigation, $user, $usercontext, $course, $coursecontext) {
    global $USER;
    if ((int)$user->id === (int)$USER->id) {
        $navigation->add(get_string('pluginname', 'local_dfipsuivi'), new moodle_url('/local/dfipsuivi/index.php'));
    }
}
