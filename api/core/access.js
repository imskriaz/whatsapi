const { chatRouteIdsMatch } = require('./route-id');

const SESSION_ROLE_RANK = {
  viewer: 0,
  participant: 1,
  manager: 2,
  // admin must strictly outrank manager: a delegated session "manager" must not
  // satisfy requiredRole:'admin' checks (magic-link creation, ACL management).
  admin: 3,
};

const RESOURCE_TYPE_ALIASES = {
  group: 'group',
  groups: 'group',
  community: 'community',
  communities: 'community',
  channel: 'channel',
  channels: 'channel',
  newsletter: 'channel',
  newsletters: 'channel',
  url: 'url',
  route: 'url',
  page: 'url',
};

const PRINCIPAL_TYPES = {
  user: 'user',
  magicLink: 'magic_link',
};
const SYSTEM_ROLE_IDS = ['viewer', 'user', 'moderator', 'admin', 'super_admin'];
const accessibleSessionCache = new Map();
const sessionOwnerCache = new Map();
const sessionRoleCache = new Map();
const resourceAccessCache = new Map();
const roleCapabilityCache = new Map();
const ACCESSIBLE_SESSION_CACHE_IDLE_MS = Math.max(Number(process.env.ACCESSIBLE_SESSION_CACHE_IDLE_MS || 120000) || 120000, 10000);
const ACCESSIBLE_SESSION_CACHE_MAX = Math.max(Number(process.env.ACCESSIBLE_SESSION_CACHE_MAX || 128) || 128, 16);
const SESSION_OWNER_CACHE_MAX = Math.max(Number(process.env.SESSION_OWNER_CACHE_MAX || 256) || 256, 32);
const SESSION_ROLE_CACHE_MAX = Math.max(Number(process.env.SESSION_ROLE_CACHE_MAX || 512) || 512, 64);
const RESOURCE_ACCESS_CACHE_MAX = Math.max(Number(process.env.RESOURCE_ACCESS_CACHE_MAX || 512) || 512, 64);
const ROLE_CAPABILITY_CACHE_MAX = Math.max(Number(process.env.ROLE_CAPABILITY_CACHE_MAX || 512) || 512, 64);
const DEFAULT_ROLE_CAPABILITIES = {
  viewer: { create_magic_links: 0, manage_links: 0 },
  public: { create_magic_links: 0, manage_links: 0 },
  user: { create_magic_links: 1, manage_links: 1 },
  moderator: { create_magic_links: 1, manage_links: 1 },
  admin: { create_magic_links: 1, manage_links: 1 },
  super_admin: { create_magic_links: 1, manage_links: 1 },
};

function getAccessibleSessionCacheKey(user) {
  if (!user) return '';
  if (isSuperAdminUser(user)) return 'super_admin';
  if (!user.id) return '';
  return `user:${user.id}`;
}

function trimAccessibleSessionCache(now = Date.now(), preserveKey = '') {
  for (const [key, entry] of accessibleSessionCache.entries()) {
    if (key === preserveKey) continue;
    if (!entry || (now - Number(entry.lastUsedAt || 0)) >= ACCESSIBLE_SESSION_CACHE_IDLE_MS) {
      accessibleSessionCache.delete(key);
    }
  }

  while (accessibleSessionCache.size > ACCESSIBLE_SESSION_CACHE_MAX) {
    const oldest = [...accessibleSessionCache.entries()]
      .filter(([key]) => key !== preserveKey)
      .sort((a, b) => Number(a[1]?.lastUsedAt || 0) - Number(b[1]?.lastUsedAt || 0))[0];
    if (!oldest) break;
    accessibleSessionCache.delete(oldest[0]);
  }
}

