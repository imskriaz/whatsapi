const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');
const { compactSqliteDatabase, configureSqlite } = require('./sqlite');
const { deleteAutomationFlowRelatedData } = require('./automation-cleanup');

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
        db.prepare(`DELETE FROM users WHERE active = 0 AND last_active IS NOT NULL AND last_active < ?`).run(userCutoff);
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

  function compactSessionDatabases({ vacuum = false } = {}) {
    const sessionsRoot = path.join(process.cwd(), 'data', 'sessions');
    if (!fs.existsSync(sessionsRoot)) return { checked: 0, compacted: 0 };
    let checked = 0;
    let compacted = 0;
    for (const entry of fs.readdirSync(sessionsRoot, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const filePath = path.join(sessionsRoot, entry.name, 'session.sqlite');
      if (!fs.existsSync(filePath)) continue;
      checked += 1;
      let sessionDb = null;
      try {
        sessionDb = configureSqlite(new Database(filePath));
        if (compactSqliteDatabase(sessionDb, { vacuum })) compacted += 1;
      } catch (err) {
        logger.error?.('[Cleanup] Session DB compaction error:', err.message);
      } finally {
        try { sessionDb?.close(); } catch {}
      }
    }
    return { checked, compacted };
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

  function runDatabaseCompaction({ vacuum = false } = {}) {
    try {
      compactSqliteDatabase(db, { vacuum });
    } catch (err) {
      logger.error?.('[Cleanup] Control DB compaction error:', err.message);
    }
    try {
      compactSqliteDatabase(logsDb, { vacuum });
    } catch (err) {
      logger.error?.('[Cleanup] Logs DB compaction error:', err.message);
    }
    return compactSessionDatabases({ vacuum });
  }

  function runMediaCleanup() {
    const mediaDays = parseInt(process.env.MEDIA_CLEANUP_DAYS || '30', 10);
    if (mediaDays <= 0) return;
    const cutoff = Date.now() - mediaDays * 24 * 60 * 60 * 1000;
    try {
      db.prepare(`DELETE FROM media_files WHERE (open_date IS NULL) AND (created_date IS NOT NULL) AND (created_date < ?)`).run(cutoff);
    } catch (err) {
      if (err.message && !err.message.includes('no such table')) {
        logger.error?.('[Cleanup] Media cleanup error:', err.message);
      }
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
        const cutoffTs = Math.floor((Date.now() - days * 24 * 60 * 60 * 1000) / 1000);
        const userSessions = allSessions.filter((session) => {
          if (!session.user) return false;
          return session.user.id == pref.user_id || session.user.apiKey === pref.api_key;
        });
        for (const session of userSessions) {
          if (session.connectionStatus !== 'connected') continue;
          try {
            const staleChats = db.prepare(`
              SELECT DISTINCT jid FROM messages
              WHERE session_id = ? AND timestamp < ?
              AND jid NOT IN (SELECT jid FROM messages WHERE session_id = ? AND timestamp >= ?)
            `).all(session.sessionId, cutoffTs, session.sessionId, cutoffTs);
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
    runDatabaseCompaction({ vacuum: false });
    scheduleInterval(() => {
      runCleanupJobs();
      runLogRetention();
      runMediaCleanup();
      cleanupEmptyUnauthenticatedSessions();
      runDatabaseCompaction({ vacuum: false });
    }, 24 * 60 * 60 * 1000);

    scheduleTimeout(() => {
      runAutoArchive();
      scheduleInterval(runAutoArchive, 24 * 60 * 60 * 1000);
    }, 60 * 60 * 1000);

    const runScheduledMessagesLoop = async () => {
      let delayMs = scheduledMessagesIntervalMs;
      try {
        const result = await processScheduledMessages({ db, manager });
        delayMs = result?.processed > 0
          ? 1000
          : getNextScheduledMessageDelay(scheduledMessagesIntervalMs, scheduledMessagesIdleIntervalMs);
      } catch {}
      scheduleTimeout(runScheduledMessagesLoop, delayMs);
    };
    scheduleTimeout(runScheduledMessagesLoop, 1000);

    scheduleInterval(() => {
      try {
        manager.pruneIdleSessions();
      } catch {}
    }, idlePruneIntervalMs);
  }

  return {
    runCleanupJobs,
    runLogRetention,
    runDatabaseCompaction,
    compactSessionDatabases,
    cleanupEmptyUnauthenticatedSessions,
    runMediaCleanup,
    runAutoArchive,
    start,
  };
}

module.exports = {
  createMaintenanceRunner,
};
