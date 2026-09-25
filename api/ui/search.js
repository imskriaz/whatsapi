const express = require('express');
const Auth = require('../auth/auth');
const readModel = require('../whatsapp/read');
const { getDbOrFail, jsonError } = require('../core/http');
const { hasSessionAccess } = require('../core/route-utils');

const searchRouter = express.Router();

searchRouter.post('/search-messages', Auth.api, (req, res) => {
  const db = getDbOrFail(res);
  if (!db) return;

  const { sessionId, query, chatId, aiType, limit } = req.body || {};
  if (!sessionId || (!String(query || '').trim() && !String(aiType || '').trim())) {
    return jsonError(res, 400, 'sessionId and query or aiType required');
  }
  if (!hasSessionAccess(db, req.authUser, sessionId)) {
    return jsonError(res, 403, 'Session access denied');
  }

  try {
    const data = readModel.searchMessages({
      sessionId,
      chatId: chatId || null,
      query,
      aiType,
      limit,
    });
    res.json({ success: true, data });
  } catch (error) {
    jsonError(res, 500, error.message);
  }
});

module.exports = searchRouter;
