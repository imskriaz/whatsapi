function isActiveSessionConnected() {
  if (!state.activeSessionId) return false;
  const s = state.sessions.find((s) => s.sessionId === state.activeSessionId);
  return !!(s && (typeof isSessionConnectedState === 'function' ? isSessionConnectedState(s) : s.isConnected));
}

function hasActiveSessionData() {
  if (!state.activeSessionId) return false;
  return state.sessions.some((session) => session.sessionId === state.activeSessionId) || !!window.MAGIC_MODE;
}

function getScopedSessionPlaceholder() {
  const scopedSessionId = state.user?.scopedSessionId || window.MAGIC_SESSION_ID || '';
  if (!scopedSessionId) return null;
  const existing = (state.sessions || []).find((session) => session?.sessionId === scopedSessionId) || null;
  const label = String(
    existing?.metadata?.label ||
    existing?.metadata?.name ||
    existing?.name ||
    window.MAGIC_LABEL ||
    scopedSessionId
  ).trim();
  return {
    sessionId: scopedSessionId,
    status: existing?.status || 'scoped',
    connectionStatus: existing?.connectionStatus || existing?.status || 'scoped',
    isConnected: !!(existing && (typeof isSessionConnectedState === 'function' ? isSessionConnectedState(existing) : existing.isConnected)),
    phoneNumber: existing?.phoneNumber || '',
    name: existing?.name || label,
    metadata: {
      ...(existing?.metadata || {}),
      label,
      name: existing?.metadata?.name || existing?.name || label,
    },
    user: existing?.user || null,
    userId: existing?.userId || null,
    apiKey: existing?.apiKey || null,
    webhooks: Array.isArray(existing?.webhooks) ? existing.webhooks : [],
    qrCode: null,
    qrSequence: existing?.qrSequence || 0,
    qrUpdatedAt: existing?.qrUpdatedAt || null,
    _scopedOnly: true,
  };
}

let _loadChatListsPromise = null;
let _loadChatListsKey = '';
let _loadChatListsCooldownUntil = 0;
let _loadChatsPromise = null;
let _loadChatsKey = '';
let _loadChatsCooldownUntil = 0;
let _emptyChatRetryTimer = null;
let _loadSessionsPromise = null;
let _loadSessionsForceBootstrapPending = false;
let _lastSessionsRenderSignature = '';
let _lastSessionsBootstrapSignature = '';

function _buildChatLoadKey({ sessionId = state.activeSessionId, chatFilter = state.chatFilter, search = '' } = {}) {
  return [
    String(sessionId || '').trim(),
    String(chatFilter || 'all').trim(),
    String(search || '').trim().toLowerCase(),
  ].join('|');
}

function _isRateLimitedResponse(response) {
  return Number(response?.status || 0) === 429;
}

function _buildSessionsRenderSignature(sessions = []) {
  return JSON.stringify((Array.isArray(sessions) ? sessions : []).map((session) => ({
    id: session?.sessionId || '',
    status: session?.status || session?.connectionStatus || '',
    connected: !!session?.isConnected,
    phone: session?.phoneNumber || '',
    name: session?.name || '',
    label: session?.metadata?.label || '',
    showOnlineStatus: session?.metadata?.showOnlineStatus === true,
    qrSequence: Number(session?.qrSequence || 0) || 0,
    userId: session?.userId ?? session?.user?.id ?? null,
  })));
}

function _buildSessionsBootstrapSignature({ deferChatBootstrap = false } = {}) {
  const activeSessionId = String(state.activeSessionId || '').trim();
  const active = activeSessionId
    ? (state.sessions || []).find((session) => session?.sessionId === activeSessionId) || null
    : null;
  const status = String(active?.status || active?.connectionStatus || '').trim().toLowerCase();
  const connected = !!(active && (typeof isSessionConnectedState === 'function' ? isSessionConnectedState(active) : active.isConnected));
  return JSON.stringify({
    activeSessionId,
    status,
    connected,
    hasData: hasActiveSessionData(),
    deferChatBootstrap: !!deferChatBootstrap,
    groupScoped: !!(typeof isGroupScopedMagicLink === 'function' && isGroupScopedMagicLink()),
  });
}

function resetSessionsBootstrapSignature() {
  _lastSessionsBootstrapSignature = '';
}

window.resetSessionsBootstrapSignature = resetSessionsBootstrapSignature;

// Browser online/offline events â€” show a toast banner; retry loadSessions when back online
window.addEventListener('offline', () => {
  if (typeof showToast === 'function') showToast('You are offline - messages will not load');
});
window.addEventListener('online', () => {
  if (typeof showToast === 'function') showToast('Back online');
  loadSessions({ forceBootstrap: true });
});


// â”€â”€ Log rail badges (T4) â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
async function updateLogBadges() {
  try {
    const res = await apiFetch('/api/logs/counts');
    const d = await res.json();
    if (!d.success) return;
    const uid = state.user?.id || 'u';
    const seenApi = parseInt(localStorage.getItem('whatsapi_log_seen_api_' + uid) || '0', 10);
    const seenWh = parseInt(localStorage.getItem('whatsapi_log_seen_wh_' + uid) || '0', 10);
    const apiDiff = Math.max(0, (d.data.apiMaxId || 0) - seenApi);
    const whDiff = Math.max(0, (d.data.webhookMaxId || 0) - seenWh);
    const total = apiDiff + whDiff;
    // Update the combined Logs badge
    const badgeGroup = document.getElementById('badgeLogsGroup');
    if (badgeGroup) { badgeGroup.textContent = total > 99 ? '99+' : String(total); badgeGroup.style.display = total ? '' : 'none'; }
  } catch {}
}
function clearLogBadge(type) {
  const uid = state.user?.id || 'u';
  apiFetch('/api/logs/counts').then(r => r.json()).then(d => {
    if (!d.success) return;
    if (type === 'api') {
      localStorage.setItem('whatsapi_log_seen_api_' + uid, d.data.apiMaxId || 0);
    } else if (type === 'webhook') {
      localStorage.setItem('whatsapi_log_seen_wh_' + uid, d.data.webhookMaxId || 0);
    }
    updateLogBadges();
  }).catch(() => {});
}


// â”€â”€ Active chat/session persistence â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
function saveActiveChatState() {
  if (!state.user?.id) return;
  try {
    localStorage.setItem('whatsapi_active_' + state.user.id, JSON.stringify({
      sessionId: state.activeSessionId || null,
      chatId: state.activeChatId || null,
    }));
  } catch {}
  _updateDeepLinkUrl();
}

// Update the browser URL to reflect the active session/chat â€” enables bookmarkable/shareable links
function _updateDeepLinkUrl() {
  if (window.MAGIC_MODE) return;
  const pendingView = window._pendingViewState || null;
  const preferredScreen = pendingView?.screen || state.activeScreen || 'chats';
  const preferredOverlay = pendingView?.overlay !== undefined ? pendingView.overlay : state.activeOverlay;
  if (typeof window._updateDashboardUrlState === 'function') {
    window._updateDashboardUrlState({ screen: preferredScreen, overlay: preferredOverlay });
    return;
  }
  try {
    const params = new URLSearchParams();
    if (state.activeSessionId) params.set('session', state.activeSessionId);
    if (preferredScreen && preferredScreen !== 'chats') params.set('screen', preferredScreen);
    if (preferredOverlay) params.set('overlay', preferredOverlay);
    const normalizedScreen = typeof normalizeDashboardScreen === 'function'
      ? normalizeDashboardScreen(preferredScreen || 'chats')
      : String(preferredScreen || 'chats');
    const routeChatId = typeof chatRouteIdFromJid === 'function'
      ? chatRouteIdFromJid(state.activeChatId)
      : state.activeChatId;
    if (
      routeChatId
      && (
        !normalizedScreen
        || normalizedScreen === 'chats'
        || (normalizedScreen === 'channels' && String(routeChatId).startsWith('n'))
        || (normalizedScreen === 'status' && routeChatId === 'sstatus')
      )
    ) {
      params.set('chat', routeChatId);
    }
    const qs = params.toString();
    history.replaceState({}, '', qs ? '?' + qs : window.location.pathname);
  } catch {}
}

// Programmatic chat opener â€” used by deep links, SW notification clicks, and compose overlay
function openChatById(chatId) {
  if (!chatId || !state.activeSessionId) return;
  if (typeof resolveChatIdFromRouteId === 'function') {
    chatId = resolveChatIdFromRouteId(chatId) || chatId;
  }
  if (typeof magicLinkAllowsChatId === 'function' && !magicLinkAllowsChatId(chatId)) {
    const allowedChatId = window.MAGIC_RESOURCE_ID || '';
    if (!allowedChatId || allowedChatId === chatId) return;
    chatId = typeof resolveChatIdFromRouteId === 'function'
      ? (resolveChatIdFromRouteId(allowedChatId) || allowedChatId)
      : allowedChatId;
  }
  const c = state.chats.find(ch => ch.id === chatId || (typeof chatRouteIdsMatch === 'function' && chatRouteIdsMatch(ch.id, chatId)));
  if (c?.id) chatId = c.id;
  if (typeof window._setDashboardScreenState === 'function') {
    window._setDashboardScreenState('chats', { skipUrl: true, clearOverlay: false });
  } else {
    state.activeScreen = 'chats';
  }
  if (typeof setActiveChatId === 'function') setActiveChatId(chatId, c || null);
  else state.activeChatId = chatId;
  _msgLoading = false;
  _msgEmptyTs = 0;
  saveActiveChatState();
  renderChats();
  updateChatHeader(c || chatId);
  loadMessages();
  loadChatInfo();
  markChatRead();
  mobileShowChat();
  subscribePresence(chatId);
}
// Alias used by SW postMessage handler and deep link logic
window.openChat = openChatById;

