const express = require('express');
const createWhatsappHelpers = require('./helpers');
const createWhatsappState = require('./state');
const createSendHelpers = require('./send');
const routerSupport = require('./router-support');
const createWhatsappRouterDeps = require('./router-deps');
const registerWhatsappRoutes = require('./router-register');
const manager = require('./manager');
const globalDb = require('../core/db');
const Permissions = require('../core/permissions');
const readModel = require('./read');
const { invalidateUiSessionScopeCache } = require('../ui/shared');
const {
  invalidateSessionAccessCache,
  isAdminUser,
  isSuperAdminUser,
} = require('../core/access');

const router = express.Router();
const { jsonError } = routerSupport;

function getDb() {
  return globalDb.getDb();
}

const {
  getSessionInfoOrDeny,
  getSessionRuntimeOrDeny,
  getAdminSessionRuntimeOrDeny,
  getSessionOrDeny,
} = Permissions.createSessionPermissionHelpers({
  getDb,
  getSessionById: (sessionId) => manager.getSession(sessionId),
  getSessionInfoById: (sessionId) => manager.getSessionSummary(sessionId),
  jsonError,
});
const helpers = createWhatsappHelpers({ readModel, jsonError });
const resolveAccessRequirement = Permissions.resolveAccessRequirement;
const sendHelpers = createSendHelpers({
  getSessionRuntimeOrDeny,
  resolveAccessRequirement,
  requestValue: helpers.requestValue,
  trimText: helpers.trimText,
  parseBoolean: helpers.parseBoolean,
  jsonError,
  sendRouteError: helpers.sendRouteError,
  sanitizeMentions: helpers.sanitizeMentions,
  decodeBase64Buffer: helpers.decodeBase64Buffer,
  toHttpUrl: helpers.toHttpUrl,
  assertContentUrlsPublic: helpers.assertContentUrlsPublic,
  buildVcard: helpers.buildVcard,
  normalizeContactJid: helpers.normalizeContactJid,
  normalizeParticipantList: helpers.normalizeParticipantList,
  normalizeMediaUploadValue: helpers.normalizeMediaUploadValue,
  ensureSessionReady: helpers.ensureSessionReady,
  readModel,
  hasWhatsappResourceAccess: Permissions.hasWhatsappResourceAccess,
  getQuotedMessageForSend: helpers.getQuotedMessageForSend,
});

const state = createWhatsappState({
  getDb,
  normalizeContactJid: helpers.normalizeContactJid,
  digitsOnly: helpers.digitsOnly,
  trimText: helpers.trimText,
  pickContactName: helpers.pickContactName,
});

registerWhatsappRoutes(router, createWhatsappRouterDeps({
  manager,
  globalDb,
  Permissions,
  readModel,
  routerSupport,
  helpers,
  state,
  sendHelpers,
  invalidateSessionAccessCache,
  invalidateUiSessionScopeCache,
  isAdminUser,
  isSuperAdminUser,
  getDb,
  getSessionInfoOrDeny,
  getSessionRuntimeOrDeny,
  getAdminSessionRuntimeOrDeny,
  getSessionOrDeny,
}));

module.exports = router;
