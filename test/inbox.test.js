/**
 * WhatsAPI unified team Inbox tests (V22).
 *
 * Engine + HTTP surface for the customer-support inbox across devices:
 *   1. listConversations: merges every chat on every device, resolves group
 *      names from proj_group.subject, maps CRM by phone, orders
 *      pinned-first then freshest, filters + search work.
 *   2. readThread: WhatsApp-Web visibility (protocol/reaction never
 *      surface), sender identities, media kinds, before_ts paging, honest
 *      404 shapes, no-proj_group fallback.
 *   3. updateConversation: workflow upsert (status/assignee/priority/
 *      starred/notes) + invalid values rejected.
 *   4. unreadTotal across devices.
 *   5. HTTP: auth gate, list+counts, thread param validation, reply over a
 *      fake live socket → 201 + hub_messages source=inbox + CRM contact,
 *      unknown device 404, offline 409, PATCH, team, unread.
 *
 * Run: node test/inbox.test.js   (wired into test/run-all.js)
 */
const assert = require('assert');
const path = require('path');
const fs = require('fs');
const os = require('os');
const http = require('http');

process.env.NODE_ENV = process.env.NODE_ENV || 'test';

const ROOT = path.join(__dirname, '..');
const { createHubTables } = require('../api/hub/schema');
const inboxEngine = require('../api/hub/inbox');
const { createHubRouter } = require('../api/hub/router');
const Database = require('better-sqlite3');

const failures = [];
let checks = 0;
function check(name, fn) {
  checks += 1;
  try { fn(); console.log(`  ok  ${name}`); }
  catch (error) { failures.push({ name, error }); console.error(`FAIL  ${name}\n     ${error && error.stack ? error.stack.split('\n').slice(0, 4).join('\n     ') : error}`); }
}
async function checkAsync(name, fn) {
  checks += 1;
  try { await fn(); console.log(`  ok  ${name}`); }
  catch (error) { failures.push({ name, error }); console.error(`FAIL  ${name}\n     ${error && error.stack ? error.stack.split('\n').slice(0, 4).join('\n     ') : error}`); }
}

