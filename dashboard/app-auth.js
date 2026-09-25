// Auth is token-based: the server returns loginToken and the dashboard persists it locally.
function _persistAuthUser(user, opts = {}) {
  if (!user) return;
  const persistent = opts.persistent !== false;
  const storage = persistent ? localStorage : sessionStorage;
  const otherStorage = persistent ? sessionStorage : localStorage;
  try { otherStorage.removeItem('whatsapi_user'); } catch {}
  try { storage.setItem('whatsapi_user', JSON.stringify(user)); } catch {}
}

function _readPersistedAuthUser() {
  try {
    const localVal = localStorage.getItem('whatsapi_user');
    if (localVal) return JSON.parse(localVal);
  } catch {}
  try {
    const sessionVal = sessionStorage.getItem('whatsapi_user');
    if (sessionVal) return JSON.parse(sessionVal);
  } catch {}
  return null;
}

function _clearPersistedAuthUser() {
  try { sessionStorage.removeItem('whatsapi_user'); } catch {}
  try { localStorage.removeItem('whatsapi_user'); } catch {}
}

async function _clearBrowserSessionClientState(sessionIds = [], { clearAll = false, userId = state.user?.id || null } = {}) {
  const normalizedIds = [...new Set((Array.isArray(sessionIds) ? sessionIds : [sessionIds])
    .map((value) => String(value || '').trim())
    .filter(Boolean))];

  if (typeof window.clearDashboardCache === 'function') {
    if (clearAll) {
      for (const session of Array.isArray(state.sessions) ? state.sessions : []) {
        const sessionId = String(session?.sessionId || '').trim();
        if (!sessionId) continue;
        try { await window.clearDashboardCache(sessionId, { resetActiveView: false }); } catch {}
      }
    } else {
      for (const sessionId of normalizedIds) {
        try { await window.clearDashboardCache(sessionId, { resetActiveView: false }); } catch {}
      }
    }
  } else {
    for (const sessionId of normalizedIds) {
      if (typeof _idbClearSession === 'function') {
        try { await _idbClearSession(sessionId); } catch {}
      }
      if (typeof _clearSessionMemory === 'function') {
        try { _clearSessionMemory(sessionId); } catch {}
      }
      if (typeof invalidateApiResponseCache === 'function') {
        try { await invalidateApiResponseCache({ sessionId }); } catch {}
      }
    }
  }

  const activeStorageKey = userId != null ? `whatsapi_active_${userId}` : '';
  const keysToDelete = [];
  try {
    for (let index = 0; index < localStorage.length; index += 1) {
      const key = localStorage.key(index);
      if (!key) continue;
      if (activeStorageKey && key === activeStorageKey) {
        keysToDelete.push(key);
        continue;
      }
      if (clearAll) {
        if (key.startsWith('whatsapi_starred_') || key.startsWith('whatsapi_wallpaper_')) keysToDelete.push(key);
        continue;
      }
      for (const sessionId of normalizedIds) {
        if (key.startsWith(`whatsapi_starred_${sessionId}_`) || key.startsWith(`whatsapi_wallpaper_${sessionId}_`)) {
          keysToDelete.push(key);
          break;
        }
      }
    }
  } catch {}

  for (const key of keysToDelete) {
    try { localStorage.removeItem(key); } catch {}
  }

  try { delete window._pendingDeepLink; } catch {}
  try { delete window._pendingViewState; } catch {}
  try { delete window._explicitSessionDeepLinkId; } catch {}
  try { window._deepLinkPending = false; } catch {}
  if (typeof _connectedSessions !== 'undefined' && _connectedSessions?.clear) {
    if (clearAll) _connectedSessions.clear();
    else normalizedIds.forEach((sessionId) => _connectedSessions.delete(sessionId));
  }
}

window._clearBrowserSessionClientState = _clearBrowserSessionClientState;

function initAuth() {
  const authCard = document.getElementById('authCard');
  const tabLogin = document.getElementById('tabLogin');
  const tabRegister = document.getElementById('tabRegister');
  const confirmGroup = document.getElementById('confirmPasswordGroup');
  const identifierGroup = document.getElementById('authIdentifierGroup');
  const nameGroup = document.getElementById('registerNameGroup');
  const emailGroup = document.getElementById('registerEmailGroup');
  const phoneGroup = document.getElementById('registerPhoneGroup');
  const form = document.getElementById('authForm');
  const submitBtn = document.getElementById('authSubmit');
  const errorEl = document.getElementById('authError');
  const registrationInviteToken = String(window.REGISTRATION_INVITE_TOKEN || '').trim();

  let mode = 'login';

  function setMode(newMode) {
    mode = newMode;
    const isReg = mode === 'register';
    tabLogin.classList.toggle('active', !isReg);
    tabRegister.classList.toggle('active', isReg);
    authCard?.classList.toggle('auth-card-register', isReg);
    form?.classList.toggle('auth-form-register', isReg);
    confirmGroup.classList.toggle('d-none', !isReg);
    const totpGroup = document.getElementById('totpGroup');
    if (totpGroup) {
      totpGroup.classList.toggle('d-none', true);
      const totpInput = document.getElementById('authTotp');
      if (totpInput) totpInput.value = '';
    }
    identifierGroup?.classList.toggle('d-none', isReg);
    form?.querySelectorAll('.register-field').forEach(el => el.classList.toggle('d-none', !isReg));
    const usernameLabel = document.getElementById('authUsernameLabel');
    if (usernameLabel) usernameLabel.textContent = 'Email or Phone';
    const usernameInput = document.getElementById('authUsername');
    if (usernameInput) {
      usernameInput.placeholder = isReg ? '' : 'Enter your email or phone';
      if (isReg) usernameInput.value = '';
    }
    submitBtn.textContent = isReg ? (registrationInviteToken ? 'Accept Invite' : 'Create Account') : 'Sign In';
    errorEl.classList.add('d-none');
    errorEl.textContent = '';
  }

  tabLogin.addEventListener('click', () => setMode('login'));
  if (registrationInviteToken) {
    tabRegister.textContent = 'Accept Invite';
    tabRegister.addEventListener('click', () => setMode('register'));
  } else {
    tabRegister.classList.add('d-none');
    tabRegister.disabled = true;
    // A tab row with a single "Sign In" tab reads like a duplicate submit
    // button stacked above the form — collapse the row entirely when
    // registration is not reachable (no invite token on this load).
    const authTabsRow = document.getElementById('authTabs');
    if (authTabsRow) authTabsRow.classList.add('d-none');
  }

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const login = document.getElementById('authUsername').value.trim();
    const password = document.getElementById('authPassword').value.trim();
    const confirm = document.getElementById('authPasswordConfirm').value.trim();
    errorEl.classList.add('d-none');
    errorEl.textContent = '';

    if (mode === 'login' && (!login || !password)) {
      errorEl.textContent = 'Email or phone and password are required';
      errorEl.classList.remove('d-none');
      return;
    }
    if (mode === 'register' && password !== confirm) {
      errorEl.textContent = 'Passwords do not match';
      errorEl.classList.remove('d-none');
      return;
    }

    submitBtn.disabled = true;
    submitBtn.textContent = 'Please wait...';

    try {
      if (mode === 'register') {
        const name = document.getElementById('authName')?.value.trim() || null;
        const email = document.getElementById('authEmail')?.value.trim() || null;
        const phone = document.getElementById('authPhone')?.value.trim() || null;
        if (!email && !phone) {
          errorEl.textContent = 'Email or phone is required';
          errorEl.classList.remove('d-none');
          submitBtn.disabled = false;
          submitBtn.textContent = 'Create Account';
          return;
        }
        const resReg = await apiFetch('/api/register', {
          method: 'POST',
          body: JSON.stringify({ password, name, email, phone, inviteToken: registrationInviteToken || undefined }),
        });
        const dataReg = await resReg.json();
        if (!dataReg.success) {
          errorEl.textContent = dataReg.message || 'Registration failed';
          errorEl.classList.remove('d-none');
          submitBtn.disabled = false;
          submitBtn.textContent = mode === 'login' ? 'Sign In' : 'Create Account';
          return;
        }
        // Account pending admin activation â€” show message and stop
        if (dataReg.data?.pending) {
          errorEl.style.color = '#00a884';
          errorEl.style.background = 'rgba(0,168,132,0.08)';
          errorEl.style.border = '1px solid rgba(0,168,132,0.25)';
          errorEl.style.borderRadius = '6px';
          errorEl.style.padding = '8px 12px';
          errorEl.textContent = 'Account created. An admin will activate it shortly. You will be able to log in once approved.';
          errorEl.classList.remove('d-none');
          submitBtn.disabled = false;
          submitBtn.textContent = registrationInviteToken ? 'Accept Invite' : 'Create Account';
          return;
        }
      }

      const loginId = mode === 'register'
        ? (document.getElementById('authEmail')?.value.trim() || document.getElementById('authPhone')?.value.trim() || login)
        : login;
      const totpInput = document.getElementById('authTotp');
      const totpValue = (totpInput && !totpInput.closest('.d-none') ? totpInput.value.trim() : '');
      const res = await apiFetch('/api/login', {
        method: 'POST',
        body: JSON.stringify({ login: loginId, password, totp: totpValue || undefined }),
      });
      const data = await res.json();
      if (!data.success) {
        const totpGroup = document.getElementById('totpGroup');
        if (data.code === 'TOTP_REQUIRED' && totpGroup) {
          // Two-factor challenge: reveal the 2FA field and focus it.
          totpGroup.classList.remove('d-none');
          errorEl.textContent = data.message || 'Enter your 2FA code to continue';
          errorEl.classList.remove('d-none');
          totpInput?.focus();
          submitBtn.disabled = false;
          submitBtn.textContent = mode === 'login' ? 'Sign In' : 'Create Account';
          return;
        }
        if (totpGroup && data.code !== 'TOTP_INVALID') {
          // Non-TOTP failure resets the 2FA field visibility.
          totpGroup.classList.add('d-none');
          if (totpInput) totpInput.value = '';
        }
        errorEl.textContent = data.message || 'Login failed';
        errorEl.classList.remove('d-none');
        submitBtn.disabled = false;
        submitBtn.textContent = mode === 'login' ? 'Sign In' : 'Create Account';
        return;
      }
      const totpGroup = document.getElementById('totpGroup');
      if (totpGroup) {
        totpGroup.classList.add('d-none');
        if (totpInput) totpInput.value = '';
      }

      state.user = {
        id: data.data.id || null,
        username: data.data.username,
        name: data.data.name || null,
        email: data.data.email || null,
        phone: data.data.phone || null,
        avatar: data.data.avatar || null,
        role: data.data.role,
        source: data.data.source,
        loginToken: data.data.loginToken || null,
        isAdmin: !!data.data.isAdmin,
        isSuperAdmin: !!data.data.isSuperAdmin,
        isModerator: !!data.data.isModerator,
        plan: data.data.plan || null,
        planName: data.data.planName || null,
        sessionLimit: data.data.sessionLimit == null ? undefined : data.data.sessionLimit,
        package: data.data.package || null,
        canCreateMagicLinks: data.data.canCreateMagicLinks == null ? undefined : !!data.data.canCreateMagicLinks,
        canManageLinks: data.data.canManageLinks == null ? undefined : !!data.data.canManageLinks,
        features: data.data.features || { ui: true, api: true, automation: true },
      };
      _persistAuthUser(state.user, { persistent: !state.user?._magicLink });
      // Show onboarding agreement for new registrations
      if (mode === 'register') {
        showOnboardingAgreement(() => onLoggedIn());
      } else {
        onLoggedIn();
      }
    } catch (err) {
      errorEl.textContent = err.message || 'Network error';
      errorEl.classList.remove('d-none');
    } finally {
      submitBtn.disabled = false;
      submitBtn.textContent = mode === 'login' ? 'Sign In' : 'Create Account';
    }
  });

  if (registrationInviteToken) {
    setMode('register');
  }
}


