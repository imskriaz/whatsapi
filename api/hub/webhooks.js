/* ═══════════════════════════════════════════════════════════════════════════
   WhatsAPI Hub — REAL outbound webhook dispatcher.

   Registered webhooks (Settings → Webhooks) actually fire on platform events.
   dispatchHubEvent() is fire-and-forget: callers never await network I/O, the
   POST has a hard timeout, failures are retried once, and every delivery
   updates last_status / last_fired_at so the console shows the real state.

   Events emitted by the platform:
     · message.received / message.sent   — real WhatsApp traffic (all instances)
     · contact.created                   — real contact creation/sync
     · campaign.completed                — broadcast finished (or auto-paused)
     · session.connected / session.disconnected — instance link state
   ═══════════════════════════════════════════════════════════════════════════ */

'use strict';

const FETCH_TIMEOUT_MS = 6000;

let inflight = 0;
const MAX_INFLIGHT = 64;      /* never let webhook fan-out overwhelm the loop */

function safeJson(text, fallback) {
  try { return JSON.parse(text); } catch { return fallback; }
}

async function postWebhook(url, payload) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-WhatsAPI-Event': String(payload?.event || '') },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    return { ok: res.ok, status: res.status };
  } finally {
    clearTimeout(timer);
  }
}

function dispatchHubEvent(db, event, payload = {}, { logger } = {}) {
  if (!db || !event) return;
  let targets = [];
  try {
    targets = db.prepare('SELECT id, url, events FROM hub_webhooks WHERE enabled = 1').all()
      .filter((row) => (safeJson(row.events, []) || []).includes(event));
  } catch { return; }
  if (!targets.length) return;

  const body = {
    event,
    at: Date.now(),
    data: payload && typeof payload === 'object' ? payload : {},
  };

  for (const target of targets) {
    if (inflight >= MAX_INFLIGHT) {
      try { logger?.warn?.(`[webhooks] dropped ${event} → ${target.url} (busy)`); } catch {}
      continue;
    }
    inflight += 1;
    (async () => {
      let result = null;
      let lastError = null;
      for (let attempt = 0; attempt < 2 && !result?.ok; attempt++) {
        try {
          result = await postWebhook(target.url, body);
        } catch (err) {
          lastError = err;
          result = null;
        }
      }
      try {
        db.prepare('UPDATE hub_webhooks SET last_status = ?, last_fired_at = ? WHERE id = ?')
          .run(result ? result.status : 0, Date.now(), target.id);
        if (!result && lastError) {
          db.prepare('UPDATE hub_webhooks SET last_test_message = ? WHERE id = ?')
            .run(String(lastError?.message || lastError).slice(0, 120), target.id);
        }
      } catch {}
      inflight -= 1;
    })();
  }
}

/* Message-event tap: called by the realtime layer for every stored message.
 * Throttled per chat so a busy group cannot flood webhook targets. */
const recentMessageEvents = new Map();
const MESSAGE_EVENT_THROTTLE_MS = 2000;

function dispatchMessageEvent(db, { direction, chatId, sessionId, messageId, preview, timestamp }) {
  if (!db || !direction || !chatId) return;
  const key = `${direction}:${chatId}`;
  const last = recentMessageEvents.get(key) || 0;
  if (Date.now() - last < MESSAGE_EVENT_THROTTLE_MS) return;
  if (recentMessageEvents.size > 500) recentMessageEvents.clear();
  recentMessageEvents.set(key, Date.now());
  dispatchHubEvent(db, direction === 'in' ? 'message.received' : 'message.sent', {
    session_id: sessionId || null,
    chat_id: chatId,
    message_id: messageId || null,
    preview: String(preview || '').slice(0, 120),
    timestamp: Number(timestamp) || Date.now(),
  });
}

module.exports = { dispatchHubEvent, dispatchMessageEvent };
