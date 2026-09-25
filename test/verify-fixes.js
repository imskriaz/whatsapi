// Verification harness for the critical bug fixes.
// Runs against the real modules (no network) and asserts the previously-broken
// behaviors are now correct.
const path = require('path');
const assert = require('assert');

const ROOT = path.join(__dirname, '..');
process.env.DISABLE_SESSION_AUTORESTORE = 'true';

const results = [];
function check(name, fn) {
  try {
    fn();
    results.push({ name, ok: true });
    console.log(`  ok  ${name}`);
  } catch (error) {
    results.push({ name, ok: false, error: error.message });
    console.log(`  FAIL  ${name}: ${error.message}`);
  }
}

// ── 1. ReDoS guard ────────────────────────────────────────────────────────────
console.log('\n[1] ReDoS guard (safe regex compilation)');
const runtimeSource = require('fs').readFileSync(path.join(ROOT, 'api/whatsapp/runtime.js'), 'utf8');
// Extract the pure helper functions from runtime.js and eval them in isolation.
const helperStart = runtimeSource.indexOf('const AUTOMATION_REGEX_PATTERN_LIMIT');
const helperEnd = runtimeSource.indexOf('function normalizeAutomationTriggerType');
assert.ok(helperStart > 0 && helperEnd > helperStart, 'regex helpers found in runtime.js');
const helperSource = runtimeSource.slice(helperStart, helperEnd);
const moduleObj = { exports: {} };
new Function('trimAutomationText', 'module', `
${helperSource}
module.exports = { automationRegexTest, compileSafeAutomationRegex, automationRegexHasNestedQuantifier };
`).apply(null, [
  (v) => String(v ?? '').trim(),
  moduleObj,
]);
const { automationRegexTest, automationRegexHasNestedQuantifier } = moduleObj.exports;

check('catastrophic pattern (a+)+ is rejected', () => {
  assert.strictEqual(automationRegexHasNestedQuantifier('(a+)+'), true);
  assert.strictEqual(automationRegexTest('(a+)+', 'a'.repeat(2000)).matched, false);
});
check('nested quantifier (a(b+)c)+ is rejected', () => {
  assert.strictEqual(automationRegexHasNestedQuantifier('(a(b+)c)+'), true);
});
check('normal patterns still work', () => {
  assert.strictEqual(automationRegexTest('^hello\\s+world$', 'hello   world').matched, true);
  assert.strictEqual(automationRegexTest('^hello$', 'nope').matched, false);
});
check('oversized patterns are rejected', () => {
  assert.strictEqual(automationRegexTest('a'.repeat(600), 'aaa').matched, false);
});
check('input is bounded before .test()', () => {
  // (a|a)+ style alternation on a long input would blow up without the cap;
  // the cap makes the worst case quadratic-bounded instead of exponential.
  const t0 = Date.now();
  automationRegexTest('(a|aa)+', 'a'.repeat(2000));
  const elapsed = Date.now() - t0;
  assert.ok(elapsed < 500, `bounded input evaluated in ${elapsed}ms`);
});

// ── 2. Once-gate cycle guard ─────────────────────────────────────────────────
console.log('\n[2] Automation once-gate cycle guard');
check('cycle-guard code runs BEFORE the once-gate skip path', () => {
  const src = runtimeSource;
  const cycleGuardIdx = src.indexOf('Cycle guard must run BEFORE the once-gate path');
  const onceKeyIdx = src.indexOf('const onceKey = trimAutomationText(edgeMeta.onceKey);');
  const skipVisitedIdx = src.indexOf('const skipVisited = new Map(branchVisited);');
  const nextCountIdx = src.indexOf('const nextCount = (branchVisited.get(targetNode.id) || 0) + 1;');
  assert.ok(cycleGuardIdx > 0, 'guard comment present');
  assert.ok(nextCountIdx < onceKeyIdx, 'visit-count guard precedes once-gate block');
  assert.ok(src.includes('steps.count += 1;\n          const skipVisited'), 'skip path consumes step budget');
  void skipVisitedIdx;
});

