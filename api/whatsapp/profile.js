module.exports = function registerProfileRoutes(router, deps) {
  const {
    getSessionRuntimeOrDeny,
    respondCachedThenRefresh,
    requestValue,
    trimText,
    jsonError,
    sendRouteError,
    ensureSessionReady,
    normalizeLiveContactProfile,
    normalizeBotInfo,
    normalizePrivacySettings,
    parseBoolean,
    decodeBase64Buffer,
    invalidateProfileReadCaches,
    CALL_LINK_PREFIX,
    readModel,
  } = deps;

  function isSessionDisconnectedError(error) {
    return String(error?.message || '').trim().toLowerCase() === 'session not connected';
  }

  function isEmptyBotListError(error) {
    const message = String(error?.message || '').trim().toLowerCase();
    return /forbidden|not-authorized|not authorized|not available yet|not implemented|unsupported|session not connected/.test(message);
  }

  function getRetainedChatInfo(sessionInfo, user, target) {
    return readModel.getChatInfo({
      sessionId: sessionInfo.sessionId,
      user,
      chatId: target,
    });
  }

  function offlineProfilePicturePayload(sessionInfo, user, target) {
    const chat = getRetainedChatInfo(sessionInfo, user, target);
    return { success: true, data: { url: chat?.profilePicture || chat?.profilePicUrl || null } };
  }

  function offlineContactProfilePayload(sessionInfo, user, target, pictureType) {
    const chat = getRetainedChatInfo(sessionInfo, user, target);
    if (!chat) return null;
    return {
      success: true,
      data: normalizeLiveContactProfile(sessionInfo, {
        jid: chat.id,
        phoneNumber: chat.phone,
        name: chat.name,
        about: chat.about,
        profilePicture: chat.profilePicture || chat.profilePicUrl || null,
        profilePicUrl: chat.profilePicture || chat.profilePicUrl || null,
        pictureType,
      }),
    };
  }

  async function ensureLiveSession(scoped, timeoutMs = 20000) {
    await ensureSessionReady(scoped?.session, { timeoutMs });
  }

  async function tryEnsureLiveSession(scoped, timeoutMs = 4000) {
    try {
      await ensureLiveSession(scoped, timeoutMs);
      return !!scoped?.session?.isConnected;
    } catch {
      return !!scoped?.session?.isConnected;
    }
  }

  router.post('/chats/profile-picture', async (req, res) => {
    const scoped = getSessionRuntimeOrDeny(req, res);
    if (!scoped) return;

    const target = String(req.body?.chatId || req.body?.jid || req.body?.phone || '').trim();
    if (!target) return jsonError(res, 400, 'chatId, jid, or phone is required');

    try {
      if (!scoped.session.isConnected) {
        await tryEnsureLiveSession(scoped, 4000);
      }
      if (!scoped.session.isConnected) {
        return res.json(offlineProfilePicturePayload(scoped.sessionInfo, req.authUser, target));
      }
      return respondCachedThenRefresh(req, res, scoped.sessionInfo.sessionId, 'chats:profile-picture', async () => {
        const cached = getRetainedChatInfo(scoped.sessionInfo, req.authUser, target);
        if (cached?.profilePicture || cached?.profilePicUrl) {
          return { success: true, data: { url: cached.profilePicture || cached.profilePicUrl } };
        }
        const url = await scoped.session.getProfilePictureUrl(target, String(req.body?.type || 'preview'));
        return { success: true, data: { url: url || null } };
      });
    } catch (error) {
      if (isSessionDisconnectedError(error)) {
        return res.json(offlineProfilePicturePayload(scoped.sessionInfo, req.authUser, target));
      }
      jsonError(res, 500, error.message);
    }
  });

  router.post('/chats/check-number', async (req, res) => {
    const scoped = getSessionRuntimeOrDeny(req, res, 'participant', 'view_contacts');
    if (!scoped) return;

    const phone = String(req.body?.phone || '').trim();
    const bulkPhones = (Array.isArray(req.body?.phones) ? req.body.phones : [])
      .map((value) => String(value || '').trim())
      .filter(Boolean)
      .slice(0, 50);
    if (!phone && !bulkPhones.length) return jsonError(res, 400, 'phone (or phones array, max 50) is required');

    try {
      await ensureLiveSession(scoped);
      const numbers = phone && !bulkPhones.includes(phone) ? [phone, ...bulkPhones] : bulkPhones;
      return respondCachedThenRefresh(req, res, scoped.sessionInfo.sessionId, 'chats:check-number', async () => {
        const results = await scoped.session.checkPhoneNumbers(numbers);
        return {
          success: true,
          data: {
            phone: phone || null,
            phones: numbers,
            results,
          },
        };
      });
    } catch (error) {
      sendRouteError(res, error);
    }
  });

  router.post('/calls/link', async (req, res) => {
    const scoped = getSessionRuntimeOrDeny(req, res, 'participant', 'send_messages');
    if (!scoped) return;

    const type = trimText(requestValue(req, 'type')).toLowerCase() || 'video';
    const startTimeRaw = requestValue(req, 'startTime', 'eventStartTime');
    const timeoutMs = Number(requestValue(req, 'timeoutMs'));
    if (!['audio', 'video'].includes(type)) return jsonError(res, 400, 'type must be audio or video');

    const startTime = Number(startTimeRaw);
    const event = Number.isFinite(startTime) && startTime > 0 ? { startTime } : null;

    try {
      await ensureLiveSession(scoped);
      const data = await scoped.session.createCallLink(type, event, timeoutMs);
      const prefix = CALL_LINK_PREFIX[type] || CALL_LINK_PREFIX.video;
      res.json({
        success: true,
        message: 'Call link created',
        data: {
          ...data,
          url: data?.token ? `${prefix}${data.token}` : null,
        },
      });
    } catch (error) {
      sendRouteError(res, error);
    }
  });

  router.post('/calls/reject', async (req, res) => {
    const scoped = getSessionRuntimeOrDeny(req, res, 'participant', 'send_messages');
    if (!scoped) return;

    const callId = trimText(requestValue(req, 'callId'));
    const callFrom = trimText(requestValue(req, 'callFrom', 'from', 'jid'));
    if (!callId) return jsonError(res, 400, 'callId is required');
    if (!callFrom) return jsonError(res, 400, 'callFrom is required');

    try {
      await ensureLiveSession(scoped);
      const data = await scoped.session.rejectCall(callId, callFrom);
      res.json({ success: true, message: 'Call rejected', data });
    } catch (error) {
      sendRouteError(res, error);
    }
  });

  router.post('/contacts/profile', async (req, res) => {
    const scoped = getSessionRuntimeOrDeny(req, res, 'viewer', 'view_contacts');
    if (!scoped) return;

    const target = trimText(requestValue(req, 'jid', 'chatId', 'phone', 'target'));
    const pictureType = trimText(requestValue(req, 'pictureType')).toLowerCase() === 'preview' ? 'preview' : 'image';
    if (!target) return jsonError(res, 400, 'jid, chatId, phone, or target is required');

    try {
      if (!scoped.session.isConnected) {
        await tryEnsureLiveSession(scoped, 5000);
      }
      if (!scoped.session.isConnected) {
        const offlinePayload = offlineContactProfilePayload(scoped.sessionInfo, req.authUser, target, pictureType);
        if (!offlinePayload) return jsonError(res, 404, 'Contact not found');
        return res.json(offlinePayload);
      }
      return respondCachedThenRefresh(req, res, scoped.sessionInfo.sessionId, 'contacts:profile', async () => {
        const data = await scoped.session.getContactProfile(target, pictureType);
        return { success: true, data: normalizeLiveContactProfile(scoped.sessionInfo, data) };
      });
    } catch (error) {
      if (isSessionDisconnectedError(error)) {
        const offlinePayload = offlineContactProfilePayload(scoped.sessionInfo, req.authUser, target, pictureType);
        if (!offlinePayload) return jsonError(res, 404, 'Contact not found');
        return res.json(offlinePayload);
      }
      sendRouteError(res, error);
    }
  });

  router.post('/bots', async (req, res) => {
    const scoped = getSessionRuntimeOrDeny(req, res, 'viewer');
    if (!scoped) return;

    try {
      if (!scoped.session.isConnected) {
        await tryEnsureLiveSession(scoped, 4000);
      }
      if (!scoped.session.isConnected) {
        return res.json({ success: true, data: { bots: [], count: 0 } });
      }
      return respondCachedThenRefresh(req, res, scoped.sessionInfo.sessionId, 'bots:list', async () => {
        let bots = [];
        try {
          bots = await scoped.session.getBotList();
        } catch (error) {
          if (!isEmptyBotListError(error)) throw error;
          bots = [];
        }
        const rows = (Array.isArray(bots) ? bots : []).map((item) => normalizeBotInfo(item));
        return {
          success: true,
          data: {
            bots: rows,
            count: rows.length,
          },
        };
      });
    } catch (error) {
      if (isEmptyBotListError(error)) {
        return res.json({ success: true, data: { bots: [], count: 0 } });
      }
      sendRouteError(res, error);
    }
  });

  router.post('/profile/info', async (req, res) => {
    const scoped = getSessionRuntimeOrDeny(req, res);
    if (!scoped) return;

    try {
      if (!scoped.session.isConnected) {
        try {
          await ensureLiveSession(scoped, 15000);
        } catch {}
      }
      if (!scoped.session.isConnected) {
        return res.json({
          success: true,
          data: {
            sessionId: scoped.sessionInfo.sessionId,
            name: scoped.sessionInfo.name || scoped.sessionInfo.metadata?.name || null,
            phoneNumber: scoped.sessionInfo.phoneNumber || null,
            status: scoped.sessionInfo.status || scoped.sessionInfo.connectionStatus || 'disconnected',
            isConnected: !!scoped.sessionInfo.isConnected,
            profilePicture: null,
            profilePicUrl: null,
          },
        });
      }
      return respondCachedThenRefresh(req, res, scoped.sessionInfo.sessionId, 'profile:info', async () => {
        const data = await scoped.session.getProfileInfo();
        return { success: true, data };
      });
    } catch (error) {
      sendRouteError(res, error);
    }
  });

  router.post('/profile/update', async (req, res) => {
    const scoped = getSessionRuntimeOrDeny(req, res, 'participant', 'edit_profile');
    if (!scoped) return;

    const name = trimText(requestValue(req, 'name'));
    const status = String(requestValue(req, 'status') || '');
    const imageData = requestValue(req, 'imageData', 'image', 'base64');
    const remove = parseBoolean(requestValue(req, 'remove', 'clear', 'delete'));
    const hasStatus = Object.prototype.hasOwnProperty.call(req.body || {}, 'status') || Object.prototype.hasOwnProperty.call(req.query || {}, 'status');
    const hasPicture = remove || imageData != null;
    const buffer = hasPicture && !remove ? decodeBase64Buffer(imageData) : null;
    if (!name && !hasStatus && !hasPicture) {
      return jsonError(res, 400, 'Provide name, status, imageData, or remove');
    }
    if (hasPicture && !remove && !buffer) {
      return jsonError(res, 400, 'imageData is required');
    }

    try {
      await ensureLiveSession(scoped);
      let data = await scoped.session.getProfileInfo();
      if (name) {
        data = await scoped.session.updateProfileName(name);
      }
      if (hasStatus) {
        data = await scoped.session.updateProfileStatus(status);
      }
      if (hasPicture) {
        const pictureData = await scoped.session.updateProfilePicture(buffer, trimText(requestValue(req, 'mimeType')), remove);
        data = { ...data, ...pictureData };
      }
      invalidateProfileReadCaches(scoped.sessionInfo.sessionId);
      res.json({
        success: true,
        message: 'Profile updated',
        data,
      });
    } catch (error) {
      sendRouteError(res, error);
    }
  });

  router.post('/privacy-settings/fetch', async (req, res) => {
    const scoped = getSessionRuntimeOrDeny(req, res, 'participant', 'edit_profile');
    if (!scoped) return;

    try {
      await ensureLiveSession(scoped);
      return respondCachedThenRefresh(req, res, scoped.sessionInfo.sessionId, 'privacy:fetch', async () => {
        const data = await scoped.session.fetchPrivacyState();
        return { success: true, data: normalizePrivacySettings(data) };
      });
    } catch (error) {
      sendRouteError(res, error);
    }
  });

  router.post('/privacy-settings', async (req, res) => {
    const scoped = getSessionRuntimeOrDeny(req, res, 'participant', 'edit_profile');
    if (!scoped) return;

    const setting = trimText(requestValue(req, 'setting'));
    const value = trimText(requestValue(req, 'value'));
    if (!setting) return jsonError(res, 400, 'setting is required');
    if (!value) return jsonError(res, 400, 'value is required');

    try {
      await ensureLiveSession(scoped);
      const data = await scoped.session.updatePrivacySetting(setting, value);
      invalidateProfileReadCaches(scoped.sessionInfo.sessionId);
      res.json({ success: true, message: 'Privacy setting updated', data: normalizePrivacySettings(data) });
    } catch (error) {
      sendRouteError(res, error);
    }
  });

  router.post('/blocklist', async (req, res) => {
    const scoped = getSessionRuntimeOrDeny(req, res, 'participant', 'view_contacts');
    if (!scoped) return;

    try {
      if (!scoped.session.isConnected) {
        await tryEnsureLiveSession(scoped, 4000);
      }
      if (!scoped.session.isConnected) {
        return res.json({ success: true, data: { blocklist: [] } });
      }
      return respondCachedThenRefresh(req, res, scoped.sessionInfo.sessionId, 'blocklist:list', async () => {
        const blocklist = await scoped.session.fetchBlocklist();
        return { success: true, data: { blocklist: Array.isArray(blocklist) ? blocklist : [] } };
      });
    } catch (error) {
      sendRouteError(res, error);
    }
  });
};
