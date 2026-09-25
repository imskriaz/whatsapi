const express = require('express');
const bcrypt = require('bcryptjs');
const Auth = require('./auth');
const globalDb = require('../core/db');
const Access = require('../core/access');
const { getDbOrFail, jsonError } = require('../core/http');
const { hasSessionAdminAccess, isSuperAdmin } = require('../core/route-utils');
const {
  createLoginSession,
  decryptMagicLinkPayload,
  encryptMagicLinkPayload,
  formatDashboardAuthUser,
  generateApiKey,
  generateAutoUsername,
  isLoginFromMagicLink,
  normalizeEmail,
  normalizePhone,
} = require('../core/support');

const linksRouter = express.Router();

function mapMagicLinkRow(row) {
  const role = Access.normalizeMagicLinkRole(row?.role || 'viewer');
  const publicLabel = role === 'public' ? publicMagicLinkLabel(row) : null;
  return {
    ...row,
    role,
    label: publicLabel || row?.label || null,
    obfuscated: role === 'public',
    use_count: row?.used_count ?? 0,
  };
}

function hasBodyField(body, field) {
  return Object.prototype.hasOwnProperty.call(body || {}, field);
}

function bodyBoolean(value, fallback = false) {
  if (value === undefined || value === null || value === '') return fallback;
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return value !== 0;
  const normalized = String(value).trim().toLowerCase();
  if (['1', 'true', 'yes', 'on'].includes(normalized)) return true;
  if (['0', 'false', 'no', 'off'].includes(normalized)) return false;
  return fallback;
}

