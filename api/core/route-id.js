const {
  jidNormalizedUser,
} = require('@whiskeysockets/baileys');

function normalizeResourceId(value) {
  return String(value || '').trim();
}

function normalizeJid(value) {
  const raw = normalizeResourceId(value);
  if (!raw) return '';
  if (!raw.includes('@')) return raw;
  try {
    return jidNormalizedUser(raw) || raw.replace('@c.us', '@s.whatsapp.net');
  } catch {
    return raw.replace('@c.us', '@s.whatsapp.net');
  }
}

function safeChatRoutePart(value) {
  return normalizeResourceId(value).replace(/[^A-Za-z0-9]/g, '');
}

function routeUserPart(value) {
  return normalizeResourceId(value).split('@')[0] || '';
}

function hexEncode(value) {
  return Array.from(String(value || '')).map((ch) => ch.charCodeAt(0).toString(16).padStart(4, '0')).join('');
}

function isCleanChatRouteId(value) {
  const raw = normalizeResourceId(value);
  return raw === 'sstatus' || /^[cgnlpj][A-Za-z0-9]+$/.test(raw);
}

function chatRouteIdFromJid(value) {
  const raw = normalizeResourceId(value);
  if (!raw) return '';
  if (!raw.includes('@') && isCleanChatRouteId(raw)) return raw;
  const normalized = normalizeJid(raw);
  const lower = normalized.toLowerCase();
  if (lower === 'status@broadcast') return 'sstatus';
  const userPart = routeUserPart(normalized);
  if (!userPart) return '';
  if (lower.endsWith('@newsletter')) return `n${safeChatRoutePart(userPart)}`;
  if (lower.endsWith('@g.us')) {
    // Keep the FULL digit sequence of the group id (dashes stripped). The old
    // "segment after last dash" mapping collapsed legacy creator-format JIDs
    // (e.g. 111-222@g.us vs 333-222@g.us) onto the same route id, letting
    // resource ACLs match across two distinct groups.
    const digits = safeChatRoutePart(userPart.replace(/-/g, ''));
    return digits ? `g${digits}` : `j${hexEncode(normalized)}`;
  }
  if (lower.endsWith('@lid')) return `l${safeChatRoutePart(userPart)}`;
  if (lower.endsWith('@s.whatsapp.net')) return `p${safeChatRoutePart(userPart)}`;
  return `j${hexEncode(normalized)}`;
}

function chatRouteIdsMatch(left, right) {
  const a = normalizeResourceId(left);
  const b = normalizeResourceId(right);
  if (!a || !b) return false;
  const normalizedA = normalizeJid(a);
  const normalizedB = normalizeJid(b);
  if (normalizedA === normalizedB) return true;
  const routeA = chatRouteIdFromJid(normalizedA);
  const routeB = chatRouteIdFromJid(normalizedB);
  if (routeA === routeB) return true;
  const bareA = !a.includes('@') ? safeChatRoutePart(a) : '';
  const bareB = !b.includes('@') ? safeChatRoutePart(b) : '';
  return !!((bareA && routeB.slice(1) === bareA) || (bareB && routeA.slice(1) === bareB));
}

module.exports = {
  chatRouteIdFromJid,
  chatRouteIdsMatch,
  normalizeJid,
};
