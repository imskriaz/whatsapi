# WhatsApi Rewrite Plan

## Purpose

This plan defines the backend rewrite for WhatsApi with these constraints:

1. DRY by default
2. From scratch for API and database internals
3. Performance-focused and low-resource
4. WhatsApp-like data modeling so contacts, chats, sessions, and identity mapping are stable and complete
5. Frontend UI and flow stay the same as today
6. Baileys package code is the source of truth for WhatsApp behavior
7. The docs in `docs/` are support material for the contact and identity design


This file is written for both humans and AI agents. It should be good enough to drive the full rebuild without relying on the old backend as the implementation base.

## What We Are Replacing

The current stack works, but the backend has become too centralized and too mixed in responsibility:

- `index.js` owns boot, schema creation, auth, route registration, logging, and migrations in one file
- `api/store.js` mixes session storage, schema creation, migrations, and projection logic
- dashboard auth relies on a mixed token strategy with overlapping legacy and newer paths
- the current database is mostly one SQLite file with many unrelated concerns sharing write pressure
- session data, auth data, app data, logs, and projections are not cleanly separated

Observed risks from the current codebase:

- login and session restoration logic is duplicated across routes and middleware
- env-admin auth, API-key auth, magic-link auth, and login-session auth are layered together in ways that are hard to reason about
- auth falls back to opening SQLite directly in middleware, which is fragile
- one file contains too many schema migrations and domain rules
- current contacts model is too flat for Baileys v7 identity realities such as PN and LID mapping

## Selected Stack

### Chosen runtime and framework

Use:

- Node.js 20 LTS
- Fastify
- Socket.IO
- `better-sqlite3`
- Baileys directly
- Pino
- JSON-schema-first route contracts
- Vanilla frontend preserved as-is

### Why this stack

This is the best fit for high throughput on small servers while keeping compatibility with the current frontend and Baileys:

- Fastify is leaner and faster than Express under load
- `better-sqlite3` is efficient for local-first, single-node workloads and avoids the overhead of a remote DB
- Socket.IO stays because the frontend already depends on it and replacing it would create unnecessary breakage
- raw SQL keeps memory and query overhead lower than an ORM
- Baileys already defines the real WhatsApp interaction model, so we should not add a second abstraction layer that hides it

### What we are intentionally not using

Do not use:

- NestJS
- Prisma
- Sequelize
- MongoDB
- Postgres for the first rewrite
- Redis unless profiling later proves it is needed
- React or a frontend rewrite

Reason:

- they increase memory or operational cost
- they add abstraction we do not need
- they move us away from a small self-hosted footprint
- they do not help keep the current UI stable

## Stack Review Result

### Option A

Node.js + Express + single SQLite + keep extending current code

Pros:

- fastest to keep patching
- lowest migration effort

Cons:

- keeps the current coupling
- hardest to make DRY
- weakest long-term reliability for auth and data correctness

### Option B

Node.js + Fastify + split SQLite databases + raw SQL + Socket.IO compatibility layer

Pros:

- best balance of CPU, memory, and maintainability
- clean path for full rewrite from scratch
- preserves current frontend contract
- supports per-session isolation

Cons:

- more work than patching current code
- requires route contract freeze and migration planning

### Option C

Bun or Hono + alternate websocket stack + new database

Pros:

- attractive benchmark numbers

Cons:

- higher integration risk with Baileys and current app
- less predictable ecosystem fit
- would slow the rewrite more than it helps

### Decision

Choose Option B.

## Architecture Principles

### 1. DRY

- one auth service
- one identity resolver
- one session domain service
- one message projector
- one API validation layer
- one event-to-projection pipeline

No route should embed business rules that also exist elsewhere.

### 2. Separation of concerns

Separate these planes clearly:

- control plane
- session auth plane
- event ingestion plane
- projection and query plane
- realtime push plane

### 3. Append-first, project-second

For Baileys-driven data:

- store raw events first
- then update normalized tables
- never project without preserving raw evidence

### 4. Frontend contract stability

The current UI should keep the same pages, same flow, same route names, and same general response shape.

We can improve internals aggressively, but the dashboard should not need a redesign to keep working.

### 5. WhatsApp-faithful identity model

Contacts cannot be keyed by a single raw JID.

We must support:

- PN identities
- LID identities
- alias mapping
- device variants
- group/newsletter/status identity differences

## Target Folder Structure

Create a new backend layout and move toward it route by route:

```text
src/
  server/
    app.js
    boot.js
    config.js
  transport/
    http/
      routes/
      schemas/
      hooks/
    socket/
      io.js
      channels.js
  domain/
    auth/
    users/
    sessions/
    contacts/
    chats/
    messages/
    groups/
    communities/
    newsletters/
    media/
    automation/
  infra/
    sqlite/
      control-db.js
      session-db.js
      migrations/
    baileys/
      session-socket.js
      auth-store.js
      event-pipeline.js
      projectors/
    logging/
    files/
  shared/
    ids.js
    time.js
    errors.js
    validators.js
```

The old code is a reference only while we migrate. The new implementation must not copy old business logic blindly.

## Database Strategy

## Core decision

Use:

- one global `control.sqlite`
- one `session.sqlite` per WhatsApp session

This is the best balance for retention, atomicity, simplicity, and low resource usage.

The earlier idea of multiple SQLite files per session was clean logically, but it is not the best default after the retention review. One SQLite per WhatsApp session gives us simpler transactions and lower overhead while still keeping sessions isolated from each other.

## Database split

### 1. `data/control.sqlite`

Global control plane for non-WhatsApp-domain concerns:

- users
- roles
- permissions
- login sessions
- API keys
- magic links
- system settings
- saved replies
- templates
- audit logs
- dashboard preferences

This DB should never store full chat/message/contact projections.

### 2. `data/sessions/<sessionId>/session.sqlite`

Per-session operational database with logical table groups for:

- Baileys auth and protocol state
- raw event ingestion
- replay checkpoints
- normalized read models
- message and contact projections
- session-local webhook delivery logs

Suggested logical table groups:

#### `auth_*`

- creds
- signal keys
- prekeys
- app-state sync keys
- device list
- lid mappings
- tctoken

#### `ingest_*`

- raw Baileys events
- raw sync payloads
- raw fetch snapshots
- projector offsets
- replay checkpoints

#### `proj_*`

- session_profile
- contact_unified
- contact_identifier
- contact_map_lid_pn
- chat
- message
- message_index
- group_profile
- group_participant
- community_profile
- newsletter_profile
- newsletter_message
- presence_state
- status_state
- call_log
- media_ref
- blocklist

This single DB is the append and projection source of truth for one WhatsApp device session.

## Why this split is selected

- global auth and control stays separate from high-churn message writes
- each WhatsApp session can be repaired, vacuumed, exported, or deleted in isolation
- raw-event append and projection updates can stay aligned inside one database transaction model
- fewer WAL and SHM files means lower overhead than three SQLite files per session
- event replay can rebuild projections without touching control-plane auth tables
- multiple active sessions do not fight over one giant file as much

## Why not three SQLite files per session

Three files per session would separate concerns physically, but it adds:

- more file descriptors
- more WAL and SHM overhead
- more cache overhead
- harder crash recovery reasoning
- weaker atomicity when a raw event write and a projection write need to stay aligned

For this app, a single writer per session is already the dominant pattern, so one per-session SQLite file is the more efficient default.

## Data Model Direction

### Contact model

Adopt the docs-driven unified contact pattern:

- `contact_unified` as the single read model row per person
- `contact_identifier` for every observed alias or JID
- `contact_map_lid_pn` for explicit mapping evidence
- `contact_fact_*` tables for names, photo, about, presence, and source evidence

Rules:

- never use raw JID as the only primary identity
- never invent PN or LID values that Baileys did not reveal
- never delete alias history
- all merges must be auditable

### Chat and message model

Model chats and messages in a WhatsApp-like split:

- chat list state separate from messages
- message metadata separate from large raw payload fields where practical
- raw payload retained for replay and unknown future fields
- receipts, reactions, edits, and poll results modeled as side tables where they are high-churn

### Group and newsletter model

Do not overload chats to represent everything.

Use separate tables for:

- group profile and participants
- community profile and links
- newsletter profile and newsletter messages

## Simple Query-First Projection Plan

### Core idea

Keep it simple:

1. Baileys event arrives
2. save raw event in `ingest_events`
3. update small normalized SQLite rows for the affected objects
4. read APIs query those saved rows
5. keep only tiny hot caches in memory

This reduces memory use because we stop retaining full contacts, chats, groups, participants, and messages for every active session inside Node.js.

### What should be saved as queryable rows

For each `session.sqlite`, keep query-first projection tables for:

- contacts
- contact aliases
- chats
- groups
- group participants
- communities and linked groups
- newsletters and observed participants
- messages
- message media
- reactions
- poll votes
- event responses
- calls
- presence
- status items

The current in-memory read object should stop being the main source of truth for these.

### Minimal table direction

Do not overcomplicate it. We only need a small set of projection tables:

- `proj_contact`
- `proj_contact_alias`
- `proj_chat`
- `proj_group`
- `proj_group_participant`
- `proj_community_link`
- `proj_newsletter`
- `proj_newsletter_participant`
- `proj_message`
- `proj_message_media`
- `proj_message_reaction`
- `proj_poll_vote`
- `proj_event_response`
- `proj_call`
- `proj_presence`
- `proj_status`
- `proj_checkpoint`

### Correctness rules

To avoid incorrect data:

- `ingest_events` remains the append-first source of truth
- every projector advances only by saved checkpoint
- projection updates must be replay-safe and idempotent
- each projected row should remember its latest `event_id`
- newer evidence must never be overwritten by older replayed data
- PN/LID mappings must only come from Baileys evidence
- alias history must be preserved instead of deleted
- broadcast, status, newsletter, and group JIDs must not be treated like normal direct contacts

### Read strategy

Reads should become query based:

- chat list reads from `proj_chat`
- contact list reads from `proj_contact` plus `proj_contact_alias`
- group info reads from `proj_group` plus `proj_group_participant`
- message list reads from `proj_message` and joins side tables only when needed
- newsletter/community/status screens read their own projection rows directly

Do not rebuild the whole session state just to answer one API call.

### Memory strategy

Keep memory small:

- one small projector checkpoint cache
- one tiny alias lookup cache
- short TTL response cache for safe read endpoints
- live runtime state that truly must stay in memory for the connected socket

Do not keep full retained maps for all contacts, all chats, all participants, and all messages for every active session.

### Runtime residency policy

The DB cleanup must not assume every session can be fully unloaded all the time.

We need two runtime modes:

- resident session runtime
- on-demand session runtime

#### Resident session runtime

Keep the Baileys socket connected and runtime loaded when a session has background obligations such as:

- webhook delivery that expects live event observation
- enabled automation flows or rules
- autorespond
- moderation or gatekeeper logic
- scheduled-message processing that may need live send retries
- any later always-on background feature

These sessions must keep observing events even if no dashboard tab is open.

#### On-demand session runtime

For UI-only sessions:

- keep retained data in `session.sqlite`
- allow chat/contact/group/message reads directly from SQLite projections
- if the user stops heartbeat for that session, unload the runtime from memory after an idle timeout
- if a later API call needs the live socket, auto-load and auto-connect that runtime on demand

This means heartbeat should control warm residency, not whether a session can ever be used again.

### API connection rule

Every route should fall into one of these:

- projection-only read
  - query SQLite only
  - no socket connect required
- live session action
  - if session runtime is not loaded or connected, auto-load and connect it
  - then execute the action

Examples:

- `chats/messages`
  - projection-only read
- `contacts`, `groups`, retained history/status/media metadata
  - projection-first read
- send, group mutation, newsletter mutation, privacy/profile mutation, pairing, live fetch helpers
  - auto-connect if needed

### Heartbeat rule

Heartbeat should become session-aware:

- dashboard sends the current active `sessionId` with login heartbeat
- server records which session is actively being viewed
- idle UI-only sessions can be unloaded when no recent heartbeat points at them

But heartbeat must not unload sessions that are marked resident for background features.

### Webhook rule

Webhook-heavy sessions cannot be treated like pure UI sessions.

If a session has active webhook subscriptions and we promise near-live event delivery, that session should stay resident and connected.

If later we want an optional low-resource mode, make it explicit:

- `resident` mode
- `on_demand` mode

In low-resource mode, webhook users must accept that no disconnected runtime can observe live events until it reconnects.

### Recommended default

Default behavior should be:

- central `control.sqlite`
- one `session.sqlite` per session
- query-first retained reads
- on-demand runtime for plain UI sessions
- resident runtime automatically enabled for sessions with background obligations

### Safe migration order

1. add projection tables beside current behavior
2. write event projectors into those tables
3. switch read routes one family at a time:
   - contacts
   - chats
   - groups
   - messages
   - newsletters/calls/status
4. compare old vs new outputs on the same live sessions
5. remove the old full-session in-memory model only after parity is proven

## Auth Redesign

## Problems to fix

The current login stack mixes:

- env super admin login
- API key auth
- dashboard login sessions
- magic links
- direct DB fallback in middleware

This is too easy to break.

## New auth design

### Authentication modes

Support these cleanly:

1. Dashboard login session token
2. API key
3. Magic link
4. Internal service auth if needed later

### Rules

- one auth middleware pipeline
- one token parser
- one principal object on request
- one permission resolver
- one audit logger

### Login session design

Store login sessions in `control.sqlite` only.

Each login session should have:

- session id
- user id
- source
- label
- created at
- last seen at
- revoked at
- user agent
- IP metadata
- hash or random token

Do not rely on multiple overlapping token names with separate logic paths.

## User, Login Session, and WhatsApp Session Relations

This relation model should be explicit and simple:

### `users`

Human dashboard accounts.

### `login_sessions`

Browser or app auth sessions.

Rules:

- one `login_session` belongs to exactly one `user`
- one `user` can have many `login_sessions`

### `wa_sessions`

Linked WhatsApp device sessions.

Rules:

- one `wa_session` has one owner user
- one owner user can have many `wa_sessions`

### `wa_session_access`

Delegated or shared access.

Rules:

- supports viewer, operator, and admin-like access per WA session
- allows non-owner users to work with a WA session without changing ownership

### Relation summary

- `users` 1 -> N `login_sessions`
- `users` 1 -> N owned `wa_sessions`
- `users` N <-> N `wa_sessions` through `wa_session_access`
- `login_sessions` do not own WA sessions directly
- `login_sessions` inherit access through their parent `user`

### Audit rule

Every action touching a WhatsApp session should log:

- `user_id`
- `login_session_id`
- `wa_session_id`
- action name
- timestamp

This gives clean traceability from browser login to WhatsApp session mutation.

### Login issue target

The first auth milestone must specifically resolve the current login fragility:

- normalize identifier input consistently
- make register-to-login flow deterministic
- centralize active and pending user checks
- ensure `me`, `login`, `logout`, and session heartbeat all use the same session service

## API Strategy

## Frontend requirement

The frontend UI and flow must remain the same.

That means the rewrite should preserve the current product behavior while using canonical root-level API groups such as:

- `/api/*`
- `/api/sessions/*`
- `/api/chats/*`
- `/api/contacts/*`
- `/api/groups/*`
- `/api/communities/*`
- `/api/newsletters/*`

## Internal strategy

Build the new backend in two layers:

1. Internal domain services with clean method contracts
2. One canonical HTTP surface rooted at `/api/*`

This keeps the UI stable while removing long legacy prefixes from the public contract.

## Route design rules

- every route gets schema validation
- every route calls a service, not direct SQL
- no route opens SQLite itself
- no route should know Baileys internals directly unless it is a dedicated session adapter module
- all route responses should keep current frontend expectations unless intentionally versioned later

## Realtime Strategy

Keep Socket.IO because the frontend already uses it.

Internally:

- route handlers publish domain events
- projector updates publish session-scoped socket payloads
- UI subscriptions remain session-based

Do not mix direct Baileys events with raw frontend socket payloads without normalization.

## Performance Rules

### Runtime rules

- keep Fastify logging on Pino
- use prepared statements everywhere
- avoid ORM overhead
- avoid repeated JSON parsing of the same stored payload in hot paths
- use WAL mode for every SQLite DB
- use pragmatic indexes only on real query paths
- keep large payloads out of hot summary tables

### Data rules

- append raw event once
- project incrementally
- batch write projector operations inside transactions
- use per-session DBs to reduce global lock contention
- keep search indexes local to domain DBs

### API rules

- prefer cursor pagination over large offset scans for messages
- never load large message histories when summary data is enough
- return compact session summaries for list endpoints

## Migration Strategy

## Phase 0. Freeze the contract

Before replacing routes:

- inventory every frontend endpoint used by the dashboard
- capture request and response shapes
- define route compatibility tests

## Phase 1. Build the new foundation

- add new backend folders
- add Fastify app bootstrap
- add config and logger
- add control DB and migrations
- add request principal and auth service

## Phase 2. Rebuild auth and dashboard control APIs

- login
- me
- logout
- login sessions
- user profile
- permissions
- saved replies
- templates
- magic links

This should remove the current login issue first.

## Phase 3. Rebuild session core

- create session
- connect session
- QR state
- pairing code
- disconnect
- delete session
- session config

At the end of this phase, the user can scan QR and validate live behavior.

## Phase 4. Rebuild event ingestion and projections

- Baileys adapter
- event log
- contact identity resolver
- chat and message projectors
- group/community/newsletter projectors

## Phase 5. Rebuild read APIs

- sessions
- chats
- messages
- contacts
- groups
- communities
- newsletters
- profile and privacy

## Phase 6. Rebuild automation and analytics

- scheduled messages
- automation rules and flows
- webhook logs
- analytics and stats

## Phase 7. Cutover and cleanup

- route contract frozen on canonical root `/api/*`
- current UI passes smoke tests
- old inline backend code removed after parity

## Testing and Validation Plan

### Compatibility tests

For each route family:

- compare current request payload shape
- compare required response fields
- compare error shape

### Session tests

- login
- me restore
- logout
- login-session revoke
- session create
- QR fetch
- pairing code
- reconnect
- delete session

### Projection correctness tests

- no missing contacts after history sync
- no unknown-contact duplication caused by PN/LID split
- group participants match projector output
- newsletter metadata and events project correctly

### Retention and identity invariants

- every inbound message author resolves to exactly one `contact_uid`
- every chat peer resolves to a `contact_uid` or a non-person entity type intentionally
- every group participant row resolves to a stable identity record
- no alias is dropped when a better PN/LID mapping is learned later
- no two active contacts claim the same canonical alias
- every raw event can be replayed without losing prior evidence

### Performance checks

Measure:

- cold boot memory
- active session idle memory
- contact sync throughput
- message list query latency
- login latency
- session list latency

## A/B Evaluation Policy

Every major technical decision should be logged in `log.md` with:

- Option A
- Option B
- optional Option C
- what criteria were used
- ratings
- the selected option
- why it won

Important honesty rule:

- if the comparison is design-based and not benchmark-based yet, log it as a design A/B decision, not a measured benchmark

## Deliverables

