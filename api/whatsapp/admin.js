module.exports = function registerAdminRoutes(router, deps) {
  const {
    ADMIN_RECOVERY_ACTIONS,
    ADMIN_DEBUG_ACTIONS,
    getAdminSessionRuntimeOrDeny,
    normalizeAdminRecoveryAction,
    normalizeAdminDebugAction,
    requestValue,
    trimText,
    jsonError,
    sendRouteError,
    ensureSessionReady,
    getRawMessageReference,
    resolveMessageKeyInput,
    resolveRawMessageInput,
    normalizeResolvedMessageKey,
    timestampFromRawMessage,
    resolveMessageKeyList,
    normalizeContactJid,
    normalizeStringList,
    normalizeReceiptType,
    parseBoolean,
    APP_STATE_COLLECTIONS,
    DIRTY_BIT_TYPES,
    APP_PATCH_TYPES,
    normalizeJidListInput,
    hasOwn,
    decodeBase64Buffer,
    globalDb,
  } = deps;

  async function ensureLiveSession(scoped, timeoutMs = 20000) {
    await ensureSessionReady(scoped?.session, { timeoutMs });
  }

  router.post('/admin/recovery', async (req, res) => {
    const action = normalizeAdminRecoveryAction(requestValue(req, 'action', 'tool', 'name'));
    if (!action || !ADMIN_RECOVERY_ACTIONS.has(action)) {
      return jsonError(res, 400, 'Unsupported admin recovery action');
    }

    const scoped = getAdminSessionRuntimeOrDeny(req, res);
    if (!scoped) return;

    try {
      await ensureLiveSession(scoped, 30000);
      let data = {};
      let message = 'Admin recovery action completed';

      if (action === 'fetchMessageHistory') {
        const count = Math.min(Math.max(parseInt(requestValue(req, 'count'), 10) || 50, 1), 500);
        const fallbackRef = {
          chatId: requestValue(req, 'chatId', 'jid'),
          messageId: requestValue(req, 'messageId', 'oldestMessageId'),
        };
        const rawMessage = getRawMessageReference(scoped, req, req.body?.oldestMessage || req.body?.oldestMsgKey || req.body?.key, fallbackRef);
        const oldestMsgKey = resolveMessageKeyInput(scoped, req, req.body?.oldestMessage || req.body?.oldestMsgKey || req.body?.key, fallbackRef);
        const requestedTimestamp = requestValue(req, 'oldestMessageTimestamp', 'oldestMsgTimestamp');
        let oldestMsgTimestamp = trimText(requestedTimestamp) ? Number(requestedTimestamp) : timestampFromRawMessage(rawMessage);
        if (Number.isFinite(oldestMsgTimestamp) && oldestMsgTimestamp > 0 && oldestMsgTimestamp < 1e12) {
          oldestMsgTimestamp = Math.floor(oldestMsgTimestamp * 1000);
        }
        if (!oldestMsgKey) return jsonError(res, 400, 'A valid oldest message key or chatId/messageId reference is required');
        if (!Number.isFinite(oldestMsgTimestamp) || oldestMsgTimestamp <= 0) return jsonError(res, 400, 'oldestMessageTimestamp is required');
        const syncId = await scoped.session.fetchMessageHistory(count, oldestMsgKey, oldestMsgTimestamp);
        data = { action, count, syncId: syncId || null, oldestMsgKey, oldestMsgTimestamp };
        message = 'Message history fetch requested';
      } else if (action === 'requestPlaceholderResend') {
        const fallbackRef = {
          chatId: requestValue(req, 'chatId', 'jid'),
          messageId: requestValue(req, 'messageId'),
        };
        const messageKey = resolveMessageKeyInput(scoped, req, req.body?.message || req.body?.key, fallbackRef);
        if (!messageKey) return jsonError(res, 400, 'A valid message key or chatId/messageId reference is required');
        const requestId = await scoped.session.requestPlaceholderResend(messageKey);
        data = { action, messageKey, requestId: requestId || null };
        message = 'Placeholder resend requested';
      } else if (action === 'updateMediaMessage') {
        const fallbackRef = {
          chatId: requestValue(req, 'chatId', 'jid'),
          messageId: requestValue(req, 'messageId'),
        };
        const rawMessage = resolveRawMessageInput(scoped, req, req.body?.message || req.body?.rawMessage, fallbackRef);
        if (!rawMessage?.key?.id || !rawMessage?.message) return jsonError(res, 400, 'A valid raw message or chatId/messageId reference is required');
        const refreshed = await scoped.session.reuploadMediaMessage(rawMessage);
        data = { action, messageKey: normalizeResolvedMessageKey(refreshed?.key || rawMessage.key) };
        message = 'Media message refreshed';
      } else if (action === 'readMessages') {
        let keys = resolveMessageKeyList(scoped, req, req.body?.keys || req.body?.messages);
        if (!keys.length) {
          const fallbackRef = {
            chatId: requestValue(req, 'chatId', 'jid'),
            messageId: requestValue(req, 'messageId'),
          };
          const single = resolveMessageKeyInput(scoped, req, req.body?.message || req.body?.key, fallbackRef);
          if (single) keys = [single];
        }
        if (!keys.length) return jsonError(res, 400, 'At least one valid message key is required');
        const result = await scoped.session.readMessages(keys);
        data = { action, ...result, keys };
        message = 'Messages marked as read';
      } else if (action === 'sendReceipt') {
        const jid = normalizeContactJid(requestValue(req, 'jid', 'chatId'));
        const participant = normalizeContactJid(requestValue(req, 'participant', 'participantJid'));
        const messageIds = normalizeStringList(requestValue(req, 'messageIds'));
        if (!jid) return jsonError(res, 400, 'jid is required');
        if (!messageIds.length) {
          const singleMessageId = trimText(requestValue(req, 'messageId'));
          if (singleMessageId) messageIds.push(singleMessageId);
        }
        if (!messageIds.length) return jsonError(res, 400, 'messageIds must contain at least one entry');
        const receiptType = normalizeReceiptType(requestValue(req, 'receiptType'));
        if (!receiptType) return jsonError(res, 400, 'Unsupported receiptType');
        const result = await scoped.session.sendReceipt(jid, participant || undefined, messageIds, receiptType);
        data = { action, ...result };
        message = 'Receipt sent';
      } else if (action === 'sendReceipts') {
        let keys = resolveMessageKeyList(scoped, req, req.body?.keys || req.body?.messages);
        if (!keys.length) {
          const fallbackRef = {
            chatId: requestValue(req, 'chatId', 'jid'),
            messageId: requestValue(req, 'messageId'),
          };
          const single = resolveMessageKeyInput(scoped, req, req.body?.message || req.body?.key, fallbackRef);
          if (single) keys = [single];
        }
        if (!keys.length) return jsonError(res, 400, 'At least one valid message key is required');
        const receiptType = normalizeReceiptType(requestValue(req, 'receiptType'));
        if (!receiptType) return jsonError(res, 400, 'Unsupported receiptType');
        const result = await scoped.session.sendReceipts(keys, receiptType);
        data = { action, ...result, keys };
        message = 'Receipts sent';
      } else if (action === 'refreshMediaConn') {
        const mediaConn = await scoped.session.refreshMediaConn(parseBoolean(requestValue(req, 'forceGet', 'force')));
        data = { action, mediaConn };
        message = 'Media connection refreshed';
      } else if (action === 'resyncAppState') {
        const collections = [...new Set(normalizeStringList(requestValue(req, 'collections')).filter((item) => APP_STATE_COLLECTIONS.has(item)))];
        if (!collections.length) return jsonError(res, 400, 'collections must contain at least one supported app-state collection');
        const result = await scoped.session.resyncAppState(collections, parseBoolean(requestValue(req, 'isInitialSync', 'initialSync')));
        data = { action, ...result };
        message = 'App state resync requested';
      } else if (action === 'cleanDirtyBits') {
        const dirtyType = trimText(requestValue(req, 'dirtyType'));
        if (!DIRTY_BIT_TYPES.has(dirtyType)) return jsonError(res, 400, 'dirtyType must be account_sync or groups');
        const rawTimestamp = requestValue(req, 'fromTimestamp');
        const trimmedTimestamp = trimText(rawTimestamp);
        const fromTimestamp = trimmedTimestamp ? (Number.isFinite(Number(trimmedTimestamp)) ? Number(trimmedTimestamp) : trimmedTimestamp) : undefined;
        const result = await scoped.session.cleanDirtyBits(dirtyType, fromTimestamp);
        data = { action, ...result };
        message = 'Dirty bits cleaned';
      } else if (action === 'appPatch') {
        const patch = req.body?.patch && typeof req.body.patch === 'object' ? req.body.patch : null;
        if (!patch) return jsonError(res, 400, 'patch is required');
        if (!APP_PATCH_TYPES.has(trimText(patch.type))) return jsonError(res, 400, 'Unsupported patch type');
        if (!Array.isArray(patch.index) || !patch.index.length) return jsonError(res, 400, 'patch.index must contain at least one entry');
        if (patch.operation == null) return jsonError(res, 400, 'patch.operation is required');
        if (patch.apiVersion == null) return jsonError(res, 400, 'patch.apiVersion is required');
        if (!patch.syncAction || typeof patch.syncAction !== 'object') return jsonError(res, 400, 'patch.syncAction is required');
        const result = await scoped.session.appPatch(patch);
        data = { action, ...result };
        message = 'App patch applied';
      }

      globalDb.logAction(req.authUser?.id || null, req.authUser?.username || null, 'whatsapp_admin_recovery', {
        sessionId: scoped.sessionInfo.sessionId,
        action,
      }, req);
      return res.json({ success: true, message, data });
    } catch (error) {
      return sendRouteError(res, error);
    }
  });

  router.post('/admin/debug', async (req, res) => {
    const action = normalizeAdminDebugAction(requestValue(req, 'action', 'tool', 'name'));
    if (!action || !ADMIN_DEBUG_ACTIONS.has(action)) {
      return jsonError(res, 400, 'Unsupported admin debug action');
    }

    const scoped = getAdminSessionRuntimeOrDeny(req, res);
    if (!scoped) return;

    try {
      await ensureLiveSession(scoped, 30000);
      let data = {};
      let message = 'Admin debug action completed';

      if (action === 'relayMessage') {
        const jid = normalizeContactJid(requestValue(req, 'jid', 'chatId'));
        const rawMessage = req.body?.message && typeof req.body.message === 'object' ? req.body.message : null;
        const options = req.body?.options && typeof req.body.options === 'object' ? { ...req.body.options } : {};
        if (!jid) return jsonError(res, 400, 'jid is required');
        if (!rawMessage) return jsonError(res, 400, 'message is required');
        const messageId = await scoped.session.relayMessage(jid, rawMessage, options);
        data = { action, jid, messageId: messageId || null };
        message = 'Message relayed';
      } else if (action === 'sendMessageAck') {
        const node = req.body?.node && typeof req.body.node === 'object' ? req.body.node : null;
        if (!node) return jsonError(res, 400, 'node is required');
        const result = await scoped.session.sendMessageAck(node, requestValue(req, 'errorCode'));
        data = { action, ...result };
        message = 'Message ack sent';
      } else if (action === 'sendRetryRequest') {
        const node = req.body?.node && typeof req.body.node === 'object' ? req.body.node : null;
        if (!node) return jsonError(res, 400, 'node is required');
        const result = await scoped.session.sendRetryRequest(node, parseBoolean(requestValue(req, 'forceIncludeKeys', 'force')));
        data = { action, ...result };
        message = 'Retry request sent';
      } else if (action === 'getPrivacyTokens') {
        const jids = normalizeJidListInput(requestValue(req, 'jids'));
        if (!jids.length) return jsonError(res, 400, 'jids must contain at least one entry');
        const tokens = await scoped.session.getPrivacyTokens(jids);
        data = { action, jids, tokens };
        message = 'Privacy tokens fetched';
      } else if (action === 'assertSessions') {
        const jids = normalizeJidListInput(requestValue(req, 'jids'));
        if (!jids.length) return jsonError(res, 400, 'jids must contain at least one entry');
        const asserted = await scoped.session.assertSessions(jids, parseBoolean(requestValue(req, 'force')));
        data = { action, jids, asserted: !!asserted };
        message = 'Sessions asserted';
      } else if (action === 'sendPeerDataOperationMessage') {
        const pdoMessage = req.body?.pdoMessage && typeof req.body.pdoMessage === 'object' ? req.body.pdoMessage : req.body?.message;
        if (!pdoMessage || typeof pdoMessage !== 'object') return jsonError(res, 400, 'pdoMessage is required');
        const messageId = await scoped.session.sendPeerDataOperationMessage(pdoMessage);
        data = { action, messageId: messageId || null };
        message = 'Peer data operation message sent';
      } else if (action === 'createParticipantNodes') {
        const recipientJids = normalizeJidListInput(requestValue(req, 'recipientJids', 'jids'));
        const rawMessage = req.body?.message && typeof req.body.message === 'object' ? req.body.message : null;
        const extraAttrs = req.body?.extraAttrs && typeof req.body.extraAttrs === 'object' ? req.body.extraAttrs : undefined;
        const dsmMessage = req.body?.dsmMessage && typeof req.body.dsmMessage === 'object' ? req.body.dsmMessage : undefined;
        if (!recipientJids.length) return jsonError(res, 400, 'recipientJids must contain at least one entry');
        if (!rawMessage) return jsonError(res, 400, 'message is required');
        const result = await scoped.session.createParticipantNodes(recipientJids, rawMessage, extraAttrs, dsmMessage);
        data = { action, ...result };
        message = 'Participant nodes created';
      } else if (action === 'getUSyncDevices') {
        const jids = normalizeJidListInput(requestValue(req, 'jids'));
        if (!jids.length) return jsonError(res, 400, 'jids must contain at least one entry');
        const devices = await scoped.session.getUSyncDevices(
          jids,
          !hasOwn(req.body || {}, 'useCache') || parseBoolean(requestValue(req, 'useCache')),
          parseBoolean(requestValue(req, 'ignoreZeroDevices'))
        );
        data = { action, jids, devices: Array.isArray(devices) ? devices : [] };
        message = 'USync devices fetched';
      } else if (action === 'query') {
        const node = req.body?.node && typeof req.body.node === 'object' ? req.body.node : null;
        if (!node) return jsonError(res, 400, 'node is required');
        const timeoutMs = requestValue(req, 'timeoutMs');
        const result = await scoped.session.query(node, trimText(timeoutMs) ? Number(timeoutMs) : undefined);
        data = { action, result };
        message = 'Raw query executed';
      } else if (action === 'sendRawMessage') {
        const rawBuffer = decodeBase64Buffer(requestValue(req, 'data', 'buffer', 'base64'));
        if (!rawBuffer) return jsonError(res, 400, 'data is required');
        const result = await scoped.session.sendRawMessage(rawBuffer);
        data = { action, ...result };
        message = 'Raw message sent';
      } else if (action === 'sendNode') {
        const node = req.body?.node && typeof req.body.node === 'object' ? req.body.node : req.body?.frame;
        if (!node || typeof node !== 'object') return jsonError(res, 400, 'node is required');
        const result = await scoped.session.sendNode(node);
        data = { action, ...result };
        message = 'Node sent';
      } else if (action === 'sendWAMBuffer') {
        const wamBuffer = decodeBase64Buffer(requestValue(req, 'data', 'buffer', 'base64'));
        if (!wamBuffer) return jsonError(res, 400, 'data is required');
        const result = await scoped.session.sendWAMBuffer(wamBuffer);
        data = { action, result };
        message = 'WAM buffer sent';
      } else if (action === 'uploadPreKeys') {
        const count = requestValue(req, 'count');
        const retryCount = requestValue(req, 'retryCount');
        const result = await scoped.session.uploadPreKeys(
          trimText(count) ? Number(count) : undefined,
          trimText(retryCount) ? Number(retryCount) : undefined
        );
        data = { action, ...result };
        message = 'Pre-keys uploaded';
      } else if (action === 'uploadPreKeysToServerIfRequired') {
        const result = await scoped.session.uploadPreKeysIfRequired();
        data = { action, ...result };
        message = 'Conditional pre-key upload completed';
      } else if (action === 'digestKeyBundle') {
        const result = await scoped.session.digestKeyBundle();
        data = { action, ...result };
        message = 'Key bundle digested';
      } else if (action === 'rotateSignedPreKey') {
        const result = await scoped.session.rotateSignedPreKey();
        data = { action, ...result };
        message = 'Signed pre-key rotated';
      } else if (action === 'executeUSyncQuery') {
        const usyncQuery = req.body?.usyncQuery && typeof req.body.usyncQuery === 'object' ? req.body.usyncQuery : req.body?.query;
        if (!usyncQuery || typeof usyncQuery !== 'object') return jsonError(res, 400, 'usyncQuery is required');
        const result = await scoped.session.executeUSyncQuery(usyncQuery);
        data = { action, result: result || null };
        message = 'USync query executed';
      }

      globalDb.logAction(req.authUser?.id || null, req.authUser?.username || null, 'whatsapp_admin_debug', {
        sessionId: scoped.sessionInfo.sessionId,
        action,
      }, req);
      return res.json({ success: true, message, data });
    } catch (error) {
      return sendRouteError(res, error);
    }
  });
};
