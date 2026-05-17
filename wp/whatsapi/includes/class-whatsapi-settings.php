<?php
/**
 * WhatsApi settings screen.
 *
 * @package WhatsApi
 */

if (!defined('ABSPATH')) {
	exit;
}

class WhatsApi_Settings {
	const OPTION_NAME = 'whatsapi_options';

	/**
	 * Register admin hooks.
	 *
	 * @return void
	 */
	public function init() {
		add_action('admin_menu', array($this, 'add_settings_page'));
		add_action('admin_init', array($this, 'register_settings'));
		add_filter('plugin_action_links_' . plugin_basename(WHATSAPI_WP_FILE), array($this, 'plugin_action_links'));
	}

	/**
	 * Ensure option row exists.
	 *
	 * @return void
	 */
	public static function ensure_defaults() {
		if (false === get_option(self::OPTION_NAME, false)) {
			add_option(self::OPTION_NAME, self::defaults(), '', false);
		}
	}

	/**
	 * Default plugin options.
	 *
	 * @return array
	 */
	public static function defaults() {
		return array(
			'base_url'                  => 'http://localhost:3000',
			'api_key'                   => '',
			'session_id'                => '',
			'timeout'                   => 20,
			'send_endpoint'             => '/api/send',
			'contact_endpoint'          => '/api/send',
			'contact_recipient'         => '',
			'contact_success_message'   => __('Thanks, your message was sent.', 'whatsapi'),
			'event_endpoint'            => '/api/automation/events/{source}',
			'event_recipient'           => '',
			'enable_wp_hooks'           => 1,
			'enable_woocommerce_hooks'  => 1,
			'enable_buddypress_hooks'   => 1,
			'enable_contact_shortcode'  => 1,
			'notify_user_register'      => 1,
			'notify_publish_post'       => 0,
			'notify_comment_post'       => 0,
			'notify_wc_new_order'       => 1,
			'notify_wc_order_status'    => 1,
			'notify_bp_activity_update' => 0,
			'notify_bp_friendship'      => 0,
			'notify_bp_message'         => 0,
		);
	}

	/**
	 * Get merged options.
	 *
	 * @return array
	 */
	public function get_options() {
		$options = get_option(self::OPTION_NAME, array());
		return wp_parse_args(is_array($options) ? $options : array(), self::defaults());
	}

	/**
	 * Get one option value.
	 *
	 * @param string $key Option key.
	 * @param mixed  $default Fallback.
	 * @return mixed
	 */
	public function get($key, $default = null) {
		$options = $this->get_options();
		return array_key_exists($key, $options) ? $options[$key] : $default;
	}

	/**
	 * Add Settings link from plugin list.
	 *
	 * @param array $links Plugin links.
	 * @return array
	 */
	public function plugin_action_links($links) {
		$url = admin_url('options-general.php?page=whatsapi');
		array_unshift($links, '<a href="' . esc_url($url) . '">' . esc_html__('Settings', 'whatsapi') . '</a>');
		return $links;
	}

	/**
	 * Add settings page.
	 *
	 * @return void
	 */
	public function add_settings_page() {
		add_options_page(
			__('WhatsApi', 'whatsapi'),
			__('WhatsApi', 'whatsapi'),
			'manage_options',
			'whatsapi',
			array($this, 'render_settings_page')
		);
	}

	/**
	 * Register settings.
	 *
	 * @return void
	 */
	public function register_settings() {
		register_setting(
			'whatsapi',
			self::OPTION_NAME,
			array(
				'type'              => 'array',
				'sanitize_callback' => array($this, 'sanitize_options'),
				'default'           => self::defaults(),
			)
		);
	}

