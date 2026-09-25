<?php
/**
 * WhatsApi contact shortcode.
 *
 * @package WhatsApi
 */

if (!defined('ABSPATH')) {
	exit;
}

class WhatsApi_Contact_Form {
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
	 * Register shortcode and submit handler.
	 *
	 * @return void
	 */
	public function init() {
		if ($this->settings->get('enable_contact_shortcode')) {
			add_shortcode('whatsapi_contact', array($this, 'render_shortcode'));
			add_action('wp_enqueue_scripts', array($this, 'enqueue_assets'));
			add_action('template_redirect', array($this, 'maybe_handle_submit'));
		}
	}

	/**
	 * Enqueue small form stylesheet.
	 *
	 * @return void
	 */
	public function enqueue_assets() {
		wp_register_style('whatsapi-contact', WHATSAPI_WP_URL . 'assets/contact.css', array(), WHATSAPI_WP_VERSION);
	}

	/**
	 * Render contact form shortcode.
	 *
	 * @param array $atts Shortcode attributes.
	 * @return string
	 */
	public function render_shortcode($atts = array()) {
		wp_enqueue_style('whatsapi-contact');

		$atts = shortcode_atts(
			array(
				'title'       => __('Contact us', 'whatsapi'),
				'show_phone'  => 'yes',
				'button_text' => __('Send', 'whatsapi'),
			),
			$atts,
			'whatsapi_contact'
		);

		$status = isset($_GET['whatsapi_contact']) ? sanitize_key(wp_unslash($_GET['whatsapi_contact'])) : '';
		ob_start();
		?>
		<form class="whatsapi-contact-form" method="post">
			<?php if (!empty($atts['title'])) : ?>
				<h3><?php echo esc_html($atts['title']); ?></h3>
			<?php endif; ?>

			<?php if ('sent' === $status) : ?>
				<div class="whatsapi-contact-notice whatsapi-contact-notice-success"><?php echo esc_html($this->settings->get('contact_success_message')); ?></div>
			<?php elseif ('failed' === $status) : ?>
				<div class="whatsapi-contact-notice whatsapi-contact-notice-error"><?php echo esc_html__('Could not send your message. Please try again.', 'whatsapi'); ?></div>
			<?php endif; ?>

			<p>
				<label><?php echo esc_html__('Name', 'whatsapi'); ?></label>
				<input type="text" name="whatsapi_name" autocomplete="name" required />
			</p>
			<p>
				<label><?php echo esc_html__('Email', 'whatsapi'); ?></label>
				<input type="email" name="whatsapi_email" autocomplete="email" required />
			</p>
			<?php if ('yes' === strtolower($atts['show_phone'])) : ?>
				<p>
					<label><?php echo esc_html__('Phone', 'whatsapi'); ?></label>
					<input type="tel" name="whatsapi_phone" autocomplete="tel" />
				</p>
			<?php endif; ?>
			<p>
				<label><?php echo esc_html__('Message', 'whatsapi'); ?></label>
				<textarea name="whatsapi_message" rows="5" required></textarea>
			</p>
			<input type="text" name="whatsapi_website" value="" tabindex="-1" autocomplete="off" class="whatsapi-hp" aria-hidden="true" />
			<?php wp_nonce_field('whatsapi_contact_submit', 'whatsapi_nonce'); ?>
			<button type="submit" name="whatsapi_contact_submit" value="1"><?php echo esc_html($atts['button_text']); ?></button>
		</form>
		<?php
		return ob_get_clean();
	}

	/**
	 * Handle shortcode form submission.
	 *
	 * @return void
	 */
	public function maybe_handle_submit() {
		if (empty($_POST['whatsapi_contact_submit'])) {
			return;
		}

		if (!isset($_POST['whatsapi_nonce']) || !wp_verify_nonce(sanitize_text_field(wp_unslash($_POST['whatsapi_nonce'])), 'whatsapi_contact_submit')) {
			$this->redirect_with_status('failed');
		}

		if (!empty($_POST['whatsapi_website'])) {
			$this->redirect_with_status('sent');
		}

		$contact = array(
			'name'    => isset($_POST['whatsapi_name']) ? sanitize_text_field(wp_unslash($_POST['whatsapi_name'])) : '',
			'email'   => isset($_POST['whatsapi_email']) ? sanitize_email(wp_unslash($_POST['whatsapi_email'])) : '',
			'phone'   => isset($_POST['whatsapi_phone']) ? sanitize_text_field(wp_unslash($_POST['whatsapi_phone'])) : '',
			'message' => isset($_POST['whatsapi_message']) ? sanitize_textarea_field(wp_unslash($_POST['whatsapi_message'])) : '',
			'page'    => wp_get_referer() ? esc_url_raw(wp_get_referer()) : home_url('/'),
		);

		if (!$contact['name'] || !$contact['email'] || !$contact['message']) {
			$this->redirect_with_status('failed');
		}

		$response = $this->send_contact($contact);
		WhatsApi_Delivery_Log::add(
			'contact',
			'wordpress',
			sprintf('Contact form: %s', $contact['email']),
			$response,
			array(
				'page' => $contact['page'],
			)
		);
		do_action('whatsapi_contact_submitted', $contact, $response);

		$this->redirect_with_status(!empty($response['success']) ? 'sent' : 'failed');
	}

	/**
	 * Send contact data to configured endpoint.
	 *
	 * @param array $contact Contact payload.
	 * @return array
	 */
	private function send_contact($contact) {
		$options  = $this->settings->get_options();
		$endpoint = $options['contact_endpoint'];
		$message  = sprintf(
			"New website contact\nName: %s\nEmail: %s\nPhone: %s\nMessage: %s\nPage: %s",
			$contact['name'],
			$contact['email'],
			$contact['phone'] ? $contact['phone'] : '-',
			$contact['message'],
			$contact['page']
		);

		if ($this->is_send_endpoint($endpoint)) {
			if (empty($options['contact_recipient'])) {
				return array(
					'success' => false,
					'error'   => array(
						'code'    => 'missing_contact_recipient',
						'message' => __('Contact recipient is not configured.', 'whatsapi'),
					),
				);
			}

			return $this->api_client->send_message(
				$options['contact_recipient'],
				$message,
				array(
					'endpoint'  => $endpoint,
					'sessionId' => $options['session_id'],
				)
			);
		}

		return $this->api_client->request(
			'POST',
			$endpoint,
			array(
				'event'     => 'contact.submit',
				'contact'   => $contact,
				'message'   => $message,
				'site'      => array(
					'name' => get_bloginfo('name'),
					'url'  => home_url('/'),
				),
				'timestamp' => gmdate('c'),
			)
		);
	}

	/**
	 * Redirect after POST to avoid resubmission.
	 *
	 * @param string $status sent|failed.
	 * @return void
	 */
	private function redirect_with_status($status) {
		$url = remove_query_arg('whatsapi_contact', wp_get_referer() ? wp_get_referer() : home_url('/'));
		wp_safe_redirect(add_query_arg('whatsapi_contact', $status, $url));
		exit;
	}

	/**
	 * Detect the built-in WhatsApi send endpoint.
	 *
	 * @param string $endpoint Endpoint.
	 * @return bool
	 */
	private function is_send_endpoint($endpoint) {
		$path = wp_parse_url($endpoint, PHP_URL_PATH);
		if (!$path) {
			$path = $endpoint;
		}

		return '/api/send' === rtrim('/' . ltrim((string) $path, '/'), '/');
	}
}
