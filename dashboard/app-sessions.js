function generateRandomSessionId() {
  const prefix = 'session_';
  const randomPart = Math.random().toString(36).substring(2, 8);
  const tsPart = Date.now().toString(36);
  return `${prefix}${tsPart}_${randomPart}`;
}

let _autoCreatingSession = false;
let _sessionWatchdogTimer = null;
let _sessionWatchdogVisibilityBound = false;
let _qrFetchPromise = null;
let _qrFetchSessionId = '';
let _qrConnectPromise = null;
let _qrConnectSessionId = '';
const _qrConnectAttemptAt = new Map();
let _qrPollAttempt = 0;
const SESSION_WATCHDOG_INTERVAL_MS = Math.max(Number(window.WHATSAPI_SESSION_WATCHDOG_INTERVAL_MS || 15000) || 15000, 4000);
const QR_POLL_BASE_MS = Math.max(Number(window.WHATSAPI_QR_POLL_BASE_MS || 1500) || 1500, 750);
const QR_POLL_MAX_MS = Math.max(Number(window.WHATSAPI_QR_POLL_MAX_MS || 10000) || 10000, QR_POLL_BASE_MS);
const QR_RECONNECT_COOLDOWN_MS = Math.max(Number(window.WHATSAPI_QR_RECONNECT_COOLDOWN_MS || 12000) || 12000, 3000);
const PENDING_BOOTSTRAP_SESSION_KEY = 'whatsapi.pendingBootstrapSessionId';

function readPendingBootstrapSessionId() {
  try {
    const value = String(localStorage.getItem(PENDING_BOOTSTRAP_SESSION_KEY) || '').trim();
    return /^session_[A-Za-z0-9_-]+$/.test(value) ? value : '';
  } catch {
    return '';
  }
}

function writePendingBootstrapSessionId(sessionId = '') {
  const normalized = String(sessionId || '').trim();
  try {
    if (/^session_[A-Za-z0-9_-]+$/.test(normalized)) localStorage.setItem(PENDING_BOOTSTRAP_SESSION_KEY, normalized);
    else localStorage.removeItem(PENDING_BOOTSTRAP_SESSION_KEY);
  } catch {}
}

function getPendingBootstrapSessionId() {
  const pendingSessionId = String(state.activeSessionId || '').trim();
  const storedSessionId = readPendingBootstrapSessionId();
  if (!pendingSessionId) return storedSessionId;
  if (_autoCreatingSession || _qrScreenSessionId === pendingSessionId) return pendingSessionId;
  return storedSessionId;
}

function isQrOnboardingPinnedToSession(sessionId = '') {
  const normalizedSessionId = String(sessionId || '').trim();
  if (!normalizedSessionId) return false;
  const screen = document.getElementById('qrScreen');
  const screenVisible = !!screen && !screen.classList.contains('d-none');
  return _qrScreenSessionId === normalizedSessionId || (screenVisible && state.activeSessionId === normalizedSessionId);
}

/* Pairing is a modal (QR | pair code), never a page. If the user closes it,
   remember which instance's pairing was dismissed so rotating QR events and
   session refreshes cannot force it back open — only an explicit trigger
   ("Connect instance") re-opens it. */
let _pairingDismissedFor = null;

function _pairingIsDismissedFor(sessionId) {
  const dismissed = String(_pairingDismissedFor || '');
  if (!dismissed) return false;
  const sid = String(sessionId || state.activeSessionId || '');
  return !!sid && dismissed === sid;
}

function activateOnboardingSession(sessionId = '') {
  const normalizedSessionId = String(sessionId || '').trim();
  if (!normalizedSessionId) return;
  writePendingBootstrapSessionId(normalizedSessionId);
  if (typeof setActiveSessionId === 'function') setActiveSessionId(normalizedSessionId, { persist: true });
  else {
    state.activeSessionId = normalizedSessionId;
    if (typeof setActiveChatId === 'function') setActiveChatId(null);
    else state.activeChatId = null;
    if (typeof saveActiveChatState === 'function') saveActiveChatState();
  }
}

function setQrOnboardingState(stage = 'loading_qr', { sessionId = '', detail = '', meta = '' } = {}) {
  const screen = document.getElementById('qrScreen');
  if (screen) screen.dataset.stage = stage === 'pairing' ? 'pairing' : 'qr';
  const pillEl = document.getElementById('qrStagePill');
  const statusTitleEl = document.getElementById('qrStatusTitle');
  const statusDetailEl = document.getElementById('qrStatusDetail');
  const statusMetaEl = document.getElementById('qrStatusMeta');
  const qrSession = sessionId
    ? (state.sessions.find((item) => item?.sessionId === sessionId) || { sessionId })
    : null;
  const sessionLabel = qrSession
    ? (typeof getSessionPhoneFirstLabel === 'function'
      ? (getSessionPhoneFirstLabel(qrSession) || sessionId)
      : (qrSession.phoneNumber || qrSession.phone || sessionId))
    : '';
  const presets = {
    setup: {
      pill: 'Preparing instance',
      title: 'Setting up your instance',
      lead: 'Creating a secure workspace so this browser can request a fresh WhatsApp link.',
      note: 'This startup screen behaves like WhatsApp Web onboarding: the instance is prepared first, then the QR appears as soon as it is ready.',
      statusTitle: 'Creating secure workspace',
      statusDetail: detail || 'Generating the first device-link QR.',
      statusMeta: meta || 'Keep this tab open while WhatsApi prepares the QR handoff.',
    },
    loading_qr: {
      pill: 'Generating QR',
      title: 'Almost ready to link',
      lead: 'We are requesting a fresh QR code from WhatsApp for this session.',
      note: 'You do not need to reload the page. The QR code will appear automatically as soon as WhatsApp returns it.',
      statusTitle: 'Waiting for QR code',
      statusDetail: detail || 'Requesting the latest QR code for your phone link.',
      statusMeta: meta || (sessionLabel || 'A dedicated startup instance is being prepared.'),
    },
    qr_ready: {
      pill: 'Phone link',
      title: 'Link an instance',
      lead: 'Open WhatsApp on your phone and scan the code to finish connecting this instance.',
      note: 'After the scan completes, WhatsApi opens this instance and starts syncing the first chat data.',
      statusTitle: 'QR code ready',
      statusDetail: detail || 'Scan this code from Linked Devices in WhatsApp.',
      statusMeta: meta || (sessionLabel || 'This QR stays valid until WhatsApp rotates it.'),
    },
    pairing: {
      pill: 'Pair code',
      title: 'Link with a phone number',
      lead: 'Use WhatsApp’s phone-number linking flow if you prefer entering a code instead of scanning a QR.',
      note: 'Request the pairing code below, then enter it from WhatsApp on your phone under Linked Devices.',
      statusTitle: 'Phone number pairing',
      statusDetail: detail || 'Waiting for your phone number to request an 8-digit code.',
      statusMeta: meta || (sessionLabel || 'The pairing code is generated on demand.'),
    },
    error: {
      pill: 'Needs attention',
      title: 'We could not finish linking this instance',
      lead: 'The startup instance is still here, but the latest QR request did not complete cleanly.',
      note: 'You can retry from this screen. WhatsApi will keep using the same pending startup instance instead of creating a duplicate one.',
      statusTitle: 'QR load failed',
      statusDetail: detail || 'Something interrupted the QR request.',
      statusMeta: meta || 'Retry when your network and WhatsApp connection are available again.',
    },
  };
  const next = presets[stage] || presets.loading_qr;
  if (pillEl) pillEl.textContent = next.pill;
  if (statusTitleEl) statusTitleEl.textContent = next.statusTitle;
  if (statusDetailEl) statusDetailEl.textContent = next.statusDetail;
  if (statusMetaEl) statusMetaEl.textContent = next.statusMeta;
  // Drive the headline copy too — previously these preset fields wrote to
  // nothing (static markup), leaving stale titles like "Link your phone…"
  // on the error/pairing stages.
  const titleEl = document.getElementById('qrScreenTitle');
  const leadEl = document.getElementById('qrScreenLead');
  if (titleEl && next.title) titleEl.textContent = next.title;
  if (leadEl && next.lead) leadEl.textContent = next.lead;
  // Hide the scan-steps list on the phone-number pairing stage — QR steps
  // are misleading when the user chose code-based linking.
  const stepsWrap = document.getElementById('qrScreenStepsWrap');
  if (stepsWrap) stepsWrap.style.display = stage === 'pairing' ? 'none' : '';
}

function setQrBoxReloadState({ enabled = false, loading = false } = {}) {
  const box = document.getElementById('qrCodeBox');
  if (!box) return;
  const actionable = !!enabled && !loading;
  box.dataset.reloadable = actionable ? '1' : '0';
  box.dataset.loading = loading ? '1' : '0';
  box.classList.toggle('qr-code-box-actionable', actionable);
  box.tabIndex = actionable ? 0 : -1;
  box.setAttribute('role', actionable ? 'button' : 'img');
  box.setAttribute('aria-label', actionable ? 'Load QR code' : 'WhatsApp QR code');
  box.title = actionable ? 'Click to load QR code' : '';
}

function _isSessionWatchdogNeeded() {
  if (window.MAGIC_MODE) return false;
  const active = state.sessions.find((s) => s.sessionId === state.activeSessionId) || null;
  if (!active) return false;
  const status = typeof getSessionConnectionStatus === 'function'
    ? getSessionConnectionStatus(active)
    : String(active.status || active.connectionStatus || '').trim().toLowerCase();
  return status !== 'connected';
}

function syncSessionWatchdog() {
  const needed = _isSessionWatchdogNeeded();
  if (document.visibilityState === 'hidden') {
    if (_sessionWatchdogTimer) {
      clearInterval(_sessionWatchdogTimer);
      _sessionWatchdogTimer = null;
    }
    if (!_sessionWatchdogVisibilityBound) {
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState !== 'visible') return;
        if (_isSessionWatchdogNeeded()) {
          loadSessions({ forceBootstrap: true }).catch(() => {});
        }
        syncSessionWatchdog();
      });
      _sessionWatchdogVisibilityBound = true;
    }
    return;
  }
  if (needed && !_sessionWatchdogTimer) {
    _sessionWatchdogTimer = setInterval(() => {
      if (document.visibilityState === 'hidden') {
        syncSessionWatchdog();
        return;
      }
      if (!_isSessionWatchdogNeeded()) {
        clearInterval(_sessionWatchdogTimer);
        _sessionWatchdogTimer = null;
        return;
      }
      loadSessions().catch(() => {});
    }, SESSION_WATCHDOG_INTERVAL_MS);
    if (typeof _sessionWatchdogTimer.unref === 'function') {
      _sessionWatchdogTimer.unref();
    }
  } else if (!needed && _sessionWatchdogTimer) {
    clearInterval(_sessionWatchdogTimer);
    _sessionWatchdogTimer = null;
  }
}

function getSessionUserPhone(phone) {
  if (!phone) return '';
  return String(phone).startsWith('+') ? String(phone) : `+${phone}`;
}

function getSessionUserLabel(user) {
  if (!user) return 'User';
  return user.name || user.email || getSessionUserPhone(user.phone) || user.username || (user.id != null ? `User ${user.id}` : 'User');
}

function getSessionUserSecondary(user) {
  if (!user) return '';
  return [user.email || '', getSessionUserPhone(user.phone)].filter(Boolean).join(' / ');
}

function hasMeaningfulSessionIdentity(session) {
  if (!session) return false;
  const sessionId = String(session.sessionId || '').trim();
  const phoneNumber = String(session.phoneNumber || '').trim();
  const name = String(session.name || '').trim();
  const metadataLabel = String(session.metadata?.label || '').trim();
  const metadataName = String(session.metadata?.name || '').trim();
  if (phoneNumber || name) return true;
  if (metadataLabel && metadataLabel !== sessionId) return true;
  if (metadataName && metadataName !== sessionId) return true;
  return false;
}

function isReusableBootstrapSession(session) {
  if (!session) return false;
  const sessionId = String(session.sessionId || '').trim();
  if (!sessionId || !sessionId.startsWith('session_')) return false;
  if (typeof isSessionConnectedState === 'function' ? isSessionConnectedState(session) : session.isConnected) return false;
  if (hasMeaningfulSessionIdentity(session)) return false;
  const status = String(session.status || session.connectionStatus || '').trim().toLowerCase();
  if (!['connecting', 'qr_ready', 'disconnected', 'logged_out'].includes(status)) return false;
  const metadataLabel = String(session.metadata?.label || '').trim();
  if (metadataLabel && metadataLabel !== sessionId) return false;
  return true;
}

function findReusableBootstrapSession(sessions = state.sessions) {
  const rows = Array.isArray(sessions) ? sessions.filter(isReusableBootstrapSession) : [];
  if (!rows.length) return null;
  return rows
    .map((session, index) => ({
      session,
      index,
      qrUpdatedAt: Number(session?.qrUpdatedAt || 0) || 0,
    }))
    .sort((a, b) => (b.qrUpdatedAt - a.qrUpdatedAt) || (b.index - a.index))[0]?.session || null;
}

