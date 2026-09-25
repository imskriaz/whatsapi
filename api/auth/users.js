const express = require('express');
const bcrypt = require('bcryptjs');
const fs = require('fs');
const path = require('path');
const Auth = require('./auth');
const globalDb = require('../core/db');
const manager = require('../whatsapp/manager');
const { getDbOrFail, jsonError } = require('../core/http');
const { isSuperAdmin } = require('../core/route-utils');
const { isStrongSecret } = require('../core/security-config');
const { normalizeSystemRole } = require('../core/access');
const Plans = require('../core/plans');
const {
  normalizeFeaturePatch,
  normalizeUserFeatures,
  validateUserFeatures,
} = require('../core/user-features');
const {
  decryptMagicLinkPayload,
  generateApiKey,
  generateAutoUsername,
  normalizeEmail,
  normalizePhone,
} = require('../core/support');

const usersRouter = express.Router();
const VALID_SYSTEM_ROLES = ['viewer', 'user', 'moderator', 'admin', 'super_admin'];

function canonicalSystemRole(role, fallback = '') {
  return normalizeSystemRole(role) || fallback;
}

function serializeUserRow(row) {
  if (!row) return row;
  return {
    ...row,
    role: canonicalSystemRole(row.role, row.role),
    features: normalizeUserFeatures(row),
  };
}

function parseStoredUser(rawUser) {
  if (!rawUser) return null;
  if (typeof rawUser === 'object') return rawUser;
  try {
    return JSON.parse(rawUser);
  } catch {
    return null;
  }
}

function collectOwnedSessionIds(db, userId) {
  const targetId = String(userId || '').trim();
  const sessionIds = new Set();
  if (!targetId) return [];

  try {
    const rows = db.prepare('SELECT session_id, user FROM sessions').all();
    for (const row of rows || []) {
      const ownerId = parseStoredUser(row?.user)?.id;
      if (ownerId != null && String(ownerId) === targetId && row?.session_id) {
        sessionIds.add(String(row.session_id));
      }
    }
  } catch {}

  try {
    for (const session of manager.getAllSessions() || []) {
      const ownerId = session?.userId ?? session?.user?.id;
      if (ownerId != null && String(ownerId) === targetId && session?.sessionId) {
        sessionIds.add(String(session.sessionId));
      }
    }
  } catch {}

  return [...sessionIds].filter(Boolean);
}

function purgeUserUiData(db, userId) {
  const sessionIds = collectOwnedSessionIds(db, userId);
  const sessions = sessionIds.map((sessionId) => manager.purgeSessionUiData(sessionId, {
    preserveOutgoingMessages: true,
  }));
  let localContacts = 0;
  try {
    localContacts = Number(db.prepare('DELETE FROM login_session_contacts WHERE user_id = ?').run(userId)?.changes || 0) || 0;
  } catch {}
  return { sessions, localContacts };
}

function isLikelyEmail(value) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(value || '').trim());
}

function isAdminRequestCredential(db, req) {
  const apiKey = String(req.headers['x-api-key'] || '').trim();
  if (apiKey) {
    if (!isStrongSecret(apiKey)) return false;
    try {
      const caller = db.prepare('SELECT role FROM users WHERE api_key = ? AND active = 1').get(apiKey);
      if (isSuperAdmin(caller)) return true;
    } catch {}
  }

  const sessionToken = String(req.headers['x-session-token'] || req.headers['x-user-token'] || '').trim();
  if (!sessionToken) return false;

  try {
    const row = db.prepare(
      `SELECT u.role
       FROM user_login_sessions uls
       JOIN users u ON u.id = uls.user_id
       WHERE uls.token = ? AND uls.is_active = 1 AND u.active = 1`
    ).get(sessionToken);
    return isSuperAdmin(row);
  } catch {
    return false;
  }
}

