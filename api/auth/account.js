const express = require('express');
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const Auth = require('./auth');
const globalDb = require('../core/db');
const { getDbOrFail, jsonError } = require('../core/http');
const { normalizeSystemRole } = require('../core/access');
const { isSuperAdmin } = require('../core/route-utils');
const { getMasterApiKey } = require('../core/security-config');
const { normalizeUserFeatures } = require('../core/user-features');
const Plans = require('../core/plans');
const {
  createLoginSession,
  formatDashboardAuthUser,
  generateApiKey,
  getConfiguredDashboardCredentials,
  dedupeActiveLoginSessions,
  isSendRateLimitDisabled,
  normalizeEmail,
  normalizeLoginIdentifier,
  normalizePhone,
  setSystemSetting,
} = require('../core/support');

const accountRouter = express.Router();
const PUBLIC_DIR = path.join(process.cwd(), 'public');
const AVATAR_DIR = path.join(PUBLIC_DIR, 'media', 'avatars');
// Avatar upload guard rails: decoded-size cap + a small per-user rate window.
const MAX_AVATAR_BYTES = Math.max(Number(process.env.MAX_AVATAR_BYTES || 2 * 1024 * 1024) || (2 * 1024 * 1024), 64 * 1024);
const AVATAR_UPLOADS_PER_WINDOW = Math.max(Number(process.env.AVATAR_UPLOADS_PER_HOUR || 12) || 12, 1);
const AVATAR_UPLOAD_WINDOW_MS = 60 * 60 * 1000;
const avatarUploadBuckets = new Map();
function avatarUploadRateBucket(userId, now) {
  const key = String(userId || 'anon');
  let bucket = avatarUploadBuckets.get(key);
  if (!bucket || now - bucket.startedAt >= AVATAR_UPLOAD_WINDOW_MS) {
    // Trim stale buckets so the map itself cannot grow unboundedly.
    if (avatarUploadBuckets.size > 1000) {
      for (const [bucketKey, entry] of avatarUploadBuckets) {
        if (now - entry.startedAt >= AVATAR_UPLOAD_WINDOW_MS) avatarUploadBuckets.delete(bucketKey);
      }
    }
    bucket = { startedAt: now, count: 0 };
    avatarUploadBuckets.set(key, bucket);
  }
  bucket.count += 1;
  return bucket;
}
const PUBLIC_CONFIG_KEYS = [
  'PORT',
  'CORS_ORIGIN',
  'LOCAL_MEDIA',
  'DELETE_CONTACTS',
  'SESSION_CLEANUP_DAYS',
  'USER_CLEANUP_DAYS',
  'MEDIA_CLEANUP_DAYS',
  'LOG_RETENTION_DAYS',
];

function getTokenFromRequest(req) {
  return String(req.headers['x-user-token'] || req.headers['x-session-token'] || '').trim();
}

function safeSecretEqual(a, b) {
  const bufferA = Buffer.from(String(a || ''), 'utf8');
  const bufferB = Buffer.from(String(b || ''), 'utf8');
  if (bufferA.length !== bufferB.length) {
    crypto.timingSafeEqual(bufferA, bufferA);
    return false;
  }
  return crypto.timingSafeEqual(bufferA, bufferB);
}

function verifyTotpToken(secret, token) {
  const speakeasy = (() => {
    try {
      return require('speakeasy');
    } catch {
      return null;
    }
  })();
  if (!speakeasy || !secret) return { ok: false, available: false };
  const valid = speakeasy.totp.verify({
    secret,
    encoding: 'base32',
    token: String(token || '').replace(/\s+/g, ''),
    window: 1,
  });
  return { ok: !!valid, available: true };
}

function getCurrentSessionToken(req) {
  return String(req.headers['x-session-token'] || '').trim();
}

function getCurrentLoginToken(req) {
  return getCurrentSessionToken(req) || getTokenFromRequest(req);
}

function isLikelyEmail(value) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(value || '').trim());
}

function getActiveUserRow(db, userId, columns) {
  return db.prepare(`SELECT ${columns} FROM users WHERE id = ? AND active = 1`).get(userId);
}