	/**
	 * Sanitize submitted options.
	 *
	 * @param array $input Input.
	 * @return array
	 */
	public function sanitize_options($input) {
		$input    = is_array($input) ? $input : array();
		$current  = $this->get_options();
		$defaults = self::defaults();
		$next     = array();

		$url_fields = array('base_url', 'send_endpoint', 'contact_endpoint', 'event_endpoint');
		foreach ($url_fields as $field) {
			$value        = isset($input[$field]) ? trim(wp_unslash($input[$field])) : $defaults[$field];
			$next[$field] = $this->sanitize_endpoint($value);
		}

		$text_fields = array('api_key', 'session_id', 'contact_recipient', 'contact_success_message', 'event_recipient');
		foreach ($text_fields as $field) {
			$next[$field] = isset($input[$field]) ? sanitize_text_field(wp_unslash($input[$field])) : $current[$field];
		}

		$next['timeout'] = isset($input['timeout']) ? max(3, absint($input['timeout'])) : $defaults['timeout'];

		foreach ($defaults as $key => $value) {
			if (0 === strpos($key, 'enable_') || 0 === strpos($key, 'notify_')) {
				$next[$key] = empty($input[$key]) ? 0 : 1;
			}
		}

		return wp_parse_args($next, $defaults);
	}

	/**
	 * Render settings page.
	 *
	 * @return void
	 */
	public function render_settings_page() {
		if (!current_user_can('manage_options')) {
			return;
		}

		$options = $this->get_options();
		?>
		<div class="wrap whatsapi-settings">
			<h1><?php echo esc_html__('WhatsApi', 'whatsapi'); ?></h1>
			<p><?php echo esc_html__('Connect this WordPress site to your self-hosted WhatsApi server. After setup, use the shortcode, hooks, or PHP helpers without more wiring.', 'whatsapi'); ?></p>

			<form action="options.php" method="post">
				<?php settings_fields('whatsapi'); ?>

				<h2><?php echo esc_html__('Connection', 'whatsapi'); ?></h2>
				<table class="form-table" role="presentation">
					<?php $this->text_row('base_url', __('API base URL', 'whatsapi'), $options, 'url', 'http://localhost:3000'); ?>
					<?php $this->password_row('api_key', __('API key', 'whatsapi'), $options); ?>
					<?php $this->text_row('session_id', __('Default session ID', 'whatsapi'), $options, 'text', 'session_xxxxx'); ?>
					<?php $this->number_row('timeout', __('Request timeout', 'whatsapi'), $options); ?>
					<?php $this->text_row('send_endpoint', __('Send endpoint', 'whatsapi'), $options, 'text', '/api/send'); ?>
				</table>

				<h2><?php echo esc_html__('Contact', 'whatsapi'); ?></h2>
				<table class="form-table" role="presentation">
					<?php $this->checkbox_row('enable_contact_shortcode', __('Enable contact shortcode', 'whatsapi'), $options); ?>
					<?php $this->text_row('contact_endpoint', __('Contact API endpoint', 'whatsapi'), $options, 'text', '/api/send'); ?>
					<?php $this->text_row('contact_recipient', __('Contact recipient phone or JID', 'whatsapi'), $options, 'text', '8801xxxxxxxxx'); ?>
					<?php $this->text_row('contact_success_message', __('Contact success message', 'whatsapi'), $options, 'text', 'Thanks, your message was sent.'); ?>
				</table>

				<h2><?php echo esc_html__('Actions', 'whatsapi'); ?></h2>
				<table class="form-table" role="presentation">
					<?php $this->text_row('event_endpoint', __('Action API endpoint', 'whatsapi'), $options, 'text', '/api/automation/events/{source}'); ?>
					<?php $this->text_row('event_recipient', __('Action notification recipient', 'whatsapi'), $options, 'text', '8801xxxxxxxxx'); ?>
					<?php $this->checkbox_row('enable_wp_hooks', __('WordPress actions', 'whatsapi'), $options); ?>
					<?php $this->checkbox_row('notify_user_register', __('Notify user registration', 'whatsapi'), $options); ?>
					<?php $this->checkbox_row('notify_publish_post', __('Notify published posts', 'whatsapi'), $options); ?>
					<?php $this->checkbox_row('notify_comment_post', __('Notify approved comments', 'whatsapi'), $options); ?>
					<?php $this->checkbox_row('enable_woocommerce_hooks', __('WooCommerce actions', 'whatsapi'), $options); ?>
					<?php $this->checkbox_row('notify_wc_new_order', __('Notify new orders', 'whatsapi'), $options); ?>
					<?php $this->checkbox_row('notify_wc_order_status', __('Notify order status changes', 'whatsapi'), $options); ?>
					<?php $this->checkbox_row('enable_buddypress_hooks', __('BuddyPress actions', 'whatsapi'), $options); ?>
					<?php $this->checkbox_row('notify_bp_activity_update', __('Notify BuddyPress activity updates', 'whatsapi'), $options); ?>
					<?php $this->checkbox_row('notify_bp_friendship', __('Notify BuddyPress friendships', 'whatsapi'), $options); ?>
					<?php $this->checkbox_row('notify_bp_message', __('Notify BuddyPress messages', 'whatsapi'), $options); ?>
				</table>

				<?php submit_button(); ?>
			</form>

			<h2><?php echo esc_html__('Usage', 'whatsapi'); ?></h2>
			<p><code>[whatsapi_contact]</code></p>
			<p><code>whatsapi_api_request('/api/contacts', array('sessionId' => '...'));</code></p>
			<p><code>whatsapi_send_message('8801xxxxxxxxx', 'Hello from WordPress');</code></p>
		</div>
		<?php
	}

