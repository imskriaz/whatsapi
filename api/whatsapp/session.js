module.exports = function registerSessionRoutes(router, deps) {
  const {
    isMagic,
    jsonError,
    filterSessionsForUser,
    filterOwnedAndSharedSessions,
    manager,
    clearSessionCaches,
    invalidateSessionAccessCache,
    invalidateUiSessionScopeCache,
    globalDb,
    getSessionOrDeny,
    getSessionInfoOrDeny,
    isAdminUser,
    isSuperAdminUser,
  } = deps;

  function normalizeWebhookEntries(entries) {
    const seen = new Set();
    return (Array.isArray(entries) ? entries : [])
      .map((entry) => ({
        url: String(entry?.url || entry || '').trim(),
        events: [...new Set((Array.isArray(entry?.events) ? entry.events : ['all'])
          .map((value) => String(value || '').trim().toLowerCase())
          .filter(Boolean))],
      }))
      .filter((entry) => /^https?:\/\//i.test(entry.url))
      .filter((entry) => {
        const key = entry.url.toLowerCase();
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      })
      .map((entry) => ({
        url: entry.url,
        events: entry.events.length ? entry.events : ['all'],
      }));
  }

  router.get('/sessions', (req, res) => {
    try {
      const sessions = isSuperAdminUser(req.authUser)
        ? filterSessionsForUser(req, manager.getAllSessions())
        : filterOwnedAndSharedSessions(req, manager.getAllSessions());
      const hydratedSessions = sessions.map((session) => {
        const status = String(session?.status || session?.connectionStatus || '').trim().toLowerCase();
        if (status === 'connected' || status === 'connecting' || status === 'qr_ready' || status === 'logged_out' || status === 'conflict') return session;
        return manager.ensureAuthenticatedSessionConnecting(session.sessionId, 'session-list') || session;
      });
      res.json({ success: true, message: 'Sessions retrieved', data: hydratedSessions });
    } catch (error) {
      jsonError(res, 500, error.message);
    }
  });

  router.post('/sessions/:sessionId/connect', async (req, res) => {
    if (isMagic(req)) {
      return jsonError(res, 403, 'Magic-link users cannot create sessions');
    }

    try {
      const { sessionId } = req.params;
      const options = {
        metadata: req.body?.metadata || {},
        webhooks: Array.isArray(req.body?.webhooks) ? req.body.webhooks : [],
        user: req.authUser || null,
        force: req.body?.force === true || req.query?.force === '1' || req.query?.force === 'true',
      };

      const result = await manager.createSession(sessionId, options);
      if (result.success) {
        invalidateSessionAccessCache();
        invalidateUiSessionScopeCache();
        globalDb.logAction(req.authUser?.id || null, req.authUser?.username || null, 'session_connect', { sessionId }, req);
      }
      res.status(result.success ? 200 : Number(result.statusCode || 400) || 400).json(result);
    } catch (error) {
      jsonError(res, 500, error.message);
    }
  });

  router.get('/sessions/:sessionId/status', (req, res) => {
    const sessionInfo = getSessionInfoOrDeny(req, res);
    if (!sessionInfo) return;

    const data = manager.getSessionSummary(sessionInfo.sessionId) || sessionInfo;
    res.json({ success: true, message: 'Status retrieved', data });
  });

  router.patch('/sessions/:sessionId/heartbeat', (req, res) => {
    try {
      const { sessionId } = req.params;
      const allowed = filterSessionsForUser(req, manager.getAllSessions())
        .some((session) => session?.sessionId === sessionId);
      if (!allowed) {
        return jsonError(res, 404, 'Session not found');
      }
      const summary = manager.heartbeatSession(sessionId);
      if (!summary) {
        return jsonError(res, 404, 'Session not found');
      }
      res.json({
        success: true,
        message: 'Session heartbeat recorded',
        data: {
          sessionId: summary.sessionId,
          status: summary.status || summary.connectionStatus || 'disconnected',
          lastTouchedAt: Date.now(),
        },
      });
    } catch (error) {
      jsonError(res, 500, error.message);
    }
  });

  router.get('/sessions/:sessionId/config', (req, res) => {
    const info = getSessionInfoOrDeny(req, res, 'admin', 'manage_sessions');
    if (!info) return;

    res.json({
      success: true,
      message: 'Session config retrieved',
      data: {
        sessionId: info.sessionId,
        status: info.status || info.connectionStatus || 'disconnected',
        connectionStatus: info.connectionStatus || info.status || 'disconnected',
        isConnected: !!info.isConnected,
        phoneNumber: info.phoneNumber || null,
        name: info.name || null,
        metadata: info.metadata && typeof info.metadata === 'object' ? info.metadata : {},
        webhooks: normalizeWebhookEntries(info.webhooks || []),
        user: info.user || null,
      },
    });
  });

  router.patch('/sessions/:sessionId/config', (req, res) => {
    const session = getSessionOrDeny(req, res, 'admin', 'manage_sessions');
    if (!session) return;

    const data = session.updateConfig({
      metadata: req.body?.metadata || {},
      webhooks: Array.isArray(req.body?.webhooks) ? req.body.webhooks : undefined,
      user: req.body?.user === undefined || !isSuperAdminUser(req.authUser) ? session.user : req.body.user,
    });

    invalidateSessionAccessCache();
    invalidateUiSessionScopeCache();
    globalDb.logAction(req.authUser?.id || null, req.authUser?.username || null, 'session_config_update', { sessionId: req.params.sessionId }, req);
    res.json({ success: true, message: 'Session config updated', data });
  });

  router.get('/sessions/:sessionId/qr', (req, res) => {
    const sessionInfo = getSessionInfoOrDeny(req, res);
    if (!sessionInfo) return;
    // A QR data URL is single-use/short-lived. Prevent browser or proxy
    // caches from replaying an expired image between Baileys rotations.
    res.set('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate, private');
    res.set('Pragma', 'no-cache');
    res.set('Expires', '0');
    const qrState = manager.getSessionQR(req.params.sessionId);

    res.json({ success: true, message: 'QR state retrieved', data: qrState });
  });

  router.post('/sessions/:sessionId/pairing-code', async (req, res) => {
    const session = getSessionOrDeny(req, res, 'admin', 'manage_sessions');
    if (!session) return;

    const phoneNumber = String(req.body?.phoneNumber || '').trim();
    if (!phoneNumber) {
      return jsonError(res, 400, 'phoneNumber is required');
    }

    try {
      const code = await session.requestPairingCode(phoneNumber);
      res.json({ success: true, message: 'Pairing code generated', data: { code } });
    } catch (error) {
      jsonError(res, 500, error.message);
    }
  });

  router.get('/sessions/:sessionId/profile-picture', (req, res) => {
    const sessionInfo = getSessionInfoOrDeny(req, res);
    if (!sessionInfo) return;

    res.json({ success: true, data: { url: null, sessionId: sessionInfo.sessionId } });
  });

  router.get('/sessions/:sessionId/webhooks', (req, res) => {
    const sessionInfo = getSessionInfoOrDeny(req, res, 'admin', 'manage_sessions');
    if (!sessionInfo) return;
    res.json({
      success: true,
      message: 'Webhooks retrieved',
      data: normalizeWebhookEntries(sessionInfo.webhooks || []),
    });
  });

  router.post('/sessions/:sessionId/webhooks', (req, res) => {
    const session = getSessionOrDeny(req, res, 'admin', 'manage_sessions');
    if (!session) return;

    const url = String(req.body?.url || '').trim();
    if (!/^https?:\/\//i.test(url)) {
      return jsonError(res, 400, 'A valid webhook URL is required');
    }

    const events = [...new Set((Array.isArray(req.body?.events) ? req.body.events : ['all'])
      .map((value) => String(value || '').trim().toLowerCase())
      .filter(Boolean))];
    const current = normalizeWebhookEntries(session.webhooks || []);
    const next = normalizeWebhookEntries([
      ...current.filter((entry) => entry.url.toLowerCase() !== url.toLowerCase()),
      { url, events: events.length ? events : ['all'] },
    ]);
    const data = session.updateConfig({ webhooks: next });

    invalidateSessionAccessCache();
    invalidateUiSessionScopeCache();
    globalDb.logAction(req.authUser?.id || null, req.authUser?.username || null, 'session_webhook_add', { sessionId: req.params.sessionId, url }, req);
    res.json({ success: true, message: 'Webhook added', data: data.webhooks || next });
  });

  router.delete('/sessions/:sessionId/webhooks', (req, res) => {
    const session = getSessionOrDeny(req, res, 'admin', 'manage_sessions');
    if (!session) return;

    const url = String(req.body?.url || '').trim().toLowerCase();
    if (!url) {
      return jsonError(res, 400, 'url is required');
    }

    const current = normalizeWebhookEntries(session.webhooks || []);
    const next = current.filter((entry) => entry.url.toLowerCase() !== url);
    const data = session.updateConfig({ webhooks: next });

    invalidateSessionAccessCache();
    invalidateUiSessionScopeCache();
    globalDb.logAction(req.authUser?.id || null, req.authUser?.username || null, 'session_webhook_remove', { sessionId: req.params.sessionId, url }, req);
    res.json({ success: true, message: 'Webhook removed', data: data.webhooks || next });
  });

  router.delete('/sessions/:sessionId', async (req, res) => {
    const sessionInfo = getSessionInfoOrDeny(req, res, 'admin', 'manage_sessions');
    if (!sessionInfo) return;
    try {
      const result = await manager.deleteSession(sessionInfo.sessionId);
      if (result.success) {
        clearSessionCaches(sessionInfo.sessionId);
        invalidateSessionAccessCache();
        invalidateUiSessionScopeCache();
        globalDb.logAction(req.authUser?.id || null, req.authUser?.username || null, 'session_delete', { sessionId: req.params.sessionId }, req);
      }
      res.status(result.success ? 200 : 404).json(result);
    } catch (error) {
      jsonError(res, 500, error.message);
    }
  });

  router.post('/sessions/:sessionId/disconnect', async (req, res) => {
    const sessionInfo = getSessionInfoOrDeny(req, res, 'admin', 'manage_sessions');
    if (!sessionInfo) return;
    try {
      const result = await manager.disconnectSession(sessionInfo.sessionId);
      if (result.success) {
        clearSessionCaches(sessionInfo.sessionId);
        invalidateSessionAccessCache();
        invalidateUiSessionScopeCache();
        globalDb.logAction(req.authUser?.id || null, req.authUser?.username || null, 'session_disconnect', { sessionId: req.params.sessionId }, req);
      }
      res.status(result.success ? 200 : 404).json(result);
    } catch (error) {
      jsonError(res, 500, error.message);
    }
  });
};
