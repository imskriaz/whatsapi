// Plain JS frontend for WhatsApp Web (no framework)

// Safely escape user-supplied text for use inside innerHTML
function escapeHtml(str) {
  if (str == null) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function getMagicRole() {
  if (!window.MAGIC_MODE && !state?.user?._magicLink) return null;
  return state?.user?.role || window.MAGIC_ROLE || 'viewer';
}

function isReadOnlyMagicRole(role = getMagicRole()) {
  const normalized = String(role || '').trim().toLowerCase().replace(/-/g, '_');
  return !['user', 'participant', 'manager', 'group_operator', 'admin'].includes(normalized);
}

function isViewOnlyMagicLink(role = getMagicRole()) {
  if (!window.MAGIC_MODE && !state?.user?._magicLink) return false;
  const normalized = String(role || '').trim().toLowerCase().replace(/-/g, '_');
  return normalized === 'public' || normalized === 'viewer';
}

function isPublicMagicLink(role = getMagicRole()) {
  if (!window.MAGIC_MODE && !state?.user?._magicLink) return false;
  return String(role || '').trim().toLowerCase() === 'public';
}

function normalizeDashboardRole(role) {
  return String(role || '').trim().toLowerCase();
}

function isDashboardAdminRole(role = state?.user?.role) {
  const normalized = normalizeDashboardRole(role);
  return normalized === 'admin' || normalized === 'super_admin';
}

function isDashboardSuperAdminRole(role = state?.user?.role) {
  return normalizeDashboardRole(role) === 'super_admin';
}

function getUserFeatureFlags(user = state?.user) {
  const source = user?.features && typeof user.features === 'object' ? user.features : {};
  return {
    ui: source.ui !== false,
    api: source.api !== false,
    automation: source.automation !== false,
  };
}

function userFeatureEnabled(feature, user = state?.user) {
  return getUserFeatureFlags(user)[String(feature || '').trim()] !== false;
}

function canCreateMagicLinks(user = state?.user) {
  if (!user || window.MAGIC_MODE || user?._magicLink) return false;
  if (user.canCreateMagicLinks !== undefined && user.canCreateMagicLinks !== null) return !!user.canCreateMagicLinks;
  return ['user', 'moderator', 'admin', 'super_admin'].includes(normalizeDashboardRole(user.role));
}

function canManageMagicLinks(user = state?.user) {
  if (!user || window.MAGIC_MODE || user?._magicLink) return false;
  if (user.canManageLinks !== undefined && user.canManageLinks !== null) return !!user.canManageLinks;
  return ['user', 'moderator', 'admin', 'super_admin'].includes(normalizeDashboardRole(user.role));
}

function obfuscatePublicIdentityText(value, { visibleChars = 0 } = {}) {
  if (!isPublicMagicLink()) return value == null ? '' : String(value);
  const text = String(value || '').trim();
  if (!text) return '***';
  if (/^[*#xX.]+$/.test(text)) return '***';
  const chars = Array.from(text);
  if (!chars.length) return '***';
  const revealBudget = Math.max(Number(visibleChars || 0), chars.length >= 18 ? 5 : (chars.length >= 10 ? 4 : 2));
  const visibleIndexes = new Set();
  const addRange = (start, count) => {
    for (let i = 0; i < count; i += 1) {
      const index = start + i;
      if (index >= 0 && index < chars.length && !/\s/.test(chars[index])) visibleIndexes.add(index);
    }
  };
  addRange(0, Math.min(2, revealBudget));
  if (chars.length > 7 && revealBudget > 2) addRange(Math.floor(chars.length / 2), Math.min(2, revealBudget - visibleIndexes.size));
  if (chars.length > 12 && revealBudget > visibleIndexes.size) addRange(chars.length - 2, Math.min(2, revealBudget - visibleIndexes.size));
  if (!visibleIndexes.size) visibleIndexes.add(0);
  return chars.map((ch, index) => {
    if (/\s/.test(ch)) return ch;
    return visibleIndexes.has(index) ? ch : '*';
  }).join('');
}

function apiFetch(path, options = {}) {
  const opts = { ...options };
  const method = String(opts.method || 'GET').toUpperCase();
  opts.headers = opts.headers || {};
  if (!(opts.body instanceof FormData) && method !== 'GET') {
    opts.headers['Content-Type'] = 'application/json';
  }
  if (opts.disableBrowserCache) {
    opts.cache = 'no-store';
    opts.headers['Cache-Control'] = 'no-cache';
    opts.headers.Pragma = 'no-cache';
  }
  const loginToken = state?.user?.loginToken;
  if (loginToken) {
    opts.headers['X-Session-Token'] = loginToken; // for dashboard endpoints
    opts.headers['X-User-Token'] = loginToken; // for Auth.api-backed dashboard/WhatsApp routes
  }
  if (!loginToken && window.MAGIC_MODE && window.MAGIC_TOKEN) {
    opts.headers['X-Magic-Token'] = window.MAGIC_TOKEN;
    if (isReadOnlyMagicRole()) {
      const magicAllowed = [
        /^\/api\/sessions(?:\/[^/]+\/status)?(?:\?.*)?$/,
        /^\/api\/chats(?:\?.*)?$/,
        /^\/api\/chats\/overview(?:\?.*)?$/,
        /^\/api\/chats\/search(?:\?.*)?$/,
        /^\/api\/messages(?:\?.*)?$/,
        /^\/api\/chats\/messages(?:\?.*)?$/,
        /^\/api\/chats\/info(?:\?.*)?$/,
        /^\/api\/chats\/profile-picture(?:\?.*)?$/,
        /^\/api\/chats\/messages\/media(?:\?.*)?$/,
        /^\/api\/chats\/messages\/download-media(?:\?.*)?$/,
        /^\/api\/newsletters\/list(?:\?.*)?$/,
        /^\/api\/newsletters\/metadata(?:\?.*)?$/,
        /^\/api\/communities(?:\/list)?(?:\?.*)?$/,
        /^\/api\/communities\/linked(?:\?.*)?$/,
      ];
      if (getMagicRole() !== 'public') {
        magicAllowed.push(/^\/api\/contacts(?:\?.*)?$/);
      }
      if (!magicAllowed.some((re) => re.test(path))) {
        return Promise.reject(new Error('No access for magic-link session'));
      }
    } else if (!/^\/api\/(?:me|sessions|chats|contacts|groups|sync|communities|newsletters|invites|calls|bots|profile|privacy-settings|blocklist|business|send|status|bulk|messages)(?:\/|$)/.test(path) && !/^\/api\/admin\/(?:recovery|debug)(?:\/|$)/.test(path)) {
      return Promise.reject(new Error('No access for magic-link session'));
    }
  }
  return _performSmartApiFetch(path, opts, method);
}

async function runWhatsappChatAction(action, payload = {}, { legacyPath = '' } = {}) {
  if (typeof isViewOnlyMagicLink === 'function' && isViewOnlyMagicLink()) {
    return Promise.reject(new Error('View-only links cannot perform actions'));
  }
  let response = await apiFetch('/api/chats/action', {
    method: 'POST',
    body: JSON.stringify({ ...(payload || {}), action }),
  });
  if (!legacyPath || ![404, 405, 501].includes(response.status)) return response;
  response = await apiFetch(legacyPath, {
    method: 'POST',
    body: JSON.stringify(payload || {}),
  });
  return response;
}

// Shows a styled single-input prompt and resolves with the entered string or null if cancelled.
// Usage: const label = await promptLabel('Title', 'Placeholder', 'Default value');
function promptLabel(title, placeholder, defaultValue = '') {
  return new Promise((resolve) => {
    const resolvedPlaceholder = title === 'Magic Link label'
      ? 'Required. This label is shown everywhere this login appears.'
      : (placeholder || '');
    const backdrop = document.createElement('div');
    backdrop.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,0.55);z-index:19000;display:flex;align-items:center;justify-content:center;';

    const card = document.createElement('div');
    card.style.cssText = 'background:var(--bg-2);border-radius:12px;padding:20px 22px;width:320px;max-width:92vw;box-shadow:0 10px 32px rgba(0,0,0,0.6);';

    const ttl = document.createElement('div');
    ttl.style.cssText = 'font-size:14px;font-weight:600;color:var(--text-1);margin-bottom:12px;';
    ttl.textContent = title;

    const inp = document.createElement('input');
    inp.type = 'text';
    inp.value = defaultValue;
    inp.placeholder = resolvedPlaceholder;
    inp.style.cssText = 'width:100%;background:var(--bg-0);border:1px solid var(--bg-4);border-radius:8px;padding:9px 12px;color:var(--text-1);font-size:13px;outline:none;box-sizing:border-box;';

    const btns = document.createElement('div');
    btns.style.cssText = 'display:flex;gap:8px;justify-content:flex-end;margin-top:14px;';

    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.textContent = 'Cancel';
    cancel.style.cssText = 'background:var(--bg-3);border:none;color:var(--text-1);border-radius:8px;padding:8px 16px;font-size:13px;cursor:pointer;';

    const ok = document.createElement('button');
    ok.type = 'button';
    ok.textContent = 'OK';
    ok.style.cssText = 'background:#00a884;border:none;color:#111b21;border-radius:8px;padding:8px 18px;font-size:13px;font-weight:600;cursor:pointer;';

    const done = (val) => { backdrop.remove(); resolve(val); };
    cancel.onclick = () => done(null);
    ok.onclick = () => done(inp.value.trim() || null);
    inp.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') done(inp.value.trim() || null);
      if (e.key === 'Escape') done(null);
    });
    backdrop.onclick = (e) => { if (e.target === backdrop) done(null); };

    btns.appendChild(cancel); btns.appendChild(ok);
    card.appendChild(ttl); card.appendChild(inp); card.appendChild(btns);
    backdrop.appendChild(card);
    document.body.appendChild(backdrop);
    setTimeout(() => inp.focus(), 50);
  });
}

function promptLabelAndOneTime(title, placeholder, defaultLabel = '', defaultOneTime = true) {
  return new Promise((resolve) => {
    const resolvedPlaceholder = placeholder || '';
    const backdrop = document.createElement('div');
    backdrop.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,0.55);z-index:19000;display:flex;align-items:center;justify-content:center;';

    const card = document.createElement('div');
    card.style.cssText = 'background:var(--bg-2);border-radius:12px;padding:20px 22px;width:320px;max-width:92vw;box-shadow:0 10px 32px rgba(0,0,0,0.6);';

    const ttl = document.createElement('div');
    ttl.style.cssText = 'font-size:14px;font-weight:600;color:var(--text-1);margin-bottom:12px;';
    ttl.textContent = title;

    const inp = document.createElement('input');
    inp.type = 'text';
    inp.value = defaultLabel;
    inp.placeholder = resolvedPlaceholder;
    inp.style.cssText = 'width:100%;background:var(--bg-0);border:1px solid var(--bg-4);border-radius:8px;padding:9px 12px;color:var(--text-1);font-size:13px;outline:none;box-sizing:border-box;margin-bottom:10px;';

    const label = document.createElement('label');
    label.style.cssText = 'display:flex;align-items:center;gap:8px;color:var(--text-1);font-size:13px;cursor:pointer;margin-bottom:6px;';
    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.checked = !!defaultOneTime;
    checkbox.style.cssText = 'width:16px;height:16px;accent-color:#00a884;';
    label.appendChild(checkbox);
    label.append('One-time link');

    const hint = document.createElement('div');
    hint.style.cssText = 'font-size:11px;color:var(--text-2);line-height:1.4;margin-bottom:14px;';
    hint.textContent = 'Unchecked links remain reusable until they expire or are revoked.';

    const btns = document.createElement('div');
    btns.style.cssText = 'display:flex;gap:8px;justify-content:flex-end;';

    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.textContent = 'Cancel';
    cancel.style.cssText = 'background:var(--bg-3);border:none;color:var(--text-1);border-radius:8px;padding:8px 16px;font-size:13px;cursor:pointer;';

    const ok = document.createElement('button');
    ok.type = 'button';
    ok.textContent = 'Create';
    ok.style.cssText = 'background:#00a884;border:none;color:#111b21;border-radius:8px;padding:8px 18px;font-size:13px;font-weight:600;cursor:pointer;';

    let settled = false;
    const onKeydown = (e) => {
      if (e.key === 'Escape') done(null);
      if (e.key === 'Enter') ok.click();
    };
    const done = (val) => {
      if (settled) return;
      settled = true;
      document.removeEventListener('keydown', onKeydown);
      backdrop.remove();
      resolve(val);
    };
    cancel.onclick = () => done(null);
    ok.onclick = () => done({ label: inp.value.trim() || null, oneTime: checkbox.checked });
    inp.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') ok.click();
      if (e.key === 'Escape') done(null);
    });
    backdrop.onclick = (e) => { if (e.target === backdrop) done(null); };
    document.addEventListener('keydown', onKeydown);

    btns.appendChild(cancel); btns.appendChild(ok);
    card.appendChild(ttl); card.appendChild(inp); card.appendChild(label); card.appendChild(hint); card.appendChild(btns);
    backdrop.appendChild(card);
    document.body.appendChild(backdrop);
    setTimeout(() => inp.focus(), 50);
  });
}

// Returns true for ANY magic link login type (session-scoped or user-level).
// NOTE: No longer used for access control decisions — kept only for source-type identification if needed.
function isMagicLinkLogin() {
  const u = state?.user;
  if (!u) return false;
  return !!(u._magicLink || u.source === 'session_magic_link' || u.source === 'user_magic_link' || u.source === 'stoken_magic_link');
}

// Returns true ONLY for user-level magic link logins (?utoken=).
// NOTE: No longer used for access control decisions — kept only for source-type identification if needed.
function isUserMagicLinkLogin() {
  return state?.user?.source === 'user_magic_link';
}

// Returns true for session-scoped magic links (?token= / ?stoken=) — fully restricted.
// NOTE: No longer used for access control decisions — kept only for source-type identification if needed.
function isSessionMagicLinkLogin() {
  const u = state?.user;
  if (!u) return false;
  return !!(window.MAGIC_MODE || u.source === 'session_magic_link' || u.source === 'stoken_magic_link');
}

function isSessionOwner(session) {
  const ownerId = session?.user?.id ?? session?.user?.userId ?? null;
  const currentUserId = state?.user?.id ?? null;
  if (!ownerId || !currentUserId) return false;
  return String(ownerId) === String(currentUserId);
}

function canOpenSessionPicker() {
  if (typeof isSessionMagicLinkLogin === 'function' ? isSessionMagicLinkLogin() : !!window.MAGIC_MODE) return false;
  const sessions = state?.sessions || [];
  if (!sessions.length) return false;
  if (typeof isUserMagicLinkLogin === 'function' && isUserMagicLinkLogin()) return true;
  if (isDashboardSuperAdminRole()) return true;
  return sessions.some((session) => isSessionOwner(session));
}

function getOwnerManagedSessions() {
  if (typeof isUserMagicLinkLogin === 'function' && isUserMagicLinkLogin()) return state?.sessions || [];
  if (isDashboardSuperAdminRole()) return state?.sessions || [];
  return (state?.sessions || []).filter((session) => isSessionOwner(session));
}

function sortRoleOptionsForDisplay(options) {
  const order = {
    public: 0,
    viewer: 1,
    user: 2,
    participant: 2,
    manager: 3,
    group_operator: 3,
    admin: 4,
    support: 5,
    moderator: 7,
    super_admin: 8,
  };
  return [...(options || [])].sort((a, b) => {
    const aRank = order[a?.value] ?? 99;
    const bRank = order[b?.value] ?? 99;
    if (aRank !== bRank) return aRank - bRank;
    return String(a?.label || '').localeCompare(String(b?.label || ''));
  });
}

function magicLinkRoleOptions({ groupScoped = false, includeAdmin = isDashboardAdminRole() } = {}) {
  const options = [
    { value: 'public', label: 'Public' },
    { value: 'viewer', label: 'Viewer' },
    { value: 'user', label: 'User' },
    { value: 'manager', label: 'Manager' },
  ];
  if (includeAdmin) options.push({ value: 'admin', label: 'Admin' });
  return sortRoleOptionsForDisplay(options);
}

function magicLinkRoleLabel(role) {
  const normalized = String(role || 'viewer').trim().toLowerCase().replace(/-/g, '_');
  if (normalized === 'public') return 'Public';
  if (normalized === 'support') return 'Support';
  if (normalized === 'group_operator' || normalized === 'manager') return 'Manager';
  if (normalized === 'participant' || normalized === 'user') return 'User';
  if (normalized === 'admin') return 'Admin';
  return 'Viewer';
}

function magicLinkDisplayLabel(row, fallback = 'Magic Link') {
  const role = String(row?.role || '').trim().toLowerCase();
  if (role === 'public') {
    const type = String(row?.resourceType || row?.resource_type || '').trim().toLowerCase();
    if (type === 'group') return 'Shared Group';
    if (type === 'community') return 'Shared Community';
    if (type === 'channel' || type === 'newsletter') return 'Shared Channel';
    if (type === 'url') return 'Shared URL';
    return 'Shared Workspace';
  }
  return row?.label || fallback;
}