function trimSimpleCache(cache, maxEntries, now = Date.now(), preserveKey = '') {
  for (const [key, entry] of cache.entries()) {
    if (key === preserveKey) continue;
    if (!entry || (now - Number(entry.lastUsedAt || 0)) >= ACCESSIBLE_SESSION_CACHE_IDLE_MS) {
      cache.delete(key);
    }
  }

  while (cache.size > maxEntries) {
    const oldest = [...cache.entries()]
      .filter(([key]) => key !== preserveKey)
      .sort((a, b) => Number(a[1]?.lastUsedAt || 0) - Number(b[1]?.lastUsedAt || 0))[0];
    if (!oldest) break;
    cache.delete(oldest[0]);
  }
}

function invalidateSessionAccessCache() {
  accessibleSessionCache.clear();
  sessionOwnerCache.clear();
  sessionRoleCache.clear();
  resourceAccessCache.clear();
  roleCapabilityCache.clear();
}

function invalidateRoleCapabilityCache() {
  roleCapabilityCache.clear();
}

function resourceAccessCacheKey(principalType, principalId, sessionId, resourceType) {
  if (!principalType || !principalId || !sessionId || !resourceType) return '';
  return `${principalType}:${principalId}:${sessionId}:${resourceType}`;
}

function invalidateResourceAccessCacheForSession(sessionId, resourceType = null) {
  const normalizedSessionId = String(sessionId || '').trim();
  const normalizedType = resourceType ? normalizeResourceType(resourceType) : null;
  if (!normalizedSessionId) {
    resourceAccessCache.clear();
    return;
  }
  for (const key of resourceAccessCache.keys()) {
    const parts = key.split(':');
    const keySessionId = parts[2] || '';
    const keyResourceType = parts[3] || '';
    if (keySessionId !== normalizedSessionId) continue;
    if (normalizedType && keyResourceType !== normalizedType) continue;
    resourceAccessCache.delete(key);
  }
}

function normalizeRoleName(role) {
  return String(role || '').trim().toLowerCase();
}

function normalizeSystemRole(role) {
  const normalized = normalizeRoleName(role);
  return SYSTEM_ROLE_IDS.includes(normalized) ? normalized : '';
}

function isAdminUser(user) {
  const role = normalizeSystemRole(user?.role);
  return role === 'admin' || role === 'super_admin';
}

function isSuperAdminUser(user) {
  return normalizeSystemRole(user?.role) === 'super_admin';
}

function normalizeSessionRole(role) {
  const normalized = normalizeRoleName(role);
  if (normalized === 'admin') return 'admin';
  if (normalized === 'manager' || normalized === 'group_operator') return 'manager';
  if (normalized === 'user' || normalized === 'participant' || normalized === 'sender') return 'participant';
  return 'viewer';
}

function normalizeCapabilityRole(role) {
  const normalized = normalizeRoleName(role);
  if (normalized === 'participant' || normalized === 'sender' || normalized === 'user') return 'user';
  if (normalized === 'manager' || normalized === 'group_operator') return 'moderator';
  if (normalized === 'support') return 'viewer';
  if (['viewer', 'public', 'user', 'moderator', 'admin', 'super_admin'].includes(normalized)) return normalized;
  return 'viewer';
}

function normalizeMagicLinkRole(role) {
  const normalized = normalizeRoleName(role);
  if (normalized === 'groupoperator') return 'group_operator';
  if (normalized === 'participant' || normalized === 'sender') return 'user';
  if (normalized === 'group_operator') return 'manager';
  if (['public', 'viewer', 'support', 'user', 'manager', 'admin'].includes(normalized)) return normalized;
  return 'viewer';
}

function isSupportMagicRole(userOrRole) {
  const role = typeof userOrRole === 'string' ? userOrRole : userOrRole?.role;
  return normalizeMagicLinkRole(role) === 'support';
}

function isGroupOperatorMagicRole(userOrRole) {
  const role = typeof userOrRole === 'string' ? userOrRole : userOrRole?.role;
  return normalizeRoleName(role) === 'group_operator';
}

function normalizeResourceType(resourceType) {
  return RESOURCE_TYPE_ALIASES[String(resourceType || '').trim().toLowerCase()] || null;
}

