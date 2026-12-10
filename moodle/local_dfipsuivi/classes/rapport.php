<?php
// This file is part of Moodle - https://moodle.org/
// Distribué sous licence GNU GPL v3 ou ultérieure.

namespace local_dfipsuivi;

use block_ls_training\local\{access, animators, hierarchy, report};

/**
 * Met en forme les données calculées par block_ls_training (mêmes règles, mêmes droits).
 * Aucune adresse électronique n'est transmise.
 */
final class rapport {
    /**
     * Texte brut d'un nom Moodle (filtres multilingues appliqués).
     */
    private static function texte(string $nom): string {
        return trim(html_to_text(format_string($nom), 0, false));
    }

    /**
     * Données du rapport pour l'utilisateur courant.
     */
    public static function donnees(int $courseid, int $categoryid, string $from, string $to): array {
        global $SITE, $USER;
        $allowed = access::courses();
        $sortie = [
            'site' => ['nom' => self::texte($SITE->fullname), 'compte' => fullname($USER)],
            'periode' => ['from' => $from, 'to' => $to],
            'filtres' => ['cours' => [], 'categories' => []],
        ];
        foreach ($allowed as $course) {
            $sortie['filtres']['cours'][] = ['id' => (int)$course->id, 'nom' => self::texte($course->fullname)];
        }
        if (!$allowed) {
            return $sortie + ['vide' => true];
        }
        if ($courseid && !isset($allowed[$courseid])) {
            $courseid = 0;
        }
        [$since, $until] = report::period($from, $to);
        $data = report::build($courseid, $categoryid, $since, $until);
        foreach ($data['visiblecategories'] as $category) {
            $sortie['filtres']['categories'][] = ['id' => (int)$category->id, 'nom' => self::texte($category->name),
                'niveau' => (int)$category->depth];
        }
        $cours = [];
        foreach ($data['courses'] as $course) {
            $cours[(int)$course->id] = self::texte($course->fullname);
        }
        $users = [];
        foreach ($data['users'] as $user) {
            $users[(int)$user->id] = [$user->firstname, $user->lastname];
        }
        $sessions = [];
        foreach ($data['sessions'] as $s) {
            $acteurs = [];
            foreach ($s['actors'] as $id => $a) {
                $acteurs[] = [$id, $a['kind'], $a['start'], $a['end'], (int)$a['seconds'], (bool)$a['present']];
            }
            $sessions[] = ['cle' => $s['key'], 'cours' => (int)$s['courseid'], 'outil' => $s['provider'],
                'nom' => (string)$s['name'], 'debut' => $s['start'], 'fin' => $s['end'], 'duree' => $s['duration'],
                'comptee' => (bool)$s['qualified'], 'acteurs' => $acteurs];
        }
        $animateurs = [];
        foreach (animators::summarize($data) as $a) {
            $animateurs[] = ['id' => $a['userid'], 'cours' => $a['courses'], 'seances' => $a['sessions'],
                'derniere' => $a['last'], 'jours' => $a['days'], 'actif' => $a['active']];
        }
        $quiz = [];
        foreach ($data['quizzes'] as $q) {
            $quiz[] = ['id' => $q['actor_external_id'], 'cours' => (int)$q['course_external_id'],
                'nom' => (string)$q['activity_name'], 'tentative' => $q['attempt_number'], 'etat' => (string)$q['state'],
                'debut' => strtotime((string)$q['started_at']) ?: null,
                'fin' => $q['ended_at'] ? strtotime($q['ended_at']) : null, 'duree' => $q['duration_seconds']];
        }
        return $sortie + [
            'resume' => $data['summary'],
            'seuil_inactivite' => animators::inactivity_days(),
            'cours' => (object)$cours,
            'utilisateurs' => (object)$users,
            'progression' => self::progression($data, $since, $until),
            'sequences' => array_map(fn($s) => ['cours' => (int)$s['courseid'], 'nom' => self::texte((string)$s['name']),
                'attendus' => $s['expected'], 'acheves' => $s['completed']], array_values($data['sections'])),
            'animateurs' => $animateurs,
            'etudiants' => array_map(fn($s) => ['id' => $s['userid'], 'cours' => $s['courseid'], 'seances' => $s['expected'],
                'present' => $s['present'], 'absent' => $s['absent'], 'progression' => $s['progress']],
                array_values($data['students'])),
            'sessions' => $sessions,
            'quiz' => $quiz,
        ];
    }

    /**
     * Rubriques, cartes et régularité hebdomadaire : même présentation que la vue du plugin.
     */
    private static function progression(array $data, int $since, int $until): array {
        if (!$data['courses']) {
            return [];
        }
        $levels = hierarchy::levels();
        $rubric = hierarchy::rubric_level($levels);
        $groupes = [];
        foreach (hierarchy::group($data['courses'], $data['categories'], $levels, $rubric) as $group) {
            $ids = [];
            $commence = false;
            $anime = false;
            $cartes = [];
            foreach ($group['cards'] as $card) {
                $lignes = [];
                foreach ($card['courses'] as $course) {
                    $ids[] = (int)$course->id;
                    $commence = $commence || !$course->startdate || $course->startdate <= time();
                    $virtuel = !empty($data['virtual'][$course->id]);
                    $anime = $anime || $virtuel;
                    $comptees = array_filter($data['sessions'],
                        fn($s) => $s['courseid'] === (int)$course->id && $s['qualified']);
                    $lignes[] = ['nom' => self::texte($course->fullname), 'progression' => $data['progress'][$course->id],
                        'virtuel' => $virtuel, 'seances' => count($comptees),
                        'secondes' => array_sum(array_map(fn($s) => (int)($s['duration'] ?? 0), $comptees))];
                }
                $cartes[] = ['titre' => $card['category'] ? self::texte($card['category']->name) : '',
                    'libelles' => array_values(array_map(fn($c) => self::texte($c->name), $card['labels'])),
                    'cours' => $lignes];
            }
            $seances = array_filter($data['sessions'],
                fn($s) => $s['qualified'] && in_array($s['courseid'], $ids, true));
            $groupes[] = ['rubrique' => (bool)$rubric,
                'nom' => $group['category'] ? self::texte($group['category']->name) : '',
                'contexte' => array_values(array_map(fn($c) => self::texte($c->name), $group['context'] ?: [])),
                'etat' => !$anime ? 'autoformation' : (!$seances ? ($commence ? 'demarrage' : 'a_venir') : null),
                'cartes' => $cartes, 'semaines' => self::semaines($seances, $since, $until)];
        }
        return $groupes;
    }

    /**
     * Nombre de séances comptabilisées par semaine ISO.
     */
    private static function semaines(array $seances, int $since, int $until): array {
        $zone = \core_date::get_user_timezone_object();
        $semaines = [];
        $cursor = (new \DateTimeImmutable('@' . $since))->setTimezone($zone)->modify('monday this week')->setTime(0, 0);
        $end = (new \DateTimeImmutable('@' . $until))->setTimezone($zone);
        for (; $cursor <= $end; $cursor = $cursor->modify('+1 week')) {
            $semaines[$cursor->format('o-W')] = 0;
        }
        foreach ($seances as $s) {
            $cle = $s['start'] === null ? null
                : (new \DateTimeImmutable('@' . $s['start']))->setTimezone($zone)->format('o-W');
            if ($cle !== null && isset($semaines[$cle])) {
                $semaines[$cle]++;
            }
        }
        return array_map(fn($cle, $n) => ['s' => 'S' . (int)substr($cle, 5), 'n' => $n], array_keys($semaines), $semaines);
    }
}
