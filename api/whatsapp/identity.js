const {
  isJidBroadcast,
  isJidGroup,
  isJidNewsletter,
  isJidStatusBroadcast,
  isLidUser,
  jidDecode,
  jidNormalizedUser,
} = require('@whiskeysockets/baileys');

function normalizeIdentityJid(value) {
  const raw = String(value || '').trim();
  if (!raw) return '';
  if (raw.includes('@')) return jidNormalizedUser(raw);
  return /^\d+$/.test(raw) ? `${raw}@s.whatsapp.net` : raw;
}

function isOpaqueIdentityJid(value) {
  const normalized = normalizeIdentityJid(value);
  return !!(
    normalized
    && (
      isLidUser(normalized)
      || isJidGroup(normalized)
      || isJidNewsletter(normalized)
      || isJidBroadcast(normalized)
      || isJidStatusBroadcast(normalized)
    )
  );
}

function identityPhone(value) {
  const raw = String(value || '').trim();
  if (!raw) return null;
  const normalized = raw.includes('@') ? normalizeIdentityJid(raw) : raw;
  if (isOpaqueIdentityJid(normalized)) return null;
  const decoded = normalized.includes('@') ? jidDecode(normalized) : null;
  const source = String(decoded?.user || raw).replace(/^\+/, '');
  const digits = source.replace(/\D/g, '');
  return digits || null;
}

function isWeakIdentityLabel(value) {
  const text = String(value || '').trim().toLowerCase().replace(/\s+/g, ' ');
  if (!text) return true;
  return ['unknown', 'group', 'member', 'someone', 'somebody', 'other business', 'other bussiness', 'null', 'undefined', '~'].includes(text);
}

const BUSINESS_CATEGORY_LABELS = new Set([
  'apparel & clothing',
  'arts & entertainment',
  'education',
  'shopping & retail',
]);

function isBusinessCategoryIdentityLabel(value) {
  const text = String(value || '').trim().toLowerCase().replace(/\s+/g, ' ');
  return BUSINESS_CATEGORY_LABELS.has(text);
}

function isProfileDescriptionIdentityLabel(value) {
  const text = String(value || '').trim();
  if (!text) return false;
  if (text.length > 80) return true;
  if (/[\r\n]/.test(text)) return true;
  if (/^https?:\/\//i.test(text)) return true;
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text)) return true;
  return false;
}

function isPhoneLikeIdentityLabel(value) {
  const text = String(value || '').trim();
  if (!text) return false;
  if (text.includes('@')) return true;
  const digits = text.replace(/\D/g, '');
  const hasMask = /[\u2022\u00b7\u2219*#xX]|\u2026|\.{2,}/.test(text);
  if (hasMask && digits.length >= 2 && text.replace(/[+\d\s\-().\u2022\u00b7\u2219*#xX\u2026]/g, '') === '') return true;
  if (!/^[+\d\s\-().]+$/.test(text)) return false;
  return digits.length >= 7;
}

function identityNameText(value) {
  const text = String(value || '').trim();
  if (!text || text === '[object Object]') return null;
  if (isWeakIdentityLabel(text)) return null;
  if (text.includes('@')) return null;
  if (isPhoneLikeIdentityLabel(text)) return null;
  return text;
}

function pickIdentityNameText(...values) {
  for (const value of values) {
    const text = identityNameText(value);
    if (text) return text;
  }
  return null;
}

function formatSecondaryIdentityDisplayName(value) {
  const text = identityNameText(value);
  if (!text) return null;
  return text.startsWith('~') ? text.slice(1).trim() : text;
}

function identityRecordPhone(record) {
  if (!record || typeof record !== 'object') return identityPhone(record);
  return identityPhone(record.pn)
    || identityPhone(record.phone)
    || identityPhone(record.phoneNumber)
    || identityPhone(record.pnJid)
    || identityPhone(record.jid)
    || identityPhone(record.id)
    || null;
}

function pickIdentityDisplayName(records = [], { includePhone = false } = {}) {
  const list = (Array.isArray(records) ? records : [records])
    .filter((record) => record && typeof record === 'object');

  for (const record of list) {
    const name = pickIdentityNameText(record.display_name, record.displayName, record.name);
    if (name) return name;
  }
  for (const record of list) {
    const name = pickIdentityNameText(record.verified_name, record.verifiedName);
    if (name) return formatSecondaryIdentityDisplayName(name);
  }
  for (const record of list) {
    const name = pickIdentityNameText(
      record.push_name,
      record.pushName,
      record.short_name,
      record.shortName,
      record.notify_name,
      record.notify
    );
    if (name) return formatSecondaryIdentityDisplayName(name);
  }
  if (includePhone) {
    for (const record of list) {
      const phone = identityRecordPhone(record);
      if (phone) return `+${phone}`;
    }
  }
  return null;
}

function identityFallbackLabel(value, { group = 'Group', newsletter = 'Channel', lid = '', unknown = 'Unknown' } = {}) {
  const normalized = normalizeIdentityJid(value);
  if (!normalized) return unknown;
  if (isJidStatusBroadcast(normalized)) return 'WhatsApp Status';
  if (isJidBroadcast(normalized)) return 'Broadcast';
  if (isJidGroup(normalized)) return group;
  if (isJidNewsletter(normalized)) return newsletter;
  if (isLidUser(normalized)) {
    // WhatsApp Web never surfaces raw LID digits to users — strict-LID
    // entities (server-hidden numbers) render as "Unknown" until a real
    // name/phone arrives via contacts sync, pushname or a LID↔PN mapping.
    // Callers may still override with a context label (e.g. "Participant").
    return lid || unknown;
  }
  const directPhone = identityPhone(normalized);
  if (directPhone) return `+${directPhone}`;
  return unknown;
}

function identityDirectFallbackLabel(value, { unknown = 'Unknown' } = {}) {
  const normalized = normalizeIdentityJid(value);
  if (!normalized) return unknown;
  const directPhone = identityPhone(normalized);
  if (directPhone) return `+${directPhone}`;
  if (isLidUser(normalized)) return unknown;
  return identityFallbackLabel(normalized, { unknown });
}

function identityBusinessProfileLabel(profile) {
  if (!profile || typeof profile !== 'object') return null;
  const candidates = [
    profile.displayName,
    profile.name,
    profile.businessName,
    profile.verifiedName,
  ];
  for (const value of candidates) {
    const text = String(value || '').trim();
    if (!text) continue;
    if (isWeakIdentityLabel(text)) continue;
    if (text.includes('@') && !/^https?:\/\//i.test(text)) continue;
    if (/^\+?\d+$/.test(text)) continue;
    return text;
  }
  return null;
}

module.exports = {
  formatSecondaryIdentityDisplayName,
  identityBusinessProfileLabel,
  identityDirectFallbackLabel,
  identityFallbackLabel,
  identityNameText,
  identityPhone,
  identityRecordPhone,
  isPhoneLikeIdentityLabel,
  isBusinessCategoryIdentityLabel,
  isProfileDescriptionIdentityLabel,
  isWeakIdentityLabel,
  isOpaqueIdentityJid,
  normalizeIdentityJid,
  pickIdentityDisplayName,
  pickIdentityNameText,
};
