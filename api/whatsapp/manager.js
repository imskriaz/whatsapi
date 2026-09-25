const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');
const globalDb = require('../core/db');
const wsManager = require('./socket');
const { deleteAutomationFlowsBySession } = require('../core/automation-cleanup');
const { closeCachedReadonlyDatabase, compactSqliteDatabase, configureSqlite, openCachedReadonlyDatabase } = require('../core/sqlite');
const SessionRuntime = require('./runtime');
const { phoneDigits } = require('./runtime-util');
const SESSION_RUNTIME_IDLE_MS = Math.max(Number(process.env.SESSION_RUNTIME_IDLE_MS || 10 * 60 * 1000) || (10 * 60 * 1000), 60000);
const SESSION_KEEPALIVE_INTERVAL_MS = Math.max(Number(process.env.SESSION_KEEPALIVE_INTERVAL_MS || 30000) || 30000, 10000);
const SESSION_KEEPALIVE_CONNECT_BATCH_SIZE = Math.max(Number(process.env.SESSION_KEEPALIVE_CONNECT_BATCH_SIZE || 10) || 10, 1);
// ── Eco mode (hibernate-on-idle) ─────────────────────────────────────────────
// Essential-only runtime: connected-but-idle sessions are gently parked
// (socket closed, creds kept on disk) and wake on the next API access.
// WhatsApp servers queue messages for offline linked devices, so nothing is
// lost — delivery resumes on wake. Sessions with background obligations
// (webhooks, automation, scheduled messages) are never parked.
const SESSION_ECO_MODE = !['0', 'false', 'no', 'off'].includes(
  String(process.env.SESSION_ECO_MODE || 'true').trim().toLowerCase()
);
const SESSION_HIBERNATE_IDLE_MS = Math.max(
  Number(process.env.SESSION_HIBERNATE_IDLE_MS || 10 * 60 * 1000) || (10 * 60 * 1000),
  60000
);
const SESSION_CONNECTION_LOCK_TTL_MS = Math.max(Number(process.env.SESSION_CONNECTION_LOCK_TTL_MS || 120000) || 120000, 30000);
const SESSION_STORE_SCAN_CACHE_MS = Math.max(Number(process.env.SESSION_STORE_SCAN_CACHE_MS || 60000) || 60000, 5000);
// How long a deleted session id refuses silent auto-resurrection (wakes,
// list hydration, stale-tab connects). Explicit re-creation is allowed
// after SESSION_TOMBSTONE_RECREATE_BLOCK_MS.
const SESSION_TOMBSTONE_TTL_MS = Math.max(Number(process.env.SESSION_TOMBSTONE_TTL_MS || 10 * 60 * 1000) || (10 * 60 * 1000), 60000);
const SESSION_TOMBSTONE_RECREATE_BLOCK_MS = Math.max(Number(process.env.SESSION_TOMBSTONE_RECREATE_BLOCK_MS || 60000) || 60000, 5000);
const KEEP_AUTHENTICATED_SESSIONS_CONNECTED = !['0', 'false', 'no', 'off'].includes(
  String(process.env.KEEP_AUTHENTICATED_SESSIONS_CONNECTED || 'true').trim().toLowerCase()
);
const DISABLE_SESSION_AUTORESTORE = ['1', 'true', 'yes', 'on'].includes(
  String(process.env.WHATSAPI_DISABLE_SESSION_AUTORESTORE || '').trim().toLowerCase()
);
const EMPTY_SESSION_CLEANUP_ENABLED = !['0', 'false', 'no', 'off'].includes(
  String(process.env.EMPTY_SESSION_CLEANUP_ENABLED || 'true').trim().toLowerCase()
);
const STALE_QR_SESSION_CLEANUP_MS = Math.max(
  Number(process.env.STALE_QR_SESSION_CLEANUP_MS || 24 * 60 * 60 * 1000) || (24 * 60 * 60 * 1000),
  60 * 60 * 1000
);
const INTERNAL_SESSION_PREFIXES = [
  'tmp_',
];
const INTERNAL_SESSION_IDS = new Set([
  'test_number_change_trigger',
]);