function normalizeResourceId(resourceId) {
  return String(resourceId || '').trim();
}

function parseUrlResourceScope(resourceId) {
  const raw = normalizeResourceId(resourceId);
  if (!raw) return { screen: 'chats', overlay: '', chatId: '' };
  try {
    const url = new URL(raw, 'http://whatsapi.local');
    return {
      screen: String(url.searchParams.get('screen') || 'chats').trim().toLowerCase() || 'chats',
      overlay: String(url.searchParams.get('overlay') || '').trim().toLowerCase(),
      chatId: normalizeResourceId(url.searchParams.get('chat') || ''),
    };
  } catch {
    try {
      const query = raw.includes('?') ? raw.slice(raw.indexOf('?') + 1) : raw;
      const params = new URLSearchParams(query);
      return {
        screen: String(params.get('screen') || 'chats').trim().toLowerCase() || 'chats',
        overlay: String(params.get('overlay') || '').trim().toLowerCase(),
        chatId: normalizeResourceId(params.get('chat') || ''),
      };
    } catch {
      return { screen: 'chats', overlay: '', chatId: '' };
    }
  }
}

function resourceIdsMatch(left, right) {
  const a = normalizeResourceId(left);
  const b = normalizeResourceId(right);
  return !!a && !!b && chatRouteIdsMatch(a, b);
}

