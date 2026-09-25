let mainDb = null;
let logsDb = null;
const loginSessionIdCache = new Map();
const LOGIN_SESSION_CACHE_IDLE_MS = Math.max(Number(process.env.LOGIN_SESSION_CACHE_IDLE_MS || 300000) || 300000, 30000);
const LOGIN_SESSION_CACHE_MAX = Math.max(Number(process.env.LOGIN_SESSION_CACHE_MAX || 256) || 256, 32);
const LOG_RETENTION_MAX_ROWS = Math.max(Number(process.env.LOG_RETENTION_MAX_ROWS || 200) || 200, 1);
const LOG_TABLES = new Set(['api_logs', 'webhook_logs', 'automation_logs', 'automation_run_logs', 'action_logs']);

function trimLoginSessionIdCache(now = Date.now(), preserveToken = '') {
  for (const [token, entry] of loginSessionIdCache.entries()) {
    if (token === preserveToken) continue;
    if (!entry || (now - Number(entry.lastUsedAt || 0)) >= LOGIN_SESSION_CACHE_IDLE_MS) {
      loginSessionIdCache.delete(token);
    }
  }

  while (loginSessionIdCache.size > LOGIN_SESSION_CACHE_MAX) {
    const oldest = [...loginSessionIdCache.entries()]
      .filter(([token]) => token !== preserveToken)
      .sort((a, b) => Number(a[1]?.lastUsedAt || 0) - Number(b[1]?.lastUsedAt || 0))[0];
    if (!oldest) break;
    loginSessionIdCache.delete(oldest[0]);
  }
}

function setDb(db) {
  mainDb = db || null;
}

function getDb() {
  return mainDb;
}

function setLogsDb(db) {
  logsDb = db || null;
}

function getLogsDb() {
  return logsDb || mainDb;
}

function safeJson(value) {
  if (value == null) return null;
  try {
    return JSON.stringify(value);
  } catch {
    return null;
  }
}

function resolveLoginSessionId(req) {
  if (req?.loginSessionId) return req.loginSessionId;

  const db = getDb();
  if (!db) return null;
  const token = String(req?.headers?.['x-session-token'] || req?.headers?.['x-user-token'] || '').trim();
  if (!token) return null;

  const now = Date.now();
  const cached = loginSessionIdCache.get(token);
  if (cached?.id) {
    cached.lastUsedAt = now;
    trimLoginSessionIdCache(now, token);
    return cached.id;
  }

  try {
    const row = db
      .prepare('SELECT id FROM user_login_sessions WHERE token = ? AND is_active = 1 LIMIT 1')
      .get(token);
    if (!row?.id) {
      loginSessionIdCache.delete(token);
      return null;
    }
    loginSessionIdCache.set(token, { id: row.id, lastUsedAt: now });
    trimLoginSessionIdCache(now, token);
    return row.id;
  } catch {
    loginSessionIdCache.delete(token);
    return null;
  }
}

function pruneLogTable(db, tableName, maxRows = LOG_RETENTION_MAX_ROWS, options = {}) {
  if (!db || !LOG_TABLES.has(String(tableName || ''))) return;
  const key = String(tableName || '');
  if (!options.immediate) {
    // Hot-path callers (after every INSERT) previously ran the full anti-join
    // DELETE synchronously per request. Prune probabilistically instead: the
    // table drifts at most LOG_PRUNE_INTERVAL inserts past the cap between
    // cuts, while the maintenance runner still prunes deterministically.
    logInsertCounter.set(key, (logInsertCounter.get(key) || 0) + 1);
    if ((logInsertCounter.get(key) % LOG_PRUNE_INTERVAL) !== 0) return;
  }
  const keep = Math.max(Number(maxRows || LOG_RETENTION_MAX_ROWS) || LOG_RETENTION_MAX_ROWS, 1);
  try {
    db.prepare(`DELETE FROM ${key} WHERE id NOT IN (SELECT id FROM ${key} ORDER BY id DESC LIMIT ?)`).run(keep);
  } catch {
    // Retention must never fail the request path.
  }
}

const logInsertCounter = new Map();
const LOG_PRUNE_INTERVAL = 64;

function pruneAllLogTables(db, maxRows = LOG_RETENTION_MAX_ROWS) {
  if (!db) return;
  for (const tableName of LOG_TABLES) pruneLogTable(db, tableName, maxRows, { immediate: true });
}

function logAction(userId, username, action, detail, req) {
  const db = getLogsDb();
  if (!db || !action) return;

  try {
    db.prepare(
      `INSERT INTO action_logs (ts, user_id, username, action, detail, ip, login_session_id)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(
      Date.now(),
      userId || null,
      username || null,
      String(action),
      safeJson(detail),
      req?.ip || req?.headers?.['x-forwarded-for'] || req?.connection?.remoteAddress || null,
      resolveLoginSessionId(req)
    );
    pruneLogTable(db, 'action_logs');
  } catch {
    // Logging must never fail the request path.
  }
}

module.exports = {
  setDb,
  getDb,
  setLogsDb,
  getLogsDb,
  resolveLoginSessionId,
  logAction,
  pruneLogTable,
  pruneAllLogTables,
  safeJson,
};
