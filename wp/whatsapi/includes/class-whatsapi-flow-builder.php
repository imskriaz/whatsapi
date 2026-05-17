<?php
/**
 * WordPress-side flow builder that saves flows in the WhatsApi app.
 *
 * @package WhatsApi
 */

if (!defined('ABSPATH')) {
	exit;
}

class WhatsApi_Flow_Builder {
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
	 * Constructor.
	 *
	 * @param WhatsApi_Settings   $settings Settings service.
	 * @param WhatsApi_API_Client $api_client API client.
	 */
	public function __construct($settings, $api_client) {
		$this->settings   = $settings;
		$this->api_client = $api_client;
	}

	/**
	 * Register admin UI and AJAX handlers.
	 *
	 * @return void
	 */
	public function init() {
		add_action('admin_menu', array($this, 'add_page'));
		add_action('admin_enqueue_scripts', array($this, 'enqueue_assets'));
		add_action('wp_ajax_whatsapi_flow_list', array($this, 'ajax_list'));
		add_action('wp_ajax_whatsapi_flow_catalog', array($this, 'ajax_catalog'));
		add_action('wp_ajax_whatsapi_flow_create', array($this, 'ajax_create'));
		add_action('wp_ajax_whatsapi_flow_update', array($this, 'ajax_update'));
		add_action('wp_ajax_whatsapi_flow_delete', array($this, 'ajax_delete'));
		add_action('wp_ajax_whatsapi_flow_push_event', array($this, 'ajax_push_event'));
	}

	/**
	 * Add flow builder page.
	 *
	 * @return void
	 */
	public function add_page() {
		add_options_page(
			__('WhatsApi Flows', 'whatsapi'),
			__('WhatsApi Flows', 'whatsapi'),
			'manage_options',
			'whatsapi-flows',
			array($this, 'render_page')
		);
	}

	/**
	 * Enqueue builder assets.
	 *
	 * @param string $hook Admin hook.
	 * @return void
	 */
	public function enqueue_assets($hook) {
		if ('settings_page_whatsapi-flows' !== $hook) {
			return;
		}

		wp_enqueue_style('whatsapi-flow-builder', WHATSAPI_WP_URL . 'assets/flow-builder.css', array(), WHATSAPI_WP_VERSION);
		wp_enqueue_script('whatsapi-flow-builder', WHATSAPI_WP_URL . 'assets/flow-builder.js', array(), WHATSAPI_WP_VERSION, true);
		wp_localize_script(
			'whatsapi-flow-builder',
			'WhatsApiFlowBuilder',
			array(
				'ajaxUrl'   => admin_url('admin-ajax.php'),
				'nonce'     => wp_create_nonce('whatsapi_flow_builder'),
				'sessionId' => $this->settings->get('session_id', ''),
			)
		);
	}