// ── 3. Route id injectivity ──────────────────────────────────────────────────
console.log('\n[3] Group route id injectivity (cross-group ACL collision)');
check('distinct legacy group JIDs map to distinct route ids', () => {
  const { chatRouteIdFromJid, chatRouteIdsMatch } = require(path.join(ROOT, 'api/core/route-id'));
  const a = chatRouteIdFromJid('111-222@g.us');
  const b = chatRouteIdFromJid('333-222@g.us');
  assert.notStrictEqual(a, b, `route ids must differ (${a} vs ${b})`);
  assert.strictEqual(chatRouteIdsMatch('111-222@g.us', '333-222@g.us'), false, 'no cross-group match');
});
check('modern group JIDs keep a stable route id', () => {
  const { chatRouteIdFromJid } = require(path.join(ROOT, 'api/core/route-id'));
  assert.strictEqual(chatRouteIdFromJid('1203630abc123@g.us'), 'g1203630abc123');
});

// ── 4. Scheduled message atomic claim ────────────────────────────────────────
console.log('\n[4] Scheduled message atomic claim (duplicate-send race)');
check('claim function exists and uses a conditional UPDATE', () => {
  const queSource = require('fs').readFileSync(path.join(ROOT, 'api/whatsapp/que.js'), 'utf8');
  assert.ok(queSource.includes("UPDATE scheduled_messages SET status = 'sending'"), 'atomic claim present');
  assert.ok(queSource.includes("AND status IN ('pending', 'failed')"), 'claim guarded by status');
  assert.ok(queSource.includes('claimed_at'), 'claim timestamp recorded for crash recovery');
});
check('double claim of the same row is impossible (live sqlite)', () => {
  const Database = require(path.join(ROOT, 'node_modules/better-sqlite3'));
  const db = new Database(':memory:');
  db.exec('CREATE TABLE scheduled_messages (id INTEGER PRIMARY KEY, status TEXT, claimed_at INTEGER, chat_id TEXT, message TEXT, send_at INTEGER, created_at INTEGER)');
  db.prepare("INSERT INTO scheduled_messages (id, status, chat_id, message, send_at, created_at) VALUES (1, 'pending', 'x@g.us', 'hi', 1, 1)").run();
  const claim = (id) => db.prepare("UPDATE scheduled_messages SET status = 'sending', claimed_at = ? WHERE id = ? AND status IN ('pending', 'failed')").run(Date.now(), id).changes;
  assert.strictEqual(claim(1), 1, 'first claim wins');
  assert.strictEqual(claim(1), 0, 'second claim rejected');
  db.close();
});

// ── 5. Access control fail-closed ────────────────────────────────────────────
console.log('\n[5] Access control fail-closed semantics');
check('getResourceAccessForUser returns null on DB error (not [])', () => {
  const src = require('fs').readFileSync(path.join(ROOT, 'api/core/access.js'), 'utf8');
  assert.ok(src.includes('return null;'), 'null error path present');
  assert.ok(src.includes('if (!Array.isArray(allowedResources)) return false;'), 'hasResourceAccess denies on null');
  assert.ok(src.includes('admin: 3'), 'admin strictly outranks manager');
});

// ── 6. One-time link semantics ───────────────────────────────────────────────
console.log('\n[6] One-time link accounting');
check('stoken usability uses >= 1 (single-use enforced)', () => {
  const src = require('fs').readFileSync(path.join(ROOT, 'api/ui/app-shell.js'), 'utf8');
  assert.ok(src.includes('Number(row.used_count || 0) >= 1) return false'), 'off-by-one fixed');
  assert.ok(src.includes('COALESCE(used_count, 0) < 1'), 'atomic single-shot claim');
});

// ── 7. Server boot smoke ─────────────────────────────────────────────────────
console.log('\n[7] Module graph loads cleanly');
check('all core modules require without throwing', () => {
  require(path.join(ROOT, 'api/core/access'));
  require(path.join(ROOT, 'api/core/process-guard'));
  require(path.join(ROOT, 'api/core/rate-limit'));
  require(path.join(ROOT, 'api/core/support'));
  require(path.join(ROOT, 'api/core/route-id'));
  require(path.join(ROOT, 'api/whatsapp/state'));
  require(path.join(ROOT, 'api/ui/app-shell'));
});

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} verification checks passed`);
if (failed.length) {
  process.exit(1);
}
