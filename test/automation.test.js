/**
 * WhatsAPI end-to-end smoke tests.
 *
 * Verifies the critical boot chain, cross-module contracts, auth flows and
 * security regressions without touching WhatsApp network services.
 *
 * Run: npm test
 */
const assert = require('assert');
const path = require('path');
const fs = require('fs');

process.env.NODE_ENV = process.env.NODE_ENV || 'test';

const ROOT = path.join(__dirname, '..');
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
  console.log('\nWhatsAPI smoke tests\n=====================');

  console.log('\n[1] Module graph loads cleanly');
  const modules = [
    ['api/core/support', 'api/core/support'],
    ['api/core/rate-limit', 'api/core/rate-limit'],
    ['api/core/schema', 'api/core/schema'],
    ['api/core/maintenance', 'api/core/maintenance'],
    ['api/core/process-guard', 'api/core/process-guard'],
    ['api/core/webpush', 'api/core/webpush'],
    ['api/auth/auth', 'api/auth/auth'],
    ['api/auth/account', 'api/auth/account'],
    ['api/auth/users', 'api/auth/users'],
    ['api/auth/links', 'api/auth/links'],
    ['api/auth/security', 'api/auth/security'],
    ['api/ui/app-shell', 'api/ui/app-shell'],
    ['api/ui/server-shell', 'api/ui/server-shell'],
    ['api/ui/realtime', 'api/ui/realtime'],
    ['api/ui/docs', 'api/ui/docs'],
    ['api/ui/observability', 'api/ui/observability'],
    ['api/whatsapp/manager', 'api/whatsapp/manager'],
    ['api/whatsapp/socket', 'api/whatsapp/socket'],
    ['api/whatsapp/que', 'api/whatsapp/que'],
    ['api/index', 'api/index'],
  ];
  const loaded = {};
  for (const [name, file] of modules) {
    check(`require(${name})`, () => {
      loaded[name] = require(path.join(ROOT, file));
      assert.ok(loaded[name], 'module must export a truthy value');
    });
  }

  console.log('\n[2] Cross-module contracts used by index.js');
  check('support.generateApiKey + isSendRateLimitDisabled exist', () => {
    assert.strictEqual(typeof loaded['api/core/support'].generateApiKey, 'function');
    assert.strictEqual(typeof loaded['api/core/support'].isSendRateLimitDisabled, 'function');
  });
  check('rate-limit.createRateLimiter exists', () => {
    assert.strictEqual(typeof loaded['api/core/rate-limit'].createRateLimiter, 'function');
  });
  check('schema.initCoreDatabases exists', () => {
    assert.strictEqual(typeof loaded['api/core/schema'].initCoreDatabases, 'function');
  });
  check('que.processScheduledMessages exists', () => {
    assert.strictEqual(typeof loaded['api/whatsapp/que'].processScheduledMessages, 'function');
  });
  check('whatsapp/manager is a singleton with createSession', () => {
    assert.strictEqual(typeof loaded['api/whatsapp/manager'].createSession, 'function');
    assert.strictEqual(typeof loaded['api/whatsapp/manager'].deleteSession, 'function');
  });
  check('maintenance.createMaintenanceRunner exists', () => {
    assert.strictEqual(typeof loaded['api/core/maintenance'].createMaintenanceRunner, 'function');
  });
  check('process-guard.installSqliteProcessGuard exists', () => {
    assert.strictEqual(typeof loaded['api/core/process-guard'].installSqliteProcessGuard, 'function');
  });
  check('webpush.initializeWebPush exists', () => {
    assert.strictEqual(typeof loaded['api/core/webpush'].initializeWebPush, 'function');
  });
  check('index exports mountBaseRoutes + mountAuthenticatedRoutes', () => {
    assert.strictEqual(typeof loaded['api/index'].mountBaseRoutes, 'function');
    assert.strictEqual(typeof loaded['api/index'].mountAuthenticatedRoutes, 'function');
  });

  console.log('\n[3] Core database schema boots');
  const schema = loaded['api/core/schema'];
  let db = null;
  let logsDb = null;
  await checkAsync('initCoreDatabases initializes control + logs DBs', () => {
    const { generateApiKey } = loaded['api/core/support'];
    ({ db, logsDb } = schema.initCoreDatabases({ generateApiKey }));
    assert.ok(db && db.open !== false, 'control DB handle');
    assert.ok(logsDb && logsDb.open !== false, 'logs DB handle');
  });
  check('users table has totp columns', () => {
    const cols = db.prepare('PRAGMA table_info(users)').all().map((c) => c.name);
    assert.ok(cols.includes('totp_secret'), 'totp_secret column');
    assert.ok(cols.includes('totp_enabled'), 'totp_enabled column');
  });
  check('control DB intentionally has no messages table (per-session storage)', () => {
    const row = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='messages'").get();
    assert.strictEqual(row, undefined);
  });

  console.log('\n[4] Rate limiter behavior');
  const { createRateLimiter } = loaded['api/core/rate-limit'];
  const { rateLimit } = createRateLimiter({ isSendRateLimitDisabled: () => false });
  const reqBase = (headers = {}, ip = '203.0.113.10') => ({
    headers,
    path: '/api/login',
    method: 'POST',
    ip,
  });
  const resBase = () => ({
    statusCode: 0,
    setHeader() {},
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
  });
  check('login rate limit keyed by IP ignores spoofable token headers', () => {
    const limiter = rateLimit(60000, 3, { keyByIpOnly: true });
    let blocked = false;
    for (let i = 0; i < 5; i += 1) {
      // Attacker rotates a fresh x-api-key per request to try minting buckets.
      const req = reqBase({ 'x-api-key': `spoofed-${i}` });
      const res = resBase();
      limiter(req, res, () => {});
      if (res.statusCode === 429) blocked = true;
    }
    assert.ok(blocked, 'spoofed headers must not bypass the login limiter');
  });
  check('pre-auth whatsapp limiter keys by IP (token rotation cannot mint buckets)', () => {
    // The WhatsApp limiter runs BEFORE authentication, so it must key by IP:
    // rotating client-supplied token headers used to mint a fresh bucket per
    // request (and let attackers fill a victim's bucket). Per-principal abuse
    // control happens after auth (session send-safety limits).
    const limiter = rateLimit(60000, 2);
    const results = [];
    for (let i = 0; i < 3; i += 1) {
      const req = reqBase({ 'x-api-key': `rotated-${i}` }, '203.0.113.99');
      const res = resBase();
      limiter(req, res, () => {});
      results.push(res.statusCode);
    }
    // Same IP + rotating tokens -> one shared bucket: [ok, ok, 429]
    assert.deepStrictEqual(results, [0, 0, 429]);
  });
  check('pre-auth limiter gives distinct IPs separate buckets', () => {
    const limiter = rateLimit(60000, 1);
    const first = resBase();
    const second = resBase();
    limiter(reqBase({}, '198.51.100.1'), first, () => {});
    limiter(reqBase({}, '198.51.100.2'), second, () => {});
    assert.strictEqual(first.statusCode, 0, 'first IP allowed');
    assert.strictEqual(second.statusCode, 0, 'second IP has its own bucket');
  });

  console.log('\n[5] Login flow security (TOTP + credentials)');
  const accountRouter = loaded['api/auth/account'];
  const globalDb = require(path.join(ROOT, 'api/core/db'));
  globalDb.setDb(db);
  globalDb.setLogsDb(logsDb);

  const login = (body) => new Promise((resolve) => {
    const req = {
      method: 'POST',
      url: '/login',
      originalUrl: '/api/login',
      path: '/api/login',
      headers: {},
      ip: '198.51.100.7',
      body,
    };
    const res = {
      statusCode: 0,
      setHeader() {},
      status(code) { this.statusCode = code; return this; },
      json(bodyOut) { resolve({ statusCode: this.statusCode, ...bodyOut }); return this; },
    };
    accountRouter.handle(req, res, () => resolve({ statusCode: 404, success: false }));
  });

  const TEST_USER = 'totp_smoke_user';
  const TEST_PASSWORD = 'totp-smoke-pass-123';
  const bcrypt = require(path.join(ROOT, 'node_modules/bcryptjs'));
  await checkAsync('seed a 2FA-enabled test user', () => {
    db.prepare('DELETE FROM users WHERE username = ?').run(TEST_USER);
    db.prepare('INSERT INTO users (username, password, role, active, api_key, last_active) VALUES (?, ?, ?, 1, ?, ?)')
      .run(TEST_USER, bcrypt.hashSync(TEST_PASSWORD, 10), 'user', `smoke-${Date.now()}`, Date.now());
    const row = db.prepare('SELECT id FROM users WHERE username = ?').get(TEST_USER);
    assert.ok(row && row.id, 'seeded user row');
  });
  await checkAsync('password-only login is rejected with TOTP_REQUIRED when 2FA enabled', async () => {
    const speakeasy = require(path.join(ROOT, 'node_modules/speakeasy'));
    const secret = speakeasy.generateSecret({ length: 20 }).base32;
    db.prepare('UPDATE users SET totp_secret = ?, totp_enabled = 1 WHERE username = ?').run(secret, TEST_USER);
    const result = await login({ login: TEST_USER, password: TEST_PASSWORD });
    assert.strictEqual(result.statusCode, 401);
    assert.strictEqual(result.code, 'TOTP_REQUIRED');
  });
  await checkAsync('login with valid TOTP token succeeds', async () => {
    const speakeasy = require(path.join(ROOT, 'node_modules/speakeasy'));
    const row = db.prepare('SELECT totp_secret FROM users WHERE username = ?').get(TEST_USER);
    const token = speakeasy.totp({ secret: row.totp_secret, encoding: 'base32' });
    const result = await login({ login: TEST_USER, password: TEST_PASSWORD, totp: token });
    assert.strictEqual(result.success, true, `expected success, got: ${JSON.stringify(result).slice(0, 200)}`);
    assert.ok(result.data && result.data.loginToken, 'login token issued');
    // cleanup sessions
    db.prepare('UPDATE user_login_sessions SET is_active = 0 WHERE user_id = (SELECT id FROM users WHERE username = ?)').run(TEST_USER);
  });
  await checkAsync('login with wrong TOTP token is rejected', async () => {
    const result = await login({ login: TEST_USER, password: TEST_PASSWORD, totp: '000000' });
    assert.strictEqual(result.statusCode, 401);
    assert.strictEqual(result.code, 'TOTP_INVALID');
  });
  await checkAsync('wrong password never reaches the TOTP check', async () => {
    const result = await login({ login: TEST_USER, password: 'wrong-password', totp: '123456' });
    assert.strictEqual(result.statusCode, 401);
    assert.ok(!result.code, 'generic auth failure must not leak 2FA state');
  });

  console.log('\n[6] Admin users route contract');
  const usersRouter = loaded['api/auth/users'];
  check('GET /users/:id/sessions route is registered', () => {
    const layer = ((usersRouter && usersRouter.stack) || []).find((l) => l && l.route && l.route.path === '/users/:id/sessions' && l.route.methods.get);
    assert.ok(layer, '/api/users/:id/sessions must exist for the dashboard admin panel');
  });

  console.log('\n[7] Static frontend assets referenced by the server exist');
  check('dashboard app shell assets exist', () => {
    for (const file of ['dashboard/app.html', 'dashboard/app.css', 'dashboard/landing.html', 'public/manifest.json', 'public/sw.js']) {
      assert.ok(fs.existsSync(path.join(ROOT, file)), `${file} must exist`);
    }
  });
  check('swagger favicon resolves to an existing asset', () => {
    assert.ok(fs.existsSync(path.join(ROOT, 'dashboard/icon-72.png')), 'dashboard/icon-72.png must exist');
  });

  console.log('\n[8] socket.io manager room authorization');
  const socketManager = require(path.join(ROOT, 'api/whatsapp/socket'));
  check('SocketManager exposes emit helpers', () => {
    assert.strictEqual(typeof socketManager.emitToSession, 'function');
    assert.strictEqual(typeof socketManager.emitConnectionStatus, 'function');
    assert.strictEqual(typeof socketManager.getRoomName, 'function');
    assert.strictEqual(socketManager.getRoomName('abc'), 'session:abc');
  });

  console.log('\n[9] Dashboard files reference events the server emits');
  check('app-socket.js listens on events emitted by runtime.js', () => {
    const clientSource = fs.readFileSync(path.join(ROOT, 'dashboard/app-socket.js'), 'utf8');
    const runtimeSource = fs.readFileSync(path.join(ROOT, 'api/whatsapp/runtime.js'), 'utf8');
    const managerSource = fs.readFileSync(path.join(ROOT, 'api/whatsapp/manager.js'), 'utf8');

    // Server must forward each lifecycle event family to session rooms.
    const forwarding = [
      ["['chats.upsert', 'chats.update', 'chats.delete']", 'emitToSession(this.sessionId, eventName, { chats: payload })'],
      ["['contacts.upsert', 'contacts.update']", 'emitToSession(this.sessionId, eventName, { contacts: payload })'],
      ["'group.participants'", "emitToSession(this.sessionId, 'group.participants'"],
      ["'groups.update'", "emitToSession(this.sessionId, 'groups.update'"],
      ["'call'", "emitToSession(this.sessionId, 'call'"],
      ["'session.duplicate'", "emitToSession(normalizedId, 'session.duplicate'"],
    ];
    for (const [event, emitStatement] of forwarding) {
      assert.ok(runtimeSource.includes(event) || managerSource.includes(event), `runtime/manager handles ${event}`);
      assert.ok(
        runtimeSource.includes(emitStatement) || managerSource.includes(emitStatement),
        `server forwards ${event}: ${emitStatement}`
      );
      const eventNames = event.replace(/[\[\]' ]/g, '').split(',');
      for (const name of eventNames) {
        assert.ok(clientSource.includes(`'${name}'`), `dashboard listens for ${name}`);
      }
    }
    for (const event of ['message', 'message.update', 'history.sync', 'connection.update']) {
      assert.ok(clientSource.includes(`'${event}'`), `dashboard listens for ${event}`);
    }
  });

  try { db && db.close(); } catch {}
  try { logsDb && logsDb.close(); } catch {}

  console.log(`\n=====================\n${checks - failures.length}/${checks} checks passed`);
  if (failures.length) {
    console.error(`${failures.length} FAILURE(S)`);
    process.exitCode = 1;
  } else {
    console.log('All checks passed');
  }
  process.exit(process.exitCode || 0);
})().catch((error) => {
  console.error('Smoke test crashed:', error);
  process.exit(1);
});
