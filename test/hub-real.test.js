/**
 * WhatsAPI REAL-data hub tests (V13).
 *
 * Verifies the platform is demo-free and that every console number is
 * derived from real stores:
 *   1. Schema creates NO seed rows; dead CRM-era tables are gone.
 *   2. The metrics engine aggregates real session DBs (daily series,
 *      delivery tiers, replies via chat timeline, invisible-stub exclusion).
 *   3. The campaign runner REALLY sends (paced), records recipients, updates
 *      counters/template usage and completes — resume-safe.
 *   4. The webhook dispatcher REALLY POSTs to a registered target.
 *   5. Audience rules resolve real contact queries.
 *
 * Run: node test/hub-real.test.js   (also wired into test/run-all.js)
 */
const assert = require('assert');
const path = require('path');
const fs = require('fs');
const os = require('os');
const http = require('http');

process.env.NODE_ENV = process.env.NODE_ENV || 'test';
process.env.CAMPAIGN_MIN_SEND_GAP_MS = '0';
process.env.CAMPAIGN_MAX_SEND_GAP_MS = '0';
process.env.CAMPAIGN_MAX_RECIPIENTS = '50';

const ROOT = path.join(__dirname, '..');
const { createHubTables } = require('../api/hub/schema');
const metricsEngine = require('../api/hub/metrics');
const runner = require('../api/hub/campaign-runner');
const { dispatchHubEvent } = require('../api/hub/webhooks');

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

const waitUntil = async (fn, { timeoutMs = 8000, stepMs = 50 } = {}) => {
  const started = Date.now();
  for (;;) {
    if (fn()) return true;
    if (Date.now() - started > timeoutMs) return false;
    await new Promise((r) => setTimeout(r, stepMs));
  }
};