// Shows a label input + one-time checkbox + role dropdown. Returns {label, oneTime, role} or null if cancelled.
// Role options are capped to the creator's current role level.
function promptLabelAndRole(title, placeholder, defaultLabel = '', customRoleOptions = null, defaultOneTime = true) {
  return new Promise((resolve) => {
    const creatorRole = normalizeDashboardRole(state?.user?.role || 'user');
    const roleOptions = customRoleOptions ? sortRoleOptionsForDisplay(customRoleOptions) : sortRoleOptionsForDisplay([
      { value: 'public', label: 'Public' },
      { value: 'viewer', label: 'Viewer' },
      { value: 'user', label: 'User' },
      { value: 'manager', label: 'Manager' },
    ]);
    if (!customRoleOptions && isDashboardAdminRole(creatorRole)) {
      roleOptions.push({ value: 'admin', label: 'Admin' });
    }
    const finalRoleOptions = customRoleOptions ? roleOptions : sortRoleOptionsForDisplay(roleOptions);

    const backdrop = document.createElement('div');
    backdrop.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,0.55);z-index:19000;display:flex;align-items:center;justify-content:center;';

    const card = document.createElement('div');
    card.style.cssText = 'background:var(--bg-2);border-radius:12px;padding:20px 22px;width:320px;max-width:92vw;box-shadow:0 10px 32px rgba(0,0,0,0.6);';

    const ttl = document.createElement('div');
    ttl.style.cssText = 'font-size:14px;font-weight:600;color:var(--text-1);margin-bottom:12px;';
    ttl.textContent = title;

    const inp = document.createElement('input');
    inp.type = 'text';
    inp.value = defaultLabel;
    inp.placeholder = placeholder || '';
    inp.style.cssText = 'width:100%;background:var(--bg-0);border:1px solid var(--bg-4);border-radius:8px;padding:9px 12px;color:var(--text-1);font-size:13px;outline:none;box-sizing:border-box;margin-bottom:10px;';

    const oneTimeLabel = document.createElement('label');
    oneTimeLabel.style.cssText = 'display:flex;align-items:center;gap:8px;color:var(--text-1);font-size:13px;cursor:pointer;margin-bottom:10px;';
    const oneTimeCheckbox = document.createElement('input');
    oneTimeCheckbox.type = 'checkbox';
    oneTimeCheckbox.checked = !!defaultOneTime;
    oneTimeCheckbox.style.cssText = 'width:16px;height:16px;accent-color:#00a884;';
    oneTimeLabel.appendChild(oneTimeCheckbox);
    oneTimeLabel.append('One-time link');

    const roleLbl = document.createElement('div');
    roleLbl.style.cssText = 'font-size:11px;color:var(--text-2);margin-bottom:4px;';
    roleLbl.textContent = 'Access role';

    const roleSelect = document.createElement('select');
    roleSelect.style.cssText = 'width:100%;background:var(--bg-0);border:1px solid var(--bg-4);border-radius:8px;padding:9px 12px;color:var(--text-1);font-size:13px;box-sizing:border-box;';
    finalRoleOptions.forEach(o => {
      const opt = document.createElement('option');
      opt.value = o.value;
      opt.textContent = o.label;
      roleSelect.appendChild(opt);
    });

    const btns = document.createElement('div');
    btns.style.cssText = 'display:flex;gap:8px;justify-content:flex-end;margin-top:14px;';

    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.textContent = 'Cancel';
    cancel.style.cssText = 'background:var(--bg-3);border:none;color:var(--text-1);border-radius:8px;padding:8px 16px;font-size:13px;cursor:pointer;';

    const ok = document.createElement('button');
    ok.type = 'button';
    ok.textContent = 'Create';
    ok.style.cssText = 'background:#00a884;border:none;color:#111b21;border-radius:8px;padding:8px 18px;font-size:13px;font-weight:600;cursor:pointer;';

    const done = (val) => { backdrop.remove(); resolve(val); };
    cancel.onclick = () => done(null);
    ok.onclick = () => done({ label: inp.value.trim() || null, role: roleSelect.value, oneTime: oneTimeCheckbox.checked });
    inp.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') ok.click();
      if (e.key === 'Escape') done(null);
    });
    backdrop.onclick = (e) => { if (e.target === backdrop) done(null); };

    btns.appendChild(cancel); btns.appendChild(ok);
    card.appendChild(ttl); card.appendChild(inp);
    card.appendChild(oneTimeLabel);
    card.appendChild(roleLbl); card.appendChild(roleSelect);
    card.appendChild(btns);
    backdrop.appendChild(card);
    document.body.appendChild(backdrop);
    setTimeout(() => inp.focus(), 50);
  });
}

function toMs(ts) {
  if (!ts || typeof ts !== 'number') return 0;
  // Baileys timestamps are Unix seconds; JS Date needs ms
  return ts < 2e10 ? ts * 1000 : ts;
}

