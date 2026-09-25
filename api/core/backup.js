/* ═══════════════════════════════════════════════════════════════════════════
   Workspace backups — survival insurance for platform restarts.

   A container/host restart can re-provision data/sessions (observed in
   production: the session directory vanished while data/ itself survived),
   permanently destroying pairing credentials and projected history. This
   module snapshots, into data/backups/ (which survived the same restart):

     • control.sqlite + logs.sqlite   (via the online SQLite backup API)
     • every stored session's auth/*    (plain copy — tiny JSON key material)
     • every stored session.sqlite      (via the online SQLite backup API)

   Backups run once shortly after boot, then on a fixed interval, and can be
   triggered on demand from the admin Storage view (maintenance action
   "backup"). Rotation keeps the newest BACKUP_KEEP sets.

   Env knobs: BACKUP_ENABLED (default 1) · BACKUP_KEEP (default 7) ·
   BACKUP_INTERVAL_HOURS (default 6) · BACKUP_SESSION_DB_MAX_MB (default 512).
   ═══════════════════════════════════════════════════════════════════════════ */

'use strict';

const fs = require('fs');
const path = require('path');

function backupDatabaseFile(sourcePath, targetPath, { maxBytes = Infinity } = {}) {
  // VACUUM INTO produces a consistent, compact snapshot while the source DB
  // is live (brief read lock; WAL-safe). Falls back to a plain file copy
  // (WAL files included) when the snapshot cannot run (locked / non-SQLite).
  const stat = fs.existsSync(sourcePath) ? fs.statSync(sourcePath) : null;
  if (!stat) return { ok: false, reason: 'missing' };
  if (stat.size > maxBytes) return { ok: false, reason: 'too-large', size: stat.size };
  if (fs.existsSync(targetPath)) {
    try { fs.rmSync(targetPath, { force: true }); } catch {}
  }
  try {
    const Database = require('better-sqlite3');
    const src = new Database(sourcePath, { readonly: true, timeout: 4000 });
    try {
      const escaped = targetPath.replace(/'/g, "''");
      src.exec(`VACUUM INTO '${escaped}'`);
    } finally {
      src.close();
    }
    if (fs.existsSync(targetPath)) return { ok: true, bytes: fs.statSync(targetPath).size, mode: 'vacuum-into' };
    return { ok: false, reason: 'no output' };
  } catch {
    try {
      fs.copyFileSync(sourcePath, targetPath);
      for (const suffix of ['-wal', '-shm']) {
        const side = sourcePath + suffix;
        if (fs.existsSync(side)) fs.copyFileSync(side, targetPath + suffix);
      }
      return { ok: true, bytes: fs.statSync(targetPath).size, mode: 'copy' };
    } catch (err) {
      return { ok: false, reason: err.message };
    }
  }
}

function backupDirectoryTree(sourceDir, targetDir, { maxTotalBytes = 32 * 1024 * 1024 } = {}) {
  // Small trees (auth key material) — plain recursive copy with a total cap.
  if (!fs.existsSync(sourceDir)) return { ok: false, reason: 'missing' };
  let copied = 0;
  const walk = (from, to) => {
    fs.mkdirSync(to, { recursive: true });
    for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
      const fromPath = path.join(from, entry.name);
      const toPath = path.join(to, entry.name);
      if (entry.isDirectory()) {
        walk(fromPath, toPath);
        continue;
      }
      const size = fs.statSync(fromPath).size;
      if (copied + size > maxTotalBytes) return;
      fs.copyFileSync(fromPath, toPath);
      copied += size;
    }
  };
  try {
    walk(sourceDir, targetDir);
    return { ok: true, bytes: copied };
  } catch (err) {
    return { ok: false, reason: err.message };
  }
}

function rotateBackups(backupRoot, keep) {
  if (!fs.existsSync(backupRoot)) return [];
  const sets = fs.readdirSync(backupRoot)
    .filter((name) => name.startsWith('backup-'))
    .sort()
    .reverse();
  const removed = [];
  for (const stale of sets.slice(Math.max(1, keep))) {
    try {
      fs.rmSync(path.join(backupRoot, stale), { recursive: true, force: true });
      removed.push(stale);
    } catch {}
  }
  return removed;
}