function showOnboardingAgreement(onAccept) {
  const ov = document.createElement('div');
  ov.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,0.85);z-index:99999;display:flex;align-items:center;justify-content:center;padding:16px;';
  const card = document.createElement('div');
  card.style.cssText = 'background:var(--bg-2);border-radius:16px;width:540px;max-width:100%;max-height:90vh;display:flex;flex-direction:column;overflow:hidden;box-shadow:0 8px 40px rgba(0,0,0,0.7);';
  const hdr = document.createElement('div');
  hdr.style.cssText = 'padding:24px 24px 16px;border-bottom:1px solid var(--bg-3);flex-shrink:0;';
  hdr.innerHTML = '<div style="font-size:22px;font-weight:700;color:var(--text-1);margin-bottom:6px;">Welcome to WhatsApi</div>' +
    '<div style="font-size:13px;color:var(--text-2);">Please read and accept the terms before you start.</div>';
  const body = document.createElement('div');
  body.style.cssText = 'flex:1;overflow-y:auto;padding:20px 24px;font-size:13px;color:var(--text-2);line-height:1.7;';
  body.innerHTML = `
<p style="color:var(--text-1);font-weight:600;margin-bottom:6px;">Responsible Use Agreement</p>
<p>By using WhatsApi, you acknowledge and agree to the following:</p>

<p style="color:var(--text-1);font-weight:600;margin:14px 0 4px;">1. WhatsApp Terms of Service</p>
<p>You must comply with <a href="https://www.whatsapp.com/legal/terms-of-service" target="_blank" style="color:#00a884;">WhatsApp's Terms of Service</a>. WhatsApi connects to WhatsApp via your personal account. Any misuse that leads to your account being banned is solely your responsibility.</p>

<p style="color:var(--text-1);font-weight:600;margin:14px 0 4px;">2. No Spam or Unsolicited Messaging</p>
<p>You must not use WhatsApi to send spam, bulk promotional messages, or unsolicited communications to individuals who have not consented to receive them. Mass messaging to purchased contact lists is strictly prohibited.</p>

<p style="color:var(--text-1);font-weight:600;margin:14px 0 4px;">3. Privacy &amp; Data Protection</p>
<p>You are solely responsible for the privacy and security of messages and contact data processed through WhatsApi. Ensure compliance with applicable data protection laws (GDPR, CCPA, etc.) in your jurisdiction. Do not store personal data without a lawful basis.</p>

<p style="color:var(--text-1);font-weight:600;margin:14px 0 4px;">4. No Harmful or Illegal Content</p>
<p>You must not use WhatsApi to send harmful, abusive, hateful, defamatory, or illegal content. You must not use it to harass, threaten, or impersonate others.</p>

<p style="color:var(--text-1);font-weight:600;margin:14px 0 4px;">5. Account Security</p>
<p>You are responsible for keeping your WhatsApi credentials secure. API keys are sensitive - do not share them with untrusted parties. WhatsApi stores data locally on your server; you are responsible for server security.</p>

<p style="color:var(--text-1);font-weight:600;margin:14px 0 4px;">6. No Warranty</p>
<p>WhatsApi is provided as-is. The developers make no warranty regarding uptime, data integrity, or fitness for any particular purpose. Use at your own risk.</p>

<p style="color:var(--text-1);font-weight:600;margin:14px 0 4px;">7. WhatsApp Account Risk</p>
<p>Using unofficial WhatsApp clients carries the risk of account suspension or banning by WhatsApp/Meta. The developers of WhatsApi accept no liability for any such consequences.</p>`;

  const footer = document.createElement('div');
  footer.style.cssText = 'padding:16px 24px 20px;border-top:1px solid var(--bg-3);flex-shrink:0;';
  const checkWrap = document.createElement('label');
  checkWrap.style.cssText = 'display:flex;align-items:flex-start;gap:10px;cursor:pointer;margin-bottom:14px;';
  const checkbox = document.createElement('input');
  checkbox.type = 'checkbox';
  checkbox.style.cssText = 'accent-color:#00a884;width:17px;height:17px;flex-shrink:0;margin-top:2px;cursor:pointer;';
  const checkLabel = document.createElement('span');
  checkLabel.style.cssText = 'font-size:13px;color:var(--text-1);line-height:1.5;';
  checkLabel.textContent = 'I have read and agree to the Responsible Use Agreement above. I understand the risks and take full responsibility for my use of WhatsApi.';
  checkWrap.appendChild(checkbox);
  checkWrap.appendChild(checkLabel);
  const acceptBtn = document.createElement('button');
  acceptBtn.type = 'button';
  acceptBtn.style.cssText = 'width:100%;background:#00a884;border:none;color:#111b21;border-radius:10px;padding:12px;font-size:14px;font-weight:700;cursor:pointer;opacity:0.4;pointer-events:none;';
  acceptBtn.textContent = 'Accept & Start Using WhatsApi';
  checkbox.onchange = () => {
    acceptBtn.style.opacity = checkbox.checked ? '1' : '0.4';
    acceptBtn.style.pointerEvents = checkbox.checked ? '' : 'none';
  };
  acceptBtn.onclick = () => {
    ov.remove();
    onAccept();
  };
  footer.appendChild(checkWrap);
  footer.appendChild(acceptBtn);
  card.appendChild(hdr);
  card.appendChild(body);
  card.appendChild(footer);
  ov.appendChild(card);
  document.body.appendChild(ov);
}

function onLoggedIn() {
  // Cookie-based auth: state.user is populated from /api/me or login response.
  // Magic-link sessions use X-Magic-Token and keep auth state in memory only.
  if (!state.user && !window.MAGIC_MODE) {
    return; // nothing to do â€” auth section stays visible
  }

  if (typeof window._setAppLoadingVisible === 'function') {
    window._setAppLoadingVisible(true);
  }
  if (typeof window._setAppLoadingState === 'function') {
    window._setAppLoadingState({
      stage: 'workspace',
      kicker: 'Workspace',
      title: 'Opening your WhatsApi workspace',
      detail: 'Loading sessions, chat shells, and device state for this account.',
      hint: 'Your most recent linked session will appear automatically when it is ready.',
    });
  }

  const authSection = document.getElementById('authSection');
  const mainLayout = document.getElementById('mainLayout');
  const sidebarUser = document.getElementById('sidebarUser');
  const sidebarRole = document.getElementById('sidebarRole');
  const btnSessionManager = document.getElementById('btnSessionManager');
  const btnApiExplorer = document.getElementById('btnApiExplorer');

  authSection.classList.add('d-none');
  mainLayout.classList.add('d-none');

  if (sidebarRole) sidebarRole.textContent = state.user.role;

  // Set rail user avatar â€” profile pic if available, else initial
  const railAvatarEl = document.getElementById('railAvatarEl');
  const displayName = state.user.name || state.user.email || state.user.phone || state.user.username || '?';
  if (railAvatarEl) {
    railAvatarEl.textContent = getInitial(displayName);
    if (state.user.avatar) {
      const img = document.createElement('img');
      img.src = state.user.avatar;
      img.style.cssText = 'width:100%;height:100%;object-fit:cover;border-radius:50%;';
      img.onerror = () => img.remove();
      railAvatarEl.textContent = '';
      railAvatarEl.appendChild(img);
    }
  }
  // sidebarUser is updated by renderSessions() to show the WA phone number of the active session
  // Sync mobile dock avatar
  setTimeout(() => window._syncMobileDockAvatar?.(), 100);

  // Initialize identifier label for login mode
  const _usernameLabel = document.getElementById('authUsernameLabel');
  if (_usernameLabel) _usernameLabel.textContent = 'Email or Phone';

  // Wire rail user avatar -> account context menu
  const btnUserAvatar = document.getElementById('btnUserAvatar');
  if (btnUserAvatar) btnUserAvatar.addEventListener('click', openUserMenu);

  // Pending user badge for admins
  if (typeof isDashboardSuperAdminRole === 'function' ? isDashboardSuperAdminRole(state.user?.role) : state.user?.role === 'super_admin') refreshPendingBadge();

  // Wire sidebar user card -> session picker (anchored to sidebar card)
  const sidebarUserCardEl = document.getElementById('sidebarUserCard');
  if (sidebarUserCardEl) sidebarUserCardEl.addEventListener('click', () => openSessionPickerPopup('sidebarUserCard'));
  const sessionPickerAllowed = typeof canOpenSessionPicker === 'function' ? canOpenSessionPicker() : !window.MAGIC_MODE;
  if (sidebarUserCardEl && !sessionPickerAllowed) {
    sidebarUserCardEl.style.cursor = 'default';
    sidebarUserCardEl.title = 'Only the session owner can manage sessions';
  }

  // Mobile back button
  const backBtn = document.getElementById('chatHeaderBack');
  if (backBtn) backBtn.addEventListener('click', mobileShowSidebar);

  // Rail session icon -> session picker dropdown (anchored to rail button)
  if (btnSessionManager) btnSessionManager.onclick = () => openSessionPickerPopup('btnSessionManager');
  if (btnSessionManager && !sessionPickerAllowed) btnSessionManager.style.display = 'none';
  // Tools, logs and automation moved to the dashboard console (/app) — the
  // rail no longer carries those icons; the console lives in the avatar menu.

  // Magic link mode â€” lock UI to a single session
  if (window.MAGIC_MODE && window.MAGIC_SESSION_ID) {
    state.activeSessionId = window.MAGIC_SESSION_ID;
    // Hide admin/user controls
    ['btnUserAvatar'].forEach(id => {
      const el = document.getElementById(id);
      if (el) el.style.display = 'none';
    });
    // Block sidebar user card from opening session picker
    if (sidebarUserCardEl) sidebarUserCardEl.onclick = (e) => e.stopPropagation();
    // Show session label in sidebar
    const sidebarUserEl = document.getElementById('sidebarUser');
    if (sidebarUserEl) sidebarUserEl.textContent = window.MAGIC_LABEL || window.MAGIC_SESSION_ID;
  }

  const featureFlags = typeof getUserFeatureFlags === 'function'
    ? getUserFeatureFlags(state.user)
    : { ui: true, api: true, automation: true };

  if (!window.MAGIC_MODE && !featureFlags.ui) {
    if (!featureFlags.api) {
      mainLayout.classList.remove('d-none');
      mainLayout.innerHTML = '<div style="height:100%;display:flex;align-items:center;justify-content:center;color:var(--text-2);font-size:13px;">No dashboard features are enabled for this account.</div>';
    } else if (typeof renderApiOnlyWorkspace === 'function') {
      mainLayout.classList.remove('d-none');
      renderApiOnlyWorkspace();
    }
    if (!window.MAGIC_MODE) loadUserPrefs();
    if (!window.MAGIC_MODE && state.user?.loginToken) _startLoginHeartbeat();
    if (typeof window._setAppLoadingVisible === 'function') {
      window._setAppLoadingVisible(false);
    }
    return;
  } else if (typeof clearApiOnlyWorkspace === 'function') {
    clearApiOnlyWorkspace();
  }

  if (!window.MAGIC_MODE) initSocket();
  if (!window.MAGIC_MODE) {
    const lazyWarm = () => {
      if (typeof shouldDeferChatBootstrapForPendingView === 'function' && shouldDeferChatBootstrapForPendingView()) {
        setTimeout(lazyWarm, 2500);
        return;
      }
      loadContactsCache();
      loadCommunityMap();
    };
    if (typeof window.requestIdleCallback === 'function') window.requestIdleCallback(lazyWarm, { timeout: 1500 });
    else setTimeout(lazyWarm, 600);
  }
  if (!window.MAGIC_MODE) loadUserPrefs();
  if (!window.MAGIC_MODE) requestNotificationPermission();
  if (!window.MAGIC_MODE) updateLogBadges();
  // Heartbeat: update last_seen_at for current login session every 5 minutes
  if (!window.MAGIC_MODE && state.user?.loginToken) {
    _startLoginHeartbeat();
  }

  // Landing intent flag kept for compat — the classic app is WhatsApp-only now,
  // so post-login always lands in the session workspace / chats UI.
  window._dashboardIsLanding = false;
  loadSessions().then(() => {
    if (window._pendingViewState && !window._pendingDeepLink?.chatId) {
      if (window._pendingDeepLink?.sessionId === state.activeSessionId) {
        window._pendingDeepLink = null;
        window._deepLinkPending = false;
      }
      window._applyPendingViewState?.();
      return;
    }
    // Wait for chats to load before restoring active chat
    const _restoreWhenReady = () => {
      if (state.chats.length > 0 || !isActiveSessionConnected()) {
        restoreActiveChatState();
        setTimeout(() => window._applyPendingViewState?.(), 0);
      } else {
        setTimeout(_restoreWhenReady, 300);
      }
    };
    _restoreWhenReady();
  }).finally(() => {
    const finalizeBootstrap = () => {
      const dashboardActive = typeof isDashboardHomeActive === 'function' && isDashboardHomeActive();
      const qrVisible = !document.getElementById('qrScreen')?.classList.contains('d-none');
      const connected = isActiveSessionConnected();
      const retainedSessionReady = typeof hasActiveSessionData === 'function' && hasActiveSessionData();
      if (!dashboardActive && !qrVisible && !connected && !retainedSessionReady) return false;

      mainLayout.classList.remove('d-none');
      if (typeof window._setAppLoadingVisible === 'function') {
        window._setAppLoadingVisible(false);
      }
      return true;
    };

    if (finalizeBootstrap()) return;

    const deadline = Date.now() + 8000;
    const waitForDecision = () => {
      if (finalizeBootstrap()) return;
      if (Date.now() >= deadline) {
        mainLayout.classList.remove('d-none');
        if (typeof window._setAppLoadingVisible === 'function') {
          window._setAppLoadingVisible(false);
        }
        return;
      }
      setTimeout(waitForDecision, 120);
    };
    waitForDecision();
  });
}