function sessionSelectionScore(session) {
  if (!session) return -1;
  let score = 0;
  const status = String(session.status || session.connectionStatus || '').trim().toLowerCase();
  if (typeof isSessionConnectedState === 'function' ? isSessionConnectedState(session) : session.isConnected) score += 1000;
  if (status === 'connecting') score += 700;
  else if (status === 'qr_ready') score += 550;
  else if (status === 'disconnected') score += 250;
  else if (status === 'logged_out') score += 50;
  if (hasMeaningfulSessionIdentity(session)) score += 120;
  if (String(session.phoneNumber || '').trim()) score += 40;
  if (String(session.name || '').trim()) score += 30;
  return score;
}

function getLatestKnownSession(sessions = state.sessions) {
  const rows = Array.isArray(sessions) ? sessions.filter(Boolean) : [];
  if (!rows.length) return null;
  return rows
    .map((session, index) => ({ session, index, score: sessionSelectionScore(session) }))
    .sort((a, b) => (b.score - a.score) || (b.index - a.index))[0]?.session || null;
}

function findSessionUserByIdentity(users, rawValue) {
  const value = String(rawValue || '').trim();
  if (!value) return null;
  const normalized = value.toLowerCase();
  const normalizedDigits = value.replace(/\D/g, '');
  return users.find((user) => {
    const phoneDigits = String(user.phone || '').replace(/\D/g, '');
    return (
      String(user.id) === value ||
      String(user.email || '').toLowerCase() === normalized ||
      String(user.name || '').toLowerCase() === normalized ||
      String(user.username || '').toLowerCase() === normalized ||
      (normalizedDigits && phoneDigits === normalizedDigits)
    );
  }) || null;
}

async function createNewSession({ preferReuse = false } = {}) {
  if (_autoCreatingSession) return;
  if (preferReuse) {
    const reusable = findReusableBootstrapSession();
    if (reusable?.sessionId) {
      activateOnboardingSession(reusable.sessionId);
      if (socket) socket.emit('subscribe', reusable.sessionId);
      showQrScreen(reusable.sessionId);
      setQrOnboardingState('loading_qr', {
        sessionId: reusable.sessionId,
        detail: 'Reusing your pending startup instance and asking WhatsApp for a fresh QR code.',
      });
      await fetchAndDisplayQr(reusable.sessionId);
      return;
    }
  }
  _autoCreatingSession = true;
  setQrBoxReloadState({ enabled: false, loading: true });
  const sessionId = generateRandomSessionId();
  try {
    activateOnboardingSession(sessionId);
    if (socket) socket.emit('subscribe', sessionId);
    showQrScreen(sessionId);
    setQrOnboardingState('setup', {
      sessionId,
      detail: 'Creating a brand-new startup instance for your first phone link.',
    });
    if (typeof window._setAppLoadingState === 'function') {
      window._setAppLoadingState({
        stage: 'linking',
        kicker: 'Phone link',
        title: 'Preparing your first instance',
        detail: 'Creating a secure startup instance and waiting for WhatsApp to issue a QR code.',
        hint: 'This only happens during first setup or when you explicitly add a new session.',
      });
    }

    // Show loading state in QR box while backend initialises
    const box = document.getElementById('qrCodeBox');
    if (box) box.innerHTML = '<div class="qr-code-loading"><i class="bi bi-arrow-clockwise"></i> Connecting...</div>';
    const caption = document.getElementById('qrScreenCaption');
    if (caption) caption.textContent = 'Setting up session...';

    const res = await apiFetch(`/api/sessions/${sessionId}/connect`, {
      method: 'POST',
      body: JSON.stringify({ metadata: { label: sessionId } }),
    });
    const data = await res.json();
    if (!data.success) {
      // Plan limit hit: guide the user straight to the pricing packages.
      if (Number(res.status) === 402 || data?.data?.upgradeRequired) {
        if (typeof showToast === 'function') showToast(data.message || 'Instance limit reached — upgrade to link more numbers', 3600, 'error');
        if (typeof openPricingOverlay === 'function') openPricingOverlay();
        if (typeof showDashboardHome === 'function') showDashboardHome();
        return;
      }
      setError(data.message || 'Failed to create instance');
      if (caption) caption.textContent = 'Connection failed - try again';
      return;
    }
    await loadSessions({ forceBootstrap: true });
    showQrScreen(sessionId);
    await fetchAndDisplayQr(sessionId);
  } catch (err) {
    setError(err.message || 'Failed to create instance');
  } finally {
    _autoCreatingSession = false;
    setQrBoxReloadState({ enabled: true, loading: false });
  }
}

async function loadQrCode() {
  let activeSession = state.sessions.find((session) => session.sessionId === state.activeSessionId) || null;
  if (!activeSession) {
    activeSession = getLatestKnownSession();
    if (activeSession?.sessionId) {
      state.activeSessionId = activeSession.sessionId;
    }
  }

  if (!activeSession) {
    const pendingSessionId = typeof getPendingBootstrapSessionId === 'function' ? getPendingBootstrapSessionId() : '';
    if (pendingSessionId) {
      activateOnboardingSession(pendingSessionId);
      showQrScreen(pendingSessionId);
      setQrOnboardingState('loading_qr', {
        sessionId: pendingSessionId,
        detail: 'Reopening your pending startup instance and waiting for the QR code.',
      });
      await fetchAndDisplayQr(pendingSessionId);
    } else {
      showQrScreen(null);
      setQrOnboardingState('setup', {
        detail: 'Preparing your first secure phone-link session.',
      });
      await createNewSession({ preferReuse: true });
    }
    return;
  }

  if (typeof isSessionConnectedState === 'function' ? isSessionConnectedState(activeSession) : activeSession.isConnected) {
    hideQrScreen();
    return;
  }

  setQrBoxReloadState({ enabled: false, loading: true });

  const box = document.getElementById('qrCodeBox');
  const caption = document.getElementById('qrScreenCaption');

  try {
    if (box) {
      box.classList.remove('d-none');
      box.innerHTML = '<div class="qr-code-loading"><i class="bi bi-arrow-clockwise"></i> Loading QR code...</div>';
    }
    if (caption) caption.textContent = 'Loading QR code...';
    setQrOnboardingState('loading_qr', {
      sessionId: activeSession.sessionId,
      detail: 'Refreshing the QR code for this session.',
    });

    const response = await apiFetch(`/api/sessions/${encodeURIComponent(activeSession.sessionId)}/connect`, {
      method: 'POST',
      body: JSON.stringify({ metadata: activeSession.metadata || {} }),
    });
    const data = await response.json();
    if (!data.success) {
      throw new Error(data.message || 'Failed to load QR code');
    }

    activateOnboardingSession(activeSession.sessionId);
    if (socket) socket.emit('subscribe', activeSession.sessionId);
    await loadSessions({ forceBootstrap: true });
    showQrScreen(activeSession.sessionId);
    await fetchAndDisplayQr(activeSession.sessionId);
  } catch (err) {
    if (caption) caption.textContent = 'Could not load QR code';
    setError(err.message || 'Failed to load QR code');
  } finally {
    const hasQrImage = !!document.querySelector('#qrCodeBox img');
    setQrBoxReloadState({ enabled: !hasQrImage, loading: false });
  }
}

// =============================================================
// QR Authentication Screen
// =============================================================

function showQrScreen(sessionId) {
  const screen = document.getElementById('qrScreen');
  if (!screen) return;
  /* Logged-in guard (the "QR modal still showing after pairing" bug): the QR
   * screen must NEVER be visible for a session that is already connected.
   * Multiple async paths (session refresh, socket events, timers) race the
   * connection flip; this single choke-point makes the outcome deterministic
   * regardless of which path fires last. */
  const target = sessionId
    ? state.sessions.find((s) => s.sessionId === sessionId)
    : state.sessions.find((s) => s.sessionId === state.activeSessionId);
  if (sessionId && target && (typeof isSessionConnectedState === 'function' ? isSessionConnectedState(target) : target.isConnected)) {
    hideQrScreen();
    return;
  }
  if (sessionId && _connectedSessions.has(sessionId)) {
    hideQrScreen();
    return;
  }
  if (typeof window._setInfoPaneOpen === 'function') window._setInfoPaneOpen(false);

  const isVisible = !screen.classList.contains('d-none');
  const isSameSession = _qrScreenSessionId === sessionId;

  // Already showing this session's QR â€” don't reset (would wipe the QR image)
  if (isVisible && isSameSession) return;
  // The user dismissed pairing for this instance â€” wait for an explicit trigger.
  if (_pairingIsDismissedFor(sessionId)) return;

  screen.classList.remove('d-none');
  window._setMobileDockVisible?.(false);
  hideInstanceEmptyState();
  _pairingDismissedFor = null;
  _qrScreenSessionId = sessionId;
  _qrRenderMeta = { sessionId, sequence: 0, updatedAt: 0 };
  _qrPollAttempt = 0;
  clearTimeout(_qrPollTimer);
  _qrPollTimer = null;

  // Reset UI for the new session
  const box = document.getElementById('qrCodeBox');
  const caption = document.getElementById('qrScreenCaption');
  const pairingSection = document.getElementById('pairingCodeSection');
  if (box) {
    box.classList.remove('d-none');
    box.innerHTML = sessionId
      ? '<div class="qr-code-loading"><i class="bi bi-arrow-clockwise"></i> Loading QR code...</div>'
      : '<div class="qr-code-loading"><i class="bi bi-qr-code-scan"></i> Click to load QR code</div>';
  }
  setQrBoxReloadState({ enabled: !sessionId, loading: !!sessionId });
  if (caption) caption.textContent = sessionId ? 'Scan the QR code' : 'Click the QR box to load a code';
  setQrOnboardingState(sessionId ? 'loading_qr' : 'setup', {
    sessionId,
    detail: sessionId ? 'Preparing the QR code for this session.' : 'Preparing your first secure phone-link session.',
    meta: sessionId ? '' : 'A new instance will be created automatically.',
  });
  if (pairingSection) { pairingSection.classList.add('d-none'); pairingSection.innerHTML = ''; }
  setPairTab('qr');

  // Update session label button
  const labelText = document.getElementById('qrSessionLabelText');
  const chevron = document.getElementById('qrSessionChevron');
  if (labelText) {
    if (sessionId) {
      const s = state.sessions.find((x) => x.sessionId === sessionId);
      labelText.textContent = s ? getSessionDisplayName(s) : sessionId;
    } else {
      labelText.textContent = 'Setting up session...';
    }
  }
  if (chevron) chevron.style.display = state.sessions.length > 1 ? '' : 'none';

  // One-time HTTP fetch as fallback for sessions already in QR state
  // (in case the WS 'qr' event was emitted before we subscribed)
  if (sessionId) fetchAndDisplayQr(sessionId);
}

function hideQrScreen() {
  const screen = document.getElementById('qrScreen');
  if (!screen) return;
  screen.classList.add('d-none');
  setQrBoxReloadState({ enabled: false, loading: false });
  window._setMobileDockVisible?.(true);
  clearTimeout(_qrPollTimer);
  _qrPollTimer = null;
  clearTimeout(_qrCountdownTimer);
  _qrCountdownTimer = null;
  _qrPollAttempt = 0;
  _qrFetchPromise = null;
  _qrFetchSessionId = '';
  _qrConnectPromise = null;
  _qrConnectSessionId = '';
  _qrScreenSessionId = null;
  _qrRenderMeta = { sessionId: null, sequence: 0, updatedAt: 0 };
  const active = state.sessions.find((session) => session.sessionId === state.activeSessionId) || null;
  if (active && (typeof hasMeaningfulSessionIdentity === 'function' ? hasMeaningfulSessionIdentity(active) : active.phoneNumber || active.name)) {
    writePendingBootstrapSessionId('');
  }
}

/* Explicit close (X / backdrop / Esc): dismiss pairing for the pinned
   instance so auto-refreshes cannot re-open the modal, then fall back to
   the connect empty state when there is nothing else to show. */
function closePairingModal() {
  _pairingDismissedFor = _qrScreenSessionId || state.activeSessionId || null;
  hideQrScreen();
  if (state._sessionsConfirmedLoaded && !state.sessions.length) {
    showInstanceEmptyState();
  }
}

/* Linking-method tabs inside the pairing modal: QR code | Pair code. */
function setPairTab(mode) {
  const tabQr = document.getElementById('pairTabQr');
  const tabPhone = document.getElementById('pairTabPhone');
  const pairingSection = document.getElementById('pairingCodeSection');
  const phone = mode === 'phone';
  if (tabQr) { tabQr.classList.toggle('is-on', !phone); tabQr.setAttribute('aria-selected', String(!phone)); }
  if (tabPhone) { tabPhone.classList.toggle('is-on', phone); tabPhone.setAttribute('aria-selected', String(phone)); }
  const box = document.getElementById('qrCodeBox');
  if (box) box.classList.toggle('d-none', phone && !!pairingSection);
  const caption = document.getElementById('qrScreenCaption');
  if (caption) caption.textContent = phone ? 'Link with phone number' : 'Scan the QR code';
}

/* Zero-instance connect state â€” the trigger that opens the pairing modal. */
function showInstanceEmptyState() {
  const node = document.getElementById('instanceEmptyState');
  if (!node) return;
  node.classList.remove('d-none');
  window._setMobileDockVisible?.(true);
}

function hideInstanceEmptyState() {
  const node = document.getElementById('instanceEmptyState');
  if (node) node.classList.add('d-none');
}

/* THE pairing trigger: opens the QR / pair-code modal and prepares an
   instance to link. Reached from the empty-state CTA, the session manager
   and /app/instance?pair=1. */