async function restoreActiveChatState() {
  if (!state.user?.id) return;
  if (state.activeSessionId && typeof isQrOnboardingPinnedToSession === 'function' && isQrOnboardingPinnedToSession(state.activeSessionId)) {
    return;
  }
  // URL deep links are authoritative; localStorage must not switch to another phone/session.
  if (window._deepLinkPending || window._pendingDeepLink?.sessionId || window._explicitSessionDeepLinkId) {
    if (!window._pendingDeepLink?.chatId && window._explicitSessionDeepLinkId === state.activeSessionId) {
      window._explicitSessionDeepLinkId = null;
    }
    return;
  }
  try {
    const raw = localStorage.getItem('whatsapi_active_' + state.user.id);
    if (!raw) return;
    const { sessionId, chatId } = JSON.parse(raw);
    // Restore session selection if it still exists and is connected
    if (sessionId && state.sessions.find(s => s.sessionId === sessionId)) {
      state.activeSessionId = sessionId;
      renderSessions();
    }
    // Restore active chat
    if (chatId && state.activeSessionId) {
      const restoredChatId = typeof resolveChatIdFromRouteId === 'function'
        ? (resolveChatIdFromRouteId(chatId) || chatId)
        : chatId;
      if (typeof window._setDashboardScreenState === 'function') {
        window._setDashboardScreenState('chats', { skipUrl: true, clearOverlay: false });
      } else {
        state.activeScreen = 'chats';
      }
      if (typeof setActiveChatId === 'function') setActiveChatId(restoredChatId);
      else state.activeChatId = restoredChatId;
      _msgLoading = false; _msgEmptyTs = 0;
      const _restoredName = resolveContactDisplayName(restoredChatId);
      const chatTitle = document.getElementById('chatTitle');
      const chatHeaderAvatar = document.getElementById('chatHeaderAvatar');
      if (chatTitle) chatTitle.textContent = _restoredName;
      if (chatHeaderAvatar) chatHeaderAvatar.textContent = getInitial(_restoredName);
      renderChats();
      loadMessages();
      loadChatInfo();
      subscribePresence(restoredChatId);
      mobileShowChat();
    }
    _updateDeepLinkUrl();
  } catch {}
}


async function loadSessions(options = {}) {
  if (options?.forceBootstrap) {
    resetSessionsBootstrapSignature();
    _loadSessionsForceBootstrapPending = true;
  }
  if (_loadSessionsPromise) return _loadSessionsPromise;
  _loadSessionsPromise = _loadSessionsOnce().finally(() => {
    _loadSessionsPromise = null;
  });
  return _loadSessionsPromise;
}

async function _loadSessionsOnce() {
  try {
    const res = await apiFetch('/api/sessions');
    // 401 = API key missing or invalid -> stored session is stale, force re-login
    if (res.status === 401 || res.status === 403) {
      logout();
      return;
    }
    const data = await res.json();
    let sessions = data.success ? (data.data || []) : [];
    // Magic link users are scoped to a single session â€” hide all others
    if (state.user && state.user.scopedSessionId) {
      sessions = sessions.filter(s => s.sessionId === state.user.scopedSessionId);
      if (!sessions.length) {
        const scopedPlaceholder = getScopedSessionPlaceholder();
        if (scopedPlaceholder) sessions = [scopedPlaceholder];
      }
    }
    state.sessions = sessions;
    state._sessionsConfirmedLoaded = true; // API responded â€” sessions list is authoritative
    // URL deep-link: override active session if specified and it exists in the list
    const requestedSessionId = window._pendingDeepLink?.sessionId || null;
    const previousActiveSessionId = state.activeSessionId || null;
    const requestedSessionExists = !!(requestedSessionId && state.sessions.some(s => s.sessionId === requestedSessionId));
    const requestedSessionMissing = !!(requestedSessionId && !requestedSessionExists);
    const preferredSession = typeof getLatestKnownSession === 'function' ? getLatestKnownSession(state.sessions) : (state.sessions[0] || null);
    if (requestedSessionExists) {
      if (previousActiveSessionId && previousActiveSessionId !== requestedSessionId && typeof setActiveSessionId === 'function') {
        setActiveSessionId(requestedSessionId);
      } else {
        state.activeSessionId = requestedSessionId;
      }
    } else if (requestedSessionMissing) {
      const fallbackSessionId = preferredSession?.sessionId || null;
      if (typeof setActiveSessionId === 'function') setActiveSessionId(fallbackSessionId, { persist: true });
      else {
        state.activeSessionId = fallbackSessionId;
        if (typeof setActiveChatId === 'function') setActiveChatId(null);
        else state.activeChatId = null;
        saveActiveChatState();
      }
      if (window._pendingDeepLink) {
        window._pendingDeepLink.sessionId = fallbackSessionId;
        if (!fallbackSessionId) window._pendingDeepLink.chatId = null;
      }
      window._explicitSessionDeepLinkId = null;
      if (!window._pendingDeepLink?.chatId) window._deepLinkPending = false;
      if (typeof showToast === 'function') showToast('Linked session was not found. Opened the available session instead.', 4000, 'warning');
      if (typeof window._updateDashboardUrlState === 'function') {
        window._updateDashboardUrlState({ sessionId: fallbackSessionId, chatId: null, overlay: null });
      }
    }
    const currentActive = state.activeSessionId
      ? state.sessions.find((session) => session.sessionId === state.activeSessionId) || null
      : null;
    const currentActiveConnected = !!(currentActive && (typeof isSessionConnectedState === 'function' ? isSessionConnectedState(currentActive) : currentActive.isConnected));
    const preferredSessionConnected = !!(preferredSession && (typeof isSessionConnectedState === 'function' ? isSessionConnectedState(preferredSession) : preferredSession.isConnected));
    const activeStillExists = state.activeSessionId
      ? state.sessions.some((s) => s.sessionId === state.activeSessionId)
      : false;
    const shouldKeepCurrentActiveForOnboarding = (
      (!window._pendingDeepLink?.sessionId || requestedSessionMissing)
      && currentActive
      && !currentActiveConnected
      && typeof isQrOnboardingPinnedToSession === 'function'
      && isQrOnboardingPinnedToSession(currentActive.sessionId)
    );
    const shouldPreferConnectedSession = (
      (!window._pendingDeepLink?.sessionId || requestedSessionMissing)
      && preferredSessionConnected
      && currentActive
      && !currentActiveConnected
      && !shouldKeepCurrentActiveForOnboarding
    );
    const shouldReplaceWeakActive = (
      (!window._pendingDeepLink?.sessionId || requestedSessionMissing)
      && !activeStillExists
    ) || (
      (!window._pendingDeepLink?.sessionId || requestedSessionMissing)
      && currentActive
      && !currentActiveConnected
      && !hasMeaningfulSessionIdentity(currentActive)
      && preferredSession
      && preferredSession.sessionId !== currentActive.sessionId
      && !shouldKeepCurrentActiveForOnboarding
    );
    if ((!requestedSessionId || requestedSessionMissing) && ((!activeStillExists && !shouldKeepCurrentActiveForOnboarding) || shouldPreferConnectedSession || shouldReplaceWeakActive)) {
      if (typeof setActiveSessionId === 'function') setActiveSessionId(preferredSession?.sessionId || null, { persist: true });
      else {
        state.activeSessionId = preferredSession?.sessionId || null;
        if (typeof setActiveChatId === 'function') setActiveChatId(null);
        else state.activeChatId = null;
        saveActiveChatState();
      }
    }
    if (typeof window._touchActiveSessionHeartbeat === 'function') {
      window._touchActiveSessionHeartbeat();
    }
    if (requestedSessionId && state.activeSessionId === requestedSessionId && !window._pendingDeepLink?.chatId) {
      saveActiveChatState();
    }
    const nextSessionsRenderSignature = _buildSessionsRenderSignature(state.sessions);
    const activeSessionChanged = previousActiveSessionId !== (state.activeSessionId || null);
    if (activeSessionChanged || nextSessionsRenderSignature !== _lastSessionsRenderSignature) {
      _lastSessionsRenderSignature = nextSessionsRenderSignature;
      renderSessions();
      updateInputEnabled();
      if (typeof window.syncSocketSessionSubscriptions === 'function') {
        window.syncSocketSessionSubscriptions();
      }
    }
    // Read APIs can serve retained session data even while the device is offline.
    if (hasActiveSessionData()) {
      const forceBootstrap = _loadSessionsForceBootstrapPending;
      const deferChatBootstrap = typeof shouldDeferChatBootstrapForPendingView === 'function'
        && shouldDeferChatBootstrapForPendingView();
      const nextSessionsBootstrapSignature = _buildSessionsBootstrapSignature({ deferChatBootstrap });
      const shouldRunSessionBootstrap = !deferChatBootstrap
        && (forceBootstrap || activeSessionChanged || nextSessionsBootstrapSignature !== _lastSessionsBootstrapSignature);
      if (shouldRunSessionBootstrap) {
        _loadSessionsForceBootstrapPending = false;
        _lastSessionsBootstrapSignature = nextSessionsBootstrapSignature;
        loadChats();
        if (!(typeof isGroupScopedMagicLink === 'function' && isGroupScopedMagicLink())) {
          loadContactsCache();  // refresh contact name cache for the active session
          loadCommunityMap();   // refresh community->group mapping
        }
      } else if (!deferChatBootstrap) {
        _loadSessionsForceBootstrapPending = false;
      }
    }
  } catch {
    // Network/fetch error â€” keep existing session state, show toast instead of QR redirect
    _showNoNetworkToast();
    if (state._sessionsConfirmedLoaded) {
      // We had sessions before; re-render with stale data so UI stays usable
      renderSessions();
    }
    // Do NOT clear state.sessions and do NOT call renderSessions with empty state â€”
    // that would trigger the QR screen + auto-create session on a mere network blip.
  }
}

// Debounced "no network" toast â€” avoids spam on rapid retries
let _noNetworkToastTs = 0;
function _showNoNetworkToast() {
  const now = Date.now();
  if (now - _noNetworkToastTs < 8000) return;
  _noNetworkToastTs = now;
  if (typeof showToast === 'function') showToast('No network connection â€” check your internet');
}


function mobileShowChat() {
  if (window.innerWidth > 767) return;
  const sidebar = document.querySelector('.sidebar');
  const mainPane = document.querySelector('.main-pane');
  const layout = document.querySelector('.wa-layout');
  if (sidebar) sidebar.classList.add('mobile-hidden');
  if (mainPane) mainPane.classList.add('mobile-visible');
  if (layout) {
    layout.classList.add('mobile-chat-visible');
    layout.classList.remove('mobile-dock-visible');
  }
  const backBtn = document.getElementById('chatHeaderBack');
  if (backBtn) backBtn.classList.remove('d-none');
  window._setMobileDockVisible?.(false);
}

function mobileShowSidebar() {
  const sidebar = document.querySelector('.sidebar');
  const mainPane = document.querySelector('.main-pane');
  const layout = document.querySelector('.wa-layout');
  if (sidebar) sidebar.classList.remove('mobile-hidden');
  if (mainPane) mainPane.classList.remove('mobile-visible');
  if (layout) layout.classList.remove('mobile-chat-visible');
  const backBtn = document.getElementById('chatHeaderBack');
  if (backBtn) backBtn.classList.add('d-none');
  if (typeof setActiveChatId === 'function') setActiveChatId(null);
  else state.activeChatId = null;
  window._setMobileDockVisible?.(true);
}