	/**
	 * Sanitize a base URL or endpoint path.
	 *
	 * @param string $value Raw value.
	 * @return string
	 */
	private function sanitize_endpoint($value) {
		$value = trim((string) $value);
		if (preg_match('#^https?://#i', $value)) {
			return esc_url_raw($value);
		}

		return '/' . ltrim(sanitize_text_field($value), '/');
	}

	/**
	 * Render a text row.
	 *
	 * @param string $key Option key.
	 * @param string $label Label.
	 * @param array  $options Options.
	 * @param string $type Input type.
	 * @param string $placeholder Placeholder.
	 * @return void
	 */
	private function text_row($key, $label, $options, $type = 'text', $placeholder = '') {
		?>
		<tr>
			<th scope="row"><label for="whatsapi_<?php echo esc_attr($key); ?>"><?php echo esc_html($label); ?></label></th>
			<td>
				<input class="regular-text" id="whatsapi_<?php echo esc_attr($key); ?>" name="<?php echo esc_attr(self::OPTION_NAME . '[' . $key . ']'); ?>" type="<?php echo esc_attr($type); ?>" value="<?php echo esc_attr($options[$key]); ?>" placeholder="<?php echo esc_attr($placeholder); ?>" />
			</td>
		</tr>
		<?php
	}

	/**
	 * Render an API key row.
	 *
	 * @param string $key Option key.
	 * @param string $label Label.
	 * @param array  $options Options.
	 * @return void
	 */
	private function password_row($key, $label, $options) {
		?>
		<tr>
			<th scope="row"><label for="whatsapi_<?php echo esc_attr($key); ?>"><?php echo esc_html($label); ?></label></th>
			<td>
				<input class="regular-text" id="whatsapi_<?php echo esc_attr($key); ?>" name="<?php echo esc_attr(self::OPTION_NAME . '[' . $key . ']'); ?>" type="password" autocomplete="new-password" value="<?php echo esc_attr($options[$key]); ?>" />
			</td>
		</tr>
		<?php
	}

	/**
	 * Render a number row.
	 *
	 * @param string $key Option key.
	 * @param string $label Label.
	 * @param array  $options Options.
	 * @return void
	 */
	private function number_row($key, $label, $options) {
		?>
		<tr>
			<th scope="row"><label for="whatsapi_<?php echo esc_attr($key); ?>"><?php echo esc_html($label); ?></label></th>
			<td>
				<input id="whatsapi_<?php echo esc_attr($key); ?>" name="<?php echo esc_attr(self::OPTION_NAME . '[' . $key . ']'); ?>" type="number" min="3" value="<?php echo esc_attr($options[$key]); ?>" />
			</td>
		</tr>
		<?php
	}

	/**
	 * Render a checkbox row.
	 *
	 * @param string $key Option key.
	 * @param string $label Label.
	 * @param array  $options Options.
	 * @return void
	 */
	private function checkbox_row($key, $label, $options) {
		?>
		<tr>
			<th scope="row"><?php echo esc_html($label); ?></th>
			<td>
				<label>
					<input name="<?php echo esc_attr(self::OPTION_NAME . '[' . $key . ']'); ?>" type="checkbox" value="1" <?php checked(!empty($options[$key])); ?> />
					<?php echo esc_html__('Enabled', 'whatsapi'); ?>
				</label>
			</td>
		</tr>
		<?php
	}
}
