const {
  normalizeNewsletterAction,
  buildNewsletterData,
} = require('./newsletter-service');

const NEWSLETTER_HISTORY_LIVE_TIMEOUT_MS = Math.max(
  Number(process.env.NEWSLETTER_HISTORY_LIVE_TIMEOUT_MS || 8000) || 8000,
  1000
);

module.exports = function registerNewsletterRoutes(router, deps) {
  const {
    getSessionRuntimeOrDeny,
    respondCachedThenRefresh,
    requestValue,
    trimText,
    jsonError,
    sendRouteError,
    ensureSessionReady,
    normalizeNewsletterMetadata,
    normalizeContactJid,
    extractInviteCode,
    parseBoolean,
    decodeBase64Buffer,
    toHttpUrl,
    invalidateNewsletterReadCaches,
    readModel,
  } = deps;

  async function ensureLiveSession(scoped, timeoutMs = 20000) {
    await ensureSessionReady(scoped?.session, { timeoutMs });
  }

  function timeoutError(label, timeoutMs) {
    const error = new Error(`${label} timed out after ${timeoutMs}ms`);
    error.statusCode = 504;
    return error;
  }

  async function withTimeout(task, timeoutMs, label) {
    let timeoutHandle = null;
    try {
      return await Promise.race([
        Promise.resolve().then(task),
        new Promise((_, reject) => {
          timeoutHandle = setTimeout(() => reject(timeoutError(label, timeoutMs)), timeoutMs);
        }),
      ]);
    } finally {
      if (timeoutHandle) clearTimeout(timeoutHandle);
    }
  }

  function cachedNewsletterMessages(scoped, req, jid, limit = 100) {
    if (typeof readModel?.listMessages !== 'function') return [];
    try {
      const data = readModel.listMessages({
        sessionId: scoped.sessionInfo.sessionId,
        user: req.authUser,
        chatId: jid,
        limit: Math.min(Math.max(parseInt(limit, 10) || 100, 1), 200),
        cursor: null,
      });
      return Array.isArray(data?.messages) ? data.messages : [];
    } catch {
      return [];
    }
  }

  function listCachedNewsletters(scoped, req) {
    const base = typeof readModel?.listNewsletters === 'function'
      ? readModel.listNewsletters({ sessionId: scoped.sessionInfo.sessionId, user: req.authUser })
      : [];
    return (Array.isArray(base) ? base : []).map((chat) => (
      normalizeNewsletterMetadata(null, chat, {
        observedParticipants: Array.isArray(chat.participantsObserved) ? chat.participantsObserved : [],
        adminCount: Number(chat.adminCount || 0) || 0,
      })
    ));
  }

  async function loadLiveNewsletterList(scoped, req, cachedRows = null) {
    const base = Array.isArray(cachedRows) ? cachedRows : listCachedNewsletters(scoped, req);
    const newsletters = await Promise.all(base.map(async (chat) => {
      let metadata = null;
      try {
        metadata = await scoped.session.getNewsletterMetadata('jid', chat.id);
      } catch {}
      return normalizeNewsletterMetadata(metadata, chat, {
        observedParticipants: Array.isArray(chat.participantsObserved) ? chat.participantsObserved : [],
        adminCount: Number(chat.adminCount || 0) || 0,
      });
    }));
    return { success: true, data: { newsletters } };
  }

  function newsletterParticipantsPayload(data) {
    return {
      success: true,
      data: {
        jid: data.jid,
        adminCount: data.adminCount,
        participantCount: data.participantCount,
        participantsCount: data.participantsCount || data.participantCount,
        subscribers: data.subscribers,
        subscribersCount: data.subscribersCount,
        followers: data.followers,
        participantsObservedCount: data.participantsObservedCount,
        hasFullParticipantList: data.hasFullParticipantList,
        participants: data.participants,
        participantsObserved: data.participantsObserved,
      },
    };
  }

  async function loadCachedNewsletterParticipants(scoped, req, jid) {
    let cached = null;
    if (typeof readModel?.getChatInfo === 'function') {
      try {
        cached = readModel.getChatInfo({
          sessionId: scoped.sessionInfo.sessionId,
          user: req.authUser,
          chatId: jid,
        });
      } catch {}
    }
    if (!cached) {
      const normalizedJid = normalizeContactJid(jid);
      cached = listCachedNewsletters(scoped, req).find((row) => normalizeContactJid(row?.id || row?.jid) === normalizedJid) || null;
    }
    return buildNewsletterData(scoped, null, cached || { jid }, { readModel, normalizeNewsletterMetadata });
  }

  // Dedicated channel post: accepts plain text or media payload and routes
  // it through the standard send pipeline to the newsletter JID.
  router.post('/newsletters/send', async (req, res) => {
    const scoped = getSessionRuntimeOrDeny(req, res, 'participant', 'manage_channels');
    if (!scoped) return;

    const newsletterJid = normalizeContactJid(requestValue(req, 'newsletterJid', 'jid', 'channelJid', 'chatId'));
    if (!newsletterJid || !String(newsletterJid).endsWith('@newsletter')) {
      return jsonError(res, 400, 'A valid newsletter jid is required');
    }
    const text = trimText(requestValue(req, 'text', 'message', 'content'));
    const mediaUrl = trimText(requestValue(req, 'mediaUrl', 'imageUrl', 'url'));
    const mediaBase64 = trimText(requestValue(req, 'mediaBase64', 'imageBase64'));
    const mimetype = trimText(requestValue(req, 'mimetype', 'mimeType')) || 'image/jpeg';
    if (!text && !mediaUrl && !mediaBase64) {
      return jsonError(res, 400, 'text, mediaUrl, or mediaBase64 is required');
    }

    try {
      await ensureLiveSession(scoped);
      let content;
      if (mediaUrl || mediaBase64) {
        content = {
          image: mediaBase64 ? { base64: mediaBase64 } : { url: mediaUrl },
          mimetype,
        };
        if (text) content.caption = text;
      } else {
        content = { text };
      }
      const result = await scoped.session.sendMessage(newsletterJid, content);
      res.json({ success: true, message: 'Channel message sent', data: result });
    } catch (error) {
      sendRouteError(res, error);
    }
  });

  router.post('/newsletters/list', async (req, res) => {
    const scoped = getSessionRuntimeOrDeny(req, res, 'viewer', 'view_channels');
    if (!scoped) return;

    try {
      const cachedNewsletters = listCachedNewsletters(scoped, req);
      const cachedPayload = { success: true, data: { newsletters: cachedNewsletters } };
      return respondCachedThenRefresh(req, res, scoped.sessionInfo.sessionId, 'newsletters:list', async () => {
        try {
          await ensureLiveSession(scoped);
          return await loadLiveNewsletterList(scoped, req, cachedNewsletters);
        } catch (error) {
          return cachedPayload;
        }
      }, {
        immediatePayload: cachedPayload,
      });
    } catch (error) {
      sendRouteError(res, error);
    }
  });

  router.post('/newsletters/metadata', async (req, res) => {
    const scoped = getSessionRuntimeOrDeny(req, res, 'viewer', 'view_channels');
    if (!scoped) return;

    const inviteCode = extractInviteCode(requestValue(req, 'inviteLink'), 'whatsapp.com/channel/');
    const jid = trimText(requestValue(req, 'jid'));
    if (!inviteCode && !jid) return jsonError(res, 400, 'inviteLink or jid is required');

    try {
      await ensureLiveSession(scoped);
      return respondCachedThenRefresh(req, res, scoped.sessionInfo.sessionId, 'newsletters:metadata', async () => {
        const data = await scoped.session.getNewsletterMetadata(inviteCode ? 'invite' : 'jid', inviteCode || jid);
        if (!data) throw Object.assign(new Error('Channel not found'), { statusCode: 404 });
        return {
          success: true,
          data: await buildNewsletterData(scoped, data, {}, { readModel, normalizeNewsletterMetadata }),
        };
      });
    } catch (error) {
      sendRouteError(res, error);
    }
  });

  router.post('/newsletters/participants', async (req, res) => {
    const scoped = getSessionRuntimeOrDeny(req, res, 'viewer', 'view_channels');
    if (!scoped) return;

    const jid = trimText(requestValue(req, 'jid'));
    if (!jid) return jsonError(res, 400, 'jid is required');

    try {
      const cachedData = await loadCachedNewsletterParticipants(scoped, req, jid);
      const cachedPayload = newsletterParticipantsPayload(cachedData);
      return respondCachedThenRefresh(req, res, scoped.sessionInfo.sessionId, 'newsletters:participants', async () => {
        try {
          await ensureLiveSession(scoped);
          let metadata = null;
          try {
            metadata = await scoped.session.getNewsletterMetadata('jid', jid);
          } catch {}
          const data = await buildNewsletterData(scoped, metadata, cachedData || { jid }, { readModel, normalizeNewsletterMetadata });
          return newsletterParticipantsPayload(data);
        } catch (error) {
          return cachedPayload;
        }
      }, {
        immediatePayload: cachedPayload,
      });
    } catch (error) {
      sendRouteError(res, error);
    }
  });

  router.post('/newsletters/create', async (req, res) => {
    const scoped = getSessionRuntimeOrDeny(req, res, 'participant', 'manage_channels');
    if (!scoped) return;

    const name = trimText(requestValue(req, 'name', 'subject'));
    const description = String(requestValue(req, 'description') || '');
    if (!name) return jsonError(res, 400, 'name is required');

    try {
      await ensureLiveSession(scoped);
      const metadata = await scoped.session.createNewsletter(name, description);
      invalidateNewsletterReadCaches(scoped.sessionInfo.sessionId);
      res.json({
        success: true,
        message: 'Channel created',
        data: await buildNewsletterData(scoped, metadata, {}, { readModel, normalizeNewsletterMetadata }),
      });
    } catch (error) {
      sendRouteError(res, error);
    }
  });

  router.post('/newsletters/update', async (req, res) => {
    const scoped = getSessionRuntimeOrDeny(req, res, 'participant', 'manage_channels');
    if (!scoped) return;

    const jid = trimText(requestValue(req, 'jid'));
    const name = trimText(requestValue(req, 'name', 'subject'));
    const description = String(requestValue(req, 'description') || '');
    const hasDescription = Object.prototype.hasOwnProperty.call(req.body || {}, 'description')
      || Object.prototype.hasOwnProperty.call(req.query || {}, 'description');
    const removePicture = parseBoolean(requestValue(req, 'remove', 'clear', 'delete', 'removePicture'));
    const imageBuffer = removePicture ? null : decodeBase64Buffer(requestValue(req, 'imageData', 'imageBase64', 'fileData'));
    const imageUrl = removePicture ? '' : trimText(requestValue(req, 'imageUrl'));
    const hasPicture = removePicture || !!imageBuffer || !!imageUrl;
    if (!jid) return jsonError(res, 400, 'jid is required');
    if (!name && !hasDescription && !hasPicture) {
      return jsonError(res, 400, 'Provide name, description, imageData, imageUrl, or remove');
    }

    try {
      await ensureLiveSession(scoped);
      if (name || hasDescription) {
        const updates = {};
        if (name) updates.name = name;
        if (hasDescription) updates.description = description;
        await scoped.session.updateNewsletter(jid, updates);
      }

      if (hasPicture) {
        if (removePicture) {
          await scoped.session.removeNewsletterPicture(jid);
        } else {
          const content = imageBuffer || { url: toHttpUrl(imageUrl, 'imageUrl') };
          await scoped.session.updateNewsletterPicture(jid, content);
        }
      }

      invalidateNewsletterReadCaches(scoped.sessionInfo.sessionId);
      res.json({
        success: true,
        message: 'Channel updated',
        data: {
          jid: normalizeContactJid(jid),
          ...(name ? { name } : {}),
          ...(hasDescription ? { description: trimText(description) } : {}),
          ...(hasPicture ? { picture: { removed: removePicture } } : {}),
        },
      });
    } catch (error) {
      sendRouteError(res, error);
    }
  });

  router.post('/newsletters/action', async (req, res) => {
    const action = normalizeNewsletterAction(requestValue(req, 'action', 'type', 'name'), trimText);
    if (!action) return jsonError(res, 400, 'Unsupported newsletter action');

    const capability = action === 'updates'
      ? 'view_channels'
      : ['owner', 'demote', 'delete'].includes(action)
        ? 'manage_channels'
        : 'follow_channels';
    const role = action === 'updates' ? 'viewer' : 'participant';
    const scoped = getSessionRuntimeOrDeny(req, res, role, capability);
    if (!scoped) return;

    const jid = trimText(requestValue(req, 'jid'));
    if (!jid) return jsonError(res, 400, 'jid is required');

    try {
      await ensureLiveSession(scoped);
      let data = { jid: normalizeContactJid(jid) };
      let message = 'Channel action completed';

      if (action === 'follow') {
        await scoped.session.followNewsletter(jid);
        message = 'Channel followed';
      } else if (action === 'unfollow') {
        await scoped.session.unfollowNewsletter(jid);
        message = 'Channel unfollowed';
      } else if (action === 'mute') {
        const mute = parseBoolean(requestValue(req, 'mute', 'value', 'enabled'));
        await scoped.session.setNewsletterMute(jid, mute);
        data = { ...data, mute };
        message = 'Channel notification setting updated';
      } else if (action === 'react') {
        const serverId = trimText(requestValue(req, 'serverId', 'messageServerId', 'messageId'));
        const reaction = trimText(requestValue(req, 'reaction', 'emoji'));
        if (!serverId) return jsonError(res, 400, 'serverId is required');
        await scoped.session.reactToNewsletterMessage(jid, serverId, reaction);
        data = { ...data, serverId, reaction: reaction || null };
        message = reaction ? 'Channel reaction updated' : 'Channel reaction removed';
      } else if (action === 'updates') {
        const result = await scoped.session.subscribeNewsletterUpdates(jid);
        data = { ...data, ...(result && typeof result === 'object' ? result : {}) };
        message = 'Channel live updates subscribed';
      } else if (action === 'owner') {
        const ownerJid = trimText(requestValue(req, 'ownerJid', 'newOwnerJid', 'userJid'));
        if (!ownerJid) return jsonError(res, 400, 'ownerJid is required');
        await scoped.session.changeNewsletterOwner(jid, ownerJid);
        data = { ...data, ownerJid: normalizeContactJid(ownerJid) };
        message = 'Channel owner updated';
      } else if (action === 'demote') {
        const userJid = trimText(requestValue(req, 'userJid', 'ownerJid'));
        if (!userJid) return jsonError(res, 400, 'userJid is required');
        await scoped.session.demoteNewsletterUser(jid, userJid);
        data = { ...data, userJid: normalizeContactJid(userJid) };
        message = 'Channel admin updated';
      } else if (action === 'delete') {
        await scoped.session.deleteNewsletter(jid);
        message = 'Channel deleted';
      }

      if (action !== 'updates') {
        invalidateNewsletterReadCaches(scoped.sessionInfo.sessionId);
      }
      res.json({ success: true, message, data });
    } catch (error) {
      sendRouteError(res, error);
    }
  });

  router.post('/newsletters/follow', async (req, res) => {
    const scoped = getSessionRuntimeOrDeny(req, res, 'participant', 'follow_channels');
    if (!scoped) return;

    const jid = trimText(requestValue(req, 'jid'));
    if (!jid) return jsonError(res, 400, 'jid is required');

    try {
      await ensureLiveSession(scoped);
      await scoped.session.followNewsletter(jid);
      invalidateNewsletterReadCaches(scoped.sessionInfo.sessionId);
      res.json({ success: true, message: 'Channel followed', data: { jid: normalizeContactJid(jid) } });
    } catch (error) {
      sendRouteError(res, error);
    }
  });

  router.post('/newsletters/unfollow', async (req, res) => {
    const scoped = getSessionRuntimeOrDeny(req, res, 'participant', 'follow_channels');
    if (!scoped) return;

    const jid = trimText(requestValue(req, 'jid'));
    if (!jid) return jsonError(res, 400, 'jid is required');

    try {
      await ensureLiveSession(scoped);
      await scoped.session.unfollowNewsletter(jid);
      invalidateNewsletterReadCaches(scoped.sessionInfo.sessionId);
      res.json({ success: true, message: 'Channel unfollowed', data: { jid: normalizeContactJid(jid) } });
    } catch (error) {
      sendRouteError(res, error);
    }
  });

  router.post('/newsletters/mute', async (req, res) => {
    const scoped = getSessionRuntimeOrDeny(req, res, 'participant', 'follow_channels');
    if (!scoped) return;

    const jid = trimText(requestValue(req, 'jid'));
    const mute = parseBoolean(req.body?.mute);
    if (!jid) return jsonError(res, 400, 'jid is required');

    try {
      await ensureLiveSession(scoped);
      await scoped.session.setNewsletterMute(jid, mute);
      invalidateNewsletterReadCaches(scoped.sessionInfo.sessionId);
      res.json({ success: true, message: 'Channel notification setting updated', data: { jid: normalizeContactJid(jid), mute } });
    } catch (error) {
      sendRouteError(res, error);
    }
  });

  router.post('/newsletters/name', async (req, res) => {
    const scoped = getSessionRuntimeOrDeny(req, res, 'participant', 'manage_channels');
    if (!scoped) return;

    const jid = trimText(requestValue(req, 'jid'));
    const name = trimText(requestValue(req, 'name', 'subject'));
    if (!jid) return jsonError(res, 400, 'jid is required');
    if (!name) return jsonError(res, 400, 'name is required');

    try {
      await ensureLiveSession(scoped);
      await scoped.session.updateNewsletterName(jid, name);
      invalidateNewsletterReadCaches(scoped.sessionInfo.sessionId);
      res.json({ success: true, message: 'Channel name updated', data: { jid: normalizeContactJid(jid), name } });
    } catch (error) {
      sendRouteError(res, error);
    }
  });

  router.post('/newsletters/description', async (req, res) => {
    const scoped = getSessionRuntimeOrDeny(req, res, 'participant', 'manage_channels');
    if (!scoped) return;

    const jid = trimText(requestValue(req, 'jid'));
    const description = String(requestValue(req, 'description') || '');
    if (!jid) return jsonError(res, 400, 'jid is required');

    try {
      await ensureLiveSession(scoped);
      await scoped.session.updateNewsletterDescription(jid, description);
      invalidateNewsletterReadCaches(scoped.sessionInfo.sessionId);
      res.json({
        success: true,
        message: 'Channel description updated',
        data: {
          jid: normalizeContactJid(jid),
          description: trimText(description),
        },
      });
    } catch (error) {
      sendRouteError(res, error);
    }
  });

  router.post('/newsletters/picture', async (req, res) => {
    const scoped = getSessionRuntimeOrDeny(req, res, 'participant', 'manage_channels');
    if (!scoped) return;

    const jid = trimText(requestValue(req, 'jid'));
    const remove = parseBoolean(requestValue(req, 'remove', 'clear', 'delete'));
    const imageBuffer = remove ? null : decodeBase64Buffer(requestValue(req, 'imageData', 'imageBase64', 'fileData'));
    if (!jid) return jsonError(res, 400, 'jid is required');

    try {
      await ensureLiveSession(scoped);
      if (remove) {
        await scoped.session.removeNewsletterPicture(jid);
        invalidateNewsletterReadCaches(scoped.sessionInfo.sessionId);
        return res.json({ success: true, message: 'Channel picture removed', data: { jid: normalizeContactJid(jid), removed: true } });
      }
      const content = imageBuffer || { url: toHttpUrl(requestValue(req, 'imageUrl'), 'imageUrl') };
      await scoped.session.updateNewsletterPicture(jid, content);
      invalidateNewsletterReadCaches(scoped.sessionInfo.sessionId);
      res.json({ success: true, message: 'Channel picture updated', data: { jid: normalizeContactJid(jid), removed: false } });
    } catch (error) {
      sendRouteError(res, error);
    }
  });

  router.post('/newsletters/react', async (req, res) => {
    const scoped = getSessionRuntimeOrDeny(req, res, 'participant', 'follow_channels');
    if (!scoped) return;

    const jid = trimText(requestValue(req, 'jid'));
    const serverId = trimText(requestValue(req, 'serverId', 'messageServerId', 'messageId'));
    const reaction = trimText(requestValue(req, 'reaction', 'emoji'));
    if (!jid) return jsonError(res, 400, 'jid is required');
    if (!serverId) return jsonError(res, 400, 'serverId is required');

    try {
      await ensureLiveSession(scoped);
      await scoped.session.reactToNewsletterMessage(jid, serverId, reaction);
      invalidateNewsletterReadCaches(scoped.sessionInfo.sessionId);
      res.json({
        success: true,
        message: reaction ? 'Channel reaction updated' : 'Channel reaction removed',
        data: {
          jid: normalizeContactJid(jid),
          serverId,
          reaction: reaction || null,
        },
      });
    } catch (error) {
      sendRouteError(res, error);
    }
  });

  router.post('/newsletters/history', async (req, res) => {
    const scoped = getSessionRuntimeOrDeny(req, res, 'viewer', 'view_channels');
    if (!scoped) return;

    const jid = trimText(requestValue(req, 'jid'));
    if (!jid) return jsonError(res, 400, 'jid is required');
    const limit = requestValue(req, 'count', 'limit');
    const cachedMessages = cachedNewsletterMessages(scoped, req, jid, limit);

    try {
      await withTimeout(
        () => ensureLiveSession(scoped, NEWSLETTER_HISTORY_LIVE_TIMEOUT_MS),
        NEWSLETTER_HISTORY_LIVE_TIMEOUT_MS + 1000,
        'Channel history reconnect'
      );
      const data = await withTimeout(
        () => (typeof scoped.session.fetchAndProjectNewsletterMessages === 'function'
          ? scoped.session.fetchAndProjectNewsletterMessages(jid, {
              count: limit,
              since: requestValue(req, 'since'),
              after: requestValue(req, 'after'),
            })
          : scoped.session.fetchNewsletterMessages(jid, {
              count: limit,
              since: requestValue(req, 'since'),
              after: requestValue(req, 'after'),
            }).then((result) => ({ result, messages: [], rawMessageCount: 0 }))),
        NEWSLETTER_HISTORY_LIVE_TIMEOUT_MS,
        'Channel history fetch'
      );
      const liveMessages = Array.isArray(data.messages) ? data.messages : [];
      res.json({
        success: true,
        data: {
          jid: normalizeContactJid(jid),
          result: data.result,
          messages: liveMessages.length ? liveMessages : cachedMessages,
          rawMessageCount: Number(data.rawMessageCount || 0) || 0,
          live: true,
        },
      });
    } catch (error) {
      res.json({
        success: true,
        message: error?.message || 'Channel history is temporarily unavailable',
        data: {
          jid: normalizeContactJid(jid),
          result: null,
          messages: cachedMessages,
          rawMessageCount: 0,
          live: false,
          warning: error?.message || 'Channel history is temporarily unavailable',
        },
      });
    }
  });

  router.post('/newsletters/updates', async (req, res) => {
    const scoped = getSessionRuntimeOrDeny(req, res, 'viewer', 'view_channels');
    if (!scoped) return;

    const jid = trimText(requestValue(req, 'jid'));
    if (!jid) return jsonError(res, 400, 'jid is required');

    try {
      await ensureLiveSession(scoped);
      const data = await scoped.session.subscribeNewsletterUpdates(jid);
      res.json({ success: true, message: 'Channel live updates subscribed', data: { jid: normalizeContactJid(jid), ...data } });
    } catch (error) {
      sendRouteError(res, error);
    }
  });

  router.post('/newsletters/owner', async (req, res) => {
    const scoped = getSessionRuntimeOrDeny(req, res, 'participant', 'manage_channels');
    if (!scoped) return;

    const jid = trimText(requestValue(req, 'jid'));
    const ownerJid = trimText(requestValue(req, 'ownerJid', 'newOwnerJid', 'userJid'));
    if (!jid) return jsonError(res, 400, 'jid is required');
    if (!ownerJid) return jsonError(res, 400, 'ownerJid is required');

    try {
      await ensureLiveSession(scoped);
      await scoped.session.changeNewsletterOwner(jid, ownerJid);
      invalidateNewsletterReadCaches(scoped.sessionInfo.sessionId);
      res.json({
        success: true,
        message: 'Channel owner updated',
        data: {
          jid: normalizeContactJid(jid),
          ownerJid: normalizeContactJid(ownerJid),
        },
      });
    } catch (error) {
      sendRouteError(res, error);
    }
  });

  router.post('/newsletters/demote', async (req, res) => {
    const scoped = getSessionRuntimeOrDeny(req, res, 'participant', 'manage_channels');
    if (!scoped) return;

    const jid = trimText(requestValue(req, 'jid'));
    const userJid = trimText(requestValue(req, 'userJid', 'ownerJid'));
    if (!jid) return jsonError(res, 400, 'jid is required');
    if (!userJid) return jsonError(res, 400, 'userJid is required');

    try {
      await ensureLiveSession(scoped);
      await scoped.session.demoteNewsletterUser(jid, userJid);
      invalidateNewsletterReadCaches(scoped.sessionInfo.sessionId);
      res.json({
        success: true,
        message: 'Channel admin updated',
        data: {
          jid: normalizeContactJid(jid),
          userJid: normalizeContactJid(userJid),
        },
      });
    } catch (error) {
      sendRouteError(res, error);
    }
  });

  router.post('/newsletters/delete', async (req, res) => {
    const scoped = getSessionRuntimeOrDeny(req, res, 'participant', 'manage_channels');
    if (!scoped) return;

    const jid = trimText(requestValue(req, 'jid'));
    if (!jid) return jsonError(res, 400, 'jid is required');

    try {
      await ensureLiveSession(scoped);
      await scoped.session.deleteNewsletter(jid);
      invalidateNewsletterReadCaches(scoped.sessionInfo.sessionId);
      res.json({ success: true, message: 'Channel deleted', data: { jid: normalizeContactJid(jid) } });
    } catch (error) {
      sendRouteError(res, error);
    }
  });
};
