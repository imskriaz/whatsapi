const express = require('express');
const Auth = require('../auth/auth');
const globalDb = require('../core/db');
const manager = require('../whatsapp/manager');
const { getQueueSnapshot, sharedBulkJobStore } = require('../whatsapp/que');
const Access = require('../core/access');
const { getDbOrFail, jsonError } = require('../core/http');
const { isSuperAdmin } = require('../core/route-utils');

const controlRouter = express.Router();
const MANAGED_SYSTEM_ROLES = ['viewer', 'user', 'moderator', 'admin', 'super_admin'];

function mapSessionSummary(session) {
  return {
    sessionId: session.sessionId,
    status: session.status,
    isConnected: session.isConnected,
    phoneNumber: session.phoneNumber,
    name: session.name,
    userId: session.user?.id ?? null,
  };
}

controlRouter.get('/role-permissions', Auth.api, (req, res) => {
  const db = getDbOrFail(res);
  if (!db) return;
  if (!isSuperAdmin(req.authUser)) return jsonError(res, 403, 'Super admin only');

  try {
    const rows = db.prepare('SELECT role, capability, allowed FROM role_capabilities ORDER BY role, capability').all();
    const grouped = {};
    for (const row of rows || []) {
      const normalizedRole = Access.normalizeSystemRole(row.role) || row.role;
      if (!grouped[normalizedRole]) grouped[normalizedRole] = {};
      grouped[normalizedRole][row.capability] = row.allowed;
    }
    res.json({ success: true, data: grouped });
  } catch {
    jsonError(res, 500, 'Database error');
  }
});

controlRouter.put('/role-permissions', Auth.api, (req, res) => {
  const db = getDbOrFail(res);
  if (!db) return;
  if (!isSuperAdmin(req.authUser)) return jsonError(res, 403, 'Super admin only');

  const { role, capability, allowed } = req.body || {};
  if (!role || !capability || allowed === undefined) {
    return jsonError(res, 400, 'role, capability and allowed are required');
  }
  const normalizedRole = Access.normalizeSystemRole(role);
  if (!normalizedRole || !MANAGED_SYSTEM_ROLES.includes(normalizedRole)) {
    return jsonError(res, 400, 'role must be viewer|user|moderator|admin|super_admin');
  }

  try {
    db.prepare('INSERT OR REPLACE INTO role_capabilities (role, capability, allowed) VALUES (?,?,?)')
      .run(normalizedRole, capability, allowed ? 1 : 0);
    Access.invalidateRoleCapabilityCache();
    res.json({ success: true, message: 'Permission updated' });
  } catch {
    jsonError(res, 500, 'Database error');
  }
});

controlRouter.get('/session-permissions/:sessionId', Auth.api, (req, res) => {
  const db = getDbOrFail(res);
  if (!db) return;
  if (!isSuperAdmin(req.authUser)) return jsonError(res, 403, 'Super admin only');

  try {
    const rows = db.prepare(
      'SELECT sp.id, sp.user_id, sp.session_id, sp.role, u.username, u.name, u.email, u.phone FROM session_permissions sp JOIN users u ON u.id = sp.user_id WHERE sp.session_id = ?'
    ).all(req.params.sessionId);
    res.json({ success: true, data: (rows || []).map((row) => ({ ...row, role: Access.normalizeSessionRole(row.role) })) });
  } catch (error) {
    jsonError(res, 500, error.message);
  }
});

controlRouter.post('/session-permissions', Auth.api, (req, res) => {
  const db = getDbOrFail(res);
  if (!db) return;
  if (!isSuperAdmin(req.authUser)) return jsonError(res, 403, 'Super admin only');

  const { userId, sessionId, role } = req.body || {};
  if (!userId || !sessionId || !role) {
    return jsonError(res, 400, 'userId, sessionId, role required');
  }
  const normalizedRole = Access.normalizeSessionRole(role);
  if (!['viewer', 'participant', 'manager', 'admin'].includes(normalizedRole)) {
    return jsonError(res, 400, 'role must be viewer|user|manager|admin');
  }

  try {
    db.prepare(
      'INSERT INTO session_permissions (user_id, session_id, role) VALUES (?,?,?) ON CONFLICT(user_id, session_id) DO UPDATE SET role=excluded.role'
    ).run(userId, sessionId, normalizedRole);
    Access.invalidateSessionAccessCache();
    res.json({ success: true, message: 'Permission set' });
  } catch (error) {
    jsonError(res, 500, error.message);
  }
});

