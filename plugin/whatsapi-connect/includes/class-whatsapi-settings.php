<?php
/**
 * Settings storage — apiUrl + apiKey + chat widget.
 *
 * Event templates are NOT stored here anymore: the plugin's Events tab
 * manages them on the WhatsAPI server (hub_event_rules) through the
 * key-authenticated /api/v1/events routes — one single switch per event.
 * The legacy per-event toggle map is kept only so old saved options and
 * older plugin versions keep working (migration in all()).
 *
 * @package whatsapi-connect
 */

defined('ABSPATH') || exit;

class WhatsAPI_Settings {

        const OPTION = 'whatsapi_settings';

        /**
         * Legacy default toggle map (pre-1.3 installs). Kept only for the
         * storage migration in all() — firing is decided by the server-side
         * rules now (WhatsAPI_Client::event_enabled).
         *
         * @return array<string,bool>
         */
        public static function default_events() {
                $events = array(
                        // WordPress core
                        'wordpress.user.created'       => true,
                        'wordpress.user.login'         => false,
                        'wordpress.comment.created'    => false,
                        'wordpress.password_reset'     => false,
                        'wordpress.form.submitted'     => true,
                        // WooCommerce
                        'woocommerce.order.created'    => true,
                        'woocommerce.order.processing' => true,
                        'woocommerce.order.completed'  => true,
                        'woocommerce.order.refunded'   => false,
                        'woocommerce.order.cancelled'  => false,
                        'woocommerce.order.on_hold'    => false,
                        'woocommerce.order.failed'     => false,
                        'woocommerce.abandoned_cart'   => true,
                        'woocommerce.customer.created' => true,
                        'woocommerce.review_request'   => true,
                        // Form builders
                        'contact-form-7.form.submitted'    => true,
                        'wpforms.form.submitted'           => true,
                        'gravity-forms.form.submitted'     => true,
                        'fluent-forms.form.submitted'      => true,
                        'ninja-forms.form.submitted'       => true,
                        'elementor-forms.form.submitted'   => true,
                        'formidable-forms.form.submitted'  => true,
                        // BuddyPress
                        'buddypress.member.joined'         => true,
                        'buddypress.group.message'         => false,
                        'buddypress.activity.mention'      => true,
                        'buddypress.friendship.requested'  => false,
                        // LearnDash
                        'learndash.course.enrolled'   => true,
                        'learndash.lesson.completed'  => true,
                        'learndash.quiz.passed'       => true,
                        'learndash.course.completed'  => true,
                        // GiveWP
                        'givewp.donation.received'    => true,
                );
                return $events;
        }

        /**
         * Grouping + labels for the admin Events screen. The catalog itself
         * (variables, default templates, rules) comes live from
         * GET /api/v1/events — the server is the single source of truth.
         *
         * @return array<string,string>
         */
        public static function event_groups() {
                return array(
                        'wordpress'        => 'WordPress core',
                        'woocommerce'      => 'WooCommerce',
                        'contact-form-7'   => 'Contact Form 7',
                        'wpforms'          => 'WPForms',
                        'gravity-forms'    => 'Gravity Forms',
                        'fluent-forms'     => 'Fluent Forms',
                        'ninja-forms'      => 'Ninja Forms',
                        'elementor-forms'  => 'Elementor Forms',
                        'formidable-forms' => 'Formidable Forms',
                        'buddypress'       => 'BuddyPress',
                        'learndash'        => 'LearnDash',
                        'givewp'           => 'GiveWP',
                );
        }

        public function all() {
                $saved = get_option(self::OPTION, array());
                $defaults = array(
                        'api_url'     => '',
                        'api_key'     => '',
                        'events'      => self::default_events(),
                        'chat_widget' => array('enabled' => false, 'number' => '', 'message' => ''),
                );
                $merged = array_merge($defaults, is_array($saved) ? $saved : array());
                /* migrate the legacy integration.event structure onto flat keys */
                if (isset($merged['events']) && !isset($merged['events']['woocommerce.order.created'])) {
                        $legacy = $merged['events'];
                        $merged['events'] = self::default_events();
                        if (is_array($legacy)) {
                                $map = array(
                                        'woocommerce' => array('order_created' => 'woocommerce.order.created', 'order_completed' => 'woocommerce.order.completed', 'order_refunded' => 'woocommerce.order.refunded', 'abandoned_cart' => 'woocommerce.abandoned_cart', 'customer_sync' => 'woocommerce.customer.created'),
                                        'buddypress'  => array('new_member' => 'buddypress.member.joined', 'group_message' => 'buddypress.group.message', 'activity_mention' => 'buddypress.activity.mention'),
                                        'wordpress'   => array('new_user' => 'wordpress.user.created', 'new_comment' => 'wordpress.comment.created', 'password_reset' => 'wordpress.password_reset', 'form_submission' => 'wordpress.form.submitted'),
                                );
                                foreach ($map as $integration => $keys) {
                                        foreach ($keys as $old => $new) {
                                                if (isset($legacy[$integration][$old])) {
                                                        $merged['events'][$new] = !empty($legacy[$integration][$old]);
                                                }
                                        }
                                }
                        }
                        update_option(self::OPTION, $merged, true);
                }
                return $merged;
        }

        public function update(array $patch) {
                $current = $this->all();
                foreach (array('api_url', 'api_key') as $field) {
                        if (array_key_exists($field, $patch)) {
                                $current[$field] = sanitize_text_field((string) $patch[$field]);
                        }
                }
                if (isset($patch['events']) && is_array($patch['events'])) {
                        $current['events'] = $this->merge_events($patch['events']);
                }
                if (isset($patch['chat_widget']) && is_array($patch['chat_widget'])) {
                        $w = $patch['chat_widget'];
                        $current['chat_widget'] = array(
                                'enabled' => !empty($w['enabled']),
                                'number'  => sanitize_text_field($w['number'] ?? ''),
                                'message' => sanitize_textarea_field($w['message'] ?? ''),
                        );
                }
                update_option(self::OPTION, $current, true);
                return $current;
        }

        private function merge_events(array $incoming) {
                $merged = self::default_events();
                foreach ($merged as $event => $_) {
                        if (array_key_exists($event, $incoming)) {
                                $merged[$event] = !empty($incoming[$event]);
                        }
                }
                return $merged;
        }

        /**
         * Settings safe to expose to the browser (key is masked for non-admins).
         */
        public function public_settings() {
                $settings = $this->all();
                $mask = fn($key) => $key ? substr($key, 0, 6) . str_repeat('•', 18) . substr($key, -4) : '';
                $can_manage = current_user_can('manage_options');
                return array(
                        'api_url'     => esc_url_raw($settings['api_url']),
                        'api_key'     => $can_manage ? $settings['api_key'] : $mask($settings['api_key']),
                        'api_key_masked' => $mask($settings['api_key']),
                        'chat_widget' => $settings['chat_widget'],
                        'connected'   => !empty($settings['api_url']) && !empty($settings['api_key']),
                );
        }
}
