/**
 * WhatsAPI Message-log tests — the Logs funnel (V20).
 *
 *   1. Schema: hub_messages gains a `source` column; legacy installs are
 *      backfilled from event_key / campaign_id linkage.
 *   2. recordOutboundMessage: contact upsert for 1:1 chats, group jids get
 *      no contact, full row fields (message id, wa_ack, source, preview
 *      clip) and NEVER throws.
 *   3. sendChatRoute hook: a text send through the instance REST surface
 *      records a hub_messages row with source='instance' + the WhatsApp
 *      message id from the send result.
 *   4. HTTP surface (express-mounted): listMessages exposes sourceCounts +
 *      the source filter; the WordPress legacy ingest path stamps
 *      source='event' and stores the real WhatsApp message id.
 *
 * Run: node test/message-log.test.js   (wired into test/run-all.js)
 */
const assert = require('assert');
const path = require('path');
const fs = require('fs');
const os = require('os');

process.env.NODE_ENV = process.env.NODE_ENV || 'test';

const ROOT = path.join(__dirname, '..');
const { createHubTables } = require('../api/hub/schema');
const { recordOutboundMessage, jidToPhone } = require('../api/hub/message-log');
const router = require('../api/hub/router');
const globalDb = require('../api/core/db');
const createSendHelpers = require('../api/whatsapp/send');
const Database = require('better-sqlite3');

const failures = [];
let checks = 0;
function check(name, fn) {
  checks += 1;
  try {
    fn();
    console.log(`  ok  ${name}`);
  } catch (error) {
    failures.push({ name, error });
    console.error(`FAIL  ${name}\n     ${error && error.stack ? error.stack.split('\n').slice(0, 4).join('\n     ') : error}`);
  }
}
async function checkAsync(name, fn) {
  checks += 1;
  try {
    await fn();
    console.log(`  ok  ${name}`);
  } catch (error) {
    failures.push({ name, error });
    console.error(`FAIL  ${name}\n     ${error && error.stack ? error.stack.split('\n').slice(0, 4).join('\n     ') : error}`);
  }
}

function makeDb() {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'wa-msglog-'));
  return new Database(path.join(scratch, 'control.sqlite'));
}

/* Legacy pre-V20 hub_messages shape (no source column). */
function makeLegacyDb() {
  const db = makeDb();
  db.exec(`
    CREATE TABLE hub_messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      channel TEXT NOT NULL DEFAULT 'whatsapp',
      direction TEXT NOT NULL DEFAULT 'out',
      contact_id INTEGER,
      to_addr TEXT, body_preview TEXT,
      status TEXT NOT NULL DEFAULT 'sent',
      campaign_id INTEGER, session_id TEXT, error TEXT,
      event_key TEXT, created_at INTEGER NOT NULL
    )`);
  const now = Date.now();
  db.prepare("INSERT INTO hub_messages (channel, direction, to_addr, status, event_key, created_at) VALUES ('whatsapp','out','+111','sent','woocommerce.order.created',?)").run(now);
  db.prepare("INSERT INTO hub_messages (channel, direction, to_addr, status, campaign_id, created_at) VALUES ('whatsapp','out','+222','sent',7,?)").run(now);
  db.prepare("INSERT INTO hub_messages (channel, direction, to_addr, status, created_at) VALUES ('whatsapp','out','+333','sent',?)").run(now);
  return db;
}

