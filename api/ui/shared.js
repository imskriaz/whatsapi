const manager = require('../whatsapp/manager');
const {
  buildInClause,
  getAccessibleSessionIds,
  isAdmin,
} = require('../core/route-utils');
const knownSessionIdsCache = new Map();
const KNOWN_SESSION_IDS_CACHE_IDLE_MS = Math.max(Number(process.env.KNOWN_SESSION_IDS_CACHE_IDLE_MS || 120000) || 120000, 10000);
const KNOWN_SESSION_IDS_CACHE_MAX = Math.max(Number(process.env.KNOWN_SESSION_IDS_CACHE_MAX || 8) || 8, 1);

function trimKnownSessionIdsCache(now = Date.now(), preserveKey = '') {
  for (const [key, entry] of knownSessionIdsCache.entries()) {
    if (key === preserveKey) continue;
    if (!entry || (now - Number(entry.lastUsedAt || 0)) >= KNOWN_SESSION_IDS_CACHE_IDLE_MS) {
      knownSessionIdsCache.delete(key);
    }
  }

  while (knownSessionIdsCache.size > KNOWN_SESSION_IDS_CACHE_MAX) {
    const oldest = [...knownSessionIdsCache.entries()]
      .filter(([key]) => key !== preserveKey)
      .sort((a, b) => Number(a[1]?.lastUsedAt || 0) - Number(b[1]?.lastUsedAt || 0))[0];
    if (!oldest) break;
    knownSessionIdsCache.delete(oldest[0]);
  }
}

function invalidateUiSessionScopeCache() {
  knownSessionIdsCache.clear();
}

function clampInt(value, fallback, max) {
  const parsed = parseInt(value, 10);
  if (!Number.isFinite(parsed) || parsed < 0) return fallback;
  return Math.min(parsed, max);
}

function getUserApiKey(db, userId, user = null) {
  if (user?.apiKey) return user.apiKey;
  return db.prepare('SELECT api_key FROM users WHERE id = ?').get(userId)?.api_key || '';
}

function getScopedSessionFilter(db, user, requestedSessionId = null) {
  if (isAdmin(user)) {
    return requestedSessionId
      ? { clause: ' AND session_id = ?', params: [requestedSessionId], denied: false }
      : { clause: '', params: [], denied: false };
  }

  const accessibleSessionIds = getAccessibleSessionIds(db, user);
  if (requestedSessionId) {
    if (!accessibleSessionIds.includes(requestedSessionId)) {
      return { clause: '', params: [], denied: true };
    }
    return { clause: ' AND session_id = ?', params: [requestedSessionId], denied: false };
  }

  const scoped = buildInClause('session_id', accessibleSessionIds);
  return { ...scoped, denied: false };
}

function getAllKnownSessionIds(db) {
  const cacheKey = 'all-known-sessions';
  const now = Date.now();
  const cached = knownSessionIdsCache.get(cacheKey);
  if (cached?.ids) {
    cached.lastUsedAt = now;
    trimKnownSessionIdsCache(now, cacheKey);
    return [...cached.ids];
  }

  const sessionIds = new Set();

  for (const session of manager.getAllSessions()) {
    if (session?.sessionId) sessionIds.add(session.sessionId);
  }

  try {
    const rows = db.prepare('SELECT session_id FROM sessions').all();
    for (const row of rows || []) {
      if (row?.session_id) sessionIds.add(row.session_id);
    }
  } catch {}

  const ids = [...sessionIds];
  knownSessionIdsCache.set(cacheKey, { ids, lastUsedAt: now });
  trimKnownSessionIdsCache(now, cacheKey);
  return ids;
}

module.exports = {
  clampInt,
  getAllKnownSessionIds,
  getScopedSessionFilter,
  getUserApiKey,
  invalidateUiSessionScopeCache,
};