function getCurrentDashboardAuthUser(db, req) {
  if (!db || !req?.authUser?.id) return null;
  const row = getActiveUserRow(
    db,
    req.authUser.id,
    'id, username, name, email, phone, avatar, role, plan, session_limit, feature_ui_enabled, feature_api_enabled, feature_automation_enabled'
  );
  if (!row) return null;
  return formatDashboardAuthUser({
    ...row,
    login_token: getTokenFromRequest(req) || null,
    source: req.loginSessionSource || null,
  });
}

function publicRuntimeConfig(env = process.env) {
  const defaults = {
    PORT: '3000',
    CORS_ORIGIN: '*',
    LOCAL_MEDIA: 'false',
    DELETE_CONTACTS: 'false',
    SESSION_CLEANUP_DAYS: '30',
    USER_CLEANUP_DAYS: '90',
    MEDIA_CLEANUP_DAYS: '30',
    LOG_RETENTION_DAYS: '30',
  };
  const out = {};
  for (const key of PUBLIC_CONFIG_KEYS) {
    const value = env?.[key];
    out[key] = value === undefined || value === null || value === '' ? defaults[key] : String(value);
  }
  return out;
}

function getLoginAuthHandler(req, res) {
  const db = getDbOrFail(res);
  if (!db) return;

  const token = getTokenFromRequest(req);
  if (!token || !req.authUser?.id || !req.loginSessionId) {
    return jsonError(res, 401, 'Missing or invalid login session token');
  }

  const user = getCurrentDashboardAuthUser(db, req);
  if (!user) {
    return jsonError(res, 403, 'Login session expired');
  }

  res.json({ success: true, data: user });
}

function listLoginSessionsHandler(req, res) {
  const db = getDbOrFail(res);
  if (!db) return;

  try {
    dedupeActiveLoginSessions(db, req.authUser.id, getCurrentLoginToken(req));
    const sessions = db.prepare(
      'SELECT id, token, source, label, ip, user_agent, created_at, last_seen_at FROM user_login_sessions WHERE user_id = ? AND is_active = 1 ORDER BY last_seen_at DESC'
    ).all(req.authUser.id);
    const currentToken = getCurrentLoginToken(req);
    res.json({ success: true, data: sessions.map((session) => ({ ...session, isCurrent: session.token === currentToken })) });
  } catch (error) {
    jsonError(res, 500, error.message);
  }
}

function touchLoginSessionHandler(req, res) {
  const db = getDbOrFail(res);
  if (!db) return;

  if (!req.loginSessionId || !req.authUser?.id) {
    return jsonError(res, 401, 'Missing or invalid login session token');
  }

  Auth.touchLoginSession(db, req.loginSessionId);
  res.json({ success: true });
}

function updateLoginSessionHandler(req, res) {
  const db = getDbOrFail(res);
  if (!db) return;

  try {
    const id = parseInt(req.params.id, 10);
    if (!Number.isFinite(id) || id <= 0) {
      return jsonError(res, 400, 'Invalid session id');
    }

    const label = String(req.body?.label || '').trim().slice(0, 120) || null;
    const row = db.prepare('SELECT id FROM user_login_sessions WHERE id = ? AND user_id = ? AND is_active = 1').get(id, req.authUser.id);
    if (!row) return jsonError(res, 404, 'Session not found');

    db.prepare('UPDATE user_login_sessions SET label = ?, last_seen_at = ? WHERE id = ?').run(label, Date.now(), id);
    globalDb.logAction(req.authUser.id, req.authUser.username, 'login_session_label_update', { loginSessionId: id, label }, req);
    res.json({ success: true, data: { id, label } });
  } catch (error) {
    jsonError(res, 500, error.message);
  }
}

function listLoginSessionHistoryHandler(req, res) {
  const db = getDbOrFail(res);
  if (!db) return;

  try {
    const id = parseInt(req.params.id, 10);
    if (!Number.isFinite(id) || id <= 0) {
      return jsonError(res, 400, 'Invalid session id');
    }

    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 200, 1), 1000);
    const row = db.prepare('SELECT id FROM user_login_sessions WHERE id = ? AND user_id = ?').get(id, req.authUser.id);
    if (!row) return jsonError(res, 404, 'Session not found');

    const logsDb = globalDb.getLogsDb() || db;
    const logs = logsDb.prepare(
      'SELECT id, ts, username, action, detail, ip FROM action_logs WHERE user_id = ? AND login_session_id = ? ORDER BY id DESC LIMIT ?'
    ).all(req.authUser.id, id, limit);
    res.json({ success: true, data: logs || [] });
  } catch (error) {
    jsonError(res, 500, error.message);
  }
}

