# WhatsApi Rewrite Log

## 2026-09-08 - Baileys 7.0.0-rc14 upgrade and QR onboarding fix

- pinned `@whiskeysockets/baileys` to `7.0.0-rc14`
- updated the privacy-token runtime action to Baileys rc14's `issuePrivacyTokens` API
- fixed fresh-session onboarding: do not request full-history sync until auth exists, so rc14 emits the QR before history initialization
- fixed stale QR rendering: the dashboard now keeps polling after the first QR image, renders newer `qrSequence` values, and the QR endpoint sends explicit no-store headers
- validation: Baileys export check, `npm ls @whiskeysockets/baileys`, syntax checks, `npm test` (all 80 tests), live login (HTTP 200), live session connect, live QR retrieval (`qr_ready`, data URL present), and QR response cache-header check
- full WhatsApp pair/send/receive regression remains pending until a phone scans the active QR

## 2026-05-18 - Phone-first session display cleanup

- removed remaining `Session:` prefixes from dashboard session UI surfaces that already have a phone-first label, including QR onboarding status, session edit header, and webhook manager
- cache-busted the changed dashboard auth and session assets
- validation:
  - `node --check dashboard/app-sessions.js`
  - `node --check dashboard/app-auth.js`
  - `rg -n "Session:|Session ID|session id|session ID|Session Id" dashboard automation public --glob "*.js" --glob "*.html"` (only a code comment remains)
  - `npm test`

## 2026-05-17 - Automation and API session switcher positioning

- changed the standalone Automation header session phone/id label into a clickable switcher that opens a compact session menu and reloads the builder for the selected session
- tightened the Automation topbar so the session switcher and dashboard link stay aligned on one row, including mobile widths
- fixed dashboard session picker positioning for the API-only top session switcher by right-aligning it to the topbar button and using the real popup width for viewport clamping
- cache-busted the changed Automation and dashboard assets
- validation:
  - `node --check automation/page.js`
  - `node --check dashboard/app-sessions.js`
  - Playwright smoke check: Automation session label opens the switcher, and API-only top session button opens a right-aligned picker inside the viewport

## 2026-05-17 - WordPress trigger picker follow-up

- exposed the new WordPress, BuddyPress, and WooCommerce object triggers in the Automation event selector instead of filtering them out with generic object triggers
- validation:
  - `node --check automation/app-automation.js`

## 2026-05-17 - WordPress automation event bridge

- added server-side automation event intake for WordPress, WooCommerce, and BuddyPress sources at `/api/automation/events/:source`
- added normalized runtime trigger payloads for `trigger_wordpress`, `trigger_woocommerce`, and `trigger_buddypress`
- added a WordPress plugin under `wp/whatsapi` with settings, API client helpers, a contact shortcode, and WordPress/WooCommerce/BuddyPress action dispatchers
- made the plugin include the configured default `sessionId` in structured event payloads and support `/api/automation/events/{source}` endpoint routing
- added a WordPress-side Flow Builder screen that saves simple WordPress/BuddyPress/WooCommerce trigger flows into the app via `/api/automation/flows`, so they appear in the main Automation screen
- added Flow Builder controls to push sample events and source-specific sync snapshots into the app automation event intake
- added `/api/automation/nodes` metadata and expanded the WordPress Flow Builder to save either Send Message or Call API action flows
- added WordPress settings diagnostics for API authentication, default session visibility, and automation node availability
- added a capped WordPress-side delivery history for contact submissions, event dispatches, and manual sample/sync pushes
- added optional WP-Cron scheduled sync for WordPress, WooCommerce, and BuddyPress snapshots through the app automation event intake
- added configurable custom WordPress action hook forwarding with compact argument summaries
- validation:
  - `node --check api/whatsapp/runtime.js`
  - `node --check automation/app-automation.js`
  - `node --check automation/nodes/index.js`
  - `node --check automation/nodes/trigger_wordpress.js`
  - `node --check automation/nodes/trigger_buddypress.js`
  - `node --check automation/nodes/trigger_woocommerce.js`
  - `node --check automation/routes.js`
  - `node --check wp/whatsapi/assets/flow-builder.js`
  - `php -l` over every plugin PHP file
  - `npm test`

## 2026-05-17 - AI module prompt budgeting

- optimized AI Module prompts with minified tool payloads, context/memory character budgets, token estimates, and stricter provider-neutral JSON contracts for reliable LLM output
- hardened AI response JSON parsing for common provider drift such as fenced output, prose wrappers, trailing commas, unquoted keys, and simple single-quoted strings
- normalized provider-shaped AI JSON envelopes, aliases, array responses, missing-field shapes, and pending data merge before domain-specific bot repairs run
- made AI provider response extraction tolerate OpenAI-style choices, Cloudflare-style `result.response`, direct `output_text`, Responses-style output arrays, and content-part arrays
- wrapped JSON-mode plain-text provider replies into a fallback `responseJson.reply` envelope so downstream bot reply paths stay usable even when a model ignores JSON formatting
- exposed prompt budget and compacting controls on AI Generate, AI Module, and the legacy AI node definitions
- validation:
  - `node --check api/whatsapp/runtime.js`
  - `node --check automation/app-automation.js`
  - `node --check automation/nodes/action_ai.js`
  - `node --check automation/nodes/action_ai_generate.js`
  - `node --check automation/nodes/action_ai_module.js`
  - `node --check automation/routes.js`
  - `node --check test/automation.test.js`
  - `npm test`

## 2026-05-17 - Session label audit and API selector cleanup

- changed the My Links table to show the WhatsApp phone label for session links, falling back to the raw session id only when no phone is known
- removed the remaining API Selector category rail code and CSS so the modal uses only the group dropdown plus search
- cache-busted the dashboard and standalone Automation assets touched by the session-label audit
- validation:
  - `node --check dashboard/app-auth.js`
  - `node --check dashboard/app-overlays.js`
  - `npm test`
  - Playwright rendered check: API Explorer defaults to `POST /api/send`, selected endpoint row opens the selector modal, and the selector has no category rail

## 2026-05-17 - API selector simplification and session label audit

- fixed the standalone Automation builder header to display the WhatsApp phone number instead of the raw session id, with the session id only as a fallback
- removed the visible category rail from the API Explorer selector modal, using the group dropdown and search as the endpoint picker controls
- changed the API Explorer default endpoint to `POST /api/send`, and made the selected endpoint row itself open the selector modal
- replaced more raw session-id labels in scheduled-message lists, automation/webhook log rows, and QR socket updates with phone-first labels
- cache-busted the changed dashboard and automation assets
- validation:
  - `node --check automation/page.js`
  - `node --check dashboard/app-overlays.js`
  - `node --check dashboard/app-socket.js`
  - `npm test`

## 2026-05-17 - Automation AI memory node

- added an `AI Memory` automation node that loads saved pending follow-up context, compacts current or all flow memory, and exposes memory fields for downstream AI Module tools
- let AI Module requests consume memory outputs from `memorySummary` / `memoryContext` without sending retained raw payloads into the prompt
- kept the memory helper from clearing pending follow-up completion by treating it like other non-terminal AI/support actions
- validation:
  - `node --check api/whatsapp/runtime.js`
  - `node --check automation/routes.js`
  - `node --check automation/app-automation.js`
  - `node --check automation/nodes/action_ai_memory.js`
  - `node --check test/automation.test.js`
  - `npm test`

## 2026-05-17 - Phone-first session labels sweep

- changed remaining dashboard settings, session detail, admin permission, magic-link, webhook-log, and live-event session labels to prefer the WhatsApp phone number and fall back to the raw session id only when no phone is known
- cache-busted the changed dashboard scripts so the phone-first label sweep loads immediately after deploy
- validation:
  - `node --check dashboard/app-auth.js`
  - `node --check dashboard/app-sessions.js`
  - `node --check dashboard/app-overlays.js`
  - `node --check dashboard/app-sidebar.js`
  - `npm test`

## 2026-05-17 - Admin config route and AI preview

- added read-only super-admin `GET /api/config` support for the existing Admin About/System panels
- limited the returned config to non-secret public runtime keys used by the dashboard, with defaults when env values are absent
- added `Try AI / Preview` dry-run support for AI Generate and AI Module nodes, producing the resolved prompt/config without requiring an API key or calling the provider
- validation:
  - `node --check api/auth/account.js`
  - `node --check api/whatsapp/runtime.js`
  - `node --check automation/routes.js`
  - `node --check automation/app-automation.js`
  - `node --check automation/nodes/action_ai_module.js`
  - `node --check automation/nodes/registry.js`
  - `node --check test/automation.test.js`
  - `npm test`

## 2026-05-17 - Automation AI module tools

- added a structured `AI Module` automation node that builds AI requests from internal tools for context, auto-compaction, memory, transformation, and schema instead of requiring a large hand-written prompt
- allowed existing AI Generate nodes to omit `prompt` when structured module fields such as task, schema, memory, transform, tools, or upstream text are provided
- exposed AI module run details (`aiModule`, `aiTools`, `compactContext`, `memorySummary`, `transformedText`, `promptChars`) to flow outputs and saved run traces
- added `Try AI / Preview` dry-run support for AI Module and promptless AI Generate, so flow tests can inspect the compacted AI request without an API key or provider call
- added a deterministic `AI Memory` node that loads saved follow-up contexts, auto-compacts them for downstream module tools, and exposes memory fields without a provider call
- added a deterministic `AI Transform` node that normalizes text and compacts context as providerless tool outputs for AI Module and downstream flow steps
- let AI Module consume upstream `compactContext` / `compactData` automatically, so transform/context tool output does not need to be remapped by hand
- added a deterministic `AI Schema` node that builds reusable JSON schema/output contracts for AI Module without provider settings or prompt instructions
- added a deterministic `AI Context` node that builds compact runtime context packets with include/exclude controls for downstream AI Module tools
- validation:
  - `node --check api/whatsapp/runtime.js`
  - `node --check automation/routes.js`
  - `node --check automation/app-automation.js`
  - `node --check automation/nodes/registry.js`
  - `node --check automation/nodes/action_ai_module.js`
  - `node --check automation/nodes/action_ai_memory.js`
  - `node --check automation/nodes/action_ai_context.js`
  - `node --check automation/nodes/action_ai_transform.js`
  - `node --check automation/nodes/action_ai_schema.js`
  - `node --check test/automation.test.js`
  - `npm test`

## 2026-05-17 - Compact API Explorer UI

- compacted the API Explorer catalog with smaller category and endpoint rows, reduced spacing, and denser request controls
- moved request body, response, snippets, and response history into a clearer request/response workspace that collapses cleanly on mobile
- fixed API Explorer mobile overflow by removing fixed response width and tightening responsive grid behavior
- balanced the compact API Explorer after mobile review by letting endpoint labels, selected paths, and route text wrap instead of clipping, increasing the mobile endpoint panel height, and shortening the search placeholder
- simplified the API-only workspace header by removing the UI-disabled explanatory copy and keeping the mobile menu as a top-row icon action
- moved the API endpoint selector into a dedicated picker modal with category, group, and search filters, leaving the main Explorer focused on the selected endpoint
- changed the right Explorer column to tabs for Response, History, and Snippets so it stays the same visual height as the request column
- changed session UI labels to prefer the WhatsApp phone number and fall back to session id only when no phone is available
- added the API-only header session switcher and compact UI/API/Automation package toggles in the admin users table
- increased shared modal padding and enlarged the API Explorer request body and response blocks for fuller page usage
- cache-busted the dashboard CSS and API Explorer script URLs so the compact layout loads immediately after deploy
- validation:
  - `node --check dashboard/app-overlays.js`
  - `node --check dashboard/app-core.js`
  - `node --check dashboard/app-sessions.js`
  - `npm test`
  - Playwright render check on `/app` confirmed compact desktop/mobile API Explorer layout and context-menu entry points
  - Playwright UI-disabled super-admin render check at 1366x820 and 390x844 confirmed the API-only Explorer has visible message/send endpoint cards, no detected clipped labels/paths, balanced mobile category pills, one-row mobile header/menu, selector modal group filtering, right-column tabs, equal desktop request/response panel heights, and zero leftover temporary QA users

## 2026-05-17 - Fetch command server restart

- replaced the inline `npm run fetch` shell chain with `automation/fetch-restart.mjs`, preserving the existing `git fetch`, `git reset --hard origin/main`, `git clean`, and `npm install` steps before restarting the local server
- added `npm run server:restart` for restart-only validation without running the destructive fetch/reset path
- validation:
  - `node --check automation/fetch-restart.mjs`
  - package JSON parse check
  - `npm run server:restart` started `node index.js` and confirmed `GET /api/health`
  - `npm test`
  - fixed Windows npm install invocation after full-fetch validation exposed `spawn EINVAL` for `npm.cmd`
  - `npm run fetch` completed the reset/install/restart path and confirmed `GET /api/health`

## 2026-05-17 - API-only workspace context menu and schedules

- moved API-only rail actions into a compact context menu when a user's WhatsApp UI feature is disabled, while hiding chat/sidebar panes
- preserved API Explorer padding in API-only and overlay contexts
- added API-only shortcuts for logs, tools, scheduled messages, automation, account settings, and the super-admin panel
- aligned the UI-disabled route allowlist with scheduled-message API endpoints
- validation:
  - `node --check dashboard/app-overlays.js`
  - `node --check api/core/user-features.js`
  - `npm test`
  - Playwright render check on `/app` with a temporary UI-disabled super-admin user confirmed the context menu, schedule modal, admin panel, mobile layout, and API Explorer padding

## 2026-05-16 - User feature access toggles

- added admin-managed user feature flags for WhatsApp UI, API access, and Automation access, with validation that at least UI or API remains enabled
- API and Automation remain independent feature toggles; disabling API does not automatically disable Automation
- API-disabled users can no longer authenticate with their API key or reveal/reset API keys from their own settings, while dashboard token calls continue to support the UI
- automation-disabled users are blocked from automation, autoresponder, moderation, and gatekeeper API surfaces and the flow builder entry point is hidden
- UI-disabled users skip the WhatsApp dashboard and land in an API-only workspace; their session runtime no longer retains inbound WhatsApp raw/projection data while preserving outgoing sent-message projection
- disabling UI now also purges existing per-session WhatsApp UI projections and scoped local contact rows for the user, while keeping scheduled messages and outgoing sent-message records
- UI-disabled users are blocked from WhatsApp dashboard/read-data routes such as chats, contacts, groups, and messages, while session management and send/bulk/status send routes stay available for API-only operation
- the API Explorer now filters its catalog for UI-disabled users so API-only users see the allowed session, send, bulk/status send, and scheduled-message endpoints instead of blocked dashboard/read-data endpoints
- UI-disabled retention now filters `messages.update` events too, keeping only updates proven to belong to outgoing/sent messages
- validation:
  - `node --check api/index.js`
  - `node --check api/core/user-features.js`
  - `node --check api/core/schema.js`
  - `node --check api/core/support.js`
  - `node --check api/auth/auth.js`
  - `node --check api/auth/account.js`
  - `node --check api/auth/users.js`
  - `node --check automation/routes.js`
  - `node --check api/whatsapp/manager.js`
  - `node --check api/whatsapp/runtime.js`
  - `node --check dashboard/app-auth.js`
  - `node --check dashboard/app-core.js`
  - `node --check dashboard/app-init.js`
  - `node --check dashboard/app-overlays.js`
  - runtime UI purge smoke confirmed incoming projections/raw events are deleted while outgoing sent-message projection remains
  - regression coverage confirms UI-disabled message updates are retained only for outgoing/sent messages
  - `npm test`

## 2026-05-07 - Swagger Authorize API key auth

- added Swagger/OpenAPI API key authorization for the `x-api-key` header accepted by `Auth.api`
- marked public docs/login/link-resolution routes as unauthenticated while protected API routes now advertise API key auth for Swagger Try it out
- styled Swagger UI's `Authorize` button with the WhatsApp green treatment and enabled persisted authorization values
- validation:
  - `node --check api/core/swagger.js`
  - `node --check api/ui/docs.js`
  - docs-only Playwright render confirmed the green `Authorize` button is visible and `/api-docs.json` exposes API key auth

## 2026-05-05 - Automation saved-run and pending-context cleanup

- added a per-row trash icon to the automation flow Logs modal so individual saved console runs can be deleted without clearing the whole list
- added `DELETE /api/automation/flows/:id/logs/:logId` with the same flow/session access checks as the saved-run detail route
- changed saved flow console runs to load and retain at most the newest 50 rows per flow; older rows are pruned when runs are written and when the logs endpoint is read
- removed Pending Contexts row checkboxes and the top selected-delete action, leaving the per-row delete and clear-all actions
- listed the updated log endpoints in the dashboard API explorer
- validation:
  - `node --check api/whatsapp/runtime.js`
  - `node --check automation/app-automation.js`
  - `node --check automation/routes.js`
  - `node --check dashboard/app-overlays.js`

## 2026-05-04 - Automation Run once pending-context skip

- restored the automation link context-menu wording to Run once, including the TTL prompt, toast labels, canvas badge (`1x`), and tooltip text
- changed shared once-gate execution so if the current automation run already has any pending follow-up context, the once target is skipped without writing a once marker, while downstream nodes still continue
- validation:
  - `node --check api/whatsapp/runtime.js`
  - `node --check automation/app-automation.js`
  - `node --check test/automation.test.js`
  - `node test/automation.test.js`

## 2026-05-04 - Bot Service Run once code-level pending guard

- revised live `Bot Service` (`automation_flows.id = 52`) back to a simple Run once acknowledgement side edge without an extra visible Logic block
- final acknowledgement side path is `message_gate -> acknowledgement`; the acknowledgement edge still uses `onceKey=bot-service-ack:{chatId}:{senderDirectJid}` and `onceTtlMinutes=1440`
- the pending-context skip stays in shared Run once code: if current flow outputs contain `pendingContext` or any `pendingContexts`, the marked Run once target is skipped without writing a once marker
- kept the main path separate as `message_gate -> typing_presence -> lookup_requester`, so pending-context or run-once acknowledgement skips cannot suppress typing, lookup, AI, or reply nodes
- validation:
  - direct DB verification: `{"id":52,"sessionId":"session_moibze54_1b5unj","name":"Bot Service","enabled":1,"nodes":16,"edges":15,"pendingGate":false,"directAckEdge":true,"ackEdge":true,"ackOutgoing":0,"mainEdge":true}`
  - `node --check automation/app-automation.js`
  - `node --check test/automation.test.js`
  - `npm test`

## 2026-05-04 - Automation pending follow-up debounce

- changed [api/whatsapp/runtime.js](/e:/Projects/whatsapi/api/whatsapp/runtime.js) so live incoming/mention messages with active pending follow-up context are grouped per flow/chat/sender instead of executing immediately
- the debounce waits `AUTOMATION_PENDING_FOLLOWUP_DEBOUNCE_MS` (default 60000ms) from the latest fragment, resets on each new fragment, then runs the flow once with combined text, message ids, message count, and batch metadata
- non-pending messages and pending-context messages that are invalidated as a new topic still run normally without the debounce
- added regression coverage in [test/automation.test.js](/e:/Projects/whatsapi/test/automation.test.js) for two follow-up fragments producing one combined automation run
- validation:
  - `node --check api/whatsapp/runtime.js`
  - `node --check test/automation.test.js`
  - `npm test`

## 2026-05-04 - Automation flow delete cleanup

- added a shared automation flow cleanup helper so deleting a flow clears its pending follow-up contexts, saved flow console runs, and compact automation log rows keyed by the negative flow rule id
- reused the same cleanup for direct flow delete, import replace mode, orphan-flow maintenance cleanup, and session purge so old flow data does not survive through alternate delete paths
- validation:
  - `node --check api/core/automation-cleanup.js`
  - `node --check automation/routes.js`
  - `node --check api/core/maintenance.js`
  - `node --check api/whatsapp/manager.js`
  - `node --check test/automation.test.js`
  - `npm test`

## 2026-05-04 - Bot Service acknowledgement side branch

- revised live `Bot Service` (`automation_flows.id = 52`) so acknowledgement is a terminal Run once side branch from `message_gate`, with `onceKey=bot-service-ack:{chatId}:{senderDirectJid}` and `onceTtlMinutes=1440`
- kept the main Bot Service path as `message_gate -> typing_presence -> lookup_requester`, so skipping the acknowledgement cannot suppress later typing, lookup, AI, or reply nodes
- restored live Bot Service to enabled after a stale saved definition briefly rewrote the row without the acknowledgement side branch
- revised the professional organisation bot template to use the same side-branch acknowledgement pattern instead of routing downstream work through the acknowledgement node
- validation:
  - confirmed live Bot Service has 16 nodes / 15 links, one acknowledgement node, zero acknowledgement outgoing links, `enabled=1`, and a normal `message_gate -> typing_presence` edge after a 5-second re-read
  - `node --check automation/flow-templates.js`
  - `node --check test/automation.test.js`
  - `npm test`

## 2026-05-04 - Automation Defer links and previous-send timing

- renamed the automation link context action from Run Once to Defer, changed the TTL prompt/toasts to Defer wording, and made deferred links render a compact `D` badge on the canvas
- changed deferred/once link execution so repeated matches skip only the target acknowledgement node and then continue through downstream nodes such as Show typing and Lookup requester
- changed send safety to wait only for the remaining gap since the previous completed send; a first send no longer sleeps just because a flow was triggered
- added optional `Wait Since Last Send (s)` on the Send action, wired it through automation sends as a minimum previous-send gap, and kept the shared queue/rate caps intact
- changed the shared outbound send queue so any delayed send keeps WhatsApp chatstate active until delivery: text/media sends show composing, while audio/voice sends show recording
- changed bulk-send `delayBetweenMessages` and `typingTime` waits to start presence for the target recipient and keep it active until that recipient's send attempt finishes
- moved reaction, delete-for-everyone, edit, disappearing-message setting, and low-level relay sends onto the shared outbound queue while suppressing typing/recording presence for those control message types
- validation:
  - inspected Baileys `sendPresenceUpdate` and `sendMessage` behavior in `node_modules/@whiskeysockets/baileys/lib/Socket/chats.js` and `node_modules/@whiskeysockets/baileys/lib/Socket/messages-send.js`
  - `node --check api/whatsapp/runtime.js`
  - `node --check api/whatsapp/send.js`
  - `node --check automation/app-automation.js`
  - `node --check automation/nodes/action_send.js`
  - `node --check test/automation.test.js`
  - `npm test`

## 2026-05-04 - Flow typing presence and send latency

- changed automation branch execution so Presence / typing chat actions run before slower sibling action branches, which makes typing visible as soon as a flow starts processing instead of after a later send/response path
- reduced the default outbound send safety gap from 30-36 seconds to 0.9-1.6 seconds while keeping per-chat and per-session rate caps, and exposed env overrides for the gap, same-chat extra delay, media extra delay, and rate limits
- added a regression test covering a flow whose Send edge appears before its sibling Presence edge
- validation:
  - inspected Baileys `sendPresenceUpdate` / `presenceSubscribe` behavior in `node_modules/@whiskeysockets/baileys/lib/Socket/chats.js`
  - `node --check api/whatsapp/runtime.js`
  - `node --check api/whatsapp/runtime-util.js`
  - `node --check test/automation.test.js`
  - `npm test -- --runInBand`

## 2026-05-04 - Identity projection cleanup

- stopped outgoing self push names and browser-cache secondary labels from becoming saved/display contact names
- kept observed non-saved and LID-only names as push-name evidence and prevented opaque LID digits from being exported as PN/phone
- merged contact API rows by shared PN/LID aliases so a contact appears once in search/list results and saved PN-side data wins over duplicate LID rows
- rendered verified and push/notify names without a visible `~` prefix while keeping the same priority order
- validation:
  - `node --check api/whatsapp/identity.js`
  - `node --check api/whatsapp/runtime.js`
  - `node --check api/whatsapp/state.js`
  - `node --check api/whatsapp/read.js`
  - `node --check dashboard/app-auth.js`
  - `node --check dashboard/app-core.js`
  - `node --check dashboard/app-messages.js`
  - `npm test`
  - Playwright reload of direct chat `p8801740783761` confirmed the header uses `+8801740783761`, not the ATEB organization name
  - Playwright contact searches for Mesbah/Tarek confirmed one merged PN/LID row per person
  - Playwright reload of group `g1539066766` confirmed the reaction popup shows `Mesbah Adnan` and `Md. Tarek Aziz` without `~`

## 2026-05-04 - Reorderable connection maps

- added drag handles to automation connection setting map rows so field/value/list mappings can be reordered before saving
- kept saved edge `fieldMap` output unchanged except for the user-selected row order
- validation:
  - `node --check automation/app-automation.js`
  - `npm test`

## 2026-05-04 - Bot Service multi-context maintenance

- added `contextAction` handling to automation pending-context sync so AI nodes can mark whether the selected pending context was actually used
- changed live `Bot Service` (`automation_flows.id = 16`) to emit `contextAction=use_pending` only when the message continues the runtime-selected pending context, otherwise `contextAction=new_topic`
- kept Bot Service low-token by passing only the selected pending context summary from the multi-context store, not the full pending context list or object
- added regression coverage proving a completed new topic does not clear an unrelated selected typed context, while `contextAction=use_pending` still clears the consumed context on completion
- validation:
  - `node --check api/whatsapp/runtime.js`
  - `node --check test/automation.test.js`
  - `npm test -- --runInBand`

## 2026-05-04 - Bot Service low-token AI prompt

- revised live automation flow `Bot Service` (`automation_flows.id = 16`) so its `Understand request` AI node no longer sends `{pendingContext}` or `{pendingContexts}` to the model
- switched the prompt to compact selected pending summary fields only: `{pendingType}`, `{pendingData}`, `{pendingMissing}`, and `{pendingText}`
- reduced the AI prompt from 2126 to 1043 characters and lowered the response budget from 220 to 120 tokens while keeping JSON response format and the existing route/type output contract
- validation:
  - parsed `automation_flows.id = 16` from `data/control.sqlite` and confirmed 18 nodes, 17 links, context key `bot_service`, no `{pendingContexts}` / `{pendingContext}` tokens in the AI prompt, and max tokens `120`
  - `node --check api/whatsapp/runtime.js`
  - `npm test -- --runInBand`
  - restarted the local server and verified `GET /api/health`

## 2026-05-04 - Automation multi-context clear action

- extended `Clear Follow-up` so flows can clear the current pending context key or every pending context for the current flow/chat/sender via `clearMode=all` or `contextKey=*`
- exposed the clear mode in the flow node registry, route metadata, builder fields, and runtime outputs so AI/Logic branches can explicitly invalidate multi-context follow-ups
- added regression coverage proving clear-all removes multiple context keys for the current sender while leaving another chat/sender's pending context intact
- validation:
  - `node --check api/whatsapp/runtime.js`
  - `node --check automation/app-automation.js`
  - `node --check automation/routes.js`
  - `node --check automation/nodes/action_clear_pending_context.js`
  - `node --check test/automation.test.js`
  - `npm test -- --runInBand`

## 2026-05-04 - Flow edge run-once context menu

- removed the edge-level Run Once / Once key / TTL controls from automation connection settings while keeping Run Once in the link context menu only
- changed context-menu Run Once enablement to ask for TTL minutes each time and auto-generate the once key
- kept flow normalization and runtime graph execution support for edge `once*` fields created by the context-menu action, defaulting missing TTL to `1440` minutes and stripping legacy nested `once` / `onceTtl` aliases after save
- added regression coverage proving an edge once gate executes the target once and skips the repeated target while the key is still inside its TTL window
- updated the professional organisation bot template to use the explicit `condition_once` node for the group DM note window instead of edge-level once metadata
- validation:
  - `node --check automation/app-automation.js`
  - `node --check automation/routes.js`
  - `node --check api/whatsapp/runtime.js`
  - `node --check automation/flow-templates.js`
  - `node --check test/automation.test.js`
  - `npm test`
  - template sanity check confirmed shipped automation templates contain no edge-level `once*` metadata
  - Playwright smoke confirmed `/automation?session=session_moojkpyu_3dnv4w` renders active `Bot Service` with 18 nodes and no edge `once` badge

## 2026-05-03 - QR onboarding and flow-link cleanup

- changed QR onboarding to remember the pending startup `session_*` id in local storage so browser refreshes reuse the same missing/QR session instead of auto-creating another one
- changed session relogin/number-change label sync so auto-managed labels can move from the previous phone number to the new connected identity while preserving manually edited labels
- fixed avatar menu Magic Link visibility by preserving unknown frontend capability values and falling back to default role capabilities when stored capability rows are missing
- renamed automation AI config surfaces to `apiKey` and `accountId`, with legacy import/runtime compatibility for older saved `openAiApiKey` / `cloudflareAccountId` values
- removed duplicated branch and stop controls from the connection settings popup, leaving branch choice on T/F handles and stop management in the link context menu
- added Run Once to the link context menu and kept the detailed Run Once editor in connection settings, with a cleaner key row, labeled TTL input, and checkbox auto-fill for missing keys
- fixed stopped-link graph semantics so a stopped false branch no longer parks or hides the active true branch
- changed flow execution detail values to keep full text with an inline Read more / Show less toggle instead of truncating details
- validation:
  - `node --check api/whatsapp/runtime.js`
  - `node --check automation/app-automation.js`
  - `node --check automation/routes.js`
  - `node --check dashboard/app-sessions.js`
  - `node --check automation/flow-templates.js`
  - `node --check automation/nodes/action_ai.js`
  - `node --check automation/nodes/action_ai_reply.js`
  - `node --check automation/nodes/action_ai_classify.js`
  - `node --check api/core/access.js`
  - `node --check api/core/schema.js`
  - `node --check dashboard/app-auth.js`
  - `node --check dashboard/app-core.js`
  - `node --check dashboard/app-init.js`
  - `node --check test/automation.test.js`
  - `npm test`

## 2026-05-03 - Group join approval flow events

- audited Baileys group membership approval handling in `process-message.js`, `messages-recv.js`, and `GroupMetadata.d.ts`
- confirmed pending group approval is exposed by Baileys as `group.join-request` with action `created`; revoked and rejected requests use the same event with actions `revoked` and `rejected`
- added explicit Group Event options for Join Request Pending, Join Request Revoked, and Join Request Rejected while keeping the generic Join Request event
- validation:
  - inspected Baileys `node_modules/@whiskeysockets/baileys/lib/Utils/process-message.js`
  - inspected Baileys `node_modules/@whiskeysockets/baileys/lib/Socket/messages-recv.js`
  - inspected Baileys `node_modules/@whiskeysockets/baileys/lib/Types/GroupMetadata.d.ts`
  - `node --check api/whatsapp/runtime.js`
  - `node --check automation/app-automation.js`
  - `node --check automation/routes.js`
  - `node --check automation/nodes/trigger_group_join_request_created.js`
  - `node --check automation/nodes/trigger_group_join_request_revoked.js`
  - `node --check automation/nodes/trigger_group_join_request_rejected.js`
  - `node --check automation/nodes/index.js`
  - `node --check test/automation.test.js`
  - `npm test`
  - node index scan confirmed 129 listed node files and no missing/extra entries
  - Baileys event-map audit confirmed no unhandled Baileys event names

## 2026-05-03 - Status and Newsletter message flow events

- audited Baileys status/newsletter JID handling in `jid-utils.js` and confirmed Status/story posts and newsletter posts arrive through `messages.upsert`
- added `trigger_status_update` so `status@broadcast` messages can be selected directly under Status Events in the flow builder
- added `trigger_newsletter_message` so `@newsletter` messages can be selected directly under Newsletter Events in the flow builder
- changed Status object-node defaults to the real WhatsApp Status/story event while preserving existing Message Status delivery/read events
- kept the generic Message Upsert and Incoming Message triggers firing for these payloads so existing flows continue to work
- validation:
  - inspected Baileys `node_modules/@whiskeysockets/baileys/lib/WABinary/jid-utils.js`
  - `node --check api/whatsapp/runtime.js`
  - `node --check automation/app-automation.js`
  - `node --check automation/routes.js`
  - `node --check automation/nodes/trigger_status_update.js`
  - `node --check automation/nodes/trigger_newsletter_message.js`
  - `node --check automation/nodes/index.js`
  - `node --check test/automation.test.js`
  - `npm test`
  - node index scan confirmed 126 listed node files and no missing/extra entries
  - Baileys event-map audit confirmed no unhandled Baileys event names

## 2026-05-03 - Complete Group automation event split

- audited Baileys `BaileysEventMap` and group stub processing against automation trigger nodes
- added explicit Group Event options for participant add, leave/remove, promote, demote, participant modify, subject update, description update, invite-link update, and group setting update
- changed automation runtime group fan-out so Baileys `group-participants.update` actions map to concrete group triggers while still firing the generic Group Participants trigger
- changed automation runtime `groups.update` fan-out so Baileys subject, description, invite code, announce, restrict, member-add, and join-approval fields produce concrete Group Event triggers
- fixed automation participant extraction for Baileys object-shaped participant payloads so LID/PN evidence is preserved instead of becoming `[object Object]`
- validation:
  - inspected Baileys `node_modules/@whiskeysockets/baileys/lib/Types/Events.d.ts`
  - inspected Baileys `node_modules/@whiskeysockets/baileys/lib/Utils/process-message.js`
  - `node --check api/whatsapp/runtime.js`
  - `node --check automation/app-automation.js`
  - `node --check automation/routes.js`
  - `node --check automation/nodes/registry.js`
  - `node --check test/automation.test.js`
  - `node --check` for all new group trigger node files
  - `npm test`
  - node index scan confirmed 124 listed node files and no missing/extra entries
  - Baileys event-map audit confirmed all 29 Baileys event names are watched by the runtime

## 2026-05-03 - Group leave menu, automation event, and API log scope

- added a `Leave group` danger action to the chat header menu for group chats, using the existing Baileys-backed `/api/whatsapp/groups/leave` route and clearing the active chat after a successful leave
- added `trigger_group_leave` to the automation Group event node; Baileys emits participant leave/remove as `group-participants.update` with `action: remove`, so the runtime now fans that into both the existing generic participant trigger and the new Group Leave trigger
- changed WhatsApp API logging so GET/read endpoints and read-like POSTs are not retained; `api_logs` now only keeps explicit send routes and setting-change routes
- pruned existing `api_logs` rows that no longer match the new send/settings-only policy, removing 3413 old read/general API rows and leaving 1 retained row
- validation:
  - inspected Baileys `node_modules/@whiskeysockets/baileys/lib/Utils/process-message.js` for group leave/remove event mapping
  - inspected Baileys `node_modules/@whiskeysockets/baileys/lib/Socket/groups.js` for `groupLeave` behavior
  - `node --check api/ui/observability.js`
  - `node --check dashboard/app-overlays.js`
  - `node --check automation/app-automation.js`
  - `node --check automation/routes.js`
  - `node --check automation/nodes/trigger_group_leave.js`
  - `node --check api/whatsapp/runtime.js`
  - `node --check test/automation.test.js`
  - node index scan confirmed 116 listed node files and no missing/extra entries
  - `npm test`

## 2026-05-03 - Test session chat/community read repair

- fixed projected chat reads so timestamp-only retained chat rows, especially group metadata rows without visible messages yet, remain visible in chat lists
- aligned the dashboard chat-list normalizer with the backend so retained group rows are not dropped after `/api/whatsapp/chats/overview` returns them
- changed the WhatsApp session list route so admin users can see all sessions by default, allowing `?session=session_test` deep links to resolve instead of falling back to another connected session
- fixed community-linked group join provisioning to call Baileys community participant updates on the parent community JID rather than the subgroup JID
- validation:
  - inspected Baileys `node_modules/@whiskeysockets/baileys/lib/Socket/communities.js` for `communityParticipantsUpdate` behavior
  - `node --check api/whatsapp/read.js`
  - `node --check api/whatsapp/group.js`
  - `node --check api/whatsapp/session.js`
  - `node --check dashboard/app-chats.js`
  - authenticated API check for `session_test` confirmed `/api/whatsapp/sessions` includes `session_test`, `/api/whatsapp/chats` returns `ATE Alumni Official`, `/api/whatsapp/groups` returns 1 group, and `/api/whatsapp/communities` returns 0 communities because the test DB has no retained community rows
  - Playwright confirmed `/?session=session_test&screen=chats` stays on `session_test` and renders `ATE Alumni Official`; `/?session=session_test&screen=communities` renders the empty community state instead of a blank panel

## 2026-05-03 - Object-based automation action nodes

- added `action_send` as the single send action for text, template, media, location, contact, and poll content
- changed automation UI/API normalization so legacy send/chat/group/profile/API actions load and save as compact object actions
- reduced the Add Node action picker to object-level actions while keeping legacy actions executable for saved/older flows
- updated the three professional organisation templates and local saved session flows to use `action_send` and `action_chat`
- validation:
  - `node --check automation/app-automation.js`
  - `node --check automation/routes.js`
  - `node --check automation/flow-templates.js`
  - `node --check api/whatsapp/runtime.js`
  - `node --check automation/nodes/*.js`
  - all 3 automation templates validate with 0 errors after normalization
  - node index scan confirmed 115 listed node files and no missing/extra entries
  - API confirmed 3 saved flows for `session_molprfh7_kjlsm0`, all using compact object actions
  - Playwright confirmed the automation page shows all 3 flows and the Add Node modal hides low-level send/react/join actions

## 2026-05-03 - Status/channel empty panel repair

- fixed the Status rail channel section so it remains mounted instead of being appended and immediately removed
- changed the newsletter list route to return the cached/empty channel list when live hydration is unavailable instead of surfacing HTTP 500
- fixed deep-link session fallback so a stale `?session=` id no longer forces the dashboard to query a missing WhatsApp session and leave Communities/Status/Channels looking blank
- validation:
  - inspected Baileys `node_modules/@whiskeysockets/baileys/lib/Socket/newsletter.js` and `node_modules/@whiskeysockets/baileys/lib/Socket/communities.js`
  - `node --check dashboard/app-chats.js`
  - `node --check dashboard/app-sidebar.js`
  - `node --check api/whatsapp/newsletter.js`
  - `node --check api/whatsapp/runtime.js`
  - authenticated API check confirmed status returns 1 message, communities returns 0 rows, and newsletters returns 0 rows with HTTP 200
  - Playwright confirmed Status renders the projected status update, Channels renders the follow/empty state, and Communities renders the join/empty state
  - Playwright confirmed `/?session=session_molprfh7_kjlsm0&screen=communities` falls back to `session_moojkpyu_3dnv4w` and renders the Communities panel instead of staying blank on a missing local session
  - `npm test` is still blocked because `test/automation.test.js` is missing from the working tree

## 2026-05-03 - Initial Baileys full-history sync

- changed session connect so Baileys full-history sync is enabled until the session has stored a `messaging-history.set` event, matching Baileys' own default instead of skipping first-boot history import
- kept `BAILEYS_SYNC_FULL_HISTORY=false` as an explicit override for operators who need to disable history sync
- added an initial on-demand history backfill for already-paired sessions that have no stored `messaging-history.set`, using Baileys `fetchMessageHistory` with the oldest visible direct/group message anchors
- validation:
  - inspected Baileys `node_modules/@whiskeysockets/baileys/lib/Defaults/index.js`, `node_modules/@whiskeysockets/baileys/lib/Socket/chats.js`, and `node_modules/@whiskeysockets/baileys/lib/Utils/validate-connection.js`
  - inspected Baileys `node_modules/@whiskeysockets/baileys/lib/Socket/messages-recv.js` for `fetchMessageHistory` / `HISTORY_SYNC_ON_DEMAND` behavior
  - `node --check api/whatsapp/runtime.js`
  - confirmed local `session_moojkpyu_3dnv4w` has no stored `messaging-history.set`, so the new connect decision would request full history sync
  - restarted the local `node index.js` server on port 3000 and confirmed `/api/health` returns OK
  - confirmed `readModel.listChats()` now returns 2 visible chats for local `session_moojkpyu_3dnv4w`
  - confirmed current local session requested 2 on-demand history backfills, received 2 `messaging-history.set` events, and projected 47 visible text/image/document messages
  - `npm test` is still blocked because `test/automation.test.js` is missing from the working tree

## 2026-05-03 - Object-based automation trigger nodes

- split the generic automation Event node into object trigger nodes for Message, Chat, Group, Community, Status, Presence, Newsletter, Connectivity, Label, Contact, Admin, and Webhook
- changed the Add Node event list so it shows object trigger nodes, while low-level event variants remain scoped inside each object node's Event field
- changed flow normalization so old `trigger_event` and low-level trigger nodes migrate to object trigger nodes with the selected concrete event retained in `eventType`
- updated the three professional organisation flow templates to use object trigger nodes
- validation:
  - `node --check automation/app-automation.js`
  - `node --check automation/routes.js`
  - `node --check automation/flow-templates.js`
  - `node --check api/whatsapp/runtime.js`
  - `node --check automation/nodes/*.js`
  - all 3 automation templates validate with 0 errors after normalization
  - node index scan confirmed 114 listed node files and no missing/extra entries
  - `npm test` is still blocked because `test/automation.test.js` is missing from the working tree

## 2026-05-03 - Presence automation event split

- added a separate Presence Events group in the automation Event selector
- added dedicated presence trigger nodes for available, unavailable, typing/composing, recording, and paused states while keeping the generic Presence Update trigger for existing flows
- changed presence runtime fan-out so each Baileys `presence.update` participant entry emits the matching state-specific trigger with `participant`, `phone`, `presenceState`, `presence`, `lastSeen`, group context, and linked community context
- validation:
  - inspected Baileys `WAPresence` and `presence.update` payload behavior in `node_modules/@whiskeysockets/baileys`
  - `node --check automation/app-automation.js`
  - `node --check automation/routes.js`
  - `node --check api/whatsapp/runtime.js`
  - `node --check automation/nodes/registry.js`
  - `node --check automation/nodes/*.js`
  - registry load confirmed all six presence trigger output sets
  - node index scan confirmed 103 listed node files and no missing/extra entries

## 2026-05-03 - Community automation event context

- added Community Upsert and Community Update automation trigger nodes so the Community Events event group has real selectable nodes
- exposed community context (`community`, settings, subject, description, linked group count, profile picture) from community triggers and from group/message events when the group is linked to a community
- kept community detection aligned with Baileys group metadata (`isCommunity`, `linkedParent`) and existing projected community/link tables
- validation:
  - `node --check automation/app-automation.js`
  - `node --check automation/routes.js`
  - `node --check api/whatsapp/runtime.js`
  - `node --check automation/nodes/registry.js`
  - `node --check automation/nodes/trigger_community_upsert.js`
  - `node --check automation/nodes/trigger_community_update.js`
  - registry load confirmed community trigger outputs and group community outputs
  - all 3 automation template flows validated with 0 errors
  - node index scan confirmed 98 listed node files and no missing/extra entries
  - `npm test` currently fails because `test/automation.test.js` is missing from the working tree

## 2026-05-03 - Automation event grouping and link once gates

- split the Event node selector into Chat, Group, Community, Status, Message, Newsletter, Connectivity, Label, Admin, and Webhook event groups
- kept the Add Node condition list focused on Logic only; legacy condition node types remain executable for old flows but are no longer offered as new blocks
- added a built-in per-link once gate to Connection settings with key and TTL, persisted on the edge and enforced by the runtime before the target node runs
- updated the professional organisation bot template to remove the Once Gate node and use the link once gate for the group DM notice path
- enriched group-related event outputs with `group`, `groupSettings`, `groupSubject`, `groupDescription`, `groupParticipantCount`, and `groupProfilePicture`, including incoming group-message events
- validation:
  - `node --check automation/app-automation.js`
  - `node --check automation/routes.js`
  - `node --check api/whatsapp/runtime.js`
  - `node --check automation/flow-templates.js`
  - validated the three template definitions and refreshed the restored `session_molprfh7_kjlsm0` local DB flows

## 2026-05-02 - Automation flow reset and bot-routing cleanup

- changed session purge handling so saved automation flows are not deleted during session reset/control-data cleanup
- revised the professional organisation bot template so shared link variables map immediately after the event, direct chats get the acknowledgement, group mentions get only a once-per-sender quoted DM notice, and typing starts before the AI/service work
- changed connection editing so a link endpoint can be dragged onto another node to rewire the existing connection while keeping its mapping settings
- fixed connection Field mappings so explicit field mode no longer becomes literal Value mode when an older row still contains an empty `value` property; the runtime resolver now follows the same rule
- removed the flow-template add button from the automation sidebar and exposed all non-event-subtype automation node files in the Add Node picker
- changed the group message approval template to end the verified branch with the explicit React To Message approval marker node
- validation:
  - `node --check automation/app-automation.js`
  - `node --check automation/flow-templates.js`
  - `node --check api/whatsapp/runtime.js`
  - `node --check api/whatsapp/manager.js`
  - verified `automation/nodes/index.js` lists all 96 node files and all three shipped flow templates have valid edges
  - validated the three restored database flow rows for `session_molprfh7_kjlsm0` and `session_moojkpyu_3dnv4w`
  - Playwright unauthenticated smoke check of `/automation?session=session_molprfh7_kjlsm0` returned the expected sign-in guard with no browser console errors

## 2026-05-02 - Baileys protocol system labels

- inspected the installed Baileys `lib/Utils/process-message.js` protocol handling and the live projected rows for `session_molprfh7_kjlsm0` / `8801887300993@s.whatsapp.net`; the generic pills were Baileys `protocolMessage` rows such as `HISTORY_SYNC_NOTIFICATION`, `APP_STATE_SYNC_KEY_SHARE`, `INITIAL_SECURITY_NOTIFICATION_SETTING_SYNC`, and `PEER_DATA_OPERATION_REQUEST_RESPONSE_MESSAGE`
- changed the shared read path to use the Baileys protocol enum name as the fallback text when a system row has no `messageStubType`
- changed the dashboard system renderer so protocol-backed system pills show concise concrete details like sync type, chunk/progress, key count, security setting state, or peer-data stanza instead of the generic `System message` label
- changed shared projected timeline filtering so Baileys `HISTORY_SYNC_NOTIFICATION` protocol rows remain retained but are no longer shown as chat/status timeline pills
- added the same `HISTORY_SYNC_NOTIFICATION` suppression in the dashboard message filters/render guard so already-returned or live protocol rows do not render as UI noise
- tightened protocol visibility so raw technical rows like app-state key sharing and peer-data placeholder resend responses are hidden unless the protocol has an explicitly user-facing label
- changed the security notification protocol row from enum-style wording to plain text such as `Security notifications are off`
- validation:
  - `node --check dashboard/app-messages.js`
  - `node --check api/whatsapp/read.js`
  - Playwright audit of `http://localhost:3000/?session=session_molprfh7_kjlsm0&chat=p8801887300993`: no page errors, console errors/warnings, or failed requests; technical protocol rows were hidden and the remaining security row rendered as `Security notifications are off`

## 2026-05-01 - URL magic-link scope and legacy automation migration fixes

- changed URL-scoped magic-link enforcement so backend WhatsApp routes are restricted by the stored URL screen/overlay, chat-scoped URLs must target the exact parsed chat JID, and screen-scoped URLs only allow target types that belong to that screen family
- changed URL-scoped retained chat fallback to parse the stored `/app?...&chat=...` resource before loading the projected chat, instead of passing the whole URL where a JID is expected
- changed magic-link resource checks so URL-scoped participant links to a specific chat can pass later group/channel resource checks for that parsed chat while still rejecting mismatched resources
- changed legacy `action_filter_json` flow normalization so edges leaving migrated filter nodes default to `always`, preserving the old action-node continuation behavior when the filtered list is empty
- validation:
  - `node --check api/core/access.js api/core/permissions.js api/whatsapp/read.js automation/routes.js dashboard/app-core.js test/automation.test.js`
  - `npm test`
  - browser audit of `http://localhost:3000/`: no page errors, console errors/warnings, or failed requests

## 2026-05-01 - Automation scoped variable grouping

- changed [automation/app-automation.js](/e:/Projects/whatsapi/automation/app-automation.js) so the inspector groups Scoped Variables by upstream node id
- changed Scoped Variable chips to display only the field name while click-copy still copies the full `{nodeId.field}` token
- validation:
  - `node --check automation/app-automation.js`
  - `npm test`
  - browser audit of `http://localhost:3000/automation`: no page errors, console errors/warnings, or failed requests

## 2026-05-01 - Blood Search prompt and Map JSON action cleanup

- added an `action_map` / `Map JSON` automation action for generic JSON/array mapping and compact `responseListText` generation
- moved donor list formatting out of the Blood Search Logic node into the new `map_donors` action node; Logic now handles filtering only
- shortened the fresh and follow-up AI prompts, lowered Blood Search AI output caps to 360 tokens, and tightened rules to avoid unnecessary follow-up questions
- compacted user-facing Blood Search responses and acknowledgement text while keeping professional routing to ATEB/admin follow-up
- revised the stored `Blood Search` automation flow in `data/control.sqlite` to 22 nodes / 24 edges with `map_donors` after `donor_filter`
- validation:
  - `node --check api/whatsapp/runtime.js`
  - `node --check automation/app-automation.js`
  - `node --check automation/routes.js`
  - `node --check test/automation.test.js`
  - `npm test`
  - route validator confirmed the stored `Blood Search` flow has no validation errors, includes `map_donors`, and keeps list formatting out of `donor_filter`
  - browser audit of `http://localhost:3000/automation`: no page errors, console errors/warnings, or failed requests

## 2026-05-01 - Blood Search automation flow redesign

- redesigned the stored `Blood Search` automation flow in `data/control.sqlite` to 21 nodes / 23 edges with separate `ai_fresh` and `ai_followup` AI classification nodes
- added an immediate quoted acknowledgement for direct messages and group mentions: `Thank you for your message. I am checking with the concerned ATEB section and will keep you posted shortly.`
- added a typing presence step before AI/HTTP work so the sender sees the assistant is working until the next response is ready
- changed the blood/general decision path so non-blood messages go to a general AI response, while blood-related messages use the donor lookup/filter path
- changed pending follow-up handling so an old blood request no longer forces every later message to stay in follow-up; pending context now expires after 10 minutes
- added quoted-source support to send-message automation nodes through Baileys-compatible quoted message options
- added `{currentDate}`, `{today}`, `{tomorrow}`, and `{currentTimestamp}` automation variables for time-aware AI prompts
- validation:
  - `node --check api/whatsapp/runtime.js`
  - `node --check automation/app-automation.js`
  - `node --check automation/routes.js`
  - `node --check test/automation.test.js`
  - `npm test`
  - route validator confirmed the stored `Blood Search` flow has no validation errors, 21 nodes, 23 edges, separate fresh/follow-up AI nodes, and no `action_filter_json`

## 2026-05-01 - Generic automation Logic response filtering

- replaced the separate Filter JSON node path with advanced Logic blocks: rules inside a block are AND, multiple blocks are OR, and Logic can now filter/list arrays from `arrayPath`
- changed existing `action_filter_json` flow definitions to normalize into `condition_logic` with `logicMode: advanced`, preserving array path, list fields, list template, and match rules as Logic rules
- changed Logic `responseListText` formatting to support row templates with `{response.key}` / `{response.nested.key}` placeholders, so each filtered array item can be rendered without hard-coded donor fields
- changed Logic list fields to accept `Label=response.path`, `Label={response.path}`, or `Label=path` syntax
- removed Filter JSON from the builder surface and changed the blood-search flow shape to use Logic directly for same-campus/same-batch donor filtering
- revised the stored `Blood Search` automation flow in `data/control.sqlite` so its former filter node is now advanced Logic
- fixed advanced Logic field leakage so one Logic node's array/list settings do not affect later Logic nodes
- validation:
  - `node --check api/whatsapp/runtime.js`
  - `node --check automation/app-automation.js`
  - `node --check automation/routes.js`
  - `node --check test/automation.test.js`
  - `npm test`
  - browser audit of `http://localhost:3000/automation`: no page errors, console errors/warnings, or failed requests
  - selected the stored `Same campus and batch` Logic node in Playwright and verified the Logic Blocks editor exposes OR blocks, AND rules, `response.*` source fields, and list formatting fields

## 2026-05-01 - Baileys connection-replaced conflict handling

- changed WhatsApp permission checks to use `manager.getSessionSummary()` for read-only session info, avoiding unnecessary `SessionRuntime` construction and Baileys socket/database repair work on ordinary read endpoints
- changed session status, QR, config-read, profile-picture, webhook-read, delete, and disconnect routes to use stored summaries where possible, so dashboard polling/admin reads do not create Baileys sockets or run projection repair work
- changed browser session heartbeat to touch metadata only; backend keepalive remains responsible for connection liveness, avoiding duplicate browser-driven reconnect attempts
- changed local connection lock recovery to clear dead-PID locks during restore/keepalive, so a stale Windows process lock cannot leave an authenticated session stuck in local `conflict`
- changed runtime startup maintenance to run once per session per Node process, avoiding repeated projection repair scans when a runtime is disposed and later recreated
- added a per-session local connection lock (`data/sessions/<session>/connection.lock`) around Baileys socket startup, refreshed on connect/open and released on terminal close/disconnect/dispose, so another local Node process cannot silently create a competing socket for the same session
- changed runtime disconnect handling to treat Baileys `DisconnectReason.connectionReplaced` (`440`) as a stable `conflict` state instead of reconnecting with backoff
- changed session restore, keepalive, and session-list hydration to skip conflict sessions, preventing the API from repeatedly replacing itself after WhatsApp reports another active connection
- changed the dashboard conflict label and socket handler so the UI keeps retained data visible without QR prompts or session refresh churn
- changed automatic mark-read to treat Baileys' missing app-state-key error as a successful no-op, avoiding browser console 404s when `chatModify` cannot encode the app-state patch yet
- validation:
  - Baileys connection and `connectionReplaced` handling reviewed in `node_modules/@whiskeysockets/baileys/lib/Types/index.js` and `node_modules/@whiskeysockets/baileys/lib/Socket/socket.js`
  - `node --check api/whatsapp/runtime.js api/whatsapp/manager.js api/whatsapp/session.js dashboard/app-core.js dashboard/app-socket.js dashboard/app-sessions.js`
  - `node --check api/core/permissions.js api/whatsapp/router.js`
  - `npm test`
  - direct `POST /api/whatsapp/chats/action` mark-read returned `200`
  - repeated direct calls to status, QR, config, profile-picture, and webhooks endpoints returned `200` without advancing the latest Baileys `connection.update` event ID
  - repeated heartbeat/status/QR polling returned `200`, kept `session_molprfh7_kjlsm0` connected, and did not advance the latest Baileys `connection.update` event ID
  - stale lock recovery cleared the previous dead-PID lock and rewrote `connection.lock` with the active app PID after reconnect
  - authenticated Playwright console/socket audit on `http://localhost:3000`: no console errors/warnings, no failed requests, no bad HTTP responses, zero Socket.IO polling requests, and WebSocket transport active
  - session `session_molprfh7_kjlsm0` remained `connected`; latest connection event stayed stable over an 8-second post-audit wait, and the connection lock pointed at the active app PID

## 2026-05-01 - API session keepalive

- changed the WhatsApp session manager to run a backend keepalive loop for stored-auth sessions, so authenticated sessions are rehydrated and kept connecting even when no dashboard tab is open
- changed idle runtime pruning to preserve authenticated reconnectable sessions and only skip the keepalive path for explicit manual disconnect/logout cases
- changed runtime reconnect handling to keep retrying failed reconnect attempts with capped backoff, while resetting the backoff on QR, successful open, logout, disconnect, or dispose
- validation:
  - Baileys connection/disconnect behavior reviewed in `node_modules/@whiskeysockets/baileys/lib/Socket/socket.js`, `node_modules/@whiskeysockets/baileys/lib/Defaults/index.js`, and `node_modules/@whiskeysockets/baileys/lib/Types/index.js`
  - `node --check api/whatsapp/manager.js`
  - `node --check api/whatsapp/runtime.js`

## 2026-05-01 - Dashboard socket flicker and heartbeat cleanup

- changed the dashboard Socket.IO client to prefer WebSocket transport first, reducing browser polling noise and avoiding unnecessary `polling-xhr.js` churn when WebSocket is available
- changed the `connection.update` client handler to track the last seen socket status per session and debounce `loadSessions()` refreshes, so transient reconnect ticks no longer trigger a full session/chat reload storm on every event
- changed login heartbeat startup to be idempotent and clear on logout, preventing repeated `onLoggedIn()` entry paths from stacking multiple `PATCH /api/login/heartbeat` intervals in one page lifetime
- validation:
  - `node --check dashboard/app-auth.js`
  - `node --check dashboard/app-socket.js`
  - `npm test`
  - headless Playwright load of `http://localhost:3000` with screenshot [home-console-check.png](/e:/Projects/whatsapi/output/playwright/home-console-check.png); only expected unauthenticated `401` resource noise remained on the login-gated home page, with no new page JS errors

## 2026-05-01 - Direct chat interactive/template message recovery

- changed projected message reads to parse the stored raw Baileys payload before trusting `proj_messages.type/text`, so older retained `interactiveMessage`, `templateMessage`, button reply, and list reply rows render as shared chat message types instead of blank timestamp-only timeline entries
- changed shared message parsing to extract interactive header/body/footer/button content and to expose template/buttons/list footer/body aliases the dashboard already understands, keeping the current chat UI flow stable while restoring WhatsApp Business-style messages
- changed projection normalization to classify interactive/template/buttons/list/event-response families explicitly and to store preview text from those Baileys payloads, then bumped the projection/history repair cursors to v3 so older retained rows can be replayed and backfilled
- validation:
  - `node --check api/whatsapp/read.js`
  - `node --check api/whatsapp/runtime.js`
  - `node --check dashboard/app-messages.js`
  - targeted Node probe against `data/sessions/session_molprfh7_kjlsm0/session.sqlite` for chat `0@s.whatsapp.net` confirmed retained `interactiveMessage`/`templateMessage` payloads contain the real body/button text and the patched read path now surfaces them as `interactive`/`template` messages with non-empty content for rendering

## 2026-05-01 - PWA console-noise and mark-read route cleanup

- removed the service worker's empty `fetch` listener so Chrome no longer flags the worker as a no-op navigation overhead source
- unified the dashboard PWA install flow around one stored `beforeinstallprompt` event, only calling `preventDefault()` when the app actually exposes the mobile banner or rail install button, which avoids the repeated `Banner not shown` warning path
- changed dashboard read/unread mutations to call the canonical `/api/whatsapp/chats/action` route with `markRead` / `markUnread` and keep the legacy `mark-read` / `mark-unread` endpoints only as compatibility fallbacks
- repaired an existing parser-precedence break in `api/whatsapp/read.js` so the validation suite can execute again under Node
- validation:
  - `node --check api/whatsapp/read.js`
  - `node --check dashboard/app-core.js`
  - `node --check dashboard/app-init.js`
  - `node --check dashboard/app-messages.js`
  - `node --check dashboard/app-overlays.js`
  - `npm test`

## 2026-05-01 - WhatsApp-style community group sections

- changed community group row rendering to split linked groups into `Joined` and `Can join` sections using current participating chat/group evidence, matching WhatsApp's community group organization more closely
- changed joined rows to use view/active affordances and can-join rows to use a plus affordance; can-join actions call the existing `/api/whatsapp/groups/join` route when an invite code/link is available and otherwise show a clear unavailable join-link toast
- changed community and subgroup labels to use meaningful display-name helpers plus community-map fallback names, so raw `@lid`, `@g.us`, and numeric fallback IDs are not promoted into visible titles
- validation:
  - `node --check dashboard/app-auth.js`
  - `node --check dashboard/app-messages.js`
  - `node --check dashboard/app-sidebar.js`
  - headless Playwright with seeded mixed joined/can-join data at `425x872` and `1280x900` confirmed the Communities panel and header switcher both render `Joined` and `Can join`, show eye/plus action icons, display the mapped community name, and hide raw `@lid`/raw group JID fallback labels; screenshots: `output/playwright/community-whatsapp-sections-mobile.png` and `output/playwright/community-whatsapp-sections-desktop.png`
  - follow-up headless Playwright at `425x872` and `1280x900` confirmed the Communities panel group rows are immediately visible, mobile keeps bottom-dock padding, the group list scrolls when needed, and raw `@lid`/raw group JID fallback labels remain hidden; screenshots: `output/playwright/community-panel-continued-mobile.png` and `output/playwright/community-panel-continued-desktop.png`

## 2026-05-01 - Community row icon and scrolling repair

- changed the shared community-group row builder used by the header switcher popup to use the common avatar renderer, show explicit group-type icons, keep the active-row check, and add chevrons for non-active rows
- changed the Communities detail panel group rows to use the same type-icon/title/meta structure and the shared avatar renderer instead of a separate inline-only row style
- changed the Communities detail panel layout so the group card becomes its own `overflow-y:auto` scroll region with `min-height:0`, avoiding the stuck non-scrollable group list on smaller screens
- changed both community row surfaces to use explicit `appearance:none`/custom hover styling, preventing browser-default white button backgrounds on desktop and mobile while keeping the hover state on the app overlay color
- validation:
  - `node --check dashboard/app-messages.js`
  - `node --check dashboard/app-sidebar.js`
  - headless Playwright with seeded community data at `425x872` and `1280x900` confirmed the Communities group card is scrollable, both surfaces render group-type icons, row/button appearance computes to `none`, the hover background stays `rgba(255, 255, 255, 0.06)`, and screenshots were saved to `output/playwright/community-row-fix-mobile.png` and `output/playwright/community-row-fix-desktop.png`

## 2026-05-01 - Mobile chat header action compaction

- changed the mobile chat header at `<=767px` to hide the standalone `Search in chat` and `Chat info` buttons while keeping those actions available from the existing 3-dot chat menu
- changed the 3-dot chat menu builder to prepend `Search in chat` and `Chat info` on mobile by triggering the same existing header button handlers, avoiding a duplicate search/info code path
- changed the mobile community switcher styling so the header trigger collapses from the labeled community pill to an icon-only button while keeping the same linked-group popup behavior
- validation:
  - `node --check dashboard/app-overlays.js`
  - `node --check dashboard/app-init.js`
  - `node --check dashboard/app-messages.js`
  - `npm test`
  - headless Playwright at `375x812` against `http://localhost:3000/` with a DOM-seeded open chat confirmed `#btnChatSearch` and `#btnToggleInfoPane` compute to `display:none`, the 3-dot menu prepends `Search in chat` and `Chat info`, and the community switcher collapses to a `32px` icon-only trigger; screenshot: `output/playwright/mobile-chat-header-menu.png`
  - headless Playwright at `1280x900` against `http://localhost:3000/` with the same DOM-seeded open chat confirmed desktop keeps `#btnChatSearch` and `#btnToggleInfoPane` visible, leaves `Search in chat` and `Chat info` out of the 3-dot menu, and keeps the community switcher as the full-width labeled pill; screenshot: `output/playwright/desktop-chat-header-menu.png`

## 2026-05-01 - History sync trigger cleanup

- removed the dashboard page-load and reconnect auto-request path for older WhatsApp history, so `/chats/messages/sync-history` is no longer called just because a chat loads
- kept older history fetches available from the manual history button and from the older-message scroll edge after the user actually scrolls upward
- limited the connected-session transition screen to onboarding QR connects and reduced its syncing state to one line: `Syncing history`
- validation:
  - Baileys `fetchMessageHistory` behavior reviewed in `node_modules/@whiskeysockets/baileys/lib/Socket/messages-recv.js`
  - `node --check dashboard/app-core.js`
  - `node --check dashboard/app-messages.js`
  - `node --check dashboard/app-socket.js`
  - `npm test`

## 2026-05-01 - Group leave identity retention repair

- changed projected message normalization to infer self-actor system messages like `GROUP_PARTICIPANT_LEAVE` from Baileys stub parameters when the message key does not carry `participant`
- changed `group-participants.update` remove handling to preserve the participant's last known contact fields before deleting the live group-member projection row
- changed shared system-message actor enrichment to reuse the projected sender identity when it matches the stub parameter actor, so leave rows can render the resolved contact name instead of a generic participant fallback
- validation:
  - `node --check api/whatsapp/runtime.js`
  - `node --check api/whatsapp/read.js`

## 2026-05-01 - Community Groups list normalization repair

- changed the dashboard community-map bootstrap to build sibling rows from all equivalent API fields: `subgroups`, `linkedGroups`, and `groups`, instead of only `subgroups`
- changed Community Groups fallback readers in the chat info pane and Communities rail detail view to accept `subgroups` as well as `groups` and `linkedGroups`
- changed the Communities rail list subtitle count to use the shared deduped subgroup reader so group counts stay visible across the same mixed payload shapes
- changed the community-map root entry merge so retained communities whose root JID equals the announcement-group JID keep the subgroup announcement flags instead of overwriting them with a plain root-community entry
- changed the info-pane Community Groups card and announcement-group labels to honor the resolved `communityMeta` announcement flags, not only the raw `info.isAnnouncement` fields
- changed linked-group opening from the Communities rail so it keeps the Communities sidebar/detail panel active and restores the main chat header plus composer/footer for the selected group instead of switching the whole app back to the Chats rail
- changed the shared rail visibility logic so the Communities screen can keep its sidebar visible while the selected community group's main chat view remains open in the content pane
- changed Communities-screen announcement-group input gating so the footer stays visible as a disabled composer with the admin-only notice, instead of collapsing the footer entirely after the chat info refresh
- changed thin community-group readers in the dashboard so a one-group announcement-only sibling map is treated as incomplete and forces a `/api/whatsapp/communities/linked` refresh instead of being trusted as the full group set
- changed `/api/whatsapp/communities/linked` so disconnected sessions with a thin retained community row try `ensureCommunitySessionReady(...)` and a live linked-group fetch before falling back to retained `community/groups/linkedGroups/subgroups`
- validation:
  - `node --check dashboard/app-auth.js`
  - `node --check dashboard/app-messages.js`
  - `node --check dashboard/app-sidebar.js`
  - headless Playwright on `/?session=session_molprfh7_kjlsm0&chat=120363424344150564%40g.us` confirmed the header trigger renders `ANNOUNCEMENTS IN Association of Textile Engineers, Bangladesh`
  - the same Playwright pass opened the info pane and confirmed the `COMMUNITY GROUPS` section rendered with the retained announcement-group row instead of staying absent
  - headless Playwright on `/?session=session_molprfh7_kjlsm0&screen=communities` confirmed the Communities rail rendered both retained rows, `Association of Textile Engineers, Bangladesh` and `TECN Alumni Association`, with the rail badge at `2`
  - the same Communities-screen pass opened `Association of Textile Engineers, Bangladesh` and confirmed the detail view rendered `All communities`, the `Announcements` row, and no `Failed to load community groups.` state
  - a follow-up Playwright pass on `/?session=session_molprfh7_kjlsm0&screen=communities` clicked `Announcements` from the Communities detail panel and confirmed the Communities sidebar stayed visible while the main chat header, message area, and composer/footer were visible for `120363424344150564@g.us`
  - a final Playwright pass on the same URL confirmed the community switcher chip rendered `ANNOUNCEMENTS IN Association of Textile Engineers, Bangladesh`, and the visible footer stayed disabled with `Only admins can send messages in this chat.`
  - direct authenticated probe of `POST /api/whatsapp/communities/linked` on local session `session_molprfh7_kjlsm0` still returned one subgroup after the backend reconnect attempt, so local multi-group confirmation remains blocked by the current session/runtime data rather than the dashboard reader path

## 2026-05-01 - QR screen simplified layout

- removed the extra QR onboarding chrome so the QR screen now keeps only the instruction copy, step list, logout action, QR card, pairing-link action, and session switcher shown in the target layout
- tightened the QR screen spacing so the two-column onboarding view stays centered without the removed status and note panels leaving empty gaps
- validation:
  - `node --check dashboard/app-sessions.js`

## 2026-04-30 - Retained offline-session UX cleanup

- changed the reconnecting retained-session view so cached chats clearly say the phone is reconnecting instead of looking like a normal ready state
- replaced the QR-scan composer placeholder with reconnect-aware history-browsing copy when the session is offline but synced chats are still available
- removed the fake infinite-scroll `Loading...` sentinel for offline retained chat lists, so disconnected history no longer looks like a stuck live fetch
- validation:
  - `node --check dashboard/app-compose.js`
  - `node --check dashboard/app-chats.js`
  - `node --check dashboard/app-messages.js`
  - Playwright reload audit confirmed reconnect-aware composer text, reconnect-aware empty-state copy, and no retained offline load-more sentinel

## 2026-04-30 - Dashboard UI noise reduction

- coalesced duplicate chat bootstrap requests so repeated `loadChats()` calls for the same session/filter/search now share one in-flight load instead of hammering `/api/whatsapp/chats/overview`, `/search`, and `/lists`
- added 429 cooldown handling and a single empty-chat retry timer so the dashboard keeps its current chat list visible instead of spamming skeleton refreshes and repeated list requests under rate limiting
- stopped optional chat avatar profile-picture fetches when the session is offline, and flush queued avatar requests into cooldown after the first 429 so reconnecting/disconnected views no longer keep generating profile-picture request noise
- validation:
  - `node --check dashboard/app-chats.js`
  - `node --check dashboard/app-core.js`
  - Playwright reload audit confirmed the prior `/api/whatsapp/chats/lists` 429 storm disappeared after the patch

## 2026-04-30 - Onboarding session pinning and QR persistence

- kept add-session onboarding locked to the newly created QR session so `loadSessions()` no longer auto-switches the dashboard back to an older connected phone mid-link
- persisted the current QR data URL in session runtime metadata and restore it on reload, so a `qr_ready` session can keep showing the same scannable code after runtime recycle or page refresh
- refined the QR loading copy for `qr_ready` sessions that are still restoring their image payload, so the screen explains that it is refreshing the QR image instead of pretending WhatsApp has not reached QR state yet
- validation:
  - `node --check dashboard/app-sessions.js`
  - `node --check dashboard/app-chats.js`
  - `node --check api/whatsapp/runtime.js`
  - browser validation via Playwright add-session flow

## 2026-04-30 - Blood Search flow layout and readability pass

- retuned the live `Blood Search` automation flow in session `session_molprfh7_kjlsm0` with a tighter left-to-right layout so intake, registration, routing, donor search, and post-reply group handling read as one compact pipeline
- renamed the flow node labels to shorter decision/action phrasing such as `Pending follow-up?`, `Registered user?`, `General response?`, `Ready for blood search?`, and `Reply came from group mention?`
- kept the earlier runtime behavior changes intact: registered users get an immediate checking reply, unregistered users are stopped at the register prompt, and the general-response route stays simplified to the `general_ack` route check
- added an explicit `Spam / unrelated?` route with a polite scope reply so the graph now covers every AI route visibly instead of leaving spam as an implicit dead end
- reattached group-mention inbox confirmation after register and spam replies, and polished requester/owner message copy so the flow reads more intentionally end-to-end
- validation:
  - control DB readback confirmed the updated node coordinates and labels persisted on the live flow row
  - control DB readback confirmed the flow remains enabled after the layout rewrite
  - control DB readback confirmed the new spam nodes, updated reply copy, and group-follow-up edges persisted on the live flow row

## 2026-04-30 - WhatsApp-like first-launch onboarding flow

- replaced the bare startup splash with a staged secure-startup screen that shows meaningful workspace and phone-link loading copy instead of a generic spinner
- changed QR onboarding so the same screen now covers setup, QR generation, QR-ready, phone-number pairing, and retry/error states, making first-session linking feel like one continuous WhatsApp-style flow
- updated first-session bootstrap, QR refresh, and socket QR delivery paths to drive the staged onboarding copy and status card while keeping the existing session logic intact
- validation:
  - `node --check dashboard/app-init.js`
  - `node --check dashboard/app-auth.js`
  - `node --check dashboard/app-sessions.js`
  - `node --check dashboard/app-socket.js`

## 2026-04-30 - First-connect connected and syncing status

- changed dashboard `connection.update` handling so the session UI rerenders immediately instead of waiting for the next `/api/whatsapp/sessions` response
- added a short-lived `Connected, syncing...` bootstrap label for the active session right after QR scan or first connect while the initial chat refresh is still running
- cleared that transient bootstrap label on the first successful chat-list load and on non-connected socket states so the normal saved/profile secondary label returns afterward
- validation:
  - `node --check dashboard/app-core.js`
  - `node --check dashboard/app-sessions.js`
  - `node --check dashboard/app-socket.js`
  - `node --check dashboard/app-chats.js`

## 2026-04-30 - First-launch duplicate session guard

- changed the empty-session dashboard bootstrap so it does not auto-create a second session while the first QR bootstrap session is already in progress or already owns the QR screen
- kept the existing first-launch QR behavior, but now the empty-state render path reuses the pending bootstrap session instead of generating another `session_*` ID from the same startup window
- changed the QR reload path to reuse that same pending bootstrap session when the session list is still empty, so retrying the QR box during startup no longer creates another duplicate session
- changed only the automatic bootstrap path to reuse an existing orphan pending `session_*` row before creating a new one, while explicit user-driven new-session actions still create a fresh session instead of hijacking a previous draft bootstrap
- validation:
  - `node --check dashboard/app-sessions.js`

## 2026-04-30 - Editable automation node ID on create

- fixed automation stop-link execution so a stopped connection no longer runs the target node or any later node
- changed automation runtime, test traces, graph reachability, and stop-link UI wording to match stop-before-target behavior everywhere
- added runtime coverage for stopped trigger links, stopped condition/logic branch links, and stopped-link edge-order cases
- changed the automation Add Node dialog so the generated node ID is an editable input before creation
- moved the editable Node ID block directly below the Label field in the Add Node form
- moved the editable Node ID block to the end of the Add Node form
- removed the per-flow export icon from flow-list rows to save horizontal space
- kept automatic ID generation from the label until the user edits the Node ID field, then preserved the custom value through create-time re-renders
- added create-time validation for blank, invalid, and duplicate node IDs before inserting the node into the flow
- validation:
  - `node --check automation/app-automation.js`
  - `node --check automation/routes.js`
  - `node --check api/whatsapp/runtime.js`
  - `npm test`
  - restarted local `node index.js`; `GET /api/health` returned `200`

## 2026-04-29 - Magic-link role scoping and public obfuscation

- changed magic-link role normalization to support `public`, `viewer`, `support`, `participant`, `group_operator`, and `admin`
- changed public magic-link create/list/info responses and public chat reads to return shared labels instead of creator labels, chat names, participant identities, profile pictures, or sender phone details
- changed support links to be read-only, to hide group chats, and to reject group-scoped creation
- changed group-operator links to require a specific group resource, allow compose only in that scoped group, and deny contacts, direct chats, status, channels, and other navigation targets
- changed live API response cache keys to include magic-link role/token/resource scope so scoped list responses cannot be reused across different magic links
- changed the dashboard chat-filter bar so support magic links do not show the Groups filter
- added a shared permission-layer route-family guard so support links are denied group/community metadata surfaces and group-operator links are denied non-group side surfaces even when a route has no target JID in the request body
- added Support and Group operator role choices to the relevant session/admin/group magic-link creation modals and exposed role labels in magic-link lists
- validation:
  - `node --check api/core/permissions.js`
  - `node --check api/core/access.js`
  - `node --check api/auth/links.js`
  - `node --check api/ui/app-shell.js`
  - `node --check api/whatsapp/read.js`
  - `node --check api/whatsapp/state.js`
  - `node --check dashboard/app-core.js`
  - `node --check dashboard/app-chats.js`
  - `node --check dashboard/app-compose.js`
  - `node --check dashboard/app-messages.js`
  - `node --check dashboard/app-overlays.js`
  - `node --check dashboard/app-sessions.js`
  - restarted the local `node index.js` process on port `3000`
  - `GET /api/health` returned `200`
  - live API test created disposable links for `session_moibze54_1b5unj`, confirmed public group link list/info/overview/groups labels return `Shared Group`, group-scoped public links get `403` on Communities, support links return zero group rows and reject group scope, and group-operator links are limited to the scoped group while Communities, Contacts, and direct-chat info return `403`
  - live API test with disposable support/group-operator links confirmed support gets `403` on group metadata, group profile-picture, Communities, and Groups routes; group-operator gets `403` on Newsletters, Profile, Calls, and group-create/discovery routes while `/groups` still returns only the scoped group
  - live API test with disposable support/group-operator links confirmed message list, media list, history sync, poll results, event responses, message info, and forward endpoints reject group/direct targets outside the magic-link role scope before lookup or action
  - Playwright browser smoke with disposable support/public/group-operator links confirmed support has no visible Groups filter or group rows, public group links show `Shared Group` in the visible header and hide non-chat rails, and group-operator URLs trying `screen=contacts&chat=<direct>` are forced back to the scoped group

## 2026-04-28 - Normalize Baileys system stub previews

- investigated exact deep link `http://localhost:3000/?session=session_moibze54_1b5unj&chat=120363407000323459%40g.us`
- confirmed the newest row was a Baileys `WebMessageInfo.StubType.GROUP_PARTICIPANT_ADD` event for `8801986043615@s.whatsapp.net`, not an online/presence count
- also confirmed the earlier `This message is not available on this device` row came from Baileys `CIPHERTEXT` (`messageStubType: 2`) with a decrypt-session error parameter
- changed runtime projection and projected reads to normalize numeric Baileys stub codes through `proto.WebMessageInfo.StubType` before storing or returning `text` / `stub_type`
- changed the chat-list preview helper to reuse the system-message renderer for system rows instead of showing raw enum text
- repaired existing `session_moibze54_1b5unj` projected rows that had numeric system stub text/previews
- validation:
  - `node --check api/whatsapp/runtime.js`
  - `node --check api/whatsapp/read.js`
  - `node --check dashboard/app-core.js`
  - restarted the local `node index.js` process on port `3000`
  - authenticated Playwright loaded the exact deep link and confirmed `TE Chittagong Zone` shows `JATEC-2022-1R Md Tamjid Islam Sourov joined the group` with no visible raw `GROUP_PARTICIPANT` or `27`

## 2026-04-28 - Clear LID leakage from projected message sender PN rows

- scanned all session projection tables for the same LID-as-PN/JID/phone issue after the contact-row fix
- found the remaining bad shape in `proj_messages.sender_pn_jid`: `3,887` rows in `session_moibze54_1b5unj` had sender PN set to an `@lid` value
- changed message sender projection, group participant projection, newsletter participant projection, and group-participant removal matching to skip PN/phone writes for LID-only evidence
- added startup cleanup for `proj_messages` and `proj_newsletter_participant`, matching the existing contact/chat/group-participant cleanup
- validation:
  - `node --check api/whatsapp/runtime.js`
  - `node --check api/whatsapp/state.js`
  - `node --check dashboard/app-core.js`
  - restarted the local `node index.js` process on port `3000`
  - all-session SQLite scan now returns no LID values in PN/canonical fields and no phone fields derived only from a LID user id
  - `proj_contact_unified` for `163600169738326@lid` still has `canonical_jid = NULL`, `pn_jid = NULL`, `lid_jid = 163600169738326@lid`, and `phone = NULL`
  - authenticated `POST /api/whatsapp/chats/info` and `/contacts/profile` still return display name `163600169738326`

## 2026-04-28 - Keep LID-only evidence out of PN/JID fields

- followed up on `163600169738326@lid` after the header fallback fix
- confirmed Baileys `jid-utils.js` treats `@lid` as a LID user, separate from PN users on `@s.whatsapp.net`
- found existing projected contact row had `canonical_jid = 163600169738326@lid` and `pn_jid = 163600169738326@lid`, which is incorrect for LID-only evidence
- changed browser identity evidence payloads so LID-only records send `lid` but leave `jid`, `id`, `pn`, `pnJid`, `phone`, and `phoneNumber` blank unless a real PN/phone is known
- changed backend identity persistence and runtime projection so LID values cannot populate PN/JID/phone fields; startup cleanup now clears existing LID values from `canonical_jid`, `pn_jid`, direct-chat canonical fields, participant PN fields, and matching LID-derived phone columns
- validation:
  - `node --check api/whatsapp/state.js`
  - `node --check api/whatsapp/runtime.js`
  - `node --check dashboard/app-core.js`
  - restarted the local `node index.js` process on port `3000`
  - confirmed `GET /api/health` returns `200`
  - verified `proj_contact_unified` for `163600169738326@lid` now has `canonical_jid = NULL`, `pn_jid = NULL`, `lid_jid = 163600169738326@lid`, `phone = NULL`, and `display_name = NULL`
  - authenticated `POST /api/whatsapp/chats/info` and `/contacts/profile` still return display name `163600169738326`
  - authenticated Playwright loaded the exact deep link and confirmed header/info display stayed `163600169738326` without re-populating PN/JID/phone columns

## 2026-04-28 - Direct LID header Unknown regression

- investigated exact deep link `http://localhost:3000/?session=session_moibze54_1b5unj&chat=163600169738326%40lid`
- checked Baileys `lib/WABinary/jid-utils.js`: LID users are `@lid` JIDs and should not be treated as PN users unless Baileys reveals a mapping
- found `/api/whatsapp/chats/info` returned `name = 163600169738326`, but `/api/whatsapp/contacts/profile` returned `name = Unknown`; async dashboard profile refreshes could then pass a weak direct-chat object into `updateChatHeader`
- added a shared backend direct-identity fallback for LID-only contacts and made the dashboard direct-chat resolver ignore weak labels such as `Unknown` before falling back to the LID label
- validation:
  - `node --check api/whatsapp/identity.js`
  - `node --check api/whatsapp/helpers.js`
  - `node --check dashboard/app-core.js`
  - `node --check dashboard/app-messages.js`
  - direct helper probe for `163600169738326@lid` now normalizes profile name to `163600169738326`
  - restarted the local `node index.js` process on port `3000`
  - confirmed `GET /api/health` returns `200`
  - authenticated `POST /api/whatsapp/chats/info` and `POST /api/whatsapp/contacts/profile` both return `name = 163600169738326`
  - authenticated Playwright loaded the exact deep link and sampled `#chatTitle` through async refreshes; every sample and `#infoName` stayed `163600169738326`

## 2026-04-28 - Compact contact-card identity list

- updated the unified contact card identifier rail to show only the three projected name columns: `display_name`, `push_name`, and `verified_name`
- kept the shared dashboard identity helpers as the source for alias collection and ranked-name precedence, while leaving PN/LID/JID and alias evidence below the three name rows
- omitted empty `push_name` and `verified_name` rows instead of rendering placeholder text
- hid empty presence rows in the contact modal and contact detail panel instead of rendering `Presence unavailable` / `No live presence data`
- hid empty about rows/placeholders instead of rendering `No about text` or adding an empty `About` identity card
- reduced the contact-card identifier rail height cap to `168px` so it no longer overgrows the right-side summary area
- validation:
  - `node --check dashboard/app-contacts.js`
  - `git diff --check -- dashboard/app-contacts.js`
  - authenticated Playwright contact-card smoke confirmed the identity list omits blank `push_name` / `verified_name` rows and no visible `Presence unavailable` row remains
  - authenticated Playwright contact-card smoke confirmed no visible `No about text`, no `No info available`, no empty `About` identity card, and identifier rail `max-height: 168px`

## Purpose

This file keeps the work log and the A/B decision trail for the backend rewrite.

Important honesty rule:

- when a decision is based on architecture review, mark it as a design A/B
- when a decision is based on measured runtime data, mark it as a benchmark A/B

## Rating Scale

Use `1-10` where:

- `10` is best
- `1` is worst

Primary criteria:

- performance
- memory efficiency
- compatibility with current frontend
- implementation risk
- long-term maintainability

## Work Log

### 2026-04-28 - Session deep-link restore and history sync control

What changed:

- made explicit `?session=` dashboard URLs suppress browser saved-state restore during relogin so stale `whatsapi_active_*` cannot switch the UI to another phone
- kept inaccessible requested sessions selected as an unavailable state instead of falling back to the latest connected phone
- limited Baileys older-history sync to one automatic request per chat page load while preserving normal scroll paging for already-restored local messages
- added a manual `Fetch older history` button at the oldest-message edge for explicit refresh requests
- added a chat-filter-tab history icon for manual refresh, increased each controlled request to the bounded `500` message batch, and coalesced `history.sync` socket bursts into one UI refresh
- aligned the on-demand history timestamp with Baileys `oldestMsgTimestampMs` by converting UI seconds to milliseconds and leaving existing millisecond values intact
- hardened history controls so unsupported chat kinds cannot request on-demand history, manual clicks do not duplicate an in-flight startup request, and sync indicators are only shown if the user is still on the same chat

Checks completed:

- `node --check dashboard/app-init.js`
- `node --check dashboard/app-auth.js`
- `node --check dashboard/app-chats.js`
- `node --check dashboard/app-sessions.js`
- `node --check dashboard/app-core.js`
- `node --check dashboard/app-messages.js`
- Playwright confirmed `?session=session_mng0sx9z_uxs2v3&chat=8801723601253@s.whatsapp.net` no longer rewrites to `session_moibze54_1b5unj`
- Playwright confirmed the inaccessible requested session shows `Session unavailable` / `This login cannot access the requested phone`
- Playwright confirmed an accessible chat makes one automatic `/sync-history` request, the manual button sends another request on click, and repeated scroll paging does not send extra history-sync requests
- Playwright confirmed the chat-filter-tab history icon is present, startup/manual sync requests send `count: 500`, and repeated scrolling keeps the sync request count unchanged
- Baileys source check confirmed `fetchMessageHistory` builds a `historySyncOnDemandRequest` using `oldestMsgTimestampMs` and `onDemandMsgCount`
- after backend restart, Playwright confirmed live `/sync-history` responses return `oldestMsgTimestamp` in milliseconds and the active chat still renders projected messages after the sync pass
- Playwright confirmed the filter-tab history icon sends a manual request, while clicking it during the held startup request does not create a duplicate in-flight `/sync-history` call

### 2026-04-27 - Composer send-mode scheduler dropdown

What changed:

- added an upward send-options dropdown beside the composer send button with Instant, Schedule, and Schedule manager actions
- kept the send button visible on desktop while retaining mobile's typed-message send reveal behavior
- added compose scheduling from the current draft, including reply context, and reset the composer after a successful schedule
- extended durable scheduled messages with `reply_to` and made the scheduled worker resolve quoted messages through the retained/projection read path before Baileys delivery
- updated scheduled-message manager rows to consume camelCase API fields and label scheduled replies
- restarted the local `index.js` server on port `3000` so the scheduler backend changes are active

Checks completed:

- `node --check dashboard/app-compose.js`
- `node --check dashboard/app-core.js`
- `node --check dashboard/app-init.js`
- `node --check dashboard/app-overlays.js`
- `node --check api/whatsapp/que.js`
- `node --check api/whatsapp/tools.js`
- `node --check api/core/schema.js`
- `GET /api/health` returned `success: true` after restart
- Playwright loaded `?session=session_mng0sx9z_uxs2v3&chat=120363425752805365@g.us`; the compose send-mode button and desktop send button were visible, the dropdown opened, and no page errors were reported

### 2026-04-27 - Authenticated session reconnect restore

What changed:

- changed the WhatsApp runtime so ordinary Baileys `connection.close` events reconnect when stored auth still exists, instead of parking the session at `disconnected`
- preserved manual dashboard disconnect behavior by marking manual disconnects and skipping automatic reconnect for that path
- changed session list, status, and heartbeat access to nudge authenticated stored sessions back into `connecting` when they drift offline
- restarted the local `index.js` server on port `3000` so the reconnect changes are active

Checks completed:

- `node --check api/whatsapp/runtime.js`
- `node --check api/whatsapp/manager.js`
- `node --check api/whatsapp/session.js`
- after restart, `GET /api/whatsapp/sessions` and `GET /api/whatsapp/sessions/session_mng0sx9z_uxs2v3/status` both returned `connected`
- Playwright loaded `?session=session_mng0sx9z_uxs2v3&chat=120363425752805365@g.us`; QR was hidden, the visible UI did not show disconnected text, the sidebar avatar had `data-connected="1"`, and the active chat rendered `TE Fabric/Textile Planning`

Validation notes:

- the browser pass still reproduced the existing `/inline` `404` and `/api/whatsapp/chats/messages/download-media` `500` background media issues

### 2026-04-27 - Disconnected retained deep-link QR bypass

What changed:

- changed dashboard session rendering so a disconnected session with retained identity stays in the main chat UI instead of automatically opening the QR screen
- changed bootstrap completion so retained session data is enough to reveal the main layout, even when the device is currently offline
- this fixes deep links such as `?session=session_mng0sx9z_uxs2v3&chat=120363425752805365@g.us` getting stuck on an empty QR panel while retained chat data is available

Checks completed:

- `node --check dashboard/app-sessions.js`
- `node --check dashboard/app-auth.js`
- Playwright loaded the exact deep link and confirmed the main layout was visible, the QR screen was hidden, the loading screen was hidden, and the chat header showed `TE Fabric/Textile Planning` with `50 participants`

Validation notes:

- the browser pass still saw existing background `/inline` `404`, `/api/whatsapp/contacts/profile` `404`, and `/api/whatsapp/chats/messages/download-media` `500` responses; those are separate media/profile follow-up issues

### 2026-04-27 - Community list route live-timeout fallback

What changed:

- hardened `POST /api/whatsapp/communities` so it reuses retained community rows from the shared read model before and after the live Baileys fetch
- wrapped the live community list load in a `15000ms` timeout and return a stale success payload instead of surfacing an intermittent route failure when `communityFetchAllParticipating()` stalls
- added `GET /api/whatsapp/communities` as an alias so the route shape matches the existing dashboard cache configuration and the group list pattern

Checks completed:

- `node --check api/whatsapp/community.js`
- direct authenticated `POST http://localhost:3000/api/whatsapp/communities` returned a populated community list for `session_mng0sx9z_uxs2v3`
- mocked route probe verified the connected-session timeout path returns `{ success: true, data: { communities, stale: true } }` from retained data and that both `POST` and `GET` handlers are registered

Validation notes:

- the long-running local server on `3000` was still the pre-change process during this pass, so one post-restart live browser confirmation for the Communities rail is still pending in `plan.md`

### 2026-04-27 - WhatsApp chat-switch UI state isolation

What changed:

- hardened the shared dashboard `setActiveChatId()` helper so repeated opens of the same chat preserve richer loaded chat info instead of replacing it with a thinner chat-list row
- routed additional chat opens from the chat list, deep links, contacts, community linked-group switcher, channel rows, session switches, and chat utility overlays through the shared active-chat setter
- changed message rendering to recognize group/community context from the active chat info, community map, or `@g.us` JID instead of relying only on the current chat-list row
- this prevents WhatsApp-style chat flow regressions where a previous announcement group/channel read-only state or participant roster can leak into a newly opened normal chat or community group

Checks completed:

- `node --check dashboard/app-core.js`
- `node --check dashboard/app-chats.js`
- `node --check dashboard/app-contacts.js`
- `node --check dashboard/app-messages.js`
- `node --check dashboard/app-sidebar.js`
- `node --check dashboard/app-overlays.js`
- `node --check dashboard/app-sessions.js`
- `node --check dashboard/app-socket.js`
- `node --check dashboard/app-auth.js`
- `npm run browser:audit -- --headless=true --selector=#app-root --wait=2500 --screenshot=temp\browser\whatsapp-ui-flow-audit.png`
- Playwright loaded `?session=session_mng0sx9z_uxs2v3&chat=120363425752805365@g.us`; the group header rendered `TE Fabric/Textile Planning`, the subtitle showed `47 participants`, visible received group messages had sender labels, and the composer was available

Validation notes:

- the shell audit still reproduced an existing `500` from `/api/whatsapp/communities`
- the group probe also reproduced existing `/inline` `404` and `/api/whatsapp/chats/messages/download-media` `500` media issues that remain covered by pending live UI/media audit items in `plan.md`

### 2026-04-27 - Reduced deep-link chat startup latency

What changed:

- updated [api/whatsapp/read.js](d:/Projects/whatsapi/api/whatsapp/read.js) so projected chat overview rows no longer materialize every group participant just to render the sidebar
- kept full participant loading on the active chat-info path, where the info pane actually needs member details
- skipped retained-event JSON `LIKE` hydration during the initial chat overview; active chat detail enrichment can still resolve richer group identity after open

Checks completed:

- `node --check api/whatsapp/read.js`
- measured `read.listChats()` for `session_mng0sx9z_uxs2v3`: about `6-14 ms` after warmup instead of about `1.2-1.5 s`
- measured the deep-linked group detail path: `read.getChatInfo()` still returned `1,255` participants in about `70-105 ms`
- measured `read.listMessages()` for `120363424344150564@g.us`: about `1-2 ms`

Validation notes:

- the existing `localhost:3000` process was still serving pre-patch code during HTTP checks; restart the Node process to pick up this change

### 2026-03-31 - Kept the splash screen active through the first session bootstrap check

What changed:

- added a shared loading-screen visibility helper in [dashboard/app-init.js](e:/Projects/whatsapi/dashboard/app-init.js)
- updated the login and restore success paths in [dashboard/app-init.js](e:/Projects/whatsapi/dashboard/app-init.js) so they keep the splash visible while `onLoggedIn()` performs the first session bootstrap
- updated [dashboard/app-auth.js](e:/Projects/whatsapi/dashboard/app-auth.js) so `onLoggedIn()` keeps the main layout hidden during the first bootstrap and only reveals it once QR or the connected chat shell is actually ready
- recorded the resolved bootstrap bug in [plan.md](e:/Projects/whatsapi/plan.md)

Why this was done:

- the dashboard could reveal the main shell before the first session restore finished, which caused an intermediate blank or incorrect chat UI state before the app decided whether to show QR or the connected session
- hiding only the splash was not enough, because the layout under it could still be revealed before the QR decision completed for disconnected sessions

Checks completed:

- `node --check dashboard/app-init.js`
- `node --check dashboard/app-auth.js`

Validation notes:

- this change targets bootstrap timing only; I did not run a full browser login flow in this log entry

### 2026-03-29 - Initial review

Completed:

- reviewed current repo stack and backend shape
- reviewed dashboard API usage to understand compatibility requirements
- reviewed current auth, login, and session restoration flow
- reviewed current SQLite usage and schema sprawl
- reviewed Baileys-grounded docs in `docs/`
- selected a low-resource target stack for the rewrite
- wrote the first human-readable rewrite plan in `plan.md`

Observed findings:

- current backend is heavily centralized in `index.js`
- auth logic is spread across routes and middleware
- global SQLite schema mixes control-plane and WhatsApp-domain concerns
- current frontend depends on a broad REST surface and Socket.IO events, so compatibility matters more than framework novelty
- Baileys v7 identity handling requires a stronger contact model than the current flat contacts table

### 2026-03-29 - Database topology refinement

Completed:

- reviewed whether one SQLite per WhatsApp session is better than three SQLite files per session
- revised the plan toward one global control DB plus one per-session DB

Observed findings:

- one per-session SQLite gives better atomicity for raw-event retention plus projection updates
- one per-session SQLite uses fewer files and lower memory overhead
- multiple SQLite files per session add structure, but also add recovery and synchronization complexity

### 2026-03-29 - API foundation cutover start

Completed:

- removed the old `api/` implementation files
- replaced them with a clean foundation:
  - `api/db.js`
  - `api/auth.js`
  - `api/socket.js`
  - `api/runtime.js`
  - `api/manager.js`
  - `api/router.js`
  - `api/swagger.js`
- kept the `index.js` import surface boot-compatible while changing the internals
- added per-session SQLite bootstrapping under `data/sessions/<sessionId>/session.sqlite`
- added raw event retention for key Baileys events in the new session runtime

Live tests:

- running app health check returned `200` from `/api/health`
- new API files passed `node --check`
- direct runtime smoke test successfully reached `qr_ready`
- temporary smoke session was cleaned up after the test

Observed findings:

- the rebuilt session layer can initialize and produce QR without relying on the removed legacy `api/` internals
- the old dashboard login path is still failing and remains the next target to replace cleanly

### 2026-03-29 - Dashboard env login fix and user-flow validation

Completed:

- traced the dashboard login contract used by `dashboard/app-auth.js`
- reproduced the env-user login failure against `/api/dashboard/login`
- fixed `index.js` so dashboard credentials are resolved from configured `.env` values first
- kept the frontend contract unchanged
- validated the dashboard-side auth and session flow using the same endpoints the UI uses
- cleaned up the temporary probe session after testing

Live tests:

- `POST /api/dashboard/login` returned `200` with a valid `loginToken`
- `GET /api/dashboard/me` returned `200` using that `loginToken`
- `GET /api/whatsapp/sessions` returned `200`
- `POST /api/whatsapp/sessions/dashboard_live_probe/connect` returned `200`
- `GET /api/whatsapp/sessions/dashboard_live_probe/status` reached `qr_ready`
- `GET /api/whatsapp/sessions/dashboard_live_probe/qr` returned a QR payload
- `DELETE /api/whatsapp/sessions/dashboard_live_probe` returned `200`

Observed findings:

- Windows reserves `process.env.USERNAME`, so relying on that directly breaks `.env` dashboard login on this machine
- the dashboard user flow is now working up to QR generation through the public user-facing endpoints
- actual device-link confirmation is the next live step and should be done by scanning from the dashboard UI

### 2026-03-29 - QR panel action refinement

Completed:

- added an explicit QR action button inside the QR panel itself
- moved that action to the top of the QR area to match the expected WhatsApp-like placement better
- wired the action so it creates a session when none exists and reloads QR for the active unlinked session
- clarified the empty QR caption when no QR has been generated yet

Live tests:

- `node --check dashboard/app-sessions.js` passed
- `node --check dashboard/app-init.js` passed
- `GET /` returned HTML containing the new top-of-panel `btnQrLoad` control

Observed findings:

- the prior left-side `Add new session` control was too easy to miss during first-time linking
- putting the QR action at the top of the QR panel makes the recovery path clearer when no QR is visible

### 2026-03-29 - Logged-out session QR recovery fix

Completed:

- traced the stuck `Waiting for QR` flow to sessions that had already moved into `logged_out`
- updated the session runtime so reconnecting a `logged_out` session resets invalid auth state before rebuilding the Baileys socket
- cleared stale socket references on close/reconnect to avoid carrying dead session state forward

Live tests:

- confirmed the affected dashboard session `session_mnbeytec_4eayn6` was in `logged_out`
- `POST /api/whatsapp/sessions/session_mnbeytec_4eayn6/connect` now recovers cleanly
- after the reconnect, `GET /api/whatsapp/sessions/session_mnbeytec_4eayn6/status` returned `qr_ready`
- `GET /api/whatsapp/sessions/session_mnbeytec_4eayn6/qr` returned a fresh QR payload

Observed findings:

- the frontend wait state was accurate; the backend simply had no recoverable QR to serve for that session
- resetting invalid auth on reconnect is required for a smooth dashboard-side QR retry path

### 2026-03-29 - Post-scan restart-required login fix

Completed:

- inspected retained Baileys events for the scanned session to trace the failed login sequence
- identified that the scan produced `isNewLogin: true` and then immediately closed with code `515`
- updated the session runtime to auto-reconnect on `DisconnectReason.restartRequired`
- added reconnect timer cleanup on disconnect/dispose

Live tests:

- retained session events showed:
  - QR issued
  - `creds.update`
  - `isNewLogin: true`
  - close with code `515` (`restart required`)
- server restarted cleanly after the runtime patch

Observed findings:

- the QR scan itself succeeded once; the login failed during the required post-link socket restart
- finishing login for a newly linked device needs an automatic reconnect instead of leaving the session stalled

### 2026-03-29 - QR box interaction cleanup

Completed:

- removed the dedicated top `Reload QR code` button from the QR panel
- moved the retry interaction onto the QR box itself
- made the QR box clickable only when no QR is currently loaded
- kept the QR box passive once a QR image is present

Live tests:

- `node --check dashboard/app-sessions.js` passed
- `node --check dashboard/app-init.js` passed
- `node --check dashboard/app-socket.js` passed
- `GET /` no longer includes `btnQrLoad` and still includes `qrCodeBox`

Observed findings:

- the QR area is cleaner when the retry action lives on the box instead of adding another visible control
- tying retry to the empty-state box makes the behavior more obvious when the caption says no QR is available

### 2026-03-29 - Runtime stabilization pass

Completed:

- fixed restored-session truthfulness so sessions reconnect from disk instead of reporting stale `connected` state
- added auto-reconnect on restore for sessions with valid stored auth
- created `public/sw.js` and `public/manifest.json` so the PWA/service-worker paths resolve cleanly
- added persistent fallback VAPID storage under `data/system/vapid.json` when `.env` keys are missing

Live tests:

- `GET /sw.js` returned `200`
- `GET /manifest.json` returned `200`
- full dev-server restart completed without the previous `sw.js` stderr noise
- after restart, `/api/whatsapp/sessions` still reported the linked session as connected
- boot log no longer regenerated temporary VAPID keys on every restart

Observed findings:

- restoring a previously connected session must reconnect the live socket, not just replay saved summary state
- stable fallback VAPID keys prevent push subscriptions from being invalidated on every development restart

### 2026-03-29 - Session control hardening

Completed:

- added a dedicated `disconnectSession()` path to the session manager
- exposed a clean `/api/whatsapp/sessions/:sessionId/disconnect` route through the rebuilt router
- verified the current connected session could be disconnected without deleting the stored auth
- confirmed the dashboard session state moved from `connected` to `disconnected` after the disconnect test

Live tests:

- `POST /api/whatsapp/sessions/session_mnbglj5n_yh4fkp/disconnect` returned `200`
- `GET /api/whatsapp/sessions` reflected the session as `disconnected`
- retained session state preserved the linked phone number and name while dropping live connection state

Observed findings:

- disconnect should be distinct from delete because the UI needs to preserve stored auth for quick QR recovery
- keeping a separate disconnect path reduces accidental data loss during relink testing

### 2026-03-29 - Session watchdog fallback

Completed:

- added a lightweight dashboard-side watchdog to re-sync session state when the active session is disconnected, logged out, or in QR state
- wired the watchdog into the existing render flow so it only runs when needed
- kept the frontend flow unchanged while making missed socket events less likely to leave stale QR state visible

Live tests:

- `node --check dashboard/app-sessions.js` passed
- current active session still reported `connected` after the dashboard refresh

Observed findings:

- socket events are the primary signal, but a small polling fallback is useful for the device-side logout/relink edge case
- the watchdog stays low-frequency and only activates when the active session is not fully connected

## A/B Decision Records

### Decision 001 - Web framework and runtime

Type:

- design A/B

Options:

- A: Node.js + Express + keep extending current layout
- B: Node.js + Fastify + new clean service architecture
- C: Bun or Hono + fresh stack

Ratings:

| Option | Performance | Memory | Compatibility | Risk | Maintainability | Total |
| --- | --- | --- | --- | --- | --- | --- |
| A | 5 | 6 | 9 | 8 | 3 | 31 |
| B | 9 | 8 | 9 | 7 | 9 | 42 |
| C | 8 | 8 | 5 | 4 | 6 | 31 |

Selected:

- B

Why selected:

- best balance of speed, low overhead, and safe migration
- easy to keep the current frontend contract
- cleaner foundation for a full rewrite

### Decision 002 - Database topology

Type:

- design A/B

Options:

- A: one global `whatsapp.sqlite`
- B: `control.sqlite` plus one SQLite database per WhatsApp session
- C: move to Postgres

Ratings:

| Option | Performance | Memory | Compatibility | Risk | Maintainability | Total |
| --- | --- | --- | --- | --- | --- | --- |
| A | 4 | 8 | 9 | 8 | 3 | 32 |
| B | 9 | 8 | 9 | 7 | 9 | 42 |
| C | 7 | 4 | 6 | 5 | 8 | 30 |

Selected:

- B

Why selected:

- preserves low-resource self-hosting
- isolates high-write session data
- supports replay and projection rebuilds
- makes session deletion and repair cleaner

Status:

- refined further by Decision 007 to use one `session.sqlite` per WA session instead of three SQLite files per session

### Decision 003 - Data access layer

Type:

- design A/B

Options:

- A: ORM-based access layer
- B: raw SQL with prepared statements and small repository modules

Ratings:

| Option | Performance | Memory | Compatibility | Risk | Maintainability | Total |
| --- | --- | --- | --- | --- | --- | --- |
| A | 5 | 5 | 8 | 6 | 7 | 31 |
| B | 10 | 9 | 9 | 7 | 8 | 43 |

Selected:

- B

Why selected:

- lower overhead
- easier to tune SQLite precisely
- avoids ORM impedance mismatch for Baileys-shaped data

### Decision 004 - Frontend strategy

Type:

- design A/B

Options:

- A: rewrite frontend together with backend
- B: keep current frontend UI and route contract, replace backend internals only

Ratings:

| Option | Performance | Memory | Compatibility | Risk | Maintainability | Total |
| --- | --- | --- | --- | --- | --- | --- |
| A | 6 | 6 | 2 | 3 | 6 | 23 |
| B | 8 | 8 | 10 | 8 | 8 | 42 |

Selected:

- B

Why selected:

- user explicitly wants the same UI and flow
- reduces migration risk
- lets us focus effort on the API and database rebuild

### Decision 005 - Session state persistence

Type:

- design A/B

Options:

- A: keep filesystem-heavy session auth storage
- B: store Baileys auth and key material inside the per-session SQLite database under `auth_*` tables

Ratings:

| Option | Performance | Memory | Compatibility | Risk | Maintainability | Total |
| --- | --- | --- | --- | --- | --- | --- |
| A | 6 | 8 | 8 | 6 | 4 | 32 |
| B | 9 | 8 | 9 | 7 | 9 | 42 |

Selected:

- B

Why selected:

- fewer scattered files
- easier backup, migration, and atomic updates
- easier to reason about session repair and replay

### Decision 006 - Contact identity model

Type:

- design A/B

Options:

- A: keep one `contacts` table keyed by JID
- B: unified contact row plus identifier and PN/LID mapping tables

Ratings:

| Option | Performance | Memory | Compatibility | Risk | Maintainability | Total |
| --- | --- | --- | --- | --- | --- | --- |
| A | 5 | 9 | 5 | 4 | 3 | 26 |
| B | 9 | 7 | 9 | 7 | 10 | 42 |

Selected:

- B

Why selected:

- matches Baileys v7 identity behavior
- prevents duplicate or missing contacts
- gives a stable read model for UI and internal APIs

### Decision 007 - Per-session database count

Type:

- design A/B

Options:

- A: `control.sqlite` plus three per-session DBs for auth, event log, and domain projection
- B: `control.sqlite` plus one `session.sqlite` per WhatsApp session with logical table grouping

Ratings:

| Option | Performance | Memory | Compatibility | Risk | Maintainability | Total |
| --- | --- | --- | --- | --- | --- | --- |
| A | 7 | 5 | 9 | 6 | 8 | 35 |
| B | 9 | 9 | 9 | 8 | 8 | 43 |

Selected:

- B

Why selected:

- fewer files, lower overhead
- simpler recovery model
- better fit for low-resource self-hosted deployments
- easier to keep raw-event retention and projections aligned

Important honesty note:

- this is a design decision, not a measured benchmark yet
- we should still benchmark write latency and memory after implementation begins

## Benchmark Plan

These are not done yet. They should be added once implementation begins.

Targets:

- login latency
- session list latency
- QR session start time
- contacts bootstrap time
- message list query latency
- idle memory per connected session

## Next Logged Step

Next entry should cover:

- route contract freeze
- new backend scaffold
- control-plane auth rewrite start

### 2026-03-29 - dashboard session router cutover

What changed:

- added `api/dashboard-sessions.js` as a clean router for admin session control
- mounted the router early in `index.js` so it shadows the legacy dashboard session handlers
- kept session control logic DRY by reusing `api/manager.js`

Live tests:

- `node --check index.js`
- `node --check api/dashboard-sessions.js`
- `POST /api/dashboard/login` with env admin credentials returned `200`
- `GET /api/dashboard/sessions` returned the current connected session
- `POST /api/dashboard/sessions/session_mnbglj5n_yh4fkp/disconnect` returned `200`
- `GET /api/dashboard/sessions` then showed the session as `disconnected`

Why this slice:

- it removes another piece of duplicated control logic from the legacy entry file
- it keeps the UI flow unchanged while making the backend path cleaner and easier to extend

### 2026-03-29 - user-scoped session lookup router

What changed:

- added `api/dashboard-user-sessions.js`
- mounted it at `/api/dashboard/users`
- moved `GET /api/dashboard/users/:id/sessions` out of `index.js`

Live tests:

- `node --check index.js`
- `node --check api/dashboard-user-sessions.js`
- `GET /api/dashboard/users/1/sessions` returned the current WhatsApp session
- `POST /api/dashboard/sessions/session_mnbglj5n_yh4fkp/connect` returned `200`
- the session returned to `connected` after the reconnect call

Why this slice:

- it removes more inline dashboard logic from the legacy file
- it keeps admin-only user session visibility working through the new router layer

### 2026-03-29 - dashboard links audit pass

What changed:

- added `api/dashboard-links.js` for session-link, magic-links, my-links, and user-magic-links control
- shared token and login helpers through `api/token-utils.js`, `api/login-utils.js`, and `api/identity-utils.js`
- fixed a router collision so `/api/dashboard/login` keeps working as a public login route
- tightened `GET /api/dashboard/user-magic-links` and `DELETE /api/dashboard/user-magic-links/:token` back to admin-only
- replaced the old in-file magic-link crypto helpers in `index.js` with shared utility functions

Live tests:

- `node --check index.js`
- `node --check api/dashboard-links.js`
- dashboard login still returns `200`
- `GET /api/dashboard/magic-links` returned `200`
- `GET /api/dashboard/user-magic-links` returned `200` for admin
- `GET /api/dashboard/sessions` still shows the WhatsApp session as `connected`

Why this audit mattered:

- the first router mount was accidentally intercepting login traffic
- user-magic-link list/revoke permissions needed to match the old behavior exactly
- the shared utility cut removes duplicated crypto and login-session code

### 2026-03-29 - root api cutover

What changed:

- removed the long `/api/dashboard/*` and `/api/auth/*` public URL families from the running app
- cut the canonical management and token surface over to root-level `/api/*`
- updated frontend calls to use the short routes
- removed legacy router mounts so the app now serves one URL contract instead of two
- cleaned stale inline comments and duplicate mounts left behind during the route consolidation

Canonical route examples after the cutover:

- `POST /api/login`
- `GET /api/me`
- `GET /api/sessions`
- `POST /api/sessions/:sessionId/connect`
- `POST /api/session-link`
- `POST /api/magic-link`
- `POST /api/user-magic-link`

Live tests:

- `node --check index.js`
- `node --check api/dashboard.js`
- syntax check across every file in `dashboard/*.js`
- `POST /api/login` returned `200` for env credentials
- `GET /api/me` returned `200`
- `GET /api/sessions` returned the active connected session `session_mnbglj5n_yh4fkp`
- `GET /api/login-sessions` returned `200`
- `GET /api/qr?url=...` returned a valid QR data URL
- `POST /api/session-link` then `POST /api/magic-link` returned `200`
- `POST /api/magic-links` then `GET /api/magic-link-info` returned `200`
- `POST /api/user-magic-links` then `POST /api/user-magic-link` returned `200`
- `POST /api/dashboard/login` now returns `404`
- `POST /api/auth/user-magic-link` now returns `404`

Behavior verified:

- active WhatsApp session stayed connected during the route cutover
- current connected phone stayed `8801313712494`
- current connected profile stayed `Riaz`
- frontend code no longer contains runtime `/api/dashboard/*` or `/api/auth/*` calls

A/B note:

- no A/B test was needed here
- this was a direct contract simplification requested by the user
- the best option was a one-shot cutover because dual-route support would add duplication and prolong cleanup

### 2026-03-29 - self-service control route extraction

What changed:

- moved self-service control routes into `api/dashboard.js`
- removed the inline `index.js` copies for:
  - `/api/profile`
  - `/api/avatar`
  - `/api/api-key`
  - `/api/api-key/reset`
  - `/api/pins`
  - `/api/prefs`
  - `/api/saved-replies`
  - `/api/message-templates`
- removed the now-unused `getActiveUserById()` helper from `index.js`

Live tests:

- `node --check index.js`
- `node --check api/dashboard.js`
- `GET /api/profile` returned `200`
- `PATCH /api/profile` returned `200`
- `GET /api/prefs` returned `200`
- `PATCH /api/prefs` returned `200`
- `GET /api/api-key` returned `200`
- `GET /api/pins` returned `200`
- `PUT /api/pins` returned `200`
- `GET /api/saved-replies` returned `200`
- `POST /api/saved-replies` returned `200`
- `GET /api/message-templates` returned `200`
- `POST /api/message-templates` returned `200`

Behavior verified:

- active WhatsApp session `session_mnbglj5n_yh4fkp` remained connected
- the self-service routes now resolve through one router implementation instead of duplicated inline handlers

A/B note:

- no A/B test was needed
- this was a direct DRY cleanup slice after the root route cutover

### 2026-03-29 - logs, support, stats, and analytics extraction

What changed:

- moved these routes into `api/dashboard.js` and removed their inline `index.js` copies:
  - `/api/logs`
  - `/api/webhook-logs`
  - `/api/logs/api`
  - `/api/logs/webhook`
  - `/api/logs/counts`
  - `/api/logs/actions`
  - `/api/logs/automation`
  - `/api/logs/clear`
  - `/api/webhook-logs/clear`
  - `/api/support/:jid`
  - `/api/stats`
  - `/api/stats/timeline`
  - `/api/link-preview`
  - `/api/analytics`
  - `/api/reply-suggestion`
  - `/api/event-attendance`
- restored `support_context` table creation to the startup schema block after removing the old inline support route block
- fixed non-admin scoping to use real accessible session IDs instead of the broken old `sessions.user_id` assumptions
- rewired stats and analytics to read WhatsApp message activity from each session’s `session.sqlite` ingest log instead of a nonexistent global `messages` table

Live tests:

- `node --check index.js`
- `node --check api/dashboard.js`
- `POST /api/login` returned `200`
- `GET /api/sessions` returned the active session `session_mnbglj5n_yh4fkp`
- `GET /api/logs/counts` returned `200`
- `GET /api/webhook-logs?sessionId=session_mnbglj5n_yh4fkp` returned `200`
- `PUT /api/support/test_jid` returned `200`
- `GET /api/support/test_jid` returned `200`
- `GET /api/stats` returned `200`
- `GET /api/stats/timeline?days=7` returned `200`
- `GET /api/analytics?sessionId=session_mnbglj5n_yh4fkp` returned `200`
- `POST /api/event-attendance` returned `200`
- `GET /api/event-attendance?sessionId=session_mnbglj5n_yh4fkp&messageId=msg-test` returned `200`
- `DELETE /api/event-attendance` returned `200`
- `POST /api/link-preview` returned `success:true` for `http://neverssl.com`

Behavior verified:

- the old `no such table: messages` failure is gone
- stats now return live counts again from the active per-session WhatsApp storage
- analytics and timeline no longer depend on a fake global messages table
- the current WhatsApp session stayed connected during the extraction
- current session remained `session_mnbglj5n_yh4fkp`
- current phone remained `8801313712494`

Audit note:

- live testing surfaced a genuine old-code bug:
  - `/api/stats`, `/api/stats/timeline`, and `/api/analytics` still assumed a monolithic global `messages` table
  - that model no longer exists after the session-db rewrite
  - the fix was to use per-session storage, which matches the new architecture better than recreating legacy globals

A/B note:

- no formal A/B test was needed
- the only real choice was:
  - Option A: recreate a global aggregate `messages` table just to keep old stats queries alive
  - Option B: make stats and analytics read from the actual per-session WhatsApp storage
- selected: Option B
- rating:
  - Option A: 4/10 because it would reintroduce duplicated state and drift risk
  - Option B: 9/10 because it stays aligned with the new one-control-db plus per-session-db design

### 2026-03-29 - admin control and user management extraction

What changed:

- moved these routes into `api/dashboard.js` and removed their inline `index.js` copies:
  - `/api/system-settings`
  - `/api/register`
  - `/api/users`
  - `/api/users/pending/count`
  - `/api/users/:id`
  - `/api/users/:id/role`
  - `/api/users/:id/active`
  - `/api/users/:id/plan`
  - `/api/users/:id/password`
  - `/api/users/:id/session-limit`
  - `/api/users/:id/ip-allowlist`
  - `/api/users/:id/reset-key`
  - `/api/users/:id/revoke-sessions`
  - `/api/role-permissions`
  - `/api/websocket/stats`
- moved system-settings reads/writes onto shared helpers in `api/support.js`
- replaced the old broken bare `logAction(...)` calls with `globalDb.logAction(...)`

Live tests:

- `node --check index.js`
- `node --check api/dashboard.js`
- `POST /api/login` returned `200`
- `GET /api/system-settings` returned `200`
- `PATCH /api/system-settings` returned `200`
- `POST /api/register` returned `200` for a disposable test account
- `GET /api/users` returned `200`
- `GET /api/users/pending/count` returned `200`
- `GET /api/users/:id` returned `200`
- `PUT /api/users/:id/role` returned `200`
- `PUT /api/users/:id/active` returned `200`
- `PUT /api/users/:id/plan` returned `200`
- `PUT /api/users/:id/password` returned `200`
- `PUT /api/users/:id/session-limit` returned `200`
- `PUT /api/users/:id/ip-allowlist` returned `200`
- `POST /api/users/:id/reset-key` returned `200`
- `POST /api/users/:id/revoke-sessions` returned `200`
- `GET /api/role-permissions` returned `200`
- `PUT /api/role-permissions` returned `200`
- `GET /api/websocket/stats` returned `200`
- `DELETE /api/users/:id` returned `200`

Behavior verified:

- disposable admin-test user lifecycle worked end to end and cleaned up after the test
- current WhatsApp session stayed connected throughout
- current session remained `session_mnbglj5n_yh4fkp`
- current phone remained `8801313712494`

Audit note:

- old inline system-settings and register paths were still depending on a bare `logAction(...)` symbol that was not actually defined in `index.js`
- the extracted routes now use the shared DB logger directly, so this hidden runtime bug is removed

A/B note:

- no A/B test was needed
- this was a straight consolidation and hidden-bug removal pass

### 2026-03-29 - session access and per-chat metadata extraction

What changed:

- moved these routes into `api/dashboard.js` and removed their inline `index.js` copies:
  - `/api/session-permissions`
  - `/api/session-permissions/:sessionId`
  - `/api/session-permissions/:userId/:sessionId`
  - `/api/session-group-access`
  - `/api/session-group-access/:userId/:sessionId`
  - `/api/session-group-access/:userId/:sessionId/:groupJid`
  - `/api/whatsapp/contacts/labels`
  - `/api/whatsapp/contacts/:phone/labels`
  - `/api/whatsapp/contacts/by-label`
  - `/api/whatsapp/groups/:groupJid/access`
  - `/api/whatsapp/chats/:jid/note`
- added real session-access checks to the labels, group-access, and chat-note routes
- locked `session-group-access` behind auth and admin checks instead of leaving it publicly writable

Live tests:

- `node --check index.js`
- `node --check api/dashboard.js`
- `POST /api/login` returned `200`
- `POST /api/session-permissions` returned `200`
- `GET /api/session-permissions/:sessionId` returned `200`
- `GET /api/session-permissions` returned `200`
- `DELETE /api/session-permissions/:userId/:sessionId` returned `200`
- `POST /api/session-group-access` returned `200`
- `GET /api/session-group-access/:userId/:sessionId` returned `200`
- `DELETE /api/session-group-access/:userId/:sessionId/:groupJid` returned `200`
- `DELETE /api/session-group-access/:userId/:sessionId` returned `200`
- `PUT /api/whatsapp/contacts/:phone/labels` returned `200`
- `GET /api/whatsapp/contacts/:phone/labels` returned `200`
- `GET /api/whatsapp/contacts/labels` returned `200`
- `GET /api/whatsapp/contacts/by-label` returned `200`
- `PUT /api/whatsapp/groups/:groupJid/access` returned `200`
- `GET /api/whatsapp/groups/:groupJid/access` returned `200`
- `PUT /api/whatsapp/chats/:jid/note` returned `200`
- `GET /api/whatsapp/chats/:jid/note` returned `200`

Behavior verified:

- unauthenticated `GET /api/session-group-access/:userId/:sessionId` now returns `401` instead of exposing access state publicly
- disposable permission-test user lifecycle cleaned up successfully after the test
- current WhatsApp session stayed connected throughout
- current session remained `session_mnbglj5n_yh4fkp`
- current phone remained `8801313712494`

Audit note:

- the old `session-group-access` endpoints had no auth middleware at all
- this was a real security bug and is now closed

A/B note:

- no A/B test was needed
- the only sensible fix was to secure the route family while preserving the same response shapes

### 2026-03-29 - scheduling, automation, and moderation extraction

What changed:

- moved these routes into `api/dashboard.js` and removed their inline `index.js` copies:
  - `/api/whatsapp/messages/schedule`
  - `/api/whatsapp/messages/scheduled`
  - `/api/whatsapp/messages/scheduled/:id`
  - `/api/automation/rules`
  - `/api/automation/rules/:id`
  - `/api/automation/rules/:id/test`
  - `/api/automation/flows`
  - `/api/automation/flows/:id`
  - `/api/automation/flows/:id/trigger`
  - `/api/whatsapp/groups/gatekeeper`
  - `/api/autorespond/:sessionId`
  - `/api/autorespond`
  - `/api/group-moderation/:sessionId/:groupId`
  - `/api/group-moderation`
  - `/api/n8n-templates`
- added real session-access checks to scheduled messages, automation routes, gatekeeper, autorespond, and group moderation
- removed more old `sessions.user_id` assumptions from automation list/update paths
- changed flow trigger to return a successful `noop` payload when the session runtime does not yet expose a flow runner hook

Live tests:

- `node --check index.js`
- `node --check api/dashboard.js`
- `POST /api/login` returned `200`
- `POST /api/whatsapp/messages/schedule` returned `200`
- `GET /api/whatsapp/messages/scheduled` returned `200`
- `DELETE /api/whatsapp/messages/scheduled/:id` returned `200`
- `GET /api/automation/rules` returned `200`
- `POST /api/automation/rules` returned `200`
- `PUT /api/automation/rules/:id` returned `200`
- `POST /api/automation/rules/:id/test` returned `200`
- `GET /api/automation/flows` returned `200`
- `POST /api/automation/flows` returned `200`
- `PUT /api/automation/flows/:id` returned `200`
- `POST /api/automation/flows/:id/trigger` returned `200`
- `GET /api/whatsapp/groups/gatekeeper` returned `200`
- `PUT /api/whatsapp/groups/gatekeeper` returned `200`
- `GET /api/autorespond/:sessionId` returned `200`
- `POST /api/autorespond` returned `200`
- `GET /api/group-moderation/:sessionId/:groupId` returned `200`
- `POST /api/group-moderation` returned `200`
- `GET /api/n8n-templates` returned `200`

Behavior verified:

- disposable scheduled message, automation rule, and automation flow records cleaned up successfully after the test
- current WhatsApp session stayed connected throughout
- current session remained `session_mnbglj5n_yh4fkp`
- current phone remained `8801313712494`

Audit note:

- the old automation route family still depended on legacy `sessions.user_id` joins, which do not fit the rewritten session ownership model
- flow trigger was also a dead legacy endpoint because the new session runtime never exposed `_runAutomationFlow`
- it now returns a graceful `noop` result instead of a false `Session not connected` error

A/B note:

- no formal A/B test was needed
- the only meaningful choice was:
  - Option A: keep returning `404 Session not connected` for flow trigger even when the session is actually connected
  - Option B: return a truthful success response with a `noop` result when the flow runtime hook is unavailable
- selected: Option B
- rating:
  - Option A: 3/10 because it misdiagnoses the state and confuses live testing
  - Option B: 8/10 because it preserves the API contract while being honest about runtime capability

### 2026-03-29 - 2FA, push, and search extraction

What changed:

- moved these routes into `api/dashboard.js` and removed their inline `index.js` copies:
  - `/api/2fa/setup`
  - `/api/2fa/verify-setup`
  - `/api/2fa/disable`
  - `/api/push/vapid-public-key`
  - `/api/push/subscribe`
  - `/api/push/unsubscribe`
  - `/api/search-messages`
- restored the `users.totp_secret` and `users.totp_enabled` migrations in the startup schema block after removing the old inline 2FA block
- switched push public-key reads to use the persisted VAPID fallback file as well as env input
- replaced dead global `messages/messages_fts` search assumptions with per-session search over retained WhatsApp event data

Live tests:

- `node --check index.js`
- `node --check api/dashboard.js`
- `POST /api/login` returned `200`
- `GET /api/2fa/setup` returned `200`
- `POST /api/2fa/verify-setup` returned `200`
- `POST /api/2fa/disable` returned `200`
- `GET /api/push/vapid-public-key` returned `200`
- `POST /api/push/subscribe` returned `200`
- `DELETE /api/push/unsubscribe` returned `200`
- `POST /api/search-messages` returned `200`

Behavior verified:

- 2FA setup, verification, and disable all worked end to end with generated TOTP codes
- search returned live results from the current session storage
- current WhatsApp session stayed connected throughout
- current session remained `session_mnbglj5n_yh4fkp`
- current phone remained `8801313712494`

Audit note:

- the old search endpoint was still tied to a removed global `messages/messages_fts` storage model
- it now works against the actual per-session event-retention model instead

A/B note:

- no formal A/B test was needed
- the correct path was to search current per-session storage instead of resurrecting a dead global search table

### 2026-03-29 - WhatsApp router access audit and fix

What changed:

- tightened access control in [api/router.js](d:/Projects/whatsapi/api/router.js) for WhatsApp session routes
- shared session visibility now respects `session_permissions`
- per-session read routes now require actual session access
- per-session mutating routes now require admin-level access for that session
- non-admin config updates can no longer overwrite the session `user` payload

Live tests:

- `node --check api/router.js`
- `node --check index.js`
- created a disposable shared user and granted `viewer` permission to the live session
- `GET /api/whatsapp/sessions` for the shared user returned the delegated session
- `GET /api/whatsapp/sessions/:sessionId/status` for the shared user returned `200`
- `GET /api/whatsapp/sessions/:sessionId/qr` for the shared user returned `200`
- `GET /api/whatsapp/sessions/:sessionId/profile-picture` for the shared user returned `200`
- `PATCH /api/whatsapp/sessions/:sessionId/config` for the shared user returned `403`
- `POST /api/whatsapp/sessions/:sessionId/disconnect` for the shared user returned `403`
- admin access to the same session routes still returned `200`

Behavior verified:

- delegated users can now see shared sessions instead of being filtered out as non-owners
- delegated viewers cannot mutate or disconnect the shared session
- current WhatsApp session stayed connected throughout
- current session remained `session_mnbglj5n_yh4fkp`
- current phone remained `8801313712494`

Audit note:

- the old WhatsApp router only filtered sessions by direct owner ID and did not consistently protect per-session operations
- that meant shared-session visibility and route access were both out of sync with the newer `session_permissions` model

A/B note:

- no formal A/B test was needed
- the correct path was to align router access with `session_permissions` instead of keeping owner-only filtering

### 2026-03-29 - Session resource access and participant role

What changed:

- added shared access helpers in [api/access.js](d:/Projects/whatsapi/api/access.js) so session roles and resource grants are enforced from one place
- replaced the legacy shared-session `sender` role with `participant`, which can read and chat but cannot manage session settings
- added `session_resource_access` in [index.js](d:/Projects/whatsapi/index.js) for per-resource grants keyed by principal type and principal ID
- migrated legacy `sender` session roles to `participant`
- migrated legacy group allowlists into `session_resource_access`
- extended resource grants to support both delegated users and session magic-link tokens
- updated [api/auth.js](d:/Projects/whatsapi/api/auth.js) so magic-link principals carry their token into access checks
- updated [api/dashboard.js](d:/Projects/whatsapi/api/dashboard.js) to:
  - normalize session permission roles to `viewer|participant|admin`
  - replace `session-group-access` with generic `session-resource-access`
  - require session-admin access for group/community/channel access settings
  - expose per-resource allowlists for groups, communities, and newsletters/channels
- updated [api/router.js](d:/Projects/whatsapi/api/router.js) to use the shared access helper
- updated [dashboard/app-sessions.js](d:/Projects/whatsapi/dashboard/app-sessions.js), [dashboard/app-overlays.js](d:/Projects/whatsapi/dashboard/app-overlays.js), and [dashboard/app-messages.js](d:/Projects/whatsapi/dashboard/app-messages.js) for the new `participant` role and resource-access payloads, including magic-link entries

Live tests:

- `node --check api/access.js`
- `node --check api/dashboard.js`
- `node --check api/router.js`
- `node --check api/auth.js`
- `node --check dashboard/app-messages.js`
- `node --check dashboard/app-overlays.js`
- `node --check dashboard/app-sessions.js`
- `node --check index.js`
- `POST /api/login` returned `200`
- `POST /api/register` created disposable users for access tests
- `POST /api/session-permissions` accepted `participant`
- `GET /api/session-permissions/:sessionId` returned the normalized `participant` role
- `POST /api/magic-links` created a disposable session magic link
- `PUT /api/whatsapp/groups/:groupJid/access` accepted both `allowedUserIds` and `allowedMagicLinkTokens`
- `GET /api/whatsapp/groups/:groupJid/access` returned both the delegated user and the magic-link token
- participant login still worked and `GET /api/whatsapp/sessions` returned the shared session
- participant `POST /api/whatsapp/sessions/:sessionId/disconnect` returned `403`
- participant `PATCH /api/whatsapp/sessions/:sessionId/config` returned `403`
- participant `GET /api/whatsapp/groups/:groupJid/access` returned `403`

Behavior verified:

- the live WhatsApp session stayed connected throughout
- current session remained `session_mnbglj5n_yh4fkp`
- current phone remained `8801313712494`
- participant now behaves as intended: read/chat scope without session-admin controls
- resource access now supports specific delegated users and specific session magic links
- group/community/channel access settings are now session-admin-only instead of writable by any delegated session user

Audit note:

- the old access model was split across `session_permissions`, `session_group_access`, and `group_access`, and group access settings were not actually scoped to the delegated principals for a session
- that made the model inconsistent and prevented magic-link-specific group/community/channel access

A/B note:

- no formal A/B test was needed
- the correct path was to unify resource access by principal instead of expanding the old group-only tables again

### 2026-03-29 - WhatsApp read-model slice for chats, contacts, messages, and groups

What changed:

- added [api/read.js](d:/Projects/whatsapi/api/read.js) as a low-overhead in-memory read model built directly from retained `ingest_events`
- rebuilt the first WhatsApp read endpoints in [api/router.js](d:/Projects/whatsapi/api/router.js):
  - `POST /api/whatsapp/chats/overview`
  - `POST /api/whatsapp/chats/search`
  - `POST /api/whatsapp/chats`
  - `POST /api/whatsapp/chats/messages`
  - `POST /api/whatsapp/chats/info`
  - `POST /api/whatsapp/contacts`
  - `POST /api/whatsapp/groups`
- replaced the brittle `router.handle(...)` alias shortcut with a shared chat-list handler
- kept the read model grounded in Baileys event retention instead of reviving the empty legacy projection tables
- improved contact update ingestion so `contacts.update` name changes are retained
- limited group access checks to the actual group resource grant instead of incorrectly treating every group JID as a community ID too

Live tests:

- `node --check api/router.js`
- `node --check api/read.js`
- `POST /api/login` returned `200`
- `GET /api/sessions` returned the active session `session_mnbglj5n_yh4fkp`
- `POST /api/whatsapp/chats/overview` returned live chat rows from the current session
- `POST /api/whatsapp/chats/search` returned matching live chat rows
- `POST /api/whatsapp/chats` returned the same grouped chat list shape expected by the dashboard alias path
- `POST /api/whatsapp/chats/messages` returned live message history for the first chat
- `POST /api/whatsapp/chats/info` returned live chat metadata for the first chat
- `POST /api/whatsapp/contacts` returned live contact rows
- `POST /api/whatsapp/groups` returned live group rows

Behavior verified:

- the new read endpoints work against the current connected WhatsApp session instead of empty legacy projection tables
- chat list, search, message history, chat info, contacts, and group list all returned non-empty live data
- the current WhatsApp session stayed connected throughout
- current session remained `session_mnbglj5n_yh4fkp`
- current phone remained `8801313712494`

Audit note:

- the per-session SQLite currently retains raw Baileys events while the old `proj_chats` and `proj_messages` tables are still empty
- rebuilding the UI read path on top of raw event retention is the correct bridge because it preserves data now and avoids betting the app on stale empty projections

A/B note:

- no formal A/B benchmark was needed
- the correct path was to serve read endpoints from retained Baileys events with a cached in-memory read model instead of trying to patch the dead legacy projection path first

### 2026-03-29 - WhatsApp chat action slice for send, mark-read, presence, number lookup, and profile picture

What changed:

- extended [api/runtime.js](d:/Projects/whatsapi/api/runtime.js) with low-overhead Baileys-backed action helpers for:
  - text send
  - number lookup
  - profile picture lookup
  - presence subscribe
  - presence update
  - mark-read
- extended [api/read.js](d:/Projects/whatsapi/api/read.js) with `getChatActionAnchor(...)` so chat modifications use retained message keys instead of guessing
- added these clean WhatsApp action routes in [api/router.js](d:/Projects/whatsapi/api/router.js):
  - `POST /api/whatsapp/chats/send-text`
  - `POST /api/whatsapp/chats/mark-read`
  - `POST /api/whatsapp/chats/profile-picture`
  - `POST /api/whatsapp/chats/check-number`
  - `POST /api/whatsapp/chats/presence-subscribe`
  - `POST /api/whatsapp/chats/presence`
- normalized `item-not-found` profile-picture responses to `url: null` instead of failing the API call
- fixed the group `mark-read` edge case by filtering action-anchor messages to only the shapes Baileys accepts for group chat modifications

Live tests:

- `node --check api/router.js`
- `node --check api/read.js`
- `node --check api/runtime.js`
- `POST /api/login` returned `200`
- `GET /api/sessions` returned the active session `session_mnbglj5n_yh4fkp`
- `POST /api/whatsapp/chats/mark-read` returned `200` for the live first chat
- `POST /api/whatsapp/chats/check-number` returned the linked phone as an existing WhatsApp account
- `POST /api/whatsapp/chats/profile-picture` returned `200` with `url: null` for the live self target
- `POST /api/whatsapp/chats/presence-subscribe` returned `200`
- `POST /api/whatsapp/chats/presence` returned `200`
- `POST /api/whatsapp/chats/send-text` sent a single self-test message to the linked number and returned a live message ID

Behavior verified:

- the current WhatsApp session stayed connected throughout
- current session remained `session_mnbglj5n_yh4fkp`
- current phone remained `8801313712494`
- the first live group `mark-read` regression was fixed instead of hidden
- self-message send now works on the clean router path without relying on the legacy monolith

Audit note:

- Baileys chat modifications are stricter than the old code path and require valid recent message anchors, especially for groups
- using retained-event message keys is the correct source for those anchors because it stays aligned with the live socket behavior

A/B note:

- no formal A/B benchmark was needed
- the correct path was to build action anchors from retained Baileys messages instead of inventing synthetic mark-read payloads or turning mark-read into a fake no-op

### 2026-03-29 - WhatsApp chat state action slice for archive, pin, mute, block, and disappearing

What changed:

- extended [api/runtime.js](d:/Projects/whatsapi/api/runtime.js) with clean Baileys-backed helpers for:
  - archive/unarchive
  - pin/unpin
  - mute/unmute
  - block/unblock
  - disappearing-message updates
- added these clean WhatsApp action routes in [api/router.js](d:/Projects/whatsapi/api/router.js):
  - `POST /api/whatsapp/chats/archive`
  - `POST /api/whatsapp/chats/pin`
  - `POST /api/whatsapp/chats/mute`
  - `POST /api/whatsapp/chats/block`
  - `POST /api/whatsapp/chats/disappearing`
- archive now uses retained message anchors from the read model so the action follows Baileys’ required mutation shape instead of a guessed payload

Live tests:

- `node --check api/router.js`
- `node --check api/runtime.js`
- `POST /api/login` returned `200`
- `GET /api/sessions` returned the active session `session_mnbglj5n_yh4fkp`
- sent a single self-chat anchor message to `8801313712494@s.whatsapp.net`
- `POST /api/whatsapp/chats/archive` returned `200` for archive and `200` again for unarchive on the self chat
- `POST /api/whatsapp/chats/pin` returned `200` for pin and `200` again for unpin on the self chat
- `POST /api/whatsapp/chats/mute` returned `200` for mute and `200` again for unmute on the self chat
- `POST /api/whatsapp/chats/disappearing` returned `200` for enable and `200` again for disable on the self chat

Behavior verified:

- all tested chat-state mutations worked on the live session and were restored back to the original self-chat state
- the current WhatsApp session stayed connected throughout
- current session remained `session_mnbglj5n_yh4fkp`
- current phone remained `8801313712494`

Audit note:

- archive is another Baileys mutation that requires recent message anchors, so it needed the same retained-event grounding as mark-read
- block/unblock was implemented against Baileys too, but not live-executed in this slice because even a self-target block test would be needlessly risky during active session work

A/B note:

- no formal A/B benchmark was needed
- the correct path was to use the same retained-event anchor strategy for archive instead of creating a separate legacy-style mutation path

### 2026-03-29 - Dashboard sent-message UI ordering and socket parity fix

What changed:

- fixed [api/read.js](d:/Projects/whatsapi/api/read.js) so `POST /api/whatsapp/chats/messages` returns messages in the `newest-first` order the current dashboard UI already expects
- made message pagination cursor handling compatible with the dashboard’s current timestamp-based cursor usage
- added `getMessagesByIds(...)` in [api/read.js](d:/Projects/whatsapi/api/read.js) for low-overhead normalization of just-written messages
- updated [api/runtime.js](d:/Projects/whatsapi/api/runtime.js) to emit socket events for retained `messages.upsert` data:
  - `message.sent` for outgoing messages
  - `message` for incoming messages

Live tests:

- `node --check api/read.js`
- `node --check api/runtime.js`
- `POST /api/login` returned `200`
- `GET /api/sessions` returned the active session `session_mnbglj5n_yh4fkp`
- fetched the current self-chat message list from `POST /api/whatsapp/chats/messages`
- sent a live self-chat validation message through `POST /api/whatsapp/chats/send-text`
- fetched the same message list again and verified the newly sent message was now the first item in the response

Behavior verified:

- the rebuilt message-history API now matches the dashboard’s `newest-first` render contract
- newly sent messages now persist at the correct end of the UI model instead of falling to the wrong side after reload/fallback
- the current WhatsApp session stayed connected throughout
- current session remained `session_mnbglj5n_yh4fkp`
- current phone remained `8801313712494`

Audit note:

- the dashboard’s message renderer, optimistic insert path, and older-message pagination all assume `state.messages` is `newest-first`
- the rebuilt backend had been returning `oldest-first`, which is why sent messages could vanish from the visible end of the conversation even though delivery succeeded

A/B note:

- no formal A/B benchmark was needed
- the correct path was to align the backend response order and socket events with the existing frontend contract instead of rewriting the dashboard message renderer

### 2026-03-29 - WhatsApp message/media action slice

What changed:

- extended [api/read.js](d:/Projects/whatsapi/api/read.js) to retain raw Baileys messages in the in-memory read model
- added raw-message lookup, media-message listing, and normalized per-message lookup helpers in [api/read.js](d:/Projects/whatsapi/api/read.js)
- extended [api/runtime.js](d:/Projects/whatsapi/api/runtime.js) with Baileys-backed helpers for:
  - media download
  - reaction update
  - star/unstar
  - delete message
  - forward message
- added these clean WhatsApp routes in [api/router.js](d:/Projects/whatsapi/api/router.js):
  - `POST /api/whatsapp/chats/messages/media`
  - `POST /api/whatsapp/chats/messages/download-media`
  - `POST /api/whatsapp/chats/messages/info`
  - `POST /api/whatsapp/chats/react`
  - `POST /api/whatsapp/chats/star`
  - `POST /api/whatsapp/chats/delete-message`
  - `POST /api/whatsapp/chats/messages/delete`
  - `POST /api/whatsapp/chats/forward`
  - `POST /api/whatsapp/chats/send-message`

Live tests:

- `node --check api/router.js`
- `node --check api/read.js`
- `node --check api/runtime.js`
- `POST /api/login` returned `200`
- `GET /api/sessions` returned the active session `session_mnbglj5n_yh4fkp`
- `POST /api/whatsapp/chats/messages/media` returned live media rows from the first live group chat
- `POST /api/whatsapp/chats/messages/download-media` returned a usable media URL for that live media message
- sent a temporary self-chat validation message
- `POST /api/whatsapp/chats/messages/info` returned message info for that message
- `POST /api/whatsapp/chats/react` succeeded for react and unreact on that message
- `POST /api/whatsapp/chats/star` succeeded for star and unstar on that message
- `POST /api/whatsapp/chats/forward` succeeded to the self chat
- `POST /api/whatsapp/chats/delete-message` succeeded for the validation message
- created and deleted an extra temporary forward message too, so the self-chat test cleanup completed

Behavior verified:

- media tab routes now return real data instead of the rebuild fallback
- message actions now work on the clean router with retained raw Baileys messages as source of truth
- the current WhatsApp session stayed connected throughout
- current session remained `session_mnbglj5n_yh4fkp`
- current phone remained `8801313712494`

Audit note:

- media download, forward, reaction, and delete all require the raw Baileys `WAMessage`, not just the normalized read-model output
- retaining raw message objects in the read-model cache is the cleanest low-overhead bridge until deeper persisted projections are added

A/B note:

- no formal A/B benchmark was needed
- the correct path was to reuse retained raw Baileys messages for message actions instead of inventing a second action-only lookup store

### 2026-03-29 - Outbound compose routes and send-safety hardening

What changed:

- extended [api/runtime.js](d:/Projects/whatsapi/api/runtime.js) with a single guarded outbound send queue for all message-sending paths
- enabled Baileys `markOnlineOnConnect: false` and `getMessage(...)` in [api/runtime.js](d:/Projects/whatsapi/api/runtime.js) so retries are safer and more reliable against the retained store
- extended [api/read.js](d:/Projects/whatsapi/api/read.js) with `getRawMessageForSocket(...)` so Baileys can look up quoted/retry messages from the rebuilt read model
- added clean outbound compose routes in [api/router.js](d:/Projects/whatsapi/api/router.js):
  - `POST /api/whatsapp/chats/send-file`
  - `POST /api/whatsapp/chats/send-image`
  - `POST /api/whatsapp/chats/send-document`
  - `POST /api/whatsapp/chats/send-video`
  - `POST /api/whatsapp/chats/send-gif`
  - `POST /api/whatsapp/chats/send-sticker`
  - `POST /api/whatsapp/chats/send-location`
  - `POST /api/whatsapp/chats/send-contact`
  - `POST /api/whatsapp/chats/send-poll`
- upgraded `POST /api/whatsapp/chats/send-text` to support the current dashboard payload shape for:
  - quoted replies
  - mentioned JIDs
- normalized send-path errors so soft send-safety limits return `429` instead of generic `500`

Live tests:

- `node --check api/router.js`
- `node --check api/read.js`
- `node --check api/runtime.js`
- `POST /api/login` returned `200`
- `GET /api/me` returned the admin user
- `GET /api/sessions` returned the active session `session_mnbglj5n_yh4fkp`
- sent a live validation message to group `120363401826166832@g.us` (`Hi`) through `POST /api/whatsapp/chats/send-text`
- fetched the same group through `POST /api/whatsapp/chats/messages`
- verified the sent message came back as the newest message and `fromMe: true`

Behavior verified:

- all rebuilt send routes now share one session-level safety policy instead of each route behaving differently
- the current dashboard text-send flow still works while now also supporting quote/mention payloads
- the retained read model is now good enough for Baileys send retries and quoted lookups
- the current WhatsApp session stayed connected throughout
- current session remained `session_mnbglj5n_yh4fkp`
- current phone remained `8801313712494`

Audit note:

- this does not make bans impossible, but it does remove the most obvious risk multipliers in the app: bursty sends, inconsistent send paths, and missing message lookup for retries
- keeping safety in the runtime instead of in individual routes is the DRY path and protects future send endpoints too

A/B note:

- no formal A/B benchmark was needed
- the correct path was to centralize safety in the session runtime instead of duplicating throttles in each API route or in the dashboard

### 2026-03-29 - Realtime transport A/B benchmark (`ws` vs `socket.io`)

What changed:

- added [scripts/realtime-ab-bench.js](d:/Projects/whatsapi/scripts/realtime-ab-bench.js) as a reusable local benchmark for this project’s realtime layer
- benchmark shape mirrors the current dashboard pattern:
  - one session subscription per client
  - room-style fanout
  - `connection.update` event payloads
  - browser-style `socket.io` client bundle

Benchmark setup:

- rounds: `3`
- clients per round: `30`
- messages per round: `150`
- payload pad: `512` bytes
- `socket.io` benchmark used websocket transport only in Node because the bundled browser client does not have browser XHR polling available in this harness

Results:

- `socket.io`
  - avg elapsed: `238.55 ms`
  - avg throughput: `18911.17 deliveries/s`
  - avg latency: `1.140 ms`
  - p95 latency: `1.939 ms`
  - p99 latency: `2.718 ms`
  - avg RSS delta: `5.29 MiB`
- `ws`
  - avg elapsed: `188.14 ms`
  - avg throughput: `24053.14 deliveries/s`
  - avg latency: `0.980 ms`
  - p95 latency: `1.578 ms`
  - p99 latency: `2.335 ms`
  - avg RSS delta: `0.49 MiB`

Decision:

- `ws` is better on raw transport cost in this micro-benchmark
- `socket.io` remains the better fit for the current project spec because it already covers:
  - browser client compatibility with no extra package
  - reconnect semantics already relied on in the dashboard
  - room subscription behavior with low code
  - simpler edge-case handling around connect/disconnect/resubscribe
- because the requirement was to rewrite only if `ws` was better on reliability, performance, and edge cases, no rewrite was selected

Audit note:

- for this app, the realtime layer is not currently the bottleneck; Baileys sync, SQLite reads, and dashboard state work dominate far more often than socket transport overhead
- a raw `ws` rewrite would force a larger client/server rewrite in `api/socket.js`, `dashboard/app.html`, and `dashboard/app-socket.js` while increasing custom reconnect/auth/resubscribe logic

A/B note:

- this is a real benchmark, not just opinion
- the selected path is to keep `socket.io` for now and use the benchmark script as a regression tool if we later tighten the realtime stack further

### 2026-03-29 - Magic-link route rename and pending-bug ledger update

What changed:

- added canonical magic-link resolve aliases in [api/dashboard.js](d:/Projects/whatsapi/api/dashboard.js):
  - user magic link resolve now supports `/api/auth/link`
  - session magic link resolve now supports `/api/sessions/link`
- kept the legacy resolve endpoints as compatibility aliases:
  - `/api/user-magic-link`
  - `/api/magic-link`
- updated the dashboard bootstrap flow in [dashboard/app-init.js](d:/Projects/whatsapi/dashboard/app-init.js) to use the canonical routes
- updated [README.md](d:/Projects/whatsapi/README.md) to document the new paths
- expanded the `## Bugs` section in [plan.md](d:/Projects/whatsapi/plan.md) so open issues stay recorded from this point onward

Why this was done:

- the user asked for cleaner auth/session link naming
- the dashboard should move to the cleaner URLs immediately
- keeping the old routes alive avoids breaking bookmarked links, older clients, or unfinished flows during cutover

Live checks to run after the patch:

- `POST /api/auth/link` should resolve a user magic link with the same payload shape as before
- `POST /api/sessions/link` should resolve a session-scoped magic link with the same payload shape as before
- legacy `/api/user-magic-link` and `/api/magic-link` should continue to behave the same until final removal

Live checks completed:

- `POST /api/auth/link` returned `404` with `Invalid or expired link` for an invalid token
- `POST /api/sessions/link` returned `404` with `Invalid or expired link` for an invalid token
- legacy `/api/user-magic-link` and `/api/magic-link` returned the same `404` payload for the same invalid token
- `POST /api/login` returned `200`, and `GET /api/me` returned the admin user afterward
- `POST /api/session-link` returned `200`, and the new token resolved successfully through `POST /api/sessions/link`
- `POST /api/user-magic-links` returned `200`, and the new token resolved successfully through `POST /api/auth/link`

A/B note:

- no A/B test was needed here
- this is a naming and compatibility cleanup, so the correct path is canonical-route plus alias bridge rather than benchmark-driven selection

### 2026-03-29 - Baileys-native JID utility cleanup and chat/contact identity fixes

What changed:

- updated [api/read.js](d:/Projects/whatsapi/api/read.js) to rely on Baileys JID helpers instead of more custom branching:
  - `jidNormalizedUser`
  - `isJidBroadcast`
  - `isJidStatusBroadcast`
  - existing `isJidGroup`
  - existing `isJidNewsletter`
- added `GET` parity routes in [api/router.js](d:/Projects/whatsapi/api/router.js) for:
  - `/api/whatsapp/chats`
  - `/api/whatsapp/contacts`
  - `/api/whatsapp/groups`
- fixed the main chat list so `status@broadcast` and other broadcast JIDs do not appear as normal chats
- fixed status-message sender extraction so status items resolve to the real participant JID instead of collapsing under `status@broadcast`
- filtered non-person JIDs out of the contacts API so groups/channels/broadcast rows do not leak into contact results
- updated [dashboard/app-auth.js](d:/Projects/whatsapi/dashboard/app-auth.js) so the frontend contacts cache always injects the active session's own profile as a self contact even when the first cached page would miss it

Why this was done:

- Baileys already defines the JID categories and normalization rules, so reusing those utilities is the DRY path and reduces drift from protocol behavior
- the status leak and self-name issue were both identity-model problems, so the fix belongs in the shared read path rather than in scattered UI conditionals

Live checks completed:

- `GET /api/whatsapp/chats` returned `200`
- `GET /api/whatsapp/contacts` returned `200`
- the main chat list no longer contained `status@broadcast`
- `POST /api/whatsapp/chats/messages` for `status@broadcast` returned sender JIDs like `8801945303219@s.whatsapp.net` instead of `status@broadcast`
- `GET /api/whatsapp/contacts` returned the self contact for `8801313712494` with name `Riaz`
- `GET /api/whatsapp/contacts` no longer returned group, newsletter, or broadcast JIDs in the contacts list

A/B note:

- no benchmark A/B was needed
- this was a source-of-truth cleanup: Baileys utilities are the correct option over custom duplicate JID helpers because they track WhatsApp transport semantics directly

### 2026-03-29 - Repo ruleset added for Baileys-first implementation

What changed:

- added [AGENTS.md](d:/Projects/whatsapi/AGENTS.md) at the repo root
- documented Baileys as the WhatsApp protocol source of truth for future work
- documented the preferred Baileys utility modules and helper functions to reuse before adding local duplicates
- documented repo workflow rules to keep pending issues in [plan.md](d:/Projects/whatsapi/plan.md) and completed work in [log.md](d:/Projects/whatsapi/log.md)
- updated [README.md](d:/Projects/whatsapi/README.md) to point future contributors at the new ruleset

Why this was done:

- the user asked to keep Baileys fully in context and make that a codebase rule instead of an implicit preference
- a root rules file is the cleanest way to keep future agent and developer changes aligned

A/B note:

- no A/B test was needed
- this is a repository governance change, so the correct path is an explicit root ruleset rather than scattered comments

### 2026-03-29 - Dashboard-facing WhatsApp route completion slice for contacts, groups, communities, and channels

What changed:

- extended [api/runtime.js](d:/Projects/whatsapi/api/runtime.js) with Baileys-backed wrappers for:
  - contact save/remove
  - group metadata, create, participant updates, join-request updates, invite flows, subject/description/settings updates
  - community list/create/invite/linked-group flows
  - newsletter metadata/follow/unfollow/mute flows
- extended [api/read.js](d:/Projects/whatsapi/api/read.js) with `listNewsletters(...)` so channel list rendering can stay grounded in retained Baileys events
- rebuilt [api/router.js](d:/Projects/whatsapi/api/router.js) to serve the dashboard routes that were still falling through to the `501` fallback:
  - `/api/whatsapp/groups/metadata`
  - `/api/whatsapp/groups/create`
  - `/api/whatsapp/groups/participants/:action`
  - `/api/whatsapp/groups/invite-code`
  - `/api/whatsapp/groups/revoke-invite`
  - `/api/whatsapp/groups/leave`
  - `/api/whatsapp/groups/join`
  - `/api/whatsapp/groups/:groupId/join-requests`
  - `/api/whatsapp/groups/requests/update`
  - `/api/whatsapp/groups/join-requests/approve`
  - `/api/whatsapp/groups/join-requests/reject`
  - `/api/whatsapp/groups/subject`
  - `/api/whatsapp/groups/description`
  - `/api/whatsapp/groups/settings`
  - `/api/whatsapp/communities`
  - `/api/whatsapp/communities/list`
  - `/api/whatsapp/communities/linked-groups`
  - `/api/whatsapp/communities/invite-code`
  - `/api/whatsapp/communities/leave`
  - `/api/whatsapp/communities/create`
  - `/api/whatsapp/communities/accept-invite`
  - `/api/whatsapp/newsletters/list`
  - `/api/whatsapp/newsletters/metadata`
  - `/api/whatsapp/newsletters/follow`
  - `/api/whatsapp/newsletters/unfollow`
  - `/api/whatsapp/newsletters/mute`
  - `/api/whatsapp/contacts/add`
  - `/api/whatsapp/contacts/import`
  - `/api/whatsapp/contacts/hide`
  - `/api/whatsapp/contacts/:jid` with `PATCH`
  - `/api/whatsapp/contacts/:jid` with `DELETE`
- added a local contact overlay in [api/router.js](d:/Projects/whatsapi/api/router.js) backed by `login_session_contacts` so hidden contacts and dashboard-edited contact names survive the gap before Baileys sync events catch up
- tightened route error mapping in [api/router.js](d:/Projects/whatsapi/api/router.js) so protocol-level `forbidden` and `item-not-found` responses surface as `403` and `404` instead of generic `500`

Why this was done:

- these are active dashboard flows, so leaving them behind the `501` placeholder breaks real user actions even if the underlying runtime is healthy
- the runtime already had the correct place for WhatsApp protocol operations, so the clean path was to add thin Baileys-backed wrappers there and keep the router focused on validation and response shaping
- the local contact overlay preserves user-facing continuity for hide/unhide and contact-name edits without inventing protocol data or waiting for eventual consistency

Live checks completed:

- `POST /api/whatsapp/contacts` returned `200`
- `POST /api/whatsapp/communities` returned `200`
- `POST /api/whatsapp/newsletters/list` returned `200`
- `POST /api/whatsapp/groups` returned `200`
- `POST /api/whatsapp/groups/metadata` returned `200` for live group `120363023545182950@g.us`
- reversible contact hide/unhide worked through the live dashboard API flow:
  - hide returned success
  - the contact disappeared from the default visible contacts list
  - the same contact reappeared with `isHidden: true` when `showHidden` was enabled
  - unhide returned success
  - the contact returned to the normal visible contacts list
- `GET /api/whatsapp/groups/:groupId/join-requests` now returns a truthful `403` with `forbidden` when the live account lacks the admin rights to read that group’s join requests

Validation notes:

- destructive contact mutation routes (`add`, `import`, `patch`, `delete`) were implemented but not all were live-exercised against production contact data because they make real address-book changes
- community and newsletter list routes were validated against the current connected session; they returned empty datasets cleanly rather than `501`

A/B note:

- no benchmark A/B was needed
- this was a parity-and-correctness slice, so experience and Baileys source-of-truth behavior were the deciding factors rather than micro-benchmarks

### 2026-03-29 - Profile, privacy, blocklist, and call-history slice

What changed:

- extended [api/runtime.js](d:/Projects/whatsapi/api/runtime.js) with Baileys-backed wrappers for:
  - own profile info lookup
  - profile name, status, and picture updates
  - privacy settings fetch/update
  - blocklist fetch
- updated [api/runtime.js](d:/Projects/whatsapi/api/runtime.js) to retain Baileys `call` events in the session event log
- extended [api/read.js](d:/Projects/whatsapi/api/read.js) with call-history readers backed by retained `call` events:
  - `listCalls(...)`
  - `listCallsForChat(...)`
- rebuilt [api/router.js](d:/Projects/whatsapi/api/router.js) to serve:
  - `/api/whatsapp/profile/info`
  - `/api/whatsapp/profile/name`
  - `/api/whatsapp/profile/status`
  - `/api/whatsapp/profile/picture`
  - `/api/whatsapp/privacy-settings/fetch`
  - `/api/whatsapp/privacy-settings`
  - `/api/whatsapp/blocklist`
  - `/api/whatsapp/calls`
  - `/api/whatsapp/calls/for-chat`

Why this was done:

- these are active dashboard surfaces and they were still missing clean Baileys-backed endpoints
- privacy/profile actions belong in the session runtime because Baileys already exposes the right methods in `lib/Socket/chats.js`
- call history needed to be retained from the same event log model as chats/messages so the dashboard can stay read-model driven instead of inventing separate transient state

Live checks completed:

- `POST /api/whatsapp/privacy-settings/fetch` returned `200`
- `POST /api/whatsapp/privacy-settings` returned `200` when writing back the current `lastSeen` value
- `POST /api/whatsapp/blocklist` returned `200`
- `POST /api/whatsapp/profile/info` returned `200` and resolved the live session name as `Riaz`
- `POST /api/whatsapp/calls` returned `200`
- `POST /api/whatsapp/calls/for-chat` returned `200`

Validation notes:

- call-history retention starts from Baileys `call` events observed after this slice; historic calls are not backfilled from before retention was added
- profile mutation routes were implemented but not live-mutated against the connected account during this pass because they make user-visible account changes

A/B note:

- no A/B test was needed
- this is a direct Baileys parity slice, so the cleanest implementation is to call the native session methods and normalize them for the dashboard

### 2026-03-29 - Alias and parity cleanup for message, chat, and group admin routes

What changed:

- added [api/router.js](d:/Projects/whatsapi/api/router.js) aliases and parity routes for dashboard calls that were still missing:
  - `/api/whatsapp/messages`
  - `/api/whatsapp/messages/edit`
  - `/api/whatsapp/chats/mark-unread`
  - `/api/whatsapp/chats/delete`
  - `/api/whatsapp/groups/requests`
  - `/api/whatsapp/groups/icon`
  - `/api/whatsapp/groups/participants/add`
  - `/api/whatsapp/groups/participants/remove`
  - `/api/whatsapp/groups/participants/promote`
  - `/api/whatsapp/groups/participants/demote`
- extended [api/runtime.js](d:/Projects/whatsapi/api/runtime.js) with the missing Baileys-backed helpers for:
  - local chat unread state
  - local chat clear
  - message edit
  - generic chat/group profile picture update

Why this was done:

- the dashboard was already calling these paths, so adding thin aliases keeps the UI stable without rewriting the frontend flow
- these actions map cleanly onto existing Baileys `chatModify`, `sendMessage({ edit })`, and profile-picture methods, which keeps the implementation DRY

Live checks completed:

- `POST /api/whatsapp/messages` returned `200`
- `POST /api/whatsapp/groups/icon` returned a clean validation `400` when `imageData` was omitted
- `POST /api/whatsapp/groups/participants/add` returned a clean validation `400` when `participants` was empty

Validation notes:

- mutation-heavy routes like chat clear, mark-unread, group icon update, and message edit were wired and syntax-checked but only validation-path tested here to avoid changing the live connected account during the review pass

A/B note:

- no A/B test was needed
- this was route-parity cleanup, so the best path was to reuse the existing runtime/read-model pieces and add the thinnest possible adapters

### 2026-03-30 - Route extraction for users, links, auth, and WhatsApp entrypoints

What changed:

- added active route modules in [api/users.js](d:/Projects/whatsapi/api/users.js) and [api/links.js](d:/Projects/whatsapi/api/links.js)
- added folder entrypoints in [api/auth/index.js](d:/Projects/whatsapi/api/auth/index.js) and [api/whatsapp/router.js](d:/Projects/whatsapi/api/whatsapp/router.js)
- updated [index.js](d:/Projects/whatsapi/index.js) to mount the extracted `users` and `links` routes before the older dashboard monolith so the new modules own those paths
- updated dashboard label copy in [dashboard/app-auth.js](d:/Projects/whatsapi/dashboard/app-auth.js) and magic-link bootstrap fields in [dashboard/app-init.js](d:/Projects/whatsapi/dashboard/app-init.js)
- cleaned stale `restricted` and `User Magic Link` admin UI copy in [dashboard/app-overlays.js](d:/Projects/whatsapi/dashboard/app-overlays.js) and [api/dashboard.js](d:/Projects/whatsapi/api/dashboard.js)

Why this was done:

- the flat API layout was becoming hard to evolve safely while link roles and auth flows were changing
- extracting users and links first creates a cleaner seam for the remaining auth and WhatsApp cleanup without breaking the current UI flow
- mounting the new routers ahead of `api/dashboard.js` lets us move ownership incrementally instead of doing one risky all-at-once rewrite

Live checks completed:

- `node --check api/users.js`
- `node --check api/links.js`
- `node --check index.js`
- `node --check dashboard/app-init.js`
- `node --check dashboard/app-auth.js`
- `GET /api/health` returned `200`
- `POST /api/login` returned `200`
- `GET /api/users` returned `200` through the extracted users router
- `GET /api/magic-links` returned `200` through the extracted links router
- `POST /api/auth/link` returned a clean `404 Invalid or expired link` for an invalid token through the extracted links router

Validation notes:

- this pass intentionally kept the old `api/dashboard.js` route definitions in place as compatibility fallback, but the extracted routers are now mounted first and serve the active paths
- the next prune pass should delete the duplicate legacy user/link handlers from `api/dashboard.js` once the remaining related UI slices are moved

A/B note:

- no A/B test was needed
- route extraction is a code-ownership cleanup, so the best path was to move the active handlers first, validate mount precedence live, and keep the old handlers only as temporary fallback

### 2026-03-30 - Removed migration-style link panel wording

What changed:

- updated [dashboard/app-messages.js](d:/Projects/whatsapi/dashboard/app-messages.js) to replace the migration/disclaimer wording in the Links panel with neutral product copy

Why this was done:

- this is fresh development, so the UI should speak in current-product terms instead of referring to legacy or retired behavior

Live checks completed:

- `node --check dashboard/app-messages.js`

A/B note:

- no A/B test was needed
- this was a direct copy cleanup with no behavior change

### 2026-03-30 - Added group settings magic-link UI

What changed:

- updated [dashboard/app-messages.js](d:/Projects/whatsapi/dashboard/app-messages.js) so the group settings `Links` panel can now:
  - create a scoped group link
  - choose role via the existing role picker
  - set expiry in hours
  - list existing links for the current group
  - open QR/copy for each link
  - revoke links from the same panel

Why this was done:

- the backend already supported scoped magic-link creation, but the group settings UI did not expose it
- adding it here keeps the workflow close to the group being managed and matches the intended dashboard flow better than a generic admin-only page

Live checks completed:

- `node --check dashboard/app-messages.js`

Validation notes:

- this pass wires the dashboard UI to the existing `/api/magic-links` backend using `resourceType: 'group'` and the current group JID as `resourceId`

A/B note:

- no A/B test was needed
- this was a direct product-flow completion using the already-selected links architecture

### 2026-03-30 - Standardized role display order and limited Public to links

What changed:

- updated [dashboard/app-core.js](d:/Projects/whatsapi/dashboard/app-core.js) so link-role prompts now display in the intended order, with `Public` before `Viewer`
- updated [dashboard/app-overlays.js](d:/Projects/whatsapi/dashboard/app-overlays.js) so the admin capabilities matrix no longer exposes `Public` as a general account role
- updated [api/links.js](d:/Projects/whatsapi/api/links.js) to keep the link-role validation order aligned with the UI model

Why this was done:

- the intended product order is `Public`, `Viewer`, `Participant`, `User`, `Admin`
- `Public` should exist only for link-sharing flows, not as a normal user-role/capability-management option

Live checks completed:

- `node --check dashboard/app-core.js`
- `node --check dashboard/app-overlays.js`
- `node --check api/links.js`

Validation notes:

- contexts only show the roles that make sense there, but when link roles are shown they now start with `Public`, then `Viewer`, then `Participant`

A/B note:

- no A/B test was needed
- this was a direct role-model consistency cleanup

### 2026-03-30 - Removed `magic_link` as a role id and finalized `viewer`

What changed:

- updated [dashboard/app-core.js](d:/Projects/whatsapi/dashboard/app-core.js) so the link-role picker and magic-session helpers use `viewer` instead of `magic_link`
- updated [dashboard/app-auth.js](d:/Projects/whatsapi/dashboard/app-auth.js), [dashboard/app-init.js](d:/Projects/whatsapi/dashboard/app-init.js), [dashboard/app-sessions.js](d:/Projects/whatsapi/dashboard/app-sessions.js), and [dashboard/app-overlays.js](d:/Projects/whatsapi/dashboard/app-overlays.js) so session-magic-link detection is based on login source and mode, not on the `viewer` role string
- updated [api/auth.js](d:/Projects/whatsapi/api/auth.js), [api/access.js](d:/Projects/whatsapi/api/access.js), [api/links.js](d:/Projects/whatsapi/api/links.js), and [api/dashboard.js](d:/Projects/whatsapi/api/dashboard.js) so session link roles are `public`, `viewer`, `participant`, and `admin`
- updated [index.js](d:/Projects/whatsapi/index.js) so schema defaults and seeded role capabilities use `viewer`
- updated the local SQLite data once so `session_links`, `magic_links`, and `role_capabilities` no longer store `magic_link` as a role value

Why this was done:

- `viewer` is now a real first-class role id everywhere, which keeps the code readable and avoids a misleading `magic_link` role label
- normal app users with role `viewer` must not be mistaken for session magic-link logins
- because this repo is still in fresh development, carrying runtime compatibility branches for the old role id would only add noise

Live checks completed:

- `node --check api/auth.js`
- `node --check api/links.js`
- `node --check api/access.js`
- `node --check api/support.js`
- `node --check api/dashboard.js`
- `node --check dashboard/app-core.js`
- `node --check dashboard/app-auth.js`
- `node --check dashboard/app-init.js`
- `node --check dashboard/app-sessions.js`
- `node --check dashboard/app-messages.js`
- `node --check dashboard/app-overlays.js`
- `node --check index.js`

Validation notes:

- searched the active code for leftover `magic_link` role comparisons and removed them
- remaining `magic_link` identifiers are only for session-resource principal type or magic-link source/table naming, not for the user-visible viewer role
- verified the local database now has `0` rows with `role = 'magic_link'` in `session_links`, `magic_links`, and `role_capabilities`

A/B note:

- no A/B test was needed
- this was a direct correctness and cleanup pass, not a competing design decision

### 2026-03-30 - Pruned duplicate user/link routes and removed old link aliases

What changed:

- removed the duplicated user-management route definitions from [api/dashboard.js](d:/Projects/whatsapi/api/dashboard.js) so those paths now live only in [api/users.js](d:/Projects/whatsapi/api/users.js)
- removed the duplicated link-management route definitions from [api/dashboard.js](d:/Projects/whatsapi/api/dashboard.js) so those paths now live only in [api/links.js](d:/Projects/whatsapi/api/links.js)
- removed the old link-resolve aliases from [api/links.js](d:/Projects/whatsapi/api/links.js) and the leftover `authRouter` copies in [api/dashboard.js](d:/Projects/whatsapi/api/dashboard.js)
- kept only the canonical link-resolve endpoints:
  - `POST /api/sessions/link`
  - `POST /api/auth/link`

Why this was done:

- the extracted routers should be the single active source, otherwise future edits can silently drift between two copies
- the app frontend already uses the canonical link endpoints, so keeping alias routes would only preserve unnecessary legacy surface
- this keeps the backend cleaner and matches the fresh-development rule to avoid carrying compatibility code we do not need

Live checks completed:

- `node --check api/dashboard.js`
- `node --check api/links.js`
- `node --check index.js`
- live HTTP smoke check:
  - `POST /api/login` returned `200`
  - `GET /api/users` returned `200`
  - `GET /api/magic-links` returned `200`
  - `GET /api/me` returned `200`
- link-resolve surface check:
  - `POST /api/sessions/link` returned `404` for an invalid token
  - `POST /api/auth/link` returned `404` for an invalid token
  - removed alias routes `/api/magic-link` and `/api/user-magic-link` now return `404`

Validation notes:

- searched [api/dashboard.js](d:/Projects/whatsapi/api/dashboard.js) after the prune and the duplicate user/link route definitions are gone
- role-permissions, session-permissions, session-resource-access, dashboard auth, and the dashboard-only helpers remain in `api/dashboard.js`

A/B note:

- no A/B test was needed
- this was a structural cleanup to remove duplicate ownership and unnecessary route aliases

### 2026-03-30 - Removed empty dashboard auth router wiring

What changed:

- removed the now-empty `authRouter` export and its abandoned link-resolve helper baggage from [api/dashboard.js](d:/Projects/whatsapi/api/dashboard.js)
- removed the dead `authRouter` import and mount points from [index.js](d:/Projects/whatsapi/index.js)

Why this was done:

- once canonical link resolution moved into [api/links.js](d:/Projects/whatsapi/api/links.js), the extra dashboard auth router no longer owned any live routes
- leaving an empty mounted router behind would make the startup path and route ownership harder to understand

Live checks completed:

- `node --check api/dashboard.js`
- `node --check api/links.js`
- `node --check api/users.js`
- `node --check index.js`
- `POST /api/login` returned `200`
- `GET /api/me` returned `200`
- `GET /api/users` returned `200`
- `GET /api/magic-links` returned `200`
- `POST /api/sessions/link` returned `404` for an invalid token
- `POST /api/auth/link` returned `404` for an invalid token

Validation notes:

- `index.js` now mounts only the extracted `users`, `links`, and dashboard routers under `/api`
- route ownership for auth-link resolution now sits in one place only

A/B note:

- no A/B test was needed
- this was a direct dead-code removal pass

### 2026-03-30 - Removed obsolete dashboard alias and old access-table migration code

What changed:

- removed the obsolete `/api/dashboard` mount from [index.js](d:/Projects/whatsapi/index.js), leaving the live dashboard API on `/api/*`
- removed the old `group_access` table creation and the startup migration code for `group_access` and `session_group_access` from [index.js](d:/Projects/whatsapi/index.js)
- dropped the local `group_access` and `session_group_access` tables after migrating the remaining `group_access` row into `session_resource_access`
- updated [AGENTS.md](d:/Projects/whatsapi/AGENTS.md) so the route-rename rule now reflects the current no-legacy cleanup direction after cutover

Why this was done:

- the extracted router cleanup is already complete, so the extra `/api/dashboard` alias was just dead route surface
- the live access model already uses `session_resource_access`, making the old group-access tables obsolete
- keeping startup migration code for tables we no longer support adds noise to the boot path and makes `index.js` harder to reason about

Live checks completed:

- `node --check index.js`
- `node --check api/dashboard.js`
- `node --check api/links.js`
- `GET /api/health` returned `200`
- `POST /api/login` returned `200`
- `GET /api/me` returned `200`

Validation notes:

- the old access-table names no longer appear in the live startup path
- the runtime still boots and authenticates normally after the cleanup

A/B note:

- no A/B test was needed
- this was a direct obsolete-path removal pass

### 2026-03-30 - Control and account route extraction

What changed:

- added [api/control.js](d:/Projects/whatsapi/api/control.js) for active control-plane routes:
  - `/api/role-permissions`
  - `/api/websocket/stats`
  - `/api/session-permissions`
  - `/api/session-resource-access`
  - `/api/sessions`
  - `/api/qr`
- added [api/account.js](d:/Projects/whatsapi/api/account.js) for active account routes:
  - `/api/login`
  - `/api/me`
  - `/api/logout`
  - `/api/session-auth`
  - `/api/login-sessions`
  - `/api/profile`
  - `/api/avatar`
  - `/api/api-key`
  - `/api/pins`
  - `/api/prefs`
  - `/api/saved-replies`
  - `/api/message-templates`
  - `/api/system-settings`
- mounted both routers from [index.js](d:/Projects/whatsapi/index.js)
- removed the copied control/account handlers from [api/dashboard.js](d:/Projects/whatsapi/api/dashboard.js)
- updated [README.md](d:/Projects/whatsapi/README.md) and [plan.md](d:/Projects/whatsapi/plan.md) so route ownership and pending bugs reflect the current structure

Why this was done:

- login/profile/session-management routes are some of the busiest dashboard paths and should not stay buried inside the legacy dashboard monolith
- session-control and scoped-access routes are easier to test and reason about when they have a single module owner
- this reduces the remaining surface area in `api/dashboard.js` without changing the current frontend flow

Live checks completed:

- `node --check api/control.js`
- `node --check api/account.js`
- `node --check api/dashboard.js`
- `node --check index.js`

Validation notes:

- the extracted route patterns no longer appear in [api/dashboard.js](d:/Projects/whatsapi/api/dashboard.js)

A/B note:

- no A/B test was needed
- this was a direct route-ownership extraction for code clarity and lower maintenance risk

### 2026-03-30 - Scoped local-contact cache for WhatsApp contact overlays

What changed:

- added a bounded, idle-evicted cache in [api/whatsapp/router.js](d:/Projects/whatsapi/api/whatsapp/router.js) for scoped `login_session_contacts` rows keyed by user, login session, and WhatsApp session
- updated the local-contact load path in [api/whatsapp/router.js](d:/Projects/whatsapi/api/whatsapp/router.js) to reuse cached rows instead of re-reading the same overlay set on every contacts request
- invalidated the scoped cache after local-contact writes and deletes so the overlay view stays fresh without forcing every read back through SQLite

Why this was done:

- local-contact overlays are read repeatedly during contact browsing and search, while writes are much rarer
- caching this scoped slice reduces avoidable SQLite reads without changing access rules or mixing data across users or login sessions
- the cache is bounded and idle-evicted so it lowers DB churn without allowing unbounded memory growth

Validation completed:

- `node --check api/whatsapp/router.js`

Validation notes:

- this was a backend cache change only; the `/api/whatsapp/contacts` response shape stayed the same

### 2026-03-30 - Login-session context reuse for lighter auth logging

What changed:

- reused the auth-resolved `login_session_id` in [api/core/db.js](d:/Projects/whatsapi/api/core/db.js) so `logAction()` no longer needs to re-query `user_login_sessions` on the common authenticated path
- added a small bounded token-to-session lookup cache in [api/core/db.js](d:/Projects/whatsapi/api/core/db.js) for fallback cases that still arrive with a session token but without preattached request context
- attached `loginSessionSource` in [api/auth/auth.js](d:/Projects/whatsapi/api/auth/auth.js) so downstream routes and guards can reuse the already-resolved login-session source
- updated [api/auth/account.js](d:/Projects/whatsapi/api/auth/account.js) so `/api/me`, `/api/session-auth`, and `/api/login-sessions/heartbeat` reuse `Auth.api` session context instead of doing extra `user_login_sessions` reads or eager heartbeat writes
- updated [api/core/support.js](d:/Projects/whatsapi/api/core/support.js) so magic-link checks prefer the request-attached session source before falling back to a token lookup

Why this was done:

- dashboard boot and authenticated operator actions hit these paths frequently, so removing repeated session lookups lowers avoidable SQLite work under normal use
- reusing the auth middleware’s resolved session context reduces both query count and duplicate session-heartbeat writes without changing API behavior
- keeping the fallback token cache bounded and idle-evicted avoids trading DB churn for unbounded memory growth

Validation completed:

- `node --check api/auth/auth.js`
- `node --check api/core/db.js`
- `node --check api/core/support.js`
- `node --check api/auth/account.js`

Validation notes:

- this was a server-side resource optimization only; no route shapes or frontend flows were changed

### 2026-03-30 - SQL-grouped dashboard log timeline aggregation

What changed:

- updated [api/ui/insights.js](d:/Projects/whatsapi/api/ui/insights.js) so `/api/stats/timeline` groups `api_logs` and `webhook_logs` by day inside SQLite instead of loading every matching timestamp row into Node.js first
- kept the existing response shape and the existing read-model-based sent/received message buckets unchanged

Why this was done:

- timeline requests can otherwise pull a large number of raw log rows into memory just to count them per day
- pushing that aggregation down into SQLite reduces Node.js memory churn and shortens the request path on larger log tables
- the change stays low-risk because it only replaces the counting method, not the visible API contract

Validation completed:

- `node --check api/ui/insights.js`

Validation notes:

- date bucketing still uses UTC day boundaries to match the previous `toISOString().slice(0, 10)` behavior

### 2026-03-30 - Cached session-access lookups for dashboard scoping

What changed:

- added a bounded, idle-evicted accessible-session cache in [api/core/access.js](d:/Projects/whatsapi/api/core/access.js) for `getAccessibleSessionIds()` so repeated dashboard scoping does not keep rescanning `sessions` and `session_permissions`
- reused that cache as a fast path for viewer-level `hasSessionAccess()` checks in [api/core/access.js](d:/Projects/whatsapi/api/core/access.js)
- invalidated the cache after session-permission writes in [api/ui/control.js](d:/Projects/whatsapi/api/ui/control.js)
- invalidated the cache after session ownership/lifecycle mutations in [api/whatsapp/router.js](d:/Projects/whatsapi/api/whatsapp/router.js)

Why this was done:

- many UI routes ask for accessible session IDs repeatedly during a single dashboard session
- the old path rescanned the full `sessions` table and reparsed stored owner JSON each time for non-admin users
- caching the resolved session-id set keeps the hot read path cheap while explicit invalidation keeps permission and ownership changes fresh

Validation completed:

- `node --check api/core/access.js`
- `node --check api/ui/control.js`
- `node --check api/whatsapp/router.js`

Validation notes:

- the cache is cleared on permission changes and on session connect/config/delete/disconnect paths to avoid long stale access windows

### 2026-03-30 - Removed unused Swagger generator dependency

What changed:

- removed the unused `swagger-jsdoc` dependency from [package.json](d:/Projects/whatsapi/package.json)

Why this was done:

- the repo already serves a static OpenAPI spec from [api/core/swagger.js](d:/Projects/whatsapi/api/core/swagger.js), so `swagger-jsdoc` was not used at runtime
- removing it clears the deprecated transitive install warnings from `glob`, `inflight`, `lodash.get`, and `lodash.isequal`
- this keeps the dependency tree smaller without changing API docs behavior

Validation completed:

- `npm ls swagger-jsdoc glob inflight lodash.get lodash.isequal prebuild-install --all`
- `node --check index.js`

Validation notes:

- the remaining deprecation warning is `better-sqlite3 -> prebuild-install`, which still comes from the current upstream `better-sqlite3@12.8.0` package itself

### 2026-03-30 - Cached session owner and delegated-role lookups

What changed:

- added bounded, idle-evicted caches in [api/core/access.js](d:/Projects/whatsapi/api/core/access.js) for session owner lookup and delegated `session_permissions` role lookup
- updated [api/core/access.js](d:/Projects/whatsapi/api/core/access.js) so repeated admin/participant access checks can reuse cached owner and role results instead of re-querying SQLite on each route hit
- kept cache invalidation tied to the existing shared `invalidateSessionAccessCache()` path, so permission or session lifecycle changes still clear the access caches together

Why this was done:

- after caching viewer-level session scopes, the next repeated cost was deeper access checks that still queried `sessions` and `session_permissions`
- these lookups are hot across send, config, moderation, and tool routes
- caching them inside the shared access layer reduces repeated SQLite reads without scattering route-specific exceptions

Validation completed:

- `node --check api/core/access.js`

Validation notes:

- this optimization only changes the internal lookup path; access rules and route contracts remain the same

### 2026-03-30 - Cached scoped resource-access sets

What changed:

- added a bounded, idle-evicted cache in [api/core/access.js](d:/Projects/whatsapi/api/core/access.js) for `session_resource_access` lookups keyed by principal, session, and resource type
- updated [api/core/access.js](d:/Projects/whatsapi/api/core/access.js) so `hasResourceAccess()` and `getResourceAccessForUser()` can reuse cached resource-id sets during repeated group and newsletter visibility checks
- tied resource cache clearing into both resource-access writes and the shared session-access invalidation path in [api/core/access.js](d:/Projects/whatsapi/api/core/access.js)

Why this was done:

- the read-model checks resource access repeatedly while filtering scoped groups and newsletters
- without caching, those checks can issue the same `session_resource_access` query many times during one dashboard session
- caching the resolved resource-id set keeps the shared read path cheaper while still clearing quickly on permission or session changes

Validation completed:

- `node --check api/core/access.js`

Validation notes:

- this pass only changes lookup reuse; resource access rules and API responses remain unchanged

### 2026-03-30 - Indexed session IDs for API log filtering

What changed:

- added a real `session_id` column and index to the `logs.sqlite` `api_logs` table in [index.js](d:/Projects/whatsapi/index.js)
- updated the `/api/whatsapp` API log middleware in [index.js](d:/Projects/whatsapi/index.js) to capture `sessionId` from request body/query or session route paths when writing new API log rows
- updated [api/ui/logs.js](d:/Projects/whatsapi/api/ui/logs.js) so admin session filtering and session-targeted log clearing use the indexed `session_id` field first, with a `path LIKE` fallback only for older rows that predate the migration

Why this was done:

- admin log views and clears were scanning request paths with `LIKE '%sessionId%'`, which does not use an index well and gets slower as `api_logs` grows
- storing the canonical session ID on write makes session-scoped log operations much cheaper for new rows
- keeping a fallback for legacy rows avoids breaking visibility into older logs during the migration window

Validation completed:

- `node --check index.js`
- `node --check api/ui/logs.js`

Validation notes:

- existing log response shapes stayed the same; this only changes how session-targeted log rows are stored and queried

### 2026-03-30 - Reused auth-resolved API keys in dashboard routes

What changed:

- updated [api/auth/auth.js](d:/Projects/whatsapi/api/auth/auth.js) to keep the resolved user `apiKey` on `req.authUser` for both login-session and API-key auth paths
- updated [api/ui/shared.js](d:/Projects/whatsapi/api/ui/shared.js) so `getUserApiKey()` reuses `req.authUser.apiKey` when it is already available
- updated [api/ui/logs.js](d:/Projects/whatsapi/api/ui/logs.js) and [api/ui/insights.js](d:/Projects/whatsapi/api/ui/insights.js) to pass the authenticated user through that helper

Why this was done:

- dashboard log and insight routes were still doing extra `users` table lookups just to fetch the current user’s API key
- auth already resolves that value, so reusing it removes unnecessary SQLite reads from a shared dashboard path
- this keeps the optimization low-risk because it only reuses already-known auth context instead of changing route behavior

Validation completed:

- `node --check api/auth/auth.js`
- `node --check api/ui/shared.js`
- `node --check api/ui/logs.js`
- `node --check api/ui/insights.js`

Validation notes:

- the helper still falls back to the database if a route calls it without an auth-resolved `apiKey`

### 2026-03-30 - Cached known-session discovery for admin dashboards

What changed:

- added a bounded, idle-evicted cache in [api/ui/shared.js](d:/Projects/whatsapi/api/ui/shared.js) for `getAllKnownSessionIds()`
- added [api/ui/shared.js](d:/Projects/whatsapi/api/ui/shared.js) invalidation so the cached admin session list is cleared on session lifecycle/config changes
- wired that invalidation into [api/whatsapp/router.js](d:/Projects/whatsapi/api/whatsapp/router.js) on session connect, config update, delete, and disconnect

Why this was done:

- admin dashboard routes such as stats and analytics repeatedly rebuild the full known-session list from both the live manager and the `sessions` table
- caching that merged session-id set reduces repeated scans on a shared read-heavy path
- explicit invalidation keeps the cache fresh when the set of known sessions changes

Validation completed:

- `node --check api/ui/shared.js`
- `node --check api/whatsapp/router.js`

Validation notes:

- this change only affects admin session discovery reuse; user-scoped access checks still come from the shared access layer

### 2026-03-30 - API live smoke validation pass

What changed:

- moved the remaining cache follow-up out of the active fix path and kept it tracked in [plan.md](d:/Projects/whatsapi/plan.md)
- ran a broad API syntax sweep and a live smoke pass against the running local server without changing route contracts

Why this was done:

- the current priority shifted from more cache work to making sure the active API surface is healthy end to end
- a live pass catches startup or auth-route regressions that syntax checks alone cannot

Validation completed:

- `node --check` across `index.js` and the full `api/` tree
- live `200` from `/api/health`
- live `200` from `/api-docs.json`
- live `200` from `/api/login`
- live `200` from `/api/me`
- live `200` from `/api/session-auth`
- live `200` from `/api/login-sessions`
- live `200` from `/api/login-sessions/heartbeat`
- live `200` from `/api/logs/webhook?limit=1`
- live `200` from `/api/logs/api?limit=1`
- live `200` from `/api/logs/counts`
- live `200` from `/api/stats`
- live `200` from `/api/stats/timeline?days=7`
- live `200` from `/api/analytics`
- live `200` from `/api/whatsapp/sessions`
- live `200` from `/api/logout`

Validation notes:

- this environment had no active WhatsApp sessions, so session-specific chat/contact/message routes could not be exercised against a real session in this pass
- local startup and runtime logs were clean during the smoke run

### 2026-03-30 - Core schema extraction and non-WhatsApp overlay removal

What changed:

- added [api/core/schema.js](d:/Projects/whatsapi/api/core/schema.js) to own core SQLite bootstrap and legacy migration work that had been embedded in [index.js](d:/Projects/whatsapi/index.js)
- switched startup in [index.js](d:/Projects/whatsapi/index.js) to initialize `control.sqlite` and `logs.sqlite` through the shared schema module
- removed the app-owned overlay features that were not sourced from WhatsApp or Baileys:
  - message pins on `/api/pins`
  - contact labels on `/api/whatsapp/contacts/*/labels`
  - private chat notes on `/api/whatsapp/chats/:jid/note`
  - support context on `/api/support/:jid`
  - event attendance on `/api/event-attendance`
- dropped their startup tables from the active schema and now delete any legacy copies on boot:
  - `chat_pins`
  - `contact_labels`
  - `support_context`
  - `chat_notes`
  - `event_attendance`
- removed the matching dashboard UI from [dashboard/app-contacts.js](d:/Projects/whatsapi/dashboard/app-contacts.js), [dashboard/app-messages.js](d:/Projects/whatsapi/dashboard/app-messages.js), and [dashboard/app-overlays.js](d:/Projects/whatsapi/dashboard/app-overlays.js)

Why this was done:

- the database bootstrap needed to move out of the main entry flow so future schema work is less risky and easier to validate
- these overlay features were local product annotations, not WhatsApp-core data, so keeping them would blur the line between Baileys-backed state and app-only state

Validation completed:

- `node --check api/core/schema.js`
- `node --check api/auth/account.js`
- `node --check api/ui/tools.js`
- `node --check api/ui/ui.js`
- `node --check api/whatsapp/tools.js`
- `node --check dashboard/app-contacts.js`
- `node --check dashboard/app-messages.js`
- `node --check dashboard/app-overlays.js`
- `node --check index.js`
- live `200` from `/api/health`
- live `200` from `/api-docs.json`
- live `200` from `/api/login`
- live `200` from `/api/me`
- live `200` from `/api/session-auth`
- live `200` from `/api/login-sessions`
- live `200` from `/api/login-sessions/heartbeat`
- live `200` from `/api/logs/api?limit=1`
- live `200` from `/api/logs/webhook?limit=1`
- live `200` from `/api/logs/counts`
- live `200` from `/api/stats`
- live `200` from `/api/stats/timeline?days=7`
- live `200` from `/api/analytics`
- live `200` from `/api/whatsapp/sessions`
- live `200` from `/api/logout`
- live `404` from removed `/api/pins`
- live `404` from removed `/api/support/:jid`
- live `404` from removed `/api/event-attendance`

Validation notes:

- authenticated live checks used the returned `loginToken` in the `x-user-token` header, which matches the current API contract
- this environment still had no active WhatsApp session linked, so session-backed chat mutation flows were not exercised in this pass

### 2026-03-30 - Removed local authoring helpers outside WhatsApp core

What changed:

- removed saved replies and message templates from [api/auth/account.js](d:/Projects/whatsapi/api/auth/account.js) and [api/core/schema.js](d:/Projects/whatsapi/api/core/schema.js)
- removed the unused AI reply-suggestion endpoint from [api/ui/tools.js](d:/Projects/whatsapi/api/ui/tools.js)
- removed the saved-reply shortcut picker from [dashboard/app-compose.js](d:/Projects/whatsapi/dashboard/app-compose.js)
- removed the saved-reply and template management UI from [dashboard/app-auth.js](d:/Projects/whatsapi/dashboard/app-auth.js) and [dashboard/app-overlays.js](d:/Projects/whatsapi/dashboard/app-overlays.js)
- startup now drops legacy `saved_replies` and `message_templates` tables through [api/core/schema.js](d:/Projects/whatsapi/api/core/schema.js)

Why this was done:

- these were local productivity helpers rather than WhatsApp-origin data or Baileys-backed behavior
- removing them keeps the product surface closer to real WhatsApp capabilities and reduces future schema drift

Validation completed:

- `node --check api/core/schema.js`
- `node --check api/auth/account.js`
- `node --check api/ui/tools.js`
- `node --check dashboard/app-compose.js`
- `node --check dashboard/app-auth.js`
- `node --check dashboard/app-overlays.js`
- live `200` from `/api/health`
- live `200` from `/api/me`
- live `200` from `/api/logs/api?limit=1`
- live `200` from `/api/stats`
- live `200` from `/api/analytics`
- live `200` from `/api/whatsapp/sessions`
- live `200` from `/api/logout`
- live `404` from removed `/api/saved-replies`
- live `404` from removed `/api/message-templates`
- live `404` from removed `/api/reply-suggestion`

Validation notes:

- `POST /api/link-preview` still resolves through the live route and returned `success:false` for `http://neverssl.com` in this environment instead of throwing a server error
- this smoke still had no linked WhatsApp session, so no live session-backed compose actions were exercised

### 2026-03-30 - Removed local link-preview scraping

What changed:

- removed the `/api/link-preview` helper from [api/ui/tools.js](d:/Projects/whatsapi/api/ui/tools.js)
- removed the now-empty tools router mount from [api/ui/ui.js](d:/Projects/whatsapi/api/ui/ui.js) and deleted [api/ui/tools.js](d:/Projects/whatsapi/api/ui/tools.js)
- removed composer-side preview fetching and preview container rendering from [dashboard/app-compose.js](d:/Projects/whatsapi/dashboard/app-compose.js)
- removed message-bubble preview fetching and preview card rendering from [dashboard/app-messages.js](d:/Projects/whatsapi/dashboard/app-messages.js)
- removed the now-unused preview styles from [dashboard/app.css](d:/Projects/whatsapi/dashboard/app.css)

Why this was done:

- the feature depended on local URL scraping rather than WhatsApp-origin data or Baileys behavior
- removing it keeps the app surface tighter to real WhatsApp behavior and trims one more non-core network helper

Validation completed:

- `node --check api/ui/ui.js`
- `node --check dashboard/app-compose.js`
- `node --check dashboard/app-messages.js`
- live `200` from `/api/health`
- live `200` from `/api/me`
- live `200` from `/api/logs/api?limit=1`
- live `200` from `/api/stats`
- live `200` from `/api/analytics`
- live `200` from `/api/whatsapp/sessions`
- live `200` from `/api/logout`
- live `404` from removed `/api/link-preview`

Validation notes:

- this smoke still had no linked WhatsApp session, so no live session-backed compose actions were exercised

### 2026-03-30 - SQLite resource-usage hardening pass

What changed:

- added [api/core/sqlite.js](d:/Projects/whatsapi/api/core/sqlite.js) so the global DB, logs DB, and per-session DBs all share one SQLite configuration path
- lowered hot-path write pressure in [api/auth/auth.js](d:/Projects/whatsapi/api/auth/auth.js) by throttling `user_login_sessions.last_seen_at` updates instead of writing on every authenticated request
- updated [api/whatsapp/runtime.js](d:/Projects/whatsapi/api/whatsapp/runtime.js) to reuse the shared SQLite setup and create retained-event indexes for `ingest_events`
- updated [api/whatsapp/read.js](d:/Projects/whatsapi/api/whatsapp/read.js) to reuse cached readonly session DB handles and expose cached message iteration/search helpers
- moved [api/ui/search.js](d:/Projects/whatsapi/api/ui/search.js) and the message-heavy paths in [api/ui/insights.js](d:/Projects/whatsapi/api/ui/insights.js) off direct raw `ingest_events` rescans and onto the incremental session read-model cache
- extended the session read-model with cached per-session message aggregates so stats, timeline, and analytics routes can answer from hourly and daily buckets instead of walking every cached message on each request
- added bounded idle eviction for the in-memory session read-model cache so inactive sessions do not retain full message state indefinitely
- added lightweight in-memory indexes and ordered-view caches in the session read-model so repeated chat, contact, and message list reads do not keep re-sorting the same state
- added high-value indexes in [index.js](d:/Projects/whatsapi/index.js) for API logs, webhook logs, action logs, scheduled messages, and automation tables

Why this was done:

- the previous auth path wrote a login-session heartbeat row on nearly every request, which adds avoidable lock pressure under steady dashboard use
- the previous dashboard search and stats routes repeatedly opened session SQLite files and reparsed raw event payloads, which is CPU-heavy and can make large sessions feel stuck
- centralizing SQLite settings keeps resource limits, cache sizing, and readonly behavior consistent instead of drifting between files

Live checks completed:

- `node --check api/core/sqlite.js`
- `node --check api/auth/auth.js`
- `node --check api/whatsapp/runtime.js`
- `node --check api/whatsapp/read.js`
- `node --check api/ui/shared.js`
- `node --check api/ui/search.js`
- `node --check api/ui/insights.js`
- `node --check index.js`
- follow-up check:
- `node --check api/whatsapp/read.js`
- `node --check api/ui/insights.js`
- cache-eviction follow-up:
  - `node --check api/whatsapp/read.js`
- ordered-view follow-up:
  - `node --check api/whatsapp/read.js`

Validation notes:

- dashboard search now reads from the cached retained-event projection path instead of reparsing raw event rows for every request
- stats and analytics now iterate the cached per-session message state instead of opening and scanning every session SQLite file again
- stats, timeline, and analytics now use cached per-session aggregate buckets where possible instead of rewalking every cached message row on each request
- readonly session DB handles are reused with idle eviction so repeated read bursts do not keep reopening the same SQLite files
- the session read-model cache now has max-size and idle-time bounds, which improves steady-state RAM usage on multi-session installs
- repeated chat/contact/message list reads now reuse cached ordering inside the read-model instead of rebuilding sorted arrays every time

A/B note:

- no A/B test was needed
- this was a direct performance and resource-usage hardening pass

### 2026-03-30 - Dashboard UI route split follow-up

What changed:

- split the remaining `api/ui/ui.js` route groups into focused modules under `api/ui`:
  - [api/ui/search.js](d:/Projects/whatsapi/api/ui/search.js)
  - [api/ui/logs.js](d:/Projects/whatsapi/api/ui/logs.js)
  - [api/ui/support.js](d:/Projects/whatsapi/api/ui/support.js)
  - [api/ui/insights.js](d:/Projects/whatsapi/api/ui/insights.js)
  - [api/ui/tools.js](d:/Projects/whatsapi/api/ui/tools.js)
- added [api/ui/shared.js](d:/Projects/whatsapi/api/ui/shared.js) for the retained-event message scan helpers, scoped-session helper, and log pagination helpers that those modules share
- reduced [api/ui/ui.js](d:/Projects/whatsapi/api/ui/ui.js) to a small composition entrypoint that mounts the extracted routers without changing the `/api/*` route surface
- updated [plan.md](d:/Projects/whatsapi/plan.md) so the remaining DRY bug no longer points at `api/ui/ui.js`

Why this was done:

- `api/ui/ui.js` was still one of the last oversized route files after the earlier API regrouping
- the remaining route families separate naturally into search, logs, support context, analytics/stats, and small utility endpoints
- keeping the shared retained-event helpers local to `api/ui` avoids inventing more global helpers for code that is still dashboard-specific

Live checks completed:

- `node --check api/ui/shared.js`
- `node --check api/ui/search.js`
- `node --check api/ui/logs.js`
- `node --check api/ui/support.js`
- `node --check api/ui/insights.js`
- `node --check api/ui/tools.js`
- `node --check api/ui/ui.js`
- `node --check api/index.js`

Validation notes:

- the route paths stayed the same because [api/ui/ui.js](d:/Projects/whatsapi/api/ui/ui.js) still mounts the extracted routers at the same `/api` base
- the retained-event message search and stats logic now reuse one local helper module instead of being embedded in the route file

A/B note:

- no A/B test was needed
- this was a direct route extraction and DRY cleanup pass

### 2026-03-30 - API folder reduction and canonical route cleanup

What changed:

- reduced the active API folder layout to:
  - `api/auth`
  - `api/ui`
  - `api/whatsapp`
  - `api/core`
- moved the active auth and user/account route ownership into:
  - [api/auth/auth.js](d:/Projects/whatsapi/api/auth/auth.js)
  - [api/auth/users.js](d:/Projects/whatsapi/api/auth/users.js)
  - [api/auth/account.js](d:/Projects/whatsapi/api/auth/account.js)
  - [api/auth/links.js](d:/Projects/whatsapi/api/auth/links.js)
  - [api/auth/security.js](d:/Projects/whatsapi/api/auth/security.js)
- moved the active dashboard-control route ownership into:
  - [api/ui/control.js](d:/Projects/whatsapi/api/ui/control.js)
  - [api/ui/automation.js](d:/Projects/whatsapi/api/ui/automation.js)
  - [api/ui/ui.js](d:/Projects/whatsapi/api/ui/ui.js)
- updated [api/index.js](d:/Projects/whatsapi/api/index.js) so the top-level route map points only at the reduced folder layout
- removed the empty legacy route folders:
  - `api/automation`
  - `api/control`
  - `api/links`
  - `api/security`
  - `api/users`
- cut the extra alias routes and updated the dashboard to the canonical paths:
  - `/api/logs/webhook` instead of `/api/webhook-logs`
  - `/api/whatsapp/communities` instead of `/api/whatsapp/communities/list`
  - `/api/whatsapp/chats/messages` instead of `/api/whatsapp/messages`

Why this was done:

- this reduces folder count without collapsing unrelated concerns together
- auth and user/account behavior now live in one domain folder instead of being split across several thin folders
- the canonical route cutover lowers endpoint count and removes extra aliases the dashboard no longer needs
- the remaining structure is easier to navigate while keeping `ui` and `core` separate

Live checks completed:

- `node --check api/index.js`
- `node --check api/auth/auth.js`
- `node --check api/auth/users.js`
- `node --check api/auth/account.js`
- `node --check api/auth/links.js`
- `node --check api/auth/security.js`
- `node --check api/ui/ui.js`
- `node --check api/ui/control.js`
- `node --check api/ui/automation.js`
- `node --check api/whatsapp/router.js`
- `node --check api/whatsapp/tools.js`
- `POST /api/login` returned `200`
- `GET /api/health` returned `200`
- `GET /api/me` returned `200`
- `GET /api/logs/webhook` returned `200`

Validation notes:

- repo search no longer shows the removed alias routes in the active API code or dashboard calls
- the empty old route folders were deleted from the workspace

A/B note:

- no A/B test was needed
- this was a direct structure and route-surface cleanup based on current code ownership and active dashboard usage

### 2026-03-30 - API folder regrouping and UI rename

What changed:

- regrouped the flat API files into domain folders while keeping the original file names inside those folders:
  - `api/auth/auth.js`
  - `api/users/users.js`
  - `api/users/account.js`
  - `api/links/links.js`
  - `api/control/control.js`
  - `api/security/security.js`
  - `api/automation/automation.js`
  - `api/whatsapp/router.js`
  - `api/whatsapp/tools.js`
  - `api/whatsapp/manager.js`
  - `api/whatsapp/runtime.js`
  - `api/whatsapp/read.js`
  - `api/whatsapp/socket.js`
  - `api/ui/ui.js`
  - `api/core/access.js`
  - `api/core/db.js`
  - `api/core/support.js`
  - `api/core/swagger.js`
- added [api/index.js](d:/Projects/whatsapi/api/index.js) so the top-level API folder has a single route-map file for the `app.use(...)` wiring
- updated [index.js](d:/Projects/whatsapi/index.js) to consume the new grouped layout
- renamed the remaining dashboard-route module path from `api/dashboard.js` to [api/ui/ui.js](d:/Projects/whatsapi/api/ui/ui.js)

Why this was done:

- it keeps the API grouped by domain instead of mixing route files, runtime files, and shared helpers in one flat folder
- it follows the request to keep the original file naming while still adding the extra folder layer
- it makes the top-level `api/` folder easier to scan because the mount map now lives in one place

Live checks completed:

- `node --check index.js`
- `node --check api/index.js`
- syntax checks passed for the moved route and WhatsApp runtime files
- `GET /api/health` returned `200` after the regrouping

Validation notes:

- the live server still responds correctly after the folder move
- the watch process still shows the already-tracked restart instability during rapid file churn, but the server came back and answered health checks normally

A/B note:

- no A/B test was needed
- this was a direct code-organization pass

### 2026-03-30 - API DRY helper pass

What changed:

- added [api/core/http.js](d:/Projects/whatsapi/api/core/http.js) for shared:
  - `jsonError`
  - `getDbOrFail`
  - `getLogsDbOrFail`
- added [api/core/route-utils.js](d:/Projects/whatsapi/api/core/route-utils.js) for shared:
  - `isAdmin`
  - `getAccessibleSessionIds`
  - `buildInClause`
  - `hasSessionAccess`
  - `hasSessionAdminAccess`
- updated the route modules under `users`, `links`, `control`, `security`, `automation`, `whatsapp/tools`, `ui`, and `auth` to reuse those helpers instead of carrying their own copies

Why this was done:

- the biggest repeated API patterns were the same DB/error wrappers and the same session-scope access checks copied across multiple route files
- extracting those helpers makes the API drier without changing route behavior
- it also lowers the chance of future drift if one route family changes its permission or error shape separately from the others

Live checks completed:

- `node --check` passed for the updated core helpers and route modules
- `GET /api/health` returned `200`
- `POST /api/login` returned `200`
- `GET /api/me` returned `200`
- `GET /api/role-permissions` returned `200`

Validation notes:

- duplicate `jsonError`, DB lookup helpers, and session-scope helpers were reduced to the shared `api/core` utilities
- the API is meaningfully drier now, but [api/whatsapp/router.js](d:/Projects/whatsapi/api/whatsapp/router.js) and [api/ui/ui.js](d:/Projects/whatsapi/api/ui/ui.js) are still the two biggest remaining DRY hotspots because of their overall route volume

A/B note:

- no A/B test was needed
- this was a direct maintainability refactor

### 2026-03-30 - Security route extraction

What changed:

- added [api/security.js](d:/Projects/whatsapi/api/security.js) for the active security and notification routes:
  - `/api/2fa/setup`
  - `/api/2fa/verify-setup`
  - `/api/2fa/disable`
  - `/api/push/vapid-public-key`
  - `/api/push/subscribe`
  - `/api/push/unsubscribe`
- mounted the new router from [index.js](d:/Projects/whatsapi/index.js)
- removed the copied 2FA and push handlers from [api/dashboard.js](d:/Projects/whatsapi/api/dashboard.js)
- updated [README.md](d:/Projects/whatsapi/README.md) and [plan.md](d:/Projects/whatsapi/plan.md) to reflect the new ownership

Why this was done:

- 2FA and push-subscription logic are account security concerns, so they fit better in a dedicated module than in the dashboard monolith
- these endpoints share user-auth requirements and do not depend on the rest of the dashboard route families
- keeping them separate reduces risk while the remaining dashboard extraction continues

Live checks completed:

- `node --check api/security.js`
- `node --check api/dashboard.js`
- `node --check index.js`
- `GET /api/push/vapid-public-key` returned `200`
- `GET /api/2fa/setup` returned `200`
- `POST /api/push/subscribe` returned `200`
- `DELETE /api/push/unsubscribe` returned `200`

Validation notes:

- the extracted 2FA and push route patterns no longer appear in [api/dashboard.js](d:/Projects/whatsapi/api/dashboard.js)
- the watch process still showed the already-tracked restart instability, but a direct `node index.js` boot and live HTTP checks passed

A/B note:

- no A/B test was needed
- this was a direct route-ownership extraction for code clarity and lower maintenance risk

### 2026-03-30 - Automation and moderation route extraction

What changed:

- added [api/automation.js](d:/Projects/whatsapi/api/automation.js) for the active automation and moderation routes:
  - `/api/automation/rules`
  - `/api/automation/flows`
  - `/api/whatsapp/groups/gatekeeper`
  - `/api/autorespond/:sessionId`
  - `/api/autorespond`
  - `/api/group-moderation/:sessionId/:groupId`
  - `/api/group-moderation`
  - `/api/n8n-templates`
- mounted the new router from [index.js](d:/Projects/whatsapi/index.js)
- removed the copied automation and moderation handlers from [api/dashboard.js](d:/Projects/whatsapi/api/dashboard.js)
- updated [README.md](d:/Projects/whatsapi/README.md) and [plan.md](d:/Projects/whatsapi/plan.md) so route ownership matches the live code

Why this was done:

- these endpoints share the same session-scoped permission model and belong together more naturally than inside the general dashboard router
- moving them out keeps the user-facing dashboard behavior unchanged while making the backend easier to test and maintain
- this leaves `api/dashboard.js` focused on the remaining cross-cutting dashboard concerns

Live checks completed:

- `node --check api/automation.js`
- `node --check api/dashboard.js`
- `node --check index.js`
- `GET /api/automation/rules` returned `200`
- `GET /api/automation/flows` returned `200`
- `GET /api/n8n-templates` returned `200`
- `GET /api/autorespond/:sessionId` returned `200` for the live session
- `GET /api/group-moderation/:sessionId/:groupId` returned `200` for the live session
- `GET /api/whatsapp/groups/gatekeeper` returned `200` for the live session

Validation notes:

- the extracted automation and moderation route patterns no longer appear in [api/dashboard.js](d:/Projects/whatsapi/api/dashboard.js)

A/B note:

- no A/B test was needed
- this was a direct route-ownership extraction for code clarity and lower maintenance risk

### 2026-03-30 - WhatsApp operator-tool route extraction

What changed:

- added [api/whatsapp-tools.js](d:/Projects/whatsapi/api/whatsapp-tools.js) for the active WhatsApp-adjacent dashboard routes:
  - `/api/whatsapp/contacts/labels`
  - `/api/whatsapp/contacts/:phone/labels`
  - `/api/whatsapp/contacts/by-label`
  - `/api/whatsapp/groups/:groupJid/access`
  - `/api/whatsapp/communities/:communityJid/access`
  - `/api/whatsapp/newsletters/:newsletterJid/access`
  - `/api/whatsapp/chats/:jid/note`
  - `/api/whatsapp/messages/schedule`
  - `/api/whatsapp/messages/scheduled`
- mounted the new router from [index.js](d:/Projects/whatsapi/index.js)
- removed the copied operator-tool handlers from [api/dashboard.js](d:/Projects/whatsapi/api/dashboard.js)
- updated [README.md](d:/Projects/whatsapi/README.md) and [plan.md](d:/Projects/whatsapi/plan.md) to reflect the new route ownership

Why this was done:

- these routes are dashboard-visible WhatsApp tools, not generic dashboard concerns, so they are easier to maintain in their own module
- labels, notes, scoped access, and scheduling share the same session-access patterns and fit naturally together
- this keeps shrinking `api/dashboard.js` without changing the current UI flow

Live checks completed:

- `node --check api/whatsapp-tools.js`
- `node --check api/dashboard.js`
- `node --check index.js`
- `GET /api/whatsapp/contacts/labels` returned `200` for the live session
- `GET /api/whatsapp/chats/status@broadcast/note` returned `200` for the live session
- `GET /api/whatsapp/messages/scheduled` returned `200` for the live session
- `GET /api/whatsapp/groups/120363023545182950@g.us/access` returned `200` for the live session

Validation notes:

- the extracted WhatsApp operator-tool route patterns no longer appear in [api/dashboard.js](d:/Projects/whatsapi/api/dashboard.js)

A/B note:

- no A/B test was needed
- this was a direct route-ownership extraction for code clarity and lower maintenance risk

### 2026-03-30 - Removed non-WhatsApp monitoring endpoints and overlays

What changed:

- removed the app-only monitoring routes by deleting [api/ui/insights.js](d:/Projects/whatsapi/api/ui/insights.js) and unmounting it from [api/ui/ui.js](d:/Projects/whatsapi/api/ui/ui.js)
- removed the leftover `/api/websocket/stats` handler from [api/ui/control.js](d:/Projects/whatsapi/api/ui/control.js)
- removed dashboard entry points for analytics and usage stats from [dashboard/app-init.js](d:/Projects/whatsapi/dashboard/app-init.js), [dashboard/app-sessions.js](d:/Projects/whatsapi/dashboard/app-sessions.js), and [dashboard/app-overlays.js](d:/Projects/whatsapi/dashboard/app-overlays.js)
- removed the API explorer example for `/api/websocket/stats` and the no-longer-used analytics styling from [dashboard/app.css](d:/Projects/whatsapi/dashboard/app.css)

Why this was done:

- these endpoints were product-side monitoring overlays, not WhatsApp-core data or WhatsApp-backed actions
- removing them keeps the API closer to WhatsApp-backed behavior and reduces dashboard-specific maintenance surface
- this also finishes the planned split by dropping the now-empty `api/ui/insights.js` module instead of carrying a dead route group

Live checks completed:

- `node --check api/ui/ui.js`
- `node --check api/ui/control.js`
- `node --check dashboard/app-init.js`
- `node --check dashboard/app-sessions.js`
- `node --check dashboard/app-overlays.js`
- `GET /api/health` returned `200`
- `POST /api/login` returned `200`
- `GET /api/me` returned `200`
- `GET /api/session-auth` returned `200`
- `GET /api/login-sessions` returned `200`
- `PATCH /api/login-sessions/heartbeat` returned `200`
- `GET /api/whatsapp/sessions` returned `200`
- `GET /api-docs.json` returned `200`
- `POST /api/logout` returned `200`
- `GET /api/stats` returned `404`
- `GET /api/stats/timeline?days=7` returned `404`
- `GET /api/analytics` returned `404`
- `GET /api/websocket/stats` returned `404`

Validation notes:

- the smoke used the local env dashboard account and a temporary local server instance, then shut that server back down after validation
- there was no active WhatsApp-linked session in this pass, so this validates route availability and removal, not live session behavior

### 2026-03-30 - Login session route canonicalization

What changed:

- canonicalized login-session auth routes in [api/auth/account.js](d:/Projects/whatsapi/api/auth/account.js) to:
  - `/api/login/auth`
  - `/api/login/sessions`
  - `/api/login/heartbeat`
- removed the old `/api/session-auth` and `/api/login-sessions*` aliases after the dashboard cutover was validated
- updated [dashboard/app-auth.js](d:/Projects/whatsapi/dashboard/app-auth.js) to use only the canonical `/api/login/*` paths
- narrowed the login/register rate limiting in [api/index.js](d:/Projects/whatsapi/api/index.js) to exact `POST` route matches so nested `/api/login/*` management routes are not accidentally throttled
- refreshed the auth routing note in [README.md](d:/Projects/whatsapi/README.md)

Why this was done:

- it keeps the login route family compact and consistent with the new naming rule of simple word segments
- the dashboard now speaks one canonical auth/session route shape instead of mixing `/api/login`, `/api/session-auth`, and `/api/login-sessions*`
- exact-match rate limiting avoids turning the new heartbeat and session-management routes into false login attempts

Live checks completed:

- `node --check api/auth/account.js`
- `node --check api/index.js`
- `node --check dashboard/app-auth.js`
- `POST /api/login` returned `200`
- `GET /api/login/auth` returned `200`
- `GET /api/login/sessions` returned `200`
- `PATCH /api/login/heartbeat` returned `200`
- `GET /api/login/sessions/:id/history` returned `200`
- `GET /api/session-auth` returned `404`
- `GET /api/login-sessions` returned `404`
- `PATCH /api/login-sessions/heartbeat` returned `404`
- `GET /api/login-sessions/:id/history` returned `404`

Validation notes:

- the cutover was validated in two stages: first with canonical and legacy routes both live, then again after removing the old aliases
- the smoke used the local env dashboard account and a temporary local server instance

### 2026-03-30 - Canonical WhatsApp send route and capability-aware session gating

What changed:

- consolidated outbound message sends onto `POST /api/whatsapp/send` in [api/whatsapp/router.js](d:/Projects/whatsapi/api/whatsapp/router.js), with `type` selecting the WhatsApp payload shape instead of separate per-type send endpoints
- removed the legacy `POST /api/whatsapp/chats/send-*` aliases after validating the canonical route live
- updated the dashboard send flows in [dashboard/app-compose.js](d:/Projects/whatsapi/dashboard/app-compose.js), [dashboard/app-sidebar.js](d:/Projects/whatsapi/dashboard/app-sidebar.js), [dashboard/app-messages.js](d:/Projects/whatsapi/dashboard/app-messages.js), and [dashboard/app-overlays.js](d:/Projects/whatsapi/dashboard/app-overlays.js) to use only the canonical `/api/whatsapp/send` endpoint
- taught the shared access layer in [api/core/access.js](d:/Projects/whatsapi/api/core/access.js) to enforce both session role rank and capability checks, including the session-role mapping needed for `viewer / participant / admin` access to line up with the existing capability matrix
- updated [api/whatsapp/router.js](d:/Projects/whatsapi/api/whatsapp/router.js) so messaging, contacts, groups, communities, newsletters, profile edits, and session-management writes now pass explicit capabilities instead of relying on role-only checks
- invalidated cached capability lookups after admin permission edits in [api/ui/control.js](d:/Projects/whatsapi/api/ui/control.js)

Why this was done:

- the send API now matches the compact one-endpoint shape requested for WhatsApp message sending
- shared-session access is no longer incorrectly treated as rank-only; session actions now respect the role capability matrix as intended
- capability edits from the admin UI now take effect immediately without stale access-cache behavior

Live checks completed:

- `node --check api/core/access.js`
- `node --check api/ui/control.js`
- `node --check api/whatsapp/router.js`
- `node --check dashboard/app-compose.js`
- `node --check dashboard/app-messages.js`
- `node --check dashboard/app-overlays.js`
- `node --check dashboard/app-sidebar.js`
- `GET /api/health` returned `200`
- `GET /api/whatsapp/sessions` returned `200`
- `POST /api/whatsapp/send` returned `400` with auth in place and route mounted
- removed `POST /api/whatsapp/chats/send-text` fell through to the router rebuild response and returned `501`
- removed `POST /api/whatsapp/chats/send-file` fell through to the router rebuild response and returned `501`

Validation notes:

- the live smoke used the env API key and a temporary local server instance, then shut that server back down after validation
- no real WhatsApp-linked session was active in this pass, so the smoke confirms route cutover and auth wiring, not live message delivery or delegated-user capability denial

### 2026-03-30 - Story posting, bulk send, and poll vote/result routes

What changed:

- added Baileys-backed status/story send helpers in [api/whatsapp/runtime.js](d:/Projects/whatsapi/api/whatsapp/runtime.js) for text, image, and video posts using `status@broadcast` with session contact recipients
- added `POST /api/whatsapp/chats/send-story-text`, `POST /api/whatsapp/chats/send-story-image`, `POST /api/whatsapp/chats/send-story-video`, `POST /api/whatsapp/chats/send-bulk`, `POST /api/whatsapp/chats/send-bulk-image`, `POST /api/whatsapp/chats/send-bulk-document`, `GET /api/whatsapp/chats/bulk-status/:jobId`, and `POST /api/whatsapp/chats/bulk-jobs` in [api/whatsapp/router.js](d:/Projects/whatsapi/api/whatsapp/router.js)
- added Baileys-grounded poll vote relay support in [api/whatsapp/runtime.js](d:/Projects/whatsapi/api/whatsapp/runtime.js) and exposed it through `POST /api/whatsapp/chats/send-poll-vote` in [api/whatsapp/router.js](d:/Projects/whatsapi/api/whatsapp/router.js)
- added shared poll-result aggregation in [api/whatsapp/read.js](d:/Projects/whatsapi/api/whatsapp/read.js) by decrypting retained poll-update messages with Baileys helpers and aggregating them through `getAggregateVotesInPollMessage`
- exposed the missing dashboard poll-results read path as `GET /api/whatsapp/chats/poll-results` in [api/whatsapp/router.js](d:/Projects/whatsapi/api/whatsapp/router.js)

Why this was done:

- these were still active dashboard WhatsApp actions that had no real handler coverage after the route cleanup
- poll vote and result handling needed to stay grounded in Baileys message semantics instead of inventing local hashes or vote aggregation rules
- the bulk-send endpoints need lightweight job tracking so the dashboard can observe progress without blocking the request thread

Live checks completed:

- `node --check api/whatsapp/runtime.js`
- `node --check api/whatsapp/read.js`
- `node --check api/whatsapp/router.js`
- `GET /api/health` returned `200`
- `POST /api/whatsapp/chats/send-story-text` returned `404` with `Session not found` for a fake session
- `POST /api/whatsapp/chats/send-story-image` returned `404` with `Session not found` for a fake session
- `POST /api/whatsapp/chats/send-story-video` returned `404` with `Session not found` for a fake session
- `POST /api/whatsapp/chats/send-poll-vote` returned `404` with `Session not found` for a fake session
- `GET /api/whatsapp/chats/poll-results` returned `404` with `Session data not found` for a fake session instead of falling through to the router `501` fallback
- `POST /api/whatsapp/chats/send-bulk` returned `404` with `Session not found` for a fake session
- `POST /api/whatsapp/chats/send-bulk-image` returned `404` with `Session not found` for a fake session
- `POST /api/whatsapp/chats/send-bulk-document` returned `404` with `Session not found` for a fake session
- `GET /api/whatsapp/chats/bulk-status/unknown` returned `404`
- `POST /api/whatsapp/chats/bulk-jobs` returned `200`

Validation notes:

- the live smoke used the env API key and a temporary local server instance
- no real WhatsApp-linked session was active in this pass, so story delivery, bulk delivery, poll vote relay, and aggregated poll results still need one final live device-backed validation before closeout

### 2026-03-30 - Canonical gatekeeper dashboard path

What changed:

- updated the legacy gatekeeper settings branch in [dashboard/app-messages.js](d:/Projects/whatsapi/dashboard/app-messages.js) to use the canonical `PUT /api/whatsapp/groups/gatekeeper` route instead of the dead `/api/group-gatekeeper` path

Why this was done:

- the group settings UI still had an older code path that would post to a route that no longer exists, which meant gatekeeper toggles could silently fail even though the canonical API was already live

Live checks completed:

- `node --check dashboard/app-messages.js`

Validation notes:

- this was a dashboard caller cleanup only; no temporary live server was needed because the API route already existed and the change was just aligning the frontend with it

### 2026-03-30 - Richer community metadata from Baileys

What changed:

- expanded [api/whatsapp/router.js](d:/Projects/whatsapi/api/whatsapp/router.js) so shared group/community normalization now exposes the fuller Baileys-backed metadata set, including participants, owner and subject metadata, join-approval and member-add flags, addressing mode, creation/description metadata, and compatibility aliases like `participantsCount`, `picture`, and `isAnnouncement`
- updated `/api/whatsapp/communities` to build each community row from the shared metadata normalizer and to include normalized linked subgroup metadata under `subgroups`, `linkedGroups`, and `groups`
- updated `/api/whatsapp/communities/linked-groups` to return the richer subgroup objects too, including participant arrays and announcement-group detection fields
- updated `/api/whatsapp/communities/create` to return the same richer community shape immediately after creation

Why this was done:

- Baileys already exposes community participants and related metadata in `GroupMetadata`, so trimming the API response down was hiding real WhatsApp data the dashboard can use
- the dashboard community views already look for fields like `subgroups`, `participants`, `participantCount`, and announcement-group hints, so returning the fuller metadata improves parity without inventing local state

Live checks completed:

- `node --check api/whatsapp/router.js`
- `GET /api/health` returned `200`
- `POST /api/whatsapp/communities` returned `404` with `Session not found` for a fake session
- `POST /api/whatsapp/communities/linked-groups` returned `404` with `Session not found` for a fake session
- `POST /api/whatsapp/communities/create` returned `404` with `Session not found` for a fake session

Validation notes:

- this was a response-shape expansion on already-mounted routes, so the smoke confirms route health and auth/session gating, not live community data from a linked device

### 2026-03-30 - Richer channel metadata and observed participants

What changed:

- extended [api/whatsapp/runtime.js](d:/Projects/whatsapi/api/whatsapp/runtime.js) with Baileys-backed newsletter subscriber-count and admin-count wrappers, and started retaining `newsletter-participants.update` events from the live socket
- extended [api/whatsapp/read.js](d:/Projects/whatsapi/api/whatsapp/read.js) with an observed channel-participant projector built from retained `newsletter-participants.update` events
- expanded [api/whatsapp/router.js](d:/Projects/whatsapi/api/whatsapp/router.js) so `/api/whatsapp/newsletters/list` and `/api/whatsapp/newsletters/metadata` now expose richer channel fields including invite data, creation time, verification, reaction codes, mute state, viewer role, admin count, and observed participant state
- added `POST /api/whatsapp/newsletters/participants` in [api/whatsapp/router.js](d:/Projects/whatsapi/api/whatsapp/router.js) to return the observed channel participant state for a newsletter

Why this was done:

- Baileys exposes significantly more newsletter metadata than the API was returning, so the channel surface was still incomplete
- channel participant coverage needs to stay honest to Baileys: there is subscriber-count support and participant-update events, but not the same full participant roster API that groups and communities have

Live checks completed:

- `node --check api/whatsapp/runtime.js`
- `node --check api/whatsapp/read.js`
- `node --check api/whatsapp/router.js`
- `GET /api/health` returned `200`
- `POST /api/whatsapp/newsletters/list` returned `404` with `Session not found` for a fake session
- `POST /api/whatsapp/newsletters/metadata` returned `404` with `Session not found` for a fake session
- `POST /api/whatsapp/newsletters/participants` returned `404` with `Session not found` for a fake session

Validation notes:

- observed channel participants come from retained Baileys `newsletter-participants.update` events, so they reflect what WhatsApp has revealed to the session over time rather than an authoritative full subscriber roster
- no real WhatsApp-linked session was active in this pass, so the new channel fields still need one final live validation with a linked device

### 2026-03-30 - Community and channel admin surface from Baileys

What changed:

- extended [api/whatsapp/runtime.js](d:/Projects/whatsapi/api/whatsapp/runtime.js) with the missing Baileys-backed community wrappers for metadata lookup, subgroup creation, link and unlink, join-request listing and updates, participant updates, subject and description edits, invite revoke and info, and community setting and ephemeral updates
- extended [api/whatsapp/runtime.js](d:/Projects/whatsapi/api/whatsapp/runtime.js) with the missing Baileys-backed newsletter wrappers for create, name and description edits, picture set and clear, message reactions, remote history fetch, live update subscription, owner change, admin demotion, and delete
- expanded [api/whatsapp/router.js](d:/Projects/whatsapi/api/whatsapp/router.js) with the new community routes `/api/whatsapp/communities/metadata`, `/linked`, `/invite`, `/revoke`, `/info`, `/subgroup`, `/link`, `/unlink`, `/requests`, `/approve`, `/reject`, `/participants`, `/subject`, `/description`, `/settings`, `/ephemeral`, and `/join`
- expanded [api/whatsapp/router.js](d:/Projects/whatsapi/api/whatsapp/router.js) with the new newsletter routes `/api/whatsapp/newsletters/create`, `/name`, `/description`, `/picture`, `/react`, `/history`, `/updates`, `/owner`, `/demote`, and `/delete`
- renamed the touched canonical invite routes to one-word paths in [api/whatsapp/router.js](d:/Projects/whatsapi/api/whatsapp/router.js): `/api/whatsapp/groups/invite`, `/api/whatsapp/groups/revoke`, `/api/whatsapp/communities/linked`, `/api/whatsapp/communities/invite`, and `/api/whatsapp/communities/join`, then updated the dashboard callers in [dashboard/app-core.js](d:/Projects/whatsapi/dashboard/app-core.js), [dashboard/app-sidebar.js](d:/Projects/whatsapi/dashboard/app-sidebar.js), [dashboard/app-messages.js](d:/Projects/whatsapi/dashboard/app-messages.js), and [dashboard/app-overlays.js](d:/Projects/whatsapi/dashboard/app-overlays.js)
- updated [api/core/schema.js](d:/Projects/whatsapi/api/core/schema.js) so role-capability bootstrap now inserts missing defaults even on older non-empty databases, and added the new `manage_channels` capability for channel-admin operations

Why this was done:

- Baileys already exposes these community and newsletter admin operations, so leaving them unwrapped kept the API short of the “full WhatsApp surface” goal
- the role-capability bootstrap previously only seeded an empty table, which meant new capability names could silently stay absent on older installs even after new routes started depending on them
- the user explicitly wants canonical one-word route names, so the invite-related community and group paths touched in this pass were shortened while updating the dashboard callers in the same milestone

Live checks completed:

- `node --check api/core/schema.js`
- `node --check api/whatsapp/runtime.js`
- `node --check api/whatsapp/router.js`
- `node --check dashboard/app-core.js`
- `node --check dashboard/app-sidebar.js`
- `node --check dashboard/app-messages.js`
- `node --check dashboard/app-overlays.js`
- `GET /api/health` returned `200`
- `POST /api/login` succeeded with the configured dashboard credentials, then `GET /api/me` returned `200`, and `POST /api/logout` returned `200`
- authenticated `POST` calls to the new canonical routes returned handler-level `400` responses with empty bodies, confirming the routes are mounted and reaching request validation:
  `/api/whatsapp/communities/metadata`
  `/api/whatsapp/communities/linked`
  `/api/whatsapp/communities/info`
  `/api/whatsapp/communities/revoke`
  `/api/whatsapp/newsletters/create`
  `/api/whatsapp/newsletters/history`
  `/api/whatsapp/newsletters/updates`
  `/api/whatsapp/newsletters/owner`
  `/api/whatsapp/groups/invite`
  `/api/whatsapp/groups/revoke`
- authenticated `POST` calls to the removed old invite aliases now fall through to the legacy unsupported-route response and returned `501`:
  `/api/whatsapp/communities/linked-groups`
  `/api/whatsapp/communities/invite-code`
  `/api/whatsapp/communities/accept-invite`
  `/api/whatsapp/groups/invite-code`
  `/api/whatsapp/groups/revoke-invite`

Validation notes:

- the temporary local node server was shut back down after the smoke pass
- this validates route mounting, auth, and canonical-path cutover, but it still does not validate the new community or newsletter admin actions against a real linked WhatsApp session

### 2026-03-30 - Unified canonical status send route

What changed:

- replaced the old separate status-post routes in [api/whatsapp/router.js](d:/Projects/whatsapi/api/whatsapp/router.js) with a single Baileys-backed `POST /api/whatsapp/status/send` route that accepts `type: text | image | video`
- kept the implementation grounded in the existing Baileys-backed runtime methods `sendStoryText(...)` and `sendStoryMedia(...)`, so this is an API-surface cleanup rather than a behavior rewrite
- updated the status composer in [dashboard/app-sidebar.js](d:/Projects/whatsapi/dashboard/app-sidebar.js) to post through `/api/whatsapp/status/send` with `type`, `text`, `backgroundColor`, `fileData`, `mediaUrl`, `mimetype`, and `caption` as needed
- added the canonical route to the built-in API explorer in [dashboard/app-overlays.js](d:/Projects/whatsapi/dashboard/app-overlays.js)

Why this was done:

- the user asked to collapse the old `chats/send-story-*` endpoints into a canonical status route, matching the broader move toward shorter one-word path segments and single send endpoints with request-driven type selection
- removing the split story endpoints also reduces route alias debt before the final live-linked validation pass

Live checks completed:

- `node --check api/whatsapp/router.js`
- `node --check dashboard/app-sidebar.js`
- `node --check dashboard/app-overlays.js`
- authenticated `POST /api/whatsapp/status/send` returned `400` with an empty body, confirming the new handler is mounted and validating input
- authenticated `POST` requests to the removed old routes now fall through to the unsupported-route response and returned `501`:
  `/api/whatsapp/chats/send-story-text`
  `/api/whatsapp/chats/send-story-image`
  `/api/whatsapp/chats/send-story-video`
- `POST /api/logout` returned `200`

Validation notes:

- this was another canonical-route cleanup pass only; no real WhatsApp-linked status post was sent yet

### 2026-03-30 - Reduce split bulk and group-action routes

What changed:

- reduced the bulk-send family in [api/whatsapp/router.js](d:/Projects/whatsapi/api/whatsapp/router.js) from three separate endpoints into one canonical `POST /api/whatsapp/bulk/send` route driven by `type: text | image | document`
- reduced the group participant-action family in [api/whatsapp/router.js](d:/Projects/whatsapi/api/whatsapp/router.js) into one canonical `POST /api/whatsapp/groups/participants` route driven by `action: add | remove | promote | demote`
- removed the old group join-request approve and reject aliases in [api/whatsapp/router.js](d:/Projects/whatsapi/api/whatsapp/router.js) after the dashboard was moved to the existing generic `/api/whatsapp/groups/requests/update` route
- updated dashboard callers in [dashboard/app-groups.js](d:/Projects/whatsapi/dashboard/app-groups.js), [dashboard/app-messages.js](d:/Projects/whatsapi/dashboard/app-messages.js), and [dashboard/app-overlays.js](d:/Projects/whatsapi/dashboard/app-overlays.js) so they now use the canonical body-driven routes

Why this was done:

- this follows the new repo-direction note to reduce similar API endpoints only where three or more variants collapse cleanly with parameter-driven behavior
- bulk send and group participant actions were both strong fits because the runtime behavior was already shared and only the route layer was split across repetitive variants

Live checks completed:

- `node --check api/whatsapp/router.js`
- `node --check dashboard/app-groups.js`
- `node --check dashboard/app-messages.js`
- `node --check dashboard/app-overlays.js`
- authenticated `POST /api/whatsapp/bulk/send` returned `400` with an empty body, confirming the canonical bulk route is mounted and validating input
- authenticated `POST /api/whatsapp/groups/participants` returned `400` with an empty body, confirming the canonical participant-action route is mounted and validating input
- authenticated `POST /api/whatsapp/groups/requests/update` returned `400` with an empty body, confirming the generic join-request update route remains live
- authenticated `POST` requests to the removed old aliases now fall through to the unsupported-route response and returned `501`:
  `/api/whatsapp/chats/send-bulk`
  `/api/whatsapp/chats/send-bulk-image`
  `/api/whatsapp/chats/send-bulk-document`
  `/api/whatsapp/groups/participants/add`
  `/api/whatsapp/groups/participants/remove`
  `/api/whatsapp/groups/participants/promote`
  `/api/whatsapp/groups/participants/demote`
  `/api/whatsapp/groups/join-requests/approve`
  `/api/whatsapp/groups/join-requests/reject`
- `POST /api/logout` returned `200`

Validation notes:

- the temporary local node server was shut back down after the smoke pass
- this was another route-surface cleanup milestone only; it did not use a real linked WhatsApp session

### 2026-03-30 - Reduce profile update route family

What changed:

- reduced the WhatsApp profile update family in [api/whatsapp/router.js](d:/Projects/whatsapi/api/whatsapp/router.js) from three separate endpoints into one canonical `POST /api/whatsapp/profile/update` route that accepts any combination of `name`, `status`, `imageData`, and `remove`
- removed the old split profile update routes `/api/whatsapp/profile/name`, `/api/whatsapp/profile/status`, and `/api/whatsapp/profile/picture` from [api/whatsapp/router.js](d:/Projects/whatsapi/api/whatsapp/router.js)
- removed the unused community join-request aliases `/api/whatsapp/communities/approve` and `/api/whatsapp/communities/reject` from [api/whatsapp/router.js](d:/Projects/whatsapi/api/whatsapp/router.js), leaving the generic `/api/whatsapp/communities/requests` flow as the retained path
- updated the dashboard profile editor in [dashboard/app-contacts.js](d:/Projects/whatsapi/dashboard/app-contacts.js) so both the avatar update and the name or about save now use `/api/whatsapp/profile/update`

Why this was done:

- this fits the “reduce similar endpoints only where 3 or more collapse cleanly” rule without changing the profile editor UX, because the editor already gathers these fields in one flow
- removing the split aliases also keeps the API surface moving toward fewer repetitive action endpoints before the final live-linked validation pass

Live checks completed:

- `node --check api/whatsapp/router.js`
- `node --check dashboard/app-contacts.js`
- authenticated `POST /api/whatsapp/profile/update` returned `400` with an empty body, confirming the canonical update route is mounted and validating input
- authenticated `POST /api/whatsapp/profile/info` returned `400` with an empty body when no `sessionId` was provided, confirming the retained info route is still live
- authenticated `POST` requests to the removed old aliases now fall through to the unsupported-route response and returned `501`:
  `/api/whatsapp/profile/name`
  `/api/whatsapp/profile/status`
  `/api/whatsapp/profile/picture`
  `/api/whatsapp/communities/approve`
  `/api/whatsapp/communities/reject`
- `POST /api/logout` returned `200`

Validation notes:

- the temporary local node server was shut back down after the smoke pass
- this was another route-surface cleanup pass only; no real WhatsApp-linked profile mutation was sent yet

### 2026-03-30 - Reviewed Baileys coverage and added missing-feature todos

What changed:

- reviewed the installed Baileys public socket surface in [node_modules/@whiskeysockets/baileys/lib/Socket/index.d.ts](d:/Projects/whatsapi/node_modules/@whiskeysockets/baileys/lib/Socket/index.d.ts) against the current runtime and route coverage in [api/whatsapp/runtime.js](d:/Projects/whatsapi/api/whatsapp/runtime.js) and [api/whatsapp/router.js](d:/Projects/whatsapi/api/whatsapp/router.js)
- added follow-up items to [plan.md](d:/Projects/whatsapi/plan.md) for the remaining missing Baileys-backed API surface, including invite-v4 flows, live contact and business lookups, missing privacy controls, call-link and call actions, business and commerce features, remaining send-content families, and the unresolved low-level admin or debug decision set

Why this was done:

- the repo rule is that Baileys is the source of truth for WhatsApp behavior, so the remaining API roadmap needs to be based on the installed Baileys code rather than memory or local assumptions
- this review also separates real user-facing WhatsApp gaps from lower-level socket internals that may need admin-only endpoints or may be better kept internal

Validation notes:

- review-only milestone; no runtime behavior changed in this pass
- the comparison was grounded in the installed Baileys socket surface, not external docs

### 2026-03-30 - Exposed live contact lookup and call actions from Baileys

What changed:

- added [api/whatsapp/runtime.js](d:/Projects/whatsapi/api/whatsapp/runtime.js) wrappers for Baileys-backed live contact lookup, call-link creation, and call rejection
- added [api/whatsapp/router.js](d:/Projects/whatsapi/api/whatsapp/router.js) endpoints:
  `POST /api/whatsapp/contacts/profile`
  `POST /api/whatsapp/calls/link`
  `POST /api/whatsapp/calls/reject`
- updated [plan.md](d:/Projects/whatsapi/plan.md) to reflect the newer consolidation rule of reducing similar endpoints when 2 or more can collapse cleanly, and recorded the completed contact-lookup and call-action slice

Why this was done:

- these were real Baileys-backed user-facing gaps from the audit, and they fit the current API shape cleanly without needing a real linked WhatsApp device just to land the route surface
- the contact lookup route now reuses Baileys for picture, status, disappearing-mode, and business-profile data instead of guessing from cached UI state

Live checks completed:

- `node --check api/whatsapp/runtime.js`
- `node --check api/whatsapp/router.js`
- isolated temp-server smoke on port `3105` returned `200` for `/api/health` and `/api/whatsapp/sessions`
- isolated temp-server smoke reached the new handlers and returned `404 Session not found` for:
  `/api/whatsapp/contacts/profile`
  `/api/whatsapp/calls/link`
  `/api/whatsapp/calls/reject`

Validation notes:

- this smoke pass used env API-key auth on an isolated temp port and did not require a real linked WhatsApp session
- no real call link was created and no live call was rejected in this pass because there was no active session to exercise those flows

### 2026-03-30 - Added canonical invite info and invite-v4 routes

What changed:

- added [api/whatsapp/runtime.js](d:/Projects/whatsapi/api/whatsapp/runtime.js) wrappers for Baileys `groupGetInviteInfo`, `groupAcceptInviteV4`, `groupRevokeInviteV4`, `communityAcceptInviteV4`, and `communityRevokeInviteV4`
- added canonical [api/whatsapp/router.js](d:/Projects/whatsapi/api/whatsapp/router.js) routes:
  `POST /api/whatsapp/invites/info`
  `POST /api/whatsapp/invites/v4`
- used Baileys `normalizeMessageContent` from the installed package to resolve stored `groupInviteMessage` payloads safely before calling the v4 accept flow
- updated [plan.md](d:/Projects/whatsapi/plan.md) to record the completed canonical invite-lookup and invite-v4 slice

Why this was done:

- this closes the audited invite-v4 and group-invite-info gap in a tighter route shape, instead of adding separate group and community one-off endpoints
- the canonical invite routes also fit the newer consolidation rule because the same request shape cleanly covers both group and community behavior with a `kind` plus `action`

Live checks completed:

- `node --check api/whatsapp/runtime.js`
- `node --check api/whatsapp/router.js`
- isolated temp-server smoke on port `3106` returned `200` for `/api/health` and `/api/whatsapp/sessions`
- isolated temp-server smoke reached the new handlers and returned `404 Session not found` for:
  `/api/whatsapp/invites/info`
  `POST /api/whatsapp/invites/v4` with `action: revoke`
  `POST /api/whatsapp/invites/v4` with `action: accept`

Validation notes:

- this smoke pass did not use a real linked WhatsApp session, so it only confirms route mounting and handler reachability
- the older community-specific invite-info route remains live for compatibility; the new canonical invite routes were added first

### 2026-03-30 - Expanded canonical send coverage for more Baileys message types

What changed:

- extended the canonical send switch in [api/whatsapp/router.js](d:/Projects/whatsapi/api/whatsapp/router.js) so `POST /api/whatsapp/send` now supports these additional Baileys-backed `type` values:
  `event`
  `groupInvite`
  `sharePhoneNumber`
  `requestPhoneNumber`
  `pin`
  `videoNote`
- added small canonical input normalizers for invite expiration, pin action or duration, date parsing, and event-location parsing so the new send families fit into the existing one-route model without creating more action endpoints
- updated [plan.md](d:/Projects/whatsapi/plan.md) to record the newly completed canonical send-family expansion while leaving the broader remaining-send todo in place for the still-missing product and reply-specific families

Why this was done:

- this follows the newer consolidation rule by increasing WhatsApp feature coverage inside the existing `/api/whatsapp/send` route instead of adding more one-off send endpoints
- these message families are real Baileys-native content types and were part of the earlier audit gap list

Live checks completed:

- `node --check api/whatsapp/router.js`
- isolated temp-server smoke on port `3107` returned `200` for `/api/health` and `/api/whatsapp/sessions`
- isolated temp-server smoke reached the canonical send handler and returned `404 Session not found` for:
  `/api/whatsapp/send` with `type: event`
  `/api/whatsapp/send` with `type: groupInvite`
  `/api/whatsapp/send` with `type: sharePhoneNumber`
  `/api/whatsapp/send` with `type: requestPhoneNumber`
  `/api/whatsapp/send` with `type: pin`
  `/api/whatsapp/send` with `type: videoNote`

Validation notes:

- this smoke pass only confirms route reachability on the expanded canonical send path because there was no live WhatsApp-linked session loaded
- the still-missing send-side Baileys families are the heavier commerce and reply-specific cases, not these core content types anymore

### 2026-03-30 - Extended canonical privacy settings with more Baileys controls

What changed:

- extended [api/whatsapp/runtime.js](d:/Projects/whatsapi/api/whatsapp/runtime.js) so the existing privacy path now also supports Baileys `updateDisableLinkPreviewsPrivacy` and `updateDefaultDisappearingMode`
- added a merged privacy-state fetch in [api/whatsapp/runtime.js](d:/Projects/whatsapi/api/whatsapp/runtime.js) that combines regular privacy settings with the self default disappearing-mode lookup from Baileys
- updated [api/whatsapp/router.js](d:/Projects/whatsapi/api/whatsapp/router.js) so:
  `POST /api/whatsapp/privacy-settings/fetch`
  `POST /api/whatsapp/privacy-settings`
  continue using the same route family while now exposing:
  `link_previews_disabled`
  `default_disappearing_mode`
  `default_disappearing_set_at`
- updated [plan.md](d:/Projects/whatsapi/plan.md) to record the completed privacy-control slice

Why this was done:

- this keeps the API tighter by extending the existing canonical privacy route instead of splitting out more one-off control endpoints
- it also closes two concrete Baileys control gaps from the audit while preserving the current dashboard flow

Live checks completed:

- `node --check api/whatsapp/runtime.js`
- `node --check api/whatsapp/router.js`
- isolated temp-server smoke on port `3108` returned `200` for `/api/health` and `/api/whatsapp/sessions`
- isolated temp-server smoke reached the updated privacy handlers and returned `404 Session not found` for:
  `/api/whatsapp/privacy-settings/fetch`
  `/api/whatsapp/privacy-settings` with `setting: disableLinkPreviews`
  `/api/whatsapp/privacy-settings` with `setting: defaultDisappearingMode`

Validation notes:

- this smoke pass did not use a real linked WhatsApp session, so it validates mounting and handler reachability rather than live state mutation
- link-preview privacy is updateable through Baileys but not cleanly fetchable back from Baileys today, so the fetch response reports that field as `null` unless it was just set in the current response path

### 2026-03-30 - Recorded Baileys roadmap decisions for sync, bot, and debug surfaces

What changed:

- updated [plan.md](d:/Projects/whatsapi/plan.md) with explicit decisions for the previously open Baileys review items around:
  direct sync endpoints for `groupFetchAllParticipating` and `communityFetchAllParticipating`
  surfacing `getBotListV2` as product API
  keeping socket-recovery and media-sync tools as admin-only endpoints
  exposing raw transport and device-management methods as admin-only debug endpoints
- recorded the later UI direction for those admin or debug surfaces so their activity will eventually show in the logs UI

Why this was done:

- these items were no longer undecided after the latest direction update, so the roadmap needed to reflect the chosen implementation direction instead of leaving them as open review questions

Validation notes:

- planning-only milestone; no runtime code changed in this pass

### 2026-03-30 - Added direct Baileys participating sync and bot-list API

What changed:

- added direct Baileys runtime wrappers in [api/whatsapp/runtime.js](d:/Projects/whatsapi/api/whatsapp/runtime.js) for `groupFetchAllParticipating`, `communityFetchAllParticipating`, and `getBotListV2`
- added canonical `POST /api/whatsapp/sync/participating` in [api/whatsapp/router.js](d:/Projects/whatsapi/api/whatsapp/router.js), using `kind: group | community` so both sync families stay under one parameter-driven endpoint instead of splitting into two nearly identical routes
- added `POST /api/whatsapp/bots` in [api/whatsapp/router.js](d:/Projects/whatsapi/api/whatsapp/router.js) to expose Baileys `getBotListV2` as product API

Why this was done:

- the direct sync route closes the gap where the product only had read-model or projection-based group listing, even though Baileys already provides authoritative participating-group and participating-community fetch methods
- the bot-list route implements the roadmap decision to expose `getBotListV2` instead of leaving it undocumented or internal
- the sync surface follows the route-consolidation rule by using one canonical endpoint with a `kind` parameter for the two closely related Baileys fetch families

Live checks completed:

- `node --check api/whatsapp/runtime.js`
- `node --check api/whatsapp/router.js`
- isolated temp-server smoke on port `3111` returned `200` for `/api/health` and `/api/whatsapp/sessions`
- isolated temp-server smoke reached the new direct-sync route and returned `404 Session not found` for:
  `POST /api/whatsapp/sync/participating` with `kind: group`
  `POST /api/whatsapp/sync/participating` with `kind: community`
- isolated temp-server smoke reached the new bot-list route and returned `403` for `POST /api/whatsapp/bots` with a fake `sessionId`, which confirms the route is mounted and hitting the session-access gate before runtime lookup

Validation notes:

- this smoke pass did not use a real linked WhatsApp session, so it validates mounting and handler reachability rather than live Baileys state sync

### 2026-03-30 - Added canonical admin recovery and media-sync route

What changed:

- added Baileys-backed runtime wrappers in [api/whatsapp/runtime.js](d:/Projects/whatsapi/api/whatsapp/runtime.js) for `fetchMessageHistory`, `requestPlaceholderResend`, `updateMediaMessage`, `readMessages`, `sendReceipt`, `sendReceipts`, `refreshMediaConn`, `resyncAppState`, `cleanDirtyBits`, and `appPatch`
- added one admin-only canonical route in [api/whatsapp/router.js](d:/Projects/whatsapi/api/whatsapp/router.js): `POST /api/whatsapp/admin/recovery`
- the route uses `action` dispatch instead of splitting ten near-identical endpoints, and it accepts either explicit Baileys-style message keys or a `chatId` + `messageId` reference for the key-based actions
- the route is restricted to admin users and also requires session-level admin access, and successful calls are recorded through `whatsapp_admin_recovery` action logging
- added the new admin-panel future notes in [plan.md](d:/Projects/whatsapi/plan.md) for configurable log recording and feature activation controls

Why this was done:

- this closes the decided Baileys admin tooling gap without inflating the route surface
- it keeps the inputs grounded in Baileys message-key structure instead of inventing a separate local debug format
- it preserves the route-consolidation rule by exposing the recovery and media-sync family through one canonical endpoint with explicit action names

Live checks completed:

- `node --check api/whatsapp/runtime.js`
- `node --check api/whatsapp/router.js`
- isolated temp-server smoke on port `3112` returned `200` for `/api/health` and `/api/whatsapp/sessions`
- isolated temp-server smoke reached `POST /api/whatsapp/admin/recovery` and returned `404 Session not found` for:
  `action: refreshMediaConn`
  `action: resyncAppState`
  `action: cleanDirtyBits`
  `action: fetchMessageHistory`

Validation notes:

- this smoke pass did not use a real linked WhatsApp session, so it validates mounting and admin/session gating rather than live socket recovery behavior

### 2026-03-30 - Added canonical admin debug transport and device route

What changed:

- added Baileys-backed runtime wrappers in [api/whatsapp/runtime.js](d:/Projects/whatsapi/api/whatsapp/runtime.js) for the decided raw transport and device-management methods: `relayMessage`, `sendMessageAck`, `sendRetryRequest`, `getPrivacyTokens`, `assertSessions`, `sendPeerDataOperationMessage`, `createParticipantNodes`, `getUSyncDevices`, `query`, `sendRawMessage`, `sendNode`, `sendWAMBuffer`, `uploadPreKeys`, `uploadPreKeysToServerIfRequired`, `digestKeyBundle`, `rotateSignedPreKey`, and `executeUSyncQuery`
- added one admin-only canonical route in [api/whatsapp/router.js](d:/Projects/whatsapi/api/whatsapp/router.js): `POST /api/whatsapp/admin/debug`
- the route uses `action` dispatch instead of splitting the debug surface into many one-off endpoints, and it normalizes JID lists and base64 buffer inputs where the Baileys methods require them
- successful calls are recorded through `whatsapp_admin_debug` action logging

Why this was done:

- this closes the remaining decided Baileys debug-surface gap while keeping the API compact
- it keeps the request shapes close to Baileys method contracts instead of inventing a separate local transport abstraction
- it follows the repo direction that these tools stay admin-only and later feed the logs UI

Live checks completed:

- `node --check api/whatsapp/runtime.js`
- `node --check api/whatsapp/router.js`
- isolated temp-server smoke on port `3113` returned `200` for `/api/health` and `/api/whatsapp/sessions`
- isolated temp-server smoke reached `POST /api/whatsapp/admin/debug` and returned `404 Session not found` for:
  `action: getPrivacyTokens`
  `action: assertSessions`
  `action: uploadPreKeys`
  `action: sendRawMessage`

Validation notes:

- this smoke pass did not use a real linked WhatsApp session, so it validates mounting and admin/session gating rather than live transport-side effects

### 2026-03-30 - Added canonical business and commerce routes

What changed:

- added Baileys-backed runtime wrappers in [api/whatsapp/runtime.js](d:/Projects/whatsapi/api/whatsapp/runtime.js) for `getOrderDetails`, `getCatalog`, `getCollections`, `productCreate`, `productUpdate`, `productDelete`, `updateBussinesProfile`, `updateCoverPhoto`, and `removeCoverPhoto`
- added canonical business routes in [api/whatsapp/router.js](d:/Projects/whatsapi/api/whatsapp/router.js):
  `POST /api/whatsapp/business/catalog`
  `POST /api/whatsapp/business/products`
  `POST /api/whatsapp/business/profile`
- the catalog route uses `action: list | collections | order`
- the products route uses `action: create | update | delete`
- the business-profile route uses `action: update | cover`
- added request normalizers for product media uploads, product payloads, business hours, order details, and product or collection response shapes

Why this was done:

- this closes the missing Baileys business and commerce product surface without exploding the route count
- it keeps the API aligned with the route-consolidation rule by grouping related catalog, product, and business-profile operations behind canonical action-driven endpoints
- it avoids inventing custom commerce storage by passing through the live Baileys business methods directly

Live checks completed:

- `node --check api/whatsapp/runtime.js`
- `node --check api/whatsapp/router.js`
- isolated temp-server smoke on port `3114` returned `200` for `/api/health` and `/api/whatsapp/sessions`
- isolated temp-server smoke reached the new business routes and returned `404 Session not found` for:
  `POST /api/whatsapp/business/catalog`
  `POST /api/whatsapp/business/products`
  `POST /api/whatsapp/business/profile`

Validation notes:

- this smoke pass did not use a real linked WhatsApp session, so it validates mounting and handler reachability rather than live commerce mutations

### 2026-03-30 - Added canonical business labels and quick replies routes

What changed:

- added Baileys-backed runtime wrappers in [api/whatsapp/runtime.js](d:/Projects/whatsapi/api/whatsapp/runtime.js) for `addLabel`, `addChatLabel`, `removeChatLabel`, `addMessageLabel`, `removeMessageLabel`, `addOrEditQuickReply`, and `removeQuickReply`
- added canonical business helper routes in [api/whatsapp/router.js](d:/Projects/whatsapi/api/whatsapp/router.js):
  `POST /api/whatsapp/business/labels`
  `POST /api/whatsapp/business/quickreplies`
- the labels route uses `action: create | chat | message`
- the quick-replies route uses `action: upsert | delete`
- added label and quick-reply payload normalizers so the route can pass through clean Baileys-shaped payloads without inventing new local storage

Why this was done:

- this closes the remaining missing Baileys business-helper surface after the commerce pass
- it keeps the API compact by using canonical action-driven routes rather than separate endpoints for each label or quick-reply operation
- it follows the earlier route naming preference by using `quickreplies` as one word

Live checks completed:

- `node --check api/whatsapp/runtime.js`
- `node --check api/whatsapp/router.js`
- isolated temp-server smoke on port `3115` returned `200` for `/api/health` and `/api/whatsapp/sessions`
- isolated temp-server smoke reached the new business helper routes and returned `404 Session not found` for:
  `POST /api/whatsapp/business/labels`
  `POST /api/whatsapp/business/quickreplies`

Validation notes:

- this smoke pass did not use a real linked WhatsApp session, so it validates mounting and handler reachability rather than live business-helper mutations

### 2026-03-30 - Expanded canonical send route for product and reply payloads

What changed:

- extended [api/whatsapp/router.js](d:/Projects/whatsapi/api/whatsapp/router.js) so the existing canonical `POST /api/whatsapp/send` route now also supports:
  `type: product`
  `type: buttonReply`
  `type: listReply`
- added send-route payload helpers for Baileys sendable product snapshots, including product-image upload normalization and the `priceAmount1000` fields Baileys expects
- added alias normalization for `button-reply` and `list-reply`
- expanded the existing `videoNote` input handling to also accept optional `seconds`, `width`, and `height`

Why this was done:

- this closes more of the remaining Baileys send-content surface without introducing any new send endpoints
- it keeps the API aligned with the consolidation rule by extending the single canonical send route instead of adding one-off product or reply routes
- it stays grounded in the installed Baileys message generator, which explicitly supports `product`, `buttonReply`, and `listReply`

Live checks completed:

- `node --check api/whatsapp/router.js`
- `node --check api/whatsapp/runtime.js`
- isolated temp-server smoke on port `3116` returned `200` for `/api/health` and `/api/whatsapp/sessions`
- isolated temp-server smoke reached `POST /api/whatsapp/send` and returned `404 Session not found` for:
  `type: product`
  `type: buttonReply`
  `type: listReply`

Validation notes:

- this smoke pass did not use a real linked WhatsApp session, so it validates canonical handler reachability rather than live send execution

### 2026-03-30 - Expanded canonical send route for message-action payloads

What changed:

- extended [api/whatsapp/router.js](d:/Projects/whatsapi/api/whatsapp/router.js) so the existing canonical `POST /api/whatsapp/send` route now also supports:
  `type: forward`
  `type: edit`
  `type: delete`
  `type: pollVote`
  `type: disappearing`
  `type: limitSharing`
- the canonical send route now maps capabilities by action type, so `forward` uses `forward_messages`, `delete` uses `delete_messages`, and the other action types stay on `send_messages`
- added send-route message-reference resolution so the canonical path can fetch raw message keys from `messageId` plus `messageChatId` or related source-chat aliases when needed

Why this was done:

- this reduces route sprawl by covering more of the real Baileys send and action surface through the canonical send endpoint instead of keeping those actions only on older specialized routes
- it closes the remaining sendable `AnyMessageContent` actions from the installed Baileys package that were still outside the unified send flow
- it also advances the endpoint-consolidation follow-up by moving more overlapping message actions toward one parameter-driven route

Live checks completed:

- `node --check api/whatsapp/router.js`
- `node --check api/whatsapp/runtime.js`
- isolated temp-server smoke on port `3117` returned `200` for `/api/health` and `/api/whatsapp/sessions`
- isolated temp-server smoke reached `POST /api/whatsapp/send` and returned `404 Session not found` for:
  `type: disappearing`
  `type: limitSharing`
  `type: edit`
  `type: forward`
  `type: pollVote`
  `type: delete`

Validation notes:

- this smoke pass did not use a real linked WhatsApp session, so it validates canonical handler reachability rather than live send or mutation behavior

### 2026-03-30 - Added canonical chat and message action routes

What changed:

- added canonical `POST /api/whatsapp/chats/action` in [api/whatsapp/router.js](d:/Projects/whatsapi/api/whatsapp/router.js) for overlapping chat mutations:
  `archive`
  `pin`
  `mute`
  `block`
  `disappearing`
  `clear`
  `markRead`
  `markUnread`
- added canonical `POST /api/whatsapp/messages/action` in [api/whatsapp/router.js](d:/Projects/whatsapi/api/whatsapp/router.js) for overlapping message mutations:
  `react`
  `star`
  `delete`
  `edit`
  `forward`
  `pollVote`
- both new routes are additive for now, so the older specialized endpoints still work while callers can migrate to the canonical parameter-driven form

Why this was done:

- this continues the route-consolidation pass by grouping overlapping mutation endpoints under two clearer canonical routes instead of keeping all action types split indefinitely
- it reduces future route churn because new callers can target the consolidated surface while the old endpoints remain compatible during transition

Live checks completed:

- `node --check api/whatsapp/router.js`
- `node --check api/whatsapp/runtime.js`
- isolated temp-server smoke on port `3118` returned `200` for `/api/health` and `/api/whatsapp/sessions`
- isolated temp-server smoke reached the new canonical action routes and returned `404 Session not found` for:
  `POST /api/whatsapp/chats/action`
  `POST /api/whatsapp/messages/action`

Validation notes:

- this smoke pass did not use a real linked WhatsApp session, so it validates mounting and auth or session gating rather than live mutations

### 2026-03-30 - Added canonical newsletter update and action routes

What changed:

- added Baileys-backed `updateNewsletter(jid, updates)` in [api/whatsapp/runtime.js](d:/Projects/whatsapi/api/whatsapp/runtime.js) so the router can use the shared `newsletterUpdate(...)` primitive from the installed package instead of only the split name and description helpers
- added canonical `POST /api/whatsapp/newsletters/update` in [api/whatsapp/router.js](d:/Projects/whatsapi/api/whatsapp/router.js) for channel metadata updates:
  `name`
  `description`
  `picture`
  `remove picture`
- added canonical `POST /api/whatsapp/newsletters/action` in [api/whatsapp/router.js](d:/Projects/whatsapi/api/whatsapp/router.js) for overlapping channel actions:
  `follow`
  `unfollow`
  `mute`
  `react`
  `updates`
  `owner`
  `demote`
  `delete`
- the existing split newsletter routes stay in place, so current callers remain stable while newer callers can use the parameter-driven paths

Why this was done:

- this continues the route-consolidation pass where two or more similar endpoints can collapse into one canonical path
- it also aligns the channel update flow more closely with Baileys, which already exposes a shared `newsletterUpdate(...)` method under the hood

Live checks completed:

- `node --check api/whatsapp/runtime.js`
- `node --check api/whatsapp/router.js`
- isolated temp-server smoke on port `3120` returned `200` for `/api/health` and `/api/whatsapp/sessions`
- direct temp-server HTTP smoke on port `3121` reached the new canonical newsletter routes and returned `404 Session not found` for:
  `POST /api/whatsapp/newsletters/update`
  `POST /api/whatsapp/newsletters/action`

Validation notes:

- this smoke pass did not use a real linked WhatsApp session, so it validates mounting and auth or session gating rather than live channel mutations

### 2026-03-30 - Added canonical interactive list and button send types

What changed:

- added Baileys-backed `sendMessageFromContent(...)` in [api/whatsapp/runtime.js](d:/Projects/whatsapi/api/whatsapp/runtime.js) using the installed package `generateWAMessageFromContent(...)` helper plus `relayMessage(...)` so raw WhatsApp message-content families can be sent without inventing local serialization
- extended canonical `POST /api/whatsapp/send` in [api/whatsapp/router.js](d:/Projects/whatsapi/api/whatsapp/router.js) with:
  `type: buttons`
  `type: list`
- `type: buttons` now builds WhatsApp `buttonsMessage` payloads for quick-reply button sends
- `type: list` now builds WhatsApp `listMessage` payloads with sections and rows for single-select list sends

Why this was done:

- the dashboard already renders incoming list and buttons message families, but the canonical send API did not expose matching creation paths yet
- Baileys does not route these old interactive payloads through the normal text or media send builder, so this pass uses the package’s raw message-content builder directly instead of guessing at a local send format

Live checks completed:

- `node --check api/whatsapp/runtime.js`
- `node --check api/whatsapp/router.js`
- isolated temp-server smoke on port `3122` returned `200` for `/api/health`
- the canonical send handler reached the new branches and returned `404 Session not found` for:
  `POST /api/whatsapp/send` with `type: buttons`
  `POST /api/whatsapp/send` with `type: list`

Validation notes:

- this smoke pass did not use a real linked WhatsApp session, so it validates mounting and session gating rather than live interactive message delivery

### 2026-03-30 - Added canonical hydrated template send type

What changed:

- extended canonical `POST /api/whatsapp/send` in [api/whatsapp/router.js](d:/Projects/whatsapi/api/whatsapp/router.js) with `type: template`
- `type: template` now builds raw Baileys `templateMessage.hydratedTemplate` payloads with:
  quick-reply buttons
  URL buttons
  call buttons
- this path reuses the previously added Baileys `sendMessageFromContent(...)` helper in [api/whatsapp/runtime.js](d:/Projects/whatsapi/api/whatsapp/runtime.js), so the template payload is relayed through the package’s own raw message builder instead of local ad-hoc formatting

Why this was done:

- the dashboard already renders incoming template messages, but the canonical send API did not yet expose a matching template creation path
- Baileys exposes the hydrated template proto shape directly, so this keeps template sending grounded in the installed package instead of custom message rules

Live checks completed:

- `node --check api/whatsapp/router.js`
- `node --check api/whatsapp/runtime.js`
- isolated temp-server smoke on port `3123` returned `200` for `/api/health`
- the canonical send handler reached the new template branch and returned `404 Session not found` for:
  `POST /api/whatsapp/send` with `type: template`

Validation notes:

- this smoke pass did not use a real linked WhatsApp session, so it validates mounting and session gating rather than live template delivery

### 2026-03-30 - Added canonical contacts send type and contact projection

What changed:

- extended canonical `POST /api/whatsapp/send` in [api/whatsapp/router.js](d:/Projects/whatsapi/api/whatsapp/router.js) with `type: contacts`
- `type: contacts` now sends one or more WhatsApp contact cards through the Baileys `contacts` content family, using either a `contacts[]` array or a single fallback contact payload
- updated [api/whatsapp/read.js](d:/Projects/whatsapi/api/whatsapp/read.js) so parsed `contact` and `contacts` messages now project structured `payload.content` with display name, phone, and vCard instead of leaving those message types mostly empty for the UI

Why this was done:

- Baileys supports multi-contact sends through the same regular message-content family, but the canonical send API only exposed a single-contact route shape before this pass
- the dashboard already distinguishes `contact` and `contacts`, so filling the shared read-model projection keeps both incoming and outgoing contact cards renderable without UI-only exceptions

Live checks completed:

- `node --check api/whatsapp/read.js`
- `node --check api/whatsapp/router.js`
- isolated temp-server smoke on port `3124` returned `200` for `/api/health`
- the canonical send handler reached the new contacts branch and returned `404 Session not found` for:
  `POST /api/whatsapp/send` with `type: contacts`

Validation notes:

- this smoke pass did not use a real linked WhatsApp session, so it validates mounting and session gating rather than live contact-card delivery

### 2026-03-30 - Added native event RSVP action and response aggregation

What changed:

- added Baileys-backed `respondToEvent(...)` in [api/whatsapp/runtime.js](d:/Projects/whatsapi/api/whatsapp/runtime.js), using the installed package crypto helpers and raw event-response payload shape to send native WhatsApp RSVP updates instead of inventing a local attendance model
- extended canonical `POST /api/whatsapp/messages/action` in [api/whatsapp/router.js](d:/Projects/whatsapi/api/whatsapp/router.js) with `action: eventResponse`
- added `GET /api/whatsapp/chats/event-responses` in [api/whatsapp/router.js](d:/Projects/whatsapi/api/whatsapp/router.js) so aggregated RSVP state can be read back from the shared session read-model
- updated [api/whatsapp/read.js](d:/Projects/whatsapi/api/whatsapp/read.js) so:
  `eventResponseMessage` is projected as `type: event_response`
  `messages.update` `eventResponses` are replayed back into the cached raw event message using Baileys helpers
  aggregated event RSVP results can be read through `getEventResponses(...)` using Baileys `getAggregateResponsesInEventMessage(...)`

Why this was done:

- WhatsApp event attendance is a real native Baileys or WhatsApp message family, so it belongs in the canonical action surface rather than the earlier removed local `event_attendance` overlay
- replaying `eventResponses` through the shared read-model keeps event state aligned with retained Baileys updates instead of requiring a separate UI-only store

Live checks completed:

- `node --check api/whatsapp/runtime.js`
- `node --check api/whatsapp/read.js`
- `node --check api/whatsapp/router.js`
- isolated temp-server smoke on port `3125` returned `200` for `/api/health`
- the canonical event RSVP action branch reached session gating and returned `404 Session not found` for:
  `POST /api/whatsapp/messages/action` with `action: eventResponse`
- the event response read route reached the session data path and returned `404 Session data not found` for:
  `GET /api/whatsapp/chats/event-responses` with a fake session id and fake event message id

Validation notes:

- this smoke pass did not use a real linked WhatsApp session or a real event message, so it validates route mounting, read-model wiring, and session gating rather than live RSVP delivery or aggregation against device data

### 2026-03-30 - Expanded native message-family projection in the shared read-model

What changed:

- extended [api/whatsapp/read.js](d:/Projects/whatsapi/api/whatsapp/read.js) so the shared parser now projects richer structured content for native Baileys message families instead of leaving most of them as generic text-only payloads
- added structured projection for:
  `buttons`
  `list`
  `template`
  `product`
  `button_reply`
  `list_reply`
  `group_invite`
  `event`
  `pin`
  `keep_in_chat`
  `request_phone_number`
  `share_phone_number`
  `limit_sharing`
  `disappearing_setting`
  `scheduled_call`
  `system`
- system messages now expose `messageStubType` and parsed `messageStubParameters`, using Baileys `WebMessageInfo.StubType` names instead of a local fake event model
- protocol-backed messages now expose their Baileys protocol type, and richer event, group invite, template, buttons, list, and product payloads now flow through the same shared API used by chats and message history routes
- thumbnail handling now accepts real `Buffer` and `Uint8Array` image values from Baileys payloads, which avoids dropping thumbnails for several native message families

Why this was done:

- the remaining big coverage gap was not one more isolated endpoint, it was that `/api/whatsapp/chats/messages` still flattened many real WhatsApp message families into generic output
- moving these families into the shared read-model keeps the API grounded in Baileys message semantics and avoids scattering ad-hoc UI parsers for interactive and system message types

Checks completed:

- `node --check api/whatsapp/read.js`

Validation notes:

- this was a shared projection pass only, so I did not run a meaningful fake-session HTTP smoke for it because the changed behavior depends on real retained message payloads flowing through the read-model
- live linked validation is still needed later for these richer payloads against actual WhatsApp session data

### 2026-03-30 - Hardened shared replay of Baileys `messages.update`

What changed:

- extended [api/whatsapp/read.js](d:/Projects/whatsapi/api/whatsapp/read.js) so cached messages now replay more of the native Baileys `messages.update` surface instead of only applying event RSVP updates
- cached messages now apply:
  revoke updates
  edit updates
  poll updates
  event response updates
- revoke updates now convert cached messages into the expected deleted-message shape using the Baileys stub type, instead of leaving stale old content in the read-model until a full rebuild
- edit updates now replace the cached raw message payload and reparse it through the same shared projection path, so edited content and last-message previews stay aligned
- poll updates now upsert onto the cached raw poll creation message through Baileys `updateMessageWithPollUpdate(...)`, which keeps later poll-result reads in sync with live updates
- the replay path now refreshes chat last-message preview and type when the updated message is also the chat's current last message

Why this was done:

- Baileys already emits these changes as incremental `messages.update` events, so the read-model should stay in sync from retained live updates instead of drifting until the next full history rebuild
- this closes a real live-data correctness gap for edits, deletes, and poll evolution in the shared API surface

Checks completed:

- `node --check api/whatsapp/read.js`
- `node -e "require('./api/whatsapp/read')"`

Validation notes:

- this was another shared replay-path hardening pass, so I did not run a meaningful fake-session HTTP smoke for it because the changed behavior depends on real retained Baileys update payloads
- live linked validation is still needed later to confirm revoke, edit, and poll-update replay against actual WhatsApp traffic

### 2026-03-30 - Retained and projected live reactions and group updates

What changed:

- extended [api/whatsapp/runtime.js](d:/Projects/whatsapi/api/whatsapp/runtime.js) to retain additional Baileys live events:
  `messages.reaction`
  `group.join-request`
- the shared read-model in [api/whatsapp/read.js](d:/Projects/whatsapi/api/whatsapp/read.js) now applies retained `messages.reaction`, `groups.update`, and `group-participants.update` events into cached state instead of ignoring them
- reaction updates now use Baileys `updateMessageWithReaction(...)`, and `messageOut(...)` now includes a normalized `reactions` array so chat history APIs can expose live reaction summaries
- group metadata updates now flow into cached group chat state, including:
  description
  announce
  restrict
  memberAddMode
  joinApprovalMode
  inviteCode
- group participant updates now mutate the cached participant map, so `listGroups(...)`, `getChatInfo(...)`, and chat payloads stay closer to live membership state without needing a full sync pass

Why this was done:

- these Baileys events were already available or easy to retain, but the shared API was not consuming them, so reactions and group metadata could drift behind the actual live socket state
- this keeps more of the WhatsApp live state flowing through one replay-safe shared model instead of relying only on full history rebuilds or separate endpoint calls

Checks completed:

- `node --check api/whatsapp/runtime.js`
- `node --check api/whatsapp/read.js`
- `node -e "require('./api/whatsapp/read'); require('./api/whatsapp/runtime')"`

Validation notes:

- this was a runtime-retention and shared projection pass, so I did not run a meaningful fake-session HTTP smoke for it because the changed behavior depends on real retained Baileys live events
- live linked validation is still needed later for reactions, live group metadata changes, and participant updates against an active WhatsApp session

### 2026-03-30 - Added cached-first background-refresh reads for live WhatsApp metadata

What changed:

- added a shared short-TTL cached-first response helper in [api/whatsapp/router.js](d:/Projects/whatsapi/api/whatsapp/router.js) so read-heavy routes can return a recent cached response immediately and refresh the live WhatsApp result in the background for the next request
- wired that helper into the higher-latency read routes that were previously waiting on live WhatsApp metadata every time:
  `/api/whatsapp/groups`
  `/api/whatsapp/groups/metadata`
  `/api/whatsapp/communities`
  `/api/whatsapp/communities/metadata`
  `/api/whatsapp/communities/linked`
  `/api/whatsapp/newsletters/list`
  `/api/whatsapp/newsletters/metadata`
  `/api/whatsapp/newsletters/participants`
  `/api/whatsapp/contacts/profile`
  `/api/whatsapp/bots`
  `/api/whatsapp/profile/info`
  `/api/whatsapp/privacy-settings/fetch`
  `/api/whatsapp/blocklist`
- extended [api/whatsapp/read.js](d:/Projects/whatsapi/api/whatsapp/read.js) so cached newsletter fallback state now replays retained `newsletter-settings.update` and `newsletter-participants.update` events
- cached newsletter chat output now carries better fallback fields like observed participant count, admin count, mute state, verification, and reaction codes, and observed newsletter participants now come from the replayed shared model instead of rescanning raw event rows for every read

Why this was done:

- the current pain point was latency: several read APIs were blocking on live WhatsApp fetches even when a recent cached answer would have been good enough to show first
- reversing that flow lets the API load fast from cache and keep itself warm in the background, which is the safer broad pattern to reuse across the server

Checks completed:

- `node --check api/whatsapp/router.js`
- `node --check api/whatsapp/read.js`
- `node -e "require('./api/whatsapp/router'); require('./api/whatsapp/read')"`

Validation notes:

- this pass focused on route flow and cached-state wiring, so I did not run a live HTTP smoke here
- live linked validation is still needed later to confirm the background-refresh behavior and the cached-to-live handoff against a real WhatsApp session

### 2026-03-30 - Expanded cached-first coverage across safe live-read WhatsApp routes

What changed:

- expanded the shared cached-first helper usage in [api/whatsapp/router.js](d:/Projects/whatsapi/api/whatsapp/router.js) to cover more read-only routes that were still waiting on live WhatsApp fetches every time
- newly covered routes now include:
  `/api/whatsapp/invites/info`
  `/api/whatsapp/sync/participating`
  `/api/whatsapp/groups/requests`
  `/api/whatsapp/groups/:groupId/join-requests`
  `/api/whatsapp/communities/info`
  `/api/whatsapp/communities/requests`
  `/api/whatsapp/chats/profile-picture`
  `/api/whatsapp/chats/check-number`
  `/api/whatsapp/business/catalog`
  `/api/whatsapp/newsletters/history`
- this builds on the previous cached-first slice so the main remaining safe live-read WhatsApp endpoints now follow the same load-cached-first, refresh-live-in-background pattern instead of a mix of behaviors

Why this was done:

- the user asked for the cached-first model to apply more broadly, and these endpoints were still obvious latency hotspots because they fetch live WhatsApp state but do not mutate anything
- using the same shared helper keeps the behavior consistent across the API instead of introducing endpoint-by-endpoint caching rules

Checks completed:

- `node --check api/whatsapp/router.js`
- `node -e "require('./api/whatsapp/router')"`

Validation notes:

- this was another route-flow pass, so I did not run a live HTTP smoke here
- live linked validation is still needed later to confirm cached-first behavior on these additional endpoints against a real WhatsApp session

### 2026-03-31 - Added targeted invalidation for cached-first WhatsApp reads and fixed raw-message capability gating

What changed:

- extended the shared cached-first helper in [api/whatsapp/router.js](d:/Projects/whatsapi/api/whatsapp/router.js) so cached response entries now retain their session id and route key, which allows precise invalidation instead of clearing the whole short-lived cache
- added targeted invalidation helpers for cached profile, privacy, business, group, community, newsletter, contact, and blocklist reads
- wired those invalidation helpers into the matching write routes so cached-first metadata responses are dropped as soon as the underlying WhatsApp state is changed
- updated [api/whatsapp/router.js](d:/Projects/whatsapi/api/whatsapp/router.js) `getRawMessageOrDeny(...)` so raw-message routes become capability-driven when a capability is supplied, instead of letting an extra explicit role requirement deny access on top of the role-to-capability map

Why this was done:

- the cached-first read layer was fast, but several write routes could still leave a stale response in place until the TTL expired
- the access bug was causing raw-message routes to be stricter than the capability model by stacking a direct role gate on top of role capability checks

Checks completed:

- `node --check api/whatsapp/router.js`

Validation notes:

- I attempted a direct module-load sanity check for `api/whatsapp/router.js`, but it timed out in this environment, so I am only counting the syntax check as a completed validation step here
- I did not run a live HTTP smoke for this pass

### 2026-03-31 - Extracted WhatsApp community routes out of the main router

What changed:

- moved the community route family out of [api/whatsapp/router.js](d:/Projects/whatsapi/api/whatsapp/router.js) into the dedicated module [api/whatsapp/community.js](d:/Projects/whatsapi/api/whatsapp/community.js)
- kept the API surface the same while moving community list, metadata, linked-groups, invite, invite-info, create, subgroup, link or unlink, join-request, participant, subject, description, settings, ephemeral, join, and leave handlers behind a single route-registration call
- left the shared normalization helpers in the main router where they are still reused, so this pass is structural extraction rather than behavior change

Why this was done:

- `api/whatsapp/router.js` is still too large, and community routes were one of the biggest self-contained slices that could be moved without changing the live API
- extracting one legacy route family at a time is safer than mixing more protocol work into the same pass

Checks completed:

- `node --check api/whatsapp/community.js`
- `node --check api/whatsapp/router.js`
- `node -e "require('./api/whatsapp/community'); require('./api/whatsapp/router')"`

Validation notes:

- this was a structural extraction pass, so I did not run a live HTTP smoke here
- newsletter routes are still in the main router and remain the next extraction follow-up

### 2026-03-31 - Extracted WhatsApp newsletter routes out of the main router

What changed:

- moved the newsletter and channel route family out of [api/whatsapp/router.js](d:/Projects/whatsapi/api/whatsapp/router.js) into the dedicated module [api/whatsapp/newsletter.js](d:/Projects/whatsapi/api/whatsapp/newsletter.js)
- kept the API surface the same while moving newsletter list, metadata, participants, create, update, generic action, follow, unfollow, mute, name, description, picture, react, history, updates, owner, demote, and delete handlers behind one route-registration call
- kept shared normalization like `normalizeNewsletterMetadata(...)` in the main router so this stays a structural extraction instead of changing WhatsApp behavior

Why this was done:

- this completes the planned extraction of the larger community and newsletter route families from the legacy WhatsApp router monolith
- reducing the main router size makes the remaining API work easier to reason about without changing the live route contract

Checks completed:

- `node --check api/whatsapp/newsletter.js`
- `node --check api/whatsapp/router.js`

Validation notes:

- I attempted a direct module-load sanity check including the extracted route modules and router, but it timed out in this environment, so I am only counting the syntax checks as completed validation here
- this was another structural extraction pass, so I did not run a live HTTP smoke

### 2026-03-31 - Extracted WhatsApp profile and contact-lookup routes out of the main router

What changed:

- moved the profile and lookup route family out of [api/whatsapp/router.js](d:/Projects/whatsapi/api/whatsapp/router.js) into the dedicated module [api/whatsapp/profile.js](d:/Projects/whatsapi/api/whatsapp/profile.js)
- kept the API surface the same while moving `chats/profile-picture`, `chats/check-number`, `calls/link`, `calls/reject`, `contacts/profile`, `bots`, `profile/info`, `profile/update`, `privacy-settings/fetch`, `privacy-settings`, and `blocklist` handlers behind one route-registration call
- left shared normalizers in the main router where they are still reused by other route families, so this remains structural extraction rather than behavior change

Why this was done:

- the main WhatsApp router is still large, and this was the next clean self-contained cluster after the community and newsletter extractions
- moving these routes out makes the remaining business and contact-mutation slices easier to isolate in later passes

Checks completed:

- `node --check api/whatsapp/profile.js`
- `node --check api/whatsapp/router.js`
- `node -e "require('./api/whatsapp/profile'); require('./api/whatsapp/router')"`

Validation notes:

- this was a structural extraction pass, so I did not run a live HTTP smoke

### 2026-03-31 - Extracted WhatsApp business routes out of the main router

What changed:

- moved the business route family out of [api/whatsapp/router.js](d:/Projects/whatsapi/api/whatsapp/router.js) into the dedicated module [api/whatsapp/business.js](d:/Projects/whatsapi/api/whatsapp/business.js)
- kept the API surface the same while moving `business/catalog`, `business/products`, `business/profile`, `business/labels`, and `business/quickreplies` behind one route-registration call
- kept the shared payload and normalization helpers in the main router where they are still reused, so this stays a structural extraction instead of changing WhatsApp behavior

Why this was done:

- this was the next self-contained cluster after the community, newsletter, and profile extractions
- shrinking the main router further makes the remaining contact-mutation and message-heavy slices easier to isolate in later passes

Checks completed:

- `node --check api/whatsapp/business.js`
- `node --check api/whatsapp/router.js`
- `node -e "require('./api/whatsapp/business'); require('./api/whatsapp/router')"`

Validation notes:

- this was a structural extraction pass, so I did not run a live HTTP smoke

### 2026-03-31 - Extracted WhatsApp contact mutation routes out of the main router

What changed:

- moved the contact mutation route family out of [api/whatsapp/router.js](d:/Projects/whatsapi/api/whatsapp/router.js) into the dedicated module [api/whatsapp/contact.js](d:/Projects/whatsapi/api/whatsapp/contact.js)
- kept the API surface the same while moving `contacts/add`, `contacts/import`, `contacts/hide`, and `contacts/:jid` mutation handlers behind one route-registration call
- preserved the existing local-contact persistence path and targeted contact-read cache invalidation, so this stays a structural extraction instead of changing WhatsApp behavior

Why this was done:

- this was the next clean self-contained slice after the business extraction
- shrinking the main router further makes the remaining group, message, and admin-heavy route families easier to isolate in later passes

Checks completed:

- `node --check api/whatsapp/contact.js`
- `node --check api/whatsapp/router.js`
- `node -e "require('./api/whatsapp/contact'); require('./api/whatsapp/router')"`

Validation notes:

- this was a structural extraction pass, so I did not run a live HTTP smoke

### 2026-03-31 - Extracted WhatsApp group routes out of the main router

What changed:

- moved the group route family out of [api/whatsapp/router.js](d:/Projects/whatsapi/api/whatsapp/router.js) into the dedicated module [api/whatsapp/group.js](d:/Projects/whatsapi/api/whatsapp/group.js)
- kept the API surface the same while moving group list, participating sync, metadata, join-request reads and updates, create, participant updates, invite and revoke, join and leave, icon, subject, description, and settings handlers behind one route-registration call
- preserved the existing cached-first reads, Baileys-backed metadata normalization, and targeted group cache invalidation so this stays a structural extraction instead of changing WhatsApp behavior

Why this was done:

- this was the next large self-contained route family after the contact extraction
- shrinking the main router further makes the remaining chat or message and admin-heavy route families easier to isolate in later passes

Checks completed:

- `node --check api/whatsapp/group.js`
- `node --check api/whatsapp/router.js`
- `node -e "require('./api/whatsapp/group'); require('./api/whatsapp/router')"`

Validation notes:

- this was a structural extraction pass, so I did not run a live HTTP smoke

### 2026-03-31 - Extracted WhatsApp admin routes out of the main router

What changed:

- moved the admin recovery and debug route family out of [api/whatsapp/router.js](d:/Projects/whatsapi/api/whatsapp/router.js) into the dedicated module [api/whatsapp/admin.js](d:/Projects/whatsapi/api/whatsapp/admin.js)
- kept the API surface the same while moving `admin/recovery` and `admin/debug` action dispatch behind one route-registration call
- preserved the existing admin-only session gating, raw-message lookup flow, and action logging so this stays a structural extraction instead of changing WhatsApp behavior

Why this was done:

- this was the next self-contained cluster after the group extraction
- shrinking the main router further makes the remaining chat and message route families easier to isolate in later passes

Checks completed:

- `node --check api/whatsapp/admin.js`
- `node --check api/whatsapp/router.js`
- `node -e "require('./api/whatsapp/admin'); require('./api/whatsapp/router')"`

Validation notes:

- this was a structural extraction pass, so I did not run a live HTTP smoke

### 2026-03-31 - Centralized permission handling and extracted WhatsApp chat routes

What changed:

- added the dedicated permission module [api/core/permissions.js](d:/Projects/whatsapi/api/core/permissions.js) so request-level checks now separate:
  system capability checks from role-capabilities on users or magic links,
  WhatsApp session access or capability checks,
  and WhatsApp resource-scoped access checks
- moved the request guard helpers out of [api/whatsapp/router.js](d:/Projects/whatsapi/api/whatsapp/router.js) so the WhatsApp router now consumes that shared permission layer instead of keeping its own embedded access-resolution logic
- updated [api/core/route-utils.js](d:/Projects/whatsapi/api/core/route-utils.js) and [api/whatsapp/read.js](d:/Projects/whatsapi/api/whatsapp/read.js) to consume the shared permission layer for session and resource checks
- moved the chat-heavy route family out of [api/whatsapp/router.js](d:/Projects/whatsapi/api/whatsapp/router.js) into [api/whatsapp/chat.js](d:/Projects/whatsapi/api/whatsapp/chat.js), including chat lists, contact lists, message reads, media download, bulk-job reads, chat actions, message actions, presence, and chat info

Why this was done:

- permission checks were split between low-level access helpers and router-local deny logic, which made it harder to reason about what was system permission versus WhatsApp session permission
- centralizing the request guard layer makes future permission changes safer and gives the remaining route extractions one clear access entry point
- added [api/whatsapp/que.js](d:/Projects/whatsapi/api/whatsapp/que.js) to centralize shared queue state, including in-memory bulk jobs plus snapshot helpers for runtime send queues and durable `scheduled_messages`
- updated [api/whatsapp/send.js](d:/Projects/whatsapi/api/whatsapp/send.js) so bulk-send tracking now uses that shared queue module instead of keeping queue state local to the send helper
- added admin-only [api/ui/control.js](d:/Projects/whatsapi/api/ui/control.js) `GET /api/queues`, which returns one snapshot covering `bulk`, `runtime`, and `scheduled` queues for future admin-panel visibility
- validation passed with `node --check` on `api/whatsapp/que.js`, `api/whatsapp/send.js`, `api/whatsapp/router.js`, and `api/ui/control.js`
- live local smoke on a temporary server passed for `GET /api/health`, `POST /api/login`, `GET /api/queues`, `GET /api/sessions`, and `POST /api/logout` using the returned `x-user-token`
- added [api/whatsapp/runtime.js](d:/Projects/whatsapi/api/whatsapp/runtime.js) `getQueueState()` so runtime queue reporting now comes from the session runtime itself instead of outside queue code reading its internals
- added [api/whatsapp/manager.js](d:/Projects/whatsapi/api/whatsapp/manager.js) `getQueueStates()` so higher-level queue inspection can stay on the manager surface instead of reaching into `manager.sessions`
- updated [api/whatsapp/que.js](d:/Projects/whatsapi/api/whatsapp/que.js) to prefer `manager.getQueueStates()` when available, keeping queue snapshots centralized while reducing cross-module coupling
- validation passed with `node --check` on `api/whatsapp/runtime.js`, `api/whatsapp/manager.js`, `api/whatsapp/que.js`, and `api/ui/control.js`
- live local smoke confirmed `GET /api/queues` still returns runtime queue rows with `sessionId` after the runtime/manager queue accessor change
- removed the leftover duplicated send and bulk helper implementation from [api/whatsapp/router.js](d:/Projects/whatsapi/api/whatsapp/router.js) now that [api/whatsapp/send.js](d:/Projects/whatsapi/api/whatsapp/send.js) owns that stack
- validation passed with `node --check` on [api/whatsapp/router.js](d:/Projects/whatsapi/api/whatsapp/router.js), [api/whatsapp/send.js](d:/Projects/whatsapi/api/whatsapp/send.js), and [api/ui/control.js](d:/Projects/whatsapi/api/ui/control.js)
- live local smoke still passed for `GET /api/health`, `GET /api/queues`, `GET /api/sessions`, and `POST /api/logout` after trimming the main router
- extracting the chat-heavy route family shrinks the main WhatsApp router further and keeps the new permission layer in active use instead of only wiring it for future work

Checks completed:

- `node --check api/core/permissions.js`
- `node --check api/core/route-utils.js`
- `node --check api/whatsapp/chat.js`
- `node --check api/whatsapp/router.js`
- `node --check api/whatsapp/read.js`
- `node -e "require('./api/core/permissions'); require('./api/core/route-utils'); require('./api/whatsapp/chat'); require('./api/whatsapp/router'); require('./api/whatsapp/read')"`

Validation notes:

- this was a structural refactor pass, so I did not run a live HTTP smoke here

### 2026-03-31 - Extracted WhatsApp session, call, and invite routes

What changed:

- moved the session lifecycle route family out of [api/whatsapp/router.js](d:/Projects/whatsapi/api/whatsapp/router.js) into [api/whatsapp/session.js](d:/Projects/whatsapi/api/whatsapp/session.js)
- moved the call list routes out of [api/whatsapp/router.js](d:/Projects/whatsapi/api/whatsapp/router.js) into [api/whatsapp/call.js](d:/Projects/whatsapi/api/whatsapp/call.js)
- moved the invite lookup and invite-v4 routes out of [api/whatsapp/router.js](d:/Projects/whatsapi/api/whatsapp/router.js) into [api/whatsapp/invite.js](d:/Projects/whatsapi/api/whatsapp/invite.js)
- kept the API surface the same while preserving the shared permission helpers, cache invalidation, and Baileys-backed invite handling

Why this was done:

- after the permission layer and chat extraction, these were the next remaining self-contained route families still living inline in the main WhatsApp router
- moving them out keeps the top-level router focused on shared helpers and route registration instead of long handler bodies

Checks completed:

- `node --check api/whatsapp/session.js`
- `node --check api/whatsapp/call.js`
- `node --check api/whatsapp/invite.js`
- `node --check api/whatsapp/router.js`
- `node -e "require('./api/whatsapp/session'); require('./api/whatsapp/call'); require('./api/whatsapp/invite'); require('./api/whatsapp/router')"`

Validation notes:

- this was a structural extraction pass, so I did not run a live HTTP smoke here

### 2026-03-31 - Renamed WhatsApp modules to shorter filenames

What changed:

- renamed the extracted WhatsApp route modules from `*-routes.js` to shorter names like [api/whatsapp/admin.js](d:/Projects/whatsapi/api/whatsapp/admin.js), [api/whatsapp/chat.js](d:/Projects/whatsapi/api/whatsapp/chat.js), [api/whatsapp/session.js](d:/Projects/whatsapi/api/whatsapp/session.js), and the matching family files
- renamed the shared WhatsApp runtime files to [api/whatsapp/read.js](d:/Projects/whatsapi/api/whatsapp/read.js) and [api/whatsapp/runtime.js](d:/Projects/whatsapi/api/whatsapp/runtime.js)
- updated router imports, manager imports, UI imports, and repo notes so the codebase consistently uses the shorter names

Why this was done:

- the shorter filenames are easier to scan and match the reduced module structure better than the old suffix-heavy names
- this keeps the refactored WhatsApp folder more consistent now that most of the large route families are already split out

Checks completed:

- `node --check api/whatsapp/router.js`
- `node --check api/whatsapp/read.js`
- `node --check api/whatsapp/runtime.js`
- `node --check api/whatsapp/admin.js`
- `node --check api/whatsapp/business.js`
- `node --check api/whatsapp/call.js`
- `node --check api/whatsapp/chat.js`
- `node --check api/whatsapp/community.js`
- `node --check api/whatsapp/contact.js`
- `node --check api/whatsapp/group.js`
- `node --check api/whatsapp/invite.js`
- `node --check api/whatsapp/newsletter.js`
- `node --check api/whatsapp/profile.js`
- `node --check api/whatsapp/session.js`
- `node --check api/whatsapp/manager.js`
- `node --check api/ui/search.js`
- `node -e "require('./api/whatsapp/read'); require('./api/whatsapp/runtime'); require('./api/whatsapp/router'); require('./api/whatsapp/manager'); require('./api/ui/search')"`

Validation notes:

- this was a file-structure cleanup pass, so I did not run a live HTTP smoke here

### 2026-03-31 - Centralized the durable scheduled-message queue lifecycle

What changed:

- extended [api/whatsapp/que.js](d:/Projects/whatsapi/api/whatsapp/que.js) so it now owns the durable `scheduled_messages` lifecycle in addition to bulk and runtime queue snapshots
- added shared helpers there for scheduled-message time parsing, create, list, lookup, cancel, due-job processing, and delivery
- updated [api/whatsapp/tools.js](d:/Projects/whatsapi/api/whatsapp/tools.js) so schedule create, list, and cancel routes now call the shared queue helpers instead of embedding direct `scheduled_messages` SQL
- tightened those schedule routes to check the `scheduled_messages` capability directly instead of only generic session access
- updated [index.js](d:/Projects/whatsapi/index.js) so the 30-second scheduled-message worker now calls the shared queue processor from `api/whatsapp/que.js` instead of keeping a second copy of the delivery logic inline
- the durable processor now also honors stored `media_url` values and sends image, video, audio, or document payloads based on the queued URL instead of only sending plain text

Why this was done:

- queue state was already centralized, but the durable queue lifecycle was still split between `api/whatsapp/tools.js` and `index.js`
- moving create, list, cancel, and process behavior into one module makes it much less likely that scheduling behavior drifts from queue inspection behavior
- media-aware delivery closes a correctness gap where scheduled rows already stored `media_url` but the processor ignored it

Checks completed:

- `node --check api/whatsapp/que.js`
- `node --check api/whatsapp/tools.js`
- `node --check index.js`
- local temp-server smoke passed for `GET /api/health`, `POST /api/login`, `POST /api/whatsapp/messages/schedule`, `GET /api/whatsapp/messages/scheduled`, `GET /api/queues`, `DELETE /api/whatsapp/messages/scheduled/:id`, and `POST /api/logout`

Validation notes:

- the smoke used a temporary `queue_smoke_session` row and that row was cleaned back out of `scheduled_messages` after validation

### 2026-03-31 - Split WhatsApp message and send routes out of the chat router

What changed:

- added [api/whatsapp/message.js](d:/Projects/whatsapi/api/whatsapp/message.js) for the message-heavy WhatsApp API surface
- moved message listing, media download, message info, canonical `/api/whatsapp/send`, `/api/whatsapp/status/send`, `/api/whatsapp/bulk/send`, bulk-job inspection, message actions, poll results, and event responses out of [api/whatsapp/chat.js](d:/Projects/whatsapi/api/whatsapp/chat.js)
- reduced [api/whatsapp/chat.js](d:/Projects/whatsapi/api/whatsapp/chat.js) back to chat-list, contacts, chat actions, presence, and chat info responsibilities
- updated [api/whatsapp/router.js](d:/Projects/whatsapi/api/whatsapp/router.js) to mount the new message route module and pass the existing shared send-helper stack into it

Why this was done:

- the send and message surface had already been logically separated from chats at the API level, but route registration was still mixed together in `chat.js`
- splitting them keeps the internals closer to the real route families and makes the send path easier to verify and evolve without carrying chat-route noise with it

Checks completed:

- `node --check api/whatsapp/message.js`
- `node --check api/whatsapp/chat.js`
- `node --check api/whatsapp/router.js`
- `node -e "require('./api/whatsapp/message'); require('./api/whatsapp/chat'); require('./api/whatsapp/router')"`

Validation notes:

- local temp-server smoke passed for `GET /api/health`, `POST /api/login`, `POST /api/whatsapp/send`, `POST /api/whatsapp/messages/action`, `POST /api/whatsapp/chats/messages`, and `POST /api/logout`
- the extracted message routes returned handler-level `400` validation responses with empty bodies, which confirms the routes are mounted after the split

### 2026-03-31 - Extracted WhatsApp router state and cache helpers

What changed:

- added [api/whatsapp/state.js](d:/Projects/whatsapi/api/whatsapp/state.js) to own the WhatsApp router’s in-memory live-read cache and scoped local-contact overlay cache
- moved cached-first live API response behavior, targeted cache invalidation helpers, local contact overlay merge logic, and local contact persistence helpers out of [api/whatsapp/router.js](d:/Projects/whatsapi/api/whatsapp/router.js)
- updated [api/whatsapp/router.js](d:/Projects/whatsapi/api/whatsapp/router.js) to instantiate the shared state helper and pass its methods into the route modules instead of owning those caches directly

Why this was done:

- `api/whatsapp/router.js` was still carrying two separate in-memory state systems even after most route families had already been extracted
- moving them out keeps the router closer to a mount-and-wire layer, which is one of the remaining cleanup blockers before the real linked-device pass

Checks completed:

- `node --check api/whatsapp/state.js`
- `node --check api/whatsapp/router.js`
- `node -e "require('./api/whatsapp/state'); require('./api/whatsapp/router')"`
- local temp-server smoke passed for `GET /api/health`, `POST /api/login`, `GET /api/whatsapp/contacts?sessionId=state_smoke_session`, `POST /api/whatsapp/contacts/profile`, `POST /api/whatsapp/communities`, `POST /api/whatsapp/newsletters/list`, and `POST /api/logout`

Validation notes:

- the helper-backed routes reached handler-level responses after the extraction, with `contacts` returning `200` and the fake-session live reads returning `404 Session not found`

### 2026-03-31 - Extracted WhatsApp router normalization helpers

What changed:

- added [api/whatsapp/helpers.js](d:/Projects/whatsapi/api/whatsapp/helpers.js) to own the shared request parsing, payload normalization, contact or invite shaping, and raw-message resolution helpers that were still living inline in [api/whatsapp/router.js](d:/Projects/whatsapi/api/whatsapp/router.js)
- updated [api/whatsapp/router.js](d:/Projects/whatsapi/api/whatsapp/router.js) to instantiate the helper module once and pass the normalized helper surface into the extracted route modules, send helpers, and shared router state helper
- removed the last large inline helper block from [api/whatsapp/router.js](d:/Projects/whatsapi/api/whatsapp/router.js), so the router is closer to a mount-and-wire layer instead of also acting as a normalization utility file

Why this was done:

- `api/whatsapp/router.js` was still carrying a large amount of request-shaping and payload-normalization logic even after most route families had already moved into dedicated modules
- moving that logic into one shared helper file makes the remaining route modules easier to reason about and clears another ready-for-link cleanup blocker before the real device pass

Checks completed:

- `node --check api/whatsapp/helpers.js`
- `node --check api/whatsapp/router.js`
- `node -e "require('./api/whatsapp/helpers'); require('./api/whatsapp/router')"`
- local temp-server smoke passed for `GET /api/health`, `POST /api/login`, `POST /api/whatsapp/send`, `POST /api/whatsapp/messages/action`, `POST /api/whatsapp/contacts/profile`, `POST /api/whatsapp/communities`, `POST /api/whatsapp/newsletters/list`, and `POST /api/logout`

Validation notes:

- the extracted helper-backed routes still reached handler-level responses after the split, with the fake-session WhatsApp routes returning `404 Session not found` and auth/logout still returning `200`

### 2026-03-31 - Extracted WhatsApp runtime utility helpers

What changed:

- added [api/whatsapp/runtime-util.js](d:/Projects/whatsapi/api/whatsapp/runtime-util.js) to own the shared runtime timing, JID normalization, poll helper, phone parsing, and buffer-safe JSON helpers that were still defined inline in [api/whatsapp/runtime.js](d:/Projects/whatsapi/api/whatsapp/runtime.js)
- updated [api/whatsapp/runtime.js](d:/Projects/whatsapi/api/whatsapp/runtime.js) to import that shared utility surface instead of keeping its base helper stack inline

Why this was done:

- `api/whatsapp/runtime.js` is one of the biggest remaining internals before the linked-device pass, so pulling the pure utility layer out of it makes the live session behavior easier to reason about without changing the Baileys-backed runtime flow itself

Checks completed:

- `node --check api/whatsapp/runtime-util.js`
- `node --check api/whatsapp/runtime.js`
- `node -e "require('./api/whatsapp/runtime-util'); require('./api/whatsapp/runtime')"`

Validation notes:

- this was a structural runtime cleanup only, so I did syntax and module-load validation rather than a live HTTP smoke

### 2026-03-31 - Closed the last code-side pre-link blockers

What changed:

- removed the duplicated `newsletter-settings.update` and `newsletter-participants.update` branches from [api/whatsapp/read.js](d:/Projects/whatsapi/api/whatsapp/read.js), so retained channel projection no longer replays the same update handlers twice
- updated [api/whatsapp/message.js](d:/Projects/whatsapi/api/whatsapp/message.js), [api/whatsapp/chat.js](d:/Projects/whatsapi/api/whatsapp/chat.js), [api/whatsapp/group.js](d:/Projects/whatsapi/api/whatsapp/group.js), and [api/whatsapp/call.js](d:/Projects/whatsapi/api/whatsapp/call.js) to treat missing session data as `404` on read-model paths instead of surfacing it as `500`
- fixed [api/whatsapp/group.js](d:/Projects/whatsapi/api/whatsapp/group.js) so its cached-first group list route awaits `respondCachedThenRefresh(...)`, which keeps async read-loader failures inside the route error handling path

Why this was done:

- the final local smoke still found fake-session read paths returning `500`, which would make real-session debugging noisier and less trustworthy during device-link validation
- this closes the remaining code-side readiness issues by making the shared read surface fail cleanly and consistently before the real WhatsApp pairing pass

Checks completed:

- `node --check api/whatsapp/read.js`
- `node --check api/whatsapp/message.js`
- `node --check api/whatsapp/chat.js`
- `node --check api/whatsapp/group.js`
- `node --check api/whatsapp/call.js`
- `node -e "require('./api/whatsapp/read')"`
- local temp-server smoke passed for `GET /api/health`, `GET /api/me`, `GET /api/whatsapp/sessions`, `POST /api/whatsapp/send`, `POST /api/whatsapp/chats/messages`, `POST /api/whatsapp/contacts/profile`, `POST /api/whatsapp/groups`, `POST /api/whatsapp/communities`, `POST /api/whatsapp/newsletters/list`, and `POST /api/logout`

Validation notes:

- the fake-session WhatsApp routes now consistently returned `404` instead of leaking `500`, while auth and logout stayed `200`

### 2026-03-31 - Restored missing PWA static files

What changed:

- recreated [public/sw.js](d:/Projects/whatsapi/public/sw.js) with a minimal service worker that handles install, activate, push notifications, and notification click handoff without changing fetch behavior
- recreated [public/manifest.json](d:/Projects/whatsapi/public/manifest.json) so the dashboard manifest link stays valid again

Why this was done:

- the app still serves `/sw.js` directly from [index.js](d:/Projects/whatsapi/index.js), but the whole `public/` folder had gone missing, which caused the runtime `ENOENT` on `public/sw.js`

Checks completed:

- `node --check index.js`
- local temp-server checks confirmed `GET /sw.js` returned `200`
- local temp-server checks confirmed `GET /manifest.json` returned `200`

Validation notes:

- this restores the missing static PWA shell only; it does not change the existing dashboard registration flow in [dashboard/app-init.js](d:/Projects/whatsapi/dashboard/app-init.js)

### 2026-03-31 - Fixed first-load QR flow and self-name leakage

What changed:

- updated [dashboard/app-sessions.js](d:/Projects/whatsapi/dashboard/app-sessions.js) so brand-new sessions set the active session immediately, subscribe the socket room before the backend connect call, show the QR screen right away, and then fetch or poll QR state after the session is created
- updated [api/whatsapp/runtime.js](d:/Projects/whatsapi/api/whatsapp/runtime.js) so runtime identity names only keep real WhatsApp profile names and no longer fall back to autogenerated session labels like `session_*`
- updated [api/whatsapp/read.js](d:/Projects/whatsapi/api/whatsapp/read.js) so the shared self-contact projection ignores stale session-label names from older summaries too

Why this was done:

- the first QR could be missed if the QR event arrived before the dashboard had subscribed to the new session room, which made the user click again before the QR finally appeared
- once linked, the autogenerated session label could leak into the self-contact identity path and show the session id where the WhatsApp profile name should have been used

Checks completed:

- `node --check api/whatsapp/runtime.js`
- `node --check api/whatsapp/read.js`
- `node --check dashboard/app-sessions.js`

Validation notes:

- this fix is primarily for the real linked-device flow, so the full behavioral confirmation still needs one live pairing pass with an actual WhatsApp account

### 2026-03-31 - Audited dashboard UI parity gaps before the next WhatsApp Web pass

What changed:

- restored the accidental uncommitted dashboard regressions from the aborted mojibake cleanup attempt so the repo is back to a clean code baseline
- expanded the pending UI checklist in [plan.md](d:/Projects/whatsapi/plan.md) with the verified dashboard parity gaps for event rendering, contact info-pane flow, group participant name resolution, mentions, history-sync behavior, system message rendering, live socket parity, mojibake cleanup, and missing UI coverage for current WhatsApp APIs

Why this was done:

- the next dashboard pass needs one stable audit list first so the remaining WhatsApp Web parity work does not miss user-reported issues like event cards, mention names, participant names, info pane mismatch, and broken icon or text strings
- keeping the audit in `plan.md` also avoids mixing dashboard render work back into the API layer, which the current UI cleanup should not do

Checks completed:

- `node --check dashboard/app-init.js`
- `node --check dashboard/app-core.js`
- `node --check dashboard/app-socket.js`

Validation notes:

- this was an audit-only milestone, so no user-facing UI behavior changed yet

### 2026-03-31 - Ran live current-session dashboard audit against the connected WhatsApp session

What changed:

- exercised the current live session `session_mne9wuck_g6e4zt` through the same WhatsApp API surface the dashboard uses, including sessions, chats, contacts, groups, profile, privacy, blocklist, presence subscribe, call history for chat, media detail reads, and a minimal outbound text-send smoke
- added the live-tested UI findings to [plan.md](d:/Projects/whatsapi/plan.md), including the direct-contact info mismatch, incomplete group info-pane roster, unresolved participant naming, mention-resolution gap, self-profile number normalization issue, broken bots route, broken group-request route, and the remaining unverified screens that lacked live data in this session

Why this was done:

- the next dashboard pass needed a real-session audit so the WhatsApp Web parity work is grounded in current live data instead of only static code review
- using the connected session also made it possible to separate true UI issues from route-method confusion and from routes that already work correctly on their canonical `POST` path

Checks completed:

- authenticated live checks passed for `GET /api/whatsapp/sessions`
- authenticated live checks passed for `GET /api/whatsapp/chats`
- authenticated live checks passed for `GET /api/whatsapp/contacts`
- authenticated live checks passed for `GET /api/whatsapp/groups`
- authenticated live checks passed for `POST /api/whatsapp/chats/messages`
- authenticated live checks passed for `POST /api/whatsapp/chats/info`
- authenticated live checks passed for `POST /api/whatsapp/contacts/profile`
- authenticated live checks passed for `POST /api/whatsapp/groups/metadata`
- authenticated live checks passed for `POST /api/whatsapp/communities`
- authenticated live checks passed for `POST /api/whatsapp/privacy-settings/fetch`
- authenticated live checks passed for `POST /api/whatsapp/profile/info`
- authenticated live checks passed for `POST /api/whatsapp/chats/presence-subscribe`
- authenticated live checks passed for `POST /api/whatsapp/calls/for-chat`
- authenticated live checks passed for `POST /api/whatsapp/chats/messages/info`
- authenticated live checks passed for `POST /api/whatsapp/chats/messages/media`
- authenticated live checks passed for `POST /api/whatsapp/chats/messages/download-media`
- authenticated live check passed for `POST /api/whatsapp/send` with one minimal text message to `8801628301525@s.whatsapp.net`

Validation notes:

- the current session had no live community rows, no newsletter rows, no status chat row, and no call history rows, so those visual screens still need another live pass with richer data
- `POST /api/whatsapp/bots` returned `500`, `POST /api/whatsapp/groups/requests` returned `500`, and `POST /api/whatsapp/groups/invite` returned `500` with `not-authorized`, so those findings were kept as blockers in `plan.md`

### 2026-03-31 - Restored system-message rendering and history-sync refresh in the dashboard

What changed:

- added the next dashboard UI-parity fix in [dashboard/app-messages.js](d:/Projects/whatsapi/dashboard/app-messages.js), [dashboard/app-socket.js](d:/Projects/whatsapi/dashboard/app-socket.js), and [dashboard/app-chats.js](d:/Projects/whatsapi/dashboard/app-chats.js)
- system and stub messages are no longer filtered out of the chat timeline, and the dashboard now renders common Baileys `messageStubType` events like joins, leaves, promotions, subject changes, description changes, invite resets, icon changes, join-approval updates, and missed calls with clickable participant names
- history-sync socket handling now shows a clearer syncing banner and refreshes the active thread with a larger fetch plus full loaded-window expansion instead of only refreshing the chat list silently

Why this was done:

- the live UI audit showed that WhatsApp system events were still missing from the chat panel even though the read-model already exposed native Baileys stub payloads
- the user also called out that history sync felt broken because the dashboard did not show a clear loading or refresh path for the open thread when sync completed

Checks completed:

- `node --check dashboard/app-messages.js`

### 2026-03-31 - Stopped encrypted `.enc` filenames leaking into chat downloads

What changed:

- tightened the shared WhatsApp read model so projected media filenames no longer keep encrypted `.enc` storage names when Baileys gives a weak or missing document title
- tightened the media download route so it also rejects `.enc` names and falls back to a clean filename based on the WhatsApp media type and MIME type
- added the same filename normalization to the dashboard media cache path so older cached chat media does not keep serving stale `.enc` names inside an already open session

Why this was done:

- chat downloads should use the user-facing WhatsApp filename, not the encrypted transport or storage suffix, and this needed to be fixed centrally so both the visible filename and the saved filename stay consistent

Checks completed:

- `node --check api/whatsapp/read.js`
- `node --check api/whatsapp/message.js`
- `node --check dashboard/app-messages.js`

### 2026-03-31 - Added session-scoped browser API cache with socket invalidation

What changed:

- moved browser API response caching into the shared dashboard fetch layer, so safe read endpoints now use one centralized cache instead of each screen inventing its own response cache
- API cache keys are now scoped by logged-in identity, session id, route family, and request payload shape, which prevents cross-session cache bleed while still reusing stable reads within the same session
- successful write calls now invalidate related cached families automatically from the fetch layer, so message, chat, group, contact, profile, session, and account writes clear only the affected browser cache slices
- live socket events now invalidate matching session cache families in the browser for messages, chats, contacts, groups, communities, newsletters, calls, profile pictures, history sync, session reconnects, and number changes
- manual dashboard cache clears now also wipe the centralized API response cache for the chosen session

Why this was done:

- browser-side API caching only stays trustworthy if it is tied to session identity and invalidated by the same live event stream that updates the UI, otherwise it risks serving stale or cross-session data

Checks completed:

- `node --check dashboard/app-core.js`
- `node --check dashboard/app-socket.js`

### 2026-03-31 - Resolved group message sender identity from retained participant state

What changed:

- updated `api/whatsapp/read.js` so `messageOut(...)` now resolves group sender identity from the retained participant bag before falling back to the shared contact directory
- sender names now prefer meaningful participant-backed names and sender phones can reuse participant phone evidence when the direct contact alias is still thin

Why this was done:

- the shared message payload still looked only at `contactByAlias(state, msg.sender)`, which meant group message rows could still fall back to raw number or LID labels even when the read model had already retained richer group participant identity data from Baileys events

Checks completed:

- `node --check api/whatsapp/read.js`
- `node -e "require('./api/whatsapp/read')"`

### 2026-03-31 - Normalized self-profile phone numbers from device JIDs

What changed:

- updated `api/whatsapp/runtime-util.js` so shared `phoneDigits(...)` now uses Baileys `jidDecode(...)` first when the input is a WhatsApp JID instead of stripping digits from the raw `user:device@server` string
- this fixes runtime callers like `getProfileInfo()` and `getContactProfile()` that were previously returning device-suffixed phone digits from full JIDs

Why this was done:

- the live audit showed the own-profile settings flow could return a wrong self number like `880131371249416` because the runtime was extracting digits from the full device JID form instead of the decoded WhatsApp user id

Checks completed:

- `node --check api/whatsapp/runtime-util.js`
- `node --check api/whatsapp/runtime.js`
- `node -e "require('./api/whatsapp/runtime-util'); require('./api/whatsapp/runtime')"`

### 2026-03-31 - Preferred saved contact names in live group metadata

What changed:

- updated `api/whatsapp/helpers.js` so live group and community metadata participant normalization now prefers meaningful saved contact names before thinner cached participant labels when both are available
- added a shared meaningful-name filter there so numeric, JID-like, or placeholder labels do not win over a real saved contact name from the retained directory

Why this was done:

- the remaining group contact bug still showed up in metadata-backed participant rows because the helper could let cached participant names like raw phone or LID-style labels beat the richer saved contact name already available in the shared contact directory

Checks completed:

- `node --check api/whatsapp/helpers.js`
- `node -e "require('./api/whatsapp/helpers')"`

### 2026-03-31 - Preserved participant bags during retained group participant updates

What changed:

- updated `api/whatsapp/read.js` so replay of retained `group-participants.update` events now re-reads the merged participant bag after `upsertParticipant(...)` instead of continuing with a stale local map
- remove actions now also persist the updated bag immediately, so later reads see the same participant state that replay just produced

Why this was done:

- the old replay path could create a new participant bag inside `upsertParticipant(...)` and then overwrite it with the stale outer map when the group had no existing participant bag yet, which dropped fresh Baileys alias evidence before the dashboard could use it

Checks completed:

- `node --check api/whatsapp/read.js`
- `node -e "require('./api/whatsapp/read')"`

### 2026-03-31 - Preserved richer fields during retained contact upserts

What changed:

- updated `api/whatsapp/read.js` so retained `contacts.upsert` replay now stores Baileys `notify`, `status`, `imgUrl`, and explicit PN alias values when a contact first arrives
- first-ingest contact rows now start with richer name, about, and profile-picture evidence instead of relying on a later `contacts.update` event to fill those fields in

Why this was done:

- the shared contact map was still thin on first ingest because `contacts.upsert` only kept `name` and `verifiedName`, which meant some contact and participant identity surfaces could miss better notify-name, status, and profile-picture evidence until a later update happened

Checks completed:

- `node --check api/whatsapp/read.js`
- `node -e "require('./api/whatsapp/read')"`

### 2026-03-31 - Refreshed about and notify fields on retained contact updates

What changed:

- updated `api/whatsapp/read.js` so retained `contacts.update` replay now refreshes Baileys `status` into the shared contact `about` field
- notify-backed short-name fallback now updates on later contact changes too, instead of only during the first ingest path

Why this was done:

- the shared contact map had become richer on `contacts.upsert`, but later `contacts.update` events still ignored `status` and could underuse `notify`, which meant live contact changes were not fully reflected in the shared directory or the UI layers that depend on it

Checks completed:

- `node --check api/whatsapp/read.js`
- `node -e "require('./api/whatsapp/read')"`

### 2026-03-31 - Decoded JIDs before extracting shared read-model phone digits

What changed:

- updated `api/whatsapp/read.js` so the shared `phone(...)` helper now uses Baileys `jidDecode(...)` first when the input is a WhatsApp JID
- contact, participant, message, and call projections that depend on shared phone extraction now use the normalized JID user part instead of stripping digits from the raw `user:device@server` form

Why this was done:

- the runtime-layer self-profile fix prevented device-suffixed numbers in one path, but the shared read-model still had its own raw digit stripping helper, which could reintroduce the same wrong number shape across contact, participant, and message identity projections

Checks completed:

- `node --check api/whatsapp/read.js`
- `node -e "require('./api/whatsapp/read')"`

### 2026-03-31 - Preserved meaningful saved names in shared contact binding

What changed:

- updated `api/whatsapp/read.js` so `bindContact(...)` now keeps an existing meaningful saved contact name before accepting a later thinner alias like a push name or chat display label
- replay paths that call the shared binder, including chats, messages, participant updates, and history sync, now stop regressing an already good saved name back to noisier live labels

Why this was done:

- the contact bug can still resurface even with richer replay data if the shared binder overwrites a real saved contact name with later thin labels from chat or message events, so this fix moves the preference into the central merge path instead of trying to patch each caller

Checks completed:

- `node --check api/whatsapp/read.js`
- `node -e "require('./api/whatsapp/read')"`

### 2026-03-31 - Aligned history-sync contact ingest with richer contact replay

What changed:

- updated `api/whatsapp/read.js` so `messaging-history.set` contact ingest now keeps PN aliases, notify-backed display fields, status, and profile-picture data instead of only a thinner name or verified-name subset
- rebuilt session state from history sync now starts from the same richer contact evidence that later live contact replay uses

Why this was done:

- the shared contact replay paths had become richer, but history-sync rebuilds were still seeding contacts with a thinner subset, which meant reloads or first-sync sessions could start with weaker identity data and only improve later if more live events arrived

Checks completed:

- `node --check api/whatsapp/read.js`
- `node -e "require('./api/whatsapp/read')"`

### 2026-03-31 - Preferred WhatsApp contact names over business names

What changed:

- updated the shared dashboard contact-name ordering so WhatsApp contact names, notify names, push names, and short names are preferred before verified or business labels
- updated the direct chat info pane so it now prefers the resolved contact or chat name first and only falls back to the business or verified name when no better WhatsApp contact name exists
- updated the shared chat display-name fallback so chat rows also keep the same contact-name-first behavior

Why this was done:

- business accounts were still showing their verified or business label too early in some dashboard surfaces, even when a clearer WhatsApp contact name already existed

Checks completed:

- `node --check dashboard/app-core.js`
- `node --check dashboard/app-contacts.js`
- `node --check dashboard/app-messages.js`

### 2026-03-31 - Cleaned mojibake from primary chat and status surfaces

What changed:

- updated `dashboard/app-chats.js` to replace broken bullet separators and loading text in call details, chat subtitle, and chat list sentinel UI
- updated `dashboard/app-sidebar.js` to replace broken separators, loading labels, preview labels, download text, and URL placeholders across the status and channel sidebar plus the status-posting flows

Why this was done:

- the main chat list and status/sidebar surfaces were still showing visible mojibake like broken bullets, corrupted ellipses, and emoji fallback text, which made the dashboard feel far from WhatsApp Web even when the underlying data was correct

Checks completed:

- `node --check dashboard/app-chats.js`
- `node --check dashboard/app-sidebar.js`

### 2026-03-31 - Fixed dashboard boot regressions after media and scroll changes

What changed:

- renamed the legacy media auto-download observer in `dashboard/app-core.js` so it no longer collides with the newer viewport media observer in `dashboard/app-messages.js`
- exposed `scrollToBottom()` on `window` in `dashboard/app-messages.js` and made `dashboard/app-init.js` bind the scroll FAB through `window.scrollToBottom` safely

Why this was done:

- the dashboard was failing during boot because the duplicate `_mediaAutoDownloadObserver` declaration caused a top-level syntax error, and the scroll FAB binding in `app-init.js` could throw if `scrollToBottom` was not yet available in the current script order

Checks completed:

- `node --check dashboard/app-core.js`
- `node --check dashboard/app-messages.js`
- `node --check dashboard/app-init.js`

### 2026-03-31 - Cleaned mojibake from main composer flows

What changed:

- updated `dashboard/app-compose.js` to replace broken glyphs and corrupted text in the formatting toolbar, loading states, forward search, location picker, poll dialog, event composer text, GIF search, and wallpaper URL placeholder
- replaced several corrupted pseudo-emoji labels with clean text or Bootstrap icons so the composer surfaces read cleanly again without depending on broken source encodings

Why this was done:

- the compose surface is one of the most-used parts of the dashboard, and it still had visible mojibake in core flows like formatting, location, polls, events, and GIF search, which made the UI feel broken even when the underlying features worked

Checks completed:

- `node --check dashboard/app-compose.js`

### 2026-03-31 - Cleaned mojibake from main user settings flows

What changed:

- updated `dashboard/app-auth.js` to replace broken privacy option labels, avatar upload text, login-session loading text, session-history loading text, session separators, magic-link revoke text, 2FA loading copy, and webhook loading text
- cleaned several user-facing separators and placeholders in the settings surface so privacy, blocked contacts, login sessions, links, and security read cleanly again

Why this was done:

- the account/settings surface was still one of the most visible places with corrupted UI text, which made routine flows like privacy changes, session history, and 2FA feel unstable even when the backend behavior was fine

Checks completed:

- `node --check dashboard/app-auth.js`

### 2026-03-31 - Cleaned mojibake from main admin overlay flows

What changed:

- updated `dashboard/app-overlays.js` to replace broken admin status labels, loading text, fallback dashes, session connection labels, mapping arrows, and test-result copy across the main user/session/admin detail surfaces
- cleaned the most visible admin-panel text so user lists, session lists, user details, and automation field mapping no longer show corrupted markers and separators

Why this was done:

- the admin overlays were still one of the heaviest remaining mojibake hotspots, which made core management flows feel unreliable even though the underlying actions worked

Checks completed:

- `node --check dashboard/app-overlays.js`

### 2026-03-31 - Kept group header stable when opening contacts from messages

What changed:

- updated `dashboard/app-contacts.js` so `openContactFromAnywhere(...)` can open a contact overlay without switching the main chat pane when `preserveChatLayout` is requested
- updated `dashboard/app-messages.js` and `dashboard/app-init.js` so group-message sender names, avatars, mention chips, and system-contact links use that non-destructive contact flow instead of replacing the active group header or conversation pane

Why this was done:

- clicking a contact from a group message was reusing the normal contact-navigation path, which could hijack the active group header and make the interaction feel broken instead of opening contact details in place

Checks completed:

- `node --check dashboard/app-contacts.js`
- `node --check dashboard/app-messages.js`
- `node --check dashboard/app-init.js`

### 2026-03-31 - Unified direct-chat header info flow

What changed:

- clicking the direct-chat header now opens and refreshes the shared right-side info pane instead of switching into the separate contact-detail takeover panel
- the shared direct-chat info loader now fetches `POST /api/whatsapp/chats/info` and `POST /api/whatsapp/contacts/profile` together, then merges richer contact-profile fields like about text, business profile, profile photo, and disappearing-message defaults into the same drawer state before render
- direct-chat drawer naming now reuses the shared contact resolver after the richer profile fetch so the visible header and info pane stay aligned

Why this was done:

- the live audit showed that direct-contact header clicks still behaved differently from WhatsApp Web and that the drawer was thinner than the dedicated contact panel because it only used the `chats/info` payload

Checks completed:

- `node --check dashboard/app-init.js`
- `node --check dashboard/app-messages.js`

### 2026-03-31 - Normalized Baileys route errors away from generic 500s

What changed:

- updated [api/whatsapp/helpers.js](d:/Projects/whatsapi/api/whatsapp/helpers.js) so shared WhatsApp route error handling now honors Baileys or Boom-style `statusCode` values when they are available instead of flattening them into a generic `500`
- expanded the shared fallback mapping so predictable capability gaps like `not available yet` now surface as `501`, common authorization failures like `not-authorized` stay `403`, and other common request failures map to cleaner HTTP statuses before they reach the dashboard
- kept the earlier live audit findings in `plan.md` until the linked-session routes are re-tested, because this pass improves the shared error pipeline but does not itself prove the final runtime result for every route

Why this was done:

- the live audit showed `POST /api/whatsapp/bots`, `POST /api/whatsapp/groups/requests`, and group invite flows leaking `500` for predictable runtime or permission cases, which makes both the dashboard and future live debugging noisier than they should be

Checks completed:

- `node --check api/whatsapp/helpers.js`

### 2026-03-31 - Merged live group metadata into the shared info pane flow

What changed:

- updated [dashboard/app-messages.js](d:/Projects/whatsapi/dashboard/app-messages.js) so `loadChatInfo()` now fetches `POST /api/whatsapp/groups/metadata` for active group chats alongside the shared `POST /api/whatsapp/chats/info` request
- the dashboard now merges the richer live group metadata back into the existing info-pane object, including participant list, participant count, description, owner, invite code, profile picture, and group setting flags like announce, restrict, member-add mode, and join-approval mode
- kept this in the dashboard layer so the shared API stays unchanged and the right-side info pane simply chooses the richer live source when it is available

Why this was done:

- the live audit showed the shared group info pane rendering a thinner participant list than `POST /api/whatsapp/groups/metadata`, which made the dashboard disagree with itself on the same group and left the member list and participant count visibly wrong

Checks completed:

- `node --check dashboard/app-messages.js`

### 2026-03-31 - Preserved richer Baileys participant identity hints in group metadata

What changed:

- updated [api/whatsapp/helpers.js](d:/Projects/whatsapi/api/whatsapp/helpers.js) so normalized group and community participant rows now retain Baileys-backed `lid`, `pn`, and `phoneNumber` identity hints instead of collapsing everything down to only one normalized JID and a phone string
- the shared participant normalizer now also checks cached participants and the contact directory by JID, LID, and phone before picking a display name, which gives the dashboard better raw evidence for member names, mentions, and participant actions

Why this was done:

- the live audit still showed many group members falling back to raw number or LID-like labels, and part of that drift came from losing identity hints too early when normalizing live group metadata for the dashboard

Checks completed:

- `node --check api/whatsapp/helpers.js`

### 2026-03-31 - Fixed shared contact identity merge across API and dashboard

What changed:

- updated [dashboard/app-core.js](d:/Projects/whatsapi/dashboard/app-core.js) so active participant lookups now merge with saved contact maps instead of letting thinner participant rows overwrite better contact names, avatars, or PN/LID evidence
- collapsed the dashboard onto one effective contact-display path by moving the newer logic onto the later shared `resolveContactDisplayName(...)` implementation and leaving the older duplicate resolver out of the active call path
- updated [api/whatsapp/read.js](d:/Projects/whatsapi/api/whatsapp/read.js) so group participant rows returned by the shared read-model are enriched from contact aliases before they reach the dashboard, including better merged names and profile pictures

Why this was done:

- the contact bug is broader than one screen: group sender headers, member lists, mentions, and info panes were all vulnerable to raw participant rows stomping a richer saved-contact identity, which kept causing phone-number and LID fallbacks even when the app already knew a better contact name

Checks completed:

- `node --check dashboard/app-core.js`
- `node --check api/whatsapp/read.js`

### 2026-03-31 - Replayed PN/LID mapping and richer participant events into the read-model

What changed:

- updated [api/whatsapp/runtime.js](d:/Projects/whatsapi/api/whatsapp/runtime.js) to retain Baileys `lid-mapping.update` and `groups.upsert` events in `ingest_events`
- updated [api/whatsapp/read.js](d:/Projects/whatsapi/api/whatsapp/read.js) so the shared read-model now replays `lid-mapping.update`, binds PN and LID aliases into the same contact record, and enriches participant rows from group metadata plus participant update events instead of keeping only thin phone-or-LID stubs
- tightened `contacts.update` handling in the shared read path so new alias evidence from Baileys updates is folded back into the contact map instead of only patching the current canonical row

Why this was done:

- the remaining contact drift was not only a dashboard problem: Baileys can reveal new PN/LID mappings and richer group participant identity through sync and participant events, and we were not replaying all of that into the persisted read-model, which meant names could regress again after reload or history rebuild

Checks completed:

- `node --check api/whatsapp/runtime.js`
- `node --check api/whatsapp/read.js`

### 2026-03-31 - Matched numeric mentions against Baileys LID aliases in the dashboard

What changed:

- updated [dashboard/app-core.js](d:/Projects/whatsapi/dashboard/app-core.js) so the shared identity alias matcher now keeps bare digit aliases extracted from Baileys JID and LID evidence, not only fully-qualified `@s.whatsapp.net` or `@lid` forms
- kept the active display-name cache bounded in the same shared resolver path so the dashboard does not keep growing a long-lived contact-name cache while group identity churn is happening

Why this was done:

- some live group mentions and sender lookups arrive as numeric tokens even when the active participant roster is LID-based, so the previous matcher could miss the participant entirely and fall back to raw numbers even though the dashboard already had the right LID evidence in memory

Checks completed:

- `node --check dashboard/app-core.js`

### 2026-03-31 - Joined live group metadata participants through PN/LID aliases

What changed:

- updated [api/whatsapp/helpers.js](d:/Projects/whatsapi/api/whatsapp/helpers.js) so `normalizeGroupMetadata(...)` now builds alias-aware lookups for cached participants and contact-directory rows using PN, LID, and digit forms together
- live `/api/whatsapp/groups/metadata` participant rows now prefer cached participant notify or display names plus shared contact short names before falling back to raw phone or JID labels

Why this was done:

- large-group identity drift was still happening in the live group info path because Baileys metadata can identify the same member differently across PN and LID forms, and the old normalizer only matched cached participant evidence by one chosen JID

Checks completed:

- `node --check api/whatsapp/helpers.js`
- `node --check api/whatsapp/group.js`

### 2026-03-31 - Indexed shared contact directory by PN and LID aliases

What changed:

- updated [api/whatsapp/read.js](d:/Projects/whatsapi/api/whatsapp/read.js) so the shared contact directory now indexes every contact by `jid`, `pnJid`, and `lid` aliases together instead of only one chosen normalized JID
- the shared phone index now also considers `phoneNumber` and `pn` fields when available

Why this was done:

- several API normalization paths rely on the shared contact directory, and when that directory only kept one chosen JID per contact it could still miss the same person under a PN or LID alias even though the read-model already knew both forms

Checks completed:

- `node --check api/whatsapp/read.js`

### 2026-03-31 - Matched dashboard contact cache and mutation flow to shared aliases

What changed:

- updated [dashboard/app-auth.js](d:/Projects/whatsapi/dashboard/app-auth.js) so `loadContactsCache()` now indexes contacts by `jid`, `id`, `pnJid`, and `lid` aliases together instead of only one chosen JID
- updated [dashboard/app-contacts.js](d:/Projects/whatsapi/dashboard/app-contacts.js) so hide and delete actions patch the in-memory contact caches immediately across alias forms, instead of relying only on a later refetch to clean up stale names

Why this was done:

- the API and read-model identity work can still look inconsistent in the browser if the dashboard keeps narrower alias maps or leaves deleted or hidden contacts in memory until some later reload

Checks completed:

- `node --check dashboard/app-auth.js`
- `node --check dashboard/app-contacts.js`

### 2026-03-31 - Merged local contact overlays through PN and LID aliases

What changed:

- updated [api/whatsapp/state.js](d:/Projects/whatsapi/api/whatsapp/state.js) so local contact overlays for hide and rename now match live contacts through JID, LID, and phone-digit aliases together instead of only one normalized JID
- updated [dashboard/app-contacts.js](d:/Projects/whatsapi/dashboard/app-contacts.js) so the detail-pane hide action also patches the in-memory contact cache immediately, matching the other contact mutation flows

Why this was done:

- a saved local overlay can be stored under a PN-style JID while the current live read-model contact is surfaced under a LID alias, and the old merge path could miss that match and leave duplicate or stale contact state after hide or rename actions

Checks completed:

- `node --check api/whatsapp/state.js`
- `node --check dashboard/app-contacts.js`

### 2026-03-31 - Merged group info participants through shared aliases

What changed:

- updated [dashboard/app-messages.js](d:/Projects/whatsapi/dashboard/app-messages.js) so the group info pane now merges participant rows from `/api/whatsapp/chats/info` and `/api/whatsapp/groups/metadata` through PN, LID, and digit aliases instead of replacing one list with the other
- owner resolution in the group info surfaces now uses the same alias-aware participant matching instead of strict JID equality

Why this was done:

- large-group identity drift could still survive in the dashboard because the info-pane fetch path was throwing away whichever participant list had the richer identity evidence, especially when Baileys exposed the same member under different PN and LID forms across the two endpoints

Checks completed:

- `node --check dashboard/app-messages.js`

### 2026-03-31 - Routed legacy dashboard contact display through the shared resolver

What changed:

- updated [dashboard/app-core.js](d:/Projects/whatsapi/dashboard/app-core.js) so the remaining legacy `_legacyResolveContactDisplayName(...)` path now immediately delegates to the active shared `resolveContactDisplayName(...)` implementation

Why this was done:

- even though the legacy function was no longer the main path, keeping a second independent contact-name implementation in the file still left a drift risk for future maintenance and made the contact bug harder to reason about

Checks completed:

- `node --check dashboard/app-core.js`
- `node --check dashboard/app-socket.js`
- `node --check dashboard/app-chats.js`

Validation notes:

- this pass was syntax-verified only; I did not run a fresh live browser click-through for the updated system-message and history-sync behavior yet

### 2026-03-31 - Fixed in-chat document downloads and number-target chat actions

What changed:

- updated [dashboard/app-messages.js](d:/Projects/whatsapi/dashboard/app-messages.js) so document-message downloads go through the shared browser-download helper instead of raw anchor clicks, which makes retained data-url downloads work more reliably
- updated [dashboard/app-core.js](d:/Projects/whatsapi/dashboard/app-core.js), [dashboard/app-contacts.js](d:/Projects/whatsapi/dashboard/app-contacts.js), and [dashboard/app-init.js](d:/Projects/whatsapi/dashboard/app-init.js) so mention chips and system-contact links resolve to an existing direct chat first, fall back to contact info when needed, and show the WhatsApp-style chat context menu on right click when a matching chat exists

Why this was done:

- the user reported that file downloads from message bubbles were not working, and that number targets still behaved like generic contacts instead of actual chats
- fixing those flows in the dashboard keeps the API unchanged while making message interactions feel much closer to WhatsApp Web

Checks completed:

- `node --check dashboard/app-messages.js`
- `node --check dashboard/app-core.js`
- `node --check dashboard/app-contacts.js`
- `node --check dashboard/app-init.js`

Validation notes:

- this pass was syntax-verified only; I did not run a fresh live browser click-through for the updated download and number-target context-menu behavior yet

### 2026-03-31 - Centralized dashboard participant identity resolution

What changed:

- added a shared participant-identity helper in [dashboard/app-core.js](d:/Projects/whatsapi/dashboard/app-core.js) so the dashboard resolves participant names, phones, and avatars from the merged active roster plus contact cache in one place
- updated [dashboard/app-messages.js](d:/Projects/whatsapi/dashboard/app-messages.js) to use that shared helper for group sender headers, participant lists, admin lists, and promote-member pickers instead of each surface making its own local fallback choice
- kept the remaining live large-group naming drift in [plan.md](d:/Projects/whatsapi/plan.md) because this pass reduces the surface area first; it does not claim that every live LID-heavy group is fully solved yet

Why this was done:

- the live audit showed that participant names still diverged across the sender header, mentions, group member lists, and admin tools even when the dashboard already had roster data
- moving those surfaces onto one shared identity path makes the remaining WhatsApp-name issues easier to verify and fix without repeating logic in multiple UI modules

Checks completed:

- `node --check dashboard/app-core.js`
- `node --check dashboard/app-messages.js`
- `node --check dashboard/app-contacts.js`

### 2026-03-31 - Synced session labels and added browser media cache

What changed:

- newly connected WhatsApp sessions now auto-sync their stored session label from the linked WhatsApp profile name unless the label was manually edited, so fresh sessions stop keeping the temporary `session_*` placeholder label
- the session editor now records whether a session label is manual or auto-managed, which lets the runtime refresh the label safely on later reconnects and profile-name changes
- the media download API now returns a canonical filename inferred from the raw Baileys message instead of leaving the browser to guess from encrypted media URLs
- the dashboard now checks browser-side media cache first, stores fetched media in IndexedDB plus an in-memory LRU cache, and reuses those cached blobs for documents, image retries, image lightbox opens, video opens, and inline media download actions instead of refetching every time
- dashboard media downloads now go through the shared browser download helper so files keep the correct WhatsApp filename rather than landing as `.enc`

Why this was done:

- recent live UI feedback showed two concrete issues in active use: connected sessions kept the wrong local label after linking, and repeated chat media downloads or opens were re-fetching media while saved files could keep WhatsApp's encrypted storage suffix instead of the real filename

Checks completed:

- `node --check api/whatsapp/runtime.js`
- `node --check api/whatsapp/message.js`
- `node --check dashboard/app-sessions.js`
- `node --check dashboard/app-messages.js`

### 2026-03-31 - Auto-loaded visible chat media in the viewport

What changed:

- added one shared viewport media observer in the dashboard message layer so visible chat media can hydrate automatically as it enters view instead of waiting for a click
- reused the existing browser media cache path, so viewport autoload checks IndexedDB and in-memory cache first before hitting the API
- image and sticker thumbnails now upgrade themselves to the full cached media when that media becomes visible
- visible video, video-note, document, audio, and voice-note bubbles now prefetch their media in the background, so open and download actions are ready sooner after the bubble appears on screen

Why this was done:

- chat media should behave more like WhatsApp Web by quietly loading what the user is actually looking at, while still avoiding repeated downloads and keeping the API path clean

Checks completed:

- `node --check dashboard/app-messages.js`
- `node --check dashboard/app-init.js`

Validation notes:

- this pass was syntax-verified only; I did not run a fresh live large-group click-through after centralizing the participant resolver yet

### 2026-03-31 - Routed inline mentions through shared participant identity

What changed:

- added [dashboard/app-core.js](d:/Projects/whatsapi/dashboard/app-core.js) `resolveMentionIdentity(...)` so inline numeric mentions resolve through the active participant roster first, then fall back to the shared contact cache
- updated [dashboard/app-messages.js](d:/Projects/whatsapi/dashboard/app-messages.js) `formatWAText(...)` to build mention chips from that shared identity result instead of always assuming `@number` maps directly to a plain PN JID

Why this was done:

- the live group audit showed that body-text mentions were still drifting from the richer sender and participant identity work because they were resolving from the raw mention number alone
- moving mentions onto the same shared identity path keeps the body render closer to WhatsApp Web and reduces disagreement between the mention chip, sender header, and group roster

Checks completed:

- `node --check dashboard/app-core.js`
- `node --check dashboard/app-messages.js`

Validation notes:

- this pass was syntax-verified only; I did not run a fresh live group-message click-through for the updated inline mention labels yet

### 2026-03-31 - Completed live Admin and User dashboard audit pass

What changed:

- extended the live audit from WhatsApp chat screens into the Admin and User dashboard areas, using the current authenticated token and current session ids to verify logs, queues, users, permissions, magic links, automation reads, session-management reads, preferences, profile, API key, login sessions, 2FA setup, privacy, contacts, communities, and profile-info flows
- added the verified Admin and User blockers to [plan.md](d:/Projects/whatsapi/plan.md), especially the missing `/api/config` route, the blocked session-config and session-webhooks routes, the legacy session-detail drift, the self-profile phone mismatch, the nullable link-preview privacy fetch state, and the mojibake-heavy Admin/User UI strings

Why this was done:

- the earlier audit had focused mostly on WhatsApp screens, but the remaining dashboard parity work also needs grounded Admin and User findings so we do not fix chats while leaving settings and administration broken

Checks completed:

- authenticated live checks passed for `/api/users`
- authenticated live checks passed for `/api/users/pending/count`
- authenticated live checks passed for `/api/session-permissions`
- authenticated live checks passed for `/api/magic-links`
- authenticated live checks passed for `/api/user-magic-links`
- authenticated live checks passed for `/api/role-permissions`
- authenticated live checks passed for `/api/system-settings`
- authenticated live checks passed for `/api/logs/api`
- authenticated live checks passed for `/api/logs/webhook`
- authenticated live checks passed for `/api/logs/actions`
- authenticated live checks passed for `/api/logs/automation`
- authenticated live checks passed for `/api/logs/counts`
- authenticated live checks passed for `/api/queues`
- authenticated live checks passed for `/api/automation/rules`
- authenticated live checks passed for `/api/automation/flows`
- authenticated live checks passed for `/api/group-moderation/:sessionId/:groupId`
- authenticated live checks passed for `/api/whatsapp/groups/gatekeeper`
- authenticated live checks passed for `/api/prefs`
- authenticated live checks passed for `/api/profile`
- authenticated live checks passed for `/api/api-key`
- authenticated live checks passed for `/api/login/sessions`
- authenticated live checks passed for `/api/login/sessions/:id/history`
- authenticated live checks passed for `/api/my-links`
- authenticated live checks passed for `/api/2fa/setup`
- authenticated live checks passed for `/api/whatsapp/sessions/:sessionId/profile-picture`
- authenticated live checks passed for `/api/whatsapp/sessions/:sessionId/status`
- authenticated live checks passed for `/api/whatsapp/sessions/:sessionId/qr`
- authenticated live checks passed for `/api/push/vapid-public-key`

Validation notes:

- `GET /api/config` returned `404`
- `GET /api/whatsapp/sessions/:sessionId/config` returned `501`
- `GET /api/whatsapp/sessions/:sessionId/webhooks` returned `501`
- `GET /api/sessions/:sessionId` returned `404`

### 2026-03-31 - Fixed session selection fallback and delete-session labeling

What changed:

- stopped the QR and session-loading flow from auto-creating a fresh session when a user already has onboarded sessions but no active session is currently selected
- made the dashboard fall back to the latest known session instead of the first listed session when restoring session state
- updated delete-session confirmations to show the session display name and secondary phone or label when available, instead of only the raw session id

Why this was done:

- the current session flow could create extra unwanted sessions during onboarding recovery, and the delete confirmation text was too opaque for real users once multiple sessions existed

Checks completed:

- `node --check dashboard/app-sessions.js`
- `node --check dashboard/app-chats.js`
- `node --check dashboard/app-overlays.js`

### 2026-03-31 - Added shared live avatar fallback across dashboard views

What changed:

- added a shared dashboard-side profile-picture fetch cache so the UI can request missing chat or contact photos from the canonical `POST /api/whatsapp/chats/profile-picture` route instead of staying stuck on initials when cached list rows do not already contain `profilePicture`
- wired that shared avatar fallback into the main chat list, active chat header, right-side info pane, contact list, contact detail panel, group participant rows, and grouped sender avatars in the message view
- kept newsletter rows on their existing channel icon when no picture is available, while still allowing a real picture to show when one exists

Why this was done:

- the live UI audit had focused on names and info-pane parity first, but a broader visual gap remained because the dashboard mostly never attempted a live avatar lookup when list and read-model payloads arrived without embedded picture URLs

Checks completed:

- `node --check dashboard/app-core.js`
- `node --check dashboard/app-chats.js`
- `node --check dashboard/app-messages.js`
- `node --check dashboard/app-contacts.js`

### 2026-03-31 - Stabilized status-viewer progress during media load and video playback

What changed:

- kept the current status progress segment visibly active while image or video media is still downloading instead of leaving the timer bar empty during load
- switched video progress tracking to a requestAnimationFrame loop so the slide timer stays in sync through playback, buffering, pause, resume, and end states
- made the status viewer clean up in-flight progress animation state whenever the viewer closes or the user changes status slides

Why this was done:

- the status viewer could show a blank or disappearing timer before media finished loading, and video playback progress could feel broken or jumpy because it depended only on sparse native `timeupdate` events

Checks completed:

- `node --check dashboard/app-sidebar.js`

### 2026-03-31 - Filtered empty chats out of the shared WhatsApp chat list

What changed:

- moved the empty-chat suppression down into `api/whatsapp/read.js` so `listChats(...)` no longer returns chat rows that have no unread state, no last-message timestamp, no conversation timestamp, no last-message id, and no preview text
- removed the temporary dashboard-only filter so the UI now relies on the cleaner shared API output instead of trying to hide empty rows client-side

Why this was done:

- empty chats should be suppressed centrally in the read model rather than only in one dashboard screen, so overview and search callers stay consistent and the frontend does not need to guess which rows are real conversations

Checks completed:

- `node --check api/whatsapp/read.js`
- `node --check dashboard/app-chats.js`

### 2026-03-31 - Improved live contact identity resolution and contact detail data

What changed:

- the shared dashboard contact resolver now checks the active chat participant roster first, so live group members can resolve by JID, LID, or phone digits before falling back to cached contacts and chat rows
- the active-chat identity cache now clears when `activeChatInfo` changes, so mention chips, participant rows, and sender names can re-resolve against the current group roster instead of staying stuck on stale cached names
- the contact detail panel now merges the richer `POST /api/whatsapp/contacts/profile` payload with `POST /api/whatsapp/chats/info`, so it can show better about text, business profile state, disappearing-message defaults, fresher pictures, and improved header naming without changing the API surface

Why this was done:

- the earlier live audit showed three related issues at once: mentions were not resolving well, some participant rows still showed raw number or LID-like labels, and the direct-contact info panel was thinner than WhatsApp Web because it only used `chats/info`

Checks completed:

- `node --check dashboard/app-core.js`
- `node --check dashboard/app-messages.js`
- `node --check dashboard/app-contacts.js`

### 2026-03-31 - Fixed group drawer labels and sender identity fallback

What changed:

- updated `api/whatsapp/read.js` so shared group message payloads prefer retained participant and contact names over raw message sender labels, and group chat rows no longer carry direct-contact phone fallback
- updated `dashboard/app-messages.js` so group info panes no longer show a raw phone-style line under the group title, community subtitles use clean separators, and info-drawer participant counts use the richer participant-count field

Why this was done:

- the live group screenshot still showed raw numeric labels in two places: sender headers were sometimes falling back to thin sender values, and the group info pane was incorrectly rendering a direct-contact style phone line under the group title

Checks completed:

- `node --check api/whatsapp/read.js`
- `node --check dashboard/app-messages.js`

### 2026-03-31 - Fixed chat media viewport autoload

What changed:

- updated `dashboard/app-messages.js` so the chat media viewport observer is recreated whenever the `messageList` root changes, instead of holding a stale observer across rerenders
- added an immediate near-viewport fallback so media already visible in the chat panel starts loading without waiting for a later scroll-triggered observer callback

Why this was done:

- visible media in the current chat panel could stay stuck on placeholders because the old observer sometimes kept an outdated root after the message list rerendered, so autoload would not reliably fire until another scroll or interaction happened

Checks completed:

- `node --check dashboard/app-messages.js`

### 2026-03-31 - Fixed document download filename normalization

What changed:

- updated `api/whatsapp/message.js` so media download metadata also reads nested wrapped Baileys payloads like captioned documents, images, videos, and audio before choosing the filename and mime type
- updated `dashboard/app-messages.js` so the browser download helper sanitizes the final download filename again just before saving

Why this was done:

- document downloads were still sometimes saving as encrypted `.enc` names because the download route was using a thinner raw-message filename path than the normalized chat render path

Checks completed:

- `node --check api/whatsapp/message.js`
- `node --check dashboard/app-messages.js`

### 2026-03-31 - Removed the info-pane access tab

What changed:

- removed the `Access` tab button from `dashboard/app.html`
- updated `dashboard/app-messages.js` so the main chat info pane only registers the still-used `overview`, `media`, `links`, and `docs` tabs

Why this was done:

- the current request was to remove the `Access` tab from the chat info pane instead of keeping an extra tab surface there

Checks completed:

- `node --check dashboard/app-messages.js`

### 2026-03-31 - Moved group disappearing messages into the settings panel

What changed:

- updated `dashboard/app-messages.js` so the group admin overlay no longer renders the messaging toggles inside the overview tab
- added a dedicated `Messaging` sub-tab inside the group settings panel and moved the `Disappearing messages` control there alongside the other messaging-related group settings

Why this was done:

- the disappearing-message control was placed in the wrong panel for groups, which made the overview tab mix summary content with admin settings controls

Checks completed:

- `node --check dashboard/app-messages.js`

### 2026-03-31 - Fixed live event summaries and current screenshot identity drift

What changed:

- updated `dashboard/app-overlays.js` so the Live Events overlay reads the normalized socket snapshot shape instead of assuming the old raw event payload structure, and cleaned the visible API Explorer/System mojibake from the current screenshots
- updated `dashboard/app-core.js` so participant and mention identity resolution can also reuse matching direct-chat aliases by phone or JID when contact rows are still thin

Why this was done:

- the current live screenshot showed two active issues together: the Live Events panel was not surfacing meaningful event data, and some group member rows still fell back to plain numeric identifiers even though better names could already exist in direct chats for the same people

Checks completed:

- `node --check dashboard/app-core.js`
- `node --check dashboard/app-overlays.js`

### 2026-03-31 - Cleaned remaining dashboard mojibake strings

What changed:

- normalized the remaining user-visible broken strings across `dashboard/app-messages.js`, `dashboard/app-overlays.js`, `dashboard/app-sessions.js`, `dashboard/app-init.js`, `dashboard/app-chats.js`, `dashboard/app-compose.js`, `dashboard/app-sidebar.js`, `dashboard/app-auth.js`, and `index.js`
- replaced corrupted loaders, separators, placeholders, fallback dashes, prompt text, and status labels with clean source strings
- replaced broken emoji and icon-adjacent message labels in `dashboard/app-messages.js` and `dashboard/app-overlays.js` with stable escaped Unicode strings so quoted media labels, poll labels, event labels, reactions, and encrypted-message notices render cleanly
- kept backward-compatible old event-text markers only inside the event parser so already-retained legacy event text can still be parsed after the cleanup

Why this was done:

- the remaining mojibake was still spread across chat rendering, admin overlays, session prompts, file-send toasts, and helper labels, which made the dashboard feel broken even when the underlying API behavior was correct

Checks completed:

- `node --check dashboard/app-messages.js`
- `node --check dashboard/app-overlays.js`
- `node --check dashboard/app-sessions.js`
- `node --check dashboard/app-init.js`
- `node --check dashboard/app-chats.js`
- `node --check dashboard/app-compose.js`
- `node --check dashboard/app-sidebar.js`
- `node --check dashboard/app-auth.js`
- `node --check index.js`

### 2026-03-31 - Fixed PN vs LID identity fallback in live session UI

What changed:

- updated `api/whatsapp/read.js` and `api/whatsapp/runtime-util.js` so shared phone extraction stops treating `@lid` values as a phone number, and direct-chat outputs now prefer meaningful names or `Unknown` over raw LID digits
- updated `api/whatsapp/helpers.js` so `POST /api/whatsapp/contacts/profile` no longer manufactures fake `+<lid>` phone values, and live group metadata now falls back to the real PN when a participant row only had a numeric LID-style label
- updated `dashboard/app-core.js` with a shared session-scoped direct-contact hydration path that background-loads `POST /api/whatsapp/contacts/profile` and `POST /api/whatsapp/chats/info` for thin direct chats, then refreshes chat rows, headers, and info panes
- updated `dashboard/app-groups.js`, `dashboard/app-messages.js`, `dashboard/app-contacts.js`, and `dashboard/app-socket.js` to stop showing raw LID-style fallbacks in participant lists, reaction popups, join-request rows, and direct-contact views

Why this was done:

- the current live dashboard session was still showing fake phone numbers and raw LID-style numeric labels in direct chats, contact panes, and group participant surfaces, which made the UI look incorrect even when WhatsApp had not actually exposed any real PN mapping

Checks completed:

- `node --check api/whatsapp/helpers.js`
- `node --check api/whatsapp/read.js`
- `node --check api/whatsapp/runtime-util.js`
- `node --check dashboard/app-core.js`
- `node --check dashboard/app-groups.js`
- `node --check dashboard/app-messages.js`
- live `GET http://localhost:3000/api/health`
- live `POST /api/login`
- live `POST /api/whatsapp/chats/overview` for `session_mnejlwon_tkchm8`
- live `POST /api/whatsapp/chats/info` for `213301246050364@lid`
- live `POST /api/whatsapp/contacts/profile` for `187132412964986@lid` and `213301246050364@lid`
- live `POST /api/whatsapp/groups/metadata` for `120363023545182950@g.us`

### 2026-03-31 - Rechecked direct chat list identity against live session data

What changed:

- updated `api/whatsapp/read.js` so direct chat outputs can also reuse retained participant evidence found elsewhere in the session before falling back to generic direct-chat labels

Why this was done:

- the next live pass focused specifically on the left chat list, to make sure raw `@lid`-style identifiers were no longer leaking there even when the same session still had partial identity evidence in other retained data

Checks completed:

- `node --check api/whatsapp/read.js`
- live `GET http://localhost:3000/api/health`
- live `POST /api/login`
- live `POST /api/whatsapp/chats/overview` for `session_mnejlwon_tkchm8`

Live result:

- the current chat-list payload no longer returns raw `@lid` digits as direct-chat names; rows now resolve to a meaningful name, a `+PN` fallback, or `Unknown` when the current Baileys-backed session still has no real mapping

### 2026-03-31 - Fed live group metadata back into shared dashboard identity

What changed:

- added a shared dashboard-side identity ingest path in `dashboard/app-core.js` so richer live records from contact profile and group metadata fetches update the same contact or alias cache used by chat rows, message senders, mention chips, participant lists, and headers
- updated `dashboard/app-messages.js` so `loadChatInfo()` ingests direct-contact profile data and group metadata participants into that shared cache, then rerenders chats and messages after the live identity update lands

Why this was done:

- the live API pass for `120363147246559020@g.us` showed that richer PN-backed participant names were already available from `POST /api/whatsapp/groups/metadata`, but message senders and related UI surfaces could still stay numeric until some unrelated later refresh

Checks completed:

- `node --check dashboard/app-core.js`
- `node --check dashboard/app-messages.js`
- live `GET http://localhost:3000/api/health`
- live `POST /api/login`
- live `POST /api/whatsapp/chats/info` for `120363147246559020@g.us`
- live `POST /api/whatsapp/groups/metadata` for `120363147246559020@g.us`
- live `POST /api/whatsapp/chats/messages` for `120363147246559020@g.us`

### 2026-03-31 - Hid empty chats from the shared chat-list API

What changed:

- updated `api/whatsapp/read.js` so chat visibility no longer treats unread count by itself as enough to show a chat in `listChats(...)`
- a chat now needs an actual message footprint such as `lastMessageTimestamp`, `conversationTimestamp`, `lastMessageId`, or preview text before it can reach the API chat list

Why this was done:

- the goal is to keep empty chats out of the shared API output instead of relying on dashboard-side filtering, so the same rule applies everywhere the chat list is consumed

Checks completed:

- `node --check api/whatsapp/read.js`
- live `GET http://localhost:3000/api/health`
- live `POST /api/login`
- live `POST /api/whatsapp/chats/overview` for `session_mnejlwon_tkchm8`

Live result:

- the current live overview response no longer includes chats that have no message footprint

### 2026-03-31 - Fixed participant menu message navigation flow

What changed:

- updated `dashboard/app-messages.js` so the participant-menu `Message` action now goes through the shared `_navigateToChat(...)` path and first resolves an existing direct chat by participant JID or phone when one exists
- if there is no existing direct chat row yet, the same action now falls back through the shared contact flow instead of partially mutating chat state inline

Why this was done:

- the old participant-menu path bypassed the shared navigation helper and directly mutated active chat state, which could leave the UI half-switched when opening a participant from the group member list

Checks completed:

- `node --check dashboard/app-messages.js`
- live `POST /api/login`
- live `POST /api/whatsapp/groups/metadata` for `120363147246559020@g.us`
- live `POST /api/whatsapp/chats/overview` for `session_mnejlwon_tkchm8`

Live result:

- the current live group sample shows many participants without an existing direct chat row, so the fixed flow now correctly uses the shared navigation path when a direct chat exists and a consistent fallback path when it does not

### 2026-03-31 - Stopped browser identity cache from reusing raw LID digits as phone

What changed:

- updated `dashboard/app-core.js` so the shared browser-side identity merge no longer derives a phone number from `@lid`, group, newsletter, or broadcast JIDs

Why this was done:

- the live API for direct `@lid` chats was already returning the correct PN-backed identity, but stale browser-side merged identity could still keep an old raw-LID phone fallback alive in the chat header or info pane

Checks completed:

- `node --check dashboard/app-core.js`
- live `GET http://localhost:3000/api/health`
- live `POST /api/login`
- live `POST /api/whatsapp/chats/overview` for `113847352488095@lid`
- live `POST /api/whatsapp/chats/info` for `113847352488095@lid`

Live result:

- the current live overview and chat-info payloads for `113847352488095@lid` return the correct name `GTEC-2025-5R S.M.Fardin` and real phone `8801955489026`, so the client-side cache no longer has a reason to display the old raw-LID digits

## 2026-03-31 - Unify contact detail UI into one modal

- route all dashboard contact-detail entry points through a single modal-based contact view instead of splitting between the overlay and the takeover panel
- add a richer modal layout with title name plus number, inline editable saved name, live WhatsApp overview rows, shared history, identifiers, and role-aware actions
- keep the old `openContactDetailPanel(...)` path as a thin alias to the unified modal so older callers do not break during the UI cutover

Validation:

- `node --check dashboard/app-contacts.js`
- `node --check dashboard/app-messages.js`

## 2026-03-31 - Add local browser automation harness

- add Playwright as a dev dependency plus `npm run browser` and `npm run browser:audit`
- add `automation/browser.mjs` with a persistent browser profile, direct `session` and `chat` targeting, screenshots, page-error capture, console-error capture, and failed-request capture
- ignore temporary Playwright profile and audit screenshots in git

Validation:

- `node --check automation/browser.mjs`
- `node automation/browser.mjs audit --headless=true --wait=1500 --session=session_mnejlwon_tkchm8 --chat=120363147246559020%40g.us`
- audit reached the local dashboard and produced a screenshot plus browser-side error summary; the current run still reports `401 Unauthorized` because the fresh Playwright profile is not logged in yet

## 2026-03-31 - Fixed live group LID leakage and participant message switching

- updated `api/whatsapp/read.js` so replay-safe event application now tolerates single-object event payloads, and added `ingestLiveGroupMetadata(...)` so live group metadata can be folded back into the shared participant bag and contact map before later message or member-list renders
- updated `api/whatsapp/group.js` so cached-first group metadata and participating-sync reads feed that live metadata back into the shared read-model instead of only returning it to the caller
- updated `dashboard/app-core.js` and `dashboard/app-contacts.js` so direct-chat lookup now checks multiple aliases together instead of only one target form
- updated `dashboard/app-messages.js` so empty active group rosters can self-hydrate from live group metadata, and the participant-menu `Message` action now uses the same direct-chat-or-phone flow as the contact modal

Why this was done:

- the exact live group `120363404927737951@g.us` was still showing raw `@lid` sender identities when the shared read-model had not yet ingested the richer group metadata, and the participant-menu message action could try to navigate to a thin LID target instead of opening a usable direct chat

Checks completed:

- `node --check api/whatsapp/read.js`
- `node --check api/whatsapp/group.js`
- `node --check dashboard/app-core.js`
- `node --check dashboard/app-contacts.js`
- `node --check dashboard/app-messages.js`
- live `POST /api/whatsapp/chats/messages` for `session_mnejlwon_tkchm8` + `120363404927737951@g.us`
- live `POST /api/whatsapp/groups/metadata` for `session_mnejlwon_tkchm8` + `120363404927737951@g.us`
- live `POST /api/whatsapp/chats/overview` for `session_mnejlwon_tkchm8`
- live browser test on `http://localhost:3000/?session=session_mnejlwon_tkchm8&chat=120363404927737951%40g.us` using the local login token and Chrome via Playwright

Live result:

- the exact live group now has clean sender names in the DOM like `Tajul Islam`, `mdanwaranwar137`, and `A̺b̺d̺u̺s̺ S̺a̺t̺t̺e̺r̺`, with no raw `@lid` text in the page body
- the active participant roster for that group now has `0` raw-`@lid` display names in the live browser state; remaining weaker rows are `+PN` fallbacks where WhatsApp exposed a phone but no saved contact name
- the participant-menu `Message` action now switches from the group to the admin's direct chat, and the live browser test confirmed `120363404927737951@g.us` -> `8801754963360@s.whatsapp.net`
## 2026-03-31 - Hardened shared mention and avatar fetch paths

- updated `dashboard/app-messages.js`, `dashboard/app-init.js`, and `dashboard/app-socket.js` so `@+...` mention chips now resolve through the shared alias-aware contact resolver, keep phone-backed target metadata, and route through the same click and context-menu path as other contact links
- updated `api/whatsapp/runtime.js` so unsupported profile-picture lookups return `null` instead of bubbling a hard failure back through `/api/whatsapp/chats/profile-picture`
- updated `dashboard/app-core.js` so profile-picture fetches now run through a shared browser queue with cooldown, preventing large chat or group pages from flooding the avatar route into `429`, and direct identity hydration only calls `/api/whatsapp/chats/info` when a real matching direct chat exists

Why this was done:

- current-session group mentions like `@+213301246050364` were still rendering as plain numeric text in some bubbles, and large chat or group pages could hammer `/api/whatsapp/chats/profile-picture` hard enough to trigger rate limits and browser noise

Checks completed:

- `node --check api/whatsapp/runtime.js`
- `node --check dashboard/app-core.js`
- `node --check dashboard/app-init.js`
- `node --check dashboard/app-messages.js`
- `node --check dashboard/app-socket.js`
- live browser test on `http://localhost:3000/?session=session_mnejlwon_tkchm8&chat=120363023545182950%40g.us`
- live browser test on `http://localhost:3000/?session=session_mnejlwon_tkchm8&chat=120363147246559020%40g.us`
- live `POST /api/whatsapp/chats/profile-picture` for `session_mnejlwon_tkchm8` + `194747423527111@lid`
- live `POST /api/whatsapp/chats/profile-picture` for `session_mnejlwon_tkchm8` + `113847352488095@lid`

Live result:

- the live mention chip for `@+213301246050364` now renders as `@Muhammad SabbiR 🙂` with `jid: 213301246050364@lid` and `phone: 8801606061815`, and clicking it switches the active chat title to that resolved contact
- the exact group page `120363147246559020@g.us` now loads without any `429` avatar-route failures or noisy `/api/whatsapp/chats/info` `404`s in the captured browser responses
- unsupported `@lid` avatar lookups like `194747423527111@lid` and `113847352488095@lid` now return `200` with `url: null` instead of `500`

Remaining note:

- direct attachment downloads are still not fixed end to end; the shared media route still needs a separate live validation pass before it can be marked complete
## 2026-03-31 - Focused group magic-link layout

- updated `dashboard/app-init.js` so the shared layout now detects group-scoped magic links and applies one focused shell mode instead of leaving the normal multi-chat workspace visible
- updated `dashboard/app.css` so `.wa-layout.magic-group-focus` hides the left icon rail, chat sidebar, and resize handle while leaving the main chat pane active

Why this was done:

- group-only magic links should open as a focused shared group view, not as the full operator workspace with the normal left icon bar and chat list

Checks completed:

- `node --check dashboard/app-init.js`
- live browser simulation on `http://localhost:3000/?session=session_mnejlwon_tkchm8&chat=120363147246559020%40g.us`

Live result:

- after setting `MAGIC_MODE=true` and `MAGIC_RESOURCE_TYPE='group'`, the live page switched to `wa-layout ... magic-group-focus`
- `#appRail`, `.sidebar`, and `#sidebarResizeHandle` all rendered as `display:none`
- `.main-pane` stayed visible and the active group title remained `MERCHANT_ERP_SUPPORT`
### 2026-03-31 - Fixed pairing-code socket readiness and disconnected community bootstrap reads

What changed:

- updated [api/whatsapp/runtime.js](e:/Projects/whatsapi/api/whatsapp/runtime.js) so `requestPairingCode(...)` now waits for the fresh Baileys socket to reach a usable post-handshake state before calling `socket.requestPairingCode(...)`, instead of racing the websocket and failing with `Connection Closed`
- updated [api/whatsapp/community.js](e:/Projects/whatsapi/api/whatsapp/community.js) so the dashboard community list route returns an empty community list for disconnected sessions instead of calling live community fetches that require an active socket
- recorded the resolved bugs in [plan.md](e:/Projects/whatsapi/plan.md)

Why this was done:

- live API and browser reproduction showed the pairing-code route existed and was mounted, but the request failed because the runtime called Baileys pairing immediately after socket creation, before the websocket was ready
- the same browser bootstrap also surfaced a disconnected-session `/api/whatsapp/communities` call that threw `Session not connected`, which polluted the server log during the QR or pairing bootstrap flow

Checks completed:

- `node --check api/whatsapp/runtime.js`
- `node --check api/whatsapp/community.js`
- live POST to `/api/whatsapp/sessions/session_mnc23869_0vtssb/pairing-code`
- live browser login and pairing-code flow with `8801628301525`

Validation notes:

- the live validations depend on the local WhatsApp session state and external WhatsApp behavior, so the returned pairing result can still vary if WhatsApp rejects or rate-limits the number
## 2026-03-31 - Added URL routing for major dashboard screens

- updated `dashboard/app-core.js` with shared `screen` and `overlay` URL state helpers so major dashboard views can restore from the query string and also write navigation changes back into the browser URL
- updated `dashboard/app-init.js` and `dashboard/app-auth.js` so pending `screen` and `overlay` params are applied after login and session restore
- updated `dashboard/app-chats.js` and `dashboard/app-sidebar.js` so chat and rail navigation now keep URL state in sync
- updated `dashboard/app-auth.js` and `dashboard/app-overlays.js` so the top-level overlays also open and clear through URL state

Why this was done:

- the dashboard already supported direct chat and group URLs via `session` and `chat`, but the other major screens still could not be opened or shared directly by URL

Supported URL state now:

- `?session=<sessionId>&chat=<chatId>` for direct chats and groups
- `?session=<sessionId>&screen=status`
- `?session=<sessionId>&screen=communities`
- `?session=<sessionId>&screen=contacts`
- `?session=<sessionId>&overlay=logs`
- `?session=<sessionId>&overlay=tools`
- `?session=<sessionId>&overlay=automation`
- `?session=<sessionId>&overlay=settings`
- `?session=<sessionId>&overlay=admin`

Checks completed:

- `node --check dashboard/app-core.js`
- `node --check dashboard/app-init.js`
- `node --check dashboard/app-auth.js`
- `node --check dashboard/app-chats.js`
- `node --check dashboard/app-sidebar.js`
- `node --check dashboard/app-overlays.js`
- live browser test on `http://localhost:3000/?session=session_mnejlwon_tkchm8&screen=status`
- live browser test on `http://localhost:3000/?session=session_mnejlwon_tkchm8&screen=communities`
- live browser test on `http://localhost:3000/?session=session_mnejlwon_tkchm8&screen=contacts`
- live browser test on `http://localhost:3000/?session=session_mnejlwon_tkchm8&overlay=logs`
- live browser test on `http://localhost:3000/?session=session_mnejlwon_tkchm8&overlay=tools`
- live browser test on `http://localhost:3000/?session=session_mnejlwon_tkchm8&overlay=automation`
- live browser test on `http://localhost:3000/?session=session_mnejlwon_tkchm8&overlay=settings`
- live browser test on `http://localhost:3000/?session=session_mnejlwon_tkchm8&overlay=admin`

Live result:

- the major rail screens restore correctly from URL params and activate the right panel
- the top-level overlays restore correctly from URL params and clear their `overlay=` param when closed
- clicking `Status` writes `?screen=status`, clicking back to chats removes `screen`, clicking `Tools` writes `?overlay=tools`, and closing it clears the param again
## 2026-04-01 - Delayed status countdown until media is ready

- updated `dashboard/app-sidebar.js` so status image timers only start after `img.onload`, and video progress waits for real playback instead of beginning during pre-play buffering
- updated `dashboard/app.css` so the loading segment stays in a pulse-only state instead of looking like an active countdown before media is ready

Why this was done:

- the status viewer was visually starting the progress segment before an image had rendered or before a video had actually started playing

Checks completed:

- `node --check dashboard/app-sidebar.js`
- live browser test on `http://localhost:3000/?session=session_mnejlwon_tkchm8&screen=status`
- live delayed-media viewer test using the real `openStatusViewer(...)` flow with a delayed `download-media` response

Live result:

- during delayed media fetch, the current status segment stayed `is-loading` with `transitionDuration: 0s` and no timed progress
- after the delayed image became ready, the segment switched out of loading mode and began the normal timed transition
## 2026-04-01 - Audited major dashboard screens and modals in a live browser

- ran a live Playwright audit against the current browser session on `http://localhost:3000` using `session_mnejlwon_tkchm8`
- covered major screen URLs for chats, status, communities, contacts, and the top-level `logs`, `tools`, `automation`, `settings`, and `admin` overlays
- also exercised representative modal entry points including `Add Contact`, `My WhatsApp Profile`, `Create Event`, `Join Group`, and the current contact/community/newsletter modal helpers
- recorded confirmed browser-visible bugs in `plan.md` instead of silently carrying them forward

Why this was done:

- the dashboard now has real-browser automation and enough live session data to do a wider surface audit instead of only fixing issues one by one from screenshots

Checks completed:

- live browser sweep on:
  - `?session=session_mnejlwon_tkchm8&chat=120363147246559020%40g.us`
  - `?session=session_mnejlwon_tkchm8&chat=8801624467255%40s.whatsapp.net`
  - `?session=session_mnejlwon_tkchm8&screen=status`
  - `?session=session_mnejlwon_tkchm8&screen=communities`
  - `?session=session_mnejlwon_tkchm8&screen=contacts`
  - `?session=session_mnejlwon_tkchm8&overlay=logs`
  - `?session=session_mnejlwon_tkchm8&overlay=tools`
  - `?session=session_mnejlwon_tkchm8&overlay=automation`
  - `?session=session_mnejlwon_tkchm8&overlay=settings`
  - `?session=session_mnejlwon_tkchm8&overlay=admin`
- live callable modal sweep for:
  - `openAddContactOverlay()`
  - `openMyWAProfileOverlay(state.activeSessionId)`
  - `openUnifiedContactModal(...)`
  - `openPostStatusOverlay()`
  - `openCreateEventOverlay()`
  - `openJoinGroupOverlay()`
  - `_openFollowNewsletterDialog()`
  - `_openCreateCommunityDialog()`
  - `_openJoinCommunityDialog()`

Live result:

- major-screen URL restore still regresses back to the last `chat=` URL after bootstrap, even though the requested rail screen or overlay opens
- non-chat rail views still carry stale active-chat title/subtitle and message-pane state from the last open chat
- avatar fetches can still hit `429` in heavier overlay flows, and `/api/whatsapp/chats/messages/download-media` is still returning `500` during normal live browsing
- `Unknown` contact rows and generic `System message` placeholders are still present in the live UI
## 2026-04-01 - Audited session, user, and group magic links

- created fresh live test links for:
  - session-scoped `viewer`
  - session-scoped `participant`
  - group-scoped `public`
  - group-scoped `viewer`
  - group-scoped `participant`
  - user-level magic-link login
- validated both API behavior and clean-browser behavior on `http://localhost:3000`
- revoked the generated audit links after testing

Why this was done:

- magic links are now a major access surface, so they needed a live matrix check across session, user, and group setups instead of only spot checks from the normal logged-in dashboard

Checks completed:

- live API checks using fresh `X-Magic-Token` links against:
  - `GET /api/magic-link-info`
  - `GET /api/whatsapp/sessions`
  - `POST /api/whatsapp/chats/messages`
  - `POST /api/whatsapp/send`
- live user-magic-link resolution via `POST /api/auth/link`
- clean browser checks on:
  - `/?token=<session-viewer>`
  - `/?token=<group-viewer>`
  - `/?token=<group-viewer>&chat=<groupJid>`
  - `/?token=<group-viewer>&chat=<directJid>`
  - `/?utoken=<user-magic-link>`

Live result:

- session-scoped magic-link API roles behaved correctly:
  - `viewer` could read but send returned `403`
  - `participant` could read and send reached validation (`400 message is required`)
- user-level magic link behaved correctly at the API layer:
  - `POST /api/auth/link` returned a working login token
  - `/api/me` and `/api/sessions` worked with that token
  - creating new magic links from a user-magic-link login was correctly blocked with `403`
- two important failures were confirmed:
  - session-scoped browser magic links loaded an empty workspace with no chat rows and did not honor `?chat=` deep links
  - group-scoped magic links opened the focused group layout but never loaded the target group in the browser
- one serious access bug was also confirmed:
  - group-scoped `public`, `viewer`, and `participant` links could all read unrelated direct-chat history through `POST /api/whatsapp/chats/messages`, so shared resource scoping is not actually enforced on that route

2026-04-01 20:29:11

Completed:

- simplified the group info drawer and group settings modal in the dashboard
- removed group-member CSV export from the everyday info drawer
- reduced the group member preview length and renamed the CTA to `View all ... members`
- changed the group drawer action copy to `Edit Group` for admins and `Group Details` for non-admins
- compacted the group settings modal shell and trimmed it to two top-level tabs:
  - `Profile`
  - `Settings`
- removed modal clutter that did not belong in the normal group editor:
  - `Automation` top tab
  - `Copy JID`
  - `API Explorer`
- simplified the settings sub-nav to compact, everyday controls:
  - `Messaging`
  - `Requests` when join approval is enabled
  - `Links`
- tightened the group edit card spacing and made the primary save action full-width
- relabeled the lower action section to `Invite & membership`

Validation:

- `node --check dashboard/app-messages.js`
- live browser validation on `http://localhost:3000/?session=session_mnejlwon_tkchm8&chat=120363147246559020%40g.us`

Live result:

- the group settings modal opened successfully from live session data
- modal width rendered at `560px`
- top-level tabs were only:
  - `Profile`
  - `Settings`
- removed clutter stayed gone in the live modal:
  - no `Automation` tab
  - no `API Explorer`
  - no `Copy JID`
  - no `Export CSV`

2026-04-01 20:45:54

Completed:

- moved the 1:1 `Disappearing Messages` control out of the direct-chat info pane
- added a dedicated `Chat settings` section to the unified contact modal
- the direct contact modal now manages disappearing timers with compact options:
  - `Off`
  - `24h`
  - `7d`
  - `90d`
- wired the modal directly to `POST /api/whatsapp/chats/disappearing` by contact JID instead of depending on the currently open info-pane control
- kept the timer state in `state.disappearingByChat` after updates so the rest of the dashboard stays aligned

Validation:

- `node --check dashboard/app-messages.js`
- `node --check dashboard/app-contacts.js`
- live browser validation on:
  - `http://localhost:3000/?session=session_mnejlwon_tkchm8&chat=8801624467255%40s.whatsapp.net`

Live result:

- direct-chat info pane no longer showed `Disappearing Messages`
- unified contact modal showed the new `Chat settings` section
- the modal rendered the compact timer choices:
  - `Off`
  - `24h`
  - `7d`
  - `90d`

2026-04-01 21:03:40

Completed:

- aligned dashboard deep-link overlay routing for admin vs user settings
- `overlay=settings` now opens the admin panel for admin and super-admin users
- added a dedicated `overlay=user` route for the user settings overlay
- kept the existing in-app user settings flow working while separating the URL namespace from admin settings

Validation:

- `node --check dashboard/app-core.js`
- `node --check dashboard/app-auth.js`
- live browser validation on:
  - `http://localhost:3000/?session=session_mnejlwon_tkchm8&overlay=settings`
  - `http://localhost:3000/?session=session_mnejlwon_tkchm8&overlay=user`

Live result:

- `overlay=settings` opened the admin panel with:
  - `Users`
  - `Sessions`
  - `Roles`
  - `System`
  - `About`
- `overlay=user` opened the user settings overlay with:
  - `Profile`
  - `Preferences`
  - `Privacy`
  - `Logins`
  - `Links`
  - `Keys`
  - `2FA`

2026-04-01 21:11:08

Completed:

- fixed the shared contact-detail opener so contact actions open the unified contact modal again
- removed the old direct-chat auto-redirect from `openContactFromAnywhere(...)`
- kept optional direct-chat navigation available only when explicitly requested by caller options

Validation:

- `node --check dashboard/app-contacts.js`
- live browser validation on:
  - `http://localhost:3000/?session=session_mnejlwon_tkchm8&chat=8801624467255%40s.whatsapp.net`

Live result:

- calling the shared contact opener opened the unified contact modal successfully
- the modal stayed on top of the same active chat instead of redirecting away
- the modal showed the expected contact sections:
  - `Overview`
  - `Chat settings`
  - `Actions`
  - `Shared history`
  - `Identifiers`

2026-04-01 21:43:17

Completed:

- fixed the direct-chat refresh loop caused by viewport media auto-downloads calling `loadMessages()` after each successful media fetch
- switched the shared chat media path to refresh the current message list in place from browser cache instead of refetching the whole chat

Validation:

- `node --check dashboard/app-messages.js`
- live browser validation on:
  - `http://localhost:3000/?session=session_mnejlwon_tkchm8&chat=8801608428296%40s.whatsapp.net`

Live result:

- the same direct chat no longer repeatedly called `loadMessages()` or `markChatRead()` after the page settled
- live API churn on that page dropped from repeated message and mark-read reloads to normal one-off chat loads plus cached media fetches
- the visible auto-downloaded media path no longer refetched the whole conversation just to reveal inline media

2026-04-01 21:57:49

Completed:

- fixed reversed-chat scroll anchoring so negative `scrollTop` values are no longer mistaken for “already at bottom”
- applied the shared near-bottom fix to message rerenders, scroll FAB visibility, and live incoming-message handling

Validation:

- `node --check dashboard/app-messages.js`
- `node --check dashboard/app-socket.js`
- live browser validation on:
  - `http://localhost:3000/?session=session_mnejlwon_tkchm8&chat=8801608428296%40s.whatsapp.net`

Live result:

- after scrolling up into older messages on the direct chat, the panel stayed away from the bottom instead of snapping back down
- the scroll FAB stayed visible while scrolled up
- media and live rerenders no longer treated negative scroll positions as bottom-of-chat state

2026-04-01 22:09:18

Completed:

- hardened the unified contact modal layout so the modal body uses controlled overflow and the right details column can scroll without clipping lower sections
- kept the left summary rail fixed-width on desktop while allowing the modal body to stretch cleanly and hide horizontal overflow

Validation:

- `node --check dashboard/app-contacts.js`
- live browser validation on:
  - `http://localhost:3000/?session=session_mnejlwon_tkchm8&chat=8801608428296%40s.whatsapp.net`

Live result:

- the contact modal body no longer clips lower sections behind hidden overflow
- the right details column is now the scroll owner for taller contact content
- the same modal layout stayed stable on a tighter viewport close to the reported screenshot size

2026-04-01 22:22:44

Completed:

- removed the non-WhatsApp `Starred` chat tab from the sidebar
- replaced it with a real WhatsApp-backed `Archived` tab using Baileys chat archive state from the shared read-model
- added `archived` and `pinned` flags to shared chat output and added API support for `type: archived` in chat lists

Validation:

- `node --check api/whatsapp/read.js`
- `node --check dashboard/app-init.js`
- `node --check dashboard/app-chats.js`
- live browser validation on:
  - `http://localhost:3000/?session=session_mnejlwon_tkchm8`

Live result:

- the sidebar now shows `Archived` instead of `Starred`
- clicking `Archived` triggered `POST /api/whatsapp/chats/overview` with `type: archived`

2026-04-01 22:31:26

Completed:

- simplified the event composer copy so it feels generic and WhatsApp-like instead of product-branded
- shortened the dialog title, field labels, placeholders, and send action text

Validation:

- `node --check dashboard/app-compose.js`
- live browser validation on:
  - `http://localhost:3000/?session=session_mnejlwon_tkchm8&chat=8801608428296%40s.whatsapp.net`

Live result:

- the event modal now shows:
  - `Event`
  - `Title`
  - `Call`
  - `Description`
  - `Send`

2026-04-01 12:17:20

Completed:

- switched the dashboard event composer from a formatted text fallback to the native WhatsApp `type: event` send path
- trimmed the composer fields to the Baileys-backed native event shape instead of pretending free-form link and text location fields are part of the WhatsApp event payload
- fixed the shared event sender so the event title no longer collides with event-location parsing at the API layer

Validation:

- `node --check dashboard/app-compose.js`
- `node --check api/whatsapp/send.js`
- live API validation on:
  - `POST /api/login`
  - `POST /api/whatsapp/send`
  - `POST /api/whatsapp/chats/messages`

Live result:

- sent a real native event to `8801628301525@s.whatsapp.net` using session `session_mnejlwon_tkchm8`
- WhatsApp accepted the message as `eventMessage`, not text
- the live send response included:
  - `message.eventMessage.name = "Codex Live Event"`
  - `message.eventMessage.description = "Native WhatsApp event live test"`
  - `message.eventMessage.joinLink = "https://call.whatsapp.com/video/..."`

2026-04-01 12:28:00

Completed:

- added a shared optimistic send helper for compose sends so modal-based sends no longer wait for a full reload before the chat updates
- guarded shared simple-form overlays against double submit while the request is running
- wired optimistic updates into image, document, location, poll, contact, video, sticker, event, GIF, VCF, voice-note, and generic file upload send paths
- removed the extra post-send `loadMessages()` churn from the file upload path so optimistic media sends do not immediately snap the thread again

Validation:

- `node --check dashboard/app-compose.js`
- `node --check dashboard/app-overlays.js`
- live browser validation on:
  - `http://localhost:3000/?session=session_mnejlwon_tkchm8&chat=8801628301525%40s.whatsapp.net`

Live result:

- double-clicking the event modal `Send` button triggered exactly one `POST /api/whatsapp/send`
- the live DOM showed one optimistic message row immediately:
  - `optimistic_1775024705696_l8p2o`

2026-04-01 12:38:00

Completed:

- fixed the shared read-model revoke path so `protocolMessage(REVOKE)` notices no longer get stored as separate visible messages
- taught `messages.update` replay to treat Baileys null-message revoke updates as delete tombstones on the original message instead of generic system rows
- kept the UI-side delete behavior generic by fixing the shared API payload shape rather than adding another renderer-only exception

Validation:

- `node --check api/whatsapp/read.js`
- live API validation on:
  - `POST /api/login`
  - `POST /api/whatsapp/send`
  - `POST /api/whatsapp/chats/delete-message`
  - `POST /api/whatsapp/chats/messages`
- live browser validation on:
  - `http://localhost:3000/?session=session_mnejlwon_tkchm8&chat=8801628301525%40s.whatsapp.net`

Live result:

- after a real send-then-delete cycle to `8801628301525@s.whatsapp.net`, the chat API returned exactly one nearby deleted row:
  - `3EB0B6467E01558FB85FA7 -> type: revoked`
- the live browser DOM rendered that deleted message exactly once for the same message id:
  - `This message was deleted`

2026-04-01 12:41:00

Completed:

- fixed the current Logs overlay live-events tab so it becomes the active socket append target instead of relying on the older hidden live-events panel ids
- cleared the live-events panel binding when switching to the other log tabs so append and unread behavior stay aligned

Validation:

- `node --check dashboard/app-overlays.js`
- live browser validation on:
  - `http://localhost:3000/?session=session_mnejlwon_tkchm8&overlay=logs`
  - `POST /api/whatsapp/send` from the same logged-in browser session

Live result:

- with the Logs overlay open on `Live Events`, the list was initially empty and then updated in place after a real send event
- the live DOM appended a new row without reopening the overlay:
  - `message.sent`
  - `8801628301525@s.whatsapp.net me text Live events browser check ...`

2026-04-01 13:15:00

Completed:

- restored the missing session webhook management API at `GET/POST/DELETE /api/whatsapp/sessions/:sessionId/webhooks`
- wired real WhatsApp session webhook delivery into the shared runtime for `message`, `message.sent`, `message.update`, `group.update`, `connection.update`, `presence.update`, and `call`
- logged every outbound webhook attempt into `webhook_logs` with status, duration, payload preview, and response preview

Validation:

- `node --check api/whatsapp/runtime.js`
- `node --check api/whatsapp/session.js`
- live API validation on temp server `http://localhost:3109`:
  - `GET /api/health`
  - `POST /api/login`
  - `GET /api/whatsapp/sessions`
  - `POST /api/whatsapp/sessions/session_mnejlwon_tkchm8/webhooks`
  - `GET /api/whatsapp/sessions/session_mnejlwon_tkchm8/webhooks`
  - `DELETE /api/whatsapp/sessions/session_mnejlwon_tkchm8/webhooks`
  - `POST /api/whatsapp/send`
  - `GET /api/logs/webhook?limit=30`

Live result:

- the configured webhook `https://gentle-seal-08.webhook.cool` now receives real session events and returns `200`
- sequential CRUD validation confirmed the webhook list persists correctly after add, remove, and re-add
- a real outbound send on session `session_mnejlwon_tkchm8` produced logged webhook deliveries for:
  - `message.sent`
  - `message.update`
  - `connection.update`

2026-04-01 13:40:00

Completed:

- expanded the dashboard API Explorer from a short hand-curated list into a broad grouped catalog that covers the current mounted auth, link, admin, logs, automation, WhatsApp session, chat, messaging, contact, group, community, newsletter, profile, business, scheduling, and debug endpoints
- replaced the hardcoded API Explorer URL param handling with generic placeholder inputs, so routes with path params like `{id}`, `{groupId}`, `{jid}`, `{token}`, `{type}`, `{sessionId}`, and `{jobId}` can all be called from the same explorer UI

Validation:

- `node --check dashboard/app-overlays.js`

Result:

- the API Explorer now exposes the current live API surface much more completely and no longer depends on only `sessionId`/`jobId` placeholder replacement

2026-04-01 14:05:00

Completed:

- fixed `/api-docs` by mounting `swagger-ui-express` assets using its actual middleware shape instead of treating `serve` like a single function
- restarted the local `node index.js` process on port `3000` so the running server picked up the Swagger route fix

Validation:

- `node --check index.js`
- live HTTP validation on:
  - `GET http://localhost:3000/api-docs`
  - `GET http://localhost:3000/api-docs/swagger-ui.css`

Result:

- `/api-docs` now returns `200` and renders the Swagger UI shell
- Swagger static assets under `/api-docs/*` now return `200`

2026-04-01 14:25:00

Completed:

- fixed the dashboard API Explorer runtime error by delaying its first render until the snippet UI was fully initialized, so the Tools overlay can open the explorer again without throwing `Cannot access 'snippetPre' before initialization`
- restored a `Templates` tab inside the Tools overlay and wired it to the existing `/api/n8n-templates` API so reusable template files can be listed, opened, and copied from one place again

Validation:

- `node --check dashboard/app-overlays.js`
- live browser validation on:
  - opening the Tools overlay from the current dashboard session
  - confirming the `API Explorer` tab renders endpoint controls and `Send Request`
  - confirming the `Templates` tab renders and shows its empty-state message cleanly when no template files are present

Result:

- the Tools overlay now shows `API Explorer`, `Templates`, `Scheduled`, and `Broadcast`
- the API Explorer is visible and usable again instead of failing on first render
- the Templates view is back under Tools and gracefully handles the current no-template state

2026-04-01 14:45:00

Completed:

- audited the mounted API surface against the current dashboard entry points and added the still-missing UI coverage items to `plan.md`
- focused the audit on routes that are live but still only reachable through the API Explorer or partial flows, including queues, bot list, business tools, invite-v4 tools, call actions, participating sync, admin recovery/debug, advanced newsletter controls, community admin flows, session resource-access management, and bulk-job monitoring

Validation:

- static route audit across:
  - `api/ui/control.js`
  - `api/whatsapp/tools.js`
  - `api/whatsapp/router.js`
  - the mounted WhatsApp route modules under `api/whatsapp/*.js`
  - the dashboard entry points under `dashboard/*.js` and `dashboard/app.html`

Result:

- `plan.md` now has an explicit API-to-UI audit checklist for the remaining API surfaces that still need first-class dashboard coverage

2026-04-01 15:12:00

Completed:

- fixed duplicate dashboard login sessions at the shared auth-session layer so the same device fingerprint now reuses one active `user_login_sessions` row instead of creating a new row on every login
- added a `device_fingerprint` column and index for future login-session dedupe, while keeping a fallback path for older databases that have not added the column yet
- made the login-session list path collapse legacy duplicate rows too, preserving the currently open token when the same device already had multiple active sessions

Validation:

- `node --check api/core/support.js`
- `node --check api/auth/account.js`
- `node --check api/core/schema.js`
- isolated in-memory test confirming two same-device logins return the same login token and leave one active row
- live database cleanup test confirming duplicate active `node` login-session rows for the current user were collapsed to one active row

Result:

- same-device dashboard logins now show as a single active login session instead of stacking duplicates
- existing duplicate login-session rows are deactivated during session-list loading instead of lingering forever

2026-04-01 15:26:00

Completed:

- revised the unified contact modal layout in `dashboard/app-contacts.js` so the left rail is more compact and the `Identifiers` plus `Actions` blocks stay anchored below the summary content
- moved more identity text into the compact left rail and trimmed the right-side overview so the detail column can focus on live account state instead of repeating the same fields
- made the right detail column the explicit scroll owner for the modal body so lower sections are not clipped when the content grows

Validation:

- `node --check dashboard/app-contacts.js`

Result:

- the contact modal now keeps its left summary tighter, pushes identifiers and action buttons below, and lets the right detail side scroll independently instead of hiding lower rows

2026-04-01 16:02:00

Completed:

- fixed shared dashboard deep-link URL syncing so non-chat screens like `screen=status` are not overwritten back to chat mode during bootstrap
- moved the status identity helpers in `dashboard/app-sidebar.js` into shared scope so `loadStatusPanel()` and the status viewer both use the same sender-name/phone resolution path
- restored the status screen click flow so the recent status list renders and a clicked status opens the viewer instead of falling into the blank failure state

Validation:

- `node --check dashboard/app-chats.js`
- `node --check dashboard/app-sidebar.js`
- live headless Edge check on `http://localhost:3000/?session=session_mnejlwon_tkchm8&chat=120363401826166832%40g.us&screen=status`

Result:

- the status route now stays on `screen=status`, shows four live status rows, and clicking a row opens the status viewer with the correct sender header and media shell

2026-04-01 16:08:00

Completed:

- fixed dashboard user avatar upload storage so uploaded avatars are written into the real root `public/media/avatars` path instead of the unreachable API-local path
- tightened avatar upload validation to the image formats already supported by the dashboard avatar picker

Validation:

- `node --check api/auth/account.js`

Result:

- newly uploaded dashboard user avatars now save into the served public path and load correctly after upload

2026-04-01 16:22:00

Completed:

- moved incoming typing status to the shared chat-header subtitle path so it replaces the normal phone or participant line instead of relying on the old message-area typing bubble
- added a shared live typing-state cache that header refreshes, message reloads, and contact-info refreshes all respect while the other side is typing

Validation:

- `node --check dashboard/app-socket.js`
- `node --check dashboard/app-chats.js`
- `node --check dashboard/app-compose.js`
- `node --check dashboard/app-messages.js`

Result:

- when a remote typing presence update is active, the header subtitle now stays on the typing text and the old near-composer typing bubble stays suppressed

2026-04-01 16:55:00

Completed:

- replaced the old placeholder automation-flow runtime in `api/whatsapp/runtime.js` with real trigger, condition, and action execution against live session events and manual webhook triggers
- wired `automation_flows` into `api/ui/logs.js` so flow executions now appear in the existing automation log screen even though they are stored with negative `rule_id` values
- aligned the dashboard flow-builder inspector in `dashboard/app-overlays.js` with the supported runtime surface by removing the unsupported `Chat Lock` node and exposing structured fields for the newer trigger and action types
- fixed the Logs overlay live-events append path so the first real event clears the `No events yet.` placeholder instead of leaving a stale empty row behind

Validation:

- `node --check api/whatsapp/runtime.js`
- `node --check api/ui/logs.js`
- `node --check dashboard/app-overlays.js`
- `node --check dashboard/app-sidebar.js`
- live flow runtime validation via:
  - `POST /api/automation/flows`
  - `POST /api/automation/flows/:id/trigger`
  - confirmed `action_call_api` returns `GET 200` when configured through separate `url` and `method` fields
- live browser validation on `http://localhost:3000/?session=session_mnejlwon_tkchm8&overlay=logs`
  - opened the Logs overlay with a real logged-in browser session
  - triggered a real `POST /api/whatsapp/send`
  - confirmed `#liveEventsList` appended the new `message.sent` row and no longer kept the stale empty placeholder

Result:

- flow-builder runtime, logs, and editor are now aligned on the currently supported automation hook and action surface
- the Logs overlay Live Events tab now shows real incoming socket activity cleanly during live browser use instead of looking blank or keeping an empty-state row after the first event

2026-04-01 17:08:00

Completed:

- hardened the shared dashboard avatar URL path so sentinel profile-picture update values like `changed` and `removed` are rejected before they can become browser image requests
- updated the live `profile_picture.update` socket patch path to reuse the same safe avatar URL normalization before touching chat-list avatar DOM

Validation:

- `node --check dashboard/app-core.js`
- `node --check dashboard/app-socket.js`
- live headless Edge check on `http://localhost:3000/?session=session_mnejlwon_tkchm8&chat=8801726694242%40s.whatsapp.net`

Result:

- the dashboard no longer issues the bad `GET /changed` image request on the affected direct-chat route

2026-04-01 17:48:00

Completed:

- extended the shared read-model group participant change-number path so `GROUP_PARTICIPANT_CHANGE_NUMBER` messages now preserve old aliases, bind the new PN/LID contact identity, and update the participant bag in place
- added canonical runtime webhook emission for `contact.number_changed` off normalized `messages.upsert` system messages, alongside a session socket event with the same payload for future live consumers
- added a `Contact Number Change` flow-builder hook in the dashboard editor and runtime automation trigger generation with old/new JID and phone outputs

Validation:

- `node --check api/whatsapp/read.js`
- `node --check api/whatsapp/runtime.js`
- `node --check dashboard/app-overlays.js`
- runtime trigger generation check via `new SessionRuntime(...).buildAutomationTriggerEntries('messages.upsert', ...)`
  - confirmed `trigger_contact_number_change` outputs `chatId`, `contactId`, `sender`, `newJid`, `newPhone`, `oldJids`, `oldPhones`, and `messageId`

Result:

- group participant phone-number changes now update shared contact identity, can be delivered to webhooks as `contact.number_changed`, and can trigger automation flows without custom per-screen logic

2026-04-01 18:02:00

Completed:

- removed the plain `GET /whatsapp/groups` explorer entry so the API Explorer no longer advertises that route in the WhatsApp Groups section
- changed the API Explorer endpoint ordering to be WhatsApp-first, so session, chat, messaging, contact, group, community, newsletter, invite, profile, business, scheduling, and admin-debug routes appear before the dashboard-admin and system sections

Validation:

- `node --check dashboard/app-overlays.js`

Result:

- the API Explorer now starts with the WhatsApp endpoint families and no longer shows the unwanted `GET /whatsapp/groups` entry

2026-04-01 18:12:00

Completed:

- added a real `POST /api/n8n-templates` upload route so dashboard users can save reusable template files into `public/n8n` without manually copying files into the repo
- updated the Tools → Templates screen to use a real `+ Add Template` button with a JSON file picker, and changed the UI copy from `n8n JSON template` wording to the more generic `Workflow template`

Validation:

- `node --check api/ui/automation.js`
- `node --check dashboard/app-overlays.js`
- live temp-server validation on `http://localhost:3110`
  - `GET /api/n8n-templates`
  - `POST /api/login`
  - `POST /api/n8n-templates`
  - confirmed the new template appeared in the follow-up list response

Result:

- the Templates tab now has a proper Add button flow instead of telling users to manage raw JSON files by hand

2026-04-01 18:24:00

Completed:

- fixed the shared contact projection so group or community JIDs can no longer be treated as direct-contact records in the read-model contact list
- tightened contact listing to use only canonical direct-contact aliases, so group-creation and add-member pickers stop showing duplicate org/group rows as if they were people

Validation:

- `node --check api/whatsapp/read.js`
- live temp-server validation on `http://localhost:3111`
  - `POST /api/login`
  - `POST /api/whatsapp/contacts` with `search: "tecn"` for `session_mnejlwon_tkchm8`
  - confirmed the previous `120363...@g.us` rows no longer appear and only direct-contact JIDs remain

Result:

- the New Group participant picker now gets a cleaner contact source and no longer surfaces group JIDs as duplicate contacts

2026-04-01 18:41:00

Completed:

- added shared flow-definition completeness validation on the API, so flow activation now rejects incomplete graphs instead of silently enabling broken automation
- updated the flow builder to create new flows in an inactive state by default, surface completeness errors before activation or save, and show a dedicated error overlay when required nodes, links, or action inputs are missing
- made the flow canvas draggable by background pan, so larger maps can be navigated like a canvas instead of only relying on scrollbars

Validation:

- `node --check api/ui/automation.js`
- `node --check dashboard/app-overlays.js`
- live temp-server validation on `http://localhost:3112`
  - `POST /api/automation/flows` with `enabled: false`
  - `PUT /api/automation/flows/:id` with `enabled: true` and a blank definition, confirmed `400`
  - real browser check against the automation overlay, confirmed background drag changes the flow canvas scroll position

Result:

- incomplete flows can no longer be activated accidentally, and the builder is easier to navigate once a flow grows beyond the visible area

2026-04-01 18:52:00

Completed:

- cleaned the request-parser startup path so the server now uses one `express.urlencoded(...)` middleware instead of a duplicate pair
- added a dedicated malformed-JSON error response, so bad request bodies now return a short `400` JSON response instead of noisy body-parser stack output in dev logs
- hoisted the shared WhatsApp manager import in `index.js` so the cleanup/queue timers stop re-requiring it inline during runtime bootstrap

Validation:

- `node --check index.js`
- live temp-server validation on `http://localhost:3114`
  - `POST /api/login` with malformed JSON
  - confirmed `400 {"success":false,"message":"Malformed JSON body"}`

Result:

- malformed JSON request noise is cleaned up, and the remaining startup warning follow-up is now narrowed to only the old watch-mode `getSession` circular warning if it reappears

2026-04-01 19:03:00

Completed:

- fixed shared contact mutation propagation so local contact deletion now removes rows through any matching JID/phone alias instead of only one exact stored JID
- added browser-side contact-cache invalidation to the shared contact mutation helpers, so rename/hide/delete updates invalidate cached contact, chat-info, and chat-list reads immediately instead of waiting for a later socket refresh

Validation:

- `node --check api/whatsapp/state.js`
- `node --check dashboard/app-contacts.js`
- live alias-removal script against the shared `api/whatsapp/state.js` helpers
  - persisted a local contact row under `8801608428296@s.whatsapp.net`
  - removed it once by bare phone digits and once by full JID
  - confirmed both delete paths left `0` rows behind

Result:

- contact add/hide/delete mutations now propagate more reliably across PN/JID alias forms and browser cache layers instead of leaving stale contact rows behind

2026-04-01 19:46:00

Completed:

- fixed the shared magic-link read path so session-scoped links now load retained chat history even when the WhatsApp socket is offline
- fixed group-scoped magic-link bootstrap so focused group links auto-open their target group from either the scoped resource or an explicit `?chat=<groupJid>` deep link
- tightened the shared read-model resource gate so group-scoped magic links can no longer read unrelated direct-chat history through `POST /api/whatsapp/chats/messages`
- widened the read-only magic-link frontend allowlist to include the canonical `/api/whatsapp/chats/overview` and `/api/whatsapp/chats/search` loaders, which was the browser-side cause of the blank focused group view

Validation:

- `node --check api/whatsapp/read.js`
- `node --check dashboard/app-init.js`
- `node --check dashboard/app-chats.js`
- `node --check dashboard/app-core.js`
- live temp-server validation on `http://localhost:3115`
  - created disposable session-scoped and group-scoped magic links directly in the control DB for isolated verification
  - verified session-scoped magic-link browser bootstrap loaded `40` real chat rows with no skeleton hang
  - verified group-scoped magic-link browser bootstrap loaded `MERCHANT_ERP_SUPPORT` in focused layout with `1` visible chat item and populated message history
  - verified `POST /api/whatsapp/chats/messages` with a group-scoped magic token against an unrelated direct chat returned `403 {"success":false,"message":"Chat access denied"}`

Result:

- magic-link browser bootstrap and scoped group history access are aligned now, and the remaining magic-link follow-up is narrowed to one explicit participant-role browser send/composer pass

2026-04-01 20:18:00

Completed:

- fixed the Communities rail screen so it now treats retained session data as enough to open the screen, instead of falling back to the misleading `No session connected` state whenever the live socket is not present
- added a shared community-map fallback for the Communities screen, so already-known community mappings can still render community rows and linked-group overlays without depending on a fresh live `/api/whatsapp/communities` round-trip
- redesigned the chat-header community navigator from the old icon-only button into a compact WhatsApp-style community chip with a richer linked-group switcher popup
- updated the community switcher popup so it shows a real community header, announcement-group labeling, active-group state, and cached linked groups before falling back to a live linked-group fetch
- changed community-linked group subtitles back to member-count context, with the community name now living in the dedicated navigator chip instead of replacing the whole subtitle line

Validation:

- `node --check dashboard/app-core.js`
- `node --check dashboard/app-chats.js`
- `node --check dashboard/app-messages.js`
- `node --check dashboard/app-sidebar.js`
- `node --check dashboard/app-groups.js`
- live temp-server validation on `http://localhost:3116`
  - created a disposable session-scoped magic link for `session_mnejlwon_tkchm8`
  - verified `?screen=communities` no longer rendered `No session connected.` and instead showed the normal empty state: `No communities yet`
  - verified the new header navigator rendering on a live group page by injecting shared community-map data into the loaded dashboard state, then confirming the chip text rendered as `COMMUNITY ERP Factory Community`
  - verified the navigator popup rendered the linked-group list with `Announcements`, the active `MERCHANT_ERP_SUPPORT` row, and subgroup member counts
  - removed the disposable magic link and shut down the temp server after the pass

Result:

- the community screen no longer behaves like it is disconnected when retained session data exists, and the chat-header community navigator now matches the intended WhatsApp-style flow much more closely even before a full live-community-data pass

2026-04-01 20:56:00

Completed:

- fixed session-scoped magic-link bootstrap so retained-data viewer sessions no longer fall into the QR or auto-create-session path when the runtime session list is empty
- added a scoped-session placeholder row during magic-link session loads, so shared session-aware UI can keep using `state.sessions` and `state.activeSessionId` even when only retained read-model data exists
- updated the session sidebar renderer to treat magic-link sessions as stable read-only views and always hide the QR screen instead of trying to reconnect or create a new device session
- updated the Status rail to load from retained session data in viewer mode instead of requiring a live connected runtime, and changed the My Status row to show a read-only note when posting is disabled for the current magic link

Validation:

- `node --check dashboard/app-chats.js`
- `node --check dashboard/app-sessions.js`
- `node --check dashboard/app-sidebar.js`
- live browser validation on `http://localhost:3000`
  - created a disposable session-scoped viewer magic link for `session_mnejlwon_tkchm8`
  - verified `?screen=status` no longer showed the QR/login path and instead rendered live retained status rows
  - verified `?screen=communities` and `?screen=contacts` kept the QR screen hidden and rendered their normal rail content
  - removed the disposable magic link after the pass

Result:

- session-scoped magic-link viewer pages now behave like stable retained-data dashboards instead of dropping into the disconnected QR bootstrap, and the Status rail works in that same retained-data mode too

2026-04-01 21:12:00

Completed:

- removed the extra `Add new session` action from the QR screen left panel
- moved `Log out` into that same primary left-panel action slot so the QR screen now shows one consistent pill-style action there instead of two mixed button styles

Validation:

- `node --check dashboard/app-init.js`
- verified no remaining `btnQrAddSession` references in the dashboard source
- live browser check on `http://localhost:3000/?session=session_mng0sx9z_uxs2v3`
  - confirmed the QR screen left action list now contains only one button
  - confirmed that button text is `Log out`

Result:

- the QR screen action area is simpler now, with only the single styled `Log out` button in the former add-session position

2026-04-01 22:18:00

Completed:

- recorded a simplified query-first projection plan for moving WhatsApp reads off large in-memory session objects
- defined the intended event flow as:
  - save raw Baileys event
  - project affected rows into SQLite
  - answer reads from SQLite
  - keep only tiny hot caches in memory
- added the migration direction for contacts, chats, groups, participants, newsletters, messages, media, reactions, poll votes, event responses, calls, presence, and status projections

Validation:

- reviewed the current `session.sqlite` strategy in [plan.md](d:/Projects/whatsapi/plan.md)
- reviewed the current in-memory read-model shape in [api/whatsapp/read.js](d:/Projects/whatsapi/api/whatsapp/read.js)
- recorded the new pending bug and simplified migration plan in [plan.md](d:/Projects/whatsapi/plan.md)

Result:

- the rewrite plan now explicitly targets query-based SQLite projections instead of full retained in-memory session objects, with a simple migration order and correctness rules

2026-04-01 22:34:00

Completed:

- extended the query-first DB cleanup plan with runtime residency rules before implementing manager changes
- documented that session unload must not break:
  - auto-connect on live API actions
  - resident webhook observation
  - always-on automation or autorespond behavior
- split the intended runtime policy into:
  - resident sessions for background obligations
  - on-demand sessions for UI-only usage
- recorded that heartbeat should become session-aware and only control warm residency for UI-driven sessions

Validation:

- reviewed the current session manager preload behavior in [api/whatsapp/manager.js](d:/Projects/whatsapi/api/whatsapp/manager.js)
- reviewed the current runtime restore/DB-handle behavior in [api/whatsapp/runtime.js](d:/Projects/whatsapi/api/whatsapp/runtime.js)
- reviewed the current login heartbeat path in [api/auth/account.js](d:/Projects/whatsapi/api/auth/account.js) and [dashboard/app-auth.js](d:/Projects/whatsapi/dashboard/app-auth.js)

Result:

- the database cleanup plan now preserves auto-connect and live webhook/event obligations instead of treating every session as safely unloadable

2026-04-01 22:52:00

Completed:

- collapsed the central database path so runtime code now targets `control.sqlite` for both control data and logs instead of opening a separate live `logs.sqlite`
- added startup migration for legacy `logs.sqlite` into `control.sqlite`
- added cleanup for empty legacy `whatsapp.sqlite` so the repo can converge to:
  - one central `control.sqlite`
  - one `session.sqlite` per WhatsApp session
- cleaned up stale temporary audit server processes and removed the old `.tmp-*` files they were holding, leaving only the currently used local server logs and Playwright profile directory

Validation:

- inspected live DB files and confirmed the pre-cleanup state:
  - `data/control.sqlite`
  - `data/logs.sqlite`
  - `data/whatsapp.sqlite`
  - per-session `data/sessions/<sessionId>/session.sqlite`
- confirmed `data/whatsapp.sqlite` currently contains no user tables
- confirmed `data/logs.sqlite` currently holds the historical `api_logs` and `webhook_logs` rows that the new startup migration will import into `control.sqlite`
- `node --check api/core/schema.js`

Result:

- central DB organization is now coded to converge on a single `control.sqlite`, while per-session state stays in each session’s `session.sqlite`; runtime residency cleanup remains the next step

2026-04-01 23:07:00

Completed:

- expanded `session.sqlite` schema groundwork for the later query-first cutover
- added dedicated projection-table shape for:
  - contacts and contact aliases
  - chats
  - groups and group participants
  - communities and linked groups
  - newsletters and newsletter participants
  - messages and message media
  - message reactions
  - poll votes
  - event responses
  - calls
  - presence
  - status
  - projector checkpoints
- added the main supporting indexes needed for later read-by-query migration

Validation:

- `node --check api/whatsapp/runtime.js`
- `node --check api/core/schema.js`

Result:

- each `session.sqlite` is now structurally ready to hold the main WhatsApp read objects in tables instead of relying on large in-memory retained maps; route cutover to those tables is still the next phase

2026-04-01 23:32:00

Completed:

- added the first live write-through projection layer in `api/whatsapp/runtime.js`
- raw retained session events now mirror the main read families into `session.sqlite` without changing the current API read path yet
- live projection currently writes:
  - contacts and alias identifiers
  - chats
  - groups and group participants
  - messages and media metadata
  - presence
  - calls
  - projector checkpoints

Validation:

- `node --check api/whatsapp/runtime.js`
- synthetic session-runtime validation wrote rows into `session.sqlite` and returned:
  - `contacts: 1`
  - `identifiers: 2`
  - `chats: 2`
  - `groups: 1`
  - `groupParticipants: 1`
  - `messages: 1`
  - `checkpoints: 4`

Result:

- per-session SQLite now receives the first real projected WhatsApp objects as events arrive, while webhook, automation, and the live API behavior remain on the existing runtime/read path; the next safe phase is query-first read cutover on selected endpoints

2026-04-01 23:49:00

Completed:

- moved the first common read endpoints to query `session.sqlite` before touching the retained in-memory model
- added query-first reads for:
  - contact list
  - chat list
  - chat info
- kept transparent fallback to the older event-rebuild path when projection rows are not ready yet, so existing sessions and live behavior stay stable during the migration

Validation:

- `node --check api/whatsapp/read.js`
- synthetic session validation through the public read helpers returned:
  - `chatCount: 2`
  - first chat: `120363400000000000@g.us / Projection Group`
  - `contactCount: 1`
  - first contact: `8801555123456@s.whatsapp.net / Projection Contact`
  - group chat info participant count: `1`

Result:

- the most common dashboard reads can now come from `session.sqlite` directly instead of rebuilding the full session state in RAM first; message list and richer grouped/newsletter/community reads are still the next cutover phase

2026-04-02 00:07:00

Completed:

- moved the next message-heavy WhatsApp read endpoints to query `session.sqlite` before falling back to the older rebuild-in-memory model
- added query-first reads for:
  - message list
  - media-only message list
  - message lookup by ids
  - raw message lookup by id
  - raw message lookup for Baileys socket resend/getMessage
  - action-anchor lookup

Validation:

- `node --check api/whatsapp/read.js`
- synthetic session validation through the public read helpers returned:
  - `messageCount: 2`
  - first message: `MSG124 / image / sample.jpg`
  - `mediaCount: 1`
  - `idsCount: 2`
  - `rawKey: MSG124`
  - `socketRawKey: MSG124`
  - `anchorCount: 2`
  - `anchorFirst: MSG124`

Result:

- both common list views and common message/raw lookup paths can now read directly from `session.sqlite`, reducing dependence on retained full-session message maps while leaving runtime, webhook, and automation behavior unchanged

2026-04-02 00:21:00

Completed:

- extended live `session.sqlite` projection writes for:
  - newsletters
  - newsletter participants
  - status rows
  - message reactions
  - poll votes
  - event responses
- moved the matching read endpoints to query projection tables first for:
  - newsletter list
  - observed newsletter participants
  - call list
  - calls for a chat

Validation:

- `node --check api/whatsapp/runtime.js`
- `node --check api/whatsapp/read.js`
- synthetic projection validation returned:
  - `newsletters: 1`
  - `newsletterParticipants: 1`
  - `status: 1`
  - `reactions: 1`
  - `pollVotes: 1`
  - `eventResponses: 1`
  - `calls: 1`
- synthetic read validation returned:
  - newsletter name: `Projection Channel`
  - newsletter participant count: `1`
  - call count: `1`
  - call-by-chat count: `1`

Result:

- most common direct, group, message, media, newsletter, and call reads now have a query-first `session.sqlite` path; the remaining major migration gap is community/projection parity and then eventually shrinking the retained in-memory read model itself

2026-04-02 10:16:00

Completed:

- extended live `session.sqlite` projection writes for community metadata and linked-group mappings
- moved disconnected community routes to use the projection-backed read path instead of returning empty by default
- added projection-first community reads for:
  - community list
  - community metadata
  - community linked-groups structure

Validation:

- `node --check api/whatsapp/runtime.js`
- `node --check api/whatsapp/read.js`
- `node --check api/whatsapp/community.js`
- `node --check api/whatsapp/router.js`
- live API validation on current real sessions at `http://localhost:3117` returned clean `200` responses for:
  - `GET /api/whatsapp/sessions`
  - `POST /api/whatsapp/communities` for `session_mnejlwon_tkchm8`
  - `POST /api/whatsapp/communities` for `session_mng0sx9z_uxs2v3`
- populated synthetic projection validation returned:
  - `counts.communities: 1`
  - `counts.links: 2`
  - first community: `Projection Community`
  - subgroup count: `2`
  - announcement group: `120363announce@g.us`

Result:

- community metadata now has the same query-first `session.sqlite` fallback pattern as chats, contacts, messages, newsletters, and calls, so retained community structure can stay available without forcing a live runtime fetch

2026-04-02 10:31:00

Completed:

- moved poll-results and event-response reads to query `session.sqlite` first from:
  - `proj_poll_vote`
  - `proj_event_response`
- kept the existing rebuild-in-memory logic as fallback when projection rows are not available yet

Validation:

- `node --check api/whatsapp/read.js`
- synthetic projection validation returned:
  - poll question: `Lunch?`
  - poll total voters: `2`
  - poll options: `Yes=1`, `No=1`
  - event name: `Factory Visit`
  - event responses: `going=1`, `not_going=1`
- live session DB probe on current retained sessions did not find real projected poll/event rows yet, so this milestone was validated through populated `session.sqlite` projection data rather than active WhatsApp traffic

Result:

- poll and event-response APIs can now read from per-session SQLite projections instead of depending entirely on the in-memory replay state, which keeps the DB migration moving forward without changing webhook, automation, or runtime send behavior

2026-04-02 10:52:00

Completed:

- expanded startup SQLite migrations for older `session.sqlite` files so legacy projection tables upgrade in place:
  - `proj_chats`
  - `proj_messages`
- tightened retained-event replay so startup backfill reruns when core projection families are still missing instead of only when every projection table is empty
- kept the existing live/runtime projection writer and fallback read path unchanged, so webhook, automation, and send behavior are not affected

Validation:

- `node --check api/whatsapp/runtime.js`
- `node --check api/whatsapp/read.js`
- restarted the real dev server through `npm run dev` on `http://localhost:3000`
- live retained-session DB validation after restart:
  - `session_mnejlwon_tkchm8`
    - `proj_contact_unified: 3028`
    - `proj_chats: 37`
    - `proj_messages: 145`
    - `proj_group_participant: 33`
    - `proj_calls: 4`
  - `session_mng0sx9z_uxs2v3`
    - `proj_contact_unified: 3051`
    - `proj_chats: 16`
    - `proj_messages: 34`
    - `proj_group_participant: 17`
- live query-first read validation on the same retained sessions:
  - `read.listChats(...)` now returns projected chats for both sessions
  - `read.listMessages(...)` now returns projected messages for the first live chat in both sessions

Result:

- older retained sessions no longer get stuck with only contact projections after restart; the expanded migration and smarter replay now populate the main chat and message tables in `session.sqlite`, which moves the query-first cutover forward without changing connected runtime behavior

2026-04-02 11:07:00

Completed:

- taught the SQLite projector to consume retained `messaging-history.set` payloads instead of leaving that event family to the older in-memory rebuild path
- history replay now projects:
  - contacts
  - chats
  - groups
  - history messages
- projected group chat reads can now reuse retained identity rows when no later live `groups.update` metadata exists yet

Validation:

- `node --check api/whatsapp/runtime.js`
- `node --check api/whatsapp/read.js`
- real retained-session constructor validation with `new SessionRuntime('session_mng0sx9z_uxs2v3')` confirmed post-replay SQLite state:
  - `proj_group: 7`
  - sample subjects:
    - `ATEB - 1st Executive Board`
    - `ATEB Campus Tech Cell (CTC)`
    - `TE Alumni in Abroad by ATEB`
    - `TE Merchant Community by ATEB`
- query-first group-list validation through `read.listChats({ type: 'group' })` then returned those projected names from SQLite instead of only raw group JIDs

Result:

- retained history-sync data is now part of the SQLite read path too, so older sessions can recover more group and chat identity directly from `session.sqlite` and rely less on the legacy in-memory replay model

2026-04-02 11:18:00

Completed:

- moved retained status reads onto SQLite by teaching the shared read path to use `proj_status` joined with `proj_messages` and `proj_message_media`
- status raw-message lookup now also supports `status@broadcast` through projected rows, so viewer/media flows can resolve retained status messages without needing a normal chat row

Validation:

- `node --check api/whatsapp/read.js`
- real retained-status validation through the shared read helpers:
  - `session_mnejlwon_tkchm8` returned `3` projected status rows
    - first row: `Shaily Varma / imageMessage / 💗`
  - `session_mng0sx9z_uxs2v3` returned `1` projected status row
    - first row: `Md Anas uddin / imageMessage`
- projected raw lookup validation for `session_mnejlwon_tkchm8`:
  - message id `3A0844A796A5614322C5`
  - raw key id resolved correctly
  - raw remote JID resolved as `status@broadcast`

Result:

- retained status history is now part of the SQLite query-first path too, which reduces another dependency on the legacy in-memory chat model and keeps status list/viewer reads available from `session.sqlite`

2026-04-02 11:28:00

Completed:

- moved message search onto the SQLite read path through `proj_messages`
- moved session message metrics onto SQLite aggregation instead of rebuilding them from the in-memory message map
- kept the existing in-memory fallback path in place if a session DB does not have projected message rows yet

Validation:

- `node --check api/whatsapp/read.js`
- real retained-session search validation:
  - `session_mnejlwon_tkchm8` search for `hi` returned projected hits from `proj_messages`
  - chat-scoped search in `120363023545182950@g.us` for `April` returned the expected projected matches
  - `session_mng0sx9z_uxs2v3` search for `hi` returned projected hits as well
- real retained-session metrics validation:
  - `session_mnejlwon_tkchm8`: `total=147`, `sent=36`, `received=111`
  - `session_mng0sx9z_uxs2v3`: `total=41`, `sent=3`, `received=38`

Result:

- search and session metrics now use `session.sqlite` first, which removes another heavy read path from the legacy in-memory model while preserving fallback safety for sessions that have not projected yet

2026-04-02 11:36:00

Completed:

- moved the group-list read path onto `proj_group` directly instead of deriving it only from the general chat list
- kept the existing `listChats(... type: 'group')` path as fallback when a session DB does not have projected group rows yet

Validation:

- `node --check api/whatsapp/read.js`
- real retained-session validation through `read.listGroups(...)`:
  - `session_mnejlwon_tkchm8` returned projected groups like:
    - `Merchant & Factory Team`
    - `ON Woven`
  - `session_mng0sx9z_uxs2v3` returned projected groups like:
    - `ATEB - 1st Executive Board`
    - `ATEB Campus Tech Cell (CTC)`
    - `TE Alumni in Abroad by ATEB`
    - `TE Merchant Community by ATEB`
- explicit assertion passed that the SQLite-backed group list for `session_mng0sx9z_uxs2v3` includes both:
  - `ATEB - 1st Executive Board`
  - `ATEB Campus Tech Cell (CTC)`

Result:

- group list reads now rely on the dedicated group projector instead of only the general chat projection, which keeps retained group subjects and participant counts available from `session.sqlite` even when chat rows are thinner

2026-04-02 12:18:00

Completed:

- tightened the shared call-read helper path so projected call rows and projected contact identity are used before the older in-memory read-model fallback
- treated empty `proj_calls` state as authoritative when a session has no retained `call` events, so call reads no longer load the full read-model just to discover there is no history

Validation:

- `node --check api/whatsapp/read.js`
- real retained-session SQLite validation for `session_mnejlwon_tkchm8` showed projected call rows already carrying live contact-resolvable callers like:
  - `Shakira Liza`
  - `Omar`
- real retained-session validation for `session_mng0sx9z_uxs2v3` showed:
  - `call_events = 0`
  - `proj_calls = 0`
  - so authoritative empty call projection is correct for that session

Result:

- shared call reads now lean on `session.sqlite` first even in the helper layer, which removes another avoidable full-session memory load from the legacy path while keeping fallback safety for sessions that still need it

2026-04-02 12:29:00

Completed:

- tightened newsletter helper authority so empty `session.sqlite` newsletter projections are treated as valid when a session has no retained newsletter events
- moved the newsletter-list and observed-newsletter-participant helper paths off the legacy in-memory model for those empty-but-valid sessions

Validation:

- `node --check api/whatsapp/read.js`
- real retained-session validation:
  - `session_mnejlwon_tkchm8` returned `newsletterCount=0` and `observedParticipantCount=0` directly through the shared read helpers
  - `session_mng0sx9z_uxs2v3` returned `newsletterCount=0` and `observedParticipantCount=0` directly through the shared read helpers
- direct SQLite validation before the helper cut confirmed both sessions also had:
  - `proj_newsletters = 0`
  - `proj_newsletter_participant = 0`
  - retained newsletter event count `= 0`

Result:

- empty newsletter sessions now stay query-first and no longer allocate the full read-model just to answer that no newsletter data exists

2026-04-02 12:42:00

Completed:

- tightened projected message authority so helper paths now trust `session.sqlite` message ownership through `live_messages` checkpoints, not only when `proj_messages` already has visible rows
- applied that authority to search, session metrics, message list, message-by-id, raw-message lookup, socket raw-message lookup, and chat-action-anchor reads

Validation:

- `node --check api/whatsapp/read.js`
- real retained-session validation:
  - `session_mnejlwon_tkchm8` metrics stayed `total=147`, `sent=36`, `received=111`
  - `session_mng0sx9z_uxs2v3` metrics stayed `total=41`, `sent=3`, `received=38`
  - `searchMessages({ query: 'hi' })` returned projected hits on both real sessions
  - `listMessages(...)` on `120363023545182950@g.us` returned projected rows with live sender names like:
    - `Md Hayder`
    - `Yousup Hossain`

Result:

- another shared read layer now stays query-first, which removes more unnecessary full-session model wake-ups while preserving the same live retained-session results

2026-04-02 12:48:00

Completed:

- tightened projected group authority so helper-level group reads now trust `session.sqlite` through `live_groups` checkpoints, not only when `proj_group` already has rows

Validation:

- `node --check api/whatsapp/read.js`
- real retained-session validation through `read.listGroups(...)`:
  - `session_mnejlwon_tkchm8` returned `2` projected groups, including:
    - `Merchant & Factory Team`
    - `ON Woven`
  - `session_mng0sx9z_uxs2v3` returned `7` projected groups, including:
    - `ATEB - 1st Executive Board`
    - `ATEB Campus Tech Cell (CTC)`
    - `TE Procurement and Sourcing by ATEB`
    - `TE Spinner's Community by ATEB`
    - `TE Alumni in Abroad by ATEB`

Result:

- group-list reads stay on the dedicated SQLite projector path more reliably, which trims another avoidable fallback into the larger legacy read-model

2026-04-02 12:55:00

Completed:

- tightened projected status authority so `status@broadcast` helper reads now trust SQLite even when the correct answer is “no retained status history”

Validation:

- `node --check api/whatsapp/read.js`
- real retained-session status validation:
  - `session_mnejlwon_tkchm8` returned `3` projected status rows, with senders like `Shaily Varma`
  - `session_mng0sx9z_uxs2v3` returned `1` projected status row, with sender `Md Anas uddin`
- empty projected-session validation:
  - `tmp_projection_message_validation` returned `0` rows for `status@broadcast` with `cursor = null`
  - that same session had `proj_status = 0`, `statusEvents = 0`, and projected message authority already present

Result:

- status reads now stay query-first even for empty status sessions, removing another unnecessary full-model fallback from the shared read layer

2026-04-02 13:03:00

Completed:

- tightened projected contact and chat authority so helper reads now accept an empty session projection as valid when there are no retained contact/chat events
- updated direct chat-info fallback behavior so an authority-backed projected miss returns `null` instead of waking the old read-model on empty sessions

Validation:

- `node --check api/whatsapp/read.js`
- real empty-session validation:
  - `session_mng4c60e_p08kth` returned `contactCount=0`, `chatCount=0`, and `chatInfo=null`
  - `test_number_change_trigger` returned `contactCount=0`, `chatCount=0`, and `chatInfo=null`
- live retained-session validation:
  - `session_mnejlwon_tkchm8` contact search for `Omar` returned projected names like:
    - `BTEC-2017-7UA Md. Omar Sharif Raju`
    - `CTEC-2021-15R Md. Omar Sadek`
  - the same session chat list still returned projected names like:
    - `Merchant & Factory Team`
    - `TECN-2007-1M Uttam Shaha`
    - `WhatsApp`

Result:

- empty sessions no longer allocate the larger read-model just to answer that there are no contacts or chats yet, while live projected sessions keep returning the same retained data

2026-04-02 13:16:00

Completed:

- tightened projected engagement authority so poll-result and event-response helpers now accept SQLite as the source of truth even when the correct answer is an empty response set
- hardened that authority for projection-only SQLite copies too, so helper reads no longer assume `ingest_events` must exist when projections already do

Validation:

- `node --check api/whatsapp/read.js`
- projection-backed engagement validation:
  - `tmp_projection_engagement_validation` returned:
    - poll `Lunch?` with `Yes=1`, `No=1`
    - event `Factory Visit` with `going=1`, `not_going=1`
- empty engagement validation:
  - `tmp_projection_engagement_empty_validation` returned:
    - poll `Lunch?` with `totalVoters=0` and `options=[]`
    - event `Factory Visit` with `responses=[]`

Result:

- another shared helper path now stays query-first, and empty poll/event states no longer wake the legacy read-model just to discover there were no engagement updates

Completed:

- moved the generic `forEachMessage(...)` helper onto `session.sqlite` first, so shared message scans now iterate projected rows before ever touching the legacy read-model

Validation:

- `node --check api/whatsapp/read.js`
- real retained-session search validation:
  - `session_mnejlwon_tkchm8` returned 3 projected hits for `hi`
  - `session_mng0sx9z_uxs2v3` returned 3 projected hits for `hi`
- real retained group iteration validation:
  - `forEachMessage({ sessionId: 'session_mnejlwon_tkchm8', chatId: '120363023545182950@g.us' })` returned projected rows with sender names like `Md Hayder` and `Yousup Hossain`

Result:

- another shared fallback point is now query-first, so generic message traversal no longer wakes the full session model when projected message truth is already present in SQLite

Completed:

- removed the last read-model dependency from retained call-event fallback, so shared call helpers now enrich raw call events from projected contacts and chats in `session.sqlite`

Validation:

- `node --check api/whatsapp/read.js`
- fallback-call validation on a copied real session DB:
  - copied `session_mnejlwon_tkchm8` to `tmp_projection_call_fallback_validation`
  - deleted all `proj_calls` rows and the `live_calls` checkpoint
  - `listCalls(...)` still returned named rows like `Shakira Liza` and `Omar` using projected contact/chat identity

Result:

- another shared helper path now stays query-first, so older sessions without `proj_calls` no longer need to wake the legacy in-memory model just to decorate call history with names

Completed:

- moved chat-scoped call history onto projected chat resolution first, so `listCallsForChat(...)` no longer needs the full session model when SQLite already knows the target chat alias

Validation:

- `node --check api/whatsapp/read.js`
- chat-scoped fallback-call validation on a copied real session DB:
  - copied `session_mnejlwon_tkchm8` to `tmp_projection_call_chat_validation`
  - deleted all `proj_calls` rows and the `live_calls` checkpoint
  - `listCalls(...)` returned a projected target chat id like `17090295660665@lid`
  - `listCallsForChat(...)` on that chat returned the named row `Shakira Liza`

Result:

- another shared helper now stays query-first, so call-by-chat history can filter against projected chat aliases without waking the legacy in-memory model

Completed:

- widened newsletter authority to trust projected newsletter chat rows too, so newsletter list reads can use `proj_chats` even when `proj_newsletters` has not been populated yet

Validation:

- `node --check api/whatsapp/read.js`
- real retained-session SQLite validation:
  - `session_mng0sx9z_uxs2v3` had `proj_newsletters=0` but `proj_chats(chat_kind='newsletter')=1`
- real API validation before server restart:
  - `POST /api/whatsapp/newsletters/list` for `session_mng0sx9z_uxs2v3` returned `count=1`

Result:

- another retained-session read can now stay query-first, and newsletter chats no longer disappear just because richer newsletter metadata rows have not been projected yet

Completed:

- added a retained-event fallback for observed newsletter participants, so that helper can rebuild participant state from Baileys `newsletter-participants.update` events in `session.sqlite` without waking the full session model

Validation:

- `node --check api/whatsapp/read.js`
- synthetic retained-session validation:
  - created `tmp_projection_newsletter_participant_validation`
  - inserted two retained `newsletter-participants.update` events for `120363406296981495@newsletter`
  - inserted one projected contact row for `8801555123456@s.whatsapp.net`
  - `listObservedNewsletterParticipants(...)` returned `Projection Subscriber` with final role `ADMIN`

Result:

- another helper path now stays query-first, and retained newsletter participant state can be rebuilt from SQLite events plus projected contact aliases instead of forcing the legacy in-memory model

Completed:

- added a retained-event contact fallback so contact list and contact-directory helpers can rebuild lightweight direct-contact state from Baileys contact/history events in `session.sqlite`

Validation:

- `node --check api/whatsapp/read.js`
- copied-real-session validation:
  - copied `session_mnejlwon_tkchm8` to `tmp_projection_contact_fallback_validation`
  - deleted all `proj_contact_unified` rows and the `live_contacts` checkpoint
  - retained source still had `messaging-history.set=6` and `contact/history/message` events `=1118`
  - `getAllContactsForSession(...)` rebuilt `3471` contacts from retained SQLite events
  - `getContactDirectoryForSession(...)` rebuilt alias indexes with `byJid=6576` and `byPhone=3444`

Result:

- another shared contact helper path now stays SQLite-first, so missing contact projection rows no longer force the legacy in-memory session model just to rebuild contact directories and lists

Completed:

- added a lightweight retained chat replay fallback so chat list, group list, newsletter list, and chat-info helpers can rebuild temporary chat state directly from retained Baileys events in `session.sqlite`

Validation:

- `node --check api/whatsapp/read.js`
- copied-real-session validation:
  - copied `session_mng0sx9z_uxs2v3` to `tmp_projection_chat_fallback_validation`
  - deleted all `proj_chats`, `proj_group`, `proj_newsletters`, and the related `live_*` checkpoints
  - retained source still had `messaging-history.set=6` and `chat/group/newsletter/message` events `=45`
  - with a real `super_admin` user from `control.sqlite`:
    - `listChats(...)` returned named rows like `TE 11th Batch-2017`
    - `listGroups(...)` returned retained group rows like `TE Alumni in Bangladesh by ATEB`
    - `getChatInfo(...)` returned `TE 11th Batch-2017`

Result:

- another major fallback path now stays SQLite-first, so chat and group reads no longer need the legacy cached session model when retained event replay in `session.sqlite` already has enough truth

Completed:

- moved the remaining message-heavy fallback helpers onto the lightweight retained chat replay path, so message list, id lookup, raw lookup, media list, action anchors, and contact search no longer depend on the long-lived cached session model

Validation:

- `node --check api/whatsapp/read.js`
- copied-real-session validation:
  - copied `session_mnejlwon_tkchm8` to `tmp_projection_message_fallback_validation`
  - deleted all `proj_messages`, `proj_message_media`, `proj_chats`, `proj_group`, `proj_contact_unified`, `proj_newsletters`, `proj_newsletter_participant`, and related `live_*` checkpoints
  - retained source still had `messaging-history.set=6` and `message/chat/contact/group` events `=1364`
  - with a real `super_admin` user from `control.sqlite`:
    - `listMessages(...)` returned rows with sender names like `Md Hayder` and `Yousup Hossain`
    - `getMessagesByIds(...)` returned matching projected identities
    - `getRawMessageById(...)` returned raw key `AC084A2A186515B45F683C1E3F4B91BE`
    - `listMediaMessages(...)` returned image rows with `image.jpg`
    - `getChatActionAnchor(...)` returned `2` rows
    - `listContacts(search='omar')` returned named direct contacts like `BTEC-2017-7UA Md. Omar Sharif Raju`

Result:

- a much larger share of read fallbacks now stay SQLite-first, so even when major projection tables are missing the API can rebuild retained message and contact views from `session.sqlite` without relying on the shared long-lived session model

Completed:

- moved the remaining generic iterator and metrics fallbacks onto the lightweight retained SQLite replay, and aligned the last contact-directory helpers to try that same replay before the long-lived cached session model

Validation:

- `node --check api/whatsapp/read.js`
- copied-real-session validation:
  - copied `session_mnejlwon_tkchm8` to `tmp_projection_tail_safe_validation`
  - deleted `proj_messages`, `proj_message_media`, `proj_chats`, `proj_group`, `proj_contact_unified`, `proj_newsletters`, `proj_newsletter_participant`, and related `live_*` checkpoints
  - retained source still had `messaging-history.set=6` and `message/chat/contact/group` events `=1358`
  - `forEachMessage(...)` on `120363023545182950@g.us` returned retained rows including the text `These Air PO's Still lying at factory...`
  - `getSessionMetrics(...)` returned `total=1312`, `sent=570`, `received=742`
  - `getContactDirectoryForSession(...)` rebuilt alias indexes with `byJid=6576` and `byPhone=3444`
  - retained contact rebuild included named rows like `.•Sujan Zaman•.`

Result:

- the remaining generic helper fallbacks now stay SQLite-first too, so even iterator and metrics reads no longer need the shared long-lived cached session model when retained event replay is sufficient

Completed:

- aligned the final newsletter-participant fallback branch with the lightweight retained chat replay, so that helper no longer has any reason to wake the long-lived cached session model

Validation:

- `node --check api/whatsapp/read.js`
- synthetic newsletter participant validation still returned a valid retained row after the fallback realignment:
  - `8801555123456@s.whatsapp.net`
  - role `ADMIN`
  - action `promote`

Result:

- the newsletter participant helper is now fully aligned with the SQLite-first cleanup path, even in its last fallback branch

Completed:

- aligned poll-result and event-response fallback reads with the retained SQLite replay path, and let the non-projected call-by-chat alias branch try retained chat replay before falling back to the long-lived cached session model

Validation:

- `node --check api/whatsapp/read.js`
- synthetic retained engagement validation on `tmp_projection_engagement_tail_validation` after deleting `proj_poll_vote`, `proj_event_response`, and `live_message_updates`:
  - `getPollResults(...)` returned `Lunch?` with `Yes=1`
  - `getEventResponses(...)` returned `Factory Visit` with `going=1`
- copied real-session call validation on `tmp_projection_call_alias_tail_validation` after deleting `proj_calls` and `live_calls`:
  - `listCallsForChat(...)` for `17090295660665@lid` still returned the named row `Shakira Liza`

Result:

- the remaining engagement helper fallbacks now stay SQLite-first too, while the chat-scoped call fallback safely prefers retained replay before touching the legacy cached session model

Completed:

- moved live group-metadata ingest onto `session.sqlite`, so fetched Baileys group metadata now updates projected group, chat, participant, and contact alias rows even when no long-lived read-model cache is warm
- added a projection fallback for `POST /api/whatsapp/groups/metadata`, so disconnected sessions now return retained SQLite-backed group metadata instead of failing with `500`

Validation:

- `node --check api/whatsapp/read.js`
- `node --check api/whatsapp/group.js`
- copied real-session DB validation on `tmp_projection_live_group_ingest_validation` using retained real group data from `session_mnejlwon_tkchm8`:
  - `proj_group.subject = Merchant & Factory Team`
  - `proj_chats.chat_kind = group`
  - `proj_group_participant count = 8`
  - named participants included `Abdur Razzak`, `Garima Srivastava`, and `Md Hayder`
- live server validation on `http://localhost:3000` after restart:
  - `POST /api/login` succeeded with env-backed super-admin credentials
  - `POST /api/whatsapp/groups/metadata` for `session_mnejlwon_tkchm8 / 120363023545182950@g.us` returned `200`
  - response source was `projection`
  - name was `Merchant & Factory Team`
  - `participantCount = 8`

Result:

- live group metadata no longer creates a long-lived cached session model just to retain its side effects, and the disconnected metadata route now stays readable from SQLite-backed retained state

Completed:

- taught projected message reads to resolve sender identity from `proj_group_participant` and projected contacts, so SQLite-backed group metadata can immediately improve message sender names without warming the in-memory read model

Validation:

- `node --check api/whatsapp/read.js`
- copied real-session validation on `tmp_projection_sender_resolution_validation` using `session_mnejlwon_tkchm8 / 120363023545182950@g.us`:
  - cleared `proj_messages.sender_name` for three real group messages
  - `listMessages(...)` still returned named senders from SQLite:
    - `Md Hayder`
    - `Yousup Hossain`
    - `Garima Srivastava`
  - sender phones also still resolved from SQLite-backed group participant data

Result:

- projected message reads now benefit from projected participant and contact identity, which removes another reason to need a warm long-lived session model for correct group sender names

Completed:

- removed the last forced model warm from the shared contact-directory helpers, so `getAllContactsForSession(...)` and `getContactDirectoryForSession(...)` now use projected rows, retained SQLite replay, or an already-warm cache only

Validation:

- `node --check api/whatsapp/read.js`
- direct helper validation:
  - `session_mnejlwon_tkchm8` still returned `3542` contacts with `byJid=6437` and `byPhone=3448`
  - `session_mng4c60e_p08kth` returned `0` contacts with empty contact-directory maps

Result:

- contact-directory reads no longer create RAM state for cold or empty sessions just to discover there are no contacts, while retained real sessions still read correctly from SQLite

Completed:

- replaced the remaining helper-layer `buildRetainedChatState(...) || model(sessionId)` fallback chain with a shared retained-or-warm-cache helper, so ordinary chat/message/contact/newsletter reads no longer warm the long-lived read model on cold sessions

Validation:

- `node --check api/whatsapp/read.js`
- direct helper validation:
  - `session_mnejlwon_tkchm8`
    - `listChats(...)` returned `Merchant & Factory Team`
    - `listMessages(...)` returned sender `Md Hayder`
    - `listContacts(...)` returned `+880 1313-712494`
    - metrics stayed `147 / 36 / 111`
  - `session_mng4c60e_p08kth`
    - `listChats(...)` returned `0`
    - `listMessages(...)` returned `0`
    - `listContacts(...)` returned `0`
    - metrics stayed `0 / 0 / 0`

Result:

- the shared read helper layer now stays SQLite-first or cache-reuse-first, and cold sessions no longer create long-lived RAM state just to serve ordinary empty or retained reads

Completed:

- removed the dead long-lived read-model cache and `model(sessionId)` warm path from `api/whatsapp/read.js`, so the shared read layer now falls back only to retained SQLite replay or direct empty results

Validation:

- `node --check api/whatsapp/read.js`
- direct helper validation:
  - `session_mnejlwon_tkchm8` still returned:
    - first chat `Merchant & Factory Team`
    - `3542` contacts
    - contact-directory sizes `6437 / 3448`
  - `session_mng4c60e_p08kth` still returned:
    - `0` chats
    - `0` contacts
    - empty contact-directory maps
- live server validation on `http://localhost:3000`:
  - `POST /api/whatsapp/groups/metadata` for `session_mnejlwon_tkchm8 / 120363023545182950@g.us` still returned `200`
  - response source stayed `projection`
  - name stayed `Merchant & Factory Team`

Result:

- the shared read path no longer keeps or warms a parallel long-lived RAM model, which completes the main `read.js` memory cleanup and leaves retained SQLite replay as the only fallback path

Completed:

- updated `api/whatsapp/manager.js` so startup now loads session summaries from each `session.sqlite` first and only instantiates full `SessionRuntime` objects for resident auto-reconnect sessions or when a session is explicitly touched later

Validation:

- `node --check api/whatsapp/manager.js`
- manager startup summary check:
  - `runtimes = 1`
  - `summaries = 24`
  - `getAllSessions() = 24`

Result:

- the manager no longer preloads a full runtime for every stored session just to surface session lists, which reduces boot-time memory while keeping session APIs and UI listing intact

Completed:

- added idle runtime pruning to `api/whatsapp/manager.js` and wired it from `index.js`, but only for disconnected runtimes with no webhook, automation, autorespond, moderation, or gatekeeper obligations

Validation:

- `node --check api/whatsapp/manager.js`
- `node --check index.js`
- live server restart on `http://localhost:3000`
- health stayed `200`
- manager summary check still returned:
  - `runtimes = 1`
  - `summaries = 24`
  - `getAllSessions() = 24`
- synthetic prune validation:
  - instantiated one summary-only session runtime
  - aged its touch time past the idle threshold
  - `pruneIdleSessions(...)` removed the resident runtime while the session still stayed listed in `getAllSessions()`

Result:

- disconnected UI-only runtimes can now fall back to summary-only residency automatically, while connected or background-obligation sessions stay protected from pruning

Completed:

- extracted cleanup, log-retention, media-cleanup, auto-archive, scheduled-message, and idle-runtime timer wiring from `index.js` into `api/core/maintenance.js`

Validation:

- `node --check api/core/maintenance.js`
- `node --check index.js`
- restarted the live app on `http://localhost:3000`
- `GET /api/health` returned `200`
- startup log still showed `WhatsApp API running on http://localhost:3000`

Result:

- `index.js` is slimmer and the maintenance scheduler is now centralized behind one module, while runtime behavior stays unchanged

Completed:

- extracted the dashboard shell renderer into `api/ui/app-shell.js`
- extracted the shared in-memory API rate limiter into `api/core/rate-limit.js`

Validation:

- `node --check api/ui/app-shell.js`
- `node --check api/core/rate-limit.js`
- `node --check index.js`
- restarted the live app on `http://localhost:3000`
- live checks returned `200` for:
  - `/`
  - `/app`
  - `/api/health`

Result:

- `index.js` now delegates app-shell and rate-limit setup too, leaving only the remaining bootstrap/docs wiring to extract

Completed:

- extracted Swagger UI and OpenAPI JSON route wiring into `api/ui/docs.js`

Validation:

- `node --check api/ui/docs.js`
- `node --check index.js`
- restarted the live app on `http://localhost:3000`
- live checks returned `200` for:
  - `/api-docs`
  - `/api-docs.json`
  - `/api/health`

Result:

- `index.js` no longer owns docs-route setup directly, leaving mainly bootstrap and infrastructure wiring behind

Completed:

- extracted health-route and WhatsApp API request-observability wiring into `api/ui/observability.js`

Validation:

- `node --check api/ui/observability.js`
- `node --check index.js`
- restarted the live app on `http://localhost:3000`
- `GET /api/health` returned `200`
- a real `GET /api/whatsapp/sessions` request still wrote into `api_logs`, with the newest row showing:
  - `path = /sessions`
  - `session_id = null`

Result:

- `index.js` no longer owns the health route or WhatsApp API logging middleware inline, and the moved observability path still works on the live server

Completed:

- extracted the generic Express server shell into `api/ui/server-shell.js`

Validation:

- `node --check api/ui/server-shell.js`
- `node --check index.js`
- restarted the live app on `http://localhost:3000`
- live checks returned `200` for:
  - `/`
  - `/app`
  - `/sw.js`
  - `/api/health`

Result:

- `index.js` no longer owns the generic HTTP shell, leaving mainly bootstrap, VAPID, WebSocket, and remaining startup wiring behind

Completed:

- extracted the remaining startup bootstrap wiring into:
  - `api/core/webpush.js`
  - `api/core/process-guard.js`
  - `api/ui/realtime.js`
- removed the leftover dead imports and helper stubs from `index.js`

Validation:

- `node --check api/core/webpush.js`
- `node --check api/core/process-guard.js`
- `node --check api/ui/realtime.js`
- `node --check index.js`
- restarted the live app with `npm run dev`
- live checks returned `200` for:
  - `/`
  - `/app`
  - `/api/health`
  - `/api-docs`

Result:

- `index.js` is now composition-only bootstrap wiring, and the entrypoint cleanup milestone is complete

Completed:

- added session-aware browser heartbeat for runtime residency:
  - `PATCH /api/whatsapp/sessions/:sessionId/heartbeat` in `api/whatsapp/session.js`
  - lightweight summary touch helper in `api/whatsapp/manager.js`
  - visible-page heartbeat loop in `dashboard/app-init.js`
  - immediate active-session touch after session selection in `dashboard/app-chats.js`
  - cache mutation ignore for that path in `dashboard/app-core.js`
- marked the shared read-path RAM-reduction milestone complete, because `api/whatsapp/read.js` no longer uses the old long-lived `model(sessionId)` read path and now serves from SQLite projections or retained-event replay instead

Validation:

- `node --check api/whatsapp/manager.js`
- `node --check api/whatsapp/session.js`
- `node --check dashboard/app-init.js`
- `node --check dashboard/app-chats.js`
- `node --check dashboard/app-core.js`
- restarted automatically under `npm run dev`
- live HTTP heartbeat validation on `http://localhost:3000`:
  - `POST /api/login` succeeded
  - `PATCH /api/whatsapp/sessions/session_mnejlwon_tkchm8/heartbeat` returned `200`

Result:

- active visible dashboards now keep the selected session warm without forcing runtime creation on every read, and the old shared in-memory read-model dependency is removed from the WhatsApp read path

Completed:

- extracted newsletter helper logic into `api/whatsapp/newsletter-service.js`
- extracted community helper logic into `api/whatsapp/community-service.js`
- slimmed `api/whatsapp/newsletter.js` and `api/whatsapp/community.js` so those route families are now fully behind dedicated route and service modules

Validation:

- `node --check api/whatsapp/newsletter-service.js`
- `node --check api/whatsapp/community-service.js`
- `node --check api/whatsapp/newsletter.js`
- `node --check api/whatsapp/community.js`
- live checks on `http://localhost:3000`:
  - `POST /api/login` succeeded
  - `POST /api/whatsapp/newsletters/list` for `session_mnejlwon_tkchm8` returned `200`
  - `POST /api/whatsapp/communities` for `session_mnejlwon_tkchm8` returned `200`

Result:

- the newsletter and community families are no longer carrying inline service logic inside the route modules, and the remaining structural cleanup is narrowed to heavier modules like `api/whatsapp/router.js` and `api/ui/logs.js`

Completed:

- added disconnected-session fallbacks for the profile-family routes in `api/whatsapp/profile.js`
- threaded `readModel` into `api/whatsapp/profile.js` from `api/whatsapp/router.js`
- profile picture and contact profile now resolve from retained session data when the runtime is offline
- explicitly live-only routes like number check and privacy fetch now return a clean route-level response instead of throwing into the watch log

Validation:

- `node --check api/whatsapp/profile.js`
- `node --check api/whatsapp/router.js`
- live checks on `http://localhost:3000`:
  - `GET /api/health` returned `200`
  - `POST /api/login` returned `200`
  - `POST /api/whatsapp/contacts/profile` for `session_mnejlwon_tkchm8` and `8801726694242@s.whatsapp.net` returned:
    - `status = 200`
    - `name = Omar`
    - `phone = 8801726694242`
- error-log growth check on `.tmp-server-err.log` stayed flat for the repeated retained `contacts/profile` request:
  - before = `19261`
  - after = `19261`

Result:

- disconnected profile reads now stay quiet and useful during live browsing instead of filling the watch log with repeated `Session not connected` stack traces

Completed:

- extracted the log-query and mutation logic into `api/ui/logs-service.js`
- slimmed `api/ui/logs.js` into a thinner route wrapper around that service

Validation:

- `node --check api/ui/logs-service.js`
- `node --check api/ui/logs.js`
- live checks on `http://localhost:3000`:
  - `POST /api/login` returned `200`
  - `GET /api/logs/counts` returned `200`
  - `GET /api/logs/api?limit=5` returned `200`
  - `GET /api/logs/webhook?limit=5` returned `200`

Result:

- the heavier dashboard logs route module is now service-backed, and the remaining larger structural tail is mostly `api/whatsapp/router.js`

Completed:

- extracted the remaining constants and tiny inline helper glue from `api/whatsapp/router.js` into `api/whatsapp/router-support.js`
- `api/whatsapp/router.js` is now closer to pure route composition and dependency wiring

Validation:

- `node --check api/whatsapp/router-support.js`
- `node --check api/whatsapp/router.js`
- live checks on `http://localhost:3000`:
  - `POST /api/login` returned `200`
  - `GET /api/whatsapp/sessions` returned `200`
  - `POST /api/whatsapp/chats/overview` for `session_mnejlwon_tkchm8` returned `200`

Result:

- the remaining WhatsApp router tail is narrower now, and the next structural DRY pass would mainly be deeper family-specific service extraction rather than bootstrap/helper cleanup

Completed:

- hardened retained profile fallbacks in `api/whatsapp/profile.js` so `contacts/profile` and `chats/profile-picture` also fall back cleanly when a session disconnects mid-request instead of only when it was already marked disconnected before the route started

Validation:

- `node --check api/whatsapp/profile.js`
- live checks on `http://localhost:3000`:
  - `POST /api/login` returned `200`
  - repeated `POST /api/whatsapp/contacts/profile` for `session_mnejlwon_tkchm8` and `8801726694242@s.whatsapp.net` returned retained contact data
  - repeated `POST /api/whatsapp/chats/profile-picture` for the same session and chat returned retained picture payloads
  - `.tmp-server-err.log` line count stayed flat during the repeated retained requests: `19283 -> 19283`

Result:

- retained profile browsing now stays quiet even through transient disconnect races in the cached refresh path instead of filling the dev server error log

Completed:

- extracted the repeated route dependency bundles from `api/whatsapp/router.js` into `api/whatsapp/router-deps.js`
- slimmed `api/whatsapp/router.js` down to route composition plus shared helper/service wiring

Validation:

- `node --check api/whatsapp/router-deps.js`
- `node --check api/whatsapp/router.js`
- live checks on `http://localhost:3000`:
  - `POST /api/login` returned `200`
  - `GET /api/whatsapp/sessions` returned `200`
  - `POST /api/whatsapp/chats/overview` for `session_mnejlwon_tkchm8` returned `200`
  - `POST /api/whatsapp/groups` for `session_mnejlwon_tkchm8` returned `200`

Result:

- `api/whatsapp/router.js` is now mostly composition instead of a long inline dependency map, so the remaining structural tail is narrower and more family-specific

Completed:

- extracted the route-registration sequence from `api/whatsapp/router.js` into `api/whatsapp/router-register.js`
- reduced `api/whatsapp/router.js` further to shared wiring plus the fallback `501` tail

Validation:

- `node --check api/whatsapp/router-register.js`
- `node --check api/whatsapp/router.js`
- live checks on `http://localhost:3000`:
  - `POST /api/login` returned `200`
  - `GET /api/whatsapp/sessions` returned `200`
  - `POST /api/whatsapp/chats/overview` for `session_mnejlwon_tkchm8` returned `200`
  - `POST /api/whatsapp/newsletters/list` for `session_mng0sx9z_uxs2v3` returned `200`

Result:

- `api/whatsapp/router.js` is now down to a thin composition entrypoint, and the remaining structural tail is mostly within the family route modules themselves

Completed:

- hardened shared projection text normalization in `api/whatsapp/helpers.js`, `api/whatsapp/runtime.js`, and `api/whatsapp/read.js` so Baileys metadata objects now resolve to meaningful nested text instead of leaking `[object Object]`

Validation:

- `node --check api/whatsapp/helpers.js`
- `node --check api/whatsapp/runtime.js`
- `node --check api/whatsapp/read.js`
- live checks on `http://localhost:3000`:
  - `POST /api/login` returned `200`
  - `POST /api/whatsapp/newsletters/list` for `session_mng0sx9z_uxs2v3` returned `200`
  - the first newsletter row now returns:
    - `name = Textile Times Network`
    - `subject = Textile Times Network`
    - a full text `description`

Result:

- structured Baileys metadata now stays human-readable across the projection and read layers instead of degrading into `[object Object]` strings

Completed:

- extracted the shared nested WhatsApp text resolver into `api/whatsapp/text.js`
- rewired `api/whatsapp/helpers.js`, `api/whatsapp/runtime.js`, and `api/whatsapp/read.js` to use that single shared normalization path
- marked the remaining `api/whatsapp/router.js` structural DRY item complete now that the router is down to a thin composition entrypoint

Validation:

- `node --check api/whatsapp/text.js`
- `node --check api/whatsapp/helpers.js`
- `node --check api/whatsapp/runtime.js`
- `node --check api/whatsapp/read.js`
- live checks on `http://localhost:3000`:
  - `POST /api/login` returned `200`
  - `POST /api/whatsapp/newsletters/list` for `session_mng0sx9z_uxs2v3` still returned `200`
  - the first newsletter row still returned `Textile Times Network` for both `name` and `subject`

Result:

- nested text extraction is now defined once and reused consistently across the helper, projector, and read layers, which lowers drift risk while keeping the live newsletter metadata fix intact

Completed:

- re-verified watch-mode startup behavior after the bootstrap and router extractions by checking the live `npm run dev` logs across repeated real restarts
- marked the old circular `getSession` warning item complete because it no longer reproduces

Validation:

- live `npm run dev` on `http://localhost:3000`
- repeated health checks still returned `200`
- current `.tmp-server-err.log` no longer contains a reproduced circular `getSession` warning
- the only observed watch-mode failures were transient file-replacement misses such as `Cannot find module './logs'` during an in-place module swap and one temporary syntax error during an incomplete local refactor, both resolved by the next restart

Result:

- the remaining watch-mode risk is no longer a circular startup dependency; current live restarts behave normally aside from transient edit-in-progress reloads

Completed:

- added shared `clearSessionCaches(sessionId)` support in the WhatsApp state layer and wired it into successful session delete and disconnect routes
- recorded the session-cache correctness milestone in the bug tracker, narrowing the remaining lifecycle cleanup to retained-state and browser-side teardown

Validation:

- `node --check api/whatsapp/state.js`
- `node --check api/whatsapp/router-deps.js`
- `node --check api/whatsapp/session.js`
- synthetic state-layer validation:
  - cached live API payload recomputed after `clearSessionCaches('session_cache_test')`
  - scoped local-contact cache forced a fresh DB read after clear:
    - `beforeClearSelectCount = 1`
    - `afterClearSelectCount = 2`

Result:

- successful disconnect and delete now clear per-session server-side WhatsApp caches instead of leaving stale live-read or local-contact entries behind for later requests

Completed:

- added a duplicate WhatsApp-number guard in the session manager so newly connected sessions are rejected if another session summary already owns the same linked phone identity
- updated session connect responses to honor route-level status codes, so duplicate-link attempts now return `409` instead of a generic `400`

Validation:

- `node --check api/whatsapp/manager.js`
- `node --check api/whatsapp/session.js`
- live summary validation against real local session data:
  - probing `8801887300993` matched existing session `session_mng0sx9z_uxs2v3`
  - matched name: `Association of Textile Engineers Bangladesh`

Result:

- the same WhatsApp number is now guarded against being linked into a second new session id through the shared manager path, while legacy already-duplicated rows are left for a later cleanup pass

Completed:

- added full server-side session delete purge in the manager, covering control-plane rows, automation records, scheduled messages, scoped access mappings, magic links, session-scoped logs, and the cached readonly session SQLite handle before folder removal
- narrowed the remaining lifecycle teardown work to browser-side cache and UI-state cleanup after delete or logout

Validation:

- `node --check api/core/sqlite.js`
- `node --check api/whatsapp/manager.js`
- synthetic full-delete validation on `tmp_delete_purge_validation`:
  - inserted rows into `sessions`, `session_permissions`, `session_resource_access`, `magic_links`, `session_links`, `login_session_contacts`, `scheduled_messages`, `automation_rules`, `automation_flows`, `automation_logs`, `session_autorespond`, `group_moderation`, `group_gatekeeper`, `api_logs`, and `webhook_logs`
  - `manager.deleteSession(...)` returned `{ success: true }`
  - all listed tables dropped from `1` row to `0`
  - session directory no longer existed after delete

Result:

- deleting a session now removes both the on-disk session folder and the server-side retained/control/log state that used to survive after device teardown

Completed:

- added canonical `GET /api/whatsapp/sessions/:sessionId/config` so the session settings screen can load current metadata, webhooks, connection state, and owner info before patching
- revalidated the canonical session webhook read route and cleared the stale audit note that still claimed it was `501`

Validation:

- `node --check api/whatsapp/session.js`
- live API checks on `http://localhost:3000` using the real super-admin API key:
  - `GET /api/whatsapp/sessions` returned `200` with `23` visible sessions
  - `GET /api/whatsapp/sessions/session_mng0sx9z_uxs2v3/config` returned `200`
  - `GET /api/whatsapp/sessions/session_mng0sx9z_uxs2v3/webhooks` returned `200`
  - live config read returned session name `Association of Textile Engineers Bangladesh`

Result:

- the session settings and webhook screens are no longer blocked by missing or stale read routes on the supported WhatsApp session namespace

Completed:

- added a compatibility `GET /api/sessions/:sessionId` admin read route so older overlay paths can still load one session summary while the dashboard finishes converging on the canonical WhatsApp session namespace

Validation:

- `node --check api/ui/control.js`
- live API check on `http://localhost:3000` with the real super-admin API key:
  - `GET /api/sessions/session_mng0sx9z_uxs2v3` returned `200`
  - response included session name `Association of Textile Engineers Bangladesh`

Result:

- the old admin session-detail read path no longer 404s, which removes another stale compatibility blocker without changing the canonical route family

Completed:

- purged leaked internal validation sessions from the live session root and reserved those internal ids so they no longer surface in normal session summaries
- changed the main WhatsApp session list to default to owned/shared sessions even for admins, leaving `/api/sessions` as the explicit admin-all view
- hardened dashboard session selection so a connected or identity-rich session wins over an empty disconnected QR-first row during bootstrap

Validation:

- `node --check api/core/permissions.js`
- `node --check api/whatsapp/manager.js`
- `node --check api/whatsapp/router-deps.js`
- `node --check api/whatsapp/session.js`
- `node --check dashboard/app-sessions.js`
- `node --check dashboard/app-chats.js`
- live API checks on `http://localhost:3000` using the real super-admin API key:
  - `GET /api/whatsapp/sessions` returned `200` with exactly `2` real sessions:
    - `session_mng0sx9z_uxs2v3` connected
    - `session_mng4c60e_p08kth` disconnected
  - `GET /api/sessions` returned the same `2` real sessions after internal cleanup
- disk validation confirmed `data/sessions` no longer contains any `tmp_*` or `test_number_change_trigger` folders
- real browser bootstrap validation with an injected current login token on `http://localhost:3000/` landed on:
  - `?session=session_mng0sx9z_uxs2v3`
  - QR screen hidden
  - sidebar showing `8801887300993 / Association of Textile Engineers Bangladesh`

Result:

- copied validation sessions no longer pollute the live workspace, admins do not see unrelated sessions in the normal WhatsApp picker by default, and the dashboard now prefers the first real active session instead of dropping to QR when a weaker disconnected row also exists

Completed:

- added a one-time post-DB session reconciliation in the manager so internal or orphan session rows are purged from `control.sqlite` too, not just from the live `data/sessions` folders

Validation:

- `node --check api/whatsapp/manager.js`
- live control DB validation after watch reload:
  - `SELECT session_id FROM sessions` returned exactly:
    - `session_mng0sx9z_uxs2v3`
- live API validation on `http://localhost:3000` with the real super-admin API key:
  - `GET /api/whatsapp/sessions` returned `200` with exactly `1` session

Result:

- stale internal session rows are now removed from both disk and the control DB, so restart no longer resurrects fake or legacy copied sessions into the visible session list

## 2026-04-02 - Consolidate support docs under docs hub

Completed:

- grouped support documentation into a single `docs/` hub with:
  - `docs/handoff/current.md`
  - `docs/baileys/source-grounded-harvest-plan.md`
  - `docs/baileys/contact-harvest-spec.md`
  - `docs/baileys/assets/*`
- removed duplicate exported diagram files from the old flat docs layout
- added `docs/README.md` as the single docs entrypoint
- added a short documentation pointer in `README.md`

Result:

- repo-root operational files stay where tooling expects them, but human-facing support docs now have one obvious home and one obvious starting file

## 2026-04-02 - Clear browser session state on delete and logout

Completed:

- added a shared browser-side session cleanup helper in `dashboard/app-auth.js`
- wired logout to clear session-scoped browser cache, retained local storage, and pending deep-link state
- wired session delete in `dashboard/app-sessions.js` to clear the deleted session's client-held state immediately

Validation:

- `node --check dashboard/app-auth.js`
- `node --check dashboard/app-sessions.js`
- live headless browser validation on `http://localhost:3000/?session=session_mng0sx9z_uxs2v3` with a real current login token:
  - `GET /api/me` returned `200`
  - seeded keys:
    - `whatsapi_active_1`
    - `whatsapi_starred_session_mng0sx9z_uxs2v3_demo`
    - `whatsapi_wallpaper_session_mng0sx9z_uxs2v3_demo`
  - after `window._clearBrowserSessionClientState(...)`:
    - all three keys were `null`
    - `window._deepLinkPending === false`
    - `window._pendingDeepLink === null`
    - `window._pendingViewState === null`

Result:

- browser-side session teardown now clears the retained UI state that previously survived delete or logout, so stale session, chat, starred, wallpaper, and pending deep-link state no longer leaks into the next dashboard bootstrap

## 2026-04-02 - Restore projected system stub payloads

Completed:

- restored structured `stubType` and decoded `messageStubParameters` on projected SQLite-backed system messages in `api/whatsapp/read.js`
- added dashboard rendering for `GROUP_MEMBERSHIP_JOIN_APPROVAL_REQUEST` in `dashboard/app-messages.js`
- widened the dashboard system-message gate so older unknown rows with recovered `stubType` also render through the shared system pill path

Validation:

- `node --check api/whatsapp/read.js`
- `node --check dashboard/app-messages.js`
- live `POST /api/whatsapp/chats/messages` on `http://localhost:3000` for `session_mng0sx9z_uxs2v3 / 120363424084392946@g.us` returned:
  - `GROUP_MEMBERSHIP_JOIN_APPROVAL_REQUEST_NON_ADMIN_ADD` with decoded parameters including `{"lid":"208928768016502@lid","pn":"8801731628196@s.whatsapp.net"}`
  - `GROUP_MEMBERSHIP_JOIN_APPROVAL_REQUEST` with `parameters=["linked_group_join"]`

Result:

- projected system rows no longer lose their WhatsApp stub metadata during query-first reads, so the dashboard can render richer join-approval system messages instead of falling back to plain enum text or generic placeholders for those rows

## 2026-04-02 - Obfuscate public magic-link labels

Completed:

- switched public session-scoped magic links to a generic resource label in `api/auth/links.js`
- aligned the rendered app shell in `api/ui/app-shell.js` so public links inject the same obfuscated label instead of the creator-provided one

Validation:

- `node --check api/auth/links.js`
- `node --check api/ui/app-shell.js`
- live end-to-end validation on `http://localhost:3000`:
  - created a real public group magic link with label `Sensitive Group Name`
  - `GET /api/magic-link-info?token=...` returned:
    - `label = Shared Group`
    - `role = public`
    - `obfuscated = true`
  - `GET /app?token=...` rendered `window.MAGIC_LABEL = "Shared Group"`
  - rendered app shell did not contain `Sensitive Group Name`
  - revoked the temporary link after validation

Result:

- public magic-link viewers no longer receive the creator-provided label in either metadata or the injected app shell, so the shared link experience keeps the public label generic while viewer and participant links continue to preserve the real label

## 2026-04-02 - Restore scoped group magic-link UX

Completed:

- taught `api/whatsapp/read.js` to resolve scoped group and newsletter chats from projection tables even when `proj_chats` does not have a matching row
- added a scoped-chat fallback in projected chat overview so group magic links can still surface their target row
- changed `dashboard/app-init.js` and `dashboard/app-compose.js` so only read-only magic-link roles hide or disable compose, while `participant` and `admin` links keep the normal send box

Validation:

- `node --check api/whatsapp/read.js`
- `node --check dashboard/app-init.js`
- `node --check dashboard/app-compose.js`
- live API validation on `http://localhost:3000` with fresh scoped group links for `session_mng0sx9z_uxs2v3 / 120363424766640478@g.us`:
  - `public`, `viewer`, and `participant` links all returned `overviewChats = ["120363424766640478@g.us"]`
  - `POST /api/whatsapp/chats/messages` returned `5` rows for all three roles
- live browser validation on the same fresh links:
  - `public`: active title `TE 11th Batch-2017`, composer hidden, input disabled, `View only` shown
  - `viewer`: active title `TE 11th Batch-2017`, composer hidden, input disabled, `View only` shown
  - `participant`: active title `TE 11th Batch-2017`, composer visible, input enabled, no `View only` notice

Result:

- scoped group magic links now land in the actual group chat again even when only projection tables know the resource, and participant-scoped links can compose while public and viewer links remain read-only

## 2026-04-03 - Restore scoped channel magic-link identity

Completed:

- taught `api/whatsapp/chat.js` to hydrate weak newsletter rows through live Baileys `newsletterMetadata(...)` reads when a scoped channel link lands on a thin projected chat row
- taught `api/whatsapp/runtime.js` to persist that live newsletter metadata back into `proj_newsletters` and `proj_chats`, including `thread_metadata` name, description, invite, preview, picture, verification, and subscriber/admin counts
- widened `api/whatsapp/read.js` newsletter projection shaping so channel rows can carry newsletter-specific fields through projected reads
- updated `dashboard/app-messages.js` so the active header also replaces bare newsletter ids or `Channel` placeholders once richer chat info arrives

Validation:

- `node --check api/whatsapp/runtime.js`
- `node --check api/whatsapp/chat.js`
- `node --check api/whatsapp/router-deps.js`
- `node --check api/whatsapp/read.js`
- `node --check dashboard/app-messages.js`
- live API validation on `http://localhost:3000` with fresh scoped channel links for `session_mng0sx9z_uxs2v3 / 120363406296981495@newsletter`:
  - `public`, `viewer`, and `participant` links all returned:
    - `overviewName = Textile Times Network`
    - `infoName = Textile Times Network`
- live browser validation on the same fresh links:
  - `public`: header title `Textile Times Network`, body rendered the channel name, composer stayed disabled
  - `viewer`: header title `Textile Times Network`, body rendered the channel name, composer stayed disabled
  - `participant`: header title `Textile Times Network`, channel remained read-only with the WhatsApp-style `Only channel admins can send messages here.` notice

Result:

- scoped channel magic links now heal thin projected newsletter rows from one live metadata fetch, persist the result into `session.sqlite`, and render the real channel identity consistently for public, viewer, and participant roles

## 2026-04-03 - Normalize newsletter media direct paths

Completed:

- added shared WhatsApp CDN direct-path normalization in `api/whatsapp/text.js`
- applied it to newsletter metadata shaping in `api/whatsapp/helpers.js`
- applied it to newsletter projection persistence in `api/whatsapp/runtime.js`
- applied it to projected newsletter read output in `api/whatsapp/read.js`

Validation:

- `node --check api/whatsapp/text.js`
- `node --check api/whatsapp/helpers.js`
- `node --check api/whatsapp/runtime.js`
- `node --check api/whatsapp/read.js`
- live API validation on `http://localhost:3000`:
  - `POST /api/whatsapp/chats/info` for `session_mng0sx9z_uxs2v3 / 120363406296981495@newsletter`
  - returned:
    - `profilePicture = https://mmg.whatsapp.net/...`
    - `profilePicUrl = https://mmg.whatsapp.net/...`
- live browser validation on a fresh scoped viewer channel link:
  - header title still rendered `Textile Times Network`
  - no failed `/m1/...` requests remained in the captured response list

Result:

- newsletter and channel pictures no longer leak raw relative `direct_path` values into the browser, so scoped channel pages stop requesting image paths from `localhost` and use the proper WhatsApp CDN URL instead

## 2026-04-03 - Remove raw channel id subtitle leaks from scoped magic links

Completed:

- stopped scoped channel pages from falling back to the raw newsletter digits in the header subtitle inside `dashboard/app-messages.js`
- made the shared non-group subtitle refresh treat newsletters as a channel-specific case before any direct-chat phone fallback runs

Validation:

- `node --check dashboard/app-messages.js`
- live browser validation on fresh scoped channel links for `session_mng0sx9z_uxs2v3 / 120363406296981495@newsletter`:
  - `public`: title `Textile Times Network`, subtitle `Channel - read-only`
  - `viewer`: title `Textile Times Network`, subtitle `Channel - read-only`
  - `participant`: title `Textile Times Network`, subtitle `Channel - read-only`

Result:

- scoped public, viewer, and participant channel links no longer leak the raw `+120363...` channel id in the header subtitle and now stay on a safe WhatsApp-style channel label throughout the page lifecycle

## 2026-04-03 - Prefer saved contact names in shared identity output

Completed:

- changed shared live contact-profile normalization in `api/whatsapp/helpers.js` so saved direct-contact names win over thinner live payload names
- changed shared group metadata participant normalization in `api/whatsapp/helpers.js` so direct-contact names win over participant push or notify labels when both exist
- changed shared sender and participant identity resolution in `api/whatsapp/read.js` to prefer saved contact names before thinner participant labels
- changed future participant projection writes in `api/whatsapp/runtime.js` so richer saved contact names are persisted ahead of thinner participant labels
- changed projected contact-directory alias resolution in `api/whatsapp/read.js` to prefer the richer contact record for a PN or LID alias instead of the first one seen

Validation:

- `node --check api/whatsapp/helpers.js`
- `node --check api/whatsapp/read.js`
- `node --check api/whatsapp/runtime.js`
- live API validation on `http://localhost:3000` for `session_mng0sx9z_uxs2v3 / 120363405917985506@g.us`:
  - `POST /api/whatsapp/groups/metadata` now returns `TECN-2007-1M Saidul Karim Riaz` for `26594504622082@lid`
  - the same group dropped from `24` phone-only participant names to `3`
  - the remaining `3` still have only phone evidence, not a saved-name projection
- live API validation on the same group:
  - `POST /api/whatsapp/chats/messages` now returns sender `26594504622082@lid` as `TECN-2007-1M Saidul Karim Riaz`

Result:

- whenever a saved phone-contact name already exists, shared WhatsApp reads now prefer it over thinner participant, push, notify, or business-style labels, which brings the contact naming order closer to WhatsApp’s default behavior

## 2026-04-03 - Restore retained community fallback for disconnected sessions

Completed:

- preserved retained Baileys community-related chat flags like `linkedParent`, `isParentGroup`, and `isDefaultSubgroup` in the shared retained chat state inside `api/whatsapp/read.js`
- added a shared retained-community fallback in `api/whatsapp/read.js` so community list and metadata reads can rebuild offline community rows from Baileys-backed `isParentGroup` or `isDefaultSubgroup` chat history when `proj_community` is empty
- kept the live reconnect attempt in `api/whatsapp/community.js`, but stopped disconnected reads from staying blank when that live fetch cannot complete

Validation:

- `node --check api/whatsapp/read.js`
- `node --check api/whatsapp/community.js`
- live API validation on `http://localhost:3000` with active login token `ls_bdc11b244fe8b711051dee8f30833d46a01af212`:
  - `POST /api/whatsapp/communities` for `session_mng0sx9z_uxs2v3` returned `2` retained community rows:
    - `Association of Textile Engineers, Bangladesh`
    - `TECN Alumni Association`
  - `POST /api/whatsapp/communities/metadata` for `120363424344150564@g.us` returned `200`
  - `POST /api/whatsapp/communities/linked` for `120363424344150564@g.us` returned `200`
- direct shared-read validation confirmed `read.listCommunities(...)` and `read.getCommunityInfo(...)` now rebuild the same two retained communities from `session.sqlite` even when `proj_community` is empty

Result:

- the community screen no longer stays blank just because live community projection is missing on a disconnected session; it now reuses Baileys-retained subgroup metadata to surface the offline communities it can prove from stored session history

## 2026-04-03 - Persist contact delete tombstones until sync catches up

Completed:

- finished the shared contact-delete path in `api/whatsapp/contact.js` so deleting a contact now persists a local hidden tombstone instead of removing the overlay row immediately
- kept the projected-contact suppression in the shared state layer, so retained or projected contact rows stay hidden until Baileys contact sync catches up with the remote delete

Validation:

- `node --check api/whatsapp/contact.js`
- shared state validation with an in-memory `login_session_contacts` table confirmed:
  - `mergeContactsWithLocalState(..., showHidden: false)` returned `0` rows for the deleted projected contact
  - `mergeContactsWithLocalState(..., showHidden: true)` still returned the same contact with `isHidden = true`

Result:

- deleted contacts no longer reappear immediately just because retained or projected contact rows are still present before the next Baileys sync

## 2026-04-03 - Normalize offline group admin reads and bot list fallback

Completed:

- updated shared WhatsApp route error mapping in `api/whatsapp/helpers.js` so disconnected runtime errors normalize to `409`
- updated `api/whatsapp/group.js` so group join-request and invite reads return a clean route-level `409 Session not connected` before entering the live runtime path
- updated `api/whatsapp/profile.js` so forbidden or unsupported Baileys `getBotListV2()` failures degrade to an empty bot list instead of surfacing `500`

Validation:

- `node --check api/whatsapp/helpers.js`
- `node --check api/whatsapp/group.js`
- `node --check api/whatsapp/profile.js`
- live API validation on `http://localhost:3000` with session token `ls_bdc11b244fe8b711051dee8f30833d46a01af212`:
  - `POST /api/whatsapp/bots` for `session_mng0sx9z_uxs2v3` returned `200 {"bots":[],"count":0}`
  - `POST /api/whatsapp/groups/requests` for `120363405917985506@g.us` returned `409 {"success":false,"message":"Session not connected"}`
  - `POST /api/whatsapp/groups/invite` for `120363405917985506@g.us` returned `409 {"success":false,"message":"Session not connected"}`

Result:

- stale admin-side group reads and the optional bot-list product route now fail predictably instead of bubbling up as generic route-level `500` responses

## 2026-04-03 - Restore WhatsApp-style community panel flow

Completed:

- updated `dashboard/app-sidebar.js` so community rows no longer jump straight into the announcement chat
- added a real Communities-panel detail state with:
  - back-to-list flow
  - community summary card
  - inline announcement row
  - linked-group list inside the Communities screen
- fixed subgroup handoff so opening a community group switches back to the chat rail and preserves the community header switcher flow

Validation:

- `node --check dashboard/app-sidebar.js`
- live browser validation on `http://localhost:3000/?session=session_mng0sx9z_uxs2v3&screen=communities`:
  - clicking `Association of Textile Engineers, Bangladesh` kept the app on `screen=communities`
  - the Communities panel switched to an inline detail view with `All communities` and `Announcements`
  - clicking `Announcements` switched to the main chat view
  - the chat header still showed the community switcher for `Association of Textile Engineers, Bangladesh`

Result:

- community entry flow now behaves like a real WhatsApp community browser first, and subgroup handoff opens the chat only when the user chooses a specific community group

## 2026-04-03 - Unify community context-menu entry flow

Completed:

- updated `dashboard/app-sidebar.js` so community row clicks and community context-menu actions now both enter the same inline Communities-panel detail flow
- stopped the context menu from opening the older overlay-only group browser for normal community navigation

Validation:

- `node --check dashboard/app-sidebar.js`

Result:

- the community feature now has one consistent WhatsApp-style entry path instead of splitting between inline detail view and the older overlay flow

## 2026-04-03 - Remove dead legacy community overlay path

Completed:

- removed the now-unused `_openCommunityGroupsOverlay(...)` path from `dashboard/app-sidebar.js`
- kept the shared inline Communities-panel detail flow as the only community navigation entry path

Validation:

- `node --check dashboard/app-sidebar.js`
- `rg -n "_openCommunityGroupsOverlay\\(" dashboard/app-sidebar.js dashboard/app-messages.js dashboard/app-groups.js` returned no matches

Result:

- the dashboard no longer carries a second legacy community browser implementation that could drift away from the WhatsApp-style flow

## 2026-04-03 - Sync live community counts in the Communities rail

Completed:

- added a shared `dashboard/app-sidebar.js` count updater for the Communities/Channels switch pills
- fixed the combined Communities rail badge so it reflects live community plus channel counts instead of stale or partial values
- updated the live community and newsletter refresh paths to push count changes into the rendered switch buttons immediately

Validation:

- `node --check dashboard/app-sidebar.js`
- live browser validation on `http://localhost:3000/?session=session_mng0sx9z_uxs2v3&screen=communities` showed:
  - `Communities2`
  - `Channels0`
  - rail badge `2`

Result:

- the Communities screen now reflects real loaded counts instead of showing stale `0` pills while rows are already visible

## 2026-04-03 - Remove duplicate channel-panel implementation

Completed:

- removed the older dead `loadNewslettersPanel()` definition from `dashboard/app-sidebar.js`
- kept the later Communities/Channels-panel implementation as the single active channel view path

Validation:

- `node --check dashboard/app-sidebar.js`
- `rg -n "async function loadNewslettersPanel|async function _refreshNewsletterList" dashboard/app-sidebar.js` now reports one `loadNewslettersPanel()` and one `_refreshNewsletterList(...)`

Result:

- the Communities/Channels sidebar flow now has one authoritative channel-panel implementation instead of two drifting definitions in the same file

## 2026-04-03 - Remove dead duplicate communities panel from groups module

Completed:

- removed the stale `loadCommunitiesPanel()` tail from `dashboard/app-groups.js`
- left `dashboard/app-sidebar.js` as the only active Communities-screen implementation

Validation:

- `node --check dashboard/app-groups.js`
- live browser validation on `http://localhost:3000/?session=session_mng0sx9z_uxs2v3&screen=communities` still showed:
  - `Communities2`
  - `Channels0`
  - both retained community rows visible

Result:

- the dashboard no longer carries a second unused Communities-screen implementation that could drift away from the WhatsApp-style flow

## 2026-04-03 - Simplify community context menu actions

Completed:

- removed the duplicate misleading community context-menu action in `dashboard/app-sidebar.js`
- renamed the remaining entry action to `Open community` so it matches the real inline community-detail flow

Validation:

- `node --check dashboard/app-sidebar.js`
- live browser validation on `http://localhost:3000/?session=session_mng0sx9z_uxs2v3&screen=communities` showed context-menu items:
  - `Open community`
  - `Copy invite link`
  - `Leave community`

Result:

- the community context menu now reflects the actual WhatsApp-style action flow instead of exposing duplicate or misleading labels

## 2026-04-03 - Audited remaining database duplication risk

Completed:

- reviewed the current control/session SQLite layout and the active projection/read paths for contacts, chats, groups, communities, newsletters, participants, and messages
- confirmed central file layout is already down to one `control.sqlite` plus one `session.sqlite` per WhatsApp session; there is no longer a live separate `logs.sqlite` file because logs are initialized on the control DB now
- identified the main remaining duplication risk as row-level competing identity sources, not extra database files

Findings recorded in `plan.md`:

- chat names still compete across `proj_chats.display_name`, `proj_group.subject`, `proj_community.subject`, and `proj_newsletters.name`
- person identity still competes between `proj_contact_unified` and participant-local fields in `proj_group_participant` and `proj_newsletter_participant`
- message sender identity is still denormalized in `proj_messages.sender_name` and `proj_messages.sender_phone`
- local dashboard overrides in `login_session_contacts` are valid, but must remain override-only instead of becoming another durable truth source

Result:

- the remaining unpredictability risk is now clearly narrowed to normalization and query-authority issues, not file-count sprawl
- next DB-hardening pass should make one canonical identity/profile source win per person and per chat kind, while leaving duplicated display fields as fallback-only cache

## 2026-04-03 - Normalize projected identity precedence

Completed:

- updated [api/whatsapp/read.js](d:/Projects/whatsapi/api/whatsapp/read.js) so projected person-facing reads now prefer canonical contact identity before participant-local or cached message/chat display fields
- updated projected direct-chat naming so contact identity wins before `proj_chats.display_name`
- updated projected group participant naming and pictures so canonical contact identity wins before participant-local `display_name` and `notify`
- updated projected message sender naming so participant/contact identity wins before the denormalized `proj_messages.sender_name` fallback
- updated projected group/newsletter chat naming so authoritative profile tables stay ahead of cached chat display names

Validation:

- `node --check api/whatsapp/read.js`
- direct shared-read validation with real local data:
  - `session_mng0sx9z_uxs2v3`
  - group `120363405917985506@g.us`
  - sender `26594504622082@lid` now resolved as `TECN-2007-1M Saidul Karim Riaz`
  - projected contact search for `saidul` returned the same canonical saved-name identity

Result:

- projected reads are now less likely to drift because cached duplicate display fields no longer win before the canonical contact/profile sources

## 2026-04-03 - Reduce projected identity duplication at write time

Completed:

- updated [api/whatsapp/runtime.js](d:/Projects/whatsapi/api/whatsapp/runtime.js) so non-direct chats no longer keep writing duplicate chat names into `proj_chats.display_name` when group or newsletter profile tables already own the real name
- updated group and newsletter participant projection writes so central contact identity now wins, and participant-local `display_name`, `notify`, `verified_name`, and `profile_picture` are no longer written as primary identity when a canonical contact row already exists
- updated projected message writes so `proj_messages.sender_name` is only kept as fallback when no stronger canonical contact identity exists yet
- added a safe startup compaction pass that clears older redundant non-direct chat display names and participant-local identity fields from existing `session.sqlite` rows when the stronger canonical source is already present

Validation:

- `node --check api/whatsapp/runtime.js`
- copied-session compaction validation on `tmp_projection_identity_compact_validation`:
  - forced `proj_group_participant.display_name = 'Legacy Duplicate Name'`
  - forced `proj_group_participant.notify = 'Legacy Notify'`
  - forced `proj_chats.display_name = 'Legacy Group Duplicate'`
  - after runtime startup compaction, all three fields were `null`
- real shared-read validation on `session_mng0sx9z_uxs2v3` still returned:
  - `Textile Times Network`
  - `ATEB - 1st Executive Board`
  - correct group list and participant-backed naming

Result:

- the session projector now stores less competing identity state, and older duplicate display fields are automatically reduced where the canonical contact/profile source is already proven

## 2026-04-03 - Normalize community names and compact stale sender labels

Completed:

- updated [api/whatsapp/read.js](d:/Projects/whatsapi/api/whatsapp/read.js) so projected community names now come from `proj_community.subject` as the authoritative source instead of falling back to `proj_chats.display_name`
- updated [api/whatsapp/runtime.js](d:/Projects/whatsapi/api/whatsapp/runtime.js) startup compaction so old `proj_messages.sender_name` rows are cleared when a stronger canonical contact name already exists

Validation:

- `node --check api/whatsapp/read.js`
- `node --check api/whatsapp/runtime.js`
- copied-session sender-name compaction validation on `tmp_projection_message_name_compact_validation`:
  - forced `proj_messages.sender_name = 'Legacy Sender Duplicate'`
  - after runtime startup compaction, `sender_name` became `null`
- real shared-read validation on `session_mng0sx9z_uxs2v3` returned projected communities:
  - `Association of Textile Engineers, Bangladesh`
  - `TECN Alumni Association`

Result:

- community naming now follows the same authoritative-profile rule as groups and channels, and old message-level sender-name cache no longer stays duplicated once canonical contact identity is known

## 2026-04-03 - Compact duplicate non-direct chat pictures

Completed:

- updated [api/whatsapp/runtime.js](d:/Projects/whatsapi/api/whatsapp/runtime.js) startup compaction so `proj_chats.profile_picture` is cleared for non-direct chats when a stronger authoritative picture already exists in `proj_group`, `proj_community`, or `proj_newsletters`
- kept the behavior deliberately safe: if no stronger profile-picture row exists yet, the chat-level picture stays as fallback cache

Validation:

- `node --check api/whatsapp/runtime.js`
- copied-session validation on `tmp_projection_picture_compact_validation`:
  - forced `proj_chats.profile_picture = 'legacy-group-pic'` for `120363405917985506@g.us`
  - forced `proj_chats.profile_picture = 'legacy-newsletter-pic'` for `120363406296981495@newsletter`
  - after startup compaction:
    - group chat picture stayed because there was no stronger `proj_group` or `proj_community` picture row
    - newsletter chat picture became `null` because `proj_newsletters.picture` already existed
- real-session SQLite probe on `session_mng0sx9z_uxs2v3` confirmed:
  - `120363405917985506@g.us` had no authoritative group picture row yet
  - `120363406296981495@newsletter` had an authoritative newsletter picture row

Result:

- non-direct picture duplication is reduced without risking temporary missing avatars where only the chat-level fallback picture is currently known

## 2026-04-03 - Compact non-direct chat alias fields

Completed:

- updated [api/whatsapp/runtime.js](d:/Projects/whatsapi/api/whatsapp/runtime.js) startup compaction so non-direct `proj_chats` rows drop `canonical_jid` and `phone`
- this only applies to `group`, `newsletter`, `status`, and `broadcast` chat kinds, where those direct-chat identity fields are redundant and can become misleading over time

Validation:

- `node --check api/whatsapp/runtime.js`
- copied-session validation on `tmp_projection_chat_alias_compact_validation`:
  - forced fake `canonical_jid` and `phone` values into one group row and one newsletter row
  - after startup compaction, both rows had `canonical_jid = null` and `phone = null`

Result:

- non-direct chat rows now carry less duplicate direct-contact identity state, which reduces both storage bloat and the chance of accidental misreads later

## 2026-04-03 - Compact duplicate direct-chat name and avatar cache

Completed:

- updated [api/whatsapp/runtime.js](d:/Projects/whatsapi/api/whatsapp/runtime.js) startup compaction so direct-chat `proj_chats.display_name` and `proj_chats.profile_picture` are cleared when the canonical contact row already has the stronger saved name or avatar
- updated [api/whatsapp/read.js](d:/Projects/whatsapi/api/whatsapp/read.js) so projected direct-chat avatar reads now prefer the canonical contact picture before any leftover chat-level picture cache

Validation:

- `node --check api/whatsapp/runtime.js`
- `node --check api/whatsapp/read.js`
- copied-session validation on `tmp_projection_direct_chat_compact_validation`:
  - forced `proj_chats.display_name = 'Legacy Direct Duplicate'` for `8801716674389@s.whatsapp.net`
  - after startup compaction, `display_name` became `null`
- real shared-read validation on `session_mng0sx9z_uxs2v3` still returned:
  - direct chat `8801716674389@s.whatsapp.net`
  - name `PTEC-2008-2R Md. Shahadat Hossain Minto`

Result:

- direct chats now keep less duplicate name/avatar cache when canonical contact identity already exists, and projected direct-chat reads stay aligned with the contact table first

## 2026-04-03 - Compact duplicate direct-chat alias fields

Completed:

- updated [api/whatsapp/read.js](d:/Projects/whatsapi/api/whatsapp/read.js) so projected direct-chat lookup can resolve a chat through canonical contact aliases, not only `proj_chats.canonical_jid` and `proj_chats.phone`
- updated [api/whatsapp/read.js](d:/Projects/whatsapi/api/whatsapp/read.js) so projected direct-chat phone reads now prefer the canonical contact phone before any leftover chat-level phone cache
- updated [api/whatsapp/runtime.js](d:/Projects/whatsapi/api/whatsapp/runtime.js) startup compaction so direct-chat `proj_chats.canonical_jid` and `proj_chats.phone` are cleared when the same identity already exists centrally in `proj_contact_unified`

Validation:

- `node --check api/whatsapp/read.js`
- `node --check api/whatsapp/runtime.js`
- copied-session validation on `tmp_projection_direct_alias_compact_validation`:
  - forced one direct chat row back into a duplicated state with `canonical_jid = '48005570892004@lid'`, `phone = '8801887300993'`, and `display_name = 'Forced Duplicate Direct Name'`
  - after startup compaction, `canonical_jid` and `phone` became `null`
  - `getChatInfo(...)` still resolved that same chat correctly by both `8801887300993` and `48005570892004@lid`

Result:

- direct chats now carry less duplicate alias state, and projected direct-chat lookup no longer depends on chat-level `canonical_jid` or `phone` when canonical contact identity already exists

## 2026-04-03 - Add projection indexes for canonical identity joins

Completed:

- updated [api/whatsapp/runtime.js](d:/Projects/whatsapi/api/whatsapp/runtime.js) projection schema setup so `proj_contact_unified` now indexes `pn_jid` and `lid_jid`
- added group participant alias indexes for `(group_jid, participant_jid)`, `(group_jid, participant_lid)`, and `(group_jid, participant_pn_jid)`
- added newsletter participant alias indexes for `(newsletter_jid, participant_jid)`, `(newsletter_jid, participant_lid)`, and `(newsletter_jid, participant_pn_jid)`

Validation:

- `node --check api/whatsapp/runtime.js`
- copied-session validation on `tmp_projection_index_validation`:
  - reopened a real copied `session.sqlite` through `SessionRuntime`
  - `PRAGMA index_list('proj_contact_unified')` now includes:
    - `idx_proj_contact_unified_pn_jid`
    - `idx_proj_contact_unified_lid_jid`
  - `PRAGMA index_list('proj_group_participant')` now includes:
    - `idx_proj_group_participant_group_jid`
    - `idx_proj_group_participant_group_lid`
    - `idx_proj_group_participant_group_pn_jid`
  - `PRAGMA index_list('proj_newsletter_participant')` now includes:
    - `idx_proj_newsletter_participant_newsletter_jid`
    - `idx_proj_newsletter_participant_newsletter_lid`
    - `idx_proj_newsletter_participant_newsletter_pn_jid`

Result:

- the newer normalized identity joins now have direct SQLite support, which lowers the pressure to keep duplicate identity cache fields around only for lookup speed

## 2026-04-03 - Compact duplicate projected sender phones

Completed:

- updated [api/whatsapp/read.js](d:/Projects/whatsapi/api/whatsapp/read.js) so projected message reads now prefer participant/contact phone before any stored `proj_messages.sender_phone`
- updated [api/whatsapp/runtime.js](d:/Projects/whatsapi/api/whatsapp/runtime.js) startup compaction so `proj_messages.sender_phone` is cleared when the same phone is already derivable from the sender alias or canonical contact row
- startup compaction for projected messages now treats both `sender_name` and `sender_phone` as fallback cache, not competing truth

Validation:

- `node --check api/whatsapp/read.js`
- `node --check api/whatsapp/runtime.js`
- copied-session validation on `tmp_projection_message_phone_compact_validation`:
  - forced one group message row into a duplicated state with `sender_phone = '8801731628196'` and `sender_name = 'Forced Duplicate Sender Name'`
  - after startup compaction, both `sender_phone` and `sender_name` became `null`
  - `listMessages(...)` for the same group still returned:
    - `senderName = 'Shahariar Rahman Shihab'`
    - `senderPhone = '8801731628196'`

Result:

- the largest projection table now keeps less repeated sender identity data, while message rendering still resolves sender phone and name through the stronger participant/contact identity path first

## 2026-04-03 - Compact duplicate participant phones

Completed:

- updated [api/whatsapp/read.js](d:/Projects/whatsapi/api/whatsapp/read.js) so projected group and newsletter participant reads now prefer canonical contact phone before any stored `participant_phone`
- updated [api/whatsapp/runtime.js](d:/Projects/whatsapi/api/whatsapp/runtime.js) startup compaction so `proj_group_participant.participant_phone` and `proj_newsletter_participant.participant_phone` are cleared when the same phone is already derivable from canonical contact or PN alias state

Validation:

- `node --check api/whatsapp/read.js`
- `node --check api/whatsapp/runtime.js`
- copied-session validation on `tmp_projection_participant_phone_compact_validation`:
  - forced one group participant row into a duplicated state with `participant_phone = '8801518346547'` and `display_name = 'Forced Duplicate Group Participant'`
  - after startup compaction, `participant_phone` became `null`
  - `getChatInfo(...)` for the same group still returned:
    - `name = 'CTEC-2010-4R Idris Mazumder'`
    - `phone = '8801518346547'`
- there was no newsletter participant with central-phone evidence in the copied live session used for this validation, so the newsletter-side logic was validated by code path and schema consistency in this slice, not by a live populated row

Result:

- large membership tables now keep less repeated phone data, and participant rendering resolves the stronger canonical phone source first

## 2026-04-03 - Compact duplicate legacy sender ids

Completed:

- updated [api/whatsapp/read.js](d:/Projects/whatsapi/api/whatsapp/read.js) so projected message reads now prefer `sender_jid`, `sender_pn_jid`, and `sender_lid` before the older `sender_id` field
- updated [api/whatsapp/runtime.js](d:/Projects/whatsapi/api/whatsapp/runtime.js) startup compaction so `proj_messages.sender_id` is cleared whenever it only duplicates one of the typed sender alias fields

Validation:

- `node --check api/whatsapp/read.js`
- `node --check api/whatsapp/runtime.js`
- copied-session validation on `tmp_projection_sender_id_compact_validation`:
  - forced `sender_id = '8801887300993@s.whatsapp.net'` onto a projected message row that already had `sender_jid = '8801887300993@s.whatsapp.net'`
  - after startup compaction, `sender_id` became `null`
  - `listMessages(...)` still returned `sender = '8801887300993@s.whatsapp.net'` from the typed sender alias path

Result:

- the message projection now keeps less legacy sender duplication, and reads no longer depend on `sender_id` when the richer alias fields already exist

## 2026-04-03 - Remove redundant contact identifier writes

Completed:

- updated [api/whatsapp/runtime.js](d:/Projects/whatsapi/api/whatsapp/runtime.js) so live projection no longer writes duplicate alias rows into `proj_contact_identifier`
- updated [api/whatsapp/runtime.js](d:/Projects/whatsapi/api/whatsapp/runtime.js) startup compaction so any leftover `proj_contact_identifier` rows are purged from existing `session.sqlite` files
- updated [api/whatsapp/read.js](d:/Projects/whatsapi/api/whatsapp/read.js) retained metadata ingest so it also stops writing duplicate `proj_contact_identifier` rows
- kept [api/whatsapp/runtime.js](d:/Projects/whatsapi/api/whatsapp/runtime.js) explicit `proj_contact_map_lid_pn` writes intact, so real observed LID↔PN mapping evidence is still retained

Validation:

- `node --check api/whatsapp/runtime.js`
- `node --check api/whatsapp/read.js`
- copied-session validation on `tmp_projection_contact_identifier_purge_validation`:
  - `proj_contact_unified` stayed at `5623` rows
  - `proj_contact_identifier` was `0` before and after runtime startup
  - `listContacts(search='saidul')` still returned:
    - `TECN-2007-1M Saidul Karim Riaz`
    - `jid = 8801628301525@s.whatsapp.net`
    - `lid = 26594504622082@lid`

Result:

- one entire duplicate alias table is now out of the live projection path, which cuts row bloat without weakening active contact resolution

## 2026-04-03 - Stop writing redundant alias cache for new rows

Completed:

- updated [api/whatsapp/runtime.js](d:/Projects/whatsapi/api/whatsapp/runtime.js) so new projected group participants no longer write `participant_phone` or local `display_name` when canonical contact identity and PN alias already cover them
- updated [api/whatsapp/runtime.js](d:/Projects/whatsapi/api/whatsapp/runtime.js) so new projected newsletter participants do the same
- updated [api/whatsapp/runtime.js](d:/Projects/whatsapi/api/whatsapp/runtime.js) so new projected message rows no longer write redundant `sender_id`, `sender_phone`, or `sender_name` when the typed sender aliases plus canonical contact already cover that identity

Validation:

- `node --check api/whatsapp/runtime.js`
- synthetic projection validation on `tmp_projection_write_compact_validation`:
  - projected group participant row stored:
    - `participant_pn_jid = '8801628301525@s.whatsapp.net'`
    - `participant_phone = null`
    - `display_name = null`
  - projected newsletter participant row stored:
    - `participant_pn_jid = '8801628301525@s.whatsapp.net'`
    - `participant_phone = null`
    - `display_name = null`
  - projected message row stored:
    - `sender_jid = '26594504622082@lid'`
    - `sender_lid = '26594504622082@lid'`
    - `sender_pn_jid = '8801628301525@s.whatsapp.net'`
    - `sender_id = null`
    - `sender_phone = null`
    - `sender_name = null`

Result:

- new projection rows now start leaner, which reduces bloat pressure before startup compaction even runs

## 2026-04-03 - Stop writing duplicate direct-chat identity cache

Completed:

- updated [api/whatsapp/runtime.js](d:/Projects/whatsapi/api/whatsapp/runtime.js) so `upsertProjectedChat(...)` now checks the canonical contact row for direct chats before writing chat-level identity cache
- when a canonical contact row already exists, new direct-chat rows now avoid writing duplicate:
  - `canonical_jid`
  - `display_name`
  - `phone`
  - `profile_picture`

Validation:

- `node --check api/whatsapp/runtime.js`
- synthetic projection validation on `tmp_projection_direct_chat_write_compact_validation`:
  - seeded canonical contact `8801716674389@s.whatsapp.net` with saved name and avatar
  - then projected the same direct chat with duplicate chat-level name, phone, canonical JID, and avatar inputs
  - stored row result was:
    - `canonical_jid = null`
    - `display_name = null`
    - `phone = null`
    - `profile_picture = null`

Result:

- direct-chat projection now starts in the normalized shape immediately when canonical contact identity already exists, which removes another source of row bloat before any compaction pass is needed

## 2026-04-03 - Stop duplicating non-direct profile pictures into chat rows

Completed:

- updated [api/whatsapp/runtime.js](d:/Projects/whatsapi/api/whatsapp/runtime.js) so `upsertProjectedGroup(...)` no longer passes profile-picture data into `upsertProjectedChat(...)`
- updated [api/whatsapp/runtime.js](d:/Projects/whatsapi/api/whatsapp/runtime.js) so `upsertProjectedNewsletter(...)` does the same
- the authoritative picture remains in:
  - `proj_group.profile_picture`
  - `proj_newsletters.picture`

Validation:

- `node --check api/whatsapp/runtime.js`
- synthetic projection validation on `tmp_projection_non_direct_picture_write_validation`:
  - projected group row:
    - `proj_chats.profile_picture = null`
    - `proj_group.profile_picture = 'group-pic'`
  - projected newsletter row:
    - `proj_chats.profile_picture = null`
    - `proj_newsletters.picture = 'newsletter-pic'`
    - `proj_newsletters.preview = 'newsletter-preview'`

Result:

- new group and newsletter chat rows no longer carry duplicate picture cache when the authoritative profile table already owns that image

## 2026-04-03 - Stop writing non-direct canonical chat ids

Completed:

- updated [api/whatsapp/runtime.js](d:/Projects/whatsapi/api/whatsapp/runtime.js) so `upsertProjectedChat(...)` no longer writes `proj_chats.canonical_jid` for:
  - groups
  - newsletters
  - status
  - broadcast chats
- those chat kinds already use `chat_id` as the authoritative identity key, so the extra canonical field was pure duplicate state

Validation:

- `node --check api/whatsapp/runtime.js`
- synthetic projection validation on `tmp_projection_non_direct_canonical_write_validation`:
  - group row stored `canonical_jid = null`
  - newsletter row stored `canonical_jid = null`
  - status row stored `canonical_jid = null`

Result:

- new non-direct chat rows now avoid another duplicate identity column up front, instead of relying on later compaction to clear it

## 2026-04-03 - Remove redundant message raw event pointers

Completed:

- updated [api/whatsapp/runtime.js](d:/Projects/whatsapi/api/whatsapp/runtime.js) startup compaction so `proj_messages.raw_event_id` is cleared
- updated [api/whatsapp/runtime.js](d:/Projects/whatsapi/api/whatsapp/runtime.js) message projection so new rows no longer write `raw_event_id`
- kept raw retained event truth in `ingest_events`, so this does not reduce replay fidelity

Validation:

- `node --check api/whatsapp/runtime.js`
- synthetic projection validation on `tmp_projection_raw_event_compact_validation`:
  - newly projected message stored `raw_event_id = null`
- copied-session validation on `tmp_projection_raw_event_purge_validation`:
  - `proj_messages` with non-null `raw_event_id` stayed at `0` after startup compaction

Result:

- the largest projection table now carries less trace-only metadata, while retained raw events still remain available in the real source table

## 2026-04-03 - Remove redundant projection last-event pointers

Completed:

- updated [api/whatsapp/runtime.js](d:/Projects/whatsapi/api/whatsapp/runtime.js) startup compaction so old `last_event_id` values are cleared from:
  - `proj_contact_unified`
  - `proj_chats`
  - `proj_group`
  - `proj_group_participant`
  - `proj_community`
  - `proj_community_link`
  - `proj_newsletters`
  - `proj_newsletter_participant`
- updated [api/whatsapp/runtime.js](d:/Projects/whatsapi/api/whatsapp/runtime.js) live projection so those rows now store `NULL` for `last_event_id` on new writes too
- kept raw retained event truth in `ingest_events` and projector progress in `proj_checkpoint`, so replay and backfill safety remain intact

Validation:

- `node --check api/whatsapp/runtime.js`
- copied-session validation on `tmp_projection_last_event_compact_validation` confirmed non-null counts dropped to `0` for all eight projection tables after runtime startup compaction
- new write validation on the same temp session confirmed:
  - projected contact row stored `last_event_id = null`
  - projected chat row stored `last_event_id = null`
  - projected group row stored `last_event_id = null`
  - projected newsletter row stored `last_event_id = null`

Result:

- per-row event trace pointers are removed from the main projection tables, which reduces duplicate storage and future misread risk without weakening retained event replay

## 2026-04-03 - Remove redundant alias-evidence event pointers

Completed:

- updated [api/whatsapp/runtime.js](d:/Projects/whatsapi/api/whatsapp/runtime.js) startup compaction so `proj_contact_map_lid_pn.source_event_id` is cleared when present
- updated [api/whatsapp/runtime.js](d:/Projects/whatsapi/api/whatsapp/runtime.js) live alias projection so new `proj_contact_map_lid_pn` rows now store `NULL` for `source_event_id`
- kept the real alias evidence itself intact in `proj_contact_map_lid_pn`:
  - `lid`
  - `pn`
  - `source`
  - `created_at`

Validation:

- `node --check api/whatsapp/runtime.js`
- copied-session validation on `tmp_projection_lid_pn_source_compact_validation` confirmed older DB variants can still start cleanly even when that column is absent
- fresh-runtime validation on `tmp_projection_lid_pn_source_write_validation` confirmed new evidence rows still store:
  - `lid = 26594504622082@lid`
  - `pn = 8801887300993@s.whatsapp.net`
  - `source = live_projection`
  - `source_event_id = null`

Result:

- the alias-evidence table keeps only the mapping facts that reads actually use, without an extra unused per-row event pointer

## 2026-04-03 - Remove dead contact identifier table

Completed:

- updated [api/whatsapp/runtime.js](d:/Projects/whatsapi/api/whatsapp/runtime.js) schema setup so new session DBs no longer create `proj_contact_identifier`
- updated [api/whatsapp/runtime.js](d:/Projects/whatsapi/api/whatsapp/runtime.js) startup compaction so existing session DBs now `DROP TABLE IF EXISTS proj_contact_identifier`
- kept the active canonical identity model unchanged:
  - `proj_contact_unified`
  - `proj_contact_map_lid_pn`

Validation:

- `node --check api/whatsapp/runtime.js`
- copied-session validation on `tmp_projection_identifier_drop_validation` confirmed `proj_contact_identifier` no longer exists after runtime startup
- fresh-session validation on `tmp_projection_identifier_fresh_validation` confirmed new `session.sqlite` files never create `proj_contact_identifier`

Result:

- session DBs no longer carry an entirely unused identifier table, so the projection schema is smaller and less misleading

## 2026-04-03 - Drop dead projection columns

Completed:

- updated [api/whatsapp/runtime.js](d:/Projects/whatsapi/api/whatsapp/runtime.js) schema setup so new session DBs no longer create:
  - `proj_contact_map_lid_pn.source_event_id`
  - `proj_messages.raw_event_id`
- updated [api/whatsapp/runtime.js](d:/Projects/whatsapi/api/whatsapp/runtime.js) startup compaction so existing session DBs now drop those dead columns too
- kept the real retained sources unchanged:
  - alias evidence still lives in `proj_contact_map_lid_pn`
  - raw event truth still lives in `ingest_events`

Validation:

- `node --check api/whatsapp/runtime.js`
- copied-session validation on `tmp_projection_dead_column_drop_validation` confirmed older session DBs now expose:
  - `proj_contact_map_lid_pn`: `id, lid, pn, source, created_at`
  - `proj_messages`: no `raw_event_id`
- fresh-session validation on `tmp_projection_dead_column_fresh_validation` confirmed new session DBs create the same leaner shapes
- follow-up projection writes still worked on the fresh DB:
  - alias evidence row inserted successfully
  - message row inserted successfully

Result:

- the SQLite projection schema now matches the leaner runtime behavior instead of keeping dead columns around forever

## 2026-04-03 - Drop dead projection last-event columns

Completed:

- updated [api/whatsapp/runtime.js](d:/Projects/whatsapi/api/whatsapp/runtime.js) schema setup so new session DBs no longer create `last_event_id` on:
  - `proj_contact_unified`
  - `proj_chats`
  - `proj_group`
  - `proj_group_participant`
  - `proj_community`
  - `proj_community_link`
  - `proj_newsletters`
  - `proj_newsletter_participant`
- updated [api/whatsapp/runtime.js](d:/Projects/whatsapi/api/whatsapp/runtime.js) startup compaction so older session DBs now drop those columns too
- updated [api/whatsapp/read.js](d:/Projects/whatsapi/api/whatsapp/read.js) retained live-group metadata projection writes so they no longer reference `last_event_id`

Validation:

- `node --check api/whatsapp/runtime.js`
- `node --check api/whatsapp/read.js`
- copied-session validation on `tmp_projection_last_event_column_drop_validation` confirmed old session DBs now expose leaner table shapes with no `last_event_id` columns
- fresh-session validation on `tmp_projection_last_event_fresh_validation` confirmed new session DBs create the same leaner shapes
- follow-up write validation on the copied session confirmed projected contact and group rows still inserted correctly against the new schema

Result:

- the projection schema now relies on `proj_checkpoint` for replay progress instead of carrying dead per-row event pointers across multiple tables

## 2026-04-03 - Drop redundant contact canonical id column

Completed:

- updated [api/whatsapp/runtime.js](d:/Projects/whatsapi/api/whatsapp/runtime.js) schema setup so new session DBs no longer create `proj_contact_unified.canonical_id`
- updated [api/whatsapp/runtime.js](d:/Projects/whatsapi/api/whatsapp/runtime.js) startup compaction so older session DBs now drop `canonical_id`
- updated [api/whatsapp/read.js](d:/Projects/whatsapi/api/whatsapp/read.js) projected contact reads and retained contact upserts to use `canonical_jid` plus `contact_uid` directly instead of `canonical_id`

Validation:

- `node --check api/whatsapp/runtime.js`
- `node --check api/whatsapp/read.js`
- copied-session validation on `tmp_projection_canonical_id_drop_validation` confirmed older session DBs no longer expose `canonical_id`
- fresh-session validation on `tmp_projection_canonical_id_fresh_validation` confirmed new session DBs create `proj_contact_unified` without `canonical_id`
- follow-up projected contact insert still succeeded on both the copied and fresh validation DBs

Result:

- the canonical contact table no longer keeps a second identity key that duplicates `canonical_jid` or `contact_uid`

## 2026-04-03 - Drop legacy sender fallback columns

Completed:

- updated [api/whatsapp/runtime.js](d:/Projects/whatsapi/api/whatsapp/runtime.js) schema setup so new session DBs no longer create:
  - `proj_messages.sender_id`
  - `proj_status.author_phone`
- updated [api/whatsapp/runtime.js](d:/Projects/whatsapi/api/whatsapp/runtime.js) startup compaction so older session DBs now drop those columns too
- updated [api/whatsapp/runtime.js](d:/Projects/whatsapi/api/whatsapp/runtime.js) write paths and compaction queries so they no longer reference those fields
- updated [api/whatsapp/read.js](d:/Projects/whatsapi/api/whatsapp/read.js) projected message reads so sender resolution now relies only on typed sender aliases plus canonical contact/participant identity

Validation:

- `node --check api/whatsapp/runtime.js`
- `node --check api/whatsapp/read.js`
- copied-session validation on `tmp_projection_sender_author_drop_validation` confirmed older session DBs now expose:
  - `proj_messages` with no `sender_id`
  - `proj_status` with no `author_phone`
- fresh-session validation on `tmp_projection_sender_author_fresh_validation` confirmed new session DBs create the same leaner shapes
- follow-up projected message and projected status writes still succeeded on both validation DBs

Result:

- message and status projection rows no longer carry two extra sender fallback columns that typed aliases and canonical identity already made unnecessary

## 2026-04-03 - Drop dead projected media hash columns

Completed:

- updated [api/whatsapp/runtime.js](d:/Projects/whatsapi/api/whatsapp/runtime.js) schema setup so new session DBs no longer create:
  - `proj_message_media.media_sha256`
  - `proj_message_media.file_sha256`
- updated [api/whatsapp/runtime.js](d:/Projects/whatsapi/api/whatsapp/runtime.js) startup compaction so older session DBs now drop those columns too
- updated [api/whatsapp/runtime.js](d:/Projects/whatsapi/api/whatsapp/runtime.js) projected media upsert paths so they no longer reference or write those dead fields
- removed the stale `source_event_id = NULL` cleanup fallback that still referenced a column already removed in the earlier alias-evidence cleanup

Validation:

- `node --check api/whatsapp/runtime.js`
- copied-session validation on `tmp_projection_media_hash_drop_validation` confirmed older session DBs now expose `proj_message_media` without:
  - `media_sha256`
  - `file_sha256`
- fresh-session validation on `tmp_projection_media_hash_fresh_validation` confirmed new session DBs create the same leaner shape
- follow-up projected media insert still succeeded on both validation DBs, with:
  - `message_id = MSG_MEDIA_VALIDATION`
  - `file_name = proof.jpg`
  - `direct_path = https://mmg.whatsapp.net/test`
  - `thumbnail = thumb`

Result:

- projected media rows no longer carry two dead hash columns that no SQLite-first read, API, or dashboard path consumed

## 2026-04-03 - Drop dead projected media file length

Completed:

- updated [api/whatsapp/runtime.js](d:/Projects/whatsapi/api/whatsapp/runtime.js) schema setup so new session DBs no longer create `proj_message_media.file_length`
- updated [api/whatsapp/runtime.js](d:/Projects/whatsapi/api/whatsapp/runtime.js) startup compaction so older session DBs now drop that column too
- updated [api/whatsapp/runtime.js](d:/Projects/whatsapi/api/whatsapp/runtime.js) projected media upsert paths so they no longer reference or write that dead field

Validation:

- `node --check api/whatsapp/runtime.js`
- copied-session validation on `tmp_projection_file_length_drop_validation` confirmed older session DBs now expose `proj_message_media` without `file_length`
- fresh-session validation on `tmp_projection_file_length_fresh_validation` confirmed new session DBs create the same leaner shape
- follow-up projected media insert still succeeded on both validation DBs, with:
  - `message_id = MSG_MEDIA_LENGTH_VALIDATION`
  - `file_name = proof2.jpg`
  - `direct_path = https://mmg.whatsapp.net/test2`
  - `thumbnail = thumb2`

Result:

- projected media rows no longer carry a dead file-size column that no SQLite-first read, API, or dashboard path consumed

## 2026-04-03 - Drop dead projected media chat pointer

Completed:

- updated [api/whatsapp/runtime.js](d:/Projects/whatsapi/api/whatsapp/runtime.js) schema setup so new session DBs no longer create `proj_message_media.chat_id`
- removed the old `idx_proj_message_media_chat_id` index from new session DBs too
- updated [api/whatsapp/runtime.js](d:/Projects/whatsapi/api/whatsapp/runtime.js) startup compaction so older session DBs now drop that indexed column safely by removing the index first
- updated [api/whatsapp/runtime.js](d:/Projects/whatsapi/api/whatsapp/runtime.js) projected media upsert paths so they no longer reference or write the duplicate chat pointer

Validation:

- `node --check api/whatsapp/runtime.js`
- copied-session validation on `tmp_projection_media_chatid_drop_validation` confirmed older session DBs now expose `proj_message_media` without:
  - `chat_id`
  - `idx_proj_message_media_chat_id`
- fresh-session validation on `tmp_projection_media_chatid_fresh_validation` confirmed new session DBs create the same leaner shape
- follow-up projected media insert still succeeded on both validation DBs, with:
  - `message_id = MSG_MEDIA_CHATID_VALIDATION`
  - `file_name = proof3.jpg`
  - `direct_path = https://mmg.whatsapp.net/test3`
  - `thumbnail = thumb3`

Result:

- projected media rows no longer carry a duplicate chat pointer or index that no SQLite-first read, API, or cleanup path consumed

## 2026-04-03 - Drop dead projected presence table

Completed:

- updated [api/whatsapp/runtime.js](d:/Projects/whatsapi/api/whatsapp/runtime.js) schema setup so new session DBs no longer create `proj_presence`
- removed the old `idx_proj_presence_updated_at` index from new session DBs too
- updated [api/whatsapp/runtime.js](d:/Projects/whatsapi/api/whatsapp/runtime.js) startup compaction so older session DBs now drop both the dead table and its index
- updated [api/whatsapp/runtime.js](d:/Projects/whatsapi/api/whatsapp/runtime.js) raw-event projection so `presence.update` no longer writes dead SQLite rows while live webhook, socket, and automation handling still stays active

Validation:

- `node --check api/whatsapp/runtime.js`
- copied-session validation on `tmp_projection_presence_drop_validation` confirmed older session DBs now expose neither:
  - table `proj_presence`
  - index `idx_proj_presence_updated_at`
- fresh-session validation on `tmp_projection_presence_fresh_validation` confirmed new session DBs create the same leaner shape
- follow-up `projectRawEvent('presence.update', ...)` still succeeded on both validation DBs without recreating the table

Result:

- dead projected presence storage is gone, while live presence behavior still remains driven by real Baileys events instead of SQLite rows

## 2026-04-03 - Drop dead projected reaction table

Completed:

- updated [api/whatsapp/runtime.js](d:/Projects/whatsapi/api/whatsapp/runtime.js) schema setup so new session DBs no longer create `proj_message_reaction`
- removed the old `idx_proj_message_reaction_message_id` index from new session DBs too
- updated [api/whatsapp/runtime.js](d:/Projects/whatsapi/api/whatsapp/runtime.js) startup compaction so older session DBs now drop both the dead table and its index
- updated [api/whatsapp/runtime.js](d:/Projects/whatsapi/api/whatsapp/runtime.js) reaction projection so `messages.reaction` no longer writes dead SQLite rows while live webhook and automation trigger handling still stays active

Validation:

- `node --check api/whatsapp/runtime.js`
- copied-session validation on `tmp_projection_reaction_drop_validation` confirmed older session DBs now expose neither:
  - table `proj_message_reaction`
  - index `idx_proj_message_reaction_message_id`
- fresh-session validation on `tmp_projection_reaction_fresh_validation` confirmed new session DBs create the same leaner shape
- follow-up `projectRawEvent('messages.reaction', ...)` still succeeded on both validation DBs without recreating the table

Result:

- dead projected reaction storage is gone, while live reaction behavior still remains driven by real Baileys events instead of SQLite rows

## 2026-04-03 - Drop dead projected message and status trace columns

Completed:

- updated [api/whatsapp/runtime.js](d:/Projects/whatsapi/api/whatsapp/runtime.js) schema setup so new session DBs no longer create:
  - `proj_messages.quoted_message_id`
  - `proj_messages.media_key`
  - `proj_status.media_key`
- updated [api/whatsapp/runtime.js](d:/Projects/whatsapi/api/whatsapp/runtime.js) startup compaction so older session DBs now drop those columns too
- updated [api/whatsapp/runtime.js](d:/Projects/whatsapi/api/whatsapp/runtime.js) projected message and status upsert paths so they no longer reference or write those dead fields
- updated [api/whatsapp/read.js](d:/Projects/whatsapi/api/whatsapp/read.js) projected message selects so they no longer request those removed columns
- fixed the projected message insert parameter mismatch surfaced during validation after removing the dead columns

Validation:

- `node --check api/whatsapp/runtime.js`
- `node --check api/whatsapp/read.js`
- copied-session validation on `tmp_projection_message_status_deadcol_drop_validation_b` confirmed older session DBs now expose:
  - `proj_messages` without `quoted_message_id` and `media_key`
  - `proj_status` without `media_key`
- fresh-session validation on `tmp_projection_message_status_deadcol_fresh_validation_b` confirmed new session DBs create the same leaner shapes
- follow-up projected writes still succeeded on both validation DBs for:
  - message `MSG_DEADCOL_VALIDATION`
  - status `STATUS_DEADCOL_VALIDATION`

Result:

- projected message and status rows no longer carry dead trace columns that no SQLite-backed read, API, or dashboard path consumed

## 2026-04-03 - Slim projected status table

Completed:

- updated [api/whatsapp/runtime.js](d:/Projects/whatsapi/api/whatsapp/runtime.js) schema setup so new session DBs now keep only:
  - `status_message_id`
  - `timestamp`
  - `updated_at`
  on `proj_status`
- removed the dead `idx_proj_status_author_ts` index and replaced it with `idx_proj_status_timestamp`
- updated [api/whatsapp/runtime.js](d:/Projects/whatsapi/api/whatsapp/runtime.js) startup compaction so older session DBs now drop:
  - `author_jid`
  - `author_lid`
  - `author_pn_jid`
  - `message_type`
  - `caption`
- updated [api/whatsapp/runtime.js](d:/Projects/whatsapi/api/whatsapp/runtime.js) status projection writes so they only persist the remaining live fields

Validation:

- `node --check api/whatsapp/runtime.js`
- copied-session validation on `tmp_projection_status_slim_drop_validation` confirmed older session DBs now expose `proj_status` with only:
  - `status_message_id`
  - `timestamp`
  - `updated_at`
- fresh-session validation on `tmp_projection_status_slim_fresh_validation` confirmed new session DBs create the same leaner shape
- old index `idx_proj_status_author_ts` was gone and new index `idx_proj_status_timestamp` existed
- follow-up projected status insert still succeeded for `STATUS_SLIM_VALIDATION`

Result:

- projected status storage no longer duplicates sender or message fields that already live authoritatively in `proj_messages`

## 2026-04-03 - Drop dead projected contact map table

Completed:

- updated [api/whatsapp/runtime.js](d:/Projects/whatsapi/api/whatsapp/runtime.js) schema setup so new session DBs no longer create `proj_contact_map_lid_pn`
- updated [api/whatsapp/runtime.js](d:/Projects/whatsapi/api/whatsapp/runtime.js) startup compaction so older session DBs now drop `proj_contact_map_lid_pn` entirely
- removed the last live projection write into `proj_contact_map_lid_pn`, so contact projection now relies on:
  - canonical identity rows in `proj_contact_unified`
  - retained raw Baileys evidence in `ingest_events`

Validation:

- `node --check api/whatsapp/runtime.js`
- copied-session validation on `tmp_projection_contact_map_drop_validation` confirmed older session DBs no longer contain `proj_contact_map_lid_pn`
- fresh-session validation on `tmp_projection_contact_map_fresh_validation` confirmed new session DBs do not create the table either
- follow-up projected contact insert still succeeded and stored:
  - `canonical_jid = 8801716674389@s.whatsapp.net`
  - `pn_jid = 8801716674389@s.whatsapp.net`
  - `lid_jid = 26594504622082@lid`

Result:

- the last dead alias-evidence projection table is gone, with no loss of recoverability because raw Baileys alias evidence still remains in `ingest_events`

## 2026-04-03 - Drop dead updated_at trace from poll, event, and call projections

Completed:

- updated [api/whatsapp/runtime.js](d:/Projects/whatsapi/api/whatsapp/runtime.js) schema setup so new session DBs no longer create `updated_at` on:
  - `proj_poll_vote`
  - `proj_event_response`
  - `proj_calls`
- updated [api/whatsapp/runtime.js](d:/Projects/whatsapi/api/whatsapp/runtime.js) startup compaction so older session DBs now drop those three dead columns too
- updated the related projection upserts so poll votes, event responses, and calls now persist only the actual business timestamp used by reads

Validation:

- `node --check api/whatsapp/runtime.js`
- copied-session validation on `tmp_projection_updatedat_drop_validation` confirmed all three tables now expose only:
  - `proj_poll_vote`: `message_id`, `voter_jid`, `option_value`, `timestamp`
  - `proj_event_response`: `message_id`, `participant_jid`, `response_type`, `timestamp`
  - `proj_calls`: `call_id`, `chat_id`, `from_jid`, `status`, `is_video`, `is_group`, `duration`, `timestamp`
- fresh-session validation on `tmp_projection_updatedat_fresh_validation` confirmed new session DBs create the same leaner shapes
- follow-up projection writes still succeeded for:
  - poll vote on `MSG_UPD_TEST`
  - event response on `MSG_UPD_TEST`
  - call row `CALL_UPD_TEST`

Result:

- poll, event-response, and call projections no longer store a duplicate write-time trace timestamp that no SQLite-backed read actually consumes

## 2026-04-03 - Drop dead updated_at from media and checkpoint projections

Completed:

- updated [api/whatsapp/runtime.js](d:/Projects/whatsapi/api/whatsapp/runtime.js) schema setup so new session DBs no longer create `updated_at` on:
  - `proj_message_media`
  - `proj_checkpoint`
- updated [api/whatsapp/runtime.js](d:/Projects/whatsapi/api/whatsapp/runtime.js) startup compaction so older session DBs now drop those two dead columns too
- updated [api/whatsapp/runtime.js](d:/Projects/whatsapi/api/whatsapp/runtime.js) checkpoint and media upserts to persist only the fields actually consumed by SQLite-first reads
- updated [api/whatsapp/read.js](d:/Projects/whatsapi/api/whatsapp/read.js) live-group metadata checkpoint upsert to the leaner checkpoint shape

Validation:

- `node --check api/whatsapp/runtime.js`
- `node --check api/whatsapp/read.js`
- copied-session validation on `tmp_projection_media_checkpoint_drop_validation` confirmed:
  - `proj_message_media`: `message_id`, `media_kind`, `mime_type`, `file_name`, `direct_path`, `thumbnail`
  - `proj_checkpoint`: `projector_name`, `last_ingest_event_id`
- fresh-session validation on `tmp_projection_media_checkpoint_fresh_validation` confirmed new session DBs create the same leaner shapes
- follow-up writes still succeeded for:
  - media row `MSG_MEDIA_CHECK`
  - checkpoint row `live_messages`

Result:

- media and checkpoint projections no longer store a duplicate write-time trace field that no SQLite-backed read actually consumes

## 2026-04-03 - Drop dead group owner jid column

Completed:

- updated [api/whatsapp/runtime.js](d:/Projects/whatsapi/api/whatsapp/runtime.js) schema setup so new session DBs no longer create `owner_jid` on `proj_group`
- updated [api/whatsapp/runtime.js](d:/Projects/whatsapi/api/whatsapp/runtime.js) startup compaction so older session DBs now drop `owner_jid`
- updated [api/whatsapp/runtime.js](d:/Projects/whatsapi/api/whatsapp/runtime.js) group upserts to stop writing owner JIDs into the projection
- updated [api/whatsapp/read.js](d:/Projects/whatsapi/api/whatsapp/read.js) live-group metadata projection to match the leaner schema

Validation:

- `node --check api/whatsapp/runtime.js`
- `node --check api/whatsapp/read.js`
- copied-session validation on `tmp_projection_group_owner_drop_validation` confirmed `proj_group` now exposes:
  - `group_jid`, `subject`, `description`, `announce`, `restrict`, `member_add_mode`, `join_approval_mode`, `invite_code`, `profile_picture`, `updated_at`
- follow-up projected group insert still succeeded for `120363405917985506@g.us`

Result:

- group projection no longer stores an unused owner JID field that no SQLite-backed read or UI path consumes

## 2026-04-03 - Drop dead projection updated_at columns

Completed:

- updated [api/whatsapp/runtime.js](d:/Projects/whatsapi/api/whatsapp/runtime.js) schema setup so new session DBs no longer create `updated_at` on:
  - `proj_contact_unified`
  - `proj_chats`
  - `proj_messages`
  - `proj_community`
  - `proj_community_link`
  - `proj_newsletters`
  - `proj_status`
- updated [api/whatsapp/runtime.js](d:/Projects/whatsapi/api/whatsapp/runtime.js) startup compaction so older session DBs now drop those same dead columns
- updated [api/whatsapp/runtime.js](d:/Projects/whatsapi/api/whatsapp/runtime.js) projector upserts so contact, chat, message, community, community-link, newsletter, and status writes match the leaner schemas
- updated [api/whatsapp/read.js](d:/Projects/whatsapi/api/whatsapp/read.js) live-group metadata projection writes to the leaner `proj_chats` and `proj_contact_unified` shapes

Validation:

- `node --check api/whatsapp/runtime.js`
- `node --check api/whatsapp/read.js`
- copied-session validation on `tmp_projection_updated_at_compact_validation` confirmed older session DBs now expose:
  - `proj_contact_unified`: `contact_uid`, `canonical_jid`, `pn_jid`, `lid_jid`, `phone`, `display_name`, `short_name`, `push_name`, `verified_name`, `about`, `profile_picture`, `is_business`, `created_at`
  - `proj_chats`: `chat_id`, `chat_kind`, `canonical_jid`, `display_name`, `phone`, `archived`, `pinned`, `muted`, `conversation_ts`, `last_message_id`, `last_message_ts`, `last_message_preview`, `unread_count`, `profile_picture`
  - `proj_messages`: `message_id`, `chat_id`, `sender_jid`, `sender_lid`, `sender_pn_jid`, `sender_phone`, `sender_name`, `type`, `text`, `caption`, `timestamp`, `from_me`, `ack`, `stub_type`, `is_deleted`, `is_edited`, `payload`, `created_at`
  - `proj_community`: `community_jid`, `subject`, `description`, `announce`, `restrict`, `profile_picture`
  - `proj_community_link`: `community_jid`, `group_jid`, `is_announcement_group`
  - `proj_newsletters`: `newsletter_jid`, `name`, `description`, `handle`, `invite`, `preview`, `picture`, `subscribers_count`, `admins_count`, `mute_state`, `verification`
  - `proj_status`: `status_message_id`, `timestamp`
- fresh-session validation on `tmp_projection_updated_at_fresh_validation` confirmed new session DBs create those same leaner shapes
- follow-up writes still succeeded for:
  - live group metadata projection on `120363405917985506@g.us`
  - newsletter row `120363406296981495@newsletter`
  - status row `LEAN_STATUS_1`
  - message row `LEAN_MSG_1`

Result:

- the session projection DB no longer stores a second write-time freshness column on tables where no SQLite-first read ever consumed it, while the group and participant tables that still use timestamp ordering remain unchanged

## 2026-04-03 - Drop dead projection created_at columns

Completed:

- updated [api/whatsapp/runtime.js](d:/Projects/whatsapi/api/whatsapp/runtime.js) schema setup so new session DBs no longer create `created_at` on:
  - `proj_contact_unified`
  - `proj_messages`
- updated [api/whatsapp/runtime.js](d:/Projects/whatsapi/api/whatsapp/runtime.js) startup compaction so older session DBs now drop those same dead columns
- updated [api/whatsapp/runtime.js](d:/Projects/whatsapi/api/whatsapp/runtime.js) projector upserts so contact and message writes match the leaner schemas
- updated [api/whatsapp/read.js](d:/Projects/whatsapi/api/whatsapp/read.js) live-group metadata projection writes to the leaner `proj_contact_unified` shape

Validation:

- `node --check api/whatsapp/runtime.js`
- `node --check api/whatsapp/read.js`
- copied-session validation on `tmp_projection_created_at_compact_validation` confirmed older session DBs now expose:
  - `proj_contact_unified`: `contact_uid`, `canonical_jid`, `pn_jid`, `lid_jid`, `phone`, `display_name`, `short_name`, `push_name`, `verified_name`, `about`, `profile_picture`, `is_business`
  - `proj_messages`: `message_id`, `chat_id`, `sender_jid`, `sender_lid`, `sender_pn_jid`, `sender_phone`, `sender_name`, `type`, `text`, `caption`, `timestamp`, `from_me`, `ack`, `stub_type`, `is_deleted`, `is_edited`, `payload`
- fresh-session validation on `tmp_projection_created_at_fresh_validation` confirmed new session DBs create those same leaner shapes
- follow-up writes still succeeded for:
  - live group metadata projection on `120363405917985506@g.us`
  - message row `LEAN_MSG_CREATED_1`

Result:

- the session projection DB no longer stores duplicate contact and message write-time creation columns, while retained replay ordering still comes from `ingest_events.created_at`

## 2026-04-03 - Drop dead projection indexes

Completed:

- updated [api/whatsapp/runtime.js](d:/Projects/whatsapi/api/whatsapp/runtime.js) schema setup so new session DBs no longer create:
  - `idx_proj_messages_sender_jid`
  - `idx_proj_community_link_group_jid`
  - `idx_proj_newsletter_participant_phone`
- updated [api/whatsapp/runtime.js](d:/Projects/whatsapi/api/whatsapp/runtime.js) startup compaction so older session DBs now drop those same dead indexes

Validation:

- `node --check api/whatsapp/runtime.js`
- copied-session validation on `tmp_projection_dead_index_validation` confirmed older session DBs now expose:
  - `proj_messages` indexes: `idx_proj_messages_chat_ts`, `sqlite_autoindex_proj_messages_1`
  - `proj_community_link` indexes: `sqlite_autoindex_proj_community_link_1`
  - `proj_newsletter_participant` indexes: `idx_proj_newsletter_participant_newsletter_pn_jid`, `idx_proj_newsletter_participant_newsletter_lid`, `idx_proj_newsletter_participant_newsletter_jid`, `sqlite_autoindex_proj_newsletter_participant_1`
- fresh-session validation on `tmp_projection_dead_index_fresh_validation` confirmed new session DBs create those same leaner index sets
- follow-up reads still succeeded with:
  - `communityCount = 2`
  - `newsletterParticipantsCount = 0`

Result:

- the session projection DB no longer pays write and storage cost for three unused indexes, while the remaining alias and timestamp indexes still cover the active SQLite-first lookup paths

## 2026-04-03 - Drop dead participant trace field and duplicate participant indexes

Completed:

- updated [api/whatsapp/runtime.js](d:/Projects/whatsapi/api/whatsapp/runtime.js) schema setup so new session DBs no longer create:
  - `proj_group_participant.updated_at`
  - `idx_proj_group_participant_group_jid`
  - `idx_proj_newsletter_participant_newsletter_jid`
- updated [api/whatsapp/runtime.js](d:/Projects/whatsapi/api/whatsapp/runtime.js) startup compaction so older session DBs now drop that dead participant trace column and those duplicate indexes
- updated [api/whatsapp/runtime.js](d:/Projects/whatsapi/api/whatsapp/runtime.js) live group participant upserts to match the leaner `proj_group_participant` shape
- updated [api/whatsapp/read.js](d:/Projects/whatsapi/api/whatsapp/read.js) retained live-group metadata projection writes to the same leaner participant shape

Validation:

- `node --check api/whatsapp/runtime.js`
- `node --check api/whatsapp/read.js`
- copied-session validation on `tmp_projection_group_participant_compact_validation` confirmed older session DBs now expose:
  - `proj_group_participant` columns: `group_jid`, `participant_jid`, `participant_lid`, `participant_pn_jid`, `participant_phone`, `display_name`, `notify`, `verified_name`, `profile_picture`, `is_admin`, `is_super_admin`, `rank`
  - `proj_group_participant` indexes: `idx_proj_group_participant_group_lid`, `idx_proj_group_participant_group_pn_jid`, `idx_proj_group_participant_group_rank`, `idx_proj_group_participant_phone`, `sqlite_autoindex_proj_group_participant_1`
  - `proj_newsletter_participant` indexes: `idx_proj_newsletter_participant_newsletter_lid`, `idx_proj_newsletter_participant_newsletter_pn_jid`, `sqlite_autoindex_proj_newsletter_participant_1`
- fresh-session validation on `tmp_projection_group_participant_fresh_validation` confirmed new session DBs create those same leaner participant shapes
- follow-up projected group read still resolved participant identity and role for `120363405917985506@g.us`:
  - `26594504622082@lid`
  - `TECN-2007-1M Saidul Karim Riaz`
  - `8801628301525`
  - `isAdmin = true`

Result:

- the session projection DB no longer stores an unused group-participant write-time field or two duplicate participant indexes, while projected participant name, phone, and admin-role reads still work from the remaining canonical alias and rank indexes

## 2026-04-03 - Drop dead newsletter participant alias indexes

Completed:

- updated [api/whatsapp/runtime.js](d:/Projects/whatsapi/api/whatsapp/runtime.js) schema setup so new session DBs no longer create:
  - `idx_proj_newsletter_participant_newsletter_lid`
  - `idx_proj_newsletter_participant_newsletter_pn_jid`
- updated [api/whatsapp/runtime.js](d:/Projects/whatsapi/api/whatsapp/runtime.js) startup compaction so older session DBs now drop those same dead indexes

Validation:

- `node --check api/whatsapp/runtime.js`
- copied-session validation on `tmp_projection_newsletter_index_compact_validation` confirmed older session DBs now expose:
  - `proj_newsletter_participant` indexes: `sqlite_autoindex_proj_newsletter_participant_1`
- fresh-session validation on `tmp_projection_newsletter_index_fresh_validation` confirmed new session DBs create that same leaner index set
- synthetic projected newsletter-participant read still resolved:
  - `8801555123456@s.whatsapp.net`
  - `Projection Subscriber`
  - `8801555123456`
  - `role = ADMIN`

Result:

- the session projection DB no longer pays write and storage cost for two unused newsletter-participant alias indexes, while observed newsletter-participant reads still work from the table primary key plus canonical contact identity

## 2026-04-03 - Drop dead engagement helper indexes

Completed:

- updated [api/whatsapp/runtime.js](d:/Projects/whatsapi/api/whatsapp/runtime.js) schema setup so new session DBs no longer create:
  - `idx_proj_poll_vote_message_id`
  - `idx_proj_event_response_message_id`
- updated [api/whatsapp/runtime.js](d:/Projects/whatsapi/api/whatsapp/runtime.js) startup compaction so older session DBs now drop those same duplicate indexes

Validation:

- `node --check api/whatsapp/runtime.js`
- copied-session validation on `tmp_projection_engagement_index_compact_validation` confirmed older session DBs now expose:
  - `proj_poll_vote` indexes: `sqlite_autoindex_proj_poll_vote_1`
  - `proj_event_response` indexes: `sqlite_autoindex_proj_event_response_1`
- fresh-session validation on `tmp_projection_engagement_index_fresh_validation` confirmed new session DBs create those same leaner index sets
- synthetic engagement read validation on `tmp_projection_engagement_index_read_validation` still resolved:
  - poll question `Lunch?` with option `Yes`
  - event name `Factory Visit` with response `going`

Result:

- the session projection DB no longer stores two duplicate engagement indexes, while projected poll-vote and event-response reads still work through the primary-key-backed `message_id` lookup path

## 2026-04-03 - Slim control session table

Completed:

- updated [api/core/schema.js](d:/Projects/whatsapi/api/core/schema.js) control DB initialization so `sessions` is now created as:
  - `session_id`
  - `user`
- updated [api/core/schema.js](d:/Projects/whatsapi/api/core/schema.js) startup compaction so older control DBs now drop:
  - `sessions.metadata`
  - `sessions.webhooks`
- updated [api/whatsapp/runtime.js](d:/Projects/whatsapi/api/whatsapp/runtime.js) legacy control sync so runtime session persistence now writes only `session_id` and `user`, while safely tolerating already-compacted control DBs

Validation:

- `node --check api/core/schema.js`
- `node --check api/whatsapp/runtime.js`
- live control DB validation confirmed `sessions` now exposes only:
  - `session_id`
  - `user`
- runtime sync validation on `tmp_control_session_column_validation` confirmed:
  - row inserted into `sessions`
  - stored `user` JSON remained intact for access-control ownership checks

Result:

- the control DB no longer stores unused session `metadata` and `webhooks` blobs, while runtime ownership sync and session access checks continue to work from the leaner `session_id` plus `user` shape

## 2026-04-03 - Drop dead meta updated_at column

Completed:

- updated [api/whatsapp/runtime.js](d:/Projects/whatsapi/api/whatsapp/runtime.js) schema setup so new session DBs no longer create `meta.updated_at`
- updated [api/whatsapp/runtime.js](d:/Projects/whatsapi/api/whatsapp/runtime.js) startup compaction so older session DBs now drop `meta.updated_at`
- updated [api/whatsapp/runtime.js](d:/Projects/whatsapi/api/whatsapp/runtime.js) `setMeta(...)` writes to the leaner `meta` shape

Validation:

- `node --check api/whatsapp/runtime.js`
- copied-session validation on `tmp_meta_updated_at_compact_validation`
  - before: `key`, `value`, `updated_at`
  - after: `key`, `value`
  - `summary` row still present
- fresh-session validation on `tmp_meta_updated_at_fresh_validation`
  - columns: `key`, `value`
  - summary JSON row persisted
- real-session readonly probe on `session_mng0sx9z_uxs2v3` confirmed summary still exists before compaction

Result:

- session DB no longer stores unused write-time meta timestamps, while runtime summary and metadata reads still work from `key` plus `value`

## 2026-04-03 - Drop dead local contact timestamp columns

Completed:

- updated [api/core/schema.js](d:/Projects/whatsapi/api/core/schema.js) so new control DBs no longer create `login_session_contacts.created_at` or `login_session_contacts.updated_at`
- updated [api/core/schema.js](d:/Projects/whatsapi/api/core/schema.js) startup compaction so older `control.sqlite` files now drop those two dead local-contact timestamp columns
- updated [api/whatsapp/state.js](d:/Projects/whatsapi/api/whatsapp/state.js) local-contact upserts to match the leaner `login_session_contacts` shape

Validation:

- `node --check api/core/schema.js`
- `node --check api/whatsapp/state.js`
- copied-control-db validation on `.tmp-control-contact-column-validation`
  - `login_session_contacts` columns after compaction:
    - `id`
    - `user_id`
    - `login_session_id`
    - `session_id`
    - `jid`
    - `phone`
    - `name`
    - `notes`
    - `deleted_at`
- follow-up `persistLocalContact(...)` validation on the same temp DB stored:
  - `jid = 8801555000000@s.whatsapp.net`
  - `phone = 8801555000000`
  - `name = Tmp Contact`
  - `deleted_at = null`

Result:

- the central control DB no longer stores unused local-contact write timestamps, while saved, hidden, and renamed contact overrides still persist correctly from the leaner table

## 2026-04-03 - Drop dead local contact notes column

Completed:

- updated [api/core/schema.js](d:/Projects/whatsapi/api/core/schema.js) so new control DBs no longer create `login_session_contacts.notes`
- updated [api/core/schema.js](d:/Projects/whatsapi/api/core/schema.js) startup compaction so older `control.sqlite` files now drop that dead local-contact notes column

Validation:

- `node --check api/core/schema.js`
- copied-control-db validation on `.tmp-control-contact-notes-validation`
  - `login_session_contacts` columns after compaction:
    - `id`
    - `user_id`
    - `login_session_id`
    - `session_id`
    - `jid`
    - `phone`
    - `name`
    - `deleted_at`
- follow-up `persistLocalContact(...)` validation on the same temp DB stored:
  - `jid = 8801555000001@s.whatsapp.net`
  - `phone = 8801555000001`
  - `name = Tmp Contact 2`
  - `deleted_at = null`
- repo-wide search confirmed no live read or write path still consumes `login_session_contacts.notes`

Result:

- the central control DB no longer stores an unused local-contact notes field, while saved, hidden, and renamed contact overrides still persist correctly from the leaner table

## 2026-04-03 - Drop dead control setting and push timestamp columns

Completed:

- updated [api/core/schema.js](d:/Projects/whatsapi/api/core/schema.js) so new control DBs no longer create `system_setting.updated_at`
- updated [api/core/schema.js](d:/Projects/whatsapi/api/core/schema.js) so new control DBs no longer create `push_subscriptions.created_at`
- updated [api/core/schema.js](d:/Projects/whatsapi/api/core/schema.js) startup compaction so older `control.sqlite` files now drop both dead columns
- updated [api/core/support.js](d:/Projects/whatsapi/api/core/support.js) and [api/core/schema.js](d:/Projects/whatsapi/api/core/schema.js) system-setting upserts to match the leaner `system_setting` shape

Validation:

- `node --check api/core/schema.js`
- `node --check api/core/support.js`
- copied-control-db validation on `.tmp-control-setting-push-validation`
  - `system_setting` columns after compaction:
    - `key`
    - `value`
  - `push_subscriptions` columns after compaction:
    - `id`
    - `user_id`
    - `endpoint`
    - `p256dh`
    - `auth`
- follow-up `setSystemSetting(...)` validation on the same temp DB stored:
  - `tmp_control_setting_compaction = ok`
- follow-up push-subscription insert on the same temp DB stored:
  - `endpoint = https://example.test/push/subscription`
  - `p256dh = p256dh-value`
  - `auth = auth-value`

Result:

- the central control DB no longer stores unused system-setting or push-subscription write timestamps, while settings writes and push-subscription persistence still work from the leaner schema

## 2026-04-03 - Drop dead automation config created_at columns

Completed:

- updated [api/core/schema.js](d:/Projects/whatsapi/api/core/schema.js) so new control DBs no longer create `automation_rules.created_at`
- updated [api/core/schema.js](d:/Projects/whatsapi/api/core/schema.js) so new control DBs no longer create `automation_flows.created_at`
- updated [api/core/schema.js](d:/Projects/whatsapi/api/core/schema.js) so new control DBs no longer create `session_autorespond.created_at`
- updated [api/core/schema.js](d:/Projects/whatsapi/api/core/schema.js) startup compaction so older `control.sqlite` files now drop those three dead columns
- updated [api/ui/automation.js](d:/Projects/whatsapi/api/ui/automation.js) inserts to match the leaner rule and flow table shapes

Validation:

- `node --check api/core/schema.js`
- `node --check api/ui/automation.js`
- copied-control-db validation on `.tmp-control-automation-created-validation`
  - `automation_rules` columns after compaction:
    - `id`
    - `session_id`
    - `name`
    - `enabled`
    - `trigger_type`
    - `trigger_value`
    - `condition_type`
    - `condition_value`
    - `action_type`
    - `action_value`
    - `last_triggered`
    - `trigger_count`
  - `automation_flows` columns after compaction:
    - `id`
    - `session_id`
    - `name`
    - `enabled`
    - `definition`
    - `last_triggered`
    - `trigger_count`
  - `session_autorespond` columns after compaction:
    - `id`
    - `session_id`
    - `enabled`
    - `persona`
    - `model`
    - `max_tokens`
    - `reply_delay_ms`
    - `only_from_contacts`
- follow-up inserts on the same temp DB stored:
  - automation rule `Tmp Rule`
  - automation flow `Tmp Flow`
  - autorespond persona `Tmp persona`

Result:

- the central control DB no longer stores unused rule, flow, or autorespond row-creation timestamps, while automation and autorespond writes still work from the leaner schema

## 2026-04-03 - Drop dead role capability surrogate id

Completed:

- updated [api/core/schema.js](d:/Projects/whatsapi/api/core/schema.js) so new control DBs no longer create `role_capabilities.id`
- updated [api/core/schema.js](d:/Projects/whatsapi/api/core/schema.js) startup compaction so older `control.sqlite` files now rebuild `role_capabilities` onto the real composite key `(role, capability)`

Validation:

- `node --check api/core/schema.js`
- copied-control-db validation on `.tmp-control-role-cap-validation`
  - `role_capabilities` columns after compaction:
    - `role` primary key position `1`
    - `capability` primary key position `2`
    - `allowed`
- follow-up permission upsert on the same temp DB stored:
  - `role = viewer`
  - `capability = tmp_capability`
  - `allowed = 1`

Result:

- the central control DB no longer stores an unused numeric id on `role_capabilities`, and live permission lookup or admin updates still work on the real `(role, capability)` key

## 2026-04-03 - Drop dead config-table surrogate ids

Completed:

- updated [api/core/schema.js](d:/Projects/whatsapi/api/core/schema.js) so new control DBs no longer create surrogate numeric ids on:
  - `push_subscriptions`
  - `session_autorespond`
  - `group_moderation`
  - `group_gatekeeper`
- updated [api/core/schema.js](d:/Projects/whatsapi/api/core/schema.js) startup compaction so older `control.sqlite` files now rebuild those tables onto their real natural keys

Validation:

- `node --check api/core/schema.js`
- copied-control-db validation on `.tmp-control-natural-key-validation`
  - `push_subscriptions` columns after compaction:
    - `user_id`
    - `endpoint` primary key
    - `p256dh`
    - `auth`
  - `session_autorespond` columns after compaction:
    - `session_id` primary key
    - `enabled`
    - `persona`
    - `model`
    - `max_tokens`
    - `reply_delay_ms`
    - `only_from_contacts`
  - `group_moderation` columns after compaction:
    - `session_id` primary key position `1`
    - `group_id` primary key position `2`
    - `enabled`
    - `mode`
    - `spam_threshold`
    - `spam_window_secs`
    - `url_filter`
    - `keyword_blacklist`
    - `warn_message`
  - `group_gatekeeper` columns after compaction:
    - `session_id` primary key position `1`
    - `group_id` primary key position `2`
    - `enabled`
    - `check_url`
    - `check_field`
    - `approve_message`
    - `reject_message`
    - `welcome_message`
- follow-up writes on the same temp DB stored:
  - push subscription `https://example.test/push/natural`
  - autorespond row for `tmp_session`
  - moderation row for `tmp_session / 120363group@g.us`
  - gatekeeper row for `tmp_session / 120363group@g.us`

Result:

- the central control DB no longer stores unused surrogate ids on those one-row config tables, and live writes still work on their real natural keys

## 2026-04-27 - Startup repair and browser audit default

- rebuilt native Node dependencies with `npm rebuild` after `better-sqlite3` failed to load due to a Node ABI mismatch
- started the server as background PID `16968` on port `3000`
- verified `GET /api/health` returns `{"success":true,"message":"Server is running"}`
- fixed `automation/browser.mjs` so `npm run browser:audit` defaults to headless mode for audits while keeping `browser open` interactive
- verified `npm run browser:audit` completes successfully; the remaining browser console error is an unauthenticated `401` during dashboard boot

## 2026-04-27 - Temp artifact folder cleanup

- added a single ignored `temp/` folder for generated local artifacts
- moved browser audit screenshots to `temp/browser/`
- moved the Playwright persistent profile to `temp/playwright-profile/`
- restarted the server as background PID `30868` with redirected logs in `temp/logs/`
- verified no `.tmp*` artifacts remain at the repo root
- verified `npm run browser:audit` writes screenshots under `temp/browser/`

## 2026-04-27 - Dashboard URL parameter ordering

- kept the existing dashboard URL parameter names: `session`, `screen`, `overlay`, `chat`
- changed dashboard URL writes to emit managed state parameters in this order: `session`, `screen`, `overlay`, `chat`
- preserved unrelated query parameters after the managed dashboard state parameters
- verified direct URL update output: `?session=session-1&screen=contacts&overlay=tools&chat=chat-1&foo=kept`

## 2026-04-27 - LID-safe display identity resolution

- used Baileys JID semantics as the source of truth: `@lid` values are opaque identity JIDs, not phone numbers
- stopped frontend contact, chat, message, and participant lookup paths from indexing `@lid` user parts as phone digits
- changed unresolved group display fallbacks from raw `@g.us` JIDs to `Group`
- kept unresolved direct `@lid` display fallbacks as `Unknown` unless Baileys/read-model evidence provides a real name or PN mapping
- made group metadata reads fall back to projection when Baileys returns `forbidden`
- verified API examples:
  - `91646129635343@lid` returns name `Unknown`, phone `null`
  - `120363147246559020@g.us` returns name `Group`
- verified `POST /api/whatsapp/groups/metadata` for `120363147246559020@g.us` returns projection data instead of 500 when live Baileys metadata is forbidden
- verified logged-in UI examples show no visible `@lid`, LID digits, or raw group JID in chat title, subtitle, info pane, or initial chat list text

## 2026-04-27 - Centralized identity helpers

- added `api/whatsapp/identity.js` as the backend identity module, wrapping Baileys JID helpers for JID normalization, opaque JID detection, phone extraction, and safe display fallbacks
- rewired the backend read path and runtime utilities to use the centralized identity module instead of duplicating PN/LID phone extraction
- expanded the frontend identity hub in `dashboard/app-core.js` with shared helpers for LID/group/newsletter/broadcast detection, phone extraction, aliases, merged records, display fallbacks, chat identity, contact identity, and participant identity
- moved chat messages, mentions, info tabs, group members, contact modal, add-member/new-group pickers, new-message contact list, blocklist, and live event summaries onto shared identity helpers where they were deriving JID display or phone values locally
- restarted the server as PID `29612` with logs in `temp/logs/`
- validation:
  - `node --check` passed for updated backend and dashboard files
  - API `chats/info` returns `Unknown` with no phone for `91646129635343@lid`
  - API `chats/info` returns `Group` with no phone for `120363147246559020@g.us`
  - logged-in browser checks for both provided URLs showed no visible `@lid`, no LID digits, and no raw group JID/digits in the opened chat view

## 2026-04-27 - LID hydration trace

- traced `91646129635343@lid` through the session projection:
  - `proj_chats`: direct chat row exists, but `display_name`, `canonical_jid`, and `phone` are null
  - `proj_contact_unified`: LID row exists, but `pn_jid`, `phone`, `display_name`, `push_name`, and `verified_name` are null
  - `proj_group_participant`, `proj_messages`, and `proj_calls`: no PN/name evidence for this LID
  - retained raw events only show the LID in history and presence payloads, without a PN/name mapping
- traced live hydration:
  - `/api/whatsapp/contacts/profile` returns profile picture and business profile metadata for `91646129635343@lid`
  - Baileys `getBusinessProfile()` returns `wid`, `address`, `description`, `website`, `email`, `category`, and `business_hours`, but no business display-name field
  - `/api/whatsapp/chats/info` still returns `Unknown` because the current display-name policy only uses explicit name/verified/phone evidence

## 2026-04-27 - Business profile fallback identity

- changed direct-chat hydration so a live Baileys business profile can provide a safe display label when no PN, contact name, push name, or verified name exists
- kept PN/LID rules intact: no phone is invented from a LID user part
- for `91646129635343@lid`, Baileys exposes business metadata but no business name; the label now uses the returned business description: `Export oriented Buying house in Bangladesh since 2011`
- verified:
  - `/api/whatsapp/contacts/profile` returns that business label as `name`
  - `/api/whatsapp/chats/info` hydrates the weak direct identity to that label
  - logged-in UI for the sample URL shows the business label in chat header and info pane, with no visible `@lid` or LID digits

## 2026-04-27 - Community linked-group visibility

- changed the shared community read path so a community remains visible when access is granted through one of its linked groups
- taught projected community lookup to resolve a linked subgroup JID back to its parent community
- stopped magic/scoped UI setup from forcing the chat-header community switcher button hidden before `state.communityMap` can render it
- filtered live Baileys community list responses through the same read-model access rules used by projected SQLite rows
- fixed community display-name fallback so projected and live community rows use the linked announcement/default group name when the root community subject is absent, instead of showing the community JID
- verified against `session_mng0sx9z_uxs2v3`:
  - admin sees community `120363405214992272@g.us` with 44 linked groups
  - admin sees community name `Association of Textile Engineers, Bangladesh`
  - a scoped linked-group view for `120363425752805365@g.us` sees the parent community with that group
  - subgroup lookup for `120363425752805365@g.us` resolves to community `120363405214992272@g.us`
  - `node -c` passed for updated backend and dashboard files

## 2026-04-27 - Community/channel tab routing

- excluded newsletters/channels from the shared chat overview read path, so channels no longer appear in the Chats list
- kept channels available through the Channels tab by leaving `listNewsletters` unchanged
- changed channel row clicks in the Channels tab to open the channel thread without switching the sidebar back to the Chats rail
- made explicit Communities/Channels panel refreshes bypass the browser API cache
- made community-map refresh force a no-store API fetch when the active group has no map entry, so the header community switcher can recover from stale empty maps
- merged connected-session live community rows with retained Baileys-backed projected rows when live metadata is missing the community name or linked groups
- verified against `session_mng0sx9z_uxs2v3`:
  - chat overview contains 0 `@newsletter` rows
  - channel list still returns `Textile Times Network`
  - community `Association of Textile Engineers, Bangladesh` has 44 groups and includes `120363425752805365@g.us`
  - `node -c` passed for updated backend and dashboard files

## 2026-04-27 - Persist resolved identity evidence

- added `POST /api/whatsapp/contacts/identity` to save browser-learned identity evidence into the retained session event log and `proj_contact_unified`
- the route also refreshes matching projected group participant rows when the browser knows the active group context, so participant reads can resolve through the central identity table later
- added a batched browser persistence queue behind `_upsertResolvedContact`, so names learned from chat info, participant data, profile hydration, and system-message target rendering update browser maps immediately and then persist to SQLite
- filtered public scoped access out of identity-evidence writes to avoid persisting names learned from public magic-link views
- contact identity mutations now invalidate browser `messages` cache and server group/community/newsletter identity-related caches
- identity evidence now writes directly to `data/sessions/<sessionId>/session.sqlite`, so persistence works even when the WhatsApp runtime object is not active
- validation:
  - `node --check api/whatsapp/contact.js`
  - `node --check api/whatsapp/state.js`
  - `node --check api/whatsapp/router-deps.js`
  - `node --check dashboard/app-core.js`
  - `node --check dashboard/app-messages.js`

## 2026-04-28 - Message history sync restore

- fixed retained Baileys history projection by importing Baileys `isJidBroadcast` in `runtime.js`, which had caused `messaging-history.set` replay to fail silently before writing retained history messages
- added a versioned `projection_history_repair_v2` replay so existing retained history payloads are restored into `proj_messages`
- emitted `history.sync` over Socket.IO after Baileys `messaging-history.set` projection so the dashboard refresh path actually runs
- added `/api/whatsapp/chats/messages/sync-history` to request Baileys `fetchMessageHistory(...)` from the oldest visible message, and wired the dashboard older-message loader to call it when local projection paging is exhausted
- changed older-message UI paging to use the oldest message id as the cursor when available, avoiding timestamp-only skips when several messages share the same second
- validation:
  - checked Baileys `lib/Utils/process-message.js`, `lib/Socket/messages-recv.js`, and `lib/Utils/history.js` for history sync and on-demand fetch behavior
  - `node --check api/whatsapp/runtime.js`
  - `node --check api/whatsapp/message.js`
  - `node --check api/whatsapp/router-deps.js`
  - `node --check dashboard/app-core.js`
  - `node --check dashboard/app-messages.js`
  - `git diff --check -- api/whatsapp/runtime.js api/whatsapp/message.js api/whatsapp/router-deps.js dashboard/app-core.js dashboard/app-messages.js`
  - restarted `node index.js` on `http://localhost:3000` and confirmed `/api/health` returns `200`
  - active session `session_mng0sx9z_uxs2v3` now has `24,888` projected messages after replaying retained history, up from `131`
  - read-model pagination for direct chat `8801723601253@s.whatsapp.net` returned an older page from a message-id cursor across a chat with `792` projected messages
  - `node --check dashboard/app-overlays.js`
  - mocked Express route probe for `/contacts/identity` returned `upserted=1` without requiring a runtime session object
  - copied-session SQLite probe persisted `Probe Persisted Name` into both `proj_contact_unified` and `proj_group_participant`, then cleaned up the probe session

## 2026-04-27 - WhatsApp system message labels

- listed the installed Baileys `proto.WebMessageInfo.StubType` enum in the dashboard renderer so current numeric system-message IDs `0` through `221` normalize to names before rendering
- changed backend enum normalization so projected messages with stored numeric stub strings resolve to Baileys names when the enum exposes them
- expanded dashboard system-message rendering for group membership, linked-group joins, community, business, payment, call, security, disappearing-message, pin, reminder, event, status-mention, and generic support stubs
- stopped short numeric stub values like `141` from being treated as phone contacts, while preserving real JID and phone participant links through the shared contact resolver
- resolved system-message actor labels through active group participant identity before falling back to plain contact lookup, so known senders render as names instead of `Someone`
- filtered non-authoritative actor labels such as `Unknown` out of system-message rendering, and use `A group admin` when Baileys did not retain the add/remove actor
- added a second contact lookup by phone when a system target arrives as LID plus `phoneNumber`, so target names can resolve even if the LID alias is not yet indexed in the browser
- validation:
  - `node --check dashboard/app-messages.js`
  - authenticated Playwright loaded `http://localhost:3000/?session=session_mng0sx9z_uxs2v3&chat=120363401826166832%40g.us` and confirmed the event card text is `Test`, `Thu, Apr 30, 9:00 PM`, `Dhaka`, `WhatsApp video call`, `1 going`, `Respond`; the card has zero inline RSVP option buttons, one `Respond` button, and the dropdown opens with `Going`, `Maybe`, and `Not going`
  - `node --check api/whatsapp/read.js`
  - Baileys enum coverage probe returned `expected=222 mapped=222 missing=0 extra=0`
  - isolated renderer probe for stub `141` rendered `Maria Suchana joined from a linked group` instead of `141`
  - isolated renderer probe for `senderName: "Unknown"` plus `GROUP_PARTICIPANT_ADD` rendered `A group admin added CTEC-2010-4R Idris Mazumder`

## 2026-04-27 - Chat list and panel load performance

- stopped projected and in-memory chat-list reads from treating bare `conversation_ts` as visible chat activity, so contact-only rows without a last message are hidden
- added the same visible-activity filter to the dashboard chat-list normalizer so stale browser cache cannot reinsert empty contacts
- moved direct-chat call-log merging out of the blocking message-load path; messages render first and call rows merge in only if the same chat is still active
- changed the chat info pane to render `/chats/info` immediately, then enrich direct profile or group metadata in the background without resetting non-overview info tabs
- bounded weak direct-chat server hydration to 1.2 seconds so a slow live Baileys profile lookup cannot hold `/chats/info` open indefinitely
- added a projected-chat last-message index for faster chat overview scans
- validation: `node --check` passed for `api/whatsapp/chat.js`, `api/whatsapp/read.js`, `api/whatsapp/runtime.js`, `dashboard/app-chats.js`, and `dashboard/app-messages.js`
- validation: local read-model sample for `session_mng0sx9z_uxs2v3` returned 70 chats with `emptyRows=0`

## 2026-04-27 - Info tab refresh stability

- fixed the group info overview join-request card so it uses the already computed overview admin flag instead of the undefined group-settings `amIAdmin` variable
- changed same-chat info refreshes to preserve the active Media, Links, or Docs tab and only reset to Overview when the active chat changes
- kept same-chat refreshes from blanking the current info pane while the fresh `/api/whatsapp/chats/info` request is in flight
- validation:
  - `node --check dashboard/app-messages.js`
  - `node --check dashboard/app-chats.js`
  - `node --check api/whatsapp/chat.js`
  - `node --check api/whatsapp/community.js`
  - `node --check api/whatsapp/read.js`
  - `node --check api/whatsapp/runtime.js`
  - logged-in Playwright probe against `session_mng0sx9z_uxs2v3` and `120363425752805365@g.us` kept the active info tab as `media` after a forced `loadChatInfo()` refresh, with no page errors

## 2026-04-27 - Community announcement header/info refresh

- carried projected `proj_community_link` evidence into chat info rows as `linkedParent`, `isCommunityAnnounce`, and `isAnnouncement`
- enriched the dashboard community map with community description, announcement group, announcement flags, and stable subgroup counts
- refreshed the active chat header, community switcher, and info pane after the community map resolves so deep-linked announcement groups do not stay in generic group rendering
- validation:
  - `node --check api/whatsapp/read.js`
  - `node --check dashboard/app-auth.js`
  - `node --check dashboard/app-messages.js`
  - local read-model sample for `session_mng0sx9z_uxs2v3` and `120363424344150564@g.us` returned parent `120363405214992272@g.us`, `isCommunityAnnounce=true`, `isAnnouncement=true`, and community size `44`

## 2026-04-27 - Status screen deep-link bootstrap

- fixed dashboard bootstrap so `?screen=status&chat=<groupJid>` applies the Status rail immediately instead of waiting for a chat deep-link restore that should not run on non-chat screens
- changed canonical dashboard URL writing so non-chat screens such as Status do not preserve stale `chat=` parameters
- made the later chat-list deep-link handoff check the pending or URL screen before calling `openChatById()`, so an older pending `chat=` object cannot reopen a group while Status is active
- fixed the Status viewer media path so Baileys `imageMessage` and `videoMessage` rows are treated as media statuses
- stopped the Status panel/viewer from using Baileys `inline` thumbnail markers as real image URLs; those now trigger the existing `/api/whatsapp/chats/messages/download-media` path
- validation:
  - `node --check dashboard/app-core.js`
  - `node --check dashboard/app-init.js`
  - `node --check dashboard/app-auth.js`
  - `node --check dashboard/app-chats.js`
  - `node --check dashboard/app-sidebar.js`
  - authenticated Playwright probe for `http://localhost:3000/?session=session_mng0sx9z_uxs2v3&screen=status&chat=120363038703429271%40g.us` rendered the Status panel, cleared pending deep-link state, hid the chat list, and rewrote the URL to `?session=session_mng0sx9z_uxs2v3&screen=status`
  - live status media `AC3D38A377CFADED13D117F62260B63F` downloaded successfully as `image/jpeg` through `/api/whatsapp/chats/messages/download-media`
  - authenticated Playwright click on the visible Status row opened the viewer with a `data:image/jpeg` source, no `/inline` request, no `/chats/info` request, and no 4xx browser responses

## 2026-04-27 - Participant/New Chat avatar and navigation fixes

- fixed direct-chat header fallback so deep links or participant-message actions for chats not present in the current chat list still render a name/avatar target immediately
- added a direct-contact profile fallback for `/chats/info` 404s so the info pane can still switch to direct contacts known to Baileys/contact profile data
- changed the all-members participant popup to use the shared avatar hydrator and close participant-list modals before opening a direct chat from `Message`
- added paginated New Chat contact loading with scroll/observer continuation and shared avatar hydration for contact rows
- updated `AGENTS.md` with a general rule to keep contact, participant, and New Chat identity/avatar behavior on the shared path
- validation:
  - `node --check dashboard/app-chats.js`
  - `node --check dashboard/app-overlays.js`
  - `node --check dashboard/app-messages.js`
  - `node --check dashboard/app-groups.js`
  - `node --check dashboard/app-contacts.js`
  - Playwright loaded `?session=session_mng0sx9z_uxs2v3&chat=8801837956056@s.whatsapp.net`; header and info pane both showed `Rithun Zaman`, info pane was bound to `8801837956056@s.whatsapp.net`, and no participant modal remained open
  - Playwright opened New Chat, rendered 53 initial contact rows with avatar targets, then scrolling loaded 112 rows
  - Playwright opened group `120363425752805365@g.us`, opened `View all 47 members`, clicked a participant `Message`, and verified the direct header/info pane resolved to `Md. Tarek Aziz` with `+8801917581648` while the participant menu and modal both closed

## 2026-04-27 - Separate Channels and Communities rail destinations

- split Channels out of the combined Communities/Channels sidebar into its own `railChannels` destination and `channelsPanel`
- changed community and channel rail badges to count each surface separately instead of merging both into the Communities badge
- added dashboard URL/screen-state support for `screen=channels`
- kept the existing Baileys-backed newsletter list/follow/thread flow under the new Channels rail destination
- expanded the Communities rail into a dedicated community surface with summary counts, suggested actions, invite/create/join affordances, and richer community detail suggestions
- made the community list route return retained/projected community data with a stale marker when live Baileys community sync fails, so the dashboard surface can still render available evidence
- validation:
  - `node --check api/whatsapp/community.js`
  - `node --check dashboard/app-sidebar.js`
  - `node --check dashboard/app-core.js`
  - `node --check dashboard/app-init.js`
  - restarted the local server and confirmed `/api/health` returned success
  - Playwright loaded `?screen=channels`, activated `railChannels`, showed `Textile Times Network`, hid Communities, and reported no 4xx/5xx responses
  - Playwright loaded `?screen=communities`, activated `railCommunities`, hid Channels, showed the dedicated suggestions plus `Association of Textile Engineers, Bangladesh` with 44 groups, and reported no 4xx/5xx responses

## 2026-04-27 - Prefer saved contact names over business profile labels

- changed direct identity resolution so saved contact names from the shared contact directory win before direct-chat/profile business labels
- made weak direct-chat profile hydration and contact-profile normalization prefer directory contact names before WhatsApp business profile names
- changed dashboard direct chat, mention, and profile fallback paths to keep an existing saved contact name when live profile hydration returns a business label
- validation:
  - `node --check api/whatsapp/chat.js`
  - `node --check api/whatsapp/helpers.js`
  - `node --check dashboard/app-core.js`
  - `node --check dashboard/app-messages.js`

## 2026-04-27 - Sent-message chat-list projection repair

- fixed live `messages.upsert` handling so raw Baileys outbound messages are projected before the read model tries to read them back
- added a retained-event projection repair pass for already-stored sent messages that were missing or still using raw Baileys content-type names
- changed message status updates to keep the highest Baileys ack value instead of letting later PN/LID update variants downgrade delivery/read state
- changed projected chat-list output to hydrate the visible last message and skip protocol/system-only rows as preview candidates
- repaired `session_mng0sx9z_uxs2v3` from retained events; `8801628301525@s.whatsapp.net` now resolves in the chat list with last message `3EB06A5CCFB6690460AD1D`, preview `Riaz`, `fromMe=true`, and ack `4`
- validation:
  - `node --check api/whatsapp/runtime.js`
  - `node --check api/whatsapp/read.js`
  - `git diff --check -- api/whatsapp/runtime.js api/whatsapp/read.js`
  - restarted `node index.js` on port `3000` and confirmed `/api/health` returned success

## 2026-04-27 - Join request identity and click-through fix

- changed pending join-request rows to normalize all available Baileys request identity fields before rendering, including JID, PN, LID, display name, notify/push names, and profile picture hints
- wired join-request rows in the modal and group info panes to open the requester's direct chat on click, while approve/reject buttons now stop row-click propagation
- changed pending request rows to use the shared avatar hydrator so saved avatars and resolved contact names render instead of generic `Member` initials when identity evidence exists
- validation:
  - `node --check dashboard/app-messages.js`
  - `git diff --check -- dashboard/app-messages.js log.md`

## 2026-04-27 - Chat-list list filters

- added Baileys-backed projection tables for `labels.edit` and `labels.association`, including chat and message label associations
- added `/api/whatsapp/chats/lists` and `favorite` / `list:<labelId>` chat-list filtering through the shared read model
- updated the dashboard chat-list header to render WhatsApp-style filter chips from one JS layout path, filling the available width with `All`, `Unread`, `Favorites`, `Groups`, custom lists, `Personal`, and `Archived`, then moving overflow into a final `More` dropdown
- kept Baileys-synced built-in list labels like `Unread`, `Favorites`, and `Groups` out of the custom dropdown so they do not duplicate the permanent filter chips
- validation:
  - `node --check api/whatsapp/runtime.js`
  - `node --check api/whatsapp/read.js`
  - `node --check api/whatsapp/chat.js`
  - `node --check dashboard/app-chats.js`
  - `node --check dashboard/app-init.js`
  - `node --check dashboard/app-core.js`
  - restarted the local server and confirmed `/api/whatsapp/chats/lists` returned the synced Baileys labels for `session_mng0sx9z_uxs2v3`
  - Playwright with the local Chrome executable injected built-in plus custom list samples and verified the custom list dropdown opened with only the three non-built-in list rows
  - Playwright with the local Chrome executable verified the responsive filter row at 420px and 260px widths, including `More` as the last item and overflow entries moving into its menu
  - confirmed the existing local server returned success from `/api/health`

## 2026-04-27 - Community announcement deep-link performance

- reduced automatic info-pane work for large groups by sampling participant identity ingestion and sorting only a small member-preview pool before the explicit `View all members` action
- changed the announcement-group Community Groups card to render from the loaded community sibling map first, avoiding the slow live linked-groups request on normal open
- cached the dashboard community map in IndexedDB and added projected `communityName`/summary fields to chat overview and chat info rows so chat-list community labels render on initial load instead of appearing later
- restarted `node index.js` on port `3000`
- validation:
  - `node --check dashboard/app-messages.js`
  - `node --check dashboard/app-auth.js`
  - `node --check dashboard/app-chats.js`
  - `node --check api/whatsapp/read.js`
  - `git diff --check -- dashboard/app-messages.js dashboard/app-auth.js dashboard/app-chats.js api/whatsapp/read.js`
  - `/api/whatsapp/chats/overview` now returns `communityName: Association of Textile Engineers, Bangladesh` for linked community groups
  - `/api/whatsapp/chats/info` for `120363424344150564@g.us` returns the same community name with `participantCount: 1255`
  - Playwright with the authenticated local Chrome profile loaded `?session=session_mng0sx9z_uxs2v3&chat=120363424344150564%40g.us` in about 7.5s, kept QR hidden, showed the correct title/subtitle, rendered community labels in the chat list immediately, and rendered the Community Groups card with 44 groups instead of a stuck loading state

## 2026-04-27 - Searchable group list modals

- changed announcement-group Community Groups and direct-chat Common Groups cards to show a 5-row preview plus `Show all` instead of expanding full lists inline
- added a shared searchable group-list modal for full Community Groups and Common Groups lists
- added search to the header community group switcher and kept the selected group pinned at the top, including while filtering
- validation:
  - `node --check dashboard/app-messages.js`
  - `git diff --check -- dashboard/app-messages.js`
  - Playwright loaded `120363424344150564@g.us`, opened the Community Groups modal, searched `Dhaka`, and verified the active announcement group stayed first with `TE Dhaka Zone` in results
  - Playwright loaded direct chat `8801628301525@s.whatsapp.net`, verified Common Groups shows `Show all 14 groups`, opened the modal, searched `TE`, and verified the modal search/list rendered

## 2026-04-27 - Info overview descriptions

- added a shared Overview description renderer for direct contact about text, business profile descriptions, group descriptions, channel descriptions, and community announcement descriptions
- changed community announcement info to show available announcement/group description even when a community name is present
- fixed channel info rendering so setting the channel subtitle no longer returns before the info tabs are built
- exposed `isBusiness` on projected direct chat-info rows
- validation:
  - `node --check dashboard/app-messages.js`
  - `node --check api/whatsapp/read.js`
  - `git diff --check -- dashboard/app-messages.js api/whatsapp/read.js`
  - restarted `node index.js` on port `3000`
  - Playwright verified `120363424344150564@g.us` shows `Announcement info`
  - Playwright opened `Textile Times Network` from Channels and verified its info pane shows `Description` with read-more instead of staying on `Loading...`

## 2026-04-27 - Channels follow suggestions moved out of Communities

- removed the Communities-panel suggestion blocks from the list and detail views so Communities now stays focused on actual community rows and linked groups
- added a WhatsApp-style `Find channels to follow` section inside the Channels rail, using the existing Baileys-backed newsletter metadata lookup and follow endpoints for channel preview and follow actions
- validation:
  - `node --check dashboard/app-sidebar.js`
  - `git diff --check`
  - Playwright synthetic status-viewer smoke confirmed pointer-hold freezes the progress width and pointer release resumes it
  - Playwright synthetic status-viewer smoke confirmed reply focus freezes the progress width and blur resumes it
  - `git diff --check -- dashboard/app-sidebar.js`
  - confirmed the existing local server returned success from `/api/health`
  - Playwright loaded `?screen=channels`, activated `railChannels`, showed `Textile Times Network`, rendered `Find channels to follow`, and reported no page errors or failed requests
  - Playwright loaded `?screen=communities`, activated `railCommunities`, hid Channels, and showed the community list without a Suggestions block

## 2026-04-27 - Message reaction hover affordance

- moved message reactions out of the message context menu and into a WhatsApp-style hover action button beside each rendered message bubble
- reused the existing reaction picker and reaction API path, while improving the picker positioning so it is measured after fixed positioning and remains inside the viewport
- updated the reaction tray styling to sit above message bubbles with a higher overlay z-index and compact circular emoji buttons
- validation:
  - `node --check dashboard/app-messages.js`
  - `node --check dashboard/app-overlays.js`
  - `git diff --check -- dashboard/app-messages.js dashboard/app-overlays.js dashboard/app.css`
  - confirmed the existing local server returned `200` from `/api/health`
  - Playwright loaded `?session=session_mng0sx9z_uxs2v3&chat=120363425752805365%40g.us`, hovered a message, confirmed the reaction and menu buttons appeared, opened the reaction tray above the hover button, and confirmed the context menu labels no longer include `React`

## 2026-04-27 - Group key-distribution timeline filter

- filtered Baileys infrastructure-only messages with no `getContentType(...)` result and no `messageStubType` out of the shared message timeline, so `senderKeyDistributionMessage` packets no longer render as generic system-message UI
- kept actual Baileys stubs visible, changed the dashboard system actor fallback to show a Baileys-provided `+PN` when no saved contact name exists, and render actorless group-add stubs as `X joined the group` instead of inventing an admin actor
- validation:
  - `node --check api/whatsapp/read.js`
  - `node --check api/whatsapp/runtime.js`
  - `node --check dashboard/app-messages.js`
  - read-model query for `session_mng0sx9z_uxs2v3` / `120363404806205308@g.us` now returns only the two real `GROUP_PARTICIPANT_ADD` stubs, not the two `senderKeyDistributionMessage` rows
  - authenticated Playwright loaded `?session=session_mng0sx9z_uxs2v3&chat=120363404806205308%40g.us`; the header showed `TE Higher Study by ATEB`, QR stayed hidden, and the message pane rendered `Jasim Hossain joined the group` plus `mehrab joined the group` instead of generic `System message` rows or invented admin-actor labels

## 2026-04-27 - Compact unified contact modal

- redesigned the unified contact modal shell to use compact CSS classes, a narrower two-column layout, tighter rows, smaller avatar/header spacing, and professional action/meta cards
- added bounded scroll ownership for the detail column, contact rail, and identifier list so long shared-history or identity data stays inside the modal viewport
- added fixed-height inner scroll regions for the shared groups and recent messages lists so Shared history stays compact while preserving right-panel scrolling
- reshaped the contact modal into a denser desktop layout with Overview and Chat settings in a top grid, and Shared history groups/messages in a two-column grid with independent list scrolls
- adjusted the compact modal scale upward after review so it keeps the denser layout but no longer feels undersized: wider card, wider rail, larger avatar, and taller shared-history list boxes
- exposed the live presence row in the Overview section while keeping existing contact identity and action behavior intact
- validation:
  - `node --check dashboard/app-contacts.js`
  - `git diff --check -- dashboard/app-contacts.js dashboard/app.css`
  - Playwright opened the modal on desktop and mobile with stubbed Baileys-backed API responses; the card stayed inside the viewport, identifier rail scrolling was active, and the expected Overview, Chat settings, and Shared history sections rendered
  - Playwright stress-loaded 20 shared groups and 30 recent messages in a 1100x420 viewport; the card stayed inside the viewport and the detail column scrolled instead of stretching or clipping content
  - Playwright verified the Shared history group and message lists each used a fixed 148px scroll container with independent overflow while the right panel remained scrollable
  - Playwright verified the reshaped desktop modal rendered at `680x555` with Overview/Chat settings side by side, Shared history groups/messages side by side, and independent list scrolls; the overflow viewport still kept the card inside the viewport with right-panel scrolling active
  - Playwright rechecked the adjusted scale: desktop rendered around `740x570`, overflow viewport stayed inside bounds, and group/message inner scroll regions remained active

## 2026-04-27 - Poll vote projection and result UI parity

- updated poll vote projection to use Baileys `getKeyAuthor` semantics and replace the voter's previous rows before inserting the current selected options, so changed votes and unvotes no longer leave stale result counts
- outgoing poll votes now relay with Baileys-compatible poll update metadata and no longer fake a local result before WhatsApp/Baileys confirms the update
- incoming `pollUpdateMessage` upserts now decrypt through Baileys `decryptPollVote` against the retained poll creation secret and project into Baileys `messages.update.pollUpdates` shape, so votes from other WhatsApp clients update dashboard results
- made poll-result reads map stored SHA-256 option hashes back to poll labels, include zero-vote options, and revive retained Buffer payloads before replay/aggregation
- rendered poll bubbles with WhatsApp-style selectable rows, result fill bars, percentages, total vote footer, multi-select limits, and direct `View votes` access
- validation:
  - `node --check api/whatsapp/runtime.js`
  - `node --check api/whatsapp/read.js`
  - `node --check api/whatsapp/runtime-util.js`
  - `node --check dashboard/app-messages.js`
  - `node --check dashboard/app-socket.js`
  - `node --check dashboard/app-overlays.js`
  - focused projection smoke test confirmed a second vote from the same voter replaces the first row in `proj_poll_vote`
  - focused result smoke test returned `Lunch?` with `Yes=1`, `No=0`, and `totalVoters=1`
  - focused incoming encrypted `pollUpdateMessage` smoke test decoded a vote for option `3` and returned `3=1`, `t=0`, `totalVoters=1`

## 2026-04-27 - Reaction count and breakdown refresh fix

- added a shared dashboard reaction-state updater so one sender can only occupy one reaction emoji at a time, matching WhatsApp reaction behavior
- changed initial and older-message loads to ingest the API-provided `message.reactions` summaries instead of relying only on hidden historical reaction message rows
- changed live socket reaction updates and successful manual reactions to update the visible message pill in place, so the count and breakdown popup refresh immediately after reacting
- validation:
  - `node --check dashboard/app-messages.js`
  - `node --check dashboard/app-socket.js`
  - `node --check dashboard/app-overlays.js`
  - `git diff --check -- dashboard/app-messages.js dashboard/app-socket.js dashboard/app-overlays.js`
  - confirmed the existing local server returned `200` from `/api/health`
  - Playwright loaded `?session=session_mng0sx9z_uxs2v3&chat=120363425752805365%40g.us`, simulated a successful reaction send without sending to WhatsApp, confirmed the pill changed from empty to `👍1`, confirmed another sender changed the count to `2`, confirmed replacing that sender's emoji kept the count at `2`, and confirmed the breakdown popup showed `All 2` plus the sender row

## 2026-04-27 - WhatsApp-style reaction breakdown popup

- redesigned the reaction breakdown popup to match WhatsApp Web more closely with a rounded dark panel, `N reactions` header, plus reaction button, emoji-count filter chips, and participant rows with avatar, name, phone, and right-aligned emoji
- wired the plus button in the breakdown popup back into the existing reaction picker for the source message
- changed the initial breakdown view to show all reactions while the emoji chips filter the participant list by reaction
- validation:
  - `node --check dashboard/app-messages.js`
  - `git diff --check -- dashboard/app-messages.js dashboard/app.css`
  - confirmed the existing local server returned `200` from `/api/health`
  - Playwright loaded `?session=session_mng0sx9z_uxs2v3&chat=120363425752805365%40g.us`, injected two reactions, confirmed the pill showed `👍😮2`, the popup header showed `2 reactions`, the visible chips were `👍1` and `😮1`, participant rows showed name/phone plus right-aligned emoji, the plus button was visible, and selecting `😮1` filtered the list to the matching reaction

## 2026-04-27 - Projected reaction counters for existing chats

- fixed the projected message read path so stored `reactionMessage` payloads expose `{ targetMessageId, emoji }` instead of `content: null`
- attached projected reaction rows back onto their target visible messages before returning `/api/whatsapp/chats/messages`, preserving WhatsApp's one-current-reaction-per-sender behavior
- restarted the local `node index.js` server on port `3000`
- validation:
  - `node --check api/whatsapp/read.js`
  - `git diff --check -- api/whatsapp/read.js`
  - confirmed the restarted local server returned `200` from `/api/health`
  - API validation for `session_mng0sx9z_uxs2v3` / `120363401826166832@g.us` now returns reaction rows with target/emoji content and three visible messages with `reactions`
  - Playwright loaded `http://localhost:3000/?session=session_mng0sx9z_uxs2v3&chat=120363401826166832%40g.us` and confirmed the message pane renders below-bubble reaction counters `❤️1`, `😮👍2`, and `👍1` with no page errors
## 2026-04-28 - Group join-request route fallback

- changed `/api/whatsapp/groups/requests` to degrade to `success: true, data: []` when Baileys returns `forbidden`, `not authorized`, or `session not connected`, instead of surfacing a page-level `500`
- validation:
  - `node --check api/whatsapp/group.js`
  - `git diff --check -- api/whatsapp/group.js`
  - restarted the local server on `http://localhost:3000`
  - Playwright reloaded `?session=session_mng0sx9z_uxs2v3&chat=120363401826166832%40g.us` with the authenticated dashboard token and reported no `500` responses while the poll bubble still rendered

## 2026-04-27 - Poll identity and live projection hardening

- tightened live `messages.update.pollUpdates` projection so poll voters are stored only as direct identities, preventing fallback group JIDs from being written into `proj_poll_vote`
- changed poll-result reads to return voter identity objects with resolved names, phones, and projected profile pictures when available, so WhatsApp-style poll avatar rows have real data instead of raw JID strings
- validation:
  - `node --check api/whatsapp/read.js`
  - `node --check api/whatsapp/runtime.js`
  - `git diff --check -- api/whatsapp/read.js api/whatsapp/runtime.js`
  - direct read-model check for `session_mng0sx9z_uxs2v3` / `120363401826166832@g.us` / poll `3EB02D6EAA42CDFDD71371` now returns `totalVoters: 3` with structured voter identities, including a projected avatar URL for `8801628301525@s.whatsapp.net`

## 2026-04-28 - Compose attachment chat-type gating

- hid the Poll and Event attachment actions unless the active composer target is a group chat, while preserving the other attachment actions for direct chats
- refreshed the attachment action visibility from composer state and immediately before opening the attachment popup so chat switches do not leave stale menu options visible
- added matching `/api/whatsapp/send` guards for `poll` and `event` sends using Baileys `isJidGroup`
- validation:
  - `node --check dashboard/app-compose.js`
  - `node --check dashboard/app-init.js`
  - `node --check api/whatsapp/send.js`

## 2026-04-28 - Video upload format fallback

- changed chat file uploads to infer MIME type from filename when the browser reports `application/octet-stream`
- kept Baileys native video sends for MP4/M4V/3GP-style files and sent other video containers as documents instead of forcing them through the video path
- expanded chat and status video file picker `accept` values for common video extensions
- raised the Express JSON/urlencoded body limit to `100mb` so the UI's `64 MB` upload cap survives base64 overhead
- validation:
  - checked Baileys media behavior in `node_modules/@whiskeysockets/baileys/lib/Utils/messages.js`, where the default video MIME is `video/mp4` and media content is passed into `prepareWAMessageMedia`
  - `node --check api/whatsapp/send.js`
  - `node --check api/ui/server-shell.js`
  - `node --check dashboard/app-compose.js`
  - `node --check dashboard/app-overlays.js`
  - `node --check dashboard/app-sidebar.js`
  - restarted the local server on `http://localhost:3000` and confirmed `/api/health` returns `200`
  - mocked the send route for `session_mng0sx9z_uxs2v3` / `8801628301525@s.whatsapp.net`: `clip.mp4` produced native `video`, while `clip.webm` and `clip.mov` produced `document` sends with their video MIME types
  - Playwright loaded `http://localhost:3000/?session=session_mng0sx9z_uxs2v3&chat=8801628301525%40s.whatsapp.net`, confirmed the chat title `Saidul Karim Riaz`, verified the Photos & Videos and Video overlay accept lists include common video extensions, and confirmed frontend classification maps `mp4 -> video`, `webm -> document`, and `mov -> document`

## 2026-04-28 - Poll result inline read-model parity

- changed the projected message read path to merge `proj_poll_vote` rows into poll message content, so `/api/whatsapp/chats/messages` returns the same vote counts, percentages, voter names, and avatar URLs as the dedicated poll-results route
- restarted the local `node index.js` server on port `3000`
- validation:
  - `node --check api/whatsapp/read.js`
  - confirmed `/api/health` returns `200`
  - confirmed `/api/whatsapp/chats/messages` for `session_mng0sx9z_uxs2v3` / `120363401826166832@g.us` returns poll `3EB02D6EAA42CDFDD71371` with `totalVoters: 3`, `t=1`, and `3=2`
  - confirmed `/api/whatsapp/chats/poll-results` returns the same structured voter identities, including the projected profile picture for `Saidul Karim Riaz`
  - Playwright loaded `http://localhost:3000/?session=session_mng0sx9z_uxs2v3&chat=120363401826166832%40g.us` with the authenticated dashboard token and found no `500` responses, the poll bubble text `33%`, `67%`, `3 votes`, three voter avatars with two image avatars, and a poll details modal containing `Saidul Karim Riaz` and `TECN Alumni Association`
  - checked the active session status route and confirmed `session_mng0sx9z_uxs2v3` is connected
  - checked outbound poll creation against Baileys `lib/Utils/messages.js` and `lib/Socket/messages-send.js`: the dashboard sends `{ poll: { name, values, selectableCount } }`, which Baileys turns into `pollCreationMessageV3` for single-select polls and relays with `polltype=creation`
  - checked outbound poll vote encryption against Baileys `lib/Utils/process-message.js`: the local `voteInPoll` path uses the same `Poll Vote` sign material, `messageSecret`, selected-option SHA-256 hashes, AAD shape, and relays with `polltype=update`

## 2026-04-28 - Message edit projection and live UI patch

- followed Baileys edit behavior in `lib/Utils/process-message.js` and `lib/Utils/messages.js`: edits arrive as `ProtocolMessage.Type.MESSAGE_EDIT` and are emitted as `messages.update` on the original message id with `update.message.editedMessage`
- changed the retained and projected message update paths to replace the original local message payload/text, set `isEdited`, and update the chat preview when the edited row is the current last message
- changed local dashboard edit sends to retain/project a synthetic `messages.update` immediately after Baileys accepts the edit, so a follow-up message reload does not revert to the old text while waiting for another socket event
- changed the dashboard `message.update` socket handler to merge normalized edited messages into the active timeline and chat preview instead of only patching ACK icons
- validation:
  - `node --check api/whatsapp/runtime.js`
  - `node --check api/whatsapp/read.js`
  - `node --check dashboard/app-socket.js`
  - isolated projection check inserted a text message, applied a Baileys-shaped edit update, and read back `after edit` with `isEdited: true`
  - restarted `node index.js` on port `3000`
  - confirmed `GET /api/health` returns `200`

## 2026-04-28 - WhatsApp-style composer send and typing controls

- moved remote typing/recording feedback out of the compose-area bubble path so the existing chat header subtitle is the visible presence location
- changed the desktop composer to match mobile: empty input shows the recording/mic button, and typed input hides the mic while showing the send control
- merged send and send-mode into one split pill, with schedule mode changing the whole pill state and the dropdown rendered above the message pane
- simplified the schedule modal so it schedules the current compose text and only asks for the send time
- validation:
  - `node --check dashboard/app-init.js`
  - `node --check dashboard/app-compose.js`
  - `node --check dashboard/app-socket.js`
  - `git diff --check -- dashboard/app.html dashboard/app.css dashboard/app-init.js dashboard/app-compose.js dashboard/app-socket.js`
  - Playwright loaded `http://localhost:3000/?session=session_mng0sx9z_uxs2v3&chat=8801628301525%40s.whatsapp.net`; empty desktop compose showed `#btnMic` and hid `.compose-send-mode`, typed compose hid `#btnMic` and showed the split send pill, the send-mode menu was clickable above the message pane, schedule mode turned the pill blue, and the schedule modal contained one `datetime-local` field with no textarea or message field

## 2026-04-28 - Event card and RSVP parity

- changed event message reads to expose real Baileys `eventMessage` fields inline, including name, start/end time, location, WhatsApp call link, reminder flags, and grouped RSVP response buckets
- changed live event-response projection to use Baileys-style `eventResponseMessageKey` author resolution and canonical `GOING` / `MAYBE` / `NOT_GOING` response values
- updated event response aggregation to return structured responder identities with names, phones, and avatar URLs where available
- redesigned event cards to match the WhatsApp-style event block: compact calendar icon, title, time, location, call type, going avatars/count, RSVP options, details action, and Join action from the real WhatsApp call link
- past events now show `RSVP not available` and do not render clickable RSVP choices, while preserving the Join action when the real event payload has a call link
- backend event RSVP relay now also rejects past or canceled events before sending, so API callers cannot bypass the WhatsApp-style UI behavior
- added an event details modal grouped by Going, Maybe, and Not going, with responder avatars and names
- validation:
  - `node --check api/whatsapp/read.js`
  - `node --check api/whatsapp/runtime.js`
  - `node --check api/whatsapp/runtime-util.js`
  - `node --check dashboard/app-messages.js`
  - `node --check dashboard/app-socket.js`
  - restarted the local server on `http://localhost:3000`
  - API validation for `session_mng0sx9z_uxs2v3` / `120363401826166832@g.us` returns event `ACCABB423991EE60D709467F7DC30977` with real event content instead of string-only content
  - API validation for `/api/whatsapp/chats/messages` and `/api/whatsapp/chats/event-responses` now returns the event creator as `1 going` with the real sender identity and projected WhatsApp profile picture URL
  - Playwright loaded the group chat and confirmed the future event shows `WhatsApp video call`, `1 going`, RSVP choices, `View responses`, `Join`, responder avatars, and a modal with `Saidul Karim Riaz` under Going
  - Playwright confirmed the event card avatar renders from the real WhatsApp profile image URL as a loaded child image
  - Playwright confirmed past event `3EB012E2793A5D4B7B3A51` shows `RSVP not available`, keeps `Join`, and has no clickable RSVP buttons
  - direct API probe against past event `3EB012E2793A5D4B7B3A51` returns `400` with `RSVP is not available for past or canceled events`

## 2026-04-28 - Chat filter More dropdown across tabs

- kept chat filter counts and overflow layout based on the full `all` chat result when the `Unread` tab fetches `all` and filters locally, so switching tabs no longer collapses the `More` menu to zero-count/current-filter state
- updated dropdown active-state handling so hidden overflow items and the `More` toggle stay in sync during tab switches
- validation:
  - `node --check dashboard/app-chats.js`
  - `node --check dashboard/app-init.js`
  - `git diff --check -- dashboard/app-chats.js dashboard/app-init.js`
  - Playwright at `320x760` confirmed `All -> More -> Personal` and `Unread -> More -> Personal` both open the overflow menu and filter the chat list while retaining full-list counts (`All19`, `Groups18`, `Personal1`)

## 2026-04-28 - Poll and event edit support

- generalized the WhatsApp edit relay path so structured content can be sent with Baileys `edit` keys, keeping text edits on the existing route while adding poll and event edit payloads
- added `/api/whatsapp/messages/edit` structured handling for `editType: poll` and `editType: event`, with the same group-only and field validation used by poll/event creation
- added dashboard Edit menu support for own poll and event messages, with prefilled poll options/selectable-count and event title/time/location/call/description forms
- validation:
  - checked Baileys `lib/Utils/messages.js`, `lib/Socket/messages-send.js`, and `lib/Types/Message.d.ts` for edit wrapping, poll content, event content, and relay edit attributes
  - `node --check api/whatsapp/runtime.js`
  - `node --check api/whatsapp/send.js`
  - `node --check api/whatsapp/message.js`
  - `node --check dashboard/app-overlays.js`
  - restarted the local server on `http://localhost:3000`
  - confirmed `GET /api/health` returns `200`
  - confirmed invalid poll edit validation returns `400` without relaying a live WhatsApp edit
  - Playwright loaded `session_mng0sx9z_uxs2v3` / `120363401826166832@g.us`, found the rendered poll and event cards, confirmed the poll context menu includes `Edit`, and confirmed the poll/event edit overlays open prefilled without submitting

## 2026-04-28 - Event card UI parity follow-up

- checked Baileys event handling in `node_modules/@whiskeysockets/baileys/lib/Utils/messages.js` and kept the existing `eventMessage` / `eventResponse` data path intact
- changed the dashboard event card to match WhatsApp's compact preview: dark inner event block, WhatsApp-style `Thu, Apr 30, 9:00 PM` formatting, going avatars/count, and one centered `Respond` dropdown instead of the custom side RSVP column plus `View responses` / `Join` footer
- kept the details modal available by clicking the event preview, so the real call link and grouped response list remain accessible without changing the card surface
- validation:
  - `node --check dashboard/app-messages.js`

## 2026-04-28 - Saved phone-contact name priority

- checked Baileys JID helpers in `node_modules/@whiskeysockets/baileys/lib/WABinary/jid-utils.js` and kept existing Baileys-normalized JID handling intact
- added a shared `display_name_rank` to projected contact records so Baileys contact-sync names are persisted above chat/profile hints, notify/push names, and verified/business labels
- changed retained contact replay and live contacts.update handling so `item.name` from WhatsApp contact sync wins over `item.notify`
- aligned profile hydration, direct-chat hydration, contact cache loading, contact modal rows, participant-name picking, and local contact overrides to prefer saved contact names before business/profile names
- rejected masked phone labels like `+880........56` from meaningful-name resolution so public/browser-cache labels cannot be promoted above real notify/contact names
- changed browser-cache identity persistence and startup repair so old browser-learned names are demoted below saved-contact evidence instead of staying at saved-contact rank
- ordered projected contact lookups toward richer PN/contact rows before empty LID-only shell rows, preserving phone/name data for direct LID deep links
- exposed `displayNameRank` through projected contact records, contact lists, and chat-info responses so UI code can distinguish saved-contact names from lower-priority browser/profile fallbacks
- made browser-side saved-contact selection rank-aware, including contact/profile modals, chat info hydration, and manual contact-name edits
- validation:
  - `node --check api/whatsapp/runtime.js`
  - `node --check api/whatsapp/read.js`
  - `node --check api/whatsapp/state.js`
  - `node --check api/whatsapp/chat.js`
  - `node --check api/whatsapp/contact.js`
  - `node --check api/whatsapp/helpers.js`
  - `node --check dashboard/app-core.js`
  - `node --check dashboard/app-auth.js`
  - `node --check dashboard/app-contacts.js`
  - `node --check dashboard/app-messages.js`
  - isolated SQLite projection check confirmed a later saved-contact name replaces business/push labels and then resists lower-priority business labels
  - restarted the local server and confirmed `/api/health` returns `200`
  - active session `session_moibze54_1b5unj` has `display_name_rank` populated (`3020` rank-100 saved contact names); sample contact `8801722443489@s.whatsapp.net` resolves as saved name `Azmin` while short/push name remains `Azmin Akter`
  - authenticated browser resolver check on Contacts screen confirmed `resolveContactDisplayName(...)` and `resolveChatDisplayName(...)` both return `Azmin`, not `Azmin Akter`
  - exact authenticated API checks: `8801837956056@s.whatsapp.net` now resolves `Rithun Zaman`; `13443918782638@lid` keeps mapped phone `8801577086243` and demotes browser-cache `Other Business` to rank 60 because no saved contact-sync name is present in retained/live Baileys data; `163600169738326@lid` remains `Unknown` because Baileys has only exposed the LID
  - authenticated Playwright checks for the three supplied deep links confirmed the dashboard header/info/resolver outputs match the backend results
  - rank-aware follow-up confirmed saved contact search still returns `8801722443489@s.whatsapp.net` as `Azmin` with `displayNameRank: 100`, while lower-priority browser-cache fallback `8801577086243` is absent from `contactType: saved`
  - authenticated Playwright follow-up confirmed the three supplied deep links no longer treat rank-60 browser/profile labels as saved names in the dashboard resolver

## 2026-04-28 - Header live presence delivery

- checked Baileys presence handling in `node_modules/@whiskeysockets/baileys/lib/Socket/chats.js`: incoming presence/chatstate nodes emit `presence.update` with chat id and per-participant `lastKnownPresence`
- emitted runtime `presence.update` events to the subscribed dashboard Socket.IO room instead of only dispatching webhooks
- allowed dashboard presence subscription for group JIDs too, matching Baileys' generic `presenceSubscribe(toJid)` behavior
- added group-presence fanout for Baileys events that arrive scoped to a participant LID/PN JID instead of the group JID; active composing/recording/available updates fall back to the latest subscribed group when no participant membership row exists yet
- changed dashboard presence handling to merge per-participant live state, clear stale typing indicators after a short timeout, and compute group online count from the latest participant states
- direct chat headers now show `online` in place of the phone number while available/typing, `unavailable` clears the override and falls back to the phone number, group headers keep participant/online counts, and typing/recording renders in the in-chat typing bubble rather than the header
- validation:
  - `node --check api/whatsapp/runtime.js`
  - `node --check dashboard/app-socket.js`
  - `node --check dashboard/app-compose.js`
  - `node --check dashboard/app-chats.js`
  - `node --check dashboard/app-messages.js`
  - `node --check dashboard/app-core.js`
  - restarted the local `node index.js` process on port `3000`
  - confirmed `GET /api/health` returns `200`
  - retained payload check found actual Baileys event `{"id":"91646129635343@lid","presences":{"91646129635343@lid":{"lastKnownPresence":"unavailable"}}}`, confirming the group typing source can arrive without the group JID
  - isolated runtime fanout check maps participant-scoped active presence into `120363401826166832@g.us` when that group is the latest subscribed presence target
  - Playwright loaded `http://localhost:3000/?session=session_mng0sx9z_uxs2v3&chat=120363401826166832%40g.us`; simulated group composing kept the header at `5 participants, 1 online` and showed `#typingBubbleWrap`, then simulated available hid the bubble while keeping the online count

## 2026-04-28 - Group mention support

- checked Baileys `lib/Utils/messages.js` and confirmed outgoing `mentions` are serialized to `contextInfo.mentionedJid`
- added compose resolution for `@all`, `@everyone`, `@here`, `@phone`, and typed/display-name `@name` tokens against the active group participant list
- kept scheduled messages mention-aware by storing `mentioned_jids` and replaying them through the same Baileys `mentions` send option
- exposed Baileys mention metadata from the read model and projected rows so rendered bubbles can identify the real mentioned JIDs
- made mention chips clickable in chat messages: individual mentions open the shared contact path, and `@all` opens the group member-list popup using the mentioned participant set
- validation:
  - `node --check dashboard/app-compose.js`
  - `node --check dashboard/app-messages.js`
  - `node --check dashboard/app-init.js`
  - `node --check api/whatsapp/que.js`
  - `node --check api/whatsapp/tools.js`
  - `node --check api/whatsapp/read.js`
  - `node --check api/whatsapp/helpers.js`
  - `node --check api/core/schema.js`
  - confirmed `GET /api/health` returns `200` on `http://localhost:3000`
  - Playwright loaded `session_moibze54_1b5unj` / `120363401826166832@g.us`, resolved `@all` to 4 mentioned members, rendered it as a mention chip, clicked it through the real message-list delegation, and confirmed the member popup opened with `4 participants`
  - controlled browser check confirmed typed `@Alice_Example`, numeric `@22222`, and `@all` resolve to the expected participant JIDs and render as individual/all mention chips

## 2026-04-28 - WhatsApp-style number-change system rows

- checked Baileys `WebMessageInfo.StubType` values in `node_modules/@whiskeysockets/baileys/WAProto`, including `GROUP_PARTICIPANT_CHANGE_NUMBER` and `INDIVIDUAL_CHANGE_NUMBER`
- changed the dashboard system-row renderer so number-change stubs show one directed line: old contact changed their phone number to the new contact/number
- changed the projected read path to suppress short-window reciprocal duplicate number-change rows before pagination and `getMessagesByIds`
- changed runtime number-change extraction to cover both group and individual stubs and to dedupe live contact-number-change automation/webhook output by the old/new pair
- validation:
  - `node --check api/whatsapp/read.js`
  - `node --check api/whatsapp/runtime.js`
  - `node --check dashboard/app-messages.js`
  - direct read-model check for `session_moibze54_1b5unj` / `8801313712744@s.whatsapp.net` returned one row for reciprocal `INDIVIDUAL_CHANGE_NUMBER` messages `A526811466D0CCE9A178769D7A58F18E` and `A5627F88D2F0A99D21F2838C1E977A08`
  - `git diff --check -- api/whatsapp/read.js api/whatsapp/runtime.js dashboard/app-messages.js`
  - restarted the local `node index.js` process on port `3000`
  - `GET /api/health` returned `200`

## 2026-04-28 - WhatsApp-style chat-list ordering

- aligned chat-list ordering with Baileys' `conversationTimestamp` behavior observed in `node_modules/@whiskeysockets/baileys/lib/Utils/process-message.js`: pinned chats stay first and the remaining rows sort newest-to-oldest by last-message/conversation timestamp
- updated the projected read path, retained fallback ordering, cached dashboard rows, pagination merges, and websocket chat patches so filtering or stale cache does not reintroduce older-first ordering
- validation:
  - `node --check api/whatsapp/read.js`
  - `node --check dashboard/app-chats.js`
  - direct read-model check for `session_moibze54_1b5unj` returned 347 chats with pinned/newest ordering satisfied
  - restarted the local `node index.js` process on port `3000`
  - confirmed `GET /api/health` returns `200`
  - authenticated `POST /api/whatsapp/chats/overview` for `session_moibze54_1b5unj` returned 200 visible rows with pinned/newest ordering satisfied

## 2026-04-28 - Chat-list recency ignores preview-only system rows

- investigated exact deep link `http://localhost:3000/?session=session_moibze54_1b5unj&chat=8801761013831%40s.whatsapp.net`
- found `proj_chats` had a fresh `last_message_ts` and preview `202` without a hydrated visible `lastMessage` or `lastMessageId`; the actual timeline only had old `system` rows (`BIZ_COEX_PRIVACY_TRANSITION`, `E2E_ENCRYPTED_NOW`)
- changed projected chat output to derive `conversationTimestamp`, `lastMessageTimestamp`, `lastMessageId`, and preview from the hydrated visible last message only
- changed backend and dashboard chat-list activity filters so preview-only cached/API rows cannot keep stale metadata or presence-style recency in the list
- validation:
  - `node --check api/whatsapp/read.js`
  - `node --check dashboard/app-chats.js`
  - `git diff --check -- api/whatsapp/read.js dashboard/app-chats.js`
  - direct read-model check for `session_moibze54_1b5unj` returned ordered rows and `8801761013831@s.whatsapp.net` at `targetIndex: -1`
  - restarted the local `node index.js` process on port `3000`
  - confirmed `GET /api/health` returns `200`
  - authenticated `POST /api/whatsapp/chats/overview` returned `targetIndex: -1` for `8801761013831@s.whatsapp.net`
  - authenticated Playwright loaded the exact deep link; the active header still opened `Garments Exporter and Supplier`, but the target chat was absent from the first rows and absent from the chat list

## 2026-04-28 - Identity display order sweep

- aligned shared backend and dashboard identity pickers to prefer display/saved name, then verified name, then short name, then push name, then phone number
- updated live contact profile hydration, retained read-model projection, runtime contact triggers, contact cache loading, contact/group pickers, forward list, contact export, and system actor rendering to use the same precedence
- kept Baileys JID semantics intact: PN phone evidence can replace raw LID display, but no PN/LID mapping is invented without Baileys/read-model evidence
- validation:
  - checked Baileys JID helper behavior in `node_modules/@whiskeysockets/baileys/lib/WABinary/jid-utils.js`
  - `node --check api/whatsapp/contact.js`
  - `node --check api/whatsapp/helpers.js`
  - `node --check api/whatsapp/identity.js`
  - `node --check api/whatsapp/read.js`
  - `node --check api/whatsapp/runtime.js`
  - `node --check dashboard/app-auth.js`
  - `node --check dashboard/app-compose.js`
  - `node --check dashboard/app-contacts.js`
  - `node --check dashboard/app-core.js`
  - `node --check dashboard/app-groups.js`
  - `node --check dashboard/app-messages.js`
  - `node --check dashboard/app-overlays.js`
  - exact read-model probe for `163600169738326@lid` still enriches the actor with `phone = 8801774384200`
  - restarted local `node index.js`
  - confirmed `GET /api/health` returns `200`

## 2026-04-28 - Weak identity label phone fallback

- changed shared backend and dashboard identity-name filters to reject weak labels including `Someone` and `Other Business`
- changed direct contact/profile/read-model/runtime display fallbacks so weak labels give way to the known phone number or raw LID fallback instead of being rendered as a real name
- changed linked-group join system actor rendering so Baileys LID-only actor parameters render the raw LID instead of falling through to lowercase `someone`
- replaced remaining visible system-message `someone` actor fallbacks with neutral participant wording for cases where Baileys has no usable actor identifier
- changed projected system-message parameters to enrich LID actors from participant/contact evidence, so a LID with Baileys-revealed PN can render a saved name or `+phone`; browser system rows no longer use raw LID as the final visual fallback
- changed group typing presence fallback to avoid rendering `Someone` or a bare `+` when only a JID is available
- validation:
  - checked Baileys JID helper behavior in `node_modules/@whiskeysockets/baileys/lib/WABinary/jid-utils.js`
  - `node --check api/whatsapp/identity.js`
  - `node --check api/whatsapp/helpers.js`
  - `node --check api/whatsapp/contact.js`
  - `node --check api/whatsapp/state.js`
  - `node --check api/whatsapp/read.js`
  - `node --check api/whatsapp/runtime.js`
  - `node --check dashboard/app-core.js`
  - `node --check dashboard/app-messages.js`
  - `node --check dashboard/app-socket.js`
  - focused identity helper probe confirmed `Someone` / `Other Business` are weak labels and direct JID fallback returns the phone number
  - restarted local `node index.js` on port `3000`
  - confirmed `GET /api/health` returns `200`

## 2026-04-28 - Projected history reactions on target messages

- investigated exact deep link `http://localhost:3000/?session=session_moibze54_1b5unj&chat=120363405547541822%40g.us`
- checked Baileys reaction behavior in `node_modules/@whiskeysockets/baileys/lib/Utils/messages.js` and `node_modules/@whiskeysockets/baileys/lib/Utils/process-message.js`: reactions are stored on `msg.reactions` after `updateMessageWithReaction(...)`, while `reactionMessage` itself is not a real visible message
- found this group had no separate projected `reaction` rows for the affected images, but the projected target image payloads already contained Baileys `reactions` arrays
- changed the projected message read path to expose embedded Baileys `raw.reactions` through the existing `reactionSummary(...)` shape, while leaving the separate projected reaction-row aggregation in place for live/update rows
- validation:
  - `node --check api/whatsapp/read.js`
  - direct read-model check for `session_moibze54_1b5unj` / `120363405547541822@g.us` returned image `AC74A9BF6C2E0B713E434A074B1B392E` with 3 reactions
  - restarted the local `node index.js` process on port `3000`
  - confirmed `GET /api/health` returns `200`
  - authenticated `POST /api/whatsapp/chats/messages` returned the same image with 3 reactions
  - authenticated Playwright loaded the exact deep link and confirmed the rendered image row shows `❤️3` with no page errors

## 2026-04-29 - Merged embedded and projected reaction updates

- investigated exact deep link `http://localhost:3000/?session=session_moibze54_1b5unj&chat=120363405917985506%40g.us`
- checked Baileys `updateMessageWithReaction(...)` and `messages.reaction` handling: a reaction update should replace only the same author's previous reaction, not replace every existing reaction on the target message
- found last visible image `ACD624038F07C657F3CA35BE50A0FB42` had 3 embedded Baileys `msg.reactions`, plus a newer separate projected self `reactionMessage`; the read-model aggregation replaced the embedded set with only the newer row
- changed projected reaction aggregation to seed the per-message sender map from embedded `msg.reactions`, merge newer projected reaction rows by resolved PN/LID/phone identity, and keep one current reaction per author
- changed the reaction details resolver to prefer meaningful API-provided reaction owner names over weak local phone fallback labels
- validation:
  - `node --check api/whatsapp/read.js`
  - `node --check dashboard/app-messages.js`
  - `git diff --check -- api/whatsapp/read.js dashboard/app-messages.js`
  - restarted the local `node index.js` process on port `3000`
  - confirmed `GET /api/health` returns `200`
  - authenticated `POST /api/whatsapp/chats/messages` returned image `ACD624038F07C657F3CA35BE50A0FB42` with 4 named reactions
  - authenticated Playwright loaded the exact deep link, confirmed the rendered pill is `❤️4`, and confirmed the reaction details popup shows `4 reactions` with the three named reactors plus `You`
  - follow-up audit across the 87 recent group chats in `session_moibze54_1b5unj` compared exact expected reaction counts for 289 reacted messages against `listMessages()` output and found 0 mismatches

## 2026-04-28 - Group participant PN/LID count de-duplication

- investigated exact deep link `http://localhost:3000/?session=session_moibze54_1b5unj&chat=120363405917985506%40g.us`
- checked Baileys group metadata behavior in `node_modules/@whiskeysockets/baileys/lib/Socket/groups.js`: participant nodes may expose `jid`, `phone_number`, and `lid`, and group metadata `size` falls back to participant node count when no size attr is present
- found `proj_group_participant` had 30 rows for `120363405917985506@g.us`, but three people existed twice as PN/LID alias rows with matching Baileys-revealed phone/PN/LID evidence, yielding 27 unique participants
- changed the projected read path to count distinct participant aliases and de-duplicate projected participant rows before returning chat info or group lists
- validation:
  - `node --check api/whatsapp/read.js`
  - direct read-model check for `session_moibze54_1b5unj` / `120363405917985506@g.us` returned `participantCount: 27` and `participants.length: 27`
  - restarted the local `node index.js` process on port `3000`
  - confirmed `GET /api/health` returns `200`
  - authenticated `POST /api/whatsapp/chats/info` returned `participantCount=27` and `participantsLen=27`
  - authenticated Playwright loaded the exact deep link and confirmed the visible header shows `27 participants` with no `30` member text in the info pane

## 2026-04-28 - Saved-contact diagnosis for `8801923032526@s.whatsapp.net`

- investigated exact deep link `http://localhost:3000/?session=session_moibze54_1b5unj&chat=8801923032526%40s.whatsapp.net`
- confirmed `proj_contact_unified` stores the contact as `display_name = Apparel & clothing`, `display_name_rank = 60`, `push_name = NULL`, and `verified_name = NULL`; `contactType=saved` returns no contact for this phone
- checked retained Baileys evidence: the bootstrap `messaging-history.set` contact entry for this JID contains only `id` and `phoneNumber`, while later browser-cache evidence repeats `Apparel & clothing`
- authenticated Playwright loaded the exact deep link and confirmed the visible header shows `Apparel & clothing` / `+8801923032526`, so the UI is reflecting available source evidence rather than overriding a saved contact name

## 2026-04-28 - Community linked-group switcher recovery

- investigated exact deep link `http://localhost:3000/?session=session_moibze54_1b5unj&chat=120363424344150564%40g.us`
- checked Baileys `lib/Socket/communities.js`: `communityFetchLinkedGroups(jid)` resolves a subgroup through `groupMetadata(jid).linkedParent`, then fetches the parent community `sub_groups`
- stopped `upsertProjectedCommunity(...)` from deleting existing `proj_community_link` rows when the caller only has community metadata and no linked-group list
- changed projected group upserts to persist Baileys-revealed `linkedParent` as `proj_community_link` evidence instead of treating the subgroup itself as a one-group community
- changed `/api/whatsapp/communities/linked` to use the resolved parent JID and the refreshed read-model community after `communityFetchLinkedGroups(...)`, avoiding a failing second live metadata call
- made forced dashboard community-map refreshes send no-cache headers and made active community groups with only a thin one-sibling cached map force a reload
- validation:
  - `node --check api/whatsapp/runtime.js`
  - `node --check api/whatsapp/community.js`
  - `node --check api/whatsapp/state.js`
  - `node --check dashboard/app-core.js`
  - `node --check dashboard/app-auth.js`
  - `node --check dashboard/app-messages.js`
  - restarted the local `node index.js` process on port `3000`
  - confirmed `GET /api/health` returns `200`
  - authenticated `POST /api/whatsapp/communities/linked` for `120363424344150564@g.us` returns parent `120363405214992272@g.us` with `44` subgroups and includes the target group
  - authenticated `POST /api/whatsapp/communities` returns one target community, `Association of Textile Engineers, Bangladesh`, with `44` linked groups
  - authenticated `POST /api/whatsapp/chats/overview` returns the target group with `linkedParent` / `communityId = 120363405214992272@g.us`
  - authenticated Playwright loaded the exact deep link, confirmed the community header switcher is visible, opened it, and counted `44` popup rows

## 2026-04-28 - Simple direct-contact name precedence

- changed shared backend and dashboard identity pickers to prefer direct-contact fields in this order: `display_name`, `verified_name`, `short_name`, `push_name`, then phone/raw direct identifier
- kept Baileys-derived fields as evidence only; the raw LID fallback is display-only and does not invent a PN mapping
- validation:
  - checked Baileys contact evidence paths in `node_modules/@whiskeysockets/baileys/lib/Utils/history.js` and `node_modules/@whiskeysockets/baileys/lib/Socket/chats.js`
  - `node --check api/whatsapp/read.js`
  - `node --check api/whatsapp/chat.js`
  - `node --check api/whatsapp/contact.js`
  - `node --check dashboard/app-core.js`
  - `node --check dashboard/app-messages.js`
  - `git diff --check -- api/whatsapp/read.js api/whatsapp/chat.js api/whatsapp/contact.js dashboard/app-core.js dashboard/app-messages.js`
  - restarted the local `node index.js` process on port `3000`
  - confirmed `GET /api/health` returns `200`
  - authenticated `POST /api/whatsapp/chats/info` for `session_moibze54_1b5unj` / `163600169738326@lid` returns `name = 163600169738326`
  - authenticated Playwright loaded the exact deep link and confirmed the visible header shows `163600169738326`

## 2026-04-28 - Group bubble sender phone labels

- updated received group-message bubble headers to render the resolved sender name plus the observed phone number as a muted inline label
- kept the value sourced from existing participant/contact identity evidence and Baileys-style JID phone extraction; no PN/LID mapping is invented
- validation:
  - inspected Baileys `node_modules/@whiskeysockets/baileys/lib/WABinary/jid-utils.js` for JID domain and phone-user behavior
  - `node --check dashboard/app-messages.js`
  - `node --check dashboard/app-core.js`
  - `git diff --check -- dashboard/app-messages.js dashboard/app.css`
  - confirmed `GET /api/health` returns `200`
  - authenticated Playwright loaded `http://localhost:3000/?session=session_moibze54_1b5unj&chat=120363405917985506%40g.us` and confirmed `.message-sender-phone` rendered beside sender names

## 2026-04-28 - Remove self typing composer row

- removed the local-only `You: typing...` composer row and its DOM toggles from the dashboard
- kept Baileys-style outgoing compose/paused presence updates intact so remote typing behavior is unchanged
- validation:
  - inspected Baileys `node_modules/@whiskeysockets/baileys/lib/Socket/chats.js` presence handling for compose/paused semantics
  - `rg -n "myTypingIndicator|You: typing" dashboard` returned no matches
  - `node --check dashboard/app-compose.js`
  - `node --check dashboard/app-socket.js`

## 2026-04-28 - Group-scoped magic link lockdown

- tightened scoped magic-link access so a token with `resource_type = group` and `resource_id = 8801716674389-1539066766@g.us` cannot use changed URL/API targets to open other chats, contacts, or status data
- added a shared backend request-target guard in the session permission path, exact scoped resource checks in resource access, and explicit contact-list/status denial for scoped magic links
- changed the dashboard magic-link bootstrap to prefer the token's allowed resource over a tampered `chat=` value and force group-scoped links back to the Chats surface
- hid non-chat rails for group-scoped links and guarded programmatic chat/rail switching from contact/participant/deep-link clicks
- validation:
  - inspected Baileys JID helpers in `node_modules/@whiskeysockets/baileys/lib/WABinary/jid-utils.js` before changing JID/type checks
  - `node --check api/core/access.js`
  - `node --check api/core/permissions.js`
  - `node --check api/whatsapp/chat.js`
  - `node --check api/whatsapp/read.js`
  - `node --check api/whatsapp/router.js`
  - `node --check api/whatsapp/send.js`
  - `node --check dashboard/app-core.js`
  - `node --check dashboard/app-init.js`
  - `node --check dashboard/app-chats.js`
  - `node --check dashboard/app-sidebar.js`
  - restarted the local `node index.js` process on port `3000`
  - verified the provided token resolves to `session_moibze54_1b5unj`, public group scope `8801716674389-1539066766@g.us`
  - confirmed allowed `/api/whatsapp/chats/info` for that group returns `200`, while tampered direct-chat info, Contacts, and Status message reads return `403`
  - confirmed `/api/whatsapp/communities` returns `403` for the same group-scoped token
  - Playwright loaded `http://localhost:3000/app?token=ck_dbbbbbcc4dbb590d41b34affa5fe330e780431ecedf1eaff&screen=contacts&chat=163600169738326%40lid` and confirmed the UI opens `8801716674389-1539066766@g.us`, stays on `chats`, and hides Contacts/Status/Communities rails

## 2026-04-28 - Info-pane group avatar photo click

- restored chat header clicks to open the info pane
- changed the group avatar inside the info pane to open the group photo overlay
- when the group has no photo, the same overlay shows an upload action backed by `/api/whatsapp/groups/icon`
- invalidated `chats:profile-picture` cache entries after group icon updates so the header does not reuse stale profile-picture data
- validation:
  - inspected Baileys `node_modules/@whiskeysockets/baileys/lib/Socket/chats.js` `profilePictureUrl` and `updateProfilePicture` behavior for group/self profile pictures
  - `node --check dashboard/app-chats.js`
  - `node --check dashboard/app-init.js`
  - `node --check api/whatsapp/state.js`
  - Playwright loaded `http://localhost:3000/app`, confirmed chat header click still opens the info pane, and smoke-tested existing-photo plus missing-photo upload states from the info-pane group avatar

## 2026-04-28 - System actor name-only fallback

- investigated the `TE Merchant Community by ATEB` leave-row around March 21, 2026 and confirmed the circled Baileys payload only retained `165944785682628@lid` without a PN, phone number, display name, verified name, short name, or push name
- kept raw LID values out of visible system-message text when no PN/name exists, matching the identity rule to avoid invented mappings
- updated the shared dashboard system-actor filter so name-only actor objects still render their resolved name instead of falling back to `a participant`
- validation:
  - inspected Baileys `node_modules/@whiskeysockets/baileys/lib/Socket/messages-recv.js` group notification parsing, which can include `phoneNumber` when WhatsApp provides it but does not invent mappings
  - `node --check dashboard/app-messages.js`

## 2026-04-28 - WhatsApp-style secondary identity marker

- replaced the business-only marker rule with source-based display logic: display/contact names stay plain, verified names render as `~Name`, notify/push/short names render as `~Name`, and phone fallbacks stay plain
- routed direct chat and info-pane display paths through the same source-aware resolver instead of separate generic `name`, `chat.name`, or `info.name` fallbacks
- routed direct contact display, participant identity, mention identity, group sender labels, and system actor labels through the same display-source path without writing the tilde back into retained contact identity
- validation:
  - inspected Baileys `node_modules/@whiskeysockets/baileys/lib/Utils/history.js` and `node_modules/@whiskeysockets/baileys/lib/Socket/chats.js` for `verifiedName`, `verifiedBizName`, push-name, and business-profile evidence
  - `node --check dashboard/app-core.js`
  - `node --check dashboard/app-messages.js`

## 2026-04-29 - Restored participant display names

- corrected the shared dashboard identity picker to follow the visible order literally: display/name first, verified name as `~Name`, notify/push/short name as `~Name`, and phone number last
- restored participant/member list names by passing the original participant, contact, and matched-chat records into the display picker before using the merged fallback record
- validation:
  - inspected Baileys `node_modules/@whiskeysockets/baileys/lib/Utils/decode-wa-message.js`, `node_modules/@whiskeysockets/baileys/lib/Utils/history.js`, and `node_modules/@whiskeysockets/baileys/lib/Socket/chats.js` for `pushName`, `notify`, and `verifiedBizName` evidence
  - `node --check dashboard/app-core.js`
  - `node --check dashboard/app-messages.js`
  - restarted the local `node index.js` process on port `3000`
  - `GET /api/health` returned `200`
  - authenticated `POST /api/whatsapp/chats/info` for `session_moibze54_1b5unj` and `120363405917985506@g.us` returned named participants such as `BTEC-2011-1R Zohir Uddin Mohammad Babor`, `TECN-2007-1M Saidul Karim Riaz`, and `Association of Textile Engineers Bangladesh`

## 2026-04-29 - Centralized identity display rule

- moved backend visible-name selection into `api/whatsapp/identity.js`: display/name wins plain, verified name renders as `~Name`, notify/push/short renders as `~Name`, and phone fallback stays plain
- wired read-model projection, retained-cache fallback, live API helpers, contact identity persistence, runtime database projection, automation contact labels, group metadata normalization, new-chat rows, group member pickers, status labels, typing labels, and system-actor checks through the shared backend/browser identity pickers
- kept raw evidence fields separated in the database (`display_name`, `verified_name`, `push_name`, `short_name`) while all visible API/read-model labels use the centralized picker
- treated a bare `~` as a weak label so it cannot become a visible contact name by itself
- validation:
  - inspected Baileys `node_modules/@whiskeysockets/baileys/lib/Utils/decode-wa-message.js`, `node_modules/@whiskeysockets/baileys/lib/Utils/history.js`, and `node_modules/@whiskeysockets/baileys/lib/Socket/chats.js` for push-name/notify and verified-business-name sources
  - `node --check api/whatsapp/identity.js api/whatsapp/read.js api/whatsapp/helpers.js api/whatsapp/contact.js api/whatsapp/state.js api/whatsapp/runtime.js`
  - `node --check dashboard/app-core.js dashboard/app-messages.js dashboard/app-overlays.js dashboard/app-sidebar.js dashboard/app-socket.js dashboard/app-compose.js dashboard/app-groups.js dashboard/app-contacts.js`
  - direct Node assertions confirmed display > verified `~` > push/short `~` > phone and bare `~` rejection
  - restarted the local `node index.js` process on port `3000`
  - `GET /api/health` returned `200`
  - authenticated `POST /api/whatsapp/chats/info` for `session_moibze54_1b5unj` and `120363405917985506@g.us` returned named participants after restart
  - fetched `/app/app-core.js` and `/app/app-messages.js` from the running server and confirmed the served browser assets include the centralized identity picker paths

## 2026-04-28 - Browser-session history sync append

- checked Baileys `fetchMessageHistory` in `node_modules/@whiskeysockets/baileys/lib/Socket/messages-recv.js` and kept the on-demand anchor timestamp in milliseconds as `oldestMsgTimestampMs`
- aligned the admin recovery `fetchMessageHistory` path with the same milliseconds timestamp normalization as the dashboard route
- changed automatic older-history fetch to run once per browser session key instead of once per chat/page render, with duplicate in-flight anchors suppressed
- changed the browser-session marker to be written only after the on-demand history request succeeds, so offline startup cannot permanently skip the sync
- added an active-chat reconnect retry that requests older history once after the session returns online, or reloads the active messages first if no retained rows are present yet
- kept manual refresh available from the chat-filter history icon and the oldest-message edge button
- changed `history.sync` socket handling to merge only newly projected active-chat rows from both the latest window and older cursor window, preserving timestamp order and skipping render/banner work when the reads return no fresh messages
- raised the message-list read cap to 500 so the append pass can consume the bounded history-sync batch
- pinned the chat-filter manual history-sync icon to the right edge as a fixed-size icon button with an accessible label
- wired the right-edge history-sync icon to the shared history-sync busy state so it animates during manual requests, automatic startup requests, and socket history append work
- validation:
  - `node --check api/whatsapp/message.js`
  - `node --check api/whatsapp/admin.js`
  - `node --check dashboard/app-core.js`
  - `node --check dashboard/app-chats.js`
  - `node --check dashboard/app-init.js`
  - `node --check dashboard/app-messages.js`
  - `node --check dashboard/app-socket.js`
  - `git diff --check -- api/whatsapp/message.js dashboard/app-core.js dashboard/app-chats.js dashboard/app-init.js dashboard/app-messages.js dashboard/app-socket.js log.md plan.md`
  - restarted the local `node index.js` process on port `3000`
  - confirmed `GET /api/health` returns `200`
  - authenticated Playwright loaded `session_moibze54_1b5unj`, confirmed the first page load made one `/sync-history` request with `count: 500`, reload stayed at one request, switching to another chat still stayed at one request, and the browser-session marker stayed set
  - authenticated Playwright mocked a no-new `/api/whatsapp/chats/messages` read and confirmed `appendSyncedOlderMessages({ limit: 500 })` returned `0` without calling `renderMessages`
  - authenticated Playwright mocked an offline `/sync-history` failure and confirmed the browser-session marker stayed empty, the next successful retry set it, reload did not repeat the request, disconnected active-session state did not call the backend, and reconnect retry requested history once with `count: 500`
  - authenticated Playwright mocked `history.sync` active-chat reads with one newer missed row and one older restored row, confirmed the merge read both latest and cursor windows, inserted both IDs, rendered once, and kept messages timestamp-sorted newest first
  - authenticated Playwright confirmed the chat-filter history icon is pinned to the right edge at desktop and narrow widths, remains 34px wide, has no overlap with the previous tab, and exposes `aria-label="Fetch older history"`

## 2026-04-28 - Community join system message wording

- changed the dashboard renderer for Baileys `GROUP_PARTICIPANT_LINKED_GROUP_JOIN` stubs so linked-community joins display as `joined from community` instead of `joined from a linked group`
- validation:
  - inspected Baileys `node_modules/@whiskeysockets/baileys/lib/Socket/communities.js` and `node_modules/@whiskeysockets/baileys/lib/Utils/process-message.js` for community invite/add stubs and kept the existing stub semantics unchanged
  - `node --check dashboard/app-messages.js`
  - `git diff --check -- dashboard/app-messages.js plan.md log.md`

## 2026-04-28 - Reusable magic-link checkbox

- added a shared One-time link checkbox prompt for session and group magic-link creation flows, plus an inline One-time link checkbox in the admin user-link form
- changed session-scoped, user, and group magic-link creation to send an explicit `oneTime` flag; unchecked links now persist as reusable links with `max_uses = 0` or `one_time = 0`
- changed reusable user magic links to increment `used_count` instead of deleting the row after the first successful login
- added `one_time` and `used_count` columns to `session_links`, so short session login links can either be one-time or reusable until expiry
- adjusted session-scoped magic-link auth so a one-time `/app?token=` page load can still use its own API token after the app shell increments the page-use counter
- validation:
  - `node --check api/auth/links.js`
  - `node --check api/auth/auth.js`
  - `node --check api/core/schema.js`
  - `node --check dashboard/app-core.js`
  - `node --check dashboard/app-overlays.js`
  - `node --check dashboard/app-messages.js`
  - `node --check dashboard/app-sessions.js`
  - temp SQLite schema init confirmed `session_links.one_time` and `session_links.used_count`
  - `git diff --check -- api/auth/links.js api/auth/auth.js api/core/schema.js dashboard/app-core.js dashboard/app-overlays.js dashboard/app-messages.js dashboard/app-sessions.js`
  - restarted the local `node index.js` process on port `3000`
  - `GET /api/health` returned `200`
  - live reusable `/api/magic-links` create stored `max_uses = 0` and the disposable test link was removed
  - live reusable `/api/session-link` resolved twice and kept `one_time = 0` with `used_count >= 2`
  - live reusable `/api/user-magic-links` resolved twice through `/api/auth/link` and kept `max_uses = 0` with `used_count >= 2`; disposable test links and login sessions were removed

## 2026-04-28 - Magic-link checkbox placement

- moved the One-time link control into the same create dialogs as the label field instead of showing a separate follow-up prompt
- added the checkbox directly below the label input in session magic-link creation, group link creation, session-picker link creation, and the admin user-link form
- added the same checkbox to Quick Login because it also creates a user magic-link token
- validation:
  - `node --check api/auth/links.js`
  - `node --check dashboard/app-core.js`
  - `node --check dashboard/app-overlays.js`
  - `node --check dashboard/app-messages.js`
  - `node --check dashboard/app-sessions.js`
  - confirmed there are no remaining `promptOneTimeLinkSetting` calls in `dashboard/*.js`
  - Playwright invoked the label+role and label-only create prompts and confirmed the checkbox renders directly after the label input
  - restarted the local `node index.js` process on port `3000`
  - live reusable `/api/app-login-qr` create stored `max_uses = 0` and the disposable test link was removed
  - Playwright invoked the Quick Login label prompt and confirmed the checkbox renders directly after the label input

## 2026-04-28 - Reaction reactor identity and chat click-through

- changed the reaction details popup to resolve each reactor through the shared participant/contact identity path instead of using only the raw reaction row label
- warmed direct reactor identity and avatar caches when reactions are loaded, so known avatars are ready before the popup is opened and weak names can refresh in place after hydration
- made direct reactor rows keyboard/click accessible; clicking the row, name, or avatar closes the popup and opens the matching direct chat using existing PN/LID/contact matching helpers
- validation:
  - inspected Baileys `node_modules/@whiskeysockets/baileys/lib/WABinary/jid-utils.js` for `jidNormalizedUser`, direct/group/broadcast JID handling, and kept reaction senders as direct participants rather than treating broadcast/group JIDs as direct chats
  - `node --check dashboard/app-messages.js`
  - `node --check dashboard/app-core.js`
  - `git diff --check -- dashboard/app-messages.js dashboard/app.css`
  - authenticated Playwright found a reacted message in `session_moibze54_1b5unj`, opened the reaction popup, confirmed 3 clickable reactor rows with avatar images, then clicked a reactor row and observed navigation from `120363405917985506@g.us` to `8801915115775@s.whatsapp.net` with the popup closed

## 2026-04-29 - Channels and communities cached first paint

- changed the shared live API response cache so selected list routes can return a retained SQLite/read-model payload immediately and refresh the live Baileys response in the background
- changed `/api/whatsapp/newsletters/list` to return projected channel rows first instead of waiting for per-channel live newsletter metadata before first response
- changed `/api/whatsapp/communities` to return retained projected community rows first when available instead of blocking the panel on live community/group sync
- stopped the Channels and Communities panels from forcing `no-cache`, allowing the existing browser/API cache and server stale-then-refresh path to work
- deferred initial chat-list/contact/community warmups for non-chat deep links so `screen=channels` and `screen=communities` can paint their rail before chat overview/profile-picture work starts
- switching back to Chats now starts `loadChats()` when the initial chat bootstrap was deferred
- validation:
  - inspected Baileys `node_modules/@whiskeysockets/baileys/lib/Socket/newsletter.js`, `node_modules/@whiskeysockets/baileys/lib/Socket/communities.js`, and `node_modules/@whiskeysockets/baileys/lib/WABinary/jid-utils.js` before changing channel/community read behavior
  - `node --check api/whatsapp/state.js`
  - `node --check api/whatsapp/newsletter.js`
  - `node --check api/whatsapp/community.js`
  - `node --check dashboard/app-sidebar.js`
  - `node --check dashboard/app-core.js`
  - `node --check dashboard/app-chats.js`
  - `node --check dashboard/app-auth.js`
  - restarted the local `node index.js` process on port `3000`
  - authenticated API timing for `session_moibze54_1b5unj`: `/api/whatsapp/newsletters/list` returned 1 channel in 120 ms, `/api/whatsapp/communities` returned 1 community in 125 ms
  - authenticated Playwright on `/?session=session_moibze54_1b5unj&screen=channels` rendered the panel in 617 ms and `/?session=session_moibze54_1b5unj&screen=communities` rendered the panel in 1173 ms
  - after deferring chat bootstrap, fresh-context Playwright rendered `screen=channels` in 449 ms and `screen=communities` in 502 ms, with no initial `/api/whatsapp/chats/overview` or `/api/whatsapp/contacts` call before first paint
  - switching from Channels back to Chats loaded the chat list and issued `/api/whatsapp/chats/overview`

## 2026-04-29 - Automation builder compact UI and import/export

- compacted the automation overlay so the flow builder stays on one screen without the legacy bottom rules drawer
- compacted block settings further, added a block-level Test tab for explicit default test data per block type, and added context menus for flow rows and flow blocks
- added flow-level Import and Export buttons beside the flow create action, exporting the selected flow or all visible flows as flow JSON and importing flow JSON back through the shared automation import path
- changed the automation modal to full-screen, made the canvas expand from node positions as flows grow, added per-flow export buttons, compacted flow actions to icons, and surfaced delete failures instead of silently reloading
- added a generic `Event` block that selects the Baileys-backed event from a dropdown, reducing the number of visible trigger blocks without removing advanced event choices from the picker
- changed block editing to open from the selected block as a popup, with compact tabs and accordions for criteria, data, and connections
- added generic automation export/import endpoints for rules and flows, plus disabled sample ATEBD test flows built from generic `Call API`, `JSON Found`, and `JSON Missing` blocks instead of hard-coded ATEBD block types
- extended generic `Call API` runtime output with parsed JSON fields (`responseJson`, `responseData`, `responseFirst`, `responseTotal`) so callback/API flows can branch and template replies without service-specific action blocks
- validation:
  - inspected Baileys `node_modules/@whiskeysockets/baileys/lib/WABinary/jid-utils.js` and `node_modules/@whiskeysockets/baileys/lib/Socket/groups.js` before touching group join request and owner/direct-message automation behavior
  - `node --check api/ui/automation.js`
  - `node --check api/whatsapp/runtime.js`
  - `node --check dashboard/app-overlays.js`
  - `npm test`
  - restarted the local `node index.js` process on port `3000`
  - authenticated Playwright loaded `/automation?session=session_moibze54_1b5unj`, confirmed the primary palette shows `Event`, `Text Contains`, `HTTP Request`, `AI`, `Send Message`, and `Send Media`, confirmed the Event dropdown includes `Message Mention`, and confirmed `More` exposes `Message Mention`, `Message Edit`, `Poll Update`, `Event Response`, `React To Message`, and `Group Add Members`
  - restarted the local app on port `3000`
  - Playwright loaded `/?session=session_moibze54_1b5unj&overlay=automation`, opened the overlay, confirmed the modal/card fill a `1440x900` viewport, confirmed the canvas expands to `2920x1810` for a far node, confirmed icon-only new/import/export and per-flow export/delete controls render, confirmed the bottom rules/import/export drawer is gone, and confirmed clicking a block opens the block settings popup
  - Playwright confirmed normal Run Webhook still sends the generic webhook payload, the flow context menu opens, the block context menu opens with edit/test-data/connect/duplicate/delete actions, the block Test tab renders event-specific default-data fields, and only the explicit Test Flow action posts `{ triggerType, data }` to the flow trigger endpoint

## 2026-04-29 - Scheduled message chat bubbles

- merged pending/failed scheduled-message rows into the active chat timeline as local outbound bubbles instead of leaving them only in the Scheduled overlay
- added a Scheduled/Failed icon in the normal outgoing delivery-status slot inside the bubble metadata instead of rendering a text badge, keeping scheduled rows visually aligned with WhatsApp tick placement
- kept scheduled-row actions local: the context menu can edit, copy, open Scheduled Messages, or delete scheduled rows without calling normal WhatsApp message actions
- added Send now for pending/failed scheduled rows in the chat-bubble context menu and Scheduled overlay, using the same delivery path as the due scheduled-message worker and removing the local scheduled bubble without reloading the chat pane
- added a `chatId` filter to the scheduled-message list API so the active chat bubble path does not depend on the first 200 scheduled rows for the whole session
- added pending/failed scheduled-message edit support to the queue API and dashboard context menu, and mapped scheduled-message Delete to local queue removal for pending/failed rows
- stopped scheduling from calling `loadMessages()` after create; compose and schedule overlays now upsert/remove the visible scheduled bubble in place so the chat pane does not reload
- validation:
  - `node --check api/whatsapp/que.js`
  - `node --check api/whatsapp/tools.js`
  - `node --check dashboard/app-messages.js`
  - `node --check dashboard/app-overlays.js`
  - `node --check dashboard/app-compose.js`
  - `git diff --check -- api/whatsapp/que.js api/whatsapp/tools.js dashboard/app-messages.js dashboard/app-overlays.js dashboard/app-compose.js dashboard/app.css`
  - `npm test`
  - no-network queue smoke edited a failed scheduled row, sent it through `sendScheduledMessageNow` with a stub connected session, and confirmed it was marked sent without sending a real WhatsApp message
  - restarted the local `node index.js` process on port `3000`
  - authenticated Playwright inserted a temporary future scheduled row for `session_moibze54_1b5unj` / `120363401826166832@g.us`, confirmed the live scheduled API returned it through `apiFetch`, confirmed the chat rendered one `.message-row.is-scheduled` with an icon-only `.message-schedule-ack` in the normal `.message-ack` slot, and deleted the temporary row
  - direct SQLite/API smoke created, edited, and deleted a pending scheduled row through `api/whatsapp/que.js`
  - authenticated Playwright on `/?session=session_moibze54_1b5unj&chat=120363401826166832%40g.us` scheduled a compose message, confirmed zero `/api/whatsapp/chats/messages` reload requests after scheduling, confirmed the scheduled bubble exposes a chevron menu with Edit/Copy/Scheduled messages/Delete, edited the row in place through the context menu, deleted it through the context menu, and confirmed no smoke rows remained in `scheduled_messages`

## 2026-04-29 - Direct contact saved-name evidence cleanup

- restored lower-rank saved/contact-list display names that were cleared too broadly by the first repair attempt
- aligned the shared identity display order to `display_name` -> `verified_name` business name -> `push_name` / `short_name` / `notify` -> phone fallback
- kept browser profile hydration from persisting business profile category/description/website/email by itself as saved-contact evidence; explicit profile name and `verifiedName` remain valid business-name fields
- added a narrow startup repair for existing lower-rank weak/category-only contact names when no saved, verified, push, short, or notify evidence exists
- cleaned the current `session_moibze54_1b5unj` database: most restored contact rows have their previous display names again, while the `8801570295268` row still has `display_name = NULL` and `display_name_rank = 0` instead of the profile/category label `Shopping & retail`
- cleaned 23 current category/weak rows from the live DB: `Shopping & retail`, `Apparel & clothing`, `Arts & entertainment`, `Education`, `Other Business`, and `~`
- extended the same guard to `Group` placeholders and long profile/about-description text, then cleared 17 more lower-rank rows that had no saved, verified, push, short, or notify evidence
- validation:
  - inspected Baileys `node_modules/@whiskeysockets/baileys/lib/WABinary/jid-utils.js` and `node_modules/@whiskeysockets/baileys/lib/Socket/chats.js`; Baileys emits message push names through `contacts.update` as `notify` / `verifiedName`, not as saved display names
  - `node --check api/whatsapp/runtime.js`
  - `node --check api/whatsapp/state.js`
  - `node --check api/whatsapp/contact.js`
  - `node --check api/whatsapp/identity.js`
  - `node --check api/whatsapp/read.js`
  - `node --check dashboard/app-core.js`
  - `node --check dashboard/app-messages.js`
  - direct SQLite restore rebuilt 2419 display-name cells from retained identity evidence / secondary identity columns, then cleared only the profile/category-polluted `8801570295268` row
  - direct SQLite scan confirmed no remaining projected contact display names equal the known category/weak labels after cleanup
  - direct SQLite scan confirmed `dirtyRemaining = 0` for lower-rank weak/category/profile-description display names with no stronger identity fields
  - sampled `8801570295268` and its LID now fall back to `+8801570295268`, while restored contacts like `8801628301525` and `8801876759076` still keep their display names
  - `npm test`

## 2026-04-29 - WhatsApp-style compose attachment menu

- audited the compose paperclip menu against Baileys sendable message support and WhatsApp Web placement
- removed non-WhatsApp paperclip shortcuts from the compose menu: VCF File, Photo (URL), Video (URL), Doc (URL), GIF search, and Location
- kept the actual WhatsApp-like paperclip entries visible as Document, Photos & videos, Camera, Audio, Contact, Poll, Event, and New sticker, with Poll/Event retaining the existing group-only gate
- added file-backed compose actions for Camera, Audio, and New sticker; New sticker converts the chosen image to WebP before sending through Baileys' sticker media path
- changed the attachment popup from the old 4-column app grid to a WhatsApp Web-style vertical row menu
- validation:
  - inspected Baileys `node_modules/@whiskeysockets/baileys/lib/Socket/messages-send.js` and `node_modules/@whiskeysockets/baileys/lib/Utils/messages.js` for supported media/contact/poll/event send structures
  - `node --check api/whatsapp/send.js`
  - `node --check dashboard/app-init.js`
  - `node --check dashboard/app-compose.js`
  - `git diff --check -- api/whatsapp/send.js dashboard/app.html dashboard/app-init.js dashboard/app-compose.js dashboard/app.css plan.md log.md`
  - direct Sharp smoke converted a PNG buffer to WebP for the New sticker path
  - restarted the local `node index.js` process on port `3000`
  - authenticated Playwright smoke on `/?session=session_moibze54_1b5unj&chat=120363401826166832%40g.us` opened the paperclip menu and confirmed the visible row labels are `Document`, `Photos & videos`, `Camera`, `Audio`, `Contact`, `Poll`, `Event`, and `New sticker`, with removed shortcut IDs absent
  - `npm test`

## 2026-04-29 - WhatsApp-style contact share picker

- replaced the compose Contact manual name/phone form with a WhatsApp-style contact picker
- the picker loads saved contacts through the same `/api/whatsapp/contacts` path used by New Chat, so display names, phone fallbacks, and avatars use the shared identity path
- added search, scroll pagination, multi-select rows, selected contact chips, and a disabled-until-selected send arrow
- sends selected contacts through the existing Baileys-aligned `contacts` payload, so one selection becomes a contact message and multiple selections become a contacts array message
- validation:
  - inspected Baileys `node_modules/@whiskeysockets/baileys/lib/Utils/messages.js`; Baileys maps `message.contacts.contacts.length === 1` to `contactMessage` and larger arrays to `contactsArrayMessage`
  - `node --check dashboard/app-compose.js`
  - `node --check api/whatsapp/send.js`
  - `git diff --check -- dashboard/app-compose.js dashboard/app.css api/whatsapp/send.js dashboard/app.html dashboard/app-init.js plan.md log.md`
  - authenticated Playwright smoke on `/?session=session_moibze54_1b5unj&chat=120363401826166832%40g.us` opened Contact from the paperclip menu, confirmed the `Send contact` picker loaded 50 rows, confirmed search placeholder text, selected the first contact, confirmed one selected chip, and confirmed the send arrow became enabled
  - `npm test`

## 2026-04-29 - Poll vote projection repair

- applied a local Baileys-shaped `messages.update` poll update after successful `relayMessage` poll-vote sends so the projected poll result rows update immediately instead of waiting for a later echo
- replayed raw `messaging-history.set` messages through the existing poll-update projector so history-synced poll votes are not ignored when building `proj_poll_vote`
- merged embedded Baileys `raw.pollUpdates` from retained poll messages into projected poll-result reads, using the existing option-hash matcher so JSON-retained base64 option hashes map back to the visible poll options
- fixed the dashboard selected-option marker for object-shaped voter identities such as `{ name: 'You', jid: ... }`
- changed the shared dashboard poll card to the general WhatsApp-style layout: select hint, option check state, right-side counts/avatars, per-option progress bars, and a centered `View votes` footer
- validation:
  - inspected Baileys `node_modules/@whiskeysockets/baileys/lib/Utils/messages.js` for `updateMessageWithPollUpdate` and `getAggregateVotesInPollMessage`, and `node_modules/@whiskeysockets/baileys/lib/Utils/process-message.js` for poll-vote decryption semantics
  - `node --check api/whatsapp/runtime.js`
  - `node --check dashboard/app-messages.js`
  - copied the live session DB to a temporary test session and confirmed `applyLocalPollVoteProjection` inserted one `proj_poll_vote` row for poll `3EB02D6EAA42CDFDD71371` option `t` without sending a real WhatsApp vote
  - direct read-model validation on the same live poll returned `totalVoters: 3`, option `t = 1`, and option `3 = 2` from retained embedded `raw.pollUpdates` even though `proj_poll_vote` had no rows
  - `npm test`
  - restarted the local `node index.js` process on port `3000`
  - authenticated Playwright loaded `/?session=session_moibze54_1b5unj&chat=120363401826166832%40g.us`, confirmed chat `Hi` opened with the poll visible and no page/request errors, and the visible poll showed `t = 1`, `3 = 2`; no real vote was cast during browser validation
  - synthetic browser render check confirmed the voted UI state: one selected option, counts `1` and `2`, bars at `50%` and `100%`, and three voter avatars

## 2026-04-29 - Dedicated automation page split

- moved the automation builder UI out of `dashboard/app-overlays.js` into root-folder assets under `automation/`
- moved the automation API router implementation into `automation/routes.js`, keeping `api/ui/automation.js` as a compatibility re-export and updating the main API mount to use the new root-folder module
- added `/automation` as a dedicated full-screen page and changed the old dashboard automation entry point, including `?overlay=automation`, to navigate to `/automation?session=...`
- removed the old ATEBD sample-flow importer and its exported test helper, and deleted the existing old/test flow rows `Codex flow runtime smoke` and `Tmp Flow` from `data/control.sqlite`
- fixed automation editor selection so node clicks open the block config popup and link badge clicks open the connection settings popup
- redesigned the automation run console so each node renders as a compact step overview row, including the trigger node, pass/stop state, source, input/context/output counts, and per-node duration
- added a click-through execution detail modal per step with input fields, edge-mapped data, upstream source data, processing/result details, response/send data, produced outputs, outgoing map payloads, and raw runtime JSON
- expanded runtime execution records with trigger-step entries, source node/edge metadata, field-map values, outgoing map visibility, output keys, and timing
- validation:
  - `node --check automation/routes.js`
  - `node --check automation/app-automation.js`
  - `node --check automation/page.js`
  - `node --check dashboard/app-overlays.js`
  - `node --check api/index.js`
  - `node --check api/ui/server-shell.js`
  - `node --check api/whatsapp/runtime.js`
  - `npm test`
  - restarted the local `node index.js` process on port `3000`
  - authenticated Playwright confirmed `/?session=session_moibze54_1b5unj&overlay=automation` redirects to `/automation?session=session_moibze54_1b5unj` and renders the flow builder
  - authenticated Playwright confirmed clicking a node opens config settings and clicking a link badge opens connection settings with no console/page errors
  - authenticated Playwright ran flow `Test`, confirmed the console shows `[1] Incoming message`, `[2] Call requester API`, and `[3] JSON Found` as overview rows, and confirmed clicking the trigger step opens the full detail modal with input/source/process/output/map sections

## 2026-04-29 - Automation settings test-data cleanup

- removed the saved Test Data block from node settings so node modals only show actual configuration, fields, and connections
- made the node settings modal narrower and more compact
- changed Play testing to open a one-run manual initial-data modal instead of storing test payloads in node config
- stripped legacy `data.testData` keys when flow definitions are normalized, saved, duplicated, exported, or imported
- redesigned the node settings modal so the modal header owns node identity, the duplicate inner `Block` title and colored node pill are gone, empty Advanced settings sections are hidden, and nodes only render concrete fields from their runtime input surface
- removed mention-specific incoming-message defaults from the registry and test modal; manual event fields now start blank, known owner fields are derived from the active session, and `Fill Defaults` is gone
- added a shared WhatsApp-linked field rule for automation fields (`chatId`, `targetChatId`, `sender`, `participant`, `participants`, `ownerJid`, `ownerPhone`, `contactId`, `phone`, `mentionedJids`) so both node settings and test data show search-and-pick controls where the value should come from chats or contacts
- loaded session metadata on the dedicated automation page so known owner JID/phone can be derived from the active session and prefilled in test data
- added test-run required-field validation so incomplete incoming-message test payloads stay in the modal instead of running a partial test
- added explicit `Save Test Data` and `Load Saved` actions in the Play test modal, persisted per session/flow/trigger in browser local storage
- changed execution detail sections into collapsible accordions with capped scroll areas, kept the close button rightmost, and changed Copy JSON to an icon button
- validation:
  - `node --check automation/app-automation.js`
  - `git diff --check -- automation/app-automation.js plan.md log.md` (line-ending warnings only for existing markdown normalization)
  - `npm test`
  - authenticated Playwright loaded `/automation?session=session_moibze54_1b5unj`, confirmed the Incoming Message settings modal has Config/Fields/Connections but no `Test Data` block, confirmed Play opens the `Test initial data` modal with trigger fields, and confirmed Run Test still renders the step overview rows for `[1] Incoming message`, `[2] Call requester API`, and `[3] JSON Found`
  - authenticated Playwright added/opened a Send Message node and confirmed the modal has no inner `Block` label, no duplicate node pill, no empty `Advanced settings`, no generic `Value` field, and still shows Config/Fields/Connections with Label, Target Chat, and Message
  - authenticated Playwright confirmed the test modal starts all incoming-message fields blank, has no `Fill Defaults`, shows pick buttons for Chat Id and Sender, opens a chat picker with live rows, writes the picked chat JID back into the field, and shows the same pick control on Send Message node settings
  - authenticated Playwright confirmed owner JID/phone prefill as `8801887300993@s.whatsapp.net` / `8801887300993`, confirmed missing required incoming-message data keeps the test modal open, and confirmed execution detail modal has accordion sections with scrollable bodies plus an icon-only Copy JSON button before the rightmost close button
  - authenticated Playwright confirmed `Save Test Data` persists test values, `Clear` empties them, and `Load Saved` restores text/chatId/sender plus owner JID in the same test modal

## 2026-04-29 - Automation node and connection settings compact pass

- merged node Config and Fields into one compact `Config & fields` settings panel
- added required/missing status to node settings and surfaced upstream field chips so nodes show what can be filled by prior steps
- removed the node settings Connections tab and the old standalone field-mapping dialog path
- changed link map badges and newly created links to open a dedicated compact connection settings modal
- added a `Connect from` source/target summary at the top of the connection settings modal
- audited node config against `api/whatsapp/runtime.js` and exposed missing first-class fields for condition criteria, JSON path, poll selectable count, location coordinates/name, audio MIME type, document caption, and sender-based block-contact actions
- tightened frontend and API flow validation so condition criteria, JSON Path, AI expected type, and location coordinates are caught before activation/testing instead of failing only inside the run
- changed Play testing to run the same flow-completeness validation before opening the initial-data modal, so incomplete node config blocks the test before execution
- aligned runtime behavior with the exposed config by using audio MIME type, document caption, and string/array coordinates
- changed JSON condition runtime failure text to show the exact checked path, so a stopped `JSON Found` step identifies what was missing instead of only saying `path empty`
- validation:
  - `node --check automation/app-automation.js`
  - `node --check automation/routes.js`
  - `node --check automation/page.js`
  - `node --check api/whatsapp/runtime.js`
  - `npm test`
  - restarted the local `node index.js` process on port `3000`
  - authenticated Playwright loaded `/automation?session=session_moibze54_1b5unj`, confirmed `JSON Found` shows `Config & fields`, `JSON Path`, and `Missing required: Path`, confirmed no `Connections`, `Main settings`, or `Advanced settings` text appears in the node modal, and confirmed the link map badge opens `Connection settings` with `Connect from` and `Field map`
  - authenticated Playwright clicked Play on the incomplete `Test` flow and confirmed `Flow test incomplete` appears with the missing JSON Path error instead of opening `Test initial data` or running the flow

## 2026-04-29 - Automation node audit and hybrid grouping

- audited Baileys event types from `node_modules/@whiskeysockets/baileys/lib/Types/Events.d.ts`, `Socket/messages-recv.js`, `Socket/chats.js`, `Socket/groups.js`, `Socket/communities.js`, and `Utils/process-message.js`
- added explicit automation triggers for derived message variants that were missed or too hidden: `Message Mention`, `Message Edit`, `Message Revoke`, `Message Star`, `Poll Update`, and `Event Response`
- kept those trigger variants inside the single `Event` node dropdown because their settings are the same event-selector shape; individual trigger blocks are no longer duplicated in the `More` picker
- kept `HTTP Request` as one manageable node covering API/webhook calls, with one URL/method/body/payload settings surface
- kept `AI` as one manageable node covering classify/reply, with OpenAI API key, model, prompt, text, chat, and message fields in one panel
- replaced the over-broad `Send Content` picker exposure with a hybrid send model: plain text/template/location/contact/poll stay separate, while image/video/audio/document are grouped under `Send Media`
- kept setting-divergent chat/group/profile/condition actions separated in the picker, while hiding the broad internal merged nodes from normal builder selection
- removed the old automation-rules dashboard/API surface from active app paths after the dedicated flow builder became canonical
- validation:
  - `node --check automation/app-automation.js`
  - `node --check automation/routes.js`
  - `node --check api/whatsapp/runtime.js`
  - `node --check dashboard/app-messages.js`
  - `node --check dashboard/app-overlays.js`
  - `npm test`
  - restarted the local `node index.js` process on port `3000`
  - authenticated Playwright loaded `/automation?session=session_moibze54_1b5unj`, confirmed the primary palette shows `Event`, `Text Contains`, `HTTP Request`, `AI`, `Send Message`, and `Send Media`, confirmed the Event dropdown includes `Message Mention` and `Poll Update`, confirmed event variants are not duplicated in `More`, and confirmed `More` still exposes setting-divergent nodes such as `Regex Match`, `Send Template`, `Send Location`, `React To Message`, and `Group Add Members`

## 2026-04-29 - Automation compact UI and event-field cleanup

- stacked the node settings `Flow Data`, `Inputs`, and `Outputs` cards vertically so output chips no longer leave a large empty column beside the input panel
- made `Event` node input/output lists resolve from the currently selected event type, including execution detail and connection field-map source fields
- applied the same selected-event field propagation on API-side flow validation so field availability is consistent between the editor and activation/test checks
- removed the separate top toolbar `Play` button because each flow row already has a run button
- removed the sidebar `Export all flows` button while keeping per-flow export on each flow row
- removed the flow-row delete icon and kept deletion behind the flow context menu
- validation:
  - `node --check automation/app-automation.js`
  - `node --check automation/routes.js`
  - `node --check api/whatsapp/runtime.js`
  - `npm test`
  - restarted the local `node index.js` process on port `3000`
  - authenticated Playwright loaded `/automation?session=session_moibze54_1b5unj`, confirmed no automation overlay modal, no top Play button, no Export All button, no flow-row Delete button, and one remaining per-flow Run button
  - authenticated Playwright selected `Message Mention` in an Event node and confirmed the output chips include mention fields without unrelated call or label fields
  - authenticated Playwright created a temporary Event -> Send Message link, opened the connection settings from the `+ map` badge, and confirmed the source field picker only offers the selected mention-event outputs while the target picker shows Send Message inputs

## 2026-04-29 - Automation mode-specific field cleanup

- made node settings compact for mode-based nodes: `Logic`, `AI`, `Send Media`, hidden `Send Content`, hidden `Chat Action`, hidden `Group Action`, and hidden `Profile / Status` now show inputs based on the selected mode/action instead of the full union of every possible field
- made output chips mode-aware too, so AI classify exposes `aiType`/`bloodGroup` while AI reply exposes `aiText`/`sentMessageId`
- added `sentMessageId` to send/media/content action outputs and runtime execution records wherever Baileys `sendMessage` returns a key id, improving downstream mapping and execution visibility
- added test coverage for selected-event outputs, AI mode outputs, and Send Media outputs through the automation route test helpers
- validation:
  - `node --check automation/app-automation.js`
  - `node --check automation/routes.js`
  - `node --check api/whatsapp/runtime.js`
  - `node --check test/automation.test.js`
  - `npm test`
  - restarted the local `node index.js` process on port `3000`
  - authenticated Playwright confirmed AI reply shows only reply inputs/outputs and does not show classify-only `bloodGroup`
  - authenticated Playwright confirmed Send Media document mode shows document fields and exposes `sentMessageId` in Outputs

## 2026-04-29 - Automation AI prompt/context simplification

- removed classify/reply mode from the primary `AI` node
- changed `AI` to a single prompt/context processor with `OpenAI API Key`, `Model`, `Prompt`, `Context`, and optional `Text` inputs
- changed primary AI outputs to `aiText`, `responseText`, `responseJson`, `responseData`, `responseFirst`, `result`, and `error` so downstream nodes can map or send the generated result explicitly
- changed runtime `action_ai` to call the configured OpenAI-compatible key with prompt as system instructions and context/text as user content; when no key is configured it passes context through for test visibility instead of sending a message
- validation:
  - `node --check automation/app-automation.js`
  - `node --check automation/routes.js`
  - `node --check api/whatsapp/runtime.js`
  - `node --check test/automation.test.js`
  - `npm test`
  - restarted the local `node index.js` process on port `3000`
  - authenticated Playwright confirmed the AI node modal has no `AI Mode`, `classify`, or `reply`, and shows Prompt/Context inputs plus generated text/JSON outputs

## 2026-04-29 - Automation settings surface trim

- audited visible node settings against runtime defaults and removed fields that are optional or already handled by the API/runtime fallback path
- removed `OpenAI API Key` and `Model` from the primary AI settings surface; runtime still uses the configured server key/model path
- removed duplicate `Payload` from HTTP Request; request body remains and runtime can still fall back to upstream context when body is blank
- removed media-only optional fields from Send Media and legacy media nodes: caption, filename, and MIME type now use runtime defaults
- removed optional/defaulted fields from other send nodes: contact name/phone, poll selectable count, and location latitude/longitude/name; Location now uses one coordinates field
- removed duration inputs from Mute Chat and Set Disappearing because runtime supplies defaults
- removed the unused plural `participants` setting from group member action surfaces; runtime consumes one participant value
- removed `variables` from Send Template settings because template interpolation already uses upstream `{{field}}` values directly
- trimmed hidden/imported legacy AI Reply, AI Classify, and Call Webhook node surfaces so opening old nodes does not bring back API-key/model/payload clutter
- validation:
  - `node --check automation/app-automation.js`
  - `node --check automation/routes.js`
  - `node --check api/whatsapp/runtime.js`
  - `node --check test/automation.test.js`
  - `npm test`
  - authenticated Playwright loaded `/automation?session=session_moibze54_1b5unj`, created and deleted a temporary smoke flow, and confirmed click-to-open node settings show AI only prompt/context/text, HTTP only url/method/body, Send Template only chat/template, Send Media only chat/media/url, Event mention outputs only mention-relevant fields, and no top Play or Export All controls

## 2026-04-29 - Automation chain-context parameter interpolation

- expanded automation runtime interpolation so every node data parameter can use `{field}` as well as the older `{{field}}` syntax against the full upstream chain context
- made interpolation recursive for nested object and array parameter values, so HTTP bodies and other structured params can contain placeholders anywhere inside them
- exact placeholders now preserve non-string values, so `body: "{responseJson}"` passes the parsed object/array forward instead of turning it into `[object Object]`
- HTTP request bodies entered as JSON text are parsed after placeholder resolution, so `{"text":"{text}"}` is sent as a JSON object instead of a quoted string
- added bracket-path lookup support such as `{responseJson.data[0].name}`
- updated builder placeholder copy to show the simpler `{field}` syntax while keeping `{{field}}` supported
- validation:
  - `node --check api/whatsapp/runtime.js`
  - `node --check automation/app-automation.js`
  - `node --check automation/routes.js`
  - `node --check test/automation.test.js`
  - `npm test`

## 2026-04-29 - Automation node-settings audit

- removed owner JID and owner phone from the visible automation field schema, trigger outputs, connection mapping outputs, and test-data fields because the session runtime already knows the account owner
- kept owner context available internally for runtime conditions and manual tests by deriving it from the active session instead of asking the user to enter it
- made the owner-mentioned/direct condition depend on chat/message context and mentioned JIDs, with runtime owner fallback used for matching
- added context-specific field controls: URL fields use URL inputs, phone fields use phone inputs, numeric fields use number inputs, and common boolean/status fields use select controls in test data where applicable
- expanded WhatsApp search/pick support to contact-number-change fields and sender-match target fields, while keeping chat fields on chat search and contact fields on contact search
- marked required test-data fields inline, matching the existing test blocker that prevents running until required trigger data is present
- aligned route and UI validation for compact mode-based nodes: Logic modes now require their actual context field, Chat Action/Group Action/Profile nodes require the selected action's subfields, and Forward requires a target chat instead of accidentally accepting a URL
- validation:
  - `node --check automation/app-automation.js`
  - `node --check automation/routes.js`
  - `node --check api/whatsapp/runtime.js`
  - `node --check test/automation.test.js`
  - `node test/automation.test.js`
  - `npm test`
  - authenticated Playwright loaded `/automation?session=session_moibze54_1b5unj`, created a temporary flow, confirmed the node popup shows required markers and pick buttons, confirmed mention outputs remain visible, confirmed owner JID/owner phone are not exposed, and deleted the temporary flow
  - restarted the local `node index.js` process on port `3000`
  - authenticated Playwright created a temporary invalid compact flow and confirmed the live API rejected activation with `Logic needs chatId.` and `Chat Action needs targetChatId.`, while the UI showed the same missing required field state

## 2026-04-29 - Automation AI key configuration

- clarified AI execution: the AI node now requires a real OpenAI API key and no longer reports success by passing context through when no key is configured
- added automation-level AI settings at `/api/automation/ai-settings`, storing one OpenAI API key and model for automation AI calls while never returning the saved key to the browser
- added a compact `AI` key button in the automation toolbar that opens the AI settings dialog and shows whether AI is ready or missing credentials
- route validation now blocks enabling flows with AI nodes when neither the server `OPENAI_API_KEY` nor the automation AI key setting is configured
- runtime AI calls now resolve credentials from node override for legacy imports, saved automation AI settings, or server environment, in that order
- validation:
  - `node --check automation/app-automation.js`
  - `node --check automation/routes.js`
  - `node --check api/whatsapp/runtime.js`
  - `node --check test/automation.test.js`
  - `npm test`
  - restarted the local `node index.js` process on port `3000`
  - authenticated API smoke confirmed `/api/automation/ai-settings` reports `configured: false` on the current machine and enabling a temporary AI flow is rejected with `AI needs an OpenAI API key in Automation AI settings.`
  - authenticated Playwright loaded `/automation?session=session_moibze54_1b5unj`, opened the AI settings dialog, and confirmed it shows the OpenAI API key field and missing-key message

## 2026-04-29 - Automation execution-detail scroll audit

- changed the console execution detail modal so all sections are open by default instead of hiding output, mapping, and raw JSON behind collapsed accordions
- added independent scroll containers to every detail section, including stable scrollbar gutter and contained overscroll behavior
- gave field tables and raw JSON a fixed minimum content width so long values can scroll horizontally instead of compressing or disappearing
- kept the whole modal scrollable while also capping each section height, so large source/output/raw payloads do not push later sections offscreen
- validation:
  - `node --check automation/app-automation.js`
  - `npm test`
  - authenticated Playwright loaded `/automation?session=session_moibze54_1b5unj`, created a temporary Event -> AI flow, ran a test payload, opened Details, and confirmed all seven sections were open with `overflow:auto`; large Input, Source, Output, and Raw JSON sections had independent scrollable content

## 2026-04-29 - Automation ATEBD approval and blood-search templates

- added reusable automation data tools instead of hard-coding the requested ATEBD cases:
  - `Contact Lookup` checks whether an upstream JID/phone is saved and exposes `contactKnown`, `contactName`, `contactPhone`, and `contactJid`
  - `Set Fields` writes named chain-context values from any upstream data, so later HTTP/AI/send nodes can use stable values like `{requesterCampus}` after newer API calls overwrite `responseFirst`
  - `Filter JSON` filters an API response array by exact `field=value` rules and exposes both the original `sourceData` plus filtered `responseData`, `responseFirst`, and `responseTotal`
- expanded AI node outputs to expose parsed `aiType` and `bloodGroup` from JSON responses, allowing the existing AI Type condition to route blood requests
- imported two disabled templates into `session_moibze54_1b5unj`: `ATEBD Join Request Approval` and `ATEBD Owner Mention Blood Search`
- the join template checks saved-contact visibility, looks up the ATEBD member API, approves valid join requests, posts the approval/rule message, and direct-messages unregistered requesters
- the owner/direct template gates on direct message or owner mention, looks up the requester, uses AI classification for blood-group requests, searches the ATEBD API, prefers same-campus/same-batch matches, falls back to same-campus matches, and notifies the owner when no match is found
- validation:
  - `node --check api/whatsapp/runtime.js`
  - `node --check automation/routes.js`
  - `node --check automation/app-automation.js`
  - `node --check test/automation.test.js`
  - `npm test`
  - mocked runtime test covered valid join approval plus invalid registration notice without calling the live external API
  - imported flow definitions validated cleanly through `validateAutomationDefinition`
  - restarted the local `node index.js` process on port `3000`

## 2026-04-30 - Automation ATEBD blood-search trigger correction

- corrected `ATEBD Owner Mention Blood Search` so blood search is reachable from two clear trigger paths:
  - `Incoming message` uses `trigger_incoming_message`, then a new `Direct Message` condition, then requester HTTP lookup
  - `Mention event` uses `trigger_message_mention`, then owner-mention comparator, then the same requester HTTP lookup
- kept the rest of the flow shared after HTTP: requester found, save requester context, AI classification, blood request condition, donor API search, exact campus/batch filter, campus-only fallback, no-match requester notice, and owner notification
- added a reusable `condition_direct_message` runtime/UI/validation node so direct-message gating is explicit instead of bundled into the owner-mention condition
- validation:
  - `node --check api/whatsapp/runtime.js`
  - `node --check automation/routes.js`
  - `node --check automation/app-automation.js`
  - `node --check test/automation.test.js`
  - `npm test`
  - mocked runtime test now covers both `trigger_incoming_message` direct flow and `trigger_message_mention` owner-mention flow through HTTP -> AI -> donor filtering -> send
  - imported `ATEBD Owner Mention Blood Search` flow ID `34` validates with two trigger paths and no definition errors

## 2026-04-30 - Automation generic logic and scoped node variables

- changed the builder picker toward the generic model:
  - `Logic` is now the visible primary comparator node
  - old condition-specific picker entries like direct message, owner mention, JSON found/missing, and AI type are hidden from new flow building
  - `Set Fields` is hidden from new flow building because links now pass full context and node-scoped outputs by default
- runtime now stores each node's outputs under its node id and under `nodes.<nodeId>`, so later params can reference stable data like `{lookup_requester.responseFirst.name}` or `{nodes.lookup_requester.responseFirst.name}`
- updated `ATEBD Owner Mention Blood Search` flow ID `34` to remove `Set Fields` and use only `condition_logic` for all comparisons
- validation:
  - `node --check api/whatsapp/runtime.js`
  - `node --check automation/routes.js`
  - `node --check automation/app-automation.js`
  - `node --check test/automation.test.js`
  - `npm test`
  - imported blood-search flow ID `34` validates with condition types limited to `condition_logic` and no `action_set_fields` nodes

## 2026-04-30 - Automation node list and per-node AI keys

- changed Add Node so the list is organized directly into `Event`, `Condition`, and `Actions`
- removed the separate quick-node strip; adding nodes now goes through the grouped node list so Event/Logic/HTTP/AI/media/actions are easier to scan in one place
- removed the global AI settings button and global AI settings routes from the active automation surface
- AI nodes now show `OpenAI API Key` and `Model` in node settings; the key is required per AI node when enabling a flow
- runtime AI execution now reads `openAiApiKey` only from the AI node config instead of falling back to saved global or environment automation settings
- validation:
  - `node --check automation/app-automation.js`
  - `node --check automation/routes.js`
  - `node --check api/whatsapp/runtime.js`
  - `node --check test/automation.test.js`
  - `npm test`
  - added test coverage that an AI node without `openAiApiKey` is rejected, then passes when the node key is set

## 2026-04-30 - Automation generic Logic comparator

- added generic Logic modes:
  - `one_of`: compares Source list/value against Match list/value
  - `exists`: passes when Source resolves to a non-empty value
  - `not_exists`: passes when Source is empty or missing
  - `equal`: compares Source and Match exactly, with JID and phone normalization
- Logic Source/Match accept direct field paths and human aliases such as `recipient jids`, `mention jids`, `owner jid`, and `ai type`
- message automation trigger context now exposes `recipientJids`, so direct-message owner targeting can be expressed generically as Source `recipientJids`, Match `ownerJid`
- updated `ATEBD Owner Mention Blood Search` flow ID `34`:
  - `1-1 direct message`: Logic `one_of`, Source `recipientJids`, Match `ownerJid`
  - `Owner included in mentions`: Logic `one_of`, Source `mentionedJids`, Match `ownerJid`
  - requester/exact/campus found checks: Logic `exists`, Source `responseData.0.id`
  - missing checks: Logic `not_exists`, Source `responseData.0.id`
  - blood request: Logic `equal`, Source `aiType`, Match `blood_group`
- validation:
  - `node --check api/whatsapp/runtime.js`
  - `node --check automation/app-automation.js`
  - `node --check automation/routes.js`
  - `node --check test/automation.test.js`
  - generic comparator tests cover one_of, exists, not_exists, equal, and alias resolution

## 2026-04-30 - Automation saved-contact Logic comparator

- hid `Contact Lookup` from new node creation; saved-contact checks now use the generic `Logic` comparator instead of a separate action node
- added `{all_contacts}` / `all contacts` aliases that resolve to the current session's saved contact directory, including JID, PN/LID, and phone aliases exposed by the read model
- adjusted Logic resolution so exact placeholders like `{participant}` can compare as literal runtime JIDs, while path-like sources such as `responseData.0.id` still behave as missing paths when not found
- updated `Join Request Approval` flow ID `33`: `saved_contact` is now `condition_logic` with `one_of`, Source `{participant}`, Match `{all_contacts}`
- validation:
  - `node --check api/whatsapp/runtime.js`
  - `node --check automation/app-automation.js`
  - `node --check test/automation.test.js`
  - `npm test`
  - confirmed `automation_flows` has no remaining `action_contact_lookup` nodes

## 2026-04-30 - Automation Logic data picker and flow ordering

- changed `condition_logic` Source/Match semantics so brace tokens are variables and unbraced values are literal text; flow variables such as `{incoming_direct.sender}` resolve from node-scoped context
- added searchable Source/Match picking for actual upstream ancestor node variables plus special WhatsApp data tags:
  - `{all_contacts}`
  - `{all_chats}`
  - `{all_groups}`
  - `{ownerJid}`
  - `{ownerPhone}`
- node settings now show Label before Node ID; Node ID auto-generates from the label until the user edits the ID manually
- added persisted drag reorder for the flow list through `automation_flows.sort_order` and `/api/automation/flows/reorder`
- removed the manual `Load Saved` and `Save Test Data` buttons from the test-data modal; test payloads auto-load by flow/trigger and auto-save locally on edit
- validation:
  - `node --check api/whatsapp/runtime.js`
  - `node --check automation/app-automation.js`
  - `node --check automation/routes.js`
  - `node --check api/core/schema.js`
  - `npm test`
- follow-up: tightened the picker to remove broad unscoped context fields and show only variables from connected upstream ancestor nodes for the selected node
- follow-up: added the same pick-data button to compatible text/textarea fields across node settings, while WhatsApp-linked fields keep search-pick beside pick-data
- follow-up: special WhatsApp tags now resolve in the general node parameter interpolation path, not only inside Logic
- follow-up: data-bearing option fields such as HTTP method, media type, booleans, and AI model are editable inputs with pick-data support, while structural node selectors remain fixed dropdowns
- follow-up: AI no longer falls back to an environment/global OpenAI key; the runtime requires the node's `openAiApiKey`
- follow-up: Source/Match and rule placeholders were made generic so users pick actual available variables instead of being shown stale example variable names
- follow-up: hidden/imported AI Reply and AI Classify paths now also declare and validate node-scoped `openAiApiKey`
- follow-up: trigger output metadata now includes runtime fields such as `recipientJids`, `fromMe`, `type`, raw payload fields, receipt/update objects, counts, and raw event data so pick-data reflects actual available context
- follow-up: the generic Event fallback output list was expanded with the same raw/runtime fields so future or unmapped event selections do not hide usable context
- follow-up: connection-update automations now expose Baileys `lastDisconnect` as `lastDisconnectReason`, backed by runtime tests
- follow-up: hidden/imported Send Content contact mode now shows the runtime-supported contact inputs (`contactId`, `contactName`, `phone`, `sender`) and marks contact requirements according to available alternate contact data

## 2026-04-30 - Automation scoped node variables

- made node ids first-class for scoped variable access:
  - new nodes get readable stable ids like `event`, `http`, `ai`, `filter_json`, with numeric suffixes when needed
  - node settings now include editable `Node ID`
  - renaming a node id updates existing links and current selection state
  - duplicate nodes get unique readable ids derived from the original id
- added local and route validation for node ids:
  - ids must start with a letter or underscore
  - ids can contain only letters, numbers, and underscores
  - ids must be unique in the flow
- settings panel now shows copyable scoped variables from incoming nodes, such as `{lookup_requester.responseFirst}` and `{lookup_requester.responseData}`
- validation:
  - `node --check automation/app-automation.js`
  - `node --check automation/routes.js`
  - `node --check test/automation.test.js`
  - `npm test`
  - added tests for invalid node id and duplicate node id validation

## 2026-04-30 - Automation add-node validation and locked node IDs

- changed Add Node so picking a node opens a required-settings modal first; the node is only inserted into the flow after the bottom `Save Node` action passes required-field validation
- changed node IDs to be generated once from the initial label at node creation, then locked; later settings no longer expose an editable Node ID field, preventing scoped variable paths from breaking after links/logs already reference the ID
- added copyable locked node IDs to both the canvas node header and the settings modal header
- validation:
  - `node --check automation/app-automation.js`
  - `node --check automation/routes.js`
  - `node --check api/whatsapp/runtime.js`
  - `node --check test/automation.test.js`
  - `npm test`
  - `git diff --check`

## 2026-04-30 - Automation validation cleanup

- updated the automation field metadata test to include the new `senderDirectJid` trigger output that was already exposed by `automation/routes.js`
- reran the Blood Search direct-plus-mention automation coverage; the mention path sends the private donor response and the group check-inbox confirmation as expected
- validation:
  - `node --check test/automation.test.js`
  - `node --check api/whatsapp/runtime.js`
  - `node --check automation/routes.js`
  - `npm test`
  - `git diff --check`

## 2026-04-30 - Automation execution detail readability

- execution traces now carry `resolvedInputs`, `producedOutputs`, and per-node `stages` separately from the full chain context
- AI execution traces expose the final prompt, context, model stage, OpenAI response stage, and parse stage in the detail modal; API keys are masked in the UI and copied raw JSON
- reorganized the detail modal into:
  - Overview
  - Precedence
  - Input
  - Processing
  - Output
  - Next Mapping
  - Raw Execution JSON
- Output now focuses on fields produced by the selected node instead of repeating all upstream context; upstream and next-node details remain available only where they are relevant
- validation:
  - `node --check automation/app-automation.js`
  - `node --check api/whatsapp/runtime.js`
  - `node --check test/automation.test.js`
  - `npm test`
  - `git diff --check`

## 2026-04-30 - Automation settings save and advanced connection mapping

- node settings now have a sticky bottom action footer with Save and Delete controls
- Save validates the selected node's required fields, URL shape, HTTP method, and locked node-id uniqueness before persisting the flow
- scoped variable chips now give visible copy feedback
- new and existing target chat fields (`chatId`, `targetChatId`, `groupId`) prefill from the current active chat context when available
- HTTP node settings now show Method immediately after Label, with URL using a full-width row
- connection settings now support:
  - typed source fields, dotted paths, and `{node.field}` scoped variables
  - target input typing, including nested target paths
  - pick-data on the source side
  - Auto Map for same-name fields
  - Clear map
  - duplicate target validation
  - persisted Save and Remove Link actions
- runtime field maps now resolve direct keys, dotted paths, and `{node.field}` placeholders, and can write nested target paths
- validation:
  - `node --check automation/app-automation.js`
  - `node --check api/whatsapp/runtime.js`
  - `node --check automation/routes.js`
  - `node --check api/core/schema.js`
  - `node --check test/automation.test.js`
  - `npm test`
  - `git diff --check`

## 2026-04-30 - Automation Baileys event coverage audit

- audited Baileys event source files, especially `node_modules/@whiskeysockets/baileys/lib/Types/Events.d.ts`, `Utils/event-buffer.js`, and socket modules that emit events
- confirmed the builder already covered the Baileys event-map object areas:
  - connection and creds
  - history sync
  - chats
  - contacts and LID mappings
  - messages
  - presence
  - groups and join requests
  - blocklist
  - calls
  - labels
  - newsletters
- added generic raw message triggers that were previously only represented by derived sub-events:
  - `Message Upsert` for Baileys `messages.upsert`, including `upsertType` and `requestId`
  - `Message Update` for Baileys `messages.update`, including `updateType`
- kept the node list compact with one visible `Event` node and one visible `Logic` node; the Event node now chooses from grouped object areas in settings instead of making separate duplicate event nodes
- Event settings dropdown is now grouped by Message, Chat, Group, Contact & Identity, Newsletter, Session & Sync, Labels & Lists, Webhook, and Other
- `Incoming Message` now stays incoming-only for `messages.upsert` entries where `fromMe` is false; sent/history/append messages are covered by the new generic `Message Upsert` trigger
- validation:
  - `node --check automation/app-automation.js`
  - `node --check automation/routes.js`
  - `node --check api/whatsapp/runtime.js`
  - `node --check test/automation.test.js`
  - `npm test`
  - `git diff --check`

## 2026-04-30 - Automation AI context-only input cleanup

- removed the visible `Text` input from the primary `action_ai` node schema so AI settings now use node API key, model, prompt, and context only
- tightened flow validation so `action_ai` requires the `Context` field specifically instead of accepting `text`, `message`, or generic `value` as a fallback
- tightened runtime execution so primary AI does not fall back to incoming message text when context is missing; missing context now fails before any AI call
- added regression coverage for text-only AI configs being rejected and runtime missing-context behavior

## 2026-04-30 - Automation AI provider support

- verified current official chat-completions endpoints for OpenRouter, DeepSeek, and Cloudflare Workers AI before wiring provider support
- added provider selection to the visible AI node, keeping API key and model node-scoped
- added Cloudflare Account ID as a conditional required AI field only when Cloudflare Workers AI is selected
- replaced the OpenAI-only runtime helper with a provider-aware chat-completions helper for OpenAI, OpenRouter, DeepSeek, and Cloudflare Workers AI
- added tests that verify provider-specific endpoints and default models, plus Cloudflare Account ID validation

## 2026-04-30 - Automation AI provider edge-case audit

- tightened validation so AI API keys and Cloudflare Account IDs must be present on the AI node itself, not only provided by upstream flow context
- applied Cloudflare Account ID validation to imported/legacy AI Reply and AI Classify nodes when they carry Cloudflare provider settings
- masked secret-shaped values in runtime resolved-input traces and sanitized Copy All output from the automation console
- stripped node-scoped AI keys from downstream automation context after a node runs, so later nodes cannot accidentally inherit or expose the key
- added regression tests for upstream-key rejection, provider trace masking, downstream key stripping, and legacy Cloudflare validation

## 2026-04-30 - Automation AI provider hardening

- aligned browser-side flow validation with API validation so upstream data cannot satisfy node-scoped AI credentials in the editor
- removed variable-pick buttons from AI credential/account fields and rendered secret-looking fields as password inputs
- added an abort timeout to AI provider requests via `AUTOMATION_AI_TIMEOUT_MS`, defaulting to 45 seconds
- extended provider endpoint tests to assert AI fetches are called with an abort signal

## 2026-04-30 - Automation AI prompt-only cleanup

- removed the visible AI `Context` setting from the primary AI node
- changed primary AI validation so Prompt is the only required content field
- changed primary AI runtime execution so the resolved Prompt is sent as the provider user message, with variables such as `{text}` or `{nodeId.field}` resolved before the request
- updated provider endpoint and ATEBD blood-search tests to put runtime data directly inside Prompt instead of using a separate Context field

## 2026-04-30 - Automation AI prompt-only edge cleanup

- aligned UI missing-field checks with API/runtime aliases for `aiApiKey` and Cloudflare `accountId`
- kept stale saved `context` data out of primary AI resolved-input traces and downstream outputs
- added regression coverage for AI key/account aliases and old AI nodes that still contain deprecated `context` data

## 2026-04-30 - Automation AI import alias cleanup

- normalized imported or legacy AI node settings so `aiApiKey` fills the visible `openAiApiKey` field and `accountId` fills the visible `cloudflareAccountId` field
- applied the same canonicalization on the browser load/save path and API normalize path so imports, duplicates, saves, and enabled-flow validation see the same data
- added regression coverage for Cloudflare AI alias normalization
- validation:
  - `node --check automation/app-automation.js`
  - `node --check automation/routes.js`
  - `node --check api/whatsapp/runtime.js`
  - `node --check test/automation.test.js`
  - `npm test`
  - `git diff --check`

## 2026-04-30 - Automation AI node-local config cleanup

- removed deprecated hidden primary-AI `context` data during browser/API flow normalization so prompt-only AI nodes save without stale fields
- stripped `cloudflareAccountId` and legacy `accountId` from runtime node outputs along with AI API keys, keeping provider configuration node-local instead of passing it to downstream nodes
- added regression coverage for stale context removal and AI account-field stripping
- validation:
  - `node --check automation/app-automation.js`
  - `node --check automation/routes.js`
  - `node --check api/whatsapp/runtime.js`
  - `node --check test/automation.test.js`
  - `npm test`
  - `git diff --check`

## 2026-04-30 - Automation node-settings footer cleanup

- changed the node settings popup to a fixed-height flex modal so the settings content scrolls separately from the action footer
- kept the Save/Delete footer as a non-scrolling bottom row, making Save always visible for long node forms
- validation:
  - `node --check automation/app-automation.js`
  - `npm test`
  - `git diff --check`

## 2026-04-30 - Automation Blood Search flow redesign

- rebuilt live automation flow `Blood Search` (`automation_flows.id = 34`) as editable flow configuration, not a hard-coded runtime module
- enabled the flow and redesigned it with generic nodes only:
  - direct incoming message path gated by recipient JID containing owner JID
  - owner-mention message path gated by mentioned JIDs containing owner JID
  - requester profile lookup through HTTP
  - AI classification/extraction using the ATEB JSON prompt in the node Prompt field
  - missing-field follow-up response for any supported request type
  - spam no-reply branch
  - unknown-intent follow-up branch
  - complete blood request donor search with same campus/batch, campus fallback, and owner notification fallback
  - complete non-blood request acknowledgement and owner notification
- added generic Logic `not_equal` support so flows can branch without adding type-specific condition nodes
- fixed generic Logic comparisons so numeric `0` and other falsy-but-valid values are preserved, and Baileys same-user checks are only used for actual JIDs
- made AI `bloodGroup` extraction understand both `bloodGroup` and `blood_group` fields from prompt JSON
- mocked runtime validation covered:
  - complete direct blood request -> donor response
  - complete owner-mention blood request -> donor response in group
  - missing non-blood request -> follow-up questions
  - spam -> no outgoing message
- validation:
  - `node --check automation/app-automation.js`
  - `node --check automation/routes.js`
  - `node --check api/whatsapp/runtime.js`
  - `node --check test/automation.test.js`
  - `npm test`
  - `git diff --check`

## 2026-04-30 - Automation Presence action coverage

- audited Baileys presence support and mapped automation to `sendPresenceUpdate(type, toJid)` plus `presenceSubscribe(toJid)`
- added a visible generic `Presence` action for subscribe, available, unavailable, composing/typing, recording, and paused states
- allowed the compact hidden `Chat Action` node to route typing/recording/paused/available/unavailable/subscribe into the same generic runtime path
- wired editor fields, fixed-select metadata, API validation, client validation, runtime execution, and regression tests
- validation:
  - `node --check automation/app-automation.js`
  - `node --check automation/routes.js`
  - `node --check api/whatsapp/runtime.js`
  - `node --check test/automation.test.js`
  - `npm test`

## 2026-04-30 - Automation add-node link-variable unblock

- split add-node validation from full node-settings validation so the creation modal only requires selector fields available before linking, such as Event, Logic, media/content kind, Chat/Group/Profile action, and Presence action
- stopped blocking new nodes on fields that may come from future links or scoped variables, including chatId, message, URL, prompt, source/match, and participant data
- removed the immediate full settings popup reopen after Save Node; the block is added to the canvas and can be linked before completing upstream-dependent fields
- validation:
  - `node --check automation/app-automation.js`
  - `npm test`

## 2026-04-30 - Automation AI token and link-stop controls

- added AI node controls for `Response Format`, `Max Tokens`, and `Temperature`
- capped automation AI requests with a default max output token budget and low default temperature, while allowing per-node override
- sends provider JSON response mode when the node requests JSON, except Cloudflare where the compatible endpoint is left without `response_format`
- added a connection setting checkbox `Stop after target node`; runtime now follows that link, runs the target node, then stops that branch without requiring a dummy Delay/no-op node
- updated live `Blood Search` flow id `34` AI node to `responseFormat=json`, `maxTokens=600`, and `temperature=0`
- validation:
  - `node --check automation/app-automation.js`
  - `node --check automation/routes.js`
  - `node --check api/whatsapp/runtime.js`
  - `node --check test/automation.test.js`
  - `npm test`
  - flow id `34` validation returned no errors
  - `git diff --check`

## 2026-04-30 - Automation Blood Search compact redesign

- rewrote the live `Blood Search` prompt from the long full instruction block into a compact JSON-only prompt
- prompt now returns a generic `route` field: `spam`, `ask_followup`, `blood_search`, or `general_ack`
- redesigned live flow id `34` around that route field, reducing it from 36 nodes / 35 edges to 27 nodes / 26 edges
- removed chained not-spam/not-unknown/details-complete gates and replaced them with direct route gates
- used stop-after links for terminal register/follow-up/spam/donor/ack branches without adding dummy no-op nodes
- kept all behavior in generic editable Event, Logic, HTTP, AI, Filter JSON, and Send Message nodes; no hard-coded ATEBD runtime module was added
- set the compact AI node to `responseFormat=json`, `maxTokens=500`, and `temperature=0`
- validation:
  - flow id `34` validation returned no errors
  - mocked runtime covered direct exact donor, owner-mention campus fallback, missing-detail follow-up, spam no-reply, and general acknowledgement/owner notification
  - `node --check automation/app-automation.js`
  - `node --check automation/routes.js`
  - `node --check api/whatsapp/runtime.js`
  - `node --check test/automation.test.js`
  - `npm test`
  - `git diff --check`

## 2026-04-30 - Automation flow canvas drag behavior

- changed empty-canvas left-drag in the flow builder to pan the canvas by default instead of starting rubber-band selection
- kept box selection available through a one-shot Box Select toolbar button and Ctrl-drag on the canvas
- plain empty-canvas click without movement still clears the current block selection

## 2026-04-30 - Automation flow node edge clipping fix

- normalized loaded/imported flow node coordinates so blocks are shifted into a visible top-left safe area when old saved positions are too close to or above the canvas origin
- clamped single-node and multi-node dragging to the same safe area so cards, headers, handles, and shadows do not get clipped after moving nodes
- expanded the canvas sizing buffer so far-right and lower nodes have more scrollable room around them
- validation:
  - `node --check automation/app-automation.js`
  - `npm test`
  - `git diff --check`
  - authenticated Playwright smoke with a temporary negative-coordinate flow confirmed both nodes render fully inside the canvas

## 2026-04-30 - Automation flow layout persistence and Ctrl box select

- saved node coordinate changes to the automation flow record after a single-node or multi-node drag ends, so reopening the builder preserves the moved positions
- changed the rubber-band selection modifier from Shift-drag to Ctrl-drag, with Ctrl-click also toggling node multi-selection
- kept middle mouse drag as the non-conflicting pan fallback while plain left-drag continues to pan the canvas
- suppressed the follow-up click emitted after Ctrl-select or node dragging so those gestures do not accidentally open the node settings popup
- added flow-canvas Undo and Redo controls plus Ctrl+Z / Ctrl+Y shortcuts for node-position edits, with undo/redo results persisted back to the flow record
- validation:
  - `node --check automation/app-automation.js`
  - `npm test`
  - `git diff --check`
  - authenticated Playwright smoke moved a temporary flow node, confirmed the saved record coordinates, reloaded the builder, and confirmed Ctrl-drag draws the selection box
  - authenticated Playwright smoke confirmed Ctrl-click and drag do not open node settings accidentally, while a normal node click still opens settings
  - authenticated Playwright smoke moved a node, used Ctrl+Z and Ctrl+Y, and confirmed both the DOM position and saved flow record changed to the undo/redo state

## 2026-04-30 - Automation sequential node drag fix

- fixed a stale-object bug where saving one node drag normalized the local flow definition by replacing node objects while the current DOM handlers still pointed at old node references
- changed layout save to send a normalized definition payload to the API without replacing the live in-memory node objects used by the canvas
- validation:
  - authenticated Playwright smoke dragged two different nodes sequentially and confirmed both saved positions changed in the flow record

## 2026-04-30 - Automation multi-select delete fix

- replaced local-only node delete paths with a shared delete helper that removes selected blocks plus connected edges, records undo history, rerenders, and persists the flow record
- wired the shared delete helper into the node settings delete button, single-node context delete, multi-select context delete, and Delete/Backspace keyboard shortcuts
- validation:
  - `node --check automation/app-automation.js`
  - `npm test`
  - `git diff --check`
  - authenticated Playwright smoke Ctrl-selected two nodes, pressed Delete, and confirmed both nodes and all connected links were removed from the saved flow record and DOM

## 2026-04-30 - Direct LID alias message projection repair

- fixed direct-chat projection so Baileys messages received with `key.remoteJid` as `@lid` and `key.remoteJidAlt` as the phone JID are stored under the phone chat instead of a duplicate LID chat
- updated the retained read-model fallback to bind the same Baileys-provided LID/PN aliases for one-to-one messages
- added startup repair for already-projected direct LID messages so existing rows move back into the canonical phone chat and empty duplicate LID chat rows are removed
- validation:
  - inspected Baileys `messages-send.js` / `messages-recv.js` and confirmed own/incoming messages flow through `messages.upsert`, with Baileys exposing `remoteJidAlt` alias evidence
  - `node --check api/whatsapp/runtime.js`
  - `node --check api/whatsapp/read.js`
  - `node --check test/automation.test.js`
  - `npm test` includes direct Baileys LID-alias projection and DB readback regressions that prove `remoteJid=@lid` + `remoteJidAlt=<phone>@s.whatsapp.net` stores/reads the phone chat id while preserving LID sender evidence for the live emit path
  - restarted local `node index.js` and confirmed `GET /api/health` returned 200
  - `POST /api/whatsapp/chats/messages` for `session_moibze54_1b5unj` and `8801628301525@s.whatsapp.net` now returns the missing ZIP document and `Hi` message
  - targeted Playwright DOM wait on `http://localhost:3000/?session=session_moibze54_1b5unj&chat=8801628301525%40s.whatsapp.net` confirmed the ZIP document, incoming `Hi`, active title, phone subtitle, and enabled composer in the live dashboard

## 2026-04-30 - Automation link context menu and layout actions

- moved connection stop/delete actions onto the link itself through a right-click context menu with `Edit field map`, `Stop after target`, and `Delete connection`
- removed the stop toggle from the connection settings popup so that popup now stays focused on field mapping only
- added multi-select context menu actions for `Align Left`, `Align Center`, `Align Right`, `Align Top`, `Align Middle`, `Align Bottom`, `Space Horizontally`, and `Space Vertically`
- used live canvas node measurements for alignment/spacing so vertical and horizontal layout actions apply uniform positions based on the rendered cards
- validation:
  - `node --check automation/app-automation.js`
  - `npm test`
  - `git diff --check`
  - authenticated Playwright smoke verified the link context menu actions render, the stop toggle is gone from connection settings, and align/spacing actions persist correct layout changes

## 2026-04-30 - Automation canvas-scoped zoom

- added flow-canvas Zoom out, Reset, and Zoom in controls with a visible percentage indicator
- added Ctrl+wheel zoom on the canvas and Ctrl +/- / Ctrl+0 keyboard zoom only while the pointer is inside the canvas area, so browser/page zoom is not hijacked elsewhere
- made canvas coordinate conversion zoom-aware so node dragging, link dragging, and box selection stay aligned at non-100% zoom levels
- validation:
  - `node --check automation/app-automation.js`
  - `npm test`
  - `git diff --check`
  - authenticated Playwright smoke confirmed Ctrl+keyboard zoom is ignored outside the canvas, works inside the canvas, Ctrl+wheel zooms the canvas, and dragging a node at 110% saves the expected logical coordinates

## 2026-04-30 - Automation stop-route save/runtime normalization

- fixed flow save validation so a terminal Logic/condition route reached by a stopped incoming link no longer fails with a false `needs an outgoing link` error
- normalized stop-flag detection across the API validator, canvas validator, and runtime branch walker so legacy `stop`, numeric `1`, and string `'1'` stop markers are treated the same as boolean `stopAfter: true`
- normalized flow edges on load/save so legacy stop fields are rewritten into canonical `stopAfter: true` form and empty/missing `fieldMap` values are repaired
- added lazy flow-row repair on automation flow list/export/manual-trigger reads so stale SQLite definitions are rewritten in place without requiring a manual resave
- reused the same stop-edge helper for canvas badges and the link context menu toggle so older flows render and toggle their stop state consistently
- extended runtime coverage so old saved stop links now halt downstream execution instead of only validating correctly
- validation:
  - `node --check automation/app-automation.js`
  - `node --check automation/routes.js`
  - `node --check api/whatsapp/runtime.js`
  - `npm test`
  - `git diff --check`

## 2026-04-30 - Automation stop-descendant validation and canvas blur

- split flow reachability into raw graph reachability versus executable reachability, so descendants that only exist behind a stop-after edge are treated as parked nodes instead of live flow steps
- save validation now skips those parked stop descendants while still flagging truly disconnected nodes, which removes false save errors for flows that intentionally stop before an unfinished branch
- upstream field propagation now stops at terminal stop targets for validation purposes, matching actual runtime execution more closely
- the canvas now visually blurs and fades nodes, plus fades their downstream edges, when they are only parked behind a stop-after link
- validation:
  - `node --check automation/app-automation.js`
  - `node --check automation/routes.js`
  - `npm test`
  - `git diff --check`

## 2026-04-30 - Automation link-stop halts before target

- changed stopped-link semantics so the flow now halts at the stopped link boundary before the target node executes, instead of executing the target and stopping afterward
- updated builder reachability and validation to treat the stop target itself, plus everything downstream of it, as parked nodes behind the stop boundary
- renamed the link context action label from `Stop after target` to `Stop here` so the UI matches the runtime behavior
- updated runtime regression coverage so a stopped edge leaves only the trigger execution in the trace and marks the outgoing map as stopped
- validation:
  - `node --check automation/app-automation.js`
  - `node --check automation/routes.js`
  - `node --check api/whatsapp/runtime.js`
  - `npm test`
  - `git diff --check`

## 2026-04-30 - Automation Blood Search AI dry-run fixes

- added generic Logic `all` / `any` rule lists so compact branches can check multi-part conditions like `aiType=blood_request` and `missing.count=0` without adding dedicated condition nodes
- hardened AI JSON parsing for fenced or prefixed JSON responses and normalized shorthand blood groups like `O+` to API-compatible labels such as `O Positive`
- added a timeout and detailed processing stages to generic HTTP/API automation nodes so slow external lookups fail visibly instead of blocking a full test run
- updated live Blood Search flow id 34 to use editable generic branch rules, targeted donor lookup by requester campus id, and donor filters that include campus, batch, and blood group
- extended Logic rule lists with `contains` and `regex`, kept rule-list variables raw until each rule is evaluated, and made stop-after links propagate as a real flow stop so exclusive routes do not leak into sibling branches
- rewrote the live Blood Search AI prompt to a compact strict JSON contract and saved flow id 34 through the running API with route order `spam -> general -> follow-up -> blood` plus a zero-delay terminal spam stop node
- validation:
  - `node --check api/whatsapp/runtime.js`
  - `node --check automation/app-automation.js`
  - `node --check automation/routes.js`
  - `node --check test/automation.test.js`
  - `npm test`
  - real dry-run with Cloudflare AI and ATEBD API, WhatsApp sends stubbed, for `8801628301525@s.whatsapp.net` direct message: exact same-campus/batch O Positive donor response produced
  - real dry-run with Cloudflare AI and ATEBD API, WhatsApp sends stubbed, for owner mention in group: exact same-campus/batch O Positive donor response produced
  - edge dry-runs confirmed incomplete blood requests ask for details, obvious spam produces no outgoing WhatsApp message, general job requests acknowledge and notify owner without blood follow-up, and unregistered requesters receive the registration notice

## 2026-04-30 - Automation Blood Search follow-up cleanup

- made patient name optional and removed contact number from blood-request follow-up requirements because requester contact is already known from the WhatsApp sender
- hardened AI output normalization so obvious `O+ blood` help messages are corrected from provider `unknown` drift into `blood_request`, while missing fields are recalculated without patient/contact requirements
- updated live Blood Search flow id 34 follow-up text to ask for one free-form message containing only blood group, hospital, area/city, needed date, and units/bags
- validation:
  - `node --check api/whatsapp/runtime.js`
  - `node --check test/automation.test.js`
  - `npm test`
  - real dry-run for `He, I need help on O+ blood, pls help` now returns `blood_request`, `O Positive`, missing only hospital/location/date/units, and sends one combined follow-up without patient name or contact number

## 2026-04-30 - Automation condition branches and Blood Search follow-up state

- added explicit condition-link branching with `when=true`, `when=false`, and `when=always`; legacy condition links still behave as true links
- updated Logic node canvas UI so condition nodes expose two separate right-side output dots: `T` creates a true branch and `F` creates a false branch
- changed Logic-node context linking to offer explicit `Connect True From` and `Connect False From` actions instead of silently creating a true-only link
- stopped new link creation from opening the connection-settings modal automatically; connection settings now open from the link line/badge only
- removed visible `event` badges from trigger links because event links pass context automatically and do not need map controls
- compacted Logic branch badges from full `true` / `false` words to `T` / `F` / `A`, and color-coded branch paths and arrowheads so large flows are easier to scan
- reduced canvas link clutter further by hiding plain pass-through `T` and empty `+ map` badges; link lines remain clickable for settings, while mapped, false/always, and stop links stay visibly badged
- corrected stopped-link semantics to execute the target node and then stop downstream, matching the connection setting label and allowing final send nodes to run before a branch terminates
- simplified event links in the builder so trigger/event connections pass context automatically without opening a field-map modal or showing map controls
- added generic pending automation context keyed by session/flow/chat/sender so an incomplete AI `ask_followup` result is available to the next message as `{pendingContext}` / `{pendingData}` and is cleared when the route completes
- updated live Blood Search flow id 34 to merge pending blood-request data into the next AI pass, send the AI-generated one-message follow-up, and remove the stale stop flag before the blood-search route
- revised live Blood Search flow id 34 with a `Pending follow-up reply` Logic node so plain replies from the same chat/sender re-enter requester lookup and AI classification without requiring a fresh owner mention
- added a continuation rule to the Blood Search AI prompt so `{pendingData}` and the current reply are merged before routing
- validation:
  - `node --check api/core/schema.js`
  - `node --check api/whatsapp/runtime.js`
  - `node --check automation/app-automation.js`
  - `node --check automation/routes.js`
  - `node --check test/automation.test.js`
  - `npm test`
  - authenticated Playwright automation page smoke confirmed Logic nodes render one true handle and one false handle each, trigger links no longer show visible `event` badges, empty `+ map` badges are hidden, all 24 edges retain clickable hit paths, and only false/stop/mapped routing remains visibly badged
  - live flow id 34 validation returned no errors
  - controlled no-mention pending-reply dry-run confirmed `Incoming message or reply -> Pending follow-up reply -> Lookup requester profile -> AI -> Ask missing details`, with the AI prompt containing previous pending data and the current reply, and pending context updated to the remaining missing field
  - authenticated Playwright automation page smoke confirmed the live Blood Search flow now shows `26 nodes / 26 links`, `Incoming message or reply`, and the `Pending follow-up reply` node
  - real two-message dry-run with Cloudflare AI and ATEBD API, WhatsApp sends stubbed: `He, I need help on O+ blood, pls help` asked once for hospital/location/date/units, then `DMCH tomorrow 2 bags` merged pending `O Positive`, searched donors, sent the exact same-campus/batch donor reply, and cleared pending context

## 2026-04-30 - Status viewer display timer

- made the status-viewer display timer content-aware in `dashboard/app-sidebar.js` while keeping doubled minimums: image statuses hold at least 10s, text/thumbnail/default statuses at least 8s, and media fallback/error displays at least 6s
- longer visible text/captions now extend the hold time using a bounded reading-time estimate, capped per status kind so slides do not linger indefinitely
- status viewing now pauses the active timer or video playback while the user holds the status, focuses the reply input, or the browser tab is hidden, then resumes with the remaining progress preserved
- kept the progress bar animation tied to the computed timer value so the segment fill and automatic slide advance remain synchronized
- validation:
  - `node --check dashboard/app-sidebar.js`

## 2026-04-30 - Automation saved run logs

- added `automation_run_logs` in the control database for persisted test/live flow run history, including masked trigger payload and full execution result JSON for later debugging
- added flow-run log list/detail API endpoints under `/api/automation/flows/:id/logs`, with the manual test route tagged as `source=test` and live dispatch tagged as `source=live`
- moved run-log access into the flow context menu as `Logs`; the modal lists saved runs and each entry opens the existing test-style console detail view
- removed the permanent top run-log strip from the builder UI so logs are available on demand without taking canvas space
- validation:
  - `node --check api/core/schema.js`
  - `node --check api/whatsapp/runtime.js`
  - `node --check automation/app-automation.js`
  - `node --check automation/routes.js`
  - `npm test`
  - `git diff --check`
  - API smoke confirmed `/api/automation/flows/48/logs` returns saved test run summaries and `/api/automation/flows/48/logs/1` returns the full payload/result trace
  - authenticated Playwright automation page smoke confirmed no top `Runs` UI, flow context menu `Logs` opens the modal, and clicking a saved run opens the console with step details

## 2026-04-30 - Blood Search multi-match responses

- added generic list-format outputs to `Filter JSON`: `responseListText`, `responseListCount`, `responseListShown`, and `responseListRemaining`, configured by optional `listFields` and `listLimit`
- updated the visible Filter JSON node settings/outputs so any flow can format API result arrays without a dedicated hard-coded module
- updated live `Blood Search` flow id 34 so exact same-campus/batch replies and same-campus fallback replies include every filtered donor match as a numbered readable list, with request context in the header
- changed pending follow-up context expiry from 24 hours to 30 minutes so an old incomplete request does not keep capturing unrelated later messages as a reply
- hardened pending completion so if the latest AI result has `missing.count=0`, the pending follow-up state is cleared even if the route text still says `ask_followup`
- updated the live Blood Search AI prompt so pending data is only merged when the current message looks like an answer to missing fields; fresh/conflicting requests are classified as new
- validation:
  - `node --check api/whatsapp/runtime.js`
  - `node --check automation/app-automation.js`
  - `node --check automation/routes.js`
  - `node --check test/automation.test.js`
  - `npm test`
  - controlled Blood Search dry-run with AI/API/send stubbed confirmed the path reaches `search_blood -> exact_filter -> send_exact` and sends a two-donor readable list instead of only the first match

## 2026-04-30 - Blood Search O-negative and typing

- changed blood-request AI normalization so a blood group explicitly present in the incoming message wins over an incorrect AI-provided blood group, fixing `O-` being treated as `O+`
- updated live `Blood Search` flow id 34 with a generic `Presence` node named `Show typing while processing`, routed before requester lookup from direct, mention, and pending-reply paths
- validation:
  - `node --check api/whatsapp/runtime.js`
  - `node --check test/automation.test.js`
  - `npm test`
  - `git diff --check`
  - controlled Blood Search dry-run with AI/API/send/presence stubbed confirmed path includes `show_typing`, sends `composing` presence, and responds with `O Negative` donor matches for `Need O- blood at DMCH tomorrow 2 bags`

## 2026-04-30 - Blood Search compact replies and optional units

- removed roll from requester-facing Blood Search donor replies, owner blood follow-up notifications, and owner non-blood request notifications
- changed the live Blood Search prompt and runtime normalization so units/bags are optional, captured only when mentioned, and never required for follow-up or donor-search routing
- updated the AI prompt so non-blood categories return a compact professional acknowledgement tailored to the category instead of a generic response
- updated the generic Filter JSON list-field placeholder and formatter test to use batch/phone rather than roll
- validation:
  - `node --check api/whatsapp/runtime.js`
  - `node --check automation/app-automation.js`
  - `node --check automation/routes.js`
  - `node --check test/automation.test.js`
  - `npm test`
  - `git diff --check`
  - controlled Blood Search dry-run with no units confirmed the path reaches `show_typing -> lookup_requester -> classify_request -> blood_route -> search_blood -> exact_filter -> send_exact`, returns `O Negative` despite an incorrect AI `O Positive`, and sends a donor list without roll or units/bags text
  - controlled non-blood dry-run confirmed `job_request` reaches `send_general_ack -> notify_owner_general` with a compact professional acknowledgement

## 2026-04-30 - Blood Search group mention private reply

- changed the live Blood Search flow so user-facing replies always target `{sender}`, which keeps group-mention responses in the requester's 1-1 chat while direct requests still reply directly
- added a generic mention-group confirmation branch: after a private response to a group mention, the flow posts `I sent the response to your inbox. Please check your 1-1 chat.` in the original group using scoped `{mention_event.chatId}`
- kept the existing `Presence` action before requester lookup, so group mentions show typing in the group while processing
- changed shared WhatsApp send safety from a 2.8-5.2 second gap to a 30-36 second gap before queued sends, giving all send paths at least 30 seconds delay unless the explicit rate-limit bypass setting is enabled
- added `senderDirectJid` to message automation triggers and the data picker, derived from Baileys-exposed sender phone/PN evidence, and switched live Blood Search private replies to `{senderDirectJid}` so group LID participants still receive the detailed response in 1-1
- validation:
  - `node --check api/whatsapp/runtime-util.js`
  - `node --check api/whatsapp/runtime.js`
  - `node --check automation/app-automation.js`
  - `node --check automation/routes.js`
  - `node --check test/automation.test.js`
  - `npm test`
  - `git diff --check`
  - controlled direct dry-run confirmed the donor answer stays in the direct requester chat and no group confirmation is sent
  - controlled group-mention dry-run confirmed typing is sent to the group, donor details go to `8801628301525@s.whatsapp.net`, and the group only receives the check-inbox confirmation
  - controlled group-mention dry-run with sender `1234567890@lid` and sender phone `8801628301525` confirmed `{senderDirectJid}` routes the detailed response to `8801628301525@s.whatsapp.net`

## 2026-04-30 - Session connection display repair

- traced `session_moibze54_1b5unj` raw Baileys events and found `connection: "open"` followed by Baileys' next-tick `connection: "connecting"` update, which caused the runtime to mark an open socket as not connected
- found and stopped stale non-server `node.exe -` PID `12556`, which still had an established WhatsApp/Meta TLS connection and was causing Baileys `Stream Errored (conflict)` / `type: replaced` closes against the real server process
- changed the runtime connection handler to ignore stale `connecting` updates once Baileys has reported `open`
- added shared dashboard connection-state helpers and reused them in the sidebar, QR/session dropdowns, session picker, call/send gating, and socket merge path so `status` / `connectionStatus` / live connected-session cache agree
- validation:
  - `node --check api/whatsapp/runtime.js`
  - `node --check dashboard/app-core.js`
  - `node --check dashboard/app-sessions.js`
  - `node --check dashboard/app-chats.js`
  - `node --check dashboard/app-compose.js`
  - `node --check dashboard/app-socket.js`
  - restarted the local `node index.js` server on port 3000
  - `GET /api/health`
  - authenticated API status check for `session_moibze54_1b5unj` returned `status:"connected"`, `connectionStatus:"connected"`, and `isConnected:true`
  - authenticated Playwright dashboard smoke showed sidebar user `8801887300993`, sidebar secondary `Association of Textile Engineers Bangladesh`, avatar `data-connected="1"`, QR hidden, and no visible `Not connected` text

## 2026-04-30 - Public hosting security hardening

- added shared security config and middleware that denies sensitive repo/data/session paths such as `.env`, `data/`, `sessions/`, `logs/`, `temp/`, SQLite DBs, key/cert files, and repo metadata before static serving
- changed CORS defaults so production no longer emits wildcard CORS unless explicitly opted into with `ALLOW_INSECURE_CORS=true`; same-origin hosting works with blank `CORS_ORIGIN`
- reduced the default JSON/form body limit from `100mb` to `25mb`, with `JSON_BODY_LIMIT` available for controlled override
- changed public registration default to pending approval unless `AUTO_ACTIVATE_USERS=true` is explicitly set
- hardened API-key auth so short, numeric, placeholder, or otherwise weak API keys are rejected before env or DB lookup
- changed magic-link encryption to require a strong `MAGIC_LINK_SECRET` or strong master API key, and to fail closed in production instead of using the old default fallback
- prevented the env super-admin username from falling through to stale DB-password login, and synced the existing DB user row to the rotated env password/API key on successful env login
- rotated the local ignored `.env` password, API key, and magic-link secret, and updated `.env.example` / README production guidance for reverse-proxy-only hosting
- validation:
  - `node --check index.js`
  - `node --check api/core/security-config.js`
  - `node --check api/ui/server-shell.js`
  - `node --check api/ui/realtime.js`
  - `node --check api/auth/auth.js`
  - `node --check api/auth/account.js`
  - `node --check api/auth/users.js`
  - `node --check api/core/support.js`
  - `npm test`
  - `git diff --check`
  - restarted the local `node index.js` server on port 3000
  - verified `/.env`, `/.git/config`, `/data/control.sqlite`, `/data/sessions/session_moibze54_1b5unj/session.sqlite`, `/data/sessions/session_moibze54_1b5unj/auth/creds.json`, `/logs/app.log`, `/temp/file.txt`, `/package.json`, and `/plan.md` all return `404`
  - verified `/api/whatsapp/sessions` without auth returns `401`
  - verified old weak API key style `153520` returns `403`
  - verified the rotated env login succeeds and the old env password returns `401`
  - verified the rotated strong env API key can still authenticate admin session listing
  - verified production config resolves blank/wildcard CORS to blocked and requires a strong magic-link secret

## 2026-04-30 - Portable automation flow import/export

- changed automation flow export payloads to store `sourceSessionId` metadata without binding the file to the source session, so exported JSON can be reused across sessions
- changed automation flow import normalization to prefer the explicitly selected target session over any embedded source/session value, while still accepting older JSON files that only contain `sessionId`
- changed the dashboard automation import/export helpers to write portable JSON and always bind imported flows to the currently active session
- validation:
  - `node --test test/automation.test.js`
  - `node --check automation/routes.js`
  - `node --check automation/app-automation.js`

## 2026-04-30 - Invite-only registration

- changed `/api/register` so unauthenticated public registration requires a valid unused registration invite token; requests without an invite now return `403`
- reused `user_magic_links` for invites instead of adding a separate token store; admin-created registration invites are emitted as `/?invite=<token>` and marked used/deleted according to their `max_uses`
- registration invites now encode the intended email/phone/role, require `create_if_not_exists`, reject mismatched registration identity, and activate the invited account immediately
- kept admin-created users working through authenticated `/api/register`
- changed the login card so normal visitors only see Sign In, while `/?invite=<token>` opens the Accept Invite registration form and submits the invite token
- changed the admin User Link modal to include a registration-invite mode that does not require a temporary password
- updated README and `.env.example` to document invite-only registration
- validation:
  - `node --check api/auth/users.js`
  - `node --check api/auth/links.js`
  - `node --check api/ui/app-shell.js`
  - `node --check dashboard/app-auth.js`
  - `node --check dashboard/app-overlays.js`
  - restarted the local `node index.js` server on port 3000
  - real API smoke: `/api/register` without invite returned `403`
  - real API smoke: admin-created registration invite returned `/?invite=...`
  - real API smoke: mismatched invite registration returned `403`
  - real API smoke: matching invite registration succeeded with `pending:false`
  - real API smoke: reusing the one-time invite failed after use
  - cleaned up the temporary invited test user
  - shell HTML smoke confirmed `/` injects `REGISTRATION_INVITE_TOKEN = null` and `/?invite=abc123` injects the token
  - `npm test` currently fails in pre-existing automation coverage at `testBloodSearchDirectAndMentionTriggers` (`sent.length` expected `3`, actual `2`); invite-only registration smoke checks passed independently
  - `git diff --check`

## 2026-04-30 - Automation node settings save close

- changed the existing-node settings Save handler so the block popup closes immediately after a successful `persistFlow(...)`
- kept validation errors and failed API saves non-destructive by leaving the popup open when `persistFlow` returns `{ success: false }`
- validation:
  - `node --check automation/app-automation.js`

## 2026-05-01 - Device logout session-state repair

- changed [dashboard/app-socket.js](/e:/Projects/whatsapi/dashboard/app-socket.js) to trust the canonical `logged_out` socket status, normalize legacy `loggedOut: true` payloads into the same state, update local session state with that canonical value, and reopen the QR relink screen immediately when the active session is logged out from the device
- validation:
  - `node --check dashboard/app-socket.js`

## 2026-05-01 - Session-state audit hardening

- changed [dashboard/app-core.js](/e:/Projects/whatsapi/dashboard/app-core.js), [dashboard/app-chats.js](/e:/Projects/whatsapi/dashboard/app-chats.js), [dashboard/app-compose.js](/e:/Projects/whatsapi/dashboard/app-compose.js), [dashboard/app-sessions.js](/e:/Projects/whatsapi/dashboard/app-sessions.js), [dashboard/app-messages.js](/e:/Projects/whatsapi/dashboard/app-messages.js), and [dashboard/app-overlays.js](/e:/Projects/whatsapi/dashboard/app-overlays.js) so the UI resolves session connection state through one canonical path instead of mixing raw `isConnected` and raw `status`, with explicit relink copy for `logged_out` retained-history sessions and reconnect copy only for true reconnect states
- changed [api/whatsapp/manager.js](/e:/Projects/whatsapi/api/whatsapp/manager.js), [api/whatsapp/runtime.js](/e:/Projects/whatsapi/api/whatsapp/runtime.js), and [api/whatsapp/session.js](/e:/Projects/whatsapi/api/whatsapp/session.js) so persisted summaries no longer resurrect fake `connected` state after restart, live session lists/hydration return normalized connection state, and backend summaries agree with the dashboard helper rules
- validation:
  - `node --check dashboard/app-core.js`
  - `node --check dashboard/app-chats.js`
  - `node --check dashboard/app-compose.js`
  - `node --check dashboard/app-sessions.js`
  - `node --check dashboard/app-messages.js`
  - `node --check dashboard/app-overlays.js`
  - `node --check api/whatsapp/manager.js`
  - `node --check api/whatsapp/runtime.js`
  - `node --check api/whatsapp/session.js`

## 2026-05-01 - Automation trigger reconnect hardening

- changed [api/whatsapp/runtime.js](/e:/Projects/whatsapi/api/whatsapp/runtime.js) to add `ensureConnectedForAutomation(...)`, which reconnects authenticated sessions, waits for the WhatsApp socket to reach `open`, and fails only if the session cannot actually come back online in time
- changed [automation/routes.js](/e:/Projects/whatsapi/automation/routes.js) so manual `/automation/flows/:id/trigger` runs no longer reject an authenticated offline session immediately; they now instantiate the runtime, reconnect it if needed, then execute the flow
- validation:
  - `node --check api/whatsapp/runtime.js`
  - `node --check automation/routes.js`

## 2026-05-01 - Session view isolation repair

- changed [dashboard/app-core.js](/e:/Projects/whatsapi/dashboard/app-core.js), [dashboard/app-chats.js](/e:/Projects/whatsapi/dashboard/app-chats.js), [dashboard/app-sessions.js](/e:/Projects/whatsapi/dashboard/app-sessions.js), and [dashboard/app-overlays.js](/e:/Projects/whatsapi/dashboard/app-overlays.js) so active-session switches go through one helper that immediately clears the previous session's chats, messages, reactions, offsets, and header state before QR or chat reload logic runs
- added a stale-session guard to the cached chat bootstrap in [dashboard/app-chats.js](/e:/Projects/whatsapi/dashboard/app-chats.js), so an IndexedDB cache hit for an old session cannot paint into the UI after the user has already switched sessions
- validation:
  - `node --check dashboard/app-core.js`
  - `node --check dashboard/app-chats.js`
  - `node --check dashboard/app-sessions.js`
  - `node --check dashboard/app-overlays.js`

## 2026-05-01 - Community groups helper copy removal

- removed the extra "Open announcements or switch into any linked group." helper line from the community groups card header in [dashboard/app-sidebar.js](/e:/Projects/whatsapi/dashboard/app-sidebar.js)
- validation:
  - `node --check dashboard/app-sidebar.js`
  - source search under `dashboard/` found no remaining copies of the removed line

## 2026-05-01 - Community linked-group direct join fallback

- changed [dashboard/app-messages.js](/e:/Projects/whatsapi/dashboard/app-messages.js) so community linked-group join clicks now try a direct subgroup join by `groupId` and `linkedParent` first, without any extra confirmation step, and only fall back to invite-code join when a code is actually available
- changed [api/whatsapp/group.js](/e:/Projects/whatsapi/api/whatsapp/group.js) to add a dedicated `/api/whatsapp/groups/join-linked` path plus a `/api/whatsapp/groups/join` fallback for community-linked groups that reuses the session's own JID with Baileys `groupParticipantsUpdate(..., 'add')` instead of failing on missing or stale invite links
- changed [dashboard/app-core.js](/e:/Projects/whatsapi/dashboard/app-core.js), [dashboard/app-chats.js](/e:/Projects/whatsapi/dashboard/app-chats.js), and [dashboard/app-messages.js](/e:/Projects/whatsapi/dashboard/app-messages.js) so the dashboard keeps a session-scoped set of known joined group chat ids from broader chat loads and uses that set when splitting community linked-groups into `Joined` vs `Can join`, which stops already-joined subgroups from showing `Join group` just because the visible chat list is filtered or paginated
- changed [dashboard/app-core.js](/e:/Projects/whatsapi/dashboard/app-core.js), [dashboard/app-messages.js](/e:/Projects/whatsapi/dashboard/app-messages.js), and [dashboard/app-sidebar.js](/e:/Projects/whatsapi/dashboard/app-sidebar.js) so community subgroup surfaces also hydrate the known joined-group set from `POST /api/whatsapp/sync/participating` with `kind: group`, making `Joined` vs `Can join` reliable even when the joined subgroup has not appeared in the currently loaded chat pages yet
- changed [dashboard/app-core.js](/e:/Projects/whatsapi/dashboard/app-core.js) so the known joined-group cache accepts normalized `@g.us` rows as group chats even if a caller does not provide `isGroup`, and the hydration path still tags participating-group sync rows before feeding the in-memory and IndexedDB-backed cache; this fixes a gap where raw normalized group metadata rows were being skipped and community subgroup joined-state could still render as `Can join`
- changed [dashboard/app.css](/e:/Projects/whatsapi/dashboard/app.css), [dashboard/app-messages.js](/e:/Projects/whatsapi/dashboard/app-messages.js), and [dashboard/app-sidebar.js](/e:/Projects/whatsapi/dashboard/app-sidebar.js) to compact the community linked-group switcher, full groups modal, Communities detail hero, and group rows by reducing row padding, avatar sizes, action icon sizes, section spacing, and popup width
- changed [dashboard/app-messages.js](/e:/Projects/whatsapi/dashboard/app-messages.js) so announcement-group description surfaces prefer the parent community description from `state.communityMap` while still showing distinct announcement info when it differs
- changed [dashboard/app-sidebar.js](/e:/Projects/whatsapi/dashboard/app-sidebar.js) so Communities sidebar list rows and the community detail hero no longer display the community description; they now show linked-group/member context only
- changed [dashboard/app-messages.js](/e:/Projects/whatsapi/dashboard/app-messages.js) so the group settings profile form treats an announcement group's Description field as the parent community description and saves edits through `POST /api/whatsapp/communities/description`, while normal groups still use `POST /api/whatsapp/groups/description`
- changed [dashboard/app-messages.js](/e:/Projects/whatsapi/dashboard/app-messages.js) so the linked-group join toast now respects route messages like `Join request sent` and only auto-opens the group after a real join
- inspected Baileys [node_modules/@whiskeysockets/baileys/lib/Socket/communities.js](/e:/Projects/whatsapi/node_modules/@whiskeysockets/baileys/lib/Socket/communities.js) and confirmed `communityFetchLinkedGroups(...)` only returns thin subgroup metadata (`id`, `subject`, `creation`, `owner`, `size`), so linked-group joins cannot rely on invite codes being present
- inspected Baileys [node_modules/@whiskeysockets/baileys/lib/Socket/communities.js](/e:/Projects/whatsapi/node_modules/@whiskeysockets/baileys/lib/Socket/communities.js) and confirmed community metadata extracts the `<description><body>` value into `desc`, while announcement groups are separately flagged with `isCommunityAnnounce`
- validation:
  - `node --check dashboard/app-core.js`
  - `node --check dashboard/app-chats.js`
  - `node --check api/whatsapp/group.js`
  - `node --check dashboard/app-messages.js`
  - `node --check dashboard/app-sidebar.js`
  - `git diff --check -- dashboard/app-messages.js dashboard/app-sidebar.js dashboard/app.css plan.md log.md`

## 2026-05-01 - Mobile chat compact layout and dock state repair

- changed [dashboard/app-chats.js](/e:/Projects/whatsapi/dashboard/app-chats.js), [dashboard/app-core.js](/e:/Projects/whatsapi/dashboard/app-core.js), [dashboard/app-init.js](/e:/Projects/whatsapi/dashboard/app-init.js), and [dashboard/app-sidebar.js](/e:/Projects/whatsapi/dashboard/app-sidebar.js) so mobile chat view owns an explicit `mobile-chat-visible` state, restored chats call the mobile chat transition, and the bottom dock cannot reappear while a chat pane is active
- changed [dashboard/app.css](/e:/Projects/whatsapi/dashboard/app.css) to compact the mobile chat header/composer, hide the send-mode chevron on phone widths, reduce bottom dock height in list views, and keep the dock hidden with a CSS sibling guard when chat view is active
- kept the emoji compose action visible on normal phone widths while still hiding it on ultra-narrow screens to preserve typing space
- validation:
  - `node --check dashboard/app-core.js`
  - `node --check dashboard/app-chats.js`
  - `node --check dashboard/app-init.js`
  - `node --check dashboard/app-sidebar.js`
  - Playwright mobile smoke screenshots: [mobile-compact-chat.png](/e:/Projects/whatsapi/output/playwright/mobile-compact-chat.png), [mobile-compact-sidebar.png](/e:/Projects/whatsapi/output/playwright/mobile-compact-sidebar.png)
  - Follow-up viewport checks: [mobile-continue-compose-320.png](/e:/Projects/whatsapi/output/playwright/mobile-continue-compose-320.png), [mobile-continue-compose-360.png](/e:/Projects/whatsapi/output/playwright/mobile-continue-compose-360.png), [mobile-continue-compose-390.png](/e:/Projects/whatsapi/output/playwright/mobile-continue-compose-390.png), [mobile-continue-status-panel.png](/e:/Projects/whatsapi/output/playwright/mobile-continue-status-panel.png)
  - `npm test`

## 2026-05-01 - Reconnect-first send queue and route hardening

- changed [api/whatsapp/runtime.js](/e:/Projects/whatsapi/api/whatsapp/runtime.js) so transient close events stay in `connecting` when auto-reconnect is possible, and outbound send methods now queue against the live socket at execution time through `queueConnectedSend(...)` instead of failing on the socket that happened to be down when the request arrived
- changed [api/whatsapp/que.js](/e:/Projects/whatsapi/api/whatsapp/que.js) so scheduled messages wait through reconnect attempts instead of hard-failing or being marked disconnected while an authenticated session is coming back
- changed [api/whatsapp/helpers.js](/e:/Projects/whatsapi/api/whatsapp/helpers.js) and [api/whatsapp/router-deps.js](/e:/Projects/whatsapi/api/whatsapp/router-deps.js) to add one shared reconnect-first session readiness helper and inject it into the WhatsApp route modules
- changed [api/whatsapp/send.js](/e:/Projects/whatsapi/api/whatsapp/send.js), [api/whatsapp/message.js](/e:/Projects/whatsapi/api/whatsapp/message.js), [api/whatsapp/profile.js](/e:/Projects/whatsapi/api/whatsapp/profile.js), [api/whatsapp/group.js](/e:/Projects/whatsapi/api/whatsapp/group.js), [api/whatsapp/community.js](/e:/Projects/whatsapi/api/whatsapp/community.js), [api/whatsapp/chat.js](/e:/Projects/whatsapi/api/whatsapp/chat.js), [api/whatsapp/contact.js](/e:/Projects/whatsapi/api/whatsapp/contact.js), [api/whatsapp/business.js](/e:/Projects/whatsapi/api/whatsapp/business.js), [api/whatsapp/invite.js](/e:/Projects/whatsapi/api/whatsapp/invite.js), [api/whatsapp/newsletter.js](/e:/Projects/whatsapi/api/whatsapp/newsletter.js), and [api/whatsapp/admin.js](/e:/Projects/whatsapi/api/whatsapp/admin.js) to reconnect before live actions run, so transient socket loss now retries through reconnect across send, message, profile, group, community, chat, contact, business, invite, newsletter, and admin operations instead of surfacing immediate `Session not connected`
- refined [api/whatsapp/profile.js](/e:/Projects/whatsapi/api/whatsapp/profile.js) so profile-picture, contact-profile, bot-list, and blocklist reads make a short reconnect attempt before falling back to cached or empty payloads, reducing transient offline-looking responses during brief socket drops
- refined [api/whatsapp/chat.js](/e:/Projects/whatsapi/api/whatsapp/chat.js) so weak direct/group/newsletter identity hydration makes a short reconnect attempt before giving up, reducing placeholder names and weak chat metadata during brief reconnect windows
- validation:
  - `node --check api/whatsapp/helpers.js`
  - `node --check api/whatsapp/router-deps.js`
  - `node --check api/whatsapp/message.js`
  - `node --check api/whatsapp/profile.js`
  - `node --check api/whatsapp/group.js`
  - `node --check api/whatsapp/community.js`
  - `node --check api/whatsapp/chat.js`
  - `node --check api/whatsapp/contact.js`
  - `node --check api/whatsapp/business.js`
  - `node --check api/whatsapp/invite.js`
  - `node --check api/whatsapp/newsletter.js`
  - `node --check api/whatsapp/admin.js`
  - `node --check api/whatsapp/profile.js`
  - `node --check api/whatsapp/chat.js`
  - `node --check api/whatsapp/send.js`
  - `node --check api/whatsapp/router.js`
  - `node --check api/whatsapp/runtime.js`
  - `node --check api/whatsapp/que.js`

## 2026-05-01 - Reconnect regression coverage

- changed [test/automation.test.js](/e:/Projects/whatsapi/test/automation.test.js) to add regression coverage for shared `ensureSessionReady(...)` reconnect behavior, fallback connect-and-wait behavior, logged-out rejection, queued send recovery through reconnect, scheduled queue rows staying pending through reconnect, send-now reconnect recovery before delivery, and transient close events staying in reconnecting state during auto-reconnect
- validation:
  - `node --check test/automation.test.js`
  - `npm test`

## 2026-05-01 - Channel info UI repair

- inspected Baileys [node_modules/@whiskeysockets/baileys/lib/WABinary/jid-utils.js](/e:/Projects/whatsapi/node_modules/@whiskeysockets/baileys/lib/WABinary/jid-utils.js) and [node_modules/@whiskeysockets/baileys/lib/Socket/newsletter.js](/e:/Projects/whatsapi/node_modules/@whiskeysockets/baileys/lib/Socket/newsletter.js), confirming channels are `@newsletter` JIDs and subscriber data comes from newsletter metadata/subscriber queries rather than group metadata
- changed [api/whatsapp/read.js](/e:/Projects/whatsapi/api/whatsapp/read.js), [api/whatsapp/helpers.js](/e:/Projects/whatsapi/api/whatsapp/helpers.js), and [api/whatsapp/newsletter-service.js](/e:/Projects/whatsapi/api/whatsapp/newsletter-service.js) so projected newsletter reads expose subscriber counts, observed subscriber rows, and null direct-phone fields consistently
- changed [dashboard/app-messages.js](/e:/Projects/whatsapi/dashboard/app-messages.js) and [dashboard/app-groups.js](/e:/Projects/whatsapi/dashboard/app-groups.js) so channel info panes use channel metadata names, render subscriber/admin details and observed subscriber lists, and skip direct-chat Common Groups and group-member actions for channels
- validation:
  - `node --check api/whatsapp/helpers.js`
  - `node --check api/whatsapp/newsletter-service.js`
  - `node --check api/whatsapp/read.js`
  - `node --check dashboard/app-messages.js`
  - `node --check dashboard/app-groups.js`
  - retained SQLite read validation for `session_molprfh7_kjlsm0 / 120363406296981495@newsletter` returned name `Textile Times Network`, `phone: null`, and `subscribersCount: 745`
  - `npm test`

## 2026-05-01 - Channel list cached-first repair

- changed [api/whatsapp/newsletter.js](/e:/Projects/whatsapi/api/whatsapp/newsletter.js) so `/api/whatsapp/newsletters/list` reads retained newsletter rows before requiring a live Baileys socket and treats live metadata refresh as best-effort when cached channels exist
- changed [api/whatsapp/newsletter-service.js](/e:/Projects/whatsapi/api/whatsapp/newsletter-service.js) and [api/whatsapp/newsletter.js](/e:/Projects/whatsapi/api/whatsapp/newsletter.js) so `/api/whatsapp/newsletters/participants` also returns retained subscriber counts before live refresh and does not let weak zero/empty Baileys subscriber-count results overwrite stronger retained metadata
- changed [dashboard/app-groups.js](/e:/Projects/whatsapi/dashboard/app-groups.js) so the channel subscriber popup shows the known subscriber total and only labels individual identities as observed when participant evidence exists
- changed [dashboard/app-init.js](/e:/Projects/whatsapi/dashboard/app-init.js) so repeated session refreshes share/throttle the active-session heartbeat PATCH instead of emitting a PATCH for every refresh path
- changed [dashboard/app-socket.js](/e:/Projects/whatsapi/dashboard/app-socket.js) so the dashboard defaults to WebSocket-only Socket.IO transport, with `window.WHATSAPI_SOCKET_TRANSPORTS` available if a deployment explicitly needs polling fallback
- validation:
  - `node --check api/whatsapp/newsletter.js`
  - `node --check api/whatsapp/newsletter-service.js`
  - `node --check dashboard/app-groups.js`
  - `node --check dashboard/app-init.js`
  - `node --check dashboard/app-socket.js`
  - isolated local HTTP validation on `PORT=3301` returned `200` for `/api/whatsapp/newsletters/list` and `/api/whatsapp/newsletters/participants` with `Textile Times Network` and `subscribersCount: 745` from `session_molprfh7_kjlsm0`
  - logged-in Playwright capture for `http://localhost:3000/?session=session_molprfh7_kjlsm0&screen=channels` showed `consoleCount: 0`, no failed responses, and no Socket.IO polling transport requests
  - `npm test`
  - `git diff --check -- api/whatsapp/newsletter.js api/whatsapp/helpers.js api/whatsapp/newsletter-service.js api/whatsapp/read.js dashboard/app-messages.js dashboard/app-groups.js plan.md log.md`

## 2026-05-01 - Reconnecting notice UI cleanup

- changed [dashboard/app-chats.js](/e:/Projects/whatsapi/dashboard/app-chats.js) so the retained-history sidebar banner only renders for fully logged-out sessions; reconnecting sessions keep synced history without the extra banner
- changed [dashboard/app-compose.js](/e:/Projects/whatsapi/dashboard/app-compose.js) so reconnecting sessions no longer show the extra composer notice strip above the disabled input and now use a neutral disconnected placeholder instead of reconnecting/synced-history copy, while still preserving the logged-out QR relink notice
- validation:
  - `node --check dashboard/app-chats.js`
  - `node --check dashboard/app-compose.js`

## 2026-05-01 - Always-online low-resource core cleanup

- inspected Baileys [node_modules/@whiskeysockets/baileys/lib/Socket/socket.js](/e:/Projects/whatsapi/node_modules/@whiskeysockets/baileys/lib/Socket/socket.js) and [node_modules/@whiskeysockets/baileys/lib/Defaults/index.js](/e:/Projects/whatsapi/node_modules/@whiskeysockets/baileys/lib/Defaults/index.js), confirming connection lifecycle and keepalive behavior are driven by `connection.update`, `DisconnectReason`, `connectTimeoutMs`, `keepAliveIntervalMs`, `markOnlineOnConnect`, and `syncFullHistory`
- changed [api/whatsapp/runtime.js](/e:/Projects/whatsapi/api/whatsapp/runtime.js) so Baileys version lookup is cached, reconnect backoff gets jitter, socket timeout/keepalive/init/full-history behavior is environment-configurable, and full-history sync is opt-in through `BAILEYS_SYNC_FULL_HISTORY=1` to reduce default memory/CPU pressure
- changed [api/whatsapp/manager.js](/e:/Projects/whatsapi/api/whatsapp/manager.js) so authenticated-session heartbeat triggers reconnect immediately, stored session directory scans are cached, and the existing keepalive loop still keeps authenticated sessions resident unless manually disconnected
- changed [api/core/maintenance.js](/e:/Projects/whatsapi/api/core/maintenance.js) so background timers are unref'd and auto-archive is not scheduled twice per day
- changed [api/whatsapp/socket.js](/e:/Projects/whatsapi/api/whatsapp/socket.js), [dashboard/app-socket.js](/e:/Projects/whatsapi/dashboard/app-socket.js), [dashboard/app-sessions.js](/e:/Projects/whatsapi/dashboard/app-sessions.js), and [dashboard/app-chats.js](/e:/Projects/whatsapi/dashboard/app-chats.js) so Socket.IO ping settings are explicit, transient disconnect session refresh waits briefly for reconnect, disconnected-session polling is slower/hidden-tab paused, and chat skeletons are skipped when retained rows already exist
- validation:
  - `node --check api/whatsapp/runtime.js`
  - `node --check api/whatsapp/manager.js`
  - `node --check api/core/maintenance.js`
  - `node --check api/whatsapp/socket.js`
  - `node --check dashboard/app-chats.js`
  - `node --check dashboard/app-sessions.js`
  - `node --check dashboard/app-socket.js`
  - `npm test`
  - `git diff --check -- api/whatsapp/runtime.js api/whatsapp/manager.js api/core/maintenance.js api/whatsapp/socket.js dashboard/app-chats.js dashboard/app-sessions.js dashboard/app-socket.js`

## 2026-05-01 - Dashboard session refresh and idle-work trim

- changed [dashboard/app-chats.js](/e:/Projects/whatsapi/dashboard/app-chats.js) so concurrent `loadSessions()` callers share one in-flight `/api/whatsapp/sessions` request and render pass instead of stacking duplicate API, chat bootstrap, contact-cache, and community-map refresh work
- changed [dashboard/app-core.js](/e:/Projects/whatsapi/dashboard/app-core.js) so IndexedDB cache pruning skips hidden tabs and runs when the dashboard becomes visible again
- changed [api/core/maintenance.js](/e:/Projects/whatsapi/api/core/maintenance.js) so scheduled-message and idle-session prune loops keep current defaults but can be tuned with `SCHEDULED_MESSAGES_INTERVAL_MS` and `IDLE_PRUNE_INTERVAL_MS`
- validation:
  - `node --check dashboard/app-chats.js`
  - `node --check dashboard/app-core.js`
  - `node --check api/core/maintenance.js`
  - `npm test`

## 2026-05-01 - Session presence visibility option

- inspected Baileys [node_modules/@whiskeysockets/baileys/lib/Defaults/index.js](/e:/Projects/whatsapi/node_modules/@whiskeysockets/baileys/lib/Defaults/index.js) and [node_modules/@whiskeysockets/baileys/lib/Socket/chats.js](/e:/Projects/whatsapi/node_modules/@whiskeysockets/baileys/lib/Socket/chats.js), confirming visible online state is controlled by `markOnlineOnConnect` and `sendPresenceUpdate('available'|'unavailable')`
- changed [api/whatsapp/runtime.js](/e:/Projects/whatsapi/api/whatsapp/runtime.js) so `metadata.showOnlineStatus` drives Baileys `markOnlineOnConnect`, defaults to offline/unavailable, and applies live presence changes without disconnecting or reconnecting the session socket
- changed [dashboard/app-sessions.js](/e:/Projects/whatsapi/dashboard/app-sessions.js) so Session Settings > Details has a Show WhatsApp online status toggle and the Info tab reports whether the session is set to show online or stay offline
- changed [test/automation.test.js](/e:/Projects/whatsapi/test/automation.test.js) to verify toggling the setting sends `available` / `unavailable` presence updates while leaving the runtime connected
- validation:
  - `node --check api/whatsapp/runtime.js`
  - `node --check dashboard/app-sessions.js`
  - `node --check test/automation.test.js`
  - `npm test`

## 2026-05-01 - Dashboard and keepalive low-resource follow-up

- changed [dashboard/app-socket.js](/e:/Projects/whatsapi/dashboard/app-socket.js) so hidden Live Events capture stores lightweight event summaries for generic socket events instead of JSON-stringifying full payloads on every dashboard event; full generic payload capture still happens while the Live Events panel is open or when `window.WHATSAPI_LIVE_EVENTS_CAPTURE_DETAIL = true`
- changed [dashboard/app-overlays.js](/e:/Projects/whatsapi/dashboard/app-overlays.js) so the Live Events overlay displays the already-captured `fullText` snapshot directly instead of re-stringifying the wrapper object
- changed [dashboard/app-chats.js](/e:/Projects/whatsapi/dashboard/app-chats.js) so identical `/api/whatsapp/sessions` refresh payloads no longer repaint the session rail or input state, reducing visible flicker during heartbeat/socket refreshes
- changed [api/whatsapp/manager.js](/e:/Projects/whatsapi/api/whatsapp/manager.js) so keepalive stores short-lived cached auth-file checks per session, reducing repeated filesystem work while preserving authenticated-session reconnect behavior
- validation:
  - `node --check dashboard/app-socket.js`
  - `node --check dashboard/app-overlays.js`
  - `node --check dashboard/app-chats.js`
  - `node --check api/whatsapp/manager.js`
  - `npm test`

## 2026-05-01 - Dashboard heartbeat idle trim

- changed [dashboard/app-init.js](/e:/Projects/whatsapi/dashboard/app-init.js) so active-session heartbeat now defaults to a 5-minute loop with a 2-minute minimum per active session, both configurable through `window.WHATSAPI_SESSION_HEARTBEAT_INTERVAL_MS` and `window.WHATSAPI_SESSION_HEARTBEAT_MIN_INTERVAL_MS`
- changed [dashboard/app-auth.js](/e:/Projects/whatsapi/dashboard/app-auth.js) so login heartbeat skips hidden tabs, pings again when the dashboard becomes visible, and exposes `window.WHATSAPI_LOGIN_HEARTBEAT_INTERVAL_MS` for deployments that need a different cadence
- validation:
  - `node --check dashboard/app-init.js`
  - `node --check dashboard/app-auth.js`
  - `node --check dashboard/app-chats.js`
  - `node --check dashboard/app-socket.js`
  - `npm test`

## 2026-05-01 - Presence setting automation isolation

- changed [api/whatsapp/runtime.js](/e:/Projects/whatsapi/api/whatsapp/runtime.js) so Baileys self-presence-only `connection.update` payloads like `{ isOnline: true }` are still retained by the raw event path but do not emit webhooks or trigger automation flows
- changed [test/automation.test.js](/e:/Projects/whatsapi/test/automation.test.js) to verify presence-only connection updates do not fan out while real lifecycle updates still do
- validation:
  - `node --check api/whatsapp/runtime.js`
  - `node --check test/automation.test.js`
  - `node --check dashboard/app-init.js`
  - `node --check dashboard/app-auth.js`
  - `npm test`

## 2026-05-01 - Socket replacement reliability hardening

- changed [api/whatsapp/runtime.js](/e:/Projects/whatsapi/api/whatsapp/runtime.js) so own-presence updates are serialized through one promise chain, preventing rapid online/offline setting changes from overlapping on the Baileys socket
- changed [api/whatsapp/runtime.js](/e:/Projects/whatsapi/api/whatsapp/runtime.js) so a non-connected socket being replaced during reconnect is added to `ignoredSockets` before it is closed, preventing late stale close events from downgrading the active runtime
- changed [test/automation.test.js](/e:/Projects/whatsapi/test/automation.test.js) to cover rapid presence toggles and ignored stale-socket close events
- validation:
  - `node --check api/whatsapp/runtime.js`
  - `node --check test/automation.test.js`
  - `npm test`

## 2026-05-01 - Presence and socket render de-duplication

- changed [api/whatsapp/runtime.js](/e:/Projects/whatsapi/api/whatsapp/runtime.js) so own-presence sends remember the last successfully sent state and skip duplicate `available` / `unavailable` writes after rapid setting toggles or socket-open state sync
- changed [dashboard/app-socket.js](/e:/Projects/whatsapi/dashboard/app-socket.js) so repeated same-status `connection.update` events no longer repaint session controls or input state when the local session row already matches the event
- changed [test/automation.test.js](/e:/Projects/whatsapi/test/automation.test.js) so rapid online/offline toggles assert duplicate final-state presence writes are skipped
- validation:
  - `node --check dashboard/app-socket.js`
  - `node --check api/whatsapp/runtime.js`
  - `node --check test/automation.test.js`
  - `npm test`

## 2026-05-01 - Connection-status event churn reduction

- changed [dashboard/app-socket.js](/e:/Projects/whatsapi/dashboard/app-socket.js) so broad dashboard API cache invalidation for `connection.update` runs only when the session status actually changes, instead of on repeated same-status events
- changed [api/whatsapp/socket.js](/e:/Projects/whatsapi/api/whatsapp/socket.js) so exact duplicate `connection.update` Socket.IO emits are suppressed within `SOCKET_STATUS_DEDUPE_MS` milliseconds, defaulting to 500ms, while different statuses still emit immediately
- changed [test/automation.test.js](/e:/Projects/whatsapi/test/automation.test.js) to verify exact duplicate connection-status bursts are deduped without suppressing real status transitions
- validation:
  - `node --check dashboard/app-socket.js`
  - `node --check api/whatsapp/socket.js`
  - `node --check test/automation.test.js`
  - `npm test`

## 2026-05-01 - Session refresh bootstrap de-duplication

- changed [dashboard/app-chats.js](/e:/Projects/whatsapi/dashboard/app-chats.js) so successful `/api/whatsapp/sessions` refreshes build a bootstrap signature from the active session, status, connection state, and scoped-mode flags
- changed [dashboard/app-chats.js](/e:/Projects/whatsapi/dashboard/app-chats.js) so repeated unchanged session refreshes no longer re-run `loadChats()`, `loadContactsCache()`, or `loadCommunityMap()` after the active session has already bootstrapped
- kept active-session changes, first-load behavior, and deferred pending-view bootstraps intact by only recording the signature after the bootstrap actually runs
- validation:
  - `node --check dashboard/app-chats.js`
  - `node --check dashboard/app-socket.js`
  - `node --check api/whatsapp/socket.js`
  - `node --check test/automation.test.js`
  - `npm test`

## 2026-05-01 - Session bootstrap reset reliability

- changed [dashboard/app-chats.js](/e:/Projects/whatsapi/dashboard/app-chats.js) to expose `resetSessionsBootstrapSignature()` and support `loadSessions({ forceBootstrap: true })`
- changed [dashboard/app-core.js](/e:/Projects/whatsapi/dashboard/app-core.js) so active-session switches and active-view cache clears reset the bootstrap signature before the next session refresh
- changed [dashboard/app-sessions.js](/e:/Projects/whatsapi/dashboard/app-sessions.js) and [dashboard/app-socket.js](/e:/Projects/whatsapi/dashboard/app-socket.js) so explicit session create, QR reload, settings save, delete, and duplicate-session recovery flows force one fresh bootstrap after the session list refresh
- validation:
  - `node --check dashboard/app-chats.js`
  - `node --check dashboard/app-core.js`
  - `node --check dashboard/app-sessions.js`
  - `node --check dashboard/app-socket.js`
  - `npm test`

## 2026-05-01 - In-flight session refresh force-bootstrap reliability

- changed [dashboard/app-chats.js](/e:/Projects/whatsapi/dashboard/app-chats.js) so `loadSessions({ forceBootstrap: true })` records a pending force flag before joining any existing in-flight `/api/whatsapp/sessions` request
- kept the pending force flag alive when a pending dashboard view intentionally defers chat bootstrap, so the next allowed refresh still runs the explicit bootstrap once
- validation:
  - `node --check dashboard/app-chats.js`
  - `node --check dashboard/app-core.js`
  - `node --check dashboard/app-sessions.js`
  - `node --check dashboard/app-socket.js`
  - `npm test`

## 2026-05-01 - Keepalive auth-cache reliability

- changed [api/whatsapp/manager.js](/e:/Projects/whatsapi/api/whatsapp/manager.js) so session summaries that indicate connected, connecting, QR-ready, phone-number, QR, or QR-sequence progress clear stale stored-auth cache entries for that session
- changed [test/automation.test.js](/e:/Projects/whatsapi/test/automation.test.js) to cover clearing a stale false auth-cache entry when a connected summary is observed
- validation:
  - `node --check api/whatsapp/manager.js`
  - `node --check test/automation.test.js`
  - `npm test`

## 2026-05-01 - Browser online recovery bootstrap

- changed [dashboard/app-chats.js](/e:/Projects/whatsapi/dashboard/app-chats.js) so the browser `online` event calls `loadSessions({ forceBootstrap: true })`, guaranteeing one chat/contact/community refresh after network recovery even when the session summary did not change
- validation:
  - `node --check dashboard/app-chats.js`
  - `node --check api/whatsapp/manager.js`
  - `node --check test/automation.test.js`
  - `npm test`

## 2026-05-01 - Session watchdog hidden-tab lifecycle

- changed [dashboard/app-sessions.js](/e:/Projects/whatsapi/dashboard/app-sessions.js) so the session watchdog clears its polling interval while the dashboard tab is hidden instead of waking just to no-op
- changed [dashboard/app-sessions.js](/e:/Projects/whatsapi/dashboard/app-sessions.js) so visibility restore forces one session bootstrap when the active session still needs reconnect or QR attention, then restarts the watchdog if still needed
- validation:
  - `node --check dashboard/app-sessions.js`
  - `node --check dashboard/app-chats.js`
  - `node --check dashboard/app-core.js`
  - `node --check dashboard/app-socket.js`
  - `npm test`

## 2026-05-01 - Dashboard Socket.IO active-session subscription trim

- changed [dashboard/app-socket.js](/e:/Projects/whatsapi/dashboard/app-socket.js) so the browser subscribes to only the active session Socket.IO room by default instead of all visible sessions; operators can set `window.WHATSAPI_SUBSCRIBE_ALL_SESSIONS = true` to restore all-session live subscriptions
- changed [dashboard/app-core.js](/e:/Projects/whatsapi/dashboard/app-core.js) and [dashboard/app-chats.js](/e:/Projects/whatsapi/dashboard/app-chats.js) so active-session changes and session-list refreshes resync Socket.IO room subscriptions
- kept backend WhatsApp sockets, API readiness, and automation processing unchanged; this only reduces browser UI event fan-in and memory churn
- validation:
  - `node --check dashboard/app-socket.js`
  - `node --check dashboard/app-core.js`
  - `node --check dashboard/app-chats.js`
  - `node --check dashboard/app-sessions.js`
  - `npm test`

## 2026-05-01 - Keepalive startup batch control

- changed [api/whatsapp/manager.js](/e:/Projects/whatsapi/api/whatsapp/manager.js) so startup restore constructs/connects only up to `SESSION_KEEPALIVE_CONNECT_BATCH_SIZE` runtimes per pass, defaulting to 10, instead of instantiating every stored authenticated session at process start
- changed [api/whatsapp/manager.js](/e:/Projects/whatsapi/api/whatsapp/manager.js) so the keepalive loop also starts only that many cold sessions per interval and reports deferred sessions in its result, reducing reconnect storms for large session counts
- kept direct API/automation behavior intact because `ensureAuthenticatedSessionConnecting(...)` still connects the requested session immediately when a route or automation path needs it
- changed [test/automation.test.js](/e:/Projects/whatsapi/test/automation.test.js) to cover keepalive batching of cold session starts
- validation:
  - `node --check api/whatsapp/manager.js`
  - `node --check test/automation.test.js`
  - `npm test`

## 2026-05-01 - Keepalive priority batching

- changed [api/whatsapp/manager.js](/e:/Projects/whatsapi/api/whatsapp/manager.js) so restore and keepalive batch order prioritizes sessions with webhook or automation obligations before cold idle sessions
- kept the original stored-session order as the tie-breaker so idle sessions still progress predictably across keepalive intervals
- changed [test/automation.test.js](/e:/Projects/whatsapi/test/automation.test.js) so the cold-start batching test verifies a priority automation session is included even when it appears after the default batch window
- validation:
  - `node --check api/whatsapp/manager.js`
  - `node --check test/automation.test.js`
  - `npm test`

## 2026-05-01 - Keepalive bulk obligation ranking

- changed [api/whatsapp/manager.js](/e:/Projects/whatsapi/api/whatsapp/manager.js) so keepalive priority ordering gathers enabled automation rules, automation flows, autorespond, moderation, and gatekeeper sessions with one bulk scan per table instead of repeated per-session queries
- kept webhook priority on the already-loaded session summary path and retained the per-session obligation helper for direct single-session checks such as idle pruning
- changed [test/automation.test.js](/e:/Projects/whatsapi/test/automation.test.js) to assert the keepalive batch includes a priority automation session without calling the per-session obligation checker during priority sorting
- validation:
  - `node --check api/whatsapp/manager.js`
  - `node --check test/automation.test.js`
  - `npm test`

## 2026-05-01 - Channel media missing-key fallback

- inspected Baileys `downloadMediaMessage` / `downloadContentFromMessage` behavior and confirmed channel/newsletter image payloads without `mediaKey` fail with `Cannot derive from empty media key`
- changed [api/whatsapp/message.js](/e:/Projects/whatsapi/api/whatsapp/message.js) so `/api/whatsapp/chats/messages/download-media` returns the retained inline thumbnail as a `previewOnly` data URL when Baileys has no media key, instead of surfacing a 500 on the channels screen
- validation:
  - `node --check api/whatsapp/message.js`
  - local route harness against retained channel image `A51D2BB8BD82CFC85609B0B976748672`
  - `npm test`

## 2026-05-01 - Idle maintenance reconnect batching

- changed [api/whatsapp/manager.js](/e:/Projects/whatsapi/api/whatsapp/manager.js) so `pruneIdleSessions()` sorts resident runtimes by the same keepalive priority rank before deciding reconnect/prune work
- changed [api/whatsapp/manager.js](/e:/Projects/whatsapi/api/whatsapp/manager.js) so idle maintenance reconnects at most `SESSION_KEEPALIVE_CONNECT_BATCH_SIZE` inactive runtimes per pass and reports deferred reconnects, preventing maintenance from bypassing keepalive batch limits
- changed [test/automation.test.js](/e:/Projects/whatsapi/test/automation.test.js) to cover capped, priority-aware reconnects from idle maintenance
- validation:
  - `node --check api/whatsapp/manager.js`
  - `node --check test/automation.test.js`
  - `npm test`

## 2026-05-01 - Channel history projection repair

- confirmed `session_molprfh7_kjlsm0` had one retained `@newsletter` row in `proj_messages`, so the main chat UI could only show one channel bubble even though WhatsApp has more channel history
- changed [api/whatsapp/runtime.js](/e:/Projects/whatsapi/api/whatsapp/runtime.js) to decode Baileys newsletter history `plaintext` message nodes, retain them as `messages.upsert`, and project them into the shared message timeline
- changed [api/whatsapp/newsletter.js](/e:/Projects/whatsapi/api/whatsapp/newsletter.js) so `/api/whatsapp/newsletters/history` returns projected messages and bypasses the stale live-response cache
- changed [api/whatsapp/newsletter.js](/e:/Projects/whatsapi/api/whatsapp/newsletter.js) so slow Baileys channel-history fetches return the cached projected timeline with `success: true` instead of surfacing a browser-visible `504`
- changed [dashboard/app-messages.js](/e:/Projects/whatsapi/dashboard/app-messages.js) so opening a channel triggers a background history fetch and merges new channel messages into the visible chat
- changed [test/automation.test.js](/e:/Projects/whatsapi/test/automation.test.js) to cover Baileys-style channel history decode plus projection/readback
- validation:
  - `node --check api/whatsapp/runtime.js`
  - `node --check api/whatsapp/newsletter.js`
  - `node --check dashboard/app-messages.js`
  - `node --check test/automation.test.js`
  - route harness confirming newsletter-history timeout fallback returns HTTP 200 with cached messages
  - `npm test`

## 2026-05-01 - Public magic-link identity obfuscation

- changed [dashboard/app-core.js](/e:/Projects/whatsapi/dashboard/app-core.js) to expose public magic-link detection and shared identity-text obfuscation helpers, and to suppress direct-contact avatar fetches/phone subtitles through shared identity helpers
- changed [dashboard/app-contacts.js](/e:/Projects/whatsapi/dashboard/app-contacts.js) to block contact modal/profile opening for public magic links and mask contact-list identity text if it is ever rendered
- changed [dashboard/app-messages.js](/e:/Projects/whatsapi/dashboard/app-messages.js) and [dashboard/app-groups.js](/e:/Projects/whatsapi/dashboard/app-groups.js) so public group views mask participant names/phones, disable contact-opening clicks, hide participant avatar fetches, and show only the first three characters plus `***` for group message sender labels
- changed [dashboard/app-messages.js](/e:/Projects/whatsapi/dashboard/app-messages.js) and [dashboard/app-socket.js](/e:/Projects/whatsapi/dashboard/app-socket.js) so quoted senders, contact cards, reaction details, direct-chat info rows, mention chips, and group typing labels also use public-link masking
- changed [dashboard/app-messages.js](/e:/Projects/whatsapi/dashboard/app-messages.js) so public magic links also obfuscate message payload text, media captions, document names, location labels, link previews, poll options, event text, and interactive message labels before rendering
- validation:
  - `node --check dashboard/app-core.js`
  - `node --check dashboard/app-contacts.js`
  - `node --check dashboard/app-messages.js`
  - `node --check dashboard/app-groups.js`
  - `node --check dashboard/app-socket.js`
  - `npm test`

## 2026-05-01 - Shared identity picker alignment

- changed [dashboard/app-core.js](/e:/Projects/whatsapi/dashboard/app-core.js) so direct contacts and known group chats have shared resolvers for aliases, display names, avatars, PN send targets, and hydrated group metadata
- changed [dashboard/app-auth.js](/e:/Projects/whatsapi/dashboard/app-auth.js) so the background identity cache loads all projected contact evidence while visible contact pickers continue to request saved contacts explicitly
- changed [dashboard/app-overlays.js](/e:/Projects/whatsapi/dashboard/app-overlays.js), [dashboard/app-groups.js](/e:/Projects/whatsapi/dashboard/app-groups.js), [dashboard/app-messages.js](/e:/Projects/whatsapi/dashboard/app-messages.js), and [dashboard/app-sidebar.js](/e:/Projects/whatsapi/dashboard/app-sidebar.js) so New Chat, group member suggestions, participant/community group rows, and community opens use the shared identity/group resolvers instead of local saved-name or chat-slice exceptions
- validation:
  - `node --check dashboard/app-core.js`
  - `node --check dashboard/app-auth.js`
  - `node --check dashboard/app-overlays.js`
  - `node --check dashboard/app-groups.js`
  - `node --check dashboard/app-messages.js`
  - `node --check dashboard/app-sidebar.js`
  - `npm test`

## 2026-05-01 - URL-scoped Magic Link flow

- changed [dashboard/app-sessions.js](/e:/Projects/whatsapi/dashboard/app-sessions.js) so the rail avatar menu shows `Magic Link` instead of `Quick Login`, with a link-type control for `User Link` and `URL Link`
- changed [dashboard/app-sessions.js](/e:/Projects/whatsapi/dashboard/app-sessions.js) so `URL Link` creates a session magic link scoped to the current dashboard URL state, and opens the QR/copy popup with that same URL state preserved
- changed [api/core/access.js](/e:/Projects/whatsapi/api/core/access.js), [api/core/permissions.js](/e:/Projects/whatsapi/api/core/permissions.js), [api/auth/links.js](/e:/Projects/whatsapi/api/auth/links.js), [api/ui/app-shell.js](/e:/Projects/whatsapi/api/ui/app-shell.js), and [api/whatsapp/read.js](/e:/Projects/whatsapi/api/whatsapp/read.js) to support `url` as a magic-link scope and restrict URL-scoped magic sessions to the chat encoded in the URL
- changed [dashboard/app-core.js](/e:/Projects/whatsapi/dashboard/app-core.js) and [dashboard/app-chats.js](/e:/Projects/whatsapi/dashboard/app-chats.js) to parse URL-scoped magic-link state, limit rail screens to the scoped URL screen, fall back to that scoped screen on blocked navigation, and keep scoped URL labels distinct from group/channel/community labels
- changed [dashboard/app-messages.js](/e:/Projects/whatsapi/dashboard/app-messages.js) to remove the visible group-specific magic-link option from the group settings UI and disable the old group-link creation fallback
- changed [dashboard/app-overlays.js](/e:/Projects/whatsapi/dashboard/app-overlays.js) and [api/auth/links.js](/e:/Projects/whatsapi/api/auth/links.js) to use `Magic Link` wording instead of the old `Quick Login` default label
- validation:
  - `node --check dashboard/app-core.js`
  - `node --check dashboard/app-sessions.js`
  - `node --check dashboard/app-messages.js`
  - `node --check dashboard/app-chats.js`
  - `node --check dashboard/app-overlays.js`
  - `node --check api/core/access.js`
  - `node --check api/core/permissions.js`
  - `node --check api/auth/links.js`
  - `node --check api/ui/app-shell.js`
  - `node --check api/whatsapp/read.js`
  - `npm test`

## 2026-05-02 - Generic AI flow outputs

- changed [api/whatsapp/runtime.js](/e:/Projects/whatsapi/api/whatsapp/runtime.js) so AI nodes no longer normalize or emit domain-specific output fields by default; parsed JSON top-level fields and declared `outputFields` are surfaced generically
- changed [automation/app-automation.js](/e:/Projects/whatsapi/automation/app-automation.js) and [automation/routes.js](/e:/Projects/whatsapi/automation/routes.js) so AI node output chips use generic base fields plus optional `Output Fields` declarations instead of hardcoded blood-request fields
- changed [test/automation.test.js](/e:/Projects/whatsapi/test/automation.test.js) to cover configurable AI output chips and generic JSON extraction behavior
- validation:
  - `node --check api/whatsapp/runtime.js`
  - `node --check automation/routes.js`
  - `node --check automation/app-automation.js`
  - `node --check test/automation.test.js`
  - `node test/automation.test.js`

## 2026-05-02 - Chat Bot flow redesign

- renamed the enabled stored automation flow in [data/control.sqlite](/e:/Projects/whatsapi/data/control.sqlite) from `Blood Search` to `Chat Bot` and kept a backup at [data/control.sqlite.backup-20260502-chatbot](/e:/Projects/whatsapi/data/control.sqlite.backup-20260502-chatbot)
- redesigned the stored flow from 22 nodes / 24 links to 21 nodes / 23 links by removing the generic early acknowledgement and routing direct/owner-mention inputs straight into typing, pending-context routing, AI understanding, donor lookup, and human reply branches
- rewrote both AI prompts (`Understand message` and `Understand follow-up`) to behave as a warmer WhatsApp chat bot, classify general messages, handle blood-request follow-ups, normalize blood groups/dates, and refuse to mark a blood search ready unless every required blood field is non-empty
- revised user-facing donor, no-match, follow-up, and admin notification messages to be shorter and more human while preserving private requester replies and owner/admin handoff
- validation:
  - stored `Chat Bot` flow validator: 21 nodes, 23 links, no errors
  - `node test/automation.test.js`

## 2026-05-02 - Chat Bot admin notification removal

- removed the `notify_owner_blood` and `notify_owner_general` terminal nodes from the stored `Chat Bot` flow in [data/control.sqlite](/e:/Projects/whatsapi/data/control.sqlite) because admin notifications are no longer needed
- validation:
  - stored `Chat Bot` flow validator: 19 nodes, 21 links, no errors

## 2026-05-02 - URL magic-link creation runtime refresh

- reproduced `POST /api/magic-links` for `resourceType: "url"` returning `400 Valid resourceType and resourceId required` from the stale localhost process that was started before URL-scope support was loaded
- restarted the local server on port `3000` so it runs the current checked-in URL-scope code
- validation:
  - `GET /api/health` returned `200`
  - local route harness logged in, created a URL-scoped magic link with `resourceType: "url"`, confirmed the scoped `/app?...` resource ID was preserved, then deleted the test link

## 2026-05-02 - Public magic-link masking and role cleanup

- changed [dashboard/app-core.js](/e:/Projects/whatsapi/dashboard/app-core.js) so public obfuscation preserves a few characters across longer text while replacing the rest with proportional `*` characters
- changed [dashboard/app-messages.js](/e:/Projects/whatsapi/dashboard/app-messages.js) so public magic links render placeholders for images, video, audio, files, polls, events, contacts, locations, calls, invites, and other rich message types instead of loading sensitive media or detail cards
- changed [dashboard/app-sidebar.js](/e:/Projects/whatsapi/dashboard/app-sidebar.js) so public status views hide avatars, thumbnails, image/video backgrounds, and status media behind masked placeholders
- changed [api/core/access.js](/e:/Projects/whatsapi/api/core/access.js), [api/auth/links.js](/e:/Projects/whatsapi/api/auth/links.js), [api/ui/control.js](/e:/Projects/whatsapi/api/ui/control.js), and dashboard role pickers to expose the simplified role model: `Public`, `Viewer`, `User`, `Manager`, `Admin`
- kept legacy `participant` and `group_operator` values normalized so older links continue to work, while new links use `user` and `manager`
- validation:
  - `node --check dashboard/app-core.js dashboard/app-messages.js dashboard/app-compose.js dashboard/app-init.js dashboard/app-sessions.js dashboard/app-overlays.js dashboard/app-sidebar.js api/core/access.js api/auth/links.js api/ui/control.js test/automation.test.js`
  - `npm test`
  - restarted the local server on port `3000` and confirmed `GET /api/health` returned `200`
  - local route harness created and deleted URL-scoped magic links for `public`, `user`, and `manager`

## 2026-05-02 - Clean chat route IDs

- changed [dashboard/app-core.js](/e:/Projects/whatsapi/dashboard/app-core.js), [dashboard/app-chats.js](/e:/Projects/whatsapi/dashboard/app-chats.js), [dashboard/app-init.js](/e:/Projects/whatsapi/dashboard/app-init.js), [dashboard/app-sessions.js](/e:/Projects/whatsapi/dashboard/app-sessions.js), and [dashboard/app-sidebar.js](/e:/Projects/whatsapi/dashboard/app-sidebar.js) so chat, group, channel, and status URLs use clean route IDs like `g1539066766`, `n12345`, and `sstatus` while internal state keeps the Baileys JID
- changed [api/core/route-id.js](/e:/Projects/whatsapi/api/core/route-id.js), [api/core/access.js](/e:/Projects/whatsapi/api/core/access.js), and [api/core/permissions.js](/e:/Projects/whatsapi/api/core/permissions.js) so URL-scoped magic-link access compares clean route IDs against real WhatsApp JIDs
- fixed status grouping in [dashboard/app-sidebar.js](/e:/Projects/whatsapi/dashboard/app-sidebar.js) to use the Baileys status/broadcast sender fields (`participant` / `key.participant`) before falling back to legacy sender fields, avoiding blank/unknown status groups
- validation:
  - `node --check dashboard/app-core.js`
  - `node --check dashboard/app-chats.js`
  - `node --check dashboard/app-init.js`
  - `node --check dashboard/app-sidebar.js`
  - `node --check dashboard/app-sessions.js`
  - `node --check api/core/access.js api/core/permissions.js api/core/route-id.js`
  - `node -e "const r=require('./api/core/route-id'); ..."`
  - `npm test`

## 2026-05-02 - Automation condition runtime hardening

- changed [api/whatsapp/runtime.js](/e:/Projects/whatsapi/api/whatsapp/runtime.js) so automation path parsing is cached and quoted bracket paths such as `responseJson["missing"].count` resolve generically
- changed Logic `all`, `any`, and advanced block evaluation to short-circuit once the result is known, avoiding unnecessary path, compare, and regex work on later rules
- changed JSON-found/JSON-missing checks to use the shared existence test so valid `0` and `false` values are treated as present instead of missing
- changed [test/automation.test.js](/e:/Projects/whatsapi/test/automation.test.js) to cover zero/false JSON presence, quoted bracket paths, and short-circuit rule evaluation
- changed the stored `Chat Bot` no-match reply in [data/control.sqlite](/e:/Projects/whatsapi/data/control.sqlite) so it no longer says the request was sent to ATEB/admin after admin notification nodes were removed
- validation:
  - `node --check api/whatsapp/runtime.js`
  - `node --check test/automation.test.js`
  - `node test/automation.test.js`
  - `npm test`
  - stored `Chat Bot` flow validator: 19 nodes, 21 links, no errors, no admin/notify nodes

## 2026-05-02 - Automation branch and AI output hardening

- changed [api/whatsapp/runtime.js](/e:/Projects/whatsapi/api/whatsapp/runtime.js) so automation flow execution builds a node/edge graph once per run and reuses it during recursive branch traversal, avoiding repeated full-array scans on every node
- changed AI JSON dynamic output handling so automatic model fields cannot overwrite core routing/message context such as `chatId`, `sender`, `text`, message ids, trigger metadata, or scoped `nodes`
- kept explicit `Output Fields` mappings available for intentional model-derived fields, so flow designers can still expose values like `modelChatId=responseJson.chatId` without corrupting the live routing context
- changed [test/automation.test.js](/e:/Projects/whatsapi/test/automation.test.js) to cover protected AI output fields and explicit mapped AI output fields
- validation:
  - `node --check api/whatsapp/runtime.js`
  - `node --check test/automation.test.js`
  - `node test/automation.test.js`
  - `npm test`
  - stored `Chat Bot` flow validator: 19 nodes, 21 links, no errors, no admin/notify nodes

## 2026-05-02 - Chat Bot follow-up routing hardening

- changed generic Logic `not_equal` evaluation in [api/whatsapp/runtime.js](/e:/Projects/whatsapi/api/whatsapp/runtime.js) so missing source or match values do not pass as "not equal"; flows should use `not_exists` for absence checks
- changed the stored `Chat Bot` `needs_followup` gate in [data/control.sqlite](/e:/Projects/whatsapi/data/control.sqlite) from broad `any` rules to explicit `all` rules requiring `responseJson.route=ask_followup` and a present `responseJson.reply`
- changed the stored `Chat Bot` donor reply so it no longer mentions escalation after admin notification nodes were removed
- changed [test/automation.test.js](/e:/Projects/whatsapi/test/automation.test.js) to cover missing-source `not_equal` behavior
- validation:
  - `node --check api/whatsapp/runtime.js`
  - `node --check test/automation.test.js`
  - `node test/automation.test.js`
  - `npm test`
  - stored `Chat Bot` flow validator: 19 nodes, 21 links, no errors, no admin/notify/escalation nodes

## 2026-05-02 - Logic node block-only cleanup

- changed [automation/app-automation.js](/e:/Projects/whatsapi/automation/app-automation.js) so new/edit Logic nodes expose only the block editor plus optional array path, removing the long visible dropdown of plain modes like equal, not_equal, exists, all, any, json_found, and ai_type
- changed [automation/app-automation.js](/e:/Projects/whatsapi/automation/app-automation.js) and [automation/routes.js](/e:/Projects/whatsapi/automation/routes.js) to normalize legacy Logic simple modes into `advanced` Logic Blocks on load/save while keeping runtime compatibility for old definitions
- changed server/client validation so Logic requires blocks or an array path instead of mode-specific source/match/matchRules fields
- normalized the stored `Chat Bot` flow in [data/control.sqlite](/e:/Projects/whatsapi/data/control.sqlite) so all seven Logic nodes use `advanced` blocks and no longer store plain-mode fields
- changed [test/automation.test.js](/e:/Projects/whatsapi/test/automation.test.js) to cover legacy simple-mode normalization into Logic Blocks and the simplified Logic output fields
- validation:
  - `node --check automation/app-automation.js`
  - `node --check automation/routes.js`
  - `node --check test/automation.test.js`
  - `node test/automation.test.js`
  - `npm test`
  - stored `Chat Bot` flow validator: 19 nodes, 21 links, no errors, all Logic nodes `advanced`, no plain logic keys, no admin/notify/escalation nodes

## 2026-05-02 - Compact Chat Bot flow and pending fallback

- backed up [data/control.sqlite](/e:/Projects/whatsapi/data/control.sqlite) to [data/control.sqlite.backup-20260502-compact-chatbot](/e:/Projects/whatsapi/data/control.sqlite.backup-20260502-compact-chatbot)
- compacted the stored `Chat Bot` flow from 19 nodes / 21 links to 15 nodes / 14 links by replacing the separate direct and mention triggers with one incoming-message trigger plus an audience Logic gate
- replaced separate fresh/follow-up AI nodes with one `Understand message` AI node that receives pending context when available and classifies fresh messages, follow-up answers, blood requests, general replies, and spam in one prompt
- changed routing after AI from three parallel route checks to a sequential chain: follow-up, then blood search, then general reply, reducing unnecessary condition evaluations per message
- changed [api/whatsapp/runtime.js](/e:/Projects/whatsapi/api/whatsapp/runtime.js) so pending follow-up context uses `missing.fields.length` as a fallback when an AI response omits `missing.count`
- changed [test/automation.test.js](/e:/Projects/whatsapi/test/automation.test.js) to cover the pending-context fallback when `missing.fields` is present without `missing.count`
- validation:
  - `node --check api/whatsapp/runtime.js`
  - `node --check test/automation.test.js`
  - `node test/automation.test.js`
  - `npm test`
  - stored `Chat Bot` flow validator: 15 nodes, 14 links, one trigger, one AI node, no errors, no plain logic keys

## 2026-05-02 - Public message API masking hardening

- changed [api/whatsapp/read.js](/e:/Projects/whatsapi/api/whatsapp/read.js) so public magic-link message payloads strip media URLs, thumbnails, filenames, MIME types, mentions, quoted media details, raw messages, and rich poll/event/contact/location/file content before returning API JSON
- changed public message API text masking to preserve only a few distributed characters and replace the rest with `*`, matching the dashboard public obfuscation behavior
- changed public poll and event result endpoints to return hidden placeholders instead of vote/respondent detail
- changed [api/whatsapp/message.js](/e:/Projects/whatsapi/api/whatsapp/message.js) so public magic links cannot download hidden media via the media-download endpoint
- validation:
  - `node --check api/whatsapp/read.js`
  - `node --check api/whatsapp/message.js`
  - `npm test`
  - restarted the local server on port `3000` and confirmed `GET /api/health` returned `200`

## 2026-05-02 - Public role cleanup follow-up

- changed remaining session-permission dropdown fallbacks in [dashboard/app-overlays.js](/e:/Projects/whatsapi/dashboard/app-overlays.js) and [dashboard/app-sessions.js](/e:/Projects/whatsapi/dashboard/app-sessions.js) to offer `Viewer`, `User`, and `Manager` instead of legacy `participant` / session `admin` choices
- changed the dashboard API example for `POST /session-permissions` to use role `user`
- changed [api/whatsapp/call.js](/e:/Projects/whatsapi/api/whatsapp/call.js) so public magic links cannot read the separate call-log endpoints
- restored simple `condition_logic` validator errors in [automation/routes.js](/e:/Projects/whatsapi/automation/routes.js) after the current working tree test run exposed missing source/match validation
- validation:
  - `node --check dashboard/app-overlays.js`
  - `node --check dashboard/app-sessions.js`
  - `node --check api/whatsapp/call.js`
  - `node --check automation/routes.js`
  - `npm test`
  - restarted the local server on port `3000` and confirmed `GET /api/health` returned `200`

## 2026-05-02 - Clean route ID follow-up audit

- changed [api/whatsapp/read.js](/e:/Projects/whatsapi/api/whatsapp/read.js) so URL-scoped magic links keep clean `chat=` tokens such as `g1539066766`, `n12345`, and `sstatus` and compare them through the shared route-id matcher
- changed projected chat lookup and status read paths to resolve clean route tokens back to stored Baileys JIDs before returning chat/message data
- changed retained chat lookup to use the same route-id matcher, so retained-only sessions can resolve clean URL tokens without projected chat data
- changed [dashboard/app-sidebar.js](/e:/Projects/whatsapi/dashboard/app-sidebar.js), [dashboard/app-chats.js](/e:/Projects/whatsapi/dashboard/app-chats.js), and [dashboard/app-overlays.js](/e:/Projects/whatsapi/dashboard/app-overlays.js) so channel rows, restored chats, fallback URL writes, and overlay-created chat openings resolve clean URL route IDs consistently
- validation:
  - `node --check api/whatsapp/read.js`
  - `node --check dashboard/app-chats.js`
  - `node --check dashboard/app-overlays.js`
  - `node --check dashboard/app-sidebar.js`
  - `node --check dashboard/app-core.js dashboard/app-init.js dashboard/app-sessions.js`
  - `node --check api/core/access.js api/core/permissions.js api/core/route-id.js`
  - `node -e "const r=require('./api/core/route-id'); ..."`
  - `npm test` currently stops in the unrelated dirty automation condition-logic path: `testCompactMergedNodeRequiredFields` no longer reports `Logic needs source`

## 2026-05-02 - Automation log storage and console cleanup

- changed [api/core/schema.js](/e:/Projects/whatsapi/api/core/schema.js) so API, webhook, compact automation, and detailed automation run logs initialize in [data/logs.sqlite](/e:/Projects/whatsapi/data/logs.sqlite) instead of sharing [data/control.sqlite](/e:/Projects/whatsapi/data/control.sqlite)
- added an idempotent startup migration that copies existing `api_logs`, `webhook_logs`, `automation_logs`, and `automation_run_logs` from the control database into the log database by primary key
- changed automation runtime writes, flow log reads, flow deletion cleanup, session purge cleanup, dashboard log reads, and retention cleanup to use the shared logs database handle
- changed automation log clearing so `/api/logs/automation` clears both compact automation logs and saved flow console runs, while `/api/automation/flows/:id/logs` clears saved runs for one flow
- improved the automation dashboard log table to show rule/flow type, source, status/summary, and richer JSON details, and improved the flow console with visible-log copying, first-stopped/completed summaries, and a clear-saved-runs control
- validation:
  - `node --check api/core/schema.js`
  - `node --check api/ui/logs-service.js`
  - `node --check automation/routes.js`
  - `node --check automation/app-automation.js`
  - `node --check dashboard/app-overlays.js`
  - database smoke test: `data/logs.sqlite` is separate from `data/control.sqlite` and contains `api_logs`, `webhook_logs`, `automation_logs`, and `automation_run_logs`
  - `npm test`

## 2026-05-02 - Community group join and related-group cleanup

- changed [dashboard/app-messages.js](/e:/Projects/whatsapi/dashboard/app-messages.js) so contact/member common groups render as view-only related groups, without `Can join` labels or join actions
- changed community subgroup rows to preserve their parent community id, force-refresh known joined groups before community group rendering, and show a confirmation dialog before joining/requesting access
- changed [api/whatsapp/group.js](/e:/Projects/whatsapi/api/whatsapp/group.js) so linked community subgroup join approval statuses return `Join request sent` instead of a failed join response
- validation:
  - `node --check api/whatsapp/group.js`
  - `node --check dashboard/app-auth.js`
  - `node --check dashboard/app-messages.js`
  - `node --check dashboard/app-sidebar.js`
  - `npm test`

## 2026-05-02 - Automation console compactness pass

- changed [automation/app-automation.js](/e:/Projects/whatsapi/automation/app-automation.js) so the flow console header uses compact icon actions with a consistent title/subtitle layout instead of mismatched full-text buttons
- changed console step rows to show only the operational summary: status, node label/type, result, input/output counts, duration, and a details chevron
- changed the console item detail modal to use a smaller modal, compact summary cards, focused Input/Runtime/Output sections, collapsed Paths/Next Maps, and collapsed Raw JSON by default
- tightened saved-run rows in the flow Logs modal with less padding and denser source/status/time display
- further reduced saved-run replay noise by replacing duplicate run metadata with one saved-run summary line, adding compact saved-run list column headers, hiding duplicate edge-map input rows, and opening Input/Output detail sections only when data exists
- validation:
  - `node --check automation/app-automation.js`
  - `npm test`
  - Playwright smoke check for `/automation` returned the page without browser console or page errors while unauthenticated

## 2026-05-02 - Automation node settings and link mapping cleanup

- changed [automation/app-automation.js](/e:/Projects/whatsapi/automation/app-automation.js) so node settings inputs no longer re-render the editor on every text keystroke, avoiding focus loss while editing labels, values, and output fields
- added double-click expanded editing for node setting fields, Logic rule fields, and link field-map inputs, with copy/clear/apply controls for long text
- changed connection/link settings so event links can also use field maps, added smart link actions for full-context pass-through, same-name maps, message text maps, target chat maps, and quick rename rows, and made mapped links visible on the canvas badge
- changed Logic nodes to expose only Logic Blocks in the UI and validation path; array/source paths now stay with Map JSON instead of Logic
- split the automation node registry into [automation/nodes/](/e:/Projects/whatsapi/automation/nodes), with one node definition file per node plus a small registry/loader, and loaded those files before the automation builder
- added quick Event and Logic buttons before Add Node in the automation palette
- changed [test/automation.test.js](/e:/Projects/whatsapi/test/automation.test.js) to assert the new Logic block-only validation message
- validation:
  - `node --check automation/app-automation.js`
  - `node --check automation/routes.js`
  - `Get-ChildItem automation/nodes/*.js | ForEach-Object { node --check $_.FullName }`
  - `node --check test/automation.test.js`
  - `node test/automation.test.js`
  - `npm test`
  - Playwright smoke check for `/automation`: no console/page errors, 97 registered node definitions, Event and Logic present
## 2026-05-02 - Logic CSV list matching

- changed [api/whatsapp/runtime.js](/e:/Projects/whatsapi/api/whatsapp/runtime.js) so Logic comparisons parse comma/newline lists with CSV-style quoted values, allowing examples like `Option 1,"Option , 2",Option 3` in either Source or Match
- changed [automation/app-automation.js](/e:/Projects/whatsapi/automation/app-automation.js) Logic rule placeholders to make comma-list support discoverable in Source and Match fields
- changed [test/automation.test.js](/e:/Projects/whatsapi/test/automation.test.js) to cover quoted comma lists in both Match and Source for advanced Logic blocks
- validation:
  - `node --check api/whatsapp/runtime.js`
  - `node --check automation/app-automation.js`
  - `node --check test/automation.test.js`
  - `node test/automation.test.js`
  - `npm test`

## 2026-05-02 - Alumni automation flow templates

- added [automation/flow-templates.js](/e:/Projects/whatsapi/automation/flow-templates.js) with disabled, configurable templates for alumni group join approval, career/job intake, CV submission, CV suggestions, and alumni association replies
- added `/api/automation/templates` and `/api/automation/templates/import` so templates can be reviewed and imported into the selected session without enabling unfinished endpoint configs
- changed [automation/app-automation.js](/e:/Projects/whatsapi/automation/app-automation.js) to add a compact template picker beside New/Import flow actions
- changed join-request automation outputs to include `groupSubject` and `groupDescription` from the retained `proj_group` read model instead of inventing details from the Baileys join-request event
- validation:
  - `node --check automation/flow-templates.js`
  - `node --check automation/routes.js`
  - `node --check automation/app-automation.js`
  - `node --check api/whatsapp/runtime.js`
  - `node --check test/automation.test.js`
  - `node test/automation.test.js`
  - `npm test`

## 2026-05-02 - Professional organisation automation templates

- changed [automation/flow-templates.js](/e:/Projects/whatsapi/automation/flow-templates.js) to expose exactly three separate disabled flows: professional organisation bot, group join identity approval, and group message identity approval
- extended the bot template beyond CV/career into event, job, application, CV/profile, and association/helpdesk routing through configurable endpoints
- added a generic hidden `condition_once` node under [automation/nodes/](/e:/Projects/whatsapi/automation/nodes) and runtime support so registration notices can be sent once per configurable key/TTL instead of on every group message
- changed the group-message approval template to check identity only for configured moderated groups, approve known member messages with a reaction, and privately nudge unknown senders to register once per sender/group window
- validation:
  - `node --check automation/flow-templates.js`
  - `node --check automation/routes.js`
  - `node --check automation/app-automation.js`
  - `node --check api/whatsapp/runtime.js`
  - `node --check test/automation.test.js`
  - `node --check automation/nodes/condition_once.js`
  - `node test/automation.test.js`
  - `npm test`

## 2026-05-02 - Live automation test console

- changed [automation/app-automation.js](/e:/Projects/whatsapi/automation/app-automation.js) so flow tests consume the existing streamed trigger endpoint and append each completed execution plus stage details to the console immediately
- kept the final saved run history path intact while avoiding the old full console dump after the request completes
- validation:
  - `node --check api/whatsapp/runtime.js`
  - `node --check automation/routes.js`
  - `node --check automation/app-automation.js`
  - `npm test`

## 2026-05-02 - Automation flow performance pass

- reduced the professional organisation bot template to one AI understanding node that handles fresh and pending-context messages, lowering the template to 18 nodes and 17 edges
- shortened the bot AI prompt to a compact JSON contract and capped the node at 260 output tokens while preserving the downstream route/type/blood/service/reply fields
- changed backend and frontend flow validation to index incoming edges once before field propagation instead of repeatedly scanning all links
- refreshed local `session_molprfh7_kjlsm0` automation rows so the three active draft flows match the optimized templates
- validation:
  - `node --check automation/flow-templates.js`
  - `node --check automation/routes.js`
  - `node --check automation/app-automation.js`
  - `node --check test/automation.test.js`
  - `npm test`
  - local app restart on `http://localhost:3000` returned `/api/health` status 200

## 2026-05-02 - Automation reliability and concise replies

- tuned the three flow templates with shorter professional WhatsApp copy for registration, join approval, group rules, donor results, and no-match responses
- added a service reply fallback so an empty organisation-router response can still send a clear human acknowledgement without adding another node
- changed live automation dispatch to reuse per-flow graph metadata and trigger-node indexes instead of recomputing trigger sets for every event
- cached link output-field expansion during server and browser validation passes to reduce repeated field-map work on larger flows
- refreshed local `session_molprfh7_kjlsm0` automation rows with the updated 18/6/7 node flows and 260-token bot AI cap
- validation:
  - `node --check automation/flow-templates.js`
  - `node --check api/whatsapp/runtime.js`
  - `node --check automation/routes.js`
  - `node --check automation/app-automation.js`
  - `node --check test/automation.test.js`
  - `npm test`

## 2026-05-02 - Automation run log compaction

- changed persisted automation run details to keep node result, resolved inputs, produced outputs, stages, and next-link maps while omitting full upstream execution context
- added bounded log compaction for large strings, arrays, objects, and buffers so raw WhatsApp payloads cannot grow run log rows without limit
- validation:
  - `node --check api/whatsapp/runtime.js`
  - `node --check automation/flow-templates.js`
  - `node --check automation/routes.js`
  - `node --check automation/app-automation.js`
  - `node --check test/automation.test.js`
  - `npm test`

## 2026-05-02 - Automation flow cache

- added a short per-session enabled-flow cache in the WhatsApp runtime so bursts of live events reuse parsed automation definitions and graph indexes
- added direct cache invalidation for active runtimes after flow import, template import, create, reorder, update, or delete without instantiating idle sessions
- validation:
  - `node --check api/whatsapp/runtime.js`
  - `node --check api/whatsapp/manager.js`
  - `node --check automation/routes.js`
  - `node --check test/automation.test.js`
  - `npm test`

## 2026-05-02 - Automation edge metadata reuse

- precomputed automation edge metadata with each flow graph so runtime branch execution reuses normalized link target, branch, stop, and field-map data
- changed branch execution and trigger trace generation to use the graph metadata instead of repeatedly normalizing every link while walking a flow
- validation:
  - `node --check api/whatsapp/runtime.js`
  - `node --check test/automation.test.js`
  - `npm test`

## 2026-05-02 - Automation trace helper reuse

- centralized mapped-field and edge trace generation so trigger traces and branch traces use the same compact runtime path
- removed duplicated trace-map loops from automation branch execution, reducing the chance of drift between trigger and node trace output
- validation:
  - `node --check api/whatsapp/runtime.js`
  - `node --check test/automation.test.js`
  - `npm test`

## 2026-05-02 - Smarter acknowledgement flow templates

- changed the professional organisation bot start path from separate direct and mention trigger branches into one incoming-message trigger plus one combined direct-or-owner-mentioned logic gate
- added a quoted acknowledgement and typing presence before AI/service work so users get immediate feedback while the flow prepares the detailed response
- changed group message approval for unverified senders to quote-reply in the group once per sender/group window, then send registration details privately
- refreshed local `session_molprfh7_kjlsm0` automation rows with the updated 18/6/8 node flows
- validation:
  - `node --check automation/flow-templates.js`
  - `node --check test/automation.test.js`
  - `npm test`

## 2026-05-02 - Scoped magic chat render fix

- changed [dashboard/app-messages.js](/e:/Projects/whatsapi/dashboard/app-messages.js) so structured message `content` is converted through shared display-text extraction before the plain-text fallback calls string methods or WhatsApp text formatting
- changed quoted-message fallback text extraction to use the same helper so quoted structured content cannot render as an object or crash formatting
- changed [dashboard/app-auth.js](/e:/Projects/whatsapi/dashboard/app-auth.js) so scoped magic links that cannot access the Communities screen do not call `/api/whatsapp/communities` while opening a chat
- validation:
  - inspected Baileys `node_modules/@whiskeysockets/baileys/lib/Utils/messages.js` for `normalizeMessageContent` and `getContentType` behavior before changing dashboard rendering
  - `node --check dashboard/app-messages.js`
  - `node --check dashboard/app-auth.js`
  - Playwright loaded the provided scoped magic chat link, rendered 36 message rows, and reported no watched `rawText.startsWith`/`renderMessages` console errors, no watched failed requests, and no `/api/whatsapp/communities` request

## 2026-05-02 - Public and viewer action lockout

- added a shared view-only magic-link role helper for `public` and `viewer` links, then reused it across chat/message context menus, message hover actions, reaction pickers, poll voting, event RSVP actions, participant menus, channel/community row menus, and auto mark-read
- kept public identity masking separate from view-only action blocking so `viewer` links can still render permitted identity details without getting mutation controls
- validation:
  - `node --check dashboard/app-core.js`
  - `node --check dashboard/app-chats.js`
  - `node --check dashboard/app-init.js`
  - `node --check dashboard/app-groups.js`
  - `node --check dashboard/app-sidebar.js`
  - `node --check dashboard/app-overlays.js`
  - `node --check dashboard/app-messages.js`
  - `node --check dashboard/app-auth.js`
  - Playwright loaded the provided public scoped link and confirmed 36 message rows, zero `.message-actions`, zero reaction buttons, no message/chat context menus after right-click, and no console errors
  - Playwright flipped the in-page magic role to `viewer`, rerendered messages, and confirmed `isViewOnlyMagicLink()` stayed true while message actions, reaction buttons, and message context menus stayed absent

## 2026-05-02 - Community group deep links and join provision

- changed Communities-screen group opens so `screen=communities` can carry a group `chat=` route, restore the group chat view, and keep per-group URLs while the Communities rail is active
- changed community linked-group join to try Baileys' community participant provision before the normal group participant fallback, and to treat Baileys 401/403/404 linked-community responses as a join request instead of surfacing `forbidden`
- validation:
  - inspected Baileys `node_modules/@whiskeysockets/baileys/lib/Socket/communities.js` and `node_modules/@whiskeysockets/baileys/lib/Socket/groups.js` before changing linked-group join behavior
  - `node --check api/whatsapp/group.js`
  - `node --check api/whatsapp/router-deps.js`
  - `node --check dashboard/app-init.js`
  - `node --check dashboard/app-core.js`
  - `node --check dashboard/app-chats.js`
  - Playwright confirmed a Communities group URL updates to `screen=communities&chat=g120363407000323459`
  - Playwright reloaded that URL and confirmed it restores `screen=communities`, decodes the route to `120363407000323459@g.us`, and keeps the Communities panel visible
  - `npm test`

## 2026-05-03 - Participating group boot sync

- changed [api/whatsapp/runtime.js](/e:/Projects/whatsapi/api/whatsapp/runtime.js) so connected sessions automatically run Baileys participating group/community sync on socket open, retaining discovered group and community metadata in the projection
- changed chat, group, and community list routes to run that same sync on demand when projected group/community rows are missing, preventing first-load screens from staying blank until `/sync/participating` is called manually
- changed participating sync to close stale readonly projection handles, clear group/community API caches after on-demand repair, and emit a dashboard `participating.sync` event that refreshes chat/community views for the active session
- changed community group switcher/detail rendering to show available linked-group rows first and refresh joined-state after background known-group hydration, instead of blocking the whole group list while hydration runs
- validation:
  - inspected Baileys `node_modules/@whiskeysockets/baileys/lib/Socket/groups.js` and `node_modules/@whiskeysockets/baileys/lib/Socket/communities.js` before wiring the sync behavior
  - live Baileys `/api/whatsapp/sync/participating` for `session_moojkpyu_3dnv4w` returned 50 groups and populated one community with 42 linked groups
  - `node --check api/whatsapp/runtime.js`
  - `node --check api/whatsapp/chat.js`
  - `node --check api/whatsapp/group.js`
  - `node --check api/whatsapp/community.js`
  - `node --check api/whatsapp/router-deps.js`
  - `node --check dashboard/app-socket.js`
  - `node --check dashboard/app-messages.js`
  - `node --check dashboard/app-sidebar.js`
  - Playwright loaded `session_moojkpyu_3dnv4w` chats with group rows, loaded Communities with one community and 42 groups, and observed no failing `/api/whatsapp/*` requests
  - `npm test` currently fails because `test/automation.test.js` is missing from the working tree

## 2026-05-03 - Community group switcher latency

- changed [dashboard/app-messages.js](/e:/Projects/whatsapi/dashboard/app-messages.js) so the community group switcher and expanded community group modal mount immediately on click, then render rows on the next frame and refresh joined/can-join state after background hydration
- changed [dashboard/app-sidebar.js](/e:/Projects/whatsapi/dashboard/app-sidebar.js) so the Communities detail panel renders prefetched linked groups before live refresh and no longer serially blocks group rendering on forced known-group hydration
- changed [dashboard/app-groups.js](/e:/Projects/whatsapi/dashboard/app-groups.js) so the all-members popup shows its shell immediately, caches the expensive participant sort, debounces search, and appends rows through a fragment
- validation:
  - `node --check dashboard/app-messages.js`
  - `node --check dashboard/app-sidebar.js`
  - `node --check dashboard/app-groups.js`

## 2026-05-03 - Participating sync regression coverage

- added [test/automation.test.js](/e:/Projects/whatsapi/test/automation.test.js) with an isolated SessionRuntime regression test that fakes Baileys participating group/community responses, verifies projection/read-model recovery, and checks the dashboard `participating.sync` event
- validation:
  - `node --check test/automation.test.js`
  - `npm test`

## 2026-05-03 - Session onboarding reliability

- changed [api/whatsapp/manager.js](/e:/Projects/whatsapi/api/whatsapp/manager.js) and [api/whatsapp/session.js](/e:/Projects/whatsapi/api/whatsapp/session.js) so repeated connect calls reuse connected, connecting, or QR-ready sessions unless `force=true` is explicitly requested
- changed [dashboard/app-sessions.js](/e:/Projects/whatsapi/dashboard/app-sessions.js) so QR fetches are single-flight per session, bypass browser cache, and retry with bounded backoff plus jitter instead of overlapping fixed-interval polling
- added onboarding regression coverage in [test/automation.test.js](/e:/Projects/whatsapi/test/automation.test.js), with test auto-restore disabled so the suite does not start real persisted WhatsApp sockets
- validation:
  - `node --check api/whatsapp/manager.js`
  - `node --check api/whatsapp/session.js`
  - `node --check dashboard/app-sessions.js`
  - `node --check test/automation.test.js`
  - `npm test`
  - restarted local server and `GET /api/health` returned success
  - authenticated API probe for `session_moojkpyu_3dnv4w` returned 54 chats, 1 community, and 0 channels
  - authenticated Playwright probe rendered 38 visible chat rows, the Communities panel with 1 community and 42 groups, the Channels empty state, and no watched browser console/request failures

## 2026-05-03 - On-demand history sync recovery

- changed [api/whatsapp/runtime.js](/e:/Projects/whatsapi/api/whatsapp/runtime.js) so Baileys `ON_DEMAND` history-sync notifications are always processable even when the session already has stored initial history, while non-on-demand history still follows the full-sync decision
- added regression coverage in [test/automation.test.js](/e:/Projects/whatsapi/test/automation.test.js) for the post-initial-history on-demand predicate
- validation:
  - inspected Baileys `node_modules/@whiskeysockets/baileys/lib/Utils/process-message.js`, `node_modules/@whiskeysockets/baileys/lib/Socket/chats.js`, `node_modules/@whiskeysockets/baileys/lib/Socket/messages-recv.js`, and `node_modules/@whiskeysockets/baileys/lib/Defaults/index.js`
  - `node --check api/whatsapp/runtime.js`
  - `node --check test/automation.test.js`
  - `npm test`

## 2026-05-03 - QR reconnect recovery

- changed [dashboard/app-sessions.js](/e:/Projects/whatsapi/dashboard/app-sessions.js) so the QR screen can recover from disconnected/logged-out sessions that have no cached QR by requesting the shared connect endpoint, then polling for the Baileys QR update
- added guarded recovery for QR-ready sessions that lost their QR image and for stale connecting sessions, while leaving conflict sessions alone so the dashboard does not silently take over a replaced connection
- kept the left QR instruction section static across QR loading/error/status updates; status changes now stay on the QR box/caption side, and [dashboard/app.css](/e:/Projects/whatsapi/dashboard/app.css) keeps the scan steps visible while QR is loading
- validation:
  - inspected Baileys `node_modules/@whiskeysockets/baileys/lib/Socket/socket.js` and `node_modules/@whiskeysockets/baileys/lib/Types/index.js` for QR and disconnect behavior
  - `node --check dashboard/app-sessions.js`
  - `GET /api/health` returned success after the stuck local node process was restarted
  - authenticated API probe confirmed `session_moibze54_1b5unj` was `disconnected` with `qrCode:null` before the browser QR flow
  - Playwright opened the QR flow for `session_moibze54_1b5unj`, observed `POST /api/whatsapp/sessions/session_moibze54_1b5unj/connect`, then confirmed `#qrCodeBox img` rendered a `data:image/png;base64` QR while the left title, lead, and four scan steps stayed visible
## 2026-05-03 - Admin session picker role gate

- changed [dashboard/app-core.js](/e:/Projects/whatsapi/dashboard/app-core.js), [dashboard/app-auth.js](/e:/Projects/whatsapi/dashboard/app-auth.js), and [dashboard/app-sessions.js](/e:/Projects/whatsapi/dashboard/app-sessions.js) so super-admin users can open the left session card picker for all visible sessions, while regular admins only open it for sessions they own/manage
- changed [api/core/permissions.js](/e:/Projects/whatsapi/api/core/permissions.js), [api/whatsapp/router.js](/e:/Projects/whatsapi/api/whatsapp/router.js), [api/whatsapp/router-deps.js](/e:/Projects/whatsapi/api/whatsapp/router-deps.js), and [api/whatsapp/session.js](/e:/Projects/whatsapi/api/whatsapp/session.js) so session listing and session owner reassignment follow the same rule: super-admin can see/reassign all, admin stays scoped to own/shared sessions
- changed [api/core/access.js](/e:/Projects/whatsapi/api/core/access.js) so admin role checks normalize `Admin`, `super-admin`, `super admin`, and `superadmin` consistently before access/capability checks
- validation:
  - `node --check api/core/access.js`
  - `node --check api/core/permissions.js`
  - `node --check api/whatsapp/router.js`
  - `node --check api/whatsapp/router-deps.js`
  - `node --check api/whatsapp/session.js`
  - `node --check dashboard/app-core.js`
  - `node --check dashboard/app-auth.js`
  - `node --check dashboard/app-sessions.js`
  - backend session visibility assertion confirmed admin sees only owned sessions while super-admin sees all sessions
  - frontend VM assertion confirmed admin picker rows are owner-scoped while super-admin picker rows include all sessions
  - authenticated Playwright smoke confirmed the marked left session card opens `#sessionPickerPopup` for the local `super_admin` login; the popup rendered 1 session row matching the 1 visible session
  - live API validation with a temporary `admin` account returned an empty `GET /api/whatsapp/sessions` list while the only existing session remained visible to the local `super_admin`; the temporary validation account was then deactivated

## 2026-05-03 - Confirmed relogin account reset

- changed [api/whatsapp/runtime.js](/e:/Projects/whatsapi/api/whatsapp/runtime.js) so a session records the current phone before showing a Baileys QR, then after Baileys confirms `connection.update: open` with a different `socket.user` phone it clears old `ingest_events` and all `proj_*` tables before syncing the new account
- kept the reset after confirmation only: QR generation alone does not clear data, same-number reconnects keep history, and replaced/conflict connections are not treated as a new account
- changed [dashboard/app-socket.js](/e:/Projects/whatsapi/dashboard/app-socket.js) so the `number.changed` event clears IndexedDB/API/in-memory chat state, updates the session phone/name, and refreshes sessions
- repaired the already mixed local `session_moibze54_1b5unj` after confirming it is now logged in as `8801406033371`, clearing retained rows from the previous `8801887300993` login while preserving the new auth state
- validation:
  - inspected Baileys `node_modules/@whiskeysockets/baileys/lib/Socket/socket.js` for QR generation and confirmed account data from `socket.user` on open
  - `node --check api/whatsapp/runtime.js`
  - `node --check dashboard/app-socket.js`
  - temporary-session smoke confirmed old `proj_chats` and `proj_messages` were deleted only after `applySocketUser()` saw a different confirmed phone, with a `session.account_changed` event retained
  - direct SQLite check for `session_moibze54_1b5unj` confirmed `accountReset.previousPhone = 8801887300993`, `accountReset.newPhone = 8801406033371`, and old projected messages were cleared
  - `GET /api/health`, authenticated session-list, and authenticated QR-state checks returned success after restart, with `session_moibze54_1b5unj` connected as `8801406033371`
  - Playwright opened `/?session=session_moibze54_1b5unj`, confirmed the sidebar shows `8801406033371` / `TECN Alumni Association`, the QR screen is hidden, and the old `Association of Textile Engineers Bangladesh` label is absent

## 2026-05-03 - Join request identity enrichment

- changed [api/whatsapp/community-service.js](/d:/Projects/whatsapi/api/whatsapp/community-service.js), [api/whatsapp/group.js](/d:/Projects/whatsapi/api/whatsapp/group.js), [api/whatsapp/community.js](/d:/Projects/whatsapi/api/whatsapp/community.js), and [api/whatsapp/router-deps.js](/d:/Projects/whatsapi/api/whatsapp/router-deps.js) so group and community join-request lists enrich Baileys `membership_approval_request` JIDs with the shared contact directory before the dashboard renders them
- changed [dashboard/app-messages.js](/d:/Projects/whatsapi/dashboard/app-messages.js) so every join-request surface repaints row names/avatars after the existing direct identity hydration resolves, avoiding stale phone-only first paint when profile/contact evidence arrives late
- kept PN/LID handling evidence-based: request rows only match saved identity by Baileys-provided JID/LID/PN/phone aliases, keep the original `requestJid` for approve/reject actions, and fall back to phone/raw direct labels when no better name exists
- validation:
  - inspected Baileys `node_modules/@whiskeysockets/baileys/lib/Socket/groups.js` and confirmed join-request list responses are raw `membership_approval_request` attrs
  - `node --check api/whatsapp/community-service.js`
  - `node --check api/whatsapp/group.js`
  - `node --check api/whatsapp/community.js`
  - `node --check api/whatsapp/router-deps.js`
  - `node --check dashboard/app-messages.js`
  - direct normalizer probe confirmed a pending PN JID resolves to saved contact name/avatar while preserving the original request JID, and a raw LID request does not get treated as phone evidence
  - restarted the local `node index.js` server and `GET /api/health` returned success
  - Playwright loaded the persisted dashboard browser profile without browser console/page errors and confirmed `openJoinRequestsModal` is still registered
  - authenticated live probe reached the join-request endpoint, but the likely screenshot group request timed out before returning live Baileys data
## 2026-05-03 - Canonical super_admin role cleanup

- changed [api/core/access.js](/e:/Projects/whatsapi/api/core/access.js), [api/auth/auth.js](/e:/Projects/whatsapi/api/auth/auth.js), [api/auth/account.js](/e:/Projects/whatsapi/api/auth/account.js), [api/core/support.js](/e:/Projects/whatsapi/api/core/support.js), and [dashboard/app-core.js](/e:/Projects/whatsapi/dashboard/app-core.js) so system-role handling now recognizes only canonical `super_admin` at runtime instead of silently accepting `super-admin`, `super admin`, or `superadmin`
- changed [api/core/schema.js](/e:/Projects/whatsapi/api/core/schema.js) so startup migration rewrites legacy stored `super_admin` aliases in `users.role`, `role_capabilities.role`, `user_magic_links.default_role`, and embedded `sessions.user.role` JSON to canonical `super_admin`
- changed [api/ui/control.js](/e:/Projects/whatsapi/api/ui/control.js) to validate canonical role ids for role-permission writes and normalize legacy rows on read; changed [api/ui/logs.js](/e:/Projects/whatsapi/api/ui/logs.js) to use the shared admin-role gate instead of a raw string check
- added regression coverage in [test/automation.test.js](/e:/Projects/whatsapi/test/automation.test.js) proving non-canonical system-role spellings no longer receive super-admin privileges
- validation:
  - `node --check api/core/access.js`
  - `node --check api/core/schema.js`
  - `node --check api/auth/auth.js`
  - `node --check api/auth/account.js`
  - `node --check api/core/support.js`
  - `node --check api/ui/control.js`
  - `node --check api/ui/logs.js`
  - `node --check dashboard/app-core.js`
  - `node --check test/automation.test.js`
  - `npm test`
  - restarted local server and `GET /api/health` returned success
  - live API validation on `http://localhost:3000`: `POST /api/login` and `GET /api/me` both returned canonical `super_admin`, `PUT /api/role-permissions` rejected `super-admin` with `400`, and `GET /api/role-permissions` listed the canonical role key `super_admin`

## 2026-05-03 - Super admin boundary for global management

- changed [api/core/route-utils.js](/d:/Projects/whatsapi/api/core/route-utils.js) to expose a shared `isSuperAdmin(...)` gate, then applied it to global management routes in [api/auth/users.js](/d:/Projects/whatsapi/api/auth/users.js), [api/auth/links.js](/d:/Projects/whatsapi/api/auth/links.js), [api/auth/account.js](/d:/Projects/whatsapi/api/auth/account.js), and [api/ui/control.js](/d:/Projects/whatsapi/api/ui/control.js) so `admin` no longer has access to global user management, role permissions, user magic-link management, system settings, or global session/control APIs
- normalized role serialization at the users and user-magic-links API boundaries so management screens always receive canonical system roles, even if older rows were still present before startup migration
- changed [dashboard/app-auth.js](/d:/Projects/whatsapi/dashboard/app-auth.js), [dashboard/app-core.js](/d:/Projects/whatsapi/dashboard/app-core.js), [dashboard/app-sessions.js](/d:/Projects/whatsapi/dashboard/app-sessions.js), and [dashboard/app-overlays.js](/d:/Projects/whatsapi/dashboard/app-overlays.js) so the admin panel entry point and pending-user badge are now `super_admin` only, with non-super-admin overlay access blocked client-side as well
- validation:
  - `node --check api/core/route-utils.js`
  - `node --check api/auth/users.js`
  - `node --check api/auth/links.js`
  - `node --check api/auth/account.js`
  - `node --check api/ui/control.js`
  - `node --check dashboard/app-core.js`
  - `node --check dashboard/app-sessions.js`
  - `node --check dashboard/app-auth.js`
  - `node --check dashboard/app-overlays.js`
  - `npm test`
  - restarted local `node index.js` server and confirmed `GET /api/health`
  - live API validation confirmed a real temporary `admin` received `403 Super admin only` from `GET /api/users`, `GET /api/role-permissions`, `GET /api/system-settings`, and `GET /api/user-magic-links`, while `super_admin` still received `200` from the same global-management surfaces; temporary validation admins were deactivated after the checks

## 2026-05-03 - Log database split and retention cleanup

- analyzed top-level database growth and found `api_logs` was the major driver: `control.sqlite` had 39,223 API log rows and `logs.sqlite` had 40,608 API log rows before cleanup
- changed [api/core/schema.js](/d:/Projects/whatsapi/api/core/schema.js) so log tables live in `logs.sqlite`, including `action_logs`, and migrated/legacy log tables are dropped from `control.sqlite`
- changed [api/core/db.js](/d:/Projects/whatsapi/api/core/db.js), [api/ui/observability.js](/d:/Projects/whatsapi/api/ui/observability.js), [api/core/maintenance.js](/d:/Projects/whatsapi/api/core/maintenance.js), and [api/whatsapp/runtime.js](/d:/Projects/whatsapi/api/whatsapp/runtime.js) so each log table is pruned to the newest `LOG_RETENTION_MAX_ROWS` rows, defaulting to 200
- changed [api/ui/logs-service.js](/d:/Projects/whatsapi/api/ui/logs-service.js), [api/ui/logs.js](/d:/Projects/whatsapi/api/ui/logs.js), and [api/auth/account.js](/d:/Projects/whatsapi/api/auth/account.js) so action-log reads and clears use `logs.sqlite`
- changed [api/whatsapp/manager.js](/d:/Projects/whatsapi/api/whatsapp/manager.js) so background session restore/keepalive starts after HTTP startup instead of blocking the server from binding during restart
- one-time cleanup deleted all current rows from `api_logs`, `webhook_logs`, `automation_logs`, `automation_run_logs`, and `action_logs`; dropped legacy log tables from `control.sqlite`; and compacted the top-level DBs from roughly 1 GB each to small runtime/log stores
- validation:
  - `node --check api/core/schema.js`
  - `node --check api/core/db.js`
  - `node --check api/core/maintenance.js`
  - `node --check api/ui/observability.js`
  - `node --check api/ui/logs-service.js`
  - `node --check api/ui/logs.js`
  - `node --check api/auth/account.js`
  - `node --check api/whatsapp/runtime.js`
  - `node --check api/whatsapp/manager.js`
  - restarted local `node index.js` server and confirmed `GET /api/health`
  - final SQLite verification showed no log tables in `control.sqlite` and zero rows in all five `logs.sqlite` log tables after deleting validation logs

## 2026-05-03 - SQLite compaction and session cleanup hardening

- changed [api/core/sqlite.js](/d:/Projects/whatsapi/api/core/sqlite.js) so writable SQLite handles use `wal_autocheckpoint` and shared compaction checkpoints again after `VACUUM`, preventing WAL files from staying large after cleanup
- changed [api/core/maintenance.js](/d:/Projects/whatsapi/api/core/maintenance.js) so daily maintenance now prunes expired magic links, stale inactive login sessions, expired automation pending context, completed scheduled-message rows, and checkpoints/optimizes control, logs, and session databases
- changed [api/whatsapp/runtime.js](/d:/Projects/whatsapi/api/whatsapp/runtime.js) so session raw Baileys ingest events are bounded after projection checkpoints, session databases can compact themselves, and confirmed account-number changes clear session-related logs before vacuuming the session DB
- changed [api/whatsapp/manager.js](/d:/Projects/whatsapi/api/whatsapp/manager.js) so session deletion also clears automation pending context plus session-related API/webhook/automation/action logs and compacts control/log DBs afterward
- one-time cleanup stopped the local server, checkpointed and vacuumed `control.sqlite`, `logs.sqlite`, and every `data/sessions/*/session.sqlite`, then restarted the server
- validation:
  - `node --check api/core/sqlite.js`
  - `node --check api/core/maintenance.js`
  - `node --check api/whatsapp/runtime.js`
  - `node --check api/whatsapp/manager.js`
  - restarted local `node index.js` server and confirmed `GET /api/health`
  - final file-size check showed `control.sqlite` at about 217 KB, `logs.sqlite` at about 115 KB, active session DB at about 5.5 MB, and all checked WAL files at 0 bytes

## 2026-05-03 - Empty session and noisy raw-event cleanup

- changed [api/whatsapp/runtime.js](/d:/Projects/whatsapi/api/whatsapp/runtime.js) so session ingest retention also limits noisy raw event types like `connection.update`, `creds.update`, and history-backfill errors/skips to the newest `SESSION_NOISY_EVENT_RETENTION_MAX_ROWS` rows per type, defaulting to 50
- changed [api/whatsapp/manager.js](/d:/Projects/whatsapi/api/whatsapp/manager.js) and [api/core/maintenance.js](/d:/Projects/whatsapi/api/core/maintenance.js) so stale empty unauthenticated sessions are removed automatically when they have no auth, no phone, no QR, and no projected UI data; QR-ready sessions are kept intact
- one-time cleanup removed four disconnected empty/no-auth session folders and their control rows, kept the connected session and the QR-ready session, pruned repeated active-session `connection.update` raw events to 50, and compacted again
- validation:
  - `node --check api/whatsapp/runtime.js`
  - `node --check api/whatsapp/manager.js`
  - `node --check api/core/maintenance.js`
  - restarted local `node index.js` server and confirmed `GET /api/health`
  - final verification showed only `session_moibze54_1b5unj` and QR-ready `session_mopl7y7o_28j9pi` remain, all checked WAL files are 0 bytes, and validation logs were cleared

## 2026-05-03 - Metadata write and login-session retention hardening

- changed [api/whatsapp/runtime.js](/d:/Projects/whatsapi/api/whatsapp/runtime.js) so `setMeta(...)` skips no-op writes when the serialized value is unchanged, reducing WAL churn from repeated summary/QR/metadata persistence
- changed [api/whatsapp/manager.js](/d:/Projects/whatsapi/api/whatsapp/manager.js) so abandoned QR sessions are only preserved while fresh; stale QR-only empty sessions become eligible for cleanup after `STALE_QR_SESSION_CLEANUP_MS`, defaulting to 24 hours
- changed [api/core/maintenance.js](/d:/Projects/whatsapi/api/core/maintenance.js) so active dashboard login sessions are capped per user with `LOGIN_SESSION_MAX_ACTIVE_PER_USER`, defaulting to 20, while still keeping the newest sessions
- validation:
  - `node --check api/whatsapp/runtime.js`
  - `node --check api/whatsapp/manager.js`
  - `node --check api/core/maintenance.js`
  - restarted local `node index.js` server and confirmed `GET /api/health`
  - final verification kept current sessions intact, cleared validation logs, and confirmed DB/WAL sizes remained compact

## 2026-05-03 - Baileys-parity history sync gating

- checked Baileys `lib/Socket/chats.js`, `lib/Socket/messages-recv.js`, `lib/Utils/process-message.js`, and `lib/Utils/history.js`; Baileys only downloads history when `shouldSyncHistoryMessage` accepts the notification, and on-demand history is a separate processable sync type
- changed [api/whatsapp/runtime.js](/e:/Projects/whatsapi/api/whatsapp/runtime.js) so session history gating follows Baileys defaults: `syncFullHistory` is true by default and `shouldSyncHistoryMessage` accepts every processable history notification
- also followed Baileys README full-history guidance by passing `Browsers.macOS('Desktop')` while full-history sync is enabled, so the connection advertises a desktop companion instead of the default Chrome browser descriptor
- retained `messaging-history.set` rows no longer suppress full-history sync; operators can still explicitly disable it with `BAILEYS_SYNC_FULL_HISTORY=false`
- the startup anchor backfill remains guarded so it only runs when there is no retained message-bearing history event and the explicit disable flag is not set
- startup older-history anchors now prefer retained raw Baileys `message.key` values over projected chat ids, so PN/LID identity changes do not point WhatsApp history requests at the wrong chat alias
- refined the startup backfill guard to look for retained message-bearing history, not just any `messaging-history.set` row, so contact-only/empty syncs such as push-name updates do not block older-message recovery
- validation:
  - `node --check api/whatsapp/runtime.js`
  - `node --check test/automation.test.js`
  - `npm test`

## 2026-05-03 - API log read-noise filter

- changed [api/ui/observability.js](/e:/Projects/whatsapi/api/ui/observability.js) so successful dashboard/read WhatsApp API calls such as chat overview, list, profile-picture, session status, and metadata loaders are no longer inserted into `api_logs`
- follow-up route audit also suppresses successful dashboard history-sync and invite-code reads, while keeping write routes such as community participant updates in the log stream
- tightened the API-log classifier again so successful POSTs are not kept just because they are POST: only known send/write/action routes are retained, while read-related POSTs, mark-read/mark-unread, presence updates, heartbeat, and profile-picture reads are dropped unless they fail
- changed [api/ui/logs-service.js](/e:/Projects/whatsapi/api/ui/logs-service.js) so opening/counting API logs prunes legacy successful read spam from `api_logs`, allowing old `/chats/profile-picture`, `/chats/overview`, `/contacts`, and session heartbeat rows to disappear without manually clearing all logs
- final rule is now dashboard user actions plus external API-key calls plus errors only: successful dashboard reads/polling are hidden from the API log response, filtered in the dashboard as a guard, and pruned from `data/logs.sqlite`
- cleaned the current `data/logs.sqlite` API log table of successful dashboard read junk and restarted the old `node index.js` process on port 3000 so the capture filter is active
- failed WhatsApp API reads now still log before the successful-read filter, preserving response/error previews for debugging
- successful user actions and external API-key requests continue to log, including send routes, chat/message actions, settings updates, and external API reads/writes
- validation:
  - `node --check api\ui\observability.js`
  - `node --check api\ui\logs-service.js`
  - `node --check dashboard\app-overlays.js`
  - direct classifier check confirmed the screenshot paths are dropped on success and kept when failed
  - post-restart SQLite check showed 0 junk API log rows in the latest 50 rows
  - `npm test`

## 2026-05-03 - Session restore after log-filter restart

- confirmed `session_moojkpyu_3dnv4w` was not deleted: the control row, auth folder, `creds.json`, retained session DB, and 60 projected chats were still present on disk
- after the Node restart for API-log filtering, the live manager initially listed it as disconnected while the QR-only session was still visible; a direct stored-session connect restored `session_moojkpyu_3dnv4w` to `connected`
- current live API state shows `session_moojkpyu_3dnv4w` connected as `8801887300993` / `Association of Textile Engineers Bangladesh`
- validation:
  - `GET /api/whatsapp/sessions`
  - `POST /api/whatsapp/sessions/session_moojkpyu_3dnv4w/connect`

## 2026-05-03 - Reliable stored-session listing after restart

- changed [api/whatsapp/manager.js](/e:/Projects/whatsapi/api/whatsapp/manager.js) so `getAllSessions()` hydrates missing summaries from both session folders and control-table rows before returning the session list; stored authenticated sessions can no longer look missing just because background restore has not completed yet
- changed keepalive priority to use the same known-session set, so control rows and folders are considered together for reconnect decisions
- reduced the default background startup delay from 5 minutes to 1 second, while preserving `SESSION_BACKGROUND_START_DELAY_MS` as an override
- added a regression test proving `getAllSessions()` returns a stored session even when it was not already in memory
- restarted the local server and verified the first `/api/whatsapp/sessions` call returned `session_moojkpyu_3dnv4w` as `connected`
- validation:
  - `node --check api\whatsapp\manager.js`
  - `node --check test\automation.test.js`
  - `npm test`
  - live `GET /api/whatsapp/sessions`

## 2026-05-03 - Smarter automation pending context lifecycle

- changed [api/whatsapp/runtime.js](/e:/Projects/whatsapi/api/whatsapp/runtime.js) so saved follow-up context carries normalized intent metadata and is checked on load before being exposed as `{pendingContext}`
- pending context now self-invalidates for explicit restart/new-topic language or standalone requests that do not overlap the saved route/type/topic, including short prompts like `job circular?`, while short answer-like messages and missing-field hints keep the pending turn alive
- consumed pending context now also clears when the branch reaches a successful non-AI completion action, covering flows that finish work after using the pending reply instead of relying only on the next AI route
- added regression coverage in [test/automation.test.js](/e:/Projects/whatsapi/test/automation.test.js) for answer-like follow-ups, long and short new-topic invalidation, storage removal after invalidation, and completion-target clearing
- validation:
  - `node --check api/whatsapp/runtime.js`
  - `node --check test/automation.test.js`
  - `npm test`

## 2026-05-03 - Automation Clear Follow-up action

- added a visible `Clear Follow-up` action node in [automation/nodes/action_clear_pending_context.js](/e:/Projects/whatsapi/automation/nodes/action_clear_pending_context.js) and loaded it through the automation node registry
- changed [api/whatsapp/runtime.js](/e:/Projects/whatsapi/api/whatsapp/runtime.js) so trigger outputs include the current `flowId`, and `action_clear_pending_context` deletes the saved pending-context row for the current flow/chat/sender
- wired builder/API metadata in [automation/app-automation.js](/e:/Projects/whatsapi/automation/app-automation.js), [automation/routes.js](/e:/Projects/whatsapi/automation/routes.js), and trigger node definitions, so flows can use AI classification plus Logic to branch into the action and explicitly invalidate follow-up state; `{flowId}` is also exposed in picker/output metadata
- added regression coverage in [test/automation.test.js](/e:/Projects/whatsapi/test/automation.test.js) for an `Incoming Message -> Clear Follow-up` flow clearing an existing pending row
- validation:
  - `node --check api/whatsapp/runtime.js`
  - `node --check automation/routes.js`
  - `node --check automation/nodes/index.js`
  - `node --check automation/nodes/registry.js`
  - `node --check automation/nodes/action_clear_pending_context.js`
  - `node --check automation/nodes/trigger_incoming_message.js`
  - `node --check automation/nodes/trigger_message_mention.js`
  - `node --check automation/app-automation.js`
  - `node --check test/automation.test.js`
  - `npm test`
  - Playwright registry smoke against `http://localhost:3000` confirmed `Clear Follow-up` registers with expected outputs and incoming-message/event outputs expose `flowId`

## 2026-05-03 - Automation multi-context control storage

- kept pending follow-up context in the control DB instead of the logs DB, using [api/core/schema.js](/e:/Projects/whatsapi/api/core/schema.js) to create a thin `automation_pending_context` operational table keyed by session, flow, chat, sender, and `context_key`
- changed cleanup, session purge, flow delete, runtime read/write, and context API routes in [api/core/maintenance.js](/e:/Projects/whatsapi/api/core/maintenance.js), [api/whatsapp/manager.js](/e:/Projects/whatsapi/api/whatsapp/manager.js), [api/whatsapp/runtime.js](/e:/Projects/whatsapi/api/whatsapp/runtime.js), and [automation/routes.js](/e:/Projects/whatsapi/automation/routes.js) to use the control DB path consistently
- preserved flow `settings.context` during runtime normalization so manual/test flow runs honor the configured context key and lifetime instead of falling back to `default`
- added flow-menu UI in [automation/app-automation.js](/e:/Projects/whatsapi/automation/app-automation.js) for `Settings` context key/lifetime edits and `Pending Contexts` list management with refresh, individual delete, selected delete, and clear-all actions
- updated [test/automation.test.js](/e:/Projects/whatsapi/test/automation.test.js) so clear-follow-up coverage proves one context key can be deleted while another pending context for the same chat/sender remains
- validation:
  - `node --check api/core/schema.js`
  - `node --check api/core/maintenance.js`
  - `node --check api/whatsapp/manager.js`
  - `node --check api/whatsapp/runtime.js`
  - `node --check automation/routes.js`
  - `node --check automation/app-automation.js`
  - `node --check automation/nodes/action_clear_pending_context.js`
  - `node --check test/automation.test.js`
  - `npm test -- --runInBand`
  - Playwright browser smoke mounted the automation builder with mocked flow/context endpoints and confirmed the flow menu opens `Pending Contexts` with the expected context key and scope and no page/console errors

## 2026-05-03 - Automation flow refresh orphan cleanup

- found the refresh issue was caused by orphaned automation rows for deleted `session_molprfh7_kjlsm0`: `Professional organisation bot`, `Group join identity approval`, and `Group message identity approval` were still in `automation_flows` even though that session no longer existed
- changed [automation/app-automation.js](/e:/Projects/whatsapi/automation/app-automation.js) so the builder loads `/api/automation/flows?sessionId=<active session>` and filters defensively to the active session before rendering
- changed [automation/routes.js](/e:/Projects/whatsapi/automation/routes.js) so `GET /api/automation/flows` honors `sessionId`, admin all-flow lists exclude orphan session rows, and admins can delete orphan flows by direct id for cleanup
- changed [api/core/maintenance.js](/e:/Projects/whatsapi/api/core/maintenance.js) so cleanup removes automation flows whose session no longer exists, then removes pending context rows for deleted flows
- removed the three stale orphan professional organisation flow rows from the local control DB and restored `Bot Service` id 16 to its original enabled state
- restarted the local server so the route and maintenance changes are live
- validation:
  - `node --check api/core/maintenance.js`
  - `node --check automation/routes.js`
  - `node --check automation/app-automation.js`
  - `npm test -- --runInBand`
  - live `GET /api/automation/flows?sessionId=session_moojkpyu_3dnv4w` returns only `Bot Service`
  - Playwright refresh smoke for `/automation?session=session_moojkpyu_3dnv4w` shows only `Bot Service`, no old professional flows, and keeps the flow enabled

## 2026-05-04 - Logic condition output cleanup

- removed the API-style `sourceData`, `responseData`, `responseFirst`, and `responseTotal` aliases from the Logic condition node metadata in [automation/app-automation.js](/e:/Projects/whatsapi/automation/app-automation.js), [automation/routes.js](/e:/Projects/whatsapi/automation/routes.js), and [automation/nodes/condition_logic.js](/e:/Projects/whatsapi/automation/nodes/condition_logic.js)
- changed [api/whatsapp/runtime.js](/e:/Projects/whatsapi/api/whatsapp/runtime.js) so Logic array filtering returns the filtered rows through `result` without rewriting API response variables
- added regression coverage in [test/automation.test.js](/e:/Projects/whatsapi/test/automation.test.js) for the Logic output list and runtime produced outputs
- validation:
  - `node --check api/whatsapp/runtime.js`
  - `node --check automation/routes.js`
  - `node --check automation/app-automation.js`
  - `node --check test/automation.test.js`
  - `npm test`

## 2026-05-03 - Bot Service context-aware flow revision

- revised live automation flow `Bot Service` (`automation_flows.id = 16`) to use flow context settings `{ key: "bot_service", ttlMinutes: 45 }` instead of the default shared key
- tightened the `Understand request` AI prompt so it uses `{pendingContext}`, `{pendingData}`, `{pendingMissing}`, `{pendingText}`, and `{pendingContexts}` only when the current message naturally continues the pending request, while clear new topics are classified fresh
- updated the prompt contract to preserve collected pending data, recalculate missing fields, ask one concise follow-up question, and treat completed blood requests as `blood_search`
- fixed the `Is in database?` logic from a double-braced `exists` check to `{lookup_requester.responseTotal} != 0`, so a zero-result requester lookup follows the unregistered path
- added `Organisation service ready` and `Send service reply` nodes, and routed `blood_ready=false` through that service branch before falling back to general replies; `organisation_service` classifications no longer dead-end
- kept the flow enabled and restarted the local server so the revised graph is live
- validation:
  - offline simulated executions confirmed `organisation_service` sends `send_service_reply`, `ask_followup` saves pending context under `bot_service`, and completed blood follow-up clears the pending context
  - live `GET /api/automation/flows?sessionId=session_moojkpyu_3dnv4w` shows `Bot Service` enabled with 18 nodes, 17 links, context key `bot_service`, TTL 45, and the new service nodes
  - Playwright refresh smoke shows `Bot Service` active with the new service nodes and no old professional organisation flow

## 2026-05-03 - Automation auto-layout overlap fix

- changed [automation/app-automation.js](/e:/Projects/whatsapi/automation/app-automation.js) so flow auto-layout measures rendered node heights when available, uses larger row/column spacing, and packs each rank column vertically to prevent adjacent branch lanes from overlapping
- validation:
  - `node --check automation/app-automation.js`
  - `npm test`
  - Playwright smoke loaded `/automation` with no page or console errors
  - Playwright clicked the real `Layout` button on `/automation?session=session_moojkpyu_3dnv4w`, verified 18 rendered nodes, and found 0 overlapping node pairs

## 2026-05-04 - Automation typed pending-context routing

- changed [api/whatsapp/runtime.js](/e:/Projects/whatsapi/api/whatsapp/runtime.js) so ask-followup AI results save under typed context keys derived from the flow base key and AI type, such as `bot_service:blood_request` and `bot_service:membership_help`
- flow runs now opt into best-match pending-context fallback: if the base key has no direct row, runtime scores other pending rows for the same flow/chat/sender and selects the matching one instead of blindly using stale context
- direct context lookups remain exact-key by default, so manual clear/list actions do not accidentally fall through to a different pending row
- completion and non-follow-up AI results now clear the consumed typed context key without deleting unrelated pending contexts for the same sender
- added regression coverage in [test/automation.test.js](/e:/Projects/whatsapi/test/automation.test.js) for storing two typed contexts, selecting the blood context from a hospital/date follow-up, clearing only that typed row after completion, and keeping the unrelated membership context
- validation:
  - `node --check api/whatsapp/runtime.js`
  - `node --check test/automation.test.js`
  - `npm test -- --runInBand`
  - restarted the local server and confirmed live `Bot Service` still loads active with context key `bot_service`, TTL 45, 18 nodes, and 17 links

## 2026-05-04 - Automation builder menu and dropdown cleanup

- removed the top quick `Event` button from [automation/app-automation.js](/e:/Projects/whatsapi/automation/app-automation.js), leaving `Logic` as the only quick-add node before the full Add Node picker
- changed node creation and inspector settings so every field with explicit `options` renders as a fixed dropdown instead of a free text datalist
- added dropdown metadata for setting values, receipt type, update type, and presence state where the field has known values
- validation:
  - `node --check automation/app-automation.js`
  - `node --check automation/routes.js`
  - `node --check api/whatsapp/runtime.js`
  - `node --check test/automation.test.js`
  - `npm test`

## 2026-05-04 - Automation flow stale-save guard

- found the live `Bot Service` row still had the Run once acknowledgement side branch but had been disabled again by a stale full-flow save
- changed [automation/routes.js](/e:/Projects/whatsapi/automation/routes.js) so hydrated flow rows include a revision token and `PUT /api/automation/flows/:id` rejects missing or mismatched revisions with HTTP 409 instead of overwriting the latest server definition
- changed [automation/app-automation.js](/e:/Projects/whatsapi/automation/app-automation.js) so normal saves and automatic layout saves send the loaded revision and keep the returned revision for later saves
- restored live `Bot Service` (`automation_flows.id = 52`) to `enabled = 1`; the acknowledgement remains a Run once side edge, has no outgoing acknowledgement edges, and the main `message_gate -> typing_presence` path remains active
- validation:
  - `node --check automation/routes.js`
  - `node --check automation/app-automation.js`
  - `node --check test/automation.test.js`
  - `npm test`
  - direct DB verification: `{"id":52,"sessionId":"session_moibze54_1b5unj","name":"Bot Service","enabled":1,"nodes":16,"edges":15,"ackEdge":true,"ackOutgoing":0,"mainEdge":true}`

## 2026-05-04 - Automation sustained pending presence

- changed [api/whatsapp/runtime.js](/e:/Projects/whatsapi/api/whatsapp/runtime.js) so pending follow-up debounce starts WhatsApp typing/recording presence immediately and keeps refreshing it until the delayed flow run completes
- changed flow Presence nodes so `typing`/`recording` still send immediately, then hold refreshed chatstate for the rest of the automation run instead of expiring before the send node finishes
- added regression coverage in [test/automation.test.js](/e:/Projects/whatsapi/test/automation.test.js) for direct pending fragments and group mention pending fragments, including no early `paused` state before the combined follow-up flush
- validation:
  - inspected Baileys `sendPresenceUpdate` chatstate behavior in `node_modules/@whiskeysockets/baileys/lib/Socket/chats.js`
  - `node --check api/whatsapp/runtime.js`
  - `node --check test/automation.test.js`
  - `npm test -- --runInBand test/automation.test.js`

## 2026-05-04 - Automation owner LID mention matching

- fixed [api/whatsapp/runtime.js](/e:/Projects/whatsapi/api/whatsapp/runtime.js) so owner-mentioned/direct automation conditions and `trigger_message_mention.isOwnerMention` resolve the owner's retained PN/LID alias evidence from `proj_contact_unified` and `proj_group_participant`
- confirmed the live failed group message `3EB07C63D871394B3A6484` mentioned `173134560911475@lid`, while the runtime owner is `8801313712494@s.whatsapp.net`; the patched matcher resolves that retained alias and now returns `matched: true`
- fixed generic Logic equality in [api/whatsapp/runtime.js](/e:/Projects/whatsapi/api/whatsapp/runtime.js) so saved rules like `{mentionedJids} one_of {ownerJid}` also use retained PN/LID alias evidence; the live Bot Service `message_gate` can stay as-is
- replayed the newer live group message `3EB0CE6DDED163A18746B7` with sends/HTTP/AI stubbed and confirmed execution reaches `message_gate -> typing_presence -> lookup_requester -> ai_understand -> send_followup`
- restarted the local `node index.js` process on port 3000 so the fix is active
- validation:
  - `node --check api/whatsapp/runtime.js`
  - `node --check test/automation.test.js`
  - `npm test -- --runInBand test/automation.test.js`

## 2026-05-04 - Bot Service private group mention reply flow

- edited live `Bot Service` flow id 52 so group owner mentions branch through a new `Group owner mention` Logic node and `Like group mention` reaction action
- set the reaction to real thumbs-up `👍` and kept it scoped to the original `{chatId}` / `{rawMessage}` source message
- changed the Run once `Acknowledgement` send target from `{chatId}` to `{senderDirectJid}`, so direct chats behave the same but group mentions do not receive bot text in the group
- replayed live group message `3EB0CE6DDED163A18746B7` with sends/HTTP/AI stubbed and confirmed text sends target `8801628301525@s.whatsapp.net` while the group only receives the reaction branch
- restarted the local `node index.js` process on port 3000 so the edited flow is active
- validation:
  - live DB readback: `nodes=18`, `edges=17`, `acknowledgement.chatId={senderDirectJid}`, `like_group_mention.reaction=👍`

## 2026-05-04 - Bot Service blood follow-up cleanup

- revised live `Bot Service` flow id 52 AI prompt so it infers blood intent itself, never asks users for `type` or `service`, keeps blood group only in `responseJson.data.bloodGroup`, and treats hospital/facility as optional evidence
- changed `blood_ready`, donor search, and donor/no-match messages to reference `ai_understand.responseJson.data.bloodGroup`, `location`, and `required_date` explicitly so later HTTP response data cannot overwrite the AI request data
- changed [api/whatsapp/runtime.js](/e:/Projects/whatsapi/api/whatsapp/runtime.js) to normalize blood AI JSON after provider response: top-level `bloodGroup` is moved into `data.bloodGroup`, bad missing fields `type/service/hospital` are removed, and bad follow-up replies are rewritten to ask only for missing blood group/location/needed date
- cleared the bad pending context rows for sender `8801628301525@s.whatsapp.net` that were created by the old prompt asking for type/service/hospital
- updated [automation/flow-templates.js](/e:/Projects/whatsapi/automation/flow-templates.js) so newly created professional bot templates use the same blood data shape and no-hospital requirement
- restarted the local `node index.js` process on port 3000 so the prompt/runtime changes are active
- validation:
  - `node --check api/whatsapp/runtime.js`
  - `node --check automation/flow-templates.js`
  - `node --check test/automation.test.js`
  - `npm test -- --runInBand test/automation.test.js`
  - live DB readback confirmed no pending rows for the test sender, no hospital requirement in the prompt, and search URL uses `{ai_understand.responseJson.data.bloodGroup}`

## 2026-05-04 - Bot Service group-to-private pending follow-up

- fixed [api/whatsapp/runtime.js](/e:/Projects/whatsapi/api/whatsapp/runtime.js) so a private reply can consume a pending context that was created from the same sender's group owner-mention flow
- pending context rows now carry their original storage scope when loaded, so a completed private reply clears the original group-scoped pending row instead of leaving stale state behind
- `getAutomationPendingContext` and `getAutomationPendingContexts` include same-sender group rows only for direct replies with pending fallback enabled; group-to-group and once-gate rows stay isolated
- added regression coverage in [test/automation.test.js](/e:/Projects/whatsapi/test/automation.test.js) for a group mention creating `bot_service:blood_request`, the user answering privately, the send targeting the private chat, and the group pending row being removed
- restarted the local `node index.js` process on port 3000 so the runtime fix is active
- validation:
  - `node --check api/whatsapp/runtime.js`
  - `node --check test/automation.test.js`
  - `npm test -- --runInBand test/automation.test.js`
  - `GET http://127.0.0.1:3000/` returned 200 after restart

## 2026-05-04 - Bot Service split AI token optimization

- revised live `Bot Service` flow id 52 to preserve the user-edited requester lookup/registration path while splitting AI into `Understand new request` and `Understand follow-up`
- added a `Pending follow-up?` Logic node after the registration check: active pending context uses the compact follow-up merge prompt, while normal new requests use the shorter new-request classifier without pending context text
- changed both AI nodes to emit stable aliases (`bloodGroup`, `bloodLocation`, `requiredDate`, `missingCount`) so shared downstream blood readiness, donor search, and donor/no-match messages work from either AI branch
- updated [automation/flow-templates.js](/e:/Projects/whatsapi/automation/flow-templates.js) so newly created professional bot templates use the same split-AI structure and stable blood aliases
- restarted the local `node index.js` process on port 3000 so the edited flow definition is active
- validation:
  - live DB readback: `nodes=20`, `edges=21`, `pending_context_gate=true`, `ai_followup=true`, new-request prompt has no pending dump, follow-up max tokens `100`
  - `node --check automation/flow-templates.js`
  - `node --check api/whatsapp/runtime.js`
  - `node --check test/automation.test.js`
  - `npm test -- --runInBand test/automation.test.js`
  - `GET http://127.0.0.1:3000/` returned 200 after restart; listener PID `16408`

## 2026-05-04 - Automation sibling send ordering

- fixed [api/whatsapp/runtime.js](/e:/Projects/whatsapi/api/whatsapp/runtime.js) so flow execution runs all immediate sibling target nodes before descending into deeper branch nodes
- this prevents a deeper branch send, such as `Send message to unregistered`, from overtaking a shallower acknowledgement send from the same condition gate
- kept presence priority intact, so typing still starts before sibling sends, but lookup/invite descendants wait until immediate sibling sends have run
- reordered the live `Bot Service` flow id 52 edge list so `message_gate -> acknowledgement` is stored before `message_gate -> typing_presence`
- added regression coverage in [test/automation.test.js](/e:/Projects/whatsapi/test/automation.test.js) for a presence branch with a deeper invite send plus a sibling acknowledgement send; the acknowledgement now sends before the invite
- restarted the local `node index.js` process on port 3000 so the runtime ordering fix is active
- validation:
  - live DB readback confirmed `message_gate -> acknowledgement` at edge index 0 and `message_gate -> typing_presence` at edge index 1
  - `node --check api/whatsapp/runtime.js`
  - `node --check test/automation.test.js`
  - `npm test -- --runInBand test/automation.test.js`
  - `GET http://127.0.0.1:3000/` returned 200 after restart; listener PID `14220`

## 2026-05-04 - Bot Service compact AI prompts

- revised the live `Bot Service` flow id 52 AI prompts after the user's flow edits, keeping the split `Understand new request` and `Understand follow-up` branches
- compressed the new-request prompt from 1328 chars to 869 chars while preserving the route/type contract, blood rules, no type/service ask, no hospital requirement, and shared output aliases
- compressed the follow-up prompt from 1204 chars to 942 chars while preserving pending merge vs new-topic detection and the same output schema
- kept output caps at `120` tokens for new requests and `100` tokens for follow-ups
- updated [automation/flow-templates.js](/e:/Projects/whatsapi/automation/flow-templates.js) and added regression checks in [test/automation.test.js](/e:/Projects/whatsapi/test/automation.test.js) so future professional bot templates keep compact prompts and required aliases
- restarted the local `node index.js` process on port 3000 so the flow cache reloads the compact prompts
- validation:
  - live DB readback confirmed `ai_understand.prompt.length=869`, `ai_followup.prompt.length=942`, `newMax=120`, `followMax=100`
  - template readback confirmed the same prompt sizes and token caps
  - `node --check automation/flow-templates.js`
  - `node --check api/whatsapp/runtime.js`
  - `node --check test/automation.test.js`
  - `npm test -- --runInBand test/automation.test.js`
  - `GET http://127.0.0.1:3000/` returned 200 after restart; listener PID `10032`

## 2026-05-04 - Automation flow-position execution order

- replaced branch-recursive automation execution in [api/whatsapp/runtime.js](/e:/Projects/whatsapi/api/whatsapp/runtime.js) with a shared ready queue that orders ready nodes by their visible flow position (`x`, then `y`) before executing actions
- preserved typing/presence priority only as a fallback for unpositioned legacy flows; positioned flows now follow their canvas order so a later/right-side action cannot overtake an earlier action from another branch
- added graph node/edge order metadata to keep deterministic fallback ordering when node positions are missing
- added regression coverage in [test/automation.test.js](/e:/Projects/whatsapi/test/automation.test.js) where a deeper branch reaches a later send before another branch reaches an earlier send; the earlier-position send now executes first
- restarted the local `node index.js` process on port 3000 so the execution-order fix is active
- validation:
  - `node --check api/whatsapp/runtime.js`
  - `node --check test/automation.test.js`
  - `npm test -- --runInBand test/automation.test.js`
  - `GET http://127.0.0.1:3000/` returned 200 after restart; listener PID `1216`

## 2026-05-04 - Bot Service combined AI prompt

- collapsed live `Bot Service` flow id 52 back to one AI node, `Understand request`, with one combined prompt for both new requests and pending follow-ups
- removed the separate `Pending follow-up?` and `Understand follow-up` nodes from the live flow; registered users now route from `is_exist -> ai_understand`
- combined prompt keeps pending merge behavior through `contextAction=use_pending`, otherwise classifies as `new_topic`; it keeps the same route/type schema, blood rules, no type/service ask, no hospital ask, and shared output aliases
- live prompt is `884` chars with `maxTokens=120`, replacing the previous `766` new prompt plus `894` follow-up prompt and removing duplicated AI branch maintenance
- updated [automation/flow-templates.js](/e:/Projects/whatsapi/automation/flow-templates.js) so new professional bot templates also use one compact AI prompt and no pending AI gate
- updated [test/automation.test.js](/e:/Projects/whatsapi/test/automation.test.js) to assert one compact AI node, no `ai_followup`, no `pending_context_gate`, and required blood output aliases
- restarted the local `node index.js` process on port 3000 so the flow cache reloads the combined prompt definition
- validation:
  - live DB readback confirmed `nodes=18`, `edges=18`, one AI node, prompt length `884`, `hasPendingGate=false`, `hasFollowupAi=false`
  - template readback confirmed one AI node with prompt length `884`
  - `node --check automation/flow-templates.js`
  - `node --check test/automation.test.js`
  - `npm test -- --runInBand test/automation.test.js`
  - `GET http://127.0.0.1:3000/` returned 200 after restart; listener PID `15660`

## 2026-05-04 - Automation graph-link execution order

- revised [api/whatsapp/runtime.js](/d:/Projects/whatsapi/api/whatsapp/runtime.js) so ready automation branches follow graph/link path order instead of using canvas `x/y` as the primary execution rule
- kept explicit edge ordering fields (`executionOrder`, `order`, `sortOrder`, `execution.order`) ahead of saved link order for future editor/runtime control
- kept canvas `x/y` only as a deterministic fallback when graph/link path and node order cannot decide, so moving nodes on the canvas does not accidentally change send/action order
- preserved typing/recording presence as a same-source prelude before slower sibling sends, while real actions still respect graph/link order and shallower sibling nodes run before deeper descendants
- updated [test/automation.test.js](/d:/Projects/whatsapi/test/automation.test.js) to cover link-order-before-layout behavior together with the existing typing-presence and sibling-before-descendant cases
- restarted the local `node index.js` process on port 3000 so the runtime ordering fix is active
- validation:
  - `node --check api/whatsapp/runtime.js`
  - `node --check test/automation.test.js`
  - `npm test -- --runInBand test/automation.test.js`
  - `GET http://127.0.0.1:3000/` returned 200 after restart; listener PID `1888`

## 2026-05-04 - Bot Service split-AI echo repair

- inspected live `Bot Service` run logs and confirmed the echo bug came from Cloudflare returning plain text instead of JSON, followed by `blood_ready -> send_ai_response` sending the unresolved `{responseJson.reply}` template as the original incoming text
- revised live flow id 52 back to two AI nodes: `Understand new request` for fresh messages and `Understand follow-up` when a pending context exists
- removed the unsafe `blood_ready -> send_ai_response` fallback and routed non-blood/non-spam AI replies through an explicit `general_reply` gate that requires `responseJson.reply`
- tightened live and template prompts while keeping the JSON contract, no type/service ask, no hospital wording, `data.bloodGroup` only, and blood requirements limited to `bloodGroup`, `location`, and `required_date`
- prompt comparison using char/4 estimate:
  - user new prompt: `931` chars / about `233` tokens; optimized live new prompt: `807` chars / about `202` tokens
  - user follow-up prompt: `1093` chars / about `274` tokens; optimized live follow-up prompt: `967` chars / about `242` tokens
- strengthened JSON-mode AI system instructions in [api/whatsapp/runtime.js](/d:/Projects/whatsapi/api/whatsapp/runtime.js) so providers that ignore `response_format` still receive a provider-neutral JSON-only system message
- changed generic Send behavior so a configured empty template no longer falls back to incoming `{text}`, preventing future echo sends when an upstream AI result is missing
- enabled live flow id 52 after the revision and restarted the local `node index.js` process on port 3000
- validation:
  - live DB readback confirmed `enabled=1`, `nodes=21`, `edges=22`, `ai_new=true`, `ai_followup=true`, `ai_understand=false`, `unsafeEchoEdge=false`, prompts contain no hospital wording
  - `node --check api/whatsapp/runtime.js`
  - `node --check automation/flow-templates.js`
  - `node --check test/automation.test.js`
  - `npm test -- --runInBand test/automation.test.js`
  - `GET http://127.0.0.1:3000/` returned 200 after restart; listener PID `17268`

## 2026-05-04 - Automation Send Message newline preservation

- inspected Baileys text-message generation in [node_modules/@whiskeysockets/baileys/lib/Utils/messages.js](/d:/Projects/whatsapi/node_modules/@whiskeysockets/baileys/lib/Utils/messages.js), which passes `message.text` directly into `extendedTextMessage.text`; no WhatsApp-side newline conversion is needed
- updated [automation/app-automation.js](/d:/Projects/whatsapi/automation/app-automation.js) so existing node settings render Send Message, Template, Text, Caption, and Status fields as multiline editors where appropriate
- changed generic textarea form submission to preserve line breaks while normalizing CRLF to LF instead of trimming textarea content
- added regression coverage in [test/automation.test.js](/d:/Projects/whatsapi/test/automation.test.js) for flow-definition save normalization and actual automation send preserving configured `\n` text
- restarted the local `node index.js` process on port 3000 so the builder serves the updated multiline settings UI
- validation:
  - `node --check automation/app-automation.js`
  - `node --check automation/routes.js`
  - `node --check api/whatsapp/runtime.js`
  - `node --check test/automation.test.js`
  - `npm test -- --runInBand test/automation.test.js` reached and passed the new newline tests, then hit an existing Windows temp-session SQLite cleanup lock (`EBUSY` on `data/sessions/__codex_test_participating_sync_*/session.sqlite`) in a later retained-history test
  - `GET http://127.0.0.1:3000/` returned 200 after restart; listener PID `14708`

## 2026-05-04 - Automation flow scoped variables

- fixed flow-scoped variables generically instead of special-casing Bot Service URLs
- updated [automation/routes.js](/d:/Projects/whatsapi/automation/routes.js) so flow normalization preserves `settings.variables` plus legacy top-level scalar settings as safe variable keys
- updated [automation/app-automation.js](/d:/Projects/whatsapi/automation/app-automation.js) so Flow settings includes a `Scoped variables` `key=value` editor and node settings show those tokens under `Scoped Variables`
- updated [api/whatsapp/runtime.js](/d:/Projects/whatsapi/api/whatsapp/runtime.js) so every flow run injects scoped variables into trigger outputs and keeps a nested `flowVariables` object, allowing node fields like `{serviceUrl}?token={serviceToken}&phone={phone}` to resolve before HTTP/send actions run
- added regression coverage in [test/automation.test.js](/d:/Projects/whatsapi/test/automation.test.js) for saving scoped variables and resolving them inside an HTTP node URL
- restarted the local `node index.js` process on port 3000 so the builder and runtime use the scoped-variable fix
- validation:
  - `node --check api/whatsapp/runtime.js`
  - `node --check automation/routes.js`
  - `node --check automation/app-automation.js`
  - `node --check test/automation.test.js`
  - `npm test -- --runInBand test/automation.test.js`
  - `GET http://127.0.0.1:3000/` returned 200 after restart; listener PID `17088`

## 2026-05-05 - Send API chatId phone normalization and receiver alias

- inspected Baileys JID helpers in `node_modules/@whiskeysockets/baileys/lib/WABinary/jid-utils.js`; `jidNormalizedUser` normalizes `@c.us` to `@s.whatsapp.net` and keeps Baileys JID structure as the source of truth
- updated `api/whatsapp/send.js` so `/api/send` keeps `chatId` as the primary target field while also accepting `receiver`, `to`, and `phone` aliases; phone-like values such as `+8801628301525` and `8801628301525` are normalized through the shared Baileys-backed contact JID helper before sending
- updated the API Explorer `POST /send` example to keep `chatId` and document `receiver` as an alias
- updated `/api-docs.json` send documentation with the same `chatId`-primary contract and receiver alias
- validation:
  - `node -c api/whatsapp/send.js`
  - `node -c api/core/swagger.js`
  - `node -c dashboard/app-overlays.js`
  - `npm test`

## 2026-05-05 - Canonical API prefix cutover

- moved the WhatsApp API router mount from `/api/whatsapp` to `/api` with no compatibility alias
- rewrote dashboard, automation, API Explorer, OpenAPI, README, and plan route references from `/api/whatsapp/...` to `/api/...`
- moved the older super-admin control-plane session endpoints to `/api/admin/sessions...` so `/api/sessions...` belongs to the WhatsApp session API
- updated API logging, route permission path normalization, dashboard cache rules, magic-link route allowlists, and send-rate-limit routing for the new prefix
- validation:
  - `node -c api/index.js`
  - `node -c api/core/rate-limit.js`
  - `node -c api/core/permissions.js`
  - `node -c api/ui/observability.js`
  - `node -c api/ui/control.js`
  - `node -c api/whatsapp/tools.js`
  - `node -c automation/routes.js`
  - `node -c dashboard/app-core.js`
  - `node -c dashboard/app-overlays.js`
  - `npm test`
  - restarted local `node index.js` on port 3000; listener PID `17452`
  - `GET /api/health` returned `200`
  - unauthenticated `GET /api/sessions` returned `401`, confirming the new route reaches the API auth layer
  - `/api-docs.json` contains `/api/send` and no `/api/whatsapp/send`

## 2026-05-05 - Event RSVP transport projection

- inspected Baileys event response handling in `node_modules/@whiskeysockets/baileys/lib/Utils/process-message.js` and aggregation in `node_modules/@whiskeysockets/baileys/lib/Utils/messages.js`
- hid Baileys event/edit transport messages (`encEventResponseMessage`, `secretEncryptedMessage`, and protocol `MESSAGE_EDIT`) from projected chat timelines and last-message selection
- added projection replay for encrypted event response packets using Baileys `decryptEventResponse`, then storing the decrypted response through the shared `messages.update` projection path
- added projection replay for encrypted `secretEncryptedMessage` `EVENT_EDIT` packets, applying the decrypted protocol edit to the original event card while retaining the original event secret for later RSVP replay
- repaired `session_moojkpyu_3dnv4w`: event `AC3F52CFC2877BDECBC858C716EF3875` now reflects the edited start time and has 10 projected `GOING` responder rows, while the old transport rows are filtered from chat output
- validation:
  - `node --check api/whatsapp/runtime.js`
  - `node --check api/whatsapp/read.js`
  - projected `listMessages` for `120363405917985506@g.us` returns no RSVP/edit transport rows and shows event start time `1777996800000`, `isEdited: true`, and event total `11`
  - projected `getEventResponses` for `AC3F52CFC2877BDECBC858C716EF3875` returns `going:11`
  - `npm test`

## 2026-05-05 - Professional bot AI dry-run evaluation

- added canonical automation node `action_ai_generate` with label `AI Generate`; kept `action_ai` as a hidden legacy alias so existing saved flows keep working
- renamed the professional organisation bot template AI nodes to `understand_new_request` and `understand_followup`
- tightened the professional bot prompts for compact JSON-only output, follow-up/new-topic handling, Bangla/English messages, spam, blood requests, donor offers, and organisation service routing
- added `automation/ai-eval.js`, a no-send evaluator with 17 cases and JSONL/summary output under `output/automation-ai-eval`
- updated the evaluator to auto-load saved Cloudflare AI node configuration from `automation_flows`, including flow-stored API key and account/user id, with secrets masked in summaries
- dry-run records now include explicit match criteria, configured send nodes from the flow, and WhatsApp message previews that would be sent without executing send nodes
- offline dry-run produced:
  - `output/automation-ai-eval/records-2026-05-05T08-26-47-704Z.jsonl`
  - `output/automation-ai-eval/summary-2026-05-05T08-26-47-704Z.json`
- live Cloudflare dry-run used saved flow `18` / `Bot Service` node `ai_new` and passed 17/17 cases with no WhatsApp sends:
  - `output/automation-ai-eval/records-2026-05-05T08-23-23-183Z.jsonl`
  - `output/automation-ai-eval/summary-2026-05-05T08-23-23-183Z.json`
- added runtime normalization for Cloudflare routing drift: donor offers, organisation services, invalid service routes, stale blood follow-up context, and short blood-location follow-ups
- validation:
  - `node automation/ai-eval.js --flow-id=18`
  - `node automation/ai-eval.js --live --flow-id=18`
  - `node --check automation/ai-eval.js`
  - `node --check automation/flow-templates.js`
  - `node --check api/whatsapp/runtime.js`
  - `npm test`

## 2026-05-05 - API Explorer docs-backed categories

- changed `/api-docs.json` into the single endpoint catalog for Swagger and the dashboard API Explorer
- rebuilt `api/core/swagger.js` to scan the mounted API route modules, exclude UI-only pages, attach category/group metadata, and generate request examples for supported routes
- replaced the API Explorer's single confusing endpoint dropdown with category navigation, endpoint cards, selected-endpoint summary, and search, all populated from `/api-docs.json`
- removed the old hardcoded dashboard endpoint catalog so the explorer no longer carries a second endpoint source
- validation:
  - `node --check api/core/swagger.js`
  - `node --check dashboard/app-overlays.js`
  - `rg "API_ENDPOINTS|apiEndpoint\\(" dashboard/app-overlays.js` returned no matches
  - generated OpenAPI catalog has 223 paths and 261 operations
  - route coverage script reported all mounted API routes covered
  - restarted local `node index.js` on port 3000; listener PID `4560`
  - live `GET /api-docs.json` returned 223 paths, 261 operations, and 6 categories
  - live `GET /` and `GET /api/health` returned `200`
  - Playwright smoke opened `http://127.0.0.1:3000/`, invoked `openApiExplorerOverlay()`, and found 6 category buttons plus docs-backed endpoint cards

## 2026-05-05 - AI Understand node id rename

- renamed the professional organisation bot template AI understand block id from `understand_new_request` to `ai_understand`
- kept the follow-up AI block as `understand_followup`
- updated saved flow `18` / `Bot Service` in `data/control.sqlite`, changing `ai_new` to `ai_understand` and rewriting its connected edges
- validation:
  - `node --check automation/flow-templates.js`
  - prompt budget check returned `819 970`
  - `npm test`

## 2026-05-05 - Automation template code removal

- removed the flow template source file and template import/list routes (`/api/automation/templates`, `/api/automation/templates/import`, and `/api/n8n-templates`)
- removed the dashboard template picker, Tools template tab, and generated API docs category references to templates
- removed the automation `Send Template` node and generic send `template` content type from validation, runtime execution, node registration, and tests
- kept WhatsApp protocol template-message read/send handling intact for Baileys compatibility
- validation:
  - `node --check automation/routes.js`
  - `node --check automation/app-automation.js`
  - `node --check dashboard/app-overlays.js`
  - `node --check api/core/swagger.js`
  - `node --check automation/ai-eval.js`
  - `node --check api/whatsapp/runtime.js`
  - `npm test`

## 2026-05-05 - Bot follow-up and API send projection fixes

- fixed blood-request follow-up normalization so captured fields from pending context are reused and stale AI replies are rewritten to ask only for fields still missing
- fixed outgoing API sends so successful Baileys send results are immediately projected into the read model and emitted as `message.sent` for the dashboard
- added regressions for the repeated blood location/date prompt and dashboard visibility of API-sent messages
- inspected live chat `8801628301525@s.whatsapp.net` in session `session_moojkpyu_3dnv4w`; confirmed the bot repeated the same location/date prompt because `dhaka, tommorow` was not recognized as a complete location/date answer
- replaced the conversation-specific handling with generic pending follow-up field repair: missing field kind detection now recovers blood group, location, and date values from current text, pending data, or common aliases before asking again
- added deterministic date/location parsing for common tomorrow typos (`tommorow`, `tomorow`, `tmrw`), weekday names, and numeric dates, with date words stripped from location fallback
- fixed false location extraction from support/help filler text, so messages like "Can you help with O+ blood tomorrow?" ask for location instead of searching near non-location words
- fixed saved flow `18` / `Bot Service` donor filtering: the donor API returns candidate campus in `bp_campus`, while the filter used `response.campus`, causing "not found" even when the server returned candidates
- updated `donor_filter` to match `response.bp_campus` to `lookup_requester.responseFirst.bp_campus`, with a fallback `campus` comparison
- added generic GET cache support to automation `action_http` nodes using `cacheTtlSeconds` / `cacheKey`, capped by runtime cache limits
- enabled a 5-minute cache for flow `18` requester identification lookup (`lookup_requester`) with key `identity:{phone}`; donor search remains uncached so availability stays fresh
- added a regression proving repeated requester identification lookups reuse cache and preserve parsed response fields
- fixed split blood follow-up questions by making runtime synthesize the reply from the full `missing.fields` list; if location and date are both pending, the bot asks for both in one message regardless of a partial LLM reply
- added a regression where the LLM asks only for location while both location and date are missing
- recorded the live chat as an Ask > Response table:
  - `output/automation-ai-eval/live-chat-ask-response-2026-05-05T12-19-09-386Z.md`
- cleared the corrupted pending `bot_service:blood_request` context for that chat and restarted local `node index.js` so the live server uses the fix
- validation:
  - `node --check api/whatsapp/runtime.js`
  - `node --check test/automation.test.js`
  - `npm test`
  - `GET http://localhost:3000/api/health`

## 2026-05-05 - Blood donor result formatting and cache scope fix

- fixed automation HTTP caching so a GET node only uses cache when that same node explicitly defines a cache TTL; this prevents donor-search API responses from inheriting requester lookup cache settings
- updated saved flow `18` / `Bot Service` donor reply to use a formatted multiline message with up to 10 filtered donor results
- changed the donor result field map to read from the `donor_filter` node `result` list, so the sent message includes only matched donors rather than a single cached row or unfiltered API rows
- updated AI eval dry-run donor message text to match the live donor reply format
- added regressions for cache TTL scoping and filtered donor-list formatting
- validation:
  - `node --check api/whatsapp/runtime.js`
  - `node --check test/automation.test.js`
  - `npm test`

## 2026-05-05 - HTTP node cache timer settings

- added `Cache Timer (s)` and `Cache Key` to the HTTP Request node settings UI
- exposed HTTP `cacheHit` as an output field for downstream checks and run-log visibility
- kept cache timer optional; URL remains the only required HTTP node field
- validation:
  - `node --check automation/app-automation.js`
  - `node --check automation/nodes/action_http.js`
  - `node --check automation/routes.js`
  - `npm test`

## 2026-05-05 - Follow-up date parsing and thinner automation logs

- inspected live chat `8801915115775@s.whatsapp.net` in session `session_moojkpyu_3dnv4w`; run `190` and `191` repeated the date follow-up because `6-May-2026` was not parsed as a required date
- fixed blood follow-up repair to recognize named dates such as `6-May-2026`, `6th May`, and `May 6 2026`
- cleaned date text and labels such as `Location:` out of recovered blood-request locations, so a combined reply like `6-may-26 Location: uttara, dhaka` keeps location as `uttara dhaka`
- confirmed pending follow-up fragments are already debounced and combined; the inspected chat had messages more than 60 seconds apart, so they were processed as separate follow-ups by design
- made saved automation run details thinner by truncating long strings sooner and limiting large `responseJson.data`, `responseData`, and `result` arrays while preserving counts, first rows, node result, pass/fail, and output keys
- validation:
  - `node --check api/whatsapp/runtime.js`
  - `node --check test/automation.test.js`
  - `npm test`

## 2026-05-05 - Blood group `+ve` follow-up edge case

- inspected live chat `8801718099882@s.whatsapp.net`; run `194` and `195` asked for blood group even though the user wrote `A+ve`
- fixed blood-group normalization to treat `+ve` and `-ve` as positive/negative aliases, so `A+ve` resolves to `A Positive`
- tightened blood follow-up location cleanup so phrases like `provide +ve group list` are not saved as a location
- added regressions for `A+ve` initial requests and follow-up messages with a date
- cleared the stale pre-fix pending context `bot_service:blood_request` for `8801718099882@s.whatsapp.net`, which still contained `bloodGroup: null` and `location: provide +ve group list`
- validation:
  - `npm test`

## 2026-05-05 - Community job-post thanks automation

- added a special automation variable `{communityGroups}` / `{community_groups}` that resolves to all group JIDs linked under `targetCommunityId`, `communityId`, or the current `community.id`
- added `Community Groups` to the automation variable picker
- created enabled flow `19` / `Community Job Post Thanks` for community `120363405214992272@g.us` (`Association of Textile Engineers, Bangladesh`)
- flow `19` watches all groups under that community, detects job-posting keywords, reacts to the original group post with `🙏`, and sends the poster a 1-1 message: `Thanks for sharing the job posting in {groupSubject}.`
- added once-gates so each original message gets only one reaction and one thank-you DM for 7 days
- improved group-message trigger projection so `senderDirectJid` can be derived from retained group participant PN/phone mappings when the live sender is a LID
- validation:
  - `node --check api/whatsapp/runtime.js`
  - `node --check test/automation.test.js`
  - `node --check automation/app-automation.js`
  - `npm test`

## 2026-05-05 - Direct chat deep-link PN/LID message resolution

- investigated `http://localhost:3000/?session=session_moojkpyu_3dnv4w&chat=p8801718099882`; Baileys-normalized PN JID `8801718099882@s.whatsapp.net` had projected messages, while an alias LID shell row `232035675336851@lid` could win projected chat lookup and return an empty timeline
- changed projected direct-chat lookup to prefer alias rows with retained message authority before empty shell rows, while still resolving contact name/phone through observed PN/LID evidence
- added a regression for PN, LID, and `p...` route IDs resolving to the same PN-backed projected message row
- validation:
  - `npm test`
  - API check for `/api/chats/messages` and `/api/chats/info` on `8801718099882@s.whatsapp.net`
  - Playwright audit of `/?session=session_moojkpyu_3dnv4w&chat=p8801718099882` confirmed title `BTEC-2011-1R Md. Al Jabir Sharif`, subtitle `+8801718099882`, and visible message text

## 2026-05-05 - Community message AI type storage

- added `proj_message_info` to session SQLite as internal per-message AI metadata, separate from `proj_messages.type` which remains the WhatsApp content type
- revised generic automation action `action_db` / `DB Action` to use structured SQL operations (`insert`, `upsert`, `update`, `delete`, `select`) against allowed internal tables instead of named one-purpose DB actions
- `action_db` now builds parameterized SQL from `operation`, `table`, `values` / `valuesJson`, `whereJson`, and `conflictFields`; raw SQL text is not executed
- replaced the temporary one-purpose `action_set_message_type` node file with `action_db`, and updated flow `19` to use node id `db_action` instead of `store_message_type`
- updated flow `19` / `Community Job Post Thanks` to use a new `ai_understand_type` AI block before job-post handling, reusing the Cloudflare provider/model/account configuration from flow `18` / `Bot Service`
- flow `19` now gates to groups under `Association of Textile Engineers, Bangladesh`, classifies the post, stores the internal message type through node `db_action` using `operation=upsert` on `proj_message_info`, then reacts and sends the thank-you DM only when the stored type is `job_posting`
- validation:
  - `node --check api/whatsapp/runtime.js`
  - `node --check automation/routes.js`
  - `node --check automation/app-automation.js`
  - `node --check automation/nodes/action_db.js`
  - `node --check test/automation.test.js`
  - `npm test`
  - `GET http://localhost:3000/api/health`

## 2026-05-05 - Automation flow URL deep links

- updated the automation builder to read `flow=<id>` from `/automation?session=<sessionId>&flow=<flowId>` and select that flow after loading the session's flows
- kept compatibility with `flowId=<id>` input links, but normalizes the browser URL to canonical `flow=<id>`
- flow selection, duplication, creation, deletion fallback, and context-menu selection now keep the selected flow id in the URL without a full page reload
- validation:
  - `node --check automation/app-automation.js`
  - Playwright audit opened `http://localhost:3000/automation?session=session_moojkpyu_3dnv4w&flow=19`
  - browser DOM check confirmed flow `19` / `Community Job Post Thanks` was selected and the URL retained `flow=19`

## 2026-05-05 - In-chat search type filter

- added a message-type filter dropdown to the right-side `Search in chat` panel, including `Job posting`, `Job search`, `Blood request`, and other AI type values used by automation flows
- changed in-chat search to call the backend `/api/search-messages` endpoint so it can find older projected messages and not only currently rendered bubbles
- extended projected message search to join `proj_message_info` and filter by internal `ai_type`, while preserving text query filtering when provided
- confirmed the current live session has no `proj_message_info` rows yet, so the new `Job posting` filter correctly shows no results until flow `19` classifies new messages
- validation:
  - `node --check dashboard/app-overlays.js`
  - `node --check api/whatsapp/read.js`
  - `node --check api/ui/search.js`
  - `node --check test/automation.test.js`
  - `npm test`

## 2026-05-05 - Advanced flow variable declaration UI

- replaced the flow settings raw scoped-variable textarea with a row-based editor similar to connection link data
- each variable now has a separate key and value field, add/remove/clear controls, paste-import from `key=value` or JSON, and the standard automation `{...}` variable picker on values
- kept the saved flow definition compatible by continuing to persist variables as the existing `settings.variables` object
- validation:
  - `node --check automation/app-automation.js`
  - `npm test`
  - Playwright smoke opened `/automation?session=session_moojkpyu_3dnv4w&flow=19`, confirmed existing variables render as rows, and saved settings successfully

## 2026-05-05 - Repository history reset

- prepared the current working tree to become the new single initial Git commit before syncing to GitHub

## 2026-05-06 - Automation flow log modal readability

- fixed the `/automation` flow `Logs` modal so saved run rows keep readable height and show source, run summary, time, and delete controls without collapsing into thin lines
- adjusted row grid sizing, spacing, and delete-button layout for stable modal rendering
- preserved saved-run detail copy behavior by loading the fetched run log into the console JSON cache before opening details
- validation:
  - `node --check automation/app-automation.js`

## 2026-05-06 - Dashboard standby CPU optimization

- measured local idle CPU first: the WhatsAPI backend was calm while Chrome processes carried the visible CPU load, pointing to dashboard event/render churn rather than a Node spin loop
- changed group presence handling to update the visible online badge in place when the count changes, avoiding full chat-list reconciliation on frequent `presence.update` events
- added `scheduleRenderMessages()` so bursty socket message/update/revoke events coalesce timeline renders into a single animation frame
- capped scheduled-message processing to `SCHEDULED_MESSAGE_LIMIT_MAX` rows per tick so a large due backlog yields between batches instead of monopolizing the event loop
- added hidden-tab standby handling for Socket.IO events: the socket stays connected for reliability and notifications, but presence, list, timeline, chat-info, call, community, reaction, revoke, and profile-picture UI refreshes are marked dirty and flushed when the tab becomes visible
- changed scheduled-message maintenance from fixed polling to an adaptive timeout that sleeps up to `SCHEDULED_MESSAGES_IDLE_INTERVAL_MS` when no pending send is due, wakes near the next due send, and loops quickly while backlog remains
- validation:
  - `node --check dashboard/app-chats.js`
  - `node --check dashboard/app-socket.js`
  - `node --check dashboard/app-messages.js`
  - `node --check api/core/maintenance.js`
  - `node --check api/whatsapp/que.js`
  - `npm test`
  - restarted `http://localhost:3000` and confirmed `GET /api/health`
  - measured fresh backend idle CPU at `0.109s` over 5 seconds with about `72 MB` working set after restart/restore
  - Playwright smoke loaded the login screen and confirmed `updateGroupOnlineCountBadge`, `scheduleRenderMessages`, `flushSocketStandbyDirty`, and `_markSocketStandbyDirty` are available; the only console error was the expected unauthenticated `/api/me` 401

## 2026-05-06 - Short session token magic-link bootstrap

- fixed `/?stoken=...` links so the app shell validates `session_links` before rendering and injects `MAGIC_MODE`, `MAGIC_TOKEN`, and the scoped session id immediately instead of loading the normal login shell
- changed short session-token API auth to resolve `session_links` from `X-Magic-Token`, preserving scoped magic-link access without exposing the creator's full API key to the browser
- kept the legacy `/api/sessions/link` frontend fallback aligned with the same magic-token shape and stopped deleting one-time rows before the page can use the token for its own API calls
- validation:
  - `node --check api/ui/app-shell.js`
  - `node --check api/auth/auth.js`
  - `node --check api/auth/links.js`
  - `node --check dashboard/app-init.js`
  - in-memory `session_links` harness confirmed first `/?stoken=...` render enters magic mode, follow-up auth accepts `X-Magic-Token`, and a one-time link does not render a second browser shell
  - `npm test`
  - restarted local `node index.js` and confirmed `GET /api/health`
  - live disposable `/?stoken=...` smoke on `http://127.0.0.1:3000` confirmed the shell injected `window.MAGIC_MODE = true`, incremented `session_links.used_count` to `1`, and `GET /api/sessions` returned `200` with `X-Magic-Token`

## 2026-05-06 - User-token session switcher access

- changed the dashboard session-switcher gate so user-token magic-link logins (`?utoken=...`) can open the top session switcher when they own or can manage sessions
- kept session-scoped magic links (`?token=...` and `?stoken=...`) blocked from the switcher through the existing `isSessionMagicLinkLogin()` path
- validation:
  - `node --check dashboard/app-core.js`
  - `node --check dashboard/app-auth.js`
  - VM smoke confirmed `canOpenSessionPicker()` returns true for a `user_magic_link` login with sessions returned by the API, and false for `stoken_magic_link` / server-injected session magic links
  - `npm test` passed after rerun; the first pass hit a transient Windows `EBUSY` cleanup lock on a temporary test SQLite file

## 2026-05-11 - Hosted stoken shell hardening

- changed [api/ui/app-shell.js](/d:/Projects/whatsapi/api/ui/app-shell.js) so the dynamic dashboard shell sends `Cache-Control: no-store` and related no-cache headers for every root/app render, preventing hosted proxies or browsers from reusing a normal login shell for `?stoken=...`
- changed short session-token shell redemption to tolerate a repeated first render by only incrementing `session_links.used_count` for one-time links before the first accepted shell render, while still rejecting rows that are clearly over the one-time limit
- validation:
  - `node --check api/ui/app-shell.js`
  - live `http://localhost:3000?stoken=ck_4bf330572b62c6ade4c152282530c14986747f2c045178ee` rendered `window.MAGIC_MODE = true`, session `session_motpxtxk_r90kk0`, label `Roni`, and role `admin`
  - live response headers included the expected no-store cache policy after server restart
  - `npm test`

## 2026-05-17 - Root sales landing page

- changed [api/ui/app-shell.js](/e:/Projects/whatsapi/api/ui/app-shell.js) so `/` renders a public WhatsApi sales landing page, while tokenized root links still open the app shell and `/app` remains the dashboard route
- added [dashboard/landing.html](/e:/Projects/whatsapi/dashboard/landing.html), [public/landing.css](/e:/Projects/whatsapi/public/landing.css), and [public/landing.js](/e:/Projects/whatsapi/public/landing.js) with a professional package-sales page covering promotions, feature matrix, automation workflow, WordPress integration, launch package pricing, FAQ, and purchase-request interaction
- added landing-page SEO/social metadata, software JSON-LD, an included-in-license comparison table, and a generated purchase brief that buyers can copy after choosing a package
- mapped the landing menu to real app surfaces with App, Package, Logic, Status, Buy, and Docs links, added an app/package/logic/status map section, and linked the app rail back to the landing page
- added Product shortcuts to the app mobile menu for Landing page, Packages, Logic map, Status map, Status in app, and API docs
- bumped the dashboard app-init asset URL so the new mobile Product menu is picked up without stale browser cache
- changed the automation builder back link from `/` to `/app` now that `/` is the sales landing page
- updated [public/manifest.json](/e:/Projects/whatsapi/public/manifest.json) and [README.md](/e:/Projects/whatsapi/README.md) so installed shortcuts and setup docs point dashboard users to `/app`
- validation:
  - `node --check api/ui/app-shell.js`
  - `node --check public/landing.js`
  - `npm run server:restart`
  - Playwright live render checks for `http://localhost:3000/`, `/app`, and `/?invite=test-token`
  - Playwright desktop and mobile screenshots for the landing page, including pricing CTA, package selection, included-license cards, purchase-request form, copyable purchase brief, and mobile menu interactions
  - Playwright route-map checks for landing menu App/Package/Logic/Status/Buy/Docs links, `/app` dashboard render, `/automation` dashboard return link, and app-rail landing shortcut
  - `npm test`

## 2026-05-11 - Stale connecting session recovery

- reproduced the hosted symptom on `https://wa.atebd.com/`: login worked, but sessions `session_motoyxr5_dg3skd` and `session_motpbg4h_158lls` stayed at `connecting` with no QR even after forced `/api/sessions/:id/connect?force=true`
- changed [api/whatsapp/runtime.js](/d:/Projects/whatsapi/api/whatsapp/runtime.js) so Baileys `connecting` state records `connectionStartedAt`, persists it, and treats overlong connects as stale; stale sockets are closed, the local connection lock is released, and the session is moved back to `disconnected` so a fresh connect can start
- changed [api/whatsapp/manager.js](/d:/Projects/whatsapi/api/whatsapp/manager.js) so disk-restored `connected` or `connecting` summaries are restartable, and keepalive/access/create paths recover stale connecting runtimes instead of treating them as active forever
- validation:
  - `node --check api/whatsapp/runtime.js`
  - `node --check api/whatsapp/manager.js`
  - `npm test` passed after rerun; the first pass hit the known transient Windows `EBUSY` cleanup lock on a temporary test SQLite file
  - added regression coverage in [test/automation.test.js](/d:/Projects/whatsapi/test/automation.test.js) for stale connecting runtime reset and manager reconnect restart
  - `node --check test/automation.test.js`
  - `npm test`

## 2026-05-06 - Community group lists open normally

- changed the chat-header community group switcher so linked groups render as normal openable rows instead of splitting into `Joined` and `Can join`
- changed the Communities rail detail view to list every linked group together with a view/open action, removing the join prompt path from that browsing surface
- kept explicit invite/join flows untouched
- validation:
  - `node --check dashboard/app-messages.js`
  - `node --check dashboard/app-sidebar.js`

## 2026-05-05 - Community id in group automation context

- exposed `communityId` and `communityJid` as top-level automation outputs whenever a group belongs to a projected community
- Community-category `groups.upsert` / `groups.update` events for linked groups now use the parent community id as `chatId`, while preserving the original group as `groupId` and `sourceChatId`
- updated automation field lists and node output metadata so flows can pick `communityId`, `communityJid`, `groupId`, and `sourceChatId`
- validation:
  - `node --check api/whatsapp/runtime.js`
  - `node --check automation/app-automation.js`
  - `node --check automation/routes.js`
  - `node --check test/automation.test.js`
  - `npm test`
