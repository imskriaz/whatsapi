const { getContentType, normalizeMessageContent } = require('@whiskeysockets/baileys');
const Access = require('../core/access');

function extensionFromMimeType(mimeType = '') {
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

function sanitizeDownloadFilename(filename, fallbackBase = 'media', mimeType = '') {
  const cleaned = String(filename || '')
    .replace(/[\\/:*?"<>|]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\.+$/, '');
  if (cleaned && !/\.enc$/i.test(cleaned)) return cleaned;
  const extension = extensionFromMimeType(mimeType);
  return extension ? `${fallbackBase}.${extension}` : fallbackBase;
}

function inferMediaDownloadMeta(rawMessage) {
  const normalizedMessage = normalizeMessageContent(rawMessage?.message) || rawMessage?.message || {};
  const contentType = getContentType(normalizedMessage) || '';
  const content = contentType ? normalizedMessage[contentType] : null;
  const nestedDocument = content?.message?.documentMessage || normalizedMessage?.documentMessage || null;
  const nestedImage = content?.message?.imageMessage || normalizedMessage?.imageMessage || null;
  const nestedVideo = content?.message?.videoMessage || normalizedMessage?.videoMessage || null;
  const nestedAudio = content?.message?.audioMessage || normalizedMessage?.audioMessage || null;
  const mimeType = String(
    content?.mimetype
    || nestedDocument?.mimetype
    || nestedImage?.mimetype
    || nestedVideo?.mimetype
    || nestedAudio?.mimetype
    || 'application/octet-stream'
  );
  const fallbackBase =
    (contentType === 'documentMessage' || nestedDocument) ? 'document'
      : (contentType === 'imageMessage' || nestedImage) ? 'image'
      : (contentType === 'videoMessage' || nestedVideo) ? 'video'
      : (contentType === 'audioMessage' || nestedAudio) ? ((content?.ptt || nestedAudio?.ptt) ? 'voice-note' : 'audio')
      : 'media';
  const filename = sanitizeDownloadFilename(
    content?.fileName
      || content?.filename
      || content?.title
      || nestedDocument?.fileName
      || nestedDocument?.filename
      || nestedDocument?.title
      || nestedImage?.fileName
      || nestedImage?.filename
      || nestedImage?.title
      || nestedVideo?.fileName
      || nestedVideo?.filename
      || nestedVideo?.title
      || nestedAudio?.fileName
      || nestedAudio?.filename
      || nestedAudio?.title,
    fallbackBase,
    mimeType
  );
  return { mimeType, filename };
}

function mediaContentFromRaw(rawMessage) {
  const normalizedMessage = normalizeMessageContent(rawMessage?.message) || rawMessage?.message || {};
  const contentType = getContentType(normalizedMessage) || '';
  const content = contentType ? normalizedMessage[contentType] : null;
  return { contentType, content };
}

function bufferFromMediaBytes(value) {
  if (!value) return null;
  if (Buffer.isBuffer(value)) return value;
  if (value instanceof Uint8Array) return Buffer.from(value);
  if (Array.isArray(value)) return Buffer.from(value);
  if (typeof value === 'string') {
    const raw = value.includes(',') && /^data:/i.test(value) ? value.slice(value.indexOf(',') + 1) : value;
    try {
      const buffer = Buffer.from(raw, 'base64');
      return buffer.length ? buffer : null;
    } catch {
      return null;
    }
  }
  if (value && typeof value === 'object' && value.type === 'Buffer') {
    return bufferFromMediaBytes(value.data);
  }
  return null;
}

function inlineMediaPreview(rawMessage) {
  const { contentType, content } = mediaContentFromRaw(rawMessage);
  if (!content || typeof content !== 'object') return null;
  const jpeg = bufferFromMediaBytes(content.jpegThumbnail || content.thumbnail);
  if (jpeg) {
    return {
      contentType,
      buffer: jpeg,
      mimeType: 'image/jpeg',
      filename: sanitizeDownloadFilename(null, 'preview', 'image/jpeg'),
    };
  }
  const png = bufferFromMediaBytes(content.pngThumbnail);
  if (png) {
    return {
      contentType,
      buffer: png,
      mimeType: 'image/png',
      filename: sanitizeDownloadFilename(null, 'preview', 'image/png'),
    };
  }
  return null;
}

function isMediaDownloadMissingKey(rawMessage) {
  const { content } = mediaContentFromRaw(rawMessage);
  if (!content || typeof content !== 'object') return false;
  const hasDownloadPointer = !!(content.url || content.directPath || content.thumbnailDirectPath);
  return hasDownloadPointer && !content.mediaKey;
}

module.exports = function registerMessageRoutes(router, deps) {
  const {
    getSessionInfoOrDeny,
    getSessionRuntimeOrDeny,
    getRawMessageOrDeny,
    requestValue,
    trimText,
    jsonError,
    sendRouteError,
    ensureSessionReady,
    readModel,
    parseBoolean,
    bulkJobs,
    trimBulkJobs,
    touchBulkJob,
    bulkJobOutput,
    hasWhatsappCapability,
    getDb,
    normalizeResolvedMessageKey,
    normalizeMessageAction,
    deleteMessageRoute,
    sendChatRoute,
    sendStatusRoute,
    startBulkSendRoute,
    abortBulkJobRoute,
  } = deps;

  function readRouteStatus(error) {
    const message = String(error?.message || '');
    if (/access denied/i.test(message)) return 403;
    if (/session data not found|session not found|not found/i.test(message)) return 404;
    return 500;
  }

  function hasStructuredEditPayload(req) {
    const editType = trimText(requestValue(req, 'editType', 'contentType', 'messageType', 'targetType')).replace(/[\s_-]+/g, '').toLowerCase();
    if (['poll', 'event'].includes(editType)) return true;
    if (Array.isArray(req.body?.options) && req.body.options.length) return true;
    if (trimText(requestValue(req, 'question', 'name', 'title', 'startDate', 'startTime'))) return true;
    return false;
  }

  function sendMessageList(req, res) {
    const sessionInfo = getSessionInfoOrDeny(req, res, 'viewer', 'read_messages');
    if (!sessionInfo) return;
    const chatId = trimText(requestValue(req, 'chatId', 'jid'));
    if (!chatId) return jsonError(res, 400, 'chatId is required');
    try {
      const data = readModel.listMessages({
        sessionId: sessionInfo.sessionId,
        user: req.authUser,
        chatId,
        limit: Math.min(Math.max(parseInt(requestValue(req, 'limit'), 10) || 50, 1), 500),
        cursor: requestValue(req, 'cursor') || null,
      });
      res.json({ success: true, data });
    } catch (error) {
      jsonError(res, readRouteStatus(error), error.message);
    }
  }

  async function requestMessageHistorySync(req, res) {
    const scoped = getSessionRuntimeOrDeny(req, res, 'viewer', 'read_messages');
    if (!scoped) return;
    const chatId = trimText(requestValue(req, 'chatId', 'jid'));
    if (!chatId) return jsonError(res, 400, 'chatId is required');
    try {
      await ensureSessionReady(scoped.session, { timeoutMs: 20000 });
    } catch (error) {
      return sendRouteError(res, error);
    }

    const oldestMessage = req.body?.oldestMessage || req.body?.oldestMsgKey || req.body?.key || {};
    const explicitKey = normalizeResolvedMessageKey(oldestMessage?.key || oldestMessage) || {};
    const oldestMsgKey = {
      ...explicitKey,
      id: explicitKey.id || trimText(oldestMessage?.id || oldestMessage?.messageId || requestValue(req, 'messageId', 'oldestMessageId')),
      remoteJid: explicitKey.remoteJid || chatId,
    };
    if (!Object.prototype.hasOwnProperty.call(oldestMsgKey, 'fromMe')) {
      oldestMsgKey.fromMe = !!oldestMessage?.fromMe;
    }
    const participant = explicitKey.participant || trimText(oldestMessage?.sender || oldestMessage?.participant || oldestMessage?.key?.participant);
    if (participant) oldestMsgKey.participant = participant;

    let oldestMsgTimestamp = Number(
      requestValue(req, 'oldestMessageTimestamp', 'oldestMsgTimestamp')
      || oldestMessage?.messageTimestamp
      || oldestMessage?.timestamp
      || 0
    );
    if (Number.isFinite(oldestMsgTimestamp) && oldestMsgTimestamp > 0 && oldestMsgTimestamp < 1e12) {
      oldestMsgTimestamp = Math.floor(oldestMsgTimestamp * 1000);
    }
    if (!oldestMsgKey.id) return jsonError(res, 400, 'oldest message id is required');
    if (!Number.isFinite(oldestMsgTimestamp) || oldestMsgTimestamp <= 0) {
      return jsonError(res, 400, 'oldestMessageTimestamp is required');
    }

    const count = Math.min(Math.max(parseInt(requestValue(req, 'count', 'limit'), 10) || 50, 1), 500);
    try {
      const syncId = await scoped.session.fetchMessageHistory(count, oldestMsgKey, oldestMsgTimestamp);
      res.json({
        success: true,
        message: 'Message history fetch requested',
        data: { count, syncId: syncId || null, oldestMsgKey, oldestMsgTimestamp },
      });
    } catch (error) {
      sendRouteError(res, error, 'Failed to request message history');
    }
  }

  async function runMessageAction(req, res, actionOverride = '') {
    const action = normalizeMessageAction(actionOverride || requestValue(req, 'action', 'type', 'name'));
    const capability = action === 'delete' ? 'delete_messages' : action === 'forward' ? 'forward_messages' : 'send_messages';
    const scoped = getRawMessageOrDeny(req, res, 'participant', capability);
    if (!scoped) return;
    if (!action) return jsonError(res, 400, 'Unsupported message action');

    try {
      await ensureSessionReady(scoped.session, { timeoutMs: 20000 });
      let data = {};
      let message = 'Message action completed';
      const resolvedChatId = scoped.chatId || scoped.rawMessage.key.remoteJid;

      if (action === 'react') {
        data = await scoped.session.reactToMessage(resolvedChatId, scoped.rawMessage.key, String(requestValue(req, 'emoji') || ''));
        message = 'Reaction updated';
      } else if (action === 'star') {
        const star = parseBoolean(requestValue(req, 'star', 'value', 'enabled'));
        await scoped.session.starMessage(resolvedChatId, scoped.messageId, !!scoped.rawMessage?.key?.fromMe, star);
        data = { messageId: scoped.messageId, star };
        message = star ? 'Message starred' : 'Message unstarred';
      } else if (action === 'delete') {
        const deleteForEveryone = parseBoolean(requestValue(req, 'deleteForEveryone', 'forEveryone', 'value', 'enabled'));
        data = await scoped.session.deleteMessage(resolvedChatId, scoped.rawMessage.key, scoped.rawMessage.messageTimestamp, deleteForEveryone);
        message = 'Message deleted';
      } else if (action === 'edit') {
        const newText = trimText(requestValue(req, 'newText', 'text', 'message'));
        if (!newText) return jsonError(res, 400, 'newText is required');
        data = await scoped.session.editMessage(resolvedChatId, scoped.rawMessage.key, newText);
        message = 'Message edited';
      } else if (action === 'forward') {
        const toChatId = trimText(requestValue(req, 'toChatId', 'chatId'));
        if (!toChatId) return jsonError(res, 400, 'toChatId is required');
        data = await scoped.session.forwardMessage(toChatId, scoped.rawMessage);
        message = 'Message forwarded';
      } else if (action === 'eventResponse') {
        const response = trimText(requestValue(req, 'response', 'value', 'rsvp'));
        const extraGuestCount = Number(requestValue(req, 'extraGuestCount', 'guests') || 0);
        if (!response) return jsonError(res, 400, 'response is required');
        data = await scoped.session.respondToEvent(resolvedChatId, scoped.rawMessage, response, extraGuestCount);
        message = 'Event response sent';
      } else if (action === 'pollVote') {
        const selectedOptions = Array.isArray(req.body?.selectedOptions) ? req.body.selectedOptions : [];
        data = await scoped.session.voteInPoll(resolvedChatId, scoped.rawMessage, selectedOptions);
        message = 'Poll vote sent';
      }

      return res.json({ success: true, message, data });
    } catch (error) {
      return sendRouteError(res, error);
    }
  }

  router.post('/chats/messages', sendMessageList);
  router.post('/chats/messages/sync-history', requestMessageHistorySync);

  router.post('/chats/messages/media', (req, res) => {
    const sessionInfo = getSessionInfoOrDeny(req, res, 'viewer', 'read_messages');
    if (!sessionInfo) return;
    const chatId = String(req.body?.chatId || '').trim();
    if (!chatId) return jsonError(res, 400, 'chatId is required');
    try {
      const data = readModel.listMediaMessages({
        sessionId: sessionInfo.sessionId,
        user: req.authUser,
        chatId,
        limit: Math.min(Math.max(parseInt(req.body?.limit, 10) || 30, 1), 100),
        cursor: req.body?.cursor || null,
      });
      res.json({ success: true, data });
    } catch (error) {
      jsonError(res, readRouteStatus(error), error.message);
    }
  });

  router.post('/chats/messages/download-media', async (req, res) => {
    const scoped = getRawMessageOrDeny(req, res, 'viewer', 'read_messages');
    if (!scoped) return;
    if (req.authUser?.magicMode && Access.normalizeMagicLinkRole(req.authUser.role) === 'public') {
      return jsonError(res, 403, 'Media is hidden for public links');
    }

    try {
      if (isMediaDownloadMissingKey(scoped.rawMessage)) {
        const preview = inlineMediaPreview(scoped.rawMessage);
        if (preview?.buffer?.length) {
          const url = `data:${preview.mimeType};base64,${preview.buffer.toString('base64')}`;
          return res.json({
            success: true,
            data: {
              url,
              mimeType: preview.mimeType,
              filename: preview.filename,
              size: preview.buffer.length,
              previewOnly: true,
              reason: 'media_key_unavailable',
            },
          });
        }
        return jsonError(res, 422, 'Media key is unavailable for this message');
      }
      const buffer = await scoped.session.downloadMedia(scoped.rawMessage);
      const { mimeType, filename } = inferMediaDownloadMeta(scoped.rawMessage);
      // Base64 inflates by ~1.33x and res.json builds ANOTHER copy — a large
      // video used to allocate ~2.7x its size per request and block the event
      // loop during serialization. Cap it so concurrent downloads cannot OOM
      // the process; clients fetch oversized media through other means.
      const MAX_INLINE_MEDIA_BYTES = 25 * 1024 * 1024;
      if (buffer.length > MAX_INLINE_MEDIA_BYTES) {
        return jsonError(res, 413, `Media too large for inline download (${buffer.length} bytes; limit ${MAX_INLINE_MEDIA_BYTES})`);
      }
      const url = `data:${mimeType};base64,${buffer.toString('base64')}`;
      res.json({ success: true, data: { url, mimeType, filename, size: buffer.length } });
    } catch (error) {
      jsonError(res, 500, error.message);
    }
  });

  router.post('/chats/messages/info', (req, res) => {
    const scoped = getRawMessageOrDeny(req, res, 'viewer', 'read_messages');
    if (!scoped) return;

    const status = scoped.rawMessage?.status || null;
    const timestamp = Number(scoped.rawMessage?.messageTimestamp || 0) || Math.floor(Date.now() / 1000);
    res.json({
      success: true,
      data: {
        timestamp,
        status,
        receipts: [],
      },
    });
  });

  router.post('/send', async (req, res) => {
    await sendChatRoute(req, res);
  });

  router.post('/status/send', async (req, res) => {
    await sendStatusRoute(req, res);
  });

  router.post('/bulk/send', async (req, res) => {
    await startBulkSendRoute(req, res);
  });

  router.post('/bulk/abort', async (req, res) => {
    await abortBulkJobRoute(req, res);
  });

  router.get('/chats/bulk-status/:jobId', (req, res) => {
    trimBulkJobs();
    const job = bulkJobs.get(String(req.params.jobId || '').trim());
    if (!job) return jsonError(res, 404, 'Bulk job not found');
    if (!hasWhatsappCapability(getDb(), req.authUser, job.sessionId, 'broadcast', 'participant')) {
      return jsonError(res, 403, 'Session capability denied');
    }
    touchBulkJob(job);
    res.json({ success: true, data: bulkJobOutput(job) });
  });

  router.post('/chats/bulk-jobs', (req, res) => {
    const sessionInfo = getSessionInfoOrDeny(req, res, 'participant', 'broadcast');
    if (!sessionInfo) return;
    trimBulkJobs();
    const jobs = [...bulkJobs.values()]
      .filter((job) => job.sessionId === sessionInfo.sessionId)
      .sort((a, b) => Number(b.updatedAt || b.createdAt || 0) - Number(a.updatedAt || a.createdAt || 0))
      .map((job) => bulkJobOutput(job));
    res.json({ success: true, data: { jobs } });
  });

  router.post('/chats/react', async (req, res) => {
    await runMessageAction(req, res, 'react');
  });

  router.post('/chats/star', async (req, res) => {
    await runMessageAction(req, res, 'star');
  });

  router.post('/chats/delete-message', async (req, res) => {
    await deleteMessageRoute(req, res);
  });

  router.post('/chats/messages/delete', async (req, res) => {
    req.body = {
      ...(req.body || {}),
      deleteForEveryone: req.body?.deleteForEveryone ?? req.body?.forEveryone,
    };
    await deleteMessageRoute(req, res);
  });

  router.post('/messages/action', async (req, res) => {
    await runMessageAction(req, res);
  });

  router.post('/messages/edit', async (req, res) => {
    if (hasStructuredEditPayload(req)) {
      req.body = { ...(req.body || {}), type: 'edit' };
      await sendChatRoute(req, res, 'edit');
      return;
    }
    await runMessageAction(req, res, 'edit');
  });

  router.post('/chats/forward', async (req, res) => {
    await runMessageAction(req, res, 'forward');
  });

  router.post('/chats/send-poll-vote', async (req, res) => {
    req.body = {
      ...(req.body || {}),
      messageId: req.body?.messageId || req.body?.pollMsgId,
    };
    await runMessageAction(req, res, 'pollVote');
  });

  router.get('/chats/poll-results', (req, res) => {
    const sessionInfo = getSessionInfoOrDeny(req, res, 'viewer', 'read_messages');
    if (!sessionInfo) return;

    const chatId = trimText(requestValue(req, 'chatId', 'jid'));
    const messageId = trimText(requestValue(req, 'pollMsgId', 'messageId'));
    if (!messageId) return jsonError(res, 400, 'pollMsgId is required');

    try {
      const data = readModel.getPollResults({
        sessionId: sessionInfo.sessionId,
        user: req.authUser,
        chatId,
        messageId,
      });
      if (!data) return jsonError(res, 404, 'Poll not found');
      res.json({ success: true, data });
    } catch (error) {
      const status = /access denied/i.test(error.message) ? 403 : (/session data not found|session not found/i.test(error.message) ? 404 : 500);
      jsonError(res, status, error.message);
    }
  });

  router.get('/chats/event-responses', (req, res) => {
    const sessionInfo = getSessionInfoOrDeny(req, res, 'viewer', 'read_messages');
    if (!sessionInfo) return;

    const chatId = trimText(requestValue(req, 'chatId', 'jid'));
    const messageId = trimText(requestValue(req, 'eventMsgId', 'messageId'));
    if (!messageId) return jsonError(res, 400, 'eventMsgId is required');

    try {
      const data = readModel.getEventResponses({
        sessionId: sessionInfo.sessionId,
        user: req.authUser,
        chatId,
        messageId,
      });
      if (!data) return jsonError(res, 404, 'Event not found');
      res.json({ success: true, data });
    } catch (error) {
      sendRouteError(res, error);
    }
  });
};