let _loginHeartbeatTimer = null;
let _loginHeartbeatVisibilityBound = false;
const LOGIN_HEARTBEAT_INTERVAL_MS = Math.max(Number(window.WHATSAPI_LOGIN_HEARTBEAT_INTERVAL_MS || 5 * 60 * 1000) || (5 * 60 * 1000), 60000);

function _startLoginHeartbeat() {
  if (_loginHeartbeatTimer) return;
  const ping = () => {
    if (!state.user?.loginToken) return;
    if (document.visibilityState === 'hidden') return;
    apiFetch('/api/login/heartbeat', { method: 'PATCH' }).catch(() => {});
  };
  ping();
  _loginHeartbeatTimer = setInterval(ping, LOGIN_HEARTBEAT_INTERVAL_MS);
  if (!_loginHeartbeatVisibilityBound) {
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') ping();
    });
    _loginHeartbeatVisibilityBound = true;
  }
}


function logout() {
  if (_loginHeartbeatTimer) {
    clearInterval(_loginHeartbeatTimer);
    _loginHeartbeatTimer = null;
  }
  const loginToken = state.user?.loginToken || null;
  const userId = state.user?.id || null;
  const sessionIds = Array.isArray(state.sessions) ? state.sessions.map((session) => session?.sessionId).filter(Boolean) : [];
  _clearBrowserSessionClientState(sessionIds, { clearAll: true, userId }).catch(() => {});
  _clearPersistedAuthUser();
  if (state.user?.id) { try { localStorage.removeItem('whatsapi_active_' + state.user.id); } catch {} }
  state.user = null;
  state.sessions = [];
  state.activeSessionId = null;
  if (typeof setActiveChatId === 'function') setActiveChatId(null);
  else state.activeChatId = null;
  // Deactivate the current login session on the server.
  fetch('/api/logout', {
    method: 'POST',
    headers: loginToken ? {
      'X-Session-Token': loginToken,
      'X-User-Token': loginToken,
    } : undefined,
  })
    .catch(() => {})
    .finally(() => window.location.reload());
}


let _userPrefs = {};

async function loadUserPrefs() {
  if (!state.user?.id) return;
  try {
    const res = await apiFetch('/api/prefs');
    const data = await res.json();
    if (data.success) _userPrefs = data.data || {};
  } catch {}
  // Apply prefs that affect page-level UI
  if (typeof window._applyInfoPanePref === 'function') window._applyInfoPanePref();
  if (typeof window._applySidebarCollapsePref === 'function') window._applySidebarCollapsePref();
  _applyDensityPref();
  _applyThemePref();
}

async function saveUserPref(key, value) {
  _userPrefs[key] = value;
  if (!state.user?.id) return;
  try {
    await apiFetch('/api/prefs', {
      method: 'PATCH',
      body: JSON.stringify({ [key]: value }),
    });
  } catch {}
}

function getPref(key, defaultVal) {
  if (key in _userPrefs) {
    const v = _userPrefs[key];
    if (v === 'true') return true;
    if (v === 'false') return false;
    return v;
  }
  return defaultVal;
}

function _applyDensityPref() {
  const compact = typeof getPref === 'function' ? getPref('density_compact', false) : false;
  document.body.classList.toggle('density-compact', !!compact);
}

function _applyThemePref() {
  const light = typeof getPref === 'function' ? getPref('light_mode', false) : false;
  document.documentElement.setAttribute('data-theme', light ? 'light' : 'dark');
}


