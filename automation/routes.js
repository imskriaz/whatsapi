const express = require('express');
const crypto = require('crypto');
const Auth = require('../api/auth/auth');
const manager = require('../api/whatsapp/manager');
const { getDbOrFail, getLogsDbOrFail, jsonError } = require('../api/core/http');
const { normalizeUserFeatures } = require('../api/core/user-features');
const {
  deleteAutomationFlowRelatedData,
  deleteAutomationFlowsBySession,
} = require('../api/core/automation-cleanup');
const {
  buildInClause,
  getAccessibleSessionIds,
  hasSessionAccess,
  isAdmin,
} = require('../api/core/route-utils');
const automationRouter = express.Router();
const AUTOMATION_RUN_LOG_MAX = 50;

/* ── Workspace-scope flows ──────────────────────────────────────────────────
   Automations are session-irrespective: a flow may target ONE device
   (session_id = <device id>) or the WHOLE workspace (session_id = '').
   Workspace flows run on every connected device — WhatsApp is one part of
   the flow, not a precondition for managing it. */
const WORKSPACE_SESSION_ID = '';

const isWorkspaceFlowSessionId = (sessionId) => String(sessionId || '').trim() === WORKSPACE_SESSION_ID;

function hasFlowAccess(db, user, sessionId) {
  if (isWorkspaceFlowSessionId(sessionId)) return true; // feature-gated at the router level
  return hasSessionAccess(db, user, String(sessionId || '').trim());
}

/* Workspace flows execute inside a live device runtime. Any connected
   device can carry them — pick the healthiest one available. */
function pickSessionForWorkspaceFlow() {
  try {
    const sessions = typeof manager.getAllSessions === 'function' ? manager.getAllSessions() : [];
    const normalized = (sessions || [])
      .map((s) => String(s?.sessionId || '').trim())
      .filter(Boolean);
    if (!normalized.length) return null;
    const connected = (sessions || []).find((s) => s?.isConnected === true);
    const targetId = String(connected?.sessionId || normalized[0] || '').trim();
    if (!targetId) return null;
    return manager.getSession(targetId) || manager.getActiveSession(targetId) || null;
  } catch {
    return null;
  }
}

function requireAutomationFeature(req, res, next) {
  if (!normalizeUserFeatures(req.authUser || {}).automation) {
    return jsonError(res, 403, 'Automation access is disabled for this user');
  }
  return next();
}

automationRouter.use(
  ['/automation', '/groups/gatekeeper', '/autorespond', '/group-moderation'],
  Auth.api,
  requireAutomationFeature
);

function invalidateAutomationRuntimeFlowCache(sessionId) {
  const scope = String(sessionId || '').trim();
  if (!scope) {
    // Workspace flows run inside EVERY device runtime — drop every cache.
    try {
      const sessions = typeof manager.getAllSessions === 'function' ? manager.getAllSessions() : [];
      for (const summary of sessions || []) {
        const session = manager.getActiveSession(String(summary?.sessionId || ''));
        if (session && typeof session.invalidateAutomationFlowCache === 'function') {
          session.invalidateAutomationFlowCache();
        }
      }
    } catch {}
    return;
  }
  const session = typeof manager.getActiveSession === 'function'
    ? manager.getActiveSession(scope)
    : null;
  if (session && typeof session.invalidateAutomationFlowCache === 'function') {
    session.invalidateAutomationFlowCache();
  }
}

function normalizeAutomationNodeData(node = {}) {
  const data = node?.data && typeof node.data === 'object' ? { ...node.data } : {};
  if (['action_ai_generate', 'action_ai'].includes(node?.type)) {
    delete data.context;
  }
  if (['action_ai_generate', 'action_ai', 'action_ai_module', 'action_ai_reply', 'action_ai_classify'].includes(node?.type)) {
    if (!String(data.apiKey || '').trim()) {
      data.apiKey = String(data.openAiApiKey || data.aiApiKey || '').trim();
    }
    if (!String(data.accountId || '').trim()) {
      data.accountId = String(data.cloudflareAccountId || '').trim();
    }
    delete data.openAiApiKey;
    delete data.aiApiKey;
    delete data.cloudflareAccountId;
  }
  return data;
}

function normalizeAutomationFlowVariableKey(value = '') {
  const key = String(value || '').trim();
  return /^[A-Za-z_][A-Za-z0-9_]*$/.test(key) ? key : '';
}

function parseAutomationFlowVariablesText(text = '') {
  const out = {};
  String(text || '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'))
    .forEach((line) => {
      const index = line.indexOf('=');
      if (index <= 0) return;
      const key = normalizeAutomationFlowVariableKey(line.slice(0, index));
      if (!key) return;
      out[key] = line.slice(index + 1).trim();
    });
  return out;
}

function normalizeAutomationFlowVariables(settings = {}) {
  const source = settings && typeof settings === 'object' && !Array.isArray(settings) ? settings : {};
  const out = {};
  const add = (key, value) => {
    const safeKey = normalizeAutomationFlowVariableKey(key);
    if (!safeKey || value == null) return;
    if (Object.prototype.hasOwnProperty.call(out, safeKey)) return;
    if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
      out[safeKey] = String(value);
    }
  };
  const variables = source.variables;
  if (typeof variables === 'string') {
    const text = variables.trim();
    if (text.startsWith('{') && text.endsWith('}')) {
      try {
        Object.entries(JSON.parse(text)).forEach(([key, value]) => add(key, value));
      } catch {
        Object.entries(parseAutomationFlowVariablesText(text)).forEach(([key, value]) => add(key, value));
      }
    } else {
      Object.entries(parseAutomationFlowVariablesText(text)).forEach(([key, value]) => add(key, value));
    }
  } else if (Array.isArray(variables)) {
    variables.forEach((entry) => add(entry?.key || entry?.name, entry?.value));
  } else if (variables && typeof variables === 'object') {
    Object.entries(variables).forEach(([key, value]) => add(key, value));
  }
  Object.entries(source).forEach(([key, value]) => {
    if (key === 'context' || key === 'variables') return;
    add(key, value);
  });
  return out;
}

function normalizeAutomationResponsePath(value) {
  return String(value || '')
    .trim()
    .replace(/^\{\s*|\s*\}$/g, '')
    .replace(/\[([A-Za-z_$][\w$]*|\d+)\]/g, '.$1')
    .replace(/^(?:response|item|row)\./i, '');
}

const AUTOMATION_AI_BASE_OUTPUTS = ['aiText', 'responseText', 'responseJson', 'responseData', 'responseFirst', 'aiType', 'result', 'error', 'aiDryRun', 'aiPreview', 'aiPrompt'];
const AUTOMATION_AI_MODULE_OUTPUTS = [...AUTOMATION_AI_BASE_OUTPUTS, 'aiModule', 'aiTools', 'compactContext', 'memorySummary', 'transformedText', 'promptChars', 'promptTokensEstimate', 'promptBudgetChars'];
const AUTOMATION_AI_MEMORY_OUTPUTS = ['result', 'error', 'memory', 'memorySummary', 'memoryContext', 'memoryContexts', 'memoryData', 'memoryType', 'memoryRoute', 'memoryMissing', 'memoryText', 'memoryContextKey', 'memoryCount', 'hasMemory', 'compactContext', 'transformedText'];
const AUTOMATION_AI_CONTEXT_OUTPUTS = ['result', 'error', 'contextJson', 'contextText', 'contextKeys', 'compactContext', 'compactData', 'compactText', 'transformedText', 'hasContext'];
const AUTOMATION_AI_TRANSFORM_OUTPUTS = ['result', 'error', 'text', 'transformedText', 'originalText', 'transformRules', 'compactContext', 'compactData', 'compactText', 'hasText'];
const AUTOMATION_AI_SCHEMA_OUTPUTS = ['result', 'error', 'schema', 'schemaJson', 'schemaText', 'outputFields', 'requiredFields', 'responseFormat', 'hasSchema'];
const AUTOMATION_SEND_OUTPUTS = ['result', 'error', 'sentMessageId', 'sentMessageIds', 'sentCount', 'chatIds'];
const AUTOMATION_SEND_ACTION_CONTENT_TYPES = new Map([
  ['action_send', ''],
  ['action_send_content', ''],
  ['action_send_message', 'text'],
  ['action_send_media', 'media'],
  ['action_send_image', 'image'],
  ['action_send_video', 'video'],
  ['action_send_audio', 'audio'],
  ['action_send_document', 'document'],
  ['action_send_location', 'location'],
  ['action_send_contact', 'contact'],
  ['action_send_poll', 'poll'],
]);
const AUTOMATION_CHAT_ACTION_TYPES = new Map([
  ['action_react_to_message', 'react'],
  ['action_forward_to_chat', 'forward'],
  ['action_archive_chat', 'archive'],
  ['action_mute_chat', 'mute'],
  ['action_pin_chat', 'pin'],
  ['action_block_contact', 'block'],
  ['action_add_label', 'label'],
  ['action_set_disappearing', 'disappearing'],
]);
const AUTOMATION_GROUP_ACTION_TYPES = new Map([
  ['action_group_add_participants', 'add'],
  ['action_group_remove_participants', 'remove'],
  ['action_remove_from_group', 'remove'],
  ['action_group_promote_participants', 'promote'],
  ['action_group_demote_participants', 'demote'],
  ['action_approve_join_request', 'approve_join'],
  ['action_group_update_subject', 'subject'],
  ['action_group_update_description', 'description'],
  ['action_group_update_settings', 'setting'],
]);
const AUTOMATION_PROFILE_ACTION_TYPES = new Map([
  ['action_update_my_status', 'profile_status'],
  ['action_update_profile_name', 'profile_name'],
  ['action_send_text_status', 'text_status'],
]);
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

function normalizeAutomationActionType(type, data = {}) {
  const value = String(type || '').trim();
  if (AUTOMATION_SEND_ACTION_CONTENT_TYPES.has(value)) {
    const contentType = AUTOMATION_SEND_ACTION_CONTENT_TYPES.get(value);
    const nextType = String(data.contentType || data.mediaKind || contentType || 'text').trim().toLowerCase() || 'text';
    data.contentType = contentType === 'media' ? nextType : (contentType || nextType);
    delete data.mediaKind;
    return 'action_send';
  }
  if (AUTOMATION_CHAT_ACTION_TYPES.has(value)) {
    data.chatAction = data.chatAction || AUTOMATION_CHAT_ACTION_TYPES.get(value);
    return 'action_chat';
  }
  if (AUTOMATION_GROUP_ACTION_TYPES.has(value)) {
    data.groupAction = data.groupAction || AUTOMATION_GROUP_ACTION_TYPES.get(value);
    return 'action_group';
  }
  if (AUTOMATION_PROFILE_ACTION_TYPES.has(value)) {
    data.profileAction = data.profileAction || AUTOMATION_PROFILE_ACTION_TYPES.get(value);
    return 'action_profile';
  }
  if (value === 'action_call_api' || value === 'action_call_webhook') return 'action_http';
  return value;
}