controlRouter.delete('/session-permissions/:userId/:sessionId', Auth.api, (req, res) => {
  const db = getDbOrFail(res);
  if (!db) return;
  if (!isSuperAdmin(req.authUser)) return jsonError(res, 403, 'Super admin only');

  try {
    db.prepare('DELETE FROM session_permissions WHERE user_id = ? AND session_id = ?').run(req.params.userId, req.params.sessionId);
    Access.invalidateSessionAccessCache();
    res.json({ success: true, message: 'Permission removed' });
  } catch (error) {
    jsonError(res, 500, error.message);
  }
});

controlRouter.get('/session-permissions', Auth.api, (req, res) => {
  const db = getDbOrFail(res);
  if (!db) return;
  if (!isSuperAdmin(req.authUser)) return jsonError(res, 403, 'Super admin only');

  try {
    const rows = db.prepare(
      'SELECT sp.id, sp.user_id, sp.session_id, sp.role, u.username, u.name, u.email, u.phone FROM session_permissions sp JOIN users u ON u.id = sp.user_id ORDER BY sp.session_id ASC'
    ).all();
    res.json({ success: true, data: (rows || []).map((row) => ({ ...row, role: Access.normalizeSessionRole(row.role) })) });
  } catch (error) {
    jsonError(res, 500, error.message);
  }
});

controlRouter.get('/session-resource-access/:userId/:sessionId', Auth.api, (req, res) => {
  const db = getDbOrFail(res);
  if (!db) return;
  if (!isSuperAdmin(req.authUser)) return jsonError(res, 403, 'Super admin only');

  try {
    const resourceType = Access.normalizeResourceType(req.query.resourceType || 'group');
    if (!resourceType) return jsonError(res, 400, 'Valid resourceType required');
    res.json({ success: true, data: Access.getResourceAccessForUser(db, req.params.userId, req.params.sessionId, resourceType) });
  } catch (error) {
    jsonError(res, 500, error.message);
  }
});

controlRouter.get('/session-resource-access/magic-link/:token/:sessionId', Auth.api, (req, res) => {
  const db = getDbOrFail(res);
  if (!db) return;
  if (!isSuperAdmin(req.authUser)) return jsonError(res, 403, 'Super admin only');

  try {
    const resourceType = Access.normalizeResourceType(req.query.resourceType || 'group');
    if (!resourceType) return jsonError(res, 400, 'Valid resourceType required');
    const rows = db.prepare(
      `SELECT resource_id
       FROM session_resource_access
       WHERE principal_type = 'magic_link' AND principal_id = ? AND session_id = ? AND resource_type = ?
       ORDER BY resource_id ASC`
    ).all(req.params.token, req.params.sessionId, resourceType);
    res.json({ success: true, data: (rows || []).map((row) => row.resource_id) });
  } catch (error) {
    jsonError(res, 500, error.message);
  }
});

controlRouter.post('/session-resource-access', Auth.api, (req, res) => {
  const db = getDbOrFail(res);
  if (!db) return;
  if (!isSuperAdmin(req.authUser)) return jsonError(res, 403, 'Super admin only');

  const { userId, magicLinkToken, sessionId, resourceType, resourceId } = req.body || {};
  const normalizedType = Access.normalizeResourceType(resourceType || 'group');
  if (!sessionId || !normalizedType || !resourceId || (!userId && !magicLinkToken)) {
    return jsonError(res, 400, 'userId or magicLinkToken, sessionId, resourceType, and resourceId required');
  }

  try {
    const ok = magicLinkToken
      ? Access.addResourceAccessForMagicLink(db, magicLinkToken, sessionId, normalizedType, resourceId)
      : Access.addResourceAccessForUser(db, userId, sessionId, normalizedType, resourceId);
    if (!ok) return jsonError(res, 400, 'Could not save resource access');
    res.json({ success: true, message: 'Resource access added' });
  } catch (error) {
    jsonError(res, 500, error.message);
  }
});

controlRouter.delete('/session-resource-access/:userId/:sessionId/:resourceType/:resourceId', Auth.api, (req, res) => {
  const db = getDbOrFail(res);
  if (!db) return;
  if (!isSuperAdmin(req.authUser)) return jsonError(res, 403, 'Super admin only');

  try {
    const ok = Access.removeResourceAccessForUser(db, req.params.userId, req.params.sessionId, req.params.resourceType, req.params.resourceId);
    if (!ok) return jsonError(res, 400, 'Could not remove resource access');
    res.json({ success: true });
  } catch (error) {
    jsonError(res, 500, error.message);
  }
});

controlRouter.delete('/session-resource-access/:userId/:sessionId/:resourceType', Auth.api, (req, res) => {
  const db = getDbOrFail(res);
  if (!db) return;
  if (!isSuperAdmin(req.authUser)) return jsonError(res, 403, 'Super admin only');

  try {
    const ok = Access.removeResourceAccessForUser(db, req.params.userId, req.params.sessionId, req.params.resourceType);
    if (!ok) return jsonError(res, 400, 'Could not clear resource access');
    res.json({ success: true });
  } catch (error) {
    jsonError(res, 500, error.message);
  }
});

