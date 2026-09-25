module.exports = function registerContactRoutes(router, deps) {
  const {
    getSessionRuntimeOrDeny,
    getSessionInfoOrDeny,
    readModel,
    requestValue,
    trimText,
    jsonError,
    sendRouteError,
    ensureSessionReady,
    normalizeContactJid,
    digitsOnly,
    parseBoolean,
    persistLocalContact,
    persistIdentityEvidence,
    invalidateContactReadCaches,
  } = deps;
  const {
    isBusinessCategoryIdentityLabel,
    isProfileDescriptionIdentityLabel,
    isWeakIdentityLabel,
    pickIdentityDisplayName,
    pickIdentityNameText,
  } = require('./identity');

  function isBrowserWeakOnlyIdentityEvidence(item = {}, name = '') {
    const source = trimText(item.source || item.nameSource || item.identitySource).toLowerCase();
    if (source !== 'browser-cache') return false;
    if (
      !isWeakIdentityLabel(name)
      && !isBusinessCategoryIdentityLabel(name)
      && !isProfileDescriptionIdentityLabel(name)
    ) return false;
    return !pickIdentityNameText(
      item.verifiedName,
      item.verified_name,
      item.pushName,
      item.push_name,
      item.shortName,
      item.short_name,
      item.notify,
      item.notify_name
    );
  }

  function stripSecondaryIdentityMarker(value) {
    const text = trimText(value);
    return text.startsWith('~') ? text.slice(1).trim() : text;
  }

  function normalizeIdentityEvidence(item = {}) {
    if (!item || typeof item !== 'object') return null;
    // Placeholder guard: the read/UI layer renders unresolved LID entities as
    // "LID <digits>" labels. That label must never round-trip back into the
    // projection as "identity evidence" — it would squat push_name and block
    // the real name when one finally arrives.
    const isPlaceholderIdentityLabel = (value) => /^LID\s+\d+$/i.test(String(value || '').trim());
    const jid = normalizeContactJid(item.jid || item.id || item.participant || item.user || '');
    const lid = normalizeContactJid(item.lid || (String(jid || '').endsWith('@lid') ? jid : ''));
    const lidUser = lid ? String(lid).replace(/@.*/, '') : '';
    const source = trimText(item.source).toLowerCase();
    const directPhoneFrom = (...values) => {
      for (const value of values) {
        const raw = trimText(value);
        if (!raw) continue;
        const normalized = normalizeContactJid(raw);
        if (String(normalized || raw).endsWith('@lid')) continue;
        const digits = digitsOnly(raw);
        if (!digits) continue;
        if (lidUser && digits === lidUser && (source === 'browser-cache' || !/@s\.whatsapp\.net$/i.test(raw))) continue;
        return digits;
      }
      return '';
    };
    const directJidFrom = (...values) => {
      for (const value of values) {
        const raw = trimText(value);
        if (!raw) continue;
        const normalized = normalizeContactJid(raw);
        if (String(normalized || raw).endsWith('@lid')) continue;
        const digits = directPhoneFrom(raw);
        if (!digits) continue;
        return normalized.includes('@') ? normalized : `${digits}@s.whatsapp.net`;
      }
      return '';
    };
    const phone = directPhoneFrom(item.phone, item.pn, item.phoneNumber, item.pnJid, !String(jid || '').endsWith('@lid') ? jid : '');
    const pnJid = directJidFrom(item.pnJid, item.pn, item.phoneNumber, !String(jid || '').endsWith('@lid') ? jid : '', phone);
    const rawDisplayName = isPlaceholderIdentityLabel(
      pickIdentityNameText(item.display_name, item.displayName, item.name)
    ) ? null : pickIdentityNameText(
      item.display_name,
      item.displayName,
      item.name
    );
    const browserSecondaryName = source === 'browser-cache' && trimText(rawDisplayName).startsWith('~')
      ? stripSecondaryIdentityMarker(rawDisplayName)
      : null;
    const displayName = browserSecondaryName ? null : rawDisplayName;
    if (!browserSecondaryName && isBrowserWeakOnlyIdentityEvidence(item, displayName)) return null;
    const shortName = isPlaceholderIdentityLabel(pickIdentityNameText(item.shortName, item.short_name))
      ? null
      : pickIdentityNameText(item.shortName, item.short_name);
    const notify = isPlaceholderIdentityLabel(pickIdentityNameText(item.notify, item.notify_name))
      ? null
      : pickIdentityNameText(item.notify, item.notify_name);
    const pushName = browserSecondaryName || (
      isPlaceholderIdentityLabel(pickIdentityNameText(item.pushName, item.push_name))
        ? null
        : pickIdentityNameText(item.pushName, item.push_name)
    );
    const verifiedName = isPlaceholderIdentityLabel(pickIdentityNameText(item.verifiedName, item.verified_name))
      ? null
      : pickIdentityNameText(item.verifiedName, item.verified_name);
    const displayLabel = browserSecondaryName ? null : (
      isPlaceholderIdentityLabel(pickIdentityDisplayName(item)) ? null : pickIdentityDisplayName(item)
    );
    if (!displayLabel && !displayName && !verifiedName && !notify && !pushName && !shortName) return null;
    if (!jid && !lid && !phone && !pnJid) return null;
    return {
      id: jid || lid || pnJid || (phone ? `${phone}@s.whatsapp.net` : ''),
      jid: jid || pnJid || '',
      lid,
      pn: pnJid || (phone ? `${phone}@s.whatsapp.net` : ''),
      pnJid,
      phone,
      phoneNumber: phone,
      name: displayLabel || displayName || verifiedName || pushName || shortName || notify || null,
      displayName: displayName || null,
      shortName: shortName || null,
      notify: notify || null,
      pushName: pushName || null,
      verifiedName: verifiedName || null,
      profilePicture: trimText(item.profilePicture || item.profilePicUrl || item.profile_picture) || null,
      groupJid: normalizeContactJid(item.groupJid || item.chatId || item.groupId || ''),
      source: source || 'dashboard',
    };
  }

  function isBrowserSelfNameLeakIdentityEvidence(sessionInfo = {}, item = {}) {
    const source = trimText(item.source || item.nameSource || item.identitySource).toLowerCase();
    if (source !== 'browser-cache') return false;
    const selfName = pickIdentityNameText(sessionInfo.name);
    const evidenceName = pickIdentityNameText(item.display_name, item.displayName, item.name);
    if (!selfName || !evidenceName || selfName !== evidenceName) return false;
    const selfPhone = digitsOnly(sessionInfo.phoneNumber || sessionInfo.phone || '');
    const evidencePhone = digitsOnly(item.phone || item.pn || item.phoneNumber || item.pnJid || item.jid || item.id || '');
    return !!(selfPhone && evidencePhone && selfPhone !== evidencePhone);
  }

  async function ensureLiveSession(scoped, timeoutMs = 20000) {
    await ensureSessionReady(scoped?.session, { timeoutMs });
  }

  router.post('/contacts/resolve', (req, res) => {
    const sessionInfo = getSessionInfoOrDeny(req, res, 'viewer', 'view_contacts');
    if (!sessionInfo) return;

    const value = trimText(
      requestValue(req, 'value')
      || requestValue(req, 'jid')
      || requestValue(req, 'lid')
      || requestValue(req, 'phone')
      || requestValue(req, 'phoneNumber')
      || requestValue(req, 'id')
    );
    if (!value) {
      return jsonError(res, 400, 'A jid, lid, phone, or contact id is required');
    }

    try {
      const result = typeof readModel?.resolveContactIdentity === 'function'
        ? readModel.resolveContactIdentity({ sessionId: sessionInfo.sessionId, value })
        : { found: false };
      res.json({
        success: true,
        message: result?.found ? 'Contact identity resolved' : 'No matching contact identity',
        data: {
          query: value,
          found: !!result?.found,
          contact: result?.contact || null,
          matchedRows: Number(result?.matchedRows || 0) || 0,
        },
      });
    } catch (error) {
      sendRouteError(res, error);
    }
  });

  router.post('/contacts/identity', (req, res) => {
    const sessionInfo = getSessionInfoOrDeny(req, res, 'viewer', 'view_contacts');
    if (!sessionInfo) return;

    if (req.authUser?.magicMode) {
      return res.json({ success: true, message: 'Identity evidence skipped for scoped public access', data: { upserted: 0 } });
    }

    const sourceItems = Array.isArray(req.body?.identities)
      ? req.body.identities
      : (Array.isArray(req.body?.contacts) ? req.body.contacts : [req.body?.identity || req.body]);
    const identities = sourceItems
      .filter((item) => !isBrowserSelfNameLeakIdentityEvidence(sessionInfo, item))
      .map((item) => normalizeIdentityEvidence(item))
      .filter(Boolean)
      .slice(0, 100);
    if (!identities.length) {
      return res.json({ success: true, message: 'No identity evidence to upsert', data: { upserted: 0 } });
    }

    try {
      const result = typeof persistIdentityEvidence === 'function'
        ? persistIdentityEvidence(sessionInfo.sessionId, identities)
        : { upserted: 0, eventId: null };
      invalidateContactReadCaches(sessionInfo.sessionId);
      res.json({ success: true, message: 'Identity evidence saved', data: result });
    } catch (error) {
      sendRouteError(res, error);
    }
  });

  router.post('/contacts/add', async (req, res) => {
    const scoped = getSessionRuntimeOrDeny(req, res, 'participant', 'edit_contacts');
    if (!scoped) return;

    const phone = digitsOnly(requestValue(req, 'phone'));
    const name = trimText(requestValue(req, 'name'));
    if (!phone) return jsonError(res, 400, 'phone is required');
    if (!name) return jsonError(res, 400, 'name is required');

    try {
      await ensureLiveSession(scoped);
      const data = await scoped.session.addOrEditContact(phone, name);
      const jid = normalizeContactJid(data?.jid || phone);
      persistLocalContact(req, scoped.sessionInfo.sessionId, { jid, phone, name, hidden: false });
      invalidateContactReadCaches(scoped.sessionInfo.sessionId);
      res.json({ success: true, message: 'Contact saved', data: { jid, phone, name } });
    } catch (error) {
      sendRouteError(res, error);
    }
  });

  router.post('/contacts/import', async (req, res) => {
    const scoped = getSessionRuntimeOrDeny(req, res, 'participant', 'edit_contacts');
    if (!scoped) return;

    const contacts = Array.isArray(req.body?.contacts) ? req.body.contacts : [];
    const normalized = contacts
      .map((item) => ({ phone: digitsOnly(item?.phone), name: trimText(item?.name) }))
      .filter((item) => item.phone && item.name)
      .slice(0, 500);
    if (!normalized.length) return jsonError(res, 400, 'contacts must contain at least one valid name and phone pair');

    try {
      await ensureLiveSession(scoped, 30000);
      for (const contact of normalized) {
        const data = await scoped.session.addOrEditContact(contact.phone, contact.name);
        const jid = normalizeContactJid(data?.jid || contact.phone);
        persistLocalContact(req, scoped.sessionInfo.sessionId, { jid, phone: contact.phone, name: contact.name, hidden: false });
      }
      invalidateContactReadCaches(scoped.sessionInfo.sessionId);
      res.json({ success: true, message: 'Contacts imported', data: { imported: normalized.length } });
    } catch (error) {
      sendRouteError(res, error);
    }
  });

  router.post('/contacts/hide', (req, res) => {
    const sessionInfo = getSessionInfoOrDeny(req, res, 'participant', 'edit_contacts');
    if (!sessionInfo) return;

    if (!req.authUser?.id || !req.loginSessionId) {
      return jsonError(res, 403, 'Hidden contacts require a dashboard login session');
    }

    const phones = [...new Set((Array.isArray(req.body?.phones) ? req.body.phones : [])
      .map((value) => digitsOnly(value))
      .filter(Boolean))];
    const hidden = parseBoolean(req.body?.hidden);
    if (!phones.length) return jsonError(res, 400, 'phones must contain at least one number');

    for (const phone of phones) {
      persistLocalContact(req, sessionInfo.sessionId, {
        jid: normalizeContactJid(phone),
        phone,
        name: null,
        hidden,
      });
    }

    res.json({ success: true, message: hidden ? 'Contacts hidden' : 'Contacts unhidden', data: { phones, hidden } });
  });

  router.patch('/contacts/:jid', async (req, res) => {
    const scoped = getSessionRuntimeOrDeny(req, res, 'participant', 'edit_contacts');
    if (!scoped) return;

    const jid = normalizeContactJid(req.params.jid);
    const phone = digitsOnly(requestValue(req, 'phone')) || digitsOnly(jid);
    const name = trimText(requestValue(req, 'name'));
    if (!jid) return jsonError(res, 400, 'jid is required');
    if (!name) return jsonError(res, 400, 'name is required');

    try {
      await ensureLiveSession(scoped);
      await scoped.session.addOrEditContact(phone || jid, name);
      persistLocalContact(req, scoped.sessionInfo.sessionId, { jid, phone, name, hidden: false });
      invalidateContactReadCaches(scoped.sessionInfo.sessionId);
      res.json({ success: true, message: 'Contact updated', data: { jid, phone, name } });
    } catch (error) {
      sendRouteError(res, error);
    }
  });

  router.delete('/contacts/:jid', async (req, res) => {
    const scoped = getSessionRuntimeOrDeny(req, res, 'participant', 'delete_contacts');
    if (!scoped) return;

    const jid = normalizeContactJid(req.params.jid);
    const resolvedPhone = digitsOnly(jid);
    if (!jid) return jsonError(res, 400, 'jid is required');

    try {
      await ensureLiveSession(scoped);
      await scoped.session.removeContact(jid);
      // Keep a local tombstone so projected contact rows stay suppressed until
      // the retained WhatsApp sync catches up with the remote delete.
      persistLocalContact(req, scoped.sessionInfo.sessionId, {
        jid,
        phone: resolvedPhone || null,
        name: null,
        hidden: true,
      });
      invalidateContactReadCaches(scoped.sessionInfo.sessionId);
      res.json({ success: true, message: 'Contact deleted', data: { jid } });
    } catch (error) {
      sendRouteError(res, error);
    }
  });
};