function automationTriggerObjectTypeForEventType(eventType) {
  const value = String(eventType || '').trim();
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

function normalizeObjectTriggerEventType(objectType, eventType) {
  const objectTriggerType = AUTOMATION_OBJECT_TRIGGER_TYPES.has(objectType) ? objectType : automationTriggerObjectTypeForEventType(objectType);
  const fallback = AUTOMATION_OBJECT_TRIGGER_DEFAULTS[objectTriggerType] || 'trigger_incoming_message';
  const value = String(eventType || '').trim();
  if (!value || value === objectTriggerType || value === 'trigger_event') return fallback;
  const concrete = value.startsWith('trigger_') ? value : `trigger_${value}`;
  return automationTriggerObjectTypeForEventType(concrete) === objectTriggerType ? concrete : fallback;
}

function automationSafeOutputKey(value) {
  const key = String(value || '').trim();
  return /^[A-Za-z_][A-Za-z0-9_]*$/.test(key) ? key : '';
}

function automationOutputKeyFromPath(pathExpr) {
  const parts = normalizeAutomationResponsePath(pathExpr)
    .replace(/^(?:responseJson|responseFirst|responseData)\./i, '')
    .split('.')
    .filter((part) => part && !/^\d+$/.test(part));
  return automationSafeOutputKey(parts[parts.length - 1] || '');
}

function parseAutomationOutputFields(text = '') {
  return String(text || '')
    .split(/\r?\n|,/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'))
    .map((line) => {
      const index = line.indexOf('=');
      if (index >= 0) return automationSafeOutputKey(line.slice(0, index).trim());
      return automationSafeOutputKey(line) || automationOutputKeyFromPath(line);
    })
    .filter(Boolean);
}

function automationAiOutputFields(nodeData = {}, baseOutputs = AUTOMATION_AI_BASE_OUTPUTS) {
  return [...new Set([...baseOutputs, ...parseAutomationOutputFields(nodeData?.outputFields || nodeData?.outputs)])];
}

function filterJsonRulesToLogicBlocks(matchRules = '') {
  const rules = String(matchRules || '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'))
    .map((line) => {
      const notEqualIndex = line.indexOf('!=');
      const equalIndex = line.indexOf('=');
      const index = notEqualIndex > 0 ? notEqualIndex : equalIndex;
      if (index <= 0) return null;
      const key = normalizeAutomationResponsePath(line.slice(0, index));
      if (!key) return null;
      return {
        source: `{response.${key}}`,
        operator: notEqualIndex > 0 ? 'not_equal' : 'equal',
        match: line.slice(index + (notEqualIndex > 0 ? 2 : 1)).trim(),
      };
    })
    .filter(Boolean);
  return rules.length ? JSON.stringify([{ rules }], null, 2) : '';
}

function wrapAutomationLogicSource(value, fallback = '') {
  const text = String(value || fallback || '').trim();
  if (!text) return '';
  const exact = text.match(/^\{\s*([^{}]+?)\s*\}$/);
  return `{${exact ? exact[1].trim() : text}}`;
}

function automationLogicRule(source, operator = 'equal', match = '') {
  const ruleSource = wrapAutomationLogicSource(source);
  return ruleSource ? { source: ruleSource, operator, match: operator === 'exists' || operator === 'not_exists' ? '' : String(match ?? '') } : null;
}

function parseAutomationMatchRuleLine(line = '') {
  const text = String(line || '').trim();
  if (!text || text.startsWith('#')) return null;
  const notExistsMatch = text.match(/^not_exists\s+(.+)$/i);
  if (notExistsMatch) return automationLogicRule(notExistsMatch[1], 'not_exists');
  const existsMatch = text.match(/^exists\s+(.+)$/i);
  if (existsMatch) return automationLogicRule(existsMatch[1], 'exists');
  const containsMatch = text.match(/^(.+?)\s+contains\s+(.+)$/i);
  if (containsMatch) return automationLogicRule(containsMatch[1], 'contains', containsMatch[2].trim());
  const regexMatch = text.match(/^(.+?)\s+regex\s+(.+)$/i);
  if (regexMatch) return automationLogicRule(regexMatch[1], 'regex', regexMatch[2].trim());
  const notEqualIndex = text.indexOf('!=');
  if (notEqualIndex > 0) return automationLogicRule(text.slice(0, notEqualIndex), 'not_equal', text.slice(notEqualIndex + 2).trim());
  const equalIndex = text.indexOf('=');
  if (equalIndex > 0) return automationLogicRule(text.slice(0, equalIndex), 'equal', text.slice(equalIndex + 1).trim());
  return null;
}

function automationLogicBlocksJson(blocks = []) {
  const cleanBlocks = blocks
    .map((block) => ({
      rules: (Array.isArray(block?.rules) ? block.rules : [])
        .filter((rule) => rule?.source && rule?.operator),
    }))
    .filter((block) => block.rules.length);
  return cleanBlocks.length ? JSON.stringify(cleanBlocks, null, 2) : '';
}

function parseAutomationMatchRulesToLogicBlocks(matchRules = '', mode = 'all') {
  const rules = String(matchRules || '')
    .split(/\r?\n/)
    .map(parseAutomationMatchRuleLine)
    .filter(Boolean);
  if (!rules.length) return '';
  return automationLogicBlocksJson(mode === 'any'
    ? rules.map((rule) => ({ rules: [rule] }))
    : [{ rules }]);
}

function normalizeConditionLogicData(data = {}) {
  const mode = String(data.logicMode || '').trim().toLowerCase();
  if (!mode || mode === 'advanced' || mode === 'blocks') {
    data.logicMode = 'advanced';
    delete data.arrayPath;
    return data;
  }

  let blocks = '';
  const singleRuleBlock = (rule) => automationLogicBlocksJson(rule ? [{ rules: [rule] }] : []);
  if (['one_of', 'equal', 'not_equal'].includes(mode)) {
    blocks = singleRuleBlock(automationLogicRule(data.source || data.path, mode, data.match ?? data.value ?? data.expectedType ?? ''));
  } else if (['exists', 'not_exists'].includes(mode)) {
    blocks = singleRuleBlock(automationLogicRule(data.source || data.path || data.value, mode));
  } else if (mode === 'all' || mode === 'any') {
    blocks = parseAutomationMatchRulesToLogicBlocks(data.matchRules || data.rules || data.value || '', mode);
  } else if (mode === 'text_contains' || mode === 'regex') {
    blocks = singleRuleBlock(automationLogicRule(data.text || 'text', mode === 'regex' ? 'regex' : 'contains', data.value));
  } else if (mode === 'sender_match') {
    blocks = singleRuleBlock(automationLogicRule(data.sender || 'sender', 'one_of', data.value));
  } else if (mode === 'is_group') {
    blocks = singleRuleBlock(automationLogicRule('chatId', 'regex', '@g\\.us$'));
  } else if (mode === 'is_direct') {
    blocks = singleRuleBlock(automationLogicRule('chatId', 'regex', '@(s\\.whatsapp\\.net|lid)$'));
  } else if (mode === 'has_media') {
    blocks = singleRuleBlock(automationLogicRule('mediaType', data.value ? 'equal' : 'exists', data.value || ''));
  } else if (mode === 'contact_known') {
    blocks = singleRuleBlock(automationLogicRule(data.sender || 'sender', 'one_of', '{all_contacts}'));
  } else if (mode === 'owner_mentioned_or_direct') {
    blocks = automationLogicBlocksJson([
      { rules: [automationLogicRule('recipientJids', 'one_of', '{ownerJid}')] },
      { rules: [automationLogicRule('mentionedJids', 'one_of', '{ownerJid}')] },
      { rules: [automationLogicRule('text', 'contains', '{ownerPhone}')] },
    ]);
  } else if (mode === 'json_found' || mode === 'json_missing') {
    blocks = singleRuleBlock(automationLogicRule(data.path || data.value || 'responseFirst', mode === 'json_missing' ? 'not_exists' : 'exists'));
  } else if (mode === 'ai_type') {
    blocks = singleRuleBlock(automationLogicRule('aiType', 'equal', data.expectedType || data.value || ''));
  }

  if (blocks) data.logicBlocks = blocks;
  data.logicMode = 'advanced';
  ['source', 'match', 'matchRules', 'rules', 'text', 'value', 'sender', 'path', 'arrayPath', 'expectedType', 'aiType', 'mediaType', 'mentionedJids'].forEach((key) => delete data[key]);
  return data;
}

function normalizeAutomationNode(node = {}) {
  let type = node?.type === 'action_filter_json' ? 'condition_logic' : node?.type;
  const data = normalizeAutomationNodeData(node);
  if (type === 'trigger_event') {
    const eventType = String(data.eventType || data.value || '').trim();
    const concreteType = eventType && eventType.startsWith('trigger_') && eventType !== 'trigger_event' ? eventType : 'trigger_incoming_message';
    const objectType = automationTriggerObjectTypeForEventType(concreteType) || 'trigger_message';
    data.eventType = normalizeObjectTriggerEventType(objectType, concreteType);
    delete data.value;
    return { ...node, type: objectType, data };
  }
  if (String(type || '').startsWith('trigger_') && !AUTOMATION_OBJECT_TRIGGER_TYPES.has(type)) {
    const objectType = automationTriggerObjectTypeForEventType(type);
    if (objectType && objectType !== type) {
      data.eventType = normalizeObjectTriggerEventType(objectType, data.eventType || type);
      delete data.value;
      return { ...node, type: objectType, data };
    }
  }
  if (AUTOMATION_OBJECT_TRIGGER_TYPES.has(type)) {
    data.eventType = normalizeObjectTriggerEventType(type, data.eventType || data.value);
    delete data.value;
  }
  if (node?.type === 'action_filter_json') {
    data.logicMode = 'advanced';
    data.logicBlocks = filterJsonRulesToLogicBlocks(data.matchRules || data.value || '');
    delete data.matchRules;
    delete data.value;
  }
  if (type === 'condition_logic') normalizeConditionLogicData(data);
  type = normalizeAutomationActionType(type, data);
  return { ...node, type, data };
}

function normalizeFlowEdge(edge = {}, options = {}) {
  if (!edge || typeof edge !== 'object') return edge;
  const normalized = { ...edge };
  const stopAfter = normalized.stopAfter === true
    || normalized.stopAfter === 1
    || normalized.stopAfter === '1'
    || normalized.stop === true
    || normalized.stop === 1
    || normalized.stop === '1';
  if (stopAfter) normalized.stopAfter = true;
  else delete normalized.stopAfter;
  delete normalized.stop;
  const when = String(normalized.when || normalized.branch || normalized.condition || normalized.outcome || '').trim().toLowerCase();
  if (['true', 'yes', 'matched', 'pass', 'passed', 'success'].includes(when)) normalized.when = 'true';
  else if (['false', 'no', 'unmatched', 'fail', 'failed', 'stopped'].includes(when)) normalized.when = 'false';
  else if (['always', 'any', 'both'].includes(when)) normalized.when = 'always';
  else delete normalized.when;
  if (options.forceAlwaysWhenUnset && !normalized.when) normalized.when = 'always';
  delete normalized.branch;
  delete normalized.condition;
  delete normalized.outcome;
  normalized.fieldMap = Array.isArray(normalized.fieldMap) ? normalized.fieldMap : [];
  const onceKey = String(normalized.onceKey || normalized.once?.key || '').trim();
  const onceTtlMinutes = String(normalized.onceTtlMinutes || normalized.onceTtl || normalized.once?.ttlMinutes || '').trim();
  if (onceKey) {
    normalized.onceKey = onceKey;
    normalized.onceTtlMinutes = onceTtlMinutes || '1440';
  } else {
    delete normalized.onceKey;
    delete normalized.onceTtlMinutes;
  }
  delete normalized.onceTtl;
  delete normalized.once;
  return normalized;
}

function normalizeFlowDefinition(definition) {
  const sourceNodes = Array.isArray(definition?.nodes) ? definition.nodes : [];
  const legacyActionFilterNodeIds = new Set(
    sourceNodes
      .filter((node) => node?.type === 'action_filter_json' && node?.id)
      .map((node) => String(node.id))
  );
  const settings = definition?.settings && typeof definition.settings === 'object' && !Array.isArray(definition.settings)
    ? definition.settings
    : {};
  const contextSettings = settings.context && typeof settings.context === 'object' && !Array.isArray(settings.context)
    ? settings.context
    : {};
  return {
    settings: {
      context: {
        key: String(contextSettings.key || contextSettings.contextKey || 'default').trim() || 'default',
        ttlMinutes: Math.min(Math.max(Number(contextSettings.ttlMinutes || contextSettings.lifetimeMinutes || contextSettings.ttl || 10) || 10, 1), 10080),
      },
      variables: normalizeAutomationFlowVariables(settings),
    },
    nodes: sourceNodes.length
      ? sourceNodes.map((node) => normalizeAutomationNode(node))
      : [],
    edges: Array.isArray(definition?.edges)
      ? definition.edges.map((edge) => normalizeFlowEdge(edge, {
        forceAlwaysWhenUnset: legacyActionFilterNodeIds.has(String(edge?.from || '')),
      }))
      : [],
  };
}

function parseAutomationLogJson(value, fallback = null) {
  if (!value) return fallback;
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
}

function hydrateAutomationRunLogRow(row = {}, includeDetail = false) {
  const data = {
    id: row.id,
    flowId: row.flow_id,
    sessionId: row.session_id,
    flowName: row.flow_name || '',
    triggerType: row.trigger_type || '',
    source: row.source || 'live',
    status: row.status || '',
    matched: !!row.matched,
    chatId: row.chat_id || '',
    sender: row.sender || '',
    summary: row.summary || '',
    createdAt: row.created_at || 0,
  };
  if (includeDetail) {
    data.payload = parseAutomationLogJson(row.payload_json, {});
    data.result = parseAutomationLogJson(row.result_json, {});
  }
  return data;
}

function pruneAutomationRunLogsForFlow(logsDb, flowId) {
  const numericFlowId = Number(flowId || 0) || 0;
  if (!logsDb || !numericFlowId) return;
  logsDb.prepare(`
    DELETE FROM automation_run_logs
    WHERE flow_id = ?
      AND id NOT IN (
        SELECT id FROM automation_run_logs
        WHERE flow_id = ?
        ORDER BY id DESC
        LIMIT ?
      )
  `).run(numericFlowId, numericFlowId, AUTOMATION_RUN_LOG_MAX);
}

function flowNodeFields(nodeType, nodeData = null) {
  const automationEventOutputs = [
    'payload', 'event', 'sessionId', 'flowId', 'timestamp',
    'text', 'chatId', 'sender', 'senderDirectJid', 'phone', 'messageId', 'isGroup', 'fromMe', 'mediaType', 'type', 'caption', 'recipientJids', 'mentionedJids', 'mentionedJid', 'mentionCount', 'isOwnerMention', 'upsertType', 'requestId', 'updateType',
    'participant', 'participants', 'action', 'method', 'status', 'presence', 'presenceState', 'lastSeen', 'starred', 'pollUpdates', 'eventResponses',
    'group', 'groupSettings', 'groupParticipantCount', 'groupProfilePicture',
    'community', 'communityId', 'communityJid', 'communitySettings', 'communitySubject', 'communityDescription', 'communityLinkedGroupCount', 'communityProfilePicture',
    'contactId', 'name', 'newJid', 'newPhone', 'oldJids', 'oldPhones', 'callId', 'labelId', 'associationType',
    'pendingContext', 'pendingContexts', 'pendingData', 'pendingType', 'pendingRoute', 'pendingMissing', 'pendingText', 'contextKey', 'contextTtlMinutes',
    'lid', 'pn', 'syncType', 'lastDisconnectReason', 'role', 'update', 'subject', 'description', 'setting', 'settingValue', 'inviteCode', 'groupSubject', 'groupDescription',
    'rawMessage', 'rawUpdate', 'rawDelete', 'rawReaction', 'rawReceipt', 'rawContact', 'rawChat', 'rawPresence', 'rawGroup', 'rawGroupParticipants', 'rawJoinRequest', 'rawCommunity', 'rawCall', 'rawLabel', 'rawAssociation', 'rawMapping', 'rawHistory', 'rawConnection', 'rawBlocklist', 'rawNewsletter',
    'receipt', 'media', 'error', 'deleteAll', 'oldJid', 'oldPhone', 'stubType', 'dedupeKey', 'association', 'blocklist', 'chatsCount', 'contactsCount', 'messagesCount', 'isLatest', 'isConnected', 'count',
  ];
  const outputs = {
    trigger_event: automationEventOutputs,
    trigger_message_upsert: ['text', 'chatId', 'sender', 'senderDirectJid', 'phone', 'messageId', 'timestamp', 'isGroup', 'fromMe', 'mediaType', 'type', 'caption', 'recipientJids', 'mentionedJids', 'upsertType', 'requestId', 'group', 'groupSettings', 'groupSubject', 'groupDescription', 'groupParticipantCount', 'groupProfilePicture', 'community', 'communityId', 'communityJid', 'communitySettings', 'communitySubject', 'communityDescription', 'communityLinkedGroupCount', 'communityProfilePicture', 'rawMessage'],
    trigger_status_update: ['text', 'chatId', 'sender', 'senderDirectJid', 'phone', 'messageId', 'timestamp', 'fromMe', 'mediaType', 'type', 'caption', 'recipientJids', 'mentionedJids', 'upsertType', 'requestId', 'rawMessage'],
    trigger_incoming_message: ['flowId', 'contextKey', 'contextTtlMinutes', 'text', 'chatId', 'sender', 'senderDirectJid', 'phone', 'messageId', 'timestamp', 'isGroup', 'fromMe', 'mediaType', 'type', 'caption', 'recipientJids', 'mentionedJids', 'pendingContext', 'pendingContexts', 'pendingData', 'pendingType', 'pendingRoute', 'pendingMissing', 'pendingText', 'group', 'groupSettings', 'groupSubject', 'groupDescription', 'groupParticipantCount', 'groupProfilePicture', 'community', 'communityId', 'communityJid', 'communitySettings', 'communitySubject', 'communityDescription', 'communityLinkedGroupCount', 'communityProfilePicture', 'rawMessage'],
    trigger_message_mention: ['flowId', 'contextKey', 'contextTtlMinutes', 'text', 'chatId', 'sender', 'senderDirectJid', 'phone', 'messageId', 'timestamp', 'isGroup', 'fromMe', 'mediaType', 'type', 'caption', 'recipientJids', 'mentionedJids', 'mentionedJid', 'mentionCount', 'isOwnerMention', 'pendingContext', 'pendingContexts', 'pendingData', 'pendingType', 'pendingRoute', 'pendingMissing', 'pendingText', 'group', 'groupSettings', 'groupSubject', 'groupDescription', 'groupParticipantCount', 'groupProfilePicture', 'community', 'communityId', 'communityJid', 'communitySettings', 'communitySubject', 'communityDescription', 'communityLinkedGroupCount', 'communityProfilePicture', 'rawMessage'],
    trigger_new_contact: ['contactId', 'chatId', 'sender', 'name', 'phone', 'timestamp', 'rawContact'],
    trigger_contact_update: ['contactId', 'chatId', 'sender', 'name', 'phone', 'timestamp', 'rawContact'],
    trigger_contact_number_change: ['chatId', 'contactId', 'sender', 'newJid', 'newPhone', 'oldJid', 'oldPhone', 'oldJids', 'oldPhones', 'messageId', 'stubType', 'dedupeKey', 'text', 'timestamp', 'rawMessage'],
    trigger_webhook: ['payload', 'event', 'sessionId', 'timestamp', 'chatId', 'sender', 'text', 'phone'],
    trigger_wordpress: ['payload', 'event', 'eventName', 'source', 'site', 'summary', 'text', 'entityId', 'userId', 'postId', 'commentId', 'email', 'phone', 'timestamp', 'rawWordPress'],
    trigger_buddypress: ['payload', 'event', 'eventName', 'source', 'site', 'summary', 'text', 'entityId', 'userId', 'activityId', 'friendshipId', 'messageId', 'email', 'phone', 'timestamp', 'rawBuddyPress'],
    trigger_woocommerce: ['payload', 'event', 'eventName', 'source', 'site', 'summary', 'text', 'entityId', 'orderId', 'customerId', 'email', 'phone', 'total', 'currency', 'status', 'oldStatus', 'newStatus', 'timestamp', 'rawWooCommerce'],
    trigger_message_update: ['messageId', 'chatId', 'sender', 'status', 'starred', 'pollUpdates', 'eventResponses', 'updateType', 'timestamp', 'rawUpdate'],
    trigger_message_status: ['messageId', 'chatId', 'sender', 'status', 'timestamp', 'rawUpdate'],
    trigger_message_edit: ['messageId', 'chatId', 'sender', 'text', 'mediaType', 'timestamp', 'rawUpdate'],
    trigger_message_revoke: ['messageId', 'chatId', 'sender', 'timestamp', 'rawUpdate'],
    trigger_message_star: ['messageId', 'chatId', 'sender', 'starred', 'timestamp', 'rawUpdate'],
    trigger_poll_update: ['messageId', 'chatId', 'sender', 'pollUpdates', 'timestamp', 'rawUpdate'],
    trigger_event_response: ['messageId', 'chatId', 'sender', 'eventResponses', 'timestamp', 'rawUpdate'],
    trigger_message_reaction: ['messageId', 'chatId', 'sender', 'reaction', 'timestamp', 'rawReaction'],
    trigger_message_delete: ['messageId', 'chatId', 'sender', 'deleteAll', 'timestamp', 'rawDelete'],
    trigger_message_media_update: ['messageId', 'chatId', 'sender', 'media', 'error', 'timestamp', 'rawUpdate'],
    trigger_message_receipt: ['messageId', 'chatId', 'sender', 'receipt', 'timestamp', 'rawReceipt'],
    trigger_chat_upsert: ['chatId', 'sender', 'name', 'timestamp', 'rawChat'],
    trigger_chat_update: ['chatId', 'sender', 'timestamp', 'rawChat'],
    trigger_chat_delete: ['chatId', 'sender', 'timestamp'],
    trigger_group_participants: ['chatId', 'sender', 'participant', 'participants', 'action', 'phone', 'group', 'groupSettings', 'groupSubject', 'groupDescription', 'groupParticipantCount', 'groupProfilePicture', 'community', 'communityId', 'communityJid', 'communitySettings', 'communitySubject', 'communityDescription', 'communityLinkedGroupCount', 'communityProfilePicture', 'timestamp', 'rawGroupParticipants'],
    trigger_group_add: ['chatId', 'sender', 'participant', 'participants', 'action', 'phone', 'group', 'groupSettings', 'groupSubject', 'groupDescription', 'groupParticipantCount', 'groupProfilePicture', 'community', 'communityId', 'communityJid', 'communitySettings', 'communitySubject', 'communityDescription', 'communityLinkedGroupCount', 'communityProfilePicture', 'timestamp', 'rawGroupParticipants'],
    trigger_group_leave: ['chatId', 'sender', 'participant', 'participants', 'action', 'phone', 'group', 'groupSettings', 'groupSubject', 'groupDescription', 'groupParticipantCount', 'groupProfilePicture', 'community', 'communityId', 'communityJid', 'communitySettings', 'communitySubject', 'communityDescription', 'communityLinkedGroupCount', 'communityProfilePicture', 'timestamp', 'rawGroupParticipants'],
    trigger_group_promote: ['chatId', 'sender', 'participant', 'participants', 'action', 'phone', 'group', 'groupSettings', 'groupSubject', 'groupDescription', 'groupParticipantCount', 'groupProfilePicture', 'community', 'communityId', 'communityJid', 'communitySettings', 'communitySubject', 'communityDescription', 'communityLinkedGroupCount', 'communityProfilePicture', 'timestamp', 'rawGroupParticipants'],
    trigger_group_demote: ['chatId', 'sender', 'participant', 'participants', 'action', 'phone', 'group', 'groupSettings', 'groupSubject', 'groupDescription', 'groupParticipantCount', 'groupProfilePicture', 'community', 'communityId', 'communityJid', 'communitySettings', 'communitySubject', 'communityDescription', 'communityLinkedGroupCount', 'communityProfilePicture', 'timestamp', 'rawGroupParticipants'],
    trigger_group_participant_modify: ['chatId', 'sender', 'participant', 'participants', 'action', 'phone', 'group', 'groupSettings', 'groupSubject', 'groupDescription', 'groupParticipantCount', 'groupProfilePicture', 'community', 'communityId', 'communityJid', 'communitySettings', 'communitySubject', 'communityDescription', 'communityLinkedGroupCount', 'communityProfilePicture', 'timestamp', 'rawGroupParticipants'],
    trigger_group_update: ['chatId', 'subject', 'participants', 'group', 'groupSettings', 'groupSubject', 'groupDescription', 'groupParticipantCount', 'groupProfilePicture', 'community', 'communityId', 'communityJid', 'communitySettings', 'communitySubject', 'communityDescription', 'communityLinkedGroupCount', 'communityProfilePicture', 'timestamp', 'rawGroup'],
    trigger_group_subject: ['chatId', 'sender', 'subject', 'group', 'groupSettings', 'groupSubject', 'groupDescription', 'groupParticipantCount', 'groupProfilePicture', 'community', 'communityId', 'communityJid', 'communitySettings', 'communitySubject', 'communityDescription', 'communityLinkedGroupCount', 'communityProfilePicture', 'timestamp', 'rawGroup'],
    trigger_group_description: ['chatId', 'sender', 'description', 'group', 'groupSettings', 'groupSubject', 'groupDescription', 'groupParticipantCount', 'groupProfilePicture', 'community', 'communityId', 'communityJid', 'communitySettings', 'communitySubject', 'communityDescription', 'communityLinkedGroupCount', 'communityProfilePicture', 'timestamp', 'rawGroup'],
    trigger_group_invite: ['chatId', 'sender', 'inviteCode', 'group', 'groupSettings', 'groupSubject', 'groupDescription', 'groupParticipantCount', 'groupProfilePicture', 'community', 'communityId', 'communityJid', 'communitySettings', 'communitySubject', 'communityDescription', 'communityLinkedGroupCount', 'communityProfilePicture', 'timestamp', 'rawGroup'],
    trigger_group_setting: ['chatId', 'sender', 'setting', 'settingValue', 'update', 'group', 'groupSettings', 'groupSubject', 'groupDescription', 'groupParticipantCount', 'groupProfilePicture', 'community', 'communityId', 'communityJid', 'communitySettings', 'communitySubject', 'communityDescription', 'communityLinkedGroupCount', 'communityProfilePicture', 'timestamp', 'rawGroup'],
    trigger_group_upsert: ['chatId', 'subject', 'participants', 'group', 'groupSettings', 'groupSubject', 'groupDescription', 'groupParticipantCount', 'groupProfilePicture', 'community', 'communityId', 'communityJid', 'communitySettings', 'communitySubject', 'communityDescription', 'communityLinkedGroupCount', 'communityProfilePicture', 'timestamp', 'rawGroup'],
    trigger_group_join_request: ['chatId', 'participant', 'sender', 'phone', 'action', 'method', 'group', 'groupSettings', 'groupSubject', 'groupDescription', 'groupParticipantCount', 'groupProfilePicture', 'community', 'communityId', 'communityJid', 'communitySettings', 'communitySubject', 'communityDescription', 'communityLinkedGroupCount', 'communityProfilePicture', 'timestamp', 'rawJoinRequest'],
    trigger_group_join_request_created: ['chatId', 'participant', 'sender', 'phone', 'action', 'method', 'group', 'groupSettings', 'groupSubject', 'groupDescription', 'groupParticipantCount', 'groupProfilePicture', 'community', 'communityId', 'communityJid', 'communitySettings', 'communitySubject', 'communityDescription', 'communityLinkedGroupCount', 'communityProfilePicture', 'timestamp', 'rawJoinRequest'],
    trigger_group_join_request_revoked: ['chatId', 'participant', 'sender', 'phone', 'action', 'method', 'group', 'groupSettings', 'groupSubject', 'groupDescription', 'groupParticipantCount', 'groupProfilePicture', 'community', 'communityId', 'communityJid', 'communitySettings', 'communitySubject', 'communityDescription', 'communityLinkedGroupCount', 'communityProfilePicture', 'timestamp', 'rawJoinRequest'],
    trigger_group_join_request_rejected: ['chatId', 'participant', 'sender', 'phone', 'action', 'method', 'group', 'groupSettings', 'groupSubject', 'groupDescription', 'groupParticipantCount', 'groupProfilePicture', 'community', 'communityId', 'communityJid', 'communitySettings', 'communitySubject', 'communityDescription', 'communityLinkedGroupCount', 'communityProfilePicture', 'timestamp', 'rawJoinRequest'],
    trigger_community_upsert: ['chatId', 'subject', 'participants', 'community', 'communityId', 'communityJid', 'communitySettings', 'communitySubject', 'communityDescription', 'communityLinkedGroupCount', 'communityProfilePicture', 'groupId', 'sourceChatId', 'timestamp', 'rawGroup', 'rawCommunity'],
    trigger_community_update: ['chatId', 'subject', 'participants', 'community', 'communityId', 'communityJid', 'communitySettings', 'communitySubject', 'communityDescription', 'communityLinkedGroupCount', 'communityProfilePicture', 'groupId', 'sourceChatId', 'timestamp', 'rawGroup', 'rawCommunity'],
    trigger_call: ['callId', 'chatId', 'sender', 'status', 'timestamp', 'rawCall'],
    trigger_presence_update: ['chatId', 'sender', 'presence', 'isGroup', 'group', 'groupSettings', 'groupSubject', 'groupDescription', 'groupParticipantCount', 'groupProfilePicture', 'community', 'communityId', 'communityJid', 'communitySettings', 'communitySubject', 'communityDescription', 'communityLinkedGroupCount', 'communityProfilePicture', 'timestamp', 'rawPresence'],
    trigger_presence_available: ['chatId', 'sender', 'participant', 'phone', 'presenceState', 'presence', 'lastSeen', 'isGroup', 'group', 'groupSettings', 'groupSubject', 'groupDescription', 'groupParticipantCount', 'groupProfilePicture', 'community', 'communityId', 'communityJid', 'communitySettings', 'communitySubject', 'communityDescription', 'communityLinkedGroupCount', 'communityProfilePicture', 'timestamp', 'rawPresence'],
    trigger_presence_unavailable: ['chatId', 'sender', 'participant', 'phone', 'presenceState', 'presence', 'lastSeen', 'isGroup', 'group', 'groupSettings', 'groupSubject', 'groupDescription', 'groupParticipantCount', 'groupProfilePicture', 'community', 'communityId', 'communityJid', 'communitySettings', 'communitySubject', 'communityDescription', 'communityLinkedGroupCount', 'communityProfilePicture', 'timestamp', 'rawPresence'],
    trigger_presence_composing: ['chatId', 'sender', 'participant', 'phone', 'presenceState', 'presence', 'lastSeen', 'isGroup', 'group', 'groupSettings', 'groupSubject', 'groupDescription', 'groupParticipantCount', 'groupProfilePicture', 'community', 'communityId', 'communityJid', 'communitySettings', 'communitySubject', 'communityDescription', 'communityLinkedGroupCount', 'communityProfilePicture', 'timestamp', 'rawPresence'],
    trigger_presence_recording: ['chatId', 'sender', 'participant', 'phone', 'presenceState', 'presence', 'lastSeen', 'isGroup', 'group', 'groupSettings', 'groupSubject', 'groupDescription', 'groupParticipantCount', 'groupProfilePicture', 'community', 'communityId', 'communityJid', 'communitySettings', 'communitySubject', 'communityDescription', 'communityLinkedGroupCount', 'communityProfilePicture', 'timestamp', 'rawPresence'],
    trigger_presence_paused: ['chatId', 'sender', 'participant', 'phone', 'presenceState', 'presence', 'lastSeen', 'isGroup', 'group', 'groupSettings', 'groupSubject', 'groupDescription', 'groupParticipantCount', 'groupProfilePicture', 'community', 'communityId', 'communityJid', 'communitySettings', 'communitySubject', 'communityDescription', 'communityLinkedGroupCount', 'communityProfilePicture', 'timestamp', 'rawPresence'],
    trigger_label_edit: ['labelId', 'name', 'timestamp', 'rawLabel'],
    trigger_label_association: ['action', 'association', 'chatId', 'messageId', 'timestamp', 'rawAssociation'],
    trigger_lid_mapping: ['lid', 'pn', 'timestamp', 'rawMapping'],
    trigger_history_sync: ['chatsCount', 'contactsCount', 'messagesCount', 'isLatest', 'syncType', 'timestamp', 'rawHistory'],
    trigger_connection_update: ['status', 'isConnected', 'lastDisconnectReason', 'timestamp', 'rawConnection'],
    trigger_creds_update: ['payload', 'timestamp'],
    trigger_blocklist_set: ['blocklist', 'timestamp', 'rawBlocklist'],
    trigger_blocklist_update: ['blocklist', 'action', 'timestamp', 'rawBlocklist'],
    trigger_newsletter_reaction: ['chatId', 'reaction', 'messageId', 'timestamp', 'rawNewsletter'],
    trigger_newsletter_message: ['text', 'chatId', 'sender', 'senderDirectJid', 'phone', 'messageId', 'timestamp', 'fromMe', 'mediaType', 'type', 'caption', 'recipientJids', 'mentionedJids', 'upsertType', 'requestId', 'rawMessage', 'rawNewsletter'],
    trigger_newsletter_view: ['chatId', 'messageId', 'count', 'timestamp', 'rawNewsletter'],
    trigger_newsletter_participants: ['chatId', 'sender', 'participant', 'action', 'role', 'timestamp', 'rawNewsletter'],
    trigger_newsletter_settings: ['chatId', 'update', 'timestamp', 'rawNewsletter'],
    condition_text_contains: ['matched', 'text', 'chatId', 'sender', 'messageId'],
    condition_regex: ['matched', 'text', 'chatId', 'sender', 'messageId'],
    condition_sender_match: ['matched', 'text', 'chatId', 'sender', 'messageId'],
    condition_group_check: ['matched', 'chatId', 'sender', 'isGroup'],
    condition_direct_message: ['matched', 'chatId', 'sender', 'isGroup'],
    condition_has_media: ['matched', 'chatId', 'sender', 'mediaType'],
    condition_contact_known: ['matched', 'chatId', 'sender'],
    condition_owner_mentioned_or_direct: ['matched', 'text', 'chatId', 'sender'],
    condition_logic: ['matched', 'text', 'chatId', 'sender', 'messageId', 'aiType'],
    condition_json_found: ['matched', 'responseJson', 'responseData', 'responseFirst'],
    condition_json_missing: ['matched', 'responseJson', 'responseData'],
    condition_ai_type: ['matched', 'aiType'],
    condition_once: ['matched', 'key', 'ttlMinutes', 'expiresAt'],
    action_send: AUTOMATION_SEND_OUTPUTS,
    action_send_content: AUTOMATION_SEND_OUTPUTS,
    action_send_media: AUTOMATION_SEND_OUTPUTS,
    action_send_message: AUTOMATION_SEND_OUTPUTS,
    action_send_image: AUTOMATION_SEND_OUTPUTS,
    action_send_video: AUTOMATION_SEND_OUTPUTS,
    action_send_audio: AUTOMATION_SEND_OUTPUTS,
    action_send_document: AUTOMATION_SEND_OUTPUTS,
    action_send_location: AUTOMATION_SEND_OUTPUTS,
    action_send_contact: AUTOMATION_SEND_OUTPUTS,
    action_send_poll: AUTOMATION_SEND_OUTPUTS,
    action_http: ['responseStatus', 'responseOk', 'responseText', 'responseJson', 'responseData', 'responseFirst', 'responseTotal', 'cacheHit'],
    action_db: ['result', 'error', 'actions', 'actionCount', 'operation', 'table', 'rowCount', 'rows', 'chatId', 'messageId', 'messageType', 'aiType', 'route', 'confidence'],
    action_contact_lookup: ['contactKnown', 'contactJid', 'contactPhone', 'contactName', 'contact'],
    action_clear_pending_context: ['result', 'error', 'cleared', 'clearedCount', 'flowId', 'clearMode', 'contextKey', 'chatId', 'senderKey'],
    action_ai_memory: AUTOMATION_AI_MEMORY_OUTPUTS,
    action_ai_context: AUTOMATION_AI_CONTEXT_OUTPUTS,
    action_ai_transform: AUTOMATION_AI_TRANSFORM_OUTPUTS,
    action_ai_schema: AUTOMATION_AI_SCHEMA_OUTPUTS,
    action_ai_generate: AUTOMATION_AI_BASE_OUTPUTS,
    action_ai: AUTOMATION_AI_BASE_OUTPUTS,
    action_ai_module: AUTOMATION_AI_MODULE_OUTPUTS,
    action_ai_reply: ['result', 'error', 'aiText', 'sentMessageId', 'sentMessageIds', 'sentCount', 'chatIds'],
    action_chat: ['result', 'error'],
    action_presence: ['result', 'error', 'presenceAction', 'chatId'],
    action_group: ['result', 'error'],
    action_profile: ['result', 'error'],
    action_call_api: ['responseStatus', 'responseOk', 'responseText', 'responseJson', 'responseData', 'responseFirst', 'responseTotal', 'cacheHit'],
    action_call_webhook: ['responseStatus', 'responseOk', 'responseText', 'responseJson', 'responseData', 'responseFirst', 'responseTotal', 'cacheHit'],
    action_ai_classify: AUTOMATION_AI_BASE_OUTPUTS,
  };
  if (nodeType === 'trigger_event') {
    const selectedEventType = String(nodeData?.eventType || 'trigger_incoming_message').trim();
    return outputs[selectedEventType] || automationEventOutputs;
  }
  if (AUTOMATION_OBJECT_TRIGGER_TYPES.has(nodeType)) {
    const selectedEventType = normalizeObjectTriggerEventType(nodeType, nodeData?.eventType || nodeData?.value);
    return outputs[selectedEventType] || automationEventOutputs;
  }
  if (nodeType === 'condition_logic') {
    return ['matched', 'blocks', 'rules', 'result'];
  }
  if (nodeType === 'action_ai_module') return automationAiOutputFields(nodeData, AUTOMATION_AI_MODULE_OUTPUTS);
  if (nodeType === 'action_ai_generate' || nodeType === 'action_ai' || nodeType === 'action_ai_classify') return automationAiOutputFields(nodeData);
  if (nodeType === 'action_send' || nodeType === 'action_send_media' || nodeType === 'action_send_content') {
    return AUTOMATION_SEND_OUTPUTS;
  }
  const defaultOutputs = nodeType.startsWith('trigger_')
    ? ['sessionId', 'timestamp', 'event']
    : (nodeType.startsWith('condition_') ? ['matched', 'text', 'chatId', 'sender'] : ['result', 'error']);
  return outputs[nodeType] || defaultOutputs;
}

function automationNodeCatalog() {
  const nodes = [
    { type: 'trigger_wordpress', label: 'WordPress', category: 'trigger', color: '#21759b' },
    { type: 'trigger_buddypress', label: 'BuddyPress', category: 'trigger', color: '#d84800' },
    { type: 'trigger_woocommerce', label: 'WooCommerce', category: 'trigger', color: '#96588a' },
    { type: 'action_send', label: 'Send', category: 'action', color: '#22c55e', inputs: ['chatId', 'contentType', 'message'] },
    { type: 'action_http', label: 'Call API', category: 'action', color: '#06b6d4', inputs: ['method', 'url', 'body'] },
  ];
  return nodes.map((node) => ({
    ...node,
    inputs: node.inputs || [],
    outputs: flowNodeFields(node.type),
  }));
}

function validateAutomationAiSettings(db, definition) {
  return [];
}

const AUTOMATION_AI_PROVIDERS = new Set(['openai', 'openrouter', 'deepseek', 'cloudflare']);
function automationAiProvider(data = {}) {
  const provider = String(data?.aiProvider || data?.provider || 'openai').trim().toLowerCase();
  if (provider === 'open-router') return 'openrouter';
  if (provider === 'deep_seek') return 'deepseek';
  if (provider === 'workers-ai' || provider === 'workers_ai' || provider === 'cloudflare_workers_ai') return 'cloudflare';
  return AUTOMATION_AI_PROVIDERS.has(provider) ? provider : 'openai';
}

function automationTruthy(value) {
  if (value === true || value === 1) return true;
  const text = String(value || '').trim().toLowerCase();
  return ['1', 'true', 'yes', 'on', 'preview', 'dry_run', 'dry-run'].includes(text);
}

function hasFlowValue(data = {}, incomingFields, ...names) {
  if (names.some((name) => String(data?.[name] || '').trim())) return true;
  return names.some((name) => incomingFields.has(name));
}

function flowEdgeMapOutputFields(fieldMap = []) {
  if (!Array.isArray(fieldMap)) return [];
  const fields = [];
  fieldMap.forEach((entry) => {
    const target = String(entry?.to || '').trim();
    if (!target) return;
    fields.push(target);
    const mode = String(entry?.mode || entry?.mapType || '').trim().toLowerCase();
    const isList = mode === 'list'
      || String(entry?.listFields || entry?.formatFields || entry?.listTemplate || entry?.rowTemplate || entry?.listLimit || entry?.limit || '').trim() !== '';
    if (isList) {
      fields.push(`${target}Count`, `${target}Shown`, `${target}Remaining`);
    }
  });
  return [...new Set(fields)];
}

function compactRequiredFieldsForNode(type, data = {}) {
  if (type === 'action_send' || type === 'action_send_content') {
    const contentType = String(data.contentType || '').trim().toLowerCase();
    if (contentType === 'text') return ['chatId', 'contentType', 'message'];
    if (['image', 'video', 'audio', 'document'].includes(contentType)) return ['chatId', 'contentType', 'url'];
    if (contentType === 'location') return ['chatId', 'contentType', 'coordinates'];
    if (contentType === 'contact') return ['chatId', 'contentType', 'contactId'];
    if (contentType === 'poll') return ['chatId', 'contentType', 'question', 'options'];
    return ['chatId', 'contentType'];
  }
  if (type === 'action_chat') {
    const action = String(data.chatAction || '').trim().toLowerCase();
    const byAction = {
      react: ['chatAction', 'chatId', 'messageId'],
      forward: ['chatAction', 'chatId', 'targetChatId'],
      archive: ['chatAction', 'chatId'],
      mute: ['chatAction', 'chatId'],
      pin: ['chatAction', 'chatId'],
      block: ['chatAction', 'sender'],
      label: ['chatAction', 'chatId', 'label'],
      disappearing: ['chatAction', 'chatId'],
      typing: ['chatAction', 'chatId'],
      recording: ['chatAction', 'chatId'],
      paused: ['chatAction', 'chatId'],
      available: ['chatAction', 'chatId'],
      unavailable: ['chatAction', 'chatId'],
      presence_subscribe: ['chatAction', 'chatId'],
    };
    return byAction[action] || ['chatAction'];
  }
  if (type === 'action_group') {
    const action = String(data.groupAction || '').trim().toLowerCase();
    const byAction = {
      add: ['groupAction', 'chatId', 'participant'],
      remove: ['groupAction', 'chatId', 'participant'],
      promote: ['groupAction', 'chatId', 'participant'],
      demote: ['groupAction', 'chatId', 'participant'],
      approve_join: ['groupAction', 'chatId', 'participant'],
      subject: ['groupAction', 'chatId', 'subject'],
      description: ['groupAction', 'chatId', 'description'],
      setting: ['groupAction', 'chatId', 'setting'],
    };
    return byAction[action] || ['groupAction'];
  }
  if (type === 'action_profile') {
    const action = String(data.profileAction || '').trim().toLowerCase();
    const byAction = {
      profile_status: ['profileAction', 'status'],
      profile_name: ['profileAction', 'name'],
      text_status: ['profileAction', 'text'],
    };
    return byAction[action] || ['profileAction'];
  }
  return [];
}

function isStoppedFlowEdge(edge = null) {
  if (!edge || typeof edge !== 'object') return false;
  return edge.stopAfter === true
    || edge.stopAfter === 1
    || edge.stopAfter === '1'
    || edge.stop === true
    || edge.stop === 1
    || edge.stop === '1';
}

function buildFlowExecutionState(nodes = [], edges = []) {
  const outgoingEdges = new Map();
  nodes.forEach((node) => outgoingEdges.set(node.id, []));
  edges.forEach((edge) => {
    if (!outgoingEdges.has(edge?.from)) return;
    outgoingEdges.get(edge.from).push(edge);
  });

  const triggerIds = nodes
    .filter((node) => String(node?.type || '').startsWith('trigger_'))
    .map((node) => node.id);

  const rawReachable = new Set();
  const rawStack = [...triggerIds];
  while (rawStack.length) {
    const current = rawStack.pop();
    if (!current || rawReachable.has(current)) continue;
    rawReachable.add(current);
    (outgoingEdges.get(current) || []).forEach((edge) => {
      if (edge?.to && !rawReachable.has(edge.to)) rawStack.push(edge.to);
    });
  }

  const executableReachable = new Set(triggerIds);
  const expandable = new Set(triggerIds);
  const expanded = new Set();
  const execStack = [...triggerIds];
  while (execStack.length) {
    const current = execStack.pop();
    if (!current || expanded.has(current)) continue;
    expanded.add(current);
    const currentOutgoing = outgoingEdges.get(current) || [];
    currentOutgoing.forEach((edge) => {
      if (isStoppedFlowEdge(edge)) return;
      if (!edge?.to) return;
      executableReachable.add(edge.to);
      if (expandable.has(edge.to)) return;
      expandable.add(edge.to);
      execStack.push(edge.to);
    });
  }

  return {
    rawReachable,
    executableReachable,
    expandable,
    outgoingEdges,
  };
}

function validateAutomationDefinition(definition) {
  const normalized = normalizeFlowDefinition(definition);
  const nodes = normalized.nodes;
  const edges = normalized.edges;
  const errors = [];
  if (!nodes.length) return ['Add at least one node before activating the flow.'];

  // Bounds: flow definitions are re-parsed + re-graphed by every session on
  // the automation hot path (cache TTL), so a multi-MB / thousand-node flow
  // multiplies its cost across the whole fleet.
  const MAX_FLOW_NODES = 100;
  const MAX_FLOW_EDGES = 200;
  if (nodes.length > MAX_FLOW_NODES) errors.push(`Flows are limited to ${MAX_FLOW_NODES} nodes (found ${nodes.length}).`);
  if (edges.length > MAX_FLOW_EDGES) errors.push(`Flows are limited to ${MAX_FLOW_EDGES} links (found ${edges.length}).`);
  try {
    const definitionSize = JSON.stringify(normalized).length;
    if (definitionSize > 512 * 1024) errors.push('Flow definition exceeds the 512KB limit.');
  } catch {}

  const nodeById = new Map();
  const seenNodeIds = new Set();
  nodes.forEach((node) => {
    if (!node?.id || !node?.type) {
      errors.push('Every node needs an id and type.');
      return;
    }
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(String(node.id))) {
      errors.push(`${node?.data?.label || node.type || 'Node'} has an invalid node id. Use letters, numbers, and underscores, starting with a letter.`);
    }
    if (seenNodeIds.has(node.id)) errors.push(`Duplicate node id: ${node.id}`);
    seenNodeIds.add(node.id);
    nodeById.set(node.id, node);
  });

  const incoming = new Map();
  const incomingEdges = new Map();
  const outgoing = new Map();
  nodes.forEach((node) => {
    incoming.set(node.id, []);
    incomingEdges.set(node.id, []);
    outgoing.set(node.id, []);
  });
  edges.forEach((edge) => {
    if (!nodeById.has(edge?.from) || !nodeById.has(edge?.to)) {
      errors.push('Remove links that point to deleted nodes.');
      return;
    }
    outgoing.get(edge.from).push(edge.to);
    incoming.get(edge.to).push(edge.from);
    incomingEdges.get(edge.to).push(edge);
  });

  const triggerNodes = nodes.filter((node) => String(node.type || '').startsWith('trigger_'));
  const actionNodes = nodes.filter((node) => String(node.type || '').startsWith('action_'));
  if (!triggerNodes.length) errors.push('Add at least one trigger node.');
  if (!actionNodes.length) errors.push('Add at least one action node.');
  const graphState = buildFlowExecutionState(nodes, edges);
  const reachable = graphState.executableReachable;
  const rawReachable = graphState.rawReachable;
  const expandable = graphState.expandable;

  const upstreamFields = new Map(nodes.map((node) => [node.id, new Set()]));
  const outFields = new Map(nodes.map((node) => [node.id, new Set(String(node.type || '').startsWith('trigger_') ? flowNodeFields(node.type, node.data) : [])]));
  const edgeOutputFields = new WeakMap();
  const getEdgeOutputFields = (edge) => {
    if (!edge || typeof edge !== 'object') return [];
    if (!edgeOutputFields.has(edge)) edgeOutputFields.set(edge, flowEdgeMapOutputFields(edge.fieldMap));
    return edgeOutputFields.get(edge);
  };
  let changed = true;
  while (changed) {
    changed = false;
    for (const node of nodes) {
      const before = new Set(upstreamFields.get(node.id) || []);
      (incomingEdges.get(node.id) || []).forEach((edge) => {
        const sourceId = edge.from;
        if (!expandable.has(sourceId)) return;
        (outFields.get(sourceId) || new Set()).forEach((field) => before.add(field));
        getEdgeOutputFields(edge).forEach((field) => before.add(field));
      });
      const previousIncomingSize = (upstreamFields.get(node.id) || new Set()).size;
      if (before.size !== previousIncomingSize) {
        upstreamFields.set(node.id, before);
        changed = true;
      }
      const nextOut = new Set(before);
      flowNodeFields(String(node.type || ''), node.data).forEach((field) => nextOut.add(field));
      const previousOut = outFields.get(node.id) || new Set();
      if (nextOut.size !== previousOut.size) {
        outFields.set(node.id, nextOut);
        changed = true;
      }
    }
  }

  nodes.forEach((node) => {
    const type = String(node.type || '');
    const label = String(node?.data?.label || node.type || 'Node');
    const isStoppedDescendant = rawReachable.has(node.id) && !reachable.has(node.id);
    const isStopTerminalNode = rawReachable.has(node.id) && reachable.has(node.id) && !expandable.has(node.id);
    if (isStoppedDescendant) return;
    const incomingNodes = incoming.get(node.id) || [];
    const outgoingNodes = outgoing.get(node.id) || [];
    const available = upstreamFields.get(node.id) || new Set();
    const data = node?.data || {};
    if (type === 'trigger_event' && !hasFlowValue(data, available, 'eventType', 'value')) {
      errors.push(`${label} needs an event selection.`);
    }

    if (!rawReachable.has(node.id)) {
      errors.push(`${label} is not connected to any trigger path.`);
    }
    if (type.startsWith('trigger_') && !outgoingNodes.length) {
      errors.push(`${label} needs at least one outgoing link.`);
    }
    if (!type.startsWith('trigger_') && !incomingNodes.length) {
      errors.push(`${label} needs an incoming link.`);
    }
    if (type.startsWith('condition_') && !outgoingNodes.length && !isStopTerminalNode) {
      errors.push(`${label} needs an outgoing link.`);
    }

    if (type === 'condition_logic') {
      const mode = String(data.logicMode || '').trim();
      const normalizedMode = mode.toLowerCase();
      if (!mode) {
        errors.push(`${label} needs a logic mode.`);
      }
      if (['advanced', 'blocks'].includes(normalizedMode) && !hasFlowValue(data, available, 'logicBlocks')) {
        errors.push(`${label} needs logic blocks.`);
      }
      if (['equal', 'not_equal', 'contains', 'text_contains', 'regex'].includes(normalizedMode)) {
        if (!hasFlowValue(data, available, 'source', 'path', 'text')) {
          errors.push(`${label} needs source.`);
        }
        if (!hasFlowValue(data, available, 'match', 'expectedType', 'value')) {
          errors.push(`${label} needs match.`);
        }
      }
      if (['exists', 'not_exists', 'json_found', 'json_missing'].includes(normalizedMode)
        && !hasFlowValue(data, available, 'source', 'path', 'value')) {
        errors.push(`${label} needs source.`);
      }
    }
    if (type === 'condition_text_contains' && !hasFlowValue(data, available, 'value')) {
      errors.push(`${label} needs text to search for.`);
    }
    if (type === 'condition_regex' && !hasFlowValue(data, available, 'value')) {
      errors.push(`${label} needs a regex pattern.`);
    }
    if (type === 'condition_sender_match' && !hasFlowValue(data, available, 'value')) {
      errors.push(`${label} needs a sender JID or phone to match.`);
    }
    if ((type === 'condition_group_check' || type === 'condition_direct_message') && !hasFlowValue(data, available, 'chatId')) {
      errors.push(`${label} needs chatId.`);
    }
    if ((type === 'condition_json_found' || type === 'condition_json_missing') && !hasFlowValue(data, available, 'path')) {
      errors.push(`${label} needs a JSON path.`);
    }
    if (type === 'condition_ai_type' && !hasFlowValue(data, available, 'expectedType', 'value')) {
      errors.push(`${label} needs an expected AI type.`);
    }
    if (type === 'condition_once' && !hasFlowValue(data, available, 'key', 'value')) {
      errors.push(`${label} needs a once key.`);
    }

    if ((type === 'action_send_message' || type === 'action_ai_reply') && !hasFlowValue(data, available, 'message', 'text', 'value')) {
      errors.push(`${label} needs message content or upstream text.`);
    }
    const aiDryRun = automationTruthy(data.aiDryRun || data.dryRun || data.previewOnly || data.tryAi);
    const supportsAiDryRun = ['action_ai_generate', 'action_ai', 'action_ai_module'].includes(type);
    if (['action_ai_generate', 'action_ai', 'action_ai_module', 'action_ai_reply', 'action_ai_classify'].includes(type) && !(supportsAiDryRun && aiDryRun) && !hasFlowValue(data, available, 'apiKey', 'openAiApiKey', 'aiApiKey')) {
      errors.push(`${label} needs an AI API key.`);
    }
    if (type === 'action_send' || type === 'action_send_content') {
      const mode = String(data.contentType || '').trim();
      if (!mode) {
        errors.push(`${label} needs a content type.`);
      }
      if (mode === 'text' && !hasFlowValue(data, available, 'message', 'text', 'value')) {
        errors.push(`${label} needs message content or upstream text.`);
      }
      if (['image', 'video', 'audio', 'document'].includes(mode) && !hasFlowValue(data, available, 'url', 'value')) {
        errors.push(`${label} needs a media URL.`);
      }
      if (mode === 'location') {
        const hasCoordinates = hasFlowValue(data, available, 'coordinates', 'value');
        const hasLatLng = hasFlowValue(data, available, 'latitude') && hasFlowValue(data, available, 'longitude');
        if (!hasCoordinates && !hasLatLng) errors.push(`${label} needs coordinates.`);
      }
      if (mode === 'contact' && !hasFlowValue(data, available, 'contactId', 'contactName', 'phone', 'sender', 'value')) {
        errors.push(`${label} needs contact data.`);
      }
      if (mode === 'poll' && (!hasFlowValue(data, available, 'question', 'value') || !hasFlowValue(data, available, 'options'))) {
        errors.push(`${label} needs a question and options.`);
      }
    }
    if (type === 'action_http' && !hasFlowValue(data, available, 'url', 'value')) {
      errors.push(`${label} needs a URL.`);
    }
    if (type === 'action_contact_lookup' && !hasFlowValue(data, available, 'sender', 'participant', 'contactId', 'phone', 'value')) {
      errors.push(`${label} needs a contact JID or phone.`);
    }
    if (type === 'action_db') {
      if (!hasFlowValue(data, available, 'operation', 'sqlOperation', 'dbActions', 'value')) errors.push(`${label} needs a SQL operation.`);
      if (!hasFlowValue(data, available, 'table', 'dbActions')) errors.push(`${label} needs a table.`);
      const operation = String(data.operation || data.sqlOperation || '').trim().toLowerCase();
      if (['insert', 'upsert', 'update'].includes(operation) && !hasFlowValue(data, available, 'valuesJson', 'values', 'dbActions')) errors.push(`${label} needs valuesJson.`);
      if (['update', 'delete', 'select'].includes(operation) && !hasFlowValue(data, available, 'whereJson', 'dbActions')) errors.push(`${label} needs whereJson.`);
      if (operation === 'upsert' && !hasFlowValue(data, available, 'conflictFields', 'dbActions')) errors.push(`${label} needs conflictFields.`);
    }
    if (type === 'action_send_media') {
      if (!hasFlowValue(data, available, 'chatId')) errors.push(`${label} needs a target chat.`);
      if (!hasFlowValue(data, available, 'mediaKind')) errors.push(`${label} needs a media type.`);
      if (!hasFlowValue(data, available, 'url', 'value')) errors.push(`${label} needs a media URL.`);
    }
    if (type === 'action_ai_generate' || type === 'action_ai') {
      const hasStructuredAiModule = ['task', 'schema', 'memory', 'transform', 'aiTools', 'tools', 'mode', 'aiMode', 'text', 'value']
        .some((field) => hasFlowValue(data, available, field));
      if (!hasFlowValue(data, available, 'prompt') && !hasStructuredAiModule) errors.push(`${label} needs a prompt or AI module task/schema.`);
    }
    if (type === 'action_ai_module') {
      if (!hasFlowValue(data, available, 'task', 'schema', 'context', 'memory', 'transform', 'prompt', 'text', 'value')) {
        errors.push(`${label} needs a task, schema, context, memory, transform, prompt, or upstream text.`);
      }
    }
    if (['action_ai_generate', 'action_ai', 'action_ai_module', 'action_ai_reply', 'action_ai_classify'].includes(type) && !(supportsAiDryRun && aiDryRun) && automationAiProvider(data) === 'cloudflare' && !hasFlowValue(data, available, 'accountId', 'cloudflareAccountId')) {
      errors.push(`${label} needs Cloudflare Account ID.`);
    }
    if (type === 'action_ai_reply' && !hasFlowValue(data, available, 'prompt')) {
      errors.push(`${label} needs a prompt.`);
    }
    if (type === 'action_ai_classify' && !hasFlowValue(data, available, 'text', 'message', 'value')) {
      errors.push(`${label} needs text or upstream message content.`);
    }
    if (type === 'action_chat' && !hasFlowValue(data, available, 'chatAction')) {
      errors.push(`${label} needs a chat action.`);
    }
    if (type === 'action_chat') {
      compactRequiredFieldsForNode(type, data).forEach((field) => {
        if (field !== 'chatAction' && !hasFlowValue(data, available, field, 'value')) {
          errors.push(`${label} needs ${field}.`);
        }
      });
    }
    if (type === 'action_presence') {
      if (!hasFlowValue(data, available, 'chatId')) errors.push(`${label} needs chatId.`);
      if (!hasFlowValue(data, available, 'presenceAction', 'value')) errors.push(`${label} needs a presence action.`);
    }
    if (type === 'action_group' && !hasFlowValue(data, available, 'groupAction')) {
      errors.push(`${label} needs a group action.`);
    }
    if (type === 'action_group') {
      compactRequiredFieldsForNode(type, data).forEach((field) => {
        if (field !== 'groupAction' && !hasFlowValue(data, available, field, 'value')) {
          errors.push(`${label} needs ${field}.`);
        }
      });
    }
    if (type === 'action_profile' && !hasFlowValue(data, available, 'profileAction')) {
      errors.push(`${label} needs a profile/status action.`);
    }
    if (type === 'action_profile') {
      compactRequiredFieldsForNode(type, data).forEach((field) => {
        if (field !== 'profileAction' && !hasFlowValue(data, available, field, 'value')) {
          errors.push(`${label} needs ${field}.`);
        }
      });
    }
    if (['action_send_image', 'action_send_video', 'action_send_audio', 'action_send_document', 'action_call_api', 'action_call_webhook'].includes(type) && !hasFlowValue(data, available, 'url', 'value')) {
      errors.push(`${label} needs a URL.`);
    }
    if (type === 'action_forward_to_chat' && !hasFlowValue(data, available, 'targetChatId', 'value')) {
      errors.push(`${label} needs a target chat.`);
    }
    if (type === 'action_send_location') {
      const hasValue = hasFlowValue(data, available, 'value');
      const hasCoordinates = hasFlowValue(data, available, 'coordinates');
      const hasLatLng = hasFlowValue(data, available, 'latitude') && hasFlowValue(data, available, 'longitude');
      if (!hasValue && !hasCoordinates && !hasLatLng) errors.push(`${label} needs coordinates.`);
    }
    if (type === 'action_send_poll' && (!hasFlowValue(data, available, 'question', 'value') || !hasFlowValue(data, available, 'options'))) {
      errors.push(`${label} needs a question and options.`);
    }
    if (type === 'action_add_label' && !hasFlowValue(data, available, 'label', 'value')) {
      errors.push(`${label} needs a label.`);
    }
    if (type === 'action_send_contact' && !hasFlowValue(data, available, 'contactId', 'contactName', 'phone', 'sender', 'value')) {
      errors.push(`${label} needs contact data.`);
    }
    if (type === 'action_react_to_message' && (!hasFlowValue(data, available, 'messageId') || !hasFlowValue(data, available, 'chatId'))) {
      errors.push(`${label} needs chatId and messageId.`);
    }
    if (['action_archive_chat', 'action_mute_chat', 'action_pin_chat', 'action_set_disappearing'].includes(type) && !hasFlowValue(data, available, 'chatId')) {
      errors.push(`${label} needs chatId.`);
    }
    if (type === 'action_block_contact' && !hasFlowValue(data, available, 'chatId', 'sender', 'value')) {
      errors.push(`${label} needs a target contact.`);
    }
    if (type === 'action_update_my_status' && !hasFlowValue(data, available, 'status', 'value')) {
      errors.push(`${label} needs a status value.`);
    }
    if (type === 'action_update_profile_name' && !hasFlowValue(data, available, 'name', 'value')) {
      errors.push(`${label} needs a name.`);
    }
    if (type === 'action_send_text_status' && !hasFlowValue(data, available, 'text', 'value')) {
      errors.push(`${label} needs text.`);
    }
    if (['action_group_add_participants', 'action_group_remove_participants', 'action_group_promote_participants', 'action_group_demote_participants', 'action_remove_from_group', 'action_approve_join_request'].includes(type)) {
      if (!hasFlowValue(data, available, 'chatId')) errors.push(`${label} needs chatId.`);
      if (!hasFlowValue(data, available, 'participant', 'value')) errors.push(`${label} needs a participant.`);
    }
    if (type === 'action_group_update_subject' && (!hasFlowValue(data, available, 'chatId') || !hasFlowValue(data, available, 'subject', 'value'))) {
      errors.push(`${label} needs chatId and subject.`);
    }
    if (type === 'action_group_update_description' && (!hasFlowValue(data, available, 'chatId') || !hasFlowValue(data, available, 'description', 'value'))) {
      errors.push(`${label} needs chatId and description.`);
    }
    if (type === 'action_group_update_settings' && (!hasFlowValue(data, available, 'chatId') || !hasFlowValue(data, available, 'setting', 'value'))) {
      errors.push(`${label} needs chatId and a setting.`);
    }
  });

  return [...new Set(errors)];
}