function showConfirmDialog(title, message, confirmLabel = 'Confirm', variant = 'primary') {
  return new Promise((resolve) => {
    const existing = document.getElementById('confirmDialog');
    if (existing) existing.remove();

    const overlay = document.createElement('div');
    overlay.id = 'confirmDialog';
    overlay.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.55);z-index:9999;display:flex;align-items:center;justify-content:center;animation:fadeIn .15s ease';

    const card = document.createElement('div');
    card.style.cssText = 'background:var(--bg-2);border-radius:12px;padding:24px;width:340px;max-width:92vw;box-shadow:0 8px 32px rgba(0,0,0,.5)';

    const h = document.createElement('div');
    h.style.cssText = 'font-size:16px;font-weight:600;margin-bottom:10px;color:var(--text-1)';
    h.textContent = title;

    const p = document.createElement('div');
    p.style.cssText = 'font-size:14px;color:var(--text-2);margin-bottom:20px;line-height:1.5';
    p.textContent = message;

    const btns = document.createElement('div');
    btns.style.cssText = 'display:flex;gap:10px;justify-content:flex-end';

    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.textContent = 'Cancel';
    cancelBtn.style.cssText = 'padding:8px 18px;border-radius:8px;border:1px solid #3b4f5a;background:transparent;color:var(--text-1);cursor:pointer;font-size:14px';
    cancelBtn.onclick = () => { overlay.remove(); resolve(false); };

    const confirmBtnEl = document.createElement('button');
    confirmBtnEl.type = 'button';
    confirmBtnEl.textContent = confirmLabel;
    const bgColor = variant === 'danger' ? '#ef4444' : '#00a884';
    confirmBtnEl.style.cssText = `padding:8px 18px;border-radius:8px;border:none;background:${bgColor};color:#fff;cursor:pointer;font-size:14px;font-weight:500`;
    confirmBtnEl.onclick = () => { overlay.remove(); resolve(true); };

    btns.appendChild(cancelBtn);
    btns.appendChild(confirmBtnEl);
    card.appendChild(h);
    card.appendChild(p);
    card.appendChild(btns);
    overlay.appendChild(card);
    document.body.appendChild(overlay);

    // Close on backdrop click
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) { overlay.remove(); resolve(false); }
    });
  });
}

function showChoiceDialog(title, message, choices = []) {
  return new Promise((resolve) => {
    const existing = document.getElementById('choiceDialog');
    if (existing) existing.remove();

    const overlay = document.createElement('div');
    overlay.id = 'choiceDialog';
    overlay.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.55);z-index:9999;display:flex;align-items:center;justify-content:center;animation:fadeIn .15s ease';

    const card = document.createElement('div');
    card.style.cssText = 'background:var(--bg-2);border-radius:12px;padding:24px;width:360px;max-width:92vw;box-shadow:0 8px 32px rgba(0,0,0,.5)';

    const h = document.createElement('div');
    h.style.cssText = 'font-size:16px;font-weight:600;margin-bottom:10px;color:var(--text-1)';
    h.textContent = title;

    const p = document.createElement('div');
    p.style.cssText = 'font-size:14px;color:var(--text-2);margin-bottom:20px;line-height:1.5';
    p.textContent = message;

    const btns = document.createElement('div');
    btns.style.cssText = 'display:flex;flex-direction:column;gap:10px;';

    const items = Array.isArray(choices) ? choices : [];
    items.forEach((choice) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.textContent = choice.label || 'Option';
      const variant = choice.variant || 'secondary';
      let style = 'padding:10px 18px;border-radius:8px;cursor:pointer;font-size:14px;font-weight:500;';
      if (variant === 'danger') {
        style += 'border:none;background:#ef4444;color:#fff;';
      } else if (variant === 'primary') {
        style += 'border:none;background:#00a884;color:#fff;';
      } else {
        style += 'border:1px solid #3b4f5a;background:transparent;color:var(--text-1);';
      }
      btn.style.cssText = style;
      btn.onclick = () => { overlay.remove(); resolve(choice.value); };
      btns.appendChild(btn);
    });

    card.appendChild(h);
    card.appendChild(p);
    card.appendChild(btns);
    overlay.appendChild(card);
    document.body.appendChild(overlay);

    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) { overlay.remove(); resolve(null); }
    });
  });
}



function showSyncingIndicator(text = 'Syncing messages...', timeoutMs = 15000) {
  let el = document.getElementById('syncingIndicator');
  if (!el) {
    el = document.createElement('div');
    el.id = 'syncingIndicator';
    el.className = 'syncing-indicator';
  }
  el.innerHTML = `<i class="bi bi-arrow-clockwise spin-icon"></i> ${escapeHtml(text)}`;
  if (el._hideTimer) clearTimeout(el._hideTimer);
  const sidebar = document.querySelector('.sidebar');
  if (sidebar && !el.isConnected) {
    const searchWrap = sidebar.querySelector('.sidebar-search-wrap');
    if (searchWrap) searchWrap.insertAdjacentElement('afterend', el);
    else sidebar.prepend(el);
  }
  if (timeoutMs > 0) {
    el._hideTimer = setTimeout(() => {
      if (el.parentNode) el.remove();
    }, timeoutMs);
  }
}

function hideSyncingIndicator() {
  const el = document.getElementById('syncingIndicator');
  if (el?._hideTimer) clearTimeout(el._hideTimer);
  if (el) el.remove();
}

function showChatSkeleton() {
  const container = document.getElementById('chatList');
  if (!container || container.querySelector('.chat-skeleton')) return;
  container.innerHTML = Array.from({ length: 8 }, () =>
    `<div class="chat-skeleton">
      <div class="chat-skeleton-avatar"></div>
      <div class="chat-skeleton-lines">
        <div class="chat-skeleton-line chat-skeleton-name"></div>
        <div class="chat-skeleton-line chat-skeleton-preview"></div>
      </div>
    </div>`
  ).join('');
}

const CHATS_PAGE_SIZE = 40;
let _chatListLoadMoreObserver = null;
const _chatIdentityRefreshMeta = {};

function hasThinChatIdentity(chat) {
  const name = String(chat?.name || '').trim();
  return !name || name === 'Unknown' || (typeof isPhoneLikeLabel === 'function' ? isPhoneLikeLabel(name) : /^\+?\d{7,}$/.test(name));
}

function hasVisibleChatActivity(chat) {
  if (!chat) return false;
  if (chat.lastMessage) return true;
  if (chat.lastMessageId || chat.messageId) return true;
  return chatListSortTimestamp(chat) > 0;
}

function chatListSortTimestamp(chat) {
  const raw = chat?.lastMessage?.timestamp || chat?.lastMessageTimestamp || chat?.conversationTimestamp || 0;
  if (typeof toMs === 'function') return toMs(Number(raw) || 0);
  const num = Number(raw) || 0;
  return num && num < 2e10 ? num * 1000 : num;
}

function compareChatListRows(a, b) {
  const pinnedDelta = Number(!!b?.pinned) - Number(!!a?.pinned);
  if (pinnedDelta) return pinnedDelta;
  return chatListSortTimestamp(b) - chatListSortTimestamp(a) || String(a?.id || '').localeCompare(String(b?.id || ''));
}

function normalizeChatListRows(chats = []) {
  const rows = (Array.isArray(chats) ? [...chats] : []).filter(hasVisibleChatActivity);
  const phoneLatest = {};
  rows.forEach((chat) => {
    if (!chat?.isGroup && chat?.phone) {
      const ts = chatListSortTimestamp(chat);
      if (!phoneLatest[chat.phone] || ts > phoneLatest[chat.phone].ts) {
        phoneLatest[chat.phone] = { id: chat.id, ts };
      }
    }
  });
  const GENERIC = new Set(['Unknown', '']);
  const nonLidNames = new Set(
    rows.filter((chat) => !String(chat?.id || '').endsWith('@lid') && !GENERIC.has(chat?.name)).map((chat) => chat.name)
  );
  return rows.filter((chat) => {
    if (!chat) return false;
    if (!chat.isGroup && chat.phone && phoneLatest[chat.phone]?.id !== chat.id) return false;
    if (String(chat.id || '').endsWith('@lid') && !GENERIC.has(chat.name) && nonLidNames.has(chat.name)) return false;
    return true;
  }).sort(compareChatListRows);
}

function updateChatCountsFromRows(rows = []) {
  const chats = Array.isArray(rows) ? rows : [];
  state.chatCounts = {
    ...(state.chatCounts || {}),
    all: chats.length,
    personal: chats.filter((c) => !c.isGroup).length,
    group: chats.filter((c) => c.isGroup).length,
    unread: chats.filter((c) => (c.unreadCount || 0) > 0).length,
    archived: chats.filter((c) => !!c.archived).length,
  };
}

function shouldRefreshThinChatIdentities(chats = [], { search = '', apiType = 'all' } = {}) {
  if (search) return false;
  if (apiType !== 'all') return false;
  return (chats || []).some((chat) => !chat?.isGroup && !chat?.isNewsletter && hasThinChatIdentity(chat));
}

async function refreshThinChatIdentitiesInBackground({ body, url, apiType = 'all', search = '' } = {}) {
  if (!state.activeSessionId || !shouldRefreshThinChatIdentities(state.chats, { search, apiType })) return;
  const sessionId = state.activeSessionId;
  const refreshKey = `${sessionId}:${apiType}:${search || ''}`;
  const now = Date.now();
  if (_chatIdentityRefreshMeta[refreshKey] && (now - _chatIdentityRefreshMeta[refreshKey]) < 20000) return;
  _chatIdentityRefreshMeta[refreshKey] = now;
  try {
    const res = await apiFetch(url, {
      method: 'POST',
      disableBrowserCache: true,
      cache: 'no-store',
      body: JSON.stringify(search ? { ...body, query: search } : body),
    });
    const data = await res.json();
    if (!data?.success || state.activeSessionId !== sessionId) return;
    let chats = normalizeChatListRows(data.data?.chats || []);
    if (state.chatFilter === 'unread') {
      chats = chats.filter((chat) => chat.unreadCount && chat.unreadCount > 0);
    }
    const currentThin = state.chats.filter((chat) => !chat?.isGroup && !chat?.isNewsletter && hasThinChatIdentity(chat)).length;
    const refreshedThin = chats.filter((chat) => !chat?.isGroup && !chat?.isNewsletter && hasThinChatIdentity(chat)).length;
    if (refreshedThin >= currentThin) return;
    state.chats = chats;
    state.chatsHasMore = !!data.data?.hasMore;
    state.chatsOffset = Number(data.data?.offset || 0) + Number(data.data?.limit || 0);
    renderChats();
    if (!search) _idbSet(`chats_${sessionId}`, chats, 5 * 60000);
  } catch {}
}

function updateChatFilterCountBadges() {
  renderChatFilterTabs();
}

