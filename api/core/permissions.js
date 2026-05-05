const Access = require('./access');
const {
  isJidGroup,
  isJidNewsletter,
  isJidStatusBroadcast,
  jidNormalizedUser,
} = require('@whiskeysockets/baileys');

function resolveAccessRequirement(requiredRoleOrOptions = 'viewer', capability = '') {
  if (requiredRoleOrOptions && typeof requiredRoleOrOptions === 'object') {
    return {
      requiredRole: String(requiredRoleOrOptions.requiredRole || requiredRoleOrOptions.role || '').trim() || 'viewer',
      capability: String(requiredRoleOrOptions.capability || capability || '').trim(),
    };
  }
  return {
    requiredRole: String(requiredRoleOrOptions || '').trim() || 'viewer',
    capability: String(capability || '').trim(),
  };
}

function getRequestValue(req, key) {
  if (req?.body && Object.prototype.hasOwnProperty.call(req.body, key) && req.body[key] !== undefined) return req.body[key];
  if (req?.query && Object.prototype.hasOwnProperty.call(req.query, key) && req.query[key] !== undefined) return req.query[key];
  if (req?.params && Object.prototype.hasOwnProperty.call(req.params, key) && req.params[key] !== undefined) return req.params[key];
  return undefined;
}

function getRequestSessionId(req, ...keys) {
  const candidates = keys.length ? keys : ['sessionId'];
  for (const key of candidates) {
    const value = getRequestValue(req, key);
    if (value !== undefined) return String(value || '').trim();
  }
  return '';
}

function normalizeRequestResourceId(value) {
  const text = String(value || '').trim();
  if (!text) return '';
  try {
    return jidNormalizedUser(text) || text;
  } catch {
    return text;
  }
}

function parseMagicUrlScope(value) {
  const raw = String(value || '').trim();
  if (!raw) return { screen: 'chats', overlay: '', chatId: '' };
  try {
    const url = new URL(raw, 'http://whatsapi.local');
    return {
      screen: String(url.searchParams.get('screen') || 'chats').trim().toLowerCase() || 'chats',
      overlay: String(url.searchParams.get('overlay') || '').trim().toLowerCase(),
      chatId: normalizeRequestResourceId(url.searchParams.get('chat') || ''),
    };
  } catch {
    try {
      const query = raw.includes('?') ? raw.slice(raw.indexOf('?') + 1) : raw;
      const params = new URLSearchParams(query);
      return {
        screen: String(params.get('screen') || 'chats').trim().toLowerCase() || 'chats',
        overlay: String(params.get('overlay') || '').trim().toLowerCase(),
        chatId: normalizeRequestResourceId(params.get('chat') || ''),
      };
    } catch {
      return { screen: 'chats', overlay: '', chatId: '' };
    }
  }
}

function requestResourceTypeForTarget(target) {
  const normalized = normalizeRequestResourceId(target);
  if (!normalized) return null;
  if (isJidStatusBroadcast(normalized)) return 'status';
  if (isJidNewsletter(normalized)) return 'channel';
  if (isJidGroup(normalized)) return 'group';
  return 'contact';
}

const REQUEST_TARGET_KEYS = [
  'chatId',
  'jid',
  'groupId',
  'communityId',
  'newsletterJid',
  'channelJid',
  'toChatId',
  'messageChatId',
  'sourceChatId',
  'fromChatId',
  'messageJid',
  'target',
];

function requestPath(req) {
  const raw = String(req?.path || req?.originalUrl || req?.url || '').split('?')[0];
  return raw.replace(/^\/api(?=\/|$)/, '') || raw || '';
}

function requestTargetEntries(req) {
  return REQUEST_TARGET_KEYS
    .map((key) => {
      const value = getRequestValue(req, key);
      if (value === undefined || value === null || value === '') return null;
      const targetId = normalizeRequestResourceId(value);
      if (!targetId) return null;
      return { key, targetId, targetType: requestResourceTypeForTarget(targetId) };
    })
    .filter(Boolean);
}

