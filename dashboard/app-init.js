document.addEventListener('DOMContentLoaded', async () => {
  // Register PWA service worker (P3-PWA-2)
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/sw.js').then(reg => {
      window._swRegistration = reg;
    }).catch(() => {});

    // Handle SW postMessage â€” OPEN_CHAT from notification click
    navigator.serviceWorker.addEventListener('message', e => {
      const { type, chatId, sessionId } = e.data || {};
      if (type === 'OPEN_CHAT' && chatId) {
        if (sessionId && state.activeSessionId !== sessionId) state.activeSessionId = sessionId;
        if (typeof openChat === 'function') openChat(chatId);
      }
    });
  }

  // Clear PWA badge when user is viewing the app
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      if (navigator.clearAppBadge) navigator.clearAppBadge().catch(() => {});
      state._badgeCount = 0;
    }
  });

  // PWA install prompt â€” only suppress the browser banner when a custom install surface is available
  window._storedPwaInstallPrompt = null;
  window._syncPwaInstallUi = () => {
    const btn = document.getElementById('railInstallBtn');
    if (!btn) return;
    const dismissed = !!sessionStorage.getItem('pwa-prompt-dismissed');
    btn.style.display = window._storedPwaInstallPrompt && !dismissed ? '' : 'none';
  };
  window._promptStoredPwaInstall = async () => {
    if (!window._storedPwaInstallPrompt) return false;
    const promptEvent = window._storedPwaInstallPrompt;
    promptEvent.prompt();
    try {
      await promptEvent.userChoice;
    } catch {}
    window._storedPwaInstallPrompt = null;
    window._syncPwaInstallUi?.();
    return true;
  };
  window.addEventListener('appinstalled', () => {
    window._storedPwaInstallPrompt = null;
    window._syncPwaInstallUi?.();
    if (typeof showToast === 'function') showToast('App installed!');
  });
  window.addEventListener('beforeinstallprompt', e => {
    const dismissed = !!sessionStorage.getItem('pwa-prompt-dismissed');
    const shouldShowBanner = window.innerWidth <= 768 && !dismissed;
    const shouldShowRailButton = !!document.getElementById('railInstallBtn') && !dismissed;
    if (!shouldShowBanner && !shouldShowRailButton) return;
    e.preventDefault();
    window._storedPwaInstallPrompt = e;
    window._syncPwaInstallUi?.();
    if (shouldShowBanner && !document.getElementById('pwaInstallBanner')) {
      const banner = document.createElement('div');
      banner.id = 'pwaInstallBanner';
      banner.style.cssText = 'position:fixed;top:0;left:0;right:0;z-index:99999;background:linear-gradient(135deg,#0a1929,#1a2f3f);border-bottom:1px solid rgba(0,168,132,0.3);padding:10px 14px;display:flex;align-items:center;gap:10px;box-shadow:0 4px 20px rgba(0,0,0,0.5);';
      banner.innerHTML = '<div style="width:36px;height:36px;border-radius:10px;background:#00a884;display:flex;align-items:center;justify-content:center;flex-shrink:0;"><i class="bi bi-phone-fill" style="font-size:18px;color:#fff;"></i></div><div style="flex:1;min-width:0;"><div style="font-weight:700;color:#fff;font-size:13px;">Install WhatsApi</div><div style="color:rgba(255,255,255,0.6);font-size:11px;">Add to home screen for quick access</div></div>';
      const installBtn = document.createElement('button');
      installBtn.type = 'button';
      installBtn.textContent = 'Install';
      installBtn.style.cssText = 'background:#00a884;border:none;color:#fff;border-radius:20px;padding:7px 16px;font-size:12px;font-weight:600;cursor:pointer;flex-shrink:0;';
      installBtn.onclick = async () => {
        const prompted = await window._promptStoredPwaInstall?.();
        if (!prompted) return;
        banner.remove();
        sessionStorage.setItem('pwa-prompt-dismissed', '1');
        window._syncPwaInstallUi?.();
      };
      const dismissBtn = document.createElement('button');
      dismissBtn.type = 'button';
      dismissBtn.innerHTML = '<i class="bi bi-x-lg"></i>';
      dismissBtn.style.cssText = 'background:none;border:none;color:rgba(255,255,255,0.5);font-size:14px;cursor:pointer;padding:4px;flex-shrink:0;line-height:1;';
      dismissBtn.onclick = () => {
        banner.remove();
        sessionStorage.setItem('pwa-prompt-dismissed', '1');
        window._syncPwaInstallUi?.();
      };
      banner.appendChild(installBtn);
      banner.appendChild(dismissBtn);
      document.body.appendChild(banner);
    }
  });

  // Deep link: /?session=sessionId&screen=screen&overlay=overlay&chat=chatId
  // On /app/instance/:id the instance id rides in the PATH
  // (window.INSTANCE_SESSION_ID) instead of the query — one URL per instance.
  const _dlParams = new URLSearchParams(window.location.search);
  const _dlChat = _dlParams.get('chat');
  const _deviceSessionId = (!window.MAGIC_MODE && !window.UTOKEN_MODE)
    ? String(window.INSTANCE_SESSION_ID || window.DEVICE_SESSION_ID || '').trim()
    : '';
  const _dlSession = _dlParams.get('session') || (_deviceSessionId || null);
  // /app/instance?pair=1 — "connect another number": opens the pairing
  // modal (QR | pair code) once sessions have loaded.
  if (!window.MAGIC_MODE && !window.UTOKEN_MODE && _dlParams.get('pair') === '1') {
    window._pendingPairRequest = true;
  }
  _dlParams.delete('pair');
  try { if (window._pendingPairRequest) history.replaceState({}, '', window.location.pathname); } catch {}
  const _dlScreen = _dlParams.get('screen');
  const _dlOverlay = _dlParams.get('overlay');
  const _requestedScreen = typeof normalizeDashboardScreen === 'function' ? normalizeDashboardScreen(_dlScreen) : (_dlScreen || 'chats');
  const _magicForcesChats = typeof isGroupScopedMagicLink === 'function' && isGroupScopedMagicLink();
  const _allowsScreenChat = _requestedScreen === 'channels' || _requestedScreen === 'status' || _requestedScreen === 'communities';
  const _nonChatScreen = !_magicForcesChats && !!(_dlScreen && _requestedScreen !== 'chats' && !_allowsScreenChat);
  const _hasChatDeepLink = !!(_dlChat && !_nonChatScreen);
  const _magicScopedChat = (
    window.MAGIC_MODE
    && !_nonChatScreen
    && ['group', 'community', 'channel'].includes(
      typeof normalizeMagicResourceType === 'function'
        ? normalizeMagicResourceType()
        : String(window.MAGIC_RESOURCE_TYPE || '').trim().toLowerCase()
    )
  )
    ? (window.MAGIC_RESOURCE_ID || null)
    : null;
  const _effectiveChat = _magicScopedChat || _dlChat || null;
  const _effectiveSession = _dlSession || window.MAGIC_SESSION_ID || null;
  if (_effectiveChat || _effectiveSession) {
    window._pendingDeepLink = {
      chatId: _nonChatScreen ? null : _effectiveChat,
      sessionId: _effectiveSession,
    };
    window._explicitSessionDeepLinkId = _effectiveSession || null;
    window._deepLinkPending = _hasChatDeepLink || !!_magicScopedChat || !!_effectiveSession; // prevents localStorage restore from overwriting URL-based state
  }
  if ((_dlScreen || _dlOverlay) && !_magicForcesChats) {
    window._pendingViewState = { screen: _dlScreen || null, overlay: _dlOverlay || null };
  }

  initAuth();
  initMain();

  const _loadingScreen = document.getElementById('appLoadingScreen');
  const _authSection = document.getElementById('authSection');

  function _setAppLoadingVisible(visible) {
    if (_loadingScreen) _loadingScreen.classList.toggle('d-none', !visible);
    if (visible && _authSection) _authSection.classList.add('d-none');
  }
  window._setAppLoadingVisible = _setAppLoadingVisible;

  function _setAppLoadingState({
    stage = 'startup',
    kicker = 'Secure startup',
    title = 'Checking your workspace',
    detail = 'Restoring your login, instances, and device state.',
    hint = 'Keep your phone online to finish setup faster.',
  } = {}) {
    if (!_loadingScreen) return;
    _loadingScreen.dataset.stage = String(stage || 'startup').trim() || 'startup';
    const kickerEl = document.getElementById('appLoadingKicker');
    const titleEl = document.getElementById('appLoadingTitle');
    const detailEl = document.getElementById('appLoadingDetail');
    const hintEl = document.getElementById('appLoadingHint');
    if (kickerEl) kickerEl.textContent = kicker;
    if (titleEl) titleEl.textContent = title;
    if (detailEl) detailEl.textContent = detail;
    if (hintEl) hintEl.textContent = hint;
  }
  window._setAppLoadingState = _setAppLoadingState;
  _setAppLoadingState();

  function _showAuth() {
    _setAppLoadingVisible(false);
    if (_authSection) _authSection.classList.remove('d-none');
  }

  // Helper: populate state.user from a server data object
  function _applyUserData(data) {
    state.user = {
      id: data.id || null,
      username: data.username,
      name: data.name || null,
      email: data.email || null,
      phone: data.phone || null,
      avatar: data.avatar || null,
      role: data.role,
      loginToken: data.loginToken || null,
      source: data.source || 'password',
      isAdmin: !!data.isAdmin,
      isSuperAdmin: !!data.isSuperAdmin,
      isModerator: !!data.isModerator,
      plan: data.plan || null,
      planName: data.planName || null,
      sessionLimit: data.sessionLimit == null ? undefined : data.sessionLimit,
      package: data.package || null,
      canCreateMagicLinks: data.canCreateMagicLinks == null ? undefined : !!data.canCreateMagicLinks,
      canManageLinks: data.canManageLinks == null ? undefined : !!data.canManageLinks,
      features: data.features || { ui: true, api: true, automation: true },
    };
  }
  window.applyLoginUser = _applyUserData;

  // Type 1: User-level magic link (?utoken) â€” frontend exchanges it for a login token.
  if (window.UTOKEN_MODE && window.UTOKEN) {
    window.history.replaceState({}, '', window.location.pathname);
    try {
      const r = await fetch('/api/auth/link', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: window.UTOKEN }),
      });
      const d = await r.json();
      if (d.success) {
        _setAppLoadingState({
          stage: 'auth',
          kicker: 'Magic link',
          title: 'Verifying your secure link',
          detail: 'Checking the token and preparing your workspace.',
          hint: 'This link grants access only to the session scope you received.',
        });
        _applyUserData({ ...d.data, source: 'user_magic_link' });
        state.user._magicLink = true;
        _setAppLoadingVisible(true);
        onLoggedIn();
        return;
      }
      showToast(d.message || 'Link expired', 4000, 'error');
      _showAuth();
    } catch { _showAuth(); }
    return;
  }

  // Type 2: session-scoped read-only magic link (?token) â€” no user account, single-session view
  if (window.MAGIC_MODE && window.MAGIC_TOKEN && window.MAGIC_SESSION_ID) {
    _setAppLoadingState({
      stage: 'workspace',
      kicker: 'Shared workspace',
      title: 'Opening shared instance',
      detail: 'Preparing the scoped instance view for this link.',
      hint: 'Access is limited to the instance and resources shared with this link.',
    });
    state.user = {
      id: null,
      username: 'magic-link',
      name: window.MAGIC_LABEL || 'Magic Link',
      role: window.MAGIC_ROLE || 'viewer',
      scopedSessionId: window.MAGIC_SESSION_ID,
      magicToken: window.MAGIC_TOKEN,
      magicResourceType: window.MAGIC_RESOURCE_TYPE || null,
      magicResourceId: window.MAGIC_RESOURCE_ID || null,
      source: 'session_magic_link',
      _magicLink: true,
    };
    state.activeSessionId = window.MAGIC_SESSION_ID;
    _setAppLoadingVisible(true);
    onLoggedIn();
    return;
  }

  // Type 3: session-scoped one-time link (?stoken) â€” no persistent login storage for these
  const urlParams = new URLSearchParams(window.location.search);
  const stokenVal = urlParams.get('stoken');
  if (stokenVal) {
    window.history.replaceState({}, '', window.location.pathname);
    try {
      const r = await fetch('/api/sessions/link', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: stokenVal }),
      });
      const d = await r.json();
      if (d.success) {
        _setAppLoadingState({
          stage: 'auth',
          kicker: 'One-time link',
          title: 'Redeeming secure access',
          detail: 'Checking the one-time token and loading the linked instance.',
          hint: 'This access expires according to the link rules set by the owner.',
        });
        state.user = {
          username: d.data.username,
          name: d.data.name || null,
          role: d.data.role,
          scopedSessionId: d.data.scopedSessionId || null,
          magicToken: d.data.magicToken || stokenVal,
          source: 'stoken_magic_link',
          _magicLink: true,
        };
        window.MAGIC_MODE = true;
        window.MAGIC_TOKEN = d.data.magicToken || stokenVal;
        window.MAGIC_SESSION_ID = d.data.scopedSessionId || null;
        window.MAGIC_LABEL = d.data.magicLabel || d.data.name || d.data.scopedSessionId || 'Magic Link';
        window.MAGIC_ROLE = d.data.role || 'viewer';
        window.MAGIC_RESOURCE_TYPE = null;
        window.MAGIC_RESOURCE_ID = null;
        if (d.data.scopedSessionId) state.activeSessionId = d.data.scopedSessionId;
        _setAppLoadingVisible(true);
        onLoggedIn();
        return;
      }
      showToast(d.message || 'Link expired', 4000, 'error');
    } catch {}
    _showAuth();
    return;
  }

  // Normal session restore â€” prefer persisted login token.
  const persistedUser = typeof _readPersistedAuthUser === 'function' ? _readPersistedAuthUser() : null;
  if (persistedUser?.loginToken) {
    state.user = persistedUser;
    try {
      _setAppLoadingState({
        stage: 'auth',
        kicker: 'Session restore',
        title: 'Restoring your login',
        detail: 'Checking the saved login token and fetching your accessible sessions.',
        hint: 'If your phone is already linked, your last session will open automatically.',
      });
      const res = await apiFetch('/api/me');
      if (res.ok) {
        const data = await res.json();
        if (data.success) {
          _applyUserData(data.data);
          if (typeof _persistAuthUser === 'function') _persistAuthUser(state.user, { persistent: !state.user?._magicLink });
          _setAppLoadingVisible(true);
          onLoggedIn();
          return;
        }
      }
    } catch {}
    if (typeof _clearPersistedAuthUser === 'function') _clearPersistedAuthUser();
    state.user = null;
  }

  try {
    _setAppLoadingState({
      stage: 'auth',
      kicker: 'Sign in check',
      title: 'Looking for an active login',
      detail: 'Checking whether this browser already has a valid WhatsApi session.',
      hint: 'If not, you will land on the sign-in screen next.',
    });
    const res = await fetch('/api/me');
    if (res.ok) {
      const data = await res.json();
      if (data.success) {
        _applyUserData(data.data);
        if (typeof _persistAuthUser === 'function') _persistAuthUser(state.user, { persistent: !state.user?._magicLink });
        _setAppLoadingVisible(true);
        onLoggedIn();
        return;
      }
    }
  } catch {
    // Network error on startup â€” show auth.
  }
  _showAuth();
});

