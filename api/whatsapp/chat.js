const { isJidGroup } = require('@whiskeysockets/baileys');
const {
  identityBusinessProfileLabel,
  identityPhone,
  normalizeIdentityJid,
  pickIdentityDisplayName,
} = require('./identity');

module.exports = function registerChatRoutes(router, deps) {
  const {
    manager,
    getSessionInfoOrDeny,
    getSessionRuntimeOrDeny,
    requestValue,
    trimText,
    jsonError,
    sendRouteError,
    ensureSessionReady,
    readModel,
    normalizeGroupMetadata,
    normalizeNewsletterMetadata,
    parseBoolean,
    normalizeContactType,
    mergeContactsWithLocalState,
    normalizeChatAction,
    invalidateBlocklistReadCaches,
    invalidateGroupReadCaches,
    invalidateCommunityReadCaches,
  } = deps;

  function readRouteStatus(error) {
    const message = String(error?.message || '');
    if (/access denied/i.test(message)) return 403;
    if (/session data not found|session not found|not found/i.test(message)) return 404;
    return 500;
  }

  async function ensureLiveSession(scoped, timeoutMs = 20000) {
    await ensureSessionReady(scoped?.session, { timeoutMs });
  }

  async function tryEnsureHydrationSession(session, timeoutMs = 2500) {
    if (!session || typeof session !== 'object') return false;
    if (session.isConnected) return true;
    try {
      await ensureSessionReady(session, { timeoutMs });
    } catch {}
    return !!session.isConnected;
  }

  // Promise.race with a timeout that CLEARS its timer. A bare
  // `new Promise((resolve) => setTimeout(...))` racer leaks the timer for
  // its full delay after the race settles, pinning the event loop (up to
  // 20s per request) and delaying clean shutdowns.
  function raceWithTimeout(promise, timeoutMs) {
    let timer;
    const timeout = new Promise((resolve) => {
      timer = setTimeout(() => resolve(null), Math.max(0, Number(timeoutMs) || 0));
      if (typeof timer.unref === 'function') timer.unref();
    });
    return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
  }

  async function syncParticipatingIfMissing(sessionId, user, reason) {
    if (user?.magicMode) return false;
    // Cheap existence probe (was: full listGroups incl. participant fan-out —
    // 520ms on a real session — just to check whether any group exists).
    const existingGroups = typeof readModel?.hasProjectedGroups === 'function'
      ? readModel.hasProjectedGroups(sessionId)
      : (typeof readModel?.listGroups === 'function'
        ? readModel.listGroups({ sessionId, user }).length > 0
        : false);
    if (existingGroups) return false;

    const session = manager?.getSession?.(sessionId);
    if (!session || typeof session.syncParticipatingResources !== 'function') return false;
    if (!(await tryEnsureHydrationSession(session, 5000))) return false;

    await raceWithTimeout(session.syncParticipatingResources({ reason }), 20000);
    if (typeof invalidateGroupReadCaches === 'function') invalidateGroupReadCaches(sessionId);
    if (typeof invalidateCommunityReadCaches === 'function') invalidateCommunityReadCaches(sessionId);
    return true;
  }

  function chatListInput(req) {
    return {
      type: String(requestValue(req, 'type') || 'all'),
      search: String(requestValue(req, 'query', 'search') || ''),
      limit: Math.min(Math.max(parseInt(requestValue(req, 'limit'), 10) || 50, 1), 200),
      offset: Math.max(parseInt(requestValue(req, 'offset'), 10) || 0, 0),
    };
  }

  function hasWeakNewsletterIdentity(data) {
    const id = String(data?.id || '').trim();
    const name = String(data?.name || '').trim();
    if (!id) return true;
    if (!name) return true;
    if (name === id) return true;
    if (name === id.replace(/@.*/, '')) return true;
    if (name.toLowerCase() === 'channel') return true;
    return false;
  }

  function hasWeakDirectIdentity(data) {
    if (!data || data.isGroup || data.isNewsletter) return false;
    const id = String(data.id || '').trim();
    const name = String(data.name || '').trim();
    if (!id) return false;
    if (!name) return true;
    if (name === id) return true;
    if (name === id.replace(/@.*/, '')) return true;
    if (name.toLowerCase() === 'unknown') return true;
    if (/^\+?\d+$/.test(name) && id.endsWith('@lid')) return true;
    return false;
  }

  function hasWeakGroupIdentity(data) {
    if (!data?.isGroup) return false;
    const id = String(data.id || data.jid || '').trim();
    const name = String(data.name || data.subject || '').trim();
    if (!id || !isJidGroup(id)) return false;
    if (!name) return true;
    if (name === id || name === id.replace(/@.*/, '')) return true;
    if (name.toLowerCase() === 'group') return true;
    return false;
  }

  function directIdentityPhone(...values) {
    for (const value of values) {
      const text = String(value || '').trim();
      if (!text) continue;
      const digits = identityPhone(text);
      if (digits) return digits;
    }
    return '';
  }

  function isPhoneLikeDirectLabel(value) {
    return !pickIdentityDisplayName({ name: value });
  }

  function meaningfulDirectContactName(contact) {
    return pickIdentityDisplayName(contact);
  }

  function findDirectoryContact(sessionId, ...records) {
    try {
      const directory = readModel.getContactDirectoryForSession(sessionId);
      const jids = [];
      const phones = [];
      for (const record of records) {
        if (!record) continue;
        if (typeof record === 'string') {
          const normalized = normalizeIdentityJid(record);
          if (normalized) jids.push(normalized);
          const phone = directIdentityPhone(record);
          if (phone) phones.push(phone);
          continue;
        }
        [record.id, record.jid, record.lid, record.pnJid].forEach((value) => {
          const text = normalizeIdentityJid(value);
          if (text) jids.push(text);
        });
        const phone = directIdentityPhone(record.phone, record.phoneNumber, record.pn, record.pnJid, record.id, record.jid);
        if (phone) phones.push(phone);
      }
      for (const value of jids) {
        const contact = directory.byJid?.get(value);
        if (contact) return contact;
      }
      for (const value of phones) {
        const contact = directory.byPhone?.get(value);
        if (contact) return contact;
      }
    } catch {}
    return null;
  }

  async function hydrateWeakDirectChat(sessionId, data) {
    if (!hasWeakDirectIdentity(data)) return data;
    try {
      const session = manager?.getSession?.(sessionId);
      if (!session || typeof session.getContactProfile !== 'function') return data;
      if (!(await tryEnsureHydrationSession(session, 2500))) return data;
      const profile = await raceWithTimeout(
        session.getContactProfile(data.id || data.jid || '', 'image'),
        1200,
      );
      if (!profile) return data;
      const savedContact = findDirectoryContact(sessionId, data, profile, data.id || data.jid || '');
      const savedContactName = meaningfulDirectContactName(savedContact);
      const businessLabel = identityBusinessProfileLabel(profile?.businessProfile);
      const name = trimText(
        pickIdentityDisplayName([savedContact, data, profile])
        || savedContactName
        || profile?.phoneNumber
      );
      return {
        ...data,
        name: name || data.name,
        phone: data.phone || profile?.phoneNumber || null,
        verifiedName: data.verifiedName || profile?.verifiedName || null,
        about: data.about || profile?.about || '',
        profilePicture: data.profilePicture || profile?.profilePicture || profile?.profilePicUrl || null,
        profilePicUrl: data.profilePicUrl || profile?.profilePicUrl || profile?.profilePicture || null,
        isBusiness: !!(data.isBusiness || profile?.businessProfile),
        businessProfile: profile?.businessProfile || data.businessProfile || null,
      };
    } catch {
      return data;
    }
  }

  async function hydrateWeakGroupChat(sessionInfo, user, data) {
    if (!hasWeakGroupIdentity(data)) return data;
    try {
      const session = manager?.getSession?.(sessionInfo.sessionId);
      if (!session || typeof session.getGroupMetadata !== 'function') return data;
      if (!(await tryEnsureHydrationSession(session, 2500))) return data;
      const groupId = data.id || data.jid || '';
      const metadata = await raceWithTimeout(session.getGroupMetadata(groupId), 1500);
      if (!metadata) return data;
      try {
        if (typeof readModel.ingestLiveGroupMetadata === 'function') {
          readModel.ingestLiveGroupMetadata({ sessionId: sessionInfo.sessionId, metadata });
        }
      } catch {}
      const normalized = typeof normalizeGroupMetadata === 'function'
        ? normalizeGroupMetadata(sessionInfo, user, metadata)
        : null;
      const subject = trimText(normalized?.subject || normalized?.name || metadata?.subject);
      if (!subject || subject.includes('@')) return data;
      return {
        ...data,
        ...(normalized || {}),
        id: data.id || normalized?.id || groupId,
        name: subject,
        subject,
        isGroup: true,
        isNewsletter: false,
      };
    } catch {
      return data;
    }
  }

  async function hydrateWeakNewsletterChat(sessionId, data, resolvedMetadata = null) {
    if (!data?.isNewsletter || !hasWeakNewsletterIdentity(data)) return data;
    try {
      const session = manager?.getSession?.(sessionId);
      if (!session) return data;
      if (!resolvedMetadata && !(await tryEnsureHydrationSession(session, 2500))) return data;
      const resolved = resolvedMetadata || (
        session.getNewsletterMetadata
          ? await session.getNewsletterMetadata('jid', data.id || data.jid || '')
          : null
      );
      if (!resolved) return data;
      try {
        if (typeof session.upsertProjectedNewsletter === 'function') {
          session.upsertProjectedNewsletter(resolved, null, Date.now());
        }
      } catch {}
      return normalizeNewsletterMetadata(resolved, data, {
        observedParticipants: Array.isArray(data.participantsObserved) ? data.participantsObserved : [],
        adminCount: Number(data.adminCount || 0) || 0,
        viewerRole: data.viewerRole || null,
      });
    } catch {
      return data;
    }
  }

  async function sendChatList(req, res, mode = 'overview') {
    const sessionInfo = getSessionInfoOrDeny(req, res, 'viewer', 'read_messages');
    if (!sessionInfo) return;

    try {
      const input = chatListInput(req);
      const normalizedType = String(input.type || '').trim().toLowerCase();
      const mayNeedGroupRows = input.offset === 0
        && mode !== 'search'
        && (!input.search || !String(input.search).trim())
        && (!normalizedType || ['all', 'group', 'groups', 'community', 'communities'].includes(normalizedType));
      if (mayNeedGroupRows) {
        await syncParticipatingIfMissing(sessionInfo.sessionId, req.authUser, 'chats:list-missing-groups');
      }
      const data = readModel.listChats({
        sessionId: sessionInfo.sessionId,
        user: req.authUser,
        type: input.type,
        search: mode === 'search' ? input.search : '',
        limit: input.limit,
        offset: input.offset,
      });
      if (Array.isArray(data?.chats) && data.chats.some((chat) => chat?.isNewsletter && hasWeakNewsletterIdentity(chat))) {
        data.chats = await Promise.all(data.chats.map((chat) => hydrateWeakNewsletterChat(sessionInfo.sessionId, chat)));
      }
      res.json({ success: true, data });
    } catch (error) {
      jsonError(res, readRouteStatus(error), error.message);
    }
  }

  function sendChatLists(req, res) {
    const sessionInfo = getSessionInfoOrDeny(req, res, 'viewer', 'read_messages');
    if (!sessionInfo) return;
    try {
      const data = typeof readModel.listChatLists === 'function'
        ? readModel.listChatLists({ sessionId: sessionInfo.sessionId, user: req.authUser })
        : { lists: [], favoriteCount: 0 };
      res.json({ success: true, data });
    } catch (error) {
      jsonError(res, readRouteStatus(error), error.message);
    }
  }

  function sendContactList(req, res) {
    const sessionInfo = getSessionInfoOrDeny(req, res, 'viewer', 'view_contacts');
    if (!sessionInfo) return;
    if (req.authUser?.magicMode && req.authUser?.magicResourceId) {
      return jsonError(res, 403, 'Contacts are not available from this scoped magic link');
    }
    try {
      const search = String(requestValue(req, 'search') || '');
      const limit = Math.min(Math.max(parseInt(requestValue(req, 'limit'), 10) || 100, 1), 5000);
      const offset = Math.max(parseInt(requestValue(req, 'offset'), 10) || 0, 0);
      const showHidden = parseBoolean(requestValue(req, 'showHidden'));
      const contactType = normalizeContactType(requestValue(req, 'contactType'));
      const contacts = readModel.getAllContactsForSession(sessionInfo.sessionId);
      const data = mergeContactsWithLocalState(req, sessionInfo.sessionId, contacts, {
        search,
        showHidden,
        contactType,
        limit,
        offset,
      });
      res.json({ success: true, data });
    } catch (error) {
      jsonError(res, readRouteStatus(error), error.message);
    }
  }

  async function runChatAction(req, res, actionOverride = '') {
    const action = normalizeChatAction(actionOverride || requestValue(req, 'action', 'type', 'name'));
    const capability = action === 'clear' ? 'delete_messages' : 'send_messages';
    const scoped = getSessionRuntimeOrDeny(req, res, 'participant', capability);
    if (!scoped) return;

    const chatId = trimText(requestValue(req, 'chatId'));
    if (!action) return jsonError(res, 400, 'Unsupported chat action');
    if (!chatId) return jsonError(res, 400, 'chatId is required');

    try {
      await ensureLiveSession(scoped);
      let data = { chatId };
      let message = 'Chat action completed';

      if (action === 'archive') {
        const lastMessages = readModel.getChatActionAnchor({
          sessionId: scoped.sessionInfo.sessionId,
          user: req.authUser,
          chatId,
          limit: 6,
        });
        const archive = parseBoolean(requestValue(req, 'archive', 'value', 'enabled'));
        await scoped.session.archiveChat(chatId, archive, lastMessages);
        data = { chatId, archive };
        message = archive ? 'Chat archived' : 'Chat unarchived';
      } else if (action === 'pin') {
        const pin = parseBoolean(requestValue(req, 'pin', 'value', 'enabled'));
        await scoped.session.pinChat(chatId, pin);
        data = { chatId, pin };
        message = pin ? 'Chat pinned' : 'Chat unpinned';
      } else if (action === 'mute') {
        const duration = Number(requestValue(req, 'duration') || 0);
        // Reject garbage input instead of silently unmuting ("abc" -> NaN ->
        // muteUntil null). Mirrors the disappearing-branch validation.
        if (!Number.isFinite(duration) || duration < 0) {
          return jsonError(res, 400, 'duration must be a non-negative number');
        }
        const muteUntil = duration > 0 ? Date.now() + (duration * 1000) : null;
        await scoped.session.muteChat(chatId, muteUntil);
        data = { chatId, muteUntil };
        message = muteUntil ? 'Chat muted' : 'Chat unmuted';
      } else if (action === 'block') {
        const nextAction = trimText(requestValue(req, 'value', 'status', 'mode')).toLowerCase()
          || (parseBoolean(requestValue(req, 'blocked', 'enabled')) ? 'block' : 'unblock');
        if (!['block', 'unblock'].includes(nextAction)) return jsonError(res, 400, 'value must be block or unblock');
        await scoped.session.updateBlockStatus(chatId, nextAction);
        invalidateBlocklistReadCaches(scoped.sessionInfo.sessionId);
        data = { target: chatId, action: nextAction };
        message = nextAction === 'block' ? 'Contact blocked' : 'Contact unblocked';
      } else if (action === 'disappearing') {
        const duration = Number(requestValue(req, 'duration') || 0);
        if (!Number.isFinite(duration) || duration < 0) return jsonError(res, 400, 'duration must be a non-negative number');
        await scoped.session.setDisappearingMessages(chatId, duration);
        data = { chatId, duration };
        message = 'Disappearing message setting updated';
      } else if (action === 'clear') {
        const lastMessages = readModel.getChatActionAnchor({
          sessionId: scoped.sessionInfo.sessionId,
          user: req.authUser,
          chatId,
          limit: 6,
        });
        await scoped.session.clearChat(chatId, lastMessages);
        data = { chatId };
        message = 'Chat cleared';
      } else if (action === 'markRead' || action === 'markUnread') {
        const lastMessages = readModel.getChatActionAnchor({
          sessionId: scoped.sessionInfo.sessionId,
          user: req.authUser,
          chatId,
          limit: 6,
        });
        if (action === 'markRead') {
          await scoped.session.markChatRead(chatId, lastMessages);
          message = 'Chat marked as read';
        } else {
          await scoped.session.markChatUnread(chatId, lastMessages);
          message = 'Chat marked as unread';
        }
        data = { chatId };
      }

      return res.json({ success: true, message, data });
    } catch (error) {
      return sendRouteError(res, error);
    }
  }

  router.post('/chats/overview', async (req, res) => {
    await sendChatList(req, res, 'overview');
  });

  router.get('/chats', async (req, res) => {
    const input = chatListInput(req);
    await sendChatList(req, res, input.search ? 'search' : 'overview');
  });

  router.post('/chats/search', async (req, res) => {
    await sendChatList(req, res, 'search');
  });

  router.post('/chats/lists', sendChatLists);
  router.get('/chats/lists', sendChatLists);

  router.post('/chats', async (req, res) => {
    req.body = { ...(req.body || {}), type: req.body?.type || 'all' };
    await sendChatList(req, res, 'overview');
  });

  router.post('/contacts', sendContactList);
  router.get('/contacts', sendContactList);

  router.post('/chats/action', async (req, res) => {
    await runChatAction(req, res);
  });

  router.post('/chats/mark-read', async (req, res) => {
    await runChatAction(req, res, 'markRead');
  });

  router.post('/chats/mark-unread', async (req, res) => {
    await runChatAction(req, res, 'markUnread');
  });

  router.post('/chats/delete', async (req, res) => {
    await runChatAction(req, res, 'clear');
  });

  router.post('/chats/archive', async (req, res) => {
    await runChatAction(req, res, 'archive');
  });

  router.post('/chats/pin', async (req, res) => {
    await runChatAction(req, res, 'pin');
  });

  router.post('/chats/mute', async (req, res) => {
    await runChatAction(req, res, 'mute');
  });

  router.post('/chats/block', async (req, res) => {
    req.body = { ...(req.body || {}), chatId: req.body?.chatId || req.body?.phone };
    await runChatAction(req, res, req.body?.action || 'block');
  });

  router.post('/chats/disappearing', async (req, res) => {
    await runChatAction(req, res, 'disappearing');
  });

  router.post('/chats/presence-subscribe', async (req, res) => {
    const scoped = getSessionRuntimeOrDeny(req, res, 'participant', 'send_messages');
    if (!scoped) return;

    const chatId = String(req.body?.chatId || '').trim();
    if (!chatId) return jsonError(res, 400, 'chatId is required');

    try {
      await ensureLiveSession(scoped);
      await scoped.session.subscribePresence(chatId);
      res.json({ success: true, message: 'Presence subscription requested', data: { chatId } });
    } catch (error) {
      sendRouteError(res, error);
    }
  });

  router.post('/chats/presence-subscriptions', (req, res) => {
    const scoped = getSessionRuntimeOrDeny(req, res, 'participant', 'send_messages');
    if (!scoped) return;
    const subscriptions = scoped.session?.presenceSubscribedJids;
    const jids = [...(subscriptions && typeof subscriptions.keys === 'function' ? subscriptions.keys() : (subscriptions || []))];
    res.json({
      success: true,
      message: 'Presence subscriptions retrieved',
      data: {
        count: jids.length,
        limit: Number(process.env.PRESENCE_SUBSCRIBE_LIMIT || 50) || 50,
        jids,
      },
    });
  });

  router.post('/chats/presence', async (req, res) => {
    const scoped = getSessionRuntimeOrDeny(req, res, 'participant', 'send_messages');
    if (!scoped) return;

    const chatId = String(req.body?.chatId || '').trim();
    const presence = String(req.body?.presence || '').trim();
    if (!chatId) return jsonError(res, 400, 'chatId is required');
    if (!presence) return jsonError(res, 400, 'presence is required');

    try {
      await ensureLiveSession(scoped);
      await scoped.session.sendPresence(chatId, presence);
      res.json({ success: true, message: 'Presence updated', data: { chatId, presence } });
    } catch (error) {
      sendRouteError(res, error);
    }
  });

  router.post('/chats/info', async (req, res) => {
    const sessionInfo = getSessionInfoOrDeny(req, res, 'viewer', 'read_messages');
    if (!sessionInfo) return;
    const chatId = String(req.body?.chatId || '').trim();
    if (!chatId) return jsonError(res, 400, 'chatId is required');
    try {
      let data = readModel.getChatInfo({
        sessionId: sessionInfo.sessionId,
        user: req.authUser,
        chatId,
      });
      if (!data) return jsonError(res, 404, 'Chat not found');
      if (data.isNewsletter && hasWeakNewsletterIdentity(data)) {
        try {
          const session = manager?.getSession?.(sessionInfo.sessionId);
          const metadata = session?.getNewsletterMetadata
            ? session.getNewsletterMetadata('jid', data.id || chatId)
            : null;
          if (metadata && typeof metadata.then === 'function') {
            return metadata.then(async (resolved) => {
              const merged = resolved
                ? await hydrateWeakNewsletterChat(sessionInfo.sessionId, data, resolved)
                : data;
              res.json({ success: true, data: merged });
            }).catch(() => {
              res.json({ success: true, data });
            });
          }
        } catch {}
      }
      if (hasWeakGroupIdentity(data)) {
        data = await hydrateWeakGroupChat(sessionInfo, req.authUser, data);
      }
      if (hasWeakDirectIdentity(data)) {
        data = await hydrateWeakDirectChat(sessionInfo.sessionId, data);
      }
      res.json({ success: true, data });
    } catch (error) {
      jsonError(res, readRouteStatus(error), error.message);
    }
  });
};