function inviteIdentityMatches(inviteValue, requestValue) {
  const inviteText = String(inviteValue || '').trim().toLowerCase();
  if (!inviteText) return true;
  const requestText = String(requestValue || '').trim().toLowerCase();
  return !!requestText && inviteText === requestText;
}

function resolveRegistrationInvite(db, token, { email, phone } = {}) {
  const normalizedToken = String(token || '').trim();
  if (!normalizedToken) {
    return { ok: false, status: 403, message: 'Registration is invite-only' };
  }

  const row = db.prepare('SELECT * FROM user_magic_links WHERE token = ?').get(normalizedToken);
  if (!row) return { ok: false, status: 404, message: 'Invalid or expired registration invite' };
  if (row.user_id) return { ok: false, status: 400, message: 'This invite is for an existing user login, not registration' };
  if (row.expires_at && row.expires_at < Date.now()) {
    try { db.prepare('DELETE FROM user_magic_links WHERE token = ?').run(normalizedToken); } catch {}
    return { ok: false, status: 410, message: 'Registration invite has expired' };
  }
  if (row.max_uses > 0 && row.used_count >= row.max_uses) {
    return { ok: false, status: 410, message: 'Registration invite has already been used' };
  }
  if (!row.create_if_not_exists || !row.encrypted_creds) {
    return { ok: false, status: 400, message: 'Invalid registration invite' };
  }

  const decrypted = decryptMagicLinkPayload(row.encrypted_creds);
  if (!decrypted) return { ok: false, status: 500, message: 'Registration invite could not be read' };

  let parsed;
  try {
    parsed = JSON.parse(decrypted);
  } catch {
    return { ok: false, status: 500, message: 'Invalid registration invite payload' };
  }

  if (!parsed.registrationInvite) {
    return { ok: false, status: 400, message: 'This link is not a registration invite' };
  }
  if (!inviteIdentityMatches(normalizeEmail(parsed.email), email)) {
    return { ok: false, status: 403, message: 'Invite email does not match this registration' };
  }
  if (!inviteIdentityMatches(normalizePhone(parsed.phone), phone)) {
    return { ok: false, status: 403, message: 'Invite phone does not match this registration' };
  }

  return { ok: true, token: normalizedToken, row, parsed };
}

function markRegistrationInviteUsed(db, token) {
  const row = db.prepare('SELECT used_count, max_uses FROM user_magic_links WHERE token = ?').get(token);
  const nextUsedCount = Number(row?.used_count || 0) + 1;
  if (Number(row?.max_uses || 0) > 0 && nextUsedCount >= Number(row.max_uses || 0)) {
    db.prepare('DELETE FROM user_magic_links WHERE token = ?').run(token);
  } else {
    db.prepare('UPDATE user_magic_links SET used_count = ? WHERE token = ?').run(nextUsedCount, token);
  }
}

