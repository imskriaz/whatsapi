/**
 * Full end-to-end test runner:
 *  1. In-process module/contract/auth smoke tests (automation.test.js).
 *  2. Boots the real server on a scratch port with scratch credentials.
 *  3. Runs live HTTP + socket.io flow tests against it.
 *
 * Run: npm test
 */
const { spawn } = require('child_process');
const path = require('path');
const http = require('http');
const fs = require('fs');

const ROOT = path.join(__dirname, '..');
const PORT = 3999;
const DASH_USER = 'smoke_admin';
const DASH_PASS = 'smoke-admin-pass-123456';
// Scratch runtime tree: symlinked project files but a FRESH isolated data/.
// The server resolves its data dir from process.cwd(), so running it from
// this mirror keeps `npm test` from touching live sessions (a second server
// on the real data dir would fight the production instance over WhatsApp
// connections and trigger 440 connection-replaced conflicts). `.env` is also
// excluded: the login handler only honors the FIRST configured dashboard
// credential, and the symlinked .env (admin) would shadow the test credential
// passed via spawn env.
const SCRATCH = path.join(ROOT, '.test-runtime');

function prepareScratchRuntime() {
  fs.rmSync(SCRATCH, { recursive: true, force: true });
  fs.mkdirSync(path.join(SCRATCH, 'data'), { recursive: true });
  for (const entry of fs.readdirSync(ROOT, { withFileTypes: true })) {
    if (['data', 'test', '.git', '.test-runtime', 'node_modules', 'server.log', '.env'].includes(entry.name)) continue;
    try {
      fs.symlinkSync(path.join(ROOT, entry.name), path.join(SCRATCH, entry.name), entry.isDirectory() ? 'dir' : 'file');
    } catch {
      // Windows may deny symlink creation when Developer Mode is disabled.
      // Keep the scratch runtime usable by copying the small project tree;
      // node_modules is intentionally excluded and resolves from ROOT.
      const source = path.join(ROOT, entry.name);
      const target = path.join(SCRATCH, entry.name);
      if (entry.isDirectory()) fs.cpSync(source, target, { recursive: true });
      else fs.copyFileSync(source, target);
    }
  }
  // node_modules as a top-level symlink (excluded above to keep the loop simple)
  try {
    fs.symlinkSync(path.join(ROOT, 'node_modules'), path.join(SCRATCH, 'node_modules'), 'dir');
  } catch {
    // Node's module resolver also searches the scratch runtime's parent, so a
    // node_modules copy is unnecessary when symlinks are unavailable.
  }
}

function run(cmd, args, env) {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, {
      cwd: ROOT,
      env: { ...process.env, ...env },
      stdio: 'inherit',
    });
    child.on('close', (code) => resolve(code === 0));
    child.on('error', () => resolve(false));
  });
}

function waitForServer(url, attempts = parseInt(process.env.TEST_BOOT_ATTEMPTS || '240', 10)) {
  return new Promise((resolve, reject) => {
    const tryOnce = (left) => {
      http.get(url, (res) => {
        res.resume();
        resolve();
      }).on('error', () => {
        if (left <= 0) return reject(new Error(`server never came up at ${url}`));
        setTimeout(() => tryOnce(left - 1), 500);
      });
    };
    tryOnce(attempts);
  });
}

(async () => {
  let ok = true;

  console.log('\n>>> [1/4] in-process module + auth smoke tests');
  ok = (await run('node', ['test/automation.test.js'])) && ok;
  ok = (await run('node', ['test/identity-projection.test.js'])) && ok;
  ok = (await run('node', ['test/hub-real.test.js'])) && ok;
  ok = (await run('node', ['test/data-safety.test.js'])) && ok;
  ok = (await run('node', ['test/contacts-fields.test.js'])) && ok;
  ok = (await run('node', ['test/google-sync-v2.test.js'])) && ok;
  ok = (await run('node', ['test/sheets-sync.test.js'])) && ok;
  ok = (await run('node', ['test/events.test.js'])) && ok;
  ok = (await run('node', ['test/message-log.test.js'])) && ok;
  ok = (await run('node', ['test/inbox.test.js'])) && ok;
  ok = (await run('node', ['test/workspace-flows.test.js'])) && ok;
  ok = (await run('node', ['test/saas-ui.test.js'])) && ok;

  console.log('\n>>> [2/4] booting live server (isolated scratch data dir)');
  prepareScratchRuntime();
  const server = spawn('node', ['index.js'], {
    cwd: SCRATCH,
    env: {
      ...process.env,
      PORT: String(PORT),
      DASHBOARD_USERNAME: DASH_USER,
      DASHBOARD_PASSWORD: DASH_PASS,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  server.stdout.on('data', (chunk) => process.stdout.write(`[server] ${chunk}`));
  server.stderr.on('data', (chunk) => process.stderr.write(`[server-err] ${chunk}`));

  try {
    await waitForServer(`http://localhost:${PORT}/`);
    console.log(`[server] up on :${PORT}`);

    console.log('\n>>> [3/4] live socket.io flow tests');
    ok = (await run('node', ['test/socket-smoke.js'], { PORT: String(PORT) })) && ok;
    ok = (await run('node', ['test/socket-auth-flow.js'], { PORT: String(PORT) })) && ok;

    console.log('\n>>> [4/4] live admin route tests');
    ok = (await run('node', ['test/admin-routes-smoke.js'], { PORT: String(PORT) })) && ok;
  } catch (error) {
    console.error('boot failure:', error.message);
    ok = false;
  } finally {
    server.kill('SIGTERM');
    // Remove the scratch tree so no test artifacts linger in the repo.
    try { fs.rmSync(SCRATCH, { recursive: true, force: true }); } catch {}
  }

  console.log(`\n${ok ? 'ALL TEST SUITES PASSED' : 'TEST FAILURES — see output above'}`);
  process.exit(ok ? 0 : 1);
})();