function normalizeAutomationFlowSessionId(row = {}, fallbackSessionId = '', targetSessionId = '') {
  const preferredTargetSessionId = String(targetSessionId || '').trim();
  if (preferredTargetSessionId) return preferredTargetSessionId;
  return String(row.sessionId || row.session_id || row.sourceSessionId || row.source_session_id || fallbackSessionId || '').trim();
}

function automationFlowPayload(row = {}, fallbackSessionId = '', options = {}) {
  const sessionId = normalizeAutomationFlowSessionId(row, fallbackSessionId, options.targetSessionId);
  const sourceSessionId = String(row.sourceSessionId || row.source_session_id || row.sessionId || row.session_id || fallbackSessionId || '').trim();
  const payload = {
    name: String(row.name || '').trim(),
    enabled: row.enabled === true || row.enabled === 1 || row.enabled === '1',
    definition: normalizeFlowDefinition(row.definition),
  };
  if (options.includeSessionId !== false) payload.sessionId = sessionId;
  if (sourceSessionId) payload.sourceSessionId = sourceSessionId;
  return payload;
}

function parseAutomationFlowDefinitionJson(rawDefinition) {
  try {
    return JSON.parse(rawDefinition || '{}');
  } catch {
    return { nodes: [], edges: [] };
  }
}

