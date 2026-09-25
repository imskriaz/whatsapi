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
		add_action('wp_ajax_whatsapi_test_connection', array($this, 'ajax_test_connection'));
		add_action('wp_ajax_whatsapi_clear_delivery_log', array($this, 'ajax_clear_delivery_log'));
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
			'custom_action_hooks'       => '',
			'enable_scheduled_sync'     => 0,
			'scheduled_sync_interval'   => 'hourly',
			'scheduled_sync_wordpress'  => 1,
			'scheduled_sync_woocommerce' => 1,
			'scheduled_sync_buddypress' => 1,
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
		$next['custom_action_hooks'] = isset($input['custom_action_hooks'])
			? sanitize_textarea_field(wp_unslash($input['custom_action_hooks']))
			: $current['custom_action_hooks'];

		$next['timeout'] = isset($input['timeout']) ? max(3, absint($input['timeout'])) : $defaults['timeout'];

		foreach ($defaults as $key => $value) {
			if (0 === strpos($key, 'enable_') || 0 === strpos($key, 'notify_') || 0 === strpos($key, 'scheduled_sync_')) {
				$next[$key] = empty($input[$key]) ? 0 : 1;
			}
		}
		$interval = isset($input['scheduled_sync_interval']) ? sanitize_key(wp_unslash($input['scheduled_sync_interval'])) : $defaults['scheduled_sync_interval'];
		$next['scheduled_sync_interval'] = in_array($interval, array('hourly', 'twicedaily', 'daily'), true) ? $interval : 'hourly';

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
					<?php $this->textarea_row('custom_action_hooks', __('Custom action hooks', 'whatsapi'), $options, "woocommerce_payment_complete\nsave_post_product\nbp_groups_posted_update"); ?>
				</table>

				<h2><?php echo esc_html__('Scheduled Sync', 'whatsapi'); ?></h2>
				<table class="form-table" role="presentation">
					<?php $this->checkbox_row('enable_scheduled_sync', __('Enable scheduled sync', 'whatsapi'), $options); ?>
					<?php $this->select_row('scheduled_sync_interval', __('Sync interval', 'whatsapi'), $options, array(
						'hourly'     => __('Hourly', 'whatsapi'),
						'twicedaily' => __('Twice daily', 'whatsapi'),
						'daily'      => __('Daily', 'whatsapi'),
					)); ?>
					<?php $this->checkbox_row('scheduled_sync_wordpress', __('Sync WordPress snapshot', 'whatsapi'), $options); ?>
					<?php $this->checkbox_row('scheduled_sync_woocommerce', __('Sync WooCommerce snapshot', 'whatsapi'), $options); ?>
					<?php $this->checkbox_row('scheduled_sync_buddypress', __('Sync BuddyPress snapshot', 'whatsapi'), $options); ?>
				</table>

				<?php submit_button(); ?>
			</form>

			<h2><?php echo esc_html__('Diagnostics', 'whatsapi'); ?></h2>
			<p><?php echo esc_html__('Check the saved app URL, API key, default session, and automation bridge before building flows.', 'whatsapi'); ?></p>
			<p>
				<button type="button" class="button" id="whatsapiTestConnection"><?php echo esc_html__('Test connection', 'whatsapi'); ?></button>
			</p>
			<div id="whatsapiConnectionResult" class="notice inline" style="display:none;padding:12px;"></div>
			<script>
			(function () {
				var button = document.getElementById('whatsapiTestConnection');
				var result = document.getElementById('whatsapiConnectionResult');
				if (!button || !result) return;
				button.addEventListener('click', function () {
					button.disabled = true;
					button.textContent = <?php echo wp_json_encode(__('Testing...', 'whatsapi')); ?>;
					result.style.display = 'block';
					result.className = 'notice inline';
					result.textContent = <?php echo wp_json_encode(__('Checking WhatsApi connection...', 'whatsapi')); ?>;
					var body = new URLSearchParams();
					body.set('action', 'whatsapi_test_connection');
					body.set('nonce', <?php echo wp_json_encode(wp_create_nonce('whatsapi_test_connection')); ?>);
					fetch(ajaxurl, {
						method: 'POST',
						credentials: 'same-origin',
						headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8' },
						body: body
					}).then(function (response) {
						return response.json();
					}).then(function (payload) {
						var data = payload && payload.data ? payload.data : {};
						var checks = Array.isArray(data.checks) ? data.checks : [];
						result.className = 'notice inline ' + (data.success ? 'notice-success' : 'notice-error');
						result.innerHTML = '<strong>' + (data.success ? 'Connection OK' : 'Connection needs attention') + '</strong><ul style="margin:8px 0 0 18px;"></ul>';
						var list = result.querySelector('ul');
						checks.forEach(function (check) {
							var item = document.createElement('li');
							item.textContent = (check.ok ? 'OK: ' : 'Issue: ') + check.label + (check.detail ? ' - ' + check.detail : '');
							list.appendChild(item);
						});
					}).catch(function (error) {
						result.className = 'notice inline notice-error';
						result.textContent = error.message || 'Connection test failed.';
					}).finally(function () {
						button.disabled = false;
						button.textContent = <?php echo wp_json_encode(__('Test connection', 'whatsapi')); ?>;
					});
				});
			})();
			</script>

			<h2><?php echo esc_html__('Usage', 'whatsapi'); ?></h2>
			<p><code>[whatsapi_contact]</code></p>
			<p><code>whatsapi_api_request('/api/contacts', array('sessionId' => '...'));</code></p>
			<p><code>whatsapi_send_message('8801xxxxxxxxx', 'Hello from WordPress');</code></p>

			<h2><?php echo esc_html__('Recent Delivery History', 'whatsapi'); ?></h2>
			<?php $this->render_delivery_history(); ?>
		</div>
		<?php
	}

	/**
	 * Run app connection diagnostics.
	 *
	 * @return void
	 */
	public function ajax_test_connection() {
		check_ajax_referer('whatsapi_test_connection', 'nonce');
		if (!current_user_can('manage_options')) {
			wp_send_json_error(array('message' => __('Permission denied.', 'whatsapi')), 403);
		}

		$client = new WhatsApi_API_Client($this);
		$options = $this->get_options();
		$checks = array();

		$me = $client->request('GET', '/api/me');
		$checks[] = array(
			'label'  => __('API authentication', 'whatsapi'),
			'ok'     => !empty($me['success']),
			'detail' => !empty($me['success']) ? $this->diagnostic_user_label($me) : $this->diagnostic_error($me),
		);

		$sessions = $client->request('GET', '/api/sessions');
		$sessions_data = $this->app_response_data($sessions);
		$session_rows = is_array($sessions_data) ? $sessions_data : array();
		$session_id = trim((string) $options['session_id']);
		$session_found = false;
		foreach ($session_rows as $row) {
			if ($session_id && isset($row['sessionId']) && $session_id === (string) $row['sessionId']) {
				$session_found = true;
				break;
			}
		}
		$checks[] = array(
			'label'  => __('Default session', 'whatsapi'),
			'ok'     => !empty($sessions['success']) && $session_id && $session_found,
			'detail' => empty($sessions['success'])
				? $this->diagnostic_error($sessions)
				: ($session_id ? ($session_found ? $session_id : __('Configured session was not found in the app response.', 'whatsapi')) : __('No default session configured.', 'whatsapi')),
		);

		$nodes = $client->request('GET', '/api/automation/nodes');
		$nodes_data = $this->app_response_data($nodes);
		$node_types = array();
		if (is_array($nodes_data)) {
			foreach ($nodes_data as $node) {
				if (isset($node['type'])) {
					$node_types[] = $node['type'];
				}
			}
		}
		$required_nodes = array('trigger_wordpress', 'trigger_buddypress', 'trigger_woocommerce');
		$missing_nodes = array_values(array_diff($required_nodes, $node_types));
		$checks[] = array(
			'label'  => __('Automation bridge nodes', 'whatsapi'),
			'ok'     => !empty($nodes['success']) && empty($missing_nodes),
			'detail' => empty($nodes['success'])
				? $this->diagnostic_error($nodes)
				: (empty($missing_nodes) ? __('WordPress, BuddyPress, and WooCommerce nodes are available.', 'whatsapi') : sprintf(__('Missing nodes: %s', 'whatsapi'), implode(', ', $missing_nodes))),
		);

		$success = true;
		foreach ($checks as $check) {
			if (empty($check['ok'])) {
				$success = false;
				break;
			}
		}

		wp_send_json_success(array(
			'success' => $success,
			'checks'  => $checks,
		));
	}

	/**
	 * Clear local delivery history.
	 *
	 * @return void
	 */
	public function ajax_clear_delivery_log() {
		check_ajax_referer('whatsapi_clear_delivery_log', 'nonce');
		if (!current_user_can('manage_options')) {
			wp_send_json_error(array('message' => __('Permission denied.', 'whatsapi')), 403);
		}
		WhatsApi_Delivery_Log::clear();
		wp_send_json_success(array('message' => __('Delivery history cleared.', 'whatsapi')));
	}

	/**
	 * Render local delivery history table.
	 *
	 * @return void
	 */
	private function render_delivery_history() {
		$rows = WhatsApi_Delivery_Log::rows();
		?>
		<p><?php echo esc_html__('The plugin keeps the latest delivery attempts locally so you can confirm events are reaching the app.', 'whatsapi'); ?></p>
		<p>
			<button type="button" class="button" id="whatsapiClearDeliveryLog" <?php disabled(empty($rows)); ?>><?php echo esc_html__('Clear history', 'whatsapi'); ?></button>
		</p>
		<?php if (empty($rows)) : ?>
			<p><?php echo esc_html__('No delivery attempts recorded yet.', 'whatsapi'); ?></p>
		<?php else : ?>
			<table class="widefat striped">
				<thead>
					<tr>
						<th><?php echo esc_html__('Time', 'whatsapi'); ?></th>
						<th><?php echo esc_html__('Type', 'whatsapi'); ?></th>
						<th><?php echo esc_html__('Source', 'whatsapi'); ?></th>
						<th><?php echo esc_html__('Status', 'whatsapi'); ?></th>
						<th><?php echo esc_html__('Summary', 'whatsapi'); ?></th>
					</tr>
				</thead>
				<tbody>
					<?php foreach (array_slice($rows, 0, 25) as $row) : ?>
						<tr>
							<td><?php echo esc_html($this->format_log_time(isset($row['time']) ? $row['time'] : '')); ?></td>
							<td><?php echo esc_html(isset($row['type']) ? $row['type'] : ''); ?></td>
							<td><?php echo esc_html(isset($row['source']) ? $row['source'] : ''); ?></td>
							<td>
								<?php if (!empty($row['success'])) : ?>
									<span style="color:#008a20;"><?php echo esc_html__('Delivered', 'whatsapi'); ?></span>
								<?php else : ?>
									<span style="color:#b32d2e;"><?php echo esc_html(isset($row['error']) && $row['error'] ? $row['error'] : __('Failed', 'whatsapi')); ?></span>
								<?php endif; ?>
								<?php if (!empty($row['status'])) : ?>
									<small><?php echo esc_html('HTTP ' . (int) $row['status']); ?></small>
								<?php endif; ?>
							</td>
							<td><?php echo esc_html(isset($row['summary']) ? $row['summary'] : ''); ?></td>
						</tr>
					<?php endforeach; ?>
				</tbody>
			</table>
		<?php endif; ?>
		<script>
		(function () {
			var button = document.getElementById('whatsapiClearDeliveryLog');
			if (!button) return;
			button.addEventListener('click', function () {
				if (!window.confirm(<?php echo wp_json_encode(__('Clear WhatsApi delivery history?', 'whatsapi')); ?>)) return;
				button.disabled = true;
				var body = new URLSearchParams();
				body.set('action', 'whatsapi_clear_delivery_log');
				body.set('nonce', <?php echo wp_json_encode(wp_create_nonce('whatsapi_clear_delivery_log')); ?>);
				fetch(ajaxurl, {
					method: 'POST',
					credentials: 'same-origin',
					headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8' },
					body: body
				}).then(function () {
					window.location.reload();
				}).catch(function () {
					button.disabled = false;
				});
			});
		})();
		</script>
		<?php
	}

	/**
	 * Format log time in site timezone.
	 *
	 * @param string $time ISO time.
	 * @return string
	 */
	private function format_log_time($time) {
		$timestamp = strtotime((string) $time);
		if (!$timestamp) {
			return '';
		}
		return wp_date(get_option('date_format') . ' ' . get_option('time_format'), $timestamp);
	}

	/**
	 * Pull app-level data out of the API client response.
	 *
	 * @param array $response Client response.
	 * @return mixed
	 */
	private function app_response_data($response) {
		if (!is_array($response) || !isset($response['data']) || !is_array($response['data'])) {
			return null;
		}
		return array_key_exists('data', $response['data']) ? $response['data']['data'] : $response['data'];
	}

	/**
	 * Diagnostic error message.
	 *
	 * @param array $response Client response.
	 * @return string
	 */
	private function diagnostic_error($response) {
		if (isset($response['error']['message'])) {
			return (string) $response['error']['message'];
		}
		if (isset($response['status'])) {
			return sprintf(__('HTTP status %d', 'whatsapi'), (int) $response['status']);
		}
		return __('Request failed.', 'whatsapi');
	}

	/**
	 * Diagnostic user label from /api/me.
	 *
	 * @param array $response Client response.
	 * @return string
	 */
	private function diagnostic_user_label($response) {
		$data = $this->app_response_data($response);
		if (is_array($data)) {
			$username = isset($data['username']) ? sanitize_text_field($data['username']) : '';
			$role = isset($data['role']) ? sanitize_text_field($data['role']) : '';
			if ($username || $role) {
				return trim($username . ($role ? ' (' . $role . ')' : ''));
			}
		}
		return __('Authenticated.', 'whatsapi');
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

	/**
	 * Render a textarea row.
	 *
	 * @param string $key Option key.
	 * @param string $label Label.
	 * @param array  $options Options.
	 * @param string $placeholder Placeholder.
	 * @return void
	 */
	private function textarea_row($key, $label, $options, $placeholder = '') {
		?>
		<tr>
			<th scope="row"><label for="whatsapi_<?php echo esc_attr($key); ?>"><?php echo esc_html($label); ?></label></th>
			<td>
				<textarea class="large-text code" rows="5" id="whatsapi_<?php echo esc_attr($key); ?>" name="<?php echo esc_attr(self::OPTION_NAME . '[' . $key . ']'); ?>" placeholder="<?php echo esc_attr($placeholder); ?>"><?php echo esc_textarea(isset($options[$key]) ? $options[$key] : ''); ?></textarea>
				<p class="description"><?php echo esc_html__('One WordPress action hook per line. When any listed hook fires, the plugin pushes a structured event to the app automation bridge.', 'whatsapi'); ?></p>
			</td>
		</tr>
		<?php
	}

	/**
	 * Render a select row.
	 *
	 * @param string $key Option key.
	 * @param string $label Label.
	 * @param array  $options Options.
	 * @param array  $choices Choices.
	 * @return void
	 */
	private function select_row($key, $label, $options, $choices) {
		?>
		<tr>
			<th scope="row"><label for="whatsapi_<?php echo esc_attr($key); ?>"><?php echo esc_html($label); ?></label></th>
			<td>
				<select id="whatsapi_<?php echo esc_attr($key); ?>" name="<?php echo esc_attr(self::OPTION_NAME . '[' . $key . ']'); ?>">
					<?php foreach ($choices as $value => $choice_label) : ?>
						<option value="<?php echo esc_attr($value); ?>" <?php selected(isset($options[$key]) ? $options[$key] : '', $value); ?>><?php echo esc_html($choice_label); ?></option>
					<?php endforeach; ?>
				</select>
			</td>
		</tr>
		<?php
	}
}