function chatFilterDefinitions() {
  const counts = state.chatCounts || {};
  const base = [
    { filter: 'all', id: 'filterAll', label: 'All', count: counts.all ?? 0 },
    { filter: 'unread', id: 'filterUnread', label: 'Unread', count: counts.unread ?? 0 },
    { filter: 'favorite', id: 'filterFavorites', label: 'Favorites', count: counts.favorite ?? 0 },
    { filter: 'group', id: 'filterGroups', label: 'Groups', count: counts.group ?? 0 },
  ].filter((tab) => !(tab.filter === 'group' && window.MAGIC_MODE && typeof isSupportMagicRole === 'function' && isSupportMagicRole()));
  const customLists = (Array.isArray(state.chatLists) ? state.chatLists : [])
    .filter((list) => list && list.id && !isBuiltInChatList(list))
    .map((list) => ({
      filter: `list:${list.id}`,
      id: `filterList_${String(list.id).replace(/[^a-z0-9_-]/gi, '_')}`,
      label: list.name || 'List',
      count: Number(list.count || 0),
      custom: true,
    }));
  return [
    ...base,
    ...customLists,
    { filter: 'personal', id: 'filterPersonal', label: 'Personal', count: counts.personal ?? 0 },
    { filter: 'archived', id: 'filterArchived', label: 'Archived', count: counts.archived ?? 0 },
  ];
}

function buildChatFilterButton(tab, className = '') {
  const btn = document.createElement('button');
  btn.className = `sidebar-tab${className ? ` ${className}` : ''}`;
  btn.type = 'button';
  btn.id = tab.id || '';
  btn.dataset.chatFilter = tab.filter;
  btn.classList.toggle('active', state.chatFilter === tab.filter);
  const label = document.createElement('span');
  label.textContent = tab.label || 'List';
  const count = document.createElement('span');
  count.className = 'sidebar-tab-count';
  count.textContent = String(tab.count || 0);
  count.style.display = tab.count ? '' : 'none';
  btn.appendChild(label);
  btn.appendChild(count);
  return btn;
}

function buildChatHistorySyncButton() {
  const btn = document.createElement('button');
  btn.className = 'sidebar-tab sidebar-history-sync-tab';
  btn.type = 'button';
  btn.dataset.chatHistorySync = '1';
  const historySupported = typeof supportsOlderMessageHistorySync === 'function'
    ? supportsOlderMessageHistorySync(state.activeChatId)
    : !!state.activeChatId;
  const isSyncing = !!(_msgManualHistorySyncLoading || _msgHistorySyncAnimating);
  btn.classList.toggle('syncing', isSyncing);
  btn.title = isSyncing ? 'Syncing history' : 'Fetch older history';
  btn.setAttribute('aria-label', btn.title);
  btn.disabled = !state.activeSessionId || !state.activeChatId || !historySupported || isSyncing;
  btn.innerHTML = isSyncing
    ? '<i class="bi bi-arrow-clockwise spin-icon"></i>'
    : '<i class="bi bi-clock-history"></i>';
  btn.onclick = (event) => {
    event.preventDefault();
    event.stopPropagation();
    if (!btn.disabled && typeof requestOlderMessageHistoryManually === 'function') {
      requestOlderMessageHistoryManually();
    }
  };
  return btn;
}

function measureChatFilterTabs(container, tabs, moreTab) {
  const measurer = document.createElement('div');
  measurer.className = 'sidebar-tabs sidebar-tabs-measure';
  document.body.appendChild(measurer);
  const widths = tabs.map((tab) => {
    const btn = buildChatFilterButton(tab);
    measurer.appendChild(btn);
    const width = Math.ceil(btn.getBoundingClientRect().width);
    btn.remove();
    return width;
  });
  const moreBtn = buildChatFilterButton(moreTab, 'sidebar-more-tab');
  moreBtn.appendChild(Object.assign(document.createElement('i'), { className: 'bi bi-chevron-down' }));
  measurer.appendChild(moreBtn);
  const moreWidth = Math.ceil(moreBtn.getBoundingClientRect().width);
  measurer.remove();
  const style = window.getComputedStyle(container);
  const gap = parseFloat(style.columnGap || style.gap || '0') || 0;
  return { widths, moreWidth, gap };
}

function renderChatFilterTabs() {
  const container = document.getElementById('chatFilterTabs') || document.querySelector('.sidebar-tabs');
  if (!container) return;
  container.innerHTML = '';
  const tabs = chatFilterDefinitions();
  const activeOverflow = tabs.some((tab) => tab.filter === state.chatFilter);
  const moreTab = { filter: '__more__', id: 'filterMore', label: 'More', count: 0 };
  const historyButtonWidth = 42;
  const available = Math.max((container.clientWidth || 0) - historyButtonWidth, 0);
  const { widths, moreWidth, gap } = measureChatFilterTabs(container, tabs, moreTab);
  const totalWidth = widths.reduce((sum, width) => sum + width, 0) + Math.max(tabs.length - 1, 0) * gap;
  let visibleCount = tabs.length;
  if (available > 0 && totalWidth > available) {
    const limit = Math.max(available - moreWidth - gap, 0);
    let used = 0;
    visibleCount = 0;
    for (let i = 0; i < tabs.length; i += 1) {
      const next = used + widths[i] + (visibleCount ? gap : 0);
      if (next > limit) break;
      used = next;
      visibleCount += 1;
    }
    visibleCount = Math.max(1, visibleCount);
  }
  const visible = tabs.slice(0, visibleCount);
  const overflow = tabs.slice(visibleCount);
  visible.forEach((tab) => container.appendChild(buildChatFilterButton(tab)));
  const historyButton = buildChatHistorySyncButton();
  if (!overflow.length) {
    container.appendChild(historyButton);
    return;
  }

  const wrap = document.createElement('span');
  wrap.className = 'sidebar-list-dropdown-wrap';
  const toggle = document.createElement('button');
  toggle.className = 'sidebar-tab sidebar-list-dropdown-toggle';
  toggle.type = 'button';
  toggle.id = 'filterMore';
  toggle.dataset.chatListDropdown = '1';
  toggle.classList.toggle('active', activeOverflow && overflow.some((tab) => tab.filter === state.chatFilter));
  toggle.innerHTML = `<span>More</span><span class="sidebar-tab-count">${overflow.length}</span><i class="bi bi-chevron-down"></i>`;
  const menu = document.createElement('div');
  menu.className = 'sidebar-list-dropdown-menu';
  overflow.forEach((tab) => {
    const item = document.createElement('button');
    item.type = 'button';
    item.className = 'sidebar-list-dropdown-item';
    item.dataset.chatFilter = tab.filter;
    item.classList.toggle('active', state.chatFilter === item.dataset.chatFilter);
    item.innerHTML = `<span>${escapeHtml(tab.label || 'List')}</span><span>${tab.count ? escapeHtml(String(tab.count)) : ''}</span>`;
    menu.appendChild(item);
  });
  wrap.appendChild(toggle);
  wrap.appendChild(menu);
  container.appendChild(wrap);
  container.appendChild(historyButton);
}

function scheduleChatFilterTabsRender() {
  clearTimeout(window._chatFilterTabsResizeTimer);
  window._chatFilterTabsResizeTimer = setTimeout(renderChatFilterTabs, 80);
}

function isFavoriteChatList(list) {
  const name = String(list?.name || '').trim().toLowerCase();
  const predefined = String(list?.predefinedId || '').trim().toLowerCase();
  return ['favorite', 'favorites', 'favourite', 'favourites', 'starred'].includes(name)
    || ['favorite', 'favorites', 'favourite', 'favourites', 'starred'].includes(predefined);
}

function isBuiltInChatList(list) {
  const name = String(list?.name || '').trim().toLowerCase();
  const predefined = String(list?.predefinedId || '').trim().toLowerCase();
  const builtIns = new Set([
    'all',
    'unread',
    'favorite',
    'favorites',
    'favourite',
    'favourites',
    'starred',
    'group',
    'groups',
    'archived',
  ]);
  return builtIns.has(name) || builtIns.has(predefined);
}

async function loadChatLists() {
  if (!hasActiveSessionData()) return;
  const sessionId = String(state.activeSessionId || '').trim();
  if (!sessionId) return;
  const requestKey = _buildChatLoadKey({ sessionId, chatFilter: 'lists', search: '' });
  const now = Date.now();
  if (_loadChatListsPromise && _loadChatListsKey === requestKey) {
    return _loadChatListsPromise;
  }
  if (now < _loadChatListsCooldownUntil) return;

  _loadChatListsKey = requestKey;
  _loadChatListsPromise = (async () => {
    const res = await apiFetch('/api/chats/lists', {
      method: 'POST',
      body: JSON.stringify({ sessionId }),
    });
    if (_isRateLimitedResponse(res)) {
      _loadChatListsCooldownUntil = Date.now() + 20000;
      return;
    }
    const data = await res.json();
    if (!data?.success) return;
    if (state.activeSessionId !== sessionId) return;
    state.chatLists = Array.isArray(data.data?.lists) ? data.data.lists : [];
    state.chatCounts = {
      ...(state.chatCounts || {}),
      favorite: Number(data.data?.favoriteCount || 0),
    };
    renderChatFilterTabs();
    updateChatFilterCountBadges();
  })().catch(() => {}).finally(() => {
    if (_loadChatListsKey === requestKey) {
      _loadChatListsPromise = null;
    }
  });

  return _loadChatListsPromise;
}