function automationFlowRevision(row = {}, normalizedDefinition = null) {
  const definition = normalizedDefinition || normalizeFlowDefinition(
    typeof row.definition === 'string'
      ? parseAutomationFlowDefinitionJson(row.definition)
      : row.definition
  );
  const payload = JSON.stringify({
    name: String(row.name || '').trim(),
    enabled: row.enabled === true || row.enabled === 1 || row.enabled === '1',
    definition,
  });
  return crypto.createHash('sha1').update(payload).digest('hex');
}

function hydrateAutomationFlowRow(db, row = null) {
  if (!row) return null;
  const parsedDefinition = parseAutomationFlowDefinitionJson(row.definition);
  const normalizedDefinition = normalizeFlowDefinition(parsedDefinition);
  const normalizedJson = JSON.stringify(normalizedDefinition);
  if (db && row.id != null && normalizedJson !== String(row.definition || '')) {
    try {
      db.prepare('UPDATE automation_flows SET definition = ? WHERE id = ?').run(normalizedJson, row.id);
    } catch {}
  }
  return {
    ...row,
    definition: normalizedDefinition,
    revision: automationFlowRevision(row, normalizedDefinition),
  };
}

function nextAutomationFlowOrder(db, sessionId) {
  const row = db.prepare('SELECT COALESCE(MAX(sort_order), 0) AS max_order FROM automation_flows WHERE session_id = ?').get(sessionId);
  return Number(row?.max_order || 0) + 1;
}