async function startPairing({ preferReuse = true } = {}) {
  _pairingDismissedFor = null;
  hideInstanceEmptyState();
  await createNewSession({ preferReuse });
}

function openQrSessionDropdown() {
  const existing = document.getElementById('qrSessionDropdown');
  if (existing) { existing.remove(); return; }
  if (!state.sessions.length) return;

  const anchor = document.getElementById('qrSessionLabel');
  if (!anchor) return;

  const menu = document.createElement('div');
  menu.id = 'qrSessionDropdown';
  menu.className = 'qr-session-dropdown';

  state.sessions.forEach((s) => {
    const connected = typeof isSessionConnectedState === 'function' ? isSessionConnectedState(s) : s.isConnected;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'qr-session-dropdown-item' + (s.sessionId === state.activeSessionId ? ' active' : '');

    const dot = document.createElement('span');
    const dotStatus = connected ? 'connected' : (typeof getSessionConnectionStatus === 'function' && getSessionConnectionStatus(s) === 'hibernated' ? 'hibernated' : 'disconnected');
    dot.className = 'session-status-dot ' + dotStatus;

    const info = document.createElement('span');
    info.className = 'qr-session-dropdown-name';
    info.textContent = getSessionDisplayName(s);

    const statusBadge = document.createElement('span');
    statusBadge.className = 'qr-session-dropdown-status';
    statusBadge.textContent = typeof getSessionConnectionLabel === 'function' ? getSessionConnectionLabel(s) : (connected ? 'Connected' : (s.status || 'Disconnected'));
    statusBadge.style.color = connected ? '#00a884' : '#8696a0';

    btn.appendChild(dot);
    btn.appendChild(info);
    btn.appendChild(statusBadge);
    btn.onclick = () => {
      menu.remove();
      if (typeof setActiveSessionId === 'function') setActiveSessionId(s.sessionId, { persist: true });
      else {
        state.activeSessionId = s.sessionId;
        if (typeof setActiveChatId === 'function') setActiveChatId(null);
        else state.activeChatId = null;
        saveActiveChatState();
      }
      renderSessions();
      renderMessages();
      updateInputEnabled();
      if (connected) {
        hideQrScreen();
        loadChats();
        if (typeof loadContactsCache === 'function') loadContactsCache();
        if (typeof loadCommunityMap === 'function') loadCommunityMap();
      } else {
        showQrScreen(s.sessionId);
      }
    };
    menu.appendChild(btn);
  });

  document.body.appendChild(menu);

  const rect = anchor.getBoundingClientRect();
  const menuHeight = state.sessions.length * 52 + 8;
  let top = rect.bottom + 6;
  if (top + menuHeight > window.innerHeight) top = rect.top - menuHeight - 6;
  let left = rect.left;
  if (left + 280 > window.innerWidth) left = Math.max(8, window.innerWidth - 288);
  menu.style.top = top + 'px';
  menu.style.left = left + 'px';

  const close = (e) => {
    if (!menu.contains(e.target) && e.target !== anchor) {
      menu.remove();
      document.removeEventListener('click', close);
    }
  };
  setTimeout(() => document.addEventListener('click', close), 10);
}

let _qrCountdownTimer = null;

function _nextQrPollDelay() {
  const attempt = Math.max(Number(_qrPollAttempt || 0) || 0, 0);
  const backoff = Math.min(QR_POLL_BASE_MS * (1.45 ** Math.min(attempt, 6)), QR_POLL_MAX_MS);
  const jitter = Math.floor(Math.random() * Math.min(500, Math.max(backoff * 0.2, 100)));
  return Math.round(Math.min(backoff + jitter, QR_POLL_MAX_MS));
}

function _scheduleQrPoll(sessionId, delay = null) {
  clearTimeout(_qrPollTimer);
  _qrPollTimer = null;
  if (!sessionId) return;
  const waitMs = delay == null ? _nextQrPollDelay() : Math.max(Number(delay || 0) || 0, 250);
  _qrPollTimer = setTimeout(() => {
    if (_qrScreenSessionId !== sessionId) return;
    fetchAndDisplayQr(sessionId, { fromPoll: true });
  }, waitMs);
}

function _qrStatusNeedsConnect(status = '', { staleConnecting = false } = {}) {
  const normalized = String(status || '').trim().toLowerCase();
  return !normalized
    || normalized === 'disconnected'
    || normalized === 'logged_out'
    || normalized === 'qr_ready'
    || (normalized === 'connecting' && staleConnecting);
}

