<?php
// This file is part of Moodle - https://moodle.org/
// Distribué sous licence GNU GPL v3 ou ultérieure.

defined('MOODLE_INTERNAL') || die();
$plugin->component = 'local_dfipsuivi';
$plugin->version = 2026121000;
$plugin->requires = 2023100903; // Moodle 4.3.3, comme block_ls_training.
$plugin->maturity = MATURITY_STABLE;
$plugin->release = '1.0.0';
$plugin->dependencies = ['block_ls_training' => 2026112500];
