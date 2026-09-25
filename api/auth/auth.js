const { getDbOrFail, jsonError } = require('../core/http');
const { getMasterApiKey, isStrongSecret } = require('../core/security-config');
const Access = require('../core/access');
const { normalizeUserFeatures } = require('../core/user-features');
const { normalizeSystemRole } = Access;
const crypto = require('crypto');
const LOGIN_SESSION_TOUCH_INTERVAL_MS = Math.max(Number(process.env.LOGIN_SESSION_TOUCH_INTERVAL_MS || 60000) || 60000, 5000);
const lastSeenWrites = new Map();

function safeSecretEqual(a, b) {
  const bufferA = Buffer.from(String(a || ''), 'utf8');
  const bufferB = Buffer.from(String(b || ''), 'utf8');
  if (bufferA.length !== bufferB.length) {
    crypto.timingSafeEqual(bufferA, bufferA);
    return false;
  }
  return crypto.timingSafeEqual(bufferA, bufferB);
}

function resolveSessionPrincipal(db, token) {
  if (!token) return null;
  try {
    return (
      db
        .prepare(
          `SELECT
             u.id,
             u.username,
             u.role,
             u.active,
             u.api_key,
             u.ip_allowlist,
             u.feature_ui_enabled,
             u.feature_api_enabled,
             u.feature_automation_enabled,
             uls.id AS login_session_id,
             uls.label AS login_session_label,
             uls.source,
             uls.is_active
           FROM user_login_sessions uls
           JOIN users u ON u.id = uls.user_id
           WHERE uls.token = ?
           LIMIT 1`
        )
        .get(token) || null
    );
  } catch {
    return null;
  }
}

function resolveApiKeyPrincipal(db, apiKey) {
  if (!apiKey) return null;
  try {
    return (
      db
        .prepare('SELECT id, username, role, active, api_key, ip_allowlist, feature_ui_enabled, feature_api_enabled, feature_automation_enabled FROM users WHERE api_key = ? LIMIT 1')
        .get(apiKey) || null
    );
  } catch {
    return null;
  }
}

function resolveMagicLinkPrincipal(db, token) {
  if (!token) return null;
  try {
    return (
      db
        .prepare(
          `SELECT token, session_id, expires_at, used_count, max_uses
                , role, resource_type, resource_id
           FROM magic_links
           WHERE token = ?
           LIMIT 1`
        )
        .get(token) || null
    );
  } catch {
    return null;
  }
}

function resolveShortSessionLinkPrincipal(db, token) {
  if (!token) return null;
  try {
    return (
      db
        .prepare(
          `SELECT token, session_id, expires_at, used_count, one_time, role
           FROM session_links
           WHERE token = ?
           LIMIT 1`
        )
        .get(token) || null
    );
  } catch {
    return null;
  }
}

function ipAllowed(ipAllowlist, req) {
  if (!ipAllowlist || !String(ipAllowlist).trim()) return true;

  const clientIp = String(req?.ip || req?.connection?.remoteAddress || '').replace(/^::ffff:/, '');
  const rules = String(ipAllowlist)
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean);

  const ipToInt = (ip) => ip.split('.').reduce((acc, octet) => ((acc << 8) + (parseInt(octet, 10) || 0)) >>> 0, 0);

  return rules.some((rule) => {
    if (rule === clientIp) return true;
    if (!rule.includes('/')) return false;

    const [base, prefixRaw] = rule.split('/');
    const prefix = parseInt(prefixRaw, 10);
    if (Number.isNaN(prefix) || prefix < 0 || prefix > 32) return false;

    const mask = prefix === 0 ? 0 : (~0 << (32 - prefix)) >>> 0;
    return (ipToInt(base) & mask) === (ipToInt(clientIp) & mask);
  });
}

function attachPrincipal(req, principal) {
  const features = normalizeUserFeatures(principal);
  req.authUser = {
    id: principal.id,
    username: principal.username,
    role: normalizeSystemRole(principal.role) || principal.role,
    apiKey: principal.api_key || req?.authUser?.apiKey || null,
    features,
  };

  if (principal.login_session_id) {
    req.loginSessionId = principal.login_session_id;
    req.loginSessionLabel = principal.login_session_label || null;
    req.loginSessionSource = principal.source || null;
  } else {
    req.loginSessionId = req.loginSessionId || null;
    req.loginSessionLabel = req.loginSessionLabel || null;
    req.loginSessionSource = req.loginSessionSource || null;
  }
}

