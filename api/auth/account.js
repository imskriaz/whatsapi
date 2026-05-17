const express = require('express');
const bcrypt = require('bcryptjs');
const fs = require('fs');
const path = require('path');
const Auth = require('./auth');
const globalDb = require('../core/db');
const { getDbOrFail, jsonError } = require('../core/http');
const { normalizeSystemRole } = require('../core/access');
const { isSuperAdmin } = require('../core/route-utils');
const { getMasterApiKey } = require('../core/security-config');
const { normalizeUserFeatures } = require('../core/user-features');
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
  const row = getActiveUserRow(db, req.authUser.id, 'id, username, name, email, phone, avatar, role, feature_ui_enabled, feature_api_enabled, feature_automation_enabled');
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


accountRouter.post('/login', (req, res) => {
  const db = getDbOrFail(res);
  if (!db) return;

  const { raw: loginInput, email: loginEmail, phone: loginPhone } = normalizeLoginIdentifier(req.body || {});
  const password = (req.body || {}).password;

  if (!loginInput || !password) {
    return jsonError(res, 400, 'Email or phone and password are required');
  }

  const { username: envUser, password: envPass } = getConfiguredDashboardCredentials();

  if (envUser && envPass && loginInput === envUser && password === envPass) {
    let envDbUser = db.prepare('SELECT id, api_key FROM users WHERE username = ?').get(envUser);
    if (!envDbUser) {
      const hash = bcrypt.hashSync(envPass, 10);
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
        const updates = ["role = 'super_admin'", 'password = ?'];
        const params = [bcrypt.hashSync(envPass, 10)];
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
        login_token: loginToken,
        source: 'env',
      }),
    });
  }

  if (envUser && envPass && loginInput === envUser) {
    return jsonError(res, 401, 'Invalid email, phone, or password');
  }

  try {
    let row = db.prepare(
      'SELECT id, username, password, role, active, api_key, name, email, phone, avatar, feature_ui_enabled, feature_api_enabled, feature_automation_enabled FROM users WHERE username = ?'
    ).get(loginInput);
    if (!row) {
      row = db.prepare(
        'SELECT id, username, password, role, active, api_key, name, email, phone, avatar, feature_ui_enabled, feature_api_enabled, feature_automation_enabled FROM users WHERE email = ? OR phone = ?'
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
    const passwordMatch = isHash ? bcrypt.compareSync(password, row.password) : row.password === password;
    if (!passwordMatch) {
      return jsonError(res, 401, 'Invalid email, phone, or password');
    }

    if (!isHash) {
      try {
        db.prepare('UPDATE users SET password = ? WHERE id = ?').run(bcrypt.hashSync(password, 10), row.id);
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

accountRouter.patch('/profile', Auth.api, (req, res) => {
  const db = getDbOrFail(res);
  if (!db) return;

  const row = getActiveUserRow(db, req.authUser.id, 'id, username, password');
  if (!row) return jsonError(res, 403, 'Invalid user');

  const { name, email: rawEmail, phone: rawPhone, currentPassword, newPassword } = req.body || {};
  const email = rawEmail === undefined ? undefined : normalizeEmail(rawEmail);
  const phone = rawPhone === undefined ? undefined : normalizePhone(rawPhone);

  if (newPassword) {
    const isHash = typeof row.password === 'string' && row.password.startsWith('$2');
    const matches = isHash
      ? bcrypt.compareSync(currentPassword || '', row.password)
      : row.password === (currentPassword || '');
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
    values.push(bcrypt.hashSync(newPassword, 10));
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

  const filename = `avatar_${row.id}_${Date.now()}.${ext}`;
  const filepath = path.join(AVATAR_DIR, filename);

  try {
    if (!fs.existsSync(AVATAR_DIR)) {
      fs.mkdirSync(AVATAR_DIR, { recursive: true });
    }
    fs.writeFileSync(filepath, Buffer.from(avatarData, 'base64'));
  } catch {
    return jsonError(res, 500, 'Failed to save file');
  }

  const avatarUrl = `/media/avatars/${filename}`;
  try {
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
module.exports._test = {
  publicRuntimeConfig,
};
