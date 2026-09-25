<?php
/**
 * WordPress core + form builders + LMS + donations bridge.
 *
 * Fires EVENTS with variables — it never composes messages. The template,
 * the sending device and the delay for every event are designed in this
 * plugin's own Events tab (wp-admin → WhatsAPI → Events) and stored on the
 * WhatsAPI server; firing is gated by the server-side rules through
 * WhatsAPI_Client::event_enabled (single switch, transient-cached).
 *
 * Covered: WordPress core, Contact Form 7, WPForms, Gravity Forms,
 * Fluent Forms, Ninja Forms, Elementor Forms, Formidable Forms,
 * LearnDash and GiveWP.
 *
 * @package whatsapi-connect
 */

defined('ABSPATH') || exit;

class WhatsAPI_Core_Bridge {

        /** @var WhatsAPI_Connect */
        private $plugin;

        public function __construct(WhatsAPI_Connect $plugin) {
                $this->plugin = $plugin;

                /* WordPress core */
                add_action('user_register', array($this, 'new_user'), 20);
                add_action('wp_login', array($this, 'user_login'), 10, 2);
                add_action('comment_post', array($this, 'new_comment'), 10, 3);
                add_action('after_password_reset', array($this, 'password_reset'), 10, 2);

                /* Form builders */
                add_action('wpcf7_before_send_mail', array($this, 'wpcf7_submission'));
                add_action('wpforms_process_complete', array($this, 'wpforms_submission'), 10, 4);
                add_action('gform_after_submission', array($this, 'gform_submission'), 10, 2);
                add_action('fluentform/entry_created', array($this, 'fluentform_submission'), 10, 3);
                add_action('ninja_forms_after_submission', array($this, 'ninjaforms_submission'));
                add_action('elementor_pro/forms/new_record', array($this, 'elementor_submission'));
                add_action('frm_after_create_entry', array($this, 'formidable_submission'), 10, 2);

                /* LearnDash */
                add_action('learndash_user_course_enrolled', array($this, 'ld_course_enrolled'), 10, 2);
                add_action('learndash_lesson_completed', array($this, 'ld_lesson_completed'), 10, 1);
                add_action('learndash_quiz_passed', array($this, 'ld_quiz_passed'), 10, 2);
                add_action('learndash_course_completed', array($this, 'ld_course_completed'), 10, 1);

                /* GiveWP */
                add_action('give_insert_payment', array($this, 'give_donation'), 10, 1);
                add_action('give_update_payment_status', array($this, 'give_donation_status'), 10, 3);
        }

        private function enabled($event_key) {
                return $this->plugin->client->event_enabled($event_key);
        }

        private function phone_for_user($user_id) {
                $phone = get_user_meta($user_id, 'billing_phone', true) ?: get_user_meta($user_id, 'phone_number', true);
                return $phone ? $this->plugin->client->normalize_phone($phone) : '';
        }

        /**
         * Fire an event: variables only — the template lives in the Events tab
         * and its rule on the WhatsAPI server decides whether anything sends.
         * The enabled() gate is the server-rules cache (fails open: when the
         * server can't be reached we still fire and let it decide).
         */
        private function fire($event_key, array $payload) {
                if (!$this->plugin->client->is_configured()) {
                        return;
                }
                if (!$this->enabled($event_key)) {
                        return;
                }
                if (empty($payload['to'])) {
                        return; // WhatsApp needs a number — silently skip otherwise.
                }
                $this->plugin->client->ingest($event_key, $payload);
        }

        /* ── WordPress core ─────────────────────────────────────────────── */

        public function new_user($user_id) {
                if (!$user_id) {
                        return;
                }
                $user = get_userdata($user_id);
                if (!$user) {
                        return;
                }
                $this->fire('wordpress.user.created', array(
                        'to'   => $this->phone_for_user($user_id),
                        'name' => $user->display_name,
                        'vars' => array(
                                'name'     => $user->display_name,
                                'username' => $user->user_login,
                                'site'     => get_bloginfo('name'),
                        ),
                ));
        }

        public function user_login($user_login, $user) {
                if (!$user instanceof WP_User) {
                        return;
                }
                $this->fire('wordpress.user.login', array(
                        'to'   => $this->phone_for_user($user->ID),
                        'name' => $user->display_name,
                        'vars' => array(
                                'name'     => $user->display_name,
                                'username' => $user->user_login,
                                'site'     => get_bloginfo('name'),
                        ),
                ));
        }

