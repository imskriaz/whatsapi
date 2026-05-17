<?php
/**
 * Small local delivery history for diagnostics.
 *
 * @package WhatsApi
 */

if (!defined('ABSPATH')) {
	exit;
}

class WhatsApi_Delivery_Log {
	const OPTION_NAME = 'whatsapi_delivery_log';
	const MAX_ROWS = 100;

	/**
	 * Add one delivery entry.
	 *
	 * @param string $type Entry type.
	 * @param string $source Source label.
	 * @param string $summary Human-readable summary.
	 * @param array  $response WhatsApi client response.
	 * @param array  $extra Extra safe metadata.
	 * @return void
	 */
	public static function add($type, $source, $summary, $response = array(), $extra = array()) {
		$rows = self::rows();
		array_unshift(
			$rows,
			array(
				'time'    => gmdate('c'),
				'type'    => sanitize_key($type),
				'source'  => sanitize_key($source),
				'summary' => sanitize_text_field(wp_strip_all_tags((string) $summary)),
				'success' => !empty($response['success']),
				'status'  => isset($response['status']) ? (int) $response['status'] : 0,
				'error'   => self::response_error($response),
				'extra'   => self::sanitize_extra($extra),
			)
		);
		$rows = array_slice($rows, 0, self::MAX_ROWS);
		update_option(self::OPTION_NAME, $rows, false);
	}

	/**
	 * Return log rows.
	 *
	 * @return array
	 */
	public static function rows() {
		$rows = get_option(self::OPTION_NAME, array());
		return is_array($rows) ? $rows : array();
	}

	/**
	 * Clear log rows.
	 *
	 * @return void
	 */
	public static function clear() {
		delete_option(self::OPTION_NAME);
	}

	/**
	 * Extract safe response error text.
	 *
	 * @param array $response Client response.
	 * @return string
	 */
	private static function response_error($response) {
		if (!is_array($response) || !empty($response['success'])) {
			return '';
		}
		if (isset($response['error']['message'])) {
			return sanitize_text_field(wp_strip_all_tags((string) $response['error']['message']));
		}
		if (isset($response['status'])) {
			return sprintf('HTTP %d', (int) $response['status']);
		}
		return 'Request failed';
	}

	/**
	 * Sanitize extra metadata.
	 *
	 * @param array $extra Extra metadata.
	 * @return array
	 */
	private static function sanitize_extra($extra) {
		$out = array();
		foreach ((array) $extra as $key => $value) {
			if (is_scalar($value) || null === $value) {
				$out[sanitize_key($key)] = sanitize_text_field((string) $value);
			}
		}
		return $out;
	}
}