function normalizeWebhookEntries(entries) {
  const normalized = [];
  const seen = new Set();
  for (const entry of Array.isArray(entries) ? entries : []) {
    const url = String(entry?.url || entry || '').trim();
    if (!/^https?:\/\//i.test(url)) continue;
    const dedupeKey = url.toLowerCase();
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    const events = [...new Set((Array.isArray(entry?.events) ? entry.events : ['all'])
      .map((value) => String(value || '').trim().toLowerCase())
      .filter(Boolean))];
    normalized.push({
      url,
      events: events.length ? events : ['all'],
    });
  }
  return normalized;
}

function isInternalSessionId(sessionId) {
  const normalizedId = String(sessionId || '').trim();
  if (!normalizedId) return false;
  if (INTERNAL_SESSION_IDS.has(normalizedId)) return true;
  return INTERNAL_SESSION_PREFIXES.some((prefix) => normalizedId.startsWith(prefix));
}

// Bounded await that ALWAYS clears its fallback timer. A bare Promise.race
// against setTimeout leaves the losing timer (and the losing promise chain)
// alive until the timeout fires — repeated calls accumulate live timers.
function withTimeout(promise, timeoutMs) {
  let timer = null;
  const timeout = new Promise((resolve) => {
    timer = setTimeout(resolve, timeoutMs);
    if (typeof timer.unref === 'function') timer.unref();
  });
  return Promise.race([Promise.resolve().then(() => promise), timeout])
    .finally(() => {
      if (timer) clearTimeout(timer);
    });
}

function isProcessAlive(pid) {
  const numericPid = Number(pid || 0) || 0;
  if (!numericPid) return false;
  if (numericPid === process.pid) return true;
  try {
    process.kill(numericPid, 0);
    return true;
  } catch {
    return false;
  }
}

function normalizeSessionConnectionState(sessionInfo, { fromDisk = false } = {}) {
  const rawStatus = String(sessionInfo?.status || sessionInfo?.connectionStatus || 'disconnected').trim().toLowerCase() || 'disconnected';
  let status = rawStatus;
  if (fromDisk && ['connected', 'connecting'].includes(status)) {
    status = 'disconnected';
  }
  const isConnected = !fromDisk
    && (
      status === 'connected'
      || (!!sessionInfo?.isConnected && !['logged_out', 'qr_ready', 'conflict'].includes(status))
    );
  if (isConnected) {
    status = 'connected';
  }
  return {
    status,
    connectionStatus: status,
    isConnected,
  };
}

function sessionSummarySuggestsAuth(sessionInfo = {}, connectionState = null) {
  const status = String(
    connectionState?.status
    || sessionInfo?.status
    || sessionInfo?.connectionStatus
    || ''
  ).trim().toLowerCase();
  return !!(
    sessionInfo?.isConnected
    || ['connected', 'connecting', 'qr_ready'].includes(status)
    || sessionInfo?.phoneNumber
    || sessionInfo?.qrCode
    || sessionInfo?.qrSequence
  );
}

class SessionManager {
  loadSessionSummaryFromDisk(sessionId) {
    const normalizedId = String(sessionId || '').trim();
    if (!normalizedId || !this.validateSessionId(normalizedId)) return null;
    const sqlitePath = path.join(this.sessionsRoot, normalizedId, 'session.sqlite');
    if (!fs.existsSync(sqlitePath)) return null;

    let summary = {};
    let metadata = {};
    let user = null;
    let webhooks = [];
    try {
      const db = openCachedReadonlyDatabase(sqlitePath);
      const rows = db.prepare(`
        SELECT key, value
        FROM meta
        WHERE key IN ('summary', 'metadata', 'user', 'webhooks')
      `).all();
      for (const row of rows || []) {
        const key = String(row?.key || '').trim();
        if (!key) continue;
        try {
          const value = row?.value ? JSON.parse(row.value) : null;
          if (key === 'summary') summary = value || {};
          else if (key === 'metadata') metadata = value || {};
          else if (key === 'user') user = value || null;
          else if (key === 'webhooks') webhooks = normalizeWebhookEntries(value || []);
        } catch {}
      }
    } catch {}

    const authPath = path.join(this.sessionsRoot, normalizedId, 'auth', 'creds.json');
    const connectionState = normalizeSessionConnectionState({
      status: summary?.status || summary?.connectionStatus || (fs.existsSync(authPath) ? 'disconnected' : 'logged_out'),
      connectionStatus: summary?.connectionStatus || summary?.status || (fs.existsSync(authPath) ? 'disconnected' : 'logged_out'),
      isConnected: false,
    }, { fromDisk: true });
    return {
      sessionId: normalizedId,
      status: connectionState.status,
      connectionStatus: connectionState.connectionStatus,
      isConnected: connectionState.isConnected,
      phoneNumber: summary?.phoneNumber || null,
      name: summary?.name || null,
      metadata: metadata && typeof metadata === 'object' ? metadata : {},
      user: user || null,
      userId: user?.id ?? null,
      apiKey: user?.apiKey ?? null,
      webhooks,
      qrCode: null,
      qrSequence: Number(summary?.qrSequence || 0) || 0,
      qrUpdatedAt: summary?.qrUpdatedAt || null,
      connectionStartedAt: null,
    };
  }

  updateSessionSummary(sessionInfo) {
    const normalizedId = String(sessionInfo?.sessionId || '').trim();
    if (!normalizedId) return null;
    if (isInternalSessionId(normalizedId)) return null;
    const connectionState = normalizeSessionConnectionState(sessionInfo);
    if (sessionSummarySuggestsAuth(sessionInfo, connectionState)) {
      this.storedAuthCache.delete(normalizedId);
    }
    const summary = {
      sessionId: normalizedId,
      status: connectionState.status,
      connectionStatus: connectionState.connectionStatus,
      isConnected: connectionState.isConnected,
      phoneNumber: sessionInfo?.phoneNumber || null,
      name: sessionInfo?.name || null,
      metadata: sessionInfo?.metadata && typeof sessionInfo.metadata === 'object' ? sessionInfo.metadata : {},
      user: sessionInfo?.user || null,
      userId: sessionInfo?.userId ?? sessionInfo?.user?.id ?? null,
      apiKey: sessionInfo?.apiKey ?? sessionInfo?.user?.apiKey ?? null,
      webhooks: normalizeWebhookEntries(sessionInfo?.webhooks || []),
      qrCode: sessionInfo?.qrCode || null,
      qrSequence: Number(sessionInfo?.qrSequence || 0) || 0,
      qrUpdatedAt: sessionInfo?.qrUpdatedAt || null,
      lastInboundAt: Number(sessionInfo?.lastInboundAt || 0) || null,
      connectionStartedAt: connectionState.status === 'connecting' ? (Number(sessionInfo?.connectionStartedAt || 0) || Date.now()) : null,
    };
    this.sessionSummaries.set(normalizedId, summary);
    return summary;
  }

  touchSession(sessionId, reason = 'access', touchedAt = Date.now()) {
    const normalizedId = String(sessionId || '').trim();
    if (!normalizedId) return null;
    const next = {
      lastTouchedAt: Number(touchedAt || Date.now()) || Date.now(),
      reason: String(reason || 'access').trim() || 'access',
    };
    this.runtimeAccess.set(normalizedId, next);
    return next;
  }

  getSessionSummary(sessionId) {
    this.ensureStorageReconciled();
    const normalizedId = String(sessionId || '').trim();
    if (!normalizedId) return null;
    if (isInternalSessionId(normalizedId)) return null;
    const live = this.sessions.get(normalizedId);
    if (live) {
      if (typeof live.recoverStaleConnecting === 'function') {
        live.recoverStaleConnecting('summary');
      }
      return this.updateSessionSummary(live.getInfo());
    }
    const cached = this.sessionSummaries.get(normalizedId);
    if (cached) return cached;
    const summary = this.loadSessionSummaryFromDisk(normalizedId);
    if (!summary) return null;
    return this.updateSessionSummary(summary);
  }

  heartbeatSession(sessionId, reason = 'heartbeat') {
    this.ensureStorageReconciled();
    const normalizedId = String(sessionId || '').trim();
    if (!normalizedId) return null;
    const summary = this.getSessionSummary(normalizedId);
    if (!summary) return null;
    const wasManuallyDisconnected = this.runtimeAccess.get(normalizedId)?.reason === 'disconnect';
    if (!wasManuallyDisconnected) this.touchSession(normalizedId, reason);
    const next = !wasManuallyDisconnected
      ? this.ensureAuthenticatedSessionConnecting(normalizedId, reason)
      : null;
    if (next) return next;
    const live = this.sessions.get(normalizedId);
    return live ? this.updateSessionSummary(live.getInfo()) : summary;
  }

  ensureAuthenticatedSessionConnecting(sessionId, reason = 'access') {
    const normalizedId = String(sessionId || '').trim();
    if (!normalizedId || isInternalSessionId(normalizedId)) return null;
    if (this.isSessionTombstoned(normalizedId)) return this.getSessionSummary(normalizedId);
    const authPath = path.join(this.sessionsRoot, normalizedId, 'auth', 'creds.json');
    if (!fs.existsSync(authPath)) return this.getSessionSummary(normalizedId);
    if (this.runtimeAccess.get(normalizedId)?.reason === 'disconnect') {
      return this.getSessionSummary(normalizedId);
    }

    const live = this.sessions.get(normalizedId) || this.instantiateSession(normalizedId, { reason });
    if (!live) return this.getSessionSummary(normalizedId);

    this.touchSession(normalizedId, reason);
    if (typeof live.recoverStaleConnecting === 'function') {
      live.recoverStaleConnecting(`manager:${reason}`);
    }
    if (
      live.shouldAutoReconnect()
      && !live.isConnected
      && live.connectionStatus !== 'connecting'
      && live.connectionStatus !== 'qr_ready'
      && !live.connectPromise
    ) {
      // Rolling budget: cap access-triggered dials at the same batch size the
      // keepalive sweep uses (per 60s window). A dashboard refresh hitting N
      // disconnected sessions previously fired N simultaneous Baileys dials.
      const now = Date.now();
      if (now - this.wakeConnectWindowStart >= 60000) {
        this.wakeConnectWindowStart = now;
        this.wakeConnectStarted = 0;
      }
      if (this.wakeConnectStarted < SESSION_KEEPALIVE_CONNECT_BATCH_SIZE) {
        this.wakeConnectStarted += 1;
        setTimeout(() => {
          live.connect().catch(() => {});
        }, 0).unref?.();
      }
      // Over budget: leave the session resting — the keepalive sweep will
      // connect it in its own staggered batch.
    }
    return this.updateSessionSummary(live.getInfo());
  }

  getBackgroundObligationFlags(sessionId, sessionInfo = null) {
    const normalizedId = String(sessionId || '').trim();
    const summary = sessionInfo || this.getSessionSummary(normalizedId) || {};
    const db = globalDb.getDb();
    const flags = {
      webhooks: normalizeWebhookEntries(summary?.webhooks || []).length > 0,
      automationRules: false,
      automationFlows: false,
      autorespond: false,
      moderation: false,
      gatekeeper: false,
    };
    if (!db || !normalizedId) return flags;

    try {
      flags.automationRules = !!db.prepare('SELECT 1 FROM automation_rules WHERE session_id = ? AND enabled = 1 LIMIT 1').get(normalizedId);
    } catch {}
    try {
      flags.automationFlows = !!db.prepare('SELECT 1 FROM automation_flows WHERE session_id = ? AND enabled = 1 LIMIT 1').get(normalizedId);
    } catch {}
    try {
      flags.autorespond = !!db.prepare('SELECT 1 FROM session_autorespond WHERE session_id = ? AND enabled = 1 LIMIT 1').get(normalizedId);
    } catch {}
    try {
      flags.moderation = !!db.prepare('SELECT 1 FROM group_moderation WHERE session_id = ? AND enabled = 1 LIMIT 1').get(normalizedId);
    } catch {}
    try {
      flags.gatekeeper = !!db.prepare('SELECT 1 FROM group_gatekeeper WHERE session_id = ? AND enabled = 1 LIMIT 1').get(normalizedId);
    } catch {}
    return flags;
  }

  hasBackgroundObligations(sessionId, sessionInfo = null) {
    const flags = this.getBackgroundObligationFlags(sessionId, sessionInfo);
    return Object.values(flags).some(Boolean);
  }

  collectBackgroundObligationSessionIds() {
    const db = globalDb.getDb();
    const sessionIds = new Set();
    if (!db) return sessionIds;

    const queries = [
      'SELECT DISTINCT session_id FROM automation_rules WHERE enabled = 1',
      'SELECT DISTINCT session_id FROM automation_flows WHERE enabled = 1',
      'SELECT DISTINCT session_id FROM session_autorespond WHERE enabled = 1',
      'SELECT DISTINCT session_id FROM group_moderation WHERE enabled = 1',
      'SELECT DISTINCT session_id FROM group_gatekeeper WHERE enabled = 1',
    ];
    for (const sql of queries) {
      try {
        for (const row of db.prepare(sql).all() || []) {
          const sessionId = String(row?.session_id || '').trim();
          if (sessionId && !isInternalSessionId(sessionId)) sessionIds.add(sessionId);
        }
      } catch {}
    }
    return sessionIds;
  }

  rankKeepaliveSession(sessionId, summary = null, obligationSessionIds = null) {
    const normalizedId = String(sessionId || '').trim();
    if (!normalizedId) return 0;
    if (normalizeWebhookEntries(summary?.webhooks || []).length > 0) return 100;
    if (obligationSessionIds?.has(normalizedId)) return 100;
    if (!obligationSessionIds && this.hasBackgroundObligations(normalizedId, summary)) return 100;
    const live = this.sessions.get(normalizedId);
    const staleConnecting = typeof live?.isConnectingStale === 'function' ? live.isConnectingStale() : false;
    if (live?.isConnected || live?.connectPromise || (live?.connectionStatus === 'connecting' && !staleConnecting)) return 80;
    const access = this.runtimeAccess.get(normalizedId) || {};
    if (['heartbeat', 'access', 'restore', 'create'].includes(String(access.reason || '').trim())) return 40;
    return 10;
  }

  listStoredSessionIdsByKeepalivePriority() {
    const obligationSessionIds = this.collectBackgroundObligationSessionIds();
    this.hydrateStoredSessionSummaries();
    return this.listKnownSessionIds()
      .filter((sessionId) => fs.existsSync(path.join(this.sessionsRoot, sessionId)))
      .map((sessionId, index) => {
        const summary = this.getSessionSummary(sessionId);
        return {
          sessionId,
          index,
          rank: this.rankKeepaliveSession(sessionId, summary, obligationSessionIds),
        };
      })
      .sort((a, b) => (b.rank - a.rank) || (a.index - b.index))
      .map((entry) => entry.sessionId);
  }

  purgeSessionControlData(sessionId) {
    const normalizedId = String(sessionId || '').trim();
    if (!normalizedId) return;

    const db = globalDb.getDb();
    const logsDb = globalDb.getLogsDb();
    const mainStatements = [
      'DELETE FROM sessions WHERE session_id = ?',
      'DELETE FROM session_permissions WHERE session_id = ?',
      'DELETE FROM session_resource_access WHERE session_id = ?',
      'DELETE FROM magic_links WHERE session_id = ?',
      'DELETE FROM session_links WHERE session_id = ?',
      'DELETE FROM login_session_contacts WHERE session_id = ?',
      'DELETE FROM scheduled_messages WHERE session_id = ?',
      'DELETE FROM automation_rules WHERE session_id = ?',
      'DELETE FROM automation_pending_context WHERE session_id = ?',
      'DELETE FROM session_autorespond WHERE session_id = ?',
      'DELETE FROM group_moderation WHERE session_id = ?',
      'DELETE FROM group_gatekeeper WHERE session_id = ?',
      // Migration-shadow tables (schema upgrades); tables may not exist on
      // every install, hence the per-statement try/catch below.
      'DELETE FROM session_autorespond_next WHERE session_id = ?',
      'DELETE FROM group_moderation_next WHERE session_id = ?',
      'DELETE FROM group_gatekeeper_next WHERE session_id = ?',
    ];
    if (db) {
      try {
        deleteAutomationFlowsBySession({ db, logsDb, sessionId: normalizedId });
      } catch {}
      for (const sql of mainStatements) {
        try {
          db.prepare(sql).run(normalizedId);
        } catch {}
      }
      try {
        db.prepare('DELETE FROM webhook_logs WHERE session_id = ?').run(normalizedId);
      } catch {}
      try {
        db.prepare('DELETE FROM api_logs WHERE session_id = ?').run(normalizedId);
      } catch {}
      // CRM (hub) contacts synced FROM this instance are WORKSPACE data and
      // intentionally SURVIVE instance removal (explicit product requirement:
      // "contacts remain even if an instance is removed"). They keep their
      // source_instance tag; a future re-pair + sync-instances re-links them
      // by phone via source_instance = COALESCE(?, source_instance).
      // (History: an earlier cascade here permanently destroyed 3,905 synced
      // contacts when a platform restart wiped data/sessions and boot hygiene
      // mistook it for a deliberate instance deletion.)
    }

    if (logsDb) {
      const like = `%${normalizedId}%`;
      try {
        logsDb.prepare('DELETE FROM webhook_logs WHERE session_id = ?').run(normalizedId);
      } catch {}
      try {
        logsDb.prepare('DELETE FROM api_logs WHERE session_id = ? OR path LIKE ? OR body LIKE ?').run(normalizedId, like, like);
      } catch {}
      try {
        logsDb.prepare('DELETE FROM automation_logs WHERE session_id = ?').run(normalizedId);
      } catch {}
      try {
        logsDb.prepare('DELETE FROM automation_run_logs WHERE session_id = ? OR payload_json LIKE ?').run(normalizedId, like);
      } catch {}
      try {
        logsDb.prepare('DELETE FROM action_logs WHERE detail LIKE ?').run(like);
      } catch {}
      try { globalDb.pruneAllLogTables(logsDb); } catch {}
    }
    try { if (db) compactSqliteDatabase(db, { vacuum: false }); } catch {}
    try { if (logsDb) compactSqliteDatabase(logsDb, { vacuum: false }); } catch {}
  }

  purgeSessionUiData(sessionId, options = {}) {
    const normalizedId = String(sessionId || '').trim();
    if (!normalizedId) return { sessionId: normalizedId, changes: 0, skipped: 'missing_session_id' };
    const live = this.sessions.get(normalizedId);
    if (live && typeof live.purgeUiData === 'function') {
      const result = live.purgeUiData(options);
      this.updateSessionSummary(live.getInfo());
      return { sessionId: normalizedId, live: true, changes: Number(result?.changes || 0) || 0 };
    }

    const sqlitePath = path.join(this.sessionsRoot, normalizedId, 'session.sqlite');
    if (!fs.existsSync(sqlitePath)) {
      return { sessionId: normalizedId, changes: 0, skipped: 'missing_sqlite' };
    }

    let db = null;
    try {
      closeCachedReadonlyDatabase(sqlitePath);
      db = configureSqlite(new Database(sqlitePath));
      const result = SessionRuntime.purgeUiDataDatabase(db, options);
      // Conditional VACUUM: reclaim the freed pages when meaningfully
      // fragmented instead of leaving the file at its high-water size.
      try { compactSqliteDatabase(db, { vacuum: false, vacuumThreshold: 0.25 }); } catch {}
      return { sessionId: normalizedId, live: false, changes: Number(result?.changes || 0) || 0 };
    } catch (error) {
      return { sessionId: normalizedId, changes: 0, error: error?.message || String(error) };
    } finally {
      try { db?.close(); } catch {}
      try { closeCachedReadonlyDatabase(sqlitePath); } catch {}
    }
  }

  shouldRestoreRuntime(summary) {
    if (!summary?.sessionId) return false;
    const authPath = path.join(this.sessionsRoot, summary.sessionId, 'auth', 'creds.json');
    let status = String(summary.status || summary.connectionStatus || '').trim().toLowerCase();
    if (status === 'conflict' && this.clearStaleConnectionLock(summary.sessionId)) {
      const recovered = this.updateAndPersistSessionSummary({
        ...summary,
        status: 'disconnected',
        connectionStatus: 'disconnected',
        isConnected: false,
      });
      if (recovered) Object.assign(summary, recovered);
      status = 'disconnected';
    }
    return !['logged_out', 'conflict', 'hibernated'].includes(status) && fs.existsSync(authPath);
  }

  readConnectionLock(sessionId) {
    const normalizedId = String(sessionId || '').trim();
    if (!normalizedId) return null;
    try {
      return JSON.parse(fs.readFileSync(path.join(this.sessionsRoot, normalizedId, 'connection.lock'), 'utf8'));
    } catch {
      return null;
    }
  }

  clearStaleConnectionLock(sessionId) {
    const normalizedId = String(sessionId || '').trim();
    if (!normalizedId) return false;
    const lock = this.readConnectionLock(normalizedId);
    if (!lock) return false;
    const pid = Number(lock?.pid || 0) || 0;
    const updatedAt = Number(lock?.updatedAt || lock?.acquiredAt || 0) || 0;
    const stale = !pid || !isProcessAlive(pid) || (Date.now() - updatedAt) > SESSION_CONNECTION_LOCK_TTL_MS;
    if (!stale) return false;
    try {
      fs.rmSync(path.join(this.sessionsRoot, normalizedId, 'connection.lock'), { force: true });
    } catch {}
    return true;
  }

  persistSessionSummaryToDisk(sessionInfo) {
    const normalizedId = String(sessionInfo?.sessionId || '').trim();
    if (!normalizedId || isInternalSessionId(normalizedId)) return null;
    const sqlitePath = path.join(this.sessionsRoot, normalizedId, 'session.sqlite');
    if (!fs.existsSync(sqlitePath)) return null;
    let db = null;
    try {
      db = configureSqlite(new Database(sqlitePath));
      db.prepare(`
        INSERT INTO meta (key, value)
        VALUES ('summary', ?)
        ON CONFLICT(key) DO UPDATE SET value = excluded.value
      `).run(JSON.stringify(sessionInfo));
      return sessionInfo;
    } catch {
      return null;
    } finally {
      try { db?.close(); } catch {}
    }
  }

  updateAndPersistSessionSummary(sessionInfo) {
    const summary = this.updateSessionSummary(sessionInfo);
    if (summary) this.persistSessionSummaryToDisk(summary);
    return summary;
  }

  isManuallyDisconnected(sessionId) {
    const normalizedId = String(sessionId || '').trim();
    return !!normalizedId && this.runtimeAccess.get(normalizedId)?.reason === 'disconnect';
  }

  hasStoredAuth(sessionId) {
    const normalizedId = String(sessionId || '').trim();
    if (!normalizedId || isInternalSessionId(normalizedId)) return false;
    const now = Date.now();
    const cached = this.storedAuthCache.get(normalizedId);
    if (cached && cached.expiresAt > now) return cached.value;
    const value = fs.existsSync(path.join(this.sessionsRoot, normalizedId, 'auth', 'creds.json'));
    this.storedAuthCache.set(normalizedId, {
      value,
      expiresAt: now + SESSION_STORE_SCAN_CACHE_MS,
    });
    return value;
  }

  invalidateStoredSessionIdsCache() {
    this.storedSessionIdsCache = {
      values: [],
      expiresAt: 0,
    };
    this.storedAuthCache.clear();
  }

  listStoredSessionIds() {
    const now = Date.now();
    if (
      this.storedSessionIdsCache
      && this.storedSessionIdsCache.expiresAt > now
      && Array.isArray(this.storedSessionIdsCache.values)
    ) {
      return [...this.storedSessionIdsCache.values];
    }
    try {
      const values = fs.readdirSync(this.sessionsRoot, { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .map((entry) => String(entry.name || '').trim())
        .filter((sessionId) => sessionId && !isInternalSessionId(sessionId));
      this.storedSessionIdsCache = {
        values,
        expiresAt: now + SESSION_STORE_SCAN_CACHE_MS,
      };
      return [...values];
    } catch {
      return [];
    }
  }

  listControlSessionIds() {
    const db = globalDb.getDb();
    if (!db) return [];
    try {
      return (db.prepare('SELECT session_id FROM sessions').all() || [])
        .map((row) => String(row?.session_id || '').trim())
        .filter((sessionId) => sessionId && !isInternalSessionId(sessionId));
    } catch {
      return [];
    }
  }

  listKnownSessionIds() {
    return [...new Set([
      ...this.listStoredSessionIds(),
      ...this.listControlSessionIds(),
      ...this.sessionSummaries.keys(),
      ...this.sessions.keys(),
    ]
      .map((sessionId) => String(sessionId || '').trim())
      .filter((sessionId) => sessionId && !isInternalSessionId(sessionId)))];
  }

  hydrateStoredSessionSummaries() {
    let hydrated = 0;
    for (const sessionId of this.listKnownSessionIds()) {
      if (this.sessionSummaries.has(sessionId) || this.sessions.has(sessionId)) continue;
      const summary = this.loadSessionSummaryFromDisk(sessionId);
      if (!summary) continue;
      this.updateSessionSummary(summary);
      hydrated += 1;
    }
    return hydrated;
  }

  instantiateSession(sessionId, options = {}) {
    const normalizedId = String(sessionId || '').trim();
    if (!normalizedId || !this.validateSessionId(normalizedId)) return null;
    if (isInternalSessionId(normalizedId) && !options.internal) return null;
    if (this.isSessionTombstoned(normalizedId) && !options.allowCreate) return null;
    let session = this.sessions.get(normalizedId);
    if (session) {
      if (options && Object.keys(options).length) {
        session.updateConfig(options);
        this.updateSessionSummary(session.getInfo());
      }
      this.touchSession(normalizedId, options.reason || 'access');
      return session;
    }
    const sessionDir = path.join(this.sessionsRoot, normalizedId);
    if (!fs.existsSync(sessionDir) && !options.allowCreate) return null;
    session = new SessionRuntime(normalizedId, options);
    this.sessions.set(normalizedId, session);
    this.updateSessionSummary(session.getInfo());
    this.touchSession(normalizedId, options.reason || (options.allowCreate ? 'create' : 'access'));
    return session;
  }

  restoreFromDisk() {
    let started = 0;
    let parked = 0;
    const obligationSessionIds = this.collectBackgroundObligationSessionIds();
    for (const sessionId of this.listStoredSessionIdsByKeepalivePriority()) {
      const sqlitePath = path.join(this.sessionsRoot, sessionId, 'session.sqlite');
      if (!fs.existsSync(sqlitePath)) continue;
      const summary = this.loadSessionSummaryFromDisk(sessionId);
      if (summary) {
        this.updateSessionSummary(summary);
      }
      if (this.sessions.has(sessionId)) continue;
      if (this.shouldRestoreRuntime(summary)) {
        // Eco mode: at boot only obligation sessions (webhooks/automation) go
        // live; everything else rests on disk as 'hibernated' and wakes on
        // first API access. This keeps a 100+ session host cold-start light.
        if (SESSION_ECO_MODE && !obligationSessionIds.has(sessionId)
          && !normalizeWebhookEntries(summary?.webhooks || []).length) {
          this.updateAndPersistSessionSummary({
            ...(summary || {}),
            sessionId,
            status: 'hibernated',
            connectionStatus: 'hibernated',
            isConnected: false,
          });
          parked += 1;
          continue;
        }
        if (started >= SESSION_KEEPALIVE_CONNECT_BATCH_SIZE) continue;
        const session = this.instantiateSession(sessionId);
        if (!session) continue;
        session.prepareForRestore();
        this.updateSessionSummary(session.getInfo());
        this.touchSession(sessionId, 'restore');
        if (session.shouldAutoReconnect()) {
          started += 1;
          setTimeout(() => {
            session.connect().catch(() => {});
          }, 0).unref?.();
        }
      }
    }
    if (parked > 0) {
      console.log(`[manager] eco mode: parked ${parked} idle session(s) as hibernated (wake on access)`);
    }
  }

  validateSessionId(sessionId) {
    return /^[a-zA-Z0-9_-]+$/.test(String(sessionId || ''));
  }

  isSessionTombstoned(sessionId) {
    const normalizedId = String(sessionId || '').trim();
    if (!normalizedId) return false;
    const tombstonedAt = this.deletedSessionTombstones.get(normalizedId);
    if (!tombstonedAt) return false;
    // Auto-wake refusal window: long enough that every stale client poller,
    // QR-screen retry and keepalive sweep has given up.
    if (Date.now() - tombstonedAt > SESSION_TOMBSTONE_TTL_MS) {
      this.deletedSessionTombstones.delete(normalizedId);
      return false;
    }
    return true;
  }

  // Hard sweep used after deletion: kills any runtime that was re-created
  // after the delete completed (zombie), purges its control rows again and
  // removes the re-appeared directory. Defense-in-depth behind tombstones.
  // NOTE: never clears the tombstone here — it must survive the full
  // SESSION_TOMBSTONE_RECREATE_BLOCK_MS window so stale-tab connect() calls
  // keep getting 409s. It expires on its own via isSessionTombstoned().
  sweepDeletedSessionArtifacts(sessionId) {
    const normalizedId = String(sessionId || '').trim();
    if (!normalizedId) return;
    try {
      const zombie = this.sessions.get(normalizedId);
      if (zombie) {
        try { zombie.dispose(); } catch {}
        this.sessions.delete(normalizedId);
      }
      this.sessionSummaries.delete(normalizedId);
      this.runtimeAccess.delete(normalizedId);
      if (this.hibernateInFlight) this.hibernateInFlight.delete(normalizedId);
      const sessionDir = path.join(this.sessionsRoot, normalizedId);
      if (fs.existsSync(sessionDir)) {
        closeCachedReadonlyDatabase(path.join(sessionDir, 'session.sqlite'));
        try { this.purgeSessionControlData(normalizedId); } catch {}
        try { fs.rmSync(sessionDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 }); } catch {}
      }
    } catch {}
  }

  scheduleDeletedSessionSweeps(sessionId) {
    const normalizedId = String(sessionId || '').trim();
    if (!normalizedId) return;
    for (const delayMs of [3000, 15000, 60000]) {
      const timer = setTimeout(() => {
        // Stop sweeping once the id is genuinely gone (or was legitimately
        // re-created by an explicit createSession AFTER the tombstone window).
        if (!this.isSessionTombstoned(normalizedId)) return;
        this.sweepDeletedSessionArtifacts(normalizedId);
      }, delayMs);
      if (typeof timer.unref === 'function') timer.unref();
    }
  }

  getSession(sessionId) {
    this.ensureStorageReconciled();
    const normalizedId = String(sessionId || '').trim();
    if (!normalizedId || !this.validateSessionId(normalizedId)) return null;
    if (isInternalSessionId(normalizedId)) return null;
    if (this.isSessionTombstoned(normalizedId)) return null;
    const existing = this.sessions.get(normalizedId);
    if (existing) {
      this.touchSession(normalizedId, 'access');
      return existing;
    }
    if (!this.sessionSummaries.has(normalizedId)) {
      const summary = this.loadSessionSummaryFromDisk(normalizedId);
      if (summary) {
        this.updateSessionSummary(summary);
      }
    }
    return this.instantiateSession(normalizedId, { reason: 'access' });
  }

  getActiveSession(sessionId) {
    const normalizedId = String(sessionId || '').trim();
    if (!normalizedId || !this.validateSessionId(normalizedId) || isInternalSessionId(normalizedId)) return null;
    return this.sessions.get(normalizedId) || null;
  }

  getAllSessions() {
    this.ensureStorageReconciled();
    this.hydrateStoredSessionSummaries();
    const sessions = new Map(this.sessionSummaries);
    for (const session of this.sessions.values()) {
      const summary = this.updateSessionSummary(session.getInfo());
      sessions.set(session.sessionId, summary || session.getInfo());
    }
    return [...sessions.values()].filter((session) => !isInternalSessionId(session?.sessionId));
  }

  findDuplicatePhoneSession(sessionInfo, exceptSessionId = '') {
    const normalizedExcept = String(exceptSessionId || sessionInfo?.sessionId || '').trim();
    const targetPhone = String(phoneDigits(sessionInfo?.phoneNumber || '') || '').trim();
    if (!targetPhone) return null;

    for (const summary of this.getAllSessions()) {
      const candidateSessionId = String(summary?.sessionId || '').trim();
      if (!candidateSessionId || candidateSessionId === normalizedExcept) continue;
      const candidatePhone = String(phoneDigits(summary?.phoneNumber || '') || '').trim();
      if (!candidatePhone || candidatePhone !== targetPhone) continue;
      return summary;
    }

    return null;
  }

  getQueueStates(sessionId = '') {
    const normalizedSessionId = String(sessionId || '').trim();
    return [...this.sessions.values()]
      .filter((session) => !normalizedSessionId || session.sessionId === normalizedSessionId)
      .map((session) => (typeof session.getQueueState === 'function' ? session.getQueueState() : null))
      .filter(Boolean);
  }

  async createSession(sessionId, options = {}) {
    this.ensureStorageReconciled();
    const normalizedId = String(sessionId || '').trim();
    if (!this.validateSessionId(normalizedId)) {
      return {
        success: false,
        message: 'Invalid session ID. Use only letters, numbers, underscore, and dash.',
      };
    }
    if (isInternalSessionId(normalizedId)) {
      return {
        success: false,
        statusCode: 400,
        message: 'Reserved internal session ID',
      };
    }
    // A recently deleted id must not be silently re-created by stale browser
    // tabs / QR-screen retries. After the short block window an explicit
    // create is a genuine user action and clears the tombstone.
    const tombstonedAt = this.deletedSessionTombstones.get(normalizedId);
    if (tombstonedAt) {
      if (Date.now() - tombstonedAt < SESSION_TOMBSTONE_RECREATE_BLOCK_MS) {
        return {
          success: false,
          statusCode: 409,
          message: 'This session was just deleted. Wait a moment before re-creating it, or choose a new session ID.',
        };
      }
      this.deletedSessionTombstones.delete(normalizedId);
    }

    const forceConnect = options.force === true;
    let session = this.sessions.get(normalizedId);
    if (!session) {
      session = this.instantiateSession(normalizedId, { ...options, allowCreate: true, reason: 'create' });
      if (!session) {
        return { success: false, message: 'Could not initialize session runtime.' };
      }
      this.invalidateStoredSessionIdsCache();
    } else {
      session.updateConfig(options);
      if (typeof session.recoverStaleConnecting === 'function') {
        session.recoverStaleConnecting(forceConnect ? 'force_connect' : 'create_existing');
      }
      this.updateSessionSummary(session.getInfo());
      this.touchSession(normalizedId, 'create');
    }

    if (
      !forceConnect
      && (
        session.isConnected
        || session.connectPromise
        || session.connectionStatus === 'connecting'
        || session.connectionStatus === 'qr_ready'
      )
    ) {
      return {
        success: true,
        message: session.isConnected ? 'Session already connected' : 'Session initialization already in progress',
        data: session.getInfo(),
      };
    }

    await session.connect({ force: forceConnect });
    this.updateSessionSummary(session.getInfo());
    const duplicate = this.findDuplicatePhoneSession(session.getInfo(), normalizedId);
    if (duplicate) {
      // Notify dashboard sockets: the freshly paired number belongs to an
      // existing session, so this session was removed and a new QR is needed.
      try {
        const duplicateOwner = this.getSession(duplicate.sessionId)?.getInfo?.()?.user || null;
        wsManager.emitToSession(normalizedId, 'session.duplicate', {
          existingSessionId: duplicate.sessionId,
          ownerName: duplicateOwner?.username || duplicateOwner?.name || null,
          phoneNumber: duplicate.phoneNumber || null,
        });
      } catch {}
      await this.deleteSession(normalizedId);
      return {
        success: false,
        statusCode: 409,
        message: `This WhatsApp number is already linked to session ${duplicate.sessionId}.`,
        data: {
          existingSessionId: duplicate.sessionId,
          phoneNumber: duplicate.phoneNumber || session.getInfo()?.phoneNumber || null,
        },
      };
    }

    return {
      success: true,
      message: 'Session initialized',
      data: session.getInfo(),
    };
  }

  purgeInternalValidationSessions() {
    const seen = new Set();
    const entries = fs.readdirSync(this.sessionsRoot, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const sessionId = String(entry.name || '').trim();
      if (!isInternalSessionId(sessionId)) continue;
      seen.add(sessionId);
      this.deleteSessionArtifacts(sessionId);
    }

    const db = globalDb.getDb();
    if (!db) return;
    try {
      const rows = db.prepare('SELECT session_id FROM sessions').all();
      for (const row of rows || []) {
        const sessionId = String(row?.session_id || '').trim();
        if (!sessionId || seen.has(sessionId) || !isInternalSessionId(sessionId)) continue;
        this.deleteSessionArtifacts(sessionId);
      }
    } catch {}
  }

  purgeMissingSessionControlRows() {
    const db = globalDb.getDb();
    if (!db) return;
    try {
      const rows = db.prepare('SELECT session_id FROM sessions').all();
      for (const row of rows || []) {
        const sessionId = String(row?.session_id || '').trim();
        if (!sessionId) continue;
        const sessionDir = path.join(this.sessionsRoot, sessionId);
        if (fs.existsSync(sessionDir)) continue;
        // Control row exists but the on-disk session directory is gone (e.g.
        // a platform/host restart re-provisioned data/sessions). The instance
        // cannot be re-connected without its stored auth, so the row is
        // removed — but workspace data (hub contacts, metrics) SURVIVES and
        // the event is logged loudly so an accidental wipe is diagnosable.
        try { console.warn(`[Manager] session "${sessionId}" has no stored directory (wiped or moved?) — removing its control row; workspace contacts are kept; re-pair the number to restore the instance.`); } catch {}
        this.deleteSessionArtifacts(sessionId);
      }
    } catch {}
  }

  sessionHasProjectedUiData(sessionId) {
    const normalizedId = String(sessionId || '').trim();
    if (!normalizedId) return true;
    const sqlitePath = path.join(this.sessionsRoot, normalizedId, 'session.sqlite');
    if (!fs.existsSync(sqlitePath)) return false;
    let sessionDb = null;
    try {
      sessionDb = openCachedReadonlyDatabase(sqlitePath);
      const row = sessionDb.prepare(`
        SELECT
          (SELECT COUNT(*) FROM proj_chats) AS chats,
          (SELECT COUNT(*) FROM proj_messages) AS messages,
          (SELECT COUNT(*) FROM proj_contact_unified) AS contacts,
          (SELECT COUNT(*) FROM proj_group) AS groups,
          (SELECT COUNT(*) FROM proj_newsletters) AS newsletters,
          (SELECT COUNT(*) FROM proj_status) AS statuses
      `).get();
      return ['chats', 'messages', 'contacts', 'groups', 'newsletters', 'statuses']
        .some((key) => Number(row?.[key] || 0) > 0);
    } catch {
      return true;
    }
  }

  purgeEmptyUnauthenticatedSessions() {
    if (!EMPTY_SESSION_CLEANUP_ENABLED) return;
    for (const sessionId of this.listStoredSessionIds()) {
      if (!sessionId || this.sessions.has(sessionId) || this.hasStoredAuth(sessionId)) continue;
      const summary = this.loadSessionSummaryFromDisk(sessionId);
      const status = String(summary?.status || summary?.connectionStatus || '').trim().toLowerCase();
      const hasPhone = !!phoneDigits(summary?.phoneNumber || '');
      const qrUpdatedAt = Number(summary?.qrUpdatedAt || 0) || 0;
      const hasFreshQr = (!!summary?.qrCode || status === 'qr_ready')
        && (!qrUpdatedAt || Date.now() - qrUpdatedAt <= STALE_QR_SESSION_CLEANUP_MS);
      if (hasPhone || hasFreshQr || this.sessionHasProjectedUiData(sessionId)) continue;
      this.deleteSessionArtifacts(sessionId);
    }
  }

  deleteSessionArtifacts(sessionId) {
    const normalizedId = String(sessionId || '').trim();
    if (!normalizedId) return;
    const sessionDir = path.join(this.sessionsRoot, normalizedId);
    const sqlitePath = path.join(sessionDir, 'session.sqlite');
    try {
      closeCachedReadonlyDatabase(sqlitePath);
    } catch {}
    try {
      this.purgeSessionControlData(normalizedId);
    } catch {}
    try {
      fs.rmSync(sessionDir, { recursive: true, force: true });
    } catch {}
    this.sessions.delete(normalizedId);
    this.sessionSummaries.delete(normalizedId);
    this.runtimeAccess.delete(normalizedId);
    this.storedAuthCache.delete(normalizedId);
    this.invalidateStoredSessionIdsCache();
  }

  reconcileStoredSessions() {
    this.purgeInternalValidationSessions();
    this.purgeMissingSessionControlRows();
    this.purgeEmptyUnauthenticatedSessions();
  }

  constructor() {
    this.sessions = new Map();
    this.sessionSummaries = new Map();
    this.runtimeAccess = new Map();
    // Deletion tombstones: a deleted session must never be silently
    // resurrected by stale browser tabs, in-flight wake calls, session-list
    // hydration or late reconnect timers. Auto-wake paths refuse tombstoned
    // ids; explicit createSession clears the tombstone after a short window.
    this.deletedSessionTombstones = new Map();
    this.storedSessionIdsCache = { values: [], expiresAt: 0 };
    this.storedAuthCache = new Map();
    this.keepaliveTimer = null;
    // Rolling wake-dial budget for access-triggered connects (session-list
    // GETs, dashboard heartbeats). Without it one dashboard refresh could
    // dial every disconnected session simultaneously (reconnect storm).
    this.wakeConnectWindowStart = 0;
    this.wakeConnectStarted = 0;
    this.storageReconciledWithDb = false;
    this.sessionsRoot = path.join(process.cwd(), 'data', 'sessions');
    fs.mkdirSync(this.sessionsRoot, { recursive: true });
    // Reconciliation can scan session trees and inspect SQLite files. Do not
    // block module loading (and therefore HTTP startup) on that housekeeping;
    // ensureStorageReconciled() performs it once the core DB is initialized.
    setTimeout(() => {
      if (!DISABLE_SESSION_AUTORESTORE) {
        this.restoreFromDisk();
      }
      this.startKeepaliveLoop();
    }, Math.max(Number(process.env.SESSION_BACKGROUND_START_DELAY_MS || 1000) || 1000, 1000)).unref?.();
  }

  startKeepaliveLoop() {
    if (!KEEP_AUTHENTICATED_SESSIONS_CONNECTED || this.keepaliveTimer) return;
    this.keepAuthenticatedSessionsConnected();
    this.keepaliveTimer = setInterval(() => {
      try {
        this.keepAuthenticatedSessionsConnected();
      } catch {}
    }, SESSION_KEEPALIVE_INTERVAL_MS);
    if (typeof this.keepaliveTimer.unref === 'function') {
      this.keepaliveTimer.unref();
    }
  }

  keepAuthenticatedSessionsConnected() {
    if (!KEEP_AUTHENTICATED_SESSIONS_CONNECTED) {
      return { checked: 0, started: 0, skippedManual: 0 };
    }

    this.ensureStorageReconciled();
    let checked = 0;
    let started = 0;
    let skippedManual = 0;
    let deferred = 0;
    let skippedHibernated = 0;
    const obligationSessionIds = this.collectBackgroundObligationSessionIds();

    for (const sessionId of this.listStoredSessionIdsByKeepalivePriority()) {
      if (!this.hasStoredAuth(sessionId)) continue;
      const summary = this.getSessionSummary(sessionId);
      let status = String(summary?.status || summary?.connectionStatus || '').trim().toLowerCase();
      if (status === 'conflict' && this.clearStaleConnectionLock(sessionId)) {
        const recovered = this.updateAndPersistSessionSummary({
          ...summary,
          status: 'disconnected',
          connectionStatus: 'disconnected',
          isConnected: false,
        });
        status = String(recovered?.status || recovered?.connectionStatus || 'disconnected').trim().toLowerCase();
      }
      if (status === 'logged_out' || status === 'conflict' || status === 'hibernated') continue;
      checked += 1;
      if (this.isManuallyDisconnected(sessionId)) {
        skippedManual += 1;
        continue;
      }

      // Eco mode: do not wake cold, non-obligation sessions. They rest on
      // disk ('disconnected' + stale access) and reconnect on first use.
      if (SESSION_ECO_MODE && !this.sessions.has(sessionId)) {
        const hasObligation = obligationSessionIds.has(sessionId)
          || normalizeWebhookEntries(summary?.webhooks || []).length > 0;
        if (!hasObligation) {
          const lastTouchedAt = Number(this.runtimeAccess.get(sessionId)?.lastTouchedAt || 0) || 0;
          if (!lastTouchedAt || (Date.now() - lastTouchedAt) > SESSION_HIBERNATE_IDLE_MS) {
            deferred += 1;
            continue;
          }
        }
      }

      const before = this.sessions.get(sessionId);
      if (typeof before?.recoverStaleConnecting === 'function') {
        before.recoverStaleConnecting('keepalive');
      }
      const beforeStaleConnecting = typeof before?.isConnectingStale === 'function' ? before.isConnectingStale() : false;
      const wasActive = !!before && (before.isConnected || before.connectPromise || (before.connectionStatus === 'connecting' && !beforeStaleConnecting));
      if (!wasActive && started >= SESSION_KEEPALIVE_CONNECT_BATCH_SIZE) {
        deferred += 1;
        continue;
      }
      const next = this.ensureAuthenticatedSessionConnecting(sessionId, 'keepalive');
      const after = this.sessions.get(sessionId);
      const afterStaleConnecting = typeof after?.isConnectingStale === 'function' ? after.isConnectingStale() : false;
      const isActive = !!after && (after.isConnected || after.connectPromise || (after.connectionStatus === 'connecting' && !afterStaleConnecting));
      if (!wasActive && isActive && next) started += 1;
    }

    return {
      checked,
      started,
      deferred,
      skippedManual,
      skippedHibernated,
      resident: this.sessions.size,
    };
  }

  isHibernated(sessionId) {
    const normalizedId = String(sessionId || '').trim();
    if (!normalizedId) return false;
    if (this.hibernateInFlight?.has(normalizedId)) return true;
    const summary = this.sessionSummaries.get(normalizedId);
    const status = String(summary?.status || summary?.connectionStatus || '').trim().toLowerCase();
    return status === 'hibernated';
  }

  async hibernateSession(sessionId, reason = 'manual') {
    this.ensureStorageReconciled();
    const normalizedId = String(sessionId || '').trim();
    if (!normalizedId || !this.validateSessionId(normalizedId)) {
      return { success: false, message: 'Invalid session ID' };
    }
    const session = this.sessions.get(normalizedId);
    const summary = this.getSessionSummary(normalizedId);
    if (!session && !summary) {
      return { success: false, message: 'Session not found' };
    }
    if (!this.hasStoredAuth(normalizedId)) {
      return { success: false, message: 'Only authenticated sessions can be hibernated' };
    }
    if (this.hasBackgroundObligations(normalizedId, summary)) {
      return { success: false, message: 'Session has active background obligations (webhooks/automation) and stays live' };
    }
    if (!this.hibernateInFlight) this.hibernateInFlight = new Set();
    if (this.hibernateInFlight.has(normalizedId)) {
      return { success: true, message: 'Session is already hibernating' };
    }
    this.hibernateInFlight.add(normalizedId);
    // Mark BEFORE closing the socket so keepalive skips it during the close
    // window, and a crash mid-way still leaves a parked status on disk.
    this.updateAndPersistSessionSummary({
      ...(summary || {}),
      sessionId: normalizedId,
      status: 'hibernated',
      connectionStatus: 'hibernated',
      isConnected: false,
    });
    this.touchSession(normalizedId, 'hibernate');
    try {
      if (session) {
        try {
          await session.disconnect();
        } catch {}
        try {
          session.dispose();
        } catch {}
        this.sessions.delete(normalizedId);
      }
      this.updateAndPersistSessionSummary({
        ...(this.sessionSummaries.get(normalizedId) || summary || {}),
        sessionId: normalizedId,
        status: 'hibernated',
        connectionStatus: 'hibernated',
        isConnected: false,
      });
      console.log(`[manager] session '${normalizedId}' hibernated (${reason}) — waking on next access`);
      return { success: true, message: 'Session hibernated successfully', data: { sessionId: normalizedId, status: 'hibernated' } };
    } finally {
      this.hibernateInFlight.delete(normalizedId);
    }
  }

  wakeSession(sessionId, reason = 'wake') {
    const next = this.ensureAuthenticatedSessionConnecting(sessionId, reason);
    return next;
  }

  // WhatsApp-level logout that KEEPS local data (auth keys are invalidated by
  // the WhatsApp server; session dir + DB rows remain for inspection/re-pair).
  async logoutSession(sessionId) {
    this.ensureStorageReconciled();
    const normalizedId = String(sessionId || '').trim();
    if (!normalizedId || !this.validateSessionId(normalizedId)) {
      return { success: false, message: 'Invalid session ID' };
    }
    const session = this.sessions.get(normalizedId);
    const summary = this.getSessionSummary(normalizedId);
    if (!session && !summary) {
      return { success: false, message: 'Session not found' };
    }
    if (session) {
      try {
        // Baileys' socket.logout() can hang for the full websocket timeout on
        // a half-dead connection; the HTTP request must not block forever.
        await withTimeout(session.logout(), 15000);
      } catch {}
      try {
        session.dispose();
      } catch {}
      this.sessions.delete(normalizedId);
    }
    this.updateAndPersistSessionSummary({
      ...(summary || {}),
      sessionId: normalizedId,
      status: 'logged_out',
      connectionStatus: 'logged_out',
      isConnected: false,
    });
    this.runtimeAccess.set(normalizedId, {
      lastTouchedAt: Date.now(),
      reason: 'logout',
    });
    return {
      success: true,
      message: 'Session logged out. Local data retained — use DELETE /sessions/:id for a full wipe.',
      data: { sessionId: normalizedId, status: 'logged_out' },
    };
  }

  async testSessionWebhook(sessionId, url) {
    this.ensureStorageReconciled();
    const normalizedId = String(sessionId || '').trim();
    const session = this.sessions.get(normalizedId);
    if (!session) {
      return { success: false, message: 'Session runtime is not resident; access the session first and retry' };
    }
    try {
      const testPayload = {
        test: true,
        sessionId: normalizedId,
        url,
        note: 'This is a manually triggered test event from the dashboard.',
        timestamp: new Date().toISOString(),
      };
      await session.postWebhook({ url: String(url || '').trim() }, 'webhook.test', 'webhook.test', testPayload);
      return { success: true, message: 'Test webhook delivered', data: { sessionId: normalizedId, url } };
    } catch (error) {
      return { success: false, message: `Webhook test failed: ${error?.message || String(error)}` };
    }
  }

  ensureStorageReconciled() {
    if (this.storageReconciledWithDb) return;
    if (!globalDb.getDb()) return;
    this.reconcileStoredSessions();
    this.storageReconciledWithDb = true;
  }

  getSessionQR(sessionId) {
    this.ensureStorageReconciled();
    const normalizedId = String(sessionId || '').trim();
    const session = this.sessions.get(normalizedId);
    if (session) return session.getQrState();
    const summary = this.getSessionSummary(normalizedId);
    if (!summary) return null;
    return {
      sessionId: summary.sessionId,
      status: summary.status || summary.connectionStatus || 'disconnected',
      qrCode: null,
      qrSequence: Number(summary.qrSequence || 0) || 0,
      qrUpdatedAt: summary.qrUpdatedAt || null,
    };
  }

  async deleteSession(sessionId) {
    this.ensureStorageReconciled();
    const normalizedId = String(sessionId || '').trim();
    if (!normalizedId || !this.validateSessionId(normalizedId)) {
      return { success: false, message: 'Invalid session ID' };
    }
    const session = this.sessions.get(normalizedId);
    const sessionDir = path.join(this.sessionsRoot, normalizedId);
    const sqlitePath = path.join(sessionDir, 'session.sqlite');

    if (!session && !this.sessionSummaries.has(normalizedId) && !fs.existsSync(sessionDir)) {
      return { success: false, message: 'Session not found' };
    }

    if (session) {
      try {
        // Bounded logout: never let a half-dead websocket hang the delete.
        await withTimeout(session.logout(), 15000);
      } catch {}
      session.dispose();
      this.sessions.delete(normalizedId);
    }
    this.sessionSummaries.delete(normalizedId);
    this.runtimeAccess.delete(normalizedId);
    if (this.hibernateInFlight) this.hibernateInFlight.delete(normalizedId);
    // Drop the stored-id/auth caches too: without this the keepalive loop
    // kept iterating the deleted id for up to the cache TTL (wasted work).
    this.invalidateStoredSessionIdsCache();
    this.storedAuthCache.delete(normalizedId);
    closeCachedReadonlyDatabase(sqlitePath);
    this.purgeSessionControlData(normalizedId);

    try {
      fs.rmSync(sessionDir, { recursive: true, force: true });
    } catch {}
    // Post-delete verification: make sure nothing is left behind on disk.
    try {
      if (fs.existsSync(sessionDir)) {
        closeCachedReadonlyDatabase(sqlitePath);
        fs.rmSync(sessionDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 });
      }
    } catch {}

    // Tombstone + delayed sweeps: stale browser tabs and in-flight wake calls
    // must not resurrect the id (observed: a lingering WhatsApp-UI tab called
    // connect() ~5s after deletion, re-creating the directory and rotating
    // fresh QR codes as an untracked zombie runtime).
    this.deletedSessionTombstones.set(normalizedId, Date.now());
    this.scheduleDeletedSessionSweeps(normalizedId);
    try {
      wsManager.emitToSession(normalizedId, 'session.deleted', { sessionId: normalizedId });
    } catch {}

    return { success: true, message: 'Session deleted successfully' };
  }

  async disconnectSession(sessionId) {
    this.ensureStorageReconciled();
    const normalizedId = String(sessionId || '').trim();
    const session = this.sessions.get(normalizedId);
    const summary = this.getSessionSummary(normalizedId);
    if (!session && !summary) {
      return { success: false, message: 'Session not found' };
    }

    if (session) {
      try {
        await session.disconnect();
      } catch (error) {
        return { success: false, message: error?.message || 'Failed to disconnect session' };
      }
      this.updateSessionSummary(session.getInfo());
      this.touchSession(session.sessionId, 'disconnect');
      return { success: true, message: 'Session disconnected successfully' };
    }

    const next = this.updateSessionSummary({
      ...summary,
      status: 'disconnected',
      connectionStatus: 'disconnected',
      isConnected: false,
    });
    this.touchSession(normalizedId, 'disconnect');
    this.runtimeAccess.set(normalizedId, {
      ...(this.runtimeAccess.get(normalizedId) || {}),
      lastTouchedAt: Date.now(),
      reason: 'disconnect',
    });
    if (next) this.persistSessionSummaryToDisk(next);
    return { success: true, message: 'Session disconnected successfully' };
  }

  // Sweep bookkeeping maps that were previously evicted only lazily (on
  // re-query): a deleted session nobody ever touches again left its tombstone
  // and cached-auth entry pinned for the whole process lifetime.
  pruneExpiredSessionBookkeeping(now = Date.now()) {
    for (const [sessionId, tombstonedAt] of this.deletedSessionTombstones) {
      if (now - Number(tombstonedAt || 0) > SESSION_TOMBSTONE_TTL_MS) {
        this.deletedSessionTombstones.delete(sessionId);
      }
    }
    for (const [sessionId, entry] of this.storedAuthCache) {
      if (!entry || Number(entry.expiresAt || 0) <= now) {
        this.storedAuthCache.delete(sessionId);
      }
    }
  }

  pruneIdleSessions(options = {}) {
    this.ensureStorageReconciled();
    this.pruneExpiredSessionBookkeeping();
    const now = Number(options.now || Date.now()) || Date.now();
    const idleMs = Math.max(Number(options.idleMs || SESSION_RUNTIME_IDLE_MS) || SESSION_RUNTIME_IDLE_MS, 60000);
    const obligationSessionIds = this.collectBackgroundObligationSessionIds();
    const entries = [...this.sessions.entries()]
      .map(([sessionId, session], index) => {
        let summary = this.sessionSummaries.get(sessionId) || null;
        if (!summary && session?.getInfo) {
          try {
            summary = session.getInfo();
          } catch {}
        }
        return {
          sessionId,
          session,
          index,
          rank: this.rankKeepaliveSession(sessionId, summary, obligationSessionIds),
        };
      })
      .sort((a, b) => (b.rank - a.rank) || (a.index - b.index));
    let checked = 0;
    let pruned = 0;
    let hibernated = 0;
    let reconnectStarted = 0;
    let reconnectDeferred = 0;

    for (const { sessionId, session, rank } of entries) {
      if (!session) continue;
      checked += 1;
      if (typeof session.recoverStaleConnecting === 'function') {
        session.recoverStaleConnecting('idle_prune');
      }
      const staleConnecting = typeof session.isConnectingStale === 'function' ? session.isConnectingStale() : false;
      // Eco mode: park connected-but-idle sessions (no background obligations,
      // no recent API access, no recent inbound traffic). The socket is closed
      // cleanly; WhatsApp queues messages server-side until the wake-up.
      if (
        SESSION_ECO_MODE
        && session.isConnected
        && rank < 100
        && !this.isManuallyDisconnected(sessionId)
        && !this.isHibernated(sessionId)
        && !session.connectPromise
      ) {
        const lastTouchedAt = Number(this.runtimeAccess.get(sessionId)?.lastTouchedAt || 0) || 0;
        const lastInboundAt = Number(session.lastInboundAt || 0) || 0;
        const lastActivityAt = Math.max(lastTouchedAt, lastInboundAt);
        if (lastActivityAt && (now - lastActivityAt) >= SESSION_HIBERNATE_IDLE_MS) {
          this.updateSessionSummary(session.getInfo());
          this.hibernateSession(sessionId, 'idle').catch(() => {});
          hibernated += 1;
          continue;
        }
      }
      if (session.isConnected || session.connectPromise || (session.connectionStatus === 'connecting' && !staleConnecting)) continue;
      if (
        KEEP_AUTHENTICATED_SESSIONS_CONNECTED
        && !this.isManuallyDisconnected(sessionId)
        && session.shouldAutoReconnect()
        && session.connectionStatus !== 'qr_ready'
      ) {
        if (reconnectStarted >= SESSION_KEEPALIVE_CONNECT_BATCH_SIZE) {
          reconnectDeferred += 1;
          continue;
        }
        reconnectStarted += 1;
        session.connect().catch(() => {});
        continue;
      }
      if (rank >= 100) continue;
      const lastTouchedAt = Number(this.runtimeAccess.get(sessionId)?.lastTouchedAt || 0) || 0;
      if (!lastTouchedAt || (now - lastTouchedAt) < idleMs) continue;
      this.updateSessionSummary(session.getInfo());
      try {
        session.dispose();
      } catch {}
      this.sessions.delete(sessionId);
      pruned += 1;
    }

    return {
      checked,
      pruned,
      hibernated,
      reconnectStarted,
      reconnectDeferred,
      resident: this.sessions.size,
    };
  }

  // Graceful shutdown: end every live socket so no session leaves a stale
  // connection.lock (which would block re-connect for the lock TTL after a
  // restart) or an on-disk summary claiming 'connected'. Bounded so a
  // half-dead socket cannot hang the shutdown sequence.
  async shutdown({ timeoutMs = 8000 } = {}) {
    if (this.keepaliveTimer) {
      clearInterval(this.keepaliveTimer);
      this.keepaliveTimer = null;
    }
    const entries = [...this.sessions.entries()];
    const disconnectAll = entries.map(([, session]) => withTimeout(
      Promise.resolve()
        .then(() => (typeof session.disconnect === 'function' ? session.disconnect() : null))
        .catch(() => {}),
      timeoutMs
    ));
    await Promise.all(disconnectAll);
    for (const [sessionId, session] of entries) {
      try {
        session.dispose();
      } catch {}
      this.sessions.delete(sessionId);
    }
    return { closed: entries.length };
  }
}

module.exports = new SessionManager();
