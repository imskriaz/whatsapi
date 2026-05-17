# WhatsApi WordPress Plugin

Install the `whatsapi` folder as a normal WordPress plugin, then open **Settings -> WhatsApi**.

Required settings:

- API base URL, for example `https://wa.example.com`
- API key, sent as the `x-api-key` header
- Default WhatsApi session ID
- Contact endpoint, usually `/api/send`
- Contact recipient phone/JID when the contact endpoint is `/api/send`

## Out-of-box features

- `[whatsapi_contact]` shortcode for a simple contact form.
- **Settings -> WhatsApi Flows** for a WordPress-side flow builder.
- Flow builder saves flows to the WhatsApi app through `/api/automation/flows`; the app remains the source of truth and the flows appear in the main Automation screen.
- Three app trigger nodes are supported: `WordPress`, `BuddyPress`, and `WooCommerce`.
- WordPress action notifications for user registrations, published posts, and approved comments.
- WooCommerce notifications for new orders and order status changes.
- BuddyPress notifications for activity updates, accepted friendships, and private messages.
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

For WhatsApi automation triggers, set the action endpoint to:

```text
/api/automation/events/{source}
```

The plugin replaces `{source}` with `wordpress`, `woocommerce`, or `buddypress` and includes the saved default `sessionId` in the event payload.
