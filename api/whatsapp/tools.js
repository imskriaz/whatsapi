const express = require('express');
const Auth = require('../auth/auth');
const Access = require('../core/access');
const Permissions = require('../core/permissions');
const { getDbOrFail, jsonError } = require('../core/http');
const {
  getAccessibleSessionIds,
  hasSessionAdminAccess,
  isAdmin,
} = require('../core/route-utils');
const {
  cancelScheduledMessage,
  createScheduledMessage,
  getScheduledMessage,
  listScheduledMessages,
  sendScheduledMessageNow,
  updateScheduledMessage,
} = require('./que');
const manager = require('./manager');

const whatsappToolsRouter = express.Router();

function readWhatsAppResourceAccess(req, res, resourceType, resourceId) {
  const db = getDbOrFail(res);
  if (!db) return null;

  const sessionId = String(req.query.sessionId || '').trim();
  if (!sessionId) return jsonError(res, 400, 'sessionId required');
  if (!hasSessionAdminAccess(db, req.authUser, sessionId)) {
    return jsonError(res, 403, 'Session access denied');
  }

  try {
    res.json({ success: true, data: Access.getResourceAccessState(db, sessionId, resourceType, resourceId) });
  } catch (error) {
    jsonError(res, 500, error.message);
  }
  return null;
}

function writeWhatsAppResourceAccess(req, res, resourceType, resourceId) {
  const db = getDbOrFail(res);
  if (!db) return null;

  const { sessionId, allowedUserIds, allowedMagicLinkTokens } = req.body || {};
  if (!sessionId) return jsonError(res, 400, 'sessionId required');
  if (!Array.isArray(allowedUserIds)) return jsonError(res, 400, 'allowedUserIds must be an array');
  if (allowedMagicLinkTokens !== undefined && !Array.isArray(allowedMagicLinkTokens)) {
    return jsonError(res, 400, 'allowedMagicLinkTokens must be an array');
  }
  if (!hasSessionAdminAccess(db, req.authUser, sessionId)) {
    return jsonError(res, 403, 'Session access denied');
  }

  try {
    const delegatedUserIds = new Set(
      Access.getDelegatedUsersForSession(db, sessionId)
        .filter((row) => row.role !== 'admin')
        .map((row) => Number(row.id))
    );
    const allowedUsers = (allowedUserIds || []).map((value) => parseInt(value, 10)).filter((value) => delegatedUserIds.has(value));
    const knownMagicLinks = new Set(Access.getSessionMagicLinks(db, sessionId).map((row) => row.token));
    const allowedTokens = (allowedMagicLinkTokens || []).map((value) => String(value || '').trim()).filter((value) => knownMagicLinks.has(value));
    Access.replaceResourceAccess(db, sessionId, resourceType, allowedUsers, resourceId, allowedTokens);
    res.json({ success: true });
  } catch (error) {
    jsonError(res, 500, error.message);
  }
  return null;
}

whatsappToolsRouter.get('/groups/:groupJid/access', Auth.api, (req, res) => (
  readWhatsAppResourceAccess(req, res, 'group', req.params.groupJid)
));

whatsappToolsRouter.put('/groups/:groupJid/access', Auth.api, (req, res) => (
  writeWhatsAppResourceAccess(req, res, 'group', req.params.groupJid)
));

whatsappToolsRouter.get('/communities/:communityJid/access', Auth.api, (req, res) => (
  readWhatsAppResourceAccess(req, res, 'community', req.params.communityJid)
));

whatsappToolsRouter.put('/communities/:communityJid/access', Auth.api, (req, res) => (
  writeWhatsAppResourceAccess(req, res, 'community', req.params.communityJid)
));

whatsappToolsRouter.get('/newsletters/:newsletterJid/access', Auth.api, (req, res) => (
  readWhatsAppResourceAccess(req, res, 'channel', req.params.newsletterJid)
));

whatsappToolsRouter.put('/newsletters/:newsletterJid/access', Auth.api, (req, res) => (
  writeWhatsAppResourceAccess(req, res, 'channel', req.params.newsletterJid)
));

whatsappToolsRouter.post('/messages/schedule', Auth.api, (req, res) => {
  const db = getDbOrFail(res);
  if (!db) return;

  const { sessionId, chatId, message, mediaUrl, replyTo, mentionedJids, sendAt } = req.body || {};
  if (!sessionId || !chatId || !sendAt) {
    return jsonError(res, 400, 'sessionId, chatId, and sendAt are required');
  }
  if (!Permissions.hasWhatsappCapability(db, req.authUser, sessionId, 'scheduled_messages', 'viewer')) {
    return jsonError(res, 403, 'Session capability denied');
  }

  try {
    const data = createScheduledMessage(db, {
      sessionId,
      chatId,
      message,
      mediaUrl,
      replyTo,
      mentionedJids,
      sendAt,
      createdBy: req.authUser.id || null,
    });
    res.json({ success: true, message: 'Message scheduled', data });
  } catch (error) {
    jsonError(res, /required|future time|must not target|valid http/i.test(error.message) ? 400 : 500, error.message);
  }
});