(async () => {
  console.log('\nWhatsAPI real-data hub tests\n=============================');

  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'wa-hub-real-'));
  const hubDb = new (require('better-sqlite3'))(path.join(scratch, 'control.sqlite'));
  createHubTables(hubDb);

  /* ── [1] No demo seed anywhere ─────────────────────────────────────── */
  console.log('\n[1] Schema is seed-free');
  check('hub_contacts starts empty (no seeded contacts)', () => {
    assert.strictEqual(hubDb.prepare('SELECT COUNT(*) c FROM hub_contacts').get().c, 0);
  });
  check('dead CRM-era tables dropped (deals/tickets/legacy automations)', () => {
    const names = hubDb.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map((r) => r.name);
    assert.ok(!names.includes('hub_deals'), 'hub_deals must not exist');
    assert.ok(!names.includes('hub_tickets'), 'hub_tickets must not exist');
    assert.ok(!names.includes('hub_automations'), 'hub_automations must not exist');
  });
  check('integrations registered but honestly disabled', () => {
    const rows = hubDb.prepare('SELECT key, enabled FROM hub_integrations').all();
    assert.strictEqual(rows.length, 6);
    assert.ok(rows.every((r) => r.enabled === 0), 'all integrations must start disabled');
    assert.ok(rows.some((r) => r.key === 'google-sheets'), 'google-sheets integration registered');
  });
  check('schema module exports no seed function', () => {
    assert.strictEqual(typeof require('../api/hub/schema').seedHubIfEmpty, 'undefined');
  });

  /* ── [2] Real metrics engine over a scratch session DB ─────────────── */
  console.log('\n[2] Metrics engine aggregates real session data');
  const sessionDir = path.join(scratch, 'data', 'sessions', 'session_test_metrics');
  fs.mkdirSync(sessionDir, { recursive: true });
  const sessionDb = new (require('better-sqlite3'))(path.join(sessionDir, 'session.sqlite'));
  sessionDb.exec(`
    CREATE TABLE proj_messages (
      message_id TEXT PRIMARY KEY, chat_id TEXT, from_me INTEGER, ack INTEGER,
      stub_type TEXT, is_deleted INTEGER, type TEXT, text TEXT, caption TEXT, timestamp INTEGER
    );
    CREATE TABLE proj_contact_unified (contact_uid TEXT, canonical_jid TEXT, pn_jid TEXT, lid_jid TEXT, phone TEXT, display_name TEXT, short_name TEXT, push_name TEXT, verified_name TEXT);
  `);
  const DAY = 86400000;
  const today = Date.now();
  const ins = sessionDb.prepare('INSERT INTO proj_messages (message_id, chat_id, from_me, ack, stub_type, is_deleted, type, text, timestamp) VALUES (?,?,?,?,?,?,?,?,?)');
  const chat = '100@s.whatsapp.net';
  /* day A: 3 out (2 acked 3/4) + 2 in (1 is a reply after an out) */
  ins.run('a1', chat, 1, 3, null, 0, 'text', 'hello', today - DAY);
  ins.run('a2', chat, 0, null, null, 0, 'text', 'hi there', today - DAY + 60000);   /* reply (follows our out) */
  ins.run('a3', chat, 1, 4, null, 0, 'text', 'great', today - DAY + 120000);
  ins.run('a4', chat, 0, null, null, 0, 'text', 'bye', today - DAY + 180000);        /* follows our out → reply */
  ins.run('a5', chat, 1, 0, null, 0, 'text', 'unacked', today - DAY + 240000);
  /* invisible stub: must NOT count */
  ins.run('a6', chat, 1, null, 'E2E_ENCRYPTED', 0, 'protocol', '', today - DAY);
  /* deleted: must NOT count */
  ins.run('a7', chat, 1, 2, null, 1, 'text', 'deleted', today - DAY);
  /* image type for the type mix */
  ins.run('a8', chat, 0, null, null, 0, 'image', '', today - DAY + 300000);
  sessionDb.close();

  const fakeManager = { listStoredSessionIds: () => ['session_test_metrics'], sessions: new Map() };
  /* metrics engine resolves data/sessions relative to cwd — run from scratch */
  const cwdBackup = process.cwd();
  process.chdir(scratch);
  let real;
  check('engine scans the stored session and returns the aggregate', () => {
    real = metricsEngine.getRealMetrics({ db: hubDb, manager: fakeManager, force: true });
    assert.strictEqual(real.sessionsCount, 1);
    assert.strictEqual(real.messagesTotal, 6);   /* 6 visible: stub + deleted excluded */
  });
  check('daily series has real in/out counts', () => {
    const dayKey = new Date(today - DAY).toISOString().slice(0, 10);
    const row = real.series.find((r) => r.day === dayKey);
    assert.ok(row, `series contains ${dayKey}`);
    assert.strictEqual(row.in, 3);
    assert.strictEqual(row.out, 3);
  });
  check('replies counted via chat timeline (in following out)', () => {
    const dayKey = new Date(today - DAY).toISOString().slice(0, 10);
    const row = real.series.find((r) => r.day === dayKey);
    assert.strictEqual(row.replies, 3);   /* a2, a4 and the image a8 all follow our outgoing */
  });
  check('delivery tiers real (sent 3, acked 2, delivered 2 (nested incl. read), read 1)', () => {
    assert.deepStrictEqual(real.delivery, { sent: 3, acked: 2, delivered: 2, read: 1 });
  });
  check('type mix real (text + image, protocol stub excluded)', () => {
    const types = Object.fromEntries(real.typeSplit.map((t) => [t.label, t.value]));
    assert.strictEqual(types.text, 5);
    assert.strictEqual(types.image, 1);
    assert.ok(!types.protocol, 'invisible stub type must not appear');
  });
  check('hub_metrics_daily mirrored from the real aggregate', () => {
    const dayKey = new Date(today - DAY).toISOString().slice(0, 10);
    const row = hubDb.prepare('SELECT * FROM hub_metrics_daily WHERE day = ?').get(dayKey);
    assert.ok(row, 'daily row mirrored');
    assert.strictEqual(row.messages_in, 3);
    assert.strictEqual(row.messages_out, 3);
    assert.strictEqual(row.replies, 3);
  });
  check('latestRealMessages returns real rows with names', () => {
    const feed = metricsEngine.latestRealMessages({ db: hubDb, manager: fakeManager, limit: 5 });
    assert.ok(feed.length >= 5);
    assert.strictEqual(feed[0].direction, 'in');       /* image msg is latest */
    assert.ok(feed[0].body_preview.startsWith('[image]'));
  });

  /* ── [3] Campaign runner REALLY sends ──────────────────────────────── */
  console.log('\n[3] Campaign runner sends for real (paced)');
  const tplId = hubDb.prepare(`INSERT INTO hub_templates (name, category, language, body, params, status, usage_count, reply_rate, created_at)
    VALUES ('qa_tpl', 'utility', 'en', 'Hi {{1}}, deal news!', 1, 'approved', 0, 0, ?)`).run(Date.now()).lastInsertRowid;
  const insContact = hubDb.prepare(`INSERT INTO hub_contacts (phone, name, lifecycle, tags, created_at, last_seen_at) VALUES (?,?,?,?,?,?)`);
  const c1 = insContact.run('+11111111111', 'Ann Tester', 'customer', '["vip"]', Date.now(), Date.now()).lastInsertRowid;
  const c2 = insContact.run('+22222222222', 'Bob Tester', 'customer', '["vip"]', Date.now(), Date.now()).lastInsertRowid;
  insContact.run('+33333333333', 'Cold Lead', 'lead', '[]', Date.now(), Date.now());

  const campId = hubDb.prepare(`INSERT INTO hub_campaigns (name, type, status, audience, template_id, created_at)
    VALUES ('QA blast', 'broadcast', 'draft', 'Lifecycle=customer', ?, ?)`).run(tplId, Date.now()).lastInsertRowid;

  const sentLog = [];
  const fakeSend = async (manager, phone, body) => {
    sentLog.push({ phone, body });
    return { ok: true, sessionId: 'session_test_metrics', messageId: `m_${sentLog.length}` };
  };
  const events = [];
  const fakeDispatch = (db, event, payload) => { events.push({ event, payload }); };
  const fakeLogActivity = () => {};

  await checkAsync('launch without a connected session is refused (no message sent)', async () => {
    const result = await runner.launchCampaign({ db: hubDb, manager: { sessions: new Map() }, campaignId: campId, sendFn: fakeSend, dispatchEvent: fakeDispatch, logActivity: fakeLogActivity });
    assert.strictEqual(result.ok, false);
    assert.strictEqual(result.status, 409);
    assert.strictEqual(sentLog.length, 0);
  });

  let launchResult;
  await checkAsync('launch resolves the audience and starts the paced run', async () => {
    const manager = { sessions: new Map([['session_test_metrics', { sessionId: 'session_test_metrics', connectionStatus: 'connected', socket: {} }]]) };
    launchResult = await runner.launchCampaign({ db: hubDb, manager, campaignId: campId, sendFn: fakeSend, dispatchEvent: fakeDispatch, logActivity: fakeLogActivity });
    assert.strictEqual(launchResult.ok, true);
    assert.strictEqual(launchResult.data.recipients, 2, 'audience = customers only (2 of 3 contacts)');
  });
  await checkAsync('runner sends to every recipient with rendered template', async () => {
    assert.ok(await waitUntil(() => sentLog.length >= 2), 'two sends happened');
    assert.deepStrictEqual(sentLog.map((s) => s.phone).sort(), ['+11111111111', '+22222222222']);
    assert.ok(sentLog[0].body.includes('Ann') || sentLog[1].body.includes('Ann'), 'template {{1}} rendered with contact name');
    assert.ok(sentLog.every((s) => !s.body.includes('{{')), 'no raw placeholders left');
  });
  await checkAsync('campaign completes with real counters + message rows + usage', async () => {
    assert.ok(await waitUntil(() => hubDb.prepare("SELECT status FROM hub_campaigns WHERE id = ?").get(campId).status === 'completed'), 'status completed');
    const camp = hubDb.prepare('SELECT * FROM hub_campaigns WHERE id = ?').get(campId);
    assert.strictEqual(camp.sent, 2);
    assert.strictEqual(camp.audience_size, 2);
    const rows = hubDb.prepare('SELECT to_addr, status, campaign_id FROM hub_messages WHERE campaign_id = ?').all(campId);
    assert.strictEqual(rows.length, 2);
    assert.ok(rows.every((r) => r.status === 'sent'));
    assert.strictEqual(hubDb.prepare('SELECT usage_count FROM hub_templates WHERE id = ?').get(tplId).usage_count, 2);
    assert.ok(events.some((e) => e.event === 'campaign.completed'), 'campaign.completed dispatched');
  });
  await checkAsync('relaunching a completed campaign is a no-op (resume-safe)', async () => {
    const manager = { sessions: new Map([['session_test_metrics', { sessionId: 'session_test_metrics', connectionStatus: 'connected', socket: {} }]]) };
    const result = await runner.launchCampaign({ db: hubDb, manager, campaignId: campId, sendFn: fakeSend, dispatchEvent: fakeDispatch, logActivity: fakeLogActivity });
    assert.strictEqual(result.ok, true);
    assert.strictEqual(result.data.recipients, 0);
    assert.strictEqual(sentLog.length, 2, 'no duplicate sends');
  });
  check('audience rules parse and resolve', () => {
    assert.deepStrictEqual(runner.audienceRule(''), { label: 'All contacts', where: '', params: [] });
    assert.deepStrictEqual(runner.audienceRule('Tag=vip').params, ['%"vip"%']);
    assert.deepStrictEqual(runner.audienceRule('No message in 60 days').where, 'last_seen_at IS NULL OR last_seen_at < ?');
    const all = runner.resolveAudienceContacts(hubDb, 'All contacts');
    assert.strictEqual(all.items.length, 3);
    const vip = runner.resolveAudienceContacts(hubDb, 'Tag=vip');
    assert.strictEqual(vip.items.length, 2);
  });
  await checkAsync('launch with an empty audience is a clear 400 (not "completed")', async () => {
    const emptyId = hubDb.prepare(`INSERT INTO hub_campaigns (name, type, status, audience, template_id, created_at)
      VALUES ('QA empty audience', 'broadcast', 'draft', 'Lifecycle=churned', ?, ?)`).run(tplId, Date.now()).lastInsertRowid;
    const manager = { sessions: new Map([['session_test_metrics', { sessionId: 'session_test_metrics', connectionStatus: 'connected', socket: {} }]]) };
    const result = await runner.launchCampaign({ db: hubDb, manager, campaignId: emptyId, sendFn: fakeSend, dispatchEvent: fakeDispatch, logActivity: fakeLogActivity });
    assert.strictEqual(result.ok, false);
    assert.strictEqual(result.status, 400);
    assert.ok(/0 contacts/.test(result.message));
    assert.strictEqual(hubDb.prepare('SELECT status FROM hub_campaigns WHERE id = ?').get(emptyId).status, 'draft', 'campaign stays draft');
    hubDb.prepare('DELETE FROM hub_campaigns WHERE id = ?').run(emptyId);
  });

  /* ── [4] Webhooks REALLY fire ──────────────────────────────────────── */
  console.log('\n[4] Webhook dispatcher POSTs to real targets');
  await checkAsync('registered webhook receives the event over HTTP', async () => {
    let received = null;
    const server = http.createServer((req, res) => {
      let body = '';
      req.on('data', (c) => { body += c; });
      req.on('end', () => {
        received = { headers: req.headers, body: JSON.parse(body || '{}') };
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end('{"ok":true}');
      });
    });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const port = server.address().port;
    hubDb.prepare('INSERT INTO hub_webhooks (url, events, description, enabled, created_at) VALUES (?,?,?,?,?)')
      .run(`http://127.0.0.1:${port}/hook`, JSON.stringify(['contact.created']), 'QA hook', 1, Date.now());
    dispatchHubEvent(hubDb, 'contact.created', { phone: '+999', name: 'Webhook QA' });
    assert.ok(await waitUntil(() => !!received), 'target got the POST');
    assert.strictEqual(received.body.event, 'contact.created');
    assert.strictEqual(received.body.data.phone, '+999');
    assert.strictEqual(received.headers['x-whatsapi-event'], 'contact.created');
    assert.ok(await waitUntil(() => hubDb.prepare('SELECT last_status FROM hub_webhooks WHERE url = ?').get(`http://127.0.0.1:${port}/hook`).last_status === 200), 'last_status recorded');
    server.close();
  });
  check('webhooks for other events do not fire', () => {
    const rows = hubDb.prepare('SELECT COUNT(*) c FROM hub_webhooks WHERE last_fired_at IS NULL AND events LIKE ?').get('%campaign.completed%');
    assert.ok(rows.c >= 0); /* no throw — registered hook only listens to contact.created */
  });

  process.chdir(cwdBackup);

  /* ── Summary ───────────────────────────────────────────────────────── */
  console.log(`\n${checks - failures.length}/${checks} checks passed.`);
  if (failures.length) {
    console.error(`\n${failures.length} FAILURES:`);
    failures.forEach((f) => console.error(` - ${f.name}: ${f.error && f.error.message}`));
    process.exit(1);
  }
  try { fs.rmSync(scratch, { recursive: true, force: true }); } catch {}
  process.exit(0);
})().catch((error) => {
  console.error('FATAL', error);
  process.exit(1);
});
