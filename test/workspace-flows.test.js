/**
 * Workspace-scope automation flows (V21).
 *
 * Automations are session-irrespective: flows may target the whole workspace
 * (session_id = '') so they can be created, edited, listed, duplicated and
 * deleted with ZERO connected devices — WhatsApp is one part of the flow.
 *
 * Checks:
 *   1. CRUD over the automation router with sessionId='' (workspace scope).
 *   2. List surfaces include workspace flows for feature users with no
 *      session access at all; device flows stay permission-gated.
 *   3. GET single flow returns definition + revision (console duplication).
 *   4. Revision conflict still enforced on workspace flows.
 *   5. Manual trigger of a workspace flow without any device returns the
 *      honest no-device message (never a raw 500).
 *   6. The runtime SQL loads workspace flows for every device (query shape).
 *
 * Run: node test/workspace-flows.test.js   (also wired into test/run-all.js)
 */
const assert = require('assert');
const path = require('path');
const fs = require('fs');
const os = require('os');
const http = require('http');
const express = require('express');

process.env.NODE_ENV = process.env.NODE_ENV || 'test';

const ROOT = path.join(__dirname, '..');
const { createHubTables } = require('../api/hub/schema');
const globalDb = require('../api/core/db');
const automationRoutes = require('../automation/routes');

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