        public function new_comment($comment_id, $comment_approved, $comment) {
                if (1 !== (int) $comment_approved) {
                        return;
                }
                $post = get_post($comment->comment_post_ID ?? 0);
                if (!$post) {
                        return;
                }
                $this->fire('wordpress.comment.created', array(
                        'to'   => $this->phone_for_user((int) $post->post_author),
                        'name' => get_userdata($post->post_author)->display_name ?? '',
                        'vars' => array(
                                'author' => $comment->comment_author ?? __('Someone', 'whatsapi-connect'),
                                'post'   => get_the_title($post),
                                'site'   => get_bloginfo('name'),
                        ),
                ));
        }

        public function password_reset($user, $new_pass) {
                if (!$user instanceof WP_User) {
                        return;
                }
                $this->fire('wordpress.password_reset', array(
                        'to'   => $this->phone_for_user($user->ID),
                        'name' => $user->display_name,
                        'vars' => array(
                                'name' => $user->display_name,
                                'site' => get_bloginfo('name'),
                        ),
                ));
        }

        /* ── Form builders (same variable contract) ─────────────────────── */

        public function wpcf7_submission($contact_form, &$abort = null) {
                $submission = WPCF7_Submission::get_instance();
                if (!$submission) {
                        return;
                }
                $data = $submission->get_posted_data();
                $this->push_form_submission('contact-form-7', $data, $contact_form->title());
        }

        public function wpforms_submission($fields, $entry, $form_data, $entry_id) {
                $data = array();
                foreach ($fields as $field) {
                        $data[sanitize_key($field['name'] ?? $field['id'] ?? 'field')] = $field['value'] ?? '';
                }
                $this->push_form_submission('wpforms', $data, $form_data['settings']['form_title'] ?? 'WPForms');
        }

        public function gform_submission($entry, $form) {
                $data = array();
                foreach ($form['fields'] as $field) {
                        $value = rgar($entry, (string) $field->id);
                        if ('' !== (string) $value) {
                                $data['field_' . $field->id] = $value;
                        }
                }
                $this->push_form_submission('gravity-forms', $data, $form['title'] ?? 'Gravity Forms');
        }

        public function fluentform_submission($entry_id, $form_data, $form) {
                $data = is_array($form_data) ? $form_data : array();
                $this->push_form_submission('fluent-forms', $data, $form->title ?? 'Fluent Forms');
        }

        public function ninjaforms_submission($form_data) {
                $fields = $form_data['fields'] ?? array();
                $data = array();
                foreach ($fields as $id => $field) {
                        if (isset($field['value'])) {
                                $data['field_' . $id] = $field['value'];
                        }
                }
                $this->push_form_submission('ninja-forms', $data, $form_data['settings']['title'] ?? 'Ninja Forms');
        }

        public function elementor_submission($record, $handler = null) {
                $form_name = $record->get_form_settings('form_name');
                $fields = array();
                foreach ($record->get('fields') as $id => $field) {
                        $fields[$id] = $field['value'];
                }
                $this->push_form_submission('elementor-forms', $fields, $form_name ?: 'Elementor form');
        }

        public function formidable_submission($entry_id, $form_id) {
                $data = array();
                if (class_exists('FrmEntry')) {
                        $entry = FrmEntry::getOne($entry_id, true);
                        if ($entry && isset($entry->metas)) {
                                foreach ($entry->metas as $field_id => $value) {
                                        $data['field_' . $field_id] = $value;
                                }
                        }
                }
                $form_title = 'Formidable form';
                if (function_exists('FrmForm::getOne') && $form_id) {
                        $form = FrmForm::getOne($form_id);
                        $form_title = $form->name ?? $form_title;
                }
                $this->push_form_submission('formidable-forms', $data, $form_title);
        }