usersRouter.post('/register', async (req, res) => {
  const db = getDbOrFail(res);
  if (!db) return;

  const {
    username: requestedUsername,
    password,
    name,
    email: rawEmail,
    phone: rawPhone,
    role: requestedRole,
    inviteToken,
  } = req.body || {};

  const email = normalizeEmail(rawEmail);
  const phone = normalizePhone(rawPhone);

  if (!password) {
    return jsonError(res, 400, 'Password is required');
  }
  if (String(password).length < 6) {
    return jsonError(res, 400, 'Password must be at least 6 characters');
  }

  const callerIsAdmin = isAdminRequestCredential(db, req);
  const defaultRole = canonicalSystemRole(process.env.DEFAULT_ROLE, 'user');
  let registrationInvite = null;
  if (!callerIsAdmin) {
    registrationInvite = resolveRegistrationInvite(db, inviteToken || req.headers['x-registration-invite'], { email, phone });
    if (!registrationInvite.ok) {
      return jsonError(res, registrationInvite.status, registrationInvite.message);
    }
  }

  const inviteRole = registrationInvite?.parsed?.role;
  const normalizedInviteRole = canonicalSystemRole(inviteRole);
  const safeInviteRole = ['viewer', 'user', 'moderator', 'admin'].includes(normalizedInviteRole) ? normalizedInviteRole : defaultRole;
  const normalizedRequestedRole = canonicalSystemRole(requestedRole);
  const role = callerIsAdmin && normalizedRequestedRole && VALID_SYSTEM_ROLES.includes(normalizedRequestedRole) ? normalizedRequestedRole : safeInviteRole;
  const autoActivate = process.env.AUTO_ACTIVATE_USERS === 'true';
  const active = (callerIsAdmin || registrationInvite || autoActivate) ? 1 : 2;
  const apiKey = generateApiKey();
  const now = Date.now();
  const hashedPassword = await bcrypt.hash(password, 10);
  const username = requestedUsername && String(requestedUsername).trim()
    ? String(requestedUsername).trim()
    : generateAutoUsername(db, email || phone || name || 'user');

  if (!email && !phone) {
    return jsonError(res, 400, 'Email or phone is required');
  }
  if (email && !isLikelyEmail(email)) {
    return jsonError(res, 400, 'Enter a valid email address');
  }
  if (phone && (phone.length < 7 || phone.length > 15)) {
    return jsonError(res, 400, 'Enter a valid phone number');
  }
  if (email && db.prepare('SELECT id FROM users WHERE email = ?').get(email)) {
    return jsonError(res, 409, 'Email already exists');
  }
  if (phone && db.prepare('SELECT id FROM users WHERE phone = ?').get(phone)) {
    return jsonError(res, 409, 'Phone already exists');
  }

  try {
    const result = db.transaction(() => {
      const insert = db.prepare(
        'INSERT INTO users (username, password, role, active, api_key, name, email, phone, last_active) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
      ).run(username, hashedPassword, role, active, apiKey, name || null, email, phone, now);
      if (registrationInvite?.token) markRegistrationInviteUsed(db, registrationInvite.token);
      return insert;
    })();
    globalDb.logAction(result.lastInsertRowid, username, 'register', { name, email, phone }, req);
    const pending = active === 2;
    res.json({
      success: true,
      message: pending ? 'Registration submitted. An admin will activate your account.' : 'User registered successfully',
      data: {
        id: result.lastInsertRowid,
        username,
        name: name || null,
        email,
        phone,
        role: canonicalSystemRole(role, role),
        apiKey: pending ? null : apiKey,
        pending,
      },
    });
  } catch (error) {
    if (error.message && error.message.includes('UNIQUE constraint')) {
      return jsonError(res, 409, 'Account already exists');
    }
    jsonError(res, 500, 'Database error');
  }
});

usersRouter.get('/users', Auth.api, (req, res) => {
  const db = getDbOrFail(res);
  if (!db) return;
  if (!isSuperAdmin(req.authUser)) return jsonError(res, 403, 'Super admin only');

  try {
    const rows = db.prepare(
      'SELECT id, username, role, active, api_key, name, email, phone, plan, session_limit, last_login_at, last_active, feature_ui_enabled, feature_api_enabled, feature_automation_enabled FROM users ORDER BY id ASC'
    ).all();
    res.json({ success: true, data: (rows || []).map(serializeUserRow) });
  } catch {
    jsonError(res, 500, 'Database error');
  }
});

/* Lightweight teammate directory for the instance "share to user" picker.
 * Registered BEFORE /users/:id so "directory" is not treated as an id. */
usersRouter.get('/users/directory', Auth.api, (req, res) => {
  const db = getDbOrFail(res);
  if (!db) return;
  try {
    const meId = req.authUser?.id == null ? null : Number(req.authUser.id);
    const rows = db.prepare(
      'SELECT id, username, name, role, active FROM users WHERE active = 1 ORDER BY username ASC LIMIT 200'
    ).all();
    res.json({
      success: true,
      data: (rows || [])
        .filter((r) => Number(r.id) !== meId)
        .map((r) => ({ id: r.id, username: r.username, name: r.name || r.username, role: String(r.role || 'user').toLowerCase() })),
    });
  } catch {
    jsonError(res, 500, 'Database error');
  }
});

