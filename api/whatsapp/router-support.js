const Permissions = require('../core/permissions');

const ADMIN_RECOVERY_ACTIONS = new Set([
  'fetchMessageHistory',
  'requestPlaceholderResend',
  'updateMediaMessage',
  'readMessages',
  'sendReceipt',
  'sendReceipts',
  'refreshMediaConn',
  'resyncAppState',
  'cleanDirtyBits',
  'appPatch',
]);

const ADMIN_DEBUG_ACTIONS = new Set([
  'relayMessage',
  'sendMessageAck',
  'sendRetryRequest',
  'getPrivacyTokens',
  'assertSessions',
  'sendPeerDataOperationMessage',
  'createParticipantNodes',
  'getUSyncDevices',
  'query',
  'sendRawMessage',
  'sendNode',
  'sendWAMBuffer',
  'uploadPreKeys',
  'uploadPreKeysToServerIfRequired',
  'digestKeyBundle',
  'rotateSignedPreKey',
  'executeUSyncQuery',
]);

const APP_PATCH_TYPES = new Set(['critical_block', 'critical_unblock_low', 'regular_high', 'regular_low', 'regular']);
const APP_STATE_COLLECTIONS = new Set(['critical_block', 'critical_unblock_low', 'regular_high', 'regular_low', 'regular']);
const DIRTY_BIT_TYPES = new Set(['account_sync', 'groups']);
const CALL_LINK_PREFIX = {
  audio: 'https://call.whatsapp.com/voice/',
  video: 'https://call.whatsapp.com/video/',
};

function isMagic(req) {
  return !!req?.authUser?.magicMode;
}

function jsonError(res, status, message) {
  return res.status(status).json({ success: false, message });
}

function filterSessionsForUser({ getDb }, req, sessions) {
  return Permissions.filterAccessibleSessions(getDb(), req.authUser, sessions);
}

function chatListInput(requestValue, req) {
  return {
    type: String(requestValue(req, 'type') || 'all'),
    search: String(requestValue(req, 'query', 'search') || ''),
    limit: Math.min(Math.max(parseInt(requestValue(req, 'limit'), 10) || 50, 1), 200),
    offset: Math.max(parseInt(requestValue(req, 'offset'), 10) || 0, 0),
  };
}

function sendChatList({ getSessionInfoOrDeny, readModel, requestValue, jsonError }, req, res, mode = 'overview') {
  const sessionInfo = getSessionInfoOrDeny(req, res, 'viewer', 'read_messages');
  if (!sessionInfo) return;

  try {
    const input = chatListInput(requestValue, req);
    const data = readModel.listChats({
      sessionId: sessionInfo.sessionId,
      user: req.authUser,
      type: input.type,
      search: mode === 'search' ? input.search : '',
      limit: input.limit,
      offset: input.offset,
    });
    res.json({ success: true, data });
  } catch (error) {
    jsonError(res, 500, error.message);
  }
}

module.exports = {
  ADMIN_RECOVERY_ACTIONS,
  ADMIN_DEBUG_ACTIONS,
  APP_PATCH_TYPES,
  APP_STATE_COLLECTIONS,
  DIRTY_BIT_TYPES,
  CALL_LINK_PREFIX,
  isMagic,
  jsonError,
  filterSessionsForUser,
  chatListInput,
  sendChatList,
};