function insertAutomationFlow(db, payload) {
  return db.prepare(
    'INSERT INTO automation_flows (session_id, name, enabled, definition, sort_order) VALUES (?,?,?,?,?)'
  ).run(payload.sessionId, payload.name, payload.enabled ? 1 : 0, JSON.stringify(normalizeFlowDefinition(payload.definition)), nextAutomationFlowOrder(db, payload.sessionId));
}

function automationSessionExists(db, sessionId) {
  const normalized = String(sessionId || '').trim();
  if (!normalized) return false;
  try {
    return !!db.prepare('SELECT 1 FROM sessions WHERE session_id = ?').get(normalized);
  } catch {
    return false;
  }
}

automationRouter.get('/automation/export', Auth.api, (req, res) => {
  const db = getDbOrFail(res);
  if (!db) return;
  const sessionId = String(req.query.sessionId || '').trim();
  try {
    let flowRows = [];
    if (sessionId) {
      if (!hasSessionAccess(db, req.authUser, sessionId)) return jsonError(res, 403, 'Session access denied');
      flowRows = db.prepare('SELECT * FROM automation_flows WHERE session_id = ? ORDER BY sort_order ASC, id ASC').all(sessionId);
    } else if (isAdmin(req.authUser)) {
      flowRows = db.prepare('SELECT * FROM automation_flows ORDER BY session_id ASC, sort_order ASC, id ASC').all();
    } else {
      // Workspace flows export for every automation user; device flows follow permissions.
      const sessionIds = getAccessibleSessionIds(db, req.authUser);
      const scoped = sessionIds.length ? buildInClause('session_id', sessionIds) : null;
      flowRows = db.prepare(
        scoped
          ? `SELECT * FROM automation_flows WHERE session_id = '' OR 1 = 1${scoped.clause} ORDER BY session_id ASC, sort_order ASC, id ASC`
          : "SELECT * FROM automation_flows WHERE session_id = '' ORDER BY session_id ASC, sort_order ASC, id ASC"
      ).all(...(scoped ? scoped.params : []));
    }
    const data = {
      version: 1,
      exportedAt: new Date().toISOString(),
      flows: flowRows.map((row) => automationFlowPayload(hydrateAutomationFlowRow(db, row), row.session_id, { includeSessionId: false })),
    };
    res.json({ success: true, data });
  } catch (error) {
    jsonError(res, 500, error.message);
  }
});