function resolveMaxUsesFromBody(body, fallback = 1) {
  if (hasBodyField(body, 'oneTime')) {
    return bodyBoolean(body.oneTime, fallback > 0) ? 1 : 0;
  }
  const value = body?.maxUses;
  if (value === undefined || value === null || value === '') return fallback;
  const parsed = parseInt(value, 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.max(0, parsed);
}

function publicMagicLinkLabel(row) {
  const type = String(row?.resource_type || '').trim().toLowerCase();
  if (type === 'group') return 'Shared Group';
  if (type === 'community') return 'Shared Community';
  if (type === 'channel' || type === 'newsletter') return 'Shared Channel';
  if (type === 'url') return 'Shared URL';
  return 'Shared Workspace';
}

function hasMagicLinkCapability(db, user, capability) {
  if (!db || !user || user.magicMode) return false;
  return Access.roleAllowsCapability(db, user.role, capability);
}

function resolveSessionMagicLink(req, res) {
  const db = getDbOrFail(res);
  if (!db) return;

  const { token } = req.body || {};
  if (!token) return jsonError(res, 400, 'Missing token');

  const row = db.prepare(
    'SELECT sl.*, u.username, u.name FROM session_links sl JOIN users u ON u.id = sl.user_id WHERE sl.token = ?'
  ).get(token);
  if (!row) return jsonError(res, 404, 'Invalid or expired link');
  if (row.expires_at < Date.now()) {
    try { db.prepare('DELETE FROM session_links WHERE token = ?').run(token); } catch {}
    return jsonError(res, 410, 'Link has expired');
  }
  if (Number(row.one_time ?? 1)) {
    // Atomic claim: the guard lives inside the UPDATE so concurrent
    // redemptions cannot both consume a one-time link.
    let claimed = false;
    try {
      const result = db.prepare(
        'UPDATE session_links SET used_count = COALESCE(used_count, 0) + 1 WHERE token = ? AND COALESCE(used_count, 0) < 1'
      ).run(token);
      claimed = result.changes === 1;
    } catch {}
    if (!claimed) {
      return jsonError(res, 410, 'Link has reached its use limit');
    }
  } else {
    try {
      db.prepare('UPDATE session_links SET used_count = COALESCE(used_count, 0) + 1 WHERE token = ?').run(token);
    } catch {}
  }

  const role = Access.normalizeMagicLinkRole(row.role || 'viewer');
  res.json({
    success: true,
    data: {
      magicToken: token,
      username: 'magic-link',
      name: row.label || row.name || row.session_id,
      role,
      scopedSessionId: row.session_id,
      magicLabel: row.label || row.session_id,
    },
  });
}

async function resolveUserMagicLink(req, res) {
  const db = getDbOrFail(res);
  if (!db) return;

  const { token } = req.body || {};
  if (!token) return jsonError(res, 400, 'Missing token');

  const row = db.prepare('SELECT * FROM user_magic_links WHERE token = ?').get(token);
  if (!row) return jsonError(res, 404, 'Invalid or expired link');
  if (row.expires_at && row.expires_at < Date.now()) {
    try { db.prepare('DELETE FROM user_magic_links WHERE token = ?').run(token); } catch {}
    return jsonError(res, 410, 'Link has expired');
  }
  if (row.max_uses > 0 && row.used_count >= row.max_uses) {
    return jsonError(res, 410, 'Link has reached its use limit');
  }

  let user = row.user_id
    ? db.prepare('SELECT id, username, name, email, phone, avatar, role, api_key FROM users WHERE id = ? AND active = 1').get(row.user_id)
    : null;

  if (!user && row.encrypted_creds) {
    const creds = decryptMagicLinkPayload(row.encrypted_creds);
    if (!creds) return jsonError(res, 500, 'Credential decryption failed');

    let parsed;
    try {
      parsed = JSON.parse(creds);
    } catch {
      return jsonError(res, 500, 'Invalid stored credentials');
    }

    user = db.prepare(
      'SELECT id, username, name, email, phone, avatar, role, api_key FROM users WHERE (username = ? OR email = ? OR phone = ?) AND active = 1'
    ).get(parsed.username || null, normalizeEmail(parsed.email), normalizePhone(parsed.phone));

    if (parsed.registrationInvite) {
      return jsonError(res, 403, 'Use the registration invite link to create this account first');
    }

    if (!user && row.create_if_not_exists) {
      try {
        const result = db.prepare(
          'INSERT INTO users (username, password, role, active, api_key, email, phone, last_active) VALUES (?,?,?,1,?,?,?,?)'
        ).run(
          parsed.username || generateAutoUsername(db, parsed.email || parsed.phone || 'user'),
          (await bcrypt.hash(parsed.password, 10)),
          Access.normalizeSystemRole(parsed.role) || Access.normalizeSystemRole(row.default_role) || 'user',
          generateApiKey(),
          normalizeEmail(parsed.email),
          normalizePhone(parsed.phone),
          Date.now()
        );
        user = db.prepare('SELECT id, username, name, email, phone, avatar, role, api_key FROM users WHERE id = ?').get(result.lastInsertRowid);
      } catch (error) {
        return jsonError(res, 500, `Failed to create user: ${error.message}`);
      }
    } else if (!user) {
      return jsonError(res, 403, 'User not found and createIfNotExists is disabled');
    }
  }

  if (!user) return jsonError(res, 404, 'User account not found or inactive');

  try {
    db.prepare('UPDATE users SET last_active = ?, last_login_at = ? WHERE id = ?').run(Date.now(), Date.now(), user.id);
  } catch {}

  const loginToken = createLoginSession(db, user.id, 'user_magic_link', req.ip, req.headers['user-agent'], row.label || null);
  try {
    const nextUsedCount = Number(row.used_count || 0) + 1;
    if (row.max_uses > 0 && nextUsedCount >= row.max_uses) {
      db.prepare('DELETE FROM user_magic_links WHERE token = ?').run(token);
    } else {
      db.prepare('UPDATE user_magic_links SET used_count = ? WHERE token = ?').run(nextUsedCount, token);
    }
  } catch {}
  res.json({
    success: true,
    data: formatDashboardAuthUser({
      ...user,
      login_token: loginToken,
      source: 'user_magic_link',
    }),
  });
}

linksRouter.post('/session-link', Auth.api, (req, res) => {
  const db = getDbOrFail(res);
  if (!db) return;
  if (isLoginFromMagicLink(req)) return jsonError(res, 403, 'Magic-link users cannot create session links');
  if (!hasMagicLinkCapability(db, req.authUser, 'create_magic_links')) return jsonError(res, 403, 'Magic link creation not allowed');

  const { sessionId, label, role } = req.body || {};
  if (!sessionId) return jsonError(res, 400, 'Missing sessionId');
  if (!hasSessionAdminAccess(db, req.authUser, sessionId)) return jsonError(res, 403, 'Session access denied');

  const user = db.prepare('SELECT id FROM users WHERE id = ? AND active = 1').get(req.authUser.id);
  if (!user) return jsonError(res, 403, 'Invalid user');

  const safeRole = Access.normalizeMagicLinkRole(role);
  const token = generateApiKey();
  const now = Date.now();
  const expiresAt = now + 5 * 60 * 1000;
  const oneTime = bodyBoolean(req.body?.oneTime, true);

  try { db.prepare('DELETE FROM session_links WHERE expires_at < ?').run(now); } catch {}

  try {
    db.prepare('INSERT INTO session_links (token, session_id, user_id, created_at, expires_at, label, role, one_time, used_count) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0)')
      .run(token, sessionId, user.id, now, expiresAt, label || null, safeRole, oneTime ? 1 : 0);
    res.json({ success: true, data: { token, expiresAt, label: label || null, role: safeRole, oneTime } });
  } catch (error) {
    jsonError(res, 500, error.message || 'DB error');
  }
});

linksRouter.post('/app-login-qr', Auth.api, (req, res) => {
  const db = getDbOrFail(res);
  if (!db) return;
  if (isLoginFromMagicLink(req)) return jsonError(res, 403, 'Magic-link users cannot generate login QR codes');
  if (!hasMagicLinkCapability(db, req.authUser, 'create_magic_links')) return jsonError(res, 403, 'Magic link creation not allowed');

  try {
    const { label } = req.body || {};
    const token = require('crypto').randomBytes(24).toString('hex');
    const now = Date.now();
    const expiresAt = now + (10 * 60 * 1000);
    const maxUses = resolveMaxUsesFromBody(req.body, 1);

    db.prepare(
      'INSERT INTO user_magic_links (token, user_id, encrypted_creds, create_if_not_exists, default_role, created_at, expires_at, max_uses, label) VALUES (?,?,?,?,?,?,?,?,?)'
    ).run(token, req.authUser.id, null, 0, null, now, expiresAt, maxUses, label || 'Magic Link');

    res.json({ success: true, data: { token, path: `/?utoken=${token}`, expiresAt, oneTime: maxUses > 0 } });
  } catch (error) {
    jsonError(res, 500, error.message);
  }
});

linksRouter.get('/magic-link-info', (req, res) => {
  const db = getDbOrFail(res);
  if (!db) return;

  const { token } = req.query;
  if (!token) return jsonError(res, 400, 'token required');

  try {
    const row = db.prepare('SELECT session_id, label, expires_at, used_count, max_uses, role, resource_type, resource_id FROM magic_links WHERE token = ?').get(token);
    if (!row) return jsonError(res, 404, 'Invalid or revoked token');
    if (row.expires_at && Date.now() > row.expires_at) return jsonError(res, 410, 'Token expired');
    if (row.max_uses > 0 && row.used_count > row.max_uses) return jsonError(res, 410, 'Token usage limit reached');
    const role = Access.normalizeMagicLinkRole(row.role || 'viewer');
    res.json({
      success: true,
      data: {
        sessionId: row.session_id,
        label: role === 'public' ? publicMagicLinkLabel(row) : (row.label || row.session_id),
        role,
        resourceType: row.resource_type || null,
        resourceId: row.resource_id || null,
        obfuscated: role === 'public',
        readOnly: !['user', 'manager', 'admin'].includes(role),
      },
    });
  } catch (error) {
    jsonError(res, 500, error.message);
  }
});

linksRouter.post('/magic-links', Auth.api, (req, res) => {
  const db = getDbOrFail(res);
  if (!db) return;
  if (isLoginFromMagicLink(req)) return jsonError(res, 403, 'Magic-link users cannot create magic links');
  if (!hasMagicLinkCapability(db, req.authUser, 'create_magic_links')) return jsonError(res, 403, 'Magic link creation not allowed');

  const { sessionId, label, role, resourceType, resourceId, expiresInMinutes, expiresHours, maxUses } = req.body || {};
  if (!sessionId) return jsonError(res, 400, 'sessionId required');
  if (!hasSessionAdminAccess(db, req.authUser, sessionId)) return jsonError(res, 403, 'Session access denied');

  const safeRole = Access.normalizeMagicLinkRole(role);
  const normalizedResourceType = Access.normalizeResourceType(resourceType);
  const normalizedResourceId = normalizedResourceType ? String(resourceId || '').trim() : '';
  if (resourceType && (!normalizedResourceType || !normalizedResourceId)) {
    return jsonError(res, 400, 'Valid resourceType and resourceId required');
  }
  if (safeRole === 'manager' && normalizedResourceType && normalizedResourceType !== 'group' && normalizedResourceType !== 'url') {
    return jsonError(res, 400, 'Manager links can only be scoped to a session, group, or URL');
  }
  if (safeRole === 'support' && normalizedResourceType === 'group') {
    return jsonError(res, 400, 'Support links cannot be scoped to a group');
  }

  const token = generateApiKey();
  const now = Date.now();
  const expMin = expiresInMinutes != null && expiresInMinutes !== '' ? parseInt(expiresInMinutes, 10) : null;
  const expHrs = expiresHours != null && expiresHours !== '' ? parseInt(expiresHours, 10) : null;
  let expiresAt = null;
  if (expMin && expMin > 0) expiresAt = now + expMin * 60000;
  else if (expHrs && expHrs > 0) expiresAt = now + expHrs * 60 * 60000;

  const resolvedMaxUses = resolveMaxUsesFromBody(req.body, 1);

  try {
    db.prepare(
      'INSERT INTO magic_links (token, session_id, user_id, created_at, expires_at, max_uses, label, role, resource_type, resource_id) VALUES (?,?,?,?,?,?,?,?,?,?)'
    ).run(token, sessionId, req.authUser.id, now, expiresAt, resolvedMaxUses, label || null, safeRole, normalizedResourceType || null, normalizedResourceId || null);
    if (normalizedResourceType && normalizedResourceId && normalizedResourceType !== 'url') {
      Access.addResourceAccessForMagicLink(db, token, sessionId, normalizedResourceType, normalizedResourceId);
    }
    res.json({
      success: true,
      data: {
        token,
        url: `/app?token=${token}`,
        expiresAt,
        label: safeRole === 'public' ? publicMagicLinkLabel({ resource_type: normalizedResourceType }) : (label || null),
        role: safeRole,
        resourceType: normalizedResourceType || null,
        resourceId: normalizedResourceId || null,
      },
    });
  } catch (error) {
    jsonError(res, 500, error.message);
  }
});

linksRouter.get('/magic-links', Auth.api, (req, res) => {
  const db = getDbOrFail(res);
  if (!db) return;
  if (!hasMagicLinkCapability(db, req.authUser, 'manage_links')) return jsonError(res, 403, 'Magic link management not allowed');

  try {
    const rows = db.prepare('SELECT * FROM magic_links WHERE user_id = ? ORDER BY id DESC').all(req.authUser.id);
    res.json({ success: true, data: rows.map(mapMagicLinkRow) });
  } catch (error) {
    jsonError(res, 500, error.message);
  }
});

linksRouter.delete('/magic-links/:token', Auth.api, (req, res) => {
  const db = getDbOrFail(res);
  if (!db) return;
  if (!hasMagicLinkCapability(db, req.authUser, 'manage_links')) return jsonError(res, 403, 'Magic link management not allowed');

  try {
    try {
      db.prepare('DELETE FROM session_resource_access WHERE principal_type = ? AND principal_id = ?').run('magic_link', req.params.token);
    } catch {}
    db.prepare('DELETE FROM magic_links WHERE token = ? AND user_id = ?').run(req.params.token, req.authUser.id);
    res.json({ success: true, message: 'Magic link revoked' });
  } catch (error) {
    jsonError(res, 500, error.message);
  }
});

linksRouter.get('/my-links', Auth.api, (req, res) => {
  const db = getDbOrFail(res);
  if (!db) return;
  if (!hasMagicLinkCapability(db, req.authUser, 'manage_links')) return jsonError(res, 403, 'Magic link management not allowed');

  try {
    const userId = req.authUser.id;
    const now = Date.now();
    const sessionLinks = db.prepare(
      'SELECT token, label, session_id, created_at, expires_at, used_count, max_uses, role, resource_type, resource_id FROM magic_links WHERE user_id = ? ORDER BY id DESC'
    ).all(userId).map((row) => ({ ...mapMagicLinkRow(row), type: 'session', status: row.expires_at && row.expires_at <= now ? 'expired' : (row.max_uses > 0 && row.used_count >= row.max_uses ? 'used' : 'pending') }));

    const userLinks = db.prepare(
      'SELECT token, label, created_at, expires_at, used_count, max_uses FROM user_magic_links WHERE user_id = ? ORDER BY id DESC'
    ).all(userId).map((row) => ({ ...row, type: 'user', status: row.expires_at && row.expires_at <= now ? 'expired' : (row.max_uses > 0 && row.used_count >= row.max_uses ? 'used' : 'pending') }));

    res.json({ success: true, data: [...userLinks, ...sessionLinks] });
  } catch (error) {
    jsonError(res, 500, error.message);
  }
});

linksRouter.delete('/my-links/:type/:token', Auth.api, (req, res) => {
  const db = getDbOrFail(res);
  if (!db) return;
  if (!hasMagicLinkCapability(db, req.authUser, 'manage_links')) return jsonError(res, 403, 'Magic link management not allowed');

  try {
    const { type, token } = req.params;
    if (type === 'session') {
      try {
        db.prepare('DELETE FROM session_resource_access WHERE principal_type = ? AND principal_id = ?').run('magic_link', token);
      } catch {}
      db.prepare('DELETE FROM magic_links WHERE token = ? AND user_id = ?').run(token, req.authUser.id);
    } else if (type === 'user') {
      db.prepare('DELETE FROM user_magic_links WHERE token = ? AND user_id = ?').run(token, req.authUser.id);
    } else {
      return jsonError(res, 400, 'Invalid type');
    }
    res.json({ success: true });
  } catch (error) {
    jsonError(res, 500, error.message);
  }
});

linksRouter.post('/user-magic-links', Auth.api, (req, res) => {
  const db = getDbOrFail(res);
  if (!db) return;
  if (isLoginFromMagicLink(req)) return jsonError(res, 403, 'Magic-link users cannot create user links');
  if (!isSuperAdmin(req.authUser)) return jsonError(res, 403, 'Super admin only');

  const {
    userId,
    username: requestedUsername,
    email: rawEmail,
    phone: rawPhone,
    password,
    role = 'user',
    createIfNotExists = false,
    registrationInvite = false,
    label,
    expiresInMinutes,
    maxUses,
  } = req.body || {};

  const email = normalizeEmail(rawEmail);
  const phone = normalizePhone(rawPhone);
  const username = requestedUsername && String(requestedUsername).trim()
    ? String(requestedUsername).trim()
    : ((email || phone) ? generateAutoUsername(db, email || phone) : null);

  if (!userId && !username && !email && !phone) {
    return jsonError(res, 400, 'userId, email, or phone required');
  }

  const normalizedRole = Access.normalizeSystemRole(role);
  const validRoles = ['viewer', 'user', 'moderator', 'admin', 'super_admin'];
  if (!normalizedRole || !validRoles.includes(normalizedRole)) return jsonError(res, 400, 'Invalid role');

  const token = generateApiKey();
  const now = Date.now();
  const expiresAt = expiresInMinutes && expiresInMinutes > 0 ? now + parseInt(expiresInMinutes, 10) * 60000 : null;
  const resolvedMaxUses = resolveMaxUsesFromBody(req.body, 1);

  let resolvedUserId = null;
  let encryptedCreds = null;

  if (userId) {
    const target = db.prepare('SELECT id FROM users WHERE id = ?').get(userId);
    if (!target) return jsonError(res, 404, 'User not found');
    resolvedUserId = target.id;
  } else {
    if (!password && !registrationInvite) return jsonError(res, 400, 'password required when userId is omitted');
    encryptedCreds = encryptMagicLinkPayload(JSON.stringify({
      username,
      email,
      phone,
      password: registrationInvite ? null : password,
      role: normalizedRole,
      registrationInvite: !!registrationInvite,
    }));
    const existing = db.prepare('SELECT id FROM users WHERE username = ? OR email = ? OR phone = ?').get(username, email, phone);
    if (registrationInvite && existing) return jsonError(res, 409, 'Account already exists');
    if (existing) resolvedUserId = existing.id;
  }

  try {
    db.prepare(
      'INSERT INTO user_magic_links (token, user_id, encrypted_creds, create_if_not_exists, default_role, created_at, expires_at, max_uses, label) VALUES (?,?,?,?,?,?,?,?,?)'
    ).run(token, resolvedUserId, encryptedCreds, (createIfNotExists || registrationInvite) ? 1 : 0, normalizedRole, now, expiresAt, resolvedMaxUses, label || null);
    res.json({
      success: true,
      data: {
        token,
        url: registrationInvite ? `/?invite=${token}` : `/?utoken=${token}`,
        expiresAt,
        label: label || null,
        registrationInvite: !!registrationInvite,
      },
    });
  } catch (error) {
    jsonError(res, 500, error.message);
  }
});

linksRouter.get('/user-magic-links', Auth.api, (req, res) => {
  const db = getDbOrFail(res);
  if (!db) return;
  if (!isSuperAdmin(req.authUser)) return jsonError(res, 403, 'Super admin only');

  try {
    const rows = db.prepare(
      'SELECT id, token, user_id, encrypted_creds, create_if_not_exists, default_role, created_at, expires_at, used_count, max_uses, label FROM user_magic_links ORDER BY id DESC'
    ).all();
    res.json({
      success: true,
      data: (rows || []).map((row) => ({
        ...row,
        default_role: Access.normalizeSystemRole(row.default_role) || row.default_role,
      })),
    });
  } catch (error) {
    jsonError(res, 500, error.message);
  }
});

linksRouter.delete('/user-magic-links/:token', Auth.api, (req, res) => {
  const db = getDbOrFail(res);
  if (!db) return;
  if (!isSuperAdmin(req.authUser)) return jsonError(res, 403, 'Super admin only');

  try {
    db.prepare('DELETE FROM user_magic_links WHERE token = ?').run(req.params.token);
    res.json({ success: true, message: 'User link revoked' });
  } catch (error) {
    jsonError(res, 500, error.message);
  }
});

linksRouter.post('/sessions/link', resolveSessionMagicLink);
linksRouter.post('/auth/link', resolveUserMagicLink);

module.exports = linksRouter;
