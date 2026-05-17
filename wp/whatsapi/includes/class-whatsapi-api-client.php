<?php
/**
 * WhatsApi HTTP client.
 *
 * @package WhatsApi
 */

if (!defined('ABSPATH')) {
	exit;
}

class WhatsApi_API_Client {
	/**
	 * Settings service.
	 *
	 * @var WhatsApi_Settings
	 */
	private $settings;

	/**
	 * Constructor.
	 *
	 * @param WhatsApi_Settings $settings Settings service.
	 */
	public function __construct($settings) {
		$this->settings = $settings;
	}

	/**
	 * Call any WhatsApi endpoint with the saved API key.
	 *
	 * @param string $method HTTP method.
	 * @param string $endpoint API path or absolute URL.
	 * @param array  $body Request body.
	 * @param array  $args Extra wp_remote_request arguments.
	 * @return array
	 */
	public function request($method, $endpoint, $body = array(), $args = array()) {
		$method   = strtoupper(sanitize_key($method ? $method : 'POST'));
		$endpoint = trim((string) $endpoint);
		$url      = $this->build_url($endpoint);
		$options  = $this->settings->get_options();
		$timeout  = isset($options['timeout']) ? absint($options['timeout']) : 20;

		if (!$url) {
			return $this->error('missing_endpoint', __('WhatsApi endpoint is required.', 'whatsapi'));
		}

		$headers = array(
			'Accept'       => 'application/json',
			'Content-Type' => 'application/json',
		);

		if (!empty($options['api_key'])) {
			$headers['x-api-key'] = $options['api_key'];
		}

		$request_args = wp_parse_args(
			$args,
			array(
				'method'  => $method,
				'timeout' => max(3, $timeout),
				'headers' => $headers,
			)
		);

		$request_args['headers'] = array_merge($headers, isset($args['headers']) && is_array($args['headers']) ? $args['headers'] : array());

		if ('GET' === $method && !empty($body)) {
			$url = add_query_arg($body, $url);
		} elseif (!empty($body)) {
			$request_args['body'] = wp_json_encode($body);
		}

		$response = wp_remote_request($url, $request_args);

		if (is_wp_error($response)) {
			return $this->error($response->get_error_code(), $response->get_error_message());
		}

		$status = (int) wp_remote_retrieve_response_code($response);
		$raw    = (string) wp_remote_retrieve_body($response);
		$data   = null;

		if ('' !== $raw) {
			$data = json_decode($raw, true);
			if (JSON_ERROR_NONE !== json_last_error()) {
				$data = $raw;
			}
		}

		$success = $status >= 200 && $status < 300;
		if (is_array($data) && array_key_exists('success', $data)) {
			$success = $success && (bool) $data['success'];
		}

		return array(
			'success' => $success,
			'status'  => $status,
			'data'    => $data,
			'error'   => $success ? null : $this->response_error_message($data, $status),
			'url'     => $url,
		);
	}

	/**
	 * Send a text message using /api/send by default.
	 *
	 * @param string $to Phone, JID, or chat id.
	 * @param string $message Message text.
	 * @param array  $args Extra WhatsApi payload fields.
	 * @return array
	 */
	public function send_message($to, $message, $args = array()) {
		$options  = $this->settings->get_options();
		$endpoint = !empty($args['endpoint']) ? $args['endpoint'] : $options['send_endpoint'];
		unset($args['endpoint']);

		$payload = array_merge(
			array(
				'sessionId' => $options['session_id'],
				'chatId'    => $to,
				'type'      => 'text',
				'message'   => $message,
			),
			$args
		);

		return $this->request('POST', $endpoint, array_filter($payload, array($this, 'keep_payload_value')));
	}

	/**
	 * Build a full request URL.
	 *
	 * @param string $endpoint API path or absolute URL.
	 * @return string
	 */
	public function build_url($endpoint) {
		$endpoint = trim((string) $endpoint);
		if (!$endpoint) {
			return '';
		}

		if (preg_match('#^https?://#i', $endpoint)) {
			return esc_url_raw($endpoint);
		}

		$options  = $this->settings->get_options();
		$base_url = rtrim((string) $options['base_url'], '/');
		if (!$base_url) {
			return '';
		}

		return esc_url_raw($base_url . '/' . ltrim($endpoint, '/'));
	}

	/**
	 * Keep false and zero payload values while removing empty strings/nulls.
	 *
	 * @param mixed $value Value.
	 * @return bool
	 */
	public function keep_payload_value($value) {
		return null !== $value && '' !== $value;
	}

	/**
	 * Normalize request errors.
	 *
	 * @param string $code Error code.
	 * @param string $message Error message.
	 * @return array
	 */
	private function error($code, $message) {
		return array(
			'success' => false,
			'status'  => 0,
			'data'    => null,
			'error'   => array(
				'code'    => $code,
				'message' => $message,
			),
			'url'     => '',
		);
	}

	/**
	 * Extract a readable error from an API response.
	 *
	 * @param mixed $data Response body.
	 * @param int   $status HTTP status.
	 * @return array
	 */
	private function response_error_message($data, $status) {
		$message = sprintf(__('WhatsApi request failed with HTTP %d.', 'whatsapi'), $status);

		if (is_array($data)) {
			if (!empty($data['message'])) {
				$message = $data['message'];
			} elseif (!empty($data['error'])) {
				$message = is_string($data['error']) ? $data['error'] : wp_json_encode($data['error']);
			}
		} elseif (is_string($data) && '' !== $data) {
			$message = wp_strip_all_tags($data);
		}

		return array(
			'code'    => 'http_error',
			'message' => $message,
		);
	}
}
