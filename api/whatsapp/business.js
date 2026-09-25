module.exports = function registerBusinessRoutes(router, deps) {
  const {
    getSessionRuntimeOrDeny,
    readModel,
    respondCachedThenRefresh,
    requestValue,
    trimText,
    jsonError,
    sendRouteError,
    ensureSessionReady,
    normalizeProduct,
    normalizeCollection,
    normalizeOrderDetails,
    normalizeProductPayload,
    normalizeStringList,
    normalizeBusinessHours,
    normalizeBusinessProfile,
    normalizeLabelPayload,
    normalizeQuickReplyPayload,
    normalizeMediaUploadValue,
    parseBoolean,
    normalizeContactJid,
    invalidateBusinessReadCaches,
    invalidateProfileReadCaches,
    invalidateContactReadCaches,
  } = deps;

  async function ensureLiveSession(scoped, timeoutMs = 20000) {
    await ensureSessionReady(scoped?.session, { timeoutMs });
  }

  router.post('/business/catalog', async (req, res) => {
    const scoped = getSessionRuntimeOrDeny(req, res, 'participant', 'edit_profile');
    if (!scoped) return;

    const action = trimText(requestValue(req, 'action')).toLowerCase() || 'list';
    try {
      await ensureLiveSession(scoped);
      if (action === 'list') {
        return respondCachedThenRefresh(req, res, scoped.sessionInfo.sessionId, 'business:catalog', async () => {
          const catalog = await scoped.session.getCatalog({
            jid: trimText(requestValue(req, 'jid')) || undefined,
            limit: Math.min(Math.max(parseInt(requestValue(req, 'limit'), 10) || 30, 1), 100),
            cursor: trimText(requestValue(req, 'cursor')) || undefined,
          });
          return {
            success: true,
            data: {
              products: (Array.isArray(catalog?.products) ? catalog.products : []).map((item) => normalizeProduct(item)),
              nextPageCursor: trimText(catalog?.nextPageCursor) || null,
            },
          };
        });
      }

      if (action === 'collections') {
        return respondCachedThenRefresh(req, res, scoped.sessionInfo.sessionId, 'business:collections', async () => {
          const result = await scoped.session.getCollections(
            trimText(requestValue(req, 'jid')) || undefined,
            Math.min(Math.max(parseInt(requestValue(req, 'limit'), 10) || 30, 1), 100)
          );
          return {
            success: true,
            data: {
              collections: (Array.isArray(result?.collections) ? result.collections : []).map((item) => normalizeCollection(item)),
            },
          };
        });
      }

      if (action === 'order') {
        const orderId = trimText(requestValue(req, 'orderId'));
        const tokenBase64 = trimText(requestValue(req, 'tokenBase64', 'token'));
        if (!orderId) return jsonError(res, 400, 'orderId is required');
        if (!tokenBase64) return jsonError(res, 400, 'tokenBase64 is required');
        return respondCachedThenRefresh(req, res, scoped.sessionInfo.sessionId, 'business:order', async () => {
          const details = await scoped.session.getOrderDetails(orderId, tokenBase64);
          return { success: true, data: normalizeOrderDetails(details) };
        });
      }

      return jsonError(res, 400, 'action must be list, collections, or order');
    } catch (error) {
      return sendRouteError(res, error);
    }
  });

  router.post('/business/products', async (req, res) => {
    const scoped = getSessionRuntimeOrDeny(req, res, 'participant', 'edit_profile');
    if (!scoped) return;

    const action = trimText(requestValue(req, 'action')).toLowerCase();
    try {
      await ensureLiveSession(scoped);
      if (action === 'create') {
        const payload = normalizeProductPayload(req, true);
        if (!payload.name) return jsonError(res, 400, 'name is required');
        if (!payload.description) return jsonError(res, 400, 'description is required');
        if (!Number.isFinite(payload.price)) return jsonError(res, 400, 'price is required');
        if (!payload.currency) return jsonError(res, 400, 'currency is required');
        const product = await scoped.session.createProduct(payload);
        invalidateBusinessReadCaches(scoped.sessionInfo.sessionId);
        return res.json({ success: true, message: 'Product created', data: normalizeProduct(product) });
      }

      if (action === 'update') {
        const productId = trimText(requestValue(req, 'productId', 'id'));
        if (!productId) return jsonError(res, 400, 'productId is required');
        const payload = normalizeProductPayload(req, false);
        if (!Object.keys(payload).length) {
          return jsonError(res, 400, 'Provide at least one product field to update');
        }
        delete payload.originCountryCode;
        const product = await scoped.session.updateProduct(productId, payload);
        invalidateBusinessReadCaches(scoped.sessionInfo.sessionId);
        return res.json({ success: true, message: 'Product updated', data: normalizeProduct(product) });
      }

      if (action === 'delete') {
        const productIds = [...new Set([
          ...normalizeStringList(requestValue(req, 'productIds')),
          trimText(requestValue(req, 'productId', 'id')),
        ].filter(Boolean))];
        if (!productIds.length) return jsonError(res, 400, 'productIds must contain at least one entry');
        const result = await scoped.session.deleteProducts(productIds);
        invalidateBusinessReadCaches(scoped.sessionInfo.sessionId);
        return res.json({ success: true, message: 'Products deleted', data: { deleted: Number(result?.deleted || 0), productIds } });
      }

      return jsonError(res, 400, 'action must be create, update, or delete');
    } catch (error) {
      return sendRouteError(res, error);
    }
  });

  router.post('/business/profile', async (req, res) => {
    const scoped = getSessionRuntimeOrDeny(req, res, 'participant', 'edit_profile');
    if (!scoped) return;

    const action = trimText(requestValue(req, 'action')).toLowerCase() || 'update';
    try {
      await ensureLiveSession(scoped);
      if (action === 'update') {
        const payload = {};
        const address = trimText(requestValue(req, 'address'));
        const websites = normalizeStringList(requestValue(req, 'websites'));
        const email = trimText(requestValue(req, 'email'));
        const description = trimText(requestValue(req, 'description'));
        const hours = normalizeBusinessHours(req.body?.hours);
        if (address) payload.address = address;
        if (websites.length) payload.websites = websites;
        if (email) payload.email = email;
        if (description) payload.description = description;
        if (hours) payload.hours = hours;
        if (!Object.keys(payload).length) {
          return jsonError(res, 400, 'Provide at least one business profile field to update');
        }
        const data = await scoped.session.updateBusinessProfile(payload);
        invalidateBusinessReadCaches(scoped.sessionInfo.sessionId);
        invalidateProfileReadCaches(scoped.sessionInfo.sessionId);
        invalidateContactReadCaches(scoped.sessionInfo.sessionId);
        return res.json({ success: true, message: 'Business profile updated', data: normalizeBusinessProfile(data) || data });
      }

      if (action === 'cover') {
        const remove = parseBoolean(requestValue(req, 'remove', 'clear', 'delete'));
        if (remove) {
          const coverPhotoId = trimText(requestValue(req, 'coverPhotoId', 'id'));
          if (!coverPhotoId) return jsonError(res, 400, 'coverPhotoId is required');
          const result = await scoped.session.removeCoverPhoto(coverPhotoId);
          invalidateBusinessReadCaches(scoped.sessionInfo.sessionId);
          invalidateProfileReadCaches(scoped.sessionInfo.sessionId);
          invalidateContactReadCaches(scoped.sessionInfo.sessionId);
          return res.json({ success: true, message: 'Business cover photo removed', data: { result: result || null, coverPhotoId } });
        }
        const upload = normalizeMediaUploadValue(requestValue(req, 'imageData', 'imageUrl', 'image', 'base64'), 'imageData')
          || normalizeMediaUploadValue(req.body?.coverPhoto, 'coverPhoto');
        if (!upload) return jsonError(res, 400, 'imageData, imageUrl, or coverPhoto is required');
        const coverPhotoId = await scoped.session.updateCoverPhoto(upload);
        invalidateBusinessReadCaches(scoped.sessionInfo.sessionId);
        invalidateProfileReadCaches(scoped.sessionInfo.sessionId);
        invalidateContactReadCaches(scoped.sessionInfo.sessionId);
        return res.json({ success: true, message: 'Business cover photo updated', data: { coverPhotoId: coverPhotoId || null } });
      }

      return jsonError(res, 400, 'action must be update or cover');
    } catch (error) {
      return sendRouteError(res, error);
    }
  });

  router.post('/business/labels', async (req, res) => {
    const scoped = getSessionRuntimeOrDeny(req, res, 'participant', 'edit_profile');
    if (!scoped) return;

    const action = trimText(requestValue(req, 'action')).toLowerCase();

    if (action === 'list') {
      // List labels known to the session (populated by labels.edit events).
      try {
        const labels = typeof readModel?.listSessionLabels === 'function'
          ? readModel.listSessionLabels({ sessionId: scoped.sessionInfo.sessionId })
          : [];
        return res.json({ success: true, message: 'Labels retrieved', data: { labels } });
      } catch (error) {
        return sendRouteError(res, error);
      }
    }

    try {
      await ensureLiveSession(scoped);
      if (action === 'create') {
        const jid = normalizeContactJid(requestValue(req, 'jid', 'chatId'));
        const label = normalizeLabelPayload(req);
        if (!jid) return jsonError(res, 400, 'jid is required');
        if (!label.id) return jsonError(res, 400, 'label.id is required');
        const data = await scoped.session.addLabel(jid, label);
        return res.json({ success: true, message: 'Label created', data });
      }

      if (action === 'chat') {
        const jid = normalizeContactJid(requestValue(req, 'jid', 'chatId'));
        const labelId = trimText(requestValue(req, 'labelId', 'id'));
        const mode = trimText(requestValue(req, 'mode')).toLowerCase();
        if (!jid) return jsonError(res, 400, 'jid is required');
        if (!labelId) return jsonError(res, 400, 'labelId is required');
        if (!['add', 'remove'].includes(mode)) return jsonError(res, 400, 'mode must be add or remove');
        const data = await scoped.session.updateChatLabel(jid, labelId, mode);
        return res.json({ success: true, message: 'Chat label updated', data });
      }

      if (action === 'message') {
        const jid = normalizeContactJid(requestValue(req, 'jid', 'chatId'));
        const messageId = trimText(requestValue(req, 'messageId'));
        const labelId = trimText(requestValue(req, 'labelId', 'id'));
        const mode = trimText(requestValue(req, 'mode')).toLowerCase();
        if (!jid) return jsonError(res, 400, 'jid is required');
        if (!messageId) return jsonError(res, 400, 'messageId is required');
        if (!labelId) return jsonError(res, 400, 'labelId is required');
        if (!['add', 'remove'].includes(mode)) return jsonError(res, 400, 'mode must be add or remove');
        const data = await scoped.session.updateMessageLabel(jid, messageId, labelId, mode);
        return res.json({ success: true, message: 'Message label updated', data });
      }

      return jsonError(res, 400, 'action must be list, create, chat, or message');
    } catch (error) {
      return sendRouteError(res, error);
    }
  });

  router.post('/business/quickreplies', async (req, res) => {
    const scoped = getSessionRuntimeOrDeny(req, res, 'participant', 'edit_profile');
    if (!scoped) return;

    const action = trimText(requestValue(req, 'action')).toLowerCase();
    try {
      await ensureLiveSession(scoped);
      if (action === 'upsert') {
        const quickReply = normalizeQuickReplyPayload(req);
        const timestamp = trimText(quickReply.timestamp || requestValue(req, 'timestamp'));
        if (timestamp) quickReply.timestamp = timestamp;
        if (!Object.keys(quickReply).length) return jsonError(res, 400, 'quickReply is required');
        const data = await scoped.session.upsertQuickReply(quickReply);
        return res.json({ success: true, message: 'Quick reply saved', data });
      }

      if (action === 'delete') {
        const timestamp = trimText(requestValue(req, 'timestamp'));
        if (!timestamp) return jsonError(res, 400, 'timestamp is required');
        const data = await scoped.session.deleteQuickReply(timestamp);
        return res.json({ success: true, message: 'Quick reply deleted', data });
      }

      return jsonError(res, 400, 'action must be upsert or delete');
    } catch (error) {
      return sendRouteError(res, error);
    }
  });
};
