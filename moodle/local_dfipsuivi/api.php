<?php
// This file is part of Moodle - https://moodle.org/
// Distribué sous licence GNU GPL v3 ou ultérieure.

// Rapport « Suivi des formations » au format JSON, pour le portail. Lecture seule, authentifiée
// par le code de liaison de l'utilisateur (clé privée Moodle limitée à ce script).
define('NO_MOODLE_COOKIES', true);
define('AJAX_SCRIPT', true);
require_once(__DIR__ . '/../../config.php');

if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST' || !isset($_POST['key']) || isset($_GET['key'])) {
    http_response_code(405);
    die();
}
$PAGE->set_context(context_system::instance());
$PAGE->set_url(new moodle_url('/local/dfipsuivi/api.php'));
header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');
require_user_key_login('local_dfipsuivi', null, required_param('key', PARAM_ALPHANUM));
core_php_time_limit::raise(120);
raise_memory_limit(MEMORY_EXTRA);

$zone = core_date::get_user_timezone_object();
$today = new DateTimeImmutable('now', $zone);
echo json_encode(\local_dfipsuivi\rapport::donnees(
    optional_param('courseid', 0, PARAM_INT),
    optional_param('categoryid', 0, PARAM_INT),
    optional_param('from', $today->modify('-29 days')->format('Y-m-d'), PARAM_RAW_TRIMMED),
    optional_param('to', $today->format('Y-m-d'), PARAM_RAW_TRIMMED)
), JSON_UNESCAPED_UNICODE | JSON_INVALID_UTF8_SUBSTITUTE);
