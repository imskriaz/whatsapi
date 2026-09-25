<?php
/**
 * BuddyPress bridge — community events become WhatsApp notifications.
 *
 * Fires events with variables only; templates are designed in this plugin's
 * own Events tab and stored on the WhatsAPI server.
 *
 * @package whatsapi-connect
 */

defined('ABSPATH') || exit;

class WhatsAPI_BuddyPress_Bridge {

        /** @var WhatsAPI_Connect */
        private $plugin;

        public function __construct(WhatsAPI_Connect $plugin) {
                $this->plugin = $plugin;

                // New member → welcome message.
                add_action('bp_core_activated_user', array($this, 'member_joined'), 10, 3);
                add_action('user_register', array($this, 'maybe_member_joined'));

                // @mention in activity stream → notify the mentioned user.
                add_action('bp_activity_after_save', array($this, 'activity_mention'));

                // Group events.
                add_action('groups_create_group', array($this, 'group_created'), 10, 3);

                // Friendship requests.
                add_action('friends_friendship_requested', array($this, 'friendship_requested'), 10, 4);
        }

        private function enabled($event_key) {
                return $this->plugin->client->event_enabled($event_key);
        }

        private function phone_for_user($user_id) {
                $phone = get_user_meta($user_id, 'billing_phone', true) ?: get_user_meta($user_id, 'phone_number', true);
                return $phone ? $this->plugin->client->normalize_phone($phone) : '';
        }

        /**
         * Welcome message when a member activates their account.
         */
        public function member_joined($user_id) {
                if (!$user_id) {
                        return;
                }
                $user  = get_userdata($user_id);
                $phone = $this->phone_for_user($user_id);
                if (!$user || !$phone || !$this->enabled('buddypress.member.joined')) {
                        return;
                }
                $this->plugin->client->ingest('buddypress.member.joined', array(
                        'to'   => $phone,
                        'name' => $user->display_name,
                        'vars' => array(
                                'name' => $user->display_name,
                                'site' => get_bloginfo('name'),
                        ),
                ));
        }

        public function maybe_member_joined($user_id) {
                if (function_exists('buddypress') && $this->enabled('buddypress.member.joined')) {
                        // BP fires its own activation hook; avoid double-welcome.
                        return;
                }
                $this->member_joined($user_id);
        }

        /**
         * Notify a mentioned member over WhatsApp in addition to their BP notifications.
         */
        public function activity_mention($activity) {
                if (!$this->enabled('buddypress.activity.mention') || !function_exists('bp_activity_find_mentions')) {
                        return;
                }
                $usernames = array();
                if (preg_match_all('/@([a-zA-Z0-9_.-]+)/', (string) $activity->content, $matches)) {
                        $usernames = $matches[1];
                }
                foreach ($usernames as $username) {
                        $user = get_user_by('slug', $username);
                        if (!$user) {
                                continue;
                        }
                        $phone = $this->phone_for_user($user->ID);
                        if (!$phone) {
                                continue;
                        }
                        $this->plugin->client->ingest('buddypress.activity.mention', array(
                                'to'   => $phone,
                                'name' => $user->display_name,
                                'vars' => array(
                                        'name'   => $user->display_name,
                                        'author' => function_exists('bp_core_get_user_displayname') ? bp_core_get_user_displayname($activity->user_id) : '',
                                        'site'   => get_bloginfo('name'),
                                ),
                        ));
                }
        }

        public function group_created($group_id, $member, $group) {
                if (!$this->enabled('buddypress.group.message') || !$member instanceof BP_Groups_Member) {
                        return;
                }
                $phone = $this->phone_for_user($member->user_id ?? 0);
                if (!$phone) {
                        return;
                }
                $this->plugin->client->ingest('buddypress.group.message', array(
                        'to'   => $phone,
                        'vars' => array(
                                'group' => $group->name ?? __('New group', 'whatsapi-connect'),
                                'site'  => get_bloginfo('name'),
                        ),
                ));
        }

        public function friendship_requested($friendship_id, $initiator_user_id, $friend_user_id, $friendship) {
                if (!$this->enabled('buddypress.friendship.requested')) {
                        return;
                }
                $phone = $this->phone_for_user($friend_user_id);
                if (!$phone) {
                        return;
                }
                $this->plugin->client->ingest('buddypress.friendship.requested', array(
                        'to'   => $phone,
                        'name' => get_userdata($friend_user_id)->display_name ?? '',
                        'vars' => array(
                                'name'   => get_userdata($friend_user_id)->display_name ?? '',
                                'author' => get_userdata($initiator_user_id)->display_name ?? '',
                        ),
                ));
        }
}