function openUserSettingsOverlay(options = {}) {
  const existing = document.getElementById('userSettingsOverlay');
  if (existing) {
    existing.remove();
    window._clearDashboardOverlayState?.({ skipUrl: !!options.skipUrl });
    return;
  }
  window._setDashboardOverlayState?.('user', { skipUrl: !!options.skipUrl });
  const overlay = document.createElement('div');
  overlay.id = 'userSettingsOverlay';
  overlay.className = 'overlay';
  overlay.style.zIndex = 9000;
  const origRemove = overlay.remove.bind(overlay);
  overlay.remove = () => {
    window._clearDashboardOverlayState?.();
    return origRemove();
  };
  const closeOverlay = () => overlay.remove();

  const card = document.createElement('div');
  card.className = 'overlay-card';

  // Header
  const header = document.createElement('div');
  header.className = 'overlay-header';
  header.innerHTML = '<span style="font-size:16px;font-weight:600;color:var(--text-1)">Settings</span>';
  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.innerHTML = '<i class="bi bi-x-lg"></i>';
  closeBtn.className = 'overlay-close';
  closeBtn.onclick = closeOverlay;
  header.appendChild(closeBtn);
  card.appendChild(header);

  // Tabs
  const tabs = document.createElement('div');
  tabs.style.cssText = 'display:flex;border-bottom:1px solid var(--bg-3);flex-shrink:0;';
  const _isMagicLinkRole = typeof isSessionMagicLinkLogin === 'function' ? isSessionMagicLinkLogin() : !!window.MAGIC_MODE;
  const _features = typeof getUserFeatureFlags === 'function' ? getUserFeatureFlags(state.user) : { api: true };
  const tabDefs = [
    ...(_isMagicLinkRole ? [] : [
      { id: 'profile', label: 'Profile' },
      { id: 'preferences', label: 'Preferences' },
      { id: 'privacy', label: 'Privacy' },
      { id: 'logins', label: 'Logins' },
        ...((isMagicLinkLogin() || !(typeof canManageMagicLinks === 'function' ? canManageMagicLinks() : true)) ? [] : [{ id: 'links', label: 'Links' }]),
      ...(_features.api ? [{ id: 'apikey', label: 'Keys' }] : []),
      { id: 'security', label: '2FA' },
    ]),
  ];
  const requestedTab = typeof options === 'string' ? options : options.tab;
  let activeTab = tabDefs.some((tab) => tab.id === requestedTab) ? requestedTab : 'profile';
  const tabEls = {};
  tabDefs.forEach(t => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = t.label;
    btn.style.cssText = 'background:none;border:none;padding:10px 18px;font-size:13px;cursor:pointer;transition:color .15s,border-color .15s;border-bottom:2px solid transparent;';
    btn.style.color = t.id === activeTab ? '#00a884' : '#8696a0';
    btn.style.borderBottomColor = t.id === activeTab ? '#00a884' : 'transparent';
    btn.onclick = () => {
      activeTab = t.id;
      Object.entries(tabEls).forEach(([id, el]) => {
        el.style.color = id === activeTab ? '#00a884' : '#8696a0';
        el.style.borderBottomColor = id === activeTab ? '#00a884' : 'transparent';
      });
      renderTabContent(activeTab);
    };
    tabEls[t.id] = btn;
    tabs.appendChild(btn);
  });
  card.appendChild(tabs);

  // Body
  const body = document.createElement('div');
  body.style.cssText = 'flex:1;overflow-y:auto;padding:20px;';
  card.appendChild(body);
  overlay.onclick = (e) => { if (e.target === overlay) closeOverlay(); };

  function fieldGroup(label, input) {
    const wrap = document.createElement('div');
    wrap.style.cssText = 'margin-bottom:14px;';
    const lbl = document.createElement('label');
    lbl.style.cssText = 'display:block;font-size:12px;color:var(--text-2);margin-bottom:4px;';
    lbl.textContent = label;
    wrap.appendChild(lbl);
    wrap.appendChild(input);
    return wrap;
  }

  function textInput(val, placeholder) {
    const inp = document.createElement('input');
    inp.type = 'text';
    inp.value = val || '';
    inp.placeholder = placeholder || '';
    inp.style.cssText = 'width:100%;background:var(--bg-3);border:1px solid var(--bg-4);border-radius:8px;padding:8px 12px;color:var(--text-1);font-size:13px;outline:none;box-sizing:border-box;';
    return inp;
  }

  function pwdInput(placeholder) {
    const inp = document.createElement('input');
    inp.type = 'password';
    inp.placeholder = placeholder || '';
    inp.style.cssText = 'width:100%;background:var(--bg-3);border:1px solid var(--bg-4);border-radius:8px;padding:8px 12px;color:var(--text-1);font-size:13px;outline:none;box-sizing:border-box;';
    return inp;
  }

  function toggleRow(label, desc, key, defaultVal) {
    const wrap = document.createElement('div');
    wrap.style.cssText = 'display:flex;align-items:flex-start;justify-content:space-between;padding:12px 0;border-bottom:1px solid var(--bg-3);';
    const info = document.createElement('div');
    info.innerHTML = `<div style="font-size:13px;color:var(--text-1);margin-bottom:2px">${label}</div><div style="font-size:11px;color:var(--text-2)">${desc}</div>`;
    const tog = document.createElement('label');
    tog.style.cssText = 'position:relative;display:inline-block;width:42px;height:22px;flex-shrink:0;margin-left:12px;';
    const inp = document.createElement('input');
    inp.type = 'checkbox';
    inp.checked = getPref(key, defaultVal);
    inp.style.cssText = 'opacity:0;width:0;height:0;position:absolute;';
    inp.onchange = () => saveUserPref(key, inp.checked);
    const slider = document.createElement('span');
    slider.style.cssText = `position:absolute;inset:0;border-radius:22px;cursor:pointer;transition:.2s;background:${inp.checked ? '#00a884' : '#374045'};`;
    const knob = document.createElement('span');
    knob.style.cssText = `position:absolute;width:16px;height:16px;border-radius:50%;background:#fff;top:3px;transition:.2s;left:${inp.checked ? '22px' : '3px'};`;
    slider.appendChild(knob);
    inp.onchange = () => {
      saveUserPref(key, inp.checked);
      slider.style.background = inp.checked ? '#00a884' : '#374045';
      knob.style.left = inp.checked ? '22px' : '3px';
    };
    tog.appendChild(inp);
    tog.appendChild(slider);
    wrap.appendChild(info);
    wrap.appendChild(tog);
    return wrap;
  }

  async function renderTabContent(tab) {
    body.innerHTML = '';
    if (tab === 'profile') {
      // Avatar upload row
      const avatarRow = document.createElement('div');
      avatarRow.style.cssText = 'display:flex;align-items:center;gap:14px;margin-bottom:18px;';
      const avatarPreview = document.createElement('div');
      avatarPreview.style.cssText = 'width:60px;height:60px;border-radius:50%;background:var(--bg-3);display:flex;align-items:center;justify-content:center;font-size:24px;font-weight:600;color:var(--text-1);overflow:hidden;flex-shrink:0;';
      if (state.user?.avatar) {
        avatarPreview.innerHTML = `<img src="${state.user.avatar}" style="width:100%;height:100%;object-fit:cover;" alt="avatar">`;
      } else {
        avatarPreview.textContent = getInitial(state.user?.name || state.user?.email || state.user?.phone || state.user?.username || '?');
      }
      const avatarActions = document.createElement('div');
      avatarActions.style.cssText = 'display:flex;flex-direction:column;gap:6px;';
      const avatarUploadBtn = document.createElement('button');
      avatarUploadBtn.type = 'button';
      avatarUploadBtn.className = 'btn btn-outline-secondary btn-sm';
      avatarUploadBtn.textContent = 'Upload photo';
      const avatarFileInp = document.createElement('input');
      avatarFileInp.type = 'file';
      avatarFileInp.accept = 'image/*';
      avatarFileInp.style.display = 'none';
      avatarUploadBtn.onclick = () => avatarFileInp.click();
      avatarFileInp.onchange = async () => {
        const file = avatarFileInp.files[0];
        avatarFileInp.value = '';
        if (!file) return;
        const ALLOWED = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
        if (!ALLOWED.includes(file.type)) { showToast('Unsupported format - use JPEG, PNG, WebP or GIF'); return; }
        if (file.size > 5 * 1024 * 1024) { showToast('Photo too large (max 5 MB)'); return; }
        avatarUploadBtn.disabled = true; avatarUploadBtn.textContent = 'Uploading...';
        try {
          const ab = await file.arrayBuffer();
          const u8 = new Uint8Array(ab);
          let bin = ''; for (let i = 0; i < u8.length; i++) bin += String.fromCharCode(u8[i]);
          const avatarData = btoa(bin);
          const r = await apiFetch('/api/avatar', { method: 'POST', body: JSON.stringify({ avatarData, mimeType: file.type }) });
          const d = await r.json();
          if (!d.success) throw new Error(d.message || 'Upload failed');
          state.user.avatar = d.data.avatarUrl;
          avatarPreview.innerHTML = `<img src="${d.data.avatarUrl}?t=${Date.now()}" style="width:100%;height:100%;object-fit:cover;" alt="avatar">`;
          updateAvatarBtn();
          showToast('Avatar updated');
        } catch (e2) { showToast('Avatar upload failed: ' + e2.message); }
        avatarUploadBtn.disabled = false; avatarUploadBtn.textContent = 'Upload photo';
      };
      const avatarRemoveBtn = document.createElement('button');
      avatarRemoveBtn.type = 'button';
      avatarRemoveBtn.className = 'btn btn-outline-danger btn-sm';
      avatarRemoveBtn.textContent = 'Remove';
      avatarRemoveBtn.style.display = state.user?.avatar ? '' : 'none';
      avatarRemoveBtn.onclick = async () => {
        try {
          await apiFetch('/api/avatar', { method: 'DELETE' });
          state.user.avatar = null;
          avatarPreview.innerHTML = '';
          avatarPreview.textContent = getInitial(state.user?.name || state.user?.email || state.user?.phone || state.user?.username || '?');
          avatarRemoveBtn.style.display = 'none';
          updateAvatarBtn();
          showToast('Avatar removed');
        } catch {}
      };
      avatarActions.appendChild(avatarUploadBtn);
      avatarActions.appendChild(avatarFileInp);
      avatarActions.appendChild(avatarRemoveBtn);
      avatarRow.appendChild(avatarPreview);
      avatarRow.appendChild(avatarActions);
      body.appendChild(avatarRow);

      const nameInp = textInput(state.user?.name, 'Display name');
      const emailInp = textInput(state.user?.email, 'Email');
      const phoneInp = textInput(state.user?.phone, 'Phone');
      const curPwdInp = pwdInput('Leave blank to keep current password');
      const newPwdInp = pwdInput('New password');

      body.appendChild(fieldGroup('Display Name', nameInp));
      body.appendChild(fieldGroup('Email', emailInp));
      body.appendChild(fieldGroup('Phone', phoneInp));

      const pwdSep = document.createElement('div');
      pwdSep.style.cssText = 'font-size:12px;color:var(--text-2);margin:12px 0 8px;text-transform:uppercase;letter-spacing:.5px;';
      pwdSep.textContent = 'Change Password';
      body.appendChild(pwdSep);
      body.appendChild(fieldGroup('Current Password', curPwdInp));
      body.appendChild(fieldGroup('New Password', newPwdInp));

      const errEl = document.createElement('div');
      errEl.className = 'error-msg';
      body.appendChild(errEl);

      const saveBtn = document.createElement('button');
      saveBtn.type = 'button';
      saveBtn.className = 'auth-button';
      saveBtn.style.cssText = 'width:100%;margin-top:8px;';
      saveBtn.textContent = 'Save Profile';
      saveBtn.onclick = async () => {
        errEl.style.display = 'none';
        const bodyData = {};
        if (nameInp.value !== (state.user?.name || '')) bodyData.name = nameInp.value;
        if (emailInp.value !== (state.user?.email || '')) bodyData.email = emailInp.value;
        if (phoneInp.value !== (state.user?.phone || '')) bodyData.phone = phoneInp.value;
        if (newPwdInp.value) { bodyData.currentPassword = curPwdInp.value; bodyData.newPassword = newPwdInp.value; }
        if (!Object.keys(bodyData).length) { overlay.remove(); return; }
        try {
          const res = await apiFetch('/api/profile', { method: 'PATCH', body: JSON.stringify(bodyData) });
          const data = await res.json();
          if (!data.success) { errEl.textContent = data.message || 'Failed to save'; errEl.style.display = ''; return; }
          if (bodyData.name !== undefined) state.user.name = bodyData.name;
          if (bodyData.email !== undefined) state.user.email = bodyData.email;
          if (bodyData.phone !== undefined) state.user.phone = bodyData.phone;
          overlay.remove();
          showToast('Profile updated');
        } catch (err) { errEl.textContent = err.message || 'Failed to save'; errEl.style.display = ''; }
      };
      body.appendChild(saveBtn);

    } else if (tab === 'preferences') {
      const heading = document.createElement('div');
      heading.style.cssText = 'font-size:11px;color:var(--text-2);text-transform:uppercase;letter-spacing:.5px;margin-bottom:8px;';
      heading.textContent = 'Messaging';
      body.appendChild(heading);
      body.appendChild(toggleRow('Mark as read on open', 'Automatically mark messages as read when you open a chat', 'mark_read_on_open', true));
      body.appendChild(toggleRow('Send on Enter', 'Press Enter to send message (Shift+Enter for new line)', 'send_on_enter', true));
      body.appendChild(toggleRow('Show typing indicator', 'Let others see when you are typing', 'send_typing_indicator', true));

      const heading2 = document.createElement('div');
      heading2.className = 'section-label';
      heading2.textContent = 'Notifications';
      body.appendChild(heading2);
      body.appendChild(toggleRow('Sound on new message', 'Play a sound when a new message arrives', 'sound_notifications', false));
      body.appendChild(toggleRow('Desktop notifications', 'Show browser notifications for new messages', 'desktop_notifications', false));

      // Push Notifications (P3-PWA-2)
      const pushRow = document.createElement('div');
      pushRow.style.cssText = 'display:flex;align-items:center;justify-content:space-between;padding:10px 0;border-bottom:1px solid var(--bg-3);';
      pushRow.innerHTML = '<div><div style="font-size:13px;color:var(--text-1);margin-bottom:2px">Push notifications</div><div style="font-size:11px;color:var(--text-2)">Native browser push notifications for new messages</div></div>';
      const pushEnableBtn = document.createElement('button');
      pushEnableBtn.type = 'button';
      pushEnableBtn.style.cssText = 'background:var(--bg-3);border:1px solid var(--bg-4);color:var(--text-1);border-radius:6px;padding:5px 12px;font-size:12px;cursor:pointer;flex-shrink:0;margin-left:12px;';
      pushEnableBtn.textContent = ('Notification' in window && Notification.permission === 'granted') ? 'Enabled' : 'Enable';
      pushEnableBtn.onclick = async () => { await requestPushPermission(); pushEnableBtn.textContent = ('Notification' in window && Notification.permission === 'granted') ? 'Enabled' : 'Enable'; };
      pushRow.appendChild(pushEnableBtn);
      body.appendChild(pushRow);

      const heading3 = document.createElement('div');
      heading3.className = 'section-label';
      heading3.textContent = 'Chat List';
      body.appendChild(heading3);
      body.appendChild(toggleRow('Show unread count badge', 'Show badge with unread message count on chat items', 'show_unread_badge', true));
      body.appendChild(toggleRow('Show message preview', 'Show last message text in chat list', 'show_message_preview', true));

      const heading3b = document.createElement('div');
      heading3b.className = 'section-label';
      heading3b.textContent = 'Display';
      body.appendChild(heading3b);
      // Light mode toggle
      const themeRow = toggleRow('Light mode', 'Switch between dark (default) and light theme', 'light_mode', false);
      const themeInp = themeRow.querySelector('input[type="checkbox"]');
      if (themeInp) {
        const origChange = themeInp.onchange;
        themeInp.onchange = () => { origChange?.call(themeInp); _applyThemePref(); };
      }
      body.appendChild(themeRow);
      // Density toggle â€” compact mode
      const densityRow = toggleRow('Compact mode', 'Tighter chat list rows and smaller spacing throughout the app', 'density_compact', false);
      const densityInp = densityRow.querySelector('input[type="checkbox"]');
      if (densityInp) {
        const origChange = densityInp.onchange;
        densityInp.onchange = () => { origChange?.call(densityInp); _applyDensityPref(); };
      }
      body.appendChild(densityRow);
      body.appendChild(toggleRow('Info pane open by default', 'Show the contact/group info panel on the right when a chat is open (also toggleable via the info button)', 'info_pane_open', window.innerWidth >= 1200));

      /* Language — multilingual UI (10 languages, Arabic with RTL). */
      if (window.I18N) {
        const langHeading = document.createElement('div');
        langHeading.className = 'section-label';
        langHeading.textContent = 'Language';
        body.appendChild(langHeading);
        const langSelect = document.createElement('select');
        langSelect.style.cssText = 'width:100%;background:var(--bg-3);border:1px solid var(--bg-4);border-radius:8px;padding:9px 12px;color:var(--text-1);font-size:13px;outline:none;box-sizing:border-box;margin-bottom:6px;';
        I18N.langs.forEach((lang) => {
          const opt = document.createElement('option');
          opt.value = lang.code;
          opt.textContent = `${lang.native}${lang.code === 'en' ? ' (default)' : ''}`;
          if (lang.code === I18N.lang) opt.selected = true;
          langSelect.appendChild(opt);
        });
        langSelect.onchange = () => {
          saveUserPref('language', langSelect.value);
          I18N.setLang(langSelect.value);
        };
        body.appendChild(langSelect);
        const langHint = document.createElement('div');
        langHint.style.cssText = 'font-size:11px;color:var(--text-2);margin-bottom:12px;';
        langHint.textContent = 'Interface language — menus, buttons and system labels. Chat messages are never translated.';
        body.appendChild(langHint);
      }

      const heading3c = document.createElement('div');
      heading3c.className = 'section-label';
      heading3c.textContent = 'Cache';
      body.appendChild(heading3c);

      const cacheRow = toggleRow('Disable cache', 'Skip browser-side chat caching and always load fresh data from the server', 'disable_cache', false);
      const cacheInp = cacheRow.querySelector('input[type="checkbox"]');
      if (cacheInp) {
        const origChange = cacheInp.onchange;
        cacheInp.onchange = async () => {
          await origChange?.call(cacheInp);
          if (cacheInp.checked && typeof window.clearDashboardCache === 'function') {
            await window.clearDashboardCache(state.activeSessionId, { resetActiveView: false });
            showToast('Browser cache disabled and cleared');
          } else {
            showToast(cacheInp.checked ? 'Browser cache disabled' : 'Browser cache enabled');
          }
        };
      }
      body.appendChild(cacheRow);

      const clearCacheRow = document.createElement('div');
      clearCacheRow.style.cssText = 'display:flex;align-items:center;justify-content:space-between;padding:12px 0;border-bottom:1px solid var(--bg-3);';
      const clearCacheInfo = document.createElement('div');
      clearCacheInfo.innerHTML = '<div style="font-size:13px;color:var(--text-1);margin-bottom:2px">Clear cache</div><div style="font-size:11px;color:var(--text-2)">Remove cached chats, contact lookups, and chat detail cache for the current browser</div>';
      const clearCacheBtn = document.createElement('button');
      clearCacheBtn.type = 'button';
      clearCacheBtn.className = 'btn btn-outline-secondary btn-sm';
      clearCacheBtn.textContent = 'Clear';
      clearCacheBtn.style.flexShrink = '0';
      clearCacheBtn.style.marginLeft = '12px';
      clearCacheBtn.onclick = async () => {
        clearCacheBtn.disabled = true;
        clearCacheBtn.textContent = 'Clearing...';
        try {
          if (typeof window.clearDashboardCache === 'function') {
            await window.clearDashboardCache(state.activeSessionId, { resetActiveView: false });
          }
          showToast('Browser cache cleared');
        } catch (err) {
          showToast(err.message || 'Failed to clear cache');
        } finally {
          clearCacheBtn.disabled = false;
          clearCacheBtn.textContent = 'Clear';
        }
      };
      clearCacheRow.appendChild(clearCacheInfo);
      clearCacheRow.appendChild(clearCacheBtn);
      body.appendChild(clearCacheRow);

      const heading4 = document.createElement('div');
      heading4.className = 'section-label';
      heading4.textContent = 'Log Retention';
      body.appendChild(heading4);

      const logDaysRow = document.createElement('div');
      logDaysRow.style.cssText = 'display:flex;align-items:center;justify-content:space-between;padding:10px 0;border-bottom:1px solid var(--bg-3);';
      const logDaysInfo = document.createElement('div');
      logDaysInfo.innerHTML = '<div style="font-size:13px;color:var(--text-1);margin-bottom:2px">Keep logs for (days)</div><div style="font-size:11px;color:var(--text-2)">API and webhook log retention period. Server max is set in .env (LOG_RETENTION_DAYS).</div>';
      const logDaysInp = document.createElement('input');
      logDaysInp.type = 'number';
      logDaysInp.min = '1';
      logDaysInp.max = '365';
      logDaysInp.value = getPref('log_retention_days', '') || '';
      logDaysInp.placeholder = 'default';
      logDaysInp.style.cssText = 'width:80px;background:var(--bg-3);border:1px solid var(--bg-4);border-radius:8px;padding:6px 10px;color:var(--text-1);font-size:13px;outline:none;margin-left:12px;flex-shrink:0;';
      logDaysInp.onchange = () => {
        const v = parseInt(logDaysInp.value, 10);
        if (!isNaN(v) && v > 0) saveUserPref('log_retention_days', v);
        else saveUserPref('log_retention_days', '');
      };
      logDaysRow.appendChild(logDaysInfo);
      logDaysRow.appendChild(logDaysInp);
      body.appendChild(logDaysRow);

      // Auto-archive
      const archiveRow = document.createElement('div');
      archiveRow.style.cssText = 'display:flex;align-items:center;justify-content:space-between;padding:10px 14px;background:var(--bg-2);border-radius:8px;margin-bottom:8px;';
      const archiveInfo = document.createElement('div');
      archiveInfo.innerHTML = '<div style="font-size:13px;color:var(--text-1);margin-bottom:2px">Auto-archive silent chats after (days)</div><div style="font-size:11px;color:var(--text-2)">Chats with no messages for this many days get archived automatically. Leave blank to disable.</div>';
      const archiveInp = document.createElement('input');
      archiveInp.type = 'number'; archiveInp.min = '1'; archiveInp.max = '365';
      archiveInp.value = getPref('auto_archive_days', '') || '';
      archiveInp.placeholder = 'off';
      archiveInp.style.cssText = 'width:80px;background:var(--bg-3);border:1px solid var(--bg-4);border-radius:8px;padding:6px 10px;color:var(--text-1);font-size:13px;outline:none;margin-left:12px;flex-shrink:0;';
      archiveInp.onchange = () => {
        const v = parseInt(archiveInp.value, 10);
        if (!isNaN(v) && v > 0) saveUserPref('auto_archive_days', v);
        else saveUserPref('auto_archive_days', '');
      };
      archiveRow.appendChild(archiveInfo); archiveRow.appendChild(archiveInp);
      body.appendChild(archiveRow);

    } else if (tab === 'privacy') {
      body.innerHTML = '';

      // â”€â”€ WhatsApp Privacy Settings â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
      const waPrivTitle = document.createElement('div');
      waPrivTitle.style.cssText = 'font-size:13px;font-weight:600;color:var(--text-1);margin-bottom:4px;';
      waPrivTitle.textContent = 'WhatsApp Privacy';
      const waPrivSub = document.createElement('div');
      waPrivSub.style.cssText = 'font-size:11px;color:var(--text-2);margin-bottom:12px;';
      waPrivSub.textContent = 'Control who can see your info on WhatsApp.';
      body.appendChild(waPrivTitle);
      body.appendChild(waPrivSub);

      if (state.activeSessionId && isActiveSessionConnected()) {
        const privSettings = [
          { key: 'last_seen', label: 'Last seen & Online', setting: 'lastSeen', opts: [['all','Everyone'],['contacts','My contacts'],['contact_blacklist','My contacts except...'],['none','Nobody']] },
          { key: 'profile_picture', label: 'Profile photo', setting: 'profilePicture', opts: [['all','Everyone'],['contacts','My contacts'],['contact_blacklist','My contacts except...'],['none','Nobody']] },
          { key: 'status', label: 'Status', setting: 'status', opts: [['all','Everyone'],['contacts','My contacts'],['contact_blacklist','My contacts except...'],['none','Nobody']] },
          { key: 'read_receipts', label: 'Read receipts', setting: 'readReceipts', opts: [['all','Everyone'],['none','Nobody']] },
          { key: 'groups_add', label: 'Groups', setting: 'groupsAdd', opts: [['all','Everyone'],['contacts','My contacts'],['contact_blacklist','My contacts except...']] },
        ];

        const privGrid = document.createElement('div');
        privGrid.style.cssText = 'display:flex;flex-direction:column;gap:2px;margin-bottom:20px;';
        body.appendChild(privGrid);

        // Load current settings
        let currentPriv = {};
        try {
          const pRes = await apiFetch('/api/privacy-settings/fetch', {
            method: 'POST',
            body: JSON.stringify({ sessionId: state.activeSessionId }),
          });
          const pData = await pRes.json();
          if (pData.success) currentPriv = pData.data || {};
        } catch {}

        privSettings.forEach(({ key, label, setting, opts }) => {
          const row = document.createElement('div');
          row.style.cssText = 'display:flex;align-items:center;justify-content:space-between;padding:8px 0;border-bottom:1px solid var(--bg-4);';
          const lbl = document.createElement('div');
          lbl.style.cssText = 'font-size:13px;color:var(--text-1);';
          lbl.textContent = label;
          const sel = document.createElement('select');
          sel.style.cssText = 'background:var(--bg-3);border:1px solid var(--bg-4);border-radius:6px;color:var(--text-1);font-size:12px;padding:4px 8px;cursor:pointer;';
          opts.forEach(([val, txt]) => {
            const o = document.createElement('option');
            o.value = val; o.textContent = txt;
            sel.appendChild(o);
          });
          // Set current value
          const cur = currentPriv[key] || 'all';
          if (sel.querySelector(`option[value="${cur}"]`)) sel.value = cur;
          sel.onchange = async () => {
            try {
              const r = await apiFetch('/api/privacy-settings', {
                method: 'POST',
                body: JSON.stringify({ sessionId: state.activeSessionId, setting, value: sel.value }),
              });
              const d = await r.json();
              if (!d.success) { showToast(d.message || 'Failed'); sel.value = cur; }
              else showToast(`${label} updated`);
            } catch { showToast('Update failed'); sel.value = cur; }
          };
          row.appendChild(lbl);
          row.appendChild(sel);
          privGrid.appendChild(row);
        });
      } else {
        body.insertAdjacentHTML('beforeend', '<div style="color:var(--text-2);font-size:13px;margin-bottom:20px;">Connect a session to manage WhatsApp privacy settings.</div>');
      }

      // â”€â”€ Divider â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
      const divEl = document.createElement('div');
      divEl.style.cssText = 'border-top:1px solid var(--bg-3);margin:4px 0 16px;';
      body.appendChild(divEl);

      // â”€â”€ Blocked Contacts â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
      const title = document.createElement('div');
      title.style.cssText = 'font-size:13px;font-weight:600;color:var(--text-1);margin-bottom:4px;';
      title.textContent = 'Blocked Contacts';
      const sub = document.createElement('div');
      sub.style.cssText = 'font-size:11px;color:var(--text-2);margin-bottom:16px;';
      sub.textContent = 'Contacts you have blocked cannot send you messages.';
      body.appendChild(title);
      body.appendChild(sub);

      if (!state.activeSessionId || !isActiveSessionConnected()) {
        body.insertAdjacentHTML('beforeend', '<div style="color:var(--text-2);font-size:13px;">Connect a session to manage blocked contacts.</div>');
        return;
      }

      const listEl = document.createElement('div');
      listEl.style.cssText = 'display:flex;flex-direction:column;gap:6px;';
      body.appendChild(listEl);

      async function loadBlocklist() {
        listEl.innerHTML = '<div style="color:var(--text-2);font-size:13px;">Loading...</div>';
        try {
          const res = await apiFetch('/api/blocklist', {
            method: 'POST',
            body: JSON.stringify({ sessionId: state.activeSessionId }),
          });
          const d = await res.json();
          const blocked = d.success ? (d.data?.blocklist || []) : [];
          listEl.innerHTML = '';
          if (!blocked.length) {
            listEl.innerHTML = '<div style="color:var(--text-2);font-size:13px;text-align:center;padding:20px 0;">No blocked contacts.</div>';
            return;
          }
          blocked.forEach(jid => {
            const name = resolveContactDisplayName(jid);
            const phone = typeof _extractIdentityPhone === 'function' ? _extractIdentityPhone(jid) : jid.replace(/@.*/, '');
            const row = document.createElement('div');
            row.style.cssText = 'display:flex;align-items:flex-start;gap:10px;background:var(--bg-0);padding:10px 14px;border-radius:8px;';
            const av = document.createElement('div');
            av.style.cssText = 'width:36px;height:36px;border-radius:50%;background:var(--bg-3);display:flex;align-items:center;justify-content:center;font-size:13px;font-weight:600;color:var(--text-1);flex-shrink:0;';
            av.textContent = getInitial(name);
            const info = document.createElement('div');
            info.className = 'flex-1-min0';
            info.innerHTML = `<div style="font-size:13px;color:var(--text-1);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(name)}</div>
              ${phone ? `<div style="font-size:11px;color:var(--text-2);">+${escapeHtml(phone)}</div>` : ''}`;
            const unblockBtn = document.createElement('button');
            unblockBtn.type = 'button';
            unblockBtn.textContent = 'Unblock';
            unblockBtn.style.cssText = 'background:none;border:1px solid #00a884;color:#00a884;border-radius:6px;padding:4px 10px;font-size:11px;cursor:pointer;white-space:nowrap;';
            unblockBtn.onclick = async () => {
              unblockBtn.disabled = true; unblockBtn.textContent = '...';
              try {
                const r = await apiFetch('/api/chats/block', {
                  method: 'POST',
                  body: JSON.stringify({ sessionId: state.activeSessionId, phone, action: 'unblock' }),
                });
                const rd = await r.json();
                if (rd.success) { showToast('Unblocked'); loadBlocklist(); }
                else showToast(rd.message || 'Failed');
              } catch { showToast('Failed to unblock'); }
              unblockBtn.disabled = false; unblockBtn.textContent = 'Unblock';
            };
            row.appendChild(av); row.appendChild(info); row.appendChild(unblockBtn);
            listEl.appendChild(row);
          });
        } catch (e) {
          listEl.innerHTML = '<div style="color:#ef4444;font-size:12px;">' + escapeHtml(e.message || 'Failed to load') + '</div>';
        }
      }
      loadBlocklist();

    } else if (tab === 'logins') {
      // â”€â”€ Active login sessions â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
      const title = document.createElement('div');
      title.style.cssText = 'font-size:13px;font-weight:600;color:var(--text-1);margin-bottom:4px;';
      title.textContent = 'Active Login Sessions';
      const sub = document.createElement('div');
      sub.style.cssText = 'font-size:11px;color:var(--text-2);margin-bottom:16px;line-height:1.5;';
      sub.textContent = 'These are your current login sessions. You can remotely log out any session you no longer recognise.';
      body.appendChild(title);
      body.appendChild(sub);

      const listEl = document.createElement('div');
      listEl.style.cssText = 'display:flex;flex-direction:column;gap:8px;';
      body.appendChild(listEl);

      const revokeAllBtn = document.createElement('button');
      revokeAllBtn.type = 'button';
      revokeAllBtn.textContent = 'Log out all other sessions';
      revokeAllBtn.style.cssText = 'margin-top:14px;background:none;border:1px solid rgba(220,38,38,0.5);color:#ef4444;border-radius:8px;padding:8px 14px;font-size:12px;cursor:pointer;width:100%;';
      revokeAllBtn.onclick = async () => {
        revokeAllBtn.disabled = true; revokeAllBtn.textContent = '...';
        try {
          await apiFetch('/api/login/sessions', { method: 'DELETE' });
          showToast('Other sessions revoked'); loadLoginSessions();
        } catch {}
        revokeAllBtn.disabled = false; revokeAllBtn.textContent = 'Log out all other sessions';
      };
      body.appendChild(revokeAllBtn);

      function _sourceLabel(src) {
        if (src === 'user_magic_link') return 'User';
        if (src === 'session_magic_link') return 'Session Magic Link';
        if (src === 'env') return 'Super Admin';
        return 'Password';
      }

      async function openLoginSessionHistory(sessionRow) {
        const overlay = document.createElement('div');
        overlay.className = 'overlay';
        const card = document.createElement('div');
        card.className = 'overlay-card';
        card.style.width = '640px';
        const header = document.createElement('div');
        header.className = 'overlay-header';
        header.innerHTML = `<div>${escapeHtml(sessionRow.label || _sourceLabel(sessionRow.source))} history</div>`;
        const closeBtn = document.createElement('button');
        closeBtn.className = 'overlay-close';
        closeBtn.innerHTML = '&times;';
        closeBtn.onclick = () => overlay.remove();
        header.appendChild(closeBtn);
        const body = document.createElement('div');
        body.className = 'overlay-body';
        body.innerHTML = '<div style="color:var(--text-2);font-size:13px;">Loading...</div>';
        card.appendChild(header);
        card.appendChild(body);
        overlay.appendChild(card);
        document.body.appendChild(overlay);
        overlay.onclick = (e) => { if (e.target === overlay) overlay.remove(); };
        try {
          const res = await apiFetch(`/api/login/sessions/${sessionRow.id}/history`);
          const d = await res.json();
          const rows = d.success ? (d.data || []) : [];
          body.innerHTML = '';
          if (!rows.length) {
            body.innerHTML = '<div style="color:var(--text-2);font-size:13px;">No logged actions for this login session yet.</div>';
            return;
          }
          rows.forEach((entry) => {
            const item = document.createElement('div');
            item.style.cssText = 'padding:10px 0;border-bottom:1px solid var(--bg-3);';
            let detail = '';
            try { detail = entry.detail ? JSON.stringify(JSON.parse(entry.detail)) : ''; } catch { detail = entry.detail || ''; }
            item.innerHTML = `<div style="display:flex;justify-content:space-between;gap:12px;align-items:flex-start;">
              <div style="min-width:0;">
                <div style="font-size:13px;color:var(--text-1);font-weight:600;">${escapeHtml(entry.action || 'action')}</div>
                <div style="font-size:11px;color:var(--text-2);margin-top:2px;word-break:break-word;">${escapeHtml(detail || entry.ip || '')}</div>
              </div>
              <div style="font-size:10px;color:var(--text-2);white-space:nowrap;">${escapeHtml(new Date(entry.ts).toLocaleString())}</div>
            </div>`;
            body.appendChild(item);
          });
        } catch (err) {
          body.innerHTML = '<div style="color:#ef4444;font-size:12px;">' + escapeHtml(err.message || 'Failed') + '</div>';
        }
      }

      async function loadLoginSessions() {
        listEl.innerHTML = '<div style="color:var(--text-2);font-size:13px;">Loading...</div>';
        try {
          const res = await apiFetch('/api/login/sessions');
          const d = await res.json();
          listEl.innerHTML = '';
          const sessions = d.success ? (d.data || []) : [];
          if (!sessions.length) {
            listEl.innerHTML = '<div style="color:var(--text-2);font-size:13px;text-align:center;padding:20px 0;">No active sessions found.</div>';
            return;
          }
          sessions.forEach(s => {
            const row = document.createElement('div');
            row.style.cssText = 'display:flex;align-items:flex-start;gap:10px;background:var(--bg-0);padding:10px 14px;border-radius:8px;';
            const icon = document.createElement('div');
            icon.style.cssText = 'width:36px;height:36px;border-radius:50%;background:var(--bg-3);display:flex;align-items:center;justify-content:center;font-size:16px;flex-shrink:0;';
            icon.textContent = ['user_magic_link', 'session_magic_link', 'stoken_magic_link'].includes(s.source) ? '🔗' : s.source === 'env' ? '🔑' : '🔐';
            const info = document.createElement('div');
            info.className = 'flex-1-min0';
            const lastSeen = s.last_seen_at ? new Date(s.last_seen_at).toLocaleString() : '-';
            const created = s.created_at ? new Date(s.created_at).toLocaleString() : '-';
            const ipText = s.ip || 'Unknown IP';
            const ua = (s.user_agent || '').slice(0, 60);
            const labelText = s.label ? `${_sourceLabel(s.source)} - ${s.label}` : _sourceLabel(s.source);
            info.innerHTML = `<div style="font-size:13px;color:var(--text-1);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(labelText)}${s.isCurrent ? ' <span style="color:#00a884;font-size:10px;">(this session)</span>' : ''}</div>
              <div style="font-size:11px;color:var(--text-2);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(ipText)} · ${escapeHtml(ua)}</div>
              <div style="font-size:10px;color:var(--text-2);">Last seen: ${escapeHtml(lastSeen)} · Created: ${escapeHtml(created)}</div>`;
            const actionCol = document.createElement('div');
            actionCol.style.cssText = 'display:flex;flex-direction:column;gap:6px;flex-shrink:0;';

            const labelBtn = document.createElement('button');
            labelBtn.type = 'button';
            labelBtn.textContent = 'Label';
            labelBtn.style.cssText = 'background:none;border:1px solid var(--bg-4);color:var(--text-1);border-radius:6px;padding:4px 10px;font-size:11px;cursor:pointer;white-space:nowrap;';
            labelBtn.onclick = async () => {
              const nextLabel = prompt('Label for this login session:', s.label || '');
              if (nextLabel == null) return;
              try {
                await apiFetch(`/api/login/sessions/${s.id}`, { method: 'PATCH', body: JSON.stringify({ label: nextLabel.trim() }) });
                showToast('Session label updated');
                loadLoginSessions();
              } catch {
                showToast('Failed to update label');
              }
            };

            const historyBtn = document.createElement('button');
            historyBtn.type = 'button';
            historyBtn.textContent = 'History';
            historyBtn.style.cssText = 'background:none;border:1px solid var(--bg-4);color:var(--text-1);border-radius:6px;padding:4px 10px;font-size:11px;cursor:pointer;white-space:nowrap;';
            historyBtn.onclick = () => openLoginSessionHistory(s);
            actionCol.appendChild(labelBtn);
            actionCol.appendChild(historyBtn);

            if (!s.isCurrent) {
              const revokeBtn = document.createElement('button');
              revokeBtn.type = 'button';
              revokeBtn.textContent = 'Revoke';
              revokeBtn.style.cssText = 'background:none;border:1px solid rgba(220,38,38,0.4);color:#ef4444;border-radius:6px;padding:4px 10px;font-size:11px;cursor:pointer;white-space:nowrap;';
              revokeBtn.onclick = async () => {
                revokeBtn.disabled = true; revokeBtn.textContent = '...';
                try {
                  await apiFetch(`/api/login/sessions/${s.id}`, { method: 'DELETE' });
                  showToast('Session revoked'); loadLoginSessions();
                } catch { revokeBtn.disabled = false; revokeBtn.textContent = 'Revoke'; }
              };
              actionCol.appendChild(revokeBtn);
            }
            row.appendChild(icon);
            row.appendChild(info);
            row.appendChild(actionCol);
            listEl.appendChild(row);
          });
        } catch (e) {
          listEl.innerHTML = '<div style="color:#ef4444;font-size:12px;">' + escapeHtml(e.message || 'Failed') + '</div>';
        }
      }
      loadLoginSessions();

    } else if (tab === 'links') {
      if (typeof canManageMagicLinks === 'function' && !canManageMagicLinks()) {
        body.innerHTML = '<div style="color:var(--text-2);font-size:13px;">Magic link management is not available for this account.</div>';
        return;
      }
      body.innerHTML = '<div style="color:var(--text-2);font-size:13px;">Loading...</div>';
      try {
        const res = await apiFetch('/api/my-links');
        const d = await res.json();
        body.innerHTML = '';
        const links = d.success ? (d.data || []) : [];

        // â”€â”€ Summary bar â”€â”€
        const summary = document.createElement('div');
        summary.style.cssText = 'display:flex;gap:10px;margin-bottom:16px;flex-wrap:wrap;';
        const counts = { pending: 0, used: 0, expired: 0 };
        links.forEach(l => { if (counts[l.status] !== undefined) counts[l.status]++; });
        [
          { label: 'Total', val: links.length, color: 'var(--text-1)' },
          { label: 'Active', val: counts.pending, color: '#00a884' },
          { label: 'Used', val: counts.used, color: '#8696a0' },
          { label: 'Expired', val: counts.expired, color: '#ef4444' },
        ].forEach(({ label, val, color }) => {
          const box = document.createElement('div');
          box.style.cssText = `flex:1;min-width:60px;background:var(--bg-0);border-radius:8px;padding:10px 12px;text-align:center;`;
          box.innerHTML = `<div style="font-size:20px;font-weight:700;color:${color};">${val}</div><div style="font-size:11px;color:var(--text-2);margin-top:2px;">${label}</div>`;
          summary.appendChild(box);
        });
        body.appendChild(summary);

        if (!links.length) {
          const empty = document.createElement('div');
          empty.style.cssText = 'color:var(--text-2);font-size:13px;text-align:center;padding:24px 0;';
          empty.innerHTML = '<i class="bi bi-link-45deg" style="font-size:28px;display:block;margin-bottom:8px;opacity:0.4;"></i>No links created yet.';
          body.appendChild(empty);
          return;
        }

        // â”€â”€ Table â”€â”€
        const table = document.createElement('table');
        table.style.cssText = 'width:100%;border-collapse:collapse;font-size:13px;';
        const thead = document.createElement('thead');
        thead.innerHTML = `<tr style="border-bottom:1px solid var(--bg-3);">
          <th style="text-align:left;padding:6px 8px;color:var(--text-2);font-weight:600;font-size:11px;text-transform:uppercase;">Label</th>
          <th style="text-align:left;padding:6px 8px;color:var(--text-2);font-weight:600;font-size:11px;text-transform:uppercase;">Type</th>
          <th style="text-align:left;padding:6px 8px;color:var(--text-2);font-weight:600;font-size:11px;text-transform:uppercase;">Status</th>
          <th style="text-align:left;padding:6px 8px;color:var(--text-2);font-weight:600;font-size:11px;text-transform:uppercase;">Expires</th>
          <th style="padding:6px 8px;"></th>
        </tr>`;
        table.appendChild(thead);
        const tbody = document.createElement('tbody');

        const statusStyle = { pending: 'color:#00a884', used: 'color:#8696a0', expired: 'color:#ef4444' };
        const statusLabel = { pending: 'Active', used: 'Used', expired: 'Expired' };

        links.forEach(link => {
          const tr = document.createElement('tr');
          tr.style.cssText = 'border-bottom:1px solid var(--bg-3);';
          const expiresText = link.expires_at
            ? new Date(link.expires_at).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
            : 'Never';
          const typeText = link.type === 'user' ? 'User Link' : 'Session Link';
          const linkSessionLabel = link.session_id && typeof getSessionPhoneFirstLabel === 'function'
            ? (getSessionPhoneFirstLabel(link.session_id) || link.session_id)
            : link.session_id;
          const sessionText = linkSessionLabel ? `<div style="font-size:11px;color:var(--text-2);margin-top:1px;">${escapeHtml(linkSessionLabel)}</div>` : '';
          tr.innerHTML = `
            <td style="padding:8px 8px;color:var(--text-1);max-width:140px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(link.label || '-')}${sessionText}</td>
            <td style="padding:8px 8px;color:var(--text-2);">${typeText}</td>
            <td style="padding:8px 8px;${statusStyle[link.status] || ''};">${statusLabel[link.status] || link.status}</td>
            <td style="padding:8px 8px;color:var(--text-2);white-space:nowrap;">${expiresText}</td>
            <td style="padding:8px 8px;text-align:right;"></td>`;
          const revokeBtn = document.createElement('button');
          revokeBtn.type = 'button';
          revokeBtn.textContent = 'Revoke';
          revokeBtn.style.cssText = 'background:none;border:1px solid var(--bg-4);color:#ef4444;border-radius:6px;padding:3px 10px;font-size:11px;cursor:pointer;white-space:nowrap;';
          revokeBtn.onclick = async () => {
            if (!confirm(`Revoke "${link.label || link.token.slice(0, 8) + '...'}"?`)) return;
            try {
              const r = await apiFetch(`/api/my-links/${link.type}/${link.token}`, { method: 'DELETE' });
              const rd = await r.json();
              if (rd.success) { tr.remove(); showToast('Link revoked'); } else showToast(rd.message || 'Failed');
            } catch { showToast('Error'); }
          };
          tr.querySelector('td:last-child').appendChild(revokeBtn);
          tbody.appendChild(tr);
        });

        table.appendChild(tbody);
        body.appendChild(table);
      } catch { body.innerHTML = '<div style="color:#ef4444;font-size:13px;">Failed to load links.</div>'; }

    } else if (tab === 'apikey') {
      const note = document.createElement('div');
      note.style.cssText = 'font-size:12px;color:var(--text-2);margin-bottom:14px;line-height:1.5;';
      note.textContent = 'Your API key is used to authenticate API requests to WhatsApp sessions assigned to your account.';
      body.appendChild(note);

      const keyWrap = document.createElement('div');
      keyWrap.style.cssText = 'display:flex;gap:8px;align-items:center;';
      const keyInput = document.createElement('input');
      keyInput.type = 'text';
      keyInput.readOnly = true;
      keyInput.value = 'Click Reveal to load';
      keyInput.style.cssText = 'flex:1;background:var(--bg-0);border:1px solid var(--bg-4);border-radius:8px;padding:8px 12px;color:var(--text-1);font-size:12px;outline:none;font-family:monospace;';
      let currentApiKey = null;
      async function loadApiKey() {
        const res = await apiFetch('/api/api-key');
        const data = await res.json();
        if (!data.success) throw new Error(data.message || 'Failed to load API key');
        currentApiKey = data.data?.apiKey || null;
        keyInput.value = currentApiKey || '(no key)';
      }
      const revealBtn = document.createElement('button');
      revealBtn.type = 'button';
      revealBtn.textContent = 'Reveal';
      revealBtn.style.cssText = 'background:var(--bg-3);border:none;color:var(--text-1);border-radius:8px;padding:8px 12px;cursor:pointer;';
      revealBtn.onclick = async () => {
        revealBtn.disabled = true;
        const prev = revealBtn.textContent;
        revealBtn.textContent = '...';
        try { await loadApiKey(); } catch (err) { showToast(err.message || 'Failed to load API key'); }
        revealBtn.textContent = prev;
        revealBtn.disabled = false;
      };
      const copyBtn = document.createElement('button');
      copyBtn.type = 'button';
      copyBtn.innerHTML = '<i class="bi bi-clipboard"></i>';
      copyBtn.style.cssText = 'background:var(--bg-3);border:none;color:var(--text-1);border-radius:8px;padding:8px 12px;cursor:pointer;';
      copyBtn.title = 'Copy';
      copyBtn.onclick = async () => {
        try {
          if (!currentApiKey) await loadApiKey();
          if (!currentApiKey) return;
          navigator.clipboard.writeText(currentApiKey).then(() => showToast('Copied!'));
        } catch (err) { showToast(err.message || 'Failed to load API key'); }
      };
      keyWrap.appendChild(keyInput);
      keyWrap.appendChild(revealBtn);
      keyWrap.appendChild(copyBtn);
      body.appendChild(keyWrap);

      const resetBtn = document.createElement('button');
      resetBtn.type = 'button';
      resetBtn.style.cssText = 'margin-top:12px;background:var(--bg-3);border:1px solid var(--bg-4);color:#ef4444;border-radius:8px;padding:8px 16px;cursor:pointer;font-size:13px;';
      resetBtn.textContent = 'Reset API key';
      resetBtn.onclick = async () => {
        if (!confirm('Regenerate your API key? Your existing key will stop working.')) return;
        try {
          const res = await apiFetch('/api/api-key/reset', {
            method: 'POST',
            body: JSON.stringify({}),
          });
          const data = await res.json();
          if (!data.success) { showToast('Failed: ' + data.message); return; }
          currentApiKey = data.data?.apiKey || null;
          keyInput.value = currentApiKey || '(no key)';
          showToast('API key reset');
        } catch (err) { showToast('Error: ' + err.message); }
      };
      body.appendChild(resetBtn);

      const roleWrap = document.createElement('div');
      roleWrap.style.cssText = 'margin-top:16px;padding:12px;background:var(--bg-0);border-radius:8px;font-size:12px;color:var(--text-2);';
      roleWrap.innerHTML = `<div>Role: <span style="color:#00a884">${escapeHtml(state.user?.role || 'user')}</span></div>`;
      body.appendChild(roleWrap);
    } else if (tab === 'security') {
      // P3-SEC-3: TOTP 2FA management
      body.innerHTML = '';
      const statusDiv = document.createElement('div');
      statusDiv.style.cssText = 'margin-bottom:16px;padding:12px;background:var(--bg-0);border-radius:8px;font-size:13px;';
      statusDiv.textContent = 'Loading 2FA status...';
      body.appendChild(statusDiv);

      const btnEnable = document.createElement('button');
      btnEnable.type = 'button';
      btnEnable.style.cssText = 'background:#00a884;border:none;color:#fff;border-radius:8px;padding:8px 18px;font-size:13px;cursor:pointer;margin-right:8px;';
      btnEnable.textContent = 'Enable 2FA';

      const btnDisable = document.createElement('button');
      btnDisable.type = 'button';
      btnDisable.style.cssText = 'background:var(--bg-3);border:1px solid #ef4444;color:#ef4444;border-radius:8px;padding:8px 18px;font-size:13px;cursor:pointer;';
      btnDisable.textContent = 'Disable 2FA';

      const actionsDiv = document.createElement('div');
      actionsDiv.style.cssText = 'display:flex;gap:8px;margin-bottom:16px;';
      actionsDiv.appendChild(btnEnable);
      actionsDiv.appendChild(btnDisable);
      body.appendChild(actionsDiv);

      const qrDiv = document.createElement('div');
      qrDiv.style.cssText = 'display:none;';
      body.appendChild(qrDiv);

      // Check 2FA status
      (async () => {
        try {
          const profileRes = await apiFetch('/api/profile');
          const profileData = await profileRes.json();
          const totpEnabled = profileData.data?.totp_enabled;
          statusDiv.innerHTML = totpEnabled
            ? '<span style="color:#00a884;">2FA is <b>enabled</b> on your account.</span>'
            : '<span style="color:var(--text-2);">2FA is <b>disabled</b>. Enable it to protect your account with a TOTP authenticator app.</span>';
          btnEnable.style.display = totpEnabled ? 'none' : '';
          btnDisable.style.display = totpEnabled ? '' : 'none';
        } catch { statusDiv.textContent = 'Could not load 2FA status.'; }
      })();

      btnEnable.onclick = async () => {
        btnEnable.disabled = true; btnEnable.textContent = 'Loading...';
        try {
          const r = await apiFetch('/api/2fa/setup');
          const d = await r.json();
          if (!d.success) { showToast(d.message || '2FA setup unavailable'); return; }
          qrDiv.style.display = '';
          qrDiv.innerHTML = `<div style="color:var(--text-1);margin-bottom:8px;font-size:13px;">Scan this QR code with your authenticator app, then enter the 6-digit code to confirm:</div>
            <img src="${d.data.qrCode}" style="width:180px;height:180px;border-radius:8px;margin-bottom:12px;" alt="QR Code">
            <div style="margin-bottom:8px;font-size:12px;color:var(--text-2);">Secret: <code style="color:var(--text-1);">${d.data.secret}</code></div>
            <div style="display:flex;gap:8px;align-items:center;">
              <input id="_totpVerifyInput" type="text" maxlength="6" placeholder="6-digit code" style="width:140px;background:var(--bg-3);border:1px solid var(--bg-4);border-radius:8px;padding:7px 12px;color:var(--text-1);font-size:14px;outline:none;letter-spacing:3px;" autocomplete="one-time-code">
              <button type="button" id="_totpVerifyBtn" style="background:#00a884;border:none;color:#fff;border-radius:8px;padding:7px 16px;font-size:13px;cursor:pointer;">Verify & Enable</button>
            </div>`;
          const _secret = d.data.secret;
          document.getElementById('_totpVerifyBtn').onclick = async () => {
            const token = document.getElementById('_totpVerifyInput').value.trim();
            if (!token || token.length !== 6) { showToast('Enter 6-digit code'); return; }
            const vr = await apiFetch('/api/2fa/verify-setup', { method: 'POST', body: JSON.stringify({ token, secret: _secret }) });
            const vd = await vr.json();
            if (vd.success) { showToast('2FA enabled!'); overlay.remove(); }
            else showToast(vd.message || 'Invalid code');
          };
        } catch (e) { showToast('Error: ' + e.message); }
        btnEnable.disabled = false; btnEnable.textContent = 'Enable 2FA';
      };

      btnDisable.onclick = async () => {
        const token = prompt('Enter your current 6-digit TOTP code to disable 2FA:');
        if (!token) return;
        try {
          const r = await apiFetch('/api/2fa/disable', { method: 'POST', body: JSON.stringify({ token }) });
          const d = await r.json();
          if (d.success) { showToast('2FA disabled'); overlay.remove(); }
          else showToast(d.message || 'Invalid code');
        } catch (e) { showToast('Error: ' + e.message); }
      };
    } else if (tab === 'webhooks') {
      // â”€â”€ Webhooks tab â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
      const title = document.createElement('div');
      title.style.cssText = 'font-size:13px;color:var(--text-2);margin-bottom:16px;';
      title.textContent = 'Manage webhook endpoints for your WhatsApp sessions. Each session can have its own webhook URLs.';
      body.appendChild(title);

      if (!state.activeSessionId) {
        body.insertAdjacentHTML('beforeend', '<div style="color:var(--text-2);font-size:13px;padding:16px 0;">Select a session first to manage its webhooks.</div>');
        return;
      }

      const sessionId = state.activeSessionId;
      const activeSession = (state.sessions || []).find((session) => session?.sessionId === sessionId) || { sessionId };
      const sessionDisplay = typeof getSessionPhoneFirstLabel === 'function'
        ? (getSessionPhoneFirstLabel(activeSession) || sessionId)
        : (activeSession.phoneNumber || activeSession.phone || sessionId);
      const sessionLabel = document.createElement('div');
      sessionLabel.style.cssText = 'font-size:12px;color:#00a884;margin-bottom:12px;font-weight:500;';
      sessionLabel.innerHTML = '<i class="bi bi-phone me-1"></i>' + escapeHtml(sessionDisplay);
      body.appendChild(sessionLabel);

      // Add webhook form
      const addForm = document.createElement('div');
      addForm.style.cssText = 'display:flex;gap:8px;margin-bottom:16px;flex-wrap:wrap;';
      const urlInp = document.createElement('input'); urlInp.type = 'url';
      urlInp.placeholder = 'https://your-server.com/webhook';
      urlInp.style.cssText = 'flex:1;background:var(--bg-3);border:1px solid var(--bg-4);border-radius:8px;padding:8px 12px;color:var(--text-1);font-size:13px;outline:none;min-width:220px;box-sizing:border-box;';
      const addBtn = document.createElement('button'); addBtn.type = 'button';
      addBtn.style.cssText = 'background:#00a884;border:none;color:#fff;border-radius:8px;padding:8px 16px;font-size:13px;cursor:pointer;flex-shrink:0;';
      addBtn.textContent = 'Add';
      addBtn.onclick = async () => {
        const url = urlInp.value.trim();
        if (!url || !url.startsWith('http')) return showToast('Enter a valid URL');
        try {
          const r = await apiFetch('/api/sessions/' + sessionId + '/webhooks', { method: 'POST', body: JSON.stringify({ url }) });
          const d = await r.json();
          if (d.success) { urlInp.value = ''; loadWebhooks(); showToast('Webhook added'); }
          else showToast(d.message || 'Failed');
        } catch (e) { showToast(e.message); }
      };
      addForm.appendChild(urlInp); addForm.appendChild(addBtn); body.appendChild(addForm);

      // Retry config
      const retrySection = document.createElement('div');
      retrySection.style.cssText = 'background:var(--bg-2);border-radius:8px;padding:12px;margin-bottom:16px;';
      retrySection.innerHTML = '<div style="font-size:12px;font-weight:600;color:var(--text-1);margin-bottom:10px;">Retry Configuration</div>';
      const retryRow = document.createElement('div'); retryRow.style.cssText = 'display:flex;gap:16px;flex-wrap:wrap;';
      function retryField(label, key, defaultVal, min, max) {
        const wrap = document.createElement('div'); wrap.style.cssText = 'display:flex;flex-direction:column;gap:4px;';
        const lbl = document.createElement('span'); lbl.style.cssText = 'font-size:11px;color:var(--text-2);'; lbl.textContent = label;
        const inp = document.createElement('input'); inp.type = 'number'; inp.min = min; inp.max = max;
        inp.value = getPref('webhook_' + key, defaultVal);
        inp.style.cssText = 'width:80px;background:var(--bg-3);border:1px solid var(--bg-4);border-radius:6px;padding:5px 8px;color:var(--text-1);font-size:13px;text-align:center;';
        inp.onchange = () => saveUserPref('webhook_' + key, parseInt(inp.value, 10) || defaultVal);
        wrap.appendChild(lbl); wrap.appendChild(inp); return wrap;
      }
      retryRow.appendChild(retryField('Max Retries', 'max_retries', 3, 0, 10));
      retryRow.appendChild(retryField('Retry Interval (s)', 'retry_interval', 30, 5, 300));
      retryRow.appendChild(retryField('Timeout (s)', 'timeout', 10, 1, 60));
      retrySection.appendChild(retryRow);
      body.appendChild(retrySection);

      // Webhook list
      const listEl = document.createElement('div');
      body.appendChild(listEl);

      async function loadWebhooks() {
        listEl.innerHTML = '<div style="color:var(--text-2);font-size:12px;">Loading...</div>';
        try {
          const r = await apiFetch('/api/sessions/' + sessionId + '/webhooks');
          const d = await r.json(); listEl.innerHTML = '';
          const hooks = d.success ? (d.data || []) : [];
          if (!hooks.length) { listEl.innerHTML = '<div style="color:var(--text-2);font-size:13px;padding:8px 0;">No webhooks configured for this session.</div>'; return; }
          hooks.forEach(h => {
            const row = document.createElement('div');
            row.style.cssText = 'display:flex;align-items:center;gap:10px;padding:10px 12px;background:var(--bg-2);border-radius:8px;margin-bottom:6px;';
            const urlSpan = document.createElement('span'); urlSpan.style.cssText = 'flex:1;font-size:13px;color:var(--text-1);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;word-break:break-all;';
            urlSpan.textContent = h.url || h;
            const delBtn = document.createElement('button'); delBtn.type = 'button';
            delBtn.style.cssText = 'background:rgba(220,38,38,0.1);border:1px solid rgba(220,38,38,0.3);color:#ef4444;border-radius:6px;padding:4px 10px;font-size:12px;cursor:pointer;flex-shrink:0;';
            delBtn.textContent = 'Remove';
            delBtn.onclick = async () => {
              const url = h.url || h;
              const r = await apiFetch('/api/sessions/' + sessionId + '/webhooks', { method: 'DELETE', body: JSON.stringify({ url }) });
              const d = await r.json();
              if (d.success) { loadWebhooks(); showToast('Removed'); }
              else showToast(d.message || 'Failed');
            };
            row.appendChild(urlSpan); row.appendChild(delBtn); listEl.appendChild(row);
          });
        } catch (e) { listEl.innerHTML = '<div style="color:#ef4444;font-size:12px;">' + escapeHtml(e.message || 'Error') + '</div>'; }
      }
      loadWebhooks();
    }
  }

  renderTabContent(activeTab);
  overlay.appendChild(card);
  document.body.appendChild(overlay);
  // User settings is a form â€” no backdrop close to prevent accidental dismissal
}

