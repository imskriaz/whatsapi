const globalDb = require('./db');

function jsonError(res, status, message, extra = {}) {
  return res.status(status).json({ success: false, message, ...extra });
}

function getDbOrFail(res) {
  const db = globalDb.getDb();
  if (!db) {
    jsonError(res, 503, 'Database not initialized');
    return null;
  }
  return db;
}

function getLogsDbOrFail(res) {
  const logsDb = globalDb.getLogsDb();
  if (!logsDb) {
    jsonError(res, 503, 'Logs database not initialized');
    return null;
  }
  return logsDb;
}

module.exports = {
  getDbOrFail,
  getLogsDbOrFail,
  jsonError,
};