function revokeLoginSessionHandler(req, res) {
  const db = getDbOrFail(res);
  if (!db) return;

  try {
    const id = parseInt(req.params.id, 10);
    if (!Number.isFinite(id) || id <= 0) {
      return jsonError(res, 400, 'Invalid session id');
    }

    const row = db.prepare('SELECT id FROM user_login_sessions WHERE id = ? AND user_id = ?').get(id, req.authUser.id);
    if (!row) return jsonError(res, 404, 'Session not found');

    db.prepare('UPDATE user_login_sessions SET is_active = 0 WHERE id = ?').run(id);
    res.json({ success: true });
  } catch (error) {
    jsonError(res, 500, error.message);
  }
}

function revokeOtherLoginSessionsHandler(req, res) {
  const db = getDbOrFail(res);
  if (!db) return;

  const currentToken = getCurrentLoginToken(req);
  try {
    if (currentToken) {
      db.prepare('UPDATE user_login_sessions SET is_active = 0 WHERE user_id = ? AND token != ?').run(req.authUser.id, currentToken);
    } else {
      db.prepare('UPDATE user_login_sessions SET is_active = 0 WHERE user_id = ?').run(req.authUser.id);
    }
    res.json({ success: true });
  } catch (error) {
    jsonError(res, 500, error.message);
  }
}