function _formatLastSeen(ts) {
  // ts is Unix seconds
  const ms = ts * 1000;
  const now = Date.now();
  const diff = now - ms;
  const mins = Math.floor(diff / 60000);
  const hours = Math.floor(diff / 3600000);
  const days = Math.floor(diff / 86400000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins} minute${mins === 1 ? '' : 's'} ago`;
  if (hours < 24) {
    const d = new Date(ms);
    return `today at ${d.getHours().toString().padStart(2,'0')}:${d.getMinutes().toString().padStart(2,'0')}`;
  }
  if (days === 1) {
    const d = new Date(ms);
    return `yesterday at ${d.getHours().toString().padStart(2,'0')}:${d.getMinutes().toString().padStart(2,'0')}`;
  }
  return new Date(ms).toLocaleDateString();
}

function formatTime(ts) {
  const ms = toMs(ts);
  if (!ms) return '';
  const d = new Date(ms);
  if (isNaN(d.getTime())) return '';
  const tz = typeof getPref === 'function' ? getPref('timezone', '') : '';
  const fmt = typeof getPref === 'function' ? getPref('time_format', '12h') : '12h';
  try {
    return d.toLocaleTimeString('en', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: fmt !== '24h',
      ...(tz ? { timeZone: tz } : {}),
    });
  } catch {
    const h = d.getHours().toString().padStart(2, '0');
    const m = d.getMinutes().toString().padStart(2, '0');
    return `${h}:${m}`;
  }
}

function getInitial(str) {
  if (!str) return '?';
  return String(str).trim().charAt(0).toUpperCase();
}

function isPhoneLikeLabel(value) {
  const str = String(value || '').trim();
  if (!str || str.includes('@')) return false;
  const digits = str.replace(/\D/g, '');
  const hasMask = /[\u2022\u00b7\u2219*#xX]|\u2026|\.{2,}/.test(str);
  if (hasMask && digits.length >= 2 && str.replace(/[+\d\s\-().\u2022\u00b7\u2219*#xX\u2026]/g, '') === '') return true;
  if (!/^[+\d\s\-().]+$/.test(str)) return false;
  return digits.length >= 7;
}

function isWeakIdentityLabel(value) {
  const text = String(value || '').trim().toLowerCase().replace(/\s+/g, ' ');
  if (!text) return true;
  return ['unknown', 'group', 'member', 'someone', 'somebody', 'other business', 'other bussiness', 'null', 'undefined', '~'].includes(text);
}

function getSessionDisplayName(session) {
  if (!session) return 'Session';
  const primary = String(session.phoneNumber || session.phone || session.user?.phoneNumber || session.sessionId || 'Session').trim();
  const peers = (state.sessions || []).filter((s) => String(s?.phoneNumber || s?.phone || s?.user?.phoneNumber || s?.sessionId || '').trim() === primary);
  if (peers.length > 1) {
    const idx = peers.findIndex((s) => s.sessionId === session.sessionId);
    return `${primary} (${idx + 1})`;
  }
  return primary;
}

function getSessionPhoneFirstLabel(sessionOrId) {
  const session = typeof sessionOrId === 'string'
    ? (state.sessions || []).find((s) => s?.sessionId === sessionOrId) || { sessionId: sessionOrId }
    : sessionOrId;
  if (!session) return '';
  return String(session.phoneNumber || session.phone || session.user?.phoneNumber || session.sessionId || '').trim();
}

function getSessionSecondaryDisplay(session) {
  if (!session) return '';
  const primary = String(getSessionDisplayName(session) || '').trim();
  const candidates = [session.metadata?.label, session.name, session.metadata?.name];
  for (const raw of candidates) {
    const value = String(raw || '').trim();
    if (!value || value === primary || value === session.sessionId) continue;
    return value;
  }
  if (!session.phoneNumber && session.metadata?.label) {
    return String(session.metadata.label).trim();
  }
  return '';
}

function getSessionConnectionStatus(session) {
  if (!session) return '';
  const status = String(session.status || session.connectionStatus || '').trim().toLowerCase();
  const sessionId = String(session.sessionId || '').trim();
  const socketConnected = sessionId && typeof _connectedSessions !== 'undefined' && _connectedSessions.has(sessionId);
  if (status === 'logged_out') {
    return 'logged_out';
  }
  if (
    socketConnected ||
    status === 'connected' ||
    (session.isConnected && !['qr_ready', 'conflict', 'logged_out'].includes(status))
  ) {
    return 'connected';
  }
  return status || 'disconnected';
}

function isSessionConnectedState(session) {
  return getSessionConnectionStatus(session) === 'connected';
}

const _sessionBootstrapLabels = new Map();

function getSessionBootstrapLabel(sessionOrId) {
  const sessionId = typeof sessionOrId === 'string'
    ? String(sessionOrId || '').trim()
    : String(sessionOrId?.sessionId || '').trim();
  if (!sessionId) return '';
  return String(_sessionBootstrapLabels.get(sessionId)?.label || '').trim();
}

function setSessionBootstrapLabel(sessionId, label = '', timeoutMs = 0) {
  const normalizedSessionId = String(sessionId || '').trim();
  if (!normalizedSessionId) return;
  const nextLabel = String(label || '').trim();
  const existing = _sessionBootstrapLabels.get(normalizedSessionId);
  if (existing?.timer) clearTimeout(existing.timer);
  if (!nextLabel) {
    _sessionBootstrapLabels.delete(normalizedSessionId);
    return;
  }
  const entry = { label: nextLabel, timer: null };
  if (timeoutMs > 0) {
    entry.timer = setTimeout(() => {
      const current = _sessionBootstrapLabels.get(normalizedSessionId);
      if (current !== entry) return;
      _sessionBootstrapLabels.delete(normalizedSessionId);
      if (state?.activeSessionId === normalizedSessionId && typeof renderSessions === 'function') {
        renderSessions();
      }
    }, timeoutMs);
  }
  _sessionBootstrapLabels.set(normalizedSessionId, entry);
}

function clearSessionBootstrapLabel(sessionId) {
  const normalizedSessionId = String(sessionId || '').trim();
  if (!normalizedSessionId) return;
  const existing = _sessionBootstrapLabels.get(normalizedSessionId);
  if (existing?.timer) clearTimeout(existing.timer);
  _sessionBootstrapLabels.delete(normalizedSessionId);
}

function getSessionConnectionLabel(session) {
  const bootstrapLabel = getSessionBootstrapLabel(session);
  if (bootstrapLabel) return bootstrapLabel;
  const status = getSessionConnectionStatus(session);
  if (status === 'connected') return 'Connected';
  if (status === 'connecting') return 'Connecting...';
  if (status === 'qr_ready') return 'Scan QR';
  if (status === 'logged_out') return 'Logged out';
  if (status === 'conflict') return 'Connection replaced';
  return 'Not connected';
}

function _tzDateStr(d, tz) {
  // Returns "YYYY-M-D" in the given timezone for comparison
  try {
    const parts = new Intl.DateTimeFormat('en', { year: 'numeric', month: 'numeric', day: 'numeric', timeZone: tz }).formatToParts(d);
    const p = {};
    parts.forEach(x => { p[x.type] = x.value; });
    return `${p.year}-${p.month}-${p.day}`;
  } catch {
    return d.toDateString();
  }
}

function formatDate(ts) {
  const ms = toMs(ts);
  if (!ms) return '';
  const d = new Date(ms);
  if (isNaN(d.getTime())) return '';
  const tz = typeof getPref === 'function' ? getPref('timezone', '') : '';
  const localeOpts = tz ? { timeZone: tz } : {};
  const now = new Date();
  const dStr = tz ? _tzDateStr(d, tz) : d.toDateString();
  const nowStr = tz ? _tzDateStr(now, tz) : now.toDateString();
  if (dStr === nowStr) return formatTime(ts);
  const yesterday = new Date(now - 86400000);
  const yStr = tz ? _tzDateStr(yesterday, tz) : yesterday.toDateString();
  if (dStr === yStr) return 'Yesterday';
  const days = Math.floor((now - d) / 86400000);
  if (days < 7) return d.toLocaleDateString('en', { weekday: 'short', ...localeOpts });
  return d.toLocaleDateString('en', { day: '2-digit', month: '2-digit', year: '2-digit', ...localeOpts });
}

function formatDateSeparator(ts) {
  const ms = toMs(ts);
  if (!ms) return '';
  const d = new Date(ms);
  if (isNaN(d.getTime())) return '';
  const tz = typeof getPref === 'function' ? getPref('timezone', '') : '';
  const now = new Date();
  const dStr = tz ? _tzDateStr(d, tz) : d.toDateString();
  const nowStr = tz ? _tzDateStr(now, tz) : now.toDateString();
  if (dStr === nowStr) return 'Today';
  const yesterday = new Date(now - 86400000);
  const yStr = tz ? _tzDateStr(yesterday, tz) : yesterday.toDateString();
  if (dStr === yStr) return 'Yesterday';
  const days = Math.floor((now - d) / 86400000);
  if (days < 7) return d.toLocaleDateString('en', { weekday: 'long' });
  return d.toLocaleDateString('en', { day: 'numeric', month: 'long', year: 'numeric' });
}

function getDateKey(ts) {
  const ms = toMs(ts);
  if (!ms) return '';
  const d = new Date(ms);
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
}

function buildDateSeparator(ts) {
  const sep = document.createElement('div');
  sep.style.cssText = 'display:flex;align-items:center;justify-content:center;margin:8px 0;pointer-events:none;';
  const pill = document.createElement('span');
  pill.style.cssText = 'background:var(--bg-1);color:var(--text-2);font-size:11.5px;padding:8px 14px;border-radius:7px;box-shadow:0 1px 2px rgba(0,0,0,0.3);';
  pill.textContent = formatDateSeparator(ts);
  sep.appendChild(pill);
  return sep;
}

// getLastMessagePreview is defined further below (see second definition)

const state = {
  user: null,
  sessions: [],
  activeSessionId: null,
  activeScreen: 'chats',
  activeOverlay: null,
  chats: [],
  contacts: [],        // cached contacts from DB for unified name resolution
  communityMap: {},    // groupId → { communityId, communityName, siblings:[{id,name}] }
  knownGroupChatIds: new Set(),
  knownGroupChatsByJid: new Map(),
  activeChatId: null,
  messages: [],
  lastError: '',
  chatFilter: 'all',
  chatLists: [],
  activeChatInfo: null,
  calls: [],
  composeSendMode: 'instant',
  replyToMessage: null,
  reactions: {},       // msgId → { emoji: [{sender, name, ts}] }
  chatsOffset: 0,
  chatsHasMore: false,
  disappearingByChat: {}, // chatId → durationSeconds (set locally when user updates timers)
};

const DASHBOARD_SCREEN_VALUES = new Set(['chats', 'status', 'channels', 'communities', 'contacts']);
const DASHBOARD_OVERLAY_VALUES = new Set(['logs', 'tools', 'automation', 'settings', 'admin', 'user']);
const DASHBOARD_URL_STATE_PARAMS = ['session', 'screen', 'overlay', 'chat'];

function setActiveChatId(chatId, chatInfo = null) {
  const nextChatId = chatId || null;
  const previousChatId = state.activeChatId || null;
  state.activeChatId = nextChatId;
  if (!nextChatId || previousChatId !== nextChatId) {
    state.activeChatInfo = chatInfo && chatInfo.id === nextChatId ? chatInfo : null;
    state.replyToMessage = null;
    state.reactions = {};
    window._activeNewsletterThread = null;
  } else if (chatInfo && chatInfo.id === nextChatId) {
    state.activeChatInfo = state.activeChatInfo
      ? { ...chatInfo, ...state.activeChatInfo }
      : chatInfo;
  }
  if (state.activeChatInfo?.isGroup && typeof rememberKnownGroupChats === 'function') {
    rememberKnownGroupChats([state.activeChatInfo]);
  }
  if (typeof window !== 'undefined' && typeof window._syncMobileChatLayout === 'function') {
    window._syncMobileChatLayout();
  }
}

function setActiveSessionId(sessionId, { resetView = true, persist = false } = {}) {
  const nextSessionId = String(sessionId || '').trim() || null;
  const previousSessionId = state.activeSessionId || null;
  state.activeSessionId = nextSessionId;
  if (resetView && previousSessionId !== nextSessionId) {
    window.resetSessionsBootstrapSignature?.();
    state.chats = [];
    state.knownGroupChatIds = new Set();
    state.knownGroupChatsByJid = new Map();
    state.messages = [];
    state.reactions = {};
    state.chatsOffset = 0;
    state.chatsHasMore = false;
    if (typeof setActiveChatId === 'function') setActiveChatId(null);
    else state.activeChatId = null;
    if (typeof updateChatHeader === 'function') updateChatHeader(null);
  }
  if (persist && typeof saveActiveChatState === 'function') {
    saveActiveChatState();
  }
  if (previousSessionId !== nextSessionId && typeof window.syncSocketSessionSubscriptions === 'function') {
    window.syncSocketSessionSubscriptions();
  }
  return previousSessionId !== nextSessionId;
}

function getCommunityNavigatorLabel(communityMeta = null) {
  const name = String(communityMeta?.communityName || '').trim();
  return name || 'Community';
}

function getCommunityHeaderSubtitle(chat = {}, communityMeta = null, onlineCount = 0) {
  const participants = Number(chat?.participantCount || chat?.participants?.length || 0) || 0;
  const online = Number(onlineCount || 0) || 0;
  if (communityMeta) {
    if (communityMeta.isAnnouncement || chat?.isAnnouncement || chat?.announce) {
      return participants > 0 ? `${participants} participants` : 'Announcement group';
    }
    if (participants > 0) {
      return online > 0 ? `${participants} participants, ${online} online` : `${participants} participants`;
    }
    return 'Community group';
  }
  if (participants > 0) {
    return online > 0 ? `${participants} participants, ${online} online` : `${participants} participants`;
  }
  return chat?.isGroup ? 'Group' : '';
}

function getCommunityRowsFromMap() {
  const map = state.communityMap && typeof state.communityMap === 'object' ? state.communityMap : {};
  const grouped = new Map();
  Object.entries(map).forEach(([resourceId, entry]) => {
    if (!entry || typeof entry !== 'object') return;
    const communityId = String(entry.communityId || resourceId || '').trim();
    if (!communityId) return;
    const existing = grouped.get(communityId) || {
      id: communityId,
      communityId,
      name: getCommunityNavigatorLabel(entry),
      subject: getCommunityNavigatorLabel(entry),
      picture: entry.communityPicture || null,
      profilePicture: entry.communityPicture || null,
      subgroups: [],
      linkedGroups: [],
      groups: [],
      announcementGroup: null,
      announcementId: null,
    };
    const siblingMap = new Map(
      (Array.isArray(existing.subgroups) ? existing.subgroups : []).map((group) => [String(group?.id || '').trim(), group])
    );
    (Array.isArray(entry.siblings) ? entry.siblings : []).forEach((sibling) => {
      const siblingId = String(sibling?.id || '').trim();
      if (!siblingId) return;
      siblingMap.set(siblingId, {
        ...sibling,
        id: siblingId,
        name: String(sibling?.name || siblingId).trim(),
        participantCount: Number(sibling?.participantCount || sibling?.participantsCount || 0) || 0,
        isAnnouncement: !!sibling?.isAnnouncement,
      });
    });
    const nextGroups = [...siblingMap.values()];
    const announcementGroup = nextGroups.find((group) => group.isAnnouncement)?.id || existing.announcementGroup || null;
    grouped.set(communityId, {
      ...existing,
      name: existing.name || getCommunityNavigatorLabel(entry),
      subject: existing.subject || getCommunityNavigatorLabel(entry),
      picture: existing.picture || entry.communityPicture || null,
      profilePicture: existing.profilePicture || entry.communityPicture || null,
      subgroups: nextGroups,
      linkedGroups: nextGroups,
      groups: nextGroups,
      announcementGroup,
      announcementId: announcementGroup,
    });
  });
  return [...grouped.values()].sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')));
}

function rememberKnownGroupChats(rows = [], replace = false) {
  const nextIds = replace || !(state.knownGroupChatIds instanceof Set)
    ? new Set()
    : new Set(state.knownGroupChatIds);
  const nextRows = replace || !(state.knownGroupChatsByJid instanceof Map)
    ? new Map()
    : new Map(state.knownGroupChatsByJid);
  (Array.isArray(rows) ? rows : []).forEach((chat) => {
    const chatId = _normalizeJid(String(chat?.id || chat?.jid || '').trim());
    const isGroupChat = !!chat?.isGroup || String(chatId || '').endsWith('@g.us');
    if (!isGroupChat) return;
    if (!chatId) return;
    nextIds.add(chatId);
    nextRows.set(chatId, _mergeKnownGroupChat(nextRows.get(chatId), { ...chat, id: chatId, jid: chatId, isGroup: true }));
  });
  if (state.activeChatInfo?.isGroup && state.activeChatInfo?.id) {
    const activeId = _normalizeJid(String(state.activeChatInfo.id).trim());
    if (activeId) {
      nextIds.add(activeId);
      nextRows.set(activeId, _mergeKnownGroupChat(nextRows.get(activeId), { ...state.activeChatInfo, id: activeId, jid: activeId, isGroup: true }));
    }
  }
  state.knownGroupChatIds = nextIds;
  state.knownGroupChatsByJid = nextRows;
  return nextIds;
}

function isKnownGroupChatId(chatId = '') {
  const normalized = _normalizeJid(String(chatId || '').trim());
  if (!normalized) return false;
  if (state.activeChatInfo?.isGroup && _normalizeJid(String(state.activeChatInfo.id || '').trim()) === normalized) {
    return true;
  }
  return state.knownGroupChatIds instanceof Set && state.knownGroupChatIds.has(normalized);
}

function _knownGroupChatId(value = {}) {
  const source = value && typeof value === 'object' ? value : { id: value };
  const id = _normalizeJid(String(source.id || source.jid || '').trim());
  return id && id.endsWith('@g.us') ? id : '';
}

function _knownGroupParticipantCount(...records) {
  return Math.max(0, ...records
    .filter((record) => record && typeof record === 'object')
    .map((record) => Number(record.participantCount || record.participantsCount || (Array.isArray(record.participants) ? record.participants.length : 0)) || 0));
}

function _mergeKnownGroupChat(existing = null, next = null) {
  const records = [existing, next].filter((record) => record && typeof record === 'object');
  if (!records.length) return null;
  const id = records.map(_knownGroupChatId).find(Boolean) || '';
  const merged = records.reduce((acc, record) => ({ ...acc, ...record }), {});
  const displayName = pickMeaningfulDisplayName(
    next?.displayName,
    next?.display_name,
    next?.name,
    next?.subject,
    existing?.displayName,
    existing?.display_name,
    existing?.name,
    existing?.subject
  );
  const picture = records
    .map((record) => record.profilePicture || record.profilePicUrl || record.picture || null)
    .find(Boolean) || null;
  const participantCount = _knownGroupParticipantCount(...records);
  return {
    ...merged,
    id: id || merged.id || merged.jid || '',
    jid: id || merged.jid || merged.id || '',
    isGroup: true,
    name: displayName || merged.name || merged.subject || 'Group',
    subject: displayName || merged.subject || merged.name || 'Group',
    displayName: displayName || merged.displayName || merged.display_name || null,
    profilePicture: picture,
    profilePicUrl: picture,
    picture,
    participantCount,
    participantsCount: participantCount,
  };
}

function resolveKnownGroupChat(groupOrJid = {}) {
  const source = groupOrJid && typeof groupOrJid === 'object' ? groupOrJid : { id: groupOrJid };
  const id = _knownGroupChatId(source);
  if (!id) return null;
  const known = state.knownGroupChatsByJid instanceof Map ? state.knownGroupChatsByJid.get(id) : null;
  const chat = Array.isArray(state.chats)
    ? state.chats.find((entry) => _knownGroupChatId(entry) === id)
    : null;
  const active = state.activeChatInfo && _knownGroupChatId(state.activeChatInfo) === id
    ? state.activeChatInfo
    : null;
  return [source, known, chat, active].reduce((acc, record) => _mergeKnownGroupChat(acc, record), null);
}

function shouldForceCommunityGroupsRefresh(entity = null, groups = null) {
  const sourceGroups = Array.isArray(groups) ? groups : [
    ...(Array.isArray(entity?.siblings) ? entity.siblings : []),
    ...(Array.isArray(entity?.subgroups) ? entity.subgroups : []),
    ...(Array.isArray(entity?.linkedGroups) ? entity.linkedGroups : []),
    ...(Array.isArray(entity?.groups) ? entity.groups : []),
  ];
  const deduped = sourceGroups.filter((group, index, all) => {
    const id = String(group?.id || '').trim();
    return id && all.findIndex((candidate) => String(candidate?.id || '').trim() === id) === index;
  });
  if (deduped.length > 1) return false;
  const communityId = String(entity?.communityId || entity?.id || '').trim();
  const announcementId = String(entity?.announcementGroup || entity?.announcementId || '').trim();
  const onlyGroupId = String(deduped[0]?.id || '').trim();
  if (!communityId && !announcementId) return false;
  if (!deduped.length) return true;
  return !!(onlyGroupId && (onlyGroupId === announcementId || onlyGroupId === communityId));
}

function normalizeDashboardScreen(value) {
  const normalized = String(value || '').trim().toLowerCase();
  return DASHBOARD_SCREEN_VALUES.has(normalized) ? normalized : 'chats';
}

function normalizeDashboardOverlay(value) {
  const normalized = String(value || '').trim().toLowerCase();
  return DASHBOARD_OVERLAY_VALUES.has(normalized) ? normalized : null;
}

function normalizeMagicResourceType(value = window.MAGIC_RESOURCE_TYPE) {
  const normalized = String(value || '').trim().toLowerCase();
  if (normalized === 'groups') return 'group';
  if (normalized === 'communities') return 'community';
  if (normalized === 'channels' || normalized === 'newsletter' || normalized === 'newsletters') return 'channel';
  if (normalized === 'route' || normalized === 'page') return 'url';
  return normalized;
}

function normalizeMagicResourceId(value) {
  return String(value || '').trim();
}

function _safeChatRoutePart(value) {
  return String(value || '').trim().replace(/[^A-Za-z0-9]/g, '');
}

function _chatRouteHexEncode(value) {
  return Array.from(String(value || '')).map((ch) => ch.charCodeAt(0).toString(16).padStart(4, '0')).join('');
}

function _chatRouteHexDecode(value) {
  const raw = String(value || '').trim();
  if (!raw || raw.length % 4 !== 0 || /[^0-9a-f]/i.test(raw)) return '';
  try {
    const chars = [];
    for (let i = 0; i < raw.length; i += 4) chars.push(String.fromCharCode(parseInt(raw.slice(i, i + 4), 16)));
    return chars.join('');
  } catch {
    return '';
  }
}

function _chatRouteUserPart(value) {
  return String(value || '').trim().split('@')[0] || '';
}

function _isCleanChatRouteId(value) {
  const raw = String(value || '').trim();
  return raw === 'sstatus' || /^[cgnlpj][A-Za-z0-9]+$/.test(raw);
}

function chatRouteIdFromJid(value) {
  const rawInput = normalizeMagicResourceId(value);
  if (!rawInput) return '';
  if (_isCleanChatRouteId(rawInput) && !rawInput.includes('@')) return rawInput;
  const normalized = typeof _normalizeJid === 'function' ? _normalizeJid(rawInput) : rawInput.replace('@c.us', '@s.whatsapp.net');
  const lower = normalized.toLowerCase();
  if (lower === 'status@broadcast') return 'sstatus';
  const userPart = _chatRouteUserPart(normalized);
  if (!userPart) return '';
  if (lower.endsWith('@newsletter')) return `n${_safeChatRoutePart(userPart)}`;
  if (lower.endsWith('@g.us')) {
    const tail = _safeChatRoutePart(userPart.split('-').filter(Boolean).pop() || userPart);
    return tail ? `g${tail}` : `j${_chatRouteHexEncode(normalized)}`;
  }
  if (lower.endsWith('@lid')) return `l${_safeChatRoutePart(userPart)}`;
  if (lower.endsWith('@s.whatsapp.net')) return `p${_safeChatRoutePart(userPart)}`;
  return `j${_chatRouteHexEncode(normalized)}`;
}

function _findChatByRouteId(routeId) {
  const token = String(routeId || '').trim();
  if (!token) return null;
  const records = [
    ...(Array.isArray(state.chats) ? state.chats : []),
    ...(state.activeChatInfo ? [state.activeChatInfo] : []),
    ...(window._activeNewsletterThread ? [window._activeNewsletterThread] : []),
    ...(state.knownGroupChatsByJid instanceof Map ? [...state.knownGroupChatsByJid.values()] : []),
  ];
  return records.find((record) => {
    const id = normalizeMagicResourceId(record?.id || record?.jid || '');
    return id && chatRouteIdsMatch(id, token);
  }) || null;
}

function resolveChatIdFromRouteId(value) {
  const raw = normalizeMagicResourceId(value);
  if (!raw) return '';
  if (raw.includes('@')) return typeof _normalizeJid === 'function' ? _normalizeJid(raw) : raw.replace('@c.us', '@s.whatsapp.net');
  const match = _findChatByRouteId(raw);
  if (match?.id || match?.jid) return typeof _normalizeJid === 'function' ? _normalizeJid(String(match.id || match.jid)) : String(match.id || match.jid);
  if (raw === 'sstatus') return 'status@broadcast';
  const prefix = raw.slice(0, 1);
  const body = raw.slice(1);
  if (!body) return raw;
  if (prefix === 'g') return `${body}@g.us`;
  if (prefix === 'n') return `${body}@newsletter`;
  if (prefix === 'l') return `${body}@lid`;
  if (prefix === 'p') return `${body}@s.whatsapp.net`;
  if (prefix === 'j') return _chatRouteHexDecode(body) || raw;
  return raw;
}

function chatRouteIdsMatch(left, right) {
  const a = normalizeMagicResourceId(left);
  const b = normalizeMagicResourceId(right);
  if (!a || !b) return false;
  const normalizedA = a.includes('@') && typeof _normalizeJid === 'function' ? _normalizeJid(a) : a;
  const normalizedB = b.includes('@') && typeof _normalizeJid === 'function' ? _normalizeJid(b) : b;
  if (normalizedA === normalizedB) return true;
  const routeA = chatRouteIdFromJid(normalizedA);
  const routeB = chatRouteIdFromJid(normalizedB);
  if (routeA === routeB) return true;
  const bareA = !a.includes('@') ? _safeChatRoutePart(a) : '';
  const bareB = !b.includes('@') ? _safeChatRoutePart(b) : '';
  return !!((bareA && routeB.slice(1) === bareA) || (bareB && routeA.slice(1) === bareB));
}

function hasScopedMagicResource() {
  return !!(window.MAGIC_MODE && normalizeMagicResourceType() && normalizeMagicResourceId(window.MAGIC_RESOURCE_ID));
}

function isGroupScopedMagicLink() {
  return hasScopedMagicResource() && normalizeMagicResourceType() === 'group';
}

function isUrlScopedMagicLink() {
  return hasScopedMagicResource() && normalizeMagicResourceType() === 'url';
}

function parseMagicUrlScope(value = window.MAGIC_RESOURCE_ID) {
  const raw = String(value || '').trim();
  if (!raw) return { screen: 'chats', overlay: null, chatId: '' };
  try {
    const url = new URL(raw, window.location.origin);
    return {
      screen: normalizeDashboardScreen(url.searchParams.get('screen') || 'chats'),
      overlay: normalizeDashboardOverlay(url.searchParams.get('overlay') || ''),
      chatId: normalizeMagicResourceId(url.searchParams.get('chat') || ''),
    };
  } catch {
    try {
      const query = raw.includes('?') ? raw.slice(raw.indexOf('?') + 1) : raw;
      const params = new URLSearchParams(query);
      return {
        screen: normalizeDashboardScreen(params.get('screen') || 'chats'),
        overlay: normalizeDashboardOverlay(params.get('overlay') || ''),
        chatId: normalizeMagicResourceId(params.get('chat') || ''),
      };
    } catch {
      return { screen: 'chats', overlay: null, chatId: '' };
    }
  }
}

function isSupportMagicRole(role = getMagicRole()) {
  return String(role || '').trim().toLowerCase() === 'support';
}

function isGroupOperatorMagicRole(role = getMagicRole()) {
  const normalized = String(role || '').trim().toLowerCase().replace(/-/g, '_');
  return normalized === 'group_operator';
}

function magicLinkAllowsChatId(chatId) {
  if (!hasScopedMagicResource()) return true;
  if (isUrlScopedMagicLink()) {
    const scopedChatId = parseMagicUrlScope().chatId;
    if (!scopedChatId) return !chatId;
    return chatRouteIdsMatch(chatId, scopedChatId);
  }
  return chatRouteIdsMatch(chatId, window.MAGIC_RESOURCE_ID);
}

function magicLinkAllowsScreen(screen) {
  if (isUrlScopedMagicLink()) {
    return normalizeDashboardScreen(screen) === parseMagicUrlScope().screen;
  }
  if (!isGroupScopedMagicLink()) return true;
  return normalizeDashboardScreen(screen) === 'chats';
}

function magicLinkFallbackScreen() {
  if (isUrlScopedMagicLink()) return parseMagicUrlScope().screen || 'chats';
  return 'chats';
}

function _buildOrderedDashboardUrlParams({ sessionId, screen, overlay, chatId } = {}) {
  const existing = new URLSearchParams(window.location.search);
  const params = new URLSearchParams();
  const normalizedScreen = normalizeDashboardScreen(screen || 'chats');
  const routeChatId = chatRouteIdFromJid(chatId);
  if (sessionId) params.set('session', sessionId);
  if (normalizedScreen && normalizedScreen !== 'chats') params.set('screen', normalizedScreen);
  if (overlay) params.set('overlay', overlay);
  if (
    routeChatId
    && (
      normalizedScreen === 'chats'
      || (normalizedScreen === 'channels' && routeChatId.startsWith('n'))
      || (normalizedScreen === 'status' && routeChatId === 'sstatus')
      || (normalizedScreen === 'communities' && routeChatId.startsWith('g'))
    )
  ) {
    params.set('chat', routeChatId);
  }
  const managed = new Set(DASHBOARD_URL_STATE_PARAMS);
  existing.forEach((value, key) => {
    if (!managed.has(key)) params.append(key, value);
  });
  return params;
}

function _updateDashboardUrlState(patch = {}, { replace = true } = {}) {
  if (window.MAGIC_MODE) return;
  try {
    const sessionId = patch.sessionId !== undefined ? patch.sessionId : state.activeSessionId;
    const chatId = patch.chatId !== undefined ? patch.chatId : state.activeChatId;
    const screen = patch.screen !== undefined ? normalizeDashboardScreen(patch.screen) : normalizeDashboardScreen(state.activeScreen);
    const overlay = patch.overlay !== undefined ? normalizeDashboardOverlay(patch.overlay) : normalizeDashboardOverlay(state.activeOverlay);
    const params = _buildOrderedDashboardUrlParams({ sessionId, screen, overlay, chatId });
    const qs = params.toString();
    const method = replace ? 'replaceState' : 'pushState';
    history[method]({}, '', qs ? `?${qs}` : window.location.pathname);
  } catch {}
}

function _setDashboardScreenState(screen, options = {}) {
  if (!magicLinkAllowsScreen(screen)) screen = magicLinkFallbackScreen();
  state.activeScreen = normalizeDashboardScreen(screen);
  if (options.clearOverlay !== false) state.activeOverlay = null;
  if (!options.skipUrl) _updateDashboardUrlState({ screen: state.activeScreen, overlay: state.activeOverlay });
}

function _setDashboardOverlayState(overlay, options = {}) {
  state.activeOverlay = normalizeDashboardOverlay(overlay);
  if (!options.skipUrl) _updateDashboardUrlState({ overlay: state.activeOverlay });
}

function _clearDashboardOverlayState(options = {}) {
  state.activeOverlay = null;
  if (!options.skipUrl) _updateDashboardUrlState({ overlay: null });
}

window.WhatsApiIdentity = {
  ...(window.WhatsApiIdentity || {}),
  chatRouteIdFromJid,
  resolveChatIdFromRouteId,
  chatRouteIdsMatch,
};
window.chatRouteIdFromJid = chatRouteIdFromJid;
window.resolveChatIdFromRouteId = resolveChatIdFromRouteId;
window.chatRouteIdsMatch = chatRouteIdsMatch;

function _applyPendingViewState() {
  const pending = window._pendingViewState || null;
  if (!pending) return;
  window._pendingViewState = null;
  const screen = magicLinkAllowsScreen(pending.screen) ? normalizeDashboardScreen(pending.screen) : magicLinkFallbackScreen();
  const overlay = normalizeDashboardOverlay(pending.overlay);
  const railMap = {
    chats: 'railChats',
    status: 'railStatus',
    channels: 'railChannels',
    communities: 'railCommunities',
    contacts: 'railContacts',
  };
  if (typeof switchRailTab === 'function') {
    switchRailTab(railMap[screen] || 'railChats', { skipUrl: true });
  } else {
    state.activeScreen = screen;
  }
  if (!overlay) {
    _updateDashboardUrlState({ screen, overlay: null });
    return;
  }
  const isAdminUser = typeof isDashboardSuperAdminRole === 'function'
    ? isDashboardSuperAdminRole(state.user?.role)
    : String(state.user?.role || '').trim().toLowerCase() === 'super_admin';
  const overlayOpeners = {
    logs: () => (typeof openLogsGroupOverlay === 'function' ? openLogsGroupOverlay({ skipUrl: true }) : null),
    tools: () => (typeof openToolsGroupOverlay === 'function' ? openToolsGroupOverlay({ skipUrl: true }) : null),
    automation: () => (typeof openAutomationOverlay === 'function' ? openAutomationOverlay({ skipUrl: true }) : null),
    settings: () => (
      isAdminUser
        ? (typeof openAdminPanelOverlay === 'function' ? openAdminPanelOverlay({ skipUrl: true }) : null)
        : (typeof openUserSettingsOverlay === 'function' ? openUserSettingsOverlay({ skipUrl: true }) : null)
    ),
    admin: () => (typeof openAdminPanelOverlay === 'function' ? openAdminPanelOverlay({ skipUrl: true }) : null),
    user: () => (typeof openUserSettingsOverlay === 'function' ? openUserSettingsOverlay({ skipUrl: true }) : null),
  };
  overlayOpeners[overlay]?.();
  _updateDashboardUrlState({ screen, overlay });
}

function shouldDeferChatBootstrapForPendingView() {
  if (window._pendingDeepLink?.chatId) return false;
  const pendingScreen = window._pendingViewState?.screen || new URLSearchParams(window.location.search).get('screen') || '';
  if (!pendingScreen) return false;
  const screen = magicLinkAllowsScreen(pendingScreen) ? normalizeDashboardScreen(pendingScreen) : magicLinkFallbackScreen();
  return screen !== 'chats';
}

window._updateDashboardUrlState = _updateDashboardUrlState;
window._setDashboardScreenState = _setDashboardScreenState;
window._setDashboardOverlayState = _setDashboardOverlayState;
window._clearDashboardOverlayState = _clearDashboardOverlayState;
window._applyPendingViewState = _applyPendingViewState;
window.shouldDeferChatBootstrapForPendingView = shouldDeferChatBootstrapForPendingView;
window.shouldForceCommunityGroupsRefresh = shouldForceCommunityGroupsRefresh;
window.normalizeMagicResourceType = normalizeMagicResourceType;
window.hasScopedMagicResource = hasScopedMagicResource;
window.isGroupScopedMagicLink = isGroupScopedMagicLink;
window.isUrlScopedMagicLink = isUrlScopedMagicLink;
window.isSupportMagicRole = isSupportMagicRole;
window.isGroupOperatorMagicRole = isGroupOperatorMagicRole;
window.magicLinkAllowsChatId = magicLinkAllowsChatId;
window.magicLinkAllowsScreen = magicLinkAllowsScreen;
window.magicLinkFallbackScreen = magicLinkFallbackScreen;
window.parseMagicUrlScope = parseMagicUrlScope;

// ── Magic link mode (P3-ADMIN-5) ─────────────────────────────────────────
// window.MAGIC_MODE / MAGIC_SESSION_ID / MAGIC_LABEL injected by EJS if ?token= valid
if (window.MAGIC_MODE) {
  document.addEventListener('DOMContentLoaded', () => {
    const hideIds = [
      'railUserBtn', 'railAdminBtn', 'btnUserSettings', 'btnUserManager',
      'btnLogsGroup', 'btnToolsGroup',
      'btnNewChat', 'btnNewGroup',
      'sidebarUserCard',
      'railContacts', 'mobileDockContacts',
    ];
    const magicResourceType = String(window.MAGIC_RESOURCE_TYPE || '').trim().toLowerCase();
    if (isGroupScopedMagicLink()) {
      hideIds.push('railStatus', 'railChannels', 'railCommunities', 'mobileDockStatus', 'mobileDockCommunities');
    }
    if (isUrlScopedMagicLink()) {
      const scopedScreen = parseMagicUrlScope().screen;
      const screenRailIds = {
        chats: ['railChats', 'mobileDockChats'],
        status: ['railStatus', 'mobileDockStatus'],
        channels: ['railChannels'],
        communities: ['railCommunities', 'mobileDockCommunities'],
        contacts: ['railContacts', 'mobileDockContacts'],
      };
      Object.entries(screenRailIds).forEach(([screen, ids]) => {
        if (screen !== scopedScreen) hideIds.push(...ids);
      });
    }
    if (!isUrlScopedMagicLink() && !['community', 'communities'].includes(magicResourceType)) {
      hideIds.push('railCommunities');
    }
    if (!isUrlScopedMagicLink() && !['channel', 'channels', 'newsletter', 'newsletters'].includes(magicResourceType)) {
      hideIds.push('railChannels');
    }
    hideIds.forEach(id => {
      const el = document.getElementById(id);
      if (el) el.style.display = 'none';
    });
    if (isReadOnlyMagicRole()) {
      document.querySelectorAll('[data-hide-magic]').forEach(el => el.style.display = 'none');
    }
    const sidebar = document.querySelector('.sidebar');
    if (sidebar) {
      const banner = document.createElement('div');
      banner.style.cssText = 'background:var(--bg-3);color:var(--text-2);font-size:11px;text-align:center;padding:4px 8px;flex-shrink:0;border-bottom:1px solid #3b4a54;';
      const label = typeof magicLinkRoleLabel === 'function'
        ? magicLinkRoleLabel(getMagicRole())
        : (isReadOnlyMagicRole() ? 'Viewer' : `Shared ${getMagicRole()}`);
      banner.textContent = `👁 ${label} — ` + (window.MAGIC_LABEL || 'magic link');
      sidebar.insertBefore(banner, sidebar.firstChild);
    }
  });
}

// ── IndexedDB cache (P3-PERF-4) ──────────────────────────────────────────
const _idbName = 'whatsapi_cache';
const _idbVersion = 1;
let _idb = null;
const _apiResponseMemoryCache = new Map();
const _apiResponsePending = new Map();
let _knownGroupChatsHydrateSessionId = '';
let _knownGroupChatsHydratePromise = null;
let _knownGroupChatsHydrateTs = 0;
const KNOWN_GROUP_CHATS_CACHE_TTL = 5 * 60 * 1000;

function _isDashboardCacheDisabled() {
  return typeof getPref === 'function' ? !!getPref('disable_cache', false) : false;
}

function _openIdb() {
  return new Promise((resolve) => {
    if (_idb) { resolve(_idb); return; }
    if (!window.indexedDB) { resolve(null); return; }
    const req = indexedDB.open(_idbName, _idbVersion);
    req.onupgradeneeded = (e) => {
      const db = e.target.result;
      if (!db.objectStoreNames.contains('cache')) {
        db.createObjectStore('cache', { keyPath: 'key' });
      }
    };
    req.onsuccess = (e) => { _idb = e.target.result; resolve(_idb); };
    req.onerror = () => resolve(null);
  });
}

async function _idbGet(key) {
  try {
    const db = await _openIdb();
    if (!db) return null;
    return new Promise(resolve => {
      const tx = db.transaction('cache', 'readonly');
      const req = tx.objectStore('cache').get(key);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => resolve(null);
    });
  } catch { return null; }
}

async function _idbSet(key, value, ttlMs = 300000) {
  try {
    if (_isDashboardCacheDisabled()) return;
    const db = await _openIdb();
    if (!db) return;
    const tx = db.transaction('cache', 'readwrite');
    tx.objectStore('cache').put({ key, value, expiresAt: Date.now() + ttlMs });
  } catch {}
}

async function _idbDeleteWhere(predicate) {
  try {
    const db = await _openIdb();
    if (!db || typeof predicate !== 'function') return;
    await new Promise((resolve) => {
      const tx = db.transaction('cache', 'readwrite');
      const store = tx.objectStore('cache');
      const req = store.openCursor();
      req.onsuccess = (e) => {
        const cursor = e.target.result;
        if (!cursor) { resolve(); return; }
        const row = cursor.value || {};
        if (predicate(cursor.key, row)) cursor.delete();
        cursor.continue();
      };
      req.onerror = () => resolve();
      tx.oncomplete = () => resolve();
    });
  } catch {}
}

async function _idbGetIfFresh(key) {
  try {
    if (_isDashboardCacheDisabled()) return null;
    const row = await _idbGet(key);
    if (!row || Date.now() > row.expiresAt) return null;
    return row.value;
  } catch { return null; }
}

async function ensureKnownGroupChatsHydrated(force = false) {
  const sessionId = String(state.activeSessionId || '').trim();
  if (!sessionId) return state.knownGroupChatIds;
  const now = Date.now();
  const isFresh = _knownGroupChatsHydrateSessionId === sessionId
    && (now - _knownGroupChatsHydrateTs) < KNOWN_GROUP_CHATS_CACHE_TTL;
  if (!force && state.knownGroupChatIds instanceof Set && state.knownGroupChatIds.size && isFresh) {
    return state.knownGroupChatIds;
  }
  if (_knownGroupChatsHydrateSessionId === sessionId && _knownGroupChatsHydratePromise) {
    return _knownGroupChatsHydratePromise;
  }
  _knownGroupChatsHydrateSessionId = sessionId;
  _knownGroupChatsHydratePromise = (async () => {
    const cacheKey = `known_groups_${sessionId}`;
    if (!force && (!state.knownGroupChatIds || !state.knownGroupChatIds.size)) {
      const cached = await _idbGetIfFresh(cacheKey);
      if (Array.isArray(cached) && cached.length) {
        rememberKnownGroupChats(cached.map((group) => ({
          ...group,
          isGroup: true,
        })), true);
      }
    }
    if (!force && state.knownGroupChatIds instanceof Set && state.knownGroupChatIds.size && isFresh) {
      return state.knownGroupChatIds;
    }
    try {
      const response = await apiFetch('/api/sync/participating', {
        method: 'POST',
        body: JSON.stringify({
          sessionId,
          kind: 'group',
        }),
      });
      const data = await response.json();
      if (data?.success) {
        const groups = Array.isArray(data.data?.groups) ? data.data.groups : [];
        rememberKnownGroupChats(groups.map((group) => ({
          ...group,
          isGroup: true,
        })), true);
        _knownGroupChatsHydrateTs = Date.now();
        _idbSet(cacheKey, groups, KNOWN_GROUP_CHATS_CACHE_TTL);
      }
    } catch {}
    return state.knownGroupChatIds;
  })();
  try {
    return await _knownGroupChatsHydratePromise;
  } finally {
    if (_knownGroupChatsHydrateSessionId === sessionId) {
      _knownGroupChatsHydratePromise = null;
    }
  }
}

async function _idbPrune() {
  try {
    const db = await _openIdb();
    if (!db) return;
    const now = Date.now();
    await new Promise((resolve) => {
      const tx = db.transaction('cache', 'readwrite');
      const store = tx.objectStore('cache');
      const req = store.openCursor();
      req.onsuccess = (e) => {
        const cursor = e.target.result;
        if (!cursor) { resolve(); return; }
        if (cursor.value.expiresAt < now) cursor.delete();
        cursor.continue();
      };
      req.onerror = () => resolve();
    });
  } catch {}
}
// Prune expired IDB cache entries every 10 minutes without waking hidden tabs.
setInterval(() => {
  if (document.visibilityState === 'hidden') return;
  _idbPrune();
}, 600000);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') _idbPrune();
});

/** Clear all IndexedDB cache entries for a given session prefix, or everything if no prefix. */
async function _idbClearSession(sessionId) {
  try {
    await _idbDeleteWhere((key) => {
      const text = String(key || '');
      return !sessionId || text.includes(sessionId);
    });
  } catch {}
}

function _getApiIdentityScope() {
  if (state?.user?._magicLink) {
    return [
      'magic',
      state.user?.source || 'magic',
      state.user?.scopedSessionId || window.MAGIC_SESSION_ID || 'global',
      state.user?.role || window.MAGIC_ROLE || 'viewer',
    ].join(':');
  }
  if (state?.user?.id != null) {
    return ['user', String(state.user.id), state.user.role || 'user'].join(':');
  }
  return 'guest';
}

function _stableStringify(value) {
  if (value == null) return '';
  if (Array.isArray(value)) return `[${value.map((item) => _stableStringify(item)).join(',')}]`;
  if (typeof value === 'object') {
    const entries = Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${_stableStringify(value[key])}`);
    return `{${entries.join(',')}}`;
  }
  return JSON.stringify(value);
}