whatsappToolsRouter.get('/messages/scheduled', Auth.api, (req, res) => {
  const db = getDbOrFail(res);
  if (!db) return;

  const sessionId = req.query.sessionId ? String(req.query.sessionId) : null;
  const chatId = req.query.chatId ? String(req.query.chatId) : '';
  if (sessionId && !Permissions.hasWhatsappCapability(db, req.authUser, sessionId, 'scheduled_messages', 'viewer')) {
    return jsonError(res, 403, 'Session capability denied');
  }

  try {
    let rows = [];
    if (sessionId) {
      rows = listScheduledMessages(db, { sessionId, chatId, limit: 200 });
    } else if (isAdmin(req.authUser)) {
      rows = listScheduledMessages(db, { chatId, limit: 200 });
    } else {
      const sessionIds = getAccessibleSessionIds(db, req.authUser)
        .filter((id) => Permissions.hasWhatsappCapability(db, req.authUser, id, 'scheduled_messages', 'viewer'));
      if (!sessionIds.length) return res.json({ success: true, data: [] });
      rows = listScheduledMessages(db, { sessionIds, chatId, limit: 200 });
    }
    res.json({ success: true, data: rows || [] });
  } catch (error) {
    jsonError(res, 500, error.message);
  }
});

whatsappToolsRouter.delete('/messages/scheduled/:id', Auth.api, (req, res) => {
  const db = getDbOrFail(res);
  if (!db) return;

  try {
    const row = getScheduledMessage(db, req.params.id);
    if (!row) return jsonError(res, 404, 'Not found or already sent');
    if (!Permissions.hasWhatsappCapability(db, req.authUser, row.sessionId, 'scheduled_messages', 'viewer')) {
      return jsonError(res, 403, 'Session capability denied');
    }
    const result = cancelScheduledMessage(db, req.params.id);
    if (!result.changes) return jsonError(res, 404, 'Not found or already sent');
    res.json({ success: true, message: 'Deleted' });
  } catch (error) {
    jsonError(res, 500, error.message);
  }
});

whatsappToolsRouter.post('/messages/scheduled/:id/send-now', Auth.api, async (req, res) => {
  const db = getDbOrFail(res);
  if (!db) return;

  try {
    const row = getScheduledMessage(db, req.params.id);
    if (!row) return jsonError(res, 404, 'Not found or already sent');
    if (!Permissions.hasWhatsappCapability(db, req.authUser, row.sessionId, 'scheduled_messages', 'viewer')) {
      return jsonError(res, 403, 'Session capability denied');
    }
    const data = await sendScheduledMessageNow({ db, manager, id: req.params.id });
    res.json({ success: true, message: 'Sent now', data: data?.row || row });
  } catch (error) {
    const message = error?.message || String(error);
    const status = /not found|already sent/i.test(message)
      ? 404
      : /pending|failed|sent now/i.test(message)
        ? 400
        : /not connected/i.test(message)
          ? 409
          : 500;
    jsonError(res, status, message);
  }
});

function editScheduledMessageRoute(req, res) {
  const db = getDbOrFail(res);
  if (!db) return;

  try {
    const row = getScheduledMessage(db, req.params.id);
    if (!row) return jsonError(res, 404, 'Not found');
    if (!Permissions.hasWhatsappCapability(db, req.authUser, row.sessionId, 'scheduled_messages', 'viewer')) {
      return jsonError(res, 403, 'Session capability denied');
    }
    const updates = {};
    ['message', 'mediaUrl', 'replyTo', 'mentionedJids', 'sendAt'].forEach((key) => {
      if (Object.prototype.hasOwnProperty.call(req.body || {}, key)) updates[key] = req.body[key];
    });
    const data = updateScheduledMessage(db, req.params.id, updates);
    res.json({ success: true, message: 'Scheduled message updated', data });
  } catch (error) {
    jsonError(res, /required|future time|pending|failed|not found/i.test(error.message) ? 400 : 500, error.message);
  }
}

whatsappToolsRouter.patch('/messages/scheduled/:id', Auth.api, editScheduledMessageRoute);
whatsappToolsRouter.put('/messages/scheduled/:id', Auth.api, editScheduledMessageRoute);

module.exports = whatsappToolsRouter;