// =============================================================
// Contacts cache loader (for unified name resolution)
// =============================================================
let _contactsCacheSessionId = null;
let _contactsCacheLoading = false;
async function loadContactsCache() {
  const sid = state.activeSessionId || state.sessions?.[0]?.sessionId;
  if (!sid) return;
  if (_contactsCacheLoading) return;
  if (_contactsCacheSessionId === sid && state.contactsByJid?.size) return;
  _contactsCacheLoading = true;
  try {
    const res = await apiFetch('/api/contacts', {
      method: 'POST',
      body: JSON.stringify({ sessionId: sid, limit: 2000, offset: 0, contactType: 'all' }),
    });
    const d = await res.json();
    if (d.success && Array.isArray(d.data?.contacts)) {
      state.contacts = d.data.contacts.map((contact) => {
        const displayRank = Number(contact?.displayNameRank ?? contact?.display_name_rank ?? 0) || 0;
        const savedDisplayName = displayRank >= 100
          ? (
              contact?.display_name ||
              contact?.displayName ||
              contact?.name ||
              null
            )
          : null;
        const secondaryFromName = !savedDisplayName && String(contact?.name || '').trim().startsWith('~')
          ? String(contact.name).trim().slice(1).trim()
          : null;
        const pushName =
          contact?.push_name ||
          contact?.pushName ||
          contact?.notify_name ||
          contact?.notify ||
          secondaryFromName ||
          null;
        return {
          id: contact?.id || contact?.jid || null,
          jid: contact?.jid || contact?.id || null,
          lid: contact?.lid || null,
          pn: contact?.pn || contact?.pnJid || contact?.phone || null,
          pnJid: contact?.pnJid || contact?.pn || null,
          phone: contact?.phone || contact?.pn || null,
          phoneNumber: contact?.phoneNumber || contact?.phone || contact?.pn || null,
          name: savedDisplayName || null,
          display_name: savedDisplayName || null,
          displayName: savedDisplayName || null,
          displayNameRank: displayRank,
          display_name_rank: displayRank,
          notify: contact?.notify || null,
          notify_name: contact?.notify_name || null,
          verified_name: contact?.verified_name || contact?.verifiedName || null,
          verifiedName: contact?.verifiedName || contact?.verified_name || null,
          shortName: contact?.shortName || contact?.notify_name || null,
          push_name: pushName,
          pushName,
          profilePicture: contact?.profilePicture || contact?.profile_picture || contact?.profilePicUrl || null,
          profilePicUrl: contact?.profilePicUrl || contact?.profilePicture || contact?.profile_picture || null,
        };
      });

      const activeSession = (state.sessions || []).find((session) => session?.sessionId === sid) || null;
      const selfPhone = String(activeSession?.phoneNumber || '').replace(/^\+/, '').replace(/\D/g, '');
      const selfName = String(activeSession?.name || '').trim();
      if (selfPhone) {
        const selfJid = `${selfPhone}@s.whatsapp.net`;
        const existingIndex = state.contacts.findIndex((contact) => (contact?.jid || contact?.id) === selfJid);
        const selfContact = {
          id: selfJid,
          jid: selfJid,
          lid: null,
          pn: selfPhone,
          pnJid: selfJid,
          phone: selfPhone,
          phoneNumber: selfPhone,
          name: selfName || null,
          display_name: selfName || null,
          displayName: selfName || null,
          displayNameRank: 100,
          display_name_rank: 100,
          notify: selfName || null,
          notify_name: selfName || null,
          verified_name: null,
          verifiedName: null,
          shortName: null,
          pushName: selfName || null,
          profilePicture: null,
        };
        if (existingIndex >= 0) {
          state.contacts[existingIndex] = {
            ...state.contacts[existingIndex],
            ...selfContact,
            name: selfName || state.contacts[existingIndex]?.name || null,
            display_name: selfName || state.contacts[existingIndex]?.display_name || null,
          };
        } else {
          state.contacts.push(selfContact);
        }
      }

      _contactsCacheSessionId = sid;
      if (typeof clearDisplayNameCache === 'function') clearDisplayNameCache();

      // Build lookup maps for O(1) resolveContact() (perf improvement for large chat lists)
      state.contactsByJid = new Map();
      state.contactsByPhone = new Map(); // digits only
      state.contactsByLid = new Map();   // @lid and/or lid id

      const collectAliases = (contact) => {
        if (typeof _collectIdentityAliases === 'function') return _collectIdentityAliases(contact);
        const aliases = new Set();
        [
          contact?.jid,
          contact?.id,
          contact?.pnJid,
          contact?.lid,
        ].forEach((value) => {
          const normalized = typeof _normalizeJid === 'function'
            ? _normalizeJid(String(value || ''))
            : String(value || '');
          if (!normalized) return;
          aliases.add(normalized);
        });
        return [...aliases];
      };

      (state.contacts || []).forEach((c) => {
        const aliases = collectAliases(c);
        aliases.forEach((alias) => {
          if (!alias) return;
          if (!state.contactsByJid.has(alias)) state.contactsByJid.set(alias, c);
          if (alias.endsWith('@lid') && !state.contactsByLid.has(alias)) state.contactsByLid.set(alias, c);
        });

        // Phone digits lookup: prefer explicit phone field, fall back to JID prefix
        const phoneDigits = typeof _extractIdentityPhone === 'function'
          ? _extractIdentityPhone(c?.pn, c?.phone, c?.phoneNumber, c?.pnJid, c?.jid, c?.id)
          : String(c?.pn || c?.phone || c?.phoneNumber || '').replace(/@.*/, '').replace(/^\+/, '').replace(/\D/g, '');
        if (phoneDigits && !state.contactsByPhone.has(phoneDigits)) state.contactsByPhone.set(phoneDigits, c);
      });
    }
  } catch { /* degrades gracefully */ }
  finally { _contactsCacheLoading = false; }
}

