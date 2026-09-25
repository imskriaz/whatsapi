/**
 * WhatsAPI data-safety tests (V14).
 *
 * Regression guards for the boot-cascade data-loss incident:
 *   1. The backup engine snapshots control/logs/session DBs + auth material
 *      into data/backups/ and rotates old sets.
 *   2. Instance removal must NEVER cascade-delete workspace contacts
 *      (explicit product requirement; an earlier cascade destroyed 3,905
 *      synced contacts when a platform restart wiped data/sessions).
 *   3. The admin maintenance surface exposes the backup action.
 *
 * Run: node test/data-safety.test.js   (also wired into test/run-all.js)
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const os = require('os');

process.env.NODE_ENV = process.env.NODE_ENV || 'test';

const ROOT = path.join(__dirname, '..');
const { runWorkspaceBackup } = require('../api/core/backup');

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

(async () => {
  console.log('\nWhatsAPI data-safety tests\n===========================');

  /* ── [1] Backup engine ─────────────────────────────────────────────── */
  console.log('\n[1] Backup engine snapshots + rotates');
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'wa-data-safety-'));
  const prevCwd = process.cwd();
  process.chdir(scratch);
  try {
    const Database = require(path.join(ROOT, 'node_modules', 'better-sqlite3'));
    fs.mkdirSync(path.join(scratch, 'data', 'sessions', 'session_x'), { recursive: true });
    fs.mkdirSync(path.join(scratch, 'data', 'sessions', 'session_x', 'auth'), { recursive: true });
    const core = new Database(path.join(scratch, 'data', 'control.sqlite'));
    core.exec('CREATE TABLE t (v TEXT); INSERT INTO t VALUES (\'real\');');
    core.close();
    const logs = new Database(path.join(scratch, 'data', 'logs.sqlite'));
    logs.exec('CREATE TABLE l (v TEXT);');
    logs.close();
    const sess = new Database(path.join(scratch, 'data', 'sessions', 'session_x', 'session.sqlite'));
    sess.exec('CREATE TABLE m (v TEXT); INSERT INTO m VALUES (\'history\');');
    sess.close();
    fs.writeFileSync(path.join(scratch, 'data', 'sessions', 'session_x', 'auth', 'creds.json'), '{"noise":"abc"}');

    let summary = null;
    check('runWorkspaceBackup produces a snapshot set', () => {
      summary = runWorkspaceBackup({ force: true });
      assert.ok(summary && summary.backup, 'returns a backup name');
      assert.strictEqual(summary.control, true, 'control DB snapshotted');
      assert.strictEqual(summary.logs, true, 'logs DB snapshotted');
      assert.strictEqual(summary.sessions, 1, 'session dir snapshotted');
    });
    check('snapshot contains readable databases + auth material', () => {
      const dir = path.join(scratch, 'data', 'backups', summary.backup);
      assert.ok(fs.existsSync(path.join(dir, 'control.sqlite')), 'control.sqlite present');
      assert.ok(fs.existsSync(path.join(dir, 'logs.sqlite')), 'logs.sqlite present');
      assert.ok(fs.existsSync(path.join(dir, 'sessions', 'session_x', 'session.sqlite')), 'session DB present');
      assert.strictEqual(fs.readFileSync(path.join(dir, 'sessions', 'session_x', 'auth', 'creds.json'), 'utf8'), '{"noise":"abc"}', 'creds.json copied verbatim');
      const c = new Database(path.join(dir, 'control.sqlite'), { readonly: true });
      assert.strictEqual(c.prepare('SELECT v FROM t').get().v, 'real', 'snapshot content readable');
      c.close();
      assert.ok(JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8')).created_at, 'manifest written');
    });
    check('rotation keeps only the newest BACKUP_KEEP sets', () => {
      const keep = 3;
      process.env.BACKUP_KEEP = String(keep);
      try {
        for (let i = 0; i < keep + 4; i += 1) {
          runWorkspaceBackup({ force: true });
        }
        const sets = fs.readdirSync(path.join(scratch, 'data', 'backups')).filter((n) => n.startsWith('backup-'));
        assert.strictEqual(sets.length, keep, `exactly ${keep} sets survive (got ${sets.length})`);
      } finally {
        delete process.env.BACKUP_KEEP;
      }
    });
    check('skips by default in test mode (no accidental test backups)', () => {
      const before = fs.readdirSync(path.join(scratch, 'data', 'backups')).length;
      const out = runWorkspaceBackup({}); // no force
      assert.strictEqual(out.skipped, 'test');
      assert.strictEqual(fs.readdirSync(path.join(scratch, 'data', 'backups')).length, before);
    });
  } finally {
    process.chdir(prevCwd);
    try { fs.rmSync(scratch, { recursive: true, force: true }); } catch {}
  }

  /* ── [2] Instance removal never deletes workspace contacts ─────────── */
  console.log('\n[2] Contacts survive instance removal');
  const managerSrc = fs.readFileSync(path.join(ROOT, 'api/whatsapp/manager.js'), 'utf8');
  check('purgeSessionControlData performs no hub_contacts DELETE', () => {
    const purge = managerSrc.slice(
      managerSrc.indexOf('purgeSessionControlData('),
      managerSrc.indexOf('compactSqliteDatabase(db', managerSrc.indexOf('purgeSessionControlData(')),
    );
    assert.ok(purge.length > 100, 'purge function found in source');
    assert.ok(!/DELETE\s+FROM\s+hub_contacts/i.test(purge), 'purge must not delete hub_contacts');
  });
  check('manager documents the contacts-survive contract', () => {
    assert.ok(/SURVIVE instance removal/i.test(managerSrc), 'survival comment present');
  });
  check('missing-dir hygiene logs loudly instead of silently cascading', () => {
    assert.ok(/has no stored directory/.test(managerSrc), 'warning text present in purgeMissingSessionControlRows');
  });

  /* ── [3] Admin maintenance surface ──────────────────────────────────── */
  console.log('\n[3] Backup action exposed to admins');
  const controlSrc = fs.readFileSync(path.join(ROOT, 'api/ui/control.js'), 'utf8');
  check('POST /api/admin/maintenance accepts the backup action', () => {
    const m = controlSrc.match(/validActions\s*=\s*\[([^\]]*)\]/);
    assert.ok(m, 'validActions array found');
    assert.ok(m[1].includes("'backup'"), 'backup listed');
  });
  const maintenanceSrc = fs.readFileSync(path.join(ROOT, 'api/core/maintenance.js'), 'utf8');
  check('runner registers the backup action + scheduled snapshots', () => {
    assert.ok(/case 'backup'/.test(maintenanceSrc), 'backup case in runMaintenanceAction');
    assert.ok(/runWorkspaceBackup/.test(maintenanceSrc), 'scheduled backup wired');
  });
  check('storage stats include backup inventory', () => {
    assert.ok(/backups:/.test(maintenanceSrc) && /latest:/.test(maintenanceSrc), 'backup stats exposed');
  });

  console.log(`\n${checks - failures.length}/${checks} data-safety checks passed`);
  if (failures.length) {
    console.error('\nTEST FAILURES:');
    for (const f of failures) console.error(` - ${f.name}`);
    process.exitCode = 1;
  } else {
    console.log('All checks passed');
  }
})();
