const { jidNormalizedUser } = require('@whiskeysockets/baileys');
const urlGuard = require('./url-guard');
const { textValue, normalizeWhatsappDirectPath } = require('./text');
const {
  identityBusinessProfileLabel,
  identityDirectFallbackLabel,
  isPhoneLikeIdentityLabel,
  isWeakIdentityLabel,
  pickIdentityDisplayName,
  pickIdentityNameText,
} = require('./identity');

const MESSAGE_RECEIPT_TYPES = new Set(['read', 'read-self', 'hist_sync', 'peer_msg', 'sender', 'inactive', 'played']);

module.exports = function createWhatsappHelpers(deps) {
  const {
    readModel,
    jsonError,
  } = deps;

  function requestValue(req, ...keys) {
    for (const key of keys) {
      if (req.body && Object.prototype.hasOwnProperty.call(req.body, key) && req.body[key] !== undefined) {
        return req.body[key];
      }
      if (req.query && Object.prototype.hasOwnProperty.call(req.query, key) && req.query[key] !== undefined) {
        return req.query[key];
      }
    }
    return undefined;
  }

  function trimText(value) {
    return textValue(value);
  }

  function parseBoolean(value) {
    if (typeof value === 'boolean') return value;
    const text = String(value || '').trim().toLowerCase();
    return ['1', 'true', 'yes', 'on'].includes(text);
  }

  function digitsOnly(value) {
    return String(value || '').replace(/\D/g, '');
  }

  function isPhoneLikeLabel(value) {
    return isPhoneLikeIdentityLabel(value);
  }

  function meaningfulDisplayName(...values) {
    return pickIdentityNameText(...values);
  }

  function routeErrorStatus(error) {
    const directStatus = Number(
      error?.output?.statusCode
      || error?.data?.statusCode
      || error?.data?.status
      || error?.statusCode
      || error?.status
      || 0
    );
    if (Number.isInteger(directStatus) && directStatus >= 400 && directStatus <= 599) {
      return directStatus;
    }

    const message = String(error?.message || error || '').trim();
    if (/must not target|resolves to a private|must be a valid http or https URL/i.test(message)) return 400;
    if (/unknown poll option/i.test(message)) return 400;
    if (/not available yet|not implemented|unsupported/i.test(message)) return 501;
    if (/rsvp is not available|past or canceled events/i.test(message)) return 400;
    if (/session not connected|connection closed|disconnected/i.test(message)) return 409;
    if (/session is logged out|session is not authenticated/i.test(message)) return 409;
    if (/safety limit|sending too quickly|rate limit/i.test(message)) return 429;
    if (/forbidden|not authorized|not-authorized|access denied/i.test(message)) return 403;
    if (/item-not-found|not found|does not exist/i.test(message)) return 404;
    if (/bad request|invalid|missing required/i.test(message)) return 400;
    if (/conflict/i.test(message)) return 409;
    if (/did not reconnect in time/i.test(message)) return 504;
    if (/timed out|timeout/i.test(message)) return 504;
    return 500;
  }

  function sendRouteError(res, error) {
    const message = String(error?.data?.message || error?.message || error || '');
    const status = routeErrorStatus(error);
    jsonError(res, status, message);
  }

  async function ensureSessionReady(session, options = {}) {
    if (!session || typeof session !== 'object') {
      throw new Error('Session not connected');
    }
    if (session.isConnected) return true;

    const timeoutMs = Math.max(Number(options.timeoutMs || 20000) || 20000, 1000);
    if (typeof session.ensureConnectedForAutomation === 'function') {
      await session.ensureConnectedForAutomation({ timeoutMs });
      return !!session.isConnected;
    }

    if (String(session.connectionStatus || '').trim().toLowerCase() === 'logged_out') {
      throw new Error('Session is logged out');
    }
    if (typeof session.connect !== 'function') {
      throw new Error('Session not connected');
    }

    await session.connect();
    if (session.isConnected) return true;

    const socket = session.socket;
    if (typeof socket?.waitForSocketOpen === 'function') {
      await socket.waitForSocketOpen();
    } else if (typeof socket?.waitForConnectionUpdate === 'function') {
      await socket.waitForConnectionUpdate(async (update = {}) => update.connection === 'open', timeoutMs);
    }

    if (!session.isConnected) {
      throw new Error('Session did not reconnect in time');
    }
    return true;
  }

  function sanitizeMentions(value) {
    return [...new Set((Array.isArray(value) ? value : [])
      .map((item) => String(item || '').trim().replace('@c.us', '@s.whatsapp.net'))
      .filter(Boolean)
      .slice(0, 1024))];
  }

  function normalizeBase64(value) {
    const raw = String(value || '').trim();
    if (!raw) return '';
    const index = raw.indexOf('base64,');
    return index >= 0 ? raw.slice(index + 7) : raw;
  }

  function decodeBase64Buffer(value) {
    const normalized = normalizeBase64(value);
    if (!normalized) return null;
    try {
      return Buffer.from(normalized, 'base64');
    } catch {
      return null;
    }
  }

  function isHttpUrl(value) {
    return /^https?:\/\//i.test(String(value || '').trim());
  }

  // SSRF guard: media-by-URL sends and webhook POSTs make the server fetch
  // user-supplied URLs. Without this, a `send_messages`-capable user could
  // exfiltrate internal services (e.g. http://localhost:3000/api/... or
  // cloud metadata endpoints) into a WhatsApp chat. Logic lives in the
  // dependency-free ./url-guard module (shared with the runtime webhook
  // delivery path). Escape hatch: ALLOW_PRIVATE_MEDIA_FETCH=true.
  const isPrivateHostname = urlGuard.isPrivateHostname;
  const assertPublicHttpUrl = urlGuard.assertPublicHttpUrl;

  function toHttpUrl(value, fieldName) {
    const text = String(value || '').trim();
    if (!text || !isHttpUrl(text)) {
      throw new Error(`${fieldName} must be a valid http or https URL`);
    }
    let hostname;
    try {
      hostname = new URL(text).hostname;
    } catch {
      throw new Error(`${fieldName} must be a valid http or https URL`);
    }
    if (!urlGuard.allowsPrivateFetch() && isPrivateHostname(hostname)) {
      throw new Error(`${fieldName} must not target loopback, private, link-local, or metadata addresses`);
    }
    return text;
  }

  // Walk a Baileys message content object and assert every embedded
  // `{ url }` value is public. Used after content construction in send
  // routes so all URL media types are covered in one check.
  async function assertContentUrlsPublic(content, fieldName = 'url') {
    if (!content || typeof content !== 'object') return;
    const urlValues = [];
    const collect = (node, depth = 0) => {
      if (!node || typeof node !== 'object' || depth > 4) return;
      for (const value of Object.values(node)) {
        if (typeof value === 'string' && /^https?:\/\//i.test(value)) {
          urlValues.push(value);
        } else if (value && typeof value === 'object') {
          collect(value, depth + 1);
        }
      }
    };
    collect(content);
    for (const url of urlValues) {
      await assertPublicHttpUrl(url, fieldName);
    }
  }

  function buildVcard(name, phoneNumber) {
    const safeName = String(name || '').trim();
    const safePhone = String(phoneNumber || '').replace(/[^\d+]/g, '');
    return [
      'BEGIN:VCARD',
      'VERSION:3.0',
      `FN:${safeName}`,
      `TEL;type=CELL;type=VOICE;waid=${safePhone.replace(/\D/g, '')}:${safePhone}`,
      'END:VCARD',
    ].join('\n');
  }

  function getQuotedMessageForSend(sessionId, user, chatId, messageId) {
    const replyTo = String(messageId || '').trim();
    if (!replyTo) return null;
    return readModel.getRawMessageById({
      sessionId,
      user,
      chatId,
      messageId: replyTo,
    });
  }

  function normalizeContactJid(value) {
    const raw = trimText(value).replace('@c.us', '@s.whatsapp.net');
    if (!raw) return '';
    if (raw.includes('@')) return jidNormalizedUser(raw);
    const phone = digitsOnly(raw);
    return phone ? jidNormalizedUser(`${phone}@s.whatsapp.net`) : raw;
  }

  function extractInviteCode(value, marker) {
    const raw = trimText(value);
    if (!raw) return '';
    if (/^https?:\/\//i.test(raw) && marker) {
      const segment = raw.split(marker)[1] || '';
      return trimText(segment.split(/[/?#]/)[0]);
    }
    return trimText(raw.split(/[/?#]/)[0]);
  }

  function normalizeParticipantList(value) {
    return [...new Set((Array.isArray(value) ? value : [])
      .map((item) => normalizeContactJid(item))
      .filter(Boolean))];
  }

  function normalizeContactType(value) {
    const type = trimText(value || 'saved').toLowerCase();
    return ['all', 'saved', 'unknown', 'business', 'personal'].includes(type) ? type : 'saved';
  }

  function normalizeInviteKind(value) {
    const type = trimText(value).toLowerCase();
    return ['group', 'community'].includes(type) ? type : '';
  }

  function normalizeAdminRecoveryAction(value) {
    const text = trimText(value);
    if (!text) return '';
    const compact = text.replace(/[\s_-]+/g, '').toLowerCase();
    const aliases = {
      fetchmessagehistory: 'fetchMessageHistory',
      requestplaceholderresend: 'requestPlaceholderResend',
      updatemediamessage: 'updateMediaMessage',
      readmessages: 'readMessages',
      sendreceipt: 'sendReceipt',
      sendreceipts: 'sendReceipts',
      refreshmediaconn: 'refreshMediaConn',
      resyncappstate: 'resyncAppState',
      cleandirtybits: 'cleanDirtyBits',
      apppatch: 'appPatch',
    };
    return aliases[compact] || '';
  }

  function normalizeAdminDebugAction(value) {
    const text = trimText(value);
    if (!text) return '';
    const compact = text.replace(/[\s_-]+/g, '').toLowerCase();
    const aliases = {
      relaymessage: 'relayMessage',
      sendmessageack: 'sendMessageAck',
      sendretryrequest: 'sendRetryRequest',
      getprivacytokens: 'getPrivacyTokens',
      assertsessions: 'assertSessions',
      sendpeerdataoperationmessage: 'sendPeerDataOperationMessage',
      createparticipantnodes: 'createParticipantNodes',
      getusyncdevices: 'getUSyncDevices',
      query: 'query',
      sendrawmessage: 'sendRawMessage',
      sendnode: 'sendNode',
      sendwambuffer: 'sendWAMBuffer',
      uploadprekeys: 'uploadPreKeys',
      uploadprekeystoserverifrequired: 'uploadPreKeysToServerIfRequired',
      digestkeybundle: 'digestKeyBundle',
      rotatesignedprekey: 'rotateSignedPreKey',
      executeusyncquery: 'executeUSyncQuery',
    };
    return aliases[compact] || '';
  }

  function normalizeChatAction(value) {
    const text = trimText(value);
    if (!text) return '';
    const compact = text.replace(/[\s_-]+/g, '').toLowerCase();
    const aliases = {
      archive: 'archive',
      pin: 'pin',
      mute: 'mute',
      block: 'block',
      disappearing: 'disappearing',
      clear: 'clear',
      delete: 'clear',
      markread: 'markRead',
      markunread: 'markUnread',
    };
    return aliases[compact] || '';
  }

  function normalizeMessageAction(value) {
    const text = trimText(value);
    if (!text) return '';
    const compact = text.replace(/[\s_-]+/g, '').toLowerCase();
    const aliases = {
      react: 'react',
      star: 'star',
      delete: 'delete',
      edit: 'edit',
      forward: 'forward',
      eventresponse: 'eventResponse',
      pollvote: 'pollVote',
    };
    return aliases[compact] || '';
  }

  function normalizeReceiptType(value) {
    const type = trimText(value);
    if (!type) return 'read';
    return MESSAGE_RECEIPT_TYPES.has(type) ? type : '';
  }

  function hasOwn(source, key) {
    return !!source && Object.prototype.hasOwnProperty.call(source, key);
  }

  function normalizeMessageKeyShape(value) {
    const input = value && typeof value === 'object'
      ? (value.key && typeof value.key === 'object' ? value.key : value)
      : null;
    if (!input) return null;
    const id = trimText(input.id || input.messageId);
    const remoteJid = normalizeContactJid(input.remoteJid || input.remoteJidAlt || input.chatId || input.jid);
    const participant = normalizeContactJid(input.participant || input.participantAlt || input.participantJid || input.userJid);
    const key = {};
    if (id) key.id = id;
    if (remoteJid) key.remoteJid = remoteJid;
    if (participant) key.participant = participant;
    if (hasOwn(input, 'fromMe')) key.fromMe = !!input.fromMe;
    if (hasOwn(input, 'remoteJidAlt') && trimText(input.remoteJidAlt)) key.remoteJidAlt = normalizeContactJid(input.remoteJidAlt);
    if (hasOwn(input, 'participantAlt') && trimText(input.participantAlt)) key.participantAlt = normalizeContactJid(input.participantAlt);
    if (hasOwn(input, 'server_id') && input.server_id != null) key.server_id = input.server_id;
    if (hasOwn(input, 'addressingMode') && input.addressingMode != null) key.addressingMode = input.addressingMode;
    if (hasOwn(input, 'isViewOnce')) key.isViewOnce = !!input.isViewOnce;
    return Object.keys(key).length ? key : null;
  }

  function normalizeResolvedMessageKey(key) {
    const normalized = normalizeMessageKeyShape(key);
    return normalized && normalized.id ? normalized : null;
  }

  function getRawMessageReference(scoped, req, value, fallback = {}) {
    const input = value && typeof value === 'object' ? value : {};
    const chatId = trimText(input.chatId || input.jid || fallback.chatId);
    const messageId = trimText(input.messageId || input.id || fallback.messageId);
    if (!messageId) return null;
    return readModel.getRawMessageById({
      sessionId: scoped.sessionInfo.sessionId,
      user: req.authUser,
      chatId,
      messageId,
    });
  }

  function resolveMessageKeyInput(scoped, req, value, fallback = {}) {
    const explicit = normalizeResolvedMessageKey(value);
    if (explicit) return explicit;
    const rawMessage = getRawMessageReference(scoped, req, value, fallback);
    return normalizeResolvedMessageKey(rawMessage?.key || null);
  }

  function resolveMessageKeyList(scoped, req, values, fallback = {}) {
    return (Array.isArray(values) ? values : [])
      .map((item) => resolveMessageKeyInput(scoped, req, item, fallback))
      .filter(Boolean);
  }

  function resolveRawMessageInput(scoped, req, value, fallback = {}) {
    const input = value && typeof value === 'object' ? value : null;
    if (input?.message && input?.key) {
      return {
        ...input,
        key: normalizeResolvedMessageKey(input.key),
      };
    }
    const rawMessage = getRawMessageReference(scoped, req, value, fallback);
    if (!rawMessage?.key?.id) return null;
    return {
      ...rawMessage,
      key: normalizeResolvedMessageKey(rawMessage.key),
    };
  }

  function timestampFromRawMessage(rawMessage) {
    const value = rawMessage?.messageTimestamp;
    if (value == null) return null;
    if (typeof value === 'number') return value;
    if (typeof value?.toNumber === 'function') return value.toNumber();
    const asNumber = Number(value);
    return Number.isFinite(asNumber) ? asNumber : null;
  }

  function parseQuotedStringList(text = '') {
    const source = trimText(text);
    if (!source) return [];
    const items = [];
    let current = '';
    let quoted = false;
    let sawDelimiter = false;
    for (let index = 0; index < source.length; index += 1) {
      const char = source[index];
      if (char === '"') {
        if (quoted && source[index + 1] === '"') {
          current += '"';
          index += 1;
        } else {
          quoted = !quoted;
        }
        continue;
      }
      if ((char === ',' || char === '\n' || char === '\r') && !quoted) {
        const item = trimText(current);
        if (item) items.push(item);
        current = '';
        sawDelimiter = true;
        continue;
      }
      current += char;
    }
    const last = trimText(current);
    if (last) items.push(last);
    return sawDelimiter ? items : [source];
  }

  function normalizeStringList(value) {
    if (Array.isArray(value)) return value.map((item) => trimText(item)).filter(Boolean);
    return parseQuotedStringList(value);
  }

  function normalizeJidListInput(value) {
    return [...new Set(normalizeStringList(value).map((item) => normalizeContactJid(item)).filter(Boolean))];
  }

  function normalizeMediaUploadValue(value, fieldName = 'media') {
    if (!value) return null;
    if (typeof value === 'string') {
      if (isHttpUrl(value)) {
        return { url: toHttpUrl(value, fieldName) };
      }
      const buffer = decodeBase64Buffer(value);
      return buffer && buffer.length ? buffer : null;
    }
    if (value && typeof value === 'object') {
      const httpUrl = trimText(value.url || value.imageUrl || value.mediaUrl);
      if (httpUrl) {
        return { url: toHttpUrl(httpUrl, fieldName) };
      }
      const buffer = decodeBase64Buffer(value.base64 || value.imageData || value.fileData || value.data);
      return buffer && buffer.length ? buffer : null;
    }
    return null;
  }

  function normalizeProductImages(req) {
    const values = [];
    const bodyImages = Array.isArray(req.body?.images) ? req.body.images : [];
    for (const item of bodyImages) {
      const upload = normalizeMediaUploadValue(item, 'images');
      if (upload) values.push(upload);
    }
    const singleSources = [
      requestValue(req, 'imageData'),
      requestValue(req, 'imageUrl'),
    ].filter((item) => item != null);
    const imageUrls = Array.isArray(req.body?.imageUrls) ? req.body.imageUrls : [];
    for (const item of [...singleSources, ...imageUrls]) {
      const upload = normalizeMediaUploadValue(item, 'images');
      if (upload) values.push(upload);
    }
    return values;
  }

  function normalizeProductPayload(req, requireImages = false) {
    const payload = {};
    const name = trimText(requestValue(req, 'name'));
    const retailerId = trimText(requestValue(req, 'retailerId'));
    const productUrl = trimText(requestValue(req, 'url'));
    const description = trimText(requestValue(req, 'description'));
    const currency = trimText(requestValue(req, 'currency')).toUpperCase();
    const originCountryCode = trimText(requestValue(req, 'originCountryCode')).toUpperCase();
    const priceRaw = requestValue(req, 'price');
    const images = normalizeProductImages(req);

    if (name) payload.name = name;
    if (retailerId) payload.retailerId = retailerId;
    if (productUrl) payload.url = productUrl;
    if (description) payload.description = description;
    if (currency) payload.currency = currency;
    if (trimText(priceRaw)) payload.price = Number(priceRaw);
    if (hasOwn(req.body || {}, 'isHidden')) payload.isHidden = parseBoolean(requestValue(req, 'isHidden'));
    if (originCountryCode) payload.originCountryCode = originCountryCode;
    if (images.length) payload.images = images;
    if (requireImages && !images.length) {
      throw new Error('images must contain at least one entry');
    }
    return payload;
  }

  function normalizeBusinessHours(value) {
    const hours = value && typeof value === 'object' ? value : null;
    if (!hours) return undefined;
    const timezone = trimText(hours.timezone);
    const days = (Array.isArray(hours.days) ? hours.days : [])
      .map((item) => {
        const day = trimText(item?.day).toLowerCase();
        const mode = trimText(item?.mode).toLowerCase();
        if (!day || !mode) return null;
        if (mode === 'specific_hours') {
          const openTimeInMinutes = trimText(item?.openTimeInMinutes);
          const closeTimeInMinutes = trimText(item?.closeTimeInMinutes);
          if (!openTimeInMinutes || !closeTimeInMinutes) return null;
          return { day, mode, openTimeInMinutes, closeTimeInMinutes };
        }
        return { day, mode };
      })
      .filter(Boolean);
    if (!timezone || !days.length) return undefined;
    return { timezone, days };
  }

  function normalizeLabelPayload(req) {
    const source = req.body?.label && typeof req.body.label === 'object' ? req.body.label : req.body || {};
    const payload = {};
    const id = trimText(source.id || source.labelId);
    const name = trimText(source.name);
    const colorRaw = source.color;
    if (id) payload.id = id;
    if (name) payload.name = name;
    if (colorRaw !== undefined && colorRaw !== null && trimText(colorRaw) !== '') {
      payload.color = Number(colorRaw);
    }
    if (hasOwn(source, 'deleted')) payload.deleted = parseBoolean(source.deleted);
    if (source.predefinedId !== undefined && source.predefinedId !== null && trimText(source.predefinedId) !== '') {
      payload.predefinedId = Number(source.predefinedId);
    }
    return payload;
  }

  function normalizeQuickReplyPayload(req) {
    const source = req.body?.quickReply && typeof req.body.quickReply === 'object' ? req.body.quickReply : req.body || {};
    return { ...source };
  }

  function pickContactName(contact) {
    return pickIdentityDisplayName(contact)
      || trimText(contact?.phone || contact?.pn || contact?.jid || contact?.id || '');
  }

  function normalizePrivacySettings(value) {
    const source = value && typeof value === 'object' ? value : {};
    const input = source.privacySettings && typeof source.privacySettings === 'object'
      ? source.privacySettings
      : source;
    const defaultDisappearing = source.defaultDisappearingMode && typeof source.defaultDisappearingMode === 'object'
      ? source.defaultDisappearingMode
      : {};
    return {
      last_seen: trimText(input.last) || 'all',
      profile_picture: trimText(input.profile) || 'all',
      status: trimText(input.status) || 'all',
      read_receipts: trimText(input.readreceipts) || 'all',
      groups_add: trimText(input.groupadd) || 'all',
      calls: trimText(input.calladd) || 'all',
      messages: trimText(input.messages) || 'all',
      online: trimText(input.online) || 'all',
      link_previews_disabled: typeof source.linkPreviewsDisabled === 'boolean' ? source.linkPreviewsDisabled : null,
      default_disappearing_mode: Number.isFinite(Number(defaultDisappearing.duration)) ? Number(defaultDisappearing.duration) : null,
      default_disappearing_set_at: defaultDisappearing.setAt || null,
    };
  }

  function normalizeBusinessProfile(value) {
    if (!value || typeof value !== 'object') return null;
    const businessHours = value.business_hours && typeof value.business_hours === 'object'
      ? {
          timezone: trimText(value.business_hours.timezone) || null,
          config: Array.isArray(value.business_hours.business_config)
            ? value.business_hours.business_config.map((item) => ({ ...item }))
            : [],
        }
      : null;
    return {
      wid: normalizeContactJid(value.wid),
      name: meaningfulDisplayName(value.displayName, value.name, value.businessName, value.verifiedName) || null,
      address: trimText(value.address) || null,
      description: trimText(value.description) || null,
      website: Array.isArray(value.website) ? value.website.map((item) => trimText(item)).filter(Boolean) : [],
      email: trimText(value.email) || null,
      category: trimText(value.category) || null,
      businessHours,
    };
  }

  function normalizeLiveContactProfile(sessionInfo, value) {
    const jid = normalizeContactJid(value?.jid);
    const derivedPhone = digitsOnly(value?.phoneNumber || '');
    let resolvedContact = null;
    try {
      const directory = readModel.getContactDirectoryForSession(sessionInfo.sessionId);
      resolvedContact = directory.byJid.get(jid) || directory.byPhone.get(derivedPhone) || null;
    } catch {}
    const phone = digitsOnly(resolvedContact?.phone || resolvedContact?.pn || derivedPhone || '');
    const normalizedBusinessProfile = normalizeBusinessProfile(value?.businessProfile);
    const businessLabel = identityBusinessProfileLabel(normalizedBusinessProfile || value?.businessProfile);
    const fallbackName = trimText(pickIdentityDisplayName([resolvedContact, value]) || businessLabel);
    const safeFallbackName = fallbackName && !isWeakIdentityLabel(fallbackName) && !isPhoneLikeLabel(fallbackName) ? fallbackName : null;
    return {
      id: jid,
      jid,
      phone: phone || null,
      name:
        pickIdentityDisplayName([resolvedContact, value])
        || safeFallbackName
        || (phone ? `+${phone}` : null)
        || (jid && jid.endsWith('@lid') ? (businessLabel || identityDirectFallbackLabel(jid)) : (jid ? jid.replace(/@.*/, '') : null)),
      verifiedName: trimText(resolvedContact?.verifiedName) || null,
      isBusiness: !!(resolvedContact?.isBusiness || value?.businessProfile),
      about: typeof value?.about === 'string' ? value.about : null,
      aboutSetAt: value?.aboutSetAt || null,
      profilePicture: value?.profilePicture || value?.profilePicUrl || resolvedContact?.profilePicture || resolvedContact?.profilePicUrl || null,
      profilePicUrl: value?.profilePicture || value?.profilePicUrl || resolvedContact?.profilePicture || resolvedContact?.profilePicUrl || null,
      pictureType: trimText(value?.pictureType) || 'image',
      disappearingDuration: Number.isFinite(Number(value?.disappearingDuration)) ? Number(value.disappearingDuration) : null,
      disappearingSetAt: value?.disappearingSetAt || null,
      businessProfile: normalizedBusinessProfile,
    };
  }

  function normalizeBotInfo(value) {
    const jid = normalizeContactJid(value?.jid);
    return {
      id: jid,
      jid,
      phone: digitsOnly(jid) || null,
      personaId: trimText(value?.personaId) || null,
    };
  }

  function normalizeProduct(value) {
    const source = value && typeof value === 'object' ? value : {};
    return {
      id: trimText(source.id) || null,
      name: trimText(source.name) || null,
      retailerId: trimText(source.retailerId) || null,
      url: trimText(source.url) || null,
      description: trimText(source.description) || null,
      price: Number.isFinite(Number(source.price)) ? Number(source.price) : null,
      currency: trimText(source.currency) || null,
      isHidden: !!source.isHidden,
      availability: trimText(source.availability) || null,
      imageUrls: source.imageUrls && typeof source.imageUrls === 'object' ? { ...source.imageUrls } : {},
      reviewStatus: source.reviewStatus && typeof source.reviewStatus === 'object' ? { ...source.reviewStatus } : {},
    };
  }

  function normalizeCollection(value) {
    const source = value && typeof value === 'object' ? value : {};
    return {
      id: trimText(source.id) || null,
      name: trimText(source.name) || null,
      status: source.status && typeof source.status === 'object'
        ? {
          status: trimText(source.status.status) || null,
          canAppeal: !!source.status.canAppeal,
        }
        : null,
      products: (Array.isArray(source.products) ? source.products : []).map((item) => normalizeProduct(item)),
    };
  }

  function normalizeOrderDetails(value) {
    const source = value && typeof value === 'object' ? value : {};
    const price = source.price && typeof source.price === 'object' ? source.price : {};
    return {
      price: {
        currency: trimText(price.currency) || null,
        total: Number.isFinite(Number(price.total)) ? Number(price.total) : null,
      },
      products: (Array.isArray(source.products) ? source.products : []).map((item) => ({
        id: trimText(item?.id) || null,
        imageUrl: trimText(item?.imageUrl) || null,
        name: trimText(item?.name) || null,
        quantity: Number.isFinite(Number(item?.quantity)) ? Number(item.quantity) : null,
        currency: trimText(item?.currency) || null,
        price: Number.isFinite(Number(item?.price)) ? Number(item.price) : null,
      })),
    };
  }

  function metadataIdentityAliases(...values) {
    const aliases = new Set();
    for (const value of values) {
      if (!value) continue;
      const source = value && typeof value === 'object' ? value : { id: value };
      [
        source.id,
        source.jid,
        source.lid,
      ].forEach((entry) => {
        const normalized = normalizeContactJid(entry);
        if (!normalized) return;
        aliases.add(normalized);
        const digits = digitsOnly(normalized);
        if (digits) aliases.add(digits);
      });
      [
        source.phoneNumber,
        source.phone,
        source.pn,
      ].forEach((entry) => {
        const digits = digitsOnly(entry);
        if (!digits) return;
        aliases.add(digits);
        aliases.add(normalizeContactJid(`${digits}@s.whatsapp.net`));
      });
    }
    return [...aliases];
  }

  function buildMetadataParticipantLookup(participants = []) {
    const map = new Map();
    for (const participant of Array.isArray(participants) ? participants : []) {
      for (const alias of metadataIdentityAliases(participant)) {
        if (!alias || map.has(alias)) continue;
        map.set(alias, participant);
      }
    }
    return map;
  }

  function resolveMetadataDirectoryContact(directory, ...records) {
    const byJid = directory?.byJid || new Map();
    const byPhone = directory?.byPhone || new Map();
    for (const alias of metadataIdentityAliases(...records)) {
      if (!alias) continue;
      if (alias.includes('@')) {
        const match = byJid.get(alias);
        if (match) return match;
        continue;
      }
      const match = byPhone.get(alias);
      if (match) return match;
    }
    return null;
  }

  function normalizeGroupMetadata(sessionInfo, user, metadata) {
    const groupId = normalizeContactJid(metadata?.id);
    let cached = null;
    if (groupId) {
      try {
        cached = readModel.getChatInfo({ sessionId: sessionInfo.sessionId, user, chatId: groupId });
      } catch {
        cached = null;
      }
    }
    let contactDirectory = { byJid: new Map(), byPhone: new Map() };
    try {
      contactDirectory = readModel.getContactDirectoryForSession(sessionInfo.sessionId);
    } catch {
      contactDirectory = { byJid: new Map(), byPhone: new Map() };
    }
    const cachedParticipants = buildMetadataParticipantLookup(cached?.participants || []);
    const contactsByJid = contactDirectory.byJid || new Map();
    const contactsByPhone = contactDirectory.byPhone || new Map();
    const rawParticipants = (metadata?.participants || []).map((item) => {
      const rawParticipantId = trimText(item.id || item.jid);
      const participantLid = normalizeContactJid(item.lid || (rawParticipantId.endsWith('@lid') ? rawParticipantId : ''));
      const participantPn = digitsOnly(item.phoneNumber || item.pn);
      const participantJid = normalizeContactJid(rawParticipantId || (participantPn ? `${participantPn}@s.whatsapp.net` : '') || participantLid);
      const cachedParticipant = metadataIdentityAliases(item, participantJid, participantPn)
        .map((alias) => cachedParticipants.get(alias))
        .find(Boolean) || null;
      // LID digits are NOT phone numbers: participants known only by
      // <lid>@lid (standard in LID-addressed groups) must not have their
      // LID digits projected as a phone — it would pollute phone/pn/
      // phoneNumber fields, the byPhone contact lookup, and "+LID" names.
      const jidDerivedPhone = participantJid.endsWith('@lid') ? '' : digitsOnly(participantJid);
      const phone = digitsOnly(participantPn || cachedParticipant?.phone || jidDerivedPhone);
      const resolvedContact =
        resolveMetadataDirectoryContact(contactDirectory, item, cachedParticipant, participantJid, participantLid, phone)
        || contactsByJid.get(participantJid)
        || (participantLid ? contactsByJid.get(participantLid) : null)
        || contactsByPhone.get(phone)
        || null;
      const adminState = String(item.admin || '').trim().toLowerCase();
      const participantName = pickIdentityDisplayName([resolvedContact, cachedParticipant, item]);
      return {
        id: participantJid,
        jid: participantJid,
        lid: participantLid || cachedParticipant?.lid || resolvedContact?.lid || null,
        pn: participantPn || cachedParticipant?.pn || resolvedContact?.pn || phone || null,
        phone: phone || null,
        phoneNumber: participantPn || cachedParticipant?.phoneNumber || resolvedContact?.phoneNumber || phone || null,
        name: participantName && !participantName.includes('@')
          ? participantName
          : ((phone ? `+${phone}` : null) || (participantJid.endsWith('@lid') ? 'Unknown' : participantJid.replace(/@.*/, ''))),
        isAdmin: adminState === 'admin' || adminState === 'superadmin',
        isSuperAdmin: adminState === 'superadmin',
        admin: adminState || null,
        profilePicture: cachedParticipant?.profilePicture || cachedParticipant?.profilePicUrl || resolvedContact?.profilePicture || resolvedContact?.profilePicUrl || null,
      };
    });
    const participants = [];
    const participantAliasMap = new Map();
    for (const item of rawParticipants) {
      const aliases = new Set();
      const add = (v) => {
        const s = trimText(v);
        if (s) aliases.add(s);
        const digits = digitsOnly(s);
        if (digits) {
          aliases.add(digits);
          aliases.add(`${digits}@s.whatsapp.net`);
        }
      };
      add(item.id);
      add(item.jid);
      add(item.lid);
      add(item.pn);
      add(item.phoneNumber);
      add(item.phone);
      let matchIdx = -1;
      for (const a of aliases) {
        if (participantAliasMap.has(a)) {
          matchIdx = participantAliasMap.get(a);
          break;
        }
      }
      if (matchIdx < 0) {
        const idx = participants.length;
        participants.push({ ...item });
        for (const a of aliases) participantAliasMap.set(a, idx);
      } else {
        const existing = participants[matchIdx];
        existing.isAdmin = existing.isAdmin || item.isAdmin;
        existing.isSuperAdmin = existing.isSuperAdmin || item.isSuperAdmin;
        if (!existing.isSuperAdmin && item.admin === 'superadmin') existing.admin = 'superadmin';
        else if (!existing.isAdmin && item.admin === 'admin') existing.admin = 'admin';
        if (!existing.phone && item.phone) existing.phone = item.phone;
        if (!existing.pn && item.pn) existing.pn = item.pn;
        if (!existing.lid && item.lid) existing.lid = item.lid;
        if (existing.id?.endsWith('@lid') && !item.id?.endsWith('@lid')) {
          existing.id = item.id;
          existing.jid = item.jid;
        }
        if ((!existing.name || existing.name === 'Unknown') && item.name && item.name !== 'Unknown') {
          existing.name = item.name;
        }
        if (!existing.profilePicture && item.profilePicture) {
          existing.profilePicture = item.profilePicture;
        }
        for (const a of aliases) participantAliasMap.set(a, matchIdx);
      }
    }
    return {
      id: groupId,
      name: trimText(metadata?.subject) || cached?.name || groupId,
      subject: trimText(metadata?.subject) || cached?.name || groupId,
      notify: trimText(metadata?.notify) || null,
      description: trimText(metadata?.desc),
      participantCount: participants.length,
      participantsCount: participants.length,
      participants,
      owner: normalizeContactJid(metadata?.owner),
      ownerPn: digitsOnly(metadata?.ownerPn) || null,
      ownerCountryCode: trimText(metadata?.owner_country_code) || null,
      subjectOwner: normalizeContactJid(metadata?.subjectOwner),
      subjectOwnerPn: digitsOnly(metadata?.subjectOwnerPn) || null,
      subjectTime: Number(metadata?.subjectTime || 0) || null,
      creation: Number(metadata?.creation || 0) || null,
      descOwner: normalizeContactJid(metadata?.descOwner),
      descOwnerPn: digitsOnly(metadata?.descOwnerPn) || null,
      descId: trimText(metadata?.descId) || null,
      descTime: Number(metadata?.descTime || 0) || null,
      restrict: !!metadata?.restrict,
      announce: !!metadata?.announce,
      isAnnouncement: !!metadata?.isCommunityAnnounce || !!metadata?.announce,
      memberAddMode: !!metadata?.memberAddMode,
      joinApproval: !!metadata?.joinApprovalMode,
      joinApprovalMode: !!metadata?.joinApprovalMode,
      linkedParent: metadata?.linkedParent || null,
      isCommunity: !!metadata?.isCommunity,
      isCommunityAnnounce: !!metadata?.isCommunityAnnounce,
      addressingMode: trimText(metadata?.addressingMode) || null,
      ephemeralDuration: metadata?.ephemeralDuration || 0,
      inviteCode: trimText(metadata?.inviteCode) || null,
      author: normalizeContactJid(metadata?.author),
      authorPn: digitsOnly(metadata?.authorPn) || null,
      size: Number(metadata?.size || participants.length || 0),
      profilePicture: cached?.profilePicture || cached?.profilePicUrl || null,
      profilePicUrl: cached?.profilePicture || cached?.profilePicUrl || null,
      picture: cached?.profilePicture || cached?.profilePicUrl || null,
    };
  }

  function normalizeCommunitySubgroups(sessionInfo, user, groups = []) {
    return (Array.isArray(groups) ? groups : [])
      .map((group) => normalizeGroupMetadata(sessionInfo, user, group))
      .filter((group) => !!group.id);
  }

  function normalizeCommunityMetadata(sessionInfo, user, metadata, linkedGroups = []) {
    const base = normalizeGroupMetadata(sessionInfo, user, metadata);
    const subgroups = normalizeCommunitySubgroups(sessionInfo, user, linkedGroups);
    const announcement = subgroups.find((group) => group.isCommunityAnnounce || group.isAnnouncement || group.announce) || null;
    const announcementGroup = announcement?.id || null;
    const communityName = meaningfulDisplayName(base.name, base.subject, announcement?.name, announcement?.subject)
      || trimText(base.name)
      || trimText(base.subject)
      || trimText(announcement?.name)
      || trimText(announcement?.subject)
      || base.id;
    return {
      ...base,
      name: communityName,
      subject: communityName,
      subgroups,
      linkedGroups: subgroups,
      groups: subgroups,
      announcementGroup,
      announcementId: announcementGroup,
    };
  }

  function normalizeNewsletterMetadata(metadata, fallback = {}, extras = {}) {
    const normalizedId = normalizeContactJid(metadata?.id || fallback?.id || fallback?.jid);
    const subscribers = Number(
      metadata?.subscribers
      ?? metadata?.thread_metadata?.subscribers_count
      ?? extras.subscribers
      ?? fallback?.subscribers
      ?? fallback?.subscribersCount
      ?? fallback?.followers
      ?? fallback?.participantCount
      ?? 0
    ) || 0;
    const adminCount = Number(extras.adminCount ?? fallback?.adminCount ?? 0) || 0;
    const observedParticipants = Array.isArray(extras.observedParticipants) ? extras.observedParticipants : [];
    const observedCount = observedParticipants.length;
    const inviteCode = trimText(metadata?.invite || metadata?.thread_metadata?.invite);
    const creationTime = Number(
      metadata?.creation_time
      ?? metadata?.thread_metadata?.creation_time
      ?? 0
    ) || null;
    const rawViewerRole = trimText(metadata?.viewer_metadata?.role || extras.viewerRole || '');
    const newsletterPicture = normalizeWhatsappDirectPath(
      metadata?.picture?.directPath
      || metadata?.picture?.direct_path
      || metadata?.thread_metadata?.picture?.directPath
      || metadata?.thread_metadata?.picture?.direct_path
      || fallback?.picture
      || fallback?.profilePicture
      || fallback?.profilePicUrl
    ) || null;
    return {
      id: normalizedId,
      jid: normalizedId,
      name: trimText(metadata?.name || metadata?.thread_metadata?.name) || trimText(fallback?.name) || normalizedId,
      subject: trimText(metadata?.name || metadata?.thread_metadata?.name) || trimText(fallback?.name) || normalizedId,
      description: trimText(metadata?.description || metadata?.thread_metadata?.description) || trimText(fallback?.description || fallback?.lastMessage?.text),
      owner: normalizeContactJid(metadata?.owner),
      invite: inviteCode || null,
      inviteCode: inviteCode || null,
      inviteLink: inviteCode ? `https://whatsapp.com/channel/${inviteCode}` : null,
      creationTime,
      createdAt: creationTime,
      subscribers,
      subscribersCount: subscribers,
      followers: subscribers,
      adminCount,
      participantCount: subscribers || observedCount,
      participantsCount: subscribers || observedCount,
      participantsObservedCount: observedCount,
      participants: observedParticipants,
      participantsObserved: observedParticipants,
      hasFullParticipantList: false,
      profilePicture: newsletterPicture,
      profilePicUrl: newsletterPicture,
      picture: newsletterPicture,
      verification: trimText(metadata?.verification) || null,
      muted: String(metadata?.mute_state || '').toLowerCase() === 'on' || String(metadata?.mute_state || '').toLowerCase() === 'muted',
      muteState: trimText(metadata?.mute_state).toUpperCase() || null,
      viewerRole: rawViewerRole || null,
      reactionCodes: Array.isArray(metadata?.reaction_codes) ? metadata.reaction_codes : [],
      threadMetadata: metadata?.thread_metadata || null,
    };
  }

  return {
    requestValue,
    trimText,
    parseBoolean,
    digitsOnly,
    sendRouteError,
    ensureSessionReady,
    sanitizeMentions,
    decodeBase64Buffer,
    toHttpUrl,
    isPrivateHostname,
    assertPublicHttpUrl,
    assertContentUrlsPublic,
    buildVcard,
    getQuotedMessageForSend,
    normalizeContactJid,
    extractInviteCode,
    normalizeParticipantList,
    normalizeContactType,
    normalizeInviteKind,
    routeErrorStatus,
    normalizeAdminRecoveryAction,
    normalizeAdminDebugAction,
    normalizeChatAction,
    normalizeMessageAction,
    normalizeReceiptType,
    hasOwn,
    normalizeResolvedMessageKey,
    getRawMessageReference,
    resolveMessageKeyInput,
    resolveMessageKeyList,
    resolveRawMessageInput,
    timestampFromRawMessage,
    normalizeStringList,
    normalizeJidListInput,
    normalizeMediaUploadValue,
    normalizeProductPayload,
    normalizeBusinessHours,
    normalizeLabelPayload,
    normalizeQuickReplyPayload,
    pickContactName,
    normalizePrivacySettings,
    normalizeBusinessProfile,
    normalizeLiveContactProfile,
    normalizeBotInfo,
    normalizeProduct,
    normalizeCollection,
    normalizeOrderDetails,
    normalizeGroupMetadata,
    normalizeCommunityMetadata,
    normalizeNewsletterMetadata,
  };
};