	/**
	 * Render builder page.
	 *
	 * @return void
	 */
	public function render_page() {
		if (!current_user_can('manage_options')) {
			return;
		}
		?>
		<div class="wrap whatsapi-flow-wrap">
			<h1><?php echo esc_html__('WhatsApi Flow Builder', 'whatsapi'); ?></h1>
			<p><?php echo esc_html__('Build WordPress, BuddyPress, and WooCommerce automations here. Flows are saved in the WhatsApi app and show in the main Automation screen.', 'whatsapi'); ?></p>

			<div id="whatsapiFlowBuilder" class="whatsapi-flow-builder">
				<div class="whatsapi-flow-toolbar">
					<button type="button" class="button button-primary" data-action="new-flow"><?php echo esc_html__('New flow', 'whatsapi'); ?></button>
					<button type="button" class="button" data-action="refresh"><?php echo esc_html__('Refresh from app', 'whatsapi'); ?></button>
					<a class="button" href="<?php echo esc_url(rtrim($this->settings->get('base_url'), '/') . '/automation'); ?>" target="_blank" rel="noopener"><?php echo esc_html__('Open app automation', 'whatsapi'); ?></a>
				</div>
				<div class="whatsapi-flow-status" data-role="status"></div>
				<div class="whatsapi-flow-grid">
					<section class="whatsapi-flow-list-panel">
						<h2><?php echo esc_html__('Saved in app', 'whatsapi'); ?></h2>
						<div data-role="flow-list" class="whatsapi-flow-list"></div>
					</section>
					<section class="whatsapi-flow-canvas-panel">
						<h2><?php echo esc_html__('Builder', 'whatsapi'); ?></h2>
						<form data-role="flow-form" class="whatsapi-flow-form">
							<input type="hidden" name="id" />
							<input type="hidden" name="revision" />
							<label>
								<span><?php echo esc_html__('Flow name', 'whatsapi'); ?></span>
								<input type="text" name="name" required />
							</label>
							<label>
								<span><?php echo esc_html__('Trigger node', 'whatsapi'); ?></span>
								<select name="triggerType">
									<option value="trigger_wordpress"><?php echo esc_html__('WordPress', 'whatsapi'); ?></option>
									<option value="trigger_buddypress"><?php echo esc_html__('BuddyPress', 'whatsapi'); ?></option>
									<option value="trigger_woocommerce"><?php echo esc_html__('WooCommerce', 'whatsapi'); ?></option>
								</select>
							</label>
							<label>
								<span><?php echo esc_html__('WhatsApp recipient', 'whatsapi'); ?></span>
								<input type="text" name="chatId" placeholder="8801xxxxxxxxx" />
							</label>
							<label>
								<span><?php echo esc_html__('Message template', 'whatsapi'); ?></span>
								<textarea name="message" rows="5">New {{source}} event: {{summary}}</textarea>
							</label>
							<label>
								<span><?php echo esc_html__('Action node', 'whatsapi'); ?></span>
								<select name="actionType">
									<option value="send_message"><?php echo esc_html__('Send WhatsApp message', 'whatsapi'); ?></option>
									<option value="call_api"><?php echo esc_html__('Call API / webhook', 'whatsapi'); ?></option>
								</select>
							</label>
							<label data-action-field="call_api">
								<span><?php echo esc_html__('API method', 'whatsapi'); ?></span>
								<select name="httpMethod">
									<option value="POST">POST</option>
									<option value="PUT">PUT</option>
									<option value="PATCH">PATCH</option>
									<option value="GET">GET</option>
								</select>
							</label>
							<label data-action-field="call_api">
								<span><?php echo esc_html__('API URL', 'whatsapi'); ?></span>
								<input type="url" name="httpUrl" placeholder="https://example.com/webhook" />
							</label>
							<label data-action-field="call_api">
								<span><?php echo esc_html__('API body template', 'whatsapi'); ?></span>
								<textarea name="httpBody" rows="5">{ "source": "{{source}}", "event": "{{event}}", "summary": "{{summary}}" }</textarea>
							</label>
							<label class="whatsapi-flow-checkbox">
								<input type="checkbox" name="enabled" value="1" checked />
								<span><?php echo esc_html__('Enable flow in app', 'whatsapi'); ?></span>
							</label>
							<div class="whatsapi-flow-canvas" aria-hidden="true">
								<div class="whatsapi-flow-node whatsapi-flow-node-trigger" data-role="trigger-node">WordPress</div>
								<div class="whatsapi-flow-edge"></div>
								<div class="whatsapi-flow-node whatsapi-flow-node-action">Send Message</div>
							</div>
							<div class="whatsapi-flow-actions">
								<button type="submit" class="button button-primary"><?php echo esc_html__('Save to app', 'whatsapi'); ?></button>
								<button type="button" class="button" data-action="push-sample"><?php echo esc_html__('Push sample event', 'whatsapi'); ?></button>
								<button type="button" class="button" data-action="push-sync"><?php echo esc_html__('Sync current data', 'whatsapi'); ?></button>
								<button type="button" class="button button-link-delete" data-action="delete-flow"><?php echo esc_html__('Delete', 'whatsapi'); ?></button>
							</div>
						</form>
					</section>
				</div>
			</div>
		</div>
		<?php
	}

