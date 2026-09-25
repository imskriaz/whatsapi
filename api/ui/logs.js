const express = require('express');
const Auth = require('../auth/auth');
const { getDbOrFail, getLogsDbOrFail, jsonError } = require('../core/http');
const Logs = require('./logs-service');
const { isAdmin } = require('../core/route-utils');

const logsRouter = express.Router();

function withDatabases(res, handler) {
  // Early-return after the FIRST failure: attempting a second 503 after
  // headers were already sent throws ERR_HTTP_HEADERS_SENT.
  const db = getDbOrFail(res);
  if (!db) return null;
  const logsDb = getLogsDbOrFail(res);
  if (!logsDb) return null;
  return handler(db, logsDb);
}

function withControlDb(res, handler) {
  const db = getDbOrFail(res);
  if (!db) return null;
  return handler(db);
}

logsRouter.get('/logs', Auth.api, (req, res) => withDatabases(res, (db, logsDb) => {
  try {
    const rows = Logs.listApiLogSummary({
      db,
      logsDb,
      user: req.authUser,
      limit: req.query.limit,
      sessionId: req.query.sessionId,
      userId: req.query.userId,
    });
    res.json({ success: true, data: rows || [] });
  } catch {
    jsonError(res, 500, 'DB error');
  }
}));

logsRouter.get('/logs/api', Auth.api, (req, res) => withDatabases(res, (db, logsDb) => {
  try {
    const rows = Logs.listApiLogs({
      db,
      logsDb,
      user: req.authUser,
      limit: req.query.limit,
      offset: req.query.offset,
    });
    res.json({ success: true, data: rows || [] });
  } catch {
    jsonError(res, 500, 'DB error');
  }
}));

logsRouter.delete('/logs/api', Auth.api, (req, res) => withDatabases(res, (db, logsDb) => {
  try {
    const result = Logs.clearApiLogs({
      db,
      logsDb,
      user: req.authUser,
    });
    res.json({ success: true, message: result.message });
  } catch {
    jsonError(res, 500, 'DB error');
  }
}));

logsRouter.get('/logs/webhook', Auth.api, (req, res) => withDatabases(res, (db, logsDb) => {
  try {
    const rows = Logs.listWebhookLogs({
      db,
      logsDb,
      user: req.authUser,
      limit: req.query.limit,
      offset: req.query.offset,
    });
    res.json({ success: true, data: rows || [] });
  } catch {
    jsonError(res, 500, 'DB error');
  }
}));

logsRouter.delete('/logs/webhook', Auth.api, (req, res) => withDatabases(res, (db, logsDb) => {
  try {
    const result = Logs.clearWebhookLogs({
      db,
      logsDb,
      user: req.authUser,
    });
    res.json({ success: true, message: result.message });
  } catch {
    jsonError(res, 500, 'DB error');
  }
}));

logsRouter.delete('/logs/clear', Auth.api, (req, res) => withDatabases(res, (db, logsDb) => {
  if (!isAdmin(req.authUser)) {
    return jsonError(res, 403, 'Admin only');
  }
  const { sessionId, userId } = req.query;
  if (!sessionId && !userId) {
    return jsonError(res, 400, 'sessionId or userId required');
  }
  try {
    const result = Logs.clearApiLogs({
      db,
      logsDb,
      user: req.authUser,
      sessionId,
      userId,
    });
    res.json({ success: true, message: result.message });
  } catch {
    jsonError(res, 500, 'DB error');
  }
}));

logsRouter.get('/logs/counts', Auth.api, (req, res) => withDatabases(res, (db, logsDb) => {
  try {
    const data = Logs.getLogCounts({
      db,
      logsDb,
      user: req.authUser,
    });
    res.json({ success: true, data });
  } catch {
    jsonError(res, 500, 'DB error');
  }
}));

logsRouter.get('/logs/actions', Auth.api, (req, res) => withDatabases(res, (db, logsDb) => {
  try {
    const rows = Logs.listActionLogs({
      db,
      logsDb,
      user: req.authUser,
      limit: req.query.limit,
      offset: req.query.offset,
    });
    res.json({ success: true, data: rows || [] });
  } catch {
    jsonError(res, 500, 'DB error');
  }
}));

logsRouter.delete('/logs/actions', Auth.api, (req, res) => withDatabases(res, (db, logsDb) => {
  try {
    const result = Logs.clearActionLogs({
      db,
      logsDb,
      user: req.authUser,
    });
    res.json({ success: true, message: result.message });
  } catch {
    jsonError(res, 500, 'DB error');
  }
}));

logsRouter.get('/logs/automation', Auth.api, (req, res) => withDatabases(res, (db, logsDb) => {
  try {
    const rows = Logs.listAutomationLogs({
      db,
      logsDb,
      user: req.authUser,
      limit: req.query.limit,
      offset: req.query.offset,
    });
    res.json({ success: true, data: rows || [] });
  } catch (error) {
    jsonError(res, 500, error.message);
  }
}));

logsRouter.delete('/logs/automation', Auth.api, (req, res) => withDatabases(res, (db, logsDb) => {
  try {
    const result = Logs.clearAutomationLogs({
      db,
      logsDb,
      user: req.authUser,
    });
    res.json({ success: true, message: result.message });
  } catch (error) {
    jsonError(res, 500, error.message);
  }
}));

module.exports = logsRouter;