let _communityMapTs = 0;
let _communityMapLoading = false;
const COMMUNITY_MAP_CACHE_TTL = 5 * 60 * 1000;
function _communityParticipantCount(group) {
  if (!group) return 0;
  const direct = Number(group.participantCount || group.participantsCount || 0) || 0;
  if (direct) return direct;
  return Array.isArray(group.participants) ? group.participants.length : 0;
}

function _communitySiblingRows(comm = {}) {
  const announcementGroup = comm.announcementGroup || comm.announcementId || null;
  const siblingMap = new Map();
  [
    ...(Array.isArray(comm.subgroups) ? comm.subgroups : []),
    ...(Array.isArray(comm.linkedGroups) ? comm.linkedGroups : []),
    ...(Array.isArray(comm.groups) ? comm.groups : []),
  ].forEach((sg) => {
    const id = String(sg?.id || '').trim();
    if (!id) return;
    siblingMap.set(id, {
      ...sg,
      id,
      linkedParent: sg.linkedParent || sg.communityId || comm.id || null,
      communityId: sg.communityId || sg.linkedParent || comm.id || null,
      name: sg.name || sg.subject || id,
      profilePicture: sg.profilePicture || sg.picture || null,
      participantCount: _communityParticipantCount(sg),
      isAnnouncement: !!(sg.isAnnouncement || sg.isCommunityAnnounce || sg.announce || (announcementGroup && id === announcementGroup)),
      isCommunityAnnounce: !!(sg.isCommunityAnnounce || (announcementGroup && id === announcementGroup)),
    });
  });
  return [...siblingMap.values()];
}

