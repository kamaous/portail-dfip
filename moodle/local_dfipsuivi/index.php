<?php
// This file is part of Moodle - https://moodle.org/
// Distribué sous licence GNU GPL v3 ou ultérieure.

// Page où l'utilisateur crée, lit ou supprime son code de liaison.
require_once(__DIR__ . '/../../config.php');

use block_ls_training\local\access;

require_login(null, false);
if (isguestuser()) {
    throw new moodle_exception('noguest');
}
$url = new moodle_url('/local/dfipsuivi/index.php');
$PAGE->set_context(context_system::instance());
$PAGE->set_url($url);
$PAGE->set_title(get_string('pluginname', 'local_dfipsuivi'));
$PAGE->set_heading(get_string('pluginname', 'local_dfipsuivi'));

$allowed = access::courses();
$action = optional_param('action', '', PARAM_ALPHA);
if ($action && data_submitted() && confirm_sesskey()) {
    delete_user_key('local_dfipsuivi', $USER->id);
    if ($action === 'create' && $allowed) {
        create_user_key('local_dfipsuivi', $USER->id);
    }
    redirect($url);
}
$key = $DB->get_field('user_private_key', 'value',
    ['script' => 'local_dfipsuivi', 'userid' => $USER->id], IGNORE_MULTIPLE);

echo $OUTPUT->header();
if (!$allowed) {
    echo $OUTPUT->notification(get_string('nocourses', 'block_ls_training'), 'info');
} else {
    echo html_writer::tag('p', get_string('help', 'local_dfipsuivi'));
}
if ($key) {
    foreach (['url' => $CFG->wwwroot, 'code' => $key] as $name => $value) {
        echo html_writer::label(get_string($name, 'local_dfipsuivi'), 'dfip-' . $name);
        echo html_writer::empty_tag('input', ['id' => 'dfip-' . $name, 'type' => 'text', 'readonly' => 'readonly',
            'value' => $value, 'class' => 'form-control mb-3', 'onclick' => 'this.select()']);
    }
}
if ($key || $allowed) {
    echo $OUTPUT->single_button(
        new moodle_url($url, ['action' => $key ? 'revoke' : 'create']),
        get_string($key ? 'revoke' : 'create', 'local_dfipsuivi'),
        'post'
    );
}
echo $OUTPUT->footer();
