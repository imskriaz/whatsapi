<?php
/**
 * WordPress, WooCommerce, and BuddyPress action hooks.
 *
 * @package WhatsApi
 */

if (!defined('ABSPATH')) {
	exit;
}

class WhatsApi_Integrations {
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
	 * Register supported action hooks.
	 *
	 * @return void
	 */
	public function init() {
		add_action('whatsapi_dispatch_event', array($this, 'dispatch_event'), 10, 3);

		if ($this->settings->get('enable_wp_hooks')) {
			add_action('user_register', array($this, 'on_user_register'), 10, 1);
			add_action('transition_post_status', array($this, 'on_transition_post_status'), 10, 3);
			add_action('comment_post', array($this, 'on_comment_post'), 10, 3);
		}

		if ($this->settings->get('enable_woocommerce_hooks')) {
			add_action('woocommerce_new_order', array($this, 'on_woocommerce_new_order'), 10, 2);
			add_action('woocommerce_order_status_changed', array($this, 'on_woocommerce_order_status_changed'), 10, 4);
		}

		if ($this->settings->get('enable_buddypress_hooks')) {
			add_action('bp_activity_posted_update', array($this, 'on_bp_activity_posted_update'), 10, 3);
			add_action('friends_friendship_accepted', array($this, 'on_bp_friendship_accepted'), 10, 3);
			add_action('messages_message_sent', array($this, 'on_bp_message_sent'), 10, 1);
		}

		foreach ($this->custom_action_hooks() as $hook) {
			add_action($hook, array($this, 'on_custom_action_hook'), 10, 10);
		}
	}

	/**
	 * Dispatch a normalized event to WhatsApi.
	 *
	 * @param string $event Event name.
	 * @param string $summary Human readable summary.
	 * @param array  $data Event data.
	 * @return array|null
	 */
	public function dispatch_event($event, $summary = '', $data = array()) {
		$options   = $this->settings->get_options();
		$endpoint  = $options['event_endpoint'];
		$recipient = trim((string) $options['event_recipient']);
		$source    = $this->source_for_event($event);

		$payload = array(
			'event'     => sanitize_key($event),
			'source'    => $source,
			'sessionId' => $options['session_id'],
			'summary'   => wp_strip_all_tags((string) $summary),
			'data'      => is_array($data) ? $data : array('value' => $data),
			'site'      => array(
				'name' => get_bloginfo('name'),
				'url'  => home_url('/'),
			),
			'timestamp' => gmdate('c'),
		);

		$payload = apply_filters('whatsapi_event_payload', $payload, $event, $summary, $data);

		if ($this->is_send_endpoint($endpoint)) {
			if (!$recipient || empty($payload['summary'])) {
				return null;
			}

			$response = $this->api_client->send_message(
				$recipient,
				$payload['summary'],
				array(
					'endpoint' => $endpoint,
					'sessionId' => $options['session_id'],
				)
			);
		} else {
			$response = $this->api_client->request('POST', $this->event_endpoint_for_source($endpoint, $source), $payload);
		}

		WhatsApi_Delivery_Log::add(
			'event',
			$source,
			$payload['summary'],
			$response,
			array(
				'event' => $payload['event'],
			)
		);
		do_action('whatsapi_event_dispatched', $event, $payload, $response);
		return $response;
	}

	/**
	 * Pick the WhatsApi automation source for a WordPress-side event.
	 *
	 * @param string $event Event name.
	 * @return string
	 */
	private function source_for_event($event) {
		$event = sanitize_key($event);
		if (0 === strpos($event, 'woocommerce_')) {
			return 'woocommerce';
		}
		if (
			0 === strpos($event, 'buddypress_')
			|| 0 === strpos($event, 'bp_')
			|| 0 === strpos($event, 'friends_')
			|| 0 === strpos($event, 'messages_')
			|| 0 === strpos($event, 'groups_')
			|| 0 === strpos($event, 'xprofile_')
		) {
			return 'buddypress';
		}
		return 'wordpress';
	}

	/**
	 * Configured custom action hooks.
	 *
	 * @return array
	 */
	private function custom_action_hooks() {
		$raw = (string) $this->settings->get('custom_action_hooks', '');
		$hooks = array();
		foreach (preg_split('/\r?\n|,/', $raw) as $line) {
			$hook = sanitize_key(trim($line));
			if (!$hook || 0 === strpos($hook, '#')) {
				continue;
			}
			$hooks[] = $hook;
		}
		return array_values(array_unique($hooks));
	}

