(async function bootstrapAutomationPage() {
  const root = document.getElementById('automationRoot');
  const sessionLabel = document.getElementById('automationSessionLabel');
  const backLink = document.getElementById('automationBackLink');
  const params = new URLSearchParams(window.location.search);
  const requestedSessionId = String(params.get('session') || '').trim();
  let availableSessions = [];

  function sessionDisplayLabel(sessionOrId) {
    if (typeof getSessionPhoneFirstLabel === 'function') {
      const label = getSessionPhoneFirstLabel(sessionOrId);
      if (label) return label;
    }
    if (typeof sessionOrId === 'string') return sessionOrId;
    return String(sessionOrId?.phoneNumber || sessionOrId?.phone || sessionOrId?.sessionId || '').trim();
  }

  function updateAutomationSessionLabel(sessionId) {
    if (!sessionLabel) return;
    const activeSession = availableSessions.find((session) => session?.sessionId === sessionId) || { sessionId };
    const label = sessionDisplayLabel(activeSession);
    sessionLabel.innerHTML = sessionId
      ? `<i class="bi bi-phone"></i><span>${escapeHtml(label || sessionId)}</span><i class="bi bi-chevron-down automation-session-chevron"></i>`
      : '<i class="bi bi-phone"></i><span>No session selected</span>';
    sessionLabel.disabled = !availableSessions.length;
  }

  function closeAutomationSessionSwitcher() {
    const existing = document.getElementById('automationSessionSwitcher');
    if (existing) existing.remove();
  }

  function openAutomationSessionSwitcher() {
    if (!sessionLabel || !availableSessions.length) return;
    const existing = document.getElementById('automationSessionSwitcher');
    if (existing) { existing.remove(); return; }

    const popup = document.createElement('div');
    popup.id = 'automationSessionSwitcher';
    popup.className = 'session-picker-popup automation-session-switcher';

    const header = document.createElement('div');
    header.className = 'session-picker-header';
    header.textContent = 'Switch automation session';
    popup.appendChild(header);

    const list = document.createElement('div');
    list.className = 'session-picker-list';
    availableSessions.forEach((session) => {
      const connected = typeof isSessionConnectedState === 'function' ? isSessionConnectedState(session) : session.isConnected;
      const isActive = session.sessionId === state.activeSessionId;
      const item = document.createElement('button');
      item.type = 'button';
      item.className = 'session-picker-item automation-session-switch-item' + (isActive ? ' active' : '');

      const dot = document.createElement('span');
      dot.className = 'session-status-dot ' + (connected ? 'connected' : 'disconnected');

      const info = document.createElement('span');
      info.className = 'session-picker-info';
      const name = document.createElement('span');
      name.className = 'session-picker-name';
      name.textContent = sessionDisplayLabel(session) || session.sessionId;
      info.appendChild(name);
      const secondary = typeof getSessionSecondaryDisplay === 'function' ? getSessionSecondaryDisplay(session) : '';
      if (secondary && secondary !== name.textContent) {
        const sub = document.createElement('span');
        sub.className = 'session-picker-phone';
        sub.textContent = secondary;
        info.appendChild(sub);
      }

      const status = document.createElement('span');
      status.className = 'session-picker-status-text';
      status.textContent = typeof getSessionConnectionLabel === 'function'
        ? getSessionConnectionLabel(session)
        : (connected ? 'Connected' : (session.status || 'Disconnected'));

      item.appendChild(dot);
      item.appendChild(info);
      item.appendChild(status);
      item.onclick = () => {
        closeAutomationSessionSwitcher();
        if (session.sessionId === state.activeSessionId) return;
        const next = new URL('/automation', window.location.origin);
        next.searchParams.set('session', session.sessionId);
        window.location.href = next.toString();
      };
      list.appendChild(item);
    });
    popup.appendChild(list);
    document.body.appendChild(popup);

    const rect = sessionLabel.getBoundingClientRect();
    const popupWidth = Math.min(360, Math.max(280, window.innerWidth - 16));
    let left = rect.right - popupWidth;
    left = Math.max(8, Math.min(left, window.innerWidth - popupWidth - 8));
    let top = rect.bottom + 6;
    const popupHeight = Math.min(520, popup.scrollHeight || 360);
    if (top + popupHeight > window.innerHeight) top = Math.max(8, rect.top - popupHeight - 6);
    popup.style.width = popupWidth + 'px';
    popup.style.left = left + 'px';
    popup.style.top = top + 'px';

    const close = (event) => {
      const current = document.getElementById('automationSessionSwitcher');
      if (!current) { document.removeEventListener('click', close); return; }
      if (!current.contains(event.target) && !sessionLabel.contains(event.target)) {
        current.remove();
        document.removeEventListener('click', close);
      }
    };
    setTimeout(() => document.addEventListener('click', close), 10);
  }

  function fail(message) {
    if (root) {
      root.innerHTML = `<div class="automation-loading" style="color:#ef4444;">${escapeHtml(message)}</div>`;
    }
  }

  try {
    const persistedUser = typeof _readPersistedAuthUser === 'function' ? _readPersistedAuthUser() : null;
    if (!persistedUser?.loginToken) {
      fail('Sign in on the dashboard before opening automation.');
      return;
    }

    state.user = persistedUser;
    const meResponse = await apiFetch('/api/me');
    if (!meResponse.ok) {
      fail('Your sign-in expired. Open the dashboard and sign in again.');
      return;
    }
    const me = await meResponse.json();
    if (!me.success) {
      fail(me.message || 'Your sign-in expired. Open the dashboard and sign in again.');
      return;
    }
    state.user = {
      id: me.data.id || null,
      username: me.data.username,
      name: me.data.name || null,
      email: me.data.email || null,
      phone: me.data.phone || null,
      avatar: me.data.avatar || null,
      role: me.data.role,
      loginToken: me.data.loginToken || persistedUser.loginToken,
      source: me.data.source || persistedUser.source || 'password',
    };
    if (typeof _persistAuthUser === 'function') _persistAuthUser(state.user, { persistent: !state.user?._magicLink });

    const sessionsResponse = await apiFetch('/api/sessions');
    const sessionsData = await sessionsResponse.json();
    const sessions = sessionsData.success && Array.isArray(sessionsData.data) ? sessionsData.data : [];
    availableSessions = sessions;
    state.sessions = sessions;
    let sessionId = requestedSessionId || state.user?.scopedSessionId || '';
    if (!sessionId) sessionId = String(sessions[0]?.sessionId || '').trim();
    state.activeSessionId = sessionId;
    updateAutomationSessionLabel(sessionId);
    if (sessionLabel) sessionLabel.onclick = openAutomationSessionSwitcher;
    if (backLink) {
      const dashboardParams = new URLSearchParams();
      if (sessionId) dashboardParams.set('session', sessionId);
      backLink.href = `/${dashboardParams.toString() ? `?${dashboardParams.toString()}` : ''}`;
    }
    if (!sessionId) {
      fail('Create or connect a WhatsApp session before building automation.');
      return;
    }
    if (typeof mountAutomationFlowBuilder !== 'function') {
      fail('Automation builder failed to load.');
      return;
    }
    mountAutomationFlowBuilder(root);
  } catch (error) {
    fail(error?.message || 'Automation failed to load.');
  }
})();
