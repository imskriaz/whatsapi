/* ═══════════════════════════════════════════════════════════════════════════
   WhatsAPI Hub — REAL metrics engine.

   Aggregates real WhatsApp traffic from the per-session projection databases
   (data/sessions/<id>/session.sqlite — the same store the instance UI reads).
   Nothing here is synthetic: every number is derived from stored messages,
   contacts and campaigns the platform actually sent or received.

   Provides:
     · getRealMetrics({ db, manager })   — TTL-cached aggregate + daily series
                                           (also mirrored into hub_metrics_daily
                                           so the table itself stays real)
     · latestRealMessages({ db, manager }) — cross-instance recent-message feed
     · refreshNow(...)                     — force a re-scan
   ═══════════════════════════════════════════════════════════════════════════ */

'use strict';

const path = require('path');
const fs = require('fs');
const Database = require('better-sqlite3');

const DAY = 86400000;
const REPLY_WINDOW_MS = 7 * DAY;       /* incoming counts as a reply if it follows
                                          our own outgoing within 7 days */
const TTL_MS = 60 * 1000;              /* re-scan at most once a minute */
const FEED_LIMIT_DEFAULT = 10;

/* Invisible protocol stubs never count as traffic (same rule the chat list
 * uses for WhatsApp Web parity). */
const INVISIBLE_STUB_TYPES = [
  'E2E_ENCRYPTED', 'E2E_ENCRYPTED_NOW', 'CIPHERTEXT',
  'BIZ_COEX_PRIVACY_TRANSITION', 'BIZ_COEX_PRIVACY_INIT',
  'BIZ_PRIVACY_MODE_TO_FB', 'BIZ_PRIVACY_MODE_INIT_FB',
];
/* Non-content message types the WhatsApp Web UI never renders as traffic
 * (reactions, protocol/system notices, encrypted envelopes). Same rule the
 * chat list and the inbox engine apply — keeps KPIs honest. */
const NON_CONTENT_TYPES = [
  'reaction', 'poll_vote', 'notification', 'system', 'protocol',
  'encEventResponseMessage', 'secretEncryptedMessage',
];
const NON_CONTENT_SQL = `COALESCE(type, '') NOT IN (${NON_CONTENT_TYPES.map((t) => `'${t}'`).join(',')})`;
const INVISIBLE_SQL = `stub_type IS NULL OR stub_type = '' OR stub_type NOT IN (${INVISIBLE_STUB_TYPES.map(() => '?').join(',')})`;

/* Baileys STATUS enum as rendered by the app's own tick icons:
 * 0/1 pending · 2 server-ack · 3 delivered · 4/5 read/played */
const ACK = { SERVER: 2, DELIVERED: 3, READ: 4 };

let cache = { at: 0, data: null, key: '' };
/* Scoped caches are per-user views (sessionIds filter) — never persisted. */
let scopedCache = { at: 0, data: null, key: '' };

/* ── Session DB reader (readonly, WAL-safe, retried) ─────────────────────── */

function openSessionDbReadonly(sqlitePath) {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      // `timeout` installs the busy handler inside the open call itself, so
      // a locked WAL never throws before busy_timeout can be set — and the
      // old execSync('sleep') retry (which froze the whole event loop for
      // 400ms per attempt) is gone.
      const db = new Database(sqlitePath, { readonly: true, fileMustExist: true, timeout: 3000 });
      db.pragma('busy_timeout = 3000');
      return db;
    } catch (err) {
      if (attempt === 1 || !/busy|locked/i.test(String(err?.message || ''))) return null;
    }
  }
  return null;
}

function tableExists(db, name) {
  try {
    return !!db.prepare(`SELECT 1 FROM sqlite_master WHERE type='table' AND name=?`).get(name);
  } catch { return false; }
}

/* ── Per-session scan ────────────────────────────────────────────────────── */