let _sessionHeartbeatTimer = null;
let _sessionHeartbeatVisibilityBound = false;
let _sessionHeartbeatLastAt = 0;
let _sessionHeartbeatPending = null;
let _sessionHeartbeatLastSessionId = null;
const SESSION_HEARTBEAT_MIN_INTERVAL_MS = Math.max(Number(window.WHATSAPI_SESSION_HEARTBEAT_MIN_INTERVAL_MS || 2 * 60 * 1000) || (2 * 60 * 1000), 30000);
const SESSION_HEARTBEAT_INTERVAL_MS = Math.max(Number(window.WHATSAPI_SESSION_HEARTBEAT_INTERVAL_MS || 5 * 60 * 1000) || (5 * 60 * 1000), SESSION_HEARTBEAT_MIN_INTERVAL_MS);

async function _touchActiveSessionHeartbeat() {
  try {
    if (!state?.user) return;
    if (document.visibilityState === 'hidden') return;
    const sessionId = String(
      state.activeSessionId
      || state.user?.scopedSessionId
      || window.MAGIC_SESSION_ID
      || ''
    ).trim();
    if (!sessionId) return;
    const now = Date.now();
    if (
      _sessionHeartbeatPending
      && _sessionHeartbeatLastSessionId === sessionId
    ) {
      return _sessionHeartbeatPending;
    }
    if (
      _sessionHeartbeatLastSessionId === sessionId
      && now - _sessionHeartbeatLastAt < SESSION_HEARTBEAT_MIN_INTERVAL_MS
    ) {
      return;
    }
    _sessionHeartbeatLastSessionId = sessionId;
    _sessionHeartbeatLastAt = now;
    _sessionHeartbeatPending = apiFetch(`/api/sessions/${encodeURIComponent(sessionId)}/heartbeat`, {
      method: 'PATCH',
    }).finally(() => {
      _sessionHeartbeatPending = null;
    });
    await _sessionHeartbeatPending;
  } catch {}
}

