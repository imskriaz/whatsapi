const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');
const { compactSqliteDatabase, configureSqlite, getFragmentationRatio, openCachedReadonlyDatabase, closeCachedReadonlyDatabase } = require('./sqlite');
const { deleteAutomationFlowRelatedData } = require('./automation-cleanup');
const { runWorkspaceBackup } = require('./backup');
const { Worker } = require('worker_threads');

/* Run the workspace backup on a worker thread — the snapshot logic is
 * synchronous by design (VACUUM INTO + copies) and on a slow/throttled disk it
 * blocks the main event loop for minutes, freezing EVERY request (health
 * checks included). The worker needs no live handles: the backup opens its
 * own readonly connections and reads data/sessions directly. */
let backupWorkerBusy = false;
function runWorkspaceBackupAsync({ force = false, timeoutMs = 30 * 60 * 1000 } = {}) {
  if (backupWorkerBusy) return Promise.resolve({ skipped: 'already-running' });
  backupWorkerBusy = true;
  return new Promise((resolve) => {
    let settled = false;
    const done = (value) => { if (!settled) { settled = true; backupWorkerBusy = false; resolve(value); } };
    let worker;
    try {
      worker = new Worker(path.join(__dirname, 'backup-worker.js'), { workerData: { force } });
    } catch (err) {
      /* Worker threads unavailable — fall back to the inline (blocking) run.
       * No handles needed: the backup opens its own connections and reads
       * data/sessions from disk when no manager is given. */
      try { done({ ok: true, result: runWorkspaceBackup({ force }) }); }
      catch (err2) { done({ ok: false, error: err2.message }); }
      return;
    }
    const timer = setTimeout(() => { try { worker.terminate(); } catch {} done({ ok: false, error: 'backup worker timed out' }); }, timeoutMs);
    worker.on('message', (msg) => { clearTimeout(timer); done(msg); });
    worker.on('error', (err) => { clearTimeout(timer); done({ ok: false, error: err.message }); });
    worker.on('exit', (code) => { clearTimeout(timer); if (code !== 0) done({ ok: false, error: 'backup worker exited with ' + code }); });
  });
}

// Age-based retention for per-session message history (proj_messages).
// 0 = disabled (default): message history is kept until the operator purges
// or deletes the session. When enabled, messages older than the cutoff are
// deleted by the daily maintenance batch and orphaned media/info rows are
// swept — multi-GB session databases are the #1 disk-growth driver.
const MESSAGE_RETENTION_DAYS = parseInt(process.env.MESSAGE_RETENTION_DAYS || '0', 10) || 0;

function parseStoredUser(rawUser) {
  if (!rawUser) return null;
  if (typeof rawUser === 'object') return rawUser;
  try {
    return JSON.parse(rawUser);
  } catch {
    return null;
  }
}

function collectOwnedSessionIds(db, userId) {
  const targetId = String(userId || '').trim();
  if (!targetId) return [];
  const ids = new Set();
  try {
    const rows = db.prepare('SELECT session_id, user FROM sessions').all();
    for (const row of rows || []) {
      const ownerId = parseStoredUser(row?.user)?.id;
      if (ownerId != null && String(ownerId) === targetId && row?.session_id) {
        ids.add(String(row.session_id));
      }
    }
  } catch {}
  return [...ids];
}

