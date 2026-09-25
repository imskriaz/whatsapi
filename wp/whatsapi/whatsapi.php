<?php
/**
 * Plugin Name: WhatsApi
 * Plugin URI: https://github.com/farinchan/chatery_whatsapp
 * Description: Connect WordPress, WooCommerce, and BuddyPress events to a self-hosted WhatsApi server.
 * Version: 0.1.0
 * Author: WhatsApi
 * License: MIT
 * Text Domain: whatsapi
 * Requires at least: 6.0
 * Requires PHP: 7.4
 *
 * @package WhatsApi
 */

if (!defined('ABSPATH')) {
	exit;
}

define('WHATSAPI_WP_VERSION', '0.1.0');
define('WHATSAPI_WP_FILE', __FILE__);
define('WHATSAPI_WP_DIR', plugin_dir_path(__FILE__));
define('WHATSAPI_WP_URL', plugin_dir_url(__FILE__));

require_once WHATSAPI_WP_DIR . 'includes/class-whatsapi-api-client.php';
require_once WHATSAPI_WP_DIR . 'includes/class-whatsapi-delivery-log.php';
require_once WHATSAPI_WP_DIR . 'includes/class-whatsapi-sync.php';
require_once WHATSAPI_WP_DIR . 'includes/class-whatsapi-settings.php';
require_once WHATSAPI_WP_DIR . 'includes/class-whatsapi-integrations.php';
require_once WHATSAPI_WP_DIR . 'includes/class-whatsapi-contact-form.php';
require_once WHATSAPI_WP_DIR . 'includes/class-whatsapi-flow-builder.php';

final class WhatsApi_Plugin {
	/**
	 * Singleton instance.
	 *
	 * @var WhatsApi_Plugin|null
	 */
	private static $instance = null;

	/**
	 * Settings service.
	 *
	 * @var WhatsApi_Settings
	 */
	private $settings;

	/**
	 * API client.
	 *
	 * @var WhatsApi_API_Client
	 */
	private $api_client;

	/**
	 * Integration hooks.
	 *
	 * @var WhatsApi_Integrations
	 */
	private $integrations;

	/**
	 * Contact form handler.
	 *
	 * @var WhatsApi_Contact_Form
	 */
	private $contact_form;

	/**
	 * Flow builder.
	 *
	 * @var WhatsApi_Flow_Builder
	 */
	private $flow_builder;

	/**
	 * Scheduled sync.
	 *
	 * @var WhatsApi_Sync
	 */
	private $sync;

	private function __construct() {
		$this->settings     = new WhatsApi_Settings();
		$this->api_client   = new WhatsApi_API_Client($this->settings);
		$this->integrations = new WhatsApi_Integrations($this->settings, $this->api_client);
		$this->contact_form = new WhatsApi_Contact_Form($this->settings, $this->api_client);
		$this->flow_builder = new WhatsApi_Flow_Builder($this->settings, $this->api_client);
		$this->sync         = new WhatsApi_Sync($this->settings, $this->api_client);
	}

	/**
	 * Return plugin instance.
	 *
	 * @return WhatsApi_Plugin
	 */
	public static function instance() {
		if (null === self::$instance) {
			self::$instance = new self();
		}

		return self::$instance;
	}

	/**
	 * Boot WordPress hooks.
	 *
	 * @return void
	 */
	public function init() {
		$this->settings->init();
		$this->integrations->init();
		$this->contact_form->init();
		$this->flow_builder->init();
		$this->sync->init();
	}

	/**
	 * Return configured API client.
	 *
	 * @return WhatsApi_API_Client
	 */
	public function api() {
		return $this->api_client;
	}

	/**
	 * Return settings service.
	 *
	 * @return WhatsApi_Settings
	 */
	public function settings() {
		return $this->settings;
	}

	/**
	 * Set default options on activation.
	 *
	 * @return void
	 */
	public static function activate() {
		WhatsApi_Settings::ensure_defaults();
		WhatsApi_Sync::schedule_from_options();
	}

	/**
	 * Clear scheduled jobs on deactivation.
	 *
	 * @return void
	 */
	public static function deactivate() {
		WhatsApi_Sync::clear_schedule();
	}
}

/**
 * Public accessor for themes, snippets, and other plugins.
 *
 * @return WhatsApi_Plugin
 */
function whatsapi() {
	return WhatsApi_Plugin::instance();
}

/**
 * Call any WhatsApi endpoint.
 *
 * @param string $endpoint API path or absolute URL.
 * @param array  $body Request body.
 * @param string $method HTTP method.
 * @param array  $args Extra wp_remote_request arguments.
 * @return array
 */
function whatsapi_api_request($endpoint, $body = array(), $method = 'POST', $args = array()) {
	return whatsapi()->api()->request($method, $endpoint, $body, $args);
}

/**
 * Send a text message through the configured WhatsApi session.
 *
 * @param string $to Phone, JID, or chat id.
 * @param string $message Message text.
 * @param array  $args Extra WhatsApi payload fields.
 * @return array
 */
function whatsapi_send_message($to, $message, $args = array()) {
	return whatsapi()->api()->send_message($to, $message, $args);
}

register_activation_hook(__FILE__, array('WhatsApi_Plugin', 'activate'));
register_deactivation_hook(__FILE__, array('WhatsApi_Plugin', 'deactivate'));
add_action('plugins_loaded', array(whatsapi(), 'init'));