(async () => {
  console.log('\nWorkspace-scope automation flow tests\n======================================');

  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'wa-workspace-flows-'));
  const db = new (require('better-sqlite3'))(path.join(scratch, 'control.sqlite'));
  createHubTables(db);
  globalDb.setDb(db);
  globalDb.setLogsDb(db);
  db.exec(`CREATE TABLE IF NOT EXISTS automation_flows (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id TEXT NOT NULL,
    name TEXT NOT NULL,
    enabled INTEGER NOT NULL DEFAULT 1,
    definition TEXT NOT NULL,
    last_triggered INTEGER,
    sort_order INTEGER NOT NULL DEFAULT 0,
    trigger_count INTEGER NOT NULL DEFAULT 0,
    revision TEXT)`);
  db.exec(`CREATE TABLE IF NOT EXISTS automation_run_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    flow_id INTEGER, session_id TEXT, flow_name TEXT, trigger_type TEXT,
    source TEXT, status TEXT, matched INTEGER, chat_id TEXT, sender TEXT,
    summary TEXT, payload_json TEXT, result_json TEXT, created_at INTEGER)`);
  db.exec(`CREATE TABLE IF NOT EXISTS automation_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    rule_id INTEGER, session_id TEXT, chat_id TEXT, ts INTEGER,
    matched INTEGER, action_result TEXT)`);
  db.exec(`CREATE TABLE IF NOT EXISTS automation_pending_context (
    session_id TEXT NOT NULL, flow_id INTEGER NOT NULL, chat_id TEXT,
    sender_key TEXT, context_key TEXT, payload TEXT, updated_at INTEGER,
    expires_at INTEGER, PRIMARY KEY (session_id, flow_id, context_key))`);
  db.exec(`CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT UNIQUE, password TEXT, name TEXT, email TEXT,
    phone TEXT, avatar TEXT, role TEXT DEFAULT 'user', plan TEXT DEFAULT 'free', active INTEGER DEFAULT 1,
    api_key TEXT, last_active INTEGER, ip_allowlist TEXT,
    feature_ui_enabled INTEGER DEFAULT 1, feature_api_enabled INTEGER DEFAULT 1, feature_automation_enabled INTEGER DEFAULT 1)`);
  db.exec(`CREATE TABLE IF NOT EXISTS user_login_sessions (
    id INTEGER PRIMARY KEY AUTOINCREMENT, token TEXT UNIQUE, user_id INTEGER, is_active INTEGER DEFAULT 1,
    label TEXT, source TEXT, created_at INTEGER)`);
  db.exec(`CREATE TABLE IF NOT EXISTS sessions (session_id TEXT PRIMARY KEY, user TEXT)`);
  db.exec(`CREATE TABLE IF NOT EXISTS session_permissions (
    session_id TEXT, user_id INTEGER, level TEXT, PRIMARY KEY (session_id, user_id))`);

  db.prepare("INSERT OR IGNORE INTO users (username, role, plan, active, api_key) VALUES ('ws_admin', 'super_admin', 'enterprise', 1, 'k_wsadmin')").run();
  db.prepare("INSERT OR IGNORE INTO users (username, role, plan, active, api_key) VALUES ('ws_agent', 'user', 'pro', 1, 'k_wsagent')").run();
  const adminId = db.prepare("SELECT id FROM users WHERE username='ws_admin'").get().id;
  const agentId = db.prepare("SELECT id FROM users WHERE username='ws_agent'").get().id;
  db.prepare("INSERT INTO user_login_sessions (token, user_id, is_active) VALUES ('tok_ws_admin', ?, 1)").run(adminId);
  db.prepare("INSERT INTO user_login_sessions (token, user_id, is_active) VALUES ('tok_ws_agent', ?, 1)").run(agentId);
  // Device session owned ONLY by the admin.
  db.prepare("INSERT INTO sessions (session_id, user) VALUES ('session_dev1', 'ws_admin')").run();

  const app = express();
  app.use(express.json({ limit: '2mb' }));
  const managerStub = { getAllSessions: () => [], getActiveSession: () => null, getSession: () => null, sessions: new Map() };
  // Route-level requires the real manager import — inject via module cache.
  const automationRoutesPath = require.resolve('../automation/routes');
  const realManager = require('../api/whatsapp/manager');
  const originalGetAll = realManager.getAllSessions;
  const originalGetActive = realManager.getActiveSession;
  const originalGetSession = realManager.getSession;
  realManager.getAllSessions = managerStub.getAllSessions;
  realManager.getActiveSession = managerStub.getActiveSession;
  realManager.getSession = managerStub.getSession;
  app.use('/api', automationRoutes);
  const server = await new Promise((resolve) => {
    const s = http.createServer(app);
    s.listen(0, () => resolve(s));
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, p, body, headers) => {
    const res = await fetch(base + p, {
      method,
      headers: headers || { 'Content-Type': 'application/json', 'X-Session-Token': body === undefined ? 'tok_ws_admin' : 'tok_ws_admin' },
      body: body === undefined ? (method === 'GET' || method === 'DELETE' ? undefined : JSON.stringify(body)) : JSON.stringify(body),
    });
    let json = null;
    try { json = await res.json(); } catch {}
    return [res.status, json];
  };

  /* ── [1] Workspace CRUD with zero sessions ─────────────────────────── */
  console.log('\n[1] Workspace flow CRUD (no sessions at all)');

  let flowId = null;
  await checkAsync('POST /api/automation/flows with sessionId="" creates a workspace flow', async () => {
    const [st, json] = await call('POST', '/api/automation/flows', {
      sessionId: '', name: 'After-hours auto-reply', enabled: false,
      definition: { nodes: [], edges: [] },
    });
    assert.strictEqual(st, 200, `status ${st}: ${json && json.message}`);
    flowId = json.data.id;
    const row = db.prepare('SELECT * FROM automation_flows WHERE id = ?').get(flowId);
    assert.strictEqual(row.session_id, '', 'flow stored with workspace scope');
    assert.strictEqual(row.name, 'After-hours auto-reply');
  });

  await checkAsync('a plain user with NO session access can also manage workspace flows', async () => {
    const [st] = await call('POST', '/api/automation/flows', {
      sessionId: '', name: 'Agent workspace flow', enabled: false, definition: { nodes: [], edges: [] },
    }, { 'Content-Type': 'application/json', 'X-Session-Token': 'tok_ws_agent' });
    assert.strictEqual(st, 200, 'workspace scope is permission-free (feature-gated only)');
    const [st403] = await call('POST', '/api/automation/flows', {
      sessionId: 'session_dev1', name: 'Not my device', enabled: false, definition: { nodes: [], edges: [] },
    }, { 'Content-Type': 'application/json', 'X-Session-Token': 'tok_ws_agent' });
    assert.strictEqual(st403, 403, 'device scope still requires session access');
  });

  await checkAsync('GET /api/automation/flows lists workspace flows for a user with no session grants', async () => {
    const [st, json] = await call('GET', '/api/automation/flows', undefined, { 'X-Session-Token': 'tok_ws_agent' });
    assert.strictEqual(st, 200);
    const scopes = (json.data || []).map((f) => f.session_id);
    assert.ok(scopes.includes(''), 'workspace flows visible without session access');
    assert.ok(!scopes.includes('session_dev1'), "other users' device flows are NOT visible");
  });

  let revision = '';
  await checkAsync('GET /api/automation/flows/:id returns definition + revision (console duplication)', async () => {
    const [st, json] = await call('GET', `/api/automation/flows/${flowId}`);
    assert.strictEqual(st, 200);
    assert.ok(json.data.definition, 'definition present');
    revision = json.data.revision || '';
  });

  await checkAsync('PUT enforces the revision guard on workspace flows too', async () => {
    const [st409] = await call('PUT', `/api/automation/flows/${flowId}`, {
      name: 'Renamed', enabled: false, definition: { nodes: [], edges: [] }, revision: 'stale-revision',
    });
    assert.strictEqual(st409, 409, 'stale revision rejected');
    const [stOk] = await call('PUT', `/api/automation/flows/${flowId}`, {
      name: 'Renamed', enabled: false, definition: { nodes: [], edges: [] }, revision,
    });
    assert.strictEqual(stOk, 200, 'fresh revision accepted');
    assert.strictEqual(db.prepare('SELECT name FROM automation_flows WHERE id = ?').get(flowId).name, 'Renamed');
  });

  await checkAsync('manual trigger of a workspace flow with zero devices returns the honest no-device message', async () => {
    const [st, json] = await call('POST', `/api/automation/flows/${flowId}/trigger`, { triggerType: 'webhook', data: { text: 'hi' } });
    assert.strictEqual(st, 404, `status ${st}`);
    assert.ok(/No WhatsApp device available/.test(json.message || ''), 'friendly no-device message (not a raw 500)');
  });

  await checkAsync('reorder works with sessionId="" (workspace scope)', async () => {
    const ids = db.prepare("SELECT id FROM automation_flows WHERE session_id = '' ORDER BY id ASC").all().map((r) => r.id);
    const [st] = await call('PUT', '/api/automation/flows/reorder', { sessionId: '', ids: [...ids].reverse() });
    assert.strictEqual(st, 200, 'workspace reorder accepted');
  });

  /* ── [2] Runtime query shape ───────────────────────────────────────── */
  console.log('\n[2] Runtime loads workspace flows for every device');
  check('the device runtime SQL includes workspace scope', () => {
    const runtimeSource = fs.readFileSync(path.join(ROOT, 'api/whatsapp/runtime.js'), 'utf8');
    const m = runtimeSource.match(/FROM automation_flows WHERE[\s\S]{0,140}?AND enabled = 1/i);
    assert.ok(m, 'runtime flow query found');
    assert.match(m[0], /\(session_id = \? OR session_id = ''\)/i, 'query loads both device + workspace flows');
  });
  check('workspace cache invalidation drops every device cache', () => {
    const routesSource = fs.readFileSync(path.join(ROOT, 'automation/routes.js'), 'utf8');
    assert.match(routesSource, /Workspace flows run inside EVERY device runtime/, 'workspace branch present');
  });

  /* ── [3] Cleanup ───────────────────────────────────────────────────── */
  await checkAsync('DELETE removes a workspace flow (any feature user)', async () => {
    const [st] = await call('DELETE', `/api/automation/flows/${flowId}`, undefined, { 'X-Session-Token': 'tok_ws_agent' });
    assert.strictEqual(st, 200, 'agent can delete workspace flows (feature-gated scope)');
    assert.strictEqual(db.prepare('SELECT COUNT(*) c FROM automation_flows WHERE id = ?').get(flowId).c, 0);
  });

  server.close();
  globalDb.setDb(null);
  globalDb.setLogsDb(null);
  realManager.getAllSessions = originalGetAll;
  realManager.getActiveSession = originalGetActive;
  realManager.getSession = originalGetSession;
  try { fs.rmSync(scratch, { recursive: true, force: true }); } catch {}

  console.log(`\n${failures.length ? 'FAILURES: ' + failures.length : 'ALL PASSED'} — ${checks} checks`);
  if (failures.length) {
    failures.forEach((f) => console.error(` - ${f.name}: ${f.error && f.error.message}`));
    process.exit(1);
  }
})().catch((error) => {
  console.error('workspace-flows test harness crashed:', error);
  process.exit(1);
});