function urlScopeRouteViolation(user, req, path, targetEntries = requestTargetEntries(req)) {
  const scopedType = Access.normalizeResourceType(user?.magicResourceType);
  if (scopedType !== 'url') return null;

  const scope = parseMagicUrlScope(user.magicResourceId);
  const overlay = String(scope.overlay || '').trim().toLowerCase();
  const screen = String(scope.screen || 'chats').trim().toLowerCase() || 'chats';
  const hasChatScope = !!scope.chatId;

  if (/^\/sessions(?:\/|$)/.test(path)) return null;

  if (overlay && !['', 'chat', 'chats'].includes(overlay)) {
    return { reason: 'url_scope_overlay_surface_denied', overlay, path };
  }

  if (hasChatScope) {
    if (/^\/(?:chats|send)(?:\/|$)/.test(path)) return null;
    if (targetEntries.some((entry) => Access.resourceIdsMatch(entry.targetId, scope.chatId))) return null;
    return { reason: 'url_scope_chat_surface_denied', screen, path };
  }

  const allowedByScreen = {
    chats: [/^\/chats(?:\/|$)/],
    contacts: [/^\/contacts(?:\/|$)/, /^\/profile(?:\/|$)/],
    status: [/^\/status(?:\/|$)/],
    channels: [/^\/newsletters(?:\/|$)/],
    communities: [/^\/communities(?:\/|$)/, /^\/groups(?:\/|$)/, /^\/invites(?:\/|$)/, /^\/sync\/participating(?:\/|$)/],
  };
  const allowed = allowedByScreen[screen] || allowedByScreen.chats;
  if (allowed.some((pattern) => pattern.test(path))) return null;
  return { reason: 'url_scope_screen_surface_denied', screen, path };
}

function magicRouteFamilyViolation(user, req) {
  if (!user?.magicMode) return null;
  const path = requestPath(req);
  const role = Access.normalizeMagicLinkRole(user.role);
  const targetEntries = requestTargetEntries(req);
  const urlViolation = urlScopeRouteViolation(user, req, path, targetEntries);
  if (urlViolation) return urlViolation;

  if (role === 'support') {
    const groupTarget = targetEntries.find((entry) => entry.targetType === 'group');
    if (groupTarget) return { reason: 'support_group_target', ...groupTarget };
    if (/^\/(?:groups|communities|sync\/participating|invites)(?:\/|$)/.test(path)) {
      return { reason: 'support_group_surface', path };
    }
    return null;
  }

  if (role !== 'group_operator') return null;
  const scopedType = Access.normalizeResourceType(user.magicResourceType);
  const scopedId = normalizeRequestResourceId(user.magicResourceId);
  if (scopedType !== 'group' || !scopedId) return { reason: 'invalid_group_operator_scope', path };

  if (/^\/(?:contacts|communities|newsletters|business|profile|calls)(?:\/|$)/.test(path)) {
    return { reason: 'group_operator_surface_denied', path };
  }
  if (/^\/status\/send(?:\/|$)/.test(path)) {
    return { reason: 'group_operator_surface_denied', path };
  }
  if (/^\/sync\/participating(?:\/|$)/.test(path)) {
    return { reason: 'group_operator_surface_denied', path };
  }
  if (/^\/groups\/(?:create|join)(?:\/|$)/.test(path)) {
    return { reason: 'group_operator_group_discovery_denied', path };
  }
  return null;
}