	/**
	 * Dispatch configured custom hook events.
	 *
	 * @return void
	 */
	public function on_custom_action_hook() {
		$hook = current_filter();
		$args = func_get_args();
		$this->dispatch_event(
			$hook,
			sprintf(__('Custom WordPress action fired: %s', 'whatsapi'), $hook),
			array(
				'hook'      => $hook,
				'arg_count' => count($args),
				'args'      => $this->safe_action_args($args),
			)
		);
	}

	/**
	 * Convert action arguments to compact, safe metadata.
	 *
	 * @param array $args Hook arguments.
	 * @return array
	 */
	private function safe_action_args($args) {
		$out = array();
		foreach (array_slice((array) $args, 0, 10) as $index => $arg) {
			$out[] = $this->safe_action_arg($arg, $index);
		}
		return $out;
	}

	/**
	 * Convert one action argument to safe metadata.
	 *
	 * @param mixed $arg Hook argument.
	 * @param int   $index Argument index.
	 * @return mixed
	 */
	private function safe_action_arg($arg, $index) {
		if (is_null($arg) || is_bool($arg) || is_int($arg) || is_float($arg)) {
			return $arg;
		}
		if (is_string($arg)) {
			return wp_trim_words(wp_strip_all_tags($arg), 40);
		}
		if (is_array($arg)) {
			$summary = array();
			foreach (array_slice($arg, 0, 12, true) as $key => $value) {
				if (is_scalar($value) || null === $value) {
					$summary[sanitize_key($key)] = is_string($value) ? wp_trim_words(wp_strip_all_tags($value), 20) : $value;
				} else {
					$summary[sanitize_key($key)] = is_object($value) ? get_class($value) : gettype($value);
				}
			}
			return $summary;
		}
		if (is_object($arg)) {
			$summary = array(
				'class' => get_class($arg),
			);
			if (isset($arg->ID)) {
				$summary['id'] = $arg->ID;
			} elseif (method_exists($arg, 'get_id')) {
				$summary['id'] = $arg->get_id();
			}
			return $summary;
		}
		return array(
			'index' => $index,
			'type'  => gettype($arg),
		);
	}

	/**
	 * Resolve structured event endpoint placeholders.
	 *
	 * @param string $endpoint Endpoint setting.
	 * @param string $source Event source.
	 * @return string
	 */
	private function event_endpoint_for_source($endpoint, $source) {
		$endpoint = trim((string) $endpoint);
		if (false !== strpos($endpoint, '{source}')) {
			return str_replace('{source}', $source, $endpoint);
		}
		if (preg_match('#/api/automation/events/?$#', $endpoint)) {
			return rtrim($endpoint, '/') . '/' . $source;
		}
		return $endpoint;
	}

	/**
	 * WordPress user registration.
	 *
	 * @param int $user_id User ID.
	 * @return void
	 */
	public function on_user_register($user_id) {
		if (!$this->settings->get('notify_user_register')) {
			return;
		}

		$user = get_userdata($user_id);
		if (!$user) {
			return;
		}

		$this->dispatch_event(
			'wordpress_user_register',
			sprintf(__('New WordPress user: %1$s <%2$s>', 'whatsapi'), $user->user_login, $user->user_email),
			array(
				'user_id' => $user_id,
				'login'   => $user->user_login,
				'email'   => $user->user_email,
			)
		);
	}

	/**
	 * WordPress post publish transition.
	 *
	 * @param string  $new_status New status.
	 * @param string  $old_status Old status.
	 * @param WP_Post $post Post object.
	 * @return void
	 */
	public function on_transition_post_status($new_status, $old_status, $post) {
		if (!$this->settings->get('notify_publish_post') || 'publish' !== $new_status || 'publish' === $old_status || wp_is_post_revision($post)) {
			return;
		}

		$this->dispatch_event(
			'wordpress_publish_post',
			sprintf(__('Published: %s', 'whatsapi'), get_the_title($post)),
			array(
				'post_id' => $post->ID,
				'type'    => $post->post_type,
				'url'     => get_permalink($post),
			)
		);
	}

	/**
	 * WordPress comment notification.
	 *
	 * @param int        $comment_id Comment ID.
	 * @param int|string $approved Approval status.
	 * @param array      $commentdata Raw comment data.
	 * @return void
	 */
	public function on_comment_post($comment_id, $approved, $commentdata) {
		if (!$this->settings->get('notify_comment_post') || 1 !== (int) $approved) {
			return;
		}

		$comment = get_comment($comment_id);
		if (!$comment) {
			return;
		}

		$this->dispatch_event(
			'wordpress_comment_post',
			sprintf(__('New approved comment from %s', 'whatsapi'), $comment->comment_author),
			array(
				'comment_id' => $comment_id,
				'post_id'    => (int) $comment->comment_post_ID,
				'author'     => $comment->comment_author,
			)
		);
	}