async function ensureQrSessionConnecting(sessionId, { status = '', reason = 'qr', staleConnecting = false } = {}) {
  const normalizedSessionId = String(sessionId || '').trim();
  if (!normalizedSessionId || !_qrStatusNeedsConnect(status, { staleConnecting })) return null;
  if (_qrConnectPromise && _qrConnectSessionId === normalizedSessionId) return _qrConnectPromise;

  const now = Date.now();
  const lastAttemptAt = Number(_qrConnectAttemptAt.get(normalizedSessionId) || 0) || 0;
  if (lastAttemptAt && now - lastAttemptAt < QR_RECONNECT_COOLDOWN_MS) return null;
  _qrConnectAttemptAt.set(normalizedSessionId, now);
  _qrConnectSessionId = normalizedSessionId;
  _qrConnectPromise = (async () => {
    const activeSession = state.sessions.find((session) => session.sessionId === normalizedSessionId) || {};
    const metadata = activeSession.metadata && typeof activeSession.metadata === 'object'
      ? activeSession.metadata
      : {};
    const res = await apiFetch(`/api/sessions/${encodeURIComponent(normalizedSessionId)}/connect`, {
      method: 'POST',
      body: JSON.stringify({
        metadata,
        reason,
        force: status === 'qr_ready' || staleConnecting,
      }),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok || !data?.success) {
      throw new Error(data?.message || 'Failed to reconnect session for QR');
    }
    if (socket) socket.emit('subscribe', normalizedSessionId);
    await loadSessions({ forceBootstrap: true }).catch(() => {});
    return data;
  })().finally(() => {
    if (_qrConnectSessionId === normalizedSessionId) {
      _qrConnectPromise = null;
      _qrConnectSessionId = '';
    }
  });
  return _qrConnectPromise;
}

async function fetchAndDisplayQr(sessionId, { fromPoll = false } = {}) {
  if (_qrFetchPromise && _qrFetchSessionId === sessionId) return _qrFetchPromise;
  _qrFetchSessionId = sessionId;
  _qrFetchPromise = (async () => {
    const box = document.getElementById('qrCodeBox');
    if (!box) return;
    clearTimeout(_qrCountdownTimer);
    _qrCountdownTimer = null;
    try {
      const res = await apiFetch(`/api/sessions/${encodeURIComponent(sessionId)}/qr`, { disableBrowserCache: true });
      const data = await res.json();
      if (_qrScreenSessionId !== sessionId) return;
      if (!data.success || !data.data || !data.data.qrCode) {
        const status = data?.data?.status || '';
        if (status === 'connected') {
          hideQrScreen();
          return;
        }
        const staleConnecting = status === 'connecting' && _qrPollAttempt >= 6;
        if (_qrStatusNeedsConnect(status, { staleConnecting })) {
          try {
            await ensureQrSessionConnecting(sessionId, { status, reason: 'qr-screen', staleConnecting });
          } catch (err) {
            if (_qrScreenSessionId !== sessionId) return;
            box.innerHTML = '<div class="qr-code-loading">Failed to start QR session</div>';
            setQrBoxReloadState({ enabled: true, loading: false });
            setQrOnboardingState('error', {
              sessionId,
              detail: err?.message || 'WhatsApi could not start this phone-link session.',
            });
            return;
          }
        }
        box.innerHTML = '<div class="qr-code-loading"><i class="bi bi-arrow-clockwise"></i><br>Waiting for QR...</div>';
        setQrBoxReloadState({ enabled: true, loading: false });
        setQrOnboardingState('loading_qr', {
          sessionId,
          detail: status === 'qr_ready'
            ? 'Refreshing the QR image for this session after startup so you can scan it here.'
            : (fromPoll ? 'Still waiting for WhatsApp to rotate or deliver the latest QR code.' : 'Waiting for WhatsApp to deliver the first QR code.'),
        });
        _qrPollAttempt += 1;
        _scheduleQrPoll(sessionId);
        return;
      }
      const nextSequence = Number(data.data.qrSequence || 0);
      const nextUpdatedAt = Number(data.data.qrUpdatedAt || 0);
      const isStaleQr =
        _qrRenderMeta.sessionId === sessionId &&
        (
          nextSequence < (_qrRenderMeta.sequence || 0) ||
          (nextSequence === (_qrRenderMeta.sequence || 0) && nextUpdatedAt < (_qrRenderMeta.updatedAt || 0))
        );
      if (isStaleQr) {
        // Keep polling while the currently rendered QR is still the newest
        // value. Baileys rotates QR refs in the background; stopping here
        // would leave an expired image on screen forever.
        _scheduleQrPoll(sessionId);
        return;
      }
      clearTimeout(_qrPollTimer);
      _qrPollTimer = null;
      _qrPollAttempt = 0;
      _qrRenderMeta = { sessionId, sequence: nextSequence, updatedAt: nextUpdatedAt };
      box.innerHTML = '';
      const img = document.createElement('img');
      img.src = data.data.qrCode;
      img.alt = 'WhatsApp QR code';
      box.appendChild(img);
      setQrBoxReloadState({ enabled: false, loading: false });
      const caption = document.getElementById('qrScreenCaption');
      if (caption) caption.textContent = fromPoll || nextSequence > 1 ? 'Scan the latest QR code' : 'Scan the QR code';
      setQrOnboardingState('qr_ready', {
        sessionId,
        detail: fromPoll || nextSequence > 1 ? 'Scan the latest QR code shown on this screen.' : 'Scan this QR code from Linked Devices in WhatsApp.',
        meta: nextSequence > 1 ? `QR refreshed ${nextSequence} times for this session.` : '',
      });
      // Keep the screen subscribed to QR rotations instead of freezing on
      // the first data URL that was rendered.
      _scheduleQrPoll(sessionId);
    } catch {
      if (_qrScreenSessionId !== sessionId) return;
      box.innerHTML = '<div class="qr-code-loading">Failed to load QR code</div>';
      setQrBoxReloadState({ enabled: true, loading: false });
      setQrOnboardingState('error', {
        sessionId,
        detail: 'The QR request failed before WhatsApp returned a code.',
      });
      _qrPollAttempt += 1;
      _scheduleQrPoll(sessionId);
    }
  })().finally(() => {
    if (_qrFetchSessionId === sessionId) {
      _qrFetchPromise = null;
      _qrFetchSessionId = '';
    }
  });
  return _qrFetchPromise;
}

function showQrMode(sessionId) {
  // Force reset: clear _qrScreenSessionId so showQrScreen won't short-circuit
  // when switching back from pairing mode (screen is visible but in pairing state)
  _qrScreenSessionId = null;
  showQrScreen(sessionId);
}

function showPairingCodeMode(sessionId) {
  if (!sessionId) return;
  window._setMobileDockVisible?.(false);
  clearTimeout(_qrPollTimer);
  _qrPollTimer = null;
  setQrBoxReloadState({ enabled: false, loading: false });

  const box = document.getElementById('qrCodeBox');
  const caption = document.getElementById('qrScreenCaption');
  const pairingSection = document.getElementById('pairingCodeSection');

  if (box) box.classList.add('d-none');
  if (caption) caption.textContent = 'Link with phone number';
  setPairTab('phone');
  setQrOnboardingState('pairing', {
    sessionId,
    detail: 'Enter your phone number to request a WhatsApp pairing code.',
  });

  if (!pairingSection) return;
  pairingSection.classList.remove('d-none');
  pairingSection.innerHTML = `
    <p class="pairing-code-hint">Enter your WhatsApp phone number to get an 8-digit pairing code.</p>
    <div class="pairing-code-form">
      <input type="tel" id="pairingPhoneInput" class="pairing-phone-input" placeholder="+1 234 567 8900" />
      <button type="button" id="btnGetPairingCode" class="pairing-get-btn">Get code</button>
    </div>
    <div id="pairingCodeResult" class="d-none"></div>
  `;

  // Pre-fill with session label if it looks like a phone
  const s = state.sessions.find((x) => x.sessionId === sessionId);
  const label = s?.metadata?.label || s?.phoneNumber || '';
  if (label && label.startsWith('+')) {
    const inp = document.getElementById('pairingPhoneInput');
    if (inp) inp.value = label;
  }

  const getBtn = document.getElementById('btnGetPairingCode');
  if (getBtn) getBtn.addEventListener('click', () => requestPairingCode(sessionId));
}

async function requestPairingCode(sessionId) {
  const inp = document.getElementById('pairingPhoneInput');
  const resultEl = document.getElementById('pairingCodeResult');
  const getBtn = document.getElementById('btnGetPairingCode');
  if (!inp || !resultEl) return;

  const phone = inp.value.trim().replace(/\s+/g, '');
  if (!phone) {
    resultEl.className = 'pairing-code-error';
    resultEl.textContent = 'Please enter your phone number.';
    return;
  }

  if (getBtn) { getBtn.disabled = true; getBtn.textContent = 'Getting code...'; }
  resultEl.className = '';
  resultEl.textContent = '';

  try {
    const res = await apiFetch(`/api/sessions/${encodeURIComponent(sessionId)}/pairing-code`, {
      method: 'POST',
      body: JSON.stringify({ phoneNumber: phone }),
    });
    const data = await res.json();
    if (!data.success || !data.data?.code) {
      resultEl.className = 'pairing-code-error';
      resultEl.textContent = data.message || 'Failed to get pairing code. Try again.';
    } else {
      const code = data.data.code;
      resultEl.className = 'pairing-code-display';
      resultEl.innerHTML = `
        <div class="pairing-code-value">${code}</div>
        <p class="pairing-code-steps">
          Open WhatsApp -> Settings -> Linked Devices -> Link a device -> Link with phone number, then enter this code.
        </p>
      `;
    }
  } catch (err) {
    resultEl.className = 'pairing-code-error';
    resultEl.textContent = err.message || 'Request failed.';
  } finally {
    if (getBtn) { getBtn.disabled = false; getBtn.textContent = 'Get code'; }
  }
}

function renderSessions() {
  // Update the sidebar user card with the active session's phone / status
  const phoneEl = document.getElementById('sidebarPhone');
  const avatarEl = document.getElementById('sidebarAvatar');
  const sidebarUserCardEl = document.getElementById('sidebarUserCard');
  const btnSessionManager = document.getElementById('btnSessionManager');
  const sessionPickerAllowed = typeof canOpenSessionPicker === 'function' ? canOpenSessionPicker() : !window.MAGIC_MODE;

  if (sidebarUserCardEl) {
    sidebarUserCardEl.style.cursor = sessionPickerAllowed ? 'pointer' : 'default';
    sidebarUserCardEl.title = sessionPickerAllowed ? 'Manage instances' : 'Only the instance owner can manage instances';
  }
  if (btnSessionManager) {
    btnSessionManager.style.display = sessionPickerAllowed ? '' : 'none';
  }
  if (typeof updateApiOnlySessionTrigger === 'function') updateApiOnlySessionTrigger();

  if (!state.sessions.length) {
    if (window.MAGIC_MODE) {
      const sidebarUserEl = document.getElementById('sidebarUser');
      const scopedLabel = String(window.MAGIC_LABEL || state.user?.name || state.user?.scopedSessionId || 'Magic Link').trim();
      if (sidebarUserEl) sidebarUserEl.textContent = scopedLabel;
      if (phoneEl) {
        phoneEl.textContent = state.user?.role ? `${state.user.role} access` : 'Read-only access';
        phoneEl.style.color = '#8696a0';
      }
      if (avatarEl) {
        avatarEl.textContent = getInitial(scopedLabel || '?');
        avatarEl.dataset.connected = '0';
      }
      hideQrScreen();
      syncSessionWatchdog();
      return;
    }
    if (phoneEl) phoneEl.textContent = 'Connecting...';
    if (avatarEl) {
      const sidebarUser = document.getElementById('sidebarUser');
      avatarEl.textContent = sidebarUser ? getInitial(sidebarUser.textContent || '?') : '?';
    }
    // Only show QR and auto-create once the API has confirmed zero sessions.
    // If sessions haven't loaded yet (e.g. network error), skip — avoids spurious QR on blips.
    // When the management dashboard is the active view (or is the decided
    // landing view), its own "Link a phone" card drives onboarding instead of
    // an automatic QR takeover + WhatsApp dial.
    const dashboardOwnsOnboarding = (typeof isDashboardHomeActive === 'function' && isDashboardHomeActive())
      || window._dashboardIsLanding === true;
    if (state._sessionsConfirmedLoaded && !dashboardOwnsOnboarding) {
      // No instances yet â€” the connect empty state. Pairing is a
      // user action (QR / pair-code modal), never an automatic takeover.
      showInstanceEmptyState();
    }
    syncSessionWatchdog();
    return;
  }

  hideInstanceEmptyState();
  const active = state.activeSessionId
    ? state.sessions.find((s) => s.sessionId === state.activeSessionId)
    : getLatestKnownSession();
  // Keep activeSessionId in sync
  if (!state.activeSessionId && active?.sessionId) state.activeSessionId = active.sessionId;
  if (!active) {
    const pendingSessionId = typeof getPendingBootstrapSessionId === 'function' ? getPendingBootstrapSessionId() : '';
    if (pendingSessionId && pendingSessionId === state.activeSessionId) {
      const sidebarUserEl = document.getElementById('sidebarUser');
      if (sidebarUserEl) sidebarUserEl.textContent = 'Preparing instance';
      if (phoneEl) {
        phoneEl.textContent = 'Waiting for WhatsApp to finish creating this link';
        phoneEl.style.color = '#8696a0';
      }
      if (avatarEl) {
        avatarEl.textContent = 'S';
        avatarEl.dataset.connected = '0';
      }
      if (_pairingIsDismissedFor(pendingSessionId)) {
        showInstanceEmptyState();
      } else {
        showQrScreen(pendingSessionId);
      }
      syncSessionWatchdog();
      return;
    }
    const requested = String(state.activeSessionId || window._explicitSessionDeepLinkId || window._pendingDeepLink?.sessionId || '').trim();
    const sidebarUserEl = document.getElementById('sidebarUser');
    if (sidebarUserEl) sidebarUserEl.textContent = requested ? 'Session unavailable' : 'No session';
    if (phoneEl) {
      phoneEl.textContent = requested ? 'This login cannot access the requested phone' : 'No session';
      phoneEl.style.color = '#ef4444';
    }
    if (avatarEl) {
      avatarEl.textContent = '!';
      avatarEl.dataset.connected = '0';
    }
    hideQrScreen();
    syncSessionWatchdog();
    return;
  }

  // Show WhatsApp number as the primary line and the saved/profile name below it.
  const sidebarUserEl = document.getElementById('sidebarUser');
  const waLabel = getSessionDisplayName(active);
  const waSecondary = getSessionSecondaryDisplay(active);
  const activeConnected = typeof isSessionConnectedState === 'function' ? isSessionConnectedState(active) : active.isConnected;
  const bootstrapLabel = typeof getSessionBootstrapLabel === 'function' ? getSessionBootstrapLabel(active) : '';
  const connectionLabel = typeof getSessionConnectionLabel === 'function'
    ? getSessionConnectionLabel(active)
    : (activeConnected ? 'Connected' : 'Not connected');
  if (sidebarUserEl) {
    sidebarUserEl.textContent = waLabel || active.sessionId;
  }
  if (phoneEl) {
    phoneEl.textContent = bootstrapLabel || waSecondary || connectionLabel;
    phoneEl.style.color = activeConnected ? '#00a884' : '#8696a0';
  }

  if (avatarEl) {
    const label = waSecondary || waLabel || active.sessionId || '?';
    avatarEl.textContent = getInitial(label);
    avatarEl.style.overflow = 'hidden';
    // Online/offline dot
    avatarEl.dataset.connected = activeConnected ? '1' : '0';
    // Try to load session's own profile picture asynchronously
    if (activeConnected) {
      apiFetch(`/api/sessions/${encodeURIComponent(active.sessionId)}/profile-picture`)
        .then(r => r.json()).then(d => {
          const pic = d.data?.url || null;
          if (pic && document.getElementById('sidebarAvatar') === avatarEl) {
            const img = document.createElement('img');
            img.src = pic;
            img.style.cssText = 'width:100%;height:100%;object-fit:cover;border-radius:50%;';
            img.onerror = () => img.remove();
            avatarEl.textContent = '';
            avatarEl.appendChild(img);
            window._syncMobileDockAvatar?.();
          }
        }).catch(() => {});
    }
  }

  if (window.MAGIC_MODE) {
    hideQrScreen();
    syncSessionWatchdog();
    return;
  }

  // Subscribe socket to all sessions (safe to call multiple times â€” server deduplicates)
  if (socket) {
    state.sessions.forEach((s) => socket.emit('subscribe', s.sessionId));
  }

  // Show QR screen only when the backend has an actual QR/login state.
  // A disconnected session with retained identity can still serve chat history.
  // Dashboard-first flow: never auto-open the QR screen while the dashboard
  // home is on top — pairing is an explicit user action from the dashboard.
  const dashboardOwnsScreen = typeof isDashboardHomeActive === 'function' && isDashboardHomeActive();
  if (!dashboardOwnsScreen && !activeConnected && !_connectedSessions.has(active.sessionId)) {
    const activeStatus = typeof getSessionConnectionStatus === 'function'
      ? getSessionConnectionStatus(active)
      : String(active.status || active.connectionStatus || '').trim().toLowerCase();
    // 'connecting' is transient; 'conflict' means Baileys reported the connection was replaced elsewhere.
    if (activeStatus === 'connecting' || activeStatus === 'conflict') {
      // A session that is merely reconnecting must not keep a stale QR screen
      // on top of its retained chat history (the "QR modal while logged in" bug).
      const screenEl = document.getElementById('qrScreen');
      if (screenEl && !screenEl.classList.contains('d-none') && hasMeaningfulSessionIdentity(active)) {
        hideQrScreen();
      }
      return;
    }
    if (activeStatus === 'qr_ready') {
      showQrScreen(active.sessionId);
    } else if (activeStatus === 'disconnected' || activeStatus === 'logged_out') {
      const qrPinnedToActive = typeof isQrOnboardingPinnedToSession === 'function'
        && isQrOnboardingPinnedToSession(active.sessionId);
      const canUseRetainedSession = activeStatus === 'disconnected' && hasMeaningfulSessionIdentity(active) && !qrPinnedToActive;
      if (canUseRetainedSession) {
        hideQrScreen();
        return;
      }
      const bootstrapLoadingVisible = !document.getElementById('appLoadingScreen')?.classList.contains('d-none');
      const screen = document.getElementById('qrScreen');
      const qrVisible = screen && !screen.classList.contains('d-none');
      if (!qrVisible && bootstrapLoadingVisible) {
        showQrScreen(active.sessionId);
      } else if (!qrVisible) {
        setTimeout(() => {
          const cur = state.sessions.find(s => s.sessionId === active.sessionId);
          const currentStatus = cur && typeof getSessionConnectionStatus === 'function'
            ? getSessionConnectionStatus(cur)
            : String(cur?.status || cur?.connectionStatus || '').trim().toLowerCase();
          const shouldShowQr = cur
            && !(typeof isSessionConnectedState === 'function' ? isSessionConnectedState(cur) : cur.isConnected)
            && !_connectedSessions.has(cur.sessionId)
            && currentStatus !== 'connecting'
            && currentStatus !== 'conflict'
            && !(currentStatus === 'disconnected' && hasMeaningfulSessionIdentity(cur));
          if (shouldShowQr) {
            showQrScreen(cur.sessionId);
          }
        }, 3000);
      }
    }
  } else if (activeConnected || _connectedSessions.has(active.sessionId)) {
    hideQrScreen();
  }
  syncSessionWatchdog();
}

// =============================================================
// User account context menu (rail avatar)
// =============================================================


async function refreshPendingBadge() {
  if (typeof isDashboardSuperAdminRole === 'function' ? !isDashboardSuperAdminRole(state.user?.role) : state.user?.role !== 'super_admin') return;
  try {
    const r = await apiFetch('/api/users/pending/count');
    const d = await r.json();
    const count = d.success ? (d.data?.count || 0) : 0;
    const btn = document.getElementById('btnUserAvatar');
    if (!btn) return;
    let badge = btn.querySelector('.pending-badge');
    if (count > 0) {
      if (!badge) {
        badge = document.createElement('span');
        badge.className = 'pending-badge';
        btn.appendChild(badge);
      }
      badge.textContent = count > 9 ? '9+' : String(count);
    } else if (badge) {
      badge.remove();
    }
  } catch {}
}

function _currentDashboardMagicUrlPath() {
  const params = new URLSearchParams(window.location.search || '');
  ['token', 'utoken', 'stoken', 'invite', 'registrationInvite', 'registerToken'].forEach((key) => params.delete(key));
  if (state.activeSessionId) params.set('session', state.activeSessionId);
  const screen = typeof normalizeDashboardScreen === 'function'
    ? normalizeDashboardScreen(state.activeScreen || params.get('screen') || 'chats')
    : (state.activeScreen || params.get('screen') || 'chats');
  if (screen && screen !== 'chats') params.set('screen', screen);
  else params.delete('screen');
  const overlay = typeof normalizeDashboardOverlay === 'function'
    ? normalizeDashboardOverlay(state.activeOverlay || params.get('overlay') || '')
    : (state.activeOverlay || params.get('overlay') || '');
  if (overlay) params.set('overlay', overlay);
  else params.delete('overlay');
  params.delete('chat');
  const routeChatId = typeof chatRouteIdFromJid === 'function'
    ? chatRouteIdFromJid(state.activeChatId)
    : state.activeChatId;
  if (
    routeChatId
    && (
      !screen
      || screen === 'chats'
      || (screen === 'channels' && String(routeChatId).startsWith('n'))
      || (screen === 'status' && routeChatId === 'sstatus')
    )
  ) {
    params.set('chat', routeChatId);
  }
  const qs = params.toString();
  const sid = params.get('session');
  if (sid) {
    // /app/instance/:id — share links point at the instance's own URL.
    params.delete('session');
    const rest = params.toString();
    return `/app/instance/${encodeURIComponent(sid)}${rest ? `?${rest}` : ''}`;
  }
  return `/app/instance${qs ? `?${qs}` : ''}`;
}

function _magicLinkUrlForScopedPath(token, scopedPath) {
  const base = state.activeSessionId
    ? `/app/instance/${encodeURIComponent(state.activeSessionId)}`
    : '/app/instance';
  const out = new URL(base, window.location.origin);
  out.searchParams.set('token', token);
  try {
    const scoped = new URL(scopedPath || base, window.location.origin);
    scoped.searchParams.forEach((value, key) => {
      if (['token', 'utoken', 'stoken', 'invite', 'registrationInvite', 'registerToken', 'session'].includes(key)) return;
      out.searchParams.append(key, value);
    });
  } catch {}
  return out.toString();
}

function _magicDialogButton(label, primary = false) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.textContent = label;
  btn.style.cssText = primary
    ? 'background:#00a884;border:none;color:#111b21;border-radius:8px;padding:8px 14px;font-size:13px;font-weight:700;cursor:pointer;'
    : 'background:var(--bg-3);border:none;color:var(--text-1);border-radius:8px;padding:8px 14px;font-size:13px;cursor:pointer;';
  return btn;
}

