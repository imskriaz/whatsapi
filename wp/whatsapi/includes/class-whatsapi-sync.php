<?php
/**
 * Scheduled and manual source sync payloads.
 *
 * @package WhatsApi
 */

if (!defined('ABSPATH')) {
	exit;
}

class WhatsApi_Sync {
	const CRON_HOOK = 'whatsapi_scheduled_sync';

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
	 * Register hooks.
	 *
	 * @return void
	 */
	public function init() {
		add_action(self::CRON_HOOK, array($this, 'run_scheduled_sync'));
		add_action('update_option_' . WhatsApi_Settings::OPTION_NAME, array(__CLASS__, 'reschedule_after_options_update'), 10, 0);
		self::schedule_from_options();
	}

	/**
	 * Reschedule after settings change.
	 *
	 * @return void
	 */
	public static function reschedule_after_options_update() {
		self::clear_schedule();
		self::schedule_from_options();
	}

	/**
	 * Schedule cron from current settings.
	 *
	 * @return void
	 */
	public static function schedule_from_options() {
		$options = wp_parse_args(get_option(WhatsApi_Settings::OPTION_NAME, array()), WhatsApi_Settings::defaults());
		if (empty($options['enable_scheduled_sync'])) {
			self::clear_schedule();
			return;
		}
		if (wp_next_scheduled(self::CRON_HOOK)) {
			return;
		}
		$interval = in_array($options['scheduled_sync_interval'], array('hourly', 'twicedaily', 'daily'), true)
			? $options['scheduled_sync_interval']
			: 'hourly';
		wp_schedule_event(time() + 300, $interval, self::CRON_HOOK);
	}

	/**
	 * Clear scheduled cron.
	 *
	 * @return void
	 */
	public static function clear_schedule() {
		while ($timestamp = wp_next_scheduled(self::CRON_HOOK)) {
			wp_unschedule_event($timestamp, self::CRON_HOOK);
		}
	}

	/**
	 * Run scheduled sync for enabled sources.
	 *
	 * @return void
	 */
	public function run_scheduled_sync() {
		$options = $this->settings->get_options();
		if (empty($options['enable_scheduled_sync'])) {
			self::clear_schedule();
			return;
		}
		foreach (self::enabled_sources($options) as $source) {
			$payload = self::build_sync_payload($source, $options['session_id']);
			$response = $this->api_client->request('POST', '/api/automation/events/' . $source, $payload);
			WhatsApi_Delivery_Log::add(
				'scheduled_sync',
				$source,
				$payload['summary'],
				$response,
				array(
					'event' => $payload['event'],
				)
			);
		}
	}

	/**
	 * Enabled source list.
	 *
	 * @param array $options Plugin options.
	 * @return array
	 */
	public static function enabled_sources($options) {
		$sources = array();
		if (!empty($options['scheduled_sync_wordpress'])) {
			$sources[] = 'wordpress';
		}
		if (!empty($options['scheduled_sync_woocommerce'])) {
			$sources[] = 'woocommerce';
		}
		if (!empty($options['scheduled_sync_buddypress'])) {
			$sources[] = 'buddypress';
		}
		return $sources;
	}

	/**
	 * Build a source-specific sync payload.
	 *
	 * @param string $source Event source.
	 * @param string $session_id WhatsApi session id.
	 * @return array
	 */
	public static function build_sync_payload($source, $session_id) {
		$data = array(
			'mode' => 'sync',
		);

		if ('woocommerce' === $source) {
			$data = array_merge($data, self::woocommerce_sync_data());
		} elseif ('buddypress' === $source) {
			$data = array_merge($data, self::buddypress_sync_data());
		} else {
			$data = array_merge($data, self::wordpress_sync_data());
		}

		return array(
			'sessionId' => $session_id,
			'source'    => $source,
			'event'     => $source . '_sync',
			'summary'   => sprintf(__('%s sync pushed from WordPress plugin', 'whatsapi'), ucfirst($source)),
			'data'      => $data,
			'site'      => array(
				'name' => get_bloginfo('name'),
				'url'  => home_url('/'),
			),
			'timestamp' => gmdate('c'),
		);
	}

	/**
	 * WordPress sync summary.
	 *
	 * @return array
	 */
	private static function wordpress_sync_data() {
		$post_counts = wp_count_posts('post');
		$page_counts = wp_count_posts('page');
		$comment_counts = wp_count_comments();
		$recent_posts = get_posts(array(
			'numberposts' => 5,
			'post_status' => 'publish',
			'post_type'   => 'post',
		));

		return array(
			'users'        => count_users(),
			'posts'        => array(
				'publish' => isset($post_counts->publish) ? (int) $post_counts->publish : 0,
				'draft'   => isset($post_counts->draft) ? (int) $post_counts->draft : 0,
			),
			'pages'        => array(
				'publish' => isset($page_counts->publish) ? (int) $page_counts->publish : 0,
			),
			'comments'     => array(
				'approved' => isset($comment_counts->approved) ? (int) $comment_counts->approved : 0,
				'pending'  => isset($comment_counts->moderated) ? (int) $comment_counts->moderated : 0,
			),
			'recent_posts' => array_map(
				function($post) {
					return array(
						'id'    => $post->ID,
						'title' => get_the_title($post),
						'url'   => get_permalink($post),
					);
				},
				$recent_posts
			),
		);
	}

	/**
	 * WooCommerce sync summary.
	 *
	 * @return array
	 */
	private static function woocommerce_sync_data() {
		if (!function_exists('wc_get_orders')) {
			return array(
				'available' => false,
				'message'   => 'WooCommerce is not active.',
			);
		}

		$orders = wc_get_orders(array(
			'limit'   => 10,
			'orderby' => 'date',
			'order'   => 'DESC',
			'return'  => 'objects',
		));
		$total = 0.0;
		$recent = array();
		foreach ($orders as $order) {
			$total += (float) $order->get_total();
			$recent[] = array(
				'id'       => $order->get_id(),
				'number'   => $order->get_order_number(),
				'status'   => $order->get_status(),
				'total'    => $order->get_total(),
				'currency' => $order->get_currency(),
				'email'    => $order->get_billing_email(),
				'phone'    => $order->get_billing_phone(),
			);
		}

		return array(
			'available'          => true,
			'recent_order_count' => count($recent),
			'recent_order_total' => $total,
			'recent_orders'      => $recent,
			'product_count'      => wp_count_posts('product'),
		);
	}

	/**
	 * BuddyPress sync summary.
	 *
	 * @return array
	 */
	private static function buddypress_sync_data() {
		$data = array(
			'available' => function_exists('buddypress'),
		);

		if (function_exists('bp_core_get_total_member_count')) {
			$data['member_count'] = (int) bp_core_get_total_member_count();
		}
		if (function_exists('bp_activity_get')) {
			$activity = bp_activity_get(array(
				'max'      => 5,
				'per_page' => 5,
			));
			$items = isset($activity['activities']) && is_array($activity['activities']) ? $activity['activities'] : array();
			$data['recent_activity'] = array_map(
				function($item) {
					return array(
						'id'      => isset($item->id) ? $item->id : null,
						'user_id' => isset($item->user_id) ? $item->user_id : null,
						'action'  => isset($item->action) ? wp_strip_all_tags($item->action) : '',
						'content' => isset($item->content) ? wp_trim_words(wp_strip_all_tags($item->content), 30) : '',
					);
				},
				$items
			);
		}

		return $data;
	}
}