The rewrite is considered structurally ready when these are true:

1. New Fastify backend foundation exists
2. `control.sqlite` and per-session `session.sqlite` are in place
3. login and session auth are unified and stable
4. session connect and QR flow work
5. frontend still works without a UI redesign
6. contact identity uses unified contact plus identifier/mapping tables
7. raw Baileys events are stored and replayable

## Immediate Next Step

Start with:

1. route contract freeze
2. new backend scaffold
3. control-plane auth rewrite
4. session-core rewrite

The first live checkpoint for the user will be:

- session connect
- QR scan
- successful device login
- stable session restore

## Current Progress

As of this rewrite pass, these pieces are already in place:

- new session runtime and manager layer
- per-session `session.sqlite` layout
- clean session control router
- clean user-scoped session lookup router
- extracted self-service control routes for profile, prefs, API key, pins, saved replies, and templates
- dashboard QR retry behavior on the QR box
- logged-out and restart-required recovery handling
- retained raw Baileys event ingestion for connected sessions
- canonical root `/api/*` management and token route cutover
- frontend path cutover away from `/api/dashboard/*` and `/api/auth/*`

The remaining work is primarily route extraction, auth/control cleanup, and domain-model hardening. The frontend behavior stays the same while the backend is moved out of the legacy monolith one slice at a time.

## Execution Order

Use this order unless a live regression forces a higher-priority fix:

1. Root auth/session control routes
2. Auth and magic-link routes
3. User/profile/permission routes
4. WhatsApp session core routes
5. Contacts/chats/messages read-write routes
6. Groups/community/newsletter routes
7. Scheduling, automation, analytics, and auxiliary routes
8. Legacy handler cleanup and final parity pass

## Remaining Route Families

These are the route groups still living in the legacy entry file and should be moved into dedicated routers or services:

- `/api/newsletters/*`
- `/api/communities/*`

## Completed Slices

- Root API URL cutover to short `/api/*` paths
- Auth, login-session, magic-link, and session-link routes moved into `api/dashboard.js`
- Self-service control routes moved into `api/dashboard.js`
- Logs, support, stats, link preview, analytics, reply suggestions, and event attendance moved into `api/dashboard.js`
- Admin control, registration, user management, role permissions, and websocket stats moved into `api/dashboard.js`
- Session permissions, session group access, contact labels, group delegation access, and chat notes moved into `api/dashboard.js`
- Session access now uses `viewer|participant|admin`, and per-resource grants now support delegated users and session magic links for groups, communities, and channels
- Chats, contacts, messages, chat info, and group list reads now come from a retained-event read model in `api/read.js`
- Outbound compose/send routes now exist on the clean WhatsApp router for text, file, image, document, video, GIF, sticker, location, contact, and poll sends
- Scheduled messages, automation, gatekeeper, autorespond, group moderation, and n8n templates moved into `api/dashboard.js`
- 2FA, push subscription, and message search routes moved into `api/dashboard.js`
- `api/router.js` session access now honors `session_permissions` for shared-session visibility and route protection
- `session_resource_access` now replaces the old split group-access model and is the canonical store for resource-specific delegation
- Stats and analytics now read message activity from per-session WhatsApp storage instead of the removed global `messages` table

## Current Focus

The next WhatsApp route slices should build on the new retained-event read path instead of reviving the old monolith patterns:

1. chat write/actions
2. media read/download helpers
3. contacts mutations and labels parity audit
4. groups/community/newsletter action routes

The first chat action slice is now in place for:

- text send
- mark-read
- number lookup
- profile picture lookup
- presence subscribe/update

The second chat-state slice is now in place for:

- archive/unarchive
- pin/unpin
- mute/unmute
- disappearing-message updates
- block/unblock route support

The outbound compose slice is now in place for:

- quoted text replies
- mentions
- file upload sends
- image/document/video URL sends
- GIF/sticker sends
- location/contact/poll sends
- session-level guarded send pacing
- Baileys `getMessage(...)` lookup against the retained read model

The next action priority should stay on routes that unblock the current UI without duplicating backend models:

1. contact create/edit/hide/import parity
2. group metadata and participant action routes
3. community/newsletter action routes
4. remaining WhatsApp feature gaps such as poll-vote parity if Baileys exposes a clean supported path

Keep this UI contract pinned during the remaining WhatsApp API work:

- dashboard message history expects `newest-first`
- optimistic send inserts also assume `newest-first`
- older-message pagination currently sends a timestamp cursor and should remain supported unless the frontend is deliberately migrated
- socket events should keep matching the existing dashboard event names such as `message` and `message.sent`
- outbound sends should keep flowing through the single runtime safety queue unless an explicit admin override disables the soft limiter

This keeps the route surface organized while preserving the current frontend flow and avoiding duplicate backend models.

## Live Test Gate

Every slice should be validated with the real app flow:

1. Log in from the dashboard with the env admin account.
2. Use the current active WhatsApp session if it is already connected.
3. If the slice touches session creation or auth, scan QR through the dashboard flow.
4. Check `/api/me` or the relevant route group after each change.
5. Verify the current session still shows the expected state in `/api/sessions`.

If a slice changes WhatsApp identity, contacts, chats, or message projection, the test must also confirm:

- the live session still stays connected
- there are no duplicate or missing contacts in the read model
- the UI still renders the same way as before

## Git Milestones

Create git milestones at these points:

1. Control-plane auth and login-session rewrite complete
2. WhatsApp session core rewrite complete
3. Contact/chat/message projection rewrite complete
4. Group/community/newsletter rewrite complete
5. Automation and analytics rewrite complete
6. Legacy backend cleanup and final parity validation complete

## Completion Criteria

The backend rewrite is only done when all of these are true:

- no remaining route family depends on the old inline backend logic
- login and session restore are stable under live use
- QR regenerate, logout, restart-required, and reconnect flows are all handled
- the contact identity model does not create permanent duplicates from PN/LID drift
- raw Baileys events are retained and replayable
- the dashboard UI and flow still match the current product
- the implementation is small, DRY, and low-resource enough to keep self-hosting practical


## Bugs

