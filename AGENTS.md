# WhatsApi Agent Rules

## Core Source Of Truth

- For everything related to WhatsApp behavior, the installed Baileys package is the source of truth:
  - `node_modules/@whiskeysockets/baileys`
- This includes, but is not limited to, protocol behavior, message structure, send/relay behavior, receive/update behavior, encryption/decryption, poll creation/votes/results, reactions, edits, deletes, receipts, JID handling, status handling, broadcast handling, newsletter handling, and PN/LID identity logic.
- Before adding or changing any WhatsApp-specific logic, inspect Baileys JavaScript in `node_modules/@whiskeysockets/baileys` and follow its behavior.
- Do not invent local WhatsApp protocol rules first and then try to align them later.
- Before adding a helper, search Baileys and reuse its existing utility if one already exists.

## Baileys Utility Priority

Use Baileys helpers before writing custom logic, especially from:

- `node_modules/@whiskeysockets/baileys/lib/WABinary/jid-utils.js`
- `node_modules/@whiskeysockets/baileys/lib/Utils/decode-wa-message.js`
- `node_modules/@whiskeysockets/baileys/lib/Utils/process-message.js`
- `node_modules/@whiskeysockets/baileys/lib/Utils/messages.js`
- `node_modules/@whiskeysockets/baileys/lib/Socket/messages-send.js`
- `node_modules/@whiskeysockets/baileys/lib/Socket/messages-recv.js`

Prefer reusing these helpers where applicable:

- `jidNormalizedUser`
- `jidDecode`
- `areJidsSameUser`
- `isJidBroadcast`
- `isJidStatusBroadcast`
- `isJidGroup`
- `isJidNewsletter`
- `normalizeMessageContent`
- `getContentType`

## Identity Rules

- Never invent PN/LID mappings that Baileys did not reveal.
- Keep every observed alias and mapping evidence if it came from Baileys events or sync payloads.
- Treat status and broadcast addressing the way Baileys does:
  - chat is the broadcast JID
  - author/sender comes from `participant`
- Do not treat broadcast or status JIDs as normal direct chats in the main chat list.

## Data Retention Rules

- Raw Baileys events must be retained before projection logic depends on them.
- New read-model logic should be replay-safe where practical.
- When identity or projection behavior changes, prefer fixing the shared read path rather than adding scattered UI-only exceptions.

## API And Frontend Rules

- Keep the current dashboard UI and flow stable unless the task explicitly asks for a user-facing change.
- When renaming routes, add the canonical route first, validate the cutover, then remove old aliases once the canonical path is live.
- If a frontend route relies on WhatsApp identity behavior, validate it against live Baileys-backed session data before calling it done.
- Contact, participant, and New Chat entry points must share the same identity/avatar resolution path and paginated loading behavior; do not add one-off participant-list, modal, or direct-chat exceptions.

## Repo Workflow Rules

- Keep pending bugs recorded in `plan.md` under `## Bugs`.
- Keep completed work and notable validation in `log.md`.
- Use the `docs/` folder as support material, but let Baileys code win if docs and implementation drift.