accountRouter.post('/login', async (req, res) => {
  const db = getDbOrFail(res);
  if (!db) return;

  const { raw: loginInput, email: loginEmail, phone: loginPhone } = normalizeLoginIdentifier(req.body || {});
  const password = (req.body || {}).password;
  const totpToken = String((req.body || {}).totp || (req.body || {}).totpToken || '').replace(/\s+/g, '');

  if (!loginInput || !password) {
    return jsonError(res, 400, 'Email or phone and password are required');
  }

  const { username: envUser, password: envPass } = getConfiguredDashboardCredentials();

  if (envUser && envPass && safeSecretEqual(loginInput, envUser) && safeSecretEqual(password, envPass)) {
    let envDbUser = db.prepare('SELECT id, api_key FROM users WHERE username = ?').get(envUser);
    if (!envDbUser) {
      const hash = await bcrypt.hash(envPass, 10);
      const apiKey = getMasterApiKey() || generateApiKey();
      try {
        const result = db.prepare(
          'INSERT OR IGNORE INTO users (username, password, role, active, api_key, last_active) VALUES (?,?,?,1,?,?)'
        ).run(envUser, hash, 'super_admin', apiKey, Date.now());
        envDbUser = result.lastInsertRowid
          ? { id: result.lastInsertRowid, api_key: apiKey }
          : db.prepare('SELECT id, api_key FROM users WHERE username = ?').get(envUser);
      } catch {}
    } else {
      try {
        const updates = ["role = 'super_admin'", 'plan = ?', 'password = ?'];
        const params = ['enterprise', await bcrypt.hash(envPass, 10)];
        const masterApiKey = getMasterApiKey();
        if (masterApiKey) {
          updates.push('api_key = ?');
          params.push(masterApiKey);
        }
        params.push(envDbUser.id);
        db.prepare(`UPDATE users SET ${updates.join(', ')} WHERE id = ?`).run(...params);
      } catch {}
    }

    try {
      db.prepare('UPDATE users SET last_active = ?, last_login_at = ? WHERE id = ?').run(Date.now(), Date.now(), envDbUser?.id);
    } catch {}

    const loginToken = envDbUser?.id ? createLoginSession(db, envDbUser.id, 'env', req.ip, req.headers['user-agent']) : null;
    // ENV super-admin bypasses per-user TOTP (no users-table row secret is
    // consulted for it by design); the password itself is a strong env secret.
    return res.json({
      success: true,
      message: 'Super admin login successful',
      data: formatDashboardAuthUser({
        id: envDbUser?.id || null,
        username: envUser,
        name: null,
        email: null,
        phone: null,
        avatar: null,
        role: 'super_admin',
        plan: 'enterprise',
        login_token: loginToken,
        source: 'env',
      }),
    });
  }

  if (envUser && envPass && safeSecretEqual(loginInput, envUser)) {
    return jsonError(res, 401, 'Invalid email, phone, or password');
  }

  try {
    let row = db.prepare(
      'SELECT id, username, password, role, active, api_key, name, email, phone, avatar, plan, session_limit, feature_ui_enabled, feature_api_enabled, feature_automation_enabled, totp_secret, totp_enabled FROM users WHERE username = ?'
    ).get(loginInput);
    if (!row) {
      row = db.prepare(
        'SELECT id, username, password, role, active, api_key, name, email, phone, avatar, plan, session_limit, feature_ui_enabled, feature_api_enabled, feature_automation_enabled, totp_secret, totp_enabled FROM users WHERE email = ? OR phone = ?'
      ).get(loginEmail, loginPhone || loginInput);
    }

    if (!row) {
      return jsonError(res, 401, 'Invalid email, phone, or password');
    }
    if (row.active === 2) {
      return jsonError(res, 403, 'Your account is pending activation. Please wait for an admin to approve it.', { code: 'PENDING_ACTIVATION' });
    }
    if (row.active === 0) {
      return jsonError(res, 403, 'Your account has been disabled. Please contact an administrator.', { code: 'ACCOUNT_DISABLED' });
    }

    const isHash = typeof row.password === 'string' && row.password.startsWith('$2');
    // Async bcrypt: the sync variant blocked the event loop ~50-150ms per
    // attempt, stalling every live WhatsApp session on each login/brute-force.
    const passwordMatch = isHash
      ? await bcrypt.compare(password, row.password)
      : safeSecretEqual(password, row.password);
    if (!passwordMatch) {
      return jsonError(res, 401, 'Invalid email, phone, or password');
    }

    // Two-factor authentication gate: a valid password alone must never be
    // enough when the account has TOTP enabled.
    if (row.totp_enabled && row.totp_secret) {
      const totp = verifyTotpToken(row.totp_secret, totpToken);
      if (!totp.available) {
        // TOTP backend unavailable — fail closed rather than silently bypass 2FA.
        return jsonError(res, 503, 'Two-factor verification is currently unavailable', { code: 'TOTP_UNAVAILABLE' });
      }
      if (!totpToken) {
        return jsonError(res, 401, 'Two-factor authentication code required', { code: 'TOTP_REQUIRED' });
      }
      if (!totp.ok) {
        return jsonError(res, 401, 'Invalid two-factor authentication code', { code: 'TOTP_INVALID' });
      }
    }

    if (!isHash) {
      try {
        db.prepare('UPDATE users SET password = ? WHERE id = ?').run(await bcrypt.hash(password, 10), row.id);
      } catch {}
    }

    const apiKey = row.api_key || generateApiKey();
    if (!row.api_key) {
      try {
        db.prepare('UPDATE users SET api_key = ? WHERE id = ?').run(apiKey, row.id);
      } catch {}
    }

    try {
      db.prepare('UPDATE users SET last_active = ?, last_login_at = ? WHERE id = ?').run(Date.now(), Date.now(), row.id);
    } catch {}
    globalDb.logAction(row.id, row.username, 'login', null, req);
    const loginToken = createLoginSession(db, row.id, 'password', req.ip, req.headers['user-agent']);

    res.json({
      success: true,
      message: 'Login successful',
      data: formatDashboardAuthUser({
        ...row,
        role: normalizeSystemRole(row.role) || row.role,
        login_token: loginToken,
        source: 'database',
      }),
    });
  } catch (error) {
    console.error('DB error on dashboard login:', error);
    jsonError(res, 500, 'Database error');
  }
});

accountRouter.get('/me', Auth.api, (req, res) => {
  const db = getDbOrFail(res);
  if (!db) return;

  const token = getTokenFromRequest(req);
  if (!token || !req.loginSessionId || !req.authUser?.id) {
    return jsonError(res, 401, 'No session');
  }

  const user = getCurrentDashboardAuthUser(db, req);
  if (!user) {
    return jsonError(res, 401, 'Session expired');
  }

  res.json({ success: true, data: user });
});

/* Public package catalog — powers the pricing modal / landing pricing. */
accountRouter.get('/plans', (_req, res) => {
  res.json({ success: true, data: Plans.publicPlanCatalog() });
});

/* Usage + limits snapshot for the role-based dashboard home. Cheap by
   design: aggregates only what the control DB already tracks. */
