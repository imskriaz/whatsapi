// flow-engine-v2
const fs = require('fs');
const path = require('path');
const { randomBytes } = require('crypto');
const Database = require('better-sqlite3');
const QRCode = require('qrcode');
const pino = require('pino');
const {
  aesEncryptGCM,
  aesDecryptGCM,
  areJidsSameUser,
  default: makeWASocket,
  decryptPollVote,
  decryptEventResponse,
  downloadMediaMessage,
  generateMessageIDV2,
  generateWAMessageFromContent,
  useMultiFileAuthState,
  fetchLatestBaileysVersion,
  makeCacheableSignalKeyStore,
  DisconnectReason,
  getAllBinaryNodeChildren,
  getBinaryNodeChild,
  getContentType,
  getKeyAuthor,
  hmacSign,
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
  STORIES_JID,
} = require('@whiskeysockets/baileys');
const { textValue, normalizeWhatsappDirectPath } = require('./text');
const {
  isBusinessCategoryIdentityLabel,
  isPhoneLikeIdentityLabel,
  isProfileDescriptionIdentityLabel,
  isWeakIdentityLabel,
  pickIdentityDisplayName,
  pickIdentityNameText,
} = require('./identity');

const globalDb = require('../core/db');
const { closeCachedReadonlyDatabase, compactSqliteDatabase, configureSqlite } = require('../core/sqlite');
const { buildRuntimeQueueState } = require('./que');
const readModel = require('./read');
const {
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
} = require('./runtime-util');
const { isSendRateLimitDisabled } = require('../core/support');
const { normalizeUserFeatures } = require('../core/user-features');
const urlGuard = require('./url-guard');
const wsManager = require('./socket');
const silentLogger = pino({ level: 'silent' });
const PROCESS_RUNTIME_MAINTENANCE_SESSIONS = new Set();
function envFlag(name, fallback = false) {
  const value = process.env[name];
  if (value == null || value === '') return !!fallback;
  return !['0', 'false', 'no', 'off'].includes(String(value).trim().toLowerCase());
}

function envFlagOverride(name) {
  const value = process.env[name];
  if (value == null || value === '') return null;
  return !['0', 'false', 'no', 'off'].includes(String(value).trim().toLowerCase());
}

const WEBHOOK_TIMEOUT_MS = Math.max(Number(process.env.WEBHOOK_TIMEOUT_MS || 10000) || 10000, 1000);
const AUTOMATION_HTTP_TIMEOUT_MS = Math.max(Number(process.env.AUTOMATION_HTTP_TIMEOUT_MS || 25000) || 25000, 1000);
const AUTOMATION_HTTP_CACHE_MAX_ENTRIES = Math.min(Math.max(Number(process.env.AUTOMATION_HTTP_CACHE_MAX_ENTRIES || 200) || 200, 10), 5000);
const AUTOMATION_HTTP_CACHE_MAX_TTL_MS = Math.min(
  Math.max(Number(process.env.AUTOMATION_HTTP_CACHE_MAX_TTL_MS || 15 * 60 * 1000) || (15 * 60 * 1000), 1000),
  24 * 60 * 60 * 1000,
);
const AUTOMATION_AI_TIMEOUT_MS = Math.max(Number(process.env.AUTOMATION_AI_TIMEOUT_MS || 45000) || 45000, 1000);
const AUTOMATION_AI_DEFAULT_MAX_TOKENS = Math.min(Math.max(Number(process.env.AUTOMATION_AI_MAX_TOKENS || 600) || 600, 16), 4096);
// Flow writes already invalidate this cache event-to-event (automation routes
// call invalidateAutomationFlowCache on every save/toggle), so the TTL is only
// a safety net — 15s avoids re-parsing every flow definition on roughly every
// message (the old 1.5s TTL expired between nearly every inbound event).
const AUTOMATION_FLOW_CACHE_TTL_MS = Math.min(Math.max(Number(process.env.AUTOMATION_FLOW_CACHE_TTL_MS || 15000) || 15000, 250), 60000);
const AUTOMATION_PENDING_FOLLOWUP_DEBOUNCE_MS = Math.min(
  Math.max(Number(process.env.AUTOMATION_PENDING_FOLLOWUP_DEBOUNCE_MS || 60000) || 60000, 1000),
  10 * 60 * 1000,
);
const WEBHOOK_RESPONSE_PREVIEW_MAX = Math.max(Number(process.env.WEBHOOK_RESPONSE_PREVIEW_MAX || 4000) || 4000, 256);
// Webhook dispatch payloads were logged in full (base64 media inside could
// make single rows hundreds of KB). Bound what lands in the payload column;
// truncated rows stay valid JSON with an explicit _truncated marker.
const WEBHOOK_PAYLOAD_PREVIEW_MAX = Math.max(Number(process.env.WEBHOOK_PAYLOAD_PREVIEW_MAX || 2048) || 2048, 256);
const SESSION_RECONNECT_BASE_MS = Math.max(Number(process.env.SESSION_RECONNECT_BASE_MS || 1000) || 1000, 250);
const SESSION_RECONNECT_MAX_MS = Math.max(Number(process.env.SESSION_RECONNECT_MAX_MS || 30000) || 30000, SESSION_RECONNECT_BASE_MS);
const SESSION_RECONNECT_JITTER_MS = Math.max(Number(process.env.SESSION_RECONNECT_JITTER_MS || 750) || 750, 0);
const SESSION_CONNECTION_LOCK_TTL_MS = Math.max(Number(process.env.SESSION_CONNECTION_LOCK_TTL_MS || 120000) || 120000, 30000);
const BAILEYS_CONNECT_TIMEOUT_MS = Math.max(Number(process.env.BAILEYS_CONNECT_TIMEOUT_MS || 20000) || 20000, 5000);
const SESSION_CONNECT_STALE_MS = Math.max(
  Number(process.env.SESSION_CONNECT_STALE_MS || Math.max(BAILEYS_CONNECT_TIMEOUT_MS * 3, 60000)) || Math.max(BAILEYS_CONNECT_TIMEOUT_MS * 3, 60000),
  BAILEYS_CONNECT_TIMEOUT_MS + 5000,
);
// A QR scan interrupted mid-handshake (e.g. 515 stream error before the
// companion_finish IQ completes) leaves creds.json with `me` set but
// `registered: false`. WhatsApp's server answers every reconnect of that
// half-registered state with 428 connectionClosed, producing an infinite
// reconnect loop. After this many consecutive 428s, wipe the incomplete
// credentials and fall back to a fresh QR so pairing can simply be retried.
const HALF_REGISTERED_RESET_THRESHOLD = Math.max(
  Number(process.env.HALF_REGISTERED_RESET_THRESHOLD || 5) || 5,
  1,
);
// WhatsApp commits the companion registration server-side a moment after the
// phone confirms the scan; reconnecting in under a second races that commit.
// Give the server this much breathing room after a new-login 515 restart.
const SESSION_POST_LOGIN_RESTART_DELAY_MS = Math.max(
  Number(process.env.SESSION_POST_LOGIN_RESTART_DELAY_MS || 2000) || 2000,
  150,
);
// Patient, escalating delays between consecutive 428 retries with
// half-registered creds (the server may simply need more time to commit).
const SESSION_HALF_REGISTERED_RETRY_DELAYS_MS = (process.env.SESSION_HALF_REGISTERED_RETRY_DELAYS_MS || '2000,5000,10000,20000,30000')
  .split(',')
  .map((value) => Math.max(Number(String(value).trim()) || 0, 250))
  .filter((value) => value > 0);
function halfRegisteredRetryDelayMs(attempt) {
  const index = Math.max(Number(attempt || 1) - 1, 0);
  if (index < SESSION_HALF_REGISTERED_RETRY_DELAYS_MS.length) {
    return SESSION_HALF_REGISTERED_RETRY_DELAYS_MS[index];
  }
  return SESSION_HALF_REGISTERED_RETRY_DELAYS_MS[SESSION_HALF_REGISTERED_RETRY_DELAYS_MS.length - 1] || 10000;
}
const BAILEYS_KEEPALIVE_INTERVAL_MS = Math.max(Number(process.env.BAILEYS_KEEPALIVE_INTERVAL_MS || 30000) || 30000, 10000);
const AUTOMATION_RUN_LOG_MAX = 50;
const BAILEYS_VERSION_CACHE_MS = Math.max(Number(process.env.BAILEYS_VERSION_CACHE_MS || 60 * 60 * 1000) || (60 * 60 * 1000), 60000);
const BAILEYS_FIRE_INIT_QUERIES = envFlag('BAILEYS_FIRE_INIT_QUERIES', true);
const BAILEYS_SYNC_FULL_HISTORY_OVERRIDE = envFlagOverride('BAILEYS_SYNC_FULL_HISTORY');
const INITIAL_HISTORY_BACKFILL_DELAY_MS = Math.max(Number(process.env.INITIAL_HISTORY_BACKFILL_DELAY_MS || 5000) || 5000, 1000);
const INITIAL_HISTORY_BACKFILL_MIN_INTERVAL_MS = Math.max(Number(process.env.INITIAL_HISTORY_BACKFILL_MIN_INTERVAL_MS || 6 * 60 * 60 * 1000) || (6 * 60 * 60 * 1000), 60000);
const INITIAL_HISTORY_BACKFILL_CHAT_LIMIT = Math.min(Math.max(Number(process.env.INITIAL_HISTORY_BACKFILL_CHAT_LIMIT || 50) || 50, 1), 500);
const INITIAL_HISTORY_BACKFILL_MESSAGE_COUNT = Math.min(Math.max(Number(process.env.INITIAL_HISTORY_BACKFILL_MESSAGE_COUNT || 500) || 500, 1), 500);
const PARTICIPATING_SYNC_ON_CONNECT = envFlag('BAILEYS_SYNC_PARTICIPATING_ON_CONNECT', true);
const PARTICIPATING_SYNC_DELAY_MS = Math.max(Number(process.env.PARTICIPATING_SYNC_DELAY_MS || 1500) || 1500, 250);
const PARTICIPATING_SYNC_MIN_INTERVAL_MS = Math.max(Number(process.env.PARTICIPATING_SYNC_MIN_INTERVAL_MS || 60 * 1000) || (60 * 1000), 5000);
const SESSION_INGEST_RETENTION_MAX_ROWS = Math.max(Number(process.env.SESSION_INGEST_RETENTION_MAX_ROWS || 5000) || 5000, 100);
const SESSION_INGEST_RETENTION_INTERVAL = Math.max(Number(process.env.SESSION_INGEST_RETENTION_INTERVAL || 50) || 50, 1);
const SESSION_NOISY_EVENT_RETENTION_MAX_ROWS = Math.max(Number(process.env.SESSION_NOISY_EVENT_RETENTION_MAX_ROWS || 50) || 50, 5);
let cachedBaileysVersion = null;
let cachedBaileysVersionAt = 0;

async function getCachedBaileysVersion() {
  const now = Date.now();
  if (cachedBaileysVersion && (now - cachedBaileysVersionAt) < BAILEYS_VERSION_CACHE_MS) {
    return cachedBaileysVersion;
  }
  try {
    const result = await fetchLatestBaileysVersion();
    cachedBaileysVersion = Array.isArray(result?.version) ? result.version : null;
    cachedBaileysVersionAt = now;
    return cachedBaileysVersion;
  } catch {
    return cachedBaileysVersion || undefined;
  }
}

function sanitizeSessionIdentityName(value, sessionId = '') {
  const text = String(value || '').trim();
  if (!text) return null;
  const normalizedSessionId = String(sessionId || '').trim();
  if (normalizedSessionId && text === normalizedSessionId) return null;
  if (/^session_[a-z0-9_]+$/i.test(text)) return null;
  return text;
}

function normalizePhoneDigits(value) {
  return String(value || '').replace(/\D/g, '');
}

function shouldShowSessionOnlineStatus(metadata = {}) {
  return !!(metadata && metadata.showOnlineStatus === true);
}

function isPresenceOnlyConnectionUpdate(update = {}) {
  if (!update || typeof update !== 'object') return false;
  const keys = Object.keys(update).filter((key) => update[key] !== undefined);
  return keys.length === 1 && keys[0] === 'isOnline';
}

function trimWebhookPreview(value, maxLength = WEBHOOK_RESPONSE_PREVIEW_MAX) {
  const text = String(value || '');
  if (text.length <= maxLength) return text;
  return `${text.slice(0, Math.max(maxLength - 1, 0))}…`;
}

function boundedWebhookPayloadJson(value, maxLength = WEBHOOK_PAYLOAD_PREVIEW_MAX) {
  let text;
  try {
    text = bufferSafeJson(value);
  } catch {
    text = String(value || '');
  }
  if (text.length <= maxLength) return text;
  try {
    return JSON.stringify({ _truncated: true, bytes: text.length, preview: text.slice(0, maxLength) });
  } catch {
    return text.slice(0, maxLength);
  }
}

function isMissingAppStateKeyError(error) {
  const message = String(error?.message || error || '');
  return /(?:myAppStateKey|App state key).*not present/i.test(message);
}

function isProcessAlive(pid) {
  const numericPid = Number(pid || 0) || 0;
  if (!numericPid) return false;
  if (numericPid === process.pid) return true;
  try {
    process.kill(numericPid, 0);
    return true;
  } catch {
    return false;
  }
}

function normalizeWebhookEventName(value) {
  return String(value || '').trim().toLowerCase();
}

function normalizeWebhookEntries(entries) {
  const normalized = [];
  const seen = new Set();
  for (const entry of Array.isArray(entries) ? entries : []) {
    const url = String(entry?.url || entry || '').trim();
    if (!/^https?:\/\//i.test(url)) continue;
    const dedupeKey = url.toLowerCase();
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    const events = [...new Set((Array.isArray(entry?.events) ? entry.events : ['all'])
      .map(normalizeWebhookEventName)
      .filter(Boolean))];
    normalized.push({
      url,
      events: events.length ? events : ['all'],
    });
  }
  return normalized;
}

function trimAutomationText(value) {
  return textValue(value);
}

// ── Safe user-authored regex evaluation (ReDoS guard) ────────────────────────
// Flow definitions let users author regex patterns that run synchronously on
// the message hot path. Catastrophic patterns (e.g. `(a+)+`) paired with long
// adversarial message text can freeze the event loop for minutes. All user
// patterns therefore go through compileSafeAutomationRegex():
//   * pattern length cap (512 chars)
//   * input length cap (2000 chars) before every .test()
//   * nested-quantifier rejection (star height > 1)
const AUTOMATION_REGEX_PATTERN_LIMIT = 512;
const AUTOMATION_REGEX_INPUT_LIMIT = 2000;

function automationRegexHasNestedQuantifier(source) {
  // Strip escape sequences so \+ \* \( etc. do not confuse the scan.
  const cleaned = String(source).replace(/\\./g, '##');
  const stack = [];
  for (let i = 0; i < cleaned.length; i += 1) {
    const ch = cleaned[i];
    if (ch === '(') {
      stack.push({ hasInnerQuantifier: false });
    } else if (ch === ')') {
      const frame = stack.pop();
      if (!frame) continue;
      const next = cleaned[i + 1];
      const quantified = next === '*' || next === '+' || next === '{' || next === '?';
      if (quantified && frame.hasInnerQuantifier) return true;
      if (stack.length && (frame.hasInnerQuantifier || quantified)) {
        stack[stack.length - 1].hasInnerQuantifier = true;
      }
    } else if (ch === '*' || ch === '+' || ch === '{') {
      if (stack.length) stack[stack.length - 1].hasInnerQuantifier = true;
    }
  }
  return false;
}

function compileSafeAutomationRegex(pattern) {
  const source = trimAutomationText(pattern);
  if (!source) return null;
  if (source.length > AUTOMATION_REGEX_PATTERN_LIMIT) return null;
  if (automationRegexHasNestedQuantifier(source)) return null;
  try {
    return new RegExp(source, 'i');
  } catch {
    return null;
  }
}

function automationRegexTest(pattern, input) {
  const re = compileSafeAutomationRegex(pattern);
  if (!re) return { matched: false, error: 'invalid or unsafe regex pattern' };
  const text = trimAutomationText(input);
  const bounded = text.length > AUTOMATION_REGEX_INPUT_LIMIT ? text.slice(0, AUTOMATION_REGEX_INPUT_LIMIT) : text;
  try {
    return { matched: re.test(bounded) };
  } catch {
    return { matched: false, error: 'regex evaluation failed' };
  }
}

function normalizeAutomationTriggerType(value) {
  const raw = trimAutomationText(value).toLowerCase();
  if (!raw) return '';
  return raw.startsWith('trigger_') ? raw : `trigger_${raw}`;
}

function isStoppedAutomationEdge(edge) {
  if (!edge || typeof edge !== 'object') return false;
  return edge.stopAfter === true
    || edge.stopAfter === 1
    || edge.stopAfter === '1'
    || edge.stop === true
    || edge.stop === 1
    || edge.stop === '1';
}

function normalizeAutomationEdgeBranch(edge) {
  const value = trimAutomationText(edge?.when || edge?.branch || edge?.condition || edge?.outcome).toLowerCase();
  if (['true', 'yes', 'matched', 'pass', 'passed', 'success'].includes(value)) return 'true';
  if (['false', 'no', 'unmatched', 'fail', 'failed', 'stopped'].includes(value)) return 'false';
  if (['always', 'any', 'both'].includes(value)) return 'always';
  return '';
}

function automationEdgeAllowsBranch(edge, sourceNode, outputs = {}) {
  if (!String(sourceNode?.type || '').startsWith('condition_')) return true;
  const branch = normalizeAutomationEdgeBranch(edge) || 'true';
  if (branch === 'always') return true;
  const matched = outputs?.matched === true || outputs?.matched === 1 || outputs?.matched === '1' || String(outputs?.matched).toLowerCase() === 'true';
  return branch === 'true' ? matched : !matched;
}

function automationEdgeAllowsBranchMeta(edgeMeta, sourceNode, outputs = {}) {
  if (!String(sourceNode?.type || '').startsWith('condition_')) return true;
  const branch = edgeMeta?.branch || 'true';
  if (branch === 'always') return true;
  const matched = outputs?.matched === true || outputs?.matched === 1 || outputs?.matched === '1' || String(outputs?.matched).toLowerCase() === 'true';
  return branch === 'true' ? matched : !matched;
}

function automationGraphEdgeMeta(graph, edge) {
  return graph?.edgeMeta?.get(edge) || {
    from: trimAutomationText(edge?.from),
    to: trimAutomationText(edge?.to),
    branch: normalizeAutomationEdgeBranch(edge),
    fieldMap: Array.isArray(edge?.fieldMap) ? edge.fieldMap : [],
    stopAfter: isStoppedAutomationEdge(edge),
    onceKey: trimAutomationText(edge?.onceKey || edge?.once?.key),
    onceTtlMinutes: trimAutomationText(edge?.onceTtlMinutes || edge?.onceTtl || edge?.once?.ttlMinutes),
  };
}

function buildAutomationGraph(definition) {
  const nodes = Array.isArray(definition?.nodes) ? definition.nodes : [];
  const edges = Array.isArray(definition?.edges) ? definition.edges : [];
  const nodeById = new Map();
  const nodeOrder = new Map();
  const outgoingByFrom = new Map();
  const triggerTypes = new Set();
  const triggerNodesByType = new Map();
  const edgeMeta = new WeakMap();
  const edgeOrder = new WeakMap();
  nodes.forEach((node, index) => {
    const id = trimAutomationText(node?.id);
    if (!id) return;
    nodeById.set(id, node);
    nodeOrder.set(id, index);
    if (!outgoingByFrom.has(id)) outgoingByFrom.set(id, []);
    const triggerType = normalizeAutomationNodeTriggerType(node);
    if (triggerType) {
      triggerTypes.add(triggerType);
      if (!triggerNodesByType.has(triggerType)) triggerNodesByType.set(triggerType, []);
      triggerNodesByType.get(triggerType).push(node);
    }
  });
  edges.forEach((edge, index) => {
    const from = trimAutomationText(edge?.from);
    if (!from) return;
    edgeOrder.set(edge, index);
    edgeMeta.set(edge, {
      from,
      to: trimAutomationText(edge?.to),
      branch: normalizeAutomationEdgeBranch(edge),
      fieldMap: Array.isArray(edge?.fieldMap) ? edge.fieldMap : [],
      stopAfter: isStoppedAutomationEdge(edge),
      onceKey: trimAutomationText(edge?.onceKey || edge?.once?.key),
      onceTtlMinutes: trimAutomationText(edge?.onceTtlMinutes || edge?.onceTtl || edge?.once?.ttlMinutes),
    });
    if (!outgoingByFrom.has(from)) outgoingByFrom.set(from, []);
    outgoingByFrom.get(from).push(edge);
  });
  return { nodes, edges, nodeById, nodeOrder, outgoingByFrom, triggerTypes, triggerNodesByType, edgeMeta, edgeOrder };
}

function isAutomationPresencePriorityNode(node) {
  const type = trimAutomationText(node?.type);
  if (type === 'action_presence') return true;
  if (type !== 'action_chat') return false;
  return !!normalizeAutomationPresenceAction(node?.data?.chatAction || node?.data?.value);
}

function sortAutomationOutgoingForExecution(automationGraph, outgoing = []) {
  return [...outgoing].sort((left, right) => {
    const leftMeta = automationGraphEdgeMeta(automationGraph, left);
    const rightMeta = automationGraphEdgeMeta(automationGraph, right);
    const leftNode = automationGraph?.nodeById?.get(leftMeta.to);
    const rightNode = automationGraph?.nodeById?.get(rightMeta.to);
    const explicitOrder = compareAutomationEdgeExecutionOrder(left, right);
    if (explicitOrder) return explicitOrder;
    if (!automationNodeHasPosition(leftNode) && !automationNodeHasPosition(rightNode)) {
      const leftPriority = !leftMeta.stopAfter && isAutomationPresencePriorityNode(leftNode) ? 0 : 1;
      const rightPriority = !rightMeta.stopAfter && isAutomationPresencePriorityNode(rightNode) ? 0 : 1;
      if (leftPriority !== rightPriority) return leftPriority - rightPriority;
    }
    return (automationGraph?.edgeOrder?.get(left) ?? 0) - (automationGraph?.edgeOrder?.get(right) ?? 0);
  });
}

function automationEdgeExecutionOrderValue(edge = {}) {
  const value = Number(edge?.executionOrder ?? edge?.order ?? edge?.sortOrder ?? edge?.execution?.order);
  return Number.isFinite(value) ? value : null;
}

function compareAutomationEdgeExecutionOrder(left, right) {
  const leftOrder = automationEdgeExecutionOrderValue(left);
  const rightOrder = automationEdgeExecutionOrderValue(right);
  if (leftOrder === null && rightOrder === null) return 0;
  if (leftOrder === null) return 1;
  if (rightOrder === null) return -1;
  return leftOrder - rightOrder;
}

function automationNodeCoordinate(node, key) {
  const value = Number(node?.[key] ?? node?.position?.[key] ?? node?.data?.[key]);
  return Number.isFinite(value) ? value : null;
}

function automationNodeHasPosition(node) {
  return automationNodeCoordinate(node, 'x') !== null || automationNodeCoordinate(node, 'y') !== null;
}

function compareAutomationFlowNodePositionOrder(leftNode, rightNode) {
  if (!leftNode || !rightNode) return 0;
  const leftX = automationNodeCoordinate(leftNode, 'x');
  const rightX = automationNodeCoordinate(rightNode, 'x');
  if (leftX !== null || rightX !== null) {
    if (leftX === null) return 1;
    if (rightX === null) return -1;
    if (leftX !== rightX) return leftX - rightX;
  }
  const leftY = automationNodeCoordinate(leftNode, 'y');
  const rightY = automationNodeCoordinate(rightNode, 'y');
  if (leftY !== null || rightY !== null) {
    if (leftY === null) return 1;
    if (rightY === null) return -1;
    if (leftY !== rightY) return leftY - rightY;
  }
  return 0;
}

function compareAutomationFlowNodeOrder(automationGraph, leftNode, rightNode) {
  const positionOrder = compareAutomationFlowNodePositionOrder(leftNode, rightNode);
  if (positionOrder) return positionOrder;
  if (!leftNode || !rightNode) return 0;
  return (automationGraph?.nodeOrder?.get(leftNode.id) ?? 0) - (automationGraph?.nodeOrder?.get(rightNode.id) ?? 0);
}

function compareAutomationPathOrder(leftPath = [], rightPath = []) {
  const length = Math.max(leftPath.length, rightPath.length);
  for (let index = 0; index < length; index += 1) {
    const leftValue = Number.isFinite(Number(leftPath[index])) ? Number(leftPath[index]) : -1;
    const rightValue = Number.isFinite(Number(rightPath[index])) ? Number(rightPath[index]) : -1;
    if (leftValue !== rightValue) return leftValue - rightValue;
  }
  return 0;
}

function compareAutomationQueuedBranchOrder(automationGraph, left, right) {
  if ((left?.depth || 0) !== (right?.depth || 0)) return (left?.depth || 0) - (right?.depth || 0);
  const pathOrder = compareAutomationPathOrder(left?.path || [], right?.path || []);
  if (pathOrder) return pathOrder;
  const leftNode = automationGraph?.nodeById?.get(left?.targetNodeId);
  const rightNode = automationGraph?.nodeById?.get(right?.targetNodeId);
  const nodeOrder = compareAutomationFlowNodeOrder(automationGraph, leftNode, rightNode);
  if (nodeOrder) return nodeOrder;
  return (left?.sequence || 0) - (right?.sequence || 0);
}

const AUTOMATION_OBJECT_TRIGGER_DEFAULTS = {
  trigger_message: 'trigger_incoming_message',
  trigger_chat: 'trigger_chat_upsert',
  trigger_group: 'trigger_group_update',
  trigger_community: 'trigger_community_update',
  trigger_status: 'trigger_status_update',
  trigger_presence: 'trigger_presence_update',
  trigger_newsletter: 'trigger_newsletter_reaction',
  trigger_connectivity: 'trigger_connection_update',
  trigger_label: 'trigger_label_edit',
  trigger_contact: 'trigger_new_contact',
  trigger_admin: 'trigger_lid_mapping',
  trigger_webhook: 'trigger_webhook',
  trigger_wordpress: 'trigger_wordpress',
  trigger_buddypress: 'trigger_buddypress',
  trigger_woocommerce: 'trigger_woocommerce',
};
const AUTOMATION_OBJECT_TRIGGER_TYPES = new Set(Object.keys(AUTOMATION_OBJECT_TRIGGER_DEFAULTS));

function automationTriggerObjectTypeForEventType(eventType) {
  const value = normalizeAutomationTriggerType(eventType);
  if (!value) return '';
  if (AUTOMATION_OBJECT_TRIGGER_TYPES.has(value)) return value;
  if (value === 'trigger_webhook') return 'trigger_webhook';
  if (value.includes('woocommerce')) return 'trigger_woocommerce';
  if (value.includes('buddypress')) return 'trigger_buddypress';
  if (value.includes('wordpress') || value.includes('wp_')) return 'trigger_wordpress';
  if (value.includes('newsletter')) return 'trigger_newsletter';
  if (value.includes('community')) return 'trigger_community';
  if (value.includes('presence')) return 'trigger_presence';
  if (value.includes('group')) return 'trigger_group';
  if (value.includes('contact') || value === 'trigger_new_contact') return 'trigger_contact';
  if (value.includes('label')) return 'trigger_label';
  if (value === 'trigger_message_status' || value.includes('status')) return 'trigger_status';
  if (value.includes('connection') || value.includes('creds')) return 'trigger_connectivity';
  if (value.includes('chat')) return 'trigger_chat';
  if (value.includes('message') || value.includes('poll') || value.includes('event_response') || value === 'trigger_incoming_message') return 'trigger_message';
  return 'trigger_admin';
}

function normalizeAutomationObjectTriggerEventType(objectType, eventType) {
  const objectTriggerType = AUTOMATION_OBJECT_TRIGGER_TYPES.has(objectType) ? objectType : automationTriggerObjectTypeForEventType(objectType);
  const fallback = AUTOMATION_OBJECT_TRIGGER_DEFAULTS[objectTriggerType] || 'trigger_incoming_message';
  const value = normalizeAutomationTriggerType(eventType || fallback);
  return automationTriggerObjectTypeForEventType(value) === objectTriggerType ? value : fallback;
}

function normalizeAutomationNodeTriggerType(node) {
  const type = normalizeAutomationTriggerType(node?.type);
  if (type === 'trigger_event') {
    return normalizeAutomationTriggerType(node?.data?.eventType || node?.data?.value || '');
  }
  if (AUTOMATION_OBJECT_TRIGGER_TYPES.has(type)) {
    return normalizeAutomationObjectTriggerEventType(type, node?.data?.eventType || node?.data?.value);
  }
  return type;
}

function safeAutomationJson(value) {
  try {
    if (typeof value === 'string') {
      const text = value.trim();
      if ((text.startsWith('{') && text.endsWith('}')) || (text.startsWith('[') && text.endsWith(']'))) {
        return JSON.stringify(JSON.parse(text));
      }
    }
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

function parseAutomationJson(value, fallback = null) {
  const text = trimAutomationText(value);
  if (!text) return fallback;
  const tryParse = (candidate) => {
    const raw = trimAutomationText(candidate).replace(/^\uFEFF/, '');
    if (!raw) return undefined;
    const repairs = [
      raw,
      raw.replace(/,\s*([}\]])/g, '$1'),
      raw
        .replace(/,\s*([}\]])/g, '$1')
        .replace(/([{,]\s*)([A-Za-z_$][\w$-]*)\s*:/g, '$1"$2":'),
      raw
        .replace(/,\s*([}\]])/g, '$1')
        .replace(/([{,]\s*)([A-Za-z_$][\w$-]*)\s*:/g, '$1"$2":')
        .replace(/'([^'\\]*(?:\\.[^'\\]*)*)'/g, (_match, inner) => `"${inner.replace(/"/g, '\\"')}"`),
    ];
    for (const repaired of repairs) {
      try { return JSON.parse(repaired); } catch {}
    }
    return undefined;
  };
  try {
    return JSON.parse(text);
  } catch {
    const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (fenced?.[1]) {
      const parsed = tryParse(fenced[1]);
      if (parsed !== undefined) return parsed;
    }
    const firstObject = text.indexOf('{');
    const lastObject = text.lastIndexOf('}');
    const firstArray = text.indexOf('[');
    const lastArray = text.lastIndexOf(']');
    const candidates = [];
    if (firstObject >= 0 && lastObject > firstObject) candidates.push({ index: firstObject, text: text.slice(firstObject, lastObject + 1) });
    if (firstArray >= 0 && lastArray > firstArray) candidates.push({ index: firstArray, text: text.slice(firstArray, lastArray + 1) });
    candidates.sort((a, b) => a.index - b.index);
    for (const candidate of candidates) {
      const parsed = tryParse(candidate.text);
      if (parsed !== undefined) return parsed;
    }
    return fallback;
  }
}

function reviveBufferJson(_key, value) {
  if (value?.type === 'Buffer') {
    if (Array.isArray(value.data)) return Buffer.from(value.data);
    if (typeof value.data === 'string') return Buffer.from(value.data, 'base64');
  }
  return value;
}

function parseStoredJson(value, fallback = null) {
  const text = trimAutomationText(value);
  if (!text) return fallback;
  try {
    return JSON.parse(text, reviveBufferJson);
  } catch {
    return fallback;
  }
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

function normalizeAutomationPhone(value) {
  return String(phoneDigits(value || '') || '').replace(/\D/g, '');
}

function automationParticipantJid(value) {
  if (!value) return '';
  if (typeof value === 'string') return normalizeJid(value);
  return normalizeJid(value.id || value.jid || value.lid || value.phoneNumber || value.pn || value.phone || '');
}

function automationParticipantPhone(value) {
  if (!value) return '';
  if (typeof value === 'string') return normalizeAutomationPhone(value);
  return normalizeAutomationPhone(value.pn || value.phoneNumber || value.phone || value.id || value.jid || value.lid || '');
}

const AUTOMATION_PATH_PARTS_CACHE_LIMIT = 2000;
const automationPathPartsCache = new Map();

function automationPathParts(pathExpr) {
  const normalized = trimAutomationText(pathExpr)
    .replace(/\[['"]([A-Za-z_$][\w$]*|\d+)['"]\]/g, '.$1')
    .replace(/\[([A-Za-z_$][\w$]*|\d+)\]/g, '.$1');
  const cached = automationPathPartsCache.get(normalized);
  if (cached) return cached;
  const parts = normalized.split('.').filter(Boolean);
  if (automationPathPartsCache.size >= AUTOMATION_PATH_PARTS_CACHE_LIMIT) {
    const oldestKey = automationPathPartsCache.keys().next().value;
    if (oldestKey !== undefined) automationPathPartsCache.delete(oldestKey);
  }
  automationPathPartsCache.set(normalized, parts);
  return parts;
}

function automationValueAtPath(source, pathExpr) {
  const parts = automationPathParts(pathExpr);
  let current = source;
  for (const part of parts) {
    if (Array.isArray(current) && /^\d+$/.test(part)) {
      current = current[Number(part)];
    } else if (current && typeof current === 'object' && Object.prototype.hasOwnProperty.call(current, part)) {
      current = current[part];
    } else {
      return undefined;
    }
  }
  return current;
}

function automationSetValueAtPath(target, pathExpr, value) {
  const parts = automationPathParts(pathExpr);
  if (!parts.length) return false;
  let current = target;
  for (let index = 0; index < parts.length - 1; index += 1) {
    const part = parts[index];
    const nextPart = parts[index + 1];
    if (!current[part] || typeof current[part] !== 'object') {
      current[part] = /^\d+$/.test(nextPart) ? [] : {};
    }
    current = current[part];
  }
  current[parts[parts.length - 1]] = value;
  return true;
}


function normalizeAutomationCompareValue(value) {
  return trimAutomationText(value)
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

function automationLogicAliasPath(value) {
  const key = normalizeAutomationCompareValue(value).replace(/_/g, ' ');
  const aliases = {
    'all contact': 'allContacts',
    'all contacts': 'allContacts',
    'all chat': 'allChats',
    'all chats': 'allChats',
    'all group': 'allGroups',
    'all groups': 'allGroups',
    'community group': 'communityGroups',
    'community groups': 'communityGroups',
    'community group jids': 'communityGroups',
    'community groups jids': 'communityGroups',
    'contacts': 'allContacts',
    'saved contact': 'allContacts',
    'saved contacts': 'allContacts',
    'recipient jid': 'recipientJids',
    'recipient jids': 'recipientJids',
    'reciepient jid': 'recipientJids',
    'reciepient jids': 'recipientJids',
    'mention jid': 'mentionedJids',
    'mention jids': 'mentionedJids',
    'mentioned jid': 'mentionedJids',
    'mentioned jids': 'mentionedJids',
    'owner jid': 'ownerJid',
    'owner phone': 'ownerPhone',
    'ai type': 'aiType',
  };
  return aliases[key] || trimAutomationText(value);
}

function automationExactPlaceholderPath(value) {
  const text = trimAutomationText(value);
  const match = text.match(/^\{\s*([^{}]+?)\s*\}$/);
  return match ? trimAutomationText(match[1]) : text;
}

function normalizeAutomationFlowVariableKey(value = '') {
  const key = String(value || '').trim();
  return /^[A-Za-z_][A-Za-z0-9_]*$/.test(key) ? key : '';
}

function normalizeAutomationFlowVariables(settings = {}) {
  const source = settings && typeof settings === 'object' && !Array.isArray(settings) ? settings : {};
  const out = {};
  const add = (key, value) => {
    const safeKey = normalizeAutomationFlowVariableKey(key);
    if (!safeKey || value == null) return;
    if (Object.prototype.hasOwnProperty.call(out, safeKey)) return;
    if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') out[safeKey] = String(value);
  };
  const variables = source.variables;
  if (Array.isArray(variables)) variables.forEach((entry) => add(entry?.key || entry?.name, entry?.value));
  else if (variables && typeof variables === 'object') Object.entries(variables).forEach(([key, value]) => add(key, value));
  Object.entries(source).forEach(([key, value]) => {
    if (key === 'context' || key === 'variables') return;
    add(key, value);
  });
  return out;
}

function parseAutomationListFields(text) {
  return String(text || '')
    .split(/\r?\n|,/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'))
    .map((line) => {
      const idx = line.indexOf('=');
      if (idx >= 0) {
        const label = line.slice(0, idx).trim();
        const path = normalizeAutomationResponsePath(line.slice(idx + 1).trim());
        return path ? { label: label || path, path } : null;
      }
      const path = normalizeAutomationResponsePath(line);
      return path ? { label: path, path } : null;
    })
    .filter(Boolean);
}

function normalizeAutomationResponsePath(value) {
  const exactPath = automationExactPlaceholderPath(value);
  const path = trimAutomationText(exactPath).replace(/\[([A-Za-z_$][\w$]*|\d+)\]/g, '.$1');
  if (!path) return '';
  return path.replace(/^(?:response|item|row)\./i, '');
}

function formatAutomationListValue(value) {
  if (value == null) return '';
  if (typeof value === 'string') return trimAutomationText(value);
  if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint') return String(value);
  return trimAutomationText(safeAutomationJson(value));
}

function collectAutomationListFields(value, prefix = '', out = []) {
  if (!value || typeof value !== 'object') return out;
  for (const [key, item] of Object.entries(value)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (item == null || typeof item === 'string' || typeof item === 'number' || typeof item === 'boolean' || typeof item === 'bigint') {
      out.push({ label: key, path });
    } else if (item && typeof item === 'object' && !Array.isArray(item)) {
      collectAutomationListFields(item, path, out);
    }
  }
  return out;
}

function formatAutomationResponseList(items = [], fields = [], limitValue = 10, rowTemplateValue = '') {
  const rows = Array.isArray(items) ? items : [];
  const parsedLimit = parseInt(limitValue, 10);
  const limit = Number.isFinite(parsedLimit) && parsedLimit > 0 ? Math.min(parsedLimit, 50) : 10;
  const visible = rows.slice(0, limit);
  const normalizedFields = Array.isArray(fields) ? fields : [];
  const rowTemplate = trimAutomationText(rowTemplateValue);
  const lines = visible.map((item, index) => {
    if (rowTemplate) {
      const rendered = interpolateAutomationTemplate(rowTemplate, {
        response: item,
        item,
        row: item,
        index,
        number: index + 1,
      });
      return `${index + 1}. ${formatAutomationListValue(rendered)}`;
    }
    const fieldsToUse = normalizedFields.length ? normalizedFields : collectAutomationListFields(item);
    if (!fieldsToUse.length) {
      return `${index + 1}. ${formatAutomationListValue(item)}`;
    }
    const parts = fieldsToUse
      .map((field) => {
        const path = normalizeAutomationResponsePath(field.path);
        const value = formatAutomationListValue(automationValueAtPath(item, path));
        return value ? `${field.label}: ${value}` : '';
      })
      .filter(Boolean);
    return parts.length ? `${index + 1}. ${parts.join(' | ')}` : `${index + 1}. ${formatAutomationListValue(item)}`;
  });
  const remaining = Math.max(0, rows.length - visible.length);
  return {
    text: lines.join('\n'),
    count: rows.length,
    shown: visible.length,
    remaining,
    limit,
  };
}

function renderAutomationMapTemplate(rawTemplate, itemContext, specialResolver = null) {
  const template = trimAutomationText(rawTemplate);
  if (!template) return itemContext.response;
  const parsedTemplate = parseAutomationJson(template, undefined);
  if (parsedTemplate !== undefined) {
    return resolveAutomationTemplateValue(parsedTemplate, itemContext, specialResolver);
  }
  const rendered = interpolateAutomationTemplate(template, itemContext, specialResolver);
  const parsedRendered = parseAutomationJson(rendered, undefined);
  return parsedRendered !== undefined ? parsedRendered : rendered;
}

function automationLooksLikePath(value) {
  const text = trimAutomationText(value);
  if (!text) return false;
  return /^[A-Za-z_$][A-Za-z0-9_$]*(?:\.(?:[A-Za-z_$][A-Za-z0-9_$]*|\d+))*$/.test(text);
}

function automationContactDirectoryValues(directory) {
  const values = new Set();
  const add = (value) => {
    const text = trimAutomationText(value);
    if (!text) return;
    values.add(text);
    const normalizedJid = normalizeJid(text);
    if (normalizedJid) values.add(normalizedJid);
    const phone = normalizeAutomationPhone(text);
    if (phone) values.add(phone);
  };
  const addContact = (contact = {}) => {
    add(contact.jid);
    add(contact.id);
    add(contact.pnJid);
    add(contact.lid);
    add(contact.lidJid);
    add(contact.phone);
    add(contact.phoneNumber);
    add(contact.pn);
    add(contact.canonicalJid);
  };
  for (const [jidValue, contact] of directory?.byJid?.entries?.() || []) {
    add(jidValue);
    addContact(contact);
  }
  for (const [phoneValue, contact] of directory?.byPhone?.entries?.() || []) {
    add(phoneValue);
    addContact(contact);
  }
  return [...values];
}

function automationEntityIdentifierValues(items) {
  const values = new Set();
  const add = (value) => {
    const text = trimAutomationText(value);
    if (!text) return;
    values.add(text);
    const normalizedJid = normalizeJid(text);
    if (normalizedJid) values.add(normalizedJid);
    const phone = normalizeAutomationPhone(text);
    if (phone) values.add(phone);
  };
  (Array.isArray(items) ? items : []).forEach((item = {}) => {
    add(item.id);
    add(item.jid);
    add(item.chatId);
    add(item.contactId);
    add(item.phone);
    add(item.phoneNumber);
    add(item.pn);
    add(item.pnJid);
    add(item.lid);
    add(item.lidJid);
  });
  return [...values];
}

function automationArrayValue(value) {
  if (Array.isArray(value)) return value;
  if (value == null || value === '') return [];
  if (typeof value === 'string') {
    const text = value.trim();
    if ((text.startsWith('[') && text.endsWith(']')) || (text.startsWith('{') && text.endsWith('}'))) {
      try {
        const parsed = JSON.parse(text);
        return Array.isArray(parsed) ? parsed : [parsed];
      } catch {}
    }
    return parseAutomationCsvList(text);
  }
  return [value];
}

function automationJidListValue(value) {
  const items = automationArrayValue(value)
    .map((item) => {
      if (item && typeof item === 'object') {
        return item.jid || item.chatId || item.id || item.sender || item.participant || '';
      }
      return item;
    })
    .map((item) => {
      const raw = trimAutomationText(item).replace('@c.us', '@s.whatsapp.net');
      if (!raw) return '';
      if (raw.includes('@')) return normalizeJid(raw);
      const digits = normalizeAutomationPhone(raw);
      return digits ? normalizeJid(digits) : normalizeJid(raw);
    })
    .filter(Boolean);
  return [...new Set(items)];
}

function firstAutomationJidList(...values) {
  for (const value of values) {
    const items = automationJidListValue(value);
    if (items.length) return items;
  }
  return [];
}

function automationSendRuntimeOptions(context = {}) {
  const rawSeconds = context.waitSeconds ?? context.waitFromLastSendSeconds ?? context.sendWaitSeconds ?? context.minSendGapSeconds;
  const seconds = Number(rawSeconds);
  if (!Number.isFinite(seconds) || seconds <= 0) return {};
  return { sendWaitMs: Math.min(Math.round(seconds * 1000), 10 * 60 * 1000) };
}

async function runAutomationSendFanout(chatIds, sendOne) {
  const results = [];
  for (const target of chatIds) {
    results.push(await sendOne(target));
  }
  return results;
}

/* Console Logs: every automation-driven send is recorded in the central
 * message log (hub_messages, source='automation') with its WhatsApp message
 * id so delivery receipts join back. Best-effort — never throws. */
function recordAutomationOutbound(sessionId, chatId, sendResult, preview) {
  try {
    const { recordOutboundMessage } = require('../hub/message-log');
    recordOutboundMessage({
      sessionId: sessionId || null,
      chatId,
      messageId: sendResult?.key?.id || null,
      preview: preview || 'Automation message',
      source: 'automation',
      status: 'sent',
    });
  } catch {}
}

function automationContentPreview(content) {
  try {
    const c = content || {};
    const caption = String(c.caption || '').trim();
    const label = c.image ? 'Photo' : c.video ? 'Video' : c.audio ? 'Audio'
      : c.document ? `Document${c.fileName ? ` (${c.fileName})` : ''}` : c.sticker ? 'Sticker'
      : c.poll ? 'Poll' : c.location ? 'Location' : c.contact ? 'Contact'
      : c.contacts ? 'Contacts' : c.event ? 'Event' : c.poll ? 'Poll' : 'Message';
    return caption ? `${label} — ${caption}` : label;
  } catch { return 'Automation message'; }
}

function automationSendOutput(results, chatIds, extra = {}) {
  const sentMessageIds = results.map((item) => item?.key?.id || null);
  return {
    ...extra,
    result: results.length === 1 ? results[0] : results,
    results,
    chatId: chatIds[0] || '',
    chatIds,
    sentCount: results.length,
    sentMessageId: sentMessageIds[0] || null,
    sentMessageIds,
  };
}

function automationSentDetail(kind, chatIds) {
  if (chatIds.length === 1) return `sent ${kind} to ${chatIds[0]}`;
  return `sent ${kind} to ${chatIds.length} chats`;
}

function parseAutomationCsvList(text = '') {
  const source = String(text || '').trim();
  if (!source) return [];
  const items = [];
  let current = '';
  let quoted = false;
  let sawDelimiter = false;
  let sawQuote = false;
  for (let index = 0; index < source.length; index += 1) {
    const char = source[index];
    if (char === '"') {
      if (quoted && source[index + 1] === '"') {
        current += '"';
        index += 1;
      } else {
        quoted = !quoted;
        sawQuote = true;
      }
      continue;
    }
    if (!quoted && (char === ',' || char === '\n' || char === '\r')) {
      sawDelimiter = true;
      const value = current.trim();
      if (value) items.push(value);
      current = '';
      if (char === '\r' && source[index + 1] === '\n') index += 1;
      continue;
    }
    current += char;
  }
  const value = current.trim();
  if (value) items.push(value);
  if (!sawDelimiter && !sawQuote) return [source];
  return items;
}

function automationComparableItems(sourceValue, matchValue, equalFn = automationValuesEqual) {
  const sourceItems = automationArrayValue(sourceValue);
  const matchItems = automationArrayValue(matchValue);
  const comparable = sourceItems.length > 0 && matchItems.length > 0;
  const equalMatched = comparable
    && sourceItems.some((sourceItem) => matchItems.some((matchItem) => equalFn(sourceItem, matchItem)));
  return { sourceItems, matchItems, comparable, equalMatched };
}

function automationValuesEqual(left, right) {
  const leftJid = normalizeJid(left);
  const rightJid = normalizeJid(right);
  if (leftJid && rightJid && leftJid.includes('@') && rightJid.includes('@') && areJidsSameUser(leftJid, rightJid)) return true;
  const leftPhone = normalizeAutomationPhone(left);
  const rightPhone = normalizeAutomationPhone(right);
  if (leftPhone && rightPhone && leftPhone === rightPhone) return true;
  return normalizeAutomationCompareValue(left) === normalizeAutomationCompareValue(right);
}

function automationValueExists(value) {
  if (Array.isArray(value)) return value.length > 0;
  if (value && typeof value === 'object') return Object.keys(value).length > 0;
  return value != null && trimAutomationText(value) !== '';
}

function automationMissingFieldCount(responseJson = null) {
  const missing = responseJson?.missing;
  const countValue = Number(missing?.count);
  if (Number.isFinite(countValue) && countValue > 0) return countValue;
  if (Array.isArray(missing?.fields)) return missing.fields.filter((field) => trimAutomationText(field)).length;
  return 0;
}

function automationNormalizeMissingShape(value = null) {
  if (Array.isArray(value)) {
    const fields = value.map((field) => automationSafeOutputKey(field)).filter(Boolean);
    return { fields, count: fields.length };
  }
  if (typeof value === 'string') {
    const fields = value
      .split(/\r?\n|,/)
      .map((field) => automationSafeOutputKey(field))
      .filter(Boolean);
    return { fields, count: fields.length };
  }
  if (value && typeof value === 'object') {
    const fields = Array.isArray(value.fields)
      ? value.fields.map((field) => automationSafeOutputKey(field)).filter(Boolean)
      : [];
    const countValue = Number(value.count);
    return { fields, count: Number.isFinite(countValue) && countValue >= 0 ? countValue : fields.length };
  }
  return { fields: [], count: 0 };
}

function automationNormalizeAiResponseEnvelope(responseJson = null, context = {}) {
  let response = responseJson;
  if (Array.isArray(response)) {
    response = automationFirstObject(response)
      || { data: response };
  }
  if (!response || typeof response !== 'object') return responseJson;
  response = { ...response };
  const nested = response.responseJson || response.result || response.output || response.answer;
  if (nested && typeof nested === 'object' && !Array.isArray(nested)) {
    response = { ...nested, ...response };
    delete response.responseJson;
    delete response.result;
    delete response.output;
    delete response.answer;
  }
  if (!trimAutomationText(response.route)) response.route = response.intent || response.category || response.action || response.path || '';
  if (!trimAutomationText(response.type)) response.type = response.aiType || response.intent || response.category || response.kind || '';
  if (!trimAutomationText(response.reply)) response.reply = response.message || response.text || response.response || response.answerText || '';
  if (!response.data || typeof response.data !== 'object' || Array.isArray(response.data)) {
    const data = {};
    ['bloodGroup', 'location', 'required_date', 'requiredDate', 'date', 'phone', 'name', 'service', 'subject'].forEach((key) => {
      if (response[key] != null && trimAutomationText(response[key]) !== '') data[key] = response[key];
    });
    response.data = data;
  }
  response.missing = automationNormalizeMissingShape(response.missing ?? response.missingFields ?? response.requiredMissing);
  const pendingData = context.pendingData && typeof context.pendingData === 'object' && !Array.isArray(context.pendingData)
    ? context.pendingData
    : {};
  if (Object.keys(pendingData).length) response.data = { ...pendingData, ...response.data };
  return response;
}

function automationPlainTextAiFallbackResponse(aiText = '', context = {}) {
  const reply = trimAutomationText(aiText);
  if (!reply) return null;
  const pendingType = trimAutomationText(context.pendingType || context.pendingContext?.type || context.pendingContext?.responseJson?.type);
  return {
    route: pendingType ? 'ask_followup' : 'general_reply',
    type: pendingType || 'general_reply',
    data: {},
    missing: { fields: [], count: 0 },
    reply,
    aiJsonFallback: true,
  };
}

function normalizeAutomationBloodGroup(value = '') {
  const text = trimAutomationText(value)
    .replace(/\+\s*ve\b/ig, '+')
    .replace(/-\s*ve\b/ig, '-')
    .replace(/\bpositive\b/ig, '+')
    .replace(/\bpos\b/ig, '+')
    .replace(/\bnegative\b/ig, '-')
    .replace(/\bneg\b/ig, '-')
    .toUpperCase();
  const match = text.match(/\b(AB|A|B|O)\s*([+-])(?=\s|$|[,.!?;:])/);
  if (!match) return '';
  const group = match[1];
  return `${group} ${match[2] === '+' ? 'Positive' : 'Negative'}`;
}

function firstAutomationBloodGroup(...values) {
  for (const value of values) {
    const normalized = normalizeAutomationBloodGroup(value);
    if (normalized) return normalized;
  }
  return '';
}

function automationBloodFollowupReply(fields = []) {
  const normalized = (Array.isArray(fields) ? fields : []).map((field) => trimAutomationText(field)).filter(Boolean);
  if (!normalized.length) return '';
  const labels = normalized.map((field) => {
    if (field === 'bloodGroup') return 'blood group';
    if (field === 'required_date') return 'needed date';
    return field.replace(/_/g, ' ');
  });
  if (labels.length === 1) return `Please share the ${labels[0]}.`;
  if (labels.length === 2) return `Please share the ${labels[0]} and ${labels[1]}.`;
  return `Please share the ${labels.slice(0, -1).join(', ')}, and ${labels[labels.length - 1]}.`;
}

function automationProfessionalOrgType(sourceText = '') {
  const text = trimAutomationText(sourceText).toLowerCase();
  if (!text) return '';
  if (/\b(?:apply|application|scholarship|admission|program)\b/.test(text)) return 'application_request';
  if (/\b(?:event|program|seminar|workshop|reunion|meetup)\b/.test(text)) return 'event_request';
  if (/\b(?:post|publish|share)\b.*\b(?:job|opening|vacancy|circular)\b/.test(text) || /\b(?:hiring|opening|vacancy|circular)\b/.test(text)) return 'job_posting';
  if (/\b(?:job|jobs|career|careers|internship|internships)\b/.test(text)) return 'job_search';
  if (/\b(?:submit|send|upload)\b.*\b(?:cv|resume)\b/.test(text)) return 'cv_submission';
  if (/\b(?:review|improve|suggest|suggestion|feedback)\b.*\b(?:cv|resume)\b/.test(text) || /\b(?:cv|resume)\b.*\b(?:review|improve|suggest|suggestion|feedback)\b/.test(text)) return 'cv_suggestion';
  if (/\b(?:membership|member|renewal|renew|register|registration)\b/.test(text) || /member\s*korte|ki documents lagbe/.test(text)) return 'membership_help';
  if (/\b(?:association|committee|alumni)\b/.test(text)) return 'association_help';
  if (/\b(?:helpdesk|support|login|portal|not working|issue|problem|ticket)\b/.test(text)) return 'helpdesk';
  return '';
}

function automationServiceSlug(type = '') {
  return trimAutomationText(type).replace(/_request$|_help$|_submission$|_suggestion$/g, '').replace(/_/g, '-');
}

function automationLooksLikeDonorOffer(sourceText = '') {
  const text = trimAutomationText(sourceText).toLowerCase();
  if (!/\b(?:donate|donor|available)\b/.test(text)) return false;
  return /\b(?:i|we)\b.*\b(?:can|could|will|am|are|ready|available)\b.*\b(?:donate|donor|available)\b/.test(text)
    || /\b(?:can|could|will|ready|available)\b.*\b(?:donate|donor)\b/.test(text);
}

function automationLooksLikeSpam(sourceText = '') {
  const text = trimAutomationText(sourceText).toLowerCase();
  return /\b(?:earn money fast|crypto signal|lottery|prize|free gift|claim now|click link|join now)\b/.test(text);
}

function automationFallbackLocationFromText(sourceText = '') {
  const cleaned = trimAutomationText(sourceText)
    .replace(/\b\d{1,2}(?:st|nd|rd|th)?[\s,./-]*(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)(?:[\s,./-]*\d{2,4})?\b/ig, '')
    .replace(/\b(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s*\d{1,2}(?:st|nd|rd|th)?(?:[\s,./-]*\d{2,4})?\b/ig, '')
    .replace(/\b\d{1,2}[./-]\d{1,2}(?:[./-]\d{2,4})?\b/g, '')
    .replace(/\b(?:location|loc|area|place|address)\s*[:=-]\s*/ig, ' ')
    .replace(/\b(?:sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b/ig, '')
    .replace(/\b(?:today|tomorrow|tomorow|tommorow|tmrw|tonight|morning|evening|night|urgent|urgently)\b/ig, '')
    .replace(/\b(?:AB|A|B|O)\s*(?:positive|negative|pos|neg|\+\s*ve|-+\s*ve|[+-])(?=\s|$|[,.!?;:])/ig, '')
    .replace(/(?:^|\s)(?:\+\s*ve|-+\s*ve)(?=\s|$|[,.!?;:])/ig, ' ')
    .replace(/\b(?:need|needed|required|dated|blood|donor|please|pls|bhai|vai|ভাই|lagbe|support|help|request|find|provide|list|available|availability|can|could|would|will|you|your|i|me|my|we|our|a|an|the|with)\b/ig, '')
    .replace(/\b(?:blood\s*)?group\b/ig, '')
    .replace(/\b(?:and|for|at|in|on)\b/ig, '')
    .replace(/[,.!?;:]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const meaningfulTokens = cleaned.match(/[\p{L}\p{N}]+/gu) || [];
  return meaningfulTokens.length ? cleaned : '';
}

function automationRelativeDateFromText(sourceText = '') {
  const text = trimAutomationText(sourceText);
  const namedDate = text.match(/\b\d{1,2}(?:st|nd|rd|th)?[\s,./-]*(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)(?:[\s,./-]*\d{2,4})?\b/i)
    || text.match(/\b(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s*\d{1,2}(?:st|nd|rd|th)?(?:[\s,./-]*\d{2,4})?\b/i);
  if (namedDate) return namedDate[0];
  const numericDate = text.match(/\b\d{1,2}[./-]\d{1,2}(?:[./-]\d{2,4})?\b/);
  if (numericDate) return numericDate[0];
  if (/\btoday\b/i.test(text)) return 'today';
  if (/\b(?:tomorrow|tomorow|tommorow|tmrw)\b/i.test(text)) return 'tomorrow';
  if (/\btonight\b/i.test(text)) return 'tonight';
  const dayName = text.match(/\b(?:sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b/i);
  if (dayName) return dayName[0];
  return '';
}

function automationNormalizeFollowupDateValue(value = '') {
  const text = trimAutomationText(value);
  if (/\b(?:tomorow|tommorow|tmrw)\b/i.test(text)) return 'tomorrow';
  if (/^(?:today|tomorrow|tonight|sunday|monday|tuesday|wednesday|thursday|friday|saturday)$/i.test(text)) return text;
  const explicit = automationRelativeDateFromText(text);
  if (explicit) return explicit;
  return text;
}

function automationCleanFollowupLocation(value = '') {
  return automationFallbackLocationFromText(value);
}

function automationFollowupFieldKind(field = '') {
  const normalized = trimAutomationText(field).toLowerCase().replace(/[\s.-]+/g, '_');
  if (/^(?:required_)?date$|day|time|when/.test(normalized)) return 'date';
  if (/location|area|place|address|city|district|where/.test(normalized)) return 'location';
  if (/blood_?group|group/.test(normalized)) return 'bloodGroup';
  return '';
}

function automationObjectFirstText(source = {}, keys = []) {
  if (!source || typeof source !== 'object' || Array.isArray(source)) return '';
  for (const key of keys) {
    const value = trimAutomationText(source[key]);
    if (value) return value;
  }
  return '';
}

function automationKnownFollowupFieldValue(field = '', data = {}, pendingData = {}, sourceText = '') {
  const key = trimAutomationText(field);
  const kind = automationFollowupFieldKind(key);
  if (!kind) return automationObjectFirstText(data, [key]) || automationObjectFirstText(pendingData, [key]);
  if (kind === 'bloodGroup') return firstAutomationBloodGroup(data.bloodGroup, data.group, pendingData.bloodGroup, pendingData.group, sourceText);
  if (kind === 'date') {
    return automationNormalizeFollowupDateValue(automationObjectFirstText(data, [key, 'required_date', 'requiredDate', 'date', 'when', 'day', 'time']))
      || automationNormalizeFollowupDateValue(automationObjectFirstText(pendingData, [key, 'required_date', 'requiredDate', 'date', 'when', 'day', 'time']))
      || automationRelativeDateFromText(sourceText);
  }
  if (kind === 'location') {
    const explicit = automationObjectFirstText(data, [key, 'location', 'area', 'city', 'place', 'address', 'hospital', 'facility'])
      || automationObjectFirstText(pendingData, [key, 'location', 'area', 'city', 'place', 'address', 'hospital', 'facility']);
    return explicit ? automationCleanFollowupLocation(explicit) : automationFallbackLocationFromText(sourceText);
  }
  return '';
}

function automationRepairFollowupDataFromContext(data = {}, fields = [], context = {}) {
  const pendingData = context.pendingData && typeof context.pendingData === 'object' && !Array.isArray(context.pendingData)
    ? context.pendingData
    : {};
  const sourceText = trimAutomationText(context.text || context.caption || context.message || context.body);
  const repaired = { ...(data && typeof data === 'object' && !Array.isArray(data) ? data : {}) };
  for (const field of Array.isArray(fields) ? fields : []) {
    const key = trimAutomationText(field);
    if (!key || trimAutomationText(repaired[key])) continue;
    const value = automationKnownFollowupFieldValue(key, repaired, pendingData, sourceText);
    if (value) repaired[key] = value;
  }
  return repaired;
}

function automationBloodReplyMentionsNonMissingField(reply = '', missingFields = []) {
  const text = trimAutomationText(reply).toLowerCase();
  if (!text) return false;
  const missing = new Set((Array.isArray(missingFields) ? missingFields : []).map((field) => trimAutomationText(field)));
  const asksLocation = /\b(?:location|area|place|address|where)\b/i.test(text);
  const asksDate = /\b(?:date|day|time|when|required date|needed date|donation date)\b/i.test(text);
  const asksGroup = /\b(?:blood group|group)\b/i.test(text);
  return (asksLocation && !missing.has('location'))
    || (asksDate && !missing.has('required_date'))
    || (asksGroup && !missing.has('bloodGroup'));
}

function automationBloodReplyAsksForMissingInfo(reply = '') {
  return /\b(?:please|provide|share|could you|can you|need)\b.*\b(?:blood group|group|location|area|place|address|date|day|time|when)\b/i.test(trimAutomationText(reply));
}

function normalizeAutomationProfessionalAiResponse(responseJson = null, context = {}) {
  const sourceText = trimAutomationText(context.text || context.caption || context.message || context.body);
  const response = responseJson && typeof responseJson === 'object' && !Array.isArray(responseJson)
    ? responseJson
    : {};
  if (!sourceText && response === responseJson) return responseJson;

  if (automationLooksLikeSpam(sourceText)) {
    response.route = 'spam';
    response.type = 'spam';
    response.service = null;
    response.data = response.data && typeof response.data === 'object' && !Array.isArray(response.data) ? response.data : {};
    response.missing = { fields: [], count: 0 };
    response.reply = '';
    return response;
  }

  if (automationLooksLikeDonorOffer(sourceText)) {
    response.route = 'organisation_service';
    response.type = 'donor_offer';
    response.service = 'blood-donor-offer';
    response.data = response.data && typeof response.data === 'object' && !Array.isArray(response.data) ? response.data : {};
    const bloodGroup = firstAutomationBloodGroup(response.data.bloodGroup, response.bloodGroup, sourceText);
    if (bloodGroup) response.data.bloodGroup = bloodGroup;
    response.missing = { fields: [], count: 0 };
    if (!trimAutomationText(response.reply)) response.reply = 'Thanks for offering to donate. I will route this to the donor coordination team.';
    return response;
  }

  const orgType = automationProfessionalOrgType(sourceText);
  const invalidRoute = response.route && !['blood_search', 'ask_followup', 'organisation_service', 'general_reply', 'spam'].includes(trimAutomationText(response.route));
  const currentlyGeneric = !trimAutomationText(response.route) || trimAutomationText(response.route) === 'general_reply' || invalidRoute;
  const sourceHasBloodIntent = /\bblood|donor\b/i.test(sourceText) || !!firstAutomationBloodGroup(sourceText);
  if (orgType && (currentlyGeneric || (!sourceHasBloodIntent && (trimAutomationText(response.route) === 'ask_followup' || trimAutomationText(response.type) !== orgType)))) {
    response.route = 'organisation_service';
    response.type = orgType;
    response.contextAction = 'new_topic';
    response.service = trimAutomationText(response.service) || automationServiceSlug(orgType);
    response.data = response.data && typeof response.data === 'object' && !Array.isArray(response.data) ? response.data : {};
    response.missing = { fields: [], count: 0 };
    if (!trimAutomationText(response.reply)) response.reply = 'Thanks. I will route this to the right team.';
  }
  return response;
}

function normalizeAutomationBloodAiResponse(responseJson = null, context = {}) {
  if (!responseJson || typeof responseJson !== 'object' || Array.isArray(responseJson)) return responseJson;
  if (trimAutomationText(responseJson.route) === 'organisation_service') return responseJson;
  const data = responseJson.data && typeof responseJson.data === 'object' && !Array.isArray(responseJson.data)
    ? { ...responseJson.data }
    : {};
  const pendingData = context.pendingData && typeof context.pendingData === 'object' && !Array.isArray(context.pendingData)
    ? context.pendingData
    : {};
  const sourceText = trimAutomationText(context.text || context.caption || context.message || context.body);
  const pendingType = trimAutomationText(context.pendingType || context.pendingContext?.type || context.pendingContext?.responseJson?.type);
  if (automationLooksLikeDonorOffer(sourceText)) return responseJson;
  const bloodGroup = firstAutomationBloodGroup(
    data.bloodGroup,
    responseJson.bloodGroup,
    pendingData.bloodGroup,
    pendingData.group,
    sourceText,
    context.pendingText,
  );
  const explicitBloodIntent = /\bblood\b/i.test(sourceText)
    || !!bloodGroup
    || trimAutomationText(responseJson.type || responseJson.aiType) === 'blood_request'
    || trimAutomationText(responseJson.route) === 'blood_search'
    || pendingType === 'blood_request';
  if (!explicitBloodIntent) return responseJson;

  if (bloodGroup) data.bloodGroup = bloodGroup;
  Object.assign(data, automationRepairFollowupDataFromContext(data, ['bloodGroup', 'location', 'required_date'], {
    ...context,
    pendingData,
    text: sourceText,
  }));
  if (trimAutomationText(data.location)) data.location = automationCleanFollowupLocation(data.location);
  if (trimAutomationText(data.required_date)) data.required_date = automationNormalizeFollowupDateValue(data.required_date);

  responseJson.type = 'blood_request';
  responseJson.data = data;
  delete responseJson.bloodGroup;

  const missingFields = [];
  if (!trimAutomationText(data.bloodGroup)) missingFields.push('bloodGroup');
  if (!trimAutomationText(data.location)) missingFields.push('location');
  if (!trimAutomationText(data.required_date)) missingFields.push('required_date');
  responseJson.missing = { fields: missingFields, count: missingFields.length };
  if (missingFields.length) {
    responseJson.route = 'ask_followup';
    responseJson.reply = automationBloodFollowupReply(missingFields);
    if (pendingType === 'blood_request') responseJson.contextAction = 'use_pending';
  } else {
    responseJson.route = 'blood_search';
    if (/\b(?:type|service|hospital)\b/i.test(trimAutomationText(responseJson.reply)) || automationBloodReplyAsksForMissingInfo(responseJson.reply)) responseJson.reply = '';
    if (pendingType === 'blood_request') responseJson.contextAction = 'use_pending';
  }
  return responseJson;
}

const AUTOMATION_PENDING_TOPIC_STOPWORDS = new Set([
  'a', 'an', 'and', 'are', 'as', 'at', 'be', 'by', 'can', 'for', 'from', 'has', 'have',
  'help', 'here', 'hi', 'hello', 'i', 'in', 'is', 'it', 'me', 'my', 'need', 'of', 'on',
  'or', 'please', 'pls', 'send', 'that', 'the', 'this', 'to', 'want', 'we', 'with', 'you',
]);

const AUTOMATION_PENDING_EXPLICIT_NEW_TOPIC_RE = /\b(?:forget|ignore|cancel|clear|start\s+over|new\s+(?:request|topic|question)|different\s+(?:request|topic|question)|another\s+(?:thing|request|topic|question)|unrelated|not\s+that|instead)\b/i;
const AUTOMATION_PENDING_STANDALONE_INTENT_RE = /\b(?:apply|book|buy|cancel|change|create|donor|event|explain|find|job|join|membership|price|register|search|service|tell|update|what|when|where|why|how)\b/i;
const AUTOMATION_AI_GENERATE_ACTIONS = new Set(['action_ai_generate', 'action_ai', 'action_ai_module']);
const AUTOMATION_PENDING_COMPLETION_SKIP_ACTIONS = new Set(['action_ai_generate', 'action_ai', 'action_ai_module', 'action_ai_memory', 'action_ai_context', 'action_ai_transform', 'action_ai_schema', 'action_ai_classify', 'action_delay', 'action_presence', 'action_contact_lookup']);

function automationTopicTokens(...values) {
  const tokens = new Set();
  const visit = (value) => {
    if (value == null) return;
    if (Array.isArray(value)) {
      for (const item of value.slice(0, 20)) visit(item);
      return;
    }
    if (typeof value === 'object') {
      for (const [key, item] of Object.entries(value).slice(0, 40)) {
        visit(key);
        visit(item);
      }
      return;
    }
    const text = trimAutomationText(value).toLowerCase();
    if (!text) return;
    const parts = text.match(/[\p{L}\p{N}+#.-]+/gu) || [];
    for (const raw of parts) {
      const token = raw.replace(/^[^a-z0-9\p{L}\p{N}+#]+|[^a-z0-9\p{L}\p{N}+#]+$/giu, '');
      if (!token || token.length < 2 || AUTOMATION_PENDING_TOPIC_STOPWORDS.has(token)) continue;
      tokens.add(token);
    }
  };
  values.forEach(visit);
  return [...tokens];
}

function automationPendingMissingFields(pending = {}) {
  const responseJson = pending?.responseJson && typeof pending.responseJson === 'object' ? pending.responseJson : pending;
  const missing = responseJson?.missing || pending?.missing || {};
  const fields = Array.isArray(missing?.fields) ? missing.fields : [];
  return fields.map((field) => trimAutomationText(field).toLowerCase()).filter(Boolean);
}

function automationPendingDomainTokens(route = '', type = '') {
  const text = `${trimAutomationText(route)} ${trimAutomationText(type)}`.toLowerCase();
  const tokens = new Set(automationTopicTokens(text));
  if (/\bblood|donor/.test(text)) {
    ['blood', 'donor', 'hospital', 'location', 'date', 'group', 'positive', 'negative'].forEach((token) => tokens.add(token));
  }
  if (/\bjob|cv|event|application|membership|association|helpdesk|organisation|organization|service/.test(text)) {
    ['job', 'cv', 'event', 'application', 'membership', 'association', 'helpdesk', 'service'].forEach((token) => tokens.add(token));
  }
  return [...tokens];
}

function automationPendingFieldHintTokens(fields = []) {
  const hints = new Set();
  for (const field of fields) {
    const normalized = trimAutomationText(field).toLowerCase();
    automationTopicTokens(normalized).forEach((token) => hints.add(token));
    if (/blood|group/.test(normalized)) ['blood', 'group', 'positive', 'negative', 'a+', 'a-', 'b+', 'b-', 'o+', 'o-', 'ab+', 'ab-'].forEach((token) => hints.add(token));
    if (/hospital|clinic|medical/.test(normalized)) ['hospital', 'clinic', 'medical'].forEach((token) => hints.add(token));
    if (/location|place|area|address/.test(normalized)) ['location', 'place', 'area', 'address', 'where', 'dhaka'].forEach((token) => hints.add(token));
    if (/date|time|day|required/.test(normalized)) ['date', 'time', 'when', 'today', 'tomorrow', 'tonight', 'morning', 'evening'].forEach((token) => hints.add(token));
    if (/service/.test(normalized)) ['service', 'help', 'support'].forEach((token) => hints.add(token));
  }
  return [...hints];
}

function automationSetIntersects(left = [], right = []) {
  const rightSet = new Set(right);
  return left.some((item) => rightSet.has(item));
}

function automationPendingInvalidationReason(pending = {}, outputs = {}) {
  if (!pending || typeof pending !== 'object') return '';
  const currentText = trimAutomationText(outputs.text || outputs.caption || outputs.message || outputs.body || '');
  if (!currentText) return '';
  if (AUTOMATION_PENDING_EXPLICIT_NEW_TOPIC_RE.test(currentText)) return 'explicit_new_topic';

  const currentTokens = automationTopicTokens(currentText);
  const responseJson = pending.responseJson && typeof pending.responseJson === 'object' ? pending.responseJson : {};
  const pendingRoute = trimAutomationText(pending.route || responseJson.route);
  const pendingType = trimAutomationText(pending.type || responseJson.type || responseJson.aiType);
  const missingFields = automationPendingMissingFields(pending);
  const fieldHints = automationPendingFieldHintTokens(missingFields);
  const overlapsMissingField = fieldHints.length && automationSetIntersects(currentTokens, fieldHints);
  if (overlapsMissingField) return '';

  const domainTokens = automationPendingDomainTokens(pendingRoute, pendingType);
  const overlapsDomain = domainTokens.length && automationSetIntersects(currentTokens, domainTokens);
  if (overlapsDomain) return '';

  const pendingTokens = automationTopicTokens(
    pending.originalText,
    pending.pendingText,
    pendingRoute,
    pendingType,
    pending.data,
    responseJson.data,
    responseJson.reply,
  );
  const overlapCount = currentTokens.filter((token) => pendingTokens.includes(token)).length;
  const looksStandalone = AUTOMATION_PENDING_STANDALONE_INTENT_RE.test(currentText) || currentText.includes('?');
  if (currentTokens.length <= 5 || currentText.length <= 40) {
    if (looksStandalone && overlapCount === 0 && currentTokens.length > 0) return 'short_standalone_new_topic';
    return '';
  }
  if (looksStandalone && overlapCount === 0) return 'standalone_new_topic';
  if (currentTokens.length >= 12 && overlapCount <= 1 && !missingFields.length) return 'low_overlap_new_topic';
  return '';
}

function automationPendingContextMatchScore(pending = {}, outputs = {}) {
  if (!pending || typeof pending !== 'object') return -1;
  if (automationPendingInvalidationReason(pending, outputs)) return -1;
  const currentText = trimAutomationText(outputs.text || outputs.caption || outputs.message || outputs.body || '');
  if (!currentText) return 0;
  const currentTokens = automationTopicTokens(currentText);
  if (!currentTokens.length) return 0;
  const responseJson = pending.responseJson && typeof pending.responseJson === 'object' ? pending.responseJson : {};
  const pendingRoute = trimAutomationText(pending.route || responseJson.route);
  const pendingType = trimAutomationText(pending.type || responseJson.type || responseJson.aiType);
  const missingFields = automationPendingMissingFields(pending);
  const fieldHints = automationPendingFieldHintTokens(missingFields);
  const domainTokens = automationPendingDomainTokens(pendingRoute, pendingType);
  const pendingTokens = automationTopicTokens(
    pending.originalText,
    pending.pendingText,
    pendingRoute,
    pendingType,
    pending.data,
    responseJson.data,
    responseJson.reply,
  );
  const countOverlap = (items = []) => currentTokens.filter((token) => items.includes(token)).length;
  const fieldOverlap = countOverlap(fieldHints);
  const domainOverlap = countOverlap(domainTokens);
  const topicOverlap = countOverlap(pendingTokens);
  let score = (fieldOverlap * 6) + (domainOverlap * 4) + (topicOverlap * 2);
  if (missingFields.length && currentTokens.length <= 8 && !AUTOMATION_PENDING_STANDALONE_INTENT_RE.test(currentText)) score += 1;
  return score;
}

function automationBuildPendingIntent(triggerOutputs = {}, responseJson = {}) {
  const route = trimAutomationText(responseJson?.route);
  const type = trimAutomationText(responseJson?.type || responseJson?.aiType);
  const missingFields = automationPendingMissingFields(responseJson);
  const originalText = trimAutomationText(triggerOutputs.text || triggerOutputs.caption || '');
  return {
    route,
    type,
    missingFields,
    topicTokens: automationTopicTokens(originalText, route, type, responseJson?.data).slice(0, 40),
  };
}

function automationPendingContextAction(responseJson = {}) {
  const action = trimAutomationText(responseJson?.contextAction || '').toLowerCase().replace(/[\s-]+/g, '_');
  if (['use_pending', 'continue_pending', 'complete_pending', 'clear_pending'].includes(action)) return 'use_pending';
  if (['new_topic', 'ignore_pending', 'keep_pending'].includes(action)) return 'new_topic';
  return '';
}

function normalizeAutomationContextKey(value = '') {
  const key = trimAutomationText(value || 'default')
    .replace(/\s+/g, '_')
    .replace(/[^\w:.-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 120);
  return key || 'default';
}

function automationTypedContextKey(baseKey = '', responseJson = {}, producedOutputs = {}) {
  const base = normalizeAutomationContextKey(baseKey || 'default');
  const type = normalizeAutomationContextKey(
    responseJson?.type
      || responseJson?.aiType
      || producedOutputs?.aiType
      || producedOutputs?.type
      || ''
  );
  if (!type || type === 'default') return base;
  if (base === type || base.endsWith(`:${type}`)) return base;
  return normalizeAutomationContextKey(`${base}:${type}`);
}

function automationClearAllPendingContextsRequested(outputs = {}) {
  const mode = trimAutomationText(outputs.clearMode || '').toLowerCase().replace(/[\s-]+/g, '_');
  const rawKey = trimAutomationText(outputs.contextKey || '').toLowerCase();
  return ['all', 'all_contexts'].includes(mode)
    || rawKey === '*'
    || rawKey === 'all';
}

function automationHasActivePendingContext(outputs = {}) {
  if (!outputs || typeof outputs !== 'object') return false;
  if (outputs.pendingContext && typeof outputs.pendingContext === 'object' && !Array.isArray(outputs.pendingContext)) return true;
  const pendingContexts = outputs.pendingContexts;
  return !!(pendingContexts && typeof pendingContexts === 'object' && !Array.isArray(pendingContexts)
    && Object.keys(pendingContexts).length > 0);
}

function normalizeAutomationContextTtlMinutes(value = '') {
  const ttl = Number(value);
  if (!Number.isFinite(ttl) || ttl <= 0) return 10;
  return Math.min(Math.max(Math.floor(ttl), 1), 10080);
}

function automationRunHasCompletionTarget(runExecutions = []) {
  return (Array.isArray(runExecutions) ? runExecutions : []).some((entry) => {
    const nodeType = trimAutomationText(entry?.nodeType);
    if (!nodeType.startsWith('action_') || AUTOMATION_PENDING_COMPLETION_SKIP_ACTIONS.has(nodeType)) return false;
    if (entry?.pass === false || entry?.skipped) return false;
    const produced = entry?.producedOutputs;
    return !(produced && typeof produced === 'object' && produced.error);
  });
}

function parseAutomationLogicRules(text) {
  return String(text || '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'))
    .map((line) => {
      const notExistsMatch = line.match(/^not_exists\s+(.+)$/i);
      if (notExistsMatch) return { op: 'not_exists', source: trimAutomationText(notExistsMatch[1]) };
      const existsMatch = line.match(/^exists\s+(.+)$/i);
      if (existsMatch) return { op: 'exists', source: trimAutomationText(existsMatch[1]) };
      const containsMatch = line.match(/^(.+?)\s+contains\s+(.+)$/i);
      if (containsMatch) {
        return {
          op: 'contains',
          source: trimAutomationText(containsMatch[1]),
          match: containsMatch[2].trim(),
        };
      }
      const regexMatch = line.match(/^(.+?)\s+regex\s+(.+)$/i);
      if (regexMatch) {
        return {
          op: 'regex',
          source: trimAutomationText(regexMatch[1]),
          match: regexMatch[2].trim(),
        };
      }
      const notEqualIndex = line.indexOf('!=');
      if (notEqualIndex > 0) {
        return {
          op: 'not_equal',
          source: trimAutomationText(line.slice(0, notEqualIndex)),
          match: line.slice(notEqualIndex + 2).trim(),
        };
      }
      const equalIndex = line.indexOf('=');
      if (equalIndex > 0) {
        return {
          op: 'equal',
          source: trimAutomationText(line.slice(0, equalIndex)),
          match: line.slice(equalIndex + 1).trim(),
        };
      }
      return null;
    })
    .filter((rule) => rule?.source);
}

function normalizeAutomationLogicOperator(value) {
  const op = trimAutomationText(value || 'equal').toLowerCase().replace(/[\s-]+/g, '_');
  const aliases = {
    '=': 'equal',
    '==': 'equal',
    '===': 'equal',
    eq: 'equal',
    is: 'equal',
    '!=': 'not_equal',
    '!==': 'not_equal',
    ne: 'not_equal',
    not: 'not_equal',
    not_equal: 'not_equal',
    one_of: 'one_of',
    in: 'one_of',
    contains: 'contains',
    includes: 'contains',
    regex: 'regex',
    matches: 'regex',
    exists: 'exists',
    present: 'exists',
    not_exists: 'not_exists',
    missing: 'not_exists',
    empty: 'not_exists',
  };
  return aliases[op] || op || 'equal';
}

function normalizeAutomationLogicRule(rule) {
  if (!rule || typeof rule !== 'object') return null;
  const operator = normalizeAutomationLogicOperator(rule.operator || rule.op || rule.logic);
  const source = trimAutomationText(rule.source || rule.path || rule.left || rule.field);
  if (!source) return null;
  return {
    source,
    operator,
    match: rule.match ?? rule.value ?? rule.right ?? rule.expected ?? '',
  };
}

function normalizeAutomationLogicBlock(block, index = 0) {
  const rules = Array.isArray(block?.rules)
    ? block.rules.map(normalizeAutomationLogicRule).filter(Boolean)
    : [];
  if (!rules.length) return null;
  return {
    id: trimAutomationText(block.id || block.key || `block_${index + 1}`),
    label: trimAutomationText(block.label || block.name || `Block ${index + 1}`),
    rules,
  };
}

function parseAutomationLogicBlocks(value) {
  let parsed = value;
  if (typeof parsed === 'string') parsed = parseAutomationJson(parsed, null);
  if (!parsed) return [];
  if (Array.isArray(parsed)) {
    const blocks = parsed.map((entry, index) => normalizeAutomationLogicBlock(entry, index)).filter(Boolean);
    if (blocks.length) return blocks;
    const rules = parsed.map(normalizeAutomationLogicRule).filter(Boolean);
    return rules.length ? [{ id: 'block_1', label: 'Block 1', rules }] : [];
  }
  if (typeof parsed === 'object') {
    if (Array.isArray(parsed.blocks)) {
      return parsed.blocks.map((entry, index) => normalizeAutomationLogicBlock(entry, index)).filter(Boolean);
    }
    if (Array.isArray(parsed.rules)) {
      const block = normalizeAutomationLogicBlock(parsed, 0);
      return block ? [block] : [];
    }
  }
  return [];
}

function automationTemplateValueToString(value) {
  if (value == null) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint') return String(value);
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

function automationLocalDateString(offsetDays = 0) {
  const date = new Date(Date.now() + (Number(offsetDays) || 0) * 24 * 60 * 60 * 1000);
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function automationDisconnectReason(value) {
  const lastDisconnect = value?.lastDisconnect || value;
  const error = lastDisconnect?.error || lastDisconnect;
  return trimAutomationText(
    error?.output?.statusCode
    || error?.output?.payload?.message
    || error?.message
    || error?.reason
    || value?.reason
    || ''
  );
}

const AUTOMATION_PRESENCE_ACTIONS = new Set(['subscribe', 'available', 'unavailable', 'composing', 'recording', 'paused']);
function normalizeAutomationPresenceAction(value) {
  const action = trimAutomationText(value || '').toLowerCase().replace(/[\s-]+/g, '_');
  if (action === 'typing') return 'composing';
  if (action === 'online') return 'available';
  if (action === 'offline') return 'unavailable';
  if (action === 'presence_subscribe' || action === 'subscribe_presence') return 'subscribe';
  return AUTOMATION_PRESENCE_ACTIONS.has(action) ? action : '';
}

function automationFirstObject(value) {
  if (Array.isArray(value)) return value.find((item) => item && typeof item === 'object') || null;
  return value && typeof value === 'object' ? value : null;
}

const AUTOMATION_AI_BASE_OUTPUT_FIELDS = ['aiText', 'responseText', 'responseJson', 'responseData', 'responseFirst', 'aiType', 'result', 'error', 'aiDryRun', 'aiPreview', 'aiPrompt'];
const AUTOMATION_AI_MODULE_OUTPUT_FIELDS = [
  ...AUTOMATION_AI_BASE_OUTPUT_FIELDS,
  'aiModule',
  'aiTools',
  'compactContext',
  'memorySummary',
  'transformedText',
  'promptChars',
  'promptTokensEstimate',
  'promptBudgetChars',
];
const AUTOMATION_AI_MEMORY_OUTPUT_FIELDS = [
  'result',
  'error',
  'memory',
  'memorySummary',
  'memoryContext',
  'memoryContexts',
  'memoryData',
  'memoryType',
  'memoryRoute',
  'memoryMissing',
  'memoryText',
  'memoryContextKey',
  'memoryCount',
  'hasMemory',
  'compactContext',
  'transformedText',
];
const AUTOMATION_AI_TRANSFORM_OUTPUT_FIELDS = [
  'result',
  'error',
  'text',
  'transformedText',
  'originalText',
  'transformRules',
  'compactContext',
  'compactData',
  'compactText',
  'hasText',
];
const AUTOMATION_AI_SCHEMA_OUTPUT_FIELDS = [
  'result',
  'error',
  'schema',
  'schemaJson',
  'schemaText',
  'outputFields',
  'requiredFields',
  'responseFormat',
  'hasSchema',
];
const AUTOMATION_AI_CONTEXT_OUTPUT_FIELDS = [
  'result',
  'error',
  'contextJson',
  'contextText',
  'contextKeys',
  'compactContext',
  'compactData',
  'compactText',
  'transformedText',
  'hasContext',
];
const AUTOMATION_AI_RESERVED_OUTPUT_FIELDS = new Set([...AUTOMATION_AI_MODULE_OUTPUT_FIELDS, ...AUTOMATION_AI_MEMORY_OUTPUT_FIELDS, ...AUTOMATION_AI_TRANSFORM_OUTPUT_FIELDS, ...AUTOMATION_AI_SCHEMA_OUTPUT_FIELDS, ...AUTOMATION_AI_CONTEXT_OUTPUT_FIELDS]);
const AUTOMATION_AI_AUTO_OUTPUT_RESERVED_FIELDS = new Set([
  ...AUTOMATION_AI_BASE_OUTPUT_FIELDS,
  'chatId',
  'sender',
  'participant',
  'messageId',
  'rawMessage',
  'quotedMessage',
  'mentionedJids',
  'recipientJids',
  'ownerJid',
  'ownerPhone',
  'text',
  'caption',
  'value',
  'nodeValue',
  'nodeChatId',
  'triggerType',
  'sessionId',
  'nodes',
]);

function automationSafeOutputKey(value) {
  const key = trimAutomationText(value);
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) return '';
  return key;
}

function automationOutputKeyFromPath(pathExpr) {
  const path = normalizeAutomationResponsePath(pathExpr);
  const parts = path.split('.').filter((part) => part && !/^\d+$/.test(part));
  return automationSafeOutputKey(parts[parts.length - 1] || path);
}

function parseAutomationOutputFields(text = '') {
  return String(text || '')
    .split(/\r?\n|,/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'))
    .map((line) => {
      const index = line.indexOf('=');
      if (index >= 0) {
        const key = automationSafeOutputKey(line.slice(0, index).trim());
        const path = normalizeAutomationResponsePath(line.slice(index + 1).trim());
        return key && path ? { key, path } : null;
      }
      const path = normalizeAutomationResponsePath(line);
      const key = automationSafeOutputKey(line) || automationOutputKeyFromPath(path);
      return key && path ? { key, path } : null;
    })
    .filter(Boolean);
}

function collectAutomationGenericJsonOutputs(responseJson, responseData, responseFirst, outputFields = '') {
  const outputs = {};
  const add = (keyValue, value, force = false) => {
    const key = automationSafeOutputKey(keyValue);
    if (!key || AUTOMATION_AI_RESERVED_OUTPUT_FIELDS.has(key) || value === undefined) return;
    if (!force && AUTOMATION_AI_AUTO_OUTPUT_RESERVED_FIELDS.has(key)) return;
    if (!force && Object.prototype.hasOwnProperty.call(outputs, key)) return;
    outputs[key] = value;
  };
  if (responseJson && typeof responseJson === 'object' && !Array.isArray(responseJson)) {
    Object.entries(responseJson).forEach(([key, value]) => add(key, value));
  }
  if (responseFirst && typeof responseFirst === 'object' && !Array.isArray(responseFirst)) {
    Object.entries(responseFirst).forEach(([key, value]) => add(key, value));
  }
  const outputContext = {
    responseJson,
    responseData,
    responseFirst,
    response: responseFirst,
    item: responseFirst,
    row: responseFirst,
  };
  parseAutomationOutputFields(outputFields).forEach(({ key, path }) => {
    const value = automationValueAtPath(outputContext, path)
      ?? automationValueAtPath(responseJson, path)
      ?? automationValueAtPath(responseFirst, path);
    add(key, value, true);
  });
  return outputs;
}

const AUTOMATION_AI_PROVIDER_CONFIG = {
  openai: {
    label: 'OpenAI',
    defaultModel: 'gpt-4o-mini',
    endpoint: () => 'https://api.openai.com/v1/chat/completions',
  },
  openrouter: {
    label: 'OpenRouter',
    defaultModel: 'openai/gpt-4o-mini',
    endpoint: () => 'https://openrouter.ai/api/v1/chat/completions',
  },
  deepseek: {
    label: 'DeepSeek',
    defaultModel: 'deepseek-v4-pro',
    endpoint: () => 'https://api.deepseek.com/chat/completions',
  },
  cloudflare: {
    label: 'Cloudflare Workers AI',
    defaultModel: '@cf/meta/llama-3.1-8b-instruct',
    endpoint: ({ accountId }) => accountId ? `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/ai/v1/chat/completions` : '',
  },
};

function normalizeAutomationAiProvider(value) {
  const provider = trimAutomationText(value || 'openai').toLowerCase();
  if (provider === 'open-router') return 'openrouter';
  if (provider === 'deep_seek') return 'deepseek';
  if (provider === 'workers-ai' || provider === 'workers_ai' || provider === 'cloudflare_workers_ai') return 'cloudflare';
  return AUTOMATION_AI_PROVIDER_CONFIG[provider] ? provider : 'openai';
}

function automationAiTextFromContentParts(value) {
  if (typeof value === 'string') return trimAutomationText(value);
  if (!Array.isArray(value)) return '';
  return value
    .map((part) => {
      if (typeof part === 'string') return part;
      if (!part || typeof part !== 'object') return '';
      return part.text
        || part.output_text
        || part.content
        || part?.text?.value
        || part?.message?.content
        || '';
    })
    .map((part) => trimAutomationText(part))
    .filter(Boolean)
    .join('\n');
}

function automationAiTextFromProviderResponse(data = null) {
  if (typeof data === 'string') return trimAutomationText(data);
  if (!data || typeof data !== 'object') return '';
  const firstChoice = Array.isArray(data.choices) ? data.choices[0] : null;
  const choiceText = automationAiTextFromContentParts(firstChoice?.message?.content)
    || automationAiTextFromContentParts(firstChoice?.delta?.content)
    || automationAiTextFromContentParts(firstChoice?.text)
    || automationAiTextFromContentParts(firstChoice?.content);
  if (choiceText) return choiceText;
  const result = data.result && typeof data.result === 'object' ? data.result : null;
  const resultChoice = Array.isArray(result?.choices) ? result.choices[0] : null;
  const resultText = automationAiTextFromContentParts(resultChoice?.message?.content)
    || automationAiTextFromContentParts(result?.response)
    || automationAiTextFromContentParts(result?.output_text)
    || automationAiTextFromContentParts(result?.text)
    || automationAiTextFromContentParts(result?.content);
  if (resultText) return resultText;
  const directText = automationAiTextFromContentParts(data.response)
    || automationAiTextFromContentParts(data.output_text)
    || automationAiTextFromContentParts(data.text)
    || automationAiTextFromContentParts(data.content)
    || automationAiTextFromContentParts(data.message?.content);
  if (directText) return directText;
  if (Array.isArray(data.output)) {
    const outputText = data.output
      .map((item) => automationAiTextFromContentParts(item?.content || item?.text || item?.output_text))
      .filter(Boolean)
      .join('\n');
    if (outputText) return outputText;
  }
  return '';
}

function automationAiProviderErrorMessage(data = null, fallback = 'AI request failed') {
  if (!data || typeof data !== 'object') return fallback;
  return trimAutomationText(
    data?.error?.message
    || data?.errors?.[0]?.message
    || data?.result?.error
    || data?.message
    || fallback,
  );
}

function maskAutomationSecretValue(key, value) {
  if (!/api[_-]?key|token|secret|password/i.test(String(key || ''))) return value;
  const text = trimAutomationText(value);
  if (!text) return value;
  return text.length <= 8 ? '****' : `${text.slice(0, 4)}****${text.slice(-4)}`;
}

function sanitizeAutomationTraceValue(value, key = '') {
  const masked = maskAutomationSecretValue(key, value);
  if (masked !== value) return masked;
  if (Array.isArray(value)) return value.map((item) => sanitizeAutomationTraceValue(item, key));
  if (value && typeof value === 'object') {
    const out = {};
    Object.entries(value).forEach(([childKey, childValue]) => {
      out[childKey] = sanitizeAutomationTraceValue(childValue, childKey);
    });
    return out;
  }
  return value;
}

function compactAutomationLogValue(value, key = '', depth = 0) {
  const masked = maskAutomationSecretValue(key, value);
  if (masked !== value) return masked;
  if (typeof value === 'string') {
    return value.length > 1200 ? `${value.slice(0, 1200)}... [truncated ${value.length - 1200} chars]` : value;
  }
  if (Buffer.isBuffer(value)) return `[buffer ${value.length} bytes]`;
  if (value instanceof Uint8Array) return `[bytes ${value.length}]`;
  if (value == null || typeof value !== 'object') return value;
  if (depth >= 5) return Array.isArray(value) ? `[array ${value.length}]` : '[object]';
  if (Array.isArray(value)) {
    const limit = ['responseData', 'result', 'data'].includes(key) ? 5 : 12;
    const out = value.slice(0, limit).map((item) => compactAutomationLogValue(item, key, depth + 1));
    if (value.length > limit) out.push(`[${value.length - limit} more]`);
    return out;
  }
  if (value.type === 'Buffer' && Array.isArray(value.data)) return `[buffer ${value.data.length} bytes]`;
  if (key === 'responseJson' && Array.isArray(value.data)) {
    const out = { ...value };
    out.dataCount = value.data.length;
    out.data = value.data.slice(0, 3).map((item) => compactAutomationLogValue(item, 'data', depth + 1));
    if (value.data.length > 3) out.data.push(`[${value.data.length - 3} more]`);
    return compactAutomationLogValue(out, 'responseJsonSummary', depth + 1);
  }
  const entries = Object.entries(value);
  const limit = 40;
  const out = {};
  entries.slice(0, limit).forEach(([childKey, childValue]) => {
    out[childKey] = compactAutomationLogValue(childValue, childKey, depth + 1);
  });
  if (entries.length > limit) out.__truncatedKeys = entries.length - limit;
  return out;
}

function compactAutomationExecutionForLog(entry = {}) {
  return {
    nodeId: entry.nodeId,
    nodeType: entry.nodeType,
    nodeLabel: entry.nodeLabel,
    source: entry.source,
    sourceNodeId: entry.sourceNodeId,
    edge: entry.edge ? compactAutomationLogValue(entry.edge, 'edge') : undefined,
    result: entry.result || '',
    pass: entry.pass !== false,
    resolvedInputs: compactAutomationLogValue(entry.resolvedInputs || {}, 'resolvedInputs'),
    producedOutputs: compactAutomationLogValue(entry.producedOutputs || {}, 'producedOutputs'),
    stages: compactAutomationLogValue(entry.stages || [], 'stages'),
    outputKeys: Array.isArray(entry.outputKeys) ? entry.outputKeys : [],
    outgoingMaps: compactAutomationLogValue(entry.outgoingMaps || [], 'outgoingMaps'),
    startedAt: entry.startedAt,
    endedAt: entry.endedAt,
    durationMs: entry.durationMs,
  };
}

function compactAutomationRunResultForLog(result = {}) {
  const compact = compactAutomationLogValue({ ...(result || {}), executions: undefined }, 'result');
  compact.executions = (Array.isArray(result?.executions) ? result.executions : []).map((entry) => compactAutomationExecutionForLog(entry));
  return compact;
}

function stripAutomationNodeSecrets(context = {}) {
  const out = { ...(context || {}) };
  delete out.apiKey;
  delete out.openAiApiKey;
  delete out.aiApiKey;
  delete out.cloudflareAccountId;
  delete out.accountId;
  return out;
}

function normalizeAutomationAiMaxTokens(value) {
  const numberValue = Number(value);
  if (!Number.isFinite(numberValue) || numberValue <= 0) return AUTOMATION_AI_DEFAULT_MAX_TOKENS;
  return Math.min(Math.max(Math.floor(numberValue), 16), 4096);
}

function normalizeAutomationAiTemperature(value) {
  const numberValue = Number(value);
  if (!Number.isFinite(numberValue)) return 0.1;
  return Math.min(Math.max(numberValue, 0), 2);
}

function normalizeAutomationAiResponseFormat(value, prompt = '') {
  const format = trimAutomationText(value || '').toLowerCase();
  if (format === 'json' || format === 'text') return format;
  return /\bjson\b/i.test(trimAutomationText(prompt)) ? 'json' : 'text';
}

function automationTruthy(value) {
  if (value === true || value === 1) return true;
  const text = trimAutomationText(value).toLowerCase();
  return ['1', 'true', 'yes', 'on', 'preview', 'dry_run', 'dry-run'].includes(text);
}

function automationParseMaybeJson(value, fallback = null) {
  if (value == null || value === '') return fallback;
  if (typeof value === 'object') return value;
  const text = trimAutomationText(value);
  if (!text) return fallback;
  if ((text.startsWith('{') && text.endsWith('}')) || (text.startsWith('[') && text.endsWith(']'))) {
    try {
      return JSON.parse(text);
    } catch {}
  }
  return fallback;
}

function automationAiToolNames(value = '') {
  const defaults = ['context', 'compact', 'memory', 'transform', 'schema'];
  const parsed = automationParseMaybeJson(value, null);
  const raw = Array.isArray(parsed) ? parsed : String(value || defaults.join(',')).split(/[\s,|]+/);
  const names = raw.map((item) => trimAutomationText(item).toLowerCase().replace(/[\s-]+/g, '_')).filter(Boolean);
  return [...new Set(names.length ? names : defaults)];
}

function automationAiModuleMode(value = '') {
  const mode = trimAutomationText(value || 'understand').toLowerCase().replace(/[\s-]+/g, '_');
  const aliases = {
    classify: 'understand',
    classification: 'understand',
    extract: 'extract',
    extraction: 'extract',
    route: 'route',
    routing: 'route',
    reply: 'reply',
    transform: 'transform',
    translate: 'transform',
    summarize: 'summarize',
    summary: 'summarize',
  };
  return aliases[mode] || mode || 'understand';
}

function automationAiDefaultTask(mode = '') {
  const normalized = automationAiModuleMode(mode);
  const tasks = {
    understand: 'Understand the WhatsApp message, classify intent, route it, identify missing fields, and draft a concise reply when needed.',
    extract: 'Extract the requested structured fields from the WhatsApp message and context.',
    route: 'Choose the best route/type for the WhatsApp automation flow and explain only through structured fields.',
    reply: 'Write a concise WhatsApp reply using the context and memory.',
    transform: 'Transform the input text according to the transform rules.',
    summarize: 'Summarize the relevant context for the next automation step.',
  };
  return tasks[normalized] || tasks.understand;
}

function automationAiCompactPrimitive(value, maxString = 700) {
  if (typeof value !== 'string') return value;
  const text = value.replace(/\s+/g, ' ').trim();
  if (text.length <= maxString) return text;
  return `${text.slice(0, maxString)}... [truncated ${text.length - maxString} chars]`;
}

function automationAiBudgetNumber(value, fallback, min, max) {
  const numberValue = Number(value);
  if (!Number.isFinite(numberValue) || numberValue <= 0) return fallback;
  return Math.min(Math.max(Math.floor(numberValue), min), max);
}

function automationAiEstimateTokens(text = '') {
  const length = trimAutomationText(text).length;
  return Math.max(1, Math.ceil(length / 4));
}

function automationAiJsonLength(value) {
  try {
    return JSON.stringify(value).length;
  } catch {
    return trimAutomationText(value).length;
  }
}

function automationAiCompactValue(value, options = {}, depth = 0) {
  const maxDepth = Math.min(Math.max(Number(options.maxDepth || 4) || 4, 1), 8);
  const maxKeys = Math.min(Math.max(Number(options.maxKeys || 24) || 24, 4), 80);
  const maxItems = Math.min(Math.max(Number(options.maxItems || 8) || 8, 1), 40);
  const maxString = Math.min(Math.max(Number(options.maxString || 700) || 700, 80), 3000);
  if (value == null || typeof value !== 'object') return automationAiCompactPrimitive(value, maxString);
  if (Buffer.isBuffer(value)) return `[buffer ${value.length} bytes]`;
  if (value instanceof Uint8Array) return `[bytes ${value.length}]`;
  if (depth >= maxDepth) return Array.isArray(value) ? `[array ${value.length}]` : '[object]';
  if (Array.isArray(value)) {
    const out = value.slice(0, maxItems).map((item) => automationAiCompactValue(item, options, depth + 1));
    if (value.length > maxItems) out.push(`[${value.length - maxItems} more]`);
    return out;
  }
  const skip = new Set(['rawMessage', 'rawUpdate', 'rawDelete', 'rawReaction', 'rawReceipt', 'rawContact', 'rawChat', 'rawPresence', 'rawGroup', 'rawGroupParticipants', 'rawJoinRequest', 'rawCommunity', 'rawCall', 'rawLabel', 'rawAssociation', 'rawMapping', 'rawHistory', 'rawConnection', 'rawBlocklist', 'rawNewsletter', 'nodes']);
  const out = {};
  const entries = Object.entries(value).filter(([key]) => !skip.has(key));
  for (const [key, childValue] of entries.slice(0, maxKeys)) {
    out[key] = automationAiCompactValue(childValue, options, depth + 1);
  }
  if (entries.length > maxKeys) out.__truncatedKeys = entries.length - maxKeys;
  return out;
}

function automationAiModuleCompactOptions(context = {}, nodeData = {}) {
  return {
    maxDepth: automationAiBudgetNumber(context.maxDepth || nodeData.maxDepth, 3, 1, 8),
    maxKeys: automationAiBudgetNumber(context.maxKeys || nodeData.maxKeys, 18, 4, 80),
    maxItems: automationAiBudgetNumber(context.maxItems || nodeData.maxItems, 6, 1, 40),
    maxString: automationAiBudgetNumber(context.maxString || nodeData.maxString, 420, 80, 3000),
  };
}

function automationAiFitCompactValue(value, options = {}, budgetChars = 0) {
  const budget = automationAiBudgetNumber(budgetChars, 0, 0, 100000);
  let currentOptions = { ...options };
  let compact = automationAiCompactValue(value, currentOptions);
  if (!budget || automationAiJsonLength(compact) <= budget) return { value: compact, truncated: false };
  for (let attempt = 0; attempt < 4; attempt += 1) {
    currentOptions = {
      maxDepth: Math.max(1, Math.floor(Number(currentOptions.maxDepth || 3) - 1)),
      maxKeys: Math.max(4, Math.floor(Number(currentOptions.maxKeys || 18) * 0.65)),
      maxItems: Math.max(1, Math.floor(Number(currentOptions.maxItems || 6) * 0.65)),
      maxString: Math.max(80, Math.floor(Number(currentOptions.maxString || 420) * 0.65)),
    };
    compact = automationAiCompactValue(value, currentOptions);
    if (automationAiJsonLength(compact) <= budget) return { value: compact, truncated: true };
  }
  const compactText = automationAiCompactPrimitive(automationAiStringifyCompact(compact), Math.max(80, budget));
  return { value: { summary: compactText, __truncatedForBudget: true }, truncated: true };
}

function automationAiApplyTextTransforms(text = '', transform = '') {
  let value = trimAutomationText(text);
  const parsed = automationParseMaybeJson(transform, null);
  const rawRules = Array.isArray(parsed)
    ? parsed
    : String(transform || 'trim,normalize_whitespace').split(/[\r\n,|]+/);
  const rules = rawRules.map((item) => trimAutomationText(item).toLowerCase().replace(/[\s-]+/g, '_')).filter(Boolean);
  const applied = [];
  for (const rule of rules) {
    if (rule === 'trim') {
      value = value.trim();
      applied.push(rule);
    } else if (rule === 'normalize_whitespace' || rule === 'compact_whitespace') {
      value = value.replace(/\s+/g, ' ').trim();
      applied.push('normalize_whitespace');
    } else if (rule === 'lowercase') {
      value = value.toLowerCase();
      applied.push(rule);
    } else if (rule === 'uppercase') {
      value = value.toUpperCase();
      applied.push(rule);
    } else if (rule === 'strip_urls') {
      value = value.replace(/https?:\/\/\S+/gi, '').replace(/\s+/g, ' ').trim();
      applied.push(rule);
    }
  }
  return { text: value, applied };
}

function automationAiJsonSchemaFromFields(fields = '') {
  const parsed = automationParseMaybeJson(fields, null);
  if (parsed && typeof parsed === 'object') return parsed;
  const properties = {};
  String(fields || '')
    .split(/\r?\n|,/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'))
    .forEach((line) => {
      const [rawName, rawType] = line.split(':');
      const name = automationSafeOutputKey(rawName);
      if (!name) return;
      const type = trimAutomationText(rawType || 'string').toLowerCase();
      properties[name] = { type: ['string', 'number', 'integer', 'boolean', 'object', 'array', 'null'].includes(type) ? type : 'string' };
    });
  return Object.keys(properties).length ? { type: 'object', properties } : null;
}

function automationAiSchemaType(value = '') {
  if (value && typeof value === 'object') {
    if (value.type || value.properties || value.items || value.enum) return value;
    return automationAiSchemaFromShape(value);
  }
  const type = trimAutomationText(value || 'string').toLowerCase();
  if (['string', 'number', 'integer', 'boolean', 'object', 'array', 'null'].includes(type)) return { type };
  return { type: 'string' };
}

function automationAiSchemaFromShape(shape = null) {
  if (!shape || typeof shape !== 'object') return null;
  if (shape.type || shape.properties || shape.items || shape.enum) return shape;
  const properties = {};
  Object.entries(shape).forEach(([rawName, rawType]) => {
    const name = automationSafeOutputKey(rawName);
    if (!name) return;
    properties[name] = automationAiSchemaType(rawType);
  });
  return Object.keys(properties).length ? { type: 'object', properties } : null;
}

function automationAiSchemaRequiredFields(value = '') {
  const parsed = automationParseMaybeJson(value, null);
  const raw = Array.isArray(parsed) ? parsed : String(value || '').split(/\r?\n|,/);
  return raw
    .map((item) => automationSafeOutputKey(item))
    .filter(Boolean);
}

function buildAutomationAiSchemaOutput(context = {}, nodeData = {}) {
  const rawSchema = context.schemaJson || nodeData.schemaJson || context.schema || nodeData.schema || '';
  const rawFields = context.outputFields || nodeData.outputFields || context.fields || nodeData.fields || '';
  const parsedSchema = automationParseMaybeJson(rawSchema, null);
  let schemaJson = parsedSchema && typeof parsedSchema === 'object'
    ? automationAiSchemaFromShape(parsedSchema)
    : automationAiJsonSchemaFromFields(rawSchema);
  if (!schemaJson) schemaJson = automationAiJsonSchemaFromFields(rawFields);
  const requiredFields = automationAiSchemaRequiredFields(context.requiredFields || nodeData.requiredFields || schemaJson?.required || '');
  if (schemaJson && requiredFields.length) {
    schemaJson = { ...schemaJson, required: requiredFields };
  }
  const outputFields = trimAutomationText(rawFields)
    || Object.keys(schemaJson?.properties || {}).join('\n');
  const schemaText = schemaJson ? automationAiStringify(schemaJson) : '';
  return {
    result: schemaJson ? 'schema ready' : 'no schema',
    schema: schemaJson,
    schemaJson,
    schemaText,
    outputFields,
    requiredFields,
    responseFormat: 'json',
    hasSchema: Boolean(schemaJson),
  };
}

function automationAiStringify(value) {
  if (typeof value === 'string') return value;
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return trimAutomationText(value);
  }
}

function automationAiStringifyCompact(value) {
  if (typeof value === 'string') return value;
  try {
    return JSON.stringify(value);
  } catch {
    return trimAutomationText(value);
  }
}

function automationAiPromptBudget(context = {}, nodeData = {}) {
  return automationAiBudgetNumber(
    context.promptBudgetChars || nodeData.promptBudgetChars || context.maxPromptChars || nodeData.maxPromptChars,
    6000,
    1200,
    50000,
  );
}

function automationAiSectionBudget(context = {}, nodeData = {}, key = '', fallback = 1800) {
  const explicit = context[key] || nodeData[key];
  return automationAiBudgetNumber(explicit, fallback, 200, 30000);
}

function automationAiFitPromptSections(sections = [], promptBudgetChars = 6000) {
  const budget = automationAiBudgetNumber(promptBudgetChars, 6000, 1200, 50000);
  let prompt = sections.filter(Boolean).join('\n');
  if (prompt.length <= budget) return { prompt, truncated: false };
  const next = [...sections];
  for (let index = next.length - 1; index >= 0 && next.join('\n').length > budget; index -= 1) {
    const section = trimAutomationText(next[index]);
    if (section.length <= 120) continue;
    const available = Math.max(120, budget - next.filter((_, itemIndex) => itemIndex !== index).join('\n').length - 20);
    next[index] = automationAiCompactPrimitive(section, available);
  }
  prompt = next.filter(Boolean).join('\n');
  return { prompt, truncated: prompt.length > budget || prompt !== sections.filter(Boolean).join('\n') };
}

function buildAutomationAiModuleRequest(context = {}, nodeData = {}) {
  const tools = automationAiToolNames(context.aiTools || context.tools || nodeData.aiTools || nodeData.tools);
  const mode = automationAiModuleMode(context.aiMode || context.mode || nodeData.aiMode || nodeData.mode);
  const sourceText = trimAutomationText(context.text || context.message || context.caption || context.value || '');
  const transformed = tools.includes('transform')
    ? automationAiApplyTextTransforms(sourceText, context.transform || nodeData.transform)
    : { text: sourceText, applied: [] };
  const compactOptions = automationAiModuleCompactOptions(context, nodeData);
  const promptBudgetChars = automationAiPromptBudget(context, nodeData);
  const contextBudgetChars = automationAiSectionBudget(context, nodeData, 'contextBudgetChars', Math.floor(promptBudgetChars * 0.34));
  const memoryBudgetChars = automationAiSectionBudget(context, nodeData, 'memoryBudgetChars', Math.floor(promptBudgetChars * 0.26));
  const explicitContext = automationParseMaybeJson(
    context.context || nodeData.context || context.compactContext || context.compactData,
    context.context || nodeData.context || context.compactContext || context.compactData || null,
  );
  const rawContextSnapshot = explicitContext || {
      text: transformed.text || sourceText,
      chatId: context.chatId,
      sender: context.sender,
      senderDirectJid: context.senderDirectJid,
      phone: context.phone,
      isGroup: context.isGroup,
      mediaType: context.mediaType,
      type: context.type,
      pendingData: context.pendingData,
      pendingType: context.pendingType,
      pendingRoute: context.pendingRoute,
      pendingMissing: context.pendingMissing,
      pendingText: context.pendingText,
      flowVariables: context.flowVariables,
    };
  const fittedContext = tools.includes('context')
    ? automationAiFitCompactValue(rawContextSnapshot, compactOptions, contextBudgetChars)
    : { value: {}, truncated: false };
  const contextSnapshot = tools.includes('context')
    ? fittedContext.value
    : {};
  const rawMemory = context.memory || nodeData.memory || context.memorySummary || context.memoryContext || context.pendingContext || context.pendingContexts || null;
  const rawMemorySnapshot = rawMemory || {
      pendingContext: context.pendingContext,
      pendingContexts: context.pendingContexts,
      pendingData: context.pendingData,
      pendingType: context.pendingType,
      pendingRoute: context.pendingRoute,
      pendingMissing: context.pendingMissing,
      pendingText: context.pendingText,
    };
  const fittedMemory = tools.includes('memory')
    ? automationAiFitCompactValue(rawMemorySnapshot, compactOptions, memoryBudgetChars)
    : { value: null, truncated: false };
  const memorySummary = tools.includes('memory')
    ? fittedMemory.value
    : null;
  const rawSchema = context.schemaJson || nodeData.schemaJson || context.schema || nodeData.schema;
  const parsedSchema = rawSchema && typeof rawSchema === 'object' ? rawSchema : automationParseMaybeJson(rawSchema, null);
  const schema = tools.includes('schema')
    ? (automationAiSchemaFromShape(parsedSchema)
      || automationAiJsonSchemaFromFields(rawSchema || context.outputFields || nodeData.outputFields || ''))
    : null;
  const task = trimAutomationText(context.task || nodeData.task || automationAiDefaultTask(mode));
  const payload = {
    mode,
    task,
    input: transformed.text || sourceText,
    ...(Object.keys(contextSnapshot || {}).length ? { context: contextSnapshot } : {}),
    ...(memorySummary ? { memory: memorySummary } : {}),
    ...(schema ? { schema } : {}),
  };
  const payloadText = automationAiStringifyCompact(payload);
  const sections = [
    schema
      ? 'Return one JSON object matching payload.schema. No markdown.'
      : 'Return only the final answer. No markdown unless requested.',
    'Use payload facts only; do not invent identifiers. Ask only for fields marked missing or required.',
    aiConfigLineForModule(context, nodeData),
    `payload=${payloadText}`,
  ].filter(Boolean);
  const fittedPrompt = automationAiFitPromptSections(sections, promptBudgetChars);
  const prompt = fittedPrompt.prompt;
  return {
    prompt,
    system: schema
      ? 'You are the WhatsApi automation AI module. Return exactly one valid JSON object for the user payload. No markdown, code fences, or extra prose.'
      : 'You are the WhatsApi automation AI module. Be concise, factual, and automation-ready. No markdown unless the user asks.',
    responseFormat: schema ? 'json' : normalizeAutomationAiResponseFormat(context.responseFormat || nodeData.responseFormat, prompt),
    module: {
      mode,
      task,
      tools,
      transform: transformed.applied,
      promptChars: prompt.length,
      promptTokensEstimate: automationAiEstimateTokens(prompt),
      promptBudgetChars,
      contextChars: automationAiJsonLength(contextSnapshot),
      memoryChars: memorySummary ? automationAiJsonLength(memorySummary) : 0,
      compactOptions,
      truncated: Boolean(fittedContext.truncated || fittedMemory.truncated || fittedPrompt.truncated),
      hasSchema: !!schema,
    },
    compactContext: contextSnapshot,
    memorySummary,
    transformedText: transformed.text,
  };
}

function automationAiMemoryMode(value = '') {
  const mode = trimAutomationText(value).toLowerCase().replace(/[\s-]+/g, '_');
  if (['all', 'every', 'contexts', 'all_contexts', 'history'].includes(mode)) return 'all';
  return 'current';
}

function automationAiMemoryText(memory = null) {
  if (!memory || typeof memory !== 'object') return '';
  return trimAutomationText(
    memory.reply
    || memory.responseJson?.reply
    || memory.responseText
    || memory.originalText
    || memory.text
    || '',
  );
}

function buildAutomationAiMemoryOutput(context = {}, nodeData = {}, pendingContext = null, pendingContexts = {}) {
  const mode = automationAiMemoryMode(context.memoryMode || nodeData.memoryMode || context.mode || nodeData.mode);
  const includeAll = mode === 'all' || automationTruthy(context.includeAllMemory || nodeData.includeAllMemory || context.allMemory || nodeData.allMemory);
  const selectedMemory = pendingContext || (context.pendingContext && typeof context.pendingContext === 'object' ? context.pendingContext : null);
  const sourceContexts = pendingContexts && typeof pendingContexts === 'object' ? pendingContexts : {};
  const contexts = includeAll
    ? sourceContexts
    : (selectedMemory ? { [normalizeAutomationContextKey(selectedMemory.contextKey || context.contextKey || nodeData.contextKey || 'default')]: selectedMemory } : {});
  const sourceText = trimAutomationText(context.text || context.message || context.caption || context.value || '');
  const transformed = trimAutomationText(context.transform || nodeData.transform)
    ? automationAiApplyTextTransforms(sourceText, context.transform || nodeData.transform)
    : { text: sourceText, applied: [] };
  const memorySummary = selectedMemory ? automationAiCompactValue(selectedMemory) : null;
  const memoryContexts = automationAiCompactValue(contexts);
  const memoryData = selectedMemory?.data || selectedMemory?.responseJson?.data || null;
  const memoryContextKey = normalizeAutomationContextKey(selectedMemory?.contextKey || context.contextKey || nodeData.contextKey || 'default');
  const memoryCount = Object.keys(contexts || {}).length;
  const compactContext = automationAiCompactValue({
    text: transformed.text || sourceText,
    chatId: context.chatId,
    sender: context.sender,
    senderDirectJid: context.senderDirectJid,
    phone: context.phone,
    isGroup: context.isGroup,
    flowId: context.flowId || selectedMemory?.flowId,
    contextKey: memoryContextKey,
    memory: memorySummary,
    ...(includeAll ? { memoryContexts } : {}),
  });
  return {
    result: selectedMemory ? `memory ${trimAutomationText(selectedMemory.type || selectedMemory.route || memoryContextKey)}` : 'no memory',
    memory: memorySummary,
    memorySummary,
    memoryContext: memorySummary,
    memoryContexts,
    memoryData,
    memoryType: trimAutomationText(selectedMemory?.type || selectedMemory?.responseJson?.type || ''),
    memoryRoute: trimAutomationText(selectedMemory?.route || selectedMemory?.responseJson?.route || ''),
    memoryMissing: selectedMemory?.missing || selectedMemory?.responseJson?.missing || null,
    memoryText: automationAiMemoryText(selectedMemory),
    memoryContextKey,
    memoryCount,
    hasMemory: Boolean(selectedMemory),
    compactContext,
    transformedText: transformed.text,
  };
}

function automationAiCompactOptions(context = {}, nodeData = {}) {
  return {
    maxDepth: context.maxDepth || nodeData.maxDepth,
    maxKeys: context.maxKeys || nodeData.maxKeys,
    maxItems: context.maxItems || nodeData.maxItems,
    maxString: context.maxString || nodeData.maxString,
  };
}

function automationAiFieldList(value = '') {
  const parsed = automationParseMaybeJson(value, null);
  const raw = Array.isArray(parsed) ? parsed : String(value || '').split(/\r?\n|,/);
  return raw
    .map((item) => trimAutomationText(item))
    .filter(Boolean);
}

function automationAiPickContextFields(source = {}, fields = []) {
  if (!source || typeof source !== 'object' || !fields.length) return {};
  const out = {};
  fields.forEach((field) => {
    const key = trimAutomationText(field);
    if (!key || !Object.prototype.hasOwnProperty.call(source, key)) return;
    out[key] = source[key];
  });
  return out;
}

function automationAiOmitContextFields(source = {}, fields = []) {
  if (!source || typeof source !== 'object') return source;
  if (!fields.length) return source;
  const omit = new Set(fields.map((field) => trimAutomationText(field)).filter(Boolean));
  if (!omit.size) return source;
  const out = {};
  Object.entries(source).forEach(([key, value]) => {
    if (!omit.has(key)) out[key] = value;
  });
  return out;
}

function buildAutomationAiContextOutput(context = {}, nodeData = {}) {
  const sourceText = trimAutomationText(context.text || context.message || context.caption || context.value || '');
  const transformed = trimAutomationText(context.transform || nodeData.transform)
    ? automationAiApplyTextTransforms(sourceText, context.transform || nodeData.transform)
    : { text: sourceText, applied: [] };
  const explicitContext = automationParseMaybeJson(context.context || nodeData.context, null);
  const includeFields = automationAiFieldList(context.includeFields || nodeData.includeFields || context.fields || nodeData.fields);
  const excludeFields = automationAiFieldList(context.excludeFields || nodeData.excludeFields);
  const defaultContext = {
    text: transformed.text || sourceText,
    chatId: context.chatId,
    sender: context.sender,
    senderDirectJid: context.senderDirectJid,
    phone: context.phone,
    isGroup: context.isGroup,
    fromMe: context.fromMe,
    mediaType: context.mediaType,
    type: context.type,
    caption: context.caption,
    flowId: context.flowId,
    contextKey: context.contextKey,
    pendingData: context.pendingData,
    pendingType: context.pendingType,
    pendingRoute: context.pendingRoute,
    pendingMissing: context.pendingMissing,
    pendingText: context.pendingText,
    memorySummary: context.memorySummary,
    schemaJson: context.schemaJson,
    flowVariables: context.flowVariables,
  };
  const baseContext = explicitContext && typeof explicitContext === 'object'
    ? explicitContext
    : (includeFields.length ? automationAiPickContextFields(context, includeFields) : defaultContext);
  const filteredContext = automationAiOmitContextFields(baseContext, excludeFields);
  const compactData = automationAiCompactValue(filteredContext, automationAiCompactOptions(context, nodeData));
  const compactText = automationAiStringify(compactData);
  return {
    result: compactText && compactText !== '{}' ? 'context ready' : 'no context',
    contextJson: compactData,
    contextText: compactText,
    contextKeys: compactData && typeof compactData === 'object' && !Array.isArray(compactData) ? Object.keys(compactData) : [],
    compactContext: compactData,
    compactData,
    compactText,
    transformedText: transformed.text,
    hasContext: Boolean(compactText && compactText !== '{}'),
  };
}

function buildAutomationAiTransformOutput(context = {}, nodeData = {}) {
  const sourceText = trimAutomationText(context.text || context.message || context.caption || context.value || '');
  const transform = trimAutomationText(context.transform || nodeData.transform || 'trim, normalize_whitespace');
  const transformed = automationAiApplyTextTransforms(sourceText, transform);
  const explicitContext = automationParseMaybeJson(context.context || nodeData.context, null);
  const compactSource = explicitContext || context.compactData || context.responseJson || context.responseData || context.memorySummary || context.pendingContext || {
    text: transformed.text,
    chatId: context.chatId,
    sender: context.sender,
    senderDirectJid: context.senderDirectJid,
    phone: context.phone,
    isGroup: context.isGroup,
    mediaType: context.mediaType,
    type: context.type,
    pendingData: context.pendingData,
    pendingType: context.pendingType,
    pendingRoute: context.pendingRoute,
    pendingMissing: context.pendingMissing,
    pendingText: context.pendingText,
    memorySummary: context.memorySummary,
    flowVariables: context.flowVariables,
  };
  const compactData = automationAiCompactValue(compactSource, automationAiCompactOptions(context, nodeData));
  const compactText = automationAiStringify(compactData);
  return {
    result: transformed.text || sourceText ? 'transformed input' : 'no text',
    text: transformed.text,
    transformedText: transformed.text,
    originalText: sourceText,
    transformRules: transformed.applied,
    compactContext: compactData,
    compactData,
    compactText,
    hasText: Boolean(transformed.text || sourceText),
  };
}

function aiConfigLineForModule(context = {}, nodeData = {}) {
  const responseFormat = trimAutomationText(context.responseFormat || nodeData.responseFormat);
  if (responseFormat === 'text') return 'Output format: plain text.';
  return 'Output format: JSON object when possible.';
}

async function runAutomationAiText({ provider = 'openai', apiKey, accountId = '', model, system, user, responseJson = false, maxTokens, temperature }) {
  const providerId = normalizeAutomationAiProvider(provider);
  const providerConfig = AUTOMATION_AI_PROVIDER_CONFIG[providerId] || AUTOMATION_AI_PROVIDER_CONFIG.openai;
  const key = trimAutomationText(apiKey || '');
  if (!key) return '';
  const resolvedAccountId = trimAutomationText(accountId || '');
  const endpoint = providerConfig.endpoint({ accountId: resolvedAccountId });
  if (!endpoint) throw new Error(`${providerConfig.label} account ID is required`);
  const requestHeaders = {
    Authorization: `Bearer ${key}`,
    'Content-Type': 'application/json',
  };
  if (providerId === 'openrouter') {
    requestHeaders['X-Title'] = 'WhatsApi Automation';
  }
  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), AUTOMATION_AI_TIMEOUT_MS) : null;
  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: requestHeaders,
      signal: controller?.signal,
      body: JSON.stringify({
        model: trimAutomationText(model) || providerConfig.defaultModel,
        messages: [
          { role: 'system', content: trimAutomationText(system) || 'You are a concise WhatsApp automation assistant.' },
          { role: 'user', content: trimAutomationText(user) },
        ],
        temperature: normalizeAutomationAiTemperature(temperature),
        max_tokens: normalizeAutomationAiMaxTokens(maxTokens),
        ...(responseJson && providerId !== 'cloudflare' ? { response_format: { type: 'json_object' } } : {}),
      }),
    });
    const responseText = await response.text().catch(() => '');
    const data = parseAutomationJson(responseText, null);
    if (!response.ok) {
      throw new Error(automationAiProviderErrorMessage(data, `${providerConfig.label} request failed with ${response.status}`));
    }
    return automationAiTextFromProviderResponse(data || responseText);
  } catch (error) {
    if (error?.name === 'AbortError') throw new Error(`${providerConfig.label} request timed out after ${AUTOMATION_AI_TIMEOUT_MS}ms`);
    throw error;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function normalizeAutomationMessageKey(rawMessage, fallbackChatId = '', fallbackSender = '') {
  const key = rawMessage?.key || {};
  const remoteJid = normalizeJid(key.remoteJid || fallbackChatId);
  if (!key.id || !remoteJid) return null;
  return {
    id: String(key.id),
    remoteJid,
    fromMe: !!key.fromMe,
    participant: normalizeJid(key.participant || fallbackSender) || undefined,
  };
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

const CONTACT_NUMBER_CHANGE_STUB_TYPES = new Set(['GROUP_PARTICIPANT_CHANGE_NUMBER', 'INDIVIDUAL_CHANGE_NUMBER']);
const CONTACT_NUMBER_CHANGE_DUPLICATE_WINDOW_MS = 10 * 60 * 1000;

function numberChangeIdentityValue(value) {
  if (!value) return '';
  if (typeof value === 'object') {
    return pickProjectionText(
      value.jid,
      value.id,
      value.participant,
      value.user,
      value.lid,
      value.phoneNumber,
      value.pn,
      value.phone
    );
  }
  return pickProjectionText(value);
}

function projectionSystemActorValue(value) {
  if (!value) return null;
  if (typeof value === 'object') {
    const actorId = pickProjectionText(
      value.jid,
      value.id,
      value.participant,
      value.user,
      value.lid,
      value.pnJid,
      value.pn,
      value.phoneNumber,
      value.phone
    );
    const actorJid = normalizeJid(actorId);
    const actorLid = normalizeJid(value.lid || (isLidUser(actorJid) ? actorJid : ''));
    const actorPnJid = normalizeProjectionDirectPnJid(
      value.pnJid || value.pn || value.phoneNumber || value.phone || (!isLidUser(actorJid) ? actorJid : ''),
      actorLid
    );
    const actorPhone = normalizeProjectionDirectPhone(
      value.phoneNumber || value.phone || value.pn || actorPnJid || (!isLidUser(actorJid) ? actorJid : ''),
      actorLid
    );
    const actorName = pickProjectionIdentityText(
      value.displayName,
      value.display_name,
      value.name,
      value.notify,
      value.notify_name,
      value.verifiedName,
      value.verified_name
    );
    if (!actorJid && !actorLid && !actorPnJid && !actorPhone && !actorName) return null;
    return {
      jid: actorJid || '',
      lid: actorLid || '',
      pnJid: actorPnJid || '',
      phone: actorPhone || '',
      name: actorName || '',
      notify: pickProjectionIdentityText(value.notify, value.notify_name) || '',
      verifiedName: pickProjectionIdentityText(value.verifiedName, value.verified_name) || '',
      profilePicture: pickProjectionText(value.profilePicture, value.profilePicUrl, value.profile_picture, value.imgUrl) || '',
    };
  }
  const actorJid = normalizeJid(value);
  if (!actorJid) return null;
  return {
    jid: actorJid,
    lid: isLidUser(actorJid) ? actorJid : '',
    pnJid: normalizeProjectionDirectPnJid(actorJid, isLidUser(actorJid) ? actorJid : '') || '',
    phone: normalizeProjectionDirectPhone(actorJid, isLidUser(actorJid) ? actorJid : '') || '',
    name: '',
    notify: '',
    verifiedName: '',
    profilePicture: '',
  };
}

const SELF_ACTOR_SYSTEM_STUB_TYPES = new Set([
  'GROUP_PARTICIPANT_LEAVE',
]);

function inferSystemActorFromRawMessage(raw = {}) {
  const stubType = projectionStubTypeName(raw?.messageStubTypeName, raw?.messageStubType);
  if (!SELF_ACTOR_SYSTEM_STUB_TYPES.has(stubType)) return null;
  const params = Array.isArray(raw?.messageStubParameters) ? raw.messageStubParameters : [];
  return projectionSystemActorValue(params[0]);
}

function numberChangeEndpointKey(value) {
  const raw = numberChangeIdentityValue(value);
  if (!raw) return '';
  const normalized = normalizeJid(raw);
  const digits = normalizeAutomationPhone(normalized || raw);
  if (digits) return `phone:${digits}`;
  return (normalized || raw).toLowerCase();
}

function extractContactNumberChangeFromMessage(message) {
  const stubType = trimAutomationText(
    message?.content?.stubType
    || message?.raw?.messageStubTypeName
    || message?.raw?.messageStubType
  ).toUpperCase();
  if (!CONTACT_NUMBER_CHANGE_STUB_TYPES.has(stubType)) return null;

  const rawParameters = Array.isArray(message?.content?.parameters)
    ? message.content.parameters
    : (Array.isArray(message?.raw?.messageStubParameters) ? message.raw.messageStubParameters : []);
  const parameterValues = rawParameters.map((item) => numberChangeIdentityValue(item)).filter(Boolean);

  const senderJid = normalizeJid(
    message?.sender
    || message?.key?.participantAlt
    || message?.key?.participant
    || message?.raw?.key?.participantAlt
    || message?.raw?.key?.participant
    || message?.raw?.participantAlt
    || message?.raw?.participant
  );
  const alternateJid = normalizeJid(message?.raw?.key?.participantAlt || message?.raw?.participantAlt || '');
  const oldJid = normalizeJid(parameterValues[0]);
  const newJid = stubType === 'INDIVIDUAL_CHANGE_NUMBER'
    ? normalizeJid(parameterValues[1] || senderJid)
    : normalizeJid(senderJid || parameterValues[1]);
  const oldJids = [...new Set([oldJid].filter(Boolean))];
  const oldPhones = [...new Set(oldJids.map((value) => normalizeAutomationPhone(value)).filter(Boolean))];

  const newPhone = normalizeAutomationPhone(message?.senderPhone || alternateJid || newJid);
  const contactId = alternateJid || newJid || senderJid;
  const chatId = normalizeJid(message?.chatId || message?.key?.remoteJid || message?.raw?.key?.remoteJid);
  const messageId = trimAutomationText(message?.id || message?.key?.id || message?.raw?.key?.id);
  const oldKey = numberChangeEndpointKey(oldJid || parameterValues[0]);
  const newKey = numberChangeEndpointKey(newJid || parameterValues[1] || senderJid);
  if (!oldKey || !newKey || oldKey === newKey) return null;
  const pairKey = [oldKey, newKey].sort().join('|');

  return {
    chatId,
    sender: contactId,
    contactId,
    newJid,
    newPhone,
    oldJid,
    oldPhone: oldPhones[0] || null,
    oldJids,
    oldPhones,
    messageId,
    stubType,
    dedupeKey: `${chatId || ''}|${pairKey}`,
    text: trimAutomationText(message?.text || ''),
    rawMessage: message?.raw || null,
  };
}

function pickProjectionText(...values) {
  for (const value of values) {
    const text = trimAutomationText(value);
    if (text) return text;
  }
  return null;
}

function projectionMessageTextValue(value) {
  if (typeof value === 'string') return trimAutomationText(value);
  if (!value || typeof value !== 'object') return null;
  return pickProjectionText(
    value.text,
    value.displayText,
    value.title,
    value.description,
    value.hydratedContentText,
    value.hydratedTitleText,
    value.hydratedFooterText,
    value.fallbackLg,
    value.fallbackLc,
    Array.isArray(value.params) ? value.params.join(' ') : null
  );
}

function projectionInteractiveHeaderContent(content = null) {
  const header = content?.header;
  if (!header || typeof header !== 'object') return null;
  return header.documentMessage
    || header.imageMessage
    || header.videoMessage
    || header.locationMessage
    || null;
}

function projectionEnumName(values, value) {
  if (value == null || !values) return null;
  if (typeof value === 'string' && value.trim()) {
    const text = value.trim();
    if (/^\d+$/.test(text) && values[text] != null) {
      return trimAutomationText(values[text]) || null;
    }
    return text;
  }
  return values[value] != null ? trimAutomationText(values[value]) || null : null;
}

function projectionStubTypeName(...values) {
  for (const value of values) {
    const name = projectionEnumName(proto?.WebMessageInfo?.StubType, value);
    if (name) return name;
  }
  return null;
}

function projectionSystemPreviewText(message = {}) {
  const stubType = projectionStubTypeName(
    message?.content?.stubType,
    message?.raw?.messageStubTypeName,
    message?.raw?.messageStubType
  );
  const text = pickProjectionText(message?.text, message?.caption);
  if (text && !/^\d+$/.test(text)) return text;
  if (stubType) return projectionFriendlyStubLabel(stubType);
  return text || null;
}

/* WhatsApp Web renders protocol stubs as human sentences, never as raw
 * enum names ("CHANGE_USERNAME" etc.). Match that language for the chat
 * list preview; unknown types fall back to a quiet ellipsis-dash. */
function projectionFriendlyStubLabel(stubType) {
  const labels = {
    CHANGE_USERNAME: 'Changed their username',
    GROUP_PARTICIPANT_ADD: 'Added a member',
    GROUP_PARTICIPANT_REMOVE: 'Removed a member',
    GROUP_PARTICIPANT_LEAVE: 'Left the group',
    GROUP_PARTICIPANT_PROMOTE: 'Promoted a member to admin',
    GROUP_PARTICIPANT_DEMOTE: 'Demoted an admin',
    GROUP_PARTICIPANT_LINKED_GROUP_JOIN: 'Joined via invite link',
    GROUP_PARTICIPANT_INVITE: 'Sent an invite',
    GROUP_CREATE: 'Created the group',
    GROUP_NAME_CHANGE: 'Changed the group name',
    GROUP_SUBJECT_CHANGE: 'Changed the group name',
    GROUP_ICON_CHANGE: 'Changed the group photo',
    GROUP_DESCRIPTION_CHANGE: 'Changed the group description',
    GROUP_ANNOUNCEMENT_MODE_ON: 'Only admins can send messages',
    GROUP_ANNOUNCEMENT_MODE_OFF: 'All members can send messages',
    GROUP_MEMBERSHIP_JOIN_APPROVAL_ON: 'Join approval required',
    GROUP_MEMBERSHIP_JOIN_APPROVAL_OFF: 'Join approval not required',
    DISAPPEARING_MODE: 'Turned on disappearing messages',
    CIPHERTEXT: 'Secure message',
    E2E_ENCRYPTED: 'Secure message',
    E2E_ENCRYPTED_NOW: 'Secure message',
    BIZ_COEX_PRIVACY_TRANSITION: 'Privacy update',
    BIZ_COEX_PRIVACY_INIT: 'Privacy update',
    BIZ_PRIVACY_MODE_TO_FB: 'Privacy update',
    BIZ_PRIVACY_MODE_INIT_FB: 'Privacy update',
    PROTOCOL_MESSAGE: 'Protocol message',
    REVOKE: 'Deleted a message',
    PEPPY_VOTE: 'Voted in a poll',
    CALL: 'Call',
    CALL_STARTED: 'Started a call',
    COMMUNITY_CREATE: 'Created the community',
    NEWSLETTER_CREATE: 'Created a channel',
    DECR_QUANTITY: 'Updated a cart item',
    INCR_QUANTITY: 'Updated a cart item',
    GROUP_PARTICIPANT_CHANGE_NUMBER: 'Changed their phone number',
    GROUP_MEMBERSHIP_JOIN_APPROVAL_REQUEST: 'Asked to join the group',
    GROUP_MEMBERSHIP_JOIN_APPROVAL_MODE: 'Updated join approval',
    SUGGESTED_SUBGROUP_ANNOUNCE: 'Announced a subgroup',
    CHANGE_EPHEMERAL_SETTING: 'Changed disappearing messages',
    INDIVIDUAL_CHANGE_NUMBER: 'Changed their phone number',
    COMMUNITY_LINK_SIBLING_GROUP: 'Linked a sibling group',
    COMMUNITY_LINK_SUB_GROUP: 'Linked a subgroup',
  };
  return labels[stubType] || '—';
}

function pickProjectionIdentityText(...values) {
  const text = pickProjectionText(...values);
  return text && !isWeakIdentityLabel(text) ? text : null;
}

// Business accounts stamp verifiedName into the contextInfo of the messages
// they send. WhatsApp Web lifts it into the chat header; this helper lets the
// message projection do the same for proj_contact_unified.verified_name.
function projectionVerifiedNameFromRaw(raw = {}) {
  const root = raw?.message || {};
  return pickProjectionIdentityText(
    root?.contextInfo?.verifiedName,
    root?.extendedTextMessage?.contextInfo?.verifiedName,
    root?.imageMessage?.contextInfo?.verifiedName,
    root?.videoMessage?.contextInfo?.verifiedName,
    root?.documentMessage?.contextInfo?.verifiedName,
    root?.audioMessage?.contextInfo?.verifiedName,
    root?.stickerMessage?.contextInfo?.verifiedName,
    root?.templateMessage?.contextInfo?.verifiedName,
    root?.templateMessage?.hydratedTemplate?.contextInfo?.verifiedName,
    root?.buttonsMessage?.contextInfo?.verifiedName,
    root?.listMessage?.contextInfo?.verifiedName,
    root?.interactiveMessage?.contextInfo?.verifiedName,
    root?.contactMessage?.contextInfo?.verifiedName,
    root?.locationMessage?.contextInfo?.verifiedName,
    root?.liveLocationMessage?.contextInfo?.verifiedName,
    root?.pollCreationMessage?.contextInfo?.verifiedName,
  ) || '';
}

function projectionPhoneLikeLabel(value) {
  return isPhoneLikeIdentityLabel(value);
}

function projectionMeaningfulName(...values) {
  return pickIdentityNameText(...values);
}

function projectionContactNameCandidate(input = {}) {
  const source = String(input.nameSource || input.identitySource || input.source || '').trim().toLowerCase();
  const isSavedContactSource = ['contact-sync', 'saved-contact', 'phone-contact', 'local-contact', 'dashboard-contact'].includes(source);
  const savedName = projectionMeaningfulName(input.display_name, input.displayName, input.name);
  if (source === 'browser-cache' && String(savedName || '').trim().startsWith('~')) return { name: null, rank: 0 };
  if (savedName && isSavedContactSource) return { name: savedName, rank: 100 };
  if (savedName) return { name: savedName, rank: 60 };
  return { name: null, rank: 0 };
}

function stripProjectionSecondaryIdentityMarker(value) {
  const text = String(value || '').trim();
  return text.startsWith('~') ? text.slice(1).trim() : text;
}

function projectionBrowserCacheSecondaryName(input = {}) {
  const source = String(input.source || input.nameSource || input.identitySource || '').trim().toLowerCase();
  if (source !== 'browser-cache') return '';
  const text = String(input.display_name || input.displayName || input.name || '').trim();
  return text.startsWith('~') ? stripProjectionSecondaryIdentityMarker(text) : '';
}

function projectionCentralIdentityName(projectedContact = null) {
  if (!projectedContact || typeof projectedContact !== 'object') return null;
  return pickIdentityDisplayName(projectedContact);
}

function projectionChatKind(value) {
  const normalized = normalizeJid(value);
  if (!normalized) return null;
  if (isJidGroup(normalized)) return 'group';
  if (isJidNewsletter(normalized)) return 'newsletter';
  if (isJidStatusBroadcast(normalized)) return 'status';
  if (normalized.endsWith('@broadcast')) return 'broadcast';
  return 'direct';
}

function projectionMessageType(contentType, root = {}) {
  switch (contentType) {
    case 'conversation':
    case 'extendedTextMessage':
      return 'text';
    case 'imageMessage':
      return 'image';
    case 'videoMessage':
      return root?.videoMessage?.ptv ? 'video_note' : 'video';
    case 'ptvMessage':
      return 'video_note';
    case 'audioMessage':
      return root?.audioMessage?.ptt ? 'ptt' : 'audio';
    case 'documentMessage':
      return 'document';
    case 'stickerMessage':
      return 'sticker';
    case 'contactMessage':
      return 'contact';
    case 'contactsArrayMessage':
      return 'contacts';
    case 'buttonsMessage':
      return 'buttons';
    case 'buttonsResponseMessage':
    case 'templateButtonReplyMessage':
      return 'button_reply';
    case 'listMessage':
      return 'list';
    case 'listResponseMessage':
      return 'list_reply';
    case 'locationMessage':
    case 'liveLocationMessage':
      return 'location';
    case 'pollCreationMessage':
    case 'pollCreationMessageV2':
    case 'pollCreationMessageV3':
      return 'poll';
    case 'pollUpdateMessage':
      return 'poll_vote';
    case 'reactionMessage':
      return 'reaction';
    case 'protocolMessage':
      return 'protocol';
    case 'eventMessage':
      return 'event';
    case 'eventResponseMessage':
      return 'event_response';
    case 'templateMessage':
      return 'template';
    case 'interactiveMessage':
      return 'interactive';
    default:
      return pickProjectionText(contentType) || 'unknown';
  }
}

function hasProjectionTimelineContent(raw, contentType) {
  return !!contentType || raw?.messageStubType != null;
}

const PROJECTION_HIDDEN_TRANSPORT_MESSAGE_TYPES = new Set([
  'encEventResponseMessage',
  'secretEncryptedMessage',
]);

// Protocol stubs WhatsApp Web renders as NOTHING — neither a timeline bubble
// nor a chat-list entry. E2E_ENCRYPTED / E2E_ENCRYPTED_NOW are encryption
// session envelopes, CIPHERTEXT is an undecryptable placeholder, and the
// BIZ_COEX_PRIVACY_* / BIZ_PRIVACY_MODE_* family are business-account
// privacy transitions. Letting them create chats or contacts pollutes the
// chat list with hundreds of nameless "LID <digits>" shells (observed:
// 339 stub-only chats of 751 — 45% of the list — vs WhatsApp Web parity).
const INVISIBLE_PROTOCOL_STUB_TYPES = new Set([
  'E2E_ENCRYPTED',
  'E2E_ENCRYPTED_NOW',
  'CIPHERTEXT',
  'BIZ_COEX_PRIVACY_TRANSITION',
  'BIZ_COEX_PRIVACY_INIT',
  'BIZ_PRIVACY_MODE_TO_FB',
  'BIZ_PRIVACY_MODE_INIT_FB',
]);

function isInvisibleProtocolStubRaw(raw = {}) {
  if (raw?.messageStubType == null && !raw?.messageStubTypeName) return false;
  const stubType = projectionStubTypeName(raw?.messageStubTypeName, raw?.messageStubType);
  if (!stubType || !INVISIBLE_PROTOCOL_STUB_TYPES.has(stubType)) return false;
  const root = normalizeMessageContent(raw.message) || raw.message || {};
  return !getContentType(root); // a stub WITH content is a visible system event
}

function isProjectionTransportOnlyMessage(message) {
  const raw = message?.raw && message.raw.key ? message.raw : message;
  if (!raw || typeof raw !== 'object') return false;
  const root = normalizeMessageContent(raw.message) || raw.message || {};
  const contentType = getContentType(root) || '';
  if (PROJECTION_HIDDEN_TRANSPORT_MESSAGE_TYPES.has(contentType)) return true;
  const protocolType = projectionEnumName(proto?.Message?.ProtocolMessage?.Type, root?.protocolMessage?.type);
  return protocolType === 'MESSAGE_EDIT';
}

function isProjectionInfrastructureOnlyMessage(message) {
  const raw = message?.raw && message.raw.key ? message.raw : message;
  if (!raw || typeof raw !== 'object') return false;
  // Pure protocol envelope (no user-visible content, invisible stub type):
  // never store it, never let it create a chat or a contact.
  if (isInvisibleProtocolStubRaw(raw)) return true;
  if (!raw.message) return false;
  const root = normalizeMessageContent(raw.message) || raw.message || {};
  return !hasProjectionTimelineContent(raw, getContentType(root) || '');
}

function normalizeProjectionDirectJid(value) {
  const normalized = normalizeJid(value);
  if (!normalized) return '';
  if (isLidUser(normalized) || isJidGroup(normalized) || isJidNewsletter(normalized) || isJidStatusBroadcast(normalized) || normalized.endsWith('@broadcast')) {
    return '';
  }
  return jidNormalizedUser(normalized) || normalized;
}

function normalizeProjectionDirectPnJid(value, lidJid = '') {
  const raw = String(value || '').trim();
  const normalized = normalizeProjectionDirectJid(raw);
  if (!normalized) return '';
  const digits = phoneDigits(normalized || raw);
  const lidUser = isLidUser(lidJid) ? String(lidJid).replace(/@.*/, '') : '';
  if (lidUser && digits && digits === lidUser) return '';
  return normalized;
}

function normalizeProjectionDirectPhone(value, lidJid = '') {
  const raw = String(value || '').trim();
  if (!raw) return '';
  const normalized = normalizeJid(raw);
  if (normalized && isLidUser(normalized)) return '';
  const digits = normalizeAutomationPhone(raw);
  const lidUser = isLidUser(lidJid) ? String(lidJid).replace(/@.*/, '') : '';
  if (lidUser && digits === lidUser) return '';
  return digits;
}

function projectionDirectPnAliasForLid(remoteJid, remoteJidAlt) {
  const lidJid = normalizeJid(remoteJid);
  if (!isLidUser(lidJid)) return '';
  return normalizeProjectionDirectPnJid(remoteJidAlt, lidJid);
}

function projectionChatIdFromMessageKey(key = {}, fallbackChatId = '') {
  const rawChatId = normalizeJid(key?.remoteJid || fallbackChatId || '');
  if (!rawChatId) return '';
  const directPnAlias = projectionDirectPnAliasForLid(rawChatId, key?.remoteJidAlt);
  return directPnAlias || rawChatId;
}

function normalizeProjectionTimestamp(value, fallback = Date.now()) {
  const numeric = Number(value);
  if (Number.isFinite(numeric) && numeric > 1e12) return Math.floor(numeric);
  if (Number.isFinite(numeric) && numeric > 0) return Math.floor(numeric * 1000);
  return Math.floor(Number(fallback) || Date.now());
}

function eventTimestampMs(value) {
  const numeric = typeof value?.toNumber === 'function' ? value.toNumber() : Number(value);
  if (Number.isFinite(numeric) && numeric > 1e12) return Math.floor(numeric);
  if (Number.isFinite(numeric) && numeric > 0) return Math.floor(numeric * 1000);
  return 0;
}

function isEventResponseClosed(eventContent = {}) {
  if (eventContent?.isCanceled) return true;
  const cutoff = eventTimestampMs(eventContent?.endTime) || eventTimestampMs(eventContent?.startTime);
  return !!cutoff && cutoff < Date.now();
}

function normalizeEventResponseProjectionType(value) {
  const raw = value && typeof value === 'object'
    ? (value.eventResponse ?? value.response ?? value.type ?? value.name ?? value.value)
    : value;
  const numeric = typeof raw?.toNumber === 'function' ? raw.toNumber() : Number(raw);
  if (numeric === 1) return 'GOING';
  if (numeric === 2) return 'NOT_GOING';
  if (numeric === 3) return 'MAYBE';
  const text = pickProjectionText(raw).toUpperCase();
  if (text === 'GOING') return 'GOING';
  if (text === 'NOT_GOING') return 'NOT_GOING';
  if (text === 'MAYBE') return 'MAYBE';
  return '';
}

function projectionBinary(value) {
  if (!value) return value;
  if (Buffer.isBuffer(value) || value instanceof Uint8Array) return Buffer.from(value);
  if (value?.type === 'Buffer') {
    if (Array.isArray(value.data)) return Buffer.from(value.data);
    if (typeof value.data === 'string') return Buffer.from(value.data, 'base64');
  }
  if (typeof value === 'string') return Buffer.from(value, 'base64');
  return value;
}

function projectionSecretEncryptedTypeName(value) {
  return projectionEnumName(proto?.Message?.SecretEncryptedMessage?.SecretEncType, value);
}

function normalizeProjectionContact(input = {}) {
  const rawId = normalizeJid(input.id || input.jid || input.contactId || input.sender || '');
  const lidJid = normalizeJid(input.lid || input.accountLid || (String(rawId).endsWith('@lid') ? rawId : ''));
  const pnJid = normalizeProjectionDirectPnJid(
    input.phoneNumber
    || input.phone
    || input.pn
    || input.pnJid
    || (!String(rawId).endsWith('@lid') ? rawId : ''),
    lidJid
  );
  const canonicalJid = normalizeProjectionDirectPnJid(input.canonicalJid || pnJid || (!isLidUser(rawId) ? rawId : ''), lidJid);
  const phone = normalizeProjectionDirectPhone(input.phoneNumber || input.phone || input.pn || pnJid || (!isLidUser(rawId) ? rawId : ''), lidJid);
  const canonicalId = canonicalJid || lidJid || (phone ? `phone:${phone}` : '');
  if (!canonicalId) return null;
  const displayNameCandidate = projectionContactNameCandidate(input);
  const isSecondaryIdentityName = displayNameCandidate.name && displayNameCandidate.rank < 100;
  const displayName = isSecondaryIdentityName ? null : displayNameCandidate.name;
  const displayNameRank = isSecondaryIdentityName ? 0 : displayNameCandidate.rank;
  const identifiers = [
    { value: canonicalJid, type: 'jid' },
    { value: pnJid, type: 'pn_jid' },
    { value: lidJid, type: 'lid_jid' },
    { value: phone, type: 'phone' },
  ].filter((item) => item.value);
  return {
    contactUid: canonicalId,
    canonicalId,
    canonicalJid: canonicalJid || null,
    pnJid: pnJid || null,
    lidJid: lidJid || null,
    phone: phone || null,
    displayName,
    displayNameRank,
    shortName: projectionMeaningfulName(input.shortName, input.short, input.short_name),
    pushName: projectionMeaningfulName(
      input.pushName,
      input.push_name,
      input.notify,
      input.notify_name,
      projectionBrowserCacheSecondaryName(input),
      isSecondaryIdentityName ? displayNameCandidate.name : null
    ),
    verifiedName: projectionMeaningfulName(input.verifiedName, input.verified_name),
    about: pickProjectionText(input.about, input.status),
    profilePicture: pickProjectionText(input.profilePicture, input.profilePicUrl, input.imgUrl, input.picture),
    isBusiness: input.isBusiness || input.businessProfile || input.verifiedName ? 1 : 0,
    identifiers,
  };
}

function buildAutomationVcard(displayName, phone) {
  const safeName = trimAutomationText(displayName) || 'Contact';
  const digits = normalizeAutomationPhone(phone);
  return [
    'BEGIN:VCARD',
    'VERSION:3.0',
    `FN:${safeName}`,
    `TEL;type=CELL;type=VOICE;waid=${digits}:${digits ? `+${digits}` : ''}`,
    'END:VCARD',
  ].join('\n');
}

function interpolateAutomationTemplate(value, context, specialResolver = null) {
  const text = String(value == null ? '' : value);
  const exact = text.match(/^\s*(?:\{\{\s*([\w.[\]]+)\s*\}\}|\{\s*([\w.[\]]+)\s*\})\s*$/);
  if (exact) {
    const pathExpr = exact[1] || exact[2] || '';
    const current = automationValueAtPath(context, pathExpr);
    if (current != null) return current;
    const special = typeof specialResolver === 'function' ? specialResolver(pathExpr) : undefined;
    return special == null ? '' : special;
  }
  return text
    .replace(/\{\{\s*([\w.[\]]+)\s*\}\}/g, (_match, pathExpr) => {
      const current = automationValueAtPath(context, pathExpr);
      const special = current == null && typeof specialResolver === 'function' ? specialResolver(pathExpr) : undefined;
      return automationTemplateValueToString(current == null ? special : current);
    })
    .replace(/(^|[^{])\{\s*([\w.[\]]+)\s*\}(?!\})/g, (_match, prefix, pathExpr) => {
      const current = automationValueAtPath(context, pathExpr);
      const special = current == null && typeof specialResolver === 'function' ? specialResolver(pathExpr) : undefined;
      return `${prefix}${automationTemplateValueToString(current == null ? special : current)}`;
    });
}

function resolveAutomationTemplateValue(value, context, specialResolver = null) {
  if (typeof value === 'string') return interpolateAutomationTemplate(value, context, specialResolver);
  if (Array.isArray(value)) return value.map((item) => resolveAutomationTemplateValue(item, context, specialResolver));
  if (value && typeof value === 'object') {
    const resolved = {};
    for (const [key, item] of Object.entries(value)) {
      resolved[key] = resolveAutomationTemplateValue(item, context, specialResolver);
    }
    return resolved;
  }
  return value;
}

function automationConfiguredMessageText(context = {}, nodeData = {}) {
  const hasConfiguredMessage = Object.prototype.hasOwnProperty.call(nodeData || {}, 'message');
  const message = trimAutomationText(context.message);
  if (message) return message;
  const fallbackMessage = trimAutomationText(context.fallbackMessage);
  if (fallbackMessage) return fallbackMessage;
  const fallbackText = trimAutomationText(context.fallbackText);
  if (fallbackText) return fallbackText;
  if (hasConfiguredMessage) return '';
  return trimAutomationText(context.text || context.value);
}

function automationHttpCacheTtlMs(context = {}) {
  const raw = context.cacheTtlMs ?? context.httpCacheTtlMs ?? context.cacheMs;
  const secondsRaw = context.cacheTtlSeconds ?? context.httpCacheTtlSeconds ?? context.cacheSeconds;
  const ttl = raw != null && trimAutomationText(raw) !== ''
    ? Number(raw)
    : Number(secondsRaw) * 1000;
  if (!Number.isFinite(ttl) || ttl <= 0) return 0;
  return Math.min(Math.max(Math.floor(ttl), 1000), AUTOMATION_HTTP_CACHE_MAX_TTL_MS);
}

function automationHasHttpCacheTtlConfig(source = {}) {
  return !!(source && typeof source === 'object' && [
    'cacheTtlMs',
    'httpCacheTtlMs',
    'cacheMs',
    'cacheTtlSeconds',
    'httpCacheTtlSeconds',
    'cacheSeconds',
  ].some((key) => Object.prototype.hasOwnProperty.call(source, key) && trimAutomationText(source[key]) !== ''));
}

function automationHttpCacheContext(context = {}, nodeData = {}) {
  const out = {};
  [
    'cacheTtlMs',
    'httpCacheTtlMs',
    'cacheMs',
    'cacheTtlSeconds',
    'httpCacheTtlSeconds',
    'cacheSeconds',
    'cacheKey',
    'httpCacheKey',
  ].forEach((key) => {
    if (Object.prototype.hasOwnProperty.call(nodeData || {}, key)) out[key] = context[key];
  });
  return out;
}

function automationHttpCacheKey(method = '', url = '', bodyValue = undefined, context = {}) {
  const custom = trimAutomationText(context.cacheKey || context.httpCacheKey);
  if (custom) return custom;
  const bodyPart = String(method || '').toUpperCase() === 'GET' ? '' : safeAutomationJson(bodyValue);
  return `${String(method || '').toUpperCase()} ${trimAutomationText(url)} ${bodyPart}`;
}

function cloneAutomationHttpCacheValue(value) {
  if (value == null || typeof value !== 'object') return value;
  try {
    return JSON.parse(JSON.stringify(value));
  } catch {
    return value;
  }
}

const AUTOMATION_DB_TABLES = {
  proj_message_info: {
    columns: new Set(['chat_id', 'message_id', 'ai_type', 'route', 'confidence', 'source', 'flow_id', 'node_id', 'response_json', 'updated_at']),
    defaultConflict: ['chat_id', 'message_id'],
  },
};

function automationDbIdentifier(value, kind = 'identifier') {
  const name = trimAutomationText(value);
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) throw new Error(`Invalid DB ${kind}: ${name || '(empty)'}`);
  return name;
}

function automationDbTableConfig(tableName) {
  const name = automationDbIdentifier(tableName, 'table');
  const config = AUTOMATION_DB_TABLES[name];
  if (!config) throw new Error(`DB table is not allowed: ${name}`);
  return { name, config };
}

function automationDbParseObject(value, fallback = {}) {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value;
  const parsed = parseAutomationJson(value, null);
  return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : fallback;
}

function automationDbParseList(value, fallback = []) {
  if (Array.isArray(value)) return value.map((item) => trimAutomationText(item)).filter(Boolean);
  return String(value || '')
    .split(/\r?\n|,/)
    .map((item) => trimAutomationText(item))
    .filter(Boolean);
}

function automationDbNormalizeValue(tableName, column, value) {
  if (value == null) return null;
  if (tableName === 'proj_message_info') {
    if (column === 'chat_id') return normalizeJid(value);
    if (column === 'message_id' || column === 'route' || column === 'source' || column === 'node_id') return trimAutomationText(value);
    if (column === 'ai_type') return trimAutomationText(value).toLowerCase().replace(/[\s-]+/g, '_');
    if (column === 'confidence') {
      const numberValue = Number(value);
      return Number.isFinite(numberValue) ? numberValue : null;
    }
    if (column === 'flow_id' || column === 'updated_at') {
      const numberValue = Number(value);
      return Number.isFinite(numberValue) ? numberValue : null;
    }
    if (column === 'response_json') return typeof value === 'string' ? trimAutomationText(value) : safeAutomationJson(value);
  }
  if (typeof value === 'string') return trimAutomationText(value);
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  return safeAutomationJson(value);
}

function automationDbNormalizeValues(tableName, config, rawValues = {}) {
  const values = { ...(rawValues || {}) };
  if (Object.prototype.hasOwnProperty.call(values, 'messageType') && !Object.prototype.hasOwnProperty.call(values, 'ai_type')) values.ai_type = values.messageType;
  if (Object.prototype.hasOwnProperty.call(values, 'aiType') && !Object.prototype.hasOwnProperty.call(values, 'ai_type')) values.ai_type = values.aiType;
  delete values.messageType;
  delete values.aiType;
  const out = {};
  for (const [rawColumn, rawValue] of Object.entries(values)) {
    const column = automationDbIdentifier(rawColumn, 'column');
    if (!config.columns.has(column)) throw new Error(`DB column is not allowed for ${tableName}: ${column}`);
    out[column] = automationDbNormalizeValue(tableName, column, rawValue);
  }
  return out;
}

function automationDbWhereClause(tableName, config, rawWhere = {}) {
  const where = automationDbNormalizeValues(tableName, config, rawWhere);
  const columns = Object.keys(where);
  if (!columns.length) throw new Error('whereJson is required for this DB operation');
  return {
    clause: columns.map((column) => `"${column}" = ?`).join(' AND '),
    params: columns.map((column) => where[column]),
  };
}

class SessionRuntime {
  constructor(sessionId, options = {}) {
    this.sessionId = sessionId;
    this.sessionDir = path.join(process.cwd(), 'data', 'sessions', sessionId);
    this.authDir = path.join(this.sessionDir, 'auth');
    this.dbPath = path.join(this.sessionDir, 'session.sqlite');
    this.connectionLockPath = path.join(this.sessionDir, 'connection.lock');

    this.socket = null;
    this.connectPromise = null;
    this.connectionStatus = 'disconnected';
    this.connectionStartedAt = null;
    this.isConnected = false;
    this.qrCode = null;
    this.qrSequence = 0;
    this.qrUpdatedAt = null;
    this.phoneNumber = null;
    this.name = null;
    this.metadata = {};
    this.user = null;
    this.webhooks = [];
    this.reconnectTimer = null;
    this.initialHistoryBackfillTimer = null;
    this.participatingSyncTimer = null;
    this.participatingSyncPromise = null;
    this.reconnectAttempt = 0;
    this.ownPresenceUpdatePromise = Promise.resolve();
    this.lastOwnPresenceSent = null;
    this.ignoredSockets = new WeakSet();
    this.connectionBlockedByReplacement = false;
    this.connectionLockHeld = false;
    this.manualDisconnectRequested = false;
    this.sendQueue = Promise.resolve();
    this.sendHistory = [];
    this.chatSendHistory = new Map();
    this.sendDailyWindowStart = 0;
    this.sendDailyCount = 0;
    this.sendFailureStreak = 0;
    this.sendFailureWindowStart = 0;
    this.sendCooldownUntil = 0;
    this.firstConnectedAt = null;
    this.presenceSubscribedJids = new Map(); // jid -> lastUsedAt (LRU eviction — was a capped Set that locked out permanently)
    this.lastPresenceSubscribedGroupJid = null;
    this.recentContactNumberChangeKeys = new Map();
    this.rawEventAppendCount = 0;
    this.storedMessageHistoryCache = null;
    this.automationFlowCache = { loadedAt: 0, flows: [] };
    this.automationHttpCache = new Map();
    this.automationPendingFollowupTimers = new Map();
    this.automationPendingFollowupDelayMs = AUTOMATION_PENDING_FOLLOWUP_DEBOUNCE_MS;
    // Per-session automation dispatch gate (see dispatchAutomationEvent).
    this.automationDispatchActiveCount = 0;
    this.automationDispatchQueue = [];
    // Dedup ledger for automation dispatch: Baileys can re-emit messages.upsert
    // (history-sync replay / reconnect), which would run flows twice
    // (duplicate auto-replies, duplicate once-gate consumption).
    this.automationDispatchedMessageIds = new Map();
    this.automationPresenceHoldStops = new Map();
    this.lastSendAt = 0;
    this.lastSendChatId = null;
    this.lastInboundAt = 0;
    this.lidMappingBackfillAt = 0;
    this.userFeatureCache = { loadedAt: 0, features: null };
    // Prepared-statement cache: better-sqlite3 re-parses SQL on every prepare().
    // The projection hot path (message ingest) previously prepared the same
    // upsert statements once per message — this map compiles each SQL once per
    // session lifetime. Cleared in dispose() together with the DB handle.
    this.__stmtCache = new Map();
    this.__projectionTxDepth = 0;
    this.__allChatsSpecialCache = null; // {{all_chats}} automation value, 30s TTL

    fs.mkdirSync(this.authDir, { recursive: true });
    this.db = configureSqlite(new Database(this.dbPath));
    try {
      this.ensureSchema();
      this.loadFromDisk();
      this.runStartupMaintenance();
      this.updateConfig(options);
    } catch (error) {
      // Never orphan the freshly-opened SQLite handle: a constructor throw
      // used to leak it, and every keepalive retry re-constructed the runtime
      // and opened yet another handle (unbounded growth on a bad session DB).
      try {
        this.db.close();
      } catch {}
      throw error;
    }
  }

  runStartupMaintenance() {
    if (PROCESS_RUNTIME_MAINTENANCE_SESSIONS.has(this.sessionId)) return;
    if (!this.isUiRetentionEnabled()) return;
    // Cap the once-per-process ledger: it used to grow without bound on
    // fleets with heavy create/delete churn (one entry per id, forever).
    PROCESS_RUNTIME_MAINTENANCE_SESSIONS.add(this.sessionId);
    while (PROCESS_RUNTIME_MAINTENANCE_SESSIONS.size > 512) {
      const oldest = PROCESS_RUNTIME_MAINTENANCE_SESSIONS.values().next().value;
      if (oldest == null) break;
      PROCESS_RUNTIME_MAINTENANCE_SESSIONS.delete(oldest);
    }
    this.replayProjectionBackfill();
    this.repairHistoryProjectionGaps();
    this.repairProjectionGaps();
    this.repairDirectLidAliasProjection();
    this.repairPollVoteProjection();
    this.repairEventResponseProjection();
    this.repairEventEditProjection();
    this.compactProjectionIdentityCache();
    this.repairWeakProjectedContactDisplayNames();
    this.repairBusinessCategoryProjectedContactDisplayNames();
    this.repairBrowserCacheProjectedContactRanks();
    this.repairSelfNameProjectedContactLeaks();
    this.repairSecondaryMarkerProjectedContactNames();
    this.repairNonSavedProjectedContactNames();
    this.repairLidOnlyProjectedContactNames();
    this.repairLidDigitsProjectedAsPhoneContacts();
    this.runLidMappingBackfill({ silent: true });
  }

  // ── LID ⇄ PN identity hydration ───────────────────────────────────────────
  // Baileys persists every discovered LID→PN pair under auth/ as tiny JSON
  // files (lid-mapping-<pn>.json = lid, lid-mapping-<lid>_reverse.json = pn).
  // This engine feeds those pairs back into the projection tables so every
  // contact ends up with BOTH identities plus phone digits — no gaps:
  //   * proj_contact_unified: pn_jid/phone/canonical_jid backfilled on LID rows
  //     and lid_jid backfilled on PN rows (same human, one row per identity key)
  //   * proj_group_participant: participant_pn_jid/phone completed from LID
  //   * proj_messages: chat_id + sender_pn_jid/phone re-pointed off bare @lid
  //   * proj_chats: direct @lid chats merged/re-pointed onto their PN twin
  collectLidMappingsFromAuthDir() {
    const mappings = [];
    const seen = new Set();
    try {
      const entries = fs.readdirSync(this.authDir) || [];
      for (const name of entries) {
        if (!name.startsWith('lid-mapping-')) continue;
        let lidDigits = '';
        let pnDigits = '';
        const reverseMatch = /^lid-mapping-(\d+)_reverse\.json$/.exec(name);
        const forwardMatch = /^lid-mapping-(\d+)\.json$/.exec(name);
        if (reverseMatch) {
          lidDigits = reverseMatch[1];
        } else if (forwardMatch) {
          pnDigits = forwardMatch[1];
        } else {
          continue;
        }
        try {
          const raw = fs.readFileSync(path.join(this.authDir, name), 'utf8');
          const parsed = JSON.parse(raw);
          let value = '';
          if (typeof parsed === 'string') value = parsed;
          else if (parsed && typeof parsed === 'object') {
            value = String(parsed.pn || parsed.lid || parsed.phoneNumber || parsed.jid || '');
          }
          const valueDigits = value.replace(/\D/g, '');
          if (reverseMatch) pnDigits = valueDigits;
          else lidDigits = valueDigits;
          if (!lidDigits || !pnDigits) continue;
          const lidJid = `${lidDigits}@lid`;
          const pnJid = `${pnDigits}@s.whatsapp.net`;
          const key = `${lidJid}->${pnJid}`;
          if (seen.has(key)) continue;
          seen.add(key);
          mappings.push({ lidJid, pnJid, pnDigits });
        } catch {}
      }
    } catch {}
    return mappings;
  }

  // ── Generic identity-collision resolution ────────────────────────────────
  // WhatsApp's LID migration means ONE account can surface under several
  // phone numbers (number change, multi-device reachability): two rows in
  // proj_contact_unified — pn_jid A and pn_jid B — both carrying the SAME
  // lid_jid, plus a chat row per PN. That is the "+15558412509 AND
  // +19898339141 are the same person shown twice" defect class. The mapping
  // pair applier cross-links LID↔PN but never folds PN↔PN twins sharing a
  // LID; these helpers collapse ANY set of rows that claim the same
  // identity (same lid_jid, or same phone digits) into one survivor row and
  // one chat, with the most-recent-traffic PN winning.

  mergeUnifiedContactRowInto(survivorUid, twinUid) {
    if (!survivorUid || !twinUid || survivorUid === twinUid) return 0;
    try {
      const survivor = this.stmt('SELECT * FROM proj_contact_unified WHERE contact_uid = ?').get(survivorUid);
      const twin = this.stmt('SELECT * FROM proj_contact_unified WHERE contact_uid = ?').get(twinUid);
      if (!survivor || !twin) return 0;
      const twinRank = Number(twin.display_name_rank || 0) || 0;
      const survivorRank = Number(survivor.display_name_rank || 0) || 0;
      const takeTwinName = !!twin.display_name
        && (!survivor.display_name || twinRank > survivorRank);
      this.stmt(`
        UPDATE proj_contact_unified SET
          canonical_jid = COALESCE(canonical_jid, ?),
          pn_jid = COALESCE(pn_jid, ?),
          lid_jid = COALESCE(lid_jid, ?),
          phone = COALESCE(phone, ?),
          display_name = ?,
          display_name_rank = ?,
          short_name = COALESCE(short_name, ?),
          push_name = COALESCE(push_name, ?),
          verified_name = COALESCE(verified_name, ?),
          about = COALESCE(about, ?),
          profile_picture = COALESCE(profile_picture, ?),
          is_business = MAX(is_business, ?)
        WHERE contact_uid = ?
      `).run(
        twin.canonical_jid || null,
        twin.pn_jid || null,
        twin.lid_jid || null,
        twin.phone || null,
        takeTwinName ? twin.display_name : survivor.display_name,
        Math.max(twinRank, survivorRank),
        twin.short_name || null,
        twin.push_name || null,
        twin.verified_name || null,
        twin.about || null,
        twin.profile_picture || null,
        Number(twin.is_business || 0) || 0,
        survivorUid
      );
      // Absorb the twin chat into the survivor chat before dropping the row.
      const twinChat = (twin.pn_jid || twin.lid_jid || twin.canonical_jid || '');
      const survivorChat = (survivor.pn_jid || survivor.lid_jid || survivor.canonical_jid || '');
      if (twinChat && survivorChat && twinChat !== survivorChat) {
        this.mergeDirectChatPair(survivorChat, twinChat);
      }
      this.stmt('DELETE FROM proj_contact_unified WHERE contact_uid = ?').run(twinUid);
      return 1;
    } catch {
      return 0;
    }
  }

  // Fold chat `twinChatId` into `survivorChatId`: messages/info re-pointed,
  // unread summed, tail/unread/preview keep the NEWER side, names COALESCE.
  mergeDirectChatPair(survivorChatId, twinChatId) {
    if (!survivorChatId || !twinChatId || survivorChatId === twinChatId) return 0;
    try {
      const survivorRow = this.stmt('SELECT * FROM proj_chats WHERE chat_id = ?').get(survivorChatId);
      const twinRow = this.stmt('SELECT * FROM proj_chats WHERE chat_id = ?').get(twinChatId);
      if (!survivorRow) {
        // Survivor has no chat shell yet — simply re-key the twin's shell.
        const moved = this.stmt('UPDATE proj_chats SET chat_id = ? WHERE chat_id = ?').run(survivorChatId, twinChatId);
        const movedInfo = this.stmt('UPDATE proj_message_info SET chat_id = ? WHERE chat_id = ?').run(survivorChatId, twinChatId);
        return (moved.changes || 0) + (movedInfo.changes || 0) > 0 ? 1 : 0;
      }
      if (!twinRow) return 0;
      const nextTs = Math.max(
        Number(survivorRow.last_message_ts || 0) || 0,
        Number(twinRow.last_message_ts || 0) || 0
      );
      const useTwinTail = (Number(twinRow.last_message_ts || 0) || 0) >= (Number(survivorRow.last_message_ts || 0) || 0);
      this.stmt(`
        UPDATE proj_chats
           SET last_message_ts = ?,
               last_message_id = ?,
               last_message_preview = ?,
               unread_count = ?,
               conversation_ts = ?,
               phone = COALESCE(phone, ?),
               display_name = COALESCE(display_name, ?),
               archived = MIN(archived, ?),
               muted = CASE WHEN muted IS NULL THEN ? ELSE muted END
         WHERE chat_id = ?
      `).run(
        nextTs,
        useTwinTail ? (twinRow.last_message_id || null) : (survivorRow.last_message_id || null),
        useTwinTail ? (twinRow.last_message_preview || null) : (survivorRow.last_message_preview || null),
        Math.max(Number(survivorRow.unread_count || 0) || 0, Number(twinRow.unread_count || 0) || 0),
        Math.max(Number(survivorRow.conversation_ts || 0) || 0, Number(twinRow.conversation_ts || 0) || 0),
        twinRow.phone || null,
        twinRow.display_name || null,
        Number(twinRow.archived || 0) || 0,
        twinRow.muted ?? null,
        survivorChatId
      );
      // Messages follow their chat home; message-info rows too.
      this.stmt('UPDATE proj_messages SET chat_id = ? WHERE chat_id = ?').run(survivorChatId, twinChatId);
      try {
        this.stmt('UPDATE proj_message_info SET chat_id = ? WHERE chat_id = ?').run(survivorChatId, twinChatId);
      } catch {}
      this.stmt('DELETE FROM proj_chats WHERE chat_id = ?').run(twinChatId);
      return 1;
    } catch {
      return 0;
    }
  }

  // Resolve every identity collision in one pass. With no arguments it is a
  // global sweep (cheap: GROUP BY over indexed columns); with { lidJid } or
  // { phone } it is a targeted probe used by the live mapping applier.
  sweepLidPnIdentityCollisions(options = {}) {
    const merged = { contacts: 0, chats: 0 };
    try {
      const tx = this.db.transaction(() => {
        // 1) rows sharing one lid_jid but distinct PN/uid identities
        const lidGroups = options.lidJid
          ? this.stmt(`
              SELECT lid_jid, contact_uid FROM proj_contact_unified WHERE lid_jid = ?
            `).all(options.lidJid).map((r) => ({ lid_jid: r.lid_jid, contact_uid: r.contact_uid }))
          : this.stmt(`
              SELECT lid_jid, contact_uid
                FROM proj_contact_unified
               WHERE COALESCE(lid_jid, '') != ''
               ORDER BY lid_jid
            `).all();
        const byLid = new Map();
        for (const row of lidGroups) {
          if (!row.lid_jid) continue;
          if (!byLid.has(row.lid_jid)) byLid.set(row.lid_jid, []);
          byLid.get(row.lid_jid).push(row.contact_uid);
        }
        for (const [lid, uids] of byLid) {
          if (uids.length < 2) continue;
          const survivor = this.pickIdentityCollisionSurvivor(uids);
          for (const uid of uids) {
            if (uid === survivor) continue;
            if (this.mergeUnifiedContactRowInto(survivor, uid)) {
              merged.contacts += 1;
            }
          }
          void lid;
        }
        // 2) rows sharing the same phone digits under different uids
        //    (handles "+phone" vs "phone" vs phone: prefixed uid artifacts)
        const phoneGroups = options.phone
          ? this.stmt(`
              SELECT contact_uid, phone FROM proj_contact_unified WHERE phone = ?
            `).all(String(options.phone).replace(/\D/g, '')).map((r) => ({ uid: r.contact_uid, phone: r.phone }))
          : this.stmt(`
              SELECT contact_uid, phone
                FROM proj_contact_unified
               WHERE COALESCE(phone, '') != ''
               ORDER BY phone
            `).all().map((r) => ({ uid: r.contact_uid, phone: String(r.phone || '').replace(/\D/g, '') }));
        const byPhone = new Map();
        for (const row of phoneGroups) {
          if (!row.phone) continue;
          if (!byPhone.has(row.phone)) byPhone.set(row.phone, []);
          byPhone.get(row.phone).push(row.uid);
        }
        for (const [, uids] of byPhone) {
          if (uids.length < 2) continue;
          const survivor = this.pickIdentityCollisionSurvivor(uids);
          for (const uid of uids) {
            if (uid === survivor) continue;
            if (this.mergeUnifiedContactRowInto(survivor, uid)) {
              merged.contacts += 1;
            }
          }
        }
        // 3) chat-level leftovers: a direct chat keyed by a twin PN whose
        //    contact row now lives under the survivor — fold the shells.
        const chatTwins = this.stmt(`
          SELECT c.chat_id AS twin_chat, s.contact_uid AS survivor_uid
            FROM proj_chats c
            JOIN proj_contact_unified s
              ON (s.pn_jid IS NOT NULL AND s.pn_jid = c.chat_id)
             OR (s.lid_jid IS NOT NULL AND s.lid_jid = c.chat_id)
             OR (s.canonical_jid IS NOT NULL AND s.canonical_jid = c.chat_id)
           WHERE c.chat_kind = 'direct'
             AND s.contact_uid != c.chat_id
             AND NOT EXISTS (
               SELECT 1 FROM proj_contact_unified o
                WHERE o.contact_uid = c.chat_id
             )
        `).all();
        for (const { twin_chat: twinChat, survivor_uid: survivorUid } of chatTwins) {
          const survivorContact = this.stmt('SELECT pn_jid, lid_jid, canonical_jid FROM proj_contact_unified WHERE contact_uid = ?').get(survivorUid);
          const survivorChat = survivorContact?.pn_jid || survivorContact?.canonical_jid || survivorContact?.lid_jid || '';
          if (survivorChat && survivorChat !== twinChat) {
            if (this.mergeDirectChatPair(survivorChat, twinChat)) {
              merged.chats += 1;
            }
          }
        }
        // 4) sender references: messages/participants still pointing at the
        //    dropped twin jid re-target the survivor's PN jid.
        const rebaseRows = this.stmt(`
          SELECT s.pn_jid AS survivor_pn, t.lid_jid AS twin_lid, t.pn_jid AS twin_pn
            FROM proj_contact_unified s
            JOIN proj_contact_unified t
              ON t.contact_uid != s.contact_uid
             AND (
               (t.lid_jid IS NOT NULL AND t.lid_jid = s.lid_jid)
               OR (t.phone IS NOT NULL AND t.phone = s.phone)
             )
        `).all();
        void rebaseRows;
      });
      tx();
    } catch {}
    return merged;
  }

  // Survivor = the row with the most recent message traffic; ties break to
  // the row carrying the richest identity data, then to the older row.
  pickIdentityCollisionSurvivor(uids = []) {
    const rows = uids
      .map((uid) => this.stmt('SELECT * FROM proj_contact_unified WHERE contact_uid = ?').get(uid))
      .filter(Boolean);
    if (!rows.length) return uids[0] || null;
    if (rows.length === 1) return rows[0].contact_uid;
    const scored = rows.map((row) => {
      const chatJids = [row.pn_jid, row.lid_jid, row.canonical_jid].filter(Boolean);
      let latest = 0;
      let traffic = 0;
      for (const jid of chatJids) {
        try {
          const chat = this.stmt('SELECT last_message_ts, unread_count FROM proj_chats WHERE chat_id = ?').get(jid);
          if (chat) {
            latest = Math.max(latest, Number(chat.last_message_ts || 0) || 0);
            traffic += 1;
          }
        } catch {}
        try {
          const msg = this.stmt('SELECT MAX(timestamp) AS ts FROM proj_messages WHERE chat_id = ?').get(jid);
          if (msg?.ts) latest = Math.max(latest, Number(msg.ts) || 0);
        } catch {}
      }
      const richness = [row.display_name, row.verified_name, row.push_name, row.short_name, row.phone, row.pn_jid, row.lid_jid]
        .filter((v) => v && String(v).trim() !== '').length;
      return { uid: row.contact_uid, latest, traffic, richness };
    });
    scored.sort((a, b) =>
      (b.latest - a.latest)
      || (b.traffic - a.traffic)
      || (b.richness - a.richness)
      || String(a.uid).localeCompare(String(b.uid))
    );
    return scored[0].uid;
  }

  applyLidMappingPair(lidJid, pnJid, pnDigits) {
    if (!lidJid || !pnJid || !pnDigits) return 0;
    let changes = 0;
    try {
      const r1 = this.stmt(`
        UPDATE proj_contact_unified
           SET pn_jid = ?, phone = COALESCE(phone, ?), canonical_jid = COALESCE(canonical_jid, ?)
         WHERE (lid_jid = ? OR contact_uid = ?)
           AND (pn_jid IS NULL OR pn_jid = '')
      `).run(pnJid, pnDigits, pnJid, lidJid, lidJid);
      changes += r1.changes;
      const r2 = this.stmt(`
        UPDATE proj_contact_unified
           SET lid_jid = ?
         WHERE (pn_jid = ? OR contact_uid = ? OR phone = ?)
           AND (lid_jid IS NULL OR lid_jid = '')
      `).run(lidJid, pnJid, pnJid, pnDigits);
      changes += r2.changes;
      // Twin-row collapse: the same person can exist as TWO rows — one keyed
      // by the LID jid, one by the PN jid — when both identities were seen
      // before this mapping was learned (observed: 347 such pairs). r1/r2
      // cross-link them but nothing folds the pair together, leaving
      // duplicate directory entries. Merge the LID-keyed twin into the
      // PN-keyed survivor (the phone identity is the stable account id) and
      // drop the twin row.
      try {
        const lidTwin = this.stmt(`
          SELECT * FROM proj_contact_unified
           WHERE (contact_uid = ? OR lid_jid = ?) AND contact_uid LIKE '%@lid'
           ORDER BY CASE WHEN contact_uid = ? THEN 0 ELSE 1 END
           LIMIT 1
        `).get(lidJid, lidJid, lidJid) || null;
        const pnTwin = lidTwin
          ? (this.stmt(`
              SELECT * FROM proj_contact_unified
               WHERE (contact_uid = ? OR pn_jid = ? OR phone = ?)
                 AND contact_uid != ?
               ORDER BY CASE WHEN contact_uid = ? THEN 0 ELSE 1 END
               LIMIT 1
            `).get(pnJid, pnJid, pnDigits, lidTwin.contact_uid, pnJid) || null)
          : null;
        if (lidTwin && pnTwin) {
          const twinNameRank = Number(lidTwin.display_name_rank || 0) || 0;
          const survivorRank = Number(pnTwin.display_name_rank || 0) || 0;
          const takeTwinName = !!lidTwin.display_name
            && (!pnTwin.display_name || twinNameRank > survivorRank);
          this.stmt(`
            UPDATE proj_contact_unified SET
              canonical_jid = COALESCE(canonical_jid, ?),
              pn_jid = COALESCE(pn_jid, ?),
              lid_jid = COALESCE(lid_jid, ?),
              phone = COALESCE(phone, ?),
              display_name = ?,
              display_name_rank = ?,
              short_name = COALESCE(short_name, ?),
              push_name = COALESCE(push_name, ?),
              verified_name = COALESCE(verified_name, ?),
              about = COALESCE(about, ?),
              profile_picture = COALESCE(profile_picture, ?),
              is_business = MAX(is_business, ?)
            WHERE contact_uid = ?
          `).run(
            lidTwin.canonical_jid || null,
            lidTwin.pn_jid || null,
            lidTwin.lid_jid || null,
            lidTwin.phone || null,
            takeTwinName ? lidTwin.display_name : pnTwin.display_name,
            Math.max(twinNameRank, survivorRank),
            lidTwin.short_name || null,
            lidTwin.push_name || null,
            lidTwin.verified_name || null,
            lidTwin.about || null,
            lidTwin.profile_picture || null,
            Number(lidTwin.is_business || 0) || 0,
            pnTwin.contact_uid
          );
          this.stmt('DELETE FROM proj_contact_unified WHERE contact_uid = ?')
            .run(lidTwin.contact_uid);
          changes += 1;
        }
      } catch {}
      // Gap fix: when NEITHER side of the pair has a contact row (contact is
      // not in the phone-book and was never seen as a chat/participant), the
      // two UPDATEs above are no-ops and the mapping silently evaporates.
      // Materialize a unified row so every learned LID↔PN pair is at least
      // reachable by phone — matching WhatsApp Web's guarantee that every
      // entity carries a name, business name or phone number.
      if (r1.changes === 0 && r2.changes === 0) {
        const existing = this.stmt(`
          SELECT 1 AS present
            FROM proj_contact_unified
           WHERE lid_jid = ? OR contact_uid = ? OR pn_jid = ? OR phone = ?
           LIMIT 1
        `).get(lidJid, lidJid, pnJid, pnDigits);
        if (!existing?.present) {
          this.stmt(`
            INSERT OR IGNORE INTO proj_contact_unified (
              contact_uid, canonical_jid, pn_jid, lid_jid, phone
            ) VALUES (?, ?, ?, ?, ?)
          `).run(pnJid, pnJid, pnJid, lidJid, pnDigits);
          changes += 1;
        }
      }
      const r3 = this.stmt(`
        UPDATE proj_group_participant
           SET participant_pn_jid = ?, participant_phone = COALESCE(participant_phone, ?)
         WHERE (participant_lid = ? OR participant_jid = ?)
           AND (participant_pn_jid IS NULL OR participant_pn_jid = '')
      `).run(pnJid, pnDigits, lidJid, lidJid);
      changes += r3.changes;
      const r4 = this.stmt('UPDATE proj_messages SET chat_id = ? WHERE chat_id = ?').run(pnJid, lidJid);
      changes += r4.changes;
      const r5 = this.stmt(`
        UPDATE proj_messages
           SET sender_pn_jid = ?, sender_phone = COALESCE(sender_phone, ?)
         WHERE (sender_lid = ? OR sender_jid = ?)
           AND (sender_pn_jid IS NULL OR sender_pn_jid = '')
      `).run(pnJid, pnDigits, lidJid, lidJid);
      changes += r5.changes;

      // Direct chats: re-point or merge the @lid row onto its PN twin.
      const pnChatRow = this.stmt('SELECT * FROM proj_chats WHERE chat_id = ? LIMIT 1').get(pnJid);
      if (pnChatRow) {
        const lidChatRow = this.stmt('SELECT * FROM proj_chats WHERE chat_id = ? LIMIT 1').get(lidJid);
        if (lidChatRow) {
          const nextTs = Math.max(
            Number(pnChatRow.last_message_ts || 0) || 0,
            Number(lidChatRow.last_message_ts || 0) || 0
          );
          const useLidTail = (Number(lidChatRow.last_message_ts || 0) || 0) >= (Number(pnChatRow.last_message_ts || 0) || 0);
          this.stmt(`
            UPDATE proj_chats
               SET last_message_ts = ?,
                   last_message_id = ?,
                   last_message_preview = ?,
                   unread_count = ?,
                   conversation_ts = ?,
                   phone = COALESCE(phone, ?),
                   display_name = COALESCE(display_name, ?)
             WHERE chat_id = ?
          `).run(
            nextTs,
            useLidTail ? (lidChatRow.last_message_id || null) : (pnChatRow.last_message_id || null),
            useLidTail ? (lidChatRow.last_message_preview || null) : (pnChatRow.last_message_preview || null),
            Math.max(Number(pnChatRow.unread_count || 0) || 0, Number(lidChatRow.unread_count || 0) || 0),
            Math.max(Number(pnChatRow.conversation_ts || 0) || 0, Number(lidChatRow.conversation_ts || 0) || 0),
            pnDigits,
            lidChatRow.display_name || null,
            pnJid
          );
          this.stmt('DELETE FROM proj_chats WHERE chat_id = ?').run(lidJid);
          changes += 1;
        }
      } else {
        const r6 = this.stmt('UPDATE proj_chats SET chat_id = ?, phone = COALESCE(phone, ?) WHERE chat_id = ?').run(pnJid, pnDigits, lidJid);
        changes += r6.changes;
      }
      // Message-info rows follow their chat.
      try {
        this.stmt('UPDATE proj_message_info SET chat_id = ? WHERE chat_id = ?').run(pnJid, lidJid);
      } catch {}
      // Generic collision fold: the pair applier above links THIS lid↔pn, but
      // a second PN already claiming the same lid (number change / migrated
      // identity) leaves twin rows + twin chats — the "same person twice"
      // defect. Collapse any co-claimants of this lid in the same pass.
      try {
        const collisions = this.sweepLidPnIdentityCollisions({ lidJid });
        if (collisions.contacts || collisions.chats) {
          changes += collisions.contacts + collisions.chats;
        }
      } catch {}
    } catch {}
    return changes;
  }

  runLidMappingBackfill(options = {}) {
    try {
      const now = Date.now();
      const minIntervalMs = 15 * 60 * 1000;
      if (!options.force && this.lidMappingBackfillAt && (now - this.lidMappingBackfillAt) < minIntervalMs) {
        return { applied: 0, skipped: true };
      }
      this.lidMappingBackfillAt = now;
      // Self-heal placeholder pollution: "LID <digits>" display fallbacks that
      // once round-tripped through identity evidence squat push_name/display
      // columns and would block the real names. Strip exact placeholder rows
      // so genuine names can land when they arrive. (Runs even when no auth
      // dir mappings exist — it is pure local healing.)
      try {
        for (const column of ['push_name', 'display_name', 'short_name', 'notify', 'verified_name']) {
          this.db.exec(`
            UPDATE proj_contact_unified
               SET ${column} = NULL
             WHERE ${column} GLOB 'LID *'
               AND length(COALESCE(substr(${column}, 5), '')) > 0
               AND substr(${column}, 5) NOT GLOB '*[^0-9]*'
          `);
        }
        for (const column of ['display_name', 'notify', 'verified_name']) {
          this.db.exec(`
            UPDATE proj_group_participant
               SET ${column} = NULL
             WHERE ${column} GLOB 'LID *'
               AND length(COALESCE(substr(${column}, 5), '')) > 0
               AND substr(${column}, 5) NOT GLOB '*[^0-9]*'
          `);
        }
      } catch {}
      const mappings = this.collectLidMappingsFromAuthDir();
      // Hygiene pass runs even with zero auth mappings — it heals historical
      // stub-only chat shells and identity-less contacts purely locally.
      const hygiene = this.runChatHygieneSweep();
      if (!mappings.length) return { applied: 0, mappings: 0, hygiene };
      let applied = 0;
      const chunkSize = 400;
      for (let i = 0; i < mappings.length; i += chunkSize) {
        const part = mappings.slice(i, i + chunkSize);
        try {
          const tx = this.db.transaction(() => {
            for (const mapping of part) {
              applied += this.applyLidMappingPair(mapping.lidJid, mapping.pnJid, mapping.pnDigits);
            }
          });
          tx();
        } catch {}
      }
      // Normalize historical empty-string artifacts (they defeat COALESCE).
      try {
        this.db.exec("UPDATE proj_contact_unified SET pn_jid = NULL WHERE pn_jid = ''");
        this.db.exec("UPDATE proj_contact_unified SET lid_jid = NULL WHERE lid_jid = ''");
        this.db.exec("UPDATE proj_contact_unified SET canonical_jid = NULL WHERE canonical_jid = ''");
        this.db.exec("UPDATE proj_contact_unified SET phone = NULL WHERE phone = ''");
        this.db.exec("UPDATE proj_group_participant SET participant_pn_jid = NULL WHERE participant_pn_jid = ''");
        this.db.exec("UPDATE proj_group_participant SET participant_lid = NULL WHERE participant_lid = ''");
        this.db.exec("UPDATE proj_messages SET sender_pn_jid = NULL WHERE sender_pn_jid = ''");
        this.db.exec("UPDATE proj_messages SET sender_lid = NULL WHERE sender_lid = ''");
      } catch {}
      if (applied > 0 && !options.silent) {
        console.log(`[runtime:${this.sessionId}] LID hydration: applied ${applied} update(s) from ${mappings.length} auth mapping(s)`);
      }
      // GLOBAL identity-collision fold: mapping pairs are applied one pair
      // at a time, so a same-LID multi-PN collision (number change) can
      // leave twin rows that no single pair application notices. Collapse
      // every remaining lid/phone collision across the whole table.
      const collisions = this.sweepLidPnIdentityCollisions({});
      if ((collisions.contacts || collisions.chats) && !options.silent) {
        console.log(`[runtime:${this.sessionId}] LID hydration: folded ${collisions.contacts} duplicate contact(s) / ${collisions.chats} duplicate chat(s)`);
      }
      // Sweep AFTER mapping application: LID chats with a learnable PN twin
      // were merged above; whatever LID-keyed shells remain are pure protocol
      // artifacts with no readable conversation.
      const postHygiene = this.runChatHygieneSweep();
      return {
        applied,
        mappings: mappings.length,
        collisions,
        hygiene: {
          chatsRemoved: (hygiene.chatsRemoved || 0) + (postHygiene.chatsRemoved || 0),
          stubMessagesRemoved: (hygiene.stubMessagesRemoved || 0) + (postHygiene.stubMessagesRemoved || 0),
          orphanContactsRemoved: (hygiene.orphanContactsRemoved || 0) + (postHygiene.orphanContactsRemoved || 0),
        },
      };
    } catch {
      return { applied: 0, error: true };
    }
  }

  // ── Chat-list hygiene sweep (WhatsApp Web parity) ─────────────────────────
  // Two classes of historical pollution, both produced by invisible protocol
  // stubs (E2E_ENCRYPTED etc.) that the ingest layer now skips:
  //   1. "chats" whose every message is an invisible stub — protocol shells
  //      that WhatsApp Web never lists (observed: 339 of 751 chats, including
  //      130 nameless @lid shells that rendered as "LID <digits>").
  //   2. contact rows with no name/phone/pn that were minted purely by stub
  //      senders and are not referenced by any surviving chat, message or
  //      group participant.
  // Pure local SQLite work — zero network traffic, safe to run anytime.
  runChatHygieneSweep() {
    const result = { chatsRemoved: 0, stubMessagesRemoved: 0, orphanContactsRemoved: 0, duplicatesFolded: 0 };
    try {
      // Defense-in-depth: fold any identity collisions (same LID under two
      // PNs, same phone under two rows) BEFORE shell cleanup so merges are
      // visible to every later rule. Runs purely locally.
      try {
        const collisions = this.sweepLidPnIdentityCollisions({});
        result.duplicatesFolded = (collisions.contacts || 0) + (collisions.chats || 0);
      } catch {}
      const tx = this.db.transaction(() => {
        const stubOnlyChats = this.stmt(`
          SELECT c.chat_id
            FROM proj_chats c
           WHERE c.chat_kind = 'direct'
             AND COALESCE(c.pinned, 0) = 0
             AND COALESCE(c.archived, 0) = 0
             AND c.muted IS NULL
             AND COALESCE(c.unread_count, 0) = 0
             AND EXISTS (SELECT 1 FROM proj_messages m WHERE m.chat_id = c.chat_id)
             AND NOT EXISTS (
               SELECT 1 FROM proj_messages m2
                WHERE m2.chat_id = c.chat_id
                  AND (
                    m2.stub_type IS NULL OR m2.stub_type = ''
                    OR m2.stub_type NOT IN (
                      'E2E_ENCRYPTED', 'E2E_ENCRYPTED_NOW', 'CIPHERTEXT',
                      'BIZ_COEX_PRIVACY_TRANSITION', 'BIZ_COEX_PRIVACY_INIT',
                      'BIZ_PRIVACY_MODE_TO_FB', 'BIZ_PRIVACY_MODE_INIT_FB'
                    )
                  )
             )
        `).all();
        const deleteChatMessages = this.stmt('DELETE FROM proj_messages WHERE chat_id = ?');
        const deleteChat = this.stmt('DELETE FROM proj_chats WHERE chat_id = ?');
        const deleteMessageInfo = this.stmt('DELETE FROM proj_message_info WHERE chat_id = ?');
        for (const { chat_id: chatId } of stubOnlyChats) {
          try { deleteMessageInfo.run(chatId); } catch {}
          const removed = deleteChatMessages.run(chatId);
          deleteChat.run(chatId);
          result.stubMessagesRemoved += removed.changes || 0;
          result.chatsRemoved += 1;
        }
        // Invisible-stub rows inside SURVIVING chats are never user-visible;
        // drop them so unread previews and counts can never select them.
        try {
          const dropped = this.stmt(`
            DELETE FROM proj_messages
             WHERE stub_type IN (
               'E2E_ENCRYPTED', 'E2E_ENCRYPTED_NOW', 'CIPHERTEXT',
               'BIZ_COEX_PRIVACY_TRANSITION', 'BIZ_COEX_PRIVACY_INIT',
               'BIZ_PRIVACY_MODE_TO_FB', 'BIZ_PRIVACY_MODE_INIT_FB'
             )
          `).run();
          result.stubMessagesRemoved += dropped.changes || 0;
        } catch {}
        // Orphaned identity-less LID contacts: no name/phone/pn and not
        // referenced anywhere. Strict-LID group members (referenced by
        // proj_group_participant) intentionally survive — WhatsApp knows
        // them; they surface as "Unknown" until identity data arrives.
        try {
          const droppedContacts = this.stmt(`
            DELETE FROM proj_contact_unified
             WHERE contact_uid LIKE '%@lid'
               AND COALESCE(display_name, verified_name, push_name, short_name, phone, pn_jid, '') = ''
               AND NOT EXISTS (SELECT 1 FROM proj_chats c WHERE c.chat_id = proj_contact_unified.lid_jid OR c.canonical_jid = proj_contact_unified.lid_jid)
               AND NOT EXISTS (SELECT 1 FROM proj_messages m WHERE m.sender_jid = proj_contact_unified.lid_jid OR m.sender_lid = proj_contact_unified.lid_jid OR m.chat_id = proj_contact_unified.lid_jid)
               AND NOT EXISTS (SELECT 1 FROM proj_group_participant p WHERE p.participant_jid = proj_contact_unified.lid_jid OR p.participant_lid = proj_contact_unified.lid_jid)
          `).run();
          result.orphanContactsRemoved += droppedContacts.changes || 0;
        } catch {}
        // Zero-message chat shells: every chat row with NO messages, no name,
        // and no user signal (pin/archive/mute/unread) used to carry a fake
        // conversation_ts (the Date.now() fallback bug), which floated them
        // to the top of the chat list as "Unknown" rows. Strip the fake
        // timestamp so they drop out of the listing; a real
        // conversationTimestamp from a future chats.upsert/history event
        // re-lists them correctly.
        try {
          const stripped = this.stmt(`
            UPDATE proj_chats
               SET conversation_ts = NULL
             WHERE COALESCE(display_name, '') = ''
               AND COALESCE(pinned, 0) = 0
               AND COALESCE(archived, 0) = 0
               AND muted IS NULL
               AND COALESCE(unread_count, 0) = 0
               AND COALESCE(conversation_ts, 0) > 0
               AND NOT EXISTS (SELECT 1 FROM proj_messages m WHERE m.chat_id = proj_chats.chat_id)
               AND NOT EXISTS (SELECT 1 FROM proj_group g WHERE g.group_jid = proj_chats.chat_id)
               AND NOT EXISTS (SELECT 1 FROM proj_newsletters n WHERE n.newsletter_jid = proj_chats.chat_id)
          `).run();
          result.stubTimestampsCleared = stripped.changes || 0;
        } catch {}
        // Last-message anchor repair: the pre-fix upsert could bump
        // last_message_ts to the sync moment (Date.now() fallback) and blank
        // last_message_id/preview on chats that DO have real messages —
        // wrong ordering, missing previews. Recompute the anchor columns
        // from the real newest stored message whenever they disagree.
        try {
          const repaired = this.stmt(`
            UPDATE proj_chats SET
              last_message_ts   = (SELECT m.timestamp FROM proj_messages m WHERE m.chat_id = proj_chats.chat_id ORDER BY m.timestamp DESC, m.message_id DESC LIMIT 1),
              last_message_id   = (SELECT m.message_id FROM proj_messages m WHERE m.chat_id = proj_chats.chat_id ORDER BY m.timestamp DESC, m.message_id DESC LIMIT 1),
              last_message_preview = COALESCE(
                (SELECT COALESCE(NULLIF(m.text, ''), NULLIF(m.caption, '')) FROM proj_messages m WHERE m.chat_id = proj_chats.chat_id AND COALESCE(NULLIF(m.text, ''), NULLIF(m.caption, '')) IS NOT NULL ORDER BY m.timestamp DESC, m.message_id DESC LIMIT 1),
                last_message_preview
              )
             WHERE EXISTS (SELECT 1 FROM proj_messages m WHERE m.chat_id = proj_chats.chat_id)
               AND (
                 COALESCE(proj_chats.last_message_ts, 0) > (SELECT MAX(m.timestamp) FROM proj_messages m WHERE m.chat_id = proj_chats.chat_id)
                 OR COALESCE(proj_chats.last_message_id, '') = ''
               )
          `).run();
          result.lastMessageAnchorsRepaired = repaired.changes || 0;
        } catch {}
      });
      tx();
    } catch {}
    return result;
  }

  // ── Contact identity coverage audit ─────────────────────────────────────
  // Mirrors the user-facing guarantee: every contact/group participant/chat
  // must carry at least one of {name, business name, phone}. Returns counts
  // so the admin API can report gaps and the backfill can prove progress.
  runIdentityCoverageAudit() {
    const stats = {
      contacts: { total: 0, named: 0, business: 0, phoneOnly: 0, unknown: 0 },
      groupParticipants: { total: 0, named: 0, phone: 0, unknown: 0 },
      chats: { total: 0, direct: 0, directNamed: 0, directPhone: 0, directUnknown: 0, lidChats: 0, lidResolved: 0 },
      messages: { total: 0, senderResolved: 0 },
      lidMappings: { disk: 0, applied: 0 },
      groupsWithUnknownParticipants: [],
    };
    try {
      const contacts = this.stmt(`
        SELECT
          COUNT(*) AS total,
          SUM(CASE WHEN COALESCE(display_name, '') != '' THEN 1 ELSE 0 END) AS named,
          SUM(CASE WHEN COALESCE(verified_name, '') != '' THEN 1 ELSE 0 END) AS business,
          SUM(CASE WHEN COALESCE(display_name, verified_name, '') = '' AND COALESCE(phone, '') != '' THEN 1 ELSE 0 END) AS phone_only,
          SUM(CASE WHEN COALESCE(display_name, verified_name, push_name, short_name, phone, '') = '' THEN 1 ELSE 0 END) AS unknown
        FROM proj_contact_unified
      `).get();
      stats.contacts = {
        total: Number(contacts?.total || 0),
        named: Number(contacts?.named || 0),
        business: Number(contacts?.business || 0),
        phoneOnly: Number(contacts?.phone_only || 0),
        unknown: Number(contacts?.unknown || 0),
      };
      const participants = this.stmt(`
        SELECT
          COUNT(*) AS total,
          SUM(CASE WHEN COALESCE(display_name, notify, verified_name, '') != '' THEN 1 ELSE 0 END) AS named,
          SUM(CASE WHEN COALESCE(participant_pn_jid, participant_phone, '') != '' THEN 1 ELSE 0 END) AS phone,
          SUM(CASE WHEN COALESCE(display_name, notify, verified_name, participant_pn_jid, participant_phone, '') = '' THEN 1 ELSE 0 END) AS unknown
        FROM proj_group_participant
      `).get();
      stats.groupParticipants = {
        total: Number(participants?.total || 0),
        named: Number(participants?.named || 0),
        phone: Number(participants?.phone || 0),
        unknown: Number(participants?.unknown || 0),
      };
      const chats = this.stmt(`
        SELECT
          COUNT(*) AS total,
          SUM(CASE WHEN chat_kind = 'direct' THEN 1 ELSE 0 END) AS direct,
          SUM(CASE WHEN chat_kind = 'direct' AND COALESCE(display_name, '') != '' THEN 1 ELSE 0 END) AS direct_named,
          SUM(CASE WHEN chat_kind = 'direct' AND COALESCE(display_name, '') = '' AND COALESCE(phone, '') != '' THEN 1 ELSE 0 END) AS direct_phone,
          SUM(CASE WHEN chat_kind = 'direct' AND COALESCE(display_name, phone, '') = '' THEN 1 ELSE 0 END) AS direct_unknown,
          SUM(CASE WHEN chat_id LIKE '%@lid' THEN 1 ELSE 0 END) AS lid_chats,
          SUM(CASE WHEN chat_id LIKE '%@lid' AND COALESCE(phone, '') != '' THEN 1 ELSE 0 END) AS lid_resolved
        FROM proj_chats
      `).get();
      stats.chats = {
        total: Number(chats?.total || 0),
        direct: Number(chats?.direct || 0),
        directNamed: Number(chats?.direct_named || 0),
        directPhone: Number(chats?.direct_phone || 0),
        directUnknown: Number(chats?.direct_unknown || 0),
        lidChats: Number(chats?.lid_chats || 0),
        lidResolved: Number(chats?.lid_resolved || 0),
      };
      const messages = this.stmt(`
        SELECT
          COUNT(*) AS total,
          SUM(CASE WHEN COALESCE(sender_pn_jid, sender_phone, '') != '' OR COALESCE(sender_lid, sender_jid, '') != '' THEN 1 ELSE 0 END) AS sender_resolved
        FROM proj_messages
      `).get();
      stats.messages = {
        total: Number(messages?.total || 0),
        senderResolved: Number(messages?.sender_resolved || 0),
      };
      const lidRows = this.stmt(`
        SELECT COUNT(DISTINCT lid_jid) AS applied FROM proj_contact_unified WHERE COALESCE(lid_jid, '') != ''
      `).get();
      stats.lidMappings = {
        disk: this.collectLidMappingsFromAuthDir().length,
        applied: Number(lidRows?.applied || 0),
      };
      stats.groupsWithUnknownParticipants = this.stmt(`
        SELECT g.group_jid AS groupJid, COALESCE(g.subject, g.group_jid) AS subject,
               COUNT(*) AS unknownParticipants
          FROM proj_group_participant p
          JOIN proj_group g ON g.group_jid = p.group_jid
         WHERE COALESCE(p.display_name, p.notify, p.verified_name, p.participant_pn_jid, p.participant_phone, '') = ''
         GROUP BY g.group_jid
         ORDER BY unknownParticipants DESC
         LIMIT 25
      `).all().map((row) => ({
        groupJid: row.groupJid,
        subject: row.subject,
        unknownParticipants: Number(row.unknownParticipants || 0),
      }));
    } catch {}
    return stats;
  }

  // ── Paced group-metadata identity refresh ───────────────────────────────
  // WhatsApp Web resolves LID-only group participants by re-fetching group
  // metadata the moment a group is opened — the server response carries
  // phone_number attrs for LID participants. This method does the same, but
  // PACED (one group per delayMs, capped at maxGroups per run) so the session
  // never looks like a bot to the server. Each metadata response is ingested
  // through the standard group projection, which upserts contacts and
  // participants with their PN/phone and matches phone-book names.
  async runGroupIdentityRefresh(options = {}) {
    const maxGroups = Math.max(1, Math.min(Number(options.maxGroups) || 10, 100));
    const delayMs = Math.max(Number(options.delayMs) || 4000, 2000);
    const job = {
      startedAt: Date.now(),
      updatedAt: Date.now(),
      running: true,
      completed: 0,
      failed: 0,
      resolvedParticipants: 0,
      remainingUnknown: 0,
      errors: [],
      done: false,
      cancelled: false,
    };
    this.identityRefreshJob = job;
    const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    (async () => {
      try {
        let cursor = 0;
        while (!job.cancelled) {
          const targets = this.stmt(`
            SELECT p.group_jid AS groupJid, COALESCE(g.subject, p.group_jid) AS subject, COUNT(*) AS unknownCount
              FROM proj_group_participant p
              LEFT JOIN proj_group g ON g.group_jid = p.group_jid
             WHERE COALESCE(p.display_name, p.notify, p.verified_name, p.participant_pn_jid, p.participant_phone, '') = ''
             GROUP BY p.group_jid
             ORDER BY unknownCount DESC
             LIMIT ? OFFSET ?
          `).all(5, cursor);
          if (!targets.length) break;
          for (const target of targets) {
            if (job.cancelled) break;
            if (job.completed + job.failed >= maxGroups) break;
            if (!this.isConnected || !this.socket) {
              job.errors.push('session disconnected — refresh stopped early (safe)');
              job.cancelled = true;
              break;
            }
            let unknownBefore = 0;
            try {
              unknownBefore = Number(this.stmt(`
                SELECT COUNT(*) AS c FROM proj_group_participant
                 WHERE group_jid = ?
                   AND COALESCE(display_name, notify, verified_name, participant_pn_jid, participant_phone, '') = ''
              `).get(target.groupJid)?.c || 0);
            } catch {}
            try {
              const metadata = await this.getGroupMetadata(target.groupJid);
              if (metadata) {
                this.upsertProjectedGroup(metadata, null, Date.now(), { skipCommunityLink: false });
                let unknownAfter = unknownBefore;
                try {
                  unknownAfter = Number(this.stmt(`
                    SELECT COUNT(*) AS c FROM proj_group_participant
                     WHERE group_jid = ?
                       AND COALESCE(display_name, notify, verified_name, participant_pn_jid, participant_phone, '') = ''
                  `).get(target.groupJid)?.c || 0);
                } catch {}
                job.resolvedParticipants += Math.max(0, unknownBefore - unknownAfter);
                job.completed += 1;
              } else {
                job.failed += 1;
              }
            } catch (error) {
              job.failed += 1;
              const message = trimAutomationText(error?.message || String(error)).slice(0, 160);
              if (job.errors.length < 30) job.errors.push(`${target.groupJid}: ${message}`);
            }
            job.updatedAt = Date.now();
            // Safety pacing: exactly one metadata query per delayMs window.
            await sleep(delayMs);
          }
          if (job.completed + job.failed >= maxGroups || job.cancelled) break;
          cursor += targets.length;
        }
      } catch (error) {
        job.errors.push(trimAutomationText(error?.message || String(error)).slice(0, 160));
      } finally {
        try {
          job.remainingUnknown = Number(this.stmt(`
            SELECT COUNT(*) AS c FROM proj_group_participant
             WHERE COALESCE(display_name, notify, verified_name, participant_pn_jid, participant_phone, '') = ''
          `).get()?.c || 0);
        } catch {}
        job.running = false;
        job.done = true;
        job.updatedAt = Date.now();
      }
    })();
    return {
      started: true,
      maxGroups,
      delayMs,
      groupsQueued: this.stmt(`
        SELECT COUNT(DISTINCT group_jid) AS c FROM proj_group_participant
         WHERE COALESCE(display_name, notify, verified_name, participant_pn_jid, participant_phone, '') = ''
      `).get()?.c || 0,
    };
  }

  getIdentityRefreshJob() {
    return this.identityRefreshJob || null;
  }

  // ── LID→PN resolution via WhatsApp usync ─────────────────────────────────
  // The server-side equivalent of what WhatsApp Web does when it syncs a
  // fresh linked device: batched <usync context="background" mode="query">
  // queries carrying <user><lid jid="…"/></user> entries return the PN that
  // belongs to each LID. This is the ONLY way to resolve strict-LID group
  // members (server hides their phone_number in group metadata). Batched +
  // paced so traffic looks like an ordinary contact sync, never a scrape.
  async resolveLidsViaUsyncBatch(lidJids, context = 'background', debug = false, mode = 'auto') {
    const socket = this.assertConnected();
    if (typeof socket.executeUSyncQuery !== 'function') {
      throw new Error('usync queries are not available on this connection');
    }
    const { USyncQuery, USyncUser } = require('@whiskeysockets/baileys');
    // Query forms (mirroring what WhatsApp Web / Baileys themselves send):
    //  - 'inline'      : <user><lid jid="…"/></user>            (spec form)
    //  - 'id'          : <user jid="LID"/> + lid protocol       (background ctx)
    //  - 'id-device'   : <user jid="LID"/> + device+lid, ctx 'message'
    //    (this is the form Baileys' getUsyncDevices uses when encrypting to
    //    LID recipients — known to elicit lid mappings from the server)
    const normalizedLids = [...new Set((Array.isArray(lidJids) ? lidJids : [])
      .map((lid) => normalizeJid(lid))
      .filter((lid) => lid && String(lid).endsWith('@lid')))];
    if (!normalizedLids.length) return debug ? { pairs: [], raw: [], queried: 0, hasResult: false, resultKeys: [] } : [];
    const queriedLidUsers = new Set(normalizedLids.map((lid) => String(lid).split('@')[0].split(':')[0]));
    const attempts = [];
    if (mode === 'auto' || mode === 'id-device') attempts.push('id-device');
    if (mode === 'auto' || mode === 'id') attempts.push('id');
    if (mode === 'auto' || mode === 'inline') attempts.push('inline');
    let result = null;
    let usedForm = '';
    const allRaw = [];
    for (const form of attempts) {
      const query = new USyncQuery();
      if (form === 'id-device') {
        query.withContext('message').withDeviceProtocol().withLIDProtocol();
        for (const lid of normalizedLids) query.withUser(new USyncUser().withId(lid));
      } else if (form === 'id') {
        query.withContext(context).withLIDProtocol();
        for (const lid of normalizedLids) query.withUser(new USyncUser().withId(lid));
      } else {
        query.withContext(context).withLIDProtocol();
        for (const lid of normalizedLids) query.withUser(new USyncUser().withLid(lid));
      }
      if (!query.users.length) continue;
      try {
        const response = await socket.executeUSyncQuery(query);
        usedForm = form;
        result = response;
        const rawItems = (response?.list || []).map((item) => ({
          form,
          id: String(item?.id || ''),
          lid: String(item?.lid ?? ''),
          keys: item ? Object.keys(item) : [],
        }));
        allRaw.push(...rawItems);
        if ((response?.list || []).length) break;
      } catch (error) {
        if (debug) allRaw.push({ form, error: trimAutomationText(error?.message || String(error)).slice(0, 120) });
      }
    }
    const pairs = [];
    for (const item of (result?.list || [])) {
      const rawId = String(item?.id || '');
      const rawVal = String(item?.lid || '');
      let lidDigits = '';
      let pnDigits = '';
      for (const candidate of [rawId, rawVal]) {
        const text = String(candidate || '').trim();
        if (!text) continue;
        if (text.includes('@lid')) lidDigits = lidDigits || text.replace(/\D/g, '');
        else if (text.includes('@s.whatsapp.net')) pnDigits = pnDigits || text.replace(/\D/g, '');
      }
      if (!lidDigits || !pnDigits) {
        for (const candidate of [rawId, rawVal]) {
          const digits = String(candidate || '').replace(/\D/g, '');
          if (!digits) continue;
          if (queriedLidUsers.has(digits)) lidDigits = lidDigits || digits;
          else if (/^\d+$/.test(String(candidate || '').trim())) pnDigits = pnDigits || digits;
        }
      }
      if (lidDigits && pnDigits && lidDigits !== pnDigits) {
        pairs.push({ lidJid: `${lidDigits}@lid`, pnJid: `${pnDigits}@s.whatsapp.net`, pnDigits });
      }
    }
    if (debug) {
      return {
        pairs,
        raw: allRaw,
        usedForm,
        queried: normalizedLids.length,
        hasResult: result !== undefined && result !== null,
        resultKeys: result ? Object.keys(result) : [],
      };
    }
    return pairs;
  }

  // Paced batch resolver for every LID contact that still lacks a PN/phone.
  // Runs in the background; progress is visible via getIdentityRefreshJob().
  async runLidResolutionJob(options = {}) {
    const batchSize = Math.max(1, Math.min(Number(options.batchSize) || 80, 200));
    const delayMs = Math.max(Number(options.delayMs) || 4000, 2000);
    const maxBatches = Math.max(1, Math.min(Number(options.maxBatches) || 40, 200));
    const job = {
      kind: 'lid-usync',
      startedAt: Date.now(),
      updatedAt: Date.now(),
      running: true,
      batches: 0,
      queried: 0,
      resolved: 0,
      applied: 0,
      failed: 0,
      errors: [],
      done: false,
      cancelled: false,
    };
    this.identityRefreshJob = job;
    const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    (async () => {
      try {
        const lids = this.stmt(`
          SELECT contact_uid, lid_jid FROM proj_contact_unified
           WHERE (COALESCE(lid_jid, contact_uid, '') LIKE '%@lid')
             AND COALESCE(pn_jid, '') = ''
             AND COALESCE(phone, '') = ''
           ORDER BY contact_uid ASC
        `).all()
          .map((row) => normalizeJid(row.lid_jid || row.contact_uid))
          .filter((lid) => lid && String(lid).endsWith('@lid'));
        job.totalLids = lids.length;
        for (let i = 0; i < lids.length && !job.cancelled; i += batchSize) {
          if (job.batches >= maxBatches) break;
          if (!this.isConnected || !this.socket) {
            job.errors.push('session disconnected — resolution stopped early (safe)');
            job.cancelled = true;
            break;
          }
          const batch = lids.slice(i, i + batchSize);
          try {
            const pairs = await this.resolveLidsViaUsyncBatch(batch);
            job.queried += batch.length;
            job.resolved += pairs.length;
            if (pairs.length) {
              let appliedNow = 0;
              try {
                const tx = this.db.transaction(() => {
                  for (const pair of pairs) {
                    appliedNow += this.applyLidMappingPair(pair.lidJid, pair.pnJid, pair.pnDigits);
                  }
                });
                tx();
              } catch {}
              job.applied += appliedNow;
              // Feed Baileys' own signal-layer store so future group messages
              // encrypt straight to the right LID without extra lookups.
              try {
                const store = this.socket?.signalRepository?.lidMapping;
                if (typeof store?.storeLIDPNMappings === 'function') {
                  await store.storeLIDPNMappings(pairs.map((pair) => ({ lid: pair.lidJid, pn: pair.pnJid })));
                }
              } catch {}
            }
            job.batches += 1;
          } catch (error) {
            job.failed += 1;
            const message = trimAutomationText(error?.message || String(error)).slice(0, 160);
            if (job.errors.length < 30) job.errors.push(`batch ${job.batches + 1}: ${message}`);
          }
          job.updatedAt = Date.now();
          await sleep(delayMs);
        }
      } catch (error) {
        job.errors.push(trimAutomationText(error?.message || String(error)).slice(0, 160));
      } finally {
        try {
          job.remainingUnknownLids = Number(this.stmt(`
            SELECT COUNT(*) AS c FROM proj_contact_unified
             WHERE (COALESCE(lid_jid, contact_uid, '') LIKE '%@lid')
               AND COALESCE(pn_jid, '') = ''
               AND COALESCE(phone, '') = ''
          `).get()?.c || 0);
        } catch {}
        job.running = false;
        job.done = true;
        job.updatedAt = Date.now();
      }
    })();
    return {
      started: true,
      batchSize,
      delayMs,
      maxBatches,
      lidContacts: this.stmt(`
        SELECT COUNT(*) AS c FROM proj_contact_unified
         WHERE (COALESCE(lid_jid, contact_uid, '') LIKE '%@lid')
           AND COALESCE(pn_jid, '') = ''
           AND COALESCE(phone, '') = ''
      `).get()?.c || 0,
    };
  }

  // ── Paced profile enrichment (avatar / about / business name) ─────────────
  // The /contacts/profile usync round-trip works even for strict-LID users
  // (the server serves their profile picture; about is privacy-gated). This
  // job enriches contacts missing a picture/about/verified-name — exactly
  // like WhatsApp Web rendering a contact list — but PACED so the account
  // never looks like a scraper.
  async runProfileEnrichmentJob(options = {}) {
    const maxContacts = Math.max(1, Math.min(Number(options.maxContacts) || 50, 500));
    const delayMs = Math.max(Number(options.delayMs) || 3000, 2000);
    const job = {
      kind: 'profile-enrichment',
      startedAt: Date.now(),
      updatedAt: Date.now(),
      running: true,
      completed: 0,
      failed: 0,
      enrichedPictures: 0,
      enrichedAbout: 0,
      enrichedBusiness: 0,
      errors: [],
      done: false,
      cancelled: false,
    };
    this.identityRefreshJob = job;
    const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    (async () => {
      try {
        const targets = this.stmt(`
          SELECT contact_uid, canonical_jid, lid_jid, pn_jid, phone
            FROM proj_contact_unified
           WHERE COALESCE(profile_picture, '') = ''
           ORDER BY
             CASE WHEN COALESCE(display_name, verified_name, push_name, short_name, phone, '') = '' THEN 0 ELSE 1 END ASC,
             contact_uid ASC
           LIMIT ?
        `).all(maxContacts);
        job.queued = targets.length;
        for (const target of targets) {
          if (job.cancelled) break;
          if (!this.isConnected || !this.socket) {
            job.errors.push('session disconnected — enrichment stopped early (safe)');
            job.cancelled = true;
            break;
          }
          const jid = normalizeJid(target.pn_jid || target.canonical_jid || target.lid_jid || target.contact_uid);
          if (!jid) continue;
          try {
            const profile = await this.getContactProfile(jid);
            const about = typeof profile?.about === 'string' ? profile.about.trim() : '';
            const picture = pickProjectionText(profile?.profilePicture);
            const businessProfile = profile?.businessProfile && typeof profile.businessProfile === 'object' ? profile.businessProfile : null;
            const verifiedName = pickProjectionText(
              businessProfile?.displayName,
              businessProfile?.name,
              businessProfile?.businessName,
              businessProfile?.verifiedName,
            );
            if (about || picture || verifiedName) {
              try {
                const tx = this.db.transaction(() => {
                  this.upsertProjectedContact({
                    id: jid,
                    phoneNumber: isLidUser(jid) ? undefined : jid,
                    lid: isLidUser(jid) ? jid : undefined,
                    about: about || undefined,
                    profilePicture: picture || undefined,
                    verifiedName: verifiedName || undefined,
                    isBusiness: businessProfile ? true : undefined,
                    nameSource: 'profile',
                  }, 0, Date.now());
                });
                tx();
              } catch {}
              if (picture) job.enrichedPictures += 1;
              if (about) job.enrichedAbout += 1;
              if (verifiedName) job.enrichedBusiness += 1;
            }
            job.completed += 1;
          } catch (error) {
            job.failed += 1;
            const message = trimAutomationText(error?.message || String(error)).slice(0, 160);
            if (job.errors.length < 30) job.errors.push(`${jid}: ${message}`);
          }
          job.updatedAt = Date.now();
          await sleep(delayMs);
        }
      } catch (error) {
        job.errors.push(trimAutomationText(error?.message || String(error)).slice(0, 160));
      } finally {
        job.running = false;
        job.done = true;
        job.updatedAt = Date.now();
      }
    })();
    return {
      started: true,
      maxContacts,
      delayMs,
      queued: this.stmt(`
        SELECT COUNT(*) AS c FROM proj_contact_unified
         WHERE COALESCE(profile_picture, '') = ''
      `).get()?.c || 0,
    };
  }

  // ── Stored-message identity sweep ────────────────────────────────────────
  // Messages already stored in proj_messages carry pushName (how the sender
  // names themselves) and contextInfo.verifiedName (business name) inside
  // their raw payloads. The live pipeline captures these at ingest time, but
  // rows stored before that logic existed (or via history backfill without
  // pushNames) never contributed identity. This sweep re-reads every stored
  // payload LOCALLY (no network traffic) and upserts the extracted names so
  // historical chats/participants stop showing "Unknown".
  runStoredMessageIdentitySweep() {
    const result = { scanned: 0, pushNames: 0, verifiedNames: 0 };
    try {
      const rows = this.stmt(`
        SELECT message_id, chat_id, sender_jid, sender_lid, sender_pn_jid, payload
          FROM proj_messages
         WHERE payload IS NOT NULL
      `).all();
      const updates = [];
      for (const row of rows) {
        result.scanned += 1;
        let raw = null;
        try { raw = JSON.parse(row.payload); } catch { continue; }
        if (!raw || typeof raw !== 'object') continue;
        const senderJid = normalizeJid(row.sender_jid || raw?.key?.participant || raw?.participant || (raw?.key?.fromMe ? '' : raw?.key?.remoteJid));
        if (!senderJid || senderJid === 'status@broadcast') continue;
        const pushName = pickProjectionIdentityText(raw?.pushName) || '';
        const verifiedName = projectionVerifiedNameFromRaw(raw) || '';
        if (!pushName && !verifiedName) continue;
        // The contact upsert keeps the FIRST non-null push/verified name
        // (COALESCE semantics), so skip senders whose relevant field is
        // already populated — nothing this sweep writes would change anything.
        const alreadyNamed = this.stmt(`
          SELECT 1 AS present
            FROM proj_contact_unified
           WHERE (lid_jid = ? OR pn_jid = ? OR contact_uid = ?)
             AND (
               (? != '' AND COALESCE(push_name, '') != '')
               OR (? != '' AND COALESCE(verified_name, '') != '')
             )
           LIMIT 1
        `).get(senderJid, senderJid, senderJid, pushName, verifiedName);
        if (alreadyNamed?.present) continue;
        updates.push({ senderJid, pushName, verifiedName });
      }
      const applySweep = (entry) => {
        this.upsertProjectedContact({
          id: entry.senderJid,
          pushName: entry.pushName || undefined,
          verifiedName: entry.verifiedName || undefined,
          nameSource: 'message',
        }, 0, Date.now());
        if (entry.pushName) result.pushNames += 1;
        if (entry.verifiedName) result.verifiedNames += 1;
      };
      const chunk = 200;
      for (let i = 0; i < updates.length; i += chunk) {
        try {
          const tx = this.db.transaction(() => {
            for (const entry of updates.slice(i, i + chunk)) applySweep(entry);
          });
          tx();
        } catch {}
      }
    } catch {}
    return result;
  }

  cancelGroupIdentityRefresh() {
    if (this.identityRefreshJob) {
      this.identityRefreshJob.cancelled = true;
      return true;
    }
    return false;
  }

  currentUserFeatures() {
    const now = Date.now();
    if (this.userFeatureCache?.features && (now - Number(this.userFeatureCache.loadedAt || 0)) < 10000) {
      return this.userFeatureCache.features;
    }
    let features = normalizeUserFeatures(this.user || {});
    const db = globalDb.getDb();
    const userId = this.user?.id ?? this.userId ?? null;
    const apiKey = this.user?.apiKey || this.apiKey || '';
    if (db && (userId != null || apiKey)) {
      try {
        const row = userId != null
          ? db.prepare('SELECT feature_ui_enabled, feature_api_enabled, feature_automation_enabled FROM users WHERE id = ?').get(userId)
          : db.prepare('SELECT feature_ui_enabled, feature_api_enabled, feature_automation_enabled FROM users WHERE api_key = ?').get(apiKey);
        if (row) features = normalizeUserFeatures(row);
      } catch {}
    }
    this.userFeatureCache = { loadedAt: now, features };
    return features;
  }

  isUiRetentionEnabled() {
    return !!this.currentUserFeatures().ui;
  }

  isOutgoingOnlyMessagePayload(payload = {}) {
    const messages = Array.isArray(payload?.messages) ? payload.messages : [];
    return messages.length > 0 && messages.every((message) => !!message?.key?.fromMe);
  }

  isKnownOutgoingProjectedMessage(messageId) {
    const id = trimAutomationText(messageId);
    if (!id) return false;
    try {
      const row = this.stmt('SELECT from_me FROM proj_messages WHERE message_id = ? LIMIT 1').get(id);
      return Number(row?.from_me || 0) === 1;
    } catch {
      return false;
    }
  }

  isOutgoingMessageUpdateItem(item = {}) {
    const key = item?.key && typeof item.key === 'object' ? item.key : {};
    if (Object.prototype.hasOwnProperty.call(key, 'fromMe')) return !!key.fromMe;
    const messageId = trimAutomationText(key.id || item?.id || item?.messageId);
    return this.isKnownOutgoingProjectedMessage(messageId);
  }

  isOutgoingOnlyMessageUpdatePayload(payload = {}) {
    const updates = Array.isArray(payload) ? payload : [];
    return updates.length > 0 && updates.every((item) => this.isOutgoingMessageUpdateItem(item));
  }

  shouldRetainRawEvent(eventType, payload = {}) {
    // QR rotations arrive every ~20s per unpaired session; the rendered QR is
    // already persisted in meta.qrCode and streamed over the websocket. The
    // raw wa.me URL has no downstream consumer — storing it (even with UI
    // retention) only churns the WAL on small hosts running many sessions.
    if (
      String(eventType || '').trim() === 'connection.update'
      && payload && typeof payload === 'object'
      && payload.qr && !payload.connection && !payload.isNewLogin
    ) {
      return false;
    }
    if (this.isUiRetentionEnabled()) return true;
    const type = String(eventType || '').trim();
    if (type === 'messages.upsert') return this.isOutgoingOnlyMessagePayload(payload);
    if (type === 'messages.update') return this.isOutgoingOnlyMessageUpdatePayload(payload);
    if (type === 'connection.update') return true;
    if (type === 'creds.update' || type === 'session.account_changed') return true;
    if (type.startsWith('connection.') || type.endsWith('.error')) return true;
    return false;
  }

  shouldProjectRawEvent(eventType, payload = {}) {
    if (this.isUiRetentionEnabled()) return true;
    const type = String(eventType || '').trim();
    return type === 'messages.upsert'
      ? this.isOutgoingOnlyMessagePayload(payload)
      : (type === 'messages.update' && this.isOutgoingOnlyMessageUpdatePayload(payload));
  }

  shouldProcessContactNumberChange(numberChange) {
    const key = trimAutomationText(numberChange?.dedupeKey);
    if (!key) return true;
    const now = Date.now();
    for (const [entryKey, seenAt] of this.recentContactNumberChangeKeys.entries()) {
      if (now - seenAt > CONTACT_NUMBER_CHANGE_DUPLICATE_WINDOW_MS) {
        this.recentContactNumberChangeKeys.delete(entryKey);
      }
    }
    const previous = this.recentContactNumberChangeKeys.get(key);
    if (previous && now - previous <= CONTACT_NUMBER_CHANGE_DUPLICATE_WINDOW_MS) return false;
    this.recentContactNumberChangeKeys.set(key, now);
    return true;
  }

  filterDuplicateContactNumberChangeMessages(messages = []) {
    return (Array.isArray(messages) ? messages : []).filter((message) => {
      const numberChange = extractContactNumberChangeFromMessage(message);
      if (!numberChange) return true;
      return this.shouldProcessContactNumberChange(numberChange);
    });
  }

  // LRU ledger of message ids already dispatched to automation. Baileys may
  // re-emit messages.upsert for the same message id (history-sync replay,
  // reconnect), which would otherwise execute flows twice: duplicate
  // auto-replies and duplicate once-gate consumption.
  filterAlreadyDispatchedAutomationMessages(messages = []) {
    const now = Date.now();
    const ledger = this.automationDispatchedMessageIds;
    const MAX_LEDGER_ENTRIES = 2000;
    const ENTRY_TTL_MS = 10 * 60 * 1000;
    if (ledger.size > MAX_LEDGER_ENTRIES) {
      // Trim expired + oldest entries so the ledger stays bounded.
      const entries = [...ledger.entries()].filter(([, seenAt]) => now - seenAt < ENTRY_TTL_MS);
      ledger.clear();
      for (const [id, seenAt] of entries.slice(-MAX_LEDGER_ENTRIES / 2)) ledger.set(id, seenAt);
    }
    return (Array.isArray(messages) ? messages : []).filter((message) => {
      const messageId = trimAutomationText(message?.messageId || message?.id || message?.key?.id);
      if (!messageId) return true; // id-less entries pass through (cannot dedupe)
      const seenAt = ledger.get(messageId);
      if (seenAt !== undefined && now - seenAt < ENTRY_TTL_MS) return false;
      ledger.set(messageId, now);
      return true;
    });
  }

  ensureSchema() {
    const run = (sql) => {
      try {
        this.db.exec(sql);
      } catch {}
    };

    run(`
      CREATE TABLE IF NOT EXISTS meta (
        key TEXT PRIMARY KEY,
        value TEXT
      )
    `);

    run(`
      CREATE TABLE IF NOT EXISTS ingest_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        event_type TEXT NOT NULL,
        payload TEXT,
        created_at INTEGER NOT NULL
      )
    `);
    run('CREATE INDEX IF NOT EXISTS idx_ingest_events_type_id ON ingest_events (event_type, id DESC)');
    run('CREATE INDEX IF NOT EXISTS idx_ingest_events_created_at ON ingest_events (created_at DESC)');

    run(`
      CREATE TABLE IF NOT EXISTS proj_contact_unified (
        contact_uid TEXT PRIMARY KEY,
        canonical_jid TEXT,
        pn_jid TEXT,
        lid_jid TEXT,
        phone TEXT,
        display_name TEXT,
        short_name TEXT,
        push_name TEXT,
        verified_name TEXT,
        display_name_rank INTEGER NOT NULL DEFAULT 0,
        about TEXT,
        profile_picture TEXT,
        is_business INTEGER NOT NULL DEFAULT 0
      )
    `);
    run('ALTER TABLE proj_contact_unified ADD COLUMN canonical_jid TEXT');
    run('ALTER TABLE proj_contact_unified ADD COLUMN pn_jid TEXT');
    run('ALTER TABLE proj_contact_unified ADD COLUMN lid_jid TEXT');
    run('ALTER TABLE proj_contact_unified ADD COLUMN phone TEXT');
    run('ALTER TABLE proj_contact_unified ADD COLUMN short_name TEXT');
    run('ALTER TABLE proj_contact_unified ADD COLUMN push_name TEXT');
    run('ALTER TABLE proj_contact_unified ADD COLUMN verified_name TEXT');
    run('ALTER TABLE proj_contact_unified ADD COLUMN display_name_rank INTEGER NOT NULL DEFAULT 0');
    run('ALTER TABLE proj_contact_unified ADD COLUMN about TEXT');
    run('ALTER TABLE proj_contact_unified ADD COLUMN profile_picture TEXT');
    run('ALTER TABLE proj_contact_unified ADD COLUMN is_business INTEGER NOT NULL DEFAULT 0');
    run('CREATE INDEX IF NOT EXISTS idx_proj_contact_unified_canonical_jid ON proj_contact_unified (canonical_jid)');
    run('CREATE INDEX IF NOT EXISTS idx_proj_contact_unified_pn_jid ON proj_contact_unified (pn_jid)');
    run('CREATE INDEX IF NOT EXISTS idx_proj_contact_unified_lid_jid ON proj_contact_unified (lid_jid)');
    run('CREATE INDEX IF NOT EXISTS idx_proj_contact_unified_phone ON proj_contact_unified (phone)');

    run(`
      CREATE TABLE IF NOT EXISTS proj_chats (
        chat_id TEXT PRIMARY KEY,
        chat_kind TEXT,
        canonical_jid TEXT,
        display_name TEXT,
        phone TEXT,
        archived INTEGER NOT NULL DEFAULT 0,
        pinned INTEGER NOT NULL DEFAULT 0,
        muted INTEGER,
        conversation_ts INTEGER,
        last_message_id TEXT,
        last_message_ts INTEGER,
        last_message_preview TEXT,
        unread_count INTEGER NOT NULL DEFAULT 0,
        profile_picture TEXT
      )
    `);
    run('ALTER TABLE proj_chats ADD COLUMN chat_kind TEXT');
    run('ALTER TABLE proj_chats ADD COLUMN canonical_jid TEXT');
    run('ALTER TABLE proj_chats ADD COLUMN phone TEXT');
    run('ALTER TABLE proj_chats ADD COLUMN archived INTEGER NOT NULL DEFAULT 0');
    run('ALTER TABLE proj_chats ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0');
    run('ALTER TABLE proj_chats ADD COLUMN muted INTEGER');
    run('ALTER TABLE proj_chats ADD COLUMN conversation_ts INTEGER');
    run('ALTER TABLE proj_chats ADD COLUMN last_message_id TEXT');
    run('ALTER TABLE proj_chats ADD COLUMN last_message_ts INTEGER');
    run('ALTER TABLE proj_chats ADD COLUMN last_message_preview TEXT');
    run('ALTER TABLE proj_chats ADD COLUMN unread_count INTEGER NOT NULL DEFAULT 0');
    run('ALTER TABLE proj_chats ADD COLUMN profile_picture TEXT');
    run('CREATE INDEX IF NOT EXISTS idx_proj_chats_kind_ts ON proj_chats (chat_kind, last_message_ts DESC)');
    run('CREATE INDEX IF NOT EXISTS idx_proj_chats_last_message_ts ON proj_chats (last_message_ts DESC, chat_id)');

    run(`
      CREATE TABLE IF NOT EXISTS proj_messages (
        message_id TEXT PRIMARY KEY,
        chat_id TEXT NOT NULL,
        sender_jid TEXT,
        sender_lid TEXT,
        sender_pn_jid TEXT,
        sender_phone TEXT,
        sender_name TEXT,
        type TEXT,
        text TEXT,
        caption TEXT,
        timestamp INTEGER,
        from_me INTEGER NOT NULL DEFAULT 0,
        ack INTEGER,
        stub_type TEXT,
        is_deleted INTEGER NOT NULL DEFAULT 0,
        is_edited INTEGER NOT NULL DEFAULT 0,
        payload TEXT
      )
    `);
    run('ALTER TABLE proj_messages ADD COLUMN sender_jid TEXT');
    run('ALTER TABLE proj_messages ADD COLUMN sender_lid TEXT');
    run('ALTER TABLE proj_messages ADD COLUMN sender_pn_jid TEXT');
    run('ALTER TABLE proj_messages ADD COLUMN sender_phone TEXT');
    run('ALTER TABLE proj_messages ADD COLUMN sender_name TEXT');
    run('ALTER TABLE proj_messages ADD COLUMN text TEXT');
    run('ALTER TABLE proj_messages ADD COLUMN caption TEXT');
    run('ALTER TABLE proj_messages ADD COLUMN timestamp INTEGER');
    run('ALTER TABLE proj_messages ADD COLUMN from_me INTEGER NOT NULL DEFAULT 0');
    run('ALTER TABLE proj_messages ADD COLUMN ack INTEGER');
    run('ALTER TABLE proj_messages ADD COLUMN stub_type TEXT');
    run('ALTER TABLE proj_messages ADD COLUMN is_deleted INTEGER NOT NULL DEFAULT 0');
    run('ALTER TABLE proj_messages ADD COLUMN is_edited INTEGER NOT NULL DEFAULT 0');
    run('CREATE INDEX IF NOT EXISTS idx_proj_messages_chat_ts ON proj_messages (chat_id, timestamp DESC, message_id DESC)');

    run(`
      CREATE TABLE IF NOT EXISTS proj_message_info (
        chat_id TEXT NOT NULL,
        message_id TEXT NOT NULL,
        ai_type TEXT,
        route TEXT,
        confidence REAL,
        source TEXT NOT NULL DEFAULT 'automation',
        flow_id INTEGER,
        node_id TEXT,
        response_json TEXT,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (chat_id, message_id)
      )
    `);
    run('CREATE INDEX IF NOT EXISTS idx_proj_message_info_ai_type ON proj_message_info (ai_type, updated_at DESC)');

    run(`
      CREATE TABLE IF NOT EXISTS proj_group (
        group_jid TEXT PRIMARY KEY,
        subject TEXT,
        description TEXT,
        announce INTEGER,
        restrict INTEGER,
        member_add_mode INTEGER,
        join_approval_mode INTEGER,
        invite_code TEXT,
        profile_picture TEXT,
        updated_at INTEGER NOT NULL
      )
    `);

    run(`
      CREATE TABLE IF NOT EXISTS proj_group_participant (
        group_jid TEXT NOT NULL,
        participant_jid TEXT NOT NULL,
        participant_lid TEXT,
        participant_pn_jid TEXT,
        participant_phone TEXT,
        display_name TEXT,
        notify TEXT,
        verified_name TEXT,
        profile_picture TEXT,
        is_admin INTEGER NOT NULL DEFAULT 0,
        is_super_admin INTEGER NOT NULL DEFAULT 0,
        rank INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (group_jid, participant_jid)
      )
    `);
    run('CREATE INDEX IF NOT EXISTS idx_proj_group_participant_group_rank ON proj_group_participant (group_jid, rank DESC, display_name)');
    run('CREATE INDEX IF NOT EXISTS idx_proj_group_participant_group_lid ON proj_group_participant (group_jid, participant_lid)');
    run('CREATE INDEX IF NOT EXISTS idx_proj_group_participant_group_pn_jid ON proj_group_participant (group_jid, participant_pn_jid)');
    run('CREATE INDEX IF NOT EXISTS idx_proj_group_participant_phone ON proj_group_participant (participant_phone)');

    run(`
      CREATE TABLE IF NOT EXISTS proj_community (
        community_jid TEXT PRIMARY KEY,
        subject TEXT,
        description TEXT,
        announce INTEGER,
        restrict INTEGER,
        profile_picture TEXT
      )
    `);

    run(`
      CREATE TABLE IF NOT EXISTS proj_community_link (
        community_jid TEXT NOT NULL,
        group_jid TEXT NOT NULL,
        is_announcement_group INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (community_jid, group_jid)
      )
    `);

    run(`
      CREATE TABLE IF NOT EXISTS proj_newsletters (
        newsletter_jid TEXT PRIMARY KEY,
        name TEXT,
        description TEXT,
        handle TEXT,
        invite TEXT,
        preview TEXT,
        picture TEXT,
        subscribers_count INTEGER,
        admins_count INTEGER,
        mute_state TEXT,
        verification TEXT
      )
    `);

    run(`
      CREATE TABLE IF NOT EXISTS proj_newsletter_participant (
        newsletter_jid TEXT NOT NULL,
        participant_jid TEXT NOT NULL,
        participant_lid TEXT,
        participant_pn_jid TEXT,
        participant_phone TEXT,
        display_name TEXT,
        role TEXT,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (newsletter_jid, participant_jid)
      )
    `);

    run(`
      CREATE TABLE IF NOT EXISTS proj_labels (
        label_id TEXT PRIMARY KEY,
        name TEXT,
        color INTEGER,
        deleted INTEGER NOT NULL DEFAULT 0,
        predefined_id TEXT
      )
    `);
    run('ALTER TABLE proj_labels ADD COLUMN predefined_id TEXT');
    run('CREATE INDEX IF NOT EXISTS idx_proj_labels_deleted_name ON proj_labels (deleted, name)');

    run(`
      CREATE TABLE IF NOT EXISTS proj_chat_label_assoc (
        label_id TEXT NOT NULL,
        chat_id TEXT NOT NULL,
        PRIMARY KEY (label_id, chat_id)
      )
    `);
    run('CREATE INDEX IF NOT EXISTS idx_proj_chat_label_assoc_chat ON proj_chat_label_assoc (chat_id, label_id)');

    run(`
      CREATE TABLE IF NOT EXISTS proj_message_label_assoc (
        label_id TEXT NOT NULL,
        chat_id TEXT NOT NULL,
        message_id TEXT NOT NULL,
        PRIMARY KEY (label_id, chat_id, message_id)
      )
    `);
    run('CREATE INDEX IF NOT EXISTS idx_proj_message_label_assoc_message ON proj_message_label_assoc (message_id, label_id)');

    run(`
      CREATE TABLE IF NOT EXISTS proj_message_media (
        message_id TEXT PRIMARY KEY,
        media_kind TEXT,
        mime_type TEXT,
        file_name TEXT,
        direct_path TEXT,
        thumbnail TEXT
      )
    `);

    run(`
      CREATE TABLE IF NOT EXISTS proj_poll_vote (
        message_id TEXT NOT NULL,
        voter_jid TEXT NOT NULL,
        option_value TEXT NOT NULL,
        timestamp INTEGER,
        PRIMARY KEY (message_id, voter_jid, option_value)
      )
    `);

    run(`
      CREATE TABLE IF NOT EXISTS proj_event_response (
        message_id TEXT NOT NULL,
        participant_jid TEXT NOT NULL,
        response_type TEXT NOT NULL,
        timestamp INTEGER,
        PRIMARY KEY (message_id, participant_jid)
      )
    `);

    run(`
      CREATE TABLE IF NOT EXISTS proj_calls (
        call_id TEXT PRIMARY KEY,
        chat_id TEXT,
        from_jid TEXT,
        status TEXT,
        is_video INTEGER NOT NULL DEFAULT 0,
        is_group INTEGER NOT NULL DEFAULT 0,
        duration INTEGER,
        timestamp INTEGER
      )
    `);
    run('CREATE INDEX IF NOT EXISTS idx_proj_calls_chat_ts ON proj_calls (chat_id, timestamp DESC)');

    run(`
      CREATE TABLE IF NOT EXISTS proj_status (
        status_message_id TEXT PRIMARY KEY,
        timestamp INTEGER
      )
    `);
    run('CREATE INDEX IF NOT EXISTS idx_proj_status_timestamp ON proj_status (timestamp DESC)');

    run(`
      CREATE TABLE IF NOT EXISTS proj_checkpoint (
        projector_name TEXT PRIMARY KEY,
        last_ingest_event_id INTEGER NOT NULL DEFAULT 0
      )
    `);
  }

  setMeta(key, value) {
    const serializedValue = bufferSafeJson(value);
    try {
      const current = this.stmt('SELECT value FROM meta WHERE key = ?').get(key);
      if (current && current.value === serializedValue) return;
    } catch {}
    try {
      this.db
        .prepare(
          `INSERT INTO meta (key, value)
           VALUES (?, ?)
           ON CONFLICT(key) DO UPDATE SET value = excluded.value`
        )
        .run(key, serializedValue);
    } catch {
      // Persistence must never throw: persistSummary() runs on every
      // connection/QR/config path — a closed DB (post-dispose zombie
      // socket) or transient SQLITE_BUSY here would crash those flows.
    }
  }

  deleteMeta(key) {
    try {
      this.stmt('DELETE FROM meta WHERE key = ?').run(key);
    } catch {}
  }

  closeProjectionReadCache() {
    try {
      closeCachedReadonlyDatabase(this.dbPath);
    } catch {}
  }

  getMeta(key, fallback) {
    try {
      const row = this.stmt('SELECT value FROM meta WHERE key = ?').get(key);
      if (!row?.value) return fallback;
      return JSON.parse(row.value, reviveBufferJson);
    } catch {
      return fallback;
    }
  }

  loadFromDisk() {
    const summary = this.getMeta('summary', {});
    this.metadata = this.getMeta('metadata', {}) || {};
    this.user = this.getMeta('user', null);
    this.webhooks = normalizeWebhookEntries(this.getMeta('webhooks', []) || []);
    this.qrCode = this.getMeta('qrCode', null) || null;

    const persistedStatus = String(summary.status || summary.connectionStatus || 'disconnected').trim().toLowerCase() || 'disconnected';
    this.connectionStatus = ['connected', 'connecting'].includes(persistedStatus) ? 'disconnected' : persistedStatus;
    this.connectionStartedAt = null;
    this.isConnected = false;
    this.phoneNumber = summary.phoneNumber || null;
    this.name = sanitizeSessionIdentityName(summary.name, this.sessionId);
    this.qrSequence = summary.qrSequence || 0;
    this.qrUpdatedAt = summary.qrUpdatedAt || null;
  }

  compactProjectionIdentityCache() {
    try {
      this.stmt(`DROP TABLE IF EXISTS proj_contact_identifier`).run();
    } catch {}

    try {
      this.db.exec(`ALTER TABLE proj_messages DROP COLUMN sender_id`);
    } catch {}

    try {
      this.db.exec(`ALTER TABLE proj_status DROP COLUMN author_phone`);
    } catch {}

    try {
      this.db.exec(`ALTER TABLE proj_contact_unified DROP COLUMN canonical_id`);
    } catch {}

    try {
      this.db.exec(`ALTER TABLE proj_contact_map_lid_pn DROP COLUMN source_event_id`);
    } catch {}

    try {
      this.stmt(`DROP TABLE IF EXISTS proj_contact_map_lid_pn`).run();
    } catch {}

    try {
      this.db.exec(`ALTER TABLE proj_poll_vote DROP COLUMN updated_at`);
    } catch {}

    try {
      this.db.exec(`ALTER TABLE proj_event_response DROP COLUMN updated_at`);
    } catch {}

    try {
      this.db.exec(`ALTER TABLE proj_calls DROP COLUMN updated_at`);
    } catch {}

    try {
      this.db.exec(`ALTER TABLE proj_message_media DROP COLUMN updated_at`);
    } catch {}

    try {
      this.db.exec(`ALTER TABLE proj_checkpoint DROP COLUMN updated_at`);
    } catch {}

    try {
      this.db.exec(`ALTER TABLE proj_contact_unified DROP COLUMN updated_at`);
    } catch {}

    try {
      this.db.exec(`ALTER TABLE proj_chats DROP COLUMN updated_at`);
    } catch {}

    try {
      this.db.exec(`ALTER TABLE proj_messages DROP COLUMN updated_at`);
    } catch {}

    try {
      this.db.exec(`ALTER TABLE proj_community DROP COLUMN updated_at`);
    } catch {}

    try {
      this.db.exec(`ALTER TABLE proj_community_link DROP COLUMN updated_at`);
    } catch {}

    try {
      this.db.exec(`ALTER TABLE proj_newsletters DROP COLUMN updated_at`);
    } catch {}

    try {
      this.db.exec(`ALTER TABLE proj_status DROP COLUMN updated_at`);
    } catch {}

    try {
      this.db.exec(`ALTER TABLE proj_contact_unified DROP COLUMN created_at`);
    } catch {}

    try {
      this.db.exec(`ALTER TABLE proj_messages DROP COLUMN created_at`);
    } catch {}

    try {
      this.db.exec(`ALTER TABLE meta DROP COLUMN updated_at`);
    } catch {}

    try {
      this.db.exec(`ALTER TABLE proj_group_participant DROP COLUMN updated_at`);
    } catch {}

    try {
      this.stmt(`DROP INDEX IF EXISTS idx_proj_messages_sender_jid`).run();
    } catch {}

    try {
      this.stmt(`DROP INDEX IF EXISTS idx_proj_community_link_group_jid`).run();
    } catch {}

    try {
      this.stmt(`DROP INDEX IF EXISTS idx_proj_newsletter_participant_phone`).run();
    } catch {}

    try {
      this.stmt(`DROP INDEX IF EXISTS idx_proj_group_participant_group_jid`).run();
    } catch {}

    try {
      this.stmt(`DROP INDEX IF EXISTS idx_proj_newsletter_participant_newsletter_jid`).run();
    } catch {}

    try {
      this.stmt(`DROP INDEX IF EXISTS idx_proj_newsletter_participant_newsletter_lid`).run();
    } catch {}

    try {
      this.stmt(`DROP INDEX IF EXISTS idx_proj_newsletter_participant_newsletter_pn_jid`).run();
    } catch {}

    try {
      this.stmt(`DROP INDEX IF EXISTS idx_proj_poll_vote_message_id`).run();
    } catch {}

    try {
      this.stmt(`DROP INDEX IF EXISTS idx_proj_event_response_message_id`).run();
    } catch {}

    try {
      this.db.exec(`ALTER TABLE proj_group DROP COLUMN owner_jid`);
    } catch {}

    try {
      this.db.exec(`ALTER TABLE proj_contact_unified DROP COLUMN last_event_id`);
    } catch {}

    try {
      this.db.exec(`ALTER TABLE proj_chats DROP COLUMN last_event_id`);
    } catch {}

    try {
      this.db.exec(`ALTER TABLE proj_group DROP COLUMN last_event_id`);
    } catch {}

    try {
      this.db.exec(`ALTER TABLE proj_group_participant DROP COLUMN last_event_id`);
    } catch {}

    try {
      this.db.exec(`ALTER TABLE proj_community DROP COLUMN last_event_id`);
    } catch {}

    try {
      this.db.exec(`ALTER TABLE proj_community_link DROP COLUMN last_event_id`);
    } catch {}

    try {
      this.db.exec(`ALTER TABLE proj_newsletters DROP COLUMN last_event_id`);
    } catch {}

    try {
      this.db.exec(`ALTER TABLE proj_newsletter_participant DROP COLUMN last_event_id`);
    } catch {}

    try {
      this.stmt(`
        UPDATE proj_chats
        SET display_name = NULL
        WHERE chat_kind = 'group'
          AND EXISTS (
            SELECT 1
            FROM proj_group g
            WHERE g.group_jid = proj_chats.chat_id
              AND COALESCE(g.subject, '') != ''
          )
      `).run();
    } catch {}

    try {
      this.stmt(`
        UPDATE proj_chats
        SET display_name = NULL
        WHERE chat_kind = 'newsletter'
          AND EXISTS (
            SELECT 1
            FROM proj_newsletters n
            WHERE n.newsletter_jid = proj_chats.chat_id
              AND COALESCE(n.name, '') != ''
          )
      `).run();
    } catch {}

    try {
      this.stmt(`
        UPDATE proj_chats
        SET profile_picture = NULL
        WHERE chat_kind = 'group'
          AND (
            EXISTS (
              SELECT 1
              FROM proj_group g
              WHERE g.group_jid = proj_chats.chat_id
                AND COALESCE(g.profile_picture, '') != ''
            )
            OR EXISTS (
              SELECT 1
              FROM proj_community c
              WHERE c.community_jid = proj_chats.chat_id
                AND COALESCE(c.profile_picture, '') != ''
            )
          )
      `).run();
    } catch {}

    try {
      this.stmt(`
        UPDATE proj_chats
        SET profile_picture = NULL
        WHERE chat_kind = 'newsletter'
          AND EXISTS (
            SELECT 1
            FROM proj_newsletters n
            WHERE n.newsletter_jid = proj_chats.chat_id
              AND COALESCE(n.picture, '') != ''
          )
      `).run();
    } catch {}

    try {
      this.stmt(`
        UPDATE proj_chats
        SET canonical_jid = NULL,
            phone = NULL
        WHERE chat_kind IN ('group', 'newsletter', 'status', 'broadcast')
      `).run();
    } catch {}

    try {
      this.stmt(`
        UPDATE proj_contact_unified
        SET canonical_jid = CASE WHEN canonical_jid LIKE '%@lid' THEN NULL ELSE canonical_jid END,
            pn_jid = CASE WHEN pn_jid LIKE '%@lid' THEN NULL ELSE pn_jid END,
            phone = CASE
              WHEN lid_jid LIKE '%@lid'
               AND phone = substr(lid_jid, 1, instr(lid_jid, '@') - 1)
                THEN NULL
              ELSE phone
            END
        WHERE canonical_jid LIKE '%@lid'
           OR pn_jid LIKE '%@lid'
           OR (
             lid_jid LIKE '%@lid'
             AND phone = substr(lid_jid, 1, instr(lid_jid, '@') - 1)
           )
      `).run();
    } catch {}

    try {
      this.stmt(`
        UPDATE proj_chats
        SET canonical_jid = CASE WHEN canonical_jid LIKE '%@lid' THEN NULL ELSE canonical_jid END,
            phone = CASE
              WHEN chat_id LIKE '%@lid'
               AND phone = substr(chat_id, 1, instr(chat_id, '@') - 1)
                THEN NULL
              ELSE phone
            END
        WHERE canonical_jid LIKE '%@lid'
           OR (
             chat_id LIKE '%@lid'
             AND phone = substr(chat_id, 1, instr(chat_id, '@') - 1)
           )
      `).run();
    } catch {}

    try {
      this.stmt(`
        UPDATE proj_group_participant
        SET participant_pn_jid = CASE WHEN participant_pn_jid LIKE '%@lid' THEN NULL ELSE participant_pn_jid END,
            participant_phone = CASE
              WHEN participant_lid LIKE '%@lid'
               AND participant_phone = substr(participant_lid, 1, instr(participant_lid, '@') - 1)
                THEN NULL
              ELSE participant_phone
            END
        WHERE participant_pn_jid LIKE '%@lid'
           OR (
             participant_lid LIKE '%@lid'
             AND participant_phone = substr(participant_lid, 1, instr(participant_lid, '@') - 1)
           )
      `).run();
    } catch {}

    try {
      this.stmt(`
        UPDATE proj_newsletter_participant
        SET participant_pn_jid = CASE WHEN participant_pn_jid LIKE '%@lid' THEN NULL ELSE participant_pn_jid END,
            participant_phone = CASE
              WHEN participant_lid LIKE '%@lid'
               AND participant_phone = substr(participant_lid, 1, instr(participant_lid, '@') - 1)
                THEN NULL
              ELSE participant_phone
            END
        WHERE participant_pn_jid LIKE '%@lid'
           OR (
             participant_lid LIKE '%@lid'
             AND participant_phone = substr(participant_lid, 1, instr(participant_lid, '@') - 1)
           )
      `).run();
    } catch {}

    try {
      this.stmt(`
        UPDATE proj_messages
        SET sender_pn_jid = CASE WHEN sender_pn_jid LIKE '%@lid' THEN NULL ELSE sender_pn_jid END,
            sender_phone = CASE
              WHEN sender_lid LIKE '%@lid'
               AND sender_phone = substr(sender_lid, 1, instr(sender_lid, '@') - 1)
                THEN NULL
              ELSE sender_phone
            END
        WHERE sender_pn_jid LIKE '%@lid'
           OR (
             sender_lid LIKE '%@lid'
             AND sender_phone = substr(sender_lid, 1, instr(sender_lid, '@') - 1)
           )
      `).run();
    } catch {}

    try {
      const directChatRows = this.stmt(`
        SELECT
          chat_id,
          canonical_jid,
          phone,
          display_name,
          profile_picture
        FROM proj_chats
        WHERE chat_kind = 'direct'
          AND COALESCE(canonical_jid, phone, display_name, profile_picture, '') != ''
      `).all();
      const compactDirectChat = this.stmt(`
        UPDATE proj_chats
        SET canonical_jid = ?,
            phone = ?,
            display_name = ?,
            profile_picture = ?
        WHERE chat_id = ?
      `);
      for (const row of directChatRows) {
        const contact = this.stmt(`
          SELECT canonical_jid, pn_jid, lid_jid, phone, display_name, short_name, push_name, verified_name, profile_picture
          FROM proj_contact_unified
          WHERE canonical_jid IN (?, ?)
             OR pn_jid IN (?, ?)
             OR lid_jid = ?
             OR phone = ?
          LIMIT 1
        `).get(
          row.chat_id || '',
          row.canonical_jid || '',
          row.chat_id || '',
          row.canonical_jid || '',
          row.chat_id || '',
          row.phone || ''
        );
        const hasCentralName = !!projectionMeaningfulName(
          contact?.display_name,
          contact?.short_name,
          contact?.push_name,
          contact?.verified_name
        );
        const hasCentralPicture = !!pickProjectionText(contact?.profile_picture);
        const normalizedChatCanonical = normalizeProjectionDirectJid(row.chat_id) || '';
        const derivableDirectPhone = /@s\.whatsapp\.net$/i.test(String(row.chat_id || ''))
          ? normalizePhoneDigits(row.chat_id)
          : '';
        const redundantCanonical = !!pickProjectionText(row.canonical_jid) && (
          row.canonical_jid === normalizedChatCanonical
          || row.canonical_jid === pickProjectionText(contact?.canonical_jid)
          || row.canonical_jid === pickProjectionText(contact?.pn_jid)
          || row.canonical_jid === pickProjectionText(contact?.lid_jid)
        );
        const rowPhone = normalizePhoneDigits(row.phone || '');
        const redundantPhone = !!rowPhone && (
          rowPhone === normalizePhoneDigits(contact?.phone || '')
          || rowPhone === derivableDirectPhone
        );
        if (!redundantCanonical && !redundantPhone && !hasCentralName && !hasCentralPicture) continue;
        compactDirectChat.run(
          redundantCanonical ? null : row.canonical_jid,
          redundantPhone ? null : row.phone,
          hasCentralName ? null : row.display_name,
          hasCentralPicture ? null : row.profile_picture,
          row.chat_id
        );
      }
    } catch {}

    try {
      const participantRows = this.stmt(`
        SELECT
          group_jid,
          participant_jid,
          participant_lid,
          participant_pn_jid,
          participant_phone,
          display_name,
          notify,
          verified_name,
          profile_picture
        FROM proj_group_participant
        WHERE COALESCE(participant_phone, display_name, notify, verified_name, profile_picture, '') != ''
      `).all();
      const compactParticipant = this.stmt(`
        UPDATE proj_group_participant
        SET participant_phone = ?,
            display_name = ?,
            notify = ?,
            verified_name = ?,
            profile_picture = ?
        WHERE group_jid = ? AND participant_jid = ?
      `);
      for (const row of participantRows) {
        const contact = this.stmt(`
          SELECT phone, display_name, short_name, push_name, verified_name, profile_picture
          FROM proj_contact_unified
          WHERE canonical_jid IN (?, ?, ?)
             OR pn_jid IN (?, ?, ?)
             OR lid_jid IN (?, ?, ?)
             OR phone = ?
          LIMIT 1
        `).get(
          row.participant_jid || '',
          row.participant_pn_jid || '',
          row.participant_lid || '',
          row.participant_jid || '',
          row.participant_pn_jid || '',
          row.participant_lid || '',
          row.participant_jid || '',
          row.participant_pn_jid || '',
          row.participant_lid || '',
          row.participant_phone || ''
        );
        const hasCentralName = !!projectionMeaningfulName(
          contact?.display_name,
          contact?.short_name,
          contact?.push_name,
          contact?.verified_name
        );
        const hasCentralPicture = !!pickProjectionText(contact?.profile_picture);
        const derivableParticipantPhone = /@s\.whatsapp\.net$/i.test(String(row.participant_pn_jid || row.participant_jid || ''))
          ? normalizePhoneDigits(row.participant_pn_jid || row.participant_jid || '')
          : '';
        const rowPhone = normalizePhoneDigits(row.participant_phone || '');
        const redundantPhone = !!rowPhone && (
          rowPhone === normalizePhoneDigits(contact?.phone || '')
          || rowPhone === derivableParticipantPhone
        );
        if (!redundantPhone && !hasCentralName && !hasCentralPicture) continue;
        compactParticipant.run(
          redundantPhone ? null : row.participant_phone,
          hasCentralName ? null : row.display_name,
          hasCentralName ? null : row.notify,
          hasCentralName ? null : row.verified_name,
          hasCentralPicture ? null : row.profile_picture,
          row.group_jid,
          row.participant_jid
        );
      }
    } catch {}

    try {
      const newsletterRows = this.stmt(`
        SELECT
          newsletter_jid,
          participant_jid,
          participant_lid,
          participant_pn_jid,
          participant_phone,
          display_name
        FROM proj_newsletter_participant
        WHERE COALESCE(participant_phone, display_name, '') != ''
      `).all();
      const compactNewsletterParticipant = this.stmt(`
        UPDATE proj_newsletter_participant
        SET participant_phone = ?,
            display_name = ?
        WHERE newsletter_jid = ? AND participant_jid = ?
      `);
      for (const row of newsletterRows) {
        const contact = this.stmt(`
          SELECT phone, display_name, short_name, push_name, verified_name
          FROM proj_contact_unified
          WHERE canonical_jid IN (?, ?, ?)
             OR pn_jid IN (?, ?, ?)
             OR lid_jid IN (?, ?, ?)
             OR phone = ?
          LIMIT 1
        `).get(
          row.participant_jid || '',
          row.participant_pn_jid || '',
          row.participant_lid || '',
          row.participant_jid || '',
          row.participant_pn_jid || '',
          row.participant_lid || '',
          row.participant_jid || '',
          row.participant_pn_jid || '',
          row.participant_lid || '',
          row.participant_phone || ''
        );
        const hasCentralName = !!projectionMeaningfulName(
          contact?.display_name,
          contact?.short_name,
          contact?.push_name,
          contact?.verified_name
        );
        const derivableParticipantPhone = /@s\.whatsapp\.net$/i.test(String(row.participant_pn_jid || row.participant_jid || ''))
          ? normalizePhoneDigits(row.participant_pn_jid || row.participant_jid || '')
          : '';
        const rowPhone = normalizePhoneDigits(row.participant_phone || '');
        const redundantPhone = !!rowPhone && (
          rowPhone === normalizePhoneDigits(contact?.phone || '')
          || rowPhone === derivableParticipantPhone
        );
        if (!redundantPhone && !hasCentralName) continue;
        compactNewsletterParticipant.run(
          redundantPhone ? null : row.participant_phone,
          hasCentralName ? null : row.display_name,
          row.newsletter_jid,
          row.participant_jid
        );
      }
    } catch {}

    try {
      const messageRows = this.stmt(`
        SELECT
          message_id,
          sender_jid,
          sender_lid,
          sender_pn_jid,
          sender_phone,
          sender_name
        FROM proj_messages
        WHERE sender_pn_jid LIKE '%@lid'
           OR COALESCE(sender_phone, sender_name, '') != ''
      `).all();
      const compactMessageSender = this.stmt(`
        UPDATE proj_messages
        SET sender_pn_jid = ?,
            sender_phone = ?,
            sender_name = ?
        WHERE message_id = ?
      `);
      for (const row of messageRows) {
        const contact = this.stmt(`
          SELECT phone, display_name, short_name, push_name, verified_name
          FROM proj_contact_unified
          WHERE canonical_jid IN (?, ?, ?)
             OR pn_jid IN (?, ?, ?)
             OR lid_jid IN (?, ?, ?)
             OR phone = ?
          LIMIT 1
        `).get(
          row.sender_jid || '',
          row.sender_pn_jid || '',
          row.sender_lid || '',
          row.sender_jid || '',
          row.sender_pn_jid || '',
          row.sender_lid || '',
          row.sender_jid || '',
          row.sender_pn_jid || '',
          row.sender_lid || '',
          row.sender_phone || ''
        );
        const hasCentralName = !!projectionMeaningfulName(
          contact?.display_name,
          contact?.short_name,
          contact?.push_name,
          contact?.verified_name
        );
        const rowPhone = normalizePhoneDigits(row.sender_phone || '');
        const derivableSenderPhone = /@s\.whatsapp\.net$/i.test(String(row.sender_pn_jid || row.sender_jid || ''))
          ? normalizePhoneDigits(row.sender_pn_jid || row.sender_jid || '')
          : '';
        const redundantPhone = !!rowPhone && (
          rowPhone === normalizePhoneDigits(contact?.phone || '')
          || rowPhone === derivableSenderPhone
        );
        const senderPnIsLid = String(row.sender_pn_jid || '').endsWith('@lid');
        if (!senderPnIsLid && !hasCentralName && !redundantPhone) continue;
        compactMessageSender.run(
          senderPnIsLid ? null : row.sender_pn_jid,
          redundantPhone ? null : row.sender_phone,
          hasCentralName ? null : row.sender_name,
          row.message_id
        );
      }
    } catch {}

    try {
      this.db.exec(`ALTER TABLE proj_messages DROP COLUMN raw_event_id`);
    } catch {}

    try {
      this.db.exec(`ALTER TABLE proj_message_media DROP COLUMN media_sha256`);
    } catch {}

    try {
      this.db.exec(`ALTER TABLE proj_message_media DROP COLUMN file_sha256`);
    } catch {}

    try {
      this.db.exec(`ALTER TABLE proj_message_media DROP COLUMN file_length`);
    } catch {}

    try {
      this.stmt(`DROP INDEX IF EXISTS idx_proj_message_media_chat_id`).run();
    } catch {}

    try {
      this.db.exec(`ALTER TABLE proj_message_media DROP COLUMN chat_id`);
    } catch {}

    try {
      this.stmt(`DROP INDEX IF EXISTS idx_proj_presence_updated_at`).run();
    } catch {}

    try {
      this.stmt(`DROP TABLE IF EXISTS proj_presence`).run();
    } catch {}

    try {
      this.stmt(`DROP INDEX IF EXISTS idx_proj_message_reaction_message_id`).run();
    } catch {}

    try {
      this.stmt(`DROP TABLE IF EXISTS proj_message_reaction`).run();
    } catch {}

    try {
      this.db.exec(`ALTER TABLE proj_messages DROP COLUMN quoted_message_id`);
    } catch {}

    try {
      this.db.exec(`ALTER TABLE proj_messages DROP COLUMN media_key`);
    } catch {}

    try {
      this.db.exec(`ALTER TABLE proj_status DROP COLUMN media_key`);
    } catch {}

    try {
      this.stmt(`DROP INDEX IF EXISTS idx_proj_status_author_ts`).run();
    } catch {}

    try {
      this.db.exec(`ALTER TABLE proj_status DROP COLUMN author_jid`);
    } catch {}

    try {
      this.db.exec(`ALTER TABLE proj_status DROP COLUMN author_lid`);
    } catch {}

    try {
      this.db.exec(`ALTER TABLE proj_status DROP COLUMN author_pn_jid`);
    } catch {}

    try {
      this.db.exec(`ALTER TABLE proj_status DROP COLUMN message_type`);
    } catch {}

    try {
      this.db.exec(`ALTER TABLE proj_status DROP COLUMN caption`);
    } catch {}

    try {
      this.stmt(`CREATE INDEX IF NOT EXISTS idx_proj_status_timestamp ON proj_status (timestamp DESC)`).run();
    } catch {}
  }

  repairWeakProjectedContactDisplayNames() {
    try {
      const rows = this.stmt(`
        SELECT contact_uid, display_name, short_name, push_name, verified_name
        FROM proj_contact_unified
        WHERE COALESCE(display_name, '') != ''
      `).all();
      if (!rows.length) return;
      const update = this.stmt(`
        UPDATE proj_contact_unified
        SET display_name = ?,
            display_name_rank = ?
        WHERE contact_uid = ?
      `);
      for (const row of rows) {
        if (!projectionPhoneLikeLabel(row.display_name)) continue;
        const replacement = projectionContactNameCandidate({
          notify: row.short_name,
          pushName: row.push_name,
          verifiedName: row.verified_name,
        });
        update.run(replacement.name || null, replacement.name ? replacement.rank : 0, row.contact_uid);
      }
    } catch {}
  }

  repairBusinessCategoryProjectedContactDisplayNames() {
    try {
      const rows = this.stmt(`
        SELECT contact_uid, display_name, short_name, push_name, verified_name, display_name_rank
        FROM proj_contact_unified
        WHERE COALESCE(display_name, '') != ''
          AND COALESCE(display_name_rank, 0) < 100
          AND COALESCE(short_name, '') = ''
          AND COALESCE(push_name, '') = ''
          AND COALESCE(verified_name, '') = ''
      `).all();
      if (!rows.length) return;
      const update = this.stmt(`
        UPDATE proj_contact_unified
        SET display_name = NULL,
            display_name_rank = 0
        WHERE contact_uid = ?
      `);
      for (const row of rows) {
        if (
          !isWeakIdentityLabel(row.display_name)
          && !isBusinessCategoryIdentityLabel(row.display_name)
          && !isProfileDescriptionIdentityLabel(row.display_name)
        ) continue;
        update.run(row.contact_uid);
      }
    } catch {}
  }

  repairBrowserCacheProjectedContactRanks() {
    try {
      const events = this.stmt(`
        SELECT payload
        FROM ingest_events
        WHERE event_type = 'contacts.identity.evidence'
        ORDER BY id DESC
        LIMIT 5000
      `).all();
      if (!events.length) return;
      const update = this.stmt(`
        UPDATE proj_contact_unified
        SET display_name_rank = CASE
          WHEN COALESCE(display_name_rank, 0) > 60 THEN 60
          ELSE COALESCE(display_name_rank, 0)
        END
        WHERE display_name = ?
          AND COALESCE(display_name_rank, 0) >= 100
          AND (
            contact_uid = ?
            OR canonical_jid = ?
            OR pn_jid = ?
            OR lid_jid = ?
            OR phone = ?
          )
      `);
      const seen = new Set();
      for (const event of events) {
        let payload = null;
        try { payload = event.payload ? JSON.parse(event.payload) : null; } catch {}
        const identities = Array.isArray(payload?.identities) ? payload.identities : [];
        for (const identity of identities) {
          const source = String(identity?.source || payload?.source || '').trim().toLowerCase();
          if (source !== 'browser-cache') continue;
          const name = projectionMeaningfulName(identity?.name, identity?.displayName, identity?.display_name);
          if (!name) continue;
          const projected = normalizeProjectionContact(identity);
          if (!projected) continue;
          const key = [
            name,
            projected.contactUid || '',
            projected.canonicalJid || '',
            projected.pnJid || '',
            projected.lidJid || '',
            projected.phone || '',
          ].join('\u0001');
          if (seen.has(key)) continue;
          seen.add(key);
          update.run(
            name,
            projected.contactUid || '',
            projected.canonicalJid || '',
            projected.pnJid || '',
            projected.lidJid || '',
            projected.phone || ''
          );
        }
      }
    } catch {}
  }

  repairSelfNameProjectedContactLeaks() {
    const selfName = projectionMeaningfulName(this.name);
    const selfPhone = normalizePhoneDigits(this.phoneNumber);
    if (!selfName || !selfPhone) return;
    const selfJid = normalizeJid(`${selfPhone}@s.whatsapp.net`);
    try {
      this.stmt(`
        UPDATE proj_contact_unified
        SET display_name = NULL,
            display_name_rank = 0
        WHERE display_name = ?
          AND COALESCE(display_name_rank, 0) < 100
          AND COALESCE(canonical_jid, contact_uid, '') != ?
          AND COALESCE(pn_jid, '') != ?
          AND COALESCE(phone, '') != ?
      `).run(selfName, selfJid, selfJid, selfPhone);
    } catch {}
  }

  repairSecondaryMarkerProjectedContactNames() {
    try {
      this.stmt(`
        UPDATE proj_contact_unified
        SET push_name = COALESCE(push_name, LTRIM(SUBSTR(display_name, 2))),
            display_name = NULL,
            display_name_rank = 0
        WHERE display_name LIKE '~%'
          AND COALESCE(display_name_rank, 0) < 100
      `).run();
    } catch {}
  }

  repairNonSavedProjectedContactNames() {
    try {
      this.stmt(`
        UPDATE proj_contact_unified
        SET push_name = COALESCE(push_name, display_name),
            display_name = NULL,
            display_name_rank = 0
        WHERE COALESCE(display_name, '') != ''
          AND COALESCE(display_name_rank, 0) > 0
          AND COALESCE(display_name_rank, 0) < 100
      `).run();
    } catch {}
  }

  repairLidOnlyProjectedContactNames() {
    try {
      this.stmt(`
        UPDATE proj_contact_unified
        SET push_name = COALESCE(push_name, display_name),
            display_name = NULL,
            display_name_rank = 0
        WHERE COALESCE(lid_jid, '') != ''
          AND COALESCE(phone, '') = ''
          AND COALESCE(pn_jid, '') = ''
          AND (
            COALESCE(canonical_jid, '') = ''
            OR canonical_jid = lid_jid
          )
          AND COALESCE(display_name, '') != ''
          AND COALESCE(display_name_rank, 0) < 100
      `).run();
    } catch {}
  }

  repairLidDigitsProjectedAsPhoneContacts() {
    try {
      this.stmt(`
        DELETE FROM proj_contact_unified
        WHERE (
            COALESCE(phone, '') != ''
            AND lid_jid = phone || '@lid'
          )
          OR (
            COALESCE(canonical_jid, '') != ''
            AND lid_jid = REPLACE(canonical_jid, '@s.whatsapp.net', '@lid')
          )
          OR (
            COALESCE(pn_jid, '') != ''
            AND lid_jid = REPLACE(pn_jid, '@s.whatsapp.net', '@lid')
          )
      `).run();
    } catch {}
  }

  readConnectionLock() {
    try {
      return JSON.parse(fs.readFileSync(this.connectionLockPath, 'utf8'));
    } catch {
      return null;
    }
  }

  writeConnectionLock() {
    const now = Date.now();
    const payload = {
      sessionId: this.sessionId,
      pid: process.pid,
      acquiredAt: this.readConnectionLock()?.acquiredAt || now,
      updatedAt: now,
    };
    fs.writeFileSync(this.connectionLockPath, JSON.stringify(payload));
    this.connectionLockHeld = true;
    return payload;
  }

  acquireConnectionLock({ force = false } = {}) {
    fs.mkdirSync(this.sessionDir, { recursive: true });
    const now = Date.now();
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const fd = fs.openSync(this.connectionLockPath, 'wx');
        try {
          fs.writeSync(fd, JSON.stringify({
            sessionId: this.sessionId,
            pid: process.pid,
            acquiredAt: now,
            updatedAt: now,
          }));
        } finally {
          fs.closeSync(fd);
        }
        this.connectionLockHeld = true;
        return true;
      } catch (error) {
        if (error?.code !== 'EEXIST') throw error;
      }

      const existing = this.readConnectionLock();
      const existingPid = Number(existing?.pid || 0) || 0;
      const ageMs = now - (Number(existing?.updatedAt || existing?.acquiredAt || 0) || 0);
      const stale = !existing || !existingPid || ageMs > SESSION_CONNECTION_LOCK_TTL_MS || !isProcessAlive(existingPid);
      if (existingPid === process.pid) {
        this.writeConnectionLock();
        return true;
      }
      if (force || stale) {
        try { fs.rmSync(this.connectionLockPath, { force: true }); } catch {}
        continue;
      }

      this.connectionStatus = 'conflict';
      this.connectionBlockedByReplacement = true;
      this.isConnected = false;
      this.persistSummary();
      wsManager.emitConnectionStatus(this.sessionId, 'conflict', { reason: 'local_connection_lock', pid: existingPid });
      throw new Error(`Session is already connected by local process ${existingPid}`);
    }
    return false;
  }

  releaseConnectionLock({ force = false } = {}) {
    const existing = this.readConnectionLock();
    const existingPid = Number(existing?.pid || 0) || 0;
    if (force || existingPid === process.pid || this.connectionLockHeld) {
      try { fs.rmSync(this.connectionLockPath, { force: true }); } catch {}
      this.connectionLockHeld = false;
    }
  }

  hasStoredAuth() {
    return fs.existsSync(path.join(this.authDir, 'creds.json'));
  }

  // True when creds.json captured an account (`me`) during pairing but the
  // companion registration never completed (`registered` !== true). WhatsApp
  // terminates every reconnect attempt of this state with 428.
  isHalfRegisteredCredsState() {
    try {
      const credsPath = path.join(this.authDir, 'creds.json');
      if (!fs.existsSync(credsPath)) return false;
      const creds = JSON.parse(fs.readFileSync(credsPath, 'utf8'));
      return !!creds.me && creds.registered !== true;
    } catch {
      return false;
    }
  }

  shouldAutoReconnect() {
    return !['logged_out', 'conflict'].includes(this.connectionStatus) && this.hasStoredAuth();
  }

  hasStoredHistorySync() {
    try {
      const row = this.stmt(`
        SELECT 1 AS found
        FROM ingest_events
        WHERE event_type = 'messaging-history.set'
        LIMIT 1
      `).get();
      return !!row?.found;
    } catch {
      return false;
    }
  }

  historySyncPayloadHasMessageHistory(payload = {}) {
    if (Array.isArray(payload?.messages) && payload.messages.length > 0) return true;
    if (Array.isArray(payload?.chats) && payload.chats.some((chat) => Array.isArray(chat?.messages) && chat.messages.length > 0)) {
      return true;
    }
    if (Array.isArray(payload?.conversations) && payload.conversations.some((chat) => Array.isArray(chat?.messages) && chat.messages.length > 0)) {
      return true;
    }
    return false;
  }

  hasStoredMessageHistorySync() {
    // Memoized: this replays up to 5000 large history-set payloads from
    // ingest_events on every call, and it runs on every 'open' (reconnects
    // included). Cache per ingest_events append count; new history events bump
    // the counter and invalidate naturally.
    if (this.storedMessageHistoryCache && this.storedMessageHistoryCache.appendCount === this.rawEventAppendCount) {
      return this.storedMessageHistoryCache.value;
    }
    try {
      const rows = this.stmt(`
        SELECT payload
        FROM ingest_events
        WHERE event_type = 'messaging-history.set'
        ORDER BY id DESC
        LIMIT 5000
      `).all();
      const value = rows.some((row) => this.historySyncPayloadHasMessageHistory(parseStoredJson(row?.payload, null)));
      this.storedMessageHistoryCache = { appendCount: this.rawEventAppendCount, value };
      return value;
    } catch {
      return false;
    }
  }

  shouldRequestFullHistorySync() {
    if (BAILEYS_SYNC_FULL_HISTORY_OVERRIDE != null) return BAILEYS_SYNC_FULL_HISTORY_OVERRIDE;
    // Default OFF for small-resource hosts: full-history sync pulls the
    // account's ENTIRE archive into RAM on every authenticated reconnect
    // (measured: ~470MB RSS for a single session with it enabled). Opt in
    // explicitly with BAILEYS_SYNC_FULL_HISTORY=true on big servers.
    return false;
  }

  shouldProcessHistorySyncNotification(notification = {}) {
    // With the lazy default, incoming history-sync notifications are still
    // processed when they arrive organically (they carry recent chats);
    // only the explicit full-history request is suppressed.
    if (BAILEYS_SYNC_FULL_HISTORY_OVERRIDE === false) return false;
    return true;
  }

  shouldAutoBackfillInitialHistory() {
    if (BAILEYS_SYNC_FULL_HISTORY_OVERRIDE === false) return false;
    return !this.hasStoredMessageHistorySync();
  }

  // The Baileys device identity (browser triple) is embedded in the pairing
  // QR (buildPairingQRData), in the registration node (os/platformType) and in
  // every login node (userAgent/webInfo). It MUST stay identical across the
  // pairing connect and all later logins: switching it after a successful scan
  // makes WhatsApp terminate every reconnect with 428 "Connection
  // Terminated". Always use Baileys' fixed default identity (macOS/Chrome) —
  // never vary it by auth state. With browser[1] === 'Chrome', `syncFullHistory`
  // no longer alters the login payload (webSubPlatform stays WEB_BROWSER), so
  // flipping it for authenticated reconnects is protocol-safe.
  getBaileysBrowserConfig() {
    return undefined;
  }

  getInitialHistoryBackfillAnchors(limit = INITIAL_HISTORY_BACKFILL_CHAT_LIMIT) {
    try {
      return this.stmt(`
        SELECT
          m.chat_id,
          m.message_id,
          m.timestamp,
          m.from_me,
          m.sender_jid,
          m.sender_lid,
          m.sender_pn_jid,
          m.payload
        FROM proj_messages m
        JOIN (
          SELECT chat_id, MIN(COALESCE(timestamp, 0)) AS oldest_ts
          FROM proj_messages
          WHERE COALESCE(timestamp, 0) > 0
            AND chat_id != 'status@broadcast'
            AND chat_id NOT LIKE '%@broadcast'
            AND COALESCE(type, '') NOT IN ('reaction', 'poll_vote', 'notification', 'system', 'protocol')
          GROUP BY chat_id
        ) oldest ON oldest.chat_id = m.chat_id AND oldest.oldest_ts = COALESCE(m.timestamp, 0)
        WHERE COALESCE(m.timestamp, 0) > 0
          AND m.chat_id != 'status@broadcast'
          AND m.chat_id NOT LIKE '%@broadcast'
          AND COALESCE(m.type, '') NOT IN ('reaction', 'poll_vote', 'notification', 'system', 'protocol')
        ORDER BY COALESCE(m.timestamp, 0) ASC, m.message_id ASC
        LIMIT ?
      `).all(Math.max(Number(limit || INITIAL_HISTORY_BACKFILL_CHAT_LIMIT) || INITIAL_HISTORY_BACKFILL_CHAT_LIMIT, 1));
    } catch {
      return [];
    }
  }

  historyBackfillKeyFromAnchor(anchor = {}) {
    const raw = parseStoredJson(anchor?.payload, null);
    const rawKey = raw?.key && typeof raw.key === 'object' ? raw.key : {};
    const key = {
      remoteJid: normalizeJid(rawKey.remoteJid || anchor.chat_id),
      id: String(rawKey.id || anchor.message_id || '').trim(),
      fromMe: Object.prototype.hasOwnProperty.call(rawKey, 'fromMe') ? !!rawKey.fromMe : !!anchor.from_me,
    };
    const participant = normalizeJid(rawKey.participant || anchor.sender_jid || anchor.sender_pn_jid || anchor.sender_lid);
    if (participant) key.participant = participant;
    return key.remoteJid && key.id ? key : null;
  }

  scheduleInitialHistoryBackfill() {
    if (this.initialHistoryBackfillTimer) {
      clearTimeout(this.initialHistoryBackfillTimer);
      this.initialHistoryBackfillTimer = null;
    }
    if (!this.shouldAutoBackfillInitialHistory()) return;
    this.initialHistoryBackfillTimer = setTimeout(() => {
      this.initialHistoryBackfillTimer = null;
      this.requestInitialHistoryBackfill().catch((error) => {
        this.appendRawEvent('history.backfill.error', { message: error?.message || String(error) });
      });
    }, INITIAL_HISTORY_BACKFILL_DELAY_MS);
    if (typeof this.initialHistoryBackfillTimer.unref === 'function') {
      this.initialHistoryBackfillTimer.unref();
    }
  }

  hasProjectedParticipatingData() {
    try {
      const row = this.stmt(`
        SELECT
          (SELECT COUNT(*) FROM proj_group) AS groups_count,
          (SELECT COUNT(*) FROM proj_community) AS communities_count
      `).get();
      return Number(row?.groups_count || 0) > 0 || Number(row?.communities_count || 0) > 0;
    } catch {
      return false;
    }
  }

  scheduleParticipatingResourceSync(reason = 'connect') {
    if (!PARTICIPATING_SYNC_ON_CONNECT) return;
    if (this.participatingSyncTimer) {
      clearTimeout(this.participatingSyncTimer);
      this.participatingSyncTimer = null;
    }

    const now = Date.now();
    const lastAttemptAt = Number(this.getMeta('participatingSyncLastAttemptAt', 0) || 0) || 0;
    if (lastAttemptAt > 0 && now - lastAttemptAt < PARTICIPATING_SYNC_MIN_INTERVAL_MS && this.hasProjectedParticipatingData()) {
      return;
    }

    this.participatingSyncTimer = setTimeout(() => {
      this.participatingSyncTimer = null;
      this.syncParticipatingResources({ reason }).catch((error) => {
        this.appendRawEvent('participating.sync.error', { reason, message: error?.message || String(error) });
      });
    }, PARTICIPATING_SYNC_DELAY_MS);
    if (typeof this.participatingSyncTimer.unref === 'function') {
      this.participatingSyncTimer.unref();
    }
  }

  async syncParticipatingResources(options = {}) {
    if (this.participatingSyncPromise) return this.participatingSyncPromise;
    const reason = String(options?.reason || 'manual').trim() || 'manual';
    this.participatingSyncPromise = (async () => {
      if (!this.isConnected || !this.socket) return { skipped: 'not_connected' };

      const now = Date.now();
      this.setMeta('participatingSyncLastAttemptAt', now);
      const result = {
        reason,
        groups: 0,
        communities: 0,
        errors: [],
      };

      try {
        const groups = await this.listParticipatingGroups();
        const rows = Object.values(groups || {});
        result.groups = rows.length;
        for (const metadata of rows) {
          this.upsertProjectedGroup(metadata, null, now);
        }
      } catch (error) {
        result.errors.push({ resource: 'groups', message: error?.message || String(error) });
      }

      try {
        const communities = await this.listParticipatingCommunities();
        result.communities = Object.values(communities || {}).length;
      } catch (error) {
        result.errors.push({ resource: 'communities', message: error?.message || String(error) });
      }

      this.appendRawEvent(result.errors.length ? 'participating.sync.partial' : 'participating.sync.completed', result);
      this.closeProjectionReadCache();
      wsManager.emitToSession(this.sessionId, 'participating.sync', {
        sessionId: this.sessionId,
        ...result,
      });
      return result;
    })().finally(() => {
      this.participatingSyncPromise = null;
    });
    return this.participatingSyncPromise;
  }

  async requestInitialHistoryBackfill() {
    if (!this.isConnected || !this.socket) return { requested: 0, skipped: 'not_connected' };
    if (!this.shouldAutoBackfillInitialHistory()) return { requested: 0, skipped: 'history_sync_present' };

    const now = Date.now();
    const lastAttemptAt = Number(this.getMeta('initialHistoryBackfillLastAttemptAt', 0) || 0) || 0;
    if (lastAttemptAt > 0 && now - lastAttemptAt < INITIAL_HISTORY_BACKFILL_MIN_INTERVAL_MS) {
      return { requested: 0, skipped: 'throttled', lastAttemptAt };
    }

    const anchors = this.getInitialHistoryBackfillAnchors();
    if (!anchors.length) {
      this.appendRawEvent('history.backfill.skip', { reason: 'no_visible_anchors' });
      return { requested: 0, skipped: 'no_visible_anchors' };
    }

    this.setMeta('initialHistoryBackfillLastAttemptAt', now);
    const results = [];
    for (const anchor of anchors) {
      if (!this.isConnected || !this.socket) break;
      const key = this.historyBackfillKeyFromAnchor(anchor);
      if (!key) continue;
      try {
        const syncId = await this.fetchMessageHistory(INITIAL_HISTORY_BACKFILL_MESSAGE_COUNT, key, Number(anchor.timestamp || 0));
        results.push({ chatId: key.remoteJid, messageId: key.id, syncId: syncId || null });
        await sleep(500);
      } catch (error) {
        results.push({ chatId: key.remoteJid, messageId: key.id, error: error?.message || String(error) });
      }
    }

    this.appendRawEvent('history.backfill.requested', {
      count: INITIAL_HISTORY_BACKFILL_MESSAGE_COUNT,
      anchors: results.length,
      requested: results.filter((item) => !item.error).length,
      results: results.slice(0, 20),
    });
    return { requested: results.filter((item) => !item.error).length, anchors: results.length };
  }

  prepareForRestore() {
    this.socket = null;
    this.isConnected = false;
    this.clearQr();
    this.connectionBlockedByReplacement = this.connectionStatus === 'conflict';

    if (this.shouldAutoReconnect()) {
      this.connectionStatus = 'connecting';
      this.connectionStartedAt = Date.now();
    } else if (!['logged_out', 'conflict'].includes(this.connectionStatus)) {
      this.connectionStatus = 'disconnected';
      this.connectionStartedAt = null;
    }

    this.persistSummary();
  }

  appendRawEvent(eventType, payload) {
    if (!this.shouldRetainRawEvent(eventType, payload)) return null;
    try {
      const info = this.db
        .prepare('INSERT INTO ingest_events (event_type, payload, created_at) VALUES (?, ?, ?)')
        .run(eventType, bufferSafeJson(payload), Date.now());
      const eventId = Number(info?.lastInsertRowid || 0) || null;
      this.rawEventAppendCount = (Number(this.rawEventAppendCount || 0) || 0) + 1;
      if (this.rawEventAppendCount >= SESSION_INGEST_RETENTION_INTERVAL) {
        this.rawEventAppendCount = 0;
        this.pruneProjectedRawEvents();
      }
      return eventId;
    } catch {
      // Retention should not crash the live session.
      return null;
    }
  }

  pruneProjectedRawEvents(maxRows = SESSION_INGEST_RETENTION_MAX_ROWS) {
    const keepRows = Math.max(Number(maxRows || SESSION_INGEST_RETENTION_MAX_ROWS) || SESSION_INGEST_RETENTION_MAX_ROWS, 100);
    let deleted = 0;
    try {
      const checkpoint = this.stmt('SELECT MIN(last_ingest_event_id) AS min_id FROM proj_checkpoint').get();
      const checkpointId = Number(checkpoint?.min_id || 0) || 0;
      if (checkpointId > 0) {
        const result = this.stmt(`
          DELETE FROM ingest_events
          WHERE id <= ?
            AND id NOT IN (
              SELECT id
              FROM ingest_events
              ORDER BY id DESC
              LIMIT ?
            )
        `).run(checkpointId, keepRows);
        deleted += Number(result?.changes || 0) || 0;
      }
    } catch {}
    return deleted + this.pruneNoisyRawEvents();
  }

  pruneNoisyRawEvents(maxRowsPerType = SESSION_NOISY_EVENT_RETENTION_MAX_ROWS) {
    const keepRows = Math.max(Number(maxRowsPerType || SESSION_NOISY_EVENT_RETENTION_MAX_ROWS) || SESSION_NOISY_EVENT_RETENTION_MAX_ROWS, 5);
    let deleted = 0;
    for (const eventType of ['connection.update', 'creds.update', 'history.backfill.skip', 'history.backfill.error']) {
      try {
        const result = this.stmt(`
          DELETE FROM ingest_events
          WHERE event_type = ?
            AND id NOT IN (
              SELECT id
              FROM ingest_events
              WHERE event_type = ?
              ORDER BY id DESC
              LIMIT ?
            )
        `).run(eventType, eventType, keepRows);
        deleted += Number(result?.changes || 0) || 0;
      } catch {}
    }
    return deleted;
  }

  compactSessionDatabase({ vacuum = false } = {}) {
    this.closeProjectionReadCache();
    return compactSqliteDatabase(this.db, { vacuum });
  }

  static purgeUiDataDatabase(db, { preserveOutgoingMessages = true } = {}) {
    if (!db) return { changes: 0 };
    let changes = 0;
    const run = (sql, ...params) => {
      try {
        const result = db.prepare(sql).run(...params);
        changes += Number(result?.changes || 0) || 0;
      } catch {}
    };

    const projectionTables = [
      'proj_contact_unified',
      'proj_group',
      'proj_group_participant',
      'proj_community',
      'proj_community_link',
      'proj_newsletters',
      'proj_newsletter_participant',
      'proj_labels',
      'proj_chat_label_assoc',
      'proj_message_label_assoc',
      'proj_poll_vote',
      'proj_event_response',
      'proj_calls',
      'proj_status',
      'proj_checkpoint',
    ];

    run('DELETE FROM ingest_events');
    for (const table of projectionTables) {
      run(`DELETE FROM ${table}`);
    }

    if (preserveOutgoingMessages) {
      run('DELETE FROM proj_messages WHERE COALESCE(from_me, 0) = 0');
      run(`
        DELETE FROM proj_message_media
        WHERE message_id NOT IN (SELECT message_id FROM proj_messages)
      `);
      run(`
        DELETE FROM proj_message_info
        WHERE message_id NOT IN (SELECT message_id FROM proj_messages)
      `);
      run(`
        DELETE FROM proj_chats
        WHERE chat_id NOT IN (SELECT DISTINCT chat_id FROM proj_messages WHERE COALESCE(from_me, 0) = 1)
      `);
      run(`
        UPDATE proj_chats
        SET
          chat_kind = NULL,
          canonical_jid = NULL,
          display_name = NULL,
          phone = NULL,
          archived = 0,
          pinned = 0,
          muted = NULL,
          conversation_ts = NULL,
          last_message_id = (
            SELECT message_id
            FROM proj_messages
            WHERE proj_messages.chat_id = proj_chats.chat_id
            ORDER BY timestamp DESC, message_id DESC
            LIMIT 1
          ),
          last_message_ts = (
            SELECT timestamp
            FROM proj_messages
            WHERE proj_messages.chat_id = proj_chats.chat_id
            ORDER BY timestamp DESC, message_id DESC
            LIMIT 1
          ),
          last_message_preview = NULL,
          unread_count = 0,
          profile_picture = NULL
      `);
    } else {
      run('DELETE FROM proj_message_media');
      run('DELETE FROM proj_message_info');
      run('DELETE FROM proj_messages');
      run('DELETE FROM proj_chats');
    }

    return { changes };
  }

  purgeUiData(options = {}) {
    this.closeProjectionReadCache();
    const result = SessionRuntime.purgeUiDataDatabase(this.db, options);
    this.rawEventAppendCount = 0;
    this.storedMessageHistoryCache = null;
    this.userFeatureCache = { loadedAt: 0, features: null };
    try {
      // Conditional VACUUM: after wiping projections the file stays at its
      // high-water size unless the freelist is actually reclaimed.
      compactSqliteDatabase(this.db, { vacuum: false, vacuumThreshold: 0.25 });
    } catch {}
    return result;
  }

  purgeSessionRelatedLogs() {
    const normalizedId = String(this.sessionId || '').trim();
    if (!normalizedId) return;
    const logsDb = globalDb.getLogsDb();
    if (!logsDb) return;
    const like = `%${normalizedId}%`;
    try { logsDb.prepare('DELETE FROM webhook_logs WHERE session_id = ?').run(normalizedId); } catch {}
    try { logsDb.prepare('DELETE FROM api_logs WHERE session_id = ? OR path LIKE ? OR body LIKE ?').run(normalizedId, like, like); } catch {}
    try { logsDb.prepare('DELETE FROM automation_logs WHERE session_id = ?').run(normalizedId); } catch {}
    try { logsDb.prepare('DELETE FROM automation_run_logs WHERE session_id = ? OR payload_json LIKE ?').run(normalizedId, like); } catch {}
    try { logsDb.prepare('DELETE FROM action_logs WHERE detail LIKE ?').run(like); } catch {}
    try { globalDb.pruneAllLogTables(logsDb); } catch {}
  }

  updateProjectionCheckpoint(projectorName, eventId) {
    if (!projectorName || !eventId) return;
    try {
      this.stmt(`
        INSERT INTO proj_checkpoint (projector_name, last_ingest_event_id)
        VALUES (?, ?)
        ON CONFLICT(projector_name) DO UPDATE SET
          last_ingest_event_id = CASE
            WHEN excluded.last_ingest_event_id > proj_checkpoint.last_ingest_event_id
              THEN excluded.last_ingest_event_id
            ELSE proj_checkpoint.last_ingest_event_id
          END
      `).run(String(projectorName), Number(eventId) || 0);
    } catch {}
  }

  upsertProjectedContact(input, eventId, updatedAt = Date.now()) {
    const projected = normalizeProjectionContact(input);
    if (!projected) return null;
    try {
      // Ingest-time ownership guard: an existing row under a DIFFERENT uid
      // already claiming this identity (phone / pn_jid / lid_jid) means the
      // incoming upsert would fork a duplicate — merge into the owner
      // instead. This is the creation-time half of the duplicate-identity
      // fix: twins never materialize in the first place.
      const owner = this.stmt(`
        SELECT contact_uid
          FROM proj_contact_unified
         WHERE contact_uid != ?
           AND (
             (pn_jid IS NOT NULL AND pn_jid = ?)
             OR (lid_jid IS NOT NULL AND lid_jid = ?)
             OR (phone IS NOT NULL AND phone = ?)
             OR (canonical_jid IS NOT NULL AND canonical_jid = ?)
           )
         ORDER BY CASE WHEN pn_jid IS NOT NULL THEN 0 ELSE 1 END
         LIMIT 1
      `).get(
        projected.contactUid,
        projected.pnJid || '\u0000none',
        projected.lidJid || '\u0000none',
        projected.phone || '\u0000none',
        projected.canonicalJid || '\u0000none'
      );
      if (owner && owner.contact_uid && owner.contact_uid !== projected.contactUid) {
        // Redirect the upsert onto the owning row (contact_uid doubles as
        // the ON CONFLICT key), then fold any chat shells together.
        this.stmt(`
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
            display_name_rank,
            about,
            profile_picture,
            is_business
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(contact_uid) DO UPDATE SET
            canonical_jid = COALESCE(excluded.canonical_jid, proj_contact_unified.canonical_jid),
            pn_jid = COALESCE(excluded.pn_jid, proj_contact_unified.pn_jid),
            lid_jid = COALESCE(excluded.lid_jid, proj_contact_unified.lid_jid),
            phone = COALESCE(excluded.phone, proj_contact_unified.phone),
            display_name = CASE
              WHEN excluded.display_name IS NOT NULL
               AND (
                 proj_contact_unified.display_name IS NULL
                 OR COALESCE(excluded.display_name_rank, 0) >= 100
                 OR (
                   COALESCE(excluded.display_name_rank, 0) > 0
                   AND COALESCE(excluded.display_name_rank, 0) >= COALESCE(proj_contact_unified.display_name_rank, 0)
                 )
               )
                THEN excluded.display_name
              ELSE proj_contact_unified.display_name
            END,
            display_name_rank = CASE
              WHEN excluded.display_name IS NOT NULL
               AND (
                 proj_contact_unified.display_name IS NULL
                 OR COALESCE(excluded.display_name_rank, 0) >= 100
                 OR (
                   COALESCE(excluded.display_name_rank, 0) > 0
                   AND COALESCE(excluded.display_name_rank, 0) >= COALESCE(proj_contact_unified.display_name_rank, 0)
                 )
               )
                THEN COALESCE(excluded.display_name_rank, 0)
              ELSE COALESCE(proj_contact_unified.display_name_rank, 0)
            END,
            short_name = COALESCE(excluded.short_name, proj_contact_unified.short_name),
            push_name = COALESCE(excluded.push_name, proj_contact_unified.push_name),
            verified_name = COALESCE(excluded.verified_name, proj_contact_unified.verified_name),
            about = COALESCE(excluded.about, proj_contact_unified.about),
            profile_picture = COALESCE(excluded.profile_picture, proj_contact_unified.profile_picture),
            is_business = CASE
              WHEN excluded.is_business != 0 THEN excluded.is_business
              ELSE proj_contact_unified.is_business
            END
        `).run(
          owner.contact_uid,
          projected.canonicalJid,
          projected.pnJid,
          projected.lidJid,
          projected.phone,
          projected.displayName,
          projected.shortName,
          projected.pushName,
          projected.verifiedName,
          projected.displayNameRank,
          projected.about,
          projected.profilePicture,
          projected.isBusiness
        );
        // Fold chat shells: the twin identity's chat (if any) joins the
        // owner's chat so the sidebar never lists the person twice.
        try {
          const ownerRow = this.stmt('SELECT pn_jid, lid_jid, canonical_jid FROM proj_contact_unified WHERE contact_uid = ?').get(owner.contact_uid);
          const ownerChat = ownerRow?.pn_jid || ownerRow?.canonical_jid || ownerRow?.lid_jid || '';
          const twinChat = (projected.pnJid || projected.lidJid || projected.canonicalJid || '');
          if (ownerChat && twinChat && twinChat !== ownerChat) {
            this.mergeDirectChatPair(ownerChat, twinChat);
          }
        } catch {}
        return { ...projected, contactUid: owner.contact_uid };
      }
      this.stmt(`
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
          display_name_rank,
          about,
          profile_picture,
          is_business
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(contact_uid) DO UPDATE SET
          canonical_jid = COALESCE(excluded.canonical_jid, proj_contact_unified.canonical_jid),
          pn_jid = COALESCE(excluded.pn_jid, proj_contact_unified.pn_jid),
          lid_jid = COALESCE(excluded.lid_jid, proj_contact_unified.lid_jid),
          phone = COALESCE(excluded.phone, proj_contact_unified.phone),
          display_name = CASE
            WHEN excluded.display_name IS NOT NULL
             AND (
               proj_contact_unified.display_name IS NULL
               OR COALESCE(excluded.display_name_rank, 0) >= 100
               OR (
                 COALESCE(excluded.display_name_rank, 0) > 0
                 AND COALESCE(excluded.display_name_rank, 0) >= COALESCE(proj_contact_unified.display_name_rank, 0)
               )
             )
              THEN excluded.display_name
            ELSE proj_contact_unified.display_name
          END,
          display_name_rank = CASE
            WHEN excluded.display_name IS NOT NULL
             AND (
               proj_contact_unified.display_name IS NULL
               OR COALESCE(excluded.display_name_rank, 0) >= 100
               OR (
                 COALESCE(excluded.display_name_rank, 0) > 0
                 AND COALESCE(excluded.display_name_rank, 0) >= COALESCE(proj_contact_unified.display_name_rank, 0)
               )
             )
              THEN COALESCE(excluded.display_name_rank, 0)
            ELSE COALESCE(proj_contact_unified.display_name_rank, 0)
          END,
          short_name = COALESCE(excluded.short_name, proj_contact_unified.short_name),
          push_name = COALESCE(excluded.push_name, proj_contact_unified.push_name),
          verified_name = COALESCE(excluded.verified_name, proj_contact_unified.verified_name),
          about = COALESCE(excluded.about, proj_contact_unified.about),
          profile_picture = COALESCE(excluded.profile_picture, proj_contact_unified.profile_picture),
          is_business = CASE
            WHEN excluded.is_business != 0 THEN excluded.is_business
            ELSE proj_contact_unified.is_business
          END
      `).run(
        projected.contactUid,
        projected.canonicalJid,
        projected.pnJid,
        projected.lidJid,
        projected.phone,
        projected.displayName,
        projected.shortName,
        projected.pushName,
        projected.verifiedName,
        projected.displayNameRank,
        projected.about,
        projected.profilePicture,
        projected.isBusiness
      );

      return projected;
    } catch {
      return null;
    }
  }

  normalizeProjectedMessagesFromPayload(messages = [], fallbackCreatedAt = Date.now()) {
    return (Array.isArray(messages) ? messages : []).map((raw) => {
      const key = raw?.key || {};
      const rawChatId = normalizeJid(key.remoteJid || raw?.chatId || '');
      const chatId = projectionChatIdFromMessageKey(key, raw?.chatId);
      const messageId = trimAutomationText(key.id || raw?.id);
      if (!chatId || !messageId) return null;
      const root = normalizeMessageContent(raw?.message) || raw?.message || {};
      const contentType = getContentType(root) || '';
      if (!hasProjectionTimelineContent(raw, contentType)) return null;
      const pollMessage = root?.pollCreationMessage || root?.pollCreationMessageV2 || root?.pollCreationMessageV3 || null;
      const eventMessage = root?.eventMessage || null;
      const templateRoot = root?.templateMessage || null;
      const templateContent = templateRoot?.hydratedTemplate || templateRoot?.hydratedFourRowTemplate || templateRoot?.fourRowTemplate || null;
      const interactiveContent = root?.interactiveMessage || null;
      const interactiveHeaderMedia = projectionInteractiveHeaderContent(interactiveContent);
      const projectedType = projectionMessageType(contentType, root);
      const isBroadcastChat = rawChatId === STORIES_JID || isJidStatusBroadcast(rawChatId) || rawChatId.endsWith('@broadcast');
      const directPnAlias = projectionDirectPnAliasForLid(rawChatId, key.remoteJidAlt || raw?.remoteJidAlt);
      const inferredSystemActor = inferSystemActorFromRawMessage(raw);
      const senderJid = normalizeJid(
        isJidGroup(rawChatId) || isBroadcastChat
          ? (key.participantAlt || key.participant || raw?.participantAlt || raw?.participant || inferredSystemActor?.jid || inferredSystemActor?.pnJid || inferredSystemActor?.lid)
          : (!key.fromMe ? rawChatId : '')
      );
      const senderPhone = normalizeProjectionDirectPhone(
        key.participantAlt || directPnAlias || senderJid || inferredSystemActor?.pnJid || inferredSystemActor?.phone || '',
        isLidUser(senderJid) ? senderJid : (inferredSystemActor?.lid || '')
      );
      const caption = pickProjectionText(
        root?.imageMessage?.caption,
        root?.videoMessage?.caption,
        root?.documentMessage?.caption,
        interactiveHeaderMedia?.caption,
        templateContent?.imageMessage?.caption,
        templateContent?.videoMessage?.caption,
        templateContent?.documentMessage?.caption,
        root?.extendedTextMessage?.text
      );
      const text = pickProjectionText(
        root?.conversation,
        root?.extendedTextMessage?.text,
        root?.imageMessage?.caption,
        root?.videoMessage?.caption,
        root?.documentMessage?.caption,
        root?.buttonsMessage?.contentText,
        root?.buttonsMessage?.text,
        root?.buttonsResponseMessage?.selectedDisplayText,
        root?.templateButtonReplyMessage?.selectedDisplayText,
        root?.listMessage?.title,
        root?.listMessage?.description,
        root?.listResponseMessage?.title,
        root?.listResponseMessage?.description,
        projectionMessageTextValue(interactiveContent?.body),
        projectionMessageTextValue(interactiveContent?.header),
        projectionMessageTextValue(interactiveContent?.footer),
        templateContent?.hydratedContentText,
        templateContent?.hydratedTitleText,
        templateContent?.hydratedFooterText,
        projectionMessageTextValue(templateContent?.content),
        pollMessage?.name,
        eventMessage?.name,
        projectionStubTypeName(raw?.messageStubTypeName, raw?.messageStubType)
      );
      const fileName = pickProjectionText(root?.documentMessage?.fileName);
      const mimeType = pickProjectionText(
        root?.imageMessage?.mimetype,
        root?.videoMessage?.mimetype,
        root?.documentMessage?.mimetype,
        root?.audioMessage?.mimetype,
        raw?.mimetype
      );
      const mediaUrl = pickProjectionText(
        root?.imageMessage?.url,
        root?.videoMessage?.url,
        root?.documentMessage?.url,
        root?.audioMessage?.url
      );
      const thumbnail = pickProjectionText(
        root?.imageMessage?.jpegThumbnail && 'inline',
        root?.videoMessage?.jpegThumbnail && 'inline'
      );
      return {
        id: messageId,
        chatId,
        sender: senderJid || null,
        senderPhone: senderPhone || null,
        senderName: pickProjectionIdentityText(
          raw?.pushName,
          inferredSystemActor?.name,
          inferredSystemActor?.notify,
          inferredSystemActor?.verifiedName
        ),
        fromMe: !!key.fromMe,
        timestamp: normalizeProjectionTimestamp(raw?.messageTimestamp, fallbackCreatedAt),
        ack: raw?.status == null ? null : Number(raw.status) || 0,
        type: raw?.messageStubType != null ? 'system' : projectedType,
        text: text || null,
        caption: caption || null,
        filename: fileName || null,
        mimeType: mimeType || null,
        mediaUrl: mediaUrl || null,
        thumbnail: thumbnail || null,
        quotedMessage: null,
        content: raw?.messageStubType != null
          ? {
            stubType: projectionStubTypeName(raw?.messageStubTypeName, raw?.messageStubType),
            text: text || null,
          }
          : {},
        raw,
      };
    }).filter(Boolean);
  }

  normalizeProjectedHistoryMessages(messages = [], fallbackCreatedAt = Date.now()) {
    return this.normalizeProjectedMessagesFromPayload(this.normalizeRawHistoryMessages(messages), fallbackCreatedAt);
  }

  projectAndEmitOutgoingMessage(rawMessage = null, fallbackChatId = '', fallbackContent = null) {
    const key = rawMessage?.key || {};
    const messageId = trimAutomationText(key.id || rawMessage?.id);
    const chatId = normalizeJid(key.remoteJid || fallbackChatId || rawMessage?.chatId);
    if (!messageId || !chatId) return null;
    const raw = {
      ...(rawMessage || {}),
      key: {
        ...key,
        id: messageId,
        remoteJid: chatId,
        fromMe: true,
      },
      message: rawMessage?.message || fallbackContent || {},
      messageTimestamp: rawMessage?.messageTimestamp || Math.floor(Date.now() / 1000),
      status: rawMessage?.status == null ? 1 : rawMessage.status,
    };
    const payload = { messages: [raw], type: 'append' };
    const eventId = this.appendRawEvent('messages.upsert', payload);
    const projectedMessages = this.normalizeProjectedMessagesFromPayload([raw], Date.now())
      .filter((message) => message && !['poll_vote', 'reaction', 'protocol'].includes(String(message?.type || '')));
    if (!projectedMessages.length) return null;
    this.projectRawEvent('messages.upsert', payload, eventId, { normalizedMessages: projectedMessages });
    const normalized = readModel.getMessagesByIds({
      sessionId: this.sessionId,
      messageIds: [messageId],
    });
    const message = (normalized && normalized[0]) || projectedMessages[0];
    if (!message) return null;
    wsManager.emitToSession(this.sessionId, 'message.sent', { message });
    this.emitWebhookEvent('message.sent', { message }, 'messages.upsert');
    return message;
  }

  normalizeRawHistoryMessages(messages = []) {
    const normalizedSource = [];
    for (const item of Array.isArray(messages) ? messages : []) {
      if (!item) continue;
      if (item?.message && item.message?.key) {
        normalizedSource.push(item.message);
        continue;
      }
      if (item?.key || item?.message) {
        normalizedSource.push(item);
        continue;
      }
      if (item?.message && typeof item.message === 'object') {
        normalizedSource.push(item.message);
      }
    }
    return normalizedSource;
  }

  getProjectedRawMessageById(messageId) {
    const id = trimAutomationText(messageId);
    if (!id) return null;
    try {
      const row = this.stmt('SELECT payload FROM proj_messages WHERE message_id = ? LIMIT 1').get(id);
      const parsed = parseStoredJson(row?.payload, null);
      return parsed?.raw && parsed.raw.key ? parsed.raw : parsed;
    } catch {
      return null;
    }
  }

  decodePollUpdateMessage(rawVoteMessage) {
    const root = normalizeMessageContent(rawVoteMessage?.message) || rawVoteMessage?.message || {};
    const update = root?.pollUpdateMessage || null;
    const vote = normalizePollVoteCipherVote(update?.vote || null);
    const creationKey = update?.pollCreationMessageKey || null;
    const pollMessageId = trimAutomationText(creationKey?.id);
    if (!update || !vote || !pollMessageId) return null;

    const pollRaw = this.getProjectedRawMessageById(pollMessageId);
    const pollSecret = normalizePollMessageSecret(pollRaw?.message?.messageContextInfo?.messageSecret || null);
    if (!pollRaw || !pollSecret) return null;

    let meJid = '';
    try { meJid = this.getSelfJid(); } catch {}
    const normalizedMe = jidNormalizedUser(meJid || '');
    const normalizedCreationKey = normalizePollCreationMessageKey(creationKey, rawVoteMessage?.key || {}, normalizedMe);
    const pollCreatorJid = pollDecryptAuthorJid(normalizedCreationKey, normalizedMe);
    const voterJid = pollDecryptAuthorJid(rawVoteMessage?.key, normalizedMe);
    if (!pollCreatorJid || !voterJid) return null;

    try {
      return {
        pollUpdateMessageKey: rawVoteMessage?.key || null,
        vote: Array.isArray(vote?.selectedOptions)
          ? vote
          : decryptPollVote(vote, {
            pollEncKey: pollSecret,
            pollCreatorJid,
            pollMsgId: pollMessageId,
            voterJid,
          }),
        senderTimestampMs: Number(update?.senderTimestampMs || Date.now()) || Date.now(),
      };
    } catch (error) {
      this.appendRawEvent('messages.upsert.poll_update.decrypt_error', {
        pollMsgId: pollMessageId,
        voterJid,
        message: error?.message || String(error),
      });
      return null;
    }
  }

  buildPollUpdatesFromMessages(messages = [], updatedAt = Date.now()) {
    const updates = [];
    for (const raw of Array.isArray(messages) ? messages : []) {
      const root = normalizeMessageContent(raw?.message) || raw?.message || {};
      const pollCreationKey = root?.pollUpdateMessage?.pollCreationMessageKey || null;
      const pollMessageId = trimAutomationText(pollCreationKey?.id);
      const pollRaw = pollMessageId ? (this.getProjectedRawMessageById(pollMessageId) || readModel.getRawMessageById({
        sessionId: this.sessionId,
        user: null,
        chatId: pollCreationKey?.remoteJid || raw?.key?.remoteJid || '',
        messageId: pollMessageId,
      })) : null;
      let meJid = '';
      try { meJid = this.getSelfJid(); } catch {}
      const decoded = pollRaw && typeof readModel.rawPollUpdateToAggregateUpdate === 'function'
        ? readModel.rawPollUpdateToAggregateUpdate(pollRaw, raw, meJid)
        : this.decodePollUpdateMessage(raw);
      if (decoded) {
        updates.push({
          key: {
            remoteJid: pollCreationKey?.remoteJid || pollRaw?.key?.remoteJid || raw?.key?.remoteJid,
            fromMe: !!(pollCreationKey?.fromMe ?? pollRaw?.key?.fromMe),
            id: pollMessageId,
            participant: pollCreationKey?.participant || pollRaw?.key?.participant || undefined,
          },
          update: {
            pollUpdates: [decoded],
            messageTimestamp: raw?.messageTimestamp || updatedAt,
          },
        });
      }
    }
    return updates;
  }

  projectPollUpdatesFromMessages(messages = [], eventId = 0, updatedAt = Date.now()) {
    const updates = this.buildPollUpdatesFromMessages(messages, updatedAt);
    if (!updates.length) return [];
    this.projectMessageUpdates(updates, eventId, updatedAt);
    return updates;
  }

  replayProjectionBackfill() {
    try {
      const ingestCount = Number(this.stmt('SELECT COUNT(*) AS c FROM ingest_events').get()?.c || 0);
      if (!ingestCount) return;
      const projectionCounts = {
        contacts: Number(this.stmt('SELECT COUNT(*) AS c FROM proj_contact_unified').get()?.c || 0),
        chats: Number(this.stmt('SELECT COUNT(*) AS c FROM proj_chats').get()?.c || 0),
        groups: Number(this.stmt('SELECT COUNT(*) AS c FROM proj_group').get()?.c || 0),
        messages: Number(this.stmt('SELECT COUNT(*) AS c FROM proj_messages').get()?.c || 0),
        newsletters: Number(this.stmt('SELECT COUNT(*) AS c FROM proj_newsletters').get()?.c || 0),
        calls: Number(this.stmt('SELECT COUNT(*) AS c FROM proj_calls').get()?.c || 0),
        labels: Number(this.stmt('SELECT COUNT(*) AS c FROM proj_labels').get()?.c || 0),
      };
      const familyEventTypes = {
        contacts: ['contacts.upsert', 'contacts.update', 'messages.upsert', 'messaging-history.set'],
        chats: ['chats.upsert', 'chats.update', 'chats.delete', 'messages.upsert', 'messaging-history.set'],
        groups: ['groups.upsert', 'groups.update', 'group-participants.update', 'messaging-history.set'],
        messages: ['messages.upsert', 'messages.update', 'messages.reaction', 'messaging-history.set'],
        newsletters: ['newsletter-settings.update', 'newsletter-participants.update'],
        calls: ['call'],
        labels: ['labels.edit', 'labels.association'],
      };
      const hasRetainedEventsForFamily = (family) => {
        const eventTypes = familyEventTypes[family] || [];
        if (!eventTypes.length) return false;
        const placeholders = eventTypes.map(() => '?').join(', ');
        const row = this.stmt(`
          SELECT 1 AS ok
          FROM ingest_events
          WHERE event_type IN (${placeholders})
          LIMIT 1
        `).get(...eventTypes);
        return !!row?.ok;
      };
      const checkpointCount = Number(this.stmt('SELECT COUNT(*) AS c FROM proj_checkpoint').get()?.c || 0);
      const missingFamilies = Object.entries(projectionCounts)
        .filter(([, count]) => Number(count || 0) === 0)
        .map(([family]) => family)
        .filter((family) => hasRetainedEventsForFamily(family));
      const needsBackfill = checkpointCount === 0
        || Object.values(projectionCounts).every((value) => Number(value || 0) === 0)
        || missingFamilies.length > 0;
      if (!needsBackfill) return;

      const rows = this.stmt(`
        SELECT id, event_type, payload, created_at
        FROM ingest_events
        ORDER BY id ASC
      `).all();
      for (const row of rows) {
        const payload = parseAutomationJson(row?.payload, null);
        if (payload == null) continue;
        const eventType = trimAutomationText(row?.event_type);
        if (!eventType) continue;
        const options = {};
        if (eventType === 'messages.upsert') {
          options.normalizedMessages = this.normalizeProjectedMessagesFromPayload(payload?.messages || [], Number(row?.created_at || Date.now()));
        }
        this.projectRawEvent(eventType, payload, Number(row?.id || 0), options);
      }
    } catch {}
  }

  repairProjectionGaps() {
    try {
      const lastRepairedEventId = Number(this.stmt(
        "SELECT value FROM meta WHERE key = 'projection_gap_repair_v3_last_event_id'"
      ).get()?.value || 0);
      const rows = this.stmt(`
        SELECT id, payload, created_at
        FROM ingest_events
        WHERE event_type = 'messages.upsert'
          AND id > ?
        ORDER BY id ASC
      `).all(lastRepairedEventId);
      if (!rows.length) return;

      const getProjectedMessage = this.stmt('SELECT type, text, caption, ack FROM proj_messages WHERE message_id = ? LIMIT 1');
      const rawContentTypes = new Set([
        'conversation',
        'extendedTextMessage',
        'imageMessage',
        'videoMessage',
        'audioMessage',
        'documentMessage',
        'stickerMessage',
        'contactMessage',
        'contactsArrayMessage',
        'locationMessage',
        'liveLocationMessage',
        'pollCreationMessage',
        'pollCreationMessageV2',
        'pollCreationMessageV3',
        'pollUpdateMessage',
        'reactionMessage',
        'protocolMessage',
        'eventMessage',
      ]);
      let repairedMessages = 0;
      let maxEventId = lastRepairedEventId;
      for (const row of rows) {
        maxEventId = Math.max(maxEventId, Number(row?.id || 0));
        const payload = parseAutomationJson(row?.payload, null);
        const normalized = this.normalizeProjectedMessagesFromPayload(
          payload?.messages || [],
          Number(row?.created_at || Date.now())
        );
        const repairs = normalized.filter((message) => {
          if (!message?.id) return false;
          const existing = getProjectedMessage.get(message.id);
          if (!existing) return true;
          if (rawContentTypes.has(String(existing.type || ''))) return true;
          if (!existing.text && message.text) return true;
          if (!existing.caption && message.caption) return true;
          if (existing.ack == null && message.ack != null) return true;
          return false;
        });
        if (!repairs.length) continue;
        this.projectRawEvent('messages.upsert', payload, Number(row?.id || 0), { normalizedMessages: repairs });
        repairedMessages += repairs.length;
      }

      if (repairedMessages > 0) {
        const updateRows = this.stmt(`
          SELECT id, payload, created_at
          FROM ingest_events
          WHERE event_type = 'messages.update'
          ORDER BY id ASC
        `).all();
        for (const row of updateRows) {
          const payload = parseAutomationJson(row?.payload, null);
          if (payload == null) continue;
          this.projectRawEvent('messages.update', payload, Number(row?.id || 0), { updatedAt: Number(row?.created_at || Date.now()) });
        }
      }

      this.stmt(`
        INSERT INTO meta (key, value)
        VALUES ('projection_gap_repair_v3_last_event_id', ?)
        ON CONFLICT(key) DO UPDATE SET value = excluded.value
      `).run(String(maxEventId));
    } catch {}
  }

  repairHistoryProjectionGaps() {
    try {
      const lastRepairedEventId = Number(this.stmt(
        "SELECT value FROM meta WHERE key = 'projection_history_repair_v3_last_event_id'"
      ).get()?.value || 0);
      const rows = this.stmt(`
        SELECT id, payload, created_at
        FROM ingest_events
        WHERE event_type = 'messaging-history.set'
          AND id > ?
        ORDER BY id ASC
      `).all(lastRepairedEventId);
      if (!rows.length) return;

      let maxEventId = lastRepairedEventId;
      for (const row of rows) {
        maxEventId = Math.max(maxEventId, Number(row?.id || 0));
        const payload = parseAutomationJson(row?.payload, null);
        if (payload == null) continue;
        this.projectRawEvent('messaging-history.set', payload, Number(row?.id || 0), {
          updatedAt: Number(row?.created_at || Date.now()),
        });
      }

      this.stmt(`
        INSERT INTO meta (key, value)
        VALUES ('projection_history_repair_v3_last_event_id', ?)
        ON CONFLICT(key) DO UPDATE SET value = excluded.value
      `).run(String(maxEventId));
    } catch {}
  }

  repairDirectLidAliasProjection() {
    try {
      const rows = this.stmt(`
        SELECT message_id, chat_id, sender_jid, payload
        FROM proj_messages
        WHERE chat_id LIKE '%@lid'
          AND payload LIKE '%remoteJidAlt%'
      `).all();
      if (!rows.length) return;
      const updateMessage = this.stmt(`
        UPDATE proj_messages
        SET chat_id = ?,
            sender_lid = COALESCE(sender_lid, ?),
            sender_pn_jid = COALESCE(sender_pn_jid, ?),
            sender_phone = COALESCE(sender_phone, ?)
        WHERE message_id = ?
      `);
      const deleteEmptyChat = this.stmt(`
        DELETE FROM proj_chats
        WHERE chat_id = ?
          AND NOT EXISTS (
            SELECT 1 FROM proj_messages WHERE chat_id = ?
          )
      `);
      const tx = this.db.transaction((items) => {
        for (const row of items) {
          const raw = parseAutomationJson(row?.payload, null);
          const key = raw?.key || {};
          const lidChatId = normalizeJid(key.remoteJid || row.chat_id || '');
          const pnChatId = projectionDirectPnAliasForLid(lidChatId, key.remoteJidAlt);
          if (!pnChatId || pnChatId === row.chat_id) continue;
          const senderLid = isLidUser(row.sender_jid) ? row.sender_jid : (isLidUser(lidChatId) ? lidChatId : '');
          const senderPhone = normalizeProjectionDirectPhone(pnChatId, senderLid) || null;
          this.upsertProjectedContact({
            id: senderLid || pnChatId,
            pnJid: pnChatId,
            phoneNumber: senderPhone,
            lid: senderLid,
            name: key.fromMe ? null : raw?.pushName,
            nameSource: 'message',
          }, 0, Date.now());
          this.upsertProjectedChat({
            chatId: pnChatId,
            lastMessageId: row.message_id,
            lastMessageTimestamp: normalizeProjectionTimestamp(raw?.messageTimestamp, Date.now()),
            lastMessagePreview: pickProjectionText(
              raw?.message?.conversation,
              raw?.message?.extendedTextMessage?.text,
              raw?.message?.imageMessage?.caption,
              raw?.message?.videoMessage?.caption,
              raw?.message?.documentMessage?.caption,
              raw?.message?.documentMessage?.fileName
            ),
          }, 0, Date.now());
          updateMessage.run(pnChatId, senderLid || null, pnChatId, senderPhone, row.message_id);
          deleteEmptyChat.run(row.chat_id, row.chat_id);
        }
      });
      tx(rows);
    } catch {}
  }

  repairPollVoteProjection() {
    try {
      this.stmt('DELETE FROM proj_poll_vote').run();
      const rows = this.stmt(`
        SELECT id, event_type, payload, created_at
        FROM ingest_events
        WHERE event_type IN ('messages.upsert', 'messages.update', 'messaging-history.set')
        ORDER BY id ASC
      `).all();
      if (!rows.length) return;

      for (const row of rows) {
        const payload = parseStoredJson(row?.payload, null);
        if (payload == null) continue;
        const eventId = Number(row?.id || 0);
        const createdAt = Number(row?.created_at || Date.now());
        const eventType = trimAutomationText(row?.event_type);
        if (eventType === 'messages.upsert') {
          this.projectPollUpdatesFromMessages(payload?.messages || [], eventId, createdAt);
          continue;
        }
        if (eventType === 'messages.update') {
          const updates = (Array.isArray(payload) ? payload : [])
            .filter((item) => Array.isArray(item?.update?.pollUpdates) && item.update.pollUpdates.length);
          if (updates.length) this.projectMessageUpdates(updates, eventId, createdAt);
          continue;
        }
        if (eventType === 'messaging-history.set') {
          for (const chat of Array.isArray(payload?.chats) ? payload.chats : []) {
            const rawMessages = this.normalizeRawHistoryMessages(chat?.messages || []);
            if (rawMessages.length) this.projectPollUpdatesFromMessages(rawMessages, eventId, createdAt);
          }
          const rawMessages = this.normalizeRawHistoryMessages(payload?.messages || []);
          if (rawMessages.length) this.projectPollUpdatesFromMessages(rawMessages, eventId, createdAt);
        }
      }
    } catch {}
  }

  repairEventResponseProjection() {
    try {
      this.stmt('DELETE FROM proj_event_response').run();
      const rows = this.stmt(`
        SELECT id, event_type, payload, created_at
        FROM ingest_events
        WHERE event_type IN ('messages.upsert', 'messages.update', 'messaging-history.set')
        ORDER BY id ASC
      `).all();
      if (!rows.length) return;

      for (const row of rows) {
        const payload = parseStoredJson(row?.payload, null);
        if (payload == null) continue;
        const eventId = Number(row?.id || 0);
        const createdAt = Number(row?.created_at || Date.now());
        const eventType = trimAutomationText(row?.event_type);
        if (eventType === 'messages.upsert') {
          this.projectEventResponsesFromMessages(payload?.messages || [], eventId, createdAt);
          continue;
        }
        if (eventType === 'messages.update') {
          const updates = (Array.isArray(payload) ? payload : [])
            .filter((item) => Array.isArray(item?.update?.eventResponses) && item.update.eventResponses.length);
          if (updates.length) this.projectMessageUpdates(updates, eventId, createdAt);
          continue;
        }
        if (eventType === 'messaging-history.set') {
          for (const chat of Array.isArray(payload?.chats) ? payload.chats : []) {
            const rawMessages = this.normalizeRawHistoryMessages(chat?.messages || []);
            if (rawMessages.length) this.projectEventResponsesFromMessages(rawMessages, eventId, createdAt);
          }
          const rawMessages = this.normalizeRawHistoryMessages(payload?.messages || []);
          if (rawMessages.length) this.projectEventResponsesFromMessages(rawMessages, eventId, createdAt);
        }
      }
    } catch {}
  }

  repairEventEditProjection() {
    try {
      const rows = this.stmt(`
        SELECT id, payload, created_at
        FROM ingest_events
        WHERE event_type IN ('messages.upsert', 'messaging-history.set')
          AND payload LIKE '%secretEncryptedMessage%'
        ORDER BY id ASC
      `).all();
      if (!rows.length) return;

      for (const row of rows) {
        const payload = parseStoredJson(row?.payload, null);
        if (payload == null) continue;
        const eventId = Number(row?.id || 0);
        const createdAt = Number(row?.created_at || Date.now());
        if (Array.isArray(payload?.messages)) {
          this.projectEventEditsFromMessages(payload.messages, eventId, createdAt);
        }
        for (const chat of Array.isArray(payload?.chats) ? payload.chats : []) {
          const rawMessages = this.normalizeRawHistoryMessages(chat?.messages || []);
          if (rawMessages.length) this.projectEventEditsFromMessages(rawMessages, eventId, createdAt);
        }
        const rawMessages = this.normalizeRawHistoryMessages(payload?.messages || []);
        if (rawMessages.length) this.projectEventEditsFromMessages(rawMessages, eventId, createdAt);
      }
    } catch {}
  }

  // Cached prepared statement accessor — see __stmtCache note in the constructor.
  stmt(sql) {
    let statement = this.__stmtCache.get(sql);
    if (!statement) {
      statement = this.db.prepare(sql);
      this.__stmtCache.set(sql, statement);
    }
    return statement;
  }

  // Batches projection writes into ONE SQLite commit per event/batch instead
  // of one auto-commit per statement (history sync bursts previously caused
  // thousands of single-statement WAL commits on the event loop). Re-entrant:
  // nested calls join the outer transaction.
  withProjectionTx(fn) {
    if (this.__projectionTxDepth > 0) return fn();
    const run = this.db.transaction(fn);
    this.__projectionTxDepth++;
    try {
      return run();
    } finally {
      this.__projectionTxDepth--;
    }
  }

  projectHistorySet(payload, eventId, updatedAt = Date.now()) {
    // One commit for the whole history chunk (was: thousands of auto-commits).
    return this.withProjectionTx(() => this.projectHistorySetInner(payload, eventId, updatedAt));
  }

  projectHistorySetInner(payload, eventId, updatedAt) {
    const contacts = Array.isArray(payload?.contacts) ? payload.contacts : [];
    for (const contact of contacts) {
      this.upsertProjectedContact({ ...contact, nameSource: 'contact-sync' }, eventId, updatedAt);
    }
    if (contacts.length) {
      this.updateProjectionCheckpoint('live_contacts', eventId);
    }

    const chats = Array.isArray(payload?.chats) ? payload.chats : [];
    let sawGroupChat = false;
    for (const chat of chats) {
      const chatId = normalizeJid(chat?.id || chat?.jid || '');
      const displayName = pickProjectionText(chat?.name, chat?.displayName, chat?.subject);
      this.upsertProjectedChat({
        ...chat,
        id: chatId,
        name: displayName,
        displayName,
      }, eventId, updatedAt);
      if (chatId && isJidGroup(chatId)) {
        sawGroupChat = true;
        this.upsertProjectedGroup({
          id: chatId,
          subject: displayName,
          description: pickProjectionText(chat?.description),
        }, eventId, updatedAt);
      }
      if (chatId && !isJidGroup(chatId) && !isJidNewsletter(chatId) && !isJidBroadcast(chatId)) {
        this.upsertProjectedContact({
          id: chatId,
          phoneNumber: chat?.pnJid || chatId,
          lid: chat?.accountLid || chat?.lid,
          name: displayName,
          nameSource: 'chat',
        }, eventId, updatedAt);
      }
      const chatMessages = this.normalizeProjectedHistoryMessages(chat?.messages || [], updatedAt);
      if (chatMessages.length) {
        this.projectMessages(chatMessages, eventId, updatedAt);
        this.projectStatusMessages(chatMessages, eventId, updatedAt);
      }
      const rawChatMessages = this.normalizeRawHistoryMessages(chat?.messages || []);
      if (rawChatMessages.length) {
        this.projectPollUpdatesFromMessages(rawChatMessages, eventId, updatedAt);
      }
    }
    if (chats.length) {
      this.updateProjectionCheckpoint('live_chats', eventId);
    }
    if (sawGroupChat) {
      this.updateProjectionCheckpoint('live_groups', eventId);
    }

    const messages = this.normalizeProjectedHistoryMessages(payload?.messages || [], updatedAt);
    if (messages.length) {
      this.projectMessages(messages, eventId, updatedAt);
      this.projectStatusMessages(messages, eventId, updatedAt);
      this.updateProjectionCheckpoint('live_messages', eventId);
    }
    const rawMessages = this.normalizeRawHistoryMessages(payload?.messages || []);
    if (rawMessages.length) {
      this.projectPollUpdatesFromMessages(rawMessages, eventId, updatedAt);
    }
  }

  upsertProjectedChat(input, eventId, updatedAt = Date.now()) {
    const chatId = normalizeJid(input?.id || input?.chatId || input?.jid || '');
    if (!chatId) return null;
    const chatKind = projectionChatKind(chatId);
    const phone = chatKind === 'direct'
      ? normalizeAutomationPhone(input?.phone || input?.phoneNumber || chatId)
      : '';
    const displayName = chatKind === 'direct'
      ? pickProjectionText(input?.name, input?.subject, input?.displayName, input?.notify)
      : null;
    const profilePicture = pickProjectionText(input?.profilePicture, input?.profilePicUrl);
    let storedCanonicalJid = chatKind === 'direct' ? normalizeProjectionDirectJid(chatId) || chatId : null;
    let storedPhone = phone || null;
    let storedDisplayName = displayName;
    let storedProfilePicture = profilePicture;
    if (chatKind === 'direct') {
      try {
        const centralContact = this.stmt(`
          SELECT canonical_jid, pn_jid, lid_jid, phone, display_name, short_name, push_name, verified_name, profile_picture
          FROM proj_contact_unified
          WHERE canonical_jid IN (?, ?)
             OR pn_jid IN (?, ?)
             OR lid_jid = ?
             OR phone = ?
          LIMIT 1
        `).get(chatId, storedCanonicalJid || '', chatId, storedCanonicalJid || '', chatId, storedPhone || '');
        const centralIdentityName = projectionMeaningfulName(
          centralContact?.display_name,
          centralContact?.short_name,
          centralContact?.push_name,
          centralContact?.verified_name
        ) || pickProjectionText(
          centralContact?.display_name,
          centralContact?.short_name,
          centralContact?.push_name,
          centralContact?.verified_name
        );
        const derivableDirectPhone = /@s\.whatsapp\.net$/i.test(String(chatId || ''))
          ? normalizePhoneDigits(chatId)
          : '';
        if (
          storedCanonicalJid
          && (
            storedCanonicalJid === normalizeProjectionDirectJid(chatId)
            || storedCanonicalJid === pickProjectionText(centralContact?.canonical_jid)
            || storedCanonicalJid === pickProjectionText(centralContact?.pn_jid)
            || storedCanonicalJid === pickProjectionText(centralContact?.lid_jid)
          )
        ) {
          storedCanonicalJid = null;
        }
        if (
          storedPhone
          && (
            normalizePhoneDigits(storedPhone) === normalizePhoneDigits(centralContact?.phone || '')
            || normalizePhoneDigits(storedPhone) === derivableDirectPhone
          )
        ) {
          storedPhone = null;
        }
        if (centralIdentityName) {
          storedDisplayName = null;
        }
        if (pickProjectionText(centralContact?.profile_picture)) {
          storedProfilePicture = null;
        }
      } catch {}
    }
    /* Timestamps must ONLY come from real source values. The old code routed
     * them through normalizeProjectionTimestamp whose fallback chain turned
     * "no timestamp" into Date.now() — every stub chat (LID shell, presence
     * upsert, history list entry without messages) then carried
     * conversation_ts = NOW, which (a) qualified it for the "messages not
     * synced yet" listing clause and (b) sorted it to the very top of the
     * chat list above real conversations. Chats without a real timestamp now
     * keep NULL and stay out of the chat list until a real event lands. */
    const realTsMs = (value) => {
      const numeric = Number(value);
      if (!Number.isFinite(numeric) || numeric <= 0) return null;
      return numeric > 1e12 ? Math.floor(numeric) : Math.floor(numeric * 1000);
    };
    const conversationTs = realTsMs(input?.conversationTimestamp)
      ?? realTsMs(input?.conversationTimestamp?.low)
      ?? (input?.lastMessageTimestamp ? realTsMs(input.lastMessageTimestamp) : null);
    const lastMessageTs = (input?.lastMessageTimestamp || input?.timestamp
      ? realTsMs(input?.lastMessageTimestamp ?? input?.timestamp)
      : (input?.lastMessageId ? realTsMs(input?.conversationTimestamp) : null));
    const lastMessagePreview = pickProjectionText(input?.lastMessagePreview, input?.text, input?.caption, input?.content);
    /* Empty string would defeat COALESCE in the upsert below ('' is NOT NULL,
     * so it overwrote the stored real last_message_id with ''). NULL keeps
     * the stored value when this event carries no message anchor. */
    const lastMessageId = trimAutomationText(input?.lastMessageId || '') || null;
    try {
      this.stmt(`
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
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(chat_id) DO UPDATE SET
          chat_kind = COALESCE(excluded.chat_kind, proj_chats.chat_kind),
          canonical_jid = COALESCE(excluded.canonical_jid, proj_chats.canonical_jid),
          display_name = COALESCE(excluded.display_name, proj_chats.display_name),
          phone = COALESCE(excluded.phone, proj_chats.phone),
          archived = COALESCE(excluded.archived, proj_chats.archived),
          pinned = COALESCE(excluded.pinned, proj_chats.pinned),
          muted = COALESCE(excluded.muted, proj_chats.muted),
          conversation_ts = CASE
            WHEN COALESCE(excluded.conversation_ts, 0) > COALESCE(proj_chats.conversation_ts, 0)
              THEN excluded.conversation_ts
            ELSE proj_chats.conversation_ts
          END,
          last_message_id = CASE
            WHEN COALESCE(excluded.last_message_ts, 0) >= COALESCE(proj_chats.last_message_ts, 0)
              THEN COALESCE(excluded.last_message_id, proj_chats.last_message_id)
            ELSE proj_chats.last_message_id
          END,
          last_message_ts = CASE
            WHEN COALESCE(excluded.last_message_ts, 0) >= COALESCE(proj_chats.last_message_ts, 0)
              THEN excluded.last_message_ts
            ELSE proj_chats.last_message_ts
          END,
          last_message_preview = CASE
            WHEN COALESCE(excluded.last_message_ts, 0) >= COALESCE(proj_chats.last_message_ts, 0)
              THEN COALESCE(excluded.last_message_preview, proj_chats.last_message_preview)
            ELSE proj_chats.last_message_preview
          END,
          unread_count = COALESCE(excluded.unread_count, proj_chats.unread_count),
          profile_picture = COALESCE(excluded.profile_picture, proj_chats.profile_picture)
      `).run(
        chatId,
        chatKind,
        storedCanonicalJid,
        storedDisplayName,
        storedPhone,
        input?.archived == null ? 0 : (input.archived ? 1 : 0),
        input?.pinned == null ? 0 : (input.pinned ? 1 : 0),
        input?.muted == null ? null : (input.muted ? 1 : 0),
        conversationTs,
        lastMessageId,
        lastMessageTs,
        lastMessagePreview,
        input?.unreadCount == null ? 0 : Number(input.unreadCount) || 0,
        storedProfilePicture
      );
      // Gap fix (live chats.upsert path): direct chats must also hydrate a
      // proj_contact_unified row, matching the history-set projection. Until
      // now the live path only wrote proj_chats, so a brand-new chat appeared
      // in the chat list but "Unknown" in contacts until some other event
      // carried identity. The contact row is rank-60 (chat-sourced name).
      if (chatKind === 'direct') {
        this.upsertProjectedContact({
          id: chatId,
          phoneNumber: chatId,
          name: pickProjectionText(input?.name, input?.subject, input?.displayName, input?.notify) || undefined,
          nameSource: 'chat',
        }, eventId, updatedAt);
      }
      return chatId;
    } catch {
      return null;
    }
  }

  upsertProjectedGroup(group, eventId, updatedAt = Date.now(), options = {}) {
    const groupJid = normalizeJid(group?.id || group?.jid || '');
    if (!groupJid) return null;
    this.upsertProjectedChat({
      id: groupJid,
      lastMessageTimestamp: group?.creation,
    }, eventId, updatedAt);
    try {
      this.stmt(`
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
        groupJid,
        pickProjectionText(group?.subject, group?.name),
        pickProjectionText(group?.desc, group?.description),
        group?.announce == null ? null : (group.announce ? 1 : 0),
        group?.restrict == null ? null : (group.restrict ? 1 : 0),
        group?.memberAddMode == null ? null : (group.memberAddMode ? 1 : 0),
        group?.joinApprovalMode == null ? null : (group.joinApprovalMode ? 1 : 0),
        pickProjectionText(group?.inviteCode),
        pickProjectionText(group?.pictureUrl, group?.profilePicture),
        updatedAt
      );
    } catch {}
    for (const participant of Array.isArray(group?.participants) ? group.participants : []) {
      this.upsertProjectedGroupParticipant(groupJid, participant, eventId, updatedAt);
    }
    if (!options.skipCommunityLink) {
      if (group?.isCommunity) {
        this.upsertProjectedCommunity(group, null, eventId, updatedAt);
      }
      const linkedParent = normalizeJid(group?.linkedParent || group?.parentGroupJid || '');
      if (linkedParent) {
        try {
          this.stmt(`
            INSERT INTO proj_community (
              community_jid,
              subject,
              description,
              announce,
              restrict,
              profile_picture
            ) VALUES (?, NULL, NULL, NULL, NULL, NULL)
            ON CONFLICT(community_jid) DO NOTHING
          `).run(linkedParent);
        } catch {}
        try {
          this.stmt(`
            INSERT INTO proj_community_link (
              community_jid,
              group_jid,
              is_announcement_group
            ) VALUES (?, ?, ?)
            ON CONFLICT(community_jid, group_jid) DO UPDATE SET
              is_announcement_group = COALESCE(excluded.is_announcement_group, proj_community_link.is_announcement_group)
          `).run(
            linkedParent,
            groupJid,
            group?.isCommunityAnnounce || group?.isDefaultSubgroup || group?.isAnnouncement || group?.announce ? 1 : 0
          );
        } catch {}
      }
    }
    return groupJid;
  }

  getAutomationGroupContext(groupJid) {
    const normalized = normalizeJid(groupJid || '');
    if (!normalized) return {};
    try {
      const row = this.stmt(`
        SELECT subject, description, announce, restrict, member_add_mode, join_approval_mode, invite_code, profile_picture, updated_at
        FROM proj_group
        WHERE group_jid = ?
      `).get(normalized);
      const settings = {
        announce: row?.announce == null ? null : !!row.announce,
        restrict: row?.restrict == null ? null : !!row.restrict,
        memberAddMode: row?.member_add_mode == null ? null : !!row.member_add_mode,
        joinApprovalMode: row?.join_approval_mode == null ? null : !!row.join_approval_mode,
      };
      const participantCountRow = this.stmt('SELECT COUNT(*) AS count FROM proj_group_participant WHERE group_jid = ?').get(normalized);
      const participantCount = Number(participantCountRow?.count || 0);
      const group = {
        id: normalized,
        subject: trimAutomationText(row?.subject),
        description: trimAutomationText(row?.description),
        settings,
        participantCount,
        inviteCode: trimAutomationText(row?.invite_code),
        profilePicture: trimAutomationText(row?.profile_picture),
        updatedAt: Number(row?.updated_at || 0) || null,
      };
      const linkRow = this.stmt('SELECT community_jid FROM proj_community_link WHERE group_jid = ? LIMIT 1').get(normalized);
      const communityContext = linkRow?.community_jid ? this.getAutomationCommunityContext(linkRow.community_jid) : {};
      return {
        group,
        groupSettings: settings,
        groupSubject: group.subject,
        groupDescription: group.description,
        groupParticipantCount: participantCount,
        groupProfilePicture: group.profilePicture,
        ...communityContext,
      };
    } catch {
      return {};
    }
  }

  getAutomationCommunityContext(communityJid) {
    const normalized = normalizeJid(communityJid || '');
    if (!normalized) return {};
    try {
      const row = this.stmt(`
        SELECT community_jid, subject, description, announce, restrict, profile_picture
        FROM proj_community
        WHERE community_jid = ?
      `).get(normalized);
      const settings = {
        announce: row?.announce == null ? null : !!row.announce,
        restrict: row?.restrict == null ? null : !!row.restrict,
      };
      const linkCountRow = this.stmt('SELECT COUNT(*) AS count FROM proj_community_link WHERE community_jid = ?').get(normalized);
      const linkedGroupCount = Number(linkCountRow?.count || 0);
      const community = {
        id: normalized,
        subject: trimAutomationText(row?.subject),
        description: trimAutomationText(row?.description),
        settings,
        linkedGroupCount,
        profilePicture: trimAutomationText(row?.profile_picture),
      };
      return {
        community,
        communityId: community.id,
        communityJid: community.id,
        communitySettings: settings,
        communitySubject: community.subject,
        communityDescription: community.description,
        communityLinkedGroupCount: linkedGroupCount,
        communityProfilePicture: community.profilePicture,
      };
    } catch {
      return {};
    }
  }

  getAutomationCommunityGroupJids(communityJid) {
    const normalized = normalizeJid(communityJid || '');
    if (!normalized || !this.db) return [];
    try {
      return this.stmt(`
        SELECT group_jid
        FROM proj_community_link
        WHERE community_jid = ?
        ORDER BY group_jid
      `).all(normalized).map((row) => normalizeJid(row.group_jid)).filter(Boolean);
    } catch {
      return [];
    }
  }

  isKnownAutomationCommunity(metadata, communityJid) {
    const normalized = normalizeJid(communityJid || metadata?.id || metadata?.jid || '');
    if (!normalized) return false;
    if (metadata?.isCommunity) return true;
    try {
      const row = this.stmt('SELECT 1 AS present FROM proj_community WHERE community_jid = ? LIMIT 1').get(normalized);
      return !!row;
    } catch {
      return false;
    }
  }

  upsertProjectedCommunity(metadata, linkedGroups = null, eventId, updatedAt = Date.now()) {
    const communityJid = normalizeJid(metadata?.id || metadata?.jid || '');
    if (!communityJid) return null;
    this.upsertProjectedGroup(metadata, eventId, updatedAt, { skipCommunityLink: true });
    try {
      this.stmt(`
        INSERT INTO proj_community (
          community_jid,
          subject,
          description,
          announce,
          restrict,
          profile_picture
        ) VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(community_jid) DO UPDATE SET
          subject = COALESCE(excluded.subject, proj_community.subject),
          description = COALESCE(excluded.description, proj_community.description),
          announce = COALESCE(excluded.announce, proj_community.announce),
          restrict = COALESCE(excluded.restrict, proj_community.restrict),
          profile_picture = COALESCE(excluded.profile_picture, proj_community.profile_picture)
      `).run(
        communityJid,
        pickProjectionText(metadata?.subject, metadata?.name),
        pickProjectionText(metadata?.desc, metadata?.description),
        metadata?.announce == null ? null : (metadata.announce ? 1 : 0),
        metadata?.restrict == null ? null : (metadata.restrict ? 1 : 0),
        pickProjectionText(metadata?.pictureUrl, metadata?.profilePicture)
      );
    } catch {}
    const hasLinkedGroupList = Array.isArray(linkedGroups);
    if (hasLinkedGroupList) {
      try {
        this.stmt('DELETE FROM proj_community_link WHERE community_jid = ?').run(communityJid);
      } catch {}
    }
    for (const group of hasLinkedGroupList ? linkedGroups : []) {
      const groupJid = this.upsertProjectedGroup(group, eventId, updatedAt) || normalizeJid(group?.id || group?.jid || '');
      if (!groupJid) continue;
      try {
        this.stmt(`
          INSERT INTO proj_community_link (
            community_jid,
            group_jid,
            is_announcement_group
          ) VALUES (?, ?, ?)
          ON CONFLICT(community_jid, group_jid) DO UPDATE SET
            is_announcement_group = COALESCE(excluded.is_announcement_group, proj_community_link.is_announcement_group)
        `).run(
          communityJid,
          groupJid,
          group?.isCommunityAnnounce || group?.isAnnouncement || group?.announce ? 1 : 0
        );
      } catch {}
    }
    return communityJid;
  }

  upsertProjectedGroupParticipant(groupJid, participant, eventId, updatedAt = Date.now()) {
    const participantJid = normalizeJid(
      participant?.id
      || participant?.jid
      || participant?.participant
      || participant?.phoneNumber
      || participant?.pn
      || participant
    );
    if (!groupJid || !participantJid) return;
      const projectedContact = this.upsertProjectedContact({
        id: participantJid,
        lid: participant?.lid,
        phoneNumber: participant?.phoneNumber || participant?.pn,
        name: participant?.name,
        notify: participant?.notify,
        verifiedName: participant?.verifiedName,
        profilePicture: participant?.imgUrl || participant?.profilePicture,
        nameSource: 'participant',
      }, eventId, updatedAt);
    const role = trimAutomationText(participant?.admin || participant?.role || '').toLowerCase();
    const isSuperAdmin = role === 'superadmin' ? 1 : 0;
    const isAdmin = isSuperAdmin || role === 'admin' ? 1 : 0;
    const rank = isSuperAdmin ? 2 : (isAdmin ? 1 : 0);
    const centralIdentityName = projectionCentralIdentityName(projectedContact);
    const participantLid = projectedContact?.lidJid || (isLidUser(participantJid) ? participantJid : normalizeJid(participant?.lid || ''));
    const participantPnJid = projectedContact?.pnJid || normalizeProjectionDirectPnJid(participant?.phoneNumber || participant?.pn || '', participantLid);
    const participantDerivedPhone = normalizeProjectionDirectPhone(participant?.phoneNumber || participant?.pn || participantJid, participantLid) || null;
    const participantPhone = projectedContact?.phone || participantDerivedPhone || null;
    const storeParticipantPhone = participantPhone && !(
      normalizePhoneDigits(participantPhone) === normalizePhoneDigits(projectedContact?.phone || '')
      || normalizePhoneDigits(participantPhone) === normalizePhoneDigits(participantPnJid || '')
    ) ? participantPhone : null;
    const participantDisplayName = centralIdentityName ? null : pickProjectionText(participant?.name);
    const participantNotify = centralIdentityName ? null : pickProjectionText(participant?.notify);
    const participantVerifiedName = centralIdentityName ? null : pickProjectionText(participant?.verifiedName);
    const participantProfilePicture = projectedContact?.profilePicture
      ? null
      : pickProjectionText(participant?.imgUrl, participant?.profilePicture);
    try {
      this.stmt(`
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
        ON CONFLICT(group_jid, participant_jid) DO UPDATE SET
          participant_lid = COALESCE(excluded.participant_lid, proj_group_participant.participant_lid),
          participant_pn_jid = COALESCE(excluded.participant_pn_jid, proj_group_participant.participant_pn_jid),
          participant_phone = COALESCE(excluded.participant_phone, proj_group_participant.participant_phone),
          display_name = COALESCE(excluded.display_name, proj_group_participant.display_name),
          notify = COALESCE(excluded.notify, proj_group_participant.notify),
          verified_name = COALESCE(excluded.verified_name, proj_group_participant.verified_name),
          profile_picture = COALESCE(excluded.profile_picture, proj_group_participant.profile_picture),
          is_admin = COALESCE(excluded.is_admin, proj_group_participant.is_admin),
          is_super_admin = COALESCE(excluded.is_super_admin, proj_group_participant.is_super_admin),
          rank = COALESCE(excluded.rank, proj_group_participant.rank)
      `).run(
        groupJid,
        participantJid,
        participantLid || null,
        participantPnJid || null,
        storeParticipantPhone,
        participantDisplayName,
        participantNotify,
        participantVerifiedName,
        participantProfilePicture,
        isAdmin,
        isSuperAdmin,
        rank
      );
    } catch {}
  }

  upsertProjectedNewsletter(item, eventId, updatedAt = Date.now()) {
    const channelId = normalizeJid(item?.id || item?.jid || '');
    if (!channelId) return null;
    const update = item?.update && typeof item.update === 'object' ? item.update : item;
    const threadMetadata = update?.thread_metadata && typeof update.thread_metadata === 'object'
      ? update.thread_metadata
      : {};
    const newsletterName = pickProjectionText(update?.name, threadMetadata?.name);
    const newsletterDescription = pickProjectionText(update?.description, threadMetadata?.description);
    const newsletterHandle = pickProjectionText(update?.handle, threadMetadata?.handle);
    const newsletterInvite = pickProjectionText(update?.invite, threadMetadata?.invite);
    const newsletterPreview = normalizeWhatsappDirectPath(
      pickProjectionText(update?.preview, threadMetadata?.preview?.direct_path)
    ) || null;
    const newsletterPicture = normalizeWhatsappDirectPath(
      pickProjectionText(update?.picture, update?.pictureUrl, threadMetadata?.picture?.direct_path)
    ) || null;
    const newsletterSubscribers = update?.subscribers_count ?? update?.subscribersCount ?? update?.subscribers ?? threadMetadata?.subscribers_count;
    const newsletterAdmins = update?.admins_count ?? update?.adminsCount ?? update?.adminCount;
    const newsletterMuteState = pickProjectionText(update?.mute_state, update?.muteState);
    const newsletterVerification = pickProjectionText(update?.verification, threadMetadata?.verification);
    this.upsertProjectedChat({
      id: channelId,
      muted: newsletterMuteState != null
        ? ['on', 'muted', 'true'].includes(String(newsletterMuteState || '').trim().toLowerCase())
        : null,
      lastMessageTimestamp: updatedAt,
    }, eventId, updatedAt);
    try {
      this.stmt(`
        INSERT INTO proj_newsletters (
          newsletter_jid,
          name,
          description,
          handle,
          invite,
          preview,
          picture,
          subscribers_count,
          admins_count,
          mute_state,
          verification
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(newsletter_jid) DO UPDATE SET
          name = COALESCE(excluded.name, proj_newsletters.name),
          description = COALESCE(excluded.description, proj_newsletters.description),
          handle = COALESCE(excluded.handle, proj_newsletters.handle),
          invite = COALESCE(excluded.invite, proj_newsletters.invite),
          preview = COALESCE(excluded.preview, proj_newsletters.preview),
          picture = COALESCE(excluded.picture, proj_newsletters.picture),
          subscribers_count = COALESCE(excluded.subscribers_count, proj_newsletters.subscribers_count),
          admins_count = COALESCE(excluded.admins_count, proj_newsletters.admins_count),
          mute_state = COALESCE(excluded.mute_state, proj_newsletters.mute_state),
          verification = COALESCE(excluded.verification, proj_newsletters.verification)
      `).run(
        channelId,
        newsletterName,
        newsletterDescription,
        newsletterHandle,
        newsletterInvite,
        newsletterPreview,
        newsletterPicture,
        newsletterSubscribers == null ? null : Number(newsletterSubscribers) || 0,
        newsletterAdmins == null ? null : Number(newsletterAdmins) || 0,
        newsletterMuteState,
        newsletterVerification
      );
    } catch {}
    return channelId;
  }

  upsertProjectedNewsletterParticipant(channelId, participant, eventId, updatedAt = Date.now()) {
    const participantJid = normalizeJid(participant?.user || participant?.id || participant?.jid || '');
    if (!channelId || !participantJid) return;
    const projectedContact = this.upsertProjectedContact({
      id: participantJid,
      phoneNumber: participant?.phoneNumber || participant?.pn,
      name: participant?.name,
      notify: participant?.notify,
      verifiedName: participant?.verifiedName,
      nameSource: 'participant',
    }, eventId, updatedAt);
    const centralIdentityName = projectionCentralIdentityName(projectedContact);
    const participantLid = projectedContact?.lidJid || (isLidUser(participantJid) ? participantJid : normalizeJid(participant?.lid || ''));
    const participantPnJid = projectedContact?.pnJid || normalizeProjectionDirectPnJid(participant?.phoneNumber || participant?.pn || '', participantLid);
    const participantDerivedPhone = normalizeProjectionDirectPhone(participant?.phoneNumber || participant?.pn || participantJid, participantLid) || null;
    const participantPhone = projectedContact?.phone || participantDerivedPhone || null;
    const storeParticipantPhone = participantPhone && !(
      normalizePhoneDigits(participantPhone) === normalizePhoneDigits(projectedContact?.phone || '')
      || normalizePhoneDigits(participantPhone) === normalizePhoneDigits(participantPnJid || '')
    ) ? participantPhone : null;
    try {
      this.stmt(`
        INSERT INTO proj_newsletter_participant (
          newsletter_jid,
          participant_jid,
          participant_lid,
          participant_pn_jid,
          participant_phone,
          display_name,
          role,
          updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(newsletter_jid, participant_jid) DO UPDATE SET
          participant_lid = COALESCE(excluded.participant_lid, proj_newsletter_participant.participant_lid),
          participant_pn_jid = COALESCE(excluded.participant_pn_jid, proj_newsletter_participant.participant_pn_jid),
          participant_phone = COALESCE(excluded.participant_phone, proj_newsletter_participant.participant_phone),
          display_name = COALESCE(excluded.display_name, proj_newsletter_participant.display_name),
          role = COALESCE(excluded.role, proj_newsletter_participant.role),
          updated_at = excluded.updated_at
      `).run(
        channelId,
        participantJid,
        participantLid || null,
        participantPnJid || null,
        storeParticipantPhone,
        centralIdentityName ? null : pickProjectionText(participant?.name, participant?.notify),
        pickProjectionText(participant?.new_role, participant?.role, participant?.action === 'promote' ? 'ADMIN' : 'SUBSCRIBER'),
        updatedAt
      );
    } catch {}
  }

  upsertProjectedLabel(label, eventId, updatedAt = Date.now()) {
    const labelId = trimAutomationText(label?.id || label?.labelId);
    if (!labelId) return null;
    try {
      this.stmt(`
        INSERT INTO proj_labels (
          label_id,
          name,
          color,
          deleted,
          predefined_id
        ) VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(label_id) DO UPDATE SET
          name = COALESCE(excluded.name, proj_labels.name),
          color = COALESCE(excluded.color, proj_labels.color),
          deleted = excluded.deleted,
          predefined_id = COALESCE(excluded.predefined_id, proj_labels.predefined_id)
      `).run(
        labelId,
        pickProjectionText(label?.name),
        label?.color == null ? null : Number(label.color) || 0,
        label?.deleted ? 1 : 0,
        pickProjectionText(label?.predefinedId, label?.predefined_id)
      );
      return labelId;
    } catch {
      return null;
    }
  }

  projectLabelAssociation(payload, eventId, updatedAt = Date.now()) {
    const association = payload?.association || payload || {};
    const labelId = trimAutomationText(association?.labelId || association?.label_id || payload?.labelId);
    const associationType = trimAutomationText(association?.type).toLowerCase();
    const action = trimAutomationText(payload?.type || payload?.action).toLowerCase();
    const chatId = normalizeJid(association?.chatId || association?.jid || association?.remoteJid || '');
    const messageId = trimAutomationText(association?.messageId || association?.message_id);
    if (!labelId || !chatId) return;
    try {
      this.stmt(`
        INSERT OR IGNORE INTO proj_labels (label_id, name, deleted)
        VALUES (?, ?, 0)
      `).run(labelId, labelId);
    } catch {}
    if (associationType === 'label_message' || messageId) {
      try {
        if (action === 'remove' || action === 'delete') {
          this.stmt(`
            DELETE FROM proj_message_label_assoc
            WHERE label_id = ? AND chat_id = ? AND message_id = ?
          `).run(labelId, chatId, messageId);
          return;
        }
        this.stmt(`
          INSERT OR IGNORE INTO proj_message_label_assoc (label_id, chat_id, message_id)
          VALUES (?, ?, ?)
        `).run(labelId, chatId, messageId);
      } catch {}
      return;
    }
    try {
      if (action === 'remove' || action === 'delete') {
        this.stmt(`
          DELETE FROM proj_chat_label_assoc
          WHERE label_id = ? AND chat_id = ?
        `).run(labelId, chatId);
        return;
      }
      this.stmt(`
        INSERT OR IGNORE INTO proj_chat_label_assoc (label_id, chat_id)
        VALUES (?, ?)
      `).run(labelId, chatId);
    } catch {}
  }

  projectStatusMessages(messages, eventId, updatedAt = Date.now()) {
    const upsertStatus = this.stmt(`
      INSERT INTO proj_status (
        status_message_id,
        timestamp
      ) VALUES (?, ?)
      ON CONFLICT(status_message_id) DO UPDATE SET
        timestamp = COALESCE(excluded.timestamp, proj_status.timestamp)
    `);
    for (const message of Array.isArray(messages) ? messages : []) {
      const chatId = normalizeJid(message?.chatId || message?.key?.remoteJid);
      if (!isJidStatusBroadcast(chatId)) continue;
      const messageId = trimAutomationText(message?.id || message?.key?.id);
      if (!messageId) continue;
      const authorJid = normalizeJid(message?.sender || message?.key?.participant || message?.raw?.participant);
      this.upsertProjectedContact({
        id: authorJid,
        phoneNumber: message?.senderPhone,
        name: message?.senderName,
        nameSource: 'message',
      }, eventId, updatedAt);
      try {
        upsertStatus.run(
          messageId,
          normalizeProjectionTimestamp(message?.timestamp, updatedAt)
        );
      } catch {}
    }
  }

  projectMessageReactions(payload, eventId, updatedAt = Date.now()) {
    return;
  }

  isProjectedMessageEditUpdate(update = {}) {
    const message = update?.message;
    return !!(message && typeof message === 'object' && message.editedMessage);
  }

  buildProjectedEditedMessage(item, update, existingRow = null, updatedAt = Date.now()) {
    if (!this.isProjectedMessageEditUpdate(update)) return null;
    const storedPayload = parseStoredJson(existingRow?.payload, null);
    const existingRaw = storedPayload?.raw?.key
      ? storedPayload.raw
      : (storedPayload?.key ? storedPayload : null);
    const messageId = trimAutomationText(item?.key?.id || existingRaw?.key?.id || existingRow?.message_id);
    const chatId = normalizeJid(
      item?.key?.remoteJid
      || existingRaw?.key?.remoteJid
      || existingRow?.chat_id
      || ''
    );
    if (!messageId || !chatId) return null;
    const key = {
      ...(existingRaw?.key || {}),
      ...(item?.key || {}),
      id: messageId,
      remoteJid: chatId,
    };
    const raw = {
      ...(existingRaw || {}),
      key,
      message: update.message,
      messageTimestamp: update?.messageTimestamp ?? existingRaw?.messageTimestamp ?? Math.floor(normalizeProjectionTimestamp(updatedAt, updatedAt) / 1000),
    };
    const normalized = this.normalizeProjectedMessagesFromPayload([raw], updatedAt)[0] || null;
    if (!normalized) return null;
    normalized.isEdited = true;
    return normalized;
  }

  projectMessageUpdates(payload, eventId, updatedAt = Date.now()) {
    const editedMessageIds = [];
    const selectProjectedMessage = this.stmt(`
      SELECT
        message_id,
        chat_id,
        sender_jid,
        sender_lid,
        sender_pn_jid,
        sender_phone,
        sender_name,
        payload
      FROM proj_messages
      WHERE message_id = ?
      LIMIT 1
    `);
    const updateEditedMessage = this.stmt(`
      UPDATE proj_messages
      SET type = COALESCE(?, type),
          text = ?,
          caption = ?,
          timestamp = COALESCE(?, timestamp),
          ack = CASE
            WHEN ? IS NULL THEN ack
            WHEN COALESCE(ack, 0) > ? THEN ack
            ELSE ?
          END,
          stub_type = ?,
          is_deleted = 0,
          is_edited = 1,
          payload = ?
      WHERE message_id = ?
    `);
    const updateEditedLastPreview = this.stmt(`
      UPDATE proj_chats
      SET last_message_preview = COALESCE(?, last_message_preview)
      WHERE last_message_id = ?
    `);
    const upsertPollVote = this.stmt(`
      INSERT INTO proj_poll_vote (message_id, voter_jid, option_value, timestamp)
      VALUES (?, ?, ?, ?)
      ON CONFLICT(message_id, voter_jid, option_value) DO UPDATE SET
        timestamp = COALESCE(excluded.timestamp, proj_poll_vote.timestamp)
    `);
    const deletePollVotesForVoter = this.stmt(`
      DELETE FROM proj_poll_vote
      WHERE message_id = ? AND voter_jid = ?
    `);
    const upsertEventResponse = this.stmt(`
      INSERT INTO proj_event_response (message_id, participant_jid, response_type, timestamp)
      VALUES (?, ?, ?, ?)
      ON CONFLICT(message_id, participant_jid) DO UPDATE SET
        response_type = COALESCE(excluded.response_type, proj_event_response.response_type),
        timestamp = COALESCE(excluded.timestamp, proj_event_response.timestamp)
    `);
    const markMessage = this.stmt(`
      UPDATE proj_messages
      SET ack = CASE
            WHEN ? IS NULL THEN ack
            WHEN COALESCE(ack, 0) > ? THEN ack
            ELSE ?
          END,
          is_deleted = CASE WHEN ? IS NULL THEN is_deleted ELSE ? END,
          is_edited = CASE WHEN ? IS NULL THEN is_edited ELSE ? END
      WHERE message_id = ?
    `);
    for (const item of Array.isArray(payload) ? payload : []) {
      const messageId = trimAutomationText(item?.key?.id);
      if (!messageId) continue;
      const update = item?.update && typeof item.update === 'object' ? item.update : {};
      const ack = Object.prototype.hasOwnProperty.call(update, 'status')
        ? Number(update.status) || 0
        : null;
      const isDeleted = Object.prototype.hasOwnProperty.call(update, 'message') && update.message === null ? 1 : null;
      const isEdited = this.isProjectedMessageEditUpdate(update) ? 1 : null;
      try {
        markMessage.run(ack, ack, ack, isDeleted, isDeleted, isEdited, isEdited, messageId);
      } catch {}
      if (isEdited) {
        try {
          const existingRow = selectProjectedMessage.get(messageId);
          const editedMessage = this.buildProjectedEditedMessage(item, update, existingRow, updatedAt);
          if (editedMessage) {
            updateEditedMessage.run(
              pickProjectionText(editedMessage.type),
              pickProjectionText(editedMessage.text),
              pickProjectionText(editedMessage.caption),
              normalizeProjectionTimestamp(editedMessage.timestamp, updatedAt),
              ack,
              ack,
              ack,
              pickProjectionText(editedMessage?.content?.stubType, editedMessage?.raw?.messageStubTypeName, editedMessage?.raw?.messageStubType),
              bufferSafeJson(editedMessage.raw || editedMessage),
              messageId
            );
            updateEditedLastPreview.run(
              pickProjectionText(editedMessage.text, editedMessage.caption, editedMessage.content),
              messageId
            );
            editedMessageIds.push(messageId);
          }
        } catch {}
      }
      let meJid = '';
      try { meJid = this.getSelfJid(); } catch {}
      for (const pollUpdate of Array.isArray(update?.pollUpdates) ? update.pollUpdates : []) {
        const voterJid = normalizeProjectionDirectJid(
          getKeyAuthor(pollUpdate?.pollUpdateMessageKey, meJid)
          || pollUpdate?.pollUpdateMessageKey?.participantAlt
          || pollUpdate?.pollUpdateMessageKey?.remoteJidAlt
          || pollUpdate?.pollUpdateMessageKey?.participant
          || item?.key?.participant
          || pollUpdate?.pollUpdateMessageKey?.remoteJid
          || item?.key?.remoteJid
        );
        const selectedOptions = Array.isArray(pollUpdate?.vote?.selectedOptions) ? pollUpdate.vote.selectedOptions : [];
        if (messageId && voterJid) {
          try { deletePollVotesForVoter.run(messageId, voterJid); } catch {}
        }
        for (const option of selectedOptions) {
          const optionValue = trimAutomationText(
            Buffer.isBuffer(option) || option instanceof Uint8Array
              ? Buffer.from(option).toString('base64')
              : option
          );
          if (!messageId || !voterJid || !optionValue) continue;
          try {
            upsertPollVote.run(messageId, voterJid, optionValue, normalizeProjectionTimestamp(update?.messageTimestamp, updatedAt));
          } catch {}
        }
      }
      for (const response of Array.isArray(update?.eventResponses) ? update.eventResponses : []) {
        const participantJid = normalizeProjectionDirectJid(
          getKeyAuthor(response?.eventResponseMessageKey, meJid)
          || response?.eventResponseMessageKey?.participantAlt
          || response?.eventResponseMessageKey?.remoteJidAlt
          || response?.eventResponseMessageKey?.participant
          || response?.sender
          || response?.participant
          || item?.key?.participant
          || response?.eventResponseMessageKey?.remoteJid
          || item?.key?.remoteJid
        );
        const responseType = normalizeEventResponseProjectionType(response?.eventResponse || response?.response || response?.type);
        if (!messageId || !participantJid || !responseType) continue;
        try {
          upsertEventResponse.run(messageId, participantJid, responseType, normalizeProjectionTimestamp(update?.messageTimestamp, updatedAt));
        } catch {}
      }
    }
    this.updateProjectionCheckpoint('live_message_updates', eventId);
    return editedMessageIds;
  }

  projectedEventRawById(messageId) {
    const id = trimAutomationText(messageId);
    if (!id) return null;
    try {
      const row = this.stmt('SELECT payload FROM proj_messages WHERE message_id = ? LIMIT 1').get(id);
      const raw = parseStoredJson(row?.payload, null);
      const projectedRaw = raw?.raw?.key ? raw.raw : raw;
      const originalRaw = this.retainedEventRawById(id);
      if (projectedRaw?.message?.editedMessage && originalRaw) return originalRaw;
      const projectedRoot = normalizeMessageContent(projectedRaw?.message) || projectedRaw?.message || {};
      if (projectedRoot?.eventMessage && projectedRoot?.messageContextInfo?.messageSecret) return projectedRaw;
      return originalRaw || projectedRaw;
    } catch {
      return null;
    }
  }

  retainedEventRawById(messageId) {
    const id = trimAutomationText(messageId);
    if (!id) return null;
    try {
      const rows = this.stmt(`
        SELECT payload
        FROM ingest_events
        WHERE event_type IN ('messages.upsert', 'messaging-history.set', 'chats.update', 'chats.upsert')
          AND payload LIKE ?
        ORDER BY id ASC
      `).all(`%${id}%`);
      const visitRaw = (raw) => {
        if (!raw?.key || trimAutomationText(raw?.key?.id) !== id) return null;
        const root = normalizeMessageContent(raw?.message) || raw?.message || {};
        return root?.eventMessage && root?.messageContextInfo?.messageSecret ? raw : null;
      };
      const visitMessages = (messages) => {
        for (const raw of this.normalizeRawHistoryMessages(messages || [])) {
          const found = visitRaw(raw);
          if (found) return found;
        }
        return null;
      };
      for (const row of rows) {
        const payload = parseStoredJson(row?.payload, null);
        if (!payload) continue;
        const direct = visitMessages(payload?.messages || []);
        if (direct) return direct;
        for (const chat of Array.isArray(payload?.chats) ? payload.chats : []) {
          const found = visitMessages(chat?.messages || []);
          if (found) return found;
        }
        for (const chat of Array.isArray(payload) ? payload : []) {
          const found = visitMessages(chat?.messages || []);
          if (found) return found;
        }
      }
    } catch {}
    return null;
  }

  buildEventResponseUpdateFromTransport(rawMessage) {
    const root = normalizeMessageContent(rawMessage?.message) || rawMessage?.message || {};
    const encEventResponse = root?.encEventResponseMessage || null;
    const creationKey = encEventResponse?.eventCreationMessageKey || null;
    const eventMessageId = trimAutomationText(creationKey?.id);
    if (!encEventResponse || !eventMessageId) return null;
    const eventRaw = this.projectedEventRawById(eventMessageId);
    const eventRoot = normalizeMessageContent(eventRaw?.message) || eventRaw?.message || {};
    const eventSecret = projectionBinary(eventRoot?.messageContextInfo?.messageSecret || eventRaw?.messageContextInfo?.messageSecret || null);
    if (!eventRoot?.eventMessage || !eventSecret) return null;

    let meJid = '';
    try { meJid = this.getSelfJid(); } catch {}
    const meId = jidNormalizedUser(meJid || '');
    const eventCreatorCandidates = [...new Set([
      getKeyAuthor(creationKey, meId),
      creationKey?.participant,
      creationKey?.participantAlt,
      getKeyAuthor(eventRaw?.key, meId),
      eventRaw?.key?.participant,
      eventRaw?.key?.participantAlt,
      eventRaw?.key?.remoteJidAlt,
    ].map((value) => jidNormalizedUser(value || '') || normalizeJid(value || '')).filter(Boolean))];
    const responderCandidates = [...new Set([
      getKeyAuthor(rawMessage?.key, meId),
      rawMessage?.key?.participant,
      rawMessage?.key?.participantAlt,
      rawMessage?.key?.remoteJidAlt,
    ].map((value) => jidNormalizedUser(value || '') || normalizeJid(value || '')).filter(Boolean))];
    if (!eventCreatorCandidates.length || !responderCandidates.length) return null;
    const encEventResponseInput = {
      ...encEventResponse,
      encPayload: projectionBinary(encEventResponse.encPayload),
      encIv: projectionBinary(encEventResponse.encIv),
    };
    let responseMessage = null;
    for (const eventCreatorJid of eventCreatorCandidates) {
      for (const responderJid of responderCandidates) {
        try {
          responseMessage = decryptEventResponse(encEventResponseInput, {
            eventCreatorJid,
            eventMsgId: eventMessageId,
            eventEncKey: eventSecret,
            responderJid,
          });
          break;
        } catch {}
      }
      if (responseMessage) break;
    }
    if (!responseMessage) return null;
    return {
      key: {
        ...(creationKey || {}),
        remoteJid: normalizeJid(creationKey?.remoteJid || eventRaw?.key?.remoteJid || rawMessage?.key?.remoteJid || ''),
        id: eventMessageId,
      },
      update: {
        eventResponses: [{
          eventResponseMessageKey: rawMessage.key,
          senderTimestampMs: responseMessage.timestampMs,
          response: responseMessage,
        }],
        messageTimestamp: rawMessage?.messageTimestamp,
      },
    };
  }

  projectEventResponsesFromMessages(messages, eventId, updatedAt = Date.now()) {
    const updates = [];
    for (const raw of Array.isArray(messages) ? messages : []) {
      const update = this.buildEventResponseUpdateFromTransport(raw);
      if (update) updates.push(update);
    }
    if (updates.length) this.projectMessageUpdates(updates, eventId, updatedAt);
  }

  buildEventEditUpdateFromTransport(rawMessage, updatedAt = Date.now()) {
    const root = normalizeMessageContent(rawMessage?.message) || rawMessage?.message || {};
    const secretMessage = root?.secretEncryptedMessage || null;
    if (!secretMessage || projectionSecretEncryptedTypeName(secretMessage.secretEncType) !== 'EVENT_EDIT') return null;
    const targetKey = secretMessage.targetMessageKey || null;
    const eventMessageId = trimAutomationText(targetKey?.id);
    if (!eventMessageId) return null;
    const eventRaw = this.projectedEventRawById(eventMessageId);
    const eventRoot = normalizeMessageContent(eventRaw?.message) || eventRaw?.message || {};
    const eventSecret = projectionBinary(eventRoot?.messageContextInfo?.messageSecret || eventRaw?.messageContextInfo?.messageSecret || root?.messageContextInfo?.messageSecret || null);
    if (!eventRoot?.eventMessage || !eventSecret) return null;

    let meJid = '';
    try { meJid = this.getSelfJid(); } catch {}
    const meId = jidNormalizedUser(meJid || '');
    const eventCreatorCandidates = [...new Set([
      getKeyAuthor(targetKey, meId),
      targetKey?.participant,
      targetKey?.participantAlt,
      getKeyAuthor(eventRaw?.key, meId),
      eventRaw?.key?.participant,
      eventRaw?.key?.participantAlt,
      eventRaw?.key?.remoteJidAlt,
    ].map((value) => jidNormalizedUser(value || '') || normalizeJid(value || '')).filter(Boolean))];
    const editorCandidates = [...new Set([
      getKeyAuthor(rawMessage?.key, meId),
      rawMessage?.key?.participant,
      rawMessage?.key?.participantAlt,
      rawMessage?.key?.remoteJidAlt,
      getKeyAuthor(targetKey, meId),
      targetKey?.participant,
      targetKey?.participantAlt,
    ].map((value) => jidNormalizedUser(value || '') || normalizeJid(value || '')).filter(Boolean))];
    if (!eventCreatorCandidates.length || !editorCandidates.length) return null;
    const encPayload = projectionBinary(secretMessage.encPayload);
    const encIv = projectionBinary(secretMessage.encIv);
    if (!encPayload || !encIv) return null;

    let decoded = null;
    const key0 = hmacSign(eventSecret, new Uint8Array(32), 'sha256');
    for (const eventCreatorJid of eventCreatorCandidates) {
      for (const editorJid of editorCandidates) {
        const sign = Buffer.concat([
          Buffer.from(eventMessageId),
          Buffer.from(eventCreatorJid),
          Buffer.from(editorJid),
          Buffer.from('Event Edit'),
          Buffer.from([1]),
        ]);
        const decKey = hmacSign(sign, key0, 'sha256');
        try {
          decoded = proto.Message.decode(aesDecryptGCM(encPayload, decKey, encIv, Buffer.alloc(0)));
          break;
        } catch {}
      }
      if (decoded) break;
    }
    const protocol = decoded?.protocolMessage || null;
    const editedMessage = protocol?.editedMessage || null;
    if (!editedMessage?.eventMessage) return null;
    const timestampMs = eventTimestampMs(protocol?.timestampMs) || normalizeProjectionTimestamp(rawMessage?.messageTimestamp, updatedAt);
    return {
      key: {
        ...(targetKey || {}),
        ...(protocol?.key || {}),
        remoteJid: normalizeJid(protocol?.key?.remoteJid || targetKey?.remoteJid || eventRaw?.key?.remoteJid || rawMessage?.key?.remoteJid || ''),
        id: eventMessageId,
      },
      update: {
        message: {
          editedMessage: {
            message: editedMessage,
          },
        },
        messageTimestamp: Math.floor(timestampMs / 1000),
      },
    };
  }

  projectEventEditsFromMessages(messages, eventId, updatedAt = Date.now()) {
    const updates = [];
    for (const raw of Array.isArray(messages) ? messages : []) {
      const update = this.buildEventEditUpdateFromTransport(raw, updatedAt);
      if (update) updates.push(update);
    }
    if (updates.length) this.projectMessageUpdates(updates, eventId, updatedAt);
  }

  projectMessages(messages, eventId, updatedAt = Date.now()) {
    // One commit per batch: message ingest previously auto-committed every
    // single upsert (contacts + participants + chat + message + media rows).
    return this.withProjectionTx(() => this.projectMessagesInner(messages, eventId, updatedAt));
  }

  projectMessagesInner(messages, eventId, updatedAt) {
    const upsertMessage = this.stmt(`
      INSERT INTO proj_messages (
        message_id,
        chat_id,
        sender_jid,
        sender_lid,
        sender_pn_jid,
        sender_phone,
        sender_name,
        type,
        text,
        caption,
        timestamp,
        from_me,
        ack,
        stub_type,
        is_deleted,
        is_edited,
        payload
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(message_id) DO UPDATE SET
        chat_id = excluded.chat_id,
        sender_jid = COALESCE(excluded.sender_jid, proj_messages.sender_jid),
        sender_lid = COALESCE(excluded.sender_lid, proj_messages.sender_lid),
        sender_pn_jid = COALESCE(excluded.sender_pn_jid, proj_messages.sender_pn_jid),
        sender_phone = COALESCE(excluded.sender_phone, proj_messages.sender_phone),
        sender_name = COALESCE(excluded.sender_name, proj_messages.sender_name),
        type = COALESCE(excluded.type, proj_messages.type),
        text = COALESCE(excluded.text, proj_messages.text),
        caption = COALESCE(excluded.caption, proj_messages.caption),
        timestamp = COALESCE(excluded.timestamp, proj_messages.timestamp),
        from_me = excluded.from_me,
        ack = COALESCE(excluded.ack, proj_messages.ack),
        stub_type = COALESCE(excluded.stub_type, proj_messages.stub_type),
        is_deleted = excluded.is_deleted,
        is_edited = excluded.is_edited,
        payload = excluded.payload
    `);
    const upsertMedia = this.stmt(`
      INSERT INTO proj_message_media (
        message_id,
        media_kind,
        mime_type,
        file_name,
        direct_path,
        thumbnail
      ) VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(message_id) DO UPDATE SET
        media_kind = COALESCE(excluded.media_kind, proj_message_media.media_kind),
        mime_type = COALESCE(excluded.mime_type, proj_message_media.mime_type),
        file_name = COALESCE(excluded.file_name, proj_message_media.file_name),
        direct_path = COALESCE(excluded.direct_path, proj_message_media.direct_path),
        thumbnail = COALESCE(excluded.thumbnail, proj_message_media.thumbnail)
    `);
    for (const message of Array.isArray(messages) ? messages : []) {
      try {
        if (message?.raw?.message?.encEventResponseMessage || message?.message?.encEventResponseMessage) {
          this.projectEventResponsesFromMessages([message?.raw || message], eventId, updatedAt);
        }
        if (message?.raw?.message?.secretEncryptedMessage || message?.message?.secretEncryptedMessage) {
          this.projectEventEditsFromMessages([message?.raw || message], eventId, updatedAt);
        }
      } catch {}
      const messageId = trimAutomationText(message?.id || message?.key?.id);
      const chatId = normalizeJid(message?.chatId || message?.key?.remoteJid);
      if (!messageId || !chatId) continue;
      // Invisible protocol envelopes (E2E_ENCRYPTED & friends) must not create
      // chats, contacts, participants or message rows — they were the source
      // of hundreds of nameless "LID <digits>" chat shells and identity-less
      // contact rows. Skip them entirely, exactly like WhatsApp Web does.
      if (isProjectionInfrastructureOnlyMessage(message) || isProjectionTransportOnlyMessage(message)) continue;
      const senderJid = normalizeJid(message?.sender || message?.key?.participant || message?.key?.remoteJid);
      const systemStubType = projectionStubTypeName(
        message?.content?.stubType,
        message?.raw?.messageStubTypeName,
        message?.raw?.messageStubType
      );
      const projectedContact = this.upsertProjectedContact({
        id: senderJid,
        phoneNumber: message?.senderPhone,
        name: message?.senderName,
        verifiedName: projectionVerifiedNameFromRaw(message?.raw || message),
        nameSource: 'message',
      }, eventId, updatedAt);
      if (isJidGroup(chatId) && senderJid && !SELF_ACTOR_SYSTEM_STUB_TYPES.has(systemStubType)) {
        this.upsertProjectedGroupParticipant(chatId, {
          id: senderJid,
          phoneNumber: message?.senderPhone,
          name: message?.senderName,
          verifiedName: projectionVerifiedNameFromRaw(message?.raw || message),
          nameSource: 'message',
        }, eventId, updatedAt);
      }
      this.upsertProjectedChat({
        chatId,
        lastMessageId: messageId,
        lastMessageTimestamp: message?.timestamp,
        lastMessagePreview: message?.type === 'system'
          ? projectionSystemPreviewText(message)
          : pickProjectionText(message?.text, message?.caption, message?.content),
      }, eventId, updatedAt);
      try {
        const senderNameFallback = projectionCentralIdentityName(projectedContact)
          ? null
          : pickProjectionText(message?.senderName);
        const senderLid = projectedContact?.lidJid || (isLidUser(senderJid) ? senderJid : '');
        const senderPnJid = projectedContact?.pnJid || normalizeProjectionDirectPnJid(message?.senderPhone || senderJid || '', senderLid);
        const senderDerivedPhone = normalizeProjectionDirectPhone(message?.senderPhone || senderJid, senderLid) || null;
        const senderPhone = projectedContact?.phone || senderDerivedPhone || null;
        const storeSenderPhone = senderPhone && !(
          normalizePhoneDigits(senderPhone) === normalizePhoneDigits(projectedContact?.phone || '')
          || normalizePhoneDigits(senderPhone) === normalizePhoneDigits(senderPnJid || '')
        ) ? senderPhone : null;
        upsertMessage.run(
          messageId,
          chatId,
          senderJid || null,
          senderLid || null,
          senderPnJid || null,
          storeSenderPhone,
          senderNameFallback,
          pickProjectionText(message?.type) || 'unknown',
          pickProjectionText(message?.text),
          pickProjectionText(message?.caption),
          normalizeProjectionTimestamp(message?.timestamp, updatedAt),
          message?.fromMe ? 1 : 0,
          message?.ack == null ? null : Number(message.ack) || 0,
          projectionStubTypeName(message?.content?.stubType, message?.raw?.messageStubTypeName, message?.raw?.messageStubType),
          pickProjectionText(message?.content?.text, message?.text) === '🚫 This message was deleted' ? 1 : 0,
          message?.content?.edited || message?.isEdited ? 1 : 0,
          bufferSafeJson(message?.raw || message)
        );
      } catch {}
      const hasMedia = !!(message?.filename || message?.mimeType || message?.mediaUrl || message?.thumbnail);
      if (hasMedia) {
        try {
          upsertMedia.run(
            messageId,
            pickProjectionText(message?.type),
            pickProjectionText(message?.mimeType),
            pickProjectionText(message?.filename),
            pickProjectionText(message?.mediaUrl),
            pickProjectionText(message?.thumbnail)
          );
        } catch {}
      }
    }
    this.updateProjectionCheckpoint('live_messages', eventId);
  }

  projectRawEvent(rawEventName, payload, eventId, options = {}) {
    if (!eventId) return;
    if (!this.shouldProjectRawEvent(rawEventName, payload)) return;
    const updatedAt = Date.now();
    try {
      if (rawEventName === 'contacts.upsert' || rawEventName === 'contacts.update') {
        for (const contact of Array.isArray(payload) ? payload : []) {
          this.upsertProjectedContact({ ...contact, nameSource: 'contact-sync' }, eventId, updatedAt);
        }
        this.updateProjectionCheckpoint('live_contacts', eventId);
        return;
      }

      if (rawEventName === 'lid-mapping.update') {
        // Live LID→PN pair learned by Baileys (e.g. pnForLidChatAction):
        // hydrate every projection table immediately so identity stays gapless.
        const lidJid = normalizeJid(payload?.lid || '');
        const pnJid = normalizeJid(payload?.pn || '');
        if (lidJid && pnJid && String(lidJid).endsWith('@lid')) {
          const pnDigits = String(pnJid).replace(/\D/g, '');
          if (pnDigits) {
            try {
              const tx = this.db.transaction(() => {
                this.applyLidMappingPair(lidJid, pnJid, pnDigits);
              });
              tx();
            } catch {}
          }
        }
        this.updateProjectionCheckpoint('live_contacts', eventId);
        return;
      }

      if (rawEventName === 'chats.upsert' || rawEventName === 'chats.update') {
        for (const chat of Array.isArray(payload) ? payload : []) {
          this.upsertProjectedChat(chat, eventId, updatedAt);
        }
        this.updateProjectionCheckpoint('live_chats', eventId);
        return;
      }

      if (rawEventName === 'chats.delete') {
        const removeById = this.stmt('DELETE FROM proj_chats WHERE chat_id = ?');
        for (const value of Array.isArray(payload) ? payload : []) {
          const chatId = normalizeJid(value);
          if (!chatId) continue;
          removeById.run(chatId);
        }
        this.updateProjectionCheckpoint('live_chats', eventId);
        return;
      }

      if (rawEventName === 'groups.upsert' || rawEventName === 'groups.update') {
        for (const group of Array.isArray(payload) ? payload : []) {
          this.upsertProjectedGroup(group, eventId, updatedAt);
        }
        this.updateProjectionCheckpoint('live_groups', eventId);
        return;
      }

      if (rawEventName === 'group-participants.update') {
        const groupJid = normalizeJid(payload?.id);
        const action = trimAutomationText(payload?.action).toLowerCase();
        const selectProjectedGroupParticipant = this.stmt(`
          SELECT
            participant_jid,
            participant_lid,
            participant_pn_jid,
            participant_phone,
            display_name,
            notify,
            verified_name,
            profile_picture
          FROM proj_group_participant
          WHERE group_jid = ?
            AND (participant_jid = ? OR participant_lid = ? OR participant_pn_jid = ? OR participant_phone = ?)
          LIMIT 1
        `);
        for (const participant of Array.isArray(payload?.participants) ? payload.participants : []) {
          const participantJid = normalizeJid(participant?.id || participant?.jid || participant?.phoneNumber || participant);
          if (!groupJid || !participantJid) continue;
          if (action === 'remove') {
            const participantLid = isLidUser(participantJid)
              ? participantJid
              : normalizeJid(participant?.lid || '');
            const participantPnJid = normalizeProjectionDirectPnJid(participant?.phoneNumber || participant?.pn || participantJid, participantLid);
            const participantPhone = normalizeProjectionDirectPhone(participant?.phoneNumber || participant?.pn || participantJid, participantLid) || null;
            const existingParticipant = selectProjectedGroupParticipant.get(
              groupJid,
              participantJid,
              participantLid || null,
              participantPnJid || null,
              participantPhone
            ) || null;
            this.upsertProjectedContact({
              id: existingParticipant?.participant_pn_jid || existingParticipant?.participant_jid || participantJid,
              jid: existingParticipant?.participant_jid || participantJid,
              lid: participant?.lid || existingParticipant?.participant_lid || (isLidUser(participantJid) ? participantJid : ''),
              pnJid: participant?.pnJid || participant?.pn || existingParticipant?.participant_pn_jid || '',
              phoneNumber: participant?.phoneNumber || participant?.pn || existingParticipant?.participant_phone,
              name: participant?.name || existingParticipant?.display_name,
              notify: participant?.notify || existingParticipant?.notify,
              verifiedName: participant?.verifiedName || existingParticipant?.verified_name,
              profilePicture: participant?.imgUrl || participant?.profilePicture || existingParticipant?.profile_picture,
              nameSource: 'participant',
            }, eventId, updatedAt);
            this.stmt(`
              DELETE FROM proj_group_participant
              WHERE group_jid = ?
                AND (participant_jid = ? OR participant_lid = ? OR participant_pn_jid = ? OR participant_phone = ?)
            `).run(
              groupJid,
              participantJid,
              participantLid || null,
              participantPnJid || null,
              participantPhone
            );
            continue;
          }
          this.upsertProjectedGroupParticipant(groupJid, {
            id: participantJid,
            phoneNumber: participant?.phoneNumber || participant?.pn,
            admin: action === 'promote' ? 'admin' : (action === 'demote' ? '' : participant?.admin),
            name: participant?.name,
            notify: participant?.notify,
            verifiedName: participant?.verifiedName,
            nameSource: 'participant',
          }, eventId, updatedAt);
        }
        this.updateProjectionCheckpoint('live_groups', eventId);
        return;
      }

      if (rawEventName === 'newsletter-settings.update') {
        for (const item of Array.isArray(payload) ? payload : [payload]) {
          this.upsertProjectedNewsletter(item, eventId, updatedAt);
        }
        this.updateProjectionCheckpoint('live_newsletters', eventId);
        return;
      }

      if (rawEventName === 'newsletter-participants.update') {
        for (const item of Array.isArray(payload) ? payload : [payload]) {
          const channelId = this.upsertProjectedNewsletter(item, eventId, updatedAt) || normalizeJid(item?.id);
          const action = trimAutomationText(item?.action).toLowerCase();
          const participantJid = normalizeJid(item?.user || item?.id || '');
          if (!channelId || !participantJid) continue;
          if (['remove', 'unfollow'].includes(action)) {
            this.stmt(`
              DELETE FROM proj_newsletter_participant
              WHERE newsletter_jid = ?
                AND participant_jid = ?
            `).run(channelId, participantJid);
            continue;
          }
          this.upsertProjectedNewsletterParticipant(channelId, item, eventId, updatedAt);
        }
        this.updateProjectionCheckpoint('live_newsletters', eventId);
        return;
      }

      if (rawEventName === 'labels.edit') {
        for (const item of Array.isArray(payload) ? payload : [payload]) {
          this.upsertProjectedLabel(item, eventId, updatedAt);
        }
        this.updateProjectionCheckpoint('live_labels', eventId);
        return;
      }

      if (rawEventName === 'labels.association') {
        for (const item of Array.isArray(payload) ? payload : [payload]) {
          this.projectLabelAssociation(item, eventId, updatedAt);
        }
        this.updateProjectionCheckpoint('live_labels', eventId);
        return;
      }

      if (rawEventName === 'presence.update') {
        return;
      }

      if (rawEventName === 'call') {
        const upsertCall = this.stmt(`
          INSERT INTO proj_calls (call_id, chat_id, from_jid, status, is_video, is_group, duration, timestamp)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(call_id) DO UPDATE SET
            chat_id = COALESCE(excluded.chat_id, proj_calls.chat_id),
            from_jid = COALESCE(excluded.from_jid, proj_calls.from_jid),
            status = COALESCE(excluded.status, proj_calls.status),
            is_video = excluded.is_video,
            is_group = excluded.is_group,
            duration = COALESCE(excluded.duration, proj_calls.duration),
            timestamp = COALESCE(excluded.timestamp, proj_calls.timestamp)
        `);
        for (const call of Array.isArray(payload) ? payload : []) {
          const callId = trimAutomationText(call?.id || call?.callId);
          if (!callId) continue;
          upsertCall.run(
            callId,
            normalizeJid(call?.chatId || call?.groupJid || call?.from),
            normalizeJid(call?.from || call?.chatId),
            pickProjectionText(call?.status, call?.event),
            call?.isVideo ? 1 : 0,
            call?.isGroup ? 1 : 0,
            call?.duration == null ? null : Number(call.duration) || 0,
            normalizeProjectionTimestamp(call?.date || call?.timestamp, updatedAt)
          );
        }
        this.updateProjectionCheckpoint('live_calls', eventId);
        return;
      }

      if (rawEventName === 'messaging-history.set') {
        this.projectHistorySet(payload, eventId, updatedAt);
        return;
      }

      if (rawEventName === 'messages.upsert') {
        this.projectMessages(options.normalizedMessages || [], eventId, updatedAt);
        this.projectStatusMessages(options.normalizedMessages || [], eventId, updatedAt);
        this.projectPollUpdatesFromMessages(payload?.messages || [], eventId, updatedAt);
        return;
      }

      if (rawEventName === 'messages.reaction') {
        this.projectMessageReactions(payload, eventId, updatedAt);
        return;
      }

      if (rawEventName === 'messages.update') {
        return this.projectMessageUpdates(payload, eventId, updatedAt);
      }
    } catch {
      // Projection must remain best-effort until reads cut over to SQLite.
    }
  }

  shouldDeliverWebhook(webhook, eventName, rawEventName = '') {
    const configured = Array.isArray(webhook?.events)
      ? webhook.events.map(normalizeWebhookEventName).filter(Boolean)
      : ['all'];
    if (!configured.length || configured.includes('all')) return true;
    const normalizedEvent = normalizeWebhookEventName(eventName);
    const normalizedRawEvent = normalizeWebhookEventName(rawEventName);
    return configured.includes(normalizedEvent) || (!!normalizedRawEvent && configured.includes(normalizedRawEvent));
  }

  logWebhookAttempt({ eventName, url, status = null, durationMs = null, payload = null, response = null }) {
    const logsDb = globalDb.getLogsDb();
    if (!logsDb) return;
    try {
      logsDb.prepare(
        `INSERT INTO webhook_logs (ts, session_id, event, url, status, duration_ms, payload, response)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        Date.now(),
        this.sessionId,
        String(eventName || ''),
        String(url || ''),
        status == null ? null : Number(status),
        durationMs == null ? null : Number(durationMs),
        boundedWebhookPayloadJson(payload),
        trimWebhookPreview(response)
      );
      globalDb.pruneLogTable(logsDb, 'webhook_logs');
    } catch {
      // Webhook log failures must never break live dispatch.
    }
  }

  async postWebhook(webhook, eventName, rawEventName, payload) {
    const startedAt = Date.now();
    const url = String(webhook?.url || '').trim();
    // SSRF guard: a registered webhook URL that targets loopback/private/
    // link-local space turns the server into a blind internal POST proxy
    // (and an accidental self-loop when pointing back at this API).
    if (urlGuard.isPrivateHttpUrl(url)) {
      this.logWebhookAttempt({
        eventName,
        url,
        status: 0,
        durationMs: 0,
        payload: null,
        response: 'Blocked: webhook URL targets a private/loopback address',
      });
      return;
    }
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), WEBHOOK_TIMEOUT_MS) : null;
    const body = {
      event: eventName,
      rawEvent: rawEventName || eventName,
      sessionId: this.sessionId,
      timestamp: new Date(startedAt).toISOString(),
      data: payload,
    };

    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'user-agent': 'whatsapi-webhook/1.0',
        },
        body: JSON.stringify(body),
        signal: controller?.signal,
      });
      const responseText = await response.text().catch(() => '');
      this.logWebhookAttempt({
        eventName,
        url,
        status: response.status,
        durationMs: Date.now() - startedAt,
        payload: body,
        response: responseText,
      });
    } catch (error) {
      this.logWebhookAttempt({
        eventName,
        url,
        status: 0,
        durationMs: Date.now() - startedAt,
        payload: body,
        response: error?.message || String(error),
      });
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  dispatchWebhooks(eventName, payload, rawEventName = '') {
    /* Hub-level console webhooks (Settings → Webhooks) fire on the same real
     * events, independent of any per-session webhook configuration. */
    try {
      const hubWebhooks = require('../hub/webhooks');
      const hubDb = globalDb.getDb();
      if (hubDb) {
        if (eventName === 'message' || eventName === 'message.sent') {
          const message = payload?.message || {};
          hubWebhooks.dispatchMessageEvent(hubDb, {
            direction: eventName === 'message.sent' ? 'out' : 'in',
            chatId: message?.key?.remoteJid || message?.chatId || '',
            sessionId: this.sessionId,
            messageId: message?.key?.id || message?.id || null,
            preview: message?.text || message?.caption || message?.lastMessagePreview || '',
            timestamp: message?.timestamp || Date.now(),
          });
        } else if (eventName === 'connection.update') {
          const status = String(payload?.status || payload?.connection || '').toLowerCase();
          if (status === 'connected') {
            hubWebhooks.dispatchHubEvent(hubDb, 'session.connected', { session_id: this.sessionId });
          } else if (['disconnected', 'logged_out'].includes(status)) {
            hubWebhooks.dispatchHubEvent(hubDb, 'session.disconnected', {
              session_id: this.sessionId, status, reason: payload?.reason || null,
            });
          }
        }
      }
    } catch { /* hub webhook forwarding must never break WhatsApp events */ }

    const hooks = normalizeWebhookEntries(this.webhooks);
    if (!hooks.length) return;
    const matched = hooks.filter((webhook) => this.shouldDeliverWebhook(webhook, eventName, rawEventName));
    if (!matched.length) return;
    for (const webhook of matched) {
      Promise.resolve()
        .then(() => this.postWebhook(webhook, eventName, rawEventName, payload))
        .catch(() => {});
    }
  }

  emitWebhookEvent(eventName, payload, rawEventName = '') {
    this.dispatchWebhooks(eventName, payload, rawEventName);
  }

  presenceParticipantAliases(value) {
    const aliases = new Set();
    const raw = String(value || '').trim();
    const normalized = normalizeJid(raw);
    if (raw) aliases.add(raw);
    if (normalized) aliases.add(normalized);
    try {
      const user = jidNormalizedUser(normalized || raw);
      if (user) aliases.add(user);
    } catch {}
    const decoded = (() => {
      try { return jidDecode(normalized || raw); } catch { return null; }
    })();
    if (decoded?.user && decoded?.server) aliases.add(`${decoded.user}@${decoded.server}`);
    const phone = normalizePhoneDigits(raw);
    if (phone) {
      aliases.add(phone);
      aliases.add(`${phone}@s.whatsapp.net`);
    }
    return [...aliases].filter(Boolean);
  }

  findSubscribedPresenceGroupsForParticipants(participants = [], payload = {}) {
    const subscribedGroups = [...((this.presenceSubscribedJids && typeof this.presenceSubscribedJids.keys === 'function' ? this.presenceSubscribedJids.keys() : []))]
      .map((value) => normalizeJid(value))
      .filter((value) => value && isJidGroup(value));
    if (!subscribedGroups.length) return [];

    const matched = new Set();
    const hasActiveState = Object.values(payload?.presences || {}).some((entry) => {
      const presence = entry?.lastKnownPresence || entry?.presence;
      return presence === 'composing' || presence === 'recording' || presence === 'available';
    });

    for (const groupJid of subscribedGroups) {
      for (const participant of participants) {
        const aliases = this.presenceParticipantAliases(participant);
        const phones = aliases.map(normalizePhoneDigits).filter(Boolean);
        for (const alias of aliases) {
          const phone = normalizePhoneDigits(alias);
          let row = null;
          try {
            row = this.stmt(`
              SELECT 1 AS ok
              FROM proj_group_participant
              WHERE group_jid = ?
                AND (
                  participant_jid = ?
                  OR participant_lid = ?
                  OR participant_pn_jid = ?
                  OR participant_phone = ?
                )
              LIMIT 1
            `).get(groupJid, alias, alias, alias, phone || null);
          } catch {}
          if (row?.ok) {
            matched.add(groupJid);
            break;
          }
        }
        if (matched.has(groupJid)) break;
        for (const phone of phones) {
          let row = null;
          try {
            row = this.stmt(`
              SELECT 1 AS ok
              FROM proj_group_participant
              WHERE group_jid = ?
                AND participant_phone = ?
              LIMIT 1
            `).get(groupJid, phone);
          } catch {}
          if (row?.ok) {
            matched.add(groupJid);
            break;
          }
        }
      }
    }

    if (!matched.size && hasActiveState) {
      const latestGroup = normalizeJid(this.lastPresenceSubscribedGroupJid);
      if (latestGroup && subscribedGroups.includes(latestGroup)) matched.add(latestGroup);
      else if (subscribedGroups.length === 1) matched.add(subscribedGroups[0]);
    }
    return [...matched];
  }

  expandPresenceUpdateForSubscribedGroups(payload = {}) {
    const sourceId = normalizeJid(payload?.chatId || payload?.id || '');
    if (!sourceId || isJidGroup(sourceId)) return [];
    const presences = payload?.presences && typeof payload.presences === 'object' ? payload.presences : {};
    const participants = Object.keys(presences).filter(Boolean);
    if (!participants.length) return [];
    return this.findSubscribedPresenceGroupsForParticipants(participants, payload)
      .filter((groupJid) => groupJid && groupJid !== sourceId)
      .map((groupJid) => ({
        ...payload,
        id: groupJid,
        chatId: groupJid,
        participantScopedId: sourceId,
        presences,
      }));
  }

  emitPresenceUpdate(payload = {}) {
    wsManager.emitToSession(this.sessionId, 'presence.update', payload || {});
    for (const groupedPayload of this.expandPresenceUpdateForSubscribedGroups(payload || {})) {
      wsManager.emitToSession(this.sessionId, 'presence.update', groupedPayload);
    }
  }

  syncLegacyControlRecord() {
    if (this.disposed) return;
    const db = this.automationPendingContextDb();
    if (!db) return;

    const execIgnore = (sql) => {
      try {
        db.exec(sql);
      } catch {}
    };

    try {
      execIgnore(`
        CREATE TABLE IF NOT EXISTS sessions (
          session_id TEXT PRIMARY KEY,
          user TEXT
        )
      `);
      execIgnore(`ALTER TABLE sessions ADD COLUMN user TEXT`);
      execIgnore(`ALTER TABLE sessions DROP COLUMN metadata`);
      execIgnore(`ALTER TABLE sessions DROP COLUMN webhooks`);
      db.prepare(
        `INSERT INTO sessions (session_id, user)
         VALUES (?, ?)
         ON CONFLICT(session_id) DO UPDATE SET
          user = excluded.user`
      ).run(
        this.sessionId,
        bufferSafeJson(this.user)
      );
    } catch {}
  }

  persistSummary() {
    if (this.disposed) return;
    const summary = {
      sessionId: this.sessionId,
      status: this.connectionStatus,
      connectionStatus: this.connectionStatus,
      isConnected: this.isConnected,
      connectionStartedAt: this.connectionStartedAt || null,
      phoneNumber: this.phoneNumber,
      name: this.name,
      qrSequence: this.qrSequence,
      qrUpdatedAt: this.qrUpdatedAt,
    };

    this.setMeta('summary', summary);
    this.setMeta('metadata', this.metadata);
    this.setMeta('user', this.user);
    this.setMeta('webhooks', this.webhooks);
    this.setMeta('qrCode', this.qrCode || null);
    this.syncLegacyControlRecord();
  }

  shouldShowOnlineStatus(metadata = this.metadata) {
    return shouldShowSessionOnlineStatus(metadata);
  }

  async applyOwnOnlinePresence() {
    this.ownPresenceUpdatePromise = this.ownPresenceUpdatePromise
      .catch(() => {})
      .then(async () => {
        const socket = this.socket;
        if (!socket || !this.isConnected || typeof socket.sendPresenceUpdate !== 'function') return;
        const presence = this.shouldShowOnlineStatus() ? 'available' : 'unavailable';
        if (this.lastOwnPresenceSent === presence) return;
        try {
          await socket.sendPresenceUpdate(presence);
          this.lastOwnPresenceSent = presence;
        } catch (error) {
          this.appendRawEvent('presence.self_update.error', {
            presence,
            message: error?.message || String(error),
          });
        }
      });
    return this.ownPresenceUpdatePromise;
  }

  updateConfig(options = {}) {
    const previousShowOnlineStatus = this.shouldShowOnlineStatus();
    if (options.metadata && typeof options.metadata === 'object') {
      const nextMetadata = { ...this.metadata, ...options.metadata };
      if (Object.prototype.hasOwnProperty.call(options.metadata, 'showOnlineStatus')) {
        nextMetadata.showOnlineStatus = options.metadata.showOnlineStatus === true;
      }
      this.metadata = nextMetadata;
    }
    if (Array.isArray(options.webhooks)) {
      this.webhooks = normalizeWebhookEntries(options.webhooks);
    }
    if (Object.prototype.hasOwnProperty.call(options, 'user')) {
      this.user = options.user || null;
      this.userFeatureCache = { loadedAt: 0, features: null };
    }

    this.persistSummary();
    if (previousShowOnlineStatus !== this.shouldShowOnlineStatus()) {
      this.applyOwnOnlinePresence();
    }
    return this.getInfo();
  }

  shouldAutoSyncSessionLabel(nextName = null, previousPhone = '') {
    if (this.metadata?.labelEditedManually) return false;
    const currentLabel = String(this.metadata?.label || '').trim();
    if (!currentLabel) return true;
    if (currentLabel === this.sessionId || /^session_[a-z0-9_]+$/i.test(currentLabel)) return true;

    const currentDigits = normalizePhoneDigits(currentLabel);
    const ownDigits = normalizePhoneDigits(this.phoneNumber);
    const previousDigits = normalizePhoneDigits(previousPhone);
    if (currentDigits && ownDigits && currentDigits === ownDigits) return true;
    if (currentDigits && previousDigits && currentDigits === previousDigits) return true;

    const knownAutoNames = [
      this.name,
      this.metadata?.name,
      nextName,
    ]
      .map((value) => sanitizeSessionIdentityName(value, this.sessionId))
      .filter(Boolean);
    return knownAutoNames.includes(currentLabel);
  }

  syncSessionIdentityLabel(name, { persist = true, previousPhone = '' } = {}) {
    const nextName = sanitizeSessionIdentityName(name, this.sessionId);
    if (nextName) {
      this.name = nextName;
    }

    const nextMetadata = { ...(this.metadata || {}) };
    if (nextName) {
      nextMetadata.name = nextName;
      if (this.shouldAutoSyncSessionLabel(nextName, previousPhone)) {
        nextMetadata.label = nextName;
      }
    } else if (this.phoneNumber && this.shouldAutoSyncSessionLabel('', previousPhone)) {
      nextMetadata.label = this.phoneNumber;
    }
    this.metadata = nextMetadata;

    if (persist) {
      this.persistSummary();
    }
    return nextName;
  }

  getProjectedAccountDataTables() {
    try {
      return this.stmt(`
        SELECT name
        FROM sqlite_master
        WHERE type = 'table'
          AND (name = 'ingest_events' OR name LIKE 'proj\\_%' ESCAPE '\\')
        ORDER BY CASE WHEN name = 'ingest_events' THEN 0 ELSE 1 END, name
      `).all()
        .map((row) => String(row?.name || '').trim())
        .filter(Boolean);
    } catch {
      return [];
    }
  }

  resetConfirmedAccountData(previousPhone, nextPhone, user = null) {
    const oldPhone = normalizePhoneDigits(previousPhone);
    const newPhone = normalizePhoneDigits(nextPhone);
    if (!oldPhone || !newPhone || oldPhone === newPhone) return null;

    const tables = this.getProjectedAccountDataTables();
    const quotedTables = tables
      .filter((name) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(name))
      .map((name) => `"${name}"`);
    if (!quotedTables.length) return null;

    this.closeProjectionReadCache();
    const resetAt = Date.now();
    const resetInfo = {
      previousPhone: oldPhone,
      newPhone,
      previousName: this.name || null,
      newName: sanitizeSessionIdentityName(user?.name, this.sessionId) || null,
      resetAt,
      tables,
    };

    const tx = this.db.transaction(() => {
      for (const tableName of quotedTables) {
        this.stmt(`DELETE FROM ${tableName}`).run();
      }
      try {
        this.stmt(`
          DELETE FROM sqlite_sequence
          WHERE name IN (${tables.map(() => '?').join(',')})
        `).run(...tables);
      } catch {}
      this.setMeta('accountReset', resetInfo);
      this.setMeta('accountPhoneNumber', newPhone);
      this.deleteMeta('pendingReloginPhone');
      this.deleteMeta('pendingReloginAt');
    });
    tx();

    this.closeProjectionReadCache();
    this.appendRawEvent('session.account_changed', resetInfo);
    this.purgeSessionRelatedLogs();
    this.pruneProjectedRawEvents(SESSION_INGEST_RETENTION_MAX_ROWS);
    this.compactSessionDatabase({ vacuum: true });
    return resetInfo;
  }

  applySocketUser(user) {
    const previousPhone = normalizePhoneDigits(this.getMeta('pendingReloginPhone', null) || this.phoneNumber);
    const decoded = jidDecode(user?.id || '');
    const nextPhone = normalizePhoneDigits(decoded?.user || '') || previousPhone;
    const accountReset = this.resetConfirmedAccountData(previousPhone, nextPhone, user);
    this.phoneNumber = nextPhone || this.phoneNumber;
    this.syncSessionIdentityLabel(user?.name, { previousPhone });
    if (!accountReset && nextPhone) {
      this.setMeta('accountPhoneNumber', nextPhone);
    }
    this.deleteMeta('pendingReloginPhone');
    this.deleteMeta('pendingReloginAt');
    return accountReset;
  }

  resetAuthState() {
    try {
      if (this.socket && typeof this.socket.end === 'function') {
        this.socket.end(new Error('Resetting auth state'));
      } else if (this.socket?.ws?.close) {
        this.socket.ws.close();
      }
    } catch {}

    this.socket = null;

    try {
      fs.rmSync(this.authDir, { recursive: true, force: true });
    } catch {}
    fs.mkdirSync(this.authDir, { recursive: true });

    this.isConnected = false;
    this.connectionStatus = 'disconnected';
    this.connectionStartedAt = null;
    this.clearQr();
    this.persistSummary();
  }

  clearQr() {
    this.qrCode = null;
    this.qrUpdatedAt = null;
  }

  isConnectingStale(now = Date.now(), staleMs = SESSION_CONNECT_STALE_MS) {
    if (this.isConnected || this.connectionStatus !== 'connecting') return false;
    if (this.connectPromise) return false;
    const startedAt = Number(this.connectionStartedAt || 0) || 0;
    if (!startedAt) return true;
    const ageMs = Number(now || Date.now()) - startedAt;
    return ageMs >= Math.max(Number(staleMs || SESSION_CONNECT_STALE_MS) || SESSION_CONNECT_STALE_MS, 1000);
  }

  recoverStaleConnecting(reason = 'stale_connecting') {
    if (!this.isConnectingStale()) return false;
    const socket = this.socket;
    this.appendRawEvent('connection.stale_connecting.recovered', {
      reason,
      connectionStartedAt: this.connectionStartedAt || null,
      staleMs: this.connectionStartedAt ? Date.now() - this.connectionStartedAt : null,
    });
    if (socket) {
      this.ignoredSockets.add(socket);
      try {
        if (typeof socket.end === 'function') {
          socket.end(new Error('Restarting stale connecting session'));
        } else if (socket?.ws?.close) {
          socket.ws.close();
        }
      } catch {}
    }
    this.socket = null;
    this.isConnected = false;
    this.connectionStatus = 'disconnected';
    this.connectionStartedAt = null;
    this.clearQr();
    this.releaseConnectionLock();
    this.persistSummary();
    wsManager.emitConnectionStatus(this.sessionId, 'disconnected', { reason });
    return true;
  }

  nextReconnectDelay(fallbackDelayMs = SESSION_RECONNECT_BASE_MS) {
    const fallback = Math.max(Number(fallbackDelayMs || SESSION_RECONNECT_BASE_MS) || SESSION_RECONNECT_BASE_MS, 250);
    const attempt = Math.max(Number(this.reconnectAttempt || 0) || 0, 0);
    this.reconnectAttempt = attempt + 1;
    const multiplier = 2 ** Math.min(attempt, 6);
    const baseDelay = Math.min(Math.max(fallback * multiplier, fallback), SESSION_RECONNECT_MAX_MS);
    const jitter = SESSION_RECONNECT_JITTER_MS > 0 ? randomInt(0, SESSION_RECONNECT_JITTER_MS) : 0;
    return Math.min(baseDelay + jitter, SESSION_RECONNECT_MAX_MS);
  }

  scheduleReconnect(delayMs = 250) {
    if (this.disposed) return; // deleted sessions must never re-dial WhatsApp
    if (this.reconnectTimer) return;
    const waitMs = Math.max(Number(delayMs || 250) || 250, 100);
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connect().catch((error) => {
        this.appendRawEvent('connection.reconnect.error', { message: error?.message || String(error) });
        if (!this.shouldAutoReconnect()) return;
        this.connectionStatus = 'connecting';
        this.connectionStartedAt = Date.now();
        this.isConnected = false;
        this.persistSummary();
        wsManager.emitConnectionStatus(this.sessionId, 'connecting', { retry: true });
        this.scheduleReconnect(this.nextReconnectDelay());
      });
    }, waitMs);
    if (typeof this.reconnectTimer.unref === 'function') {
      this.reconnectTimer.unref();
    }
  }

  async handleConnectionUpdate(update, sourceSocket = null) {
    if (this.disposed) return; // late async close events after delete/logout
    if (sourceSocket && this.ignoredSockets.has(sourceSocket)) return;
    if (this.connectionBlockedByReplacement) return;
    this.appendRawEvent('connection.update', update);

    // Track fresh QR-scan logins: the follow-up 515 restart and the first
    // logins race the server-side companion registration commit.
    if (update.isNewLogin) {
      this.lastNewLoginAt = Date.now();
    }

    if (update.qr) {
      this.reconnectAttempt = 0;
      this.halfRegisteredCloseCount = 0;
      this.connectionStatus = 'qr_ready';
      this.connectionStartedAt = null;
      this.isConnected = false;
      this.qrSequence += 1;
      this.qrUpdatedAt = Date.now();
      this.qrCode = await QRCode.toDataURL(update.qr);
      const pendingReloginPhone = normalizePhoneDigits(this.phoneNumber);
      if (pendingReloginPhone) {
        this.setMeta('pendingReloginPhone', pendingReloginPhone);
        this.setMeta('pendingReloginAt', Date.now());
      }
      this.persistSummary();
      wsManager.emitQRCode(this.sessionId, this.qrCode, {
        qrSequence: this.qrSequence,
        qrUpdatedAt: this.qrUpdatedAt,
      });
      wsManager.emitConnectionStatus(this.sessionId, 'qr_ready');
      return;
    }

    if (update.connection === 'connecting') {
      // Baileys emits an initial "connecting" update on process.nextTick after
      // socket setup; in fast reconnects that can arrive after "open". Do not
      // let that stale ordering downgrade an authenticated open session.
      if (this.isConnected) {
        this.persistSummary();
        return;
      }
      this.connectionStatus = 'connecting';
      this.connectionStartedAt = this.connectionStartedAt || Date.now();
      this.isConnected = false;
      this.persistSummary();
      wsManager.emitConnectionStatus(this.sessionId, 'connecting');
      return;
    }

    if (update.connection === 'open') {
      this.reconnectAttempt = 0;
      this.halfRegisteredCloseCount = 0;
      this.ensureFirstConnectedAt();
      this.manualDisconnectRequested = false;
      this.connectionStatus = 'connected';
      this.connectionStartedAt = null;
      this.isConnected = true;
      this.connectionBlockedByReplacement = false;
      this.writeConnectionLock();
      this.lastOwnPresenceSent = this.shouldShowOnlineStatus() ? 'available' : 'unavailable';
      this.clearQr();
      let accountReset = null;
      if (this.socket?.user) {
        accountReset = this.applySocketUser(this.socket.user);
      } else {
        this.persistSummary();
      }
      if (accountReset) {
        wsManager.emitToSession(this.sessionId, 'number.changed', {
          prevPhone: accountReset.previousPhone,
          newPhone: accountReset.newPhone,
          previousPhone: accountReset.previousPhone,
          phoneNumber: accountReset.newPhone,
          name: this.name || null,
          accountReset: true,
          resetAt: accountReset.resetAt,
        });
      }
      wsManager.emitConnectionStatus(this.sessionId, 'connected', {
        phoneNumber: this.phoneNumber,
        name: this.name,
        accountReset: !!accountReset,
        previousPhone: accountReset?.previousPhone || null,
      });
      this.scheduleParticipatingResourceSync('connect');
      this.scheduleInitialHistoryBackfill();
      // Eco/identity: reconcile LID⇄PN pairs learned while offline as soon as
      // the socket is open (cheap, chunked, at most once per 15 minutes).
      setTimeout(() => {
        try {
          this.runLidMappingBackfill();
        } catch {}
      }, 4000).unref?.();
      return;
    }

    if (update.connection === 'close') {
      const code = update?.lastDisconnect?.error?.output?.statusCode;
      const loggedOut = code === DisconnectReason.loggedOut;
      const restartRequired = code === DisconnectReason.restartRequired;
      const connectionReplaced = code === DisconnectReason.connectionReplaced;
      const manualDisconnect = this.manualDisconnectRequested;
      const shouldReconnect = !loggedOut && !connectionReplaced && !manualDisconnect && this.shouldAutoReconnect();
      this.manualDisconnectRequested = false;
      const closingSocket = sourceSocket || this.socket;
      this.socket = null;
      this.isConnected = false;
      if (this.initialHistoryBackfillTimer) {
        clearTimeout(this.initialHistoryBackfillTimer);
        this.initialHistoryBackfillTimer = null;
      }
      if (this.participatingSyncTimer) {
        clearTimeout(this.participatingSyncTimer);
        this.participatingSyncTimer = null;
      }
      this.clearQr();
      if (loggedOut) {
        this.reconnectAttempt = 0;
        this.connectionStatus = 'logged_out';
        this.connectionStartedAt = null;
        this.releaseConnectionLock();
        this.persistSummary();
        wsManager.emitLoggedOut(this.sessionId);
      } else if (connectionReplaced) {
        this.reconnectAttempt = 0;
        this.connectionStatus = 'conflict';
        this.connectionStartedAt = null;
        this.connectionBlockedByReplacement = true;
        this.releaseConnectionLock();
        if (sourceSocket) this.ignoredSockets.add(sourceSocket);
        try {
          if (closingSocket && typeof closingSocket.end === 'function') {
            closingSocket.end(new Error('Connection replaced elsewhere'));
          } else if (closingSocket?.ws?.close) {
            closingSocket.ws.close();
          }
        } catch {}
        this.persistSummary();
        wsManager.emitConnectionStatus(this.sessionId, 'conflict', { reason: 'connection_replaced' });
      } else if (shouldReconnect) {
        // Poisoned half-registration guard: reconnecting with creds that hold
        // `me` but `registered: false` is futile — WhatsApp's server terminates
        // each attempt with 428 connectionClosed (an endless loop). After a few
        // consecutive terminations, wipe the incomplete credentials and go back
        // to a fresh QR so the user can simply scan again.
        const halfRegisteredLoop = code === DisconnectReason.connectionClosed
          && this.isHalfRegisteredCredsState();
        if (halfRegisteredLoop) {
          this.halfRegisteredCloseCount = (Number(this.halfRegisteredCloseCount || 0) || 0) + 1;
          const retryDelayMs = halfRegisteredRetryDelayMs(this.halfRegisteredCloseCount);
          this.appendRawEvent('pairing.half_registered_retry', {
            attempt: this.halfRegisteredCloseCount,
            threshold: HALF_REGISTERED_RESET_THRESHOLD,
            nextRetryDelayMs: retryDelayMs,
          });
          if (this.halfRegisteredCloseCount >= HALF_REGISTERED_RESET_THRESHOLD) {
            this.appendRawEvent('pairing.reset_after_failed_registration', {
              attempts: this.halfRegisteredCloseCount,
              reason: 'consecutive connectionClosed (428) with half-registered creds',
            });
            this.halfRegisteredCloseCount = 0;
            this.resetAuthState();
            this.connectionStatus = 'connecting';
            this.connectionStartedAt = Date.now();
            this.writeConnectionLock();
            this.persistSummary();
            wsManager.emitToSession(this.sessionId, 'pairing.reset', {
              reason: 'incomplete_registration',
              message: 'Pairing did not complete. A new QR code is being generated — please scan it.',
              resetAt: Date.now(),
            });
            wsManager.emitConnectionStatus(this.sessionId, 'connecting', {
              pairingReset: true,
              reason: 'incomplete_registration',
            });
            this.scheduleReconnect(250);
            return;
          }
          // Patient escalating retry: the server may only need more time to
          // commit the companion registration — do not burn through the
          // threshold with sub-second retries.
          this.connectionStatus = 'connecting';
          this.connectionStartedAt = Date.now();
          this.writeConnectionLock();
          this.persistSummary();
          wsManager.emitConnectionStatus(this.sessionId, 'connecting', {
            halfRegisteredRetry: true,
            attempt: this.halfRegisteredCloseCount,
          });
          this.scheduleReconnect(retryDelayMs);
          return;
        }
        this.connectionStatus = 'connecting';
        this.connectionStartedAt = Date.now();
        this.writeConnectionLock();
        this.persistSummary();
        wsManager.emitConnectionStatus(this.sessionId, 'connecting', { restartRequired });
        // After a fresh QR-scan login, WhatsApp needs a moment to commit the
        // companion registration server-side; reconnecting within 150ms races
        // it and yields an immediate 428. Be patient after new logins only.
        const recentNewLogin = Number(this.lastNewLoginAt || 0) > 0
          && (Date.now() - Number(this.lastNewLoginAt)) < 120000;
        this.scheduleReconnect(
          restartRequired
            ? (recentNewLogin ? SESSION_POST_LOGIN_RESTART_DELAY_MS : 150)
            : this.nextReconnectDelay(),
        );
      } else {
        this.halfRegisteredCloseCount = 0;
        this.connectionStatus = 'disconnected';
        this.connectionStartedAt = null;
        this.releaseConnectionLock();
        this.persistSummary();
        wsManager.emitConnectionStatus(this.sessionId, this.connectionStatus);
      }
    }
  }

  async attachSocketObservers(socket, saveCreds) {
    socket.ev.on('creds.update', async (update) => {
      // Every async socket handler must be exception-safe: an unhandled
      // rejection crashes the whole process on Node >= 15 (no global
      // unhandledRejection net), taking down every live session with it.
      try {
        this.appendRawEvent('creds.update', update);
        await this.dispatchAutomationEvent('creds.update', update);
        await saveCreds();
      } catch (error) {
        try { this.appendRawEvent('creds.update.error', { message: error?.message || String(error) }); } catch {}
      }
    });

    socket.ev.on('connection.update', async (update) => {
      try {
        await this.handleConnectionUpdate(update || {}, socket);
        if (!isPresenceOnlyConnectionUpdate(update || {})) {
          this.emitWebhookEvent('connection.update', update || {}, 'connection.update');
          await this.dispatchAutomationEvent('connection.update', update || {});
        }
      } catch (error) {
        this.appendRawEvent('connection.update.error', { message: error.message });
      }
    });

    [
      'call',
      'messaging-history.set',
      'lid-mapping.update',
      'contacts.upsert',
      'contacts.update',
      'chats.upsert',
      'chats.update',
      'chats.delete',
      'messages.delete',
      'messages.media-update',
      'message-receipt.update',
      'groups.upsert',
      'presence.update',
      'messages.reaction',
      'messages.update',
      'groups.update',
      'group-participants.update',
      'group.join-request',
      'blocklist.set',
      'blocklist.update',
      'labels.edit',
      'labels.association',
      'newsletter.reaction',
      'newsletter.view',
      'newsletter-participants.update',
      'newsletter-settings.update',
    ].forEach((eventName) => {
      socket.ev.on(eventName, async (payload) => {
        try {
        const eventId = this.appendRawEvent(eventName, payload);
        const editedUpdateIds = eventName === 'messages.update'
          ? [...new Set((Array.isArray(payload) ? payload : [payload])
            .filter((item) => this.isProjectedMessageEditUpdate(item?.update && typeof item.update === 'object' ? item.update : item))
            .map((item) => trimAutomationText(item?.key?.id || item?.id))
            .filter(Boolean))]
          : [];
        this.projectRawEvent(eventName, payload, eventId);
        await this.dispatchAutomationEvent(eventName, payload);
        if (eventName === 'messaging-history.set') {
          const historySummary = {
            sessionId: this.sessionId,
            chatsCount: Array.isArray(payload?.chats) ? payload.chats.length : 0,
            contactsCount: Array.isArray(payload?.contacts) ? payload.contacts.length : 0,
            messagesCount: Array.isArray(payload?.messages) ? payload.messages.length : 0,
            isLatest: !!payload?.isLatest,
            progress: payload?.progress ?? null,
            syncType: payload?.syncType ?? null,
            peerDataRequestSessionId: payload?.peerDataRequestSessionId || null,
          };
          wsManager.emitToSession(this.sessionId, 'history.sync', historySummary);
          this.emitWebhookEvent('history.sync', historySummary, eventName);
          return;
        }
        if (eventName === 'call') {
          wsManager.emitToSession(this.sessionId, 'call', { call: payload });
          this.emitWebhookEvent('call', payload, eventName);
          return;
        }
        if (eventName === 'presence.update') {
          this.emitPresenceUpdate(payload || {});
          this.emitWebhookEvent('presence.update', payload, eventName);
          return;
        }
        // Forward chat/contact/group lifecycle events to dashboard sockets so
        // the UI refreshes live instead of relying on polling.
        if (['chats.upsert', 'chats.update', 'chats.delete'].includes(eventName)) {
          wsManager.emitToSession(this.sessionId, eventName, { chats: payload });
        }
        if (['contacts.upsert', 'contacts.update'].includes(eventName)) {
          wsManager.emitToSession(this.sessionId, eventName, { contacts: payload });
        }
        if (eventName === 'group-participants.update') {
          wsManager.emitToSession(this.sessionId, 'group.participants', { update: payload });
        }
        if (['groups.upsert', 'groups.update', 'group.join-request'].includes(eventName)) {
          wsManager.emitToSession(this.sessionId, 'groups.update', { update: payload });
          this.emitWebhookEvent('group.update', payload, eventName);
          return;
        }
        if (['messages.update', 'messages.reaction'].includes(eventName)) {
          if (eventName === 'messages.update') {
            const messages = editedUpdateIds.length
              ? readModel.getMessagesByIds({ sessionId: this.sessionId, messageIds: editedUpdateIds })
              : [];
            wsManager.emitToSession(this.sessionId, 'message.update', { update: payload, messages });
          }
          this.emitWebhookEvent('message.update', payload, eventName);
        }
        } catch (error) {
          try { this.appendRawEvent(`${eventName}.handler.error`, { message: error?.message || String(error) }); } catch {}
        }
      });
    });

    socket.ev.on('messages.upsert', (payload) => {
      const eventId = this.appendRawEvent('messages.upsert', payload);
      // Eco-mode activity signal: inbound traffic keeps a session "hot" so
      // the idle pruner does not hibernate a busy conversation mid-flight.
      this.lastInboundAt = Date.now();
      try {
        const messageIds = (payload?.messages || []).map((message) => message?.key?.id).filter(Boolean);
        const projectedFromPayload = this.normalizeProjectedMessagesFromPayload(payload?.messages || [], Date.now());
        this.projectRawEvent('messages.upsert', payload, eventId, { normalizedMessages: projectedFromPayload });
        const pollUpdatePayload = this.buildPollUpdatesFromMessages(payload?.messages || [], Date.now());
        if (pollUpdatePayload.length) {
          wsManager.emitToSession(this.sessionId, 'message.update', { update: pollUpdatePayload });
          this.emitWebhookEvent('message.update', pollUpdatePayload, 'messages.update');
        }
        const normalized = readModel.getMessagesByIds({
          sessionId: this.sessionId,
          messageIds,
        });
        let emittedMessages = (normalized.length ? normalized : projectedFromPayload)
          .filter((message) => !['poll_vote', 'reaction', 'protocol'].includes(String(message?.type || '')));
        emittedMessages = this.filterDuplicateContactNumberChangeMessages(emittedMessages);
        // Drop message ids already dispatched to automation (reconnect/history
        // replay re-emits) so flows never run twice for the same message.
        const automationMessages = this.filterAlreadyDispatchedAutomationMessages(emittedMessages);
        if (automationMessages.length) {
          this.dispatchAutomationEvent('messages.upsert', { ...payload, messages: automationMessages }).catch((error) => {
            this.appendRawEvent('messages.upsert.automation.error', { message: error?.message || String(error) });
          });
        }
        for (const message of emittedMessages) {
          wsManager.emitToSession(this.sessionId, message.fromMe ? 'message.sent' : 'message', { message });
          this.emitWebhookEvent(message.fromMe ? 'message.sent' : 'message', { message }, 'messages.upsert');
          const numberChange = extractContactNumberChangeFromMessage(message);
          if (numberChange) {
            wsManager.emitToSession(this.sessionId, 'contact.number_changed', numberChange);
            this.emitWebhookEvent('contact.number_changed', numberChange, 'messages.upsert');
          }
        }
      } catch (error) {
        this.appendRawEvent('messages.upsert.emit.error', { message: error?.message || String(error) });
      }
    });
  }

  async connect(options = {}) {
    if (this.disposed) {
      // A disposed runtime (session deleted / purged) must never dial again.
      // This also stops the resurrect-by-stale-tab path cold.
      const error = new Error('Session was deleted; create it again to reconnect');
      try { wsManager.emitConnectionStatus(this.sessionId, 'deleted', { reason: 'disposed' }); } catch {}
      throw error;
    }
    if (this.connectPromise) return this.connectPromise;
    if (this.socket && this.isConnected) return this.getInfo();
    if (this.connectionStatus === 'conflict' && !options.force) {
      throw new Error('Session connection was replaced elsewhere; reconnect explicitly to take over this session');
    }
    if (options.force) {
      this.connectionBlockedByReplacement = false;
    }
    this.acquireConnectionLock({ force: !!options.force });

    this.connectPromise = (async () => {
      if (this.connectionStatus === 'logged_out') {
        this.resetAuthState();
      } else if (this.socket && !this.isConnected) {
        const replacedSocket = this.socket;
        // Guard against socket-replacement churn: a young, still-connecting
        // socket is healthy. Racing connect() calls (keepalive sweep, API
        // retry, scheduled reconnect) must not each tear the live socket down
        // and redial WhatsApp — the extra dial during pairing makes the server
        // terminate the stream. Only take over when stale or explicitly forced.
        const socketIsHealthyConnecting = this.connectionStatus === 'connecting'
          && (typeof this.isConnectingStale !== 'function' || !this.isConnectingStale());
        if (!options.force && this.socket === replacedSocket && socketIsHealthyConnecting) {
          return this.getInfo();
        }
        this.ignoredSockets.add(replacedSocket);
        try {
          if (typeof replacedSocket.end === 'function') {
            replacedSocket.end(new Error('Restarting session connection'));
          } else if (replacedSocket?.ws?.close) {
            replacedSocket.ws.close();
          }
        } catch {}
        if (this.socket === replacedSocket) {
          this.socket = null;
        }
      }

      this.connectionStatus = 'connecting';
      this.connectionStartedAt = Date.now();
      // A fresh explicit connect clears any stale manual-disconnect marker
      // (e.g. disconnect() called when no live socket existed, so the close
      // handler never ran to consume it). Without this, a stale flag would
      // suppress auto-reconnect after a later genuine network drop.
      this.manualDisconnectRequested = false;
      this.writeConnectionLock();
      this.persistSummary();
      wsManager.emitConnectionStatus(this.sessionId, 'connecting');

      const { state, saveCreds } = await useMultiFileAuthState(this.authDir);
      const version = await getCachedBaileysVersion();
      // dispose()/deleteSession() may complete while the two awaits above are
      // in flight. Without this re-check the IIFE would dial WhatsApp on a
      // runtime that is no longer registered, leaving an unreachable zombie
      // socket that nobody ever closes (and re-creating the auth directory
      // that deleteSession just removed).
      if (this.disposed) {
        throw new Error('Session was deleted during connect; aborting dial');
      }
      // A new, unpaired device must complete the QR/link handshake before
      // requesting history. Baileys rc14 closes a fresh full-history socket
      // before emitting `qr`; retain full-history sync for authenticated
      // reconnects only.
      const shouldSyncFullHistory = this.hasStoredAuth() && this.shouldRequestFullHistorySync();
      const browser = this.getBaileysBrowserConfig(shouldSyncFullHistory);

      const socket = makeWASocket({
        // Cache deserialized signal sessions in memory; useMultiFileAuthState
        // reads every key from disk otherwise (Baileys documented pattern).
        auth: {
          creds: state.creds,
          keys: makeCacheableSignalKeyStore(state.keys, pino({ level: 'silent' })),
        },
        // Omit version entirely when the WAWeb version fetch failed (offline
        // server): passing `undefined` here would override Baileys' built-in
        // default version and crash registration (`version.join`).
        ...(version ? { version } : {}),
        ...(browser ? { browser } : {}),
        printQRInTerminal: false,
        logger: pino({ level: 'silent' }),
        connectTimeoutMs: BAILEYS_CONNECT_TIMEOUT_MS,
        keepAliveIntervalMs: BAILEYS_KEEPALIVE_INTERVAL_MS,
        fireInitQueries: BAILEYS_FIRE_INIT_QUERIES,
        markOnlineOnConnect: this.shouldShowOnlineStatus(),
        syncFullHistory: shouldSyncFullHistory,
        shouldSyncHistoryMessage: (historyMsg) => this.shouldProcessHistorySyncNotification(historyMsg),
        getMessage: async (key) => readModel.getRawMessageForSocket({ sessionId: this.sessionId, key }),
      });

      // Final disposed re-check: if deleteSession() raced the socket creation,
      // end the freshly created socket immediately instead of leaking a live
      // WhatsApp connection nobody owns.
      if (this.disposed) {
        try {
          if (typeof socket.end === 'function') socket.end(new Error('Session deleted during connect'));
          else if (socket?.ws?.close) socket.ws.close();
        } catch {}
        throw new Error('Session was deleted during connect; aborting dial');
      }

      this.socket = socket;
      await this.attachSocketObservers(socket, saveCreds);
      return this.getInfo();
    })().finally(() => {
      this.connectPromise = null;
    });

    return this.connectPromise;
  }

  async requestPairingCode(phoneNumber) {
    await this.connect();

    const socket = this.socket;
    if (!socket || typeof socket.requestPairingCode !== 'function') {
      throw new Error('Pairing code is not available for this session');
    }

    if (!this.isConnected) {
      if (typeof socket.waitForSocketOpen === 'function') {
        await socket.waitForSocketOpen();
        await sleep(250);
      } else if (typeof socket.waitForConnectionUpdate === 'function') {
        await socket.waitForConnectionUpdate(async (update = {}) => update.connection === 'open', 20000);
      }
    }

    if (socket !== this.socket || typeof this.socket?.requestPairingCode !== 'function') {
      throw new Error('Session restarted while preparing pairing code');
    }

    return this.socket.requestPairingCode(phoneNumber);
  }

  async ensureConnectedForAutomation(options = {}) {
    const timeoutMs = Math.max(Number(options.timeoutMs || 30000) || 30000, 1000);
    if (this.socket && this.isConnected) return this.getInfo();
    if (this.connectionStatus === 'logged_out') {
      throw new Error('Session is logged out');
    }
    if (this.connectionStatus === 'conflict') {
      throw new Error('Session connection was replaced elsewhere; stop the other connection or reconnect this session');
    }
    if (!this.hasStoredAuth()) {
      throw new Error('Session is not authenticated');
    }

    await this.connect();

    const socket = this.socket;
    if (!socket) {
      throw new Error('Session socket is unavailable');
    }
    if (this.isConnected) {
      return this.getInfo();
    }

    if (typeof socket.waitForSocketOpen === 'function') {
      await socket.waitForSocketOpen();
      await sleep(250);
    } else if (typeof socket.waitForConnectionUpdate === 'function') {
      await socket.waitForConnectionUpdate(async (update = {}) => update.connection === 'open', timeoutMs);
    } else {
      const startedAt = Date.now();
      while (!this.isConnected && this.socket === socket && (Date.now() - startedAt) < timeoutMs) {
        await sleep(250);
      }
    }

    if (socket !== this.socket) {
      return this.ensureConnectedForAutomation({ timeoutMs });
    }
    if (!this.socket || !this.isConnected) {
      throw new Error('Session did not reconnect in time');
    }
    return this.getInfo();
  }

  assertConnected() {
    if (!this.socket || !this.isConnected) {
      throw new Error('Session not connected');
    }
    return this.socket;
  }

  isSendSafetyDisabled() {
    return isSendRateLimitDisabled(globalDb.getDb());
  }

  describeOutgoingContent(content) {
    if (!content || typeof content !== 'object') return 'text';
    if (content.image) return 'image';
    if (content.video) return content.gifPlayback ? 'gif' : 'video';
    if (content.audio) return content.ptt ? 'voice' : 'audio';
    if (content.document) return 'document';
    if (content.sticker) return 'sticker';
    if (content.location) return 'location';
    if (content.contacts) return 'contact';
    if (content.poll) return 'poll';
    if (content.forward) return 'forward';
    if (content.react) return 'reaction';
    if (content.delete) return 'delete';
    if (content.edit) return 'edit';
    if (content.disappearingMessagesInChat !== undefined) return 'disappearing';
    if (content.relay) return 'relay';
    if (content.eventResponse) return 'event_response';
    return 'text';
  }

  pruneSendHistory(now = Date.now()) {
    this.sendHistory = this.sendHistory.filter((ts) => now - ts < 10 * 60 * 1000);
    for (const [chatId, history] of this.chatSendHistory.entries()) {
      const next = history.filter((ts) => now - ts < 60 * 1000);
      if (next.length) this.chatSendHistory.set(chatId, next);
      else this.chatSendHistory.delete(chatId);
    }
  }

  async applySendSafety(chatId, contentType, options = {}) {
    if (this.isSendSafetyDisabled()) return;

    const now = Date.now();
    if (String(this.connectionStatus || '') === 'logged_out') {
      throw new Error('Session is logged out — outbound blocked.');
    }
    if (this.sendCooldownUntil && now < this.sendCooldownUntil) {
      const waitSeconds = Math.ceil((this.sendCooldownUntil - now) / 1000);
      throw new Error(`Outbound temporarily paused by the safety circuit breaker (recent failures). Retry in ~${waitSeconds}s.`);
    }
    this.pruneSendHistory(now);

    const sessionMinuteCount = this.sendHistory.filter((ts) => now - ts < 60 * 1000).length;
    const sessionTenMinuteCount = this.sendHistory.length;
    const chatMinuteCount = (this.chatSendHistory.get(chatId) || []).length;

    if (sessionMinuteCount >= SEND_SAFETY.sessionPerMinute || sessionTenMinuteCount >= SEND_SAFETY.sessionPerTenMinutes) {
      throw new Error('Outbound safety limit reached. Please wait before sending more messages.');
    }
    if (chatMinuteCount >= SEND_SAFETY.chatPerMinute) {
      throw new Error('This chat is sending too quickly. Please wait a moment and try again.');
    }

    // Daily + warmup budget: the strongest protection against WhatsApp bans.
    this.rollSendDailyWindow(now);
    const dailyLimit = this.currentDailySendLimit();
    if (this.sendDailyCount >= dailyLimit) {
      throw new Error(`Daily send limit reached (${dailyLimit}). This protects the account from WhatsApp bans; the budget resets tomorrow (UTC).`);
    }

    const explicitGapMs = Number(
      options.sendWaitMs
      ?? options.sendGapMs
      ?? (options.sendWaitSeconds != null ? Number(options.sendWaitSeconds) * 1000 : undefined)
    );
    let requiredGapMs = Number.isFinite(explicitGapMs) && explicitGapMs > 0
      ? Math.min(Math.round(explicitGapMs), 10 * 60 * 1000)
      : randomInt(SEND_SAFETY.minGapMs, SEND_SAFETY.maxGapMs);
    if (this.lastSendChatId && this.lastSendChatId === chatId) {
      requiredGapMs += SEND_SAFETY.sameChatExtraMs;
    }
    if (['image', 'video', 'gif', 'audio', 'voice', 'document', 'sticker', 'poll', 'contact'].includes(contentType)) {
      requiredGapMs += SEND_SAFETY.mediaExtraMs;
    }

    let delayMs = 0;
    if (this.lastSendAt && requiredGapMs > 0) {
      delayMs = Math.max(requiredGapMs - (now - this.lastSendAt), 0);
    }

    if (delayMs > 0) {
      if (typeof options.onDelayStart === 'function') options.onDelayStart({ delayMs, contentType, chatId });
      await sleep(delayMs);
    }
    return delayMs;
  }

  sendQueuedDelayPresence(chatId, contentType, options = {}) {
    const normalizedChatId = normalizeJid(chatId);
    if (!normalizedChatId || !this.socket || !this.isConnected || typeof this.socket.sendPresenceUpdate !== 'function') {
      return null;
    }
    const normalizedType = String(contentType || '').toLowerCase();
    if (['reaction', 'delete', 'edit', 'disappearing', 'relay', 'event_response'].includes(normalizedType)) {
      return null;
    }
    const presence = normalizeAutomationPresenceAction(options.presence || (['audio', 'voice'].includes(normalizedType) ? 'recording' : 'composing'));
    if (!['composing', 'recording'].includes(presence)) return null;
    let stopped = false;
    const send = () => {
      if (stopped || !this.socket || !this.isConnected || typeof this.socket.sendPresenceUpdate !== 'function') return;
      this.socket.sendPresenceUpdate(presence, normalizedChatId).catch(() => {});
    };
    if (!options.skipInitial) send();
    const refreshMs = Math.max(Number(options.refreshMs || 8000) || 8000, 2000);
    const timer = setInterval(send, refreshMs);
    return async () => {
      stopped = true;
      clearInterval(timer);
      if (options.pauseOnStop === false) return;
      if (!this.socket || !this.isConnected || typeof this.socket.sendPresenceUpdate !== 'function') return;
      try { await this.socket.sendPresenceUpdate('paused', normalizedChatId); } catch {}
    };
  }

  startAutomationPresenceHold(runId, chatId, presenceAction, options = {}) {
    const normalizedRunId = trimAutomationText(runId);
    const presence = normalizeAutomationPresenceAction(presenceAction);
    if (!normalizedRunId || !['composing', 'recording'].includes(presence)) return null;
    const stopPresence = this.sendQueuedDelayPresence(chatId, presence === 'recording' ? 'audio' : 'text', {
      presence,
      skipInitial: !!options.skipInitial,
      pauseOnStop: options.pauseOnStop,
    });
    if (typeof stopPresence !== 'function') return null;
    const stops = this.automationPresenceHoldStops.get(normalizedRunId) || [];
    stops.push(stopPresence);
    this.automationPresenceHoldStops.set(normalizedRunId, stops);
    return stopPresence;
  }

  async stopAutomationPresenceHolds(runId) {
    const normalizedRunId = trimAutomationText(runId);
    if (!normalizedRunId) return;
    const stops = this.automationPresenceHoldStops.get(normalizedRunId) || [];
    this.automationPresenceHoldStops.delete(normalizedRunId);
    for (const stopPresence of stops) {
      if (typeof stopPresence === 'function') {
        try { await stopPresence(); } catch {}
      }
    }
  }

  recordSend(chatId) {
    const now = Date.now();
    this.lastSendAt = now;
    this.lastSendChatId = chatId;
    this.sendHistory.push(now);
    const chatHistory = this.chatSendHistory.get(chatId) || [];
    chatHistory.push(now);
    this.chatSendHistory.set(chatId, chatHistory);
    this.sendFailureStreak = 0;
    this.rollSendDailyWindow(now);
    this.sendDailyCount += 1;
    this.pruneSendHistory(now);
  }

  rollSendDailyWindow(now = Date.now()) {
    const dayStart = new Date(now);
    dayStart.setUTCHours(0, 0, 0, 0);
    const windowStart = dayStart.getTime();
    if (this.sendDailyWindowStart !== windowStart) {
      this.sendDailyWindowStart = windowStart;
      this.sendDailyCount = 0;
    }
  }

  ensureFirstConnectedAt() {
    if (this.firstConnectedAt) return this.firstConnectedAt;
    try {
      const stored = this.getMeta?.('warmup_first_connected_at');
      const value = Number(stored) || 0;
      if (value > 0) {
        this.firstConnectedAt = value;
        return value;
      }
    } catch {}
    this.firstConnectedAt = Date.now();
    try { this.setMeta?.('warmup_first_connected_at', this.firstConnectedAt); } catch {}
    return this.firstConnectedAt;
  }

  currentDailySendLimit() {
    if (this.isSendSafetyDisabled()) return Infinity;
    const firstConnectedAt = this.firstConnectedAt || this.ensureFirstConnectedAt();
    const ageMs = Date.now() - firstConnectedAt;
    // Warmup ramp: freshly paired accounts are the highest ban-risk window.
    if (ageMs < 60 * 60 * 1000) return SEND_SAFETY.warmupFirstHourMessages;
    if (ageMs < 24 * 60 * 60 * 1000) return SEND_SAFETY.warmupFirstDayMessages;
    return SEND_SAFETY.dailyLimit;
  }

  recordSendFailure() {
    const now = Date.now();
    if (now - this.sendFailureWindowStart > SEND_SAFETY.failureWindowMs) {
      this.sendFailureWindowStart = now;
      this.sendFailureStreak = 0;
    }
    this.sendFailureStreak += 1;
    if (this.sendFailureStreak >= SEND_SAFETY.failureStreakThreshold) {
      this.sendCooldownUntil = now + SEND_SAFETY.failureCooldownMs;
      this.sendFailureStreak = 0;
      console.warn(
        `[runtime:${this.sessionId}] send circuit breaker open: ${SEND_SAFETY.failureStreakThreshold} failures in window — pausing outbound for ${Math.round(SEND_SAFETY.failureCooldownMs / 60000)} min`
      );
    }
  }

  getQueueState() {
    return buildRuntimeQueueState(this);
  }

  queueSend(chatId, content, task, options = {}) {
    const normalizedChatId = normalizeJid(chatId);
    const contentType = this.describeOutgoingContent(content);
    const run = async () => {
      if (typeof options.beforeDelay === 'function') await options.beforeDelay();
      let stopDelayPresence = null;
      const waitPromise = this.applySendSafety(normalizedChatId, contentType, {
        ...options,
        onDelayStart: () => {
          stopDelayPresence = this.sendQueuedDelayPresence(normalizedChatId, contentType);
        },
      });
      await waitPromise;
      try {
        const result = await task();
        this.recordSend(normalizedChatId);
        return result;
      } catch (error) {
        this.recordSendFailure();
        throw error;
      } finally {
        if (typeof stopDelayPresence === 'function') await stopDelayPresence();
      }
    };
    const next = this.sendQueue.then(run, run);
    this.sendQueue = next.catch(() => {});
    return next;
  }

  queueConnectedSend(chatId, content, task, options = {}) {
    const normalizedChatId = normalizeJid(chatId);
    const timeoutMs = Math.max(Number(options.timeoutMs || 30000) || 30000, 1000);
    const queueOptions = {
      ...options,
      beforeDelay: () => this.ensureConnectedForAutomation({ timeoutMs }),
    };
    return this.queueSend(normalizedChatId || chatId, content, async () => {
      const socket = this.assertConnected();
      const result = await task(socket);
      try {
        this.projectAndEmitOutgoingMessage(result, normalizedChatId, content);
      } catch (error) {
        this.appendRawEvent('messages.upsert.outgoing_project.error', {
          chatId: normalizedChatId,
          message: error?.message || String(error),
        });
      }
      return result;
    }, queueOptions);
  }

  async sendTextMessage(chatId, text, options = {}) {
    const content = {
      text: String(text || ''),
      mentions: Array.isArray(options.mentions) ? options.mentions.filter(Boolean) : undefined,
    };
    return this.queueConnectedSend(chatId, content, (socket) => socket.sendMessage(normalizeJid(chatId), content, {
      quoted: options.quoted || undefined,
    }), options);
  }

  async sendMessage(chatId, content, options = {}) {
    const { sendWaitMs, sendWaitSeconds, sendGapMs, timeoutMs, ...messageOptions } = options || {};
    const queueOptions = { sendWaitMs, sendWaitSeconds, sendGapMs, timeoutMs };
    return this.queueConnectedSend(chatId, content || {}, (socket) => socket.sendMessage(normalizeJid(chatId), content || {}, messageOptions || {}), queueOptions);
  }

  async sendMessageFromContent(chatId, messageContent, options = {}) {
    const normalizedChatId = normalizeJid(chatId);
    return this.queueConnectedSend(normalizedChatId, messageContent || {}, async (socket) => {
      const generated = generateWAMessageFromContent(
        normalizedChatId,
        proto.Message.fromObject(messageContent || {}),
        {
          userJid: this.getSelfJid(),
          quoted: options.quoted || undefined,
          timestamp: options.timestamp,
          messageId: options.messageId,
          ephemeralExpiration: options.ephemeralExpiration,
        }
      );
      await socket.relayMessage(normalizedChatId, generated.message, { messageId: generated.key.id });
      return generated;
    }, options);
  }

  getStatusRecipientJids() {
    const selfJid = this.getSelfJid();
    const selfDigits = phoneDigits(selfJid);
    const contacts = readModel.getAllContactsForSession(this.sessionId) || [];
    return [...new Set(contacts
      .map((contact) => normalizeJid(contact?.jid || contact?.id || contact?.phone || contact?.pn))
      .map((jid) => jidNormalizedUser(jid))
      .filter((jid) => isDirectRecipientJid(jid))
      // Status broadcasts expect phone-number JIDs: contacts known only by
      // <lid>@lid are not valid status recipients and would fail delivery.
      .filter((jid) => !isLidUser(jid))
      .filter((jid) => jid !== selfJid && phoneDigits(jid) !== selfDigits))];
  }

  async sendStatusMessage(content, options = {}) {
    const statusJidList = this.getStatusRecipientJids();
    if (!statusJidList.length) {
      throw new Error('No eligible status recipients found for this session');
    }
    const { sendWaitMs, sendWaitSeconds, sendGapMs, timeoutMs, ...messageOptions } = options || {};
    const queueOptions = { sendWaitMs, sendWaitSeconds, sendGapMs, timeoutMs };
    return this.queueConnectedSend(STORIES_JID, content || {}, (socket) => socket.sendMessage(STORIES_JID, content || {}, {
      ...(messageOptions || {}),
      statusJidList,
    }), queueOptions);
  }

  async sendStoryText(text, options = {}) {
    const nextText = String(text || '').trim();
    if (!nextText) {
      throw new Error('text is required');
    }
    const sendOptions = {};
    const backgroundColor = String(options?.backgroundColor || '').trim();
    if (backgroundColor) {
      sendOptions.backgroundColor = backgroundColor;
    }
    return this.sendStatusMessage({ text: nextText }, sendOptions);
  }

  async sendStoryMedia(kind, media, options = {}) {
    const normalizedKind = String(kind || '').trim().toLowerCase();
    if (!['image', 'video'].includes(normalizedKind)) {
      throw new Error('Unsupported story media type');
    }
    if (!media || (Buffer.isBuffer(media) && !media.length)) {
      throw new Error(`${normalizedKind} data is required`);
    }
    const content = normalizedKind === 'image'
      ? {
        image: media,
        caption: String(options?.caption || ''),
      }
      : {
        video: media,
        caption: String(options?.caption || ''),
        mimetype: String(options?.mimetype || '').trim() || undefined,
      };
    return this.sendStatusMessage(content);
  }

  async voteInPoll(chatId, rawMessage, selectedOptions = []) {
    const pollMessage = pollCreationMessageFromRaw(rawMessage);
    const pollMessageKey = rawMessage?.key || {};
    const pollMessageSecret = rawMessage?.message?.messageContextInfo?.messageSecret || null;
    if (!pollMessage || !pollMessageKey?.id || !pollMessageSecret) {
      throw new Error('Poll message metadata is not available');
    }

    const normalizedSelected = [...new Set((Array.isArray(selectedOptions) ? selectedOptions : [])
      .map((value) => String(value || '').trim())
      .filter(Boolean))];
    const optionMap = new Map((pollMessage.options || []).map((option) => {
      const optionName = String(option?.optionName || '');
      return [optionName, sha256(Buffer.from(optionName))];
    }));
    const missing = normalizedSelected.filter((option) => !optionMap.has(option));
    if (missing.length) {
      throw new Error(`Unknown poll option: ${missing[0]}`);
    }

    const voterJid = this.getSelfJid();
    const pollCreatorJid = pollCreationAuthorJid(pollMessageKey, voterJid);
    if (!pollCreatorJid) {
      throw new Error('Poll creator identity is not available');
    }

    const selectedHashes = normalizedSelected.map((option) => optionMap.get(option));
    const votePayload = proto.Message.PollVoteMessage.encode(
      proto.Message.PollVoteMessage.create({ selectedOptions: selectedHashes })
    ).finish();
    const sign = Buffer.concat([
      Buffer.from(String(pollMessageKey.id || '')),
      Buffer.from(pollCreatorJid),
      Buffer.from(voterJid),
      Buffer.from('Poll Vote'),
      Buffer.from([1]),
    ]);
    const encKeySeed = hmacSign(pollMessageSecret, new Uint8Array(32), 'sha256');
    const encKey = hmacSign(sign, encKeySeed, 'sha256');
    const encIv = randomBytes(12);
    const aad = Buffer.from(`${pollMessageKey.id}\u0000${voterJid}`);
    const encPayload = aesEncryptGCM(votePayload, encKey, encIv, aad);
    const pollUpdateMessage = proto.Message.fromObject({
      pollUpdateMessage: {
        pollCreationMessageKey: {
          remoteJid: pollMessageKey.remoteJid,
          fromMe: !!pollMessageKey.fromMe,
          id: pollMessageKey.id,
          participant: pollMessageKey.participant || undefined,
        },
        vote: {
          encPayload,
          encIv,
        },
        senderTimestampMs: Date.now(),
      },
    });

    const normalizedChatId = normalizeJid(chatId || pollMessageKey.remoteJid);
    const messageId = generateMessageIDV2(this.socket?.user?.id || voterJid);
    await this.queueConnectedSend(normalizedChatId, { poll: { name: 'vote', values: normalizedSelected } }, (socket) => {
      if (typeof socket.relayMessage !== 'function') {
        throw new Error('Poll vote relay is not available yet');
      }
      return (
      socket.relayMessage(normalizedChatId, pollUpdateMessage, {
        messageId,
        additionalNodes: [{ tag: 'meta', attrs: { polltype: 'update' } }],
      })
      );
    });
    try {
      this.applyLocalPollVoteProjection({
        chatId: normalizedChatId,
        messageId,
        pollMessageKey,
        selectedHashes,
      });
    } catch {}
    return {
      messageId,
      selectedOptions: normalizedSelected,
      targetMessageId: pollMessageKey.id,
    };
  }

  applyLocalPollVoteProjection({ chatId, messageId, pollMessageKey, selectedHashes = [] } = {}) {
    const pollMessageId = trimAutomationText(pollMessageKey?.id);
    const normalizedChatId = normalizeJid(chatId || pollMessageKey?.remoteJid || '');
    const voteMessageId = trimAutomationText(messageId);
    if (!pollMessageId || !normalizedChatId || !voteMessageId) return;

    const now = Date.now();
    const payload = [{
      key: {
        remoteJid: normalizedChatId,
        fromMe: !!pollMessageKey?.fromMe,
        id: pollMessageId,
        participant: pollMessageKey?.participant || undefined,
      },
      update: {
        pollUpdates: [{
          pollUpdateMessageKey: {
            remoteJid: normalizedChatId,
            fromMe: true,
            id: voteMessageId,
          },
          vote: {
            selectedOptions: Array.isArray(selectedHashes) ? selectedHashes : [],
          },
          senderTimestampMs: now,
        }],
        messageTimestamp: Math.floor(now / 1000),
      },
    }];

    const eventId = this.appendRawEvent('messages.update', payload);
    this.projectRawEvent('messages.update', payload, eventId);
    wsManager.emitToSession(this.sessionId, 'message.update', { update: payload });
    this.emitWebhookEvent('message.update', payload, 'messages.update');
  }

  async respondToEvent(chatId, rawMessage, responseType, extraGuestCount = 0) {
    const eventMessage = normalizeMessageContent(rawMessage?.message) || rawMessage?.message || {};
    const eventContent = eventMessage.eventMessage || null;
    const eventMessageKey = rawMessage?.key || {};
    const eventMessageSecret = rawMessage?.message?.messageContextInfo?.messageSecret || null;
    if (!eventContent || !eventMessageKey?.id || !eventMessageSecret) {
      throw new Error('Event message metadata is not available');
    }
    if (isEventResponseClosed(eventContent)) {
      throw new Error('RSVP is not available for past or canceled events');
    }

    const normalizedResponse = String(responseType || '').trim().toUpperCase().replace(/[\s-]+/g, '_');
    const responseValue = proto.Message.EventResponseMessage.EventResponseType[normalizedResponse];
    if (!Number.isFinite(responseValue) || normalizedResponse === 'UNKNOWN') {
      throw new Error('response must be GOING, NOT_GOING, or MAYBE');
    }

    const numericGuestCount = Number(extraGuestCount || 0);
    if (!Number.isFinite(numericGuestCount) || numericGuestCount < 0) {
      throw new Error('extraGuestCount must be a non-negative number');
    }

    const responderJid = this.getSelfJid();
    const eventCreatorJid = eventCreationAuthorJid(eventMessageKey, responderJid);
    if (!eventCreatorJid) {
      throw new Error('Event creator identity is not available');
    }

    const responsePayload = proto.Message.EventResponseMessage.encode(
      proto.Message.EventResponseMessage.create({
        response: responseValue,
        timestampMs: Date.now(),
        extraGuestCount: Math.floor(numericGuestCount),
      })
    ).finish();
    const sign = Buffer.concat([
      Buffer.from(String(eventMessageKey.id || '')),
      Buffer.from(eventCreatorJid),
      Buffer.from(responderJid),
      Buffer.from('Event Response'),
      Buffer.from([1]),
    ]);
    const encKeySeed = hmacSign(eventMessageSecret, new Uint8Array(32), 'sha256');
    const encKey = hmacSign(sign, encKeySeed, 'sha256');
    const encIv = randomBytes(12);
    const aad = Buffer.from(`${eventMessageKey.id}\u0000${responderJid}`);
    const encPayload = aesEncryptGCM(responsePayload, encKey, encIv, aad);
    const responseMessage = proto.Message.fromObject({
      encEventResponseMessage: {
        eventCreationMessageKey: {
          remoteJid: eventMessageKey.remoteJid,
          fromMe: !!eventMessageKey.fromMe,
          id: eventMessageKey.id,
          participant: eventMessageKey.participant || undefined,
        },
        encPayload,
        encIv,
      },
    });

    const normalizedChatId = normalizeJid(chatId || eventMessageKey.remoteJid);
    const messageId = generateMessageIDV2(this.socket?.user?.id || responderJid);
    await this.queueConnectedSend(normalizedChatId, { eventResponse: normalizedResponse }, (socket) => {
      if (typeof socket.relayMessage !== 'function') {
        throw new Error('Event response relay is not available yet');
      }
      return (
      socket.relayMessage(normalizedChatId, responseMessage, { messageId })
      );
    });
    return {
      messageId,
      targetMessageId: eventMessageKey.id,
      response: normalizedResponse,
      extraGuestCount: Math.floor(numericGuestCount),
    };
  }

  async getProfilePictureUrl(target, type = 'preview') {
    const socket = this.assertConnected();
    if (typeof socket.profilePictureUrl !== 'function') {
      throw new Error('Profile picture lookup is not available');
    }
    const normalizedTarget = normalizeJid(target);
    if (!normalizedTarget) {
      return null;
    }
    try {
      return await socket.profilePictureUrl(normalizedTarget, type);
    } catch (error) {
      const message = String(error?.message || '').trim();
      const statusCode = Number(
        error?.output?.statusCode
        || error?.data?.statusCode
        || error?.statusCode
        || error?.status
        || 0
      );
      if (
        !message
        || /item-not-found|not found|no profile picture|invalid jid|forbidden|not-authorized|bad-request|resource-limit|service-unavailable|internal server error/i.test(message)
        || [400, 401, 403, 404, 406, 409, 429, 500, 503].includes(statusCode)
      ) {
        return null;
      }
      return null;
    }
  }

  getSelfJid() {
    if (this.socket?.user?.id) {
      return normalizeJid(this.socket.user.id);
    }
    const digits = phoneDigits(this.phoneNumber);
    if (digits) {
      return normalizeJid(`${digits}@s.whatsapp.net`);
    }
    throw new Error('Session identity is not available');
  }

  async getProfileInfo() {
    const socket = this.assertConnected();
    const jid = this.getSelfJid();
    const phoneNumber = phoneDigits(jid) || null;

    const [statusResult, pictureResult] = await Promise.allSettled([
      typeof socket.fetchStatus === 'function' ? socket.fetchStatus(jid) : Promise.resolve([]),
      this.getProfilePictureUrl(jid, 'image'),
    ]);

    const statusList = statusResult.status === 'fulfilled' ? statusResult.value : [];
    const statusRow = Array.isArray(statusList) ? statusList[0] : null;
    const picture = pictureResult.status === 'fulfilled' ? pictureResult.value : null;

    return {
      jid,
      phoneNumber,
      name: this.name || phoneNumber,
      about: String(statusRow?.status || '').trim(),
      profilePicture: picture || null,
      profilePicUrl: picture || null,
    };
  }

  async getContactProfile(target, pictureType = 'image') {
    const socket = this.assertConnected();
    const jid = normalizeJid(target);
    if (!jid) {
      throw new Error('target is required');
    }

    const [statusResult, pictureResult, disappearingResult, businessResult] = await Promise.allSettled([
      typeof socket.fetchStatus === 'function' ? socket.fetchStatus(jid) : Promise.resolve([]),
      this.getProfilePictureUrl(jid, pictureType === 'preview' ? 'preview' : 'image'),
      typeof socket.fetchDisappearingDuration === 'function' ? socket.fetchDisappearingDuration(jid) : Promise.resolve([]),
      typeof socket.getBusinessProfile === 'function' ? socket.getBusinessProfile(jid) : Promise.resolve(null),
    ]);

    const statusList = statusResult.status === 'fulfilled' ? statusResult.value : [];
    const statusRow = Array.isArray(statusList) ? statusList[0] : null;
    const picture = pictureResult.status === 'fulfilled' ? pictureResult.value : null;
    const disappearingList = disappearingResult.status === 'fulfilled' ? disappearingResult.value : [];
    const disappearingRow = Array.isArray(disappearingList) ? disappearingList[0] : null;
    const businessProfile = businessResult.status === 'fulfilled' ? (businessResult.value || null) : null;

    return {
      jid,
      phoneNumber: isLidUser(jid) ? null : (phoneDigits(jid) || null),
      pictureType: pictureType === 'preview' ? 'preview' : 'image',
      about: typeof statusRow?.status === 'string' ? statusRow.status : null,
      aboutSetAt: statusRow?.setAt || null,
      profilePicture: picture || null,
      profilePicUrl: picture || null,
      disappearingDuration: Number.isFinite(Number(disappearingRow?.duration)) ? Number(disappearingRow.duration) : null,
      disappearingSetAt: disappearingRow?.setAt || null,
      businessProfile,
    };
  }

  async updateProfileName(name) {
    const socket = this.assertConnected();
    if (typeof socket.updateProfileName !== 'function') {
      throw new Error('Profile name updates are not available yet');
    }
    const nextName = String(name || '').trim();
    if (!nextName) {
      throw new Error('name is required');
    }
    await socket.updateProfileName(nextName);
    this.syncSessionIdentityLabel(nextName);
    return this.getProfileInfo();
  }

  async updateProfileStatus(status) {
    const socket = this.assertConnected();
    if (typeof socket.updateProfileStatus !== 'function') {
      throw new Error('Profile status updates are not available yet');
    }
    const nextStatus = String(status || '').trim();
    await socket.updateProfileStatus(nextStatus);
    return this.getProfileInfo();
  }

  async updateProfilePicture(imageBuffer, _mimeType, remove = false) {
    const socket = this.assertConnected();
    const jid = this.getSelfJid();

    if (remove) {
      if (typeof socket.removeProfilePicture !== 'function') {
        throw new Error('Profile picture removal is not available yet');
      }
      await socket.removeProfilePicture(jid);
      return { profilePicture: null, profilePicUrl: null };
    }

    if (typeof socket.updateProfilePicture !== 'function') {
      throw new Error('Profile picture updates are not available yet');
    }
    if (!imageBuffer || !Buffer.isBuffer(imageBuffer) || !imageBuffer.length) {
      throw new Error('imageData is required');
    }

    await socket.updateProfilePicture(jid, imageBuffer);
    const url = await this.getProfilePictureUrl(jid, 'image');
    return { profilePicture: url || null, profilePicUrl: url || null };
  }

  async fetchPrivacySettings(force = false) {
    const socket = this.assertConnected();
    if (typeof socket.fetchPrivacySettings !== 'function') {
      throw new Error('Privacy settings are not available yet');
    }
    return socket.fetchPrivacySettings(!!force);
  }

  async getDefaultDisappearingMode() {
    const socket = this.assertConnected();
    const jid = this.getSelfJid();
    if (typeof socket.fetchDisappearingDuration !== 'function') {
      return { duration: null, setAt: null };
    }
    const rows = await socket.fetchDisappearingDuration(jid);
    const row = Array.isArray(rows) ? rows[0] : null;
    return {
      duration: Number.isFinite(Number(row?.duration)) ? Number(row.duration) : null,
      setAt: row?.setAt || null,
    };
  }

  async fetchPrivacyState(force = false) {
    const [privacySettings, defaultDisappearingMode] = await Promise.all([
      this.fetchPrivacySettings(force),
      this.getDefaultDisappearingMode(),
    ]);
    return {
      privacySettings,
      defaultDisappearingMode,
      linkPreviewsDisabled: null,
    };
  }

  async updatePrivacySetting(setting, value) {
    const socket = this.assertConnected();
    const normalizedSetting = String(setting || '').trim();
    const normalizedValue = String(value || '').trim();
    const setters = {
      lastSeen: socket.updateLastSeenPrivacy,
      online: socket.updateOnlinePrivacy,
      profilePicture: socket.updateProfilePicturePrivacy,
      status: socket.updateStatusPrivacy,
      readReceipts: socket.updateReadReceiptsPrivacy,
      groupsAdd: socket.updateGroupsAddPrivacy,
      calls: socket.updateCallPrivacy,
      messages: socket.updateMessagesPrivacy,
    };
    const setter = setters[normalizedSetting];
    if (['disableLinkPreviews', 'linkPreviewsDisabled', 'linkPreviews'].includes(normalizedSetting)) {
      if (typeof socket.updateDisableLinkPreviewsPrivacy !== 'function') {
        throw new Error('Link preview privacy updates are not available yet');
      }
      const isDisabled = ['1', 'true', 'yes', 'on', 'disabled', 'disable'].includes(normalizedValue.toLowerCase());
      await socket.updateDisableLinkPreviewsPrivacy(isDisabled);
      const state = await this.fetchPrivacyState(true);
      return {
        ...state,
        linkPreviewsDisabled: isDisabled,
      };
    }
    if (['defaultDisappearingMode', 'defaultDisappearing', 'disappearingMode'].includes(normalizedSetting)) {
      if (typeof socket.updateDefaultDisappearingMode !== 'function') {
        throw new Error('Default disappearing mode updates are not available yet');
      }
      const duration = Number(normalizedValue);
      if (!Number.isFinite(duration) || duration < 0) {
        throw new Error('value must be a non-negative number');
      }
      await socket.updateDefaultDisappearingMode(duration);
      const state = await this.fetchPrivacyState(true);
      return {
        ...state,
        defaultDisappearingMode: {
          ...(state.defaultDisappearingMode || {}),
          duration,
        },
      };
    }
    if (typeof setter !== 'function') {
      throw new Error('Unsupported privacy setting');
    }
    if (!normalizedValue) {
      throw new Error('value is required');
    }
    await setter.call(socket, normalizedValue);
    return this.fetchPrivacyState(true);
  }

  async fetchBlocklist() {
    const socket = this.assertConnected();
    if (typeof socket.fetchBlocklist !== 'function') {
      throw new Error('Blocklist lookup is not available yet');
    }
    return socket.fetchBlocklist();
  }

  async createCallLink(type, event = null, timeoutMs) {
    const socket = this.assertConnected();
    if (typeof socket.createCallLink !== 'function') {
      throw new Error('Call link creation is not available yet');
    }
    const mediaType = String(type || '').trim().toLowerCase();
    if (!['audio', 'video'].includes(mediaType)) {
      throw new Error('type must be audio or video');
    }

    const startTime = Number(event?.startTime);
    const normalizedEvent = Number.isFinite(startTime) && startTime > 0
      ? { startTime }
      : undefined;
    const normalizedTimeout = Number(timeoutMs);
    const token = await socket.createCallLink(
      mediaType,
      normalizedEvent,
      Number.isFinite(normalizedTimeout) && normalizedTimeout > 0 ? normalizedTimeout : undefined
    );
    return {
      type: mediaType,
      token: token || null,
    };
  }

  async rejectCall(callId, callFrom) {
    const socket = this.assertConnected();
    if (typeof socket.rejectCall !== 'function') {
      throw new Error('Call reject is not available yet');
    }

    const normalizedCallId = String(callId || '').trim();
    const normalizedCallFrom = normalizeJid(callFrom);
    if (!normalizedCallId) {
      throw new Error('callId is required');
    }
    if (!normalizedCallFrom) {
      throw new Error('callFrom is required');
    }

    await socket.rejectCall(normalizedCallId, normalizedCallFrom);
    return {
      callId: normalizedCallId,
      callFrom: normalizedCallFrom,
    };
  }

  async addOrEditContact(target, name) {
    const socket = this.assertConnected();
    if (typeof socket.addOrEditContact !== 'function') {
      throw new Error('Contact sync is not available yet');
    }

    const normalizedJid = normalizeJid(target);
    const normalizedPhone = phoneDigits(normalizedJid);
    const pnJid = normalizedPhone ? `${normalizedPhone}@s.whatsapp.net` : normalizedJid;
    const fullName = String(name || '').trim();
    const firstName = fullName.split(/\s+/).filter(Boolean)[0] || fullName;
    if (!pnJid || !fullName) {
      throw new Error('Both target and name are required');
    }

    await socket.addOrEditContact(pnJid, {
      fullName,
      firstName,
      pnJid,
      saveOnPrimaryAddressbook: true,
    });

    return { jid: pnJid, phoneNumber: normalizedPhone || null, name: fullName };
  }

  async removeContact(target) {
    const socket = this.assertConnected();
    if (typeof socket.removeContact !== 'function') {
      throw new Error('Contact removal is not available yet');
    }
    await socket.removeContact(normalizeJid(target));
  }

  async getGroupMetadata(groupId) {
    const socket = this.assertConnected();
    if (typeof socket.groupMetadata !== 'function') {
      throw new Error('Group metadata lookup is not available yet');
    }
    return socket.groupMetadata(normalizeJid(groupId));
  }

  async listParticipatingGroups() {
    const socket = this.assertConnected();
    if (typeof socket.groupFetchAllParticipating !== 'function') {
      throw new Error('Group sync is not available yet');
    }
    return socket.groupFetchAllParticipating();
  }

  async createGroup(subject, participants) {
    const socket = this.assertConnected();
    if (typeof socket.groupCreate !== 'function') {
      throw new Error('Group creation is not available yet');
    }
    const normalizedParticipants = [...new Set((Array.isArray(participants) ? participants : [])
      .map((value) => normalizeJid(value))
      .filter(Boolean))];
    return socket.groupCreate(String(subject || '').trim(), normalizedParticipants);
  }

  async updateGroupParticipants(groupId, participants, action) {
    const socket = this.assertConnected();
    if (typeof socket.groupParticipantsUpdate !== 'function') {
      throw new Error('Group participant updates are not available yet');
    }
    const normalizedParticipants = [...new Set((Array.isArray(participants) ? participants : [])
      .map((value) => normalizeJid(value))
      .filter(Boolean))];
    return socket.groupParticipantsUpdate(normalizeJid(groupId), normalizedParticipants, action);
  }

  async updateGroupSubject(groupId, subject) {
    const socket = this.assertConnected();
    if (typeof socket.groupUpdateSubject !== 'function') {
      throw new Error('Group subject updates are not available yet');
    }
    await socket.groupUpdateSubject(normalizeJid(groupId), String(subject || '').trim());
  }

  async updateGroupDescription(groupId, description) {
    const socket = this.assertConnected();
    if (typeof socket.groupUpdateDescription !== 'function') {
      throw new Error('Group description updates are not available yet');
    }
    await socket.groupUpdateDescription(normalizeJid(groupId), String(description || '').trim() || undefined);
  }

  async updateGroupSetting(groupId, setting, value) {
    const socket = this.assertConnected();
    const normalizedGroupId = normalizeJid(groupId);
    const normalizedSetting = String(setting || '').trim();
    const enabled = !!value;

    if (normalizedSetting === 'membership_approval_mode') {
      if (typeof socket.groupJoinApprovalMode !== 'function') {
        throw new Error('Group join approval updates are not available yet');
      }
      await socket.groupJoinApprovalMode(normalizedGroupId, enabled ? 'on' : 'off');
      return;
    }

    if (normalizedSetting === 'member_add_mode') {
      if (typeof socket.groupMemberAddMode !== 'function') {
        throw new Error('Group member add mode is not available yet');
      }
      await socket.groupMemberAddMode(normalizedGroupId, enabled ? 'all_member_add' : 'admin_add');
      return;
    }

    if (typeof socket.groupSettingUpdate !== 'function') {
      throw new Error('Group setting updates are not available yet');
    }

    const nextSetting = normalizedSetting === 'announcement'
      ? (enabled ? 'announcement' : 'not_announcement')
      : normalizedSetting === 'locked'
        ? (enabled ? 'locked' : 'unlocked')
        : normalizedSetting;
    await socket.groupSettingUpdate(normalizedGroupId, nextSetting);
  }

  async getGroupInviteCode(groupId) {
    const socket = this.assertConnected();
    if (typeof socket.groupInviteCode !== 'function') {
      throw new Error('Group invite lookup is not available yet');
    }
    return socket.groupInviteCode(normalizeJid(groupId));
  }

  async getGroupInviteInfo(code) {
    const socket = this.assertConnected();
    if (typeof socket.groupGetInviteInfo !== 'function') {
      throw new Error('Group invite info is not available yet');
    }
    return socket.groupGetInviteInfo(String(code || '').trim());
  }

  async revokeGroupInvite(groupId) {
    const socket = this.assertConnected();
    if (typeof socket.groupRevokeInvite !== 'function') {
      throw new Error('Group invite revoke is not available yet');
    }
    return socket.groupRevokeInvite(normalizeJid(groupId));
  }

  async leaveGroup(groupId) {
    const socket = this.assertConnected();
    if (typeof socket.groupLeave !== 'function') {
      throw new Error('Group leave is not available yet');
    }
    await socket.groupLeave(normalizeJid(groupId));
  }

  async acceptGroupInvite(code) {
    const socket = this.assertConnected();
    if (typeof socket.groupAcceptInvite !== 'function') {
      throw new Error('Group invite accept is not available yet');
    }
    return socket.groupAcceptInvite(String(code || '').trim());
  }

  async revokeGroupInviteV4(groupId, invitedJid) {
    const socket = this.assertConnected();
    if (typeof socket.groupRevokeInviteV4 !== 'function') {
      throw new Error('Group invite v4 revoke is not available yet');
    }
    return socket.groupRevokeInviteV4(normalizeJid(groupId), normalizeJid(invitedJid));
  }

  async acceptGroupInviteV4(key, inviteMessage) {
    const socket = this.assertConnected();
    if (typeof socket.groupAcceptInviteV4 !== 'function') {
      throw new Error('Group invite v4 accept is not available yet');
    }
    if (!inviteMessage?.groupJid || !inviteMessage?.inviteCode) {
      throw new Error('groupInviteMessage is required');
    }
    return socket.groupAcceptInviteV4(key, inviteMessage);
  }

  async listGroupJoinRequests(groupId) {
    const socket = this.assertConnected();
    if (typeof socket.groupRequestParticipantsList !== 'function') {
      throw new Error('Group join requests are not available yet');
    }
    return socket.groupRequestParticipantsList(normalizeJid(groupId));
  }

  async updateGroupJoinRequests(groupId, participants, action) {
    const socket = this.assertConnected();
    if (typeof socket.groupRequestParticipantsUpdate !== 'function') {
      throw new Error('Group join request updates are not available yet');
    }
    const normalizedParticipants = [...new Set((Array.isArray(participants) ? participants : [])
      .map((value) => normalizeJid(value))
      .filter(Boolean))];
    return socket.groupRequestParticipantsUpdate(normalizeJid(groupId), normalizedParticipants, action);
  }

  async listParticipatingCommunities() {
    const socket = this.assertConnected();
    if (typeof socket.communityFetchAllParticipating !== 'function') {
      throw new Error('Community list is not available yet');
    }
    const communities = await socket.communityFetchAllParticipating();
    for (const community of Object.values(communities || {})) {
      this.upsertProjectedCommunity(community, null, null, Date.now());
    }
    return communities;
  }

  async listCommunities() {
    return this.listParticipatingCommunities();
  }

  async getBotList() {
    const socket = this.assertConnected();
    if (typeof socket.getBotListV2 !== 'function') {
      throw new Error('Bot list is not available yet');
    }
    return socket.getBotListV2();
  }

  async getOrderDetails(orderId, tokenBase64) {
    const socket = this.assertConnected();
    if (typeof socket.getOrderDetails !== 'function') {
      throw new Error('Order detail lookup is not available yet');
    }
    return socket.getOrderDetails(String(orderId || '').trim(), String(tokenBase64 || '').trim());
  }

  async getCatalog(options = {}) {
    const socket = this.assertConnected();
    if (typeof socket.getCatalog !== 'function') {
      throw new Error('Catalog lookup is not available yet');
    }
    const input = options && typeof options === 'object' ? { ...options } : {};
    if (input.jid) input.jid = normalizeJid(input.jid);
    if (input.limit != null) input.limit = Number(input.limit);
    if (input.cursor != null) input.cursor = String(input.cursor);
    return socket.getCatalog(input);
  }

  async getCollections(jid, limit) {
    const socket = this.assertConnected();
    if (typeof socket.getCollections !== 'function') {
      throw new Error('Collection lookup is not available yet');
    }
    return socket.getCollections(jid ? normalizeJid(jid) : undefined, limit == null ? undefined : Number(limit));
  }

  async createProduct(create) {
    const socket = this.assertConnected();
    if (typeof socket.productCreate !== 'function') {
      throw new Error('Product creation is not available yet');
    }
    return socket.productCreate(create);
  }

  async updateProduct(productId, update) {
    const socket = this.assertConnected();
    if (typeof socket.productUpdate !== 'function') {
      throw new Error('Product update is not available yet');
    }
    return socket.productUpdate(String(productId || '').trim(), update);
  }

  async deleteProducts(productIds) {
    const socket = this.assertConnected();
    if (typeof socket.productDelete !== 'function') {
      throw new Error('Product deletion is not available yet');
    }
    return socket.productDelete((Array.isArray(productIds) ? productIds : []).map((value) => String(value || '').trim()).filter(Boolean));
  }

  async updateBusinessProfile(args) {
    const socket = this.assertConnected();
    if (typeof socket.updateBussinesProfile !== 'function') {
      throw new Error('Business profile update is not available yet');
    }
    return socket.updateBussinesProfile(args && typeof args === 'object' ? { ...args } : {});
  }

  async updateCoverPhoto(photo) {
    const socket = this.assertConnected();
    if (typeof socket.updateCoverPhoto !== 'function') {
      throw new Error('Business cover photo update is not available yet');
    }
    return socket.updateCoverPhoto(photo);
  }

  async removeCoverPhoto(id) {
    const socket = this.assertConnected();
    if (typeof socket.removeCoverPhoto !== 'function') {
      throw new Error('Business cover photo removal is not available yet');
    }
    return socket.removeCoverPhoto(String(id || '').trim());
  }

  async addLabel(jid, label) {
    const socket = this.assertConnected();
    if (typeof socket.addLabel !== 'function') {
      throw new Error('Label creation is not available yet');
    }
    await socket.addLabel(normalizeJid(jid), label && typeof label === 'object' ? { ...label } : {});
    return { jid: normalizeJid(jid), labelId: String(label?.id || '').trim() || null };
  }

  async updateChatLabel(jid, labelId, action) {
    const socket = this.assertConnected();
    const normalizedAction = String(action || '').trim().toLowerCase();
    if (normalizedAction === 'add') {
      if (typeof socket.addChatLabel !== 'function') {
        throw new Error('Chat label add is not available yet');
      }
      await socket.addChatLabel(normalizeJid(jid), String(labelId || '').trim());
      return { jid: normalizeJid(jid), labelId: String(labelId || '').trim(), action: 'add' };
    }
    if (typeof socket.removeChatLabel !== 'function') {
      throw new Error('Chat label removal is not available yet');
    }
    await socket.removeChatLabel(normalizeJid(jid), String(labelId || '').trim());
    return { jid: normalizeJid(jid), labelId: String(labelId || '').trim(), action: 'remove' };
  }

  async updateMessageLabel(jid, messageId, labelId, action) {
    const socket = this.assertConnected();
    const normalizedAction = String(action || '').trim().toLowerCase();
    if (normalizedAction === 'add') {
      if (typeof socket.addMessageLabel !== 'function') {
        throw new Error('Message label add is not available yet');
      }
      await socket.addMessageLabel(normalizeJid(jid), String(messageId || '').trim(), String(labelId || '').trim());
      return { jid: normalizeJid(jid), messageId: String(messageId || '').trim(), labelId: String(labelId || '').trim(), action: 'add' };
    }
    if (typeof socket.removeMessageLabel !== 'function') {
      throw new Error('Message label removal is not available yet');
    }
    await socket.removeMessageLabel(normalizeJid(jid), String(messageId || '').trim(), String(labelId || '').trim());
    return { jid: normalizeJid(jid), messageId: String(messageId || '').trim(), labelId: String(labelId || '').trim(), action: 'remove' };
  }

  async upsertQuickReply(quickReply) {
    const socket = this.assertConnected();
    if (typeof socket.addOrEditQuickReply !== 'function') {
      throw new Error('Quick reply update is not available yet');
    }
    await socket.addOrEditQuickReply(quickReply && typeof quickReply === 'object' ? { ...quickReply } : {});
    return { timestamp: String(quickReply?.timestamp || '').trim() || null };
  }

  async deleteQuickReply(timestamp) {
    const socket = this.assertConnected();
    if (typeof socket.removeQuickReply !== 'function') {
      throw new Error('Quick reply removal is not available yet');
    }
    await socket.removeQuickReply(String(timestamp || '').trim());
    return { timestamp: String(timestamp || '').trim() || null };
  }

  async fetchMessageHistory(count, oldestMsgKey, oldestMsgTimestamp) {
    const socket = this.assertConnected();
    if (typeof socket.fetchMessageHistory !== 'function') {
      throw new Error('Message history fetch is not available yet');
    }
    return socket.fetchMessageHistory(Number(count) || 1, oldestMsgKey, oldestMsgTimestamp);
  }

  async requestPlaceholderResend(messageKey) {
    const socket = this.assertConnected();
    if (typeof socket.requestPlaceholderResend !== 'function') {
      throw new Error('Placeholder resend is not available yet');
    }
    return socket.requestPlaceholderResend(messageKey);
  }

  async reuploadMediaMessage(rawMessage) {
    const socket = this.assertConnected();
    if (typeof socket.updateMediaMessage !== 'function') {
      throw new Error('Media message refresh is not available yet');
    }
    return socket.updateMediaMessage(rawMessage);
  }

  async readMessages(keys) {
    const socket = this.assertConnected();
    if (typeof socket.readMessages !== 'function') {
      throw new Error('Read-message sync is not available yet');
    }
    await socket.readMessages(Array.isArray(keys) ? keys : []);
    return { count: Array.isArray(keys) ? keys.length : 0 };
  }

  async sendReceipt(jid, participant, messageIds, type) {
    const socket = this.assertConnected();
    if (typeof socket.sendReceipt !== 'function') {
      throw new Error('Receipt sync is not available yet');
    }
    await socket.sendReceipt(normalizeJid(jid), participant ? normalizeJid(participant) : undefined, messageIds, type);
    return {
      jid: normalizeJid(jid),
      participant: participant ? normalizeJid(participant) : null,
      messageIds: Array.isArray(messageIds) ? messageIds : [],
      type: type || null,
    };
  }

  async sendReceipts(keys, type) {
    const socket = this.assertConnected();
    if (typeof socket.sendReceipts !== 'function') {
      throw new Error('Bulk receipt sync is not available yet');
    }
    await socket.sendReceipts(Array.isArray(keys) ? keys : [], type);
    return {
      count: Array.isArray(keys) ? keys.length : 0,
      type: type || null,
    };
  }

  async refreshMediaConn(forceGet = false) {
    const socket = this.assertConnected();
    if (typeof socket.refreshMediaConn !== 'function') {
      throw new Error('Media connection refresh is not available yet');
    }
    return socket.refreshMediaConn(!!forceGet);
  }

  async resyncAppState(collections, isInitialSync = false) {
    const socket = this.assertConnected();
    if (typeof socket.resyncAppState !== 'function') {
      throw new Error('App-state resync is not available yet');
    }
    await socket.resyncAppState(collections, !!isInitialSync);
    return { collections, isInitialSync: !!isInitialSync };
  }

  async cleanDirtyBits(type, fromTimestamp) {
    const socket = this.assertConnected();
    if (typeof socket.cleanDirtyBits !== 'function') {
      throw new Error('Dirty-bit cleanup is not available yet');
    }
    await socket.cleanDirtyBits(type, fromTimestamp == null ? undefined : fromTimestamp);
    return { type, fromTimestamp: fromTimestamp == null ? null : fromTimestamp };
  }

  async appPatch(patchCreate) {
    const socket = this.assertConnected();
    if (typeof socket.appPatch !== 'function') {
      throw new Error('App patch is not available yet');
    }
    await socket.appPatch(patchCreate);
    return {
      type: patchCreate?.type || null,
      indexCount: Array.isArray(patchCreate?.index) ? patchCreate.index.length : 0,
      operation: patchCreate?.operation ?? null,
      apiVersion: patchCreate?.apiVersion ?? null,
    };
  }

  async relayMessage(jid, message, options = {}) {
    const relayOptions = options && typeof options === 'object' ? { ...options } : {};
    if (relayOptions.participant) relayOptions.participant = normalizeJid(relayOptions.participant);
    if (Array.isArray(relayOptions.statusJidList)) {
      relayOptions.statusJidList = relayOptions.statusJidList.map((value) => normalizeJid(value)).filter(Boolean);
    }
    return this.queueConnectedSend(jid, { relay: true }, (socket) => {
      if (typeof socket.relayMessage !== 'function') {
        throw new Error('Message relay is not available yet');
      }
      return socket.relayMessage(normalizeJid(jid), message, relayOptions);
    });
  }

  async sendMessageAck(node, errorCode) {
    const socket = this.assertConnected();
    if (typeof socket.sendMessageAck !== 'function') {
      throw new Error('Message ack send is not available yet');
    }
    await socket.sendMessageAck(node, errorCode == null ? undefined : Number(errorCode));
    return { errorCode: errorCode == null ? null : Number(errorCode) };
  }

  async sendRetryRequest(node, forceIncludeKeys = false) {
    const socket = this.assertConnected();
    if (typeof socket.sendRetryRequest !== 'function') {
      throw new Error('Retry request send is not available yet');
    }
    await socket.sendRetryRequest(node, !!forceIncludeKeys);
    return { forceIncludeKeys: !!forceIncludeKeys };
  }

  async getPrivacyTokens(jids) {
    const socket = this.assertConnected();
    const normalizedJids = [...new Set((Array.isArray(jids) ? jids : []).map((value) => normalizeJid(value)).filter(Boolean))];
    if (typeof socket.issuePrivacyTokens === 'function') {
      return socket.issuePrivacyTokens(normalizedJids);
    }
    throw new Error('Privacy token lookup is not available yet');
  }

  async assertSessions(jids, force = false) {
    const socket = this.assertConnected();
    if (typeof socket.assertSessions !== 'function') {
      throw new Error('Session assertion is not available yet');
    }
    const normalizedJids = [...new Set((Array.isArray(jids) ? jids : []).map((value) => normalizeJid(value)).filter(Boolean))];
    return socket.assertSessions(normalizedJids, !!force);
  }

  async sendPeerDataOperationMessage(pdoMessage) {
    const socket = this.assertConnected();
    if (typeof socket.sendPeerDataOperationMessage !== 'function') {
      throw new Error('Peer data operation send is not available yet');
    }
    return socket.sendPeerDataOperationMessage(pdoMessage);
  }

  async createParticipantNodes(recipientJids, message, extraAttrs, dsmMessage) {
    const socket = this.assertConnected();
    if (typeof socket.createParticipantNodes !== 'function') {
      throw new Error('Participant node creation is not available yet');
    }
    const normalizedJids = [...new Set((Array.isArray(recipientJids) ? recipientJids : []).map((value) => normalizeJid(value)).filter(Boolean))];
    return socket.createParticipantNodes(normalizedJids, message, extraAttrs, dsmMessage);
  }

  async getUSyncDevices(jids, useCache = true, ignoreZeroDevices = false) {
    const socket = this.assertConnected();
    if (typeof socket.getUSyncDevices !== 'function') {
      throw new Error('USync device lookup is not available yet');
    }
    const normalizedJids = [...new Set((Array.isArray(jids) ? jids : []).map((value) => normalizeJid(value)).filter(Boolean))];
    return socket.getUSyncDevices(normalizedJids, !!useCache, !!ignoreZeroDevices);
  }

  async query(node, timeoutMs) {
    const socket = this.assertConnected();
    if (typeof socket.query !== 'function') {
      throw new Error('Raw query is not available yet');
    }
    return socket.query(node, timeoutMs == null ? undefined : Number(timeoutMs));
  }

  async sendRawMessage(data) {
    const socket = this.assertConnected();
    if (typeof socket.sendRawMessage !== 'function') {
      throw new Error('Raw message send is not available yet');
    }
    await socket.sendRawMessage(data);
    return { bytes: data?.length || 0 };
  }

  async sendNode(frame) {
    const socket = this.assertConnected();
    if (typeof socket.sendNode !== 'function') {
      throw new Error('Node send is not available yet');
    }
    await socket.sendNode(frame);
    return { tag: frame?.tag || null };
  }

  async sendWAMBuffer(wamBuffer) {
    const socket = this.assertConnected();
    if (typeof socket.sendWAMBuffer !== 'function') {
      throw new Error('WAM buffer send is not available yet');
    }
    return socket.sendWAMBuffer(wamBuffer);
  }

  async uploadPreKeys(count, retryCount) {
    const socket = this.assertConnected();
    if (typeof socket.uploadPreKeys !== 'function') {
      throw new Error('Pre-key upload is not available yet');
    }
    await socket.uploadPreKeys(count == null ? undefined : Number(count), retryCount == null ? undefined : Number(retryCount));
    return {
      count: count == null ? null : Number(count),
      retryCount: retryCount == null ? null : Number(retryCount),
    };
  }

  async uploadPreKeysIfRequired() {
    const socket = this.assertConnected();
    if (typeof socket.uploadPreKeysToServerIfRequired !== 'function') {
      throw new Error('Conditional pre-key upload is not available yet');
    }
    await socket.uploadPreKeysToServerIfRequired();
    return { uploaded: true };
  }

  async digestKeyBundle() {
    const socket = this.assertConnected();
    if (typeof socket.digestKeyBundle !== 'function') {
      throw new Error('Key-bundle digest is not available yet');
    }
    await socket.digestKeyBundle();
    return { digested: true };
  }

  async rotateSignedPreKey() {
    const socket = this.assertConnected();
    if (typeof socket.rotateSignedPreKey !== 'function') {
      throw new Error('Signed pre-key rotation is not available yet');
    }
    await socket.rotateSignedPreKey();
    return { rotated: true };
  }

  async executeUSyncQuery(usyncQuery) {
    const socket = this.assertConnected();
    if (typeof socket.executeUSyncQuery !== 'function') {
      throw new Error('USync query execution is not available yet');
    }
    return socket.executeUSyncQuery(usyncQuery);
  }

  async getCommunityMetadata(communityJid) {
    const socket = this.assertConnected();
    if (typeof socket.communityMetadata !== 'function') {
      throw new Error('Community metadata is not available yet');
    }
    const metadata = await socket.communityMetadata(normalizeJid(communityJid));
    this.upsertProjectedCommunity(metadata, null, null, Date.now());
    return metadata;
  }

  async createCommunity(subject, description) {
    const socket = this.assertConnected();
    if (typeof socket.communityCreate !== 'function') {
      throw new Error('Community creation is not available yet');
    }
    return socket.communityCreate(String(subject || '').trim(), String(description || '').trim());
  }

  async createCommunityGroup(communityJid, subject, participants) {
    const socket = this.assertConnected();
    if (typeof socket.communityCreateGroup !== 'function') {
      throw new Error('Community subgroup creation is not available yet');
    }
    const normalizedParticipants = [...new Set((Array.isArray(participants) ? participants : [])
      .map((value) => normalizeJid(value))
      .filter(Boolean))];
    return socket.communityCreateGroup(
      String(subject || '').trim(),
      normalizedParticipants,
      normalizeJid(communityJid)
    );
  }

  async getCommunityLinkedGroups(communityJid) {
    const socket = this.assertConnected();
    if (typeof socket.communityFetchLinkedGroups !== 'function') {
      throw new Error('Community linked groups are not available yet');
    }
    const linked = await socket.communityFetchLinkedGroups(normalizeJid(communityJid));
    this.upsertProjectedCommunity(
      { id: linked?.communityJid || communityJid },
      Array.isArray(linked?.linkedGroups) ? linked.linkedGroups : [],
      null,
      Date.now()
    );
    return linked;
  }

  async linkCommunityGroup(communityJid, groupJid) {
    const socket = this.assertConnected();
    if (typeof socket.communityLinkGroup !== 'function') {
      throw new Error('Community group linking is not available yet');
    }
    await socket.communityLinkGroup(normalizeJid(groupJid), normalizeJid(communityJid));
  }

  async unlinkCommunityGroup(communityJid, groupJid) {
    const socket = this.assertConnected();
    if (typeof socket.communityUnlinkGroup !== 'function') {
      throw new Error('Community group unlinking is not available yet');
    }
    await socket.communityUnlinkGroup(normalizeJid(groupJid), normalizeJid(communityJid));
  }

  async listCommunityJoinRequests(communityJid) {
    const socket = this.assertConnected();
    if (typeof socket.communityRequestParticipantsList !== 'function') {
      throw new Error('Community join requests are not available yet');
    }
    return socket.communityRequestParticipantsList(normalizeJid(communityJid));
  }

  async updateCommunityJoinRequests(communityJid, participants, action) {
    const socket = this.assertConnected();
    if (typeof socket.communityRequestParticipantsUpdate !== 'function') {
      throw new Error('Community join request updates are not available yet');
    }
    const normalizedParticipants = [...new Set((Array.isArray(participants) ? participants : [])
      .map((value) => normalizeJid(value))
      .filter(Boolean))];
    return socket.communityRequestParticipantsUpdate(normalizeJid(communityJid), normalizedParticipants, action);
  }

  async updateCommunityParticipants(communityJid, participants, action) {
    const socket = this.assertConnected();
    if (typeof socket.communityParticipantsUpdate !== 'function') {
      throw new Error('Community participant updates are not available yet');
    }
    const normalizedParticipants = [...new Set((Array.isArray(participants) ? participants : [])
      .map((value) => normalizeJid(value))
      .filter(Boolean))];
    return socket.communityParticipantsUpdate(normalizeJid(communityJid), normalizedParticipants, action);
  }

  async updateCommunitySubject(communityJid, subject) {
    const socket = this.assertConnected();
    if (typeof socket.communityUpdateSubject !== 'function') {
      throw new Error('Community subject updates are not available yet');
    }
    await socket.communityUpdateSubject(normalizeJid(communityJid), String(subject || '').trim());
  }

  async updateCommunityDescription(communityJid, description) {
    const socket = this.assertConnected();
    if (typeof socket.communityUpdateDescription !== 'function') {
      throw new Error('Community description updates are not available yet');
    }
    await socket.communityUpdateDescription(normalizeJid(communityJid), String(description || '').trim() || undefined);
  }

  async getCommunityInviteCode(communityJid) {
    const socket = this.assertConnected();
    if (typeof socket.communityInviteCode !== 'function') {
      throw new Error('Community invite lookup is not available yet');
    }
    return socket.communityInviteCode(normalizeJid(communityJid));
  }

  async revokeCommunityInvite(communityJid) {
    const socket = this.assertConnected();
    if (typeof socket.communityRevokeInvite !== 'function') {
      throw new Error('Community invite revoke is not available yet');
    }
    return socket.communityRevokeInvite(normalizeJid(communityJid));
  }

  async leaveCommunity(communityJid) {
    const socket = this.assertConnected();
    if (typeof socket.communityLeave !== 'function') {
      throw new Error('Community leave is not available yet');
    }
    await socket.communityLeave(normalizeJid(communityJid));
  }

  async acceptCommunityInvite(code) {
    const socket = this.assertConnected();
    if (typeof socket.communityAcceptInvite !== 'function') {
      throw new Error('Community invite accept is not available yet');
    }
    return socket.communityAcceptInvite(String(code || '').trim());
  }

  async revokeCommunityInviteV4(communityJid, invitedJid) {
    const socket = this.assertConnected();
    if (typeof socket.communityRevokeInviteV4 !== 'function') {
      throw new Error('Community invite v4 revoke is not available yet');
    }
    return socket.communityRevokeInviteV4(normalizeJid(communityJid), normalizeJid(invitedJid));
  }

  async acceptCommunityInviteV4(key, inviteMessage) {
    const socket = this.assertConnected();
    if (typeof socket.communityAcceptInviteV4 !== 'function') {
      throw new Error('Community invite v4 accept is not available yet');
    }
    if (!inviteMessage?.groupJid || !inviteMessage?.inviteCode) {
      throw new Error('groupInviteMessage is required');
    }
    return socket.communityAcceptInviteV4(key, inviteMessage);
  }

  async getCommunityInviteInfo(code) {
    const socket = this.assertConnected();
    if (typeof socket.communityGetInviteInfo !== 'function') {
      throw new Error('Community invite info is not available yet');
    }
    return socket.communityGetInviteInfo(String(code || '').trim());
  }

  async setCommunityEphemeral(communityJid, duration) {
    const socket = this.assertConnected();
    if (typeof socket.communityToggleEphemeral !== 'function') {
      throw new Error('Community disappearing messages are not available yet');
    }
    const expiration = Math.max(Number(duration) || 0, 0);
    await socket.communityToggleEphemeral(normalizeJid(communityJid), expiration);
  }

  async updateCommunitySetting(communityJid, setting, value) {
    const socket = this.assertConnected();
    const normalizedCommunityJid = normalizeJid(communityJid);
    const normalizedSetting = String(setting || '').trim();
    const enabled = !!value;

    if (normalizedSetting === 'membership_approval_mode') {
      if (typeof socket.communityJoinApprovalMode !== 'function') {
        throw new Error('Community join approval updates are not available yet');
      }
      await socket.communityJoinApprovalMode(normalizedCommunityJid, enabled ? 'on' : 'off');
      return;
    }

    if (normalizedSetting === 'member_add_mode') {
      if (typeof socket.communityMemberAddMode !== 'function') {
        throw new Error('Community member add mode is not available yet');
      }
      await socket.communityMemberAddMode(normalizedCommunityJid, enabled ? 'all_member_add' : 'admin_add');
      return;
    }

    if (typeof socket.communitySettingUpdate !== 'function') {
      throw new Error('Community setting updates are not available yet');
    }

    const nextSetting = normalizedSetting === 'announcement'
      ? (enabled ? 'announcement' : 'not_announcement')
      : normalizedSetting === 'locked'
        ? (enabled ? 'locked' : 'unlocked')
        : normalizedSetting;
    await socket.communitySettingUpdate(normalizedCommunityJid, nextSetting);
  }

  async getNewsletterMetadata(type, key) {
    const socket = this.assertConnected();
    if (typeof socket.newsletterMetadata !== 'function') {
      throw new Error('Newsletter metadata is not available yet');
    }
    return socket.newsletterMetadata(type, String(key || '').trim());
  }

  async createNewsletter(name, description) {
    const socket = this.assertConnected();
    if (typeof socket.newsletterCreate !== 'function') {
      throw new Error('Newsletter creation is not available yet');
    }
    return socket.newsletterCreate(String(name || '').trim(), String(description || '').trim() || undefined);
  }

  async updateNewsletter(jid, updates = {}) {
    const socket = this.assertConnected();
    if (typeof socket.newsletterUpdate !== 'function') {
      throw new Error('Newsletter updates are not available yet');
    }
    const normalizedUpdates = {};
    if (Object.prototype.hasOwnProperty.call(updates, 'name')) {
      normalizedUpdates.name = String(updates.name || '').trim();
    }
    if (Object.prototype.hasOwnProperty.call(updates, 'description')) {
      normalizedUpdates.description = String(updates.description || '').trim();
    }
    if (Object.prototype.hasOwnProperty.call(updates, 'picture')) {
      normalizedUpdates.picture = String(updates.picture || '');
    }
    if (!Object.keys(normalizedUpdates).length) {
      throw new Error('At least one newsletter update is required');
    }
    return socket.newsletterUpdate(normalizeJid(jid), normalizedUpdates);
  }

  async getNewsletterSubscribers(jid) {
    const socket = this.assertConnected();
    if (typeof socket.newsletterSubscribers !== 'function') {
      throw new Error('Newsletter subscriber count is not available yet');
    }
    return socket.newsletterSubscribers(normalizeJid(jid));
  }

  async getNewsletterAdminCount(jid) {
    const socket = this.assertConnected();
    if (typeof socket.newsletterAdminCount !== 'function') {
      throw new Error('Newsletter admin count is not available yet');
    }
    return socket.newsletterAdminCount(normalizeJid(jid));
  }

  async followNewsletter(jid) {
    const socket = this.assertConnected();
    if (typeof socket.newsletterFollow !== 'function') {
      throw new Error('Newsletter follow is not available yet');
    }
    return socket.newsletterFollow(normalizeJid(jid));
  }

  async unfollowNewsletter(jid) {
    const socket = this.assertConnected();
    if (typeof socket.newsletterUnfollow !== 'function') {
      throw new Error('Newsletter unfollow is not available yet');
    }
    return socket.newsletterUnfollow(normalizeJid(jid));
  }

  async setNewsletterMute(jid, mute) {
    const socket = this.assertConnected();
    const fn = mute ? socket.newsletterMute : socket.newsletterUnmute;
    if (typeof fn !== 'function') {
      throw new Error('Newsletter mute updates are not available yet');
    }
    return fn.call(socket, normalizeJid(jid));
  }

  async updateNewsletterName(jid, name) {
    const socket = this.assertConnected();
    if (typeof socket.newsletterUpdateName !== 'function') {
      throw new Error('Newsletter name updates are not available yet');
    }
    return socket.newsletterUpdateName(normalizeJid(jid), String(name || '').trim());
  }

  async updateNewsletterDescription(jid, description) {
    const socket = this.assertConnected();
    if (typeof socket.newsletterUpdateDescription !== 'function') {
      throw new Error('Newsletter description updates are not available yet');
    }
    return socket.newsletterUpdateDescription(normalizeJid(jid), String(description || '').trim());
  }

  async updateNewsletterPicture(jid, content) {
    const socket = this.assertConnected();
    if (typeof socket.newsletterUpdatePicture !== 'function') {
      throw new Error('Newsletter picture updates are not available yet');
    }
    return socket.newsletterUpdatePicture(normalizeJid(jid), content);
  }

  async removeNewsletterPicture(jid) {
    const socket = this.assertConnected();
    if (typeof socket.newsletterRemovePicture !== 'function') {
      throw new Error('Newsletter picture removal is not available yet');
    }
    return socket.newsletterRemovePicture(normalizeJid(jid));
  }

  async reactToNewsletterMessage(jid, serverId, reaction) {
    const socket = this.assertConnected();
    if (typeof socket.newsletterReactMessage !== 'function') {
      throw new Error('Newsletter reactions are not available yet');
    }
    return socket.newsletterReactMessage(normalizeJid(jid), String(serverId || '').trim(), String(reaction || '').trim());
  }

  async fetchNewsletterMessages(jid, { count = 20, since = 0, after = 0 } = {}) {
    const socket = this.assertConnected();
    if (typeof socket.newsletterFetchMessages !== 'function') {
      throw new Error('Newsletter history is not available yet');
    }
    const safeCount = Math.min(Math.max(parseInt(count, 10) || 20, 1), 200);
    const safeSince = Math.max(parseInt(since, 10) || 0, 0);
    const safeAfter = Math.max(parseInt(after, 10) || 0, 0);
    return socket.newsletterFetchMessages(normalizeJid(jid), safeCount, safeSince, safeAfter);
  }

  newsletterHistoryMessageId(node = {}) {
    return trimAutomationText(
      node?.attrs?.message_id
      || node?.attrs?.server_id
      || node?.attrs?.id
      || node?.attrs?.messageId
    );
  }

  newsletterHistoryMessageTimestamp(node = {}) {
    const raw = node?.attrs?.t
      || node?.attrs?.timestamp
      || node?.attrs?.messageTimestamp
      || node?.attrs?.server_time
      || 0;
    const numeric = Number(raw);
    if (Number.isFinite(numeric) && numeric > 0) {
      return numeric > 1e12 ? Math.floor(numeric / 1000) : Math.floor(numeric);
    }
    return Math.floor(Date.now() / 1000);
  }

  newsletterHistoryContentBuffer(value) {
    if (!value) return null;
    if (Buffer.isBuffer(value)) return value;
    if (value instanceof Uint8Array) return Buffer.from(value);
    if (typeof value === 'string') return Buffer.from(value, 'binary');
    return null;
  }

  newsletterHistoryMessageFromPlaintextNode(jid, node = {}) {
    const plaintextNode = getBinaryNodeChild(node, 'plaintext');
    const contentBuffer = this.newsletterHistoryContentBuffer(plaintextNode?.content);
    if (!contentBuffer?.length) return null;
    try {
      const message = proto.Message.decode(contentBuffer).toJSON();
      const messageId = this.newsletterHistoryMessageId(node);
      if (!messageId || !message || !Object.keys(message).length) return null;
      return proto.WebMessageInfo.fromObject({
        key: {
          remoteJid: normalizeJid(jid),
          id: messageId,
          fromMe: false,
          participant: '',
          ...(node?.attrs?.server_id ? { server_id: String(node.attrs.server_id) } : {}),
        },
        message,
        messageTimestamp: this.newsletterHistoryMessageTimestamp(node),
      }).toJSON();
    } catch {
      return null;
    }
  }

  newsletterHistoryMessageFromBinaryNode(jid, node = {}) {
    if (!node || typeof node !== 'object') return null;
    const plaintextMessage = this.newsletterHistoryMessageFromPlaintextNode(jid, node);
    if (plaintextMessage) return plaintextMessage;
    if (node.tag === 'message') {
      const contentBuffer = this.newsletterHistoryContentBuffer(node.content);
      if (contentBuffer?.length) {
        try {
          const decoded = proto.WebMessageInfo.decode(contentBuffer).toJSON();
          if (decoded?.key?.id && decoded?.message) {
            decoded.key.remoteJid = decoded.key.remoteJid || normalizeJid(jid);
            return decoded;
          }
        } catch {}
      }
    }
    return null;
  }

  collectNewsletterHistoryMessages(jid, node, output = [], seen = new Set()) {
    if (!node || typeof node !== 'object') return output;
    const message = this.newsletterHistoryMessageFromBinaryNode(jid, node);
    const messageId = trimAutomationText(message?.key?.id);
    if (message && messageId && !seen.has(messageId)) {
      seen.add(messageId);
      output.push(message);
    }
    for (const child of getAllBinaryNodeChildren(node)) {
      this.collectNewsletterHistoryMessages(jid, child, output, seen);
    }
    return output;
  }

  projectFetchedNewsletterMessages(jid, rawMessages = []) {
    const normalizedJid = normalizeJid(jid);
    const messages = (Array.isArray(rawMessages) ? rawMessages : [])
      .map((message) => {
        if (!message?.key?.id || !message?.message) return null;
        return {
          ...message,
          key: {
            ...(message.key || {}),
            remoteJid: normalizeJid(message.key.remoteJid || normalizedJid),
            fromMe: !!message.key.fromMe,
          },
        };
      })
      .filter((message) => message?.key?.id && message?.key?.remoteJid === normalizedJid);
    if (!messages.length) return [];
    const payload = { messages, type: 'append' };
    const eventId = this.appendRawEvent('messages.upsert', payload);
    const normalizedMessages = this.normalizeProjectedMessagesFromPayload(messages, Date.now());
    this.projectRawEvent('messages.upsert', payload, eventId, { normalizedMessages });
    return readModel.getMessagesByIds({
      sessionId: this.sessionId,
      chatId: normalizedJid,
      messageIds: messages.map((message) => message.key.id),
    });
  }

  async fetchAndProjectNewsletterMessages(jid, options = {}) {
    const result = await this.fetchNewsletterMessages(jid, options);
    const rawMessages = this.collectNewsletterHistoryMessages(jid, result);
    const messages = this.projectFetchedNewsletterMessages(jid, rawMessages);
    return { result, messages, rawMessageCount: rawMessages.length };
  }

  async subscribeNewsletterUpdates(jid) {
    const socket = this.assertConnected();
    if (typeof socket.subscribeNewsletterUpdates !== 'function') {
      throw new Error('Newsletter live updates are not available yet');
    }
    return socket.subscribeNewsletterUpdates(normalizeJid(jid));
  }

  async changeNewsletterOwner(jid, newOwnerJid) {
    const socket = this.assertConnected();
    if (typeof socket.newsletterChangeOwner !== 'function') {
      throw new Error('Newsletter owner changes are not available yet');
    }
    await socket.newsletterChangeOwner(normalizeJid(jid), normalizeJid(newOwnerJid));
  }

  async demoteNewsletterUser(jid, userJid) {
    const socket = this.assertConnected();
    if (typeof socket.newsletterDemote !== 'function') {
      throw new Error('Newsletter admin updates are not available yet');
    }
    await socket.newsletterDemote(normalizeJid(jid), normalizeJid(userJid));
  }

  async deleteNewsletter(jid) {
    const socket = this.assertConnected();
    if (typeof socket.newsletterDelete !== 'function') {
      throw new Error('Newsletter deletion is not available yet');
    }
    await socket.newsletterDelete(normalizeJid(jid));
  }

  async checkPhoneNumbers(numbers) {
    const socket = this.assertConnected();
    if (typeof socket.onWhatsApp !== 'function') {
      throw new Error('Number lookup is not available');
    }
    const normalized = (numbers || []).map((value) => String(value || '').trim()).filter(Boolean);
    return socket.onWhatsApp(...normalized);
  }

  async subscribePresence(chatId) {
    const socket = this.assertConnected();
    if (typeof socket.presenceSubscribe !== 'function') {
      throw new Error('Presence subscribe is not available');
    }
    const normalizedChatId = normalizeJid(chatId);
    if (normalizedChatId) {
      const now = Date.now();
      if (!this.presenceSubscribedJids.has(normalizedChatId)
        && this.presenceSubscribedJids.size >= SEND_SAFETY.presenceSubscribeLimit) {
        // LRU-evict the least recently used subscription instead of failing:
        // the old hard cap made every further subscribe throw FOREVER (no code
        // path ever removed entries).
        let oldestKey = null;
        let oldestAt = Infinity;
        for (const [key, at] of this.presenceSubscribedJids.entries()) {
          if (Number(at) < oldestAt) { oldestAt = Number(at); oldestKey = key; }
        }
        if (oldestKey) {
          this.presenceSubscribedJids.delete(oldestKey);
          try {
            if (typeof socket.sendPresenceUpdate === 'function') {
              socket.sendPresenceUpdate('unavailable', oldestKey).catch(() => {});
            }
          } catch {}
        }
      }
      this.presenceSubscribedJids.set(normalizedChatId, now);
      if (isJidGroup(normalizedChatId)) this.lastPresenceSubscribedGroupJid = normalizedChatId;
    }
    await socket.presenceSubscribe(normalizedChatId);
  }

  async sendPresence(chatId, presence) {
    const socket = this.assertConnected();
    if (typeof socket.sendPresenceUpdate !== 'function') {
      throw new Error('Presence update is not available');
    }
    await socket.sendPresenceUpdate(String(presence || 'available'), normalizeJid(chatId));
  }

  async markChatRead(chatId, lastMessages) {
    const socket = this.assertConnected();
    if (typeof socket.chatModify !== 'function') {
      throw new Error('Mark read is not available yet');
    }
    if (!Array.isArray(lastMessages) || !lastMessages.length) {
      return;
    }
    try {
      await socket.chatModify({ markRead: true, lastMessages }, normalizeJid(chatId));
      return { skipped: false };
    } catch (error) {
      if (!isMissingAppStateKeyError(error)) throw error;
      return { skipped: true, reason: 'missing_app_state_key' };
    }
  }

  async markChatUnread(chatId, lastMessages) {
    const socket = this.assertConnected();
    if (typeof socket.chatModify !== 'function') {
      throw new Error('Mark unread is not available yet');
    }
    if (!Array.isArray(lastMessages) || !lastMessages.length) {
      throw new Error('Mark unread requires recent message anchors');
    }
    try {
      await socket.chatModify({ markRead: false, lastMessages }, normalizeJid(chatId));
      return { skipped: false };
    } catch (error) {
      if (!isMissingAppStateKeyError(error)) throw error;
      return { skipped: true, reason: 'missing_app_state_key' };
    }
  }

  async archiveChat(chatId, archive, lastMessages) {
    const socket = this.assertConnected();
    if (typeof socket.chatModify !== 'function') {
      throw new Error('Archive is not available yet');
    }
    if (!Array.isArray(lastMessages) || !lastMessages.length) {
      throw new Error('Archive requires recent message anchors');
    }

    await socket.chatModify({ archive: !!archive, lastMessages }, normalizeJid(chatId));
  }

  async pinChat(chatId, pin) {
    const socket = this.assertConnected();
    if (typeof socket.chatModify !== 'function') {
      throw new Error('Pin is not available yet');
    }
    await socket.chatModify({ pin: !!pin }, normalizeJid(chatId));
  }

  async muteChat(chatId, muteUntil) {
    const socket = this.assertConnected();
    if (typeof socket.chatModify !== 'function') {
      throw new Error('Mute is not available yet');
    }
    await socket.chatModify({ mute: muteUntil }, normalizeJid(chatId));
  }

  async updateBlockStatus(chatId, action) {
    const socket = this.assertConnected();
    if (typeof socket.updateBlockStatus !== 'function') {
      throw new Error('Block update is not available yet');
    }
    await socket.updateBlockStatus(normalizeJid(chatId), action);
  }

  async setDisappearingMessages(chatId, duration) {
    const content = { disappearingMessagesInChat: Number(duration || 0) };
    await this.queueConnectedSend(chatId, content, (socket) => socket.sendMessage(normalizeJid(chatId), content));
  }

  async clearChat(chatId, lastMessages) {
    const socket = this.assertConnected();
    if (typeof socket.chatModify !== 'function') {
      throw new Error('Chat clear is not available yet');
    }
    if (!Array.isArray(lastMessages) || !lastMessages.length) {
      throw new Error('Chat clear requires recent message anchors');
    }
    await socket.chatModify({ clear: true, lastMessages }, normalizeJid(chatId));
  }

  async reactToMessage(chatId, key, emoji) {
    const content = {
      react: {
        text: String(emoji || ''),
        key,
      },
    };
    return this.queueConnectedSend(chatId, content, (socket) => socket.sendMessage(normalizeJid(chatId), content));
  }

  async starMessage(chatId, messageId, fromMe, star) {
    const socket = this.assertConnected();
    if (typeof socket.chatModify !== 'function') {
      throw new Error('Star is not available yet');
    }
    await socket.chatModify({
      star: {
        messages: [{ id: String(messageId || '').trim(), fromMe: !!fromMe }],
        star: !!star,
      },
    }, normalizeJid(chatId));
  }

  async deleteMessage(chatId, key, timestampMs, deleteForEveryone) {
    if (deleteForEveryone) {
      const content = { delete: key };
      return this.queueConnectedSend(chatId, content, (socket) => socket.sendMessage(normalizeJid(chatId), content));
    }
    const socket = this.assertConnected();
    if (typeof socket.chatModify !== 'function') {
      throw new Error('Delete for me is not available yet');
    }
    await socket.chatModify({
      deleteForMe: {
        deleteMedia: false,
        key,
        timestamp: timestampSeconds(timestampMs),
      },
    }, normalizeJid(chatId));
    return null;
  }

  async forwardMessage(toChatId, rawMessage) {
    if (!rawMessage) {
      throw new Error('Message not found');
    }
    const content = { forward: rawMessage };
    return this.queueConnectedSend(toChatId, content, (socket) => socket.sendMessage(normalizeJid(toChatId), content));
  }

  applyLocalMessageEditProjection(result, fallbackKey, fallbackChatId) {
    const protocol = result?.message?.protocolMessage || null;
    if (!protocol || protocol.type !== proto?.Message?.ProtocolMessage?.Type?.MESSAGE_EDIT || !protocol.editedMessage) return;
    const targetKey = {
      ...(fallbackKey || {}),
      ...(protocol.key || {}),
    };
    const messageId = trimAutomationText(targetKey.id);
    const chatId = normalizeJid(targetKey.remoteJid || fallbackChatId || '');
    if (!messageId || !chatId) return;
    const timestampMs = eventTimestampMs(protocol.timestampMs) || Date.now();
    const payload = [{
      key: {
        ...targetKey,
        id: messageId,
        remoteJid: chatId,
      },
      update: {
        message: {
          editedMessage: {
            message: protocol.editedMessage,
          },
        },
        messageTimestamp: Math.floor(timestampMs / 1000),
      },
    }];
    const eventId = this.appendRawEvent('messages.update', payload);
    this.projectRawEvent('messages.update', payload, eventId);
    const messages = readModel.getMessagesByIds({ sessionId: this.sessionId, messageIds: [messageId] });
    wsManager.emitToSession(this.sessionId, 'message.update', { update: payload, messages });
  }

  async editMessageContent(chatId, key, content = {}, options = {}) {
    if (!key?.id) {
      throw new Error('messageId is required');
    }
    if (!content || typeof content !== 'object') {
      throw new Error('edit content is required');
    }
    const editContent = {
      ...content,
      edit: key,
    };
    const result = await this.queueConnectedSend(chatId, editContent, (socket) => socket.sendMessage(normalizeJid(chatId), editContent, options || {}));
    try {
      this.applyLocalMessageEditProjection(result, key, chatId);
    } catch {}
    return result;
  }

  async editMessage(chatId, key, text) {
    const nextText = String(text || '').trim();
    if (!nextText) {
      throw new Error('newText is required');
    }
    return this.editMessageContent(chatId, key, { text: nextText });
  }

  async updateChatProfilePicture(target, imageBuffer, remove = false) {
    const socket = this.assertConnected();
    const chatId = normalizeJid(target);
    if (!chatId) {
      throw new Error('groupId is required');
    }
    if (remove) {
      if (typeof socket.removeProfilePicture !== 'function') {
        throw new Error('Profile picture removal is not available yet');
      }
      await socket.removeProfilePicture(chatId);
      return { profilePicture: null, profilePicUrl: null };
    }
    if (typeof socket.updateProfilePicture !== 'function') {
      throw new Error('Profile picture updates are not available yet');
    }
    if (!imageBuffer || !Buffer.isBuffer(imageBuffer) || !imageBuffer.length) {
      throw new Error('imageData is required');
    }
    await socket.updateProfilePicture(chatId, imageBuffer);
    const url = await this.getProfilePictureUrl(chatId, 'image');
    return { profilePicture: url || null, profilePicUrl: url || null };
  }

  async downloadMedia(rawMessage) {
    const socket = this.assertConnected();
    if (!rawMessage) {
      throw new Error('Message not found');
    }
    const buffer = await downloadMediaMessage(rawMessage, 'buffer', {}, {
      logger: silentLogger,
      reuploadRequest: async (message) => {
        if (typeof socket.updateMediaMessage !== 'function') {
          return message;
        }
        return socket.updateMediaMessage(message);
      },
    });
    return Buffer.from(buffer);
  }

  invalidateAutomationFlowCache() {
    this.automationFlowCache = { loadedAt: 0, flows: [] };
  }

  getEnabledAutomationFlows(options = {}) {
    const db = globalDb.getDb();
    if (!db) return [];
    const now = Date.now();
    const cached = this.automationFlowCache || { loadedAt: 0, flows: [] };
    if (!options?.force && cached.loadedAt > 0 && now - cached.loadedAt <= AUTOMATION_FLOW_CACHE_TTL_MS) {
      return cached.flows;
    }
    try {
      // Session-irrespective automations: this device runs its OWN flows plus
      // every workspace flow (session_id = ''). WhatsApp is one part of the
      // flow — the workspace scope rides on whichever devices are connected.
      const rows = db.prepare(
        "SELECT id, session_id, name, enabled, definition, trigger_count, last_triggered FROM automation_flows WHERE (session_id = ? OR session_id = '') AND enabled = 1 ORDER BY id ASC"
      ).all(this.sessionId);
      const flows = rows.map((row) => {
        const definition = parseAutomationJson(row.definition, { nodes: [], edges: [] }) || { nodes: [], edges: [] };
        const automationGraph = buildAutomationGraph(definition);
        return {
          ...row,
          definition,
          _automationGraph: automationGraph,
          _triggerTypes: automationGraph.triggerTypes,
        };
      });
      this.automationFlowCache = { loadedAt: now, flows };
      return flows;
    } catch (error) {
      this.invalidateAutomationFlowCache();
      this.appendRawEvent('automation.flow.load.error', { message: error?.message || String(error) });
      return [];
    }
  }

  updateAutomationFlowStats(flowId, matched = true) {
    const db = globalDb.getDb();
    if (!db || !flowId) return;
    try {
      db.prepare(
        'UPDATE automation_flows SET last_triggered = ?, trigger_count = trigger_count + ? WHERE id = ?'
      ).run(Date.now(), matched ? 1 : 0, flowId);
    } catch (error) {
      this.appendRawEvent('automation.flow.stats.error', { flowId, message: error?.message || String(error) });
    }
  }

  logAutomationFlowRun(flowId, chatId, matched, actionResult) {
    const db = globalDb.getLogsDb();
    if (!db || !flowId) return;
    try {
      db.prepare(
        'INSERT INTO automation_logs (rule_id, session_id, chat_id, ts, matched, action_result) VALUES (?,?,?,?,?,?)'
      ).run(-Math.abs(Number(flowId) || 0), this.sessionId, trimAutomationText(chatId) || null, Date.now(), matched ? 1 : 0, trimAutomationText(actionResult) || null);
      globalDb.pruneLogTable(db, 'automation_logs');
    } catch (error) {
      this.appendRawEvent('automation.flow.log.error', { flowId, message: error?.message || String(error) });
    }
  }

  logAutomationRunDetail(flow = {}, triggerType = '', payload = {}, result = {}, source = 'live') {
    const db = globalDb.getLogsDb();
    const flowId = Number(flow?.id || 0) || 0;
    if (!db || !flowId) return;
    const createdAt = Date.now();
    const safePayload = compactAutomationLogValue(payload || {}, 'payload');
    const safeResult = compactAutomationRunResultForLog(result || {});
    const executions = Array.isArray(result?.executions) ? result.executions : [];
    const passed = executions.filter((entry) => entry?.pass !== false).length;
    const stopped = Math.max(0, executions.length - passed);
    const summary = executions.length
      ? `${executions.length} steps, ${passed} passed, ${stopped} stopped`
      : trimAutomationText(result?.status || 'no steps');
    try {
      db.prepare(`
        INSERT INTO automation_run_logs
          (flow_id, session_id, flow_name, trigger_type, source, status, matched, chat_id, sender, summary, payload_json, result_json, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        flowId,
        this.sessionId,
        trimAutomationText(flow?.name || ''),
        trimAutomationText(triggerType || result?.triggerType || ''),
        trimAutomationText(source || 'live') || 'live',
        trimAutomationText(result?.status || ''),
        result?.matched === false ? 0 : 1,
        trimAutomationText(payload?.chatId || payload?.remoteJid || result?.chatId || '') || null,
        trimAutomationText(payload?.sender || payload?.participant || '') || null,
        summary,
        safeAutomationJson(safePayload),
        safeAutomationJson(safeResult),
        createdAt,
      );
      db.prepare(`
        DELETE FROM automation_run_logs
        WHERE flow_id = ?
          AND id NOT IN (
            SELECT id FROM automation_run_logs
            WHERE flow_id = ?
            ORDER BY id DESC
            LIMIT ?
          )
      `).run(flowId, flowId, AUTOMATION_RUN_LOG_MAX);
      globalDb.pruneLogTable(db, 'automation_run_logs');
    } catch (error) {
      this.appendRawEvent('automation.run.log.error', { flowId, message: error?.message || String(error) });
    }
  }

  automationPendingContextKey(outputs = {}) {
    const chatId = normalizeJid(outputs.chatId || outputs.remoteJid || outputs.from || '');
    const senderJid = normalizeJid(outputs.sender || outputs.participant || outputs.contactId || '');
    const senderPhone = normalizeAutomationPhone(outputs.phone || outputs.senderPhone || senderJid || chatId);
    return {
      chatId,
      senderKey: senderJid || senderPhone || chatId || 'unknown',
    };
  }

  automationPendingContextStoredScope(row = {}) {
    return {
      chatId: normalizeJid(row.chat_id || row.chatId || ''),
      senderKey: trimAutomationText(row.sender_key || row.senderKey || ''),
    };
  }

  automationHydratePendingContextRow(row = {}, outputs = {}) {
    const payload = parseAutomationJson(row?.payload, null);
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return null;
    const contextKey = normalizeAutomationContextKey(row.context_key);
    const scope = this.automationPendingContextStoredScope(row);
    return {
      ...payload,
      contextKey,
      updatedAt: payload.updatedAt || row.updated_at || null,
      _pendingScope: scope,
    };
  }

  deleteAutomationPendingContextRow(flowId, scope = {}, contextKey = '') {
    const db = this.automationPendingContextDb();
    const numericFlowId = Number(flowId) || 0;
    const chatId = normalizeJid(scope.chatId || '');
    const senderKey = trimAutomationText(scope.senderKey || '');
    const normalizedContextKey = normalizeAutomationContextKey(contextKey);
    if (!db || !numericFlowId || !chatId || !senderKey || !normalizedContextKey) return 0;
    const result = db.prepare(`
      DELETE FROM automation_pending_context
      WHERE session_id = ? AND flow_id = ? AND chat_id = ? AND sender_key = ? AND context_key = ?
    `).run(this.sessionId, numericFlowId, chatId, senderKey, normalizedContextKey);
    return Number(result?.changes || 0);
  }

  candidateAutomationPendingContextRows(flowId, scope = {}, options = {}) {
    const db = this.automationPendingContextDb();
    const numericFlowId = Number(flowId) || 0;
    const chatId = normalizeJid(scope.chatId || '');
    const senderKey = trimAutomationText(scope.senderKey || '');
    if (!db || !numericFlowId || !chatId || !senderKey) return [];
    if (!options?.allowCrossChat || isJidGroup(chatId)) return [];
    try {
      return db.prepare(`
        SELECT chat_id, sender_key, context_key, payload, updated_at
        FROM automation_pending_context
        WHERE session_id = ? AND flow_id = ? AND sender_key = ? AND chat_id <> ? AND context_key NOT LIKE 'once:%'
        ORDER BY updated_at DESC
        LIMIT 25
      `).all(this.sessionId, numericFlowId, senderKey, chatId)
        .filter((row) => isJidGroup(normalizeJid(row.chat_id || '')));
    } catch (error) {
      this.appendRawEvent('automation.pending.cross_chat.list.error', { flowId: numericFlowId, chatId, senderKey, message: error?.message || String(error) });
      return [];
    }
  }

  getAutomationHttpCacheEntry(key = '') {
    const cacheKey = trimAutomationText(key);
    if (!cacheKey || !this.automationHttpCache) return null;
    const entry = this.automationHttpCache.get(cacheKey);
    if (!entry) return null;
    const now = Date.now();
    if (Number(entry.expiresAt || 0) <= now) {
      this.automationHttpCache.delete(cacheKey);
      return null;
    }
    entry.lastUsedAt = now;
    return cloneAutomationHttpCacheValue(entry.value);
  }

  setAutomationHttpCacheEntry(key = '', value = {}, ttlMs = 0) {
    const cacheKey = trimAutomationText(key);
    const ttl = Math.min(Math.max(Number(ttlMs) || 0, 0), AUTOMATION_HTTP_CACHE_MAX_TTL_MS);
    if (!cacheKey || ttl <= 0 || !this.automationHttpCache) return;
    const now = Date.now();
    this.automationHttpCache.set(cacheKey, {
      value: cloneAutomationHttpCacheValue(value),
      cachedAt: now,
      lastUsedAt: now,
      expiresAt: now + ttl,
    });
    while (this.automationHttpCache.size > AUTOMATION_HTTP_CACHE_MAX_ENTRIES) {
      const oldest = [...this.automationHttpCache.entries()]
        .sort((a, b) => Number(a[1]?.lastUsedAt || a[1]?.cachedAt || 0) - Number(b[1]?.lastUsedAt || b[1]?.cachedAt || 0))[0];
      if (!oldest) break;
      this.automationHttpCache.delete(oldest[0]);
    }
  }

  automationPendingContextDb() {
    return globalDb.getDb();
  }

  automationContextKey(outputs = {}) {
    return normalizeAutomationContextKey(outputs.contextKey || outputs.pendingContextKey || outputs.automationContextKey || 'default');
  }

  automationContextTtlMinutes(outputs = {}) {
    return normalizeAutomationContextTtlMinutes(outputs.contextTtlMinutes || outputs.pendingContextTtlMinutes || outputs.automationContextTtlMinutes || 10);
  }

  automationFlowContextOptions(flow = {}, outputs = {}) {
    const definition = flow?.definition && typeof flow.definition === 'object' ? flow.definition : {};
    const settings = definition.settings && typeof definition.settings === 'object' ? definition.settings : {};
    const contextSettings = settings.context && typeof settings.context === 'object' ? settings.context : {};
    const baseOutputs = outputs || {};
    const rawKey = trimAutomationText(contextSettings.key || contextSettings.contextKey || 'default');
    let contextKey = rawKey || 'default';
    if (rawKey) {
      try {
        contextKey = resolveAutomationTemplateValue(rawKey, baseOutputs, (pathExpr) => this.resolveAutomationSpecialValue(pathExpr, baseOutputs));
      } catch {
        contextKey = rawKey;
      }
    }
    const ttlMinutes = normalizeAutomationContextTtlMinutes(contextSettings.ttlMinutes || contextSettings.lifetimeMinutes || contextSettings.ttl || 10);
    return {
      contextKey: normalizeAutomationContextKey(contextKey),
      contextTtlMinutes: ttlMinutes,
    };
  }

  automationFlowScopedVariables(flow = {}) {
    const definition = flow?.definition && typeof flow.definition === 'object' ? flow.definition : {};
    const settings = definition.settings && typeof definition.settings === 'object' ? definition.settings : {};
    return normalizeAutomationFlowVariables(settings);
  }

  getAutomationPendingContexts(flowId, outputs = {}) {
    const db = this.automationPendingContextDb();
    const numericFlowId = Number(flowId) || 0;
    if (!db || !numericFlowId) return {};
    const { chatId, senderKey } = this.automationPendingContextKey(outputs);
    if (!chatId || !senderKey) return {};
    const now = Date.now();
    try {
      db.prepare('DELETE FROM automation_pending_context WHERE expires_at IS NOT NULL AND expires_at < ?').run(now);
      const rows = db.prepare(`
        SELECT context_key, payload, updated_at
        FROM automation_pending_context
        WHERE session_id = ? AND flow_id = ? AND chat_id = ? AND sender_key = ?
      `).all(this.sessionId, numericFlowId, chatId, senderKey);
      const candidateRows = outputs.allowPendingContextFallback
        ? rows.concat(this.candidateAutomationPendingContextRows(numericFlowId, { chatId, senderKey }, { allowCrossChat: true }))
        : rows;
      const contexts = {};
      for (const row of candidateRows || []) {
        const payload = this.automationHydratePendingContextRow({ chat_id: row.chat_id || chatId, sender_key: row.sender_key || senderKey, ...row }, outputs);
        if (payload) {
          const contextKey = payload.contextKey;
          const scope = payload._pendingScope || { chatId, senderKey };
          const invalidReason = automationPendingInvalidationReason(payload, outputs);
          if (invalidReason) {
            this.deleteAutomationPendingContextRow(numericFlowId, scope, contextKey);
            this.appendRawEvent('automation.pending.invalidate', { flowId: numericFlowId, chatId: scope.chatId, senderKey: scope.senderKey, contextKey, reason: invalidReason });
            continue;
          }
          if (!contexts[contextKey]) {
            contexts[contextKey] = payload;
          }
        }
      }
      return contexts;
    } catch (error) {
      this.appendRawEvent('automation.pending.list.error', { flowId: numericFlowId, chatId, senderKey, message: error?.message || String(error) });
      return {};
    }
  }

  getAutomationPendingContext(flowId, outputs = {}) {
    const db = this.automationPendingContextDb();
    const numericFlowId = Number(flowId) || 0;
    if (!db || !numericFlowId) return null;
    const { chatId, senderKey } = this.automationPendingContextKey(outputs);
    if (!chatId || !senderKey) return null;
    const contextKey = this.automationContextKey(outputs);
    const now = Date.now();
    try {
      db.prepare('DELETE FROM automation_pending_context WHERE expires_at IS NOT NULL AND expires_at < ?').run(now);
      const row = db.prepare(`
        SELECT chat_id, sender_key, context_key, payload, updated_at
        FROM automation_pending_context
        WHERE session_id = ? AND flow_id = ? AND chat_id = ? AND sender_key = ? AND context_key = ?
      `).get(this.sessionId, numericFlowId, chatId, senderKey, contextKey);
      const payload = this.automationHydratePendingContextRow(row, outputs);
      if (payload) {
        const invalidReason = automationPendingInvalidationReason(payload, outputs);
        if (invalidReason) {
          this.deleteAutomationPendingContextRow(numericFlowId, payload._pendingScope || { chatId, senderKey }, contextKey);
          this.appendRawEvent('automation.pending.invalidate', { flowId: numericFlowId, chatId, senderKey, contextKey, reason: invalidReason });
        } else {
          return payload;
        }
      }
      if (!outputs.allowPendingContextFallback) return null;

      const rows = db.prepare(`
        SELECT chat_id, sender_key, context_key, payload, updated_at
        FROM automation_pending_context
        WHERE session_id = ? AND flow_id = ? AND chat_id = ? AND sender_key = ?
        ORDER BY updated_at DESC
      `).all(this.sessionId, numericFlowId, chatId, senderKey)
        .concat(this.candidateAutomationPendingContextRows(numericFlowId, { chatId, senderKey }, { allowCrossChat: true }));
      let best = null;
      for (const candidateRow of rows || []) {
        const candidateKey = normalizeAutomationContextKey(candidateRow.context_key);
        const candidate = this.automationHydratePendingContextRow(candidateRow, outputs);
        if (!candidate) continue;
        const candidateScope = candidate._pendingScope || { chatId, senderKey };
        if (candidateKey === contextKey && candidateScope.chatId === chatId && candidateScope.senderKey === senderKey) continue;
        const score = automationPendingContextMatchScore(candidate, outputs);
        if (score < 0) {
          this.deleteAutomationPendingContextRow(numericFlowId, candidateScope, candidateKey);
          this.appendRawEvent('automation.pending.invalidate', { flowId: numericFlowId, chatId: candidateScope.chatId, senderKey: candidateScope.senderKey, contextKey: candidateKey, reason: 'fallback_new_topic' });
          continue;
        }
        const comparable = {
          payload: candidate,
          score,
          updatedAt: Number(candidateRow.updated_at || 0) || 0,
        };
        if (!best || comparable.score > best.score || (comparable.score === best.score && comparable.updatedAt > best.updatedAt)) {
          best = comparable;
        }
      }
      return best?.payload || null;
    } catch (error) {
      this.appendRawEvent('automation.pending.load.error', { flowId: numericFlowId, chatId, senderKey, contextKey, message: error?.message || String(error) });
      return null;
    }
  }

  saveAutomationPendingContext(flowId, outputs = {}, payload = {}) {
    const db = this.automationPendingContextDb();
    const numericFlowId = Number(flowId) || 0;
    if (!db || !numericFlowId || !payload || typeof payload !== 'object') return;
    const { chatId, senderKey } = this.automationPendingContextKey(outputs);
    if (!chatId || !senderKey) return;
    const contextKey = this.automationContextKey(outputs);
    const now = Date.now();
    const expiresAt = now + this.automationContextTtlMinutes(outputs) * 60 * 1000;
    try {
      db.prepare(`
        INSERT INTO automation_pending_context (session_id, flow_id, chat_id, sender_key, context_key, payload, updated_at, expires_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(session_id, flow_id, chat_id, sender_key, context_key)
        DO UPDATE SET payload = excluded.payload, updated_at = excluded.updated_at, expires_at = excluded.expires_at
      `).run(this.sessionId, numericFlowId, chatId, senderKey, contextKey, JSON.stringify({ ...payload, contextKey }), now, expiresAt);
    } catch (error) {
      this.appendRawEvent('automation.pending.save.error', { flowId: numericFlowId, chatId, senderKey, contextKey, message: error?.message || String(error) });
    }
  }

  clearAutomationPendingContext(flowId, outputs = {}) {
    const db = this.automationPendingContextDb();
    const numericFlowId = Number(flowId) || 0;
    if (!db || !numericFlowId) return 0;
    const pendingScope = outputs?.pendingContext && typeof outputs.pendingContext === 'object'
      ? outputs.pendingContext._pendingScope
      : null;
    const resolvedScope = pendingScope?.chatId && pendingScope?.senderKey
      ? { chatId: normalizeJid(pendingScope.chatId), senderKey: trimAutomationText(pendingScope.senderKey) }
      : this.automationPendingContextKey(outputs);
    const { chatId, senderKey } = resolvedScope;
    if (!chatId || !senderKey) return 0;
    const clearAll = automationClearAllPendingContextsRequested(outputs);
    const contextKey = clearAll ? '*' : this.automationContextKey(outputs);
    try {
      if (clearAll) {
        const result = db.prepare(`
          DELETE FROM automation_pending_context
          WHERE session_id = ? AND flow_id = ? AND chat_id = ? AND sender_key = ?
        `).run(this.sessionId, numericFlowId, chatId, senderKey);
        return Number(result?.changes || 0);
      }
      const result = db.prepare(`
        DELETE FROM automation_pending_context
        WHERE session_id = ? AND flow_id = ? AND chat_id = ? AND sender_key = ? AND context_key = ?
      `).run(this.sessionId, numericFlowId, chatId, senderKey, contextKey);
      return Number(result?.changes || 0);
    } catch (error) {
      this.appendRawEvent('automation.pending.clear.error', { flowId: numericFlowId, chatId, senderKey, contextKey, message: error?.message || String(error) });
      return 0;
    }
  }

  syncAutomationPendingContext(flowId, triggerOutputs = {}, runExecutions = []) {
    const aiEntries = (Array.isArray(runExecutions) ? runExecutions : [])
      .filter((entry) => AUTOMATION_AI_GENERATE_ACTIONS.has(entry?.nodeType) && entry?.producedOutputs?.responseJson);
    const consumedPendingContext = triggerOutputs?.pendingContext && typeof triggerOutputs.pendingContext === 'object';
    if (!aiEntries.length) {
      if (consumedPendingContext && automationRunHasCompletionTarget(runExecutions)) {
        const consumedContextKey = trimAutomationText(triggerOutputs?.pendingContext?.contextKey);
        this.clearAutomationPendingContext(flowId, consumedContextKey ? { ...triggerOutputs, contextKey: consumedContextKey } : triggerOutputs);
      }
      return;
    }
    const lastAi = aiEntries[aiEntries.length - 1];
    const responseJson = lastAi.producedOutputs.responseJson;
    const route = trimAutomationText(responseJson?.route).toLowerCase();
    const missingCount = automationMissingFieldCount(responseJson);
    const typedContextKey = automationTypedContextKey(this.automationContextKey(triggerOutputs), responseJson, lastAi.producedOutputs || {});
    const consumedContextKey = trimAutomationText(triggerOutputs?.pendingContext?.contextKey);
    const contextAction = automationPendingContextAction(responseJson);
    const usedPendingContext = contextAction !== 'new_topic';
    const clearOutputs = consumedContextKey
      ? { ...triggerOutputs, contextKey: consumedContextKey }
      : { ...triggerOutputs, contextKey: typedContextKey };
    if (route === 'ask_followup' && missingCount > 0) {
      const pendingIntent = automationBuildPendingIntent(triggerOutputs, responseJson);
      this.saveAutomationPendingContext(flowId, { ...triggerOutputs, contextKey: typedContextKey }, {
        flowId: Number(flowId) || 0,
        contextKey: typedContextKey,
        baseContextKey: this.automationContextKey(triggerOutputs),
        nodeId: lastAi.nodeId,
        nodeLabel: lastAi.nodeLabel,
        route,
        type: trimAutomationText(responseJson.type || responseJson.aiType || lastAi.producedOutputs.aiType),
        responseJson,
        data: responseJson.data && typeof responseJson.data === 'object' ? responseJson.data : {},
        missing: responseJson.missing || null,
        intent: pendingIntent,
        topicTokens: pendingIntent.topicTokens,
        missingFields: pendingIntent.missingFields,
        originalText: trimAutomationText(triggerOutputs.text || triggerOutputs.caption || ''),
        chatId: triggerOutputs.chatId || '',
        sender: triggerOutputs.sender || '',
        updatedAt: Date.now(),
      });
      if (consumedPendingContext && contextAction === 'use_pending' && consumedContextKey && consumedContextKey !== typedContextKey) {
        this.clearAutomationPendingContext(flowId, { ...triggerOutputs, contextKey: consumedContextKey });
      }
      return;
    }
    if (consumedPendingContext && usedPendingContext && automationRunHasCompletionTarget(runExecutions)) {
      this.clearAutomationPendingContext(flowId, clearOutputs);
      return;
    }
    if (((route && route !== 'ask_followup') || missingCount === 0) && (!consumedPendingContext || usedPendingContext)) {
      this.clearAutomationPendingContext(flowId, clearOutputs);
    }
  }

  getAutomationOwnerContext() {
    let ownerJid = '';
    try {
      ownerJid = normalizeJid(this.getSelfJid());
    } catch {}
    const ownerPhone = normalizeAutomationPhone(ownerJid || this.phoneNumber || this.userId);
    return { ownerJid, ownerPhone };
  }

  getAutomationOwnerAliasValues(ownerJid = '', ownerPhone = '', chatId = '') {
    const aliases = new Set();
    const add = (value) => {
      const text = trimAutomationText(value);
      if (!text) return;
      aliases.add(text);
      const jid = normalizeJid(text);
      if (jid) aliases.add(jid);
      const phone = normalizeAutomationPhone(text);
      if (phone) {
        aliases.add(phone);
        aliases.add(`${phone}@s.whatsapp.net`);
      }
    };
    add(ownerJid);
    add(ownerPhone);
    const ownerValues = [...aliases].filter(Boolean);
    if (!ownerValues.length || !this.db) return aliases;
    const selectAliases = (sql, values) => {
      for (const value of values) {
        try {
          for (const row of this.stmt(sql).all(value, value, value, value, normalizeAutomationPhone(value))) {
            add(row.contact_uid);
            add(row.canonical_jid);
            add(row.pn_jid);
            add(row.lid_jid);
            add(row.phone);
            add(row.participant_jid);
            add(row.participant_lid);
            add(row.participant_pn_jid);
            add(row.participant_phone);
          }
        } catch {}
      }
    };
    selectAliases(`
      SELECT contact_uid, canonical_jid, pn_jid, lid_jid, phone
      FROM proj_contact_unified
      WHERE contact_uid = ? OR canonical_jid = ? OR pn_jid = ? OR lid_jid = ? OR phone = ?
      LIMIT 20
    `, ownerValues);
    const groupSql = trimAutomationText(chatId)
      ? `
        SELECT participant_jid, participant_lid, participant_pn_jid, participant_phone
        FROM proj_group_participant
        WHERE group_jid = ? AND (participant_jid = ? OR participant_lid = ? OR participant_pn_jid = ? OR participant_phone = ?)
        LIMIT 20
      `
      : '';
    if (groupSql) {
      for (const value of ownerValues) {
        try {
          for (const row of this.stmt(groupSql).all(normalizeJid(chatId), value, value, value, normalizeAutomationPhone(value))) {
            add(row.participant_jid);
            add(row.participant_lid);
            add(row.participant_pn_jid);
            add(row.participant_phone);
          }
        } catch {}
      }
    }
    for (const value of ownerValues) {
      try {
        for (const row of this.stmt(`
          SELECT participant_jid, participant_lid, participant_pn_jid, participant_phone
          FROM proj_group_participant
          WHERE participant_jid = ? OR participant_lid = ? OR participant_pn_jid = ? OR participant_phone = ?
          LIMIT 50
        `).all(value, value, value, normalizeAutomationPhone(value))) {
          add(row.participant_jid);
          add(row.participant_lid);
          add(row.participant_pn_jid);
          add(row.participant_phone);
        }
      } catch {}
    }
    return aliases;
  }

  automationMentionedOwner(mentionedJids = [], ownerJid = '', ownerPhone = '', chatId = '') {
    const mentioned = (Array.isArray(mentionedJids) ? mentionedJids : [])
      .map((jid) => normalizeJid(jid))
      .filter(Boolean);
    if (!mentioned.length) return false;
    const aliases = this.getAutomationOwnerAliasValues(ownerJid, ownerPhone, chatId);
    const aliasList = [...aliases].map((value) => normalizeJid(value) || trimAutomationText(value)).filter(Boolean);
    return mentioned.some((jid) => aliasList.some((alias) => (
      jid === alias
      || areJidsSameUser(jid, alias)
      || (!!normalizeAutomationPhone(jid) && normalizeAutomationPhone(jid) === normalizeAutomationPhone(alias))
    )));
  }

  getAutomationIdentityAliasValues(value = '', chatId = '') {
    const aliases = new Set();
    const add = (entry) => {
      const text = trimAutomationText(entry);
      if (!text) return;
      aliases.add(text);
      const jid = normalizeJid(text);
      if (jid) aliases.add(jid);
      const phone = normalizeAutomationPhone(text);
      if (phone) {
        aliases.add(phone);
        aliases.add(`${phone}@s.whatsapp.net`);
      }
    };
    add(value);
    const seedValues = [...aliases].filter(Boolean);
    if (!seedValues.length || !this.db) return aliases;
    for (const seed of seedValues) {
      const phone = normalizeAutomationPhone(seed);
      try {
        for (const row of this.stmt(`
          SELECT contact_uid, canonical_jid, pn_jid, lid_jid, phone
          FROM proj_contact_unified
          WHERE contact_uid = ? OR canonical_jid = ? OR pn_jid = ? OR lid_jid = ? OR phone = ?
          LIMIT 20
        `).all(seed, seed, seed, seed, phone)) {
          add(row.contact_uid);
          add(row.canonical_jid);
          add(row.pn_jid);
          add(row.lid_jid);
          add(row.phone);
        }
      } catch {}
      try {
        const groupJid = normalizeJid(chatId);
        const rows = groupJid
          ? this.stmt(`
            SELECT participant_jid, participant_lid, participant_pn_jid, participant_phone
            FROM proj_group_participant
            WHERE group_jid = ? AND (participant_jid = ? OR participant_lid = ? OR participant_pn_jid = ? OR participant_phone = ?)
            LIMIT 20
          `).all(groupJid, seed, seed, seed, phone)
          : this.stmt(`
            SELECT participant_jid, participant_lid, participant_pn_jid, participant_phone
            FROM proj_group_participant
            WHERE participant_jid = ? OR participant_lid = ? OR participant_pn_jid = ? OR participant_phone = ?
            LIMIT 20
          `).all(seed, seed, seed, phone);
        for (const row of rows) {
          add(row.participant_jid);
          add(row.participant_lid);
          add(row.participant_pn_jid);
          add(row.participant_phone);
        }
      } catch {}
    }
    return aliases;
  }

  automationValuesEqualWithAliases(left, right, chatId = '') {
    if (automationValuesEqual(left, right)) return true;
    const leftAliases = [...this.getAutomationIdentityAliasValues(left, chatId)];
    const rightAliases = [...this.getAutomationIdentityAliasValues(right, chatId)];
    return leftAliases.some((leftAlias) => rightAliases.some((rightAlias) => automationValuesEqual(leftAlias, rightAlias)));
  }

  normalizeAutomationAiResponseJson(responseJson = null, context = {}) {
    return normalizeAutomationBloodAiResponse(normalizeAutomationProfessionalAiResponse(automationNormalizeAiResponseEnvelope(responseJson, context), context), context);
  }

  buildAutomationAiModuleRequest(context = {}, nodeData = {}) {
    return buildAutomationAiModuleRequest(context, nodeData);
  }

  parseAutomationAiResponseText(value, fallback = null) {
    return parseAutomationJson(value, fallback);
  }

  extractAutomationAiProviderText(data = null) {
    return automationAiTextFromProviderResponse(data);
  }

  buildAutomationPlainTextAiFallback(aiText = '', context = {}) {
    return automationPlainTextAiFallbackResponse(aiText, context);
  }

  getAutomationAiConfig(context = {}) {
    const provider = normalizeAutomationAiProvider(context.aiProvider || context.provider || 'openai');
    const providerConfig = AUTOMATION_AI_PROVIDER_CONFIG[provider] || AUTOMATION_AI_PROVIDER_CONFIG.openai;
    const apiKey = trimAutomationText(context.apiKey || context.openAiApiKey || context.aiApiKey || '');
    const accountId = trimAutomationText(context.accountId || context.cloudflareAccountId || '');
    const model = trimAutomationText(context.model || providerConfig.defaultModel) || providerConfig.defaultModel;
    const maxTokens = normalizeAutomationAiMaxTokens(context.maxTokens || context.max_tokens);
    const temperature = normalizeAutomationAiTemperature(context.temperature);
    const responseFormat = normalizeAutomationAiResponseFormat(context.responseFormat, context.prompt);
    return { provider, providerLabel: providerConfig.label, apiKey, accountId, model, maxTokens, temperature, responseFormat };
  }

  resolveAutomationSpecialValue(pathExpr, context = {}) {
    const key = normalizeAutomationCompareValue(pathExpr).replace(/_/g, ' ');
    if (key === 'owner jid') return context.ownerJid || this.getAutomationOwnerContext().ownerJid || '';
    if (key === 'owner phone') return context.ownerPhone || this.getAutomationOwnerContext().ownerPhone || '';
    if (key === 'current date' || key === 'today') return automationLocalDateString(0);
    if (key === 'tomorrow') return automationLocalDateString(1);
    if (key === 'current timestamp') return Date.now();
    if (key === 'all contacts' || key === 'saved contacts') {
      return automationContactDirectoryValues(readModel.getContactDirectoryForSession(this.sessionId));
    }
    if (key === 'all chats') {
      // Short TTL cache: flow evaluations rebuilt the FULL chat list (the
      // heaviest read endpoint) on every evaluation with {{all_chats}}.
      const now = Date.now();
      const cached = this.__allChatsSpecialCache;
      if (cached && now - cached.at < 30000) return cached.value;
      let value = [];
      try {
        value = automationEntityIdentifierValues(readModel.listChats({ sessionId: this.sessionId, user: null, type: 'all', limit: 5000, offset: 0 })?.chats || []);
      } catch {
        value = [];
      }
      this.__allChatsSpecialCache = { at: now, value };
      return value;
    }
    if (key === 'all groups') {
      try {
        return automationEntityIdentifierValues(readModel.listGroups({ sessionId: this.sessionId, user: null }) || []);
      } catch {
        return [];
      }
    }
    if (key === 'communitygroups' || key === 'community groups' || key === 'community group jids' || key === 'community groups jids') {
      const communityJid = normalizeJid(
        context.communityId
        || context.targetCommunityId
        || context.communityJid
        || context.targetCommunityJid
        || context.community?.id
        || context.community?.jid
        || ''
      );
      return this.getAutomationCommunityGroupJids(communityJid);
    }
    return undefined;
  }

  buildAutomationTriggerEntries(rawEventName, payload) {
    const now = Date.now();
    const sessionId = this.sessionId;
    const { ownerJid, ownerPhone } = this.getAutomationOwnerContext();
    const entries = [];
    const add = (triggerType, outputs) => {
      const normalized = normalizeAutomationTriggerType(triggerType);
      if (!normalized) return;
      entries.push({
        triggerType: normalized,
        outputs: {
          sessionId,
          event: rawEventName,
          timestamp: now,
          ownerJid,
          ownerPhone,
          ...outputs,
        },
      });
    };

    if (rawEventName === 'webhook') {
      const webhookPayload = payload?.webhook || payload || {};
      add('trigger_webhook', {
        payload: webhookPayload,
        chatId: trimAutomationText(webhookPayload.chatId),
        sender: normalizeJid(webhookPayload.sender || webhookPayload.from || ''),
        text: trimAutomationText(webhookPayload.text || webhookPayload.message || webhookPayload.body),
        phone: normalizeAutomationPhone(webhookPayload.sender || webhookPayload.phone),
      });
      return entries;
    }

    if (['wordpress', 'buddypress', 'woocommerce'].includes(rawEventName)) {
      const eventPayload = payload?.[rawEventName] || payload || {};
      const data = eventPayload?.data && typeof eventPayload.data === 'object' ? eventPayload.data : {};
      const eventName = trimAutomationText(eventPayload.event || eventPayload.eventName || data.event || '');
      const source = trimAutomationText(eventPayload.source || rawEventName);
      const summary = trimAutomationText(eventPayload.summary || eventPayload.text || data.summary || '');
      const site = eventPayload.site && typeof eventPayload.site === 'object' ? eventPayload.site : {};
      const rawOutputs = {
        payload: eventPayload,
        event: eventName || rawEventName,
        eventName,
        source,
        site,
        summary,
        text: trimAutomationText(eventPayload.text || summary || data.message || data.content),
        entityId: trimAutomationText(data.entityId || data.id || data.post_id || data.comment_id || data.order_id || data.activity_id || data.message_id || ''),
        userId: trimAutomationText(data.user_id || data.userId || data.customer_id || data.customerId || ''),
        postId: trimAutomationText(data.post_id || data.postId || ''),
        commentId: trimAutomationText(data.comment_id || data.commentId || ''),
        orderId: trimAutomationText(data.order_id || data.orderId || ''),
        customerId: trimAutomationText(data.customer_id || data.customerId || ''),
        activityId: trimAutomationText(data.activity_id || data.activityId || ''),
        friendshipId: trimAutomationText(data.friendship_id || data.friendshipId || ''),
        messageId: trimAutomationText(data.message_id || data.messageId || data.id || ''),
        email: trimAutomationText(data.email || eventPayload.email || ''),
        phone: normalizeAutomationPhone(data.phone || eventPayload.phone || ''),
        total: data.total ?? '',
        currency: trimAutomationText(data.currency || ''),
        status: trimAutomationText(data.status || ''),
        oldStatus: trimAutomationText(data.old_status || data.oldStatus || ''),
        newStatus: trimAutomationText(data.new_status || data.newStatus || ''),
      };
      if (rawEventName === 'wordpress') rawOutputs.rawWordPress = eventPayload;
      if (rawEventName === 'buddypress') rawOutputs.rawBuddyPress = eventPayload;
      if (rawEventName === 'woocommerce') rawOutputs.rawWooCommerce = eventPayload;
      add(`trigger_${rawEventName}`, rawOutputs);
      return entries;
    }

    if (rawEventName === 'messages.upsert') {
      const normalizedMessages = Array.isArray(payload?.messages) ? payload.messages : [];
      for (const message of normalizedMessages) {
        const root = normalizeMessageContent(message?.raw?.message) || message?.raw?.message || {};
        const contentType = getContentType(root) || message?.type || '';
        const mentionedJids = [
          ...(Array.isArray(message?.mentionedJids) ? message.mentionedJids : []),
          ...(Array.isArray(message?.mentions) ? message.mentions : []),
          ...(Array.isArray(root?.extendedTextMessage?.contextInfo?.mentionedJid) ? root.extendedTextMessage.contextInfo.mentionedJid : []),
          ...(Array.isArray(root?.conversation?.contextInfo?.mentionedJid) ? root.conversation.contextInfo.mentionedJid : []),
        ].map((value) => normalizeJid(value)).filter(Boolean);
        const outputChatId = normalizeJid(message?.chatId || message?.key?.remoteJid);
        const outputSender = normalizeJid(message?.sender || message?.key?.participant || message?.key?.remoteJid);
        const outputIsGroup = !!message?.isGroup || isJidGroup(outputChatId);
        let outputPhone = normalizeAutomationPhone(message?.senderPhone || message?.phone || message?.sender);
        if (!outputPhone && outputIsGroup && outputSender) {
          outputPhone = [...this.getAutomationIdentityAliasValues(outputSender, outputChatId)]
            .map((alias) => normalizeAutomationPhone(alias))
            .find(Boolean) || '';
        }
        const senderDirectJid = outputPhone
          ? `${outputPhone}@s.whatsapp.net`
          : (/@s\.whatsapp\.net$/i.test(outputSender) ? outputSender : '');
        const groupContext = outputIsGroup ? this.getAutomationGroupContext(outputChatId) : {};
        const recipientJids = outputIsGroup
          ? [outputChatId].filter(Boolean)
          : [message?.fromMe ? outputChatId : ownerJid].map((jid) => normalizeJid(jid)).filter(Boolean);
        const messageOutputs = {
          chatId: outputChatId,
          sender: outputSender,
          senderDirectJid,
          phone: outputPhone,
          text: trimAutomationText(message?.text || message?.content || message?.caption),
          caption: trimAutomationText(message?.caption),
          messageId: trimAutomationText(message?.id || message?.key?.id),
          mediaType: trimAutomationText(message?.mediaType || contentType),
          type: trimAutomationText(message?.type || contentType || 'text'),
          isGroup: outputIsGroup,
          fromMe: !!message?.fromMe,
          recipientJids,
          mentionedJids,
          upsertType: trimAutomationText(payload?.type),
          requestId: trimAutomationText(payload?.requestId),
          ...groupContext,
          rawMessage: message?.raw || null,
        };
        if (isJidStatusBroadcast(outputChatId) || outputChatId === STORIES_JID) {
          add('trigger_status_update', messageOutputs);
        }
        if (isJidNewsletter(outputChatId)) {
          add('trigger_newsletter_message', {
            ...messageOutputs,
            rawNewsletter: message?.raw || null,
          });
        }
        add('trigger_message_upsert', messageOutputs);
        if (!message?.fromMe) add('trigger_incoming_message', messageOutputs);
        if (mentionedJids.length) {
          const isOwnerMention = this.automationMentionedOwner(mentionedJids, ownerJid, ownerPhone, outputChatId);
          add('trigger_message_mention', {
            ...messageOutputs,
            mentionedJid: mentionedJids[0] || '',
            mentionCount: mentionedJids.length,
            isOwnerMention,
          });
        }
        const numberChange = extractContactNumberChangeFromMessage(message);
        if (numberChange) {
          add('trigger_contact_number_change', numberChange);
        }
      }
      return entries;
    }

    if (rawEventName === 'messages.update') {
      for (const update of Array.isArray(payload) ? payload : []) {
        const status = update?.update?.status ?? null;
        const baseUpdate = {
          chatId: normalizeJid(update?.key?.remoteJid),
          sender: normalizeJid(update?.key?.participant || update?.key?.remoteJid),
          messageId: trimAutomationText(update?.key?.id),
        };
        const updateType = update?.update?.message?.editedMessage?.message ? 'edit'
          : update?.update?.message === null || update?.update?.messageStubType != null ? 'revoke'
          : Array.isArray(update?.update?.pollUpdates) && update.update.pollUpdates.length ? 'poll_update'
          : Array.isArray(update?.update?.eventResponses) && update.update.eventResponses.length ? 'event_response'
          : Object.prototype.hasOwnProperty.call(update?.update || {}, 'starred') ? 'star'
          : status != null ? 'status'
          : 'update';
        add('trigger_message_update', {
          ...baseUpdate,
          status,
          starred: Object.prototype.hasOwnProperty.call(update?.update || {}, 'starred') ? !!update.update.starred : undefined,
          pollUpdates: Array.isArray(update?.update?.pollUpdates) ? update.update.pollUpdates : undefined,
          eventResponses: Array.isArray(update?.update?.eventResponses) ? update.update.eventResponses : undefined,
          updateType,
          rawUpdate: update,
        });
        if (status != null) {
          add('trigger_message_status', {
            ...baseUpdate,
            status,
            rawUpdate: update,
          });
        }
        if (update?.update?.message === null || update?.update?.messageStubType != null) {
          add('trigger_message_revoke', {
            ...baseUpdate,
            rawUpdate: update,
          });
        }
        if (update?.update?.message?.editedMessage?.message) {
          const editedRoot = normalizeMessageContent(update.update.message.editedMessage.message) || update.update.message.editedMessage.message || {};
          add('trigger_message_edit', {
            ...baseUpdate,
            text: trimAutomationText(
              editedRoot?.conversation
              || editedRoot?.extendedTextMessage?.text
              || editedRoot?.imageMessage?.caption
              || editedRoot?.videoMessage?.caption
              || editedRoot?.documentMessage?.caption
            ),
            mediaType: trimAutomationText(getContentType(editedRoot) || ''),
            rawUpdate: update,
          });
        }
        if (Array.isArray(update?.update?.pollUpdates) && update.update.pollUpdates.length) {
          add('trigger_poll_update', {
            ...baseUpdate,
            pollUpdates: update.update.pollUpdates,
            rawUpdate: update,
          });
        }
        if (Array.isArray(update?.update?.eventResponses) && update.update.eventResponses.length) {
          add('trigger_event_response', {
            ...baseUpdate,
            eventResponses: update.update.eventResponses,
            rawUpdate: update,
          });
        }
        if (update?.update && Object.prototype.hasOwnProperty.call(update.update, 'starred')) {
          add('trigger_message_star', {
            ...baseUpdate,
            starred: !!update.update.starred,
            rawUpdate: update,
          });
        }
        if (status == null && update?.update?.message !== null && update?.update?.messageStubType == null && !update?.update?.message?.editedMessage?.message && !Array.isArray(update?.update?.pollUpdates) && !Array.isArray(update?.update?.eventResponses) && !Object.prototype.hasOwnProperty.call(update?.update || {}, 'starred')) {
          add('trigger_message_status', {
            ...baseUpdate,
            status,
            rawUpdate: update,
          });
        }
      }
      return entries;
    }

    if (rawEventName === 'messages.delete') {
      const keys = Array.isArray(payload?.keys) ? payload.keys : [];
      for (const key of keys) {
        add('trigger_message_delete', {
          chatId: normalizeJid(key?.remoteJid || payload?.jid),
          sender: normalizeJid(key?.participant || key?.remoteJid),
          messageId: trimAutomationText(key?.id),
          rawDelete: payload,
        });
      }
      if (payload?.jid && payload?.all) {
        add('trigger_message_delete', {
          chatId: normalizeJid(payload.jid),
          sender: normalizeJid(payload.jid),
          messageId: '',
          deleteAll: true,
          rawDelete: payload,
        });
      }
      return entries;
    }

    if (rawEventName === 'messages.media-update') {
      for (const update of Array.isArray(payload) ? payload : []) {
        add('trigger_message_media_update', {
          chatId: normalizeJid(update?.key?.remoteJid),
          sender: normalizeJid(update?.key?.participant || update?.key?.remoteJid),
          messageId: trimAutomationText(update?.key?.id),
          media: update?.media || null,
          error: update?.error ? trimAutomationText(update.error.message || update.error) : '',
          rawUpdate: update,
        });
      }
      return entries;
    }

    if (rawEventName === 'message-receipt.update') {
      for (const update of Array.isArray(payload) ? payload : []) {
        add('trigger_message_receipt', {
          chatId: normalizeJid(update?.key?.remoteJid),
          sender: normalizeJid(update?.receipt?.userJid || update?.key?.participant || update?.key?.remoteJid),
          messageId: trimAutomationText(update?.key?.id),
          receipt: update,
          rawReceipt: update,
        });
      }
      return entries;
    }

    if (rawEventName === 'messages.reaction') {
      for (const reaction of Array.isArray(payload) ? payload : []) {
        add('trigger_message_reaction', {
          chatId: normalizeJid(reaction?.key?.remoteJid),
          sender: normalizeJid(reaction?.reaction?.key?.participant || reaction?.reaction?.key?.remoteJid || reaction?.key?.participant || reaction?.key?.remoteJid),
          messageId: trimAutomationText(reaction?.key?.id || reaction?.reaction?.key?.id),
          reaction: trimAutomationText(reaction?.reaction?.text),
          rawReaction: reaction,
        });
      }
      return entries;
    }

    if (rawEventName === 'contacts.upsert') {
      for (const contact of Array.isArray(payload) ? payload : []) {
        add('trigger_new_contact', {
          contactId: normalizeJid(contact?.id),
          chatId: normalizeJid(contact?.id),
          sender: normalizeJid(contact?.id),
          name: pickIdentityDisplayName(contact),
          phone: normalizeAutomationPhone(contact?.phoneNumber || contact?.phone || contact?.pn || contact?.id),
          rawContact: contact,
        });
      }
      return entries;
    }

    if (rawEventName === 'contacts.update') {
      for (const contact of Array.isArray(payload) ? payload : []) {
        add('trigger_contact_update', {
          contactId: normalizeJid(contact?.id),
          chatId: normalizeJid(contact?.id),
          sender: normalizeJid(contact?.id),
          name: pickIdentityDisplayName(contact),
          phone: normalizeAutomationPhone(contact?.phoneNumber || contact?.phone || contact?.pn || contact?.id),
          rawContact: contact,
        });
      }
      return entries;
    }

    if (rawEventName === 'chats.upsert') {
      for (const chat of Array.isArray(payload) ? payload : []) {
        add('trigger_chat_upsert', {
          chatId: normalizeJid(chat?.id),
          sender: normalizeJid(chat?.id),
          name: trimAutomationText(chat?.name || ''),
          rawChat: chat,
        });
      }
      return entries;
    }

    if (rawEventName === 'chats.update') {
      for (const chat of Array.isArray(payload) ? payload : []) {
        add('trigger_chat_update', {
          chatId: normalizeJid(chat?.id),
          sender: normalizeJid(chat?.id),
          rawChat: chat,
        });
      }
      return entries;
    }

    if (rawEventName === 'chats.delete') {
      for (const chatId of Array.isArray(payload) ? payload : []) {
        add('trigger_chat_delete', {
          chatId: normalizeJid(chatId),
          sender: normalizeJid(chatId),
        });
      }
      return entries;
    }

    if (rawEventName === 'presence.update') {
      const chatId = normalizeJid(payload?.id);
      const presences = payload?.presences && typeof payload.presences === 'object' ? payload.presences : {};
      const groupContext = isJidGroup(chatId) ? this.getAutomationGroupContext(chatId) : {};
      add('trigger_presence_update', {
        chatId,
        sender: chatId,
        presence: presences,
        isGroup: isJidGroup(chatId),
        ...groupContext,
        rawPresence: payload,
      });
      const presenceTriggerByState = {
        available: 'trigger_presence_available',
        unavailable: 'trigger_presence_unavailable',
        composing: 'trigger_presence_composing',
        recording: 'trigger_presence_recording',
        paused: 'trigger_presence_paused',
      };
      for (const [participantKey, entry] of Object.entries(presences)) {
        const presenceState = trimAutomationText(entry?.lastKnownPresence || entry?.presence).toLowerCase();
        const triggerType = presenceTriggerByState[presenceState];
        if (!triggerType) continue;
        const participant = normalizeJid(participantKey || chatId);
        add(triggerType, {
          chatId,
          sender: participant || chatId,
          participant: participant || chatId,
          phone: normalizeAutomationPhone(participant || chatId),
          presenceState,
          presence: entry || {},
          lastSeen: entry?.lastSeen == null ? null : Number(entry.lastSeen) || null,
          isGroup: isJidGroup(chatId),
          ...groupContext,
          rawPresence: payload,
        });
      }
      return entries;
    }

    if (rawEventName === 'groups.upsert') {
      for (const group of Array.isArray(payload) ? payload : []) {
        const groupJid = normalizeJid(group?.id);
        const groupContext = this.getAutomationGroupContext(groupJid);
        add('trigger_group_upsert', {
          chatId: groupJid,
          subject: trimAutomationText(group?.subject) || groupContext.groupSubject || '',
          participants: Array.isArray(group?.participants) ? group.participants : [],
          ...groupContext,
          rawGroup: group,
        });
        if (this.isKnownAutomationCommunity(group, groupJid)) {
          const communityContext = this.getAutomationCommunityContext(groupJid);
          add('trigger_community_upsert', {
            chatId: groupJid,
            communityId: groupJid,
            communityJid: groupJid,
            subject: trimAutomationText(group?.subject) || communityContext.communitySubject || '',
            participants: Array.isArray(group?.participants) ? group.participants : [],
            ...communityContext,
            rawCommunity: group,
          });
        } else if (groupContext.communityId) {
          add('trigger_community_upsert', {
            chatId: groupContext.communityId,
            communityId: groupContext.communityId,
            communityJid: groupContext.communityJid || groupContext.communityId,
            groupId: groupJid,
            sourceChatId: groupJid,
            subject: groupContext.communitySubject || '',
            groupSubject: trimAutomationText(group?.subject) || groupContext.groupSubject || '',
            participants: Array.isArray(group?.participants) ? group.participants : [],
            ...groupContext,
            rawGroup: group,
            rawCommunity: group,
          });
        }
      }
      return entries;
    }

    if (rawEventName === 'groups.update') {
      for (const group of Array.isArray(payload) ? payload : []) {
        const groupJid = normalizeJid(group?.id);
        const groupContext = this.getAutomationGroupContext(groupJid);
        const baseGroupUpdate = {
          chatId: groupJid,
          sender: normalizeJid(group?.author || group?.authorPn || group?.id),
          ...groupContext,
          rawGroup: group,
        };
        add('trigger_group_update', {
          ...baseGroupUpdate,
          subject: trimAutomationText(group?.subject) || groupContext.groupSubject || '',
          participants: Array.isArray(group?.participants) ? group.participants : [],
        });
        if (Object.prototype.hasOwnProperty.call(group || {}, 'subject')) {
          add('trigger_group_subject', {
            ...baseGroupUpdate,
            subject: trimAutomationText(group?.subject),
          });
        }
        if (Object.prototype.hasOwnProperty.call(group || {}, 'desc') || Object.prototype.hasOwnProperty.call(group || {}, 'description')) {
          add('trigger_group_description', {
            ...baseGroupUpdate,
            description: trimAutomationText(group?.desc || group?.description),
          });
        }
        if (Object.prototype.hasOwnProperty.call(group || {}, 'inviteCode')) {
          add('trigger_group_invite', {
            ...baseGroupUpdate,
            inviteCode: trimAutomationText(group?.inviteCode),
          });
        }
        for (const setting of ['announce', 'restrict', 'memberAddMode', 'joinApprovalMode']) {
          if (!Object.prototype.hasOwnProperty.call(group || {}, setting)) continue;
          add('trigger_group_setting', {
            ...baseGroupUpdate,
            setting,
            settingValue: group?.[setting],
            update: { [setting]: group?.[setting] },
          });
        }
        if (this.isKnownAutomationCommunity(group, groupJid)) {
          const communityContext = this.getAutomationCommunityContext(groupJid);
          add('trigger_community_update', {
            chatId: groupJid,
            communityId: groupJid,
            communityJid: groupJid,
            subject: trimAutomationText(group?.subject) || communityContext.communitySubject || '',
            participants: Array.isArray(group?.participants) ? group.participants : [],
            ...communityContext,
            rawCommunity: group,
          });
        } else if (groupContext.communityId) {
          add('trigger_community_update', {
            chatId: groupContext.communityId,
            communityId: groupContext.communityId,
            communityJid: groupContext.communityJid || groupContext.communityId,
            groupId: groupJid,
            sourceChatId: groupJid,
            subject: groupContext.communitySubject || '',
            groupSubject: trimAutomationText(group?.subject) || groupContext.groupSubject || '',
            participants: Array.isArray(group?.participants) ? group.participants : [],
            ...groupContext,
            rawGroup: group,
            rawCommunity: group,
          });
        }
      }
      return entries;
    }

    if (rawEventName === 'group-participants.update') {
      const groupJid = normalizeJid(payload?.id);
      const groupContext = this.getAutomationGroupContext(groupJid);
      const participants = Array.isArray(payload?.participants) ? payload.participants : [];
      const action = trimAutomationText(payload?.action);
      const participant = automationParticipantJid(participants[0]);
      const participantPhone = automationParticipantPhone(participants[0]);
      const participantOutputs = {
        chatId: groupJid,
        sender: normalizeJid(payload?.author || payload?.authorPn || payload?.id),
        participant,
        participants,
        action,
        phone: participantPhone,
        ...groupContext,
        rawGroupParticipants: payload,
      };
      add('trigger_group_participants', {
        ...participantOutputs,
      });
      const participantActionTriggers = {
        add: 'trigger_group_add',
        remove: 'trigger_group_leave',
        promote: 'trigger_group_promote',
        demote: 'trigger_group_demote',
        modify: 'trigger_group_participant_modify',
      };
      const participantTrigger = participantActionTriggers[action.toLowerCase()];
      if (participantTrigger) {
        add(participantTrigger, participantOutputs);
      }
      return entries;
    }

    if (rawEventName === 'group.join-request') {
      const groupJid = normalizeJid(payload?.id);
      const groupContext = this.getAutomationGroupContext(groupJid);
      const joinRequestOutputs = {
        chatId: groupJid,
        sender: normalizeJid(payload?.participant || payload?.participantPn || payload?.author),
        participant: normalizeJid(payload?.participant || payload?.participantPn),
        phone: normalizeAutomationPhone(payload?.participantPn || payload?.participant),
        action: trimAutomationText(payload?.action),
        method: trimAutomationText(payload?.method),
        ...groupContext,
        rawJoinRequest: payload,
      };
      add('trigger_group_join_request', joinRequestOutputs);
      const joinRequestActionTriggers = {
        created: 'trigger_group_join_request_created',
        revoked: 'trigger_group_join_request_revoked',
        rejected: 'trigger_group_join_request_rejected',
      };
      const joinRequestTrigger = joinRequestActionTriggers[joinRequestOutputs.action.toLowerCase()];
      if (joinRequestTrigger) {
        add(joinRequestTrigger, joinRequestOutputs);
      }
      return entries;
    }

    if (rawEventName === 'call') {
      for (const call of Array.isArray(payload) ? payload : []) {
        add('trigger_call', {
          chatId: normalizeJid(call?.chatId || call?.from),
          sender: normalizeJid(call?.from || call?.chatId),
          callId: trimAutomationText(call?.id || call?.callId),
          status: trimAutomationText(call?.status || call?.event),
          rawCall: call,
        });
      }
      return entries;
    }

    if (rawEventName === 'labels.edit') {
      add('trigger_label_edit', {
        labelId: trimAutomationText(payload?.id),
        name: trimAutomationText(payload?.name),
        rawLabel: payload,
      });
      return entries;
    }

    if (rawEventName === 'labels.association') {
      add('trigger_label_association', {
        action: trimAutomationText(payload?.type),
        association: payload?.association || null,
        chatId: normalizeJid(payload?.association?.chatId || payload?.association?.jid),
        messageId: trimAutomationText(payload?.association?.messageId),
        rawAssociation: payload,
      });
      return entries;
    }

    if (rawEventName === 'lid-mapping.update') {
      add('trigger_lid_mapping', {
        lid: normalizeJid(payload?.lid),
        pn: normalizeAutomationPhone(payload?.pn),
        rawMapping: payload,
      });
      return entries;
    }

    if (rawEventName === 'messaging-history.set') {
      add('trigger_history_sync', {
        chatsCount: Array.isArray(payload?.chats) ? payload.chats.length : 0,
        contactsCount: Array.isArray(payload?.contacts) ? payload.contacts.length : 0,
        messagesCount: Array.isArray(payload?.messages) ? payload.messages.length : 0,
        isLatest: !!payload?.isLatest,
        syncType: payload?.syncType ?? null,
        rawHistory: payload,
      });
      return entries;
    }

    if (rawEventName === 'connection.update') {
      add('trigger_connection_update', {
        status: trimAutomationText(payload?.connection || payload?.status),
        isConnected: payload?.connection === 'open',
        lastDisconnectReason: automationDisconnectReason(payload),
        rawConnection: payload,
      });
      return entries;
    }

    if (rawEventName === 'creds.update') {
      add('trigger_creds_update', {
        payload,
      });
      return entries;
    }

    if (rawEventName === 'blocklist.set') {
      add('trigger_blocklist_set', {
        blocklist: Array.isArray(payload?.blocklist) ? payload.blocklist : [],
        rawBlocklist: payload,
      });
      return entries;
    }

    if (rawEventName === 'blocklist.update') {
      add('trigger_blocklist_update', {
        blocklist: Array.isArray(payload?.blocklist) ? payload.blocklist : [],
        action: trimAutomationText(payload?.type),
        rawBlocklist: payload,
      });
      return entries;
    }

    if (rawEventName === 'newsletter.reaction') {
      add('trigger_newsletter_reaction', {
        chatId: normalizeJid(payload?.id),
        reaction: trimAutomationText(payload?.reaction?.code),
        messageId: trimAutomationText(payload?.server_id),
        rawNewsletter: payload,
      });
      return entries;
    }

    if (rawEventName === 'newsletter.view') {
      add('trigger_newsletter_view', {
        chatId: normalizeJid(payload?.id),
        messageId: trimAutomationText(payload?.server_id),
        count: Number(payload?.count || 0),
        rawNewsletter: payload,
      });
      return entries;
    }

    if (rawEventName === 'newsletter-participants.update') {
      add('trigger_newsletter_participants', {
        chatId: normalizeJid(payload?.id),
        sender: normalizeJid(payload?.user || payload?.author),
        participant: normalizeJid(payload?.user),
        action: trimAutomationText(payload?.action),
        role: trimAutomationText(payload?.new_role),
        rawNewsletter: payload,
      });
      return entries;
    }

    if (rawEventName === 'newsletter-settings.update') {
      add('trigger_newsletter_settings', {
        chatId: normalizeJid(payload?.id),
        update: payload?.update || null,
        rawNewsletter: payload,
      });
      return entries;
    }

    return entries;
  }

  resolveAutomationFieldMapEntry(outputs = {}, entry = {}) {
    const base = outputs || {};
    const mode = trimAutomationText(entry?.mode || entry?.mapType).toLowerCase();
    const listMode = mode === 'list'
      || trimAutomationText(entry?.listFields || entry?.formatFields || entry?.listTemplate || entry?.rowTemplate || entry?.listLimit || entry?.limit) !== '';
    if (listMode) {
      const source = this.resolveAutomationFieldMapEntry(base, { from: entry?.from });
      const sourceValue = source.present ? source.value : undefined;
      const sourceRows = Array.isArray(sourceValue)
        ? sourceValue
        : (automationValueExists(sourceValue) ? [sourceValue] : []);
      const specialResolver = (pathExpr) => this.resolveAutomationSpecialValue(pathExpr, base);
      const mapTemplate = entry?.mapTemplate || entry?.template || '';
      const mappedRows = mapTemplate
        ? sourceRows.map((item, index) => renderAutomationMapTemplate(mapTemplate, {
          ...base,
          response: item,
          item,
          row: item,
          index,
          number: index + 1,
        }, specialResolver))
        : sourceRows;
      const list = formatAutomationResponseList(
        mappedRows,
        parseAutomationListFields(entry?.listFields || entry?.formatFields || ''),
        entry?.listLimit || entry?.limit || 10,
        entry?.listTemplate || entry?.rowTemplate || ''
      );
      return {
        value: list.text,
        present: source.present,
        mode: 'list',
        list,
        sourceData: sourceValue,
        mappedData: mappedRows,
      };
    }
    const hasLiteralValue = mode === 'value'
      || (entry && typeof entry === 'object' && !mode && !trimAutomationText(entry?.from) && Object.prototype.hasOwnProperty.call(entry, 'value'));
    if (hasLiteralValue) {
      const specialResolver = (pathExpr) => this.resolveAutomationSpecialValue(pathExpr, base);
      return {
        value: resolveAutomationTemplateValue(entry.value, base, specialResolver),
        present: true,
        mode: 'value',
      };
    }
    const key = trimAutomationText(typeof entry === 'string' ? entry : entry?.from);
    if (!key) return { value: undefined, present: false };
    if (Object.prototype.hasOwnProperty.call(base, key)) return { value: base[key], present: true };
    const pathExpr = automationExactPlaceholderPath(key);
    const pathValue = automationValueAtPath(base, pathExpr);
    return { value: pathValue, present: pathValue !== undefined, mode: 'field' };
  }

  applyAutomationFieldMap(outputs, fieldMap) {
    const base = { ...(outputs || {}) };
    const mappings = Array.isArray(fieldMap) ? fieldMap : [];
    if (!mappings.length) return base;
    const mapped = { ...base };
    const setMappedValue = (target, value) => {
      const targetPath = automationExactPlaceholderPath(target);
      if (automationLooksLikePath(targetPath) && targetPath.includes('.')) automationSetValueAtPath(mapped, targetPath, value);
      else mapped[target] = value;
    };
    for (const entry of mappings) {
      const to = trimAutomationText(entry?.to);
      if (!to) continue;
      const resolved = this.resolveAutomationFieldMapEntry(base, entry);
      if (resolved.present) {
        setMappedValue(to, resolved.value);
        if (resolved.mode === 'list' && resolved.list) {
          setMappedValue(`${to}Count`, resolved.list.count);
          setMappedValue(`${to}Shown`, resolved.list.shown);
          setMappedValue(`${to}Remaining`, resolved.list.remaining);
        }
      }
    }
    return mapped;
  }

  resolveAutomationFieldMapPreview(outputs = {}, entry = '') {
    return this.resolveAutomationFieldMapEntry(outputs, typeof entry === 'string' ? { from: entry } : entry);
  }

  buildAutomationFieldMapTraceEntry(outputs = {}, entry = {}) {
    const normalizedEntry = typeof entry === 'string' ? { from: entry } : (entry || {});
    const from = trimAutomationText(normalizedEntry.from);
    const to = trimAutomationText(normalizedEntry.to);
    const explicitMode = trimAutomationText(normalizedEntry.mode || normalizedEntry.mapType).toLowerCase();
    const hasLiteralValue = explicitMode === 'value'
      || (!explicitMode && !from && Object.prototype.hasOwnProperty.call(normalizedEntry, 'value'));
    const mode = explicitMode === 'list'
      || trimAutomationText(normalizedEntry.listFields || normalizedEntry.formatFields || normalizedEntry.listTemplate || normalizedEntry.rowTemplate || normalizedEntry.listLimit || normalizedEntry.limit) !== ''
      ? 'list'
      : explicitMode === 'field' ? 'field' : (hasLiteralValue ? 'value' : 'field');
    const preview = this.resolveAutomationFieldMapPreview(outputs, normalizedEntry);
    return {
      from,
      to,
      mode,
      value: preview.value,
      present: (hasLiteralValue || !!from) && preview.present,
      ...(mode === 'value' ? { sourceValue: normalizedEntry.value } : {}),
      ...(preview.list ? {
        listCount: preview.list.count,
        listShown: preview.list.shown,
        listRemaining: preview.list.remaining,
      } : {}),
    };
  }

  buildAutomationMappedFieldsTrace(outputs = {}, fieldMap = []) {
    return (Array.isArray(fieldMap) ? fieldMap : [])
      .map((entry) => this.buildAutomationFieldMapTraceEntry(outputs, entry))
      .filter((entry) => entry.from || entry.to || entry.mode === 'value');
  }

  buildAutomationEdgeTrace(automationGraph, edge, outputs = {}, defaultWhen = 'always') {
    const edgeMeta = automationGraphEdgeMeta(automationGraph, edge);
    return {
      to: edgeMeta.to,
      when: edgeMeta.branch || defaultWhen,
      fieldMap: edgeMeta.fieldMap,
      stopAfter: edgeMeta.stopAfter,
      ...(edgeMeta.onceKey ? { onceKey: edgeMeta.onceKey, onceTtlMinutes: edgeMeta.onceTtlMinutes || '1440' } : {}),
      mappedFields: this.buildAutomationMappedFieldsTrace(outputs, edgeMeta.fieldMap),
    };
  }

  buildAutomationNodeContext(node, inputs = {}, previousOutputs = {}) {
    const data = node?.data || {};
    const merged = { ...(previousOutputs || {}), ...(inputs || {}) };
    const resolvedData = {};
    const resolutionContext = { ...merged };
    const specialResolver = (pathExpr) => this.resolveAutomationSpecialValue(pathExpr, resolutionContext);
    for (const [key, rawValue] of Object.entries(data)) {
      const preserveResponseRowTemplate = node?.type === 'condition_logic'
        && ['logicBlocks', 'mapTemplate', 'listFields', 'formatFields', 'listTemplate', 'rowTemplate'].includes(key);
      resolvedData[key] = preserveResponseRowTemplate
        ? rawValue
        : resolveAutomationTemplateValue(rawValue, resolutionContext, specialResolver);
      resolutionContext[key] = resolvedData[key];
    }
    return {
      ...merged,
      ...resolvedData,
      value: resolvedData.value || merged.value || '',
      chatId: resolvedData.chatId || merged.chatId || '',
      nodeValue: resolvedData.value || '',
      nodeChatId: resolvedData.chatId || '',
    };
  }

  buildAutomationResolvedInputRows(node, context = {}) {
    const data = node?.data && typeof node.data === 'object' ? node.data : {};
    const rows = {};
    for (const key of Object.keys(data)) {
      if (key.startsWith('_')) continue;
      if (AUTOMATION_AI_GENERATE_ACTIONS.has(node?.type) && key === 'context') continue;
      rows[key] = sanitizeAutomationTraceValue(context?.[key], key);
    }
    return rows;
  }

  evaluateAutomationOnceGate(context = {}, rawKey = '', ttlValue = '') {
    const key = trimAutomationText(rawKey);
    if (!key) return { matched: true, key: '', ttlMinutes: 0, detail: 'once key not set' };
    if (automationHasActivePendingContext(context)) {
      return { matched: false, key, ttlMinutes: 0, detail: 'pending context active' };
    }
    const db = globalDb.getDb();
    if (!db) return { matched: false, key, error: 'database unavailable', detail: 'database unavailable' };
    const { chatId: scopedChatId, senderKey } = this.automationPendingContextKey(context);
    const contextKey = `once:${key}`.slice(0, 240);
    const now = Date.now();
    const ttlMinutes = Math.min(Math.max(Number(ttlValue || 1440) || 1440, 1), 525600);
    const expiresAt = now + ttlMinutes * 60 * 1000;
    try {
      db.prepare('DELETE FROM automation_pending_context WHERE expires_at IS NOT NULL AND expires_at < ?').run(now);
      const existing = db.prepare(`
        SELECT updated_at, expires_at
        FROM automation_pending_context
        WHERE session_id = ? AND flow_id = 0 AND chat_id = ? AND sender_key = ? AND context_key = ?
      `).get(this.sessionId, scopedChatId || 'global', senderKey || key, contextKey);
      if (existing) {
        return {
          matched: false,
          key,
          ttlMinutes,
          expiresAt: existing.expires_at || null,
          detail: 'once gate already seen',
        };
      }
      db.prepare(`
        INSERT INTO automation_pending_context (session_id, flow_id, chat_id, sender_key, context_key, payload, updated_at, expires_at)
        VALUES (?, 0, ?, ?, ?, ?, ?, ?)
      `).run(this.sessionId, scopedChatId || 'global', senderKey || key, contextKey, JSON.stringify({ key }), now, expiresAt);
      return { matched: true, key, ttlMinutes, expiresAt, detail: 'once gate first match' };
    } catch (error) {
      return { matched: false, key, ttlMinutes, error: error?.message || String(error), detail: 'once gate error' };
    }
  }

  executeAutomationDbSqlOperation(entry = {}, context = {}, node = {}) {
    const operation = trimAutomationText(entry.operation || entry.sqlOperation || entry.dbAction || context.operation || context.sqlOperation || context.dbAction)
      .toLowerCase()
      .replace(/[\s-]+/g, '_');
    const normalizedOperation = operation === 'select_one' ? 'select' : operation;
    if (!['insert', 'upsert', 'update', 'delete', 'select'].includes(normalizedOperation)) {
      throw new Error(`Unsupported DB operation: ${operation || '(empty)'}`);
    }
    const { name: tableName, config } = automationDbTableConfig(entry.table || context.table);
    const rawValues = {
      ...automationDbParseObject(entry.valuesJson ?? context.valuesJson, {}),
      ...automationDbParseObject(entry.values ?? context.values, {}),
    };
    if (tableName === 'proj_message_info') {
      if (!Object.prototype.hasOwnProperty.call(rawValues, 'chat_id')) rawValues.chat_id = entry.chatId ?? context.chatId;
      if (!Object.prototype.hasOwnProperty.call(rawValues, 'message_id')) rawValues.message_id = entry.messageId ?? context.messageId ?? context.id;
      if (!Object.prototype.hasOwnProperty.call(rawValues, 'ai_type')) rawValues.ai_type = entry.messageType ?? entry.aiType ?? context.messageType ?? context.aiType ?? context.type;
      if (!Object.prototype.hasOwnProperty.call(rawValues, 'route')) rawValues.route = entry.route ?? context.route ?? context.responseJson?.route ?? '';
      if (!Object.prototype.hasOwnProperty.call(rawValues, 'confidence')) rawValues.confidence = entry.confidence ?? context.confidence ?? context.responseJson?.confidence ?? null;
      if (!Object.prototype.hasOwnProperty.call(rawValues, 'source')) rawValues.source = entry.source ?? context.source ?? 'automation';
      if (!Object.prototype.hasOwnProperty.call(rawValues, 'flow_id')) rawValues.flow_id = entry.flowId ?? context.flowId ?? null;
      if (!Object.prototype.hasOwnProperty.call(rawValues, 'node_id')) rawValues.node_id = node?.id || '';
      if (!Object.prototype.hasOwnProperty.call(rawValues, 'response_json')) rawValues.response_json = entry.responseJson ?? context.responseJson ?? null;
      if (!Object.prototype.hasOwnProperty.call(rawValues, 'updated_at')) rawValues.updated_at = Date.now();
    }
    const values = automationDbNormalizeValues(tableName, config, rawValues);
    const valueColumns = Object.keys(values);
    const conflictFields = automationDbParseList(entry.conflictFields ?? context.conflictFields, config.defaultConflict || [])
      .map((column) => automationDbIdentifier(column, 'conflict column'));
    conflictFields.forEach((column) => {
      if (!config.columns.has(column)) throw new Error(`DB conflict column is not allowed for ${tableName}: ${column}`);
    });
    const resultOutputs = (dbResult = null, rows = null) => ({
      action: normalizedOperation,
      operation: normalizedOperation,
      table: tableName,
      rowCount: dbResult?.changes ?? (Array.isArray(rows) ? rows.length : 0),
      rows: rows || undefined,
      chatId: values.chat_id || '',
      messageId: values.message_id || '',
      messageType: values.ai_type || '',
      aiType: values.ai_type || '',
      route: values.route || '',
      confidence: values.confidence ?? null,
    });

    if (normalizedOperation === 'insert' || normalizedOperation === 'upsert') {
      if (!valueColumns.length) throw new Error('valuesJson is required for this DB operation');
      const missingRequired = tableName === 'proj_message_info'
        ? ['chat_id', 'message_id', 'ai_type'].filter((column) => !trimAutomationText(values[column]))
        : [];
      if (missingRequired.length) throw new Error(`Missing DB value(s): ${missingRequired.join(', ')}`);
      const placeholders = valueColumns.map(() => '?').join(', ');
      const quotedColumns = valueColumns.map((column) => `"${column}"`).join(', ');
      const params = valueColumns.map((column) => values[column]);
      let sql = `INSERT INTO "${tableName}" (${quotedColumns}) VALUES (${placeholders})`;
      if (normalizedOperation === 'upsert') {
        if (!conflictFields.length) throw new Error('conflictFields is required for upsert');
        const updateColumns = valueColumns.filter((column) => !conflictFields.includes(column));
        sql += ` ON CONFLICT(${conflictFields.map((column) => `"${column}"`).join(', ')}) `;
        sql += updateColumns.length
          ? `DO UPDATE SET ${updateColumns.map((column) => `"${column}" = excluded."${column}"`).join(', ')}`
          : 'DO NOTHING';
      }
      const dbResult = this.stmt(sql).run(...params);
      return resultOutputs(dbResult);
    }

    if (normalizedOperation === 'update') {
      if (!valueColumns.length) throw new Error('valuesJson is required for update');
      const where = automationDbWhereClause(tableName, config, entry.whereJson ?? context.whereJson);
      const sql = `UPDATE "${tableName}" SET ${valueColumns.map((column) => `"${column}" = ?`).join(', ')} WHERE ${where.clause}`;
      const dbResult = this.stmt(sql).run(...valueColumns.map((column) => values[column]), ...where.params);
      return resultOutputs(dbResult);
    }

    const where = automationDbWhereClause(tableName, config, entry.whereJson ?? context.whereJson);
    if (normalizedOperation === 'delete') {
      const dbResult = this.stmt(`DELETE FROM "${tableName}" WHERE ${where.clause}`).run(...where.params);
      return resultOutputs(dbResult);
    }
    const limit = Math.min(Math.max(Number(entry.limit ?? context.limit ?? 10) || 10, 1), 100);
    const rows = this.stmt(`SELECT * FROM "${tableName}" WHERE ${where.clause} LIMIT ?`).all(...where.params, limit);
    return resultOutputs(null, rows);
  }

  async executeAutomationNode(node, inputs = {}, previousOutputs = {}) {
    const context = this.buildAutomationNodeContext(node, inputs, previousOutputs);
    const type = trimAutomationText(node?.type);
    const nodeData = node?.data || {};
    const value = trimAutomationText(context.value);
    const chatIds = firstAutomationJidList(context.chatId, previousOutputs.chatId);
    const chatId = chatIds[0] || '';
    const sender = normalizeJid(context.sender || '');
    const rawMessage = context.rawMessage || previousOutputs.rawMessage || null;
    const messageKey = normalizeAutomationMessageKey(rawMessage, chatId, sender);

    const defaultStages = (outputs = {}, pass = true, resultText = '') => [
      {
        stage: 'resolve_input',
        status: 'ok',
        detail: `resolved ${Object.keys(this.buildAutomationResolvedInputRows(node, context)).length} configured field(s)`,
      },
      {
        stage: type.startsWith('condition_') ? 'evaluate' : type.startsWith('action_') ? 'execute' : 'pass',
        status: pass ? 'ok' : 'stopped',
        detail: trimAutomationText(resultText) || (pass ? 'node passed' : 'node stopped'),
      },
      {
        stage: 'produce_output',
        status: 'ok',
        detail: `produced ${Object.keys(outputs || {}).length} own field(s)`,
      },
    ];
    const done = (outputs = {}, pass = true, resultText = '', stages = null) => ({
      pass,
      outputs: stripAutomationNodeSecrets({ ...context, ...outputs }),
      producedOutputs: sanitizeAutomationTraceValue({ ...(outputs || {}) }),
      resolvedInputs: this.buildAutomationResolvedInputRows(node, context),
      stages: Array.isArray(stages) && stages.length ? stages : defaultStages(outputs, pass, resultText),
      resultText: trimAutomationText(resultText),
    });

    if (type === 'condition_logic') {
      const mode = trimAutomationText(context.logicMode || value || 'text_contains');
      const logicRaw = (resolvedValue, rawValue) => {
        if (resolvedValue != null && trimAutomationText(resolvedValue) !== '') return resolvedValue;
        return rawValue;
      };
      const firstLogicRaw = (...pairs) => {
        for (const [resolvedValue, rawValue] of pairs) {
          const nextValue = logicRaw(resolvedValue, rawValue);
          if (nextValue != null && trimAutomationText(nextValue) !== '') return nextValue;
        }
        return undefined;
      };
      const resolveLogicValue = (rawValue, preferPath = false) => {
        const textValue = trimAutomationText(rawValue);
        if (typeof rawValue !== 'string' || !textValue) return rawValue;
        const lookupText = automationExactPlaceholderPath(textValue);
        const isVariableToken = lookupText !== textValue;
        if (!isVariableToken) return rawValue;
        const aliasedPath = automationLogicAliasPath(lookupText);
        const specialValue = this.resolveAutomationSpecialValue(aliasedPath, context);
        if (specialValue !== undefined) return specialValue;
        const pathValue = automationValueAtPath(context, aliasedPath);
        if (pathValue !== undefined) return pathValue;
        if (preferPath && (aliasedPath !== lookupText || automationLooksLikePath(lookupText))) return undefined;
        return rawValue;
      };
      const evaluateLogicRule = (rule, resolver = resolveLogicValue) => {
        const operator = normalizeAutomationLogicOperator(rule.operator || rule.op);
        const sourceValue = resolver(rule.source, true);
        if (operator === 'exists' || operator === 'not_exists') {
          const exists = automationValueExists(sourceValue);
          const matched = operator === 'exists' ? exists : !exists;
          return { ...rule, operator, sourceValue, matched };
        }
        const matchValue = resolver(rule.match);
        if (operator === 'contains') {
          const haystack = automationArrayValue(sourceValue).map((item) => trimAutomationText(item).toLowerCase()).join('\n');
          const needle = trimAutomationText(matchValue).toLowerCase();
          const matched = !!needle && haystack.includes(needle);
          return { ...rule, operator, sourceValue, matchValue, matched };
        }
        if (operator === 'regex') {
          const regexOutcome = automationRegexTest(matchValue, automationArrayValue(sourceValue).map((item) => trimAutomationText(item)).join('\n'));
          return {
            ...rule,
            operator,
            sourceValue,
            matchValue,
            matched: regexOutcome.matched,
            ...(regexOutcome.error ? { error: regexOutcome.error } : {}),
          };
        }
        const { sourceItems, matchItems, comparable, equalMatched } = automationComparableItems(
          sourceValue,
          matchValue,
          (left, right) => this.automationValuesEqualWithAliases(left, right, chatId)
        );
        const matched = comparable && (operator === 'not_equal' ? !equalMatched : equalMatched);
        return { ...rule, operator, sourceValue, matchValue, sourceItems, matchItems, matched };
      };
      const evaluateLogicBlocks = (blocks, resolver = resolveLogicValue) => {
        const blockResults = [];
        let matched = false;
        for (const block of blocks) {
          const rules = [];
          for (const rule of block.rules) {
            const evaluated = evaluateLogicRule(rule, resolver);
            rules.push(evaluated);
            if (!evaluated.matched) break;
          }
          const blockMatched = rules.length > 0 && rules.every((entry) => entry.matched);
          blockResults.push({
            ...block,
            rules,
            matched: blockMatched,
          });
          if (blockMatched) {
            matched = true;
            break;
          }
        }
        return {
          blocks: blockResults,
          matched,
        };
      };
      const hasOwnAdvancedLogic = mode === 'advanced'
        || mode === 'blocks'
        || Object.prototype.hasOwnProperty.call(nodeData, 'logicBlocks')
        || Object.prototype.hasOwnProperty.call(nodeData, 'arrayPath');
      if (hasOwnAdvancedLogic) {
        const logicBlocksText = Object.prototype.hasOwnProperty.call(nodeData, 'logicBlocks') ? context.logicBlocks : '';
        const blocks = parseAutomationLogicBlocks(logicBlocksText);
        const referencesResponseRow = /\{\s*(?:response|item|row)\./i.test(String(logicBlocksText || ''));
        let arrayPath = Object.prototype.hasOwnProperty.call(nodeData, 'arrayPath') ? trimAutomationText(context.arrayPath || nodeData.arrayPath || '') : '';
        if (!arrayPath && referencesResponseRow && Array.isArray(context.responseData)) arrayPath = 'responseData';
        if (arrayPath) {
          const sourceValue = automationValueAtPath(context, arrayPath);
          const sourceArray = Array.isArray(sourceValue)
            ? sourceValue
            : (sourceValue && typeof sourceValue === 'object' ? [sourceValue] : []);
          const evaluations = [];
          const filtered = sourceArray.filter((item, index) => {
            if (!blocks.length) return true;
            const itemContext = { ...context, response: item, item, row: item, index, number: index + 1 };
            const itemResolver = (rawValue, preferPath = false) => {
              const textValue = trimAutomationText(rawValue);
              if (typeof rawValue !== 'string' || !textValue) return rawValue;
              const lookupText = automationExactPlaceholderPath(textValue);
              const isVariableToken = lookupText !== textValue;
              if (!isVariableToken) return rawValue;
              const aliasedPath = automationLogicAliasPath(lookupText);
              const specialValue = this.resolveAutomationSpecialValue(aliasedPath, itemContext);
              if (specialValue !== undefined) return specialValue;
              const pathValue = automationValueAtPath(itemContext, aliasedPath);
              if (pathValue !== undefined) return pathValue;
              if (preferPath && (aliasedPath !== lookupText || automationLooksLikePath(lookupText))) return undefined;
              return rawValue;
            };
            const evaluation = evaluateLogicBlocks(blocks, itemResolver);
            evaluations.push({ index, matched: evaluation.matched, blocks: evaluation.blocks });
            return evaluation.matched;
          });
          const matched = filtered.length > 0;
          return done({
            matched,
            blocks: evaluations,
            result: filtered,
          }, matched, blocks.length ? `logic filtered ${filtered.length} match${filtered.length === 1 ? '' : 'es'}` : `logic listed ${filtered.length} item${filtered.length === 1 ? '' : 's'}`);
        }
        if (!blocks.length) return done({ matched: false, error: 'logic blocks are required' }, false, 'missing logic blocks');
        const evaluation = evaluateLogicBlocks(blocks);
        return done({ matched: evaluation.matched, blocks: evaluation.blocks, rules: evaluation.blocks }, evaluation.matched, evaluation.matched ? 'logic blocks matched' : 'logic blocks not matched');
      }
      if (mode === 'one_of' || mode === 'equal' || mode === 'not_equal') {
        const sourceRaw = firstLogicRaw([context.source, nodeData.source], [context.text, nodeData.text], [context.value, nodeData.value]);
        const matchRaw = firstLogicRaw([context.match, nodeData.match], [context.expectedType, nodeData.expectedType], [context.value, nodeData.value]);
        const sourceValue = resolveLogicValue(sourceRaw, true);
        const matchValue = resolveLogicValue(matchRaw);
        const { comparable, equalMatched } = automationComparableItems(
          sourceValue,
          matchValue,
          (left, right) => this.automationValuesEqualWithAliases(left, right, chatId)
        );
        const matched = comparable && (mode === 'not_equal' ? !equalMatched : equalMatched);
        return done({ matched, source: sourceValue, match: matchValue }, matched, matched ? `${mode} matched` : `${mode} not matched`);
      }
      if (mode === 'all' || mode === 'any') {
        const rules = parseAutomationLogicRules(nodeData.matchRules || nodeData.rules || context.matchRules || context.rules || value);
        if (!rules.length) return done({ matched: false, error: 'rules are required' }, false, 'missing rules');
        const results = [];
        let matched = mode === 'all';
        for (const rule of rules) {
          const evaluated = evaluateLogicRule(rule);
          results.push(evaluated);
          if (mode === 'all' && !evaluated.matched) {
            matched = false;
            break;
          }
          if (mode === 'any' && evaluated.matched) {
            matched = true;
            break;
          }
        }
        return done({ matched, rules: results }, matched, matched ? `${mode} rules matched` : `${mode} rules not matched`);
      }
      if (mode === 'exists' || mode === 'not_exists') {
        const sourceRaw = firstLogicRaw([context.source, nodeData.source], [context.path, nodeData.path], [context.value, nodeData.value]);
        const sourceValue = resolveLogicValue(sourceRaw, true);
        const exists = automationValueExists(sourceValue);
        const matched = mode === 'exists' ? exists : !exists;
        return done({ matched, source: sourceValue }, matched, matched ? `${mode} matched` : `${mode} not matched`);
      }
      if (mode === 'text_contains') {
        const needle = trimAutomationText(context.value).toLowerCase();
        const haystack = trimAutomationText(context.text).toLowerCase();
        const matched = !needle || haystack.includes(needle);
        return done({ matched }, matched, matched ? 'text matched' : 'text not matched');
      }
      if (mode === 'regex') {
        const regexOutcome = automationRegexTest(context.value, context.text);
        if (regexOutcome.error) {
          return done({ matched: false, error: regexOutcome.error }, false, `regex error: ${regexOutcome.error}`);
        }
        return done({ matched: regexOutcome.matched }, regexOutcome.matched, regexOutcome.matched ? 'regex matched' : 'regex not matched');
      }
      if (mode === 'sender_match') {
        const normalizedTarget = normalizeJid(context.value) || trimAutomationText(context.value);
        const senderPhone = normalizeAutomationPhone(sender);
        const targetPhone = normalizeAutomationPhone(normalizedTarget);
        const matched = (normalizedTarget && sender && areJidsSameUser(normalizedTarget, sender))
          || (senderPhone && targetPhone && senderPhone === targetPhone);
        return done({ matched }, matched, matched ? 'sender matched' : 'sender not matched');
      }
      if (mode === 'is_group') {
        const matched = !!chatId && isJidGroup(chatId);
        return done({ matched }, matched, matched ? 'group matched' : 'not a group');
      }
      if (mode === 'is_direct') {
        const matched = !!chatId && !isJidGroup(chatId);
        return done({ matched }, matched, matched ? 'direct chat matched' : 'not a direct chat');
      }
      if (mode === 'has_media') {
        const expected = trimAutomationText(context.value).toLowerCase();
        const mediaType = trimAutomationText(context.mediaType).toLowerCase();
        const matched = expected ? mediaType === expected : !!mediaType;
        return done({ matched }, matched, matched ? `media ${mediaType || 'present'}` : 'no media');
      }
      if (mode === 'contact_known') {
        const directory = readModel.getContactDirectoryForSession(this.sessionId);
        const normalizedSender = normalizeJid(sender);
        const senderPhone = normalizeAutomationPhone(sender || context.phone);
        const known = !!((normalizedSender && directory.byJid?.get(normalizedSender)) || (senderPhone && directory.byPhone?.get(senderPhone)));
        return done({ matched: known }, known, known ? 'contact known' : 'contact unknown');
      }
      if (mode === 'owner_mentioned_or_direct') {
        const ownerContext = this.getAutomationOwnerContext();
        const ownerJid = normalizeJid(context.ownerJid || ownerContext.ownerJid || '');
        const ownerPhone = normalizeAutomationPhone(context.ownerPhone || ownerContext.ownerPhone || ownerJid);
        let rawMentioned = context.mentionedJids;
        if (typeof rawMentioned === 'string') {
          try { rawMentioned = JSON.parse(rawMentioned); } catch { rawMentioned = []; }
        }
        const mentionedJids = Array.isArray(rawMentioned) ? rawMentioned.map((v) => normalizeJid(v)).filter(Boolean) : [];
        const text = trimAutomationText(context.text || context.caption);
        const directMessage = !!chatId && !isJidGroup(chatId);
        const mentionedByJid = this.automationMentionedOwner(mentionedJids, ownerJid, ownerPhone, chatId);
        const mentionedByPhone = !!ownerPhone && normalizeAutomationPhone(text).includes(ownerPhone);
        const matched = directMessage || mentionedByJid || mentionedByPhone;
        return done({ matched }, matched, matched ? 'owner mentioned or direct' : 'owner not mentioned or direct');
      }
      if (mode === 'json_found' || mode === 'json_missing') {
        const pathExpr = trimAutomationText(context.path || 'responseFirst');
        const target = automationValueAtPath(context, pathExpr);
        const found = automationValueExists(target);
        const matched = mode === 'json_found' ? found : !found;
        return done({ matched }, matched, matched ? `${mode} matched at ${pathExpr}` : `${mode} not matched at ${pathExpr}`);
      }
      if (mode === 'ai_type') {
        const expected = trimAutomationText(context.expectedType || context.value).toLowerCase();
        const actual = trimAutomationText(context.aiType || '').toLowerCase();
        const matched = !!expected && actual === expected;
        return done({ matched }, matched, matched ? `AI type ${actual}` : `AI type ${actual || 'none'}`);
      }
      return done({ matched: false, error: `Unknown logic mode: ${mode}` }, false, `unknown logic ${mode}`);
    }

    if (type === 'condition_once') {
      const rawKey = trimAutomationText(context.key || value);
      if (!rawKey) return done({ matched: false, error: 'key is required' }, false, 'missing once key');
      const result = this.evaluateAutomationOnceGate(context, rawKey, context.ttlMinutes || context.ttl || 1440);
      return done(result, result.matched, result.detail);
    }

    if (type === 'condition_text_contains') {
      const needle = value.toLowerCase();
      const haystack = trimAutomationText(context.text).toLowerCase();
      const matched = !needle || haystack.includes(needle);
      return done({ matched }, matched, matched ? 'text matched' : 'text not matched');
    }

    if (type === 'condition_regex') {
      const regexOutcome = automationRegexTest(value, context.text);
      if (regexOutcome.error) {
        return done({ matched: false, error: regexOutcome.error }, false, `regex error: ${regexOutcome.error}`);
      }
      return done({ matched: regexOutcome.matched }, regexOutcome.matched, regexOutcome.matched ? 'regex matched' : 'regex not matched');
    }

    if (type === 'condition_sender_match') {
      const normalizedTarget = normalizeJid(value) || value;
      const senderPhone = normalizeAutomationPhone(sender);
      const targetPhone = normalizeAutomationPhone(normalizedTarget);
      const matched = (normalizedTarget && sender && areJidsSameUser(normalizedTarget, sender))
        || (senderPhone && targetPhone && senderPhone === targetPhone);
      return done({ matched }, matched, matched ? 'sender matched' : 'sender not matched');
    }

    if (type === 'condition_group_check') {
      const matched = !!chatId && isJidGroup(chatId);
      return done({ matched }, matched, matched ? 'group matched' : 'not a group');
    }

    if (type === 'condition_direct_message') {
      const matched = !!chatId && !isJidGroup(chatId);
      return done({ matched }, matched, matched ? 'direct chat matched' : 'not a direct chat');
    }

    if (type === 'condition_has_media') {
      const expected = trimAutomationText(value).toLowerCase();
      const mediaType = trimAutomationText(context.mediaType).toLowerCase();
      const matched = expected ? mediaType === expected : !!mediaType;
      return done({ matched }, matched, matched ? `media ${mediaType || 'present'}` : 'no media');
    }

    if (type === 'condition_contact_known') {
      const directory = readModel.getContactDirectoryForSession(this.sessionId);
      const normalizedSender = normalizeJid(sender);
      const senderPhone = normalizeAutomationPhone(sender || context.phone);
      const known = !!(
        (normalizedSender && directory.byJid?.get(normalizedSender))
        || (senderPhone && directory.byPhone?.get(senderPhone))
      );
      return done({ matched: known }, known, known ? 'contact known' : 'contact unknown');
    }

    if (type === 'condition_owner_mentioned_or_direct') {
      const ownerContext = this.getAutomationOwnerContext();
      const ownerJid = normalizeJid(context.ownerJid || ownerContext.ownerJid || '');
      const ownerPhone = normalizeAutomationPhone(context.ownerPhone || ownerContext.ownerPhone || ownerJid);
      // mentionedJids may arrive as an array (production) or a JSON string (test data)
      let rawMentioned = context.mentionedJids;
      if (typeof rawMentioned === 'string') {
        try { rawMentioned = JSON.parse(rawMentioned); } catch { rawMentioned = []; }
      }
      const mentionedJids = Array.isArray(rawMentioned)
        ? rawMentioned.map((v) => normalizeJid(v)).filter(Boolean)
        : [];
      const text = trimAutomationText(context.text || context.caption);
      const directMessage = !!chatId && !isJidGroup(chatId);
      const mentionedByJid = this.automationMentionedOwner(mentionedJids, ownerJid, ownerPhone, chatId);
      const mentionedByPhone = !!ownerPhone && normalizeAutomationPhone(text).includes(ownerPhone);
      const matched = directMessage || mentionedByJid || mentionedByPhone;
      const reason = directMessage ? 'direct message' : mentionedByJid ? 'owner mentioned by JID' : mentionedByPhone ? 'owner mentioned by phone' : 'not matched';
      return done({ matched }, matched, matched ? `matched: ${reason}` : 'owner not mentioned or direct');
    }

    if (type === 'condition_json_found' || type === 'condition_json_missing') {
      const pathExpr = trimAutomationText(context.path || value || 'responseFirst');
      const target = automationValueAtPath(context, pathExpr);
      const found = automationValueExists(target);
      const matched = type === 'condition_json_found' ? found : !found;
      let preview = '';
      if (found && target != null) {
        try {
          const raw = typeof target === 'object' ? JSON.stringify(target) : String(target);
          preview = raw.length > 120 ? raw.slice(0, 120) + '…' : raw;
        } catch {}
      }
      const resultMsg = type === 'condition_json_found'
        ? (found ? `found at ${pathExpr}: ${preview}` : `not found at path: ${pathExpr || '(empty)'}`)
        : (found ? `present at ${pathExpr} (condition: missing) — skipped` : `missing at path: ${pathExpr || '(empty)'}`);
      return done({ matched }, matched, resultMsg);
    }

    if (type === 'condition_ai_type') {
      const expected = trimAutomationText(context.expectedType || value).toLowerCase();
      const actual = trimAutomationText(context.aiType || '').toLowerCase();
      const matched = !!expected && actual === expected;
      return done({ matched }, matched, matched ? `AI type ${actual}` : `AI type ${actual || 'none'}`);
    }

    if (type === 'action_delay') {
      const delayMs = Math.min(Math.max(Number(context.delay || value || 0) || 0, 0), 600000);
      if (delayMs > 0) await sleep(delayMs);
      return done({ result: `delayed ${delayMs}ms` }, true, `delay ${delayMs}ms`);
    }

    if (!type.startsWith('action_')) {
      return done({}, true, 'node passed');
    }

    const targetChatIds = firstAutomationJidList(chatIds, context.targetChatId, context.groupId, context.id);
    const targetChatId = targetChatIds[0] || '';
    const sendRuntimeOptions = automationSendRuntimeOptions(context);
    const sendAutomationText = (target, text, options = {}) => this.sendTextMessage(target, text, { ...options, ...sendRuntimeOptions })
      .then((result) => { recordAutomationOutbound(this.sessionId, target, result, String(text || '')); return result; });
    const sendAutomationMessage = (target, content, options = {}) => this.sendMessage(target, content, { ...options, ...sendRuntimeOptions })
      .then((result) => { recordAutomationOutbound(this.sessionId, target, result, automationContentPreview(content)); return result; });

    if (type === 'action_send' || type === 'action_send_content') {
      const contentType = trimAutomationText(context.contentType || 'text').toLowerCase();
      const text = automationConfiguredMessageText(context, nodeData);
      const url = trimAutomationText(context.url || value);
      if (contentType === 'text' && (!targetChatIds.length || !text)) return done({ error: 'chatId and message are required' }, false, 'missing chatId/message');
      if (contentType === 'text') {
        const shouldQuoteSource = ['1', 'true', 'yes', 'on'].includes(trimAutomationText(context.replyToSource || context.quoteSource || context.quoted).toLowerCase());
        const quoted = shouldQuoteSource && rawMessage?.key?.id && rawMessage?.message ? rawMessage : null;
        const sent = await runAutomationSendFanout(targetChatIds, (target) => sendAutomationText(target, text, quoted ? { quoted } : {}));
        return done(automationSendOutput(sent, targetChatIds), true, automationSentDetail('text', targetChatIds));
      }
      if (contentType === 'image') {
        if (!targetChatIds.length || !url) return done({ error: 'chatId and url are required' }, false, 'missing image url');
        const sent = await runAutomationSendFanout(targetChatIds, (target) => sendAutomationMessage(target, { image: { url }, caption: trimAutomationText(context.caption) || undefined }));
        return done(automationSendOutput(sent, targetChatIds), true, automationSentDetail('image', targetChatIds));
      }
      if (contentType === 'video') {
        if (!targetChatIds.length || !url) return done({ error: 'chatId and url are required' }, false, 'missing video url');
        const sent = await runAutomationSendFanout(targetChatIds, (target) => sendAutomationMessage(target, { video: { url }, caption: trimAutomationText(context.caption) || undefined }));
        return done(automationSendOutput(sent, targetChatIds), true, automationSentDetail('video', targetChatIds));
      }
      if (contentType === 'audio') {
        if (!targetChatIds.length || !url) return done({ error: 'chatId and url are required' }, false, 'missing audio url');
        const sent = await runAutomationSendFanout(targetChatIds, (target) => sendAutomationMessage(target, { audio: { url }, mimetype: trimAutomationText(context.mimetype) || 'audio/ogg; codecs=opus' }));
        return done(automationSendOutput(sent, targetChatIds), true, automationSentDetail('audio', targetChatIds));
      }
      if (contentType === 'document') {
        if (!targetChatIds.length || !url) return done({ error: 'chatId and url are required' }, false, 'missing document url');
        const sent = await runAutomationSendFanout(targetChatIds, (target) => sendAutomationMessage(target, { document: { url }, fileName: trimAutomationText(context.filename) || 'document', mimetype: trimAutomationText(context.mimetype) || 'application/octet-stream', caption: trimAutomationText(context.caption) || undefined }));
        return done(automationSendOutput(sent, targetChatIds), true, automationSentDetail('document', targetChatIds));
      }
      if (contentType === 'location') {
        const coordinateValue = context.coordinates || value;
        const [latValue, lngValue] = Array.isArray(coordinateValue) ? coordinateValue : trimAutomationText(coordinateValue).split(',').map((item) => item.trim());
        const latitude = Number(context.latitude ?? latValue);
        const longitude = Number(context.longitude ?? lngValue);
        if (!targetChatIds.length || !Number.isFinite(latitude) || !Number.isFinite(longitude)) return done({ error: 'chatId, latitude, and longitude are required' }, false, 'missing location');
        const sent = await runAutomationSendFanout(targetChatIds, (target) => sendAutomationMessage(target, { location: { degreesLatitude: latitude, degreesLongitude: longitude, name: trimAutomationText(context.name) || undefined } }));
        return done(automationSendOutput(sent, targetChatIds), true, automationSentDetail('location', targetChatIds));
      }
      if (contentType === 'contact') {
        const directory = readModel.getContactDirectoryForSession(this.sessionId);
        const contactId = normalizeJid(context.contactId || value || sender);
        const phone = normalizeAutomationPhone(context.phone || contactId);
        const known = (contactId && directory.byJid?.get(contactId)) || (phone && directory.byPhone?.get(phone)) || null;
        const contactName = trimAutomationText(context.contactName) || pickIdentityDisplayName(known) || trimAutomationText(value || `+${phone}`);
        const digits = normalizeAutomationPhone(known?.phone || context.phone || contactId);
        if (!targetChatIds.length || !contactName || !digits) return done({ error: 'chatId, contactName and phone are required' }, false, 'missing contact data');
        const sent = await runAutomationSendFanout(targetChatIds, (target) => sendAutomationMessage(target, { contacts: { displayName: contactName, contacts: [{ displayName: contactName, vcard: buildAutomationVcard(contactName, digits) }] } }));
        return done(automationSendOutput(sent, targetChatIds), true, automationSentDetail('contact', targetChatIds));
      }
      if (contentType === 'poll') {
        const question = trimAutomationText(context.question || value);
        const options = automationArrayValue(context.options)
          .map((item) => trimAutomationText(item))
          .filter(Boolean);
        if (!targetChatIds.length || !question || options.length < 2) return done({ error: 'chatId, question, and at least two options are required' }, false, 'missing poll data');
        const sent = await runAutomationSendFanout(targetChatIds, (target) => sendAutomationMessage(target, { poll: { name: question, values: options, selectableCount: Math.min(Math.max(Number(context.selectableCount || 1) || 1, 1), options.length) } }));
        return done(automationSendOutput(sent, targetChatIds), true, automationSentDetail('poll', targetChatIds));
      }
      return done({ error: `Unknown content type: ${contentType}` }, false, `unknown content ${contentType}`);
    }

    if (type === 'action_http') {
      context.url = context.url || value;
      return this.executeAutomationNode({ ...node, type: 'action_call_api' }, context, previousOutputs);
    }

    if (type === 'action_contact_lookup') {
      const directory = readModel.getContactDirectoryForSession(this.sessionId);
      const lookupValue = context.sender || context.participant || context.contactId || context.phone || value;
      const contactJid = normalizeJid(lookupValue);
      const contactPhone = normalizeAutomationPhone(lookupValue || context.phone);
      const known = (contactJid && directory.byJid?.get(contactJid))
        || (contactPhone && directory.byPhone?.get(contactPhone))
        || null;
      const contactName = pickIdentityDisplayName(known);
      return done({
        contactKnown: Boolean(known),
        contactJid: known?.jid || contactJid || '',
        contactPhone: normalizeAutomationPhone(known?.phone || contactPhone),
        contactName,
        contact: known || null,
      }, true, known ? `contact found: ${contactName || contactJid || contactPhone}` : 'contact not saved');
    }

    if (type === 'action_clear_pending_context') {
      const flowId = Number(context.flowId || context.pendingContext?.flowId || 0) || 0;
      if (!flowId) return done({ cleared: false, error: 'flowId is required' }, false, 'missing flowId');
      const clearAll = automationClearAllPendingContextsRequested(context);
      const clearedCount = this.clearAutomationPendingContext(flowId, context);
      const { chatId: pendingChatId, senderKey } = this.automationPendingContextKey(context);
      const contextKey = clearAll ? '*' : this.automationContextKey(context);
      return done({
        cleared: clearedCount > 0,
        clearedCount,
        flowId,
        clearMode: clearAll ? 'all' : 'context',
        contextKey,
        chatId: pendingChatId,
        senderKey,
        result: clearedCount > 0
          ? (clearAll ? 'pending follow-up contexts cleared' : 'pending follow-up cleared')
          : 'no pending follow-up context',
      }, true, clearedCount > 0
        ? (clearAll ? 'pending follow-up contexts cleared' : 'pending follow-up cleared')
        : 'no pending follow-up context');
    }

    if (type === 'action_ai_memory') {
      const flowId = Number(context.flowId || context.pendingContext?.flowId || 0) || 0;
      if (!flowId) return done({ error: 'flowId is required', hasMemory: false }, false, 'missing flowId');
      const scope = { ...context, allowPendingContextFallback: true };
      const pendingContext = this.getAutomationPendingContext(flowId, scope);
      const pendingContexts = this.getAutomationPendingContexts(flowId, scope);
      const memoryOutput = buildAutomationAiMemoryOutput(context, nodeData, pendingContext, pendingContexts);
      const stages = [
        { stage: 'resolve_input', status: 'ok', detail: `flow ${flowId}; context ${memoryOutput.memoryContextKey}; ${Object.keys(this.buildAutomationResolvedInputRows(node, context)).length} configured field(s)` },
        { stage: 'load_memory', status: memoryOutput.hasMemory ? 'ok' : 'skipped', detail: memoryOutput.hasMemory ? `loaded ${memoryOutput.memoryCount} compact context(s)` : 'no saved pending context matched this chat and sender' },
        { stage: 'compact_memory', status: 'ok', detail: `produced compact memory fields for downstream AI tools` },
        { stage: 'produce_output', status: 'ok', detail: `produced ${Object.keys(memoryOutput).length} own field(s)` },
      ];
      return done(memoryOutput, true, memoryOutput.result, stages);
    }

    if (type === 'action_ai_context') {
      const contextOutput = buildAutomationAiContextOutput(context, nodeData);
      const stages = [
        { stage: 'resolve_input', status: 'ok', detail: `${Object.keys(this.buildAutomationResolvedInputRows(node, context)).length} configured field(s)` },
        { stage: 'compact_context', status: contextOutput.hasContext ? 'ok' : 'skipped', detail: contextOutput.hasContext ? `${contextOutput.contextKeys.length} context key(s); ${contextOutput.compactText.length} compact char(s)` : 'no context fields available' },
        { stage: 'produce_output', status: 'ok', detail: `produced ${Object.keys(contextOutput).length} own field(s)` },
      ];
      return done(contextOutput, true, contextOutput.result, stages);
    }

    if (type === 'action_ai_transform') {
      const transformOutput = buildAutomationAiTransformOutput(context, nodeData);
      const stages = [
        { stage: 'resolve_input', status: 'ok', detail: `${Object.keys(this.buildAutomationResolvedInputRows(node, context)).length} configured field(s); ${transformOutput.originalText.length} input char(s)` },
        { stage: 'transform_text', status: 'ok', detail: transformOutput.transformRules.length ? `applied ${transformOutput.transformRules.join(', ')}` : 'no transform rules applied' },
        { stage: 'compact_context', status: 'ok', detail: `${transformOutput.compactText.length} compact char(s)` },
        { stage: 'produce_output', status: 'ok', detail: `produced ${Object.keys(transformOutput).length} own field(s)` },
      ];
      return done(transformOutput, true, transformOutput.result, stages);
    }

    if (type === 'action_ai_schema') {
      const schemaOutput = buildAutomationAiSchemaOutput(context, nodeData);
      const stages = [
        { stage: 'resolve_input', status: 'ok', detail: `${Object.keys(this.buildAutomationResolvedInputRows(node, context)).length} configured field(s)` },
        { stage: 'build_schema', status: schemaOutput.hasSchema ? 'ok' : 'skipped', detail: schemaOutput.hasSchema ? `${Object.keys(schemaOutput.schemaJson?.properties || {}).length} schema field(s)` : 'no schema fields configured' },
        { stage: 'produce_output', status: 'ok', detail: `produced ${Object.keys(schemaOutput).length} own field(s)` },
      ];
      return done(schemaOutput, true, schemaOutput.result, stages);
    }

    if (AUTOMATION_AI_GENERATE_ACTIONS.has(type)) {
      const structuredModuleRequested = type === 'action_ai_module'
        || (!trimAutomationText(context.prompt) && ['task', 'schema', 'memory', 'transform', 'aiTools', 'tools', 'mode', 'aiMode', 'text', 'value']
          .some((key) => trimAutomationText(context[key] ?? nodeData[key])));
      const moduleRequest = structuredModuleRequested
        ? this.buildAutomationAiModuleRequest(context, nodeData)
        : null;
      const prompt = trimAutomationText(moduleRequest?.prompt || context.prompt);
      if (!prompt) return done({ error: 'prompt is required' }, false, 'missing prompt');
      delete context.context;
      if (moduleRequest?.responseFormat) context.responseFormat = moduleRequest.responseFormat;
      const aiConfig = this.getAutomationAiConfig(context);
      const aiDryRun = automationTruthy(context.aiDryRun || context.dryRun || context.previewOnly || context.tryAi);
      const aiSystem = aiConfig.responseFormat === 'json'
        ? (moduleRequest?.system || 'Return valid JSON only. The whole response must be one JSON object matching the user schema. No markdown or prose.')
        : (moduleRequest?.system || 'You are a concise WhatsApp automation assistant. Follow the user prompt exactly.');
      const aiPreview = {
        provider: aiConfig.provider,
        providerLabel: aiConfig.providerLabel,
        model: aiConfig.model,
        responseFormat: aiConfig.responseFormat,
        maxTokens: aiConfig.maxTokens,
        temperature: aiConfig.temperature,
        prompt,
        system: aiSystem,
        ...(moduleRequest ? { module: moduleRequest.module } : {}),
      };
      if (aiDryRun) {
        const previewStages = [
          { stage: 'resolve_input', status: 'ok', detail: `provider ${aiConfig.providerLabel}; model ${aiConfig.model}; prompt ${prompt.length} chars; max ${aiConfig.maxTokens} output tokens` },
          ...(moduleRequest ? [
            { stage: 'ai_module_tools', status: 'ok', detail: `tools ${moduleRequest.module.tools.join(', ')}; mode ${moduleRequest.module.mode}; ${moduleRequest.module.transform.length} transform(s)` },
          ] : []),
          { stage: 'prepare_ai_request', status: 'skipped', detail: `dry run preview only; response ${aiConfig.responseFormat}; no provider request sent` },
          { stage: 'produce_output', status: 'ok', detail: 'produced AI request preview' },
        ];
        return done({
          aiText: '',
          responseText: '',
          responseJson: null,
          responseData: null,
          responseFirst: null,
          aiType: '',
          aiDryRun: true,
          aiPreview,
          aiPrompt: prompt,
          ...(moduleRequest ? {
            aiModule: moduleRequest.module,
            aiTools: moduleRequest.module.tools,
            compactContext: moduleRequest.compactContext,
            memorySummary: moduleRequest.memorySummary,
            transformedText: moduleRequest.transformedText,
            promptChars: moduleRequest.module.promptChars,
            promptTokensEstimate: moduleRequest.module.promptTokensEstimate,
            promptBudgetChars: moduleRequest.module.promptBudgetChars,
          } : { promptChars: prompt.length }),
          result: 'AI dry run preview',
        }, true, 'AI dry run preview', previewStages);
      }
      if (!aiConfig.apiKey) {
        return done({ error: `${aiConfig.providerLabel} API key is not configured` }, false, 'AI key not configured');
      }
      if (aiConfig.provider === 'cloudflare' && !aiConfig.accountId) {
        return done({ error: 'Cloudflare Account ID is not configured' }, false, 'Cloudflare account ID not configured');
      }
      const aiStages = [
        { stage: 'resolve_input', status: 'ok', detail: `provider ${aiConfig.providerLabel}; model ${aiConfig.model}; prompt ${prompt.length} chars; max ${aiConfig.maxTokens} output tokens` },
        ...(moduleRequest ? [
          { stage: 'ai_module_tools', status: 'ok', detail: `tools ${moduleRequest.module.tools.join(', ')}; mode ${moduleRequest.module.mode}; ${moduleRequest.module.transform.length} transform(s)` },
        ] : []),
        { stage: 'prepare_ai_request', status: 'ok', detail: `response ${aiConfig.responseFormat}; temperature ${aiConfig.temperature}` },
      ];
      let aiText = '';
      try {
        aiText = await runAutomationAiText({
          provider: aiConfig.provider,
          apiKey: aiConfig.apiKey,
          accountId: aiConfig.accountId,
          model: aiConfig.model,
          system: aiSystem,
          user: prompt,
          responseJson: aiConfig.responseFormat === 'json',
          maxTokens: aiConfig.maxTokens,
          temperature: aiConfig.temperature,
        });
        aiStages.push({ stage: 'ai_response', status: 'ok', detail: `received ${aiText.length} chars from ${aiConfig.providerLabel}` });
      } catch (error) {
        aiStages.push({ stage: 'ai_response', status: 'error', detail: error.message });
        return done({ error: error.message }, false, `AI error: ${error.message}`, aiStages);
      }
      const parsedAiJson = parseAutomationJson(aiText, null);
      const usedPlainTextJsonFallback = !parsedAiJson && aiConfig.responseFormat === 'json' && !!trimAutomationText(aiText);
      const responseJson = this.normalizeAutomationAiResponseJson(
        parsedAiJson || (usedPlainTextJsonFallback ? automationPlainTextAiFallbackResponse(aiText, context) : null),
        context,
      );
      const responseData = responseJson?.data ?? responseJson?.results ?? responseJson?.items ?? (Array.isArray(responseJson) ? responseJson : null);
      const responseFirst = Array.isArray(responseData) ? responseData[0] : responseData;
      const aiType = trimAutomationText(
        responseJson?.type
        || responseJson?.aiType
        || responseJson?.intent
        || responseJson?.category
        || responseFirst?.type
        || responseFirst?.aiType
        || responseFirst?.intent
        || responseFirst?.category,
      );
      const genericOutputs = collectAutomationGenericJsonOutputs(responseJson, responseData, responseFirst, context.outputFields || nodeData.outputFields || '');
      aiStages.push({
        stage: 'parse_response',
        status: 'ok',
        detail: responseJson ? `${usedPlainTextJsonFallback ? 'wrapped plain text as fallback JSON' : 'parsed JSON'}${aiType ? `; aiType=${aiType}` : ''}${Object.keys(genericOutputs).length ? `; ${Object.keys(genericOutputs).length} dynamic field(s)` : ''}` : 'response was plain text',
      });
      aiStages.push({ stage: 'produce_output', status: 'ok', detail: `produced ${responseJson ? 'text and parsed JSON fields' : 'text output'}` });
      return done({
        aiText,
        responseText: aiText,
        responseJson,
        responseData,
        responseFirst,
        aiType,
        ...(moduleRequest ? {
          aiModule: moduleRequest.module,
          aiTools: moduleRequest.module.tools,
          compactContext: moduleRequest.compactContext,
          memorySummary: moduleRequest.memorySummary,
          transformedText: moduleRequest.transformedText,
          promptChars: moduleRequest.module.promptChars,
          promptTokensEstimate: moduleRequest.module.promptTokensEstimate,
          promptBudgetChars: moduleRequest.module.promptBudgetChars,
        } : {}),
        ...genericOutputs,
        result: aiText,
      }, true, aiType ? `AI generated ${aiType}` : 'AI generated response', aiStages);
    }

    if (type === 'action_db') {
      const parseDbActions = () => {
        const parsed = parseAutomationJson(context.dbActions, null);
        if (Array.isArray(parsed)) return parsed;
        if (parsed && typeof parsed === 'object') return [parsed];
        const operation = trimAutomationText(context.operation || context.sqlOperation || context.dbAction || value);
        return operation ? [{
          operation,
          table: context.table,
          valuesJson: context.valuesJson,
          values: context.values,
          whereJson: context.whereJson,
          conflictFields: context.conflictFields,
          limit: context.limit,
        }] : [];
      };
      try {
        const actions = parseDbActions();
        if (!actions.length) return done({ error: 'operation is required' }, false, 'operation is required');
        const results = actions.map((entry) => this.executeAutomationDbSqlOperation(entry, context, node));
        const last = results[results.length - 1] || {};
        return done({
          ...last,
          actions: results,
          actionCount: results.length,
          result: results.map((item) => `${item.operation} ${item.table}: ${item.rowCount}`).join('; '),
        }, true, results.length === 1 ? `${last.operation} ${last.table}: ${last.rowCount}` : `${results.length} DB operations complete`);
      } catch (error) {
        return done({ error: error.message }, false, error.message);
      }
    }

    if (type === 'action_chat') {
      const action = trimAutomationText(context.chatAction || value).toLowerCase();
      if (action === 'react') return this.executeAutomationNode({ ...node, type: 'action_react_to_message' }, context, previousOutputs);
      if (action === 'forward') return this.executeAutomationNode({ ...node, type: 'action_forward_to_chat' }, context, previousOutputs);
      if (action === 'archive') return this.executeAutomationNode({ ...node, type: 'action_archive_chat' }, context, previousOutputs);
      if (action === 'mute') return this.executeAutomationNode({ ...node, type: 'action_mute_chat' }, context, previousOutputs);
      if (action === 'pin') return this.executeAutomationNode({ ...node, type: 'action_pin_chat' }, context, previousOutputs);
      if (action === 'block') return this.executeAutomationNode({ ...node, type: 'action_block_contact' }, context, previousOutputs);
      if (action === 'label') return this.executeAutomationNode({ ...node, type: 'action_add_label' }, context, previousOutputs);
      if (action === 'disappearing') return this.executeAutomationNode({ ...node, type: 'action_set_disappearing' }, context, previousOutputs);
      if (['typing', 'recording', 'paused', 'available', 'unavailable', 'presence_subscribe', 'subscribe_presence'].includes(action)) {
        return this.executeAutomationNode({ ...node, type: 'action_presence' }, { ...context, presenceAction: action }, previousOutputs);
      }
      return done({ error: `Unknown chat action: ${action}` }, false, `unknown chat action ${action}`);
    }

    if (type === 'action_presence') {
      const presenceAction = normalizeAutomationPresenceAction(context.presenceAction || context.presence || value || 'composing');
      if (!targetChatId) return done({ error: 'chatId is required' }, false, 'missing chatId');
      if (!presenceAction) return done({ error: 'presenceAction is required' }, false, 'missing presence action');
      if (presenceAction === 'subscribe') {
        await this.subscribePresence(targetChatId);
        return done({ result: 'subscribed', presenceAction, chatId: targetChatId }, true, `subscribed presence for ${targetChatId}`);
      }
      await this.sendPresence(targetChatId, presenceAction);
      const held = ['composing', 'recording'].includes(presenceAction)
        ? this.startAutomationPresenceHold(context.automationRunId, targetChatId, presenceAction, { skipInitial: true })
        : null;
      return done({ result: held ? 'held' : 'sent', presenceAction, chatId: targetChatId }, true, `${held ? 'holding' : 'sent'} ${presenceAction} presence to ${targetChatId}`);
    }

    if (type === 'action_group') {
      const action = trimAutomationText(context.groupAction || value).toLowerCase();
      const map = { add: 'action_group_add_participants', remove: 'action_group_remove_participants', promote: 'action_group_promote_participants', demote: 'action_group_demote_participants', approve_join: 'action_approve_join_request', subject: 'action_group_update_subject', description: 'action_group_update_description', setting: 'action_group_update_settings' };
      if (map[action]) return this.executeAutomationNode({ ...node, type: map[action] }, context, previousOutputs);
      return done({ error: `Unknown group action: ${action}` }, false, `unknown group action ${action}`);
    }

    if (type === 'action_profile') {
      const action = trimAutomationText(context.profileAction || value).toLowerCase();
      if (action === 'profile_status') return this.executeAutomationNode({ ...node, type: 'action_update_my_status' }, context, previousOutputs);
      if (action === 'profile_name') return this.executeAutomationNode({ ...node, type: 'action_update_profile_name' }, context, previousOutputs);
      if (action === 'text_status') return this.executeAutomationNode({ ...node, type: 'action_send_text_status' }, context, previousOutputs);
      return done({ error: `Unknown profile action: ${action}` }, false, `unknown profile action ${action}`);
    }

    if (type === 'action_ai_reply') {
      const sourceText = trimAutomationText(context.text || context.message || value);
      const prompt = trimAutomationText(context.prompt || 'Write a concise WhatsApp reply.');
      const aiConfig = this.getAutomationAiConfig(context);
      if (!aiConfig.apiKey) {
        return done({ error: `${aiConfig.providerLabel} API key is not configured` }, false, 'AI key not configured');
      }
      if (aiConfig.provider === 'cloudflare' && !aiConfig.accountId) {
        return done({ error: 'Cloudflare Account ID is not configured' }, false, 'Cloudflare account ID not configured');
      }
      let aiText = '';
      try {
        aiText = await runAutomationAiText({
          provider: aiConfig.provider,
          apiKey: aiConfig.apiKey,
          accountId: aiConfig.accountId,
          model: aiConfig.model,
          system: prompt,
          user: sourceText,
          maxTokens: aiConfig.maxTokens,
          temperature: aiConfig.temperature,
        });
      } catch (error) {
        return done({ error: error.message }, false, `AI error: ${error.message}`);
      }
      if (!targetChatIds.length || !aiText) return done({ error: 'chatId and text are required' }, false, 'missing chatId/text');
      const sent = await runAutomationSendFanout(targetChatIds, (target) => sendAutomationText(target, aiText));
      return done(automationSendOutput(sent, targetChatIds, { aiText }), true, automationSentDetail('AI reply', targetChatIds));
    }

    if (type === 'action_send_message') {
      const text = automationConfiguredMessageText(context, nodeData);
      if (!targetChatIds.length || !text) return done({ error: 'chatId and message are required' }, false, 'missing chatId/message');
      const shouldQuoteSource = ['1', 'true', 'yes', 'on'].includes(trimAutomationText(context.replyToSource || context.quoteSource || context.quoted).toLowerCase());
      const quoted = shouldQuoteSource && rawMessage?.key?.id && rawMessage?.message ? rawMessage : null;
      const sent = await runAutomationSendFanout(targetChatIds, (target) => sendAutomationText(target, text, quoted ? { quoted } : {}));
      return done(automationSendOutput(sent, targetChatIds), true, automationSentDetail('text', targetChatIds));
    }

    if (type === 'action_send_media') {
      const mediaKind = trimAutomationText(context.mediaKind || context.contentType || 'image').toLowerCase();
      const url = trimAutomationText(context.url || value);
      if (!targetChatIds.length || !url) return done({ error: 'chatId and url are required' }, false, 'missing media url');
      if (mediaKind === 'image') {
        const sent = await runAutomationSendFanout(targetChatIds, (target) => sendAutomationMessage(target, { image: { url }, caption: trimAutomationText(context.caption) || undefined }));
        return done(automationSendOutput(sent, targetChatIds), true, automationSentDetail('image', targetChatIds));
      }
      if (mediaKind === 'video') {
        const sent = await runAutomationSendFanout(targetChatIds, (target) => sendAutomationMessage(target, { video: { url }, caption: trimAutomationText(context.caption) || undefined }));
        return done(automationSendOutput(sent, targetChatIds), true, automationSentDetail('video', targetChatIds));
      }
      if (mediaKind === 'audio') {
        const sent = await runAutomationSendFanout(targetChatIds, (target) => sendAutomationMessage(target, { audio: { url }, mimetype: trimAutomationText(context.mimetype) || 'audio/ogg; codecs=opus' }));
        return done(automationSendOutput(sent, targetChatIds), true, automationSentDetail('audio', targetChatIds));
      }
      if (mediaKind === 'document') {
        const sent = await runAutomationSendFanout(targetChatIds, (target) => sendAutomationMessage(target, {
          document: { url },
          fileName: trimAutomationText(context.filename) || 'document',
          mimetype: trimAutomationText(context.mimetype) || 'application/octet-stream',
          caption: trimAutomationText(context.caption) || undefined,
        }));
        return done(automationSendOutput(sent, targetChatIds), true, automationSentDetail('document', targetChatIds));
      }
      return done({ error: `Unknown media type: ${mediaKind}` }, false, `unknown media ${mediaKind}`);
    }

    if (type === 'action_send_image') {
      const url = trimAutomationText(context.url || value);
      if (!targetChatIds.length || !url) return done({ error: 'chatId and url are required' }, false, 'missing image url');
      const sent = await runAutomationSendFanout(targetChatIds, (target) => sendAutomationMessage(target, { image: { url }, caption: trimAutomationText(context.caption) || undefined }));
      return done(automationSendOutput(sent, targetChatIds), true, automationSentDetail('image', targetChatIds));
    }

    if (type === 'action_send_video') {
      const url = trimAutomationText(context.url || value);
      if (!targetChatIds.length || !url) return done({ error: 'chatId and url are required' }, false, 'missing video url');
      const sent = await runAutomationSendFanout(targetChatIds, (target) => sendAutomationMessage(target, { video: { url }, caption: trimAutomationText(context.caption) || undefined }));
      return done(automationSendOutput(sent, targetChatIds), true, automationSentDetail('video', targetChatIds));
    }

    if (type === 'action_send_audio') {
      const url = trimAutomationText(context.url || value);
      if (!targetChatIds.length || !url) return done({ error: 'chatId and url are required' }, false, 'missing audio url');
      const sent = await runAutomationSendFanout(targetChatIds, (target) => sendAutomationMessage(target, { audio: { url }, mimetype: trimAutomationText(context.mimetype) || 'audio/ogg; codecs=opus' }));
      return done(automationSendOutput(sent, targetChatIds), true, automationSentDetail('audio', targetChatIds));
    }

    if (type === 'action_send_document') {
      const url = trimAutomationText(context.url || value);
      if (!targetChatIds.length || !url) return done({ error: 'chatId and url are required' }, false, 'missing document url');
      const sent = await runAutomationSendFanout(targetChatIds, (target) => sendAutomationMessage(target, {
        document: { url },
        fileName: trimAutomationText(context.filename) || 'document',
        mimetype: trimAutomationText(context.mimetype) || 'application/octet-stream',
        caption: trimAutomationText(context.caption) || undefined,
      }));
      return done(automationSendOutput(sent, targetChatIds), true, automationSentDetail('document', targetChatIds));
    }

    if (type === 'action_send_location') {
      const coordinateValue = context.coordinates || value;
      const [latValue, lngValue] = Array.isArray(coordinateValue)
        ? coordinateValue
        : trimAutomationText(coordinateValue).split(',').map((item) => item.trim());
      const latitude = Number(context.latitude ?? latValue);
      const longitude = Number(context.longitude ?? lngValue);
      if (!targetChatIds.length || !Number.isFinite(latitude) || !Number.isFinite(longitude)) {
        return done({ error: 'chatId, latitude, and longitude are required' }, false, 'missing location');
      }
      const sent = await runAutomationSendFanout(targetChatIds, (target) => sendAutomationMessage(target, {
        location: {
          degreesLatitude: latitude,
          degreesLongitude: longitude,
          name: trimAutomationText(context.name) || undefined,
        },
      }));
      return done(automationSendOutput(sent, targetChatIds), true, automationSentDetail('location', targetChatIds));
    }

    if (type === 'action_send_contact') {
      const directory = readModel.getContactDirectoryForSession(this.sessionId);
      const contactId = normalizeJid(context.contactId || value || sender);
      const phone = normalizeAutomationPhone(context.phone || contactId);
      const known = (contactId && directory.byJid?.get(contactId)) || (phone && directory.byPhone?.get(phone)) || null;
      // Prefer directory lookup, fall back to explicitly provided name/phone (works in test mode)
      const contactName = trimAutomationText(context.contactName)
        || pickIdentityDisplayName(known)
        || trimAutomationText(value || `+${phone}`);
      const digits = normalizeAutomationPhone(known?.phone || context.phone || contactId);
      if (!targetChatIds.length || !contactName || !digits) return done({ error: 'chatId, contactName and phone are required' }, false, 'missing contact data');
      const sent = await runAutomationSendFanout(targetChatIds, (target) => sendAutomationMessage(target, {
        contacts: {
          displayName: contactName,
          contacts: [{ displayName: contactName, vcard: buildAutomationVcard(contactName, digits) }],
        },
      }));
      return done(automationSendOutput(sent, targetChatIds), true, automationSentDetail('contact', targetChatIds));
    }

    if (type === 'action_send_poll') {
      const question = trimAutomationText(context.question || value);
      const options = automationArrayValue(context.options)
        .map((item) => trimAutomationText(item))
        .filter(Boolean);
      if (!targetChatIds.length || !question || options.length < 2) return done({ error: 'chatId, question, and at least two options are required' }, false, 'missing poll data');
      const sent = await runAutomationSendFanout(targetChatIds, (target) => sendAutomationMessage(target, {
        poll: {
          name: question,
          values: options,
          selectableCount: Math.min(Math.max(Number(context.selectableCount || 1) || 1, 1), options.length),
        },
      }));
      return done(automationSendOutput(sent, targetChatIds), true, automationSentDetail('poll', targetChatIds));
    }

    if (type === 'action_add_label') {
      const labelId = trimAutomationText(context.label || value);
      if (!targetChatId || !labelId) return done({ error: 'chatId and label are required' }, false, 'missing label');
      await this.addChatLabel(targetChatId, labelId);
      return done({ result: 'label_added' }, true, `added label ${labelId}`);
    }

    if (type === 'action_ai_classify') {
      const sourceText = trimAutomationText(context.text || value);
      const prompt = trimAutomationText(context.prompt || '');
      const aiConfig = this.getAutomationAiConfig(context);
      if (!aiConfig.apiKey) {
        return done({ error: `${aiConfig.providerLabel} API key is not configured`, aiType: '' }, false, 'AI key not configured');
      }
      if (aiConfig.provider === 'cloudflare' && !aiConfig.accountId) {
        return done({ error: 'Cloudflare Account ID is not configured', aiType: '' }, false, 'Cloudflare account ID not configured');
      }
      let aiText = '';
      let responseJson = null;
      let responseData = null;
      let responseFirst = null;
      let aiType = '';
      try {
        aiText = await runAutomationAiText({
          provider: aiConfig.provider,
          apiKey: aiConfig.apiKey,
          accountId: aiConfig.accountId,
          model: aiConfig.model,
          responseJson: true,
          maxTokens: aiConfig.maxTokens,
          temperature: aiConfig.temperature,
          system: 'Classify the WhatsApp automation input. Return JSON only. Include a concise string type field.',
          user: `${prompt}\n${sourceText}`,
        });
        responseJson = parseAutomationJson(aiText, null);
        responseData = responseJson?.data ?? responseJson?.results ?? responseJson?.items ?? (Array.isArray(responseJson) ? responseJson : null);
        responseFirst = Array.isArray(responseData) ? responseData[0] : responseData;
        aiType = trimAutomationText(responseJson?.type || responseJson?.aiType || responseJson?.intent || responseJson?.category || responseFirst?.type || responseFirst?.aiType);
      } catch (error) {
        return done({ error: error.message, aiType }, false, `AI error: ${error.message}`);
      }
      const genericOutputs = collectAutomationGenericJsonOutputs(responseJson, responseData, responseFirst, context.outputFields || nodeData.outputFields || '');
      return done({
        aiText,
        responseText: aiText,
        responseJson,
        responseData,
        responseFirst,
        aiType,
        ...genericOutputs,
        result: aiType,
      }, true, aiType ? `classified ${aiType}` : 'classified input');
    }

    if (type === 'action_call_api' || type === 'action_call_webhook') {
      const inlineValue = trimAutomationText(value);
      const inlineMatch = inlineValue.match(/^(GET|POST|PUT|PATCH|DELETE)\s+(https?:\/\/\S+)$/i);
      const url = trimAutomationText(context.url || inlineMatch?.[2] || inlineValue);
      if (!url) return done({ error: 'url is required' }, false, 'missing url');
      const method = trimAutomationText(context.method || inlineMatch?.[1] || 'POST').toUpperCase() || 'POST';
      const bodyValue = context.body ?? context.payload ?? previousOutputs;
      const httpStages = [
        { stage: 'resolve_input', status: 'ok', detail: `${method} ${url.replace(/([?&](?:token|key|api_key|apikey|access_token)=)[^&]+/ig, '$1***')}` },
        { stage: 'prepare_request', status: 'ok', detail: method === 'GET' ? 'GET request without body' : 'JSON request body prepared' },
      ];
      const cacheContext = automationHttpCacheContext(context, nodeData);
      const cacheTtlMs = method === 'GET' && automationHasHttpCacheTtlConfig(nodeData) ? automationHttpCacheTtlMs(cacheContext) : 0;
      const cacheKey = cacheTtlMs > 0 ? automationHttpCacheKey(method, url, bodyValue, cacheContext) : '';
      if (cacheKey) {
        const cached = this.getAutomationHttpCacheEntry(cacheKey);
        if (cached) {
          const cachedStatus = Number(cached.responseStatus || cached.result || 200) || 200;
          httpStages.push({ stage: 'cache_lookup', status: 'ok', detail: 'served cached HTTP response' });
          httpStages.push({ stage: 'produce_output', status: 'ok', detail: `produced cached status, text, JSON, first row, and total count` });
          return done({ ...cached, cacheHit: true }, cached.responseOk !== false, `${method} ${cachedStatus} cache`, httpStages);
        }
        httpStages.push({ stage: 'cache_lookup', status: 'skipped', detail: 'no cached response' });
      }
      const controller = typeof AbortController === 'function' ? new AbortController() : null;
      const timer = controller ? setTimeout(() => controller.abort(), AUTOMATION_HTTP_TIMEOUT_MS) : null;
      let response;
      let responseText = '';
      try {
        response = await fetch(url, {
          method,
          headers: { 'Content-Type': 'application/json' },
          signal: controller?.signal,
          body: method === 'GET' ? undefined : safeAutomationJson(bodyValue),
        });
        responseText = await response.text().catch(() => '');
        httpStages.push({ stage: 'receive_response', status: response.ok ? 'ok' : 'error', detail: `${response.status} ${response.statusText || ''}`.trim() });
      } catch (error) {
        const message = error?.name === 'AbortError'
          ? `HTTP request timed out after ${AUTOMATION_HTTP_TIMEOUT_MS}ms`
          : (error?.message || String(error));
        httpStages.push({ stage: 'receive_response', status: 'error', detail: message });
        return done({ error: message, responseStatus: 0, responseOk: false }, false, message, httpStages);
      } finally {
        if (timer) clearTimeout(timer);
      }
      const responseJson = parseAutomationJson(responseText, null);
      const responseData = Array.isArray(responseJson?.data) ? responseJson.data : (Array.isArray(responseJson) ? responseJson : []);
      httpStages.push({ stage: 'parse_response', status: responseJson ? 'ok' : 'skipped', detail: responseJson ? `parsed JSON with ${responseData.length} data row(s)` : 'response is not JSON' });
      httpStages.push({ stage: 'produce_output', status: 'ok', detail: `produced status, text, JSON, first row, and total count` });
      const outputs = {
        result: response.status,
        responseStatus: response.status,
        responseOk: response.ok,
        responseText,
        responseJson,
        responseData,
        responseFirst: automationFirstObject(responseData) || automationFirstObject(responseJson),
        responseTotal: Number(responseJson?.totalCount || responseData.length || 0),
      };
      if (cacheKey && response.ok) {
        this.setAutomationHttpCacheEntry(cacheKey, outputs, cacheTtlMs);
        httpStages.push({ stage: 'cache_store', status: 'ok', detail: `cached response for ${Math.round(cacheTtlMs / 1000)}s` });
      }
      return done(outputs, response.ok, `${method} ${response.status}`, httpStages);
    }

    if (type === 'action_react_to_message') {
      const emoji = trimAutomationText(context.reaction || value || '👍');
      if (!targetChatId) return done({ error: 'chatId is required' }, false, 'missing chatId');
      if (!messageKey) {
        // No real message in context (test mode) — report as simulated
        return done({ result: 'simulated', emoji }, true, `reaction ${emoji} (simulated — no source message)`);
      }
      try {
        const sent = await this.reactToMessage(targetChatId, messageKey, emoji);
        return done({ result: sent }, true, `reacted ${emoji}`);
      } catch (err) {
        return done({ error: err?.message }, false, `react error: ${err?.message}`);
      }
    }

    if (type === 'action_forward_to_chat') {
      const destinations = firstAutomationJidList(context.targetChatId, value);
      if (!destinations.length) return done({ error: 'targetChatId is required' }, false, 'missing forward target');
      if (!rawMessage) {
        return done({ result: 'simulated', destination: destinations[0], destinations }, true, `forward to ${destinations.length === 1 ? destinations[0] : `${destinations.length} chats`} (simulated — no source message)`);
      }
      try {
        const sent = await runAutomationSendFanout(destinations, (destination) => this.forwardMessage(destination, rawMessage)
          .then((result) => { recordAutomationOutbound(this.sessionId, destination, result, 'Forwarded message'); return result; }));
        return done(automationSendOutput(sent, destinations), true, `forwarded to ${destinations.length === 1 ? destinations[0] : `${destinations.length} chats`}`);
      } catch (err) {
        return done({ error: err?.message }, false, `forward error: ${err?.message}`);
      }
    }

    if (type === 'action_archive_chat') {
      const anchors = readModel.getChatActionAnchor({ sessionId: this.sessionId, user: this.user, chatId: targetChatId, limit: 6 });
      if (!targetChatId || !anchors.length) return done({ error: 'chatId with recent messages is required' }, false, 'missing archive anchor');
      await this.archiveChat(targetChatId, true, anchors);
      return done({ result: 'archived' }, true, `archived ${targetChatId}`);
    }

    if (type === 'action_mute_chat') {
      const muteUntil = Date.now() + Math.max(Number(context.muteUntil || value || 3600000) || 3600000, 0);
      if (!targetChatId) return done({ error: 'chatId is required' }, false, 'missing mute target');
      await this.muteChat(targetChatId, muteUntil);
      return done({ result: muteUntil }, true, `muted ${targetChatId}`);
    }

    if (type === 'action_pin_chat') {
      if (!targetChatId) return done({ error: 'chatId is required' }, false, 'missing pin target');
      await this.pinChat(targetChatId, true);
      return done({ result: 'pinned' }, true, `pinned ${targetChatId}`);
    }

    if (type === 'action_block_contact') {
      const target = normalizeJid(targetChatId || sender || value);
      if (!target) return done({ error: 'chatId or sender is required' }, false, 'missing block target');
      await this.updateBlockStatus(target, 'block');
      return done({ result: 'blocked' }, true, `blocked ${target}`);
    }

    if (type === 'action_set_disappearing') {
      if (!targetChatId) return done({ error: 'chatId is required' }, false, 'missing disappearing target');
      const duration = Math.max(Number(context.duration || value || 86400) || 0, 0);
      await this.setDisappearingMessages(targetChatId, duration);
      return done({ result: duration }, true, `set disappearing ${duration}`);
    }

    if (type === 'action_update_my_status') {
      const statusText = trimAutomationText(context.status || value);
      if (!statusText) return done({ error: 'status is required' }, false, 'missing status');
      await this.updateProfileStatus(statusText);
      return done({ result: statusText }, true, 'updated profile status');
    }

    if (type === 'action_update_profile_name') {
      const nextName = trimAutomationText(context.name || value);
      if (!nextName) return done({ error: 'name is required' }, false, 'missing profile name');
      await this.updateProfileName(nextName);
      return done({ result: nextName }, true, 'updated profile name');
    }

    if (type === 'action_send_text_status') {
      const statusText = trimAutomationText(context.text || value);
      if (!statusText) return done({ error: 'text is required' }, false, 'missing status text');
      const sent = await this.sendStoryText(statusText);
      return done({ result: sent }, true, 'sent text status');
    }

    if (type === 'action_group_add_participants' || type === 'action_group_remove_participants' || type === 'action_group_promote_participants' || type === 'action_group_demote_participants' || type === 'action_remove_from_group') {
      const participants = firstAutomationJidList(context.participant, context.participants, sender, value);
      if (!targetChatId || !participants.length) return done({ error: 'group chatId and participant are required' }, false, 'missing participant');
      const actionMap = {
        action_group_add_participants: 'add',
        action_group_remove_participants: 'remove',
        action_group_promote_participants: 'promote',
        action_group_demote_participants: 'demote',
        action_remove_from_group: 'remove',
      };
      const result = await this.updateGroupParticipants(targetChatId, participants, actionMap[type]);
      return done({ result, participants }, true, `${actionMap[type]} ${participants.length === 1 ? participants[0] : `${participants.length} participants`}`);
    }

    if (type === 'action_group_update_subject') {
      const subject = trimAutomationText(context.subject || value);
      if (!targetChatId || !subject) return done({ error: 'group chatId and subject are required' }, false, 'missing subject');
      const result = await this.updateGroupSubject(targetChatId, subject);
      return done({ result }, true, 'updated group subject');
    }

    if (type === 'action_group_update_description') {
      const description = trimAutomationText(context.description || value);
      if (!targetChatId || !description) return done({ error: 'group chatId and description are required' }, false, 'missing description');
      const result = await this.updateGroupDescription(targetChatId, description);
      return done({ result }, true, 'updated group description');
    }

    if (type === 'action_group_update_settings') {
      let setting = trimAutomationText(context.setting);
      let settingValue = context.settingValue;
      if (!setting && value) {
        const parts = value.split(/[:=]/);
        setting = trimAutomationText(parts.shift());
        settingValue = trimAutomationText(parts.join(':'));
      }
      if (!targetChatId || !setting) return done({ error: 'group chatId and setting are required' }, false, 'missing group setting');
      const normalizedSetting = setting.toLowerCase();
      const normalizedValue = ['true', '1', 'yes', 'on'].includes(String(settingValue).toLowerCase()) ? true
        : ['false', '0', 'no', 'off'].includes(String(settingValue).toLowerCase()) ? false
          : trimAutomationText(settingValue);
      const result = await this.updateGroupSetting(targetChatId, normalizedSetting, normalizedValue);
      return done({ result }, true, `updated ${normalizedSetting}`);
    }

    if (type === 'action_approve_join_request') {
      const participants = firstAutomationJidList(context.participant, context.participants, sender, value);
      if (!targetChatId || !participants.length) return done({ error: 'group chatId and participant are required' }, false, 'missing join request participant');
      try {
        const result = await this.updateGroupJoinRequests(targetChatId, participants, 'approve');
        return done({ result, participants }, true, `approved ${participants.length === 1 ? participants[0] : `${participants.length} participants`}`);
      } catch (approveErr) {
        return done({ error: approveErr?.message || 'approve failed' }, false, `approve error: ${approveErr?.message || 'unknown'}`);
      }
    }

    return done({ error: `Unsupported node type: ${type}` }, false, `unsupported ${type}`);
  }

  async executeAutomationBranches(definition, currentNodeId, outputs, visited = new Map(), steps = { count: 0 }, executions = [], graph = null, hooks = {}) {
    const automationGraph = graph || buildAutomationGraph(definition);
    const { nodeById, outgoingByFrom } = automationGraph;
    const queue = [];
    let sequence = 0;
    // Hard wall-clock deadline for the whole run: delay nodes can legally
    // hold a run for up to 10 minutes EACH, so a chain of them could keep a
    // run (and its retained context snapshots) alive for hours. 5 minutes
    // total is ample for interactive flows.
    if (!Number.isFinite(steps.deadlineAt)) steps.deadlineAt = Date.now() + 5 * 60 * 1000;
    const enqueueOutgoing = (sourceNodeId, sourceOutputs, sourceVisited, depth = 0, sourcePath = []) => {
      const sourceNode = nodeById.get(sourceNodeId) || null;
      const outgoing = outgoingByFrom.get(sourceNodeId) || [];
      const allowedOutgoing = sortAutomationOutgoingForExecution(
        automationGraph,
        outgoing.filter((edge) => automationEdgeAllowsBranchMeta(automationGraphEdgeMeta(automationGraph, edge), sourceNode, sourceOutputs))
      );
      for (const [edgeIndex, edge] of allowedOutgoing.entries()) {
        const edgeMeta = automationGraphEdgeMeta(automationGraph, edge);
        queue.push({
          edge,
          sourceNodeId,
          targetNodeId: edgeMeta.to,
          outputs: sourceOutputs || {},
          visited: new Map(sourceVisited || []),
          depth,
          path: [...(Array.isArray(sourcePath) ? sourcePath : []), edgeIndex],
          sequence: sequence++,
        });
      }
    };
    enqueueOutgoing(currentNodeId, outputs || {}, visited, 0);
    while (queue.length) {
      queue.sort((left, right) => compareAutomationQueuedBranchOrder(automationGraph, left, right));
      const branch = queue.shift();
      const edge = branch.edge;
      const edgeMeta = automationGraphEdgeMeta(automationGraph, edge);
      if (steps.stopped) break;
      if (steps.count >= 100) break;
      if (Date.now() > steps.deadlineAt) {
        try { this.appendRawEvent('automation.run.deadline', { nodeCount: steps.count, reason: 'run exceeded 5 minutes' }); } catch {}
        break;
      }
      const stopAfterEdge = !!edgeMeta.stopAfter;
      const targetNode = nodeById.get(edgeMeta.to);
      if (!targetNode) continue;
      if (stopAfterEdge) continue;
      const branchOutputs = branch.outputs || {};
      const branchVisited = branch.visited instanceof Map ? branch.visited : new Map();
      const currentNode = nodeById.get(edgeMeta.from || branch.sourceNodeId) || null;
      // Cycle guard must run BEFORE the once-gate path so that skip-edges in a cyclic
      // graph cannot loop forever (previously the skip path bypassed both the visit
      // counter and the step budget, freezing the event loop).
      const nextCount = (branchVisited.get(targetNode.id) || 0) + 1;
      if (nextCount > 2) continue;
      const onceKey = trimAutomationText(edgeMeta.onceKey);
      if (onceKey) {
        const resolvedOnceKey = resolveAutomationTemplateValue(
          onceKey,
          branchOutputs,
          (pathExpr) => this.resolveAutomationSpecialValue(pathExpr, branchOutputs)
        );
        const onceResult = this.evaluateAutomationOnceGate(branchOutputs, resolvedOnceKey, edgeMeta.onceTtlMinutes || 1440);
        if (!onceResult.matched) {
          // Hard cap on recorded executions so a pathological graph cannot grow
          // the trace array (and its retained contexts) without bound.
          if (executions.length < 500) {
            executions.push({
              nodeId: targetNode.id,
              nodeType: trimAutomationText(targetNode.type),
              nodeLabel: trimAutomationText(targetNode.data?.label || targetNode.type),
              sourceNodeId: currentNode?.id || edgeMeta.from || branch.sourceNodeId,
              sourceNodeType: trimAutomationText(currentNode?.type || ''),
              sourceNodeLabel: trimAutomationText(currentNode?.data?.label || currentNode?.type || edgeMeta.from || branch.sourceNodeId),
              edge: {
                from: edgeMeta.from || branch.sourceNodeId,
                to: edgeMeta.to || targetNode.id,
                when: edgeMeta.branch || (String(currentNode?.type || '').startsWith('condition_') ? 'true' : 'always'),
                fieldMap: edgeMeta.fieldMap,
                stopAfter: stopAfterEdge,
                onceKey: resolvedOnceKey,
                onceTtlMinutes: onceResult.ttlMinutes,
                mappedFields: this.buildAutomationMappedFieldsTrace(branchOutputs, edgeMeta.fieldMap),
              },
              result: onceResult.detail || 'once gate skipped',
              pass: false,
              skipped: true,
              inputs: {},
              context: branchOutputs,
              resolvedInputs: {},
              producedOutputs: { onceKey: resolvedOnceKey, onceMatched: false },
              stages: [{ stage: 'once_gate', status: 'stopped', detail: onceResult.detail || 'once gate skipped' }],
              outputs: {},
              outputKeys: [],
              outgoingMaps: [],
              startedAt: Date.now(),
              endedAt: Date.now(),
              durationMs: 0,
            });
          }
          // Skipped edges still consume step budget so the 100-step cap bounds them.
          steps.count += 1;
          const skipVisited = new Map(branchVisited);
          skipVisited.set(targetNode.id, nextCount);
          enqueueOutgoing(targetNode.id, branchOutputs, skipVisited, (branch.depth || 0) + 1, branch.path || []);
          continue;
        }
      }
      branchVisited.set(targetNode.id, nextCount);
      steps.count += 1;
      const sourceNode = currentNode;
      const startedAt = Date.now();
      const inputs = this.applyAutomationFieldMap(branchOutputs, edgeMeta.fieldMap);
      const mappedFields = this.buildAutomationMappedFieldsTrace(branchOutputs, edgeMeta.fieldMap);
      let result;
      try {
        result = await this.executeAutomationNode(targetNode, inputs, branchOutputs);
      } catch (nodeErr) {
        result = {
          outputs: {},
          producedOutputs: { error: nodeErr?.message || String(nodeErr) },
          resolvedInputs: {},
          stages: [{ stage: 'execute', status: 'error', detail: nodeErr?.message || String(nodeErr) }],
          pass: false,
          resultText: `error: ${nodeErr?.message || String(nodeErr)}`,
        };
      }
      const endedAt = Date.now();
      const nodeOutputs = { ...(result?.outputs || {}) };
      delete nodeOutputs.nodes;
      const scopedNodeOutputs = { ...nodeOutputs };
      // Links pass the full chain by default. Each node is also addressable by id:
      // {lookup_requester.responseFirst.name} or {nodes.lookup_requester.responseFirst.name}.
      const nextOutputs = {
        ...branchOutputs,
        ...nodeOutputs,
        [targetNode.id]: scopedNodeOutputs,
        nodes: {
          ...(branchOutputs?.nodes && typeof branchOutputs.nodes === 'object' ? branchOutputs.nodes : {}),
          [targetNode.id]: scopedNodeOutputs,
        },
      };
      const targetOutgoing = (outgoingByFrom.get(targetNode.id) || [])
        .filter((nextEdge) => automationEdgeAllowsBranchMeta(automationGraphEdgeMeta(automationGraph, nextEdge), targetNode, nextOutputs));
      const outgoingMaps = targetOutgoing
        .filter((nextEdge) => !automationGraphEdgeMeta(automationGraph, nextEdge).stopAfter)
        .map((nextEdge) => this.buildAutomationEdgeTrace(
          automationGraph,
          nextEdge,
          nextOutputs,
          String(targetNode?.type || '').startsWith('condition_') ? 'true' : 'always',
        ));
      const execution = {
        nodeId: targetNode.id,
        nodeType: trimAutomationText(targetNode.type),
        nodeLabel: trimAutomationText(targetNode.data?.label || targetNode.type),
        sourceNodeId: sourceNode?.id || branch.sourceNodeId || currentNodeId,
        sourceNodeType: trimAutomationText(sourceNode?.type || ''),
        sourceNodeLabel: trimAutomationText(sourceNode?.data?.label || sourceNode?.type || branch.sourceNodeId || currentNodeId),
        edge: {
          from: edgeMeta.from || branch.sourceNodeId || currentNodeId,
          to: edgeMeta.to || targetNode.id,
          when: edgeMeta.branch || (String(sourceNode?.type || '').startsWith('condition_') ? 'true' : 'always'),
          fieldMap: edgeMeta.fieldMap,
          stopAfter: stopAfterEdge,
          ...(edgeMeta.onceKey ? { onceKey: edgeMeta.onceKey, onceTtlMinutes: edgeMeta.onceTtlMinutes || '1440' } : {}),
          mappedFields,
        },
        result: result?.resultText || '',
        pass: result?.pass !== false,
        inputs: inputs || {},            // what the edge mapped in
        context: branchOutputs,          // full upstream context visible to this node
        resolvedInputs: result?.resolvedInputs || {},
        producedOutputs: result?.producedOutputs || {},
        stages: Array.isArray(result?.stages) ? result.stages : [],
        outputs: nodeOutputs,            // what this node produced
        outputKeys: Object.keys(nodeOutputs),
        outgoingMaps,
        startedAt,
        endedAt,
        durationMs: Math.max(0, endedAt - startedAt),
      };
      executions.push(execution);
      try {
        hooks.onExecution?.(execution, executions.length - 1);
      } catch {}
      if (result?.pass !== false || String(targetNode?.type || '').startsWith('condition_')) {
        enqueueOutgoing(targetNode.id, nextOutputs, new Map(branchVisited), (branch.depth || 0) + 1, branch.path || []);
      }
    }
    return executions;
  }

  async runAutomationFlow(flow, definition, triggerType, payload = {}, options = {}) {
    const normalizedTriggerType = normalizeAutomationTriggerType(triggerType);
    const normalizedDefinition = {
      settings: definition?.settings && typeof definition.settings === 'object' ? definition.settings : {},
      nodes: Array.isArray(definition?.nodes) ? definition.nodes : [],
      edges: Array.isArray(definition?.edges) ? definition.edges : [],
    };
    const flowContext = { ...(flow || {}), definition: normalizedDefinition };
    const automationGraph = options?.automationGraph || options?.graph || buildAutomationGraph(normalizedDefinition);
    if (!normalizedTriggerType) {
      return { status: 'noop', executed: false, reason: 'trigger_type_required' };
    }

    // When the caller provides a direct trigger_* type (manual test), build outputs from the payload.
    // Auto-parse JSON strings in the payload so template variables like {{responseFirst.name}} work
    // in test mode (test data stores objects as JSON strings; real events use actual objects).
    function coercePayloadValues(raw) {
      const out = {};
      for (const [k, v] of Object.entries(raw || {})) {
        if (typeof v === 'string') {
          const trimmed = v.trim();
          if ((trimmed.startsWith('{') || trimmed.startsWith('[')) &&
              (trimmed.endsWith('}') || trimmed.endsWith(']'))) {
            try { out[k] = JSON.parse(trimmed); continue; } catch {}
          }
        }
        out[k] = v;
      }
      return out;
    }
    const ownerContext = this.getAutomationOwnerContext();
    const flowVariables = this.automationFlowScopedVariables(flowContext);
    const manualPayload = coercePayloadValues(payload);
    if ((normalizedTriggerType === 'trigger_incoming_message' || normalizedTriggerType === 'trigger_message_mention') && !manualPayload.senderDirectJid) {
      const manualPhone = normalizeAutomationPhone(manualPayload.phone || manualPayload.sender);
      const manualSender = normalizeJid(manualPayload.sender || '');
      manualPayload.senderDirectJid = manualPhone
        ? `${manualPhone}@s.whatsapp.net`
        : (/@s\.whatsapp\.net$/i.test(manualSender) ? manualSender : '');
    }
    if ((normalizedTriggerType === 'trigger_incoming_message' || normalizedTriggerType === 'trigger_message_mention') && !manualPayload.recipientJids) {
      const manualChatId = normalizeJid(manualPayload.chatId || '');
      manualPayload.recipientJids = isJidGroup(manualChatId)
        ? [manualChatId].filter(Boolean)
        : [ownerContext.ownerJid].filter(Boolean);
    }
    const triggerEntries = triggerType.startsWith('trigger_')
      ? [{ triggerType: normalizedTriggerType, outputs: { ...flowVariables, flowVariables, sessionId: this.sessionId, timestamp: Date.now(), ...ownerContext, ...manualPayload } }]
      : this.buildAutomationTriggerEntries(triggerType, payload);
    const matchedEntries = triggerEntries.filter((entry) => entry.triggerType === normalizedTriggerType);
    const triggerNodes = automationGraph.triggerNodesByType?.get(normalizedTriggerType) || [];

    if (!matchedEntries.length) {
      return { status: 'noop', executed: false, reason: 'trigger_payload_not_supported' };
    }
    if (!triggerNodes.length) {
      return { status: 'noop', executed: false, reason: 'trigger_not_present', triggerType: normalizedTriggerType };
    }

    const executions = [];
    let matched = false;
    for (const entry of matchedEntries) {
      for (const triggerNode of triggerNodes) {
        matched = true;
        const startedAt = Date.now();
        const automationRunId = `automation:${Number(flow?.id || 0) || 0}:${startedAt}:${Math.random().toString(36).slice(2, 10)}`;
        const entryOutputs = {
          ...flowVariables,
          ...(entry.outputs || {}),
          flowVariables,
          flowId: Number(flow?.id || 0) || 0,
          automationRunId,
        };
        Object.assign(entryOutputs, this.automationFlowContextOptions(flowContext, entryOutputs));
        const pendingContext = this.getAutomationPendingContext(flow?.id, { ...entryOutputs, allowPendingContextFallback: true });
        const pendingContexts = this.getAutomationPendingContexts(flow?.id, { ...entryOutputs, allowPendingContextFallback: true });
        const triggerBaseOutputs = {
          ...entryOutputs,
          pendingContexts,
          ...(pendingContext ? {
            pendingContext,
            pendingData: pendingContext.data || pendingContext.responseJson?.data || {},
            pendingType: pendingContext.type || pendingContext.responseJson?.type || '',
            pendingRoute: pendingContext.route || pendingContext.responseJson?.route || '',
            pendingMissing: pendingContext.missing || pendingContext.responseJson?.missing || null,
            pendingText: pendingContext.originalText || '',
          } : {}),
        };
        const triggerOutputs = {
          ...triggerBaseOutputs,
          [triggerNode.id]: { ...triggerBaseOutputs },
          nodes: { [triggerNode.id]: { ...triggerBaseOutputs } },
        };
      const triggerOutgoing = automationGraph.outgoingByFrom.get(triggerNode.id) || [];
      const outgoingMaps = triggerOutgoing
        .filter((edge) => !automationGraphEdgeMeta(automationGraph, edge).stopAfter)
        .map((edge) => this.buildAutomationEdgeTrace(automationGraph, edge, triggerOutputs, 'always'));
        const runStartIndex = executions.length;
        const triggerExecution = {
          nodeId: triggerNode.id,
          nodeType: trimAutomationText(triggerNode.type),
          nodeLabel: trimAutomationText(triggerNode.data?.label || triggerNode.type),
          source: 'trigger',
          result: 'trigger fired',
          pass: true,
        inputs: payload || {},
        context: {},
        resolvedInputs: payload || {},
        producedOutputs: triggerOutputs,
        stages: [
          { stage: 'receive_trigger', status: 'ok', detail: `received ${Object.keys(payload || {}).length} trigger field(s)` },
          { stage: 'produce_output', status: 'ok', detail: `exposed ${Object.keys(triggerOutputs || {}).length} trigger output field(s)` },
        ],
        outputs: triggerOutputs,
          outputKeys: Object.keys(triggerOutputs),
          outgoingMaps,
          startedAt,
          endedAt: startedAt,
          durationMs: 0,
        };
        executions.push(triggerExecution);
        try {
          options.onExecution?.(triggerExecution, executions.length - 1);
        } catch {}
        try {
          await this.executeAutomationBranches(normalizedDefinition, triggerNode.id, triggerOutputs, new Map([[triggerNode.id, 1]]), { count: 0 }, executions, automationGraph, options);
        } finally {
          await this.stopAutomationPresenceHolds(automationRunId);
        }
        this.syncAutomationPendingContext(flow?.id, triggerOutputs, executions.slice(runStartIndex));
      }
    }

    this.updateAutomationFlowStats(flow?.id, matched);
    const resultText = executions.length
      ? executions.map((entry) => `${entry.nodeType}:${entry.result || (entry.pass ? 'ok' : 'skipped')}`).join(' | ').slice(0, 1000)
      : 'trigger matched without downstream nodes';
    this.logAutomationFlowRun(flow?.id, matchedEntries[0]?.outputs?.chatId || '', matched, resultText);

    const runResult = {
      status: matched ? 'ok' : 'noop',
      executed: matched,
      triggerType: normalizedTriggerType,
      runs: matchedEntries.length,
      nodes: normalizedDefinition.nodes.length,
      edges: normalizedDefinition.edges.length,
      executions,
    };
    this.logAutomationRunDetail(flow, normalizedTriggerType, payload, runResult, options?.source || 'live');
    return runResult;
  }

  async dispatchAutomationEvent(rawEventName, payload) {
    const triggerEntries = this.buildAutomationTriggerEntries(rawEventName, payload);
    if (!triggerEntries.length) return;
    const flows = this.getEnabledAutomationFlows();
    if (!flows.length) return;

    // Per-session dispatch gate: every inbound event fires a concurrent,
    // fire-and-forget dispatch, and a single flow can legally hold a run for
    // minutes (delay nodes). A message flood used to spawn unbounded
    // concurrent runs; now at most MAX run concurrently and up to
    // MAX_QUEUED wait their turn (overflow is dropped and logged).
    const MAX_ACTIVE_AUTOMATION_DISPATCHES = 3;
    const MAX_QUEUED_AUTOMATION_DISPATCHES = 100;
    const runDispatch = () => this.dispatchAutomationEventNow(rawEventName, payload, triggerEntries, flows);
    if (this.automationDispatchActiveCount >= MAX_ACTIVE_AUTOMATION_DISPATCHES) {
      if (this.automationDispatchQueue.length >= MAX_QUEUED_AUTOMATION_DISPATCHES) {
        this.appendRawEvent('automation.dispatch.dropped', {
          event: rawEventName,
          reason: 'dispatch queue full',
          active: this.automationDispatchActiveCount,
        });
        return;
      }
      this.automationDispatchQueue.push(runDispatch);
      return;
    }
    this.automationDispatchActiveCount += 1;
    runDispatch().catch(() => {}).finally(() => {
      this.automationDispatchActiveCount -= 1;
      const next = this.automationDispatchQueue.shift();
      if (next) {
        this.automationDispatchActiveCount += 1;
        next().catch(() => {}).finally(() => {
          this.automationDispatchActiveCount -= 1;
          this.pumpAutomationDispatchQueue(MAX_ACTIVE_AUTOMATION_DISPATCHES);
        });
      }
    });
  }

  pumpAutomationDispatchQueue(maxActive = 3) {
    while (this.automationDispatchActiveCount < maxActive && this.automationDispatchQueue.length) {
      const next = this.automationDispatchQueue.shift();
      if (!next) break;
      this.automationDispatchActiveCount += 1;
      next().catch(() => {}).finally(() => {
        this.automationDispatchActiveCount -= 1;
        this.pumpAutomationDispatchQueue(maxActive);
      });
    }
  }

  async dispatchAutomationEventNow(rawEventName, payload, triggerEntries, flows) {
    for (const flow of flows) {
      const automationGraph = flow._automationGraph || buildAutomationGraph(flow.definition);
      const triggerTypesInFlow = flow._triggerTypes || automationGraph.triggerTypes || new Set();
      for (const entry of triggerEntries) {
        if (!triggerTypesInFlow.has(entry.triggerType)) continue;
        if (this.scheduleAutomationPendingFollowupRun(flow, entry, automationGraph)) continue;
        try {
          await this.runAutomationFlow(flow, flow.definition, entry.triggerType, entry.outputs, { source: 'live', automationGraph });
        } catch (error) {
          this.logAutomationFlowRun(flow.id, entry.outputs?.chatId || '', false, `error: ${error?.message || String(error)}`);
          this.logAutomationRunDetail(flow, entry.triggerType, entry.outputs || {}, {
            status: 'error',
            matched: false,
            error: error?.message || String(error),
            executions: [],
          }, 'live');
          this.appendRawEvent('automation.flow.dispatch.error', {
            flowId: flow.id,
            triggerType: entry.triggerType,
            message: error?.message || String(error),
          });
        }
      }
    }
  }

  automationPendingFollowupDebounceKey(flow = {}, entry = {}) {
    const outputs = entry?.outputs || {};
    const { chatId, senderKey } = this.automationPendingContextKey(outputs);
    if (!flow?.id || !chatId || !senderKey) return '';
    return [
      Number(flow.id) || 0,
      normalizeAutomationTriggerType(entry.triggerType),
      chatId,
      senderKey,
    ].join('|');
  }

  shouldDebounceAutomationPendingFollowup(flow = {}, entry = {}) {
    const triggerType = normalizeAutomationTriggerType(entry?.triggerType);
    if (!['trigger_incoming_message', 'trigger_message_mention'].includes(triggerType)) return false;
    const outputs = entry?.outputs || {};
    if (!trimAutomationText(outputs.text || outputs.caption || outputs.message || outputs.body)) return false;
    const flowContext = { ...(flow || {}), definition: flow?.definition || {} };
    const contextOptions = this.automationFlowContextOptions(flowContext, outputs);
    const scopedOutputs = { ...outputs, flowId: Number(flow?.id || 0) || 0, ...contextOptions };
    const pendingContext = this.getAutomationPendingContext(flow?.id, { ...scopedOutputs, allowPendingContextFallback: true });
    const pendingContexts = this.getAutomationPendingContexts(flow?.id, { ...scopedOutputs, allowPendingContextFallback: true });
    return !!pendingContext || Object.keys(pendingContexts || {}).length > 0;
  }

  mergeAutomationPendingFollowupOutputs(previous = null, entry = {}) {
    const now = Date.now();
    const outputs = { ...(entry?.outputs || {}) };
    const text = trimAutomationText(outputs.text || outputs.caption || outputs.message || outputs.body);
    const messageId = trimAutomationText(outputs.messageId || outputs.id || outputs.key?.id);
    const previousMessages = Array.isArray(previous?.messages) ? previous.messages : [];
    // Cap the retained batch: a continuously-busy chat must not accumulate an
    // unbounded message array (and combined text) while the debounce keeps
    // re-arming. Keep the most recent entries only.
    const MAX_PENDING_FOLLOWUP_MESSAGES = 50;
    const nextMessages = [
      ...previousMessages,
      {
        text,
        messageId,
        timestamp: outputs.timestamp || now,
        rawMessage: outputs.rawMessage || null,
      },
    ].slice(-MAX_PENDING_FOLLOWUP_MESSAGES);
    const truncated = previousMessages.length + 1 > nextMessages.length;
    const combinedText = nextMessages.map((item) => trimAutomationText(item.text)).filter(Boolean).join('\n');
    const messageIds = nextMessages.map((item) => trimAutomationText(item.messageId)).filter(Boolean);
    return {
      ...(previous?.outputs || {}),
      ...outputs,
      text: combinedText || outputs.text || '',
      message: combinedText || outputs.message || '',
      caption: combinedText || outputs.caption || '',
      automationBatch: {
        pendingFollowup: true,
        messageCount: nextMessages.length,
        ...(truncated ? { truncated: true } : {}),
        firstMessageAt: previous?.firstMessageAt || now,
        lastMessageAt: now,
        messageIds,
      },
      automationBatchMessages: nextMessages.map((item) => ({
        text: item.text,
        messageId: item.messageId,
        timestamp: item.timestamp,
      })),
    };
  }

  scheduleAutomationPendingFollowupRun(flow = {}, entry = {}, automationGraph = null) {
    if (!this.shouldDebounceAutomationPendingFollowup(flow, entry)) return false;
    const key = this.automationPendingFollowupDebounceKey(flow, entry);
    if (!key) return false;
    // Bound the debounce bookkeeping map itself so a spray of distinct
    // chat/sender keys cannot grow it without limit.
    const MAX_PENDING_FOLLOWUP_KEYS = 200;
    if (this.automationPendingFollowupTimers.size >= MAX_PENDING_FOLLOWUP_KEYS) {
      let oldestKey = null;
      let oldestAt = Infinity;
      for (const [mapKey, pendingEntry] of this.automationPendingFollowupTimers.entries()) {
        const startedAt = Number(pendingEntry?.firstMessageAt || 0);
        if (startedAt < oldestAt) {
          oldestAt = startedAt;
          oldestKey = mapKey;
        }
      }
      if (oldestKey) {
        this.flushAutomationPendingFollowupRun(oldestKey).catch(() => {});
      }
    }
    const existing = this.automationPendingFollowupTimers.get(key) || null;
    if (existing?.timer) clearTimeout(existing.timer);
    const mergedOutputs = this.mergeAutomationPendingFollowupOutputs(existing, entry);
    const stopPresence = existing?.stopPresence || this.sendQueuedDelayPresence(mergedOutputs.chatId, mergedOutputs.mediaType || mergedOutputs.type || 'text');
    const delayMs = Math.max(Number(this.automationPendingFollowupDelayMs || AUTOMATION_PENDING_FOLLOWUP_DEBOUNCE_MS) || AUTOMATION_PENDING_FOLLOWUP_DEBOUNCE_MS, 1000);
    // Max-wait: a chatty sender used to reset the full debounce window on every
    // message, starving the flow forever. Once the oldest message has waited
    // maxWaitMs, flush regardless of continued activity.
    const firstMessageAt = existing?.firstMessageAt || Date.now();
    const maxWaitMs = Math.min(Math.max(delayMs * 3, 3000), 300000);
    const remainingWaitMs = Math.max(0, maxWaitMs - (Date.now() - firstMessageAt));
    // Full batch flushes promptly instead of waiting out the debounce again.
    const MAX_PENDING_FOLLOWUP_MESSAGES = 50;
    const batchFull = Number(mergedOutputs?.automationBatch?.messageCount || 0) >= MAX_PENDING_FOLLOWUP_MESSAGES;
    const effectiveDelayMs = batchFull ? Math.min(delayMs, 1000) : Math.min(delayMs, remainingWaitMs || delayMs);
    const pending = {
      flow,
      triggerType: entry.triggerType,
      outputs: mergedOutputs,
      messages: Array.isArray(mergedOutputs.automationBatchMessages) ? mergedOutputs.automationBatchMessages : [],
      firstMessageAt,
      automationGraph,
      stopPresence,
      timer: null,
    };
    pending.timer = setTimeout(() => {
      this.flushAutomationPendingFollowupRun(key).catch((error) => {
        this.appendRawEvent('automation.pending.followup.dispatch.error', {
          flowId: flow.id,
          triggerType: entry.triggerType,
          message: error?.message || String(error),
        });
      });
    }, effectiveDelayMs);
    this.automationPendingFollowupTimers.set(key, pending);
    this.appendRawEvent('automation.pending.followup.debounce', {
      flowId: flow.id,
      triggerType: entry.triggerType,
      chatId: mergedOutputs.chatId || '',
      sender: mergedOutputs.sender || '',
      messageCount: pending.messages.length,
      delayMs: effectiveDelayMs,
      ...(remainingWaitMs <= 0 || batchFull ? { maxWaitReached: true } : {}),
    });
    return true;
  }

  async flushAutomationPendingFollowupRun(key) {
    const pending = this.automationPendingFollowupTimers.get(key);
    if (!pending) return null;
    this.automationPendingFollowupTimers.delete(key);
    if (pending.timer) clearTimeout(pending.timer);
    const flow = pending.flow;
    try {
      return await this.runAutomationFlow(flow, flow.definition, pending.triggerType, pending.outputs, {
        source: 'live',
        automationGraph: pending.automationGraph,
      });
    } catch (error) {
      this.logAutomationFlowRun(flow.id, pending.outputs?.chatId || '', false, `error: ${error?.message || String(error)}`);
      this.logAutomationRunDetail(flow, pending.triggerType, pending.outputs || {}, {
        status: 'error',
        matched: false,
        error: error?.message || String(error),
        executions: [],
      }, 'live');
      this.appendRawEvent('automation.flow.dispatch.error', {
        flowId: flow.id,
        triggerType: pending.triggerType,
        message: error?.message || String(error),
      });
      return null;
    } finally {
      if (typeof pending.stopPresence === 'function') {
        try { await pending.stopPresence(); } catch {}
      }
    }
  }

  async _runAutomationFlow(flow, definition, triggerType, payload = {}, options = {}) {
    return this.runAutomationFlow(flow, definition, triggerType, payload, options);
  }

  async disconnect() {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.reconnectAttempt = 0;
    this.manualDisconnectRequested = true;
    if (this.socket && typeof this.socket.end === 'function') {
      this.socket.end(new Error('Manual disconnect'));
    } else if (this.socket?.ws?.close) {
      this.socket.ws.close();
    }

    this.socket = null;
    this.connectionStatus = 'disconnected';
    this.connectionStartedAt = null;
    this.isConnected = false;
    // NOTE: `manualDisconnectRequested` is intentionally NOT reset here.
    // Baileys' `socket.end()` emits the `connection.update: close` event
    // asynchronously (after `await ws.close()`), so resetting the flag
    // synchronously here would make the close handler see `false` and
    // auto-reconnect a session the user explicitly disconnected.
    // The flag is consumed by the close handler and cleared on new connect/open.
    this.lastOwnPresenceSent = null;
    this.clearQr();
    this.releaseConnectionLock();
    this.persistSummary();
    wsManager.emitConnectionStatus(this.sessionId, 'disconnected');
  }

  async logout() {
    if (this.socket && typeof this.socket.logout === 'function') {
      try {
        await this.socket.logout();
      } catch {}
    }
    await this.disconnect();
  }

  getInfo() {
    return {
      sessionId: this.sessionId,
      status: this.connectionStatus,
      connectionStatus: this.connectionStatus,
      isConnected: this.isConnected,
      connectionStartedAt: this.connectionStartedAt || null,
      lastInboundAt: this.lastInboundAt || null,
      phoneNumber: this.phoneNumber,
      name: this.name || null,
      metadata: this.metadata || {},
      user: this.user || null,
      userId: this.user?.id ?? null,
      apiKey: this.user?.apiKey ?? null,
      webhooks: this.webhooks || [],
      qrCode: this.qrCode,
      qrSequence: this.qrSequence,
      qrUpdatedAt: this.qrUpdatedAt,
    };
  }

  getQrState() {
    return {
      sessionId: this.sessionId,
      status: this.connectionStatus,
      qrCode: this.qrCode,
      qrSequence: this.qrSequence,
      qrUpdatedAt: this.qrUpdatedAt,
    };
  }

  dispose() {
    // Deleted/purged runtimes must never write state again: Baileys emits the
    // socket 'close' update asynchronously after end(), and that late handler
    // would otherwise re-insert the control-DB row AFTER deleteSession purged
    // it (leaving orphan storage behind).
    this.disposed = true;
    this.__stmtCache.clear();
    this.__allChatsSpecialCache = null;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    // A disposed runtime must never leave a live WhatsApp socket behind.
    // Idle QR-waiting (qr_ready) sessions hold a live socket; without this
    // cleanup the socket kept rotating QRs forever against a closed SQLite
    // DB (setMeta throws) and a second runtime could later be instantiated
    // for the same session dir — a zombie-socket + double-runtime leak.
    const liveSocket = this.socket;
    if (liveSocket) {
      this.ignoredSockets.add(liveSocket);
      try {
        if (typeof liveSocket.end === 'function') {
          liveSocket.end(new Error('Runtime disposed'));
        } else if (liveSocket?.ws?.close) {
          liveSocket.ws.close();
        }
      } catch {}
      this.socket = null;
      this.isConnected = false;
    }
    if (this.initialHistoryBackfillTimer) {
      clearTimeout(this.initialHistoryBackfillTimer);
      this.initialHistoryBackfillTimer = null;
    }
    if (this.participatingSyncTimer) {
      clearTimeout(this.participatingSyncTimer);
      this.participatingSyncTimer = null;
    }
    for (const pending of this.automationPendingFollowupTimers.values()) {
      if (pending?.timer) clearTimeout(pending.timer);
      if (typeof pending?.stopPresence === 'function') {
        pending.stopPresence().catch(() => {});
      }
    }
    this.automationPendingFollowupTimers.clear();
    if (this.automationHttpCache) this.automationHttpCache.clear();
    for (const stops of this.automationPresenceHoldStops.values()) {
      for (const stopPresence of stops || []) {
        if (typeof stopPresence === 'function') stopPresence().catch(() => {});
      }
    }
    this.automationPresenceHoldStops.clear();
    this.reconnectAttempt = 0;
    this.releaseConnectionLock();
    try {
      this.db.close();
    } catch {}
  }
}

module.exports = SessionRuntime;
