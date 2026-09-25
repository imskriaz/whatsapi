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

  function isWorkspaceScope() {
    return !String(state.activeSessionId || '').trim();
  }

  function updateAutomationSessionLabel(sessionId) {
    if (!sessionLabel) return;
    // Workspace scope: automations that run on every connected device —
    // WhatsApp is one part, not a precondition.
    if (!String(sessionId || '').trim()) {
      sessionLabel.innerHTML = '<i class="bi bi-grid-1x2"></i><span>Workspace · all devices</span><i class="bi bi-chevron-down automation-session-chevron"></i>';
      sessionLabel.disabled = false;
      return;
    }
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
    if (!sessionLabel) return;
    const existing = document.getElementById('automationSessionSwitcher');
    if (existing) { existing.remove(); return; }

    const popup = document.createElement('div');
    popup.id = 'automationSessionSwitcher';
    popup.className = 'session-picker-popup automation-session-switcher';

    const header = document.createElement('div');
    header.className = 'session-picker-header';
    header.textContent = 'Flow scope';
    popup.appendChild(header);

    const list = document.createElement('div');
    list.className = 'session-picker-list';

    // Workspace option first — the session-irrespective default.
    const workspaceItem = document.createElement('button');
    workspaceItem.type = 'button';
    workspaceItem.className = 'session-picker-item automation-session-switch-item' + (isWorkspaceScope() ? ' active' : '');
    const wDot = document.createElement('span');
    wDot.className = 'session-status-dot connected';
    const wInfo = document.createElement('span');
    wInfo.className = 'session-picker-info';
    const wName = document.createElement('span');
    wName.className = 'session-picker-name';
    wName.textContent = 'Workspace · all devices';
    wInfo.appendChild(wName);
    const wSub = document.createElement('span');
    wSub.className = 'session-picker-phone';
    wSub.textContent = 'Runs on every connected device';
    wInfo.appendChild(wSub);
    const wStatus = document.createElement('span');
    wStatus.className = 'session-picker-status-text';
    wStatus.textContent = availableSessions.length ? `${availableSessions.length} device${availableSessions.length === 1 ? '' : 's'}` : 'No devices yet';
    workspaceItem.append(wDot, wInfo, wStatus);
    workspaceItem.onclick = () => {
      closeAutomationSessionSwitcher();
      if (isWorkspaceScope()) return;
      window.location.href = new URL('/automation', window.location.origin).toString();
    };
    list.appendChild(workspaceItem);

    if (availableSessions.length) {
      const divider = document.createElement('div');
      divider.className = 'session-picker-header';
      divider.style.cssText = 'border-top:1px solid var(--bg-3);margin-top:2px;padding-top:8px;font-size:11px;';
      divider.textContent = 'Single device';
      list.appendChild(divider);
    }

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

  async function bootstrap() {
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

      // Scope resolution: explicit ?session= > user's pinned session > workspace.
      // Workspace scope (no device) always works — flows are session-irrespective
      // and WhatsApp is one part of the flow, not a precondition.
      let sessionId = requestedSessionId || '';
      if (sessionId && !sessions.some((session) => session.sessionId === sessionId)) sessionId = '';
      if (!sessionId) sessionId = String(state.user?.scopedSessionId || '').trim();
      if (sessionId && !sessions.some((session) => session.sessionId === sessionId)) sessionId = '';
      state.activeSessionId = sessionId;
      updateAutomationSessionLabel(sessionId);
      if (sessionLabel) sessionLabel.onclick = openAutomationSessionSwitcher;
      if (backLink) {
        /* Embedded (iframe in the console) or standalone — either way the
         * back link leaves to the console's Automations view at top level. */
        backLink.href = '/app#/automations';
        backLink.target = '_top';
      }
      if (typeof mountAutomationFlowBuilder !== 'function') {
        fail('Automation builder failed to load.');
        return;
      }
      mountAutomationFlowBuilder(root);
    } catch (error) {
      fail(error?.message || 'Automation failed to load.');
    }
  }

  bootstrap();
})();