        /**
         * Shared form-submission pipeline: sniff phone/name/email out of any
         * form's field soup and fire <plugin>.form.submitted with variables.
         */
        private function push_form_submission($source, array $data, $form_title) {
                $phone = '';
                $name  = '';
                $email = '';
                foreach ($data as $key => $value) {
                        $k = is_string($key) ? strtolower($key) : '';
                        $v = is_array($value) ? implode(' ', $value) : (string) $value;
                        if ('' === $phone && (false !== strpos($k, 'phone') || false !== strpos($k, 'tel') || preg_match('/^\+?\d[\d\s-]{7,}$/', $v))) {
                                $phone = $v;
                        }
                        if ('' === $email && false !== strpos($k, 'email') && is_email($v)) {
                                $email = $v;
                        }
                        if ('' === $name && (false !== strpos($k, 'name') && '' !== trim($v))) {
                                $name = $v;
                        }
                }
                if ('' === $phone) {
                        return;
                }
                $this->fire($source . '.form.submitted', array(
                        'to'    => $this->plugin->client->normalize_phone($phone),
                        'name'  => $name ?: ($email ?: 'Form submission'),
                        'vars'  => array(
                                'name'  => $name,
                                'form'  => $form_title,
                                'email' => $email,
                                'phone' => $phone,
                        ),
                        'meta'  => array('source' => $source, 'form' => $form_title, 'email' => $email),
                ));
        }

        /* ── LearnDash ──────────────────────────────────────────────────── */

        public function ld_course_enrolled($user_id, $course_id) {
                $this->fire('learndash.course.enrolled', array(
                        'to'   => $this->phone_for_user($user_id),
                        'name' => get_userdata($user_id)->display_name ?? '',
                        'vars' => array(
                                'name'   => get_userdata($user_id)->display_name ?? '',
                                'course' => get_the_title($course_id),
                                'site'   => get_bloginfo('name'),
                        ),
                ));
        }

        public function ld_lesson_completed($data) {
                $user_id  = $data['user']->ID ?? 0;
                $lesson   = get_post($data['lesson_completed'] ?? 0);
                $course   = get_post($data['course_completed'] ?? 0);
                $this->fire('learndash.lesson.completed', array(
                        'to'   => $this->phone_for_user($user_id),
                        'name' => $data['user']->display_name ?? '',
                        'vars' => array(
                                'name'   => $data['user']->display_name ?? '',
                                'lesson' => $lesson->post_title ?? '',
                                'course' => $course->post_title ?? '',
                        ),
                ));
        }

        public function ld_quiz_passed($data, $user) {
                $quiz = get_post($data['quiz'] ?? 0);
                $score = isset($data['score']) ? round($data['score']) . '%' : '';
                $this->fire('learndash.quiz.passed', array(
                        'to'   => $this->phone_for_user($user->ID ?? 0),
                        'name' => $user->display_name ?? '',
                        'vars' => array(
                                'name'  => $user->display_name ?? '',
                                'quiz'  => $quiz->post_title ?? '',
                                'score' => $score,
                        ),
                ));
        }

        public function ld_course_completed($data) {
                $user_id = $data['user']->ID ?? 0;
                $course  = get_post($data['course_completed'] ?? 0);
                $this->fire('learndash.course.completed', array(
                        'to'   => $this->phone_for_user($user_id),
                        'name' => $data['user']->display_name ?? '',
                        'vars' => array(
                                'name'        => $data['user']->display_name ?? '',
                                'course'      => $course->post_title ?? '',
                                'certificate' => '',
                        ),
                ));
        }

        /* ── GiveWP ─────────────────────────────────────────────────────── */

        public function give_donation($payment_id) {
                $this->give_donation_status($payment_id, 'publish', 'pending');
        }

        public function give_donation_status($payment_id, $new_status, $old_status) {
                if ('publish' !== (string) $new_status || !function_exists('give_get_payment_meta')) {
                        return;
                }
                $meta = give_get_payment_meta($payment_id);
                $user_id = (int) give_get_payment_user_id($payment_id);
                $first = trim(give_get_payment_first_name($payment_id) . ' ' . give_get_payment_last_name($payment_id));
                $phone = $this->phone_for_user($user_id);
                if ('' === $phone) {
                        $phone_raw = isset($meta['_give_donor_billing_phone']) ? $meta['_give_donor_billing_phone'] : '';
                        $phone = $phone_raw ? $this->plugin->client->normalize_phone($phone_raw) : '';
                }
                $this->fire('givewp.donation.received', array(
                        'to'   => $phone,
                        'name' => $first,
                        'vars' => array(
                                'name'   => $first,
                                'amount' => give_currency_filter(give_format_amount(give_get_payment_total($payment_id))),
                                'cause'  => get_the_title(give_get_payment_form_id($payment_id)),
                                'site'   => get_bloginfo('name'),
                        ),
                        'meta' => array('donation_id' => $payment_id),
                ));
        }
}