function scanSessionDb(sqlitePath, sessionId) {
  const out = {
    sessionId,
    daily: new Map(),       /* day -> {in, out, replies} */
    delivery: { sent: 0, acked: 0, delivered: 0, read: 0 },
    hourly: new Map(),      /* hour -> count (14d) */
    dow: new Map(),         /* weekday -> count (14d) */
    types: new Map(),       /* message type -> count (30d) */
    total: 0,
    oldest: null,
    latest: null,
  };
  const db = openSessionDbReadonly(sqlitePath);
  if (!db) return out;
  try {
    if (!tableExists(db, 'proj_messages')) return out;

    const stubParams = INVISIBLE_STUB_TYPES.slice();
    const visible = `(is_deleted = 0 OR is_deleted IS NULL) AND (${INVISIBLE_SQL}) AND ${NON_CONTENT_SQL}`;

    /* Daily volume + reply detection (LAG over each chat's timeline). */
    const dailyRows = db.prepare(`
      SELECT day, SUM(CASE WHEN from_me = 0 THEN 1 ELSE 0 END) AS msgs_in,
             SUM(CASE WHEN from_me = 1 THEN 1 ELSE 0 END) AS msgs_out
      FROM (
        SELECT date(timestamp / 1000, 'unixepoch') AS day, from_me, timestamp
        FROM proj_messages WHERE ${visible}
      ) GROUP BY day
    `).all(...stubParams);
    for (const r of dailyRows) {
      if (!r.day) continue;
      const slot = out.daily.get(r.day) || { in: 0, out: 0, replies: 0 };
      slot.in += Number(r.msgs_in || 0);
      slot.out += Number(r.msgs_out || 0);
      out.total += Number(r.msgs_in || 0) + Number(r.msgs_out || 0);
      out.daily.set(r.day, slot);
    }

    /* Replies: an incoming message that follows our outgoing in the same chat
     * within the reply window (a customer answering our message). */
    try {
      const replyRows = db.prepare(`
        SELECT day, COUNT(*) AS replies FROM (
          SELECT date(timestamp / 1000, 'unixepoch') AS day, from_me, timestamp,
                 LAG(from_me) OVER w AS prev_from_me,
                 LAG(timestamp) OVER w AS prev_ts
          FROM proj_messages WHERE ${visible}
          WINDOW w AS (PARTITION BY chat_id ORDER BY timestamp, message_id)
        ) WHERE from_me = 0 AND prev_from_me = 1 AND (timestamp - prev_ts) <= ?
        GROUP BY day
      `).all(...stubParams, REPLY_WINDOW_MS);
      for (const r of replyRows) {
        if (!r.day) continue;
        const slot = out.daily.get(r.day) || { in: 0, out: 0, replies: 0 };
        slot.replies += Number(r.replies || 0);
        out.daily.set(r.day, slot);
      }
    } catch { /* window functions unavailable — replies stay 0 */ }

    /* Delivery tiers for outgoing messages (real receipt state). */
    const ackRows = db.prepare(`
      SELECT CASE
        WHEN ack >= 4 THEN 'read'
        WHEN ack = 3 THEN 'delivered'
        WHEN ack = 2 THEN 'acked'
        ELSE 'sent'
      END AS tier, COUNT(*) AS c
      FROM proj_messages WHERE from_me = 1 AND ${visible}
      GROUP BY tier
    `).all(...stubParams);
    for (const r of ackRows) {
      const c = Number(r.c || 0);
      out.delivery.sent += c;
      if (r.tier !== 'sent') out.delivery.acked += c;
      if (r.tier === 'delivered' || r.tier === 'read') out.delivery.delivered += c;
      if (r.tier === 'read') out.delivery.read += c;
    }

    /* Hour-of-day + weekday traffic (last 14 days). */
    const trafficRows = db.prepare(`
      SELECT CAST(strftime('%H', timestamp / 1000, 'unixepoch') AS INTEGER) AS hour,
             CAST(strftime('%w', timestamp / 1000, 'unixepoch') AS INTEGER) AS dow,
             COUNT(*) AS c
      FROM proj_messages
      WHERE ${visible} AND timestamp > ?
      GROUP BY hour, dow
    `).all(...stubParams, Date.now() - 14 * DAY);
    for (const r of trafficRows) {
      out.hourly.set(r.hour, (out.hourly.get(r.hour) || 0) + Number(r.c || 0));
      out.dow.set(r.dow, (out.dow.get(r.dow) || 0) + Number(r.c || 0));
    }

    /* Message type mix (last 30 days). */
    const typeRows = db.prepare(`
      SELECT COALESCE(NULLIF(type, ''), 'other') AS type, COUNT(*) AS c
      FROM proj_messages
      WHERE ${visible} AND timestamp > ?
      GROUP BY type ORDER BY c DESC LIMIT 12
    `).all(...stubParams, Date.now() - 30 * DAY);
    for (const r of typeRows) out.types.set(r.type, Number(r.c || 0));

    /* Range info. */
    const range = db.prepare(`SELECT MIN(timestamp) mn, MAX(timestamp) mx FROM proj_messages WHERE ${visible}`).get(...stubParams);
    out.oldest = range?.mn || null;
    out.latest = range?.mx || null;
  } catch {
    /* unreadable session — contributes nothing */
  } finally {
    try { db.close(); } catch {}
  }
  return out;
}

/* ── Cross-session aggregate ─────────────────────────────────────────────── */