async function loadChats() {
  if (!hasActiveSessionData()) return;
  const sessionId = String(state.activeSessionId || '').trim();
  if (!sessionId) return;
  const search = document.getElementById('chatSearch').value.trim();
  const requestKey = _buildChatLoadKey({ sessionId, chatFilter: state.chatFilter, search });
  const now = Date.now();
  if (_loadChatsPromise && _loadChatsKey === requestKey) {
    return _loadChatsPromise;
  }
  if (now < _loadChatsCooldownUntil) return;

  _loadChatsKey = requestKey;
  state.chatsOffset = 0;
  state.chatsHasMore = false;
  const hasRenderedChats = Array.isArray(state.chats) && state.chats.length > 0;
  if (!hasRenderedChats) showChatSkeleton();
  loadChatLists().catch(() => {});

  // Stale-while-revalidate: show cached chats immediately (P3-PERF-4)
  const cacheKey = `chats_${state.activeSessionId}`;
  if (state.chats.length === 0) {
    const cached = await _idbGetIfFresh(cacheKey);
    if (state.activeSessionId !== sessionId) return;
    if (cached && cached.length > 0) {
      state.chats = normalizeChatListRows(cached);
      if (typeof rememberKnownGroupChats === 'function') rememberKnownGroupChats(state.chats);
      renderChats();
    }
  }

  _loadChatsPromise = (async () => {
    const apiType = state.chatFilter === 'unread' ? 'all' : (state.chatFilter || 'all');
    const body = {
      sessionId,
      limit: CHATS_PAGE_SIZE,
      offset: 0,
      type: apiType,
    };
    const url = search ? '/api/chats/search' : '/api/chats/overview';
    const res = await apiFetch(url, {
      method: 'POST',
      body: JSON.stringify(search ? { ...body, query: search } : body),
    });
    if (_isRateLimitedResponse(res)) {
      _loadChatsCooldownUntil = Date.now() + 20000;
      if (state.chats.length) renderChats();
      return;
    }
    const data = await res.json();
    if (!data.success) {
      setError(data.message || 'Failed to load chats');
      return;
    }
    if (state.activeSessionId !== sessionId) return;
    const allRows = normalizeChatListRows(data.data.chats || []);
    if (typeof rememberKnownGroupChats === 'function') {
      rememberKnownGroupChats(allRows, !search && apiType === 'all');
    }
    let chats = allRows;
    if (state.chatFilter === 'unread') {
      chats = chats.filter((c) => c.unreadCount && c.unreadCount > 0);
    }
    if (!search && apiType === 'all') {
      updateChatCountsFromRows(allRows);
    }
    state.chats = chats;
    state.chatsHasMore = !!data.data.hasMore;
    state.chatsOffset = data.data.offset + data.data.limit;
    if (state.activeSessionId && typeof clearSessionBootstrapLabel === 'function') {
      clearSessionBootstrapLabel(state.activeSessionId);
    }
    hideSyncingIndicator();
    renderSessions();
    renderChats();
    // Cache chats for stale-while-revalidate (P3-PERF-4)
    if (!search) _idbSet(cacheKey, chats, 5 * 60000);
    refreshThinChatIdentitiesInBackground({ body, url, apiType, search }).catch(() => {});
    // If chat list is empty right after connecting, history sync may still be in progress â€”
    // retry once after 3 seconds to catch late DB writes
    if (_emptyChatRetryTimer) {
      clearTimeout(_emptyChatRetryTimer);
      _emptyChatRetryTimer = null;
    }
    if (chats.length === 0 && hasActiveSessionData() && state.activeSessionId === sessionId) {
      _emptyChatRetryTimer = setTimeout(() => {
        _emptyChatRetryTimer = null;
        if (hasActiveSessionData() && state.activeSessionId === sessionId) loadChats();
      }, 3000);
    }
    // Deep link from notification click (SW postMessage or URL param)
    if (window._pendingDeepLink) {
      const { chatId, sessionId } = window._pendingDeepLink;
      window._pendingDeepLink = null;
      window._deepLinkPending = false;
      if (sessionId && state.activeSessionId !== sessionId) return; // wrong session
      const urlScreen = new URLSearchParams(window.location.search).get('screen');
      const requestedScreen = window._pendingViewState?.screen || urlScreen || state.activeScreen;
      const currentScreen = typeof normalizeDashboardScreen === 'function'
        ? normalizeDashboardScreen(requestedScreen)
        : String(requestedScreen || 'chats');
      const effectiveScreen = typeof magicLinkAllowsScreen === 'function' && !magicLinkAllowsScreen(currentScreen)
        ? (typeof magicLinkFallbackScreen === 'function' ? magicLinkFallbackScreen() : 'chats')
        : currentScreen;
      if (chatId && effectiveScreen === 'chats') openChatById(chatId);
      if (chatId && effectiveScreen === 'channels') {
        const resolvedChatId = typeof resolveChatIdFromRouteId === 'function'
          ? (resolveChatIdFromRouteId(chatId) || chatId)
          : chatId;
        const routeChatId = typeof chatRouteIdFromJid === 'function' ? chatRouteIdFromJid(resolvedChatId) : '';
        if (String(resolvedChatId || '').endsWith('@newsletter') || String(routeChatId || '').startsWith('n')) {
          const nl = (state.chats || []).find((entry) => (
            entry?.id === resolvedChatId
            || (typeof chatRouteIdsMatch === 'function' && chatRouteIdsMatch(entry?.id, resolvedChatId))
          )) || { id: resolvedChatId, name: 'Channel', isNewsletter: true };
          if (typeof _openNewsletterThreadFromPanel === 'function') _openNewsletterThreadFromPanel(nl);
        }
      }
      if (chatId && effectiveScreen === 'communities') {
        const resolvedChatId = typeof resolveChatIdFromRouteId === 'function'
          ? (resolveChatIdFromRouteId(chatId) || chatId)
          : chatId;
        const routeChatId = typeof chatRouteIdFromJid === 'function' ? chatRouteIdFromJid(resolvedChatId) : '';
        if (String(resolvedChatId || '').endsWith('@g.us') || String(routeChatId || '').startsWith('g')) {
          const group = (state.chats || []).find((entry) => (
            entry?.id === resolvedChatId
            || (typeof chatRouteIdsMatch === 'function' && chatRouteIdsMatch(entry?.id, resolvedChatId))
          )) || (typeof resolveKnownGroupChat === 'function' ? resolveKnownGroupChat({ id: resolvedChatId }) : null) || {
            id: resolvedChatId,
            jid: resolvedChatId,
            name: 'Group',
            isGroup: true,
          };
          if (typeof switchRailTab === 'function') {
            switchRailTab('railCommunities', { skipUrl: true });
          } else if (typeof window._setDashboardScreenState === 'function') {
            window._setDashboardScreenState('communities', { skipUrl: true, clearOverlay: false });
          } else {
            state.activeScreen = 'communities';
          }
          if (typeof _openCommunityChatFromPanel === 'function') _openCommunityChatFromPanel(group);
          else openChatById(resolvedChatId);
        }
      }
      if (sessionId && window._explicitSessionDeepLinkId === sessionId) {
        window._explicitSessionDeepLinkId = null;
      }
    }
  })().catch(() => {}).finally(() => {
    if (_loadChatsKey === requestKey) {
      _loadChatsPromise = null;
    }
  });

  return _loadChatsPromise;
}

async function loadMoreChats() {
  if (!hasActiveSessionData() || !state.chatsHasMore || _chatsLoadingMore) return;
  _chatsLoadingMore = true;
  try {
    const search = document.getElementById('chatSearch').value.trim();
    const apiType = state.chatFilter === 'unread' ? 'all' : (state.chatFilter || 'all');
    const body = {
      sessionId: state.activeSessionId,
      limit: CHATS_PAGE_SIZE,
      offset: state.chatsOffset,
      type: apiType,
    };
    const url = search ? '/api/chats/search' : '/api/chats/overview';
    const res = await apiFetch(url, {
      method: 'POST',
      body: JSON.stringify(search ? { ...body, query: search } : body),
    });
    const data = await res.json();
    if (!data.success) return;
    let chats = normalizeChatListRows(data.data.chats || []);
    if (state.chatFilter === 'unread') {
      chats = chats.filter((c) => c.unreadCount && c.unreadCount > 0);
    }
    // Deduplicate against already-loaded chats (by phone and by @lid vs real-JID name)
    const existingPhones = new Set(state.chats.filter(c => !c.isGroup && c.phone).map(c => c.phone));
    const existingNonLidNames = new Set(state.chats.filter(c => !c.id.endsWith('@lid') && c.name && c.name !== 'Unknown').map(c => c.name));
    chats = chats.filter(c => {
      if (!c.isGroup && c.phone && existingPhones.has(c.phone)) return false;
      if (c.id.endsWith('@lid') && c.name && c.name !== 'Unknown' && existingNonLidNames.has(c.name)) return false;
      return true;
    });
    if (typeof rememberKnownGroupChats === 'function') rememberKnownGroupChats(chats);
    state.chats = normalizeChatListRows([...state.chats, ...chats]);
    state.chatsHasMore = !!data.data.hasMore;
    state.chatsOffset = data.data.offset + data.data.limit;
    renderChats();
  } catch {}
  finally { _chatsLoadingMore = false; }
}

async function loadCalls() {
  const container = document.getElementById('callList');
  if (!container) return;
  if (!isActiveSessionConnected()) {
    container.innerHTML = '<div class="text-secondary small">No session connected.</div>';
    return;
  }

  try {
    const res = await apiFetch('/api/calls', {
      method: 'POST',
      body: JSON.stringify({
        sessionId: state.activeSessionId,
        limit: 20,
        offset: 0,
      }),
    });
    const data = await res.json();
    if (!data.success) {
      container.innerHTML =
        '<div class="text-danger small">Failed to load calls.</div>';
      return;
    }
    state.calls = data.data.calls || [];
    renderCalls();
  } catch {
    container.innerHTML =
      '<div class="text-danger small">Failed to load calls.</div>';
  }
}

function renderCalls() {
  const container = document.getElementById('callList');
  if (!container) return;
  container.innerHTML = '';
  if (!state.calls.length) {
    container.innerHTML =
      '<div class="sidebar-empty">No recent calls.</div>';
    return;
  }
  state.calls.forEach((c) => {
    const item = document.createElement('div');
    item.className = 'call-item';
    item.style.cursor = 'pointer';
    item.onclick = () => openCallDetailsOverlay(c);

    const title = document.createElement('div');
    title.className = 'call-title';
    const who = c.name || c.fromPhone || c.from || '';
    const type = c.isVideo ? 'Video call' : 'Voice call';
    title.textContent = `${type} ${who}`.trim();

    const subtitle = document.createElement('div');
    subtitle.className = 'call-subtitle';
    const ts = c.timestamp ? formatTime(c.timestamp) : '';
    const status = c.status || '';
    subtitle.textContent = `${status}${ts ? ' • ' + ts : ''}`;

    item.appendChild(title);
    item.appendChild(subtitle);
    container.appendChild(item);
  });
}

function openCallDetailsOverlay(call) {
  const existing = document.getElementById('callDetailsOverlay');
  if (existing) existing.remove();

  const overlay = document.createElement('div');
  overlay.id = 'callDetailsOverlay';
  overlay.className = 'overlay';

  const card = document.createElement('div');
  card.className = 'overlay-card';
  card.style.width = '520px';

  const header = document.createElement('div');
  header.className = 'overlay-header';
  header.innerHTML = '<div>Call details</div>';

  const closeBtn = document.createElement('button');
  closeBtn.className = 'overlay-close';
  closeBtn.innerHTML = '&times;';
  closeBtn.onclick = () => overlay.remove();
  header.appendChild(closeBtn);

  const body = document.createElement('div');
  body.className = 'overlay-body';

  const who = call.name || call.fromPhone || call.from || 'Unknown';
  const isVideo = !!call.isVideo;
  const typeLabel = isVideo ? 'Video' : 'Voice';
  const ts = call.timestamp ? formatTime(call.timestamp) : '';
  const status = call.status || '';

  body.innerHTML = `
    <div class="small text-secondary">
      <div><b>${escapeHtml(typeLabel)}</b> call</div>
      <div class="mt-1">${escapeHtml(who)}</div>
      <div class="mt-1">${escapeHtml(status)}${ts ? ' • ' + escapeHtml(ts) : ''}</div>
    </div>
    <div class="d-flex justify-content-end gap-2 mt-3">
      <button type="button" class="btn btn-success btn-sm" id="callBackBtn">Call back</button>
      <button type="button" class="btn btn-outline-secondary btn-sm" id="callDetailsCloseBtn">Close</button>
    </div>
  `;

  card.appendChild(header);
  card.appendChild(body);
  overlay.appendChild(card);
  document.body.appendChild(overlay);

  const callBackBtn = document.getElementById('callBackBtn');
  const callDetailsCloseBtn = document.getElementById('callDetailsCloseBtn');

  if (callBackBtn) {
    callBackBtn.onclick = () => {
      showToast('Call back is not available yet (backend call initiation endpoint not implemented).');
      overlay.remove();
    };
  }
  if (callDetailsCloseBtn) callDetailsCloseBtn.onclick = () => overlay.remove();
  overlay.onclick = (e) => { if (e.target === overlay) overlay.remove(); };
}



