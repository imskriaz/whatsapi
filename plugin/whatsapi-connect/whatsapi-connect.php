<?php
/**
 * Plugin Name:       WhatsAPI Connect
 * Plugin URI:        https://whatsapi.local
 * Description:       Connect WordPress to your WhatsAPI workspace. Fires events from every major plugin — WooCommerce, Contact Form 7, WPForms, Gravity Forms, Fluent Forms, Ninja Forms, Elementor & Formidable forms, BuddyPress, LearnDash, GiveWP and WordPress core — with the WhatsApp message templates, sending devices and delays configured right here in the plugin's own Events tab. React-powered admin UI.
 * Version:           1.3.1
 * Requires at least: 6.0
 * Requires PHP:      7.4
 * Author:            WhatsApi
 * License:           MIT
 * Text Domain:       whatsapi-connect
 */

defined('ABSPATH') || exit;

define( 'WHATSAPI_VERSION', '1.3.1' );
define('WHATSAPI_FILE', __FILE__);
define('WHATSAPI_DIR', plugin_dir_path(__FILE__));
define('WHATSAPI_URL', plugin_dir_url(__FILE__));

require_once WHATSAPI_DIR . 'includes/class-whatsapi-client.php';
require_once WHATSAPI_DIR . 'includes/class-whatsapi-settings.php';
require_once WHATSAPI_DIR . 'includes/class-whatsapi-rest.php';
require_once WHATSAPI_DIR . 'includes/class-whatsapi-woocommerce.php';
require_once WHATSAPI_DIR . 'includes/class-whatsapi-buddypress.php';
require_once WHATSAPI_DIR . 'includes/class-whatsapi-core.php';

/**
 * Main plugin controller.
 */
final class WhatsAPI_Connect {

        /** @var WhatsAPI_Connect|null */
        private static $instance = null;

        /** @var WhatsAPI_Client */
        public $client;

        /** @var WhatsAPI_Settings */
        public $settings;

        public static function instance() {
                if (null === self::$instance) {
                        self::$instance = new self();
                }
                return self::$instance;
        }

        private function __construct() {
                $this->settings = new WhatsAPI_Settings();
                $this->client   = new WhatsAPI_Client($this->settings);

                add_action('init', array($this, 'register_shortcodes'));
                add_action('admin_menu', array($this, 'admin_menu'));
                add_action('admin_enqueue_scripts', array($this, 'admin_assets'));

                // Bridge modules attach their own hooks (firing is gated by the
                // server-side event rules — see WhatsAPI_Client::event_enabled).
                new WhatsAPI_WooCommerce_Bridge($this);
                new WhatsAPI_BuddyPress_Bridge($this);
                new WhatsAPI_Core_Bridge($this);

                WhatsAPI_REST::register_routes($this);

                // Self-test on activation: leave a flag so the UI can greet first-run users.
                register_activation_hook(WHATSAPI_FILE, array($this, 'activate'));
        }

        public function activate() {
                $defaults = array(
                        'api_url'     => '',
                        'api_key'     => '',
                        'chat_widget' => array('enabled' => false, 'number' => '', 'message' => ''),
                );
                if (false === get_option('whatsapi_settings', false)) {
                        add_option('whatsapi_settings', $defaults);
                }
                add_option('whatsapi_activated_at', time());
        }

        /**
         * Top-level admin menu with the WhatsAPI workspace.
         */
        public function admin_menu() {
                add_menu_page(
                        'WhatsAPI',
                        'WhatsAPI',
                        'read', // sales reps can use the workspace too; server actions are capability-gated
                        'whatsapi-connect',
                        array($this, 'render_admin'),
                        'dashicons-whatsapi',
                        56
                );
                add_submenu_page(
                        'whatsapi-connect',
                        'Settings',
                        'Settings',
                        'manage_options',
                        'whatsapi-settings',
                        array($this, 'render_admin')
                );
        }

        /**
         * React app container.
         */
        public function render_admin() {
                if (!current_user_can('read')) {
                        wp_die(esc_html__('You do not have access to the WhatsAPI workspace.', 'whatsapi-connect'));
                }
                echo '<div class="wrap" style="margin:0;max-width:none"><div id="whatsapi-root" style="min-height:calc(100vh - 100px)"></div></div>';
        }