function storedSessionPaths(manager, sessionIds = null) {
  const root = path.join(process.cwd(), 'data', 'sessions');
  let ids = [];
  try {
    if (typeof manager?.listStoredSessionIds === 'function') {
      ids = manager.listStoredSessionIds() || [];
    } else {
      ids = fs.readdirSync(root).filter((id) => fs.existsSync(path.join(root, id, 'session.sqlite')));
    }
  } catch { ids = []; }
  return ids
    .map((id) => String(id || '').trim())
    .filter(Boolean)
    /* User scoping: a null filter means "every stored session" (super admin
     * or internal jobs); a Set means "only sessions this user can access". */
    .filter((id) => !sessionIds || sessionIds.has(id))
    .map((id) => ({ sessionId: id, sqlitePath: path.join(root, id, 'session.sqlite') }))
    .filter((s) => fs.existsSync(s.sqlitePath));
}

function computeAggregate(manager, sessionIds = null) {
  const scans = storedSessionPaths(manager, sessionIds).map((s) => scanSessionDb(s.sqlitePath, s.sessionId));
  const daily = new Map();
  const delivery = { sent: 0, acked: 0, delivered: 0, read: 0 };
  const hourly = new Map();
  const dow = new Map();
  const types = new Map();
  let total = 0;
  let oldest = null;
  let latest = 0;
  const scannedIds = [];
  for (const scan of scans) {
    scannedIds.push(scan.sessionId);
    for (const [day, slot] of scan.daily) {
      const agg = daily.get(day) || { in: 0, out: 0, replies: 0 };
      agg.in += slot.in; agg.out += slot.out; agg.replies += slot.replies;
      daily.set(day, agg);
    }
    delivery.sent += scan.delivery.sent;
    delivery.acked += scan.delivery.acked;
    delivery.delivered += scan.delivery.delivered;
    delivery.read += scan.delivery.read;
    for (const [h, c] of scan.hourly) hourly.set(h, (hourly.get(h) || 0) + c);
    for (const [w, c] of scan.dow) dow.set(w, (dow.get(w) || 0) + c);
    for (const [t, c] of scan.types) types.set(t, (types.get(t) || 0) + c);
    total += scan.total;
    if (scan.oldest && (!oldest || scan.oldest < oldest)) oldest = scan.oldest;
    if (scan.latest && scan.latest > latest) latest = scan.latest;
  }
  return {
    sessions: scannedIds,
    sessionsCount: scannedIds.length,
    daily, delivery, hourly, dow, types, total, oldest, latest: latest || null,
  };
}

/* Mirror the real aggregate into hub_metrics_daily so the table itself (and
 * any SQL consumer like the billing usage counter) is real, not seeded. */
function persistDaily(db, agg, extraDaily) {
  try {
    const tx = db.transaction(() => {
      db.prepare('DELETE FROM hub_metrics_daily').run();
      const ins = db.prepare(`
        INSERT INTO hub_metrics_daily (day, messages_in, messages_out, replies, resolved, csat, revenue, new_contacts, campaign_sends, clicks)
        VALUES (?,?,?,?,?,?,?,?,?,?)`);
      for (const [day, slot] of agg.daily) {
        const extra = extraDaily?.get(day) || {};
        ins.run(day, slot.in, slot.out, slot.replies,
          Number(extra.resolved || 0), 0, Number(extra.revenue || 0),
          Number(extra.new_contacts || 0), Number(extra.campaign_sends || 0), Number(extra.clicks || 0));
      }
    });
    tx();
  } catch { /* non-fatal — the in-memory aggregate still serves the request */ }
}

/* Real per-day numbers that live in the hub DB itself. */
function hubDailyExtras(db) {
  const extras = new Map();
  try {
    const rows = db.prepare(`
      SELECT date(created_at / 1000, 'unixepoch') AS day, COUNT(*) AS c
      FROM hub_contacts GROUP BY day
    `).all();
    for (const r of rows) {
      if (!r.day) continue;
      const slot = extras.get(r.day) || {};
      slot.new_contacts = Number(r.c || 0);
      extras.set(r.day, slot);
    }
    const sends = db.prepare(`
      SELECT date(created_at / 1000, 'unixepoch') AS day, COUNT(*) AS c
      FROM hub_messages WHERE direction = 'out' GROUP BY day
    `).all();
    for (const r of sends) {
      if (!r.day) continue;
      const slot = extras.get(r.day) || {};
      slot.campaign_sends = Number(r.c || 0);
      extras.set(r.day, slot);
    }
  } catch {}
  return extras;
}

function cacheKeyFor(manager, sessionIds = null) {
  const ids = storedSessionPaths(manager, sessionIds).map((s) => s.sessionId).join('|');
  const scope = sessionIds ? `scope:${[...sessionIds].sort().join(',')}` : 'all';
  return `${ids}::${manager?.sessions?.size || 0}::${scope}`;
}