async function copyChatIdToClipboard(chatId) {
  const clean = String(chatId || '').trim();
  if (!clean) return;
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(clean);
    } else {
      const textarea = document.createElement('textarea');
      textarea.value = clean;
      textarea.setAttribute('readonly', '');
      textarea.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0;';
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand('copy');
      textarea.remove();
    }
    if (typeof showToast === 'function') showToast('Chat ID copied');
  } catch {
    if (typeof showToast === 'function') showToast('Copy failed');
  }
}

function updateChatHeader(chat) {
  const headerChatId = typeof chat === 'string'
    ? chat
    : (chat?.id || state.activeChatId || '');
  const headerChat = (chat && typeof chat === 'object') ? chat : (headerChatId ? {
    id: headerChatId,
    isGroup: String(headerChatId).endsWith('@g.us'),
    isNewsletter: String(headerChatId).endsWith('@newsletter'),
  } : null);
  const identity = headerChat ? getChatIdentity(headerChat) : { displayName: '', phone: '', profilePicture: null };
  const displayName = identity.displayName || '';
  const communityMeta = headerChat?.id ? (state.communityMap?.[headerChat.id] || null) : null;
  const chatTitle = document.getElementById('chatTitle');
  const chatSubtitle = document.getElementById('chatSubtitle');
  const chatHeaderAvatar = document.getElementById('chatHeaderAvatar');
  if (chatTitle) chatTitle.textContent = displayName;
  if (chatSubtitle) {
    chatSubtitle.style.color = '';
    if (headerChat?.isGroup) {
      const onlineCnt = _groupOnlineCount[headerChat.id] || 0;
      if (communityMeta) {
        chatSubtitle.textContent = typeof getCommunityHeaderSubtitle === 'function'
          ? getCommunityHeaderSubtitle(headerChat, communityMeta, onlineCnt)
          : (communityMeta.communityName || 'Community');
      } else {
        const cnt = headerChat.participantCount || headerChat.participants?.length || 0;
        const baseLabel = onlineCnt > 0 ? `${cnt} participants, ${onlineCnt} online` : (cnt ? `${cnt} participants` : 'Group');
        chatSubtitle.textContent = baseLabel;
      }
    } else if (headerChat?.id && headerChat.id.endsWith('@newsletter')) {
      chatSubtitle.textContent = 'Channel';
    } else {
      const cached = _presenceCache[headerChat?.id];
      if (cached) {
        chatSubtitle.textContent = cached.text;
        chatSubtitle.style.color = cached.color;
      } else {
        chatSubtitle.textContent = identity.phone;
      }
    }
  }

  // Disappearing messages indicator (based on locally set timers)
  const dispParent = chatSubtitle?.parentElement;
  if (dispParent) {
    let pill = document.getElementById('chatDisappearingIndicator');
    if (!pill) {
      pill = document.createElement('div');
      pill.id = 'chatDisappearingIndicator';
      pill.className = 'chat-disappearing-pill d-none';
      dispParent.appendChild(pill);
    }

    const durationSec = (!headerChat?.isGroup && state.disappearingByChat && headerChat?.id) ? state.disappearingByChat[headerChat.id] : 0;
    let label = '';
    if (durationSec && Number(durationSec) > 0) {
      const sec = Number(durationSec);
      const days = Math.floor(sec / 86400);
      const hours = Math.floor((sec % 86400) / 3600);
      if (days > 0) label = `${days}d`;
      else if (hours > 0) label = `${hours}h`;
      else {
        const mins = Math.max(1, Math.floor(sec / 60));
        label = `${mins}m`;
      }
    }
    pill.textContent = label ? `Disappearing: ${label}` : '';
    pill.classList.toggle('d-none', !label);
  }
  if (chatHeaderAvatar) {
    populateAvatarElement(chatHeaderAvatar, {
      displayName,
      pictureUrl: identity.profilePicture,
      target: headerChat?.id || headerChat?.phone || headerChatId || '',
      type: 'image',
    });
  }
}

function getActiveGroupPhotoContext() {
  const groupId = _normalizeJid(String(state.activeChatId || '').trim());
  if (!groupId || !isGroupJid(groupId)) return null;
  const activeInfo = state.activeChatInfo && _normalizeJid(String(state.activeChatInfo.id || '')) === groupId
    ? state.activeChatInfo
    : null;
  const chat = (state.chats || []).find((item) => _normalizeJid(String(item.id || '')) === groupId) || null;
  const identity = getChatIdentity(activeInfo || chat || groupId);
  const displayName = identity.displayName || activeInfo?.name || activeInfo?.subject || chat?.name || chat?.subject || 'Group';
  const pictureUrl = sanitizeAvatarUrl(
    activeInfo?.profilePicture
    || activeInfo?.profilePicUrl
    || activeInfo?.picture
    || chat?.profilePicture
    || chat?.profilePicUrl
    || chat?.picture
    || identity.profilePicture
  );
  return { groupId, displayName, pictureUrl, chat, activeInfo };
}

function applyGroupPhotoUpdate(groupId, pictureUrl) {
  const normalizedGroupId = _normalizeJid(String(groupId || '').trim());
  const cleanUrl = sanitizeAvatarUrl(pictureUrl);
  if (!normalizedGroupId || !cleanUrl) return;

  const patch = { profilePicture: cleanUrl, profilePicUrl: cleanUrl, picture: cleanUrl };
  const chatIndex = (state.chats || []).findIndex((chat) => _normalizeJid(String(chat.id || '')) === normalizedGroupId);
  if (chatIndex >= 0) state.chats[chatIndex] = { ...state.chats[chatIndex], ...patch };
  if (state.activeChatInfo && _normalizeJid(String(state.activeChatInfo.id || '')) === normalizedGroupId) {
    state.activeChatInfo = { ...state.activeChatInfo, ...patch };
  }
  if (typeof _chatInfoCache !== 'undefined' && state.activeSessionId) {
    const cacheKey = `${state.activeSessionId}:${normalizedGroupId}`;
    if (_chatInfoCache[cacheKey]?.info) {
      _chatInfoCache[cacheKey] = {
        ..._chatInfoCache[cacheKey],
        info: { ..._chatInfoCache[cacheKey].info, ...patch },
      };
    }
  }
  if (typeof _profilePictureCache !== 'undefined' && state.activeSessionId) {
    ['image', 'preview'].forEach((type) => {
      _profilePictureCache[`${state.activeSessionId}:${type}:${normalizedGroupId}`] = {
        url: cleanUrl,
        expires: Date.now() + 300000,
        promise: null,
      };
    });
  }
  if (state.activeChatId === normalizedGroupId) updateChatHeader(state.chats[chatIndex] || state.activeChatInfo || normalizedGroupId);
  if (typeof renderChats === 'function') renderChats();
}

function readImageFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (event) => resolve(String(event.target?.result || ''));
    reader.onerror = () => reject(new Error('Failed to read image'));
    reader.readAsDataURL(file);
  });
}

async function uploadGroupPhoto(groupId, file) {
  if (!file) return null;
  if (!/^image\//i.test(file.type || '')) {
    showToast('Use an image file');
    return null;
  }
  if (file.size > 5 * 1024 * 1024) {
    showToast('Image too large (max 5 MB)');
    return null;
  }
  const dataUrl = await readImageFileAsDataUrl(file);
  const base64 = dataUrl.split(',')[1] || '';
  if (!base64) throw new Error('imageData is required');
  const response = await apiFetch('/api/groups/icon', {
    method: 'POST',
    body: JSON.stringify({
      sessionId: state.activeSessionId,
      groupId,
      imageData: base64,
      mimeType: file.type,
    }),
  });
  const data = await response.json().catch(() => null);
  if (!data?.success) throw new Error(data?.message || 'Failed to update group photo');
  return sanitizeAvatarUrl(data.data?.profilePicture || data.data?.profilePicUrl) || dataUrl;
}

function renderGroupPhotoUpload(body, context, renderPhoto) {
  body.innerHTML = '';
  body.classList.add('group-photo-body');
  const empty = document.createElement('div');
  empty.className = 'group-photo-empty';

  const avatar = document.createElement('div');
  avatar.className = 'group-photo-empty-avatar';
  avatar.textContent = getInitial(context.displayName || 'Group');

  const title = document.createElement('div');
  title.className = 'group-photo-empty-title';
  title.textContent = 'No group photo';

  const uploadBtn = document.createElement('button');
  uploadBtn.type = 'button';
  uploadBtn.className = 'group-photo-action';
  uploadBtn.innerHTML = '<i class="bi bi-camera"></i><span>Upload photo</span>';

  const fileInput = document.createElement('input');
  fileInput.type = 'file';
  fileInput.accept = 'image/*';
  fileInput.style.display = 'none';

  uploadBtn.onclick = () => fileInput.click();
  fileInput.onchange = async () => {
    const file = fileInput.files?.[0] || null;
    fileInput.value = '';
    if (!file) return;
    uploadBtn.disabled = true;
    uploadBtn.innerHTML = '<i class="bi bi-hourglass-split"></i><span>Uploading...</span>';
    try {
      const updatedUrl = await uploadGroupPhoto(context.groupId, file);
      if (!updatedUrl) return;
      applyGroupPhotoUpdate(context.groupId, updatedUrl);
      showToast('Group photo updated');
      renderPhoto(updatedUrl);
    } catch (error) {
      showToast(error?.message || 'Failed to update group photo');
    } finally {
      uploadBtn.disabled = false;
      uploadBtn.innerHTML = '<i class="bi bi-camera"></i><span>Upload photo</span>';
    }
  };

  empty.appendChild(avatar);
  empty.appendChild(title);
  empty.appendChild(uploadBtn);
  empty.appendChild(fileInput);
  body.appendChild(empty);
}