function getSessionId(sessionRef) {
  if (!sessionRef) return '';
  if (typeof sessionRef === 'string') return String(sessionRef || '').trim();
  return String(sessionRef.sessionId || sessionRef.id || '').trim();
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

function getSessionOwnerId(db, sessionRef) {
  const sessionId = getSessionId(sessionRef);
  const embeddedUser = parseStoredUser(sessionRef?.user);
  if (embeddedUser?.id != null) return String(embeddedUser.id);
  if (!db || !sessionId) return null;

  const now = Date.now();
  const cached = sessionOwnerCache.get(sessionId);
  if (cached) {
    cached.lastUsedAt = now;
    trimSimpleCache(sessionOwnerCache, SESSION_OWNER_CACHE_MAX, now, sessionId);
    return cached.ownerId || null;
  }

  try {
    const row = db.prepare('SELECT user FROM sessions WHERE session_id = ?').get(sessionId);
    const storedUser = parseStoredUser(row?.user);
    const ownerId = storedUser?.id != null ? String(storedUser.id) : null;
    sessionOwnerCache.set(sessionId, { ownerId, lastUsedAt: now });
    trimSimpleCache(sessionOwnerCache, SESSION_OWNER_CACHE_MAX, now, sessionId);
    return ownerId;
  } catch {
    sessionOwnerCache.delete(sessionId);
    return null;
  }
}

function getSessionAccessRole(db, user, sessionRef) {
  const sessionId = getSessionId(sessionRef);
  if (!user || !sessionId) return null;
  if (isSuperAdminUser(user)) return 'admin';
  if (user.magicMode) {
    return String(user.scopedSessionId || '') === sessionId ? normalizeSessionRole(user.role) : null;
  }

  const ownerId = getSessionOwnerId(db, sessionRef);
  if (ownerId && String(user.id || '') === ownerId) {
    return 'admin';
  }

  if (!db || !user.id) return null;
  const cacheKey = `user:${user.id}:${sessionId}`;
  const now = Date.now();
  const cached = sessionRoleCache.get(cacheKey);
  if (cached) {
    cached.lastUsedAt = now;
    trimSimpleCache(sessionRoleCache, SESSION_ROLE_CACHE_MAX, now, cacheKey);
    return cached.role || null;
  }
  try {
    const row = db.prepare('SELECT role FROM session_permissions WHERE user_id = ? AND session_id = ?').get(user.id, sessionId);
    const role = row?.role ? normalizeSessionRole(row.role) : null;
    sessionRoleCache.set(cacheKey, { role, lastUsedAt: now });
    trimSimpleCache(sessionRoleCache, SESSION_ROLE_CACHE_MAX, now, cacheKey);
    return role;
  } catch {
    sessionRoleCache.delete(cacheKey);
    return null;
  }
}

function roleMeetsRequirement(actualRole, requiredRole = 'viewer') {
  if (!actualRole) return false;
  return (SESSION_ROLE_RANK[normalizeSessionRole(actualRole)] || 0) >= (SESSION_ROLE_RANK[normalizeSessionRole(requiredRole)] || 0);
}

function getAccessibleSessionIdsSet(db, user) {
  const cacheKey = getAccessibleSessionCacheKey(user);
  if (!cacheKey) return new Set();

  const now = Date.now();
  const cached = accessibleSessionCache.get(cacheKey);
  if (cached?.set instanceof Set) {
    cached.lastUsedAt = now;
    trimAccessibleSessionCache(now, cacheKey);
    return cached.set;
  }

  let sessionIds = [];
  if (isSuperAdminUser(user)) {
    try {
      sessionIds = (db.prepare('SELECT session_id FROM sessions').all() || []).map((row) => row.session_id).filter(Boolean);
    } catch {
      sessionIds = [];
    }
  } else {
    const ownedAndShared = new Set();
    try {
      const ownedRows = db.prepare('SELECT session_id, user FROM sessions').all();
      for (const row of ownedRows || []) {
        const ownerId = parseStoredUser(row?.user)?.id;
        if (ownerId != null && String(ownerId) === String(user.id)) {
          ownedAndShared.add(row.session_id);
        }
      }
    } catch {}

    try {
      const sharedRows = db.prepare('SELECT session_id FROM session_permissions WHERE user_id = ?').all(user.id);
      for (const row of sharedRows || []) {
        if (row?.session_id) ownedAndShared.add(row.session_id);
      }
    } catch {}

    sessionIds = [...ownedAndShared];
  }

  const entry = {
    ids: sessionIds,
    set: new Set(sessionIds),
    lastUsedAt: now,
  };
  accessibleSessionCache.set(cacheKey, entry);
  trimAccessibleSessionCache(now, cacheKey);
  return entry.set;
}

function hasSessionAccess(db, user, sessionRef, requiredRole = 'viewer') {
  const sessionId = getSessionId(sessionRef);
  if (normalizeSessionRole(requiredRole) === 'viewer' && sessionId && !user?.magicMode) {
    return getAccessibleSessionIdsSet(db, user).has(sessionId);
  }
  return roleMeetsRequirement(getSessionAccessRole(db, user, sessionRef), requiredRole);
}

function resolveSessionCapabilityRole(user, sessionRole) {
  if (user?.magicMode) {
    return normalizeCapabilityRole(user.role || sessionRole);
  }
  const userRole = normalizeSystemRole(user?.role);
  if (userRole === 'super_admin') return 'super_admin';
  if (userRole === 'admin') return 'admin';
  return normalizeCapabilityRole(sessionRole);
}

function roleCapabilityCacheKey(role, capability) {
  const normalizedRole = normalizeCapabilityRole(role);
  const normalizedCapability = String(capability || '').trim();
  if (!normalizedRole || !normalizedCapability) return '';
  return `${normalizedRole}:${normalizedCapability}`;
}

function defaultRoleAllowsCapability(role, capability) {
  const normalizedRole = normalizeCapabilityRole(role);
  const normalizedCapability = String(capability || '').trim();
  const caps = DEFAULT_ROLE_CAPABILITIES[normalizedRole];
  if (!caps || !(normalizedCapability in caps)) return false;
  return !!caps[normalizedCapability];
}

function roleAllowsCapability(db, role, capability) {
  const normalizedCapability = String(capability || '').trim();
  if (!normalizedCapability) return true;
  if (!db) return false;
  const cacheKey = roleCapabilityCacheKey(role, normalizedCapability);
  if (!cacheKey) return false;

  const now = Date.now();
  const cached = roleCapabilityCache.get(cacheKey);
  if (cached) {
    cached.lastUsedAt = now;
    trimSimpleCache(roleCapabilityCache, ROLE_CAPABILITY_CACHE_MAX, now, cacheKey);
    return !!cached.allowed;
  }

  try {
    const row = db?.prepare('SELECT allowed FROM role_capabilities WHERE role = ? AND capability = ?').get(
      normalizeCapabilityRole(role),
      normalizedCapability
    );
    const allowed = row ? !!row.allowed : defaultRoleAllowsCapability(role, normalizedCapability);
    roleCapabilityCache.set(cacheKey, { allowed, lastUsedAt: now });
    trimSimpleCache(roleCapabilityCache, ROLE_CAPABILITY_CACHE_MAX, now, cacheKey);
    return allowed;
  } catch {
    const allowed = defaultRoleAllowsCapability(role, normalizedCapability);
    roleCapabilityCache.set(cacheKey, { allowed, lastUsedAt: now });
    trimSimpleCache(roleCapabilityCache, ROLE_CAPABILITY_CACHE_MAX, now, cacheKey);
    return allowed;
  }
}

function getAccessibleSessionIds(db, user) {
  return [...getAccessibleSessionIdsSet(db, user)];
}

function getDelegatedUsersForSession(db, sessionId) {
  if (!db || !sessionId) return [];
  try {
    const rows = db.prepare(
      `SELECT u.id, u.username, u.name, u.email, u.phone, sp.role
       FROM session_permissions sp
       JOIN users u ON u.id = sp.user_id
       WHERE sp.session_id = ? AND u.active = 1
       ORDER BY COALESCE(NULLIF(u.name, ''), NULLIF(u.username, ''), NULLIF(u.email, ''), u.phone, CAST(u.id AS TEXT)) ASC`
    ).all(sessionId);
    return (rows || []).map((row) => ({ ...row, role: normalizeSessionRole(row.role) }));
  } catch {
    return [];
  }
}

function getSessionMagicLinks(db, sessionId) {
  if (!db || !sessionId) return [];
  try {
    return db.prepare(
      `SELECT token, label, session_id, expires_at, used_count, max_uses, role, resource_type, resource_id
       FROM magic_links
       WHERE session_id = ?
       ORDER BY created_at DESC, id DESC`
    ).all(sessionId) || [];
  } catch {
    return [];
  }
}

function resolvePrincipal(user) {
  if (!user) return null;
  if (user.magicMode) {
    return user.magicLinkToken
      ? { principalType: PRINCIPAL_TYPES.magicLink, principalId: String(user.magicLinkToken) }
      : null;
  }
  if (!user.id) return null;
  return { principalType: PRINCIPAL_TYPES.user, principalId: String(user.id) };
}

function getResourceAccessForUser(db, userId, sessionId, resourceType) {
  const normalizedType = normalizeResourceType(resourceType);
  if (!db || !userId || !sessionId || !normalizedType) return [];
  const cacheKey = resourceAccessCacheKey(PRINCIPAL_TYPES.user, String(userId), sessionId, normalizedType);
  const now = Date.now();
  const cached = resourceAccessCache.get(cacheKey);
  if (cached?.set instanceof Set) {
    cached.lastUsedAt = now;
    trimSimpleCache(resourceAccessCache, RESOURCE_ACCESS_CACHE_MAX, now, cacheKey);
    return [...cached.ids];
  }
  try {
    const rows = db.prepare(
      `SELECT resource_id
       FROM session_resource_access
       WHERE principal_type = ? AND principal_id = ? AND session_id = ? AND resource_type = ?
       ORDER BY resource_id ASC`
    ).all(PRINCIPAL_TYPES.user, String(userId), sessionId, normalizedType);
    const ids = (rows || []).map((row) => row.resource_id).filter(Boolean);
    resourceAccessCache.set(cacheKey, {
      ids,
      set: new Set(ids),
      lastUsedAt: now,
    });
    trimSimpleCache(resourceAccessCache, RESOURCE_ACCESS_CACHE_MAX, now, cacheKey);
    return ids;
  } catch {
    // Distinguish "query failed" (null) from "no ACL rows configured" ([]) so
    // hasResourceAccess can fail CLOSED on transient DB errors instead of
    // silently granting access to every resource.
    resourceAccessCache.delete(cacheKey);
    return null;
  }
}

function replaceResourceAccess(db, sessionId, resourceType, allowedUserIds, resourceId, allowedMagicLinkTokens = []) {
  const normalizedType = normalizeResourceType(resourceType);
  const normalizedResourceId = String(resourceId || '').trim();
  if (!db || !sessionId || !normalizedType || !normalizedResourceId) return false;

  const deleteStmt = db.prepare(
    `DELETE FROM session_resource_access
     WHERE session_id = ? AND resource_type = ? AND resource_id = ?`
  );
  const insertStmt = db.prepare(
    `INSERT OR IGNORE INTO session_resource_access (principal_type, principal_id, session_id, resource_type, resource_id, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`
  );
  const tx = db.transaction((safeUserIds, safeMagicLinkTokens) => {
    deleteStmt.run(sessionId, normalizedType, normalizedResourceId);
    for (const userId of safeUserIds) {
      insertStmt.run(PRINCIPAL_TYPES.user, String(userId), sessionId, normalizedType, normalizedResourceId, Date.now());
    }
    for (const token of safeMagicLinkTokens) {
      insertStmt.run(PRINCIPAL_TYPES.magicLink, token, sessionId, normalizedType, normalizedResourceId, Date.now());
    }
  });

  const safeUserIds = [...new Set((allowedUserIds || []).map((value) => parseInt(value, 10)).filter((value) => Number.isFinite(value) && value > 0))];
  const safeMagicLinkTokens = [...new Set((allowedMagicLinkTokens || []).map((value) => String(value || '').trim()).filter(Boolean))];
  tx(safeUserIds, safeMagicLinkTokens);
  invalidateResourceAccessCacheForSession(sessionId, normalizedType);
  return true;
}

function addResourceAccessForUser(db, userId, sessionId, resourceType, resourceId) {
  const normalizedType = normalizeResourceType(resourceType);
  const normalizedResourceId = String(resourceId || '').trim();
  const safeUserId = parseInt(userId, 10);
  if (!db || !safeUserId || !sessionId || !normalizedType || !normalizedResourceId) return false;

  try {
    db.prepare(
      `INSERT OR IGNORE INTO session_resource_access (principal_type, principal_id, session_id, resource_type, resource_id, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`
    ).run(PRINCIPAL_TYPES.user, String(safeUserId), sessionId, normalizedType, normalizedResourceId, Date.now());
    invalidateResourceAccessCacheForSession(sessionId, normalizedType);
    return true;
  } catch {
    return false;
  }
}

function addResourceAccessForMagicLink(db, token, sessionId, resourceType, resourceId) {
  const normalizedType = normalizeResourceType(resourceType);
  const normalizedToken = String(token || '').trim();
  const normalizedResourceId = String(resourceId || '').trim();
  if (!db || !normalizedToken || !sessionId || !normalizedType || !normalizedResourceId) return false;

  try {
    db.prepare(
      `INSERT OR IGNORE INTO session_resource_access (principal_type, principal_id, session_id, resource_type, resource_id, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`
    ).run(PRINCIPAL_TYPES.magicLink, normalizedToken, sessionId, normalizedType, normalizedResourceId, Date.now());
    invalidateResourceAccessCacheForSession(sessionId, normalizedType);
    return true;
  } catch {
    return false;
  }
}

function removeResourceAccessForUser(db, userId, sessionId, resourceType, resourceId = null) {
  const normalizedType = normalizeResourceType(resourceType);
  const safeUserId = parseInt(userId, 10);
  if (!db || !safeUserId || !sessionId || !normalizedType) return false;

  try {
    if (resourceId == null) {
      db.prepare(
        `DELETE FROM session_resource_access
         WHERE principal_type = ? AND principal_id = ? AND session_id = ? AND resource_type = ?`
      ).run(PRINCIPAL_TYPES.user, String(safeUserId), sessionId, normalizedType);
    } else {
      db.prepare(
        `DELETE FROM session_resource_access
         WHERE principal_type = ? AND principal_id = ? AND session_id = ? AND resource_type = ? AND resource_id = ?`
      ).run(PRINCIPAL_TYPES.user, String(safeUserId), sessionId, normalizedType, String(resourceId || '').trim());
    }
    invalidateResourceAccessCacheForSession(sessionId, normalizedType);
    return true;
  } catch {
    return false;
  }
}

function removeResourceAccessForMagicLink(db, token, sessionId, resourceType, resourceId = null) {
  const normalizedType = normalizeResourceType(resourceType);
  const normalizedToken = String(token || '').trim();
  if (!db || !normalizedToken || !sessionId || !normalizedType) return false;

  try {
    if (resourceId == null) {
      db.prepare(
        `DELETE FROM session_resource_access
         WHERE principal_type = ? AND principal_id = ? AND session_id = ? AND resource_type = ?`
      ).run(PRINCIPAL_TYPES.magicLink, normalizedToken, sessionId, normalizedType);
    } else {
      db.prepare(
        `DELETE FROM session_resource_access
         WHERE principal_type = ? AND principal_id = ? AND session_id = ? AND resource_type = ? AND resource_id = ?`
      ).run(PRINCIPAL_TYPES.magicLink, normalizedToken, sessionId, normalizedType, String(resourceId || '').trim());
    }
    invalidateResourceAccessCacheForSession(sessionId, normalizedType);
    return true;
  } catch {
    return false;
  }
}

function getResourceAccessState(db, sessionId, resourceType, resourceId) {
  const normalizedType = normalizeResourceType(resourceType);
  const normalizedResourceId = String(resourceId || '').trim();
  if (!db || !sessionId || !normalizedType || !normalizedResourceId) {
    return { allowedUserIds: [], delegated: [] };
  }

  try {
    const rows = db.prepare(
      `SELECT principal_type, principal_id
       FROM session_resource_access
       WHERE session_id = ? AND resource_type = ? AND resource_id = ?`
    ).all(sessionId, normalizedType, normalizedResourceId);
    const allowedUserIds = [];
    const allowedMagicLinkTokens = [];
    for (const row of rows || []) {
      if (row.principal_type === PRINCIPAL_TYPES.magicLink) {
        allowedMagicLinkTokens.push(row.principal_id);
      } else if (row.principal_id) {
        allowedUserIds.push(Number(row.principal_id));
      }
    }
    return {
      allowedUserIds,
      allowedMagicLinkTokens,
      delegated: getDelegatedUsersForSession(db, sessionId).filter((row) => row.role !== 'admin'),
      magicLinks: getSessionMagicLinks(db, sessionId),
    };
  } catch {
    return { allowedUserIds: [], allowedMagicLinkTokens: [], delegated: [], magicLinks: [] };
  }
}

function hasResourceAccess(db, user, sessionRef, resourceType, resourceId, requiredRole = 'viewer') {
  const normalizedType = normalizeResourceType(resourceType);
  const normalizedResourceId = normalizeResourceId(resourceId);
  if (user?.magicMode && isSupportMagicRole(user) && normalizedType === 'group') return false;
  if (user?.magicMode && isGroupOperatorMagicRole(user) && normalizedType !== 'group') return false;
  const sessionRole = getSessionAccessRole(db, user, sessionRef);
  if (!roleMeetsRequirement(sessionRole, requiredRole)) return false;
  if (user?.magicMode && user?.magicResourceId) {
    const scopedType = normalizeResourceType(user.magicResourceType);
    const scopedResourceId = normalizeResourceId(user.magicResourceId);
    if (!scopedType || !scopedResourceId || !normalizedType || !normalizedResourceId) return false;
    if (scopedType === 'url') {
      const scopedChatId = parseUrlResourceScope(scopedResourceId).chatId;
      if (!scopedChatId || !resourceIdsMatch(normalizedResourceId, scopedChatId)) return false;
    } else {
      if (normalizedType !== scopedType) return false;
      if (!resourceIdsMatch(normalizedResourceId, scopedResourceId)) return false;
    }
  }
  if (sessionRole === 'admin' || !normalizedType || !normalizedResourceId) return true;

  const principal = resolvePrincipal(user);
  if (!principal) return true;

  try {
    const allowedResources = getResourceAccessForUser(
      db,
      principal.principalType === PRINCIPAL_TYPES.user ? principal.principalId : null,
      getSessionId(sessionRef),
      normalizedType
    );
    if (principal.principalType !== PRINCIPAL_TYPES.user) {
      const cacheKey = resourceAccessCacheKey(principal.principalType, principal.principalId, getSessionId(sessionRef), normalizedType);
      const now = Date.now();
      const cached = resourceAccessCache.get(cacheKey);
      let allowedIds;
      if (cached?.set instanceof Set) {
        cached.lastUsedAt = now;
        trimSimpleCache(resourceAccessCache, RESOURCE_ACCESS_CACHE_MAX, now, cacheKey);
        allowedIds = cached.ids;
      } else {
        let rows;
        try {
          rows = db.prepare(
            `SELECT resource_id
             FROM session_resource_access
             WHERE principal_type = ? AND principal_id = ? AND session_id = ? AND resource_type = ?`
          ).all(principal.principalType, principal.principalId, getSessionId(sessionRef), normalizedType);
        } catch {
          // Fail closed: a DB error must not grant resource access.
          return false;
        }
        allowedIds = (rows || []).map((row) => row.resource_id).filter(Boolean);
        resourceAccessCache.set(cacheKey, {
          ids: allowedIds,
          set: new Set(allowedIds),
          lastUsedAt: now,
        });
        trimSimpleCache(resourceAccessCache, RESOURCE_ACCESS_CACHE_MAX, now, cacheKey);
      }
      if (!Array.isArray(allowedIds)) return false;
      if (!allowedIds.length) return true;
      return allowedIds.some((allowedId) => resourceIdsMatch(allowedId, normalizedResourceId));
    }
    // A null result means the ACL query itself failed — deny instead of
    // treating the error path as "no restriction configured".
    if (!Array.isArray(allowedResources)) return false;
    if (!allowedResources.length) return true;
    return allowedResources.some((allowedId) => resourceIdsMatch(allowedId, normalizedResourceId));
  } catch {
    // Fail CLOSED on unexpected errors: previously this granted access.
    return false;
  }
}

module.exports = {
  PRINCIPAL_TYPES,
  addResourceAccessForMagicLink,
  SESSION_ROLE_RANK,
  addResourceAccessForUser,
  getAccessibleSessionIds,
  getDelegatedUsersForSession,
  getResourceAccessForUser,
  getResourceAccessState,
  getSessionAccessRole,
  getSessionMagicLinks,
  getSessionOwnerId,
  hasResourceAccess,
  hasSessionAccess,
  invalidateRoleCapabilityCache,
  invalidateSessionAccessCache,
  isAdminUser,
  isSuperAdminUser,
  normalizeSystemRole,
  normalizeResourceType,
  normalizeCapabilityRole,
  normalizeMagicLinkRole,
  normalizeSessionRole,
  resourceIdsMatch,
  removeResourceAccessForMagicLink,
  removeResourceAccessForUser,
  resolveSessionCapabilityRole,
  resolvePrincipal,
  replaceResourceAccess,
  roleAllowsCapability,
  roleMeetsRequirement,
  isSupportMagicRole,
  isGroupOperatorMagicRole,
};
