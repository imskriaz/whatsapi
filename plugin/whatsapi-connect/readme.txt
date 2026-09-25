=== WhatsAPI Connect ===
Contributors: whatsapi
Tags: whatsapp, automation, crm, woocommerce, buddypress, sales, support
Requires at least: 6.0
Tested up to: 6.7
Requires PHP: 7.4
Stable tag: 1.3.1
License: MIT
License URI: https://opensource.org/licenses/MIT

Run your whole WhatsAPI workspace from WordPress — sales CRM, campaigns, automations and analytics, with event templates for every major plugin designed right inside the plugin's own Events tab.

== Description ==

WhatsAPI Connect embeds your self-hosted WhatsAPI server into wp-admin. One React app, one API key, everything from the plugin:

* **Dashboard & analytics** — KPIs, message volume, revenue, funnels and channel mix, all live from your server.
* **Sales hub** — contacts CRM with tags and lifecycle, campaigns with delivery funnels.
* **Customer ops** — automations with on/off toggles, message templates.
* **WhatsApp sending** — compose and send from the plugin; messages queue until a WhatsApp session is live.
* **Events (new)** — one compact screen for every event across WooCommerce, Contact Form 7, WPForms, Gravity Forms, Fluent Forms, Ninja Forms, Elementor & Formidable forms, BuddyPress, LearnDash, GiveWP and WordPress core. Design the WhatsApp message with live preview + variable chips, pick the sending device, set a delay, test-send before enabling. The templates live on your WhatsAPI server; the site only fires variables.
* **Storefront chat launcher** — the `[whatsapi_chat]` shortcode adds a floating WhatsApp button.

Everything the plugin does travels over the documented REST API (`/api/v1/*`) with your workspace API key — the same key works in curl, Zapier or your own code.

= Setup =

1. Install and activate the plugin.
2. Open **WhatsAPI → Settings**, paste your WhatsAPI **API URL** and **API key** (from WhatsAPI → Settings → API).
3. Click **Test connection**.
4. Open **WhatsAPI → Events**, pick an event, design the message, choose the sending device and enable it.

== Installation ==

1. Upload the `whatsapi-connect` folder to `/wp-content/plugins/`.
2. Activate through the **Plugins** screen.
3. Configure under the new **WhatsAPI** menu.

== Frequently Asked Questions ==

= Does it send messages without a WhatsApp connection? =

Messages are queued on the WhatsAPI server and deliver automatically as soon as a WhatsApp session connects.

= Does it work with WooCommerce? =

Yes — order alerts, refunds, abandoned carts, review requests and customer sync, each configurable per event in the Events tab.

= Where does data live? =

On your WhatsAPI server. The plugin stores only the API URL and API key in WordPress options; event templates, devices and delays live as rules on your server (designed from this plugin's Events tab) and every send is device-level WhatsApp.

== Changelog ==

= 1.3.1 =
* Automations tab shows the new workspace/device scope ("All devices" vs the
  device label) and real trigger names from the flow definition.


= 1.3.0 =
* Events moved fully into the plugin: new **Events** tab — per-event template editor (variable chips, live WhatsApp-style preview), device picker, delays, test-send, fire stats, search + status filters, plugin-detected badges.
* The WhatsAPI console no longer shows a WordPress events screen — the dashboard keeps its own UI; the Outbox there still reports every send with live delivery status.
* Single firing switch: the event's rule on the WhatsAPI server (previously duplicated WP-side toggles removed; server rules are transient-cached so the site never POSTs unconfigured events).
* REST API additions for key-authenticated clients: `GET/PUT/DELETE /api/v1/events[/:key]`, `POST /api/v1/events/:key/test`.

= 1.0.0 =
* Initial release: React workspace, sales hub, support, automations, analytics, WooCommerce + BuddyPress + WP-core bridges, REST passthrough, storefront chat shortcode.
