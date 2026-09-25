<?php
/**
 * Uninstall cleanup — removes plugin options and scheduled events only.
 * WhatsAPI server data (contacts, campaigns…) is untouched.
 *
 * @package whatsapi-connect
 */

defined('WP_UNINSTALL_PLUGIN') || exit;

delete_option('whatsapi_settings');
delete_option('whatsapi_activated_at');

wp_clear_scheduled_hook('whatsapi_cart_sweep');
