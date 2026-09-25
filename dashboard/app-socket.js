function debounce(fn, delay) {
  let timer;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), delay);
  };
}

window._typingPresenceCache = window._typingPresenceCache || {};
const _socketSessionStatuses = new Map();
const _socketSubscribedSessions = new Set();
let _socketSessionsRefreshTimer = null;
let _socketSessionsRefreshResolvers = [];
const SOCKET_SUBSCRIBE_ALL_SESSIONS = window.WHATSAPI_SUBSCRIBE_ALL_SESSIONS === true;
const _socketStandbyDirty = {
  sessions: false,
  chats: false,
  messages: false,
  chatInfo: false,
  calls: false,
  communities: false,
};

function _isSocketUiStandby() {
  return document.visibilityState === 'hidden';
}

function _markSocketStandbyDirty(families = []) {
  for (const family of Array.isArray(families) ? families : [families]) {
    if (family && Object.prototype.hasOwnProperty.call(_socketStandbyDirty, family)) {
      _socketStandbyDirty[family] = true;
    }
  }
}

function _hasSocketStandbyDirty() {
  return Object.values(_socketStandbyDirty).some(Boolean);
}

function _takeSocketStandbyDirty() {
  const dirty = { ..._socketStandbyDirty };
  Object.keys(_socketStandbyDirty).forEach((key) => {
    _socketStandbyDirty[key] = false;
  });
  return dirty;
}

function flushSocketStandbyDirty() {
  if (_isSocketUiStandby() || !_hasSocketStandbyDirty()) return;
  const dirty = _takeSocketStandbyDirty();
  const activeConnected = typeof isActiveSessionConnected === 'function'
    ? isActiveSessionConnected()
    : true;
  if (dirty.sessions && typeof loadSessions === 'function') {
    loadSessions().catch(() => {});
  }
  if (dirty.chats && typeof loadChats === 'function' && activeConnected) {
    loadChats().catch(() => {});
  }
  if (dirty.messages && state.activeChatId && typeof loadMessages === 'function') {
    loadMessages().catch(() => {});
  }
  if (dirty.chatInfo && state.activeChatId && typeof loadChatInfo === 'function' && activeConnected) {
    loadChatInfo().catch(() => {});
  }
  // dirty.calls hook removed together with the dead calls panel family
  // (loadCalls/renderCalls/openCallDetailsOverlay) — see app-chats.js.
  if (dirty.communities && state.activeScreen === 'communities' && typeof loadCommunitiesPanel === 'function') {
    loadCommunitiesPanel().catch(() => {});
  }
}

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') {
    flushSocketStandbyDirty();
  }
});

function _scheduleSessionsRefreshFromSocket(delay = 250) {
  return new Promise((resolve) => {
    _socketSessionsRefreshResolvers.push(resolve);
    clearTimeout(_socketSessionsRefreshTimer);
    _socketSessionsRefreshTimer = setTimeout(async () => {
      const resolvers = _socketSessionsRefreshResolvers;
      _socketSessionsRefreshResolvers = [];
      _socketSessionsRefreshTimer = null;
      try {
        await loadSessions();
      } finally {
        resolvers.forEach((done) => {
          try { done(); } catch {}
        });
      }
    }, Math.max(0, Number(delay) || 0));
  });
}

function _getTypingPresenceState(chatId) {
  return chatId ? (window._typingPresenceCache?.[chatId] || null) : null;
}

window._getTypingPresenceState = _getTypingPresenceState;

function _targetSocketSessionSubscriptions() {
  if (SOCKET_SUBSCRIBE_ALL_SESSIONS) {
    return new Set((state.sessions || [])
      .map((session) => String(session?.sessionId || '').trim())
      .filter(Boolean));
  }
  const activeSessionId = String(state.activeSessionId || state.user?.scopedSessionId || window.MAGIC_SESSION_ID || '').trim();
  return new Set(activeSessionId ? [activeSessionId] : []);
}

function syncSocketSessionSubscriptions() {
  if (!socket || !socket.connected) return;
  const next = _targetSocketSessionSubscriptions();
  for (const sessionId of _socketSubscribedSessions) {
    if (next.has(sessionId)) continue;
    socket.emit('unsubscribe', sessionId);
    _socketSubscribedSessions.delete(sessionId);
  }
  for (const sessionId of next) {
    if (_socketSubscribedSessions.has(sessionId)) continue;
    socket.emit('subscribe', sessionId);
    _socketSubscribedSessions.add(sessionId);
  }
}

window.syncSocketSessionSubscriptions = syncSocketSessionSubscriptions;

function _trimLiveEventText(value, limit = 6000) {
  const text = String(value || '');
  if (text.length <= limit) return text;
  return text.slice(0, limit) + '\n... [truncated]';
}

function _isLiveEventsDetailCaptureEnabled() {
  return window.WHATSAPI_LIVE_EVENTS_CAPTURE_DETAIL === true
    || !!document.getElementById('liveEventsPanel');
}