accountRouter.get('/usage', Auth.api, (req, res) => {
  const db = getDbOrFail(res);
  if (!db) return;

  const row = getActiveUserRow(
    db,
    req.authUser.id,
    'id, username, role, plan, session_limit, api_key, feature_ui_enabled, feature_api_enabled, feature_automation_enabled'
  );
  if (!row) return jsonError(res, 403, 'Invalid user');

  const pkg = Plans.resolveUserPackage(row);
  const isOwnerScope = !pkg.isAdmin;
  const sessionRows = (() => {
    try {
      return db.prepare('SELECT session_id, user FROM sessions').all();
    } catch {
      return [];
    }
  })();
  const mine = sessionRows.filter((s) => {
    if (isOwnerScope) {
      try {
        const owner = JSON.parse(s.user || '{}');
        return Number(owner.id) === Number(row.id);
      } catch {
        return false;
      }
    }
    return true;
  });

  const dayAgo = Date.now() - 24 * 60 * 60 * 1000;
  const monthAgo = Date.now() - 30 * 24 * 60 * 60 * 1000;
  const countLogs = (sql, params) => {
    try {
      const logsDb = globalDb.getLogsDb();
      if (!logsDb) return null;
      const ownerFilter = isOwnerScope ? ' AND api_key = ?' : '';
      const ownerParams = isOwnerScope ? [row.api_key || '__none__'] : [];
      return logsDb.prepare(sql + ownerFilter).get(...params, ...ownerParams).n;
    } catch {
      return null;
    }
  };

  let scheduled = null;
  let flows = null;
  // Exact ownership match: the old `user LIKE '%"id":N%'` substring pattern
  // counted OTHER users' rows too (id 1 matched {"id":12}, {"id":123}, ...).
  const ownedSessionIds = mine.map((s) => s.session_id).filter(Boolean);
  const ownedSessionPlaceholders = ownedSessionIds.length ? ownedSessionIds.map(() => '?').join(',') : null;
  try {
    if (isOwnerScope && ownedSessionPlaceholders) {
      scheduled = db.prepare(`SELECT COUNT(*) n FROM scheduled_messages WHERE session_id IN (${ownedSessionPlaceholders})`).get(...ownedSessionIds).n;
    } else if (isOwnerScope) {
      scheduled = 0;
    } else {
      scheduled = db.prepare('SELECT COUNT(*) n FROM scheduled_messages').get().n;
    }
  } catch {}
  try {
    if (isOwnerScope && ownedSessionPlaceholders) {
      flows = db.prepare(`SELECT COUNT(*) n FROM automation_flows WHERE session_id IN (${ownedSessionPlaceholders})`).get(...ownedSessionIds).n;
    } else if (isOwnerScope) {
      flows = 0;
    } else {
      flows = db.prepare('SELECT COUNT(*) n FROM automation_flows').get().n;
    }
  } catch {}

  res.json({
    success: true,
    data: {
      package: pkg,
      usage: {
        sessions: {
          used: mine.length,
          limit: pkg.sessionLimit, // 0 = unlimited (admins)
          unlimited: pkg.sessionLimit === 0,
        },
        messagesSent24h: countLogs(
          'SELECT COUNT(*) n FROM api_logs WHERE ts >= ? AND method IN (\'POST\') AND (path LIKE \'/api/send%\' OR path LIKE \'/api/chats/action%\' OR path LIKE \'/api/bulk%\')',
          [dayAgo]
        ),
        apiCalls24h: countLogs('SELECT COUNT(*) n FROM api_logs WHERE ts >= ?', [dayAgo]),
        apiCalls30d: countLogs('SELECT COUNT(*) n FROM api_logs WHERE ts >= ?', [monthAgo]),
        scheduledPending: scheduled,
        automationFlows: flows,
      },
    },
  });
});

/* Self-serve plan switch. Admins assigning plans to other users still goes
   through PUT /api/users/:id/plan. Every switch is audit-logged. */