usersRouter.get('/users/pending/count', Auth.api, (_req, res, next) => next(), (req, res) => {
  const db = getDbOrFail(res);
  if (!db) return;
  if (!isSuperAdmin(req.authUser)) return jsonError(res, 403, 'Super admin only');

  try {
    const row = db.prepare('SELECT COUNT(*) AS count FROM users WHERE active = 2').get();
    res.json({ success: true, data: { count: row?.count || 0 } });
  } catch {
    jsonError(res, 500, 'Database error');
  }
});

usersRouter.put('/users/:id/role', Auth.api, (req, res) => {
  const db = getDbOrFail(res);
  if (!db) return;
  if (!isSuperAdmin(req.authUser)) return jsonError(res, 403, 'Super admin only');

  const { role } = req.body || {};
  const normalizedRole = canonicalSystemRole(role);
  if (!normalizedRole || !VALID_SYSTEM_ROLES.includes(normalizedRole)) {
    return jsonError(res, 400, 'Valid role required: viewer, user, moderator, admin, super_admin');
  }

  try {
    const result = db.prepare('UPDATE users SET role = ? WHERE id = ?').run(normalizedRole, req.params.id);
    if (!result.changes) return jsonError(res, 404, 'User not found');
    res.json({ success: true, message: 'Role updated' });
  } catch {
    jsonError(res, 500, 'Database error');
  }
});

usersRouter.put('/users/:id/active', Auth.api, (req, res) => {
  const db = getDbOrFail(res);
  if (!db) return;
  if (!isSuperAdmin(req.authUser)) return jsonError(res, 403, 'Super admin only');

  const active = req.body?.active ? 1 : 0;
  try {
    const result = db.prepare('UPDATE users SET active = ? WHERE id = ?').run(active, req.params.id);
    if (!result.changes) return jsonError(res, 404, 'User not found');
    res.json({ success: true, message: `User ${active ? 'activated' : 'deactivated'}` });
  } catch {
    jsonError(res, 500, 'Database error');
  }
});

usersRouter.put('/users/:id/features', Auth.api, (req, res) => {
  const db = getDbOrFail(res);
  if (!db) return;
  if (!isSuperAdmin(req.authUser)) return jsonError(res, 403, 'Super admin only');

  try {
    const row = db.prepare(
      'SELECT id, username, feature_ui_enabled, feature_api_enabled, feature_automation_enabled FROM users WHERE id = ?'
    ).get(req.params.id);
    if (!row) return jsonError(res, 404, 'User not found');

    const previous = normalizeUserFeatures(row);
    const next = normalizeFeaturePatch(req.body || {}, row);
    const validation = validateUserFeatures(next);
    if (!validation.ok) return jsonError(res, 400, validation.message);

    const result = db.prepare(
      `UPDATE users
       SET feature_ui_enabled = ?,
           feature_api_enabled = ?,
           feature_automation_enabled = ?
       WHERE id = ?`
    ).run(next.ui ? 1 : 0, next.api ? 1 : 0, next.automation ? 1 : 0, req.params.id);
    if (!result.changes) return jsonError(res, 404, 'User not found');
    const purge = previous.ui && !next.ui ? purgeUserUiData(db, row.id) : null;
    globalDb.logAction(req.authUser?.id || null, req.authUser?.username || null, 'user_features_update', {
      targetUserId: row.id,
      targetUsername: row.username,
      features: next,
      purge,
    }, req);
    res.json({ success: true, message: 'Feature access updated', data: { features: next, purge } });
  } catch {
    jsonError(res, 500, 'Database error');
  }
});

