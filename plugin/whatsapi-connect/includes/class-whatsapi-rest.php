<?php
/**
 * WP REST surface for the React admin app.
 *
 * GET  /wp-json/whatsapi/v1/settings   — current public settings (read)
 * POST /wp-json/whatsapi/v1/settings   — save settings (manage_options)
 * GET  /wp-json/whatsapi/v1/ping       — probe the WhatsAPI server (manage_options)
 * GET  /wp-json/whatsapi/v1/events     — recent ingested events (manage_options)
 *
 * Everything else (dashboard data, sends, CRM, campaigns…) flows straight
 * from the browser to the WhatsAPI server with the stored API key —
 * the plugin intentionally keeps WordPress as thin as possible.
 *
 * @package whatsapi-connect
 */

defined('ABSPATH') || exit;

class WhatsAPI_REST {

        public static function register_routes(WhatsAPI_Connect $plugin) {
                add_action('rest_api_init', function () use ($plugin) {
                        register_rest_route('whatsapi/v1', '/settings', array(
                                array(
                                        'methods'             => 'GET',
                                        'callback'            => function () use ($plugin) {
                                                return rest_ensure_response($plugin->settings->public_settings());
                                        },
                                        'permission_callback' => function () { return current_user_can('read'); },
                                ),
                                array(
                                        'methods'             => 'POST',
                                        'callback'            => function (WP_REST_Request $request) use ($plugin) {
                                                $patch = $request->get_json_params();
                                                if (!is_array($patch)) {
                                                        return new WP_Error('whatsapi_bad_body', 'Malformed JSON body', array('status' => 400));
                                                }
                                                $settings = $plugin->settings->update($patch);
                                                return rest_ensure_response(array(
                                                        'ok'       => true,
                                                        'settings' => array_intersect_key($plugin->settings->public_settings(), array_flip(array('api_url', 'api_key', 'api_key_masked', 'chat_widget', 'connected'))),
                                                ));
                                        },
                                        'permission_callback' => function () { return current_user_can('manage_options'); },
                                ),
                        ));

                        register_rest_route('whatsapi/v1', '/ping', array(
                                'methods'             => 'POST',
                                'callback'            => function () use ($plugin) {
                                        $ping = $plugin->client->ping();
                                        // Report the handshake back to WhatsAPI so integration health updates.
                                        if ($ping['ok']) {
                                                $plugin->client->ingest('wordpress.form.submitted', array(
                                                        'body' => 'Plugin handshake OK — site ' . home_url(),
                                                        'meta' => array('source' => 'plugin-selftest'),
                                                ));
                                        }
                                        return rest_ensure_response($ping);
                                },
                                'permission_callback' => function () { return current_user_can('manage_options'); },
                        ));

                        register_rest_route('whatsapi/v1', '/send', array(
                                'methods'             => 'POST',
                                'callback'            => function (WP_REST_Request $request) use ($plugin) {
                                        $body  = (string) $request->get_param('body');
                                        $to    = (string) $request->get_param('to');
                                        if ('' === $to || '' === $body) {
                                                return new WP_Error('whatsapi_missing', 'Both "to" and "body" are required.', array('status' => 400));
                                        }
                                        $res = $plugin->client->send_message($to, $body);
                                        return rest_ensure_response(array(
                                                'ok'      => $res['ok'],
                                                'status'  => $res['status'],
                                                'data'    => $res['body']['data'] ?? null,
                                                'message' => $res['error'] ?? null,
                                        ));
                                },
                                'permission_callback' => function () { return current_user_can('edit_posts'); },
                        ));
                });
        }
}