window._touchActiveSessionHeartbeat = _touchActiveSessionHeartbeat;

function _ensureSessionHeartbeatLoop() {
  if (_sessionHeartbeatTimer) return;
  _sessionHeartbeatTimer = setInterval(() => {
    _touchActiveSessionHeartbeat();
  }, SESSION_HEARTBEAT_INTERVAL_MS);
  if (!_sessionHeartbeatVisibilityBound) {
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') _touchActiveSessionHeartbeat();
    });
    _sessionHeartbeatVisibilityBound = true;
  }
}


function initMain() {
  const isMagic = !!window.MAGIC_MODE;
  const magicRole = String(window.MAGIC_ROLE || state.user?.role || 'viewer').trim().toLowerCase();
  const canComposeInMagic = isMagic && ['user', 'participant', 'manager', 'group_operator', 'admin'].includes(magicRole);
  const allowCompose = !isMagic || canComposeInMagic;
  // btnNewSession / btnReloadSessions removed from sidebar; session management via picker popup
  const applyMagicScopedLayout = () => {
    const waLayout = document.querySelector('.wa-layout');
    if (!waLayout) return;
    const groupScopedMagic = !!window.MAGIC_MODE && String(window.MAGIC_RESOURCE_TYPE || '').trim() === 'group';
    waLayout.classList.toggle('magic-group-focus', groupScopedMagic);
  };
  window.applyMagicScopedLayout = applyMagicScopedLayout;
  const msgInput = document.getElementById('messageInput');
  const sendBtn = document.getElementById('btnSendMessage');
  applyMagicScopedLayout();
  _ensureSessionHeartbeatLoop();
  _touchActiveSessionHeartbeat();
  if (isMagic) {
    const composeBar = document.querySelector('.message-input-bar');
    if (composeBar) composeBar.style.display = allowCompose ? '' : 'none';
    if (msgInput) {
      msgInput.disabled = !allowCompose;
      msgInput.placeholder = allowCompose ? 'Type a message' : 'View only';
    }
    if (sendBtn) sendBtn.disabled = !allowCompose;
    // Hide rail items that require authentication / full access
    ['btnApiExplorer', 'btnUserSettings', 'btnLogs', 'btnNewGroup'].forEach(id => {
      const el = document.getElementById(id);
      if (el) { const parent = el.closest('[data-rail-item]') || el.closest('li') || el; parent.style.display = 'none'; }
    });
    // Show magic label in sidebar/header
    // (#activeSessionLabel / #sidebarSessionName do not exist in the markup;
    // #sidebarUser is the element the working magic-link flow at
    // app-sessions.js uses for the scoped label.)
    const labelEl = document.getElementById('activeSessionLabel')
      || document.getElementById('sidebarSessionName')
      || document.getElementById('sidebarUser');
    if (labelEl && window.MAGIC_LABEL) labelEl.textContent = window.MAGIC_LABEL;
  }

  if (allowCompose) {
    if (typeof initComposeSendModeMenu === 'function') initComposeSendModeMenu();
    document.getElementById('btnSendMessage').addEventListener('click', sendMessage);
    document
      .getElementById('messageInput')
      .addEventListener('keydown', (e) => {
        handleTypingKeydown();
        if (e.key === 'Enter' && !e.shiftKey && getPref('send_on_enter', true)) {
          e.preventDefault();
          sendMessage();
        }
      });
    const _msgInput = document.getElementById('messageInput');
    _msgInput.addEventListener('input', handleTypingInput);
    // Auto-grow textarea capped at 4 lines
    _msgInput.addEventListener('input', () => {
      _msgInput.style.height = 'auto';
      const lineH = parseInt(getComputedStyle(_msgInput).lineHeight) || 20;
      _msgInput.style.height = Math.min(_msgInput.scrollHeight, lineH * 4) + 'px';
    });
  }
  const chatSearchEl = document.getElementById('chatSearch');
  const btnClearSearch = document.getElementById('btnClearSearch');
  let searchDebounce = null;
  chatSearchEl.addEventListener('input', () => {
    clearTimeout(searchDebounce);
    if (btnClearSearch) btnClearSearch.style.display = chatSearchEl.value ? '' : 'none';
    searchDebounce = setTimeout(loadChats, 350);
  });
  chatSearchEl.addEventListener('blur', loadChats);
  if (btnClearSearch) {
    btnClearSearch.addEventListener('click', () => {
      chatSearchEl.value = '';
      btnClearSearch.style.display = 'none';
      chatSearchEl.focus();
      loadChats();
    });
  }

const btnNewGroup = document.getElementById('btnNewGroup');
  if (btnNewGroup) {
    btnNewGroup.addEventListener('click', createNewGroupPrompt);
  }

  const filterTabs = document.getElementById('chatFilterTabs') || document.querySelector('.sidebar-tabs');

  function setFilter(filter) {
    state.chatFilter = filter;
    document.querySelectorAll('.sidebar-tab[data-chat-filter], .sidebar-list-dropdown-item[data-chat-filter]').forEach((el) => {
      el.classList.toggle('active', el.dataset.chatFilter === filter);
    });
    const dropdownItems = [...document.querySelectorAll('.sidebar-list-dropdown-item[data-chat-filter]')];
    const activeInDropdown = dropdownItems.some((el) => el.dataset.chatFilter === filter);
    document.querySelectorAll('[data-chat-list-dropdown]').forEach((el) => {
      el.classList.toggle('active', activeInDropdown);
    });
    loadChats();
  }

  if (filterTabs) {
    if (typeof renderChatFilterTabs === 'function') renderChatFilterTabs();
    filterTabs.addEventListener('click', (event) => {
      const historySyncBtn = event.target.closest('[data-chat-history-sync]');
      if (historySyncBtn) {
        event.preventDefault();
        event.stopPropagation();
        if (!historySyncBtn.disabled && typeof requestOlderMessageHistoryManually === 'function') {
          requestOlderMessageHistoryManually();
        }
        return;
      }
      const dropdownToggle = event.target.closest('[data-chat-list-dropdown]');
      if (dropdownToggle) {
        event.stopPropagation();
        const wrap = dropdownToggle.closest('.sidebar-list-dropdown-wrap');
        const menu = wrap?.querySelector('.sidebar-list-dropdown-menu');
        const willOpen = !wrap?.classList.contains('open');
        document.querySelectorAll('.sidebar-list-dropdown-wrap.open').forEach((el) => el.classList.remove('open'));
        if (wrap && menu && willOpen) {
          const rect = dropdownToggle.getBoundingClientRect();
          wrap.classList.add('open');
          menu.style.top = `${rect.bottom + 6}px`;
          menu.style.left = `${Math.max(8, Math.min(rect.left, window.innerWidth - 228))}px`;
        }
        return;
      }
      const menuItem = event.target.closest('.sidebar-list-dropdown-item[data-chat-filter]');
      if (menuItem) {
        document.querySelectorAll('.sidebar-list-dropdown-wrap.open').forEach((el) => el.classList.remove('open'));
        setFilter(menuItem.dataset.chatFilter);
        return;
      }
      const tab = event.target.closest('.sidebar-tab[data-chat-filter]');
      if (tab) setFilter(tab.dataset.chatFilter);
    });
    document.addEventListener('click', (event) => {
      if (!event.target.closest('.sidebar-list-dropdown-wrap')) {
        document.querySelectorAll('.sidebar-list-dropdown-wrap.open').forEach((el) => el.classList.remove('open'));
      }
    });
    window.addEventListener('resize', () => {
      if (typeof scheduleChatFilterTabsRender === 'function') scheduleChatFilterTabsRender();
    });
    if ('ResizeObserver' in window && typeof scheduleChatFilterTabsRender === 'function') {
      const filterResizeObserver = new ResizeObserver(() => scheduleChatFilterTabsRender());
      filterResizeObserver.observe(filterTabs);
      window._chatFilterTabsResizeObserver = filterResizeObserver;
    }
  }

  // Attach popup toggle
  const btnAttach = document.getElementById('btnAttachmentMenu');
  const attachPopup = document.getElementById('attachPopup');
  if (btnAttach && attachPopup) {
    // Use fixed positioning so popup is never clipped by parent overflow:hidden
    attachPopup.style.position = 'fixed';
    btnAttach.addEventListener('click', (e) => {
      e.stopPropagation();
      const open = attachPopup.style.display !== 'none';
      if (open) {
        attachPopup.style.display = 'none';
      } else {
        if (typeof updateComposeAttachmentOptions === 'function') updateComposeAttachmentOptions();
        const r = btnAttach.getBoundingClientRect();
        const popupW = 248;
        // Left-align popup with the button, clamped to viewport
        let left = r.left;
        if (left + popupW > window.innerWidth - 8) left = window.innerWidth - popupW - 8;
        if (left < 8) left = 8;
        attachPopup.style.left = left + 'px';
        attachPopup.style.bottom = (window.innerHeight - r.top + 10) + 'px';
        attachPopup.style.top = '';
        attachPopup.style.transform = 'none';
        attachPopup.style.display = 'flex';
      }
    });
    // Close on any attach popup item click
    attachPopup.addEventListener('click', () => { attachPopup.style.display = 'none'; });
    // Close on outside click
    document.addEventListener('click', (e) => {
      if (attachPopup.style.display !== 'none' && !attachPopup.contains(e.target) && e.target !== btnAttach) {
        attachPopup.style.display = 'none';
      }
    });
  }

  if (!isMagic) {
    const sendPollBtn = document.getElementById('actionSendPoll');
    if (sendPollBtn) sendPollBtn.addEventListener('click', sendPollPrompt);
    const sendContactBtn = document.getElementById('actionSendContact');
    if (sendContactBtn) sendContactBtn.addEventListener('click', sendContactPrompt);
    const sendEventBtn = document.getElementById('actionSendEvent');
    if (sendEventBtn) sendEventBtn.addEventListener('click', openCreateEventOverlay);

    // Local file upload buttons
    const uploadPhotoBtn = document.getElementById('actionUploadPhoto');
    const cameraBtn = document.getElementById('actionOpenCamera');
    const uploadAudioBtn = document.getElementById('actionUploadAudio');
    const uploadDocBtn = document.getElementById('actionUploadDocument');
    const newStickerBtn = document.getElementById('actionNewSticker');
    const fileInputPhoto = document.getElementById('fileInputPhoto');
    const fileInputCamera = document.getElementById('fileInputCamera');
    const fileInputAudio = document.getElementById('fileInputAudio');
    const fileInputDocument = document.getElementById('fileInputDocument');
    const fileInputSticker = document.getElementById('fileInputSticker');
    if (uploadPhotoBtn && fileInputPhoto) {
      uploadPhotoBtn.addEventListener('click', () => fileInputPhoto.click());
      fileInputPhoto.addEventListener('change', async () => {
        const files = Array.from(fileInputPhoto.files || []);
        fileInputPhoto.value = '';
        if (!files.length) return;
        if (files.length === 1) { uploadFileAndSend(files[0]); return; }
        // Multiple files â€” send sequentially with a small delay
        showToast(`Sending ${files.length} files...`);
        for (const file of files) {
          await uploadFileAndSend(file);
          await new Promise(r => setTimeout(r, 400));
        }
      });
    }
    if (cameraBtn && fileInputCamera) {
      cameraBtn.addEventListener('click', () => fileInputCamera.click());
      fileInputCamera.addEventListener('change', () => {
        const file = fileInputCamera.files[0];
        fileInputCamera.value = '';
        if (file) uploadFileAndSend(file);
      });
    }
    if (uploadAudioBtn && fileInputAudio) {
      uploadAudioBtn.addEventListener('click', () => fileInputAudio.click());
      fileInputAudio.addEventListener('change', () => {
        const file = fileInputAudio.files[0];
        fileInputAudio.value = '';
        if (file) uploadFileAndSend(file);
      });
    }
    if (uploadDocBtn && fileInputDocument) {
      uploadDocBtn.addEventListener('click', () => fileInputDocument.click());
      fileInputDocument.addEventListener('change', () => {
        const file = fileInputDocument.files[0];
        fileInputDocument.value = '';
        if (file) uploadFileAndSend(file);
      });
    }
    if (newStickerBtn && fileInputSticker) {
      newStickerBtn.addEventListener('click', () => fileInputSticker.click());
      fileInputSticker.addEventListener('change', () => {
        const file = fileInputSticker.files[0];
        fileInputSticker.value = '';
        if (file) sendStickerFile(file);
      });
    }
  }

  const cancelReplyBtn = document.getElementById('btnCancelReply');
  if (cancelReplyBtn) {
    cancelReplyBtn.addEventListener('click', () => {
      state.replyToMessage = null;
      updateReplyPreview();
    });
  }

  const emojiBtn = document.getElementById('btnEmoji');
  if (emojiBtn) {
    emojiBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      openEmojiPicker(emojiBtn, (emoji) => {
        const inp = document.getElementById('messageInput');
        if (!inp) return;
        const pos = inp.selectionStart || inp.value.length;
        inp.value = inp.value.slice(0, pos) + emoji + inp.value.slice(pos);
        inp.focus();
        inp.selectionStart = inp.selectionEnd = pos + emoji.length;
        inp.dispatchEvent(new Event('input'));
      });
    });
  }
  const micBtn = document.getElementById('btnMic');
  const sendBtn2 = document.getElementById('btnSendMessage');
  // WhatsApp-style: show mic when input empty, show send when has text
  function _updateSendMicToggle() {
    const hasText = (document.getElementById('messageInput')?.value || '').trim().length > 0;
    const modeWrap = document.querySelector('.compose-send-mode');
    if (micBtn) micBtn.style.display = hasText ? 'none' : '';
    if (sendBtn2) sendBtn2.style.display = hasText ? '' : 'none';
    if (modeWrap) modeWrap.style.display = hasText ? 'flex' : 'none';
  }
  _updateSendMicToggle();
  const msgInp2 = document.getElementById('messageInput');
  if (msgInp2) {
    msgInp2.addEventListener('input', () => {
      // Auto-grow textarea capped at 4 lines
      msgInp2.style.height = 'auto';
      const lh2 = parseInt(getComputedStyle(msgInp2).lineHeight) || 21;
      msgInp2.style.height = Math.min(msgInp2.scrollHeight, lh2 * 4) + 'px';
      _updateSendMicToggle();
    });
  }
  if (micBtn) micBtn.addEventListener('click', startVoiceNote);

  const toggleInfoBtn = document.getElementById('btnToggleInfoPane');
  function _setInfoPaneOpen(open) {
    const pane = document.getElementById('infoPane');
    const backdrop = document.getElementById('infoPaneBackdrop');
    if (!pane) return;
    const qrVisible = !document.getElementById('qrScreen')?.classList.contains('d-none');
    const authVisible = !document.getElementById('authSection')?.classList.contains('d-none');
    if (open && (qrVisible || authVisible || !state.activeChatId)) return;
    // Use drawer-open class for CSS transition (transform-based), keep pane in DOM always
    pane.classList.remove('d-none');
    // Allow one frame before toggling to let CSS transition run
    requestAnimationFrame(() => pane.classList.toggle('drawer-open', !!open));
    if (backdrop) backdrop.classList.toggle('visible', !!open);
    if (toggleInfoBtn) {
      toggleInfoBtn.classList.toggle('active', open);
      toggleInfoBtn.title = open ? 'Hide chat info' : 'Chat info';
    }
    if (typeof saveUserPref === 'function') saveUserPref('info_pane_open', open);
  }
  window._setInfoPaneOpen = _setInfoPaneOpen;
  // Close info pane when backdrop is clicked
  const infoPaneBackdrop = document.getElementById('infoPaneBackdrop');
  if (infoPaneBackdrop) {
    infoPaneBackdrop.addEventListener('click', () => _setInfoPaneOpen(false));
  }
  const btnCloseInfoPane = document.getElementById('btnCloseInfoPane');
  if (btnCloseInfoPane) {
    btnCloseInfoPane.addEventListener('click', () => _setInfoPaneOpen(false));
  }
  // On small screens (drawer mode): clicking the info pane header closes the pane.
  // (The drawer covers 100% width so there's no "outside" area to click â€” the header acts as back.)
  const infoPaneHeader = document.querySelector('#infoPane .info-pane-header');
  if (infoPaneHeader) {
    infoPaneHeader.addEventListener('click', (e) => {
      if (window.innerWidth > 800) return; // large screen â€” side panel, don't close on header click
      // Don't close if user clicked an interactive element inside the header
      if (e.target.closest('button, a, input, [role="button"]')) return;
      _setInfoPaneOpen(false);
    });
  }
  if (toggleInfoBtn) {
    toggleInfoBtn.addEventListener('click', () => {
      if (!document.getElementById('qrScreen')?.classList.contains('d-none')) return;
      if (typeof _chatSearchActive !== 'undefined' && _chatSearchActive && typeof toggleChatSearchBar === 'function') {
        toggleChatSearchBar();
        return;
      }
      const pane = document.getElementById('infoPane');
      if (!pane) return;
      _setInfoPaneOpen(!pane.classList.contains('drawer-open'));
    });
  }
  // Clicking the chat header info area (avatar + title + subtitle) opens the info pane.
  const chatHeaderInfo = document.getElementById('chatHeaderInfo');
  if (chatHeaderInfo) {
    chatHeaderInfo.addEventListener('click', () => {
      if (!document.getElementById('qrScreen')?.classList.contains('d-none')) return;
      if (typeof _chatSearchActive !== 'undefined' && _chatSearchActive && typeof toggleChatSearchBar === 'function') {
        toggleChatSearchBar();
      }
      _setInfoPaneOpen(true);
      if (state.activeChatId && typeof loadChatInfo === 'function') {
        loadChatInfo();
      }
    });
  }
  // Restore info pane open state from pref (applied after login when prefs are loaded)
  window._applyInfoPanePref = function() {
    const open = typeof getPref === 'function' ? getPref('info_pane_open', window.innerWidth >= 901) : false;
    _setInfoPaneOpen(!!open);
  };

  const chatSearchBtn = document.getElementById('btnChatSearch');
  if (chatSearchBtn) {
    chatSearchBtn.addEventListener('click', toggleChatSearchBar);
  }

  const chatMenuBtn = document.getElementById('btnChatMenu');
  if (chatMenuBtn) {
    chatMenuBtn.addEventListener('click', openChatHeaderMenu);
  }

  // New chat button
  const btnNewChat = document.getElementById('btnNewChat');
  if (btnNewChat) btnNewChat.addEventListener('click', openNewChatPopup);

  // Unread filter tab
  const filterUnread = document.getElementById('filterUnread');
  if (filterUnread) filterUnread.addEventListener('click', () => setFilter('unread'));

  // Scroll FAB
  const btnScrollBottom = document.getElementById('btnScrollBottom');
  if (btnScrollBottom) {
    btnScrollBottom.addEventListener('click', () => {
      if (typeof window.scrollToBottom === 'function') window.scrollToBottom();
    });
  }

  // Scroll event on message list -> FAB + load more
  const msgList = document.getElementById('messageList');
  if (msgList) {
    msgList.addEventListener('scroll', () => {
      updateScrollFab();
      // Near top (max scrollTop) -> load older messages
      if (
        !('IntersectionObserver' in window) &&
        msgList.scrollTop >= msgList.scrollHeight - msgList.clientHeight - 80 &&
        !_msgLoadingMore
      ) {
        loadMoreMessages();
      }
    });
  }

  // Mention-chip click delegation â€” open contact profile
  if (msgList) {
    msgList.addEventListener('click', (e) => {
      const chip = e.target.closest('.mention-chip, .system-contact-link');
      if (!chip) return;
      e.stopPropagation();
      if (chip.dataset.mentionKind === 'all') {
        const activeInfo = state.activeChatInfo?.id === state.activeChatId ? state.activeChatInfo : null;
        const activeChat = state.chats.find((chat) => chat.id === state.activeChatId) || {};
        const allParticipants = Array.isArray(activeInfo?.participants) && activeInfo.participants.length
          ? activeInfo.participants
          : (Array.isArray(activeChat.participants) ? activeChat.participants : []);
        const mentionedJids = String(chip.dataset.mentionedJids || '').split(',').map((item) => item.trim()).filter(Boolean);
        const mentionedAliases = new Set();
        mentionedJids.forEach((jid) => {
          if (typeof _collectIdentityAliases === 'function') {
            _collectIdentityAliases(jid).forEach((alias) => mentionedAliases.add(alias));
          }
          const normalized = String(jid || '').trim().replace('@c.us', '@s.whatsapp.net');
          if (normalized) mentionedAliases.add(normalized);
          const phone = typeof _extractIdentityPhone === 'function'
            ? _extractIdentityPhone(jid)
            : normalized.replace(/@.*/, '').replace(/^\+/, '').replace(/\D/g, '');
          if (phone) mentionedAliases.add(phone);
        });
        const participants = mentionedAliases.size
          ? allParticipants.filter((participant) => {
              const aliases = typeof _collectIdentityAliases === 'function'
                ? _collectIdentityAliases(participant)
                : [
                    participant?.jid,
                    participant?.id,
                    participant?.lid,
                    participant?.phone,
                    participant?.pn,
                    participant?.phoneNumber,
                  ].map((item) => String(item || '').trim().replace('@c.us', '@s.whatsapp.net')).filter(Boolean);
              return aliases.some((alias) => mentionedAliases.has(alias));
            })
          : allParticipants;
        if (participants.length && typeof openAllMembersPopup === 'function') {
          openAllMembersPopup({ ...(activeInfo || activeChat), participants });
        } else {
          showToast('No member list available for this mention');
        }
        return;
      }
      const activeChat = state.chats.find((chat) => chat.id === state.activeChatId);
      openContactFromAnywhere(
        { jid: chip.dataset.jid, phone: chip.dataset.phone },
        { preserveChatLayout: !!activeChat?.isGroup }
      );
    });
    msgList.addEventListener('contextmenu', (e) => {
      const chip = e.target.closest('.mention-chip, .system-contact-link');
      if (!chip) return;
      if (typeof isViewOnlyMagicLink === 'function' && isViewOnlyMagicLink()) {
        e.preventDefault();
        return;
      }
      if (chip.dataset.mentionKind === 'all') return;
      const chat = typeof findDirectChatByTargets === 'function'
        ? findDirectChatByTargets(chip.dataset.jid || '', chip.dataset.phone || '')
        : (typeof findDirectChatByTarget === 'function'
          ? findDirectChatByTarget(chip.dataset.jid || chip.dataset.phone || '')
          : null);
      if (!chat || typeof showChatContextMenu !== 'function') return;
      e.preventDefault();
      showChatContextMenu(chat, e.clientX, e.clientY);
    });
  }

  // Sidebar collapse toggle
  const btnToggleSidebar = document.getElementById('btnToggleSidebar');
  const sidebarEl = document.querySelector('aside.sidebar');
  if (btnToggleSidebar && sidebarEl) {
    // Apply saved pref when available (may be deferred until after login)
    window._applySidebarCollapsePref = function() {
      try {
        const collapsed = typeof getPref === 'function' ? getPref('sidebar_collapsed', false) : false;
        sidebarEl.classList.toggle('sidebar-collapsed', !!collapsed);
        btnToggleSidebar.classList.toggle('sidebar-open', !collapsed);
      } catch {}
    };
    btnToggleSidebar.addEventListener('click', () => {
      const isCollapsed = sidebarEl.classList.toggle('sidebar-collapsed');
      btnToggleSidebar.classList.toggle('sidebar-open', !isCollapsed);
      if (typeof saveUserPref === 'function') saveUserPref('sidebar_collapsed', isCollapsed);
    });
  }

  // Rail tab buttons
  ['railChats', 'railStatus', 'railChannels', 'railCommunities', 'railContacts'].forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.addEventListener('click', () => switchRailTab(id));
  });
  [
    ['mobileDockChats', 'railChats'],
    ['mobileDockStatus', 'railStatus'],
    ['mobileDockCommunities', 'railCommunities'],
    ['mobileDockContacts', 'railContacts'],
  ].forEach(([dockId, tabId]) => {
    const el = document.getElementById(dockId);
    if (el) el.addEventListener('click', () => switchRailTab(tabId));
  });

  // Create FAB -> open new chat
  const mobileFab = document.getElementById('mobileDockCreate');
  if (mobileFab) mobileFab.addEventListener('click', () => {
    if (typeof openNewChatPopup === 'function') openNewChatPopup();
  });

  // Avatar dock button -> open user menu
  const mobileAccountBtn = document.getElementById('mobileDockAccount');
  if (mobileAccountBtn) mobileAccountBtn.addEventListener('click', () => openUserMenu());

  // Sync dock avatar with sidebar avatar after login
  window._syncMobileDockAvatar = function() {
    const src = document.getElementById('sidebarAvatar');
    const dst = document.getElementById('mobileDockAvatar');
    if (!dst || !src) return;
    const img = src.querySelector('img');
    if (img) {
      dst.innerHTML = '';
      const i = document.createElement('img');
      i.src = img.src;
      i.style.cssText = 'width:100%;height:100%;object-fit:cover;border-radius:50%;';
      dst.appendChild(i);
    } else {
      dst.textContent = src.textContent || '?';
    }
  };

  window._setMobileDockVisible = function(visible) {
    const dock = document.getElementById('mobileBottomDock');
    if (!dock) return;
    const layout = document.querySelector('.wa-layout');
    const chatVisible = window.innerWidth <= 767 && layout?.classList.contains('mobile-chat-visible');
    const nextVisible = !!visible && !chatVisible;
    dock.classList.toggle('mobile-dock-hidden', !nextVisible);
    layout?.classList.toggle('mobile-dock-visible', nextVisible);
  };
  window._syncMobileChatLayout = function() {
    if (window.innerWidth > 767) return;
    const qrVisible = !document.getElementById('qrScreen')?.classList.contains('d-none');
    const authVisible = !document.getElementById('authSection')?.classList.contains('d-none');
    const chatHeaderHidden = document.querySelector('.chat-header')?.classList.contains('d-none');
    const shouldShowChat = !!state.activeChatId && state.activeScreen === 'chats' && !qrVisible && !authVisible && !chatHeaderHidden;
    if (shouldShowChat && typeof mobileShowChat === 'function') {
      mobileShowChat();
      return;
    }
    document.querySelector('.wa-layout')?.classList.remove('mobile-chat-visible');
    window._setMobileDockVisible?.(!qrVisible && !authVisible);
  };
  // Initialize: dock is visible on load (sidebar view)
  document.querySelector('.wa-layout')?.classList.add('mobile-dock-visible');
  setTimeout(() => window._syncMobileChatLayout?.(), 0);
  window.addEventListener('resize', () => window._syncMobileChatLayout?.());

  // 3-dot mobile menu
  const btnMobileMenu = document.getElementById('btnMobileMenu');
  if (btnMobileMenu) btnMobileMenu.addEventListener('click', (e) => {
    e.stopPropagation();
    const existing = document.getElementById('mobileMenuDropdown');
    if (existing) { existing.remove(); return; }
    const menu = document.createElement('div');
    menu.id = 'mobileMenuDropdown';
    menu.style.cssText = 'position:fixed;z-index:9999;background:var(--bg-2);border:1px solid var(--bg-3);border-radius:12px;box-shadow:0 10px 28px rgba(0,0,0,0.42);min-width:200px;max-width:calc(100vw - 20px);overflow:hidden;overflow-y:auto;max-height:72vh;';
    const groups = [
      {
        title: 'Product',
        items: [
          { icon: 'bi-window-sidebar', label: 'Landing page', fn: () => { window.location.href = '/'; } },
          { icon: 'bi-box-seam', label: 'Packages', fn: () => { window.location.href = '/#package'; } },
          { icon: 'bi-diagram-3', label: 'Logic map', fn: () => { window.location.href = '/#logic'; } },
          { icon: 'bi-circle-half', label: 'Status map', fn: () => { window.location.href = '/#status'; } },
          { icon: 'bi-circle', label: 'Status in app', fn: () => { window.location.href = '/app?screen=status'; } },
          { icon: 'bi-book', label: 'API docs', fn: () => { window.location.href = '/api-docs'; } },
        ],
      },
      {
        title: 'Create',
        items: [
          { icon: 'bi-pencil-square', label: 'New chat', fn: () => openNewChatPopup?.() },
          { icon: 'bi-people-fill', label: 'New group', fn: () => createNewGroupPrompt?.() },
        ],
      },
      {
        title: 'Tools',
        items: [
          { icon: 'bi-grid-1x2', label: 'Dashboard', fn: () => { window.location.href = '/app'; } },
          { icon: 'bi-code-square', label: 'API Explorer', fn: () => { window.location.href = '/app#/api-explorer'; } },
          { icon: 'bi-calendar-check', label: 'Scheduled', fn: () => { window.location.href = '/app#/outbox?tab=scheduled'; } },
          { icon: 'bi-robot', label: 'Automation', fn: () => { window.location.href = '/app#/automations'; } },
        ],
      },
      {
        title: 'Workspace',
        items: [
          { icon: 'bi-broadcast', label: 'Live events', fn: () => { window.location.href = '/app#/logs?tab=live'; } },
          { icon: 'bi-activity', label: 'Logs', fn: () => { window.location.href = '/app#/logs'; } },
          { icon: 'bi-gear', label: 'Settings', fn: () => { window.location.href = '/app#/settings'; } },
        ],
      },
      {
        title: 'Account',
        items: [
          { icon: 'bi-box-arrow-right', label: 'Logout', fn: () => logout(), danger: true },
        ],
      },
    ];

    const features = typeof getUserFeatureFlags === 'function' ? getUserFeatureFlags(state.user) : { ui: true, api: true, automation: true };
    groups.forEach((group, idx) => {
      const groupItems = group.items.filter((item) => {
        if (item.label === 'API Explorer') return !!features.api;
        if (item.label === 'Automation') return !!features.automation;
        return true;
      });
      if (!groupItems.length) return;
      if (idx > 0) {
        const divider = document.createElement('div');
        divider.style.cssText = 'height:1px;background:var(--bg-3);';
        menu.appendChild(divider);
      }
      const title = document.createElement('div');
      title.textContent = group.title;
      title.style.cssText = 'padding:8px 14px 5px;font-size:10px;color:var(--text-2);text-transform:uppercase;letter-spacing:0.08em;';
      menu.appendChild(title);
      groupItems.forEach(({ icon, label, fn, danger }) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.style.cssText = `display:flex;align-items:center;gap:10px;width:100%;padding:10px 14px;background:none;border:none;color:${danger ? '#ef4444' : 'var(--text-1)'};font-size:13px;cursor:pointer;text-align:left;`;
        btn.innerHTML = `<i class="bi ${icon}" style="font-size:16px;width:18px;flex-shrink:0;"></i>${label}`;
        btn.onclick = () => {
          menu.remove();
          if (typeof fn === 'function') fn();
        };
        menu.appendChild(btn);
      });
    });
    document.body.appendChild(menu);
    // Position below/near the trigger button
    const trigRect = btnMobileMenu.getBoundingClientRect();
    const mW = Math.min(228, window.innerWidth - 20);
    let mLeft = trigRect.right - mW;
    if (mLeft < 8) mLeft = 8;
    const mTop = trigRect.bottom + 6;
    menu.style.left = mLeft + 'px';
    menu.style.top = mTop + 'px';
    menu.style.width = mW + 'px';
    setTimeout(() => document.addEventListener('click', () => menu.remove(), { once: true }), 10);
  });

  // QR screen: click the QR box to load/reload when no QR is available
  const qrCodeBox = document.getElementById('qrCodeBox');
  if (qrCodeBox) {
    const handleQrBoxReload = (event) => {
      if (event.type === 'keydown' && !['Enter', ' '].includes(event.key)) return;
      if (qrCodeBox.dataset.reloadable !== '1' || qrCodeBox.dataset.loading === '1') return;
      if (event.type === 'keydown') event.preventDefault();
      loadQrCode();
    };
    qrCodeBox.addEventListener('click', handleQrBoxReload);
    qrCodeBox.addEventListener('keydown', handleQrBoxReload);
  }

  // QR screen: session switcher label
  const qrSessionLabel = document.getElementById('qrSessionLabel');
  if (qrSessionLabel) qrSessionLabel.addEventListener('click', openQrSessionDropdown);

  // Pairing modal: close (X), backdrop click â€” dismissed, not re-opened by QR events.
  const btnQrClose = document.getElementById('btnQrClose');
  if (btnQrClose) btnQrClose.addEventListener('click', () => { closePairingModal(); });
  const qrModalBackdrop = document.getElementById('qrModalBackdrop');
  if (qrModalBackdrop) qrModalBackdrop.addEventListener('click', () => { closePairingModal(); });

  // Pairing modal tabs: QR code | Pair code
  const pairTabPhoneBtn = document.getElementById('pairTabPhone');
  if (pairTabPhoneBtn) pairTabPhoneBtn.addEventListener('click', () => {
    showPairingCodeMode(_qrScreenSessionId || state.activeSessionId);
  });
  const pairTabQrBtn = document.getElementById('pairTabQr');
  if (pairTabQrBtn) pairTabQrBtn.addEventListener('click', () => {
    if (typeof showQrMode === 'function') showQrMode(_qrScreenSessionId || state.activeSessionId);
  });

  // Zero-instance empty state: the connect trigger opens the pairing modal.
  const btnConnectInstance = document.getElementById('btnConnectInstance');
  if (btnConnectInstance) btnConnectInstance.addEventListener('click', () => { startPairing(); });

  // Global keyboard shortcuts
  document.addEventListener('keydown', (e) => {
    // Ignore when typing in an input/textarea
    const tag = document.activeElement?.tagName;
    const inInput = tag === 'INPUT' || tag === 'TEXTAREA' || document.activeElement?.isContentEditable;

    // Ctrl+K â€” focus chat search
    if (e.ctrlKey && e.key === 'k') {
      e.preventDefault();
      const chatSearch = document.getElementById('chatSearch');
      if (chatSearch) { chatSearch.focus(); chatSearch.select(); }
      return;
    }

    // Ctrl+/ â€” focus message input
    if (e.ctrlKey && e.key === '/') {
      e.preventDefault();
      const msgInput = document.getElementById('messageInput');
      if (msgInput) msgInput.focus();
      return;
    }

    // ? â€” show keyboard shortcuts overlay
    if (e.key === '?' && !inInput) {
      e.preventDefault();
      _showKeyboardShortcutsOverlay();
      return;
    }

    // Escape â€” close topmost overlay, or deselect chat
    if (e.key === 'Escape' && !inInput) {
      const pairingModal = document.getElementById('qrScreen');
      if (pairingModal && !pairingModal.classList.contains('d-none')) {
        closePairingModal();
        return;
      }
      const overlays = document.querySelectorAll('.overlay-backdrop, #sessionPickerPopup, #userContextMenu, #chatContextMenu, #newChatPopup, #liveEventsPanel');
      if (overlays.length) {
        overlays[overlays.length - 1].remove();
      } else if (state.activeChatId) {
        // Close info pane drawer if open
        const infoPane = document.getElementById('infoPane');
        if (infoPane && infoPane.classList.contains('drawer-open')) {
          _setInfoPaneOpen(false);
        }
      }
    }
  });
}