accountRouter.post('/plan', Auth.api, (req, res) => {
  const db = getDbOrFail(res);
  if (!db) return;

  const plan = Plans.normalizePlanId(req.body?.plan);
  if (!plan) {
    return jsonError(res, 400, `Invalid plan. Choose one of: ${Plans.PLAN_IDS.join(', ')}`);
  }

  const row = getActiveUserRow(db, req.authUser.id, 'id, username, role, plan, session_limit');
  if (!row) return jsonError(res, 403, 'Invalid user');

  if (String(row.plan || 'free') === plan) {
    return res.json({ success: true, message: `Already on the ${plan} plan`, data: { plan } });
  }

  const planDef = Plans.getPlanDefinition(plan);
  try {
    db.prepare('UPDATE users SET plan = ?, session_limit = ? WHERE id = ?').run(plan, planDef.sessionLimit, row.id);
  } catch (error) {
    return jsonError(res, 500, 'Could not update plan');
  }

  try {
    globalDb.logAction(
      row.id,
      row.username,
      'plan_change',
      { from: row.plan || 'free', to: plan, selfServe: true },
      req
    );
  } catch {}

  const fresh = getActiveUserRow(
    db,
    req.authUser.id,
    'id, username, name, email, phone, avatar, role, plan, session_limit, feature_ui_enabled, feature_api_enabled, feature_automation_enabled'
  );
  const pkg = Plans.resolveUserPackage(fresh || row);
  res.json({
    success: true,
    message: `Switched to the ${planDef.name} plan`,
    data: { plan, planName: planDef.name, package: pkg },
  });
});

accountRouter.post('/logout', (req, res) => {
  const db = getDbOrFail(res);
  if (!db) return;

  const token = getTokenFromRequest(req);
  if (token) {
    try {
      db.prepare('UPDATE user_login_sessions SET is_active = 0 WHERE token = ?').run(token);
    } catch {}
  }
  res.json({ success: true });
});

accountRouter.get('/login/auth', Auth.api, getLoginAuthHandler);

accountRouter.get('/login/sessions', Auth.api, listLoginSessionsHandler);

accountRouter.patch('/login/heartbeat', Auth.api, touchLoginSessionHandler);

accountRouter.patch('/login/sessions/:id', Auth.api, updateLoginSessionHandler);

accountRouter.get('/login/sessions/:id/history', Auth.api, listLoginSessionHistoryHandler);

accountRouter.delete('/login/sessions/:id', Auth.api, revokeLoginSessionHandler);

accountRouter.delete('/login/sessions', Auth.api, revokeOtherLoginSessionsHandler);

accountRouter.get('/profile', Auth.api, (req, res) => {
  const db = getDbOrFail(res);
  if (!db) return;

  const row = getActiveUserRow(db, req.authUser.id, 'id, username, name, email, phone, avatar, role, totp_enabled');
  if (!row) return jsonError(res, 403, 'Invalid user');

  res.json({ success: true, data: row });
});

accountRouter.patch('/profile', Auth.api, async (req, res) => {
  const db = getDbOrFail(res);
  if (!db) return;

  const row = getActiveUserRow(db, req.authUser.id, 'id, username, password');
  if (!row) return jsonError(res, 403, 'Invalid user');

  const { name, email: rawEmail, phone: rawPhone, currentPassword, newPassword } = req.body || {};
  const email = rawEmail === undefined ? undefined : normalizeEmail(rawEmail);
  const phone = rawPhone === undefined ? undefined : normalizePhone(rawPhone);

  if (newPassword) {
    if (String(newPassword).length < 6) {
      return jsonError(res, 400, 'New password must be at least 6 characters');
    }
    const isHash = typeof row.password === 'string' && row.password.startsWith('$2');
    const matches = isHash
      ? await bcrypt.compare(currentPassword || '', row.password)
      : safeSecretEqual(currentPassword || '', row.password);
    if (!currentPassword || !matches) {
      return jsonError(res, 400, 'Current password is incorrect');
    }
  }

  const fields = [];
  const values = [];
  if (name !== undefined) {
    fields.push('name = ?');
    values.push(name || null);
  }
  if (email !== undefined) {
    fields.push('email = ?');
    values.push(email || null);
  }
  if (phone !== undefined) {
    fields.push('phone = ?');
    values.push(phone || null);
  }
  if (newPassword) {
    fields.push('password = ?');
    values.push(await bcrypt.hash(newPassword, 10));
  }
  if (!fields.length) {
    return res.json({ success: true, message: 'Nothing to update' });
  }

  if (email !== undefined && email && !isLikelyEmail(email)) {
    return jsonError(res, 400, 'Enter a valid email address');
  }
  if (phone !== undefined && phone && (phone.length < 7 || phone.length > 15)) {
    return jsonError(res, 400, 'Enter a valid phone number');
  }
  if (email) {
    const existingEmailUser = db.prepare('SELECT id FROM users WHERE email = ? AND id != ?').get(email, row.id);
    if (existingEmailUser) return jsonError(res, 409, 'Email already exists');
  }
  if (phone) {
    const existingPhoneUser = db.prepare('SELECT id FROM users WHERE phone = ? AND id != ?').get(phone, row.id);
    if (existingPhoneUser) return jsonError(res, 409, 'Phone already exists');
  }

  values.push(row.id);
  try {
    db.prepare(`UPDATE users SET ${fields.join(', ')} WHERE id = ?`).run(...values);
    globalDb.logAction(row.id, row.username, 'profile_update', { fields: fields.map((field) => field.split(' ')[0]) }, req);
    res.json({ success: true, message: 'Profile updated' });
  } catch (error) {
    if (String(error.message || '').includes('UNIQUE constraint')) {
      return jsonError(res, 409, 'Account already exists');
    }
    jsonError(res, 500, 'Database error');
  }
});