function openMagicLinkOverlay() {
  if (typeof canCreateMagicLinks === 'function' ? !canCreateMagicLinks() : false) {
    showToast('Magic link creation not allowed');
    return;
  }
  const existing = document.getElementById('magicLinkOverlay');
  if (existing) { existing.remove(); return; }
  const overlay = document.createElement('div');
  overlay.id = 'magicLinkOverlay';
  overlay.className = 'overlay';
  overlay.style.zIndex = 19000;
  const card = document.createElement('div');
  card.className = 'overlay-card';
  card.style.cssText = 'width:430px;max-width:94vw;';

  const header = document.createElement('div');
  header.className = 'overlay-header';
  header.innerHTML = '<span style="font-size:16px;font-weight:600;color:var(--text-1)">Magic Link</span>';
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'overlay-close';
  close.innerHTML = '<i class="bi bi-x-lg"></i>';
  close.onclick = () => overlay.remove();
  header.appendChild(close);
  card.appendChild(header);

  const body = document.createElement('div');
  body.style.cssText = 'padding:18px 20px;';
  let linkType = 'user';
  const render = () => {
    body.innerHTML = '';
    renderLinkTypeField();
    if (linkType === 'user') return renderUserLink();
    return renderUrlLink();
  };
  card.appendChild(body);

  function renderLinkTypeField() {
    const wrap = document.createElement('div');
    wrap.style.cssText = 'margin-bottom:14px;';
    const label = document.createElement('div');
    label.style.cssText = 'font-size:12px;color:var(--text-2);margin-bottom:6px;';
    label.textContent = 'Link type';
    const control = document.createElement('div');
    control.style.cssText = 'display:grid;grid-template-columns:1fr 1fr;background:var(--bg-0);border:1px solid var(--bg-4);border-radius:8px;padding:3px;gap:3px;';
    [
      { id: 'user', label: 'User Link' },
      { id: 'url', label: 'URL Link' },
    ].forEach((option) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.textContent = option.label;
      const selected = linkType === option.id;
      btn.style.cssText = `border:none;border-radius:6px;padding:8px 10px;font-size:13px;font-weight:600;cursor:pointer;background:${selected ? '#00a884' : 'transparent'};color:${selected ? '#111b21' : 'var(--text-2)'};`;
      btn.onclick = () => {
        linkType = option.id;
        render();
      };
      control.appendChild(btn);
    });
    wrap.appendChild(label);
    wrap.appendChild(control);
    body.appendChild(wrap);
  }

  function input(label, value = '', placeholder = '') {
    const wrap = document.createElement('label');
    wrap.style.cssText = 'display:block;margin-bottom:12px;';
    const lbl = document.createElement('div');
    lbl.style.cssText = 'font-size:12px;color:var(--text-2);margin-bottom:5px;';
    lbl.textContent = label;
    const inp = document.createElement('input');
    inp.type = 'text';
    inp.value = value;
    inp.placeholder = placeholder;
    inp.style.cssText = 'width:100%;box-sizing:border-box;background:var(--bg-0);border:1px solid var(--bg-4);border-radius:8px;padding:9px 11px;color:var(--text-1);font-size:13px;outline:none;';
    wrap.appendChild(lbl);
    wrap.appendChild(inp);
    body.appendChild(wrap);
    return inp;
  }

  function checkbox(label, checked = true) {
    const wrap = document.createElement('label');
    wrap.style.cssText = 'display:flex;align-items:center;gap:8px;color:var(--text-1);font-size:13px;cursor:pointer;margin-bottom:12px;';
    const chk = document.createElement('input');
    chk.type = 'checkbox';
    chk.checked = !!checked;
    chk.style.cssText = 'width:16px;height:16px;accent-color:#00a884;';
    wrap.appendChild(chk);
    wrap.append(label);
    body.appendChild(wrap);
    return chk;
  }

  function renderUserLink() {
    const labelInp = input('Label', '', 'Required. This label is shown everywhere this login appears.');
    const oneTime = checkbox('One-time link', true);
    const row = document.createElement('div');
    row.style.cssText = 'display:flex;justify-content:flex-end;gap:8px;margin-top:16px;';
    const create = _magicDialogButton('Create User Link', true);
    create.onclick = async () => {
      const label = labelInp.value.trim();
      if (!label) { showToast('User link label is required', 'error'); return; }
      create.disabled = true; create.textContent = 'Creating...';
      try {
        const r = await apiFetch('/api/app-login-qr', {
          method: 'POST',
          body: JSON.stringify({ label, oneTime: oneTime.checked }),
        });
        const d = await r.json();
        if (!d.success) throw new Error(d.message || 'Failed to generate link');
        _showMagicLinkQrPopup(window.location.origin + d.data.path, label);
        overlay.remove();
      } catch (e) {
        showToast(e.message || 'Failed to generate link', 'error');
      } finally {
        create.disabled = false; create.textContent = 'Create User Link';
      }
    };
    row.appendChild(create);
    body.appendChild(row);
  }

  function renderUrlLink() {
    const scopedPath = _currentDashboardMagicUrlPath();
    const labelInp = input('Label', 'URL Link', 'e.g. Public view, Support view');
    const expiresInp = input('Expires in hours', '168', '0 = never');
    const roleWrap = document.createElement('label');
    roleWrap.style.cssText = 'display:block;margin-bottom:12px;';
    const roleLbl = document.createElement('div');
    roleLbl.style.cssText = 'font-size:12px;color:var(--text-2);margin-bottom:5px;';
    roleLbl.textContent = 'Access role';
    const role = document.createElement('select');
    role.style.cssText = 'width:100%;box-sizing:border-box;background:var(--bg-0);border:1px solid var(--bg-4);border-radius:8px;padding:9px 11px;color:var(--text-1);font-size:13px;outline:none;';
    const options = typeof magicLinkRoleOptions === 'function'
      ? magicLinkRoleOptions({ groupScoped: false })
      : [{ value: 'public', label: 'Public' }, { value: 'viewer', label: 'Viewer' }, { value: 'user', label: 'User' }, { value: 'manager', label: 'Manager' }];
    options.forEach((opt) => {
      const el = document.createElement('option');
      el.value = opt.value;
      el.textContent = opt.label;
      if (opt.value === 'public') el.selected = true;
      role.appendChild(el);
    });
    roleWrap.appendChild(roleLbl);
    roleWrap.appendChild(role);
    body.appendChild(roleWrap);
    const oneTime = checkbox('One-time link', false);
    const scope = document.createElement('div');
    scope.style.cssText = 'font-size:11px;color:var(--text-2);background:var(--bg-0);border:1px solid var(--bg-3);border-radius:8px;padding:8px 10px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;margin-bottom:14px;';
    scope.textContent = scopedPath;
    body.appendChild(scope);
    const row = document.createElement('div');
    row.style.cssText = 'display:flex;justify-content:flex-end;gap:8px;margin-top:16px;';
    const create = _magicDialogButton('Create URL Link', true);
    create.onclick = async () => {
      if (!state.activeSessionId) { showToast('Select an instance first', 'error'); return; }
      const label = labelInp.value.trim() || 'URL Link';
      const expiresHours = parseInt(expiresInp.value || '168', 10);
      create.disabled = true; create.textContent = 'Creating...';
      try {
        const r = await apiFetch('/api/magic-links', {
          method: 'POST',
          body: JSON.stringify({
            sessionId: state.activeSessionId,
            label,
            role: role.value || 'public',
            resourceType: 'url',
            resourceId: scopedPath,
            expiresInMinutes: (expiresHours && expiresHours > 0) ? expiresHours * 60 : null,
            oneTime: oneTime.checked,
          }),
        });
        const d = await r.json();
        if (!d.success) throw new Error(d.message || 'Failed to create link');
        _showMagicLinkQrPopup(_magicLinkUrlForScopedPath(d.data.token, scopedPath), label);
        overlay.remove();
      } catch (e) {
        showToast(e.message || 'Failed to create link', 'error');
      } finally {
        create.disabled = false; create.textContent = 'Create URL Link';
      }
    };
    row.appendChild(create);
    body.appendChild(row);
  }

  overlay.onclick = (e) => { if (e.target === overlay) overlay.remove(); };
  overlay.appendChild(card);
  document.body.appendChild(overlay);
  render();
}

function openUserMenu() {
  const existing = document.getElementById('userContextMenu');
  if (existing) { existing.remove(); return; }

  const menu = document.createElement('div');
  menu.id = 'userContextMenu';
  menu.className = 'rail-user-menu';

  const header = document.createElement('div');
  header.className = 'rail-user-menu-header';
  header.innerHTML =
    `<div class="rail-user-menu-name">${escapeHtml(getSessionUserLabel(state.user || null))}</div>` +
    `<div class="rail-user-menu-role">${state.user?.role || ''}</div>`;
  menu.appendChild(header);

  const divider = document.createElement('div');
  divider.className = 'rail-user-menu-divider';
  menu.appendChild(divider);

  if (!(typeof isSessionMagicLinkLogin === 'function' ? isSessionMagicLinkLogin() : !!window.MAGIC_MODE)) {
    // Admin Panel & Account Settings were merged into the dashboard console
    // (dashboard → Settings handles account + team + system for every role).
    // The console itself now lives here — the rail no longer carries a
    // separate console icon.
    const dashBtn = document.createElement('button');
    dashBtn.type = 'button';
    dashBtn.className = 'rail-user-menu-item';
    dashBtn.innerHTML = '<i class="bi bi-grid-1x2 me-2"></i>Dashboard';
    dashBtn.onclick = () => { menu.remove(); window.location.href = '/app'; };
    menu.appendChild(dashBtn);

    const settingsBtn = document.createElement('button');
    settingsBtn.type = 'button';
    settingsBtn.className = 'rail-user-menu-item';
    settingsBtn.innerHTML = '<i class="bi bi-gear me-2"></i>Settings';
    settingsBtn.onclick = () => { menu.remove(); window.location.href = '/app#/settings'; };
    menu.appendChild(settingsBtn);

    // Magic Link creates user-login or current-URL scoped links for non-magic-link users.
    if (!isMagicLinkLogin() && (typeof canCreateMagicLinks === 'function' ? canCreateMagicLinks() : true)) {
      const magicBtn = document.createElement('button');
      magicBtn.type = 'button';
      magicBtn.className = 'rail-user-menu-item';
      magicBtn.innerHTML = '<i class="bi bi-link-45deg me-2"></i>Magic Link';
      magicBtn.onclick = () => {
        menu.remove();
        openMagicLinkOverlay();
      };
      menu.appendChild(magicBtn);
    }

    const divider2 = document.createElement('div');
    divider2.className = 'rail-user-menu-divider';
    menu.appendChild(divider2);
  }

  const logoutBtn = document.createElement('button');
  logoutBtn.type = 'button';
  logoutBtn.className = 'rail-user-menu-item rail-user-menu-danger';
  logoutBtn.innerHTML = '<i class="bi bi-box-arrow-right me-2"></i>Log out';
  logoutBtn.onclick = () => { menu.remove(); logout(); };
  menu.appendChild(logoutBtn);

  document.body.appendChild(menu);

  // On mobile the trigger is mobileDockAccount (bottom bar); on desktop it's btnUserAvatar (left rail)
  const isMobile = window.innerWidth <= 767;
  const anchor = document.getElementById(isMobile ? 'mobileDockAccount' : 'btnUserAvatar');
  if (anchor) {
    const rect = anchor.getBoundingClientRect();
    const menuW = 220;
    const menuH = menu.offsetHeight || 260;
    if (isMobile) {
      // Show above the bottom dock, right-aligned
      const bottom = window.innerHeight - rect.top + 8;
      let left = rect.left + rect.width / 2 - menuW / 2;
      if (left + menuW > window.innerWidth - 8) left = window.innerWidth - menuW - 8;
      if (left < 8) left = 8;
      menu.style.bottom = bottom + 'px';
      menu.style.top = 'auto';
      menu.style.left = left + 'px';
    } else {
      let top = rect.top;
      const left = rect.right + 8;
      if (top + menuH > window.innerHeight - 8) top = window.innerHeight - menuH - 8;
      if (top < 8) top = 8;
      menu.style.top = top + 'px';
      menu.style.left = left + 'px';
    }
  }

  const close = (e) => {
    const m = document.getElementById('userContextMenu');
    const btn = document.getElementById(window.innerWidth <= 767 ? 'mobileDockAccount' : 'btnUserAvatar');
    if (!m) { document.removeEventListener('click', close); return; }
    if (!m.contains(e.target) && !(btn && btn.contains(e.target))) {
      m.remove();
      document.removeEventListener('click', close);
    }
  };
  setTimeout(() => document.addEventListener('click', close), 10);
}