function scopedMagicResourceViolation(user, req) {
  if (!user?.magicMode || !user.magicResourceId) return null;
  const scopedType = Access.normalizeResourceType(user.magicResourceType);
  if (scopedType === 'url') {
    const scope = parseMagicUrlScope(user.magicResourceId);
    const scopedChatId = scope.chatId;
    const targetEntries = requestTargetEntries(req);
    if (!targetEntries.length) return null;
    if (!scopedChatId) {
      const allowedTargetTypes = {
        chats: new Set(['contact', 'group', 'channel']),
        contacts: new Set(['contact']),
        status: new Set(['status']),
        channels: new Set(['channel']),
        communities: new Set(['group']),
      }[scope.screen] || new Set();
      if (!allowedTargetTypes.size) return { reason: 'url_scope_has_no_target_family' };
      for (const { key, targetId, targetType } of targetEntries) {
        if (!targetType || !allowedTargetTypes.has(Access.normalizeResourceType(targetType) || targetType)) {
          return { reason: 'url_scope_target_family_mismatch', key, targetId, targetType };
        }
      }
      return null;
    }
    for (const { key, targetId } of targetEntries) {
      if (!Access.resourceIdsMatch(targetId, scopedChatId)) return { reason: 'url_scope_mismatch', key, targetId };
    }
    return null;
  }
  const scopedId = normalizeRequestResourceId(user.magicResourceId);
  if (!scopedType || !scopedId) return { reason: 'invalid_scope' };

  for (const { key, targetId, targetType } of requestTargetEntries(req)) {
    if (targetType === 'status' || targetType === 'contact') {
      return { reason: 'target_denied', key, targetId };
    }
    if (targetType && Access.normalizeResourceType(targetType) !== scopedType) {
      return { reason: 'type_mismatch', key, targetId };
    }
    if (!Access.resourceIdsMatch(targetId, scopedId)) {
      return { reason: 'resource_mismatch', key, targetId };
    }
  }
  return null;
}

function resolveSystemCapabilityRole(user, sessionRole = 'viewer') {
  return Access.resolveSessionCapabilityRole(user, sessionRole);
}

function hasSystemCapability(db, user, capability, sessionRole = 'viewer') {
  const normalizedCapability = String(capability || '').trim();
  if (!normalizedCapability) return true;
  return Access.roleAllowsCapability(db, resolveSystemCapabilityRole(user, sessionRole), normalizedCapability);
}

function hasWhatsappAccess(db, user, sessionRef, requiredRole = 'viewer') {
  return Access.hasSessionAccess(db, user, sessionRef, requiredRole);
}

function hasWhatsappCapability(db, user, sessionRef, capability, requiredRole = 'viewer') {
  const normalizedCapability = String(capability || '').trim();
  if (!normalizedCapability) return hasWhatsappAccess(db, user, sessionRef, requiredRole);
  const sessionRole = Access.getSessionAccessRole(db, user, sessionRef);
  if (!Access.roleMeetsRequirement(sessionRole, requiredRole)) return false;
  return hasSystemCapability(db, user, normalizedCapability, sessionRole);
}

function hasWhatsappResourceAccess(db, user, sessionRef, resourceType, resourceId, requiredRole = 'viewer') {
  return Access.hasResourceAccess(db, user, sessionRef, resourceType, resourceId, requiredRole);
}

function filterAccessibleSessions(db, user, sessions = []) {
  if (!user || Access.isSuperAdminUser(user)) return sessions;
  return sessions.filter((session) => hasWhatsappAccess(db, user, session, 'viewer'));
}

function filterOwnedAndSharedSessions(db, user, sessions = []) {
  if (!user) return [];
  if (user.magicMode) {
    const scopedSessionId = String(user.scopedSessionId || '').trim();
    if (!scopedSessionId) return [];
    return sessions.filter((session) => String(session?.sessionId || session?.id || '').trim() === scopedSessionId);
  }
  if (!db || user.id == null) return [];

  let sharedSessionIds = new Set();
  try {
    sharedSessionIds = new Set(
      (db.prepare('SELECT session_id FROM session_permissions WHERE user_id = ?').all(user.id) || [])
        .map((row) => String(row?.session_id || '').trim())
        .filter(Boolean)
    );
  } catch {}

  return sessions.filter((session) => {
    const sessionId = String(session?.sessionId || session?.id || '').trim();
    if (!sessionId) return false;
    const ownerId = Access.getSessionOwnerId(db, session);
    if (ownerId && String(ownerId) === String(user.id)) return true;
    return sharedSessionIds.has(sessionId);
  });
}

