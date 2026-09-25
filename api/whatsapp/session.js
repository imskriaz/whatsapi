module.exports = function registerSessionRoutes(router, deps) {
  const {
    isMagic,
    jsonError,
    filterSessionsForUser,
    filterOwnedAndSharedSessions,
    getSessionRuntimeOrDeny,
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
        if (['connected', 'connecting', 'qr_ready', 'logged_out', 'conflict', 'hibernated'].includes(status)) return session;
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

      // Package limit enforcement: non-admin users may only keep as many
      // linked devices as their plan (or a per-user admin override) allows.
      try {
        const Plans = require('../core/plans');
        const db = globalDb.getDb();
        if (db && req.authUser?.id && !Plans.isUnlimitedRole(req.authUser?.role)) {
          const row = db.prepare(
            'SELECT plan, session_limit FROM users WHERE id = ? AND active = 1'
          ).get(req.authUser.id);
          if (row) {
            const pkg = Plans.resolveUserPackage({ ...row, role: req.authUser.role });
            if (pkg.sessionLimit > 0) {
              const owned = (db.prepare('SELECT session_id, user FROM sessions').all() || [])
                .filter((s) => {
                  try {
                    return Number(JSON.parse(s.user || '{}').id) === Number(req.authUser.id);
                  } catch {
                    return false;
                  }
                })
                .map((s) => s.session_id);
              const isExisting = owned.includes(String(sessionId || '').trim());
              if (!isExisting && owned.length >= pkg.sessionLimit) {
                return res.status(402).json({
                  success: false,
                  message: `Session limit reached (${owned.length}/${pkg.sessionLimit}) on the ${pkg.planName} plan. Upgrade to link more phones.`,
                  data: {
                    limit: pkg.sessionLimit,
                    used: owned.length,
                    plan: pkg.plan,
                    upgradeRequired: true,
                  },
                });
              }
            }
          }
        }
      } catch {}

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

  router.get('/sessions/:sessionId/profile-picture', async (req, res) => {
    const sessionInfo = getSessionInfoOrDeny(req, res);
    if (!sessionInfo) return;

    // Best-effort: live fetch when the runtime is connected; fall back to the
    // last known picture stored in session metadata.
    let url = sessionInfo.metadata?.profilePicture
      || sessionInfo.metadata?.profilePicUrl
      || null;
    try {
      const live = manager.getActiveSession?.(sessionInfo.sessionId);
      if (live?.isConnected && typeof live.getProfileInfo === 'function') {
        let timeoutHandle = null;
        const info = await Promise.race([
          live.getProfileInfo(),
          new Promise((resolve) => {
            timeoutHandle = setTimeout(() => resolve(null), 6000);
            if (typeof timeoutHandle.unref === 'function') timeoutHandle.unref();
          }),
        ]);
        // Always clear the race timer: leaving it armed leaked a 6s timer per
        // request and kept the losing getProfileInfo() promise running.
        if (timeoutHandle) clearTimeout(timeoutHandle);
        if (info?.profilePicture || info?.profilePicUrl) {
          url = info.profilePicture || info.profilePicUrl;
        }
      }
    } catch {}
    res.json({ success: true, data: { url, sessionId: sessionInfo.sessionId } });
  });

  // WhatsApp-level logout WITHOUT deleting local data (auth dir, session DB,
  // control rows). The linked device is unlinked from the phone; history and
  // configuration stay on the server for re-pairing/inspection. Use DELETE
  // /sessions/:id for a full wipe instead.
  router.post('/sessions/:sessionId/logout', async (req, res) => {
    const sessionInfo = getSessionInfoOrDeny(req, res, 'admin', 'manage_sessions');
    if (!sessionInfo) return;
    try {
      const result = await manager.logoutSession(sessionInfo.sessionId);
      if (result.success) {
        clearSessionCaches(sessionInfo.sessionId);
        invalidateSessionAccessCache();
        invalidateUiSessionScopeCache();
        globalDb.logAction(req.authUser?.id || null, req.authUser?.username || null, 'session_logout', { sessionId: req.params.sessionId }, req);
      }
      res.status(result.success ? 200 : 400).json(result);
    } catch (error) {
      jsonError(res, 500, error.message);
    }
  });

  // Fire a test event at one of the session's configured webhooks so
  // integrations can be verified from the dashboard without a real message.
  router.post('/sessions/:sessionId/webhooks/test', async (req, res) => {
    const scoped = getSessionRuntimeOrDeny(req, res, 'admin', 'manage_sessions');
    if (!scoped) return;
    const url = String(req.body?.url || '').trim().toLowerCase();
    const entries = normalizeWebhookEntries(scoped.sessionInfo.webhooks || []);
    if (!entries.length) {
      return jsonError(res, 400, 'Session has no webhooks configured');
    }
    const target = url ? entries.find((entry) => entry.url.toLowerCase() === url) : entries[0];
    if (!target) {
      return jsonError(res, 404, 'Webhook URL not configured for this session');
    }
    try {
      const result = await manager.testSessionWebhook(scoped.sessionInfo.sessionId, target.url);
      res.status(result.success ? 200 : 502).json(result);
    } catch (error) {
      jsonError(res, 500, error.message);
    }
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

  router.post('/sessions/:sessionId/hibernate', async (req, res) => {
    const sessionInfo = getSessionInfoOrDeny(req, res, 'admin', 'manage_sessions');
    if (!sessionInfo) return;
    try {
      const result = await manager.hibernateSession(sessionInfo.sessionId);
      if (result.success) {
        clearSessionCaches(sessionInfo.sessionId);
        invalidateSessionAccessCache();
        invalidateUiSessionScopeCache();
        globalDb.logAction(req.authUser?.id || null, req.authUser?.username || null, 'session_hibernate', { sessionId: req.params.sessionId }, req);
      }
      res.status(result.success ? 200 : 400).json(result);
    } catch (error) {
      jsonError(res, 500, error.message);
    }
  });

  router.post('/sessions/:sessionId/wake', (req, res) => {
    const sessionInfo = getSessionInfoOrDeny(req, res);
    if (!sessionInfo) return;
    try {
      const summary = manager.wakeSession(sessionInfo.sessionId, 'manual-wake');
      if (!summary) {
        return jsonError(res, 404, 'Session not found or not authenticated');
      }
      globalDb.logAction(req.authUser?.id || null, req.authUser?.username || null, 'session_wake', { sessionId: req.params.sessionId }, req);
      res.json({
        success: true,
        message: 'Session wake-up triggered',
        data: {
          sessionId: summary.sessionId,
          status: summary.status || summary.connectionStatus || 'connecting',
          isConnected: !!summary.isConnected,
        },
      });
    } catch (error) {
      jsonError(res, 500, error.message);
    }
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
        // The DELETE request's own api_log row and the session_delete action
        // row are written AFTER the purge ran. Sweep them shortly after the
        // response so no trace of the session remains in any database.
        const purgedId = String(sessionInfo.sessionId);
        setTimeout(() => {
          try { manager.purgeSessionControlData(purgedId); } catch {}
        }, 2500).unref?.();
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

  /* ── Contact identity coverage & backfill ─────────────────────────────
     Guarantees every stored entity (contact / group participant / direct
     chat / message sender) carries at least one of: name, business name or
     phone number — mirroring WhatsApp Web. GET reports coverage gaps;
     POST runs the local LID-mapping backfill and (optionally, paced) the
     group-metadata identity refresh. */

  router.get('/sessions/:sessionId/identity/coverage', (req, res) => {
    const scoped = getSessionRuntimeOrDeny(req, res, 'viewer');
    if (!scoped) return;
    try {
      const coverage = scoped.session.runIdentityCoverageAudit();
      res.json({ success: true, message: 'Identity coverage audit', data: coverage });
    } catch (error) {
      jsonError(res, 500, error.message);
    }
  });

  router.get('/sessions/:sessionId/identity/backfill', (req, res) => {
    const scoped = getSessionRuntimeOrDeny(req, res, 'viewer');
    if (!scoped) return;
    try {
      const job = scoped.session.getIdentityRefreshJob ? scoped.session.getIdentityRefreshJob() : null;
      res.json({ success: true, message: 'Identity backfill job status', data: { job } });
    } catch (error) {
      jsonError(res, 500, error.message);
    }
  });

  router.post('/sessions/:sessionId/identity/backfill', async (req, res) => {
    const scoped = getSessionRuntimeOrDeny(req, res, 'admin', 'manage_sessions');
    if (!scoped) return;
    const body = req.body || {};
    try {
      const before = scoped.session.runIdentityCoverageAudit();
      const lidResult = scoped.session.runLidMappingBackfill({ force: true });
      const sweepResult = typeof scoped.session.runStoredMessageIdentitySweep === 'function'
        ? scoped.session.runStoredMessageIdentitySweep()
        : null;
      let refresh = null;
      if (body.refreshGroups !== false) {
        // Paced, capped group-metadata refresh — one query per delayMs,
        // exactly like a human opening group info screens. Safety rails:
        // delayMs >= 2000ms, maxGroups <= 100 per run.
        refresh = await scoped.session.runGroupIdentityRefresh({
          maxGroups: Math.max(1, Math.min(Number(body.maxGroups) || 25, 100)),
          delayMs: Math.max(Number(body.delayMs) || 4000, 2000),
        });
      }
      const after = scoped.session.runIdentityCoverageAudit();
      globalDb.logAction(req.authUser?.id || null, req.authUser?.username || null, 'session_identity_backfill', {
        sessionId: scoped.sessionInfo.sessionId,
        lidApplied: lidResult?.applied || 0,
        sweepPushNames: sweepResult?.pushNames || 0,
        refreshStarted: !!refresh,
      }, req);
      res.json({
        success: true,
        message: 'Identity backfill started',
        data: {
          lidBackfill: lidResult,
          messageSweep: sweepResult,
          groupRefresh: refresh,
          coverageBefore: before,
          coverageAfterLocalBackfill: after,
          note: refresh
            ? 'Group metadata refresh runs in the background (paced). Poll GET /sessions/:sessionId/identity/backfill for job progress and GET /sessions/:sessionId/identity/coverage for final coverage.'
            : 'Local LID-mapping + message-sweep backfill completed synchronously.',
        },
      });
    } catch (error) {
      jsonError(res, 500, error.message);
    }
  });

  router.post('/sessions/:sessionId/identity/backfill/cancel', (req, res) => {
    const scoped = getSessionRuntimeOrDeny(req, res, 'admin', 'manage_sessions');
    if (!scoped) return;
    try {
      const cancelled = scoped.session.cancelGroupIdentityRefresh ? scoped.session.cancelGroupIdentityRefresh() : false;
      res.json({ success: true, message: cancelled ? 'Refresh cancellation requested' : 'No active refresh job', data: { cancelled } });
    } catch (error) {
      jsonError(res, 500, error.message);
    }
  });

  // Server-side LID→PN resolution via WhatsApp usync queries (the same
  // mechanism WhatsApp Web uses when syncing a linked device). Paced,
  // batched and capped for account safety.
  router.post('/sessions/:sessionId/identity/resolve-lids', async (req, res) => {
    const scoped = getSessionRuntimeOrDeny(req, res, 'admin', 'manage_sessions');
    if (!scoped) return;
    const body = req.body || {};
    try {
      if (typeof scoped.session.runLidResolutionJob !== 'function') {
        return jsonError(res, 501, 'LID resolution is not available on this runtime');
      }
      const started = await scoped.session.runLidResolutionJob({
        batchSize: Math.max(1, Math.min(Number(body.batchSize) || 80, 200)),
        delayMs: Math.max(Number(body.delayMs) || 4000, 2000),
        maxBatches: Math.max(1, Math.min(Number(body.maxBatches) || 40, 200)),
      });
      globalDb.logAction(req.authUser?.id || null, req.authUser?.username || null, 'session_identity_lid_resolve', {
        sessionId: scoped.sessionInfo.sessionId,
        lidContacts: started?.lidContacts || 0,
      }, req);
      res.json({
        success: true,
        message: 'LID resolution job started',
        data: {
          ...started,
          note: 'Runs in the background (batched usync queries, paced). Poll GET /sessions/:sessionId/identity/backfill for progress; GET /sessions/:sessionId/identity/coverage for results.',
        },
      });
    } catch (error) {
      jsonError(res, 500, error.message);
    }
  });

  // Paced profile enrichment: fetches avatar / about / business name for
  // contacts missing them (works even for strict-LID users). One usync
  // round-trip per contact, paced, capped.
  router.post('/sessions/:sessionId/identity/enrich-profiles', async (req, res) => {
    const scoped = getSessionRuntimeOrDeny(req, res, 'admin', 'manage_sessions');
    if (!scoped) return;
    const body = req.body || {};
    try {
      if (typeof scoped.session.runProfileEnrichmentJob !== 'function') {
        return jsonError(res, 501, 'Profile enrichment is not available on this runtime');
      }
      const started = await scoped.session.runProfileEnrichmentJob({
        maxContacts: Math.max(1, Math.min(Number(body.maxContacts) || 50, 500)),
        delayMs: Math.max(Number(body.delayMs) || 3000, 2000),
      });
      globalDb.logAction(req.authUser?.id || null, req.authUser?.username || null, 'session_identity_enrich_profiles', {
        sessionId: scoped.sessionInfo.sessionId,
        queued: started?.queued || 0,
      }, req);
      res.json({
        success: true,
        message: 'Profile enrichment job started',
        data: {
          ...started,
          note: 'Runs in the background (paced). Poll GET /sessions/:sessionId/identity/backfill for progress.',
        },
      });
    } catch (error) {
      jsonError(res, 500, error.message);
    }
  });

  // Small probe: resolve a handful of LIDs synchronously (max 20) so the
  // response shape of the usync result can be inspected directly.
  router.post('/sessions/:sessionId/identity/resolve-lids/probe', async (req, res) => {
    const scoped = getSessionRuntimeOrDeny(req, res, 'admin', 'manage_sessions');
    if (!scoped) return;
    const lids = Array.isArray(req.body?.lids) ? req.body.lids.slice(0, 20) : [];
    try {
      if (typeof scoped.session.resolveLidsViaUsyncBatch !== 'function') {
        return jsonError(res, 501, 'LID resolution is not available on this runtime');
      }
      const outcome = await scoped.session.resolveLidsViaUsyncBatch(lids, 'background', true);
      res.json({
        success: true,
        message: 'Probe complete',
        data: {
          queried: lids.length,
          pairs: outcome?.pairs || [],
          raw: outcome?.raw || [],
          hasResult: outcome?.hasResult,
          resultKeys: outcome?.resultKeys || [],
        },
      });
    } catch (error) {
      jsonError(res, 500, error.message);
    }
  });
};
