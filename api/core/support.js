const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const dotenv = require('dotenv');
const globalDb = require('./db');
const { getMagicLinkSecret } = require('./security-config');
const Access = require('./access');
const { normalizeUserFeatures } = require('./user-features');
const Plans = require('./plans');
const { normalizeSystemRole } = Access;
const loginSessionFingerprintColumnCache = new WeakMap();

function generateApiKey() {
  return 'ck_' + crypto.randomBytes(24).toString('hex');
}

function encryptMagicLinkPayload(text, secretInput) {
  const secret = String(secretInput || getMagicLinkSecret())
    .padEnd(32, '0')
    .slice(0, 32);
  const key = Buffer.from(secret);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([cipher.update(String(text || ''), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [iv.toString('hex'), enc.toString('hex'), tag.toString('hex')].join(':');
}

function decryptMagicLinkPayload(combined, secretInput) {
  try {
    const [ivHex, encHex, tagHex] = String(combined || '').split(':');
    const secret = String(secretInput || getMagicLinkSecret())
      .padEnd(32, '0')
      .slice(0, 32);
    const key = Buffer.from(secret);
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivHex, 'hex'));
    decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
    return Buffer.concat([decipher.update(Buffer.from(encHex, 'hex')), decipher.final()]).toString('utf8');
  } catch {
    return null;
  }
}

function normalizeEmail(value) {
  const email = String(value || '').trim().toLowerCase();
  return email || null;
}

function normalizePhone(value) {
  const digits = String(value || '').replace(/\D/g, '');
  return digits || null;
}

function normalizeLoginIdentifier(body) {
  const raw = String(
    body?.login ??
    body?.identifier ??
    body?.username ??
    body?.email ??
    body?.phone ??
    ''
  ).trim();

  return {
    raw,
    email: normalizeEmail(raw),
    phone: normalizePhone(raw),
  };
}

let dashboardCredentialsCache = null;

function getConfiguredDashboardCredentials() {
  // Resolved once per process (env files do not change mid-request in
  // practice): previously every login attempt re-read and re-parsed .env
  // synchronously — including brute-force attempts.
  if (dashboardCredentialsCache) return dashboardCredentialsCache;
  const credentials = [];

  const pushCredential = (username, password, source) => {
    const resolvedUsername = String(username || '').trim();
    const resolvedPassword = String(password || '');
    if (!resolvedUsername || !resolvedPassword) return;
    credentials.push({ username: resolvedUsername, password: resolvedPassword, source });
  };

  try {
    const envPath = path.join(process.cwd(), '.env');
    if (fs.existsSync(envPath)) {
      const parsedEnv = dotenv.parse(fs.readFileSync(envPath));
      pushCredential(parsedEnv.DASHBOARD_USERNAME, parsedEnv.DASHBOARD_PASSWORD, 'dotenv_dashboard');
      pushCredential(parsedEnv.USERNAME, parsedEnv.PASSWORD, 'dotenv_legacy');
    }
  } catch {}

  pushCredential(process.env.DASHBOARD_USERNAME, process.env.DASHBOARD_PASSWORD, 'process_dashboard');

  if (!credentials.length) {
    pushCredential(process.env.USERNAME, process.env.PASSWORD, 'process_legacy');
  }

  dashboardCredentialsCache = credentials[0] || { username: '', password: '', source: null };
  return dashboardCredentialsCache;
}

function generateAutoUsername(dbHandle, seedInput) {
  const cleanedSeed = String(seedInput || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 32);
  const base = cleanedSeed || 'user';
  let candidate = base;
  let attempt = 0;
  while (dbHandle.prepare('SELECT 1 FROM users WHERE username = ?').get(candidate)) {
    attempt += 1;
    candidate = `${base}_${attempt}`;
  }
  return candidate;
}

function normalizeLoginSessionUserAgent(userAgent) {
  return String(userAgent || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .slice(0, 512);
}

function buildLoginSessionFingerprint(source, userAgent) {
  const normalizedSource = String(source || 'password').trim().toLowerCase() || 'password';
  const normalizedAgent = normalizeLoginSessionUserAgent(userAgent);
  const raw = `${normalizedSource}\n${normalizedAgent || 'unknown-agent'}`;
  return crypto.createHash('sha1').update(raw).digest('hex');
}

function buildLoginSessionKey(row) {
  if (!row) return '';
  const fingerprint = String(row.device_fingerprint || '').trim();
  if (fingerprint) return `${String(row.source || 'password').trim().toLowerCase()}::${fingerprint}`;
  return `${String(row.source || 'password').trim().toLowerCase()}::${normalizeLoginSessionUserAgent(row.user_agent)}`;
}

function hasLoginSessionFingerprintColumn(db) {
  if (!db) return false;
  if (loginSessionFingerprintColumnCache.has(db)) {
    return !!loginSessionFingerprintColumnCache.get(db);
  }

  let hasColumn = false;
  try {
    const columns = db.prepare("PRAGMA table_info('user_login_sessions')").all();
    hasColumn = columns.some((column) => String(column?.name || '').trim().toLowerCase() === 'device_fingerprint');
  } catch {}
  loginSessionFingerprintColumnCache.set(db, hasColumn);
  return hasColumn;
}

function deactivateLoginSessionIds(db, ids) {
  const uniqueIds = [...new Set((ids || []).map((id) => Number(id)).filter((id) => Number.isFinite(id) && id > 0))];
  if (!db || !uniqueIds.length) return;
  const placeholders = uniqueIds.map(() => '?').join(',');
  try {
    db.prepare(`UPDATE user_login_sessions SET is_active = 0 WHERE id IN (${placeholders})`).run(...uniqueIds);
  } catch {}
}

function dedupeActiveLoginSessions(dbHandle, userId, preferredToken = null) {
  const db = dbHandle || globalDb.getDb();
  const resolvedUserId = Number(userId);
  if (!db || !Number.isFinite(resolvedUserId) || resolvedUserId <= 0) return [];
  const hasFingerprintColumn = hasLoginSessionFingerprintColumn(db);

  let rows = [];
  try {
    rows = hasFingerprintColumn
      ? db.prepare(
          `SELECT id, token, source, device_fingerprint, user_agent, last_seen_at
             FROM user_login_sessions
            WHERE user_id = ? AND is_active = 1
            ORDER BY last_seen_at DESC, id DESC`
        ).all(resolvedUserId)
      : db.prepare(
          `SELECT id, token, source, NULL AS device_fingerprint, user_agent, last_seen_at
             FROM user_login_sessions
            WHERE user_id = ? AND is_active = 1
            ORDER BY last_seen_at DESC, id DESC`
        ).all(resolvedUserId);
  } catch {
    return [];
  }

  const grouped = new Map();
  rows.forEach((row) => {
    const key = buildLoginSessionKey(row);
    if (!key) return;
    if (!grouped.has(key)) grouped.set(key, []);
    grouped.get(key).push(row);
  });

  const keep = [];
  const duplicates = [];
  grouped.forEach((groupRows) => {
    const preferredRow = preferredToken
      ? groupRows.find((row) => row.token === preferredToken) || null
      : null;
    const primary = preferredRow || groupRows[0];
    keep.push(primary);
    groupRows.forEach((row) => {
      if (row.id !== primary.id) duplicates.push(row.id);
    });
  });

  deactivateLoginSessionIds(db, duplicates);
  return keep;
}

function createLoginSession(dbHandle, userId, source, ip, userAgent, label) {
  const db = dbHandle || globalDb.getDb();
  if (!db) return null;

  const resolvedUserId = Number(userId);
  if (!Number.isFinite(resolvedUserId) || resolvedUserId <= 0) return null;

  const resolvedSource = String(source || 'password').trim() || 'password';
  const resolvedFingerprint = buildLoginSessionFingerprint(resolvedSource, userAgent);
  const normalizedAgent = normalizeLoginSessionUserAgent(userAgent);
  const hasFingerprintColumn = hasLoginSessionFingerprintColumn(db);

  dedupeActiveLoginSessions(db, resolvedUserId);

  try {
    const existing = hasFingerprintColumn
      ? db.prepare(
          `SELECT id, token
             FROM user_login_sessions
            WHERE user_id = ?
              AND is_active = 1
              AND source = ?
              AND (
                device_fingerprint = ?
                OR (
                  (device_fingerprint IS NULL OR device_fingerprint = '')
                  AND LOWER(TRIM(COALESCE(user_agent, ''))) = ?
                )
              )
            ORDER BY last_seen_at DESC, id DESC
            LIMIT 1`
        ).get(resolvedUserId, resolvedSource, resolvedFingerprint, normalizedAgent)
      : db.prepare(
          `SELECT id, token
             FROM user_login_sessions
            WHERE user_id = ?
              AND is_active = 1
              AND source = ?
              AND LOWER(TRIM(COALESCE(user_agent, ''))) = ?
            ORDER BY last_seen_at DESC, id DESC
            LIMIT 1`
        ).get(resolvedUserId, resolvedSource, normalizedAgent);

    if (existing?.token) {
      if (hasFingerprintColumn) {
        db.prepare(
          `UPDATE user_login_sessions
              SET device_fingerprint = ?,
                  ip = ?,
                  user_agent = ?,
                  label = COALESCE(?, label),
                  last_seen_at = ?,
                  is_active = 1
            WHERE id = ?`
        ).run(
          resolvedFingerprint,
          ip || null,
          userAgent || null,
          label || null,
          Date.now(),
          existing.id
        );
      } else {
        db.prepare(
          `UPDATE user_login_sessions
              SET ip = ?,
                  user_agent = ?,
                  label = COALESCE(?, label),
                  last_seen_at = ?,
                  is_active = 1
            WHERE id = ?`
        ).run(
          ip || null,
          userAgent || null,
          label || null,
          Date.now(),
          existing.id
        );
      }
      return existing.token;
    }
  } catch {}

  const token = 'ls_' + crypto.randomBytes(20).toString('hex');
  try {
    if (hasFingerprintColumn) {
      db.prepare(
        'INSERT INTO user_login_sessions (user_id, token, source, device_fingerprint, ip, user_agent, label) VALUES (?,?,?,?,?,?,?)'
      ).run(resolvedUserId, token, resolvedSource, resolvedFingerprint, ip || null, userAgent || null, label || null);
    } else {
      db.prepare(
        'INSERT INTO user_login_sessions (user_id, token, source, ip, user_agent, label) VALUES (?,?,?,?,?,?)'
      ).run(resolvedUserId, token, resolvedSource, ip || null, userAgent || null, label || null);
    }
  } catch {
    return null;
  }
  return token;
}

function isLoginFromMagicLink(req) {
  if (req?.headers?.['x-magic-token']) return true;
  if (req?.authUser?.magicMode) return true;
  if (req?.loginSessionSource) return req.loginSessionSource === 'user_magic_link';

  const sessionToken = String(req?.headers?.['x-session-token'] || '').trim();
  if (!sessionToken) return false;

  const db = globalDb.getDb();
  if (!db) return false;

  try {
    const row = db.prepare('SELECT source FROM user_login_sessions WHERE token = ?').get(sessionToken);
    return row?.source === 'user_magic_link';
  } catch {
    return false;
  }
}


function formatDashboardAuthUser(row) {
  if (!row) return null;
  const db = globalDb.getDb();
  const role = normalizeSystemRole(row.role) || row.role;
  const pkg = Plans.resolveUserPackage(row);
  return {
    id: row.id,
    username: row.username,
    name: row.name || null,
    email: row.email || null,
    phone: row.phone || null,
    avatar: row.avatar || null,
    role,
    isModerator: role === 'moderator',
    plan: pkg.plan,
    planName: pkg.planName,
    sessionLimit: pkg.sessionLimit,
    loginToken: row.login_token || null,
    source: row.source || 'password',
    isAdmin: Access.isAdminUser({ role }),
    isSuperAdmin: Access.isSuperAdminUser({ role }),
    canCreateMagicLinks: db ? Access.roleAllowsCapability(db, role, 'create_magic_links') : false,
    canManageLinks: db ? Access.roleAllowsCapability(db, role, 'manage_links') : false,
    features: normalizeUserFeatures(row),
    package: pkg,
  };
}

function getSystemSetting(dbHandle, key, fallback = null) {
  const db = dbHandle || globalDb.getDb();
  if (!db) return fallback;
  try {
    const row = db.prepare('SELECT value FROM system_setting WHERE key = ?').get(String(key || '').trim());
    return row ? row.value : fallback;
  } catch {
    return fallback;
  }
}

function setSystemSetting(dbHandle, key, value) {
  const db = dbHandle || globalDb.getDb();
  if (!db) return false;
  const normalizedKey = String(key || '').trim();
  try {
    db.prepare(
      `INSERT INTO system_setting (key, value)
       VALUES (?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`
    ).run(normalizedKey, value == null ? null : String(value));
    systemSettingCache.delete(normalizedKey);
    return true;
  } catch {
    return false;
  }
}

// Short-TTL cache for hot system settings: isSendRateLimitDisabled() runs on
// EVERY WhatsApp API request (via the rate limiter); without the cache that
// is one extra prepared statement + query per request.
const systemSettingCache = new Map();
const SYSTEM_SETTING_CACHE_TTL_MS = 5000;

function isSendRateLimitDisabled(dbHandle) {
  const db = dbHandle || globalDb.getDb();
  if (!db) return false;
  const now = Date.now();
  const cached = systemSettingCache.get('disable_send_rate_limit');
  if (cached && now - cached.at < SYSTEM_SETTING_CACHE_TTL_MS) {
    return cached.value;
  }
  const value = getSystemSetting(db, 'disable_send_rate_limit', '0') === '1';
  systemSettingCache.set('disable_send_rate_limit', { at: now, value });
  return value;
}

module.exports = {
  createLoginSession,
  decryptMagicLinkPayload,
  encryptMagicLinkPayload,
  formatDashboardAuthUser,
  generateApiKey,
  generateAutoUsername,
  getConfiguredDashboardCredentials,
  getSystemSetting,
  isLoginFromMagicLink,
  isSendRateLimitDisabled,
  normalizeEmail,
  normalizeLoginIdentifier,
  normalizePhone,
  dedupeActiveLoginSessions,
  setSystemSetting,
};
