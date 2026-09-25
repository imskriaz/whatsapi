/**
 * WhatsAPI Events tests — the BY-EVENT template system (V17 → V19).
 *
 *   1. Catalog: every key unique, every event carries variables + a starter
 *      template, plugin list covers all major WordPress plugins.
 *   2. Template renderer: {{var}}, {{var| prefix}} for optional parts,
 *      unknown tokens stripped.
 *   3. Rule storage: upsert / list / delete round-trip in hub_event_rules.
 *   4. fireEvent engine (fake WhatsApp manager): device-level send, auto
 *      fallback, offline-device queueing, delay scheduling, fire stats,
 *      contact upsert + hub_messages rows with event_key provenance.
 *   5. HTTP surface (express-mounted): events are MANAGED FROM THE PLUGIN
 *      over API-key routes — GET/PUT/DELETE /api/v1/events[/:key], test-send
 *      via /api/v1/events/:key/test — while the console's session-auth
 *      surface no longer exposes them. Ingest keeps the template path +
 *      legacy body fallback + unknown event rejection.
 *
 * Run: node test/events.test.js   (wired into test/run-all.js)
 */
const assert = require('assert');
const path = require('path');
const fs = require('fs');
const os = require('os');

process.env.NODE_ENV = process.env.NODE_ENV || 'test';

const ROOT = path.join(__dirname, '..');
const { createHubTables } = require('../api/hub/schema');
const events = require('../api/hub/events');
const router = require('../api/hub/router');
const { upsertHubContact } = router;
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
const waitUntil = async (fn, { timeoutMs = 6000, stepMs = 20 } = {}) => {
  const started = Date.now();
  for (;;) {
    if (fn()) return true;
    if (Date.now() - started > timeoutMs) return false;
    await new Promise((r) => setTimeout(r, stepMs));
  }
};

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'wa-events-'));
const db = new Database(path.join(scratch, 'control.sqlite'));
createHubTables(db);

/* a fake WhatsApp manager: two devices, one connected */
function fakeManager() {
  const sent = [];
  const mk = (sessionId, connected) => ({
    sessionId,
    connectionStatus: connected ? 'connected' : 'logged_out',
    socket: connected ? { sendMessage: (jid, payload) => {
      sent.push({ sessionId, jid, text: payload.text });
      return Promise.resolve({ key: { id: 'msg-' + sent.length } });
    } } : null,
  });
  const sessions = new Map([
    ['session_dev_a', mk('session_dev_a', true)],
    ['session_dev_b', mk('session_dev_b', false)],
  ]);
  return { sessions, sent };
}