function _showKeyboardShortcutsOverlay() {
  const existing = document.getElementById('kbShortcutsOverlay');
  if (existing) { existing.remove(); return; }
  const ov = document.createElement('div');
  ov.id = 'kbShortcutsOverlay';
  ov.style.cssText = 'position:fixed;inset:0;z-index:9999;background:rgba(0,0,0,0.6);display:flex;align-items:center;justify-content:center;';
  ov.onclick = (e) => { if (e.target === ov) ov.remove(); };
  const card = document.createElement('div');
  card.style.cssText = 'background:var(--bg-2);border-radius:12px;padding:20px 24px;min-width:320px;max-width:480px;width:90vw;color:var(--text-1);';
  const shortcuts = [
    ['Ctrl + K', 'Focus chat search'],
    ['Ctrl + /', 'Focus message input'],
    ['Escape', 'Close overlay / deselect chat'],
    ['?', 'Show this help'],
    ['Enter', 'Send message (when enabled)'],
    ['Shift + Enter', 'New line in message'],
  ];
  card.innerHTML = `<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:16px;">
    <span style="font-weight:600;font-size:15px;">Keyboard shortcuts</span>
    <button type="button" id="kbClose" style="background:none;border:none;color:var(--text-2);font-size:20px;cursor:pointer;line-height:1;">&times;</button>
  </div>` +
  shortcuts.map(([key, desc]) =>
    `<div style="display:flex;justify-content:space-between;align-items:center;padding:7px 0;border-bottom:1px solid var(--bg-3);">
      <span style="font-size:13px;color:var(--text-2);">${desc}</span>
      <kbd style="background:var(--bg-0);border:1px solid var(--bg-4);border-radius:4px;padding:2px 8px;font-size:11px;color:var(--text-1);font-family:monospace;">${key}</kbd>
    </div>`
  ).join('');
  card.querySelector('#kbClose').onclick = () => ov.remove();
  ov.appendChild(card);
  document.body.appendChild(ov);
}