accountRouter.post('/avatar', Auth.api, (req, res) => {
  const db = getDbOrFail(res);
  if (!db) return;

  const row = getActiveUserRow(db, req.authUser.id, 'id');
  if (!row) return jsonError(res, 403, 'Invalid user');

  // Light per-user upload limiter: the route previously had no cap of any
  // kind, letting one authenticated user fill the disk with avatar files.
  const now = Date.now();
  const bucket = avatarUploadRateBucket(row.id, now);
  if (bucket.count > AVATAR_UPLOADS_PER_WINDOW) {
    return jsonError(res, 429, 'Too many avatar uploads — try again later');
  }

  const { avatarData, mimeType } = req.body || {};
  if (!avatarData || !mimeType) {
    return jsonError(res, 400, 'Missing avatarData or mimeType');
  }

  const allowedTypes = new Map([
    ['image/jpeg', 'jpg'],
    ['image/jpg', 'jpg'],
    ['image/png', 'png'],
    ['image/webp', 'webp'],
    ['image/gif', 'gif'],
  ]);
  const normalizedMime = String(mimeType || '').trim().toLowerCase().split(';')[0];
  const ext = allowedTypes.get(normalizedMime);
  if (!ext) {
    return jsonError(res, 400, 'Unsupported avatar format');
  }

  // Cap decoded avatar bytes (previously unbounded up to the 25MB JSON body
  // limit — a single "avatar" could be a 25MB file on disk).
  const decoded = Buffer.from(String(avatarData), 'base64');
  if (!decoded.length) {
    return jsonError(res, 400, 'Empty avatar data');
  }
  if (decoded.length > MAX_AVATAR_BYTES) {
    return jsonError(res, 413, `Avatar too large (max ${Math.round(MAX_AVATAR_BYTES / 1024)}KB)`);
  }

  const filename = `avatar_${row.id}_${Date.now()}.${ext}`;
  const filepath = path.join(AVATAR_DIR, filename);

  try {
    if (!fs.existsSync(AVATAR_DIR)) {
      fs.mkdirSync(AVATAR_DIR, { recursive: true });
    }
    fs.writeFileSync(filepath, decoded);
  } catch {
    return jsonError(res, 500, 'Failed to save file');
  }

  const avatarUrl = `/media/avatars/${filename}`;
  try {
    // Unlink the PREVIOUS avatar on successful replace — orphans used to
    // linger until the 30-day media sweep (or forever if never referenced).
    const existing = getActiveUserRow(db, req.authUser.id, 'avatar');
    if (existing?.avatar && String(existing.avatar) !== avatarUrl) {
      const oldPath = path.join(PUBLIC_DIR, String(existing.avatar).replace(/^\//, ''));
      if (path.dirname(oldPath) === AVATAR_DIR) {
        try {
          if (fs.existsSync(oldPath)) fs.unlinkSync(oldPath);
        } catch {}
      }
    }
    db.prepare('UPDATE users SET avatar = ? WHERE id = ?').run(avatarUrl, row.id);
    res.json({ success: true, data: { avatarUrl } });
  } catch {
    jsonError(res, 500, 'Database error');
  }
});

accountRouter.delete('/avatar', Auth.api, (req, res) => {
  const db = getDbOrFail(res);
  if (!db) return;

  const row = getActiveUserRow(db, req.authUser.id, 'id, avatar');
  if (!row) return jsonError(res, 403, 'Invalid user');

  if (row.avatar) {
    const filepath = path.join(PUBLIC_DIR, String(row.avatar).replace(/^\//, ''));
    try {
      if (fs.existsSync(filepath)) {
        fs.unlinkSync(filepath);
      }
    } catch {}
  }

  try {
    db.prepare('UPDATE users SET avatar = NULL WHERE id = ?').run(row.id);
  } catch {}
  res.json({ success: true });
});

accountRouter.post('/api-key/reset', Auth.api, (req, res) => {
  const db = getDbOrFail(res);
  if (!db) return;

  const row = getActiveUserRow(db, req.authUser.id, 'id, username, feature_api_enabled');
  if (!row) return jsonError(res, 403, 'Invalid user');
  if (!normalizeUserFeatures(row).api) return jsonError(res, 403, 'API access is disabled for this user');

  const newKey = generateApiKey();
  try {
    db.prepare('UPDATE users SET api_key = ? WHERE id = ?').run(newKey, row.id);
    globalDb.logAction(row.id, row.username || req.authUser.username || null, 'api_key_reset', null, req);
    res.json({ success: true, message: 'API key reset', data: { apiKey: newKey } });
  } catch {
    jsonError(res, 500, 'Database error');
  }
});

accountRouter.get('/api-key', Auth.api, (req, res) => {
  const db = getDbOrFail(res);
  if (!db) return;

  const row = getActiveUserRow(db, req.authUser.id, 'api_key, feature_api_enabled');
  if (!row) return jsonError(res, 403, 'Invalid user');
  if (!normalizeUserFeatures(row).api) return jsonError(res, 403, 'API access is disabled for this user');

  res.json({ success: true, data: { apiKey: row.api_key || null } });
});

accountRouter.get('/config', Auth.api, (req, res) => {
  const db = getDbOrFail(res);
  if (!db) return;
  if (!isSuperAdmin(req.authUser)) {
    return jsonError(res, 403, 'Super admin only');
  }

  res.json({ success: true, data: publicRuntimeConfig() });
});

accountRouter.get('/prefs', Auth.api, (req, res) => {
  const db = getDbOrFail(res);
  if (!db) return;

  const rows = db.prepare('SELECT key, value FROM user_pref WHERE user_id = ?').all(req.authUser.id);
  const prefs = {};
  for (const row of rows || []) {
    prefs[row.key] = row.value;
  }
  res.json({ success: true, data: prefs });
});

accountRouter.patch('/prefs', Auth.api, (req, res) => {
  const db = getDbOrFail(res);
  if (!db) return;

  const prefs = { ...(req.body || {}) };
  delete prefs.apiKey;
  const entries = Object.entries(prefs);
  if (!entries.length) {
    return res.json({ success: true, message: 'Nothing to update' });
  }

  const stmt = db.prepare('INSERT OR REPLACE INTO user_pref (user_id, key, value) VALUES (?, ?, ?)');
  for (const [key, value] of entries) {
    try {
      stmt.run(req.authUser.id, key, value === null || value === undefined ? null : String(value));
    } catch {}
  }
  res.json({ success: true, message: 'Preferences saved' });
});

accountRouter.get('/system-settings', Auth.api, (req, res) => {
  const db = getDbOrFail(res);
  if (!db) return;
  if (!isSuperAdmin(req.authUser)) {
    return jsonError(res, 403, 'Super admin only');
  }

  res.json({
    success: true,
    data: {
      disable_send_rate_limit: isSendRateLimitDisabled(db),
    },
  });
});

accountRouter.patch('/system-settings', Auth.api, (req, res) => {
  const db = getDbOrFail(res);
  if (!db) return;
  if (!isSuperAdmin(req.authUser)) {
    return jsonError(res, 403, 'Super admin only');
  }

  const body = req.body || {};
  if (body.disable_send_rate_limit === undefined) {
    return jsonError(res, 400, 'Nothing to update');
  }

  if (!setSystemSetting(db, 'disable_send_rate_limit', body.disable_send_rate_limit ? '1' : '0')) {
    return jsonError(res, 500, 'Failed to update system settings');
  }

  globalDb.logAction(
    req.authUser.id,
    req.authUser.username,
    'system_settings_update',
    { disable_send_rate_limit: Boolean(body.disable_send_rate_limit) },
    req
  );

  res.json({ success: true, message: 'System settings updated' });
});

module.exports = accountRouter;