function _buildLiveEventSnapshot(event, data, options = {}) {
  const captureDetail = options.captureDetail === true;
  const sessionId = data?.sessionId || data?.message?.sessionId || '';
  if (event === 'message' || event === 'message.sent') {
    const msg = data?.message || {};
    const text = msg.text || msg.content || msg.caption || msg.body || '';
    const summary = {
      sessionId,
      chatId: msg.chatId || data?.chatId || '',
      id: msg.id || msg.message_id || '',
      type: msg.type || 'message',
      fromMe: !!msg.fromMe,
      preview: text ? String(text).slice(0, 160) : '',
    };
    return {
      sessionId,
      preview: `${summary.chatId || 'chat'} ${summary.fromMe ? 'me' : 'them'} ${summary.type}${summary.preview ? ` ${summary.preview}` : ''}`.trim(),
      fullText: JSON.stringify(summary, null, 2),
    };
  }

  if (event === 'presence.update') {
    const presences = Object.values(data?.presences || {});
    const counts = presences.reduce((acc, entry) => {
      const key = entry?.lastKnownPresence || entry?.presence || 'unknown';
      acc[key] = (acc[key] || 0) + 1;
      return acc;
    }, {});
    const summary = {
      sessionId,
      chatId: data?.chatId || data?.id || '',
      participantCount: presences.length,
      states: counts,
    };
    return {
      sessionId,
      preview: `${summary.chatId || 'chat'} presence ${JSON.stringify(counts)}`.slice(0, 180),
      fullText: JSON.stringify(summary, null, 2),
    };
  }

  if (event === 'message.update') {
    const updates = Array.isArray(data?.update) ? data.update : [data?.update || data].filter(Boolean);
    const statuses = updates.map((entry) => entry?.update?.status ?? entry?.status).filter((value) => value != null);
    const summary = {
      sessionId,
      count: updates.length,
      statuses,
      ids: updates.map((entry) => entry?.key?.id || entry?.id).filter(Boolean).slice(0, 10),
    };
    return {
      sessionId,
      preview: `ack updates x${summary.count}${summary.statuses.length ? ` [${summary.statuses.join(', ')}]` : ''}`.slice(0, 180),
      fullText: JSON.stringify(summary, null, 2),
    };
  }

  if (!captureDetail) {
    return {
      sessionId,
      preview: `${event || 'event'}${sessionId ? ` ${sessionId}` : ''}`.slice(0, 180),
      fullText: 'Full payload capture is skipped while Live Events is closed to reduce dashboard CPU and memory use.',
    };
  }

  let fullText = '';
  try {
    fullText = data != null ? JSON.stringify(data, null, 2) : '(no data)';
  } catch {
    fullText = String(data);
  }
  fullText = _trimLiveEventText(fullText);
  return {
    sessionId,
    preview: fullText.replace(/\s+/g, ' ').slice(0, 180),
    fullText,
  };
}