(async () => {
  console.log('\nEvents — per-event WordPress templates\n=======================================');

  /* ── [1] Catalog ───────────────────────────────────────────────────── */
  console.log('\n[1] Event catalog');
  check('catalog covers every major plugin family', () => {
    const plugins = new Set(events.EVENT_CATALOG.map((e) => e.plugin));
    for (const expected of ['wordpress', 'woocommerce', 'contact-form-7', 'wpforms', 'gravity-forms',
      'fluent-forms', 'ninja-forms', 'elementor-forms', 'formidable-forms', 'buddypress', 'learndash', 'givewp']) {
      assert.ok(plugins.has(expected), `missing plugin ${expected}`);
    }
    assert.ok(events.EVENT_CATALOG.length >= 30, 'a compact-but-complete catalog (30+ events)');
  });
  check('keys are unique and every event is complete', () => {
    assert.strictEqual(events.EVENT_CATALOG.length, events.CATALOG_KEYS.length);
    for (const def of events.EVENT_CATALOG) {
      assert.ok(def.key && def.name && def.description, def.key + ' needs key/name/description');
      assert.ok(Array.isArray(def.variables) && def.variables.length, def.key + ' needs variables');
      assert.ok(def.defaultBody && def.defaultBody.includes('{{'), def.key + ' needs a starter template');
      assert.ok(events.PLUGIN_META[def.plugin], def.key + ' plugin known: ' + def.plugin);
    }
  });

  /* ── [2] Renderer ──────────────────────────────────────────────────── */
  console.log('\n[2] Template renderer');
  check('variables, optional prefixes and unknown-token stripping', () => {
    const out = events.renderEventBody(
      'Hi {{name}}! Order #{{order}} for {{total}}.{{tracking| Track: }} {{missing}}',
      { name: 'Jane', order: '1543', total: '$9' },
    );
    assert.strictEqual(out, 'Hi Jane! Order #1543 for $9.');
    const withTracking = events.renderEventBody('Shipped!{{tracking| Track: }}', { tracking: '1Z9' });
    assert.strictEqual(withTracking, 'Shipped! Track: 1Z9');
    const empty = events.renderEventBody('   {{x}}   ', {});
    assert.strictEqual(empty, '');
  });

  /* ── [3] Rule storage ─────────────────────────────────────────────── */
  console.log('\n[3] Rule storage');
  check('upsert / list / delete round-trip', () => {
    const put = events.upsertEventRule(db, 'woocommerce.order.completed', {
      enabled: true, body: 'Order {{order}} done, {{name}}!', device_session_id: 'session_dev_a', delay_seconds: 30,
    }, 'qa');
    assert.ok(put.ok && put.data.enabled === 1);
    assert.strictEqual(put.data.delay_seconds, 30);
    assert.ok(events.getEventRule(db, 'woocommerce.order.completed'));
    const listed = events.listEvents(db);
    assert.strictEqual(listed.configured, 1);
    assert.strictEqual(listed.enabled, 1);
    const woocommerce = listed.plugins.find((p) => p.plugin === 'woocommerce');
    const completed = woocommerce.events.find((e) => e.key === 'woocommerce.order.completed');
    assert.strictEqual(completed.body, 'Order {{order}} done, {{name}}!');
    assert.strictEqual(completed.device_session_id, 'session_dev_a');
    /* unknown event rejected; enabled-without-body rejected */
    assert.strictEqual(events.upsertEventRule(db, 'nope.nope', {}).status, 404);
    assert.strictEqual(events.upsertEventRule(db, 'givewp.donation.received', { enabled: true, body: '   ' }).status, 400);
    /* delete */
    const gone = events.deleteEventRule(db, 'woocommerce.order.completed');
    assert.strictEqual(gone.data.deleted, 1);
    assert.strictEqual(events.listEvents(db).configured, 0);
    /* restore for later sections */
    events.upsertEventRule(db, 'woocommerce.order.completed', {
      enabled: true, body: 'Order {{order}} done, {{name}}!', device_session_id: 'session_dev_a', delay_seconds: 0,
    }, 'qa');
  });

  /* ── [4] fireEvent engine ─────────────────────────────────────────── */
  console.log('\n[4] fireEvent (device-level communication)');
  await checkAsync('rule sends through ITS device with rendered variables', async () => {
    const manager = fakeManager();
    const fired = await events.fireEvent({
      db, manager, event: 'woocommerce.order.completed',
      payload: { to: '+15550001111', name: 'Jane', vars: { name: 'Jane', order: '77', tracking: '1Z99' } },
      upsertHubContact, logActivity: () => {}, dispatchHubEvent: () => {},
    });
    assert.ok(fired.matched && fired.sent, JSON.stringify(fired));
    assert.strictEqual(fired.session_id, 'session_dev_a', 'sent by the chosen device');
    assert.strictEqual(manager.sent.length, 1);
    assert.strictEqual(manager.sent[0].jid, '15550001111@s.whatsapp.net');
    assert.strictEqual(manager.sent[0].text, 'Order 77 done, Jane!');
    const row = db.prepare("SELECT * FROM hub_messages WHERE to_addr = '+15550001111' ORDER BY id DESC LIMIT 1").get();
    assert.ok(row, 'hub_messages row recorded');
    assert.strictEqual(row.channel, 'whatsapp', 'WhatsApp only');
    assert.strictEqual(row.status, 'sent');
    assert.strictEqual(row.session_id, 'session_dev_a');
    assert.strictEqual(row.event_key, 'woocommerce.order.completed', 'event provenance recorded');
    const contact = db.prepare("SELECT * FROM hub_contacts WHERE phone = '+15550001111'").get();
    assert.ok(contact, 'recipient became a contact');
    const rule = events.getEventRule(db, 'woocommerce.order.completed');
    assert.ok(rule.fire_count >= 1 && rule.last_fired_at > 0, 'fire stats bumped');
  });
  await checkAsync('offline chosen device queues instead of leaking to another number', async () => {
    events.upsertEventRule(db, 'woocommerce.order.completed', { enabled: true, body: 'retry me', device_session_id: 'session_dev_b' }, 'qa');
    const manager = fakeManager();
    const fired = await events.fireEvent({
      db, manager, event: 'woocommerce.order.completed',
      payload: { to: '+15550002222', vars: {} },
      upsertHubContact, logActivity: () => {}, dispatchHubEvent: () => {},
    });
    assert.ok(fired.matched && !fired.sent);
    assert.strictEqual(fired.reason, 'device_offline');
    assert.strictEqual(manager.sent.length, 0, 'never leaked through the connected device');
    const row = db.prepare("SELECT * FROM hub_messages WHERE to_addr = '+15550002222' ORDER BY id DESC LIMIT 1").get();
    assert.strictEqual(row.status, 'queued');
    assert.strictEqual(row.error, 'device_offline');
  });
  await checkAsync('Auto (no device) uses the first connected instance', async () => {
    events.upsertEventRule(db, 'wordpress.user.created', { enabled: true, body: 'Welcome {{name}}!' }, 'qa');
    const manager = fakeManager();
    const fired = await events.fireEvent({
      db, manager, event: 'wordpress.user.created',
      payload: { to: '+15550003333', name: 'Ada', vars: { name: 'Ada', username: 'ada', site: 'X' } },
      upsertHubContact, logActivity: () => {}, dispatchHubEvent: () => {},
    });
    assert.ok(fired.matched && fired.sent);
    assert.strictEqual(fired.session_id, 'session_dev_a');
    assert.strictEqual(manager.sent[0].text, 'Welcome Ada!');
  });
  await checkAsync('disabled rule does not match → legacy path stays available', async () => {
    events.upsertEventRule(db, 'wordpress.user.created', { enabled: false, body: 'nope' }, 'qa');
    const manager = fakeManager();
    const fired = await events.fireEvent({
      db, manager, event: 'wordpress.user.created', payload: { to: '+15550004444', vars: {} },
      upsertHubContact, logActivity: () => {}, dispatchHubEvent: () => {},
    });
    assert.strictEqual(fired.matched, false);
    assert.strictEqual(manager.sent.length, 0);
  });
  await checkAsync('delay schedules the send and marks it scheduled', async () => {
    events.upsertEventRule(db, 'wordpress.user.created', { enabled: true, body: 'late {{name}}', delay_seconds: 1 }, 'qa');
    const manager = fakeManager();
    const fired = await events.fireEvent({
      db, manager, event: 'wordpress.user.created',
      payload: { to: '+15550005555', name: 'Bo', vars: { name: 'Bo' } },
      upsertHubContact, logActivity: () => {}, dispatchHubEvent: () => {},
    });
    assert.ok(fired.matched && fired.scheduled);
    const row = db.prepare("SELECT * FROM hub_messages WHERE to_addr = '+15550005555' ORDER BY id DESC LIMIT 1").get();
    assert.strictEqual(row.status, 'scheduled');
    assert.ok(await waitUntil(() => manager.sent.length === 1, { timeoutMs: 4000 }), 'delayed send happened');
    assert.strictEqual(manager.sent[0].text, 'late Bo');
    assert.ok(await waitUntil(() => {
      const updated = db.prepare("SELECT status FROM hub_messages WHERE id = ?").get(row.id);
      return updated.status === 'sent';
    }, { timeoutMs: 4000 }), 'message marked sent after the delay');
  });

  /* ── [5] HTTP surface ───────────────────────────────────────────── */
  console.log('\n[5] HTTP routes (express-mounted — plugin-managed events)');
  await checkAsync('API-key events CRUD + ingest template path + legacy fallback', async () => {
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
    db.prepare("INSERT OR IGNORE INTO users (username, role, plan, active, api_key) VALUES ('qa17', 'super_admin', 'enterprise', 1, 'k_qa17')").run();
    db.prepare("INSERT OR IGNORE INTO user_login_sessions (token, user_id, is_active) VALUES ('tok_qa17', (SELECT id FROM users WHERE username='qa17'), 1)").run();
    const manager = fakeManager();
    app.use(createHubRouter({ db, manager }));
    const server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, resolve));
    const base = `http://127.0.0.1:${server.address().port}`;
    const H = { 'Content-Type': 'application/json', 'X-Session-Token': 'tok_qa17' };
    const K = { 'Content-Type': 'application/json', 'X-API-Key': 'k_qa17' };
    const call = async (method, p, body, headers = K) => {
      const res = await fetch(base + p, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
      return [res.status, await res.text()];
    };
    try {
      /* catalog list over the PLUGIN surface (API key) */
      let [st, body] = await call('GET', '/api/v1/events');
      assert.strictEqual(st, 200);
      const data = JSON.parse(body).data;
      assert.ok(data.plugins.length >= 12);
      assert.ok(data.total >= 30);
      assert.ok(Array.isArray(data.devices) && data.devices.some((d) => d.sessionId === 'session_dev_a'));

      /* the console's session-auth events surface is GONE (404, not 200) */
      let [stHub] = await call('GET', '/api/hub/events', undefined, H);
      assert.notStrictEqual(stHub, 200, 'console no longer lists events');
      [stHub] = await call('PUT', '/api/hub/events/woocommerce.order.created', { enabled: true, body: 'x' }, H);
      assert.notStrictEqual(stHub, 200, 'console can no longer write event rules');

      /* create a rule the way the plugin's Events tab does */
      [st, body] = await call('PUT', '/api/v1/events/woocommerce.order.created', {
        enabled: true, body: 'Thanks {{name}}! Order #{{order}} ✓', device_session_id: null,
      });
      assert.strictEqual(st, 200, body.slice(0, 200));
      const saved = JSON.parse(body).data;
      assert.ok(String(saved.created_by).startsWith('wp:'), 'actor stamped as plugin surface');

      /* ingest fires the template (API-key auth, like the WP plugin) */
      [st, body] = await call('POST', '/api/v1/ingest/wordpress', {
        event: 'woocommerce.order.created',
        payload: { to: '+15550006666', name: 'Cy', vars: { name: 'Cy', order: '99', total: '$5' } },
      });
      assert.strictEqual(st, 201, body.slice(0, 200));
      const fired = JSON.parse(body).data;
      assert.strictEqual(fired.matched, true, 'template path taken');
      assert.ok(fired.message_id);
      assert.strictEqual(manager.sent.filter((s) => s.jid === '15550006666@s.whatsapp.net').length, 1);
      assert.strictEqual(manager.sent.find((s) => s.jid === '15550006666@s.whatsapp.net').text, 'Thanks Cy! Order #99 ✓');
      const prov = db.prepare('SELECT event_key, source, message_id FROM hub_messages WHERE id = ?').get(fired.row_id);
      assert.strictEqual(prov.event_key, 'woocommerce.order.created', 'outbox provenance recorded');
      assert.strictEqual(prov.source, 'event', 'log provenance recorded');
      assert.strictEqual(prov.message_id, fired.message_id, 'the WhatsApp message id is stored for receipt enrichment');

      /* untemplated event with a legacy body still sends (event_key kept) */
      [st, body] = await call('POST', '/api/v1/ingest/wordpress', {
        event: 'buddypress.activity.mention',
        payload: { to: '+15550007777', body: 'legacy body path' },
      });
      assert.strictEqual(st, 201);
      const legacy = JSON.parse(body).data;
      assert.strictEqual(legacy.matched, false);
      assert.strictEqual(manager.sent.filter((s) => s.text === 'legacy body path').length, 1);
      const legacyRow = db.prepare('SELECT event_key, source, message_id FROM hub_messages WHERE id = ?').get(legacy.row_id);
      assert.strictEqual(legacyRow.event_key, 'buddypress.activity.mention', 'legacy path provenance too');
      assert.strictEqual(legacyRow.source, 'event', 'legacy rows are event-sourced too');
      assert.strictEqual(legacyRow.message_id, legacy.message_id, 'legacy path stores the real WhatsApp message id');

      /* unknown event rejected */
      [st] = await call('POST', '/api/v1/ingest/wordpress', { event: 'nope.nothing', payload: {} });
      assert.strictEqual(st, 400);

      /* test-send from the plugin editor: renders the rule with sample variables */
      [st, body] = await call('POST', '/api/v1/events/woocommerce.order.created/test', { to: '+15550008888' });
      assert.strictEqual(st, 200, body.slice(0, 200));
      const test = JSON.parse(body).data;
      assert.ok(test.delivered);
      assert.ok(test.body.includes('Order #1543'), 'sample variables rendered: ' + test.body);
      assert.strictEqual(manager.sent.filter((s) => s.jid === '15550008888@s.whatsapp.net').length, 1);

      /* guards */
      [st] = await call('POST', '/api/v1/events/nope.nothing/test', { to: '+15550000000' });
      assert.strictEqual(st, 404);
      [st] = await call('POST', '/api/v1/events/woocommerce.order.created/test', {});
      assert.strictEqual(st, 400);
      [st] = await call('DELETE', '/api/v1/events/woocommerce.order.created');
      assert.strictEqual(st, 200);
      assert.strictEqual(events.getEventRule(db, 'woocommerce.order.created'), null);

      /* auth + role gates: no key → 401; plain-user key → 403 (writes need moderator) */
      const NK = { 'Content-Type': 'application/json' };
      [st] = await call('GET', '/api/v1/events', undefined, NK);
      assert.strictEqual(st, 401, 'API key required');
      db.prepare("INSERT OR IGNORE INTO users (username, role, plan, active, api_key) VALUES ('qa17u', 'user', 'free', 1, 'k_qa17u')").run();
      const KU = { 'Content-Type': 'application/json', 'X-API-Key': 'k_qa17u' };
      [st] = await call('PUT', '/api/v1/events/wordpress.user.created', { enabled: true, body: 'x' }, KU);
      assert.strictEqual(st, 403, 'role gate holds for key users');
      [st] = await call('GET', '/api/v1/events', undefined, KU);
      assert.strictEqual(st, 200, 'listing is readable for any key user');
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });

  /* summary */
  console.log(`\n${checks - failures.length}/${checks} checks passed`);
  if (failures.length) {
    console.error('\nFAILED:\n' + failures.map((f) => `  · ${f.name}: ${f.error?.message}`).join('\n'));
    process.exit(1);
  }
  db.close();
})().catch((e) => { console.error('FATAL', e); process.exit(1); });
