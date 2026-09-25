const {
  getKeyAuthor,
  isJidGroup,
  isJidNewsletter,
  jidNormalizedUser,
} = require('@whiskeysockets/baileys');
const { identityPhone, normalizeIdentityJid } = require('./identity');

function envNumber(name, fallback, min = 0) {
  const value = Number(process.env[name]);
  if (!Number.isFinite(value)) return fallback;
  return Math.max(min, value);
}

const sendSafetyMinGapMs = envNumber('SEND_SAFETY_MIN_GAP_MS', 900);

const SEND_SAFETY = {
  minGapMs: sendSafetyMinGapMs,
  maxGapMs: Math.max(sendSafetyMinGapMs, envNumber('SEND_SAFETY_MAX_GAP_MS', 1600)),
  sameChatExtraMs: envNumber('SEND_SAFETY_SAME_CHAT_EXTRA_MS', 250),
  mediaExtraMs: envNumber('SEND_SAFETY_MEDIA_EXTRA_MS', 500),
  sessionPerMinute: envNumber('SEND_SAFETY_SESSION_PER_MINUTE', 25, 1),
  sessionPerTenMinutes: envNumber('SEND_SAFETY_SESSION_PER_TEN_MINUTES', 90, 1),
  chatPerMinute: envNumber('SEND_SAFETY_CHAT_PER_MINUTE', 12, 1),
  // ── Anti-block hardening ─────────────────────────────────────────────────
  dailyLimit: envNumber('SEND_SAFETY_DAILY_LIMIT', 1000, 1),
  warmupFirstHourMessages: envNumber('SEND_WARMUP_FIRST_HOUR_MESSAGES', 20, 1),
  warmupFirstDayMessages: envNumber('SEND_WARMUP_FIRST_DAY_MESSAGES', 300, 1),
  failureStreakThreshold: envNumber('SEND_SAFETY_FAILURE_STREAK', 5, 1),
  failureCooldownMs: envNumber('SEND_SAFETY_FAILURE_COOLDOWN_MS', 10 * 60 * 1000, 1000),
  failureWindowMs: envNumber('SEND_SAFETY_FAILURE_WINDOW_MS', 10 * 60 * 1000, 1000),
  presenceSubscribeLimit: envNumber('PRESENCE_SUBSCRIBE_LIMIT', 50, 1),
  bulkRecipientLimit: envNumber('BULK_MAX_RECIPIENTS', 100, 1),
  bulkHardRecipientLimit: envNumber('BULK_HARD_MAX_RECIPIENTS', 500, 1),
  bulkMinDelayMs: envNumber('BULK_MIN_DELAY_MS', 1500, 0),
  bulkDefaultDelayMs: envNumber('BULK_DEFAULT_DELAY_MS', 2500, 0),
};

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function randomInt(min, max) {
  const low = Math.max(0, Math.floor(Number(min) || 0));
  const high = Math.max(low, Math.floor(Number(max) || low));
  return low + Math.floor(Math.random() * (high - low + 1));
}

function bufferSafeJson(value) {
  return JSON.stringify(value, (_key, current) => {
    if (Buffer.isBuffer(current)) {
      return { type: 'Buffer', data: current.toString('base64') };
    }
    return current;
  });
}

function normalizeJid(value) {
  return normalizeIdentityJid(value);
}

function isDirectRecipientJid(value) {
  const raw = String(value || '').trim();
  return !!raw && !raw.endsWith('@g.us') && !raw.endsWith('@newsletter') && !raw.endsWith('@broadcast');
}

function pollCreationMessageFromRaw(rawMessage) {
  const message = rawMessage?.message || {};
  return message.pollCreationMessage || message.pollCreationMessageV2 || message.pollCreationMessageV3 || null;
}

function pollCreationAuthorJid(messageKey, meJid) {
  return jidNormalizedUser(getKeyAuthor(messageKey, jidNormalizedUser(meJid || '')) || '');
}

function eventCreationAuthorJid(messageKey, meJid) {
  return jidNormalizedUser(getKeyAuthor(messageKey, jidNormalizedUser(meJid || '')) || '');
}

function phoneDigits(value) {
  return identityPhone(value) || '';
}

function timestampSeconds(value) {
  const num = Number(value);
  if (Number.isFinite(num) && num > 1e12) return Math.floor(num / 1000);
  if (Number.isFinite(num) && num > 0) return Math.floor(num);
  return Math.floor(Date.now() / 1000);
}

module.exports = {
  SEND_SAFETY,
  bufferSafeJson,
  eventCreationAuthorJid,
  isDirectRecipientJid,
  normalizeJid,
  phoneDigits,
  pollCreationAuthorJid,
  pollCreationMessageFromRaw,
  randomInt,
  sleep,
  timestampSeconds,
};