function getRealMetrics({ db, manager, force = false, sessionIds = null } = {}) {
  const key = cacheKeyFor(manager, sessionIds);
  if (sessionIds) {
    const fresh = scopedCache.data && scopedCache.key === key && (Date.now() - scopedCache.at) < TTL_MS;
    if (fresh && !force) return scopedCache.data;
  } else {
    const fresh = cache.data && cache.key === key && (Date.now() - cache.at) < TTL_MS;
    if (fresh && !force) return cache.data;
  }

  const agg = computeAggregate(manager, sessionIds);
  const extras = hubDailyExtras(db);
  /* Only the unscoped (workspace-wide) aggregate is persisted — a per-user
   * view must never rewrite the shared hub_metrics_daily mirror. */
  if (!sessionIds) persistDaily(db, agg, extras);

  const data = {
    sessionsCount: agg.sessionsCount,
    sessions: agg.sessions,
    messagesTotal: agg.total,
    oldest: agg.oldest,
    latest: agg.latest,
    delivery: agg.delivery,
    hourly: [...agg.hourly.entries()].map(([hour, total]) => ({ hour, total })).sort((a, b) => a.hour - b.hour),
    dow: [...agg.dow.entries()].map(([dow, total]) => ({ dow, total })).sort((a, b) => a.dow - b.dow),
    typeSplit: [...agg.types.entries()].map(([type, value]) => ({ label: type, value })).sort((a, b) => b.value - a.value),
    series: [...agg.daily.entries()].map(([day, slot]) => ({
      day, in: slot.in, out: slot.out, replies: slot.replies,
      resolved: 0, csat: 0, revenue: 0,
      new_contacts: Number(extras.get(day)?.new_contacts || 0),
      campaign_sends: Number(extras.get(day)?.campaign_sends || 0),
      clicks: 0,
    })).sort((a, b) => (a.day < b.day ? -1 : 1)),
    computedAt: Date.now(),
  };
  if (sessionIds) scopedCache = { at: Date.now(), data, key };
  else cache = { at: Date.now(), data, key };
  return data;
}

function refreshNow({ db, manager } = {}) {
  return getRealMetrics({ db, manager, force: true });
}

/* ── Recent real messages (cross-instance feed) ──────────────────────────── */

function latestRealMessages({ db, manager, limit = FEED_LIMIT_DEFAULT, sessionIds = null } = {}) {
  const cap = Math.max(1, Math.min(50, parseInt(limit, 10) || FEED_LIMIT_DEFAULT));
  const items = [];
  for (const { sessionId, sqlitePath } of storedSessionPaths(manager, sessionIds)) {
    const sdb = openSessionDbReadonly(sqlitePath);
    if (!sdb) continue;
    try {
      if (!tableExists(sdb, 'proj_messages')) continue;
      /* Group names live in proj_group.subject (chats.display_name is NULL
       * for groups by design) — but older/test DBs may not have the table. */
      const groupJoin = tableExists(sdb, 'proj_group')
        ? 'LEFT JOIN proj_group g ON g.group_jid = m.chat_id'
        : '';
            const subjectPart = groupJoin ? "NULLIF(g.subject, '')," : '';
      const rows = sdb.prepare(`
        SELECT m.message_id, m.chat_id, m.from_me, m.ack, m.type, m.text, m.caption, m.timestamp, m.is_deleted,
               COALESCE(NULLIF(c.display_name, ''), NULLIF(c.push_name, ''), NULLIF(c.verified_name, ''),
                        NULLIF(c.short_name, ''), ${subjectPart}
                        CASE WHEN c.phone IS NOT NULL THEN '+' || c.phone END) AS contact_name
        FROM proj_messages m
        LEFT JOIN proj_contact_unified c ON c.canonical_jid = m.chat_id OR c.pn_jid = m.chat_id OR c.lid_jid = m.chat_id
        ${groupJoin}
        WHERE (m.is_deleted = 0 OR m.is_deleted IS NULL)
          AND (m.stub_type IS NULL OR m.stub_type = '' OR m.stub_type NOT IN (${INVISIBLE_STUB_TYPES.map(() => '?').join(',')}))
          AND ${NON_CONTENT_SQL}
        ORDER BY m.timestamp DESC LIMIT ?
      `).all(...INVISIBLE_STUB_TYPES, cap * 2);
      for (const r of rows) {
        items.push({
          session_id: sessionId,
          message_id: r.message_id,
          chat_id: r.chat_id,
          direction: r.from_me ? 'out' : 'in',
          ack: r.ack == null ? null : Number(r.ack),
          type: r.type || 'text',
          body_preview: String(r.text || r.caption || '').slice(0, 80) || `[${r.type || 'message'}]`,
          contact_name: r.contact_name || null,
          timestamp: Number(r.timestamp || 0),
        });
      }
    } catch { /* skip session */ } finally { try { sdb.close(); } catch {} }
  }
  items.sort((a, b) => b.timestamp - a.timestamp);
  return items.slice(0, cap);
}

module.exports = {
  getRealMetrics,
  refreshNow,
  latestRealMessages,
  INVISIBLE_STUB_TYPES,
};