function _simpleHash(value) {
  const text = String(value || '');
  let hash = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

function _parseApiRequestBody(opts = {}) {
  if (!opts || opts.body == null || opts.body instanceof FormData) return null;
  if (typeof opts.body === 'string') {
    try { return JSON.parse(opts.body); } catch { return null; }
  }
  if (typeof opts.body === 'object') return opts.body;
  return null;
}

function _normalizeApiPath(path) {
  try {
    return new URL(path, window.location.origin);
  } catch {
    return new URL(String(path || ''), window.location.origin);
  }
}

function _extractApiSessionId(url, body) {
  const fromQuery = String(url.searchParams.get('sessionId') || '').trim();
  const fromBody = String(body?.sessionId || body?.scopedSessionId || '').trim();
  if (fromQuery) return fromQuery;
  if (fromBody) return fromBody;
  if (url.pathname.startsWith('/api/')) return String(state?.activeSessionId || '').trim() || null;
  return null;
}

function _matchApiCacheRule(pathname, method, body) {
  const rules = [
    { re: /^\/api\/me$/, methods: ['GET'], family: 'account', ttlMs: 60_000, includeBody: false },
    { re: /^\/api\/profile$/, methods: ['GET'], family: 'account', ttlMs: 120_000, includeBody: false },
    { re: /^\/api\/prefs$/, methods: ['GET'], family: 'prefs', ttlMs: 120_000, includeBody: false },
    { re: /^\/api\/api-key$/, methods: ['GET'], family: 'account', ttlMs: 120_000, includeBody: false },
    { re: /^\/api\/login\/sessions(?:\/[^/]+\/history)?$/, methods: ['GET'], family: 'login-sessions', ttlMs: 60_000, includeBody: false },
    { re: /^\/api\/my-links$/, methods: ['GET'], family: 'links', ttlMs: 120_000, includeBody: false },
    { re: /^\/api\/2fa\/setup$/, methods: ['GET'], family: 'account', ttlMs: 300_000, includeBody: false },
    { re: /^\/api\/sessions(?:\/[^/]+\/status)?$/, methods: ['GET'], family: 'sessions', ttlMs: 20_000, includeBody: false },
    { re: /^\/api\/chats\/overview$/, methods: ['POST'], family: 'chats', ttlMs: 20_000, includeBody: true },
    { re: /^\/api\/chats\/search$/, methods: ['POST'], family: 'chats-search', ttlMs: 15_000, includeBody: true },
    { re: /^\/api\/chats\/messages$/, methods: ['POST'], family: 'messages', ttlMs: 15_000, includeBody: true },
    { re: /^\/api\/chats\/messages\/media$/, methods: ['POST'], family: 'media-list', ttlMs: 30_000, includeBody: true },
    { re: /^\/api\/chats\/info$/, methods: ['POST'], family: 'chat-info', ttlMs: 45_000, includeBody: true },
    { re: /^\/api\/calls\/for-chat$/, methods: ['POST'], family: 'calls', ttlMs: 20_000, includeBody: true },
    { re: /^\/api\/contacts$/, methods: ['GET', 'POST'], family: 'contacts', ttlMs: 60_000, includeBody: true },
    { re: /^\/api\/contacts\/profile$/, methods: ['POST'], family: 'contacts-profile', ttlMs: 60_000, includeBody: true },
    { re: /^\/api\/groups$/, methods: ['GET', 'POST'], family: 'groups', ttlMs: 45_000, includeBody: true, when: (payload) => !payload?.action },
    { re: /^\/api\/groups\/metadata$/, methods: ['POST'], family: 'groups', ttlMs: 45_000, includeBody: true },
    { re: /^\/api\/groups\/requests$/, methods: ['POST'], family: 'groups-requests', ttlMs: 20_000, includeBody: true },
    { re: /^\/api\/communities$/, methods: ['GET', 'POST'], family: 'communities', ttlMs: 45_000, includeBody: true, when: (payload) => !payload?.action },
    { re: /^\/api\/communities\/linked$/, methods: ['POST'], family: 'communities', ttlMs: 45_000, includeBody: true },
    { re: /^\/api\/newsletters\/list$/, methods: ['GET', 'POST'], family: 'newsletters', ttlMs: 45_000, includeBody: true },
    { re: /^\/api\/newsletters\/metadata$/, methods: ['POST'], family: 'newsletters', ttlMs: 45_000, includeBody: true },
    { re: /^\/api\/newsletters\/participants$/, methods: ['POST'], family: 'newsletters', ttlMs: 20_000, includeBody: true },
    { re: /^\/api\/newsletters\/history$/, methods: ['POST'], family: 'newsletters-history', ttlMs: 20_000, includeBody: true },
    { re: /^\/api\/profile\/info$/, methods: ['POST'], family: 'profile', ttlMs: 60_000, includeBody: true },
    { re: /^\/api\/privacy-settings\/fetch$/, methods: ['POST'], family: 'privacy', ttlMs: 60_000, includeBody: true },
    { re: /^\/api\/business\/catalog$/, methods: ['POST'], family: 'business', ttlMs: 60_000, includeBody: true, when: (payload) => ['list', 'collections', 'order'].includes(String(payload?.action || '').trim()) },
    { re: /^\/api\/bots$/, methods: ['POST'], family: 'bots', ttlMs: 60_000, includeBody: true },
  ];
  return rules.find((rule) => rule.methods.includes(method) && rule.re.test(pathname) && (!rule.when || rule.when(body)));
}

function _buildApiCacheDescriptor(path, method, opts = {}) {
  if (_isDashboardCacheDisabled() || opts.disableBrowserCache || opts.cache === 'no-store') return null;
  if (opts.body instanceof FormData) return null;
  const url = _normalizeApiPath(path);
  const body = _parseApiRequestBody(opts);
  const rule = _matchApiCacheRule(url.pathname, method, body);
  if (!rule) return null;

  const sessionId = _extractApiSessionId(url, body) || 'global';
  const identity = _getApiIdentityScope();
  const variant = rule.includeBody ? _stableStringify(body || {}) : '';
  const requestHash = _simpleHash(`${method}|${url.pathname}|${url.search}|${variant}`);
  const key = `api:${identity}:sess:${sessionId}:fam:${rule.family}:req:${requestHash}`;
  return { key, ttlMs: rule.ttlMs, family: rule.family, sessionId };
}

async function _readApiCacheEntry(key) {
  const memory = _apiResponseMemoryCache.get(key);
  if (memory && memory.expiresAt > Date.now()) return memory;
  if (memory) _apiResponseMemoryCache.delete(key);
  const entry = await _idbGetIfFresh(key);
  if (entry?.bodyText) {
    _apiResponseMemoryCache.set(key, entry);
    return entry;
  }
  return null;
}

function _buildSyntheticResponse(entry) {
  const headers = new Headers(entry?.headers || {});
  if (!headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
  if (entry?.source) headers.set('X-WhatsApi-Cache', entry.source);
  return new Response(entry?.bodyText || '', {
    status: Number(entry?.status || 200),
    statusText: entry?.statusText || 'OK',
    headers,
  });
}

async function _writeApiCacheEntry(key, payload, ttlMs) {
  const entry = { ...payload, expiresAt: Date.now() + ttlMs };
  _apiResponseMemoryCache.set(key, entry);
  await _idbSet(key, entry, ttlMs);
  return entry;
}

async function invalidateApiResponseCache({ sessionId = null, families = [], identity = null } = {}) {
  const familySet = new Set((families || []).filter(Boolean));
  const identityNeedle = identity ? `api:${identity}:` : null;
  const sessionNeedle = sessionId ? `:sess:${sessionId}:` : null;
  const matches = (key) => {
    const text = String(key || '');
    if (!text.startsWith('api:')) return false;
    if (identityNeedle && !text.startsWith(identityNeedle)) return false;
    if (sessionNeedle && !text.includes(sessionNeedle)) return false;
    if (!familySet.size) return true;
    return [...familySet].some((family) => text.includes(`:fam:${family}:`));
  };

  for (const key of [..._apiResponseMemoryCache.keys()]) {
    if (matches(key)) _apiResponseMemoryCache.delete(key);
  }
  for (const key of [..._apiResponsePending.keys()]) {
    if (matches(key)) _apiResponsePending.delete(key);
  }
  await _idbDeleteWhere((key) => matches(key));
}

window.invalidateApiResponseCache = invalidateApiResponseCache;

function _mutationFamiliesForPath(path, method, opts = {}) {
  if (method === 'GET') return [];
  const pathname = _normalizeApiPath(path).pathname;
  const body = _parseApiRequestBody(opts);
  if (pathname === '/api/login' || pathname === '/api/logout' || pathname === '/api/login/heartbeat') return [];
  if (/^\/api\/sessions\/[^/]+\/heartbeat$/.test(pathname)) return [];
  if (/^\/api\/send$/.test(pathname) || /^\/api\/status\/send$/.test(pathname) || /^\/api\/bulk\/send$/.test(pathname)) return ['chats', 'messages', 'media-list', 'chat-info'];
  if (/^\/api\/messages\/action$/.test(pathname)) return ['messages', 'chats', 'media-list', 'chat-info'];
  if (/^\/api\/chats\/action$/.test(pathname)) return ['chats', 'chat-info', 'messages'];
  if (/^\/api\/groups/.test(pathname)) return ['groups', 'groups-requests', 'chats', 'chat-info', 'messages', 'communities'];
  if (/^\/api\/communities/.test(pathname)) return ['communities', 'groups', 'chats', 'chat-info'];
  if (/^\/api\/newsletters/.test(pathname)) return ['newsletters', 'newsletters-history', 'chats'];
  if (/^\/api\/contacts/.test(pathname)) return ['contacts', 'contacts-profile', 'chat-info', 'chats', 'messages'];
  if (/^\/api\/profile\/update$/.test(pathname)) return ['profile', 'contacts', 'contacts-profile', 'sessions', 'chats'];
  if (/^\/api\/privacy-settings$/.test(pathname)) return ['privacy'];
  if (/^\/api\/business/.test(pathname)) return ['business'];
  if (/^\/api\/sessions/.test(pathname)) return ['sessions', 'profile', 'contacts', 'chats', 'messages', 'chat-info'];
  if (/^\/api\/prefs$/.test(pathname)) return ['prefs'];
  if (/^\/api\/profile$/.test(pathname) || /^\/api\/api-key$/.test(pathname) || /^\/api\/2fa/.test(pathname) || /^\/api\/my-links/.test(pathname)) return ['account', 'prefs', 'links'];
  if (/^\/api\/login\/sessions/.test(pathname)) return ['login-sessions'];
  return _matchApiCacheRule(pathname, method, body) ? [] : [];
}

async function _performSmartApiFetch(path, opts, method) {
  const descriptor = _buildApiCacheDescriptor(path, method, opts);
  if (!descriptor) {
    const response = await fetch(path, opts);
    const families = _mutationFamiliesForPath(path, method, opts);
    if (response.ok && families.length) {
      await invalidateApiResponseCache({
        sessionId: _extractApiSessionId(_normalizeApiPath(path), _parseApiRequestBody(opts)),
        families,
      });
    }
    return response;
  }

  const cached = await _readApiCacheEntry(descriptor.key);
  if (cached) return _buildSyntheticResponse({ ...cached, source: 'hit' });

  if (_apiResponsePending.has(descriptor.key)) {
    const pendingEntry = await _apiResponsePending.get(descriptor.key);
    return _buildSyntheticResponse({ ...pendingEntry, source: 'shared' });
  }

  const pending = (async () => {
    const response = await fetch(path, opts);
    const bodyText = await response.clone().text();
    const entry = {
      status: response.status,
      statusText: response.statusText,
      headers: { 'Content-Type': response.headers.get('Content-Type') || 'application/json' },
      bodyText,
    };
    if (response.ok) {
      await _writeApiCacheEntry(descriptor.key, entry, descriptor.ttlMs);
    }
    return entry;
  })();

  _apiResponsePending.set(descriptor.key, pending);
  try {
    const entry = await pending;
    return _buildSyntheticResponse({ ...entry, source: 'miss' });
  } finally {
    _apiResponsePending.delete(descriptor.key);
  }
}

/** Clear in-memory chat/message state for a session and re-render. */
function _clearSessionMemory(sessionId) {
  if (state.activeSessionId !== sessionId) return;
  state.chats = [];
  state.messages = [];
  state.reactions = {};
  if (typeof setActiveChatId === 'function') setActiveChatId(null);
  else state.activeChatId = null;
  state.chatsOffset = 0;
  state.chatsHasMore = false;
  if (typeof renderChats === 'function') renderChats();
  if (typeof renderMessages === 'function') renderMessages();
  if (typeof updateChatHeader === 'function') updateChatHeader(null);
}

async function clearDashboardCache(sessionId = state.activeSessionId, { resetActiveView = false } = {}) {
  try {
    await _idbClearSession(sessionId);
  } catch {}
  try {
    await invalidateApiResponseCache({ sessionId });
  } catch {}

  clearDisplayNameCache();

  Object.keys(_chatInfoCache).forEach((key) => {
    if (!sessionId || key.startsWith(sessionId + ':')) delete _chatInfoCache[key];
  });
  Object.keys(_presenceCache).forEach((key) => {
    delete _presenceCache[key];
  });
  Object.keys(_presenceByChat).forEach((key) => {
    delete _presenceByChat[key];
  });
  Object.keys(_presenceTypingTimers).forEach((key) => {
    clearTimeout(_presenceTypingTimers[key]);
    delete _presenceTypingTimers[key];
  });
  Object.keys(_groupOnlineCount).forEach((key) => {
    delete _groupOnlineCount[key];
  });
  Object.keys(_profilePictureCache).forEach((key) => {
    if (!sessionId || key.startsWith(sessionId + ':')) delete _profilePictureCache[key];
  });

  if (!sessionId || state.activeSessionId === sessionId) {
    state.contacts = [];
    state.contactsByJid = new Map();
    state.contactsByPhone = new Map();
    state.contactsByLid = new Map();
  }

  if (resetActiveView && sessionId) {
    window.resetSessionsBootstrapSignature?.();
    _clearSessionMemory(sessionId);
  }
}

window.clearDashboardCache = clearDashboardCache;

let socket = null;
let _msgCursor = null;          // for load-more pagination
let _msgLoadingMore = false;    // prevent double-load
const _msgHistorySyncRequests = new Set(); // oldest-message anchors already handed to Baileys
const _msgHistorySyncInFlight = new Set();
let _msgHistorySyncAnimating = false;
let _msgHistorySyncAnimationDepth = 0;
let _msgManualHistorySyncLoading = false;
let _chatsLoadingMore = false;  // prevent double chat-page loads
let _msgLoading = false;        // prevent concurrent loadMessages() calls

function setMessageHistorySyncAnimating(active) {
  _msgHistorySyncAnimationDepth = Math.max(0, _msgHistorySyncAnimationDepth + (active ? 1 : -1));
  const next = _msgHistorySyncAnimationDepth > 0;
  if (_msgHistorySyncAnimating === next) return;
  _msgHistorySyncAnimating = next;
  if (typeof renderChatFilterTabs === 'function') renderChatFilterTabs();
}
const _groupOnlineCount = {};   // groupJid -> number of currently online members
const _presenceByChat = {};     // chatId -> participant JID -> latest live presence
const _presenceTypingTimers = {}; // "chatId|participant" -> timeout id
let _msgLoadToken = 0;          // incremented on each chat switch; stale fetches self-discard
let _msgAbortCtrl = null;       // AbortController for the current loadMessages fetch
let _msgEmptyTs = 0;            // timestamp of last empty result — throttle retries
let _preserveMsgScroll = false; // skip scrollTop=0 reset when loading more
const MESSAGE_RENDER_WINDOW_INITIAL = 80;
const MESSAGE_RENDER_WINDOW_STEP = 60;
let _msgRenderWindow = MESSAGE_RENDER_WINDOW_INITIAL;
const _chatInfoCache = {};      // "sessionId:chatId" → { data, expires }
const _presenceCache = {};      // chatId → { text, color }  (last-known presence subtitle)
const _profilePictureCache = {}; // "sessionId:type:target" → { url, expires, promise }
const _profilePictureFetchQueue = [];
let _profilePictureFetchActive = 0;
let _profilePictureFetchCooldownUntil = 0;
const PROFILE_PICTURE_FETCH_CONCURRENCY = 3;
const PROFILE_PICTURE_FETCH_COOLDOWN_MS = 120000;
let _notificationsEnabled = false;
const _liveEvents = [];         // circular buffer of last 200 WS events
const LIVE_EVENTS_MAX = 60;
let _liveEventsPaused = false;  // pause auto-scroll on hover
let _liveEventsUnread = 0;      // unread events since panel was last opened
let _qrScreenSessionId = null; // which session the QR screen is currently showing
let _qrPollTimer = null;        // timer for delayed QR show (cleared when session connects)
let _qrRenderMeta = { sessionId: null, sequence: 0, updatedAt: 0 };
const _connectedSessions = new Set(); // session IDs known to be connected (prevent QR flicker)

// Auto-download media messages (image/video) when they scroll into view
const _inlineMediaAutoDownloadObserver = ('IntersectionObserver' in window)
  ? new IntersectionObserver((entries) => {
      entries.forEach(e => {
        if (e.isIntersecting) {
          _inlineMediaAutoDownloadObserver.unobserve(e.target);
          const btn = e.target.querySelector('button[data-auto-dl]');
          if (btn && !btn.disabled) btn.click();
        }
      });
    }, { rootMargin: '200px', threshold: 0 })
  : null;

// Lazy-load profile pictures using IntersectionObserver
const _chatAvatarObserver = ('IntersectionObserver' in window)
  ? new IntersectionObserver((entries) => {
      entries.forEach(e => {
        if (e.isIntersecting && e.target.dataset.src) {
          e.target.src = e.target.dataset.src;
          delete e.target.dataset.src;
          _chatAvatarObserver.unobserve(e.target);
        }
      });
    }, { rootMargin: '100px' })
  : null;

// ── Unified contact name resolver ────────────────────────────────────────────
// Resolves any JID / phone → best display name using state.contacts + state.chats
//
// JID domain reference (from Baileys):
//   @s.whatsapp.net  — modern individual (PN user)
//   @c.us            — legacy individual alias, same as @s.whatsapp.net
//   @g.us            — group
//   @lid             — linked ID (opaque, NOT a phone number; cross-reference via contacts.lid)
//   @broadcast       — broadcast list / status@broadcast
//   @newsletter      — WhatsApp channel
//
// Display name priority: display/contact name > verified name > notify/push/short name > +phone > raw.
// Verified and notify-derived names are secondary evidence, but render as plain names.
function _drainProfilePictureFetchQueue() {
  if (Date.now() < _profilePictureFetchCooldownUntil) return;
  while (_profilePictureFetchActive < PROFILE_PICTURE_FETCH_CONCURRENCY && _profilePictureFetchQueue.length) {
    const next = _profilePictureFetchQueue.shift();
    if (!next) break;
    _profilePictureFetchActive += 1;
    Promise.resolve()
      .then(() => next.run())
      .catch(() => {})
      .finally(() => {
        _profilePictureFetchActive = Math.max(0, _profilePictureFetchActive - 1);
        _drainProfilePictureFetchQueue();
      });
  }
}

function _flushProfilePictureFetchQueue() {
  while (_profilePictureFetchQueue.length) {
    const next = _profilePictureFetchQueue.shift();
    try {
      next?.resolve?.(null);
    } catch {}
  }
}

function _enqueueProfilePictureFetch(task) {
  return new Promise((resolve) => {
    _profilePictureFetchQueue.push({
      resolve,
      run: async () => {
        try {
          resolve(await task());
        } catch {
          resolve(null);
        }
      },
    });
    _drainProfilePictureFetchQueue();
  });
}

function _normalizeJid(jid) {
  if (!jid) return jid;
  // Baileys normalizes @c.us → @s.whatsapp.net internally; we do the same
  return String(jid).replace('@c.us', '@s.whatsapp.net');
}

function _identityDigits(value) {
  return String(value || '').replace(/@.*/, '').replace(/^\+/, '').replace(/\D/g, '');
}

function _extractIdentityPhone(...values) {
  for (const value of values) {
    const raw = String(value || '').trim();
    if (!raw) continue;
    const normalized = raw.includes('@') ? _normalizeJid(raw) : raw;
    if (
      normalized.endsWith('@lid')
      || normalized.endsWith('@g.us')
      || normalized.endsWith('@newsletter')
      || normalized.endsWith('@broadcast')
      || normalized === 'status@broadcast'
    ) {
      continue;
    }
    const digits = _identityDigits(normalized);
    if (digits) return digits;
  }
  return '';
}

function isLidJid(value) {
  return _normalizeJid(String(value || '').trim()).endsWith('@lid');
}

function isGroupJid(value) {
  return _normalizeJid(String(value || '').trim()).endsWith('@g.us');
}

function isNewsletterJid(value) {
  return _normalizeJid(String(value || '').trim()).endsWith('@newsletter');
}

function isBroadcastJid(value) {
  const normalized = _normalizeJid(String(value || '').trim());
  return normalized === 'status@broadcast' || normalized.endsWith('@broadcast');
}

function isOpaqueIdentityJid(value) {
  return isLidJid(value) || isGroupJid(value) || isNewsletterJid(value) || isBroadcastJid(value);
}

function identityFallbackLabel(value, { group = 'Group', newsletter = 'Channel', lid = 'Unknown', direct = 'Unknown' } = {}) {
  const normalized = _normalizeJid(String(value || '').trim());
  if (isBroadcastJid(normalized)) return normalized === 'status@broadcast' ? 'WhatsApp Status' : 'Broadcast';
  if (isGroupJid(normalized)) return group;
  if (isNewsletterJid(normalized)) return newsletter;
  if (isLidJid(normalized)) return lid;
  const phone = _extractIdentityPhone(normalized);
  return phone ? `+${phone}` : direct;
}

function identityDirectFallbackLabel(value) {
  const normalized = _normalizeJid(String(value || '').trim());
  const phone = !isLidJid(normalized) ? _extractIdentityPhone(normalized) : '';
  if (phone) return `+${phone}`;
  if (isLidJid(normalized)) return normalized.replace(/@.*/, '');
  return identityFallbackLabel(normalized);
}

function formatPhoneDisplay(value) {
  const digits = _extractIdentityPhone(value);
  return digits ? `+${digits}` : '';
}

function _collectIdentityAliases(value) {
  const source = value && typeof value === 'object' ? value : { jid: value };
  const aliases = new Set();
  [
    source.jid,
    source.id,
    source.lid,
    source.pnJid,
    source.participant,
    source.participantAlt,
  ].forEach((entry) => {
    const normalized = _normalizeJid(String(entry || '').trim());
    if (!normalized) return;
    aliases.add(normalized);
    const digits = _extractIdentityPhone(normalized);
    if (digits) aliases.add(digits);
  });
  [
    source.phone,
    source.pn,
    source.phoneNumber,
  ].forEach((entry) => {
    const digits = _identityDigits(entry);
    if (!digits) return;
    aliases.add(digits);
    aliases.add(`${digits}@s.whatsapp.net`);
  });
  return [...aliases];
}

function _lookupIdentityContacts(value) {
  const aliases = _collectIdentityAliases(value);
  const matches = [];
  const seen = new Set();
  aliases.forEach((alias) => {
    if (!alias) return;
      const digits = _extractIdentityPhone(alias);
    [
      state.contactsByJid?.get(alias),
      state.contactsByLid?.get(alias),
      digits ? state.contactsByPhone?.get(digits) : null,
    ].forEach((candidate) => {
      if (!candidate) return;
      const key = String(candidate.jid || candidate.id || candidate.lid || candidate.phone || '');
      if (!key || seen.has(key)) return;
      seen.add(key);
      matches.push(candidate);
    });
  });
  return matches;
}

function _mergeIdentityRecord(...records) {
  const valid = records.filter((record) => record && typeof record === 'object');
  if (!valid.length) return null;
  const aliases = [...new Set(valid.flatMap((record) => _collectIdentityAliases(record)))];
  const preferredJid = aliases.find((alias) => alias.endsWith('@s.whatsapp.net'))
    || aliases.find((alias) => alias.endsWith('@c.us'))
    || aliases.find((alias) => alias.endsWith('@lid'))
    || aliases.find((alias) => alias.includes('@'))
    || '';
  const lid = aliases.find((alias) => alias.endsWith('@lid'))
    || _normalizeJid(String(valid.find((record) => record?.lid)?.lid || ''))
    || '';
  const phone = valid
    .map((record) => _extractIdentityPhone(record?.pn, record?.phone, record?.phoneNumber, record?.pnJid, record?.jid, record?.id))
    .find(Boolean) || '';
  const merged = valid.reduce((acc, record) => ({ ...acc, ...record }), {});
  const name = _pickIdentityName(valid);
  const verifiedName = valid
    .map((record) => String(record?.verifiedName || record?.verified_name || '').trim())
    .find(Boolean) || null;
  const profilePicture = valid
    .map((record) => record?.profilePicture || record?.profilePicUrl || record?.profile_picture || null)
    .find(Boolean) || null;
  const fallbackName = pickMeaningfulDisplayName(merged.name);
  const fallbackVerifiedName = pickMeaningfulDisplayName(merged.verifiedName, merged.verified_name);
  return {
    ...merged,
    jid: _normalizeJid(String(merged.jid || preferredJid || '')),
    id: _normalizeJid(String(merged.id || preferredJid || lid || '')),
    lid: _normalizeJid(String(merged.lid || lid || '')),
    pn: phone || String(merged.pn || '').trim() || '',
    phone: phone || String(merged.phone || '').trim() || '',
    phoneNumber: phone || String(merged.phoneNumber || '').trim() || '',
    name: name || fallbackName || null,
    displayNameRank: Math.max(...valid.map(_identityDisplayNameRank), 0),
    display_name_rank: Math.max(...valid.map(_identityDisplayNameRank), 0),
    verifiedName: verifiedName || fallbackVerifiedName || null,
    profilePicture,
    profilePicUrl: profilePicture,
  };
}

function _identityDisplayNameRank(record = {}) {
  const explicit = Number(record?.displayNameRank ?? record?.display_name_rank ?? record?.nameRank ?? record?.name_rank);
  if (Number.isFinite(explicit) && explicit > 0) return explicit;
  const source = String(record?.nameSource || record?.identitySource || record?.source || '').trim().toLowerCase();
  if (['contact-sync', 'saved-contact', 'phone-contact', 'local-contact', 'dashboard-contact'].includes(source)) return 100;
  return 0;
}

function _identityNameCandidates(record = {}) {
  return [
    record?.display_name,
    record?.displayName,
    record?.name,
    record?.verified_name,
    record?.verifiedName,
    record?.push_name,
    record?.pushName,
    record?.short_name,
    record?.shortName,
    record?.notify_name,
    record?.notify,
  ];
}

function _pickIdentityName(records = []) {
  const list = (Array.isArray(records) ? records : [records])
    .filter((record) => record && typeof record === 'object');
  const fieldGroups = [
    ['display_name', 'displayName', 'name'],
    ['verified_name', 'verifiedName'],
    ['push_name', 'pushName'],
    ['short_name', 'shortName'],
    ['notify_name', 'notify'],
    ['name'],
  ];
  for (const fields of fieldGroups) {
    for (const record of list) {
      const name = pickMeaningfulDisplayName(...fields.map((field) => record?.[field]));
      if (name) return name;
    }
  }
  return null;
}

function _pickRankedIdentityName(records = [], { minRank = 0, includeVerified = true } = {}) {
  const list = (Array.isArray(records) ? records : [records])
    .filter((record) => record && typeof record === 'object')
    .map((record, index) => ({ record, index, rank: _identityDisplayNameRank(record) }))
    .filter((entry) => entry.rank >= minRank)
    .sort((a, b) => b.rank - a.rank || a.index - b.index);
  for (const entry of list) {
    const candidates = includeVerified
      ? _identityNameCandidates(entry.record)
      : _identityNameCandidates(entry.record).slice(0, 7);
    const name = pickMeaningfulDisplayName(...candidates);
    if (name) return name;
  }
  return null;
}

function _pickSavedContactName(record = {}) {
  return (Array.isArray(record) ? record : [record])
    .map((item) => _identitySavedName(item))
    .find(Boolean) || null;
}

function formatSecondaryIdentityDisplayName(value) {
  const name = pickMeaningfulDisplayName(value);
  if (!name) return null;
  return name.startsWith('~') ? name.slice(1).trim() : name;
}

function stripSecondaryIdentityMarker(value) {
  const text = String(value || '').trim();
  return text.startsWith('~') ? text.slice(1).trim() : text;
}

function formatBusinessDisplayName(value) {
  return formatSecondaryIdentityDisplayName(value);
}

function _identityHasSecondaryName(record = {}) {
  return !!pickMeaningfulDisplayName(
    record?.verified_name,
    record?.verifiedName,
    record?.notify_name,
    record?.notify,
    record?.push_name,
    record?.pushName,
    record?.short_name,
    record?.shortName
  );
}

function _identitySavedName(record = {}) {
  if (!record || typeof record !== 'object' || _identityDisplayNameRank(record) < 100) return null;
  return pickMeaningfulDisplayName(record.display_name, record.displayName, record.name);
}

function _identityPlainDisplayName(record = {}) {
  if (!record || typeof record !== 'object') return null;
  const source = String(record?.source || record?.nameSource || record?.identitySource || '').trim().toLowerCase();
  if (source === 'browser-cache') {
    const raw = pickMeaningfulDisplayName(record.display_name, record.displayName, record.name);
    if (String(raw || '').trim().startsWith('~')) return null;
  }
  return pickMeaningfulDisplayName(record.display_name, record.displayName, record.name);
}

function _identityVerifiedName(record = {}) {
  return pickMeaningfulDisplayName(record?.verified_name, record?.verifiedName);
}

function _identityNotifyName(record = {}) {
  return pickMeaningfulDisplayName(
    record?.push_name,
    record?.pushName,
    record?.short_name,
    record?.shortName,
    record?.notify_name,
    record?.notify
  );
}

function _pickIdentityDisplayName(records = []) {
  const list = (Array.isArray(records) ? records : [records])
    .filter((record) => record && typeof record === 'object');
  for (const record of list) {
    const displayName = _identityPlainDisplayName(record);
    if (displayName) return displayName;
  }
  for (const record of list) {
    const verifiedName = _identityVerifiedName(record);
    if (verifiedName) return formatSecondaryIdentityDisplayName(verifiedName);
  }
  for (const record of list) {
    const notifyName = _identityNotifyName(record);
    if (notifyName) return formatSecondaryIdentityDisplayName(notifyName);
  }
  return null;
}

function _findIdentityChatMatch(value) {
  const aliases = _collectIdentityAliases(value);
  for (const alias of aliases) {
    const match = findDirectChatByTarget(alias);
    if (match) return match;
  }
  return null;
}

function resolveActiveParticipant(jidOrPhone) {
  if (!jidOrPhone) return null;
  const targetAliases = new Set(_collectIdentityAliases(jidOrPhone));
  const participants = Array.isArray(state.activeChatInfo?.participants) ? state.activeChatInfo.participants : [];
  for (const participant of participants) {
    const participantAliases = _collectIdentityAliases(participant);
    if (participantAliases.some((alias) => targetAliases.has(alias))) {
      return _mergeIdentityRecord(..._lookupIdentityContacts(participant), participant);
    }
  }
  return null;
}

function resolveContact(jidOrPhone) {
  if (!jidOrPhone) return null;
  const raw = _normalizeJid(String(jidOrPhone));
  const isLid = raw.endsWith('@lid');
  const isGroup = raw.endsWith('@g.us');
  // Extract digits: for PN JIDs this is the phone number; for LID it's an opaque ID
  const phone = _extractIdentityPhone(raw);

  const activeParticipant = resolveActiveParticipant(raw);
  const lookupMatches = _lookupIdentityContacts(raw);
  if (activeParticipant || lookupMatches.length) {
    return _mergeIdentityRecord(...lookupMatches, activeParticipant);
  }

  // Fast-path: O(1) map lookups (built in loadContactsCache)
  try {
    if (state.contactsByJid) {
      const c = state.contactsByJid.get(raw);
      if (c) return c;
    }
    if (isLid && state.contactsByLid) {
      // contactsByLid is keyed by c.lid (e.g. "123456@lid"), populated from API response
      const c = state.contactsByLid.get(raw);
      if (c) return c;
    }
    if (!isLid && !isGroup && state.contactsByPhone && phone) {
      const c = state.contactsByPhone.get(phone);
      if (c) return c;
    }
  } catch { /* fall back to linear scan */ }

  // Linear scan fallback (contacts not yet cached into maps)
  if (state.contacts && state.contacts.length) {
    const c = state.contacts.find(c2 => {
      const cNorm = _normalizeJid(c2.jid || (typeof c2.id === 'string' ? c2.id : ''));
      if (cNorm === raw) return true;
      if (isLid && c2.lid && c2.lid === raw) return true;
      if (!isLid && !isGroup) {
        const cPhone = _extractIdentityPhone(c2.pn, c2.phone, cNorm);
        if (cPhone && cPhone === phone) return true;
      }
      return false;
    });
    if (c) return c;
  }

  // Fall back to chats list (may have name/subject for groups)
  if (state.chats && state.chats.length) {
    const chat = state.chats.find(c2 => {
      const cNorm = _normalizeJid(c2.id || '');
      if (cNorm === raw) return true;
      if (!isLid && !isGroup) {
        const cPhone = (c2.phone || '').replace(/^\+/, '').replace(/\D/g, '');
        return cPhone && cPhone === phone;
      }
      return false;
    });
    if (chat) {
      const chatName = (chat.name && !chat.name.includes('@') && !isPhoneLikeLabel(chat.name)) ? chat.name : null;
      return { name: chatName, phone: chat.phone || (!isLid ? phone : null), id: raw };
    }
  }

  return { name: null, phone: (!isLid && !isGroup && phone) ? phone : null, id: raw };
}

function resolveDirectContactIdentity(contactOrJid = {}) {
  const source = contactOrJid && typeof contactOrJid === 'object'
    ? contactOrJid
    : { jid: contactOrJid };
  const sourceJid = _normalizeJid(String(source.jid || source.id || source.pnJid || source.lid || '').trim());
  const sourcePhone = _extractIdentityPhone(source.pn, source.phone, source.phoneNumber, source.pnJid, sourceJid);
  const lookupTarget = sourceJid || (sourcePhone ? `${sourcePhone}@s.whatsapp.net` : '');
  const contact = lookupTarget ? resolveContact(lookupTarget) : null;
  const chat = findDirectChatByTargets(sourceJid, source.pnJid, sourcePhone);
  const merged = _mergeIdentityRecord(source, contact, chat) || { ...source };
  const phone = _extractIdentityPhone(
    merged.pn,
    merged.phone,
    merged.phoneNumber,
    merged.pnJid,
    merged.jid,
    merged.id,
    sourcePhone
  );
  const rawJid = _normalizeJid(String(merged.jid || merged.id || sourceJid || '').trim());
  const directJid = phone
    ? `${phone}@s.whatsapp.net`
    : (!isOpaqueIdentityJid(rawJid) ? rawJid : '');
  const name = _pickIdentityDisplayName([source, contact, chat, merged])
    || (phone ? `+${phone}` : identityDirectFallbackLabel(rawJid || directJid));
  const picture = [source, contact, chat, merged]
    .map((record) => record?.profilePicture || record?.profilePicUrl || record?.profile_picture || null)
    .find(Boolean) || null;
  return {
    ...merged,
    id: directJid || rawJid || merged.id || '',
    jid: directJid || rawJid || merged.jid || '',
    lid: _normalizeJid(String(merged.lid || (rawJid.endsWith('@lid') ? rawJid : '') || '').trim()),
    pn: phone || merged.pn || '',
    phone,
    phoneNumber: phone,
    name,
    displayName: name,
    display_name: name,
    profilePicture: picture,
    profilePicUrl: picture,
  };
}

function isDirectContactListMember(contactOrJid = {}, { requirePhone = true } = {}) {
  const identity = resolveDirectContactIdentity(contactOrJid);
  const jid = _normalizeJid(String(identity?.jid || identity?.id || '').trim());
  if (!jid || isOpaqueIdentityJid(jid)) return false;
  if (requirePhone && !identity?.phone) return false;
  return true;
}

const _displayNameCache = new Map();
function clearDisplayNameCache() { _displayNameCache.clear(); }
const _identityHydrationCache = new Map();
const _identityEvidencePersistQueue = new Map();
const _identityEvidencePersisted = new Map();
let _identityEvidencePersistTimer = null;

function _identityEvidenceName(record = {}) {
  return pickMeaningfulDisplayName(
    record?.display_name,
    record?.displayName,
    record?.verified_name,
    record?.verifiedName,
    record?.short_name,
    record?.shortName,
    record?.push_name,
    record?.pushName,
    record?.notify_name,
    record?.notify,
    record?.name
  );
}

const _businessCategoryIdentityLabels = new Set([
  'apparel & clothing',
  'arts & entertainment',
  'education',
  'shopping & retail',
]);

function _isBusinessCategoryIdentityLabel(value) {
  const text = String(value || '').trim().toLowerCase().replace(/\s+/g, ' ');
  return _businessCategoryIdentityLabels.has(text);
}

function _isProfileDescriptionIdentityLabel(value) {
  const text = String(value || '').trim();
  if (!text) return false;
  if (text.length > 80) return true;
  if (/[\r\n]/.test(text)) return true;
  if (/^https?:\/\//i.test(text)) return true;
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text)) return true;
  return false;
}

function _isBusinessOnlyIdentityEvidence(record = {}, source = '', name = '') {
  const normalizedSource = String(source || record?.source || '').trim().toLowerCase();
  if (normalizedSource !== 'browser-cache') return false;
  if (_identityDisplayNameRank(record) >= 100) return false;
  const isWeakOnlyName = isWeakIdentityLabel(name)
    || _isBusinessCategoryIdentityLabel(name)
    || _isProfileDescriptionIdentityLabel(name);
  if (!isWeakOnlyName) return false;
  return !pickMeaningfulDisplayName(
    record?.verified_name,
    record?.verifiedName,
    record?.short_name,
    record?.shortName,
    record?.push_name,
    record?.pushName,
    record?.notify_name,
    record?.notify
  );
}

function _identityEvidencePayload(record = {}, source = 'browser') {
  const aliases = _collectIdentityAliases(record);
  const rawName = _identityEvidenceName(record);
  const normalizedSource = String(source || record?.source || '').trim().toLowerCase();
  const secondaryName = normalizedSource === 'browser-cache' && String(rawName || '').trim().startsWith('~')
    ? stripSecondaryIdentityMarker(rawName)
    : '';
  const name = secondaryName ? '' : rawName;
  if (!state.activeSessionId || !aliases.length || (!name && !secondaryName)) return null;
  if (_isBusinessOnlyIdentityEvidence(record, source, rawName)) return null;
  const sessionId = state.activeSessionId;
  const lid = _normalizeJid(String(record.lid || aliases.find((alias) => alias.endsWith('@lid')) || '').trim());
  const lidUser = lid ? lid.replace(/@.*/, '') : '';
  const directJidFrom = (...values) => {
    for (const value of values) {
      const raw = String(value || '').trim();
      if (!raw) continue;
      const normalized = raw.includes('@') ? _normalizeJid(raw) : raw;
      if (
        normalized.endsWith('@lid')
        || normalized.endsWith('@g.us')
        || normalized.endsWith('@newsletter')
        || normalized.endsWith('@broadcast')
        || normalized === 'status@broadcast'
      ) {
        continue;
      }
      const digits = _extractIdentityPhone(normalized);
      if (!digits) continue;
      if (lidUser && digits === lidUser && (normalizedSource === 'browser-cache' || !/@s\.whatsapp\.net$/i.test(normalized))) continue;
      return normalized.includes('@') ? normalized : `${digits}@s.whatsapp.net`;
    }
    return '';
  };
  const pnJid = directJidFrom(record.pnJid, record.pn);
  const jid = directJidFrom(record.jid, record.id, pnJid, record.phoneNumber, record.phone, ...aliases);
  const phone = _extractIdentityPhone(pnJid || jid);
  return {
    sessionId,
    jid: jid || (phone ? `${phone}@s.whatsapp.net` : ''),
    id: jid || (phone ? `${phone}@s.whatsapp.net` : ''),
    lid,
    phone,
    phoneNumber: phone,
    pn: pnJid || (phone ? `${phone}@s.whatsapp.net` : ''),
    pnJid: pnJid || (phone ? `${phone}@s.whatsapp.net` : ''),
    name,
    displayName: name,
    shortName: _identityEvidenceName({ name: record.shortName || record.short_name }) || '',
    notify: _identityEvidenceName({ name: record.notify || record.notify_name }) || '',
    pushName: secondaryName || _identityEvidenceName({ name: record.pushName || record.push_name }) || '',
    verifiedName: _identityEvidenceName({ name: record.verifiedName || record.verified_name }) || '',
    profilePicture: record.profilePicture || record.profilePicUrl || record.profile_picture || '',
    groupJid: isGroupJid(state.activeChatId) ? state.activeChatId : '',
    source,
  };
}

function _identityEvidencePersistKey(payload) {
  const aliases = [
    payload?.jid,
    payload?.id,
    payload?.lid,
    payload?.pn,
    payload?.pnJid,
    payload?.phone,
  ].map((value) => String(value || '').trim()).filter(Boolean).sort();
  const names = [
    payload?.name,
    payload?.displayName,
    payload?.verifiedName,
    payload?.shortName,
    payload?.pushName,
    payload?.notify,
  ].map((value) => String(value || '').trim()).filter(Boolean).sort();
  return `${payload?.sessionId || state.activeSessionId}:${aliases.join('|')}:${names.join('|')}`;
}

function _trimIdentityEvidencePersisted(now = Date.now()) {
  for (const [key, expires] of _identityEvidencePersisted.entries()) {
    if (Number(expires || 0) <= now) _identityEvidencePersisted.delete(key);
  }
  while (_identityEvidencePersisted.size > 1000) {
    const firstKey = _identityEvidencePersisted.keys().next().value;
    if (!firstKey) break;
    _identityEvidencePersisted.delete(firstKey);
  }
}

function _queueIdentityEvidencePersistence(record = {}, source = 'browser') {
  const payload = _identityEvidencePayload(record, source);
  if (!payload) return;
  const key = _identityEvidencePersistKey(payload);
  if (!key) return;
  const now = Date.now();
  _trimIdentityEvidencePersisted(now);
  if (Number(_identityEvidencePersisted.get(key) || 0) > now) return;
  _identityEvidencePersistQueue.set(key, payload);
  if (_identityEvidencePersistTimer) return;
  _identityEvidencePersistTimer = setTimeout(() => {
    _identityEvidencePersistTimer = null;
    _flushIdentityEvidencePersistence().catch(() => {});
  }, 800);
}

async function _flushIdentityEvidencePersistence() {
  if (!_identityEvidencePersistQueue.size) return;
  const first = _identityEvidencePersistQueue.values().next().value;
  const sessionId = first?.sessionId || state.activeSessionId;
  if (!sessionId) return;
  const entries = [..._identityEvidencePersistQueue.entries()]
    .filter(([, payload]) => (payload?.sessionId || state.activeSessionId) === sessionId)
    .slice(0, 100);
  if (!entries.length) return;
  entries.forEach(([key]) => _identityEvidencePersistQueue.delete(key));
  const identities = entries.map(([, payload]) => {
    const { sessionId: _sessionId, ...identity } = payload;
    return identity;
  });
  try {
    const res = await apiFetch('/api/contacts/identity', {
      method: 'POST',
      body: JSON.stringify({ sessionId, identities }),
    });
    const data = await res.json().catch(() => null);
    if (data?.success) {
      const expires = Date.now() + 10 * 60 * 1000;
      entries.forEach(([key]) => _identityEvidencePersisted.set(key, expires));
    }
  } catch {
    entries.forEach(([key, payload]) => _identityEvidencePersistQueue.set(key, payload));
    if (!_identityEvidencePersistTimer) {
      _identityEvidencePersistTimer = setTimeout(() => {
        _identityEvidencePersistTimer = null;
        _flushIdentityEvidencePersistence().catch(() => {});
      }, 5000);
    }
    return;
  }
  if (_identityEvidencePersistQueue.size && !_identityEvidencePersistTimer) {
    _identityEvidencePersistTimer = setTimeout(() => {
      _identityEvidencePersistTimer = null;
      _flushIdentityEvidencePersistence().catch(() => {});
    }, 800);
  }
}

function _isDirectIdentityTarget(target) {
  const normalized = _normalizeJid(String(target || '').trim());
  return !!(
    normalized
    && !normalized.endsWith('@g.us')
    && !normalized.endsWith('@newsletter')
    && !normalized.endsWith('@broadcast')
    && normalized !== 'status@broadcast'
  );
}

function _scheduleIdentityRefresh(chatId = '') {
  const normalized = _normalizeJid(String(chatId || '').trim());
  if (typeof renderChats === 'function') renderChats();
  if (normalized && normalized === _normalizeJid(String(state.activeChatId || ''))) {
    const activeChat = typeof findDirectChatByTarget === 'function'
      ? findDirectChatByTarget(normalized)
      : null;
    if (activeChat && typeof updateChatHeader === 'function') updateChatHeader(activeChat);
    if (typeof loadChatInfo === 'function') Promise.resolve().then(() => loadChatInfo()).catch(() => {});
  }
}

function _upsertResolvedContact(contact = {}) {
  const aliases = _collectIdentityAliases(contact);
  if (!aliases.length) return null;
  const existing = _lookupIdentityContacts(contact)[0] || null;
  const merged = _mergeIdentityRecord(existing || {}, contact) || null;
  if (!merged) return null;

  if (!Array.isArray(state.contacts)) state.contacts = [];
  const existingIndex = existing
    ? state.contacts.findIndex((item) => item === existing)
    : state.contacts.findIndex((item) => {
        const known = new Set(_collectIdentityAliases(item));
        return aliases.some((alias) => known.has(alias));
      });
  if (existingIndex >= 0) state.contacts[existingIndex] = { ...state.contacts[existingIndex], ...merged };
  else state.contacts.push(merged);

  if (!(state.contactsByJid instanceof Map)) state.contactsByJid = new Map();
  if (!(state.contactsByLid instanceof Map)) state.contactsByLid = new Map();
  if (!(state.contactsByPhone instanceof Map)) state.contactsByPhone = new Map();
  _collectIdentityAliases(merged).forEach((alias) => {
    if (!alias) return;
    if (alias.includes('@')) state.contactsByJid.set(alias, merged);
    if (alias.endsWith('@lid')) state.contactsByLid.set(alias, merged);
    const digits = _extractIdentityPhone(alias);
    if (digits) state.contactsByPhone.set(digits, merged);
  });
  _queueIdentityEvidencePersistence(merged, 'browser-cache');
  return merged;
}

function ingestLiveIdentityRecords(records = []) {
  const items = Array.isArray(records) ? records : [records];
  let changed = false;
  items.forEach((record) => {
    if (!record || typeof record !== 'object') return;
    const merged = _upsertResolvedContact(record);
    if (merged) changed = true;
  });
  if (changed) clearDisplayNameCache();
  return changed;
}

function _mergeResolvedDirectChat(target, patch = {}) {
  const match = _findIdentityChatMatch(target);
  if (!match) return null;
  const normalizedTarget = _normalizeJid(String(target || '').trim());
  const resolvedName = pickMeaningfulDisplayName(
    patch?.display_name,
    patch?.displayName,
    patch?.name,
    patch?.verified_name,
    patch?.verifiedName,
    patch?.short_name,
    patch?.shortName,
    patch?.push_name,
    patch?.pushName,
    patch?.notify_name,
    patch?.notify
  );
  const profilePicture = patch?.profilePicture || patch?.profilePicUrl || match.profilePicture || match.profilePicUrl || null;
  const resolvedPhone = _extractIdentityPhone(patch?.pn, patch?.phone, patch?.phoneNumber, match.phone, normalizedTarget);
  if (resolvedName && !isPhoneLikeLabel(resolvedName) && !String(resolvedName).includes('@')) match.name = resolvedName;
  if (resolvedPhone) match.phone = resolvedPhone;
  if (profilePicture) {
    match.profilePicture = profilePicture;
    match.profilePicUrl = profilePicture;
  }
  return match;
}

async function ensureDirectIdentityHydrated(target, { sessionId = state.activeSessionId, force = false } = {}) {
  const normalizedTarget = _normalizeAvatarTarget(target);
  if (!sessionId || !_isDirectIdentityTarget(normalizedTarget)) return null;
  const matchedDirectChat = _findIdentityChatMatch(normalizedTarget);
  const directChatId = _normalizeAvatarTarget(matchedDirectChat?.id || '');
  const cacheKey = `${sessionId}:${normalizedTarget}`;
  const cached = _identityHydrationCache.get(cacheKey);
  if (!force && cached?.promise) return cached.promise;
  if (!force && cached?.value && cached.expires > Date.now()) return cached.value;

  const request = (async () => {
    try {
      const [profileRes, chatInfoRes] = await Promise.all([
        apiFetch('/api/contacts/profile', {
          method: 'POST',
          body: JSON.stringify({ sessionId, jid: normalizedTarget }),
        }).catch(() => null),
        directChatId ? apiFetch('/api/chats/info', {
          method: 'POST',
          body: JSON.stringify({ sessionId, chatId: directChatId }),
        }).catch(() => null) : Promise.resolve(null),
      ]);
      const profileData = profileRes ? await profileRes.json().catch(() => null) : null;
      const chatData = chatInfoRes ? await chatInfoRes.json().catch(() => null) : null;
      const profile = profileData?.success ? (profileData.data || {}) : {};
      const info = chatData?.success ? (chatData.data || {}) : {};
      const merged = _mergeIdentityRecord(
        { jid: normalizedTarget, id: normalizedTarget },
        profile,
        info,
        {
          jid: info?.id || profile?.jid || normalizedTarget,
          id: info?.id || profile?.jid || normalizedTarget,
          lid: profile?.lid || info?.lid || '',
          pn: profile?.phone || info?.phone || profile?.phoneNumber || info?.phoneNumber || '',
          phone: profile?.phone || info?.phone || profile?.phoneNumber || info?.phoneNumber || '',
          phoneNumber: profile?.phone || info?.phone || profile?.phoneNumber || info?.phoneNumber || '',
          name: pickMeaningfulDisplayName(
            profile?.display_name,
            profile?.displayName,
            info?.display_name,
            info?.displayName,
            profile?.name,
            info?.name,
            info?.subject,
            profile?.verified_name,
            profile?.verifiedName,
            info?.verified_name,
            info?.verifiedName,
            profile?.short_name,
            profile?.shortName,
            info?.short_name,
            info?.shortName,
            profile?.push_name,
            profile?.pushName,
            info?.push_name,
            info?.pushName,
            profile?.businessProfile?.name
          ),
          verifiedName: profile?.verifiedName || info?.verifiedName || null,
          profilePicture: profile?.profilePicture || profile?.profilePicUrl || info?.profilePicture || info?.profilePicUrl || null,
        }
      );
      if (!merged) return null;
      const contact = _upsertResolvedContact(merged);
      const chat = _mergeResolvedDirectChat(normalizedTarget, contact || merged);
      clearDisplayNameCache();
      _scheduleIdentityRefresh(chat?.id || normalizedTarget);
      return contact || merged;
    } catch {
      return null;
    }
  })();

  _identityHydrationCache.set(cacheKey, { promise: request, expires: 0, value: cached?.value || null });
  const value = await request;
  _identityHydrationCache.set(cacheKey, { promise: null, expires: Date.now() + 300000, value });
  return value;
}

function queueDirectIdentityHydration(target, options = {}) {
  const normalizedTarget = _normalizeAvatarTarget(target);
  if (!normalizedTarget || !_isDirectIdentityTarget(normalizedTarget)) return;
  Promise.resolve().then(() => ensureDirectIdentityHydrated(normalizedTarget, options)).catch(() => {});
}

function pickMeaningfulDisplayName(...values) {
  for (const value of values) {
    const clean = String(value || '').trim();
    if (!clean) continue;
    if (isWeakIdentityLabel(clean)) continue;
    if (!clean.includes('@') && !isPhoneLikeLabel(clean)) return clean;
  }
  return null;
}

function shouldHydrateIdentityLabel(value) {
  const text = String(value || '').trim();
  if (!text) return true;
  if (isWeakIdentityLabel(text)) return true;
  return typeof isPhoneLikeLabel === 'function' ? isPhoneLikeLabel(text) : /^\+?\d{7,}$/.test(text);
}

function getParticipantDisplayIdentity(participant = {}) {
  const matchedChat = _findIdentityChatMatch(participant);
  const contact = resolveContact(participant?.jid || participant?.id || participant?.lid || participant?.phone || '');
  const matchedChatRecord = matchedChat ? { name: matchedChat.name, phone: matchedChat.phone, jid: matchedChat.id, id: matchedChat.id, profilePicture: matchedChat.profilePicture || matchedChat.profilePicUrl || null } : null;
  const resolved = _mergeIdentityRecord(
    participant,
    contact,
    matchedChatRecord
  ) || {};
  const jid = _normalizeJid(String(resolved.jid || resolved.id || resolved.lid || ''));
  const isLid = jid.endsWith('@lid');
  const rawPhone = _extractIdentityPhone(resolved.pn, resolved.phone, resolved.phoneNumber, jid);
  const name = _pickIdentityDisplayName([contact, matchedChatRecord, participant, resolved].filter(Boolean))
    || (rawPhone ? `+${rawPhone}` : (isLid ? jid.replace(/@.*/, '') : 'Unknown'));
  const phone = _extractIdentityPhone(resolved.pn, resolved.phone, resolved.phoneNumber, rawPhone);
  if (shouldHydrateIdentityLabel(name)) {
    const hydrationTarget = jid || (phone ? `${phone}@s.whatsapp.net` : '');
    if (hydrationTarget) queueDirectIdentityHydration(hydrationTarget, { sessionId: state.activeSessionId });
  }
  return {
    jid: jid || (phone ? `${phone}@s.whatsapp.net` : ''),
    lid: resolved.lid || (jid.endsWith('@lid') ? jid : ''),
    phone,
    name,
    label: phone && name !== `+${phone}` ? `${name} (+${phone})` : name,
    profilePicture: resolved.profilePicture || resolved.profilePicUrl || null,
    isAdmin: !!resolved.isAdmin,
    isSuperAdmin: !!resolved.isSuperAdmin,
  };
}

function resolveMentionIdentity(value) {
  const raw = _normalizeJid(String(value || '').trim());
  const digits = _extractIdentityPhone(raw);
  const participant = resolveActiveParticipant(raw || digits);
  if (participant) {
    const identity = getParticipantDisplayIdentity(participant);
    return {
      ...identity,
      jid: identity.jid || (identity.phone ? `${identity.phone}@s.whatsapp.net` : ''),
    };
  }
  const matchedChat = _findIdentityChatMatch(raw || digits);
  const contactRecord = resolveContact(raw || (digits ? `${digits}@s.whatsapp.net` : '')) || {};
  const matchedChatRecord = matchedChat ? { name: matchedChat.name, phone: matchedChat.phone, jid: matchedChat.id, id: matchedChat.id, profilePicture: matchedChat.profilePicture || matchedChat.profilePicUrl || null } : null;
  const contact = _mergeIdentityRecord(
    contactRecord,
    matchedChatRecord
  ) || {};
  const fallbackPhone = _extractIdentityPhone(contact.pn, contact.phone, contact.phoneNumber, digits, contact.jid, contact.id, raw);
  const fallbackJid = _normalizeJid(String(contact.jid || contact.id || (fallbackPhone ? `${fallbackPhone}@s.whatsapp.net` : raw) || ''));
  const name = _pickIdentityDisplayName([contactRecord, matchedChatRecord, contact].filter(Boolean))
    || (fallbackPhone ? `+${fallbackPhone}` : 'Unknown');
  if (shouldHydrateIdentityLabel(name)) {
    const hydrationTarget = fallbackJid || (fallbackPhone ? `${fallbackPhone}@s.whatsapp.net` : '');
    if (hydrationTarget) queueDirectIdentityHydration(hydrationTarget, { sessionId: state.activeSessionId });
  }
  return {
    jid: fallbackJid,
    phone: fallbackPhone,
    name,
    label: fallbackPhone && name !== `+${fallbackPhone}` ? `${name} (+${fallbackPhone})` : name,
    profilePicture: contact.profilePicture || contact.profilePicUrl || null,
  };
}

function _legacyResolveContactDisplayName(jidOrPhone) {
  return resolveContactDisplayName(jidOrPhone);
  if (!jidOrPhone) return 'Unknown';
  const key = String(jidOrPhone);
  const cached = _displayNameCache.get(key);
  if (cached !== undefined) return cached;

  const raw = _normalizeJid(key);
  const isLid = raw.endsWith('@lid');
  const isGroup = raw.endsWith('@g.us');
  const isBroadcast = raw.endsWith('@broadcast') || raw === 'status@broadcast';
  const isNewsletter = raw.endsWith('@newsletter');

  let result;

  if (isBroadcast) {
    result = raw === 'status@broadcast' ? 'WhatsApp Status' : 'Broadcast';
  } else if (isNewsletter) {
    result = raw.replace(/@.*/, '');
  } else {
    const c = resolveContact(raw);
    const bestName = pickMeaningfulDisplayName(c?.display_name, c?.name, c?.verifiedName, c?.verified_name, c?.pushName, c?.push_name, c?.shortName, c?.short_name, c?.notify_name, c?.notify);
    const verifiedName = c?.verifiedName || c?.verified_name || null;
    const mappedPhone = c?.pn || c?.phone || null;
    const phone = mappedPhone || (!isLid && !isGroup ? raw.replace(/@.*/, '') : null);

    if (bestName) {
      result = bestName;
    } else if (verifiedName) {
      result = verifiedName;
    } else if (phone && /^\d+$/.test(phone)) {
      result = (mappedPhone || !isLid) ? '+' + phone : phone;
    } else if (!isLid && !isGroup) {
      result = phone || raw.replace(/@.*/, '');
    } else {
      result = isLid ? identityDirectFallbackLabel(raw) : raw.replace(/@.*/, '');
    }
  }

  if (_displayNameCache.size > 3000) _displayNameCache.clear();
  _displayNameCache.set(key, result);
  return result;
}

function getChatIdentity(chatOrJid) {
  const rawInput = typeof chatOrJid === 'string'
    ? chatOrJid
    : (chatOrJid?.id || chatOrJid?.phone || '');
  const raw = _normalizeJid(String(rawInput || ''));
  const chat = typeof chatOrJid === 'object' && chatOrJid
    ? chatOrJid
    : (state.chats || []).find(c => _normalizeJid(c.id || '') === raw);
  const contact = raw ? (resolveContact(raw) || {}) : {};
  const isGroup = raw.endsWith('@g.us');
  const isLid = raw.endsWith('@lid');
  const isNewsletter = raw.endsWith('@newsletter');
  const jidPhone = (!isGroup && !isLid && raw) ? _extractIdentityPhone(raw) : null;
  const phone = jidPhone || contact?.phone || chat?.phone || null;
  const publicDirectIdentity = typeof isPublicMagicLink === 'function'
    && isPublicMagicLink()
    && !isGroup
    && !isNewsletter;
  const displayName = chat ? resolveChatDisplayName(chat) : resolveContactDisplayName(raw);
  const phoneDisplay = phone ? (String(phone).startsWith('+') ? String(phone) : '+' + String(phone)) : '';

  return {
    displayName: publicDirectIdentity ? obfuscatePublicIdentityText(displayName) : displayName,
    phone: publicDirectIdentity ? obfuscatePublicIdentityText(phoneDisplay) : phoneDisplay,
    profilePicture: publicDirectIdentity ? null : (contact?.profilePicture || contact?.profile_picture || contact?.profilePicUrl || chat?.profilePicture || chat?.profilePicUrl || null)
  };
}

function findChatByTarget(target, { directOnly = false } = {}) {
  const raw = _normalizeJid(String(target || '').trim());
  if (!raw || !Array.isArray(state.chats)) return null;
  const digits = _extractIdentityPhone(raw);
  return state.chats.find((chat) => {
    if (!chat?.id) return false;
    if (directOnly && (chat.isGroup || chat.isNewsletter || String(chat.id).endsWith('@g.us') || String(chat.id).endsWith('@newsletter'))) {
      return false;
    }
    const chatId = _normalizeJid(String(chat.id || ''));
    if (chatId === raw) return true;
    const chatPhone = _extractIdentityPhone(chat.phone, chat.pn, chatId);
    return !!digits && chatPhone === digits;
  }) || null;
}

function findDirectChatByTarget(target) {
  return findChatByTarget(target, { directOnly: true });
}

function findDirectChatByTargets(...targets) {
  for (const target of targets) {
    const match = findDirectChatByTarget(target);
    if (match?.id) return match;
  }
  return null;
}

function _normalizeAvatarTarget(target) {
  const value = String(target || '').trim();
  if (!value) return '';
  if (value.includes('@')) return _normalizeJid(value);
  const digits = value.replace(/^\+/, '').replace(/\D/g, '');
  return digits ? `${digits}@s.whatsapp.net` : value;
}

function sanitizeAvatarUrl(value) {
  const text = String(value || '').trim();
  if (!text) return '';
  const normalized = text.toLowerCase();
  if (normalized === 'changed' || normalized === 'removed' || normalized === 'null' || normalized === 'undefined') {
    return '';
  }
  if (/^(https?:|data:image\/|blob:|\/)/i.test(text)) return text;
  return '';
}

function _renderAvatarImage(el, pictureUrl, displayName) {
  if (!el) return false;
  const initials = getInitial(displayName || el.dataset.initials || '?');
  el.dataset.initials = initials;
  el.innerHTML = '';
  el.textContent = initials;
  const safeUrl = sanitizeAvatarUrl(pictureUrl);
  if (!safeUrl) return false;
  const img = document.createElement('img');
  img.src = safeUrl;
  img.style.cssText = 'width:100%;height:100%;object-fit:cover;border-radius:50%;';
  img.onerror = () => {
    if (img.parentNode === el) {
      el.innerHTML = '';
      el.textContent = initials;
    }
  };
  el.textContent = '';
  el.appendChild(img);
  return true;
}

async function fetchProfilePictureUrl(target, { type = 'preview', sessionId = state.activeSessionId, force = false } = {}) {
  const normalizedTarget = _normalizeAvatarTarget(target);
  if (!sessionId || !normalizedTarget) return null;
  const cacheKey = `${sessionId}:${type}:${normalizedTarget}`;
  const cached = _profilePictureCache[cacheKey];
  const now = Date.now();
  const sessionInfo = Array.isArray(state?.sessions)
    ? (state.sessions.find((session) => session?.sessionId === sessionId) || null)
    : null;
  const sessionConnected = sessionInfo
    ? (typeof isSessionConnectedState === 'function' ? isSessionConnectedState(sessionInfo) : !!sessionInfo.isConnected)
    : false;
  if (!force && cached?.url && cached.expires > now) return cached.url;
  if (!force && cached?.promise) return cached.promise;
  if (!force && !sessionConnected) {
    _profilePictureCache[cacheKey] = { url: cached?.url || null, expires: now + 60000, promise: null };
    return cached?.url || null;
  }
  if (!force && now < _profilePictureFetchCooldownUntil) return cached?.url || null;

  const request = _enqueueProfilePictureFetch(async () => {
    if (Date.now() < _profilePictureFetchCooldownUntil) {
      _profilePictureCache[cacheKey] = { url: null, expires: _profilePictureFetchCooldownUntil, promise: null };
      return null;
    }
    try {
      const res = await apiFetch('/api/chats/profile-picture', {
        method: 'POST',
        body: JSON.stringify({ sessionId, jid: normalizedTarget, type }),
      });
      if (res.status === 429) {
        _profilePictureFetchCooldownUntil = Date.now() + PROFILE_PICTURE_FETCH_COOLDOWN_MS;
        _profilePictureCache[cacheKey] = { url: null, expires: _profilePictureFetchCooldownUntil, promise: null };
        _flushProfilePictureFetchQueue();
        return null;
      }
      const data = await res.json().catch(() => null);
      const url = data?.success ? (sanitizeAvatarUrl(data.data?.url) || null) : null;
      _profilePictureCache[cacheKey] = { url, expires: Date.now() + (url ? 300000 : 120000), promise: null };
      return url;
    } catch {
      _profilePictureCache[cacheKey] = { url: null, expires: Date.now() + 60000, promise: null };
      return null;
    }
  });

  _profilePictureCache[cacheKey] = { url: cached?.url || null, expires: cached?.expires || 0, promise: request };
  return request;
}

function populateAvatarElement(el, { displayName = '', pictureUrl = null, target = null, type = 'preview' } = {}) {
  if (!el) return;
  let normalizedTarget = _normalizeAvatarTarget(target);
  let safeDisplayName = displayName;
  let safePictureUrl = pictureUrl;
  const publicDirectIdentity = typeof isPublicMagicLink === 'function'
    && isPublicMagicLink()
    && normalizedTarget
    && !isGroupJid(normalizedTarget)
    && !isNewsletterJid(normalizedTarget)
    && !isBroadcastJid(normalizedTarget);
  if (publicDirectIdentity) {
    normalizedTarget = '';
    safeDisplayName = typeof obfuscatePublicIdentityText === 'function' ? obfuscatePublicIdentityText(displayName) : '***';
    safePictureUrl = null;
  }
  el.dataset.avatarTarget = normalizedTarget;
  _renderAvatarImage(el, safePictureUrl, safeDisplayName);
  if (safePictureUrl || !normalizedTarget || !state.activeSessionId) return;
  fetchProfilePictureUrl(normalizedTarget, { type }).then((url) => {
    if (!url) return;
    if (el.dataset.avatarTarget !== normalizedTarget) return;
    _renderAvatarImage(el, url, safeDisplayName);
  }).catch(() => {});
}

// Resolve chat/contact display name: prefers stored name/subject, falls back to resolveContactDisplayName
function resolveChatDisplayName(c) {
  if (c && !c.isGroup && !c.isNewsletter) {
    if (typeof isPublicMagicLink === 'function' && isPublicMagicLink()) return obfuscatePublicIdentityText(c?.name || c?.displayName || c?.phone || c?.id);
    const contact = resolveContact(c.id || c.jid || c.phone || c.pn || '');
    const contactName = _pickIdentityDisplayName(contact);
    if (contactName) return contactName;
    const chatIdentityName = _pickIdentityDisplayName(c);
    if (chatIdentityName) return chatIdentityName;
    queueDirectIdentityHydration(c.id || c.phone || '', { sessionId: state.activeSessionId });
    return resolveContactDisplayName(c?.id || c?.phone);
  }
  const candidates = [c?.display_name, c?.displayName, c?.verified_name, c?.verifiedName, c?.push_name, c?.pushName, c?.short_name, c?.shortName, c?.notify_name, c?.notify, c?.name, c?.subject];
  for (const raw of candidates) {
    const clean = String(raw || '').trim();
    if (clean && !isWeakIdentityLabel(clean) && !clean.includes('@') && !isPhoneLikeLabel(clean)) return clean;
  }
  return resolveContactDisplayName(c?.id || c?.phone);
}

// Override preview/name helpers to better match WhatsApp behavior for channels and event/reaction previews.
function _plainTextFromHtml(html) {
  const span = document.createElement('span');
  span.innerHTML = String(html || '');
  return span.textContent || span.innerText || '';
}

function _systemPreviewText(message) {
  if (typeof _renderSystemMessageHtml === 'function') {
    const rendered = _plainTextFromHtml(_renderSystemMessageHtml(message)).trim();
    if (rendered) return rendered;
  }
  const text = String(message?.text || '').trim();
  if (!text || /^\d+$/.test(text)) return 'Group update';
  return text.replace(/_/g, ' ').toLowerCase().replace(/\b\w/g, (char) => char.toUpperCase());
}

function getLastMessagePreview(chat) {
  const msg = chat?.lastMessage;
  if (!msg) return '';
  // Silent types — never show in preview
  if (msg.type === 'reaction' || msg.type === 'protocol' || msg.subtype || msg.eventSubtype) return '';
  const prefix = msg.fromMe ? 'You: ' : '';
  // System/notification messages: show their text if any
  if (msg.type === 'notification' || msg.type === 'system') return _systemPreviewText(msg);
  // Poll vote: ignore (doesn't add useful preview)
  if (msg.type === 'poll_vote') return '';
  if (msg.text && typeof msg.text === 'string') return prefix + msg.text;
  if (msg.type === 'revoked') return prefix + 'This message was deleted';
  if (msg.type === 'image') return prefix + (typeof msg.caption === 'string' && msg.caption ? '📷 ' + msg.caption : '📷 Photo');
  if (msg.type === 'video') return prefix + (typeof msg.caption === 'string' && msg.caption ? '🎥 ' + msg.caption : '🎥 Video');
  if (msg.type === 'video_note') return prefix + '📹 Video note';
  if (msg.type === 'audio') return prefix + '🎵 Audio';
  if (msg.type === 'ptt') return prefix + '🎤 Voice message';
  if (msg.type === 'document') return prefix + (typeof msg.filename === 'string' && msg.filename ? '📄 ' + msg.filename : '📄 Document');
  if (msg.type === 'sticker') return prefix + '🏷️ Sticker';
  if (msg.type === 'location') return prefix + '📍 Location';
  if (msg.type === 'live_location') return prefix + '📍 Live location';
  if (msg.type === 'poll') return prefix + (msg.content?.question ? '📊 ' + msg.content.question : '📊 Poll');
  if (msg.type === 'contact') return prefix + '👤 ' + (msg.content?.displayName || 'Contact');
  if (msg.type === 'contacts') return prefix + '👤 Contacts';
  if (msg.type === 'call') return (msg.isVideo ? '📹' : '📞') + ' ' + (msg.isVideo ? 'Video call' : 'Voice call');
  if (msg.type === 'event') return prefix + '📅 ' + (msg.content?.name || msg.text || 'Event');
  if (msg.type === 'group_invite') return prefix + '👥 Group invite';
  return prefix + (typeof msg.caption === 'string' ? msg.caption : '');
}

function resolveContactDisplayName(jidOrPhone) {
  if (!jidOrPhone) return 'Unknown';
  const key = String(jidOrPhone);
  const cached = _displayNameCache.get(key);
  if (cached !== undefined) return cached;

  const raw = _normalizeJid(key);
  const isLid = raw.endsWith('@lid');
  const isGroup = raw.endsWith('@g.us');
  const isBroadcast = raw.endsWith('@broadcast') || raw === 'status@broadcast';
  const isNewsletter = raw.endsWith('@newsletter');

  let result;

  if (isBroadcast) {
    result = raw === 'status@broadcast' ? 'WhatsApp Status' : 'Broadcast';
  } else if (isNewsletter) {
    const activeInfoName = state.activeChatInfo?.id === raw ? state.activeChatInfo?.name : null;
    const chat = (state.chats || []).find((c) => _normalizeJid(c.id || '') === raw);
    const newsletterName = activeInfoName || chat?.name || chat?.subject || null;
    result = newsletterName && !String(newsletterName).includes('@')
      ? String(newsletterName).trim()
      : 'Channel';
  } else if (isGroup) {
    const activeInfoName = state.activeChatInfo?.id === raw ? state.activeChatInfo?.name || state.activeChatInfo?.subject : null;
    const chat = (state.chats || []).find((c) => _normalizeJid(c.id || '') === raw);
    const knownGroup = resolveKnownGroupChat(raw);
    const groupName = pickMeaningfulDisplayName(
      activeInfoName,
      knownGroup?.displayName,
      knownGroup?.name,
      knownGroup?.subject,
      chat?.name,
      chat?.subject
    );
    result = groupName || 'Group';
  } else {
    const c = resolveContact(raw);
    const matchedChat = _findIdentityChatMatch(raw);
    const bestName = _pickIdentityDisplayName(c);
    const matchedChatName = _pickIdentityDisplayName(matchedChat);
    const mappedPhone = c?.pn || c?.phone || null;
    const phone = mappedPhone || (!isLid && !isGroup ? raw.replace(/@.*/, '') : null);

    if (bestName) {
      result = bestName;
    } else if (matchedChatName) {
      result = matchedChatName;
    } else if (phone && /^\d+$/.test(phone)) {
      result = (mappedPhone || !isLid) ? '+' + phone : phone;
    } else if (!isLid && !isGroup) {
      result = phone || raw.replace(/@.*/, '');
    } else {
      result = isLid ? identityDirectFallbackLabel(raw) : raw.replace(/@.*/, '');
    }

    if (!bestName || shouldHydrateIdentityLabel(result)) {
      queueDirectIdentityHydration(raw || key, { sessionId: state.activeSessionId });
    }

    if (typeof isPublicMagicLink === 'function' && isPublicMagicLink()) {
      result = obfuscatePublicIdentityText(result);
    }
  }

  if (_displayNameCache.size > 3000) _displayNameCache.clear();
  _displayNameCache.set(key, result);
  return result;
}

window.WhatsApiIdentity = {
  normalizeJid: _normalizeJid,
  extractPhone: _extractIdentityPhone,
  collectAliases: _collectIdentityAliases,
  lookupContacts: _lookupIdentityContacts,
  mergeRecord: _mergeIdentityRecord,
  pickName: pickMeaningfulDisplayName,
  pickDisplayName: _pickIdentityDisplayName,
  formatSecondaryIdentityDisplayName,
  formatBusinessDisplayName,
  isWeakLabel: isWeakIdentityLabel,
  fallbackLabel: identityFallbackLabel,
  isLidJid,
  isGroupJid,
  isNewsletterJid,
  isBroadcastJid,
  isOpaqueIdentityJid,
  resolveContact,
  resolveDirectContactIdentity,
  isDirectContactListMember,
  resolveContactDisplayName,
  resolveChatDisplayName,
  resolveKnownGroupChat,
  resolveMentionIdentity,
  getParticipantDisplayIdentity,
  getChatIdentity,
  findChatByTarget,
  findDirectChatByTarget,
  findDirectChatByTargets,
};

window.isPublicMagicLink = isPublicMagicLink;
window.isViewOnlyMagicLink = isViewOnlyMagicLink;
window.obfuscatePublicIdentityText = obfuscatePublicIdentityText;