usersRouter.delete('/users/:id', Auth.api, (req, res) => {
  const db = getDbOrFail(res);
  if (!db) return;
  if (!isSuperAdmin(req.authUser)) return jsonError(res, 403, 'Super admin only');

  try {
    const row = db.prepare('SELECT avatar FROM users WHERE id = ?').get(req.params.id);
    if (row?.avatar) {
      const filePath = path.join(process.cwd(), 'public', row.avatar.replace(/^\//, ''));
      try {
        if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
      } catch {}
    }

    const result = db.prepare('DELETE FROM users WHERE id = ?').run(req.params.id);
    if (!result.changes) return jsonError(res, 404, 'User not found');
    res.json({ success: true, message: 'User deleted' });
  } catch {
    jsonError(res, 500, 'Database error');
  }
});

usersRouter.put('/users/:id/plan', Auth.api, (req, res) => {
  const db = getDbOrFail(res);
  if (!db) return;
  if (!isSuperAdmin(req.authUser)) return jsonError(res, 403, 'Super admin only');

  const { plan, session_limit } = req.body || {};
  const validPlans = Plans.PLAN_IDS;
  if (plan && !validPlans.includes(plan)) {
    return jsonError(res, 400, `Invalid plan. Choose one of: ${validPlans.join(', ')}`);
  }

  const updates = [];
  const params = [];
  if (plan) {
    updates.push('plan = ?');
    params.push(plan);
    // Keep the session cap in sync with the assigned package unless the
    // caller also passes an explicit custom limit.
    if (session_limit == null) {
      const planDef = Plans.getPlanDefinition(plan);
      updates.push('session_limit = ?');
      params.push(planDef ? planDef.sessionLimit : 3);
    }
  }
  if (session_limit != null) {
    updates.push('session_limit = ?');
    params.push(parseInt(session_limit, 10) || 3);
  }
  if (!updates.length) return jsonError(res, 400, 'Nothing to update');

  try {
    const result = db.prepare(`UPDATE users SET ${updates.join(', ')} WHERE id = ?`).run(...params, req.params.id);
    if (!result.changes) return jsonError(res, 404, 'User not found');
    const fresh = db.prepare('SELECT id, username, role, plan, session_limit FROM users WHERE id = ?').get(req.params.id);
    res.json({
      success: true,
      message: 'Plan updated',
      data: fresh ? { package: Plans.resolveUserPackage(fresh) } : null,
    });
  } catch {
    jsonError(res, 500, 'Database error');
  }
});

usersRouter.put('/users/:id/password', Auth.api, async (req, res) => {
  const db = getDbOrFail(res);
  if (!db) return;
  if (!isSuperAdmin(req.authUser)) return jsonError(res, 403, 'Super admin only');

  const password = String(req.body?.password || '');
  if (password.length < 6) {
    return jsonError(res, 400, 'Password must be at least 6 characters');
  }

  try {
    const result = db.prepare('UPDATE users SET password = ? WHERE id = ?').run(await bcrypt.hash(password, 10), req.params.id);
    if (!result.changes) return jsonError(res, 404, 'User not found');
    res.json({ success: true, message: 'Password updated' });
  } catch {
    jsonError(res, 500, 'Database error');
  }
});

usersRouter.put('/users/:id/session-limit', Auth.api, (req, res) => {
  const db = getDbOrFail(res);
  if (!db) return;
  if (!isSuperAdmin(req.authUser)) return jsonError(res, 403, 'Super admin only');

  const limit = parseInt(req.body?.session_limit, 10);
  if (!Number.isFinite(limit) || limit < 0) {
    return jsonError(res, 400, 'session_limit must be a non-negative integer');
  }

  try {
    const result = db.prepare('UPDATE users SET session_limit = ? WHERE id = ?').run(limit, req.params.id);
    if (!result.changes) return jsonError(res, 404, 'User not found');
    res.json({ success: true, message: 'Session limit updated' });
  } catch {
    jsonError(res, 500, 'Database error');
  }
});

usersRouter.put('/users/:id/ip-allowlist', Auth.api, (req, res) => {
  const db = getDbOrFail(res);
  if (!db) return;
  if (!isSuperAdmin(req.authUser)) return jsonError(res, 403, 'Super admin only');

  try {
    const result = db.prepare('UPDATE users SET ip_allowlist = ? WHERE id = ?').run(req.body?.ip_allowlist || null, req.params.id);
    if (!result.changes) return jsonError(res, 404, 'User not found');
    res.json({ success: true, message: 'IP allowlist updated' });
  } catch {
    jsonError(res, 500, 'Database error');
  }
});

usersRouter.get('/users/:id', Auth.api, (req, res) => {
  const db = getDbOrFail(res);
  if (!db) return;
  if (!isSuperAdmin(req.authUser)) return jsonError(res, 403, 'Super admin only');

  try {
    const row = db.prepare(
      'SELECT id, username, role, active, api_key, name, email, phone, plan, session_limit, ip_allowlist, last_login_at, last_active, feature_ui_enabled, feature_api_enabled, feature_automation_enabled FROM users WHERE id = ?'
    ).get(req.params.id);
    if (!row) return jsonError(res, 404, 'User not found');
    res.json({ success: true, data: serializeUserRow(row) });
  } catch {
    jsonError(res, 500, 'Database error');
  }
});

usersRouter.post('/users/:id/reset-key', Auth.api, (req, res) => {
  const db = getDbOrFail(res);
  if (!db) return;
  if (!isSuperAdmin(req.authUser)) return jsonError(res, 403, 'Super admin only');

  const newKey = generateApiKey();
  try {
    const result = db.prepare('UPDATE users SET api_key = ? WHERE id = ?').run(newKey, req.params.id);
    if (!result.changes) return jsonError(res, 404, 'User not found');
    res.json({ success: true, message: 'API key reset', data: { api_key: newKey } });
  } catch {
    jsonError(res, 500, 'Database error');
  }
});

usersRouter.get('/users/:id/sessions', Auth.api, (req, res) => {
  const db = getDbOrFail(res);
  if (!db) return;
  if (!isSuperAdmin(req.authUser)) return jsonError(res, 403, 'Super admin only');

  try {
    const row = db.prepare('SELECT id, api_key FROM users WHERE id = ?').get(req.params.id);
    if (!row) return jsonError(res, 404, 'User not found');

    const sessions = manager.getAllSessions()
      .filter((session) => (
        String(session.userId || '') === String(req.params.id)
        || String(session.apiKey || '') === String(row.api_key || '')
      ))
      .map((session) => ({
        sessionId: session.sessionId,
        phoneNumber: session.phoneNumber || null,
        name: session.name || null,
        status: session.status || session.connectionStatus || 'disconnected',
        isConnected: !!session.isConnected,
        createdAt: session.createdAt || null,
        lastActive: session.lastActive || session.lastActiveAt || null,
      }));
    res.json({ success: true, data: sessions });
  } catch (error) {
    jsonError(res, 500, 'Database error');
  }
});

usersRouter.post('/users/:id/revoke-sessions', Auth.api, async (req, res) => {
  const db = getDbOrFail(res);
  if (!db) return;
  if (!isSuperAdmin(req.authUser)) return jsonError(res, 403, 'Super admin only');

  const row = db.prepare('SELECT api_key FROM users WHERE id = ?').get(req.params.id);
  if (!row) return jsonError(res, 404, 'User not found');

  const sessions = manager.getAllSessions().filter((session) => (
    String(session.userId || '') === String(req.params.id) || String(session.apiKey || '') === String(row.api_key || '')
  ));

  for (const session of sessions) {
    try {
      await manager.deleteSession(session.sessionId);
    } catch {}
  }

  res.json({ success: true, message: `${sessions.length} session(s) revoked` });
});

module.exports = usersRouter;