        /**
         * Enqueue the built React bundle on our admin screens only.
         */
        public function admin_assets($hook) {
                if (false === strpos($hook, 'whatsapi')) {
                        return;
                }
                wp_enqueue_style('whatsapi-admin', WHATSAPI_URL . 'assets/whatsapi-admin.css', array(), WHATSAPI_VERSION);
                wp_enqueue_script('whatsapi-admin', WHATSAPI_URL . 'assets/whatsapi-admin.js', array(), WHATSAPI_VERSION, true);
                wp_localize_script('whatsapi-admin', 'WHATSAPI', array(
                        'settings'      => $this->settings->public_settings(),
                        'canManage'     => current_user_can('manage_options'),
                        'restUrl'       => esc_url_raw(rest_url('whatsapi/v1/')),
                        'restNonce'     => wp_create_nonce('wp_rest'),
                        'siteName'      => get_bloginfo('name'),
                        'wpUsers'       => count_users()['total_users'],
                        'detected'      => array(
                                'woocommerce'      => class_exists('WooCommerce', false),
                                'buddypress'       => function_exists('buddypress'),
                                'contact-form-7'   => defined('WPCF7_VERSION'),
                                'wpforms'          => function_exists('wpforms'),
                                'gravity-forms'    => class_exists('GFForms'),
                                'fluent-forms'     => class_exists('FluentForm'),
                                'ninja-forms'      => class_exists('Ninja_Forms'),
                                'elementor-forms'  => class_exists('ElementorPro\Modules\Forms\Module'),
                                'formidable-forms' => class_exists('FrmAppHelper'),
                                'learndash'        => class_exists('LDLMS_Vendor'),
                                'givewp'           => function_exists('give_get_payment_meta'),
                        ),
                        'version'       => WHATSAPI_VERSION,
                ));
        }

        /**
         * [whatsapi_chat] — floating WhatsApp chat launcher on the storefront.
         */
        public function register_shortcodes() {
                add_shortcode('whatsapi_chat', array($this, 'shortcode_chat'));
        }

        public function shortcode_chat($atts = array()) {
                $opts = shortcode_atts(array('number' => '', 'message' => __('Hi! I have a question about your products.', 'whatsapi-connect')), $atts, 'whatsapi_chat');
                $settings = $this->settings->all();
                $number = $opts['number'] ?: ($settings['chat_widget']['number'] ?? '');
                if (!$number) {
                        return '';
                }
                $href = 'https://wa.me/' . preg_replace('/\D/', '', $number) . '?text=' . rawurlencode($opts['message']);
                $widget_enabled = $settings['chat_widget']['enabled'] ?? false;
                if (!$widget_enabled && '' === $opts['number']) {
                        return '';
                }
                wp_enqueue_style('whatsapi-widget', WHATSAPI_URL . 'assets/whatsapi-admin.css', array(), WHATSAPI_VERSION);
                return sprintf(
                        '<a class="whatsapi-chat-fab" href="%s" target="_blank" rel="noopener nofollow" aria-label="%s"><svg viewBox="0 0 24 24" width="26" height="26" fill="currentColor" aria-hidden="true"><path d="M12 3.1a8.7 8.7 0 0 0-7.4 13.3L3.4 21l4.8-1.1A8.7 8.7 0 1 0 12 3.1Zm-4 8.5c0-2.5 1.9-4.6 4.3-4.6 2.2 0 4 1.7 4 3.9 0 2.7-2.4 4.8-5.1 4.8H8v-4.1Z"/></svg></a>',
                        esc_url($href),
                        esc_attr__('Chat on WhatsApp', 'whatsapi-connect')
                );
        }
}

/**
 * Admin bar / menu icon (inline SVG data URI so no extra asset is needed).
 */
add_action('admin_head', function () {
        echo '<style>#adminmenu .dashicons-whatsapi:before{content:"";display:inline-block;width:18px;height:18px;margin-top:9px;background:center/contain no-repeat url(\'data:image/svg+xml;utf8,' . rawurlencode('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="#a7aaad"><path d="M12 3.1a8.7 8.7 0 0 0-7.4 13.3L3.4 21l4.8-1.1A8.7 8.7 0 1 0 12 3.1Z"/></svg>') . '\")}</style>';
});

WhatsAPI_Connect::instance();

/**
 * Convenience accessor — WhatsAPI()->client->send_template(...)
 */
function whatsapi() {
        return WhatsAPI_Connect::instance();
}
