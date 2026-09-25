<?php
/**
 * WhatsAPI HTTP client — server-to-server calls against the WhatsAPI REST API.
 *
 * All traffic uses the public /api/v1 surface with the workspace API key:
 *   POST /api/v1/messages/send            — send a WhatsApp/SMS/email message
 *   POST /api/v1/ingest/wordpress         — push an event (order, member, form…)
 *   GET  /api/v1/events                   — event catalog + rules (Events tab)
 *   GET  /api/v1/stats/overview           — dashboard KPIs
 *   GET  /api/v1/{contacts|campaigns|tickets|automations|templates|messages}
 *
 * @package whatsapi-connect
 */

defined('ABSPATH') || exit;

class WhatsAPI_Client {

        /** @var WhatsAPI_Settings */
        private $settings;

        /** @var int */
        public $timeout = 12;

        public function __construct(WhatsAPI_Settings $settings) {
                $this->settings = $settings;
        }

        public function is_configured() {
                $s = $this->settings->all();
                return !empty($s['api_url']) && !empty($s['api_key']);
        }

        private function base() {
                return untrailingslashit(esc_url_raw($this->settings->all()['api_url']));
        }

        private function key() {
                return (string) $this->settings->all()['api_key'];
        }

        /**
         * Raw request helper.
         *
         * @return array{ok:bool,status:int,body:array|null,error:string|null}
         */
        public function request($method, $path, array $payload = null) {
                if (!$this->is_configured()) {
                        return array('ok' => false, 'status' => 0, 'body' => null, 'error' => 'not_configured');
                }
                $url  = $this->base() . $path;
                $args = array(
                        'method'  => strtoupper($method),
                        'timeout' => $this->timeout,
                        'headers' => array(
                                'Content-Type' => 'application/json',
                                'X-API-Key'    => $this->key(),
                                'Accept'       => 'application/json',
                        ),
                );
                if (null !== $payload) {
                        $args['body'] = wp_json_encode($payload);
                }

                $response = wp_remote_request($url, $args);
                if (is_wp_error($response)) {
                        return array('ok' => false, 'status' => 0, 'body' => null, 'error' => $response->get_error_message());
                }
                $status = (int) wp_remote_retrieve_response_code($response);
                $body   = json_decode(wp_remote_retrieve_body($response), true);
                $ok     = $status >= 200 && $status < 300 && empty($body['success']) === false ? true : ($status >= 200 && $status < 300);
                return array(
                        'ok'     => $ok,
                        'status' => $status,
                        'body'   => is_array($body) ? $body : null,
                        'error'  => isset($body['message']) ? (string) $body['message'] : null,
                );
        }

        public function get($path)            { return $this->request('GET', $path); }
        public function post($path, $payload) { return $this->request('POST', $path, $payload); }

        /**
         * Send a message. $to is a phone number in E.164 (plugin normalizes).
         */
        public function send_message($to, $body, $channel = 'whatsapp') {
                return $this->post('/api/v1/messages/send', array(
                        'to'      => $this->normalize_phone($to),
                        'body'    => (string) $body,
                        'channel' => $channel,
                ));
        }

        /**
         * Push a WordPress-side event. The server logs it, can auto-send messages,
         * triggers automations and keeps the integration health fresh.
         */
        public function ingest($event, array $payload = array()) {
                return $this->post('/api/v1/ingest/wordpress', array(
                        'event'   => (string) $event,
                        'payload' => $payload,
                        'site'    => home_url(),
                        'at'      => time(),
                ));
        }

        /**
         * Event keys that have an ENABLED rule on the WhatsAPI server — the
         * rules are designed in this plugin's own Events tab (wp-admin).
         *
         * Cached in a 5-minute transient so the site doesn't POST events nobody
         * configured. Returns NULL when the state is unknown (server reachable
         * check failed) — callers should fire anyway and let the server decide:
         * the ingest endpoint no-ops events without an enabled rule.
         *
         * @return string[]|null
         */
        public function enabled_event_keys() {
                if (!$this->is_configured()) {
                        return null;
                }
                $cached = get_transient('whatsapi_event_rules');
                if (false !== $cached && is_array($cached)) {
                        return $cached;
                }
                $res = $this->get('/api/v1/events');
                if (!$res['ok'] || !isset($res['body']['data']['plugins']) || !is_array($res['body']['data']['plugins'])) {
                        return null;
                }
                $keys = array();
                foreach ($res['body']['data']['plugins'] as $group) {
                        foreach (($group['events'] ?? array()) as $ev) {
                                if (!empty($ev['enabled'])) {
                                        $keys[] = (string) $ev['key'];
                                }
                        }
                }
                set_transient('whatsapi_event_rules', $keys, 5 * MINUTE_IN_SECONDS);
                return $keys;
        }

        /**
         * The SINGLE firing switch: does this event have an enabled rule on
         * the WhatsAPI server? Unknown state fires anyway (server decides).
         */
        public function event_enabled($event_key) {
                $keys = $this->enabled_event_keys();
                return null === $keys || in_array((string) $event_key, $keys, true);
        }

        /** Health probe used by the settings screen + bridge self-tests. */
        public function ping() {
                $res = $this->get('/api/v1/me');
                return array(
                        'ok'      => $res['ok'],
                        'status'  => $res['status'],
                        'account' => $res['body']['data'] ?? null,
                        'error'   => $res['error'],
                );
        }

        public function normalize_phone($phone) {
                $phone = (string) $phone;
                // Allow explicit E.164 through untouched.
                if (0 === strpos($phone, '+')) {
                        return $phone;
                }
                $digits = preg_replace('/\D/', '', $phone);
                // Local numbers: guess country from store base if we can.
                $default_country = apply_filters('whatsapi_default_country_code', '880', $digits);
                if (strlen($digits) === 10) {
                        $digits = $default_country . $digits;
                }
                return '+' . ltrim($digits, '0');
        }
}