	/**
	 * List app flows.
	 *
	 * @return void
	 */
	public function ajax_list() {
		$this->require_ajax_access();
		$session_id = $this->settings->get('session_id', '');
		$response   = $this->api_client->request('GET', '/api/automation/flows', array('sessionId' => $session_id));
		wp_send_json($response);
	}

	/**
	 * Return app automation node catalog.
	 *
	 * @return void
	 */
	public function ajax_catalog() {
		$this->require_ajax_access();
		$response = $this->api_client->request('GET', '/api/automation/nodes');
		wp_send_json($response);
	}

	/**
	 * Create a flow in the app.
	 *
	 * @return void
	 */
	public function ajax_create() {
		$this->require_ajax_access();
		$payload  = $this->flow_request_payload();
		$response = $this->api_client->request('POST', '/api/automation/flows', $payload);
		wp_send_json($response);
	}

	/**
	 * Update a flow in the app.
	 *
	 * @return void
	 */
	public function ajax_update() {
		$this->require_ajax_access();
		$id = isset($_POST['id']) ? absint($_POST['id']) : 0;
		if (!$id) {
			wp_send_json_error(array('message' => __('Flow id is required.', 'whatsapi')), 400);
		}

		$payload  = $this->flow_request_payload();
		$response = $this->api_client->request('PUT', '/api/automation/flows/' . $id, $payload);
		wp_send_json($response);
	}

	/**
	 * Delete a flow in the app.
	 *
	 * @return void
	 */
	public function ajax_delete() {
		$this->require_ajax_access();
		$id = isset($_POST['id']) ? absint($_POST['id']) : 0;
		if (!$id) {
			wp_send_json_error(array('message' => __('Flow id is required.', 'whatsapi')), 400);
		}

		$response = $this->api_client->request('DELETE', '/api/automation/flows/' . $id);
		wp_send_json($response);
	}

	/**
	 * Push a sample or sync event to the app automation runtime.
	 *
	 * @return void
	 */
	public function ajax_push_event() {
		$this->require_ajax_access();

		$source = isset($_POST['source']) ? sanitize_key(wp_unslash($_POST['source'])) : 'wordpress';
		$mode   = isset($_POST['mode']) ? sanitize_key(wp_unslash($_POST['mode'])) : 'sample';
		if (!in_array($source, array('wordpress', 'buddypress', 'woocommerce'), true)) {
			$source = 'wordpress';
		}
		if (!in_array($mode, array('sample', 'sync'), true)) {
			$mode = 'sample';
		}

		$options = $this->settings->get_options();
		$payload = 'sync' === $mode
			? WhatsApi_Sync::build_sync_payload($source, $options['session_id'])
			: $this->build_sample_payload($source, $options['session_id']);

		$response = $this->api_client->request('POST', '/api/automation/events/' . $source, $payload);
		WhatsApi_Delivery_Log::add(
			'push',
			$source,
			$payload['summary'],
			$response,
			array(
				'mode'  => $mode,
				'event' => $payload['event'],
			)
		);
		wp_send_json($response);
	}

	/**
	 * Verify current AJAX request.
	 *
	 * @return void
	 */
	private function require_ajax_access() {
		check_ajax_referer('whatsapi_flow_builder', 'nonce');
		if (!current_user_can('manage_options')) {
			wp_send_json_error(array('message' => __('Permission denied.', 'whatsapi')), 403);
		}
	}