function initSocket() {
  if (socket) return;
  // socket.io client comes from /socket.io/socket.io.js
  const socketTransports = Array.isArray(window.WHATSAPI_SOCKET_TRANSPORTS) && window.WHATSAPI_SOCKET_TRANSPORTS.length
    ? window.WHATSAPI_SOCKET_TRANSPORTS
    : ['websocket'];
  socket = io(window.location.origin, {
    auth: {
      loginToken: state.user?.loginToken || '',
      token: window.MAGIC_TOKEN || state.user?.magicToken || '',
    },
    transports: socketTransports,
    upgrade: socketTransports.includes('polling'),
    rememberUpgrade: true,
  });

  const invalidateLiveCache = (sessionId, families = []) => {
    if (!sessionId || typeof invalidateApiResponseCache !== 'function') return;
    invalidateApiResponseCache({ sessionId, families }).catch(() => {});
  };

  // Intercept all events for the Live Events panel
  const _origEmit = socket.onevent.bind(socket);
  socket.onevent = function (packet) {
    _origEmit(packet);
    const [event, ...args] = packet.data || [];
    if (!event || event === 'connect' || event === 'disconnect') return;
    if (_isSocketUiStandby() && event === 'presence.update' && !_isLiveEventsDetailCaptureEnabled()) return;
    const snapshot = _buildLiveEventSnapshot(event, args[0], {
      captureDetail: _isLiveEventsDetailCaptureEnabled(),
    });
    _liveEvents.push({ ts: Date.now(), event, data: snapshot });
    if (_liveEvents.length > LIVE_EVENTS_MAX) _liveEvents.shift();
    appendLiveEvent(event, snapshot);
  };

  socket.on('connect', () => {
    _socketSubscribedSessions.clear();
    syncSocketSessionSubscriptions();
  });

  socket.on('disconnect', () => {
    // No-op for now; could show offline banner
  });

  socket.on('connection.update', (data) => {
    const nextStatus = data?.loggedOut ? 'logged_out' : data?.status;
    const previousStatus = data?.sessionId ? (_socketSessionStatuses.get(data.sessionId) || '') : '';
    const connectionStatusChanged = !data?.sessionId || !nextStatus || previousStatus !== nextStatus;
    if (connectionStatusChanged) {
      invalidateLiveCache(data?.sessionId, ['sessions', 'profile', 'contacts', 'chats', 'messages', 'chat-info']);
    }
    if (data?.sessionId && nextStatus) _socketSessionStatuses.set(data.sessionId, nextStatus);
    const isActiveConnectedEvent = state.activeSessionId === data.sessionId && nextStatus === 'connected';
    const isOnboardingConnect = isActiveConnectedEvent
      && typeof isQrOnboardingPinnedToSession === 'function'
      && isQrOnboardingPinnedToSession(data.sessionId);
    let sessionStateChanged = false;
    if (data.sessionId) {
      if (nextStatus === 'connected') {
        _connectedSessions.add(data.sessionId);
        // Update local session state immediately to prevent flicker
        const sess = state.sessions.find(s => s.sessionId === data.sessionId);
        const existingSession = sess;
        const wasConnected = !!(existingSession && (typeof isSessionConnectedState === 'function' ? isSessionConnectedState(existingSession) : existingSession.isConnected));
        if (sess && (!wasConnected || sess.status !== 'connected' || sess.connectionStatus !== 'connected')) {
          sess.isConnected = true;
          sess.status = 'connected';
          sess.connectionStatus = 'connected';
          sessionStateChanged = true;
        }
        if (state.activeSessionId === data.sessionId && !wasConnected && typeof setSessionBootstrapLabel === 'function') {
          setSessionBootstrapLabel(data.sessionId, 'Connected, syncing...', 15000);
        }
      } else if (nextStatus === 'connecting') {
        const sess = state.sessions.find(s => s.sessionId === data.sessionId);
        if (sess && !(typeof isSessionConnectedState === 'function' ? isSessionConnectedState(sess) : sess.isConnected)) {
          if (sess.isConnected !== false || sess.status !== 'connecting' || sess.connectionStatus !== 'connecting') {
            sess.isConnected = false;
            sess.status = 'connecting';
            sess.connectionStatus = 'connecting';
            sessionStateChanged = true;
          }
        }
        if (typeof clearSessionBootstrapLabel === 'function') clearSessionBootstrapLabel(data.sessionId);
      } else if (nextStatus === 'disconnected' || nextStatus === 'conflict' || nextStatus === 'logged_out') {
        _connectedSessions.delete(data.sessionId);
        const sess = state.sessions.find(s => s.sessionId === data.sessionId);
        if (sess && (sess.isConnected !== false || sess.status !== nextStatus || sess.connectionStatus !== nextStatus)) {
          sess.isConnected = false;
          sess.status = nextStatus;
          sess.connectionStatus = nextStatus;
          sessionStateChanged = true;
        }
        if (typeof clearSessionBootstrapLabel === 'function') clearSessionBootstrapLabel(data.sessionId);
        if (nextStatus === 'conflict') {
          if (sessionStateChanged && typeof renderSessions === 'function') renderSessions();
          if (sessionStateChanged && typeof updateInputEnabled === 'function') updateInputEnabled();
          return; // Replaced elsewhere; keep retained UI stable and avoid refresh churn.
        }
      }
      if (sessionStateChanged && typeof renderSessions === 'function') renderSessions();
      if (sessionStateChanged && typeof updateInputEnabled === 'function') updateInputEnabled();
    }
    const shouldRefreshSessions = !data?.sessionId
      || nextStatus === 'connected'
      || nextStatus === 'logged_out'
      || nextStatus === 'qr_ready'
      || nextStatus === 'disconnected'
      || (nextStatus === 'connecting' && previousStatus !== 'connecting' && !_connectedSessions.has(data.sessionId));
    if (_isSocketUiStandby()) {
      if (shouldRefreshSessions) _markSocketStandbyDirty(['sessions']);
      return;
    }
    const sessionRefreshDelay = nextStatus === 'connected'
      ? 180
      : nextStatus === 'disconnected'
        ? 1500
        : 0;
    const sessionsRefresh = shouldRefreshSessions
      ? _scheduleSessionsRefreshFromSocket(sessionRefreshDelay)
      : Promise.resolve();
    if (nextStatus === 'logged_out' && state.activeSessionId === data.sessionId
      && !(typeof isDashboardHomeActive === 'function' && isDashboardHomeActive())) {
      showQrScreen(data.sessionId);
    }
    if (isActiveConnectedEvent) {
      if (isOnboardingConnect && typeof window._setAppLoadingVisible === 'function') {
        window._setAppLoadingVisible(true);
      }
      if (isOnboardingConnect && typeof window._setAppLoadingState === 'function') {
        window._setAppLoadingState({
          stage: 'syncing',
          kicker: '',
          title: 'Syncing history',
          detail: '',
          hint: '',
        });
      }
      hideQrScreen();
      if (isOnboardingConnect) {
        showSyncingIndicator('Syncing history');
        showChatSkeleton();
        sessionsRefresh.finally(() => {
          if (typeof window._setAppLoadingVisible === 'function') window._setAppLoadingVisible(false);
        });
      }
    }
  });

  socket.on('number.changed', async (data) => {
    if (!data?.sessionId) return;
    const previousPhone = data.prevPhone || data.previousPhone || '';
    const nextPhone = data.newPhone || data.phoneNumber || '';
    invalidateLiveCache(data.sessionId, ['sessions', 'profile', 'contacts', 'chats', 'messages', 'chat-info']);
    console.warn(`[socket] number.changed for session ${data.sessionId}: ${previousPhone} -> ${nextPhone}`);
    if (typeof clearDashboardCache === 'function') {
      await clearDashboardCache(data.sessionId, { resetActiveView: true });
    } else {
      if (typeof _idbClearSession === 'function') await _idbClearSession(data.sessionId);
      if (typeof _clearSessionMemory === 'function') _clearSessionMemory(data.sessionId);
    }
    const sess = state.sessions.find((session) => session.sessionId === data.sessionId);
    if (sess) {
      if (nextPhone) sess.phoneNumber = nextPhone;
      if (data.name) sess.name = data.name;
      sess.isConnected = true;
      sess.status = 'connected';
      sess.connectionStatus = 'connected';
    }
    if (typeof renderSessions === 'function') renderSessions();
    if (typeof updateInputEnabled === 'function') updateInputEnabled();
    _scheduleSessionsRefreshFromSocket(0).catch(() => {});
    if (typeof showToast === 'function') showToast(`Session re-logged as ${nextPhone || 'new number'}; old chats were cleared`, 'info');
  });

  socket.on('session.duplicate', async (data) => {
    if (!data?.sessionId || data.sessionId !== state.activeSessionId) return;
    if (typeof showToast === 'function') {
      const ownerText = data.ownerName ? ` Ask ${data.ownerName} for access.` : ' Ask the session owner for access.';
      const message = data.message
        ? `${data.message} A new QR is ready for a different number.`
        : `Number already linked to session ${data.existingSessionId}.${ownerText} A new QR is ready for a different number.`;
      showToast(message, 'info');
    }
    if (typeof setActiveChatId === 'function') setActiveChatId(null);
    else state.activeChatId = null;
    saveActiveChatState();
    await loadSessions({ forceBootstrap: true });
    createNewSession();
    renderMessages();
  });

  // The server deleted this session (user action or admin purge). A stale
  // open tab must stop polling it and return to the dashboard — otherwise it
  // would keep calling session endpoints (and could even re-create it).
  socket.on('session.deleted', (data) => {
    const sessionId = data?.sessionId || state.activeSessionId;
    if (!sessionId) return;
    if (typeof window.handleSessionGone === 'function') {
      window.handleSessionGone(sessionId, { viaSocket: true });
    }
  });

  socket.on('qr', (data) => {
    if (!data.sessionId || !data.qrCode) return;
    socket.emit('subscribe', data.sessionId);
    if (data.sessionId !== state.activeSessionId) return;
    // Don't show QR if this session is known to be connected (prevents flicker)
    if (_connectedSessions.has(data.sessionId)) return;
    // Dashboard-first flow: a rotating pairing QR must never hijack the
    // dashboard home. Surface it as a toast instead; pairing opens from the
    // dashboard "Link a phone" / "Start pairing" actions.
    if (typeof isDashboardHomeActive === 'function' && isDashboardHomeActive()) {
      if (!window._qrHijackToastShownAt || Date.now() - window._qrHijackToastShownAt > 60000) {
        window._qrHijackToastShownAt = Date.now();
        if (typeof showToast === 'function') {
          showToast('A pairing QR is ready — use "Link a phone" on the dashboard to scan it', 4000, 'info');
        }
      }
      return;
    }
    // Pairing is a modal the user opens on purpose — a rotating QR never
    // force-opens it. When the dialog is closed, toast instead; the connect
    // trigger (empty state / session manager) re-opens it on demand.
    const screen = document.getElementById('qrScreen');
    const qrVisible = screen && !screen.classList.contains('d-none');
    if (!qrVisible) {
      if (!window._qrHijackToastShownAt || Date.now() - window._qrHijackToastShownAt > 60000) {
        window._qrHijackToastShownAt = Date.now();
        if (typeof showToast === 'function') {
          showToast('A pairing QR is ready — open "Connect instance" to scan it', 4000, 'info');
        }
      }
      return;
    }
    if (_qrScreenSessionId !== data.sessionId) {
      showQrScreen(data.sessionId);
    }
    const nextSequence = Number(data.qrSequence || 0);
    const nextUpdatedAt = Number(data.qrUpdatedAt || 0);
    const isStaleQr =
      _qrRenderMeta.sessionId === data.sessionId &&
      (
        nextSequence < (_qrRenderMeta.sequence || 0) ||
        (nextSequence === (_qrRenderMeta.sequence || 0) && nextUpdatedAt < (_qrRenderMeta.updatedAt || 0))
      );
    if (isStaleQr) return;
    _qrRenderMeta = { sessionId: data.sessionId, sequence: nextSequence, updatedAt: nextUpdatedAt };
    // Update QR image directly from WS event
    const box = document.getElementById('qrCodeBox');
    if (box) {
      box.innerHTML = '';
      const img = document.createElement('img');
      img.src = data.qrCode;
      img.alt = 'WhatsApp QR code';
      box.appendChild(img);
    }
    if (typeof setQrBoxReloadState === 'function') {
      setQrBoxReloadState({ enabled: false, loading: false });
    }
    const caption = document.getElementById('qrScreenCaption');
    if (caption) caption.textContent = nextSequence > 1 ? 'Scan the latest QR code' : 'Scan the QR code';
    if (typeof setQrOnboardingState === 'function') {
      setQrOnboardingState('qr_ready', {
        sessionId: data.sessionId,
        detail: nextSequence > 1 ? 'Scan the latest QR code shown on this screen.' : 'Scan this QR code from Linked Devices in WhatsApp.',
        meta: nextSequence > 1 ? `QR refreshed ${nextSequence} times for this session.` : '',
      });
    }
  });

  const debouncedLoadChatsMsg = debounce(() => {
    if (isActiveSessionConnected()) loadChats();
  }, 300);

  socket.on('message', (data) => {
    if (!data || !data.sessionId) return;
    invalidateLiveCache(data.sessionId, ['messages', 'chats', 'chat-info', 'media-list']);
    const capturedSessionId = state.activeSessionId;
    const capturedChatId = state.activeChatId;
    if (data.sessionId !== capturedSessionId) return;
    const msg = data.message;
    if (msg) {
      if (_isSocketUiStandby()) {
        _markSocketStandbyDirty(['chats', 'messages']);
        if (!msg.fromMe) {
          const chat = state.chats.find((c) => c.id === msg.chatId);
          const name = chat?.name || msg.chatId || 'New message';
          const text = msg.text || (typeof msg.content === 'string' ? msg.content : '') || msg.caption || 'Media';
          showDesktopNotification(name, text, msg.chatId);
          if (navigator.setAppBadge) {
            state._badgeCount = (state._badgeCount || 0) + 1;
            navigator.setAppBadge(state._badgeCount).catch(() => {});
          }
        }
        return;
      }
      const directTarget = String(msg.chatId || '').trim();
      if (
        directTarget
        && !directTarget.endsWith('@g.us')
        && !directTarget.endsWith('@newsletter')
        && directTarget !== 'status@broadcast'
        && typeof queueDirectIdentityHydration === 'function'
      ) {
        queueDirectIdentityHydration(directTarget, { sessionId: data.sessionId, force: true });
      }
      // Remove optimistic twin of this real message (sent from this tab) to avoid duplicates
      if (typeof _removeOptimisticTwins === 'function' && msg.fromMe) _removeOptimisticTwins(msg);
      // Incremental update — no server fetch if chat already in list
      if (!patchChatFromMessage(msg)) debouncedLoadChatsMsg();
      if (capturedChatId === msg.chatId && state.activeSessionId === capturedSessionId) {
        // Incremental patch: avoid full re-fetch + scroll reset when a new message arrives
        const existing = state.messages.find(m => m.id === msg.id);
        if (!existing) {
          const ml = document.getElementById('messageList');
          const atBottom = !ml || (typeof _isMessageListNearBottom === 'function' ? _isMessageListNearBottom(ml.scrollTop) : Math.abs(Number(ml.scrollTop || 0)) < 80); // column-reverse: scrollTop≈0 = at bottom
          state.messages = [msg, ...state.messages];
          if (!atBottom) _preserveMsgScroll = true;
          if (typeof scheduleRenderMessages === 'function') scheduleRenderMessages();
          else renderMessages();
          if (atBottom && ml) ml.scrollTop = 0;
        }
      } else if (!msg.fromMe) {
        const chat = state.chats.find((c) => c.id === msg.chatId);
        const name = chat?.name || msg.chatId || 'New message';
        const text = msg.text || (typeof msg.content === 'string' ? msg.content : '') || msg.caption || '📷 Media';
        showDesktopNotification(name, text, msg.chatId);
        // Increment PWA app badge
        if (navigator.setAppBadge) {
          state._badgeCount = (state._badgeCount || 0) + 1;
          navigator.setAppBadge(state._badgeCount).catch(() => {});
        }
      }
    }
  });

  socket.on('message.sent', (data) => {
    if (!data || !data.sessionId) return;
    invalidateLiveCache(data.sessionId, ['messages', 'chats', 'chat-info', 'media-list']);
    if (data.sessionId !== state.activeSessionId) return;
    if (_isSocketUiStandby()) {
      _markSocketStandbyDirty(['chats', 'messages']);
      return;
    }
    const msg = data.message;
    if (msg) {
      const directTarget = String(msg.chatId || '').trim();
      if (
        directTarget
        && !directTarget.endsWith('@g.us')
        && !directTarget.endsWith('@newsletter')
        && directTarget !== 'status@broadcast'
        && typeof queueDirectIdentityHydration === 'function'
      ) {
        queueDirectIdentityHydration(directTarget, { sessionId: data.sessionId, force: true });
      }
      if (typeof _removeOptimisticTwins === 'function' && msg.fromMe) _removeOptimisticTwins(msg);
      if (!patchChatFromMessage(msg)) debouncedLoadChatsMsg();
      if (state.activeChatId === msg.chatId) {
        const existing = state.messages.find(m => m.id === msg.id);
        if (!existing) {
          state.messages = [msg, ...state.messages];
          if (typeof scheduleRenderMessages === 'function') scheduleRenderMessages();
          else renderMessages();
        }
      }
    }
  });

  socket.on('presence.update', (data) => {
    if (!data || !data.sessionId || data.sessionId !== state.activeSessionId) return;
    invalidateLiveCache(data.sessionId, ['chat-info', 'contacts-profile']);
    if (_isSocketUiStandby()) {
      _markSocketStandbyDirty(['chatInfo']);
      return;
    }
    const rawPresences = data.presences || {};
    const chatId = data.chatId || data.id || '';
    if (!chatId) return;

    // Filter out own JID so self-typing never triggers the indicator
    const activeSess = state.sessions?.find(s => s.sessionId === state.activeSessionId);
    const ownPhone = (activeSess?.phoneNumber || '').replace(/\D/g, '');
    const ownJid = ownPhone ? `${ownPhone}@s.whatsapp.net` : null;
    const presences = ownJid
      ? Object.fromEntries(Object.entries(rawPresences).filter(([jid]) => jid !== ownJid))
      : rawPresences;
    const chatPresence = _presenceByChat[chatId] || {};
    _presenceByChat[chatId] = chatPresence;
    Object.entries(presences).forEach(([participant, update]) => {
      if (!participant || !update) return;
      const previous = chatPresence[participant] || {};
      const lastKnownPresence = update.lastKnownPresence || update.presence || previous.lastKnownPresence || previous.presence || '';
      chatPresence[participant] = { ...previous, ...update, lastKnownPresence };
      const timerKey = `${chatId}|${participant}`;
      if (_presenceTypingTimers[timerKey]) {
        clearTimeout(_presenceTypingTimers[timerKey]);
        delete _presenceTypingTimers[timerKey];
      }
      if (lastKnownPresence === 'composing' || lastKnownPresence === 'recording') {
        _presenceTypingTimers[timerKey] = setTimeout(() => {
          const latest = _presenceByChat[chatId]?.[participant];
          const latestState = latest?.lastKnownPresence || latest?.presence;
          if (latestState !== 'composing' && latestState !== 'recording') return;
          _presenceByChat[chatId][participant] = { ...latest, lastKnownPresence: 'available' };
          if (state.activeChatId === chatId && typeof updateChatHeader === 'function') {
            delete window._typingPresenceCache[chatId];
            updateChatHeader(state.chats.find(c => c.id === chatId) || state.activeChatInfo || chatId);
            const typingBubbleWrap = document.getElementById('typingBubbleWrap');
            if (typingBubbleWrap) {
              typingBubbleWrap.classList.add('d-none');
              typingBubbleWrap.style.display = 'none';
            }
          }
        }, 12000);
      }
    });
    const values = Object.values(chatPresence);
    const isGroup = String(chatId).endsWith('@g.us') || !!state.chats.find(c => c.id === chatId)?.isGroup;

    // Track group online counts globally — update on each presence.update event
    if (isGroup) {
      const onlineCount = values.filter(p => {
        const pr = p.lastKnownPresence || p.presence;
        return pr === 'available' || pr === 'composing' || pr === 'recording';
      }).length;
      const previousOnlineCount = Number(_groupOnlineCount[chatId] || 0);
      if (previousOnlineCount !== onlineCount) {
        _groupOnlineCount[chatId] = onlineCount;
        if (typeof updateGroupOnlineCountBadge === 'function') {
          updateGroupOnlineCountBadge(chatId, onlineCount);
        }
      }
    }

    if (!state.activeChatId || chatId !== state.activeChatId) return;

    const presence = values[0]?.lastKnownPresence || values[0]?.presence || null;
    const isTyping = values.some(p => {
      const p2 = p.lastKnownPresence || p.presence;
      return p2 === 'composing' || p2 === 'recording';
    });
    const isRecording1v1 = !isGroup && values.some(p => (p.lastKnownPresence || p.presence) === 'recording');
    const typingEl = document.getElementById('typingIndicator');
    const typingBubbleWrap = document.getElementById('typingBubbleWrap');
    const typingBubbleLabel = document.getElementById('typingBubbleLabel');
    const typingBubbleInner = typingBubbleWrap?.querySelector('.typing-bubble');
    if (typingEl) typingEl.classList.add('d-none');
    const hideTypingBubble = () => {
      if (!typingBubbleWrap) return;
      typingBubbleWrap.classList.add('d-none');
      typingBubbleWrap.style.display = 'none';
      if (typingBubbleLabel) typingBubbleLabel.textContent = '';
      if (typingBubbleInner) {
        typingBubbleInner.innerHTML = '<span class="typing-dot"></span><span class="typing-dot"></span><span class="typing-dot"></span>';
      }
    };
    const showTypingBubble = (label = '') => {
      if (!typingBubbleWrap) return;
      typingBubbleWrap.classList.remove('d-none');
      typingBubbleWrap.style.display = 'flex';
      if (typingBubbleLabel) typingBubbleLabel.textContent = label || '';
      if (typingBubbleInner) {
        typingBubbleInner.innerHTML = '<span class="typing-dot"></span><span class="typing-dot"></span><span class="typing-dot"></span>';
      }
    };
    hideTypingBubble();

    const subtitleEl = document.getElementById('chatSubtitle');
    const infoPresenceEl = document.getElementById('infoPresence');

    if (!isGroup) {
      // 1:1 chat — show presence in subtitle + typing bubble animation
      let presenceText = '';
      let presenceColor = '#8696a0';
      if (isTyping) {
        presenceText = 'online'; presenceColor = '#00a884';
        showTypingBubble(isRecording1v1 ? 'recording audio...' : '');
      } else if (presence === 'available') {
        presenceText = 'online'; presenceColor = '#00a884';
      } else if (presence === 'unavailable' || presence === 'away') {
        delete _presenceCache[chatId];
        if (infoPresenceEl) infoPresenceEl.style.display = 'none';
      }
      if (presenceText) {
        // Persist non-typing states so subtitle survives chat switches
        _presenceCache[chatId] = { text: presenceText, color: presenceColor };
      }
      delete window._typingPresenceCache[chatId];
      if (subtitleEl && presenceText) {
        subtitleEl.textContent = presenceText;
        subtitleEl.style.color = presenceColor;
      } else if (subtitleEl && !presenceText && (presence === 'unavailable' || presence === 'away')) {
        const identity = typeof getChatIdentity === 'function' ? getChatIdentity(chatId) : { phone: '' };
        subtitleEl.textContent = identity.phone || '';
        subtitleEl.style.color = '';
      }
      // Online dot on header avatar — show green dot when contact is online/typing
      const onlineDot = document.getElementById('chatHeaderOnlineDot');
      if (onlineDot) {
        const isOnline = presence === 'available' || isTyping;
        onlineDot.style.display = isOnline ? 'block' : 'none';
      }
      if (infoPresenceEl && presenceText) {
        infoPresenceEl.textContent = presenceText;
        infoPresenceEl.style.color = presenceColor;
        infoPresenceEl.style.display = '';
      }
      if (!isTyping) hideTypingBubble();
    } else {
      // Group chat — show online count in subtitle + typing bubble with name label
      const chat = state.chats.find(c => c.id === chatId) || (state.activeChatInfo?.id === chatId ? state.activeChatInfo : null);
      const total = chat?.participantCount || chat?.participants?.length || 0;
      const online = _groupOnlineCount[chatId] || 0;
      let typingText = '';
      if (isTyping) {
        // Distinguish composing vs recording per participant
        const activeEntries = Object.entries(chatPresence)
          .filter(([, p]) => { const v = p.lastKnownPresence || p.presence; return v === 'composing' || v === 'recording'; });
        const resolvedEntries = activeEntries.map(([jid, p]) => {
          const v = p.lastKnownPresence || p.presence;
          const identity = typeof getParticipantDisplayIdentity === 'function'
            ? getParticipantDisplayIdentity({ jid })
            : null;
          const resolved = identity?.name || (typeof resolveContactDisplayName === 'function' ? resolveContactDisplayName(jid) : '');
          const fallbackName = identity?.phone ? `+${identity.phone}` : (String(jid || '').replace(/@.*/, '') || 'Unknown');
          const name = resolved && resolved !== 'Unknown' && !String(resolved).includes('@')
            ? String(resolved).split(' ')[0]
            : fallbackName;
          const displayName = (typeof isPublicMagicLink === 'function' && isPublicMagicLink() && typeof obfuscatePublicIdentityText === 'function')
            ? obfuscatePublicIdentityText(name, { visibleChars: 3 })
            : name;
          return { name: displayName, isRecording: v === 'recording' };
        });
        if (resolvedEntries.length === 1) {
          typingText = resolvedEntries[0].isRecording
            ? `${resolvedEntries[0].name} is recording audio…`
            : `${resolvedEntries[0].name} is typing…`;
        } else if (resolvedEntries.length === 2) {
          const allRecording = resolvedEntries.every(e => e.isRecording);
          const allTyping = resolvedEntries.every(e => !e.isRecording);
          const names = resolvedEntries.map(e => e.name).join(', ');
          typingText = allRecording ? `${names} are recording audio…` : allTyping ? `${names} are typing…` : `${names} are active…`;
        } else if (resolvedEntries.length > 2) {
          typingText = `${resolvedEntries.length} people are typing…`;
        } else {
          typingText = 'typing…';
        }
      }
      if (typingText) {
        showTypingBubble('');
      } else {
        hideTypingBubble();
      }
      delete window._typingPresenceCache[chatId];
      if (subtitleEl) {
        subtitleEl.textContent = online > 0
          ? `${total} participants, ${online} online`
          : (total ? `${total} participants` : 'Group');
        subtitleEl.style.color = '';
      }
    }
  });

  const debouncedLoadChats = debounce(() => {
    if (isActiveSessionConnected()) loadChats();
  }, 400);

  const refreshChats = () => { debouncedLoadChats(); };
  let historySyncReloadTimer = null;
  let historySyncReloadSessionId = null;
  const scheduleHistorySyncReload = (sessionId) => {
    historySyncReloadSessionId = sessionId;
    clearTimeout(historySyncReloadTimer);
    historySyncReloadTimer = setTimeout(async () => {
      const targetSessionId = historySyncReloadSessionId;
      historySyncReloadTimer = null;
      if (!targetSessionId || targetSessionId !== state.activeSessionId || !isActiveSessionConnected()) return;
      if (state.activeChatId && typeof appendSyncedOlderMessages === 'function') {
        const appended = await appendSyncedOlderMessages({ limit: 500 });
        if (appended > 0 && typeof showSyncingIndicator === 'function') {
          showSyncingIndicator(`Added ${appended} older message${appended === 1 ? '' : 's'}`, 5000);
        }
      }
    }, 1000);
  };
  const handleChatListRefreshEvent = (data) => {
    invalidateLiveCache(data?.sessionId, ['chats', 'chat-info', 'messages']);
    if (_isSocketUiStandby()) {
      _markSocketStandbyDirty(['chats']);
      return;
    }
    refreshChats();
  };
  socket.on('chat.upsert', handleChatListRefreshEvent);
  socket.on('chats.upsert', handleChatListRefreshEvent);
  socket.on('chat.update', handleChatListRefreshEvent);
  socket.on('chats.update', handleChatListRefreshEvent);
  // history.sync fires after Baileys messaging-history.set; append only fresh rows for the active chat.
  socket.on('history.sync', (data) => {
    const eventSessionId = data?.sessionId || state.activeSessionId;
    invalidateLiveCache(eventSessionId, ['chats', 'messages', 'chat-info', 'contacts', 'contacts-profile', 'groups', 'communities', 'newsletters', 'calls', 'media-list']);
    if (!eventSessionId || eventSessionId !== state.activeSessionId || !isActiveSessionConnected()) return;
    if (_isSocketUiStandby()) {
      _markSocketStandbyDirty(['chats', 'messages', 'chatInfo', 'communities', 'calls']);
      return;
    }
    scheduleHistorySyncReload(eventSessionId);
  });

  socket.on('participating.sync', (data) => {
    const eventSessionId = data?.sessionId || state.activeSessionId;
    invalidateLiveCache(eventSessionId, ['chats', 'groups', 'communities', 'chat-info', 'messages']);
    if (!eventSessionId || eventSessionId !== state.activeSessionId || !isActiveSessionConnected()) return;
    if (_isSocketUiStandby()) {
      _markSocketStandbyDirty(['chats', 'chatInfo', 'communities']);
      return;
    }
    debouncedLoadChats();
    if (state.activeScreen === 'communities' && typeof loadCommunitiesPanel === 'function') {
      loadCommunitiesPanel();
    }
  });

  const handleChatDelete = (data) => {
    invalidateLiveCache(data?.sessionId || state.activeSessionId, ['chats', 'messages', 'chat-info', 'media-list']);
    if (_isSocketUiStandby()) {
      _markSocketStandbyDirty(['chats', 'messages']);
      return;
    }
    debouncedLoadChats();
    const deletedIds = (Array.isArray(data?.chats) ? data.chats : (data?.chatId ? [data.chatId] : []))
      .map((id) => String(id || '').trim())
      .filter(Boolean);
    if (state.activeChatId && deletedIds.includes(state.activeChatId)) loadMessages();
  };
  socket.on('chat.delete', handleChatDelete);
  socket.on('chats.delete', handleChatDelete);

  const handleGroupUpdate = (data) => {
    invalidateLiveCache(data?.sessionId || state.activeSessionId, ['groups', 'communities', 'chats', 'chat-info', 'messages']);
    if (_isSocketUiStandby()) {
      _markSocketStandbyDirty(['chats', 'chatInfo', 'communities']);
      return;
    }
    debouncedLoadChats();
    if (isActiveSessionConnected()) {
      // Invalidate client cache for active chat so next load gets fresh data
      if (state.activeSessionId && state.activeChatId)
        delete _chatInfoCache[`${state.activeSessionId}:${state.activeChatId}`];
      loadChatInfo();
    }
  };
  socket.on('group.update', handleGroupUpdate);
  socket.on('groups.update', handleGroupUpdate);

  const handleGroupParticipantsUpdate = (data) => {
    invalidateLiveCache(data?.sessionId || state.activeSessionId, ['groups', 'chat-info', 'messages']);
    if (!isActiveSessionConnected()) return;
    if (_isSocketUiStandby()) {
      _markSocketStandbyDirty(['chatInfo', 'communities']);
      return;
    }
    if (state.activeSessionId && state.activeChatId)
      delete _chatInfoCache[`${state.activeSessionId}:${state.activeChatId}`];
    loadChatInfo();
  };
  socket.on('group.participants', handleGroupParticipantsUpdate);
  socket.on('group-participants.update', handleGroupParticipantsUpdate);

  const handleContactRefresh = (data) => {
    invalidateLiveCache(data?.sessionId || state.activeSessionId, ['contacts', 'contacts-profile', 'chat-info', 'chats']);
    if (_isSocketUiStandby()) {
      _markSocketStandbyDirty(['chats', 'chatInfo']);
      return;
    }
    debouncedLoadChats();
  };
  socket.on('contacts.upsert', handleContactRefresh);

  const handleContactUpdate = (data) => {
    invalidateLiveCache(data?.sessionId || state.activeSessionId, ['contacts', 'contacts-profile', 'chat-info', 'chats']);
    if (_isSocketUiStandby()) {
      _markSocketStandbyDirty(['chats', 'chatInfo']);
      return;
    }
    debouncedLoadChats();
    if (isActiveSessionConnected()) {
      if (state.activeSessionId && state.activeChatId)
        delete _chatInfoCache[`${state.activeSessionId}:${state.activeChatId}`];
      loadChatInfo();
    }
  };
  socket.on('contacts.update', handleContactUpdate);
  socket.on('contact.update', handleContactUpdate);

  socket.on('call', (data) => {
    invalidateLiveCache(data?.sessionId || state.activeSessionId, ['calls', 'messages', 'chats']);
    if (_isSocketUiStandby()) {
      _markSocketStandbyDirty(['calls', 'messages', 'chats']);
      return;
    }
    // Call events now appear inline in the chat view when the chat is open
    const callChatId = String(data?.call?.chatId || data?.call?.from || data?.call?.peerJid || '').trim();
    if (state.activeChatId && (!callChatId || callChatId === state.activeChatId)) loadMessages();
  });

  // Real-time ack update — update tick icons without reloading all messages
  socket.on('message.update', (data) => {
    invalidateLiveCache(data?.sessionId, ['messages', 'chats', 'chat-info', 'media-list']);
    if (!data || !data.update || data.sessionId !== state.activeSessionId) return;
    if (_isSocketUiStandby()) {
      _markSocketStandbyDirty(['chats', 'messages']);
      return;
    }
    const updates = Array.isArray(data.update) ? data.update : [data.update];
    const hasPollUpdates = updates.some((u) => Array.isArray(u?.update?.pollUpdates) && u.update.pollUpdates.length);
    const hasEventResponses = updates.some((u) => Array.isArray(u?.update?.eventResponses) && u.update.eventResponses.length);
    if (hasPollUpdates) {
      if (typeof _pollResultsCache !== 'undefined' && _pollResultsCache?.clear) _pollResultsCache.clear();
      clearTimeout(socket._pollUpdateReloadTimer);
      socket._pollUpdateReloadTimer = setTimeout(() => {
        if (state.activeChatId && typeof loadMessages === 'function') loadMessages();
      }, 250);
    }
    if (hasEventResponses) {
      if (typeof _eventResponsesCache !== 'undefined' && _eventResponsesCache?.clear) _eventResponsesCache.clear();
      clearTimeout(socket._eventResponseReloadTimer);
      socket._eventResponseReloadTimer = setTimeout(() => {
        if (state.activeChatId && typeof loadMessages === 'function') loadMessages();
      }, 250);
    }
    let changed = false;
    let timelineChanged = false;
    const updatedMessages = Array.isArray(data.messages) ? data.messages.filter(Boolean) : [];
    for (const msg of updatedMessages) {
      const msgId = String(msg.id || msg.messageId || msg.message_id || '').trim();
      if (!msgId) continue;
      const idx = state.messages.findIndex(m => String(m.id || m.messageId || m.message_id || '') === msgId);
      if (idx !== -1) {
        state.messages[idx] = {
          ...state.messages[idx],
          ...msg,
          isEdited: !!(msg.isEdited || msg.is_edited || state.messages[idx].isEdited),
        };
        changed = true;
        timelineChanged = true;
      } else if (msg.chatId && msg.chatId === state.activeChatId && typeof loadMessages === 'function') {
        clearTimeout(socket._messageEditReloadTimer);
        socket._messageEditReloadTimer = setTimeout(loadMessages, 250);
      }
      const chatIdx = state.chats.findIndex(c => c.id === msg.chatId);
      if (chatIdx !== -1) {
        const chat = { ...state.chats[chatIdx] };
        const lastId = String(chat.lastMessage?.id || chat.lastMessage?.messageId || chat.lastMessageId || chat.last_message_id || '').trim();
        if (lastId === msgId) {
          chat.lastMessage = { ...(chat.lastMessage || {}), ...msg, isEdited: !!(msg.isEdited || msg.is_edited) };
          state.chats[chatIdx] = chat;
          changed = true;
        }
      }
    }
    for (const u of updates) {
      const key = u.key || u;
      const status = u.update?.status ?? u.status;
      if (!key?.id || status == null) continue;
      const idx = state.messages.findIndex(m => m.id === key.id || m.message_id === key.id);
      if (idx !== -1) {
        state.messages[idx] = { ...state.messages[idx], ack: status, status };
        changed = true;
        // Patch DOM directly — avoid full re-render
        const ackEls = document.querySelectorAll(`[data-ack-id="${key.id}"]`);
        ackEls.forEach(el => { el.innerHTML = getAckIcon(status); });
      }
    }
    if (changed) {
      renderChats();
      if (timelineChanged || !document.querySelector('[data-ack-id]')) {
        if (typeof scheduleRenderMessages === 'function') scheduleRenderMessages();
        else renderMessages();
      }
    }
  });

  // Message reactions — track per-sender for details popup
  // state.reactions[msgId][emoji] = [{sender, name, ts}]
  socket.on('message.reaction', (data) => {
    invalidateLiveCache(data?.sessionId, ['messages', 'chats']);
    if (!data || data.sessionId !== state.activeSessionId) return;
    if (_isSocketUiStandby()) {
      _markSocketStandbyDirty(['messages']);
      return;
    }
    const reactionList = data.reactions || data.reaction || [];
    const reactions = Array.isArray(reactionList) ? reactionList : [reactionList];
    reactions.forEach((r) => {
      const msgId = r.key?.id || r.id || r.messageId;
      const emoji = r.text || r.emoji || r.reaction?.text || (typeof r.reaction === 'string' ? r.reaction : '') || '';
      const senderJid = r.key?.participant || r.key?.remoteJid || r.sender || r.from || '';
      if (!msgId) return;
      if (typeof applyReactionToState === 'function') {
        applyReactionToState(msgId, emoji, senderJid, {
          name: r.senderName || r.name || '',
          ts: r.ts || r.timestamp || Math.floor(Date.now() / 1000),
          fromMe: !!r.fromMe,
        });
      }
      // Update DOM in-place if bubble exists
      const rowEl = document.querySelector(`[data-msg-id="${msgId}"]`);
      if (rowEl) updateReactionDisplay(rowEl, msgId);
    });
    if (!reactions.length && state.activeChatId) loadMessages();
  });

  const handleMessageRevocation = (data) => {
    invalidateLiveCache(data?.sessionId, ['messages', 'chats', 'media-list']);
    if (!data || data.sessionId !== state.activeSessionId) return;
    if (_isSocketUiStandby()) {
      _markSocketStandbyDirty(['chats', 'messages']);
      return;
    }
    const ids = Array.isArray(data.ids)
      ? data.ids
      : [data.id, data.key?.id].filter(Boolean);
    let changed = false;
    for (const id of ids) {
      const idx = state.messages.findIndex(m => m.id === id);
      if (idx !== -1) {
        state.messages[idx] = { ...state.messages[idx], type: 'revoked', text: null, content: null };
        changed = true;
      }
    }
    if (changed) {
      if (typeof scheduleRenderMessages === 'function') scheduleRenderMessages();
      else renderMessages();
    }
  };
  // Message deletion/revoke from another device
  socket.on('message.delete', handleMessageRevocation);
  socket.on('message.revoke', handleMessageRevocation);

  socket.on('profile_picture.update', (data) => {
    invalidateLiveCache(data?.sessionId || state.activeSessionId, ['contacts', 'contacts-profile', 'chat-info', 'chats']);
    const pictureUrl = typeof sanitizeAvatarUrl === 'function' ? sanitizeAvatarUrl(data?.profilePicture) : String(data?.profilePicture || '').trim();
    if (!data || !data.chatId || !pictureUrl) return;
    if (_isSocketUiStandby()) {
      _markSocketStandbyDirty(['chats', 'chatInfo']);
      return;
    }
    // Update in state
    const chat = state.chats.find((c) => c.id === data.chatId);
    if (chat) {
      chat.profilePicture = pictureUrl;
      // Update avatar in DOM without full re-render (select by data attr — DOM order differs from state order)
      const chatItem = document.querySelector('#chatList .chat-item[data-chat-id="' + String(data.chatId).replace(/"/g, '\\"') + '"]');
      if (chatItem) {
        const avatar = chatItem.querySelector('.chat-avatar-lg');
        if (avatar) {
          const displayName = (typeof resolveChatDisplayName === 'function' ? resolveChatDisplayName(chat) : '') || (chat.phone ? ('+' + chat.phone) : 'Unknown');
          let img = avatar.querySelector('img');
          if (!img) {
            img = document.createElement('img');
            img.style.cssText = 'width:100%;height:100%;object-fit:cover;border-radius:50%';
            img.onerror = () => { avatar.removeChild(img); avatar.textContent = getInitial(displayName); };
            avatar.textContent = '';
            avatar.appendChild(img);
          }
          img.src = pictureUrl;
        }
      }
    }
  });
}