function openEditSessionOverlay(session) {
  const overlay = document.createElement('div');
  overlay.className = 'overlay-backdrop';
  overlay.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,0.7);z-index:9000;display:flex;align-items:center;justify-content:center;';

  const card = document.createElement('div');
  card.style.cssText = 'background:var(--bg-2);border-radius:12px;width:520px;max-width:96vw;max-height:90vh;display:flex;flex-direction:column;overflow:hidden;';

  const header = document.createElement('div');
  header.style.cssText = 'padding:16px 20px;border-bottom:1px solid var(--bg-3);display:flex;align-items:center;justify-content:space-between;flex-shrink:0';
  const headerLabel = typeof getSessionPhoneFirstLabel === 'function'
    ? (getSessionPhoneFirstLabel(session) || getSessionDisplayName(session))
    : getSessionDisplayName(session);
  header.innerHTML = `<span style="font-size:16px;font-weight:600;color:var(--text-1)">${escapeHtml(headerLabel)}</span>`;
  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.innerHTML = '<i class="bi bi-x-lg"></i>';
  closeBtn.style.cssText = 'background:none;border:none;color:var(--text-2);cursor:pointer;font-size:18px;padding:0 4px;';
  closeBtn.onclick = () => overlay.remove();
  header.appendChild(closeBtn);
  card.appendChild(header);

  const tabs = document.createElement('div');
  tabs.style.cssText = 'display:flex;border-bottom:1px solid var(--bg-3);flex-shrink:0;overflow-x:auto;';
  const tabDefs = [
    { id: 'details', label: 'Details' },
    { id: 'users', label: 'Users' },
    { id: 'webhooks', label: 'Webhooks' },
    { id: 'info', label: 'Info' },
  ];
  let activeTab = 'details';
  const tabEls = {};
  tabDefs.forEach(t => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = t.label;
    btn.style.cssText = 'background:none;border:none;padding:10px 16px;font-size:13px;cursor:pointer;border-bottom:2px solid transparent;white-space:nowrap;';
    btn.style.color = t.id === activeTab ? '#00a884' : '#8696a0';
    btn.style.borderBottomColor = t.id === activeTab ? '#00a884' : 'transparent';
    btn.onclick = () => {
      activeTab = t.id;
      Object.entries(tabEls).forEach(([id, el]) => {
        el.style.color = id === activeTab ? '#00a884' : '#8696a0';
        el.style.borderBottomColor = id === activeTab ? '#00a884' : 'transparent';
      });
      renderTab(activeTab);
    };
    tabEls[t.id] = btn;
    tabs.appendChild(btn);
  });
  card.appendChild(tabs);

  const body = document.createElement('div');
  body.style.cssText = 'flex:1;overflow-y:auto;padding:20px;';
  card.appendChild(body);

  function styledInput(val, placeholder) {
    const inp = document.createElement('input');
    inp.type = 'text';
    inp.value = val || '';
    inp.placeholder = placeholder || '';
    inp.style.cssText = 'width:100%;background:var(--bg-3);border:1px solid var(--bg-4);border-radius:8px;padding:8px 12px;color:var(--text-1);font-size:13px;outline:none;box-sizing:border-box;';
    return inp;
  }

  function fieldGroup(label, el, hint) {
    const wrap = document.createElement('div');
    wrap.style.cssText = 'margin-bottom:14px;';
    if (label) {
      const lbl = document.createElement('div');
      lbl.style.cssText = 'font-size:12px;color:var(--text-2);margin-bottom:4px;';
      lbl.textContent = label;
      wrap.appendChild(lbl);
    }
    wrap.appendChild(el);
    if (hint) {
      const h = document.createElement('div');
      h.style.cssText = 'font-size:11px;color:#6b7280;margin-top:3px;';
      h.textContent = hint;
      wrap.appendChild(h);
    }
    return wrap;
  }

  function settingToggle(label, hint, checked) {
    const wrap = document.createElement('label');
    wrap.style.cssText = 'display:flex;align-items:flex-start;gap:10px;background:var(--bg-0);border:1px solid var(--bg-4);border-radius:10px;padding:10px 12px;cursor:pointer;';
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.checked = checked === true;
    input.style.cssText = 'margin-top:2px;accent-color:#00a884;flex-shrink:0;';
    const text = document.createElement('div');
    const title = document.createElement('div');
    title.style.cssText = 'font-size:13px;color:var(--text-1);font-weight:600;margin-bottom:3px;';
    title.textContent = label;
    const desc = document.createElement('div');
    desc.style.cssText = 'font-size:11px;color:var(--text-2);line-height:1.4;';
    desc.textContent = hint;
    text.appendChild(title);
    text.appendChild(desc);
    wrap.appendChild(input);
    wrap.appendChild(text);
    return { wrap, input };
  }

  function saveBtn(label, onClick) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = label;
    btn.style.cssText = 'background:#00a884;border:none;color:#111b21;border-radius:8px;padding:9px 20px;font-size:13px;font-weight:600;cursor:pointer;margin-top:6px;';
    btn.onclick = onClick;
    return btn;
  }

  // Working copy of webhooks
  let webhooks = JSON.parse(JSON.stringify(session.webhooks || []));

  function renderTab(tab) {
    body.innerHTML = '';

    if (tab === 'details') {
      const initialSessionName = session.metadata?.labelEditedManually
        ? (session.metadata?.label || session.name || '')
        : (session.name || session.metadata?.label || '');
      const labelInp = styledInput(initialSessionName, 'Session name');
      const notesInp = document.createElement('textarea');
      notesInp.value = session.metadata?.notes || '';
      notesInp.placeholder = 'Private notes about this session...';
      notesInp.rows = 3;
      notesInp.style.cssText = 'width:100%;background:var(--bg-3);border:1px solid var(--bg-4);border-radius:8px;padding:8px 12px;color:var(--text-1);font-size:13px;outline:none;resize:vertical;box-sizing:border-box;';
      const showOnline = settingToggle(
        'Show WhatsApp online status',
        'When off, this session stays connected for API, socket, and automation work but sends unavailable presence to WhatsApp.',
        session.metadata?.showOnlineStatus === true,
      );

      const errEl = document.createElement('div');
      errEl.style.cssText = 'color:#ef4444;font-size:12px;margin-top:6px;display:none;';

      body.appendChild(fieldGroup('Session Name', labelInp, 'Shown in the sidebar and session picker while the phone number stays visible below.'));
      body.appendChild(fieldGroup('Notes', notesInp));
      body.appendChild(fieldGroup('Presence', showOnline.wrap));
      body.appendChild(errEl);
      body.appendChild(saveBtn('Save Details', async () => {
        errEl.style.display = 'none';
        const manualLabel = labelInp.value.trim();
        const labelEditedManually = !!manualLabel;
        const autoLabel = String(session.name || session.metadata?.name || '').trim();
        const label = manualLabel || autoLabel || session.metadata?.label || session.sessionId;
        const notes = notesInp.value.trim();
        const showOnlineStatus = showOnline.input.checked === true;
        try {
          const res = await apiFetch(`/api/sessions/${encodeURIComponent(session.sessionId)}/config`, {
            method: 'PATCH',
            body: JSON.stringify({ metadata: { ...session.metadata, label, labelEditedManually, notes, showOnlineStatus } }),
          });
          const data = await res.json();
          if (!data.success) { errEl.textContent = data.message || 'Failed'; errEl.style.display = ''; return; }
          session.metadata = { ...session.metadata, label, labelEditedManually, notes, showOnlineStatus };
          overlay.remove();
          await loadSessions({ forceBootstrap: true });
          showToast('Instance updated');
        } catch (err) { errEl.textContent = err.message; errEl.style.display = ''; }
      }));

    } else if (tab === 'webhooks') {
      const note = document.createElement('div');
      note.style.cssText = 'font-size:12px;color:var(--text-2);margin-bottom:14px;line-height:1.5;';
      note.textContent = 'Webhooks receive POST requests when events occur in this session.';
      body.appendChild(note);

      const listEl = document.createElement('div');
      listEl.id = 'webhookList';
      body.appendChild(listEl);

      const ALL_EVENTS = ['all', 'message', 'message.sent', 'message.update', 'connection.update', 'presence.update', 'group.update', 'call'];

      function renderWebhookList() {
        listEl.innerHTML = '';
        if (!webhooks.length) {
          const empty = document.createElement('div');
          empty.style.cssText = 'font-size:13px;color:var(--text-2);padding:8px 0;margin-bottom:8px;';
          empty.textContent = 'No webhooks configured.';
          listEl.appendChild(empty);
        }
        webhooks.forEach((wh, idx) => {
          const row = document.createElement('div');
          row.style.cssText = 'background:var(--bg-0);border-radius:8px;padding:12px;margin-bottom:8px;';
          const eventsStr = (wh.events || ['all']).join(', ');
          // XSS: webhook URLs are user-supplied and only scheme-checked —
          // render via escapeHtml so `http://x"><img src=x onerror=…>`
          // cannot execute in another admin's browser.
          row.innerHTML = `
            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:6px;">
              <div style="font-size:13px;color:var(--text-1);word-break:break-all;flex:1;">${escapeHtml(String(wh.url || ''))}</div>
              <button type="button" data-idx="${idx}" class="wh-remove-btn" style="background:none;border:none;color:#ef4444;cursor:pointer;font-size:14px;flex-shrink:0;"><i class="bi bi-trash"></i></button>
            </div>
            <div style="font-size:11px;color:var(--text-2);">Events: ${escapeHtml(eventsStr)}</div>`;
          row.querySelector('.wh-remove-btn').onclick = async (ev) => {
            const btn = ev.currentTarget;
            if (btn.disabled) return;
            btn.disabled = true;
            const removed = webhooks.splice(idx, 1);
            const ok = await saveWebhooks();
            if (!ok) {
              webhooks.splice(idx, 0, ...removed); // restore on failure
              btn.disabled = false;
              showToast('Failed to remove webhook');
              return;
            }
            renderWebhookList();
          };
          listEl.appendChild(row);
        });
      }

      async function saveWebhooks() {
        try {
          const r = await apiFetch(`/api/sessions/${encodeURIComponent(session.sessionId)}/config`, {
            method: 'PATCH',
            body: JSON.stringify({ webhooks }),
          });
          const d = await r.json().catch(() => ({}));
          if (!r.ok || !d.success) {
            showToast(d.message || 'Failed to save webhooks');
            return false;
          }
          session.webhooks = webhooks;
          return true;
        } catch (err) {
          showToast('Failed to save webhooks');
          return false;
        }
      }

      renderWebhookList();

      // Add webhook form
      const sep = document.createElement('div');
      sep.style.cssText = 'font-size:12px;color:var(--text-2);margin:14px 0 8px;text-transform:uppercase;letter-spacing:.5px;';
      sep.textContent = 'Add Webhook';
      body.appendChild(sep);

      const urlInp = styledInput('', 'https://your-server.com/webhook');
      body.appendChild(fieldGroup('URL', urlInp));

      const eventsWrap = document.createElement('div');
      eventsWrap.style.cssText = 'display:flex;flex-wrap:wrap;gap:6px;margin-bottom:14px;';
      const evChecks = {};
      ALL_EVENTS.forEach(ev => {
        const lbl = document.createElement('label');
        lbl.style.cssText = 'display:flex;align-items:center;gap:4px;font-size:12px;color:var(--text-1);cursor:pointer;background:var(--bg-3);padding:4px 8px;border-radius:6px;';
        const chk = document.createElement('input');
        chk.type = 'checkbox';
        chk.checked = ev === 'all';
        lbl.appendChild(chk);
        lbl.appendChild(document.createTextNode(ev));
        evChecks[ev] = chk;
        eventsWrap.appendChild(lbl);
      });
      const eventsLabel = document.createElement('div');
      eventsLabel.style.cssText = 'font-size:12px;color:var(--text-2);margin-bottom:4px;';
      eventsLabel.textContent = 'Events to receive';
      body.appendChild(eventsLabel);
      body.appendChild(eventsWrap);

      const addBtn = document.createElement('button');
      addBtn.type = 'button';
      addBtn.textContent = 'Add Webhook';
      addBtn.style.cssText = 'background:var(--bg-3);border:1px solid var(--bg-4);color:var(--text-1);border-radius:8px;padding:8px 16px;font-size:13px;cursor:pointer;';
      addBtn.onclick = async () => {
        const url = urlInp.value.trim();
        if (!url || !url.startsWith('http')) { showToast('Enter a valid URL'); return; }
        if (addBtn.disabled) return;
        addBtn.disabled = true;
        try {
          const selectedEvents = ALL_EVENTS.filter(ev => evChecks[ev].checked);
          const candidate = { url, events: selectedEvents.length ? selectedEvents : ['all'] };
          webhooks.push(candidate);
          const ok = await saveWebhooks();
          if (!ok) {
            webhooks.pop(); // do not keep a phantom entry on failure
            return;
          }
          urlInp.value = '';
          renderWebhookList();
          showToast('Webhook added');
        } finally {
          addBtn.disabled = false;
        }
      };
      body.appendChild(addBtn);

    } else if (tab === 'users') {
      // â”€â”€ Users / Permissions tab â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
      const ownerRow = document.createElement('div');
      ownerRow.style.cssText = 'display:flex;align-items:center;gap:10px;padding:10px 12px;background:var(--bg-0);border-radius:8px;margin-bottom:14px;';
      const ownerAvatar = document.createElement('div');
      ownerAvatar.style.cssText = 'width:34px;height:34px;border-radius:50%;background:#005c4b;display:flex;align-items:center;justify-content:center;font-size:13px;font-weight:700;color:#fff;flex-shrink:0;';
      const ownerObj = session.user;
      const ownerName = ownerObj ? getSessionUserLabel(ownerObj) : 'â€”';
      const ownerSecondary = ownerObj ? getSessionUserSecondary(ownerObj) : '';
      ownerAvatar.textContent = ownerName.charAt(0).toUpperCase() || '?';
      const ownerInfo = document.createElement('div');
      ownerInfo.style.cssText = 'flex:1;min-width:0;';
      ownerInfo.innerHTML = `<div style="font-size:13px;color:var(--text-1);font-weight:500;">${escapeHtml(ownerName)}</div><div style="font-size:11px;color:var(--text-2);">${escapeHtml(ownerSecondary || 'Owner')}</div>`;
      const ownerBadge = document.createElement('span');
      ownerBadge.style.cssText = 'font-size:11px;background:#005c4b;color:#25d366;padding:2px 8px;border-radius:12px;flex-shrink:0;';
      ownerBadge.textContent = 'owner';
      ownerRow.appendChild(ownerAvatar); ownerRow.appendChild(ownerInfo); ownerRow.appendChild(ownerBadge);
      body.appendChild(ownerRow);

      const sep = document.createElement('div');
      sep.style.cssText = 'font-size:12px;color:var(--text-2);margin-bottom:8px;text-transform:uppercase;letter-spacing:.5px;';
      sep.textContent = 'Additional Users';
      body.appendChild(sep);

      const permListEl = document.createElement('div');
      body.appendChild(permListEl);

      async function loadPermissions() {
        try {
          const r = await apiFetch(`/api/session-permissions/${encodeURIComponent(session.sessionId)}`);
          const d = await r.json();
          permListEl.innerHTML = '';
          const perms = d.success ? (d.data || []) : [];
          if (!perms.length) {
            const empty = document.createElement('div');
            empty.style.cssText = 'font-size:13px;color:var(--text-2);padding:6px 0 12px;';
            empty.textContent = 'No additional users assigned.';
            permListEl.appendChild(empty);
          }
          perms.forEach(p => {
            const row = document.createElement('div');
            row.style.cssText = 'display:flex;align-items:center;gap:10px;padding:8px 10px;background:var(--bg-0);border-radius:8px;margin-bottom:6px;';
            const av = document.createElement('div');
            av.style.cssText = 'width:32px;height:32px;border-radius:50%;background:var(--bg-3);display:flex;align-items:center;justify-content:center;font-size:12px;font-weight:700;color:var(--text-1);flex-shrink:0;';
            const userLabel = getSessionUserLabel(p);
            const userSecondary = getSessionUserSecondary(p);
            av.textContent = userLabel.charAt(0).toUpperCase();
            const uname = document.createElement('div');
            uname.style.cssText = 'flex:1;min-width:0;';
            uname.innerHTML = `<div style="font-size:13px;color:var(--text-1);">${escapeHtml(userLabel)}</div><div style="font-size:11px;color:var(--text-2);">${escapeHtml(userSecondary || `ID: ${p.user_id}`)}</div>`;
            const roleSel = document.createElement('select');
            roleSel.style.cssText = 'background:var(--bg-3);border:1px solid var(--bg-4);color:var(--text-1);border-radius:6px;padding:3px 6px;font-size:12px;cursor:pointer;';
            [
              { value: 'viewer', label: 'Viewer', matches: ['viewer'] },
              { value: 'user', label: 'User', matches: ['user', 'participant', 'sender'] },
              { value: 'manager', label: 'Manager', matches: ['manager', 'group_operator', 'group-operator'] },
            ].forEach(({ value, label, matches }) => {
              const opt = document.createElement('option');
              const normalizedRole = String(p.role || '').trim().toLowerCase();
              opt.value = value;
              opt.textContent = label;
              opt.selected = matches.includes(normalizedRole);
              roleSel.appendChild(opt);
            });
            roleSel.onchange = async () => {
              await apiFetch('/api/session-permissions', { method: 'POST', body: JSON.stringify({ userId: p.user_id, sessionId: session.sessionId, role: roleSel.value }) });
              showToast('Role updated');
            };
            const removeBtn = document.createElement('button');
            removeBtn.type = 'button';
            removeBtn.innerHTML = '<i class="bi bi-trash"></i>';
            removeBtn.style.cssText = 'background:none;border:none;color:#ef4444;cursor:pointer;font-size:14px;flex-shrink:0;padding:0 4px;';
            removeBtn.onclick = async () => {
              await apiFetch(`/api/session-permissions/${p.user_id}/${encodeURIComponent(session.sessionId)}`, { method: 'DELETE' });
              loadPermissions();
              showToast('User removed');
            };
            row.appendChild(av); row.appendChild(uname); row.appendChild(roleSel); row.appendChild(removeBtn);
            permListEl.appendChild(row);
          });
        } catch (e) {
          permListEl.innerHTML = `<div style="color:#ef4444;font-size:12px;">${escapeHtml(e.message || 'Failed to load')}</div>`;
        }
      }

      // Add user form
      const addSep = document.createElement('div');
      addSep.style.cssText = 'font-size:12px;color:var(--text-2);margin:14px 0 8px;text-transform:uppercase;letter-spacing:.5px;';
      addSep.textContent = 'Add User';
      const userInp = styledInput('', 'Email, phone, name, or user ID');
      const roleSelAdd = document.createElement('select');
      roleSelAdd.style.cssText = 'width:100%;background:var(--bg-3);border:1px solid var(--bg-4);color:var(--text-1);border-radius:8px;padding:8px 10px;font-size:13px;margin-bottom:12px;cursor:pointer;box-sizing:border-box;';
      [
        { value: 'viewer', label: 'Viewer' },
        { value: 'user', label: 'User' },
        { value: 'manager', label: 'Manager' },
      ].forEach(({ value, label }) => {
        const opt = document.createElement('option'); opt.value = value; opt.textContent = label;
        roleSelAdd.appendChild(opt);
      });
      const addUserBtn = document.createElement('button');
      addUserBtn.type = 'button';
      addUserBtn.textContent = 'Add User';
      addUserBtn.style.cssText = 'background:var(--bg-3);border:1px solid var(--bg-4);color:var(--text-1);border-radius:8px;padding:8px 16px;font-size:13px;cursor:pointer;';
      addUserBtn.onclick = async () => {
        const val = userInp.value.trim();
        if (!val) { showToast('Enter an email, phone, name, or user ID'); return; }
        // Look up user id from the users list
        try {
          const ur = await apiFetch('/api/users');
          const ud = await ur.json();
          const users = ud.success ? (ud.data || []) : [];
          const found = findSessionUserByIdentity(users, val);
          if (!found) { showToast('User not found'); return; }
          await apiFetch('/api/session-permissions', { method: 'POST', body: JSON.stringify({ userId: found.id, sessionId: session.sessionId, role: roleSelAdd.value }) });
          userInp.value = '';
          loadPermissions();
          showToast('User added');
        } catch (e) { showToast('Error: ' + e.message); }
      };
      body.appendChild(addSep);
      body.appendChild(fieldGroup('User', userInp));
      body.appendChild(fieldGroup('Role', roleSelAdd));
      body.appendChild(addUserBtn);
      loadPermissions();

    } else if (tab === 'info') {
      const connected = typeof isSessionConnectedState === 'function' ? isSessionConnectedState(session) : session.isConnected;
      const sessionPrimary = typeof getSessionPhoneFirstLabel === 'function'
        ? (getSessionPhoneFirstLabel(session) || session.sessionId)
        : (session.phoneNumber || session.phone || session.sessionId);
      const rows = [
        ['Session', sessionPrimary || 'â€”'],
        ['Status', typeof getSessionConnectionLabel === 'function' ? getSessionConnectionLabel(session) : (session.status || (connected ? 'Connected' : 'Disconnected'))],
        ['Connected', connected ? 'Yes' : 'No'],
        ['WhatsApp Presence', session.metadata?.showOnlineStatus === true ? 'Show online' : 'Stay offline'],
        ['Label', session.metadata?.label || 'â€”'],
        ['User', session.user ? (typeof session.user === 'object' ? getSessionUserLabel(session.user) : session.user) : 'â€”'],
      ];
      const table = document.createElement('table');
      table.style.cssText = 'width:100%;border-collapse:collapse;font-size:13px;';
      rows.forEach(([k, v]) => {
        const tr = document.createElement('tr');
        tr.innerHTML = `<td style="padding:8px 0;color:var(--text-2);width:120px">${k}</td><td style="padding:8px 0;color:var(--text-1);word-break:break-all">${v}</td>`;
        table.appendChild(tr);
      });
      body.appendChild(table);

      const dangerSep = document.createElement('div');
      dangerSep.style.cssText = 'font-size:12px;color:var(--text-2);margin:20px 0 10px;text-transform:uppercase;letter-spacing:.5px;';
      dangerSep.textContent = 'Danger Zone';
      body.appendChild(dangerSep);

      const deleteBtn = document.createElement('button');
      deleteBtn.type = 'button';
      deleteBtn.textContent = 'Delete Instance';
      deleteBtn.style.cssText = 'background:none;border:1px solid #ef4444;color:#ef4444;border-radius:8px;padding:8px 16px;font-size:13px;cursor:pointer;';
      deleteBtn.onclick = async () => {
        if (!confirm(`Delete session "${getSessionDisplayName(session)}"? This cannot be undone.`)) return;
        try {
          const res = await apiFetch(`/api/sessions/${encodeURIComponent(session.sessionId)}`, { method: 'DELETE' });
          const data = await res.json();
          if (!data.success) { showToast('Failed: ' + data.message); return; }
          overlay.remove();
          await loadSessions({ forceBootstrap: true });
          showToast('Instance deleted');
        } catch (err) { showToast('Error: ' + err.message); }
      };
      body.appendChild(deleteBtn);
    }
  }

  renderTab(activeTab);
  overlay.appendChild(card);
  document.body.appendChild(overlay);
  // Session edit is a form â€” no backdrop close
}