function shouldForceCommunityMapRefreshForChat(chatId) {
  if (!chatId) return false;
  const entry = state.communityMap?.[chatId] || null;
  if (!entry) return true;
  const siblings = Array.isArray(entry.siblings) ? entry.siblings : [];
  if (siblings.length > 1) return false;
  const activeChat = (state.chats || []).find((chat) => chat.id === chatId)
    || (state.activeChatInfo?.id === chatId ? state.activeChatInfo : null);
  return !!(
    entry.communityId
    || activeChat?.communityId
    || activeChat?.linkedParent
    || activeChat?.isCommunityAnnounce
    || activeChat?.isDefaultSubgroup
  );
}

function _refreshActiveCommunityUi(chatId) {
  if (!chatId || state.activeChatId !== chatId) return;
  if (typeof _renderCommunityBar === 'function') _renderCommunityBar(chatId);
  const activeChat = (state.chats || []).find((chat) => chat.id === chatId)
    || (state.activeChatInfo?.id === chatId ? state.activeChatInfo : null);
  if (activeChat && typeof updateChatHeader === 'function') updateChatHeader(activeChat);
  const pane = document.getElementById('infoPane');
  const infoName = document.getElementById('infoName');
  const infoPhone = document.getElementById('infoPhone');
  const infoMeta = document.getElementById('infoMeta');
  const infoTabBar = document.getElementById('infoTabBar');
  if (
    state.activeChatInfo?.id === chatId
    && state.communityMap?.[chatId]
    && pane
    && infoName
    && infoPhone
    && infoMeta
    && typeof _applyChatInfoData === 'function'
  ) {
    _applyChatInfoData(state.activeChatInfo, {
      pane,
      infoName,
      infoPhone,
      infoMeta,
      infoTabBar,
      preserveActiveTab: true,
    });
  }
}