function runWorkspaceBackup({
  db,
  logsDb,
  manager,
  logger = console,
  force = false,
} = {}) {
  if (String(process.env.NODE_ENV || '').toLowerCase() === 'test' && !force) {
    return { skipped: 'test' };
  }
  if (String(process.env.BACKUP_ENABLED || '1') !== '1' && !force) {
    return { skipped: 'disabled' };
  }

  const dataRoot = path.join(process.cwd(), 'data');
  const backupRoot = path.join(dataRoot, 'backups');
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 23);
  const target = path.join(backupRoot, `backup-${stamp}`);
  fs.mkdirSync(target, { recursive: true });

  const manifest = {
    created_at: Date.now(),
    created_at_iso: new Date().toISOString(),
    control: null,
    logs: null,
    sessions: {},
  };

  // Core DBs: snapshot straight from the live files (readonly connection +
  // VACUUM INTO = consistent with committed WAL state; live handles are not
  // needed and never blocked).
  manifest.control = backupDatabaseFile(
    path.join(dataRoot, 'control.sqlite'),
    path.join(target, 'control.sqlite'),
  );
  manifest.logs = backupDatabaseFile(
    path.join(dataRoot, 'logs.sqlite'),
    path.join(target, 'logs.sqlite'),
  );

  // Session dirs: auth material (must survive) + projection DB (best effort
  // under the size cap — creds alone are enough to re-connect the number).
  const maxSessionDbBytes = Math.max(
    16 * 1024 * 1024,
    (parseInt(process.env.BACKUP_SESSION_DB_MAX_MB || '512', 10) || 512) * 1024 * 1024,
  );
  let sessionIds = [];
  try {
    sessionIds = typeof manager?.listStoredSessionIds === 'function'
      ? (manager.listStoredSessionIds() || [])
      : [];
  } catch {}
  if (!sessionIds.length) {
    try {
      const sessionsRoot = path.join(dataRoot, 'sessions');
      if (fs.existsSync(sessionsRoot)) {
        sessionIds = fs.readdirSync(sessionsRoot, { withFileTypes: true })
          .filter((e) => e.isDirectory())
          .map((e) => e.name);
      }
    } catch {}
  }

  for (const sessionId of sessionIds) {
    const sessionDir = path.join(dataRoot, 'sessions', sessionId);
    if (!fs.existsSync(sessionDir)) continue;
    const entry = {};
    try {
      entry.auth = backupDirectoryTree(path.join(sessionDir, 'auth'), path.join(target, 'sessions', sessionId, 'auth'));
    } catch (err) {
      entry.auth = { ok: false, reason: err.message };
    }
    try {
      entry.sqlite = backupDatabaseFile(
        path.join(sessionDir, 'session.sqlite'),
        path.join(target, 'sessions', sessionId, 'session.sqlite'),
        { maxBytes: maxSessionDbBytes },
      );
    } catch (err) {
      entry.sqlite = { ok: false, reason: err.message };
    }
    manifest.sessions[sessionId] = entry;
  }

  try {
    fs.writeFileSync(path.join(target, 'manifest.json'), JSON.stringify(manifest, null, 2));
  } catch {}

  const keep = Math.max(1, parseInt(process.env.BACKUP_KEEP || '7', 10) || 7);
  const removed = rotateBackups(backupRoot, keep);

  const summary = {
    backup: path.basename(target),
    control: manifest.control?.ok,
    logs: manifest.logs?.ok,
    sessions: Object.keys(manifest.sessions).length,
    rotated_out: removed.length,
  };
  try {
    logger.info?.(`[Backup] workspace snapshot ${summary.backup} — control=${summary.control} logs=${summary.logs} sessions=${summary.sessions} rotated=${summary.rotated_out}`);
  } catch {}
  return summary;
}

module.exports = { runWorkspaceBackup };