(async () => {
  console.log('\nMessage log — every sent message, one funnel\n============================================');

  /* ── [1] Schema migration + backfill ────────────────────────────────── */
  console.log('\n[1] source column + legacy backfill');
  check('legacy install upgraded in place with backfilled sources', () => {
    const db = makeLegacyDb();
    createHubTables(db); /* idempotent: ALTERs + backfill run here */
    const cols = db.prepare('PRAGMA table_info(hub_messages)').all().map((c) => c.name);
    assert.ok(cols.includes('source'), 'source column added');
    const byAddr = {};
    for (const r of db.prepare('SELECT to_addr, source FROM hub_messages').all()) byAddr[r.to_addr] = r.source;
    assert.strictEqual(byAddr['+111'], 'event', 'event_key row → event');
    assert.strictEqual(byAddr['+222'], 'campaign', 'campaign row → campaign');
    assert.strictEqual(byAddr['+333'], 'console', 'plain row → console');
    createHubTables(db); /* second run must not re-run the backfill */
    const still = db.prepare("SELECT source FROM hub_messages WHERE to_addr = '+111'").get();
    assert.strictEqual(still.source, 'event');
  });
  check('fresh install carries source in the DDL', () => {
    const db = makeDb();
    createHubTables(db);
    const cols = db.prepare('PRAGMA table_info(hub_messages)').all().map((c) => c.name);
    assert.ok(cols.includes('source'));
  });

  /* ── [2] recordOutboundMessage ──────────────────────────────────────── */
  console.log('\n[2] recordOutboundMessage (the funnel every surface calls)');
  const db = makeDb();
  createHubTables(db);
  globalDb.setDb(db);
  check('1:1 send creates the contact + full row', () => {
    const id = recordOutboundMessage({
      sessionId: 'session_a', chatId: '15550001111@s.whatsapp.net',
      messageId: 'WAMID1', preview: 'Hello there', source: 'instance',
    }, { db });
    assert.ok(id, 'returns the row id');
    const row = db.prepare('SELECT * FROM hub_messages WHERE id = ?').get(id);
    assert.strictEqual(row.source, 'instance');
    assert.strictEqual(row.direction, 'out');
    assert.strictEqual(row.channel, 'whatsapp');
    assert.strictEqual(row.message_id, 'WAMID1');
    assert.strictEqual(row.wa_ack, 2);
    assert.strictEqual(row.to_addr, '15550001111@s.whatsapp.net');
    assert.strictEqual(row.body_preview, 'Hello there');
    assert.strictEqual(row.status, 'sent');
    assert.ok(row.contact_id, 'contact resolved');
    const contact = db.prepare('SELECT * FROM hub_contacts WHERE id = ?').get(row.contact_id);
    assert.strictEqual(contact.phone, '+15550001111');
    assert.ok(contact.last_seen_at, 'contact touched');
  });
  check('second send reuses the contact (no duplicate rows in hub_contacts)', () => {
    const before = db.prepare('SELECT COUNT(*) c FROM hub_contacts').get().c;
    recordOutboundMessage({ sessionId: 'session_a', chatId: '15550001111@s.whatsapp.net', messageId: 'WAMID2', preview: 'Again', source: 'instance' }, { db });
    const after = db.prepare('SELECT COUNT(*) c FROM hub_contacts').get().c;
    assert.strictEqual(before, after, 'same contact reused');
  });
  check('group jid records the row without a contact', () => {
    const id = recordOutboundMessage({ sessionId: 'session_a', chatId: '120363@g.us', messageId: 'WAMID3', preview: 'Group hello', source: 'console' }, { db });
    const row = db.prepare('SELECT * FROM hub_messages WHERE id = ?').get(id);
    assert.strictEqual(row.contact_id, null);
    assert.strictEqual(row.to_addr, '120363@g.us');
  });
  check('preview is clipped to 160 chars and whitespace-normalised', () => {
    const id = recordOutboundMessage({ sessionId: 's', chatId: '15550001111@s.whatsapp.net', preview: 'x'.repeat(400), source: 'instance' }, { db });
    const row = db.prepare('SELECT body_preview FROM hub_messages WHERE id = ?').get(id);
    assert.strictEqual(row.body_preview.length, 160);
    assert.ok(row.body_preview.endsWith('…'));
  });
  check('garbage input never throws (send paths must not fail on logging)', () => {
    assert.strictEqual(recordOutboundMessage(null, { db }), null);
    assert.strictEqual(recordOutboundMessage({ chatId: 42, preview: {} }, { db }) !== null, true);
    globalDb.setDb(null); /* no global fallback reachable */
    assert.strictEqual(recordOutboundMessage({ chatId: 'not-a-jid', preview: 'x' }, {}), null);
    globalDb.setDb(db);
  });
  check('jidToPhone: phones, LIDs, groups, newsletters', () => {
    assert.strictEqual(jidToPhone('15550001111@s.whatsapp.net'), '+15550001111');
    assert.strictEqual(jidToPhone('36717776130099@lid'), '+36717776130099');
    assert.strictEqual(jidToPhone('120363@g.us'), null);
    assert.strictEqual(jidToPhone('123@newsletter'), null);
    assert.strictEqual(jidToPhone(''), null);
  });

  /* ── [3] sendChatRoute hook (instance REST surface) ─────────────────── */
  console.log('\n[3] instance send hook');
  await checkAsync('a text send through sendChatRoute lands in the log with source=instance', async () => {
    const helpers = createSendHelpers({
      getSessionRuntimeOrDeny: (req, res) => ({
        sessionInfo: { sessionId: 'session_hook' },
        session: { sendTextMessage: (chatId, text) => Promise.resolve({ key: { id: 'WAMID-HOOK' } }) },
      }),
      requestValue: (req, ...keys) => keys.map((k) => req.body?.[k]).find((v) => v !== undefined && v !== null && v !== ''),
      trimText: (v) => String(v || '').trim(),
      parseBoolean: () => false,
      jsonError: (res, status, message) => { throw new Error(message); },
      sendRouteError: (res, error) => { throw error; },
      sanitizeMentions: () => [],
      decodeBase64Buffer: () => null,
      toHttpUrl: (v) => v,
      assertContentUrlsPublic: async () => {},
      buildVcard: () => ({}),
      normalizeContactJid: (v) => String(v || ''),
      normalizeParticipantList: () => [],
      normalizeMediaUploadValue: () => null,
      ensureSessionReady: async () => {},
      readModel: {},
      hasWhatsappResourceAccess: () => true,
      getQuotedMessageForSend: () => null,
    });
    let payload = null;
    const res = { json: (body) => { payload = body; } };
    await helpers.sendChatRoute({
      body: { type: 'text', chatId: '15550009999@s.whatsapp.net', message: 'Sent from the instance UI' },
      authUser: { id: 1 },
    }, res);
    assert.ok(payload && payload.success, 'send responded ok');
    assert.strictEqual(payload.data.key.id, 'WAMID-HOOK');
    const row = db.prepare("SELECT * FROM hub_messages WHERE message_id = 'WAMID-HOOK'").get();
    assert.ok(row, 'recorded in hub_messages');
    assert.strictEqual(row.source, 'instance');
    assert.strictEqual(row.session_id, 'session_hook');
    assert.strictEqual(row.body_preview, 'Sent from the instance UI');
    assert.strictEqual(row.to_addr, '15550009999@s.whatsapp.net');
  });

  /* ── [4] HTTP surface ───────────────────────────────────────────────── */
  console.log('\n[4] HTTP routes (express-mounted)');
  await checkAsync('listMessages returns sourceCounts + honours the source filter; legacy ingest stamps event + message id', async () => {
    const express = require('express');
    const { createHubRouter } = router;
    const http = require('http');
    const app = express();
    app.use(express.json({ limit: '2mb' }));
    db.exec(`CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT UNIQUE, password TEXT, name TEXT, email TEXT,
      phone TEXT, avatar TEXT, role TEXT DEFAULT 'user', plan TEXT DEFAULT 'free', active INTEGER DEFAULT 1,
      api_key TEXT, last_active INTEGER)`);
    db.exec(`CREATE TABLE IF NOT EXISTS user_login_sessions (
      id INTEGER PRIMARY KEY AUTOINCREMENT, token TEXT UNIQUE, user_id INTEGER, is_active INTEGER DEFAULT 1, created_at INTEGER)`);
    db.prepare("INSERT OR IGNORE INTO users (username, role, plan, active, api_key) VALUES ('qa20', 'super_admin', 'enterprise', 1, 'k_qa20')").run();
    db.prepare("INSERT OR IGNORE INTO user_login_sessions (token, user_id, is_active) VALUES ('tok_qa20', (SELECT id FROM users WHERE username='qa20'), 1)").run();
    const sent = [];
    const manager = {
      sessions: new Map([
        ['session_live', {
          sessionId: 'session_live', connectionStatus: 'connected', isConnected: true,
          socket: { sendMessage: (jid, payload) => { sent.push({ jid, text: payload.text }); return Promise.resolve({ key: { id: 'WAMID-ING-' + sent.length } }); } },
        }],
      ]),
    };
    app.use(createHubRouter({ db, manager }));
    const server = await new Promise((resolve) => {
      const s = http.createServer(app);
      s.listen(0, () => resolve(s));
    });
    const base = `http://127.0.0.1:${server.address().port}`;
    const H = { 'Content-Type': 'application/json', 'X-Session-Token': 'tok_qa20' };
    const call = async (method, p, body, headers = H) => {
      const res = await fetch(base + p, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
      return [res.status, await res.json()];
    };

    /* legacy ingest (no rule configured → body fallback path) */
    const [st, ing] = await call('POST', '/api/v1/ingest/wordpress', {
      event: 'woocommerce.order.completed',
      payload: { to: '15550007777', body: 'Order shipped!' },
    }, { 'Content-Type': 'application/json', 'X-API-Key': 'k_qa20' });
    assert.strictEqual(st, 201, 'ingest accepted');
    assert.ok(ing.data.message_id && String(ing.data.message_id).startsWith('WAMID-ING-'), 'response carries the WhatsApp message id');
    const ingRow = db.prepare("SELECT * FROM hub_messages WHERE to_addr = '+15550007777'").get();
    assert.ok(ingRow, 'ingest row recorded');
    assert.strictEqual(ingRow.source, 'event', 'legacy ingest stamps source=event');
    assert.ok(String(ingRow.message_id).startsWith('WAMID-ING-'), 'the real WhatsApp message id is stored (receipt enrichment can join)');

    /* listMessages: sourceCounts present, source filter works */
    const [, all] = await call('GET', '/api/hub/messages?direction=out&per_page=100');
    assert.ok(all.data.sourceCounts, 'sourceCounts returned');
    assert.ok((all.data.sourceCounts.instance || 0) >= 1, 'instance count present');
    assert.ok((all.data.sourceCounts.event || 0) >= 1, 'event count present');
    assert.ok((all.data.sourceCounts.console || 0) >= 1, 'console count present');
    const [, onlyInstance] = await call('GET', '/api/hub/messages?direction=out&source=instance&per_page=100');
    assert.ok(onlyInstance.data.items.length >= 1);
    assert.ok(onlyInstance.data.items.every((m) => m.source === 'instance'), 'filter returns only instance rows');
    const [, onlyEvent] = await call('GET', '/api/hub/messages?direction=out&source=event&per_page=100');
    assert.ok(onlyEvent.data.items.every((m) => m.source === 'event' || m.event_key), 'filter returns only event rows');

    /* cleanup: only rows created by THIS test (phones 555000xxxx) remain? no —
       drop the ingest artefacts so counts stay deterministic for nothing else
       (this db is scratch; nothing to clean). */
    await new Promise((resolve) => server.close(resolve));
    globalDb.setDb(null);
  });

  console.log(`\n${failures.length ? 'FAILURES: ' + failures.length : 'ALL PASSED'} — ${checks} checks\n`);
  if (failures.length) process.exitCode = 1;
})();