function createSessionPermissionHelpers({ getDb, getSessionById, getSessionInfoById = null, jsonError }) {
  function denySessionAccess(res, access) {
    jsonError(res, 403, access.capability ? 'Session capability denied' : 'Session access denied');
    return null;
  }

  function getSessionInfoOrDeny(req, res, requiredRoleOrOptions = 'viewer', capability = '') {
    const access = resolveAccessRequirement(requiredRoleOrOptions, capability);
    const sessionId = getRequestSessionId(req, 'sessionId');
    if (!sessionId) {
      jsonError(res, 400, 'sessionId is required');
      return null;
    }
    const sessionInfo = typeof getSessionInfoById === 'function'
      ? (getSessionInfoById(sessionId) || { sessionId })
      : ((getSessionById(sessionId)?.getInfo?.()) || { sessionId });
    if (!hasWhatsappCapability(getDb(), req.authUser, sessionInfo, access.capability, access.requiredRole)) {
      return denySessionAccess(res, access);
    }
    if (magicRouteFamilyViolation(req.authUser, req)) {
      jsonError(res, 403, 'Magic link is restricted to its shared resource');
      return null;
    }
    if (scopedMagicResourceViolation(req.authUser, req)) {
      jsonError(res, 403, 'Magic link is restricted to its shared resource');
      return null;
    }
    return sessionInfo;
  }

  function getSessionRuntimeOrDeny(req, res, requiredRoleOrOptions = 'viewer', capability = '') {
    const sessionInfo = getSessionInfoOrDeny(req, res, requiredRoleOrOptions, capability);
    if (!sessionInfo) return null;
    const session = getSessionById(sessionInfo.sessionId);
    if (!session) {
      jsonError(res, 404, 'Session not found');
      return null;
    }
    return { session, sessionInfo };
  }

  function getAdminSessionRuntimeOrDeny(req, res, requiredRoleOrOptions = 'admin', capability = 'manage_sessions') {
    if (!Access.isAdminUser(req.authUser)) {
      jsonError(res, 403, 'Admin access required');
      return null;
    }
    return getSessionRuntimeOrDeny(req, res, requiredRoleOrOptions, capability);
  }

  function getSessionOrDeny(req, res, requiredRoleOrOptions = 'viewer', capability = '') {
    const access = resolveAccessRequirement(requiredRoleOrOptions, capability);
    const sessionId = getRequestSessionId(req, 'sessionId');
    const sessionInfo = typeof getSessionInfoById === 'function'
      ? getSessionInfoById(sessionId)
      : null;
    if (!sessionInfo) {
      jsonError(res, 404, 'Session not found');
      return null;
    }
    if (!hasWhatsappCapability(getDb(), req.authUser, sessionInfo, access.capability, access.requiredRole)) {
      return denySessionAccess(res, access);
    }
    const session = sessionId ? getSessionById(sessionId) : null;
    if (!session) {
      jsonError(res, 404, 'Session not found');
      return null;
    }
    return session;
  }

  return {
    getSessionInfoOrDeny,
    getSessionRuntimeOrDeny,
    getAdminSessionRuntimeOrDeny,
    getSessionOrDeny,
  };
}

module.exports = {
  createSessionPermissionHelpers,
  filterAccessibleSessions,
  filterOwnedAndSharedSessions,
  getRequestSessionId,
  magicRouteFamilyViolation,
  scopedMagicResourceViolation,
  hasSystemCapability,
  hasWhatsappAccess,
  hasWhatsappCapability,
  hasWhatsappResourceAccess,
  resolveAccessRequirement,
  resolveSystemCapabilityRole,
};
