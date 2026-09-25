<?php
/**
 * WooCommerce bridge — fires store EVENTS with variables.
 *
 * The message template, sending device and delay for every event are
 * designed in this plugin's own Events tab (wp-admin → WhatsAPI → Events)
 * and stored on the WhatsAPI server. This side only maps WooCommerce hooks
 * to event keys + variables — it never composes text.
 *
 * @package whatsapi-connect
 */

defined('ABSPATH') || exit;

class WhatsAPI_WooCommerce_Bridge {

        /** @var WhatsAPI_Connect */
        private $plugin;

        public function __construct(WhatsAPI_Connect $plugin) {
                $this->plugin = $plugin;

                // Order lifecycle — every status the Events catalog knows.
                add_action('woocommerce_checkout_order_processed', array($this, 'order_created'));
                add_action('woocommerce_order_status_processing', array($this, 'order_processing'));
                add_action('woocommerce_order_status_completed', array($this, 'order_completed'));
                add_action('woocommerce_order_status_refunded', array($this, 'order_refunded'));
                add_action('woocommerce_order_status_cancelled', array($this, 'order_cancelled'));
                add_action('woocommerce_order_status_on-hold', array($this, 'order_on_hold'));
                add_action('woocommerce_order_status_failed', array($this, 'order_failed'));

                // Customer sync — new customer account or updated profile.
                add_action('woocommerce_created_customer', array($this, 'customer_sync'));
                add_action('woocommerce_update_customer', array($this, 'customer_sync'));

                // Abandoned carts (stores running a session-based cart; hourly sweep).
                add_action('init', array($this, 'schedule_cart_sweep'));
                add_action('whatsapi_cart_sweep', array($this, 'cart_sweep'));

                // Follow-up review request N days after completion.
                add_action('woocommerce_order_status_completed', array($this, 'schedule_review_request'), 20);
                add_action('whatsapi_review_request', array($this, 'review_request'));
        }

        private function enabled($event_key) {
                return $this->plugin->client->event_enabled($event_key) && class_exists('WooCommerce');
        }

        private function order_phone($order) {
                $phone = $order->get_billing_phone() ?: $order->get_shipping_phone();
                return $phone ? $this->plugin->client->normalize_phone($phone) : '';
        }

        private function fire_order($event_key, $order, array $extra_vars = array()) {
                if (!$this->enabled($event_key)) {
                        return;
                }
                $phone = $this->order_phone($order);
                if ('' === $phone) {
                        return;
                }
                $first = $order->get_billing_first_name() ?: $order->get_billing_email();
                $this->plugin->client->ingest($event_key, array(
                        'to'   => $phone,
                        'name' => $first,
                        'vars' => array_merge(array(
                                'name'   => $first ?: 'there',
                                'order'  => $order->get_order_number(),
                                'total'  => wp_strip_all_tags(html_entity_decode($order->get_formatted_order_total(), ENT_QUOTES)),
                                'site'   => get_bloginfo('name'),
                        ), $extra_vars),
                        'order' => array(
                                'id'    => $order->get_id(),
                                'total' => $order->get_total(),
                                'email' => $order->get_billing_email(),
                        ),
                ));
        }

        public function order_created($order_id) {
                $order = wc_get_order($order_id);
                if ($order) $this->fire_order('woocommerce.order.created', $order);
        }

        public function order_processing($order_id) {
                $order = wc_get_order($order_id);
                if ($order) $this->fire_order('woocommerce.order.processing', $order);
        }

        public function order_completed($order_id) {
                $order = wc_get_order($order_id);
                if (!$order) {
                        return;
                }
                $tracking = '';
                foreach ($order->get_meta_data() as $meta) {
                        if (false !== stripos($meta->get_key(), 'tracking')) {
                                $tracking = (string) $meta->get_value();
                                break;
                        }
                }
                $this->fire_order('woocommerce.order.completed', $order, array('tracking' => $tracking));
        }

        public function order_refunded($order_id) {
                $order = wc_get_order($order_id);
                if ($order) $this->fire_order('woocommerce.order.refunded', $order);
        }