// Inject install button into rail on DOMContentLoaded (hidden by default)
document.addEventListener('DOMContentLoaded', () => {
  const railBottom = document.querySelector('.app-rail-bottom');
  if (railBottom && !document.getElementById('railInstallBtn')) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.id = 'railInstallBtn';
    btn.className = 'app-rail-icon';
    btn.title = 'Install App';
    btn.style.display = 'none';
    btn.innerHTML = '<i class="bi bi-download"></i>';
    btn.onclick = () => { window._promptStoredPwaInstall?.(); };
    // Insert before the user avatar button
    const userBtn = document.getElementById('btnUserAvatar');
    if (userBtn) railBottom.insertBefore(btn, userBtn);
    else railBottom.appendChild(btn);
    window._syncPwaInstallUi?.();
  }
});



// â”€â”€ Sidebar resize handle â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
document.addEventListener('DOMContentLoaded', () => {
  const handle = document.getElementById('sidebarResizeHandle');
  const sidebar = document.querySelector('.sidebar');
  if (!handle || !sidebar) return;

  const MIN_W = 240, MAX_W = 520;
  const STORAGE_KEY = 'whatsapi_sidebar_width';

  // Restore saved width
  const saved = parseInt(localStorage.getItem(STORAGE_KEY), 10);
  if (saved >= MIN_W && saved <= MAX_W) sidebar.style.width = saved + 'px';

  let startX = 0, startW = 0, dragging = false;

  handle.addEventListener('mousedown', (e) => {
    e.preventDefault();
    dragging = true;
    startX = e.clientX;
    startW = sidebar.getBoundingClientRect().width;
    handle.classList.add('dragging');
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
    sidebar.style.transition = 'none';
  });

  document.addEventListener('mousemove', (e) => {
    if (!dragging) return;
    const delta = e.clientX - startX;
    const newW = Math.min(MAX_W, Math.max(MIN_W, startW + delta));
    sidebar.style.width = newW + 'px';
  });

  document.addEventListener('mouseup', () => {
    if (!dragging) return;
    dragging = false;
    handle.classList.remove('dragging');
    document.body.style.cursor = '';
    document.body.style.userSelect = '';
    sidebar.style.transition = '';
    const w = sidebar.getBoundingClientRect().width;
    localStorage.setItem(STORAGE_KEY, Math.round(w));
  });
});
