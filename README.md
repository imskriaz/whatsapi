# WhatsApi

WhatsApi is a self-hosted WhatsApp API, browser dashboard, and Expo mobile client built on Baileys, Express, Socket.IO, and SQLite.

## Purpose

The repository has three main parts:

- `index.js`: boots the server, databases, auth flows, dashboard shell, Swagger docs, and cleanup jobs
- `api/`: REST API routes, auth, WhatsApp session management, Socket.IO integration, and persistence
- `dashboard/`: browser-based operator UI for sessions, chats, contacts, groups, logs, and tools
- `app/`: Expo React Native mobile app for chats, sessions, QR login, notifications, and offline queueing

## Features

- Multi-session WhatsApp connection management
- QR and pairing-code login flows
- Chat, contact, group, community, newsletter, and status APIs
- Real-time dashboard and mobile updates over Socket.IO
- Magic-link login flows for dashboard and mobile
- Scheduled messages, attendance tracking, labels, notes, and saved replies

## Quick Start

### Server

```bash
npm install
npm start
```

Open:

- Dashboard: `http://localhost:3000/`
- Dashboard alias: `http://localhost:3000/app`
- Swagger UI: `http://localhost:3000/api-docs`
- OpenAPI JSON: `http://localhost:3000/api-docs.json`

### Mobile App

```bash
cd app
npm install
npx expo start
```

If Expo reports a plugin error such as `expo-notifications`, install dependencies inside `app/` first.

## Key Environment Variables

| Variable | Default | Description |
| --- | --- | --- |
| `PORT` | `3000` | HTTP port |
| `DASHBOARD_USERNAME` / `USERNAME` | `admin` | Bootstrap dashboard username |
| `DASHBOARD_PASSWORD` / `PASSWORD` | unset | Bootstrap dashboard password; use a long random value |
| `API_KEY` | unset | Optional 32+ character master API key; short/numeric values are rejected |
| `MAGIC_LINK_SECRET` | required in production | 32+ character secret for encrypted user magic links |
| `CORS_ORIGIN` | same-origin in production | Comma-separated allowed origins; wildcard is ignored in production unless `ALLOW_INSECURE_CORS=true` |
| `AUTO_ACTIVATE_USERS` | `false` | Whether self-registered users become active immediately |
| `JSON_BODY_LIMIT` | `25mb` | Maximum JSON/form request body size |
| `SESSION_CLEANUP_DAYS` | `30` | Cleanup threshold for stale sessions |
| `USER_CLEANUP_DAYS` | `365` | Cleanup threshold for inactive users |
| `MEDIA_CLEANUP_DAYS` | `30` | Cleanup threshold for stored media |
| `LOG_RETENTION_DAYS` | `30` | Retention for API and webhook logs |
| `VAPID_PUBLIC_KEY` | auto | Web push public key |
| `VAPID_PRIVATE_KEY` | auto | Web push private key |

For public hosting, reverse proxy to the Node process instead of serving the repository folder directly. Keep `.env`, `data/`, `logs/`, `temp/`, and Baileys `auth/` files outside any web document root.

Registration is invite-only. Admins can create a registration invite from User Links; the invite URL uses `/?invite=<token>`, opens the registration form, and `/api/register` rejects public account creation without a matching unused invite token.

## Important Routes

- `GET /api/sessions`
- `POST /api/sessions/:sessionId/connect`
- `DELETE /api/sessions/:sessionId`
- `POST /api/chats`
- `POST /api/chats/messages`
- `GET /api/logs/webhook`
- `POST /api/send`
- `POST /api/communities`
- `GET /api/me`
- `POST /api/auth/link`
- `POST /api/sessions/link`

Use `/api-docs` for the full endpoint list and schemas.

## API Structure

- `api/index.js`: top-level API route map for `app.use(...)`
- `api/auth/auth.js`: auth middleware entrypoint
- `api/auth/users.js`: active user registration and user-management routes
- `api/auth/account.js`: active login, login auth/session management, profile, preferences, API-key, avatar, and system settings routes
- `api/auth/links.js`: active session-link, user-link, and magic-link routes
- `api/auth/security.js`: active 2FA and push-notification subscription routes
- `api/ui/control.js`: active control-plane routes for sessions, role permissions, QR generation, and scoped access
- `api/ui/automation.js`: active automation, flow, gatekeeper, autorespond, and moderation routes
- `api/whatsapp/router.js`: WhatsApp route entrypoint
- `api/whatsapp/tools.js`: active WhatsApp-adjacent operator tools for labels, notes, scoped access, and message scheduling
- `api/whatsapp/*.js`: WhatsApp runtime, manager, socket, and read-model modules
- `api/ui/ui.js`: remaining search, logs, analytics, AI-assist, support, stats, and attendance routes still being extracted
- `api/core/*.js`: shared database, access, support, and swagger helpers

## Notes

- The browser dashboard is the primary operator interface.
- The mobile app talks to the same server and can log in with either an API key or a QR-driven magic link.
- The backend uses `better-sqlite3`, so database access is synchronous.
- Repo implementation rules for agents and future backend work are pinned in `AGENTS.md`, with Baileys declared as the WhatsApp protocol source of truth.

## Documentation

Use [docs/README.md](./docs/README.md) as the single docs hub for handoff notes and Baileys-grounded design material.

## License

MIT