async function openActiveGroupPhoto() {
  const context = getActiveGroupPhotoContext();
  if (!context) return false;

  const overlayResult = typeof _mkOverlay === 'function'
    ? _mkOverlay({
      id: 'groupPhotoOverlay',
      title: context.displayName || 'Group photo',
      subtitle: 'Group photo',
      top: true,
      zIndex: 9400,
    })
    : null;
  if (!overlayResult) return false;

  const { card, body } = overlayResult;
  card.classList.add('group-photo-card');
  body.classList.add('group-photo-body');
  body.innerHTML = '<div class="group-photo-loading">Loading photo...</div>';

  const renderPhoto = (photoUrl) => {
    const cleanUrl = sanitizeAvatarUrl(photoUrl);
    if (!cleanUrl) return renderGroupPhotoUpload(body, context, renderPhoto);
    body.innerHTML = '';
    const frame = document.createElement('div');
    frame.className = 'group-photo-frame';
    const img = document.createElement('img');
    img.src = cleanUrl;
    img.alt = `${context.displayName || 'Group'} photo`;
    img.onerror = () => renderGroupPhotoUpload(body, context, renderPhoto);
    frame.appendChild(img);
    body.appendChild(frame);
  };

  let photoUrl = context.pictureUrl;
  if (!photoUrl && typeof fetchProfilePictureUrl === 'function') {
    photoUrl = await fetchProfilePictureUrl(context.groupId, { type: 'image', force: true });
  }
  if (photoUrl) {
    applyGroupPhotoUpdate(context.groupId, photoUrl);
    renderPhoto(photoUrl);
  } else {
    renderGroupPhotoUpload(body, context, renderPhoto);
  }
  return true;
}

function updateRailUnreadBadge() {
  const railBtn = document.getElementById('railChats');
  if (!railBtn) return;
  const total = state.chats.reduce((sum, c) => sum + (c.unreadCount || 0), 0);
  let badge = railBtn.querySelector('.rail-unread-badge');
  if (total > 0) {
    if (!badge) {
      badge = document.createElement('span');
      badge.className = 'rail-unread-badge';
      railBtn.appendChild(badge);
    }
    badge.textContent = total > 99 ? '99+' : String(total);
  } else {
    if (badge) badge.remove();
  }
}

// Incremental update: patch a single chat in state.chats from a WS message event
// and re-render without fetching from server. Falls back to loadChats() if chat unknown.
function patchChatFromMessage(msg) {
  if (!msg || !msg.chatId) return false;
  const idx = state.chats.findIndex(c => c.id === msg.chatId);
  if (idx === -1) return false; // unknown chat â€” caller should fallback to loadChats
  const chat = { ...state.chats[idx] };
  chat.lastMessage = msg;
  const ts = msg.timestamp ? msg.timestamp * 1000 : Date.now();
  chat.lastMessageTimestamp = ts;
  chat.conversationTimestamp = Math.max(Number(chat.conversationTimestamp || 0), ts);
  if (!msg.fromMe && msg.chatId !== state.activeChatId) {
    chat.unreadCount = (chat.unreadCount || 0) + 1;
  }
  state.chats.splice(idx, 1);
  state.chats = normalizeChatListRows([...state.chats, chat]);
  renderChats();
  updateRailUnreadBadge();
  return true;
}

function renderChats() {
  try {
    const container = document.getElementById('chatList');
    updateRailUnreadBadge();
    updateChatFilterCountBadges();
    _reconcileChatList(container);
  } catch (err) {
    console.error('[renderChats] error:', err);
    const container = document.getElementById('chatList');
    if (container) container.innerHTML = '<div class="sidebar-empty px-4 py-3 text-danger">Failed to render chats. Try refreshing.</div>';
  }
}

// Keyed DOM-diff: update only changed nodes, never resets innerHTML (no scroll jump).
function _reconcileChatList(container) {
  const session = state.activeSessionId
    ? state.sessions.find((item) => item?.sessionId === state.activeSessionId) || null
    : null;
  const activeConnected = !!(session && (typeof isSessionConnectedState === 'function' ? isSessionConnectedState(session) : session.isConnected));
  const connectionStatus = session && typeof getSessionConnectionStatus === 'function'
    ? getSessionConnectionStatus(session)
    : String(session?.status || session?.connectionStatus || '').trim().toLowerCase();
  const hasRetainedHistory = !!session && !activeConnected && state.chats.length > 0;
  if (state.chats.length === 0) {
    container.innerHTML = activeConnected
      ? '<div class="sidebar-empty px-4 py-3">Looking for new chats.</div>'
      : connectionStatus === 'logged_out'
        ? '<div class="sidebar-empty px-4 py-3">Phone link ended. Scan QR to reconnect and resume live syncing.</div>'
        : '<div class="sidebar-empty px-4 py-3">Synced history will appear here after the phone reconnects.</div>';
    return;
  }

  // Remove skeleton loading items â€” they have no data-chat-id and would stay behind forever
  container.querySelectorAll('.chat-skeleton').forEach(el => el.remove());

  // Build map of existing chat items by data-chat-id
  const existingMap = new Map();
  for (const child of container.children) {
    const cid = child.dataset.chatId;
    if (cid) existingMap.set(cid, child);
  }

  // Remove the load-more button temporarily (we re-add it at the end)
  const oldLoadMore = container.querySelector('.chat-load-more-btn');
  if (oldLoadMore) oldLoadMore.remove();

  const pinnedCount = state.chats.filter(c => c.pinned).length;
  const oldSep = container.querySelector('.pinned-separator');
  if (oldSep) oldSep.remove();
  const oldBanner = container.querySelector('.chat-retained-banner');
  if (oldBanner) oldBanner.remove();

  let domIdx = 0;
  if (!activeConnected && hasRetainedHistory && connectionStatus === 'logged_out') {
    const banner = document.createElement('div');
    banner.className = 'chat-retained-banner';
    banner.innerHTML = '<i class="bi bi-qr-code-scan"></i><span>Phone link ended. Scan QR to reconnect. Synced history stays available.</span>';
    const firstChild = container.children[domIdx];
    container.insertBefore(banner, firstChild || null);
    domIdx++;
  }
  state.chats.forEach((c, idx) => {
    // Insert pinned separator before first unpinned chat
    if (pinnedCount > 0 && idx === pinnedCount) {
      const sep = document.createElement('div');
      sep.className = 'pinned-separator';
      sep.textContent = 'All chats';
      const childAtSep = container.children[domIdx];
      container.insertBefore(sep, childAtSep || null);
      domIdx++;
    }
    let btn = existingMap.get(c.id);
    if (btn) {
      _updateChatItem(btn, c);
      existingMap.delete(c.id);
    } else {
      btn = _buildChatItem(c);
    }
    // Ensure correct DOM order without moving elements that are already in place
    const childAtIdx = container.children[domIdx];
    if (childAtIdx !== btn) {
      container.insertBefore(btn, childAtIdx || null);
    }
    domIdx++;
  });

  // Remove stale elements
  existingMap.forEach(el => el.remove());

  // Sentinel at bottom â€” IntersectionObserver fires when user scrolls near the end
  const oldSentinel = container.querySelector('.chat-list-sentinel');
  if (oldSentinel) oldSentinel.remove();
  if (_chatListLoadMoreObserver) {
    _chatListLoadMoreObserver.disconnect();
    _chatListLoadMoreObserver = null;
  }

  if (state.chatsHasMore && activeConnected) {
    const sentinel = document.createElement('div');
    sentinel.className = 'chat-list-sentinel';
    sentinel.style.cssText = 'height:40px;width:100%;display:flex;align-items:center;justify-content:center;';
    sentinel.innerHTML = '<span style="font-size:12px;color:var(--text-2);">Loading...</span>';
    container.appendChild(sentinel);
    if ('IntersectionObserver' in window) {
      _chatListLoadMoreObserver = new IntersectionObserver((entries) => {
        if (entries[0].isIntersecting) loadMoreChats();
      }, { root: container, rootMargin: '0px' });
      _chatListLoadMoreObserver.observe(sentinel);
    }
  }
}