- [x] Dashboard QR screens now continue no-store polling after rendering a code and replace the image when Baileys advances `qrSequence`; the session QR endpoint also blocks browser/proxy caching.
- [ ] Baileys rc14 live pair/send/receive regression is still awaiting a phone scan; login and QR generation are verified, but the final authenticated WhatsApp round trip cannot be claimed until `pair-test2` is paired.
- [x] Hosted sessions stuck forever at `connecting` now recover through the shared WhatsApp runtime: persisted `connecting` snapshots reload as restartable, live connects get a stale timeout, and keepalive/access paths close stale sockets before starting a fresh Baileys connection.
- [x] Hosted `?stoken=` session magic links now render the dynamic app shell with explicit no-store headers and tolerate a repeated first render, so a proxy/browser/server retry cannot cache or consume the link into the normal login page before the dashboard boots.
- [x] User-token magic-link logins now keep the top session switcher available for owned sessions, while session-scoped `?token=` and `?stoken=` links stay locked to their shared session.
- [x] Short session magic links opened as `/?stoken=...` now bootstrap through the server-injected scoped magic-link shell and authenticate follow-up API calls with `X-Magic-Token`, so visitors no longer fall through to the normal login page after token redemption.
- [x] Automation Run once links use Run once wording, show `1x` on the connection badge, skip only the run-once target on repeat matches or when any pending follow-up context is active, and continue downstream typing/lookup nodes; send waits now measure the gap from the previous completed send to the current send instead of sleeping from trigger time, delayed queued or bulk sends globally keep composing/recording presence visible until each message is sent, and control sends share the queue without fake typing.
- [x] Bot Service acknowledgement is now a Run once side branch, not the main path: live flow id 52 is enabled and sends acknowledgement once per chat/sender/day, while shared Run once code skips it whenever any pending follow-up context exists and `message_gate -> typing_presence -> lookup_requester` stays normal.
- [x] Pending follow-up replies now debounce in code: when a live incoming/mention message has active pending context, automation waits 60 seconds from the latest fragment and runs the flow once with combined text/message ids instead of sending multiple follow-up responses.
- [x] Avatar menu Magic Link visibility now falls back to role defaults when capability rows are missing, while still hiding Magic Link for users already logged in through a magic link; Run Once connection settings now use a cleaner header/key/TTL layout and auto-fill a key when enabled.
- [x] QR onboarding now persists the pending startup session id across browser refreshes, AI node config uses canonical `apiKey` / `accountId` fields, connection settings no longer duplicate branch/stop controls, Run Once is available from the link context menu, and stopped links only park their own target branch.
- [x] On-demand message history remains enabled after a session already has stored initial history, so older-message paging/backfill responses from Baileys are not silently ignored while avoiding redundant full sync on every reconnect.
- [x] Session onboarding connect is now idempotent by default and QR polling is single-flight, cache-bypassed, and backed off with jitter, so first-boot/linking reloads do not restart the same WhatsApp socket or rotate away the active QR unless `force=true` is requested.
- [x] Connected-session chat, group, and community lists now hydrate Baileys participating groups automatically when projected group data is missing, so first boot and first list load do not stay stuck on direct chats only.
- [x] Participating group/community sync now clears stale read/API caches and notifies the dashboard, so a recovered Baileys sync cannot remain hidden behind an older empty cached list.
- [x] Participating sync recovery now has automated regression coverage in `npm test`, so missing group/community projection repair breaks CI instead of only showing up as a blank dashboard.
- [x] Community group switcher, expanded group modal, Communities detail groups, and all-members popup now show immediately on click and defer expensive hydration/sort/render work until after the shell is visible.
- [x] Automation test suite now matches the current Logic validation path: `testCompactMergedNodeRequiredFields` expects `Logic needs logic blocks`, and `npm test` passes again
- [x] Baileys `connectionReplaced` sessions now stop reconnect thrashing: `DisconnectReason.connectionReplaced` (`440`) is persisted as stable `conflict`, keepalive/session-list hydration skips that state, and the dashboard renders it without triggering QR or session refresh churn
- [x] API session access is now lighter and safer: read-only permission checks use stored session summaries instead of instantiating Baileys runtimes, and live Baileys connections write a per-session local connection lock so another local app process cannot fight the active socket
- [x] Session metadata endpoints are now summary-only where possible: status, QR state, config read, profile-picture placeholder, webhooks read, delete, and disconnect no longer start a Baileys runtime just to authorize or inspect a session
- [x] Browser session heartbeat is now metadata-only and stale local connection locks are self-healing: dead-PID locks are cleared during restore/keepalive, while heartbeat/status/QR polling no longer starts or reconnects Baileys sockets
- [x] Automatic mark-read no longer creates browser console 404s when Baileys has not provided the app-state key yet; missing `myAppStateKey` is treated as a no-op mark-read result instead of a failed API response
- [x] API-owned WhatsApp session liveness is now always-on for stored-auth sessions: the session manager runs a backend keepalive loop, rehydrates authenticated sessions without browser heartbeat dependency, skips explicit manual disconnect/logout, and idle pruning no longer disposes authenticated reconnectable runtimes
- [x] Dashboard connection flicker is reduced: Socket.IO now prefers WebSocket over polling, repeated `connection.update` events no longer force a full `loadSessions()` refresh on every transient reconnect tick, and login heartbeat startup is idempotent so repeated `onLoggedIn()` calls do not stack background timers
- [x] Direct-chat timelines now render retained interactive/template business messages instead of blank timestamp-only rows: projected message reads rehydrate through the stored raw Baileys payload, interactive/template/button/list families normalize to shared message types, and projection repair now replays older `messages.upsert` and history events under v3 repair keys so existing preview/text gaps can be backfilled
- [x] PWA/browser console noise is cleaned up: the service worker no longer registers a no-op `fetch` handler, install-prompt suppression only happens when a custom install surface is actually shown, and dashboard mark-read/unread calls now use the canonical `/api/chats/action` route with legacy fallback instead of spamming `POST /api/chats/mark-read` 404s
- [x] Public-hosting security hardening now blocks sensitive repo/data/session paths before static serving, rejects weak API keys, prevents stale env-admin DB password fallback, requires strong magic-link secrets in production, disables wildcard CORS by default in production, makes public registration pending by default, lowers the default JSON body limit, rotates the local `.env` secrets, and documents reverse-proxy-only deployment for domain hosting
- [x] Public registration is now invite-only: normal login pages hide the Register tab, `/?invite=<token>` opens the invite registration flow, `/api/register` rejects unauthenticated public registration without a matching unused registration invite, admin user creation still works, and User Links can create one-time registration invite URLs
- [x] Status viewer timers are smarter and interactive: image/text/fallback statuses keep doubled minimums, longer visible text/captions extend within capped limits, and the active timer/video pauses while the user holds the status, focuses the reply box, or the browser tab is hidden before resuming with progress preserved
- [x] Automation stop links now stop before the target node runs across runtime execution, Play/Test traces, graph validation, and edge-order cases, so stopped trigger or condition/logic branch connections no longer continue into the next node
- [x] Automation Add Node now keeps the generated node ID editable at the end of the form before creation, preserves a user's custom ID through create-time field refreshes, and blocks blank, invalid, or duplicate IDs before inserting the node
- [x] Dashboard standby CPU is reduced: high-frequency group presence updates now patch only the visible online badge instead of reconciling the full chat list, socket message/revoke renders are animation-frame batched, hidden tabs defer expensive socket-driven UI refreshes until visible again, and scheduled-message processing is capped plus adaptively delayed so idle standby does not poll the queue unnecessarily.
- [x] Automation flow-list rows no longer show the per-flow export icon, saving row space while keeping export available from the flow context menu
- [x] Automation flow canvas drag now pans the builder by default instead of drawing a rubber-band selection box, while box selection remains available through the Box Select toolbar control or Ctrl-drag on the canvas
- [x] Automation flow node position changes now save to the flow record on drag release, so reopened flows keep the same canvas layout
- [x] Automation flow canvas now supports Undo and Redo for node-position edits with toolbar buttons plus Ctrl+Z / Ctrl+Y keyboard shortcuts
- [x] Automation flow drag-save no longer replaces live canvas node objects, so dragging one node does not block dragging another node afterward
- [x] Automation multi-select delete now removes all selected blocks and connected links, persists the flow record, supports Delete/Backspace, and remains undoable
- [x] Automation links now expose a context menu for stop/delete actions, and multi-select node context menus now provide vertical/horizontal alignment plus uniform spacing actions without keeping stop inside the connection settings popup
- [x] Automation flow canvas now has scoped zoom controls plus Ctrl+wheel and Ctrl +/- keyboard zoom that only affect the flow canvas when the pointer is inside it
- [x] Automation flow nodes no longer render cut off at the canvas edge; loaded/imported/saved node positions are normalized into a visible safe area and dragging cannot move blocks back into the clipped top-left zone
- [x] Automation builder now opens as a dedicated `/automation?session=...` page instead of a dashboard modal; the builder code and API router live under the root `automation/` folder, the sample-flow importer was removed, node/link clicks open their settings reliably, node settings use one compact Config & fields panel with required/missing status and upstream field visibility, without duplicate Block/badge, saved test-data blocks, or a Connections tab, link map badges open a dedicated compact connection settings modal, runtime-supported node config fields are exposed for conditions, location, poll, audio, document, and block-contact nodes, WhatsApp-linked node fields share a search-and-pick rule for chats/contacts/JIDs/phones, Play asks for manual initial test data with known owner JID/phone prefilled, required-field validation, and explicit save/load test-data presets, and flow test logs show a step-by-step overview with trigger nodes, timing, inputs/context/outputs, mapping, scrollable accordion detail sections, and click-through detail modals
- [x] Compose Contact attachment now opens a WhatsApp-style contact-share picker instead of a manual name/phone form: it searches/paginates saved contacts through the shared contact identity path, supports multi-select chips, keeps the send arrow disabled until a contact is selected, and sends via Baileys' `contacts` payload
- [x] Compose paperclip menu now matches WhatsApp Web-style attachment placement: Document, Photos & videos, Camera, Audio, Contact, Poll, Event, and New sticker are exposed there, with Poll/Event still group-only; app-only VCF, URL media/document, GIF search, and Location shortcuts were removed from the paperclip affordance
- [x] Pending scheduled messages now appear in the active chat timeline as outbound bubbles with a Scheduled/Failed icon in the outgoing delivery-status slot, a visible context menu for send-now/edit/delete, in-place schedule create/edit/delete updates without reloading the chat pane, failed-row retry/edit recovery, and a per-chat scheduled API filter so chat bubbles do not depend on the session-wide scheduled list window
- [x] Poll votes now show immediately after sending because successful local poll-vote relays project a Baileys-shaped `messages.update` poll update into `proj_poll_vote`, history-sync poll updates are replayed from raw history messages, and the poll bubble detects the current user's object-shaped vote identity when marking the selected option
- [x] Poll-result reads now merge embedded Baileys `raw.pollUpdates` from retained poll messages with `proj_poll_vote`, so older/synced polls whose vote evidence lives on the poll message itself show the same counts as WhatsApp instead of `0`
- [x] Poll cards now use the shared WhatsApp-style result layout in every chat: select hint under the question, option check state, count/avatars on the right, progress bar under each option, and a centered `View votes` footer instead of percentage text plus a `No votes` footer
- [x] Reaction summaries now merge embedded Baileys `msg.reactions` with newer projected `reactionMessage` rows instead of replacing the embedded set, and reaction detail rows prefer meaningful API names over phone fallback labels
- [x] Numeric Baileys system stub codes no longer leak into message text or chat previews; projection/read paths now normalize through `proto.WebMessageInfo.StubType`, existing `session_moibze54_1b5unj` rows were repaired, and exact chat `120363407000323459@g.us` renders the latest participant-add event as a readable joined-the-group row instead of `27`
- [x] Community linked-group join system messages now render as `joined from community` instead of `joined from a linked group`, matching WhatsApp/community wording while keeping Baileys stub handling unchanged
- [x] Community linked-group clicks now join directly without an extra confirmation-style invite lookup; the dashboard uses a linked-group join path first and falls back to invite-code join only when a real code exists, so community subgroup clicks no longer fail with `link not found`
- [x] Community linked-group rows now detect joined groups from the broader known group-chat set instead of only the currently visible chat slice, so already-joined subgroups stop showing `Can join` when the main chat list is filtered or paginated
- [x] Community linked-group joined-state hydration now treats normalized `@g.us` rows as group chats even when a caller does not provide `isGroup`, so the full joined-group refresh actually populates the known-group set instead of silently skipping raw Baileys group metadata rows
- [x] Community Groups list rendering now normalizes equivalent community subgroup fields (`subgroups`, `linkedGroups`, and `groups`) in the dashboard cache and fallback readers, so announcement-group Community Groups cards and Communities rail counts do not disappear when the API serves one equivalent field instead of another
- [x] Group leave system messages now retain and reuse the participant identity that Baileys already revealed before a remove event deletes the current member row, so shared message reads stop falling back to `a participant left the group` when sender/contact evidence is available
- [x] Reaction details popup now resolves reactor names/avatars through the shared identity path, warms direct reactor avatar/profile caches when messages load, refreshes weak rows after hydration, and opens the reactor's direct chat from the row/name/avatar
- [x] User, session, and group magic-link creation now exposes a One-time link setting; unchecked links are stored as reusable and continue to resolve until expiry or revocation
- [x] Group-scoped public magic links now stay locked to the shared group even if the URL is changed to another `chat=` or `screen=contacts`; scoped backend reads/writes reject mismatched chat/contact/status targets
- [x] Magic-link roles now separate public/viewer/support/group-operator behavior: public rows and reads are obfuscated, support links hide groups and the Groups filter and are denied group metadata/profile/community routes, group-operator links must be scoped to one group and cannot navigate contacts/direct/status/community/channel/profile/calls areas, and scoped list caches no longer bleed across magic tokens
- [x] Identity display order should be consistent everywhere: display/saved name first, then verified name, short name, push name, and phone number before any raw ID fallback
- [x] LID-only identity evidence no longer writes the LID into PN/JID/phone-style projection fields; LID stays in `lid_jid` / participant/message sender LID fields while `canonical_jid`, `pn_jid`, `sender_pn_jid`, participant PN JIDs, and phone columns remain blank until Baileys reveals a real PN mapping
- [x] System-message participant rendering now accepts already-resolved name-only actor objects before falling back to neutral participant text, while still avoiding raw LID display when Baileys has not revealed a PN/name
- [x] Identity labels now render with WhatsApp-style source markers: display/contact names stay plain, verified names and notify/push/short names show as `~Name`, and phone fallbacks stay plain
- [x] Participant/member list identity now uses the same display order as chats: display/name first, then verified `~Name`, then notify/push/short `~Name`, then phone number
- [x] Direct chat and info-pane name rendering now use the source-aware resolver instead of falling back to low-rank `name`, `chat.name`, or `info.name` values
- [x] Identity name selection is centralized for backend projection/API/cache paths and browser rendering paths: `api/whatsapp/identity.js` controls server/read-model/database-visible labels, while `dashboard/app-core.js` exposes the same rule through `window.WhatsApiIdentity` for dashboard callers
- [x] Direct LID chat headers no longer downgrade to `Unknown` after async profile refresh; shared profile normalization and dashboard direct-chat display paths now keep the observed LID label when Baileys has not revealed a PN/name
- [x] Weak direct-contact labels such as `Someone` and `Other Business` should not be treated as real names; shared identity display paths now fall back to the known phone number or raw LID instead
- [x] WhatsApp number-change system messages now render as one old-to-new phone-number line and suppress short-window reciprocal duplicate rows, with the same canonical event used for contact-number-change automation/webhook output
- [x] First QR-link bootstrap now rerenders session status immediately on socket updates and shows a short-lived `Connected, syncing...` label until the first chat list refresh completes, so a newly scanned session no longer jumps straight from QR into a stale saved label with no visible progress
- [x] First-launch empty-session bootstrap no longer creates a second session while the first auto-created QR session is still pending, because the dashboard now reuses the in-flight QR bootstrap session instead of treating the same empty session list as a fresh create trigger
- [x] First-launch QR reload now reuses the pending bootstrap session when no session row exists yet, so clicking or retrying the QR box during startup cannot create another duplicate session before the first one appears in `/sessions`
- [x] Automatic startup bootstrap now reuses an existing orphan `session_*` pending session before generating a fresh ID, so reloads do not keep accumulating duplicate unl inked startup sessions while manual “Add new session” still creates a real new one
- [x] First-launch onboarding now uses a staged WhatsApp-like startup and phone-link flow: the splash shows meaningful secure-startup progress, the QR screen itself has setup/loading/ready/pairing/error states before the QR exists, and first-session linking no longer feels like separate generic loading and QR flashes
- [x] Add-session onboarding now stays pinned to the newly created phone-link session instead of snapping back to an older connected phone during `loadSessions()`, and QR-ready startup sessions now persist their current QR image so the same scannable code survives runtime reload/reconcile churn
- [x] Dashboard UI noise from chat reload churn is reduced: duplicate `loadChats()` / `/chats/lists` requests for the same session/filter/search now coalesce behind a single in-flight load with 429 cooldowns and a single empty-state retry timer, while optional avatar profile-picture fetches stop firing when the session is offline and flush their queue into cooldown after the first 429
- [x] Retained offline-session UX is now explicit instead of noisy: reconnecting sessions show a synced-history banner and reconnect-aware composer/empty-state copy, while offline retained chat lists stop rendering the fake infinite-scroll `Loading...` sentinel
- [x] Community linked-group projection no longer collapses to a one-group fallback after a retained or partial live read; Baileys-linked subgroup data is preserved, subgroup `linkedParent` evidence writes a shared parent link, forced community-map refreshes bypass stale cache, and the header switcher/community panel recover all linked groups for `120363424344150564@g.us`
- [x] Group participant counts now de-duplicate Baileys-revealed PN/LID aliases in the shared projected read path, so the chat header, chat-list count, info-pane member count, and full participant list agree for groups like `120363405917985506@g.us`
- [x] Mobile chat headers now move `Search in chat` and `Chat info` into the 3-dot menu at `<=767px`, and the community switcher collapses from the text pill to an icon-only trigger on the same breakpoint
- [x] Community detail rows and the header switcher now share visible group-type icons and avatar rendering on desktop/mobile, the Communities group card uses its own scroll container, and the row/button styling no longer falls back to white browser-default states on hover/focus
- [x] Community group lists now split linked groups into WhatsApp-style `Joined` and `Can join` sections in both the Communities panel and header switcher, use eye icons for viewable joined groups and plus icons for joinable groups, and recover meaningful community/group names from identity/community-map evidence instead of showing raw LID/JID fallback labels
- [x] Community linked-group UI is now more compact across the header switcher, full groups modal, and Communities detail panel, and announcement-group description display now prefers the parent community description while still keeping distinct announcement info when present
- [x] Communities sidebar no longer shows community descriptions in the list/detail hero; the community description now lives on the announcement-group profile surface, where admins can edit it through the community description route
- [x] Projected message history now exposes Baileys `msg.reactions` embedded on target messages, so older history images/texts show reaction counters even when there are no separate projected `reaction` rows
- [x] Chat list ordering now follows WhatsApp-style ordering with pinned chats first and the remaining rows newest-to-oldest by visible last-message/conversation timestamp across projected reads, retained fallback reads, cached browser rows, pagination merges, and live socket patches
- [x] Chat-list recency now ignores preview-only/system-only projected rows, so presence or metadata timestamps cannot push chats with no visible latest message to the top
- [x] Message history sync now replays retained Baileys `messaging-history.set` payloads into `proj_messages`, emits `history.sync` to the dashboard after projection, and requests Baileys on-demand history when local older-message paging is exhausted
- [x] Baileys history sync now follows WhatsApp/Baileys defaults instead of local retained-history gating: full-history sync is requested and every processable history notification is accepted unless `BAILEYS_SYNC_FULL_HISTORY=false` explicitly disables it
- [x] Full-history sessions now use Baileys' documented desktop browser descriptor (`Browsers.macOS('Desktop')`) so WhatsApp sees a desktop companion while `syncFullHistory` is true and can return deeper message history
- [x] Startup older-history backfill now uses retained raw Baileys message keys before projected chat ids, preserving PN/LID anchor identity for WhatsApp/Baileys on-demand history requests, and weak contact-only history events no longer suppress message backfill
- [x] Saved WhatsApp phone-contact names now have first priority in shared identity records and dashboard UI, with profile/chat hints, notify/push names, and verified/business labels ranked below them
- [x] Masked browser-cache phone labels and weak LID-only contact shells no longer outrank richer saved/contact-sync identity rows, and old browser-cache names are demoted below real saved-contact evidence on startup
- [x] Contact display-name rank now flows through backend contact/chat-info records and browser identity merges, so UI surfaces can tell saved-contact names from lower-priority browser/profile fallbacks instead of treating every `name` as saved
- [x] Live presence now reaches the dashboard: Baileys `presence.update` is emitted over Socket.IO, participant-scoped group presence is fanned into the active subscribed group, direct headers show `online` or the phone number, group headers show participant/online counts, and typing renders in the chat area bubble instead of the header
- [x] The composer no longer shows a local self-only `You: typing...` row while the current user types; outgoing presence updates still run for remote recipients
- [x] Event message cards now match WhatsApp's compact event preview: no side RSVP column, no split View responses/Join footer, WhatsApp-style date/time text, and a single bottom Respond dropdown backed by the existing Baileys RSVP response path
- [x] Message edits now update the retained/projected local message body, edited flag, chat preview when applicable, and active dashboard timeline instead of only updating WhatsApp remotely
- [x] Video uploads now use Baileys' native video path only for MP4/M4V/3GP-style files and fall back to document sends for other video containers, while the dashboard pickers allow common video extensions and the JSON body limit matches the 64 MB UI cap after base64 overhead
- [x] Compose attachment options now match chat type for poll/event creation: group chats show Poll and Event, direct chats hide them, and the send API rejects poll/event creation for non-group JIDs using Baileys `isJidGroup`
- [x] Poll voting now replaces a voter's previous selected options instead of accumulating stale rows, incoming WhatsApp poll-update messages are decrypted/projected through Baileys semantics, and dashboard poll bubbles/details show WhatsApp-style result bars, percentages, voter avatars, current selection, and vote details
- [x] Large community announcement deep links no longer hang the browser: the info pane now samples automatic participant identity work, renders only a small member preview until `View all`, avoids the slow linked-groups live call when the community map already has siblings, and chat rows receive the community name from the initial projected chat payload/cache
- [x] Community Groups and Common Groups info-pane lists now show a 5-row preview with a searchable full-list modal, and the community header switcher now has search while keeping the selected group pinned at the top
- [x] Clicking a linked group from the Communities rail now keeps the Communities sidebar/detail view open while restoring the main chat header, message area, and composer/footer for that selected community group instead of forcing a handoff back to the Chats rail; announcement-only groups on that screen keep a visible disabled footer with the admin-only notice instead of hiding the footer entirely
- [x] Thin one-group community linked-group reads no longer stop at the retained announcement-only fallback by default: the dashboard now forces a linked-group refresh for that shape, and `/api/communities/linked` now attempts a live session reconnect/fetch before falling back to retained community rows
- [x] Info Overview now renders available descriptions across direct contacts, business profiles, groups, channels, and community announcement groups; channel info no longer stops at `Loading...` after setting the subtitle
- [x] Composer presence and send controls now follow WhatsApp-like desktop/mobile behavior: remote typing appears in the header subtitle instead of the compose area, empty compose shows the mic button, typed text shows the split send/schedule button, and schedule uses the current compose text without a duplicate message field
- [x] Sent messages could be retained by Baileys but missing from the projected chat list when `messages.upsert` was read before being projected; outbound upserts are now projected from the raw payload first, retained gaps are repaired, delivery ack updates are preserved, and projected chat rows hydrate a visible last message for the dashboard
- [x] Direct group deep links no longer block on sidebar-wide group participant materialization or retained-event JSON scan fallback before opening the requested chat
- [x] Group participant popups and New Chat now share avatar hydration, direct-chat navigation closes participant popups, direct JID opens get a fallback header/info pane from contact profile data, and New Chat contact paging continues on scroll
- [x] Community announcement group deep links now carry parent-community evidence into chat/info rows and refresh the active header/info pane after the community map loads
- [x] Dashboard chat list now filters out contact-only rows with no last-message evidence, and cached browser rows use the same rule so empty contacts do not reappear from stale cache
- [x] Chat opening and info panes now render primary data before optional call logs, direct profile hydration, or group metadata fetches finish, and weak direct-chat server hydration is time-bounded so panels do not hang on a live profile lookup
- [x] Info pane refreshes now preserve the active Media, Links, or Docs tab when reloading the same chat, reset to Overview only on chat switch, and no longer throw from the group join-request card due to an undefined admin flag
- [x] Self number names not showing
- [x] Status type showing in chat
- [x] Dashboard-facing contact, group, community, and newsletter routes were still falling through to the clean-foundation `501` fallback
- [x] `index.js` bootstrap tail is now reduced to composition-only wiring, with web-push, process-guard, realtime, maintenance, docs, observability, app-shell, server-shell, and rate limiting extracted into dedicated modules
- [x] The shared WhatsApp read path now uses query-first SQLite projections plus retained-event replay fallbacks instead of the old long-lived full-session read model, so many active sessions no longer retain large contact/chat/message maps in RAM just to serve read APIs
- [x] Runtime residency cleanup now includes browser-driven session heartbeat, so active UI-only sessions can stay warm safely while disconnected non-background runtimes are still prunable when idle
- [x] `session.sqlite` schema now has dedicated projection-table groundwork for contacts, aliases, chats, groups, group participants, communities, linked groups, newsletters, newsletter participants, messages, message media, reactions, poll votes, event responses, calls, presence, status, and projector checkpoints so the later query-first cutover can move off large in-memory objects safely
- [x] live session retention now writes the first projection families directly into `session.sqlite` for contacts, aliases, chats, groups, group participants, messages, media metadata, presence, calls, and projector checkpoints, so the later read cutover can move off RAM incrementally without changing webhook/API/automation runtime behavior
- [x] common WhatsApp read endpoints now query `session.sqlite` first for contacts, chat list, and chat info, with fallback to the older rebuild-in-memory read path when projections are not ready yet
- [x] message-heavy read endpoints now query `session.sqlite` first for message list, media list, raw message lookup, socket message lookup, and action anchors, with fallback to the older rebuild path when needed
- [x] live session retention now also writes newsletters, newsletter participants, status rows, reactions, poll votes, and event responses into `session.sqlite`, and the matching newsletter/call read endpoints now query those projection tables first
- [x] community metadata and linked-group structure now project into `session.sqlite`, and the shared community read path can serve projected community rows when live runtime fetches are unavailable
- [x] disconnected community routes now use the projection-backed community read path instead of returning empty by default, so retained community metadata and linked groups remain readable without a live runtime fetch
- [x] poll-results and event-response reads now query `session.sqlite` first through `proj_poll_vote` and `proj_event_response`, with fallback to the older rebuild path when projection rows are not ready yet
- [x] older `session.sqlite` files now auto-migrate the expanded `proj_chats` and `proj_messages` schemas and replay retained Baileys events when core projection families are still missing, so real retained sessions can populate chats and messages instead of only contacts after restart
- [x] retained `messaging-history.set` data now projects into SQLite for contacts, chats, groups, and messages too, so startup replay can recover group subjects and older history-backed chat names without depending on the in-memory rebuild path
- [x] retained status reads now come from `proj_status` joined to projected messages and media metadata, so status list/viewer paths no longer depend on the generic in-memory chat model for historical status rows
- [x] message search and session metrics now query `proj_messages` first, so those heavier dashboard/helper reads no longer need to walk the full in-memory message map when SQLite projections are available
- [x] group list reads now query `proj_group` directly instead of depending on the general chat list, so retained group subjects and membership counts can survive even when chat projections are thinner than the group projector
- [x] call-list helpers now trust `proj_calls` as the first read source, including authoritative empty-call sessions when no retained call events exist, so call reads stop forcing the full in-memory model just to discover there is no call history
- [x] newsletter list and observed newsletter-participant helpers now trust `session.sqlite` as authoritative even for empty sessions when no retained newsletter events exist, so those reads stop waking the full in-memory model just to return an empty result
- [x] generic message iteration now trusts projected message rows too, so shared helpers that scan messages can stay query-first and avoid waking the legacy in-memory model when `session.sqlite` already owns the message truth
- [x] raw retained call-event fallback now decorates calls from projected contacts and chats in `session.sqlite`, so shared call helpers can stay query-first even before `proj_calls` exists for an older session copy
- [x] chat-scoped call history now resolves its target chat from projected chat rows first too, so call-by-chat reads do not need the full session model just to resolve aliases and permissions when SQLite already knows the chat
- [x] newsletter list authority now also trusts `proj_chats.chat_kind='newsletter'`, so retained newsletter chats can surface from SQLite even before richer newsletter metadata rows have been projected
- [x] observed newsletter-participant fallback now replays retained Baileys `newsletter-participants.update` events from `session.sqlite` and resolves names from projected contacts first, so that helper no longer needs the full in-memory model when raw retained newsletter events already exist
- [x] poll-results and event-response fallback reads now rebuild from retained SQLite event replay before touching the long-lived cached session model, so engagement helper reads stay query-first even when projection rows are missing
- [x] live group-metadata ingest now writes the fetched metadata back into `session.sqlite` and only patches the read-model cache when it is already warm, so `/groups/metadata` no longer forces a long-lived in-memory session model just to retain participant names and group settings
- [x] projected message reads now resolve sender identity from projected group participants and projected contacts too, so fresh SQLite-backed group metadata can improve sender names without needing a warm in-memory read model
- [x] shared contact-directory helpers now stop warming the long-lived cached session model when projections and retained SQLite replay are absent, so empty or cold sessions return direct empty contact results instead of building RAM state unnecessarily
- [x] the remaining shared chat/message/contact/newsletter helper fallbacks now use retained SQLite replay or an already-warm cache only, so cold sessions no longer wake the long-lived cached read model just to answer ordinary empty or retained reads
- [x] the legacy in-memory read-model cache and `model(sessionId)` warm path are now removed from the shared read layer, so `read.js` falls back only to retained SQLite replay or direct empty results instead of maintaining a parallel long-lived RAM cache
- [x] the final newsletter-participant fallback branch now uses the lightweight retained chat replay too, so that helper no longer wakes the long-lived cached session model at all
- [x] contact-directory helpers now rebuild lightweight retained contacts directly from `session.sqlite` events when `proj_contact_unified` is missing, so contact reads can stay SQLite-first without waking the full session model
- [x] chat, group, chat-info, and newsletter list fallbacks now replay lightweight retained chat state directly from `session.sqlite` events before touching the cached session model, so those helpers stay SQLite-first even when chat projection tables are missing
- [x] message-heavy fallback helpers now replay lightweight retained chat state from `session.sqlite` too, so message list, raw lookup, media list, action anchors, and contact search no longer need the full cached session model when projection tables are missing
- [x] the remaining generic iterator and metrics fallbacks now use the lightweight retained SQLite replay too, and the final contact helpers now try that same retained replay before the long-lived cached session model
- [x] session manager restore now keeps disk-backed session summaries for every `session.sqlite` but only instantiates resident runtimes when a session should auto-reconnect or is explicitly accessed, so the API/UI can still list all sessions without preloading full runtimes into memory
- [x] manager now prunes idle disconnected runtimes that have no webhook, automation, autorespond, moderation, or gatekeeper obligations, so non-resident sessions can fall back to disk-backed summaries without losing the visible session list
- [x] cleanup, log-retention, media-cleanup, auto-archive, scheduled-message, and idle-runtime maintenance loops now live in `api/core/maintenance.js`, so `index.js` no longer owns the whole maintenance scheduler directly
- [x] dashboard app-shell rendering and the shared in-memory API rate limiter now live in dedicated `api/ui/app-shell.js` and `api/core/rate-limit.js` modules, so `index.js` no longer owns those inline responsibilities directly
- [x] Swagger UI and OpenAPI JSON route wiring now live in `api/ui/docs.js`, so `index.js` no longer owns docs setup directly
- [x] health and WhatsApp API request-observability wiring now live in `api/ui/observability.js`, so `index.js` no longer owns those inline handlers directly
- [x] Express view-engine setup, CORS/body-parser setup, static asset serving, service-worker route, and default 404/500 handlers now live in `api/ui/server-shell.js`, so `index.js` no longer owns the generic HTTP shell inline
- [x] message helper reads now treat projected message state as authoritative through checkpoints too, so search, metrics, message list, raw lookup, and chat-action anchor helpers stop falling back to the full in-memory model when `session.sqlite` already owns that truth
- [x] group-list helpers now treat projected group state as authoritative through `live_groups` checkpoints too, so sessions without retained group history can stay query-first instead of falling back to the generic chat/read-model path
- [x] status-history helpers now treat projected status state as authoritative too, so sessions without retained status history can answer an empty `status@broadcast` read directly from SQLite instead of waking the legacy read-model
- [x] contact and chat helper reads now treat projected empty sessions as authoritative too, so empty sessions can return direct empty contact/chat results from `session.sqlite` instead of falling back to the legacy in-memory model
- [x] poll-result and event-response helpers now treat projected engagement state as authoritative too, so sessions with no `messages.update` engagement history can return empty poll/event results directly from SQLite instead of falling back to the legacy read-model
- [x] Duplicate user and link route ownership was pruned so the active user/account/link/security surface now lives under `api/auth/*`
- [x] Control-plane routes for sessions, permissions, QR generation, and scoped resource access now live in `api/ui/control.js`
- [x] Login, login-auth/session management, profile, preferences, API-key, avatar, and system-settings routes now live in `api/auth/account.js`
- [x] WhatsApp operator-tool routes for scoped resource access and scheduled messages now live in `api/whatsapp/tools.js`
- [x] Automation, flow, gatekeeper, autorespond, group-moderation, and n8n template routes now live in `api/ui/automation.js`
- [x] 2FA and push-subscription routes now live in `api/auth/security.js`
- [x] API modules were regrouped under the reduced domain folders `api/auth`, `api/ui`, `api/whatsapp`, and `api/core`, with `api/index.js` owning the top-level route map
- [x] Shared API helpers for HTTP errors, DB access, and common session-scope checks were extracted into `api/core/http.js` and `api/core/route-utils.js`
- [x] Non-WhatsApp private overlays for message pins, chat notes, contact labels, support context, and event attendance were removed from the API, UI, and startup schema
- [x] Non-WhatsApp authoring helpers for saved replies, message templates, and AI reply suggestions were removed from the API, UI, and startup schema
- [x] Non-WhatsApp link-preview scraping was removed from the API, composer, message rendering, and dashboard styling
- [x] Non-WhatsApp monitoring endpoints for `/api/stats`, `/api/stats/timeline`, `/api/analytics`, and `/api/websocket/stats` were removed from the API, dashboard menus, and admin/about overlays
- [x] Newsletter and community route families now live behind dedicated route modules plus extracted service helpers, so they are fully off the legacy entry flow
- [x] Community route registration now lives in a dedicated `api/whatsapp/community.js` module instead of staying inline inside the main WhatsApp router; newsletter routes remain for the follow-up extraction pass
- [x] Newsletter and channel route registration now lives in a dedicated `api/whatsapp/newsletter.js` module instead of staying inline inside the main WhatsApp router
- [x] Profile, contact-lookup, call-link, privacy, and blocklist route registration now lives in a dedicated `api/whatsapp/profile.js` module instead of staying inline inside the main WhatsApp router
- [x] Business catalog, product, business-profile, label, and quick-reply route registration now lives in a dedicated `api/whatsapp/business.js` module instead of staying inline inside the main WhatsApp router
- [x] Contact mutation route registration now lives in a dedicated `api/whatsapp/contact.js` module instead of staying inline inside the main WhatsApp router
- [x] Group list, metadata, join-request, participant, invite, and settings route registration now lives in a dedicated `api/whatsapp/group.js` module instead of staying inline inside the main WhatsApp router
- [x] Admin recovery and debug route registration now lives in a dedicated `api/whatsapp/admin.js` module instead of staying inline inside the main WhatsApp router
- [x] Request-level permission handling now lives in a dedicated `api/core/permissions.js` module with separate helpers for system capability checks, WhatsApp session access or capability checks, and WhatsApp resource access checks
- [x] Chat, contact-list, message, bulk-status, presence, and chat-info route registration now lives in a dedicated `api/whatsapp/chat.js` module instead of staying inline inside the main WhatsApp router
- [x] Message-list, media-download, message-action, poll-response, bulk-send, status-send, and canonical `/api/send` route registration now lives in a dedicated `api/whatsapp/message.js` module instead of staying mixed into `api/whatsapp/chat.js`
- [x] Router-owned WhatsApp live-read caching and scoped local-contact overlay state now live in a dedicated `api/whatsapp/state.js` module instead of keeping in-memory state and cache invalidation logic inside `api/whatsapp/router.js`
- [x] Session lifecycle routes now live in a dedicated `api/whatsapp/session.js` module, and call-list plus invite routes now live in dedicated `api/whatsapp/call.js` and `api/whatsapp/invite.js` modules instead of staying inline inside the main WhatsApp router
- [x] WhatsApp module filenames now use shorter names like `admin.js`, `chat.js`, `session.js`, `read.js`, and `runtime.js` instead of the older `*-routes.js`, `session-read-model.js`, and `session-runtime.js` filenames
- [ ] Contact mutation follow-up is now narrowed to the remaining identity-merge drift after Baileys contact sync catches up; delete propagation timing and alias-aware contact removal are fixed
- [x] Shared contact identity resolution now merges active participant evidence with saved contact maps before UI rendering, and group participant rows from the read-model are enriched from contact aliases instead of staying as thin raw participant records
- [x] Shared identity output now follows WhatsApp-style contact priority by preferring the saved phone-contact name over thinner participant, push, notify, or business-style labels whenever that direct-contact evidence already exists
- [x] Baileys `lid-mapping.update` and `groups.upsert` are now replayed into the shared read-model so PN/LID aliases and richer group participant contact fields survive beyond the live UI state
- [x] Dashboard identity alias matching now indexes bare digits from Baileys JID and LID evidence too, so numeric `@mention` chips and live participant lookups can resolve against LID-only participants instead of assuming every mention is a PN JID
- [x] Live `/api/groups/metadata` participant normalization now resolves cached participants and contact directory rows through PN, LID, and digit aliases together instead of only one chosen participant JID
- [x] Shared contact-directory indexing now keeps `jid`, `pnJid`, and `lid` aliases for every contact instead of only one chosen JID, so all API helpers that consume the directory can resolve the same person across PN and LID forms
- [x] Dashboard contact-cache loading and mutation now index PN/LID aliases the same way and patch delete or hide changes immediately instead of waiting only for a later refetch
- [x] Local contact overlays for hide and rename now merge back into live contacts through PN, LID, and digit aliases instead of assuming the saved overlay JID will always match the current read-model JID
- [x] Group info pane participant data now merges `chats/info` and `groups/metadata` through alias-aware participant matching instead of replacing one list with the other and losing better PN/LID or name evidence
- [x] The legacy duplicate dashboard contact-display resolver now delegates to the active shared resolver, so chat list, headers, mentions, and participant rows no longer have two divergent code paths for contact names
- [ ] Group participant identity fallback is now narrowed to the participants that still have no meaningful saved-name projection at all; the shared projected-contact alias merge now prefers richer direct-contact identity when that evidence exists
- [x] Magic-link route cleanup now ends with only the canonical endpoints on `/api/auth/link` and `/api/sessions/link`
- [ ] Public magic-link obfuscation and scoped group or channel link UX now validate end to end, and the remaining magic-link tail is now only the community-scoped browser pass once live community data exists for validation
- [x] Story posting, bulk send, poll-vote, and poll-results dashboard endpoints now have Baileys-backed implementations, and audio send already rides the canonical `/api/send` path
- [x] Watch-mode startup no longer reproduces the old `getSession` circular-dependency warning after the bootstrap/module extractions; the only observed watch failures were transient hot-reload misses during intentional file replacement, not a persistent startup cycle
- [x] Pairing-code requests no longer race a freshly reset Baileys socket and fail with `Connection Closed`
- [x] Disconnected community bootstrap reads now return an empty list instead of throwing `Session not connected`
- [x] Dashboard bootstrap now keeps the loading screen visible until the first session check decides between QR and chat UI
- [x] Dashboard bootstrap now keeps the main layout hidden until QR or the connected chat shell is actually ready, so no intermediate shell flashes between splash and final UI
- [x] Hot-path SQLite churn from per-request login-session heartbeats and repeated raw `ingest_events` rescans was reduced by throttling heartbeat writes, sharing SQLite config, and moving dashboard search/stats reads onto the cached session read-model
- [x] Disconnected profile-family reads now degrade cleanly through retained session data or explicit route-level responses, including transient mid-request disconnects during cached refresh, so retained profile browsing no longer keeps spamming `Session not connected` stack traces during normal use
- [ ] Cache tuning and cache correctness still need a dedicated follow-up pass with live profiling, stale-data checks, and endpoint-level validation before the optimization layer is considered finished
- [x] `api/whatsapp/router.js` is now reduced to a thin composition entrypoint, with its leftover constants, inline helper glue, repeated route dependency bundles, and route-registration sequence extracted into `api/whatsapp/router-support.js`, `api/whatsapp/router-deps.js`, and `api/whatsapp/router-register.js`
- [x] Canonical route cleanup removed the extra `/api/webhook-logs`, `/api/communities/list`, and `/api/messages` aliases in favor of `/api/logs/webhook`, `/api/communities`, and `/api/chats/messages`
- [x] Login session auth routes now use canonical `/api/login/auth`, `/api/login/sessions`, and `/api/login/heartbeat` paths, with the old `/api/session-auth` and `/api/login-sessions*` aliases removed
- [x] Session-scoped WhatsApp route guards now enforce both role rank and capability checks, and outbound chat sends now use the single canonical `/api/send` endpoint with the old `/api/chats/send-*` aliases removed
- [x] Canonical `/api/status/send` now replaces the old `/api/chats/send-story-*` status-post routes
- [x] Bulk send and group participant action families now use canonical body-driven endpoints, and the old split aliases were removed after dashboard cutover
- [x] Profile name, status, and picture updates now use the single canonical `/api/profile/update` endpoint
[] /chats/send-story-text /chats/send-story-image change unified to /status/send
[] Add API Key Manager in user settings and allow promote or demote role per api
[] Fix Group/ Community Specific UI if access to specific magic link
[x] Baileys `WebMessageInfo.StubType` system messages are now listed from the installed package enum in the dashboard renderer, numeric stub IDs are normalized, and group/community/business/payment/call/security stubs render readable WhatsApp-style labels instead of raw numbers
[] Onclick contact , open contact matching to info pan, current contact open differently.
[] fix group, community, status, chat messages, channel or any other place, contacts name resolve correctly with name and other details
[] For simillar api endpoint reduce with making param passing, only do where 2 or more can reduce
[x] Added canonical `/api/chats/action` and `/api/messages/action` so overlapping chat and message mutations can move toward parameter-driven routes before old specialized endpoints are removed
[] Finish canonical one-word cleanup for remaining WhatsApp routes that still use hyphenated names, especially status and story endpoints
[] Live linked validation still needed for the new Baileys-backed community and channel admin routes, including subgroup, link or unlink, join approvals, invite info, channel owner, history, updates, and reactions
[] Baileys review: expose the missing invite-v4 and invite-info surface for groups and communities: groupGetInviteInfo, groupAcceptInviteV4, groupRevokeInviteV4, communityAcceptInviteV4, communityRevokeInviteV4
[] Baileys review: expose the missing live contact or profile lookup surface: arbitrary-jid profilePictureUrl, fetchStatus, fetchDisappearingDuration, and getBusinessProfile
[] Baileys review: expose the missing privacy controls from Baileys: updateDisableLinkPreviewsPrivacy and updateDefaultDisappearingMode
[] Baileys review: expose the missing call surface from Baileys: rejectCall and createCallLink
[] Baileys review: expose the missing business and commerce surface from Baileys: getCatalog, getCollections, getOrderDetails, productCreate, productUpdate, productDelete, updateBussinesProfile, updateCoverPhoto, and removeCoverPhoto
[] Baileys review: expose the missing WhatsApp business label and quick-reply surface from Baileys: addLabel, addChatLabel, removeChatLabel, addMessageLabel, removeMessageLabel, addOrEditQuickReply, and removeQuickReply
[] Baileys review: expand /api/send to the remaining Baileys message-content families not yet surfaced: event, groupInvite, sharePhoneNumber, requestPhoneNumber, product, pin-in-chat, listReply, buttonReply, and richer video-note options
[] Baileys review: decide whether direct sync endpoints are needed for groupFetchAllParticipating and communityFetchAllParticipating instead of relying only on projections and retained events
[] Baileys review: decide whether getBotListV2 should be surfaced as product API or explicitly documented as unsupported
[] Baileys review: decide whether these socket-recovery and media-sync tools should stay internal or get admin-only endpoints: fetchMessageHistory, requestPlaceholderResend, updateMediaMessage, readMessages, sendReceipt, sendReceipts, refreshMediaConn, resyncAppState, cleanDirtyBits, and appPatch
[] Baileys review: decide whether these raw transport and device-management methods should stay internal or get admin-only debug endpoints: relayMessage, sendMessageAck, sendRetryRequest, getPrivacyTokens, assertSessions, sendPeerDataOperationMessage, createParticipantNodes, getUSyncDevices, query, sendRawMessage, sendNode, sendWAMBuffer, uploadPreKeys, uploadPreKeysToServerIfRequired, digestKeyBundle, rotateSignedPreKey, and executeUSyncQuery
[x] Decision: add direct sync endpoints for `groupFetchAllParticipating` and `communityFetchAllParticipating` instead of relying only on projections and retained events
[x] Decision: surface `getBotListV2` as product API
[x] Decision: keep socket-recovery and media-sync tools as admin-only endpoints, and later surface their activity in the logs UI: `fetchMessageHistory`, `requestPlaceholderResend`, `updateMediaMessage`, `readMessages`, `sendReceipt`, `sendReceipts`, `refreshMediaConn`, `resyncAppState`, `cleanDirtyBits`, and `appPatch`
[x] Decision: expose raw transport and device-management methods as admin-only debug endpoints, and later surface their activity in the logs UI: `relayMessage`, `sendMessageAck`, `sendRetryRequest`, `getPrivacyTokens`, `assertSessions`, `sendPeerDataOperationMessage`, `createParticipantNodes`, `getUSyncDevices`, `query`, `sendRawMessage`, `sendNode`, `sendWAMBuffer`, `uploadPreKeys`, `uploadPreKeysToServerIfRequired`, `digestKeyBundle`, `rotateSignedPreKey`, and `executeUSyncQuery`
[x] Similar endpoint consolidation follow-up now applies when 2 or more overlapping endpoints can collapse cleanly into one canonical parameter-driven route
[x] Baileys live contact lookup now covers arbitrary-jid profile picture, about or status, disappearing duration, and business profile through `/api/contacts/profile`
[x] Baileys call-link creation and call rejection are now exposed through `/api/calls/link` and `/api/calls/reject`
[x] Baileys invite-v4 and invite-info support now has canonical `/api/invites/info` and `/api/invites/v4` coverage for group and community invite lookup, accept, and revoke flows
[x] Canonical `/api/send` now also covers Baileys event messages, group-invite messages, share or request phone-number messages, pin or unpin messages, and video-note sends
[x] Canonical `/api/send` now also covers Baileys product messages, `buttonReply`, `listReply`, and richer video-note dimensions or seconds inputs
[x] Canonical `/api/send` now also covers Baileys forward, edit, delete-for-everyone, `pollVote`, `disappearingMessagesInChat`, and `limitSharing` actions that were previously split across older routes
[x] Canonical `/api/send` now also covers raw Baileys list-message and quick-reply buttons-message creation through the package message builder instead of custom local message formatting
[x] Canonical `/api/send` now also covers raw Baileys hydrated template-message creation with quick-reply, URL, and call buttons through the package message builder
[x] Canonical `/api/send` now also covers Baileys multi-contact sends through `type: contacts`, and the shared read-model now projects both `contact` and `contacts` content for stable UI rendering
[x] Canonical `/api/messages/action` now also covers native Baileys event RSVP, and `/api/chats/event-responses` now exposes aggregated event responses while the shared read-model replays `messages.update` `eventResponses`
[x] Shared message projection now returns richer native Baileys `buttons`, `list`, `template`, `product`, `button_reply`, `list_reply`, `group_invite`, `event`, `pin`, `keep_in_chat`, protocol-backed phone-sharing and limit-sharing, scheduled-call, and `messageStubType` system payloads without adding UI-only parsers
[x] Shared read-model replay now applies Baileys `messages.update` revokes, edits, poll updates, and event responses to cached message history instead of only replaying event RSVP updates
[x] Runtime retention and shared replay now also cover Baileys `messages.reaction`, `groups.update`, and `group-participants.update`, so reaction summaries and live group metadata or membership changes flow into the shared API instead of drifting behind the socket
[x] Read-heavy WhatsApp metadata APIs now use a short-TTL cached-first response layer with background live refresh, and cached newsletter state now replays retained settings and participant-role updates so fallback channel data stays useful even when live fetches are slower
[x] The cached-first background-refresh pattern now also covers the remaining safe live-read WhatsApp routes like invite lookups, participating sync, join-request reads, business catalog reads, newsletter history, and profile or number lookup helpers
[x] Cached-first WhatsApp reads now have targeted session invalidation after profile, privacy, business, group, community, newsletter, contact, and blocklist mutations, and raw-message capability checks no longer add an extra role-only denial on top of the role-capability map
[x] Canonical `/api/privacy-settings` now also covers Baileys link-preview privacy and default disappearing mode, and `/api/privacy-settings/fetch` includes the merged default disappearing state
[x] Direct Baileys participating sync now has one canonical `/api/sync/participating` route with `kind: group | community`, backed by `groupFetchAllParticipating` and `communityFetchAllParticipating`
[x] Baileys `getBotListV2` is now surfaced through `/api/bots`
[x] Baileys business and commerce surface now has canonical `/api/business/catalog`, `/api/business/products`, and `/api/business/profile` coverage for catalog reads, collections, order details, product create/update/delete, business profile updates, and business cover photo updates/removal
[x] Baileys business labels and quick replies now have canonical `/api/business/labels` and `/api/business/quickreplies` coverage for label create/chat/message updates and quick-reply upsert/delete
[x] Channels now also have canonical `/api/newsletters/update` and `/api/newsletters/action` routes so channel metadata and follow or mute or react or updates or owner or demote or delete operations can move to parameter-driven endpoints while the older split routes stay compatible
[x] Admin-only Baileys socket-recovery and media-sync tools now have one canonical `/api/admin/recovery` route with `action` dispatch for `fetchMessageHistory`, `requestPlaceholderResend`, `updateMediaMessage`, `readMessages`, `sendReceipt`, `sendReceipts`, `refreshMediaConn`, `resyncAppState`, `cleanDirtyBits`, and `appPatch`
[x] Admin-only Baileys raw transport and device-management tools now have one canonical `/api/admin/debug` route with `action` dispatch for `relayMessage`, `sendMessageAck`, `sendRetryRequest`, `getPrivacyTokens`, `assertSessions`, `sendPeerDataOperationMessage`, `createParticipantNodes`, `getUSyncDevices`, `query`, `sendRawMessage`, `sendNode`, `sendWAMBuffer`, `uploadPreKeys`, `uploadPreKeysToServerIfRequired`, `digestKeyBundle`, `rotateSignedPreKey`, and `executeUSyncQuery`
[x] Queue state now has a dedicated `api/whatsapp/que.js` module that centralizes bulk-job tracking and queue snapshots for scheduled, runtime, and bulk work
[x] Admin-only `/api/queues` now returns the shared queue snapshot so the dashboard can later render queue visibility without re-implementing queue inspection logic
[x] Runtime queue snapshots now come from `runtime.js` and `manager.js` methods instead of the queue layer reading session internals directly
[x] `api/whatsapp/router.js` no longer keeps the old duplicated send or bulk helper stack after `api/whatsapp/send.js` took ownership
[x] Durable scheduled-message queue lifecycle now lives in `api/whatsapp/que.js`, including schedule creation, listing, cancellation, due-job processing, and media-aware delivery instead of splitting that behavior between `api/whatsapp/tools.js` and `index.js`
[x] `api/whatsapp/router.js` now delegates shared request normalization, payload shaping, and Baileys-facing helper logic to `api/whatsapp/helpers.js` instead of keeping that stack inline
[x] `api/whatsapp/runtime.js` now delegates its base timing, JID, poll, and serialization helpers to `api/whatsapp/runtime-util.js` instead of keeping that utility stack inline
[x] Shared read-model replay no longer duplicates the newsletter settings and newsletter participants handlers inside `applyEvent`, so retained channel updates do not run the same projection branch twice
[x] Cached-first WhatsApp group and read-model routes now catch async loader failures correctly and degrade missing session data to `404` instead of surfacing `500`
[x] Final local pre-link smoke passed on the core WhatsApp surface: `/api/health`, `/api/me`, `/api/sessions`, `/api/send`, `/api/chats/messages`, `/api/contacts/profile`, `/api/groups`, `/api/communities`, `/api/newsletters/list`, and `/api/logout`
[x] Restored the missing PWA static files in `public/` so `/sw.js` and `/manifest.json` resolve again instead of throwing `ENOENT`
[x] New-session QR flow now subscribes and polls immediately so the first QR can render without requiring a second click
[x] Session labels no longer leak into the WhatsApp self-contact identity path, so autogenerated `session_*` ids do not show up as the linked account name
[] In Admin Panel add setting to control logs which to record and which not to record
[] In Admin Panel add setting to control feature activation so the system can run with lower server resource usage
[] Admin Panel UI still needs a queue view that consumes `/api/queues` and shows scheduled, runtime, and bulk queue state
[] UI audit: event creation and RSVP rendering still need a dashboard-only parity pass so event cards, timestamps, join links, linked attendees, and response summaries render like native WhatsApp instead of generic cards
[x] UI audit: direct-contact header clicks now stay on the shared right-side info pane flow instead of jumping into the separate contact-detail takeover panel
[] UI audit: some group participant names still fall back to phone or LID labels because the dashboard resolver does not fully merge active participant roster data into the shared contact-resolution path
[] UI audit: message mentions still do not consistently resolve to the saved contact name and clickable contact link from the dashboard render path
[x] Browser-learned identity evidence now persists through `/api/contacts/identity` into retained session events, `proj_contact_unified`, and matching group participant rows even without an active runtime, so resolved names from profiles, participants, and system-message targets can be reused after reloads instead of being re-queried
[x] UI audit: history-sync socket handling now refreshes the active thread with a larger message fetch and expands the loaded render window instead of only reloading the chat list silently
[x] UI audit: system and stub messages now render from native Baileys `messageStubType` and `messageStubParameters` in the dashboard instead of being filtered out before display
[x] UI audit: in-chat number and mention targets now resolve matching direct chats first and expose the chat context menu on right click instead of always acting like plain contact text
[x] UI audit: document messages now use the dashboard download helper instead of raw anchor downloads, so in-chat file download works with retained data URLs too
[x] UI audit: participant labels across sender headers, member lists, admin lists, and mention resolution now go through one shared dashboard identity helper instead of each surface guessing separately
[x] UI audit: inline `@mention` chips now resolve through the active participant roster before falling back to plain contact lookup, so body-text mentions use the same identity path as sender headers and member lists
[] UI audit: live socket parity is still incomplete for a WhatsApp Web style session because the dashboard listens for many chat, contact, group, reaction, history, and presence events but the current server-side event emission path is still uneven and reload-heavy
[] UI audit: system live updates should be reflected in place across chat list, open chat, header, and info pane instead of relying on broad `loadChats()` or `loadMessages()` refreshes after many socket events
[] UI audit: the dashboard still has duplicated contact-name resolver functions in `app-core.js`, which raises drift risk between chat list, header, mentions, reactions, participant rows, and message rendering
[x] UI audit: the dashboard source now uses clean separators, loaders, helper copy, emoji labels, and icon-adjacent strings across the main user-facing dashboard files, with only intentional backward-compatible event-parser fallbacks still carrying the old mojibake markers
[x] UI audit: compose and overlay flows now use clean text and emoji glyph labels across poll, event, location, formatting, magic-link, and admin overlays, so those UI surfaces no longer depend on corrupted source strings
[x] Main user/settings flows now use clean privacy labels, loading states, session-history text, session separators, magic-link revoke text, 2FA loading copy, and avatar-upload text instead of the most obvious mojibake in `dashboard/app-auth.js`
[x] Main composer flows now use clean formatting-toolbar labels, loading copy, location and poll text, event text, GIF search copy, and wallpaper placeholders instead of the most obvious mojibake strings
[x] Main admin overlay surfaces now use clean status labels, loading text, fallback dashes, session connection labels, and mapping arrows instead of the most obvious mojibake in `dashboard/app-overlays.js`
[x] UI audit: status, channel, and group list rows now use clean separators and preview strings instead of mojibake source text
[x] Primary chat and status/sidebar surfaces now use clean separators, loading labels, preview labels, and URL placeholders in the dashboard, so the main WhatsApp chat list and status/channel panel no longer show the most obvious mojibake strings
[] UI audit: dashboard coverage is still missing UI entry points for current API surfaces like invite info and v4 actions, bot list, business catalog and products and labels and quick replies, admin debug and recovery, participating sync, and advanced newsletter management
[x] Live UI audit: the direct-contact info pane now merges `POST /api/contacts/profile` into the shared `POST /api/chats/info` path so about, business profile, and disappearing-mode fields can render in the same drawer flow
[] Live UI audit: current-session group info is inconsistent because `POST /api/chats/info` returned only 6 participants for `120363022771881704@g.us` while `POST /api/groups/metadata` returned 41 participants for the same group
[x] UI audit: the dashboard group info pane now merges live `POST /api/groups/metadata` data into the shared `POST /api/chats/info` flow so participant counts, membership lists, invite codes, and group settings can render from the richer source without changing the API contract
[x] UI audit: group info panes now stop showing raw phone-style labels under the group title, and group member counts in the shared drawer use the richer participant-count path instead of thin preview lengths
[x] Group and community metadata participants now preserve Baileys `lid`, `pn`, and `phoneNumber` hints in the shared API shape so the dashboard resolver has better evidence for member names, mentions, and participant actions
[x] Group and community metadata normalization now prefers meaningful saved contact names over thin cached participant labels when Baileys metadata and the retained contact directory disagree, so live participant rows are less likely to stay stuck on phone or LID-style labels
[] Live UI audit: current-session group participant rows still expose many numeric or raw LID-based names in both `chats/info` and `groups/metadata`, so the dashboard resolver and info pane still do not reconcile live participant identities correctly
[] Live UI audit: current-session group messages contain live mentions like `@114349679071361` and `@236223318765681`, so the dashboard mention renderer still needs a participant-aware resolver instead of assuming mentions map cleanly to PN JIDs
[x] Live UI audit: current-session self profile info now decodes device-style JIDs through Baileys `jidDecode(...)`, so profile and settings reads can return the normalized WhatsApp phone instead of the device-suffixed form
[x] Live UI audit: current-session `POST /api/bots` now degrades forbidden or unsupported Baileys bot-list reads to `200 { bots: [], count: 0 }` instead of surfacing a route-level `500`
[x] Live UI audit: current-session group join-request reads now return a clean route-level `409 Session not connected` when the session is offline instead of falling through to a blank `500`
[x] Live UI audit: current-session group invite reads now return a clean route-level `409 Session not connected` when the session is offline instead of surfacing a generic `500`
[x] Shared WhatsApp route error handling now honors Baileys or Boom status codes and maps unsupported capability gaps to `501`, so routes like bots, group join-requests, and invite/admin actions can return cleaner non-500 responses on predictable failures before the next live re-test
[] Live UI audit: current-session media detail reads worked for `chats/messages/info`, `chats/messages/media`, and `chats/messages/download-media`, but those working paths still need WhatsApp Web parity in the dashboard renderer once the text and icon cleanup starts
[] Live UI audit: current-session communities, newsletters, and calls had no live rows to render, so those visual screens still need a second live pass on a session that actually has community, channel, status, and call history data
[] Live UI audit: canonical `POST /api/send` worked with a real text message to `8801628301525@s.whatsapp.net`, so the remaining send-side work is now mostly UI parity and action coverage rather than basic outbound delivery
[x] Live Admin audit: the Admin About/System flow now has a read-only super-admin `GET /api/config` route that returns non-secret public runtime config values, so the current Admin config screen can load as designed
[x] Live Admin audit: session config now has a canonical `GET /api/sessions/:sessionId/config` route, so the session edit and settings screen is no longer blocked on the old `501` gap
[x] Live Admin audit: the session webhooks screen now has a working canonical `GET /api/sessions/:sessionId/webhooks` route again, so both Admin and normal session-management contexts can load webhook targets through the supported path
[x] Live Admin audit: the legacy session detail path now has a compatibility `GET /api/sessions/:sessionId` read alias again, so older admin overlay paths no longer break on a `404` while the dashboard finishes moving to the canonical WhatsApp session namespace
[x] Live Admin audit: the Admin overlay source now uses clean logs, roles, settings, API explorer, and session-management strings instead of the earlier mojibake-heavy text
[x] Live User audit: the user settings and profile area source now uses clean privacy, login-session, magic-link, 2FA, and webhook strings instead of the earlier mojibake-heavy text
[x] Live User audit: the own-profile WhatsApp settings screen now decodes device-style JIDs through Baileys `jidDecode(...)`, so `POST /api/profile/info` can return the normalized WhatsApp phone instead of the device-suffixed form
[] Live User audit: the privacy settings screen cannot truthfully reflect link-preview privacy yet because `POST /api/privacy-settings/fetch` returned `link_previews_disabled: null`
[x] Live User audit: webhook management is no longer blocked at the route layer because `GET /api/sessions/:sessionId/webhooks` now responds through the canonical session route
[] Live User audit: read-only user flows like `/api/profile`, `/api/prefs`, `/api/api-key`, `/api/login/sessions`, `/api/login/sessions/:id/history`, `/api/my-links`, and `/api/2fa/setup` all responded successfully in the live pass, so their remaining work is mostly UI quality and parity rather than route availability
[x] Shared message payloads now resolve group sender identity through the retained participant bag before falling back to the contact directory, so live message bubbles get better sender names and phones when Baileys already exposed PN or LID participant evidence for the group
[x] Shared message payloads now prefer retained participant and contact names over raw message sender labels, so group sender headers are less likely to fall back to plain numeric aliases when better identity evidence already exists
[x] Chat media autoload now recreates its viewport observer when the message list root changes and immediately loads media already in or near view, so visible media does not wait for a later scroll event
[x] Media download metadata now reuses wrapped Baileys message content for filenames and the browser download helper re-sanitizes final filenames, so document downloads stop falling back to encrypted `.enc` names
[x] Removed the `Access` tab from the main chat info pane so the drawer only shows the still-used overview, media, links, and docs surfaces
[x] Group disappearing-message controls now live in the group settings panel under a dedicated Messaging sub-tab instead of being mixed into the overview content
[x] Live Events now render from the normalized socket snapshot shape in the dashboard logs overlay instead of trying to summarize stale raw payload fields, and the visible Admin or Tools mojibake from the current screenshots is cleaned on the API Explorer and System screens
[x] Group participant and mention identity resolution now also considers matching direct-chat aliases by phone or JID when contact rows are thin, so live group member rows can reuse better names already visible elsewhere in the session
[x] Retained `group-participants.update` replay now keeps the merged participant bag from `upsertParticipant(...)` instead of overwriting it with a stale empty map, so new participant alias evidence from Baileys updates survives into later group info and message rendering
[x] Retained `contacts.upsert` replay now preserves Baileys `notify`, `status`, `imgUrl`, and PN alias data on first ingest instead of waiting for a later `contacts.update`, so the shared contact map starts with richer identity and profile evidence
[x] Retained `contacts.update` replay now also refreshes `status` and notify-backed short-name fields in the shared contact map, so later live contact changes keep the directory and dependent UI surfaces aligned with Baileys contact updates
[x] Shared read-model phone extraction now decodes WhatsApp JIDs through Baileys `jidDecode(...)` before stripping digits, so contact, participant, and message identity do not reintroduce device-suffixed numbers after the runtime-layer fix
[x] Shared contact binding now preserves an existing meaningful saved contact name over later thin aliases like push names or chat display labels, so replay from chats and messages is less likely to regress contacts back to business or notify-style labels
[x] History-sync contact ingest now seeds the shared contact map with PN aliases, notify names, status, and profile-picture fields too, so initial or rebuilt session state starts from the same richer identity evidence as later live contact replay
[x] Live UI audit: shared direct-chat identity now stops treating `@lid` digits as a phone number, and the browser-side resolver hydrates thin direct chats through `POST /api/contacts/profile` plus `POST /api/chats/info` before re-rendering chat rows, headers, and contact panes
[x] Live UI audit: current-session `POST /api/contacts/profile` no longer leaks fake `+<lid>` values for `@lid` contacts without PN evidence, and `POST /api/groups/metadata` now falls back to the real PN when live participant rows still only had numeric LID-style labels
[x] Live UI audit: current-session `POST /api/chats/overview` no longer leaks raw `@lid` digits into the direct chat list; rows now either resolve to a real name or `+PN`, or honestly fall back to `Unknown`
[x] Shared chat-list API now hides chats with no actual message footprint instead of treating unread count alone as visible activity, so empty chats do not reach the dashboard list
[x] Live UI audit: the shared dashboard identity cache now ingests richer live contact and group metadata before rerendering, so sender names, mention chips, participant rows, and chat headers can all reuse the same live PN/name evidence instead of each surface waiting for its own refresh path
[x] Shared browser identity merging now refuses to derive a phone number from `@lid` JIDs, so stale client-side identity cache cannot reintroduce raw LID digits into direct-chat headers or info panes after the API has already resolved the real PN
[x] Dashboard contact-detail entry points now route through one unified modal view instead of splitting between overlay and takeover panel, and that modal now carries editable name controls plus live WhatsApp contact summary fields
[x] Local Playwright browser automation harness now exists for live dashboard audits with a persistent browser profile, direct `session`/`chat` targeting, screenshots, and browser-side error capture
[x] Live UI audit: current-session group `120363404927737951@g.us` no longer leaks raw `@lid` sender labels in `POST /api/chats/messages` or the live message DOM, and the active participant roster now keeps PN-backed participant ids or names instead of raw LID labels after metadata ingest
[x] Group participant-menu `Message` now uses the same shared direct-chat lookup plus phone-based chat-open flow as the contact modal, so admin or member clicks switch into a real direct chat instead of staying half-stuck on the source group
[] Live UI audit: some current-session direct chats still remain `Unknown` because Baileys has not exposed any PN/contact mapping for those `@lid` identities yet, so the UI can now avoid wrong fake numbers but cannot invent a real PN that WhatsApp never revealed
[] Live UI audit: some current-session group participants still only resolve to `+PN` labels because Baileys has exposed the real phone but not a saved contact name, so the dashboard should keep trying lightweight live contact hydration where practical without inventing names
[x] Live UI audit: mention parsing and click handling now resolve `@+...` mention chips through the shared alias-aware contact resolver, so current-session group mentions like `@+213301246050364` now render the saved name and navigate with the same phone-backed target metadata as other contact links
[x] Live UI audit: the direct-chat refresh loop from viewport media autoload is fixed, so visible media no longer reloads the whole chat just to reveal inline media; broader cache reuse and attachment validation still remain separate follow-ups
[] Live UI audit: file and attachment downloads still break in some chats and can still fall through to `.enc` or failed download behavior on direct-chat attachments, so the shared media download path still needs one end-to-end browser validation pass for documents and generic attachments
[] Live UI audit: current-session system-message rendering is still incomplete, with many rows falling back to the generic `System message` label in direct chats and groups, so the full `messageStubType` and protocol surface needs one shared render audit and coverage pass
[x] Direct-chat Baileys protocol rows from `session_molprfh7_kjlsm0` / `8801887300993@s.whatsapp.net` now render concrete protocol labels/details like history sync, app-state key share, security notification sync, and peer-data response instead of generic `System message` pills
[x] Baileys `HISTORY_SYNC_NOTIFICATION` protocol rows are now hidden from shared message timelines while remaining retained in raw/projected storage, so direct chats do not show repeated history-sync progress pills
[x] Technical Baileys protocol rows such as app-state key sharing and peer-data placeholder resend responses are now hidden from chat timelines; only explicitly user-facing protocol rows remain visible with plain-language labels
[] Live UI audit: send-status progression still needs a real outbound validation pass so pending, sent, delivered double-tick, and later read-state updates stay aligned with the live WhatsApp ack stream
[] Live UI audit: `0@s.whatsapp.net` system or service chat content still does not render correctly, so service-chat/system-thread handling needs a dedicated shared render fix instead of generic direct-chat assumptions
[] Live UI audit: event sending in direct chats is still not creating the native WhatsApp event flow correctly, so canonical event sends need a real live validation pass against the Baileys-backed runtime
[] Live UI audit: the Unread tab and unread counters still drift from live read state, so unread filtering, active-chat read marking, and all tab counts need a shared live-state audit and fix
[x] Session lifecycle audit: leaked internal validation sessions are now purged from the live session root and hidden from normal session summaries, so copied `tmp_*` and `test_number_change_trigger` SQLite sessions no longer surface as user-created sessions or fake same-number duplicates
[x] Session lifecycle audit: the main `/api/sessions` list now defaults to owned/shared sessions even for admins, while `/api/sessions` remains the explicit admin-all surface, so the normal WhatsApp workspace no longer shows unrelated sessions just because the viewer is `admin` or `super_admin`
[x] Session creation now rejects a second session that resolves to the same WhatsApp phone identity with a `409` response after connect, so the same linked number can no longer be added again under a different session id without hitting the shared manager guard
[x] Session bootstrap audit: when the dashboard has both a real connected session and a weaker disconnected placeholder row, it now prefers the connected or identity-rich session instead of auto-falling into the QR screen for the weaker row
[x] Deep-link bootstrap audit: disconnected sessions with retained identity no longer show the QR screen by default, so authenticated retained chat URLs such as `?session=session_mng0sx9z_uxs2v3&chat=120363425752805365@g.us` open the stored chat view instead of waiting on a missing QR
[x] Auth restore audit: authenticated sessions with stored Baileys auth now reconnect on ordinary non-logout connection closes and on dashboard session/status/heartbeat access, so a valid linked device no longer remains stuck as `disconnected` until a manual Connect click
[x] Session lifecycle audit: stored session reconciliation now also runs after the control DB is available, so stale internal or orphan control rows are removed from `control.sqlite` and no longer come back after restart
[x] Dashboard login sessions now reuse one active row per device fingerprint and collapse legacy duplicate rows, so the same browser or device no longer shows multiple active dashboard login sessions
[x] Deleting a session now clears server-side retained state, control-plane rows, queue and automation records, access mappings, magic links, and session-scoped logs before removing the session folder, so server-side session data no longer survives device delete
[x] Session lifecycle audit: browser-side session cache and client-held retained state now clear on delete and logout, so stale active-chat, starred, wallpaper, and pending deep-link state do not survive device teardown in the dashboard
[x] Session disconnect and delete now clear the shared server-side WhatsApp live-read cache and scoped local-contact cache for that session, so stale cached API results do not survive teardown even before the remaining browser-side cleanup pass
[x] Live API audit: `POST /api/chats/profile-picture` now returns `200 { url: null }` for unsupported LID profile-picture lookups instead of `500`, and the dashboard now queues avatar fetches with a shared cooldown so large pages stop stampeding the route into `429`
[] Live UI audit: group settings drawers should show relevant settings fields in place with disabled state where the current role cannot edit, and should hide irrelevant controls entirely across group/community/newsletter/admin settings surfaces
[] Live UI audit: new incoming direct messages can still create thin `Unknown` contact rows instead of resolving through available Baileys profile/contact methods immediately, so inbound-chat identity hydration still needs a shared fast path on arrival
[] Live browser audit 2026-04-01: major-screen deep links are not stable after bootstrap, because `?screen=status|communities|contacts` and `?overlay=logs|tools|automation|settings|admin` restore the right surface but the browser URL falls back to the last `?chat=` state after session restore
[x] Status deep links with a stale `chat=` query no longer enter chat-restore waiting before the Status rail is applied, and non-chat screen URLs now drop `chat=` when the dashboard rewrites the canonical URL state
[x] Status media viewer now treats Baileys `imageMessage`/`videoMessage` as media statuses and ignores the `inline` thumbnail marker as a renderable URL, so status media downloads through `/api/chats/messages/download-media` instead of requesting `/inline`
[] Live browser audit 2026-04-01: major rail screens still keep stale chat header and main-pane message state from the last active chat, so Status, Communities, and Contacts can show the previous chat title or subtitle and message pane under a non-chat rail view
[] Live browser audit 2026-04-01: repeated avatar fetches can still hit `429` on `/api/chats/profile-picture` during overlay-heavy flows like Tools, Automation, Settings, and Admin, so the shared browser queue/cooldown still needs another pass under real multi-panel navigation
[] Live browser audit 2026-04-01: `/api/chats/messages/download-media` is still returning `500` during normal live browsing, including direct-chat, status, logs, tools, automation, settings, and admin runs, so the shared media path is still breaking background loads and some attachment opens
[] Live browser audit 2026-04-27: `/api/communities` returned `500` during the authenticated dashboard shell audit for `session_mng0sx9z_uxs2v3`; the route now has a retained-data timeout fallback, but one post-restart live browser confirmation for the Communities rail is still pending
[] Live browser audit 2026-04-01: live group and direct views still expose `Unknown` rows in the visible UI, so the shared identity hydration path is still missing some contact resolution cases even after the recent PN/LID fixes
[] Live browser audit 2026-04-01: generic `System message` placeholders still appear in real group message history, so the shared system-message renderer still does not cover the full live stub/protocol surface
[x] Live browser audit 2026-04-27: group `120363404806205308@g.us` no longer exposes Baileys `senderKeyDistributionMessage` packets as generic system-message UI, and actorless group-add stubs now render as `X joined the group` using Baileys-provided participant/PN evidence instead of inventing an admin actor
[] Live browser audit 2026-04-01: callable modal sweep showed weak modal consistency across the dashboard surface, with some dialog entry points mounting clean overlays (`Add Contact`, `My WhatsApp Profile`, `Create Event`, `Join Group`) while other paths still need explicit live verification and standardization under the shared modal system
[x] Magic-link audit 2026-04-01: session-scoped browser magic links now bootstrap correctly again, because retained chat rows load from the shared read path even when the device is offline and deep links are applied from the magic-link bootstrap state
[x] Magic-link audit 2026-04-01: group-scoped magic links now auto-load the target group in the focused layout, both from the scoped resource itself and from explicit `?chat=<groupJid>` deep links
[x] Magic-link audit 2026-04-01: group-scoped magic-link resource restrictions are now enforced on the shared message-read API, so unrelated direct-chat history returns `403 Chat access denied` through `POST /api/chats/messages`
[x] Magic-link audit 2026-04-01: session-scoped viewer links no longer fall into the QR or “No session connected” bootstrap path when only retained data exists, and the Status rail now renders retained status history in viewer mode instead of blocking on a live connected runtime
[] Magic-link audit 2026-04-01: group-scoped `participant` links are allowed to send by API capability, but they still need one explicit live browser pass to confirm the compose surface is shown correctly now that the target group loads
[x] Community UI audit 2026-04-01: the Communities rail screen no longer falls back to a false `No session connected` state when retained session data exists, and disconnected sessions now rebuild fallback community rows from Baileys-retained `isDefaultSubgroup` or `isParentGroup` chat metadata instead of staying blank when live community projection is missing
[x] Community UI audit 2026-04-01: the community group navigator in the chat header now uses a WhatsApp-style header chip plus linked-group switcher popup instead of the earlier tiny icon-only button, and the switcher can render from already-known community-map data without refetching linked groups every time
[x] Community UI audit 2026-04-03: community rows now open a true Communities-panel detail flow instead of forcing the announcement chat immediately, and linked-group handoff now returns to the main chat view with the community switcher still active in the header
[] Database normalization audit 2026-04-03: chat identity still has competing name sources across `proj_chats.display_name`, `proj_group.subject`, `proj_community.subject`, and `proj_newsletters.name`, so inbox rows and detail/profile rows can drift and produce unpredictable name selection until reads are made type-aware and one profile table wins per chat kind
[] Database normalization audit 2026-04-03: person identity still duplicates across `proj_contact_unified` and membership tables like `proj_group_participant` and `proj_newsletter_participant`, because participant-local `display_name`, `notify`, `verified_name`, and `profile_picture` are still read as primary in some paths instead of being fallback-only behind the canonical contact row
[] Database normalization audit 2026-04-03: message sender identity is still denormalized in `proj_messages.sender_name` and `proj_messages.sender_phone`, so later contact or participant corrections can leave old sender labels behind unless all sender rendering paths join canonical contact or participant identity first
[] Database normalization audit 2026-04-03: local dashboard overrides in `login_session_contacts` are intentionally separate from WhatsApp truth, but they still need stricter precedence rules so hidden or renamed local contacts never become a second long-lived source of truth that competes with `proj_contact_unified`
[] Database normalization audit 2026-04-03: group/community/newsletter reads still carry duplicated fallback display fields for speed, but those cached fields should be downgraded to convenience-only values after query joins are made authoritative, otherwise later profile updates can continue to surface stale names or pictures
[x] Database normalization 2026-04-03: shared projected reads now prefer canonical contact identity first for people and authoritative profile tables first for each chat kind, so `proj_chats.display_name`, participant-local labels, and `proj_messages.sender_name` are no longer the first winning source during projected reads
[x] Database normalization 2026-04-03: the projector now stops persisting redundant non-direct chat names and participant-local labels when stronger canonical contact/profile rows already exist, and startup compaction clears older duplicate `proj_chats.display_name`, `proj_group_participant`, and `proj_newsletter_participant` identity fields where the canonical source is already available
[x] Database normalization 2026-04-03: community projected reads now use `proj_community.subject` as the authoritative name instead of falling back to `proj_chats.display_name`, and startup compaction now also clears stale `proj_messages.sender_name` rows when the canonical contact name is already present
[x] Database normalization 2026-04-03: startup compaction now also clears duplicate non-direct chat pictures from `proj_chats.profile_picture` when a stronger group/community/newsletter profile-picture row already exists, while leaving fallback chat pictures in place if no authoritative profile-picture row is available yet
[x] Database normalization 2026-04-03: startup compaction now also clears non-direct `proj_chats.canonical_jid` and `proj_chats.phone` values, because those direct-chat identity fields are redundant and potentially misleading on group/channel/status/broadcast rows
[x] Database normalization 2026-04-03: startup compaction now also clears direct-chat `proj_chats.display_name` and `proj_chats.profile_picture` when the canonical contact row already has the real saved name or avatar, and projected direct-chat reads now prefer the canonical contact avatar before any leftover chat-level cache
[x] Database normalization 2026-04-03: projected direct-chat lookup now resolves through canonical contact aliases too, so startup compaction can safely clear redundant direct-chat `proj_chats.canonical_jid` and `proj_chats.phone` when the same identity already exists in `proj_contact_unified`
[x] Database normalization 2026-04-03: session projection schema now has dedicated canonical-contact and participant-alias indexes for `pn_jid`, `lid_jid`, and group/newsletter membership alias lookups, so normalized SQLite-first reads can stay fast without depending on duplicated identity cache fields
[x] Database normalization 2026-04-03: projected message sender phones are now fallback-only cache, so startup compaction clears redundant `proj_messages.sender_phone` when the same phone is already derivable from canonical contact or sender alias state, and message reads prefer participant/contact phone first
[x] Database normalization 2026-04-03: projected participant phones are now fallback-only cache too, so group/newsletter participant reads prefer canonical contact phone first and startup compaction clears redundant `participant_phone` when the same phone is already derivable from central contact or PN alias state
[x] Database normalization 2026-04-03: projected message `sender_id` is now treated as a pure legacy fallback field, so startup compaction clears it whenever it duplicates `sender_jid`, `sender_pn_jid`, or `sender_lid`, and projected message reads prefer the typed sender aliases first
[x] Database normalization 2026-04-03: `proj_contact_identifier` writes are removed and startup compaction now purges that duplicate table, because active SQLite-first reads already resolve directly from `proj_contact_unified` plus the explicit `proj_contact_map_lid_pn` evidence table
[x] Database normalization 2026-04-03: live projection now avoids writing redundant participant and message alias cache in the first place, so `participant_phone`, participant `display_name`, `sender_id`, `sender_phone`, and `sender_name` stay null on new rows whenever canonical contact identity or typed sender aliases already cover them
[x] Database normalization 2026-04-03: live projection now also avoids writing duplicate direct-chat `canonical_jid`, `display_name`, `phone`, and `profile_picture` when the same identity already exists in the canonical contact row, so direct chat rows start leaner instead of relying on later startup compaction
[x] Database normalization 2026-04-03: authoritative group and newsletter profile writes no longer duplicate `profile_picture` into `proj_chats`, so new non-direct chat rows stay leaner while `proj_group` and `proj_newsletters` remain the real image source
[x] Database normalization 2026-04-03: live projection now also avoids writing non-direct `proj_chats.canonical_jid` for group/newsletter/status/broadcast rows, because `chat_id` is already the authoritative identity key for those chat kinds
[x] Database normalization 2026-04-03: projected messages no longer persist `raw_event_id`, because retained raw event truth already lives in `ingest_events` and the extra per-row pointer on the largest projection table was redundant trace metadata
[x] Database normalization 2026-04-03: projection rows no longer persist per-row `last_event_id` pointers, because SQLite-first reads do not consume them anymore and retained replay truth already lives in `ingest_events` plus `proj_checkpoint`, so startup compaction now clears older values and new writes store `NULL`
[x] Database normalization 2026-04-03: LID↔PN evidence rows in `proj_contact_map_lid_pn` no longer persist `source_event_id`, because the actual alias evidence (`lid`, `pn`, `source`, `created_at`) is still retained and the extra event pointer was unused trace metadata
[x] Database normalization 2026-04-03: the dead `proj_contact_identifier` table is now removed entirely from both new and existing session DBs, because all active SQLite-first reads already resolve identity directly from `proj_contact_unified` plus `proj_contact_map_lid_pn`
[x] Database normalization 2026-04-03: dead schema columns are now removed from both new and existing session DBs too, specifically `proj_contact_map_lid_pn.source_event_id` and `proj_messages.raw_event_id`, because both were already unused trace metadata after the earlier write/read cleanup
[x] Database normalization 2026-04-03: `last_event_id` is now removed entirely from projection tables too, because replay progress already lives in `proj_checkpoint` and the per-row event pointer had become dead trace metadata after SQLite-first reads stopped consuming it
[x] Database normalization 2026-04-03: `proj_contact_unified.canonical_id` is now removed too, because live session DBs already carry `canonical_jid` for all projected contacts and reads can resolve directly from `canonical_jid`, `pn_jid`, `lid_jid`, `phone`, and `contact_uid` without a duplicate compatibility field
[x] Database normalization 2026-04-03: legacy sender fallback columns are now removed too, specifically `proj_messages.sender_id` and `proj_status.author_phone`, because typed sender aliases plus canonical contact identity already cover those reads and the extra columns were empty or dead cache in live session data
[x] Database normalization 2026-04-03: dead media-hash columns are now removed from `proj_message_media` too, specifically `media_sha256` and `file_sha256`, because no SQLite-first read, API, or dashboard path consumed them and projected media rows already retain the fields that are actually used: kind, mime type, file name, direct path, thumbnail, and timestamps
[x] Database normalization 2026-04-03: `proj_message_media.file_length` is now removed too, because no SQLite-first read, API, or dashboard path consumed it and media projection already keeps the fields actually used for rendering and download flows
[x] Database normalization 2026-04-03: `proj_message_media.chat_id` and its old index are now removed too, because every active SQLite-first media read joins by `message_id` and no query, API, or cleanup path consumed the duplicate chat pointer
[x] Database normalization 2026-04-03: the dead `proj_presence` table and its index are now removed entirely, because presence remains live through Baileys socket, webhook, and automation flows but no SQLite-backed read, API, or dashboard path consumed the projected presence rows
[x] Database normalization 2026-04-03: the dead `proj_message_reaction` table and its index are now removed entirely, because reaction events still flow live through webhook and automation triggers but no SQLite-backed read, API, or dashboard path consumed the projected reaction rows
[x] Database normalization 2026-04-03: dead message and status trace columns are now removed too, specifically `proj_messages.quoted_message_id`, `proj_messages.media_key`, and `proj_status.media_key`, because no SQLite-backed read, API, or dashboard path consumed them and the retained raw payload already remains the real source for any richer message context
[x] Database normalization 2026-04-03: `proj_status` is now slimmed to just `status_message_id`, `timestamp`, and `updated_at`, because status reads already reuse the canonical `proj_messages` row for sender and message details, so the old author and duplicate message fields were dead storage
[x] Database normalization 2026-04-03: the dead `proj_contact_map_lid_pn` projection table is now removed entirely, because SQLite-first reads already resolve identity from `proj_contact_unified` and retained raw Baileys events in `ingest_events`, so the extra alias-evidence projection rows were pure duplicate storage
[x] Database normalization 2026-04-03: `updated_at` is now removed from `proj_poll_vote`, `proj_event_response`, and `proj_calls`, because those SQLite-first reads only use the actual business timestamp and never consume a second write-time trace column
[x] Database normalization 2026-04-03: `updated_at` is now removed from `proj_message_media` and `proj_checkpoint`, because media reads only consume the actual media fields and checkpoint reads only consume `projector_name` plus `last_ingest_event_id`
[x] Database normalization 2026-04-03: `proj_group.owner_jid` is now removed, because no SQLite-first read consumes it and group detail flows already rely on live metadata or retained group rows without that field
[x] Database normalization 2026-04-03: write-time `updated_at` is now removed from `proj_contact_unified`, `proj_chats`, `proj_messages`, `proj_community`, `proj_community_link`, `proj_newsletters`, and `proj_status`, because no SQLite-first read consumed those columns and the remaining group or participant timestamp fields already cover the cases that still need ordering or freshness metadata
[x] Database normalization 2026-04-03: `created_at` is now removed from `proj_contact_unified` and `proj_messages`, because no SQLite-first read consumed those write-time fields and retained event ordering still lives in `ingest_events.created_at`
[x] Database normalization 2026-04-03: dead projection indexes are now removed too, specifically `idx_proj_messages_sender_jid`, `idx_proj_community_link_group_jid`, and `idx_proj_newsletter_participant_phone`, because no current SQLite-first query shape consumes them and the remaining indexes already cover the live lookup paths
[x] Database normalization 2026-04-03: `proj_group_participant.updated_at` is now removed too, and the duplicate participant indexes `idx_proj_group_participant_group_jid` and `idx_proj_newsletter_participant_newsletter_jid` are gone, because no SQLite-first read consumed the group-participant write-time field and both indexes duplicated primary-key coverage already provided by their tables
[x] Database normalization 2026-04-03: the remaining newsletter-participant alias indexes `idx_proj_newsletter_participant_newsletter_lid` and `idx_proj_newsletter_participant_newsletter_pn_jid` are now removed too, because no SQLite-first read, delete path, or runtime projection query filters newsletter participants by those alias columns and the table primary key already covers the only live lookup path
[x] Database normalization 2026-04-03: the custom engagement indexes `idx_proj_poll_vote_message_id` and `idx_proj_event_response_message_id` are now removed too, because both tables already have primary keys that start with `message_id`, so the extra message-id-only indexes duplicated the same SQLite lookup path without adding new coverage
[x] Database normalization 2026-04-03: the control-db `sessions` table is now slimmed to just `session_id` and `user`, because no live read path consumed the old `metadata` or `webhooks` columns and runtime session sync now writes only the ownership field that access-control and session visibility actually use
[x] Database normalization 2026-04-03: session `meta.updated_at` is now removed too, because runtime and SQLite-first reads only ever consume `key` and `value`, so the extra write-time timestamp on the `meta` table was dead storage
[x] Database normalization 2026-04-03: control-db `login_session_contacts.created_at` and `login_session_contacts.updated_at` are now removed too, because local-contact reads only consume `jid`, `phone`, `name`, `notes`, and `deleted_at`, so the extra write-time timestamps were dead storage on the central override table
[x] Database normalization 2026-04-03: control-db `login_session_contacts.notes` is now removed too, because no live read or write path consumed that field at all, so it was pure dead storage on the central local-contact override table
[x] Database normalization 2026-04-03: control-db `system_setting.updated_at` and `push_subscriptions.created_at` are now removed too, because system-setting reads only consume `key` and `value`, and push-subscription flows only insert or delete endpoint keys without ever reading a stored creation timestamp
[x] Database normalization 2026-04-03: control-db `automation_rules.created_at`, `automation_flows.created_at`, and `session_autorespond.created_at` are now removed too, because live rule, flow, and autorespond behavior only consumes their actual config plus trigger counters and timestamps like `last_triggered`, not a separate row-creation trace field
[x] Database normalization 2026-04-03: control-db `role_capabilities.id` is now removed too, because every live access check and admin permission update keys that table by `(role, capability)`, so the surrogate numeric id was pure duplicate state
[x] Database normalization 2026-04-03: control-db surrogate ids are now removed from `push_subscriptions`, `session_autorespond`, `group_moderation`, and `group_gatekeeper` too, because all four tables already use natural unique keys for their live reads and writes, so the extra numeric ids were duplicate state without behavior value
[] API-to-UI audit 2026-04-01: the dashboard still has no real queue-management screen for `/api/queues`, so runtime queue, bulk queue, and scheduled queue state remain API-only even though the queue snapshot route is already live
[] API-to-UI audit 2026-04-01: the dashboard still has no dedicated bot-management surface for `/api/bots`, so the Baileys `getBotListV2` product API remains explorer-only
[] API-to-UI audit 2026-04-01: the dashboard still has no business-management screens for `/api/business/catalog`, `/api/business/products`, `/api/business/profile`, `/api/business/labels`, and `/api/business/quickreplies`, so the current business API is only surfaced indirectly through contact/profile reads
[] API-to-UI audit 2026-04-01: the dashboard still has no invite-management surface for `/api/invites/info` and `/api/invites/v4`, so group/community invite-v4 accept or revoke flows remain API-only
[] API-to-UI audit 2026-04-01: the dashboard still has no call-action surface for `/api/calls/link` and `/api/calls/reject`, so call-link creation and direct reject actions remain API-only even though call history already exists in the UI
[] API-to-UI audit 2026-04-01: the dashboard still has no explicit participating-sync controls for `/api/sync/participating`, so direct Baileys group/community participating refresh remains API-only during stale membership cases
[] API-to-UI audit 2026-04-01: the dashboard still has no admin recovery/debug tool screen for `/api/admin/recovery` and `/api/admin/debug`, so socket recovery, media resync, raw transport, and device debug actions remain explorer-only
[] API-to-UI audit 2026-04-01: advanced newsletter management is still partial in the dashboard, with no full UI coverage for canonical `/api/newsletters/update`, `/api/newsletters/action`, `/api/newsletters/history`, `/api/newsletters/participants`, `/api/newsletters/owner`, `/api/newsletters/demote`, and `/api/newsletters/:newsletterJid/access`
[] API-to-UI audit 2026-04-01: community management is still partial in the dashboard, with no complete UI coverage for join requests, participant updates, invite info, subgroup link or unlink flows, and community-specific resource access on `/api/communities/*`
[] API-to-UI audit 2026-04-01: session-level access administration is still incomplete in the dashboard, because `/api/session-resource-access/*` only has scattered group/community/newsletter usage and still lacks one central admin screen for user and magic-link resource mappings across sessions
[] API-to-UI audit 2026-04-01: bulk-send job monitoring is still partial in the dashboard, because `/api/chats/bulk-status/:jobId` and `/api/chats/bulk-jobs` do not yet have a dedicated history/status screen outside the limited send flow
[x] Flow builder now runs real `automation_flows` against live session events and manual webhook triggers instead of falling back to the old `not_implemented` stub, and automation logs now surface flow runs stored under negative `rule_id` values
[x] Flow builder node editing now matches the supported runtime surface more closely: the unsupported `Chat Lock` trigger is removed, the inspector exposes structured fields for supported trigger and action nodes, and manual `action_call_api` runs with separate `url` and `method` fields validate cleanly
[x] Live Events browser validation now confirms the Logs overlay appends real socket events during a live `POST /api/send`, and the empty placeholder row is cleared as soon as the first real event arrives
[x] Shared group participant phone-number-change messages now update the retained contact PN aliases in the read-model, emit canonical `contact.number_changed` webhooks, and expose a `Contact Number Change` flow-builder trigger with old/new identity outputs
[x] Chat-list lists now project Baileys `labels.edit` and `labels.association` events, expose `/api/chats/lists`, support `favorite` and `list:<labelId>` chat filters, and render WhatsApp-style filter chips that fill the available chat-list header width and move overflow into a final `More` dropdown on resize
[x] Dashboard session deep links now stay authoritative after relogin, so an inaccessible `?session=` shows a session-unavailable state instead of falling back to another connected phone's details.
[x] Older WhatsApp history sync now auto-requests once per browser session while normal scroll paging still loads local older messages, with a manual `Fetch older history` button at the oldest-message edge for explicit refreshes.
[x] Older WhatsApp history refresh now also has a chat-filter-tab icon, requests the maximum bounded startup batch once, and coalesces `history.sync` socket bursts into one active-chat append pass to avoid repeated refresh loops.
[x] Older WhatsApp history controls now skip unsupported chat kinds, suppress duplicate manual clicks while the startup request is in flight, and avoid showing stale sync banners after the user switches chats.
[x] Automatic older WhatsApp history sync is now one total request per browser session key, not once per chat or page render, so switching chats no longer starts additional automatic Baileys history requests.
[x] History sync socket updates now append only newly projected active-chat messages and do not touch the UI when no new message rows are returned.
[x] Admin recovery `fetchMessageHistory` now uses the same Baileys-compatible millisecond timestamp normalization as dashboard history sync.
[x] Offline startup no longer burns the one-per-browser-session history-sync marker; the marker is written only after Baileys accepts the request, and active-chat history sync retries once when the session reconnects.
[x] History sync active-chat merging now checks both the latest message window and the older cursor window, so offline missed newer messages and requested older messages are inserted by message timestamp without reloading the whole chat UI when nothing changed.
[x] Chat-filter manual history-sync icon is now a fixed icon button pinned to the right edge of the tab row instead of sitting like another filter chip.
[x] Chat-filter history-sync icon now switches to an animated refresh spinner during manual, automatic, and socket history-sync work.
[x] Dashboard older-history sync no longer auto-runs on chat page load or reconnect; later Baileys on-demand history requests now require the manual history button or a real upward scroll to the older-message edge, while the QR onboarding transition shows only `Syncing history`.
[] Group Participants same one shows multiple times
[x] Contact card identity area now uses the compact scrollable identifier list and limits name evidence to the three projected columns `display_name`, `push_name`, and `verified_name`, with PN/LID/JID and aliases kept below
[x] Contact modal now omits blank `push_name` / `verified_name` rows and hides empty presence rows instead of showing placeholder values
[x] Contact modal now hides empty about text/placeholders and reduces the identity rail height cap so the left identifier block stays shorter than the right summary area
[x] Direct-contact names now use simple precedence everywhere: `display_name`, then `verified_name`, then `push_name`, then `short_name`, then `notify`, then the direct phone/raw LID fallback
[x] Direct-contact identity repair 2026-04-29: restored lower-rank saved/contact-list display names that were cleared too broadly, kept the specific business/profile-only label out of `display_name`, and narrowed future browser persistence so business profile category/description alone is not written as saved-name evidence
[x] Direct-contact category-name cleanup 2026-04-29: startup repair and the live DB now clear weak browser-cache category/profile-description labels (`Shopping & retail`, `Apparel & clothing`, `Arts & entertainment`, `Education`, `Other Business`, `Group`, long profile/about text) only when no saved, verified, push, short, or notify name exists
[x] Automation node audit 2026-04-29: flow builder now uses a hybrid node model: HTTP and AI remain single manageable nodes, media is grouped into one media node, and behavior/config-divergent send/chat/group/profile/condition nodes stay separated
[x] Automation event audit 2026-04-29: Baileys-derived mention, edit, revoke, star, poll-update, and event-response triggers are now explicit Event dropdown choices instead of being hidden under generic message/status handling or duplicated as separate picker blocks
[x] Automation compact UI cleanup 2026-04-29: node field summary cards now stack vertically, Event outputs and connection field maps reflect the selected event type, top-level Play and Export All controls are removed, and flow deletion is kept in the context menu only
[x] Automation mode-field cleanup 2026-04-29: Logic, AI, Send Media, Send Content, Chat Action, Group Action, and Profile/Status nodes now expose compact mode-specific fields and outputs instead of showing every possible config key at once
[x] Automation AI simplification 2026-04-29: primary AI node no longer has classify/reply mode; it now works as one prompt-plus-context processor and exposes generated text/parsed JSON outputs for downstream mapping
[x] Automation settings trim 2026-04-29: node settings now hide fields already defaulted or handled by runtime/API, including AI key/model, HTTP payload duplicate, template variables, media caption/MIME/filename, poll selectable count, contact name/phone, location lat/lng/name, mute/disappearing duration, unused group participants, and the same legacy AI/webhook clutter on hidden/imported nodes
[x] Automation parameter interpolation 2026-04-29: every node parameter now resolves chain-context placeholders with `{field}` or `{{field}}`, including nested object/array params and paths like `{responseJson.data[0].name}`
[x] Automation node-settings audit 2026-04-29: owner JID/phone are removed from visible settings/test fields, owner context is supplied by runtime, required fields are marked in settings and test data, WhatsApp-linked fields use search/pick, and URL/phone/number/boolean fields render with context-appropriate controls
[x] Automation merged-node validation audit 2026-04-29: compact Logic, Chat Action, Group Action, Profile/Status, and Forward nodes now validate the same mode-specific required fields that the settings panel marks, so hidden/internal nodes cannot enable with missing downstream config
[x] Automation AI key configuration 2026-04-29: AI no longer silently passes context through without credentials; automation has a dedicated AI settings dialog and enabled AI flows require a configured OpenAI API key
[x] Automation execution-detail scroll audit 2026-04-29: console detail modal now opens every section by default and gives each section an independent vertical/horizontal scroll area so input, source, output, mapping, and raw JSON data stay visible
[x] Automation ATEBD scenario support 2026-04-29: flow builder/runtime now has Contact Lookup, Set Fields, and Filter JSON nodes so group join approval and owner-mentioned blood-search flows can preserve requester context, branch on API data, filter donors by campus/batch, and notify the owner without hard-coded runtime cases
[x] Automation blood-search trigger correction 2026-04-30: ATEBD blood-search flow now has two explicit trigger paths, direct incoming message -> direct-chat condition -> requester HTTP, and mention event -> owner-mention comparator -> requester HTTP, with both paths sharing the same HTTP -> AI classification -> donor search chain
[x] Automation generic logic cleanup 2026-04-30: condition-specific picker nodes are replaced by one visible Logic comparator, Set Fields is hidden from new flow building, and runtime links now expose each node by id so later nodes can use scoped variables like `{lookup_requester.responseFirst.name}` without a storage step
[x] Automation node list and AI key cleanup 2026-04-30: Add Node now lists nodes directly under Event, Condition, and Actions, quick-node clutter is removed, and AI keys are configured per AI node instead of global automation settings
[x] Automation generic comparator cleanup 2026-04-30: Logic now supports one_of, exists, not_exists, and equal through Source/Match fields; ATEBD blood-search flow uses recipientJids/mentionedJids vs ownerJid, responseData.0.id existence checks, and aiType equals blood_group
[x] Automation saved-contact comparator cleanup 2026-04-30: Contact Lookup is hidden from new flow building, Logic now supports `{all_contacts}` as the saved contact directory, and ATEBD join approval flow ID `33` uses Logic `one_of` with Source `{participant}` and Match `{all_contacts}` instead of a separate lookup node
[x] Automation node-id scoped variables 2026-04-30: nodes now use readable unique ids, node id is editable and validated, links preserve renamed ids, and the settings panel shows copyable `{nodeId.field}` scoped variables from upstream nodes
[x] Automation Logic picker and flow ordering cleanup 2026-04-30: Logic Source/Match now use searchable flow-variable and special WhatsApp data pickers, unbraced values stay literal text, node IDs auto-generate from labels while remaining editable, flow list order is drag-sortable and persisted, and test initial data auto-loads/auto-saves without separate Load/Save buttons
[x] Automation node variable picker audit 2026-04-30: compatible node settings fields now expose pick-data for actual connected upstream variables, WhatsApp-linked fields also keep search/pick, and special WhatsApp tags resolve through the general runtime interpolation path across nodes
[x] Automation option-field variable audit 2026-04-30: data-bearing option fields now allow typed values and pick-data variables, structural node/action selectors remain fixed dropdowns, AI model is visible on the AI node, and AI execution requires the node-scoped OpenAI key only
[x] Automation trigger-context metadata audit 2026-04-30: trigger field lists now expose runtime outputs such as recipientJids, fromMe/type, raw message/update payloads, counts, receipts, and newsletter/group raw data so Pick Data shows real available context for connected nodes
[x] Automation generic-event fallback audit 2026-04-30: the Event fallback output list now includes raw/runtime fields for future or unmapped trigger selections, with tests covering rawUpdate/isConnected fallback visibility
[x] Automation connection and send-content audit 2026-04-30: connection triggers now expose lastDisconnectReason from Baileys lastDisconnect, and hidden Send Content contact mode exposes runtime-supported contactId/contactName/phone/sender inputs with alternate contact-data requirement handling
[x] Automation add-node validation and locked IDs 2026-04-30: Add Node now opens a settings gate with a bottom Save Node action, validates required node settings before adding the block to the flow, generates the node ID from the initial label once, removes ID editing from later settings, and shows copyable locked IDs in both the canvas node header and settings header
[x] Automation execution detail readability 2026-04-30: node detail traces now separate Overview, Precedence, final Input, Processing stages, own Output, optional Next Mapping, and masked Raw JSON, with runtime-provided resolved inputs and produced outputs so AI prompt/context and every node's final passed parameters are visible without repeating upstream/next-node data
[x] Automation settings save and advanced mapping 2026-04-30: node settings now have a sticky bottom Save/Delete footer with node-level validation, scoped variable chips copy with visible feedback, current chat context pre-fills target-chat fields, HTTP settings show Method after Label with URL full-width, and connection mapping supports auto-map, clear, typed source/target paths, `{node.field}` sources, nested target paths, duplicate-target validation, and persisted map saves
[x] Automation Baileys event coverage audit 2026-04-30: Add Node still keeps one Event node and one Logic node, but the Event settings dropdown is now grouped by message/chat/group/contact/newsletter/session/label/webhook object areas, and Baileys generic `messages.upsert` plus `messages.update` are exposed as selectable raw message triggers alongside the existing derived message edit/revoke/star/reaction/receipt/media/poll/event-response triggers
[x] Automation AI context-only input cleanup 2026-04-30: primary AI node no longer exposes or accepts a separate Text field; flow validation and runtime execution now require the Context field so all AI payload data is explicitly passed through context
[x] Automation AI provider support 2026-04-30: AI node now supports OpenAI, OpenRouter, DeepSeek, and Cloudflare Workers AI with node-scoped provider/API key/model settings and Cloudflare Account ID validation
[x] Automation AI provider edge-case audit 2026-04-30: AI credentials must be configured on the node instead of arriving from upstream context, Cloudflare Account ID validation applies to imported legacy AI nodes too, and execution/copy traces mask secret-shaped fields
[x] Automation AI provider hardening 2026-04-30: browser-side validation now matches API rules for node-scoped AI credentials, credential fields no longer expose variable pickers, API-key inputs render as passwords, and AI provider calls have a timeout
[x] Automation AI prompt-only cleanup 2026-04-30: visible AI node now uses Prompt as the single resolved provider input; Context was removed from AI settings, validation, runtime execution, and tests
[x] Automation AI prompt-only edge cleanup 2026-04-30: AI key/account aliases now validate consistently in UI/API/runtime, and stale saved AI context fields are ignored in traces and downstream outputs
[x] Automation AI import alias cleanup 2026-04-30: imported or legacy AI nodes with `aiApiKey` / `accountId` now normalize into the visible `openAiApiKey` / `cloudflareAccountId` settings fields on both client and API normalization, so settings panels and saved flows do not appear blank after import
[x] Automation AI node-local config cleanup 2026-04-30: primary AI normalization now removes deprecated hidden `context` settings, and runtime strips AI key/account fields from downstream outputs so provider configuration cannot leak into later nodes
[x] Automation node-settings footer cleanup 2026-04-30: node settings popup now uses a fixed-height modal with a dedicated scroll area for settings content and a fixed bottom Save/Delete footer, so the Save button stays visible while long node forms scroll
[x] Automation Blood Search flow redesign 2026-04-30: live `Blood Search` flow id 34 is now enabled and rebuilt from generic Event, Logic, HTTP, AI, Filter JSON, Send Message, and Delay nodes; the ATEB classifier prompt and ATEBD API URLs live only in editable flow settings, with no dedicated hard-coded runtime module
[x] Automation generic Logic edge-case cleanup 2026-04-30: Logic now supports `not_equal`, preserves numeric/boolean values like missing count `0` when selecting source/match data, and only uses Baileys same-user comparison when both values are actual JIDs
[x] Automation presence action coverage 2026-04-30: Actions now include a generic Presence node backed by Baileys `sendPresenceUpdate` / `presenceSubscribe`, covering typing/composing, recording, paused, available, unavailable, and subscribe without hard-coded flow behavior
[x] Automation add-node link-variable unblock 2026-04-30: Add Node now validates only creation-time selector fields like event/action/mode, does not block on upstream-dependent fields before links exist, and no longer reopens the full settings modal immediately after adding the block
[x] Automation AI token and link-stop controls 2026-04-30: AI nodes now expose response format, max output tokens, and temperature to reduce provider spend, and connection settings can mark any link as stop-after-target so branches can end without extra dummy nodes
[x] Automation Blood Search compact redesign 2026-04-30: live `Blood Search` flow id 34 now uses a compact AI route field and stop-after links, reducing the flow from 36 nodes / 35 edges to 27 nodes / 26 edges while keeping behavior in editable generic nodes
[x] Automation stop-route save/runtime normalization 2026-04-30: flow save validation, edge normalization, lazy read-time repair, and runtime branch stopping now recognize stopped incoming links consistently for terminal condition routes, including legacy `stop` / numeric stop flags, so stop branches neither fail save nor execute past the stop and old flow records are rewritten into canonical `stopAfter` form when loaded
[x] Automation stop-descendant validation/render handling 2026-04-30: nodes that only exist after a stop-after link now count as parked descendants instead of active flow steps, so they blur in the canvas, are skipped by save validation, and no longer cause false downstream execution or save errors
[x] Automation link-stop boundary semantics 2026-04-30: a stopped link now halts the flow at that link boundary before the target node executes, so the target and all downstream nodes are treated as parked/blurred and stop flows save without validating those branches
[x] Automation Blood Search AI dry-run fix 2026-04-30: live flow id 34 now uses generic Logic `all` / `any` branch rules, normalizes AI blood-group shorthand before HTTP lookup, targets ATEBD donor search by requester campus id, filters donors by campus/batch/blood group, and passes real AI+ATEBD dry-runs for both direct message and owner mention paths with WhatsApp sends stubbed
[x] Automation run-log persistence 2026-04-30: test and live flow runs now persist masked payload/result detail in `automation_run_logs`; flow context menus expose a `Logs` modal, and each saved run opens the same execution console without keeping a permanent top log strip in the builder UI
[x] Automation Blood Search response readability 2026-04-30: Filter JSON now exposes generic formatted list outputs, and live Blood Search flow id 34 uses them to send all same-campus/batch or campus fallback donor matches in a readable numbered response instead of only sharing the first match; pending follow-up context now expires after 30 minutes and is cleared as complete when the latest AI result has no missing follow-up fields
[x] Automation Blood Search O-negative and typing fix 2026-04-30: explicit blood groups in the user message now override incorrect AI normalization so `O-` stays `O Negative`, and live Blood Search flow id 34 sends a generic Presence typing/composing action before requester lookup while processing
[x] Automation Blood Search compact professional replies 2026-04-30: requester and owner replies no longer include roll, units/bags are optional and never block donor search, and non-blood categories use the AI-generated professional category acknowledgement before owner notification
[x] Automation Blood Search group mention privacy 2026-04-30: group mentions now show typing in the group, send the real response privately to the requester via `senderDirectJid` when Baileys exposes sender phone/PN evidence, post only a check-inbox confirmation in the original group, and shared WhatsApp send safety waits at least 30 seconds before queued sends
[x] Automation exclusive-route edge cleanup 2026-04-30: Logic rule lists now support contains/regex and evaluate raw `{node.field}` paths correctly, stop-after links propagate through recursive route branches, and Blood Search flow id 34 now handles complete blood, incomplete blood, spam, general job, mention, and unregistered requester cases without leaking into sibling branches
[x] Automation Blood Search follow-up cleanup 2026-04-30: patient name and contact number are no longer requested, requester WhatsApp number is used as contact, and AI drift from `unknown` to obvious `O+ blood` requests is normalized into `blood_request` with one combined missing-details reply
[x] Automation condition branch cleanup 2026-04-30: Logic nodes now show two right-side output dots for true and false branches, context linking offers explicit true/false starts, links store explicit true/false/always routing, stopped links execute their target then halt downstream, Event links pass context automatically without requiring a field-map popup or visible event badge, and branch paths use compact T/F/A labels with distinct colors while plain true/pass-through links stay badge-free but clickable
[x] Automation Blood Search follow-up loop 2026-04-30: incomplete AI blood requests save generic pending context by session/flow/chat/sender, expose `{pendingContext}` / `{pendingData}` to the next message, merge the follow-up reply through the AI node, and clear pending context once blood search completes
[x] Automation Blood Search pending-reply routing 2026-04-30: live flow id 34 now has a `Pending follow-up reply` Logic node before the direct/owner gates, so same sender/chat replies without a new owner mention feed back into requester lookup and AI classification using `{pendingData}`
[x] Direct LID alias message projection repair 2026-04-30: one-to-one Baileys messages with `remoteJid=@lid` and `remoteJidAlt=<phone>@s.whatsapp.net` now project into the phone chat, repair existing duplicate LID rows, and show the missing ZIP + `Hi` messages in the exact `session_moibze54_1b5unj` chat URL
[x] Session connection display repair 2026-04-30: Baileys late `connecting` updates no longer downgrade an already-open session, and dashboard session UI uses one shared connected-state helper so connected sessions do not show `Not connected`.
[x] Automation node-settings save-close behavior 2026-04-30: saving an existing node now closes the settings popup only after `persistFlow` returns success, while validation and API save failures keep the modal open.
[x] Device logout session-state repair 2026-05-01: dashboard socket handling now preserves WhatsApp device logout as a real `logged_out` session state, accepts legacy `loggedOut` payloads, and immediately reopens the QR relink screen instead of lingering in retained-history disconnected UI.
[x] Session-state audit hardening 2026-05-01: shared dashboard/backend connection normalization now prevents stale `isConnected` hints and persisted `connected` summaries from overriding logout/QR/reconnect states, including `/sessions` hydration, and reconnect-vs-relink UX copy stays explicit across chat, composer, session, and admin views.
[x] Automation trigger reconnect hardening 2026-05-01: manual flow trigger now reconnects any authenticated offline session, waits for the WhatsApp socket to open, and only then executes the flow instead of failing immediately with `Session not connected`.
[x] Session view isolation repair 2026-05-01: switching the active session now clears the prior session's in-memory chat/message view immediately, so cached or retained rows cannot render under the next session while chats reload or QR/reconnect UI opens.
[x] Mobile chat compact layout 2026-05-01: phone-width chat view now uses an explicit `mobile-chat-visible` state, restored chats enter the chat pane correctly, the bottom dock is guarded from reappearing over active chats, and the composer/header are compacted for easier one-handed use.
[x] Reconnect-first send queue hardening 2026-05-01: transient WhatsApp drops now stay in reconnecting state instead of flashing disconnected, queued outbound sends resolve the live socket only when they execute, scheduled sends wait through reconnect, and message-history sync reconnects before surfacing a connection error.
[x] Reconnect-first route hardening 2026-05-01: shared API session readiness now reconnects before live send/message/profile/group/community/chat/contact/business/invite/newsletter/admin actions run, stale profile/contact/bot/blocklist read fallbacks retry briefly before returning cached or empty data, and weak chat identity/newsletter enrichers retry through short reconnects before showing placeholder data, so transient socket loss no longer causes immediate `Session not connected` failures or instant offline-looking payloads across the main API surface while true logout/auth loss still returns explicit errors.
[x] Reconnect regression coverage 2026-05-01: automation test harness now covers shared session readiness reconnect behavior, queued send recovery, scheduled queue reconnect deferral and send-now recovery, and transient-close reconnect state so reconnect-first API changes are guarded by `npm test` instead of syntax-only validation.
[x] Channel info UI repair 2026-05-01: newsletter chats now resolve names from channel metadata instead of falling back to direct-contact identity, show subscriber/admin counts plus observed subscriber rows, and no longer render direct-chat phone/common-group UI on channel detail panes.
[x] Channel list cached-first repair 2026-05-01: `/api/newsletters/list` now returns retained newsletter rows before attempting live Baileys metadata refresh, so the channel rail does not show an empty/error state when reconnect or live refresh times out.
[x] Channel subscriber count route repair 2026-05-01: `/api/newsletters/participants` now uses retained channel metadata before live refresh and preserves known subscriber counts when Baileys subscriber-count queries return weak zero/empty results.
[x] Channels console/network flood cleanup 2026-05-01: dashboard session heartbeat calls are throttled and Socket.IO defaults to WebSocket-only, removing repeated heartbeat PATCH and polling-xhr DevTools noise on the channels screen.
[x] Always-online and low-resource core cleanup 2026-05-01: authenticated sessions now reconnect immediately from dashboard/API heartbeat plus the keepalive loop, Baileys version lookup and session directory scans are cached, full-history sync is opt-in via `BAILEYS_SYNC_FULL_HISTORY=1`, maintenance timers avoid duplicate auto-archive scheduling, and dashboard reconnect polling/skeleton rendering are throttled to reduce flicker, RAM, and CPU.
[x] Dashboard session refresh and idle-work trim 2026-05-01: concurrent dashboard session refreshes now share one in-flight request/render pass, hidden tabs no longer run IndexedDB cache pruning, and scheduled-message plus idle-session maintenance intervals can be tuned with `SCHEDULED_MESSAGES_INTERVAL_MS` and `IDLE_PRUNE_INTERVAL_MS` for lower CPU deployments.
[x] Session presence visibility option 2026-05-01: session settings now include a per-session Show WhatsApp online status toggle backed by Baileys `markOnlineOnConnect` and live `available`/`unavailable` presence updates, while API/socket/automation connectivity stays unchanged.
[x] Dashboard and keepalive low-resource follow-up 2026-05-01: unchanged session refresh payloads no longer repaint the session rail, hidden Live Events capture stores lightweight summaries instead of serializing full payloads, and the backend keepalive loop caches stored-auth file checks briefly to reduce repeated disk work while keeping authenticated sessions connected.
[x] Dashboard heartbeat idle trim 2026-05-01: active-session heartbeat cadence is now configurable and less frequent by default, and login heartbeat skips hidden tabs while pinging again on visibility restore, reducing idle browser/API work without changing backend keepalive connectivity.
[x] Presence setting automation isolation 2026-05-01: Baileys self `isOnline` connection updates produced by the online/offline session setting are retained as raw events but no longer fan out to webhooks or automation flows, so the setting does not create workflow churn.
[x] Socket replacement reliability hardening 2026-05-01: own-presence updates now serialize to avoid rapid-toggle races, and replaced/stale sockets are ignored before restart so late close events cannot downgrade the live runtime.
[x] Presence and socket render de-duplication 2026-05-01: own-presence sends now skip duplicate final states, and dashboard socket status handling only repaints session controls when the local session state actually changes.
[x] Connection-status event churn reduction 2026-05-01: dashboard cache invalidation now only runs on real connection-status changes, and backend Socket.IO suppresses exact duplicate connection-status emits within a short configurable window.
[x] Session refresh bootstrap de-duplication 2026-05-01: unchanged session refreshes now skip repeated chat/contact/community warmups after the active session has already bootstrapped, reducing dashboard API churn while preserving active-session changes and first-load behavior.
[x] Session bootstrap reset reliability 2026-05-01: session switches, cache clears, and explicit session create/update/delete/duplicate flows now reset or force the bootstrap guard so de-duplication cannot leave visible data stale after user-initiated changes.
[x] In-flight session refresh force-bootstrap reliability 2026-05-01: `loadSessions({ forceBootstrap: true })` now carries a pending force flag through coalesced in-flight refreshes and deferred views, so explicit user-triggered refreshes cannot be swallowed by request coalescing.
[x] Keepalive auth-cache reliability 2026-05-01: connected/connecting/QR-ready session summaries now clear stale stored-auth false-cache entries so backend keepalive does not delay reconnect after credentials appear.
[x] Browser online recovery bootstrap 2026-05-01: browser `online` recovery now forces one session data bootstrap so chat/contact/community state refreshes after network loss even when the session summary itself is unchanged.
[x] Session watchdog hidden-tab lifecycle 2026-05-01: dashboard session watchdog now stops its interval while the tab is hidden and forces one session bootstrap on visibility recovery when the active session still needs reconnect/QR attention.
[x] Dashboard Socket.IO active-session subscription trim 2026-05-01: browser live updates now subscribe to the active session room by default instead of every session, with an all-session opt-in flag, reducing dashboard memory/event churn while backend API and automation sessions remain connected.
[x] Keepalive startup batch control 2026-05-01: restore and keepalive now start authenticated WhatsApp runtimes in configurable batches via `SESSION_KEEPALIVE_CONNECT_BATCH_SIZE`, reducing reconnect CPU/RAM spikes for large session counts while direct API/automation access can still connect its target session immediately.
[x] Keepalive priority batching 2026-05-01: limited startup/keepalive batches now prioritize sessions with webhook or automation obligations before cold idle sessions, preserving API/automation readiness while still avoiding all-at-once runtime spikes.
[x] Keepalive bulk obligation ranking 2026-05-01: keepalive priority sorting now scans DB-backed automation/autorespond/moderation/gatekeeper obligations once per pass instead of issuing per-session obligation queries, lowering CPU/DB work for large session counts without delaying automation readiness.
[x] Idle maintenance reconnect batching 2026-05-01: idle-session maintenance now uses the same priority ordering and `SESSION_KEEPALIVE_CONNECT_BATCH_SIZE` cap before reconnecting inactive runtimes, preventing maintenance from bypassing keepalive anti-storm limits.
[x] Automation pending-context lifecycle 2026-05-03: flow follow-up context now records intent metadata, self-invalidates when the same sender starts a clear standalone new topic including short prompts like `job circular?`, keeps short answer-like replies for pending missing fields, and clears consumed context after a successful downstream completion target.
[x] Automation clear-follow-up action 2026-05-03: flow builder/runtime now expose a `Clear Follow-up` action block and `{flowId}` trigger metadata so AI + Logic can explicitly invalidate saved pending context for the current flow/chat/sender when a new topic is detected.
[x] Automation multi-context control storage 2026-05-03: pending follow-up context is now thin operational state in the control DB keyed by session/flow/chat/sender/context key, with flow-level context key/lifetime settings and a flow-menu modal for viewing, deleting selected rows, deleting individual rows, or clearing all pending contexts.
[x] Automation flow refresh orphan cleanup 2026-05-03: the automation builder now loads only the active session's flows, admin all-flow lists exclude orphan rows from deleted sessions, orphan flow rows can be cleaned up, and the local stale professional organisation flows were removed so only `Bot Service` remains for the active session.
[x] Bot Service context revision 2026-05-03: live flow id 16 now uses dedicated `bot_service` pending context with a 45-minute lifetime, an AI prompt that distinguishes true follow-up answers from new topics, fixed member-existence logic, and an explicit organisation-service reply branch so completed non-blood service requests do not dead-end.
[x] Automation typed pending-context routing 2026-05-03: ask-followup AI results now save under typed context keys like `bot_service:blood_request`, flow runs can select the best matching pending row when the base key has no direct context, stale mismatched rows auto-invalidate, and completion clears the consumed typed key without deleting unrelated pending contexts.
[x] Automation multi-context clear action 2026-05-04: `Clear Follow-up` can now clear either the active context key or all pending context keys for the current flow/chat/sender, with builder fields, runtime outputs, and regression coverage for preserving other sender scopes.
[x] Bot Service low-token AI prompt 2026-05-04: live flow id 16 now sends only selected pending summary fields to AI, removes full pending-context list/object tokens from the prompt, and caps JSON output at 120 tokens.
[x] Bot Service multi-context maintenance 2026-05-04: live flow id 16 now emits `contextAction` so completed new-topic replies keep unrelated typed pending contexts while true continuations still clear the consumed context on completion.
[x] Flow edge Run once context-menu cleanup 2026-05-04: Run once is managed from the link context menu with a required TTL prompt, edge once metadata is normalized to canonical fields, shipped templates use explicit `condition_once` nodes where appropriate, and regression coverage confirms repeated once-gated targets are skipped within TTL.
[x] Automation flow stale-save guard 2026-05-04: flow rows now carry a revision token, builder saves include that token, and stale full-definition overwrites are rejected with 409 so an older open canvas cannot disable or remove the Bot Service Run once acknowledgement branch.
[x] Bot Service acknowledgement code-level pending-context guard 2026-05-04: live flow id 52 keeps the simple `message_gate -> Acknowledgement` Run once side edge, and shared Run once execution skips that target when any pending follow-up context exists, without adding an extra visible Logic block.
[x] Automation pending follow-up debounce 2026-05-04: live pending-context replies are grouped per flow/chat/sender and delayed for `AUTOMATION_PENDING_FOLLOWUP_DEBOUNCE_MS` (default 60000ms), resetting on each fragment and executing once with combined text after the user pauses.
[x] Automation sustained follow-up presence 2026-05-04: pending follow-up debounce now starts typing/recording presence immediately for direct and group mention replies, keeps refreshing it until the delayed flow finishes, and Presence nodes hold composing/recording through the current flow run instead of sending a one-shot chatstate that expires early.
[x] Automation group owner mention LID alias fix 2026-05-04: owner-mentioned/direct conditions and mention trigger metadata now match group mentions that arrive as the owner's Baileys LID when projection evidence links that LID to the owner's PN JID, so Bot Service group mentions do not fail the owner gate.
[x] Automation generic Logic LID alias comparison 2026-05-04: generic Logic `one_of`/equality comparisons now use retained PN/LID alias evidence too, so saved rules such as `{mentionedJids} one_of {ownerJid}` pass for Baileys LID mentions without changing the visible Bot Service flow.
[x] Bot Service private group-mention replies 2026-05-04: live Bot Service id 52 now reacts 👍 to owner mentions in groups, keeps all text replies/acknowledgements on `{senderDirectJid}`, and leaves the group without bot text replies.
[x] Bot Service blood follow-up prompt cleanup 2026-05-04: blood intent now keeps `bloodGroup` inside `responseJson.data`, requires only blood group/location/needed date, never asks for type/service/hospital, and clears bad pending rows created by the old prompt.
[x] Bot Service group-to-private pending follow-up 2026-05-04: private replies now find same-sender pending context created from a group owner mention, consume it once, and clear the original group-scoped row after completion.
[x] Bot Service split AI token optimization 2026-05-04: live flow id 52 now routes pending follow-ups to a compact merge AI and new requests to a shorter classifier, with shared blood aliases so downstream donor search works from either AI branch.
[x] Automation sibling send ordering 2026-05-04: immediate sibling nodes now run before deeper descendants, so Bot Service acknowledgement sends before the unregistered-user invite while typing presence still starts first.
[x] Bot Service compact AI prompts 2026-05-04: revised live flow id 52 prompts after user edits, reducing new-request prompt to 869 chars and follow-up prompt to 942 chars while preserving route/type schema, pending merge behavior, blood rules, and output aliases.
[x] Automation flow-position execution order 2026-05-04: ready automation branches now execute by visible node position (`x`, then `y`) so later/right-side actions cannot overtake earlier actions from another branch.
[x] Bot Service combined AI prompt 2026-05-04: live flow id 52 now uses one 884-character `Understand request` prompt for both new and pending replies, removing the pending gate/follow-up AI nodes while preserving pending merge and blood/search output aliases.
[x] Automation graph-link execution order 2026-05-04: ready automation branches now follow explicit/link path order first, keep `x/y` only as fallback, preserve typing/recording as a prelude before delayed sends, and prevent deeper descendants from overtaking shallower sibling actions.
[x] Bot Service split-AI echo repair 2026-05-04: live flow id 52 now uses separate optimized new/follow-up AI prompts, removes the unsafe blood-false-to-send path, prevents empty send templates from echoing incoming text, and adds provider-neutral JSON-only AI system guidance.
[x] Automation Send Message multiline preservation 2026-05-04: Send/Template/Text/Caption/Status node settings now use multiline editors where appropriate, textarea saves preserve line breaks, and runtime regression coverage confirms configured `\n` text is sent unchanged.
[x] Automation flow scoped variables 2026-05-04: flow settings now preserve custom `key=value` variables, show them under Scoped Variables, and inject them into runtime outputs so node settings can resolve tokens such as `{serviceUrl}` and `{serviceToken}` generically.