        public function order_cancelled($order_id) {
                $order = wc_get_order($order_id);
                if ($order) $this->fire_order('woocommerce.order.cancelled', $order, array('reason' => $order->get_cancel_order_reason() ?: 'not specified'));
        }

        public function order_on_hold($order_id) {
                $order = wc_get_order($order_id);
                if ($order) $this->fire_order('woocommerce.order.on_hold', $order);
        }

        public function order_failed($order_id) {
                $order = wc_get_order($order_id);
                if ($order) $this->fire_order('woocommerce.order.failed', $order);
        }

        /**
         * Push the customer into the hub CRM as a contact.
         */
        public function customer_sync($customer_id) {
                if (!$this->enabled('woocommerce.customer.created')) {
                        return;
                }
                $user = get_userdata($customer_id);
                if (!$user) {
                        return;
                }
                $phone = get_user_meta($customer_id, 'billing_phone', true);
                $this->plugin->client->post('/api/v1/contacts', array(
                        'name'    => trim($user->first_name . ' ' . $user->last_name) ?: $user->user_login,
                        'phone'   => $phone ? $this->plugin->client->normalize_phone($phone) : ('+' . preg_replace('/\D/', '', $user->user_login)),
                        'email'   => $user->user_email,
                        'company' => get_user_meta($customer_id, 'billing_company', true) ?: null,
                        'tags'    => array('woocommerce', 'customer'),
                        'source'  => 'wordpress',
                ));
                $this->plugin->client->ingest('woocommerce.customer.created', array(
                        'to'   => $phone ? $this->plugin->client->normalize_phone($phone) : '',
                        'name' => trim($user->first_name . ' ' . $user->last_name) ?: $user->user_login,
                        'vars' => array(
                                'name'  => trim($user->first_name . ' ' . $user->last_name) ?: $user->user_login,
                                'email' => $user->user_email,
                                'site'  => get_bloginfo('name'),
                        ),
                ));
        }

        /**
         * Hourly sweep of carts inactive > 60 minutes.
         */
        public function schedule_cart_sweep() {
                if (!wp_next_scheduled('whatsapi_cart_sweep')) {
                        wp_schedule_event(time() + HOUR_IN_SECONDS, 'hourly', 'whatsapi_cart_sweep');
                }
        }

        public function cart_sweep() {
                if (!$this->enabled('woocommerce.abandoned_cart') || !class_exists('WooCommerce')) {
                        return;
                }
                $cutoff = time() - HOUR_IN_SECONDS;
                $users  = get_users(array('meta_key' => 'whatsapi_last_cart_activity', 'fields' => array('ID')));

                foreach ($users as $user) {
                        $activity = (int) get_user_meta($user->ID, 'whatsapi_last_cart_activity', true);
                        if ($activity < $cutoff) {
                                continue;
                        }
                        $notified = (int) get_user_meta($user->ID, 'whatsapi_cart_notified_at', true);
                        if ($notified > $activity) {
                                continue; // already nudged for this cart
                        }
                        $phone = get_user_meta($user->ID, 'billing_phone', true);
                        if (!$phone) {
                                continue;
                        }
                        $this->plugin->client->ingest('woocommerce.abandoned_cart', array(
                                'to'   => $this->plugin->client->normalize_phone($phone),
                                'name' => get_userdata($user->ID)->display_name,
                                'vars' => array(
                                        'name' => get_userdata($user->ID)->display_name,
                                        'site' => get_bloginfo('name'),
                                ),
                        ));
                        update_user_meta($user->ID, 'whatsapi_cart_notified_at', time());
                }
        }

        public function schedule_review_request($order_id) {
                if (!$this->enabled('woocommerce.review_request')) {
                        return;
                }
                wp_schedule_single_event(time() + 3 * DAY_IN_SECONDS, 'whatsapi_review_request', array($order_id));
        }

        public function review_request($order_id) {
                $order = wc_get_order($order_id);
                if (!$order || '' === $this->order_phone($order)) {
                        return;
                }
                $this->fire_order('woocommerce.review_request', $order);
        }
}
