(async function bootstrapAutomationPage() {
  const root = document.getElementById('automationRoot');
  const sessionLabel = document.getElementById('automationSessionLabel');
  const backLink = document.getElementById('automationBackLink');
  const params = new URLSearchParams(window.location.search);
  const requestedSessionId = String(params.get('session') || '').trim();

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
    state.sessions = sessions;
    let sessionId = requestedSessionId || state.user?.scopedSessionId || '';
    if (!sessionId) sessionId = String(sessions[0]?.sessionId || '').trim();
    state.activeSessionId = sessionId;
    const activeSession = sessions.find((session) => session?.sessionId === sessionId) || { sessionId };
    const phoneFirstLabel = typeof getSessionPhoneFirstLabel === 'function'
      ? (getSessionPhoneFirstLabel(activeSession) || sessionId)
      : (activeSession.phoneNumber || activeSession.phone || sessionId);
    if (sessionLabel) sessionLabel.textContent = sessionId ? `Session: ${phoneFirstLabel}` : 'No session selected';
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
