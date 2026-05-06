function _reactionSenderAliases(sender) {
  const raw = String(sender || '').trim();
  const aliases = new Set();
  if (raw) {
    aliases.add(raw);
    aliases.add(typeof _normalizeJid === 'function' ? _normalizeJid(raw) : raw.replace('@c.us', '@s.whatsapp.net'));
  }
  const phone = typeof _extractIdentityPhone === 'function'
    ? _extractIdentityPhone(raw)
    : (!raw.endsWith('@lid') && !raw.endsWith('@g.us') && !raw.endsWith('@newsletter') ? raw.replace(/@.*/, '').replace(/\D/g, '') : '');
  if (phone) {
    aliases.add(phone);
    aliases.add(`${phone}@s.whatsapp.net`);
  }
  return [...aliases].filter(Boolean);
}

function _areReactionSendersSame(a, b) {
  if (!a || !b) return false;
  const left = _reactionSenderAliases(a);
  const right = new Set(_reactionSenderAliases(b));
  return left.some((alias) => right.has(alias));
}

function _getOwnReactionSender() {
  const activeSession = (state.sessions || []).find((session) => session?.sessionId === state.activeSessionId) || null;
  const phone = String(activeSession?.phoneNumber || '').replace(/^\+/, '').replace(/\D/g, '');
  return phone ? `${phone}@s.whatsapp.net` : `self:${state.activeSessionId || 'active'}`;
}

function _getOwnReactionName() {
  const activeSession = (state.sessions || []).find((session) => session?.sessionId === state.activeSessionId) || null;
  return String(activeSession?.name || '').trim() || 'You';
}

const _reactionOwnerWarmupKeys = new Set();

function _isDirectReactionTarget(value) {
  const normalized = typeof _normalizeJid === 'function'
    ? _normalizeJid(String(value || '').trim())
    : String(value || '').trim().replace('@c.us', '@s.whatsapp.net');
  return !!(
    normalized
    && !normalized.startsWith('self:')
    && !normalized.endsWith('@g.us')
    && !normalized.endsWith('@newsletter')
    && !normalized.endsWith('@broadcast')
    && normalized !== 'status@broadcast'
  );
}

function _reactionOwnerSeed(entry = {}) {
  const sender = typeof _normalizeJid === 'function'
    ? _normalizeJid(String(entry?.sender || entry?.jid || entry?.id || '').trim())
    : String(entry?.sender || entry?.jid || entry?.id || '').trim().replace('@c.us', '@s.whatsapp.net');
  const phone = typeof _extractIdentityPhone === 'function'
    ? _extractIdentityPhone(entry?.phone, entry?.pn, entry?.phoneNumber, sender)
    : String(entry?.phone || entry?.pn || '').replace(/^\+/, '').replace(/\D/g, '');
  const target = _isDirectReactionTarget(sender)
    ? sender
    : (phone ? `${phone}@s.whatsapp.net` : '');
  const name = String(entry?.name || entry?.displayName || entry?.display_name || '').trim();
  const picture = entry?.profilePicture || entry?.profilePicUrl || entry?.profile_picture || null;
  return {
    ...entry,
    jid: target || sender,
    id: target || sender,
    phone,
    phoneNumber: phone,
    pn: phone,
    name,
    displayName: name,
    profilePicture: picture,
    profilePicUrl: picture,
  };
}

function _reactionOwnerIdentity(entry = {}) {
  if (entry?.fromMe) {
    return {
      jid: _getOwnReactionSender(),
      phone: typeof _extractIdentityPhone === 'function' ? _extractIdentityPhone(_getOwnReactionSender()) : '',
      name: 'You',
      profilePicture: entry?.profilePicture || entry?.profilePicUrl || null,
    };
  }
  const seed = _reactionOwnerSeed(entry);
  const identity = typeof getParticipantDisplayIdentity === 'function'
    ? getParticipantDisplayIdentity(seed)
    : null;
  const phone = identity?.phone || seed.phone || '';
  const pickReactionName = typeof pickMeaningfulDisplayName === 'function'
    ? pickMeaningfulDisplayName
    : (...values) => values.map((value) => String(value || '').trim()).find(Boolean) || '';
  const name = pickReactionName(
    identity?.name,
    typeof resolveContactDisplayName === 'function' ? resolveContactDisplayName(seed.jid || seed.phone || seed.sender || '') : '',
    seed.name,
    seed.displayName
  )
    || (phone ? `+${phone}` : 'Unknown');
  return {
    ...seed,
    ...(identity || {}),
    jid: identity?.jid || seed.jid || (phone ? `${phone}@s.whatsapp.net` : ''),
    phone,
    name,
    profilePicture: identity?.profilePicture || seed.profilePicture || seed.profilePicUrl || null,
    profilePicUrl: identity?.profilePicture || seed.profilePicture || seed.profilePicUrl || null,
  };
}

function _reactionOwnerDirectTarget(entry = {}, identity = null) {
  if (entry?.fromMe) return '';
  const owner = identity || _reactionOwnerIdentity(entry);
  const candidates = [
    owner?.phone ? `${owner.phone}@s.whatsapp.net` : '',
    entry?.phone ? `${entry.phone}@s.whatsapp.net` : '',
    entry?.sender,
    owner?.id,
    owner?.jid,
  ];
  for (const candidate of candidates) {
    const normalized = typeof _normalizeJid === 'function'
      ? _normalizeJid(String(candidate || '').trim())
      : String(candidate || '').trim().replace('@c.us', '@s.whatsapp.net');
    if (_isDirectReactionTarget(normalized)) return normalized;
  }
  return '';
}

function _queueReactionOwnerWarmup(entry = {}) {
  if (entry?.fromMe) return;
  if (typeof isPublicMagicLink === 'function' && isPublicMagicLink()) return;
  const identity = _reactionOwnerIdentity(entry);
  const target = _reactionOwnerDirectTarget(entry, identity);
  if (!target || !state.activeSessionId) return;
  const key = `${state.activeSessionId}:${target}`;
  if (_reactionOwnerWarmupKeys.has(key)) return;
  _reactionOwnerWarmupKeys.add(key);
  if (_reactionOwnerWarmupKeys.size > 500) _reactionOwnerWarmupKeys.clear();
  if (typeof queueDirectIdentityHydration === 'function') {
    queueDirectIdentityHydration(target, { sessionId: state.activeSessionId });
  }
  if (typeof fetchProfilePictureUrl === 'function' && !identity.profilePicture) {
    fetchProfilePictureUrl(target, { type: 'preview', sessionId: state.activeSessionId }).catch(() => {});
  }
}

function _openReactionOwnerChat(entry = {}, popup = null) {
  if (entry?.fromMe) return;
  if (typeof isPublicMagicLink === 'function' && isPublicMagicLink()) {
    if (typeof showToast === 'function') showToast('Contact details are hidden for public links');
    return;
  }
  const identity = _reactionOwnerIdentity(entry);
  const targetJid = _reactionOwnerDirectTarget(entry, identity);
  const phone = String(identity?.phone || '').replace(/^\+/, '').replace(/\D/g, '');
  if (!targetJid && !phone) return;
  const name = identity?.name || (phone ? `+${phone}` : 'Unknown');
  const target = typeof normalizeContactTarget === 'function'
    ? normalizeContactTarget({ ...identity, jid: targetJid || identity?.jid || '', phone, name })
    : { ...identity, jid: targetJid || identity?.jid || '', phone, name };
  const normalizedTarget = target?.jid || targetJid || (phone ? `${phone}@s.whatsapp.net` : '');
  if (typeof _mergeResolvedDirectChat === 'function') {
    _mergeResolvedDirectChat(normalizedTarget || phone, {
      ...target,
      jid: normalizedTarget,
      phone,
      pn: phone,
      name,
      profilePicture: identity?.profilePicture || identity?.profilePicUrl || target?.profilePicture || null,
    });
  }
  if (popup?.remove) popup.remove();
  if (typeof switchRailTab === 'function') switchRailTab('railChats');
  const directChat = typeof findDirectChatByTargets === 'function'
    ? findDirectChatByTargets(normalizedTarget, target?.phone, target?.pn, target?.lid, phone, targetJid)
    : (typeof findDirectChatByTarget === 'function' ? findDirectChatByTarget(normalizedTarget || phone || targetJid) : null);
  if (directChat?.id && typeof _navigateToChat === 'function') {
    if (name && (typeof isPhoneLikeLabel !== 'function' || !isPhoneLikeLabel(name))) directChat.name = name;
    if (phone) directChat.phone = phone;
    _navigateToChat(directChat.id);
    return;
  }
  if (phone && typeof openChatByPhone === 'function') {
    openChatByPhone(phone, name);
    return;
  }
  if (normalizedTarget && typeof openOrCreateChat === 'function') {
    openOrCreateChat(normalizedTarget, name);
  } else if (normalizedTarget && typeof _navigateToChat === 'function') {
    _navigateToChat(normalizedTarget);
  }
}

function applyReactionToState(messageId, emoji, sender, options = {}) {
  const msgId = String(messageId || '').trim();
  if (!msgId) return null;
  const senderJid = options.fromMe ? _getOwnReactionSender() : String(sender || '').trim();
  if (!senderJid) return null;
  if (!state.reactions[msgId]) state.reactions[msgId] = {};

  Object.keys(state.reactions[msgId]).forEach((existingEmoji) => {
    state.reactions[msgId][existingEmoji] = (state.reactions[msgId][existingEmoji] || [])
      .filter((entry) => !_areReactionSendersSame(entry?.sender || '', senderJid));
    if (!state.reactions[msgId][existingEmoji].length) delete state.reactions[msgId][existingEmoji];
  });

  const nextEmoji = String(emoji || '').trim();
  if (nextEmoji) {
    if (!state.reactions[msgId][nextEmoji]) state.reactions[msgId][nextEmoji] = [];
    const senderPhone = typeof _extractIdentityPhone === 'function' ? _extractIdentityPhone(senderJid) : '';
    state.reactions[msgId][nextEmoji].push({
      sender: senderJid,
      name: options.name || (options.fromMe ? _getOwnReactionName() : '') || (typeof resolveContactDisplayName === 'function' ? resolveContactDisplayName(senderJid) : '') || (senderPhone ? `+${senderPhone}` : 'Unknown'),
      ts: options.ts || Math.floor(Date.now() / 1000),
      fromMe: !!options.fromMe,
      profilePicture: options.profilePicture || options.profilePicUrl || null,
    });
    _queueReactionOwnerWarmup(state.reactions[msgId][nextEmoji][state.reactions[msgId][nextEmoji].length - 1]);
  }

  if (!Object.keys(state.reactions[msgId]).length) delete state.reactions[msgId];
  return state.reactions[msgId] || null;
}

function syncMessageReactionsFromLoadedMessages(messages = []) {
  const rows = Array.isArray(messages) ? messages : [];
  rows.slice().reverse().forEach((m) => {
    if (m.type !== 'reaction' || !m.content?.targetMessageId) return;
    applyReactionToState(m.content.targetMessageId, m.content.emoji || '', m.sender || '', {
      name: m.senderName || '',
      ts: Math.floor((m.timestamp || Date.now()) / 1000),
      fromMe: !!m.fromMe,
      profilePicture: m.senderProfilePicture || m.profilePicture || m.profilePicUrl || null,
    });
  });

  rows.forEach((m) => {
    const msgId = String(m?.id || m?.messageId || '').trim();
    if (!msgId || m.type === 'reaction' || !Array.isArray(m.reactions)) return;
    delete state.reactions[msgId];
    m.reactions.forEach((reaction) => {
      const emoji = reaction?.emoji || reaction?.text || reaction?.reaction?.text || (typeof reaction?.reaction === 'string' ? reaction.reaction : '') || '';
      const sender = reaction?.sender || reaction?.key?.participant || reaction?.key?.remoteJid || '';
      applyReactionToState(msgId, emoji, sender, {
        fromMe: !!reaction?.fromMe,
        name: reaction?.name || reaction?.senderName || '',
        ts: reaction?.ts || reaction?.timestamp || Math.floor(Date.now() / 1000),
        profilePicture: reaction?.profilePicture || reaction?.profilePicUrl || reaction?.senderProfilePicture || null,
      });
    });
  });
}

function _scheduleRowTimeMs(value) {
  const numeric = Number(value || 0);
  if (Number.isFinite(numeric) && numeric > 0) return numeric > 1e12 ? numeric : numeric * 1000;
  const parsed = Date.parse(String(value || ''));
  return Number.isFinite(parsed) ? parsed : 0;
}

function _sameScheduleChatId(a, b) {
  const normalize = (value) => {
    const raw = String(value || '').trim();
    return typeof _normalizeJid === 'function' ? _normalizeJid(raw) : raw.replace('@c.us', '@s.whatsapp.net');
  };
  return !!normalize(a) && normalize(a) === normalize(b);
}

function _scheduledRowToMessage(row, chatId, loadedMessages = []) {
  if (!row) return null;
  const id = row.id ?? row.scheduleId ?? row.scheduledId;
  if (id === undefined || id === null || id === '') return null;
  const status = String(row.status || 'pending').trim().toLowerCase() || 'pending';
  if (status === 'sent' || status === 'cancelled' || status === 'canceled') return null;
  const rowChatId = row.chatId || row.chat_id || '';
  if (!_sameScheduleChatId(rowChatId, chatId)) return null;
  const sendAt = _scheduleRowTimeMs(row.sendAt || row.send_at);
  const createdAt = _scheduleRowTimeMs(row.createdAt || row.created_at);
  const replyTo = String(row.replyTo || row.reply_to || '').trim();
  const quotedMessage = replyTo
    ? (loadedMessages || []).find((message) => String(message?.id || message?.messageId || '') === replyTo) || null
    : null;
  const mentionedJids = Array.isArray(row.mentionedJids)
    ? row.mentionedJids
    : Array.isArray(row.mentioned_jids)
      ? row.mentioned_jids
      : [];
  const text = String(row.message || '').trim() || (row.mediaUrl || row.media_url ? 'Scheduled media message' : '');
  return {
    id: `scheduled:${id}`,
    scheduledId: id,
    chatId: rowChatId || chatId,
    timestamp: sendAt || createdAt || Date.now(),
    fromMe: true,
    sender: null,
    senderName: 'You',
    type: 'scheduled',
    text,
    content: text,
    caption: null,
    mentions: mentionedJids,
    quotedMessage: quotedMessage ? {
      id: quotedMessage.id || quotedMessage.messageId || replyTo,
      text: quotedMessage.text || quotedMessage.content || quotedMessage.caption || '',
      caption: quotedMessage.caption || '',
      fromMe: !!quotedMessage.fromMe,
      senderName: quotedMessage.senderName || null,
      type: quotedMessage.type || 'text',
      thumbnail: quotedMessage.thumbnail || null,
      mediaUrl: quotedMessage.mediaUrl || null,
      filename: quotedMessage.filename || null,
      content: quotedMessage.content || null,
    } : (replyTo ? { id: replyTo, text: 'Scheduled reply', fromMe: false, type: 'text' } : null),
    ack: null,
    reactions: [],
    isScheduled: true,
    scheduleStatus: status,
    scheduledSendAt: sendAt || null,
    scheduledCreatedAt: createdAt || null,
    scheduledError: row.error || null,
    mediaUrl: row.mediaUrl || row.media_url || null,
  };
}

async function _loadScheduledMessagesForChat(sessionId, chatId, loadedMessages = [], signal = null) {
  if (!sessionId || !chatId || window.MAGIC_MODE) return [];
  try {
    const response = await apiFetch('/api/messages/scheduled?sessionId=' + encodeURIComponent(sessionId) + '&chatId=' + encodeURIComponent(chatId), {
      method: 'GET',
      signal,
    });
    const data = await response.json();
    if (!data?.success || !Array.isArray(data.data)) return [];
    return data.data
      .map((row) => _scheduledRowToMessage(row, chatId, loadedMessages))
      .filter(Boolean);
  } catch {
    return [];
  }
}

function _mergeScheduledMessages(messages = [], scheduled = []) {
  if (!Array.isArray(scheduled) || !scheduled.length) return messages;
  const byId = new Set((messages || []).map((message) => String(message?.id || message?.messageId || '')).filter(Boolean));
  return [...(messages || []), ...scheduled.filter((message) => !byId.has(String(message.id || '')))]
    .sort((a, b) => {
      const timeDelta = Number(b?.timestamp || 0) - Number(a?.timestamp || 0);
      if (timeDelta) return timeDelta;
      return String(b?.id || b?.messageId || '').localeCompare(String(a?.id || a?.messageId || ''));
    });
}

function upsertScheduledMessageInTimeline(row) {
  if (!state.activeChatId || !Array.isArray(state.messages)) return false;
  const baseMessages = state.messages.filter((message) => !message?.isScheduled);
  const scheduled = _scheduledRowToMessage(row, state.activeChatId, baseMessages);
  if (!scheduled) return false;
  const scheduleKey = String(scheduled.scheduledId || '').trim();
  state.messages = _mergeScheduledMessages(
    state.messages.filter((message) => {
      if (!message?.isScheduled) return true;
      return String(message.scheduledId || '').trim() !== scheduleKey && String(message.id || '') !== String(scheduled.id || '');
    }),
    [scheduled]
  );
  _msgEmptyTs = 0;
  if (_msgRenderWindow) _msgRenderWindow = Math.max(_msgRenderWindow, Math.min(state.messages.length, MESSAGE_RENDER_WINDOW_INITIAL));
  renderMessages();
  return true;
}

function removeScheduledMessageFromTimeline(scheduledId) {
  const scheduleKey = String(scheduledId || '').trim();
  if (!scheduleKey || !Array.isArray(state.messages)) return false;
  const next = state.messages.filter((message) => {
    if (!message?.isScheduled) return true;
    return String(message.scheduledId || '').trim() !== scheduleKey && String(message.id || '') !== `scheduled:${scheduleKey}`;
  });
  if (next.length === state.messages.length) return false;
  state.messages = next;
  _msgRenderWindow = Math.min(_msgRenderWindow || MESSAGE_RENDER_WINDOW_INITIAL, state.messages.length || 0);
  renderMessages();
  return true;
}

const _newsletterHistoryFetchAt = new Map();

async function _loadNewsletterHistoryInBackground(sessionId, chatId, token) {
  if (!sessionId || !chatId || !String(chatId).endsWith('@newsletter')) return;
  const requestKey = `${sessionId}:${chatId}`;
  const lastFetchAt = Number(_newsletterHistoryFetchAt.get(requestKey) || 0);
  if (Date.now() - lastFetchAt < 60_000) return;
  _newsletterHistoryFetchAt.set(requestKey, Date.now());
  try {
    const res = await apiFetch('/api/newsletters/history', {
      method: 'POST',
      disableBrowserCache: true,
      body: JSON.stringify({ sessionId, jid: chatId, count: 100 }),
    });
    if (
      token !== _msgLoadToken ||
      state.activeSessionId !== sessionId ||
      state.activeChatId !== chatId
    ) return;
    const data = await res.json().catch(() => ({}));
    if (!data?.success) return;
    if (data.data?.live === false) {
      _newsletterHistoryFetchAt.set(requestKey, Date.now() - 45_000);
      setTimeout(() => {
        if (
          token === _msgLoadToken &&
          state.activeSessionId === sessionId &&
          state.activeChatId === chatId
        ) {
          _loadNewsletterHistoryInBackground(sessionId, chatId, token);
        }
      }, 15_000);
    }
    const historyMessages = Array.isArray(data.data?.messages) ? data.data.messages : [];
    if (!historyMessages.length) return;
    syncMessageReactionsFromLoadedMessages(historyMessages);
    const existingIds = new Set((state.messages || []).map((message) => String(message?.id || message?.messageId || '')).filter(Boolean));
    const fresh = historyMessages
      .filter((message) => message?.type !== 'reaction')
      .filter((message) => {
        const id = String(message?.id || message?.messageId || '').trim();
        return id && !existingIds.has(id);
      });
    if (!fresh.length) return;
    state.messages = [...(state.messages || []), ...fresh]
      .sort((a, b) => {
        const timeDelta = Number(b?.timestamp || 0) - Number(a?.timestamp || 0);
        if (timeDelta) return timeDelta;
        return String(b?.id || b?.messageId || '').localeCompare(String(a?.id || a?.messageId || ''));
      });
    _msgRenderWindow = Math.min(
      state.messages.length,
      Math.max(_msgRenderWindow || 0, MESSAGE_RENDER_WINDOW_INITIAL)
    );
    _msgEmptyTs = state.messages.length ? 0 : _msgEmptyTs;
    renderMessages();
  } catch {
    _newsletterHistoryFetchAt.set(requestKey, Date.now() - 45_000);
  }
}

async function loadMessages() {
  // Ensure contact 360 view is hidden and normal chat UI is visible
  if (typeof _showMainChatView === 'function') _showMainChatView();
  if (typeof exitMultiSelectMode === 'function') exitMultiSelectMode();
  if (!state.activeSessionId || !state.activeChatId) {
    renderWelcomeState();
    return;
  }
  // Token-based cancellation: each call gets a token; if the token changes before an
  // await resolves, the response is stale and silently discarded.
  // Abort any previous in-flight fetch
  if (_msgAbortCtrl) { _msgAbortCtrl.abort(); }
  _msgAbortCtrl = new AbortController();
  const _signal = _msgAbortCtrl.signal;
  const _token = ++_msgLoadToken;
  // If the last load returned empty, throttle re-requests to 8s to avoid flooding
  if (state.messages.length === 0 && _msgEmptyTs && (Date.now() - _msgEmptyTs) < 8000) return;
  _msgLoading = true;
  _msgCursor = null;
  state.reactions = {};
  // Hide typing bubble and clear community bar when switching chats
  const _tbWrap = document.getElementById('typingBubbleWrap');
  if (_tbWrap) _tbWrap.classList.add('d-none');
  const _oldBar = document.getElementById('communityGroupBar');
  if (_oldBar) _oldBar.remove();
  // Reset online dot on chat switch â€” will be re-shown by presence.update if contact is online
  const _onlineDot = document.getElementById('chatHeaderOnlineDot');
  if (_onlineDot) _onlineDot.style.display = 'none';
  // Capture sessionId/chatId â€” used later to detect mid-fetch switching
  const _loadingForSession = state.activeSessionId;
  const _loadingForChat = state.activeChatId;
  // Show skeleton while messages load
  const msgContainer = document.getElementById('messageList');
  if (msgContainer) {
    msgContainer.innerHTML = '<div class="msg-loading-skeleton"><div class="msg-skel-row from-them"><div class="msg-skel-bubble"></div></div><div class="msg-skel-row from-me"><div class="msg-skel-bubble short"></div></div><div class="msg-skel-row from-them"><div class="msg-skel-bubble medium"></div></div><div class="msg-skel-row from-me"><div class="msg-skel-bubble"></div></div></div>';
  }
  const options = arguments[0] || {};
  const fetchLimit = Math.min(Math.max(Number(options?.limit) || 50, 1), 200);
  const renderAllLoaded = !!options?.renderAllLoaded;
  _msgRenderWindow = renderAllLoaded ? Math.max(state.messages.length || 0, fetchLimit) : MESSAGE_RENDER_WINDOW_INITIAL;
  try {
    const res = await apiFetch('/api/chats/messages', {
      method: 'POST',
      signal: _signal,
      body: JSON.stringify({
        sessionId: _loadingForSession,
        chatId: _loadingForChat,
        limit: fetchLimit,
      }),
    });
    // User switched chats while this fetch was in-flight â€” discard stale results
    if (
      _token !== _msgLoadToken ||
      state.activeSessionId !== _loadingForSession ||
      state.activeChatId !== _loadingForChat
    ) { _msgLoading = false; return; }
    const data = await res.json();
    if (!data.success) {
      setError(data.message || 'Failed to load messages');
      _msgLoading = false; return;
    }
    // Filter out system/protocol messages that should not appear in chat
    const HIDDEN_TYPES = new Set(['protocol', 'edit']);
    syncMessageReactionsFromLoadedMessages(data.data.messages || []);
    const loadedMsgs = (data.data.messages || []).filter(m => !HIDDEN_TYPES.has(m.type) && m.type !== 'reaction' && !_isHiddenTimelineProtocolMessage(m));
    const scheduledMsgs = await _loadScheduledMessagesForChat(_loadingForSession, _loadingForChat, loadedMsgs, _signal);
    const msgs = _mergeScheduledMessages(loadedMsgs, scheduledMsgs);
    // Final stale-check before committing to state
    if (
      _token !== _msgLoadToken ||
      state.activeSessionId !== _loadingForSession ||
      state.activeChatId !== _loadingForChat
    ) { _msgLoading = false; return; }
    state.messages = msgs;
    _msgRenderWindow = state.messages.length
      ? (renderAllLoaded ? state.messages.length : Math.min(state.messages.length, MESSAGE_RENDER_WINDOW_INITIAL))
      : 0;
    _msgLoading = false;
    if (state.messages.length === 0) {
      _msgEmptyTs = Date.now();
    } else {
      _msgEmptyTs = 0;
    }
    const chat = state.chats.find((c) => c.id === state.activeChatId)
      || (state.activeChatInfo?.id === state.activeChatId ? state.activeChatInfo : null)
      || (window._activeNewsletterThread?.id === state.activeChatId ? window._activeNewsletterThread : null);
    const chatSubtitle = document.getElementById('chatSubtitle');
    const identity = getChatIdentity(chat || state.activeChatId);
    updateChatHeader(chat || null);

    if (state.activeChatId && state.activeChatId.endsWith('@newsletter')) {
      chatSubtitle.textContent = 'Channel - read-only';
      chatSubtitle.style.color = '#8696a0';
    } else {
      if (chat?.isGroup) {
        const participants = chat.participantCount || chat.participants?.length || 0;
        const online = _groupOnlineCount[state.activeChatId] || 0;
        const communityMeta = state.communityMap?.[state.activeChatId] || null;
        chatSubtitle.textContent = communityMeta && typeof getCommunityHeaderSubtitle === 'function'
          ? getCommunityHeaderSubtitle(chat, communityMeta, online)
          : (online > 0
            ? `${participants} participants, ${online} online`
            : (participants ? `${participants} participants` : 'Group'));
        chatSubtitle.style.color = '';
      } else {
        const cached = _presenceCache[state.activeChatId];
        if (cached) {
          chatSubtitle.textContent = cached.text;
          chatSubtitle.style.color = cached.color;
        } else {
          chatSubtitle.textContent = identity.phone;
          chatSubtitle.style.color = '';
        }
      }
    }
    // Apply per-chat wallpaper
    if (typeof applyWallpaper === 'function') applyWallpaper(state.activeChatId);
    // Community group switcher bar â€” map may still be loading, render now then again after map ready
    _renderCommunityBar(state.activeChatId);
    if (typeof loadCommunityMap === 'function') {
      const chatIdSnapshot = state.activeChatId;
      const forceCommunityMap = typeof shouldForceCommunityMapRefreshForChat === 'function'
        ? shouldForceCommunityMapRefreshForChat(chatIdSnapshot)
        : !!chatIdSnapshot && !state.communityMap?.[chatIdSnapshot];
      loadCommunityMap(forceCommunityMap).then(() => {
        if (state.activeChatId !== chatIdSnapshot) return;
        if (typeof _refreshActiveCommunityUi === 'function') _refreshActiveCommunityUi(chatIdSnapshot);
        else _renderCommunityBar(chatIdSnapshot);
      }).catch(() => {});
    }

    renderMessages();
    updateInputEnabled();
    markChatRead();
    _loadCallMessagesInBackground(_loadingForSession, _loadingForChat, _token);
    _loadNewsletterHistoryInBackground(_loadingForSession, _loadingForChat, _token);
  } catch (err) {
    if (err?.name === 'AbortError') {
      _msgLoading = false;
      return;
    }
    _msgLoading = false;
    _msgEmptyTs = Date.now(); // throttle on error too
    const msgContainer = document.getElementById('messageList');
    if (msgContainer) {
      msgContainer.innerHTML = '<div class="empty-state" style="color:var(--text-2);font-size:14px;display:flex;align-items:center;justify-content:center;flex:1;height:100%;">Could not load messages. Try reopening the chat.</div>';
    }
  }
}

async function _loadCallMessagesInBackground(sessionId, chatId, token) {
  if (!sessionId || !chatId || chatId.endsWith('@g.us') || chatId.endsWith('@newsletter')) return;
  try {
    const callRes = await apiFetch('/api/calls/for-chat', {
      method: 'POST',
      body: JSON.stringify({ sessionId, chatId, limit: 50 }),
    });
    if (
      token !== _msgLoadToken ||
      state.activeSessionId !== sessionId ||
      state.activeChatId !== chatId
    ) return;
    const callData = await callRes.json();
    const calls = callData?.success ? (callData.data?.calls || []) : [];
    if (!calls.length) return;
    const existing = new Set((state.messages || []).map((msg) => msg.id || msg.messageId).filter(Boolean));
    const mergedCalls = calls.filter((call) => !existing.has(call.id || call.messageId));
    if (!mergedCalls.length) return;
    state.messages = [...state.messages, ...mergedCalls]
      .sort((a, b) => (a.timestamp || 0) - (b.timestamp || 0));
    _msgRenderWindow = Math.max(_msgRenderWindow || 0, Math.min(state.messages.length, MESSAGE_RENDER_WINDOW_INITIAL));
    renderMessages();
  } catch {}
}
function _captureMessageScrollAnchor() {
  const list = document.getElementById('messageList');
  if (!list) return () => {};
  const prevScrollTop = list.scrollTop || 0;
  const prevScrollHeight = list.scrollHeight || 0;
  if (_isMessageListNearBottom(prevScrollTop)) return () => {};
  return () => {
    requestAnimationFrame(() => {
      const currentList = document.getElementById('messageList');
      if (!currentList) return;
      const heightDelta = (currentList.scrollHeight || 0) - prevScrollHeight;
      if (heightDelta) currentList.scrollTop = prevScrollTop + heightDelta;
      updateScrollFab();
    });
  };
}

function _isMessageListNearBottom(scrollTop = 0) {
  return Math.abs(Number(scrollTop || 0)) < 80;
}

const WHATSAPP_SYSTEM_STUB_TYPE_BY_CODE = Object.freeze({
  0: 'UNKNOWN',
  1: 'REVOKE',
  2: 'CIPHERTEXT',
  3: 'FUTUREPROOF',
  4: 'NON_VERIFIED_TRANSITION',
  5: 'UNVERIFIED_TRANSITION',
  6: 'VERIFIED_TRANSITION',
  7: 'VERIFIED_LOW_UNKNOWN',
  8: 'VERIFIED_HIGH',
  9: 'VERIFIED_INITIAL_UNKNOWN',
  10: 'VERIFIED_INITIAL_LOW',
  11: 'VERIFIED_INITIAL_HIGH',
  12: 'VERIFIED_TRANSITION_ANY_TO_NONE',
  13: 'VERIFIED_TRANSITION_ANY_TO_HIGH',
  14: 'VERIFIED_TRANSITION_HIGH_TO_LOW',
  15: 'VERIFIED_TRANSITION_HIGH_TO_UNKNOWN',
  16: 'VERIFIED_TRANSITION_UNKNOWN_TO_LOW',
  17: 'VERIFIED_TRANSITION_LOW_TO_UNKNOWN',
  18: 'VERIFIED_TRANSITION_NONE_TO_LOW',
  19: 'VERIFIED_TRANSITION_NONE_TO_UNKNOWN',
  20: 'GROUP_CREATE',
  21: 'GROUP_CHANGE_SUBJECT',
  22: 'GROUP_CHANGE_ICON',
  23: 'GROUP_CHANGE_INVITE_LINK',
  24: 'GROUP_CHANGE_DESCRIPTION',
  25: 'GROUP_CHANGE_RESTRICT',
  26: 'GROUP_CHANGE_ANNOUNCE',
  27: 'GROUP_PARTICIPANT_ADD',
  28: 'GROUP_PARTICIPANT_REMOVE',
  29: 'GROUP_PARTICIPANT_PROMOTE',
  30: 'GROUP_PARTICIPANT_DEMOTE',
  31: 'GROUP_PARTICIPANT_INVITE',
  32: 'GROUP_PARTICIPANT_LEAVE',
  33: 'GROUP_PARTICIPANT_CHANGE_NUMBER',
  34: 'BROADCAST_CREATE',
  35: 'BROADCAST_ADD',
  36: 'BROADCAST_REMOVE',
  37: 'GENERIC_NOTIFICATION',
  38: 'E2E_IDENTITY_CHANGED',
  39: 'E2E_ENCRYPTED',
  40: 'CALL_MISSED_VOICE',
  41: 'CALL_MISSED_VIDEO',
  42: 'INDIVIDUAL_CHANGE_NUMBER',
  43: 'GROUP_DELETE',
  44: 'GROUP_ANNOUNCE_MODE_MESSAGE_BOUNCE',
  45: 'CALL_MISSED_GROUP_VOICE',
  46: 'CALL_MISSED_GROUP_VIDEO',
  47: 'PAYMENT_CIPHERTEXT',
  48: 'PAYMENT_FUTUREPROOF',
  49: 'PAYMENT_TRANSACTION_STATUS_UPDATE_FAILED',
  50: 'PAYMENT_TRANSACTION_STATUS_UPDATE_REFUNDED',
  51: 'PAYMENT_TRANSACTION_STATUS_UPDATE_REFUND_FAILED',
  52: 'PAYMENT_TRANSACTION_STATUS_RECEIVER_PENDING_SETUP',
  53: 'PAYMENT_TRANSACTION_STATUS_RECEIVER_SUCCESS_AFTER_HICCUP',
  54: 'PAYMENT_ACTION_ACCOUNT_SETUP_REMINDER',
  55: 'PAYMENT_ACTION_SEND_PAYMENT_REMINDER',
  56: 'PAYMENT_ACTION_SEND_PAYMENT_INVITATION',
  57: 'PAYMENT_ACTION_REQUEST_DECLINED',
  58: 'PAYMENT_ACTION_REQUEST_EXPIRED',
  59: 'PAYMENT_ACTION_REQUEST_CANCELLED',
  60: 'BIZ_VERIFIED_TRANSITION_TOP_TO_BOTTOM',
  61: 'BIZ_VERIFIED_TRANSITION_BOTTOM_TO_TOP',
  62: 'BIZ_INTRO_TOP',
  63: 'BIZ_INTRO_BOTTOM',
  64: 'BIZ_NAME_CHANGE',
  65: 'BIZ_MOVE_TO_CONSUMER_APP',
  66: 'BIZ_TWO_TIER_MIGRATION_TOP',
  67: 'BIZ_TWO_TIER_MIGRATION_BOTTOM',
  68: 'OVERSIZED',
  69: 'GROUP_CHANGE_NO_FREQUENTLY_FORWARDED',
  70: 'GROUP_V4_ADD_INVITE_SENT',
  71: 'GROUP_PARTICIPANT_ADD_REQUEST_JOIN',
  72: 'CHANGE_EPHEMERAL_SETTING',
  73: 'E2E_DEVICE_CHANGED',
  74: 'VIEWED_ONCE',
  75: 'E2E_ENCRYPTED_NOW',
  76: 'BLUE_MSG_BSP_FB_TO_BSP_PREMISE',
  77: 'BLUE_MSG_BSP_FB_TO_SELF_FB',
  78: 'BLUE_MSG_BSP_FB_TO_SELF_PREMISE',
  79: 'BLUE_MSG_BSP_FB_UNVERIFIED',
  80: 'BLUE_MSG_BSP_FB_UNVERIFIED_TO_SELF_PREMISE_VERIFIED',
  81: 'BLUE_MSG_BSP_FB_VERIFIED',
  82: 'BLUE_MSG_BSP_FB_VERIFIED_TO_SELF_PREMISE_UNVERIFIED',
  83: 'BLUE_MSG_BSP_PREMISE_TO_SELF_PREMISE',
  84: 'BLUE_MSG_BSP_PREMISE_UNVERIFIED',
  85: 'BLUE_MSG_BSP_PREMISE_UNVERIFIED_TO_SELF_PREMISE_VERIFIED',
  86: 'BLUE_MSG_BSP_PREMISE_VERIFIED',
  87: 'BLUE_MSG_BSP_PREMISE_VERIFIED_TO_SELF_PREMISE_UNVERIFIED',
  88: 'BLUE_MSG_CONSUMER_TO_BSP_FB_UNVERIFIED',
  89: 'BLUE_MSG_CONSUMER_TO_BSP_PREMISE_UNVERIFIED',
  90: 'BLUE_MSG_CONSUMER_TO_SELF_FB_UNVERIFIED',
  91: 'BLUE_MSG_CONSUMER_TO_SELF_PREMISE_UNVERIFIED',
  92: 'BLUE_MSG_SELF_FB_TO_BSP_PREMISE',
  93: 'BLUE_MSG_SELF_FB_TO_SELF_PREMISE',
  94: 'BLUE_MSG_SELF_FB_UNVERIFIED',
  95: 'BLUE_MSG_SELF_FB_UNVERIFIED_TO_SELF_PREMISE_VERIFIED',
  96: 'BLUE_MSG_SELF_FB_VERIFIED',
  97: 'BLUE_MSG_SELF_FB_VERIFIED_TO_SELF_PREMISE_UNVERIFIED',
  98: 'BLUE_MSG_SELF_PREMISE_TO_BSP_PREMISE',
  99: 'BLUE_MSG_SELF_PREMISE_UNVERIFIED',
  100: 'BLUE_MSG_SELF_PREMISE_VERIFIED',
  101: 'BLUE_MSG_TO_BSP_FB',
  102: 'BLUE_MSG_TO_CONSUMER',
  103: 'BLUE_MSG_TO_SELF_FB',
  104: 'BLUE_MSG_UNVERIFIED_TO_BSP_FB_VERIFIED',
  105: 'BLUE_MSG_UNVERIFIED_TO_BSP_PREMISE_VERIFIED',
  106: 'BLUE_MSG_UNVERIFIED_TO_SELF_FB_VERIFIED',
  107: 'BLUE_MSG_UNVERIFIED_TO_VERIFIED',
  108: 'BLUE_MSG_VERIFIED_TO_BSP_FB_UNVERIFIED',
  109: 'BLUE_MSG_VERIFIED_TO_BSP_PREMISE_UNVERIFIED',
  110: 'BLUE_MSG_VERIFIED_TO_SELF_FB_UNVERIFIED',
  111: 'BLUE_MSG_VERIFIED_TO_UNVERIFIED',
  112: 'BLUE_MSG_BSP_FB_UNVERIFIED_TO_BSP_PREMISE_VERIFIED',
  113: 'BLUE_MSG_BSP_FB_UNVERIFIED_TO_SELF_FB_VERIFIED',
  114: 'BLUE_MSG_BSP_FB_VERIFIED_TO_BSP_PREMISE_UNVERIFIED',
  115: 'BLUE_MSG_BSP_FB_VERIFIED_TO_SELF_FB_UNVERIFIED',
  116: 'BLUE_MSG_SELF_FB_UNVERIFIED_TO_BSP_PREMISE_VERIFIED',
  117: 'BLUE_MSG_SELF_FB_VERIFIED_TO_BSP_PREMISE_UNVERIFIED',
  118: 'E2E_IDENTITY_UNAVAILABLE',
  119: 'GROUP_CREATING',
  120: 'GROUP_CREATE_FAILED',
  121: 'GROUP_BOUNCED',
  122: 'BLOCK_CONTACT',
  123: 'EPHEMERAL_SETTING_NOT_APPLIED',
  124: 'SYNC_FAILED',
  125: 'SYNCING',
  126: 'BIZ_PRIVACY_MODE_INIT_FB',
  127: 'BIZ_PRIVACY_MODE_INIT_BSP',
  128: 'BIZ_PRIVACY_MODE_TO_FB',
  129: 'BIZ_PRIVACY_MODE_TO_BSP',
  130: 'DISAPPEARING_MODE',
  131: 'E2E_DEVICE_FETCH_FAILED',
  132: 'ADMIN_REVOKE',
  133: 'GROUP_INVITE_LINK_GROWTH_LOCKED',
  134: 'COMMUNITY_LINK_PARENT_GROUP',
  135: 'COMMUNITY_LINK_SIBLING_GROUP',
  136: 'COMMUNITY_LINK_SUB_GROUP',
  137: 'COMMUNITY_UNLINK_PARENT_GROUP',
  138: 'COMMUNITY_UNLINK_SIBLING_GROUP',
  139: 'COMMUNITY_UNLINK_SUB_GROUP',
  140: 'GROUP_PARTICIPANT_ACCEPT',
  141: 'GROUP_PARTICIPANT_LINKED_GROUP_JOIN',
  142: 'COMMUNITY_CREATE',
  143: 'EPHEMERAL_KEEP_IN_CHAT',
  144: 'GROUP_MEMBERSHIP_JOIN_APPROVAL_REQUEST',
  145: 'GROUP_MEMBERSHIP_JOIN_APPROVAL_MODE',
  146: 'INTEGRITY_UNLINK_PARENT_GROUP',
  147: 'COMMUNITY_PARTICIPANT_PROMOTE',
  148: 'COMMUNITY_PARTICIPANT_DEMOTE',
  149: 'COMMUNITY_PARENT_GROUP_DELETED',
  150: 'COMMUNITY_LINK_PARENT_GROUP_MEMBERSHIP_APPROVAL',
  151: 'GROUP_PARTICIPANT_JOINED_GROUP_AND_PARENT_GROUP',
  152: 'MASKED_THREAD_CREATED',
  153: 'MASKED_THREAD_UNMASKED',
  154: 'BIZ_CHAT_ASSIGNMENT',
  155: 'CHAT_PSA',
  156: 'CHAT_POLL_CREATION_MESSAGE',
  157: 'CAG_MASKED_THREAD_CREATED',
  158: 'COMMUNITY_PARENT_GROUP_SUBJECT_CHANGED',
  159: 'CAG_INVITE_AUTO_ADD',
  160: 'BIZ_CHAT_ASSIGNMENT_UNASSIGN',
  161: 'CAG_INVITE_AUTO_JOINED',
  162: 'SCHEDULED_CALL_START_MESSAGE',
  163: 'COMMUNITY_INVITE_RICH',
  164: 'COMMUNITY_INVITE_AUTO_ADD_RICH',
  165: 'SUB_GROUP_INVITE_RICH',
  166: 'SUB_GROUP_PARTICIPANT_ADD_RICH',
  167: 'COMMUNITY_LINK_PARENT_GROUP_RICH',
  168: 'COMMUNITY_PARTICIPANT_ADD_RICH',
  169: 'SILENCED_UNKNOWN_CALLER_AUDIO',
  170: 'SILENCED_UNKNOWN_CALLER_VIDEO',
  171: 'GROUP_MEMBER_ADD_MODE',
  172: 'GROUP_MEMBERSHIP_JOIN_APPROVAL_REQUEST_NON_ADMIN_ADD',
  173: 'COMMUNITY_CHANGE_DESCRIPTION',
  174: 'SENDER_INVITE',
  175: 'RECEIVER_INVITE',
  176: 'COMMUNITY_ALLOW_MEMBER_ADDED_GROUPS',
  177: 'PINNED_MESSAGE_IN_CHAT',
  178: 'PAYMENT_INVITE_SETUP_INVITER',
  179: 'PAYMENT_INVITE_SETUP_INVITEE_RECEIVE_ONLY',
  180: 'PAYMENT_INVITE_SETUP_INVITEE_SEND_AND_RECEIVE',
  181: 'LINKED_GROUP_CALL_START',
  182: 'REPORT_TO_ADMIN_ENABLED_STATUS',
  183: 'EMPTY_SUBGROUP_CREATE',
  184: 'SCHEDULED_CALL_CANCEL',
  185: 'SUBGROUP_ADMIN_TRIGGERED_AUTO_ADD_RICH',
  186: 'GROUP_CHANGE_RECENT_HISTORY_SHARING',
  187: 'PAID_MESSAGE_SERVER_CAMPAIGN_ID',
  188: 'GENERAL_CHAT_CREATE',
  189: 'GENERAL_CHAT_ADD',
  190: 'GENERAL_CHAT_AUTO_ADD_DISABLED',
  191: 'SUGGESTED_SUBGROUP_ANNOUNCE',
  192: 'BIZ_BOT_1P_MESSAGING_ENABLED',
  193: 'CHANGE_USERNAME',
  194: 'BIZ_COEX_PRIVACY_INIT_SELF',
  195: 'BIZ_COEX_PRIVACY_TRANSITION_SELF',
  196: 'SUPPORT_AI_EDUCATION',
  197: 'BIZ_BOT_3P_MESSAGING_ENABLED',
  198: 'REMINDER_SETUP_MESSAGE',
  199: 'REMINDER_SENT_MESSAGE',
  200: 'REMINDER_CANCEL_MESSAGE',
  201: 'BIZ_COEX_PRIVACY_INIT',
  202: 'BIZ_COEX_PRIVACY_TRANSITION',
  203: 'GROUP_DEACTIVATED',
  204: 'COMMUNITY_DEACTIVATE_SIBLING_GROUP',
  205: 'EVENT_UPDATED',
  206: 'EVENT_CANCELED',
  207: 'COMMUNITY_OWNER_UPDATED',
  208: 'COMMUNITY_SUB_GROUP_VISIBILITY_HIDDEN',
  209: 'CAPI_GROUP_NE2EE_SYSTEM_MESSAGE',
  210: 'STATUS_MENTION',
  211: 'USER_CONTROLS_SYSTEM_MESSAGE',
  212: 'SUPPORT_SYSTEM_MESSAGE',
  213: 'CHANGE_LID',
  214: 'BIZ_CUSTOMER_3PD_DATA_SHARING_OPT_IN_MESSAGE',
  215: 'BIZ_CUSTOMER_3PD_DATA_SHARING_OPT_OUT_MESSAGE',
  216: 'CHANGE_LIMIT_SHARING',
  217: 'GROUP_MEMBER_LINK_MODE',
  218: 'BIZ_AUTOMATICALLY_LABELED_CHAT_SYSTEM_MESSAGE',
  219: 'PHONE_NUMBER_HIDING_CHAT_DEPRECATED_MESSAGE',
  220: 'QUARANTINED_MESSAGE',
  221: 'GROUP_MEMBER_SHARE_GROUP_HISTORY_MODE',
});

const WHATSAPP_PROTOCOL_MESSAGE_TYPE_BY_CODE = Object.freeze({
  0: 'REVOKE',
  3: 'EPHEMERAL_SETTING',
  4: 'EPHEMERAL_SYNC_RESPONSE',
  5: 'HISTORY_SYNC_NOTIFICATION',
  6: 'APP_STATE_SYNC_KEY_SHARE',
  7: 'APP_STATE_SYNC_KEY_REQUEST',
  8: 'MSG_FANOUT_BACKFILL_REQUEST',
  9: 'INITIAL_SECURITY_NOTIFICATION_SETTING_SYNC',
  10: 'APP_STATE_FATAL_EXCEPTION_NOTIFICATION',
  11: 'SHARE_PHONE_NUMBER',
  14: 'MESSAGE_EDIT',
  16: 'PEER_DATA_OPERATION_REQUEST_MESSAGE',
  17: 'PEER_DATA_OPERATION_REQUEST_RESPONSE_MESSAGE',
  18: 'REQUEST_WELCOME_MESSAGE',
  19: 'BOT_FEEDBACK_MESSAGE',
  20: 'MEDIA_NOTIFY_MESSAGE',
  21: 'CLOUD_API_THREAD_CONTROL_NOTIFICATION',
  22: 'LID_MIGRATION_MAPPING_SYNC',
  23: 'REMINDER_MESSAGE',
  24: 'BOT_MEMU_ONBOARDING_MESSAGE',
  25: 'STATUS_MENTION_MESSAGE',
  26: 'STOP_GENERATION_MESSAGE',
  27: 'LIMIT_SHARING',
  28: 'AI_PSI_METADATA',
  29: 'AI_QUERY_FANOUT',
  30: 'GROUP_MEMBER_LABEL_CHANGE',
});

const TIMELINE_VISIBLE_PROTOCOL_MESSAGE_TYPES = new Set([
  'INITIAL_SECURITY_NOTIFICATION_SETTING_SYNC',
]);

function _normalizeSystemStubType(value) {
  const raw = String(value || '').trim();
  if (!raw) return '';
  if (/^\d+$/.test(raw)) return WHATSAPP_SYSTEM_STUB_TYPE_BY_CODE[Number(raw)] || raw;
  return raw.toUpperCase();
}

function _normalizeProtocolMessageType(value) {
  const raw = String(value || '').trim();
  if (!raw) return '';
  if (/^\d+$/.test(raw)) return WHATSAPP_PROTOCOL_MESSAGE_TYPE_BY_CODE[Number(raw)] || raw;
  return raw.toUpperCase();
}

function _humanizeSystemStubType(value, fallback = 'System message') {
  const type = _normalizeSystemStubType(value);
  if (!type || /^\d+$/.test(type)) return fallback;
  return type
    .replace(/^(BIZ|CAG|CAPI|E2E)_/g, '')
    .replace(/_/g, ' ')
    .toLowerCase()
    .replace(/\b\w/g, (char) => char.toUpperCase());
}

function _humanizeProtocolMessageType(value, fallback = 'System message') {
  const type = _normalizeProtocolMessageType(value);
  if (!type || /^\d+$/.test(type)) return fallback;
  return type
    .replace(/_/g, ' ')
    .toLowerCase()
    .replace(/\b\w/g, (char) => char.toUpperCase());
}

function _protocolMessageDetails(protocolType, message) {
  const protocol = message?.raw?.message?.protocolMessage || message?.content?.protocolMessage || {};
  const type = _normalizeProtocolMessageType(protocolType || protocol?.type);
  switch (type) {
    case 'HISTORY_SYNC_NOTIFICATION': {
      const notification = protocol.historySyncNotification || {};
      const details = [
        notification.syncType,
        notification.chunkOrder != null ? `chunk ${notification.chunkOrder}` : '',
        notification.progress != null ? `${notification.progress}%` : '',
        notification.peerDataRequestSessionId ? `request ${notification.peerDataRequestSessionId}` : '',
      ].map((item) => String(item || '').trim()).filter(Boolean);
      return details.length ? `History sync notification: ${details.join(', ')}` : 'History sync notification';
    }
    case 'APP_STATE_SYNC_KEY_SHARE': {
      const keys = protocol.appStateSyncKeyShare?.keys;
      return Array.isArray(keys)
        ? `App state sync key share: ${keys.length} ${keys.length === 1 ? 'key' : 'keys'}`
        : 'App state sync key share';
    }
    case 'INITIAL_SECURITY_NOTIFICATION_SETTING_SYNC': {
      const enabled = protocol.initialSecurityNotificationSettingSync?.securityNotificationEnabled;
      return enabled == null
        ? 'Security notification setting updated'
        : `Security notifications are ${enabled ? 'on' : 'off'}`;
    }
    case 'PEER_DATA_OPERATION_REQUEST_MESSAGE': {
      const requestType = protocol.peerDataOperationRequestMessage?.peerDataOperationRequestType;
      return requestType ? `Peer data operation request: ${requestType}` : 'Peer data operation request';
    }
    case 'PEER_DATA_OPERATION_REQUEST_RESPONSE_MESSAGE': {
      const response = protocol.peerDataOperationRequestResponseMessage || {};
      const details = [
        response.peerDataOperationRequestType,
        response.stanzaId ? `stanza ${response.stanzaId}` : '',
      ].map((item) => String(item || '').trim()).filter(Boolean);
      return details.length ? `Peer data operation response: ${details.join(', ')}` : 'Peer data operation response';
    }
    case 'APP_STATE_FATAL_EXCEPTION_NOTIFICATION':
      return 'App state fatal exception notification';
    case 'APP_STATE_SYNC_KEY_REQUEST':
      return 'App state sync key request';
    case 'EPHEMERAL_SYNC_RESPONSE':
      return 'Disappearing messages sync response';
    case 'MSG_FANOUT_BACKFILL_REQUEST':
      return 'Message fanout backfill request';
    case 'REQUEST_WELCOME_MESSAGE':
      return 'Welcome message request';
    case 'BOT_FEEDBACK_MESSAGE':
      return 'Bot feedback message';
    case 'MEDIA_NOTIFY_MESSAGE':
      return 'Media notification';
    case 'CLOUD_API_THREAD_CONTROL_NOTIFICATION':
      return 'Cloud API thread control notification';
    case 'LID_MIGRATION_MAPPING_SYNC':
      return 'LID migration mapping sync';
    case 'REMINDER_MESSAGE':
      return 'Reminder message';
    case 'BOT_MEMU_ONBOARDING_MESSAGE':
      return 'Bot menu onboarding message';
    case 'STATUS_MENTION_MESSAGE':
      return 'Status mention message';
    case 'STOP_GENERATION_MESSAGE':
      return 'Stop generation message';
    case 'AI_PSI_METADATA':
      return 'AI PSI metadata';
    case 'AI_QUERY_FANOUT':
      return 'AI query fanout';
    case 'GROUP_MEMBER_LABEL_CHANGE':
      return 'Group member label change';
    default:
      return _humanizeProtocolMessageType(type, message?.text || 'System message');
  }
}

function _isHiddenTimelineProtocolMessage(message) {
  const protocolType = _normalizeProtocolMessageType(message?.content?.protocolType || message?.raw?.message?.protocolMessage?.type);
  return !!protocolType && !TIMELINE_VISIBLE_PROTOCOL_MESSAGE_TYPES.has(protocolType);
}

function _looksLikeSystemActorValue(value) {
  const text = String(value || '').trim();
  if (!text) return false;
  if (text.includes('@')) return true;
  const digits = text.replace(/^\+/, '').replace(/\D/g, '');
  return digits.length >= 6 && digits.length === text.replace(/^\+/, '').replace(/\s/g, '').length;
}

function _looksLikeSystemActorObject(value) {
  if (!value || typeof value !== 'object') return false;
  const rawJid = value.jid || value.id || value.participant || value.user || value.lid;
  const phone = value.phone || value.pn || value.phoneNumber;
  if (_looksLikeSystemActorValue(rawJid) || _looksLikeSystemActorValue(phone)) return true;
  const name = window.WhatsApiIdentity?.pickDisplayName
    ? window.WhatsApiIdentity.pickDisplayName(value)
    : _meaningfulSystemActorName(value.displayName || value.name || value.verifiedName || value.pushName || value.shortName || value.notify);
  return !!name;
}

function _systemTextParam(value) {
  if (value == null) return '';
  if (typeof value === 'string' || typeof value === 'number') return String(value).trim();
  if (typeof value === 'object') {
    return String(
      value.text || value.name || value.subject || value.title || value.description || value.groupName || value.id || value.jid || ''
    ).trim();
  }
  return '';
}

function _meaningfulSystemActorName(value) {
  const text = String(value || '').trim();
  if (!text) return '';
  if (text.includes('@')) return '';
  if (typeof isWeakIdentityLabel === 'function' ? isWeakIdentityLabel(text) : /^(unknown|member|someone|somebody|other business|other bussiness|null|undefined)$/i.test(text)) return '';
  if (typeof isPhoneLikeLabel === 'function' && isPhoneLikeLabel(text)) return '';
  return text;
}

function _systemActorParams(values) {
  return (Array.isArray(values) ? values : [values]).filter((value) => {
    if (value && typeof value === 'object') return _looksLikeSystemActorObject(value);
    return _looksLikeSystemActorValue(value);
  });
}

function _normalizeSystemActor(value) {
  if (!value) return null;
  if (typeof value === 'object') {
    const rawJid = String(value.jid || value.id || value.participant || value.user || value.lid || '').trim();
    const phone = typeof _extractIdentityPhone === 'function'
      ? _extractIdentityPhone(value.phone, value.pn, value.phoneNumber, rawJid)
      : String(value.phone || value.pn || value.phoneNumber || rawJid).replace(/@.*/, '').replace(/^\+/, '').replace(/\D/g, '');
    if (!rawJid && phone && phone.length < 6) return null;
    const jid = rawJid
      ? (rawJid.includes('@') ? rawJid.replace('@c.us', '@s.whatsapp.net') : (phone ? `${phone}@s.whatsapp.net` : ''))
      : (phone ? `${phone}@s.whatsapp.net` : '');
    const primaryName = _meaningfulSystemActorName(value.displayName || value.display_name || value.name);
    const verifiedName = _meaningfulSystemActorName(value.verifiedName || value.verified_name);
    const notifyName = _meaningfulSystemActorName(value.pushName || value.push_name || value.shortName || value.short_name || value.notify_name || value.notify);
    const marker = typeof formatSecondaryIdentityDisplayName === 'function' ? formatSecondaryIdentityDisplayName : (typeof formatBusinessDisplayName === 'function' ? formatBusinessDisplayName : null);
    const name = primaryName
      || (verifiedName ? (marker ? marker(verifiedName) : `~${verifiedName}`) : '')
      || (notifyName ? (marker ? marker(notifyName) : `~${notifyName}`) : '');
    return jid || phone || name ? { jid: jid || null, phone: phone || null, name: name || null } : null;
  }
  const raw = String(value).trim();
  if (!raw) return null;
  if (raw.includes('@')) {
    const jid = raw.replace('@c.us', '@s.whatsapp.net');
    const phone = typeof _extractIdentityPhone === 'function' ? _extractIdentityPhone(jid) : (jid.endsWith('@g.us') || jid.endsWith('@lid') ? null : jid.replace(/@.*/, ''));
    return { jid, phone };
  }
  const phone = raw.replace(/^\+/, '').replace(/\D/g, '');
  if (phone.length < 6) return null;
  return phone ? { jid: `${phone}@s.whatsapp.net`, phone } : null;
}

function _renderSystemActorHtml(value, fallback = 'A participant') {
  const actor = _normalizeSystemActor(value);
  if (!actor) return escapeHtml(fallback);
  const actorJid = String(actor.jid || '').trim();
  const actorIdentityFallback = actor.phone ? `+${actor.phone}` : fallback;
  const participant = actor.jid && typeof resolveActiveParticipant === 'function'
    ? resolveActiveParticipant(actor.jid)
    : null;
  const participantIdentity = participant && typeof getParticipantDisplayIdentity === 'function'
    ? getParticipantDisplayIdentity(participant)
    : null;
  const participantName = _meaningfulSystemActorName(participantIdentity?.name);
  const contactName = _meaningfulSystemActorName(resolveContactDisplayName(actor.jid || actor.phone || fallback))
    || (actor.phone ? _meaningfulSystemActorName(resolveContactDisplayName(actor.phone)) : '');
  const label = actor.name || participantName || contactName || actorIdentityFallback;
  const publicIdentityObfuscated = typeof isPublicMagicLink === 'function' && isPublicMagicLink();
  const displayLabel = publicIdentityObfuscated && typeof obfuscatePublicIdentityText === 'function'
    ? obfuscatePublicIdentityText(label)
    : label;
  if (
    !publicIdentityObfuscated
    &&
    label
    && label !== fallback
    && typeof _upsertResolvedContact === 'function'
  ) {
    _upsertResolvedContact({
      jid: actor.jid || '',
      id: actor.jid || actor.phone || '',
      phone: actor.phone || '',
      name: label,
      displayName: label,
    });
  }
  return `<span class="system-contact-link" data-jid="${escapeHtml(publicIdentityObfuscated ? '' : (actor.jid || ''))}" data-phone="${escapeHtml(publicIdentityObfuscated ? '' : (actor.phone || ''))}" style="color:#00a884;cursor:${publicIdentityObfuscated ? 'default' : 'pointer'};text-decoration:none;">${escapeHtml(displayLabel)}</span>`;
}

function _renderSystemActorOrFallbackHtml(value, fallback = 'A participant') {
  const actor = _normalizeSystemActor(value);
  return actor ? _renderSystemActorHtml(actor, fallback) : escapeHtml(fallback);
}

function _renderSystemActorListHtml(values, fallback = 'a participant') {
  const list = _systemActorParams(values)
    .map((value) => _normalizeSystemActor(value))
    .filter(Boolean);
  if (!list.length) return escapeHtml(fallback);
  const rendered = list.map((entry) => _renderSystemActorHtml(entry, fallback));
  if (rendered.length === 1) return rendered[0];
  if (rendered.length === 2) return `${rendered[0]} and ${rendered[1]}`;
  return `${rendered.slice(0, -1).join(', ')}, and ${rendered[rendered.length - 1]}`;
}

function _renderNumberChangeSystemHtml(stubType, params, actorSource, actorHtml) {
  const type = _normalizeSystemStubType(stubType);
  const firstActor = _normalizeSystemActor(params[0]);
  const secondActor = _normalizeSystemActor(params[1]);
  const sourceActor = _normalizeSystemActor(actorSource);
  const oldActor = firstActor || sourceActor;
  const newActor = type === 'INDIVIDUAL_CHANGE_NUMBER'
    ? (secondActor || sourceActor)
    : (sourceActor || secondActor);
  if (!oldActor) return `${actorHtml} changed their phone number`;
  const oldHtml = _renderSystemActorHtml(oldActor, 'A participant');
  const newHtml = newActor ? _renderSystemActorHtml(newActor, 'new number') : '';
  return `${oldHtml} changed their phone number${newHtml ? ` to ${newHtml}` : ''}`;
}

function _getSystemMessageIcon(stubType, text) {
  const type = _normalizeSystemStubType(stubType);
  if (type.includes('CHANGE_NUMBER')) return 'bi-telephone';
  if (type.includes('PROMOTE') || type.includes('DEMOTE')) return 'bi-shield';
  if (type.includes('ADD') || type.includes('INVITE') || type.includes('APPROVAL')) return 'bi-person-plus';
  if (type.includes('REMOVE') || type.includes('LEAVE')) return 'bi-person-dash';
  if (type.includes('SUBJECT') || type.includes('DESCRIPTION') || type.includes('USERNAME') || type.includes('LID')) return 'bi-pencil';
  if (type.includes('ICON')) return 'bi-image';
  if (type.includes('CALL')) return 'bi-telephone';
  if (type.includes('PINNED')) return 'bi-pin-angle';
  if (type.includes('PAYMENT')) return 'bi-credit-card';
  if (type.includes('E2E') || type.includes('VERIFIED')) return 'bi-lock';
  if (type.includes('RESTRICT') || type.includes('ANNOUNCE')) return 'bi-sliders';
  const lower = String(text || '').toLowerCase();
  if (lower.includes('joined') || lower.includes('added')) return 'bi-person-plus';
  if (lower.includes('left') || lower.includes('removed')) return 'bi-person-dash';
  if (lower.includes('call')) return 'bi-telephone';
  return 'bi-info-circle';
}

function _renderSystemMessageHtml(message) {
  const content = message?.content || {};
  const rawStubType = content.stubType || message?.raw?.messageStubTypeName || message?.raw?.messageStubType;
  const protocolType = _normalizeProtocolMessageType(content.protocolType || message?.raw?.message?.protocolMessage?.type);
  const stubType = _normalizeSystemStubType(rawStubType || (protocolType ? '' : message?.text));
  const params = Array.isArray(content.parameters) ? content.parameters : [];
  const actorSource = {
    jid: message?.sender,
    phone: message?.senderPhone,
    name: message?.senderName,
  };
  if (!stubType && protocolType) return escapeHtml(_protocolMessageDetails(protocolType, message));
  const actorParams = _systemActorParams(params);
  const actorKey = _normalizeSystemActor(message?.sender)?.jid || '';
  const firstTargetKey = _normalizeSystemActor(actorParams[0])?.jid || '';
  const actorHtml = message?.fromMe ? 'You' : _renderSystemActorOrFallbackHtml(actorSource, 'A participant');
  const adminActorHtml = message?.fromMe ? 'You' : _renderSystemActorOrFallbackHtml(actorSource, 'A group admin');
  const targetsHtml = _renderSystemActorListHtml(actorParams, 'a participant');
  const firstParam = params[0];
  const firstParamText = _systemTextParam(firstParam);
  const actorOrTargetHtml = actorParams.length ? targetsHtml : actorHtml;

  switch (stubType) {
    case 'UNKNOWN':
      return escapeHtml(message?.text || 'System message');
    case 'REVOKE':
    case 'ADMIN_REVOKE':
      return `${actorHtml} deleted a message`;
    case 'CIPHERTEXT':
    case 'FUTUREPROOF':
    case 'OVERSIZED':
      return 'This message is not available on this device';
    case 'GROUP_CREATE':
      return `${actorHtml} created the group${firstParamText ? ` <strong>${escapeHtml(firstParamText)}</strong>` : ''}`;
    case 'GROUP_CREATING':
      return `${actorHtml} is creating this group`;
    case 'GROUP_CREATE_FAILED':
      return 'Could not create this group';
    case 'GROUP_BOUNCED':
      return 'You were removed from this group';
    case 'GROUP_DELETE':
    case 'GROUP_DEACTIVATED':
      return `${actorHtml} deleted this group`;
    case 'GROUP_PARTICIPANT_ACCEPT':
      return `${actorOrTargetHtml} joined the group`;
    case 'GROUP_PARTICIPANT_LINKED_GROUP_JOIN':
      return `${actorOrTargetHtml} joined from community`;
    case 'GROUP_PARTICIPANT_JOINED_GROUP_AND_PARENT_GROUP':
      return `${actorOrTargetHtml} joined this group and the parent community`;
    case 'GROUP_PARTICIPANT_ADD':
    case 'GROUP_PARTICIPANT_INVITE':
    case 'GROUP_PARTICIPANT_ADD_REQUEST_JOIN':
    case 'SUB_GROUP_PARTICIPANT_ADD_RICH':
    case 'SUBGROUP_ADMIN_TRIGGERED_AUTO_ADD_RICH':
    case 'GENERAL_CHAT_ADD':
      return actorParams.length && !actorKey
        ? `${targetsHtml} joined the group`
        : actorParams.length === 1 && actorKey && actorKey === firstTargetKey
        ? `${targetsHtml} joined the group`
        : `${adminActorHtml} added ${targetsHtml}`;
    case 'GROUP_PARTICIPANT_REMOVE':
      return actorParams.length === 1 && actorKey && actorKey === firstTargetKey
        ? `${targetsHtml} left the group`
        : `${adminActorHtml} removed ${targetsHtml}`;
    case 'GROUP_PARTICIPANT_LEAVE':
      return `${targetsHtml} left the group`;
    case 'GROUP_PARTICIPANT_PROMOTE':
      return `${adminActorHtml} made ${targetsHtml} an admin`;
    case 'GROUP_PARTICIPANT_DEMOTE':
      return `${adminActorHtml} removed ${targetsHtml} as admin`;
    case 'GROUP_PARTICIPANT_CHANGE_NUMBER':
    case 'INDIVIDUAL_CHANGE_NUMBER':
      return _renderNumberChangeSystemHtml(stubType, params, actorSource, actorHtml);
    case 'CHANGE_LID':
      return `${actorOrTargetHtml} changed their phone number`;
    case 'GROUP_CHANGE_SUBJECT':
      return `${actorHtml} changed the group name to <strong>${escapeHtml(firstParamText || 'Untitled group')}</strong>`;
    case 'GROUP_CHANGE_DESCRIPTION':
      return `${actorHtml} changed the group description`;
    case 'COMMUNITY_CHANGE_DESCRIPTION':
      return `${actorHtml} changed the community description`;
    case 'GROUP_CHANGE_ANNOUNCE':
      return `${actorHtml} changed this group so ${firstParamText === 'on' ? 'only admins can send messages' : 'all members can send messages'}`;
    case 'GROUP_CHANGE_RESTRICT':
      return `${actorHtml} changed this group so ${firstParamText === 'on' ? 'only admins can edit group info' : 'all members can edit group info'}`;
    case 'GROUP_CHANGE_INVITE_LINK':
      return `${actorHtml} reset the invite link`;
    case 'GROUP_CHANGE_ICON':
      return `${actorHtml} changed the group icon`;
    case 'GROUP_CHANGE_NO_FREQUENTLY_FORWARDED':
      return `${actorHtml} changed whether frequently forwarded messages are allowed`;
    case 'GROUP_CHANGE_RECENT_HISTORY_SHARING':
      return `${actorHtml} changed recent history sharing`;
    case 'GROUP_MEMBER_ADD_MODE':
      return `${actorHtml} updated who can add members`;
    case 'GROUP_MEMBER_LINK_MODE':
      return `${actorHtml} updated group invite link settings`;
    case 'GROUP_MEMBER_SHARE_GROUP_HISTORY_MODE':
      return `${actorHtml} updated who can share group history`;
    case 'GROUP_MEMBERSHIP_JOIN_APPROVAL_MODE':
      return `${actorHtml} turned join approval ${firstParamText === 'on' ? 'on' : 'off'}`;
    case 'GROUP_MEMBERSHIP_JOIN_APPROVAL_REQUEST_NON_ADMIN_ADD': {
      const participantHtml = _renderSystemActorHtml(params[0], 'A participant');
      const action = String(params[1] || '').toLowerCase();
      if (action === 'created' || action === 'requested') return `${participantHtml} requested to join`;
      if (action === 'revoked') return `${participantHtml} canceled the join request`;
      if (action === 'rejected') return `${participantHtml}'s join request was declined`;
      if (action === 'approved') return `${participantHtml}'s join request was approved`;
      return `${participantHtml} updated a join request`;
    }
    case 'GROUP_MEMBERSHIP_JOIN_APPROVAL_REQUEST': {
      const method = String(params[0] || '').toLowerCase();
      if (method === 'linked_group_join') return `${actorHtml} created a linked-group join request`;
      if (method) return `${actorHtml} created a join request via ${escapeHtml(method.replace(/_/g, ' '))}`;
      return `${actorHtml} created a join request`;
    }
    case 'GROUP_ANNOUNCE_MODE_MESSAGE_BOUNCE':
      return 'Only admins can send messages in this group';
    case 'GROUP_V4_ADD_INVITE_SENT':
      return `${actorHtml} sent an invite to ${targetsHtml}`;
    case 'GROUP_INVITE_LINK_GROWTH_LOCKED':
      return 'This group invite link is temporarily unavailable';
    case 'BROADCAST_CREATE':
      return `${actorHtml} created a broadcast list`;
    case 'BROADCAST_ADD':
      return `${actorHtml} added ${targetsHtml} to the broadcast list`;
    case 'BROADCAST_REMOVE':
      return `${actorHtml} removed ${targetsHtml} from the broadcast list`;
    case 'GENERIC_NOTIFICATION':
    case 'CHAT_PSA':
    case 'SUPPORT_SYSTEM_MESSAGE':
    case 'USER_CONTROLS_SYSTEM_MESSAGE':
      return escapeHtml(firstParamText || message?.text || 'System message');
    case 'E2E_ENCRYPTED':
    case 'E2E_ENCRYPTED_NOW':
    case 'CAPI_GROUP_NE2EE_SYSTEM_MESSAGE':
      return 'Messages are end-to-end encrypted. No one outside this chat can read them.';
    case 'E2E_IDENTITY_CHANGED':
      return `${actorOrTargetHtml}'s security code changed`;
    case 'E2E_DEVICE_CHANGED':
      return `${actorOrTargetHtml} changed devices`;
    case 'E2E_DEVICE_FETCH_FAILED':
    case 'E2E_IDENTITY_UNAVAILABLE':
      return 'Could not verify encryption identity';
    case 'CALL_MISSED_VOICE':
      return 'Missed voice call';
    case 'CALL_MISSED_VIDEO':
      return 'Missed video call';
    case 'CALL_MISSED_GROUP_VOICE':
      return 'Missed group voice call';
    case 'CALL_MISSED_GROUP_VIDEO':
      return 'Missed group video call';
    case 'SILENCED_UNKNOWN_CALLER_AUDIO':
      return 'Silenced voice call from an unknown caller';
    case 'SILENCED_UNKNOWN_CALLER_VIDEO':
      return 'Silenced video call from an unknown caller';
    case 'SCHEDULED_CALL_START_MESSAGE':
    case 'LINKED_GROUP_CALL_START':
      return `${actorHtml} started a call`;
    case 'SCHEDULED_CALL_CANCEL':
      return `${actorHtml} canceled a scheduled call`;
    case 'CHANGE_EPHEMERAL_SETTING':
    case 'DISAPPEARING_MODE':
      return firstParamText && firstParamText !== '0'
        ? `${actorHtml} turned on disappearing messages`
        : `${actorHtml} turned off disappearing messages`;
    case 'EPHEMERAL_SETTING_NOT_APPLIED':
      return 'Disappearing message settings could not be applied';
    case 'EPHEMERAL_KEEP_IN_CHAT':
      return `${actorHtml} kept a disappearing message`;
    case 'VIEWED_ONCE':
      return 'View once message opened';
    case 'PINNED_MESSAGE_IN_CHAT':
      return `${actorHtml} pinned a message`;
    case 'CHANGE_LIMIT_SHARING':
      return `${actorHtml} changed sharing limits`;
    case 'BLOCK_CONTACT':
      return `${actorHtml} blocked this contact`;
    case 'SYNC_FAILED':
      return 'Sync failed';
    case 'SYNCING':
      return 'Syncing messages';
    case 'COMMUNITY_CREATE':
      return `${actorHtml} created the community${firstParamText ? ` <strong>${escapeHtml(firstParamText)}</strong>` : ''}`;
    case 'COMMUNITY_LINK_PARENT_GROUP':
    case 'COMMUNITY_LINK_SIBLING_GROUP':
    case 'COMMUNITY_LINK_SUB_GROUP':
    case 'COMMUNITY_LINK_PARENT_GROUP_MEMBERSHIP_APPROVAL':
    case 'COMMUNITY_LINK_PARENT_GROUP_RICH':
      return `${actorHtml} linked a group to this community`;
    case 'COMMUNITY_UNLINK_PARENT_GROUP':
    case 'COMMUNITY_UNLINK_SIBLING_GROUP':
    case 'COMMUNITY_UNLINK_SUB_GROUP':
    case 'INTEGRITY_UNLINK_PARENT_GROUP':
      return `${actorHtml} unlinked a group from this community`;
    case 'COMMUNITY_PARTICIPANT_PROMOTE':
      return `${actorHtml} made ${targetsHtml} a community admin`;
    case 'COMMUNITY_PARTICIPANT_DEMOTE':
      return `${actorHtml} removed ${targetsHtml} as community admin`;
    case 'COMMUNITY_PARTICIPANT_ADD_RICH':
      return `${actorHtml} added ${targetsHtml} to the community`;
    case 'COMMUNITY_PARENT_GROUP_DELETED':
    case 'COMMUNITY_DEACTIVATE_SIBLING_GROUP':
      return 'A community group was removed';
    case 'COMMUNITY_PARENT_GROUP_SUBJECT_CHANGED':
      return 'The parent community group name changed';
    case 'COMMUNITY_INVITE_RICH':
    case 'COMMUNITY_INVITE_AUTO_ADD_RICH':
    case 'SUB_GROUP_INVITE_RICH':
    case 'CAG_INVITE_AUTO_ADD':
    case 'CAG_INVITE_AUTO_JOINED':
      return `${actorOrTargetHtml} joined from a community invite`;
    case 'COMMUNITY_ALLOW_MEMBER_ADDED_GROUPS':
      return `${actorHtml} updated whether members can add groups`;
    case 'COMMUNITY_OWNER_UPDATED':
      return `${actorHtml} updated the community owner`;
    case 'COMMUNITY_SUB_GROUP_VISIBILITY_HIDDEN':
      return 'This group is hidden from the community';
    case 'MASKED_THREAD_CREATED':
    case 'CAG_MASKED_THREAD_CREATED':
      return 'A private reply thread was created';
    case 'MASKED_THREAD_UNMASKED':
      return 'A private reply thread was opened to the group';
    case 'BIZ_NAME_CHANGE':
      return `This business changed its name${firstParamText ? ` to <strong>${escapeHtml(firstParamText)}</strong>` : ''}`;
    case 'BIZ_INTRO_TOP':
    case 'BIZ_INTRO_BOTTOM':
      return 'This is a chat with a business account';
    case 'BIZ_MOVE_TO_CONSUMER_APP':
      return 'This business moved to WhatsApp';
    case 'BIZ_CHAT_ASSIGNMENT':
      return firstParamText ? `Assigned to ${escapeHtml(firstParamText)}` : 'Chat assigned';
    case 'BIZ_CHAT_ASSIGNMENT_UNASSIGN':
      return 'Chat unassigned';
    case 'BIZ_BOT_1P_MESSAGING_ENABLED':
    case 'BIZ_BOT_3P_MESSAGING_ENABLED':
      return 'Business automated messaging is enabled';
    case 'BIZ_AUTOMATICALLY_LABELED_CHAT_SYSTEM_MESSAGE':
      return 'This chat was automatically labeled';
    case 'PAYMENT_CIPHERTEXT':
    case 'PAYMENT_FUTUREPROOF':
    case 'PAYMENT_TRANSACTION_STATUS_UPDATE_FAILED':
    case 'PAYMENT_TRANSACTION_STATUS_UPDATE_REFUNDED':
    case 'PAYMENT_TRANSACTION_STATUS_UPDATE_REFUND_FAILED':
    case 'PAYMENT_TRANSACTION_STATUS_RECEIVER_PENDING_SETUP':
    case 'PAYMENT_TRANSACTION_STATUS_RECEIVER_SUCCESS_AFTER_HICCUP':
    case 'PAYMENT_ACTION_ACCOUNT_SETUP_REMINDER':
    case 'PAYMENT_ACTION_SEND_PAYMENT_REMINDER':
    case 'PAYMENT_ACTION_SEND_PAYMENT_INVITATION':
    case 'PAYMENT_ACTION_REQUEST_DECLINED':
    case 'PAYMENT_ACTION_REQUEST_EXPIRED':
    case 'PAYMENT_ACTION_REQUEST_CANCELLED':
    case 'PAYMENT_INVITE_SETUP_INVITER':
    case 'PAYMENT_INVITE_SETUP_INVITEE_RECEIVE_ONLY':
    case 'PAYMENT_INVITE_SETUP_INVITEE_SEND_AND_RECEIVE':
      return _humanizeSystemStubType(stubType, 'Payment update');
    case 'CHAT_POLL_CREATION_MESSAGE':
      return `${actorHtml} created a poll`;
    case 'EVENT_UPDATED':
      return `${actorHtml} updated an event`;
    case 'EVENT_CANCELED':
      return `${actorHtml} canceled an event`;
    case 'REPORT_TO_ADMIN_ENABLED_STATUS':
      return `${actorHtml} updated report-to-admin settings`;
    case 'EMPTY_SUBGROUP_CREATE':
      return `${actorHtml} created an empty subgroup`;
    case 'GENERAL_CHAT_CREATE':
      return `${actorHtml} created the chat${firstParamText ? ` <strong>${escapeHtml(firstParamText)}</strong>` : ''}`;
    case 'GENERAL_CHAT_AUTO_ADD_DISABLED':
      return 'Auto-add is turned off for this chat';
    case 'SUGGESTED_SUBGROUP_ANNOUNCE':
      return 'Suggested subgroup announced';
    case 'CHANGE_USERNAME':
      return `${actorOrTargetHtml} changed their username`;
    case 'REMINDER_SETUP_MESSAGE':
      return `${actorHtml} set a reminder${firstParamText ? ` for ${escapeHtml(firstParamText)}` : ''}`;
    case 'REMINDER_SENT_MESSAGE':
      return 'Reminder';
    case 'REMINDER_CANCEL_MESSAGE':
      return `${actorHtml} canceled a reminder`;
    case 'STATUS_MENTION':
      return `${actorHtml} mentioned ${targetsHtml} in a status`;
    case 'BIZ_CUSTOMER_3PD_DATA_SHARING_OPT_IN_MESSAGE':
      return 'Business data sharing was turned on';
    case 'BIZ_CUSTOMER_3PD_DATA_SHARING_OPT_OUT_MESSAGE':
      return 'Business data sharing was turned off';
    case 'PHONE_NUMBER_HIDING_CHAT_DEPRECATED_MESSAGE':
      return 'Phone number privacy changed for this chat';
    case 'QUARANTINED_MESSAGE':
      return 'This message is under review';
    case 'PAID_MESSAGE_SERVER_CAMPAIGN_ID':
      return 'Paid message campaign update';
    case 'SENDER_INVITE':
      return `${actorHtml} sent an invite`;
    case 'RECEIVER_INVITE':
      return `${actorHtml} received an invite`;
    case 'NON_VERIFIED_TRANSITION':
    case 'UNVERIFIED_TRANSITION':
    case 'VERIFIED_TRANSITION':
    case 'VERIFIED_LOW_UNKNOWN':
    case 'VERIFIED_HIGH':
    case 'VERIFIED_INITIAL_UNKNOWN':
    case 'VERIFIED_INITIAL_LOW':
    case 'VERIFIED_INITIAL_HIGH':
    case 'VERIFIED_TRANSITION_ANY_TO_NONE':
    case 'VERIFIED_TRANSITION_ANY_TO_HIGH':
    case 'VERIFIED_TRANSITION_HIGH_TO_LOW':
    case 'VERIFIED_TRANSITION_HIGH_TO_UNKNOWN':
    case 'VERIFIED_TRANSITION_UNKNOWN_TO_LOW':
    case 'VERIFIED_TRANSITION_LOW_TO_UNKNOWN':
    case 'VERIFIED_TRANSITION_NONE_TO_LOW':
    case 'VERIFIED_TRANSITION_NONE_TO_UNKNOWN':
    case 'BIZ_VERIFIED_TRANSITION_TOP_TO_BOTTOM':
    case 'BIZ_VERIFIED_TRANSITION_BOTTOM_TO_TOP':
    case 'BIZ_TWO_TIER_MIGRATION_TOP':
    case 'BIZ_TWO_TIER_MIGRATION_BOTTOM':
    case 'BIZ_PRIVACY_MODE_INIT_FB':
    case 'BIZ_PRIVACY_MODE_INIT_BSP':
    case 'BIZ_PRIVACY_MODE_TO_FB':
    case 'BIZ_PRIVACY_MODE_TO_BSP':
    case 'BIZ_COEX_PRIVACY_INIT_SELF':
    case 'BIZ_COEX_PRIVACY_TRANSITION_SELF':
    case 'BIZ_COEX_PRIVACY_INIT':
    case 'BIZ_COEX_PRIVACY_TRANSITION':
    case 'BLUE_MSG_BSP_FB_TO_BSP_PREMISE':
    case 'BLUE_MSG_BSP_FB_TO_SELF_FB':
    case 'BLUE_MSG_BSP_FB_TO_SELF_PREMISE':
    case 'BLUE_MSG_BSP_FB_UNVERIFIED':
    case 'BLUE_MSG_BSP_FB_UNVERIFIED_TO_SELF_PREMISE_VERIFIED':
    case 'BLUE_MSG_BSP_FB_VERIFIED':
    case 'BLUE_MSG_BSP_FB_VERIFIED_TO_SELF_PREMISE_UNVERIFIED':
    case 'BLUE_MSG_BSP_PREMISE_TO_SELF_PREMISE':
    case 'BLUE_MSG_BSP_PREMISE_UNVERIFIED':
    case 'BLUE_MSG_BSP_PREMISE_UNVERIFIED_TO_SELF_PREMISE_VERIFIED':
    case 'BLUE_MSG_BSP_PREMISE_VERIFIED':
    case 'BLUE_MSG_BSP_PREMISE_VERIFIED_TO_SELF_PREMISE_UNVERIFIED':
    case 'BLUE_MSG_CONSUMER_TO_BSP_FB_UNVERIFIED':
    case 'BLUE_MSG_CONSUMER_TO_BSP_PREMISE_UNVERIFIED':
    case 'BLUE_MSG_CONSUMER_TO_SELF_FB_UNVERIFIED':
    case 'BLUE_MSG_CONSUMER_TO_SELF_PREMISE_UNVERIFIED':
    case 'BLUE_MSG_SELF_FB_TO_BSP_PREMISE':
    case 'BLUE_MSG_SELF_FB_TO_SELF_PREMISE':
    case 'BLUE_MSG_SELF_FB_UNVERIFIED':
    case 'BLUE_MSG_SELF_FB_UNVERIFIED_TO_SELF_PREMISE_VERIFIED':
    case 'BLUE_MSG_SELF_FB_VERIFIED':
    case 'BLUE_MSG_SELF_FB_VERIFIED_TO_SELF_PREMISE_UNVERIFIED':
    case 'BLUE_MSG_SELF_PREMISE_TO_BSP_PREMISE':
    case 'BLUE_MSG_SELF_PREMISE_UNVERIFIED':
    case 'BLUE_MSG_SELF_PREMISE_VERIFIED':
    case 'BLUE_MSG_TO_BSP_FB':
    case 'BLUE_MSG_TO_CONSUMER':
    case 'BLUE_MSG_TO_SELF_FB':
    case 'BLUE_MSG_UNVERIFIED_TO_BSP_FB_VERIFIED':
    case 'BLUE_MSG_UNVERIFIED_TO_BSP_PREMISE_VERIFIED':
    case 'BLUE_MSG_UNVERIFIED_TO_SELF_FB_VERIFIED':
    case 'BLUE_MSG_UNVERIFIED_TO_VERIFIED':
    case 'BLUE_MSG_VERIFIED_TO_BSP_FB_UNVERIFIED':
    case 'BLUE_MSG_VERIFIED_TO_BSP_PREMISE_UNVERIFIED':
    case 'BLUE_MSG_VERIFIED_TO_SELF_FB_UNVERIFIED':
    case 'BLUE_MSG_VERIFIED_TO_UNVERIFIED':
    case 'BLUE_MSG_BSP_FB_UNVERIFIED_TO_BSP_PREMISE_VERIFIED':
    case 'BLUE_MSG_BSP_FB_UNVERIFIED_TO_SELF_FB_VERIFIED':
    case 'BLUE_MSG_BSP_FB_VERIFIED_TO_BSP_PREMISE_UNVERIFIED':
    case 'BLUE_MSG_BSP_FB_VERIFIED_TO_SELF_FB_UNVERIFIED':
    case 'BLUE_MSG_SELF_FB_UNVERIFIED_TO_BSP_PREMISE_VERIFIED':
    case 'BLUE_MSG_SELF_FB_VERIFIED_TO_BSP_PREMISE_UNVERIFIED':
      return 'Chat security and business identity were updated';
    case 'SUPPORT_AI_EDUCATION':
      return 'AI support information';
    default:
      return escapeHtml(
        (message?.text && !/^\d+$/.test(String(message.text).trim()) ? message.text : '')
        || _humanizeSystemStubType(stubType, 'System message')
      );
  }
}

function _renderCommunityBar(chatId) {
  const btn = document.getElementById('btnCommunityGroups');
  if (!btn) return;
  const comm = chatId && state.communityMap?.[chatId];
  if (!comm) {
    btn.classList.add('d-none');
    btn.classList.remove('chat-header-community-trigger', 'active');
    btn.onclick = null;
    btn.innerHTML = '<i class="bi bi-diagram-3"></i>';
    return;
  }
  const label = typeof getCommunityNavigatorLabel === 'function'
    ? getCommunityNavigatorLabel(comm)
    : (comm.communityName || 'Community');
  const isAnnouncement = !!comm.isAnnouncement;
  btn.classList.remove('d-none');
  btn.classList.add('chat-header-community-trigger');
  btn.title = `Open ${label} groups`;
  btn.innerHTML = `
    <span class="chat-header-community-trigger__lead">
      <i class="bi ${isAnnouncement ? 'bi-megaphone-fill' : 'bi-diagram-3'}"></i>
    </span>
    <span class="chat-header-community-trigger__body">
      <span class="chat-header-community-trigger__eyebrow">${isAnnouncement ? 'Announcements in' : 'Community'}</span>
      <span class="chat-header-community-trigger__label">${escapeHtml(label)}</span>
    </span>
    <i class="bi bi-chevron-down chat-header-community-trigger__chevron"></i>
  `;
  btn.onclick = (e) => { e.stopPropagation(); _openCommunityGroupsPopup(comm, chatId, btn); };
}

const GROUP_LIST_PREVIEW_LIMIT = 5;

function _groupListName(group = {}) {
  return String(group.subject || group.name || group.id || 'Group').trim();
}

function _groupListCount(group = {}) {
  return Number(group.participantsCount || group.participantCount || (Array.isArray(group.participants) ? group.participants.length : 0)) || 0;
}

function _sortGroupList(groups = [], activeChatId = '') {
  return [...(Array.isArray(groups) ? groups : [])].sort((a, b) => {
    const aActive = !!activeChatId && a?.id === activeChatId;
    const bActive = !!activeChatId && b?.id === activeChatId;
    if (aActive !== bActive) return aActive ? -1 : 1;
    const aAnnounce = !!(a?.isAnnouncement || a?.isCommunityAnnounce || a?.announce);
    const bAnnounce = !!(b?.isAnnouncement || b?.isCommunityAnnounce || b?.announce);
    if (aAnnounce !== bAnnounce) return aAnnounce ? -1 : 1;
    return _groupListName(a).localeCompare(_groupListName(b));
  });
}

function _openGroupFromList(group, closeEl = null, anchor = null) {
  const resolvedGroup = typeof resolveKnownGroupChat === 'function'
    ? (resolveKnownGroupChat(group) || group)
    : group;
  if (!resolvedGroup?.id) return;
  if (closeEl) closeEl.remove();
  anchor?.classList.remove('active');
  const chatInfo = {
    ...(state.chats.find((chat) => chat.id === resolvedGroup.id) || {}),
    ...resolvedGroup,
    id: resolvedGroup.id,
    name: _groupListName(resolvedGroup),
    isGroup: true,
    isAnnouncement: !!(resolvedGroup.isAnnouncement || resolvedGroup.isCommunityAnnounce || resolvedGroup.announce),
    announce: !!(resolvedGroup.isAnnouncement || resolvedGroup.isCommunityAnnounce || resolvedGroup.announce),
  };
  if (typeof setActiveChatId === 'function') setActiveChatId(resolvedGroup.id, chatInfo);
  else state.activeChatId = resolvedGroup.id;
  _msgLoading = false;
  _msgEmptyTs = 0;
  if (typeof renderChats === 'function') renderChats();
  if (typeof updateChatHeader === 'function') updateChatHeader(chatInfo);
  loadMessages();
  loadChatInfo();
  markChatRead();
  if (typeof mobileShowChat === 'function') mobileShowChat();
  if (typeof saveActiveChatState === 'function') saveActiveChatState();
}

function _communityGroupDisplayName(group = {}, fallback = 'Group') {
  const resolvedGroup = typeof resolveKnownGroupChat === 'function'
    ? (resolveKnownGroupChat(group) || group)
    : group;
  const picked = typeof pickMeaningfulDisplayName === 'function'
    ? pickMeaningfulDisplayName(
      resolvedGroup.displayName,
      resolvedGroup.display_name,
      resolvedGroup.name,
      resolvedGroup.subject,
      resolvedGroup.notify,
      resolvedGroup.shortName,
      resolvedGroup.short_name
    )
    : '';
  if (picked) return picked;
  const text = String(resolvedGroup.name || resolvedGroup.subject || '').trim();
  if (text && !text.includes('@') && (typeof isPhoneLikeLabel !== 'function' || !isPhoneLikeLabel(text))) return text;
  return fallback;
}

function _communityGroupId(group = {}) {
  return typeof _normalizeJid === 'function'
    ? _normalizeJid(String(group?.id || group?.jid || '').trim())
    : String(group?.id || group?.jid || '').trim();
}

function _isCommunityGroupJoined(group = {}, activeChatId = state.activeChatId) {
  const groupId = _communityGroupId(group);
  if (!groupId) return false;
  if (group?.isJoined === true || group?.joined === true || group?.isParticipating === true) return true;
  if (typeof isKnownGroupChatId === 'function' && isKnownGroupChatId(groupId)) return true;
  if (activeChatId && _communityGroupId({ id: activeChatId }) === groupId) return true;
  if (state.activeChatInfo && _communityGroupId(state.activeChatInfo) === groupId) return true;
  return (state.chats || []).some((chat) => _communityGroupId(chat) === groupId);
}

function _communityGroupInviteCode(group = {}) {
  const raw = group.inviteCode || group.invite || group.inviteLink || group.link || '';
  const text = String(raw || '').trim();
  if (!text) return '';
  const match = text.match(/chat\.whatsapp\.com\/([A-Za-z0-9_-]+)/i);
  return match ? match[1] : text;
}

async function _joinCommunityGroupFromList(group, closeEl = null, anchor = null) {
  const groupId = _communityGroupId(group);
  const linkedParent = typeof _normalizeJid === 'function'
    ? _normalizeJid(String(group?.linkedParent || group?.communityId || state.communityMap?.[groupId]?.communityId || '').trim())
    : String(group?.linkedParent || group?.communityId || state.communityMap?.[groupId]?.communityId || '').trim();
  const code = _communityGroupInviteCode(group);
  const canJoinDirectly = !!(groupId && linkedParent);
  if (_isCommunityGroupJoined(group)) {
    _openGroupFromList(group, closeEl, anchor);
    return;
  }
  if (!code && !canJoinDirectly) {
    if (typeof showToast === 'function') showToast('Join is not available for this group yet');
    return;
  }
  const groupName = _communityGroupDisplayName(group);
  const confirmed = typeof showConfirmDialog === 'function'
    ? await showConfirmDialog('Join group', `Join "${groupName}"?`, 'Join')
    : confirm(`Join "${groupName}"?`);
  if (!confirmed) return;
  try {
    let data = null;
    let joinedId = groupId;
    if (canJoinDirectly) {
      const directRes = await apiFetch('/api/groups/join-linked', {
        method: 'POST',
        body: JSON.stringify({
          sessionId: state.activeSessionId,
          groupId,
          linkedParent,
        }),
      });
      data = await directRes.json();
      joinedId = data?.data?.groupId || joinedId;
    }
    if (!data?.success && code) {
      const res = await apiFetch('/api/groups/join', {
        method: 'POST',
        body: JSON.stringify({
          sessionId: state.activeSessionId,
          code,
          groupId,
          linkedParent,
          fromCommunityLinkedGroup: canJoinDirectly,
        }),
      });
      data = await res.json();
      joinedId = data?.data?.groupId || joinedId;
    }
    if (!data?.success) {
      if (typeof showToast === 'function') showToast(data?.message || 'Failed to join group');
      return;
    }
    if (data?.data?.groupId && typeof rememberKnownGroupChats === 'function' && !data?.data?.requested) {
      rememberKnownGroupChats([{ ...group, id: data.data.groupId, jid: data.data.groupId, isGroup: true }]);
    }
    if (typeof showToast === 'function') showToast(data?.message || 'Group joined');
    if (closeEl) closeEl.remove();
    anchor?.classList.remove('active');
    if (typeof loadChats === 'function') loadChats(true);
    if (joinedId && !data?.data?.requested) _openGroupFromList({ ...group, id: joinedId }, null, null);
  } catch (error) {
    if (typeof showToast === 'function') showToast(error?.message || 'Failed to join group');
  }
}

function _buildGroupListRow(group, { activeChatId = '', closeEl = null, anchor = null, joined = null, allowJoin = true } = {}) {
  const resolvedGroup = typeof resolveKnownGroupChat === 'function'
    ? (resolveKnownGroupChat(group) || group)
    : group;
  const isActive = !!activeChatId && resolvedGroup?.id === activeChatId;
  const isAnnouncement = !!(resolvedGroup?.isAnnouncement || resolvedGroup?.isCommunityAnnounce || resolvedGroup?.announce);
  const isJoined = joined == null ? _isCommunityGroupJoined(resolvedGroup, activeChatId) : !!joined;
  const name = isAnnouncement ? 'Announcements' : _communityGroupDisplayName(resolvedGroup);
  const count = _groupListCount(resolvedGroup);
  const row = document.createElement('button');
  row.type = 'button';
  row.className = `info-participant-item community-group-list-row${isActive ? ' is-active' : ''}`;
  row.disabled = isActive && isJoined;

  const avatar = document.createElement('div');
  avatar.className = 'info-participant-avatar';
  if (typeof populateAvatarElement === 'function') {
    populateAvatarElement(avatar, {
      displayName: name || '?',
      pictureUrl: resolvedGroup?.profilePicture || resolvedGroup?.picture || resolvedGroup?.profilePicUrl || null,
      target: resolvedGroup?.id || null,
      type: 'preview',
    });
  } else {
    avatar.textContent = getInitial(name || '?');
  }

  const info = document.createElement('div');
  info.className = 'info-participant-info community-group-row__body';
  const titleLine = document.createElement('div');
  titleLine.className = 'community-group-row__label';
  const typeIcon = document.createElement('span');
  typeIcon.className = 'community-group-row__type-icon';
  typeIcon.innerHTML = `<i class="bi ${isAnnouncement ? 'bi-megaphone-fill' : 'bi-people-fill'}"></i>`;
  titleLine.appendChild(typeIcon);
  const nameEl = document.createElement('div');
  nameEl.className = 'info-participant-name community-group-row__title';
  nameEl.textContent = name;
  titleLine.appendChild(nameEl);
  if (isAnnouncement) {
    const badge = document.createElement('span');
    badge.className = 'community-group-row__badge';
    badge.textContent = 'Community';
    titleLine.appendChild(badge);
  }
  const meta = [];
  if (isActive) meta.push('Open now');
  if (isAnnouncement) meta.push('Announcement group');
  if (count) meta.push(`${count} participants`);
  if (allowJoin && !isJoined) meta.push('Can join');
  info.appendChild(titleLine);
  if (meta.length) {
    const metaEl = document.createElement('div');
    metaEl.className = `info-participant-role community-group-row__meta${isActive ? ' is-active' : ''}`;
    metaEl.textContent = meta.join(' - ');
    info.appendChild(metaEl);
  }
  row.appendChild(avatar);
  row.appendChild(info);
  if (isActive) {
    const check = document.createElement('div');
    check.className = 'community-group-row__check';
    check.innerHTML = '<i class="bi bi-check-lg"></i>';
    row.appendChild(check);
  } else if (isJoined || !allowJoin) {
    const view = document.createElement('div');
    view.className = 'community-group-row__action-icon';
    view.title = 'View group';
    view.innerHTML = '<i class="bi bi-eye"></i>';
    row.appendChild(view);
    row.onclick = () => _openGroupFromList(resolvedGroup, closeEl, anchor);
  } else {
    const join = document.createElement('div');
    join.className = 'community-group-row__action-icon is-join';
    join.title = 'Join group';
    join.innerHTML = '<i class="bi bi-plus-lg"></i>';
    row.appendChild(join);
    row.onclick = () => _joinCommunityGroupFromList(resolvedGroup, closeEl, anchor);
  }
  return row;
}

function _appendCommunityGroupSections(container, groups = [], { activeChatId = state.activeChatId, closeEl = null, anchor = null, allowJoin = true } = {}) {
  const joined = [];
  const canJoin = [];
  groups.forEach((group) => {
    if (!allowJoin || _isCommunityGroupJoined(group, activeChatId)) joined.push(group);
    else canJoin.push(group);
  });
  const appendSection = (label, rows, joinedState) => {
    if (!rows.length) return;
    const section = document.createElement('div');
    section.className = 'community-group-section';
    if (allowJoin) {
      const header = document.createElement('div');
      header.className = 'community-group-section__header';
      header.textContent = label;
      section.appendChild(header);
    }
    rows.forEach((group) => section.appendChild(_buildGroupListRow(group, {
      activeChatId,
      closeEl,
      anchor,
      joined: joinedState,
      allowJoin,
    })));
    container.appendChild(section);
  };
  appendSection('Joined', joined, true);
  if (allowJoin) appendSection('Can join', canJoin, false);
}

function _openGroupListModal({ id = 'groupListModal', title = 'Groups', subtitle = '', groups = [], activeChatId = state.activeChatId, allowJoin = true } = {}) {
  const existing = document.getElementById(id);
  if (existing) existing.remove();
  const sortedGroups = _sortGroupList(groups, activeChatId);
  const overlay = document.createElement('div');
  overlay.id = id;
  overlay.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,0.62);z-index:9300;display:flex;align-items:center;justify-content:center;';
  const card = document.createElement('div');
  card.style.cssText = 'background:var(--bg-2);border-radius:12px;width:420px;max-width:calc(100vw - 24px);max-height:82vh;display:flex;flex-direction:column;overflow:hidden;box-shadow:0 20px 50px rgba(0,0,0,0.55);border:1px solid rgba(255,255,255,0.06);';

  const hdr = document.createElement('div');
  hdr.style.cssText = 'display:flex;align-items:flex-start;justify-content:space-between;padding:12px 14px;border-bottom:1px solid var(--bg-3);gap:10px;flex-shrink:0;';
  hdr.innerHTML = `<div style="min-width:0;"><div style="font-size:14px;font-weight:700;color:var(--text-1);">${escapeHtml(title)}</div>${subtitle ? `<div style="font-size:11px;color:var(--text-2);margin-top:2px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(subtitle)}</div>` : ''}</div>`;
  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.innerHTML = '<i class="bi bi-x-lg"></i>';
  closeBtn.style.cssText = 'background:none;border:none;color:var(--text-2);font-size:18px;cursor:pointer;padding:4px;flex-shrink:0;';
  closeBtn.onclick = () => overlay.remove();
  hdr.appendChild(closeBtn);
  card.appendChild(hdr);

  const searchWrap = document.createElement('div');
  searchWrap.style.cssText = 'padding:8px 10px;border-bottom:1px solid var(--bg-3);flex-shrink:0;';
  searchWrap.innerHTML = '<div style="display:flex;align-items:center;gap:7px;background:var(--bg-1);border-radius:8px;padding:7px 9px;"><i class="bi bi-search" style="color:var(--text-2);font-size:12px;"></i><input type="search" placeholder="Search groups" style="flex:1;background:transparent;border:none;outline:none;color:var(--text-1);font-size:12px;min-width:0;"></div>';
  const searchInput = searchWrap.querySelector('input');
  card.appendChild(searchWrap);

  const body = document.createElement('div');
  body.style.cssText = 'flex:1;overflow-y:auto;padding:6px;';
  card.appendChild(body);

  const render = () => {
    const q = String(searchInput.value || '').trim().toLowerCase();
    let rows = sortedGroups.filter((group) => {
      if (!q) return true;
      return [_groupListName(group), group?.id, group?.description].some((value) => String(value || '').toLowerCase().includes(q));
    });
    const active = sortedGroups.find((group) => group?.id === activeChatId);
    if (active && !rows.some((group) => group?.id === active.id)) rows = [active, ...rows];
    body.innerHTML = '';
    if (!rows.length) {
      body.innerHTML = '<div class="info-empty">No groups found.</div>';
      return;
    }
    _appendCommunityGroupSections(body, rows, { activeChatId, closeEl: overlay, allowJoin });
  };
  let searchTimer = null;
  searchInput.addEventListener('input', () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(render, 80);
  });
  overlay.onclick = (e) => { if (e.target === overlay) overlay.remove(); };
  overlay.appendChild(card);
  document.body.appendChild(overlay);
  body.innerHTML = '<div class="info-empty">Loading...</div>';
  requestAnimationFrame(render);
  setTimeout(() => searchInput.focus(), 50);
}

function _renderCompactGroupList(container, groups = [], {
  emptyText = 'No groups.',
  title = 'Groups',
  subtitle = '',
  modalId = 'groupListModal',
  activeChatId = state.activeChatId,
  allowJoin = true,
} = {}) {
  const sorted = _sortGroupList(groups, activeChatId);
  container.innerHTML = '';
  if (!sorted.length) {
    container.innerHTML = `<div class="info-empty">${escapeHtml(emptyText)}</div>`;
    return;
  }
  _appendCommunityGroupSections(container, sorted.slice(0, GROUP_LIST_PREVIEW_LIMIT), { activeChatId, allowJoin });
  if (sorted.length > GROUP_LIST_PREVIEW_LIMIT) {
    const more = document.createElement('button');
    more.type = 'button';
    more.className = 'info-action-btn';
    more.style.cssText = 'margin:6px 14px;width:calc(100% - 28px);';
    more.textContent = `Show all ${sorted.length} groups`;
    more.onclick = () => _openGroupListModal({ id: modalId, title, subtitle, groups: sorted, activeChatId, allowJoin });
    container.appendChild(more);
  }
}


function _openCommunityGroupsPopup(comm, activeChatId, anchor) {
  const existing = document.getElementById('communityGroupsPopup');
  if (existing) {
    existing.remove();
    anchor?.classList.remove('active');
    return;
  }

  const popup = document.createElement('div');
  popup.id = 'communityGroupsPopup';
  popup.className = 'community-groups-popup';
  popup.style.cssText = 'position:fixed;background:var(--bg-2);border-radius:12px;width:316px;max-width:92vw;max-height:75vh;display:flex;flex-direction:column;overflow:hidden;box-shadow:0 18px 48px rgba(0,0,0,0.55);z-index:8500;border:1px solid rgba(255,255,255,0.06);';
  anchor?.classList.add('active');

  // Header
  const hdr = document.createElement('div');
  hdr.style.cssText = 'display:flex;align-items:flex-start;justify-content:space-between;padding:10px 12px;border-bottom:1px solid var(--bg-3);gap:10px;flex-shrink:0;';
  const hdrMain = document.createElement('div');
  hdrMain.style.cssText = 'display:flex;align-items:center;gap:9px;min-width:0;flex:1;';
  const hdrAvatar = document.createElement('div');
  hdrAvatar.style.cssText = 'width:34px;height:34px;border-radius:10px;background:linear-gradient(135deg,#059669,#00a884);display:flex;align-items:center;justify-content:center;font-size:14px;font-weight:700;color:#fff;flex-shrink:0;overflow:hidden;';
  hdrAvatar.textContent = getInitial(comm.communityName || 'C');
  if (comm.communityPicture) {
    const img = document.createElement('img');
    img.src = comm.communityPicture;
    img.style.cssText = 'width:100%;height:100%;object-fit:cover;';
    img.onerror = () => { img.remove(); };
    hdrAvatar.textContent = '';
    hdrAvatar.appendChild(img);
  }
  const hdrTitleWrap = document.createElement('div');
  hdrTitleWrap.style.cssText = 'min-width:0;flex:1;';
  const hdrTitle = document.createElement('div');
  hdrTitle.style.cssText = 'font-size:13px;font-weight:600;color:var(--text-1);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;';
  hdrTitle.textContent = comm.communityName;
  const hdrMeta = document.createElement('div');
  hdrMeta.style.cssText = 'font-size:10px;color:var(--text-2);margin-top:1px;';
  hdrMeta.textContent = 'Switch between linked community groups';
  hdrTitleWrap.appendChild(hdrTitle);
  hdrTitleWrap.appendChild(hdrMeta);
  hdrMain.appendChild(hdrAvatar);
  hdrMain.appendChild(hdrTitleWrap);
  const closeBtn = document.createElement('button');
  closeBtn.type = 'button'; closeBtn.innerHTML = '&times;';
  closeBtn.style.cssText = 'background:none;border:none;color:var(--text-2);font-size:20px;cursor:pointer;padding:0 0 0 8px;line-height:1;flex-shrink:0;';
  closeBtn.onclick = () => { popup.remove(); anchor?.classList.remove('active'); };
  hdr.appendChild(hdrMain); hdr.appendChild(closeBtn);
  popup.appendChild(hdr);

  const searchWrap = document.createElement('div');
  searchWrap.style.cssText = 'padding:8px 10px;border-bottom:1px solid var(--bg-3);flex-shrink:0;';
  searchWrap.innerHTML = '<div style="display:flex;align-items:center;gap:7px;background:var(--bg-1);border-radius:8px;padding:7px 9px;"><i class="bi bi-search" style="color:var(--text-2);font-size:12px;"></i><input type="search" placeholder="Search groups" style="flex:1;background:transparent;border:none;outline:none;color:var(--text-1);font-size:12px;min-width:0;"></div>';
  const searchInput = searchWrap.querySelector('input');
  popup.appendChild(searchWrap);

  // Group list
  const list = document.createElement('div');
  list.style.cssText = 'flex:1;overflow-y:auto;padding:6px;';

  let popupGroups = _sortGroupList(comm.siblings || [], activeChatId);
  const isPopupMounted = () => document.getElementById('communityGroupsPopup') === popup;
  const renderSwitcherRows = () => {
    const q = String(searchInput.value || '').trim().toLowerCase();
    let rows = popupGroups.filter((sg) => {
      if (!q) return true;
      return [_groupListName(sg), sg?.id, sg?.description].some((value) => String(value || '').toLowerCase().includes(q));
    });
    const active = popupGroups.find((sg) => sg?.id === activeChatId);
    if (active && !rows.some((sg) => sg?.id === active.id)) rows = [active, ...rows];
    list.innerHTML = '';
    if (!rows.length) {
      list.innerHTML = '<div class="info-empty">No groups found.</div>';
      return;
    }
    _appendCommunityGroupSections(list, rows, { activeChatId, closeEl: popup, anchor, allowJoin: false });
  };
  popup.appendChild(list);

  document.body.appendChild(popup);
  list.innerHTML = '<div class="info-empty">Loading...</div>';
  let searchTimer = null;
  searchInput.addEventListener('input', () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(renderSwitcherRows, 80);
  });
  requestAnimationFrame(renderSwitcherRows);

  // Position below the anchor button
  const rect = anchor.getBoundingClientRect();
  popup.style.left = (rect.right - 340) + 'px';
  popup.style.top = (rect.bottom + 4) + 'px';
  // Keep within viewport
  requestAnimationFrame(() => {
    const pw = popup.offsetWidth, ph = popup.offsetHeight;
    let left = parseFloat(popup.style.left);
    if (left + pw > window.innerWidth - 8) left = window.innerWidth - pw - 8;
    if (left < 8) left = 8;
    popup.style.left = left + 'px';
    const top = parseFloat(popup.style.top);
    if (top + ph > window.innerHeight - 8) popup.style.top = (rect.top - ph - 4) + 'px';
  });

  const close = (e) => {
    const p = document.getElementById('communityGroupsPopup');
    if (!p) {
      anchor?.classList.remove('active');
      document.removeEventListener('click', close);
      return;
    }
    if (!p.contains(e.target) && !anchor.contains(e.target)) {
      p.remove();
      anchor?.classList.remove('active');
      document.removeEventListener('click', close);
    }
  };
  setTimeout(() => document.addEventListener('click', close), 10);

  if (typeof ensureKnownGroupChatsHydrated === 'function') {
    ensureKnownGroupChatsHydrated(false)
      .then(() => {
        if (!isPopupMounted()) return;
        renderSwitcherRows();
      })
      .catch(() => {});
  }

  const needsRefresh = typeof shouldForceCommunityGroupsRefresh === 'function'
    ? shouldForceCommunityGroupsRefresh(comm, comm.siblings || [])
    : false;
  if (needsRefresh && state.activeSessionId) {
    (async () => {
      try {
        const r = await apiFetch('/api/communities/linked', {
          method: 'POST',
          body: JSON.stringify({ sessionId: state.activeSessionId, jid: activeChatId || comm.communityId || comm.id }),
        });
        const d = await r.json();
        const groups = d.success ? (Array.isArray(d.data) ? d.data : (d.data?.groups || d.data?.linkedGroups || d.data?.subgroups || [])) : [];
        if (!Array.isArray(groups) || !groups.length) return;
        popupGroups = _sortGroupList(groups.map((group) => ({
          ...group,
          linkedParent: group?.linkedParent || group?.communityId || comm.communityId || comm.id || null,
          communityId: group?.communityId || group?.linkedParent || comm.communityId || comm.id || null,
        })), activeChatId);
        if (!isPopupMounted()) return;
        renderSwitcherRows();
      } catch {}
    })();
  }
}


async function markChatRead() {
  if (!state.activeSessionId || !state.activeChatId) return;
  if (typeof isViewOnlyMagicLink === 'function' && isViewOnlyMagicLink()) return;
  if (!getPref('mark_read_on_open', true)) return;
  const sessionId = state.activeSessionId;
  const chatId = state.activeChatId;
  const activeSession = state.sessions.find((s) => s.sessionId === sessionId);
  if (!activeSession || !(typeof isSessionConnectedState === 'function' ? isSessionConnectedState(activeSession) : activeSession.isConnected)) return;
  try {
    await runWhatsappChatAction('markRead', {
      sessionId,
      chatId,
    }, {
      legacyPath: '/api/chats/mark-read',
    });
    // If the user switched sessions/chats while this request was in-flight, don't apply.
    if (state.activeSessionId !== sessionId || state.activeChatId !== chatId) return;
    state.chats = state.chats.map((c) =>
      c.id === chatId ? { ...c, unreadCount: 0 } : c
    );
    renderChats();
  } catch {
    // ignore errors, best-effort
  }
}



let _chatInfoToken = 0;
const _groupParticipantHydration = new Set();

function _activeInfoTabName(infoTabBar) {
  return infoTabBar?.querySelector('.info-tab.active')?.dataset?.tab || 'overview';
}

function _participantIdentityAliases(value) {
  if (typeof _collectIdentityAliases === 'function') return _collectIdentityAliases(value);
  const source = value && typeof value === 'object' ? value : { jid: value };
  const aliases = new Set();
  [
    source.jid,
    source.id,
    source.lid,
  ].forEach((entry) => {
    const normalized = typeof _normalizeJid === 'function'
      ? _normalizeJid(String(entry || ''))
      : String(entry || '');
    if (!normalized) return;
    aliases.add(normalized);
    const digits = typeof _extractIdentityPhone === 'function'
      ? _extractIdentityPhone(normalized)
      : (normalized.endsWith('@lid') ? '' : normalized.replace(/@.*/, '').replace(/^\+/, '').replace(/\D/g, ''));
    if (digits) aliases.add(digits);
  });
  [
    source.phone,
    source.pn,
    source.phoneNumber,
  ].forEach((entry) => {
    const digits = String(entry || '').replace(/@.*/, '').replace(/^\+/, '').replace(/\D/g, '');
    if (!digits) return;
    aliases.add(digits);
    aliases.add(`${digits}@s.whatsapp.net`);
  });
  return [...aliases];
}

function _pickParticipantName(...records) {
  if (typeof pickMeaningfulDisplayName === 'function') {
    return pickMeaningfulDisplayName(...records.flatMap((record) => ([
      record?.display_name,
      record?.displayName,
      record?.name,
      record?.verified_name,
      record?.verifiedName,
      record?.short_name,
      record?.shortName,
      record?.push_name,
      record?.pushName,
      record?.notify_name,
      record?.notify,
    ])));
  }
  const candidates = records.flatMap((record) => ([
    record?.display_name,
    record?.displayName,
    record?.name,
    record?.verified_name,
    record?.verifiedName,
    record?.short_name,
    record?.shortName,
    record?.push_name,
    record?.pushName,
    record?.notify_name,
    record?.notify,
  ]));
  for (const value of candidates) {
    const text = String(value || '').trim();
    if (!text || text.includes('@') || /^\+?\d+$/.test(text) || text === 'Unknown') continue;
    return text;
  }
  return null;
}

function _mergeParticipantRecord(...records) {
  if (typeof _mergeIdentityRecord === 'function') {
    const merged = _mergeIdentityRecord(...records);
    if (merged) {
      return {
        ...merged,
        isAdmin: !!records.find((record) => record?.isAdmin)?.isAdmin,
        isSuperAdmin: !!records.find((record) => record?.isSuperAdmin)?.isSuperAdmin,
      };
    }
  }
  const valid = records.filter((record) => record && typeof record === 'object');
  if (!valid.length) return null;
  const aliases = [...new Set(valid.flatMap((record) => _participantIdentityAliases(record)))];
  const merged = valid.reduce((acc, record) => ({ ...acc, ...record }), {});
  const preferredJid = aliases.find((alias) => alias.endsWith('@s.whatsapp.net'))
    || aliases.find((alias) => alias.endsWith('@lid'))
    || aliases.find((alias) => alias.includes('@'))
    || '';
  const lid = aliases.find((alias) => alias.endsWith('@lid')) || (merged.lid || '');
  const phone = valid
    .map((record) => (
      typeof _extractIdentityPhone === 'function'
        ? _extractIdentityPhone(record?.pn, record?.phone, record?.phoneNumber, record?.jid, record?.id)
        : String(record?.pn || record?.phone || record?.phoneNumber || '').replace(/@.*/, '').replace(/^\+/, '').replace(/\D/g, '')
    ))
    .find(Boolean) || '';
  const name = _pickParticipantName(...valid);
  return {
    ...merged,
    id: preferredJid || merged.id || '',
    jid: preferredJid || merged.jid || '',
    lid: lid || '',
    pn: phone || merged.pn || '',
    phone: phone || merged.phone || '',
    phoneNumber: phone || merged.phoneNumber || '',
    name: name || merged.name || null,
    displayName: name || merged.displayName || null,
    profilePicture: merged.profilePicture || merged.profilePicUrl || null,
    profilePicUrl: merged.profilePicture || merged.profilePicUrl || null,
  };
}

function _mergeParticipantLists(...lists) {
  const merged = new Map();
  for (const list of lists) {
    for (const participant of Array.isArray(list) ? list : []) {
      const aliases = _participantIdentityAliases(participant);
      const existingKey = [...merged.keys()].find((key) => aliases.includes(key));
      const mergedRecord = existingKey
        ? _mergeParticipantRecord(merged.get(existingKey), participant)
        : _mergeParticipantRecord(participant);
      const nextKey = _participantIdentityAliases(mergedRecord).find((alias) => alias.includes('@'))
        || aliases.find((alias) => alias.includes('@'))
        || aliases[0];
      if (existingKey && existingKey !== nextKey) merged.delete(existingKey);
      if (nextKey) merged.set(nextKey, mergedRecord);
    }
  }
  return [...merged.values()];
}

function _findParticipantByTarget(participants = [], target = '') {
  const targetAliases = new Set(_participantIdentityAliases(target));
  return (Array.isArray(participants) ? participants : []).find((participant) => {
    const aliases = _participantIdentityAliases(participant);
    return aliases.some((alias) => targetAliases.has(alias));
  }) || null;
}

async function ensureActiveGroupParticipantsHydrated() {
  const sessionId = state.activeSessionId;
  const chatId = state.activeChatId;
  if (!sessionId || !chatId || !chatId.endsWith('@g.us')) return;
  const existing = Array.isArray(state.activeChatInfo?.participants) ? state.activeChatInfo.participants : [];
  if (existing.length) return;
  const hydrationKey = `${sessionId}:${chatId}`;
  if (_groupParticipantHydration.has(hydrationKey)) return;
  _groupParticipantHydration.add(hydrationKey);
  try {
    const response = await apiFetch('/api/groups/metadata', {
      method: 'POST',
      body: JSON.stringify({ sessionId, groupId: chatId }),
    });
    const data = await response.json();
    if (!data?.success || !data.data) return;
    if (state.activeSessionId !== sessionId || state.activeChatId !== chatId) return;
    const metadata = data.data;
    const currentInfo = state.activeChatInfo && state.activeChatInfo.id === chatId
      ? state.activeChatInfo
      : { id: chatId, isGroup: true };
    const mergedParticipants = _mergeParticipantLists(currentInfo.participants, metadata.participants || []);
    state.activeChatInfo = {
      ...currentInfo,
      ...metadata,
      participants: mergedParticipants,
      participantCount: Number(metadata.participantCount || metadata.participantsCount || mergedParticipants.length) || mergedParticipants.length,
    };
    if (typeof ingestLiveIdentityRecords === 'function') ingestLiveIdentityRecords(metadata.participants || []);
    if (typeof clearDisplayNameCache === 'function') clearDisplayNameCache();
    if (typeof renderMessages === 'function') renderMessages();
  } catch {}
  finally {
    _groupParticipantHydration.delete(hydrationKey);
  }
}

function _isCurrentChatInfoRequest(token, sessionId, chatId) {
  return token === _chatInfoToken
    && state.activeSessionId === sessionId
    && state.activeChatId === chatId;
}

async function _mergeContactProfileIntoChatInfo(info, profileResponse, fetchChatId) {
  if (!profileResponse) return false;
  try {
    const profileData = await profileResponse.json();
    if (!profileData?.success || !profileData.data) return false;
    const profile = profileData.data;
    if (typeof ingestLiveIdentityRecords === 'function') ingestLiveIdentityRecords([profile]);
    if (profile.about && !info.about) info.about = profile.about;
    if (profile.aboutSetAt && !info.aboutSetAt) info.aboutSetAt = profile.aboutSetAt;
    if (profile.profilePicture && !info.profilePicture) info.profilePicture = profile.profilePicture;
    if (profile.profilePicUrl && !info.profilePicUrl) info.profilePicUrl = profile.profilePicUrl;
    if (profile.disappearingDuration != null && info.disappearingDuration == null) info.disappearingDuration = profile.disappearingDuration;
    if (profile.disappearingSetAt && !info.disappearingSetAt) info.disappearingSetAt = profile.disappearingSetAt;
    if (profile.businessProfile && !info.businessProfile) info.businessProfile = profile.businessProfile;
    if (profile.phoneNumber && !info.phone) info.phone = profile.phoneNumber;
    if (profile.jid && !info.id) info.id = profile.jid;
    const richerName = typeof resolveContactDisplayName === 'function' ? resolveContactDisplayName(profile.jid || fetchChatId) : null;
    if (richerName && richerName !== 'Unknown' && !richerName.includes('@')) info.name = richerName;
    return true;
  } catch {
    return false;
  }
}

async function _loadDirectProfileInfo(sessionId, chatId) {
  if (!sessionId || !chatId) return null;
  try {
    const profileResponse = await apiFetch('/api/contacts/profile', {
      method: 'POST',
      body: JSON.stringify({ sessionId, jid: chatId }),
    });
    const profileData = await profileResponse.json();
    if (!profileData?.success || !profileData.data) return null;
    const profile = profileData.data;
    if (typeof ingestLiveIdentityRecords === 'function') ingestLiveIdentityRecords([profile]);
    const phone = typeof _extractIdentityPhone === 'function'
      ? _extractIdentityPhone(profile.phone, profile.phoneNumber, profile.pn, profile.jid, chatId)
      : (profile.phone || profile.phoneNumber || profile.pn || String(chatId).replace(/@.*/, ''));
    const resolvedProfileName = typeof resolveContactDisplayName === 'function'
      ? resolveContactDisplayName(profile.jid || profile.id || chatId)
      : null;
    return {
      ...profile,
      id: profile.jid || profile.id || chatId,
      jid: profile.jid || profile.id || chatId,
      isGroup: false,
      isNewsletter: false,
      phone,
      pn: phone,
      phoneNumber: phone,
      name: (resolvedProfileName && resolvedProfileName !== 'Unknown' ? resolvedProfileName : null) || pickMeaningfulDisplayName(
        profile.display_name,
        profile.displayName,
        profile.name,
        profile.verified_name,
        profile.verifiedName,
        profile.short_name,
        profile.shortName,
        profile.push_name,
        profile.pushName,
        profile.notify_name,
        profile.notify,
        profile.businessProfile?.name
      ) || (phone ? `+${phone}` : null),
      profilePicture: profile.profilePicture || profile.profilePicUrl || null,
      profilePicUrl: profile.profilePicUrl || profile.profilePicture || null,
    };
  } catch {
    return null;
  }
}

async function _mergeGroupMetadataIntoChatInfo(info, metadataResponse) {
  if (!metadataResponse) return false;
  try {
    const metadataData = await metadataResponse.json();
    if (!metadataData?.success || !metadataData.data) return false;
    const metadata = metadataData.data;
    if (typeof ingestLiveIdentityRecords === 'function') ingestLiveIdentityRecords(metadata.participants || []);
    if (metadata.id && !info.id) info.id = metadata.id;
    if (metadata.subject || metadata.name) {
      const nextName = metadata.subject || metadata.name;
      if (nextName && !String(nextName).includes('@')) {
        info.name = nextName;
        info.subject = nextName;
      }
    }
    if (metadata.description != null) info.description = metadata.description;
    if (metadata.announce != null) info.announce = !!metadata.announce;
    if (metadata.restrict != null) info.restrict = !!metadata.restrict;
    if (metadata.memberAddMode != null) info.memberAddMode = !!metadata.memberAddMode;
    if (metadata.joinApprovalMode != null) info.joinApprovalMode = !!metadata.joinApprovalMode;
    if (metadata.inviteCode) info.inviteCode = metadata.inviteCode;
    if (metadata.owner) info.owner = metadata.owner;
    if (metadata.profilePicture && !info.profilePicture) info.profilePicture = metadata.profilePicture;
    if (metadata.profilePicUrl && !info.profilePicUrl) info.profilePicUrl = metadata.profilePicUrl;
    if (Array.isArray(metadata.participants) && metadata.participants.length) {
      info.participants = _mergeParticipantLists(info.participants, metadata.participants);
      info.participantCount = Number(metadata.participantCount || metadata.participantsCount || info.participants.length) || info.participants.length;
    } else if (metadata.participantCount != null || metadata.participantsCount != null) {
      info.participantCount = Number(metadata.participantCount || metadata.participantsCount || 0) || 0;
    }
    return true;
  } catch {
    return false;
  }
}

async function _enrichChatInfoInBackground({ token, sessionId, chatId, cacheKey, baseInfo, isDirectChat, isGroupChat }) {
  if (!isDirectChat && !isGroupChat) return;
  try {
    const [contactProfileResult, groupMetadataResult] = await Promise.allSettled([
      isDirectChat
        ? apiFetch('/api/contacts/profile', {
            method: 'POST',
            body: JSON.stringify({ sessionId, target: chatId }),
          })
        : Promise.resolve(null),
      isGroupChat
        ? apiFetch('/api/groups/metadata', {
            method: 'POST',
            body: JSON.stringify({ sessionId, groupId: chatId }),
          })
        : Promise.resolve(null),
    ]);
    if (!_isCurrentChatInfoRequest(token, sessionId, chatId)) return;
    const info = { ...(baseInfo || {}) };
    let changed = false;
    if (isDirectChat && contactProfileResult.status === 'fulfilled') {
      changed = await _mergeContactProfileIntoChatInfo(info, contactProfileResult.value, chatId) || changed;
    }
    if (isGroupChat && groupMetadataResult.status === 'fulfilled') {
      changed = await _mergeGroupMetadataIntoChatInfo(info, groupMetadataResult.value) || changed;
    }
    if (!changed || !_isCurrentChatInfoRequest(token, sessionId, chatId)) return;
    _chatInfoCache[cacheKey] = { info, expires: Date.now() + (info.isGroup ? 120_000 : 300_000) };
    state.activeChatInfo = info;
    const activeInfoTab = document.querySelector('#infoTabBar .info-tab.active')?.dataset?.tab || 'overview';
    if (activeInfoTab !== 'overview') return;
    const pane = document.getElementById('infoPane');
    const infoName = document.getElementById('infoName');
    const infoPhone = document.getElementById('infoPhone');
    const infoMeta = document.getElementById('infoMeta');
    const infoTabBar = document.getElementById('infoTabBar');
    if (pane && infoName && infoPhone && infoMeta) {
      _applyChatInfoData(info, { pane, infoName, infoPhone, infoMeta, infoTabBar, preserveActiveTab: true });
    }
  } catch {}
}

async function loadChatInfo() {
  const pane = document.getElementById('infoPane');
  const infoName = document.getElementById('infoName');
  const infoPhone = document.getElementById('infoPhone');
  const infoMeta = document.getElementById('infoMeta');
  const infoTabBar = document.getElementById('infoTabBar');
  if (!pane || !infoName || !infoPhone || !infoMeta) return;

  if (!state.activeSessionId || !state.activeChatId) {
    state.activeChatInfo = null;
    delete pane.dataset.chatInfoId;
    infoName.textContent = '';
    infoPhone.textContent = '';
    infoMeta.innerHTML = '<div class="text-muted small" style="padding:12px 16px;">Select a chat to see details. If your phone is reconnecting, synced history stays available.</div>';
    if (infoTabBar) infoTabBar.classList.add('d-none');
    return;
  }

  const cacheKey = `${state.activeSessionId}:${state.activeChatId}`;
  const cached = _chatInfoCache[cacheKey];
  const now = Date.now();
  const fetchSessionId = state.activeSessionId;
  const fetchChatId = state.activeChatId;
  const samePaneChat = pane.dataset.chatInfoId === fetchChatId;

  if (!samePaneChat) {
    // Clear stale header immediately when switching chats.
    state.activeChatInfo = null;
    infoName.textContent = '...';
    infoPhone.textContent = '';
    if (infoTabBar) infoTabBar.classList.add('d-none');
    infoMeta.innerHTML = '<div style="padding:16px;color:var(--text-2);font-size:13px;">Loading...</div>';
  }

  // Serve from client cache if fresh (server already has its own 2-min cache on top of this)
  if (cached && cached.expires > now) {
    _applyChatInfoData(cached.info, { pane, infoName, infoPhone, infoMeta, infoTabBar, preserveActiveTab: samePaneChat });
    return;
  }

  const token = ++_chatInfoToken;
  const activeChat = state.chats.find((c) => c.id === fetchChatId) || null;
  const isDirectChat = !!fetchChatId
    && !fetchChatId.endsWith('@g.us')
    && !fetchChatId.endsWith('@newsletter')
    && fetchChatId !== 'status@broadcast'
    && !activeChat?.isGroup;
  const isGroupChat = !!fetchChatId && (fetchChatId.endsWith('@g.us') || !!activeChat?.isGroup);

  try {
    const chatResponse = await apiFetch('/api/chats/info', {
      method: 'POST',
      body: JSON.stringify({ sessionId: fetchSessionId, chatId: fetchChatId }),
    });
    if (!_isCurrentChatInfoRequest(token, fetchSessionId, fetchChatId)) return;
    const data = chatResponse ? await chatResponse.json() : { success: false };
    if (!_isCurrentChatInfoRequest(token, fetchSessionId, fetchChatId)) return;
    if (!data.success) {
      if (isDirectChat) {
        const profileInfo = await _loadDirectProfileInfo(fetchSessionId, fetchChatId);
        if (profileInfo && _isCurrentChatInfoRequest(token, fetchSessionId, fetchChatId)) {
          _chatInfoCache[cacheKey] = { info: profileInfo, expires: now + 300_000 };
          _applyChatInfoData(profileInfo, { pane, infoName, infoPhone, infoMeta, infoTabBar, preserveActiveTab: samePaneChat });
          return;
        }
      }
      state.activeChatInfo = null;
      if (typeof clearDisplayNameCache === 'function') clearDisplayNameCache();
      infoMeta.innerHTML = '<div class="text-muted small" style="padding:12px 16px;">No details available.</div>';
      if (infoTabBar) infoTabBar.classList.add('d-none');
      return;
    }
    const info = data.data || {};
    // Cache for 2 min (groups) or 5 min (1:1)
    _chatInfoCache[cacheKey] = { info, expires: now + (info.isGroup ? 120_000 : 300_000) };
    _applyChatInfoData(info, { pane, infoName, infoPhone, infoMeta, infoTabBar, preserveActiveTab: samePaneChat });
    _enrichChatInfoInBackground({
      token,
      sessionId: fetchSessionId,
      chatId: fetchChatId,
      cacheKey,
      baseInfo: info,
      isDirectChat,
      isGroupChat,
    });
  } catch {
    // Silent fail
  }
}

const INFO_PANE_IDENTITY_INGEST_LIMIT = 80;
const INFO_PANE_MEMBER_SORT_LIMIT = 80;

function _selectInfoPaneParticipantSample(participants = [], limit = INFO_PANE_IDENTITY_INGEST_LIMIT) {
  if (!Array.isArray(participants) || !participants.length || limit <= 0) return [];
  const selected = [];
  const seen = new Set();
  const push = (participant) => {
    const key = String(participant?.jid || participant?.id || participant?.lid || participant?.phone || participant?.pn || '').trim();
    if (!key || seen.has(key) || selected.length >= limit) return;
    seen.add(key);
    selected.push(participant);
  };
  participants.forEach((participant) => {
    if (participant?.isSuperAdmin || participant?.isAdmin) push(participant);
  });
  participants.forEach(push);
  return selected;
}

function _buildParticipantPreviewRows(participants = [], limit = 4) {
  if (!Array.isArray(participants) || !participants.length || limit <= 0) return [];
  const pool = _selectInfoPaneParticipantSample(participants, Math.max(limit, INFO_PANE_MEMBER_SORT_LIMIT));
  return pool.sort((a, b) => {
    const aIsAdmin = !!a.isAdmin;
    const bIsAdmin = !!b.isAdmin;
    if (aIsAdmin !== bIsAdmin) return aIsAdmin ? -1 : 1;

    const aIsSuper = !!a.isSuperAdmin;
    const bIsSuper = !!b.isSuperAdmin;
    if (aIsSuper !== bIsSuper) return aIsSuper ? -1 : 1;

    const aName = (typeof getParticipantDisplayIdentity === 'function' ? getParticipantDisplayIdentity(a)?.name : null)
      || ((a.name && !String(a.name).includes('@')) ? a.name : ((a.phone ? `+${a.phone}` : null) || 'Unknown'));
    const bName = (typeof getParticipantDisplayIdentity === 'function' ? getParticipantDisplayIdentity(b)?.name : null)
      || ((b.name && !String(b.name).includes('@')) ? b.name : ((b.phone ? `+${b.phone}` : null) || 'Unknown'));
    return String(aName || '').toLowerCase().localeCompare(String(bName || '').toLowerCase());
  }).slice(0, limit);
}

function _applyChatInfoData(info, { pane, infoName, infoPhone, infoMeta, infoTabBar, preserveActiveTab = false }) {
    state.activeChatInfo = info;
    const publicIdentityObfuscated = typeof isPublicMagicLink === 'function' && isPublicMagicLink();
    if (typeof clearDisplayNameCache === 'function') clearDisplayNameCache();
    if (typeof ingestLiveIdentityRecords === 'function') {
      const identityRows = [];
      if (!info.isGroup && !info.isNewsletter) identityRows.push(info);
      if (Array.isArray(info.participants) && info.participants.length) {
        identityRows.push(..._selectInfoPaneParticipantSample(info.participants));
      }
      if (identityRows.length) ingestLiveIdentityRecords(identityRows);
    }
    const activeChatId = state.activeChatId || info.id || '';
    const isNewsletter = activeChatId.endsWith('@newsletter');
    const communityMeta = state.communityMap?.[activeChatId] || null;
    const previousPaneChatId = pane.dataset.chatInfoId || '';
    const previousTab = _activeInfoTabName(infoTabBar);
    const panelNames = ['overview', 'media', 'links', 'docs'];
    const initialTab = preserveActiveTab && previousPaneChatId === activeChatId && panelNames.includes(previousTab)
      ? previousTab
      : 'overview';
    pane.dataset.chatInfoId = activeChatId;

    // Groups need subject-style labels, not contact-phone fallback.
    const activeChat = state.chats.find(c => c.id === state.activeChatId);
    const rawPhone = info.isGroup
      ? ''
      : (typeof _extractIdentityPhone === 'function'
        ? _extractIdentityPhone(info.phone, info.pn, info.phoneNumber, info.id)
        : (info.phone || (info.id && !info.id.endsWith('@lid') ? info.id.split('@')[0] : '')));
    const phoneDisplay = rawPhone ? (rawPhone.startsWith('+') ? rawPhone : '+' + rawPhone) : '';
    const resolverName = (!info.isGroup && !isNewsletter && typeof resolveContactDisplayName === 'function')
      ? resolveContactDisplayName(activeChatId || info.id || '')
      : null;
    const directIdentityName = (!info.isGroup && !isNewsletter && typeof _pickIdentityDisplayName === 'function')
      ? _pickIdentityDisplayName([info, activeChat].filter(Boolean))
      : null;
    const channelName = isNewsletter
      ? [info.name, info.subject, activeChat?.name, activeChat?.subject]
          .map((value) => String(value || '').trim())
          .find((value) => value && value !== 'Channel' && !value.includes('@'))
      : null;
    const resolvedName = info.isGroup
      ? (
          info.subject
          || info.name
          || activeChat?.name
          || null
        )
      : (isNewsletter ? channelName : (directIdentityName || resolverName));
    const nameIsUsable = resolvedName && !resolvedName.includes('@') && resolvedName !== 'Unknown';
    const resolvedDisplay = nameIsUsable
      ? resolvedName
      : (isNewsletter ? 'Channel' : (info.isGroup ? 'Group' : (phoneDisplay || (typeof identityDirectFallbackLabel === 'function' ? identityDirectFallbackLabel(activeChatId || info.id || '') : 'Unknown'))));
    const safeResolvedDisplay = publicIdentityObfuscated && !info.isGroup && !isNewsletter && typeof obfuscatePublicIdentityText === 'function'
      ? obfuscatePublicIdentityText(resolvedDisplay)
      : resolvedDisplay;
    infoName.textContent = safeResolvedDisplay;
    if (activeChat && nameIsUsable) activeChat.name = safeResolvedDisplay;
    // Also sync the chat header â€” it may show raw JID if chat wasn't in state.chats when loadMessages ran
    const chatTitleEl = document.getElementById('chatTitle');
    const bareActiveId = String(activeChatId || '').replace(/@.*/, '');
    if (
      chatTitleEl &&
      (
        !chatTitleEl.textContent ||
        chatTitleEl.textContent.includes('@') ||
        chatTitleEl.textContent === 'Unknown' ||
        chatTitleEl.textContent === 'Channel' ||
        chatTitleEl.textContent.trim() === bareActiveId
      )
    ) {
      chatTitleEl.textContent = safeResolvedDisplay;
    }
    const chatHeaderAvatarEl = document.getElementById('chatHeaderAvatar');
    if (chatTitleEl && state.activeChatId === activeChatId) {
      chatTitleEl.textContent = safeResolvedDisplay;
    }
    if (chatHeaderAvatarEl && state.activeChatId === activeChatId && typeof populateAvatarElement === 'function') {
      populateAvatarElement(chatHeaderAvatarEl, {
        displayName: safeResolvedDisplay,
        pictureUrl: info.profilePicture || info.profilePicUrl || activeChat?.profilePicture || activeChat?.profilePicUrl || null,
        target: info.id || activeChatId,
        type: 'image',
      });
    }
    if (typeof renderChats === 'function') renderChats();
    if (typeof renderMessages === 'function') renderMessages();
    // Update chatSubtitle with presence from contacts table (single source of truth)
    const chatSubtitleEl = document.getElementById('chatSubtitle');
    if (chatSubtitleEl && !info.isGroup) {
      const magicRole = String(window.MAGIC_ROLE || state.user?.role || 'viewer').trim().toLowerCase();
      const isMagicReadOnly = !!window.MAGIC_MODE && !['user', 'participant', 'manager', 'group_operator', 'admin'].includes(magicRole);
      if (isNewsletter) {
        const subscriberCount = Number(info.subscribersCount || info.subscribers || info.participantCount || 0) || 0;
        const subscriberLabel = subscriberCount
          ? `${subscriberCount.toLocaleString()} subscriber${subscriberCount === 1 ? '' : 's'}`
          : '';
        chatSubtitleEl.textContent = [
          isMagicReadOnly ? 'Channel - read-only' : 'Channel',
          subscriberLabel,
        ].filter(Boolean).join(' · ');
        chatSubtitleEl.style.color = '#8696a0';
      } else
      {
        // presenceStatus + lastSeen come from the contacts table via getChatInfo
        if (info.presenceStatus) {
          _applyStoredPresence(state.activeChatId, info.presenceStatus, info.lastSeen);
        } else {
          // Fallback: phone number while waiting for presence data
          const ph = typeof _extractIdentityPhone === 'function'
            ? _extractIdentityPhone(info.phone, info.pn, info.phoneNumber, info.id)
            : (info.phone || (info.id && !info.id.endsWith('@lid') ? info.id.replace(/@.*/, '') : ''));
          if (ph && !_presenceCache[state.activeChatId]) {
            chatSubtitleEl.textContent = publicIdentityObfuscated && typeof obfuscatePublicIdentityText === 'function'
              ? obfuscatePublicIdentityText(ph)
              : (ph.startsWith('+') ? ph : '+' + ph);
            chatSubtitleEl.style.color = '#8696a0';
          } else if (String(info.id || state.activeChatId || '').endsWith('@lid') && !_presenceCache[state.activeChatId]) {
            chatSubtitleEl.textContent = '';
            chatSubtitleEl.style.color = '';
          }
        }
      }
    }
    // For groups: update subtitle â€” for community groups keep the community-aware label
    if (chatSubtitleEl && info.isGroup) {
      const communityMeta = state.communityMap?.[state.activeChatId] || null;
      const participants = info.participantCount || (Array.isArray(info.participants) ? info.participants.length : 0);
      const online = _groupOnlineCount[state.activeChatId] || 0;
      if (communityMeta) {
        chatSubtitleEl.textContent = typeof getCommunityHeaderSubtitle === 'function'
          ? getCommunityHeaderSubtitle(info, communityMeta, online)
          : (communityMeta.communityName || 'Community');
        chatSubtitleEl.style.color = '';
      } else if (participants > 0) {
        chatSubtitleEl.textContent = online > 0
          ? `${participants} participants, ${online} online`
          : `${participants} participants`;
        chatSubtitleEl.style.color = '';
      }
    }
    // Phone: never show raw JID strings (rawPhone already declared above)
    const channelSubscriberCount = Number(info.subscribersCount || info.subscribers || info.participantCount || 0) || 0;
    infoPhone.textContent = info.isGroup
      ? ''
      : (isNewsletter
        ? (channelSubscriberCount ? `${channelSubscriberCount.toLocaleString()} subscriber${channelSubscriberCount === 1 ? '' : 's'}` : 'Channel')
        : (rawPhone
          ? (publicIdentityObfuscated && typeof obfuscatePublicIdentityText === 'function'
            ? obfuscatePublicIdentityText(rawPhone)
            : (rawPhone.startsWith('+') ? rawPhone : '+' + rawPhone))
          : ''));

    // Avatar
    const infoPaneHeader = pane.querySelector('.info-pane-header');
    if (infoPaneHeader) {
      let avatarEl = infoPaneHeader.querySelector('.info-pane-avatar');
      if (!avatarEl) {
        avatarEl = document.createElement('div');
        avatarEl.className = 'info-pane-avatar';
        infoPaneHeader.prepend(avatarEl);
      }
      const picUrl = info.profilePicture || info.profilePicUrl;
      const displayName = safeResolvedDisplay
        || info.name
        || (typeof resolveContactDisplayName === 'function' ? resolveContactDisplayName(info.id || state.activeChatId) : '')
        || activeChat?.name
        || 'Unknown';
      const avatarTarget = info.id || state.activeChatId || '';
      avatarEl.dataset.avatarTarget = avatarTarget;
      avatarEl.dataset.initials = getInitial(displayName);
      avatarEl.innerHTML = '';
      avatarEl.textContent = getInitial(displayName);
      avatarEl.style.backgroundImage = '';
      if (picUrl) {
        avatarEl.textContent = '';
        avatarEl.style.backgroundImage = `url(${picUrl})`;
      } else if (avatarTarget) {
        fetchProfilePictureUrl(avatarTarget, { type: 'image' }).then((url) => {
          if (!url) return;
          if (avatarEl.dataset.avatarTarget !== avatarTarget) return;
          avatarEl.textContent = '';
          avatarEl.style.backgroundImage = `url(${url})`;
        }).catch(() => {});
      }
      avatarEl.onclick = null;
      avatarEl.classList.toggle('is-clickable', !!info.isGroup);
      if (info.isGroup) {
        avatarEl.title = 'Open group photo';
        avatarEl.onclick = (event) => {
          event.preventDefault();
          event.stopPropagation();
          if (typeof openActiveGroupPhoto === 'function') openActiveGroupPhoto();
        };
      } else {
        avatarEl.removeAttribute('title');
      }
    }

    // Remove any previously rendered action buttons
    if (infoPaneHeader) {
      const actions = infoPaneHeader.querySelector('#infoPaneActions');
      if (actions) actions.remove();
    }

    // Show tab bar. Preserve the current tab for same-chat refreshes, reset on chat switch.
    if (infoTabBar) {
      infoTabBar.classList.remove('d-none');
      infoTabBar.querySelectorAll('.info-tab').forEach(b => b.classList.remove('active'));
      const initialBtn = infoTabBar.querySelector(`[data-tab="${initialTab}"]`) || infoTabBar.querySelector('[data-tab="overview"]');
      if (initialBtn) initialBtn.classList.add('active');
    }

    // Build tab panels
    infoMeta.innerHTML = '';
    const panels = {};
    panelNames.forEach(name => {
      const div = document.createElement('div');
      div.className = 'info-tab-panel';
      div.dataset.tab = name;
      if (name === initialTab) div.classList.add('active');
      infoMeta.appendChild(div);
      panels[name] = div;
    });

    const tabLoaded = { overview: false, media: false, links: false, docs: false };

    function switchTab(tab) {
      panelNames.forEach(n => panels[n].classList.toggle('active', n === tab));
      if (infoTabBar) {
        infoTabBar.querySelectorAll('.info-tab').forEach(b => b.classList.toggle('active', b.dataset.tab === tab));
      }
      if (!tabLoaded[tab]) { tabLoaded[tab] = true; loadTabContent(tab); }
    }

    // Bind tab bar buttons (clone to clear old listeners)
    if (infoTabBar) {
      infoTabBar.querySelectorAll('.info-tab').forEach(btn => {
        const fresh = btn.cloneNode(true);
        btn.parentNode.replaceChild(fresh, btn);
        fresh.onclick = () => switchTab(fresh.dataset.tab);
      });
    }

    // â”€â”€ Overview â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
    function buildOverviewTab() {
      const p = panels.overview;
      p.style.cssText = 'padding:8px 0;';
      const _ovMyPhone = (state.sessions.find(s => s.sessionId === state.activeSessionId)?.phoneNumber || '').replace(/\D/g, '');
      const _ovAmIAdmin = !!(info.participants?.some(pt => {
        const pp = typeof _extractIdentityPhone === 'function'
          ? _extractIdentityPhone(pt.jid, pt.id, pt.phone, pt.pn)
          : (pt.jid || pt.id || '').replace(/@.*/, '').replace(/\D/g, '');
        return pp && pp === _ovMyPhone && (pt.isAdmin || pt.isSuperAdmin);
      })) || !!(state.user?.role === 'admin' || state.user?.role === 'super_admin');

      function infoRow(icon, text, multiline, onClick = null) {
        const row = document.createElement('div');
        row.className = 'info-detail-row';
        if (typeof onClick === 'function') {
          row.classList.add('is-clickable');
          row.tabIndex = 0;
          row.setAttribute('role', 'button');
          row.onclick = onClick;
          row.onkeydown = (event) => {
            if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault();
              onClick(event);
            }
          };
        }
        const iconEl = document.createElement('i');
        iconEl.className = `bi ${icon} info-detail-icon`;
        const textEl = document.createElement('span');
        textEl.className = 'info-detail-text' + (multiline ? ' multiline' : '');
        if (multiline && text && text.length > 120) {
          const shortText = text.slice(0, 120) + '...';
          textEl.textContent = shortText;
          let expanded = false;
          const toggle = document.createElement('span');
          toggle.textContent = ' Read more';
          toggle.style.cssText = 'color:#00a884;cursor:pointer;font-size:11px;display:block;margin-top:2px;';
          toggle.onclick = () => {
            expanded = !expanded;
            textEl.textContent = expanded ? text : shortText;
            textEl.appendChild(toggle);
            toggle.textContent = expanded ? ' Show less' : ' Read more';
          };
          textEl.appendChild(toggle);
        } else {
          textEl.textContent = text;
        }
        row.appendChild(iconEl);
        row.appendChild(textEl);
        if (typeof onClick === 'function') {
          const copyIcon = document.createElement('i');
          copyIcon.className = 'bi bi-clipboard info-detail-copy-icon';
          copyIcon.setAttribute('aria-hidden', 'true');
          row.appendChild(copyIcon);
        }
        return row;
      }

      function firstInfoText(...values) {
        const textFromValue = (value) => {
          if (value == null) return '';
          if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return String(value).trim();
          if (Array.isArray(value)) return value.map(textFromValue).find(Boolean) || '';
          if (typeof value === 'object') {
            return ['text', 'name', 'description', 'subject', 'title', 'handle', 'value', 'code']
              .map((key) => textFromValue(value[key]))
              .find(Boolean) || '';
          }
          return String(value).trim();
        };
        return values.map(textFromValue).find(Boolean) || '';
      }

      function communityAnnouncementDescription() {
        const isAnnouncementGroup = !!(info.isAnnouncement || info.announce || communityMeta?.isAnnouncement || communityMeta?.isCommunityAnnounce);
        if (!isAnnouncementGroup) return '';
        return firstInfoText(communityMeta?.communityDescription, communityMeta?.description);
      }

      function appendDescriptionRows(card) {
        const seen = new Set();
        const rows = [];
        const isAnnouncementGroup = !!(info.isAnnouncement || info.announce || communityMeta?.isAnnouncement || communityMeta?.isCommunityAnnounce);
        const add = (icon, label, ...values) => {
          const text = firstInfoText(...values);
          if (!text) return;
          const key = text.replace(/\s+/g, ' ').trim().toLowerCase();
          if (!key || seen.has(key)) return;
          seen.add(key);
          rows.push({ icon, text: label ? `${label}: ${text}` : text });
        };

        if (isNewsletter) {
          add('bi-card-text', 'Description', info.description, info.about, info.preview);
        } else if (info.isGroup) {
          if (isAnnouncementGroup) {
            add('bi-info-circle', 'Description', communityAnnouncementDescription(), info.description, info.about);
            add('bi-chat-square-text', 'Announcement info', info.description, info.about);
          } else {
            add('bi-info-circle', 'Group description', info.description, info.about);
          }
        } else {
          const businessDescription = info.businessProfile?.description || info.businessDescription || '';
          add('bi-briefcase', 'Business description', businessDescription);
          add('bi-chat-quote', 'About', info.description, info.about, info.status);
        }

        rows.forEach((row) => card.appendChild(infoRow(row.icon, row.text, true)));
      }

      // Details card
      const detailCard = document.createElement('div');
      detailCard.className = 'info-card';
      const visibleChatId = String(activeChatId || info.id || '').trim();
      const publicDirectInfo = publicIdentityObfuscated && !info.isGroup && !isNewsletter;
      if (visibleChatId && !publicDirectInfo) {
        detailCard.appendChild(infoRow('bi-hash', visibleChatId, true, () => {
          if (typeof copyChatIdToClipboard === 'function') copyChatIdToClipboard(visibleChatId);
        }));
      }
      if (isNewsletter) {
        const subscriberCount = Number(info.subscribersCount || info.subscribers || info.participantCount || 0) || 0;
        if (subscriberCount) {
          detailCard.appendChild(infoRow('bi-people', `${subscriberCount.toLocaleString()} subscriber${subscriberCount === 1 ? '' : 's'}`));
        }
        const adminCount = Number(info.adminCount || 0) || 0;
        if (adminCount) detailCard.appendChild(infoRow('bi-person-check', `${adminCount.toLocaleString()} admin${adminCount === 1 ? '' : 's'}`));
        const handle = firstInfoText(info.handle, info.threadMetadata?.handle);
        if (handle) detailCard.appendChild(infoRow('bi-at', handle.startsWith('@') ? handle : `@${handle}`));
        const invite = firstInfoText(info.inviteLink, info.invite, info.inviteCode);
        if (invite) detailCard.appendChild(infoRow('bi-link-45deg', invite, true));
        appendDescriptionRows(detailCard);
      } else if (!info.isGroup) {
        const phone = typeof _extractIdentityPhone === 'function'
          ? _extractIdentityPhone(info.phone, info.pn, info.phoneNumber, info.id)
          : (info.phone || (info.id ? info.id.replace(/@.*/, '') : ''));
        if (phone) {
          const displayPhone = publicDirectInfo && typeof obfuscatePublicIdentityText === 'function'
            ? obfuscatePublicIdentityText(phone)
            : (phone.startsWith('+') ? phone : `+${phone}`);
          detailCard.appendChild(infoRow('bi-telephone', displayPhone));
        }
        if (info.verifiedName && !publicDirectInfo) detailCard.appendChild(infoRow('bi-patch-check', `${info.verifiedName} (Business)`));
        if (!publicDirectInfo) appendDescriptionRows(detailCard);

        // Contact presence details (moved from chat list)
        const presStatus = info.presenceStatus || null;
        const lastSeen = info.lastSeen || null;
        if (presStatus || lastSeen) {
          const online = presStatus === 'available';
          const offline = presStatus === 'unavailable' || presStatus === 'away';
          let label = '';
          if (online) label = 'Online';
          else if (offline) label = 'Offline';
          else if (lastSeen) label = 'Last seen ' + _formatLastSeen(lastSeen);
          if (label) detailCard.appendChild(infoRow(online ? 'bi-activity' : 'bi-clock', label));
        }

        // Registration flag â€” only show "not registered" if explicitly confirmed false
        // (avoid false positives when the check fails due to network/rate limit)
        if (info.isRegistered === true) {
          // Registered â€” no need to show, it's the expected state
        } else if (info.isRegistered === false && info.registrationChecked === true) {
          detailCard.appendChild(infoRow('bi-shield-x', 'Not on WhatsApp'));
        }
      } else {
        const isAnnouncementGroup = !!(info.isAnnouncement || info.announce || communityMeta?.isAnnouncement || communityMeta?.isCommunityAnnounce);
        // For community announcement groups, show community name prominently
        if (communityMeta?.communityName && isAnnouncementGroup) {
          detailCard.appendChild(infoRow('bi-people-fill', communityMeta.communityName));
        }
        appendDescriptionRows(detailCard);
        if (communityMeta?.communityName && !isAnnouncementGroup) detailCard.appendChild(infoRow('bi-people-fill', `Community: ${communityMeta.communityName}`));
        if (isAnnouncementGroup) detailCard.appendChild(infoRow('bi-megaphone', 'Announcement group'));
        if (info.createdAt) {
          const created = Number(info.createdAt);
          const sec = created > 1e12 ? created / 1000 : created; // tolerate seconds vs milliseconds
          detailCard.appendChild(infoRow('bi-calendar', `Created ${new Date(sec * 1000).toLocaleDateString()}`));
        }
        if (info.owner) {
          const ownerMeta = _getParticipantIdentity(_findParticipantByTarget(info.participants, info.owner) || { jid: info.owner });
          detailCard.appendChild(infoRow('bi-person-circle', ownerMeta.label));
        }
      }
      if (detailCard.children.length) p.appendChild(detailCard);

      // Community subgroups â€” shown for community announcement groups
      if (info.isGroup && communityMeta && (info.isAnnouncement || info.announce || communityMeta.isAnnouncement || communityMeta.isCommunityAnnounce)) {
        const sgCard = document.createElement('div');
        sgCard.className = 'info-card';
        const sgHdr = document.createElement('div');
        sgHdr.className = 'info-section-hdr';
        sgHdr.innerHTML = '<span>Community Groups</span>';
        sgCard.appendChild(sgHdr);
        const sgList = document.createElement('div');
        sgList.style.cssText = 'padding:0 4px 4px;';
        sgList.innerHTML = '<div class="info-empty">Loading...</div>';
        sgCard.appendChild(sgList);
        p.appendChild(sgCard);

        const renderCommunityGroups = (groups = []) => _renderCompactGroupList(sgList, groups.map((group) => ({
          ...group,
          linkedParent: group?.linkedParent || group?.communityId || communityMeta.communityId || communityMeta.id || null,
          communityId: group?.communityId || group?.linkedParent || communityMeta.communityId || communityMeta.id || null,
        })), {
          emptyText: 'No linked groups.',
          title: 'Community Groups',
          subtitle: communityMeta.communityName || resolvedDisplay || 'Community',
          modalId: 'communityGroupsModal',
          activeChatId: state.activeChatId,
          allowJoin: false,
        });

        const knownGroups = Array.isArray(communityMeta.siblings) ? communityMeta.siblings : [];
        const mustRefreshGroups = typeof shouldForceCommunityGroupsRefresh === 'function'
          ? shouldForceCommunityGroupsRefresh(communityMeta, knownGroups)
          : false;
        if (knownGroups.length && !mustRefreshGroups) {
          renderCommunityGroups(knownGroups);
        } else {
          (async () => {
          try {
            const r = await apiFetch('/api/communities/linked', { method: 'POST', body: JSON.stringify({ sessionId: state.activeSessionId, jid: state.activeChatId }) });
            const d = await r.json();
            const groups = d.success ? (Array.isArray(d.data) ? d.data : (d.data?.groups || d.data?.linkedGroups || d.data?.subgroups || [])) : [];
            renderCommunityGroups(groups);
          } catch { sgList.innerHTML = '<div class="info-empty">Failed to load.</div>'; }
          })();
        }
      }

      // Common groups (1:1 only) â€” async load
      if (!info.isGroup && !isNewsletter) {
        const cgCard = document.createElement('div');
        cgCard.className = 'info-card';
        const cgHdr = document.createElement('div');
        cgHdr.className = 'info-section-hdr';
        cgHdr.innerHTML = '<span>Common Groups</span>';
        const cgList = document.createElement('div');
        cgList.style.cssText = 'padding:0 4px 4px;';
        cgList.innerHTML = '<div class="info-empty">Loading...</div>';
        cgCard.appendChild(cgHdr); cgCard.appendChild(cgList); p.appendChild(cgCard);
        (async () => {
          try {
            const r = await apiFetch('/api/groups', { method: 'POST', body: JSON.stringify({ sessionId: state.activeSessionId }) });
            const d = await r.json();
            const contactJid = info.id || state.activeChatId;
            const phone = typeof _extractIdentityPhone === 'function'
              ? _extractIdentityPhone(info.phone, info.pn, info.phoneNumber, contactJid)
              : (info.phone || contactJid.replace(/@.*/, ''));
            const contactAliases = new Set(typeof _collectIdentityAliases === 'function' ? _collectIdentityAliases(info) : [contactJid, phone].filter(Boolean));
            const allGroups = d.data?.groups || d.data || [];
            const commonGroups = allGroups.filter(g =>
              Array.isArray(g.participants) && g.participants.some((p) => {
                const aliases = typeof _collectIdentityAliases === 'function' ? _collectIdentityAliases(p) : [p.id, p.jid, p.phone, p.pn].filter(Boolean);
                return aliases.some((alias) => contactAliases.has(alias));
              })
            );
            _renderCompactGroupList(cgList, commonGroups, {
              emptyText: 'No common groups.',
              title: 'Common Groups',
              subtitle: resolvedDisplay || info.name || info.id || 'Contact',
              modalId: 'commonGroupsModal',
              activeChatId: state.activeChatId,
              allowJoin: false,
            });
          } catch { cgList.innerHTML = '<div class="info-empty">Failed to load.</div>'; }
        })();
      }

      // Recent activity (API log entries for this contact â€” 1:1 only)
      if (!info.isGroup && !isNewsletter) {
        const activityCard = document.createElement('div');
        activityCard.className = 'info-card';
        const actHdr = document.createElement('div');
        actHdr.className = 'info-section-hdr';
        actHdr.innerHTML = '<span>Recent Activity</span>';
        activityCard.appendChild(actHdr);
        const actList = document.createElement('div');
        actList.style.cssText = 'padding:0 4px 4px;';
        actList.innerHTML = '<div class="info-empty">Loading...</div>';
        activityCard.appendChild(actList);
        p.appendChild(activityCard);
        (async () => {
          try {
            const chatIdForLogs = info.id || state.activeChatId || '';
            const phone = typeof _extractIdentityPhone === 'function' ? _extractIdentityPhone(chatIdForLogs) : chatIdForLogs.replace(/@.*/, '');
            if (!phone) { actList.innerHTML = '<div class="info-empty">No recent activity.</div>'; return; }
            const r = await apiFetch(`/api/logs?sessionId=${encodeURIComponent(state.activeSessionId)}&search=${encodeURIComponent(phone)}&limit=5`);
            const d = await r.json();
            const logs = d.data?.logs || d.logs || [];
            actList.innerHTML = '';
            if (!logs.length) { actList.innerHTML = '<div class="info-empty">No recent activity.</div>'; return; }
            logs.forEach(log => {
              const item = document.createElement('div');
              item.className = 'info-detail-row';
              item.style.cssText = 'padding:6px 14px;border-top:1px solid var(--bg-3);';
              const ts = log.createdAt || log.timestamp || '';
              const tsStr = ts ? new Date(ts).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';
              const method = log.method || log.endpoint?.split('/').pop() || '';
              item.innerHTML = `<div style="font-size:12px;color:var(--text-1);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(method)}</div>${tsStr ? `<div style="font-size:11px;color:var(--text-2);margin-top:1px;">${tsStr}</div>` : ''}`;
              actList.appendChild(item);
            });
          } catch { actList.innerHTML = '<div class="info-empty">Could not load.</div>'; }
        })();
      }

      // Group settings / Edit contact button
      const actCard = document.createElement('div');
      actCard.className = 'info-card';
      if (info.isGroup) {
        const settingsBtn = document.createElement('button');
        settingsBtn.type = 'button';
        settingsBtn.className = 'info-action-btn';
        settingsBtn.innerHTML = _ovAmIAdmin
          ? '<i class="bi bi-gear"></i> Edit Group'
          : '<i class="bi bi-info-circle"></i> Group Details';
        settingsBtn.onclick = () => openGroupSettingsOverlay(info);
        actCard.appendChild(settingsBtn);
      } else if (isNewsletter) {
        const channelBtn = document.createElement('button');
        channelBtn.type = 'button';
        channelBtn.className = 'info-action-btn';
        channelBtn.innerHTML = '<i class="bi bi-broadcast-pin"></i> Channel info';
        channelBtn.disabled = true;
        actCard.appendChild(channelBtn);
      } else {
        const editBtn = document.createElement('button');
        editBtn.type = 'button';
        editBtn.className = 'info-action-btn';
        editBtn.innerHTML = '<i class="bi bi-person-gear"></i> Edit Contact';
        editBtn.onclick = () => {
          const chatId = state.activeChatId || '';
          const phone = typeof _extractIdentityPhone === 'function' ? _extractIdentityPhone(chatId) : chatId.replace(/@.*/, '');
          const contact = { jid: chatId, id: chatId, phone, name: info.name || phone };
          if (typeof openContactFromAnywhere === 'function') openContactFromAnywhere(contact);
          else if (typeof openContactDetailPanel === 'function') openContactDetailPanel(contact);
        };
        actCard.appendChild(editBtn);
      }
      p.appendChild(actCard);

      // Pending join requests â€” compact card above member list (admin + join approval enabled)
      const joinApprovalEnabled = !!(info.joinApproval || info.joinApprovalMode);
      if (info.isGroup && joinApprovalEnabled && _ovAmIAdmin) {
        const reqCard = document.createElement('div');
        reqCard.className = 'info-card';
        const reqHdr = document.createElement('div');
        reqHdr.className = 'info-section-hdr';
        reqHdr.innerHTML = '<span>Pending Requests</span>';
        reqCard.appendChild(reqHdr);
        const reqRow = document.createElement('div');
        reqRow.className = 'info-detail-row';
        reqRow.style.cssText = 'display:flex;align-items:center;justify-content:space-between;padding:10px 14px;border-top:1px solid var(--bg-3);';
        const reqCountEl = document.createElement('span');
        reqCountEl.style.cssText = 'font-size:13px;color:var(--text-2);';
        reqCountEl.textContent = 'Loading...';
        const manageBtn = document.createElement('button');
        manageBtn.type = 'button';
        manageBtn.textContent = 'Manage';
        manageBtn.style.cssText = 'background:#00a884;border:none;color:#111b21;border-radius:6px;padding:5px 12px;font-size:12px;font-weight:600;cursor:pointer;';
        manageBtn.onclick = () => openJoinRequestsModal(info);
        reqRow.appendChild(reqCountEl);
        reqRow.appendChild(manageBtn);
        reqCard.appendChild(reqRow);
        p.appendChild(reqCard);
        // Async: load count
        (async () => {
          try {
            const r = await apiFetch('/api/groups/requests', {
              method: 'POST',
              body: JSON.stringify({ sessionId: state.activeSessionId, groupId: state.activeChatId }),
            });
            const d = await r.json();
            const count = (d.data || []).length;
            reqCountEl.textContent = count ? `${count} pending` : 'No pending requests';
            reqCountEl.style.color = count ? '#e9edef' : '#8696a0';
            if (!count) manageBtn.style.display = 'none';
          } catch { reqCountEl.textContent = 'Could not load'; }
        })();
      }

      // Participants
      if (info.isGroup && Array.isArray(info.participants) && info.participants.length) {
        const MEMBER_PREVIEW_LIMIT = 4;
        const partCard = document.createElement('div');
        partCard.className = 'info-card';
        const partHdr = document.createElement('div');
        partHdr.className = 'info-section-hdr';
        partHdr.innerHTML =
          `<span>Members · ${info.participantCount || info.participants.length}</span>` +
          (_ovAmIAdmin ? `<span><button type="button" class="info-hdr-btn" id="btnAddMember">Add member</button></span>` : '');
        partCard.appendChild(partHdr);

        function buildParticipantItem(pt, container) {
          const identity = typeof getParticipantDisplayIdentity === 'function' ? getParticipantDisplayIdentity(pt) : null;
          const fallbackPhone = typeof _extractIdentityPhone === 'function' ? _extractIdentityPhone(pt.phone, pt.pn, pt.id, pt.jid) : '';
          const name = identity?.name || pt.name || (fallbackPhone ? `+${fallbackPhone}` : null) || 'Unknown';
          const sub = identity?.phone && name !== `+${identity.phone}` ? `+${identity.phone}` : null;
          const avatarUrl = identity?.profilePicture || pt.profilePicture || resolveContact(pt.id || pt.jid || pt.phone)?.profilePicture || null;
          const maskedName = publicIdentityObfuscated && typeof obfuscatePublicIdentityText === 'function' ? obfuscatePublicIdentityText(name) : name;
          const maskedSub = publicIdentityObfuscated && sub && typeof obfuscatePublicIdentityText === 'function' ? obfuscatePublicIdentityText(sub) : sub;
          const item = document.createElement('div');
          item.className = 'info-participant-item';
          item.innerHTML =
            `<div class="info-participant-avatar">${(avatarUrl && !publicIdentityObfuscated) ? '' : getInitial(maskedName || '?')}</div>` +
            `<div class="info-participant-info">` +
            `<div class="info-participant-name" style="display:flex;align-items:center;gap:4px;">${escapeHtml(maskedName)}` +
            (pt.isAdmin ? `<span style="font-size:10px;background:#00a884;color:#111b21;border-radius:4px;padding:1px 5px;margin-left:4px;">Admin</span>` : '') +
            `</div>` +
            (maskedSub ? `<div class="info-participant-role" style="color:var(--text-2)">${escapeHtml(maskedSub)}</div>` : '') +
            `</div>`;
          const avatar = item.querySelector('.info-participant-avatar');
          if (avatar) {
            populateAvatarElement(avatar, {
              displayName: maskedName,
              pictureUrl: publicIdentityObfuscated ? null : avatarUrl,
              target: publicIdentityObfuscated ? '' : (identity?.jid || pt.id || pt.jid || pt.phone || ''),
              type: 'preview',
            });
          }
          const viewOnlyMagicActionsBlocked = typeof isViewOnlyMagicLink === 'function' && isViewOnlyMagicLink();
          item.style.cursor = (publicIdentityObfuscated || viewOnlyMagicActionsBlocked) ? 'default' : 'pointer';
          item.onclick = (publicIdentityObfuscated || viewOnlyMagicActionsBlocked) ? null : ((e) => openParticipantMenu(pt, info, e));
          container.appendChild(item);
        }

        const partList = document.createElement('div');
        partList.className = 'info-participant-list';
        partList.style.padding = '0 4px 6px';
        const visible = _buildParticipantPreviewRows(info.participants, MEMBER_PREVIEW_LIMIT);
        visible.forEach(pt => buildParticipantItem(pt, partList));
        partCard.appendChild(partList);

        if (info.participants.length > MEMBER_PREVIEW_LIMIT) {
          const showAllBtn = document.createElement('button');
          showAllBtn.type = 'button';
          showAllBtn.className = 'info-hdr-btn';
          showAllBtn.style.cssText = 'display:block;width:calc(100% - 28px);margin:4px 14px 10px;text-align:center;';
          showAllBtn.textContent = `View all ${info.participantCount || info.participants.length} members`;
          showAllBtn.onclick = () => openAllMembersPopup(info);
          partCard.appendChild(showAllBtn);
        }

        p.appendChild(partCard);
        const addBtn = document.getElementById('btnAddMember');
        if (addBtn) addBtn.onclick = () => addGroupMembersPrompt();
      }

      if (isNewsletter) {
        const SUBSCRIBER_PREVIEW_LIMIT = 4;
        const subscribers = Array.isArray(info.participants) && info.participants.length
          ? info.participants
          : (Array.isArray(info.participantsObserved) ? info.participantsObserved : []);
        const subscriberCount = Number(info.subscribersCount || info.subscribers || info.participantCount || 0) || subscribers.length;
        const subCard = document.createElement('div');
        subCard.className = 'info-card';
        const subHdr = document.createElement('div');
        subHdr.className = 'info-section-hdr';
        subHdr.innerHTML = `<span>Subscribers${subscriberCount ? ` · ${subscriberCount.toLocaleString()}` : ''}</span>`;
        subCard.appendChild(subHdr);

        const subList = document.createElement('div');
        subList.className = 'info-participant-list';
        subList.style.padding = '0 4px 6px';

        function buildSubscriberItem(pt, container) {
          const identity = typeof getParticipantDisplayIdentity === 'function' ? getParticipantDisplayIdentity(pt) : null;
          const fallbackPhone = typeof _extractIdentityPhone === 'function' ? _extractIdentityPhone(pt.phone, pt.pn, pt.id, pt.jid) : '';
          const cleanName = pt.name && !String(pt.name).includes('@') ? pt.name : '';
          const name = identity?.name || cleanName || (fallbackPhone ? `+${fallbackPhone}` : null) || 'Unknown';
          const role = String(pt.role || '').trim().toUpperCase();
          const sub = identity?.phone && name !== `+${identity.phone}` ? `+${identity.phone}` : (role || 'Observed subscriber');
          const avatarUrl = identity?.profilePicture || pt.profilePicture || pt.profilePicUrl || null;
          const displayName = publicIdentityObfuscated && typeof obfuscatePublicIdentityText === 'function'
            ? obfuscatePublicIdentityText(name)
            : name;
          const displaySub = publicIdentityObfuscated && sub && typeof obfuscatePublicIdentityText === 'function'
            ? obfuscatePublicIdentityText(sub)
            : sub;
          const item = document.createElement('div');
          item.className = 'info-participant-item';
          item.innerHTML =
            `<div class="info-participant-avatar">${(avatarUrl && !publicIdentityObfuscated) ? '' : getInitial(displayName || '?')}</div>` +
            `<div class="info-participant-info">` +
            `<div class="info-participant-name" style="display:flex;align-items:center;gap:4px;">${escapeHtml(displayName)}` +
            (role === 'ADMIN' || role === 'OWNER' ? `<span style="font-size:10px;background:#00a884;color:#111b21;border-radius:4px;padding:1px 5px;margin-left:4px;">${escapeHtml(role === 'OWNER' ? 'Owner' : 'Admin')}</span>` : '') +
            `</div>` +
            (displaySub ? `<div class="info-participant-role" style="color:var(--text-2)">${escapeHtml(displaySub)}</div>` : '') +
            `</div>`;
          const avatar = item.querySelector('.info-participant-avatar');
          if (avatar && typeof populateAvatarElement === 'function') {
            populateAvatarElement(avatar, {
              displayName,
              pictureUrl: publicIdentityObfuscated ? null : avatarUrl,
              target: publicIdentityObfuscated ? '' : (identity?.jid || pt.id || pt.jid || pt.phone || ''),
              type: 'preview',
            });
          }
          container.appendChild(item);
        }

        if (subscribers.length) {
          subscribers.slice(0, SUBSCRIBER_PREVIEW_LIMIT).forEach((subscriber) => buildSubscriberItem(subscriber, subList));
        } else {
          subList.innerHTML = '<div class="info-empty">No observed subscriber rows yet.</div>';
        }
        subCard.appendChild(subList);

        if (subscribers.length > SUBSCRIBER_PREVIEW_LIMIT && typeof openAllMembersPopup === 'function') {
          const showAllBtn = document.createElement('button');
          showAllBtn.type = 'button';
          showAllBtn.className = 'info-hdr-btn';
          showAllBtn.style.cssText = 'display:block;width:calc(100% - 28px);margin:4px 14px 10px;text-align:center;';
          showAllBtn.textContent = `View all ${subscribers.length.toLocaleString()} observed subscribers`;
          showAllBtn.onclick = () => openAllMembersPopup({
            ...info,
            isGroup: false,
            isNewsletter: true,
            participants: subscribers,
            participantCount: subscriberCount,
          });
          subCard.appendChild(showAllBtn);
        }

        p.appendChild(subCard);
      }

      // (Join requests card moved above participants – see above)

      // ── Security / System settings card ──────────────────
      if (!isNewsletter) {
        const secCard = document.createElement('div');
        secCard.className = 'info-card';
        const secHdr = document.createElement('div');
        secHdr.className = 'info-section-hdr';
        secHdr.innerHTML = '<span>Security</span>';
        secCard.appendChild(secHdr);
        const disappearingSecs = info.disappearingDuration || (state.disappearingByChat?.[activeChatId] || 0);
        const _dmLabel = disappearingSecs === 86400 ? '24 hours' : disappearingSecs === 604800 ? '7 days' : disappearingSecs === 2592000 ? '30 days' : disappearingSecs > 0 ? (disappearingSecs + 's') : 'Off';
        const dmRow = document.createElement('div');
        dmRow.className = 'info-detail-row';
        dmRow.style.cssText = 'display:flex;align-items:center;justify-content:space-between;padding:10px 14px;border-top:1px solid var(--bg-3);cursor:pointer;';
        dmRow.innerHTML = '<div style="display:flex;align-items:center;gap:8px;"><i class="bi bi-clock-history" style="font-size:15px;color:var(--text-2);"></i><span style="font-size:13px;color:var(--text-1);">Disappearing messages</span></div><span style="font-size:12px;color:' + (disappearingSecs > 0 ? '#00a884' : 'var(--text-2)') + ';">'+_dmLabel+' <i class="bi bi-chevron-right" style="font-size:11px;"></i></span>';
        dmRow.onclick = () => { if (typeof openDisappearingOptions === 'function') openDisappearingOptions(); else showToast('Not available'); };
        secCard.appendChild(dmRow);
        const e2eRow = document.createElement('div');
        e2eRow.className = 'info-detail-row';
        e2eRow.style.cssText = 'display:flex;align-items:flex-start;gap:8px;padding:10px 14px;border-top:1px solid var(--bg-3);';
        e2eRow.innerHTML = '<i class="bi bi-lock-fill" style="font-size:14px;color:#00a884;flex-shrink:0;margin-top:1px;"></i><span style="font-size:12px;color:var(--text-2);line-height:1.5;">Messages are end-to-end encrypted. No one outside this chat can read them.</span>';
        secCard.appendChild(e2eRow);
        p.appendChild(secCard);
      }

    }

    // â”€â”€ Media â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
    function buildMediaTab() {
      const p = panels.media;
      const grid = document.createElement('div');
      grid.className = 'info-media-grid';
      p.appendChild(grid);
      const loadMoreBtn = document.createElement('button');
      loadMoreBtn.type = 'button';
      loadMoreBtn.className = 'info-load-more';
      loadMoreBtn.textContent = 'Load more';
      loadMoreBtn.style.display = 'none';
      p.appendChild(loadMoreBtn);
      let cursor = null;
      async function loadMedia(cur) {
        if (!cur) grid.innerHTML = '<div style="grid-column:1/-1;" class="info-empty">Loading...</div>';
        try {
          const r = await apiFetch('/api/chats/messages/media', {
            method: 'POST',
            body: JSON.stringify({ sessionId: state.activeSessionId, chatId: state.activeChatId, limit: 30, cursor: cur }),
          });
          const d = await r.json();
          if (!cur) grid.innerHTML = '';
          const msgs = (d.data?.messages || []).filter(m => m.type !== 'document');
          if (!msgs.length && !cur) {
            grid.innerHTML = '<div style="grid-column:1/-1;" class="info-empty">No media shared yet.</div>';
            return;
          }
          msgs.forEach(m => {
            const cell = document.createElement('div');
            cell.className = 'info-media-cell';
            if (m.thumbnail) {
              const img = document.createElement('img');
              img.src = m.thumbnail;
              img.style.cssText = 'width:100%;height:100%;object-fit:cover;';
              cell.appendChild(img);
            } else {
              cell.innerHTML = `<i class="bi bi-${m.type === 'video' ? 'camera-video' : 'image'}" style="font-size:20px;color:var(--text-2);"></i>`;
            }
            if (m.type === 'video') {
              const badge = document.createElement('div');
              badge.className = 'info-media-video-badge';
              badge.innerHTML = '<i class="bi bi-play-fill"></i>';
              cell.appendChild(badge);
            }
            cell.onclick = async () => {
              cell.style.opacity = '0.6';
              try {
                const media = await _getOrFetchMessageMedia(m);
                openMediaLightbox({
                  src: media.url,
                  type: m.type === 'video' ? 'video' : 'image',
                  filename: media.filename || m.filename || '',
                  downloadUrl: media.url,
                });
              } catch {
                showToast('Failed to load media');
              }
              cell.style.opacity = '1';
            };
            grid.appendChild(cell);
          });
          cursor = d.data?.cursor || null;
          loadMoreBtn.style.display = d.data?.hasMore ? 'block' : 'none';
        } catch { grid.innerHTML = '<div style="grid-column:1/-1;" class="info-empty">Failed to load media.</div>'; }
      }
      loadMoreBtn.onclick = () => loadMedia(cursor);
      loadMedia(null);
    }

    // â”€â”€ Links â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
    function buildLinksTab() {
      const p = panels.links;
      p.innerHTML = '<div class="info-empty">Loading...</div>';
      (async () => {
        try {
          const r = await apiFetch('/api/chats/messages', {
            method: 'POST',
            body: JSON.stringify({ sessionId: state.activeSessionId, chatId: state.activeChatId, limit: 100 }),
          });
          const d = await r.json();
          const urlRe = /https?:\/\/[^\s]+/g;
          const links = [];
          (d.data?.messages || []).forEach(m => {
            if (!m.text) return;
            const found = m.text.match(urlRe);
            if (found) found.forEach(url => links.push({ url, time: m.timestamp }));
          });
          p.innerHTML = '';
          if (!links.length) { p.innerHTML = '<div class="info-empty">No links shared yet.</div>'; return; }
          [...links].reverse().forEach(l => {
            let domain = l.url;
            try { domain = new URL(l.url).hostname; } catch {}
            const item = document.createElement('div');
            item.className = 'info-link-item';
            item.innerHTML =
              `<div class="info-link-icon"><i class="bi bi-link-45deg"></i></div>` +
              `<div class="info-link-body">` +
              `<div class="info-link-domain">${escapeHtml(domain)}</div>` +
              `<div class="info-link-url">${escapeHtml(l.url)}</div>` +
              `</div>`;
            item.onclick = () => window.open(l.url, '_blank');
            p.appendChild(item);
          });
        } catch { p.innerHTML = '<div class="info-empty">Failed to load links.</div>'; }
      })();
    }

    // â”€â”€ Docs â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
    function buildDocsTab() {
      const p = panels.docs;
      p.innerHTML = '<div class="info-empty">Loading...</div>';
      (async () => {
        try {
          const r = await apiFetch('/api/chats/messages/media', {
            method: 'POST',
            body: JSON.stringify({ sessionId: state.activeSessionId, chatId: state.activeChatId, limit: 50, cursor: null }),
          });
          const d = await r.json();
          const docs = (d.data?.messages || []).filter(m => m.type === 'document');
          p.innerHTML = '';
          if (!docs.length) { p.innerHTML = '<div class="info-empty">No documents shared yet.</div>'; return; }
          docs.forEach(m => {
            const item = document.createElement('div');
            item.className = 'info-doc-item';
            item.innerHTML =
              `<div class="info-doc-icon"><i class="bi bi-file-earmark-text"></i></div>` +
              `<div class="info-doc-body">` +
              `<div class="info-doc-name">${escapeHtml(m.filename || 'Document')}</div>` +
              `<div class="info-doc-meta">${escapeHtml(m.type)}</div>` +
              `</div>`;
            const dlBtn = document.createElement('button');
            dlBtn.type = 'button';
            dlBtn.className = 'info-doc-dl';
            dlBtn.innerHTML = '<i class="bi bi-download"></i>';
            dlBtn.onclick = async () => {
              dlBtn.disabled = true;
              try {
                const media = await _getOrFetchMessageMedia(m);
                await _triggerBrowserDownload(media.url, media.filename || m.filename || 'document');
              } catch {
                showToast('Download failed');
              } finally {
                dlBtn.disabled = false;
              }
            };
            item.appendChild(dlBtn);
            p.appendChild(item);
          });
        } catch { p.innerHTML = '<div class="info-empty">Failed to load documents.</div>'; }
      })();
    }

    function loadTabContent(tab) {
      if (tab === 'overview') buildOverviewTab();
      else if (tab === 'media') buildMediaTab();
      else if (tab === 'links') buildLinksTab();
      else if (tab === 'docs') buildDocsTab();
      else if (tab === 'access') buildAccessTab();
    }

    // â”€â”€ Access tab â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
    async function buildAccessTab() {
      const p = panels.access;
      p.style.cssText = 'padding:8px 0;';
      p.innerHTML = '<div class="info-card"><div style="font-size:13px;font-weight:600;color:var(--text-1);margin-bottom:6px;">Links</div><div style="font-size:12px;color:var(--text-2);line-height:1.6;">Create and manage links for this chat from the link tools.</div></div>';
    }

    // Load the selected tab immediately.
    tabLoaded[initialTab] = true;
    loadTabContent(initialTab);
    if (typeof updateInputEnabled === 'function') updateInputEnabled();
}



function openGroupSettingsOverlay(info) {
  if (window.MAGIC_MODE) {
    if (typeof showToast === 'function') showToast('Viewer');
    return;
  }
  if (info.joinApprovalMode !== undefined && info.joinApproval === undefined) info.joinApproval = !!info.joinApprovalMode;
  if (info.announce !== undefined && info.restrict === undefined) info.restrict = !!info.announce;
  const activeGroupId = String(state.activeChatId || info.id || '').trim();
  const communityMeta = state.communityMap?.[activeGroupId] || null;
  const isAnnouncementGroup = !!(info.isAnnouncement || info.announce || communityMeta?.isAnnouncement || communityMeta?.isCommunityAnnounce);
  const communityId = String(communityMeta?.communityId || communityMeta?.id || '').trim();
  const firstText = (...values) => values.map((value) => String(value || '').trim()).find(Boolean) || '';
  const communityDescription = () => (isAnnouncementGroup ? firstText(communityMeta?.communityDescription, communityMeta?.description) : '');
  const currentDescription = () => communityDescription() || firstText(info.description, info.about);
  const setCommunityDescriptionLocal = (description) => {
    if (!communityId || !state.communityMap || typeof state.communityMap !== 'object') return;
    Object.values(state.communityMap).forEach((entry) => {
      if (!entry || typeof entry !== 'object') return;
      if (String(entry.communityId || entry.id || '').trim() !== communityId) return;
      entry.communityDescription = description;
      entry.description = description;
    });
  };

  const _myPhone = (state.sessions.find(s => s.sessionId === state.activeSessionId)?.phoneNumber || '').replace(/^\+/, '').replace(/\D/g, '');
  const _appIsAdmin = state.user?.role === 'admin' || state.user?.role === 'super_admin';
  const amIAdmin = _appIsAdmin || !!(info.participants?.some(p => {
    const pPhone = typeof _extractIdentityPhone === 'function'
      ? _extractIdentityPhone(p.jid, p.id, p.phone, p.pn)
      : (p.jid || p.id || '').replace(/@.*/, '').replace(/^\+/, '').replace(/\D/g, '');
    return pPhone && pPhone === _myPhone && (p.isAdmin || p.isSuperAdmin);
  })) || !!(info.owner && (typeof _extractIdentityPhone === 'function' ? _extractIdentityPhone(info.owner) : info.owner.replace(/@.*/, '').replace(/^\+/, '').replace(/\D/g, '')) === _myPhone);

  const { overlay, card, body } = _mkOverlay({
    id: 'groupSettingsOverlay',
    title: 'Group Settings',
    subtitle: info.name || info.subject || '',
    top: true,
    zIndex: 9000,
    noBackdropClose: true,
  });
  card.classList.add('group-settings-card');
  body.classList.add('group-settings-body');

  // â”€â”€ Shared helpers â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
  function styledInput(val, placeholder, isTextarea) {
    const el = document.createElement(isTextarea ? 'textarea' : 'input');
    if (!isTextarea) el.type = 'text';
    el.value = val || '';
    el.placeholder = placeholder || '';
    if (isTextarea) { el.rows = 3; el.style.resize = 'vertical'; }
    el.style.cssText = 'width:100%;background:var(--bg-3);border:1px solid var(--bg-3);border-radius:8px;padding:8px 12px;color:var(--text-1);font-size:13px;outline:none;box-sizing:border-box;';
    return el;
  }
  function fieldGroup(label, el, hint) {
    const wrap = document.createElement('div');
    wrap.style.cssText = 'margin-bottom:14px;';
    const lbl = document.createElement('div');
    lbl.style.cssText = 'font-size:12px;color:var(--text-2);margin-bottom:4px;';
    lbl.textContent = label;
    wrap.appendChild(lbl);
    wrap.appendChild(el);
    if (hint) {
      const h = document.createElement('div');
      h.style.cssText = 'font-size:11px;color:#6b7280;margin-top:3px;';
      h.textContent = hint;
      wrap.appendChild(h);
    }
    return wrap;
  }
  function toggleRow(label, desc, currentVal, onToggle) {
    const wrap = document.createElement('div');
    wrap.style.cssText = 'display:flex;align-items:flex-start;justify-content:space-between;padding:10px 0;border-bottom:1px solid var(--bg-3);';
    const infoDiv = document.createElement('div');
    infoDiv.innerHTML = `<div style="font-size:13px;color:var(--text-1);margin-bottom:2px;">${label}</div><div style="font-size:11px;color:var(--text-2);">${desc}</div>`;
    const tog = document.createElement('label');
    tog.style.cssText = 'position:relative;display:inline-block;width:42px;height:22px;flex-shrink:0;margin-left:12px;';
    const inp = document.createElement('input');
    inp.type = 'checkbox'; inp.checked = !!currentVal;
    inp.style.cssText = 'opacity:0;width:0;height:0;position:absolute;';
    const slider = document.createElement('span');
    slider.style.cssText = `position:absolute;inset:0;border-radius:22px;cursor:pointer;transition:.2s;background:${inp.checked ? '#00a884' : 'var(--bg-4)'};`;
    const knob = document.createElement('span');
    knob.style.cssText = `position:absolute;width:16px;height:16px;border-radius:50%;background:#fff;top:3px;transition:.2s;left:${inp.checked ? '22px' : '3px'};`;
    slider.appendChild(knob);
    inp.onchange = () => {
      slider.style.background = inp.checked ? '#00a884' : 'var(--bg-4)';
      knob.style.left = inp.checked ? '22px' : '3px';
      onToggle(inp.checked);
    };
    tog.appendChild(inp); tog.appendChild(slider);
    wrap.appendChild(infoDiv); wrap.appendChild(tog);
    return wrap;
  }

  // â”€â”€ Tabs UI (replaces accordion) â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
  body.style.cssText = 'padding:0;display:flex;flex-direction:column;overflow:hidden;';

  const tabBar = document.createElement('div');
  tabBar.style.cssText =
    'display:flex;gap:6px;padding:10px 14px;border-bottom:1px solid var(--bg-3);background:var(--bg-1);flex-shrink:0;overflow-x:auto;';

  const pane = document.createElement('div');
  pane.style.cssText = 'padding:14px;overflow-y:auto;flex:1;min-height:0;';

  body.appendChild(tabBar);
  body.appendChild(pane);

  // Keep the modal focused on profile editing plus core group settings.
  const tabDefs = [
    { id: 'overview',  label: 'Profile',    icon: 'bi-pencil-square', admin: false },
    { id: 'settings',  label: 'Settings',   icon: 'bi-sliders',       admin: true  },
  ].filter(t => t.admin ? amIAdmin : true);

  let activeTab = tabDefs[0]?.id || 'overview';

  function setActive(id) {
    activeTab = id;
    tabBar.querySelectorAll('button[data-tab]').forEach(b => {
      const on = b.dataset.tab === id;
      b.style.color = on ? '#111b21' : '#8696a0';
      b.style.background = on ? '#00a884' : 'var(--bg-2)';
      b.style.borderColor = on ? '#00a884' : 'var(--bg-3)';
    });
    renderTab();
  }

  function tabBtn(def) {
    const b = document.createElement('button');
    b.type = 'button';
    b.dataset.tab = def.id;
    b.style.cssText =
      'background:var(--bg-2);border:1px solid var(--bg-3);border-radius:999px;padding:6px 12px;color:var(--text-2);cursor:pointer;font-size:12px;white-space:nowrap;display:flex;align-items:center;gap:6px;';
    b.innerHTML = `<i class="bi ${def.icon}"></i>${def.label}`;
    b.onclick = () => setActive(def.id);
    return b;
  }

  tabDefs.forEach(def => tabBar.appendChild(tabBtn(def)));

  function emptyWithMsg(msg) {
    pane.innerHTML = '';
    const d = document.createElement('div');
    d.style.cssText = 'color:var(--text-2);font-size:13px;';
    d.textContent = msg;
    pane.appendChild(d);
  }

  async function loadAutomationRulesInto(el) {
    el.innerHTML = '';
    const hint = document.createElement('div');
    hint.style.cssText = 'color:var(--text-2);font-size:12px;padding:8px 0 4px;';
    hint.textContent = 'Automation flows now run from the dedicated builder.';
    const openBtn = document.createElement('button');
    openBtn.type = 'button';
    openBtn.style.cssText = 'margin-top:10px;background:var(--bg-3);border:1px solid var(--bg-4);color:var(--text-1);border-radius:6px;padding:7px 14px;font-size:12px;cursor:pointer;width:100%;';
    openBtn.textContent = 'Open Automation Builder';
    openBtn.onclick = () => {
      const params = new URLSearchParams();
      if (state.activeSessionId) params.set('session', state.activeSessionId);
      window.location.href = `/automation${params.toString() ? `?${params}` : ''}`;
    };
    el.append(hint, openBtn);
  }

  let gatekeeperLoaded = false;

  function renderOverview() {
    const iconPreview = document.createElement('div');
    iconPreview.style.cssText = 'width:64px;height:64px;border-radius:50%;background:var(--bg-3);overflow:hidden;display:flex;align-items:center;justify-content:center;flex-shrink:0;color:var(--text-1);margin-bottom:12px;font-size:22px;';
    if (info.profilePicture) {
      const img = document.createElement('img');
      img.src = info.profilePicture;
      img.style.cssText = 'width:100%;height:100%;object-fit:cover;';
      img.onerror = () => { iconPreview.textContent = getInitial(info.name || info.subject || '?'); };
      iconPreview.appendChild(img);
    } else {
      iconPreview.textContent = getInitial(info.name || info.subject || '?');
    }

    const nameEl = document.createElement('div');
    nameEl.style.cssText = 'font-size:14px;font-weight:700;color:var(--text-1);margin-bottom:4px;';
    nameEl.textContent = info.name || info.subject || 'Group';

    const descEl = document.createElement('div');
    descEl.style.cssText = 'font-size:12px;color:var(--text-2);margin-bottom:12px;line-height:1.4;';
    const descText = currentDescription();
    if (descText) {
      const maxLen = 120;
      const needsTrunc = descText.length > maxLen;
      const shortText = needsTrunc ? descText.slice(0, maxLen) + '...' : descText;
      const textNode = document.createElement('span');
      textNode.textContent = shortText;
      descEl.appendChild(textNode);
      if (needsTrunc) {
        const toggle = document.createElement('span');
        toggle.textContent = ' Read more';
        toggle.style.cssText = 'color:#00a884;cursor:pointer;font-size:11px;';
        let expanded = false;
        toggle.onclick = () => {
          expanded = !expanded;
          textNode.textContent = expanded ? descText : shortText;
          toggle.textContent = expanded ? ' Show less' : ' Read more';
        };
        descEl.appendChild(toggle);
      }
    } else {
      descEl.textContent = 'No description';
    }

    const grid = document.createElement('div');
    grid.style.cssText = 'display:flex;flex-direction:column;gap:10px;margin-top:4px;';
    const ownerJid = info.owner || '';
    if (ownerJid) {
      const ownerPt = _findParticipantByTarget(info.participants, ownerJid) || { jid: ownerJid };
      const ownerMeta = _getParticipantIdentity(ownerPt);
      const row = document.createElement('div');
      row.style.cssText = 'display:flex;gap:10px;align-items:center;padding:10px 12px;border:1px solid var(--bg-3);border-radius:10px;background:var(--bg-0);';
      const ownerLabelEl = document.createElement('span');
      ownerLabelEl.style.cssText = 'color:var(--text-2);font-size:12px;flex-shrink:0;min-width:44px;';
      ownerLabelEl.innerHTML = '<i class="bi bi-person-circle" style="margin-right:4px;"></i>Owner';
      const ownerDisplayName = publicIdentityObfuscated && typeof obfuscatePublicIdentityText === 'function'
        ? obfuscatePublicIdentityText(ownerMeta.name)
        : ownerMeta.name;
      const ownerDisplayPhone = publicIdentityObfuscated && ownerMeta.phone && typeof obfuscatePublicIdentityText === 'function'
        ? obfuscatePublicIdentityText(ownerMeta.phone)
        : ownerMeta.phone;
      const ownerAvatar = document.createElement('div');
      ownerAvatar.style.cssText = 'width:28px;height:28px;border-radius:50%;background:var(--bg-3);flex-shrink:0;display:flex;align-items:center;justify-content:center;font-size:12px;font-weight:600;color:var(--text-1);overflow:hidden;';
      const ownerAvatarUrl = ownerPt.profilePicture || null;
      if (ownerAvatarUrl && !publicIdentityObfuscated) {
        const oImg = document.createElement('img'); oImg.src = ownerAvatarUrl;
        oImg.style.cssText = 'width:100%;height:100%;object-fit:cover;';
        oImg.onerror = () => { ownerAvatar.innerHTML = ''; ownerAvatar.textContent = getInitial(ownerDisplayName || '?'); };
        ownerAvatar.appendChild(oImg);
      } else { ownerAvatar.textContent = getInitial(ownerDisplayName || '?'); }
      const ownerInfo = document.createElement('div');
      ownerInfo.style.cssText = 'flex:1;min-width:0;';
      ownerInfo.innerHTML =
        `<div style="font-size:12px;color:var(--text-1);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(ownerDisplayName)}</div>` +
        (ownerDisplayPhone ? `<div style="font-size:11px;color:var(--text-2);">${escapeHtml(publicIdentityObfuscated ? ownerDisplayPhone : ('+' + ownerDisplayPhone))}</div>` : '');
      row.appendChild(ownerLabelEl);
      row.appendChild(ownerAvatar);
      row.appendChild(ownerInfo);
      grid.appendChild(row);
    }

    if (info.joinApproval != null) {
      const row = document.createElement('div');
      row.style.cssText = 'display:flex;gap:10px;align-items:center;justify-content:space-between;padding:10px 12px;border:1px solid var(--bg-3);border-radius:10px;background:var(--bg-0);';
      row.innerHTML = `<span style="color:var(--text-2);font-size:12px;"><i class="bi bi-door-open" style="margin-right:6px;"></i>Join approval</span><span style="color:var(--text-1);font-size:12px;">${info.joinApproval ? 'Required' : 'Open'}</span>`;
      grid.appendChild(row);
    }

    if (info.restrict != null) {
      const row = document.createElement('div');
      row.style.cssText = 'display:flex;gap:10px;align-items:center;justify-content:space-between;padding:10px 12px;border:1px solid var(--bg-3);border-radius:10px;background:var(--bg-0);';
      row.innerHTML = `<span style="color:var(--text-2);font-size:12px;"><i class="bi bi-chat-dots" style="margin-right:6px;"></i>Restrict messages</span><span style="color:var(--text-1);font-size:12px;">${info.restrict ? 'Admins only' : 'All members'}</span>`;
      grid.appendChild(row);
    }

    pane.innerHTML = '';
    if (!amIAdmin) {
      pane.appendChild(iconPreview);
      pane.appendChild(nameEl);
      pane.appendChild(descEl);
      pane.appendChild(grid);
      const hint = document.createElement('div');
      hint.style.cssText = 'margin-top:12px;padding:10px 12px;border:1px solid var(--bg-3);border-radius:10px;background:var(--bg-0);font-size:12px;color:var(--text-2);';
      hint.textContent = 'Only group admins can change settings.';
      pane.appendChild(hint);
    }

    if (amIAdmin) {
      const editSection = document.createElement('div');
      editSection.style.cssText = 'padding:14px;border:1px solid var(--bg-3);border-radius:14px;background:var(--bg-0);';
      const editTitle = document.createElement('div');
      editTitle.style.cssText = 'font-size:11px;font-weight:600;color:var(--text-2);text-transform:uppercase;letter-spacing:0.5px;margin-bottom:10px;';
      editTitle.innerHTML = '<i class="bi bi-pencil-square" style="margin-right:5px;"></i>Edit profile';
      editSection.appendChild(editTitle);

      const iconWrapEdit = document.createElement('div');
      iconWrapEdit.style.cssText = 'display:flex;align-items:center;gap:12px;margin-bottom:14px;';
      const iconPreviewEdit = document.createElement('div');
      iconPreviewEdit.style.cssText = 'width:48px;height:48px;border-radius:50%;background:var(--bg-3);overflow:hidden;display:flex;align-items:center;justify-content:center;font-size:18px;flex-shrink:0;color:var(--text-1);';
      if (info.profilePicture) {
        const eImg = document.createElement('img'); eImg.src = info.profilePicture;
        eImg.style.cssText = 'width:100%;height:100%;object-fit:cover;';
        eImg.onerror = () => { iconPreviewEdit.textContent = getInitial(info.name || '?'); };
        iconPreviewEdit.appendChild(eImg);
      } else { iconPreviewEdit.textContent = getInitial(info.name || '?'); }
      const iconFileInputEdit = document.createElement('input');
      iconFileInputEdit.type = 'file'; iconFileInputEdit.accept = 'image/*'; iconFileInputEdit.style.display = 'none';
      const iconBtnEdit = document.createElement('button'); iconBtnEdit.type = 'button';
      iconBtnEdit.textContent = 'Change Icon';
      iconBtnEdit.style.cssText = 'background:var(--bg-3);border:1px solid var(--bg-4);color:var(--text-1);border-radius:8px;padding:5px 10px;font-size:12px;cursor:pointer;';
      iconBtnEdit.onclick = () => iconFileInputEdit.click();
      iconFileInputEdit.onchange = async () => {
        const file = iconFileInputEdit.files[0];
        if (!file) return;
        if (file.size > 5 * 1024 * 1024) { showToast('Image too large (max 5 MB)'); return; }
        const reader = new FileReader();
        reader.onload = async (ev) => {
          try {
            const r = await apiFetch('/api/groups/icon', { method: 'POST', body: JSON.stringify({ sessionId: state.activeSessionId, groupId: state.activeChatId, imageData: ev.target.result.split(',')[1], mimeType: file.type }) });
            const d = await r.json();
            if (!d.success) throw new Error(d.message || 'Failed');
            iconPreviewEdit.innerHTML = '';
            const nImg = document.createElement('img'); nImg.src = ev.target.result; nImg.style.cssText = 'width:100%;height:100%;object-fit:cover;';
            iconPreviewEdit.appendChild(nImg);
            showToast('Group icon updated');
          } catch { showToast('Failed to update icon'); }
        };
        reader.readAsDataURL(file);
      };
      const iconActionsEdit = document.createElement('div'); iconActionsEdit.style.cssText = 'display:flex;flex-direction:column;gap:6px;';
      iconActionsEdit.appendChild(iconBtnEdit); iconActionsEdit.appendChild(iconFileInputEdit);
      iconWrapEdit.appendChild(iconPreviewEdit); iconWrapEdit.appendChild(iconActionsEdit);
      editSection.appendChild(iconWrapEdit);

      const subjInpEdit = styledInput(info.name || info.subject || '', 'Group name');
      const descInpEdit = styledInput(currentDescription(), isAnnouncementGroup ? 'Community description...' : 'Group description...', true);
      editSection.appendChild(fieldGroup('Group Name', subjInpEdit));
      editSection.appendChild(fieldGroup(isAnnouncementGroup ? 'Community Description' : 'Description', descInpEdit));

      const editErrEl = document.createElement('div');
      editErrEl.style.cssText = 'color:#ef4444;font-size:12px;margin-bottom:8px;display:none;';
      editSection.appendChild(editErrEl);

      const saveEditBtn = document.createElement('button'); saveEditBtn.type = 'button';
      saveEditBtn.textContent = 'Save Changes';
      saveEditBtn.style.cssText = 'width:100%;background:#00a884;border:none;color:#111b21;border-radius:10px;padding:10px 16px;font-size:13px;font-weight:700;cursor:pointer;';
      saveEditBtn.onclick = async () => {
        editErrEl.style.display = 'none';
        const subj = subjInpEdit.value.trim();
        const desc = descInpEdit.value.trim();
        const promises = [];
        if (subj && subj !== (info.subject || info.name)) promises.push(apiFetch('/api/groups/subject', { method: 'POST', body: JSON.stringify({ sessionId: state.activeSessionId, groupId: state.activeChatId, subject: subj }) }));
        if (desc !== currentDescription()) {
          promises.push(isAnnouncementGroup && communityId
            ? apiFetch('/api/communities/description', { method: 'POST', body: JSON.stringify({ sessionId: state.activeSessionId, communityId, description: desc }) })
            : apiFetch('/api/groups/description', { method: 'POST', body: JSON.stringify({ sessionId: state.activeSessionId, groupId: state.activeChatId, description: desc }) }));
        }
        if (!promises.length) { showToast('No changes'); return; }
        saveEditBtn.disabled = true; saveEditBtn.textContent = 'Saving...';
        try {
          await Promise.all(promises);
          if (subj) { info.subject = subj; info.name = subj; }
          if (desc !== null) {
            if (isAnnouncementGroup && communityId) setCommunityDescriptionLocal(desc);
            else info.description = desc;
          }
          showToast('Group updated');
        } catch (err) { editErrEl.textContent = err.message || 'Failed'; editErrEl.style.display = 'block'; }
        saveEditBtn.disabled = false; saveEditBtn.textContent = 'Save Changes';
      };
      editSection.appendChild(saveEditBtn);
      pane.appendChild(editSection);

    }

    // â”€â”€ Group Actions (at the bottom) â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
    const groupActionsSection = document.createElement('div');
    groupActionsSection.style.cssText = 'margin-top:16px;border-top:1px solid var(--bg-3);padding-top:12px;';
    const groupActionsTitle = document.createElement('div');
    groupActionsTitle.style.cssText = 'font-size:11px;font-weight:600;color:var(--text-2);text-transform:uppercase;letter-spacing:0.5px;margin-bottom:10px;';
    groupActionsTitle.textContent = 'Invite & membership';
    groupActionsSection.appendChild(groupActionsTitle);

    const inviteSection = document.createElement('div');
    inviteSection.style.cssText = 'display:flex;gap:8px;flex-wrap:wrap;';
    const copyInviteBtn = document.createElement('button');
    copyInviteBtn.type = 'button';
    copyInviteBtn.style.cssText = 'background:var(--bg-3);border:1px solid var(--bg-4);color:var(--text-1);border-radius:8px;padding:7px 12px;font-size:12px;cursor:pointer;display:flex;align-items:center;gap:6px;';
    copyInviteBtn.innerHTML = '<i class="bi bi-link-45deg"></i> Copy Invite Link';
    copyInviteBtn.onclick = async () => {
      try {
        copyInviteBtn.disabled = true; copyInviteBtn.textContent = 'Fetching...';
        const res = await apiFetch('/api/groups/invite', { method: 'POST', body: JSON.stringify({ sessionId: state.activeSessionId, groupId: state.activeChatId }) });
        const d = await res.json();
        if (d.success && d.data?.inviteCode) { await navigator.clipboard.writeText(`https://chat.whatsapp.com/${d.data.inviteCode}`).catch(() => {}); showToast('Invite link copied!'); }
        else showToast(d.message || 'Failed to get invite link');
      } catch (e) { showToast('Failed: ' + (e.message || 'Error')); }
      finally { copyInviteBtn.disabled = false; copyInviteBtn.innerHTML = '<i class="bi bi-link-45deg"></i> Copy Invite Link'; }
    };
    inviteSection.appendChild(copyInviteBtn);
    if (amIAdmin) {
      const revokeBtn = document.createElement('button');
      revokeBtn.type = 'button';
      revokeBtn.style.cssText = 'background:rgba(220,38,38,0.1);border:1px solid rgba(220,38,38,0.3);color:#ef4444;border-radius:8px;padding:7px 12px;font-size:12px;cursor:pointer;display:flex;align-items:center;gap:6px;';
      revokeBtn.innerHTML = '<i class="bi bi-arrow-repeat"></i> Revoke Link';
      revokeBtn.onclick = async () => {
        if (!confirm('Revoke this invite link?')) return;
        try {
          revokeBtn.disabled = true; revokeBtn.textContent = 'Revoking...';
          const res = await apiFetch('/api/groups/revoke', { method: 'POST', body: JSON.stringify({ sessionId: state.activeSessionId, groupId: state.activeChatId }) });
          const d = await res.json();
          showToast(d.success ? 'Link revoked' : (d.message || 'Failed to revoke'));
        } catch (e) { showToast('Failed: ' + (e.message || 'Error')); }
        finally { revokeBtn.disabled = false; revokeBtn.innerHTML = '<i class="bi bi-arrow-repeat"></i> Revoke Link'; }
      };
      inviteSection.appendChild(revokeBtn);
    }
    // Leave group â€” small danger button, last in the row
    const leaveBtn = document.createElement('button');
    leaveBtn.type = 'button';
    leaveBtn.style.cssText = 'background:rgba(220,38,38,0.1);border:1px solid rgba(220,38,38,0.3);color:#ef4444;border-radius:8px;padding:7px 12px;font-size:12px;cursor:pointer;display:flex;align-items:center;gap:6px;';
    leaveBtn.innerHTML = '<i class="bi bi-box-arrow-left"></i> Leave Group';
    leaveBtn.onclick = async () => {
      if (!confirm('Leave this group? You will need an invite to rejoin.')) return;
      try {
        const res = await apiFetch('/api/groups/leave', {
          method: 'POST',
          body: JSON.stringify({ sessionId: state.activeSessionId, groupId: state.activeChatId }),
        });
        const d = await res.json();
        if (d.success) {
          showToast('Left the group');
          overlay.remove();
          if (typeof setActiveChatId === 'function') setActiveChatId(null);
          else state.activeChatId = null;
          saveActiveChatState();
          loadChats();
          renderMessages();
        } else showToast(d.message || 'Failed to leave group');
      } catch { showToast('Failed to leave group'); }
    };
    inviteSection.appendChild(leaveBtn);
    groupActionsSection.appendChild(inviteSection);
    pane.appendChild(groupActionsSection);
  }

  function renderAppearance() {
    if (!amIAdmin) return emptyWithMsg('Only admins can edit group appearance.');
    pane.innerHTML = '';

    const iconWrap = document.createElement('div');
    iconWrap.style.cssText = 'display:flex;align-items:center;gap:14px;margin-bottom:16px;';

    const iconPreview = document.createElement('div');
    iconPreview.style.cssText =
      'width:64px;height:64px;border-radius:50%;background:var(--bg-3);overflow:hidden;display:flex;align-items:center;justify-content:center;font-size:24px;flex-shrink:0;color:var(--text-1);';
    if (info.profilePicture) {
      const img = document.createElement('img');
      img.src = info.profilePicture;
      img.style.cssText = 'width:100%;height:100%;object-fit:cover;';
      img.onerror = () => { iconPreview.textContent = getInitial(info.name || '?'); };
      iconPreview.appendChild(img);
    } else {
      iconPreview.textContent = getInitial(info.name || '?');
    }

    const iconFileInput = document.createElement('input');
    iconFileInput.type = 'file';
    iconFileInput.accept = 'image/*';
    iconFileInput.style.display = 'none';

    const iconActions = document.createElement('div');
    iconActions.style.cssText = 'display:flex;flex-direction:column;gap:6px;';

    const iconBtn = document.createElement('button');
    iconBtn.type = 'button';
    iconBtn.textContent = 'Change Icon';
    iconBtn.style.cssText = 'background:var(--bg-3);border:1px solid var(--bg-4);color:var(--text-1);border-radius:8px;padding:6px 12px;font-size:12px;cursor:pointer;';
    iconBtn.onclick = () => iconFileInput.click();
    iconActions.appendChild(iconBtn);
    iconActions.appendChild(iconFileInput);

    iconWrap.appendChild(iconPreview);
    iconWrap.appendChild(iconActions);
    pane.appendChild(iconWrap);

    iconFileInput.onchange = async () => {
      const file = iconFileInput.files[0];
      if (!file) return;
      if (file.size > 5 * 1024 * 1024) { showToast('Image too large (max 5 MB)'); return; }
      const reader = new FileReader();
      reader.onload = async (ev) => {
        const base64 = ev.target.result.split(',')[1];
        try {
          const r = await apiFetch('/api/groups/icon', {
            method: 'POST',
            body: JSON.stringify({ sessionId: state.activeSessionId, groupId: state.activeChatId, imageData: base64, mimeType: file.type }),
          });
          const d = await r.json();
          if (!d.success) throw new Error(d.message || 'Failed');
          iconPreview.innerHTML = '';
          const img = document.createElement('img');
          img.src = ev.target.result;
          img.style.cssText = 'width:100%;height:100%;object-fit:cover;';
          iconPreview.appendChild(img);
          showToast('Group icon updated');
        } catch {
          showToast('Failed to update icon');
        }
      };
      reader.readAsDataURL(file);
    };

    const subjInp = styledInput(info.name || info.subject || '', 'Group name');
    const descInp = styledInput(currentDescription(), isAnnouncementGroup ? 'Community description...' : 'Group description...', true);

    const errEl = document.createElement('div');
    errEl.style.cssText = 'color:#ef4444;font-size:12px;margin-bottom:8px;display:none;';

    pane.appendChild(fieldGroup('Group Name', subjInp));
    pane.appendChild(fieldGroup(isAnnouncementGroup ? 'Community Description' : 'Description', descInp));
    pane.appendChild(errEl);

    const saveInfoBtn = document.createElement('button');
    saveInfoBtn.type = 'button';
    saveInfoBtn.textContent = 'Save Changes';
    saveInfoBtn.style.cssText = 'background:#00a884;border:none;color:#111b21;border-radius:8px;padding:8px 22px;font-size:13px;font-weight:600;cursor:pointer;';

    saveInfoBtn.onclick = async () => {
      errEl.style.display = 'none';
      const subj = subjInp.value.trim();
      const desc = descInp.value.trim();
      const promises = [];

      if (subj && subj !== (info.subject || info.name)) {
        promises.push(apiFetch('/api/groups/subject', {
          method: 'POST',
          body: JSON.stringify({ sessionId: state.activeSessionId, groupId: state.activeChatId, subject: subj }),
        }));
      }
      if (desc !== currentDescription()) {
        promises.push(isAnnouncementGroup && communityId
          ? apiFetch('/api/communities/description', {
            method: 'POST',
            body: JSON.stringify({ sessionId: state.activeSessionId, communityId, description: desc }),
          })
          : apiFetch('/api/groups/description', {
            method: 'POST',
            body: JSON.stringify({ sessionId: state.activeSessionId, groupId: state.activeChatId, description: desc }),
          }));
      }

      if (!promises.length) { overlay.remove(); return; }
      try {
        await Promise.all(promises);
        if (desc !== null) {
          if (isAnnouncementGroup && communityId) setCommunityDescriptionLocal(desc);
          else info.description = desc;
        }
        overlay.remove();
        loadChatInfo();
        showToast('Group updated');
      } catch (err) {
        errEl.textContent = err.message || 'Failed';
        errEl.style.display = '';
      }
    };

    pane.appendChild(saveInfoBtn);
  }

  function renderMessaging() {
    if (!amIAdmin) return emptyWithMsg('Only admins can edit group messaging rules.');
    pane.innerHTML = '';

    const title = document.createElement('div');
    title.style.cssText = 'font-size:13px;color:var(--text-1);font-weight:700;margin-bottom:12px;display:flex;align-items:center;gap:8px;';
    title.innerHTML = '<i class="bi bi-chat-dots" style="color:#00a884;"></i>Messaging & Join Rules';
    pane.appendChild(title);

    pane.appendChild(toggleRow(
      'Restrict messages', 'Only admins can send messages', info.restrict,
      async (val) => {
        try {
          await apiFetch('/api/groups/settings', {
            method: 'POST',
            body: JSON.stringify({ sessionId: state.activeSessionId, groupId: state.activeChatId, setting: 'announcement', value: val }),
          });
          showToast(val ? 'Messages restricted to admins' : 'All members can send');
          info.restrict = !!val;
          renderMessaging();
        } catch { showToast('Failed to update setting'); }
      }
    ));

    pane.appendChild(toggleRow(
      'Require approval to join', 'New members need admin approval', info.joinApproval,
      async (val) => {
        try {
          await apiFetch('/api/groups/settings', {
            method: 'POST',
            body: JSON.stringify({ sessionId: state.activeSessionId, groupId: state.activeChatId, setting: 'membership_approval_mode', value: val }),
          });
          showToast(val ? 'Join approval required' : 'Open join enabled');
          info.joinApproval = !!val;
          renderMessaging();
        } catch { showToast('Failed to update setting'); }
      }
    ));
  }

  function renderMembers() {
    if (!amIAdmin) return emptyWithMsg('Only admins can manage members.');
    pane.innerHTML = '';

    const hdr = document.createElement('div');
    hdr.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:12px;';
    hdr.innerHTML =
      `<div style="font-size:13px;font-weight:700;color:var(--text-1);display:flex;align-items:center;gap:8px;"><i class="bi bi-people" style="color:#00a884;"></i>Members</div>` +
      `<div style="font-size:12px;color:var(--text-2);">${info.participantCount || (Array.isArray(info.participants) ? info.participants.length : 0)} total</div>`;
    pane.appendChild(hdr);

    const actions = document.createElement('div');
    actions.style.cssText = 'display:flex;gap:10px;flex-wrap:wrap;margin-bottom:14px;';

    const mkBtn = (text, onClick, danger) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = text;
      b.style.cssText = `background:${danger ? 'rgba(239,68,68,0.12)' : 'var(--bg-3)'};border:1px solid ${danger ? 'rgba(239,68,68,0.35)' : 'var(--bg-4)'};color:${danger ? '#ef4444' : 'var(--text-1)'};border-radius:8px;padding:8px 12px;font-size:12px;cursor:pointer;`;
      b.onclick = onClick;
      return b;
    };

    actions.appendChild(mkBtn('Add members', () => addGroupMembersPrompt()));
    actions.appendChild(mkBtn('Show all', () => openAllMembersPopup(info)));
    actions.appendChild(mkBtn('Export CSV', () => exportGroupMembersCSV(info)));
    pane.appendChild(actions);

    const preview = document.createElement('div');
    preview.style.cssText = 'display:flex;flex-direction:column;gap:8px;';

    const list = Array.isArray(info.participants) ? info.participants : [];
    const sorted = [...list].sort((a, b) => {
      const aIsAdmin = !!a.isAdmin;
      const bIsAdmin = !!b.isAdmin;
      if (aIsAdmin !== bIsAdmin) return aIsAdmin ? -1 : 1;
      const aIsSuper = !!a.isSuperAdmin;
      const bIsSuper = !!b.isSuperAdmin;
      if (aIsSuper !== bIsSuper) return aIsSuper ? -1 : 1;
      const aName = String(_getParticipantIdentity(a)?.name || a.name || a.phone || '').toLowerCase();
      const bName = String(_getParticipantIdentity(b)?.name || b.name || b.phone || '').toLowerCase();
      return aName.localeCompare(bName);
    }).slice(0, 10);

    if (!sorted.length) {
      emptyWithMsg('No participants found.');
      return;
    }

    sorted.forEach(pt => {
      const meta = _getParticipantIdentity(pt);
      const tag = pt.isSuperAdmin ? 'Super admin' : pt.isAdmin ? 'Group admin' : '';
      const displayName = publicIdentityObfuscated && typeof obfuscatePublicIdentityText === 'function'
        ? obfuscatePublicIdentityText(meta.name)
        : meta.name;
      const displayPhone = publicIdentityObfuscated && meta.phone && typeof obfuscatePublicIdentityText === 'function'
        ? obfuscatePublicIdentityText(meta.phone)
        : meta.phone;
      const row = document.createElement('div');
      const viewOnlyMagicActionsBlocked = typeof isViewOnlyMagicLink === 'function' && isViewOnlyMagicLink();
      row.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:12px;padding:10px 12px;border:1px solid var(--bg-3);border-radius:10px;background:var(--bg-0);cursor:' + ((publicIdentityObfuscated || viewOnlyMagicActionsBlocked) ? 'default' : 'pointer') + ';';
      row.innerHTML =
        `<div style="display:flex;flex-direction:column;min-width:0;">` +
        `<div style="color:var(--text-1);font-size:12px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(displayName)}</div>` +
        (tag ? `<div style="color:#00a884;font-size:11px;margin-top:2px;">${escapeHtml(tag)}</div>` : '') +
        `</div>` +
        `<div style="color:var(--text-2);font-size:11px;white-space:nowrap;">${displayPhone ? escapeHtml(publicIdentityObfuscated ? displayPhone : ('+' + displayPhone)) : ''}</div>`;
      row.onclick = (publicIdentityObfuscated || viewOnlyMagicActionsBlocked) ? null : ((e) => openParticipantMenu(pt, info, e));
      row.oncontextmenu = (e) => {
        e.preventDefault();
        if (publicIdentityObfuscated || viewOnlyMagicActionsBlocked) return;
        openParticipantMenu(pt, info, e);
      };
      preview.appendChild(row);
    });

    pane.appendChild(preview);
  }

  function renderAccess() {
    pane.innerHTML = '<div style="color:var(--text-2);font-size:13px;">Loading...</div>';
    const groupJid = info.id || state.activeChatId;
    apiFetch(`/api/groups/${encodeURIComponent(groupJid)}/access?sessionId=${encodeURIComponent(state.activeSessionId)}`)
      .then(r => r.json()).then(d => {
        pane.innerHTML = '';
        if (!d.success) { pane.innerHTML = '<div style="color:#ef4444;font-size:13px;">Could not load access settings.</div>'; return; }
        const { allowedUserIds, delegated, allowedMagicLinkTokens = [], magicLinks = [] } = d.data;
        let currentAllowed = new Set(allowedUserIds.map(String));
        let currentMagicLinks = new Set((allowedMagicLinkTokens || []).map(String));

        const hint = document.createElement('div');
        hint.style.cssText = 'font-size:12px;color:var(--text-2);margin-bottom:14px;line-height:1.6;';
        hint.innerHTML = '<i class="bi bi-person-lock" style="margin-right:5px;"></i>Control which delegated users and session magic links can open this group. By default all delegated users and magic links have access. Restrict only when needed.';
        pane.appendChild(hint);

        const restrictToggleWrap = document.createElement('div');
        restrictToggleWrap.style.cssText = 'display:flex;align-items:center;gap:10px;padding:10px 14px;background:var(--bg-2);border-radius:8px;margin-bottom:14px;';
        const restrictChk = document.createElement('input'); restrictChk.type = 'checkbox';
        restrictChk.style.cssText = 'accent-color:#00a884;width:16px;height:16px;cursor:pointer;';
        restrictChk.checked = currentAllowed.size > 0;
        const restrictLabel = document.createElement('div');
        restrictLabel.style.cssText = 'font-size:13px;color:var(--text-1);';
        restrictLabel.textContent = 'Restrict access to specific users only';
        restrictToggleWrap.appendChild(restrictChk); restrictToggleWrap.appendChild(restrictLabel);
        pane.appendChild(restrictToggleWrap);

        const userListWrap = document.createElement('div');
        userListWrap.style.cssText = `display:${restrictChk.checked ? 'block' : 'none'};`;
        pane.appendChild(userListWrap);

        if (!delegated.length) {
          userListWrap.innerHTML = '<div style="color:var(--text-2);font-size:12px;padding:6px 0;">No delegated users found.</div>';
        } else {
          delegated.forEach(u => {
            const label = u.name || u.email || (u.phone ? (String(u.phone).startsWith('+') ? String(u.phone) : `+${u.phone}`) : '') || u.username || ('User ' + u.id);
            const secondary = [u.email || '', u.phone ? (String(u.phone).startsWith('+') ? String(u.phone) : `+${u.phone}`) : ''].filter(Boolean).join(' / ');
            const row = document.createElement('div');
            row.style.cssText = 'display:flex;align-items:center;gap:10px;padding:8px 12px;background:var(--bg-2);border-radius:8px;margin-bottom:6px;';
            const chk = document.createElement('input'); chk.type = 'checkbox';
            chk.style.cssText = 'accent-color:#00a884;width:16px;height:16px;cursor:pointer;';
            chk.checked = currentAllowed.has(String(u.id));
            const info2 = document.createElement('div'); info2.style.cssText = 'flex:1;';
            info2.innerHTML = `<div style="font-size:13px;color:var(--text-1);">${escapeHtml(label)}</div><div style="font-size:11px;color:var(--text-2);">${escapeHtml(secondary || `ID: ${u.id}`)}</div>`;
            chk.onchange = () => { if (chk.checked) currentAllowed.add(String(u.id)); else currentAllowed.delete(String(u.id)); };
            row.appendChild(chk); row.appendChild(info2);
            userListWrap.appendChild(row);
          });
        }

        if (magicLinks.length) {
          const section = document.createElement('div');
          section.style.cssText = 'font-size:11px;color:var(--text-2);margin:10px 0 6px;text-transform:uppercase;letter-spacing:.4px;';
          section.textContent = 'Session Magic Links';
          userListWrap.appendChild(section);

          magicLinks.forEach((link) => {
            const label = link.label || 'Unnamed link';
            const secondary = link.expires_at ? `Expires ${new Date(link.expires_at).toLocaleString()}` : 'No expiry';
            const row = document.createElement('div');
            row.style.cssText = 'display:flex;align-items:center;gap:10px;padding:8px 12px;background:var(--bg-2);border-radius:8px;margin-bottom:6px;';
            const chk = document.createElement('input'); chk.type = 'checkbox';
            chk.style.cssText = 'accent-color:#00a884;width:16px;height:16px;cursor:pointer;';
            chk.checked = currentMagicLinks.has(String(link.token));
            const info2 = document.createElement('div'); info2.style.cssText = 'flex:1;';
            info2.innerHTML = `<div style="font-size:13px;color:var(--text-1);">${escapeHtml(label)}</div><div style="font-size:11px;color:var(--text-2);">${escapeHtml(secondary)}</div>`;
            chk.onchange = () => { if (chk.checked) currentMagicLinks.add(String(link.token)); else currentMagicLinks.delete(String(link.token)); };
            row.appendChild(chk); row.appendChild(info2);
            userListWrap.appendChild(row);
          });
        }

        restrictChk.onchange = () => {
          userListWrap.style.display = restrictChk.checked ? 'block' : 'none';
          if (!restrictChk.checked) {
            currentAllowed.clear();
            currentMagicLinks.clear();
          }
        };

        const saveBtn = document.createElement('button'); saveBtn.type = 'button'; saveBtn.textContent = 'Save Access Settings';
        saveBtn.style.cssText = 'margin-top:14px;background:#00a884;border:none;color:#fff;border-radius:8px;padding:9px 20px;font-size:13px;cursor:pointer;width:100%;';
        saveBtn.onclick = async () => {
          const allowedArr = restrictChk.checked ? Array.from(currentAllowed).map(Number) : [];
          saveBtn.disabled = true; saveBtn.textContent = 'Saving...';
          try {
            const res = await apiFetch(`/api/groups/${encodeURIComponent(groupJid)}/access`, {
              method: 'PUT',
              body: JSON.stringify({
                sessionId: state.activeSessionId,
                allowedUserIds: allowedArr,
                allowedMagicLinkTokens: restrictChk.checked ? Array.from(currentMagicLinks) : [],
              }),
            });
            const rd = await res.json();
            showToast(rd.success ? 'Access settings saved' : (rd.message || 'Failed'));
          } catch { showToast('Failed to save'); }
          saveBtn.disabled = false; saveBtn.textContent = 'Save Access Settings';
        };
        pane.appendChild(saveBtn);
      }).catch(() => { pane.innerHTML = '<div style="color:#ef4444;font-size:13px;">Error loading access settings.</div>'; });
  }

  function renderInvite() {
    pane.innerHTML = '';

    const info = document.createElement('div');
    info.style.cssText = 'font-size:12px;color:var(--text-2);margin-bottom:12px;line-height:1.4;';
    info.textContent = 'Invite links let users join the group.';
    pane.appendChild(info);

    const copyInviteBtn = document.createElement('button');
    copyInviteBtn.type = 'button';
    copyInviteBtn.className = 'btn btn-secondary btn-sm';
    copyInviteBtn.innerHTML = '<i class="bi bi-link-45deg"></i> Copy Invite Link';
    pane.appendChild(copyInviteBtn);

    copyInviteBtn.onclick = async () => {
      try {
        copyInviteBtn.disabled = true;
        copyInviteBtn.textContent = 'Fetching...';
        const res = await apiFetch('/api/groups/invite', {
          method: 'POST',
          body: JSON.stringify({ sessionId: state.activeSessionId, groupId: state.activeChatId }),
        });
        const d = await res.json();
        if (d.success && d.data?.inviteCode) {
          await navigator.clipboard.writeText(`https://chat.whatsapp.com/${d.data.inviteCode}`).catch(() => {});
          showToast('Invite link copied!');
        } else showToast(d.message || 'Failed to get invite link');
      } catch {
        showToast('Failed to get invite link');
      } finally {
        copyInviteBtn.disabled = false;
        copyInviteBtn.innerHTML = '<i class="bi bi-link-45deg"></i> Copy Invite Link';
      }
    };

    if (amIAdmin) {
      const revokeInviteBtn = document.createElement('button');
      revokeInviteBtn.type = 'button';
      revokeInviteBtn.className = 'btn btn-danger btn-sm mt-sm';
      revokeInviteBtn.innerHTML = '<i class="bi bi-arrow-repeat"></i> Revoke Link';
      revokeInviteBtn.style.marginLeft = '10px';
      revokeInviteBtn.onclick = async () => {
        if (!confirm('Revoke this invite link? The current link will stop working and a new one will be generated.')) return;
        try {
          revokeInviteBtn.disabled = true;
          revokeInviteBtn.textContent = 'Revoking...';
          const res = await apiFetch('/api/groups/revoke', {
            method: 'POST',
            body: JSON.stringify({ sessionId: state.activeSessionId, groupId: state.activeChatId }),
          });
          const d = await res.json();
          if (d.success) showToast('Invite link revoked');
          else showToast(d.message || 'Failed to revoke link');
        } catch { showToast('Failed to revoke link'); }
        finally {
          revokeInviteBtn.disabled = false;
          revokeInviteBtn.innerHTML = '<i class="bi bi-arrow-repeat"></i> Revoke Link';
        }
      };
      pane.appendChild(revokeInviteBtn);
    }
  }

  function renderAPI() {
    pane.innerHTML = '';
    const groupJid = info.id || state.activeChatId || '';

    const jidLabel = document.createElement('div');
    jidLabel.style.cssText = 'font-size:12px;color:var(--text-2);margin-bottom:6px;';
    jidLabel.textContent = 'Group JID';
    pane.appendChild(jidLabel);

    const jidRow = document.createElement('div');
    jidRow.style.cssText = 'display:flex;align-items:center;gap:8px;margin-bottom:14px;';
    jidRow.innerHTML =
      `<code style="flex:1;font-size:11px;color:var(--text-1);background:var(--bg-0);border-radius:4px;padding:5px 8px;word-break:break-all;border:1px solid var(--bg-3);">${escapeHtml(groupJid)}</code>` +
      `<button id="copyJidBtn2" type="button" style="background:none;border:1px solid var(--bg-4);color:var(--text-2);border-radius:6px;padding:5px 10px;font-size:11px;cursor:pointer;flex-shrink:0;">Copy</button>`;
    pane.appendChild(jidRow);
    pane.querySelector('#copyJidBtn2').onclick = () => { navigator.clipboard.writeText(groupJid).catch(() => {}); showToast('JID copied'); };

    const apiBtn = document.createElement('button');
    apiBtn.type = 'button';
    apiBtn.style.cssText = 'width:100%;background:var(--bg-3);border:1px solid var(--bg-4);color:var(--text-1);border-radius:8px;padding:9px 14px;font-size:13px;cursor:pointer;display:flex;align-items:center;gap:8px;justify-content:center;';
    apiBtn.innerHTML = '<i class="bi bi-code-slash"></i> Open in API Explorer';
    apiBtn.onclick = () => {
      if (typeof overlay !== 'undefined') overlay.remove();
      if (typeof openApiExplorerOverlay === 'function') openApiExplorerOverlay({ groupId: groupJid });
    };
    pane.appendChild(apiBtn);

    const hint = document.createElement('div');
    hint.style.cssText = 'font-size:11px;color:#6b7280;margin-top:8px;';
    hint.textContent = 'Use this JID as groupId in all group API calls.';
    pane.appendChild(hint);
  }

  async function renderJoinRequests() {
    pane.innerHTML = '<div style="color:var(--text-2);font-size:12px;margin-bottom:10px;">Pending member join requests for this group.</div>';
    const loadingEl = document.createElement('div');
    loadingEl.style.cssText = 'color:var(--text-2);font-size:13px;';
    loadingEl.textContent = 'Loading...';
    pane.appendChild(loadingEl);
    try {
      const res = await apiFetch('/api/groups/requests', {
        method: 'POST',
        body: JSON.stringify({ sessionId: state.activeSessionId, groupId: state.activeChatId }),
      });
      const d = await res.json();
      const requests = d.success ? (d.data || []) : [];
      loadingEl.remove();
      if (!requests.length) {
        const empty = document.createElement('div');
        empty.style.cssText = 'color:var(--text-2);font-size:13px;text-align:center;padding:24px 0;';
        empty.textContent = 'No pending join requests.';
        pane.appendChild(empty);
        return;
      }
      requests.forEach(r => {
        const requestIdentity = _joinRequestIdentity(r);
        const row = document.createElement('div');
        row.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:10px;padding:10px 0;border-bottom:1px solid var(--bg-3);cursor:' + (publicIdentityObfuscated ? 'default' : 'pointer') + ';';
        row.title = publicIdentityObfuscated ? '' : 'Open chat';
        row.tabIndex = 0;
        row.onclick = publicIdentityObfuscated ? null : (() => _openJoinRequestChat(requestIdentity));
        row.onkeydown = (ev) => {
          if (publicIdentityObfuscated) return;
          if (ev.key === 'Enter' || ev.key === ' ') {
            ev.preventDefault();
            _openJoinRequestChat(requestIdentity);
          }
        };
        const info = document.createElement('div');
        const left = document.createElement('div');
        left.style.cssText = 'display:flex;align-items:center;gap:10px;min-width:0;flex:1;';
        const avatar = document.createElement('div');
        avatar.style.cssText = 'width:32px;height:32px;border-radius:50%;background:var(--bg-3);display:flex;align-items:center;justify-content:center;font-size:13px;font-weight:600;color:#aec3cc;flex-shrink:0;overflow:hidden;';
        info.style.cssText = 'min-width:0;';
        const nameEl = document.createElement('div');
        nameEl.style.cssText = 'font-size:13px;color:var(--text-1);';
        const phoneEl = document.createElement('div');
        phoneEl.style.cssText = 'font-size:11px;color:var(--text-2);';
        info.appendChild(nameEl);
        info.appendChild(phoneEl);
        _paintJoinRequestIdentity(requestIdentity, { avatar, nameEl, phoneEl }, publicIdentityObfuscated);
        _refreshJoinRequestIdentity(requestIdentity, { avatar, nameEl, phoneEl }, publicIdentityObfuscated);
        const btns = document.createElement('div');
        btns.style.cssText = 'display:flex;gap:6px;flex-shrink:0;';
        const approveBtn = document.createElement('button');
        approveBtn.type = 'button';
        approveBtn.style.cssText = 'background:#00a884;border:none;color:#fff;border-radius:6px;padding:5px 12px;font-size:12px;cursor:pointer;';
        approveBtn.textContent = 'Approve';
        approveBtn.onclick = async (ev) => {
          ev.stopPropagation();
          approveBtn.disabled = true; approveBtn.textContent = '...';
          try {
            await apiFetch('/api/groups/requests/update', {
              method: 'POST',
              body: JSON.stringify({ sessionId: state.activeSessionId, groupId: state.activeChatId, participants: [requestIdentity.requestJid || requestIdentity.jid], action: 'approve' }),
            });
            row.remove();
            showToast('Approved');
          } catch { approveBtn.disabled = false; approveBtn.textContent = 'Approve'; }
        };
        const rejectBtn = document.createElement('button');
        rejectBtn.type = 'button';
        rejectBtn.style.cssText = 'background:transparent;border:1px solid #ef4444;color:#ef4444;border-radius:6px;padding:5px 12px;font-size:12px;cursor:pointer;';
        rejectBtn.textContent = 'Reject';
        rejectBtn.onclick = async (ev) => {
          ev.stopPropagation();
          rejectBtn.disabled = true; rejectBtn.textContent = '...';
          try {
            await apiFetch('/api/groups/requests/update', {
              method: 'POST',
              body: JSON.stringify({ sessionId: state.activeSessionId, groupId: state.activeChatId, participants: [requestIdentity.requestJid || requestIdentity.jid], action: 'reject' }),
            });
            row.remove();
            showToast('Rejected');
          } catch { rejectBtn.disabled = false; rejectBtn.textContent = 'Reject'; }
        };
        btns.appendChild(approveBtn);
        btns.appendChild(rejectBtn);
        left.appendChild(avatar);
        left.appendChild(info);
        row.appendChild(left);
        row.appendChild(btns);
        pane.appendChild(row);
      });
    } catch (err) {
      loadingEl.textContent = 'Failed to load: ' + err.message;
    }
  }

  async function renderModeration() {
    if (!amIAdmin) return emptyWithMsg('Only admins can configure moderation.');
    pane.innerHTML = '<div style="color:var(--text-2);font-size:12px;margin-bottom:10px;">Loading...</div>';
    try {
      const r = await apiFetch('/api/group-moderation/' + encodeURIComponent(state.activeSessionId) + '/' + encodeURIComponent(state.activeChatId));
      const cfg = (await r.json()).data || {};
      pane.innerHTML = '';

      const mkInput = (val, type = 'text') => {
        const i = document.createElement('input'); i.type = type; i.value = val ?? '';
        i.style.cssText = 'width:100%;background:var(--bg-3);border:1px solid var(--bg-3);border-radius:8px;padding:8px 12px;color:var(--text-1);font-size:13px;outline:none;box-sizing:border-box;'; return i;
      };
      const mkField = (label, el) => {
        const w = document.createElement('div'); w.style.cssText = 'margin-bottom:12px;';
        w.innerHTML = `<div style="font-size:12px;color:var(--text-2);margin-bottom:4px;">${label}</div>`; w.appendChild(el); return w;
      };

      pane.appendChild(toggleRow('Enable Group Moderation', 'Auto-enforce spam and keyword rules in this group', !!cfg.enabled, v => { enabledCb.checked = v; }));
      const enabledCb = pane.querySelector('input[type=checkbox]');
      enabledCb.checked = !!cfg.enabled;

      const modeSel = document.createElement('select');
      modeSel.style.cssText = 'width:100%;background:var(--bg-3);border:1px solid var(--bg-3);border-radius:8px;padding:8px 12px;color:var(--text-1);font-size:13px;outline:none;';
      [{ v: 'warn', l: 'Warn only' }, { v: 'remove', l: 'Remove participant' }, { v: 'warn_then_remove', l: 'Warn then remove' }].forEach(({ v, l }) => {
        const o = document.createElement('option'); o.value = v; o.textContent = l; if (cfg.mode === v) o.selected = true; modeSel.appendChild(o);
      });
      pane.appendChild(mkField('Action mode', modeSel));

      const spamThreshInp = mkInput(cfg.spam_threshold != null ? cfg.spam_threshold : 3, 'number');
      const spamWindowInp = mkInput(cfg.spam_window_secs != null ? cfg.spam_window_secs : 10, 'number');
      pane.appendChild(mkField('Spam threshold (messages)', spamThreshInp));
      pane.appendChild(mkField('Spam window (seconds)', spamWindowInp));

      pane.appendChild(toggleRow('Block messages with URLs', 'Remove any message containing a URL', !!cfg.url_filter, () => {}));
      const urlCb = pane.querySelectorAll('input[type=checkbox]')[1];
      urlCb.checked = !!cfg.url_filter;
      urlCb.onchange = null;

      const kwInp = mkInput(cfg.keyword_blacklist || '');
      kwInp.placeholder = 'spam,badword,offensive';
      pane.appendChild(mkField('Keyword blacklist (comma-separated)', kwInp));

      const warnInp = mkInput(cfg.warn_message || 'Please avoid spam in this group.');
      pane.appendChild(mkField('Warning message', warnInp));

      const saveBtn = document.createElement('button');
      saveBtn.type = 'button';
      saveBtn.style.cssText = 'width:100%;background:#00a884;border:none;color:#111b21;border-radius:8px;padding:10px;font-size:14px;cursor:pointer;font-weight:600;margin-top:4px;';
      saveBtn.textContent = 'Save Moderation Config';
      saveBtn.onclick = async () => {
        saveBtn.disabled = true; saveBtn.textContent = 'Saving...';
        try {
          const res = await apiFetch('/api/group-moderation', {
            method: 'POST',
            body: JSON.stringify({ sessionId: state.activeSessionId, groupId: state.activeChatId, enabled: enabledCb.checked, mode: modeSel.value, spam_threshold: parseInt(spamThreshInp.value, 10) || 3, spam_window_secs: parseInt(spamWindowInp.value, 10) || 10, url_filter: urlCb.checked, keyword_blacklist: kwInp.value, warn_message: warnInp.value }),
          });
          const d = await res.json();
          showToast(d.success ? 'Moderation config saved' : (d.message || 'Failed'));
        } catch (e) { showToast('Error: ' + e.message); }
        saveBtn.disabled = false; saveBtn.textContent = 'Save Moderation Config';
      };
      pane.appendChild(saveBtn);
    } catch (e) { pane.innerHTML = `<div style="color:#ef4444;font-size:12px;">Failed to load: ${escapeHtml(e.message)}</div>`; }
  }

  async function renderAutomation() {
    pane.innerHTML = '';
    await loadAutomationRulesInto(pane);
  }

  function renderGatekeeper() {
    if (!amIAdmin) return emptyWithMsg('Only admins can configure gatekeeper.');
    pane.innerHTML = '';

    const desc = document.createElement('div');
    desc.style.cssText = 'font-size:11px;color:var(--text-2);margin-bottom:10px;';
    desc.textContent = 'Auto-approve or reject join requests via an external check URL.';
    pane.appendChild(desc);

    const gkCard = document.createElement('div');
    gkCard.style.cssText = 'border:1px solid var(--bg-3);background:var(--bg-0);border-radius:10px;padding:14px;';
    gkCard.innerHTML = '<div style="color:var(--text-2);font-size:12px;">Loading...</div>';
    pane.appendChild(gkCard);

    if (!gatekeeperLoaded) {
      gatekeeperLoaded = true;
      (async () => {
        try {
          const r = await apiFetch(`/api/groups/gatekeeper?sessionId=${state.activeSessionId}&groupId=${state.activeChatId}`);
          const d = await r.json();
          const cfg = d.data || {};
          gkCard.innerHTML =
            `<div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:10px;">` +
            `<span style="font-size:13px;color:var(--text-1);">Enable gatekeeper</span>` +
            `<label style="cursor:pointer;"><input type="checkbox" id="gkEnabled" ${cfg.enabled ? 'checked' : ''} style="accent-color:#00a884;width:16px;height:16px;"></label></div>` +
            `<div style="font-size:12px;color:var(--text-2);margin-bottom:4px;">Check URL <span style="color:#6b7280;">(POST with {phone})</span></div>` +
            `<input id="gkUrl" type="text" placeholder="https://api.example.com/check" value="${escapeHtml(cfg.check_url || '')}" style="width:100%;background:var(--bg-3);border:1px solid var(--bg-3);border-radius:6px;padding:7px 10px;color:var(--text-1);font-size:12px;outline:none;box-sizing:border-box;margin-bottom:8px;">` +
            `<div style="font-size:12px;color:var(--text-2);margin-bottom:4px;">Approve message</div>` +
            `<input id="gkApprove" type="text" placeholder="Welcome! You have been approved." value="${escapeHtml(cfg.approve_message || '')}" style="width:100%;background:var(--bg-3);border:1px solid var(--bg-3);border-radius:6px;padding:7px 10px;color:var(--text-1);font-size:12px;outline:none;box-sizing:border-box;margin-bottom:8px;">` +
            `<div style="font-size:12px;color:var(--text-2);margin-bottom:4px;">Reject message</div>` +
            `<input id="gkReject" type="text" placeholder="Sorry, you are not approved." value="${escapeHtml(cfg.reject_message || '')}" style="width:100%;background:var(--bg-3);border:1px solid var(--bg-3);border-radius:6px;padding:7px 10px;color:var(--text-1);font-size:12px;outline:none;box-sizing:border-box;margin-bottom:12px;">` +
            `<div style="display:flex;gap:8px;flex-wrap:wrap;">` +
            `<button id="gkSave" type="button" style="background:#00a884;border:none;color:#111b21;border-radius:6px;padding:7px 18px;font-size:12px;cursor:pointer;font-weight:600;">Save Gatekeeper</button>` +
            `<button id="gkTest" type="button" style="background:transparent;border:1px solid var(--bg-4);color:var(--text-1);border-radius:6px;padding:7px 14px;font-size:12px;cursor:pointer;">Test URL</button>` +
            `</div><div id="gkTestResult" style="font-size:11px;margin-top:6px;display:none;"></div>`;
          gkCard.querySelector('#gkTest').onclick = async () => {
            const url = gkCard.querySelector('#gkUrl').value.trim();
            const resultEl = gkCard.querySelector('#gkTestResult');
            if (!url) { resultEl.style.display = ''; resultEl.style.color = '#ef4444'; resultEl.textContent = 'Enter a Check URL first.'; return; }
            resultEl.style.display = ''; resultEl.style.color = '#8696a0'; resultEl.textContent = 'Testing...';
            try {
              const tr = await apiFetch(url, { method: 'POST', body: JSON.stringify({ phone: 'test_1234567890' }) });
              const statusOk = tr.status >= 200 && tr.status < 300;
              resultEl.style.color = statusOk ? '#00a884' : '#ef4444';
              resultEl.textContent = `HTTP ${tr.status} - ${statusOk ? 'Reachable' : 'Error'}`;
            } catch (e3) {
              resultEl.style.color = '#ef4444';
              resultEl.textContent = 'Unreachable: ' + (e3.message || 'Network error');
            }
          };
          gkCard.querySelector('#gkSave').onclick = async () => {
            const res = await apiFetch('/api/groups/gatekeeper', {
              method: 'PUT',
              body: JSON.stringify({
                sessionId: state.activeSessionId,
                groupId: state.activeChatId,
                enabled: gkCard.querySelector('#gkEnabled').checked,
                checkUrl: gkCard.querySelector('#gkUrl').value,
                approveMessage: gkCard.querySelector('#gkApprove').value,
                rejectMessage: gkCard.querySelector('#gkReject').value,
              }),
            });
            const rd = await res.json();
            showToast(rd.success ? 'Gatekeeper saved' : (rd.message || 'Failed'));
          };
        } catch {
          gkCard.innerHTML = '<div style="color:var(--text-2);font-size:12px;">Failed to load gatekeeper config.</div>';
        }
      })();
    }
  }

  function renderMods() {
    if (!amIAdmin) return emptyWithMsg('Only admins can manage group admins.');
    pane.innerHTML = '';

    const participants = Array.isArray(info.participants) ? info.participants : [];
    const admins = participants.filter(p => p.isAdmin || p.isSuperAdmin);
    const nonAdmins = participants.filter(p => !p.isAdmin && !p.isSuperAdmin);

    const _myPhone = (state.sessions.find(s => s.sessionId === state.activeSessionId)?.phoneNumber || '').replace(/^\+/, '').replace(/\D/g, '');

    // Header
    const hdr = document.createElement('div');
    hdr.style.cssText = 'font-size:13px;font-weight:700;color:var(--text-1);margin-bottom:12px;display:flex;align-items:center;gap:8px;';
    hdr.innerHTML = `<i class="bi bi-shield-star" style="color:#00a884;"></i>Group Admins <span style="color:var(--text-2);font-weight:400;font-size:12px;">(${admins.length})</span>`;
    pane.appendChild(hdr);

    function makeMemberRow(pt, showDemote) {
      const identity = typeof getParticipantDisplayIdentity === 'function' ? getParticipantDisplayIdentity(pt) : null;
      const jid = identity?.jid || pt.jid || pt.id || '';
      const phone = identity?.phone || (typeof _extractIdentityPhone === 'function' ? _extractIdentityPhone(pt.phone, pt.pn, jid) : (pt.phone || (jid.endsWith('@lid') ? null : jid.replace(/@.*/, ''))));
      const name = identity?.name || ((pt.name && !String(pt.name).includes('@')) ? pt.name
        : (typeof resolveContactDisplayName === 'function' ? resolveContactDisplayName(jid) : (phone || 'Unknown')));
      const isSelf = phone && _myPhone && phone === _myPhone;
      const row = document.createElement('div');
      row.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:10px;padding:9px 12px;border:1px solid var(--bg-3);border-radius:10px;background:var(--bg-0);margin-bottom:6px;';
      const info_div = document.createElement('div');
      info_div.style.cssText = 'min-width:0;flex:1;';
      info_div.innerHTML =
        `<div style="color:var(--text-1);font-size:13px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(name)}</div>` +
        `<div style="font-size:11px;color:#00a884;margin-top:1px;">${pt.isSuperAdmin ? 'Super admin' : 'Group admin'}</div>`;
      row.appendChild(info_div);
      if (showDemote && !isSelf) {
        const demoteBtn = document.createElement('button');
        demoteBtn.type = 'button';
        demoteBtn.textContent = 'Remove';
        demoteBtn.style.cssText = 'background:rgba(239,68,68,0.12);border:1px solid rgba(239,68,68,0.3);color:#ef4444;border-radius:6px;padding:4px 10px;font-size:11px;cursor:pointer;flex-shrink:0;';
        demoteBtn.onclick = async () => {
          if (!confirm(`Remove admin role from ${name}?`)) return;
          try {
            const res = await apiFetch('/api/groups/participants', {
              method: 'POST', body: JSON.stringify({ sessionId: state.activeSessionId, groupId: state.activeChatId, participants: [jid], action: 'demote' }),
            });
            const d = await res.json();
            if (!d.success) showToast('Failed: ' + (d.message || 'Error'));
            else { showToast('Admin removed'); if (typeof loadChatInfo === 'function') loadChatInfo(); renderMods(); }
          } catch (e) { showToast('Failed: ' + (e.message || 'Error')); }
        };
        row.appendChild(demoteBtn);
      }
      return row;
    }

    if (!admins.length) {
      const empty = document.createElement('div');
      empty.style.cssText = 'color:var(--text-2);font-size:12px;padding:6px 0;';
      empty.textContent = 'No admins found.';
      pane.appendChild(empty);
    } else {
      admins.forEach(pt => pane.appendChild(makeMemberRow(pt, true)));
    }

    if (nonAdmins.length > 0) {
      const promoteHdr = document.createElement('div');
      promoteHdr.style.cssText = 'font-size:12px;color:var(--text-2);text-transform:uppercase;letter-spacing:0.05em;margin:16px 0 8px;';
      promoteHdr.textContent = 'Promote a member';
      pane.appendChild(promoteHdr);

      const sel = document.createElement('select');
      sel.style.cssText = 'width:100%;background:var(--bg-3);border:1px solid var(--bg-3);border-radius:8px;padding:8px 12px;color:var(--text-1);font-size:13px;outline:none;margin-bottom:8px;';
      const defOpt = document.createElement('option');
      defOpt.value = ''; defOpt.textContent = '- Select member -';
      sel.appendChild(defOpt);
      nonAdmins.forEach(pt => {
        const identity = typeof getParticipantDisplayIdentity === 'function' ? getParticipantDisplayIdentity(pt) : null;
        const jid = identity?.jid || pt.jid || pt.id || '';
        const phone = identity?.phone || (typeof _extractIdentityPhone === 'function' ? _extractIdentityPhone(pt.phone, pt.pn, jid) : (pt.phone || (jid.endsWith('@lid') ? null : jid.replace(/@.*/, ''))));
        const name = identity?.name || ((pt.name && !String(pt.name).includes('@')) ? pt.name
          : (typeof resolveContactDisplayName === 'function' ? resolveContactDisplayName(jid) : (phone || 'Unknown')));
        const opt = document.createElement('option');
        opt.value = jid;
        opt.textContent = name + (phone ? ' (+' + phone + ')' : '');
        sel.appendChild(opt);
      });
      const promoteBtn = document.createElement('button');
      promoteBtn.type = 'button';
      promoteBtn.textContent = 'Make Admin';
      promoteBtn.style.cssText = 'background:#00a884;border:none;color:#111b21;border-radius:8px;padding:8px 20px;font-size:13px;font-weight:600;cursor:pointer;width:100%;';
      promoteBtn.onclick = async () => {
        const jid = sel.value;
        if (!jid) { showToast('Select a member first'); return; }
        const name = sel.options[sel.selectedIndex]?.text || jid;
        if (!confirm(`Promote ${name.split(' (')[0]} to group admin?`)) return;
        try {
          const res = await apiFetch('/api/groups/participants', {
            method: 'POST', body: JSON.stringify({ sessionId: state.activeSessionId, groupId: state.activeChatId, participants: [jid], action: 'promote' }),
          });
          const d = await res.json();
          if (!d.success) showToast('Failed: ' + (d.message || 'Error'));
          else { showToast('Promoted to admin'); if (typeof loadChatInfo === 'function') loadChatInfo(); renderMods(); }
        } catch (e) { showToast('Failed: ' + (e.message || 'Error')); }
      };
      pane.appendChild(sel);
      pane.appendChild(promoteBtn);
    }
  }

  // Settings tab: keep only the compact, everyday controls.
  function renderSettings() {
    if (!amIAdmin) return emptyWithMsg('Only admins can view settings.');
    pane.innerHTML = '';

    const SUB_TABS = [
      { id: 'messaging',  label: 'Messaging'  },
      ...(info.joinApproval ? [{ id: 'requests', label: 'Requests' }] : []),
    ];

    const nav = document.createElement('div');
    nav.style.cssText = 'display:flex;gap:6px;flex-wrap:wrap;margin-bottom:14px;';
    pane.appendChild(nav);

    const content = document.createElement('div');
    content.style.cssText = 'min-height:0;';
    pane.appendChild(content);

    let activeSub = 'messaging';

    function switchSub(id) {
      activeSub = id;
      nav.querySelectorAll('button[data-stab]').forEach(b => {
        const on = b.dataset.stab === id;
        b.style.background   = on ? '#00a884' : 'var(--bg-3)';
        b.style.color        = on ? '#111b21' : 'var(--text-1)';
        b.style.borderColor  = on ? '#00a884' : 'var(--bg-4)';
      });
      content.innerHTML = '';
      try {
        if (id === 'messaging') renderMessagingInto(content);
        else if (id === 'requests') renderJoinRequestsInto(content);
        else if (id === 'access')     renderAccessInto(content);
      } catch (e) {
        content.innerHTML = `<div style="color:#ef4444;font-size:12px;padding:8px 0;">Error loading section: ${escapeHtml(e.message || String(e))}</div>`;
      }
    }

    SUB_TABS.forEach(t => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.dataset.stab = t.id;
      btn.textContent = t.label;
      btn.style.cssText = 'background:var(--bg-3);border:1px solid var(--bg-4);color:var(--text-1);border-radius:20px;padding:5px 14px;font-size:11px;cursor:pointer;transition:background 0.15s;flex-shrink:0;';
      btn.addEventListener('click', () => switchSub(t.id));
      nav.appendChild(btn);
    });

    switchSub(activeSub);
  }

  // Wrappers that render into a given container (used by renderSettings)
  function renderMessagingInto(el) {
    const section = document.createElement('div');
    section.style.cssText = 'display:flex;flex-direction:column;gap:10px;';
    const title = document.createElement('div');
    title.style.cssText = 'font-size:11px;font-weight:600;color:var(--text-2);text-transform:uppercase;letter-spacing:0.5px;margin-bottom:2px;';
    title.innerHTML = '<i class="bi bi-chat-dots" style="margin-right:5px;"></i>Messaging Settings';
    section.appendChild(title);

    section.appendChild(toggleRow(
      'Restrict messages', 'Only admins can send messages', info.restrict,
      async (val) => {
        try {
          await apiFetch('/api/groups/settings', {
            method: 'POST',
            body: JSON.stringify({ sessionId: state.activeSessionId, groupId: state.activeChatId, setting: 'announcement', value: val }),
          });
          showToast(val ? 'Messages restricted to admins' : 'All members can send');
          info.restrict = !!val;
        } catch { showToast('Failed to update setting'); }
      }
    ));
    section.appendChild(toggleRow(
      'Require approval to join', 'New members need admin approval', info.joinApproval,
      async (val) => {
        try {
          await apiFetch('/api/groups/settings', {
            method: 'POST',
            body: JSON.stringify({ sessionId: state.activeSessionId, groupId: state.activeChatId, setting: 'membership_approval_mode', value: val }),
          });
          showToast(val ? 'Join approval required' : 'Open join enabled');
          info.joinApproval = !!val;
        } catch { showToast('Failed to update setting'); }
      }
    ));
    const disappearingSeconds = (state.disappearingByChat && state.activeChatId) ? (state.disappearingByChat[state.activeChatId] || 0) : 0;
    const disappearingLabel = disappearingSeconds === 86400 ? '24 hours'
      : disappearingSeconds === 604800 ? '7 days'
      : disappearingSeconds === 7776000 ? '90 days'
      : disappearingSeconds ? `${disappearingSeconds}s`
      : 'Off';
    section.appendChild(toggleRow(
      'Disappearing messages',
      `${disappearingLabel}`,
      disappearingSeconds > 0,
      async (val) => {
        if (val) {
          if (typeof openDisappearingOptions === 'function') openDisappearingOptions();
        } else if (typeof setDisappearing === 'function') {
          await setDisappearing(0);
        }
      }
    ));
    el.appendChild(section);
  }

  function renderModerationInto(el) {
    el.innerHTML = '<div style="color:var(--text-2);font-size:12px;">Loading...</div>';
    apiFetch('/api/group-moderation/' + encodeURIComponent(state.activeSessionId) + '/' + encodeURIComponent(state.activeChatId))
      .then(r => r.json()).then(cfg_r => {
        const cfg = cfg_r.data || {};
        el.innerHTML = '';

        const mkInput = (val, type = 'text') => {
          const i = document.createElement('input'); i.type = type; i.value = val ?? '';
          i.style.cssText = 'width:100%;background:var(--bg-3);border:1px solid var(--bg-3);border-radius:8px;padding:8px 12px;color:var(--text-1);font-size:13px;outline:none;box-sizing:border-box;'; return i;
        };
        const mkField = (label, input_el) => {
          const w = document.createElement('div'); w.style.cssText = 'margin-bottom:12px;';
          w.innerHTML = `<div style="font-size:12px;color:var(--text-2);margin-bottom:4px;">${label}</div>`; w.appendChild(input_el); return w;
        };

        el.appendChild(toggleRow('Enable Moderation', 'Auto-enforce spam and keyword rules', !!cfg.enabled, v => { enabledCb.checked = v; }));
        const enabledCb = el.querySelector('input[type=checkbox]');
        enabledCb.checked = !!cfg.enabled;

        const modeSel = document.createElement('select');
        modeSel.style.cssText = 'width:100%;background:var(--bg-3);border:1px solid var(--bg-3);border-radius:8px;padding:8px 12px;color:var(--text-1);font-size:13px;outline:none;';
        [{ v: 'warn', l: 'Warn only' }, { v: 'remove', l: 'Remove participant' }, { v: 'warn_then_remove', l: 'Warn then remove' }].forEach(({ v, l }) => {
          const o = document.createElement('option'); o.value = v; o.textContent = l; if (cfg.mode === v) o.selected = true; modeSel.appendChild(o);
        });
        el.appendChild(mkField('Action mode', modeSel));

        const spamThreshInp = mkInput(cfg.spam_threshold != null ? cfg.spam_threshold : 3, 'number');
        const spamWindowInp = mkInput(cfg.spam_window_secs != null ? cfg.spam_window_secs : 10, 'number');
        el.appendChild(mkField('Spam threshold (messages)', spamThreshInp));
        el.appendChild(mkField('Spam window (seconds)', spamWindowInp));

        el.appendChild(toggleRow('Block URLs', 'Remove any message containing a URL', !!cfg.url_filter, () => {}));
        const urlCb = el.querySelectorAll('input[type=checkbox]')[1];
        urlCb.checked = !!cfg.url_filter;

        const kwInp = mkInput(cfg.keyword_blacklist || '');
        kwInp.placeholder = 'spam,badword';
        el.appendChild(mkField('Keyword blacklist (comma-separated)', kwInp));

        const warnInp = mkInput(cfg.warn_message || 'Please avoid spam.');
        el.appendChild(mkField('Warning message', warnInp));

        const saveBtn = document.createElement('button');
        saveBtn.type = 'button';
        saveBtn.style.cssText = 'width:100%;background:#00a884;border:none;color:#111b21;border-radius:8px;padding:10px;font-size:14px;cursor:pointer;font-weight:600;margin-top:4px;';
        saveBtn.textContent = 'Save Moderation Config';
        saveBtn.onclick = async () => {
          saveBtn.disabled = true; saveBtn.textContent = 'Saving...';
          try {
            const res = await apiFetch('/api/group-moderation', {
              method: 'POST',
              body: JSON.stringify({ sessionId: state.activeSessionId, groupId: state.activeChatId, enabled: enabledCb.checked, mode: modeSel.value, spam_threshold: parseInt(spamThreshInp.value, 10) || 3, spam_window_secs: parseInt(spamWindowInp.value, 10) || 10, url_filter: urlCb.checked, keyword_blacklist: kwInp.value, warn_message: warnInp.value }),
            });
            const d = await res.json();
            showToast(d.success ? 'Saved' : (d.message || 'Failed'));
          } catch (e) { showToast('Error: ' + e.message); }
          saveBtn.disabled = false; saveBtn.textContent = 'Save Moderation Config';
        };
        el.appendChild(saveBtn);
      }).catch(() => { el.innerHTML = '<div style="color:#ef4444;font-size:12px;">Failed to load moderation config.</div>'; });
  }

  function renderJoinRequestsInto(el) {
    el.innerHTML = '<div style="color:var(--text-2);font-size:12px;">Loading join requests...</div>';
    apiFetch(`/api/groups/${encodeURIComponent(state.activeChatId)}/join-requests?sessionId=${encodeURIComponent(state.activeSessionId)}`)
      .then(r => r.json()).then(d => {
        el.innerHTML = '';
        const requests = d.data || [];
        if (!requests.length) {
          el.innerHTML = '<div style="color:var(--text-2);font-size:12px;">No pending join requests.</div>';
          return;
        }
        requests.forEach(req => {
          const requestIdentity = _joinRequestIdentity(req);
          const row = document.createElement('div');
          row.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:10px;padding:8px 0;border-bottom:1px solid var(--bg-3);cursor:' + (publicIdentityObfuscated ? 'default' : 'pointer') + ';';
          row.title = publicIdentityObfuscated ? '' : 'Open chat';
          row.tabIndex = 0;
          row.onclick = publicIdentityObfuscated ? null : (() => _openJoinRequestChat(requestIdentity));
          row.onkeydown = (ev) => {
            if (publicIdentityObfuscated) return;
            if (ev.key === 'Enter' || ev.key === ' ') {
              ev.preventDefault();
              _openJoinRequestChat(requestIdentity);
            }
          };
          const left = document.createElement('div');
          left.style.cssText = 'display:flex;align-items:center;gap:9px;min-width:0;flex:1;';
          const avatar = document.createElement('div');
          avatar.style.cssText = 'width:30px;height:30px;border-radius:50%;background:var(--bg-3);display:flex;align-items:center;justify-content:center;font-size:12px;font-weight:600;color:#aec3cc;flex-shrink:0;overflow:hidden;';
          const info = document.createElement('div');
          info.style.cssText = 'min-width:0;font-size:12px;color:var(--text-1);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;';
          const nameEl = document.createElement('div');
          const phoneEl = document.createElement('span');
          phoneEl.style.cssText = 'display:block;font-size:11px;color:var(--text-2);';
          info.appendChild(nameEl);
          info.appendChild(phoneEl);
          _paintJoinRequestIdentity(requestIdentity, { avatar, nameEl, phoneEl }, publicIdentityObfuscated);
          _refreshJoinRequestIdentity(requestIdentity, { avatar, nameEl, phoneEl }, publicIdentityObfuscated);
          left.appendChild(avatar);
          left.appendChild(info);
          row.appendChild(left);
          const btns = document.createElement('div');
          btns.style.cssText = 'display:flex;gap:6px;flex-shrink:0;';
          const apv = document.createElement('button'); apv.type = 'button';
          apv.textContent = 'Approve'; apv.style.cssText = 'background:#00a884;border:none;color:#111b21;border-radius:6px;padding:5px 10px;font-size:11px;cursor:pointer;font-weight:600;';
          apv.onclick = async (ev) => {
            ev.stopPropagation();
            try {
              const res = await apiFetch('/api/groups/requests/update', { method: 'POST', body: JSON.stringify({ sessionId: state.activeSessionId, groupId: state.activeChatId, jids: [requestIdentity.requestJid || requestIdentity.jid], action: 'approve' }) });
              const dd = await res.json();
              if (dd.success) { showToast('Approved'); row.remove(); } else showToast(dd.message || 'Failed');
            } catch (e) { showToast('Failed: ' + (e.message || 'Error')); }
          };
          const rej = document.createElement('button'); rej.type = 'button';
          rej.textContent = 'Reject'; rej.style.cssText = 'background:rgba(239,68,68,0.12);border:1px solid rgba(239,68,68,0.3);color:#ef4444;border-radius:6px;padding:5px 10px;font-size:11px;cursor:pointer;';
          rej.onclick = async (ev) => {
            ev.stopPropagation();
            try {
              const res = await apiFetch('/api/groups/requests/update', { method: 'POST', body: JSON.stringify({ sessionId: state.activeSessionId, groupId: state.activeChatId, jids: [requestIdentity.requestJid || requestIdentity.jid], action: 'reject' }) });
              const dd = await res.json();
              if (dd.success) { showToast('Rejected'); row.remove(); } else showToast(dd.message || 'Failed');
            } catch (e) { showToast('Failed: ' + (e.message || 'Error')); }
          };
          btns.appendChild(apv); btns.appendChild(rej); row.appendChild(btns);
          el.appendChild(row);
        });
      }).catch(() => { el.innerHTML = '<div style="color:#ef4444;font-size:12px;">Failed to load join requests.</div>'; });
  }

  function renderGatekeeperInto(el) {
    el.innerHTML = '<div style="color:var(--text-2);font-size:12px;margin-bottom:14px;">When set, new join requests will be checked against this URL before being approved. Return <code style="color:var(--text-1);">{"approved":true}</code> to allow.</div>';
    const urlInp = styledInput(info.gatekeeperUrl || '', 'https://your-server.com/check');
    el.appendChild(fieldGroup('Gatekeeper URL (optional)', urlInp));
    el.appendChild(toggleRow('Enable gatekeeper', 'Require external approval for new members', !!info.gatekeeperEnabled,
      async (val) => {
        try {
          await apiFetch('/api/groups/gatekeeper', {
            method: 'PUT',
            body: JSON.stringify({
              sessionId: state.activeSessionId,
              groupId: state.activeChatId,
              enabled: val,
              checkUrl: urlInp.value,
            }),
          });
          info.gatekeeperEnabled = val;
          showToast(val ? 'Gatekeeper enabled' : 'Gatekeeper disabled');
        } catch (e) { showToast('Failed: ' + (e.message || 'Error')); }
      }
    ));
    const saveBtn = document.createElement('button');
    saveBtn.type = 'button'; saveBtn.textContent = 'Save Gatekeeper URL';
    saveBtn.style.cssText = 'margin-top:10px;background:#00a884;border:none;color:#111b21;border-radius:8px;padding:8px 16px;font-size:13px;font-weight:600;cursor:pointer;';
    saveBtn.onclick = async () => {
      try {
        const res = await apiFetch('/api/groups/gatekeeper', {
          method: 'PUT',
          body: JSON.stringify({
            sessionId: state.activeSessionId,
            groupId: state.activeChatId,
            enabled: !!info.gatekeeperEnabled,
            checkUrl: urlInp.value,
          }),
        });
        const d = await res.json();
        showToast(d.success ? 'Saved' : (d.message || 'Failed'));
        if (d.success) info.gatekeeperUrl = urlInp.value;
      } catch (e) { showToast('Failed: ' + (e.message || 'Error')); }
    };
    el.appendChild(saveBtn);
  }

  function renderAccessInto(el) {
    el.innerHTML = '<div style="color:var(--text-2);font-size:12px;line-height:1.6;">Use the rail avatar menu and choose <b>Magic Link</b> to create a link for the current URL.</div>';
  }

  function renderTab() {
    if (!activeTab) return;
    if (activeTab === 'overview') return renderOverview();
    if (activeTab === 'appearance') return renderAppearance();
    if (activeTab === 'members') return renderMembers();
    if (activeTab === 'settings') return renderSettings();
    // Legacy support for any remaining direct calls
    if (activeTab === 'messaging') return renderMessaging();
    if (activeTab === 'mods') return renderMods();
    if (activeTab === 'moderation') return renderModeration();
    if (activeTab === 'gatekeeper') return renderGatekeeper();
    if (activeTab === 'access') return renderSettings();
    if (activeTab === 'invite') return renderInvite();
    if (activeTab === 'requests') return renderJoinRequests();
    if (activeTab === 'api') return renderAPI();
  }

  // Initial tab render
  setActive(activeTab);
}


function openJoinGroupOverlay() {
  const { overlay, body } = _mkOverlay({
    id: 'joinGroupOverlay',
    title: 'Join Group via Link',
    icon: 'bi-box-arrow-in-right',
    zIndex: 9000,
    noBackdropClose: true,
  });

  const lbl = document.createElement('label');
  lbl.className = 'form-label';
  lbl.textContent = 'Invite Link or Code';
  body.appendChild(lbl);

  const joinInp = document.createElement('input');
  joinInp.id = 'joinLinkInp';
  joinInp.type = 'text';
  joinInp.placeholder = 'https://chat.whatsapp.com/... or code';
  joinInp.className = 'form-inp mb-sm';
  body.appendChild(joinInp);

  const errEl = document.createElement('div');
  errEl.id = 'joinLinkErr';
  errEl.className = 'form-error mb-sm';
  errEl.style.display = 'none';
  body.appendChild(errEl);

  const btnRow = document.createElement('div');
  btnRow.className = 'form-row mt-sm';
  const submitBtn = document.createElement('button');
  submitBtn.id = 'joinLinkSubmit';
  submitBtn.type = 'button';
  submitBtn.className = 'btn btn-primary flex-1';
  submitBtn.textContent = 'Join';
  const cancelBtn = document.createElement('button');
  cancelBtn.type = 'button';
  cancelBtn.className = 'btn btn-secondary flex-1';
  cancelBtn.textContent = 'Cancel';
  cancelBtn.onclick = () => overlay.remove();
  btnRow.appendChild(submitBtn); btnRow.appendChild(cancelBtn);
  body.appendChild(btnRow);

  submitBtn.onclick = async () => {
    const raw = joinInp.value.trim();
    if (!raw) { errEl.textContent = 'Enter an invite link or code'; errEl.style.display = ''; return; }
    const code = raw.includes('chat.whatsapp.com/') ? raw.split('chat.whatsapp.com/').pop().trim() : raw;
    try {
      submitBtn.textContent = 'Joining...';
      const res = await apiFetch('/api/groups/join', {
        method: 'POST',
        body: JSON.stringify({ sessionId: state.activeSessionId, code }),
      });
      const d = await res.json();
      if (d.success) { showToast('Joined group!'); overlay.remove(); loadChats(); }
      else { errEl.textContent = d.message || 'Failed to join'; errEl.style.display = ''; submitBtn.textContent = 'Join'; }
    } catch { errEl.textContent = 'Network error'; errEl.style.display = ''; submitBtn.textContent = 'Join'; }
  };
}

function _joinRequestField(source, ...keys) {
  if (!source || typeof source !== 'object') return '';
  for (const key of keys) {
    const value = source[key];
    const text = String(value || '').trim();
    if (text) return text;
  }
  return '';
}

function _isWeakJoinRequestName(value) {
  const text = String(value || '').trim();
  if (!text) return true;
  if (['unknown', 'member'].includes(text.toLowerCase())) return true;
  if (text.includes('@')) return true;
  if (typeof isPhoneLikeLabel === 'function') return isPhoneLikeLabel(text);
  return /^\+?\d+$/.test(text);
}

function _pickJoinRequestName(...values) {
  for (const value of values) {
    const text = String(value || '').trim();
    if (!_isWeakJoinRequestName(text)) return text;
  }
  return null;
}

function _joinRequestIdentity(req = {}) {
  const source = req && typeof req === 'object'
    ? { ...(req.attrs && typeof req.attrs === 'object' ? req.attrs : {}), ...req }
    : { jid: req };
  const rawJid = _joinRequestField(source, 'jid', 'id', 'participant', 'participantJid', 'participant_jid', 'user', 'requester', 'requesterJid');
  const jid = typeof _normalizeJid === 'function' ? _normalizeJid(rawJid) : rawJid;
  const lid = typeof _normalizeJid === 'function'
    ? _normalizeJid(_joinRequestField(source, 'lid', 'lidJid', 'participant_lid'))
    : _joinRequestField(source, 'lid', 'lidJid', 'participant_lid');
  const pnJid = typeof _normalizeJid === 'function'
    ? _normalizeJid(_joinRequestField(source, 'pnJid', 'pn_jid', 'pn', 'participant_pn_jid'))
    : _joinRequestField(source, 'pnJid', 'pn_jid', 'pn', 'participant_pn_jid');
  const phone = typeof _extractIdentityPhone === 'function'
    ? _extractIdentityPhone(source.phone, source.phoneNumber, source.phone_number, source.waId, pnJid, jid)
    : String(source.phone || source.phoneNumber || '').replace(/^\+/, '').replace(/\D/g, '');
  const requestName = _pickJoinRequestName(
    source.displayName,
    source.display_name,
    source.verifiedName,
    source.verified_name,
    source.shortName,
    source.short_name,
    source.pushName,
    source.push_name,
    source.notify,
    source.name
  );
  const profilePicture = source.profilePicture || source.profilePicUrl || source.profile_picture || source.imgUrl || null;
  const seed = {
    ...source,
    jid: jid || pnJid || lid || (phone ? `${phone}@s.whatsapp.net` : ''),
    id: jid || pnJid || lid || (phone ? `${phone}@s.whatsapp.net` : ''),
    lid,
    pnJid,
    pn: phone || source.pn || '',
    phone,
    phoneNumber: phone,
    name: requestName || source.name || '',
    displayName: requestName || source.displayName || source.display_name || '',
    notify: source.notify || '',
    pushName: source.pushName || source.push_name || '',
    profilePicture,
    profilePicUrl: profilePicture,
  };
  if (typeof ingestLiveIdentityRecords === 'function') ingestLiveIdentityRecords([seed]);
  const identity = typeof getParticipantDisplayIdentity === 'function'
    ? getParticipantDisplayIdentity(seed)
    : null;
  const resolvedName = _pickJoinRequestName(
    typeof resolveContactDisplayName === 'function' ? resolveContactDisplayName(seed.jid || phone) : '',
    requestName,
    identity?.name,
    source.verifiedName,
    source.verified_name
  );
  const resolvedPhone = identity?.phone || phone || '';
  const targetJid = identity?.jid || seed.jid || (resolvedPhone ? `${resolvedPhone}@s.whatsapp.net` : '');
  const displayName = resolvedName || (resolvedPhone ? `+${resolvedPhone}` : 'Member');
  return {
    ...seed,
    requestJid: jid || seed.jid,
    jid: targetJid,
    id: targetJid,
    phone: resolvedPhone,
    phoneNumber: resolvedPhone,
    name: displayName,
    displayName,
    profilePicture: identity?.profilePicture || profilePicture || null,
    profilePicUrl: identity?.profilePicture || profilePicture || null,
  };
}

function _joinRequestDisplay(identity = {}, publicIdentityObfuscated = false) {
  const phone = identity.phone || '';
  const name = identity.name || identity.displayName || (phone ? `+${phone}` : 'Member');
  const displayName = publicIdentityObfuscated && typeof obfuscatePublicIdentityText === 'function'
    ? obfuscatePublicIdentityText(name)
    : name;
  const displayPhone = publicIdentityObfuscated && phone && typeof obfuscatePublicIdentityText === 'function'
    ? obfuscatePublicIdentityText(phone)
    : phone;
  return { name, phone, displayName, displayPhone };
}

function _paintJoinRequestIdentity(identity, elements = {}, publicIdentityObfuscated = false) {
  const { displayName, displayPhone } = _joinRequestDisplay(identity, publicIdentityObfuscated);
  if (elements.nameEl) elements.nameEl.textContent = displayName;
  if (elements.phoneEl) {
    elements.phoneEl.textContent = displayPhone
      ? (publicIdentityObfuscated ? displayPhone : `+${displayPhone}`)
      : (elements.emptyPhoneText || '');
    elements.phoneEl.style.display = displayPhone || elements.emptyPhoneText ? '' : 'none';
  }
  if (elements.avatar) {
    elements.avatar.textContent = getInitial(displayName);
    if (typeof populateAvatarElement === 'function') {
      populateAvatarElement(elements.avatar, {
        displayName,
        pictureUrl: publicIdentityObfuscated ? null : (identity.profilePicture || identity.profilePicUrl || null),
        target: publicIdentityObfuscated ? '' : (identity.jid || identity.phone || identity.requestJid || identity.id),
        type: 'preview',
      });
    }
  }
}

function _refreshJoinRequestIdentity(identity, elements = {}, publicIdentityObfuscated = false) {
  if (publicIdentityObfuscated || typeof ensureDirectIdentityHydrated !== 'function') return;
  const currentLabel = identity?.name || identity?.displayName || '';
  if (typeof shouldHydrateIdentityLabel === 'function' && currentLabel && !shouldHydrateIdentityLabel(currentLabel)) return;
  const target = identity?.jid || identity?.phone || identity?.requestJid || identity?.id || '';
  if (!target) return;
  ensureDirectIdentityHydrated(target, { sessionId: state.activeSessionId })
    .then((hydrated) => {
      if (!hydrated) return;
      const next = _joinRequestIdentity({
        ...identity,
        ...hydrated,
        requestJid: identity.requestJid || identity.jid || identity.id,
      });
      Object.assign(identity, next);
      _paintJoinRequestIdentity(identity, elements, publicIdentityObfuscated);
    })
    .catch(() => {});
}

function _openJoinRequestChat(identity, overlay = null) {
  if (!identity) return;
  const jid = identity.jid || identity.id || identity.requestJid || '';
  const phone = String(identity.phone || identity.pn || '').replace(/^\+/, '').replace(/\D/g, '');
  const name = identity.name || identity.displayName || (phone ? `+${phone}` : 'Member');
  const target = typeof normalizeContactTarget === 'function'
    ? normalizeContactTarget({ ...identity, jid, phone, name })
    : { ...identity, jid, phone, name };
  const targetJid = target?.jid || jid || (phone ? `${phone}@s.whatsapp.net` : '');
  if (typeof _mergeResolvedDirectChat === 'function') {
    _mergeResolvedDirectChat(targetJid || phone || jid, {
      jid: targetJid || jid,
      phone,
      pn: phone,
      name,
      profilePicture: identity.profilePicture || identity.profilePicUrl || target?.profilePicture || null,
      lid: identity.lid || target?.lid || null,
    });
  }
  if (overlay?.remove) overlay.remove();
  if (typeof switchRailTab === 'function') switchRailTab('railChats');
  const directChat = typeof findDirectChatByTargets === 'function'
    ? findDirectChatByTargets(targetJid, target?.phone, target?.pn, target?.lid, phone, jid)
    : null;
  if (directChat?.id && typeof _navigateToChat === 'function') {
    if (!_isWeakJoinRequestName(name)) directChat.name = name;
    if (phone) directChat.phone = phone;
    _navigateToChat(directChat.id);
    return;
  }
  if (phone && typeof openChatByPhone === 'function') {
    openChatByPhone(phone, name);
    return;
  }
  if (targetJid && typeof openOrCreateChat === 'function') {
    openOrCreateChat(targetJid, name);
    return;
  }
  if (typeof openContactFromAnywhere === 'function') openContactFromAnywhere(target, { preserveChatLayout: false });
}

function openJoinRequestsModal(groupInfo) {
  const existing = document.getElementById('joinRequestsModal');
  if (existing) { existing.remove(); return; }
  const publicIdentityObfuscated = typeof isPublicMagicLink === 'function' && isPublicMagicLink();

  const groupId = (typeof groupInfo === 'object' ? groupInfo.id : groupInfo) || state.activeChatId;
  const groupName = (typeof groupInfo === 'object' && (groupInfo.name || groupInfo.subject)) || 'Group';

  const overlay = document.createElement('div');
  overlay.id = 'joinRequestsModal';
  overlay.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,0.6);z-index:9100;display:flex;align-items:center;justify-content:center;';

  const card = document.createElement('div');
  card.style.cssText = 'background:var(--bg-2);border-radius:14px;width:420px;max-width:calc(100vw - 32px);max-height:80vh;display:flex;flex-direction:column;overflow:hidden;box-shadow:0 20px 50px rgba(0,0,0,0.5);';

  // Header
  const hdr = document.createElement('div');
  hdr.style.cssText = 'display:flex;align-items:center;justify-content:space-between;padding:16px 20px;border-bottom:1px solid var(--bg-3);flex-shrink:0;';
  hdr.innerHTML = `<div><div style="font-size:15px;font-weight:600;color:var(--text-1);">Join Requests</div><div style="font-size:12px;color:var(--text-2);margin-top:2px;">${escapeHtml(groupName)}</div></div>`;
  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.innerHTML = '<i class="bi bi-x-lg"></i>';
  closeBtn.style.cssText = 'background:none;border:none;color:var(--text-2);font-size:18px;cursor:pointer;padding:4px;';
  closeBtn.onclick = () => overlay.remove();
  hdr.appendChild(closeBtn);
  card.appendChild(hdr);

  // Body
  const body = document.createElement('div');
  body.style.cssText = 'flex:1;overflow-y:auto;padding:12px 16px;';
  body.innerHTML = '<div style="color:var(--text-2);font-size:13px;text-align:center;padding:20px 0;">Loading...</div>';
  card.appendChild(body);

  overlay.appendChild(card);
  overlay.onclick = e => { if (e.target === overlay) overlay.remove(); };
  document.body.appendChild(overlay);

  // Load requests
  (async () => {
    try {
      const r = await apiFetch('/api/groups/requests', {
        method: 'POST',
        body: JSON.stringify({ sessionId: state.activeSessionId, groupId }),
      });
      const d = await r.json();
      body.innerHTML = '';
      const reqs = d.data || [];
      if (!reqs.length) {
        body.innerHTML = '<div style="color:var(--text-2);font-size:13px;text-align:center;padding:24px 0;">No pending join requests.</div>';
        return;
      }

      // Approve all / Reject all bar
      const bulkBar = document.createElement('div');
      bulkBar.style.cssText = 'display:flex;gap:8px;margin-bottom:12px;';
      const approveAll = document.createElement('button');
      approveAll.type = 'button'; approveAll.textContent = `Approve all (${reqs.length})`;
      approveAll.style.cssText = 'flex:1;background:#00a884;border:none;color:#111b21;border-radius:8px;padding:8px;font-size:12px;font-weight:600;cursor:pointer;';
      const rejectAll = document.createElement('button');
      rejectAll.type = 'button'; rejectAll.textContent = 'Reject all';
      rejectAll.style.cssText = 'flex:1;background:rgba(239,68,68,0.12);border:1px solid rgba(239,68,68,0.3);color:#ef4444;border-radius:8px;padding:8px;font-size:12px;cursor:pointer;';
      bulkBar.appendChild(approveAll); bulkBar.appendChild(rejectAll);
      body.appendChild(bulkBar);

      const list = document.createElement('div');
      body.appendChild(list);

      function buildRow(req) {
        const requestIdentity = _joinRequestIdentity(req);
        const jid = requestIdentity.requestJid || requestIdentity.jid || requestIdentity.id || '';

        const row = document.createElement('div');
        row.style.cssText = 'display:flex;align-items:center;gap:12px;padding:10px 0;border-bottom:1px solid var(--bg-3);cursor:' + (publicIdentityObfuscated ? 'default' : 'pointer') + ';';
        row.title = publicIdentityObfuscated ? '' : 'Open chat';
        row.tabIndex = 0;
        row.onclick = publicIdentityObfuscated ? null : (() => _openJoinRequestChat(requestIdentity, overlay));
        row.onkeydown = (ev) => {
          if (publicIdentityObfuscated) return;
          if (ev.key === 'Enter' || ev.key === ' ') {
            ev.preventDefault();
            _openJoinRequestChat(requestIdentity, overlay);
          }
        };

        const avatar = document.createElement('div');
        avatar.style.cssText = 'width:38px;height:38px;border-radius:50%;background:var(--bg-3);display:flex;align-items:center;justify-content:center;font-size:15px;font-weight:600;color:#aec3cc;flex-shrink:0;overflow:hidden;';

        const info_div = document.createElement('div');
        info_div.style.cssText = 'flex:1;min-width:0;';
        const nameEl = document.createElement('div');
        nameEl.style.cssText = 'font-size:13px;color:var(--text-1);font-weight:500;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;';
        const subtitleEl = document.createElement('div');
        subtitleEl.style.cssText = 'font-size:11px;color:var(--text-2);margin-top:2px;';
        subtitleEl.textContent = 'Wants to join';
        info_div.appendChild(nameEl);
        info_div.appendChild(subtitleEl);
        _paintJoinRequestIdentity(requestIdentity, { avatar, nameEl }, publicIdentityObfuscated);
        _refreshJoinRequestIdentity(requestIdentity, { avatar, nameEl }, publicIdentityObfuscated);

        const btns = document.createElement('div');
        btns.style.cssText = 'display:flex;gap:6px;flex-shrink:0;';

        const apv = document.createElement('button'); apv.type = 'button'; apv.textContent = 'Approve';
        apv.style.cssText = 'background:#00a884;border:none;color:#111b21;border-radius:6px;padding:5px 10px;font-size:11px;font-weight:600;cursor:pointer;';
        apv.onclick = async (ev) => {
          ev.stopPropagation();
          apv.disabled = true; apv.textContent = '...';
          try {
            const res = await apiFetch('/api/groups/requests/update', { method: 'POST', body: JSON.stringify({ sessionId: state.activeSessionId, groupId, participants: [jid], action: 'approve' }) });
            const dd = await res.json();
            if (dd.success) { row.remove(); showToast(_joinRequestDisplay(requestIdentity, publicIdentityObfuscated).displayName + ' approved'); } else { showToast(dd.message || 'Failed'); apv.disabled = false; apv.textContent = 'Approve'; }
          } catch { showToast('Failed'); apv.disabled = false; apv.textContent = 'Approve'; }
        };

        const rej = document.createElement('button'); rej.type = 'button'; rej.textContent = 'Reject';
        rej.style.cssText = 'background:rgba(239,68,68,0.12);border:1px solid rgba(239,68,68,0.3);color:#ef4444;border-radius:6px;padding:5px 10px;font-size:11px;cursor:pointer;';
        rej.onclick = async (ev) => {
          ev.stopPropagation();
          rej.disabled = true; rej.textContent = '...';
          try {
            const res = await apiFetch('/api/groups/requests/update', { method: 'POST', body: JSON.stringify({ sessionId: state.activeSessionId, groupId, participants: [jid], action: 'reject' }) });
            const dd = await res.json();
            if (dd.success) { row.remove(); showToast(_joinRequestDisplay(requestIdentity, publicIdentityObfuscated).displayName + ' rejected'); } else { showToast(dd.message || 'Failed'); rej.disabled = false; rej.textContent = 'Reject'; }
          } catch { showToast('Failed'); rej.disabled = false; rej.textContent = 'Reject'; }
        };

        btns.appendChild(apv); btns.appendChild(rej);
        row.appendChild(avatar); row.appendChild(info_div); row.appendChild(btns);
        return row;
      }

      reqs.forEach(req => list.appendChild(buildRow(req)));

      approveAll.onclick = async () => {
        if (!confirm(`Approve all ${reqs.length} pending request${reqs.length === 1 ? '' : 's'}?`)) return;
        approveAll.disabled = true; approveAll.textContent = 'Approving...';
        const jids = reqs.map(r => {
          const identity = _joinRequestIdentity(r);
          return identity.requestJid || identity.jid || identity.id;
        }).filter(Boolean);
        try {
          const res = await apiFetch('/api/groups/requests/update', { method: 'POST', body: JSON.stringify({ sessionId: state.activeSessionId, groupId, participants: jids, action: 'approve' }) });
          const dd = await res.json();
          if (dd.success) { list.innerHTML = ''; showToast('All approved'); } else showToast(dd.message || 'Failed to approve');
        } catch (e) { showToast('Failed: ' + (e.message || 'Error')); }
        approveAll.disabled = false; approveAll.textContent = `Approve all (${reqs.length})`;
      };
      rejectAll.onclick = async () => {
        if (!confirm('Reject all pending requests?')) return;
        rejectAll.disabled = true; rejectAll.textContent = 'Rejecting...';
        const jids = reqs.map(r => {
          const identity = _joinRequestIdentity(r);
          return identity.requestJid || identity.jid || identity.id;
        }).filter(Boolean);
        try {
          const res = await apiFetch('/api/groups/requests/update', { method: 'POST', body: JSON.stringify({ sessionId: state.activeSessionId, groupId, participants: jids, action: 'reject' }) });
          const dd = await res.json();
          if (dd.success) { list.innerHTML = ''; showToast('All rejected'); } else showToast(dd.message || 'Failed');
        } catch (e) { showToast('Failed: ' + (e.message || 'Error')); }
        rejectAll.disabled = false; rejectAll.textContent = 'Reject all';
      };
    } catch { body.innerHTML = '<div style="color:#ef4444;font-size:13px;text-align:center;padding:20px 0;">Failed to load join requests.</div>'; }
  })();
}

function openParticipantMenu(p, groupInfo, evt) {
  if (typeof isViewOnlyMagicLink === 'function' && isViewOnlyMagicLink()) return;
  const existing = document.getElementById('participantMenu');
  if (existing) { existing.remove(); }
  const sourceParticipantOverlay = evt?.target?.closest?.('.participant-list-overlay') || null;

  const meta = _getParticipantIdentity(p);
  const jid = meta.jid;
  const name = meta.name;
  const phone = meta.phone;
  const publicIdentityObfuscated = typeof isPublicMagicLink === 'function' && isPublicMagicLink();
  const displayName = publicIdentityObfuscated && typeof obfuscatePublicIdentityText === 'function'
    ? obfuscatePublicIdentityText(name)
    : name;
  const displayPhone = publicIdentityObfuscated && phone && typeof obfuscatePublicIdentityText === 'function'
    ? obfuscatePublicIdentityText(phone)
    : phone;
  const myPhone = state.sessions.find(s => s.sessionId === state.activeSessionId)?.phoneNumber || '';
  const isSelf = jid && myPhone && (typeof _extractIdentityPhone === 'function' ? _extractIdentityPhone(jid) : jid.replace(/@.*/, '')) === myPhone;
  const amIAdmin = !!(groupInfo?.participants?.some((p) => {
    const pPhone = typeof _extractIdentityPhone === 'function'
      ? _extractIdentityPhone(p.jid, p.id, p.phone, p.pn)
      : (p.jid || p.id || '').replace(/@.*/, '');
    return pPhone === myPhone && p.isAdmin;
  }));

  const menu = document.createElement('div');
  menu.id = 'participantMenu';
  menu.className = 'ctx-menu';

  // Header with name + phone
  const hdr = document.createElement('div');
  hdr.className = 'ctx-menu-hdr';
  hdr.innerHTML = `<div class="truncate text-md font-600">${escapeHtml(displayName)}</div>` +
    (displayPhone && displayPhone !== displayName ? `<div class="text-xs text-muted mt-xs">${escapeHtml(publicIdentityObfuscated ? displayPhone : ('+' + displayPhone))}</div>` : '');
  menu.appendChild(hdr);

  function addItem(icon, label, danger, onClick) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'ctx-menu-item' + (danger ? ' danger' : '');
    btn.innerHTML = `<i class="bi ${icon}"></i><span>${label}</span>`;
    btn.onclick = (e) => { e.stopPropagation(); menu.remove(); document.removeEventListener('mousedown', outsideClick); onClick(); };
    menu.appendChild(btn);
  }

  function closeParticipantListOverlays() {
    if (sourceParticipantOverlay?.isConnected) sourceParticipantOverlay.remove();
    document.querySelectorAll('.participant-list-overlay').forEach((el) => {
      if (el !== sourceParticipantOverlay) el.remove();
    });
  }

  addItem('bi-chat-dots', 'Message', false, () => {
    if (publicIdentityObfuscated) {
      if (typeof showToast === 'function') showToast('Contact details are hidden for public links');
      return;
    }
    const target = typeof normalizeContactTarget === 'function'
      ? normalizeContactTarget({ jid, phone, name, profilePicture: p?.profilePicture || p?.profilePicUrl || null, lid: p?.lid || null })
      : { jid };
    const targetJid = target?.jid || jid;
    if (typeof _mergeResolvedDirectChat === 'function') {
      _mergeResolvedDirectChat(targetJid || phone || jid, {
        jid: targetJid || jid,
        phone,
        pn: phone,
        name,
        profilePicture: p?.profilePicture || p?.profilePicUrl || target?.profilePicture || null,
      });
    }
    closeParticipantListOverlays();
    const directChat = typeof findDirectChatByTargets === 'function'
      ? findDirectChatByTargets(targetJid, target?.phone, target?.pn, target?.lid, phone, jid)
      : (typeof findDirectChatByTarget === 'function'
        ? findDirectChatByTarget(targetJid || target?.phone || phone || '')
        : null);
    if (directChat?.id && typeof _navigateToChat === 'function') {
      if (name && (typeof isPhoneLikeLabel !== 'function' || !isPhoneLikeLabel(name))) directChat.name = name;
      if (phone) directChat.phone = phone;
      _navigateToChat(directChat.id);
      return;
    }
    const targetPhone = String(target?.phone || target?.pn || phone || '')
      .replace(/^\+/, '')
      .replace(/\D/g, '');
    if (targetPhone && typeof openChatByPhone === 'function') {
      if (typeof switchRailTab === 'function') switchRailTab('railChats');
      openChatByPhone(targetPhone, name);
      return;
    }
    if (targetJid && !String(targetJid).endsWith('@g.us') && typeof _navigateToChat === 'function') {
      _navigateToChat(targetJid);
    } else if (typeof openContactFromAnywhere === 'function') {
      openContactFromAnywhere(target, { preserveChatLayout: false });
    }
  });

  if (groupInfo?.isGroup && !isSelf && amIAdmin) {
    if (p.isAdmin) {
      addItem('bi-person-dash', 'Remove admin', false, async () => {
        if (!confirm(`Remove admin role from ${name}?`)) return;
        try {
          const res = await apiFetch('/api/groups/participants', {
            method: 'POST',
            body: JSON.stringify({ sessionId: state.activeSessionId, groupId: state.activeChatId, participants: [jid], action: 'demote' }),
          });
          const data = await res.json();
          if (!data.success) showToast('Failed: ' + (data.message || 'Error'));
          else { showToast('Admin removed'); loadChatInfo(); }
        } catch (err) { showToast('Error: ' + err.message); }
      });
    } else {
      addItem('bi-person-check', 'Make admin', false, async () => {
        if (!confirm(`Promote ${name} to group admin?`)) return;
        try {
          const res = await apiFetch('/api/groups/participants', {
            method: 'POST',
            body: JSON.stringify({ sessionId: state.activeSessionId, groupId: state.activeChatId, participants: [jid], action: 'promote' }),
          });
          const data = await res.json();
          if (!data.success) showToast('Failed: ' + (data.message || 'Error'));
          else { showToast('Promoted to admin'); loadChatInfo(); }
        } catch (err) { showToast('Error: ' + err.message); }
      });
    }
    addItem('bi-person-x', 'Remove from group', true, async () => {
      if (!confirm(`Remove ${name} from the group?`)) return;
      try {
        const res = await apiFetch('/api/groups/participants', {
          method: 'POST',
          body: JSON.stringify({ sessionId: state.activeSessionId, groupId: state.activeChatId, participants: [jid], action: 'remove' }),
        });
        const data = await res.json();
        if (!data.success) showToast('Failed: ' + (data.message || 'Error'));
        else { showToast('Removed from group'); loadChatInfo(); }
      } catch (err) { showToast('Error: ' + err.message); }
    });
  }

  document.body.appendChild(menu);

  // Position near click, flip if near edge
  const cx = evt?.clientX || window.innerWidth / 2;
  const cy = evt?.clientY || window.innerHeight / 2;
  const mw = menu.offsetWidth || 220;
  const mh = menu.offsetHeight || 160;
  const left = Math.min(cx, window.innerWidth - mw - 8);
  const top = cy + mh > window.innerHeight - 8 ? cy - mh : cy;
  menu.style.left = Math.max(8, left) + 'px';
  menu.style.top = Math.max(8, top) + 'px';

  function outsideClick(e) { if (!menu.contains(e.target)) { menu.remove(); document.removeEventListener('mousedown', outsideClick); } }
  setTimeout(() => document.addEventListener('mousedown', outsideClick), 0);
}


function renderMessages() {
  try {
    _renderMessages();
  } catch (err) {
    console.error('[renderMessages] error:', err);
    const container = document.getElementById('messageList');
    if (container) {
      container.innerHTML = '<div class="empty-state" style="color:#ef4444;font-size:13px;padding:24px;text-align:center">Failed to render messages. Try reopening the chat.</div>';
    }
  }
}

let _renderMessagesFrame = null;
function scheduleRenderMessages() {
  if (_renderMessagesFrame != null) return;
  const run = () => {
    _renderMessagesFrame = null;
    renderMessages();
  };
  if (typeof requestAnimationFrame === 'function' && document.visibilityState !== 'hidden') {
    _renderMessagesFrame = requestAnimationFrame(run);
  } else {
    _renderMessagesFrame = setTimeout(run, 80);
  }
}

function _getRenderedMessages() {
  if (!Array.isArray(state.messages) || state.messages.length === 0) return [];
  const windowSize = Math.max(MESSAGE_RENDER_WINDOW_INITIAL, _msgRenderWindow || 0);
  if (state.messages.length <= windowSize) return state.messages;
  return state.messages.slice(0, windowSize);
}

function _expandRenderedMessagesWindow() {
  if (!Array.isArray(state.messages) || _msgLoadingMore) return false;
  if (_msgRenderWindow >= state.messages.length) return false;

  _preserveMsgScroll = true;
  _msgRenderWindow = Math.min(state.messages.length, _msgRenderWindow + MESSAGE_RENDER_WINDOW_STEP);
  renderMessages();
  return true;
}


function _renderMessages() {
  const container = document.getElementById('messageList');
  if (!container) return;
  const prevScrollTop = container.scrollTop || 0;
  const restoreScrollAnchor = _preserveMsgScroll ? _captureMessageScrollAnchor() : null;
  const shouldStayNearBottom = _isMessageListNearBottom(prevScrollTop);
  const renderedMessages = _getRenderedMessages();
  container.innerHTML = '';
  // Re-attach sentinel for auto-load-more (P3-PERF-1)
  if (state.activeChatId && state.messages.length > 0) {
    requestAnimationFrame(_initMsgScrollLoadMore);
  }
  if (!state.activeChatId) {
    renderWelcomeState();
    return;
  }
  if (renderedMessages.length === 0) {
    const emptyDiv = document.createElement('div');
    emptyDiv.className = 'empty-state';
    emptyDiv.style.cssText = 'color:var(--text-2);font-size:14px;display:flex;flex-direction:column;align-items:center;justify-content:center;flex:1;height:100%;gap:12px;';
    emptyDiv.innerHTML = '<i class="bi bi-chat-dots" style="font-size:32px;opacity:0.3;"></i><span>No messages yet.</span>';
    const reloadBtn = document.createElement('button');
    reloadBtn.type = 'button';
    reloadBtn.style.cssText = 'background:var(--bg-3);border:none;color:var(--text-1);border-radius:6px;padding:7px 18px;font-size:12px;cursor:pointer;';
    reloadBtn.textContent = 'Load messages';
    reloadBtn.onclick = () => { _msgEmptyTs = 0; loadMessages(); };
    emptyDiv.appendChild(reloadBtn);
    container.appendChild(emptyDiv);
    updateScrollFab();
    return;
  }
  const activeChatRow = state.chats.find((c) => c.id === state.activeChatId) || null;
  const activeInfoForChat = state.activeChatInfo?.id === state.activeChatId ? state.activeChatInfo : null;
  const activeCommunityMeta = state.communityMap?.[state.activeChatId] || null;
  const isGroup = !!(
    activeChatRow?.isGroup ||
    activeInfoForChat?.isGroup ||
    activeCommunityMeta ||
    String(state.activeChatId || '').endsWith('@g.us')
  );
  const fragment = document.createDocumentFragment();
  const participants = Array.isArray(state.activeChatInfo?.participants) ? state.activeChatInfo.participants : [];
  const publicIdentityObfuscated = typeof isPublicMagicLink === 'function' && isPublicMagicLink();
  const viewOnlyMagicActionsBlocked = typeof isViewOnlyMagicLink === 'function' && isViewOnlyMagicLink();
  if (isGroup && !participants.length) {
    ensureActiveGroupParticipantsHydrated();
  }
  const participantLookup = new Map();
  participants.forEach((participant) => {
    const participantJid = String(participant?.jid || participant?.id || '').replace('@c.us', '@s.whatsapp.net');
    const participantLid = String(participant?.lid || '');
    const participantPhone = typeof _extractIdentityPhone === 'function'
      ? _extractIdentityPhone(participant?.phone, participant?.pn, participant?.phoneNumber, participantJid)
      : String(participant?.phone || participant?.pn || participant?.phoneNumber || '').replace(/@.*/, '').replace(/^\+/, '').replace(/\D/g, '');
    if (participantJid) participantLookup.set(participantJid, participant);
    if (participantLid) participantLookup.set(participantLid, participant);
    if (participantPhone && !participantLookup.has(participantPhone)) participantLookup.set(participantPhone, participant);
  });
  const contactLookup = new Map();
  (state.contacts || []).forEach((contact) => {
    const contactJid = String(contact?.jid || contact?.id || '').replace('@c.us', '@s.whatsapp.net');
    const contactLid = String(contact?.lid || '');
    const contactPhone = typeof _extractIdentityPhone === 'function'
      ? _extractIdentityPhone(contact?.phone, contact?.phoneNumber, contact?.pn, contactJid)
      : String(contact?.phone || contact?.phoneNumber || '').replace(/@.*/, '').replace(/^\+/, '').replace(/\D/g, '');
    if (contactJid) contactLookup.set(contactJid, contact);
    if (contactLid) contactLookup.set(contactLid, contact);
    if (contactPhone && !contactLookup.has(contactPhone)) contactLookup.set(contactPhone, contact);
  });
  const senderMetaCache = new Map();
  function resolveGroupSenderMeta(message) {
    const senderJid = String(message?.sender || '').replace('@c.us', '@s.whatsapp.net');
    if (!senderJid) return { name: 'Unknown', phone: null, profilePicture: null };
    if (senderMetaCache.has(senderJid)) return senderMetaCache.get(senderJid);

    const senderDigits = typeof _extractIdentityPhone === 'function'
      ? _extractIdentityPhone(senderJid)
      : (senderJid.endsWith('@lid') ? '' : senderJid.replace(/@.*/, '').replace(/^\+/, '').replace(/\D/g, ''));
    const participant = (typeof resolveActiveParticipant === 'function' ? resolveActiveParticipant(senderJid) : null)
      || participantLookup.get(senderJid)
      || (senderDigits ? participantLookup.get(senderDigits) : null)
      || null;
    const contact = contactLookup.get(senderJid) || (senderDigits ? contactLookup.get(senderDigits) : null) || null;
    const participantIdentity = typeof getParticipantDisplayIdentity === 'function'
      ? getParticipantDisplayIdentity({ ...(contact || {}), ...(participant || {}), jid: participant?.jid || senderJid, id: participant?.id || senderJid })
      : null;
    const resolvedPhone = typeof _extractIdentityPhone === 'function'
      ? _extractIdentityPhone(
        participantIdentity?.phone,
        participant?.phone,
        participant?.pn,
        participant?.phoneNumber,
        contact?.phone,
        contact?.pn,
        contact?.phoneNumber,
        senderDigits
      )
      : String(participantIdentity?.phone || participant?.phone || participant?.pn || contact?.phone || senderDigits || '').replace(/@.*/, '').replace(/^\+/, '').replace(/\D/g, '');
    const messageSenderName = (message?.senderName && !isPhoneLikeLabel(message.senderName) && !String(message.senderName).includes('@'))
      ? message.senderName
      : null;
    const resolvedName =
      participantIdentity?.name ||
      messageSenderName ||
      (senderJid && !senderJid.endsWith('@g.us') ? resolveContactDisplayName(senderJid) : null) ||
      (senderDigits ? `+${senderDigits}` : null) ||
      'Unknown';

    const meta = {
      name: resolvedName,
      phone: resolvedPhone || null,
      profilePicture: participantIdentity?.profilePicture || participant?.profilePicture || participant?.profilePicUrl || contact?.profilePicture || contact?.profilePicUrl || null,
    };
    senderMetaCache.set(senderJid, meta);
    return meta;
  }
  // Filter out messages that should never appear as bubbles
  const HIDDEN_TYPES = new Set(['reaction', 'protocol']);
  renderedMessages.forEach((m, i) => {
    // Reaction/protocol messages are handled via WS events, not as visible bubbles
      if (HIDDEN_TYPES.has(m.type) || _isHiddenTimelineProtocolMessage(m)) return;

    // Notification messages (group join/leave/subject change) -> centered grey pill
    // Also catch unknown-type messages with no content in a group (stub messages stored before fix)
    const _isSystemMsg = m.type === 'notification' || m.type === 'system'
      || ((m.type === 'unknown' || !m.type) && !!m.content?.stubType)
      || (m.type === 'unknown' && !m.text && !m.content && !m.mediaUrl && !m.thumbnail && m.isGroup);
    if (_isSystemMsg) {
      const pillWrap = document.createElement('div');
      pillWrap.style.cssText = 'display:flex;justify-content:center;padding:2px 0;';
      const pill = document.createElement('span');
      pill.style.cssText = 'background:var(--bg-1);color:var(--text-2);font-size:11.5px;padding:4px 12px;border-radius:7px;text-align:center;max-width:80%;box-shadow:0 1px 2px rgba(0,0,0,0.3);display:inline-flex;align-items:center;gap:5px;';
      const notifText = m.text || (typeof m.content === 'string' ? m.content : '') || 'Group updated';
      const notifIcon = _getSystemMessageIcon(m.content?.stubType, notifText);
      pill.innerHTML = `<i class="bi ${notifIcon}" style="font-size:10px;"></i>`;
      const textSpan = document.createElement('span');
      textSpan.innerHTML = _renderSystemMessageHtml(m);
      textSpan.querySelectorAll('.system-contact-link, .notif-phone-link').forEach(el => {
        if (publicIdentityObfuscated) {
          el.removeAttribute('href');
          el.style.cursor = 'default';
          return;
        }
        el.onclick = (e) => {
          e.stopPropagation();
          const ph = String(el.dataset.phone || '').replace(/^\+/, '').replace(/\D/g, '');
          const jid = String(el.dataset.jid || '').trim() || (ph ? `${ph}@s.whatsapp.net` : '');
          if (!jid && !ph) return;
          if (typeof openContactFromAnywhere === 'function') {
            openContactFromAnywhere(
              { jid, id: jid, name: resolveContactDisplayName(jid || ph) || ph, phone: ph || null },
              { preserveChatLayout: !!isGroup }
            );
          } else if (typeof _navigateToChat === 'function') {
            _navigateToChat(jid);
          }
        };
      });
      pill.appendChild(textSpan);
      pillWrap.appendChild(pill);
      fragment.appendChild(pillWrap);
      // Date separator check
      const nextMsg = renderedMessages[i + 1];
      if (nextMsg && getDateKey(m.timestamp) !== getDateKey(nextMsg.timestamp)) {
        fragment.appendChild(buildDateSeparator(nextMsg.timestamp));
      }
      if (i === renderedMessages.length - 1 && m.timestamp) {
        fragment.appendChild(buildDateSeparator(m.timestamp));
      }
      return;
    }

    const row = document.createElement('div');
    // messages are newest-first; with flex-direction:column-reverse, lower index = visually lower
    // has-tail: last bubble in a group (visually lowest) â€” different sender/none below
    const lowerMsg = i > 0 ? renderedMessages[i - 1] : null;
    const upperMsg = renderedMessages[i + 1]; // older msg (visually above)
    const hasTail = !lowerMsg || lowerMsg.fromMe !== m.fromMe;
    // isFirstInGroup: topmost bubble in group â€” different sender or different person above
    const isFirstInGroup = !upperMsg || upperMsg.fromMe !== m.fromMe || upperMsg.sender !== m.sender;
    row.className = 'message-row ' + (m.fromMe ? 'from-me' : 'from-them') + (hasTail ? ' has-tail' : '') + (m.isScheduled ? ' is-scheduled' : '');
    row.setAttribute('data-msg-id', m.id);
    row.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      if (viewOnlyMagicActionsBlocked) return;
      showMessageContextMenu(m, e.clientX, e.clientY);
    });

    const bubble = document.createElement('div');
    bubble.className = 'message-bubble';

    bubble.appendChild(buildMessageContent(m));

    // Group sender name â€” only on the topmost bubble of a consecutive sender group
    if (isGroup && !m.fromMe && isFirstInGroup) {
      const senderMeta = resolveGroupSenderMeta(m);
      const resolvedName = senderMeta.name;
      const displaySenderName = publicIdentityObfuscated && typeof obfuscatePublicIdentityText === 'function'
        ? obfuscatePublicIdentityText(resolvedName, { visibleChars: 3 })
        : resolvedName;
      const senderPhoneDigits = typeof _extractIdentityPhone === 'function'
        ? _extractIdentityPhone(senderMeta.phone)
        : String(senderMeta.phone || '').replace(/@.*/, '').replace(/^\+/, '').replace(/\D/g, '');
      const senderPhoneLabel = senderPhoneDigits ? `+${senderPhoneDigits}` : '';
      const displaySenderPhone = publicIdentityObfuscated && typeof obfuscatePublicIdentityText === 'function'
        ? obfuscatePublicIdentityText(senderPhoneLabel, { visibleChars: 3 })
        : senderPhoneLabel;
      const senderNameEl = document.createElement('div');
      senderNameEl.className = 'message-sender-name';
      const senderLabelEl = document.createElement('span');
      senderLabelEl.className = 'message-sender-label';
      senderLabelEl.textContent = displaySenderName;
      senderNameEl.appendChild(senderLabelEl);
      if (senderPhoneLabel && resolvedName !== senderPhoneLabel) {
        const senderPhoneEl = document.createElement('span');
        senderPhoneEl.className = 'message-sender-phone';
        senderPhoneEl.textContent = displaySenderPhone;
        senderNameEl.appendChild(senderPhoneEl);
      }
      senderNameEl.style.cursor = publicIdentityObfuscated ? 'default' : 'pointer';
      senderNameEl.onclick = (e) => {
        e.stopPropagation();
        if (publicIdentityObfuscated) return;
        if (!m.sender) return;
        const senderPhone = senderMeta.phone || (typeof _extractIdentityPhone === 'function' ? _extractIdentityPhone(m.sender) : (m.sender.endsWith('@lid') ? null : m.sender.replace(/@.*/, '')));
        if (typeof openContactFromAnywhere === 'function') {
          openContactFromAnywhere(
            { jid: m.sender, phone: senderPhone, name: resolvedName },
            { preserveChatLayout: true }
          );
        }
        else openContactProfileOverlay({ jid: m.sender, phone: senderPhone, name: resolvedName });
      };
      bubble.insertBefore(senderNameEl, bubble.firstChild);
    }

    const metaDiv = document.createElement('div');
    metaDiv.className = 'message-meta';
    if (m.isEdited) {
      const editedLabel = document.createElement('span');
      editedLabel.style.cssText = 'font-size:12px;color:var(--text-2);font-style:italic;margin-right:4px;';
      editedLabel.textContent = 'Edited';
      metaDiv.appendChild(editedLabel);
    }
    const timeSpan = document.createElement('span');
    timeSpan.textContent = formatTime(m.timestamp);
    // Show exact timestamp on hover (WhatsApp-like)
    if (m.timestamp) {
      try { timeSpan.title = new Date(m.timestamp).toLocaleString(); } catch {}
    }
    metaDiv.appendChild(timeSpan);

    if (m.fromMe) {
      const ackSpan = document.createElement('span');
      ackSpan.className = 'message-ack' + (m.isScheduled ? ' message-schedule-ack' + (m.scheduleStatus === 'failed' ? ' is-failed' : '') : '');
      ackSpan.setAttribute('data-ack-id', m.id);
      if (m.isScheduled) {
        const scheduledAt = Number(m.scheduledSendAt || m.timestamp || 0);
        const titlePrefix = m.scheduleStatus === 'failed' ? 'Scheduled message failed' : 'Scheduled message';
        try {
          ackSpan.title = scheduledAt ? `${titlePrefix}: ${new Date(scheduledAt).toLocaleString()}` : titlePrefix;
        } catch {
          ackSpan.title = titlePrefix;
        }
        ackSpan.setAttribute('aria-label', ackSpan.title);
        ackSpan.innerHTML = '<i class="bi ' + (m.scheduleStatus === 'failed' ? 'bi-exclamation-triangle' : 'bi-clock-history') + '"></i>';
      } else {
        ackSpan.innerHTML = getAckIcon(m.ack, m.timestamp);
      }
      metaDiv.appendChild(ackSpan);
    }

    bubble.appendChild(metaDiv);

    if (!viewOnlyMagicActionsBlocked) {
      const actions = document.createElement('div');
      actions.className = 'message-actions';

      if (!m.isScheduled) {
        const reactBtn = document.createElement('button');
        reactBtn.type = 'button';
        reactBtn.className = 'message-action-button message-reaction-action-button';
        reactBtn.title = 'React';
        reactBtn.setAttribute('aria-label', 'React to message');
        reactBtn.innerHTML = '<i class="bi bi-emoji-smile"></i>';
        reactBtn.onclick = (e) => {
          e.stopPropagation();
          if (typeof openReactionPicker === 'function') openReactionPicker(m, reactBtn);
        };
        actions.appendChild(reactBtn);
      }

      const menuBtn = document.createElement('button');
      menuBtn.type = 'button';
      menuBtn.className = 'message-action-button';
      menuBtn.title = 'More options';
      menuBtn.innerHTML = '<i class="bi bi-chevron-down"></i>';
      menuBtn.onclick = (e) => {
        e.stopPropagation();
        showMessageContextMenu(m, e.clientX, e.clientY);
      };
      actions.appendChild(menuBtn);
      bubble.appendChild(actions);
    }

    // Reactions bar â€” outside bubble, below it (WhatsApp style)
    const bubbleWrap = document.createElement('div');
    bubbleWrap.className = 'bubble-wrap';
    bubbleWrap.appendChild(bubble);
    if (state.reactions[m.id] && Object.keys(state.reactions[m.id]).length) {
      const reactionBar = buildReactionBar(m.id);
      if (reactionBar) bubbleWrap.appendChild(reactionBar);
    }

    // WhatsApp-style sender avatar for received group messages (top of each sender group, like mobile)
    if (isGroup && !m.fromMe) {
      const avWrap = document.createElement('div');
      avWrap.style.cssText = 'width:32px;flex-shrink:0;display:flex;align-items:flex-start;padding-top:2px;margin-right:4px;';
      if (isFirstInGroup) {
        const senderMeta = resolveGroupSenderMeta(m);
        const senderDisplayName = senderMeta.name;
        const displaySenderName = publicIdentityObfuscated && typeof obfuscatePublicIdentityText === 'function'
          ? obfuscatePublicIdentityText(senderDisplayName, { visibleChars: 3 })
          : senderDisplayName;
        const senderPic = senderMeta.profilePicture || null;
        const av = document.createElement('div');
        av.style.cssText = 'width:30px;height:30px;border-radius:50%;background:var(--bg-4);display:flex;align-items:center;justify-content:center;font-size:11px;font-weight:600;color:var(--text-1);overflow:hidden;flex-shrink:0;cursor:' + (publicIdentityObfuscated ? 'default' : 'pointer') + ';';
        populateAvatarElement(av, {
          displayName: displaySenderName,
          pictureUrl: publicIdentityObfuscated ? null : senderPic,
          target: publicIdentityObfuscated ? '' : (m.sender || senderMeta.phone || ''),
          type: 'preview',
        });
        av.title = displaySenderName;
        av.onclick = (e) => {
          e.stopPropagation();
          if (publicIdentityObfuscated) return;
          if (!m.sender) return;
          const senderPhone = senderMeta.phone || (typeof _extractIdentityPhone === 'function' ? _extractIdentityPhone(m.sender) : (m.sender.endsWith('@lid') ? null : m.sender.replace(/@.*/, '')));
          if (typeof openContactFromAnywhere === 'function') {
            openContactFromAnywhere(
              { jid: m.sender, phone: senderPhone, name: senderDisplayName },
              { preserveChatLayout: true }
            );
          }
        };
        avWrap.appendChild(av);
      }
      row.appendChild(avWrap);
    }
    row.appendChild(bubbleWrap);
    fragment.appendChild(row);

    // Date separator: appears above older messages (after row in DOM, before next in visual order)
    // messages[i+1] is the next-older message; add separator when it crosses a day boundary
    const nextMsg = renderedMessages[i + 1];
    if (nextMsg && getDateKey(m.timestamp) !== getDateKey(nextMsg.timestamp)) {
      fragment.appendChild(buildDateSeparator(nextMsg.timestamp));
    }
    // Separator for the oldest message group (at the very top)
    if (i === renderedMessages.length - 1 && m.timestamp) {
      fragment.appendChild(buildDateSeparator(m.timestamp));
    }
  });
  // "Beginning of conversation" notice â€” shown when few messages so the dark space doesn't look broken
  if (state.messages.length > renderedMessages.length) {
    const moreNotice = document.createElement('div');
    moreNotice.style.cssText = 'display:flex;justify-content:center;padding:10px 0 4px;';
    const moreBtn = document.createElement('button');
    moreBtn.type = 'button';
    moreBtn.style.cssText = 'background:var(--bg-1);border:1px solid var(--bg-3);color:var(--text-2);border-radius:999px;padding:6px 12px;font-size:11.5px;cursor:pointer;';
    moreBtn.textContent = `Show ${Math.min(MESSAGE_RENDER_WINDOW_STEP, state.messages.length - renderedMessages.length)} older loaded messages`;
    moreBtn.onclick = () => { _expandRenderedMessagesWindow(); };
    moreNotice.appendChild(moreBtn);
    fragment.appendChild(moreNotice);
  }
  if (renderedMessages.length < 10 && !_msgCursor) {
    const notice = document.createElement('div');
    notice.style.cssText = 'display:flex;justify-content:center;padding:24px 0 8px;';
    const pill = document.createElement('span');
    pill.style.cssText = 'background:var(--bg-1);color:var(--text-2);font-size:11.5px;padding:6px 14px;border-radius:8px;text-align:center;line-height:1.5;max-width:280px;box-shadow:0 1px 2px rgba(0,0,0,0.3);';
    pill.innerHTML = '\uD83D\uDD12 Messages are end-to-end encrypted.<br>No one outside can read them.';
    notice.appendChild(pill);
    fragment.appendChild(notice);
  }
  container.appendChild(fragment);
  // With flex-direction:column-reverse, scrollTop=0 shows newest (bottom)
  if (_preserveMsgScroll) {
    if (typeof restoreScrollAnchor === 'function') restoreScrollAnchor();
  } else if (shouldStayNearBottom) {
    container.scrollTop = 0;
  } else {
    container.scrollTop = prevScrollTop;
  }
  _preserveMsgScroll = false;
  updateScrollFab();
  if (_multiSelectActive) _updateMessageSelectState();
}


function buildReactionBar(msgId) {
  const reacts = state.reactions[msgId];
  if (!reacts || !Object.keys(reacts).length) return null;
  const entries = Object.entries(reacts).filter(([, s]) => (Array.isArray(s) ? s.length : (s || 0)) > 0);
  if (!entries.length) return null;

  const bar = document.createElement('div');
  bar.className = 'msg-reaction-bar';
  bar.setAttribute('data-reaction-bar', msgId);

  // Single compact pill: all unique emojis (up to 3) + total count
  const pill = document.createElement('span');
  pill.className = 'msg-reaction-pill';
  pill.style.cursor = 'pointer';

  let total = 0;
  const emojiStr = entries.slice(0, 3).map(([emoji, s]) => {
    const cnt = Array.isArray(s) ? s.length : (s || 1);
    total += cnt;
    return emoji;
  }).join('');
  // Add remaining counts if more than shown
  entries.slice(3).forEach(([, s]) => { total += Array.isArray(s) ? s.length : (s || 1); });

  const emojiSpan = document.createElement('span');
  emojiSpan.textContent = emojiStr;
  pill.appendChild(emojiSpan);

  if (total > 0) {
    const countSpan = document.createElement('span');
    countSpan.className = 'reaction-count';
    countSpan.textContent = total;
    pill.appendChild(countSpan);
  }

  pill.onclick = (e) => { e.stopPropagation(); openReactionDetailsPopup(reacts, e, msgId); };
  bar.appendChild(pill);
  return bar;
}

function openReactionDetailsPopup(reacts, evt, msgId = '') {
  const existing = document.getElementById('reactionDetailsPopup');
  if (existing) { existing.remove(); return; }

  const entries = Object.entries(reacts).filter(([, s]) => (Array.isArray(s) ? s.length : (s || 0)) > 0);
  let total = 0;
  entries.forEach(([, s]) => { total += Array.isArray(s) ? s.length : (s || 1); });

  const popup = document.createElement('div');
  popup.id = 'reactionDetailsPopup';
  popup.className = 'reaction-details-popup';

  const header = document.createElement('div');
  header.className = 'reaction-details-header';
  header.textContent = `${total} ${total === 1 ? 'reaction' : 'reactions'}`;

  const tabBar = document.createElement('div');
  tabBar.className = 'reaction-details-tabs';

  if (!(typeof isViewOnlyMagicLink === 'function' && isViewOnlyMagicLink())) {
    const addBtn = document.createElement('button');
    addBtn.type = 'button';
    addBtn.className = 'reaction-details-add';
    addBtn.title = 'React';
    addBtn.innerHTML = '<i class="bi bi-emoji-smile"></i>';
    addBtn.onclick = (e) => {
      e.stopPropagation();
      const message = (state.messages || []).find((item) => item.id === msgId || item.messageId === msgId);
      if (!message || typeof openReactionPicker !== 'function') return;
      popup.remove();
      const row = document.querySelector(`[data-msg-id="${CSS.escape(msgId)}"]`);
      openReactionPicker(message, row || addBtn);
    };
    tabBar.appendChild(addBtn);
  }

  const list = document.createElement('div');
  list.className = 'reaction-details-list';

  const getRows = (filterEmoji) => {
    if (filterEmoji) {
      const values = Array.isArray(reacts[filterEmoji]) ? reacts[filterEmoji] : [reacts[filterEmoji]];
      return values.filter(Boolean).map((entry) => ({ ...entry, _emoji: filterEmoji }));
    }
    return entries.flatMap(([emoji, values]) => (Array.isArray(values) ? values : [values])
      .filter(Boolean)
      .map((entry) => ({ ...entry, _emoji: emoji })));
  };

  const reactionOwnerLabel = (entry) => {
    if (entry?.fromMe) return 'You';
    const label = _reactionOwnerIdentity(entry).name || 'Unknown';
    return (typeof isPublicMagicLink === 'function' && isPublicMagicLink() && typeof obfuscatePublicIdentityText === 'function')
      ? obfuscatePublicIdentityText(label)
      : label;
  };

  const reactionOwnerMeta = (entry) => {
    if (typeof isPublicMagicLink === 'function' && isPublicMagicLink()) return '';
    const identity = _reactionOwnerIdentity(entry);
    const phone = identity?.phone || (typeof _extractIdentityPhone === 'function' ? _extractIdentityPhone(entry?.sender || '') : '');
    if (phone) return `+${phone}`;
    if (entry?.fromMe) return 'You';
    return '';
  };

  const refreshReactionOwnerRow = (entry, row, avatar, nameEl, metaEl) => {
    if (entry?.fromMe || typeof ensureDirectIdentityHydrated !== 'function') return;
    if (typeof isPublicMagicLink === 'function' && isPublicMagicLink()) return;
    const identity = _reactionOwnerIdentity(entry);
    const target = _reactionOwnerDirectTarget(entry, identity);
    if (!target) return;
    ensureDirectIdentityHydrated(target, { sessionId: state.activeSessionId }).then((hydrated) => {
      if (!hydrated || !row.isConnected) return;
      const nextIdentity = _reactionOwnerIdentity({ ...entry, ...hydrated, sender: entry.sender || hydrated.jid || hydrated.id || target });
      entry.name = nextIdentity.name || entry.name;
      entry.phone = nextIdentity.phone || entry.phone;
      entry.profilePicture = nextIdentity.profilePicture || entry.profilePicture || null;
      entry.profilePicUrl = entry.profilePicture;
      const nextName = nextIdentity.name || reactionOwnerLabel(entry);
      nameEl.textContent = nextName;
      const nextMeta = reactionOwnerMeta({ ...entry, ...nextIdentity });
      if (nextMeta) {
        metaEl.textContent = nextMeta;
        if (!metaEl.parentNode) row.querySelector('.reaction-details-info')?.appendChild(metaEl);
      } else if (metaEl.parentNode) {
        metaEl.remove();
      }
      if (typeof populateAvatarElement === 'function') {
        populateAvatarElement(avatar, {
          displayName: nextName,
          pictureUrl: nextIdentity.profilePicture || null,
          target,
          type: 'preview',
        });
      }
    }).catch(() => {});
  };

  const renderTab = (filterEmoji) => {
    list.innerHTML = '';
    getRows(filterEmoji).forEach((entry) => {
      const ownerIdentity = _reactionOwnerIdentity(entry);
      const target = _reactionOwnerDirectTarget(entry, ownerIdentity);
      const row = document.createElement('div');
      row.className = 'reaction-details-row';
      const publicIdentityObfuscated = typeof isPublicMagicLink === 'function' && isPublicMagicLink();
      if (target && !publicIdentityObfuscated) {
        row.classList.add('clickable');
        row.tabIndex = 0;
        row.setAttribute('role', 'button');
        row.title = 'Open chat';
        row.onclick = (e) => {
          e.stopPropagation();
          _openReactionOwnerChat(entry, popup);
        };
        row.onkeydown = (e) => {
          if (e.key !== 'Enter' && e.key !== ' ') return;
          e.preventDefault();
          e.stopPropagation();
          _openReactionOwnerChat(entry, popup);
        };
      }

      const avatar = document.createElement('div');
      avatar.className = 'reaction-details-avatar';
      const rawDisplayName = ownerIdentity.name || reactionOwnerLabel(entry);
      const displayName = publicIdentityObfuscated && typeof obfuscatePublicIdentityText === 'function'
        ? obfuscatePublicIdentityText(rawDisplayName)
        : rawDisplayName;
      if (typeof populateAvatarElement === 'function') {
        populateAvatarElement(avatar, {
          displayName,
          pictureUrl: publicIdentityObfuscated ? null : (ownerIdentity.profilePicture || null),
          target: publicIdentityObfuscated ? '' : (target || entry.sender || ''),
          type: 'preview',
        });
      } else {
        avatar.textContent = getInitial(displayName);
      }

      const info = document.createElement('div');
      info.className = 'reaction-details-info';
      const nameEl = document.createElement('div');
      nameEl.className = 'reaction-details-name';
      nameEl.textContent = displayName;
      info.appendChild(nameEl);
      const meta = reactionOwnerMeta(entry);
      const metaEl = document.createElement('div');
      metaEl.className = 'reaction-details-meta';
      if (meta) {
        metaEl.textContent = meta;
        info.appendChild(metaEl);
      }

      const emojiEl = document.createElement('div');
      emojiEl.className = 'reaction-details-row-emoji';
      emojiEl.textContent = entry._emoji || filterEmoji || '';

      row.appendChild(avatar);
      row.appendChild(info);
      row.appendChild(emojiEl);
      list.appendChild(row);
      refreshReactionOwnerRow(entry, row, avatar, nameEl, metaEl);
    });
  };

  const setActiveTab = (btn, filterEmoji) => {
    tabBar.querySelectorAll('.reaction-details-tab').forEach((tab) => tab.classList.remove('active'));
    btn.classList.add('active');
    renderTab(filterEmoji);
  };

  const mkTab = (emoji, filterEmoji, count, isActive = false) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'reaction-details-tab' + (isActive ? ' active' : '');
    btn.innerHTML = `<span class="reaction-details-tab-emoji">${emoji}</span><span class="reaction-details-tab-count">${count}</span>`;
    btn.onclick = () => setActiveTab(btn, filterEmoji);
    return btn;
  };

  entries.forEach(([emoji, s]) => {
    const cnt = Array.isArray(s) ? s.length : (s || 1);
    tabBar.appendChild(mkTab(emoji, emoji, cnt));
  });

  popup.appendChild(header);
  popup.appendChild(tabBar);
  renderTab(null);
  popup.appendChild(list);
  document.body.appendChild(popup);

  const cx = evt?.clientX || window.innerWidth / 2;
  const cy = evt?.clientY || window.innerHeight / 2;
  const rect = popup.getBoundingClientRect();
  const left = Math.max(8, Math.min(cx - 44, window.innerWidth - rect.width - 8));
  const top = cy + rect.height > window.innerHeight - 8 ? cy - rect.height - 10 : cy + 8;
  popup.style.left = `${left}px`;
  popup.style.top = `${Math.max(8, top)}px`;

  function outsideClick(e) { if (!popup.contains(e.target)) { popup.remove(); document.removeEventListener('mousedown', outsideClick); } }
  setTimeout(() => document.addEventListener('mousedown', outsideClick), 0);
}

function updateReactionDisplay(rowEl, msgId) {
  const wrap = rowEl.querySelector('.bubble-wrap') || rowEl;
  const existing = wrap.querySelector('[data-reaction-bar]');
  if (existing) existing.remove();
  const bar = buildReactionBar(msgId);
  if (bar) wrap.appendChild(bar);
}


async function _triggerBrowserDownload(url, filename) {
  if (!url) return;
  let downloadUrl = url;
  let shouldRevoke = false;
  try {
    if (/^(data:|https?:)/i.test(String(url))) {
      const resp = await fetch(url);
      const blob = await resp.blob();
      downloadUrl = URL.createObjectURL(blob);
      shouldRevoke = true;
    }
    const link = document.createElement('a');
    link.href = downloadUrl;
    const safeFilename = _sanitizeDownloadFilename(filename || '', 'download');
    link.download = safeFilename || 'download';
    link.rel = 'noopener';
    link.style.display = 'none';
    document.body.appendChild(link);
    link.click();
    requestAnimationFrame(() => link.remove());
  } finally {
    if (shouldRevoke) {
      setTimeout(() => URL.revokeObjectURL(downloadUrl), 1000);
    }
  }
}

function _downloadExtensionFromMimeType(mimeType = '') {
  const normalized = String(mimeType || '').trim().toLowerCase();
  if (!normalized) return '';
  const known = {
    'application/pdf': 'pdf',
    'application/json': 'json',
    'application/msword': 'doc',
    'application/vnd.ms-excel': 'xls',
    'application/vnd.ms-powerpoint': 'ppt',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'pptx',
    'application/zip': 'zip',
    'application/x-rar-compressed': 'rar',
    'text/plain': 'txt',
    'text/csv': 'csv',
    'image/jpeg': 'jpg',
    'image/png': 'png',
    'image/webp': 'webp',
    'image/gif': 'gif',
    'video/mp4': 'mp4',
    'video/3gpp': '3gp',
    'audio/ogg': 'ogg',
    'audio/mpeg': 'mp3',
    'audio/mp4': 'm4a',
    'audio/aac': 'aac',
  };
  if (known[normalized]) return known[normalized];
  const slashIndex = normalized.indexOf('/');
  const suffix = slashIndex >= 0 ? normalized.slice(slashIndex + 1) : normalized;
  return suffix.split(';')[0].replace(/[^a-z0-9.+-]/g, '') || '';
}

function _sanitizeDownloadFilename(filename, fallbackBase = 'media', mimeType = '') {
  const cleaned = String(filename || '')
    .replace(/[\\/:*?"<>|]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\.+$/, '');
  if (cleaned && !/\.enc$/i.test(cleaned)) return cleaned;
  const extension = _downloadExtensionFromMimeType(mimeType);
  return extension ? `${fallbackBase}.${extension}` : fallbackBase;
}

const _mediaCacheMemory = new Map();
const _mediaCacheTtlMs = 7 * 24 * 60 * 60 * 1000;
const _mediaCacheMaxEntries = 120;
const _mediaRequestPromises = new Map();
let _mediaAutoDownloadObserver = null;
let _mediaAutoDownloadObserverRoot = null;
let _mediaRefreshQueued = false;

function _getMediaCacheKey(message) {
  const sessionId = String(state.activeSessionId || '').trim();
  const chatId = String(message?.chatId || state.activeChatId || '').trim();
  const messageId = String(message?.id || '').trim();
  if (!sessionId || !chatId || !messageId) return '';
  return `media:${sessionId}:${chatId}:${messageId}`;
}

function _rememberCachedMedia(key, entry) {
  if (!key || !entry?.url) return;
  _mediaCacheMemory.delete(key);
  _mediaCacheMemory.set(key, entry);
  while (_mediaCacheMemory.size > _mediaCacheMaxEntries) {
    const oldestKey = _mediaCacheMemory.keys().next().value;
    if (!oldestKey) break;
    _mediaCacheMemory.delete(oldestKey);
  }
}

function _ensureMediaAutoDownloadObserver() {
  const root = document.getElementById('messageList') || null;
  if (typeof IntersectionObserver === 'undefined') return null;
  if (_mediaAutoDownloadObserver && _mediaAutoDownloadObserverRoot === root) return _mediaAutoDownloadObserver;
  if (_mediaAutoDownloadObserver) {
    try { _mediaAutoDownloadObserver.disconnect(); } catch {}
    _mediaAutoDownloadObserver = null;
  }
  _mediaAutoDownloadObserver = new IntersectionObserver((entries) => {
    entries.forEach((entry) => {
      if (!entry.isIntersecting) return;
      const target = entry.target;
      _mediaAutoDownloadObserver.unobserve(target);
      const handler = target._viewportMediaHandler;
      if (typeof handler === 'function') {
        Promise.resolve().then(() => handler()).catch(() => {});
      }
    });
  }, {
    root,
    rootMargin: '180px 0px',
    threshold: 0.1,
  });
  _mediaAutoDownloadObserverRoot = root;
  return _mediaAutoDownloadObserver;
}

function _isElementNearMessageViewport(element) {
  const root = document.getElementById('messageList');
  if (!element || !root || !element.isConnected) return false;
  const rootRect = root.getBoundingClientRect();
  const rect = element.getBoundingClientRect();
  const verticalPadding = 220;
  return rect.bottom >= (rootRect.top - verticalPadding) && rect.top <= (rootRect.bottom + verticalPadding);
}

function _observeViewportMedia(element, handler) {
  if (!element || typeof handler !== 'function') return;
  const observer = _ensureMediaAutoDownloadObserver();
  if (!observer) {
    Promise.resolve().then(() => handler()).catch(() => {});
    return;
  }
  element._viewportMediaHandler = handler;
  observer.observe(element);
  if (_isElementNearMessageViewport(element)) {
    Promise.resolve().then(() => {
      if (!element.isConnected) return;
      try { observer.unobserve(element); } catch {}
      return handler();
    }).catch(() => {});
  }
}

function _queueMediaMessageRefresh() {
  if (_mediaRefreshQueued) return;
  _mediaRefreshQueued = true;
  requestAnimationFrame(() => {
    _mediaRefreshQueued = false;
    _preserveMsgScroll = true;
    if (typeof renderMessages === 'function') renderMessages();
  });
}

function _isCachedMediaFresh(entry) {
  return !!(entry?.url && Number(entry.expiresAt || 0) > Date.now());
}

function _applyCachedMediaToMessage(message, cached) {
  if (!message || !cached?.url) return cached || null;
  message.mediaUrl = cached.url;
  if (cached.filename) message.filename = cached.filename;
  if (cached.mimeType) message.mimeType = cached.mimeType;
  return cached;
}

function _shouldFetchStableMediaPayload(url = '') {
  const raw = String(url || '').trim();
  if (!raw) return true;
  if (/^data:/i.test(raw) || /^blob:/i.test(raw)) return false;
  if (/^https?:/i.test(raw)) return true;
  return false;
}

function _hasStableInlineMedia(message) {
  return !!(message?.mediaUrl && !_shouldFetchStableMediaPayload(message.mediaUrl));
}

async function _getCachedMessageMedia(message) {
  const cacheKey = _getMediaCacheKey(message);
  if (!cacheKey) return null;

  const memoryEntry = _mediaCacheMemory.get(cacheKey);
  if (_isCachedMediaFresh(memoryEntry)) {
    return _applyCachedMediaToMessage(message, memoryEntry);
  }
  if (memoryEntry) _mediaCacheMemory.delete(cacheKey);

  if (typeof _idbGetIfFresh !== 'function') return null;
  const storedEntry = await _idbGetIfFresh(cacheKey);
  if (!_isCachedMediaFresh(storedEntry)) return null;
  _rememberCachedMedia(cacheKey, storedEntry);
  return _applyCachedMediaToMessage(message, storedEntry);
}

async function _cacheMessageMedia(message, payload) {
  const cacheKey = _getMediaCacheKey(message);
  if (!cacheKey || !payload?.url) return null;
  const fallbackBase =
    message?.type === 'document' ? 'document'
      : message?.type === 'image' || message?.type === 'sticker' ? 'image'
      : message?.type === 'video' || message?.type === 'video_note' ? 'video'
      : message?.type === 'audio' || message?.type === 'ptt' ? 'audio'
      : 'media';
  const filename = _sanitizeDownloadFilename(
    payload.filename || message?.filename || null,
    fallbackBase,
    payload.mimeType || message?.mimeType || null
  );
  const entry = {
    url: payload.url,
    filename,
    mimeType: payload.mimeType || message?.mimeType || null,
    expiresAt: Date.now() + _mediaCacheTtlMs,
  };
  _rememberCachedMedia(cacheKey, entry);
  if (typeof _idbSet === 'function') {
    await _idbSet(cacheKey, entry, _mediaCacheTtlMs);
  }
  return _applyCachedMediaToMessage(message, entry);
}

async function _getOrFetchMessageMedia(message, { force = false } = {}) {
  if (!message) throw new Error('Message is required');
  const cacheKey = _getMediaCacheKey(message);
  if (!force) {
    const cached = await _getCachedMessageMedia(message);
    if (cached?.url) return cached;
    if (message.mediaUrl && !_shouldFetchStableMediaPayload(message.mediaUrl)) {
      return _cacheMessageMedia(message, {
        url: message.mediaUrl,
        filename: message.filename || null,
        mimeType: message.mimeType || null,
      });
    }
    if (cacheKey && _mediaRequestPromises.has(cacheKey)) {
      return _mediaRequestPromises.get(cacheKey);
    }
  }

  const request = (async () => {
    const chatId = message.chatId || state.activeChatId;
    const res = await apiFetch('/api/chats/messages/download-media', {
      method: 'POST',
      body: JSON.stringify({ sessionId: state.activeSessionId, chatId, messageId: message.id }),
    });
    const data = await res.json();
    if (!data.success || !data.data?.url) {
      throw new Error(data.message || 'Download failed');
    }
    return _cacheMessageMedia(message, data.data);
  })();

  if (cacheKey && !force) {
    _mediaRequestPromises.set(cacheKey, request);
  }
  try {
    return await request;
  } finally {
    if (cacheKey) _mediaRequestPromises.delete(cacheKey);
  }
}

function openMediaLightbox({ src, type = 'image', filename = '', downloadUrl = null }) {
  const existing = document.getElementById('mediaLightbox');
  if (existing) existing.remove();

  const overlay = document.createElement('div');
  overlay.id = 'mediaLightbox';
  overlay.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,0.92);z-index:9999;display:flex;flex-direction:column;align-items:center;justify-content:center;';

  // Top bar
  const bar = document.createElement('div');
  bar.style.cssText = 'position:absolute;top:0;left:0;right:0;display:flex;align-items:center;justify-content:space-between;padding:12px 16px;background:linear-gradient(rgba(0,0,0,0.6),transparent);z-index:1;';
  const nameEl = document.createElement('div');
  nameEl.style.cssText = 'color:var(--text-1);font-size:13px;max-width:60%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;';
  nameEl.textContent = filename || (type === 'video' ? 'Video' : 'Image');
  bar.appendChild(nameEl);
  const actions = document.createElement('div');
  actions.style.cssText = 'display:flex;gap:10px;align-items:center;';
  const dlUrl = downloadUrl || src;
  if (dlUrl) {
    const dlBtn = document.createElement('button');
    dlBtn.type = 'button';
    dlBtn.style.cssText = 'background:none;border:none;color:var(--text-1);font-size:20px;text-decoration:none;opacity:0.85;cursor:pointer;padding:0;';
    dlBtn.innerHTML = '<i class="bi bi-download"></i>';
    dlBtn.onclick = async () => {
      dlBtn.disabled = true;
      try {
        await _triggerBrowserDownload(dlUrl, filename || 'media');
      } catch {
        showToast('Download failed');
      } finally {
        dlBtn.disabled = false;
      }
    };
    actions.appendChild(dlBtn);
  }
  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.innerHTML = '<i class="bi bi-x-lg"></i>';
  closeBtn.style.cssText = 'background:none;border:none;color:var(--text-1);font-size:22px;cursor:pointer;opacity:0.85;padding:0;';
  closeBtn.onclick = () => overlay.remove();
  actions.appendChild(closeBtn);
  bar.appendChild(actions);
  overlay.appendChild(bar);

  // Content
  if (type === 'video') {
    const video = document.createElement('video');
    video.preload = 'metadata';
    video.controls = true;
    video.autoplay = true;
    video.style.cssText = 'max-width:100%;max-height:80vh;border-radius:8px;';
    video.src = src;
    overlay.appendChild(video);
  } else if (type === 'audio') {
    const wrap = document.createElement('div');
    wrap.style.cssText = 'display:flex;flex-direction:column;align-items:center;gap:16px;';
    wrap.innerHTML = '<i class="bi bi-music-note-beamed" style="font-size:64px;color:var(--text-2);"></i>';
    const audio = document.createElement('audio');
    audio.src = src; audio.controls = true; audio.autoplay = true;
    audio.style.cssText = 'width:320px;border-radius:8px;';
    wrap.appendChild(audio);
    const lbl = document.createElement('div');
    lbl.style.cssText = 'color:var(--text-2);font-size:13px;'; lbl.textContent = filename || 'Audio';
    wrap.appendChild(lbl);
    overlay.appendChild(wrap);
  } else {
    // Image
    const img = document.createElement('img');
    img.src = src;
    let scale = 1;
    img.style.cssText = 'max-width:92vw;max-height:88vh;object-fit:contain;border-radius:4px;cursor:zoom-in;transform-origin:center center;transition:transform .12s ease-out;';
    const applyScale = () => {
      img.style.transform = `scale(${scale})`;
      img.style.cursor = scale > 1.01 ? 'zoom-out' : 'zoom-in';
    };
    img.onclick = (e) => {
      e.stopPropagation();
      scale = scale > 1.01 ? 1 : 1.8;
      applyScale();
    };
    img.addEventListener('wheel', (e) => {
      e.preventDefault();
      const delta = e.deltaY < 0 ? 0.18 : -0.18;
      scale = Math.min(4, Math.max(1, +(scale + delta).toFixed(2)));
      applyScale();
    }, { passive: false });
    overlay.appendChild(img);
  }

  overlay.onclick = (e) => { if (e.target === overlay) overlay.remove(); };
  document.addEventListener('keydown', function esc(e) { if (e.key === 'Escape') { overlay.remove(); document.removeEventListener('keydown', esc); } });
  document.body.appendChild(overlay);
}


function _escapeMentionAttr(value) {
  return String(value || '').replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function _mentionComparableToken(value) {
  return String(value || '')
    .trim()
    .replace(/^@+/, '')
    .replace(/[.,!?;:)\]}]+$/g, '')
    .toLowerCase()
    .replace(/\s+/g, '_');
}

function _mentionIdentityForJid(jid) {
  const target = String(jid || '').trim().replace('@c.us', '@s.whatsapp.net');
  const identity = typeof resolveMentionIdentity === 'function'
    ? resolveMentionIdentity(target)
    : null;
  const phone = identity?.phone || (typeof _extractIdentityPhone === 'function' ? _extractIdentityPhone(target) : target.replace(/@.*/, '').replace(/^\+/, '').replace(/\D/g, ''));
  const name = identity?.name || (typeof resolveContactDisplayName === 'function' ? resolveContactDisplayName(target || phone) : '') || (phone ? `+${phone}` : target);
  return {
    jid: identity?.jid || target || (phone ? `${phone}@s.whatsapp.net` : ''),
    phone,
    name,
  };
}

function _mentionTokensForIdentity(identity) {
  const tokens = new Set();
  const add = (value) => {
    const token = _mentionComparableToken(value);
    if (token) tokens.add(token);
  };
  add(identity?.name);
  add(identity?.phone);
  add(identity?.jid);
  if (identity?.phone) add(identity.phone.replace(/\D/g, ''));
  return tokens;
}

function _renderMentionChipHtml(rawToken, identity) {
  const publicIdentityObfuscated = typeof isPublicMagicLink === 'function' && isPublicMagicLink();
  const label = publicIdentityObfuscated && typeof obfuscatePublicIdentityText === 'function'
    ? obfuscatePublicIdentityText(identity?.name || rawToken || 'Unknown', { visibleChars: 3 })
    : (identity?.name || rawToken || 'Unknown');
  const safeName = escapeHtml(label);
  return `<span class="mention-chip" data-jid="${_escapeMentionAttr(publicIdentityObfuscated ? '' : identity?.jid)}" data-phone="${_escapeMentionAttr(publicIdentityObfuscated ? '' : identity?.phone)}" title="@${_escapeMentionAttr(publicIdentityObfuscated ? label : rawToken)}">@${safeName}</span>`;
}

function _renderMentionAllChipHtml(rawToken, mentions) {
  const label = _mentionComparableToken(rawToken) === 'here' ? 'here' : 'all';
  return `<span class="mention-chip mention-chip-all" data-mention-kind="all" data-mentioned-jids="${_escapeMentionAttr((mentions || []).join(','))}" title="@${_escapeMentionAttr(rawToken)}">@${label}</span>`;
}

function _messageDisplayText(...values) {
  const pickFromValue = (value, depth = 0) => {
    if (value == null || depth > 3) return '';
    if (typeof value === 'string') return value;
    if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint') return String(value);
    if (Array.isArray(value)) {
      for (const entry of value) {
        const text = pickFromValue(entry, depth + 1);
        if (text) return text;
      }
      return '';
    }
    if (typeof value !== 'object') return '';
    const keys = [
      'text',
      'displayText',
      'selectedDisplayText',
      'contentText',
      'title',
      'name',
      'subject',
      'description',
      'body',
      'caption',
      'footer',
      'footerText',
      'selectedRowId',
      'selectedId',
      'id',
      'fileName',
      'filename',
    ];
    for (const key of keys) {
      const text = pickFromValue(value[key], depth + 1);
      if (text) return text;
    }
    return '';
  };

  for (const value of values) {
    const text = pickFromValue(value);
    if (text) return text;
  }
  return '';
}

function formatWAText(raw, message = null) {
  const rawText = _messageDisplayText(raw);
  if (!rawText) return '';
  const mentionedJids = Array.isArray(message?.mentions) ? [...new Set(message.mentions.filter(Boolean))] : [];
  const mentionedIdentities = mentionedJids.map(_mentionIdentityForJid).filter((item) => item.jid || item.phone);
  let mentionCursor = 0;
  // Escape HTML first
  let s = rawText.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  // Blockquote: lines starting with > (after HTML escape, '>' becomes '&gt;')
  s = s.replace(/^&gt;\s*(.*?)$/gm, '<span style="display:block;border-left:3px solid #8696a0;padding-left:8px;color:#9aabb5;margin:2px 0;font-style:italic">$1</span>');
  // ```code``` (must come before single backtick)
  s = s.replace(/```([\s\S]*?)```/g, (_, c) => `<code style="font-family:monospace;background:rgba(0,0,0,0.25);border-radius:3px;padding:1px 3px;font-size:12px">${c}</code>`);
  // `mono`
  s = s.replace(/`([^`\n]+?)`/g, (_, c) => `<code style="font-family:monospace;background:rgba(0,0,0,0.25);border-radius:3px;padding:1px 3px;font-size:12px">${c}</code>`);
  // *bold*
  s = s.replace(/\*([^\*\n]+?)\*/g, '<strong>$1</strong>');
  // _italic_
  s = s.replace(/_([^_\n]+?)_/g, '<em>$1</em>');
  // ~strikethrough~
  s = s.replace(/~([^~\n]+?)~/g, '<del>$1</del>');
  // URLs -> clickable links (http/https)
  s = s.replace(/(https?:\/\/[^\s<>"']+)/g, '<a href="$1" target="_blank" rel="noopener" style="color:#53bdeb;word-break:break-all">$1</a>');
  // @mentions from Baileys contextInfo.mentionedJid, plus numeric fallback for older rows.
  s = s.replace(/@([^\s<>"']+)/g, (match, rawToken) => {
    const token = _mentionComparableToken(rawToken);
    if (!token) return match;
    if (['all', 'everyone', 'here'].includes(token) && mentionedJids.length > 1) {
      return _renderMentionAllChipHtml(rawToken, mentionedJids);
    }
    let identity = mentionedIdentities.find((item) => _mentionTokensForIdentity(item).has(token));
    if (!identity && mentionedIdentities.length) {
      identity = mentionedIdentities[Math.min(mentionCursor, mentionedIdentities.length - 1)];
      mentionCursor += 1;
    }
    if (!identity && /^\+?\d{5,20}$/.test(token)) {
      const num = token.replace(/^\+/, '').replace(/\D/g, '');
      identity = typeof resolveMentionIdentity === 'function'
        ? resolveMentionIdentity(num)
        : { jid: num + '@s.whatsapp.net', phone: num, name: '+' + num };
    }
    return identity ? _renderMentionChipHtml(rawToken, identity) : match;
  });
  // Newlines
  s = s.replace(/\n/g, '<br>');
  return s;
}

// =============================================================
// Media download helper â€” shown when mediaUrl is null


function _mediaDownloadBtn(m, { autoDownload = false } = {}) {
  const wrap = document.createElement('div');
  wrap.style.cssText = 'display:flex;align-items:center;gap:8px;padding:6px 4px;';
  const icon = document.createElement('i');
  icon.className = 'bi bi-cloud-download';
  icon.style.cssText = 'font-size:20px;color:var(--text-2);';
  const label = document.createElement('span');
  label.style.cssText = 'font-size:12px;color:var(--text-2);';
  label.textContent = autoDownload ? 'Loading...' : 'Tap to download';
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.style.cssText = 'background:var(--bg-3);border:none;border-radius:8px;padding:5px 10px;color:#00a884;font-size:12px;cursor:pointer;';
  btn.textContent = 'Download';
  if (autoDownload) btn.setAttribute('data-auto-dl', '1');
  btn.onclick = async () => {
    btn.disabled = true; btn.textContent = ''; label.textContent = 'Downloading...';
    const spinner = document.createElement('span');
    spinner.style.cssText = 'display:inline-block;width:12px;height:12px;border:2px solid #8696a0;border-top-color:#00a884;border-radius:50%;animation:spin .8s linear infinite;';
    btn.appendChild(spinner);
    try {
      const media = await _getOrFetchMessageMedia(m);
      if (!autoDownload) {
        await _triggerBrowserDownload(media.url, media.filename || m.filename || 'media');
        showToast('Media downloaded');
      }
      _queueMediaMessageRefresh();
    } catch {
      btn.disabled = false; btn.textContent = 'Retry'; label.textContent = 'Tap to download'; showToast('Download failed');
      return;
    }
    btn.disabled = false;
    btn.textContent = 'Download';
    label.textContent = autoDownload ? 'Loaded' : 'Tap to download';
  };
  wrap.appendChild(icon); wrap.appendChild(label); wrap.appendChild(btn);
  if (autoDownload) {
    _observeViewportMedia(wrap, async () => {
      if (btn.disabled || _hasStableInlineMedia(m)) return;
      btn.click();
    });
  }
  return wrap;
}

// =============================================================
// Media-aware message content builder
// =============================================================

const _pollResultsCache = new Map();
const _eventResponsesCache = new Map();

function _pollCacheKey(sessionId, chatId, pollMsgId) {
  return [sessionId || '', chatId || '', pollMsgId || ''].join(':');
}

function _eventCacheKey(sessionId, chatId, eventMsgId) {
  return ['event', sessionId || '', chatId || '', eventMsgId || ''].join(':');
}

function _pollOptionLabel(option) {
  if (option == null) return '';
  if (typeof option === 'string') return option.trim();
  return String(option.option || option.optionName || option.name || option.text || '').trim();
}

function _normalizePollForRender(message, resultData = null) {
  const raw = message?.content && typeof message.content === 'object' ? message.content : {};
  const result = resultData || null;
  const resultOptions = Array.isArray(result?.options) ? result.options : (Array.isArray(raw.results) ? raw.results : []);
  const labels = [];
  const addLabel = (value) => {
    const label = _pollOptionLabel(value);
    if (label && !labels.includes(label)) labels.push(label);
  };
  (Array.isArray(raw.options) ? raw.options : []).forEach(addLabel);
  (Array.isArray(raw.values) ? raw.values : []).forEach(addLabel);
  resultOptions.forEach(addLabel);
  const resultByOption = new Map(resultOptions.map((entry) => [_pollOptionLabel(entry), entry]));
  const options = labels.map((label) => {
    const entry = resultByOption.get(label) || {};
    const votes = Array.isArray(entry.votes) ? entry.votes : [];
    return { option: label, votes, count: Number(entry.count ?? votes.length) || 0 };
  });
  const totalVoters = Number(result?.totalVoters ?? raw.totalVoters ?? 0) || 0;
  return {
    question: String(result?.question || raw.question || raw.name || message?.text || 'Poll'),
    selectableOptionsCount: Math.max(Number(result?.selectableOptionsCount ?? raw.selectableOptionsCount ?? raw.selectableCount ?? 1) || 1, 1),
    totalVoters,
    options,
    closed: !!(raw.closed || raw.isClosed),
    loaded: !!resultData || Array.isArray(raw.results),
  };
}

function _pollVoterIdentity(value) {
  const raw = typeof value === 'object' && value ? value : { jid: value, name: value };
  const isYou = String(raw.jid || raw.name || value || '').toLowerCase() === 'you';
  const activeSession = (state.sessions || []).find((s) => s.sessionId === state.activeSessionId) || {};
  const fallbackJid = activeSession.phoneNumber ? `${String(activeSession.phoneNumber).replace(/\D/g, '')}@s.whatsapp.net` : '';
  const target = isYou ? fallbackJid : String(raw.jid || raw.id || value || '').trim();
  const contact = !isYou && typeof resolveContact === 'function' ? resolveContact(target) : null;
  const phone = typeof _extractIdentityPhone === 'function'
    ? _extractIdentityPhone(raw.phone, target)
    : String(raw.phone || target || '').replace(/@.*/, '').replace(/\D/g, '');
  const name = isYou
    ? 'You'
    : (typeof resolveContactDisplayName === 'function' ? resolveContactDisplayName(target || phone) : '')
      || (raw.name && raw.name !== raw.jid ? raw.name : '')
      || (phone ? `+${phone}` : target || 'Unknown');
  const publicIdentityObfuscated = !isYou && typeof isPublicMagicLink === 'function' && isPublicMagicLink();
  const displayName = publicIdentityObfuscated && typeof obfuscatePublicIdentityText === 'function'
    ? obfuscatePublicIdentityText(name)
    : name;
  return {
    target: publicIdentityObfuscated ? '' : (target || phone),
    name: displayName,
    pictureUrl: publicIdentityObfuscated ? null : (raw.profilePicture || raw.profilePicUrl || contact?.profilePicture || contact?.profilePicUrl || null),
  };
}

function _isCurrentPollVoter(value) {
  const raw = typeof value === 'object' && value ? value : { jid: value, name: value };
  const name = String(raw.name || raw.displayName || value || '').trim().toLowerCase();
  if (name === 'you') return true;
  const activeSession = (state.sessions || []).find((s) => s.sessionId === state.activeSessionId) || {};
  const selfPhone = String(activeSession.phoneNumber || '').replace(/\D/g, '');
  if (!selfPhone) return false;
  const candidatePhone = String(raw.phone || raw.jid || raw.id || value || '').replace(/@.*/, '').replace(/\D/g, '');
  return !!candidatePhone && candidatePhone === selfPhone;
}

function _renderPollBubble(root, message, resultData = null) {
  const poll = _normalizePollForRender(message, resultData);
  root.innerHTML = '';
  root.className = 'wa-poll';
  const selected = new Set(
    poll.options
      .filter((entry) => (entry.votes || []).some((value) => _isCurrentPollVoter(value)))
      .map((entry) => entry.option)
  );

  const title = document.createElement('div');
  title.className = 'wa-poll-question';
  const titleText = document.createElement('span');
  titleText.textContent = _publicMessageText(poll.question);
  title.appendChild(titleText);
  root.appendChild(title);

  const subtitle = document.createElement('div');
  subtitle.className = 'wa-poll-subtitle';
  subtitle.innerHTML = `<i class="bi ${poll.selectableOptionsCount <= 1 ? 'bi-check-circle-fill' : 'bi-list-check'}"></i><span></span>`;
  subtitle.querySelector('span').textContent = poll.selectableOptionsCount <= 1
    ? 'Select one'
    : `Select up to ${poll.selectableOptionsCount}`;
  root.appendChild(subtitle);

  const canVote = !poll.closed && !!state.activeSessionId && !!message?.id
    && !(typeof isViewOnlyMagicLink === 'function' && isViewOnlyMagicLink());
  const voteWithSelection = async (nextSelection, clickedButton) => {
    if (!canVote || clickedButton?.dataset.voting) return;
    if (clickedButton) clickedButton.dataset.voting = '1';
    root.classList.add('is-voting');
    try {
      const res = await apiFetch('/api/chats/send-poll-vote', {
        method: 'POST',
        body: JSON.stringify({
          sessionId: state.activeSessionId,
          chatId: message.chatId || state.activeChatId,
          pollMsgId: message.id,
          selectedOptions: nextSelection,
        }),
      });
      const data = await res.json();
      if (!data.success) throw new Error(data.message || 'Vote failed');
      _pollResultsCache.delete(_pollCacheKey(state.activeSessionId, message.chatId || state.activeChatId, message.id));
      await _ensurePollResultsLoaded(message, root, { force: true });
    } catch (err) {
      showToast('Vote failed: ' + (err.message || 'Error'));
    } finally {
      root.classList.remove('is-voting');
      if (clickedButton) delete clickedButton.dataset.voting;
    }
  };

  if (!poll.options.length) {
    const empty = document.createElement('div');
    empty.className = 'wa-poll-empty';
    empty.textContent = 'No options found';
    root.appendChild(empty);
  }

  poll.options.forEach((entry) => {
    const pct = poll.totalVoters > 0 ? Math.round((entry.count / poll.totalVoters) * 100) : 0;
    const isSelected = selected.has(entry.option);
    const row = document.createElement('button');
    row.type = 'button';
    row.className = 'wa-poll-option' + (isSelected ? ' is-selected' : '');
    row.disabled = !canVote;
    row.innerHTML = `
      <span class="wa-poll-option-main">
        <span class="wa-poll-choice"><i class="bi ${isSelected ? 'bi-check-circle-fill' : 'bi-circle'}"></i></span>
        <span class="wa-poll-label"></span>
        <span class="wa-poll-vote-summary">
          <span class="wa-poll-voters"></span>
          <span class="wa-poll-count">${poll.loaded || poll.totalVoters ? entry.count : ''}</span>
        </span>
      </span>
      <span class="wa-poll-result-track" aria-hidden="true">
        <span class="wa-poll-result-bar" style="width:${pct}%"></span>
      </span>
    `;
    row.querySelector('.wa-poll-label').textContent = _publicMessageText(entry.option);
    const voterStrip = row.querySelector('.wa-poll-voters');
    (entry.votes || []).slice(0, 3).forEach((vote) => {
      const identity = _pollVoterIdentity(vote);
      const avatar = document.createElement('span');
      avatar.className = 'wa-poll-voter-avatar';
      avatar.textContent = getInitial(identity.name || '?');
      if (typeof populateAvatarElement === 'function') {
        populateAvatarElement(avatar, {
          displayName: identity.name,
          pictureUrl: identity.pictureUrl,
          target: identity.target,
          type: 'preview',
        });
      }
      voterStrip.appendChild(avatar);
    });
    row.onclick = (event) => {
      event.stopPropagation();
      const next = new Set(selected);
      if (next.has(entry.option)) {
        next.delete(entry.option);
      } else if (poll.selectableOptionsCount <= 1) {
        next.clear();
        next.add(entry.option);
      } else if (next.size < poll.selectableOptionsCount) {
        next.add(entry.option);
      } else {
        showToast(`Choose up to ${poll.selectableOptionsCount} options`);
        return;
      }
      voteWithSelection([...next], row);
    };
    root.appendChild(row);
  });

  const footer = document.createElement('div');
  footer.className = 'wa-poll-footer';
  const resultsBtn = document.createElement('button');
  resultsBtn.type = 'button';
  resultsBtn.textContent = 'View votes';
  resultsBtn.onclick = (event) => {
    event.stopPropagation();
    openPollResults(message.id, message.chatId || state.activeChatId);
  };
  footer.appendChild(resultsBtn);
  root.appendChild(footer);

  if (poll.closed) {
    const closed = document.createElement('div');
    closed.className = 'wa-poll-closed';
    closed.innerHTML = '<i class="bi bi-lock-fill"></i><span>Poll closed</span>';
    root.appendChild(closed);
  }
}

async function _ensurePollResultsLoaded(message, root, options = {}) {
  if (!message?.id || !state.activeSessionId || !(message.chatId || state.activeChatId) || !root?.isConnected) return;
  const key = _pollCacheKey(state.activeSessionId, message.chatId || state.activeChatId, message.id);
  if (!options.force && _pollResultsCache.has(key)) {
    _renderPollBubble(root, message, _pollResultsCache.get(key));
    return;
  }
  if (!options.force && root.dataset.pollLoading === '1') return;
  root.dataset.pollLoading = '1';
  try {
    const res = await apiFetch(`/api/chats/poll-results?sessionId=${encodeURIComponent(state.activeSessionId)}&chatId=${encodeURIComponent(message.chatId || state.activeChatId)}&pollMsgId=${encodeURIComponent(message.id)}`);
    const data = await res.json();
    if (!data.success) return;
    _pollResultsCache.set(key, data.data);
    if (message.content && typeof message.content === 'object') {
      message.content.results = data.data.options || [];
      message.content.totalVoters = data.data.totalVoters || 0;
      message.content.selectableOptionsCount = data.data.selectableOptionsCount || message.content.selectableOptionsCount;
    }
    if (root.isConnected) _renderPollBubble(root, message, data.data);
  } catch {
  } finally {
    delete root.dataset.pollLoading;
  }
}

function _publicMessageText(value, { visibleChars = 3 } = {}) {
  const text = value == null ? '' : String(value);
  if (!(typeof isPublicMagicLink === 'function' && isPublicMagicLink())) return text;
  if (typeof obfuscatePublicIdentityText === 'function') {
    return obfuscatePublicIdentityText(text, { visibleChars });
  }
  const chars = Array.from(text);
  return chars.length ? chars.map((ch, index) => (/\s/.test(ch) || index < visibleChars ? ch : '*')).join('') : '***';
}

function _formatPublicMessageText(value, message = null) {
  return formatWAText(_publicMessageText(value), message);
}

function _isPublicContentMasked() {
  return typeof isPublicMagicLink === 'function' && isPublicMagicLink();
}

function _publicPlaceholderSpec(type = 'message') {
  const normalized = String(type || '').trim().toLowerCase();
  if (normalized === 'image' || normalized === 'sticker') return { icon: 'bi-image', label: normalized === 'sticker' ? 'Sticker hidden' : 'Image hidden' };
  if (normalized === 'video' || normalized === 'video_note') return { icon: 'bi-camera-video', label: 'Video hidden' };
  if (normalized === 'audio' || normalized === 'ptt') return { icon: 'bi-mic', label: 'Audio hidden' };
  if (normalized === 'document' || normalized === 'file') return { icon: 'bi-file-earmark-lock', label: 'File hidden' };
  if (normalized === 'poll' || normalized === 'poll_vote') return { icon: 'bi-bar-chart', label: 'Poll hidden' };
  if (normalized === 'event' || normalized === 'event_response') return { icon: 'bi-calendar-event', label: 'Event hidden' };
  if (normalized === 'location' || normalized === 'live_location') return { icon: 'bi-geo-alt', label: 'Location hidden' };
  if (normalized === 'contact' || normalized === 'contacts') return { icon: 'bi-person-lock', label: 'Contact hidden' };
  if (normalized === 'call') return { icon: 'bi-telephone', label: 'Call hidden' };
  if (normalized === 'group_invite') return { icon: 'bi-people', label: 'Invite hidden' };
  return { icon: 'bi-shield-lock', label: 'Content hidden' };
}

function _buildPublicContentPlaceholder(type = 'message', detail = '') {
  const spec = _publicPlaceholderSpec(type);
  const wrap = document.createElement('div');
  wrap.className = 'message-public-placeholder';
  wrap.style.cssText = 'min-width:190px;max-width:300px;border:1px solid var(--bg-3);border-radius:10px;background:var(--bg-2);padding:12px 14px;display:flex;align-items:center;gap:10px;color:var(--text-2);';
  const icon = document.createElement('div');
  icon.style.cssText = 'width:34px;height:34px;border-radius:8px;background:var(--bg-3);display:flex;align-items:center;justify-content:center;flex-shrink:0;';
  icon.innerHTML = `<i class="bi ${spec.icon}" style="font-size:18px;"></i>`;
  const text = document.createElement('div');
  text.style.cssText = 'min-width:0;display:flex;flex-direction:column;gap:2px;';
  const label = document.createElement('div');
  label.style.cssText = 'font-size:13px;font-weight:600;color:var(--text-1);';
  label.textContent = spec.label;
  text.appendChild(label);
  if (detail) {
    const sub = document.createElement('div');
    sub.style.cssText = 'font-size:11px;color:var(--text-2);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;';
    sub.textContent = _publicMessageText(detail);
    text.appendChild(sub);
  }
  wrap.appendChild(icon);
  wrap.appendChild(text);
  return wrap;
}

function _publicPlaceholderTypeForMessage(type) {
  const normalized = String(type || '').trim().toLowerCase();
  if (!normalized || ['text', 'conversation', 'extended_text', 'unknown', 'revoked', 'reaction'].includes(normalized)) return null;
  return normalized;
}


function buildMessageContent(m) {
  const type = m.type || (m.text ? 'text' : 'unknown');
  const frag = document.createDocumentFragment();

  // Quoted/reply block
  if (m.quotedMessage) {
    const qm = m.quotedMessage;
    const qBlock = document.createElement('div');
    qBlock.className = 'message-quoted';
    if (qm.sender) {
      const _sHash = qm.sender.split('').reduce((a, c) => (a * 31 + c.charCodeAt(0)) & 0xffff, 0);
      qBlock.dataset.color = String(_sHash % 8);
    }
    let qText = '';
    const _qHasThumb = !!(qm.thumbnail) && (qm.type === 'image' || qm.type === 'video' || qm.type === 'video_note' || qm.type === 'sticker');
    if (qm.type === 'image') qText = (qm.caption || qm.text) ? ('📷 ' + (qm.caption || qm.text)) : '📷 Photo';
    else if (qm.type === 'video') qText = (qm.caption || qm.text) ? ('🎥 ' + (qm.caption || qm.text)) : '🎥 Video';
    else if (qm.type === 'video_note') qText = '📹 Video note';
    else if (qm.type === 'audio' || qm.type === 'ptt') qText = qm.type === 'ptt' ? '🎤 Voice message' : '🎵 Audio';
    else if (qm.type === 'document') qText = '📄 ' + (qm.filename || qm.text || 'Document');
    else if (qm.type === 'sticker') qText = '🏷️ Sticker';
    else if (qm.type === 'location') qText = qm.text || '📍 Location';
    else if (qm.type === 'live_location') qText = '📍 Live location';
    else if (qm.type === 'contact' || qm.type === 'contacts') qText = qm.text || '👤 Contact';
    else if (qm.type === 'poll') qText = qm.text ? ('📊 ' + qm.text) : '📊 Poll';
    else if (qm.type === 'event') qText = qm.text ? ('📅 ' + qm.text) : '📅 Event';
    else qText = _messageDisplayText(qm.caption, qm.text, qm.content);
    // Inner layout: text column (flex:1) + optional thumbnail on the right
    const qInner = document.createElement('div');
    qInner.style.cssText = 'display:flex;align-items:stretch;width:100%;';
    const qTextCol = document.createElement('div');
    qTextCol.style.cssText = 'flex:1;min-width:0;display:flex;flex-direction:column;justify-content:center;';
    // Show senderName first; resolve via contacts if missing; fall back to phone
    const qSenderDisplay = qm.senderName ||
      (qm.sender ? resolveContactDisplayName(qm.sender) : null) ||
      (typeof identityFallbackLabel === 'function' ? identityFallbackLabel(qm.sender) : null);
    if (qSenderDisplay) {
      const qSender = document.createElement('div');
      qSender.className = 'message-quoted-sender';
      qSender.textContent = (typeof isPublicMagicLink === 'function' && isPublicMagicLink() && typeof obfuscatePublicIdentityText === 'function')
        ? obfuscatePublicIdentityText(qSenderDisplay, { visibleChars: 3 })
        : qSenderDisplay;
      qTextCol.appendChild(qSender);
    }
    const qContent = document.createElement('div');
    qContent.className = 'message-quoted-text';
    qContent.textContent = _publicMessageText(qText);
    qTextCol.appendChild(qContent);
    qInner.appendChild(qTextCol);
    // Thumbnail for image / video / video_note / sticker quoted messages
    if (_qHasThumb && qm.thumbnail && !_isPublicContentMasked()) {
      const qThumbWrap = document.createElement('div');
      qThumbWrap.style.cssText = 'width:52px;height:52px;flex-shrink:0;border-radius:0 3px 3px 0;overflow:hidden;background:#1a1a1a;position:relative;margin-left:6px;';
      const qThumb = document.createElement('img');
      qThumb.src = qm.thumbnail;
      qThumb.style.cssText = 'width:100%;height:100%;object-fit:cover;display:block;';
      qThumb.loading = 'lazy';
      qThumb.onerror = () => { qThumbWrap.remove(); };
      qThumbWrap.appendChild(qThumb);
      if (qm.type === 'video' || qm.type === 'video_note') {
        const playIcon = document.createElement('div');
        playIcon.style.cssText = 'position:absolute;inset:0;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,0.3);pointer-events:none;';
        playIcon.innerHTML = '<i class="bi bi-play-fill" style="color:#fff;font-size:14px;"></i>';
        qThumbWrap.appendChild(playIcon);
      }
      qInner.appendChild(qThumbWrap);
    }
    qBlock.appendChild(qInner);
    if (qm.id) {
      qBlock.style.cursor = 'pointer';
      qBlock.onclick = (e) => {
        e.stopPropagation();
        e.preventDefault();
        const target = document.querySelector(`[data-msg-id="${CSS.escape(qm.id)}"]`);
        if (target) {
          target.scrollIntoView({ behavior: 'smooth', block: 'center' });
          target.classList.add('msg-highlight');
          setTimeout(() => target.classList.remove('msg-highlight'), 1500);
        }
      };
    }
    frag.appendChild(qBlock);
  }

  // Forwarded indicator — WhatsApp style: small arrow + "Forwarded" label
  if (m.isForwarded) {
    const fwdEl = document.createElement('div');
    fwdEl.style.cssText = 'display:flex;align-items:center;gap:4px;color:var(--text-2);font-size:11.5px;font-style:italic;margin-bottom:2px;';
    fwdEl.innerHTML = '<i class="bi bi-forward" style="font-size:12px;"></i><span>Forwarded</span>';
    frag.appendChild(fwdEl);
  }

  // View-once indicator
  if (m.isViewOnce) {
    const voEl = document.createElement('div');
    voEl.style.cssText = 'display:flex;align-items:center;gap:4px;color:#00a884;font-size:11.5px;font-style:italic;margin-bottom:2px;';
    voEl.innerHTML = '<i class="bi bi-eye" style="font-size:12px;"></i><span>View once</span>';
    frag.appendChild(voEl);
  }

  if (type === 'revoked') {
    const el = document.createElement('span');
    el.className = 'message-text fst-italic';
    el.style.opacity = '0.6';
    el.textContent = '\uD83D\uDEAB This message was deleted';
    frag.appendChild(el);
    return frag;
  }

  if (type === 'reaction') {
    const el = document.createElement('div');
    el.style.cssText = 'font-size:28px;line-height:1;text-align:center;padding:4px 0';
    el.textContent = (m.content && m.content.emoji) || m.text || m.reaction || '';
    frag.appendChild(el);
    return frag;
  }

  if (_isPublicContentMasked()) {
    const placeholderType = _publicPlaceholderTypeForMessage(type);
    if (placeholderType) {
      const detail = m.caption || m.filename || m.text || m.content?.text || m.content?.caption || '';
      frag.appendChild(_buildPublicContentPlaceholder(placeholderType, detail));
      return frag;
    }
  }

  if (type === 'call') {
    const isVideo = !!m.isVideo;
    const status = m.status || '';
    const isMissed = status === 'timeout' || status === 'reject' || status === 'missed';
    const isIncoming = !m.fromMe;
    const callColor = isMissed ? '#ea0038' : '#00a884';
    const phoneIcon = isVideo ? 'bi-camera-video-fill' : 'bi-telephone-fill';
    const arrowIcon = isIncoming ? 'bi-arrow-down-left' : 'bi-arrow-up-right';
    const label = isVideo
      ? (isMissed ? 'Missed video call' : (isIncoming ? 'Incoming video call' : 'Outgoing video call'))
      : (isMissed ? 'Missed voice call' : (isIncoming ? 'Incoming voice call' : 'Outgoing voice call'));
    const secs = m.duration || 0;
    const durStr = secs >= 3600 ? (Math.floor(secs/3600) + 'h ' + Math.floor((secs%3600)/60) + 'm') : secs >= 60 ? (Math.floor(secs/60) + 'm ' + (secs%60) + 's') : secs > 0 ? secs + 's' : '';
    const el = document.createElement('div');
    el.style.cssText = 'display:flex;align-items:center;gap:10px;padding:4px 2px;min-width:180px;';
    const iconBox = document.createElement('div');
    iconBox.style.cssText = 'width:36px;height:36px;border-radius:50%;background:' + (isMissed ? 'rgba(234,0,56,0.12)' : 'rgba(0,168,132,0.12)') + ';display:flex;align-items:center;justify-content:center;flex-shrink:0;position:relative;';
    iconBox.innerHTML = '<i class="bi ' + phoneIcon + '" style="font-size:16px;color:' + callColor + ';"></i>';
    const arrowBadge = document.createElement('span');
    arrowBadge.style.cssText = 'position:absolute;bottom:-2px;right:-2px;background:var(--bg-2);border-radius:50%;width:16px;height:16px;display:flex;align-items:center;justify-content:center;';
    arrowBadge.innerHTML = '<i class="bi ' + arrowIcon + '" style="font-size:10px;color:' + callColor + ';"></i>';
    iconBox.appendChild(arrowBadge);
    const textCol = document.createElement('div');
    textCol.style.cssText = 'flex:1;min-width:0;';
    const labelEl = document.createElement('div');
    labelEl.style.cssText = 'font-size:13px;font-weight:500;color:' + (isMissed ? '#ea0038' : 'var(--text-1)') + ';';
    labelEl.textContent = label;
    textCol.appendChild(labelEl);
    if (durStr) { const durEl = document.createElement('div'); durEl.style.cssText = 'font-size:11px;color:var(--text-2);margin-top:1px;'; durEl.textContent = durStr; textCol.appendChild(durEl); }
    el.appendChild(iconBox); el.appendChild(textCol);
    const cbBtn = document.createElement('button');
    cbBtn.type = 'button';
    cbBtn.style.cssText = 'background:none;border:1px solid ' + callColor + ';border-radius:50%;width:30px;height:30px;display:flex;align-items:center;justify-content:center;cursor:pointer;color:' + callColor + ';flex-shrink:0;';
    cbBtn.title = isVideo ? 'Video call' : 'Call back';
    cbBtn.innerHTML = '<i class="bi ' + phoneIcon + '" style="font-size:13px;"></i>';
    cbBtn.onclick = (e) => { e.stopPropagation(); showToast('Calling is not supported in the web UI'); };
    el.appendChild(cbBtn);
    frag.appendChild(el);
    return frag;
  }

  if (type === 'image' || type === 'sticker') {
    const stableMediaUrl = _hasStableInlineMedia(m) ? m.mediaUrl : '';
    if (!stableMediaUrl && !m.thumbnail) {
      // Media not downloaded yet â€” auto-download when scrolled into view
      const skeleton = document.createElement('div');
      skeleton.className = 'media-thumb-skeleton';
      skeleton.style.cssText = type === 'sticker'
        ? 'width:120px;height:120px;border-radius:8px;'
        : 'width:100%;max-width:320px;height:220px;border-radius:8px;margin:0 0 6px 0;';
      frag.appendChild(skeleton);
      frag.appendChild(_mediaDownloadBtn(m, { autoDownload: true }));
      if (m.caption) { const c = document.createElement('div'); c.className = 'message-text'; c.innerHTML = _formatPublicMessageText(m.caption, m); frag.appendChild(c); }
      return frag;
    }
    const imgSrc = stableMediaUrl || m.thumbnail || null;
    if (imgSrc) {
      const imgWrap = document.createElement('div');
      imgWrap.className = type === 'sticker' ? 'message-media-wrap message-media-wrap--sticker' : 'message-media-wrap';
      const img = document.createElement('img');
      const restoreScrollAfterMediaLoad = _captureMessageScrollAnchor();
      img.className = 'message-media-img';
      img.src = imgSrc;
      img.alt = type === 'sticker' ? 'Sticker' : 'Image';
      img.loading = 'lazy';
      img.onload = () => { restoreScrollAfterMediaLoad(); };
      img.style.cursor = 'pointer';
      img.onerror = () => {
        restoreScrollAfterMediaLoad();
        // Replace broken image with WhatsApp-style "media unavailable" placeholder
        const fail = document.createElement('div');
        fail.style.cssText = 'width:100%;max-width:320px;height:160px;background:var(--bg-3);border-radius:8px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:6px;color:var(--text-2);cursor:pointer;';
        fail.innerHTML = '<i class="bi bi-image" style="font-size:28px;opacity:0.5;"></i><span style="font-size:12px;">Media unavailable</span><span style="font-size:11px;opacity:0.7;">Tap to retry</span>';
        fail.onclick = () => {
          _getOrFetchMessageMedia(m, { force: true }).then((media) => {
            if (media?.url) {
              const retryImg = document.createElement('img');
              const restoreRetryScroll = _captureMessageScrollAnchor();
              retryImg.src = media.url;
              retryImg.className = 'message-media-img';
              retryImg.style.cursor = 'pointer';
              retryImg.onload = () => restoreRetryScroll();
              retryImg.onclick = () => openMediaLightbox({
                src: media.url,
                type: 'image',
                filename: media.filename || m.filename || '',
                downloadUrl: media.url,
              });
              imgWrap.replaceChild(retryImg, fail);
            }
            else showToast('Could not load media');
          }).catch(() => showToast('Could not load media'));
        };
        img.replaceWith(fail);
      };
      // If we have a thumbnail but no full mediaUrl, clicking triggers download then opens full image
      img.onclick = () => {
        if (type === 'sticker') return;
        if (stableMediaUrl) {
          openMediaLightbox({ src: stableMediaUrl, type: 'image', filename: m.filename || '', downloadUrl: stableMediaUrl });
        } else {
          // Auto-download then open; also upgrade the inline img to full quality
          _getOrFetchMessageMedia(m).then((media) => {
            if (media?.url) {
              img.src = media.url; // upgrade inline thumbnail to full image
              openMediaLightbox({ src: media.url, type: 'image', filename: media.filename || m.filename || '', downloadUrl: media.url });
            } else { showToast('Could not load full image'); }
          }).catch(() => showToast('Could not load full image'));
        }
      };
      imgWrap.appendChild(img);
      if (!stableMediaUrl && m.thumbnail) {
        _observeViewportMedia(imgWrap, async () => {
          if (_hasStableInlineMedia(m)) return;
          try {
            const media = await _getOrFetchMessageMedia(m);
            if (!media?.url || !img.isConnected) return;
            img.src = media.url;
          } catch {}
        });
      }
      // WhatsApp-style overlay: file size (bottom-left) + "tap to view full" indicator (bottom-right)
      if (type !== 'sticker') {
        const overlay = document.createElement('div');
        overlay.style.cssText = 'position:absolute;bottom:0;left:0;right:0;display:flex;align-items:flex-end;justify-content:space-between;padding:4px 6px;pointer-events:none;border-radius:0 0 8px 8px;background:linear-gradient(transparent,rgba(0,0,0,0.35));';
        if (m.fileSize) {
          const sz = document.createElement('span');
          sz.style.cssText = 'color:#fff;font-size:10px;font-weight:500;';
          const kb = m.fileSize / 1024;
          sz.textContent = kb >= 1024 ? (kb / 1024).toFixed(1) + ' MB' : Math.round(kb) + ' KB';
          overlay.appendChild(sz);
        }
        if (!stableMediaUrl && m.thumbnail) {
          const badge = document.createElement('span');
          badge.style.cssText = 'color:#fff;font-size:10px;opacity:0.9;margin-left:auto;';
          badge.textContent = 'Tap for full quality';
          overlay.appendChild(badge);
        }
        if (overlay.children.length) imgWrap.appendChild(overlay);
      }
      frag.appendChild(imgWrap);
    } else {
      const el = document.createElement('span');
      el.className = 'message-text';
      el.style.opacity = '0.7';
      el.textContent = type === 'sticker' ? '\uD83C\uDFAD Sticker' : '\uD83D\uDDBC Image';
      frag.appendChild(el);
    }
    if (m.caption) {
      const cap = document.createElement('div');
      cap.className = 'message-text';
      cap.innerHTML = _formatPublicMessageText(m.caption, m);
      frag.appendChild(cap);
    }
    return frag;
  }

  // P2-AW: Audio waveform player builder
  function _buildAudioWaveformPlayer(m, isPtt) {
    const BAR_COUNT = 40;
    const wrap = document.createElement('div');
    wrap.style.cssText = 'display:flex;align-items:center;gap:10px;min-width:220px;max-width:320px;padding:4px 0;';

    const playBtn = document.createElement('button');
    playBtn.type = 'button';
    playBtn.style.cssText = 'width:36px;height:36px;border-radius:50%;border:none;background:#00a884;color:#fff;font-size:14px;cursor:pointer;display:flex;align-items:center;justify-content:center;flex-shrink:0;';
    playBtn.innerHTML = '<i class="bi bi-play-fill"></i>';

    const rightCol = document.createElement('div');
    rightCol.style.cssText = 'flex:1;min-width:0;display:flex;flex-direction:column;gap:4px;';

    const canvasRow = document.createElement('div');
    canvasRow.style.cssText = 'display:flex;align-items:center;gap:6px;';

    const canvas = document.createElement('canvas');
    canvas.width = 180; canvas.height = 32;
    canvas.style.cssText = 'flex:1;height:32px;cursor:pointer;';

    const timeLabel = document.createElement('span');
    timeLabel.style.cssText = 'font-size:11px;color:var(--text-2);min-width:30px;text-align:right;';
    const totalSecs = m.duration || 0;
    const _fmtTime = s => `${Math.floor(s/60)}:${String(Math.floor(s%60)).padStart(2,'0')}`;
    timeLabel.textContent = _fmtTime(totalSecs);

    canvasRow.appendChild(canvas); canvasRow.appendChild(timeLabel);

    const bottomRow = document.createElement('div');
    bottomRow.style.cssText = 'display:flex;align-items:center;justify-content:space-between;';
    const lbl = document.createElement('span');
    lbl.style.cssText = 'font-size:11px;color:var(--text-2);';
    lbl.textContent = isPtt ? 'Voice message' : 'Audio';
    const dlBtn = document.createElement('button');
    dlBtn.type = 'button';
    dlBtn.title = 'Download'; dlBtn.style.cssText = 'background:none;border:none;color:var(--text-2);font-size:14px;cursor:pointer;padding:0;';
    dlBtn.innerHTML = '<i class="bi bi-download"></i>';
    dlBtn.onclick = async () => {
      try {
        const media = await _getOrFetchMessageMedia(m);
        if (media?.url) await _triggerBrowserDownload(media.url, media.filename || m.filename || (isPtt ? 'voice.ogg' : 'audio'));
        else showToast('Download failed');
      } catch { showToast('Download failed'); }
    };
    bottomRow.appendChild(lbl); bottomRow.appendChild(dlBtn);

    rightCol.appendChild(canvasRow); rightCol.appendChild(bottomRow);
    wrap.appendChild(playBtn); wrap.appendChild(rightCol);

    // Build bars
    let bars;
    if (m.waveform && m.waveform.length > 0) {
      bars = Array.from({length: BAR_COUNT}, (_, i) => {
        const idx = Math.floor(i * m.waveform.length / BAR_COUNT);
        return (m.waveform[idx] || 0) / 255;
      });
    } else {
      const seed = m.id ? m.id.split('').reduce((a, c) => a + c.charCodeAt(0), 0) : 42;
      bars = Array.from({length: BAR_COUNT}, (_, i) => {
        const v = Math.abs(Math.sin(seed * 0.1 + i * 0.7) * 0.5 + Math.sin(seed * 0.03 + i * 1.3) * 0.3 + 0.2);
        return Math.min(1, Math.max(0.08, v));
      });
      const mx = Math.max(...bars); bars = bars.map(b => b / mx);
    }

    function drawWaveform(progress) {
      const ctx = canvas.getContext('2d');
      const W = canvas.width, H = canvas.height;
      ctx.clearRect(0, 0, W, H);
      const gap = 1, barW = Math.max(2, Math.floor((W - gap * (BAR_COUNT - 1)) / BAR_COUNT));
      for (let i = 0; i < BAR_COUNT; i++) {
        const x = i * (barW + gap);
        const barH = Math.max(3, Math.floor(bars[i] * (H - 4)));
        const y = (H - barH) / 2;
        ctx.fillStyle = (i / BAR_COUNT) <= progress ? '#00a884' : '#3b4a54';
        ctx.beginPath();
        if (ctx.roundRect) ctx.roundRect(x, y, barW, barH, 1); else ctx.rect(x, y, barW, barH);
        ctx.fill();
      }
    }
    drawWaveform(0);

    const audio = document.createElement('audio');
    if (m.mediaUrl) audio.src = m.mediaUrl;
    audio.preload = 'none'; audio.className = '_wa-audio';
    wrap.appendChild(audio);

    let rafId = null;
    function tick() {
      if (!audio.paused && !audio.ended) {
        const prog = audio.duration ? audio.currentTime / audio.duration : 0;
        drawWaveform(prog); timeLabel.textContent = _fmtTime(audio.currentTime);
        rafId = requestAnimationFrame(tick);
      }
    }
    audio.addEventListener('ended', () => {
      playBtn.innerHTML = '<i class="bi bi-play-fill"></i>';
      drawWaveform(0); timeLabel.textContent = _fmtTime(totalSecs);
    });
    audio.addEventListener('pause', () => { playBtn.innerHTML = '<i class="bi bi-play-fill"></i>'; cancelAnimationFrame(rafId); });
    audio.addEventListener('error', () => { playBtn.disabled = true; });

    playBtn.addEventListener('click', () => {
      if (!audio.paused) { audio.pause(); return; }
      document.querySelectorAll('audio._wa-audio').forEach(a => { if (a !== audio) a.pause(); });
      // If audio src not loaded yet, fetch it first
      if (!audio.src || audio.src === window.location.href) {
        playBtn.disabled = true;
        _getOrFetchMessageMedia(m).then(media => {
          playBtn.disabled = false;
          if (!media?.url) { showToast('Could not load audio'); return; }
          audio.src = media.url;
          audio.play().then(() => { playBtn.innerHTML = '<i class="bi bi-pause-fill"></i>'; tick(); }).catch(() => {});
        }).catch(() => { playBtn.disabled = false; showToast('Could not load audio'); });
        return;
      }
      audio.play().then(() => { playBtn.innerHTML = '<i class="bi bi-pause-fill"></i>'; tick(); }).catch(() => {});
    });

    canvas.addEventListener('click', e => {
      const prog = (e.offsetX) / canvas.getBoundingClientRect().width;
      if (audio.readyState >= 1 && audio.duration) {
        audio.currentTime = prog * audio.duration;
        drawWaveform(prog); timeLabel.textContent = _fmtTime(audio.currentTime);
      }
    });

    return wrap;
  }

  if (type === 'audio' || type === 'ptt') {
    if (_hasStableInlineMedia(m)) {
      frag.appendChild(_buildAudioWaveformPlayer(m, type === 'ptt'));
    } else {
      // Auto-download audio/voice when scrolled into view
      frag.appendChild(_mediaDownloadBtn(m, { autoDownload: true }));
    }
    return frag;
  }

  if (type === 'video_note') {
    const stableMediaUrl = _hasStableInlineMedia(m) ? m.mediaUrl : '';
    if (!stableMediaUrl && !m.thumbnail) {
      const skeleton = document.createElement('div');
      skeleton.className = 'media-thumb-skeleton';
      skeleton.style.cssText = 'width:160px;height:160px;border-radius:999px;margin:0 0 6px 0;';
      frag.appendChild(skeleton);
      frag.appendChild(_mediaDownloadBtn(m, { autoDownload: true }));
      return frag;
    }

    const wrap = document.createElement('div');
    wrap.style.cssText = 'position:relative;display:block;width:160px;height:160px;border-radius:999px;overflow:hidden;cursor:pointer;background:#0f1c22;';
    if (m.thumbnail) {
      const img = document.createElement('img');
      img.src = m.thumbnail;
      img.alt = 'Video note';
      img.style.cssText = 'width:100%;height:100%;object-fit:cover;display:block;';
      wrap.appendChild(img);
    } else if (stableMediaUrl) {
      const video = document.createElement('video');
      video.src = stableMediaUrl;
      video.preload = 'metadata';
      video.muted = true;
      video.playsInline = true;
      video.style.cssText = 'width:100%;height:100%;object-fit:cover;display:block;';
      wrap.appendChild(video);
    }

    const play = document.createElement('div');
    play.style.cssText = 'position:absolute;inset:0;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,0.2);';
    play.innerHTML = '<div style="width:52px;height:52px;border-radius:50%;background:rgba(0,0,0,0.55);display:flex;align-items:center;justify-content:center;"><i class="bi bi-play-fill" style="font-size:24px;color:#fff;margin-left:3px;"></i></div>';
    wrap.appendChild(play);

    if (m.duration) {
      const secs = typeof m.duration === 'number' ? m.duration : parseInt(m.duration, 10) || 0;
      const dur = document.createElement('div');
      dur.style.cssText = 'position:absolute;bottom:10px;left:50%;transform:translateX(-50%);background:rgba(0,0,0,0.65);color:#fff;font-size:11px;padding:2px 8px;border-radius:999px;';
      dur.textContent = `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`;
      wrap.appendChild(dur);
    }

    wrap.onclick = () => {
      if (stableMediaUrl) {
        openMediaLightbox({ src: stableMediaUrl, type: 'video', filename: m.filename || 'video-note', downloadUrl: stableMediaUrl });
        return;
      }
      _getOrFetchMessageMedia(m).then((media) => {
        if (media?.url) {
          openMediaLightbox({ src: media.url, type: 'video', filename: media.filename || m.filename || 'video-note', downloadUrl: media.url });
        } else {
          showToast('Could not load video note');
        }
      }).catch(() => showToast('Could not load video note'));
    };
    if (!stableMediaUrl) {
      _observeViewportMedia(wrap, async () => {
        if (_hasStableInlineMedia(m)) return;
        try { await _getOrFetchMessageMedia(m); } catch {}
      });
    }

    frag.appendChild(wrap);
    return frag;
  }

  if (type === 'video') {
    const stableMediaUrl = _hasStableInlineMedia(m) ? m.mediaUrl : '';
    if (!stableMediaUrl && !m.thumbnail) {
      const skeleton = document.createElement('div');
      skeleton.className = 'media-thumb-skeleton';
      skeleton.style.cssText = 'width:100%;max-width:320px;height:220px;border-radius:8px;margin:0 0 6px 0;';
      frag.appendChild(skeleton);
      frag.appendChild(_mediaDownloadBtn(m, { autoDownload: true }));
      if (m.caption) { const c = document.createElement('div'); c.className = 'message-text'; c.innerHTML = _formatPublicMessageText(m.caption, m); frag.appendChild(c); }
      return frag;
    }
    if (stableMediaUrl) {
      const videoWrap = document.createElement('div');
      videoWrap.style.cssText = 'position:relative;display:block;width:100%;max-width:320px;cursor:pointer;';
      const video = document.createElement('video');
      const restoreScrollAfterVideoLoad = _captureMessageScrollAnchor();
      video.controls = true; video.src = stableMediaUrl;
      video.onloadedmetadata = () => restoreScrollAfterVideoLoad();
      if (m.thumbnail) video.poster = m.thumbnail;
      video.style.cssText = 'width:100%;max-width:320px;max-height:280px;border-radius:8px;display:block;';
      video.onclick = (e) => { e.stopPropagation(); };
      videoWrap.appendChild(video);
      const expandBtn = document.createElement('button');
      expandBtn.type = 'button';
      expandBtn.style.cssText = 'position:absolute;top:6px;right:6px;background:rgba(0,0,0,0.5);border:none;color:#fff;border-radius:4px;padding:2px 6px;font-size:12px;cursor:pointer;';
      expandBtn.innerHTML = '<i class="bi bi-fullscreen"></i>';
      expandBtn.onclick = () => openMediaLightbox({ src: stableMediaUrl, type: 'video', filename: m.filename || 'video', downloadUrl: stableMediaUrl });
      videoWrap.appendChild(expandBtn);
      frag.appendChild(videoWrap);
    } else if (m.thumbnail) {
      // Show thumbnail with play overlay
      const wrap = document.createElement('div');
      wrap.style.cssText = 'position:relative;display:block;width:100%;max-width:320px;cursor:pointer;border-radius:8px;overflow:hidden;';
      const img = document.createElement('img');
      const restoreScrollAfterThumbLoad = _captureMessageScrollAnchor();
      img.src = m.thumbnail;
      img.onload = () => restoreScrollAfterThumbLoad();
      img.style.cssText = 'width:100%;max-width:320px;max-height:280px;display:block;object-fit:cover;min-height:140px;';
      img.onerror = () => {
        restoreScrollAfterThumbLoad();
        const fail = document.createElement('div');
        fail.style.cssText = 'width:100%;max-width:320px;height:140px;background:var(--bg-3);border-radius:8px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:6px;color:var(--text-2);';
        fail.innerHTML = '<i class="bi bi-camera-video" style="font-size:28px;opacity:0.5;"></i><span style="font-size:12px;">Video unavailable</span>';
        img.replaceWith(fail);
      };
      const play = document.createElement('div');
      play.style.cssText = 'position:absolute;inset:0;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,0.25);';
      const playCircle = document.createElement('div');
      playCircle.style.cssText = 'width:44px;height:44px;border-radius:50%;background:rgba(0,0,0,0.6);display:flex;align-items:center;justify-content:center;';
      playCircle.innerHTML = '<i class="bi bi-play-fill" style="font-size:20px;color:#fff;margin-left:3px;"></i>';
      play.appendChild(playCircle);
      if (m.duration) {
        const dur = document.createElement('div');
        const secs = typeof m.duration === 'number' ? m.duration : parseInt(m.duration, 10) || 0;
        const mm = Math.floor(secs / 60), ss = String(secs % 60).padStart(2, '0');
        dur.style.cssText = 'position:absolute;bottom:6px;right:8px;background:rgba(0,0,0,0.65);color:#fff;font-size:11px;padding:1px 5px;border-radius:4px;';
        dur.textContent = `${mm}:${ss}`;
        wrap.appendChild(img); wrap.appendChild(play); wrap.appendChild(dur);
      } else {
        wrap.appendChild(img); wrap.appendChild(play);
      }
      wrap.onclick = () => {
        // Download video then open in lightbox
        _getOrFetchMessageMedia(m).then((media) => {
          if (media?.url) {
            openMediaLightbox({ src: media.url, type: 'video', filename: media.filename || m.filename || 'video', downloadUrl: media.url });
          } else {
            openMediaLightbox({ src: m.thumbnail, type: 'image', filename: 'video_thumbnail' });
          }
        }).catch(() => openMediaLightbox({ src: m.thumbnail, type: 'image', filename: 'video_thumbnail' }));
      };
      _observeViewportMedia(wrap, async () => {
        if (_hasStableInlineMedia(m)) return;
        try { await _getOrFetchMessageMedia(m); } catch {}
      });
      frag.appendChild(wrap);
    } else {
      const el = document.createElement('span');
      el.className = 'message-text';
      el.textContent = '\uD83C\uDFA5 Video' + (m.caption ? ' - ' + _publicMessageText(m.caption) : '');
      frag.appendChild(el);
    }
    if (m.caption) { const c = document.createElement('div'); c.className = 'message-text'; c.innerHTML = _formatPublicMessageText(m.caption, m); frag.appendChild(c); }
    return frag;
  }

  if (type === 'document') {
    const stableMediaUrl = _hasStableInlineMedia(m) ? m.mediaUrl : '';
    const wrap = document.createElement('div');
    wrap.style.cssText = 'display:flex;align-items:center;gap:10px;padding:4px 0;min-width:180px;max-width:280px;';
    if (m.thumbnail) {
      const thumb = document.createElement('img');
      thumb.src = m.thumbnail; thumb.style.cssText = 'width:32px;height:40px;object-fit:cover;border-radius:4px;flex-shrink:0;';
      wrap.appendChild(thumb);
    } else {
      const ext = (m.filename || '').split('.').pop().toLowerCase();
      const icon = ext === 'pdf' ? 'bi-file-earmark-pdf' : ext === 'xls' || ext === 'xlsx' ? 'bi-file-earmark-spreadsheet' :
        ext === 'doc' || ext === 'docx' ? 'bi-file-earmark-word' : ext === 'ppt' || ext === 'pptx' ? 'bi-file-earmark-ppt' :
        ext === 'zip' || ext === 'rar' ? 'bi-file-earmark-zip' : 'bi-file-earmark-text';
      const color = ext === 'pdf' ? '#ef4444' : ext === 'xls' || ext === 'xlsx' ? '#22c55e' : ext === 'doc' || ext === 'docx' ? '#3b82f6' : '#8696a0';
      const iconEl = document.createElement('i');
      iconEl.className = `bi ${icon}`;
      iconEl.style.cssText = `font-size:28px;color:${color};flex-shrink:0;`;
      wrap.appendChild(iconEl);
    }
    const info = document.createElement('div');
    info.style.cssText = 'flex:1;min-width:0;';
    const nameEl = document.createElement('div');
    nameEl.style.cssText = 'font-size:13px;font-weight:500;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;';
    nameEl.textContent = m.filename ? _publicMessageText(m.filename) : 'Document';
    info.appendChild(nameEl);
    // File size + mimetype line (WhatsApp style)
    const metaLine = (() => {
      const parts = [];
      if (m.fileSize) { const kb = m.fileSize / 1024; parts.push(kb >= 1024 ? (kb / 1024).toFixed(1) + ' MB' : Math.round(kb) + ' KB'); }
      if (m.mimetype) { const ext = m.mimetype.split('/')[1]?.split(';')[0]?.toUpperCase(); if (ext && ext.length <= 6) parts.push(ext); }
      return parts.join(' · ');
    })();
    if (metaLine) { const sz = document.createElement('div'); sz.style.cssText = 'font-size:11px;color:var(--text-2);margin-top:1px;'; sz.textContent = metaLine; info.appendChild(sz); }
    if (m.caption) { const c = document.createElement('div'); c.style.cssText = 'font-size:12px;color:var(--text-2);'; c.textContent = _publicMessageText(m.caption); info.appendChild(c); }
    wrap.appendChild(info);
    const dlBtn = document.createElement('button');
    dlBtn.type = 'button';
    dlBtn.style.cssText = stableMediaUrl
      ? 'background:none;border:none;color:var(--text-2);font-size:18px;flex-shrink:0;cursor:pointer;'
      : 'background:var(--bg-3);border:none;border-radius:6px;padding:4px 10px;color:#00a884;font-size:11px;cursor:pointer;flex-shrink:0;';
    dlBtn.innerHTML = stableMediaUrl ? '<i class="bi bi-download"></i>' : 'Download';
    dlBtn.onclick = async () => {
      const priorLabel = dlBtn.innerHTML;
      dlBtn.disabled = true;
      if (!stableMediaUrl) dlBtn.textContent = '...';
      try {
        const media = await _getOrFetchMessageMedia(m);
        await _triggerBrowserDownload(media.url, media.filename || m.filename || 'document');
        showToast('Downloaded');
      } catch {
        dlBtn.disabled = false;
        dlBtn.innerHTML = stableMediaUrl ? priorLabel : 'Retry';
        showToast('Download failed');
        return;
      }
      dlBtn.disabled = false;
      dlBtn.innerHTML = priorLabel;
    };
    _observeViewportMedia(wrap, async () => {
      if (_hasStableInlineMedia(m)) return;
      try {
        const media = await _getOrFetchMessageMedia(m);
        if (!media?.url || !dlBtn.isConnected) return;
        dlBtn.style.cssText = 'background:none;border:none;color:var(--text-2);font-size:18px;flex-shrink:0;cursor:pointer;';
        dlBtn.innerHTML = '<i class="bi bi-download"></i>';
      } catch {}
    });
    wrap.appendChild(dlBtn);
    frag.appendChild(wrap);
    return frag;
  }

  if (type === 'location') {
    const loc = m.content || m.location || {};
    const lat = parseFloat(loc.latitude || loc.lat || 0);
    const lon = parseFloat(loc.longitude || loc.lng || loc.lon || 0);
    const label = loc.name || loc.address || '';
    const wrap = document.createElement('div');
    wrap.style.cssText = 'width:240px;cursor:pointer;border-radius:10px;overflow:hidden;border:1px solid var(--bg-3);';
    // Static map thumbnail via OpenStreetMap tiles (no API key needed)
    const mapThumb = document.createElement('div');
    mapThumb.style.cssText = 'width:240px;height:140px;background:#1e3a4a;position:relative;overflow:hidden;';
    if (lat || lon) {
      const img = document.createElement('img');
      // Use staticmap service
      img.src = `https://staticmap.openstreetmap.de/staticmap.php?center=${lat},${lon}&zoom=15&size=240x140&markers=${lat},${lon},red-pushpin`;
      img.style.cssText = 'width:100%;height:100%;object-fit:cover;';
      img.onerror = () => {
        // Fallback to icon if static map fails
        img.style.display = 'none';
        mapThumb.innerHTML = '<i class="bi bi-geo-alt-fill" style="font-size:36px;color:#00a884;position:absolute;top:50%;left:50%;transform:translate(-50%,-50%)"></i>';
      };
      mapThumb.appendChild(img);
      // Pin overlay icon
      const pin = document.createElement('div');
      pin.style.cssText = 'position:absolute;top:50%;left:50%;transform:translate(-50%,-100%);font-size:22px;pointer-events:none;';
      pin.textContent = '\uD83D\uDCCD';
      mapThumb.appendChild(pin);
    } else {
      mapThumb.innerHTML = '<i class="bi bi-geo-alt-fill" style="font-size:36px;color:#00a884;position:absolute;top:50%;left:50%;transform:translate(-50%,-50%)"></i>';
    }
    wrap.appendChild(mapThumb);
    const footer = document.createElement('div');
    footer.style.cssText = 'padding:8px 10px;background:var(--bg-2);display:flex;align-items:center;gap:6px;';
    const locationLabel = label || (lat && lon ? `${lat.toFixed(5)}, ${lon.toFixed(5)}` : 'Location');
    footer.innerHTML = `<i class="bi bi-geo-alt-fill" style="color:#00a884;font-size:14px;flex-shrink:0;"></i><span style="font-size:13px;color:var(--text-1);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(_publicMessageText(locationLabel))}</span>`;
    wrap.appendChild(footer);
    wrap.onclick = () => {
      if (lat || lon) window.open(`https://maps.google.com/?q=${lat},${lon}`, '_blank', 'noopener');
    };
    // Long press / right-click to open in interactive map overlay
    wrap.addEventListener('contextmenu', e => {
      e.preventDefault();
      if (typeof isViewOnlyMagicLink === 'function' && isViewOnlyMagicLink()) return;
      openLeafletViewerOverlay(lat, lon, label);
    });
    frag.appendChild(wrap);
    return frag;
  }

  if (type === 'poll') {
    const wrap = document.createElement('div');
    _renderPollBubble(wrap, m);
    requestAnimationFrame(() => _ensurePollResultsLoaded(m, wrap));
    frag.appendChild(wrap);
    return frag;
  }

  if (type === 'poll_vote') {
    const vote = m.content || {};
    const el = document.createElement('div');
    el.style.cssText = 'font-size:13px;display:flex;align-items:center;gap:6px;color:var(--text-2);font-style:italic;';
    const pollMsgId = vote.targetMessageId || vote.pollCreationMessageKey?.id;
    const isUnvote = !vote.selectedOptions?.length;
    el.innerHTML = `<span style="font-size:16px;">\uD83D\uDCCA</span><span>${isUnvote ? 'Removed vote' : 'Voted in a poll'}</span>`;
    if (pollMsgId) {
      const viewBtn = document.createElement('button');
      viewBtn.type = 'button';
      viewBtn.style.cssText = 'background:none;border:none;color:#00a884;font-size:12px;cursor:pointer;padding:0;display:flex;align-items:center;gap:3px;margin-left:2px;';
      viewBtn.innerHTML = '<i class="bi bi-bar-chart-fill"></i> Results';
      viewBtn.onclick = () => openPollResults(pollMsgId, m.chatId || state.activeChatId);
      el.appendChild(viewBtn);
    }
    frag.appendChild(el);
    return frag;
  }

  if (type === 'contact' || type === 'contacts') {
    const contacts = type === 'contacts' ? (Array.isArray(m.content) ? m.content : [m.content || {}]) : [m.content || {}];
    const wrap = document.createElement('div');
    wrap.style.cssText = 'display:flex;flex-direction:column;gap:4px;min-width:200px;max-width:280px;';
    contacts.forEach((c, idx) => {
      const name = c.displayName || c.name || c.fullName || 'Contact';
      const phone = c.phone || c.number || (Array.isArray(c.phones) ? c.phones[0]?.number : null) || '';
      const publicIdentityObfuscated = typeof isPublicMagicLink === 'function' && isPublicMagicLink();
      const displayName = publicIdentityObfuscated && typeof obfuscatePublicIdentityText === 'function'
        ? obfuscatePublicIdentityText(name)
        : name;
      const displayPhone = publicIdentityObfuscated && phone && typeof obfuscatePublicIdentityText === 'function'
        ? obfuscatePublicIdentityText(phone)
        : phone;
      const card = document.createElement('div');
      card.style.cssText = `display:flex;align-items:center;gap:10px;padding:8px 10px;background:var(--bg-2);border-radius:10px;${idx > 0 ? 'border-top:1px solid var(--bg-3);' : ''}cursor:${publicIdentityObfuscated ? 'default' : 'pointer'};`;
      const av = document.createElement('div');
      av.style.cssText = 'width:40px;height:40px;border-radius:50%;background:var(--bg-3);display:flex;align-items:center;justify-content:center;font-size:16px;font-weight:700;color:var(--text-1);flex-shrink:0;';
      av.textContent = typeof getInitial === 'function' ? getInitial(displayName) : displayName[0]?.toUpperCase() || '?';
      const info = document.createElement('div');
      info.style.cssText = 'flex:1;min-width:0;';
      const nameEl = document.createElement('div');
      nameEl.style.cssText = 'font-size:13px;font-weight:600;color:var(--text-1);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;';
      nameEl.textContent = displayName;
      info.appendChild(nameEl);
      if (phone) {
        const phoneEl = document.createElement('div');
        phoneEl.style.cssText = 'font-size:11px;color:var(--text-2);margin-top:1px;';
        phoneEl.textContent = displayPhone;
        info.appendChild(phoneEl);
      }
      card.appendChild(av); card.appendChild(info);
      card.onclick = () => {
        if (publicIdentityObfuscated) return;
        const jid = (phone ? phone.replace(/\D/g, '') + '@s.whatsapp.net' : '') || '';
        if (jid && typeof openContactFromAnywhere === 'function') {
          openContactFromAnywhere({ jid, name, phone: phone.replace(/\D/g, '') });
        }
      };
      wrap.appendChild(card);
    });
    // "View contact" footer for single contact
    if (contacts.length === 1) {
      const footer = document.createElement('div');
      footer.style.cssText = 'border-top:1px solid var(--bg-3);padding:8px 10px;text-align:center;';
      const viewBtn = document.createElement('button');
      viewBtn.type = 'button';
      viewBtn.style.cssText = 'background:none;border:none;color:#00a884;font-size:12px;font-weight:600;cursor:pointer;';
      viewBtn.textContent = 'View contact';
      if (typeof isPublicMagicLink === 'function' && isPublicMagicLink()) {
        viewBtn.disabled = true;
        viewBtn.style.opacity = '0.55';
        viewBtn.style.cursor = 'default';
      }
      viewBtn.onclick = () => { wrap.querySelector('[style*=cursor]')?.click(); };
      footer.appendChild(viewBtn);
      wrap.appendChild(footer);
    }
    frag.appendChild(wrap);
    return frag;
  }

  // Native WhatsApp event message type (from Baileys eventMessage)
  if (type === 'event') {
    const ev = m.content || {};
    frag.appendChild(_buildEventCard(ev, m));
    return frag;
  }

  // WhatsApp RSVP response (eventResponseMessage)
  if (type === 'event_response') {
    frag.appendChild(_buildEventResponseCard(m.content || {}, m));
    return frag;
  }

  // Live location
  if (type === 'live_location') {
    const loc = m.content || {};
    const lat = parseFloat(loc.latitude || 0);
    const lon = parseFloat(loc.longitude || 0);
    const wrap = document.createElement('div');
    wrap.style.cssText = 'width:240px;cursor:pointer;border-radius:10px;overflow:hidden;border:1px solid var(--bg-3);';
    const mapDiv = document.createElement('div');
    mapDiv.style.cssText = 'width:240px;height:140px;background:#1e3a4a;position:relative;overflow:hidden;';
    if (lat || lon) {
      const img = document.createElement('img');
      img.src = `https://staticmap.openstreetmap.de/staticmap.php?center=${lat},${lon}&zoom=15&size=240x140&markers=${lat},${lon},red-pushpin`;
      img.style.cssText = 'width:100%;height:100%;object-fit:cover;';
      img.onerror = () => { img.style.display = 'none'; mapDiv.innerHTML = '<i class="bi bi-geo-alt-fill" style="font-size:36px;color:#00a884;position:absolute;top:50%;left:50%;transform:translate(-50%,-50%)"></i>'; };
      mapDiv.appendChild(img);
    }
    // Live pulse dot overlay
    const liveDot = document.createElement('div');
    liveDot.style.cssText = 'position:absolute;top:8px;left:8px;background:#00a884;color:#fff;font-size:10px;font-weight:600;padding:2px 7px;border-radius:10px;display:flex;align-items:center;gap:4px;';
    liveDot.innerHTML = '<span style="width:6px;height:6px;border-radius:50%;background:#fff;flex-shrink:0;animation:pulse 1.2s infinite;"></span>LIVE';
    mapDiv.appendChild(liveDot);
    wrap.appendChild(mapDiv);
    const footer = document.createElement('div');
    footer.style.cssText = 'padding:8px 10px;background:var(--bg-2);display:flex;align-items:center;gap:6px;';
    const liveLocationLabel = loc.caption || loc.address || (lat && lon ? `${lat.toFixed(5)}, ${lon.toFixed(5)}` : 'Live Location');
    footer.innerHTML = `<i class="bi bi-geo-alt-fill" style="color:#00a884;font-size:14px;flex-shrink:0;"></i><span style="font-size:13px;color:var(--text-1);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(_publicMessageText(liveLocationLabel))}</span>`;
    wrap.appendChild(footer);
    wrap.onclick = () => { if (lat || lon) window.open(`https://maps.google.com/?q=${lat},${lon}`, '_blank', 'noopener'); };
    frag.appendChild(wrap);
    return frag;
  }

  // Group invite card
  if (type === 'group_invite') {
    const inv = m.content || {};
    const wrap = document.createElement('div');
    wrap.style.cssText = 'min-width:220px;max-width:300px;border-radius:10px;overflow:hidden;border:1px solid var(--bg-3);';
    const header = document.createElement('div');
    header.style.cssText = 'background:var(--bg-2);padding:12px 14px;display:flex;align-items:center;gap:10px;';
    const av = document.createElement('div');
    av.style.cssText = 'width:44px;height:44px;border-radius:50%;background:var(--bg-3);display:flex;align-items:center;justify-content:center;font-size:18px;font-weight:700;color:var(--text-1);flex-shrink:0;overflow:hidden;';
    if (inv.thumbnail) { const img = document.createElement('img'); img.src = inv.thumbnail; img.style.cssText = 'width:100%;height:100%;object-fit:cover;'; img.onerror = () => { av.textContent = (inv.groupName || 'G')[0].toUpperCase(); }; av.appendChild(img); }
    else av.textContent = (inv.groupName || 'G')[0].toUpperCase();
    const info = document.createElement('div');
    info.style.cssText = 'flex:1;min-width:0;';
    info.innerHTML = `<div style="font-size:13px;font-weight:600;color:var(--text-1);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(_publicMessageText(inv.groupName || 'WhatsApp Group'))}</div><div style="font-size:11px;color:var(--text-2);margin-top:2px;">WhatsApp Group</div>`;
    header.appendChild(av); header.appendChild(info); wrap.appendChild(header);
    if (inv.caption) {
      const cap = document.createElement('div');
      cap.style.cssText = 'padding:8px 14px;font-size:12px;color:var(--text-1);background:var(--bg-1);';
      cap.textContent = _publicMessageText(inv.caption);
      wrap.appendChild(cap);
    }
    const joinBtn = document.createElement('button');
    joinBtn.type = 'button';
    const expired = inv.inviteExpiration && inv.inviteExpiration < Date.now();
    joinBtn.disabled = expired;
    joinBtn.style.cssText = `width:100%;padding:10px;border:none;background:${expired ? 'var(--bg-3)' : '#00a884'};color:${expired ? 'var(--text-2)' : '#fff'};font-size:13px;font-weight:600;cursor:${expired ? 'default' : 'pointer'};`;
    joinBtn.textContent = expired ? 'Invite link expired' : 'Join Group';
    joinBtn.onclick = () => {
      if (!expired && inv.inviteCode) {
        apiFetch('/api/groups/join', {
          method: 'POST',
          body: JSON.stringify({ sessionId: state.activeSessionId, inviteCode: inv.inviteCode }),
        }).then(r => r.json()).then(d => {
          if (d.success) { showToast('Joined group!'); joinBtn.textContent = 'Joined'; joinBtn.disabled = true; joinBtn.style.background = 'var(--bg-3)'; joinBtn.style.color = 'var(--text-2)'; }
          else showToast(d.message || 'Failed to join group');
        }).catch(() => showToast('Failed to join group'));
      }
    };
    wrap.appendChild(joinBtn);
    frag.appendChild(wrap);
    return frag;
  }

  // Template / Buttons message (WhatsApp Business)
  if (type === 'template' || type === 'buttons') {
    const data = m.content || {};
    const bodyText = data.body || data.text || '';
    const footerText = data.footer || data.footerText || '';
    const publicMessageObfuscated = typeof isPublicMagicLink === 'function' && isPublicMagicLink();
    const wrap = document.createElement('div');
    wrap.style.cssText = 'min-width:200px;max-width:300px;';
    if (bodyText) {
      const body = document.createElement('div');
      body.className = 'message-text';
      body.innerHTML = _formatPublicMessageText(bodyText);
      wrap.appendChild(body);
    }
    if (footerText) {
      const footer = document.createElement('div');
      footer.style.cssText = 'font-size:11px;color:var(--text-2);margin-top:4px;';
      footer.textContent = _publicMessageText(footerText);
      wrap.appendChild(footer);
    }
    if ((data.buttons || []).length) {
      const divider = document.createElement('div');
      divider.style.cssText = 'border-top:1px solid rgba(255,255,255,0.08);margin-top:8px;';
      wrap.appendChild(divider);
      (data.buttons).forEach(btn => {
        if (!btn.text) return;
        const btnEl = document.createElement('button');
        btnEl.type = 'button';
        btnEl.style.cssText = 'display:block;width:100%;padding:8px 12px;background:none;border:none;border-top:1px solid rgba(255,255,255,0.05);color:#00a884;font-size:13px;font-weight:500;text-align:center;cursor:pointer;';
        btnEl.onmouseenter = () => { btnEl.style.background = 'rgba(0,168,132,0.08)'; };
        btnEl.onmouseleave = () => { btnEl.style.background = ''; };
        if (btn.type === 'url' && btn.url) {
          btnEl.innerHTML = `<i class="bi bi-box-arrow-up-right" style="font-size:12px;margin-right:5px;"></i>${escapeHtml(_publicMessageText(btn.text))}`;
          if (publicMessageObfuscated) btnEl.style.cursor = 'default';
          else btnEl.onclick = () => window.open(btn.url, '_blank', 'noopener');
        } else if (btn.type === 'call' && btn.phone) {
          btnEl.innerHTML = `<i class="bi bi-telephone" style="font-size:12px;margin-right:5px;"></i>${escapeHtml(_publicMessageText(btn.text))}`;
          if (publicMessageObfuscated) btnEl.style.cursor = 'default';
          else btnEl.onclick = () => window.open(`tel:${btn.phone}`, '_blank');
        } else {
          btnEl.textContent = _publicMessageText(btn.text);
        }
        wrap.appendChild(btnEl);
      });
    }
    frag.appendChild(wrap);
    return frag;
  }

  // Buttons response / List response
  if (type === 'buttons_response' || type === 'list_response' || type === 'button_reply' || type === 'list_reply') {
    const data = m.content || {};
    const wrap = document.createElement('div');
    wrap.style.cssText = 'display:flex;align-items:center;gap:6px;color:var(--text-1);font-size:13px;';
    wrap.innerHTML = `<i class="bi bi-check-square" style="color:#00a884;font-size:15px;flex-shrink:0;"></i><span>${escapeHtml(_publicMessageText(data.text || data.displayText || data.title || data.selectedRowId || data.id || data.selectedId || 'Selected an option'))}</span>`;
    frag.appendChild(wrap);
    return frag;
  }

  // List message
  if (type === 'list') {
    const data = m.content || {};
    const footerText = data.footer || data.footerText || '';
    const wrap = document.createElement('div');
    wrap.style.cssText = 'min-width:200px;max-width:300px;';
    if (data.title) {
      const title = document.createElement('div');
      title.style.cssText = 'font-size:13px;font-weight:600;color:var(--text-1);margin-bottom:4px;';
      title.textContent = _publicMessageText(data.title);
      wrap.appendChild(title);
    }
    if (data.description) {
      const desc = document.createElement('div');
      desc.className = 'message-text';
      desc.innerHTML = _formatPublicMessageText(data.description);
      wrap.appendChild(desc);
    }
    if (footerText) {
      const footer = document.createElement('div');
      footer.style.cssText = 'font-size:11px;color:var(--text-2);margin-top:4px;';
      footer.textContent = _publicMessageText(footerText);
      wrap.appendChild(footer);
    }
    // Open list button
    const divider = document.createElement('div');
    divider.style.cssText = 'border-top:1px solid rgba(255,255,255,0.08);margin-top:8px;';
    wrap.appendChild(divider);
    const listBtn = document.createElement('button');
    listBtn.type = 'button';
    listBtn.style.cssText = 'display:block;width:100%;padding:8px 12px;background:none;border:none;color:#00a884;font-size:13px;font-weight:500;text-align:center;cursor:pointer;display:flex;align-items:center;justify-content:center;gap:5px;';
    listBtn.innerHTML = `<i class="bi bi-list-ul"></i>${escapeHtml(_publicMessageText(data.buttonText || 'View options'))}`;
    listBtn.onclick = () => {
      // Show list options in a small popup
      const sections = data.sections || [];
      if (!sections.length) return;
      const bd = document.createElement('div');
      bd.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,0.5);z-index:9200;display:flex;align-items:center;justify-content:center;';
      const card = document.createElement('div');
      card.style.cssText = 'background:var(--bg-2);border-radius:12px;width:320px;max-height:75vh;overflow:hidden;display:flex;flex-direction:column;box-shadow:0 8px 32px rgba(0,0,0,0.5);';
      const hdr = document.createElement('div');
      hdr.style.cssText = 'padding:14px 16px;border-bottom:1px solid var(--bg-3);display:flex;justify-content:space-between;align-items:center;';
      hdr.innerHTML = `<span style="font-weight:600;color:var(--text-1);">${escapeHtml(_publicMessageText(data.title || 'Options'))}</span><button type="button" onclick="this.closest('[style*=fixed]').remove()" style="background:none;border:none;color:var(--text-2);font-size:20px;cursor:pointer;">&times;</button>`;
      const body = document.createElement('div');
      body.style.cssText = 'overflow-y:auto;flex:1;';
      sections.forEach(sec => {
        if (sec.title) {
          const st = document.createElement('div');
          st.style.cssText = 'padding:8px 16px 4px;font-size:11px;color:var(--text-2);text-transform:uppercase;font-weight:600;';
          st.textContent = _publicMessageText(sec.title);
          body.appendChild(st);
        }
        (sec.rows || []).forEach(row => {
          const r = document.createElement('div');
          r.style.cssText = 'padding:12px 16px;cursor:pointer;border-bottom:1px solid rgba(255,255,255,0.04);';
          r.onmouseenter = () => { r.style.background = 'rgba(255,255,255,0.04)'; };
          r.onmouseleave = () => { r.style.background = ''; };
          r.innerHTML = `<div style="font-size:13px;color:var(--text-1);">${escapeHtml(_publicMessageText(row.title || row.id || ''))}</div>${row.description ? `<div style="font-size:11px;color:var(--text-2);margin-top:2px;">${escapeHtml(_publicMessageText(row.description))}</div>` : ''}`;
          body.appendChild(r);
        });
      });
      card.appendChild(hdr); card.appendChild(body);
      bd.appendChild(card);
      bd.onclick = (e) => { if (e.target === bd) bd.remove(); };
      document.body.appendChild(bd);
    };
    wrap.appendChild(listBtn);
    frag.appendChild(wrap);
    return frag;
  }

  // Interactive message (newer Baileys interactive format)
  if (type === 'interactive') {
    const data = m.content || {};
    const headerText = data.header || data.title || '';
    const bodyText = data.body || data.text || '';
    const footerText = data.footer || data.footerText || '';
    const wrap = document.createElement('div');
    wrap.style.cssText = 'min-width:200px;max-width:300px;';
    if (headerText) {
      const hdr = document.createElement('div');
      hdr.style.cssText = 'font-size:14px;font-weight:600;color:var(--text-1);margin-bottom:4px;';
      hdr.textContent = _publicMessageText(headerText);
      wrap.appendChild(hdr);
    }
    if (bodyText) {
      const body = document.createElement('div');
      body.className = 'message-text';
      body.innerHTML = _formatPublicMessageText(bodyText);
      wrap.appendChild(body);
    }
    if (footerText) {
      const footer = document.createElement('div');
      footer.style.cssText = 'font-size:11px;color:var(--text-2);margin-top:4px;';
      footer.textContent = _publicMessageText(footerText);
      wrap.appendChild(footer);
    }
    if ((data.buttons || []).length) {
      const divider = document.createElement('div');
      divider.style.cssText = 'border-top:1px solid rgba(255,255,255,0.08);margin-top:8px;';
      wrap.appendChild(divider);
      data.buttons.forEach(btn => {
        const btnEl = document.createElement('button');
        btnEl.type = 'button';
        btnEl.style.cssText = 'display:block;width:100%;padding:8px 12px;background:none;border:none;border-top:1px solid rgba(255,255,255,0.05);color:#00a884;font-size:13px;font-weight:500;text-align:center;cursor:pointer;';
        btnEl.onmouseenter = () => { btnEl.style.background = 'rgba(0,168,132,0.08)'; };
        btnEl.onmouseleave = () => { btnEl.style.background = ''; };
        btnEl.textContent = btn.text ? _publicMessageText(btn.text) : '';
        wrap.appendChild(btnEl);
      });
    }
    frag.appendChild(wrap);
    return frag;
  }

  // ── Protocol / system action messages ──────────────────────────────────
  if (type === 'pin') {
    const data = m.content || {};
    const el = document.createElement('div');
    el.style.cssText = 'display:flex;align-items:center;gap:6px;font-size:12.5px;color:var(--text-2);font-style:italic;';
    const action = data.action === 'unpin' ? 'unpinned a message' : 'pinned a message';
    el.innerHTML = `<i class="bi bi-pin-angle-fill" style="color:#00a884;font-size:14px;"></i><span>${action}</span>`;
    frag.appendChild(el);
    return frag;
  }

  if (type === 'keep_in_chat') {
    const el = document.createElement('div');
    el.style.cssText = 'display:flex;align-items:center;gap:6px;font-size:12.5px;color:var(--text-2);font-style:italic;';
    el.innerHTML = '<i class="bi bi-bookmark-fill" style="color:#00a884;font-size:13px;"></i><span>Kept a message</span>';
    frag.appendChild(el);
    return frag;
  }

  if (type === 'disappearing_setting') {
    const data = m.content || {};
    const secs = data.expirationSeconds || 0;
    const label = secs === 86400 ? '24 hours' : secs === 604800 ? '7 days' : secs === 2592000 ? '30 days' : secs > 0 ? `${secs}s` : 'off';
    const el = document.createElement('div');
    el.style.cssText = 'display:flex;align-items:center;gap:6px;font-size:12.5px;color:var(--text-2);font-style:italic;';
    el.innerHTML = `<i class="bi bi-clock-history" style="color:#00a884;font-size:13px;"></i><span>Disappearing messages set to ${label}</span>`;
    frag.appendChild(el);
    return frag;
  }

  if (type === 'share_phone_number') {
    const el = document.createElement('div');
    el.style.cssText = 'display:flex;align-items:center;gap:6px;font-size:12.5px;color:var(--text-2);font-style:italic;';
    el.innerHTML = '<i class="bi bi-telephone-plus" style="color:#00a884;font-size:13px;"></i><span>Shared their phone number</span>';
    frag.appendChild(el);
    return frag;
  }

  if (type === 'request_phone_number') {
    const el = document.createElement('div');
    el.style.cssText = 'display:flex;align-items:center;gap:6px;font-size:12.5px;color:var(--text-2);font-style:italic;';
    el.innerHTML = '<i class="bi bi-telephone-plus" style="color:var(--text-2);font-size:13px;"></i><span>Requested your phone number</span>';
    frag.appendChild(el);
    return frag;
  }

  if (type === 'limit_sharing') {
    const data = m.content || {};
    const el = document.createElement('div');
    el.style.cssText = 'display:flex;align-items:center;gap:6px;font-size:12.5px;color:var(--text-2);font-style:italic;';
    el.innerHTML = `<i class="bi bi-shield" style="color:var(--text-2);font-size:13px;"></i><span>${data.sharingLimited ? 'Limited' : 'Removed limit on'} message sharing</span>`;
    frag.appendChild(el);
    return frag;
  }

  if (type === 'scheduled_call') {
    const data = m.content || {};
    const ts = data.scheduledTime ? new Date(data.scheduledTime).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';
    const icon = data.callType === 'VIDEO' ? 'bi-camera-video-fill' : 'bi-telephone-fill';
    const el = document.createElement('div');
    el.style.cssText = 'display:flex;flex-direction:column;gap:4px;padding:4px 0;min-width:160px;';
    el.innerHTML = `<div style="display:flex;align-items:center;gap:6px;font-size:13px;font-weight:500;color:var(--text-1);"><i class="bi ${icon}" style="color:#00a884;font-size:14px;"></i><span>${escapeHtml(_publicMessageText(data.title || 'Scheduled call'))}</span></div>${ts ? `<div style="font-size:11px;color:var(--text-2);">📅 ${escapeHtml(_publicMessageText(ts))}</div>` : ''}`;
    frag.appendChild(el);
    return frag;
  }

  // Default: plain text with WhatsApp formatting
  const rawText = _messageDisplayText(m.content, m.text, m.caption);

  // Parse our event format and render as a card
  if (rawText.startsWith('\uD83D\uDCC5') || rawText.startsWith('ðŸ“…')) {
    const card = _parseAndBuildEventCard(rawText, m);
    if (card) { frag.appendChild(card); return frag; }
  }
  if (!rawText && (type === 'unknown' || !type)) {
    // If this unknown message actually contains media (backend sometimes doesn't normalize type),
    // render it instead of showing "Unsupported".
    const mediaSrc = m.mediaUrl || m.thumbnail || null;
    const mimetype = (m.mimetype || '').toLowerCase();
    if (mediaSrc) {
      const imgWrap = document.createElement('div');
      imgWrap.style.cssText = 'position:relative;display:inline-block;max-width:280px;cursor:pointer;';

      if (mimetype.startsWith('video')) {
        const video = document.createElement('video');
        video.controls = true;
        video.src = mediaSrc;
        video.style.cssText = 'max-width:280px;max-height:200px;border-radius:8px;display:block;';
        imgWrap.appendChild(video);
      } else {
        const img = document.createElement('img');
        img.src = mediaSrc;
        img.style.cssText = 'max-width:280px;max-height:200px;border-radius:8px;display:block;opacity:0.95;';
        img.alt = 'Image';
        imgWrap.appendChild(img);
      }

      imgWrap.onclick = (e) => {
        e.stopPropagation();
        if (typeof openMediaLightbox === 'function') {
          openMediaLightbox({
            src: mediaSrc,
            type: mimetype.startsWith('video') ? 'video' : 'image',
            filename: m.filename || '',
            downloadUrl: mediaSrc,
          });
        }
      };

      frag.appendChild(imgWrap);
      return frag;
    }

    // Otherwise, show a WhatsApp-like generic system pill.
    const el = document.createElement('div');
    el.style.cssText = 'font-size:11.5px;color:var(--text-2);font-style:italic;background:var(--bg-1);padding:4px 12px;border-radius:7px;text-align:center;max-width:80%;box-shadow:0 1px 2px rgba(0,0,0,0.3);display:inline-flex;align-items:center;gap:5px;';
    const rawWho = m.senderName || (m.senderPhone ? `+${m.senderPhone}` : '') || (m.sender ? resolveContactDisplayName(m.sender) : '') || '';
    const who = (typeof isPublicMagicLink === 'function' && isPublicMagicLink() && rawWho && typeof obfuscatePublicIdentityText === 'function')
      ? obfuscatePublicIdentityText(rawWho, { visibleChars: 3 })
      : rawWho;
    const prefix = who ? who + ': ' : '';
    el.textContent = m.isGroup ? (prefix + 'Group update') : (prefix + 'System message');
    frag.appendChild(el);
    return frag;
  }
  const textDiv = document.createElement('div');
  textDiv.className = 'message-text';
  const READMORE_LIMIT = 700;
  const publicMessageObfuscated = typeof isPublicMagicLink === 'function' && isPublicMagicLink();
  const displayRawText = publicMessageObfuscated ? _publicMessageText(rawText) : rawText;
  if (!publicMessageObfuscated && rawText.length > READMORE_LIMIT) {
    const truncated = rawText.slice(0, READMORE_LIMIT);
    textDiv.innerHTML = formatWAText(truncated, m);
    const readMoreBtn = document.createElement('span');
    readMoreBtn.style.cssText = 'color:#00a884;cursor:pointer;font-size:13px;display:block;margin-top:2px;';
    readMoreBtn.textContent = 'Read more';
    readMoreBtn.onclick = (e) => {
      e.stopPropagation();
      textDiv.innerHTML = formatWAText(rawText, m);
      readMoreBtn.remove();
    };
    textDiv.appendChild(readMoreBtn);
  } else {
    textDiv.innerHTML = formatWAText(displayRawText, m);
  }
  frag.appendChild(textDiv);

  // Link preview card (from extendedTextMessage)
  if (m.linkPreview?.url) {
    const lp = m.linkPreview;
    const lpWrap = document.createElement('div');
    lpWrap.style.cssText = 'border:1px solid var(--bg-3);border-radius:8px;overflow:hidden;margin-top:4px;cursor:pointer;max-width:280px;';
    if (lp.thumbnail) {
      const lpImg = document.createElement('img');
      lpImg.src = lp.thumbnail;
      lpImg.style.cssText = 'width:100%;max-height:140px;object-fit:cover;display:block;';
      lpImg.onerror = () => lpImg.remove();
      lpWrap.appendChild(lpImg);
    }
    const lpBody = document.createElement('div');
    lpBody.style.cssText = 'padding:8px 10px;background:var(--bg-2);';
    if (lp.title) {
      const lpTitle = document.createElement('div');
      lpTitle.style.cssText = 'font-size:12px;font-weight:600;color:var(--text-1);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;';
      lpTitle.textContent = _publicMessageText(lp.title);
      lpBody.appendChild(lpTitle);
    }
    if (lp.description) {
      const lpDesc = document.createElement('div');
      lpDesc.style.cssText = 'font-size:11px;color:var(--text-2);margin-top:2px;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;';
      lpDesc.textContent = _publicMessageText(lp.description);
      lpBody.appendChild(lpDesc);
    }
    const lpUrl = document.createElement('div');
    lpUrl.style.cssText = 'font-size:10px;color:#53bdeb;margin-top:4px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;';
    lpUrl.textContent = _publicMessageText(lp.url.replace(/^https?:\/\/(www\.)?/, '').split('/')[0]);
    lpBody.appendChild(lpUrl);
    lpWrap.appendChild(lpBody);
    lpWrap.style.cursor = publicMessageObfuscated ? 'default' : 'pointer';
    lpWrap.onclick = () => {
      if (publicMessageObfuscated) return;
      window.open(lp.url, '_blank', 'noopener');
    };
    frag.appendChild(lpWrap);
  }

  return frag;
}

// =============================================================
// Send video / sticker
// =============================================================


function renderWelcomeState() {
  const container = document.getElementById('messageList');
  if (!container) return;
  container.innerHTML = '';
  const el = document.createElement('div');
  el.className = 'welcome-state';
  el.innerHTML = `
    <div class="welcome-state-icon"><i class="bi bi-laptop"></i></div>
    <div class="welcome-state-title">WhatsApi Web</div>
    <div class="welcome-state-sub">Select a chat or start a new one from the pencil icon. Keep your phone connected for messages to sync.</div>
    <div class="welcome-state-lock"><i class="bi bi-lock-fill" style="font-size:12px;margin-right:4px;"></i>End-to-end encrypted</div>`;
  container.appendChild(el);
  const fab = document.getElementById('scrollFab');
  if (fab) fab.classList.add('d-none');
}


function updateScrollFab() {
  const ml = document.getElementById('messageList');
  const fab = document.getElementById('scrollFab');
  if (!ml || !fab) return;
  // column-reverse: scrollTop=0 = newest (bottom). FAB shown when user scrolled up
  fab.classList.toggle('d-none', _isMessageListNearBottom(ml.scrollTop));
}


function scrollToBottom() {
  const ml = document.getElementById('messageList');
  if (ml) ml.scrollTo({ top: 0, behavior: 'smooth' });
}
window.scrollToBottom = scrollToBottom;

// =============================================================
// Load more (older) messages on scroll
// =============================================================


async function loadMoreMessages() {
  if (_msgLoadingMore || !state.activeSessionId || !state.activeChatId) return;
  if (!state.messages.length) return;
  if (_expandRenderedMessagesWindow()) return;
  _msgLoadingMore = true;

  // oldest message = last in array (newest-first order)
  const oldest = state.messages[state.messages.length - 1];
  const cursor = oldest ? (oldest.id || oldest.timestamp) : null;
  if (!cursor) { _msgLoadingMore = false; return; }

  try {
    const res = await apiFetch('/api/chats/messages', {
      method: 'POST',
      body: JSON.stringify({
        sessionId: state.activeSessionId,
        chatId: state.activeChatId,
        limit: 30,
        cursor,
      }),
    });
    const data = await res.json();
    if (!data.success) { _msgLoadingMore = false; return; }
    const olderRaw = data.data.messages || [];
    syncMessageReactionsFromLoadedMessages(olderRaw);
    const older = olderRaw.filter(m => m.type !== 'reaction' && !_isHiddenTimelineProtocolMessage(m));
    let fresh = [];
    if (older.length) {
      // Avoid duplicates
      const existingIds = new Set(state.messages.map((m) => m.id));
      fresh = older.filter((m) => !existingIds.has(m.id));
      if (fresh.length) {
        _preserveMsgScroll = true;
        state.messages = [...state.messages, ...fresh];
        _msgRenderWindow = Math.min(state.messages.length, _msgRenderWindow + fresh.length);
        renderMessages();
      }
    }
    if (
      !fresh.length &&
      _msgOlderHistoryScrollArmed &&
      supportsOlderMessageHistorySync(state.activeChatId) &&
      (typeof isActiveSessionConnected !== 'function' || isActiveSessionConnected())
    ) {
      _msgOlderHistoryScrollArmed = false;
      await requestOlderMessageHistory(oldest, { source: 'scroll' });
    }
  } catch {}
  _msgLoadingMore = false;
}

function olderMessageHistoryChatKey(sessionId = state.activeSessionId, chatId = state.activeChatId) {
  return `${String(sessionId || '').trim()}:${String(chatId || '').trim()}`;
}

function supportsOlderMessageHistorySync(chatId = state.activeChatId) {
  const id = String(chatId || '').trim();
  if (!id || id === 'status@broadcast' || id.endsWith('@newsletter') || id.endsWith('@broadcast')) return false;
  return id.endsWith('@s.whatsapp.net') || id.endsWith('@g.us') || id.endsWith('@lid');
}

function getOldestLoadedMessage() {
  return state.messages?.length ? state.messages[state.messages.length - 1] : null;
}

async function requestOlderMessageHistory(oldest, { force = false, source = 'manual' } = {}) {
  const sessionId = state.activeSessionId;
  const chatId = state.activeChatId;
  if (!oldest || !sessionId || !chatId || !supportsOlderMessageHistorySync(chatId)) return false;
  const messageId = String(oldest.id || oldest.messageId || oldest.key?.id || '').trim();
  const timestamp = Number(oldest.messageTimestamp || oldest.timestamp || 0);
  if (!messageId || !timestamp) return false;
  const requestKey = `${sessionId}:${chatId}:${messageId}`;
  if (!force && _msgHistorySyncRequests.has(requestKey)) return false;
  if (_msgHistorySyncInFlight.has(requestKey)) return false;
  _msgHistorySyncInFlight.add(requestKey);
  if (typeof setMessageHistorySyncAnimating === 'function') setMessageHistorySyncAnimating(true);
  try {
    const body = {
      sessionId,
      chatId,
      count: 500,
      oldestMessage: {
        ...(oldest.key || {}),
        id: oldest.key?.id || messageId,
        remoteJid: oldest.key?.remoteJid || oldest.chatId || chatId,
        fromMe: oldest.key?.fromMe ?? !!oldest.fromMe,
        participant: oldest.key?.participant || oldest.sender || undefined,
      },
      oldestMessageTimestamp: timestamp,
    };
    const res = await apiFetch('/api/chats/messages/sync-history', {
      method: 'POST',
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    if (!data?.success) return false;
    _msgHistorySyncRequests.add(requestKey);
    if (state.activeSessionId !== sessionId || state.activeChatId !== chatId) return true;
    if (typeof showSyncingIndicator === 'function') {
      showSyncingIndicator(source === 'scroll' ? 'Fetching older WhatsApp history...' : 'Requested older WhatsApp history...', 12000);
    }
    return true;
  } catch {
    return false;
  } finally {
    _msgHistorySyncInFlight.delete(requestKey);
    if (typeof setMessageHistorySyncAnimating === 'function') setMessageHistorySyncAnimating(false);
  }
}

async function requestOlderMessageHistoryManually() {
  if (_msgManualHistorySyncLoading) return;
  const oldest = getOldestLoadedMessage();
  if (!oldest) return;
  const btn = document.getElementById('btnManualHistorySync');
  _msgManualHistorySyncLoading = true;
  if (typeof renderChatFilterTabs === 'function') renderChatFilterTabs();
  if (btn) {
    btn.disabled = true;
    btn.innerHTML = '<i class="bi bi-arrow-clockwise spin-icon"></i><span>Requesting history</span>';
  }
  try {
    const ok = await requestOlderMessageHistory(oldest, { force: true, source: 'manual' });
    if (!ok && typeof showToast === 'function') showToast('Could not request older history');
  } finally {
    _msgManualHistorySyncLoading = false;
    if (typeof renderChatFilterTabs === 'function') renderChatFilterTabs();
    if (btn && btn.isConnected) {
      btn.disabled = false;
      btn.innerHTML = '<i class="bi bi-clock-history"></i><span>Fetch older history</span>';
    }
  }
}
window.requestOlderMessageHistoryManually = requestOlderMessageHistoryManually;

async function appendSyncedOlderMessages({ limit = 200 } = {}) {
  const sessionId = state.activeSessionId;
  const chatId = state.activeChatId;
  if (!sessionId || !chatId) return 0;
  const oldest = getOldestLoadedMessage();
  const cursor = oldest ? (oldest.id || oldest.timestamp) : null;
  if (typeof setMessageHistorySyncAnimating === 'function') setMessageHistorySyncAnimating(true);
  try {
    const cappedLimit = Math.min(Math.max(Number(limit) || 200, 1), 500);
    const fetchMessageWindow = async (body) => {
      const res = await apiFetch('/api/chats/messages', {
        method: 'POST',
        disableBrowserCache: true,
        body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => ({}));
      return data?.success && Array.isArray(data.data?.messages) ? data.data.messages : [];
    };
    const latestRows = await fetchMessageWindow({ sessionId, chatId, limit: cappedLimit });
    const olderRows = cursor
      ? await fetchMessageWindow({ sessionId, chatId, limit: cappedLimit, cursor })
      : [];
    if (state.activeSessionId !== sessionId || state.activeChatId !== chatId) return 0;
    const rows = [...latestRows, ...olderRows];
    syncMessageReactionsFromLoadedMessages(rows);
    const visibleRows = rows.filter((m) => m.type !== 'reaction');
    const existingIds = new Set(state.messages.map((m) => m.id));
    const fresh = visibleRows.filter((m) => m?.id && !existingIds.has(m.id));
    if (!fresh.length) return 0;
    _preserveMsgScroll = true;
    state.messages = [...state.messages, ...fresh]
      .sort((a, b) => {
        const timeDelta = Number(b.timestamp || 0) - Number(a.timestamp || 0);
        if (timeDelta) return timeDelta;
        return String(b.id || b.messageId || '').localeCompare(String(a.id || a.messageId || ''));
      });
    _msgRenderWindow = Math.min(
      state.messages.length,
      Math.max(_msgRenderWindow || 0, MESSAGE_RENDER_WINDOW_INITIAL) + fresh.length
    );
    renderMessages();
    return fresh.length;
  } catch {
    return 0;
  } finally {
    if (typeof setMessageHistorySyncAnimating === 'function') setMessageHistorySyncAnimating(false);
  }
}
window.appendSyncedOlderMessages = appendSyncedOlderMessages;

// =============================================================
// P3-PERF-1: Auto-load-more when user scrolls to top (sentinel-based)
// =============================================================


let _msgLoadMoreObs = null;
let _msgOlderHistoryScrollArmed = false;

function _initMsgScrollLoadMore() {
  const container = document.getElementById('messageList');
  if (!container) return;
  // Remove old sentinel if present
  const old = document.getElementById('msgLoadMoreSentinel');
  if (old) old.remove();
  if (_msgLoadMoreObs) { _msgLoadMoreObs.disconnect(); _msgLoadMoreObs = null; }
  if (container._msgOlderHistoryScrollHandler) {
    container.removeEventListener('scroll', container._msgOlderHistoryScrollHandler);
  }
  _msgOlderHistoryScrollArmed = false;
  container._msgOlderHistoryScrollHandler = () => {
    if (Math.abs(Number(container.scrollTop || 0)) > 20) _msgOlderHistoryScrollArmed = true;
  };
  container.addEventListener('scroll', container._msgOlderHistoryScrollHandler, { passive: true });

  const sentinel = document.createElement('div');
  sentinel.id = 'msgLoadMoreSentinel';
  sentinel.style.cssText = 'min-height:44px;width:100%;flex-shrink:0;display:flex;align-items:center;justify-content:center;padding:8px 0 10px;';
  sentinel.innerHTML = '<button type="button" id="btnManualHistorySync" class="btn btn-sm btn-outline-secondary" style="border-radius:999px;font-size:12px;display:inline-flex;align-items:center;gap:6px;"><i class="bi bi-clock-history"></i><span>Fetch older history</span></button>';
  const manualBtn = sentinel.querySelector('#btnManualHistorySync');
  if (manualBtn) {
    manualBtn.disabled = !supportsOlderMessageHistorySync(state.activeChatId) || !!_msgManualHistorySyncLoading;
    manualBtn.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      requestOlderMessageHistoryManually();
    });
  }
  container.appendChild(sentinel); // column-reverse: appended last = visually at top

  _msgLoadMoreObs = new IntersectionObserver((entries) => {
    if (entries[0].isIntersecting && !_msgLoadingMore) {
      loadMoreMessages();
    }
  }, { root: container, threshold: 0 });
  _msgLoadMoreObs.observe(sentinel);
}

// â”€â”€ Location viewer overlay (Leaflet.js) â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
function openLeafletViewerOverlay(lat, lon, label) {
  const overlay = document.createElement('div');
  overlay.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,0.75);z-index:10000;display:flex;align-items:center;justify-content:center;';
  const card = document.createElement('div');
  card.style.cssText = 'background:var(--bg-2);border-radius:12px;width:min(580px,96vw);max-height:90vh;display:flex;flex-direction:column;overflow:hidden;';
  const header = document.createElement('div');
  header.style.cssText = 'display:flex;align-items:center;justify-content:space-between;padding:12px 18px;border-bottom:1px solid var(--bg-3);';
  const titleEl = document.createElement('span');
  titleEl.style.cssText = 'font-weight:600;color:var(--text-1);font-size:15px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;';
  titleEl.textContent = label || `\uD83D\uDCCD ${lat.toFixed(5)}, ${lon.toFixed(5)}`;
  header.appendChild(titleEl);
  const closeBtn = document.createElement('button');
  closeBtn.innerHTML = '&times;';
  closeBtn.style.cssText = 'background:none;border:none;color:var(--text-2);font-size:18px;cursor:pointer;padding:2px 6px;border-radius:4px;flex-shrink:0;';
  closeBtn.onclick = () => overlay.remove();
  header.appendChild(closeBtn);
  card.appendChild(header);
  const mapDiv = document.createElement('div');
  mapDiv.id = '_locationViewMap_' + Date.now();
  mapDiv.style.cssText = 'width:100%;height:360px;background:var(--bg-0);';
  card.appendChild(mapDiv);
  const footer = document.createElement('div');
  footer.style.cssText = 'padding:12px 18px;display:flex;gap:8px;justify-content:flex-end;border-top:1px solid var(--bg-3);';
  const openMapsBtn = document.createElement('a');
  openMapsBtn.href = `https://maps.google.com/?q=${lat},${lon}`;
  openMapsBtn.target = '_blank'; openMapsBtn.rel = 'noopener';
  openMapsBtn.style.cssText = 'padding:8px 16px;background:#00a884;color:#fff;border-radius:8px;text-decoration:none;font-size:13px;font-weight:600;';
  openMapsBtn.textContent = 'Open in Google Maps';
  footer.appendChild(openMapsBtn);
  card.appendChild(footer);
  overlay.appendChild(card);
  document.body.appendChild(overlay);
  overlay.addEventListener('click', e => { if (e.target === overlay) overlay.remove(); });
  // Load Leaflet and init map
  const ensureL = () => {
    if (window.L) return Promise.resolve();
    return new Promise((resolve, reject) => {
      if (!document.querySelector('link[href*="leaflet"]')) {
        const link = document.createElement('link');
        link.rel = 'stylesheet';
        link.href = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css';
        document.head.appendChild(link);
      }
      const script = document.createElement('script');
      script.src = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js';
      script.onload = resolve; script.onerror = reject;
      document.head.appendChild(script);
    });
  };
  ensureL().then(() => {
    const map = window.L.map(mapDiv.id).setView([lat, lon], 15);
    window.L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '\u00A9 OpenStreetMap contributors', maxZoom: 19,
    }).addTo(map);
    window.L.marker([lat, lon]).addTo(map);
    setTimeout(() => map.invalidateSize(), 100);
  }).catch(() => {
    mapDiv.innerHTML = `<div style="color:var(--text-2);text-align:center;padding:40px;">Map failed to load.<br><a href="https://maps.google.com/?q=${lat},${lon}" target="_blank" style="color:#00a884;">Open in Google Maps</a></div>`;
  });
}

// â”€â”€ Event Card rendering â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
function _eventResponseConfig(response) {
  const map = {
    going: { label: 'Going', icon: 'bi-check-circle-fill', color: '#00a884', bg: 'rgba(0,168,132,0.14)' },
    maybe: { label: 'Maybe', icon: 'bi-question-circle-fill', color: '#f59e0b', bg: 'rgba(245,158,11,0.14)' },
    not_going: { label: 'Not going', icon: 'bi-x-circle-fill', color: '#ef4444', bg: 'rgba(239,68,68,0.14)' },
  };
  return map[response] || { label: 'RSVP', icon: 'bi-calendar-check', color: 'var(--text-2)', bg: 'var(--bg-3)' };
}

function _eventResponseApiValue(response) {
  if (response === 'not_going') return 'NOT_GOING';
  if (response === 'maybe') return 'MAYBE';
  return 'GOING';
}

function _eventTimestampMs(value) {
  const numeric = Number(value);
  if (Number.isFinite(numeric) && numeric > 1e12) return numeric;
  if (Number.isFinite(numeric) && numeric > 0) return numeric * 1000;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function _formatEventTimeRange(startValue, endValue) {
  const start = _eventTimestampMs(startValue);
  if (!start) return '';
  const dateStr = new Date(start).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
  const timeStr = new Date(start).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true });
  let output = `${dateStr}, ${timeStr}`;
  const end = _eventTimestampMs(endValue);
  if (end) output += ` - ${new Date(end).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true })}`;
  return output;
}

function _eventIsPast(ev = {}) {
  const end = _eventTimestampMs(ev.endTime);
  const start = _eventTimestampMs(ev.startTime);
  const cutoff = end || start;
  return !!cutoff && cutoff < Date.now();
}

function _appendEventAvatar(container, responder, size = 22) {
  const identity = _pollVoterIdentity(responder);
  const avatar = document.createElement('span');
  avatar.className = 'wa-poll-voter-avatar';
  avatar.style.width = `${size}px`;
  avatar.style.height = `${size}px`;
  avatar.style.minWidth = `${size}px`;
  avatar.style.fontSize = `${Math.max(10, Math.floor(size * 0.45))}px`;
  avatar.textContent = getInitial(identity.name || '?');
  if (typeof populateAvatarElement === 'function') {
    populateAvatarElement(avatar, {
      displayName: identity.name,
      pictureUrl: identity.pictureUrl,
      target: identity.target,
      type: 'preview',
    });
  }
  container.appendChild(avatar);
  return avatar;
}

async function _sendEventResponse(message, response, root) {
  const res = await apiFetch('/api/messages/action', {
    method: 'POST',
    body: JSON.stringify({
      sessionId: state.activeSessionId,
      chatId: message.chatId || state.activeChatId,
      messageId: message.id,
      action: 'eventResponse',
      response: _eventResponseApiValue(response),
      extraGuestCount: 0,
    }),
  });
  const data = await res.json();
  if (!data.success) throw new Error(data.message || 'Response failed');
  _eventResponsesCache.delete(_eventCacheKey(state.activeSessionId, message.chatId || state.activeChatId, message.id));
  if (root) await _ensureEventResponsesLoaded(message, root, { force: true });
  return data;
}

function _closeEventResponseMenu() {
  const existing = document.getElementById('eventResponseMenu');
  if (existing) existing.remove();
}

function _openEventResponseMenu(anchor, message, root, responseState) {
  _closeEventResponseMenu();
  if (typeof isViewOnlyMagicLink === 'function' && isViewOnlyMagicLink()) return;
  const menu = document.createElement('div');
  menu.id = 'eventResponseMenu';
  menu.className = 'ctx-menu';
  menu.style.minWidth = '188px';
  menu.style.zIndex = '9600';
  const order = ['going', 'maybe', 'not_going'];
  order.forEach((response) => {
    const cfg = _eventResponseConfig(response);
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'ctx-menu-item';
    const selected = responseState?.selected === response;
    btn.innerHTML = `<i class="bi ${selected ? 'bi-check-circle-fill' : cfg.icon}" style="color:${selected ? cfg.color : 'var(--text-2)'};"></i><span>${cfg.label}</span>`;
    btn.onclick = async (event) => {
      event.stopPropagation();
      _closeEventResponseMenu();
      try {
        await _sendEventResponse(message, response, root);
      } catch (err) {
        showToast('Response failed: ' + (err.message || 'Error'));
      }
    };
    menu.appendChild(btn);
  });
  document.body.appendChild(menu);
  const rect = anchor.getBoundingClientRect();
  const menuRect = menu.getBoundingClientRect();
  const left = Math.max(8, Math.min(rect.left + (rect.width - menuRect.width) / 2, window.innerWidth - menuRect.width - 8));
  let top = rect.bottom + 6;
  if (top + menuRect.height > window.innerHeight - 8) top = Math.max(8, rect.top - menuRect.height - 6);
  menu.style.left = `${left}px`;
  menu.style.top = `${top}px`;
  const close = (event) => {
    if (!menu.contains(event.target) && event.target !== anchor) {
      _closeEventResponseMenu();
      document.removeEventListener('mousedown', close);
    }
  };
  setTimeout(() => document.addEventListener('mousedown', close), 0);
}

function _normalizeEventResponses(ev = {}, message = null) {
  const order = ['going', 'maybe', 'not_going'];
  const source = Array.isArray(ev.responses) ? ev.responses : [];
  const byResponse = new Map(source.map((entry) => [String(entry?.response || '').trim().toLowerCase(), entry]));
  const responses = order.map((response) => {
    const entry = byResponse.get(response) || {};
    const responders = Array.isArray(entry.responders) ? entry.responders : [];
    return {
      response,
      responders,
      count: Number(entry.count ?? responders.length) || 0,
    };
  });
  const creator = message?.fromMe
    ? { jid: message.sender || '', name: 'You', phone: message.senderPhone || null }
    : {
      jid: message?.sender || '',
      name: message?.senderName || null,
      phone: message?.senderPhone || null,
      profilePicture: message?.senderProfilePicture || message?.profilePicture || null,
      profilePicUrl: message?.senderProfilePicture || message?.profilePicUrl || null,
    };
  if (creator.jid || creator.name) {
    const going = responses.find((entry) => entry.response === 'going');
    const creatorKey = String(creator.jid || creator.phone || creator.name || '').toLowerCase();
    const exists = (going?.responders || []).some((responder) => {
      const key = String(responder?.jid || responder?.phone || responder?.name || responder || '').toLowerCase();
      return key && creatorKey && key === creatorKey;
    });
    if (going && !exists) {
      going.responders = [creator, ...(going.responders || [])];
      going.count = Math.max(Number(going.count || 0), going.responders.length);
    }
  }
  const selected = responses.find((entry) => (entry.responders || []).some((responder) => {
    if (String(responder || '').toLowerCase() === 'you') return true;
    if (String(responder?.name || '').toLowerCase() === 'you') return true;
    return false;
  }))?.response || '';
  const totalResponses = Math.max(Number(ev.totalResponses ?? 0) || 0, responses.reduce((sum, entry) => sum + entry.count, 0));
  return { responses, selected, totalResponses };
}

async function _ensureEventResponsesLoaded(message, root, options = {}) {
  if (!message?.id || !state.activeSessionId || !(message.chatId || state.activeChatId) || !root?.isConnected) return;
  const key = _eventCacheKey(state.activeSessionId, message.chatId || state.activeChatId, message.id);
  if (!options.force && _eventResponsesCache.has(key)) {
    _buildEventCardInto(root, message.content || {}, message, _eventResponsesCache.get(key));
    return;
  }
  if (!options.force && root.dataset.eventLoading === '1') return;
  root.dataset.eventLoading = '1';
  try {
    const res = await apiFetch(`/api/chats/event-responses?sessionId=${encodeURIComponent(state.activeSessionId)}&chatId=${encodeURIComponent(message.chatId || state.activeChatId)}&eventMsgId=${encodeURIComponent(message.id)}`);
    const data = await res.json();
    if (!data.success) return;
    _eventResponsesCache.set(key, data.data);
    if (message.content && typeof message.content === 'object') {
      message.content.responses = data.data.responses || [];
      message.content.totalResponses = data.data.totalResponses || 0;
    }
    if (root.isConnected) _buildEventCardInto(root, message.content || {}, message, data.data);
  } catch {
  } finally {
    delete root.dataset.eventLoading;
  }
}

function _buildEventCard(ev, m) {
  const card = document.createElement('div');
  _buildEventCardInto(card, ev, m);
  queueMicrotask(() => _ensureEventResponsesLoaded(m, card));
  return card;
}

function _openEventDetailsModal(message, eventData = null, responseData = null) {
  const ev = eventData || message?.content || {};
  const responseState = _normalizeEventResponses(responseData ? { ...ev, responses: responseData.responses, totalResponses: responseData.totalResponses } : ev, message);
  const existing = document.getElementById('eventDetailsOverlay');
  if (existing) existing.remove();

  const overlay = document.createElement('div');
  overlay.id = 'eventDetailsOverlay';
  overlay.className = 'event-details-overlay';
  overlay.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,0.62);z-index:9000;display:flex;align-items:center;justify-content:center;';
  const card = document.createElement('div');
  card.className = 'overlay-card event-details-modal';
  card.style.cssText = 'width:560px;max-width:96vw;max-height:88vh;border-radius:10px;overflow:hidden;';

  const header = document.createElement('div');
  header.style.cssText = 'padding:14px 18px;border-bottom:1px solid var(--bg-3);display:flex;align-items:center;justify-content:space-between;';
  header.innerHTML = '<span style="font-size:15px;font-weight:600;color:var(--text-1);display:flex;align-items:center;gap:9px;"><i class="bi bi-calendar-event-fill" style="color:#00a884;"></i> Event details</span>';
  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.innerHTML = '<i class="bi bi-x-lg"></i>';
  closeBtn.style.cssText = 'background:none;border:none;color:var(--text-2);cursor:pointer;font-size:16px;padding:0;';
  closeBtn.onclick = () => overlay.remove();
  header.appendChild(closeBtn);
  card.appendChild(header);

  const body = document.createElement('div');
  body.style.cssText = 'padding:18px 22px;max-height:calc(88vh - 54px);overflow:auto;';
  const title = document.createElement('div');
  title.style.cssText = 'font-size:18px;font-weight:700;color:var(--text-1);margin-bottom:6px;';
  title.textContent = _publicMessageText(ev.name || message?.text || 'Event');
  body.appendChild(title);
  const timeRange = _formatEventTimeRange(ev.startTime, ev.endTime);
  const locationStr = ev.location?.name || ev.location?.address || '';
  [timeRange, locationStr, ev.joinLink ? (/\/voice\//i.test(ev.joinLink) ? 'WhatsApp voice call' : 'WhatsApp video call') : '']
    .filter(Boolean)
    .forEach((line) => {
      const row = document.createElement('div');
      row.style.cssText = 'font-size:13px;color:var(--text-2);margin-top:3px;';
      row.textContent = _publicMessageText(line);
      body.appendChild(row);
    });

  if (ev.joinLink) {
    const join = document.createElement('a');
    join.href = ev.joinLink;
    join.target = '_blank';
    join.rel = 'noopener';
    join.style.cssText = 'display:inline-flex;align-items:center;gap:7px;margin:14px 0 4px;color:#111b21;background:#00a884;border-radius:8px;padding:8px 12px;text-decoration:none;font-size:13px;font-weight:700;';
    join.innerHTML = '<i class="bi bi-camera-video-fill"></i><span>Join</span>';
    body.appendChild(join);
  }

  const responseTitle = document.createElement('div');
  responseTitle.style.cssText = 'font-size:13px;font-weight:700;color:var(--text-1);margin:18px 0 10px;';
  responseTitle.textContent = `${responseState.totalResponses} response${responseState.totalResponses === 1 ? '' : 's'}`;
  body.appendChild(responseTitle);

  responseState.responses.forEach((entry) => {
    const cfg = _eventResponseConfig(entry.response);
    const section = document.createElement('div');
    section.style.cssText = 'margin:16px 0 20px;';
    const top = document.createElement('div');
    top.style.cssText = 'display:flex;align-items:center;justify-content:space-between;margin-bottom:8px;';
    top.innerHTML = `<span style="display:flex;align-items:center;gap:7px;color:var(--text-1);font-size:14px;font-weight:700;"><i class="bi ${cfg.icon}" style="color:${cfg.color};"></i>${cfg.label}</span><span style="font-size:11px;color:#fff;background:${entry.count ? '#0b6b4a' : 'var(--bg-4)'};border-radius:999px;padding:2px 8px;">${entry.count}</span>`;
    section.appendChild(top);
    if (!(entry.responders || []).length) {
      const empty = document.createElement('div');
      empty.style.cssText = 'font-size:12px;color:var(--text-2);padding:4px 0;';
      empty.textContent = 'No responses';
      section.appendChild(empty);
    }
    (entry.responders || []).forEach((responder) => {
      const identity = _pollVoterIdentity(responder);
      const row = document.createElement('div');
      row.style.cssText = 'display:flex;align-items:center;gap:12px;margin-top:10px;';
      const avatar = document.createElement('div');
      avatar.style.cssText = 'width:40px;height:40px;border-radius:50%;background:var(--bg-3);display:flex;align-items:center;justify-content:center;font-size:13px;font-weight:700;color:var(--text-1);overflow:hidden;flex-shrink:0;';
      avatar.textContent = getInitial(identity.name || '?');
      if (typeof populateAvatarElement === 'function') {
        populateAvatarElement(avatar, {
          displayName: identity.name,
          pictureUrl: identity.pictureUrl,
          target: identity.target,
          type: 'preview',
        });
      }
      const label = document.createElement('div');
      label.style.cssText = 'min-width:0;';
      label.innerHTML = `<div style="font-size:13px;font-weight:600;color:var(--text-1);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;"></div><div style="font-size:12px;color:var(--text-2);">${cfg.label}</div>`;
      label.firstElementChild.textContent = identity.name || 'Unknown';
      row.appendChild(avatar);
      row.appendChild(label);
      section.appendChild(row);
    });
    body.appendChild(section);
  });

  if (_eventIsPast(ev)) {
    const note = document.createElement('div');
    note.style.cssText = 'font-size:12px;color:var(--text-2);border-top:1px solid var(--bg-3);padding-top:12px;';
    note.textContent = 'RSVP is not available for past events.';
    body.appendChild(note);
  }

  card.appendChild(body);
  overlay.appendChild(card);
  overlay.onclick = (event) => { if (event.target === overlay) overlay.remove(); };
  document.body.appendChild(overlay);
}

function _buildEventCardInto(card, ev, m, responseData = null) {
  const { name: title, startTime: startTs, endTime: endTs, description, location,
          joinLink, isCanceled, isScheduleCall } = ev || {};
  const locationStr = location?.name || location?.address || (typeof location === 'string' ? location : null);
  const responseState = _normalizeEventResponses(responseData ? { ...ev, responses: responseData.responses, totalResponses: responseData.totalResponses } : ev, m);
  const callLabel = joinLink
    ? (/\/voice\//i.test(joinLink) ? 'WhatsApp voice call' : 'WhatsApp video call')
    : (isScheduleCall ? 'WhatsApp call' : '');
  const rsvpClosed = _eventIsPast(ev);

  card.innerHTML = '';
  card.classList.add('wa-event-card');
  card.dataset.eventMessageId = m?.id || '';
  card.style.cssText = `width:min(335px, calc(100vw - 92px));max-width:100%;border-radius:6px;overflow:hidden;background:transparent;${isCanceled ? 'opacity:0.75;' : ''}`;

  if (isCanceled) {
    const banner = document.createElement('div');
    banner.style.cssText = 'background:#8a1f1f;padding:4px 14px;font-size:11px;font-weight:600;color:#fff;text-align:center;';
    banner.textContent = 'CANCELLED';
    card.appendChild(banner);
  }

  const inner = document.createElement('div');
  inner.style.cssText = 'display:flex;align-items:flex-start;gap:10px;padding:10px;background:rgba(0,0,0,0.22);border-radius:6px 6px 0 0;cursor:pointer;';
  inner.title = 'Event details';
  inner.onclick = (event) => {
    event.stopPropagation();
    _openEventDetailsModal(m, ev, responseData);
  };
  const left = document.createElement('div');
  left.style.cssText = 'display:flex;gap:10px;flex:1;min-width:0;';
  const icon = document.createElement('div');
  icon.style.cssText = 'width:42px;height:42px;border-radius:50%;background:rgba(134,150,160,0.2);display:flex;align-items:center;justify-content:center;flex-shrink:0;';
  icon.innerHTML = '<i class="bi bi-calendar3" style="font-size:22px;color:#00a884;"></i>';
  left.appendChild(icon);
  const info = document.createElement('div');
  info.style.cssText = 'flex:1;min-width:0;display:flex;flex-direction:column;gap:2px;padding-top:1px;';
  const titleEl = document.createElement('div');
  titleEl.style.cssText = `font-size:14px;font-weight:700;color:var(--text-1);line-height:1.25;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;${isCanceled ? 'text-decoration:line-through;' : ''}`;
  titleEl.textContent = _publicMessageText(title || 'Event');
  info.appendChild(titleEl);

  const metaRows = [];
  if (startTs) {
    const timeRange = _formatEventTimeRange(startTs, endTs);
    if (timeRange) metaRows.push(timeRange);
  }
  if (locationStr) metaRows.push(locationStr);
  if (callLabel) metaRows.push(callLabel);
  metaRows.forEach((value) => {
    const row = document.createElement('div');
    row.style.cssText = 'font-size:12px;color:var(--text-2);font-weight:600;line-height:1.35;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;';
    row.textContent = _publicMessageText(value);
    info.appendChild(row);
  });
  if (description) {
    const descEl = document.createElement('div');
    descEl.style.cssText = 'font-size:12px;color:var(--text-1);margin-top:2px;line-height:1.3;';
    descEl.textContent = _publicMessageText(description.slice(0, 120));
    info.appendChild(descEl);
  }

  const going = responseState.responses.find((entry) => entry.response === 'going') || { responders: [], count: 0 };
  const goingRow = document.createElement('div');
  goingRow.style.cssText = 'display:flex;align-items:center;gap:5px;margin-top:3px;min-height:18px;';
  const avatarStrip = document.createElement('span');
  avatarStrip.style.cssText = 'display:flex;align-items:center;';
  (going.responders || []).slice(0, 3).forEach((responder) => {
    const identity = _pollVoterIdentity(responder);
    const avatar = document.createElement('span');
    avatar.className = 'wa-poll-voter-avatar';
    avatar.textContent = getInitial(identity.name || '?');
    if (typeof populateAvatarElement === 'function') {
      populateAvatarElement(avatar, {
        displayName: identity.name,
        pictureUrl: identity.pictureUrl,
        target: identity.target,
        type: 'preview',
      });
    }
    avatarStrip.appendChild(avatar);
  });
  const goingText = document.createElement('span');
  goingText.style.cssText = 'font-size:12px;color:var(--text-2);';
  goingText.textContent = `${going.count || 0} going`;
  goingRow.appendChild(avatarStrip);
  goingRow.appendChild(goingText);
  info.appendChild(goingRow);
  left.appendChild(info);
  inner.appendChild(left);
  card.appendChild(inner);

  if (!(typeof isViewOnlyMagicLink === 'function' && isViewOnlyMagicLink())) {
    const actionBar = document.createElement('div');
    actionBar.style.cssText = 'display:flex;border-top:1px solid rgba(255,255,255,0.06);background:rgba(255,255,255,0.02);border-radius:0 0 6px 6px;';
    const respondBtn = document.createElement('button');
    respondBtn.type = 'button';
    respondBtn.dataset.eventRespond = m?.id || '';
    const canRespond = !isCanceled && !rsvpClosed;
    respondBtn.disabled = !canRespond;
    respondBtn.style.cssText = `flex:1;border:none;background:transparent;color:${canRespond ? '#00a884' : 'var(--text-2)'};font-size:13px;font-weight:700;padding:9px 10px;cursor:${canRespond ? 'pointer' : 'default'};display:flex;align-items:center;justify-content:center;gap:5px;`;
    respondBtn.innerHTML = canRespond ? '<span>Respond</span><i class="bi bi-chevron-down" style="font-size:11px;"></i>' : '<span>RSVP not available</span>';
    respondBtn.onclick = (event) => {
      event.stopPropagation();
      if (!canRespond) return;
      _openEventResponseMenu(respondBtn, m, card, responseState);
    };
    actionBar.appendChild(respondBtn);
    card.appendChild(actionBar);
  }
  return card;
}

// â”€â”€ Event Response (RSVP) card â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
function _buildEventResponseCard(content, m) {
  const { response, extraGuestCount } = content || {};
  const cfg = {
    going:     { label: 'Going',     icon: 'bi-check-circle-fill', color: '#00a884', bg: '#0a2318' },
    not_going: { label: 'Not going', icon: 'bi-x-circle-fill',     color: '#ef4444', bg: '#2a1212' },
    maybe:     { label: 'Maybe',     icon: 'bi-question-circle-fill', color: '#f59e0b', bg: '#2a2010' },
  };
  const c = cfg[response] || { label: 'RSVP', icon: 'bi-calendar-check', color: 'var(--text-2)', bg: 'var(--bg-3)' };

  const card = document.createElement('div');
  card.style.cssText = `min-width:180px;max-width:260px;border-radius:10px;overflow:hidden;background:${c.bg};border:1px solid ${c.color}44;padding:12px 14px;display:flex;align-items:center;gap:10px;`;

  card.innerHTML = `
    <i class="bi ${c.icon}" style="font-size:22px;color:${c.color};flex-shrink:0;"></i>
    <div>
      <div style="font-weight:700;font-size:14px;color:${c.color};">${c.label}</div>
      ${extraGuestCount > 0 ? `<div style="font-size:11px;color:var(--text-2);margin-top:2px;">+${extraGuestCount} guest${extraGuestCount !== 1 ? 's' : ''}</div>` : ''}
      <div style="font-size:11px;color:var(--text-2);margin-top:2px;">RSVP response</div>
    </div>
  `;
  return card;
}

function _parseAndBuildEventCard(rawText, m) {
  // Parse our event text into title, time, location, join link, and description.
  try {
    const lines = rawText.split('\n');
    let title = '', timeRange = '', location = '', joinLink = '', descLines = [];
    let inDesc = false;
    for (const line of lines) {
      const t = line.trim();
      if (!title && (t.startsWith('\uD83D\uDCC5') || t.startsWith('ðŸ“…'))) {
        title = t.replace(/^(?:\uD83D\uDCC5|ðŸ“…)\s*/, '').replace(/\*/g, '');
      } else if (t.startsWith('\uD83D\uDDD3') || t.startsWith('ðŸ—“')) {
        timeRange = t.replace(/^(?:\uD83D\uDDD3|ðŸ—“)\s*/, '');
      } else if (t.startsWith('\uD83D\uDCCD') || t.startsWith('ðŸ“')) {
        location = t.replace(/^(?:\uD83D\uDCCD|ðŸ“)\s*/, '');
      } else if (t.startsWith('\uD83D\uDD17') || t.startsWith('ðŸ”—')) {
        const urlMatch = t.match(/https?:\/\/\S+/);
        if (urlMatch) joinLink = urlMatch[0];
      } else if (!title && !timeRange) {
        // skip
      } else if (t === '') {
        inDesc = true;
      } else if (inDesc) {
        descLines.push(t);
      }
    }
    if (!title) return null;

    const card = document.createElement('div');
    card.style.cssText = 'min-width:220px;max-width:300px;border-radius:10px;overflow:hidden;background:#1a2d38;border:1px solid var(--bg-3);';

    const hdr = document.createElement('div');
    hdr.style.cssText = 'background:#00a884;padding:12px 14px;display:flex;align-items:center;gap:8px;';
    hdr.innerHTML = '<i class="bi bi-calendar-event-fill" style="font-size:18px;color:#fff;"></i>';
    const titleEl = document.createElement('div');
    titleEl.style.cssText = 'font-weight:700;color:#fff;font-size:14px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:1;';
    titleEl.textContent = _publicMessageText(title);
    hdr.appendChild(titleEl);
    card.appendChild(hdr);

    const body = document.createElement('div');
    body.style.cssText = 'padding:10px 14px;display:flex;flex-direction:column;gap:6px;';

    if (timeRange) {
      const dateRow = document.createElement('div');
      dateRow.style.cssText = 'display:flex;align-items:center;gap:6px;font-size:12px;color:var(--text-2);';
      dateRow.innerHTML = `<i class="bi bi-clock" style="flex-shrink:0;"></i><span>${escapeHtml(_publicMessageText(timeRange))}</span>`;
      body.appendChild(dateRow);
    }

    if (location) {
      const locRow = document.createElement('div');
      locRow.style.cssText = 'display:flex;align-items:center;gap:6px;font-size:12px;color:var(--text-2);';
      locRow.innerHTML = `<i class="bi bi-geo-alt" style="flex-shrink:0;"></i><span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(_publicMessageText(location))}</span>`;
      body.appendChild(locRow);
    }

    if (descLines.length) {
      const descEl = document.createElement('div');
      descEl.style.cssText = 'font-size:12px;color:var(--text-1);margin-top:2px;';
      descEl.textContent = _publicMessageText(descLines.join(' ').slice(0, 160));
      body.appendChild(descEl);
    }

    if (joinLink && !(typeof isPublicMagicLink === 'function' && isPublicMagicLink())) {
      const joinBtn = document.createElement('a');
      joinBtn.href = joinLink;
      joinBtn.target = '_blank';
      joinBtn.rel = 'noopener';
      joinBtn.style.cssText = 'display:flex;align-items:center;justify-content:center;gap:6px;padding:8px;background:#00a884;color:#fff;border-radius:8px;text-decoration:none;font-size:13px;font-weight:600;margin-top:4px;';
      joinBtn.innerHTML = '<i class="bi bi-camera-video-fill"></i> Join Call';
      body.appendChild(joinBtn);
    }

    card.appendChild(body);
    return card;
  } catch {
    return null;
  }
}

// â”€â”€ Event Attendance â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

// â”€â”€ Multi-select / Batch message actions â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
let _selectedMsgIds = new Set();
let _multiSelectActive = false;

function enterMultiSelectMode(firstMsgId) {
  _multiSelectActive = true;
  _selectedMsgIds = new Set(firstMsgId ? [firstMsgId] : []);
  _renderMultiSelectToolbar();
  _updateMessageSelectState();
}

function exitMultiSelectMode() {
  _multiSelectActive = false;
  _selectedMsgIds.clear();
  const toolbar = document.getElementById('multiSelectToolbar');
  if (toolbar) toolbar.remove();
  _updateMessageSelectState();
}

function _updateMessageSelectState() {
  document.querySelectorAll('.message-row[data-msg-id]').forEach(row => {
    const msgId = row.dataset.msgId;
    if (_multiSelectActive) {
      row.style.cursor = 'pointer';
      row.classList.toggle('msg-selected', _selectedMsgIds.has(msgId));
      if (!row.dataset.msListener) {
        row.dataset.msListener = '1';
        row.addEventListener('click', _onMsgSelectClick);
      }
    } else {
      row.style.cursor = '';
      row.classList.remove('msg-selected');
      delete row.dataset.msListener;
    }
  });
  const toolbar = document.getElementById('multiSelectToolbar');
  if (toolbar) {
    const count = _selectedMsgIds.size;
    const countEl = toolbar.querySelector('#_msCount');
    if (countEl) countEl.textContent = count + ' selected';
    toolbar.querySelectorAll('._msActionBtn').forEach(b => { b.disabled = count === 0; });
  }
}

function _onMsgSelectClick(e) {
  if (!_multiSelectActive) return;
  e.stopPropagation();
  const msgId = this.dataset.msgId;
  if (_selectedMsgIds.has(msgId)) _selectedMsgIds.delete(msgId);
  else _selectedMsgIds.add(msgId);
  _updateMessageSelectState();
}

function _renderMultiSelectToolbar() {
  let toolbar = document.getElementById('multiSelectToolbar');
  if (toolbar) toolbar.remove();
  toolbar = document.createElement('div');
  toolbar.id = 'multiSelectToolbar';
  toolbar.style.cssText = 'position:fixed;bottom:0;left:0;right:0;z-index:8800;background:var(--bg-1);border-top:1px solid var(--bg-3);display:flex;align-items:center;gap:0;padding:0;height:56px;';

  const cancelBtn = document.createElement('button');
  cancelBtn.type = 'button';
  cancelBtn.style.cssText = 'background:none;border:none;color:var(--text-2);font-size:20px;cursor:pointer;padding:0 16px;height:100%;display:flex;align-items:center;flex-shrink:0;';
  cancelBtn.innerHTML = '<i class="bi bi-x-lg"></i>';
  cancelBtn.onclick = exitMultiSelectMode;

  const countEl = document.createElement('span');
  countEl.id = '_msCount';
  countEl.style.cssText = 'flex:1;color:var(--text-1);font-size:14px;font-weight:500;';
  countEl.textContent = '0 selected';

  const actions = [
    { icon: 'bi-forward', label: 'Forward', action: _bulkForward },
    { icon: 'bi-star', label: 'Star', action: _bulkStar },
    { icon: 'bi-trash', label: 'Delete', action: _bulkDelete, danger: true },
  ];

  toolbar.appendChild(cancelBtn);
  toolbar.appendChild(countEl);

  actions.forEach(a => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = '_msActionBtn';
    btn.title = a.label;
    btn.style.cssText = `background:none;border:none;color:${a.danger ? '#ef4444' : '#8696a0'};font-size:20px;cursor:pointer;padding:0 16px;height:100%;display:flex;align-items:center;flex-shrink:0;`;
    btn.innerHTML = `<i class="bi ${a.icon}"></i>`;
    btn.onclick = a.action;
    toolbar.appendChild(btn);
  });

  // Attach inside chat area (above input bar)
  const chatContent = document.querySelector('.chat-content') || document.body;
  chatContent.style.position = 'relative';
  chatContent.appendChild(toolbar);
  _updateMessageSelectState();
}

async function _bulkDelete() {
  const ids = [..._selectedMsgIds];
  if (!ids.length) return;
  const confirmed = confirm(`Delete ${ids.length} message${ids.length > 1 ? 's' : ''}?`);
  if (!confirmed) return;
  for (const id of ids) {
    const msg = state.messages.find(m => m.id === id);
    if (!msg) continue;
    await apiFetch('/api/chats/messages/delete', {
      method: 'POST',
      body: JSON.stringify({ sessionId: state.activeSessionId, chatId: state.activeChatId, messageId: id, forEveryone: msg.fromMe }),
    }).catch(() => {});
  }
  exitMultiSelectMode();
  loadMessages();
}

async function _bulkForward() {
  const ids = [..._selectedMsgIds];
  if (!ids.length) return;
  const msgs = ids.map(id => state.messages.find(m => m.id === id)).filter(Boolean);
  if (!msgs.length) return;
  // Forward each message using the existing forward overlay (first one opens picker, rest forwarded to same target)
  if (msgs.length === 1) { openForwardOverlay(msgs[0]); return; }
  // Multi: pick target once, forward all
  const targetJid = prompt('Enter phone number or JID to forward ' + msgs.length + ' messages to:');
  if (!targetJid) return;
  const chatId = targetJid.includes('@') ? targetJid : targetJid + '@s.whatsapp.net';
  for (const msg of msgs) {
    const text = msg.text || msg.content || msg.caption || '';
    if (text) {
      await apiFetch('/api/send', {
        method: 'POST',
        body: JSON.stringify({ sessionId: state.activeSessionId, chatId, type: 'text', message: `[Fwd] ${text}` }),
      }).catch(() => {});
    }
  }
  showToast(`Forwarded ${msgs.length} messages`);
  exitMultiSelectMode();
}

function _bulkStar() {
  const ids = [..._selectedMsgIds];
  if (!ids.length) return;
  ids.forEach(id => {
    const msg = state.messages.find(m => m.id === id);
    if (msg) toggleStarMessage(msg);
  });
  showToast(`Starred ${ids.length} message${ids.length > 1 ? 's' : ''}`);
  exitMultiSelectMode();
}

function _getParticipantIdentity(participant = {}) {
  if (typeof getParticipantDisplayIdentity === 'function') {
    return getParticipantDisplayIdentity(participant);
  }
  const jid = participant.jid || participant.id || participant.lid || '';
  const isLid = jid.endsWith('@lid');
  const rawPhone = String(participant.phone || participant.pn || (!isLid ? jid : '')).replace(/@.*/, '').replace(/^\+/, '').replace(/\D/g, '');
  const name = rawPhone ? '+' + rawPhone : (isLid ? 'Member' : 'Unknown');
  return { jid, phone: rawPhone || '', name, label: name };
}

function _getSelectedMessages() {
  return [..._selectedMsgIds]
    .map((id) => state.messages.find((m) => m.id === id))
    .filter(Boolean);
}

function _setSelectionActionVisible(id, visible) {
  const el = document.getElementById(id);
  if (el) el.classList.toggle('d-none', !visible);
}

function _replySelectedMessage() {
  const [msg] = _getSelectedMessages();
  if (!msg) return;
  const textContent = msg.text || msg.content || msg.caption || '';
  state.replyToMessage = {
    id: msg.id,
    text: textContent,
    caption: msg.caption || '',
    fromMe: msg.fromMe,
    senderName: msg.senderName || null,
    type: msg.type,
    thumbnail: msg.thumbnail || null,
    mediaUrl: msg.mediaUrl || null,
    filename: msg.filename || null,
    content: msg.content || null,
  };
  updateReplyPreview();
  exitMultiSelectMode();
  document.getElementById('messageInput')?.focus();
}

async function _copySelectedMessages() {
  const text = _getSelectedMessages()
    .map((msg) => msg.text || msg.content || msg.caption || '')
    .filter(Boolean)
    .join('\n\n');
  if (!text) return;
  try {
    await navigator.clipboard.writeText(text);
    showToast('Copied');
  } catch {
    showToast('Copy failed');
  }
}

function _openSelectedMessageInfo() {
  const [msg] = _getSelectedMessages();
  if (!msg || !msg.fromMe) return;
  exitMultiSelectMode();
  openMessageInfoOverlay(msg);
}

function _syncHeaderSelectionBar() {
  const header = document.getElementById('chatHeader');
  const defaultBar = document.getElementById('chatHeaderDefault');
  const selectionBar = document.getElementById('chatSelectionBar');
  const countEl = document.getElementById('chatSelectionCount');
  const backBtn = document.getElementById('chatHeaderBack');
  const active = _multiSelectActive;
  const selected = _getSelectedMessages();
  const selectedTexts = selected.filter((msg) => !!(msg.text || msg.content || msg.caption));

  if (header) header.classList.toggle('selection-mode', active);
  if (defaultBar) defaultBar.classList.toggle('d-none', active);
  if (selectionBar) selectionBar.classList.toggle('d-none', !active);
  if (countEl) countEl.textContent = `${selected.length} selected`;

  if (backBtn) {
    if (active) {
      backBtn.classList.add('d-none');
    } else if (window.innerWidth <= 767 && state.activeChatId) {
      backBtn.classList.remove('d-none');
    }
  }

  _setSelectionActionVisible('btnSelectionReply', selected.length === 1);
  _setSelectionActionVisible('btnSelectionCopy', selectedTexts.length > 0);
  _setSelectionActionVisible('btnSelectionInfo', selected.length === 1 && !!selected[0]?.fromMe);
  _setSelectionActionVisible('btnSelectionForward', selected.length > 0);
  _setSelectionActionVisible('btnSelectionStar', selected.length > 0);
  _setSelectionActionVisible('btnSelectionDelete', selected.length > 0);

  const bind = (id, fn) => {
    const el = document.getElementById(id);
    if (el) el.onclick = fn;
  };
  bind('btnClearMessageSelection', exitMultiSelectMode);
  bind('btnSelectionReply', _replySelectedMessage);
  bind('btnSelectionCopy', _copySelectedMessages);
  bind('btnSelectionInfo', _openSelectedMessageInfo);
  bind('btnSelectionForward', _bulkForward);
  bind('btnSelectionStar', _bulkStar);
  bind('btnSelectionDelete', _bulkDelete);
}

function enterMultiSelectMode(firstMsgId) {
  _multiSelectActive = true;
  _selectedMsgIds = new Set(firstMsgId ? [firstMsgId] : []);
  _syncHeaderSelectionBar();
  _updateMessageSelectState();
}

function exitMultiSelectMode() {
  _multiSelectActive = false;
  _selectedMsgIds.clear();
  document.getElementById('multiSelectToolbar')?.remove();
  _syncHeaderSelectionBar();
  _updateMessageSelectState();
}

function _renderMultiSelectToolbar() {
  document.getElementById('multiSelectToolbar')?.remove();
  _syncHeaderSelectionBar();
}
function _updateMessageSelectState() {
  document.querySelectorAll('.message-row[data-msg-id]').forEach((row) => {
    const msgId = row.dataset.msgId;
    if (_multiSelectActive) {
      row.style.cursor = 'pointer';
      row.classList.toggle('msg-selected', _selectedMsgIds.has(msgId));
      if (!row.dataset.msListener) {
        row.dataset.msListener = '1';
        row.addEventListener('click', _onMsgSelectClick);
      }
    } else {
      row.style.cursor = '';
      row.classList.remove('msg-selected');
      delete row.dataset.msListener;
    }
  });
  _syncHeaderSelectionBar();
}