	/**
	 * Build the app flow payload from POST.
	 *
	 * @return array
	 */
	private function flow_request_payload() {
		$session_id   = $this->settings->get('session_id', '');
		$name         = isset($_POST['name']) ? sanitize_text_field(wp_unslash($_POST['name'])) : '';
		$trigger_type = isset($_POST['triggerType']) ? sanitize_key(wp_unslash($_POST['triggerType'])) : 'trigger_wordpress';
		$chat_id      = isset($_POST['chatId']) ? sanitize_text_field(wp_unslash($_POST['chatId'])) : '';
		$message      = isset($_POST['message']) ? sanitize_textarea_field(wp_unslash($_POST['message'])) : '';
		$action_type  = isset($_POST['actionType']) ? sanitize_key(wp_unslash($_POST['actionType'])) : 'send_message';
		$http_method  = isset($_POST['httpMethod']) ? sanitize_text_field(wp_unslash($_POST['httpMethod'])) : 'POST';
		$http_url     = isset($_POST['httpUrl']) ? esc_url_raw(wp_unslash($_POST['httpUrl'])) : '';
		$http_body    = isset($_POST['httpBody']) ? sanitize_textarea_field(wp_unslash($_POST['httpBody'])) : '';
		$enabled      = !empty($_POST['enabled']);
		$revision     = isset($_POST['revision']) ? sanitize_text_field(wp_unslash($_POST['revision'])) : '';

		if (!in_array($trigger_type, array('trigger_wordpress', 'trigger_buddypress', 'trigger_woocommerce'), true)) {
			$trigger_type = 'trigger_wordpress';
		}

		return array(
			'sessionId'  => $session_id,
			'name'       => $name,
			'enabled'    => $enabled,
			'revision'   => $revision,
			'definition' => $this->build_definition($trigger_type, $chat_id, $message, $action_type, $http_method, $http_url, $http_body),
		);
	}

	/**
	 * Build an app automation definition.
	 *
	 * @param string $trigger_type Trigger node type.
	 * @param string $chat_id Target chat.
	 * @param string $message Message template.
	 * @return array
	 */
	private function build_definition($trigger_type, $chat_id, $message, $action_type = 'send_message', $http_method = 'POST', $http_url = '', $http_body = '') {
		$action_node = array(
			'id'   => 'send_message',
			'type' => 'action_send',
			'x'    => 430,
			'y'    => 140,
			'data' => array(
				'label'       => __('Send message', 'whatsapi'),
				'contentType' => 'text',
				'chatId'      => $chat_id,
				'message'     => $message,
			),
		);

		if ('call_api' === $action_type) {
			$action_node = array(
				'id'   => 'call_api',
				'type' => 'action_http',
				'x'    => 430,
				'y'    => 140,
				'data' => array(
					'label'  => __('Call API', 'whatsapi'),
					'method' => strtoupper($http_method),
					'url'    => $http_url,
					'body'   => $http_body,
				),
			);
		}

		return array(
			'settings' => array(
				'context'   => array(
					'key'        => 'wordpress',
					'ttlMinutes' => 10,
				),
				'variables' => array(),
			),
			'nodes'    => array(
				array(
					'id'   => 'wp_trigger',
					'type' => $trigger_type,
					'x'    => 80,
					'y'    => 140,
					'data' => array(
						'label' => str_replace('trigger_', '', $trigger_type),
					),
				),
				$action_node,
			),
			'edges'    => array(
				array(
					'id'       => 'wp_trigger_to_send',
					'from'     => 'wp_trigger',
					'to'       => $action_node['id'],
					'when'     => 'always',
					'fieldMap' => array(),
				),
			),
		);
	}

	/**
	 * Build a sample event for flow testing.
	 *
	 * @param string $source Event source.
	 * @param string $session_id WhatsApi session id.
	 * @return array
	 */
	private function build_sample_payload($source, $session_id) {
		$event = $source . '_sample';
		return array(
			'sessionId' => $session_id,
			'source'    => $source,
			'event'     => $event,
			'summary'   => sprintf(__('Sample %s event from WordPress plugin', 'whatsapi'), $source),
			'data'      => array(
				'mode'      => 'sample',
				'entityId'  => 'sample-1',
				'email'     => get_option('admin_email'),
				'timestamp' => gmdate('c'),
			),
			'site'      => array(
				'name' => get_bloginfo('name'),
				'url'  => home_url('/'),
			),
			'timestamp' => gmdate('c'),
		);
	}

}