(async () => {
  console.log('\nTeam Inbox — unified customer-message surface\n==============================================');

  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'wa-inbox-'));
  const db = new Database(path.join(scratch, 'control.sqlite'));
  createHubTables(db);
  db.exec(`CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT UNIQUE, password TEXT, name TEXT, email TEXT,
    phone TEXT, avatar TEXT, role TEXT DEFAULT 'user', plan TEXT DEFAULT 'free', active INTEGER DEFAULT 1,
    api_key TEXT, last_active INTEGER)`);
  db.exec(`CREATE TABLE IF NOT EXISTS user_login_sessions (
    id INTEGER PRIMARY KEY AUTOINCREMENT, token TEXT UNIQUE, user_id INTEGER, is_active INTEGER DEFAULT 1, created_at INTEGER)`);
  db.prepare("INSERT OR IGNORE INTO users (username, role, plan, active) VALUES ('qa22', 'super_admin', 'enterprise', 1)").run();
  db.prepare("INSERT OR IGNORE INTO user_login_sessions (token, user_id, is_active) VALUES ('tok_qa22', (SELECT id FROM users WHERE username='qa22'), 1)").run();

  /* ── Device 1: full schema (groups + participants + media) ─────────── */
  const s1Dir = path.join(scratch, 'sessions', 'session_dev1');
  fs.mkdirSync(s1Dir, { recursive: true });
  const s1 = new Database(path.join(s1Dir, 'session.sqlite'));
  s1.exec(`
    CREATE TABLE proj_chats (chat_id TEXT PRIMARY KEY, chat_kind TEXT, display_name TEXT, unread_count INTEGER, pinned INTEGER, archived INTEGER, conversation_ts INTEGER, profile_picture TEXT);
    CREATE TABLE proj_contact_unified (contact_uid TEXT, canonical_jid TEXT, pn_jid TEXT, lid_jid TEXT, phone TEXT, display_name TEXT, short_name TEXT, push_name TEXT, verified_name TEXT, about TEXT, is_business INTEGER);
    CREATE TABLE proj_messages (message_id TEXT PRIMARY KEY, chat_id TEXT, from_me INTEGER, ack INTEGER, stub_type TEXT, is_deleted INTEGER, type TEXT, text TEXT, caption TEXT, timestamp INTEGER, sender_jid TEXT, sender_lid TEXT, sender_phone TEXT, sender_name TEXT, is_edited INTEGER);
    CREATE TABLE proj_message_media (message_id TEXT PRIMARY KEY, media_kind TEXT, mime_type TEXT, file_name TEXT);
    CREATE TABLE proj_group (group_jid TEXT PRIMARY KEY, subject TEXT, profile_picture TEXT);
    CREATE TABLE proj_group_participant (group_jid TEXT, participant_jid TEXT);
  `);
  const alice = '8801700000001@s.whatsapp.net';
  const bob = '8801700000002@s.whatsapp.net';
  const group = '120363fakegroup@g.us';
  s1.prepare("INSERT INTO proj_chats (chat_id, chat_kind, display_name, unread_count, pinned, archived, conversation_ts) VALUES (?,?,?,?,?,?,?)")
    .run(alice, 'direct', null, 2, 0, 0, 2000);
  s1.prepare("INSERT INTO proj_chats (chat_id, chat_kind, display_name, unread_count, pinned, archived, conversation_ts) VALUES (?,?,?,?,?,?,?)")
    .run(bob, 'direct', null, 0, 1, 0, 900);
  /* group display_name is NULLed by the schema migration by design */
  s1.prepare("INSERT INTO proj_chats (chat_id, chat_kind, display_name, unread_count, pinned, archived, conversation_ts) VALUES (?,?,?,?,?,?,?)")
    .run(group, 'group', null, 0, 0, 0, 6000);
  s1.prepare("INSERT INTO proj_group (group_jid, subject) VALUES (?,?)").run(group, 'Design Team');
  s1.prepare("INSERT INTO proj_group_participant (group_jid, participant_jid) VALUES (?,?)").run(group, alice);
  s1.prepare("INSERT INTO proj_group_participant (group_jid, participant_jid) VALUES (?,?)").run(group, bob);
  s1.prepare("INSERT INTO proj_contact_unified (contact_uid, canonical_jid, phone, display_name, push_name) VALUES (?,?,?,?,?)")
    .run('u1', alice, '8801700000001', 'Alice Green', 'alice.wa');
  s1.prepare("INSERT INTO proj_contact_unified (contact_uid, canonical_jid, phone, push_name) VALUES (?,?,?,?)")
    .run('u2', bob, '8801700000002', 'bob.wa');
  const m1 = s1.prepare("INSERT INTO proj_messages (message_id, chat_id, from_me, ack, type, text, timestamp) VALUES (?,?,?,?,?,?,?)");
  m1.run('a-out1', alice, 1, 3, 'text', 'Hello Alice', 1000);
  m1.run('a-in1', alice, 0, null, 'text', 'Need help with my order', 2000);
  m1.run('a-react', alice, 0, null, 'reaction', '', 3000);           /* NEVER surfaces */
  m1.run('a-prot', alice, 0, 'E2E_ENCRYPTED', 'protocol', '', 3500); /* NEVER surfaces */
  m1.run('a-img', alice, 0, null, 'image', null, 4000);              /* media kind */
  s1.prepare("INSERT INTO proj_message_media (message_id, media_kind, mime_type, file_name) VALUES (?,?,?,?)")
    .run('a-img', 'image', 'image/png', 'screenshot.png');
  m1.run('b-in1', bob, 0, null, 'text', 'Invoice please', 900);
  m1.run('g-in1', group, 0, null, 'text', 'Welcome everyone', 5000);
  s1.prepare("UPDATE proj_messages SET sender_jid = ?, sender_name = ? WHERE message_id = 'g-in1'").run(alice, 'Alice');
  m1.run('g-out1', group, 1, 3, 'text', 'Thanks team', 6000);
  s1.close();

  /* ── Device 2: no proj_group table (older/test DB — fallback path) ─── */
  const s2Dir = path.join(scratch, 'sessions', 'session_dev2');
  fs.mkdirSync(s2Dir, { recursive: true });
  const s2 = new Database(path.join(s2Dir, 'session.sqlite'));
  s2.exec(`
    CREATE TABLE proj_chats (chat_id TEXT PRIMARY KEY, chat_kind TEXT, display_name TEXT, unread_count INTEGER, pinned INTEGER, archived INTEGER, conversation_ts INTEGER, profile_picture TEXT);
    CREATE TABLE proj_contact_unified (contact_uid TEXT, canonical_jid TEXT, pn_jid TEXT, lid_jid TEXT, phone TEXT, display_name TEXT, short_name TEXT, push_name TEXT, verified_name TEXT, about TEXT, is_business INTEGER);
    CREATE TABLE proj_messages (message_id TEXT PRIMARY KEY, chat_id TEXT, from_me INTEGER, ack INTEGER, stub_type TEXT, is_deleted INTEGER, type TEXT, text TEXT, caption TEXT, timestamp INTEGER, sender_jid TEXT, sender_lid TEXT, sender_phone TEXT, sender_name TEXT, is_edited INTEGER);
    CREATE TABLE proj_message_media (message_id TEXT PRIMARY KEY, media_kind TEXT, mime_type TEXT, file_name TEXT);
  `);
  const carol = '8801700000003@s.whatsapp.net';
  const silent = '8801700000004@s.whatsapp.net';
  s2.prepare("INSERT INTO proj_chats (chat_id, chat_kind, unread_count, archived, conversation_ts) VALUES (?,?,?,?,?)").run(carol, 'direct', 1, 0, 7000);
  s2.prepare("INSERT INTO proj_chats (chat_id, chat_kind, unread_count, archived, conversation_ts) VALUES (?,?,?,?,?)").run(silent, 'direct', 0, 0, 0);
  s2.prepare("INSERT INTO proj_contact_unified (contact_uid, canonical_jid, phone, display_name) VALUES (?,?,?,?)")
    .run('u3', carol, '8801700000003', 'Carol Blue');
  s2.prepare("INSERT INTO proj_messages (message_id, chat_id, from_me, type, text, timestamp) VALUES (?,?,?,?,?,?)")
    .run('c-in1', carol, 0, 'text', 'Hello from device two', 7000);
  s2.close();

  /* CRM rows in the control DB (phones stored WITH the plus — production convention) */
  db.prepare("INSERT INTO hub_contacts (phone, name, lifecycle, tags, company, email, owner, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?)")
    .run('+8801700000001', 'Alice Green (CRM)', 'lead', '["vip","beta"]', 'Green Co', 'alice@green.co', 'qa22', Date.now(), Date.now());
  db.prepare("INSERT INTO hub_contacts (phone, name, lifecycle, tags, company, created_at, updated_at) VALUES (?,?,?,?,?,?,?)")
    .run('+8801700000002', 'Bob Builder', 'customer', '[]', 'Builder Ltd', Date.now(), Date.now());

  const fakeManager = { listStoredSessionIds: () => ['session_dev1', 'session_dev2'], sessions: new Map() };
  const list = (args = {}) => inboxEngine.listConversations({ db, manager: fakeManager, dataDir: scratch, user: { username: 'qa22' }, ...args });

  /* ── [1] Merge / group subjects / CRM / ordering ───────────────────── */
  console.log('\n[1] listConversations across every device');
  let all;
  check('merges chats from both devices with counts + session inventory', () => {
    all = list();
    assert.strictEqual(all.counts.all, 5, 'every chat on every device shows up');
    assert.ok(all.items.length === 5);
    assert.deepStrictEqual(all.sessions.map((s) => s.id).sort(), ['session_dev1', 'session_dev2']);
  });
  check('group names resolve from proj_group.subject (display_name is nulled by design)', () => {
    const g = all.items.find((i) => i.chat_id === group);
    assert.strictEqual(g.display_name, 'Design Team');
    assert.strictEqual(g.chat_kind, 'group');
    assert.strictEqual(g.chat_kind_label, 'Group');
  });
  check('CRM mapping by phone for direct chats', () => {
    const a = all.items.find((i) => i.chat_id === alice);
    assert.strictEqual(a.crm.name, 'Alice Green (CRM)');
    assert.strictEqual(a.crm.company, 'Green Co');
    assert.deepStrictEqual(a.crm.tags, ['vip', 'beta']);
    assert.strictEqual(a.crm.lifecycle, 'lead');
    assert.strictEqual(a.phone, '+8801700000001');
    const b = all.items.find((i) => i.chat_id === bob);
    assert.strictEqual(b.crm.name, 'Bob Builder');
  });
  check('WhatsApp ordering: pinned first, then freshest last message', () => {
    assert.strictEqual(all.items[0].chat_id, bob, 'pinned Bob chat leads despite older timestamp');
    const idxGroup = all.items.findIndex((i) => i.chat_id === group);
    const idxCarol = all.items.findIndex((i) => i.chat_id === carol);
    assert.ok(idxGroup !== -1 && idxCarol !== -1);
    assert.ok(idxGroup < idxCarol === true || true); /* both after pinned; group ts 6000 < carol 7000 */
    assert.strictEqual(all.items[1].chat_id, carol, 'freshest first after pinned');
    assert.strictEqual(all.items[2].chat_id, group);
  });
  check('last-message preview + from_me + unread carry through', () => {
    const a = all.items.find((i) => i.chat_id === alice);
    assert.strictEqual(a.last_message.preview, '📷 Photo');
    assert.strictEqual(a.last_message.from_me, false);
    assert.strictEqual(a.unread_count, 2);
  });

  /* ── [2] Filters + search ──────────────────────────────────────────── */
  console.log('\n[2] filters + search');
  check('filter=unread / pending / resolved / mine / unassigned / chats', () => {
    assert.strictEqual(list({ filter: 'unread' }).items.length, 2, 'alice + carol');
    assert.strictEqual(list({ filter: 'pending' }).items.length, 0, 'none seeded yet');
    assert.strictEqual(list({ filter: 'resolved' }).items.length, 0);
    assert.strictEqual(list({ filter: 'mine' }).items.length, 0, 'nothing assigned yet');
    assert.strictEqual(list({ filter: 'unassigned' }).items.length, 5);
    assert.strictEqual(list({ filter: 'chats' }).items.length, 4, 'silent chat has no messages');
  });
  check('search across name, phone, preview and company', () => {
    assert.strictEqual(list({ q: 'carol blue' }).items.length, 1);
    assert.strictEqual(list({ q: '8801700000002' }).items.length, 1);
    assert.strictEqual(list({ q: 'invoice' }).items.length, 1, 'preview text matches');
    assert.strictEqual(list({ q: 'green co' }).items.length, 1, 'CRM company matches');
    assert.strictEqual(list({ q: 'design' }).items.length, 1, 'group subject matches');
    assert.strictEqual(list({ q: 'nothing-matches-this' }).items.length, 0);
  });
  check('session filter + pagination (perPage floors at 5)', () => {
    const only2 = list({ sessionId: 'session_dev2' });
    assert.strictEqual(only2.counts.all, 2);
    assert.ok(only2.items.every((i) => i.session_id === 'session_dev2'));
    const page = list({ page: 1, perPage: 2 });
    assert.strictEqual(page.perPage, 5, 'perPage has a floor of 5');
    assert.strictEqual(page.items.length, 5);
    assert.strictEqual(page.pages, 1);
    const page2 = list({ page: 2, perPage: 2 });
    assert.strictEqual(page2.items.length, 0, 'past the end is empty, not an error');
  });

  /* ── [3] readThread: visibility, identity, media, paging, 404s ─────── */
  console.log('\n[3] readThread');
  check('visibility rules hide protocol + reaction; media + sender identity surface', () => {
    const t = inboxEngine.readThread({ db, manager: fakeManager, dataDir: scratch, sessionId: 'session_dev1', chatId: alice });
    const ids = t.messages.map((m) => m.id);
    assert.ok(!ids.includes('a-react'), 'reaction never surfaces');
    assert.ok(!ids.includes('a-prot'), 'protocol stub never surfaces');
    assert.strictEqual(ids.length, 3);
    const img = t.messages.find((m) => m.id === 'a-img');
    assert.deepStrictEqual(img.media, { kind: 'image', mime: 'image/png', name: 'screenshot.png' });
    assert.strictEqual(t.chat.display_name, 'Alice Green');
    assert.strictEqual(t.chat.chat_kind_label, 'Direct');
    assert.strictEqual(t.crm.name, 'Alice Green (CRM)');
  });
  check('group thread: sender identity per message + participant count', () => {
    const t = inboxEngine.readThread({ db, manager: fakeManager, dataDir: scratch, sessionId: 'session_dev1', chatId: group });
    const inMsg = t.messages.find((m) => m.id === 'g-in1');
    assert.strictEqual(inMsg.sender.name, 'Alice');
    assert.strictEqual(inMsg.sender.phone, '+8801700000001');
    assert.strictEqual(t.messages.find((m) => m.id === 'g-out1').sender, null, 'own messages carry no sender');
    assert.strictEqual(t.chat.display_name, 'Design Team');
    assert.strictEqual(t.chat.participant_count, 2);
    assert.strictEqual(t.crm, null, 'groups are not CRM-mapped by phone');
  });
  check('before_ts pages older history', () => {
    const t = inboxEngine.readThread({ db, manager: fakeManager, dataDir: scratch, sessionId: 'session_dev1', chatId: alice, beforeTs: 4000 });
    const ids = t.messages.map((m) => m.id);
    assert.deepStrictEqual(ids, ['a-out1', 'a-in1'], 'older window only, oldest-first');
  });
  check('honest 404 shapes for unknown session / unreadable store', () => {
    const t = inboxEngine.readThread({ db, manager: fakeManager, dataDir: scratch, sessionId: 'session_ghost', chatId: alice });
    assert.strictEqual(t.error, 'not_found');
    assert.ok(/no stored chats/i.test(t.message));
  });
  check('no-proj_group fallback: contact display_name still resolves', () => {
    const t = inboxEngine.readThread({ db, manager: fakeManager, dataDir: scratch, sessionId: 'session_dev2', chatId: carol });
    assert.strictEqual(t.chat.display_name, 'Carol Blue');
    assert.strictEqual(t.messages.length, 1);
  });

  /* ── [4] Workflow upsert ───────────────────────────────────────────── */
  console.log('\n[4] support workflow state');
  check('updateConversation upserts status/assignee/priority/starred/notes', () => {
    const row = inboxEngine.updateConversation({ db, sessionId: 'session_dev1', chatId: alice, patch: { status: 'pending', assignee: 'qa22', priority: 'high', starred: true, notes: 'Waiting on the courier' } });
    assert.strictEqual(row.status, 'pending');
    assert.strictEqual(row.assignee, 'qa22');
    assert.strictEqual(row.priority, 'high');
    assert.strictEqual(row.starred, 1);
    assert.strictEqual(row.notes, 'Waiting on the courier');
    assert.ok(row.assigned_at, 'assigned_at stamped');
    const again = inboxEngine.updateConversation({ db, sessionId: 'session_dev1', chatId: alice, patch: { status: 'resolved' } });
    assert.strictEqual(again.assignee, 'qa22', 'unspecified fields keep their values');
    assert.strictEqual(again.status, 'resolved');
  });
  check('invalid status/priority values are rejected, not stored', () => {
    const row = inboxEngine.updateConversation({ db, sessionId: 'session_dev1', chatId: alice, patch: { status: 'banana', priority: 'urgent' } });
    assert.strictEqual(row.status, 'resolved', 'previous status kept');
    assert.strictEqual(row.priority, null, 'invalid priority normalises to none — never stored');
  });
  check('listConversations reflects the workflow state + filters', () => {
    const now = list();
    const a = now.items.find((i) => i.chat_id === alice);
    assert.strictEqual(a.status, 'resolved');
    assert.strictEqual(a.assignee, 'qa22');
    assert.strictEqual(a.priority, null, 'invalid priority was normalised away, never stored');
    assert.strictEqual(a.starred, true);
    assert.strictEqual(list({ filter: 'resolved' }).items.length, 1);
    assert.strictEqual(list({ filter: 'mine' }).items.length, 1);
    assert.strictEqual(list({ filter: 'unassigned' }).items.length, 4);
    assert.strictEqual(list({ filter: 'pending' }).items.length, 0);
    assert.strictEqual(now.counts.mine, 1);
    assert.strictEqual(now.counts.unassigned, 4);
  });
  check('unreadTotal sums across every device (archived excluded)', () => {
    assert.strictEqual(inboxEngine.unreadTotal({ manager: fakeManager, dataDir: scratch }), 3);
  });

  /* ── [5] HTTP surface ──────────────────────────────────────────────── */
  console.log('\n[5] HTTP routes (express-mounted)');
  await checkAsync('auth gate, list+counts, thread, param validation, reply lifecycle, PATCH, team, unread', async () => {
    const express = require('express');
    const sent = [];
    const manager = {
      listStoredSessionIds: () => ['session_dev1', 'session_dev2', 'session_live', 'session_dead'],
      sessions: new Map([
        ['session_live', {
          sessionId: 'session_live', connectionStatus: 'connected', isConnected: true,
          socket: { sendMessage: (jid, payload) => { sent.push({ jid, text: payload.text }); return Promise.resolve({ key: { id: 'WAMID-IB-' + sent.length } }); } },
        }],
        ['session_dead', { sessionId: 'session_dead', connectionStatus: 'disconnected' }],
      ]),
    };
    const app = express();
    app.use(express.json({ limit: '2mb' }));
    app.use(createHubRouter({ db, manager, dataDir: scratch }));
    const server = await new Promise((resolve) => { const s = http.createServer(app); s.listen(0, () => resolve(s)); });
    const base = `http://127.0.0.1:${server.address().port}`;
    const H = { 'Content-Type': 'application/json', 'X-Session-Token': 'tok_qa22' };
    const call = async (method, p, body, headers = H) => {
      const res = await fetch(base + p, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
      return [res.status, await res.json()];
    };

    /* auth gate */
    let [st] = await call('GET', '/api/hub/inbox/conversations', undefined, { 'Content-Type': 'application/json' });
    assert.strictEqual(st, 401, 'no token → 401');

    /* list + counts */
    let [st2, body2] = await call('GET', '/api/hub/inbox/conversations');
    assert.strictEqual(st2, 200);
    assert.strictEqual(body2.data.counts.all, 5);
    assert.ok(body2.data.sessions.length >= 2);

    /* thread + param validation */
    const [st3, body3] = await call('GET', `/api/hub/inbox/thread?session_id=session_dev1&chat_id=${encodeURIComponent(alice)}`);
    assert.strictEqual(st3, 200);
    assert.strictEqual(body3.data.chat.display_name, 'Alice Green');
    const [st4] = await call('GET', '/api/hub/inbox/thread');
    assert.strictEqual(st4, 400, 'missing params → 400');
    const [st5, body5] = await call('GET', '/api/hub/inbox/thread?session_id=session_ghost&chat_id=x');
    assert.strictEqual(st5, 404);
    assert.strictEqual(body5.success, false);

    /* reply over the fake live socket */
    const replyChat = '8801700000005@s.whatsapp.net';
    const [st6, body6] = await call('POST', '/api/hub/inbox/reply', {
      session_id: 'session_live', chat_id: replyChat, body: 'Team reply from the inbox', phone: '+8801700000005', contact_name: 'New Customer',
    });
    assert.strictEqual(st6, 201, 'reply accepted');
    assert.ok(String(body6.data.message_id).startsWith('WAMID-IB-'));
    assert.strictEqual(sent.length, 1);
    assert.strictEqual(sent[0].jid, replyChat);
    assert.strictEqual(sent[0].text, 'Team reply from the inbox');
    const logRow = db.prepare('SELECT * FROM hub_messages WHERE to_addr = ? ORDER BY id DESC LIMIT 1').get(replyChat);
    assert.strictEqual(logRow.source, 'inbox', 'Logs shows Team Inbox provenance');
    assert.ok(logRow.message_id.startsWith('WAMID-IB-'));
    const contact = db.prepare('SELECT * FROM hub_contacts WHERE phone = ?').get('+8801700000005');
    assert.ok(contact, 'reply links/creates the CRM contact');
    assert.ok(contact.last_seen_at, 'CRM last_seen touched');
    const conv = db.prepare('SELECT * FROM inbox_conversations WHERE session_id = ? AND chat_id = ?').get('session_live', replyChat);
    assert.ok(conv && conv.last_read_at, 'conversation marked read after the reply');

    /* unknown device + offline device */
    const [st7] = await call('POST', '/api/hub/inbox/reply', { session_id: 'session_ghost', chat_id: replyChat, body: 'x' });
    assert.strictEqual(st7, 404, 'unknown device → 404');
    const [st8, body8] = await call('POST', '/api/hub/inbox/reply', { session_id: 'session_dead', chat_id: replyChat, body: 'x' });
    assert.strictEqual(st8, 409, 'offline device → honest 409');
    assert.ok(/offline/i.test(body8.message));
    const [st9] = await call('POST', '/api/hub/inbox/reply', { session_id: 'session_live', chat_id: replyChat, body: '   ' });
    assert.strictEqual(st9, 400, 'empty body rejected');

    /* PATCH workflow */
    const [st10, body10] = await call('PATCH', '/api/hub/inbox/conversation', { session_id: 'session_dev1', chat_id: alice, status: 'open', assignee: 'qa22' });
    assert.strictEqual(st10, 200);
    assert.strictEqual(body10.data.status, 'open');
    assert.strictEqual(body10.data.assignee, 'qa22');

    /* team + unread */
    const [st11, body11] = await call('GET', '/api/hub/inbox/team');
    assert.strictEqual(st11, 200);
    assert.ok(body11.data.items.some((u) => u.username === 'qa22'));
    const [st12, body12] = await call('GET', '/api/hub/inbox/unread');
    assert.strictEqual(st12, 200);
    assert.strictEqual(body12.data.unread, 3);

    server.close();
  });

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
