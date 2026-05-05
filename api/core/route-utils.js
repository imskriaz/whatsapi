const Access = require('./access');
const Permissions = require('./permissions');

function isAdmin(user) {
  return Access.isAdminUser(user);
}

function isSuperAdmin(user) {
  return Access.isSuperAdminUser(user);
}

function getAccessibleSessionIds(db, user) {
  return Access.getAccessibleSessionIds(db, user);
}

function buildInClause(column, values) {
  if (!values.length) {
    return { clause: ' AND 1 = 0', params: [] };
  }
  return {
    clause: ` AND ${column} IN (${values.map(() => '?').join(',')})`,
    params: values,
  };
}

function hasSessionAccess(db, user, sessionId) {
  if (!sessionId) return false;
  return Permissions.hasWhatsappAccess(db, user, String(sessionId), 'viewer');
}

function hasSessionAdminAccess(db, user, sessionId) {
  if (!sessionId) return false;
  return Permissions.hasWhatsappAccess(db, user, String(sessionId), 'admin');
}

module.exports = {
  buildInClause,
  getAccessibleSessionIds,
  hasSessionAccess,
  hasSessionAdminAccess,
  isAdmin,
  isSuperAdmin,
};