automationRouter.post('/automation/import', Auth.api, (req, res) => {
  const db = getDbOrFail(res);
  const logsDb = getLogsDbOrFail(res);
  if (!db || !logsDb) return;
  const body = req.body || {};
  const payload = body.data && typeof body.data === 'object' ? body.data : body;
  const targetSessionId = String(body.sessionId || payload.sessionId || '').trim();
  const fallbackSessionId = targetSessionId;
  const mode = String(body.mode || payload.mode || '').trim().toLowerCase();
  const flows = Array.isArray(payload.flows) ? payload.flows : [];
  if (!flows.length) return jsonError(res, 400, 'No flows found in import payload');

  try {
    const normalizedFlows = flows.map((row) => automationFlowPayload(row, fallbackSessionId, { targetSessionId }));
    // '' = workspace scope (session-irrespective); a real device id follows permissions.
    const sessionIds = [...new Set(normalizedFlows.map((item) => String(item.sessionId ?? '').trim()).filter((sid) => sid !== WORKSPACE_SESSION_ID))];
    for (const sid of sessionIds) {
      if (!hasSessionAccess(db, req.authUser, sid)) return jsonError(res, 403, `Session access denied: ${sid}`);
    }
    for (const flow of normalizedFlows) {
      if (flow.name == null || !String(flow.name).trim()) return jsonError(res, 400, 'Each flow needs a name');
      flow.sessionId = String(flow.sessionId ?? '').trim();
      const errors = flow.enabled ? [...validateAutomationDefinition(flow.definition), ...validateAutomationAiSettings(db, flow.definition)] : [];
      if (errors.length) return res.status(400).json({ success: false, message: `Flow "${flow.name}" is incomplete`, errors });
    }

    const tx = db.transaction(() => {
      if (mode === 'replace') {
        for (const sid of [...sessionIds, WORKSPACE_SESSION_ID]) {
          deleteAutomationFlowsBySession({ db, logsDb, sessionId: sid });
        }
      }
      normalizedFlows.forEach((flow) => insertAutomationFlow(db, flow));
    });
    tx();
    [...sessionIds, WORKSPACE_SESSION_ID].forEach((sid) => invalidateAutomationRuntimeFlowCache(sid));
    res.json({ success: true, message: 'Automation imported', data: { flows: normalizedFlows.length } });
  } catch (error) {
    jsonError(res, 500, error.message);
  }
});