function touchLoginSession(db, loginSessionId) {
  if (!db || !loginSessionId) return;

  const now = Date.now();
  const lastSeenAt = lastSeenWrites.get(loginSessionId) || 0;
  if ((now - lastSeenAt) < LOGIN_SESSION_TOUCH_INTERVAL_MS) {
    return;
  }

  lastSeenWrites.set(loginSessionId, now);
  if (lastSeenWrites.size > 2000) {
    const cutoff = now - (LOGIN_SESSION_TOUCH_INTERVAL_MS * 10);
    for (const [id, ts] of lastSeenWrites.entries()) {
      if (ts < cutoff) lastSeenWrites.delete(id);
    }
  }
  try {
    db.prepare('UPDATE user_login_sessions SET last_seen_at = ? WHERE id = ?').run(now, loginSessionId);
  } catch {
    lastSeenWrites.delete(loginSessionId);
  }
}

const Auth = {
  api(req, res, next) {
    const db = getDbOrFail(res);
    if (!db) return;

    const sessionToken = String(req.headers['x-user-token'] || req.headers['x-session-token'] || '').trim();
    const magicToken = String(req.headers['x-magic-token'] || '').trim();
    const apiKey = String(req.headers['x-api-key'] || '').trim();

    if (sessionToken) {
      const principal = resolveSessionPrincipal(db, sessionToken);
      if (!principal || !principal.is_active || !principal.active) {
        return jsonError(res, 403, 'Invalid or expired login session');
      }

      if (!ipAllowed(principal.ip_allowlist, req)) {
        return jsonError(res, 403, 'IP not allowed');
      }

      touchLoginSession(db, principal.login_session_id);

      attachPrincipal(req, principal);
      return next();
    }

    if (magicToken) {
      const principal = resolveMagicLinkPrincipal(db, magicToken);
      const shortSessionPrincipal = principal ? null : resolveShortSessionLinkPrincipal(db, magicToken);
      if (!principal && !shortSessionPrincipal) {
        return jsonError(res, 403, 'Invalid magic link token');
      }
      if (shortSessionPrincipal) {
        if (shortSessionPrincipal.expires_at && shortSessionPrincipal.expires_at < Date.now()) {
          return jsonError(res, 410, 'Magic link has expired');
        }
        if (Number(shortSessionPrincipal.one_time ?? 1)) {
          const usedCount = Number(shortSessionPrincipal.used_count || 0);
          if (usedCount > 1) {
            return jsonError(res, 410, 'Magic link has reached its use limit');
          }
          if (usedCount === 0) {
            // First API use claims the one-time link atomically (0 -> 1).
            // Afterwards the activated bearer continues until expiry while
            // any later page render / redemption is rejected elsewhere.
            try {
              db.prepare(
                'UPDATE session_links SET used_count = COALESCE(used_count, 0) + 1 WHERE token = ? AND COALESCE(used_count, 0) < 1'
              ).run(magicToken);
            } catch {}
          }
        }
        req.authUser = {
          id: null,
          username: 'magic-link',
          role: Access.normalizeMagicLinkRole(shortSessionPrincipal.role || 'viewer'),
          magicMode: true,
          magicLinkToken: shortSessionPrincipal.token,
          scopedSessionId: shortSessionPrincipal.session_id,
          magicResourceType: null,
          magicResourceId: null,
        };
        req.magicLink = shortSessionPrincipal;
        return next();
      }
      if (principal.expires_at && principal.expires_at < Date.now()) {
        return jsonError(res, 410, 'Magic link has expired');
      }
      // max_uses gates page activations (claimed atomically in app-shell);
      // an activated bearer may continue using the API until expiry, hence
      // the strict > comparison (used_count == max_uses still allowed).
      if (principal.max_uses > 0 && Number(principal.used_count || 0) > principal.max_uses) {
        return jsonError(res, 410, 'Magic link has reached its use limit');
      }

      req.authUser = {
        id: null,
        username: 'magic-link',
        role: principal.role || 'viewer',
        magicMode: true,
        magicLinkToken: principal.token,
        scopedSessionId: principal.session_id,
        magicResourceType: principal.resource_type || null,
        magicResourceId: principal.resource_id || null,
      };
      req.magicLink = principal;
      return next();
    }

    const envApiKey = getMasterApiKey();
    if (envApiKey && apiKey && safeSecretEqual(apiKey, envApiKey)) {
      req.authUser = { id: null, username: 'env', role: 'super_admin', apiKey: envApiKey };
      return next();
    }

    if (apiKey) {
      if (!isStrongSecret(apiKey)) {
        return jsonError(res, 403, 'Invalid API key');
      }
      const principal = resolveApiKeyPrincipal(db, apiKey);
      if (!principal || !principal.active) {
        return jsonError(res, 403, 'Invalid API key');
      }
      if (!normalizeUserFeatures(principal).api) {
        return jsonError(res, 403, 'API access is disabled for this user');
      }

      if (!ipAllowed(principal.ip_allowlist, req)) {
        return jsonError(res, 403, 'IP not allowed');
      }

      attachPrincipal(req, principal);
      return next();
    }

    return jsonError(res, 401, 'Missing authentication headers');
  },
  touchLoginSession,
};

module.exports = Auth;