function _communityMapCacheKey(sessionId) {
  return `community_map_${sessionId}`;
}

async function _hydrateCommunityMapFromCache(sessionId) {
  if (!sessionId || Object.keys(state.communityMap || {}).length > 0 || typeof _idbGetIfFresh !== 'function') return false;
  const cached = await _idbGetIfFresh(_communityMapCacheKey(sessionId));
  if (!cached || typeof cached !== 'object' || !Object.keys(cached).length) return false;
  state.communityMap = cached;
  _communityMapTs = Date.now();
  if (typeof renderChats === 'function') renderChats();
  _refreshActiveCommunityUi(state.activeChatId);
  return true;
}

async function loadCommunityMap(force = false) {
  const sid = state.activeSessionId || state.sessions?.[0]?.sessionId;
  if (!sid) return;
  if (window.MAGIC_MODE && typeof magicLinkAllowsScreen === 'function' && !magicLinkAllowsScreen('communities')) return;
  // 5-minute TTL cache to avoid hammering the API on every chat reload
  if (!force && _communityMapLoading) return;
  if (!force) await _hydrateCommunityMapFromCache(sid);
  if (!force && Date.now() - _communityMapTs < COMMUNITY_MAP_CACHE_TTL && Object.keys(state.communityMap || {}).length > 0) return;
  _communityMapLoading = true;
  try {
    const res = await apiFetch('/api/communities', {
      method: 'POST',
      disableBrowserCache: !!force,
      body: JSON.stringify(force ? { sessionId: sid, _refresh: Date.now() } : { sessionId: sid }),
    });
    const d = await res.json();
    if (!d.success) return;
    const map = {};
    (d.data?.communities || []).forEach(comm => {
      const communityName = (typeof pickMeaningfulDisplayName === 'function'
        ? pickMeaningfulDisplayName(comm.communityName, comm.displayName, comm.name, comm.subject)
        : '')
        || 'Community';
      const communityDescription = comm.description || '';
      const communityPicture = comm.picture || comm.profilePicture || comm.profilePicUrl || null;
      const announcementGroup = comm.announcementGroup || comm.announcementId || null;
      const siblings = _communitySiblingRows(comm);
      // Map every subgroup by its JID so header bar can find the community
      siblings.forEach((sg) => {
        const isAnnouncement = !!(sg.isAnnouncement || sg.isCommunityAnnounce || sg.announce || (announcementGroup && sg.id === announcementGroup));
        map[sg.id] = {
          communityId: comm.id,
          communityName,
          communityDescription,
          communityPicture,
          announcementGroup,
          announcementId: announcementGroup,
          isAnnouncement,
          isCommunityAnnounce: !!(sg.isCommunityAnnounce || (announcementGroup && sg.id === announcementGroup)),
          siblings,
        };
      });
      // Also map the community root itself so announcement-group chats resolve
      const existingRoot = map[comm.id] && typeof map[comm.id] === 'object' ? map[comm.id] : null;
      map[comm.id] = {
        ...(existingRoot || {}),
        communityId: comm.id,
        communityName,
        communityDescription,
        communityPicture,
        announcementGroup,
        announcementId: announcementGroup,
        isCommunity: true,
        isAnnouncement: !!(existingRoot?.isAnnouncement || comm.isAnnouncement || comm.announce || (announcementGroup && announcementGroup === comm.id)),
        isCommunityAnnounce: !!(existingRoot?.isCommunityAnnounce || (announcementGroup && announcementGroup === comm.id)),
        siblings,
      };
    });
    state.communityMap = map;
    _communityMapTs = Date.now();
    if (typeof _idbSet === 'function') _idbSet(_communityMapCacheKey(sid), map, COMMUNITY_MAP_CACHE_TTL);
    if (typeof renderChats === 'function') renderChats();
    _refreshActiveCommunityUi(state.activeChatId);
  } catch { /* degrades gracefully */ }
  finally { _communityMapLoading = false; }
}

// =============================================================
// Session picker popup
// =============================================================