automationRouter.get('/automation/flows', Auth.api, (req, res) => {
  const db = getDbOrFail(res);
  if (!db) return;

  try {
    const requestedSessionId = String(req.query.sessionId || req.query.session || '').trim();
    let rows = [];
    if (requestedSessionId) {
      if (!hasSessionAccess(db, req.authUser, requestedSessionId)) return jsonError(res, 403, 'Session access denied');
      rows = db.prepare('SELECT * FROM automation_flows WHERE session_id = ? ORDER BY sort_order ASC, id ASC').all(requestedSessionId);
    } else if (isAdmin(req.authUser)) {
      rows = db.prepare(`
        SELECT f.*
        FROM automation_flows f
        WHERE f.session_id = '' OR EXISTS (SELECT 1 FROM sessions s WHERE s.session_id = f.session_id)
        ORDER BY f.session_id ASC, f.sort_order ASC, f.id ASC
      `).all();
    } else {
      // Workspace flows are visible to every automation-feature user; device
      // flows follow session permissions.
      const sessionIds = getAccessibleSessionIds(db, req.authUser);
      const scoped = sessionIds.length ? buildInClause('session_id', sessionIds) : null;
      rows = db.prepare(
        scoped
          ? `SELECT * FROM automation_flows WHERE session_id = '' OR 1 = 1${scoped.clause} ORDER BY session_id ASC, sort_order ASC, id ASC`
          : "SELECT * FROM automation_flows WHERE session_id = '' ORDER BY session_id ASC, sort_order ASC, id ASC"
      ).all(...(scoped ? scoped.params : []));
    }
    const data = (rows || []).map((row) => hydrateAutomationFlowRow(db, row));
    res.json({ success: true, data });
  } catch (error) {
    jsonError(res, 500, error.message);
  }
});

automationRouter.get('/automation/nodes', Auth.api, (req, res) => {
  res.json({ success: true, data: automationNodeCatalog() });
});

/* Single flow (definition + revision) — used by the console for duplication
   and scope-aware deep links. Workspace flows are readable by every
   automation-feature user. */
automationRouter.get('/automation/flows/:id', Auth.api, (req, res) => {
  const db = getDbOrFail(res);
  if (!db) return;
  const flow = hydrateAutomationFlowRow(db, db.prepare('SELECT * FROM automation_flows WHERE id = ?').get(req.params.id));
  if (!flow) return jsonError(res, 404, 'Flow not found');
  if (!hasFlowAccess(db, req.authUser, flow.session_id)) {
    return jsonError(res, 403, 'Session access denied');
  }
  res.json({ success: true, data: flow });
});

automationRouter.post('/automation/flows', Auth.api, (req, res) => {
  const db = getDbOrFail(res);
  if (!db) return;

  const { sessionId, name, enabled, definition } = req.body || {};
  const scopeSessionId = String(sessionId || '').trim(); // '' = workspace flow
  if (name == null || !String(name).trim()) return jsonError(res, 400, 'name required');
  if (!hasFlowAccess(db, req.authUser, scopeSessionId)) {
    return jsonError(res, 403, 'Session access denied');
  }

  const normalizedDefinition = normalizeFlowDefinition(definition);
  const nextEnabled = enabled === true;
  const validationErrors = nextEnabled ? [...validateAutomationDefinition(normalizedDefinition), ...validateAutomationAiSettings(db, normalizedDefinition)] : [];
  if (validationErrors.length) {
    return res.status(400).json({ success: false, message: 'Flow is incomplete', errors: validationErrors });
  }
  const definitionJson = JSON.stringify(normalizedDefinition);

  try {
    const result = db.prepare(
      'INSERT INTO automation_flows (session_id, name, enabled, definition, sort_order) VALUES (?,?,?,?,?)'
    ).run(scopeSessionId, String(name).trim(), nextEnabled ? 1 : 0, definitionJson, nextAutomationFlowOrder(db, scopeSessionId));
    invalidateAutomationRuntimeFlowCache(scopeSessionId);
    res.json({ success: true, message: 'Flow created', data: { id: result.lastInsertRowid } });
  } catch (error) {
    jsonError(res, 500, error.message);
  }
});

automationRouter.put('/automation/flows/reorder', Auth.api, (req, res) => {
  const db = getDbOrFail(res);
  if (!db) return;

  const sessionId = String(req.body?.sessionId || '').trim(); // '' = workspace
  const ids = Array.isArray(req.body?.ids) ? req.body.ids.map((id) => Number(id)).filter((id) => Number.isFinite(id) && id > 0) : [];
  if (!ids.length) return jsonError(res, 400, 'ids required');
  if (!hasFlowAccess(db, req.authUser, sessionId)) return jsonError(res, 403, 'Session access denied');

  const placeholders = ids.map(() => '?').join(',');
  const rows = db.prepare(`SELECT id, session_id FROM automation_flows WHERE id IN (${placeholders})`).all(...ids);
  if (rows.length !== ids.length || rows.some((row) => row.session_id !== sessionId)) {
    return jsonError(res, 400, 'Flow order can only include flows from the selected session');
  }

  try {
    const update = db.prepare('UPDATE automation_flows SET sort_order = ? WHERE id = ? AND session_id = ?');
    const tx = db.transaction(() => {
      ids.forEach((id, index) => update.run(index + 1, id, sessionId));
    });
    tx();
    invalidateAutomationRuntimeFlowCache(sessionId);
    res.json({ success: true, message: 'Flow order updated' });
  } catch (error) {
    jsonError(res, 500, error.message);
  }
});

automationRouter.put('/automation/flows/:id', Auth.api, (req, res) => {
  const db = getDbOrFail(res);
  if (!db) return;

  const flow = hydrateAutomationFlowRow(db, db.prepare('SELECT * FROM automation_flows WHERE id = ?').get(req.params.id));
  if (!flow) return jsonError(res, 404, 'Flow not found');
  if (!hasFlowAccess(db, req.authUser, flow.session_id)) {
    return jsonError(res, 403, 'Session access denied');
  }

  const { name, enabled, definition } = req.body || {};
  const requestRevision = String(req.body?.revision || req.body?.baseRevision || req.body?.flowRevision || '').trim();
  if (!requestRevision || requestRevision !== flow.revision) {
    return res.status(409).json({
      success: false,
      message: 'Flow changed in another tab. Reload automation builder before saving.',
      data: {
        id: flow.id,
        revision: flow.revision,
      },
    });
  }
  const normalizedDefinition = normalizeFlowDefinition(definition);
  const nextEnabled = enabled == null ? !!flow.enabled : !!enabled;
  const validationErrors = nextEnabled ? [...validateAutomationDefinition(normalizedDefinition), ...validateAutomationAiSettings(db, normalizedDefinition)] : [];
  if (validationErrors.length) {
    return res.status(400).json({ success: false, message: 'Flow is incomplete', errors: validationErrors });
  }
  const definitionJson = JSON.stringify(normalizedDefinition);

  try {
    db.prepare('UPDATE automation_flows SET name = COALESCE(?, name), enabled = ?, definition = ? WHERE id = ?')
      .run(name || null, nextEnabled ? 1 : 0, definitionJson, req.params.id);
    invalidateAutomationRuntimeFlowCache(flow.session_id);
    const updatedFlow = hydrateAutomationFlowRow(db, db.prepare('SELECT * FROM automation_flows WHERE id = ?').get(req.params.id));
    res.json({ success: true, message: 'Flow updated', data: updatedFlow });
  } catch (error) {
    jsonError(res, 500, error.message);
  }
});

automationRouter.delete('/automation/flows/:id', Auth.api, (req, res) => {
  const db = getDbOrFail(res);
  const logsDb = getLogsDbOrFail(res);
  if (!db || !logsDb) return;

  const flow = db.prepare('SELECT id, session_id FROM automation_flows WHERE id = ?').get(req.params.id);
  if (!flow) return jsonError(res, 404, 'Flow not found');
  const orphanAdminCleanup = isAdmin(req.authUser) && !automationSessionExists(db, flow.session_id);
  if (!orphanAdminCleanup && !hasFlowAccess(db, req.authUser, flow.session_id)) {
    return jsonError(res, 403, 'Session access denied');
  }

  try {
    deleteAutomationFlowRelatedData({ db, logsDb, flowIds: [flow.id] });
    db.prepare('DELETE FROM automation_flows WHERE id = ?').run(req.params.id);
    invalidateAutomationRuntimeFlowCache(flow.session_id);
    res.json({ success: true, message: 'Flow deleted' });
  } catch (error) {
    jsonError(res, 500, error.message);
  }
});

automationRouter.get('/automation/flows/:id/logs', Auth.api, (req, res) => {
  const db = getDbOrFail(res);
  const logsDb = getLogsDbOrFail(res);
  if (!db || !logsDb) return;

  const flow = db.prepare('SELECT id, session_id FROM automation_flows WHERE id = ?').get(req.params.id);
  if (!flow) return jsonError(res, 404, 'Flow not found');
  if (!hasFlowAccess(db, req.authUser, flow.session_id)) {
    return jsonError(res, 403, 'Session access denied');
  }
  const limit = Math.min(Math.max(parseInt(req.query.limit || String(AUTOMATION_RUN_LOG_MAX), 10) || AUTOMATION_RUN_LOG_MAX, 1), AUTOMATION_RUN_LOG_MAX);
  try {
    pruneAutomationRunLogsForFlow(logsDb, flow.id);
    const rows = logsDb.prepare(`
      SELECT id, flow_id, session_id, flow_name, trigger_type, source, status, matched, chat_id, sender, summary, created_at
      FROM automation_run_logs
      WHERE flow_id = ?
      ORDER BY id DESC
      LIMIT ?
    `).all(flow.id, limit);
    res.json({ success: true, data: rows.map((row) => hydrateAutomationRunLogRow(row)) });
  } catch (error) {
    jsonError(res, 500, error.message);
  }
});

automationRouter.delete('/automation/flows/:id/logs', Auth.api, (req, res) => {
  const db = getDbOrFail(res);
  const logsDb = getLogsDbOrFail(res);
  if (!db || !logsDb) return;

  const flow = db.prepare('SELECT id, session_id FROM automation_flows WHERE id = ?').get(req.params.id);
  if (!flow) return jsonError(res, 404, 'Flow not found');
  if (!hasFlowAccess(db, req.authUser, flow.session_id)) {
    return jsonError(res, 403, 'Session access denied');
  }

  try {
    logsDb.prepare('DELETE FROM automation_run_logs WHERE flow_id = ?').run(flow.id);
    logsDb.prepare('DELETE FROM automation_logs WHERE rule_id = ?').run(-Math.abs(Number(flow.id) || 0));
    res.json({ success: true, message: 'Flow logs cleared' });
  } catch (error) {
    jsonError(res, 500, error.message);
  }
});

automationRouter.delete('/automation/flows/:id/logs/:logId', Auth.api, (req, res) => {
  const db = getDbOrFail(res);
  const logsDb = getLogsDbOrFail(res);
  if (!db || !logsDb) return;

  const flow = db.prepare('SELECT id, session_id FROM automation_flows WHERE id = ?').get(req.params.id);
  if (!flow) return jsonError(res, 404, 'Flow not found');
  if (!hasFlowAccess(db, req.authUser, flow.session_id)) {
    return jsonError(res, 403, 'Session access denied');
  }

  try {
    const result = logsDb.prepare('DELETE FROM automation_run_logs WHERE flow_id = ? AND id = ?').run(flow.id, req.params.logId);
    if (!result.changes) return jsonError(res, 404, 'Automation log not found');
    res.json({ success: true, message: 'Run log deleted', data: { deleted: result.changes } });
  } catch (error) {
    jsonError(res, 500, error.message);
  }
});

automationRouter.get('/automation/flows/:id/contexts', Auth.api, (req, res) => {
  const db = getDbOrFail(res);
  if (!db) return;

  const flow = db.prepare('SELECT id, session_id FROM automation_flows WHERE id = ?').get(req.params.id);
  if (!flow) return jsonError(res, 404, 'Flow not found');
  if (!hasFlowAccess(db, req.authUser, flow.session_id)) {
    return jsonError(res, 403, 'Session access denied');
  }

  try {
    const now = Date.now();
    db.prepare('DELETE FROM automation_pending_context WHERE expires_at IS NOT NULL AND expires_at < ?').run(now);
    const rows = db.prepare(`
      SELECT session_id, flow_id, chat_id, sender_key, context_key, payload, updated_at, expires_at
      FROM automation_pending_context
      WHERE flow_id = ? AND session_id = ?
      ORDER BY updated_at DESC
    `).all(flow.id, flow.session_id);
    const data = rows.map((row) => ({
      session_id: row.session_id,
      flow_id: row.flow_id,
      chat_id: row.chat_id,
      sender_key: row.sender_key,
      context_key: row.context_key,
      updated_at: row.updated_at,
      expires_at: row.expires_at,
      payload: parseAutomationLogJson(row.payload, {}),
    }));
    res.json({ success: true, data });
  } catch (error) {
    jsonError(res, 500, error.message);
  }
});