function createMaintenanceRunner({
  db,
  logsDb,
  manager,
  processScheduledMessages,
  logger = console,
} = {}) {
  const globalDb = require('./db');

  function readIntervalMs(name, defaultMs, minMs) {
    const value = parseInt(process.env[name] || '', 10);
    return Number.isFinite(value) && value > 0 ? Math.max(minMs, value) : defaultMs;
  }

  function scheduleInterval(fn, delayMs) {
    const timer = setInterval(fn, delayMs);
    if (typeof timer.unref === 'function') timer.unref();
    return timer;
  }

  function scheduleTimeout(fn, delayMs) {
    const timer = setTimeout(fn, delayMs);
    if (typeof timer.unref === 'function') timer.unref();
    return timer;
  }

  function getNextScheduledMessageDelay(defaultMs, idleMs) {
    const now = Date.now();
    try {
      const row = db.prepare(`
        SELECT MIN(send_at) AS nextSendAt
          FROM scheduled_messages
         WHERE status = 'pending'
      `).get();
      const nextSendAt = Number(row?.nextSendAt || 0) || 0;
      if (!nextSendAt) return idleMs;
      return nextSendAt <= now ? 1000 : Math.min(idleMs, Math.max(1000, nextSendAt - now));
    } catch {
      return defaultMs;
    }
  }

  function runCleanupJobs() {
    const sessionDays = parseInt(process.env.SESSION_CLEANUP_DAYS || '30', 10);
    const userDays = parseInt(process.env.USER_CLEANUP_DAYS || '365', 10);
    const loginSessionDays = parseInt(process.env.LOGIN_SESSION_CLEANUP_DAYS || '30', 10);
    const maxActiveLoginSessions = Math.max(parseInt(process.env.LOGIN_SESSION_MAX_ACTIVE_PER_USER || '20', 10) || 20, 1);
    const scheduledMessageDays = parseInt(process.env.SCHEDULED_MESSAGE_CLEANUP_DAYS || '30', 10);
    const now = Date.now();

    if (sessionDays > 0) {
      const sessionCutoff = now - sessionDays * 24 * 60 * 60 * 1000;
      try {
        db.prepare(`UPDATE users SET active = 0 WHERE active = 1 AND last_active IS NOT NULL AND last_active < ? AND role = 'user'`).run(sessionCutoff);
      } catch (err) {
        logger.error?.('[Cleanup] Session cleanup error:', err.message);
      }
    }

    if (userDays > 0) {
      const userCutoff = now - userDays * 24 * 60 * 60 * 1000;
      try {
        // Hard-delete only plain users: a manually-deactivated admin or
        // moderator must not be silently erased after USER_CLEANUP_DAYS
        // (the deactivation UPDATE above only targets role = 'user').
        // Cascade FIRST: without this, the user's rows vanished but their
        // session dirs (Baileys creds + full message history) and push
        // subscriptions lived on as unattributed orphans forever.
        const doomed = db.prepare(
          'SELECT id FROM users WHERE active = 0 AND last_active IS NOT NULL AND last_active < ? AND role = \'user\''
        ).all(userCutoff);
        for (const { id } of doomed || []) {
          cascadeDeleteUserData(id);
        }
        db.prepare(`DELETE FROM users WHERE active = 0 AND last_active IS NOT NULL AND last_active < ? AND role = 'user'`).run(userCutoff);
      } catch (err) {
        logger.error?.('[Cleanup] User cleanup error:', err.message);
      }
    }

    try {
      db.prepare('DELETE FROM automation_pending_context WHERE expires_at IS NOT NULL AND expires_at < ?').run(now);
      const orphanFlows = db.prepare(`
        SELECT id
          FROM automation_flows
         WHERE NOT EXISTS (
           SELECT 1
             FROM sessions s
            WHERE s.session_id = automation_flows.session_id
         )
      `).all();
      const orphanFlowIds = (orphanFlows || []).map((row) => row.id);
      deleteAutomationFlowRelatedData({ db, logsDb, flowIds: orphanFlowIds });
      if (orphanFlowIds.length) {
        const placeholders = orphanFlowIds.map(() => '?').join(',');
        db.prepare(`DELETE FROM automation_flows WHERE id IN (${placeholders})`).run(...orphanFlowIds);
      }
      db.prepare(`
        DELETE FROM automation_pending_context
        WHERE flow_id != 0
          AND NOT EXISTS (
            SELECT 1
              FROM automation_flows f
             WHERE f.id = automation_pending_context.flow_id
          )
      `).run();
    } catch (err) {
      logger.error?.('[Cleanup] Pending automation context cleanup error:', err.message);
    }

    try {
      db.prepare('DELETE FROM magic_links WHERE expires_at IS NOT NULL AND expires_at < ?').run(now);
      db.prepare('DELETE FROM user_magic_links WHERE expires_at IS NOT NULL AND expires_at < ?').run(now);
      // session_links used to rely on lazy-only cleanup (next link creation
      // for the same session) — expired rows piled up for idle sessions.
      try { db.prepare('DELETE FROM session_links WHERE expires_at IS NOT NULL AND expires_at < ?').run(now); } catch {}
      db.prepare(`
        DELETE FROM session_resource_access
        WHERE principal_type = 'magic_link'
          AND principal_id NOT IN (SELECT token FROM magic_links)
      `).run();
    } catch (err) {
      logger.error?.('[Cleanup] Expired link cleanup error:', err.message);
    }

    if (loginSessionDays > 0) {
      const loginCutoff = now - loginSessionDays * 24 * 60 * 60 * 1000;
      try {
        db.prepare('DELETE FROM user_login_sessions WHERE is_active = 0 AND COALESCE(last_seen_at, created_at, 0) < ?').run(loginCutoff);
        const users = db.prepare('SELECT DISTINCT user_id FROM user_login_sessions WHERE is_active = 1').all();
        for (const row of users || []) {
          db.prepare(`
            UPDATE user_login_sessions
               SET is_active = 0
             WHERE user_id = ?
               AND is_active = 1
               AND id NOT IN (
                 SELECT id
                   FROM user_login_sessions
                  WHERE user_id = ?
                    AND is_active = 1
                  ORDER BY COALESCE(last_seen_at, created_at, 0) DESC, id DESC
                  LIMIT ?
               )
          `).run(row.user_id, row.user_id, maxActiveLoginSessions);
        }
      } catch (err) {
        logger.error?.('[Cleanup] Login session cleanup error:', err.message);
      }
    }

    if (scheduledMessageDays > 0) {
      const scheduledCutoff = now - scheduledMessageDays * 24 * 60 * 60 * 1000;
      try {
        db.prepare(`
          DELETE FROM scheduled_messages
          WHERE status IN ('sent', 'failed', 'cancelled')
            AND COALESCE(sent_at, send_at, created_at, 0) < ?
        `).run(scheduledCutoff);
      } catch (err) {
        logger.error?.('[Cleanup] Scheduled message cleanup error:', err.message);
      }
    }
  }

  function runLogRetention() {
    const maxRows = Math.max(parseInt(process.env.LOG_RETENTION_MAX_ROWS || '200', 10) || 200, 1);
    try {
      globalDb.pruneAllLogTables(logsDb, maxRows);
    } catch (err) {
      logger.error?.('[Cleanup] Log row retention error:', err.message);
    }

    const serverMaxDays = parseInt(process.env.LOG_RETENTION_DAYS || '30', 10);
    if (serverMaxDays <= 0) return;
    const globalCutoff = Date.now() - serverMaxDays * 24 * 60 * 60 * 1000;

    try {
      logsDb.prepare('DELETE FROM api_logs WHERE ts < ?').run(globalCutoff);
    } catch (err) {
      logger.error?.('[Cleanup] Log retention error:', err.message);
    }
    try {
      logsDb.prepare('DELETE FROM webhook_logs WHERE ts < ?').run(globalCutoff);
    } catch (err) {
      logger.error?.('[Cleanup] Webhook log retention error:', err.message);
    }
    try {
      logsDb.prepare('DELETE FROM automation_logs WHERE ts < ?').run(globalCutoff);
      logsDb.prepare('DELETE FROM automation_run_logs WHERE created_at < ?').run(globalCutoff);
    } catch (err) {
      logger.error?.('[Cleanup] Automation log retention error:', err.message);
    }

    try {
      const rows = db.prepare("SELECT u.api_key, up.value FROM users u JOIN user_pref up ON up.user_id = u.id AND up.key = 'log_retention_days' WHERE u.active = 1").all();
      for (const row of rows) {
        const userDays = parseInt(row.value, 10);
        if (!isNaN(userDays) && userDays > 0 && userDays < serverMaxDays) {
          const userCutoff = Date.now() - userDays * 24 * 60 * 60 * 1000;
          try {
            logsDb.prepare('DELETE FROM api_logs WHERE api_key = ? AND ts < ?').run(row.api_key, userCutoff);
          } catch {}
        }
      }
    } catch {}
  }

  // Cascade a hard-deleted user's owned storage: session control rows,
  // per-session dirs (Baileys creds + projections) and push subscriptions.
  // Called BEFORE the users-row DELETE so ownership matching still works.
  function cascadeDeleteUserData(userId) {
    const targetId = String(userId || '').trim();
    if (!targetId) return { sessions: 0 };
    const ownedSessionIds = collectOwnedSessionIds(db, targetId);
    let removed = 0;
    for (const sessionId of ownedSessionIds) {
      try {
        if (typeof manager?.sweepDeletedSessionArtifacts === 'function') {
          manager.sweepDeletedSessionArtifacts(sessionId);
        }
        removed += 1;
      } catch {}
    }
    try { db.prepare('DELETE FROM push_subscriptions WHERE user_id = ?').run(Number(targetId) || targetId); } catch {}
    try { db.prepare('DELETE FROM user_pref WHERE user_id = ?').run(Number(targetId) || targetId); } catch {}
    try { db.prepare('DELETE FROM session_permissions WHERE user_id = ?').run(Number(targetId) || targetId); } catch {}
    if (removed > 0) logger.info?.(`[Cleanup] Cascaded ${removed} session(s) for deleted user ${targetId}`);
    return { sessions: removed };
  }

  // Age-based retention sweep for per-session message history. Only runs when
  // MESSAGE_RETENTION_DAYS > 0. Frees disk by deleting old proj_messages rows
  // and orphaned media/info rows, then conditionally VACUUMs when the freed
  // space is a meaningful fraction of the file.
  function runMessageRetention() {
    if (!(MESSAGE_RETENTION_DAYS > 0)) return { enabled: false, sessions: 0, deleted: 0 };
    const cutoff = Date.now() - MESSAGE_RETENTION_DAYS * 24 * 60 * 60 * 1000;
    const sessionsRoot = path.join(process.cwd(), 'data', 'sessions');
    const stats = { enabled: true, days: MESSAGE_RETENTION_DAYS, sessions: 0, deleted: 0 };
    if (!fs.existsSync(sessionsRoot)) return stats;

    const entries = fs.readdirSync(sessionsRoot, { withFileTypes: true }).filter((entry) => entry.isDirectory());
    const retainNext = (index) => {
      if (index >= entries.length) {
        if (stats.deleted > 0) logger.info?.(`[Cleanup] Message retention removed ${stats.deleted} message(s) across ${stats.sessions} session(s)`);
        return;
      }
      const filePath = path.join(sessionsRoot, entries[index].name, 'session.sqlite');
      if (fs.existsSync(filePath)) {
        let sessionDb = null;
        try {
          // Cached readonly readers can make TRUNCATE checkpoints silently
          // no-op — drop the cache entry for this file first.
          closeCachedReadonlyDatabase(filePath);
          sessionDb = configureSqlite(new Database(filePath));
          const result = sessionDb.prepare('DELETE FROM proj_messages WHERE timestamp IS NOT NULL AND timestamp < ?').run(cutoff);
          const deleted = Number(result?.changes || 0) || 0;
          if (deleted > 0) {
            stats.sessions += 1;
            stats.deleted += deleted;
            sessionDb.prepare('DELETE FROM proj_message_media WHERE message_id NOT IN (SELECT message_id FROM proj_messages)').run();
            sessionDb.prepare('DELETE FROM proj_message_info WHERE message_id NOT IN (SELECT message_id FROM proj_messages)').run();
            sessionDb.prepare('DELETE FROM proj_poll_vote WHERE message_id NOT IN (SELECT message_id FROM proj_messages)').run();
            sessionDb.prepare('DELETE FROM proj_event_response WHERE message_id NOT IN (SELECT message_id FROM proj_messages)').run();
            compactSqliteDatabase(sessionDb, { vacuum: false, vacuumThreshold: 0.25 });
          }
        } catch (err) {
          logger.error?.('[Cleanup] Message retention error:', err.message);
        } finally {
          try { sessionDb?.close(); } catch {}
        }
      }
      setImmediate(() => retainNext(index + 1));
    };
    retainNext(0);
    return stats;
  }

  // Operator visibility: one JSON snapshot of every persistent storage
  // surface (DB files + WAL, per-session dirs, avatars) plus row counts and
  // page/freelist stats so growth is diagnosable without shell access.
  function collectStorageStats() {
    const dataDir = path.join(process.cwd(), 'data');
    const sessionsRoot = path.join(dataDir, 'sessions');
    const avatarDir = path.join(process.cwd(), 'public', 'media', 'avatars');

    const fileSize = (filePath) => {
      try {
        return { bytes: fs.statSync(filePath).size, path: filePath };
      } catch {
        return { bytes: 0, path: filePath };
      }
    };
    const dirSize = (dirPath) => {
      let total = 0;
      let files = 0;
      try {
        for (const entry of fs.readdirSync(dirPath, { withFileTypes: true }) || []) {
          const entryPath = path.join(dirPath, entry.name);
          if (entry.isDirectory()) {
            const nested = dirSize(entryPath);
            total += nested.bytes;
            files += nested.files;
          } else if (entry.isFile()) {
            try {
              total += fs.statSync(entryPath).size;
              files += 1;
            } catch {}
          }
        }
      } catch {}
      return { bytes: total, files };
    };

    const dbFileStats = (label, filePath, handle) => {
      const base = fileSize(filePath);
      const wal = fileSize(`${filePath}-wal`);
      const shm = fileSize(`${filePath}-shm`);
      const info = { label, ...base, walBytes: wal.bytes, shmBytes: shm.bytes };
      try {
        info.pageCount = Number(handle?.pragma?.('page_count', { simple: true })) || null;
        info.freelistPages = Number(handle?.pragma?.('freelist_count', { simple: true })) || null;
        info.pageSize = Number(handle?.pragma?.('page_size', { simple: true })) || null;
        if (info.pageCount && info.pageSize) {
          info.fragmentationRatio = info.freelistPages != null
            ? Number((info.freelistPages / info.pageCount).toFixed(4))
            : null;
        }
      } catch {}
      return info;
    };

    const databases = [
      dbFileStats('control', path.join(dataDir, 'control.sqlite'), db),
      dbFileStats('logs', path.join(dataDir, 'logs.sqlite'), logsDb),
    ];

    const logTableCounts = {};
    try {
      for (const table of ['api_logs', 'webhook_logs', 'automation_logs', 'automation_run_logs', 'action_logs']) {
        logTableCounts[table] = Number(logsDb.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get()?.n || 0);
      }
    } catch {}

    const sessions = [];
    let sessionsBytes = 0;
    try {
      if (fs.existsSync(sessionsRoot)) {
        for (const entry of fs.readdirSync(sessionsRoot, { withFileTypes: true }) || []) {
          if (!entry.isDirectory()) continue;
          const sessionDir = path.join(sessionsRoot, entry.name);
          const total = dirSize(sessionDir);
          const sqlitePath = path.join(sessionDir, 'session.sqlite');
          const sqlite = fileSize(sqlitePath);
          const wal = fileSize(`${sqlitePath}-wal`);
          const sessionEntry = {
            sessionId: entry.name,
            bytes: total.bytes,
            files: total.files,
            sqliteBytes: sqlite.bytes,
            walBytes: wal.bytes,
          };
          if (sqlite.bytes > 0) {
            let sessionDb = null;
            try {
              sessionDb = openCachedReadonlyDatabase(sqlitePath);
              const pageCount = Number(sessionDb.pragma('page_count', { simple: true })) || 0;
              const freelist = Number(sessionDb.pragma('freelist_count', { simple: true })) || 0;
              if (pageCount > 0) {
                sessionEntry.pageCount = pageCount;
                sessionEntry.freelistPages = freelist;
                sessionEntry.fragmentationRatio = Number((freelist / pageCount).toFixed(4));
              }
              try {
                sessionEntry.messages = Number(sessionDb.prepare('SELECT COUNT(*) AS n FROM proj_messages').get()?.n || 0);
              } catch {}
            } catch {}
          }
          sessions.push(sessionEntry);
          sessionsBytes += total.bytes;
        }
      }
    } catch {}

    const avatars = dirSize(avatarDir);
    const databaseBytes = databases.reduce((sum, entry) => sum + Number(entry.bytes || 0) + Number(entry.walBytes || 0) + Number(entry.shmBytes || 0), 0);

    // Backup snapshots (data/backups/) — existence, size and recency are the
    // operator's survival indicator after a host/platform restart.
    const backupsRoot = path.join(dataDir, 'backups');
    const backups = [];
    let backupsBytes = 0;
    try {
      if (fs.existsSync(backupsRoot)) {
        for (const entry of fs.readdirSync(backupsRoot, { withFileTypes: true }) || []) {
          if (!entry.isDirectory() || !entry.name.startsWith('backup-')) continue;
          const total = dirSize(path.join(backupsRoot, entry.name));
          backups.push({ name: entry.name, bytes: total.bytes, files: total.files });
          backupsBytes += total.bytes;
        }
        backups.sort((a, b) => String(b.name).localeCompare(String(a.name)));
      }
    } catch {}

    return {
      generatedAt: Date.now(),
      messageRetentionDays: MESSAGE_RETENTION_DAYS,
      totals: {
        bytes: databaseBytes + sessionsBytes + avatars.bytes + backupsBytes,
        databasesBytes: databaseBytes,
        sessionsBytes,
        avatarsBytes: avatars.bytes,
        backupsBytes,
        sessions: sessions.length,
      },
      databases,
      logTableCounts,
      sessions: sessions.sort((a, b) => b.bytes - a.bytes),
      avatars,
      backups: {
        root: backupsRoot,
        count: backups.length,
        latest: backups[0] || null,
        history: backups.slice(0, 12),
        intervalHours: Math.max(parseInt(process.env.BACKUP_INTERVAL_HOURS || '6', 10) || 6, 1),
        keep: Math.max(parseInt(process.env.BACKUP_KEEP || '7', 10) || 7, 1),
      },
    };
  }

  // ── Storage stats: cached + event-loop friendly ─────────────────────────────
  // collectStorageStats() above is fully synchronous: on throttled disks its
  // recursive statSync walk freezes ALL request handling for seconds. The
  // HTTP endpoint now serves a cached snapshot (see getStorageStats) and the
  // collection itself runs through this async mirror which yields to the
  // event loop between directory entries.
  const fsp = fs.promises;

  async function collectStorageStatsAsync() {
    const dataDir = path.join(process.cwd(), 'data');
    const sessionsRoot = path.join(dataDir, 'sessions');
    const avatarDir = path.join(process.cwd(), 'public', 'media', 'avatars');
    const budget = { ops: 0 };

    const breathe = async () => {
      budget.ops += 1;
      if (budget.ops % 12 === 0) await new Promise((resolve) => setImmediate(resolve));
    };

    const fileSize = async (filePath) => {
      try {
        return { bytes: (await fsp.stat(filePath)).size, path: filePath };
      } catch {
        return { bytes: 0, path: filePath };
      }
    };

    const dirSize = async (dirPath) => {
      let total = 0;
      let files = 0;
      try {
        const entries = await fsp.readdir(dirPath, { withFileTypes: true });
        for (const entry of entries || []) {
          const entryPath = path.join(dirPath, entry.name);
          if (entry.isDirectory()) {
            const nested = await dirSize(entryPath);
            total += nested.bytes;
            files += nested.files;
          } else if (entry.isFile()) {
            try {
              total += (await fsp.stat(entryPath)).size;
              files += 1;
            } catch {}
          }
          await breathe();
        }
      } catch {}
      return { bytes: total, files };
    };

    const dbFileStats = async (label, filePath, handle) => {
      const base = await fileSize(filePath);
      const wal = await fileSize(`${filePath}-wal`);
      const shm = await fileSize(`${filePath}-shm`);
      const info = { label, ...base, walBytes: wal.bytes, shmBytes: shm.bytes };
      try {
        info.pageCount = Number(handle?.pragma?.('page_count', { simple: true })) || null;
        info.freelistPages = Number(handle?.pragma?.('freelist_count', { simple: true })) || null;
        info.pageSize = Number(handle?.pragma?.('page_size', { simple: true })) || null;
        if (info.pageCount && info.pageSize) {
          info.fragmentationRatio = info.freelistPages != null
            ? Number((info.freelistPages / info.pageCount).toFixed(4))
            : null;
        }
      } catch {}
      return info;
    };

    const databases = [
      await dbFileStats('control', path.join(dataDir, 'control.sqlite'), db),
      await dbFileStats('logs', path.join(dataDir, 'logs.sqlite'), logsDb),
    ];

    const logTableCounts = {};
    try {
      for (const table of ['api_logs', 'webhook_logs', 'automation_logs', 'automation_run_logs', 'action_logs']) {
        logTableCounts[table] = Number(logsDb.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get()?.n || 0);
      }
    } catch {}

    const sessions = [];
    let sessionsBytes = 0;
    try {
      let sessionEntries = [];
      try {
        sessionEntries = (await fsp.readdir(sessionsRoot, { withFileTypes: true })) || [];
      } catch {}
      for (const entry of sessionEntries) {
        if (!entry.isDirectory()) continue;
        const sessionDir = path.join(sessionsRoot, entry.name);
        const total = await dirSize(sessionDir);
        const sqlitePath = path.join(sessionDir, 'session.sqlite');
        const sqlite = await fileSize(sqlitePath);
        const wal = await fileSize(`${sqlitePath}-wal`);
        const sessionEntry = {
          sessionId: entry.name,
          bytes: total.bytes,
          files: total.files,
          sqliteBytes: sqlite.bytes,
          walBytes: wal.bytes,
        };
        if (sqlite.bytes > 0) {
          try {
            const sessionDb = openCachedReadonlyDatabase(sqlitePath);
            const pageCount = Number(sessionDb.pragma('page_count', { simple: true })) || 0;
            const freelist = Number(sessionDb.pragma('freelist_count', { simple: true })) || 0;
            if (pageCount > 0) {
              sessionEntry.pageCount = pageCount;
              sessionEntry.freelistPages = freelist;
              sessionEntry.fragmentationRatio = Number((freelist / pageCount).toFixed(4));
            }
            try {
              sessionEntry.messages = Number(sessionDb.prepare('SELECT COUNT(*) AS n FROM proj_messages').get()?.n || 0);
            } catch {}
          } catch {}
        }
        sessions.push(sessionEntry);
        sessionsBytes += total.bytes;
        await breathe();
      }
    } catch {}

    const avatars = await dirSize(avatarDir);
    const databaseBytes = databases.reduce((sum, entry) => sum + Number(entry.bytes || 0) + Number(entry.walBytes || 0) + Number(entry.shmBytes || 0), 0);

    const backupsRoot = path.join(dataDir, 'backups');
    const backups = [];
    let backupsBytes = 0;
    try {
      let backupEntries = [];
      try {
        backupEntries = (await fsp.readdir(backupsRoot, { withFileTypes: true })) || [];
      } catch {}
      for (const entry of backupEntries) {
        if (!entry.isDirectory() || !entry.name.startsWith('backup-')) continue;
        const total = await dirSize(path.join(backupsRoot, entry.name));
        backups.push({ name: entry.name, bytes: total.bytes, files: total.files });
        backupsBytes += total.bytes;
        await breathe();
      }
      backups.sort((a, b) => String(b.name).localeCompare(String(a.name)));
    } catch {}

    return {
      generatedAt: Date.now(),
      messageRetentionDays: MESSAGE_RETENTION_DAYS,
      totals: {
        bytes: databaseBytes + sessionsBytes + avatars.bytes + backupsBytes,
        databasesBytes: databaseBytes,
        sessionsBytes,
        avatarsBytes: avatars.bytes,
        backupsBytes,
        sessions: sessions.length,
      },
      databases,
      logTableCounts,
      sessions: sessions.sort((a, b) => b.bytes - a.bytes),
      avatars,
      backups: {
        root: backupsRoot,
        count: backups.length,
        latest: backups[0] || null,
        history: backups.slice(0, 12),
        intervalHours: Math.max(parseInt(process.env.BACKUP_INTERVAL_HOURS || '6', 10) || 6, 1),
        keep: Math.max(parseInt(process.env.BACKUP_KEEP || '7', 10) || 7, 1),
      },
    };
  }

  // Cache in front of the collector: fresh snapshots are served instantly,
  // stale ones are served immediately while a background refresh runs. Only
  // a cold start (no snapshot at all) can cost real time, capped by maxWaitMs.
  const STORAGE_STATS_TTL_MS = 2 * 60 * 1000;
  const storageStats = { data: null, at: 0, refreshing: null };

  function refreshStorageStats() {
    if (storageStats.refreshing) return storageStats.refreshing;
    storageStats.refreshing = (async () => {
      try {
        storageStats.data = await collectStorageStatsAsync();
        storageStats.at = Date.now();
      } finally {
        storageStats.refreshing = null;
      }
      return storageStats.data;
    })();
    storageStats.refreshing.catch(() => {});
    return storageStats.refreshing;
  }

  async function getStorageStats({ maxWaitMs = 2500 } = {}) {
    if (storageStats.data && Date.now() - storageStats.at < STORAGE_STATS_TTL_MS) {
      return { data: storageStats.data, computing: false, generatedAt: storageStats.at };
    }
    if (!storageStats.data) {
      const refresh = refreshStorageStats();
      await Promise.race([
        refresh,
        new Promise((resolve) => {
          const timer = setTimeout(resolve, maxWaitMs);
          if (typeof timer.unref === 'function') timer.unref();
        }),
      ]);
      if (storageStats.data) return { data: storageStats.data, computing: false, generatedAt: storageStats.at };
      return { data: null, computing: true, generatedAt: 0 };
    }
    const stale = storageStats.data;
    const generatedAt = storageStats.at;
    refreshStorageStats().catch(() => {});
    return { data: stale, computing: false, stale: true, generatedAt };
  }

  // Manual maintenance actions (backup/compact/vacuum/cleanup) change the disk
  // footprint immediately — schedule a cache refresh so operators see the
  // new numbers without waiting for the TTL to lapse.
  function scheduleStorageStatsRefresh(delayMs = 1500) {
    const timer = setTimeout(() => { refreshStorageStats().catch(() => {}); }, delayMs);
    if (typeof timer.unref === 'function') timer.unref();
  }

  // Manual maintenance actions exposed to super admins via
  // POST /api/admin/maintenance — the runner was previously unreachable
  // over HTTP (boot-only), leaving operators no way to trigger compaction.
  function runMaintenanceAction(action) {
    const result = runMaintenanceActionInner(action);
    if (result && result.error == null) {
      // Every action above rewrites disk state — refresh the cached storage
      // snapshot a beat later so the operator sees the new numbers.
      scheduleStorageStatsRefresh();
    }
    return result;
  }

  function runMaintenanceActionInner(action) {
    switch (String(action || '').trim().toLowerCase()) {
      case 'backup': {
        /* Off-thread (see runWorkspaceBackupAsync) — the HTTP call returns
           immediately; the storage snapshot refreshes itself when done. */
        runWorkspaceBackupAsync({ force: true }).then((r) => {
          logger.log?.('[Backup] manual snapshot:', r?.ok ? (r.result?.backup || 'done') : ('failed: ' + r.error));
          scheduleStorageStatsRefresh();
        });
        return { action: 'backup', queued: true, note: 'Snapshot running in the background — the Storage view refreshes when it lands.' };
      }
      case 'checkpoint': {
        const results = {};
        try { results.control = db.pragma('wal_checkpoint(TRUNCATE)'); } catch (err) { results.control = err.message; }
        try { results.logs = logsDb.pragma('wal_checkpoint(TRUNCATE)'); } catch (err) { results.logs = err.message; }
        return { action: 'checkpoint', results };
      }
      case 'compact':
        runDatabaseCompaction({ vacuum: false, vacuumThreshold: 0.25 });
        return { action: 'compact', started: true, note: 'Session DB compaction runs asynchronously (yielded per file)' };
      case 'vacuum':
        runDatabaseCompaction({ vacuum: true });
        return { action: 'vacuum', started: true, note: 'VACUUM can block briefly on large databases' };
      case 'cleanup': {
        runCleanupJobs();
        runLogRetention();
        runMediaCleanup();
        cleanupEmptyUnauthenticatedSessions();
        cleanupOrphanSessionStorage();
        runMessageRetention();
        return { action: 'cleanup', started: true };
      }
      case 'retention':
        return { action: 'retention', ...(runMessageRetention() || {}) };
      default:
        return null;
    }
  }

  function compactSessionDatabases({ vacuum = false, vacuumThreshold = null } = {}) {
    const sessionsRoot = path.join(process.cwd(), 'data', 'sessions');
    if (!fs.existsSync(sessionsRoot)) return { checked: 0, compacted: 0 };
    const entries = fs.readdirSync(sessionsRoot, { withFileTypes: true }).filter((entry) => entry.isDirectory());
    const stats = { checked: 0, compacted: 0 };
    // Yield to the event loop between files: opening + checkpointing every
    // session DB synchronously stalls all request handling for seconds on
    // fleets with many sessions (this also runs on the 24h interval while
    // serving traffic).
    const compactNext = (index) => {
      if (index >= entries.length) {
        logger.info?.(`[Cleanup] Session DB compaction done: ${stats.compacted}/${stats.checked} compacted`);
        return;
      }
      const entry = entries[index];
      const filePath = path.join(sessionsRoot, entry.name, 'session.sqlite');
      if (!fs.existsSync(filePath)) {
        setImmediate(() => compactNext(index + 1));
        return;
      }
      stats.checked += 1;
      let sessionDb = null;
      try {
        // Drop any cached readonly handle for this file first: a live reader
        // makes wal_checkpoint(TRUNCATE) silently return busy (no-op).
        closeCachedReadonlyDatabase(filePath);
        sessionDb = configureSqlite(new Database(filePath));
        if (compactSqliteDatabase(sessionDb, { vacuum, vacuumThreshold })) stats.compacted += 1;
      } catch (err) {
        logger.error?.('[Cleanup] Session DB compaction error:', err.message);
      } finally {
        try { sessionDb?.close(); } catch {}
      }
      setImmediate(() => compactNext(index + 1));
    };
    compactNext(0);
    return { checked: entries.length, compacted: stats.compacted };
  }

  function cleanupEmptyUnauthenticatedSessions() {
    try {
      if (manager && typeof manager.purgeEmptyUnauthenticatedSessions === 'function') {
        manager.purgeEmptyUnauthenticatedSessions();
      }
    } catch (err) {
      logger.error?.('[Cleanup] Empty session cleanup error:', err.message);
    }
  }

  // Remove stray artifacts under data/ that no longer belong to any session:
  // legacy `tmp-auth*` scratch dirs and orphan session dirs that exist neither
  // in the control DB nor in manager state (e.g. leftovers from crashes or
  // deletions in older versions). Runs with the daily cleanup batch.
  function cleanupOrphanSessionStorage() {
    try {
      const dataRoot = path.join(process.cwd(), 'data');
      const sessionsRoot = path.join(dataRoot, 'sessions');
      let removed = 0;

      // 1) Legacy tmp-auth scratch directories.
      try {
        for (const entry of fs.readdirSync(dataRoot, { withFileTypes: true }) || []) {
          if (!entry.isDirectory()) continue;
          if (!/^tmp-auth/.test(String(entry.name || ''))) continue;
          const dirPath = path.join(dataRoot, entry.name);
          try {
            const stat = fs.statSync(dirPath);
            // Only remove stale ones (>1 day old) to avoid racing active use.
            if (Date.now() - stat.mtimeMs > 24 * 60 * 60 * 1000) {
              fs.rmSync(dirPath, { recursive: true, force: true });
              removed += 1;
            }
          } catch {}
        }
      } catch {}

      // 2) Orphan session directories (no control-DB row and no known summary).
      try {
        if (manager && typeof manager.listKnownSessionIds === 'function') {
          const known = new Set(manager.listKnownSessionIds());
          for (const entry of fs.readdirSync(sessionsRoot, { withFileTypes: true }) || []) {
            if (!entry.isDirectory()) continue;
            const sessionId = String(entry.name || '').trim();
            if (!sessionId || known.has(sessionId)) continue;
            if (/^tmp_/.test(sessionId)) continue; // internal scratch sessions
            const dirPath = path.join(sessionsRoot, sessionId);
            try {
              const stat = fs.statSync(dirPath);
              if (Date.now() - stat.mtimeMs > 24 * 60 * 60 * 1000) {
                fs.rmSync(dirPath, { recursive: true, force: true });
                removed += 1;
                logger.info?.(`[Cleanup] Removed orphan session storage: ${sessionId}`);
              }
            } catch {}
          }
        }
      } catch {}

      if (removed > 0) logger.info?.(`[Cleanup] Removed ${removed} orphan storage dir(s)`);
    } catch (err) {
      logger.error?.('[Cleanup] Orphan storage cleanup error:', err.message);
    }
  }

  function runDatabaseCompaction({ vacuum = false, vacuumThreshold = null } = {}) {
    try {
      compactSqliteDatabase(db, { vacuum, vacuumThreshold });
    } catch (err) {
      logger.error?.('[Cleanup] Control DB compaction error:', err.message);
    }
    try {
      compactSqliteDatabase(logsDb, { vacuum, vacuumThreshold });
    } catch (err) {
      logger.error?.('[Cleanup] Logs DB compaction error:', err.message);
    }
    return compactSessionDatabases({ vacuum, vacuumThreshold });
  }

  function runMediaCleanup() {
    const mediaDays = parseInt(process.env.MEDIA_CLEANUP_DAYS || '30', 10);
    if (mediaDays <= 0) return;
    const cutoff = Date.now() - mediaDays * 24 * 60 * 60 * 1000;
    // Uploaded media is served inline (base64) — the on-disk media family is
    // dashboard avatars under public/media/avatars. Clean stale files that are
    // no longer referenced by any user row.
    const avatarDir = path.join(process.cwd(), 'public', 'media', 'avatars');
    try {
      if (fs.existsSync(avatarDir)) {
        const referenced = new Set(
          (db.prepare('SELECT avatar FROM users WHERE avatar IS NOT NULL').all() || [])
            .map((row) => path.basename(String(row.avatar || '')))
            .filter(Boolean)
        );
        for (const entry of fs.readdirSync(avatarDir, { withFileTypes: true })) {
          if (!entry.isFile()) continue;
          if (referenced.has(entry.name)) continue;
          const filePath = path.join(avatarDir, entry.name);
          try {
            const stat = fs.statSync(filePath);
            if (stat.mtimeMs < cutoff) {
              fs.unlinkSync(filePath);
            }
          } catch {}
        }
      }
    } catch (err) {
      logger.error?.('[Cleanup] Media cleanup error:', err.message);
    }
  }

  function openSessionProjectionDb(sessionId) {
    const sqlitePath = path.join(process.cwd(), 'data', 'sessions', String(sessionId || ''), 'session.sqlite');
    if (!fs.existsSync(sqlitePath)) return null;
    try {
      return openCachedReadonlyDatabase(sqlitePath);
    } catch {
      return null;
    }
  }

  async function runAutoArchive() {
    try {
      const prefs = db.prepare("SELECT up.user_id, up.value, u.api_key FROM user_pref up JOIN users u ON u.id = up.user_id WHERE up.key = 'auto_archive_days' AND u.active = 1").all();
      if (!prefs.length) return;
      const allSessions = manager.getAllSessions();
      for (const pref of prefs) {
        const days = parseInt(pref.value, 10);
        if (!days || days <= 0) continue;
        // proj_chats.last_message_ts is stored in milliseconds.
        const cutoffMs = Date.now() - days * 24 * 60 * 60 * 1000;
        const userSessions = allSessions.filter((session) => {
          if (!session.user) return false;
          return session.user.id == pref.user_id || session.user.apiKey === pref.api_key;
        });
        for (const session of userSessions) {
          if (session.connectionStatus !== 'connected') continue;
          try {
            // Chat staleness lives in the per-session projection DB, not the
            // control DB (which has no `messages` table).
            const sessionDb = openSessionProjectionDb(session.sessionId);
            if (!sessionDb) continue;
            const staleChats = sessionDb.prepare(`
              SELECT chat_id AS jid FROM proj_chats
              WHERE archived = 0
                AND last_message_ts IS NOT NULL
                AND last_message_ts < ?
            `).all(cutoffMs);
            for (const { jid } of staleChats) {
              if (!jid || !jid.includes('@')) continue;
              try {
                const runtime = manager.getSession(session.sessionId);
                if (runtime?.connectionStatus === 'connected') {
                  await runtime.archiveChat(jid, true);
                }
              } catch {}
            }
          } catch {}
        }
      }
    } catch (err) {
      logger.error?.('[AutoArchive] Error:', err.message);
    }
  }

  function start() {
    const scheduledMessagesIntervalMs = readIntervalMs('SCHEDULED_MESSAGES_INTERVAL_MS', 30000, 5000);
    const scheduledMessagesIdleIntervalMs = readIntervalMs('SCHEDULED_MESSAGES_IDLE_INTERVAL_MS', 5 * 60 * 1000, scheduledMessagesIntervalMs);
    const idlePruneIntervalMs = readIntervalMs('IDLE_PRUNE_INTERVAL_MS', 2 * 60 * 1000, 30000);

    runCleanupJobs();
    runLogRetention();
    runMediaCleanup();
    cleanupEmptyUnauthenticatedSessions();
    cleanupOrphanSessionStorage();
    runMessageRetention();
    runDatabaseCompaction({ vacuum: false, vacuumThreshold: 0.25 });
    scheduleInterval(() => {
      runCleanupJobs();
      runLogRetention();
      runMediaCleanup();
      cleanupEmptyUnauthenticatedSessions();
      cleanupOrphanSessionStorage();
      runMessageRetention();
      runDatabaseCompaction({ vacuum: false, vacuumThreshold: 0.25 });
    }, 24 * 60 * 60 * 1000);

    // Hourly passive WAL checkpoint for the always-open control/logs DBs:
    // keeps -wal small between the daily TRUNCATE passes without blocking.
    scheduleInterval(() => {
      try { db.pragma('wal_checkpoint(PASSIVE)'); } catch {}
      try { logsDb.pragma('wal_checkpoint(PASSIVE)'); } catch {}
    }, 60 * 60 * 1000);

    scheduleTimeout(() => {
      runAutoArchive();
      scheduleInterval(runAutoArchive, 24 * 60 * 60 * 1000);
    }, 60 * 60 * 1000);

    // Workspace survival backups: snapshot control/logs DBs + every session's
    // auth material and projection DB into data/backups/ shortly after boot
    // (once initial connect/backfill settles) and then on a fixed interval.
    // Restores recover from platform restarts that re-provision data/sessions.
    const backupIntervalMs = readIntervalMs('BACKUP_INTERVAL_HOURS', 6, 1) * 60 * 60 * 1000;
    scheduleTimeout(() => {
      runWorkspaceBackupAsync().then((r) => {
        if (!r?.ok) logger.error?.('[Backup] boot snapshot failed:', r?.error || 'unknown');
      });
      scheduleInterval(() => {
        runWorkspaceBackupAsync().then((r) => {
          if (!r?.ok) logger.error?.('[Backup] scheduled snapshot failed:', r?.error || 'unknown');
        });
      }, backupIntervalMs);
    }, Math.max(Number(process.env.BACKUP_BOOT_DELAY_MS || 120000) || 120000, 30000));

    const runScheduledMessagesLoop = async () => {
      let delayMs = scheduledMessagesIntervalMs;
      try {
        const result = await processScheduledMessages({ db, manager });
        delayMs = result?.processed > 0
          ? 1000
          : getNextScheduledMessageDelay(scheduledMessagesIntervalMs, scheduledMessagesIdleIntervalMs);
      } catch (err) {
        // A persistently failing loop used to be swallowed silently, which
        // quietly stopped ALL scheduled messages. Log it (rate-limited by the
        // loop cadence itself).
        logger.error?.('[Scheduled] Message processing error:', err?.message || String(err));
      }
      scheduleTimeout(runScheduledMessagesLoop, delayMs);
    };
    scheduleTimeout(runScheduledMessagesLoop, 1000);

    scheduleInterval(() => {
      try {
        manager.pruneIdleSessions();
      } catch {}
    }, idlePruneIntervalMs);

    // Storage snapshot warmup: collect once shortly after boot and refresh
    // every 5 minutes so GET /api/admin/storage is always served from the
    // in-memory cache — the cold synchronous walk used to freeze all
    // request handling for ~6s on throttled disks.
    scheduleTimeout(() => { refreshStorageStats().catch(() => {}); }, 15000);
    scheduleInterval(() => { refreshStorageStats().catch(() => {}); }, 5 * 60 * 1000);
  }

  return {
    runCleanupJobs,
    runLogRetention,
    runDatabaseCompaction,
    compactSessionDatabases,
    cleanupEmptyUnauthenticatedSessions,
    runMediaCleanup,
    runAutoArchive,
    runMessageRetention,
    collectStorageStats,
    collectStorageStatsAsync,
    refreshStorageStats,
    getStorageStats,
    runMaintenanceAction,
    start,
  };
}

module.exports = {
  createMaintenanceRunner,
};