function openSessionPickerPopup(anchorId = 'sidebarUserCard') {
  // Magic link mode â€” session switching not allowed
  if (window.MAGIC_MODE) return;
  if (typeof canOpenSessionPicker === 'function' && !canOpenSessionPicker()) return;
  const managedSessions = typeof getOwnerManagedSessions === 'function' ? getOwnerManagedSessions() : (state.sessions || []);
  const existing = document.getElementById('sessionPickerPopup');
  if (existing) { existing.remove(); return; }

  const popup = document.createElement('div');
  popup.id = 'sessionPickerPopup';
  popup.className = 'session-picker-popup';
  if (anchorId === 'apiOnlySessionBtn') popup.classList.add('session-picker-popup-topbar');

  const header = document.createElement('div');
  header.className = 'session-picker-header';
  header.textContent = 'WhatsApp Instances';
  popup.appendChild(header);

  const list = document.createElement('div');
  list.className = 'session-picker-list';

  if (!managedSessions.length) {
    const empty = document.createElement('div');
    empty.style.cssText = 'padding:16px 14px;font-size:13px;color:var(--text-2);text-align:center;';
    empty.textContent = 'No owned instances available.';
    list.appendChild(empty);
  } else {
    managedSessions.forEach((s) => {
      const isActive = s.sessionId === state.activeSessionId;
      const connected = typeof isSessionConnectedState === 'function' ? isSessionConnectedState(s) : s.isConnected;
      const item = document.createElement('div');
      item.className = 'session-picker-item' + (isActive ? ' active' : '');

      // Avatar circle with status dot overlay
      const avatarWrap = document.createElement('div');
      avatarWrap.style.cssText = 'position:relative;flex-shrink:0;';
      const avatarEl = document.createElement('div');
      avatarEl.className = 'session-picker-avatar';
      avatarEl.dataset.connected = connected ? '1' : '0';
      const displayLabel = getSessionSecondaryDisplay(s) || getSessionDisplayName(s) || '?';
      avatarEl.textContent = getInitial(displayLabel);
      if (connected) {
        apiFetch(`/api/sessions/${encodeURIComponent(s.sessionId)}/profile-picture`)
          .then(r => r.json()).then(d => {
            const pic = d.data?.url;
            if (pic && avatarEl.isConnected) {
              const img = document.createElement('img');
              img.src = pic;
              img.onerror = () => img.remove();
              avatarEl.textContent = '';
              avatarEl.appendChild(img);
            }
          }).catch(() => {});
      }
      avatarWrap.appendChild(avatarEl);
      // Edit overlay â€” only on the active (selected) session
      if (isActive && connected) {
        const editOverlay = document.createElement('div');
        editOverlay.style.cssText = 'position:absolute;inset:0;border-radius:50%;background:rgba(0,0,0,0.45);display:flex;align-items:center;justify-content:center;opacity:0;transition:opacity 0.15s;cursor:pointer;';
        editOverlay.innerHTML = '<i class="bi bi-pencil-fill" style="color:#fff;font-size:14px;"></i>';
        editOverlay.title = 'Edit WhatsApp profile';
        editOverlay.onclick = (e) => { e.stopPropagation(); popup.remove(); openMyWAProfileOverlay(s.sessionId); };
        avatarWrap.addEventListener('mouseenter', () => editOverlay.style.opacity = '1');
        avatarWrap.addEventListener('mouseleave', () => editOverlay.style.opacity = '0');
        avatarWrap.appendChild(editOverlay);
      }

      const info = document.createElement('div');
      info.className = 'session-picker-info';
      const nameEl = document.createElement('div');
      nameEl.className = 'session-picker-name';
      nameEl.textContent = getSessionDisplayName(s);
      info.appendChild(nameEl);
      const phoneLine = getSessionSecondaryDisplay(s);
      if (phoneLine && phoneLine !== getSessionDisplayName(s)) {
        const phoneEl = document.createElement('div');
        phoneEl.className = 'session-picker-phone';
        phoneEl.textContent = phoneLine;
        info.appendChild(phoneEl);
      }

      const actions = document.createElement('div');
      actions.className = 'session-picker-actions';

      const switchBtn = document.createElement('button');
      switchBtn.type = 'button';
      switchBtn.className = 'session-picker-btn';
      if (isActive) {
        switchBtn.textContent = 'Edit';
        switchBtn.onclick = (e) => {
          e.stopPropagation();
          popup.remove();
          openEditSessionOverlay(s);
        };
      } else {
        switchBtn.textContent = 'Switch';
        switchBtn.onclick = (e) => {
          e.stopPropagation();
          popup.remove();
          if (typeof setActiveSessionId === 'function') setActiveSessionId(s.sessionId, { persist: true });
          else {
            state.activeSessionId = s.sessionId;
            if (typeof setActiveChatId === 'function') setActiveChatId(null);
            else state.activeChatId = null;
          }
          // Eco mode: wake a sleeping session immediately on switch so the
          // workspace goes live without waiting for the heartbeat cycle.
          if (typeof getSessionConnectionStatus === 'function' && getSessionConnectionStatus(s) === 'hibernated') {
            apiFetch(`/api/sessions/${encodeURIComponent(s.sessionId)}/wake`, { method: 'POST', body: {} }).catch(() => {});
          }
          renderSessions();
          renderMessages();
          loadChats();
          updateInputEnabled();
        };
      }

      const qrBtn = document.createElement('button');
      qrBtn.type = 'button';
      qrBtn.className = 'session-picker-btn';
      if (connected && !isMagicLinkLogin() && (typeof canCreateMagicLinks === 'function' ? canCreateMagicLinks() : true)) {
        qrBtn.textContent = 'Link';
        qrBtn.title = 'Generate instance magic link & QR';
        qrBtn.onclick = async (e) => {
          e.stopPropagation();
          const ans = await promptLabelAndRole('Session link', 'e.g. Shared with support team...', '', null, true);
          if (ans === null) return; // cancelled
          const { label, role, oneTime } = ans;
          qrBtn.disabled = true; qrBtn.textContent = '...';
          try {
            const r = await apiFetch('/api/session-link', {
              method: 'POST',
              body: JSON.stringify({ sessionId: s.sessionId, label: label || null, role, oneTime }),
            });
            const d = await r.json();
            if (!d.success) throw new Error(d.message || 'Failed');
            const link = `${window.location.origin}?stoken=${encodeURIComponent(d.data.token)}`;
            qrBtn.textContent = 'Link';
            qrBtn.disabled = false;
            const linkLabel = label || (typeof getSessionPhoneFirstLabel === 'function' ? getSessionPhoneFirstLabel(s) : '') || s.sessionId;
            _showMagicLinkQrPopup(link, linkLabel);
          } catch (err) {
            qrBtn.textContent = 'Error';
            setTimeout(() => { qrBtn.textContent = 'Link'; qrBtn.disabled = false; }, 1500);
          }
        };
      } else {
        qrBtn.textContent = 'QR';
        qrBtn.title = 'Show QR to reconnect';
        qrBtn.onclick = (e) => {
          e.stopPropagation();
          popup.remove();
          if (typeof setActiveSessionId === 'function') setActiveSessionId(s.sessionId, { persist: true });
          else {
            state.activeSessionId = s.sessionId;
            if (typeof setActiveChatId === 'function') setActiveChatId(null);
            else state.activeChatId = null;
          }
          renderSessions();
          renderMessages();
          updateInputEnabled();
        };
      }

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'session-picker-btn danger';
      delBtn.textContent = 'Delete';
      delBtn.onclick = (e) => {
        e.stopPropagation();
        popup.remove();
        deleteSession(s.sessionId);
      };

      actions.appendChild(switchBtn);
      if (!isMagicLinkLogin()) actions.appendChild(qrBtn);
      actions.appendChild(delBtn);

      // Clicking the name/info area switches to that session (if not already active)
      if (!isActive) {
        info.style.cursor = 'pointer';
        info.title = 'Switch to this instance';
        info.onclick = () => {
          popup.remove();
          if (typeof setActiveSessionId === 'function') setActiveSessionId(s.sessionId, { persist: true });
          else {
            state.activeSessionId = s.sessionId;
            if (typeof setActiveChatId === 'function') setActiveChatId(null);
            else state.activeChatId = null;
          }
          renderSessions();
          renderMessages();
          loadChats();
          updateInputEnabled();
        };
      }

      item.appendChild(avatarWrap);
      item.appendChild(info);
      item.appendChild(actions);
      list.appendChild(item);
    });
  }
  popup.appendChild(list);

  const footer = document.createElement('div');
  footer.className = 'session-picker-footer';
  if (!(typeof isSessionMagicLinkLogin === 'function' ? isSessionMagicLinkLogin() : !!window.MAGIC_MODE)) {
    const addBtn = document.createElement('button');
    addBtn.type = 'button';
    addBtn.className = 'session-picker-add-btn';
    addBtn.innerHTML = '<i class="bi bi-plus-lg"></i> Add new session';
    addBtn.onclick = () => { popup.remove(); createNewSession(); };
    footer.appendChild(addBtn);
  }
  popup.appendChild(footer);

  document.body.appendChild(popup);

  // Position relative to the anchor element
  const anchor = document.getElementById(anchorId);
  if (anchor) {
    const rect = anchor.getBoundingClientRect();
    // For rail button (on the left side), open to the right; otherwise open below
    const isRail = anchorId === 'btnSessionManager';
    const isTopbar = anchorId === 'apiOnlySessionBtn';
    const popupWidth = Math.min(420, Math.max(280, window.innerWidth - 16));
    let top, left;
    if (isRail) {
      top = rect.top;
      left = rect.right + 8;
      if (top + 480 > window.innerHeight) top = Math.max(8, window.innerHeight - 488);
      if (left + popupWidth > window.innerWidth) left = Math.max(8, window.innerWidth - popupWidth - 8);
    } else if (isTopbar) {
      top = rect.bottom + 6;
      left = rect.right - popupWidth;
      if (top + 480 > window.innerHeight) top = Math.max(8, rect.top - 486);
      left = Math.max(8, Math.min(left, window.innerWidth - popupWidth - 8));
    } else {
      top = rect.bottom + 6;
      left = rect.left;
      if (top + 480 > window.innerHeight) top = Math.max(8, rect.top - 486);
      if (left + popupWidth > window.innerWidth) left = Math.max(8, window.innerWidth - popupWidth - 8);
    }
    popup.style.width = popupWidth + 'px';
    popup.style.top = top + 'px';
    popup.style.left = left + 'px';
  }

  // Close on outside click
  const closeHandler = (e) => {
    const p = document.getElementById('sessionPickerPopup');
    const anch = document.getElementById(anchorId);
    if (!p) { document.removeEventListener('click', closeHandler); return; }
    if (!p.contains(e.target) && !(anch && anch.contains(e.target))) {
      p.remove();
      document.removeEventListener('click', closeHandler);
    }
  };
  setTimeout(() => document.addEventListener('click', closeHandler), 10);
}