controlRouter.delete('/session-resource-access/magic-link/:token/:sessionId/:resourceType/:resourceId', Auth.api, (req, res) => {
  const db = getDbOrFail(res);
  if (!db) return;
  if (!isSuperAdmin(req.authUser)) return jsonError(res, 403, 'Super admin only');

  try {
    const ok = Access.removeResourceAccessForMagicLink(db, req.params.token, req.params.sessionId, req.params.resourceType, req.params.resourceId);
    if (!ok) return jsonError(res, 400, 'Could not remove resource access');
    res.json({ success: true });
  } catch (error) {
    jsonError(res, 500, error.message);
  }
});

controlRouter.delete('/session-resource-access/magic-link/:token/:sessionId/:resourceType', Auth.api, (req, res) => {
  const db = getDbOrFail(res);
  if (!db) return;
  if (!isSuperAdmin(req.authUser)) return jsonError(res, 403, 'Super admin only');

  try {
    const ok = Access.removeResourceAccessForMagicLink(db, req.params.token, req.params.sessionId, req.params.resourceType);
    if (!ok) return jsonError(res, 400, 'Could not clear resource access');
    res.json({ success: true });
  } catch (error) {
    jsonError(res, 500, error.message);
  }
});

controlRouter.get('/admin/sessions', Auth.api, (req, res) => {
  if (!isSuperAdmin(req.authUser)) return jsonError(res, 403, 'Super admin only');

  try {
    const sessions = manager.getAllSessions().map(mapSessionSummary);
    res.json({ success: true, data: sessions });
  } catch (error) {
    jsonError(res, 500, error.message);
  }
});

controlRouter.get('/admin/sessions/:sessionId', Auth.api, (req, res) => {
  if (!isSuperAdmin(req.authUser)) return jsonError(res, 403, 'Super admin only');

  try {
    const summary = manager.getSessionSummary(req.params.sessionId);
    if (!summary) return jsonError(res, 404, 'Session not found');
    res.json({ success: true, data: mapSessionSummary(summary) });
  } catch (error) {
    jsonError(res, 500, error.message);
  }
});

controlRouter.get('/queues', Auth.api, (req, res) => {
  if (!isSuperAdmin(req.authUser)) return jsonError(res, 403, 'Super admin only');

  try {
    const db = globalDb.getDb();
    const sessionId = String(req.query.sessionId || '').trim();
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 50, 1), 200);
    const data = getQueueSnapshot({
      db,
      manager,
      bulkStore: sharedBulkJobStore,
      sessionId,
      limit,
    });
    res.json({ success: true, data });
  } catch (error) {
    jsonError(res, 500, error.message);
  }
});

controlRouter.post('/admin/sessions/:sessionId/connect', Auth.api, async (req, res) => {
  if (!isSuperAdmin(req.authUser)) return jsonError(res, 403, 'Super admin only');

  try {
    const result = await manager.createSession(req.params.sessionId, {});
    res.status(result.success ? 200 : 400).json(result);
  } catch (error) {
    jsonError(res, 500, error.message);
  }
});

controlRouter.post('/admin/sessions/:sessionId/disconnect', Auth.api, async (req, res) => {
  if (!isSuperAdmin(req.authUser)) return jsonError(res, 403, 'Super admin only');

  try {
    const result = await manager.disconnectSession(req.params.sessionId);
    res.status(result.success ? 200 : 404).json(result);
  } catch (error) {
    jsonError(res, 500, error.message);
  }
});

controlRouter.delete('/admin/sessions/:sessionId', Auth.api, async (req, res) => {
  if (!isSuperAdmin(req.authUser)) return jsonError(res, 403, 'Super admin only');

  try {
    const result = await manager.deleteSession(req.params.sessionId);
    res.status(result.success ? 200 : 404).json(result);
  } catch (error) {
    jsonError(res, 500, error.message);
  }
});

controlRouter.get('/qr', Auth.api, async (req, res) => {
  const { url } = req.query;
  if (!url) return jsonError(res, 400, 'url required');

  try {
    const qrcode = require('qrcode');
    const dataUrl = await qrcode.toDataURL(url, {
      width: 300,
      margin: 2,
      color: { dark: '#000000', light: '#ffffff' },
    });
    res.json({ success: true, data: { dataUrl } });
  } catch (error) {
    jsonError(res, 500, error.message);
  }
});

module.exports = controlRouter;