function _buildChatItem(c) {
  const btn = document.createElement('button');
  btn.className = 'chat-item' + (c.id === state.activeChatId ? ' active' : '');
  btn.dataset.chatId = c.id;

  // Avatar
  const avatar = document.createElement('div');
  avatar.className = 'chat-avatar-lg';
  // For groups/communities prefer the stored name (group subject) over JID-based lookup
  const displayName = resolveChatDisplayName(c);
  avatar.textContent = getInitial(displayName);
  avatar.dataset.initials = getInitial(displayName);

  // Type-specific default icon for channels/newsletters
  const isNewsletter = !!(c.id && c.id.endsWith('@newsletter'));
  if (isNewsletter) {
    avatar.innerHTML = '<i class="bi bi-broadcast-pin" style="font-size:22px;color:#00a884;"></i>';
    avatar.style.background = 'rgba(0,168,132,0.15)';
  }
  const picUrl = c.profilePicture || c.profilePicUrl;
  avatar.dataset.picUrl = picUrl || '';
  if (isNewsletter && !picUrl) {
    avatar.dataset.avatarTarget = '';
  } else {
    populateAvatarElement(avatar, {
      displayName,
      pictureUrl: picUrl,
      target: c.id || c.phone || '',
      type: 'preview',
    });
  }

  // Content block
  const content = document.createElement('div');
  content.className = 'chat-item-content';

  // Top row: name + time
  const top = document.createElement('div');
  top.className = 'chat-item-top';
  const nameEl = document.createElement('span');
  nameEl.className = 'chat-item-name';
  nameEl.textContent = displayName;
  if (c.locked) nameEl.insertAdjacentHTML('beforeend', ' <i class="bi bi-lock-fill" style="font-size:11px;opacity:0.6"></i>');
  if (c.pinned) nameEl.insertAdjacentHTML('beforeend', ' <i class="bi bi-pin-fill" style="font-size:11px;opacity:0.5"></i>');
  if (c.isGroup && (c.isAnnouncement || c.announce)) nameEl.insertAdjacentHTML('beforeend', ' <i class="bi bi-megaphone-fill" style="font-size:10px;color:#00a884;" title="Announcement group"></i>');

  const timeWrap = document.createElement('span');
  timeWrap.className = 'chat-item-timewrap';
  timeWrap.style.cssText = 'display:flex;align-items:center;gap:3px;flex-shrink:0;';
  if (c.lastMessage?.fromMe) {
    const ackSpan = document.createElement('span');
    ackSpan.className = 'chat-item-ack';
    ackSpan.style.cssText = 'font-size:13px;opacity:0.9;';
    ackSpan.innerHTML = getAckIcon(c.lastMessage.ack);
    timeWrap.appendChild(ackSpan);
  }
  const timeEl = document.createElement('span');
  timeEl.className = 'chat-item-time';
  const lastTs = (c.lastMessage && c.lastMessage.timestamp) || c.lastMessageTimestamp || 0;
  timeEl.textContent = lastTs ? formatDate(lastTs) : '';
  timeWrap.appendChild(timeEl);
  top.appendChild(nameEl);
  top.appendChild(timeWrap);

  // Community name row (for community subgroups) â€” skip if name is just a raw numeric ID
  const comm = c.isGroup && (state.communityMap?.[c.id] || (c.communityName ? {
    communityId: c.communityId || c.linkedParent || null,
    communityName: c.communityName,
  } : null));
  if (comm && comm.communityName && !/^\d+$/.test(comm.communityName)) {
    const commRow = document.createElement('div');
    commRow.className = 'chat-item-community';
    commRow.style.cssText = 'font-size:11px;color:#00a884;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;margin-top:-1px;margin-bottom:1px;';
    commRow.textContent = comm.communityName;
    content.appendChild(commRow);

    content.className = 'chat-item-content chat-item-content--with-community';
  }

  // Bottom row: preview + unread badge
  const bottom = document.createElement('div');
  bottom.className = 'chat-item-bottom';
  const preview = document.createElement('span');
  preview.className = 'chat-item-preview';
  preview.textContent = getLastMessagePreview(c);
  bottom.appendChild(preview);

  content.appendChild(top);
  content.appendChild(bottom);

  // Wrap avatar in relative container so unread badge can be positioned top-right
  const avatarWrap = document.createElement('div');
  avatarWrap.className = 'chat-avatar-wrap';
  avatarWrap.appendChild(avatar);
  // Move unread badge to overlay on avatar (WhatsApp-style)
  if (c.unreadCount && c.unreadCount > 0) {
    const badge = document.createElement('span');
    badge.className = 'chat-unread-badge chat-unread-badge--overlay' + (c.muted ? ' chat-unread-badge--muted' : '');
    badge.textContent = c.unreadCount > 99 ? '99+' : String(c.unreadCount);
    avatarWrap.appendChild(badge);
  }

  // Group online member count dot on avatar
  if (c.isGroup) {
    const onlineCnt = _groupOnlineCount[c.id] || 0;
    if (onlineCnt > 0) {
      const onlineDot = document.createElement('span');
      onlineDot.className = 'chat-group-online-count';
      onlineDot.title = onlineCnt + ' online';
      onlineDot.style.cssText = 'position:absolute;bottom:1px;right:1px;background:#25d366;border:2px solid #111b21;border-radius:999px;min-width:14px;height:14px;display:flex;align-items:center;justify-content:center;font-size:9px;color:#fff;font-weight:700;padding:0 2px;line-height:1;z-index:2;';
      onlineDot.textContent = onlineCnt > 9 ? '9+' : String(onlineCnt);
      avatarWrap.style.position = 'relative';
      avatarWrap.appendChild(onlineDot);
    }
  }

  btn.appendChild(avatarWrap);
  btn.appendChild(content);
  _attachChatItemHandlers(btn, c);
  return btn;
}

function _updateChatItem(btn, c) {
  // Active state
  btn.classList.toggle('active', c.id === state.activeChatId);

  const content = btn.querySelector('.chat-item-content');
  if (!content) return;

  const displayName = resolveChatDisplayName(c);

  // Avatar: update pic if URL changed
  const avatar = btn.querySelector('.chat-avatar-lg');
  if (avatar) {
    const newPicUrl = c.profilePicture || c.profilePicUrl || '';
    if (newPicUrl !== (avatar.dataset.picUrl || '')) {
      avatar.dataset.picUrl = newPicUrl;
      if (c.id && c.id.endsWith('@newsletter') && !newPicUrl) {
        avatar.dataset.avatarTarget = '';
        avatar.innerHTML = '<i class="bi bi-broadcast-pin" style="font-size:22px;color:#00a884;"></i>';
        avatar.style.background = 'rgba(0,168,132,0.15)';
      } else {
        populateAvatarElement(avatar, {
          displayName,
          pictureUrl: newPicUrl,
          target: c.id || c.phone || '',
          type: 'preview',
        });
      }
    }

  }

  // Name
  const nameEl = content.querySelector('.chat-item-name');
  if (nameEl) {
    nameEl.textContent = displayName;
    if (c.locked) nameEl.insertAdjacentHTML('beforeend', ' <i class="bi bi-lock-fill" style="font-size:11px;opacity:0.6"></i>');
    if (c.pinned) nameEl.insertAdjacentHTML('beforeend', ' <i class="bi bi-pin-fill" style="font-size:11px;opacity:0.5"></i>');
    if (c.isGroup && (c.isAnnouncement || c.announce)) nameEl.insertAdjacentHTML('beforeend', ' <i class="bi bi-megaphone-fill" style="font-size:10px;color:#00a884;" title="Announcement group"></i>');
  }

  // Time + ack tick
  const timeWrap = content.querySelector('.chat-item-timewrap');
  if (timeWrap) {
    const lastTs = (c.lastMessage && c.lastMessage.timestamp) || c.lastMessageTimestamp || 0;
    const timeEl = timeWrap.querySelector('.chat-item-time');
    if (timeEl) timeEl.textContent = lastTs ? formatDate(lastTs) : '';
    let ackSpan = timeWrap.querySelector('.chat-item-ack');
    if (c.lastMessage?.fromMe) {
      if (!ackSpan) {
        ackSpan = document.createElement('span');
        ackSpan.className = 'chat-item-ack';
        ackSpan.style.cssText = 'font-size:13px;opacity:0.9;';
        timeWrap.insertBefore(ackSpan, timeEl || null);
      }
      ackSpan.innerHTML = getAckIcon(c.lastMessage.ack);
    } else if (ackSpan) {
      ackSpan.remove();
    }
  }

  // Preview
  const preview = content.querySelector('.chat-item-preview');
  if (preview) preview.textContent = getLastMessagePreview(c);

  // Unread badge â€” positioned on avatar wrap (top-right overlay)
  const avatarWrap = btn.querySelector('.chat-avatar-wrap');
  if (avatarWrap) {
    let badge = avatarWrap.querySelector('.chat-unread-badge--overlay');
    if (c.unreadCount && c.unreadCount > 0) {
      if (!badge) {
        badge = document.createElement('span');
        badge.className = 'chat-unread-badge chat-unread-badge--overlay';
        avatarWrap.appendChild(badge);
      }
      badge.className = 'chat-unread-badge chat-unread-badge--overlay' + (c.muted ? ' chat-unread-badge--muted' : '');
      badge.textContent = c.unreadCount > 99 ? '99+' : String(c.unreadCount);
    } else if (badge) {
      badge.remove();
    }
  }
  updateGroupOnlineCountBadge(c.id, c.isGroup ? (_groupOnlineCount[c.id] || 0) : 0);

  // Re-attach handlers with fresh chat data (replace the element's onclick)
  _attachChatItemHandlers(btn, c);
}

function updateGroupOnlineCountBadge(chatId, onlineCnt = 0) {
  const cleanId = String(chatId || '').trim();
  if (!cleanId) return false;
  const btn = Array.from(document.querySelectorAll('#chatList .chat-item[data-chat-id]'))
    .find((item) => item.dataset.chatId === cleanId);
  if (!btn) return false;
  const avatarWrap = btn.querySelector('.chat-avatar-wrap');
  if (!avatarWrap) return false;
  let onlineDot = avatarWrap.querySelector('.chat-group-online-count');
  const count = Math.max(0, Number(onlineCnt) || 0);
  if (count <= 0) {
    if (onlineDot) onlineDot.remove();
    return true;
  }
  if (!onlineDot) {
    onlineDot = document.createElement('span');
    onlineDot.className = 'chat-group-online-count';
    onlineDot.style.cssText = 'position:absolute;bottom:1px;right:1px;background:#25d366;border:2px solid #111b21;border-radius:999px;min-width:14px;height:14px;display:flex;align-items:center;justify-content:center;font-size:9px;color:#fff;font-weight:700;padding:0 2px;line-height:1;z-index:2;';
    avatarWrap.style.position = 'relative';
    avatarWrap.appendChild(onlineDot);
  }
  onlineDot.title = count + ' online';
  onlineDot.textContent = count > 9 ? '9+' : String(count);
  return true;
}

function _attachChatItemHandlers(btn, c) {
  btn.onclick = (e) => {
    // If user swiped on mobile, we open actions menu instead of opening the chat.
    if (btn.dataset && btn.dataset.swipeSuppress === '1') {
      btn.dataset.swipeSuppress = '';
      e && e.stopPropagation();
      return;
    }
    if (typeof setActiveChatId === 'function') setActiveChatId(c.id, c);
    else state.activeChatId = c.id;
    _msgLoading = false;
    _msgEmptyTs = 0;
    saveActiveChatState();
    renderChats();
    updateChatHeader(c);
    loadMessages();
    loadChatInfo();
    markChatRead();
    mobileShowChat();
    subscribePresence(c.id);
  };
  btn.oncontextmenu = (e) => {
    e.preventDefault();
    if (typeof isViewOnlyMagicLink === 'function' && isViewOnlyMagicLink()) return;
    showChatContextMenu(c, e.clientX, e.clientY);
  };

  // Mobile swipe-left to open chat actions (archive/mute/etc).
  // Uses context menu already implemented in app-overlays.js.
  let startX = 0;
  let startY = 0;
  btn.addEventListener('touchstart', (ev) => {
    if (!ev.touches || !ev.touches[0]) return;
    startX = ev.touches[0].clientX;
    startY = ev.touches[0].clientY;
  }, { passive: true });

  btn.addEventListener('touchend', (ev) => {
    try {
      const t = ev.changedTouches && ev.changedTouches[0];
      if (!t) return;
      const dx = t.clientX - startX;
      const dy = t.clientY - startY;

      // Swipe left with a mostly-horizontal gesture.
      if (dx < -60 && Math.abs(dy) < 80) {
        if (typeof isViewOnlyMagicLink === 'function' && isViewOnlyMagicLink()) return;
        btn.dataset.swipeSuppress = '1';
        // Use swipe end point as menu anchor.
        if (typeof showChatContextMenu === 'function') {
          showChatContextMenu(c, t.clientX, t.clientY);
        }
        // Safety reset in case click fires immediately.
        setTimeout(() => { if (btn.dataset.swipeSuppress === '1') btn.dataset.swipeSuppress = ''; }, 750);
      }
    } catch { /* ignore */ }
  }, { passive: true });
}

// Legacy alias kept for any direct callers
function _renderChatList(container) {
  _reconcileChatList(container);
}