automationRouter.delete('/automation/flows/:id/contexts', Auth.api, (req, res) => {
  const db = getDbOrFail(res);
  if (!db) return;

  const flow = db.prepare('SELECT id, session_id FROM automation_flows WHERE id = ?').get(req.params.id);
  if (!flow) return jsonError(res, 404, 'Flow not found');
  if (!hasFlowAccess(db, req.authUser, flow.session_id)) {
    return jsonError(res, 403, 'Session access denied');
  }

  const body = req.body || {};
  const entries = Array.isArray(body.entries) ? body.entries : [];
  try {
    let changes = 0;
    if (entries.length) {
      const del = db.prepare(`
        DELETE FROM automation_pending_context
        WHERE session_id = ? AND flow_id = ? AND chat_id = ? AND sender_key = ? AND context_key = ?
      `);
      const tx = db.transaction(() => {
        entries.forEach((entry) => {
          const chatId = String(entry?.chatId || entry?.chat_id || '').trim();
          const senderKey = String(entry?.senderKey || entry?.sender_key || '').trim();
          const contextKey = String(entry?.contextKey || entry?.context_key || '').trim();
          if (!chatId || !senderKey || !contextKey) return;
          const result = del.run(flow.session_id, flow.id, chatId, senderKey, contextKey);
          changes += Number(result?.changes || 0);
        });
      });
      tx();
    } else {
      const result = db.prepare('DELETE FROM automation_pending_context WHERE flow_id = ? AND session_id = ?').run(flow.id, flow.session_id);
      changes = Number(result?.changes || 0);
    }
    res.json({ success: true, message: entries.length ? 'Selected contexts deleted' : 'Pending contexts cleared', data: { deleted: changes } });
  } catch (error) {
    jsonError(res, 500, error.message);
  }
});

automationRouter.get('/automation/flows/:id/logs/:logId', Auth.api, (req, res) => {
  const db = getDbOrFail(res);
  const logsDb = getLogsDbOrFail(res);
  if (!db || !logsDb) return;

  const flow = db.prepare('SELECT id, session_id FROM automation_flows WHERE id = ?').get(req.params.id);
  if (!flow) return jsonError(res, 404, 'Flow not found');
  if (!hasFlowAccess(db, req.authUser, flow.session_id)) {
    return jsonError(res, 403, 'Session access denied');
  }
  try {
    const row = logsDb.prepare(`
      SELECT *
      FROM automation_run_logs
      WHERE flow_id = ? AND id = ?
    `).get(flow.id, req.params.logId);
    if (!row) return jsonError(res, 404, 'Automation log not found');
    res.json({ success: true, data: hydrateAutomationRunLogRow(row, true) });
  } catch (error) {
    jsonError(res, 500, error.message);
  }
});

automationRouter.post('/automation/flows/:id/trigger', Auth.api, async (req, res) => {
  const db = getDbOrFail(res);
  if (!db) return;
  const stream = req.query.stream === '1' || req.query.stream === 'true';
  const sendStreamEvent = (event, data) => {
    if (!stream || res.writableEnded) return;
    res.write(`event: ${event}\n`);
    res.write(`data: ${JSON.stringify(data || {})}\n\n`);
  };
  const streamError = (status, message) => {
    if (!stream) return false;
    if (!res.headersSent) {
      res.status(200);
      res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('Connection', 'keep-alive');
      res.flushHeaders?.();
    }
    sendStreamEvent('error', { success: false, status, message });
    res.end();
    return true;
  };

  const flow = hydrateAutomationFlowRow(db, db.prepare('SELECT * FROM automation_flows WHERE id = ?').get(req.params.id));
  if (!flow) {
    if (streamError(404, 'Flow not found')) return;
    return jsonError(res, 404, 'Flow not found');
  }
  if (!hasFlowAccess(db, req.authUser, flow.session_id)) {
    if (streamError(403, 'Session access denied')) return;
    return jsonError(res, 403, 'Session access denied');
  }

  try {
    if (stream) {
      res.status(200);
      res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('Connection', 'keep-alive');
      res.flushHeaders?.();
      sendStreamEvent('start', { success: true, flowId: flow.id, flowName: flow.name || '', sessionId: flow.session_id });
    }
    // Workspace flows ride on any available device runtime (prefer connected).
    const session = isWorkspaceFlowSessionId(flow.session_id)
      ? pickSessionForWorkspaceFlow()
      : manager.getSession(flow.session_id);
    if (!session) {
      const message = isWorkspaceFlowSessionId(flow.session_id)
        ? 'No WhatsApp device available yet — connect a device to run flows. Flows can still be created and edited.'
        : 'Session not found';
      if (streamError(404, message)) return;
      return jsonError(res, 404, message);
    }
    if (typeof session.ensureConnectedForAutomation === 'function') {
      await session.ensureConnectedForAutomation({ timeoutMs: 30000 });
    } else if (!session.isConnected) {
      if (streamError(409, 'Session not connected')) return;
      return jsonError(res, 409, 'Session not connected');
    }
    const definition = flow.definition;
    if (typeof session._runAutomationFlow !== 'function') {
      const data = {
        success: true,
        data: {
          status: 'noop',
          executed: false,
          reason: 'flow_runtime_not_available',
          nodes: Array.isArray(definition.nodes) ? definition.nodes.length : 0,
        },
      };
      if (stream) {
        sendStreamEvent('result', data);
        res.end();
        return;
      }
      return res.json(data);
    }
    const triggerRequest = req.body || {};
    const requestedTriggerType = String(triggerRequest.triggerType || '').trim();
    const triggerPayload = triggerRequest.data && typeof triggerRequest.data === 'object'
      ? triggerRequest.data
      : triggerRequest;
    const result = await session._runAutomationFlow(
      flow,
      definition,
      requestedTriggerType || 'webhook',
      requestedTriggerType ? triggerPayload : { webhook: triggerPayload },
      {
        source: 'test',
        onExecution: stream
          ? (execution, index) => sendStreamEvent('execution', { success: true, index, execution })
          : undefined,
      },
    );
    const data = { success: true, data: result || { status: 'ok' } };
    if (stream) {
      sendStreamEvent('result', data);
      res.end();
      return;
    }
    res.json(data);
  } catch (error) {
    if (streamError(500, error.message)) return;
    jsonError(res, 500, error.message);
  }
});
automationRouter.get('/groups/gatekeeper', Auth.api, (req, res) => {
  const db = getDbOrFail(res);
  if (!db) return;

  const sessionId = String(req.query.sessionId || '').trim();
  const groupId = String(req.query.groupId || '').trim();
  if (!sessionId || !groupId) return jsonError(res, 400, 'sessionId and groupId required');
  if (!hasSessionAccess(db, req.authUser, sessionId)) {
    return jsonError(res, 403, 'Session access denied');
  }

  const row = db.prepare('SELECT * FROM group_gatekeeper WHERE session_id = ? AND group_id = ?').get(sessionId, groupId);
  res.json({ success: true, data: row || { enabled: 0 } });
});

automationRouter.put('/groups/gatekeeper', Auth.api, (req, res) => {
  const db = getDbOrFail(res);
  if (!db) return;

  const { sessionId, groupId, enabled, checkUrl, checkField, approveMessage, rejectMessage, welcomeMessage } = req.body || {};
  if (!sessionId || !groupId) return jsonError(res, 400, 'sessionId and groupId required');
  if (!hasSessionAccess(db, req.authUser, sessionId)) {
    return jsonError(res, 403, 'Session access denied');
  }

  try {
    db.prepare(
      `INSERT INTO group_gatekeeper (session_id, group_id, enabled, check_url, check_field, approve_message, reject_message, welcome_message)
       VALUES (?,?,?,?,?,?,?,?)
       ON CONFLICT(session_id, group_id) DO UPDATE SET
         enabled=excluded.enabled, check_url=excluded.check_url, check_field=excluded.check_field,
         approve_message=excluded.approve_message, reject_message=excluded.reject_message, welcome_message=excluded.welcome_message`
    ).run(sessionId, groupId, enabled ? 1 : 0, checkUrl || null, checkField || 'phone', approveMessage || null, rejectMessage || null, welcomeMessage || null);
    res.json({ success: true, message: 'Gatekeeper config saved' });
  } catch (error) {
    jsonError(res, 500, error.message);
  }
});

automationRouter.get('/autorespond/:sessionId', Auth.api, (req, res) => {
  const db = getDbOrFail(res);
  if (!db) return;
  if (!hasSessionAccess(db, req.authUser, req.params.sessionId)) {
    return jsonError(res, 403, 'Session access denied');
  }

  const row = db.prepare('SELECT * FROM session_autorespond WHERE session_id = ?').get(req.params.sessionId);
  res.json({
    success: true,
    data: row || {
      session_id: req.params.sessionId,
      enabled: 0,
      persona: 'You are a helpful assistant.',
      model: 'claude-haiku-4-5-20251001',
      max_tokens: 150,
      reply_delay_ms: 1000,
      only_from_contacts: 0,
    },
  });
});

automationRouter.post('/autorespond', Auth.api, (req, res) => {
  const db = getDbOrFail(res);
  if (!db) return;

  const { sessionId, enabled, persona, model, max_tokens, reply_delay_ms, only_from_contacts } = req.body || {};
  if (!sessionId) return jsonError(res, 400, 'sessionId required');
  if (!hasSessionAccess(db, req.authUser, sessionId)) {
    return jsonError(res, 403, 'Session access denied');
  }

  try {
    db.prepare(
      `INSERT INTO session_autorespond (session_id, enabled, persona, model, max_tokens, reply_delay_ms, only_from_contacts)
       VALUES (?,?,?,?,?,?,?)
       ON CONFLICT(session_id) DO UPDATE SET
         enabled=excluded.enabled, persona=excluded.persona, model=excluded.model,
         max_tokens=excluded.max_tokens, reply_delay_ms=excluded.reply_delay_ms, only_from_contacts=excluded.only_from_contacts`
    ).run(
      sessionId,
      enabled ? 1 : 0,
      persona || 'You are a helpful assistant.',
      model || 'claude-haiku-4-5-20251001',
      parseInt(max_tokens || '150', 10),
      parseInt(reply_delay_ms || '1000', 10),
      only_from_contacts ? 1 : 0
    );
    res.json({ success: true, message: 'Auto-respond config saved' });
  } catch (error) {
    jsonError(res, 500, error.message);
  }
});

automationRouter.get('/group-moderation/:sessionId/:groupId', Auth.api, (req, res) => {
  const db = getDbOrFail(res);
  if (!db) return;
  if (!hasSessionAccess(db, req.authUser, req.params.sessionId)) {
    return jsonError(res, 403, 'Session access denied');
  }

  const row = db.prepare('SELECT * FROM group_moderation WHERE session_id = ? AND group_id = ?').get(req.params.sessionId, req.params.groupId);
  res.json({
    success: true,
    data: row || {
      session_id: req.params.sessionId,
      group_id: req.params.groupId,
      enabled: 0,
      mode: 'warn',
      spam_threshold: 3,
      spam_window_secs: 10,
      url_filter: 0,
      keyword_blacklist: '',
      warn_message: 'Please avoid spam in this group.',
    },
  });
});

automationRouter.post('/group-moderation', Auth.api, (req, res) => {
  const db = getDbOrFail(res);
  if (!db) return;

  const { sessionId, groupId, enabled, mode, spam_threshold, spam_window_secs, url_filter, keyword_blacklist, warn_message } = req.body || {};
  if (!sessionId || !groupId) return jsonError(res, 400, 'sessionId and groupId required');
  if (!hasSessionAccess(db, req.authUser, sessionId)) {
    return jsonError(res, 403, 'Session access denied');
  }

  try {
    db.prepare(
      `INSERT INTO group_moderation (session_id, group_id, enabled, mode, spam_threshold, spam_window_secs, url_filter, keyword_blacklist, warn_message)
       VALUES (?,?,?,?,?,?,?,?,?)
       ON CONFLICT(session_id, group_id) DO UPDATE SET
         enabled=excluded.enabled, mode=excluded.mode, spam_threshold=excluded.spam_threshold,
         spam_window_secs=excluded.spam_window_secs, url_filter=excluded.url_filter,
         keyword_blacklist=excluded.keyword_blacklist, warn_message=excluded.warn_message`
    ).run(
      sessionId,
      groupId,
      enabled ? 1 : 0,
      mode || 'warn',
      parseInt(spam_threshold || '3', 10),
      parseInt(spam_window_secs || '10', 10),
      url_filter ? 1 : 0,
      keyword_blacklist || '',
      warn_message || 'Please avoid spam in this group.'
    );
    res.json({ success: true, message: 'Group moderation config saved' });
  } catch (error) {
    jsonError(res, 500, error.message);
  }
});

automationRouter.post('/automation/events/:source', Auth.api, async (req, res) => {
  const db = getDbOrFail(res);
  if (!db) return;

  const source = String(req.params.source || '').trim().toLowerCase();
  if (!['wordpress', 'buddypress', 'woocommerce'].includes(source)) {
    return jsonError(res, 400, 'source must be wordpress, buddypress, or woocommerce');
  }

  // sessionId is optional: without one the event rides on any connected
  // device (workspace semantics — WhatsApp is one part of the flow).
  const requestedSessionId = String(req.body?.sessionId || req.body?.session_id || '').trim();
  const sessionId = requestedSessionId || String(pickSessionForWorkspaceFlow()?.sessionId || '').trim();
  if (!requestedSessionId && !sessionId) {
    return jsonError(res, 409, 'No WhatsApp device is connected to carry this event. Connect a device first — automations can still be authored in the meantime.');
  }
  if (requestedSessionId && !hasSessionAccess(db, req.authUser, requestedSessionId)) {
    return jsonError(res, 403, 'Session access denied');
  }

  const session = manager.getSession(sessionId);
  if (!session) return jsonError(res, 404, 'Session not found');
  if (typeof session.dispatchAutomationEvent !== 'function') {
    return jsonError(res, 409, 'Automation runtime is not available for this session');
  }

  const eventPayload = {
    ...((req.body && typeof req.body === 'object') ? req.body : {}),
    source,
    sessionId,
    receivedAt: Date.now(),
  };

  try {
    await session.dispatchAutomationEvent(source, eventPayload);
    res.json({
      success: true,
      message: 'Automation event accepted',
      data: {
        source,
        sessionId,
        triggerType: `trigger_${source}`,
      },
    });
  } catch (error) {
    jsonError(res, 500, error.message);
  }
});

module.exports = automationRouter;
