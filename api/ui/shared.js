'use strict';

/* Session-scope cache invalidation hook.
 * The cache it used to guard was removed (dead code sweep): the scope filter
 * helpers getScopedSessionFilter / getAllKnownSessionIds had zero callers.
 * The invalidation entry point is kept as a stable no-op so the 15 existing
 * call sites (logs-service, router, session) keep working unchanged. */

function invalidateUiSessionScopeCache() {}

function clampInt(value, fallback, max) {
  const parsed = parseInt(value, 10);
  if (!Number.isFinite(parsed) || parsed < 0) return fallback;
  return Math.min(parsed, max);
}

function getUserApiKey(db, userId, user = null) {
  if (user?.apiKey) return user.apiKey;
  return db.prepare('SELECT api_key FROM users WHERE id = ?').get(userId)?.api_key || '';
}

module.exports = {
  clampInt,
  getUserApiKey,
  invalidateUiSessionScopeCache,
};
