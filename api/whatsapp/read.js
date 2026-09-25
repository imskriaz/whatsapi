const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');
const {
  areJidsSameUser,
  getAggregateResponsesInEventMessage,
  decryptPollVote,
  getAggregateVotesInPollMessage,
  getContentType,
  getKeyAuthor,
  isJidBroadcast,
  isJidGroup,
  isJidNewsletter,
  isJidStatusBroadcast,
  isLidUser,
  jidDecode,
  jidNormalizedUser,
  normalizeMessageContent,
  proto,
  sha256,
  updateMessageWithReaction,
  updateMessageWithEventResponse,
  updateMessageWithPollUpdate,
} = require('@whiskeysockets/baileys');
const Access = require('../core/access');
const Permissions = require('../core/permissions');
const globalDb = require('../core/db');
const { openCachedReadonlyDatabase } = require('../core/sqlite');
const { textValue, normalizeWhatsappDirectPath } = require('./text');
const {
  identityFallbackLabel,
  isPhoneLikeIdentityLabel,
  identityPhone,
  isWeakIdentityLabel,
  normalizeIdentityJid,
  pickIdentityDisplayName,
  pickIdentityNameText,
} = require('./identity');

function sessionDbPath(sessionId) {
  return path.join(process.cwd(), 'data', 'sessions', String(sessionId || ''), 'session.sqlite');
}

function openSessionProjectionDb(sessionId) {
  const file = sessionDbPath(sessionId);
  if (!fs.existsSync(file)) return null;
  try {
    return openCachedReadonlyDatabase(file);
  } catch {
    return null;
  }
}

function openWritableSessionProjectionDb(sessionId) {
  const file = sessionDbPath(sessionId);
  if (!fs.existsSync(file)) return null;
  try {
    return new Database(file);
  } catch {
    return null;
  }
}

function tableHasRows(db, tableName) {
  if (!db || !tableName) return false;
  try {
    const row = db.prepare(`SELECT 1 AS present FROM ${tableName} LIMIT 1`).get();
    return !!row?.present;
  } catch {
    return false;
  }
}

function tableExists(db, tableName) {
  if (!db || !tableName) return false;
  // sqlite_master probes were hit 2x per chat row (label lookups) plus every
  // authority probe per request — memoized per db handle with a short TTL so
  // schema changes converge quickly while hot paths stop re-querying.
  let cache = tableExistsMemo.get(db);
  if (!cache) {
    cache = new Map();
    tableExistsMemo.set(db, cache);
  }
  const hit = cache.get(tableName);
  if (hit && Date.now() - hit.at < TABLE_EXISTS_MEMO_TTL_MS) return hit.exists;
  let exists = false;
  try {
    const row = db.prepare(`
      SELECT 1 AS present
      FROM sqlite_master
      WHERE type = 'table' AND name = ?
      LIMIT 1
    `).get(tableName);
    exists = !!row?.present;
  } catch {
    exists = false;
  }
  cache.set(tableName, { exists, at: Date.now() });
  return exists;
}

const tableExistsMemo = new WeakMap();
const TABLE_EXISTS_MEMO_TTL_MS = 10000;

function reviveBufferJson(_key, value) {
  if (value?.type === 'Buffer') {
    if (Array.isArray(value.data)) return Buffer.from(value.data);
    if (typeof value.data === 'string') return Buffer.from(value.data, 'base64');
  }
  return value;
}

function parseJson(text, fallback = null) {
  try { return text ? JSON.parse(text, reviveBufferJson) : fallback; } catch { return fallback; }
}

function tsMs(value) {
  if (value == null) return null;
  if (typeof value === 'number') return value > 1e12 ? value : value * 1000;
  if (typeof value === 'string') {
    const numeric = Number(value);
    if (Number.isFinite(numeric)) return tsMs(numeric);
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  if (typeof value === 'object') return tsMs(value.value ?? value.low);
  return null;
}

function jid(value) {
  return normalizeIdentityJid(value);
}

function phone(value) {
  return identityPhone(value);
}

function pick(...values) {
  for (const value of values) {
    const text = textValue(value);
    if (text && text !== 'Unknown' && text !== '[object Object]') return text;
  }
  return null;
}

function pickIdentityText(...values) {
  const text = pick(...values);
  return text && !isWeakIdentityLabel(text) ? text : null;
}

function isPhoneLikeLabel(value) {
  return isPhoneLikeIdentityLabel(value);
}

function meaningfulName(...values) {
  return pickIdentityNameText(...values);
}

function projectedIdentityNameFromParts(parts = {}) {
  return pickIdentityDisplayName(parts) || null;
}

function fallbackDisplayNameForJid(value, { group = 'Group', newsletter = 'Channel', lid = '', unknown = 'Unknown' } = {}) {
  return identityFallbackLabel(value, { group, newsletter, lid, unknown });
}

function fallbackDirectIdentityLabel(value) {
  const normalized = jid(value || '');
  const directPhone = phone(normalized);
  if (directPhone) return `+${directPhone}`;
  return fallbackDisplayNameForJid(normalized || value);
}

function payloadItems(payload) {
  if (payload == null) return [];
  return Array.isArray(payload) ? payload : [payload];
}

function participantAliases(...records) {
  const aliases = new Set();
  for (const record of records) {
    if (!record) continue;
    const source = typeof record === 'object' ? record : { id: record };
    [
      source.id,
      source.jid,
      source.lid,
      source.pnJid,
      source.phoneNumber,
      source.pn,
      source.phone,
    ].forEach((value) => {
      const normalized = jid(value);
      if (normalized) aliases.add(normalized);
    });
  }
  return [...aliases];
}

function findParticipantBagKey(bag, ...records) {
  const aliases = participantAliases(...records);
  if (!bag?.size || !aliases.length) return aliases[0] || '';
  for (const [key, existing] of bag.entries()) {
    const existingAliases = participantAliases(key, existing);
    if (existingAliases.some((alias) => aliases.includes(alias))) {
      return key;
    }
  }
  return aliases[0] || '';
}

function removeParticipantFromBag(bag, ...records) {
  const aliases = participantAliases(...records);
  if (!bag?.size || !aliases.length) return;
  for (const [key, existing] of [...bag.entries()]) {
    const existingAliases = participantAliases(key, existing);
    if (existingAliases.some((alias) => aliases.includes(alias))) {
      bag.delete(key);
    }
  }
}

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

function sanitizeMediaFilename(filename, fallbackBase = 'media', mimeType = '') {
  const cleaned = String(filename || '')
    .replace(/[\\/:*?"<>|]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\.+$/, '');
  if (cleaned && !/\.enc$/i.test(cleaned)) {
    return cleaned;
  }
  const extension = extensionFromMimeType(mimeType);
  return extension ? `${fallbackBase}.${extension}` : fallbackBase;
}

function thumb(value, mime = 'image/jpeg') {
  if (!value) return null;
  if (typeof value === 'string') return value.startsWith('data:') ? value : `data:${mime};base64,${value}`;
  if (Buffer.isBuffer(value) || value instanceof Uint8Array) return `data:${mime};base64,${Buffer.from(value).toString('base64')}`;
  if (value?.type === 'Buffer' && typeof value.data === 'string') return `data:${mime};base64,${value.data}`;
  return null;
}

function sanitizeSessionIdentityName(value, sessionId = '') {
  const text = String(value || '').trim();
  if (!text) return null;
  const normalizedSessionId = String(sessionId || '').trim();
  if (normalizedSessionId && text === normalizedSessionId) return null;
  if (/^session_[a-z0-9_]+$/i.test(text)) return null;
  return text;
}

function enumName(values, value) {
  if (value == null || !values) return null;
  if (typeof value === 'string' && value.trim()) {
    const text = value.trim();
    if (/^\d+$/.test(text) && values[text] != null) {
      return String(values[text] || '').trim() || null;
    }
    return text;
  }
  return values[value] != null ? String(values[value] || '').trim() || null : null;
}

function humanizeEnumName(value, fallback = 'System message') {
  const text = String(value || '').trim();
  if (!text) return fallback;
  const normalized = text.replace(/_/g, ' ').toLowerCase();
  return normalized.charAt(0).toUpperCase() + normalized.slice(1);
}

function messageTextValue(value) {
  if (typeof value === 'string') return value.trim() || null;
  if (!value || typeof value !== 'object') return null;
  return pick(
    value.text,
    value.displayText,
    value.title,
    value.description,
    value.hydratedContentText,
    value.hydratedTitleText,
    value.hydratedFooterText,
    value.fallbackLg,
    value.fallbackLc,
    Array.isArray(value.params) ? value.params.join(' ') : null,
  );
}

function parseJsonMaybe(value) {
  if (typeof value !== 'string') return value;
  const text = value.trim();
  if (!text) return text;
  if ((text.startsWith('{') && text.endsWith('}')) || (text.startsWith('[') && text.endsWith(']'))) {
    try { return JSON.parse(text); } catch { return text; }
  }
  return text;
}

function isBaileysInfrastructureOnlyMessage(raw) {
  const message = raw?.raw && raw.raw.key ? raw.raw : raw;
  if (!message || typeof message !== 'object') return false;
  if (isInvisibleProtocolStubRaw(message)) return true;
  const root = normalizeMessageContent(message.message) || message.message || {};
  return !getContentType(root) && message.messageStubType == null;
}

const TIMELINE_VISIBLE_PROTOCOL_MESSAGE_TYPES = new Set([
  'INITIAL_SECURITY_NOTIFICATION_SETTING_SYNC',
]);

const TIMELINE_HIDDEN_MESSAGE_TYPES = new Set([
  'encEventResponseMessage',
  'secretEncryptedMessage',
]);

// Protocol stubs that WhatsApp Web renders as nothing (no bubble, no chat).
// Mirrors INVISIBLE_PROTOCOL_STUB_TYPES in runtime.js — keep both in sync.
const TIMELINE_INVISIBLE_STUB_TYPES = new Set([
  'E2E_ENCRYPTED',
  'E2E_ENCRYPTED_NOW',
  'CIPHERTEXT',
  'BIZ_COEX_PRIVACY_TRANSITION',
  'BIZ_COEX_PRIVACY_INIT',
  'BIZ_PRIVACY_MODE_TO_FB',
  'BIZ_PRIVACY_MODE_INIT_FB',
]);

function messageStubTypeName(raw = {}) {
  if (raw?.messageStubType == null && !raw?.messageStubTypeName) return null;
  return enumName(proto?.WebMessageInfo?.StubType, raw?.messageStubTypeName ?? raw?.messageStubType);
}

function isInvisibleProtocolStubRaw(raw = {}) {
  const stubType = messageStubTypeName(raw);
  if (!stubType || !TIMELINE_INVISIBLE_STUB_TYPES.has(stubType)) return false;
  const root = normalizeMessageContent(raw.message) || raw.message || {};
  return !getContentType(root);
}

function isTimelineHiddenProtocolMessage(raw) {
  const message = raw?.raw && raw.raw.key ? raw.raw : raw;
  if (!message || typeof message !== 'object') return false;
  const root = normalizeMessageContent(message.message) || message.message || {};
  const protocolType = enumName(proto?.Message?.ProtocolMessage?.Type, root?.protocolMessage?.type);
  return !!protocolType && !TIMELINE_VISIBLE_PROTOCOL_MESSAGE_TYPES.has(protocolType);
}

function isTimelineHiddenTransportMessage(raw) {
  const message = raw?.raw && raw.raw.key ? raw.raw : raw;
  if (!message || typeof message !== 'object') return false;
  const root = normalizeMessageContent(message.message) || message.message || {};
  const contentType = getContentType(root) || '';
  return TIMELINE_HIDDEN_MESSAGE_TYPES.has(contentType);
}

function isProjectedTimelineVisibleRow(row) {
  if (!row) return false;
  if (String(row.type || '') === 'poll_vote') return false;
  if (TIMELINE_HIDDEN_MESSAGE_TYPES.has(String(row.type || ''))) return false;
  const raw = normalizeProjectedRawMessage(row.payload) || parseJson(row.payload, null);
  if (isTimelineHiddenTransportMessage(raw)) return false;
  if (isTimelineHiddenProtocolMessage(raw)) return false;
  return !isBaileysInfrastructureOnlyMessage(raw);
}

function mapTemplateButtons(buttons = []) {
  return (Array.isArray(buttons) ? buttons : []).map((button) => {
    const quickReply = button?.quickReplyButton;
    if (quickReply) {
      return {
        type: 'quick_reply',
        index: Number(button?.index ?? 0) || 0,
        id: pick(quickReply.id),
        text: messageTextValue(quickReply.displayText),
      };
    }
    const urlButton = button?.urlButton;
    if (urlButton) {
      return {
        type: 'url',
        index: Number(button?.index ?? 0) || 0,
        text: messageTextValue(urlButton.displayText),
        url: messageTextValue(urlButton.url),
      };
    }
    const callButton = button?.callButton;
    if (callButton) {
      return {
        type: 'call',
        index: Number(button?.index ?? 0) || 0,
        text: messageTextValue(callButton.displayText),
        phoneNumber: messageTextValue(callButton.phoneNumber),
      };
    }
    return null;
  }).filter(Boolean);
}

function mapHydratedTemplateButtons(buttons = []) {
  return (Array.isArray(buttons) ? buttons : []).map((button) => {
    const quickReply = button?.quickReplyButton;
    if (quickReply) {
      return {
        type: 'quick_reply',
        index: Number(button?.index ?? 0) || 0,
        id: pick(quickReply.id),
        text: pick(quickReply.displayText),
      };
    }
    const urlButton = button?.urlButton;
    if (urlButton) {
      return {
        type: 'url',
        index: Number(button?.index ?? 0) || 0,
        text: pick(urlButton.displayText),
        url: pick(urlButton.url, urlButton.consentedUsersUrl),
      };
    }
    const callButton = button?.callButton;
    if (callButton) {
      return {
        type: 'call',
        index: Number(button?.index ?? 0) || 0,
        text: pick(callButton.displayText),
        phoneNumber: pick(callButton.phoneNumber),
      };
    }
    return null;
  }).filter(Boolean);
}

function interactiveHeaderMediaContent(content = null) {
  const header = content?.header;
  if (!header || typeof header !== 'object') return null;
  return header.documentMessage
    || header.imageMessage
    || header.videoMessage
    || header.locationMessage
    || null;
}

function interactiveHeaderText(header = null, headerMedia = null) {
  if (!header || typeof header !== 'object') return null;
  return pick(
    messageTextValue(header?.title),
    messageTextValue(header?.subtitle),
    messageTextValue(header),
    pick(headerMedia?.caption, headerMedia?.title, headerMedia?.displayName, headerMedia?.name)
  );
}

function mapInteractiveButtons(buttons = []) {
  return (Array.isArray(buttons) ? buttons : []).map((button, index) => {
    const params = parseJsonMaybe(button?.buttonParamsJson);
    const buttonType = pick(button?.name) || 'native_flow';
    return {
      type: buttonType,
      index: Number(index) || 0,
      id: pick(params?.id, params?.button_id, params?.flow_id, params?.option_id),
      text: pick(
        params?.display_text,
        params?.title,
        params?.text,
        params?.cta_text,
        params?.name
      ),
      url: pick(params?.url),
      phoneNumber: pick(params?.phone_number),
      rawParams: params && typeof params === 'object' ? params : null,
    };
  }).filter((button) => button.text || button.url || button.phoneNumber || button.id || button.rawParams);
}

function firstVcardField(vcard, key) {
  const text = String(vcard || '');
  if (!text) return null;
  // Property parameters may sit between the key and its colon, e.g.
  // TEL;type=CELL;type=VOICE;waid=8801628301525:+8801628301525
  const pattern = new RegExp(`(?:^|\\n)${key}(?:[^:\\n]*)?:([^\\n]+)`, 'i');
  const match = text.match(pattern);
  return match ? String(match[1] || '').trim() : null;
}

function parseContactCard(value) {
  if (!value || typeof value !== 'object') return null;
  const vcard = String(value.vcard || '').trim();
  const phoneFromVcard = firstVcardField(vcard, 'TEL');
  const nameFromVcard = firstVcardField(vcard, 'FN');
  const phoneNumber = phone(phoneFromVcard || value.waId || value.phoneNumber || value.displayName);
  return {
    displayName: pick(value.displayName, nameFromVcard, phoneNumber, 'Contact'),
    phone: phoneNumber,
    vcard: vcard || null,
  };
}

function reactionAuthor(entry, meJid = '') {
  const author = getKeyAuthor(entry?.key, meJid || 'me');
  return jidNormalizedUser(author || entry?.key?.participant || entry?.key?.remoteJid || '') || jid(author) || author || '';
}

function reactionSummary(list = [], meJid = '') {
  return (Array.isArray(list) ? list : []).map((entry) => {
    const emoji = pick(entry?.text) || '';
    const author = reactionAuthor(entry, meJid);
    return {
      emoji,
      sender: author || null,
      fromMe: !!(entry?.key?.fromMe || (author && meJid && areJidsSameUser(author, meJid))),
      messageId: pick(entry?.key?.id),
    };
  }).filter((entry) => entry.emoji);
}

function normalizeEventResponseType(value) {
  const raw = value && typeof value === 'object'
    ? (value.eventResponse ?? value.response ?? value.type ?? value.name ?? value.value)
    : value;
  if (Number(raw) === 1) return 'going';
  if (Number(raw) === 2) return 'not_going';
  if (Number(raw) === 3) return 'maybe';
  const text = String(raw || '').trim().toUpperCase();
  if (text === 'GOING') return 'going';
  if (text === 'NOT_GOING') return 'not_going';
  if (text === 'MAYBE') return 'maybe';
  return '';
}

function directChat(chatId) {
  return !!chatId && !isJidGroup(chatId) && !isJidNewsletter(chatId) && !isBroadcastJid(chatId);
}

function directContactAlias(...values) {
  for (const value of values) {
    const normalized = jid(value);
    if (normalized && directChat(normalized)) return normalized;
  }
  return '';
}

function directPnAliasForLid(remoteJid, remoteJidAlt) {
  const lidJid = jid(remoteJid);
  if (!isLidUser(lidJid)) return '';
  const alternate = jid(remoteJidAlt);
  if (!alternate || isLidUser(alternate) || !directChat(alternate)) return '';
  return alternate;
}

function isBroadcastJid(chatId) {
  const raw = jid(chatId);
  return !!raw && (isJidBroadcast(raw) || isJidStatusBroadcast(raw));
}

function betterId(a, b) {
  if (!a) return b || '';
  if (!b) return a || '';
  if (a.endsWith('@lid') && !b.endsWith('@lid')) return b;
  return a;
}

function textForType(type) {
  return ({
    image: 'Photo',
    video: 'Video',
    audio: 'Audio',
    ptt: 'Voice message',
    document: 'Document',
    sticker: 'Sticker',
    location: 'Location',
    live_location: 'Live location',
    contact: 'Contact',
    contacts: 'Contacts',
    poll: 'Poll',
    poll_vote: 'Poll vote',
    reaction: 'Reaction',
    button_reply: 'Button reply',
    buttons: 'Buttons',
    list: 'List',
    list_reply: 'List reply',
    product: 'Product',
    request_phone_number: 'Phone number request',
    share_phone_number: 'Phone number share',
    limit_sharing: 'Sharing setting',
    revoked: 'Message deleted',
    group_invite: 'Group invite',
    event: 'Event',
    pin: 'Pinned message',
    keep_in_chat: 'Kept in chat',
    scheduled_call: 'Scheduled call',
    system: 'System message',
    template: 'Template',
    interactive: 'Interactive message',
  })[type] || null;
}

function normalizeProjectedStoredType(type) {
  const rawType = String(type || '').trim();
  if (!rawType) return 'unknown';
  switch (rawType) {
    case 'buttonsResponseMessage':
    case 'templateButtonReplyMessage':
      return 'button_reply';
    case 'listResponseMessage':
      return 'list_reply';
    case 'buttonsMessage':
      return 'buttons';
    case 'listMessage':
      return 'list';
    case 'interactiveMessage':
      return 'interactive';
    case 'templateMessage':
      return 'template';
    case 'documentWithCaptionMessage':
      return 'document';
    default:
      return rawType.replace(/Message$/, '') || 'unknown';
  }
}

function emptyState() {
  return {
    lastEventId: 0,
    contactAlias: new Map(),
    contacts: new Map(),
    contactDirectory: null,
    chatAlias: new Map(),
    chats: new Map(),
    participants: new Map(),
    newsletterParticipants: new Map(),
    messages: new Map(),
    chatMessages: new Map(),
    chatMessageLookup: new Map(),
    orderedChatIds: null,
    orderedContacts: null,
    orderedChatMessages: new Map(),
    metrics: null,
  };
}

function createEmptyMetrics() {
  return {
    version: 1,
    total: 0,
    sent: 0,
    received: 0,
    daily: new Map(),
    hourly: new Map(),
  };
}

function addToMap(map, key, amount = 1) {
  map.set(key, (map.get(key) || 0) + amount);
}

function dayBucketStart(timestamp) {
  return Math.floor(Number(timestamp || 0) / 86400000) * 86400000;
}

function hourBucketStart(timestamp) {
  return Math.floor(Number(timestamp || 0) / 3600000) * 3600000;
}

function addMessageToMetrics(metrics, message, chatId) {
  const timestamp = Number(message?.timestamp || 0);
  if (!Number.isFinite(timestamp) || timestamp <= 0) return;

  metrics.total += 1;
  if (message?.fromMe) metrics.sent += 1;
  else metrics.received += 1;

  const day = dayBucketStart(timestamp);
  const dayEntry = metrics.daily.get(day) || {
    total: 0,
    sent: 0,
    received: 0,
    chats: new Set(),
  };
  dayEntry.total += 1;
  if (message?.fromMe) dayEntry.sent += 1;
  else dayEntry.received += 1;
  if (chatId) dayEntry.chats.add(chatId);
  metrics.daily.set(day, dayEntry);

  addToMap(metrics.hourly, hourBucketStart(timestamp), 1);
}

function invalidateChatOrdering(state, chatId = null) {
  state.orderedChatIds = null;
  if (chatId) state.orderedChatMessages.delete(chatId);
}

function invalidateContactOrdering(state) {
  state.orderedContacts = null;
  state.contactDirectory = null;
}

function ensureMessageMetrics(state) {
  if (state.metrics?.version === 1) return state.metrics;

  const metrics = createEmptyMetrics();
  for (const message of state.messages.values()) {
    addMessageToMetrics(metrics, message, message?.chatId || null);
  }
  state.metrics = metrics;
  return metrics;
}

function bindContact(state, aliases, patch = {}) {
  const directAliases = [...new Set((aliases || [])
    .map((value) => directContactAlias(value))
    .filter(Boolean))];
  const phoneAlias = directContactAlias(patch.phone);
  const pnAlias = directContactAlias(patch.pnJid);
  const lidAlias = directContactAlias(patch.lid);
  const clean = [...new Set([patch.canonicalJid, ...directAliases, phoneAlias, pnAlias, lidAlias].map((value) => directContactAlias(value)).filter(Boolean))];
  let canonical = clean.reduce((acc, value) => betterId(acc, state.contactAlias.get(value) || value), directContactAlias(patch.canonicalJid) || '');
  if (!canonical) return '';
  let base = state.contacts.get(canonical) || { jid: canonical };
  for (const alias of clean) {
    const previous = state.contactAlias.get(alias);
    if (previous && previous !== canonical) {
      base = { ...(state.contacts.get(previous) || {}), ...base, jid: canonical };
      state.contacts.delete(previous);
      for (const [k, v] of state.contactAlias.entries()) if (v === previous) state.contactAlias.set(k, canonical);
    }
  }
  const next = {
    jid: canonical,
    phone: phone(patch.phone || patch.pnJid || canonical) || base.phone || null,
    pnJid: betterId(jid(patch.pnJid), base.pnJid),
    lid: betterId(jid(patch.lid), base.lid),
    name: patch.nameSource === 'contact-sync'
      ? (meaningfulName(patch.name, base.name) || pickIdentityText(patch.name, base.name))
      : (meaningfulName(base.name, patch.name) || pickIdentityText(base.name, patch.name)),
    shortName: pick(patch.shortName, base.shortName),
    verifiedName: pick(patch.verifiedName, base.verifiedName),
    about: pick(patch.about, base.about) || '',
    profilePicture: pick(patch.profilePicture, base.profilePicture),
    isBusiness: patch.isBusiness != null ? !!patch.isBusiness : !!base.isBusiness,
  };
  state.contacts.set(canonical, next);
  for (const alias of [...new Set([canonical, ...clean])]) state.contactAlias.set(alias, canonical);
  invalidateContactOrdering(state);
  return canonical;
}

function bindChat(state, aliases, patch = {}) {
  const clean = [...new Set((aliases || []).map(jid).filter(Boolean))];
  let canonical = clean.reduce((acc, value) => betterId(acc, state.chatAlias.get(value) || value), patch.id || '');
  if (!canonical) return '';
  let base = state.chats.get(canonical) || { id: canonical };
  for (const alias of clean) {
    const previous = state.chatAlias.get(alias);
    if (previous && previous !== canonical) {
      const prevChat = state.chats.get(previous) || {};
      base = { ...prevChat, ...base, id: canonical };
      state.chats.delete(previous);
      if (state.participants.has(previous)) {
        const target = state.participants.get(canonical) || new Map();
        for (const [k, v] of state.participants.get(previous).entries()) target.set(k, v);
        state.participants.set(canonical, target);
        state.participants.delete(previous);
      }
      if (state.chatMessages.has(previous)) {
        const ids = state.chatMessages.get(canonical) || [];
        const merged = [...new Set([...ids, ...state.chatMessages.get(previous)])];
        state.chatMessages.set(canonical, merged);
        state.chatMessages.delete(previous);
      }
      if (state.chatMessageLookup.has(previous)) {
        const target = state.chatMessageLookup.get(canonical) || new Set();
        for (const id of state.chatMessageLookup.get(previous).values()) target.add(id);
        state.chatMessageLookup.set(canonical, target);
        state.chatMessageLookup.delete(previous);
      }
      for (const msg of state.messages.values()) if (msg.chatId === previous) msg.chatId = canonical;
      for (const [k, v] of state.chatAlias.entries()) if (v === previous) state.chatAlias.set(k, canonical);
      invalidateChatOrdering(state, previous);
    }
  }
  const next = {
    id: canonical,
    name: pick(patch.name, base.name),
    description: pick(patch.description, base.description),
    phone: phone(patch.phone || canonical) || base.phone || null,
    isGroup: patch.isGroup != null ? !!patch.isGroup : !!base.isGroup,
    isNewsletter: patch.isNewsletter != null ? !!patch.isNewsletter : !!base.isNewsletter,
    linkedParent: jid(patch.linkedParent || base.linkedParent || ''),
    isParentGroup: patch.isParentGroup != null ? !!patch.isParentGroup : !!base.isParentGroup,
    isDefaultSubgroup: patch.isDefaultSubgroup != null ? !!patch.isDefaultSubgroup : !!base.isDefaultSubgroup,
    isCommunityAnnounce: patch.isCommunityAnnounce != null ? !!patch.isCommunityAnnounce : !!base.isCommunityAnnounce,
    announce: patch.announce != null ? !!patch.announce : !!base.announce,
    restrict: patch.restrict != null ? !!patch.restrict : !!base.restrict,
    memberAddMode: patch.memberAddMode != null ? !!patch.memberAddMode : !!base.memberAddMode,
    joinApprovalMode: patch.joinApprovalMode != null ? !!patch.joinApprovalMode : !!base.joinApprovalMode,
    inviteCode: pick(patch.inviteCode, base.inviteCode),
    unreadCount: patch.unreadCount != null ? Number(patch.unreadCount) : Number(base.unreadCount || 0),
    conversationTimestamp: Math.max(Number(base.conversationTimestamp || 0), Number(patch.conversationTimestamp || 0)) || null,
    lastMessageId: patch.lastMessageId || base.lastMessageId || null,
    lastMessageTimestamp: Math.max(Number(base.lastMessageTimestamp || 0), Number(patch.lastMessageTimestamp || 0)) || null,
    lastMessagePreview: pick(patch.lastMessagePreview, base.lastMessagePreview),
    lastMessageType: pick(patch.lastMessageType, base.lastMessageType),
    archived: patch.archived != null ? !!patch.archived : !!base.archived,
    pinned: patch.pinned != null ? !!patch.pinned : !!base.pinned,
    profilePicture: pick(patch.profilePicture, base.profilePicture),
  };
  state.chats.set(canonical, next);
  for (const alias of [...new Set([canonical, ...clean])]) state.chatAlias.set(alias, canonical);
  invalidateChatOrdering(state, canonical);
  return canonical;
}

function parseQuoted(info) {
  const quoted = info?.quotedMessage;
  if (!quoted) return null;
  const root = normalizeMessageContent(quoted) || quoted;
  const type = detectType(root);
  return { id: info.stanzaId || null, sender: jid(info.participant), type, text: pick(root.conversation, root.extendedTextMessage?.text, textForType(type)) };
}

function parseMentions(info) {
  const mentioned = Array.isArray(info?.mentionedJid) ? info.mentionedJid : [];
  return [...new Set(mentioned.map((item) => jid(item)).filter(Boolean))];
}

function pollCreationContent(rawMessage) {
  const root = normalizeMessageContent(rawMessage?.message) || rawMessage?.message || {};
  return root.pollCreationMessage || root.pollCreationMessageV2 || root.pollCreationMessageV3 || null;
}

function pollSelectableOptionsCount(poll) {
  return Number(
    poll?.selectableOptionsCount
    || poll?.selectableCount
    || 0
  ) || 0;
}

function normalizePollMessageSecret(value) {
  if (Buffer.isBuffer(value)) return value;
  if (value instanceof Uint8Array) return Buffer.from(value);
  if (value?.type === 'Buffer' && Array.isArray(value.data)) return Buffer.from(value.data);
  if (value?.type === 'Buffer' && typeof value.data === 'string') return Buffer.from(value.data, 'base64');
  if (typeof value !== 'string') return null;
  const text = value.trim();
  if (!text) return null;
  try {
    const secret = Buffer.from(text, 'base64');
    return secret.length ? secret : null;
  } catch {
    return null;
  }
}

function normalizePollVoteCipherVote(vote = null) {
  if (!vote || typeof vote !== 'object') return null;
  if (Array.isArray(vote.selectedOptions)) return vote;
  const encPayload = normalizePollMessageSecret(vote.encPayload);
  const encIv = normalizePollMessageSecret(vote.encIv);
  if (!encPayload || !encIv) return null;
  return {
    ...vote,
    encPayload,
    encIv,
  };
}

function pollOptionLabels(poll) {
  return (Array.isArray(poll?.options) ? poll.options : [])
    .map((option) => projectedPollOptionLabel(option))
    .filter(Boolean);
}

function aggregatePollResultsFromRaw(rawMessage, meJid = '') {
  const poll = pollCreationContent(rawMessage);
  if (!poll) return { options: [], totalVoters: 0 };
  const aggregateSource = {
    message: rawMessage?.message || {},
    pollUpdates: Array.isArray(rawMessage?.pollUpdates) ? rawMessage.pollUpdates : [],
  };
  const options = getAggregateVotesInPollMessage(aggregateSource, meJid).map((entry) => ({
    option: entry?.name || 'Unknown',
    votes: (entry?.voters || []).map((value) => {
      const normalized = jidNormalizedUser(value || '');
      return normalized && meJid && normalized === meJid ? 'You' : (normalized || value || '');
    }),
    count: Array.isArray(entry?.voters) ? entry.voters.length : 0,
  }));
  const totalVoters = new Set(options.flatMap((entry) => entry.votes || []).filter(Boolean)).size;
  return { options, totalVoters };
}

function pollContentFromRaw(rawMessage, meJid = '') {
  const poll = pollCreationContent(rawMessage);
  if (!poll) return null;
  const results = aggregatePollResultsFromRaw(rawMessage, meJid);
  return {
    question: String(poll?.name || 'Poll'),
    options: pollOptionLabels(poll),
    selectableOptionsCount: pollSelectableOptionsCount(poll),
    totalVoters: results.totalVoters,
    results: results.options,
  };
}

function aggregateEventResponsesFromRaw(rawMessage, meJid = '') {
  const responses = getAggregateResponsesInEventMessage({
    eventResponses: Array.isArray(rawMessage?.eventResponses) ? rawMessage.eventResponses : [],
  }, meJid).map((entry) => ({
    response: normalizeEventResponseType(entry?.response),
    responders: (entry?.responders || []).map((value) => {
      const normalized = jidNormalizedUser(value || '');
      return normalized && meJid && normalized === meJid ? 'You' : (normalized || value || '');
    }).filter(Boolean),
    count: Array.isArray(entry?.responders) ? entry.responders.length : 0,
  })).filter((entry) => entry.response);
  const totalResponses = new Set(
    responses.flatMap((entry) => entry.responders || []).filter(Boolean)
  ).size;
  return { responses, totalResponses };
}

function addCreatorGoingResponse(responseData, creatorResponder = null) {
  if (!creatorResponder) return responseData || { responses: [], totalResponses: 0 };
  const responses = Array.isArray(responseData?.responses)
    ? responseData.responses.map((entry) => ({
      response: entry.response,
      responders: Array.isArray(entry.responders) ? [...entry.responders] : [],
      count: Number(entry.count || 0) || 0,
    }))
    : [];
  const order = ['going', 'maybe', 'not_going'];
  for (const response of order) {
    if (!responses.some((entry) => entry.response === response)) {
      responses.push({ response, responders: [], count: 0 });
    }
  }
  const creatorKey = pollVoteIdentityKey(creatorResponder);
  const existing = responses.some((entry) => (entry.responders || []).some((responder) => {
    const key = pollVoteIdentityKey(responder);
    return key && creatorKey && key === creatorKey;
  }));
  if (!existing) {
    const going = responses.find((entry) => entry.response === 'going');
    if (going) {
      going.responders.unshift(creatorResponder);
      going.count = going.responders.length;
    }
  }
  const totalResponses = new Set(
    responses.flatMap((entry) => entry.responders || []).map(pollVoteIdentityKey).filter(Boolean)
  ).size;
  return { responses, totalResponses };
}

function eventContentFromRaw(rawMessage, meJid = '', creatorResponder = null) {
  const root = normalizeMessageContent(rawMessage?.message) || rawMessage?.message || {};
  const eventMessage = root?.eventMessage || null;
  if (!eventMessage) return null;
  const responseData = addCreatorGoingResponse(aggregateEventResponsesFromRaw(rawMessage, meJid), creatorResponder);
  return {
    name: pick(eventMessage?.name),
    description: pick(eventMessage?.description),
    joinLink: pick(eventMessage?.joinLink),
    startTime: tsMs(eventMessage?.startTime),
    endTime: tsMs(eventMessage?.endTime),
    isCanceled: !!eventMessage?.isCanceled,
    extraGuestsAllowed: !!eventMessage?.extraGuestsAllowed,
    isScheduleCall: !!eventMessage?.isScheduleCall,
    hasReminder: !!eventMessage?.hasReminder,
    reminderOffsetSec: Number(eventMessage?.reminderOffsetSec || 0) || 0,
    location: eventMessage?.location ? {
      degreesLatitude: eventMessage.location.degreesLatitude,
      degreesLongitude: eventMessage.location.degreesLongitude,
      name: pick(eventMessage.location.name),
      address: pick(eventMessage.location.address),
    } : null,
    responses: responseData.responses,
    totalResponses: responseData.totalResponses,
  };
}

function pollUpdateRowsFromRaw(rawMessage, meJid = '') {
  const poll = pollCreationContent(rawMessage);
  if (!poll || !Array.isArray(rawMessage?.pollUpdates) || !rawMessage.pollUpdates.length) return [];
  const aggregateSource = { message: rawMessage?.message || {}, pollUpdates: [] };
  for (const update of rawMessage.pollUpdates) {
    if (!update?.pollUpdateMessageKey || !update?.vote) continue;
    try {
      updateMessageWithPollUpdate(aggregateSource, update);
    } catch {}
  }
  const rows = [];
  for (const update of aggregateSource.pollUpdates || []) {
    const voterJid = jidNormalizedUser(getKeyAuthor(update?.pollUpdateMessageKey, meJid) || '')
      || String(getKeyAuthor(update?.pollUpdateMessageKey, meJid) || '').trim();
    if (!voterJid) continue;
    for (const option of Array.isArray(update?.vote?.selectedOptions) ? update.vote.selectedOptions : []) {
      const optionValue = String(
        Buffer.isBuffer(option) || option instanceof Uint8Array
          ? Buffer.from(option).toString('base64')
          : option
      ).trim();
      if (!optionValue) continue;
      rows.push({
        voter_jid: voterJid,
        option_value: optionValue,
        timestamp: Number(update?.senderTimestampMs || 0) || 0,
      });
    }
  }
  return rows;
}

function pollResultsFromVoteRows(db, chatId, poll, projectedRows = [], rawRows = [], meJid = '') {
  const optionDefinitions = Array.isArray(poll?.options) ? poll.options : [];
  const grouped = new Map();
  for (const label of pollOptionLabels(poll)) {
    if (!grouped.has(label)) grouped.set(label, { option: label, votes: [], voterKeys: new Set() });
  }

  const projectedByVoter = new Map();
  const rawByVoter = new Map();
  const addVote = (target, row) => {
    const voterJid = jidNormalizedUser(row?.voter_jid || '') || String(row?.voter_jid || '').trim();
    const selectedValue = String(row?.option_value || '').trim();
    if (!voterJid || !selectedValue) return;
    const key = pollVoteIdentityKey({ jid: voterJid }) || voterJid.toLowerCase();
    const current = target.get(key) || { voterJid, selectedValues: [] };
    if (!current.selectedValues.includes(selectedValue)) current.selectedValues.push(selectedValue);
    target.set(key, current);
  };
  for (const row of rawRows) addVote(rawByVoter, row);
  for (const row of projectedRows) addVote(projectedByVoter, row);

  const byVoter = new Map(rawByVoter);
  for (const [key, value] of projectedByVoter.entries()) byVoter.set(key, value);

  for (const vote of byVoter.values()) {
    const voter = projectedPollVoterOut(db, chatId, vote.voterJid, meJid);
    if (!voter) continue;
    const voterKey = pollVoteIdentityKey(voter) || pollVoteIdentityKey({ jid: vote.voterJid });
    for (const selectedValue of vote.selectedValues) {
      const optionLabel = findProjectedPollOptionLabel(optionDefinitions, selectedValue) || selectedValue || 'Unknown';
      const entry = grouped.get(optionLabel) || { option: optionLabel, votes: [], voterKeys: new Set() };
      if (!voterKey || !entry.voterKeys.has(voterKey)) {
        entry.votes.push(voter);
        if (voterKey) entry.voterKeys.add(voterKey);
      }
      grouped.set(optionLabel, entry);
    }
  }

  const options = [...grouped.values()].map((entry) => ({
    option: entry.option,
    votes: entry.votes,
    count: entry.votes.length,
  }));
  const totalVoters = new Set(
    options.flatMap((entry) => entry.votes || []).map(pollVoteIdentityKey).filter(Boolean)
  ).size;

  return { options, totalVoters };
}

function projectedPollResultsForMessage(db, chatId, messageId, poll, meJid = '', rawMessage = null) {
  if (!db || !poll || !tableExists(db, 'proj_poll_vote')) return null;
  let rows = [];
  try {
    rows = db.prepare(`
      SELECT voter_jid, option_value, timestamp
      FROM proj_poll_vote
      WHERE message_id = ?
      ORDER BY COALESCE(timestamp, 0) ASC, voter_jid ASC, option_value ASC
    `).all(String(messageId || '').trim());
  } catch {
    return null;
  }

  return pollResultsFromVoteRows(db, chatId, poll, rows, pollUpdateRowsFromRaw(rawMessage, meJid), meJid);
}

function projectedEventCreatorResponder(db, row, meJid = '') {
  if (!row) return null;
  const senderJid = row.from_me
    ? meJid
    : (row.sender_pn_jid || row.sender_jid || row.sender_lid || row.sender_phone);
  const resolved = projectedPollVoterOut(db, row.chat_id, senderJid, meJid);
  if (resolved) return resolved;
  const fallbackPhone = phone(row.sender_phone || senderJid) || null;
  return {
    jid: jidNormalizedUser(senderJid || '') || senderJid || '',
    name: row.from_me ? 'You' : (meaningfulName(row.sender_name) || (fallbackPhone ? `+${fallbackPhone}` : null) || fallbackDisplayNameForJid(senderJid) || 'Participant'),
    phone: fallbackPhone,
    profilePicture: null,
    profilePicUrl: null,
  };
}

function projectedEventResponsesForMessage(db, chatId, messageId, meJid = '', creatorResponder = null) {
  if (!db || !tableExists(db, 'proj_event_response')) return null;
  let rows = [];
  try {
    rows = db.prepare(`
      SELECT participant_jid, response_type, timestamp
      FROM proj_event_response
      WHERE message_id = ?
      ORDER BY COALESCE(timestamp, 0) ASC, participant_jid ASC
    `).all(String(messageId || '').trim());
  } catch {
    return null;
  }

  const order = ['going', 'maybe', 'not_going'];
  const grouped = new Map(order.map((response) => [response, { response, responders: [] }]));
  for (const row of rows) {
    const response = normalizeEventResponseType(row.response_type);
    if (!response) continue;
    const responder = projectedPollVoterOut(db, chatId, row.participant_jid, meJid);
    const entry = grouped.get(response) || { response, responders: [] };
    if (responder) entry.responders.push(responder);
    grouped.set(response, entry);
  }

  const responses = [...grouped.values()].map((entry) => ({
    response: entry.response,
    responders: entry.responders,
    count: entry.responders.length,
  }));
  const totalResponses = new Set(
    responses.flatMap((entry) => entry.responders || []).map(pollVoteIdentityKey).filter(Boolean)
  ).size;
  return addCreatorGoingResponse({ responses, totalResponses }, creatorResponder);
}

function messageAuthorJid(messageKey, meJid = '') {
  return jidNormalizedUser(getKeyAuthor(messageKey, jidNormalizedUser(meJid || '')) || '');
}

function pollDecryptAuthorJid(messageKey, meJid = '') {
  if (messageKey?.fromMe) return jidNormalizedUser(meJid || '');
  if (String(messageKey?.addressingMode || '').trim().toLowerCase() === 'lid') {
    return jidNormalizedUser(messageKey?.participant || messageKey?.remoteJid || '');
  }
  return jidNormalizedUser(
    messageKey?.participantAlt
    || messageKey?.remoteJidAlt
    || messageKey?.participant
    || messageKey?.remoteJid
    || ''
  );
}

function normalizePollCreationMessageKey(messageKey, voteMessageKey, meJid = '') {
  if (!messageKey || typeof messageKey !== 'object') return messageKey || null;
  const normalized = { ...messageKey };
  if (!voteMessageKey?.fromMe) {
    normalized.fromMe = !normalized.fromMe
      ? areJidsSameUser(normalized.participant || normalized.remoteJid, meJid)
      : false;
    if (!normalized.participant && normalized.fromMe) {
      normalized.participant = voteMessageKey.participant || voteMessageKey.remoteJid;
    } else if (normalized.participant && normalized.participant !== voteMessageKey.remoteJid) {
      normalized.remoteJid = voteMessageKey.remoteJid;
    }
  }
  return normalized;
}

function sessionMeJid(summary) {
  const digits = phone(summary?.phoneNumber);
  return digits ? jidNormalizedUser(`${digits}@s.whatsapp.net`) : '';
}

function decodePollUpdate(rawPollMessage, rawVoteMessage, meJid = '') {
  const pollKey = rawPollMessage?.key || {};
  const pollSecret = normalizePollMessageSecret(rawPollMessage?.message?.messageContextInfo?.messageSecret || null);
  const root = normalizeMessageContent(rawVoteMessage?.message) || rawVoteMessage?.message || {};
  const update = root.pollUpdateMessage || null;
  const updateVote = normalizePollVoteCipherVote(update?.vote || null);
  if (!update || !updateVote) return null;

  if (Array.isArray(updateVote.selectedOptions)) {
    return {
      pollUpdateMessageKey: rawVoteMessage?.key || null,
      vote: updateVote,
      senderTimestampMs: tsMs(update?.senderTimestampMs) || Number(update?.senderTimestampMs || 0) || null,
    };
  }

  if (!pollSecret || !updateVote.encPayload || !updateVote.encIv) return null;

  const creationKey = normalizePollCreationMessageKey(update?.pollCreationMessageKey || null, rawVoteMessage?.key || {}, meJid) || pollKey;
  const pollMsgId = String(creationKey?.id || pollKey.id || '').trim();
  const pollCreatorJid = pollDecryptAuthorJid(creationKey, meJid);
  const voterJid = pollDecryptAuthorJid(rawVoteMessage?.key || {}, meJid);
  if (!pollMsgId || !pollCreatorJid || !voterJid) return null;

  try {
    const vote = decryptPollVote(updateVote, {
      pollEncKey: pollSecret,
      pollCreatorJid,
      pollMsgId,
      voterJid,
    });
    return {
      pollUpdateMessageKey: rawVoteMessage?.key || null,
      vote,
      senderTimestampMs: tsMs(update?.senderTimestampMs) || Number(update?.senderTimestampMs || 0) || null,
    };
  } catch {
    return null;
  }
}

function rawPollUpdateToAggregateUpdate(rawPollMessage, rawVoteMessage, meJid = '') {
  const root = normalizeMessageContent(rawVoteMessage?.message) || rawVoteMessage?.message || {};
  const update = root?.pollUpdateMessage || null;
  if (!update) return null;
  const decoded = decodePollUpdate(rawPollMessage, rawVoteMessage, meJid);
  if (!decoded) return null;
  return decoded;
}

function detectType(root, entry = null) {
  const normalized = normalizeMessageContent(root) || root || {};
  const type = getContentType(normalized);
  if (!type && entry?.messageStubType != null) {
    const stubName = enumName(proto?.WebMessageInfo?.StubType, entry.messageStubType);
    if (stubName === 'REVOKE' || stubName === 'ADMIN_REVOKE') return 'revoked';
    return 'system';
  }
  switch (type) {
    case 'conversation':
    case 'extendedTextMessage': return 'text';
    case 'imageMessage': return 'image';
    case 'videoMessage': return normalized.videoMessage?.ptv ? 'video_note' : 'video';
    case 'ptvMessage': return 'video_note';
    case 'audioMessage': return normalized.audioMessage?.ptt ? 'ptt' : 'audio';
    case 'documentMessage':
    case 'documentWithCaptionMessage': return 'document';
    case 'stickerMessage': return 'sticker';
    case 'locationMessage': return 'location';
    case 'liveLocationMessage': return 'live_location';
    case 'contactMessage': return 'contact';
    case 'contactsArrayMessage': return 'contacts';
    case 'buttonsMessage': return 'buttons';
    case 'buttonsResponseMessage':
    case 'templateButtonReplyMessage': return 'button_reply';
    case 'listMessage': return 'list';
    case 'listResponseMessage': return 'list_reply';
    case 'pollCreationMessage':
    case 'pollCreationMessageV2':
    case 'pollCreationMessageV3': return 'poll';
    case 'pollUpdateMessage': return 'poll_vote';
    case 'productMessage': return 'product';
    case 'reactionMessage': return 'reaction';
    case 'requestPhoneNumberMessage': return 'request_phone_number';
    case 'scheduledCallCreationMessage': return 'scheduled_call';
    case 'pinInChatMessage': return 'pin';
    case 'keepInChatMessage': return 'keep_in_chat';
    case 'groupInviteMessage': return 'group_invite';
    case 'eventMessage': return 'event';
    case 'eventResponseMessage': return 'event_response';
    case 'templateMessage': return 'template';
    case 'protocolMessage': {
      const protocolName = enumName(proto?.Message?.ProtocolMessage?.Type, normalized.protocolMessage?.type);
      if (protocolName === 'REVOKE') return 'revoked';
      if (protocolName === 'SHARE_PHONE_NUMBER') return 'share_phone_number';
      if (protocolName === 'LIMIT_SHARING') return 'limit_sharing';
      if (protocolName === 'EPHEMERAL_SETTING') return 'disappearing_setting';
      return 'system';
    }
    default: return type ? type.replace(/Message$/, '') : 'unknown';
  }
}

function parseMessage(entry, meJid = '') {
  const root = normalizeMessageContent(entry.message) || entry.message || {};
  const type = detectType(entry.message || root, entry);
  const contentType = getContentType(root);
  const content = contentType ? root[contentType] : root;
  const protocolName = enumName(proto?.Message?.ProtocolMessage?.Type, root?.protocolMessage?.type);
  const stubName = entry?.messageStubType != null ? enumName(proto?.WebMessageInfo?.StubType, entry.messageStubType) : null;
  const listTemplate = content?.hydratedTemplate || content?.hydratedFourRowTemplate || null;
  const legacyTemplate = content?.fourRowTemplate || null;
  const interactiveHeaderMedia = type === 'interactive' ? interactiveHeaderMediaContent(content) : null;
  const info = content?.contextInfo || root?.messageContextInfo || null;
  const payload = {
    type,
    text: pick(
      root.conversation,
      content?.text,
      content?.contentText,
      content?.selectedDisplayText,
      content?.title,
      content?.description,
      content?.body,
      messageTextValue(content?.body),
      interactiveHeaderText(content?.header, interactiveHeaderMedia),
      messageTextValue(content?.footer),
      content?.name,
      listTemplate?.hydratedContentText,
      listTemplate?.hydratedTitleText,
      legacyTemplate?.content ? messageTextValue(legacyTemplate.content) : null,
    ),
    caption: pick(
      content?.caption,
      interactiveHeaderMedia?.caption,
      content?.message?.documentMessage?.caption
    ),
    mediaUrl: pick(content?.url, content?.message?.documentMessage?.url),
    thumbnail: thumb(content?.jpegThumbnail || content?.message?.documentMessage?.jpegThumbnail || content?.pngThumbnail),
    mimeType: pick(content?.mimetype, content?.message?.documentMessage?.mimetype),
    quotedMessage: parseQuoted(info),
    mentions: parseMentions(info),
    content: null,
    reactions: reactionSummary(entry?.reactions, meJid),
    // Media metadata
    duration: Number(content?.seconds || content?.duration || 0) || null,
    fileSize: Number(content?.fileLength || content?.fileSize || 0) || null,
    waveform: content?.waveform
      ? (Array.isArray(content.waveform) ? content.waveform : Array.from(content.waveform))
      : null,
    width: Number(content?.width || 0) || null,
    height: Number(content?.height || 0) || null,
  };
  payload.filename = sanitizeMediaFilename(
    pick(content?.fileName, content?.title, content?.message?.documentMessage?.fileName, content?.message?.documentMessage?.title),
    type === 'document' ? 'document'
      : type === 'image' || type === 'sticker' ? 'image'
      : type === 'video' || type === 'video_note' ? 'video'
      : type === 'audio' || type === 'ptt' ? 'audio'
      : 'media',
    payload.mimeType
  );
  if (type === 'poll') payload.content = pollContentFromRaw(entry, meJid);
  if (type === 'event') payload.content = eventContentFromRaw(entry, meJid);
  if (type === 'reaction') payload.content = { targetMessageId: pick(content?.key?.id), emoji: pick(content?.text) };
  if (type === 'poll_vote') payload.content = { targetMessageId: pick(content?.pollCreationMessageKey?.id), selectedOptions: content?.vote?.selectedOptions || [] };
  if (type === 'event_response') {
    payload.content = {
      response: normalizeEventResponseType(content?.response),
      extraGuestCount: Number(content?.extraGuestCount || 0) || 0,
    };
  }
  if (type === 'button_reply') {
    payload.content = {
      id: pick(content?.selectedButtonId, content?.selectedId),
      displayText: pick(content?.selectedDisplayText),
      index: content?.selectedIndex != null ? Number(content.selectedIndex) : null,
      carouselCardIndex: content?.selectedCarouselCardIndex != null ? Number(content.selectedCarouselCardIndex) : null,
      source: contentType === 'templateButtonReplyMessage' ? 'template' : 'buttons',
    };
  }
  if (type === 'list_reply') {
    payload.content = {
      selectedRowId: pick(content?.singleSelectReply?.selectedRowId),
      title: pick(content?.title),
      description: pick(content?.description),
    };
  }
  if (type === 'buttons') {
    payload.content = {
      title: pick(content?.text),
      body: pick(content?.contentText, content?.text),
      text: pick(content?.contentText, content?.text),
      footer: pick(content?.footerText),
      footerText: pick(content?.footerText),
      headerType: enumName(proto?.Message?.ButtonsMessage?.HeaderType, content?.headerType),
      buttons: (Array.isArray(content?.buttons) ? content.buttons : []).map((button) => ({
        id: pick(button?.buttonId),
        text: pick(button?.buttonText?.displayText),
        type: enumName(proto?.Message?.ButtonsMessage?.Button?.Type, button?.type),
        nativeFlowName: pick(button?.nativeFlowInfo?.name),
      })),
    };
  }
  if (type === 'list') {
    payload.content = {
      title: pick(content?.title),
      description: pick(content?.description),
      buttonText: pick(content?.buttonText),
      footer: pick(content?.footerText),
      footerText: pick(content?.footerText),
      listType: enumName(proto?.Message?.ListMessage?.ListType, content?.listType),
      sections: (Array.isArray(content?.sections) ? content.sections : []).map((section) => ({
        title: pick(section?.title),
        rows: (Array.isArray(section?.rows) ? section.rows : []).map((row) => ({
          id: pick(row?.rowId),
          title: pick(row?.title),
          description: pick(row?.description),
        })),
      })),
      productListInfo: content?.productListInfo ? {
        businessOwnerJid: jid(content.productListInfo.businessOwnerJid),
        sections: (Array.isArray(content.productListInfo.productSections) ? content.productListInfo.productSections : []).map((section) => ({
          title: pick(section?.title),
          products: (Array.isArray(section?.products) ? section.products : []).map((product) => ({
            id: pick(product?.productId),
          })),
        })),
      } : null,
    };
  }
  if (type === 'interactive') {
    const header = interactiveHeaderText(content?.header, interactiveHeaderMedia);
    const body = messageTextValue(content?.body);
    const footer = messageTextValue(content?.footer);
    payload.content = {
      header,
      title: header,
      body,
      text: pick(body, header),
      footer,
      footerText: footer,
      buttons: mapInteractiveButtons(content?.nativeFlowMessage?.buttons),
      media: interactiveHeaderMedia ? {
        type: getContentType(content?.header) || null,
        caption: pick(interactiveHeaderMedia?.caption),
        mimeType: pick(interactiveHeaderMedia?.mimetype),
        url: pick(interactiveHeaderMedia?.url, interactiveHeaderMedia?.staticUrl),
      } : null,
    };
    payload.caption = pick(payload.caption, interactiveHeaderMedia?.caption);
    payload.mediaUrl = pick(payload.mediaUrl, interactiveHeaderMedia?.url, interactiveHeaderMedia?.staticUrl);
    payload.mimeType = pick(payload.mimeType, interactiveHeaderMedia?.mimetype);
    payload.thumbnail = payload.thumbnail || thumb(interactiveHeaderMedia?.jpegThumbnail || interactiveHeaderMedia?.pngThumbnail);
  }
  if (type === 'location' || type === 'live_location') payload.content = {
    degreesLatitude: content?.degreesLatitude,
    degreesLongitude: content?.degreesLongitude,
    latitude: content?.degreesLatitude ?? content?.latitude ?? null,
    longitude: content?.degreesLongitude ?? content?.longitude ?? null,
    name: pick(content?.name),
    address: pick(content?.address),
  };
  if (type === 'contact') payload.content = parseContactCard(content);
  if (type === 'contacts') {
    payload.content = (Array.isArray(content?.contacts) ? content.contacts : [])
      .map((entry) => parseContactCard(entry))
      .filter(Boolean);
  }
  if (type === 'product') {
    payload.content = {
      businessOwnerJid: jid(content?.businessOwnerJid),
      body: pick(content?.body),
      footer: pick(content?.footer),
      catalog: content?.catalog ? {
        title: pick(content.catalog.title),
        description: pick(content.catalog.description),
      } : null,
      product: content?.product ? {
        id: pick(content.product.productId),
        title: pick(content.product.title),
        description: pick(content.product.description),
        currencyCode: pick(content.product.currencyCode),
        priceAmount1000: Number(content.product.priceAmount1000 || 0) || 0,
        salePriceAmount1000: Number(content.product.salePriceAmount1000 || 0) || 0,
        retailerId: pick(content.product.retailerId),
        url: pick(content.product.url, content.product.signedUrl),
      } : null,
    };
  }
  if (type === 'request_phone_number') payload.content = {};
  if (type === 'share_phone_number') payload.content = { protocolType: protocolName };
  if (type === 'limit_sharing') {
    payload.content = {
      protocolType: protocolName,
      sharingLimited: !!root?.protocolMessage?.limitSharing?.sharingLimited,
      initiatedByMe: !!root?.protocolMessage?.limitSharing?.initiatedByMe,
      settingTimestamp: tsMs(root?.protocolMessage?.limitSharing?.limitSharingSettingTimestamp),
    };
  }
  if (type === 'disappearing_setting') {
    payload.content = {
      protocolType: protocolName,
      expirationSeconds: Number(root?.protocolMessage?.ephemeralExpiration || 0) || 0,
      settingTimestamp: tsMs(root?.protocolMessage?.ephemeralSettingTimestamp),
    };
  }
  if (type === 'pin') {
    payload.content = {
      targetMessageId: pick(content?.key?.id),
      action: ({
        PIN_FOR_ALL: 'pin',
        UNPIN_FOR_ALL: 'unpin',
      })[enumName(proto?.Message?.PinInChatMessage?.Type, content?.type)] || 'unknown',
      timestamp: tsMs(content?.senderTimestampMs),
      durationSeconds: Number(root?.messageContextInfo?.messageAddOnDurationInSecs || 0) || 0,
    };
  }
  if (type === 'keep_in_chat') {
    payload.content = {
      targetMessageId: pick(content?.key?.id),
      keepType: enumName(proto?.KeepType, content?.keepType),
      timestamp: tsMs(content?.timestampMs),
    };
  }
  if (type === 'group_invite') {
    payload.content = {
      groupJid: jid(content?.groupJid),
      inviteCode: pick(content?.inviteCode),
      inviteExpiration: tsMs(content?.inviteExpiration),
      groupName: pick(content?.groupName),
      caption: pick(content?.caption),
      groupType: enumName(proto?.Message?.GroupInviteMessage?.GroupType, content?.groupType),
      thumbnail: thumb(content?.jpegThumbnail),
    };
  }
  if (type === 'event') {
    const responseData = aggregateEventResponsesFromRaw(entry, meJid);
    payload.content = {
      name: pick(content?.name),
      description: pick(content?.description),
      joinLink: pick(content?.joinLink),
      startTime: tsMs(content?.startTime),
      endTime: tsMs(content?.endTime),
      isCanceled: !!content?.isCanceled,
      extraGuestsAllowed: !!content?.extraGuestsAllowed,
      isScheduleCall: !!content?.isScheduleCall,
      hasReminder: !!content?.hasReminder,
      reminderOffsetSec: Number(content?.reminderOffsetSec || 0) || 0,
      location: content?.location ? {
        degreesLatitude: content.location.degreesLatitude,
        degreesLongitude: content.location.degreesLongitude,
        name: pick(content.location.name),
        address: pick(content.location.address),
      } : null,
      responses: responseData.responses,
      totalResponses: responseData.totalResponses,
    };
  }
  if (type === 'scheduled_call') {
    payload.content = {
      title: pick(content?.title),
      scheduledTime: tsMs(content?.scheduledTimestampMs),
      callType: enumName(proto?.Message?.ScheduledCallCreationMessage?.CallType, content?.callType),
    };
  }
  if (type === 'template') {
    payload.content = {
      templateId: pick(content?.templateId, listTemplate?.templateId),
      title: pick(listTemplate?.hydratedTitleText),
      body: pick(listTemplate?.hydratedContentText, legacyTemplate?.content ? messageTextValue(legacyTemplate.content) : null),
      text: pick(listTemplate?.hydratedContentText, legacyTemplate?.content ? messageTextValue(legacyTemplate.content) : null),
      footer: pick(listTemplate?.hydratedFooterText, legacyTemplate?.footer ? messageTextValue(legacyTemplate.footer) : null),
      footerText: pick(listTemplate?.hydratedFooterText, legacyTemplate?.footer ? messageTextValue(legacyTemplate.footer) : null),
      buttons: listTemplate
        ? mapHydratedTemplateButtons(listTemplate.hydratedButtons)
        : mapTemplateButtons(legacyTemplate?.buttons),
    };
  }
  if (type === 'system') {
    payload.content = {
      stubType: stubName || (entry?.messageStubType != null ? String(entry.messageStubType) : null),
      protocolType: protocolName,
      parameters: Array.isArray(entry?.messageStubParameters) ? entry.messageStubParameters.map((item) => parseJsonMaybe(item)) : [],
    };
    if (!payload.text) payload.text = humanizeEnumName(stubName || protocolName, 'System message');
  }
  if (!payload.text) payload.text = pick(payload.caption, payload.filename, textForType(type));
  // Extract link preview data from extendedTextMessage
  if (content?.canonicalUrl || content?.matchedText) {
    payload.linkPreview = {
      url: pick(content?.canonicalUrl, content?.matchedText),
      title: pick(content?.title),
      description: pick(content?.description),
      thumbnail: thumb(content?.jpegThumbnail),
    };
  }
  // Forwarding indicator
  if (info?.forwardingScore > 0 || info?.isForwarded) {
    payload.isForwarded = true;
    payload.forwardingScore = Number(info?.forwardingScore || 1);
  }
  // View-once flag (V1 wrapper, V2 wrapper, and V2 extension)
  if (content?.viewOnce || entry?.message?.viewOnceMessage || entry?.message?.viewOnceMessageV2 || entry?.message?.viewOnceMessageV2Extension) {
    payload.isViewOnce = true;
  }
  return payload;
}

function revokeTargetFromMessage(entry) {
  const root = normalizeMessageContent(entry?.message) || entry?.message || {};
  const protocol = root?.protocolMessage || null;
  const protocolName = enumName(proto?.Message?.ProtocolMessage?.Type, protocol?.type);
  if (protocolName !== 'REVOKE') return null;
  const targetId = String(protocol?.key?.id || '').trim();
  if (!targetId) return null;
  return {
    id: targetId,
    remoteJid: jid(protocol?.key?.remoteJid || entry?.key?.remoteJid || ''),
    fromMe: protocol?.key?.fromMe != null ? !!protocol.key.fromMe : null,
  };
}

function applyRevocationToStoredMessage(state, target) {
  const targetId = String(target?.id || '').trim();
  if (!targetId) return false;
  const existing = state.messages.get(targetId);
  if (!existing) return false;
  existing.raw = existing.raw || {};
  existing.raw.message = {
    protocolMessage: {
      key: {
        remoteJid: target.remoteJid || existing?.key?.remoteJid || existing?.chatId || '',
        fromMe: target.fromMe != null ? !!target.fromMe : !!existing?.key?.fromMe,
        id: existing.id,
      },
      type: 'REVOKE',
    },
  };
  existing.raw.messageStubType = null;
  existing.raw.messageStubParameters = [];
  refreshStoredMessage(state, existing);
  return true;
}

function isRevocationUpdate(item, update) {
  if (!update || typeof update !== 'object') return false;
  if (!Object.prototype.hasOwnProperty.call(update, 'message') || update.message !== null) return false;
  const sourceId = String(item?.key?.id || '').trim();
  const revokeNoticeId = String(update?.key?.id || '').trim();
  return !!(sourceId && revokeNoticeId && revokeNoticeId !== sourceId);
}

function isMessageEditUpdate(update) {
  const message = update?.message;
  return !!(message && typeof message === 'object' && message.editedMessage);
}

function upsertParticipant(state, chatId, participantJid, participantPhone, participantName) {
  const aliases = participantAliases(participantJid, participantPhone);
  const targetJid = aliases[0] || jid(participantJid);
  if (!chatId || !targetJid) return;
  const bag = state.participants.get(chatId) || new Map();
  const currentKey = findParticipantBagKey(bag, participantJid, participantPhone);
  const current = bag.get(currentKey) || {};
  const contactCanonical = bindContact(state, aliases, {
    phone: participantPhone || phone(targetJid),
    pnJid: participantPhone ? jid(participantPhone) : current.pnJid,
    lid: targetJid.endsWith('@lid') ? targetJid : current.lid,
    name: participantName || current.name,
    verifiedName: current.verifiedName,
    profilePicture: current.profilePicture,
  });
  const contact = contactCanonical ? state.contacts.get(contactCanonical) || null : null;
  const next = {
    ...current,
    id: targetJid,
    jid: targetJid,
    lid: jid(current.lid || contact?.lid || (targetJid.endsWith('@lid') ? targetJid : '')),
    phone: participantPhone || current.phone || contact?.phone || phone(targetJid),
    pn: participantPhone || current.pn || contact?.phone || phone(targetJid),
    phoneNumber: participantPhone || current.phoneNumber || contact?.phone || phone(targetJid),
    name: projectedIdentityNameFromParts({
      displayName: contact?.displayName || current.displayName,
      verifiedName: contact?.verifiedName || current.verifiedName,
      shortName: contact?.shortName || current.shortName,
      pushName: contact?.pushName || current.pushName,
      notify: current.notify || contact?.notify,
      name: participantName || current.name || contact?.name,
    }) || (participantPhone ? `+${participantPhone}` : null) || fallbackDisplayNameForJid(targetJid),
    notify: pick(current.notify, contact?.name, contact?.verifiedName),
    verifiedName: pick(current.verifiedName, contact?.verifiedName),
    profilePicture: pick(current.profilePicture, contact?.profilePicture),
  };
  bag.set(currentKey, next);
  state.participants.set(chatId, bag);
}

function applyParticipantChangeNumber(state, chatId, raw, senderJid, senderPhone) {
  const stubType = enumName(proto?.WebMessageInfo?.StubType, raw?.messageStubType);
  if (stubType !== 'GROUP_PARTICIPANT_CHANGE_NUMBER') return;
  const oldAliases = (Array.isArray(raw?.messageStubParameters) ? raw.messageStubParameters : [])
    .map((item) => {
      if (typeof item === 'string') return item;
      if (!item || typeof item !== 'object') return '';
      return item.id || item.jid || item.phoneNumber || item.pn || item.phone || '';
    })
    .map((value) => jid(value))
    .filter(Boolean);
  const newAliases = [senderJid, raw?.key?.participantAlt, senderPhone].map((value) => jid(value)).filter(Boolean);
  if (!chatId || !newAliases.length || !oldAliases.length) return;

  const oldParticipant = participantByAlias(state, chatId, ...oldAliases);
  const oldContact = oldAliases.map((alias) => contactByAlias(state, alias)).find(Boolean) || null;
  const mergedName = meaningfulName(
    pick(raw?.pushName),
    oldParticipant?.name,
    oldContact?.name,
    oldContact?.shortName,
    oldContact?.verifiedName
  );
  const nextPhone = senderPhone || oldParticipant?.phone || oldContact?.phone || phone(newAliases[0]);
  const nextPnjid = jid(raw?.key?.participantAlt || (nextPhone ? `${nextPhone}@s.whatsapp.net` : ''));
  const nextLid = newAliases.find((alias) => alias.endsWith('@lid')) || oldParticipant?.lid || oldContact?.lid || '';
  bindContact(state, [...newAliases, ...oldAliases], {
    phone: nextPhone,
    pnJid: nextPnjid,
    lid: nextLid,
    name: mergedName,
    shortName: pickIdentityText(oldContact?.shortName),
    verifiedName: pickIdentityText(oldParticipant?.verifiedName, oldContact?.verifiedName),
    profilePicture: pick(oldParticipant?.profilePicture, oldContact?.profilePicture),
  });
  const bag = state.participants.get(chatId);
  if (bag) removeParticipantFromBag(bag, ...oldAliases);
  upsertParticipant(state, chatId, newAliases[0], nextPhone, mergedName || pickIdentityText(raw?.pushName));
}

function saveMessage(state, raw, createdAt) {
  const key = raw?.key;
  const rawChatId = jid(key?.remoteJid);
  const directPnAlias = directPnAliasForLid(rawChatId, key?.remoteJidAlt || raw?.remoteJidAlt);
  if (!key?.id || !rawChatId) return;
  const revokeTarget = revokeTargetFromMessage(raw);
  if (revokeTarget) {
    applyRevocationToStoredMessage(state, revokeTarget);
    return;
  }
  const isBroadcastChat = isBroadcastJid(rawChatId);
  const canonical = bindChat(state, [rawChatId, key?.remoteJidAlt, raw.pnJid], {
    id: directChat(rawChatId) ? betterId(directContactAlias(directPnAlias, raw.pnJid), rawChatId) : rawChatId,
    phone: phone(directPnAlias || raw.pnJid || rawChatId),
    isGroup: isJidGroup(rawChatId),
    isNewsletter: isJidNewsletter(rawChatId),
    conversationTimestamp: tsMs(raw.messageTimestamp) || createdAt,
  });
  const senderJid = jid(
    isJidGroup(rawChatId) || isBroadcastChat
      ? (key.participantAlt || key.participant || raw.participantAlt || raw.participant)
      : (!key.fromMe ? rawChatId : '')
  );
  const senderPhone = phone(key.participantAlt || directPnAlias || senderJid);
  const rawSenderName = projectedIdentityNameFromParts({ displayName: raw.displayName, name: raw.name, verifiedName: raw.verifiedName, shortName: raw.shortName, pushName: raw.pushName, notify: raw.notify });
  if (senderJid && directChat(senderJid)) bindContact(state, [senderJid, directPnAlias, key.participantAlt], { phone: senderPhone, name: rawSenderName, pnJid: directPnAlias || key.participantAlt, lid: senderJid.endsWith('@lid') ? senderJid : '' });
  if (isJidGroup(rawChatId) && senderJid) upsertParticipant(state, canonical, senderJid, senderPhone, rawSenderName);
  if (isJidGroup(rawChatId) && senderJid) applyParticipantChangeNumber(state, canonical, raw, senderJid, senderPhone);
  if (isBaileysInfrastructureOnlyMessage(raw)) return;
  const parsed = parseMessage(raw, state.__meJid || '');
  const existing = state.messages.get(key.id) || null;
  const nextMessage = {
    id: key.id,
    chatId: canonical,
    raw,
    key: {
      id: key.id,
      remoteJid: rawChatId,
      fromMe: !!key.fromMe,
      participant: jid(key.participant),
      participantAlt: jid(key.participantAlt),
    },
    sender: senderJid || null,
    senderPhone: senderPhone || null,
    senderName: rawSenderName,
    fromMe: !!key.fromMe,
    timestamp: tsMs(raw.messageTimestamp) || createdAt,
    ack: pick(raw.status),
    ...parsed,
  };
  state.messages.set(key.id, nextMessage);
  const ids = state.chatMessages.get(canonical) || [];
  const knownIds = state.chatMessageLookup.get(canonical) || new Set();
  if (!knownIds.has(key.id)) {
    ids.push(key.id);
    knownIds.add(key.id);
  }
  state.chatMessages.set(canonical, ids);
  state.chatMessageLookup.set(canonical, knownIds);
  invalidateChatOrdering(state, canonical);
  if (!existing) {
    addMessageToMetrics(ensureMessageMetrics(state), nextMessage, canonical);
  }
  bindChat(state, [canonical, rawChatId], {
    lastMessageId: key.id,
    lastMessageTimestamp: tsMs(raw.messageTimestamp) || createdAt,
    lastMessagePreview: pick(parsed.text, parsed.caption, parsed.filename, textForType(parsed.type)),
    lastMessageType: parsed.type,
    conversationTimestamp: tsMs(raw.messageTimestamp) || createdAt,
  });
}

function applyParsedFields(msg, parsed) {
  if (!msg || !parsed) return;
  msg.type = parsed.type;
  msg.text = parsed.text;
  msg.caption = parsed.caption;
  msg.mediaUrl = parsed.mediaUrl;
  msg.thumbnail = parsed.thumbnail;
  msg.filename = parsed.filename;
  msg.mimeType = parsed.mimeType;
  msg.quotedMessage = parsed.quotedMessage;
  msg.mentions = Array.isArray(parsed.mentions) ? parsed.mentions : [];
  msg.content = parsed.content;
  msg.reactions = parsed.reactions || [];
}

function refreshStoredMessage(state, msg) {
  if (!msg?.raw) return;
  applyParsedFields(msg, parseMessage(msg.raw, state.__meJid || ''));
  const chat = state?.chats?.get(msg.chatId);
  if (chat?.lastMessageId === msg.id) {
    bindChat(state, [msg.chatId], {
      lastMessagePreview: pick(msg.text, msg.caption, msg.filename, textForType(msg.type)),
      lastMessageType: msg.type,
    });
  }
}

function applyEvent(state, type, payload, createdAt) {
  if (type === 'contacts.upsert') {
    for (const item of payloadItems(payload)) {
      bindContact(state, [item.id, item.lid, item.phoneNumber], {
        phone: phone(item.phoneNumber || item.id),
        pnJid: item.phoneNumber || item.id,
        lid: item.lid,
        name: projectedIdentityNameFromParts({ displayName: item.displayName, name: item.name, verifiedName: item.verifiedName, shortName: item.short, pushName: item.pushName, notify: item.notify }),
        nameSource: item.name ? 'contact-sync' : '',
        shortName: pick(item.notify),
        verifiedName: pick(item.verifiedName),
        about: pick(item.status),
        profilePicture: item.imgUrl === 'removed' ? null : pick(item.imgUrl),
      });
    }
    return;
  }
  if (type === 'contacts.update') {
    for (const item of payloadItems(payload)) {
      const canonical = bindContact(state, [item.id, item.lid, item.phoneNumber], {
        phone: phone(item.phoneNumber || item.id),
        pnJid: item.phoneNumber || item.id,
        lid: item.lid,
        name: projectedIdentityNameFromParts({ displayName: item.displayName, name: item.name, verifiedName: item.verifiedName, shortName: item.short, pushName: item.pushName, notify: item.notify }),
        nameSource: item.name ? 'contact-sync' : '',
        shortName: pick(item.short, item.notify),
        verifiedName: pick(item.verifiedName),
        about: pick(item.status),
        profilePicture: item.imgUrl === 'removed' ? null : pick(item.imgUrl),
      }) || state.contactAlias.get(jid(item.id));
      if (!canonical) continue;
      const current = state.contacts.get(canonical) || {};
      state.contacts.set(canonical, {
        ...current,
        name: projectedIdentityNameFromParts({ displayName: item.displayName, name: item.name || current.name, verifiedName: item.verifiedName || current.verifiedName, shortName: item.short || current.shortName, pushName: item.pushName || current.pushName, notify: item.notify || current.notify }),
        shortName: pick(item.short, item.notify, current.shortName),
        verifiedName: pick(item.verifiedName, current.verifiedName),
        about: pick(item.status, current.about) || '',
        profilePicture: item.imgUrl === 'removed' ? null : (item.imgUrl === 'changed' ? current.profilePicture : pick(item.imgUrl, current.profilePicture)),
      });
    }
    return;
  }
  if (type === 'lid-mapping.update') {
    const updates = Array.isArray(payload) ? payload : [payload];
    for (const item of updates) {
      bindContact(state, [item?.pn, item?.lid], {
        phone: phone(item?.pn),
        pnJid: item?.pn,
        lid: item?.lid,
      });
    }
    return;
  }
  if (type === 'messages.update') {
    for (const item of payloadItems(payload)) {
      const msg = state.messages.get(item?.key?.id);
      const update = item?.update && typeof item.update === 'object' ? item.update : item;
      if (!msg) continue;
      msg.ack = pick(update?.status, item?.status, msg.ack);
      let shouldRefresh = false;
      if (isRevocationUpdate(item, update)) {
        applyRevocationToStoredMessage(state, {
          id: msg.id,
          remoteJid: jid(item?.key?.remoteJid || msg?.key?.remoteJid || msg?.chatId || ''),
          fromMe: item?.key?.fromMe != null ? !!item.key.fromMe : !!msg?.key?.fromMe,
        });
        shouldRefresh = false;
      } else if (Object.prototype.hasOwnProperty.call(update || {}, 'message')) {
        msg.raw.message = update?.message ?? null;
        if (isMessageEditUpdate(update)) msg.isEdited = true;
        shouldRefresh = true;
      }
      if (Object.prototype.hasOwnProperty.call(update || {}, 'messageStubType')) {
        msg.raw.messageStubType = update?.messageStubType ?? null;
        shouldRefresh = true;
      }
      if (Object.prototype.hasOwnProperty.call(update || {}, 'messageStubParameters')) {
        msg.raw.messageStubParameters = Array.isArray(update?.messageStubParameters) ? update.messageStubParameters : [];
        shouldRefresh = true;
      }
      if (Object.prototype.hasOwnProperty.call(update || {}, 'messageTimestamp') && update?.messageTimestamp != null) {
        msg.raw.messageTimestamp = update.messageTimestamp;
      }
      if (Array.isArray(update?.pollUpdates) && msg.raw) {
        for (const response of update.pollUpdates) {
          if (!response) continue;
          updateMessageWithPollUpdate(msg.raw, response);
        }
        shouldRefresh = true;
      }
      if (Array.isArray(update?.eventResponses) && msg.raw) {
        for (const response of update.eventResponses) {
          if (!response) continue;
          updateMessageWithEventResponse(msg.raw, response);
        }
        shouldRefresh = true;
      }
      if (shouldRefresh) refreshStoredMessage(state, msg);
    }
    return;
  }
  if (type === 'messages.reaction') {
    for (const item of payloadItems(payload)) {
      const targetId = String(item?.key?.id || item?.reaction?.key?.id || '').trim();
      const msg = targetId ? state.messages.get(targetId) : null;
      if (!msg?.raw) continue;
      const reaction = item?.reaction || null;
      if (!reaction) continue;
      updateMessageWithReaction(msg.raw, reaction);
      msg.reactions = reactionSummary(msg.raw.reactions, state.__meJid || '');
    }
    return;
  }
  if (type === 'groups.upsert') {
    for (const group of payloadItems(payload)) {
      const groupId = jid(group?.id);
      if (!groupId) continue;
      bindChat(state, [groupId], {
        id: groupId,
        name: pick(group?.subject, group?.notify),
        description: pick(group?.desc),
        isGroup: true,
        linkedParent: group?.linkedParent,
        isParentGroup: group?.isCommunity,
        isDefaultSubgroup: group?.isCommunityAnnounce,
        isCommunityAnnounce: group?.isCommunityAnnounce,
        announce: group?.announce,
        restrict: group?.restrict,
        memberAddMode: group?.memberAddMode,
        joinApprovalMode: group?.joinApprovalMode,
        inviteCode: pick(group?.inviteCode),
      });
      const current = state.chats.get(groupId) || { id: groupId };
      state.chats.set(groupId, {
        ...current,
        announce: group?.announce != null ? !!group.announce : current.announce,
        restrict: group?.restrict != null ? !!group.restrict : current.restrict,
        memberAddMode: group?.memberAddMode != null ? !!group.memberAddMode : current.memberAddMode,
        joinApprovalMode: group?.joinApprovalMode != null ? !!group.joinApprovalMode : current.joinApprovalMode,
        description: pick(group?.desc, current.description),
        inviteCode: pick(group?.inviteCode, current.inviteCode),
      });
      for (const participant of group?.participants || []) {
        upsertParticipant(
          state,
          groupId,
          participant?.id || participant?.lid || participant?.phoneNumber || '',
          phone(participant?.phoneNumber || participant?.id || participant?.lid || ''),
          projectedIdentityNameFromParts(participant)
        );
        const bag = state.participants.get(groupId) || new Map();
        const participantKey = findParticipantBagKey(bag, participant);
        if (participantKey && bag.has(participantKey)) {
          const currentParticipant = bag.get(participantKey) || {};
          bag.set(participantKey, {
            ...currentParticipant,
            notify: pick(participant?.notify, currentParticipant.notify),
            verifiedName: pick(participant?.verifiedName, currentParticipant.verifiedName),
            isAdmin: participant?.admin === 'admin' ? true : currentParticipant.isAdmin,
            isSuperAdmin: participant?.admin === 'superadmin' ? true : currentParticipant.isSuperAdmin,
          });
          state.participants.set(groupId, bag);
        }
      }
    }
    return;
  }
  if (type === 'groups.update') {
    for (const group of payloadItems(payload)) {
      const groupId = jid(group?.id);
      if (!groupId) continue;
      bindChat(state, [groupId], {
        id: groupId,
        name: pick(group?.subject),
        description: pick(group?.desc),
        isGroup: true,
        linkedParent: group?.linkedParent,
        isParentGroup: group?.isCommunity,
        isDefaultSubgroup: group?.isCommunityAnnounce,
        isCommunityAnnounce: group?.isCommunityAnnounce,
        announce: group?.announce,
        restrict: group?.restrict,
        memberAddMode: group?.memberAddMode,
        joinApprovalMode: group?.joinApprovalMode,
        inviteCode: pick(group?.inviteCode),
      });
      const current = state.chats.get(groupId) || { id: groupId };
      state.chats.set(groupId, {
        ...current,
        announce: group?.announce != null ? !!group.announce : current.announce,
        restrict: group?.restrict != null ? !!group.restrict : current.restrict,
        memberAddMode: group?.memberAddMode != null ? !!group.memberAddMode : current.memberAddMode,
        joinApprovalMode: group?.joinApprovalMode != null ? !!group.joinApprovalMode : current.joinApprovalMode,
        description: pick(group?.desc, current.description),
        inviteCode: pick(group?.inviteCode, current.inviteCode),
      });
    }
    return;
  }
  if (type === 'group-participants.update') {
    for (const update of payloadItems(payload)) {
      const chatId = jid(update?.id);
      if (!chatId) continue;
      bindChat(state, [chatId], { id: chatId, isGroup: true });
      const action = String(update?.action || '').trim().toLowerCase();
      const entries = Array.isArray(update?.participants) ? update.participants : [];
      for (const participant of entries) {
        const currentBag = state.participants.get(chatId) || new Map();
        const participantJid = jid(participant?.id || participant?.lid || participant?.phoneNumber || participant?.pn || participant);
        const participantPhone = phone(participant?.phoneNumber || participant?.pn || participantJid);
        const bagKey = findParticipantBagKey(currentBag, participant, participantJid, participantPhone);
        if (!participantJid && !bagKey) continue;
        if (action === 'remove') {
          removeParticipantFromBag(currentBag, participant, participantJid, participantPhone);
          state.participants.set(chatId, currentBag);
          continue;
        }
        upsertParticipant(
          state,
          chatId,
          participantJid,
          participantPhone,
          projectedIdentityNameFromParts(participant)
        );
        const mergedBag = state.participants.get(chatId) || new Map();
        const mergedKey = findParticipantBagKey(mergedBag, participant, participantJid, participantPhone);
        const current = mergedBag.get(mergedKey) || {};
        mergedBag.set(mergedKey, {
          ...current,
          id: participantJid || current.id,
          jid: participantJid || current.jid,
          lid: jid(participant?.lid || current.lid || ''),
          phone: participantPhone || current.phone || null,
          pn: participantPhone || current.pn || null,
          phoneNumber: participantPhone || current.phoneNumber || null,
          notify: pick(participant?.notify, current.notify),
          verifiedName: pick(participant?.verifiedName, current.verifiedName),
          profilePicture: participant?.imgUrl === 'removed' ? null : (participant?.imgUrl === 'changed' ? current.profilePicture : pick(participant?.imgUrl, current.profilePicture)),
          isAdmin: action === 'promote' ? true : action === 'demote' ? false : !!current.isAdmin,
          isSuperAdmin: participant?.admin === 'superadmin' ? true : !!current.isSuperAdmin,
        });
        state.participants.set(chatId, mergedBag);
      }
    }
    return;
  }
  if (type === 'newsletter-settings.update') {
    const updates = Array.isArray(payload) ? payload : [payload];
    for (const item of updates) {
      const channelId = jid(item?.id);
      if (!channelId) continue;
      const update = item?.update && typeof item.update === 'object' ? item.update : item;
      bindChat(state, [channelId], {
        id: channelId,
        isNewsletter: true,
        name: pick(update?.name),
      });
      const current = state.chats.get(channelId) || { id: channelId };
      state.chats.set(channelId, {
        ...current,
        id: channelId,
        isNewsletter: true,
        name: pick(update?.name, current.name),
        description: pick(update?.description, current.description),
        muteState: pick(update?.mute_state, current.muteState),
        muted: Object.prototype.hasOwnProperty.call(update || {}, 'mute_state')
          ? ['on', 'muted', 'true'].includes(String(update?.mute_state || '').trim().toLowerCase())
          : current.muted,
        verification: pick(update?.verification, current.verification),
        reactionCodes: Array.isArray(update?.reaction_codes) ? update.reaction_codes : (current.reactionCodes || []),
      });
    }
    return;
  }
  if (type === 'newsletter-participants.update') {
    const updates = Array.isArray(payload) ? payload : [payload];
    for (const update of updates) {
      const channelId = jid(update?.id);
      const participantJid = jid(update?.user);
      if (!channelId || !participantJid) continue;
      bindChat(state, [channelId], { id: channelId, isNewsletter: true });
      const bag = state.newsletterParticipants.get(channelId) || new Map();
      const action = String(update?.action || '').trim().toLowerCase();
      if (['remove', 'unfollow'].includes(action)) {
        bag.delete(participantJid);
        state.newsletterParticipants.set(channelId, bag);
        continue;
      }
      const current = bag.get(participantJid) || {};
      bag.set(participantJid, {
        id: participantJid,
        jid: participantJid,
        role: String(update?.new_role || current.role || (action === 'promote' ? 'ADMIN' : 'SUBSCRIBER')).trim().toUpperCase() || null,
        action: action || current.action || null,
        author: jid(update?.author) || current.author || null,
        updatedAt: Number(createdAt || Date.now()),
      });
      state.newsletterParticipants.set(channelId, bag);
    }
    return;
  }
  if (type === 'messaging-history.set') {
    for (const item of payload?.contacts || []) {
      bindContact(state, [item.id, item.lid, item.pnJid, item.phoneNumber, item.accountLid], {
        phone: phone(item.phoneNumber || item.pnJid || item.id),
        pnJid: item.phoneNumber || item.pnJid || item.id,
        lid: item.lid || item.accountLid,
        name: pick(item.name, item.notify, item.displayName),
        shortName: pick(item.notify, item.displayName),
        verifiedName: pick(item.verifiedName),
        about: pick(item.status),
        profilePicture: item.imgUrl === 'removed' ? null : pick(item.imgUrl),
      });
    }
    for (const chat of payload?.chats || []) {
      const canonical = bindChat(state, [chat.id, chat.pnJid, chat.accountLid], {
        id: directChat(jid(chat.id)) ? betterId(jid(chat.pnJid), jid(chat.id)) : jid(chat.id),
        phone: phone(chat.pnJid || chat.id),
        name: pick(chat.name, chat.displayName),
        description: pick(chat.description, chat.desc),
        isGroup: isJidGroup(jid(chat.id)),
        isNewsletter: isJidNewsletter(jid(chat.id)),
        linkedParent: chat.linkedParent || chat.parentGroupJid,
        isParentGroup: chat.isParentGroup,
        isDefaultSubgroup: chat.isDefaultSubgroup,
        isCommunityAnnounce: chat.isCommunityAnnounce || chat.isDefaultSubgroup,
        announce: chat.announce,
        restrict: chat.restrict,
        memberAddMode: chat.memberAddMode,
        joinApprovalMode: chat.joinApprovalMode,
        inviteCode: pick(chat.inviteCode),
        unreadCount: chat.unreadCount ?? 0,
        conversationTimestamp: tsMs(chat.conversationTimestamp || chat.lastMessageRecvTimestamp),
        archived: !!chat.archived,
        pinned: !!chat.pinned,
      });
      for (const entry of chat.messages || []) saveMessage(state, entry.message || entry, createdAt);
      if (directChat(jid(chat.id))) bindContact(state, [chat.id, chat.pnJid, chat.accountLid], { phone: phone(chat.pnJid || chat.id), pnJid: chat.pnJid || chat.id, lid: chat.accountLid || (String(chat.id).endsWith('@lid') ? chat.id : ''), name: pick(chat.name, chat.displayName) });
      bindChat(state, [canonical], { conversationTimestamp: tsMs(chat.conversationTimestamp || chat.lastMessageRecvTimestamp), unreadCount: chat.unreadCount ?? 0 });
    }
    for (const item of payload?.messages || []) saveMessage(state, item, createdAt);
    return;
  }
  if (type === 'chats.update' || type === 'chats.upsert') {
    for (const chat of payloadItems(payload)) {
      bindChat(state, [chat.id, chat.pnJid], {
        id: directChat(jid(chat.id)) ? betterId(jid(chat.pnJid), jid(chat.id)) : jid(chat.id),
        phone: phone(chat.pnJid || chat.id),
        name: pick(chat.name, chat.displayName),
        description: pick(chat.description, chat.desc),
        isGroup: isJidGroup(jid(chat.id)),
        isNewsletter: isJidNewsletter(jid(chat.id)),
        linkedParent: chat.linkedParent || chat.parentGroupJid,
        isParentGroup: chat.isParentGroup,
        isDefaultSubgroup: chat.isDefaultSubgroup,
        isCommunityAnnounce: chat.isCommunityAnnounce || chat.isDefaultSubgroup,
        announce: chat.announce,
        restrict: chat.restrict,
        memberAddMode: chat.memberAddMode,
        joinApprovalMode: chat.joinApprovalMode,
        inviteCode: pick(chat.inviteCode),
        unreadCount: chat.unreadCount ?? 0,
        conversationTimestamp: tsMs(chat.conversationTimestamp || chat.lastMessageRecvTimestamp),
        archived: !!chat.archived,
        pinned: !!chat.pinned,
      });
      for (const entry of chat.messages || []) saveMessage(state, entry.message || entry, createdAt);
    }
    return;
  }
  if (type === 'messages.upsert') for (const item of payload?.messages || []) saveMessage(state, item, createdAt);
}

function getSessionSummary(db) {
  const row = db.prepare('SELECT value FROM meta WHERE key = ?').get('summary');
  return parseJson(row?.value, {}) || {};
}

// Memoized per-session-db meJid: projectedMessageOut() used to run
// getSessionSummary() (SELECT + JSON.parse of the whole summary blob) for
// EVERY message row — 50 parses + 50 queries per page. The phone number only
// changes on re-pairing, so a short TTL is safe.
const sessionMeJidCache = new WeakMap();
const SESSION_ME_JID_CACHE_TTL_MS = 30000;

function sessionMeJidForDb(db) {
  if (!db) return '';
  const now = Date.now();
  const cached = sessionMeJidCache.get(db);
  if (cached && now - cached.at < SESSION_ME_JID_CACHE_TTL_MS) return cached.value;
  let value = '';
  try {
    value = sessionMeJid(getSessionSummary(db));
  } catch {
    value = '';
  }
  sessionMeJidCache.set(db, { at: now, value });
  return value;
}

function applySessionSelfContact(state, summary) {
  const selfPhone = phone(summary?.phoneNumber);
  const selfName = sanitizeSessionIdentityName(pick(summary?.name), summary?.sessionId);
  if (!selfPhone) return;
  bindContact(state, [jidNormalizedUser(`${selfPhone}@s.whatsapp.net`)], {
    phone: selfPhone,
    pnJid: jidNormalizedUser(`${selfPhone}@s.whatsapp.net`),
    name: selfName,
  });
}

function contactByAlias(state, alias) {
  const canonical = state.contactAlias.get(jid(alias));
  return canonical ? state.contacts.get(canonical) || null : null;
}

function chatByAlias(state, alias) {
  const canonical = state.chatAlias.get(jid(alias));
  if (canonical) return state.chats.get(canonical) || null;
  const raw = String(alias || '').trim();
  if (!raw || raw.includes('@')) return null;
  for (const chat of state.chats.values()) {
    if (Access.resourceIdsMatch(chat?.id, raw)) return chat;
  }
  return null;
}

function magicUrlScope(value) {
  const raw = String(value || '').trim();
  if (!raw) return { screen: 'chats', chatId: '' };
  try {
    const url = new URL(raw, 'http://whatsapi.local');
    return {
      screen: String(url.searchParams.get('screen') || 'chats').trim().toLowerCase() || 'chats',
      chatId: String(url.searchParams.get('chat') || '').trim(),
    };
  } catch {
    try {
      const query = raw.includes('?') ? raw.slice(raw.indexOf('?') + 1) : raw;
      const params = new URLSearchParams(query);
      return {
        screen: String(params.get('screen') || 'chats').trim().toLowerCase() || 'chats',
        chatId: String(params.get('chat') || '').trim(),
      };
    } catch {
      return { screen: 'chats', chatId: '' };
    }
  }
}

function magicUrlScopeChatId(value) {
  return magicUrlScope(value).chatId;
}

function isStatusChatRoute(value) {
  return isJidStatusBroadcast(value) || Access.resourceIdsMatch(value, 'status@broadcast');
}

function chatAllowed(user, sessionId, chat) {
  const db = globalDb.getDb();
  if (!chat) return false;
  if (user?.magicMode && Access.isSupportMagicRole(user) && chat.isGroup) return false;
  if (user?.magicMode && Access.isGroupOperatorMagicRole(user) && !user.magicResourceId) return false;
  const scopedResourceType = String(user?.magicResourceType || '').trim().toLowerCase();
  const scopedResourceId = scopedResourceType === 'url'
    ? String(user?.magicResourceId || '').trim()
    : jid(user?.magicResourceId || '');
  if (user?.magicMode && scopedResourceId) {
    if (['url', 'route', 'page'].includes(scopedResourceType)) {
      const scopedChatId = magicUrlScopeChatId(scopedResourceId);
      if (!scopedChatId || !Access.resourceIdsMatch(chat.id, scopedChatId)) return false;
      return true;
    }
    if (['group', 'groups'].includes(scopedResourceType)) {
      return !!chat.isGroup
        && Access.resourceIdsMatch(chat.id, scopedResourceId)
        && Permissions.hasWhatsappResourceAccess(db, user, sessionId, 'group', chat.id, 'viewer');
    }
    if (['community', 'communities'].includes(scopedResourceType)) {
      return !!chat.isGroup
        && Access.resourceIdsMatch(chat.id, scopedResourceId)
        && Permissions.hasWhatsappResourceAccess(db, user, sessionId, 'community', chat.id, 'viewer');
    }
    if (['channel', 'channels', 'newsletter', 'newsletters'].includes(scopedResourceType)) {
      return !!chat.isNewsletter
        && Access.resourceIdsMatch(chat.id, scopedResourceId)
        && Permissions.hasWhatsappResourceAccess(db, user, sessionId, 'channel', chat.id, 'viewer');
    }
    return false;
  }
  if (chat.isNewsletter) return Permissions.hasWhatsappResourceAccess(db, user, sessionId, 'channel', chat.id, 'viewer');
  if (chat.isGroup) return Permissions.hasWhatsappResourceAccess(db, user, sessionId, 'group', chat.id, 'viewer');
  return true;
}

function isPublicMagicUser(user) {
  return !!(user?.magicMode && Access.normalizeMagicLinkRole(user.role) === 'public');
}

function publicChatLabel(chat = {}) {
  if (chat.isNewsletter) return 'Shared Channel';
  if (chat.isGroup) return 'Shared Group';
  return 'Shared Chat';
}

function obfuscatePublicParticipant(participant, index = 0) {
  if (!participant) return participant;
  const label = `Participant ${index + 1}`;
  return {
    ...participant,
    id: null,
    jid: null,
    lid: null,
    pn: null,
    pnJid: null,
    phone: null,
    name: label,
    displayName: label,
    verifiedName: null,
    shortName: null,
    pushName: null,
    profilePicture: null,
    profilePicUrl: null,
  };
}

function obfuscatePublicText(value, fallback = '***') {
  const text = String(value || '').trim();
  if (!text) return fallback;
  if (/^[*#xX.]+$/.test(text)) return fallback;
  const chars = Array.from(text);
  const revealBudget = Math.max(chars.length >= 18 ? 5 : (chars.length >= 10 ? 4 : 2), 1);
  const visibleIndexes = new Set();
  const addRange = (start, count) => {
    for (let i = 0; i < count; i += 1) {
      const index = start + i;
      if (index >= 0 && index < chars.length && !/\s/.test(chars[index])) visibleIndexes.add(index);
    }
  };
  addRange(0, Math.min(2, revealBudget));
  if (chars.length > 7 && revealBudget > visibleIndexes.size) {
    addRange(Math.floor(chars.length / 2), Math.min(2, revealBudget - visibleIndexes.size));
  }
  if (chars.length > 12 && revealBudget > visibleIndexes.size) {
    addRange(chars.length - 2, Math.min(2, revealBudget - visibleIndexes.size));
  }
  if (!visibleIndexes.size) visibleIndexes.add(0);
  return chars.map((ch, index) => (/\s/.test(ch) ? ch : (visibleIndexes.has(index) ? ch : '*'))).join('');
}

function publicMessagePlaceholder(type) {
  const normalized = String(type || '').trim().toLowerCase();
  if (normalized === 'image' || normalized === 'sticker') return 'Image hidden';
  if (normalized === 'video' || normalized === 'video_note') return 'Video hidden';
  if (normalized === 'audio' || normalized === 'ptt') return 'Audio hidden';
  if (normalized === 'document') return 'File hidden';
  if (normalized === 'poll' || normalized === 'poll_vote') return 'Poll hidden';
  if (normalized === 'event' || normalized === 'event_response' || normalized === 'scheduled_call') return 'Event hidden';
  if (normalized === 'location' || normalized === 'live_location') return 'Location hidden';
  if (normalized === 'contact' || normalized === 'contacts' || normalized === 'share_phone_number') return 'Contact hidden';
  if (normalized === 'call') return 'Call hidden';
  if (normalized === 'group_invite') return 'Invite hidden';
  if (normalized === 'product') return 'Product hidden';
  if (normalized === 'template' || normalized === 'interactive' || normalized === 'buttons' || normalized === 'button_reply' || normalized === 'list' || normalized === 'list_reply') return 'Message hidden';
  return 'Message hidden';
}

function isPublicPlainTextType(type) {
  return ['text', 'conversation', 'extended_text', 'system', 'notification', 'protocol', 'revoked', 'reaction'].includes(String(type || '').trim().toLowerCase());
}

function obfuscatePublicQuotedMessage(quotedMessage) {
  if (!quotedMessage || typeof quotedMessage !== 'object') return quotedMessage;
  const type = String(quotedMessage.type || '').trim().toLowerCase();
  const rich = !isPublicPlainTextType(type) || quotedMessage.mediaUrl || quotedMessage.thumbnail;
  const placeholder = publicMessagePlaceholder(type);
  return {
    ...quotedMessage,
    sender: null,
    senderName: quotedMessage.fromMe ? 'You' : 'Participant',
    senderPhone: null,
    text: rich ? placeholder : obfuscatePublicText(quotedMessage.text || quotedMessage.caption || quotedMessage.content, '***'),
    caption: null,
    content: rich ? { hidden: true, placeholder, type } : null,
    mediaUrl: null,
    thumbnail: null,
    filename: null,
    mimeType: null,
  };
}

function obfuscatePublicMessage(message) {
  if (!message) return message;
  const type = String(message.type || '').trim().toLowerCase();
  const rich = !isPublicPlainTextType(type) || message.mediaUrl || message.thumbnail || message.filename;
  const placeholder = publicMessagePlaceholder(type);
  const maskedText = rich
    ? placeholder
    : obfuscatePublicText(message.text || message.caption || (typeof message.content === 'string' ? message.content : ''), '***');
  const senderName = message.fromMe ? 'You' : 'Participant';
  return {
    ...message,
    senderName,
    senderPhone: null,
    text: maskedText,
    caption: null,
    content: rich ? { hidden: true, placeholder, type } : (typeof message.content === 'string' ? obfuscatePublicText(message.content, '***') : null),
    mentions: [],
    quotedMessage: obfuscatePublicQuotedMessage(message.quotedMessage),
    mediaUrl: null,
    thumbnail: null,
    filename: null,
    mimeType: null,
    raw: null,
    key: message.key ? {
      id: message.key.id,
      remoteJid: message.key.remoteJid,
      fromMe: !!message.key.fromMe,
    } : message.key,
    reactions: Array.isArray(message.reactions)
      ? message.reactions.map((reaction) => ({
        ...reaction,
        name: reaction.fromMe ? 'You' : 'Participant',
        senderPhone: null,
      }))
      : message.reactions,
  };
}

function obfuscatePublicChat(user, chat) {
  if (!isPublicMagicUser(user) || !chat) return chat;
  const label = publicChatLabel(chat);
  return {
    ...chat,
    name: label,
    subject: label,
    phone: null,
    verifiedName: null,
    displayName: null,
    shortName: null,
    pushName: null,
    about: '',
    description: null,
    communityName: chat.communityName ? 'Shared Community' : null,
    communityDescription: null,
    communityPicture: null,
    profilePicture: null,
    profilePicUrl: null,
    inviteCode: null,
    lastMessage: obfuscatePublicMessage(chat.lastMessage),
    participants: Array.isArray(chat.participants)
      ? chat.participants.map((participant, index) => obfuscatePublicParticipant(participant, index))
      : chat.participants,
  };
}

function obfuscatePublicCommunity(user, community) {
  if (!isPublicMagicUser(user) || !community) return community;
  const obfuscateGroup = (group, index = 0) => {
    if (!group) return group;
    const label = `Shared Group ${index + 1}`;
    return {
      ...group,
      name: label,
      subject: label,
      description: null,
      inviteCode: null,
      profilePicture: null,
      profilePicUrl: null,
      picture: null,
      participants: Array.isArray(group.participants)
        ? group.participants.map((participant, participantIndex) => obfuscatePublicParticipant(participant, participantIndex))
        : group.participants,
    };
  };
  const subgroups = Array.isArray(community.subgroups)
    ? community.subgroups.map((group, index) => obfuscateGroup(group, index))
    : community.subgroups;
  return {
    ...community,
    name: 'Shared Community',
    subject: 'Shared Community',
    description: null,
    profilePicture: null,
    profilePicUrl: null,
    picture: null,
    inviteCode: null,
    owner: null,
    ownerPn: null,
    subjectOwner: null,
    subjectOwnerPn: null,
    descOwner: null,
    descOwnerPn: null,
    author: null,
    authorPn: null,
    subgroups,
    linkedGroups: subgroups,
    groups: subgroups,
  };
}

function obfuscatePublicMessages(user, messages = []) {
  if (!isPublicMagicUser(user)) return messages;
  return (Array.isArray(messages) ? messages : []).map((message) => obfuscatePublicMessage(message));
}

function publicPollResultsPlaceholder(messageId) {
  return {
    pollMessageId: String(messageId || '').trim(),
    question: 'Poll hidden',
    selectableOptionsCount: 0,
    totalVoters: 0,
    options: [],
    hidden: true,
  };
}

function publicEventResponsesPlaceholder(messageId) {
  return {
    eventMessageId: String(messageId || '').trim(),
    name: 'Event hidden',
    responses: [],
    totalResponses: 0,
    hidden: true,
  };
}

function hasExplicitResourceFilter(db, user, sessionId, resourceType) {
  if (!db || !user || user.magicMode || Access.isAdminUser(user)) return false;
  try {
    const allowed = Access.getResourceAccessForUser(db, user.id, sessionId, resourceType);
    return Array.isArray(allowed) && allowed.length > 0;
  } catch {
    return false;
  }
}

function communitySubgroupIds(community) {
  const groups = [
    ...(Array.isArray(community?.subgroups) ? community.subgroups : []),
    ...(Array.isArray(community?.linkedGroups) ? community.linkedGroups : []),
    ...(Array.isArray(community?.groups) ? community.groups : []),
  ];
  return [...new Set(groups.map((group) => jid(group?.id || group?.jid || '')).filter(Boolean))];
}

function filterCommunityGroupsForAccess(user, sessionId, community, groupRestricted, scopedGroupId = '') {
  const db = globalDb.getDb();
  const keepGroup = (group) => {
    const groupId = jid(group?.id || group?.jid || '');
    if (!groupId) return false;
    if (scopedGroupId) return groupId === scopedGroupId;
    if (!groupRestricted) return true;
    return Permissions.hasWhatsappResourceAccess(db, user, sessionId, 'group', groupId, 'viewer');
  };
  const next = { ...community };
  for (const key of ['subgroups', 'linkedGroups', 'groups']) {
    if (Array.isArray(community?.[key])) next[key] = community[key].filter(keepGroup);
  }
  const visibleIds = new Set(communitySubgroupIds(next));
  if (next.announcementGroup && !visibleIds.has(jid(next.announcementGroup))) next.announcementGroup = null;
  if (next.announcementId && !visibleIds.has(jid(next.announcementId))) next.announcementId = null;
  next.size = Array.isArray(next.subgroups) ? next.subgroups.length : Number(next.size || 0);
  return next;
}

function communityAllowed(user, sessionId, community) {
  const db = globalDb.getDb();
  const communityId = jid(community?.id || community?.jid || community?.communityId || '');
  if (!communityId) return null;
  if (user?.magicMode && (Access.isSupportMagicRole(user) || Access.isGroupOperatorMagicRole(user))) return null;

  const scopedResourceType = String(user?.magicResourceType || '').trim().toLowerCase();
  const scopedResourceId = jid(user?.magicResourceId || '');
  if (user?.magicMode && scopedResourceId) {
    if (['url', 'route', 'page'].includes(scopedResourceType)) {
      const scope = magicUrlScope(user.magicResourceId);
      if (scope.chatId) return null;
      return scope.screen === 'communities'
        ? obfuscatePublicCommunity(user, filterCommunityGroupsForAccess(user, sessionId, community, false))
        : null;
    }
    if (['community', 'communities'].includes(scopedResourceType)) {
      if (!Access.resourceIdsMatch(communityId, scopedResourceId)) return null;
      return Permissions.hasWhatsappResourceAccess(db, user, sessionId, 'community', communityId, 'viewer')
        ? obfuscatePublicCommunity(user, filterCommunityGroupsForAccess(user, sessionId, community, false))
        : null;
    }
    if (['group', 'groups'].includes(scopedResourceType)) {
      return null;
    }
    return null;
  }

  const groupRestricted = hasExplicitResourceFilter(db, user, sessionId, 'group');
  const communityRestricted = hasExplicitResourceFilter(db, user, sessionId, 'community');
  if (!groupRestricted && !communityRestricted) {
    return chatAllowed(user, sessionId, { id: communityId, isGroup: true, isNewsletter: false })
      ? obfuscatePublicCommunity(user, filterCommunityGroupsForAccess(user, sessionId, community, false))
      : null;
  }

  if (
    communityRestricted
    && Permissions.hasWhatsappResourceAccess(db, user, sessionId, 'community', communityId, 'viewer')
  ) {
    return obfuscatePublicCommunity(user, filterCommunityGroupsForAccess(user, sessionId, community, false));
  }

  if (groupRestricted) {
    const visible = filterCommunityGroupsForAccess(user, sessionId, community, true);
    if ((Array.isArray(visible.subgroups) && visible.subgroups.length)
      || Permissions.hasWhatsappResourceAccess(db, user, sessionId, 'group', communityId, 'viewer')) {
      return obfuscatePublicCommunity(user, visible);
    }
  }

  return null;
}

function filterCommunitiesForAccess({ sessionId, user, communities = [] }) {
  return (Array.isArray(communities) ? communities : [])
    .map((community) => communityAllowed(user, sessionId, community))
    .filter(Boolean);
}

function participantOut(state, participant) {
  const rawJid = jid(participant?.jid || participant?.id || participant?.lid || participant?.phone || participant?.pn || '');
  const participantPhone = phone(
    participant?.pn
    || participant?.phone
    || participant?.phoneNumber
    || participant?.pnJid
    || (rawJid.endsWith('@lid') ? '' : rawJid)
  );
  const contact = contactByAlias(state, rawJid)
    || (participant?.lid ? contactByAlias(state, participant.lid) : null)
    || (participantPhone ? contactByAlias(state, participantPhone) : null)
    || null;
  const directChat = rawJid ? chatByAlias(state, rawJid) : null;
  const name = projectedIdentityNameFromParts({
    displayName: contact?.displayName || participant?.displayName,
    verifiedName: contact?.verifiedName || participant?.verifiedName,
    shortName: contact?.shortName || participant?.shortName,
    pushName: contact?.pushName || participant?.pushName,
    notify: participant?.notify || contact?.notify,
    name: contact?.name || participant?.name || directChat?.name,
  }) || (participantPhone ? `+${participantPhone}` : null)
    || fallbackDisplayNameForJid(rawJid || participant?.lid || participant?.id, { lid: '' });
  const profilePicture = pick(participant?.profilePicture, contact?.profilePicture, directChat?.profilePicture);
  return {
    ...participant,
    id: rawJid || jid(contact?.jid || contact?.pnJid || contact?.lid || ''),
    jid: rawJid || jid(contact?.jid || contact?.pnJid || contact?.lid || ''),
    lid: jid(participant?.lid || contact?.lid || ''),
    pn: participantPhone || contact?.phone || null,
    phone: participantPhone || contact?.phone || null,
    phoneNumber: participantPhone || contact?.phone || null,
    name,
    shortName: pick(participant?.shortName, contact?.shortName),
    verifiedName: pick(participant?.verifiedName, contact?.verifiedName),
    profilePicture,
    profilePicUrl: profilePicture,
  };
}

function participantByAlias(state, chatId, ...records) {
  const bag = state.participants.get(jid(chatId));
  const aliases = participantAliases(...records);
  if (!bag?.size || !aliases.length) return null;
  for (const [key, participant] of bag.entries()) {
    const existingAliases = participantAliases(key, participant);
    if (existingAliases.some((alias) => aliases.includes(alias))) {
      return participant || null;
    }
  }
  return null;
}

function participantByAnyAlias(state, ...records) {
  const aliases = participantAliases(...records);
  if (!aliases.length || !state?.participants?.size) return null;
  for (const bag of state.participants.values()) {
    if (!bag?.size) continue;
    for (const [key, participant] of bag.entries()) {
      const existingAliases = participantAliases(key, participant);
      if (existingAliases.some((alias) => aliases.includes(alias))) {
        return participant || null;
      }
    }
  }
  return null;
}

function upsertLiveGroupMetadataProjection({ sessionId, metadata }) {
  const db = openWritableSessionProjectionDb(sessionId);
  const groupId = jid(metadata?.id);
  if (!db || !groupId) {
    try { db?.close(); } catch {}
    return null;
  }

  // Whole body is wrapped so the writable handle + WAL are ALWAYS released:
  // the un-guarded db.prepare() calls below used to leak a SQLite handle per
  // call whenever a projection table was missing (older session DBs).
  try {
    const updatedAt = Date.now();
    const groupName = pick(metadata?.subject, metadata?.notify, metadata?.name);
    const groupPicture = pick(metadata?.picture?.directPath, metadata?.profilePicture, metadata?.profilePicUrl);

    try {
      db.prepare(`
        INSERT INTO proj_chats (
          chat_id,
          chat_kind,
          canonical_jid,
          display_name,
          phone,
          archived,
          pinned,
          muted,
          conversation_ts,
          last_message_id,
          last_message_ts,
          last_message_preview,
          unread_count,
          profile_picture
        ) VALUES (?, ?, ?, ?, ?, 0, 0, NULL, NULL, NULL, NULL, NULL, 0, ?)
        ON CONFLICT(chat_id) DO UPDATE SET
          chat_kind = COALESCE(excluded.chat_kind, proj_chats.chat_kind),
          canonical_jid = COALESCE(excluded.canonical_jid, proj_chats.canonical_jid),
          display_name = COALESCE(excluded.display_name, proj_chats.display_name),
          profile_picture = COALESCE(excluded.profile_picture, proj_chats.profile_picture)
      `).run(
        groupId,
        'group',
        groupId,
        groupName,
        null,
        groupPicture
      );
    } catch {}

    try {
      db.prepare(`
        INSERT INTO proj_group (
          group_jid,
          subject,
          description,
          announce,
          restrict,
          member_add_mode,
          join_approval_mode,
          invite_code,
          profile_picture,
          updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(group_jid) DO UPDATE SET
          subject = COALESCE(excluded.subject, proj_group.subject),
          description = COALESCE(excluded.description, proj_group.description),
          announce = COALESCE(excluded.announce, proj_group.announce),
          restrict = COALESCE(excluded.restrict, proj_group.restrict),
          member_add_mode = COALESCE(excluded.member_add_mode, proj_group.member_add_mode),
          join_approval_mode = COALESCE(excluded.join_approval_mode, proj_group.join_approval_mode),
          invite_code = COALESCE(excluded.invite_code, proj_group.invite_code),
          profile_picture = COALESCE(excluded.profile_picture, proj_group.profile_picture),
          updated_at = excluded.updated_at
      `).run(
        groupId,
        groupName,
        pick(metadata?.desc, metadata?.description),
        metadata?.announce == null ? null : (metadata.announce ? 1 : 0),
        metadata?.restrict == null ? null : (metadata.restrict ? 1 : 0),
        metadata?.memberAddMode == null ? null : (metadata.memberAddMode ? 1 : 0),
        metadata?.joinApprovalMode == null ? null : (metadata.joinApprovalMode ? 1 : 0),
        pick(metadata?.inviteCode),
        groupPicture,
        updatedAt
      );
    } catch {}

    const upsertContact = db.prepare(`
      INSERT INTO proj_contact_unified (
        contact_uid,
        canonical_jid,
        pn_jid,
        lid_jid,
        phone,
        display_name,
        short_name,
        push_name,
        verified_name,
        about,
        profile_picture,
        is_business
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, 0)
      ON CONFLICT(contact_uid) DO UPDATE SET
        canonical_jid = COALESCE(excluded.canonical_jid, proj_contact_unified.canonical_jid),
        pn_jid = COALESCE(excluded.pn_jid, proj_contact_unified.pn_jid),
        lid_jid = COALESCE(excluded.lid_jid, proj_contact_unified.lid_jid),
        phone = COALESCE(excluded.phone, proj_contact_unified.phone),
        display_name = COALESCE(proj_contact_unified.display_name, excluded.display_name),
        short_name = COALESCE(excluded.short_name, proj_contact_unified.short_name),
        push_name = COALESCE(excluded.push_name, proj_contact_unified.push_name),
        verified_name = COALESCE(excluded.verified_name, proj_contact_unified.verified_name),
        profile_picture = COALESCE(excluded.profile_picture, proj_contact_unified.profile_picture)
    `);
    const upsertParticipant = db.prepare(`
      INSERT INTO proj_group_participant (
        group_jid,
        participant_jid,
        participant_lid,
        participant_pn_jid,
        participant_phone,
        display_name,
        notify,
        verified_name,
        profile_picture,
        is_admin,
        is_super_admin,
        rank
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const deleteParticipants = db.prepare('DELETE FROM proj_group_participant WHERE group_jid = ?');

    // DELETE + re-INSERT of the participant list runs in one transaction: a
    // crash mid-rewrite used to leave the group with zero participants.
    const replaceParticipants = db.transaction(() => {
      deleteParticipants.run(groupId);
      for (const participant of (Array.isArray(metadata?.participants) ? metadata.participants : [])) {
        const participantLid = jid(participant?.lid || (String(participant?.id || '').endsWith('@lid') ? participant.id : ''));
        // Never derive a phone from a LID jid — LID digits are NOT phone numbers
        // and pollute contact identity when stored as one.
        const participantRawId = String(participant?.id || participant?.jid || '');
        const participantPnSource = participantRawId.endsWith('@lid') ? '' : participantRawId;
        const participantPhone = phone(participant?.phoneNumber || participant?.pn || participantPnSource);
        const participantPnJid = jid(participantPhone ? `${participantPhone}@s.whatsapp.net` : '');
        const participantJid = jid(participant?.id || participant?.jid || participantPnJid || participantLid);
        if (!participantJid && !participantLid) continue;

        const participantName = meaningfulName(
          participant?.displayName,
          participant?.notify,
          participant?.name,
          participant?.verifiedName
        );
        const verifiedName = pick(participant?.verifiedName);
        const profilePicture = participant?.imgUrl === 'removed'
          ? null
          : pick(participant?.imgUrl, participant?.profilePicture, participant?.profilePicUrl);
        const contactUid = directContactAlias(participantJid, participantPnJid, participantLid, participantPhone);

        if (contactUid) {
          try {
            upsertContact.run(
              contactUid,
              contactUid,
              contactUid,
              participantPnJid || null,
              participantLid || null,
              participantPhone || null,
              participantName || null,
              pick(participant?.notify),
              pick(participant?.notify),
              verifiedName || null,
              profilePicture
            );
          } catch {}
        }

        const role = String(participant?.admin || '').trim().toLowerCase();
        const isSuperAdmin = role === 'superadmin' ? 1 : 0;
        const isAdmin = isSuperAdmin || role === 'admin' ? 1 : 0;
        const rank = isSuperAdmin ? 2 : (isAdmin ? 1 : 0);
        try {
          upsertParticipant.run(
            groupId,
            participantJid || participantLid,
            participantLid || null,
            participantPnJid || null,
            participantPhone || null,
            participantName || null,
            pick(participant?.notify),
            verifiedName || null,
            profilePicture,
            isAdmin,
            isSuperAdmin,
            rank
          );
        } catch {}
      }
    });
    try {
      replaceParticipants();
    } catch {}

    try {
      db.prepare(`
        INSERT INTO proj_checkpoint (projector_name, last_ingest_event_id)
        VALUES ('live_groups', 0)
        ON CONFLICT(projector_name) DO UPDATE SET
          last_ingest_event_id = CASE
            WHEN excluded.last_ingest_event_id > proj_checkpoint.last_ingest_event_id
              THEN excluded.last_ingest_event_id
            ELSE proj_checkpoint.last_ingest_event_id
          END
      `).run();
    } catch {}
  } finally {
    try {
      db.close();
    } catch {}
  }
  return groupId;
}

function ingestLiveGroupMetadata({ sessionId, metadata }) {
  return upsertLiveGroupMetadataProjection({ sessionId, metadata });
}

function chatOut(state, chat) {
  const participantEvidence = !chat.isGroup && !chat.isNewsletter
    ? participantOut(state, participantByAnyAlias(state, chat.id, chat.phone))
    : null;
  const contact = !chat.isGroup && !chat.isNewsletter
    ? (
        contactByAlias(state, chat.id)
        || (chat.phone ? contactByAlias(state, chat.phone) : null)
        || (participantEvidence?.lid ? contactByAlias(state, participantEvidence.lid) : null)
        || (participantEvidence?.phone ? contactByAlias(state, participantEvidence.phone) : null)
      )
    : null;
  const participants = chat.isGroup ? [...(state.participants.get(chat.id)?.values() || [])].map((participant) => participantOut(state, participant)) : [];
  const newsletterParticipants = chat.isNewsletter ? [...(state.newsletterParticipants.get(chat.id)?.values() || [])] : [];
  const newsletterAdminCount = newsletterParticipants.filter((item) => String(item?.role || '').toUpperCase() === 'ADMIN').length;
  const lastMessage = chat.lastMessageId ? state.messages.get(chat.lastMessageId) || null : null;
  const groupName = chat.isGroup
    ? meaningfulName(chat.name, chat.subject, chat.notify, chat.description)
      || pick(chat.name, chat.subject, chat.notify)
      || fallbackDisplayNameForJid(chat.id, { group: 'Group' })
    : null;
  const newsletterName = chat.isNewsletter
    ? meaningfulName(chat.name, chat.subject, chat.notify, chat.description)
      || pick(chat.name, chat.subject, chat.notify)
      || fallbackDisplayNameForJid(chat.id, { newsletter: 'Channel' })
    : null;
  const directPhone = contact?.phone || participantEvidence?.phone || chat.phone || null;
  const directName = projectedIdentityNameFromParts({
    displayName: contact?.displayName || chat.displayName,
    verifiedName: contact?.verifiedName || participantEvidence?.verifiedName,
    shortName: contact?.shortName || participantEvidence?.shortName,
    pushName: contact?.pushName || participantEvidence?.pushName,
    notify: chat.notify,
    name: contact?.name || participantEvidence?.name || chat.name || chat.subject,
  })
    || (directPhone ? `+${directPhone}` : fallbackDisplayNameForJid(chat.id));
  return {
    id: chat.id,
    name: chat.isGroup ? groupName : (chat.isNewsletter ? newsletterName : directName),
    phone: chat.isGroup || chat.isNewsletter ? null : directPhone,
    isGroup: !!chat.isGroup,
    isNewsletter: !!chat.isNewsletter,
    archived: !!chat.archived,
    pinned: !!chat.pinned,
    description: pick(chat.description),
    announce: chat.announce != null ? !!chat.announce : null,
    restrict: chat.restrict != null ? !!chat.restrict : null,
    memberAddMode: chat.memberAddMode != null ? !!chat.memberAddMode : null,
    joinApprovalMode: chat.joinApprovalMode != null ? !!chat.joinApprovalMode : null,
    inviteCode: pick(chat.inviteCode),
    unreadCount: Number(chat.unreadCount || 0),
    conversationTimestamp: chat.conversationTimestamp || chat.lastMessageTimestamp || 0,
    lastMessage: lastMessage ? messageOut(state, lastMessage) : null,
    lastMessageTimestamp: chat.lastMessageTimestamp || chat.conversationTimestamp || 0,
    participantCount: participants.length,
    participants,
    participantsObservedCount: newsletterParticipants.length,
    participantsObserved: newsletterParticipants,
    adminCount: newsletterAdminCount,
    muted: chat.muted != null ? !!chat.muted : null,
    muteState: pick(chat.muteState),
    verification: pick(chat.verification),
    reactionCodes: Array.isArray(chat.reactionCodes) ? chat.reactionCodes : [],
    profilePicture: pick(chat.profilePicture, contact?.profilePicture, participantEvidence?.profilePicture),
    profilePicUrl: pick(chat.profilePicture, contact?.profilePicture, participantEvidence?.profilePicture),
  };
}

function messageOut(state, msg) {
  const participant = isJidGroup(msg.chatId)
    ? participantOut(state, participantByAlias(state, msg.chatId, msg.sender, msg.senderPhone))
    : null;
  const contact = contactByAlias(state, msg.sender)
    || (msg.senderPhone ? contactByAlias(state, msg.senderPhone) : null)
    || (participant?.lid ? contactByAlias(state, participant.lid) : null)
    || null;
  const directChat = msg.sender ? chatByAlias(state, msg.sender) : null;
  const senderPhone = msg.senderPhone || participant?.phone || contact?.phone || null;
  const senderName = projectedIdentityNameFromParts({
    displayName: contact?.displayName || participant?.displayName,
    verifiedName: contact?.verifiedName || participant?.verifiedName,
    shortName: contact?.shortName || participant?.shortName,
    pushName: contact?.pushName || participant?.pushName,
    name: contact?.name || participant?.name || msg.senderName || directChat?.name,
  }) || (senderPhone ? `+${senderPhone}` : null) || fallbackDisplayNameForJid(msg.sender) || null;
  return {
    id: msg.id,
    chatId: msg.chatId,
    timestamp: msg.timestamp,
    fromMe: !!msg.fromMe,
    sender: msg.sender || null,
    senderName,
    senderPhone,
    type: msg.type || 'unknown',
    text: msg.text || null,
    caption: msg.caption || null,
    content: msg.content || null,
    mentions: Array.isArray(msg.mentions) ? msg.mentions : [],
    quotedMessage: msg.quotedMessage || null,
    mediaUrl: msg.mediaUrl || null,
    thumbnail: msg.thumbnail || null,
    filename: msg.filename || null,
    mimeType: msg.mimeType || null,
    ack: msg.ack || null,
    reactions: Array.isArray(msg.reactions) ? msg.reactions : [],
    isEdited: !!msg.isEdited,
    isViewOnce: !!msg.isViewOnce,
    isForwarded: !!msg.isForwarded,
  };
}

function callEventRows(db, limit = 100) {
  const scanLimit = Math.min(Math.max(Number(limit) || 100, 20), 1000);
  return db.prepare(
    `SELECT id, payload, created_at
     FROM ingest_events
     WHERE event_type = 'call'
     ORDER BY id DESC
     LIMIT ?`
  ).all(scanLimit);
}

function normalizeCallEntry(raw, createdAt) {
  const id = String(raw?.id || '').trim();
  if (!id) return null;

  const chatId = jid(raw?.chatId || raw?.groupJid || raw?.from);
  const from = jid(raw?.from || raw?.chatId || raw?.groupJid);
  const timestamp = tsMs(raw?.date) || Number(createdAt || Date.now());
  return {
    id,
    chatId,
    from,
    groupJid: jid(raw?.groupJid),
    timestamp,
    status: pick(raw?.status) || 'unknown',
    isVideo: !!raw?.isVideo,
    isGroup: !!raw?.isGroup,
    offline: !!raw?.offline,
    duration: Number(raw?.duration || 0) || null,
  };
}

function callOut(state, call) {
  const chat = chatByAlias(state, call.chatId) || null;
  const contact = contactByAlias(state, call.from) || contactByAlias(state, call.chatId) || null;
  const group = call.groupJid ? chatByAlias(state, call.groupJid) : null;
  const resolvedPhone = phone(call.from || call.chatId);
  return {
    id: call.id,
    chatId: call.chatId,
    from: call.from || call.chatId,
    fromPhone: resolvedPhone,
    name: projectedIdentityNameFromParts({
      displayName: contact?.displayName,
      verifiedName: contact?.verifiedName,
      shortName: contact?.shortName,
      pushName: contact?.pushName,
      name: contact?.name || chat?.name || group?.name,
    }) || (resolvedPhone ? `+${resolvedPhone}` : null) || fallbackDisplayNameForJid(call.from || call.chatId),
    timestamp: call.timestamp,
    status: call.status,
    isVideo: !!call.isVideo,
    isGroup: !!call.isGroup,
    groupJid: call.groupJid || null,
    offline: !!call.offline,
    duration: call.duration,
    type: 'call',
    text: call.status,
    sender: call.from || call.chatId,
    senderName: projectedIdentityNameFromParts({
      displayName: contact?.displayName,
      verifiedName: contact?.verifiedName,
      shortName: contact?.shortName,
      pushName: contact?.pushName,
      name: contact?.name || chat?.name || group?.name,
    }) || null,
    senderPhone: resolvedPhone,
    fromMe: false,
    content: {
      callId: call.id,
      status: call.status,
      isVideo: !!call.isVideo,
      duration: call.duration,
    },
  };
}

function collectCalls(sessionId, limit = 50) {
  const projectedDb = openSessionProjectionDb(sessionId);
  if (hasProjectedCallAuthority(projectedDb)) {
    const rows = projectedDb.prepare(`
      SELECT call_id, chat_id, from_jid, status, is_video, is_group, duration, timestamp
      FROM proj_calls
      ORDER BY COALESCE(timestamp, 0) DESC, call_id DESC
      LIMIT ?
    `).all(Math.min(Math.max(Number(limit) || 50, 20), 1000));
    return rows.map((row) => projectedCallOut(projectedDb, row)).filter(Boolean);
  }

  const file = sessionDbPath(sessionId);
  const db = openCachedReadonlyDatabase(file);
  const deduped = new Map();
  const rows = callEventRows(db, Math.max(limit * 8, 100));
  for (const row of rows) {
    const payload = parseJson(row.payload, []);
    const entries = Array.isArray(payload) ? payload : [payload];
    for (const entry of entries) {
      const normalized = normalizeCallEntry(entry, row.created_at);
      if (!normalized?.id || deduped.has(normalized.id)) continue;
      deduped.set(normalized.id, normalized);
    }
  }
  return [...deduped.values()]
    .sort((a, b) => Number(b.timestamp || 0) - Number(a.timestamp || 0) || a.id.localeCompare(b.id))
    .map((call) => projectedCallOut(projectedDb, {
      call_id: call.id,
      chat_id: call.chatId,
      from_jid: call.from || call.chatId,
      status: call.status,
      is_video: call.isVideo ? 1 : 0,
      is_group: call.isGroup ? 1 : 0,
      duration: call.duration,
      timestamp: call.timestamp,
    }) || {
      id: call.id,
      chatId: call.chatId,
      from: call.from || call.chatId,
      fromPhone: phone(call.from || call.chatId),
      name: (phone(call.from || call.chatId) ? `+${phone(call.from || call.chatId)}` : null)
      || fallbackDisplayNameForJid(call.from || call.chatId),
      timestamp: call.timestamp,
      status: call.status,
      isVideo: !!call.isVideo,
      isGroup: !!call.isGroup,
      groupJid: call.groupJid || null,
      offline: !!call.offline,
      duration: call.duration,
      type: 'call',
      text: call.status,
      sender: call.from || call.chatId,
      senderName: null,
      senderPhone: phone(call.from || call.chatId),
      fromMe: false,
      content: {
        callId: call.id,
        status: call.status,
        isVideo: !!call.isVideo,
        duration: call.duration,
      },
    });
}

function forEachMessage({ sessionId, chatId = null }, visitor) {
  if (!fs.existsSync(sessionDbPath(sessionId))) return;
  const projectedDb = openSessionProjectionDb(sessionId);
  if (hasProjectedMessageAuthority(projectedDb)) {
    const projectedChat = chatId ? getProjectedChatRow(projectedDb, chatId) : null;
    const canonicalChatId = projectedChat ? projectedChat.chat_id : (chatId ? jid(chatId) : null);
    const rows = projectedDb.prepare(`
      SELECT
        m.message_id,
        m.chat_id,
        m.sender_jid,
        m.sender_lid,
        m.sender_pn_jid,
        m.sender_phone,
        m.sender_name,
        m.type,
        m.text,
        m.caption,
        m.timestamp,
        m.from_me,
        m.ack,
        m.stub_type,
        m.is_deleted,
        m.is_edited,
        m.payload
      FROM proj_messages m
      ${canonicalChatId ? 'WHERE m.chat_id = ?' : ''}
      ORDER BY COALESCE(m.timestamp, 0) DESC, m.message_id DESC
    `).all(...(canonicalChatId ? [canonicalChatId] : []));
    const projectedState = emptyState();
    for (const row of rows) {
      const message = projectedMessageOut(row);
      if (!message) continue;
      if (visitor(message, projectedState) === false) break;
    }
    return;
  }

  const state = stateFromRetainedOrCache(sessionId);
  const canonicalChatId = chatId ? chatByAlias(state, chatId)?.id || jid(chatId) : null;
  const source = canonicalChatId
    ? (state.chatMessages.get(canonicalChatId) || []).map((id) => state.messages.get(id)).filter(Boolean)
    : state.messages.values();

  for (const message of source) {
    if (!message) continue;
    if (visitor(message, state) === false) break;
  }
}

function searchProjectedMessages({ sessionId, chatId = null, query, aiType = '', limit = 50 }) {
  const db = openSessionProjectionDb(sessionId);
  if (!hasProjectedMessageAuthority(db)) return null;
  const searchTerm = String(query || '').trim().toLowerCase();
  const typeTerm = String(aiType || '').trim().toLowerCase().replace(/[\s-]+/g, '_');
  const maxRows = Math.min(Math.max(Number(limit) || 50, 1), 200);
  if (!searchTerm && !typeTerm) return [];

  const projectedChat = chatId ? getProjectedChatRow(db, chatId) : null;
  const canonicalChatId = projectedChat ? projectedChat.chat_id : (chatId ? jid(chatId) : null);
  const likeTerm = `%${searchTerm.replace(/[%_]/g, (value) => `\\${value}`)}%`;
  const hasInfo = tableExists(db, 'proj_message_info');
  if (typeTerm && !hasInfo) return [];
  const where = [];
  const params = [];
  if (canonicalChatId) {
    where.push('m.chat_id = ?');
    params.push(canonicalChatId);
  }
  if (searchTerm) {
    where.push("LOWER(COALESCE(m.text, m.caption, '')) LIKE ? ESCAPE '\\'");
    params.push(likeTerm);
  }
  if (typeTerm) {
    where.push('LOWER(COALESCE(mi.ai_type, ?)) = ?');
    params.push('', typeTerm);
  }
  const rows = db.prepare(`
    SELECT
      m.message_id,
      m.chat_id,
      m.timestamp,
      m.from_me,
      m.sender_name,
      m.sender_phone,
      m.type,
      COALESCE(m.text, m.caption, '') AS content,
      ${hasInfo ? 'mi.ai_type AS ai_type, mi.route AS ai_route, mi.confidence AS ai_confidence,' : "NULL AS ai_type, NULL AS ai_route, NULL AS ai_confidence,"}
      m.payload
    FROM proj_messages m
    ${hasInfo ? 'LEFT JOIN proj_message_info mi ON mi.chat_id = m.chat_id AND mi.message_id = m.message_id' : ''}
    WHERE ${where.length ? where.join(' AND ') : '1 = 1'}
    ORDER BY COALESCE(m.timestamp, 0) DESC, m.message_id DESC
    LIMIT ?
  `).all(...params, maxRows);

  return rows.map((row) => ({
    session_id: sessionId,
    chat_id: row.chat_id,
    message_id: row.message_id,
    timestamp: Number(row.timestamp || 0),
    from_me: row.from_me ? 1 : 0,
    sender: row.sender_name || row.sender_phone || '',
    type: row.type || 'unknown',
    aiType: row.ai_type || '',
    aiRoute: row.ai_route || '',
    aiConfidence: row.ai_confidence ?? null,
    content: String(row.content || ''),
    data: normalizeProjectedRawMessage(row.payload)?.message || null,
  }));
}

function searchMessages({ sessionId, chatId = null, query, aiType = '', limit = 50 }) {
  const projected = searchProjectedMessages({ sessionId, chatId, query, aiType, limit });
  if (projected) return projected;
  const searchTerm = String(query || '').trim().toLowerCase();
  const typeTerm = String(aiType || '').trim();
  const maxRows = Math.min(Math.max(Number(limit) || 50, 1), 200);
  if (!searchTerm || typeTerm) return [];
  if (!fs.existsSync(sessionDbPath(sessionId))) return [];

  const matches = [];
  const pushMatch = (candidate) => {
    matches.push(candidate);
    matches.sort((a, b) => Number(b.timestamp || 0) - Number(a.timestamp || 0) || String(b.message_id || '').localeCompare(String(a.message_id || '')));
    if (matches.length > maxRows) matches.length = maxRows;
  };

  forEachMessage({ sessionId, chatId }, (message) => {
    const content = pick(message.text, message.caption);
    if (!content || !String(content).toLowerCase().includes(searchTerm)) return;
    pushMatch({
      session_id: sessionId,
      chat_id: message.key?.remoteJid || message.chatId,
      message_id: message.id,
      timestamp: message.timestamp,
      from_me: message.fromMe ? 1 : 0,
      type: message.type || 'unknown',
      content,
      data: message.raw?.message || null,
    });
  });

  return matches;
}

function getProjectedSessionMetrics(sessionId) {
  const db = openSessionProjectionDb(sessionId);
  if (!hasProjectedMessageAuthority(db)) return null;
  const summary = db.prepare(`
    SELECT
      COUNT(*) AS total,
      COALESCE(SUM(CASE WHEN from_me = 1 THEN 1 ELSE 0 END), 0) AS sent,
      COALESCE(SUM(CASE WHEN from_me = 0 THEN 1 ELSE 0 END), 0) AS received
    FROM proj_messages
    WHERE COALESCE(timestamp, 0) > 0
  `).get();
  const dailyRows = db.prepare(`
    SELECT
      CAST((timestamp / 86400000) AS INTEGER) * 86400000 AS bucket,
      COUNT(*) AS total,
      COALESCE(SUM(CASE WHEN from_me = 1 THEN 1 ELSE 0 END), 0) AS sent,
      COALESCE(SUM(CASE WHEN from_me = 0 THEN 1 ELSE 0 END), 0) AS received,
      GROUP_CONCAT(DISTINCT chat_id) AS chats
    FROM proj_messages
    WHERE COALESCE(timestamp, 0) > 0
    GROUP BY bucket
  `).all();
  const hourlyRows = db.prepare(`
    SELECT
      CAST((timestamp / 3600000) AS INTEGER) * 3600000 AS bucket,
      COUNT(*) AS total
    FROM proj_messages
    WHERE COALESCE(timestamp, 0) > 0
    GROUP BY bucket
  `).all();
  const metrics = createEmptyMetrics();
  metrics.total = Number(summary?.total || 0);
  metrics.sent = Number(summary?.sent || 0);
  metrics.received = Number(summary?.received || 0);
  for (const row of dailyRows) {
    const bucket = Number(row.bucket || 0);
    metrics.daily.set(bucket, {
      total: Number(row.total || 0),
      sent: Number(row.sent || 0),
      received: Number(row.received || 0),
      chats: new Set(String(row.chats || '').split(',').map((value) => String(value || '').trim()).filter(Boolean)),
    });
  }
  for (const row of hourlyRows) {
    metrics.hourly.set(Number(row.bucket || 0), Number(row.total || 0));
  }
  return metrics;
}

function getOrderedChatIds(state, includeNewsletters = false) {
  const cacheKey = includeNewsletters ? '__with_newsletters__' : '__default__';
  if (!state.orderedChatIds || !state.orderedChatIds[cacheKey]) {
    const ordered = [...state.chats.values()]
      .filter((chat) => includeNewsletters || !chat.isNewsletter)
      .sort(compareChatListOrder)
      .map((chat) => chat.id);
    state.orderedChatIds = state.orderedChatIds || {};
    state.orderedChatIds[cacheKey] = ordered;
  }
  return state.orderedChatIds[cacheKey];
}

function getOrderedContacts(state) {
  if (!state.orderedContacts) {
    state.orderedContacts = [...state.contacts.values()]
      .sort((a, b) => (pickIdentityDisplayName(a, { includePhone: true }) || '').localeCompare(pickIdentityDisplayName(b, { includePhone: true }) || ''));
  }
  return state.orderedContacts;
}

function getContactDirectory(state) {
  if (!state.contactDirectory) {
    const byJid = new Map();
    const byPhone = new Map();
    for (const contact of state.contacts.values()) {
      const normalizedJids = [...new Set([
        jid(contact.jid || ''),
        jid(contact.pnJid || ''),
        jid(contact.lid || ''),
      ].filter(Boolean))];
      const normalizedPhone = phone(contact.phone || contact.phoneNumber || contact.pn || contact.pnJid || contact.jid || '');
      for (const normalizedJid of normalizedJids) {
        if (!byJid.has(normalizedJid)) byJid.set(normalizedJid, contact);
      }
      if (normalizedPhone && !byPhone.has(normalizedPhone)) byPhone.set(normalizedPhone, contact);
    }
    state.contactDirectory = { byJid, byPhone };
  }
  return state.contactDirectory;
}

function projectedContactRecord(row) {
  if (!row) return null;
  const canonicalJid = jid(row.canonical_jid || '');
  const pnJid = jid(row.pn_jid || '');
  const lidJid = jid(row.lid_jid || '');
  const contactPhone = phone(row.phone || pnJid || canonicalJid || lidJid || '');
  const baseJid = canonicalJid || pnJid || lidJid || (contactPhone ? jidNormalizedUser(`${contactPhone}@s.whatsapp.net`) : '');
  if (!baseJid && !contactPhone) return null;
  return {
    uid: String(row.contact_uid || baseJid || contactPhone || '').trim(),
    id: baseJid || null,
    jid: baseJid || null,
    canonicalJid: canonicalJid || baseJid || null,
    pnJid: pnJid || null,
    lid: lidJid || null,
    lidJid: lidJid || null,
    phone: contactPhone || null,
    pn: contactPhone || null,
    phoneNumber: contactPhone || null,
    name: projectedIdentityNameFromParts(row) || (contactPhone ? `+${contactPhone}` : null) || fallbackDirectIdentityLabel(baseJid),
    displayName: pick(row.display_name) || null,
    display_name: pick(row.display_name) || null,
    displayNameRank: Number(row.display_name_rank || 0) || 0,
    display_name_rank: Number(row.display_name_rank || 0) || 0,
    shortName: pick(row.short_name) || null,
    pushName: pick(row.push_name) || null,
    verifiedName: pick(row.verified_name) || null,
    about: pick(row.about) || '',
    profilePicture: pick(row.profile_picture) || null,
    profilePicUrl: pick(row.profile_picture) || null,
    isBusiness: !!row.is_business,
  };
}

function resolveContactIdentity({ sessionId, value }) {
  const raw = String(value || '').trim();
  if (!raw) return null;
  const rawDigits = raw.replace(/\D/g, '');
  const directJid = jid(raw) || '';
  const candidates = [...new Set([
    directJid,
    directJid.endsWith('@lid') ? '' : '',
    rawDigits ? `${rawDigits}@s.whatsapp.net` : '',
    rawDigits ? `${rawDigits}@lid` : '',
  ].filter(Boolean))];
  const db = openSessionProjectionDb(sessionId);
  if (!db) return { found: false, candidates };
  let rows = [];
  try {
    const clauses = [];
    const params = [];
    for (const candidate of candidates) {
      clauses.push('canonical_jid = ? OR pn_jid = ? OR lid_jid = ? OR contact_uid = ?');
      params.push(candidate, candidate, candidate, candidate);
    }
    if (rawDigits) {
      clauses.push('phone = ?');
      params.push(rawDigits);
    }
    rows = db.prepare(`
      SELECT
        contact_uid, canonical_jid, pn_jid, lid_jid, phone,
        display_name, short_name, push_name, verified_name,
        display_name_rank, about, profile_picture, is_business
      FROM proj_contact_unified
      WHERE ${clauses.join(' OR ')}
      LIMIT 5
    `).all(...params);
  } catch {}
  if (!rows.length) return { found: false, candidates };
  // Merge every identity row for the same human: PN row + LID row union.
  const merged = rows.reduce((acc, row) => ({
    contact_uid: acc.contact_uid || row.contact_uid,
    canonical_jid: acc.canonical_jid || row.canonical_jid,
    pn_jid: acc.pn_jid || row.pn_jid,
    lid_jid: acc.lid_jid || row.lid_jid,
    phone: acc.phone || row.phone,
    display_name: acc.display_name || row.display_name,
    short_name: acc.short_name || row.short_name,
    push_name: acc.push_name || row.push_name,
    verified_name: acc.verified_name || row.verified_name,
    display_name_rank: Math.max(Number(acc.display_name_rank || 0) || 0, Number(row.display_name_rank || 0) || 0),
    about: acc.about || row.about,
    profile_picture: acc.profile_picture || row.profile_picture,
    is_business: Number(acc.is_business || 0) || Number(row.is_business || 0),
  }), {});
  const record = projectedContactRecord({ ...merged, contact_uid: merged.contact_uid });
  return {
    found: true,
    candidates,
    matchedRows: rows.length,
    contact: record,
  };
}

function listProjectedContactRecords(sessionId) {
  const db = openSessionProjectionDb(sessionId);
  if (!hasProjectedContactAuthority(db)) return null;
  const rows = db.prepare(`
    SELECT
      contact_uid,
      canonical_jid,
      pn_jid,
      lid_jid,
      phone,
      display_name,
      short_name,
      push_name,
      verified_name,
      display_name_rank,
      about,
      profile_picture,
      is_business
    FROM proj_contact_unified
    ORDER BY COALESCE(display_name, verified_name, push_name, short_name, phone, canonical_jid, contact_uid) COLLATE NOCASE ASC
  `).all();
  const contacts = rows.map((row) => projectedContactRecord(row)).filter(Boolean);
  return contacts;
}

function buildProjectedContactDirectory(contacts = []) {
  function scoreProjectedContactRecord(contact) {
    if (!contact) return -1;
    let score = 0;
    score += Math.min(Number(contact.displayNameRank || contact.display_name_rank || 0) || 0, 100) / 10;
    if (meaningfulName(contact.name, contact.verifiedName, contact.pushName, contact.shortName)) score += 8;
    if (pick(contact.pushName, contact.shortName)) score += 2;
    if (pick(contact.verifiedName)) score += 2;
    if (pick(contact.profilePicture, contact.profilePicUrl)) score += 1;
    if (pick(contact.about)) score += 1;
    if (phone(contact.phone || contact.phoneNumber || contact.pn || contact.jid || '')) score += 1;
    const canonicalJid = jid(contact.jid || contact.canonicalJid || '');
    if (canonicalJid && !canonicalJid.endsWith('@lid')) score += 1;
    return score;
  }

  function chooseProjectedContact(existing, next) {
    if (!existing) return next;
    if (!next) return existing;
    return scoreProjectedContactRecord(next) > scoreProjectedContactRecord(existing) ? next : existing;
  }

  const byJid = new Map();
  const byPhone = new Map();
  for (const contact of Array.isArray(contacts) ? contacts : []) {
    const normalizedJids = [...new Set([
      jid(contact.jid || ''),
      jid(contact.pnJid || ''),
      jid(contact.lid || contact.lidJid || ''),
    ].filter(Boolean))];
    const normalizedPhone = phone(contact.phone || contact.phoneNumber || contact.pn || contact.pnJid || contact.jid || '');
    for (const normalizedJid of normalizedJids) {
      byJid.set(normalizedJid, chooseProjectedContact(byJid.get(normalizedJid), contact));
    }
    if (normalizedPhone) byPhone.set(normalizedPhone, chooseProjectedContact(byPhone.get(normalizedPhone), contact));
  }
  return { byJid, byPhone };
}

function listRetainedContactRecords(sessionId) {
  const file = sessionDbPath(sessionId);
  if (!fs.existsSync(file)) return null;
  const db = openCachedReadonlyDatabase(file);
  const rows = db.prepare(`
    SELECT event_type, payload, created_at
    FROM ingest_events
    WHERE event_type IN (
      'contacts.upsert',
      'contacts.update',
      'lid-mapping.update',
      'messages.upsert',
      'messaging-history.set',
      'chats.upsert',
      'chats.update'
    )
    ORDER BY COALESCE(created_at, 0) ASC, id ASC
  `).all();
  if (!rows.length) return null;

  const state = emptyState();
  applySessionSelfContact(state, getSessionSummary(db));

  for (const row of rows) {
    const type = String(row?.event_type || '').trim();
    const payload = parseJson(row?.payload, null);
    if (!type) continue;

    if (type === 'contacts.upsert') {
      for (const item of payloadItems(payload)) {
        bindContact(state, [item?.id, item?.lid, item?.pnJid, item?.phoneNumber, item?.accountLid], {
          phone: phone(item?.phoneNumber || item?.pnJid || item?.id),
          pnJid: item?.phoneNumber || item?.pnJid || item?.id,
          lid: item?.lid || item?.accountLid,
          name: pick(item?.name, item?.notify, item?.displayName),
          nameSource: item?.name ? 'contact-sync' : '',
          shortName: pick(item?.notify, item?.displayName),
          verifiedName: pick(item?.verifiedName),
          about: pick(item?.status),
          profilePicture: item?.imgUrl === 'removed' ? null : pick(item?.imgUrl),
          isBusiness: item?.isBusiness,
        });
      }
      continue;
    }

    if (type === 'contacts.update') {
      for (const item of payloadItems(payload)) {
        bindContact(state, [item?.id], {
          phone: phone(item?.phoneNumber || item?.pnJid || item?.id),
          pnJid: item?.phoneNumber || item?.pnJid || item?.id,
          lid: item?.lid || item?.accountLid,
          name: pick(item?.name, item?.notify),
          nameSource: item?.name ? 'contact-sync' : '',
          shortName: pick(item?.short, item?.notify),
          verifiedName: pick(item?.verifiedName),
          about: pick(item?.status),
          profilePicture: item?.imgUrl === 'removed' ? null : (item?.imgUrl === 'changed' ? undefined : pick(item?.imgUrl)),
          isBusiness: item?.isBusiness,
        });
      }
      continue;
    }

    if (type === 'lid-mapping.update') {
      for (const item of payloadItems(payload)) {
        bindContact(state, [item?.pn, item?.lid], {
          phone: phone(item?.pn),
          pnJid: item?.pn,
          lid: item?.lid,
        });
      }
      continue;
    }

    if (type === 'messaging-history.set') {
      for (const item of payload?.contacts || []) {
        bindContact(state, [item.id, item.lid, item.pnJid, item.phoneNumber, item.accountLid], {
          phone: phone(item.phoneNumber || item.pnJid || item.id),
          pnJid: item.phoneNumber || item.pnJid || item.id,
          lid: item.lid || item.accountLid,
          name: pick(item.name, item.notify, item.displayName),
          nameSource: item.name ? 'contact-sync' : '',
          shortName: pick(item.notify, item.displayName),
          verifiedName: pick(item.verifiedName),
          about: pick(item.status),
          profilePicture: item.imgUrl === 'removed' ? null : pick(item.imgUrl),
          isBusiness: item?.isBusiness,
        });
      }
      for (const chat of payload?.chats || []) {
        const rawChatId = jid(chat?.id);
        if (!directChat(rawChatId)) continue;
        bindContact(state, [chat.id, chat.pnJid, chat.accountLid], {
          phone: phone(chat.pnJid || chat.id),
          pnJid: chat.pnJid || chat.id,
          lid: chat.accountLid || (String(chat.id || '').endsWith('@lid') ? chat.id : ''),
          name: pick(chat.name, chat.displayName),
        });
      }
      continue;
    }

    if (type === 'chats.upsert' || type === 'chats.update') {
      for (const chat of payloadItems(payload)) {
        const rawChatId = jid(chat?.id);
        if (!directChat(rawChatId)) continue;
        bindContact(state, [chat.id, chat.pnJid, chat.accountLid], {
          phone: phone(chat.pnJid || chat.id),
          pnJid: chat.pnJid || chat.id,
          lid: chat.accountLid || (String(chat.id || '').endsWith('@lid') ? chat.id : ''),
          name: pick(chat.name, chat.displayName),
        });
      }
      continue;
    }

    if (type === 'messages.upsert') {
      for (const item of payload?.messages || []) {
        const key = item?.key || {};
        const rawChatId = jid(key?.remoteJid);
        if (!rawChatId || !directChat(rawChatId) || !!key?.fromMe) continue;
        const senderJid = jid(rawChatId);
        if (!senderJid) continue;
        bindContact(state, [senderJid, key?.participantAlt], {
          phone: phone(key?.participantAlt || senderJid),
          pnJid: key?.participantAlt || senderJid,
          lid: senderJid.endsWith('@lid') ? senderJid : '',
          name: pick(item?.pushName),
        });
      }
    }
  }

  return getOrderedContacts(state);
}

function getContactDirectoryForSession(sessionId) {
  if (!fs.existsSync(sessionDbPath(sessionId))) {
    return { byJid: new Map(), byPhone: new Map() };
  }
  const projected = listProjectedContactRecords(sessionId);
  if (projected) return buildProjectedContactDirectory(projected);
  const retained = listRetainedContactRecords(sessionId);
  if (retained) return buildProjectedContactDirectory(retained);
  return { byJid: new Map(), byPhone: new Map() };
}

function getAllContactsForSession(sessionId) {
  if (!fs.existsSync(sessionDbPath(sessionId))) return [];
  const projected = listProjectedContactRecords(sessionId);
  if (projected) return projected;
  const retained = listRetainedContactRecords(sessionId);
  if (retained) return retained;
  return [];
}

function buildRetainedChatState(sessionId) {
  const file = sessionDbPath(sessionId);
  if (!fs.existsSync(file)) return null;
  const db = openCachedReadonlyDatabase(file);
  const rows = db.prepare(`
    SELECT event_type, payload, created_at
    FROM ingest_events
    WHERE event_type IN (
      'contacts.upsert',
      'contacts.update',
      'lid-mapping.update',
      'messages.upsert',
      'messages.update',
      'groups.upsert',
      'groups.update',
      'group-participants.update',
      'newsletter-settings.update',
      'newsletter-participants.update',
      'messaging-history.set',
      'chats.upsert',
      'chats.update'
    )
    ORDER BY COALESCE(created_at, 0) ASC, id ASC
  `).all();
  if (!rows.length) return null;

  const state = emptyState();
  applySessionSelfContact(state, getSessionSummary(db));
  for (const row of rows) {
    applyEvent(state, row.event_type, parseJson(row.payload, null), Number(row.created_at || Date.now()));
  }
  applySessionSelfContact(state, getSessionSummary(db));
  return state;
}

// Memoized retained-state replay: despite the name, stateFromRetainedOrCache
// had NO cache — every listMessages/listChats/getRawMessageById fallback call
// re-read and JSON.parsed the ENTIRE retained event log and replayed it. The
// cache is validated against the cheap MAX(id) of ingest_events, so any newly
// appended event invalidates it immediately.
const retainedChatStateCache = new Map();
const RETAINED_CHAT_STATE_TTL_MS = 30000;
const RETAINED_CHAT_STATE_MAX_SESSIONS = 32;

function retainedStateMaxEventId(db) {
  try {
    return Number(db.prepare('SELECT MAX(id) AS maxId FROM ingest_events').get()?.maxId || 0) || 0;
  } catch {
    return -1;
  }
}

function stateFromRetainedOrCache(sessionId) {
  const normalizedSessionId = String(sessionId || '').trim();
  if (!normalizedSessionId) return emptyState();
  const file = sessionDbPath(normalizedSessionId);
  if (!fs.existsSync(file)) return emptyState();
  const now = Date.now();
  let db = null;
  try {
    db = openCachedReadonlyDatabase(file);
  } catch {
    return emptyState();
  }
  const cached = retainedChatStateCache.get(normalizedSessionId);
  if (cached && now - cached.builtAt < RETAINED_CHAT_STATE_TTL_MS) {
    if (retainedStateMaxEventId(db) === cached.maxEventId) {
      cached.lastUsedAt = now;
      return cached.state;
    }
  }
  const maxEventId = retainedStateMaxEventId(db);
  const state = buildRetainedChatState(normalizedSessionId) || emptyState();
  retainedChatStateCache.set(normalizedSessionId, {
    state,
    maxEventId,
    builtAt: now,
    lastUsedAt: now,
  });
  if (retainedChatStateCache.size > RETAINED_CHAT_STATE_MAX_SESSIONS) {
    let oldestKey = null;
    let oldestAt = Infinity;
    for (const [key, entry] of retainedChatStateCache.entries()) {
      const usedAt = Number(entry?.lastUsedAt || entry?.builtAt || 0);
      if (usedAt < oldestAt) {
        oldestAt = usedAt;
        oldestKey = key;
      }
    }
    if (oldestKey) retainedChatStateCache.delete(oldestKey);
  }
  return state;
}

function getOrderedChatMessages(state, chatId) {
  if (!chatId) return [];
  const cached = state.orderedChatMessages.get(chatId);
  if (cached) return cached;

  const ordered = (state.chatMessages.get(chatId) || [])
    .map((id) => state.messages.get(id))
    .filter(Boolean)
    .sort((a, b) => b.timestamp - a.timestamp || b.id.localeCompare(a.id));
  state.orderedChatMessages.set(chatId, ordered);
  return ordered;
}

function getProjectedChatRow(db, chatId) {
  const normalizedChatId = jid(chatId);
  if (!db || !normalizedChatId) return null;
  const normalizedPhone = phone(normalizedChatId) || '';
  const row = db.prepare(`
    SELECT
      c.chat_id,
      c.chat_kind,
      c.canonical_jid,
      c.display_name,
      c.phone,
      c.archived,
      c.pinned,
      c.muted,
      c.conversation_ts,
      c.last_message_id,
      c.last_message_ts,
      c.last_message_preview,
      c.unread_count,
      c.profile_picture,
      g.subject AS group_subject,
      g.description AS group_description,
      g.announce AS group_announce,
      g.restrict AS group_restrict,
      g.member_add_mode AS group_member_add_mode,
      g.join_approval_mode AS group_join_approval_mode,
      g.invite_code AS group_invite_code,
      g.profile_picture AS group_profile_picture,
      n.name AS newsletter_name,
      n.description AS newsletter_description,
      n.handle AS newsletter_handle,
      n.invite AS newsletter_invite,
      n.preview AS newsletter_preview,
      n.picture AS newsletter_picture,
      n.subscribers_count AS newsletter_subscribers_count,
      n.admins_count AS newsletter_admins_count,
      n.mute_state AS newsletter_mute_state,
      n.verification AS newsletter_verification
    FROM proj_chats c
    LEFT JOIN proj_group g ON g.group_jid = c.chat_id
    LEFT JOIN proj_newsletters n ON n.newsletter_jid = c.chat_id
    WHERE c.chat_id = ?
       OR c.canonical_jid = ?
       OR c.phone = ?
       OR EXISTS (
         SELECT 1
         FROM proj_contact_unified cu
         WHERE c.chat_kind = 'direct'
           AND (
             cu.canonical_jid IN (c.chat_id, COALESCE(c.canonical_jid, ''))
             OR cu.pn_jid IN (c.chat_id, COALESCE(c.canonical_jid, ''))
             OR cu.lid_jid IN (c.chat_id, COALESCE(c.canonical_jid, ''))
             OR (COALESCE(c.phone, '') != '' AND cu.phone = c.phone)
           )
           AND (
             cu.canonical_jid = ?
             OR cu.pn_jid = ?
             OR cu.lid_jid = ?
             OR cu.phone = ?
           )
       )
    ORDER BY
      CASE
        WHEN COALESCE(c.last_message_id, '') != '' OR EXISTS (
          SELECT 1 FROM proj_messages pm WHERE pm.chat_id = c.chat_id LIMIT 1
        ) THEN 0
        ELSE 1
      END,
      CASE
        WHEN c.chat_id = ? THEN 0
        WHEN c.canonical_jid = ? THEN 1
        WHEN c.phone = ? THEN 2
        ELSE 3
      END,
      COALESCE(c.last_message_ts, c.conversation_ts, 0) DESC,
      c.chat_id ASC
    LIMIT 1
  `).get(
    normalizedChatId,
    normalizedChatId,
    normalizedPhone,
    normalizedChatId,
    normalizedChatId,
    normalizedChatId,
    normalizedPhone,
    normalizedChatId,
    normalizedChatId,
    normalizedPhone
  );
  if (row) return row;

  const rawChatId = String(chatId || '').trim();
  if (rawChatId && !rawChatId.includes('@')) {
    try {
      const matched = db.prepare('SELECT chat_id FROM proj_chats').all()
        .find((candidate) => Access.resourceIdsMatch(candidate?.chat_id, rawChatId));
      if (matched?.chat_id && matched.chat_id !== rawChatId) return getProjectedChatRow(db, matched.chat_id);
    } catch {}
  }
  return null;
}

function getProjectedContactRow(db, value) {
  if (!db || value == null || value === '') return null;
  const normalizedJid = jid(value);
  const normalizedPhone = phone(value) || phone(normalizedJid) || '';
  return db.prepare(`
    SELECT
      contact_uid,
      canonical_jid,
      pn_jid,
      lid_jid,
      phone,
      display_name,
      short_name,
      push_name,
      verified_name,
      display_name_rank,
      about,
      profile_picture,
      is_business
    FROM proj_contact_unified
    WHERE canonical_jid = ?
       OR pn_jid = ?
       OR lid_jid = ?
       OR contact_uid = ?
       OR phone = ?
    ORDER BY
      CASE WHEN COALESCE(phone, '') != '' THEN 0 ELSE 1 END,
      CASE WHEN COALESCE(display_name, verified_name, push_name, short_name, '') != '' THEN 0 ELSE 1 END,
      COALESCE(display_name_rank, 0) DESC,
      CASE WHEN canonical_jid = ? OR pn_jid = ? OR contact_uid = ? THEN 0 ELSE 1 END
    LIMIT 1
  `).get(
    normalizedJid,
    normalizedJid,
    normalizedJid,
    normalizedJid,
    normalizedPhone,
    normalizedJid,
    normalizedJid,
    normalizedJid
  );
}

function getProjectedGroupParticipantRow(db, groupJid, ...values) {
  const normalizedGroupJid = jid(groupJid);
  if (!db || !normalizedGroupJid) return null;
  const aliases = [...new Set(values.map((value) => jid(value)).filter(Boolean))];
  const phones = [...new Set(values.map((value) => phone(value)).filter(Boolean))];
  if (!aliases.length && !phones.length) return null;
  return db.prepare(`
    SELECT
      participant_jid,
      participant_lid,
      participant_pn_jid,
      participant_phone,
      display_name,
      notify,
      verified_name,
      profile_picture,
      is_admin,
      is_super_admin
    FROM proj_group_participant
    WHERE group_jid = ?
      AND (
        participant_jid IN (${aliases.length ? aliases.map(() => '?').join(', ') : "''"})
        OR participant_lid IN (${aliases.length ? aliases.map(() => '?').join(', ') : "''"})
        OR participant_pn_jid IN (${aliases.length ? aliases.map(() => '?').join(', ') : "''"})
        OR participant_phone IN (${phones.length ? phones.map(() => '?').join(', ') : "''"})
      )
    LIMIT 1
  `).get(
    normalizedGroupJid,
    ...aliases,
    ...aliases,
    ...aliases,
    ...phones
  );
}

function hasProjectedCallAuthority(db) {
  if (!db) return false;
  if (tableHasRows(db, 'proj_calls')) return true;
  try {
    const checkpoint = db.prepare(`
      SELECT 1 AS ok
      FROM proj_checkpoint
      WHERE projector_name = 'live_calls'
      LIMIT 1
    `).get();
    if (checkpoint?.ok) return true;
    const retainedCallEvent = db.prepare(`
      SELECT 1 AS ok
      FROM ingest_events
      WHERE event_type = 'call'
      LIMIT 1
    `).get();
    return !retainedCallEvent?.ok;
  } catch {
    return false;
  }
}

function hasProjectedNewsletterAuthority(db) {
  if (!db) return false;
  if (tableHasRows(db, 'proj_newsletters') || tableHasRows(db, 'proj_newsletter_participant')) return true;
  try {
    const projectedNewsletterChat = db.prepare(`
      SELECT 1 AS ok
      FROM proj_chats
      WHERE chat_kind = 'newsletter'
      LIMIT 1
    `).get();
    if (projectedNewsletterChat?.ok) return true;
    const checkpoint = db.prepare(`
      SELECT 1 AS ok
      FROM proj_checkpoint
      WHERE projector_name = 'live_newsletters'
      LIMIT 1
    `).get();
    if (checkpoint?.ok) return true;
    const retainedNewsletterEvent = db.prepare(`
      SELECT 1 AS ok
      FROM ingest_events
      WHERE event_type IN ('newsletter-settings.update', 'newsletter-participants.update')
      LIMIT 1
    `).get();
    return !retainedNewsletterEvent?.ok;
  } catch {
    return false;
  }
}

function hasProjectedMessageAuthority(db) {
  if (!db) return false;
  if (tableHasRows(db, 'proj_messages')) return true;
  try {
    const checkpoint = db.prepare(`
      SELECT 1 AS ok
      FROM proj_checkpoint
      WHERE projector_name = 'live_messages'
      LIMIT 1
    `).get();
    if (checkpoint?.ok) return true;
    const retainedMessageEvent = db.prepare(`
      SELECT 1 AS ok
      FROM ingest_events
      WHERE event_type IN ('messages.upsert', 'messages.update', 'messaging-history.set')
      LIMIT 1
    `).get();
    return !retainedMessageEvent?.ok;
  } catch {
    return false;
  }
}

function hasProjectedGroupAuthority(db) {
  if (!db) return false;
  if (tableHasRows(db, 'proj_group')) return true;
  try {
    const checkpoint = db.prepare(`
      SELECT 1 AS ok
      FROM proj_checkpoint
      WHERE projector_name = 'live_groups'
      LIMIT 1
    `).get();
    if (checkpoint?.ok) return true;
    const retainedGroupEvent = db.prepare(`
      SELECT 1 AS ok
      FROM ingest_events
      WHERE event_type IN ('groups.upsert', 'groups.update', 'group-participants.update', 'messaging-history.set')
      LIMIT 1
    `).get();
    return !retainedGroupEvent?.ok;
  } catch {
    return false;
  }
}

const statusAuthorityMemo = new WeakMap();
const STATUS_AUTHORITY_MEMO_TTL_MS = 60000;

function hasProjectedStatusAuthority(db) {
  if (!db) return false;
  if (tableHasRows(db, 'proj_status')) return true;
  if (!hasProjectedMessageAuthority(db)) return false;
  // Memoized: the retained payload LIKE scan ran on EVERY status-list request
  // even for sessions that never received a single status event.
  const now = Date.now();
  const memo = statusAuthorityMemo.get(db);
  if (memo && now - memo.at < STATUS_AUTHORITY_MEMO_TTL_MS) return memo.value;
  let value = false;
  try {
    const retainedStatusEvent = db.prepare(`
      SELECT 1 AS ok
      FROM ingest_events
      WHERE event_type IN ('messages.upsert', 'messaging-history.set')
        AND payload LIKE '%status@broadcast%'
        AND id > (SELECT COALESCE(MAX(id), 0) - 2500 FROM ingest_events)
      LIMIT 1
    `).get();
    value = !retainedStatusEvent?.ok;
  } catch {
    value = false;
  }
  statusAuthorityMemo.set(db, { at: now, value });
  return value;
}

function hasProjectedContactAuthority(db) {
  if (!db) return false;
  if (tableHasRows(db, 'proj_contact_unified')) return true;
  try {
    const checkpoint = db.prepare(`
      SELECT 1 AS ok
      FROM proj_checkpoint
      WHERE projector_name = 'live_contacts'
      LIMIT 1
    `).get();
    if (checkpoint?.ok) return true;
    const retainedContactEvent = db.prepare(`
      SELECT 1 AS ok
      FROM ingest_events
      WHERE event_type IN ('contacts.upsert', 'contacts.update', 'messages.upsert', 'messaging-history.set')
      LIMIT 1
    `).get();
    return !retainedContactEvent?.ok;
  } catch {
    return false;
  }
}

function hasProjectedChatAuthority(db) {
  if (!db) return false;
  if (tableHasRows(db, 'proj_chats')) return true;
  try {
    const checkpoint = db.prepare(`
      SELECT 1 AS ok
      FROM proj_checkpoint
      WHERE projector_name = 'live_chats'
      LIMIT 1
    `).get();
    if (checkpoint?.ok) return true;
    const retainedChatEvent = db.prepare(`
      SELECT 1 AS ok
      FROM ingest_events
      WHERE event_type IN ('chats.upsert', 'chats.update', 'chats.delete', 'messages.upsert', 'messaging-history.set')
      LIMIT 1
    `).get();
    return !retainedChatEvent?.ok;
  } catch {
    return false;
  }
}

function hasProjectedMessageUpdateAuthority(db) {
  if (!db) return false;
  const hasEngagementRows = tableHasRows(db, 'proj_poll_vote') || tableHasRows(db, 'proj_event_response');
  const hasMessageProjection = hasProjectedMessageAuthority(db);
  if (hasEngagementRows) return true;
  try {
    const checkpoint = db.prepare(`
      SELECT 1 AS ok
      FROM proj_checkpoint
      WHERE projector_name = 'live_message_updates'
      LIMIT 1
    `).get();
    if (checkpoint?.ok) return true;
    const retainedUpdateEvent = db.prepare(`
      SELECT 1 AS ok
      FROM ingest_events
      WHERE event_type = 'messages.update'
      LIMIT 1
    `).get();
    return !retainedUpdateEvent?.ok;
  } catch {
    return hasMessageProjection;
  }
}

function getProjectedChatForAccess(db, sessionId, user, chatId, options = {}) {
  const normalizedChatId = jid(chatId);
  const row = getProjectedChatRow(db, normalizedChatId);
  let out = row ? projectedChatOut(db, row, options) : null;
  if (!out && normalizedChatId && isJidGroup(normalizedChatId)) {
    const groupRow = db.prepare(`
      SELECT
        g.group_jid AS chat_id,
        COALESCE(ch.chat_kind, 'group') AS chat_kind,
        COALESCE(ch.canonical_jid, g.group_jid) AS canonical_jid,
        COALESCE(ch.display_name, g.subject) AS display_name,
        ch.phone,
        COALESCE(ch.archived, 0) AS archived,
        COALESCE(ch.pinned, 0) AS pinned,
        ch.muted,
        ch.conversation_ts,
        ch.last_message_id,
        ch.last_message_ts,
        ch.last_message_preview,
        ch.unread_count,
        COALESCE(ch.profile_picture, g.profile_picture) AS profile_picture,
        g.subject AS group_subject,
        g.description AS group_description,
        g.announce AS group_announce,
        g.restrict AS group_restrict,
        g.member_add_mode AS group_member_add_mode,
        g.join_approval_mode AS group_join_approval_mode,
        g.invite_code AS group_invite_code,
        g.profile_picture AS group_profile_picture
      FROM proj_group g
      LEFT JOIN proj_chats ch ON ch.chat_id = g.group_jid
      WHERE g.group_jid = ?
      LIMIT 1
    `).get(normalizedChatId);
    out = groupRow ? projectedChatOut(db, groupRow, options) : null;
  }
  if (!out && normalizedChatId && isJidNewsletter(normalizedChatId)) {
    const newsletterRow = db.prepare(`
      SELECT
        n.newsletter_jid,
        n.name,
        n.description,
        n.picture,
        n.subscribers_count,
        n.admins_count,
        n.mute_state,
        n.verification,
        n.handle,
        n.invite,
        n.preview,
        ch.archived,
        ch.pinned,
        ch.muted,
        ch.conversation_ts,
        ch.last_message_id,
        ch.last_message_ts,
        ch.last_message_preview,
        ch.unread_count,
        ch.profile_picture,
        ch.display_name
      FROM proj_newsletters n
      LEFT JOIN proj_chats ch ON ch.chat_id = n.newsletter_jid
      WHERE n.newsletter_jid = ?
      LIMIT 1
    `).get(normalizedChatId);
    const observedNewsletterParticipants = newsletterRow
      ? projectedNewsletterParticipantsOut(db, newsletterRow.newsletter_jid)
      : [];
    out = newsletterRow ? {
      id: newsletterRow.newsletter_jid,
      name: pick(newsletterRow.name, newsletterRow.display_name) || newsletterRow.newsletter_jid,
      phone: null,
      isGroup: false,
      isNewsletter: true,
      archived: !!newsletterRow.archived,
      pinned: !!newsletterRow.pinned,
      description: pick(newsletterRow.description),
      announce: null,
      restrict: null,
      memberAddMode: null,
      joinApprovalMode: null,
      inviteCode: null,
      unreadCount: Number(newsletterRow.unread_count || 0),
      conversationTimestamp: Number(newsletterRow.conversation_ts || newsletterRow.last_message_ts || 0),
      lastMessage: null,
      lastMessagePreview: pick(newsletterRow.last_message_preview),
      lastMessageTimestamp: Number(newsletterRow.last_message_ts || newsletterRow.conversation_ts || 0),
      subscribers: Number(newsletterRow.subscribers_count || 0) || observedNewsletterParticipants.length,
      subscribersCount: Number(newsletterRow.subscribers_count || 0) || observedNewsletterParticipants.length,
      followers: Number(newsletterRow.subscribers_count || 0) || observedNewsletterParticipants.length,
      participantCount: Number(newsletterRow.subscribers_count || 0) || observedNewsletterParticipants.length,
      participants: observedNewsletterParticipants,
      participantsCount: Number(newsletterRow.subscribers_count || 0) || observedNewsletterParticipants.length,
      participantsObservedCount: observedNewsletterParticipants.length,
      participantsObserved: observedNewsletterParticipants,
      adminCount: Number(newsletterRow.admins_count || 0),
      muted: newsletterRow.muted == null ? null : !!newsletterRow.muted,
      muteState: pick(newsletterRow.mute_state),
      verification: pick(newsletterRow.verification),
      reactionCodes: [],
      profilePicture: normalizeWhatsappDirectPath(pick(newsletterRow.picture, newsletterRow.profile_picture)) || null,
      profilePicUrl: normalizeWhatsappDirectPath(pick(newsletterRow.picture, newsletterRow.profile_picture)) || null,
      handle: pick(newsletterRow.handle),
      invite: pick(newsletterRow.invite),
      preview: pick(newsletterRow.preview),
      about: '',
      verifiedName: null,
    } : null;
  }
  if (!out) return null;
  if (isWeakProjectedChatIdentity(out)) {
    out = hydrateProjectedChatIdentityFromRetained(sessionId, out);
  }
  if (!chatAllowed(user, sessionId, out)) throw new Error('Chat access denied');
  return obfuscatePublicChat(user, out);
}

function normalizeProjectedRawMessage(payload) {
  const parsed = parseJson(payload, null);
  if (!parsed || typeof parsed !== 'object') return null;
  if (parsed.key && parsed.message) return parsed;
  if (parsed.raw && parsed.raw.key && parsed.raw.message) return parsed.raw;
  return null;
}

function projectedSystemActorBase(value) {
  const parsed = parseJsonMaybe(value);
  if (parsed && typeof parsed === 'object') {
    const actorId = pick(parsed.jid, parsed.id, parsed.participant, parsed.user, parsed.lid, parsed.pnJid, parsed.pn, parsed.phoneNumber, parsed.phone);
    const normalized = jid(actorId);
    const actorPhone = phone(parsed.phoneNumber || parsed.phone || parsed.pn || parsed.pnJid || normalized || actorId);
    const actorName = projectedIdentityNameFromParts(parsed);
    if (!normalized && !actorPhone && !actorName) return null;
    return {
      source: parsed,
      jid: normalized,
      lid: jid(parsed.lid || (normalized && isLidUser(normalized) ? normalized : '')),
      pnJid: jid(parsed.pnJid || parsed.pn || (actorPhone ? `${actorPhone}@s.whatsapp.net` : '')),
      phone: actorPhone,
      name: actorName,
    };
  }
  const normalized = jid(parsed);
  const actorPhone = phone(normalized || parsed);
  if (!normalized && !actorPhone) return null;
  return {
    source: {},
    jid: normalized,
    lid: normalized && isLidUser(normalized) ? normalized : '',
    pnJid: actorPhone ? `${actorPhone}@s.whatsapp.net` : '',
    phone: actorPhone,
    name: null,
  };
}

function projectedSystemActorMatchesSender(base, row) {
  if (!base || !row) return false;
  const baseJids = [base.jid, base.lid, base.pnJid].filter(Boolean);
  const senderJids = [row.sender_jid, row.sender_lid, row.sender_pn_jid].filter(Boolean);
  if (base.phone && row.sender_phone && String(base.phone) === String(row.sender_phone)) return true;
  for (const left of baseJids) {
    for (const right of senderJids) {
      if (left === right) return true;
      try {
        if (areJidsSameUser(left, right)) return true;
      } catch {}
    }
  }
  return false;
}

function getProjectedAnyGroupParticipantRow(db, ...values) {
  if (!db || !tableHasRows(db, 'proj_group_participant')) return null;
  const aliases = [...new Set(values.flatMap((value) => [jid(value), phone(value)]).filter(Boolean))].slice(0, 12);
  if (!aliases.length) return null;
  const placeholders = aliases.map(() => '?').join(',');
  try {
    return db.prepare(`
      SELECT participant_jid, participant_lid, participant_pn_jid, participant_phone, display_name, notify, verified_name, profile_picture, is_admin, is_super_admin, rank
      FROM proj_group_participant
      WHERE participant_jid IN (${placeholders})
         OR participant_lid IN (${placeholders})
         OR participant_pn_jid IN (${placeholders})
         OR participant_phone IN (${placeholders})
      ORDER BY
        CASE WHEN COALESCE(display_name, notify, verified_name, '') != '' THEN 0 ELSE 1 END,
        CASE WHEN COALESCE(participant_phone, participant_pn_jid, '') != '' THEN 0 ELSE 1 END,
        rank DESC
      LIMIT 1
    `).get(...aliases, ...aliases, ...aliases, ...aliases) || null;
  } catch {
    return null;
  }
}

function projectedSystemActorParam(db, row, value) {
  const base = projectedSystemActorBase(value);
  if (!base) return parseJsonMaybe(value);
  const senderMatch = projectedSystemActorMatchesSender(base, row);
  const participant = db
    ? (
      getProjectedGroupParticipantRow(db, row?.chat_id, base.jid, base.lid, base.pnJid, base.phone)
      || getProjectedAnyGroupParticipantRow(db, base.jid, base.lid, base.pnJid, base.phone)
    )
    : null;
  const senderContact = db && senderMatch
    ? getProjectedContactRow(db, row?.sender_pn_jid || row?.sender_jid || row?.sender_lid || row?.sender_phone)
    : null;
  const contact = db
    ? getProjectedContactRow(
      db,
      participant?.participant_pn_jid
        || participant?.participant_phone
        || participant?.participant_jid
        || participant?.participant_lid
        || (senderMatch ? row?.sender_pn_jid : '')
        || (senderMatch ? row?.sender_jid : '')
        || (senderMatch ? row?.sender_lid : '')
        || (senderMatch ? row?.sender_phone : '')
        || base.pnJid
        || base.phone
        || base.jid
        || base.lid
    )
    : null;
  const actorPhone = contact?.phone
    || senderContact?.phone
    || participant?.participant_phone
    || (senderMatch ? row?.sender_phone : '')
    || phone(participant?.participant_pn_jid || base.pnJid || base.phone || base.jid);
  const actorName = projectedParticipantDisplayName(participant, contact)
    || projectedContactDisplayName(senderContact)
    || projectedContactDisplayName(contact)
    || (senderMatch ? meaningfulName(row?.sender_name) : null)
    || base.name;
  return {
    ...(base.source || {}),
    id: base.jid || base.lid || base.pnJid || (senderMatch ? row?.sender_jid : '') || (senderMatch ? row?.sender_lid : '') || (senderMatch ? row?.sender_pn_jid : '') || (actorPhone ? `${actorPhone}@s.whatsapp.net` : ''),
    jid: base.jid || participant?.participant_jid || (senderMatch ? row?.sender_jid : '') || contact?.canonical_jid || senderContact?.canonical_jid || '',
    lid: base.lid || participant?.participant_lid || (senderMatch ? row?.sender_lid : '') || contact?.lid_jid || senderContact?.lid_jid || '',
    pnJid: contact?.pn_jid || senderContact?.pn_jid || participant?.participant_pn_jid || (senderMatch ? row?.sender_pn_jid : '') || base.pnJid || (actorPhone ? `${actorPhone}@s.whatsapp.net` : ''),
    pn: contact?.pn_jid || senderContact?.pn_jid || participant?.participant_pn_jid || (senderMatch ? row?.sender_pn_jid : '') || base.pnJid || actorPhone || '',
    phone: actorPhone || '',
    phoneNumber: actorPhone || '',
    name: actorName || '',
    displayName: actorName || '',
    verifiedName: contact?.verified_name || senderContact?.verified_name || participant?.verified_name || '',
    profilePicture: contact?.profile_picture || senderContact?.profile_picture || participant?.profile_picture || '',
  };
}

function projectedSystemContent(row, raw, storedPayload = null, db = null) {
  const protocolRoot = normalizeMessageContent(raw?.message || storedPayload?.message) || raw?.message || storedPayload?.message || {};
  const protocol = protocolRoot?.protocolMessage || null;
  const protocolType = enumName(proto?.Message?.ProtocolMessage?.Type, protocol?.type);
  const stubType = enumName(proto?.WebMessageInfo?.StubType, raw?.messageStubType)
    || enumName(proto?.WebMessageInfo?.StubType, storedPayload?.messageStubType)
    || enumName(proto?.WebMessageInfo?.StubType, row?.stub_type)
    || (typeof row?.text === 'string' && /^[A-Z0-9_]+$/.test(row.text.trim()) ? row.text.trim() : null)
    || null;
  const sourceParameters = Array.isArray(raw?.messageStubParameters)
    ? raw.messageStubParameters
    : (Array.isArray(storedPayload?.messageStubParameters) ? storedPayload.messageStubParameters : []);
  const parameters = sourceParameters.map((item) => projectedSystemActorParam(db, row, item));
  return {
    stubType,
    protocolType,
    parameters,
  };
}

const NUMBER_CHANGE_STUB_TYPES = new Set(['GROUP_PARTICIPANT_CHANGE_NUMBER', 'INDIVIDUAL_CHANGE_NUMBER']);
const NUMBER_CHANGE_DUPLICATE_WINDOW_MS = 10 * 60 * 1000;

function numberChangeParamIdentity(value) {
  const parsed = parseJsonMaybe(value);
  if (parsed && typeof parsed === 'object') {
    return pick(
      parsed.jid,
      parsed.id,
      parsed.participant,
      parsed.user,
      parsed.lid,
      parsed.phoneNumber,
      parsed.pn,
      parsed.phone
    );
  }
  return pick(parsed);
}

function numberChangeEndpointKey(value) {
  const raw = pick(value);
  if (!raw) return '';
  const normalized = jid(raw);
  const digits = phone(normalized || raw);
  if (digits) return `phone:${digits}`;
  return (normalized || raw).toLowerCase();
}

function projectedNumberChangeInfo(row) {
  if (!row) return null;
  const storedPayload = parseJson(row.payload, null);
  const raw = normalizeProjectedRawMessage(row.payload) || storedPayload || {};
  const stubType = pick(row.stub_type)
    || enumName(proto?.WebMessageInfo?.StubType, raw?.messageStubType)
    || enumName(proto?.WebMessageInfo?.StubType, storedPayload?.messageStubType)
    || null;
  if (!NUMBER_CHANGE_STUB_TYPES.has(stubType)) return null;
  const sourceParameters = Array.isArray(raw?.messageStubParameters)
    ? raw.messageStubParameters
    : (Array.isArray(storedPayload?.messageStubParameters) ? storedPayload.messageStubParameters : []);
  const params = sourceParameters.map((item) => numberChangeParamIdentity(item)).filter(Boolean);
  const sender = pick(
    row.sender_pn_jid,
    row.sender_jid,
    row.sender_lid,
    row.sender_phone,
    raw?.key?.participantAlt,
    raw?.key?.participant,
    raw?.participantAlt,
    raw?.participant
  );
  const oldEndpoint = stubType === 'INDIVIDUAL_CHANGE_NUMBER' ? params[0] : params[0];
  const newEndpoint = stubType === 'INDIVIDUAL_CHANGE_NUMBER'
    ? pick(params[1], sender)
    : pick(sender, params[1]);
  const oldKey = numberChangeEndpointKey(oldEndpoint);
  const newKey = numberChangeEndpointKey(newEndpoint);
  if (!oldKey || !newKey || oldKey === newKey) return null;
  const pairKey = [oldKey, newKey].sort().join('|');
  return {
    timestamp: Number(row.timestamp || 0) || 0,
    pairKey: `${jid(row.chat_id) || row.chat_id || ''}|${pairKey}`,
  };
}

function suppressDuplicateNumberChangeRows(rows) {
  if (!Array.isArray(rows) || rows.length < 2) return rows;
  const keep = new Set();
  const recent = new Map();
  rows
    .map((row, index) => ({ row, index, info: projectedNumberChangeInfo(row) }))
    .sort((a, b) => {
      const at = Number(a.row?.timestamp || 0) || 0;
      const bt = Number(b.row?.timestamp || 0) || 0;
      if (at !== bt) return at - bt;
      return String(a.row?.message_id || '').localeCompare(String(b.row?.message_id || ''));
    })
    .forEach((entry) => {
      if (!entry.info) {
        keep.add(entry.index);
        return;
      }
      const previous = recent.get(entry.info.pairKey);
      if (previous != null && Math.abs(entry.info.timestamp - previous) <= NUMBER_CHANGE_DUPLICATE_WINDOW_MS) return;
      recent.set(entry.info.pairKey, entry.info.timestamp);
      keep.add(entry.index);
    });
  return rows.filter((_, index) => keep.has(index));
}

function projectedContactDisplayName(row) {
  if (!row) return null;
  return projectedIdentityNameFromParts(row);
}

function projectedParticipantDisplayName(row, contact = null) {
  const parts = {
    display_name: contact?.display_name || row?.display_name,
    displayName: contact?.displayName || row?.displayName,
    verified_name: contact?.verified_name || row?.verified_name,
    verifiedName: contact?.verifiedName || row?.verifiedName,
    short_name: contact?.short_name || row?.short_name,
    shortName: contact?.shortName || row?.shortName,
    push_name: contact?.push_name || row?.push_name,
    pushName: contact?.pushName || row?.pushName,
    notify: row?.notify || contact?.notify,
    notify_name: row?.notify_name || contact?.notify_name,
    name: contact?.name || row?.name,
  };
  return projectedIdentityNameFromParts(parts);
}

function projectedDirectChatDisplayName(row, contact = null) {
  const parts = {
    display_name: contact?.display_name || row?.display_name,
    displayName: contact?.displayName || row?.displayName,
    verified_name: contact?.verified_name || row?.verified_name,
    verifiedName: contact?.verifiedName || row?.verifiedName,
    short_name: contact?.short_name || row?.short_name,
    shortName: contact?.shortName || row?.shortName,
    push_name: contact?.push_name || row?.push_name,
    pushName: contact?.pushName || row?.pushName,
    notify: row?.notify || contact?.notify,
    notify_name: row?.notify_name || contact?.notify_name,
    name: contact?.name || row?.name,
  };
  return projectedIdentityNameFromParts(parts);
}

function isProjectedVisibleLastMessageRow(row) {
  if (!row) return false;
  if (!isProjectedTimelineVisibleRow(row)) return false;
  return !['reaction', 'poll_vote', 'notification', 'system', 'protocol', 'encEventResponseMessage', 'secretEncryptedMessage'].includes(String(row.type || ''));
}

function getProjectedLastMessageOut(db, chatId, messageId = '') {
  if (!db || !chatId) return null;
  const selectedId = String(messageId || '').trim();
  const selectColumns = `
    m.message_id,
    m.chat_id,
    m.sender_jid,
    m.sender_lid,
    m.sender_pn_jid,
    m.sender_phone,
    m.sender_name,
    m.type,
    m.text,
    m.caption,
    m.timestamp,
    m.from_me,
    m.ack,
    m.stub_type,
    m.is_deleted,
    m.is_edited,
    m.payload,
    mm.media_kind,
    mm.mime_type,
    mm.file_name,
    mm.direct_path,
    mm.thumbnail
  `;
  const byId = selectedId
    ? db.prepare(`
        SELECT ${selectColumns}
        FROM proj_messages m
        LEFT JOIN proj_message_media mm ON mm.message_id = m.message_id
        WHERE m.message_id = ?
        LIMIT 1
      `).get(selectedId)
    : null;
  const row = isProjectedVisibleLastMessageRow(byId) ? byId : db.prepare(`
    SELECT ${selectColumns}
    FROM proj_messages m
    LEFT JOIN proj_message_media mm ON mm.message_id = m.message_id
    WHERE m.chat_id = ?
      AND COALESCE(m.type, '') NOT IN ('reaction', 'poll_vote', 'notification', 'system', 'protocol', 'encEventResponseMessage', 'secretEncryptedMessage')
    ORDER BY COALESCE(m.timestamp, 0) DESC, m.message_id DESC
    LIMIT 20
  `).all(chatId).find(isProjectedVisibleLastMessageRow);
  return projectedMessageOut(row, db);
}

function projectedReactionContent(row, raw = null, storedPayload = null) {
  const root = normalizeMessageContent(raw?.message || storedPayload?.message) || raw?.message || storedPayload?.message || {};
  const reaction = root?.reactionMessage || raw?.message?.reactionMessage || storedPayload?.message?.reactionMessage || null;
  if (!reaction) return null;
  return {
    targetMessageId: pick(reaction?.key?.id),
    emoji: pick(reaction?.text),
  };
}

function projectedReactionSenderIdentity(db, groupJid, sender, fallbackName = '') {
  const rawSender = pick(sender) || '';
  const normalizedSender = jidNormalizedUser(rawSender) || jid(rawSender) || rawSender;
  const contact = db
    ? getProjectedContactRow(db, normalizedSender || rawSender)
    : null;
  const participant = db && isJidGroup(groupJid)
    ? getProjectedGroupParticipantRow(
      db,
      groupJid,
      normalizedSender,
      contact?.pn_jid,
      contact?.lid_jid,
      contact?.phone
    )
    : null;
  const senderPhone = phone(participant?.participant_phone || contact?.phone || normalizedSender || rawSender) || '';
  const senderJid = pick(
    participant?.participant_pn_jid,
    contact?.pn_jid,
    senderPhone ? `${senderPhone}@s.whatsapp.net` : '',
    contact?.canonical_jid,
    participant?.participant_jid,
    participant?.participant_lid,
    contact?.lid_jid,
    normalizedSender,
    rawSender
  ) || '';
  const identityKey = senderPhone
    ? `phone:${senderPhone}`
    : `jid:${jidNormalizedUser(senderJid) || jid(senderJid) || senderJid || normalizedSender || rawSender}`;
  return {
    key: identityKey,
    sender: senderJid || normalizedSender || rawSender,
    phone: senderPhone,
    name: projectedParticipantDisplayName(participant, contact)
      || projectedContactDisplayName(contact)
      || meaningfulName(fallbackName)
      || null,
  };
}

function projectedReactionSenderIdentityForRow(row, db = null) {
  return projectedReactionSenderIdentity(
    db,
    row?.chat_id,
    pick(row?.sender_jid, row?.sender_pn_jid, row?.sender_lid, row?.sender_phone),
    row?.sender_name
  );
}

function mergeReactionSummaryEntry(senderMap, entry, identity) {
  if (!senderMap || !entry) return;
  const senderIdentity = identity || { key: entry.sender || '', sender: entry.sender || '', name: entry.name || null, phone: phone(entry.sender || '') || '' };
  const senderKey = senderIdentity.key || senderIdentity.sender || entry.sender || '';
  if (!senderKey) return;
  if (!entry.emoji) {
    senderMap.delete(senderKey);
    return;
  }
  senderMap.set(senderKey, {
    ...entry,
    sender: senderIdentity.sender || entry.sender || null,
    name: senderIdentity.name || entry.name || null,
  });
}

function attachProjectedReactionSummaries(messages = [], allRows = [], db = null) {
  if (!Array.isArray(messages) || !messages.length || !Array.isArray(allRows) || !allRows.length) return messages;
  const visibleIds = new Set(messages.map((message) => String(message?.id || '')).filter(Boolean));
  if (!visibleIds.size) return messages;
  const byMessage = new Map();

  messages.forEach((message) => {
    const msgId = String(message?.id || '').trim();
    if (!msgId || !Array.isArray(message?.reactions) || !message.reactions.length) return;
    if (!byMessage.has(msgId)) byMessage.set(msgId, new Map());
    const senderMap = byMessage.get(msgId);
    message.reactions.forEach((entry) => {
      const identity = projectedReactionSenderIdentity(db, message.chatId, entry?.sender, entry?.name);
      mergeReactionSummaryEntry(senderMap, entry, identity);
    });
  });

  const visibleIdList = [...visibleIds];

  [...allRows].reverse().forEach((row) => {
    if (String(row?.type || '') !== 'reaction') return;
    // Cheap pre-filter: a reaction payload can only target a visible message
    // if the payload text contains its id — skips JSON.parse for reactions
    // that point outside the requested page entirely.
    const payloadText = typeof row.payload === 'string' ? row.payload : '';
    if (payloadText && visibleIdList.length && !visibleIdList.some((id) => payloadText.includes(id))) return;
    // Parse the payload ONCE (was: normalizeProjectedRawMessage + parseJson +
    // projectedMessageOut each re-parsing the same string).
    const storedPayload = parseJson(row.payload, null);
    const raw = (storedPayload && typeof storedPayload === 'object' && storedPayload.key && storedPayload.message)
      ? storedPayload
      : (storedPayload?.raw && storedPayload.raw.key && storedPayload.raw.message ? storedPayload.raw : storedPayload);
    const content = projectedReactionContent(row, raw, storedPayload);
    const targetId = String(content?.targetMessageId || '').trim();
    if (!targetId || !visibleIds.has(targetId)) return;
    const senderIdentity = projectedReactionSenderIdentityForRow(row, db);
    if (!senderIdentity.key) return;
    if (!byMessage.has(targetId)) byMessage.set(targetId, new Map());
    const reactionMessage = projectedMessageOut(row, db);
    mergeReactionSummaryEntry(byMessage.get(targetId), {
      emoji: content.emoji,
      sender: reactionMessage?.sender || senderIdentity.sender,
      fromMe: !!row.from_me,
      messageId: targetId,
      name: reactionMessage?.senderName || senderIdentity.name || null,
      ts: Math.floor(Number(row.timestamp || 0) / 1000) || null,
    }, senderIdentity);
  });

  messages.forEach((message) => {
    const rows = byMessage.get(String(message?.id || ''));
    if (!rows?.size) return;
    message.reactions = [...rows.values()].filter((entry) => entry.emoji);
  });
  return messages;
}

function projectedMessageMentions(raw = null, storedPayload = null) {
  const root = normalizeMessageContent(raw?.message || storedPayload?.message) || raw?.message || storedPayload?.message || {};
  const contentType = getContentType(root);
  const content = contentType ? root[contentType] : root;
  const info = content?.contextInfo || root?.messageContextInfo || null;
  return parseMentions(info);
}

function projectedMessageReactions(raw = null, storedPayload = null, db = null) {
  const reactions = raw?.reactions || storedPayload?.reactions || [];
  if (!Array.isArray(reactions) || !reactions.length) return [];
  const meJid = db ? sessionMeJidForDb(db) : '';
  return reactionSummary(reactions, meJid);
}

function projectedMessageOut(row, db = null, options = {}) {
  if (!row) return null;
  // Parse the payload ONCE (previously parseJson + normalizeProjectedRawMessage
  // each parsed the same string — doubling JSON.parse cost per message row).
  const storedPayload = parseJson(row.payload, null);
  const raw = (storedPayload && typeof storedPayload === 'object' && storedPayload.key && storedPayload.message)
    ? storedPayload
    : (storedPayload?.raw && storedPayload.raw.key && storedPayload.raw.message ? storedPayload.raw : null);
  const meJid = db ? sessionMeJidForDb(db) : '';
  const parsed = raw?.message ? parseMessage(raw, meJid) : null;
  const participant = db && isJidGroup(row.chat_id)
    ? getProjectedGroupParticipantRow(db, row.chat_id, row.sender_jid, row.sender_lid, row.sender_pn_jid, row.sender_phone)
    : null;
  // Sender contact lookup: request-scoped cache (chat-list batch seeds it with
  // every direct-chat contact) collapses the per-message contact SELECT.
  const contactCache = options.contactCache || null;
  const senderKey = pick(row.sender_pn_jid || row.sender_jid || row.sender_lid || row.sender_phone);
  let contact = null;
  if (db && senderKey) {
    if (contactCache && contactCache.has(senderKey)) {
      contact = contactCache.get(senderKey);
    } else {
      contact = getProjectedContactRow(db, senderKey);
      if (contactCache) contactCache.set(senderKey, contact);
    }
  }
  const senderPhone = participant?.participant_phone || contact?.phone || row.sender_phone || null;
  const senderLabel = projectedParticipantDisplayName(participant, contact)
    || projectedContactDisplayName(contact)
    || meaningfulName(row.sender_name)
    || pickIdentityText(row.sender_name)
    || (senderPhone ? `+${senderPhone}` : null)
    || fallbackDisplayNameForJid(row.sender_jid || row.sender_lid || row.sender_pn_jid)
    || null;
  const type = parsed?.type || normalizeProjectedStoredType(row.type);
  let content = (parsed?.content ?? pick(row.text, row.caption)) || null;
  if (type === 'system') {
    content = projectedSystemContent(row, raw, storedPayload, db);
  } else if (type === 'reaction') {
    content = projectedReactionContent(row, raw, storedPayload);
  } else if (type === 'poll') {
    const poll = pollCreationContent(raw);
    content = pollContentFromRaw(raw, meJid) || {
      question: row.text || 'Poll',
      options: [],
      selectableOptionsCount: 0,
      totalVoters: 0,
      results: [],
    };
    const projectedResults = projectedPollResultsForMessage(db, row.chat_id, row.message_id, poll, meJid, raw);
    if (projectedResults) {
      content = {
        ...content,
        totalVoters: projectedResults.totalVoters,
        results: projectedResults.options,
      };
    }
  } else if (type === 'poll_vote') {
    const root = normalizeMessageContent(raw?.message || storedPayload?.message) || raw?.message || storedPayload?.message || {};
    const pollUpdate = root?.pollUpdateMessage || null;
    content = pollUpdate
      ? {
        targetMessageId: pick(pollUpdate?.pollCreationMessageKey?.id),
        selectedOptions: Array.isArray(pollUpdate?.vote?.selectedOptions) ? pollUpdate.vote.selectedOptions : [],
      }
      : null;
  } else if (type === 'event') {
    const creatorResponder = projectedEventCreatorResponder(db, row, meJid);
    content = eventContentFromRaw(raw, meJid, creatorResponder) || content || {
      name: row.text || 'Event',
      responses: [],
      totalResponses: 0,
    };
    const projectedResponses = projectedEventResponsesForMessage(db, row.chat_id, row.message_id, meJid, creatorResponder);
    if (projectedResponses) {
      content = {
        ...content,
        responses: projectedResponses.responses,
        totalResponses: projectedResponses.totalResponses,
      };
    }
  }
  const text = type === 'system' && /^\d+$/.test(String(parsed?.text || row.text || '').trim())
    ? pick(content?.text, content?.stubType, parsed?.text, row.text)
    : pick(parsed?.text, row.text);
  return {
    id: row.message_id,
    chatId: row.chat_id,
    timestamp: Number(row.timestamp || 0),
    fromMe: !!row.from_me,
    sender: row.sender_jid || row.sender_pn_jid || row.sender_lid || null,
    senderName: senderLabel,
    senderPhone,
    type,
    text: text || null,
    caption: pick(parsed?.caption, row.caption) || null,
    content,
    mentions: Array.isArray(parsed?.mentions) ? parsed.mentions : projectedMessageMentions(raw, storedPayload),
    quotedMessage: parsed?.quotedMessage || null,
    mediaUrl: pick(parsed?.mediaUrl, row.direct_path) || null,
    thumbnail: pick(parsed?.thumbnail, row.thumbnail) || null,
    filename: pick(parsed?.filename, row.file_name) || null,
    mimeType: pick(parsed?.mimeType, row.mime_type) || null,
    ack: row.ack == null ? null : Number(row.ack) || 0,
    reactions: projectedMessageReactions(raw, storedPayload, db),
    isEdited: !!row.is_edited,
    isViewOnce: !!(parsed?.isViewOnce || storedPayload?.isViewOnce),
    isForwarded: !!parsed?.isForwarded,
    raw,
    key: raw?.key || {
      id: row.message_id,
      remoteJid: row.chat_id,
      fromMe: !!row.from_me,
      participant: row.sender_jid || undefined,
    },
  };
}

function projectedContactOut(row) {
  if (!row) return null;
  const canonicalJid = directContactAlias(row.canonical_jid, row.pn_jid, row.lid_jid, row.phone);
  if (!canonicalJid) return null;
  const displayName = projectedContactDisplayName(row);
  return {
    jid: canonicalJid,
    id: canonicalJid,
    phone: row.phone || null,
    pn: row.phone || null,
    lid: jid(row.lid_jid || ''),
    name:
      displayName
      || (row.phone ? `+${row.phone}` : null)
      || fallbackDirectIdentityLabel(canonicalJid),
    shortName: pick(row.short_name),
    pushName: pick(row.push_name),
    push_name: pick(row.push_name),
    verifiedName: pick(row.verified_name),
    verified_name: pick(row.verified_name),
    displayName: pick(row.display_name) || null,
    display_name: pick(row.display_name) || null,
    displayNameRank: Number(row.display_name_rank || 0) || 0,
    display_name_rank: Number(row.display_name_rank || 0) || 0,
    about: pick(row.about) || '',
    profilePicture: pick(row.profile_picture),
    profilePicUrl: pick(row.profile_picture),
    isBusiness: !!row.is_business,
  };
}

function listProjectedContacts({ sessionId, search = '', limit = 100, offset = 0, contactType = 'saved' }) {
  const db = openSessionProjectionDb(sessionId);
  if (!db || !tableHasRows(db, 'proj_contact_unified')) return null;
  const q = String(search || '').trim().toLowerCase();
  const rows = db.prepare(`
    SELECT
      contact_uid,
      canonical_jid,
      pn_jid,
      lid_jid,
      phone,
      display_name,
      short_name,
      push_name,
      verified_name,
      display_name_rank,
      about,
      profile_picture,
      is_business
    FROM proj_contact_unified
    ORDER BY
      -- WhatsApp Web parity: named contacts first (alphabetical), then
      -- phone-only, then strict-LID "Unknown" entities last.
      CASE
        WHEN COALESCE(display_name, push_name, short_name, verified_name) IS NOT NULL THEN 0
        WHEN COALESCE(phone, '') != '' THEN 1
        ELSE 2
      END,
      COALESCE(display_name, verified_name, push_name, short_name, phone, canonical_jid, contact_uid) COLLATE NOCASE ASC
  `).all();
  const filtered = rows
    .map((row) => projectedContactOut(row))
    .filter(Boolean)
    .filter((contact) => {
      const saved = (Number(contact.displayNameRank || contact.display_name_rank || 0) || 0) >= 100
        && !!meaningfulName(contact.name);
      if (contactType === 'saved' && !saved) return false;
      if (contactType === 'unknown' && saved) return false;
      if (contactType === 'business' && !contact.isBusiness) return false;
      if (contactType === 'personal' && contact.isBusiness) return false;
      if (!q) return true;
      return [contact.name, contact.phone, contact.jid, contact.about, contact.verifiedName]
        .some((value) => String(value || '').toLowerCase().includes(q));
    });
  return {
    contacts: filtered.slice(offset, offset + limit),
    hasMore: offset + limit < filtered.length,
    offset,
    limit,
  };
}

function projectedParticipantOut(db, row, options = {}) {
  if (!row) return null;
  const rawJid = jid(row.participant_jid || row.participant_pn_jid || row.participant_lid || '');
  // Contact lookup: request-scoped raw-row directory (one full-table query)
  // instead of a ranked SELECT per participant — group lists fan this out over
  // thousands of participant rows.
  const contactDirectory = options.contactDirectory || null;
  const lookupKey = row.participant_pn_jid || row.participant_jid || row.participant_lid || row.participant_phone;
  const contact = contactDirectory && lookupKey
    ? (contactDirectory.get(lookupKey) || null)
    : (db ? getProjectedContactRow(db, lookupKey) : null);
  const participantPhone = contact?.phone || row.participant_phone || phone(row.participant_pn_jid || rawJid);
  const displayName = projectedParticipantDisplayName(row, contact);
  return {
    id: rawJid,
    jid: rawJid,
    lid: jid(row.participant_lid || ''),
    phone: participantPhone || null,
    pn: participantPhone || null,
    phoneNumber: participantPhone || null,
    name: displayName || (participantPhone ? `+${participantPhone}` : null)
      || fallbackDisplayNameForJid(rawJid || row.participant_lid || row.participant_jid || ''),
    shortName: pick(row.notify),
    verifiedName: pick(row.verified_name),
    profilePicture: pick(contact?.profile_picture, row.profile_picture),
    profilePicUrl: pick(contact?.profile_picture, row.profile_picture),
    isAdmin: !!row.is_admin,
    isSuperAdmin: !!row.is_super_admin,
  };
}

function projectedParticipantAliases(row = {}, db = null, contactDirectory = null) {
  const aliases = new Set();
  const addJid = (value) => {
    const normalized = jid(value || '');
    if (normalized) aliases.add(normalized);
  };
  addJid(row.participant_jid);
  addJid(row.participant_lid);
  addJid(row.participant_pn_jid);
  const participantPhone = phone(row.participant_phone || row.participant_pn_jid || row.participant_jid || '');
  if (participantPhone) {
    aliases.add(participantPhone);
    aliases.add(`${participantPhone}@s.whatsapp.net`);
  }
  const resolveContact = (value) => {
    if (contactDirectory) return contactDirectory.get(value) || null;
    if (db && typeof getProjectedContactRow === 'function') return getProjectedContactRow(db, value);
    return null;
  };
  for (const a of [...aliases]) {
    const contact = resolveContact(a);
      if (contact) {
        addJid(contact.jid);
        addJid(contact.lid_jid);
        addJid(contact.pn_jid);
        const cp = phone(contact.phone || contact.pn_jid || contact.jid || '');
        if (cp) {
          aliases.add(cp);
          aliases.add(`${cp}@s.whatsapp.net`);
        }
        break;
      }
  }
  return aliases;
}

function mergeProjectedParticipantRows(current = {}, next = {}) {
  const currentRank = Number(current.rank || 0) || 0;
  const nextRank = Number(next.rank || 0) || 0;
  const base = nextRank > currentRank ? { ...current, ...next } : { ...next, ...current };
  return {
    ...base,
    participant_jid: pick(
      !isLidUser(current.participant_jid) && current.participant_jid ? current.participant_jid : null,
      !isLidUser(next.participant_jid) && next.participant_jid ? next.participant_jid : null,
      current.participant_jid,
      next.participant_jid
    ),
    participant_lid: pick(current.participant_lid, next.participant_lid),
    participant_pn_jid: pick(current.participant_pn_jid, next.participant_pn_jid),
    participant_phone: pick(current.participant_phone, next.participant_phone),
    display_name: meaningfulName(current.display_name, next.display_name) || pickIdentityText(current.display_name, next.display_name),
    notify: meaningfulName(current.notify, next.notify) || pickIdentityText(current.notify, next.notify),
    verified_name: meaningfulName(current.verified_name, next.verified_name) || pickIdentityText(current.verified_name, next.verified_name),
    profile_picture: pick(current.profile_picture, next.profile_picture),
    is_admin: current.is_admin || next.is_admin ? 1 : 0,
    is_super_admin: current.is_super_admin || next.is_super_admin ? 1 : 0,
    rank: Math.max(currentRank, nextRank),
  };
}

function dedupeProjectedParticipantRows(rows = [], db = null, contactDirectory = null) {
  const merged = [];
  const aliasIndex = new Map();
  for (const row of Array.isArray(rows) ? rows : []) {
    const aliases = projectedParticipantAliases(row, db, contactDirectory);
    let existingIndex = -1;
    for (const alias of aliases) {
      if (aliasIndex.has(alias)) {
        existingIndex = aliasIndex.get(alias);
        break;
      }
    }
    if (existingIndex < 0) {
      const index = merged.length;
      merged.push(row);
      aliases.forEach((alias) => aliasIndex.set(alias, index));
      continue;
    }
    merged[existingIndex] = mergeProjectedParticipantRows(merged[existingIndex], row);
    projectedParticipantAliases(merged[existingIndex], db, contactDirectory).forEach((alias) => aliasIndex.set(alias, existingIndex));
  }
  return merged;
}

function projectedCommunityLinkForGroup(db, groupJid) {
  const normalizedGroupJid = jid(groupJid);
  if (!db || !normalizedGroupJid) return null;
  try {
    const row = db.prepare(`
      SELECT community_jid, is_announcement_group
      FROM proj_community_link
      WHERE group_jid = ?
      LIMIT 1
    `).get(normalizedGroupJid);
    if (!row?.community_jid) return null;
    return {
      communityJid: jid(row.community_jid),
      isAnnouncementGroup: !!row.is_announcement_group,
    };
  } catch {
    return null;
  }
}

function projectedCommunityRootForGroup(db, groupJid) {
  const normalizedGroupJid = jid(groupJid);
  if (!db || !normalizedGroupJid) return null;
  try {
    const row = db.prepare(`
      SELECT 1 AS ok
      FROM proj_community
      WHERE community_jid = ?
      LIMIT 1
    `).get(normalizedGroupJid);
    return row?.ok ? normalizedGroupJid : null;
  } catch {
    return null;
  }
}

function projectedCommunitySummaryForGroup(db, groupJid, communityLink = null, communityRootJid = null) {
  const communityJid = jid(communityLink?.communityJid || communityRootJid || '');
  if (!db || !communityJid) return null;
  try {
    const row = db.prepare(`
      SELECT
        c.community_jid,
        c.subject,
        c.description,
        c.profile_picture,
        ch.display_name AS chat_display_name,
        ch.profile_picture AS chat_profile_picture
      FROM proj_community c
      LEFT JOIN proj_chats ch ON ch.chat_id = c.community_jid
      WHERE c.community_jid = ?
      LIMIT 1
    `).get(communityJid);
    if (!row?.community_jid) return null;
    const announcement = db.prepare(`
      SELECT g.subject, g.description
      FROM proj_community_link cl
      LEFT JOIN proj_group g ON g.group_jid = cl.group_jid
      WHERE cl.community_jid = ?
        AND (cl.is_announcement_group = 1 OR g.announce = 1)
      ORDER BY cl.is_announcement_group DESC, g.announce DESC
      LIMIT 1
    `).get(communityJid);
    const communityName = meaningfulName(row.subject, row.chat_display_name, announcement?.subject, announcement?.description)
      || pick(row.subject, row.chat_display_name, announcement?.subject)
      || row.community_jid;
    return {
      communityId: row.community_jid,
      communityName,
      communityDescription: pick(row.description),
      communityPicture: pick(row.profile_picture, row.chat_profile_picture),
      isAnnouncement: !!communityLink?.isAnnouncementGroup,
      isCommunityAnnounce: !!communityLink?.isAnnouncementGroup,
    };
  } catch {
    return null;
  }
}

function countProjectedGroupParticipants(db, groupJid) {
  if (!db || !groupJid) return 0;
  try {
    return Number(db.prepare(`
      SELECT COUNT(DISTINCT COALESCE(
        NULLIF(participant_phone, ''),
        NULLIF(participant_pn_jid, ''),
        NULLIF(participant_lid, ''),
        NULLIF(participant_jid, '')
      )) AS count
      FROM proj_group_participant
      WHERE group_jid = ?
    `).get(groupJid)?.count || 0);
  } catch {
    return 0;
  }
}

function projectedNewsletterParticipantsOut(db, channelJid) {
  const normalizedChannelJid = jid(channelJid);
  if (!db || !normalizedChannelJid || !hasProjectedNewsletterAuthority(db)) return [];
  try {
    const rows = db.prepare(`
      SELECT
        participant_jid,
        participant_lid,
        participant_pn_jid,
        participant_phone,
        display_name,
        role,
        updated_at
      FROM proj_newsletter_participant
      WHERE newsletter_jid = ?
      ORDER BY updated_at DESC, participant_jid ASC
    `).all(normalizedChannelJid);
    return rows.map((row) => {
      const contact = getProjectedContactRow(db, row.participant_pn_jid || row.participant_jid || row.participant_lid || row.participant_phone);
      const participantPhone = contact?.phone || row.participant_phone || phone(row.participant_pn_jid || row.participant_jid || row.participant_lid || '');
      const displayName = projectedParticipantDisplayName(row, contact);
      return {
        id: row.participant_jid,
        jid: row.participant_jid,
        phone: participantPhone || null,
        name:
          displayName
          || (participantPhone ? `+${participantPhone}` : null)
          || fallbackDisplayNameForJid(row.participant_jid || row.participant_lid || row.participant_pn_jid),
        profilePicture: pick(contact?.profile_picture) || null,
        profilePicUrl: pick(contact?.profile_picture) || null,
        role: String(row.role || '').trim().toUpperCase() || null,
        action: 'observed',
        removed: false,
        updatedAt: Number(row.updated_at || Date.now()),
        author: null,
      };
    });
  } catch {
    return [];
  }
}

function projectedChatLabels(db, chatId) {
  if (!db || !chatId || !tableExists(db, 'proj_labels') || !tableExists(db, 'proj_chat_label_assoc')) return [];
  try {
    return db.prepare(`
      SELECT
        l.label_id,
        l.name,
        l.color,
        l.predefined_id
      FROM proj_chat_label_assoc a
      JOIN proj_labels l ON l.label_id = a.label_id
      WHERE a.chat_id = ?
        AND COALESCE(l.deleted, 0) = 0
      ORDER BY COALESCE(l.name, l.label_id) COLLATE NOCASE ASC
    `).all(chatId).map((row) => ({
      id: String(row.label_id || '').trim(),
      name: pick(row.name) || String(row.label_id || '').trim(),
      color: row.color == null ? null : Number(row.color) || 0,
      predefinedId: pick(row.predefined_id) || null,
    })).filter((label) => label.id);
  } catch {
    return [];
  }
}

function isFavoriteLabel(label) {
  const name = String(label?.name || '').trim().toLowerCase();
  const predefined = String(label?.predefinedId || label?.predefined_id || '').trim().toLowerCase();
  return ['favorite', 'favorites', 'favourite', 'favourites', 'starred'].includes(name)
    || ['favorite', 'favorites', 'favourite', 'favourites', 'starred'].includes(predefined);
}

function normalizeChatListType(type) {
  const raw = String(type || 'all').trim();
  const lower = raw.toLowerCase();
  if (lower.startsWith('list:') || lower.startsWith('label:')) {
    return { kind: 'label', labelId: raw.slice(raw.indexOf(':') + 1).trim() };
  }
  if (['favorite', 'favorites', 'favourite', 'favourites'].includes(lower)) return { kind: 'favorite', labelId: '' };
  return { kind: lower || 'all', labelId: '' };
}

/* ---------------------------------------------------------------------------
 * Chat-list batch context (performance): listProjectedChats previously ran
 * 5-9 statements PER CHAT ROW through projectedChatOut (contacts, last
 * message by id + fallback scan, 3 community lookups, labels with 2 schema
 * probes, participant counts) — 4-6k statement executions per /api/chats
 * request on a real session. The batch context resolves each lookup TYPE
 * with one (chunked) query, then serves rows from maps. Semantics mirror
 * the per-row helpers exactly (same candidate sets, same tie-break ranks).
 * ------------------------------------------------------------------------- */
function chunkValues(items, size = 360) {
  const out = [];
  const total = Array.isArray(items) ? items.length : 0;
  for (let i = 0; i < total; i += size) {
    out.push(items.slice(i, i + size));
  }
  return out;
}

function contactCandidateMatchesChat(row, chatJid, chatPhone) {
  if (!row) return false;
  return row.canonical_jid === chatJid
    || row.pn_jid === chatJid
    || row.lid_jid === chatJid
    || row.contact_uid === chatJid
    || (chatPhone && row.phone === chatPhone);
}

function contactCandidateRank(row, chatJid) {
  // Mirrors getProjectedContactRow's ORDER BY:
  // phone-present ASC, name-present ASC, display_name_rank DESC, jid-match ASC
  return [
    String(row.phone || '') !== '' ? 0 : 1,
    (pick(row.display_name) || pick(row.verified_name) || pick(row.push_name) || pick(row.short_name)) ? 0 : 1,
    -Number(row.display_name_rank || 0),
    (row.canonical_jid === chatJid || row.pn_jid === chatJid || row.contact_uid === chatJid) ? 0 : 1,
  ];
}

function compareRankTuple(a, b) {
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return a[i] - b[i];
  }
  return 0;
}

const CHAT_BATCH_MESSAGE_COLUMNS = `
  m.message_id,
  m.chat_id,
  m.sender_jid,
  m.sender_lid,
  m.sender_pn_jid,
  m.sender_phone,
  m.sender_name,
  m.type,
  m.text,
  m.caption,
  m.timestamp,
  m.from_me,
  m.ack,
  m.stub_type,
  m.is_deleted,
  m.is_edited,
  m.payload,
  mm.media_kind,
  mm.mime_type,
  mm.file_name,
  mm.direct_path,
  mm.thumbnail
`;

function buildChatListBatch(db, rows) {
  const directIds = [];
  const groupIds = [];
  for (const row of rows || []) {
    if (!row?.chat_id) continue;
    if (row.chat_kind === 'group' || isJidGroup(row.chat_id)) groupIds.push(row.chat_id);
    else if (row.chat_kind === 'newsletter' || isJidNewsletter(row.chat_id)) continue;
    else directIds.push(row.chat_id);
  }

  /* ---- contacts for direct chats (1 chunked query) ---- */
  const contactsByChat = new Map();
  const contactCache = new Map(); // shared jid-keyed cache (also serves projectedMessageOut)
  if (directIds.length) {
    const wantedJids = [...new Set(directIds)];
    const phoneByJid = new Map();
    for (const value of wantedJids) {
      phoneByJid.set(value, phone(value) || phone(jid(value)) || '');
    }
    const wantedPhones = [...new Set([...phoneByJid.values()].filter(Boolean))];
    const candidates = [];
    for (const part of chunkValues(wantedJids)) {
      const partPhones = [...new Set(part.map((v) => phoneByJid.get(v)).filter(Boolean))];
      const placeholders = part.map(() => '?').join(',');
      try {
        const rowsOut = db.prepare(`
          SELECT
            contact_uid,
            canonical_jid,
            pn_jid,
            lid_jid,
            phone,
            display_name,
            short_name,
            push_name,
            verified_name,
            display_name_rank,
            about,
            profile_picture,
            is_business
          FROM proj_contact_unified
          WHERE canonical_jid IN (${placeholders})
             OR pn_jid IN (${placeholders})
             OR lid_jid IN (${placeholders})
             OR contact_uid IN (${placeholders})
             ${partPhones.length ? `OR phone IN (${partPhones.map(() => '?').join(',')})` : ''}
        `).all(...part, ...part, ...part, ...part, ...partPhones);
        candidates.push(...(rowsOut || []));
      } catch {}
    }
    // Seed the shared contact cache under every identity key the row carries
    // (first-wins; per-chat ranked picks below override the chat's own keys).
    for (const row of candidates) {
      for (const key of [row.canonical_jid, row.pn_jid, row.lid_jid, row.contact_uid, row.phone]) {
        if (key && !contactCache.has(key)) contactCache.set(key, row);
      }
    }
    for (const chatJid of wantedJids) {
      const chatPhone = phoneByJid.get(chatJid) || '';
      let best = null;
      let bestRank = null;
      for (const row of candidates) {
        if (!contactCandidateMatchesChat(row, chatJid, chatPhone)) continue;
        const rank = contactCandidateRank(row, chatJid);
        if (!bestRank || compareRankTuple(rank, bestRank) < 0) {
          best = row;
          bestRank = rank;
        }
      }
      contactsByChat.set(chatJid, best);
      if (best) {
        contactCache.set(chatJid, best);
        if (chatPhone) contactCache.set(chatPhone, best);
      }
    }
  }

  /* ---- community link / root / summary (3 chunked queries) ---- */
  const communityLinks = new Map();
  const communityRoots = new Map();
  const communitySummaries = new Map();
  if (groupIds.length) {
    const uniqueGroups = [...new Set(groupIds)];
    for (const part of chunkValues(uniqueGroups)) {
      const placeholders = part.map(() => '?').join(',');
      try {
        for (const row of db.prepare(`
          SELECT group_jid, community_jid, is_announcement_group
          FROM proj_community_link
          WHERE group_jid IN (${placeholders})
        `).all(...part) || []) {
          if (row?.community_jid) {
            communityLinks.set(row.group_jid, { communityJid: jid(row.community_jid), isAnnouncementGroup: !!row.is_announcement_group });
          }
        }
      } catch {}
      try {
        for (const row of db.prepare(`
          SELECT community_jid
          FROM proj_community
          WHERE community_jid IN (${placeholders})
        `).all(...part) || []) {
          if (row?.community_jid) communityRoots.set(jid(row.community_jid), jid(row.community_jid));
        }
      } catch {}
    }
    const summaryJids = [...new Set([
      ...[...communityLinks.values()].map((link) => link.communityJid),
      ...uniqueGroups.filter((g) => communityRoots.get(g)),
    ])].filter(Boolean);
    const summaryRows = new Map();
    const announcementRows = new Map();
    for (const part of chunkValues(summaryJids)) {
      const placeholders = part.map(() => '?').join(',');
      try {
        for (const row of db.prepare(`
          SELECT
            c.community_jid,
            c.subject,
            c.description,
            c.profile_picture,
            ch.display_name AS chat_display_name,
            ch.profile_picture AS chat_profile_picture
          FROM proj_community c
          LEFT JOIN proj_chats ch ON ch.chat_id = c.community_jid
          WHERE c.community_jid IN (${placeholders})
        `).all(...part) || []) {
          summaryRows.set(row.community_jid, row);
        }
      } catch {}
      try {
        for (const row of db.prepare(`
          SELECT
            cl.community_jid,
            g.subject,
            g.description,
            cl.is_announcement_group,
            g.announce
          FROM proj_community_link cl
          LEFT JOIN proj_group g ON g.group_jid = cl.group_jid
          WHERE cl.community_jid IN (${placeholders})
            AND (cl.is_announcement_group = 1 OR g.announce = 1)
          ORDER BY cl.community_jid ASC, cl.is_announcement_group DESC, g.announce DESC
        `).all(...part) || []) {
          if (!announcementRows.has(row.community_jid)) announcementRows.set(row.community_jid, row);
        }
      } catch {}
    }
    for (const communityJid of summaryJids) {
      const row = summaryRows.get(communityJid);
      if (!row?.community_jid) continue;
      const announcement = announcementRows.get(communityJid);
      const communityName = meaningfulName(row.subject, row.chat_display_name, announcement?.subject, announcement?.description)
        || pick(row.subject, row.chat_display_name, announcement?.subject)
        || row.community_jid;
      communitySummaries.set(communityJid, {
        communityId: row.community_jid,
        communityName,
        communityDescription: pick(row.description),
        communityPicture: pick(row.profile_picture, row.chat_profile_picture),
        isAnnouncement: false, // patched per chat from its own link
        isCommunityAnnounce: false,
      });
    }
  }

  /* ---- labels (1 chunked query; schema probes run once via memoized tableExists) ---- */
  const labelsByChat = new Map();
  if (rows?.length && tableExists(db, 'proj_labels') && tableExists(db, 'proj_chat_label_assoc')) {
    const allChatIds = [...new Set((rows || []).map((row) => row.chat_id).filter(Boolean))];
    for (const part of chunkValues(allChatIds)) {
      const placeholders = part.map(() => '?').join(',');
      try {
        const labelRows = db.prepare(`
          SELECT
            a.chat_id,
            l.label_id,
            l.name,
            l.color,
            l.predefined_id
          FROM proj_chat_label_assoc a
          JOIN proj_labels l ON l.label_id = a.label_id
          WHERE a.chat_id IN (${placeholders})
            AND COALESCE(l.deleted, 0) = 0
          ORDER BY COALESCE(l.name, l.label_id) COLLATE NOCASE ASC
        `).all(...part) || [];
        for (const row of labelRows) {
          if (!labelsByChat.has(row.chat_id)) labelsByChat.set(row.chat_id, []);
          labelsByChat.get(row.chat_id).push(row);
        }
      } catch {}
    }
  }

  /* ---- participant counts (1 chunked query) ---- */
  const participantCounts = new Map();
  if (groupIds.length) {
    for (const part of chunkValues([...new Set(groupIds)])) {
      const placeholders = part.map(() => '?').join(',');
      try {
        for (const row of db.prepare(`
          SELECT group_jid, COUNT(DISTINCT COALESCE(
            NULLIF(participant_phone, ''),
            NULLIF(participant_pn_jid, ''),
            NULLIF(participant_lid, ''),
            NULLIF(participant_jid, '')
          )) AS count
          FROM proj_group_participant
          WHERE group_jid IN (${placeholders})
          GROUP BY group_jid
        `).all(...part) || []) {
          participantCounts.set(row.group_jid, Number(row.count || 0));
        }
      } catch {}
    }
  }

  /* ---- last messages: by-id fetch (1 chunked query) + per-chat fallback
   * window (1 chunked query with ROW_NUMBER) — mirrors
   * getProjectedLastMessageOut's id-first-then-visible-scan semantics. ---- */
  const lastMessageByChat = new Map();
  if (rows?.length) {
    const byId = new Map();
    const wantedIds = [...new Set((rows || [])
      .map((row) => String(row.last_message_id || '').trim())
      .filter(Boolean))];
    for (const part of chunkValues(wantedIds)) {
      const placeholders = part.map(() => '?').join(',');
      try {
        for (const row of db.prepare(`
          SELECT ${CHAT_BATCH_MESSAGE_COLUMNS}
          FROM proj_messages m
          LEFT JOIN proj_message_media mm ON mm.message_id = m.message_id
          WHERE m.message_id IN (${placeholders})
        `).all(...part) || []) {
          byId.set(row.message_id, row);
        }
      } catch {}
    }
    const needFallback = [];
    for (const row of rows || []) {
      const selectedId = String(row.last_message_id || '').trim();
      const byIdRow = selectedId ? byId.get(selectedId) || null : null;
      if (isProjectedVisibleLastMessageRow(byIdRow)) {
        lastMessageByChat.set(row.chat_id, byIdRow);
      } else {
        needFallback.push(row.chat_id);
      }
    }
    if (needFallback.length) {
      const fallbackRows = new Map();
      for (const part of chunkValues([...new Set(needFallback)])) {
        const placeholders = part.map(() => '?').join(',');
        try {
          const scanned = db.prepare(`
            SELECT * FROM (
              SELECT
                ${CHAT_BATCH_MESSAGE_COLUMNS},
                ROW_NUMBER() OVER (
                  PARTITION BY m.chat_id
                  ORDER BY COALESCE(m.timestamp, 0) DESC, m.message_id DESC
                ) AS rn
              FROM proj_messages m
              LEFT JOIN proj_message_media mm ON mm.message_id = m.message_id
              WHERE m.chat_id IN (${placeholders})
                AND COALESCE(m.type, '') NOT IN ('reaction', 'poll_vote', 'notification', 'system', 'protocol', 'encEventResponseMessage', 'secretEncryptedMessage')
            )
            WHERE rn <= 20
          `).all(...part) || [];
          for (const messageRow of scanned) {
            if (!fallbackRows.has(messageRow.chat_id)) fallbackRows.set(messageRow.chat_id, []);
            fallbackRows.get(messageRow.chat_id).push(messageRow);
          }
        } catch {}
      }
      for (const chatId of needFallback) {
        const candidates = fallbackRows.get(chatId) || [];
        const visible = candidates.find(isProjectedVisibleLastMessageRow) || null;
        if (visible) lastMessageByChat.set(chatId, visible);
      }
    }
  }

  const projectedLastMessageCache = new Map();
  return {
    contactCache,
    contact(chatId) {
      return contactsByChat.get(chatId) || null;
    },
    lastMessage(chatId) {
      if (projectedLastMessageCache.has(chatId)) return projectedLastMessageCache.get(chatId);
      const row = lastMessageByChat.get(chatId) || null;
      const out = row ? projectedMessageOut(row, db, { contactCache }) : null;
      projectedLastMessageCache.set(chatId, out);
      return out;
    },
    communityLink(groupJid) {
      return communityLinks.get(groupJid) || null;
    },
    communityRoot(groupJid) {
      return communityRoots.get(groupJid) || null;
    },
    communitySummary(groupJid, communityLink, communityRootJid) {
      const communityJid = jid(communityLink?.communityJid || communityRootJid || '');
      const base = communityJid ? communitySummaries.get(communityJid) : null;
      if (!base) return null;
      return {
        ...base,
        isAnnouncement: !!communityLink?.isAnnouncementGroup,
        isCommunityAnnounce: !!communityLink?.isAnnouncementGroup,
      };
    },
    labels(chatId) {
      const rowsOut = labelsByChat.get(chatId) || [];
      return rowsOut
        .map((row) => ({
          id: String(row.label_id || '').trim(),
          name: pick(row.name) || String(row.label_id || '').trim(),
          color: row.color == null ? null : Number(row.color) || 0,
          predefinedId: pick(row.predefined_id) || null,
        }))
        .filter((label) => label.id);
    },
    participantCount(groupJid) {
      return participantCounts.get(groupJid) || 0;
    },
  };
}

function projectedChatOut(db, row, options = {}) {
  if (!row) return null;
  const includeParticipants = options.includeParticipants !== false;
  const batch = options.batch || null;
  const isGroup = row.chat_kind === 'group' || isJidGroup(row.chat_id);
  const isNewsletter = row.chat_kind === 'newsletter' || isJidNewsletter(row.chat_id);
  const contact = !isGroup && !isNewsletter
    ? (batch ? batch.contact(row.chat_id) : getProjectedContactRow(db, row.chat_id))
    : null;
  const lastMessage = batch
    ? batch.lastMessage(row.chat_id)
    : getProjectedLastMessageOut(db, row.chat_id, row.last_message_id);
  const communityLink = isGroup
    ? (batch ? batch.communityLink(row.chat_id) : projectedCommunityLinkForGroup(db, row.chat_id))
    : null;
  const communityRootJid = isGroup
    ? (batch ? batch.communityRoot(row.chat_id) : projectedCommunityRootForGroup(db, row.chat_id))
    : null;
  const communitySummary = isGroup
    ? (batch
      ? batch.communitySummary(row.chat_id, communityLink, communityRootJid)
      : projectedCommunitySummaryForGroup(db, row.chat_id, communityLink, communityRootJid))
    : null;
  const isCommunityAnnounce = !!(communityLink?.isAnnouncementGroup || row.group_announce);
  const labels = batch ? batch.labels(row.chat_id) : projectedChatLabels(db, row.chat_id);
  const participantRows = isGroup && includeParticipants
    ? (Array.isArray(options.participantsPreloaded)
      ? options.participantsPreloaded
      : db.prepare(`
        SELECT participant_jid, participant_lid, participant_pn_jid, participant_phone, display_name, notify, verified_name, profile_picture, is_admin, is_super_admin, rank
        FROM proj_group_participant
        WHERE group_jid = ?
        ORDER BY rank DESC, COALESCE(display_name, notify, verified_name, participant_phone, participant_jid) COLLATE NOCASE ASC
      `).all(row.chat_id))
    : [];
  const participants = dedupeProjectedParticipantRows(participantRows, db, options.contactDirectory)
    .map((item) => projectedParticipantOut(db, item, { contactDirectory: options.contactDirectory }));
  const participantCount = isGroup
    ? (includeParticipants
      ? participants.length
      : (batch ? batch.participantCount(row.chat_id) : countProjectedGroupParticipants(db, row.chat_id)))
    : 0;
  const newsletterParticipants = isNewsletter && includeParticipants
    ? projectedNewsletterParticipantsOut(db, row.chat_id)
    : [];
  const newsletterSubscriberCount = Number(row.newsletter_subscribers_count || 0) || newsletterParticipants.length;
  const directPhone = contact?.phone || row.phone || phone(row.chat_id);
  const groupName = meaningfulName(
    row.group_subject,
    row.group_description
  ) || pick(
    row.group_subject,
    row.group_description
  ) || fallbackDisplayNameForJid(row.chat_id, { group: 'Group' });
  const newsletterName = meaningfulName(
    row.newsletter_name,
    row.newsletter_description
  ) || pick(
    row.newsletter_name,
    row.newsletter_description
  ) || fallbackDisplayNameForJid(row.chat_id, { newsletter: 'Channel' });
  const directName = projectedDirectChatDisplayName(row, contact)
    || (directPhone ? `+${directPhone}` : fallbackDirectIdentityLabel(row.chat_id));
  const retainedChatTimestamp = Number(row.last_message_ts || row.conversation_ts || 0) || 0;
  const visibleLastMessageTimestamp = Number(lastMessage?.timestamp || 0) || retainedChatTimestamp;
  const visibleLastMessagePreview = lastMessage
    ? (pick(lastMessage?.text, lastMessage?.caption, lastMessage?.filename, lastMessage?.content)
      || (String(lastMessage?.type || '') === 'protocol' ? 'Security code changed' : null)
      || (lastMessage?.mediaType ? String(lastMessage.mediaType).charAt(0).toUpperCase() + String(lastMessage.mediaType).slice(1) : null))
    : (pick(row.last_message_preview)
      /* WhatsApp Web parity: a group with no locally-synced messages yet shows
       * the E2E notice line instead of a blank preview. */
      || (isGroup && !row.last_message_id ? 'Messages and calls are end-to-end encrypted' : null));
  return {
    id: row.chat_id,
    name: isGroup ? groupName : (isNewsletter ? newsletterName : directName),
    phone: isGroup || isNewsletter ? null : directPhone,
    isGroup,
    isNewsletter,
    linkedParent: communityLink?.communityJid || null,
    communityId: communitySummary?.communityId || null,
    communityName: communitySummary?.communityName || null,
    communityDescription: communitySummary?.communityDescription || null,
    communityPicture: communitySummary?.communityPicture || null,
    isCommunity: !!communityRootJid,
    isCommunityAnnounce,
    isDefaultSubgroup: isCommunityAnnounce,
    isAnnouncement: isCommunityAnnounce,
    archived: !!row.archived,
    pinned: !!row.pinned,
    labels,
    labelIds: labels.map((label) => label.id),
    description: isNewsletter ? pick(row.newsletter_description) : pick(row.group_description),
    announce: row.group_announce == null ? null : !!row.group_announce,
    restrict: row.group_restrict == null ? null : !!row.group_restrict,
    memberAddMode: row.group_member_add_mode == null ? null : !!row.group_member_add_mode,
    joinApprovalMode: row.group_join_approval_mode == null ? null : !!row.group_join_approval_mode,
    inviteCode: pick(row.group_invite_code),
    unreadCount: Number(row.unread_count || 0),
    conversationTimestamp: visibleLastMessageTimestamp,
    lastMessage,
    lastMessageId: pick(lastMessage?.id, row.last_message_id),
    lastMessagePreview: visibleLastMessagePreview,
    lastMessageTimestamp: visibleLastMessageTimestamp,
    subscribers: isNewsletter ? newsletterSubscriberCount : 0,
    subscribersCount: isNewsletter ? newsletterSubscriberCount : 0,
    followers: isNewsletter ? newsletterSubscriberCount : 0,
    participantCount: isNewsletter ? newsletterSubscriberCount : participantCount,
    participants: isNewsletter ? newsletterParticipants : participants,
    participantsCount: isNewsletter ? newsletterSubscriberCount : participantCount,
    participantsObservedCount: isNewsletter ? newsletterParticipants.length : 0,
    participantsObserved: isNewsletter ? newsletterParticipants : [],
    adminCount: isNewsletter ? Number(row.newsletter_admins_count || 0) : 0,
    muted: row.muted == null ? null : !!row.muted,
    muteState: isNewsletter ? pick(row.newsletter_mute_state) : null,
    verification: isNewsletter ? pick(row.newsletter_verification) : null,
    reactionCodes: [],
    profilePicture: isNewsletter
      ? (normalizeWhatsappDirectPath(pick(row.newsletter_picture, row.profile_picture, contact?.profile_picture)) || null)
      : (isGroup
        ? pick(row.group_profile_picture, row.profile_picture, contact?.profile_picture)
        : pick(contact?.profile_picture, row.profile_picture)),
    profilePicUrl: isNewsletter
      ? (normalizeWhatsappDirectPath(pick(row.newsletter_picture, row.profile_picture, contact?.profile_picture)) || null)
      : (isGroup
        ? pick(row.group_profile_picture, row.profile_picture, contact?.profile_picture)
        : pick(contact?.profile_picture, row.profile_picture)),
    about: pick(contact?.about) || '',
    verifiedName: pick(contact?.verified_name) || null,
    displayNameRank: Number(contact?.display_name_rank || 0) || 0,
    display_name_rank: Number(contact?.display_name_rank || 0) || 0,
    isBusiness: !isGroup && !isNewsletter ? !!contact?.is_business : false,
    handle: isNewsletter ? pick(row.newsletter_handle) : null,
    invite: isNewsletter ? pick(row.newsletter_invite) : null,
    preview: isNewsletter ? pick(row.newsletter_preview) : null,
  };
}

function hydrateProjectedChatIdentityFromRetained(sessionId, chat) {
  if (!chat) return chat;
  const retainedOut = findRetainedChatPatch(sessionId, chat.id);
  if (!retainedOut) return chat;
  const useRetainedName = isWeakProjectedChatIdentity(chat) && !isWeakProjectedChatIdentity({ ...chat, ...retainedOut });
  return {
    ...chat,
    name: useRetainedName ? (pick(retainedOut.name, retainedOut.subject, chat.name) || chat.name) : chat.name,
    description: pick(chat.description, retainedOut.description) || retainedOut.description || chat.description || null,
    conversationTimestamp: Number(chat.conversationTimestamp || retainedOut.conversationTimestamp || 0),
    lastMessage: chat.lastMessage || retainedOut.lastMessage || null,
    lastMessageId: chat.lastMessageId || retainedOut.lastMessageId || null,
    lastMessagePreview: pick(chat.lastMessagePreview, retainedOut.lastMessagePreview) || retainedOut.lastMessagePreview || null,
    lastMessageTimestamp: Number(chat.lastMessageTimestamp || retainedOut.lastMessageTimestamp || 0),
    participantCount: Number(chat.participantCount || retainedOut.participantCount || 0),
    participants: Array.isArray(chat.participants) && chat.participants.length ? chat.participants : (retainedOut.participants || []),
    profilePicture: pick(chat.profilePicture, retainedOut.profilePicture) || retainedOut.profilePicture || chat.profilePicture || null,
    profilePicUrl: pick(chat.profilePicUrl, retainedOut.profilePicUrl, retainedOut.profilePicture) || retainedOut.profilePicture || chat.profilePicUrl || null,
    handle: pick(chat.handle, retainedOut.handle) || retainedOut.handle || null,
    invite: pick(chat.invite, retainedOut.invite) || retainedOut.invite || null,
    preview: pick(chat.preview, retainedOut.preview) || retainedOut.preview || null,
    verification: pick(chat.verification, retainedOut.verification) || retainedOut.verification || chat.verification || null,
  };
}

const retainedChatPatchMemo = new Map();
const RETAINED_CHAT_PATCH_MEMO_TTL_MS = 60000;

function findRetainedChatPatch(sessionId, chatId) {
  const normalizedChatId = jid(chatId);
  if (!normalizedChatId) return null;
  // Memoized (60s) + bounded to the recent event window: the old leading-
  // wildcard LIKE scanned the ENTIRE retained payload column (5k multi-KB
  // rows) per weak-identity group on every groups-list request.
  const memoKey = `${sessionId}:${normalizedChatId}`;
  const now = Date.now();
  const memo = retainedChatPatchMemo.get(memoKey);
  if (memo && now - memo.at < RETAINED_CHAT_PATCH_MEMO_TTL_MS) return memo.value;
  let value = null;
  const db = openSessionProjectionDb(sessionId);
  if (db) {
    try {
      const rows = db.prepare(`
        SELECT event_type, payload, created_at
        FROM ingest_events
        WHERE event_type IN ('messaging-history.set', 'chats.upsert', 'chats.update', 'groups.upsert', 'groups.update')
          AND payload LIKE ?
          AND id > (SELECT COALESCE(MAX(id), 0) - 1500 FROM ingest_events)
        ORDER BY id DESC
        LIMIT 20
      `).all(`%${normalizedChatId}%`);
      value = hydrateRetainedChatPatchFromRows(rows, normalizedChatId);
    } catch {
      value = null;
    }
  }
  if (retainedChatPatchMemo.size > 600) retainedChatPatchMemo.clear();
  retainedChatPatchMemo.set(memoKey, { at: now, value });
  return value;
}

function hydrateRetainedChatPatchFromRows(rows, normalizedChatId) {
  for (const row of rows || []) {
      const payload = parseJson(row.payload, null);
      const chats = row.event_type === 'messaging-history.set'
        ? (Array.isArray(payload?.chats) ? payload.chats : [])
        : (Array.isArray(payload) ? payload : payloadItems(payload));
      const match = chats.find((item) => jid(item?.id || item?.jid || '') === normalizedChatId);
      if (!match) continue;
      const message = Array.isArray(match.messages) && match.messages[0]
        ? (match.messages[0].message || match.messages[0])
        : null;
      const messageKey = message?.key || {};
      const messageTimestamp = tsMs(message?.messageTimestamp || match.lastMessageRecvTimestamp || match.conversationTimestamp || row.created_at);
      return {
        id: normalizedChatId,
        name: pick(match.name, match.displayName, match.subject),
        subject: pick(match.subject, match.name, match.displayName),
        description: pick(match.description, match.desc),
        conversationTimestamp: tsMs(match.conversationTimestamp || match.lastMessageRecvTimestamp),
        lastMessageId: pick(messageKey.id, match.lastMessageId),
        lastMessageTimestamp: messageTimestamp,
        lastMessagePreview: pick(match.lastMessagePreview),
        participantCount: Number(match.participantCount || match.size || 0) || 0,
        participants: [],
        profilePicture: pick(match.profilePicture, match.imgUrl),
        profilePicUrl: pick(match.profilePicture, match.imgUrl),
      };
    }
  return null;
}

function isWeakProjectedChatIdentity(chat) {
  if (!chat) return true;
  const id = String(chat.id || '').trim();
  const name = String(chat.name || chat.subject || '').trim();
  if (!name) return true;
  if (name === id || name === id.replace(/@.*/, '')) return true;
  const lower = name.toLowerCase();
  if (chat.isGroup && lower === 'group') return true;
  if (chat.isNewsletter && lower === 'channel') return true;
  if (!chat.isGroup && !chat.isNewsletter && lower === 'unknown') return true;
  return false;
}

function projectedCallOut(db, row, projectedChat = null) {
  if (!row) return null;
  const chat = projectedChat || projectedChatOut(db, getProjectedChatRow(db, row.chat_id)) || null;
  const contact = projectedContactOut(getProjectedContactRow(db, row.from_jid || row.chat_id)) || null;
  const resolvedPhone = phone(row.from_jid || row.chat_id);
  const displayName = projectedIdentityNameFromParts({
    displayName: contact?.displayName,
    verifiedName: contact?.verifiedName,
    shortName: contact?.shortName,
    pushName: contact?.pushName,
    name: contact?.name || chat?.name,
  }) || (resolvedPhone ? `+${resolvedPhone}` : null) || fallbackDisplayNameForJid(row.from_jid || row.chat_id) || null;
  const senderName = projectedIdentityNameFromParts({
    displayName: contact?.displayName,
    verifiedName: contact?.verifiedName,
    shortName: contact?.shortName,
    pushName: contact?.pushName,
    name: contact?.name || chat?.name,
  }) || null;
  return {
    id: row.call_id,
    chatId: row.chat_id,
    from: row.from_jid || row.chat_id,
    fromPhone: resolvedPhone,
    name: displayName,
    timestamp: Number(row.timestamp || 0),
    status: pick(row.status) || 'unknown',
    isVideo: !!row.is_video,
    isGroup: !!row.is_group,
    groupJid: !!row.is_group ? row.chat_id : null,
    offline: false,
    duration: row.duration == null ? null : Number(row.duration) || 0,
    type: 'call',
    text: pick(row.status) || 'unknown',
    sender: row.from_jid || row.chat_id,
    senderName,
    senderPhone: resolvedPhone,
    fromMe: false,
    content: {
      callId: row.call_id,
      status: pick(row.status) || 'unknown',
      isVideo: !!row.is_video,
      duration: row.duration == null ? null : Number(row.duration) || 0,
    },
  };
}

function listProjectedStatusMessages({ sessionId, user = null, limit = 50, cursor = null, mediaOnly = false }) {
  const db = openSessionProjectionDb(sessionId);
  if (!hasProjectedStatusAuthority(db)) return null;
  const rows = db.prepare(`
    SELECT
      m.message_id,
      m.chat_id,
      m.sender_jid,
      m.sender_lid,
      m.sender_pn_jid,
      m.sender_phone,
      m.sender_name,
      m.type,
      m.text,
      m.caption,
      m.timestamp,
      m.from_me,
      m.ack,
      m.stub_type,
      m.is_deleted,
      m.is_edited,
      m.payload,
      mm.media_kind,
      mm.mime_type,
      mm.file_name,
      mm.direct_path,
      mm.thumbnail
    FROM proj_status s
    JOIN proj_messages m ON m.message_id = s.status_message_id
    LEFT JOIN proj_message_media mm ON mm.message_id = s.status_message_id
    ORDER BY COALESCE(s.timestamp, m.timestamp, 0) DESC, s.status_message_id DESC
  `).all();
  const filteredRows = mediaOnly
    ? rows.filter((row) => isMediaLikeMessage({ type: row.type }))
    : suppressDuplicateNumberChangeRows(rows.filter(isProjectedTimelineVisibleRow));
  const start = (() => {
    const idx = resolveCursorIndex(filteredRows.map((row) => ({ id: row.message_id, timestamp: row.timestamp })), cursor);
    return idx >= 0 ? idx : 0;
  })();
  const slice = filteredRows.slice(start, start + limit);
  const messages = obfuscatePublicMessages(user, slice.map((row) => projectedMessageOut(row, db)).filter(Boolean));
  attachProjectedReactionSummaries(messages, rows, db);
  const result = {
    messages,
    cursor: slice.length === limit ? slice[slice.length - 1].timestamp : null,
  };
  if (mediaOnly) result.hasMore = start + limit < filteredRows.length;
  return result;
}

function listProjectedMessages({ sessionId, user, chatId, limit = 50, cursor = null, mediaOnly = false }) {
  if (isStatusChatRoute(chatId)) {
    if (user?.magicMode && user?.magicResourceId) throw new Error('Chat access denied');
    return listProjectedStatusMessages({ sessionId, user, limit, cursor, mediaOnly });
  }
  const db = openSessionProjectionDb(sessionId);
  if (!hasProjectedMessageAuthority(db)) return null;
  const chat = getProjectedChatForAccess(db, sessionId, user, chatId, { includeParticipants: false });
  if (!chat) return mediaOnly ? { messages: [], cursor: null, hasMore: false } : { messages: [], cursor: null };

  // Keyset pagination in SQL: the old implementation materialized the ENTIRE
  // chat history (full raw payload per row) into RAM and paginated in JS —
  // tens of MB parsed per request on large chats. Windows are fetched in
  // bounded chunks until the page is full or history is exhausted.
  const safeLimit = Math.max(Math.min(Number(limit) || 50, 200), 1);
  const chunkSize = Math.max(safeLimit * 3, 150);
  let keyset = resolveProjectedKeyset(db, chat.id, parseProjectedMessageCursor(cursor));
  const slice = [];
  let exhausted = false;
  for (let round = 0; round < 8 && slice.length < safeLimit; round += 1) {
    const rows = fetchProjectedMessageWindow(db, chat.id, keyset, chunkSize);
    if (!rows.length) {
      exhausted = true;
      break;
    }
    const visible = mediaOnly
      ? rows.filter((row) => isMediaLikeMessage({ type: row.type }))
      : suppressDuplicateNumberChangeRows(rows.filter(isProjectedTimelineVisibleRow));
    const needed = safeLimit - slice.length;
    if (visible.length) {
      const taken = visible.slice(0, needed);
      for (const row of taken) slice.push(row);
    }
    const lastRaw = rows[rows.length - 1];
    keyset = {
      timestamp: Number(lastRaw.timestamp || 0) || 0,
      messageId: String(lastRaw.message_id || ''),
    };
    if (rows.length < chunkSize) {
      exhausted = true;
      break;
    }
  }

  const messages = obfuscatePublicMessages(user, slice.map((row) => projectedMessageOut(row, db)).filter(Boolean));
  attachProjectedReactionSummaries(messages, collectRecentReactionRows(db, chat.id, slice), db);
  const result = {
    messages,
    // Composite keyset cursor (ts|messageId): a bare timestamp cursor silently
    // dropped every same-timestamp message after the boundary (history-sync
    // bursts commonly share timestamps).
    cursor: slice.length === safeLimit && !exhausted
      ? `${Number(slice[slice.length - 1].timestamp || 0) || 0}|${String(slice[slice.length - 1].message_id || '')}`
      : null,
  };
  if (mediaOnly) result.hasMore = slice.length === safeLimit && !exhausted;
  return result;
}

function getProjectedMessagesByIds({ sessionId, chatId = null, messageIds = [] }) {
  const db = openSessionProjectionDb(sessionId);
  if (!hasProjectedMessageAuthority(db)) return null;
  const wanted = [...new Set((messageIds || []).map((value) => String(value || '').trim()).filter(Boolean))];
  if (!wanted.length) return [];
  const chatRow = chatId ? getProjectedChatRow(db, chatId) : null;
  const canonicalChatId = chatRow ? chatRow.chat_id : (chatId ? jid(chatId) : null);
  // Batched id lookup (was: one SELECT per message id on every messages.upsert).
  const rowsById = new Map();
  const CHUNK = 400;
  for (let i = 0; i < wanted.length; i += CHUNK) {
    const chunk = wanted.slice(i, i + CHUNK);
    const placeholders = chunk.map(() => '?').join(',');
    const rows = db.prepare(`
      SELECT
        m.message_id,
        m.chat_id,
        m.sender_jid,
        m.sender_lid,
        m.sender_pn_jid,
        m.sender_phone,
        m.sender_name,
        m.type,
        m.text,
        m.caption,
        m.timestamp,
        m.from_me,
        m.ack,
        m.stub_type,
        m.is_deleted,
        m.is_edited,
        m.payload,
        mm.media_kind,
        mm.mime_type,
        mm.file_name,
        mm.direct_path,
        mm.thumbnail
      FROM proj_messages m
      LEFT JOIN proj_message_media mm ON mm.message_id = m.message_id
      WHERE m.message_id IN (${placeholders})
    `).all(...chunk);
    for (const row of rows) rowsById.set(row.message_id, row);
  }
  const visibleRows = wanted
    .map((id) => rowsById.get(id))
    .filter(Boolean)
    .filter((row) => !canonicalChatId || row.chat_id === canonicalChatId)
    .filter(isProjectedTimelineVisibleRow);
  return suppressDuplicateNumberChangeRows(visibleRows)
    .sort((a, b) => Number(b.timestamp || 0) - Number(a.timestamp || 0) || String(b.message_id || '').localeCompare(String(a.message_id || '')))
    .map((row) => projectedMessageOut(row, db))
    .filter(Boolean);
}

function getProjectedRawMessageById({ sessionId, user, chatId, messageId }) {
  const db = openSessionProjectionDb(sessionId);
  if (!hasProjectedMessageAuthority(db)) return null;
  const row = db.prepare('SELECT message_id, chat_id, payload FROM proj_messages WHERE message_id = ? LIMIT 1').get(String(messageId || '').trim());
  if (!row) return null;
  if (isStatusChatRoute(chatId)) {
    return isJidStatusBroadcast(row.chat_id) ? normalizeProjectedRawMessage(row.payload) : null;
  }
  const chat = getProjectedChatForAccess(db, sessionId, user, chatId || row.chat_id, { includeParticipants: false });
  if (!chat) return null;
  if (chatId && chat.id !== row.chat_id) return null;
  return normalizeProjectedRawMessage(row.payload);
}

function getProjectedRawMessageForSocket({ sessionId, key }) {
  const db = openSessionProjectionDb(sessionId);
  if (!hasProjectedMessageAuthority(db)) return null;
  const messageId = String(key?.id || '').trim();
  if (!messageId) return null;
  const row = db.prepare('SELECT message_id, chat_id, payload FROM proj_messages WHERE message_id = ? LIMIT 1').get(messageId);
  if (!row) return null;
  const raw = normalizeProjectedRawMessage(row.payload);
  if (!raw) return null;
  const requestedChatId = jid(key?.remoteJid || key?.remoteJidAlt);
  if (!requestedChatId) return raw;
  if (jid(row.chat_id) !== requestedChatId && jid(raw?.key?.remoteJid) !== requestedChatId) return null;
  return raw;
}

function getProjectedChatActionAnchor({ sessionId, user, chatId, limit = 6 }) {
  const db = openSessionProjectionDb(sessionId);
  if (!hasProjectedMessageAuthority(db)) return null;
  const chat = getProjectedChatForAccess(db, sessionId, user, chatId, { includeParticipants: false });
  if (!chat) return [];
  const rows = db.prepare(`
    SELECT message_id, chat_id, sender_jid, timestamp, from_me, payload
    FROM proj_messages
    WHERE chat_id = ?
      AND COALESCE(timestamp, 0) > 0
    ORDER BY COALESCE(timestamp, 0) DESC, message_id DESC
    LIMIT ?
  `).all(chat.id, Math.max(1, limit * 4));
  return rows
    .map((row) => {
      const raw = normalizeProjectedRawMessage(row.payload);
      const key = raw?.key || {
        id: row.message_id,
        remoteJid: row.chat_id,
        fromMe: !!row.from_me,
        participant: row.sender_jid || undefined,
      };
      if (!key?.id || !row.timestamp) return null;
      if (chat.isGroup && !key.fromMe && !key.participant) return null;
      return {
        key: {
          id: key.id,
          remoteJid: key.remoteJid,
          fromMe: !!key.fromMe,
          participant: key.participant || undefined,
        },
        messageTimestamp: Math.floor(Number(row.timestamp || Date.now()) / 1000),
      };
    })
    .filter(Boolean)
    .slice(0, Math.max(1, limit));
}

function listProjectedNewsletters({ sessionId, user }) {
  const db = openSessionProjectionDb(sessionId);
  if (!hasProjectedNewsletterAuthority(db)) return null;
  const rows = db.prepare(`
    SELECT
      c.chat_id,
      c.chat_kind,
      c.canonical_jid,
      c.display_name,
      c.phone,
      c.archived,
      c.pinned,
      c.muted,
      c.conversation_ts,
      c.last_message_id,
      c.last_message_ts,
      c.last_message_preview,
      c.unread_count,
      c.profile_picture,
      n.name AS newsletter_name,
      n.description AS newsletter_description,
      n.handle AS newsletter_handle,
      n.invite AS newsletter_invite,
      n.preview AS newsletter_preview,
      n.picture AS newsletter_picture,
      n.subscribers_count,
      n.admins_count,
      n.mute_state,
      n.verification
    FROM proj_chats c
    LEFT JOIN proj_newsletters n ON n.newsletter_jid = c.chat_id
    WHERE c.chat_kind = 'newsletter'
    ORDER BY COALESCE(c.last_message_ts, c.conversation_ts, 0) DESC, c.chat_id ASC
  `).all();
  return rows
    .map((row) => {
      const observedNewsletterParticipants = projectedNewsletterParticipantsOut(db, row.chat_id);
      const subscriberCount = Number(row.subscribers_count || 0) || observedNewsletterParticipants.length;
      return {
      id: row.chat_id,
      name: pick(row.newsletter_name, row.display_name) || fallbackDisplayNameForJid(row.chat_id, { newsletter: 'Channel' }),
      phone: null,
      isGroup: false,
      isNewsletter: true,
      archived: !!row.archived,
      pinned: !!row.pinned,
      description: pick(row.newsletter_description),
      announce: null,
      restrict: null,
      memberAddMode: null,
      joinApprovalMode: null,
      inviteCode: null,
      unreadCount: Number(row.unread_count || 0),
      conversationTimestamp: Number(row.conversation_ts || row.last_message_ts || 0),
      lastMessage: null,
      lastMessagePreview: pick(row.last_message_preview),
      lastMessageTimestamp: Number(row.last_message_ts || row.conversation_ts || 0),
      subscribers: subscriberCount,
      subscribersCount: subscriberCount,
      followers: subscriberCount,
      participantCount: subscriberCount,
      participants: observedNewsletterParticipants,
      participantsCount: subscriberCount,
      participantsObservedCount: observedNewsletterParticipants.length,
      participantsObserved: observedNewsletterParticipants,
      adminCount: Number(row.admins_count || 0),
      muted: row.muted == null ? null : !!row.muted,
      muteState: pick(row.mute_state),
      verification: pick(row.verification),
      reactionCodes: [],
      profilePicture: normalizeWhatsappDirectPath(pick(row.newsletter_picture, row.profile_picture)) || null,
      profilePicUrl: normalizeWhatsappDirectPath(pick(row.newsletter_picture, row.profile_picture)) || null,
      handle: pick(row.newsletter_handle),
      invite: pick(row.newsletter_invite),
      preview: pick(row.newsletter_preview),
      };
    })
    .filter((chat) => chatAllowed(user, sessionId, chat))
    .map((chat) => obfuscatePublicChat(user, chat));
}

/* Full raw contact directory (ONE table scan) keyed by every identity field,
 * each key mapped to its best-ranked row — serves participant alias/dedup/out
 * fan-outs (thousands of rows) without per-row contact SELECTs. */
function buildRawContactDirectory(db) {
  if (!db || !tableExists(db, 'proj_contact_unified')) return null;
  try {
    const rows = db.prepare(`
      SELECT
        contact_uid,
        canonical_jid,
        pn_jid,
        lid_jid,
        phone,
        display_name,
        short_name,
        push_name,
        verified_name,
        display_name_rank,
        about,
        profile_picture,
        is_business
      FROM proj_contact_unified
    `).all();
    const directory = new Map();
    for (const row of rows || []) {
      for (const key of [row.canonical_jid, row.pn_jid, row.lid_jid, row.contact_uid, row.phone]) {
        if (!key) continue;
        const existing = directory.get(key);
        if (!existing || compareRankTuple(contactCandidateRank(row, key), contactCandidateRank(existing, key)) < 0) {
          directory.set(key, row);
        }
      }
    }
    return directory;
  } catch {
    return null;
  }
}

/* Cheap existence probe used by the chat-list hot path (was: full listGroups
 * with participant fan-out just to check .length). */
function hasProjectedGroups(sessionId) {
  const db = openSessionProjectionDb(sessionId);
  if (!db || !tableExists(db, 'proj_group')) return false;
  try {
    return !!db.prepare('SELECT 1 AS present FROM proj_group LIMIT 1').get()?.present;
  } catch {
    return false;
  }
}

function listProjectedGroups({ sessionId, user }) {
  const db = openSessionProjectionDb(sessionId);
  if (!hasProjectedGroupAuthority(db)) return null;
  const rows = db.prepare(`
    SELECT
      g.group_jid,
      g.subject,
      g.description,
      g.announce,
      g.restrict,
      g.member_add_mode,
      g.join_approval_mode,
      g.invite_code,
      g.profile_picture,
      ch.chat_kind,
      ch.display_name,
      ch.profile_picture AS chat_profile_picture,
      ch.archived,
      ch.pinned,
      ch.muted,
      ch.conversation_ts,
      ch.last_message_id,
      ch.last_message_ts,
      ch.last_message_preview,
      ch.unread_count
    FROM proj_group g
    LEFT JOIN proj_chats ch ON ch.chat_id = g.group_jid
    ORDER BY COALESCE(ch.last_message_ts, ch.conversation_ts, g.updated_at, 0) DESC, g.group_jid ASC
  `).all();
  // Batched group list: chat lookups via the chat-list batch, participants via
  // ONE chunked IN() query, contact resolution via ONE full-table directory —
  // was up to 6 contact SELECTs per participant row (30k+ queries per request).
  const batch = buildChatListBatch(db, rows);
  const contactDirectory = buildRawContactDirectory(db);
  const participantsByGroup = new Map();
  if (rows.length && tableExists(db, 'proj_group_participant')) {
    const groupJids = [...new Set(rows.map((row) => row.group_jid).filter(Boolean))];
    for (const part of chunkValues(groupJids)) {
      const placeholders = part.map(() => '?').join(',');
      try {
        const participantRows = db.prepare(`
          SELECT group_jid, participant_jid, participant_lid, participant_pn_jid, participant_phone, display_name, notify, verified_name, profile_picture, is_admin, is_super_admin, rank
          FROM proj_group_participant
          WHERE group_jid IN (${placeholders})
          ORDER BY group_jid ASC, rank DESC, COALESCE(display_name, notify, verified_name, participant_phone, participant_jid) COLLATE NOCASE ASC
        `).all(...part) || [];
        for (const participantRow of participantRows) {
          if (!participantsByGroup.has(participantRow.group_jid)) participantsByGroup.set(participantRow.group_jid, []);
          participantsByGroup.get(participantRow.group_jid).push(participantRow);
        }
      } catch {}
    }
  }
  return rows
    .map((row) => ({
      chat_id: row.group_jid,
      chat_kind: pick(row.chat_kind) || 'group',
      canonical_jid: row.group_jid,
      display_name: pick(row.display_name, row.subject),
      phone: null,
      archived: row.archived == null ? 0 : row.archived,
      pinned: row.pinned == null ? 0 : row.pinned,
      muted: row.muted,
      conversation_ts: row.conversation_ts,
      last_message_id: row.last_message_id,
      last_message_ts: row.last_message_ts,
      last_message_preview: row.last_message_preview,
      unread_count: row.unread_count,
      profile_picture: pick(row.chat_profile_picture, row.profile_picture),
      group_subject: row.subject,
      group_description: row.description,
      group_announce: row.announce,
      group_restrict: row.restrict,
      group_member_add_mode: row.member_add_mode,
      group_join_approval_mode: row.join_approval_mode,
      group_invite_code: row.invite_code,
      group_profile_picture: row.profile_picture,
    }))
    .map((row) => projectedChatOut(db, row, {
      batch,
      contactDirectory,
      participantsPreloaded: participantsByGroup.get(row.chat_id) || [],
    }))
    .map((chat) => isWeakProjectedChatIdentity(chat) ? hydrateProjectedChatIdentityFromRetained(sessionId, chat) : chat)
    .filter(Boolean)
    .filter((chat) => !!chat.isGroup && chatAllowed(user, sessionId, chat))
    .map((chat) => obfuscatePublicChat(user, chat));
}

function listProjectedObservedNewsletterParticipants({ sessionId, channelJid }) {
  const db = openSessionProjectionDb(sessionId);
  const normalizedChannelJid = jid(channelJid);
  if (!normalizedChannelJid || !hasProjectedNewsletterAuthority(db)) return null;
  return projectedNewsletterParticipantsOut(db, normalizedChannelJid);
}

function listRetainedObservedNewsletterParticipants({ sessionId, channelJid }) {
  const normalizedChannelJid = jid(channelJid);
  if (!normalizedChannelJid || !fs.existsSync(sessionDbPath(sessionId))) return null;
  const db = openCachedReadonlyDatabase(sessionDbPath(sessionId));
  const rows = db.prepare(`
    SELECT created_at, payload
    FROM ingest_events
    WHERE event_type = 'newsletter-participants.update'
    ORDER BY COALESCE(created_at, 0) ASC
  `).all();
  if (!rows.length) return null;

  const projectedContacts = listProjectedContactRecords(sessionId);
  const directory = projectedContacts ? buildProjectedContactDirectory(projectedContacts) : { byJid: new Map(), byPhone: new Map() };
  const byJid = directory.byJid || new Map();
  const byPhone = directory.byPhone || new Map();
  const participants = new Map();

  for (const row of rows) {
    const payload = parseJson(row.payload, null);
    const updates = Array.isArray(payload) ? payload : [payload];
    for (const update of updates) {
      const channelId = jid(update?.id);
      const participantJid = jid(update?.user);
      if (!channelId || channelId !== normalizedChannelJid || !participantJid) continue;
      const action = String(update?.action || '').trim().toLowerCase();
      if (['remove', 'unfollow'].includes(action)) {
        participants.delete(participantJid);
        continue;
      }
      const current = participants.get(participantJid) || {};
      participants.set(participantJid, {
        id: participantJid,
        jid: participantJid,
        role: String(update?.new_role || current.role || (action === 'promote' ? 'ADMIN' : 'SUBSCRIBER')).trim().toUpperCase() || null,
        action: action || current.action || null,
        author: jid(update?.author) || current.author || null,
        updatedAt: Number(row.created_at || Date.now()),
      });
    }
  }

  if (!participants.size) return null;
  return [...participants.values()]
    .map((entry) => {
      const participantPhone = phone(entry.jid);
      const resolved = byJid.get(entry.jid) || byPhone.get(participantPhone) || null;
      return {
        id: entry.id,
        jid: entry.jid,
        phone: participantPhone || null,
        name:
          pickIdentityDisplayName(resolved)
          || (participantPhone ? `+${participantPhone}` : null)
          || fallbackDisplayNameForJid(entry.jid),
        profilePicture: resolved?.profilePicture || null,
        profilePicUrl: resolved?.profilePicture || null,
        role: String(entry.role || '').trim().toUpperCase() || null,
        action: pick(entry.action) || 'unknown',
        removed: false,
        updatedAt: Number(entry.updatedAt || Date.now()),
        author: entry.author || null,
      };
    })
    .sort((a, b) => Number(b.updatedAt || 0) - Number(a.updatedAt || 0) || String(a.jid).localeCompare(String(b.jid)));
}

function listProjectedCalls({ sessionId, user, limit = 20, offset = 0, chatId = '' }) {
  const db = openSessionProjectionDb(sessionId);
  if (!hasProjectedCallAuthority(db)) return null;
  const normalizedChatId = jid(chatId);
  const rows = db.prepare(`
    SELECT call_id, chat_id, from_jid, status, is_video, is_group, duration, timestamp
    FROM proj_calls
    ${normalizedChatId ? 'WHERE chat_id = ? OR from_jid = ?' : ''}
    ORDER BY COALESCE(timestamp, 0) DESC, call_id DESC
  `).all(...(normalizedChatId ? [normalizedChatId, normalizedChatId] : []));
  const filtered = rows
    .map((call) => {
      const projectedChat = projectedChatOut(db, getProjectedChatRow(db, call.chat_id)) || {
        id: call.chat_id,
        isGroup: !!call.is_group,
        isNewsletter: false,
      };
      if (!chatAllowed(user, sessionId, projectedChat)) return null;
      return projectedCallOut(db, call, projectedChat);
    })
    .filter(Boolean);
  return {
    calls: filtered.slice(offset, offset + limit),
    hasMore: offset + limit < filtered.length,
    offset,
    limit,
  };
}

function optionValueCandidates(value) {
  const candidates = new Set();
  if (value == null) return [];
  if (Buffer.isBuffer(value)) {
    candidates.add(value.toString('base64'));
    const utf8 = value.toString('utf8').trim();
    if (utf8) candidates.add(utf8);
    return [...candidates];
  }
  const text = String(value || '').trim();
  if (!text) return [];
  candidates.add(text);
  try {
    candidates.add(Buffer.from(text, 'utf8').toString('base64'));
  } catch {}
  try {
    const hash = sha256(Buffer.from(text));
    candidates.add(hash.toString());
    candidates.add(hash.toString('base64'));
    candidates.add(hash.toString('hex'));
  } catch {}
  return [...candidates];
}

function projectedPollOptionLabel(option = null) {
  if (!option || typeof option !== 'object') return '';
  return String(
    option.optionName
    ?? option.name
    ?? option.option
    ?? option.text
    ?? ''
  ).trim();
}

function findProjectedPollOptionLabel(options = [], selectedValue = '') {
  const target = String(selectedValue || '').trim();
  if (!target) return '';
  for (const option of Array.isArray(options) ? options : []) {
    const label = projectedPollOptionLabel(option);
    if (!label) continue;
    const candidates = optionValueCandidates(label);
    if (candidates.includes(target)) return label;
  }
  return '';
}

function pollVoteIdentityKey(vote) {
  if (!vote) return '';
  if (typeof vote === 'string') return String(vote || '').trim().toLowerCase();
  return String(
    jidNormalizedUser(vote?.jid || vote?.id || '')
    || phone(vote?.phone || '')
    || vote?.name
    || ''
  ).trim().toLowerCase();
}

function projectedPollVoterOut(db, chatId, voterJid, meJid = '') {
  const normalized = jidNormalizedUser(voterJid || '');
  if (!normalized) return null;
  if (normalized && meJid && normalized === meJid) {
    return {
      jid: normalized,
      name: 'You',
      phone: phone(normalized) || null,
      profilePicture: null,
      profilePicUrl: null,
    };
  }
  const participant = isJidGroup(chatId)
    ? getProjectedGroupParticipantRow(db, chatId, normalized)
    : null;
  const contact = getProjectedContactRow(
    db,
    participant?.participant_pn_jid
      || participant?.participant_jid
      || participant?.participant_lid
      || participant?.participant_phone
      || normalized
  );
  const resolvedPhone = phone(
    participant?.participant_phone
    || contact?.phone
    || normalized
  ) || null;
  const profilePicture = normalizeWhatsappDirectPath(
    pick(participant?.profile_picture, contact?.profile_picture)
  ) || null;
  return {
    jid: normalized,
    name: projectedParticipantDisplayName(participant, contact)
      || projectedContactDisplayName(contact)
      || (resolvedPhone ? `+${resolvedPhone}` : null)
      || fallbackDisplayNameForJid(normalized)
      || normalized,
    phone: resolvedPhone,
    profilePicture,
    profilePicUrl: profilePicture,
  };
}

function retainedPollVoterOut(state, chatId, voterJid, meJid = '') {
  const normalized = jidNormalizedUser(voterJid || '');
  if (!normalized) return null;
  if (normalized && meJid && normalized === meJid) {
    return {
      jid: normalized,
      name: 'You',
      phone: phone(normalized) || null,
      profilePicture: null,
      profilePicUrl: null,
    };
  }
  const participant = isJidGroup(chatId)
    ? participantOut(state, participantByAlias(state, chatId, normalized))
    : null;
  const contact = contactByAlias(state, normalized)
    || (participant?.lid ? contactByAlias(state, participant.lid) : null)
    || (participant?.phone ? contactByAlias(state, participant.phone) : null)
    || null;
  const directChat = chatByAlias(state, normalized);
  const resolvedPhone = participant?.phone || contact?.phone || phone(normalized) || null;
  const profilePicture = pick(
    participant?.profilePicture,
    participant?.profilePicUrl,
    contact?.profilePicture,
    contact?.profilePicUrl,
    directChat?.profilePicture,
    directChat?.profilePicUrl
  ) || null;
  return {
    jid: normalized,
    name: projectedIdentityNameFromParts({
      displayName: contact?.displayName || participant?.displayName,
      verifiedName: contact?.verifiedName || participant?.verifiedName,
      shortName: contact?.shortName || participant?.shortName,
      pushName: contact?.pushName || participant?.pushName,
      name: contact?.name || participant?.name || directChat?.name,
    }) || (resolvedPhone ? `+${resolvedPhone}` : null) || fallbackDisplayNameForJid(normalized) || normalized,
    phone: resolvedPhone,
    profilePicture,
    profilePicUrl: profilePicture,
  };
}

function getProjectedPollResults({ sessionId, user, chatId, messageId }) {
  const db = openSessionProjectionDb(sessionId);
  if (!hasProjectedMessageUpdateAuthority(db)) return null;
  const raw = getProjectedRawMessageById({ sessionId, user, chatId, messageId });
  if (!raw) return null;

  const poll = pollCreationContent(raw);
  if (!poll) return null;
  if (isPublicMagicUser(user)) return publicPollResultsPlaceholder(messageId);

  const meJid = sessionMeJid(getSessionSummary(openCachedReadonlyDatabase(sessionDbPath(sessionId))));
  const rows = db.prepare(`
    SELECT voter_jid, option_value, timestamp
    FROM proj_poll_vote
    WHERE message_id = ?
    ORDER BY COALESCE(timestamp, 0) ASC, voter_jid ASC, option_value ASC
  `).all(String(messageId || '').trim());

  const results = pollResultsFromVoteRows(db, chatId || raw?.key?.remoteJid, poll, rows, pollUpdateRowsFromRaw(raw, meJid), meJid);

  return {
    pollMessageId: String(messageId || '').trim(),
    question: String(poll?.name || 'Poll'),
    selectableOptionsCount: pollSelectableOptionsCount(poll),
    totalVoters: results.totalVoters,
    options: results.options,
  };
}

function getProjectedEventResponses({ sessionId, user, chatId, messageId }) {
  const db = openSessionProjectionDb(sessionId);
  if (!hasProjectedMessageUpdateAuthority(db)) return null;
  const messageRow = db.prepare(`
    SELECT message_id, chat_id, sender_jid, sender_lid, sender_pn_jid, sender_phone, sender_name, from_me, payload
    FROM proj_messages
    WHERE message_id = ?
    LIMIT 1
  `).get(String(messageId || '').trim());
  if (!messageRow) return null;
  const raw = getProjectedRawMessageById({ sessionId, user, chatId, messageId });
  if (!raw) return null;
  const eventMessage = (normalizeMessageContent(raw?.message) || raw?.message || {}).eventMessage || null;
  if (!eventMessage) return null;
  if (isPublicMagicUser(user)) return publicEventResponsesPlaceholder(messageId);

  const meJid = sessionMeJid(getSessionSummary(openCachedReadonlyDatabase(sessionDbPath(sessionId))));
  const creatorResponder = projectedEventCreatorResponder(db, messageRow, meJid);
  const responseData = projectedEventResponsesForMessage(db, messageRow.chat_id || chatId, messageId, meJid, creatorResponder) || { responses: [], totalResponses: 0 };

  return {
    eventMessageId: String(messageId || '').trim(),
    name: String(eventMessage?.name || 'Event'),
    responses: responseData.responses,
    totalResponses: responseData.totalResponses,
  };
}

function projectedCommunitySubgroups(db, communityJid) {
  return db.prepare(`
    SELECT
      cl.group_jid,
      cl.is_announcement_group,
      g.subject,
      g.description,
      g.announce,
      g.restrict,
      g.member_add_mode,
      g.join_approval_mode,
      g.invite_code,
      g.profile_picture
    FROM proj_community_link cl
    LEFT JOIN proj_group g ON g.group_jid = cl.group_jid
    WHERE cl.community_jid = ?
    ORDER BY cl.is_announcement_group DESC, COALESCE(g.subject, cl.group_jid) COLLATE NOCASE ASC
  `).all(communityJid).map((row) => ({
    id: row.group_jid,
    name: pick(row.subject) || row.group_jid,
    subject: pick(row.subject) || row.group_jid,
    notify: null,
    description: pick(row.description),
    participantCount: 0,
    participantsCount: 0,
    participants: [],
    owner: null,
    ownerPn: null,
    ownerCountryCode: null,
    subjectOwner: null,
    subjectOwnerPn: null,
    subjectTime: null,
    creation: null,
    descOwner: null,
    descOwnerPn: null,
    descId: null,
    descTime: null,
    restrict: row.restrict == null ? false : !!row.restrict,
    announce: row.announce == null ? false : !!row.announce,
    isAnnouncement: !!row.is_announcement_group || !!row.announce,
    memberAddMode: row.member_add_mode == null ? false : !!row.member_add_mode,
    joinApproval: row.join_approval_mode == null ? false : !!row.join_approval_mode,
    joinApprovalMode: row.join_approval_mode == null ? false : !!row.join_approval_mode,
    linkedParent: communityJid,
    isCommunity: false,
    isCommunityAnnounce: !!row.is_announcement_group,
    addressingMode: null,
    ephemeralDuration: 0,
    inviteCode: pick(row.invite_code),
    author: null,
    authorPn: null,
    size: 0,
    profilePicture: pick(row.profile_picture),
    profilePicUrl: pick(row.profile_picture),
    picture: pick(row.profile_picture),
  }));
}

function projectedCommunityOut(db, row) {
  const subgroups = projectedCommunitySubgroups(db, row.community_jid);
  const announcement = subgroups.find((group) => group.isCommunityAnnounce || group.isAnnouncement || group.announce) || null;
  const announcementGroup = announcement?.id || null;
  const communityName = meaningfulName(row.subject, row.chat_display_name, announcement?.subject, announcement?.name)
    || pick(row.subject)
    || pick(row.chat_display_name)
    || pick(announcement?.subject, announcement?.name)
    || row.community_jid;
  return {
    id: row.community_jid,
    name: communityName,
    subject: communityName,
    notify: null,
    description: pick(row.description),
    participantCount: 0,
    participantsCount: 0,
    participants: [],
    owner: null,
    ownerPn: null,
    ownerCountryCode: null,
    subjectOwner: null,
    subjectOwnerPn: null,
    subjectTime: null,
    creation: null,
    descOwner: null,
    descOwnerPn: null,
    descId: null,
    descTime: null,
    restrict: row.restrict == null ? false : !!row.restrict,
    announce: row.announce == null ? false : !!row.announce,
    isAnnouncement: !!row.announce,
    memberAddMode: false,
    joinApproval: false,
    joinApprovalMode: false,
    linkedParent: null,
    isCommunity: true,
    isCommunityAnnounce: false,
    addressingMode: null,
    ephemeralDuration: 0,
    inviteCode: null,
    author: null,
    authorPn: null,
    size: subgroups.length,
    profilePicture: pick(row.profile_picture, row.chat_profile_picture),
    profilePicUrl: pick(row.profile_picture, row.chat_profile_picture),
    picture: pick(row.profile_picture, row.chat_profile_picture),
    subgroups,
    linkedGroups: subgroups,
    groups: subgroups,
    announcementGroup,
    announcementId: announcementGroup,
  };
}

function retainedCommunitySubgroupOut(state, communityJid, chat) {
  const participants = [...(state.participants.get(chat.id) || new Map()).values()];
  const participantCount = participants.length;
  return {
    id: chat.id,
    name: pick(chat.name) || fallbackDisplayNameForJid(chat.id, { group: 'Group' }),
    subject: pick(chat.name) || fallbackDisplayNameForJid(chat.id, { group: 'Group' }),
    notify: null,
    description: pick(chat.description),
    participantCount,
    participantsCount: participantCount,
    participants,
    owner: null,
    ownerPn: null,
    ownerCountryCode: null,
    subjectOwner: null,
    subjectOwnerPn: null,
    subjectTime: null,
    creation: null,
    descOwner: null,
    descOwnerPn: null,
    descId: null,
    descTime: null,
    restrict: !!chat.restrict,
    announce: !!chat.announce || !!chat.isCommunityAnnounce || !!chat.isDefaultSubgroup,
    isAnnouncement: !!chat.announce || !!chat.isCommunityAnnounce || !!chat.isDefaultSubgroup,
    memberAddMode: !!chat.memberAddMode,
    joinApproval: !!chat.joinApprovalMode,
    joinApprovalMode: !!chat.joinApprovalMode,
    linkedParent: communityJid,
    isCommunity: false,
    isCommunityAnnounce: !!chat.isCommunityAnnounce || !!chat.isDefaultSubgroup,
    addressingMode: null,
    ephemeralDuration: 0,
    inviteCode: pick(chat.inviteCode),
    author: null,
    authorPn: null,
    size: participantCount,
    profilePicture: pick(chat.profilePicture),
    profilePicUrl: pick(chat.profilePicture),
    picture: pick(chat.profilePicture),
  };
}

function retainedCommunityOut(state, communityChat, subgroupChats = []) {
  const subgroups = subgroupChats.map((chat) => retainedCommunitySubgroupOut(state, communityChat.id, chat));
  const announcementGroup = subgroups.find((group) => group.isCommunityAnnounce || group.isAnnouncement || group.announce)?.id
    || (communityChat.isDefaultSubgroup ? communityChat.id : null);
  return {
    id: communityChat.id,
    name: pick(communityChat.name) || communityChat.id,
    subject: pick(communityChat.name) || communityChat.id,
    notify: null,
    description: pick(communityChat.description),
    participantCount: 0,
    participantsCount: 0,
    participants: [],
    owner: null,
    ownerPn: null,
    ownerCountryCode: null,
    subjectOwner: null,
    subjectOwnerPn: null,
    subjectTime: null,
    creation: null,
    descOwner: null,
    descOwnerPn: null,
    descId: null,
    descTime: null,
    restrict: !!communityChat.restrict,
    announce: !!communityChat.announce,
    isAnnouncement: !!communityChat.announce,
    memberAddMode: !!communityChat.memberAddMode,
    joinApproval: !!communityChat.joinApprovalMode,
    joinApprovalMode: !!communityChat.joinApprovalMode,
    linkedParent: null,
    isCommunity: true,
    isCommunityAnnounce: false,
    addressingMode: null,
    ephemeralDuration: 0,
    inviteCode: pick(communityChat.inviteCode),
    author: null,
    authorPn: null,
    size: subgroups.length,
    profilePicture: pick(communityChat.profilePicture),
    profilePicUrl: pick(communityChat.profilePicture),
    picture: pick(communityChat.profilePicture),
    subgroups,
    linkedGroups: subgroups,
    groups: subgroups,
    announcementGroup,
    announcementId: announcementGroup,
  };
}

function listRetainedCommunities({ sessionId, user }) {
  const state = stateFromRetainedOrCache(sessionId);
  const chats = [...state.chats.values()].filter((chat) => !!chat?.isGroup);
  const explicitParents = chats
    .filter((chat) => chat.isParentGroup)
    .map((chat) => retainedCommunityOut(
      state,
      chat,
      chats.filter((subgroup) => jid(subgroup.linkedParent) === chat.id)
    ));
  const rows = explicitParents.length
    ? explicitParents
    : chats
      .filter((chat) => chat.isDefaultSubgroup || chat.isCommunityAnnounce)
      .map((chat) => retainedCommunityOut(state, chat, [chat]));
  return filterCommunitiesForAccess({ sessionId, user, communities: rows })
    .sort((a, b) => String(a.name || a.id).localeCompare(String(b.name || b.id)));
}

function listProjectedCommunities({ sessionId, user }) {
  const db = openSessionProjectionDb(sessionId);
  if (!db || !tableHasRows(db, 'proj_community')) return null;
  return db.prepare(`
    SELECT
      c.community_jid,
      c.subject,
      c.description,
      c.announce,
      c.restrict,
      c.profile_picture,
      ch.display_name AS chat_display_name,
      ch.profile_picture AS chat_profile_picture
    FROM proj_community c
    LEFT JOIN proj_chats ch ON ch.chat_id = c.community_jid
    ORDER BY COALESCE(c.subject, c.community_jid) COLLATE NOCASE ASC
  `).all()
    .map((row) => projectedCommunityOut(db, row))
    .map((community) => communityAllowed(user, sessionId, community))
    .filter(Boolean);
}

function getProjectedCommunityInfo({ sessionId, user, communityJid }) {
  const db = openSessionProjectionDb(sessionId);
  if (!db || !tableHasRows(db, 'proj_community')) return null;
  const normalizedCommunityJid = jid(communityJid);
  if (!normalizedCommunityJid) return null;
  const findCommunityRow = db.prepare(`
    SELECT
      c.community_jid,
      c.subject,
      c.description,
      c.announce,
      c.restrict,
      c.profile_picture,
      ch.display_name AS chat_display_name,
      ch.profile_picture AS chat_profile_picture
    FROM proj_community c
    LEFT JOIN proj_chats ch ON ch.chat_id = c.community_jid
    WHERE c.community_jid = ?
    LIMIT 1
  `);
  let row = findCommunityRow.get(normalizedCommunityJid);
  if (!row && tableHasRows(db, 'proj_community_link')) {
    const link = db.prepare(`
      SELECT community_jid
      FROM proj_community_link
      WHERE group_jid = ?
      LIMIT 1
    `).get(normalizedCommunityJid);
    if (link?.community_jid) row = findCommunityRow.get(link.community_jid);
  }
  if (!row) return null;
  const out = projectedCommunityOut(db, row);
  const allowed = communityAllowed(user, sessionId, out);
  if (!allowed) throw new Error('Chat access denied');
  return allowed;
}

function listProjectedChats({ sessionId, user, search = '', type = 'all', limit = 50, offset = 0 }) {
  const db = openSessionProjectionDb(sessionId);
  if (!hasProjectedChatAuthority(db)) return null;
  const q = String(search || '').trim().toLowerCase();
  const listType = normalizeChatListType(type);
  const rows = db.prepare(`
    SELECT
      c.chat_id,
      c.chat_kind,
      c.canonical_jid,
      c.display_name,
      c.phone,
      c.archived,
      c.pinned,
      c.muted,
      c.conversation_ts,
      c.last_message_id,
      c.last_message_ts,
      c.last_message_preview,
      c.unread_count,
      c.profile_picture,
      g.subject AS group_subject,
      g.description AS group_description,
      g.announce AS group_announce,
      g.restrict AS group_restrict,
      g.member_add_mode AS group_member_add_mode,
      g.join_approval_mode AS group_join_approval_mode,
      g.invite_code AS group_invite_code,
      g.profile_picture AS group_profile_picture,
      n.name AS newsletter_name,
      n.description AS newsletter_description,
      n.handle AS newsletter_handle,
      n.invite AS newsletter_invite,
      n.preview AS newsletter_preview,
      n.picture AS newsletter_picture,
      n.subscribers_count AS newsletter_subscribers_count,
      n.admins_count AS newsletter_admins_count,
      n.mute_state AS newsletter_mute_state,
      n.verification AS newsletter_verification
    FROM proj_chats c
    LEFT JOIN proj_group g ON g.group_jid = c.chat_id
    LEFT JOIN proj_newsletters n ON n.newsletter_jid = c.chat_id
    WHERE c.chat_id != 'status@broadcast'
      AND c.chat_id NOT LIKE '%@broadcast'
      AND (
        -- WhatsApp Web parity: a chat is listed when it has at least one
        -- USER-VISIBLE message. Invisible protocol stubs (E2E_ENCRYPTED &
        -- friends) never count — they once inflated the list with hundreds
        -- of nameless "LID <digits>" shells (339 of 751 chats observed).
        EXISTS (
          SELECT 1
          FROM proj_messages pm
          WHERE pm.chat_id = c.chat_id
            AND (
              pm.stub_type IS NULL
              OR pm.stub_type = ''
              OR pm.stub_type NOT IN (
                'E2E_ENCRYPTED', 'E2E_ENCRYPTED_NOW', 'CIPHERTEXT',
                'BIZ_COEX_PRIVACY_TRANSITION', 'BIZ_COEX_PRIVACY_INIT',
                'BIZ_PRIVACY_MODE_TO_FB', 'BIZ_PRIVACY_MODE_INIT_FB'
              )
            )
        )
        -- Server/history-listed chat whose messages have not synced yet.
        OR (
          NOT EXISTS (SELECT 1 FROM proj_messages pm2 WHERE pm2.chat_id = c.chat_id)
          AND COALESCE(c.conversation_ts, 0) > 0
        )
        -- Explicit user signals keep a chat listed.
        OR COALESCE(c.pinned, 0) > 0
        OR COALESCE(c.archived, 0) > 0
        OR c.muted IS NOT NULL
        OR COALESCE(c.unread_count, 0) > 0
        -- Group / channel membership evidence (WhatsApp lists every group
        -- you belong to, even without locally readable messages).
        OR EXISTS (SELECT 1 FROM proj_group g2 WHERE g2.group_jid = c.chat_id)
        OR EXISTS (SELECT 1 FROM proj_newsletters n2 WHERE n2.newsletter_jid = c.chat_id)
      )
    ORDER BY COALESCE(c.pinned, 0) DESC, COALESCE(c.last_message_ts, c.conversation_ts, 0) DESC, c.chat_id ASC
  `).all();
  // ONE batched pass for every per-row lookup (contacts, last messages,
  // community data, labels, participant counts) instead of 5-9 queries per chat.
  const batch = buildChatListBatch(db, rows);
  let filtered = rows
    .map((row) => projectedChatOut(db, row, { includeParticipants: false, batch }))
    .filter(Boolean)
    .filter((chat) => !chat.isNewsletter)
    .filter((chat) => chatHasVisibleActivity(chat))
    .filter((chat) => (
      listType.kind === 'group'
        ? chat.isGroup
        : listType.kind === 'personal'
          ? !chat.isGroup
          : listType.kind === 'archived'
            ? !!chat.archived
            : listType.kind === 'label'
              ? (chat.labelIds || []).includes(listType.labelId)
              : listType.kind === 'favorite'
                ? (chat.labels || []).some(isFavoriteLabel)
            : true
    ))
    .filter((chat) => chatAllowed(user, sessionId, chat))
    .filter((chat) => {
      if (!q) return true;
      return [
        chat.name,
        chat.phone,
        chat.lastMessagePreview,
        chat.id,
        chat.description,
        chat.about,
        chat.verifiedName,
      ].some((value) => String(value || '').toLowerCase().includes(q));
    });
  filtered.sort(compareChatListOrder);
  if (!filtered.length && user?.magicMode && user?.magicResourceId) {
    const scopedChatId = ['url', 'route', 'page'].includes(String(user.magicResourceType || '').trim().toLowerCase())
      ? magicUrlScopeChatId(user.magicResourceId)
      : user.magicResourceId;
    const scopedChat = scopedChatId
      ? getProjectedChatForAccess(db, sessionId, user, scopedChatId, { includeParticipants: false })
      : null;
    if (scopedChat) {
      const matchesType = (
        listType.kind === 'group'
          ? scopedChat.isGroup
          : listType.kind === 'personal'
            ? !scopedChat.isGroup
            : listType.kind === 'archived'
              ? !!scopedChat.archived
              : listType.kind === 'label'
                ? (scopedChat.labelIds || []).includes(listType.labelId)
                : listType.kind === 'favorite'
                  ? (scopedChat.labels || []).some(isFavoriteLabel)
              : true
      );
      const matchesSearch = !q || [
        scopedChat.name,
        scopedChat.phone,
        scopedChat.lastMessagePreview,
        scopedChat.id,
        scopedChat.description,
        scopedChat.about,
        scopedChat.verifiedName,
      ].some((value) => String(value || '').toLowerCase().includes(q));
      if (matchesType && matchesSearch) filtered = [scopedChat];
    }
  }
  return {
    chats: filtered.slice(offset, offset + limit).map((chat) => obfuscatePublicChat(user, chat)),
    hasMore: offset + limit < filtered.length,
    offset,
    limit,
  };
}

function getProjectedChatInfo({ sessionId, user, chatId }) {
  const db = openSessionProjectionDb(sessionId);
  if (!hasProjectedChatAuthority(db)) return null;
  const normalizedChatId = jid(chatId);
  if (!normalizedChatId) return null;
  const out = getProjectedChatForAccess(db, sessionId, user, normalizedChatId);
  if (!out) return null;
  if (!out.isGroup && !out.isNewsletter) {
    return {
      id: out.id,
      name: out.name,
      phone: out.phone,
      verifiedName: out.verifiedName || null,
      displayNameRank: Number(out.displayNameRank || out.display_name_rank || 0) || 0,
      display_name_rank: Number(out.displayNameRank || out.display_name_rank || 0) || 0,
      about: out.about || '',
      isBusiness: !!out.isBusiness,
      profilePicture: out.profilePicture,
      profilePicUrl: out.profilePicUrl,
      isGroup: false,
      isNewsletter: false,
    };
  }
  return {
    id: out.id,
    name: out.name,
    subject: out.name,
    phone: out.phone,
    profilePicture: out.profilePicture,
    profilePicUrl: out.profilePicUrl,
    isGroup: out.isGroup,
    isNewsletter: out.isNewsletter,
    linkedParent: out.linkedParent || null,
    communityId: out.communityId || null,
    communityName: out.communityName || null,
    communityDescription: out.communityDescription || null,
    communityPicture: out.communityPicture || null,
    isCommunity: !!out.isCommunity,
    isCommunityAnnounce: !!out.isCommunityAnnounce,
    isDefaultSubgroup: !!out.isDefaultSubgroup,
    isAnnouncement: !!out.isAnnouncement,
    description: out.description,
    announce: out.announce,
    restrict: out.restrict,
    memberAddMode: out.memberAddMode,
    joinApprovalMode: out.joinApprovalMode,
    inviteCode: out.inviteCode,
    subscribers: out.subscribers || 0,
    subscribersCount: out.subscribersCount || out.subscribers || out.participantCount || 0,
    followers: out.followers || out.subscribersCount || out.subscribers || out.participantCount || 0,
    adminCount: out.adminCount || 0,
    participantCount: out.participantCount,
    participants: out.participants,
    participantsCount: out.participantsCount || out.participantCount,
    participantsObservedCount: out.participantsObservedCount || 0,
    participantsObserved: out.participantsObserved || [],
  };
}

function resolveCursorIndex(rows, cursor) {
  if (cursor == null || cursor === '') return -1;
  const raw = String(cursor).trim();
  if (!raw) return -1;

  const byId = rows.findIndex((item) => item.id === raw);
  if (byId >= 0) return byId;

  const asNumber = Number(raw);
  if (Number.isFinite(asNumber) && asNumber > 0) {
    return rows.findIndex((item) => Number(item.timestamp || 0) < asNumber);
  }

  return -1;
}

// Keyset cursor for projected message pagination. Two formats:
//   * "ts|messageId"  — exact keyset cursor produced by listProjectedMessages
//   * bare value      — legacy: numeric timestamp (exclusive) or message id
const PROJECTED_MESSAGE_COLUMNS = `
  m.message_id,
  m.chat_id,
  m.sender_jid,
  m.sender_lid,
  m.sender_pn_jid,
  m.sender_phone,
  m.sender_name,
  m.type,
  m.text,
  m.caption,
  m.timestamp,
  m.from_me,
  m.ack,
  m.stub_type,
  m.is_deleted,
  m.is_edited,
  m.payload,
  mm.media_kind,
  mm.mime_type,
  mm.file_name,
  mm.direct_path,
  mm.thumbnail
`;

function parseProjectedMessageCursor(cursor) {
  if (cursor == null || cursor === '') return null;
  const raw = String(cursor).trim();
  if (!raw) return null;
  const pipeIndex = raw.indexOf('|');
  if (pipeIndex > 0) {
    const ts = Number(raw.slice(0, pipeIndex));
    const id = raw.slice(pipeIndex + 1).trim();
    if (Number.isFinite(ts) && ts > 0 && id) return { timestamp: ts, messageId: id };
    return null;
  }
  const asNumber = Number(raw);
  if (Number.isFinite(asNumber) && asNumber > 0) return { timestamp: asNumber, messageId: null };
  return { timestamp: null, messageId: raw };
}

function resolveProjectedKeyset(db, chatId, parsedCursor) {
  if (!parsedCursor) return null;
  if (parsedCursor.messageId) {
    try {
      const row = db.prepare('SELECT message_id, timestamp FROM proj_messages WHERE chat_id = ? AND message_id = ? LIMIT 1')
        .get(chatId, parsedCursor.messageId);
      if (row) {
        return { timestamp: Number(row.timestamp || 0) || 0, messageId: String(row.message_id || '') };
      }
    } catch {}
    return null;
  }
  return { timestamp: Number(parsedCursor.timestamp || 0) || 0, messageId: '' };
}

function fetchProjectedMessageWindow(db, chatId, keyset, fetchLimit) {
  const params = [chatId];
  let keysetClause = '';
  if (keyset) {
    keysetClause = 'AND (COALESCE(m.timestamp, 0), m.message_id) < (?, ?)';
    params.push(keyset.timestamp, keyset.messageId || '');
  }
  try {
    return db.prepare(`
      SELECT ${PROJECTED_MESSAGE_COLUMNS}
      FROM proj_messages m
      LEFT JOIN proj_message_media mm ON mm.message_id = m.message_id
      WHERE m.chat_id = ?
      ${keysetClause}
      ORDER BY COALESCE(m.timestamp, 0) DESC, m.message_id DESC
      LIMIT ?
    `).all(...params, fetchLimit) || [];
  } catch {
    return [];
  }
}

// Reactions that target the visible page. Reaction rows always postdate their
// target message, so every reaction on a page message has timestamp >= the
// oldest page message; bounded to the most recent 400 reaction rows.
function collectRecentReactionRows(db, chatId, pageRows) {
  if (!Array.isArray(pageRows) || !pageRows.length) return [];
  let minTs = Infinity;
  for (const row of pageRows) {
    const ts = Number(row.timestamp || 0);
    if (Number.isFinite(ts) && ts < minTs) minTs = ts;
  }
  if (!Number.isFinite(minTs)) return [];
  try {
    return db.prepare(`
      SELECT ${PROJECTED_MESSAGE_COLUMNS}
      FROM proj_messages m
      LEFT JOIN proj_message_media mm ON mm.message_id = m.message_id
      WHERE m.chat_id = ? AND m.type = 'reaction' AND COALESCE(m.timestamp, 0) >= ?
      ORDER BY COALESCE(m.timestamp, 0) DESC, m.message_id DESC
      LIMIT 400
    `).all(chatId, minTs) || [];
  } catch {
    return [];
  }
}

function isMediaLikeMessage(msg) {
  return ['image', 'video', 'video_note', 'audio', 'ptt', 'document', 'sticker'].includes(String(msg?.type || ''));
}

function chatHasVisibleActivity(chat) {
  if (!chat) return false;
  if (chat.lastMessage) return true;
  if (chat.lastMessageId) return true;
  return Number(chat.lastMessageTimestamp || chat.conversationTimestamp || 0) > 0;
}

function chatListSortTimestamp(chat) {
  return Number(chat?.lastMessageTimestamp || chat?.conversationTimestamp || 0) || 0;
}

function compareChatListOrder(a, b) {
  const pinnedDelta = Number(!!b?.pinned) - Number(!!a?.pinned);
  if (pinnedDelta) return pinnedDelta;
  return chatListSortTimestamp(b) - chatListSortTimestamp(a) || String(a?.id || '').localeCompare(String(b?.id || ''));
}

function listSessionLabels({ sessionId }) {
  const db = openSessionProjectionDb(sessionId);
  if (!db || !tableExists(db, 'proj_labels')) return [];
  try {
    const rows = db.prepare(`
      SELECT label_id, name, color, predefined_id, deleted
      FROM proj_labels
      ORDER BY COALESCE(name, label_id) COLLATE NOCASE ASC
    `).all();
    let chatCounts = new Map();
    try {
      if (tableExists(db, 'proj_chat_label_assoc')) {
        for (const row of db.prepare(`
          SELECT label_id, COUNT(DISTINCT chat_id) AS chats
          FROM proj_chat_label_assoc
          GROUP BY label_id
        `).all()) {
          chatCounts.set(String(row.label_id || '').trim(), Number(row.chats || 0) || 0);
        }
      }
    } catch {}
    return rows.map((row) => ({
      id: String(row.label_id || '').trim(),
      name: pick(row.name) || String(row.label_id || '').trim(),
      color: row.color == null ? null : Number(row.color) || 0,
      predefinedId: pick(row.predefined_id) || null,
      deleted: !!Number(row.deleted || 0),
      chatCount: chatCounts.get(String(row.label_id || '').trim()) || 0,
    })).filter((label) => label.id);
  } catch {
    return [];
  }
}

function listProjectedChatLists({ sessionId, user }) {
  const db = openSessionProjectionDb(sessionId);
  if (!hasProjectedChatAuthority(db) || !tableExists(db, 'proj_labels') || !tableExists(db, 'proj_chat_label_assoc')) return null;
  try {
    const labels = db.prepare(`
      SELECT label_id, name, color, predefined_id
      FROM proj_labels
      WHERE COALESCE(deleted, 0) = 0
      ORDER BY COALESCE(name, label_id) COLLATE NOCASE ASC
    `).all().map((row) => ({
      id: String(row.label_id || '').trim(),
      name: pick(row.name) || String(row.label_id || '').trim(),
      color: row.color == null ? null : Number(row.color) || 0,
      predefinedId: pick(row.predefined_id) || null,
      count: 0,
    })).filter((label) => label.id);
    if (!labels.length) return { lists: [], favoriteCount: 0 };
    const byId = new Map(labels.map((label) => [label.id, label]));
    const rows = db.prepare(`
      SELECT DISTINCT a.label_id, a.chat_id
      FROM proj_chat_label_assoc a
      JOIN proj_chats c ON c.chat_id = a.chat_id
      WHERE c.chat_id != 'status@broadcast'
        AND c.chat_id NOT LIKE '%@broadcast'
    `).all();
    for (const row of rows) {
      const label = byId.get(String(row.label_id || '').trim());
      if (!label) continue;
      let chat = null;
      try {
        chat = getProjectedChatForAccess(db, sessionId, user, row.chat_id, { includeParticipants: false });
      } catch {
        chat = null;
      }
      if (!chat || chat.isNewsletter || !chatHasVisibleActivity(chat)) continue;
      label.count += 1;
    }
    return {
      lists: labels,
      favoriteCount: labels.filter(isFavoriteLabel).reduce((total, label) => total + Number(label.count || 0), 0),
    };
  } catch {
    return null;
  }
}

function listChatLists({ sessionId, user }) {
  return listProjectedChatLists({ sessionId, user }) || { lists: [], favoriteCount: 0 };
}

function listChats({ sessionId, user, search = '', type = 'all', limit = 50, offset = 0 }) {
  const projected = listProjectedChats({ sessionId, user, search, type, limit, offset });
  if (projected) return projected;
  const state = stateFromRetainedOrCache(sessionId);
  const q = String(search || '').trim().toLowerCase();
  const listType = normalizeChatListType(type);
  const rows = getOrderedChatIds(state)
    .map((id) => state.chats.get(id))
    .filter(Boolean)
    .filter((chat) => !isBroadcastJid(chat.id))
    .filter((chat) => !chat.isNewsletter)
    .filter((chat) => chatHasVisibleActivity(chat))
    .filter((chat) => (
      listType.kind === 'group'
        ? chat.isGroup
        : listType.kind === 'personal'
          ? !chat.isGroup
          : listType.kind === 'archived'
            ? !!chat.archived
            : listType.kind === 'label'
              ? (chat.labelIds || []).includes(listType.labelId)
              : listType.kind === 'favorite'
                ? (chat.labels || []).some(isFavoriteLabel)
            : true
    ))
    .filter((chat) => chatAllowed(user, sessionId, chat))
    .filter((chat) => {
      if (!q) return true;
      const contact = !chat.isGroup && !chat.isNewsletter ? contactByAlias(state, chat.id) : null;
      return [
        chat.name,
        chat.phone,
        chat.lastMessagePreview,
        chat.id,
        contact?.name,
        contact?.verifiedName,
        contact?.about,
      ].some((value) => String(value || '').toLowerCase().includes(q));
    })
    .sort(compareChatListOrder);
  return { chats: rows.slice(offset, offset + limit).map((chat) => obfuscatePublicChat(user, chatOut(state, chat))), hasMore: offset + limit < rows.length, offset, limit };
}

function listMessages({ sessionId, user, chatId, limit = 50, cursor = null }) {
  const projected = listProjectedMessages({ sessionId, user, chatId, limit, cursor, mediaOnly: false });
  if (projected) return projected;
  const state = stateFromRetainedOrCache(sessionId);
  const chat = chatByAlias(state, chatId);
  if (!chat) return { messages: [], cursor: null };
  if (!chatAllowed(user, sessionId, chat)) throw new Error('Chat access denied');
  const rows = getOrderedChatMessages(state, chat.id)
    .filter((msg) => !isBaileysInfrastructureOnlyMessage(msg?.raw || msg))
    .filter((msg) => String(msg?.type || '') !== 'poll_vote');
  const start = (() => {
    const idx = resolveCursorIndex(rows, cursor);
    return idx >= 0 ? idx : 0;
  })();
  const slice = rows.slice(start, start + limit);
  return {
    messages: obfuscatePublicMessages(user, slice.map((msg) => messageOut(state, msg))),
    cursor: slice.length === limit ? slice[slice.length - 1].timestamp : null,
  };
}

function getMessagesByIds({ sessionId, chatId = null, messageIds = [] }) {
  const projected = getProjectedMessagesByIds({ sessionId, chatId, messageIds });
  if (projected) return projected;
  const state = stateFromRetainedOrCache(sessionId);
  const canonicalChatId = chatId ? chatByAlias(state, chatId)?.id || jid(chatId) : null;
  const wanted = new Set((messageIds || []).map((value) => String(value || '').trim()).filter(Boolean));
  const messages = [...wanted]
    .map((id) => state.messages.get(id))
    .filter(Boolean)
    .filter((msg) => !canonicalChatId || msg.chatId === canonicalChatId)
    .filter((msg) => !isBaileysInfrastructureOnlyMessage(msg?.raw || msg))
    .sort((a, b) => b.timestamp - a.timestamp || b.id.localeCompare(a.id));
  return messages.map((msg) => messageOut(state, msg));
}

function getRawMessageById({ sessionId, user, chatId, messageId }) {
  const projected = getProjectedRawMessageById({ sessionId, user, chatId, messageId });
  if (projected) return projected;
  const state = stateFromRetainedOrCache(sessionId);
  const messageIdText = String(messageId || '').trim();
  const chat = chatId ? chatByAlias(state, chatId) : null;
  const message = state.messages.get(messageIdText) || null;
  if (!message) return null;
  const effectiveChat = chat || state.chats.get(message.chatId) || null;
  if (!effectiveChat) return null;
  if (!chatAllowed(user, sessionId, effectiveChat)) throw new Error('Chat access denied');
  if (chatId && effectiveChat.id !== (chat?.id || jid(chatId))) return null;
  return message.raw || null;
}

function getRawMessageForSocket({ sessionId, key }) {
  const projected = getProjectedRawMessageForSocket({ sessionId, key });
  if (projected) return projected;
  const state = stateFromRetainedOrCache(sessionId);
  const messageId = String(key?.id || '').trim();
  if (!messageId) return null;

  const message = state.messages.get(messageId) || null;
  if (!message) return null;

  const requestedChatId = jid(key?.remoteJid || key?.remoteJidAlt);
  if (!requestedChatId) return message.raw || null;

  const requestedChat = chatByAlias(state, requestedChatId);
  const actualChat = state.chats.get(message.chatId) || null;
  if (!actualChat) return null;
  if (requestedChat && requestedChat.id !== actualChat.id) return null;
  if (!requestedChat && jid(actualChat.id) !== requestedChatId && jid(message.key?.remoteJid) !== requestedChatId) return null;

  return message.raw || null;
}

function listMediaMessages({ sessionId, user, chatId, limit = 30, cursor = null }) {
  const projected = listProjectedMessages({ sessionId, user, chatId, limit, cursor, mediaOnly: true });
  if (projected) return projected;
  const state = stateFromRetainedOrCache(sessionId);
  const chat = chatByAlias(state, chatId);
  if (!chat) return { messages: [], cursor: null, hasMore: false };
  if (!chatAllowed(user, sessionId, chat)) throw new Error('Chat access denied');

  const rows = getOrderedChatMessages(state, chat.id)
    .filter((msg) => isMediaLikeMessage(msg))
  const start = (() => {
    const idx = resolveCursorIndex(rows, cursor);
    return idx >= 0 ? idx : 0;
  })();
  const slice = rows.slice(start, start + limit);
  return {
    messages: obfuscatePublicMessages(user, slice.map((msg) => messageOut(state, msg))),
    cursor: slice.length === limit ? slice[slice.length - 1].timestamp : null,
    hasMore: start + limit < rows.length,
  };
}

function getChatActionAnchor({ sessionId, user, chatId, limit = 6 }) {
  const projected = getProjectedChatActionAnchor({ sessionId, user, chatId, limit });
  if (projected) return projected;
  const state = stateFromRetainedOrCache(sessionId);
  const chat = chatByAlias(state, chatId);
  if (!chat) return [];
  if (!chatAllowed(user, sessionId, chat)) throw new Error('Chat access denied');

  return getOrderedChatMessages(state, chat.id)
    .filter((msg) => {
      if (!msg?.key || !msg.timestamp) return false;
      if (chat.isGroup && !msg.key.fromMe && !msg.key.participant) return false;
      return true;
    })
    .slice(0, Math.max(1, limit))
    .map((msg) => ({
      key: {
        id: msg.key.id,
        remoteJid: msg.key.remoteJid,
        fromMe: !!msg.key.fromMe,
        participant: msg.key.participant || undefined,
      },
      messageTimestamp: Math.floor(Number(msg.timestamp || Date.now()) / 1000),
    }));
}

function listContacts({ sessionId, search = '', limit = 100, offset = 0, contactType = 'saved' }) {
  const projected = listProjectedContacts({ sessionId, search, limit, offset, contactType });
  if (projected) return projected;
  const state = stateFromRetainedOrCache(sessionId);
  const q = String(search || '').trim().toLowerCase();
  const rows = getOrderedContacts(state)
    .map((contact) => ({ contact, canonicalJid: directContactAlias(contact.jid, contact.pnJid, contact.lid, contact.phone) }))
    .filter(({ canonicalJid }) => !!canonicalJid)
    .map(({ contact, canonicalJid }) => ({ ...contact, canonicalJid }))
    .filter((contact) => {
      const saved = !!contact.name;
      if (contactType === 'saved' && !saved) return false;
      if (contactType === 'unknown' && saved) return false;
      if (contactType === 'business' && !contact.isBusiness) return false;
      if (contactType === 'personal' && contact.isBusiness) return false;
      return !q || [contact.name, contact.phone, contact.jid, contact.about].some((value) => String(value || '').toLowerCase().includes(q));
    });
  const contacts = rows.slice(offset, offset + limit).map((contact) => ({
    jid: contact.canonicalJid,
    id: contact.canonicalJid,
    phone: contact.phone,
    pn: contact.phone,
    lid: contact.lid || null,
    name: pickIdentityDisplayName(contact) || (contact.phone ? `+${contact.phone}` : null) || fallbackDisplayNameForJid(contact.canonicalJid),
    shortName: contact.shortName || null,
    verifiedName: contact.verifiedName || null,
    about: contact.about || '',
    profilePicture: contact.profilePicture || null,
    profilePicUrl: contact.profilePicture || null,
    isBusiness: !!contact.isBusiness,
  }));
  return { contacts, hasMore: offset + limit < rows.length, offset, limit };
}

function getChatInfo({ sessionId, user, chatId }) {
  const projectedDb = openSessionProjectionDb(sessionId);
  const projected = getProjectedChatInfo({ sessionId, user, chatId });
  if (projected || hasProjectedChatAuthority(projectedDb)) return projected;
  const state = stateFromRetainedOrCache(sessionId);
  const chat = chatByAlias(state, chatId);
  if (!chat) return null;
  if (!chatAllowed(user, sessionId, chat)) throw new Error('Chat access denied');
  const out = obfuscatePublicChat(user, chatOut(state, chat));
  if (!out.isGroup && !out.isNewsletter) {
    const contact = contactByAlias(state, out.id);
    return {
      id: out.id,
      name: out.name,
      phone: out.phone,
      verifiedName: contact?.verifiedName || null,
      displayNameRank: Number(contact?.displayNameRank || contact?.display_name_rank || 0) || 0,
      display_name_rank: Number(contact?.displayNameRank || contact?.display_name_rank || 0) || 0,
      about: contact?.about || '',
      isBusiness: !!(contact?.isBusiness || out.isBusiness),
      profilePicture: out.profilePicture,
      profilePicUrl: out.profilePicUrl,
      isGroup: false,
      isNewsletter: false,
    };
  }
  return {
    id: out.id,
    name: out.name,
    subject: out.name,
    phone: out.phone,
    profilePicture: out.profilePicture,
    profilePicUrl: out.profilePicUrl,
    isGroup: out.isGroup,
    isNewsletter: out.isNewsletter,
    linkedParent: out.linkedParent || null,
    isCommunity: !!out.isCommunity,
    isCommunityAnnounce: !!out.isCommunityAnnounce,
    isDefaultSubgroup: !!out.isDefaultSubgroup,
    isAnnouncement: !!out.isAnnouncement,
    description: out.description,
    announce: out.announce,
    restrict: out.restrict,
    memberAddMode: out.memberAddMode,
    joinApprovalMode: out.joinApprovalMode,
    inviteCode: out.inviteCode,
    subscribers: out.subscribers || 0,
    subscribersCount: out.subscribersCount || out.subscribers || out.participantCount || 0,
    followers: out.followers || out.subscribersCount || out.subscribers || out.participantCount || 0,
    adminCount: out.adminCount || 0,
    participantCount: out.participantCount,
    participants: out.participants,
    participantsCount: out.participantsCount || out.participantCount,
    participantsObservedCount: out.participantsObservedCount || 0,
    participantsObserved: out.participantsObserved || [],
  };
}

function listGroups({ sessionId, user }) {
  const projected = listProjectedGroups({ sessionId, user });
  const groups = projected || listChats({ sessionId, user, type: 'group', limit: 1000, offset: 0 }).chats;
  return groups.map((chat) => ({
    id: chat.id,
    name: chat.name,
    subject: chat.name,
    description: chat.description,
    announce: chat.announce,
    linkedParent: chat.linkedParent || null,
    isCommunity: !!chat.isCommunity,
    isCommunityAnnounce: !!chat.isCommunityAnnounce,
    isDefaultSubgroup: !!chat.isDefaultSubgroup,
    isAnnouncement: !!chat.isAnnouncement,
    restrict: chat.restrict,
    memberAddMode: chat.memberAddMode,
    joinApprovalMode: chat.joinApprovalMode,
    inviteCode: chat.inviteCode,
    participantCount: chat.participantCount,
    participants: chat.participants,
    profilePicture: chat.profilePicture,
    profilePicUrl: chat.profilePicUrl,
  }));
}

function listNewsletters({ sessionId, user }) {
  const projected = listProjectedNewsletters({ sessionId, user });
  if (projected) return projected;
  const state = stateFromRetainedOrCache(sessionId);
  return getOrderedChatIds(state, true)
    .map((id) => state.chats.get(id))
    .filter(Boolean)
    .filter((chat) => !!chat.isNewsletter)
    .filter((chat) => chatAllowed(user, sessionId, chat))
    .map((chat) => obfuscatePublicChat(user, chatOut(state, chat)));
}

function listCommunities({ sessionId, user }) {
  const projected = listProjectedCommunities({ sessionId, user });
  if (projected) return projected;
  return listRetainedCommunities({ sessionId, user });
}

function getCommunityInfo({ sessionId, user, communityJid }) {
  const projected = getProjectedCommunityInfo({ sessionId, user, communityJid });
  if (projected) return projected;
  const normalizedCommunityJid = jid(communityJid);
  return listRetainedCommunities({ sessionId, user }).find((community) => (
    community.id === normalizedCommunityJid
    || communitySubgroupIds(community).includes(normalizedCommunityJid)
  )) || null;
}

function listCalls({ sessionId, user, limit = 20, offset = 0 }) {
  const projected = listProjectedCalls({ sessionId, user, limit, offset });
  if (projected) return projected;
  const rows = collectCalls(sessionId, Number(offset || 0) + Number(limit || 20));
  const filtered = rows.filter((call) => {
    const chat = { id: call.chatId, isGroup: !!call.isGroup, isNewsletter: false };
    return chatAllowed(user, sessionId, chat);
  });
  return {
    calls: filtered.slice(offset, offset + limit),
    hasMore: offset + limit < filtered.length,
    offset,
    limit,
  };
}

function listCallsForChat({ sessionId, user, chatId, limit = 50 }) {
  const projected = listProjectedCalls({ sessionId, user, limit, offset: 0, chatId });
  if (projected) return { calls: projected.calls.slice(0, limit).map((call) => ({ ...call, id: `call:${call.id}`, chatId: chatId })) };
  const projectedDb = openSessionProjectionDb(sessionId);
  const projectedChatRow = getProjectedChatRow(projectedDb, chatId);
  const projectedChat = projectedChatRow ? projectedChatOut(projectedDb, projectedChatRow) : null;
  let canonicalChatId = projectedChat?.id || null;
  if (projectedChat) {
    if (!chatAllowed(user, sessionId, projectedChat)) throw new Error('Chat access denied');
  } else {
    const state = stateFromRetainedOrCache(sessionId);
    const chat = chatByAlias(state, chatId);
    if (!chat) return { calls: [] };
    if (!chatAllowed(user, sessionId, chat)) throw new Error('Chat access denied');
    canonicalChatId = chat.id;
  }

  const calls = collectCalls(sessionId, Math.max(limit * 8, 100))
    .filter((call) => jid(call.chatId) === jid(canonicalChatId) || jid(call.from) === jid(canonicalChatId))
    .slice(0, limit)
    .map((call) => ({
      ...call,
      id: `call:${call.id}`,
      chatId: canonicalChatId,
    }));

  return { calls };
}

function getPollResults({ sessionId, user, chatId, messageId }) {
  const projected = getProjectedPollResults({ sessionId, user, chatId, messageId });
  if (projected) return projected;
  const state = stateFromRetainedOrCache(sessionId);
  const message = state.messages.get(String(messageId || '').trim()) || null;
  if (!message) return null;

  const chat = chatId
    ? chatByAlias(state, chatId)
    : state.chats.get(message.chatId) || null;
  if (!chat) return null;
  if (!chatAllowed(user, sessionId, chat)) throw new Error('Chat access denied');
  if (chat.id !== message.chatId) return null;

  const poll = pollCreationContent(message.raw);
  if (!poll) return null;
  if (isPublicMagicUser(user)) return publicPollResultsPlaceholder(message.id);

  const meJid = sessionMeJid(getSessionSummary(openCachedReadonlyDatabase(sessionDbPath(sessionId))));
  const aggregateSource = {
    message: message.raw?.message || {},
    pollUpdates: Array.isArray(message.raw?.pollUpdates) ? [...message.raw.pollUpdates] : [],
  };

  for (const voteMessage of getOrderedChatMessages(state, chat.id)) {
    const root = normalizeMessageContent(voteMessage?.raw?.message) || voteMessage?.raw?.message || {};
    const update = root.pollUpdateMessage || null;
    if (!update) continue;
    const targetMessageId = String(update?.pollCreationMessageKey?.id || '').trim();
    if (!targetMessageId || targetMessageId !== message.id) continue;
    const decoded = decodePollUpdate(message.raw, voteMessage.raw, meJid);
    if (!decoded) continue;
    updateMessageWithPollUpdate(aggregateSource, decoded);
  }

  const options = getAggregateVotesInPollMessage(aggregateSource, meJid).map((entry) => ({
    option: entry?.name || 'Unknown',
    votes: (entry?.voters || [])
      .map((value) => retainedPollVoterOut(state, chat.id, value, meJid))
      .filter(Boolean),
    count: Array.isArray(entry?.voters) ? entry.voters.length : 0,
  }));
  const totalVoters = new Set(
    options.flatMap((entry) => entry.votes || []).map(pollVoteIdentityKey).filter(Boolean)
  ).size;

  return {
    pollMessageId: message.id,
    question: String(poll?.name || message.text || 'Poll'),
    selectableOptionsCount: pollSelectableOptionsCount(poll),
    totalVoters,
    options,
  };
}

function getEventResponses({ sessionId, user, chatId, messageId }) {
  const projected = getProjectedEventResponses({ sessionId, user, chatId, messageId });
  if (projected) return projected;
  const state = stateFromRetainedOrCache(sessionId);
  const message = state.messages.get(String(messageId || '').trim()) || null;
  if (!message) return null;

  const chat = chatId
    ? chatByAlias(state, chatId)
    : state.chats.get(message.chatId) || null;
  if (!chat) return null;
  if (!chatAllowed(user, sessionId, chat)) throw new Error('Chat access denied');
  if (chat.id !== message.chatId) return null;

  const eventMessage = (normalizeMessageContent(message.raw?.message) || message.raw?.message || {}).eventMessage || null;
  if (!eventMessage) return null;
  if (isPublicMagicUser(user)) return publicEventResponsesPlaceholder(message.id);

  const meJid = sessionMeJid(getSessionSummary(openCachedReadonlyDatabase(sessionDbPath(sessionId))));
  let grouped = getAggregateResponsesInEventMessage({
    eventResponses: Array.isArray(message.raw?.eventResponses) ? message.raw.eventResponses : [],
  }, meJid).map((entry) => ({
    response: normalizeEventResponseType(entry?.response),
    responders: (entry?.responders || [])
      .map((value) => retainedPollVoterOut(state, chat.id, value, meJid))
      .filter(Boolean),
    count: Array.isArray(entry?.responders) ? entry.responders.length : 0,
  })).filter((entry) => entry.response);
  const creatorResponder = retainedPollVoterOut(state, chat.id, message.sender || message.raw?.key?.participant || message.raw?.key?.participantAlt || message.raw?.key?.remoteJid, meJid);
  grouped = addCreatorGoingResponse({ responses: grouped, totalResponses: 0 }, creatorResponder).responses;
  const totalResponses = new Set(
    grouped.flatMap((entry) => entry.responders || []).map(pollVoteIdentityKey).filter(Boolean)
  ).size;

  return {
    eventMessageId: message.id,
    name: String(eventMessage?.name || message.text || 'Event'),
    responses: grouped,
    totalResponses,
  };
}

function listObservedNewsletterParticipants({ sessionId, channelJid }) {
  const projected = listProjectedObservedNewsletterParticipants({ sessionId, channelJid });
  if (projected) return projected;
  const retained = listRetainedObservedNewsletterParticipants({ sessionId, channelJid });
  if (retained) return retained;
  const normalizedChannelJid = jid(channelJid);
  if (!normalizedChannelJid) return [];

  const state = stateFromRetainedOrCache(sessionId);
  const directory = getContactDirectory(state);
  const byJid = directory.byJid || new Map();
  const byPhone = directory.byPhone || new Map();
  return [...(state.newsletterParticipants.get(normalizedChannelJid)?.values() || [])]
    .map((entry) => {
      const participantPhone = phone(entry.jid);
      const resolved = byJid.get(entry.jid) || byPhone.get(participantPhone) || null;
      return {
        id: entry.id,
        jid: entry.jid,
        phone: participantPhone || null,
        name:
          pickIdentityDisplayName(resolved)
          || (participantPhone ? `+${participantPhone}` : null)
          || fallbackDisplayNameForJid(entry.jid),
        profilePicture: resolved?.profilePicture || null,
        profilePicUrl: resolved?.profilePicture || null,
        role: String(entry.role || '').trim().toUpperCase() || null,
        action: pick(entry.action) || 'unknown',
        removed: false,
        updatedAt: Number(entry.updatedAt || Date.now()),
        author: entry.author || null,
      };
    })
    .sort((a, b) => Number(b.updatedAt || 0) - Number(a.updatedAt || 0) || String(a.jid).localeCompare(String(b.jid)));
}

module.exports = { filterCommunitiesForAccess, forEachMessage, getAllContactsForSession, hasProjectedGroups, listSessionLabels, resolveContactIdentity, getChatActionAnchor, getChatInfo, getCommunityInfo, getContactDirectoryForSession, getEventResponses, getMessagesByIds, getPollResults, getRawMessageById, getRawMessageForSocket, ingestLiveGroupMetadata, listCalls, listCallsForChat, listChatLists, listChats, listCommunities, listContacts, listGroups, listMediaMessages, listMessages, listNewsletters, listObservedNewsletterParticipants, rawPollUpdateToAggregateUpdate, searchMessages };
