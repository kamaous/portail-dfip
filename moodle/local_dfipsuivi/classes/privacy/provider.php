<?php
// This file is part of Moodle - https://moodle.org/
// Distribué sous licence GNU GPL v3 ou ultérieure.

namespace local_dfipsuivi\privacy;

/**
 * Le plugin n'enregistre aucune donnée : la clé est gérée par Moodle (user_private_key).
 */
class provider implements \core_privacy\local\metadata\null_provider {
    public static function get_reason(): string {
        return 'privacy:metadata';
    }
}