// =============================================================
// Mobile navigation helpers
// =============================================================



async function showQr(sessionId) {
  try {
    const res = await apiFetch(`/api/sessions/${encodeURIComponent(sessionId)}/qr`);
    const data = await res.json();
    if (!data.success || !data.data || !data.data.qrCode) {
      setError(data.message || 'QR not available yet. Please wait...');
      return;
    }
    const existing = document.getElementById('qrOverlay');
    if (existing) existing.remove();

    const overlay = document.createElement('div');
    overlay.id = 'qrOverlay';
    overlay.className = 'overlay';

    const card = document.createElement('div');
    card.className = 'overlay-card';

    const header = document.createElement('div');
    header.className = 'overlay-header';
    const title = document.createElement('div');
    title.textContent = 'Scan WhatsApp QR';
    const closeBtn = document.createElement('button');
    closeBtn.className = 'overlay-close';
    closeBtn.innerHTML = '&times;';
    closeBtn.onclick = () => overlay.remove();
    header.appendChild(title);
    header.appendChild(closeBtn);

    const body = document.createElement('div');
    body.className = 'overlay-body d-flex flex-column align-items-center';

    const info = document.createElement('div');
    info.className = 'small text-secondary mb-2';
    info.textContent = 'Open WhatsApp on your phone, go to Linked devices, and scan this code.';
    body.appendChild(info);

    const img = new Image();
    img.src = data.data.qrCode;
    img.alt = 'WhatsApp QR code';
    img.style.maxWidth = '260px';
    img.style.borderRadius = '8px';
    body.appendChild(img);

    card.appendChild(header);
    card.appendChild(body);
    overlay.appendChild(card);
    document.body.appendChild(overlay);
  } catch (err) {
    setError(err.message || 'Failed to load QR');
  }
}



/* A session the UI is looking at was deleted server-side (socket event or a
   404 "Session not found"). Leave its workspace cleanly and land the user back
   on the dashboard home so stale tabs never keep polling a dead session. */
async function handleSessionGone(sessionId, options = {}) {
  const target = String(sessionId || '').trim();
  if (!target) return;
  const wasActive = state.activeSessionId === target;
  try {
    if (wasActive) {
      if (typeof setActiveSessionId === 'function') setActiveSessionId(null, { persist: true });
      if (typeof setActiveChatId === 'function') setActiveChatId(null);
      else state.activeChatId = null;
      if (typeof hideQrScreen === 'function') hideQrScreen(target);
      const qrScreen = document.getElementById('qrScreen');
      if (qrScreen) qrScreen.classList.add('d-none');
    }
    state.sessions = (Array.isArray(state.sessions) ? state.sessions : [])
      .filter((item) => item?.sessionId !== target);
    if (typeof renderSessions === 'function') renderSessions();
    if (wasActive && typeof renderMessages === 'function') renderMessages();
  } catch {}
  if (options.viaSocket || wasActive) {
    if (typeof showToast === 'function') {
      showToast(`Instance "${target}" was deleted`, 'info');
    }
    if (typeof showDashboardHome === 'function' && wasActive) {
      showDashboardHome({ skipUrl: false });
    }
  }
  try {
    await loadSessions({ forceBootstrap: true });
  } catch {}
}
window.handleSessionGone = handleSessionGone;

async function deleteSession(sessionId) {
  const session = state.sessions.find((item) => item.sessionId === sessionId) || null;
  const primary = String(
    session && typeof getSessionDisplayName === 'function'
      ? getSessionDisplayName(session)
      : (session?.phoneNumber || sessionId || 'Session')
  ).trim();
  const secondary = String(
    session && typeof getSessionSecondaryDisplay === 'function'
      ? getSessionSecondaryDisplay(session)
      : ''
  ).trim();
  const message = secondary
    ? `Delete session "${primary}" (${secondary})? This will log out WhatsApp and remove all session data.`
    : `Delete session "${primary}"? This will log out WhatsApp and remove all session data.`;
  const confirmed = await showConfirmDialog(
    'Delete Session',
    message,
    'Delete',
    'danger'
  );
  if (!confirmed) return;
  try {
    const res = await apiFetch(`/api/sessions/${encodeURIComponent(sessionId)}`, {
      method: 'DELETE',
    });
    const data = await res.json();
    if (!data.success) {
      setError(data.message || 'Failed to delete instance');
      return;
    }
    if (state.activeSessionId === sessionId) {
      state.activeSessionId = null;
      if (typeof setActiveChatId === 'function') setActiveChatId(null);
      else state.activeChatId = null;
    }
    if (typeof window._clearBrowserSessionClientState === 'function') {
      await window._clearBrowserSessionClientState([sessionId], { clearAll: false, userId: state.user?.id || null });
    }
    await loadSessions({ forceBootstrap: true });
    renderMessages();
  } catch (err) {
    setError(err.message || 'Failed to delete session');
  }
}

// =============================================================
// Custom confirm dialog (replaces browser confirm())
// =============================================================