	/**
	 * WooCommerce new order.
	 *
	 * @param int      $order_id Order ID.
	 * @param WC_Order $order Order object.
	 * @return void
	 */
	public function on_woocommerce_new_order($order_id, $order = null) {
		if (!$this->settings->get('notify_wc_new_order')) {
			return;
		}

		$order = $order ? $order : (function_exists('wc_get_order') ? wc_get_order($order_id) : null);
		if (!$order) {
			return;
		}

		$this->dispatch_event(
			'woocommerce_new_order',
			sprintf(__('New WooCommerce order #%1$s: %2$s', 'whatsapi'), $order->get_order_number(), wp_strip_all_tags($order->get_formatted_order_total())),
			array(
				'order_id' => $order_id,
				'status'   => $order->get_status(),
				'total'    => $order->get_total(),
				'currency' => $order->get_currency(),
				'email'    => $order->get_billing_email(),
				'phone'    => $order->get_billing_phone(),
			)
		);
	}

	/**
	 * WooCommerce order status change.
	 *
	 * @param int      $order_id Order ID.
	 * @param string   $old_status Old status.
	 * @param string   $new_status New status.
	 * @param WC_Order $order Order object.
	 * @return void
	 */
	public function on_woocommerce_order_status_changed($order_id, $old_status, $new_status, $order = null) {
		if (!$this->settings->get('notify_wc_order_status')) {
			return;
		}

		$order = $order ? $order : (function_exists('wc_get_order') ? wc_get_order($order_id) : null);
		if (!$order) {
			return;
		}

		$this->dispatch_event(
			'woocommerce_order_status_changed',
			sprintf(__('Order #%1$s changed from %2$s to %3$s', 'whatsapi'), $order->get_order_number(), $old_status, $new_status),
			array(
				'order_id'    => $order_id,
				'old_status'  => $old_status,
				'new_status'  => $new_status,
				'total'       => $order->get_total(),
				'customer_id' => $order->get_customer_id(),
			)
		);
	}

	/**
	 * BuddyPress activity update.
	 *
	 * @param string $content Activity content.
	 * @param int    $user_id User ID.
	 * @param int    $activity_id Activity ID.
	 * @return void
	 */
	public function on_bp_activity_posted_update($content, $user_id, $activity_id) {
		if (!$this->settings->get('notify_bp_activity_update')) {
			return;
		}

		$user = get_userdata($user_id);
		$this->dispatch_event(
			'buddypress_activity_update',
			sprintf(__('BuddyPress activity from %s', 'whatsapi'), $user ? $user->display_name : '#' . $user_id),
			array(
				'user_id'     => $user_id,
				'activity_id' => $activity_id,
				'content'     => wp_strip_all_tags($content),
			)
		);
	}

	/**
	 * BuddyPress friendship accepted.
	 *
	 * @param int $friendship_id Friendship ID.
	 * @param int $initiator_user_id Initiator user ID.
	 * @param int $friend_user_id Friend user ID.
	 * @return void
	 */
	public function on_bp_friendship_accepted($friendship_id, $initiator_user_id, $friend_user_id) {
		if (!$this->settings->get('notify_bp_friendship')) {
			return;
		}

		$this->dispatch_event(
			'buddypress_friendship_accepted',
			sprintf(__('BuddyPress friendship accepted: %1$d and %2$d', 'whatsapi'), $initiator_user_id, $friend_user_id),
			array(
				'friendship_id'     => $friendship_id,
				'initiator_user_id' => $initiator_user_id,
				'friend_user_id'    => $friend_user_id,
			)
		);
	}

	/**
	 * BuddyPress private message sent.
	 *
	 * @param object $message Message object.
	 * @return void
	 */
	public function on_bp_message_sent($message) {
		if (!$this->settings->get('notify_bp_message')) {
			return;
		}

		$this->dispatch_event(
			'buddypress_message_sent',
			__('BuddyPress private message sent', 'whatsapi'),
			array(
				'id'        => isset($message->id) ? $message->id : null,
				'sender_id' => isset($message->sender_id) ? $message->sender_id : null,
				'subject'   => isset($message->subject) ? $message->subject : '',
			)
		);
	}

	/**
	 * Detect the built-in send endpoint.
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
