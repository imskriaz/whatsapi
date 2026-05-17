# WhatsApi WordPress Plugin

Install the `whatsapi` folder as a normal WordPress plugin, then open **Settings -> WhatsApi**.

Required settings:

- API base URL, for example `https://wa.example.com`
- API key, sent as the `x-api-key` header
- Default WhatsApi session ID
- Contact endpoint, usually `/api/send`
- Contact recipient phone/JID when the contact endpoint is `/api/send`

Use **Settings -> WhatsApi -> Diagnostics -> Test connection** after saving settings. It checks API authentication, the configured default session, and whether the app exposes the WordPress/BuddyPress/WooCommerce automation nodes. The settings page also keeps the latest local delivery attempts so you can confirm whether WordPress generated an event and whether the app accepted it.

## Out-of-box features

- `[whatsapi_contact]` shortcode for a simple contact form.
- **Settings -> WhatsApi Flows** for a WordPress-side flow builder.
- Flow builder saves flows to the WhatsApi app through `/api/automation/flows`; the app remains the source of truth and the flows appear in the main Automation screen.
- Three app trigger nodes are supported: `WordPress`, `BuddyPress`, and `WooCommerce`.
- Flow Builder can create either a Send WhatsApp Message action or a Call API/Webhook action.
- Flow Builder can push sample events and sync snapshots into the app for testing live automation.
- Settings page diagnostics validate app auth, default session visibility, and automation node availability.
- Settings page delivery history shows recent contact submissions, automatic events, and manual push/sync attempts.
- Optional scheduled sync pushes WordPress, WooCommerce, and BuddyPress snapshots to app automation through WP-Cron.
- WordPress action notifications for user registrations, published posts, and approved comments.
- WooCommerce notifications for new orders and order status changes.
- BuddyPress notifications for activity updates, accepted friendships, and private messages.
- Custom action hook forwarding: list any WordPress action hooks in settings and the plugin will push compact event payloads into app automation.
- Generic PHP helper for any WhatsApi endpoint:

```php
whatsapi_api_request('/api/contacts', array(
	'sessionId' => 'session_xxxxx',
), 'POST');
```

Send a message:

```php
whatsapi_send_message('8801xxxxxxxxx', 'Hello from WordPress');
```

Dispatch your own event:

```php
do_action('whatsapi_dispatch_event', 'custom_event', 'Something happened', array(
	'id' => 123,
));
```

## Custom endpoint behavior

If the contact or action endpoint is `/api/send`, the plugin sends a WhatsApp text message with `sessionId`, `chatId`, `type=text`, and `message`.

By default, WordPress-side action events post structured JSON to `/api/automation/events/{source}`, where `{source}` becomes `wordpress`, `buddypress`, or `woocommerce`. The app automation runtime receives the event and runs flows that start with the matching trigger node.

If the endpoint is anything else, the plugin posts a structured JSON payload to that endpoint. This lets you point WordPress events at custom WhatsApi automation routes or webhook-style endpoints.

## Event flow

1. A WordPress, BuddyPress, or WooCommerce action fires.
2. The plugin posts the event to the WhatsApi app with `sessionId`, `source`, `event`, `summary`, `site`, and `data`.
3. The app converts that payload into one of:
   - `trigger_wordpress`
   - `trigger_buddypress`
   - `trigger_woocommerce`
4. The normal WhatsApi automation processor runs the saved app flow.

The Flow Builder can also push manual events:

- **Push sample event** sends a small test payload for the selected source.
- **Sync current data** sends a compact snapshot such as WordPress counts, recent WooCommerce orders, or BuddyPress activity when those plugins are active.

Scheduled sync can be enabled from **Settings -> WhatsApi -> Scheduled Sync**. It sends the same compact snapshots through `/api/automation/events/{source}` on the selected WP-Cron interval.

Custom hooks can be configured from **Settings -> WhatsApi -> Actions -> Custom action hooks**. Add one hook per line, for example `woocommerce_payment_complete` or `save_post_product`.

The app exposes `/api/automation/nodes` so the plugin can discover the supported WordPress bridge nodes and common actions from the app.

For WhatsApi automation triggers, set the action endpoint to:

```text
/api/automation/events/{source}
```

The plugin replaces `{source}` with `wordpress`, `woocommerce`, or `buddypress` and includes the saved default `sessionId` in the event payload.
