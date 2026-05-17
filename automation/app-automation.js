// Dedicated automation builder page code. Keep automation UI logic in this folder.
function _mkOverlay(opts = {}) {
  if (opts.id) {
    const existing = document.getElementById(opts.id);
    if (existing) existing.remove();
  }
  const overlay = document.createElement('div');
  overlay.className = 'overlay' + (opts.top ? ' overlay--top' : '');
  if (opts.id) overlay.id = opts.id;
  if (opts.zIndex) overlay.style.zIndex = opts.zIndex;
  const card = document.createElement('div');
  card.className = 'overlay-card' + (opts.wide ? ' overlay-card--wide' : '');
  const header = document.createElement('div');
  header.className = 'overlay-header';
  const titleWrap = document.createElement('div');
  titleWrap.className = 'flex-col gap-xs';
  const titleEl = document.createElement('div');
  titleEl.className = 'text-lg font-600 text-primary';
  if (opts.icon) titleEl.innerHTML = `<i class="bi ${opts.icon} gap-sm"></i>${opts.title || ''}`;
  else titleEl.textContent = opts.title || '';
  titleWrap.appendChild(titleEl);
  if (opts.subtitle) {
    const subEl = document.createElement('div');
    subEl.style.cssText = 'font-size:12px;color:#aebac2;margin-top:1px;';
    subEl.textContent = opts.subtitle;
    titleWrap.appendChild(subEl);
  }
  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'overlay-close';
  closeBtn.innerHTML = '<i class="bi bi-x-lg"></i>';
  const doClose = () => { overlay.remove(); if (opts.onClose) opts.onClose(); };
  closeBtn.onclick = doClose;
  header.appendChild(titleWrap);
  header.appendChild(closeBtn);
  const body = document.createElement('div');
  body.className = 'overlay-body';
  card.appendChild(header);
  card.appendChild(body);
  overlay.appendChild(card);
  if (!opts.noBackdropClose) overlay.addEventListener('click', (e) => { if (e.target === overlay) doClose(); });
  document.body.appendChild(overlay);
  return { overlay, card, header, body, close: doClose };
}

function openSimpleFormOverlay(options) {
  const existing = document.getElementById('simpleFormOverlay');
  if (existing) existing.remove();
  const overlay = document.createElement('div');
  overlay.id = 'simpleFormOverlay';
  overlay.className = 'overlay';
  if (options.zIndex) overlay.style.zIndex = options.zIndex;
  const card = document.createElement('div');
  card.className = 'overlay-card';
  const header = document.createElement('div');
  header.className = 'overlay-header';
  const titleEl = document.createElement('div');
  titleEl.textContent = options.title || 'Form';
  const closeBtn = document.createElement('button');
  closeBtn.className = 'overlay-close';
  closeBtn.innerHTML = '&times;';
  closeBtn.onclick = () => overlay.remove();
  header.appendChild(titleEl);
  header.appendChild(closeBtn);
  const body = document.createElement('div');
  body.className = 'overlay-body';
  if (options.description) {
    const desc = document.createElement('div');
    desc.className = 'small text-secondary mb-2';
    desc.textContent = options.description;
    body.appendChild(desc);
  }
  const form = document.createElement('form');
  form.className = 'vstack gap-2';
  const fields = options.fields || [];
  const fieldEls = {};
  fields.forEach((f) => {
    const wrapper = document.createElement('div');
    const label = document.createElement('label');
    label.className = 'form-label small text-secondary';
    label.textContent = f.label;
    wrapper.appendChild(label);
    if (f.type === 'textarea') {
      const textarea = document.createElement('textarea');
      textarea.className = 'api-textarea';
      textarea.placeholder = f.placeholder || '';
      if (f.value !== undefined) textarea.value = f.value;
      wrapper.appendChild(textarea);
      fieldEls[f.name] = textarea;
    } else if (f.type === 'select') {
      const select = document.createElement('select');
      select.className = 'form-select form-select-sm bg-dark text-light border-secondary';
      (f.options || []).forEach((opt) => {
        const option = document.createElement('option');
        option.value = opt.value;
        option.textContent = opt.label;
        select.appendChild(option);
      });
      wrapper.appendChild(select);
      fieldEls[f.name] = select;
    } else {
      const input = document.createElement('input');
      input.type = f.type || 'text';
      input.className = 'form-control form-control-sm bg-dark text-light border-secondary';
      input.placeholder = f.placeholder || '';
      if (f.accept) input.accept = f.accept;
      if (f.value !== undefined) input.value = f.value;
      wrapper.appendChild(input);
      fieldEls[f.name] = input;
    }
    form.appendChild(wrapper);
  });
  const actions = document.createElement('div');
  actions.className = 'd-flex justify-content-end gap-2 mt-2';
  const cancelBtn = document.createElement('button');
  cancelBtn.type = 'button';
  cancelBtn.className = 'btn btn-outline-secondary btn-sm';
  cancelBtn.textContent = 'Cancel';
  cancelBtn.onclick = () => overlay.remove();
  const submitBtn = document.createElement('button');
  submitBtn.type = 'submit';
  submitBtn.className = 'btn btn-success btn-sm';
  submitBtn.textContent = options.submitLabel || 'OK';
  actions.appendChild(cancelBtn);
  actions.appendChild(submitBtn);
  form.appendChild(actions);
  form.onsubmit = async (e) => {
    e.preventDefault();
    if (overlay._submitting) return;
    const values = {};
    fields.forEach((f) => {
      const el = fieldEls[f.name];
      if (f.type === 'file') values[f.name] = el.files?.[0] || null;
      else if (f.type === 'textarea') values[f.name] = String(el.value || '').replace(/\r\n/g, '\n');
      else values[f.name] = el.value.trim();
    });
    if (options.onSubmit) {
      overlay._submitting = true;
      cancelBtn.disabled = true;
      submitBtn.disabled = true;
      submitBtn.dataset.label = submitBtn.textContent;
      submitBtn.textContent = 'Sending...';
      try { await options.onSubmit(values, overlay); }
      finally {
        overlay._submitting = false;
        if (overlay.isConnected) {
          cancelBtn.disabled = false;
          submitBtn.disabled = false;
          submitBtn.textContent = submitBtn.dataset.label || options.submitLabel || 'OK';
        }
      }
    }
  };
  body.appendChild(form);
  card.appendChild(header);
  card.appendChild(body);
  overlay.appendChild(card);
  document.body.appendChild(overlay);
}

function showToast(msg, duration = 2500, type = '') {
  let toast = document.getElementById('appToast');
  if (!toast) {
    toast = document.createElement('div');
    toast.id = 'appToast';
    toast.className = 'toast-message';
    document.body.appendChild(toast);
  }
  toast.textContent = msg;
  toast.classList.toggle('toast-error', type === 'error');
  toast.classList.add('visible');
  clearTimeout(toast._timer);
  toast._timer = setTimeout(() => { toast.classList.remove('visible'); toast.classList.remove('toast-error'); }, duration);
}
const AUTOMATION_EVENT_OUTPUTS = window.AUTOMATION_EVENT_OUTPUTS || [
  'payload','event','sessionId','flowId','timestamp',
  'text','chatId','sender','senderDirectJid','phone','messageId','isGroup','fromMe','mediaType','type','caption','recipientJids','mentionedJids','mentionedJid','mentionCount','isOwnerMention','upsertType','requestId','updateType',
  'participant','participants','action','method','status','presence','presenceState','lastSeen','starred','pollUpdates','eventResponses',
  'group','groupSettings','groupParticipantCount','groupProfilePicture',
  'community','communityId','communityJid','communitySettings','communitySubject','communityDescription','communityLinkedGroupCount','communityProfilePicture',
  'contactId','name','newJid','newPhone','oldJids','oldPhones','callId','labelId','associationType',
  'pendingContext','pendingContexts','pendingData','pendingType','pendingRoute','pendingMissing','pendingText','contextKey','contextTtlMinutes',
  'lid','pn','syncType','lastDisconnectReason','role','update','subject','description','setting','settingValue','inviteCode','groupSubject','groupDescription',
  'rawMessage','rawUpdate','rawDelete','rawReaction','rawReceipt','rawContact','rawChat','rawPresence','rawGroup','rawGroupParticipants','rawJoinRequest','rawCommunity','rawCall','rawLabel','rawAssociation','rawMapping','rawHistory','rawConnection','rawBlocklist','rawNewsletter',
  'receipt','media','error','deleteAll','oldJid','oldPhone','stubType','dedupeKey','association','blocklist','chatsCount','contactsCount','messagesCount','isLatest','isConnected','count',
];
window.AUTOMATION_EVENT_OUTPUTS = AUTOMATION_EVENT_OUTPUTS;

const AUTOMATION_AI_BASE_OUTPUTS = window.AUTOMATION_AI_BASE_OUTPUTS || ['aiText', 'responseText', 'responseJson', 'responseData', 'responseFirst', 'aiType', 'result', 'error', 'aiDryRun', 'aiPreview', 'aiPrompt'];
window.AUTOMATION_AI_BASE_OUTPUTS = AUTOMATION_AI_BASE_OUTPUTS;

function automationSafeOutputKey(value) {
  const key = String(value || '').trim();
  return /^[A-Za-z_][A-Za-z0-9_]*$/.test(key) ? key : '';
}

function automationOutputKeyFromPath(pathExpr) {
  const parts = String(pathExpr || '')
    .trim()
    .replace(/^\{\s*|\s*\}$/g, '')
    .replace(/\[([A-Za-z_$][\w$]*|\d+)\]/g, '.$1')
    .replace(/^(?:responseJson|responseFirst|responseData|response|item|row)\./i, '')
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

function automationAiOutputFields(nodeData = {}) {
  return [...new Set([...AUTOMATION_AI_BASE_OUTPUTS, ...parseAutomationOutputFields(nodeData?.outputFields || nodeData?.outputs)])];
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

const FLOW_NODE_REGISTRY = window.FLOW_NODE_REGISTRY || {};

const AI_PROVIDER_OPTIONS = ['openai', 'openrouter', 'deepseek', 'cloudflare'];
function automationAiProvider(data = {}) {
  const provider = String(data?.aiProvider || data?.provider || 'openai').trim().toLowerCase();
  if (provider === 'open-router') return 'openrouter';
  if (provider === 'deep_seek') return 'deepseek';
  if (provider === 'workers-ai' || provider === 'workers_ai' || provider === 'cloudflare_workers_ai') return 'cloudflare';
  return AI_PROVIDER_OPTIONS.includes(provider) ? provider : 'openai';
}

function automationTruthy(value) {
  if (value === true || value === 1) return true;
  const text = String(value || '').trim().toLowerCase();
  return ['1', 'true', 'yes', 'on', 'preview', 'dry_run', 'dry-run'].includes(text);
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
  if (node?.type === 'condition_logic') normalizeConditionLogicData(data);
  return data;
}

// Derived from automation/nodes/*.js.
const FLOW_NODE_TYPES = Object.entries(FLOW_NODE_REGISTRY).map(([type, m]) => ({ type, label: m.label, color: m.color }));
const FLOW_OBJECT_TRIGGER_DEFAULTS = {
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
const FLOW_OBJECT_TRIGGER_TYPES = new Set(Object.keys(FLOW_OBJECT_TRIGGER_DEFAULTS));
const FLOW_OBJECT_ACTION_TYPES = new Set([
  'action_send',
  'action_http',
  'action_db',
  'action_contact_lookup',
  'action_clear_pending_context',
  'action_ai_memory',
  'action_ai_context',
  'action_ai_transform',
  'action_ai_schema',
  'action_ai_generate',
  'action_ai',
  'action_ai_module',
  'action_chat',
  'action_presence',
  'action_group',
  'action_profile',
  'action_delay',
]);
const FLOW_SEND_ACTION_CONTENT_TYPES = new Map([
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
const FLOW_CHAT_ACTION_TYPES = new Map([
  ['action_react_to_message', 'react'],
  ['action_forward_to_chat', 'forward'],
  ['action_archive_chat', 'archive'],
  ['action_mute_chat', 'mute'],
  ['action_pin_chat', 'pin'],
  ['action_block_contact', 'block'],
  ['action_add_label', 'label'],
  ['action_set_disappearing', 'disappearing'],
]);
const FLOW_GROUP_ACTION_TYPES = new Map([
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
const FLOW_PROFILE_ACTION_TYPES = new Map([
  ['action_update_my_status', 'profile_status'],
  ['action_update_profile_name', 'profile_name'],
  ['action_send_text_status', 'text_status'],
]);
function normalizeFlowActionType(type, data = {}) {
  const value = String(type || '').trim();
  if (FLOW_SEND_ACTION_CONTENT_TYPES.has(value)) {
    const contentType = FLOW_SEND_ACTION_CONTENT_TYPES.get(value);
    const nextType = String(data.contentType || data.mediaKind || contentType || 'text').trim().toLowerCase() || 'text';
    data.contentType = contentType === 'media' ? nextType : (contentType || nextType);
    delete data.mediaKind;
    return 'action_send';
  }
  if (FLOW_CHAT_ACTION_TYPES.has(value)) {
    data.chatAction = data.chatAction || FLOW_CHAT_ACTION_TYPES.get(value);
    return 'action_chat';
  }
  if (FLOW_GROUP_ACTION_TYPES.has(value)) {
    data.groupAction = data.groupAction || FLOW_GROUP_ACTION_TYPES.get(value);
    return 'action_group';
  }
  if (FLOW_PROFILE_ACTION_TYPES.has(value)) {
    data.profileAction = data.profileAction || FLOW_PROFILE_ACTION_TYPES.get(value);
    return 'action_profile';
  }
  if (value === 'action_call_api' || value === 'action_call_webhook') return 'action_http';
  return value;
}
const FLOW_NODE_PICKER_TYPES = Object.keys(FLOW_NODE_REGISTRY).filter((type) => {
  if (type === 'trigger_event') return false;
  if (type.startsWith('trigger_') && !FLOW_OBJECT_TRIGGER_TYPES.has(type)) return false;
  if (type.startsWith('condition_') && type !== 'condition_logic') return false;
  if (type.startsWith('action_') && !FLOW_OBJECT_ACTION_TYPES.has(type)) return false;
  return true;
});
const FLOW_NODE_PRIMARY_TYPES = Object.keys(FLOW_NODE_REGISTRY).filter((type) => FLOW_NODE_REGISTRY[type].primary && FLOW_NODE_REGISTRY[type].hidden !== true);
const FLOW_EVENT_GROUPS = [
  { id: 'chat', title: 'Chat Events' },
  { id: 'contact', title: 'Contact Events' },
  { id: 'group', title: 'Group Events' },
  { id: 'community', title: 'Community Events' },
  { id: 'status', title: 'Status Events' },
  { id: 'message', title: 'Message Events' },
  { id: 'presence', title: 'Presence Events' },
  { id: 'newsletter', title: 'Newsletter Events' },
  { id: 'connectivity', title: 'Connectivity Events' },
  { id: 'label', title: 'Label Events' },
  { id: 'admin', title: 'Admin Events' },
  { id: 'webhook', title: 'Webhook Events' },
  { id: 'wordpress', title: 'WordPress Events' },
  { id: 'buddypress', title: 'BuddyPress Events' },
  { id: 'woocommerce', title: 'WooCommerce Events' },
];
function flowEventGroupForType(type) {
  const value = String(type || '');
  if (FLOW_OBJECT_TRIGGER_TYPES.has(value)) return value.replace(/^trigger_/, '');
  if (value === 'trigger_webhook') return 'webhook';
  if (value.includes('woocommerce')) return 'woocommerce';
  if (value.includes('buddypress')) return 'buddypress';
  if (value.includes('wordpress') || value.includes('wp_')) return 'wordpress';
  if (value.includes('newsletter')) return 'newsletter';
  if (value.includes('community')) return 'community';
  if (value.includes('group')) return 'group';
  if (value === 'trigger_message_status' || value.includes('status')) return 'status';
  if (value.includes('presence')) return 'presence';
  if (value.includes('connection') || value.includes('creds')) return 'connectivity';
  if (value.includes('contact') || value === 'trigger_new_contact') return 'contact';
  if (value.includes('chat')) return 'chat';
  if (value.includes('label')) return 'label';
  if (value.includes('message') || value.includes('poll') || value.includes('event_response')) return 'message';
  return 'admin';
}
function flowObjectTriggerForEventType(eventType) {
  const group = flowEventGroupForType(eventType);
  const objectType = `trigger_${group}`;
  return FLOW_OBJECT_TRIGGER_TYPES.has(objectType) ? objectType : 'trigger_admin';
}
function normalizeObjectTriggerEventType(objectType, eventType) {
  const objectTriggerType = FLOW_OBJECT_TRIGGER_TYPES.has(objectType) ? objectType : flowObjectTriggerForEventType(objectType);
  const fallback = FLOW_OBJECT_TRIGGER_DEFAULTS[objectTriggerType] || 'trigger_incoming_message';
  const value = String(eventType || '').trim();
  if (!value || value === objectTriggerType || value === 'trigger_event') return fallback;
  const concrete = value.startsWith('trigger_') ? value : `trigger_${value}`;
  return flowObjectTriggerForEventType(concrete) === objectTriggerType ? concrete : fallback;
}
const FLOW_EVENT_OPTIONS = FLOW_NODE_TYPES
  .filter((item) => item.type.startsWith('trigger_') && item.type !== 'trigger_event' && (!FLOW_OBJECT_TRIGGER_TYPES.has(item.type) || ['trigger_webhook', 'trigger_wordpress', 'trigger_buddypress', 'trigger_woocommerce'].includes(item.type)))
  .map((item) => ({ value: item.type, label: item.label, group: flowEventGroupForType(item.type) }));
function appendFlowEventOptions(select, selectedValue = 'trigger_incoming_message', groupFilter = '') {
  select.innerHTML = '';
  FLOW_EVENT_GROUPS.forEach((group) => {
    if (groupFilter && group.id !== groupFilter) return;
    const items = FLOW_EVENT_OPTIONS.filter((item) => item.group === group.id);
    if (!items.length) return;
    const optgroup = document.createElement('optgroup');
    optgroup.label = group.title;
    items.forEach((item) => {
      const opt = document.createElement('option');
      opt.value = item.value;
      opt.textContent = item.label;
      if ((selectedValue || 'trigger_incoming_message') === item.value) opt.selected = true;
      optgroup.appendChild(opt);
    });
    select.appendChild(optgroup);
  });
}

function openFlowNodePicker(onPick) {
  const groups = [
    { id: 'trigger', title: 'Event', match: (item) => item.type.startsWith('trigger_') },
    { id: 'condition', title: 'Condition', match: (item) => item.type.startsWith('condition_') },
    { id: 'action', title: 'Actions', match: (item) => item.type.startsWith('action_') },
  ];
  const { overlay, card, body, close } = _mkOverlay({
    id: 'flowNodePickerOverlay',
    title: 'Add Node',
    subtitle: 'Pick a node by group',
    icon: 'bi-diagram-3',
    wide: true,
    zIndex: 9400,
  });
  card.style.width = 'min(1040px,96vw)';
  card.style.maxHeight = '88vh';
  body.style.cssText = 'padding:16px;overflow:auto;display:flex;flex-direction:column;gap:16px;';
  const searchInput = document.createElement('input');
  searchInput.type = 'text';
  searchInput.placeholder = 'Search nodes...';
  searchInput.style.cssText = 'width:100%;background:var(--bg-2);border:1px solid var(--bg-4);border-radius:12px;padding:10px 14px;color:var(--text-1);font-size:13px;outline:none;box-sizing:border-box;';
  const sectionsHost = document.createElement('div');
  sectionsHost.style.cssText = 'display:flex;flex-direction:column;gap:16px;';
  body.append(searchInput, sectionsHost);

  function renderSections(query = '') {
    const term = String(query || '').trim().toLowerCase();
    let total = 0;
    sectionsHost.innerHTML = '';
    groups.forEach((group) => {
      const items = FLOW_NODE_TYPES.filter((item) => {
        if (!FLOW_NODE_PICKER_TYPES.includes(item.type)) return false;
        if (!group.match(item)) return false;
        if (!term) return true;
        return (
          item.label.toLowerCase().includes(term) ||
          item.type.toLowerCase().replace(/_/g, ' ').includes(term)
        );
      });
      if (!items.length) return;
      total += items.length;
      const section = document.createElement('div');
      section.style.cssText = 'display:flex;flex-direction:column;gap:10px;';
      const title = document.createElement('div');
      title.textContent = group.title;
      title.style.cssText = 'font-size:12px;font-weight:700;color:var(--text-1);';
      const grid = document.createElement('div');
      grid.style.cssText = 'display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:10px;';
      items.forEach((item) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.style.cssText = `display:flex;flex-direction:column;align-items:flex-start;gap:6px;padding:12px;border-radius:14px;border:1px solid var(--bg-4);background:var(--bg-2);cursor:pointer;text-align:left;min-height:88px;`;
        btn.innerHTML = `<div style="display:inline-flex;align-items:center;gap:8px;"><span style="width:12px;height:12px;border-radius:999px;background:${item.color};display:inline-block;"></span><span style="font-size:12px;font-weight:700;color:var(--text-1);">${item.label}</span></div><div style="font-size:11px;color:var(--text-2);line-height:1.35;">${item.type.replace(/_/g, ' ')}</div>`;
        btn.onclick = () => {
          onPick(item);
          close();
        };
        grid.appendChild(btn);
      });
      section.append(title, grid);
      sectionsHost.appendChild(section);
    });
    if (!total) {
      const empty = document.createElement('div');
      empty.style.cssText = 'padding:20px 12px;border:1px dashed var(--bg-4);border-radius:14px;color:var(--text-2);font-size:12px;text-align:center;';
      empty.textContent = 'No nodes match your search.';
      sectionsHost.appendChild(empty);
    }
  }

  searchInput.addEventListener('input', () => renderSections(searchInput.value));
  renderSections();
  setTimeout(() => searchInput.focus(), 0);

  overlay.addEventListener('click', (e) => { if (e.target === overlay) close(); });
}

function mountAutomationFlowBuilder(root) {
  if (root.__flowBuilderCleanup) root.__flowBuilderCleanup();
  const esc = (v) => (window.escapeHtml ? window.escapeHtml(v == null ? '' : String(v)) : String(v == null ? '' : v));
  const blankDefinition = () => ({ settings: { context: { key: 'default', ttlMinutes: 10 } }, nodes: [], edges: [] });
  const FLOW_NODE_SAFE_X = 40;
  const FLOW_NODE_SAFE_Y = 40;
  const FLOW_NODE_WIDTH = 180;
  const FLOW_NODE_HEIGHT_FALLBACK = 122;
  function slugifyNodeId(value, fallback = 'node') {
    const slug = String(value || '')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .replace(/^(\d)/, 'n_$1');
    return slug || fallback;
  }
  function uniqueNodeId(flow, base, currentId = '') {
    const nodes = Array.isArray(flow?.definition?.nodes) ? flow.definition.nodes : [];
    const existing = new Set(nodes.map((node) => String(node.id || '')).filter((id) => id && id !== currentId));
    const cleanBase = slugifyNodeId(base);
    if (!existing.has(cleanBase)) return cleanBase;
    let index = 2;
    while (existing.has(`${cleanBase}_${index}`)) index += 1;
    return `${cleanBase}_${index}`;
  }
  function normalizeNodeCoordinate(value, fallback) {
    const number = Number(value);
    return Number.isFinite(number) ? number : fallback;
  }
  function normalizeFlowVariableKey(value = '') {
    const key = String(value || '').trim();
    return /^[A-Za-z_][A-Za-z0-9_]*$/.test(key) ? key : '';
  }
  function parseFlowVariablesText(text = '') {
    const out = {};
    String(text || '')
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line && !line.startsWith('#'))
      .forEach((line) => {
        const index = line.indexOf('=');
        if (index <= 0) return;
        const key = normalizeFlowVariableKey(line.slice(0, index));
        if (!key) return;
        out[key] = line.slice(index + 1).trim();
      });
    return out;
  }
  function normalizeFlowVariables(settings = {}) {
    const source = settings && typeof settings === 'object' && !Array.isArray(settings) ? settings : {};
    const out = {};
    const add = (key, value) => {
      const safeKey = normalizeFlowVariableKey(key);
      if (!safeKey || value == null) return;
      if (Object.prototype.hasOwnProperty.call(out, safeKey)) return;
      if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') out[safeKey] = String(value);
    };
    const variables = source.variables;
    if (typeof variables === 'string') {
      const text = variables.trim();
      if (text.startsWith('{') && text.endsWith('}')) {
        try { Object.entries(JSON.parse(text)).forEach(([key, value]) => add(key, value)); }
        catch { Object.entries(parseFlowVariablesText(text)).forEach(([key, value]) => add(key, value)); }
      } else {
        Object.entries(parseFlowVariablesText(text)).forEach(([key, value]) => add(key, value));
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
  function formatFlowVariablesText(variables = {}) {
    return Object.entries(normalizeFlowVariables({ variables }))
      .map(([key, value]) => `${key}=${value}`)
      .join('\n');
  }
  function normalizeDefinition(def) {
    const settings = def?.settings && typeof def.settings === 'object' && !Array.isArray(def.settings) ? def.settings : {};
    const contextSettings = settings.context && typeof settings.context === 'object' && !Array.isArray(settings.context) ? settings.context : {};
    const nodes = Array.isArray(def?.nodes)
      ? def.nodes.map((node, index) => {
        const data = normalizeAutomationNodeData(node);
        delete data.testData;
        let type = node?.type || '';
        if (type === 'trigger_event') {
          const concreteType = String(data.eventType || data.value || '').trim();
          type = flowObjectTriggerForEventType(concreteType || 'trigger_incoming_message');
          data.eventType = normalizeObjectTriggerEventType(type, concreteType || 'trigger_incoming_message');
          delete data.value;
        } else if (String(type).startsWith('trigger_') && !FLOW_OBJECT_TRIGGER_TYPES.has(type)) {
          const objectType = flowObjectTriggerForEventType(type);
          if (objectType && objectType !== type) {
            data.eventType = normalizeObjectTriggerEventType(objectType, data.eventType || type);
            delete data.value;
            type = objectType;
          }
        } else if (FLOW_OBJECT_TRIGGER_TYPES.has(type)) {
          data.eventType = normalizeObjectTriggerEventType(type, data.eventType || data.value);
          delete data.value;
        }
        type = normalizeFlowActionType(type, data);
        return {
          ...node,
          type,
          x: normalizeNodeCoordinate(node?.x, 80 + (index % 4) * 240),
          y: normalizeNodeCoordinate(node?.y, 60 + Math.floor(index / 4) * 140),
          data,
        };
      })
      : [];
    const minX = nodes.reduce((acc, node) => Math.min(acc, Number(node.x || 0)), Infinity);
    const minY = nodes.reduce((acc, node) => Math.min(acc, Number(node.y || 0)), Infinity);
    const shiftX = Number.isFinite(minX) && minX < FLOW_NODE_SAFE_X ? FLOW_NODE_SAFE_X - minX : 0;
    const shiftY = Number.isFinite(minY) && minY < FLOW_NODE_SAFE_Y ? FLOW_NODE_SAFE_Y - minY : 0;
    if (shiftX || shiftY) {
      nodes.forEach((node) => {
        node.x = Math.max(FLOW_NODE_SAFE_X, Number(node.x || 0) + shiftX);
        node.y = Math.max(FLOW_NODE_SAFE_Y, Number(node.y || 0) + shiftY);
      });
    }
    return {
      settings: {
        context: {
          key: String(contextSettings.key || contextSettings.contextKey || 'default').trim() || 'default',
          ttlMinutes: Math.min(Math.max(Number(contextSettings.ttlMinutes || contextSettings.lifetimeMinutes || contextSettings.ttl || 10) || 10, 1), 10080),
        },
        variables: normalizeFlowVariables(settings),
      },
      nodes,
      edges: Array.isArray(def?.edges)
        ? def.edges.map((edge) => {
          if (!edge || typeof edge !== 'object') return edge;
          const normalized = { ...edge };
          const stopAfter = isStoppedFlowEdge(normalized);
          if (stopAfter) normalized.stopAfter = true;
          else delete normalized.stopAfter;
          delete normalized.stop;
          const when = normalizeFlowEdgeBranch(normalized);
          if (when) normalized.when = when;
          else delete normalized.when;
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
        })
        : [],
    };
  }

  function isStoppedFlowEdge(edge) {
    if (!edge || typeof edge !== 'object') return false;
    return edge.stopAfter === true
      || edge.stopAfter === 1
      || edge.stopAfter === '1'
      || edge.stop === true
      || edge.stop === 1
      || edge.stop === '1';
  }

  function normalizeFlowEdgeBranch(edge) {
    const value = String(edge?.when || edge?.branch || edge?.condition || edge?.outcome || '').trim().toLowerCase();
    if (['true', 'yes', 'matched', 'pass', 'passed', 'success'].includes(value)) return 'true';
    if (['false', 'no', 'unmatched', 'fail', 'failed', 'stopped'].includes(value)) return 'false';
    if (['always', 'any', 'both'].includes(value)) return 'always';
    return '';
  }

  function buildFlowExecutionState(definition) {
    const nodes = Array.isArray(definition?.nodes) ? definition.nodes : [];
    const edges = Array.isArray(definition?.edges) ? definition.edges : [];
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

    return { rawReachable, executableReachable, expandable };
  }
  let flows = [];
  let activeFlowId = null;
  let requestedFlowId = '';
  let draggedFlowId = null;
  let selectedNodeId = null;
  let selectedNodeIds = new Set();   // multi-select set
  let connectFromId = null;
  let connectFromBranch = '';
  let dragState = null;
  let multiDragState = null;         // { nodes:[{node,dx,dy}] }
  let boxSelectState = null;         // rubber-band selection
  let boxSelectArmed = false;        // one-shot empty-canvas box select
  let linkDragState = null;
  let reconnectEdge = null;
  let panState = null;
  let layoutSaveToken = 0;
  let suppressNodeClickUntil = 0;
  let canvasZoom = 1;
  let canvasPointerInside = false;
  let historyFlowId = null;
  let undoStack = [];
  let redoStack = [];
  const FLOW_HISTORY_LIMIT = 60;
  try {
    const params = new URLSearchParams(window.location.search);
    requestedFlowId = String(params.get('flow') || params.get('flowId') || '').trim();
  } catch {
    requestedFlowId = '';
  }
  function syncAutomationFlowUrl() {
    if (!window.history || !window.location) return;
    const params = new URLSearchParams(window.location.search);
    if (state.activeSessionId) params.set('session', state.activeSessionId);
    if (activeFlowId) params.set('flow', String(activeFlowId));
    else params.delete('flow');
    params.delete('flowId');
    const nextUrl = `${window.location.pathname}${params.toString() ? `?${params.toString()}` : ''}${window.location.hash || ''}`;
    const currentUrl = `${window.location.pathname}${window.location.search}${window.location.hash || ''}`;
    if (nextUrl !== currentUrl) window.history.replaceState(window.history.state || {}, '', nextUrl);
  }
  function selectAutomationFlow(flowId, options = {}) {
    activeFlowId = flowId || null;
    selectedNodeId = null;
    selectedNodeIds.clear();
    connectFromId = null;
    connectFromBranch = '';
    reconnectEdge = null;
    if (options.syncUrl !== false) syncAutomationFlowUrl();
  }
  root.innerHTML = '';
  root.style.cssText = 'display:flex;min-height:0;height:100%;';

  const sidebar = document.createElement('div');
  sidebar.style.cssText = 'width:320px;border-right:1px solid var(--bg-3);display:flex;flex-direction:column;min-height:0;background:var(--bg-1);';
  const main = document.createElement('div');
  main.style.cssText = 'flex:1;display:flex;flex-direction:column;min-width:0;min-height:0;';
  root.append(sidebar, main);

  const sideHead = document.createElement('div');
  sideHead.style.cssText = 'padding:10px 12px;border-bottom:1px solid var(--bg-3);display:flex;align-items:center;justify-content:space-between;gap:8px;';
  sideHead.innerHTML = '<div><div style="font-size:13px;font-weight:700;color:var(--text-1);">Flows</div><div style="font-size:11px;color:var(--text-2);">select a block to edit its config.</div></div>';
  const newFlowBtn = document.createElement('button');
  newFlowBtn.type = 'button';
  newFlowBtn.className = 'btn-primary-sm';
  newFlowBtn.title = 'New flow';
  newFlowBtn.setAttribute('aria-label', 'New flow');
  newFlowBtn.innerHTML = '<i class="bi bi-plus-lg"></i>';
  const importFlowBtn = document.createElement('button');
  importFlowBtn.type = 'button';
  importFlowBtn.className = 'btn-secondary-sm';
  importFlowBtn.title = 'Import flow';
  importFlowBtn.setAttribute('aria-label', 'Import flow');
  importFlowBtn.innerHTML = '<i class="bi bi-upload"></i>';
  const flowHeadActions = document.createElement('div');
  flowHeadActions.style.cssText = 'display:flex;gap:6px;align-items:center;justify-content:flex-end;flex-shrink:0;';
  flowHeadActions.append(newFlowBtn, importFlowBtn);
  [newFlowBtn, importFlowBtn].forEach((btn) => {
    btn.style.minWidth = '34px';
    btn.style.width = '34px';
    btn.style.height = '30px';
    btn.style.padding = '0';
    btn.style.display = 'inline-flex';
    btn.style.alignItems = 'center';
    btn.style.justifyContent = 'center';
  });
  sideHead.appendChild(flowHeadActions);
  sidebar.appendChild(sideHead);

  const flowList = document.createElement('div');
  flowList.style.cssText = 'flex:1;overflow-y:auto;padding:8px;';
  sidebar.appendChild(flowList);

  const toolbar = document.createElement('div');
  toolbar.style.cssText = 'padding:12px 14px;border-bottom:1px solid var(--bg-3);display:flex;gap:8px;align-items:center;flex-wrap:wrap;';
  const nameInput = document.createElement('input');
  nameInput.type = 'text';
  nameInput.placeholder = 'Flow name';
  nameInput.style.cssText = 'flex:1;min-width:220px;background:var(--bg-2);border:1px solid var(--bg-4);border-radius:8px;padding:8px 10px;color:var(--text-1);';
  const saveBtn = document.createElement('button');
  saveBtn.type = 'button';
  saveBtn.className = 'btn-primary-sm';
  saveBtn.textContent = 'Save';
  const undoBtn = document.createElement('button');
  undoBtn.type = 'button';
  undoBtn.className = 'btn-secondary-sm';
  undoBtn.title = 'Undo (Ctrl+Z)';
  undoBtn.setAttribute('aria-label', 'Undo');
  undoBtn.innerHTML = '<i class="bi bi-arrow-counterclockwise"></i>';
  const redoBtn = document.createElement('button');
  redoBtn.type = 'button';
  redoBtn.className = 'btn-secondary-sm';
  redoBtn.title = 'Redo (Ctrl+Y)';
  redoBtn.setAttribute('aria-label', 'Redo');
  redoBtn.innerHTML = '<i class="bi bi-arrow-clockwise"></i>';
  const layoutBtn = document.createElement('button');
  layoutBtn.type = 'button';
  layoutBtn.className = 'btn-secondary-sm';
  layoutBtn.title = 'Auto layout current flow';
  layoutBtn.setAttribute('aria-label', 'Auto layout current flow');
  layoutBtn.innerHTML = '<i class="bi bi-diagram-3"></i><span>Layout</span>';
  const connectBtn = document.createElement('button');
  connectBtn.type = 'button';
  connectBtn.className = 'btn-secondary-sm';
  connectBtn.textContent = 'Connect';
  const clearLinksBtn = document.createElement('button');
  clearLinksBtn.type = 'button';
  clearLinksBtn.className = 'btn-secondary-sm';
  clearLinksBtn.textContent = 'Clear Links';
  toolbar.append(nameInput, saveBtn, undoBtn, redoBtn, layoutBtn, connectBtn, clearLinksBtn);
  [undoBtn, redoBtn].forEach((btn) => {
    btn.style.width = '34px';
    btn.style.height = '34px';
    btn.style.padding = '0';
    btn.style.display = 'inline-flex';
    btn.style.alignItems = 'center';
    btn.style.justifyContent = 'center';
  });
  layoutBtn.style.display = 'inline-flex';
  layoutBtn.style.alignItems = 'center';
  layoutBtn.style.gap = '6px';
  connectBtn.style.display = 'none';
  clearLinksBtn.style.display = 'none';
  main.appendChild(toolbar);

  const runLogList = document.createElement('div');
  runLogList.style.cssText = 'display:flex;flex-direction:column;gap:8px;overflow:auto;min-height:0;flex:1;padding:10px;background:#071015;';

  const palette = document.createElement('div');
  palette.style.cssText = 'padding:10px 14px;border-bottom:1px solid var(--bg-3);display:flex;gap:8px;flex-wrap:wrap;';
  const baseNodeData = (item) => ({
    label: item?.label || 'Node',
    value: '',
    chatId: state.activeChatId || '',
    targetChatId: state.activeChatId || '',
    groupId: state.activeChatId || '',
    aiProvider: ['action_ai_generate', 'action_ai', 'action_ai_module'].includes(item?.type) ? 'openai' : '',
    logicMode: item?.type === 'condition_logic' ? 'advanced' : '',
    logicBlocks: item?.type === 'condition_logic' ? JSON.stringify([{ rules: [{ source: '{text}', operator: 'contains', match: '' }] }], null, 2) : '',
    eventType: FLOW_OBJECT_TRIGGER_TYPES.has(item?.type) ? normalizeObjectTriggerEventType(item.type) : '',
  });
  const baseNodeIdForType = (type) => String(type || 'node').replace(/^(action|condition|trigger)_/, '');
  const addFlowNode = (item) => openNewNodeSettings(item);
  const moreBtn = document.createElement('button');
  moreBtn.type = 'button';
  moreBtn.textContent = 'Add Node';
  moreBtn.style.cssText = 'background:var(--bg-2);border:1px solid var(--bg-4);color:var(--text-1);border-radius:999px;padding:7px 12px;font-size:11px;cursor:pointer;';
  moreBtn.onclick = () => openFlowNodePicker(addFlowNode);
  const logicQuickBtn = document.createElement('button');
  logicQuickBtn.type = 'button';
  logicQuickBtn.innerHTML = '<i class="bi bi-funnel"></i><span>Logic</span>';
  logicQuickBtn.title = 'Add Logic node';
  logicQuickBtn.style.cssText = 'background:rgba(245,158,11,.13);border:1px solid rgba(245,158,11,.45);color:#fcd34d;border-radius:999px;padding:7px 12px;font-size:11px;cursor:pointer;display:inline-flex;gap:6px;align-items:center;';
  logicQuickBtn.onclick = () => addFlowNode(FLOW_NODE_TYPES.find((item) => item.type === 'condition_logic') || { type: 'condition_logic', label: 'Logic' });
  const zoomOutBtn = document.createElement('button');
  zoomOutBtn.type = 'button';
  zoomOutBtn.title = 'Zoom out';
  zoomOutBtn.setAttribute('aria-label', 'Zoom out');
  zoomOutBtn.innerHTML = '<i class="bi bi-zoom-out"></i>';
  const zoomResetBtn = document.createElement('button');
  zoomResetBtn.type = 'button';
  zoomResetBtn.title = 'Reset zoom';
  zoomResetBtn.setAttribute('aria-label', 'Reset zoom');
  zoomResetBtn.textContent = '100%';
  const zoomInBtn = document.createElement('button');
  zoomInBtn.type = 'button';
  zoomInBtn.title = 'Zoom in';
  zoomInBtn.setAttribute('aria-label', 'Zoom in');
  zoomInBtn.innerHTML = '<i class="bi bi-zoom-in"></i>';
  const boxSelectBtn = document.createElement('button');
  boxSelectBtn.type = 'button';
  boxSelectBtn.title = 'Box select. You can also hold Ctrl and drag the canvas.';
  boxSelectBtn.setAttribute('aria-label', 'Box select');
  boxSelectBtn.setAttribute('aria-pressed', 'false');
  boxSelectBtn.innerHTML = '<i class="bi bi-bounding-box"></i>';
  boxSelectBtn.style.cssText = 'width:34px;height:32px;background:var(--bg-2);border:1px solid var(--bg-4);color:var(--text-1);border-radius:999px;display:inline-flex;align-items:center;justify-content:center;cursor:pointer;';
  [zoomOutBtn, zoomInBtn].forEach((btn) => {
    btn.style.cssText = 'width:34px;height:32px;background:var(--bg-2);border:1px solid var(--bg-4);color:var(--text-1);border-radius:999px;display:inline-flex;align-items:center;justify-content:center;cursor:pointer;';
  });
  zoomResetBtn.style.cssText = 'height:32px;min-width:52px;background:var(--bg-2);border:1px solid var(--bg-4);color:var(--text-1);border-radius:999px;padding:0 10px;font-size:11px;font-weight:700;display:inline-flex;align-items:center;justify-content:center;cursor:pointer;';
  palette.append(logicQuickBtn, moreBtn, zoomOutBtn, zoomResetBtn, zoomInBtn, boxSelectBtn);
  main.appendChild(palette);

  const workspace = document.createElement('div');
  workspace.style.cssText = 'flex:1;min-height:0;display:flex;';
  const canvasWrap = document.createElement('div');
  canvasWrap.style.cssText = 'flex:1;min-width:0;overflow:auto;background:radial-gradient(circle at 1px 1px, rgba(255,255,255,.09) 1px, transparent 0);background-size:24px 24px;cursor:grab;';
  const canvas = document.createElement('div');
  canvas.style.cssText = 'position:relative;width:1600px;height:1000px;';
  const edgesSvg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  edgesSvg.setAttribute('width', '1600');
  edgesSvg.setAttribute('height', '1000');
  edgesSvg.style.cssText = 'position:absolute;inset:0;pointer-events:auto;';
  canvas.appendChild(edgesSvg);
  // Rubber-band selection rect (hidden by default)
  const selectionRect = document.createElement('div');
  selectionRect.style.cssText = 'display:none;position:absolute;border:1.5px solid #00a884;background:rgba(0,168,132,0.08);border-radius:3px;pointer-events:none;z-index:10;';
  canvas.appendChild(selectionRect);
  canvasWrap.appendChild(canvas);
  const inspector = document.createElement('div');
  inspector.style.cssText = 'flex:1;overflow-y:auto;padding:8px;background:var(--bg-1);display:none;';
  workspace.append(canvasWrap);
  main.appendChild(workspace);

  function setBoxSelectArmed(next) {
    boxSelectArmed = !!next;
    boxSelectBtn.setAttribute('aria-pressed', boxSelectArmed ? 'true' : 'false');
    boxSelectBtn.style.background = boxSelectArmed ? 'rgba(0,168,132,.18)' : 'var(--bg-2)';
    boxSelectBtn.style.borderColor = boxSelectArmed ? '#00a884' : 'var(--bg-4)';
    boxSelectBtn.style.color = boxSelectArmed ? '#7dd3a7' : 'var(--text-1)';
    if (!panState) canvasWrap.style.cursor = boxSelectArmed ? 'crosshair' : 'grab';
  }
  boxSelectBtn.onclick = () => setBoxSelectArmed(!boxSelectArmed);

  function clampCanvasZoom(value) {
    const next = Number(value);
    return Math.min(1.8, Math.max(0.45, Number.isFinite(next) ? next : 1));
  }

  function updateZoomControls() {
    const pct = Math.round(canvasZoom * 100);
    zoomResetBtn.textContent = `${pct}%`;
    zoomOutBtn.disabled = canvasZoom <= 0.451;
    zoomInBtn.disabled = canvasZoom >= 1.799;
    [zoomOutBtn, zoomInBtn].forEach((btn) => {
      btn.style.opacity = btn.disabled ? '0.45' : '1';
      btn.style.cursor = btn.disabled ? 'not-allowed' : 'pointer';
    });
  }

  function setCanvasZoom(nextZoom, anchorEvent = null) {
    const next = clampCanvasZoom(nextZoom);
    if (Math.abs(next - canvasZoom) < 0.001) return;
    const rect = canvasWrap.getBoundingClientRect();
    const anchorX = anchorEvent ? anchorEvent.clientX - rect.left : canvasWrap.clientWidth / 2;
    const anchorY = anchorEvent ? anchorEvent.clientY - rect.top : canvasWrap.clientHeight / 2;
    const logicalX = (canvasWrap.scrollLeft + anchorX) / canvasZoom;
    const logicalY = (canvasWrap.scrollTop + anchorY) / canvasZoom;
    canvasZoom = next;
    canvas.style.zoom = String(canvasZoom);
    canvasWrap.scrollLeft = Math.max(0, (logicalX * canvasZoom) - anchorX);
    canvasWrap.scrollTop = Math.max(0, (logicalY * canvasZoom) - anchorY);
    updateZoomControls();
  }

  function canvasPointFromEvent(e) {
    const wrapRect = canvasWrap.getBoundingClientRect();
    return {
      x: (e.clientX - wrapRect.left + canvasWrap.scrollLeft) / canvasZoom,
      y: (e.clientY - wrapRect.top + canvasWrap.scrollTop) / canvasZoom,
    };
  }

  zoomOutBtn.onclick = () => setCanvasZoom(canvasZoom - 0.1);
  zoomInBtn.onclick = () => setCanvasZoom(canvasZoom + 0.1);
  zoomResetBtn.onclick = () => setCanvasZoom(1);
  updateZoomControls();

  // ── Flow Console Modal ────────────────────────────────────────────────────
  // Opens as a floating overlay so it doesn't squash the canvas.
  let flowConsoleOverlay = null;
  let flowConsoleLogs = null;

  function openFlowConsoleModal(flowName) {
    if (flowConsoleOverlay) { flowConsoleOverlay.remove(); flowConsoleOverlay = null; }
    const overlay = document.createElement('div');
    overlay.style.cssText = 'position:fixed;inset:0;z-index:9800;display:flex;align-items:center;justify-content:center;pointer-events:none;padding:14px;';
    const card = document.createElement('div');
    card.style.cssText = [
      'pointer-events:all',
      'width:min(820px,96vw)',
      'height:min(82vh,680px)',
      'display:flex',
      'flex-direction:column',
      'background:#0b141a',
      'border:1px solid #2a3942',
      'border-radius:10px',
      'box-shadow:0 28px 80px rgba(0,0,0,.7)',
      'overflow:hidden',
    ].join(';');

    const hdr = document.createElement('div');
    hdr.style.cssText = 'display:flex;align-items:center;gap:10px;padding:9px 12px;border-bottom:1px solid #1f2c34;flex-shrink:0;background:#0d1f26;';
    const titleWrap = document.createElement('div');
    titleWrap.style.cssText = 'flex:1;min-width:0;display:flex;align-items:center;gap:9px;';
    const icon = document.createElement('span');
    icon.innerHTML = '<i class="bi bi-terminal"></i>';
    icon.style.cssText = 'width:28px;height:28px;border:1px solid #1f4b38;border-radius:7px;display:inline-flex;align-items:center;justify-content:center;color:#00d4a0;background:#071c12;flex-shrink:0;';
    const textWrap = document.createElement('div');
    textWrap.style.cssText = 'min-width:0;';
    const title = document.createElement('div');
    title.textContent = 'Console';
    title.style.cssText = 'font-size:12px;font-weight:800;color:#e9edef;line-height:1.15;';
    const sub = document.createElement('div');
    sub.textContent = flowName || 'Flow';
    sub.style.cssText = 'font-size:10.5px;color:#6a8a9a;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:58vw;margin-top:1px;';
    textWrap.append(title, sub);
    titleWrap.append(icon, textWrap);
    const actions = document.createElement('div');
    actions.style.cssText = 'display:flex;align-items:center;gap:5px;flex-shrink:0;';
    const makeHeaderBtn = (titleText, iconClass) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.title = titleText;
      btn.setAttribute('aria-label', titleText);
      btn.innerHTML = `<i class="bi ${iconClass}"></i>`;
      btn.style.cssText = 'width:30px;height:28px;padding:0;border:1px solid #2a3942;background:#0b1920;color:#8aa4b0;border-radius:7px;display:inline-flex;align-items:center;justify-content:center;cursor:pointer;font-size:12px;';
      return btn;
    };
    const copyAllBtn = makeHeaderBtn('Copy full JSON', 'bi-braces');
    const copyVisibleBtn = makeHeaderBtn('Copy visible console', 'bi-clipboard');
    const clearBtn = makeHeaderBtn('Clear visible console', 'bi-trash');
    const closeBtn = makeHeaderBtn('Close', 'bi-x-lg');
    closeBtn.style.borderColor = 'transparent';
    closeBtn.style.background = 'transparent';
    actions.append(copyAllBtn, copyVisibleBtn, clearBtn, closeBtn);
    hdr.append(titleWrap, actions);

    const logs = document.createElement('div');
    logs.style.cssText = [
      'flex:1',
      'overflow-y:auto',
      'padding:10px',
      'font-size:11px',
      'font-family:"Consolas","Fira Mono","Cascadia Code",monospace',
      'line-height:1.45',
      'display:flex',
      'flex-direction:column',
      'gap:5px',
    ].join(';');

    card.append(hdr, logs);
    overlay.appendChild(card);
    document.body.appendChild(overlay);
    flowConsoleOverlay = overlay;
    flowConsoleLogs = logs;
    copyAllBtn.onclick = () => {
      const text = _lastConsoleData ? JSON.stringify(sanitizeAutomationDetail(_lastConsoleData), null, 2) : '(no run data yet)';
      try { navigator.clipboard.writeText(text).catch(() => {}); } catch {}
      copyAllBtn.innerHTML = '<i class="bi bi-check2"></i>';
      copyAllBtn.style.color = '#00a884';
      setTimeout(() => { copyAllBtn.innerHTML = '<i class="bi bi-braces"></i>'; copyAllBtn.style.color = '#8aa4b0'; }, 1200);
    };
    copyVisibleBtn.onclick = () => {
      const text = logs.innerText || '(console is empty)';
      try { navigator.clipboard.writeText(text).catch(() => {}); } catch {}
      copyVisibleBtn.innerHTML = '<i class="bi bi-check2"></i>';
      copyVisibleBtn.style.color = '#00a884';
      setTimeout(() => { copyVisibleBtn.innerHTML = '<i class="bi bi-clipboard"></i>'; copyVisibleBtn.style.color = '#8aa4b0'; }, 1200);
    };
    clearBtn.onclick = () => { logs.innerHTML = ''; _lastConsoleData = null; };
    closeBtn.onclick = () => { overlay.remove(); flowConsoleOverlay = null; flowConsoleLogs = null; };
    // Click outside card to close
    overlay.addEventListener('mousedown', (e) => { if (e.target === overlay) closeBtn.click(); });
    return logs;
  }

  // ── Helpers ──────────────────────────────────────────────────────────────
  function safePreview(val, maxLen = 400) {
    if (val == null) return '';
    try {
      const s = typeof val === 'object' ? JSON.stringify(val, null, 2) : String(val);
      return s.length > maxLen ? s.slice(0, maxLen) + '…' : s;
    } catch { return String(val); }
  }

  function fullDetailText(value) {
    if (value == null) return '';
    try {
      return typeof value === 'object' ? JSON.stringify(value, null, 2) : String(value);
    } catch {
      return String(value);
    }
  }

  function appendExpandableDetailText(container, value) {
    const text = fullDetailText(value) || '(empty)';
    const pre = document.createElement('div');
    pre.textContent = text;
    pre.style.cssText = 'white-space:pre-wrap;word-break:break-word;overflow-wrap:anywhere;min-width:0;';
    const needsToggle = text.length > 700 || text.split('\n').length > 10;
    if (needsToggle) {
      pre.style.maxHeight = '96px';
      pre.style.overflow = 'hidden';
    }
    container.appendChild(pre);
    if (!needsToggle) return;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = 'Read more';
    btn.style.cssText = 'margin-top:4px;background:none;border:0;color:#00d4a0;font-size:10px;font-weight:700;padding:0;cursor:pointer;';
    btn.onclick = (event) => {
      event.stopPropagation();
      const expanded = pre.dataset.expanded === '1';
      pre.dataset.expanded = expanded ? '0' : '1';
      pre.style.maxHeight = expanded ? '96px' : 'none';
      pre.style.overflow = expanded ? 'hidden' : 'visible';
      btn.textContent = expanded ? 'Read more' : 'Show less';
    };
    container.appendChild(btn);
  }

  function copyText(text) {
    try {
      navigator.clipboard.writeText(text).catch(() => {});
    } catch {}
  }

  function makeCopyBtn(label, getText) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = label;
    btn.style.cssText = 'background:none;border:1px solid #2a3942;color:#5c7a8a;border-radius:5px;padding:2px 8px;font-size:10px;cursor:pointer;white-space:nowrap;flex-shrink:0;';
    btn.title = 'Copy to clipboard';
    btn.onclick = (e) => {
      e.stopPropagation();
      copyText(getText());
      btn.textContent = 'Copied!';
      btn.style.color = '#00a884';
      setTimeout(() => { btn.textContent = label; btn.style.color = '#5c7a8a'; }, 1500);
    };
    return btn;
  }

  function makeKVTable(obj, keyColor, valColor) {
    const keys = Object.keys(obj).filter((k) => obj[k] != null && obj[k] !== '');
    if (!keys.length) return null;
    const table = document.createElement('div');
    table.style.cssText = 'display:grid;grid-template-columns:minmax(90px,max-content) 1fr;gap:1px 10px;';
    keys.forEach((k) => {
      const keyEl = document.createElement('div');
      keyEl.style.cssText = `color:${keyColor};font-size:10.5px;white-space:nowrap;padding:2px 0;font-family:inherit;`;
      keyEl.textContent = k;
      const valEl = document.createElement('div');
      valEl.style.cssText = `color:${valColor};font-size:10.5px;word-break:break-all;padding:2px 0;`;
      appendExpandableDetailText(valEl, obj[k]);
      table.append(keyEl, valEl);
    });
    return table;
  }

  function makeSection(title, color, obj, emptyMsg) {
    const wrap = document.createElement('div');
    wrap.style.cssText = 'display:flex;flex-direction:column;gap:3px;';
    const hdr = document.createElement('div');
    hdr.style.cssText = `font-size:10px;font-weight:700;color:${color};letter-spacing:.6px;padding-bottom:3px;border-bottom:1px solid #1a2d36;margin-bottom:3px;`;
    hdr.textContent = title;
    wrap.appendChild(hdr);
    const table = makeKVTable(obj, '#5c8a9a', color === '#4ade80' ? '#a8f0c6' : color === '#ef4444' ? '#fca5a5' : '#a8c5d0');
    if (table) {
      wrap.appendChild(table);
    } else {
      const empty = document.createElement('div');
      empty.style.cssText = 'color:#2a3942;font-size:10px;font-style:italic;';
      empty.textContent = emptyMsg || '(none)';
      wrap.appendChild(empty);
    }
    return wrap;
  }

  function fieldCount(obj) {
    return Object.keys(obj || {}).filter((key) => obj[key] != null && obj[key] !== '').length;
  }

  function formatMs(ms) {
    const value = Math.max(0, Number(ms || 0));
    if (value < 1000) return `${value}ms`;
    return `${(value / 1000).toFixed(value < 10000 ? 2 : 1)}s`;
  }

  function classifyDataSource(entry) {
    if (entry.source === 'trigger') return 'Manual/test trigger payload';
    if (entry.edge?.from) return `${entry.sourceNodeLabel || entry.sourceNodeId || entry.edge.from} -> ${entry.nodeLabel || entry.nodeId}`;
    return 'Flow context';
  }

  function summarizeExecution(entry) {
    const outputs = entry.outputs || {};
    const bits = [];
    if (entry.pass === false) bits.push('stopped');
    else bits.push('passed');
    if (outputs.responseStatus != null) bits.push(`HTTP ${outputs.responseStatus}`);
    if (outputs.responseOk != null) bits.push(outputs.responseOk ? 'response ok' : 'response failed');
    if (outputs.matched != null) bits.push(outputs.matched ? 'matched' : 'not matched');
    if (outputs.sentMessageId) bits.push(`sent ${outputs.sentMessageId}`);
    if (outputs.result != null && typeof outputs.result !== 'object') bits.push(String(outputs.result));
    return bits.join(' / ');
  }

  function makeDetailCard(title, subtitle = '', open = false) {
    const card = document.createElement('details');
    card.open = !!open;
    card.style.cssText = 'border:1px solid #1f2c34;border-radius:7px;background:#071219;overflow:hidden;flex-shrink:0;min-height:0;';
    const head = document.createElement('summary');
    head.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:10px;padding:7px 9px;border-bottom:1px solid #13232c;background:#0b1920;cursor:pointer;';
    const titleWrap = document.createElement('div');
    titleWrap.style.cssText = 'min-width:0;';
    const titleEl = document.createElement('div');
    titleEl.textContent = title;
    titleEl.style.cssText = 'font-size:10.5px;font-weight:800;color:#d1d7db;';
    titleWrap.appendChild(titleEl);
    if (subtitle) {
      const subEl = document.createElement('div');
      subEl.textContent = subtitle;
      subEl.style.cssText = 'font-size:9.5px;color:#6a8a9a;margin-top:1px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;';
      titleWrap.appendChild(subEl);
    }
    const body = document.createElement('div');
    body.style.cssText = [
      'padding:8px 9px',
      'max-height:min(25vh,210px)',
      'min-height:36px',
      'overflow:auto',
      'scrollbar-gutter:stable both-edges',
      'overscroll-behavior:contain',
    ].join(';');
    head.appendChild(titleWrap);
    card.append(head, body);
    return { card, body, head };
  }

  function makeFieldTable(rows, emptyText = 'No data') {
    const list = Array.isArray(rows) ? rows.filter(Boolean) : [];
    const wrap = document.createElement('div');
    wrap.style.cssText = 'display:flex;flex-direction:column;gap:3px;min-width:0;overflow:visible;';
    if (!list.length) {
      const empty = document.createElement('div');
      empty.textContent = emptyText;
      empty.style.cssText = 'font-size:10.5px;color:#4f6670;font-style:italic;';
      wrap.appendChild(empty);
      return wrap;
    }
    list.forEach((row) => {
      const line = document.createElement('div');
      line.style.cssText = 'display:grid;grid-template-columns:minmax(110px,180px) minmax(72px,110px) minmax(0,1fr);gap:7px;align-items:start;border-bottom:1px solid rgba(255,255,255,.04);padding:2px 0;min-width:0;';
      const name = document.createElement('div');
      name.textContent = row.name || row.from || '';
      name.style.cssText = 'font-size:10px;color:#77a4b6;word-break:break-word;';
      const source = document.createElement('div');
      source.textContent = row.source || row.to || row.type || '';
      source.style.cssText = 'font-size:9.5px;color:#5d7480;word-break:break-word;';
      const value = document.createElement('div');
      if (row.present === false) value.textContent = '(missing)';
      else appendExpandableDetailText(value, row.value);
      value.style.cssText = `font-size:10px;color:${row.present === false ? '#ef4444' : '#c5d4dc'};word-break:break-word;overflow-wrap:anywhere;white-space:pre-wrap;min-width:0;`;
      line.append(name, source, value);
      wrap.appendChild(line);
    });
    return wrap;
  }

  function maskAutomationSecret(key, value) {
    if (/api[_-]?key|token|secret|password/i.test(String(key || ''))) {
      const text = String(value || '');
      if (!text) return value;
      return text.length <= 8 ? '••••' : `${text.slice(0, 4)}••••${text.slice(-4)}`;
    }
    return value;
  }

  function sanitizeAutomationDetail(value, key = '') {
    if (value == null) return value;
    const masked = maskAutomationSecret(key, value);
    if (masked !== value) return masked;
    if (Array.isArray(value)) return value.map((item) => sanitizeAutomationDetail(item, key));
    if (typeof value === 'object') {
      const out = {};
      Object.entries(value).forEach(([childKey, childValue]) => {
        out[childKey] = sanitizeAutomationDetail(childValue, childKey);
      });
      return out;
    }
    return value;
  }

  function rowsFromObjectMasked(obj = {}, source = '') {
    return Object.keys(obj || {})
      .sort()
      .map((key) => ({
        name: key,
        source,
        value: maskAutomationSecret(key, obj[key]),
        present: obj[key] != null && obj[key] !== '',
      }));
  }

  function ownOutputRows(entry, expectedOutputs = []) {
    const own = entry.producedOutputs && typeof entry.producedOutputs === 'object'
      ? entry.producedOutputs
      : {};
    const rows = rowsForExpectedFields(expectedOutputs || [], own, 'own output');
    const seen = new Set(rows.map((row) => row.name));
    rowsFromObjectMasked(own, 'actual').forEach((row) => {
      if (!seen.has(row.name)) rows.push(row);
    });
    return rows;
  }

  function processingRows(entry) {
    const stages = Array.isArray(entry.stages) ? entry.stages : [];
    if (stages.length) {
      return stages.map((stage, index) => ({
        name: `${index + 1}. ${stage.stage || 'stage'}`,
        source: stage.status || 'runtime',
        value: stage.detail || stage.message || stage.value || '',
        present: true,
      }));
    }
    return [
      { name: '1. result', source: entry.pass === false ? 'stopped' : 'ok', value: entry.result || summarizeExecution(entry), present: !!(entry.result || summarizeExecution(entry)) },
    ];
  }

  function rowsFromObject(obj = {}, source = '') {
    return Object.keys(obj || {})
      .sort()
      .map((key) => ({
        name: key,
        source,
        value: obj[key],
        present: obj[key] != null && obj[key] !== '',
      }));
  }

  function rowsForExpectedFields(fields = [], data = {}, source = 'expected') {
    return (Array.isArray(fields) ? fields : []).map((field) => ({
      name: field,
      source,
      value: maskAutomationSecret(field, data?.[field]),
      present: Object.prototype.hasOwnProperty.call(data || {}, field),
    }));
  }

  function openExecutionDetailModal(entry) {
    const { overlay, card, header, body, close } = _mkOverlay({
      id: 'flowExecutionDetailOverlay',
      title: entry.nodeLabel || entry.nodeType || 'Node detail',
      subtitle: entry.nodeType || '',
      icon: entry.pass === false ? 'bi-x-circle' : 'bi-check-circle',
      wide: true,
      zIndex: 9900,
    });
    card.style.width = 'min(940px,96vw)';
    card.style.height = 'min(84vh,720px)';
    card.style.maxHeight = '84vh';
    body.style.cssText = 'padding:10px;overflow:auto;background:#050d12;display:flex;flex-direction:column;gap:8px;min-height:0;scrollbar-gutter:stable;overscroll-behavior:contain;';

    const copyBtn = document.createElement('button');
    copyBtn.type = 'button';
    copyBtn.className = 'btn-secondary-sm';
    copyBtn.title = 'Copy JSON';
    copyBtn.setAttribute('aria-label', 'Copy JSON');
    copyBtn.innerHTML = '<i class="bi bi-clipboard"></i>';
    copyBtn.style.cssText = 'width:34px;height:30px;padding:0;display:inline-flex;align-items:center;justify-content:center;';
    copyBtn.onclick = () => {
      copyText(JSON.stringify(sanitizeAutomationDetail(entry.raw || entry), null, 2));
      copyBtn.innerHTML = '<i class="bi bi-check2"></i>';
      setTimeout(() => { copyBtn.innerHTML = '<i class="bi bi-clipboard"></i>'; }, 1200);
    };
    const closeButton = header.querySelector('.overlay-close');
    if (closeButton) header.insertBefore(copyBtn, closeButton);
    else header.appendChild(copyBtn);

    const overview = makeDetailCard('Summary', entry.result || summarizeExecution(entry) || 'step result', true);
    overview.body.style.maxHeight = 'none';
    const statusGrid = document.createElement('div');
    statusGrid.style.cssText = 'display:grid;grid-template-columns:repeat(auto-fit,minmax(118px,1fr));gap:6px;';
    [
      ['Status', entry.pass === false ? 'Stopped / failed' : 'Passed'],
      ['Duration', formatMs(entry.durationMs)],
      ['Data source', classifyDataSource(entry)],
      ['Inputs', String(fieldCount(entry.resolvedInputs || entry.inputs))],
      ['Outputs', String(fieldCount(entry.producedOutputs || entry.outputs))],
      ['Maps', String((entry.outgoingMaps || []).reduce((sum, edge) => sum + (edge.mappedFields || []).length, 0))],
    ].forEach(([label, value]) => {
      const item = document.createElement('div');
      item.style.cssText = 'border:1px solid #13232c;border-radius:7px;background:#08151c;padding:7px 8px;min-width:0;';
      item.innerHTML = `<div style="font-size:9.5px;color:#6a8a9a;margin-bottom:2px;">${esc(label)}</div><div style="font-size:11px;color:#e9edef;word-break:break-word;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc(value)}</div>`;
      statusGrid.appendChild(item);
    });
    overview.body.appendChild(statusGrid);
    body.appendChild(overview.card);

    const expected = getNodeFields(entry.nodeType || '', entry.nodeLookup?.[entry.nodeId]?.data || null);
    const pathRows = [
      { name: 'node', source: 'full path', value: entry.nodeId ? `{${entry.nodeId}}` : '', present: !!entry.nodeId },
      { name: 'source', source: 'full path', value: entry.source === 'trigger' ? 'trigger payload' : (entry.sourceNodeId ? `{${entry.sourceNodeId}} -> {${entry.nodeId}}` : ''), present: true },
      { name: 'edge', source: 'full path', value: entry.edge?.from && entry.edge?.to ? `{${entry.edge.from}} -> {${entry.edge.to}}` : '(trigger start)', present: true },
    ];
    (expected.inputs || []).forEach((field) => {
      if (entry.nodeId) pathRows.push({ name: field, source: 'final input path', value: `{${entry.nodeId}.${field}}`, present: true });
    });
    (expected.outputs || []).forEach((field) => {
      if (entry.nodeId) pathRows.push({ name: field, source: 'own output path', value: `{${entry.nodeId}.${field}}`, present: true });
    });
    const precedence = makeDetailCard('Paths', 'fields you can reference from later nodes', false);
    precedence.body.appendChild(makeFieldTable(pathRows, 'No path data for this step.'));
    body.appendChild(precedence.card);

    const inputCount = fieldCount(entry.resolvedInputs || entry.inputs);
    const outputCount = fieldCount(entry.producedOutputs || entry.outputs);
    const finalInput = makeDetailCard('Input', 'resolved values used by this node', inputCount > 0);
    const expectedInputSet = new Set(expected.inputs || []);
    const finalInputRows = [
      ...rowsForExpectedFields(expected.inputs || [], entry.resolvedInputs || {}, 'resolved'),
      ...rowsFromObjectMasked(entry.resolvedInputs || {}, 'resolved extra').filter((row) => !expectedInputSet.has(row.name)),
    ];
    finalInput.body.appendChild(makeFieldTable(finalInputRows, 'This node has no configured or mapped inputs.'));
    body.appendChild(finalInput.card);

    const process = makeDetailCard('Runtime', 'node result and processing notes', true);
    process.body.appendChild(makeFieldTable(processingRows(entry), 'No processing detail was returned.'));
    body.appendChild(process.card);

    const output = makeDetailCard('Output', 'fields produced by this node', outputCount > 0);
    output.body.appendChild(makeFieldTable(ownOutputRows(entry, expected.outputs || []), 'This node produced no own output fields.'));
    body.appendChild(output.card);

    const maps = makeDetailCard('Next Maps', 'explicit values sent to following nodes', false);
    const mapRows = [];
    (entry.outgoingMaps || []).forEach((edge) => {
      const targetLabel = entry.nodeLookup?.[edge.to]?.label || edge.to || 'next';
      (edge.mappedFields || []).forEach((mapped) => {
        mapRows.push({
          name: `${mapped.from || '(blank)'} -> ${mapped.to || '(blank)'}`,
          source: targetLabel,
          value: mapped.value,
          present: mapped.present,
        });
      });
      if (!(edge.mappedFields || []).length) {
        mapRows.push({ name: '(no explicit map)', source: targetLabel, value: 'full context is available to the next node', present: true });
      }
    });
    maps.body.appendChild(makeFieldTable(mapRows, 'This node has no outgoing links.'));
    body.appendChild(maps.card);

    const raw = makeDetailCard('Raw JSON', 'complete runtime payload', false);
    raw.body.style.maxHeight = 'min(30vh,280px)';
    const pre = document.createElement('pre');
    pre.style.cssText = 'margin:0;white-space:pre-wrap;word-break:break-word;overflow-wrap:anywhere;font-size:10px;color:#a8c5d0;min-width:0;';
    pre.textContent = JSON.stringify(sanitizeAutomationDetail(entry.raw || entry), null, 2);
    raw.body.appendChild(pre);
    body.appendChild(raw.card);

    overlay.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') close();
    });
  }

  function writeConsole(entries = []) {
    const logs = flowConsoleLogs || openFlowConsoleModal('Flow');
    entries.forEach((entry) => {
      if (entry.block) {
        const pass = entry.pass !== false;
        const borderCol = pass ? '#1a3d2a' : '#4a1515';
        const bgCol = pass ? '#071c12' : '#1c0707';
        const row = document.createElement('button');
        row.type = 'button';
        row.style.cssText = `width:100%;border:1px solid ${borderCol};border-radius:7px;background:${bgCol};display:grid;grid-template-columns:auto minmax(0,1fr) auto auto;gap:7px;align-items:center;padding:7px 9px;text-align:left;cursor:pointer;color:inherit;min-height:42px;`;
        const dot = document.createElement('span');
        dot.style.cssText = `width:7px;height:7px;border-radius:999px;flex-shrink:0;background:${pass ? '#4ade80' : '#ef4444'};box-shadow:0 0 5px ${pass ? '#4ade8077' : '#ef444477'};`;
        const mainCol = document.createElement('div');
        mainCol.style.cssText = 'min-width:0;';
        const title = document.createElement('div');
        title.style.cssText = `font-size:11px;font-weight:800;color:${pass ? '#86efad' : '#fca5a5'};white-space:nowrap;overflow:hidden;text-overflow:ellipsis;`;
        title.textContent = `${entry.step || ''} ${entry.nodeLabel || entry.nodeType || 'Node'}`;
        const meta = document.createElement('div');
        meta.style.cssText = 'font-size:9.5px;color:#6a8a9a;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;margin-top:1px;';
        meta.textContent = `${entry.nodeType || 'node'} / ${entry.result || summarizeExecution(entry) || (pass ? 'ok' : 'skipped')}`;
        mainCol.append(title, meta);
        const metric = document.createElement('span');
        metric.textContent = `${fieldCount(entry.resolvedInputs || entry.inputs)} in / ${fieldCount(entry.producedOutputs || entry.outputs)} out / ${formatMs(entry.durationMs)}`;
        metric.style.cssText = 'font-size:9.5px;color:#a8c5d0;white-space:nowrap;border:1px solid #24414c;border-radius:999px;padding:2px 7px;background:#0b1920;max-width:180px;overflow:hidden;text-overflow:ellipsis;';
        const detail = document.createElement('span');
        detail.innerHTML = '<i class="bi bi-chevron-right"></i>';
        detail.style.cssText = 'color:#00d4a0;font-size:13px;white-space:nowrap;';
        row.append(dot, mainCol, metric, detail);
        row.onclick = () => openExecutionDetailModal(entry);
        logs.appendChild(row);
      } else {
        const row = document.createElement('div');
        row.style.cssText = `color:${entry.color || '#8696a0'};white-space:pre-wrap;word-break:break-word;font-size:${entry.bold ? '11px' : '10.5px'};padding:${entry.bold ? '4px 6px' : '2px 6px'};border-left:${entry.bold ? '2px solid currentColor' : '0'};background:${entry.bold ? 'rgba(255,255,255,.025)' : 'transparent'};border-radius:5px;${entry.bold ? 'font-weight:700;' : ''}`;
        row.textContent = entry.text || '';
        logs.appendChild(row);
      }
    });
    logs.scrollTop = logs.scrollHeight;
  }

  // Store last full run for "Copy All"
  let _lastConsoleData = null;
  let runLogLoadedForFlowId = null;
  let runLogLoadingSeq = 0;
  let runLogModalOverlay = null;
  let runLogModalFlowId = null;
  let pendingContextModalOverlay = null;
  let pendingContextModalFlowId = null;

  function buildConsoleNodeLookup(flow = getActiveFlow()) {
    const nodeLookup = {};
    const activeDefinition = flow?.definition || {};
    (Array.isArray(activeDefinition.nodes) ? activeDefinition.nodes : []).forEach((node) => {
      nodeLookup[node.id] = {
        id: node.id,
        type: node.type,
        label: node.data?.label || node.type,
        data: { ...(node.data || {}) },
      };
    });
    return nodeLookup;
  }

  function formatConsoleExecutionEntry(ex, index = 0, nodeLookup = buildConsoleNodeLookup()) {
    return {
      block: true,
      step: `[${index + 1}]`,
      nodeId:    ex.nodeId    || '',
      nodeType:  ex.nodeType  || '',
      nodeLabel: ex.nodeLabel || ex.nodeType || '',
      result:    ex.result    || '',
      pass:      ex.pass !== false,
      inputs:    ex.inputs   || {},
      context:   ex.context  || {},
      resolvedInputs: ex.resolvedInputs || {},
      producedOutputs: ex.producedOutputs || {},
      stages: Array.isArray(ex.stages) ? ex.stages : [],
      outputs:   ex.outputs  || {},
      edge:       ex.edge || null,
      outgoingMaps: Array.isArray(ex.outgoingMaps) ? ex.outgoingMaps : [],
      outputKeys: Array.isArray(ex.outputKeys) ? ex.outputKeys : Object.keys(ex.outputs || {}),
      source: ex.source || '',
      sourceNodeId: ex.sourceNodeId || '',
      sourceNodeType: ex.sourceNodeType || '',
      sourceNodeLabel: ex.sourceNodeLabel || '',
      startedAt: ex.startedAt || null,
      endedAt: ex.endedAt || null,
      durationMs: Number(ex.durationMs || 0),
      nodeLookup,
      raw: ex,
    };
  }

  function formatConsoleExecutionStageEntries(ex, index = 0) {
    const stages = Array.isArray(ex?.stages) ? ex.stages : [];
    return stages.map((stage, stageIndex) => {
      const status = String(stage?.status || '').toLowerCase();
      const failed = ['error', 'failed', 'stopped'].includes(status);
      const skipped = status === 'skipped';
      const detail = stage?.detail || stage?.message || stage?.value || '';
      return {
        text: `  [${index + 1}.${stageIndex + 1}] ${stage?.stage || 'stage'} ${stage?.status || 'done'}${detail ? ` - ${detail}` : ''}`,
        color: failed ? '#fca5a5' : (skipped ? '#f59e0b' : '#9bd7ff'),
      };
    });
  }

  function formatConsoleProgressEntries(ex, index = 0, nodeLookup = buildConsoleNodeLookup()) {
    return [
      formatConsoleExecutionEntry(ex, index, nodeLookup),
      ...formatConsoleExecutionStageEntries(ex, index),
    ];
  }

  function formatConsoleRunSummary(d, executions = []) {
    const ts = new Date().toTimeString().slice(0, 8);
    if (!d || !d.success) return [{ text: `[${ts}]  ✗  ${d?.message || 'Trigger failed'}`, color: '#ef4444' }];
    const data = d.data || d;
    if (data.status === 'noop') return [{ text: `[${ts}]  ○  Noop - ${data.reason || 'no matching trigger'}`, color: '#f59e0b' }];
    const list = Array.isArray(executions) && executions.length
      ? executions
      : (Array.isArray(data.executions) ? data.executions : []);
    const totalMs = list.reduce((sum, entry) => sum + Math.max(0, Number(entry.durationMs || 0)), 0);
    const passed = list.filter((entry) => entry.pass !== false).length;
    const failed = list.length - passed;
    const triggerCount = list.filter((entry) => entry.source === 'trigger').length;
    const entries = [{
      text: `[${ts}] ${data.triggerType || 'trigger'} - ${list.length} steps, ${passed} passed, ${failed} stopped, ${formatMs(totalMs)}`,
      color: '#00a884', bold: true,
    }];
    const firstStopped = list.find((entry) => entry.pass === false);
    if (firstStopped) {
      entries.push({
        text: `Stopped at ${firstStopped.nodeLabel || firstStopped.nodeType || firstStopped.nodeId || 'node'}: ${firstStopped.result || summarizeExecution(firstStopped) || 'condition did not pass'}`,
        color: '#f59e0b',
      });
    } else if (list.length) {
      entries.push({
        text: `Completed. ${Object.keys(data.outputs || data.finalOutputs || {}).length || 0} final fields. ${triggerCount || 0} trigger step(s), ${data.runs || 0} run(s).`,
        color: '#7dd3a7',
      });
    }
    if (!list.length) {
      entries.push({ text: '  (trigger matched — no downstream nodes executed)', color: '#2a3942' });
    }
    return entries;
  }

  function formatConsoleResult(d) {
    _lastConsoleData = d;
    const entries = [];
    const ts = new Date().toTimeString().slice(0, 8);
    if (!d || !d.success) {
      entries.push({ text: `[${ts}]  ✗  ${d?.message || 'Trigger failed'}`, color: '#ef4444' });
      return entries;
    }
    const data = d.data || d;
    if (data.status === 'noop') {
      entries.push({ text: `[${ts}]  ○  Noop — ${data.reason || 'no matching trigger'}`, color: '#f59e0b' });
      return entries;
    }
    const executions = Array.isArray(data.executions) ? data.executions : [];
    const nodeLookup = buildConsoleNodeLookup();
    entries.push(...formatConsoleRunSummary(d, executions));
    executions.forEach((ex, i) => {
      entries.push(formatConsoleExecutionEntry(ex, i, nodeLookup));
    });
    return entries;
  }

  async function readAutomationEventStream(response, onEvent) {
    if (!response?.body || typeof response.body.getReader !== 'function') {
      throw new Error('Streaming response is not available');
    }
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    const parseChunk = (chunk) => {
      buffer += chunk;
      const parts = buffer.split(/\r?\n\r?\n/);
      buffer = parts.pop() || '';
      parts.forEach((part) => {
        let event = 'message';
        const dataLines = [];
        part.split(/\r?\n/).forEach((line) => {
          if (line.startsWith('event:')) event = line.slice(6).trim() || 'message';
          else if (line.startsWith('data:')) dataLines.push(line.slice(5).trimStart());
        });
        if (!dataLines.length) return;
        let data = {};
        try { data = JSON.parse(dataLines.join('\n')); } catch { data = { raw: dataLines.join('\n') }; }
        onEvent?.(event, data);
      });
    };
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      parseChunk(decoder.decode(value, { stream: true }));
    }
    parseChunk(decoder.decode());
    if (buffer.trim()) parseChunk('\n\n');
  }

  async function runFlowWithLiveConsole(flow, body) {
    const nodeLookup = buildConsoleNodeLookup(flow);
    const executions = [];
    let finalResponse = null;
    const response = await apiFetch('/api/automation/flows/' + flow.id + '/trigger?stream=1', {
      method: 'POST',
      body: JSON.stringify(body),
      headers: { Accept: 'text/event-stream' },
    });
    const contentType = response.headers?.get?.('content-type') || '';
    if (!response.ok || !/text\/event-stream/i.test(contentType)) {
      let fallback = {};
      try { fallback = await response.json(); } catch {}
      throw new Error(fallback.message || `Trigger failed (${response.status})`);
    }
    await readAutomationEventStream(response, (event, payload) => {
      if (event === 'execution' && payload?.execution) {
        executions.push(payload.execution);
        _lastConsoleData = {
          success: true,
          data: {
            ...(finalResponse?.data || {}),
            executions: executions.slice(),
          },
        };
        writeConsole(formatConsoleProgressEntries(payload.execution, executions.length - 1, nodeLookup));
      } else if (event === 'result') {
        finalResponse = payload;
        if (finalResponse?.data && !Array.isArray(finalResponse.data.executions)) {
          finalResponse.data.executions = executions.slice();
        }
        _lastConsoleData = finalResponse;
        writeConsole(formatConsoleRunSummary(finalResponse, executions));
      } else if (event === 'error') {
        finalResponse = payload || { success: false, message: 'Trigger failed' };
        _lastConsoleData = finalResponse;
        writeConsole(formatConsoleRunSummary(finalResponse, executions));
      }
    });
    return finalResponse || { success: false, message: 'Trigger ended without a result' };
  }

  function formatRunLogTime(value) {
    const ms = Number(value || 0);
    if (!ms) return '';
    const date = new Date(ms);
    const now = new Date();
    const sameDay = date.toDateString() === now.toDateString();
    return sameDay
      ? date.toTimeString().slice(0, 8)
      : `${date.toLocaleDateString()} ${date.toTimeString().slice(0, 5)}`;
  }

  function renderAutomationRunLogs(logs = [], flow = null, emptyText = 'No saved runs yet.') {
    runLogList.innerHTML = '';
    if (!flow?.id) {
      const empty = document.createElement('span');
      empty.style.cssText = 'font-size:11px;color:#6a8a9a;white-space:nowrap;';
      empty.textContent = 'Select a flow to see saved runs.';
      runLogList.appendChild(empty);
      return;
    }
    if (!logs.length) {
      const empty = document.createElement('span');
      empty.style.cssText = 'font-size:11px;color:#6a8a9a;white-space:nowrap;';
      empty.textContent = emptyText;
      runLogList.appendChild(empty);
      return;
    }
    const head = document.createElement('div');
    head.style.cssText = 'display:grid;grid-template-columns:56px minmax(0,1fr) 78px 34px;gap:10px;align-items:center;padding:0 10px 2px;color:#6d8792;font-size:10px;text-transform:uppercase;font-weight:800;letter-spacing:0;flex-shrink:0;';
    head.innerHTML = '<span>Src</span><span>Run</span><span style="text-align:right;">Time</span><span></span>';
    runLogList.appendChild(head);
    logs.forEach((log) => {
      const pass = log.matched !== false && String(log.status || '').toLowerCase() !== 'error';
      const source = log.source || 'live';
      const status = String(log.status || (pass ? 'matched' : 'stopped')).toLowerCase();
      const row = document.createElement('div');
      row.style.cssText = `width:100%;box-sizing:border-box;border:1px solid ${pass ? '#1f4b38' : '#5d2424'};background:${pass ? '#082117' : '#240b0b'};border-radius:8px;display:grid;grid-template-columns:minmax(0,1fr) 32px;align-items:center;gap:8px;min-width:0;min-height:38px;overflow:hidden;flex-shrink:0;`;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.title = `${source} ${status} run #${log.id} - ${log.summary || 'open details'}`;
      btn.style.cssText = 'min-width:0;min-height:36px;box-sizing:border-box;border:0;background:transparent;color:var(--text-1);padding:7px 0 7px 10px;display:grid;grid-template-columns:56px minmax(0,1fr) 78px;align-items:center;gap:10px;cursor:pointer;font-size:11px;line-height:1.25;text-align:left;';
      const sourceChip = document.createElement('span');
      sourceChip.innerHTML = `<span style="width:7px;height:7px;border-radius:999px;background:${pass ? '#4ade80' : '#ef4444'};box-shadow:0 0 5px ${pass ? '#4ade8077' : '#ef444477'};display:inline-block;flex-shrink:0;"></span><span>${esc(source)}</span>`;
      sourceChip.style.cssText = `min-width:0;text-transform:uppercase;font-weight:800;color:${source === 'test' ? '#7dd3fc' : '#86efad'};font-size:10px;display:inline-flex;align-items:center;gap:6px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;`;
      const text = document.createElement('span');
      text.style.cssText = 'white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0;color:#d9e5e9;';
      text.textContent = `${status}${log.summary ? ` - ${log.summary}` : ''}`;
      const time = document.createElement('span');
      time.style.cssText = 'color:#8aa4b0;white-space:nowrap;flex-shrink:0;font-size:10.5px;text-align:right;';
      time.textContent = formatRunLogTime(log.createdAt);
      btn.append(sourceChip, text, time);
      btn.onclick = () => openAutomationRunLog(flow, log.id);
      const del = document.createElement('button');
      del.type = 'button';
      del.title = 'Delete run log';
      del.setAttribute('aria-label', 'Delete run log');
      del.innerHTML = '<i class="bi bi-trash3"></i>';
      del.style.cssText = 'width:28px;height:28px;box-sizing:border-box;border:1px solid rgba(239,68,68,.45);background:rgba(239,68,68,.08);color:#fca5a5;border-radius:7px;display:inline-flex;align-items:center;justify-content:center;cursor:pointer;font-size:11px;';
      del.onclick = (event) => {
        event.stopPropagation();
        void deleteAutomationRunLog(flow, log);
      };
      row.append(btn, del);
      runLogList.appendChild(row);
    });
  }

  async function loadAutomationRunLogs(flowId = activeFlowId, force = false) {
    const flow = flows.find((item) => String(item.id) === String(flowId));
    if (!flow?.id) {
      runLogLoadedForFlowId = null;
      renderAutomationRunLogs([], null);
      return;
    }
    if (!force && String(runLogLoadedForFlowId) === String(flow.id)) return;
    runLogLoadedForFlowId = flow.id;
    const seq = ++runLogLoadingSeq;
    runLogList.innerHTML = '<span style="font-size:11px;color:#6a8a9a;white-space:nowrap;">Loading runs...</span>';
    try {
      const response = await apiFetch(`/api/automation/flows/${encodeURIComponent(flow.id)}/logs?limit=50`);
      const data = await response.json().catch(() => ({}));
      if (seq !== runLogLoadingSeq) return;
      if (!response.ok || !data.success) throw new Error(data.message || 'Run logs failed');
      renderAutomationRunLogs(Array.isArray(data.data) ? data.data : [], flow);
    } catch (error) {
      if (seq !== runLogLoadingSeq) return;
      renderAutomationRunLogs([], flow, error?.message || 'Could not load saved runs.');
    }
  }

  function refreshAutomationRunLogs(flowId = activeFlowId) {
    runLogLoadedForFlowId = null;
    return loadAutomationRunLogs(flowId, true);
  }

  async function clearAutomationRunLogs(flow) {
    if (!flow?.id) return;
    if (!confirm('Delete all saved console runs for this flow?')) return;
    try {
      const response = await apiFetch(`/api/automation/flows/${encodeURIComponent(flow.id)}/logs`, { method: 'DELETE' });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.success) throw new Error(data.message || 'Clear logs failed');
      _lastConsoleData = null;
      if (flowConsoleLogs) flowConsoleLogs.innerHTML = '';
      showToast(data.message || 'Flow logs cleared');
      await refreshAutomationRunLogs(flow.id);
    } catch (error) {
      showToast(error?.message || 'Clear logs failed');
    }
  }

  async function deleteAutomationRunLog(flow, log) {
    if (!flow?.id || !log?.id) return;
    if (!confirm('Delete this saved console run?')) return;
    try {
      const response = await apiFetch(`/api/automation/flows/${encodeURIComponent(flow.id)}/logs/${encodeURIComponent(log.id)}`, { method: 'DELETE' });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.success) throw new Error(data.message || 'Delete run log failed');
      showToast(data.message || 'Run log deleted');
      await refreshAutomationRunLogs(flow.id);
    } catch (error) {
      showToast(error?.message || 'Delete run log failed', 2500, 'error');
    }
  }

  function openAutomationLogsModal(flow) {
    if (!flow?.id) return showToast('Select a flow first');
    if (runLogModalOverlay) runLogModalOverlay.remove();
    runLogModalFlowId = flow.id;
    const overlay = document.createElement('div');
    overlay.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.58);z-index:9200;display:flex;align-items:center;justify-content:center;padding:18px;';
    const modal = document.createElement('div');
    modal.style.cssText = 'width:min(760px,96vw);height:min(620px,90vh);background:var(--bg-1);border:1px solid var(--bg-4);border-radius:10px;box-shadow:0 20px 70px rgba(0,0,0,.45);display:flex;flex-direction:column;overflow:hidden;';
    const head = document.createElement('div');
    head.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:10px;padding:12px 14px;border-bottom:1px solid var(--bg-3);background:var(--bg-2);';
    const title = document.createElement('div');
    title.style.cssText = 'min-width:0;';
    title.innerHTML = `<div style="font-weight:800;color:var(--text-1);font-size:13px;"><i class="bi bi-clock-history" style="color:#00a884;"></i> Logs</div><div style="font-size:11px;color:var(--text-2);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc(flow.name || flow.id || 'Flow')}</div>`;
    const actions = document.createElement('div');
    actions.style.cssText = 'display:flex;align-items:center;gap:6px;flex-shrink:0;';
    const refreshBtn = document.createElement('button');
    refreshBtn.type = 'button';
    refreshBtn.className = 'btn-secondary-sm';
    refreshBtn.title = 'Refresh logs';
    refreshBtn.setAttribute('aria-label', 'Refresh logs');
    refreshBtn.innerHTML = '<i class="bi bi-arrow-clockwise"></i>';
    const clearSavedBtn = document.createElement('button');
    clearSavedBtn.type = 'button';
    clearSavedBtn.className = 'btn-secondary-sm';
    clearSavedBtn.title = 'Clear saved runs';
    clearSavedBtn.setAttribute('aria-label', 'Clear saved runs');
    clearSavedBtn.innerHTML = '<i class="bi bi-trash"></i>';
    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'btn-secondary-sm';
    closeBtn.title = 'Close';
    closeBtn.setAttribute('aria-label', 'Close');
    closeBtn.innerHTML = '<i class="bi bi-x-lg"></i>';
    [refreshBtn, clearSavedBtn, closeBtn].forEach((btn) => {
      btn.style.width = '32px';
      btn.style.height = '30px';
      btn.style.padding = '0';
      btn.style.display = 'inline-flex';
      btn.style.alignItems = 'center';
      btn.style.justifyContent = 'center';
    });
    clearSavedBtn.style.borderColor = 'rgba(239,68,68,.5)';
    clearSavedBtn.style.color = '#fca5a5';
    actions.append(refreshBtn, clearSavedBtn, closeBtn);
    head.append(title, actions);
    modal.append(head, runLogList);
    overlay.appendChild(modal);
    document.body.appendChild(overlay);
    runLogModalOverlay = overlay;
    const close = () => {
      if (runLogModalOverlay === overlay) {
        overlay.remove();
        runLogModalOverlay = null;
        runLogModalFlowId = null;
      }
    };
    closeBtn.onclick = close;
    refreshBtn.onclick = () => { void refreshAutomationRunLogs(flow.id); };
    clearSavedBtn.onclick = () => { void clearAutomationRunLogs(flow); };
    overlay.onclick = (event) => { if (event.target === overlay) close(); };
    overlay.addEventListener('keydown', (event) => { if (event.key === 'Escape') close(); });
    void refreshAutomationRunLogs(flow.id);
  }

  function summarizePendingContextPayload(payload = {}) {
    const pending = payload?.pendingIntent && typeof payload.pendingIntent === 'object' ? payload.pendingIntent : {};
    const missingFields = Array.isArray(payload?.missing)
      ? payload.missing.join(', ')
      : (Array.isArray(payload?.missing?.fields) ? payload.missing.fields.join(', ') : '');
    const parts = [
      payload?.route || pending?.route,
      payload?.pendingType || pending?.type,
      missingFields,
      payload?.pendingText || pending?.text || payload?.lastText,
    ].map((part) => String(part || '').trim()).filter(Boolean);
    return parts.join(' / ') || 'saved follow-up';
  }

  function pendingContextEntryKey(entry = {}) {
    return JSON.stringify({
      chatId: entry.chat_id || entry.chatId || '',
      senderKey: entry.sender_key || entry.senderKey || '',
      contextKey: entry.context_key || entry.contextKey || 'default',
    });
  }

  async function deleteFlowPendingContexts(flow, entries = []) {
    if (!flow?.id) return false;
    const bodyEntries = (Array.isArray(entries) ? entries : [])
      .map((entry) => ({
        chatId: entry.chat_id || entry.chatId || '',
        senderKey: entry.sender_key || entry.senderKey || '',
        contextKey: entry.context_key || entry.contextKey || 'default',
      }))
      .filter((entry) => entry.chatId && entry.senderKey && entry.contextKey);
    try {
      const response = await apiFetch(`/api/automation/flows/${encodeURIComponent(flow.id)}/contexts`, {
        method: 'DELETE',
        body: JSON.stringify(bodyEntries.length ? { entries: bodyEntries } : {}),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.success) throw new Error(data.message || 'Delete pending contexts failed');
      showToast(data.message || 'Pending contexts deleted');
      return true;
    } catch (error) {
      showToast(error?.message || 'Delete pending contexts failed');
      return false;
    }
  }

  async function loadFlowPendingContexts(flow) {
    if (!flow?.id) return [];
    const response = await apiFetch(`/api/automation/flows/${encodeURIComponent(flow.id)}/contexts`);
    const data = await response.json().catch(() => ({}));
    if (!response.ok || !data.success) throw new Error(data.message || 'Pending context load failed');
    return Array.isArray(data.data) ? data.data : [];
  }

  function openFlowPendingContextsModal(flow) {
    if (!flow?.id) return showToast('Select a flow first');
    if (pendingContextModalOverlay) pendingContextModalOverlay.remove();
    pendingContextModalFlowId = flow.id;

    const overlay = document.createElement('div');
    overlay.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.58);z-index:9300;display:flex;align-items:center;justify-content:center;padding:18px;';
    const modal = document.createElement('div');
    modal.style.cssText = 'width:min(880px,96vw);height:min(660px,90vh);background:var(--bg-1);border:1px solid var(--bg-4);border-radius:10px;box-shadow:0 20px 70px rgba(0,0,0,.45);display:flex;flex-direction:column;overflow:hidden;';
    const head = document.createElement('div');
    head.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:10px;padding:12px 14px;border-bottom:1px solid var(--bg-3);background:var(--bg-2);';
    const title = document.createElement('div');
    title.style.cssText = 'min-width:0;';
    title.innerHTML = `<div style="font-weight:800;color:var(--text-1);font-size:13px;"><i class="bi bi-inboxes" style="color:#00a884;"></i> Pending Contexts</div><div style="font-size:11px;color:var(--text-2);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc(flow.name || flow.id || 'Flow')}</div>`;
    const actions = document.createElement('div');
    actions.style.cssText = 'display:flex;align-items:center;gap:6px;flex-shrink:0;';
    const selectedCount = document.createElement('span');
    selectedCount.style.cssText = 'font-size:10px;color:var(--text-2);min-width:76px;text-align:right;';
    const refreshBtn = document.createElement('button');
    refreshBtn.type = 'button';
    refreshBtn.className = 'btn-secondary-sm';
    refreshBtn.title = 'Refresh pending contexts';
    refreshBtn.setAttribute('aria-label', 'Refresh pending contexts');
    refreshBtn.innerHTML = '<i class="bi bi-arrow-clockwise"></i>';
    const clearAllBtn = document.createElement('button');
    clearAllBtn.type = 'button';
    clearAllBtn.className = 'btn-secondary-sm';
    clearAllBtn.title = 'Clear all pending contexts';
    clearAllBtn.setAttribute('aria-label', 'Clear all pending contexts');
    clearAllBtn.innerHTML = '<i class="bi bi-trash"></i>';
    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'btn-secondary-sm';
    closeBtn.title = 'Close';
    closeBtn.setAttribute('aria-label', 'Close');
    closeBtn.innerHTML = '<i class="bi bi-x-lg"></i>';
    [refreshBtn, clearAllBtn, closeBtn].forEach((btn) => {
      btn.style.width = '32px';
      btn.style.height = '30px';
      btn.style.padding = '0';
      btn.style.display = 'inline-flex';
      btn.style.alignItems = 'center';
      btn.style.justifyContent = 'center';
    });
    clearAllBtn.style.borderColor = 'rgba(239,68,68,.5)';
    clearAllBtn.style.color = '#fca5a5';
    actions.append(selectedCount, refreshBtn, clearAllBtn, closeBtn);
    head.append(title, actions);

    const list = document.createElement('div');
    list.style.cssText = 'display:flex;flex-direction:column;gap:8px;overflow:auto;min-height:0;flex:1;padding:12px;';
    modal.append(head, list);
    overlay.appendChild(modal);
    document.body.appendChild(overlay);
    pendingContextModalOverlay = overlay;

    let entries = [];
    const setBusy = (busy) => {
      [refreshBtn, clearAllBtn].forEach((btn) => { btn.disabled = !!busy; });
    };
    const updateSelectedCount = () => {
      selectedCount.textContent = `${entries.length} total`;
      clearAllBtn.disabled = entries.length === 0;
    };
    const render = () => {
      list.innerHTML = '';
      if (!entries.length) {
        const empty = document.createElement('div');
        empty.style.cssText = 'padding:28px 12px;border:1px dashed var(--bg-4);border-radius:9px;color:var(--text-2);font-size:12px;text-align:center;';
        empty.textContent = 'No pending follow-up context for this flow.';
        list.appendChild(empty);
        updateSelectedCount();
        return;
      }
      const header = document.createElement('div');
      header.style.cssText = 'display:grid;grid-template-columns:minmax(120px,.85fr) minmax(160px,1fr) 116px 98px 32px;gap:8px;align-items:center;padding:0 8px;color:#5f7884;font-size:9.5px;text-transform:uppercase;font-weight:800;';
      header.innerHTML = '<span>Context</span><span>Scope</span><span>Updated</span><span>Expires</span><span></span>';
      list.appendChild(header);
      entries.forEach((entry) => {
        const payload = entry.payload && typeof entry.payload === 'object' ? entry.payload : {};
        const row = document.createElement('div');
        row.style.cssText = 'display:grid;grid-template-columns:minmax(120px,.85fr) minmax(160px,1fr) 116px 98px 32px;gap:8px;align-items:center;border:1px solid var(--bg-3);background:var(--bg-2);border-radius:8px;padding:8px;min-width:0;';
        const context = document.createElement('div');
        context.style.cssText = 'min-width:0;';
        context.innerHTML = `<div style="font-size:11px;font-weight:800;color:#9bd7ff;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(entry.context_key || entry.contextKey || 'default')}</div><div style="font-size:10px;color:var(--text-2);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(summarizePendingContextPayload(payload))}</div>`;
        const scope = document.createElement('div');
        scope.style.cssText = 'min-width:0;';
        scope.innerHTML = `<div style="font-size:10.5px;color:var(--text-1);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="${esc(entry.chat_id || entry.chatId || '')}">${esc(entry.chat_id || entry.chatId || '-')}</div><div style="font-size:10px;color:var(--text-2);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="${esc(entry.sender_key || entry.senderKey || '')}">${esc(entry.sender_key || entry.senderKey || '-')}</div>`;
        const updated = document.createElement('div');
        updated.style.cssText = 'font-size:10px;color:var(--text-2);white-space:nowrap;';
        updated.textContent = formatRunLogTime(entry.updated_at || entry.updatedAt) || '-';
        const expires = document.createElement('div');
        expires.style.cssText = 'font-size:10px;color:var(--text-2);white-space:nowrap;';
        expires.textContent = formatRunLogTime(entry.expires_at || entry.expiresAt) || '-';
        const del = document.createElement('button');
        del.type = 'button';
        del.className = 'btn-secondary-sm';
        del.title = 'Delete context';
        del.setAttribute('aria-label', 'Delete context');
        del.innerHTML = '<i class="bi bi-trash3"></i>';
        del.style.cssText = 'width:28px;height:28px;padding:0;display:inline-flex;align-items:center;justify-content:center;color:#fca5a5;border-color:rgba(239,68,68,.5);';
        del.onclick = async () => {
          if (await deleteFlowPendingContexts(flow, [entry])) refresh();
        };
        row.append(context, scope, updated, expires, del);
        list.appendChild(row);
      });
      updateSelectedCount();
    };
    const refresh = async () => {
      setBusy(true);
      list.innerHTML = '<div style="font-size:11px;color:var(--text-2);padding:8px;">Loading pending contexts...</div>';
      try {
        entries = await loadFlowPendingContexts(flow);
        render();
      } catch (error) {
        entries = [];
        list.innerHTML = `<div style="padding:20px 12px;border:1px dashed rgba(239,68,68,.45);border-radius:9px;color:#fca5a5;font-size:12px;text-align:center;">${esc(error?.message || 'Could not load pending contexts.')}</div>`;
        updateSelectedCount();
      } finally {
        setBusy(false);
        updateSelectedCount();
      }
    };
    const close = () => {
      if (pendingContextModalOverlay === overlay) {
        overlay.remove();
        pendingContextModalOverlay = null;
        pendingContextModalFlowId = null;
      }
    };
    closeBtn.onclick = close;
    refreshBtn.onclick = () => { void refresh(); };
    clearAllBtn.onclick = async () => {
      if (!entries.length || !confirm('Delete all pending follow-up context for this flow?')) return;
      if (await deleteFlowPendingContexts(flow, [])) {
        refresh();
      }
    };
    overlay.onclick = (event) => { if (event.target === overlay) close(); };
    overlay.addEventListener('keydown', (event) => { if (event.key === 'Escape') close(); });
    void refresh();
  }

  async function openAutomationRunLog(flow, logId) {
    if (!flow?.id || !logId) return;
    try {
      const response = await apiFetch(`/api/automation/flows/${encodeURIComponent(flow.id)}/logs/${encodeURIComponent(logId)}`);
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.success) throw new Error(data.message || 'Run log failed');
      const log = data.data || {};
      _lastConsoleData = { success: true, data: log };
      openFlowConsoleModal(`${flow.name || log.flowName || 'Flow'} / ${log.source || 'run'} #${log.id || logId}`);
      const when = formatRunLogTime(log.createdAt);
      writeConsole([
        {
          text: `[${when || new Date().toTimeString().slice(0, 8)}] Saved ${log.source || 'run'} / ${log.triggerType || 'trigger'} / ${log.summary || log.status || 'run'}`,
          color: log.matched === false ? '#ef4444' : '#00a884',
          bold: true,
        },
        {
          text: `${log.chatId || '-'}${log.sender ? ` / ${log.sender}` : ''}`,
          color: '#6a8a9a',
        },
      ]);
      writeConsole(formatConsoleResult({ success: true, data: log.result || {} }));
    } catch (error) {
      showToast(error?.message || 'Run log failed');
    }
  }

  let blockPopup = null;
  let blockPopupBody = null;
  let automationContextMenu = null;
  let selectedBlockTab = 'settings';

  function applyLayout() {
    const compact = (root.clientWidth || window.innerWidth || 0) < 900;
    root.style.flexDirection = compact ? 'column' : 'row';
    sidebar.style.width = compact ? '100%' : '320px';
    sidebar.style.height = compact ? '230px' : 'auto';
    sidebar.style.borderRight = compact ? 'none' : '1px solid var(--bg-3)';
    sidebar.style.borderBottom = compact ? '1px solid var(--bg-3)' : 'none';
    canvasWrap.style.minHeight = compact ? '360px' : '0';
  }

  function closeBlockPopup() {
    if (blockPopup) {
      blockPopup.remove();
      blockPopup = null;
      blockPopupBody = null;
    }
  }

  function closeAutomationContextMenu() {
    if (automationContextMenu) {
      automationContextMenu.remove();
      automationContextMenu = null;
    }
  }

  function openAutomationContextMenu(items, x, y) {
    closeAutomationContextMenu();
    const menu = document.createElement('div');
    menu.className = 'automation-context-menu';
    menu.style.cssText = 'position:fixed;z-index:9700;min-width:168px;background:var(--bg-1);border:1px solid var(--bg-4);border-radius:8px;box-shadow:0 14px 40px rgba(0,0,0,.42);padding:4px;';
    items.filter(Boolean).forEach((item) => {
      if (item.separator) {
        const sep = document.createElement('div');
        sep.style.cssText = 'height:1px;background:var(--bg-3);margin:4px 2px;';
        menu.appendChild(sep);
        return;
      }
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.innerHTML = `${item.icon ? `<i class="bi ${item.icon}" style="width:15px;"></i>` : '<span style="width:15px;"></span>'}<span>${esc(item.label)}</span>`;
      btn.style.cssText = `width:100%;display:flex;align-items:center;gap:8px;background:none;border:none;border-radius:6px;padding:7px 8px;font-size:11px;text-align:left;color:${item.danger ? '#ef4444' : 'var(--text-1)'};cursor:pointer;`;
      btn.onmouseenter = () => { btn.style.background = 'var(--bg-2)'; };
      btn.onmouseleave = () => { btn.style.background = 'none'; };
      btn.onclick = async (event) => {
        event.stopPropagation();
        closeAutomationContextMenu();
        await item.onClick?.();
      };
      menu.appendChild(btn);
    });
    document.body.appendChild(menu);
    const rect = menu.getBoundingClientRect();
    const left = Math.min(Math.max(8, x), Math.max(8, window.innerWidth - rect.width - 8));
    const top = Math.min(Math.max(8, y), Math.max(8, window.innerHeight - rect.height - 8));
    menu.style.left = `${left}px`;
    menu.style.top = `${top}px`;
    automationContextMenu = menu;
  }

  function openBlockPopup(preferredTab = null) {
    const flow = getActiveFlow();
    const node = flow?.definition?.nodes?.find((item) => item.id === selectedNodeId) || null;
    if (!node) return closeBlockPopup();
    if (preferredTab) selectedBlockTab = preferredTab;
    closeBlockPopup();
    blockPopup = document.createElement('div');
    blockPopup.className = 'automation-block-popup';
    blockPopup.style.cssText = 'position:fixed;inset:0;z-index:9600;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,.28);';
    const card = document.createElement('div');
    card.style.cssText = 'width:min(500px,94vw);height:min(84vh,680px);max-height:min(84vh,680px);display:flex;flex-direction:column;background:var(--bg-1);border:1px solid var(--bg-4);border-radius:9px;box-shadow:0 18px 60px rgba(0,0,0,.45);overflow:hidden;';
    const hdr = document.createElement('div');
    const meta = FLOW_NODE_TYPES.find((item) => item.type === node.type);
    hdr.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:10px;padding:9px 10px;border-bottom:1px solid var(--bg-3);background:var(--bg-1);';
    const headerMeta = document.createElement('div');
    headerMeta.style.cssText = 'display:flex;align-items:center;gap:9px;min-width:0;';
    const nodeMark = document.createElement('span');
    nodeMark.style.cssText = `width:10px;height:34px;border-radius:999px;background:${meta?.color || '#64748b'};flex-shrink:0;`;
    const nodeTitle = document.createElement('div');
    nodeTitle.style.cssText = 'min-width:0;';
    nodeTitle.innerHTML = `<div style="font-size:13px;font-weight:700;color:var(--text-1);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc(node.data?.label || meta?.label || node.type)}</div><div style="display:flex;gap:6px;align-items:center;margin-top:2px;min-width:0;"><span style="font-size:10px;color:var(--text-2);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc(node.type)}</span><span style="font-family:ui-monospace,Consolas,monospace;font-size:10px;color:#9bd7ff;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;" title="${esc(node.id || '')}">{${esc(node.id || '')}}</span></div>`;
    headerMeta.append(nodeMark, nodeTitle);
    hdr.appendChild(headerMeta);
    const headerActions = document.createElement('div');
    headerActions.style.cssText = 'display:flex;align-items:center;gap:6px;flex-shrink:0;';
    const copyIdBtn = document.createElement('button');
    copyIdBtn.type = 'button';
    copyIdBtn.title = 'Copy node variable prefix';
    copyIdBtn.setAttribute('aria-label', 'Copy node ID');
    copyIdBtn.innerHTML = '<i class="bi bi-copy"></i>';
    copyIdBtn.style.cssText = 'width:30px;height:30px;background:var(--bg-2);border:1px solid var(--bg-4);border-radius:7px;color:var(--text-1);cursor:pointer;display:inline-flex;align-items:center;justify-content:center;';
    copyIdBtn.onclick = () => copyText(`{${node.id}}`);
    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.innerHTML = '&times;';
    closeBtn.style.cssText = 'background:none;border:none;color:var(--text-2);font-size:22px;line-height:1;cursor:pointer;';
    closeBtn.onclick = closeBlockPopup;
    headerActions.append(copyIdBtn, closeBtn);
    hdr.appendChild(headerActions);
    blockPopupBody = document.createElement('div');
    blockPopupBody.style.cssText = 'display:flex;flex-direction:column;min-height:0;flex:1;overflow:hidden;padding:7px;';
    inspector.style.display = 'flex';
    inspector.style.flexDirection = 'column';
    inspector.style.minHeight = '0';
    inspector.style.flex = '1';
    inspector.style.overflow = 'hidden';
    inspector.style.padding = '0';
    blockPopupBody.appendChild(inspector);
    card.append(hdr, blockPopupBody);
    blockPopup.appendChild(card);
    blockPopup.onclick = (e) => { if (e.target === blockPopup) closeBlockPopup(); };
    document.body.appendChild(blockPopup);
  }

  function openEdgeSettings(edge) {
    const flow = getActiveFlow();
    if (!flow || !edge) return;
    const fromNode = flow.definition.nodes.find((item) => item.id === edge.from);
    const toNode = flow.definition.nodes.find((item) => item.id === edge.to);
    if (!fromNode || !toNode) return;
    connectFromId = null;
    connectFromBranch = '';
    reconnectEdge = null;
    openConnectionSettingsPopup(edge);
  }

  function getFlowNodeTitle(node) {
    const meta = FLOW_NODE_TYPES.find((item) => item.type === node?.type);
    return node ? (node.data?.label || meta?.label || node.type || node.id || 'Node') : 'Node';
  }
  function getFlowNodeTypeDetail(node) {
    if (!node) return '';
    if (node.type === 'trigger_event' || FLOW_OBJECT_TRIGGER_TYPES.has(node.type)) {
      const selectedEventType = node.type === 'trigger_event'
        ? (node.data?.eventType || 'trigger_incoming_message')
        : normalizeObjectTriggerEventType(node.type, node.data?.eventType);
      const selected = FLOW_EVENT_OPTIONS.find((item) => item.value === selectedEventType);
      return selected?.label || selectedEventType || node.type;
    }
    return node.type || '';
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
      if (isList) fields.push(`${target}Count`, `${target}Shown`, `${target}Remaining`);
    });
    return [...new Set(fields)];
  }

  function openConnectionSettingsPopup(edge) {
    const flow = getActiveFlow();
    if (!flow || !edge) return;
    const fromNode = flow.definition.nodes.find((item) => item.id === edge.from);
    const toNode = flow.definition.nodes.find((item) => item.id === edge.to);
    if (!fromNode || !toNode) return;
    closeBlockPopup();

    const fromMeta = FLOW_NODE_TYPES.find((item) => item.type === fromNode.type);
    const toMeta = FLOW_NODE_TYPES.find((item) => item.type === toNode.type);
    const fromFields = getNodeFields(fromNode.type, fromNode.data).outputs || [];
    const toFields = getNodeFields(toNode.type, toNode.data).inputs || [];
    const isConditionSource = String(fromNode.type || '').startsWith('condition_');
    const isTriggerSource = String(fromNode.type || '').startsWith('trigger_');
    const sourceSuggestions = [
      ...fromFields,
      ...fromFields.map((field) => `{${fromNode.id}.${field}}`),
      ...getUpstreamVariableTokensForNode(flow, toNode.id),
    ].filter(Boolean);
    const mapMode = (item = {}) => {
      const mode = String(item?.mode || item?.mapType || '').trim().toLowerCase();
      if (mode === 'field') return 'field';
      if (mode === 'list') return 'list';
      if (mode === 'value') return 'value';
      if (String(item?.listFields || item?.formatFields || item?.listTemplate || item?.rowTemplate || item?.listLimit || item?.limit || '').trim()) return 'list';
      if (Object.prototype.hasOwnProperty.call(item || {}, 'value') && !String(item?.from || '').trim()) return 'value';
      return 'field';
    };
    const normalizeMapping = (item = {}) => {
      const mode = mapMode(item);
      return {
        mode,
        from: String(item.from || '').trim(),
        value: item.value == null ? '' : String(item.value),
        to: String(item.to || '').trim(),
        listFields: String(item.listFields || item.formatFields || '').trim(),
        listTemplate: String(item.listTemplate || item.rowTemplate || '').trim(),
        listLimit: String(item.listLimit || item.limit || '10').trim() || '10',
      };
    };
    let mappings = Array.isArray(edge.fieldMap) ? edge.fieldMap.map(normalizeMapping) : [];
    let branchWhen = normalizeFlowEdgeBranch(edge) || (isConditionSource ? 'true' : 'always');
    let stopAfterLink = isStoppedFlowEdge(edge);

    const { card, body, close } = _mkOverlay({
      id: 'automationConnectionSettingsOverlay',
      title: 'Connection settings',
      icon: 'bi-diagram-3',
      zIndex: 9700,
    });
    card.style.width = 'min(620px,94vw)';
    card.style.maxHeight = 'min(86vh,700px)';
    body.style.cssText = 'padding:10px;overflow:auto;';

    const top = document.createElement('div');
    top.style.cssText = 'border:1px solid var(--bg-3);border-radius:8px;background:var(--bg-2);padding:8px;display:flex;flex-direction:column;gap:7px;margin-bottom:8px;';
    const route = document.createElement('div');
    route.style.cssText = 'display:grid;grid-template-columns:minmax(0,1fr) 22px minmax(0,1fr);gap:6px;align-items:center;';
    const nodePill = (node, meta) => {
      const pill = document.createElement('div');
      pill.style.cssText = 'min-width:0;border:1px solid var(--bg-4);border-radius:7px;background:var(--bg-1);padding:6px 7px;display:grid;grid-template-columns:7px minmax(0,1fr);gap:6px;align-items:center;';
      const mark = document.createElement('span');
      mark.style.cssText = `width:7px;height:25px;border-radius:99px;background:${meta?.color || '#64748b'};`;
      const copy = document.createElement('div');
      copy.style.cssText = 'min-width:0;';
      const detail = getFlowNodeTypeDetail(node);
      copy.innerHTML = `<div style="font-size:12px;font-weight:700;color:var(--text-1);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc(getFlowNodeTitle(node))}</div><div style="font-size:10px;color:var(--text-2);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc(detail || '')}</div>`;
      pill.append(mark, copy);
      return pill;
    };
    const arrow = document.createElement('div');
    arrow.innerHTML = '<i class="bi bi-arrow-right"></i>';
    arrow.style.cssText = 'color:#7dd3a7;font-size:15px;';
    route.append(nodePill(fromNode, fromMeta), arrow, nodePill(toNode, toMeta));
    top.appendChild(route);
    const routeCard = document.createElement('div');
    routeCard.style.cssText = 'display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:7px;';
    top.appendChild(routeCard);
    body.appendChild(top);

    const fieldsCard = document.createElement('div');
    fieldsCard.style.cssText = 'border:1px solid var(--bg-3);border-radius:8px;background:var(--bg-2);overflow:hidden;';
    const fieldsHead = document.createElement('div');
    fieldsHead.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:8px;padding:8px;border-bottom:1px solid var(--bg-3);';
    fieldsHead.innerHTML = '<div style="min-width:0;"><div style="font-size:12px;font-weight:700;color:var(--text-1);">Link data</div><div style="font-size:10px;color:var(--text-2);margin-top:1px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">Fields, constants, and list text for the next node.</div></div>';
    const autoMapBtn = document.createElement('button');
    autoMapBtn.type = 'button';
    autoMapBtn.className = 'btn-secondary-sm';
    autoMapBtn.innerHTML = '<i class="bi bi-magic"></i> Auto';
    const addFieldBtn = document.createElement('button');
    addFieldBtn.type = 'button';
    addFieldBtn.className = 'btn-secondary-sm';
    addFieldBtn.innerHTML = '<i class="bi bi-signpost-split"></i> Field';
    const addValueBtn = document.createElement('button');
    addValueBtn.type = 'button';
    addValueBtn.className = 'btn-secondary-sm';
    addValueBtn.innerHTML = '<i class="bi bi-braces"></i> Value';
    const addListBtn = document.createElement('button');
    addListBtn.type = 'button';
    addListBtn.className = 'btn-secondary-sm';
    addListBtn.innerHTML = '<i class="bi bi-list-ol"></i> List';
    const clearMapBtn = document.createElement('button');
    clearMapBtn.type = 'button';
    clearMapBtn.className = 'btn-secondary-sm';
    clearMapBtn.title = 'Clear map';
    clearMapBtn.setAttribute('aria-label', 'Clear map');
    clearMapBtn.innerHTML = '<i class="bi bi-eraser"></i>';
    const headActions = document.createElement('div');
    headActions.style.cssText = 'display:flex;align-items:center;gap:6px;flex-shrink:0;';
    headActions.append(autoMapBtn, addFieldBtn, addValueBtn, addListBtn, clearMapBtn);
    fieldsHead.appendChild(headActions);
    const mapList = document.createElement('div');
    mapList.style.cssText = 'display:flex;flex-direction:column;gap:7px;padding:8px;max-height:min(52vh,390px);overflow:auto;';
    fieldsCard.append(fieldsHead, mapList);
    const addMappingIfMissing = (from, to) => {
      const cleanFrom = String(from || '').trim();
      const cleanTo = String(to || '').trim();
      if (!cleanFrom || !cleanTo) return false;
      if (mappings.some((item) => mapMode(item) === 'field' && String(item.from || '').trim() === cleanFrom && String(item.to || '').trim() === cleanTo)) return false;
      mappings.push({ mode: 'field', from: cleanFrom, to: cleanTo, value: '', listFields: '', listTemplate: '', listLimit: '10' });
      return true;
    };
    if (isTriggerSource) {
      const eventNote = document.createElement('div');
      eventNote.style.cssText = 'border:1px solid var(--bg-3);border-radius:8px;background:var(--bg-2);padding:8px;color:var(--text-2);font-size:11px;margin-bottom:8px;';
      eventNote.textContent = 'Event links pass the trigger context automatically. Add field maps only when the next node needs renamed or narrowed inputs.';
      body.appendChild(eventNote);
    }
    body.appendChild(fieldsCard);

    const mkFieldInput = (fields, value, placeholder, onChange, side, index, multiline = false) => {
      const wrap = document.createElement('div');
      wrap.style.cssText = 'display:flex;gap:5px;align-items:stretch;min-width:0;';
      const input = document.createElement(multiline ? 'textarea' : 'input');
      if (!multiline) input.type = 'text';
      input.value = value || '';
      input.placeholder = placeholder;
      if (!multiline && fields.length) {
        const listId = `automationMap_${side}_${index}`.replace(/[^\w-]/g, '_');
        input.setAttribute('list', listId);
        const datalist = document.createElement('datalist');
        datalist.id = listId;
        fields.forEach((field) => {
          const option = document.createElement('option');
          option.value = field;
          datalist.appendChild(option);
        });
        wrap.appendChild(datalist);
      }
      input.style.cssText = `min-width:0;width:100%;box-sizing:border-box;background:var(--bg-1);border:1px solid var(--bg-4);color:var(--text-1);border-radius:7px;padding:6px 8px;font-size:11px;${multiline ? 'min-height:48px;resize:vertical;' : ''}`;
      attachAutomationInputExpansion(input, { label: placeholder });
      input.oninput = () => onChange(input.value);
      wrap.appendChild(input);
      if (side === 'from' || side === 'value') appendAutomationVariableButton(wrap, input, getUpstreamVariableTokensForNode(flow, toNode.id));
      return wrap;
    };

    const mapErrors = () => {
      const errors = [];
      const targetSeen = new Set();
      mappings.forEach((mapping, index) => {
        const mode = mapMode(mapping);
        const from = String(mapping.from || '').trim();
        const valueText = String(mapping.value || '').trim();
        const to = String(mapping.to || '').trim();
        if (!from && !valueText && !to) return;
        if (mode !== 'value' && !from) errors.push(`Map row ${index + 1} needs a source.`);
        if (mode === 'value' && !valueText) errors.push(`Map row ${index + 1} needs a value.`);
        if (!to) errors.push(`Map row ${index + 1} needs a target.`);
        if (to) {
          if (targetSeen.has(to)) errors.push(`Target ${to} is mapped more than once.`);
          targetSeen.add(to);
        }
      });
      return errors;
    };

    const renderMappings = () => {
      mapList.innerHTML = '';
      if (!mappings.length) {
        const empty = document.createElement('div');
        empty.style.cssText = 'border:1px dashed var(--bg-4);border-radius:8px;padding:10px;text-align:center;color:var(--text-2);font-size:11px;';
        empty.textContent = 'No link data. The full context will pass through.';
        mapList.appendChild(empty);
        return;
      }
      mappings.forEach((mapping, index) => {
        const mode = mapMode(mapping);
        const row = document.createElement('div');
        row.draggable = false;
        row.dataset.mapIndex = String(index);
        row.style.cssText = 'display:grid;grid-template-columns:28px 82px minmax(0,1.15fr) 18px minmax(0,.9fr) 30px;gap:7px;align-items:center;background:var(--bg-1);border:1px solid var(--bg-3);border-radius:8px;padding:7px;min-width:0;';
        const dragHandle = document.createElement('button');
        dragHandle.type = 'button';
        dragHandle.draggable = true;
        dragHandle.title = 'Drag to reorder';
        dragHandle.setAttribute('aria-label', 'Drag map row to reorder');
        dragHandle.innerHTML = '<i class="bi bi-grip-vertical"></i>';
        dragHandle.style.cssText = 'width:28px;height:30px;border-radius:7px;border:1px solid var(--bg-4);background:var(--bg-2);color:var(--text-2);cursor:grab;display:inline-flex;align-items:center;justify-content:center;';
        dragHandle.onmousedown = () => { dragHandle.style.cursor = 'grabbing'; };
        dragHandle.onmouseup = () => { dragHandle.style.cursor = 'grab'; };
        dragHandle.onmouseleave = () => { dragHandle.style.cursor = 'grab'; };
        row.ondragstart = (event) => {
          event.dataTransfer.effectAllowed = 'move';
          event.dataTransfer.setData('text/plain', String(index));
          row.style.opacity = '.55';
          row.style.borderColor = '#00a884';
        };
        row.ondragend = () => {
          row.style.opacity = '';
          row.style.borderColor = 'var(--bg-3)';
        };
        row.ondragover = (event) => {
          event.preventDefault();
          event.dataTransfer.dropEffect = 'move';
          row.style.borderColor = '#00a884';
          row.style.boxShadow = '0 0 0 1px rgba(0,168,132,.35)';
        };
        row.ondragleave = () => {
          row.style.borderColor = 'var(--bg-3)';
          row.style.boxShadow = '';
        };
        row.ondrop = (event) => {
          event.preventDefault();
          const sourceIndex = parseInt(event.dataTransfer.getData('text/plain'), 10);
          row.style.borderColor = 'var(--bg-3)';
          row.style.boxShadow = '';
          if (!Number.isInteger(sourceIndex) || sourceIndex < 0 || sourceIndex >= mappings.length) return;
          const bounds = row.getBoundingClientRect();
          let insertIndex = index + (event.clientY > bounds.top + bounds.height / 2 ? 1 : 0);
          if (sourceIndex < insertIndex) insertIndex -= 1;
          if (sourceIndex === insertIndex) return;
          const [moved] = mappings.splice(sourceIndex, 1);
          mappings.splice(insertIndex, 0, moved);
          renderMappings();
        };
        const modeSelect = document.createElement('select');
        modeSelect.style.cssText = 'width:100%;box-sizing:border-box;background:var(--bg-2);border:1px solid var(--bg-4);color:var(--text-1);border-radius:7px;padding:6px 7px;font-size:11px;';
        [['field', 'Field'], ['value', 'Value'], ['list', 'List']].forEach(([value, label]) => {
          const opt = document.createElement('option');
          opt.value = value;
          opt.textContent = label;
          if (mode === value) opt.selected = true;
          modeSelect.appendChild(opt);
        });
        modeSelect.onchange = () => {
          const nextMode = modeSelect.value;
          mappings[index].mode = nextMode;
          if (nextMode === 'value' && !mappings[index].value) mappings[index].value = mappings[index].from || '';
          if (nextMode !== 'value' && !mappings[index].from) mappings[index].from = mappings[index].value || '';
          if (nextMode === 'list' && !mappings[index].listLimit) mappings[index].listLimit = '10';
          renderMappings();
        };
        const fromSelect = mode === 'value'
          ? mkFieldInput([], mapping.value, 'Literal value or template', (value) => { mappings[index].value = value; }, 'value', index)
          : mkFieldInput(sourceSuggestions, mapping.from, mode === 'list' ? 'Array/object source' : 'Source field or path', (value) => { mappings[index].from = value.trim(); }, 'from', index);
        const toSelect = mkFieldInput(toFields, mapping.to, 'Target field', (value) => { mappings[index].to = value.trim(); }, 'to', index);
        const mapArrow = document.createElement('span');
        mapArrow.textContent = '->';
        mapArrow.style.cssText = 'text-align:center;color:#7dd3a7;font-size:12px;font-weight:700;';
        const removeBtn = document.createElement('button');
        removeBtn.type = 'button';
        removeBtn.title = 'Remove map';
        removeBtn.setAttribute('aria-label', 'Remove map');
        removeBtn.innerHTML = '<i class="bi bi-x-lg"></i>';
        removeBtn.style.cssText = 'width:30px;height:30px;border-radius:7px;border:1px solid rgba(239,68,68,.45);background:rgba(239,68,68,.08);color:#ef4444;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;';
        removeBtn.onclick = () => {
          mappings.splice(index, 1);
          renderMappings();
        };
        row.append(dragHandle, modeSelect, fromSelect, mapArrow, toSelect, removeBtn);
        if (mode === 'list') {
          const details = document.createElement('div');
          details.style.cssText = 'grid-column:3 / span 3;display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr) 70px;gap:7px;align-items:start;';
          const fieldsInput = mkFieldInput([], mapping.listFields, 'Fields: Name=name, Phone=contact.phone', (value) => { mappings[index].listFields = value; }, 'listFields', index, true);
          const templateInput = mkFieldInput([], mapping.listTemplate, 'Row template, optional', (value) => { mappings[index].listTemplate = value; }, 'listTemplate', index, true);
          const limitInput = mkFieldInput([], mapping.listLimit || '10', 'Limit', (value) => { mappings[index].listLimit = value.trim(); }, 'listLimit', index);
          details.append(fieldsInput, templateInput, limitInput);
          row.appendChild(details);
        }
        mapList.appendChild(row);
      });
    };

    addFieldBtn.onclick = () => {
      mappings.push({ mode: 'field', from: fromFields[0] || sourceSuggestions[0] || '', value: '', to: '', listFields: '', listTemplate: '', listLimit: '10' });
      renderMappings();
    };
    addValueBtn.onclick = () => {
      mappings.push({ mode: 'value', from: '', value: '', to: '', listFields: '', listTemplate: '', listLimit: '10' });
      renderMappings();
    };
    addListBtn.onclick = () => {
      mappings.push({ mode: 'list', from: 'responseData', value: '', to: 'responseListText', listFields: '', listTemplate: '', listLimit: '10' });
      renderMappings();
    };
    autoMapBtn.onclick = () => {
      const existingTargets = new Set(mappings.map((item) => String(item.to || '').trim()).filter(Boolean));
      toFields.forEach((field) => {
        if (existingTargets.has(field)) return;
        if (fromFields.includes(field)) {
          mappings.push({ from: field, to: field });
          existingTargets.add(field);
        }
      });
      if (!mappings.length) showToast('No matching source/target names found');
      renderMappings();
    };
    clearMapBtn.onclick = () => {
      mappings = [];
      renderMappings();
    };
    renderMappings();

    const footer = document.createElement('div');
    footer.style.cssText = 'display:flex;justify-content:flex-end;gap:8px;align-items:center;margin-top:10px;';
    const saveMapBtn = document.createElement('button');
    saveMapBtn.type = 'button';
    saveMapBtn.className = 'btn-primary-sm';
    saveMapBtn.innerHTML = '<i class="bi bi-check-lg"></i> Save';
    saveMapBtn.onclick = async () => {
      const errors = mapErrors();
      if (errors.length) {
        showFlowValidationErrors(errors, 'Connection map incomplete');
        return;
      }
      edge.fieldMap = mappings
        .map((item) => {
          const mode = mapMode(item);
          const to = String(item.to || '').trim();
          if (mode === 'value') return { value: String(item.value || '').trim(), to };
          if (mode === 'list') {
            const next = {
              from: String(item.from || '').trim(),
              to,
              mapType: 'list',
              listLimit: String(item.listLimit || '10').trim() || '10',
            };
            const listFields = String(item.listFields || '').trim();
            const listTemplate = String(item.listTemplate || '').trim();
            if (listFields) next.listFields = listFields;
            if (listTemplate) next.listTemplate = listTemplate;
            return next;
          }
          return { from: String(item.from || '').trim(), to };
        })
        .filter((item) => item.to && (Object.prototype.hasOwnProperty.call(item, 'value') ? String(item.value || '').trim() : String(item.from || '').trim()));
      if (isConditionSource) edge.when = branchWhen || 'true';
      else delete edge.when;
      if (stopAfterLink) edge.stopAfter = true;
      else delete edge.stopAfter;
      renderEditor();
      await persistFlow(flow, !!flow.enabled, 'Connection map saved');
      close();
    };
    footer.append(saveMapBtn);
    body.appendChild(footer);
  }

  function getActiveFlow() {
    return flows.find((flow) => String(flow.id) === String(activeFlowId)) || null;
  }

  function updateCanvasSize(flow) {
    const nodes = Array.isArray(flow?.definition?.nodes) ? flow.definition.nodes : [];
    const maxX = nodes.reduce((acc, node) => Math.max(acc, Number(node?.x || 0)), 0);
    const maxY = nodes.reduce((acc, node) => Math.max(acc, Number(node?.y || 0)), 0);
    const width = Math.max(1600, (canvasWrap.clientWidth || 0) + 520, maxX + 560);
    const height = Math.max(1000, (canvasWrap.clientHeight || 0) + 420, maxY + 420);
    canvas.style.width = `${Math.ceil(width)}px`;
    canvas.style.height = `${Math.ceil(height)}px`;
    edgesSvg.setAttribute('width', String(Math.ceil(width)));
    edgesSvg.setAttribute('height', String(Math.ceil(height)));
  }

  function getFlowValidationErrors(definition) {
    const normalized = normalizeDefinition(definition);
    const nodes = normalized.nodes;
    const edges = normalized.edges;
    const errors = [];
    if (!nodes.length) return ['Add at least one node before activating the flow.'];

    const nodeById = new Map();
    const seenNodeIds = new Set();
    nodes.forEach((node) => {
      if (!node?.id || !node?.type) {
        errors.push('Every node needs an id and type.');
        return;
      }
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(String(node.id))) {
        errors.push(`${node.data?.label || node.type || 'Node'} has an invalid node id. Use letters, numbers, and underscores, starting with a letter.`);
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
    const graphState = buildFlowExecutionState(normalized);
    const reachable = graphState.executableReachable;
    const rawReachable = graphState.rawReachable;
    const expandable = graphState.expandable;

    const upstreamFields = new Map(nodes.map((node) => [node.id, new Set()]));
    const outFields = new Map(nodes.map((node) => [
      node.id,
      new Set(String(node.type || '').startsWith('trigger_') ? getNodeFields(node.type, node.data).outputs : []),
    ]));
    const edgeOutputFields = new WeakMap();
    const getEdgeOutputFields = (edge) => {
      if (!edge || typeof edge !== 'object') return [];
      if (!edgeOutputFields.has(edge)) edgeOutputFields.set(edge, flowEdgeMapOutputFields(edge.fieldMap));
      return edgeOutputFields.get(edge);
    };
    const hasFlowValue = (data = {}, incomingFields, ...names) => {
      if (names.some((name) => String(data?.[name] || '').trim())) return true;
      return names.some((name) => incomingFields.has(name));
    };

    let changed = true;
    while (changed) {
      changed = false;
      nodes.forEach((node) => {
        const nextIncoming = new Set(upstreamFields.get(node.id) || []);
        (incomingEdges.get(node.id) || []).forEach((edge) => {
          const sourceId = edge.from;
          if (!expandable.has(sourceId)) return;
          (outFields.get(sourceId) || new Set()).forEach((field) => nextIncoming.add(field));
          getEdgeOutputFields(edge).forEach((field) => nextIncoming.add(field));
        });
        const previousIncoming = upstreamFields.get(node.id) || new Set();
        if (nextIncoming.size !== previousIncoming.size) {
          upstreamFields.set(node.id, nextIncoming);
          changed = true;
        }
        const nextOut = new Set(nextIncoming);
        getNodeFields(String(node.type || ''), node.data).outputs.forEach((field) => nextOut.add(field));
        const previousOut = outFields.get(node.id) || new Set();
        if (nextOut.size !== previousOut.size) {
          outFields.set(node.id, nextOut);
          changed = true;
        }
      });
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

      if (type === 'trigger_event' && !hasFlowValue(data, available, 'eventType', 'value')) errors.push(`${label} needs an event selection.`);
      if (!rawReachable.has(node.id)) errors.push(`${label} is not connected to any trigger path.`);
      if (type.startsWith('trigger_') && !outgoingNodes.length) errors.push(`${label} needs at least one outgoing link.`);
      if (!type.startsWith('trigger_') && !incomingNodes.length) errors.push(`${label} needs an incoming link.`);
      if (type.startsWith('condition_') && !outgoingNodes.length && !isStopTerminalNode) errors.push(`${label} needs an outgoing link.`);

      if (type === 'condition_logic') {
        const mode = String(data.logicMode || '').trim();
        if (!mode) errors.push(`${label} needs a logic mode.`);
      if (['advanced', 'blocks'].includes(mode) && !hasFlowValue(data, available, 'logicBlocks')) errors.push(`${label} needs logic blocks.`);
      }
      if (type === 'condition_text_contains' && !hasFlowValue(data, available, 'value')) errors.push(`${label} needs text to search for.`);
      if (type === 'condition_regex' && !hasFlowValue(data, available, 'value')) errors.push(`${label} needs a regex pattern.`);
      if (type === 'condition_sender_match' && !hasFlowValue(data, available, 'value')) errors.push(`${label} needs a sender JID or phone to match.`);
      if ((type === 'condition_json_found' || type === 'condition_json_missing') && !hasFlowValue(data, available, 'path')) errors.push(`${label} needs a JSON path.`);
      if (type === 'condition_ai_type' && !hasFlowValue(data, available, 'expectedType', 'value')) errors.push(`${label} needs an expected AI type.`);

      if ((type === 'action_send_message' || type === 'action_ai_reply') && !hasFlowValue(data, available, 'message', 'text', 'value')) {
        errors.push(`${label} needs message content or upstream text.`);
      }
      const aiDryRun = automationTruthy(data.aiDryRun || data.dryRun || data.previewOnly || data.tryAi);
      const supportsAiDryRun = ['action_ai_generate', 'action_ai', 'action_ai_module'].includes(type);
      if (['action_ai_generate', 'action_ai', 'action_ai_module', 'action_ai_reply', 'action_ai_classify'].includes(type) && !(supportsAiDryRun && aiDryRun) && !hasFlowValue(data, available, 'apiKey', 'openAiApiKey', 'aiApiKey')) errors.push(`${label} needs an AI API key.`);
      if (type === 'action_send' || type === 'action_send_content') {
        const mode = String(data.contentType || '').trim();
        if (!mode) errors.push(`${label} needs a content type.`);
        if (mode === 'text' && !hasFlowValue(data, available, 'message', 'text', 'value')) errors.push(`${label} needs message content or upstream text.`);
        if (['image', 'video', 'audio', 'document'].includes(mode) && !hasFlowValue(data, available, 'url', 'value')) errors.push(`${label} needs a media URL.`);
        if (mode === 'location' && !(hasFlowValue(data, available, 'coordinates', 'value') || (hasFlowValue(data, available, 'latitude') && hasFlowValue(data, available, 'longitude')))) errors.push(`${label} needs coordinates.`);
        if (mode === 'contact' && !hasFlowValue(data, available, 'contactId', 'contactName', 'phone', 'sender', 'value')) errors.push(`${label} needs contact data.`);
        if (mode === 'poll' && (!hasFlowValue(data, available, 'question', 'value') || !hasFlowValue(data, available, 'options'))) errors.push(`${label} needs a question and options.`);
      }
      if (type === 'action_http' && !hasFlowValue(data, available, 'url', 'value')) errors.push(`${label} needs a URL.`);
      if (type === 'action_ai_generate' || type === 'action_ai') {
        const hasStructuredAiModule = ['task', 'schema', 'memory', 'transform', 'aiTools', 'tools', 'mode', 'aiMode', 'text', 'value']
          .some((field) => hasFlowValue(data, available, field));
        if (!hasFlowValue(data, available, 'prompt') && !hasStructuredAiModule) errors.push(`${label} needs a prompt or AI module task/schema.`);
      }
      if (type === 'action_ai_module') {
        if (!hasFlowValue(data, available, 'task', 'schema', 'context', 'memory', 'transform', 'prompt', 'text', 'value')) errors.push(`${label} needs a task, schema, context, memory, transform, prompt, or upstream text.`);
      }
      if (['action_ai_generate', 'action_ai', 'action_ai_module', 'action_ai_reply', 'action_ai_classify'].includes(type) && !(supportsAiDryRun && aiDryRun) && automationAiProvider(data) === 'cloudflare' && !hasFlowValue(data, available, 'accountId', 'cloudflareAccountId')) errors.push(`${label} needs Cloudflare Account ID.`);
      if (type === 'action_ai_reply' && !hasFlowValue(data, available, 'prompt')) errors.push(`${label} needs a prompt.`);
      if (type === 'action_ai_classify' && !hasFlowValue(data, available, 'text', 'message', 'value')) errors.push(`${label} needs text or upstream message content.`);
      if (type === 'action_db') {
        if (!hasFlowValue(data, available, 'operation', 'sqlOperation', 'dbActions', 'value')) errors.push(`${label} needs a SQL operation.`);
        if (!hasFlowValue(data, available, 'table', 'dbActions')) errors.push(`${label} needs a table.`);
        const operation = String(data.operation || data.sqlOperation || '').trim().toLowerCase();
        if (['insert', 'upsert', 'update'].includes(operation) && !hasFlowValue(data, available, 'valuesJson', 'values', 'dbActions')) errors.push(`${label} needs valuesJson.`);
        if (['update', 'delete', 'select'].includes(operation) && !hasFlowValue(data, available, 'whereJson', 'dbActions')) errors.push(`${label} needs whereJson.`);
        if (operation === 'upsert' && !hasFlowValue(data, available, 'conflictFields', 'dbActions')) errors.push(`${label} needs conflictFields.`);
      }
      if (type === 'action_chat') {
        if (!hasFlowValue(data, available, 'chatAction')) errors.push(`${label} needs a chat action.`);
        getNodeRequiredFields(type, data).forEach((field) => {
          if (field !== 'chatAction' && !hasFlowValue(data, available, field, 'value')) errors.push(`${label} needs ${titleCase(field)}.`);
        });
      }
      if (type === 'action_presence') {
        if (!hasFlowValue(data, available, 'chatId')) errors.push(`${label} needs chatId.`);
        if (!hasFlowValue(data, available, 'presenceAction', 'value')) errors.push(`${label} needs a presence action.`);
      }
      if (type === 'action_group') {
        if (!hasFlowValue(data, available, 'groupAction')) errors.push(`${label} needs a group action.`);
        getNodeRequiredFields(type, data).forEach((field) => {
          if (field !== 'groupAction' && !hasFlowValue(data, available, field, 'value')) errors.push(`${label} needs ${titleCase(field)}.`);
        });
      }
      if (type === 'action_profile') {
        if (!hasFlowValue(data, available, 'profileAction')) errors.push(`${label} needs a profile/status action.`);
        getNodeRequiredFields(type, data).forEach((field) => {
          if (field !== 'profileAction' && !hasFlowValue(data, available, field, 'value')) errors.push(`${label} needs ${titleCase(field)}.`);
        });
      }
      if (type === 'action_send_media') {
        if (!hasFlowValue(data, available, 'chatId')) errors.push(`${label} needs a target chat.`);
        if (!hasFlowValue(data, available, 'mediaKind')) errors.push(`${label} needs a media type.`);
        if (!hasFlowValue(data, available, 'url', 'value')) errors.push(`${label} needs a media URL.`);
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
      if (type === 'action_add_label' && !hasFlowValue(data, available, 'label', 'value')) errors.push(`${label} needs a label.`);
      if (type === 'action_send_contact' && !hasFlowValue(data, available, 'contactId', 'contactName', 'phone', 'sender', 'value')) errors.push(`${label} needs contact data.`);
      if (type === 'action_react_to_message' && (!hasFlowValue(data, available, 'messageId') || !hasFlowValue(data, available, 'chatId'))) errors.push(`${label} needs chatId and messageId.`);
      if (['action_archive_chat', 'action_mute_chat', 'action_pin_chat', 'action_set_disappearing'].includes(type) && !hasFlowValue(data, available, 'chatId')) errors.push(`${label} needs chatId.`);
      if (type === 'action_block_contact' && !hasFlowValue(data, available, 'chatId', 'sender', 'value')) errors.push(`${label} needs a target contact.`);
      if (type === 'action_update_my_status' && !hasFlowValue(data, available, 'status', 'value')) errors.push(`${label} needs a status value.`);
      if (type === 'action_update_profile_name' && !hasFlowValue(data, available, 'name', 'value')) errors.push(`${label} needs a name.`);
      if (type === 'action_send_text_status' && !hasFlowValue(data, available, 'text', 'value')) errors.push(`${label} needs text.`);
      if (['action_group_add_participants', 'action_group_remove_participants', 'action_group_promote_participants', 'action_group_demote_participants', 'action_remove_from_group', 'action_approve_join_request'].includes(type)) {
        if (!hasFlowValue(data, available, 'chatId')) errors.push(`${label} needs chatId.`);
        if (!hasFlowValue(data, available, 'participant', 'value')) errors.push(`${label} needs a participant.`);
      }
      if (type === 'action_group_update_subject' && (!hasFlowValue(data, available, 'chatId') || !hasFlowValue(data, available, 'subject', 'value'))) errors.push(`${label} needs chatId and subject.`);
      if (type === 'action_group_update_description' && (!hasFlowValue(data, available, 'chatId') || !hasFlowValue(data, available, 'description', 'value'))) errors.push(`${label} needs chatId and description.`);
      if (type === 'action_group_update_settings' && (!hasFlowValue(data, available, 'chatId') || !hasFlowValue(data, available, 'setting', 'value'))) errors.push(`${label} needs chatId and a setting.`);
    });

    return [...new Set(errors)];
  }

  function showFlowValidationErrors(errors, title = 'Flow incomplete') {
    const items = Array.isArray(errors) ? errors.filter(Boolean) : [];
    if (!items.length) return showToast(title);
    const { card, body, close } = _mkOverlay({ id: 'flowValidationOverlay', title, icon: 'bi-exclamation-triangle', zIndex: 9700 });
    card.style.width = 'min(560px,94vw)';
    body.style.cssText = 'padding:16px 18px 18px;max-height:min(70vh,520px);overflow:auto;';
    const intro = document.createElement('div');
    intro.style.cssText = 'font-size:12px;color:var(--text-2);margin-bottom:12px;line-height:1.55;';
    intro.textContent = 'Finish the missing flow steps below before activating this automation.';
    body.appendChild(intro);
    const list = document.createElement('div');
    list.style.cssText = 'display:flex;flex-direction:column;gap:8px;';
    items.forEach((error) => {
      const row = document.createElement('div');
      row.style.cssText = 'padding:9px 10px;border:1px solid rgba(239,68,68,.35);border-radius:10px;background:rgba(239,68,68,.08);font-size:12px;color:#ffd6d6;line-height:1.5;';
      row.textContent = error;
      list.appendChild(row);
    });
    body.appendChild(list);
    const footer = document.createElement('div');
    footer.style.cssText = 'display:flex;justify-content:flex-end;padding-top:14px;';
    const okBtn = document.createElement('button');
    okBtn.type = 'button';
    okBtn.className = 'btn-primary-sm';
    okBtn.textContent = 'Got it';
    okBtn.onclick = close;
    footer.appendChild(okBtn);
    body.appendChild(footer);
  }

  async function persistFlow(flow, nextEnabled, successMessage) {
    const localErrors = nextEnabled ? getFlowValidationErrors(flow.definition) : [];
    if (localErrors.length) {
      showFlowValidationErrors(localErrors);
      return { success: false, errors: localErrors, localValidation: true };
    }
    try {
      const response = await apiFetch('/api/automation/flows/' + flow.id, {
        method: 'PUT',
        body: JSON.stringify({
          name: flow.name || 'Untitled flow',
          enabled: !!nextEnabled,
          definition: normalizeDefinition(flow.definition),
          revision: flow.revision || '',
        }),
      });
      const data = await response.json();
      if (!response.ok || !data.success) {
        if (Array.isArray(data.errors) && data.errors.length) showFlowValidationErrors(data.errors);
        else showToast(data.message || 'Save failed');
        return { success: false, errors: data.errors || [] };
      }
      flow.enabled = !!nextEnabled;
      if (data.data?.revision) flow.revision = data.data.revision;
      if (successMessage) showToast(successMessage);
      await loadFlows();
      return { success: true, data };
    } catch (error) {
      showToast(error?.message || 'Save failed');
      return { success: false, errors: [error?.message || 'Save failed'] };
    }
  }

  async function persistFlowLayout(flow) {
    if (!flow?.id) return { success: false };
    const token = ++layoutSaveToken;
    const definition = normalizeDefinition(flow.definition);
    try {
      const response = await apiFetch('/api/automation/flows/' + flow.id, {
        method: 'PUT',
        body: JSON.stringify({
          name: flow.name || 'Untitled flow',
          enabled: !!flow.enabled,
          definition,
          revision: flow.revision || '',
        }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.success) {
        if (token === layoutSaveToken) showToast(data.message || 'Position save failed');
        return { success: false, errors: data.errors || [] };
      }
      if (data.data?.revision) flow.revision = data.data.revision;
      return { success: true };
    } catch (error) {
      if (token === layoutSaveToken) showToast(error?.message || 'Position save failed');
      return { success: false, errors: [error?.message || 'Position save failed'] };
    }
  }

  function snapshotFlowDefinition(flow) {
    if (!flow) return '';
    return JSON.stringify(normalizeDefinition(flow.definition || blankDefinition()));
  }

  function syncHistoryFlow(flow) {
    const nextId = flow?.id == null ? null : String(flow.id);
    if (historyFlowId === nextId) return;
    historyFlowId = nextId;
    undoStack = [];
    redoStack = [];
    updateUndoRedoButtons();
  }

  function updateUndoRedoButtons() {
    undoBtn.disabled = !undoStack.length;
    redoBtn.disabled = !redoStack.length;
    undoBtn.style.opacity = undoBtn.disabled ? '0.45' : '1';
    redoBtn.style.opacity = redoBtn.disabled ? '0.45' : '1';
    undoBtn.style.cursor = undoBtn.disabled ? 'not-allowed' : 'pointer';
    redoBtn.style.cursor = redoBtn.disabled ? 'not-allowed' : 'pointer';
  }

  function captureFlowHistory(flow) {
    syncHistoryFlow(flow);
    return snapshotFlowDefinition(flow);
  }

  function commitFlowHistory(flow, beforeSnapshot) {
    if (!flow || !beforeSnapshot) return false;
    syncHistoryFlow(flow);
    const currentSnapshot = snapshotFlowDefinition(flow);
    if (!currentSnapshot || beforeSnapshot === currentSnapshot) return false;
    if (undoStack[undoStack.length - 1] !== beforeSnapshot) {
      undoStack.push(beforeSnapshot);
      if (undoStack.length > FLOW_HISTORY_LIMIT) undoStack.shift();
    }
    redoStack = [];
    updateUndoRedoButtons();
    return true;
  }

  async function applyFlowHistorySnapshot(flow, snapshot, targetStack, sourceStack) {
    if (!flow || !snapshot) return;
    const currentSnapshot = snapshotFlowDefinition(flow);
    if (currentSnapshot) targetStack.push(currentSnapshot);
    flow.definition = normalizeDefinition(JSON.parse(snapshot));
    selectedNodeId = null;
    selectedNodeIds.clear();
    connectFromId = null;
    connectFromBranch = '';
    reconnectEdge = null;
    linkDragState = null;
    renderEditor();
    updateUndoRedoButtons();
    await persistFlowLayout(flow);
  }

  async function undoFlowEdit() {
    const flow = getActiveFlow();
    syncHistoryFlow(flow);
    if (!flow || !undoStack.length) return;
    const snapshot = undoStack.pop();
    await applyFlowHistorySnapshot(flow, snapshot, redoStack, undoStack);
  }

  async function redoFlowEdit() {
    const flow = getActiveFlow();
    syncHistoryFlow(flow);
    if (!flow || !redoStack.length) return;
    const snapshot = redoStack.pop();
    await applyFlowHistorySnapshot(flow, snapshot, undoStack, redoStack);
  }

  const flowTestPayloadCache = new Map();
    const testMultilineFields = new Set(['body', 'payload', 'responseJson', 'responseData', 'responseFirst', 'participants', 'options', 'update', 'mentionedJids', 'pollUpdates', 'eventResponses', 'oldJids', 'oldPhones', 'outputFields']);
  const automationPickFieldRules = {
    chatId: 'chat',
    targetChatId: 'chat',
    groupId: 'chat',
    sender: 'contact',
    participant: 'contact',
    participants: 'contact',
    contactId: 'contact',
    mentionedJids: 'contact',
    phone: 'contact',
    newJid: 'contact',
    oldJids: 'contact',
    newPhone: 'contact',
    oldPhones: 'contact',
  };
  const automationSpecialVariableTags = [
    { token: '{all_contacts}', label: 'All Contacts', detail: 'saved contact directory JIDs and phones' },
    { token: '{all_chats}', label: 'All Chats', detail: 'chat and group JIDs from this session' },
    { token: '{all_groups}', label: 'All Groups', detail: 'group JIDs from this session' },
    { token: '{communityGroups}', label: 'Community Groups', detail: 'group JIDs under targetCommunityId/communityId' },
    { token: '{ownerJid}', label: 'Owner JID', detail: 'current WhatsApp account JID' },
    { token: '{ownerPhone}', label: 'Owner Phone', detail: 'current WhatsApp account phone' },
    { token: '{flowId}', label: 'Flow ID', detail: 'current automation flow id' },
    { token: '{currentDate}', label: 'Current Date', detail: 'server local date as YYYY-MM-DD' },
    { token: '{tomorrow}', label: 'Tomorrow', detail: 'server local date + 1 day as YYYY-MM-DD' },
    { token: '{pendingContext}', label: 'Pending Context', detail: 'last follow-up JSON saved for this flow/chat/sender' },
    { token: '{pendingContexts}', label: 'Pending Contexts', detail: 'all saved follow-up contexts for this flow/chat/sender, keyed by context key' },
    { token: '{pendingData}', label: 'Pending Data', detail: 'data object from the last incomplete follow-up' },
    { token: '{contextKey}', label: 'Context Key', detail: 'active follow-up context key for this flow run' },
  ];
  const titleCase = (value) => String(value || '')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (ch) => ch.toUpperCase());

  function getAutomationPickModeForField(field) {
    return automationPickFieldRules[field] || null;
  }

  function applyAutomationPickedValue(input, field, pickedValue) {
    input.value = (field === 'mentionedJids' || field === 'participants' || field === 'oldJids' || field === 'oldPhones')
      ? mergePickedMultiValue(input.value, pickedValue)
      : String(pickedValue || '');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  }

  function appendAutomationPickButton(inputRow, input, field, modeOverride = null) {
    const mode = modeOverride || getAutomationPickModeForField(field);
    if (!mode) return;
    const pickBtn = document.createElement('button');
    pickBtn.type = 'button';
    pickBtn.title = 'Search and pick';
    pickBtn.setAttribute('aria-label', `Pick ${titleCase(field)}`);
    pickBtn.innerHTML = '<i class="bi bi-search"></i>';
    pickBtn.style.cssText = 'width:34px;flex-shrink:0;background:var(--bg-2);border:1px solid var(--bg-4);border-radius:7px;color:var(--text-1);cursor:pointer;display:inline-flex;align-items:center;justify-content:center;';
    pickBtn.onclick = () => openAutomationDataPicker({ field, input, mode });
    inputRow.appendChild(pickBtn);
  }

  function testPlaceholderForField(field) {
    const values = {
      text: 'Incoming message text',
      message: 'Message text',
      caption: 'Optional caption',
      body: '{"key":"value"}',
      payload: '{"key":"value"}',
      chatId: 'Pick a chat, or paste JIDs/phones separated by commas',
      targetChatId: 'Pick a chat, or paste JIDs/phones separated by commas',
      sender: 'Pick a contact, or paste a JID/phone',
      participant: 'Pick contacts, or paste JIDs/phones separated by commas',
      participants: 'Pick contacts, or paste JSON / comma / one JID per line',
      phone: 'Search and pick a contact, or enter phone',
      contactId: 'Search and pick a contact',
      mentionedJids: 'Pick mentioned contacts, or paste JSON array',
      isGroup: 'true / false',
      fromMe: 'true / false',
      messageId: 'Optional message id',
      timestamp: 'Optional timestamp',
      reaction: 'Reaction text',
      mediaType: 'text / image / video / audio / document',
      action: 'request / add / remove / promote / demote',
      method: 'link / invite / manual',
      subject: 'Group subject',
      presence: '{"lastKnownPresence":"composing"}',
      presenceState: 'available / unavailable / composing / recording / paused',
      lastSeen: 'Unix timestamp from WhatsApp, when provided',
      status: 'Status value',
      callId: 'Call id',
      labelId: 'Label id',
      lid: 'LID value',
      associationType: 'chat / message',
      syncType: 'initial / recent / full',
      lastDisconnectReason: 'Disconnect reason',
      event: 'Event name',
      responseStatus: '200',
      responseOk: 'true / false',
      responseText: 'Raw response text',
      responseJson: '{"ok":true}',
      responseData: '[{"id":"1"}]',
      responseFirst: '{"id":"1"}',
      responseTotal: '1',
      matched: 'true / false',
      aiType: 'Classification type',
      outputFields: 'type\npriority\ncontactPhone=responseFirst.contact.phone',
      newJid: 'Search and pick new contact JID',
      oldJids: 'Pick old contact JIDs, or paste JSON array',
      newPhone: 'Search and pick new phone',
      oldPhones: 'Pick old phones, or paste JSON array',
      starred: 'true / false',
      pollUpdates: 'Paste poll update JSON',
      eventResponses: 'Paste event response JSON',
    };
    return Object.prototype.hasOwnProperty.call(values, field) ? values[field] : '';
  }

  function defaultTestValueForField(field) {
    return '';
  }

  function automationInputTypeForField(field, meta = {}) {
    if (meta.type) return meta.type;
    const key = String(field || '');
    if (/api[_-]?key|token|secret|password/i.test(key)) return 'password';
    if (key === 'url' || /Url$/i.test(key)) return 'url';
    if (/phone/i.test(key)) return 'tel';
    if ([
      'timestamp', 'lastSeen', 'delay', 'duration', 'muteUntil', 'responseStatus', 'responseTotal', 'waitSeconds',
      'mentionCount', 'selectableCount', 'latitude', 'longitude', 'maxTokens', 'temperature',
    ].includes(key)) return 'number';
    return 'text';
  }

  function automationSelectOptionsForField(field) {
    const key = String(field || '');
    if (['isGroup', 'fromMe', 'starred', 'responseOk', 'isOwnerMention', 'matched'].includes(key)) return ['true', 'false'];
    if (key === 'mediaType') return ['text', 'image', 'video', 'audio', 'document', 'sticker'];
    if (key === 'presenceState') return ['available', 'unavailable', 'composing', 'recording', 'paused'];
    if (key === 'associationType') return ['chat', 'message'];
    if (key === 'syncType') return ['initial', 'recent', 'full'];
    if (key === 'role') return ['admin', 'subscriber'];
    return null;
  }

  function testPresetKey(flow, triggerNode) {
    return [
      'automationTestData',
      state.activeSessionId || flow?.session_id || flow?.sessionId || 'session',
      flow?.id || 'new',
      triggerNode?.id || triggerNode?.type || 'trigger',
    ].join(':');
  }

  function getSavedTestPayload(flow, triggerNode) {
    try {
      const raw = localStorage.getItem(testPresetKey(flow, triggerNode));
      const parsed = raw ? JSON.parse(raw) : null;
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch {
      return {};
    }
  }

  function saveTestPayload(flow, triggerNode, data) {
    try {
      localStorage.setItem(testPresetKey(flow, triggerNode), JSON.stringify(data || {}));
      return true;
    } catch {
      return false;
    }
  }

  function applyPayloadToTestFields(data = {}) {
    const values = data && typeof data === 'object' ? data : {};
    document.querySelectorAll('#flowTestDataOverlay [data-test-field]').forEach((input) => {
      input.value = Object.prototype.hasOwnProperty.call(values, input.dataset.testField)
        ? String(values[input.dataset.testField] ?? '')
        : '';
    });
  }

  function requiredTestFieldsForTrigger(triggerNode) {
    const type = triggerNode?.type === 'trigger_event'
      ? (triggerNode?.data?.eventType || 'trigger_incoming_message')
      : (FLOW_OBJECT_TRIGGER_TYPES.has(triggerNode?.type)
        ? normalizeObjectTriggerEventType(triggerNode.type, triggerNode?.data?.eventType)
        : String(triggerNode?.type || ''));
    const byType = {
      trigger_incoming_message: ['text', 'chatId', 'sender'],
      trigger_message_upsert: ['text', 'chatId', 'sender'],
      trigger_message_mention: ['text', 'chatId', 'sender', 'mentionedJids'],
      trigger_status_update: ['chatId', 'messageId'],
      trigger_newsletter_message: ['chatId', 'messageId'],
      trigger_message_update: ['chatId', 'messageId'],
      trigger_group_join_request: ['chatId', 'participant'],
      trigger_group_participants: ['chatId', 'participants', 'action'],
      trigger_group_add: ['chatId', 'participant', 'participants', 'action'],
      trigger_group_leave: ['chatId', 'participant', 'participants', 'action'],
      trigger_group_promote: ['chatId', 'participant', 'participants', 'action'],
      trigger_group_demote: ['chatId', 'participant', 'participants', 'action'],
      trigger_group_participant_modify: ['chatId', 'participant', 'participants', 'action'],
      trigger_group_subject: ['chatId', 'subject'],
      trigger_group_description: ['chatId', 'description'],
      trigger_group_invite: ['chatId', 'inviteCode'],
      trigger_group_setting: ['chatId', 'setting', 'settingValue'],
      trigger_group_join_request_created: ['chatId', 'participant'],
      trigger_group_join_request_revoked: ['chatId', 'participant'],
      trigger_group_join_request_rejected: ['chatId', 'participant'],
      trigger_message_reaction: ['chatId', 'sender', 'messageId', 'reaction'],
      trigger_message_delete: ['chatId', 'sender', 'messageId'],
      trigger_message_edit: ['chatId', 'sender', 'messageId', 'text'],
      trigger_message_revoke: ['chatId', 'sender', 'messageId'],
      trigger_message_star: ['chatId', 'sender', 'messageId', 'starred'],
      trigger_poll_update: ['chatId', 'sender', 'messageId', 'pollUpdates'],
      trigger_event_response: ['chatId', 'sender', 'messageId', 'eventResponses'],
      trigger_message_status: ['chatId', 'messageId', 'status'],
      trigger_call: ['chatId', 'callId', 'status'],
      trigger_presence_update: ['chatId', 'presence'],
      trigger_presence_available: ['chatId', 'participant', 'presenceState'],
      trigger_presence_unavailable: ['chatId', 'participant', 'presenceState'],
      trigger_presence_composing: ['chatId', 'participant', 'presenceState'],
      trigger_presence_recording: ['chatId', 'participant', 'presenceState'],
      trigger_presence_paused: ['chatId', 'participant', 'presenceState'],
      trigger_contact_number_change: ['chatId', 'newJid', 'newPhone'],
      trigger_webhook: ['payload'],
    };
    return byType[type] || [];
  }

  function validateTestPayload(triggerNode, data) {
    const required = requiredTestFieldsForTrigger(triggerNode);
    const missing = required.filter((field) => !String(data?.[field] ?? '').trim());
    if (!missing.length) return true;
    showToast(`Add required test data: ${missing.map(titleCase).join(', ')}`);
    return false;
  }

  function flowTestFieldsForNode(node) {
    if (!node) return [];
    if (node.type === 'trigger_event') return getNodeFields(node.type, node.data).outputs;
    if (String(node.type || '').startsWith('trigger_')) return getNodeFields(node.type, node.data).outputs;
    return getNodeFields(node.type, node.data).inputs;
  }

  function jidPhone(value) {
    const text = String(value || '');
    const raw = text.includes('@') ? text.split('@')[0] : text;
    return raw.replace(/\D/g, '');
  }

  function contactLabel(item = {}) {
    return String(item.name || item.displayName || item.pushName || item.verifiedName || item.shortName || item.phone || item.jid || item.id || 'Contact');
  }

  function chatLabel(item = {}) {
    return String(item.name || item.subject || item.title || item.displayName || item.phone || item.id || item.jid || 'Chat');
  }

  function pickValueForField(field, item = {}, mode = 'contact') {
    const jid = String(item.jid || item.id || item.chatId || item.contactId || '').trim();
    const phone = String(item.phone || jidPhone(jid) || '').trim();
    if (/phone/i.test(String(field || ''))) return phone;
    if (mode === 'chat') return jid;
    return jid || (phone ? `${phone}@s.whatsapp.net` : '');
  }

  function activeFlowCommunityId() {
    const flow = getActiveFlow();
    const variables = flow?.definition?.settings?.variables || {};
    return String(
      variables.targetCommunityId
      || variables.communityId
      || variables.targetCommunityJid
      || variables.communityJid
      || '',
    ).trim();
  }

  function mergePickedMultiValue(currentValue, pickedValue) {
    const next = String(pickedValue || '').trim();
    if (!next) return currentValue || '';
    const current = String(currentValue || '').trim();
    let values = [];
    if (current) {
      try {
        const parsed = JSON.parse(current);
        values = Array.isArray(parsed) ? parsed.map((item) => String(item || '').trim()).filter(Boolean) : [current];
      } catch {
        values = current.split(/\r?\n|,/).map((item) => item.trim()).filter(Boolean);
      }
    }
    if (!values.includes(next)) values.push(next);
    return JSON.stringify(values);
  }

  function openAutomationDataPicker({ field, input, mode = 'contact' } = {}) {
    const sessionId = state.activeSessionId || '';
    if (!sessionId) return showToast('Connect a session first');
    const communityId = mode === 'chat' ? activeFlowCommunityId() : '';
    const pickerId = 'automationDataPickerOverlay';
    const { card, body, close } = _mkOverlay({
      id: pickerId,
      title: mode === 'chat' ? 'Pick chat' : 'Pick contact',
      icon: mode === 'chat' ? 'bi-chat-left-text' : 'bi-person-lines-fill',
      zIndex: 9900,
      noBackdropClose: false,
    });
    card.style.width = 'min(560px,94vw)';
    body.style.cssText = 'padding:12px 14px 14px;max-height:min(74vh,620px);display:flex;flex-direction:column;gap:10px;';

    const search = document.createElement('input');
    search.type = 'text';
    search.placeholder = mode === 'chat' ? 'Search chats or groups' : 'Search contacts or numbers';
    search.style.cssText = 'width:100%;box-sizing:border-box;background:var(--bg-2);border:1px solid var(--bg-4);border-radius:9px;padding:8px 10px;color:var(--text-1);font-size:12px;';
    let communityOnly = !!communityId;
    let communityRowsCache = null;
    let communityRowsPromise = null;
    let communityToggle = null;
    if (mode === 'chat' && communityId) {
      const filterRow = document.createElement('label');
      filterRow.style.cssText = 'display:flex;align-items:center;gap:8px;font-size:11px;color:var(--text-2);background:rgba(0,168,132,.08);border:1px solid rgba(0,168,132,.22);border-radius:9px;padding:8px 10px;cursor:pointer;';
      communityToggle = document.createElement('input');
      communityToggle.type = 'checkbox';
      communityToggle.checked = true;
      communityToggle.style.accentColor = '#00a884';
      filterRow.appendChild(communityToggle);
      const filterText = document.createElement('span');
      filterText.textContent = `Only groups under ${communityId}`;
      filterText.style.cssText = 'min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;';
      filterRow.appendChild(filterText);
      body.appendChild(filterRow);
      communityToggle.onchange = () => {
        communityOnly = !!communityToggle.checked;
        renderRows();
      };
    }
    const list = document.createElement('div');
    list.style.cssText = 'min-height:240px;max-height:430px;overflow:auto;display:flex;flex-direction:column;gap:6px;';
    body.append(search, list);

    let token = 0;
    const loadCommunityRows = async () => {
      if (communityRowsCache) return communityRowsCache;
      if (communityRowsPromise) return communityRowsPromise;
      communityRowsPromise = apiFetch('/api/communities/linked', {
        method: 'POST',
        body: JSON.stringify({ sessionId, communityId }),
      })
        .then((response) => response.json())
        .then((data) => {
          const groups = [
            ...(Array.isArray(data?.data?.linkedGroups) ? data.data.linkedGroups : []),
            ...(Array.isArray(data?.data?.groups) ? data.data.groups : []),
            ...(Array.isArray(data?.data?.subgroups) ? data.data.subgroups : []),
          ];
          const seen = new Set();
          communityRowsCache = groups
            .map((group) => ({
              ...group,
              id: String(group.id || group.jid || group.chatId || '').trim(),
              jid: String(group.jid || group.id || group.chatId || '').trim(),
            }))
            .filter((group) => {
              const id = String(group.id || group.jid || '').trim();
              if (!id || seen.has(id)) return false;
              seen.add(id);
              return true;
            });
          return communityRowsCache;
        })
        .finally(() => { communityRowsPromise = null; });
      return communityRowsPromise;
    };
    const renderRows = async () => {
      const currentToken = ++token;
      list.innerHTML = '<div style="font-size:12px;color:var(--text-2);padding:12px;text-align:center;">Searching...</div>';
      try {
        const query = search.value.trim();
        let data = null;
        let rows = [];
        if (mode === 'chat' && communityOnly && communityId) {
          const q = query.toLowerCase();
          rows = (await loadCommunityRows()).filter((item) => {
            if (!q) return true;
            return [chatLabel(item), item.id, item.jid, item.description]
              .some((value) => String(value || '').toLowerCase().includes(q));
          });
          data = { success: true };
        } else {
          const endpoint = mode === 'chat'
            ? (query ? '/api/chats/search' : '/api/chats/overview')
            : '/api/contacts';
          const bodyPayload = mode === 'chat'
            ? { sessionId, query, search: query, type: 'all', limit: 40, offset: 0 }
            : { sessionId, search: query, contactType: 'all', limit: 40, offset: 0 };
          const response = await apiFetch(endpoint, { method: 'POST', body: JSON.stringify(bodyPayload) });
          data = await response.json();
          rows = mode === 'chat' ? (data.data?.chats || []) : (data.data?.contacts || []);
        }
        if (currentToken !== token) return;
        list.innerHTML = '';
        if (!data.success || !rows.length) {
          const emptyText = mode === 'chat' && communityOnly && communityId
            ? (query ? 'No linked community group matched' : 'No linked community groups found')
            : (query ? 'No match found' : 'No rows found');
          list.innerHTML = `<div style="font-size:12px;color:var(--text-2);padding:12px;text-align:center;">${emptyText}</div>`;
          return;
        }
        rows.forEach((item) => {
          const value = pickValueForField(field, item, mode);
          if (!value) return;
          const label = mode === 'chat' ? chatLabel(item) : contactLabel(item);
          const sub = mode === 'chat'
            ? String(item.id || item.jid || '')
            : String(item.phone || item.jid || item.id || '');
          const row = document.createElement('button');
          row.type = 'button';
          row.style.cssText = 'width:100%;display:flex;align-items:center;gap:9px;text-align:left;background:var(--bg-2);border:1px solid var(--bg-3);border-radius:9px;padding:8px 9px;color:var(--text-1);cursor:pointer;';
          row.innerHTML = `<span style="width:28px;height:28px;border-radius:999px;background:${mode === 'chat' ? '#0f766e' : '#334155'};display:inline-flex;align-items:center;justify-content:center;flex-shrink:0;"><i class="bi ${mode === 'chat' ? 'bi-chat-left-text' : 'bi-person'}"></i></span><span style="min-width:0;flex:1;"><span style="display:block;font-size:12px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc(label)}</span><span style="display:block;font-size:10px;color:var(--text-2);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc(sub || value)}</span></span>`;
          row.onclick = () => {
            applyAutomationPickedValue(input, field, value);
            close();
          };
          list.appendChild(row);
        });
      } catch (error) {
        if (currentToken === token) list.innerHTML = `<div style="font-size:12px;color:#ef4444;padding:12px;text-align:center;">${esc(error?.message || 'Search failed')}</div>`;
      }
    };
    let timer = null;
    search.oninput = () => {
      clearTimeout(timer);
      timer = setTimeout(renderRows, 220);
    };
    renderRows();
    setTimeout(() => search.focus(), 50);
  }

  function openAutomationVariablePicker({ input, variables = [], specialTags = [] } = {}) {
    const { card, body, close } = _mkOverlay({
      id: 'automationVariablePickerOverlay',
      title: 'Pick data',
      icon: 'bi-braces',
      zIndex: 9900,
      noBackdropClose: false,
    });
    card.style.width = 'min(540px,94vw)';
    body.style.cssText = 'padding:12px 14px 14px;max-height:min(74vh,620px);display:flex;flex-direction:column;gap:10px;';

    const search = document.createElement('input');
    search.type = 'text';
    search.placeholder = 'Search flow data or special WhatsApp data';
    search.style.cssText = 'width:100%;box-sizing:border-box;background:var(--bg-2);border:1px solid var(--bg-4);border-radius:9px;padding:8px 10px;color:var(--text-1);font-size:12px;';
    const list = document.createElement('div');
    list.style.cssText = 'min-height:240px;max-height:430px;overflow:auto;display:flex;flex-direction:column;gap:6px;';
    body.append(search, list);

    const rows = [
      ...specialTags.map((item) => ({ ...item, group: 'Special' })),
      ...variables.map((token) => ({ token, label: token.replace(/[{}]/g, ''), detail: 'flow variable', group: 'Flow' })),
    ];
    const render = () => {
      const q = search.value.trim().toLowerCase();
      const filtered = rows.filter((row) => !q || [row.token, row.label, row.detail, row.group].some((value) => String(value || '').toLowerCase().includes(q)));
      list.innerHTML = '';
      if (!filtered.length) {
        list.innerHTML = '<div style="font-size:12px;color:var(--text-2);padding:12px;text-align:center;">No data found</div>';
        return;
      }
      filtered.forEach((item) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.style.cssText = 'width:100%;display:grid;grid-template-columns:auto 1fr;gap:8px;text-align:left;align-items:center;background:var(--bg-2);border:1px solid var(--bg-3);border-radius:9px;padding:8px 9px;color:var(--text-1);cursor:pointer;';
        btn.innerHTML = `<span style="width:26px;height:26px;border-radius:8px;background:${item.group === 'Special' ? 'rgba(20,184,166,.16)' : 'rgba(79,70,229,.16)'};display:inline-flex;align-items:center;justify-content:center;color:${item.group === 'Special' ? '#5eead4' : '#a5b4fc'};"><i class="bi ${item.group === 'Special' ? 'bi-database' : 'bi-braces'}"></i></span>
          <span style="min-width:0;">
            <span style="display:flex;align-items:center;gap:6px;min-width:0;"><span style="font-size:12px;font-weight:700;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(item.label)}</span><span style="font-size:9px;border:1px solid var(--bg-4);border-radius:999px;padding:1px 5px;color:var(--text-2);">${esc(item.group)}</span></span>
            <span style="display:block;font-family:ui-monospace,Consolas,monospace;font-size:10px;color:#9bd7ff;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(item.token)}</span>
            <span style="display:block;font-size:10px;color:var(--text-2);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(item.detail || '')}</span>
          </span>`;
        btn.onclick = () => {
          input.value = item.token;
          input.dispatchEvent(new Event('input', { bubbles: true }));
          close();
        };
        list.appendChild(btn);
      });
    };
    search.oninput = render;
    render();
    setTimeout(() => search.focus(), 50);
  }

  function openAutomationInputExpansionModal(input, options = {}) {
    if (!input) return;
    const fieldLabel = options.label || input.getAttribute('aria-label') || input.placeholder || 'Text';
    const { card, body, close } = _mkOverlay({
      id: 'automationInputExpansionOverlay',
      title: fieldLabel,
      subtitle: 'Expanded editor',
      icon: 'bi-arrows-fullscreen',
      zIndex: 9950,
      noBackdropClose: true,
    });
    card.style.width = 'min(820px,96vw)';
    card.style.maxHeight = '88vh';
    body.style.cssText = 'padding:12px;display:flex;flex-direction:column;gap:10px;min-height:min(58vh,520px);';
    const editor = document.createElement('textarea');
    editor.value = input.value || '';
    editor.placeholder = input.placeholder || '';
    editor.spellcheck = input.spellcheck !== false;
    editor.style.cssText = 'width:100%;min-height:360px;flex:1;box-sizing:border-box;background:var(--bg-1);border:1px solid var(--bg-4);border-radius:10px;padding:10px 12px;color:var(--text-1);font-size:12px;line-height:1.5;resize:vertical;font-family:inherit;';
    const footer = document.createElement('div');
    footer.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:8px;';
    const leftActions = document.createElement('div');
    leftActions.style.cssText = 'display:flex;align-items:center;gap:8px;';
    const copyBtn = document.createElement('button');
    copyBtn.type = 'button';
    copyBtn.className = 'btn-secondary-sm';
    copyBtn.innerHTML = '<i class="bi bi-copy"></i><span>Copy</span>';
    copyBtn.onclick = () => {
      copyText(editor.value);
      showToast('Copied');
    };
    const clearBtn = document.createElement('button');
    clearBtn.type = 'button';
    clearBtn.className = 'btn-secondary-sm';
    clearBtn.innerHTML = '<i class="bi bi-eraser"></i><span>Clear</span>';
    clearBtn.onclick = () => {
      editor.value = '';
      editor.focus();
    };
    leftActions.append(copyBtn, clearBtn);
    const rightActions = document.createElement('div');
    rightActions.style.cssText = 'display:flex;align-items:center;gap:8px;';
    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'btn-secondary-sm';
    cancelBtn.textContent = 'Cancel';
    cancelBtn.onclick = close;
    const saveBtn = document.createElement('button');
    saveBtn.type = 'button';
    saveBtn.className = 'btn-primary-sm';
    saveBtn.innerHTML = '<i class="bi bi-check2"></i><span>Apply</span>';
    const applyValue = () => {
      input.value = editor.value;
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
      close();
      input.focus();
    };
    saveBtn.onclick = applyValue;
    editor.addEventListener('keydown', (event) => {
      if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
        event.preventDefault();
        applyValue();
      }
    });
    rightActions.append(cancelBtn, saveBtn);
    footer.append(leftActions, rightActions);
    body.append(editor, footer);
    setTimeout(() => {
      editor.focus();
      editor.setSelectionRange(editor.value.length, editor.value.length);
    }, 40);
  }

  function attachAutomationInputExpansion(input, options = {}) {
    if (!input || input._automationExpansionAttached || input.tagName === 'SELECT') return;
    const type = String(input.type || '').toLowerCase();
    if (input.tagName !== 'TEXTAREA' && !['text', 'search', 'url', 'tel', 'email', 'number', 'password'].includes(type)) return;
    input._automationExpansionAttached = true;
    const priorTitle = input.title || '';
    input.title = priorTitle ? `${priorTitle} · Double-click to expand` : 'Double-click to expand';
    input.addEventListener('dblclick', (event) => {
      event.preventDefault();
      event.stopPropagation();
      openAutomationInputExpansionModal(input, options);
    });
  }

  function appendAutomationVariableButton(inputRow, input, variables = []) {
    const pickBtn = document.createElement('button');
    pickBtn.type = 'button';
    pickBtn.title = 'Pick flow data';
    pickBtn.setAttribute('aria-label', 'Pick flow data');
    pickBtn.innerHTML = '<i class="bi bi-braces"></i>';
    pickBtn.style.cssText = 'width:34px;flex-shrink:0;background:var(--bg-2);border:1px solid var(--bg-4);border-radius:7px;color:var(--text-1);cursor:pointer;display:inline-flex;align-items:center;justify-content:center;';
    pickBtn.onclick = () => openAutomationVariablePicker({ input, variables, specialTags: automationSpecialVariableTags });
    inputRow.appendChild(pickBtn);
  }

  function parseLogicBlocksForUi(value, allowEmpty = false) {
    let parsed = null;
    try { parsed = JSON.parse(String(value || '').trim() || '[]'); } catch {}
    const normalizeRule = (rule = {}) => ({
      source: String(rule.source || rule.path || rule.left || rule.field || ''),
      operator: String(rule.operator || rule.op || 'equal'),
      match: String(rule.match ?? rule.value ?? rule.right ?? rule.expected ?? ''),
    });
    const normalizeBlock = (block = {}) => ({
      rules: Array.isArray(block.rules) ? block.rules.map(normalizeRule) : [],
    });
    let blocks = [];
    if (Array.isArray(parsed)) {
      blocks = parsed.some((item) => Array.isArray(item?.rules))
        ? parsed.map(normalizeBlock)
        : [{ rules: parsed.map(normalizeRule) }];
    } else if (parsed && typeof parsed === 'object') {
      blocks = Array.isArray(parsed.blocks) ? parsed.blocks.map(normalizeBlock) : [normalizeBlock(parsed)];
    }
    blocks = blocks.filter((block) => block.rules.length);
    if (allowEmpty && !blocks.length) return [];
    return blocks.length ? blocks : [{ rules: [{ source: '{text}', operator: 'contains', match: '' }] }];
  }

  function renderLogicBlocksEditor(host, nodeData, variables = [], onChange = null) {
    const operatorOptions = ['equal', 'not_equal', 'contains', 'regex', 'exists', 'not_exists', 'one_of'];
    let blocks = parseLogicBlocksForUi(nodeData.logicBlocks);
    const sync = (notify = false) => {
      nodeData.logicBlocks = JSON.stringify(blocks, null, 2);
      if (notify && onChange) onChange();
    };
    const rerender = () => {
      host.innerHTML = '';
      host.style.cssText = 'grid-column:1 / -1;display:flex;flex-direction:column;gap:8px;min-width:0;';
      const head = document.createElement('div');
      head.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:8px;';
      const title = document.createElement('div');
      title.innerHTML = '<div style="font-size:10px;color:var(--text-2);">Logic Blocks</div><div style="font-size:9.5px;color:var(--text-3,#8696a0);margin-top:2px;">Rules inside a block use AND. Any matching block passes as OR.</div>';
      const addBlock = document.createElement('button');
      addBlock.type = 'button';
      addBlock.className = 'btn-secondary-sm';
      addBlock.innerHTML = '<i class="bi bi-plus-lg"></i><span>Add OR Block</span>';
      addBlock.onclick = () => {
        blocks.push({ rules: [{ source: '', operator: 'equal', match: '' }] });
        sync(true);
        rerender();
      };
      head.append(title, addBlock);
      host.appendChild(head);

      blocks.forEach((block, blockIndex) => {
        const card = document.createElement('div');
        card.style.cssText = 'border:1px solid var(--bg-3);border-radius:8px;background:var(--bg-2);padding:8px;display:flex;flex-direction:column;gap:7px;';
        const blockHead = document.createElement('div');
        blockHead.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:8px;';
        const blockTitle = document.createElement('div');
        blockTitle.textContent = `OR Block ${blockIndex + 1}`;
        blockTitle.style.cssText = 'font-size:11px;font-weight:700;color:var(--text-1);';
        const blockActions = document.createElement('div');
        blockActions.style.cssText = 'display:flex;gap:6px;align-items:center;';
        const addRule = document.createElement('button');
        addRule.type = 'button';
        addRule.className = 'btn-secondary-sm';
        addRule.textContent = 'Add AND Rule';
        addRule.onclick = () => {
          block.rules.push({ source: '', operator: 'equal', match: '' });
          sync(true);
          rerender();
        };
        blockActions.appendChild(addRule);
        if (blocks.length > 1) {
          const removeBlock = document.createElement('button');
          removeBlock.type = 'button';
          removeBlock.className = 'btn-secondary-sm';
          removeBlock.innerHTML = '<i class="bi bi-trash"></i>';
          removeBlock.title = 'Remove OR block';
          removeBlock.onclick = () => {
            blocks.splice(blockIndex, 1);
            sync(true);
            rerender();
          };
          blockActions.appendChild(removeBlock);
        }
        blockHead.append(blockTitle, blockActions);
        card.appendChild(blockHead);

        block.rules.forEach((rule, ruleIndex) => {
          const row = document.createElement('div');
          row.style.cssText = 'display:grid;grid-template-columns:minmax(120px,1fr) 128px minmax(120px,1fr) 32px;gap:6px;align-items:center;';
          const sourceWrap = document.createElement('div');
          sourceWrap.style.cssText = 'display:flex;gap:6px;min-width:0;';
          const source = document.createElement('input');
          source.type = 'text';
          source.placeholder = 'Source or comma list, e.g. A,"B, C"';
          source.value = rule.source || '';
          source.style.cssText = 'width:100%;min-width:0;background:var(--bg-1);border:1px solid var(--bg-4);border-radius:7px;padding:7px 8px;color:var(--text-1);font-size:11px;';
          attachAutomationInputExpansion(source, { label: 'Logic source' });
          source.oninput = () => { rule.source = source.value; sync(); };
          sourceWrap.appendChild(source);
          appendAutomationVariableButton(sourceWrap, source, variables);
          const operator = document.createElement('select');
          operator.style.cssText = 'width:100%;background:var(--bg-1);border:1px solid var(--bg-4);border-radius:7px;padding:7px 8px;color:var(--text-1);font-size:11px;';
          operatorOptions.forEach((optionValue) => {
            const opt = document.createElement('option');
            opt.value = optionValue;
            opt.textContent = optionValue;
            operator.appendChild(opt);
          });
          operator.value = operatorOptions.includes(rule.operator) ? rule.operator : 'equal';
          operator.onchange = () => { rule.operator = operator.value; sync(true); rerender(); };
          const matchWrap = document.createElement('div');
          matchWrap.style.cssText = 'display:flex;gap:6px;min-width:0;';
          const match = document.createElement('input');
          match.type = 'text';
          match.placeholder = ['exists', 'not_exists'].includes(operator.value) ? 'No match value' : 'Match or comma list, e.g. A,"B, C"';
          match.value = rule.match || '';
          match.disabled = ['exists', 'not_exists'].includes(operator.value);
          match.style.cssText = `width:100%;min-width:0;background:var(--bg-1);border:1px solid var(--bg-4);border-radius:7px;padding:7px 8px;color:var(--text-1);font-size:11px;${match.disabled ? 'opacity:.55;' : ''}`;
          attachAutomationInputExpansion(match, { label: 'Logic match' });
          match.oninput = () => { rule.match = match.value; sync(); };
          matchWrap.appendChild(match);
          if (!match.disabled) appendAutomationVariableButton(matchWrap, match, variables);
          const removeRule = document.createElement('button');
          removeRule.type = 'button';
          removeRule.innerHTML = '<i class="bi bi-x-lg"></i>';
          removeRule.title = 'Remove rule';
          removeRule.style.cssText = 'width:32px;height:31px;background:var(--bg-1);border:1px solid var(--bg-4);border-radius:7px;color:var(--text-2);cursor:pointer;';
          removeRule.onclick = () => {
            block.rules.splice(ruleIndex, 1);
            if (!block.rules.length) block.rules.push({ source: '', operator: 'equal', match: '' });
            sync(true);
            rerender();
          };
          row.append(sourceWrap, operator, matchWrap, removeRule);
          card.appendChild(row);
        });
        host.appendChild(card);
      });
      sync();
    };
    rerender();
  }

  function openNewNodeSettings(item) {
    const flow = getActiveFlow();
    if (!flow) return showToast('Create or select a flow first');
    const idx = flow.definition.nodes.length;
    const meta = FLOW_NODE_REGISTRY[item.type] || item;
    const draft = {
      id: '',
      type: item.type,
          x: Math.max(FLOW_NODE_SAFE_X, 80 + (idx % 4) * 240),
          y: Math.max(FLOW_NODE_SAFE_Y, 60 + Math.floor(idx / 4) * 140),
      data: baseNodeData(item),
    };
    let customNodeId = '';
    let nodeIdEdited = false;
    const { card, body, close } = _mkOverlay({
      id: 'automationNewNodeSettingsOverlay',
      title: `Add ${meta?.label || item.type}`,
      subtitle: 'Fill required settings before the node is added to the flow.',
      icon: 'bi-plus-circle',
      zIndex: 9500,
      noBackdropClose: true,
    });
    card.style.width = 'min(620px,94vw)';
    card.style.maxHeight = '88vh';
    body.style.cssText = 'padding:0;display:flex;flex-direction:column;min-height:0;max-height:calc(88vh - 58px);';

    const formHost = document.createElement('div');
    formHost.style.cssText = 'padding:12px;overflow:auto;display:flex;flex-direction:column;gap:9px;min-height:0;';
    const footer = document.createElement('div');
    footer.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:10px;padding:10px 12px;border-top:1px solid var(--bg-3);background:var(--bg-1);flex-shrink:0;';
    const saveStatus = document.createElement('div');
    saveStatus.style.cssText = 'font-size:10.5px;color:var(--text-2);line-height:1.4;min-width:0;';
    const actions = document.createElement('div');
    actions.style.cssText = 'display:flex;align-items:center;justify-content:flex-end;gap:8px;flex-shrink:0;';
    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'btn-secondary-sm';
    cancelBtn.textContent = 'Cancel';
    cancelBtn.onclick = close;
    const saveNodeBtn = document.createElement('button');
    saveNodeBtn.type = 'button';
    saveNodeBtn.className = 'btn-primary-sm';
    saveNodeBtn.innerHTML = '<i class="bi bi-check2"></i><span>Save Node</span>';
    saveNodeBtn.style.display = 'inline-flex';
    saveNodeBtn.style.alignItems = 'center';
    saveNodeBtn.style.gap = '6px';
    actions.append(cancelBtn, saveNodeBtn);
    footer.append(saveStatus, actions);
    body.append(formHost, footer);

    const fieldMetaFor = (key) => {
      const common = {
        label: { label: 'Label', placeholder: meta?.label || item.type },
        eventType: { label: 'Event', placeholder: 'Choose an event' },
        logicMode: { label: 'Logic', placeholder: 'Blocks', options: ['advanced'], defaultValue: 'advanced', help: 'Logic is configured with blocks below. Legacy simple modes are converted automatically.' },
        source: { label: 'Source', placeholder: 'Pick flow data, special data, path, or literal' },
        match: { label: 'Match', placeholder: 'Pick flow data, special data, path, or literal' },
        value: { label: 'Value', placeholder: 'Keyword / message / URL / delay ms' },
        aiProvider: { label: 'Provider', placeholder: 'Choose AI provider', options: AI_PROVIDER_OPTIONS, defaultValue: 'openai' },
        apiKey: { label: 'API Key', placeholder: 'Provider API key' },
        accountId: { label: 'Cloudflare Account ID', placeholder: 'Cloudflare account id' },
        model: { label: 'Model', placeholder: 'gpt-4o-mini / deepseek-v4-pro / @cf/...' },
        responseFormat: { label: 'Response Format', placeholder: 'Choose format', options: ['auto', 'json', 'text'], defaultValue: 'auto' },
        maxTokens: { label: 'Max Tokens', placeholder: '600', type: 'number' },
        temperature: { label: 'Temperature', placeholder: '0.1', type: 'number' },
        prompt: { label: 'Prompt', placeholder: 'Tell the AI what to do. Insert {variables} here.', multiline: true },
        mode: { label: 'Mode', placeholder: 'understand', options: ['understand', 'extract', 'route', 'reply', 'transform', 'summarize'], defaultValue: 'understand' },
        task: { label: 'Task', placeholder: 'What should the AI module decide or produce?', multiline: true },
        schema: { label: 'Schema', placeholder: '{"route":"string","type":"string","missing":{"fields":[],"count":0},"reply":"string"}', multiline: true },
        requiredFields: { label: 'Required Fields', placeholder: 'route, type, reply', multiline: true },
        aiTools: { label: 'Tools', placeholder: 'context,compact,memory,transform,schema', help: 'Comma-separated internal tools used before the AI request.' },
        aiDryRun: { label: 'Try AI / Preview', placeholder: 'false', options: ['false', 'true'], defaultValue: 'false', help: 'When true, builds the AI request and logs the compacted prompt without calling the provider or requiring an API key.' },
        memory: { label: 'Memory', placeholder: '{pendingContext} or compact memory JSON', multiline: true },
        memoryMode: { label: 'Memory Mode', placeholder: 'current', options: ['current', 'all'], defaultValue: 'current', help: 'Use all to expose every saved context for this flow, chat, and sender.' },
        includeAllMemory: { label: 'Include All Memory', placeholder: 'false', options: ['false', 'true'], defaultValue: 'false' },
        transform: { label: 'Transform', placeholder: 'trim, normalize_whitespace', multiline: true, help: 'Deterministic text transforms before AI runs.' },
        promptBudgetChars: { label: 'Prompt Budget', placeholder: '6000', type: 'number', help: 'Maximum resolved AI prompt characters before automatic compaction.' },
        contextBudgetChars: { label: 'Context Budget', placeholder: '2000', type: 'number' },
        memoryBudgetChars: { label: 'Memory Budget', placeholder: '1500', type: 'number' },
        maxDepth: { label: 'Max Depth', placeholder: '4', type: 'number' },
        maxKeys: { label: 'Max Keys', placeholder: '24', type: 'number' },
        maxItems: { label: 'Max Items', placeholder: '8', type: 'number' },
        maxString: { label: 'Max String', placeholder: '700', type: 'number' },
        outputFields: { label: 'Output Fields', placeholder: 'type\npriority\ncontactPhone=responseFirst.contact.phone', multiline: true, help: 'Optional visible output names for AI JSON. Use fieldName or fieldName=responseJson.path.' },
      context: { label: 'Context', placeholder: 'Runtime data, JSON, or instructions', multiline: true },
      includeFields: { label: 'Include Fields', placeholder: 'text, chatId, sender, pendingData', multiline: true },
      excludeFields: { label: 'Exclude Fields', placeholder: 'apiKey, rawMessage', multiline: true },
      clearMode: { label: 'Clear Mode', placeholder: 'current', options: ['current', 'all'], defaultValue: 'current', help: 'Use all to clear every saved follow-up context for this chat and sender.' },
      contextKey: { label: 'Context Key', placeholder: 'default or *', help: 'Optional. Leave blank to use this flow\'s follow-up context key. Use * to clear all contexts.' },
      text: { label: 'Text', placeholder: 'Message text or keyword', multiline: true },
        chatId: { label: 'Target Chat', placeholder: state.activeChatId || 'Search and pick a chat' },
        targetChatId: { label: 'Forward To', placeholder: 'Search and pick destination chat' },
        sender: { label: 'Sender JID', placeholder: 'Search and pick sender' },
        participant: { label: 'Participant', placeholder: 'Search and pick participant' },
        participants: { label: 'Participants', placeholder: 'One JID per line', multiline: true },
        contactId: { label: 'Contact JID', placeholder: 'Search and pick a contact' },
        mentionedJids: { label: 'Mentioned JIDs', placeholder: 'Pick mentioned contacts, or paste JSON array', multiline: true },
        phone: { label: 'Phone', placeholder: 'Search and pick a contact' },
        method: { label: 'Method', placeholder: 'GET / POST / PUT / PATCH / DELETE', options: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'], defaultValue: 'POST' },
        url: { label: 'URL', placeholder: 'https://example.com', type: 'url', fullWidth: true },
        body: { label: 'Body', placeholder: '{"text":"{text}"}', multiline: true },
        cacheTtlSeconds: { label: 'Cache Timer (s)', placeholder: '0 = disabled, e.g. 300', type: 'number', help: 'Optional. Cache successful GET response for this many seconds. Leave blank or 0 to disable.' },
        cacheKey: { label: 'Cache Key', placeholder: 'identity:{phone}', help: 'Optional. Use variables to share cache across identical lookups. Leave blank to cache by method and URL.' },
        mapType: { label: 'Type', placeholder: 'json', options: ['json', 'list', 'text'], defaultValue: 'json' },
        sourcePath: { label: 'Source Path', placeholder: 'responseData', help: 'JSON path to map. Use donor_filter.responseData, responseData, responseJson, or result.' },
        mapTemplate: { label: 'Map Template', placeholder: '{"name":"{response.name}","phone":"{response.contact.phone}"}', multiline: true, help: 'Optional JSON or text template applied to each row. Leave empty to keep source JSON.' },
        listTemplate: { label: 'List Template', placeholder: '{response.name} - {response.contact.phone}', multiline: true, help: 'Optional compact row text for responseListText.' },
        listFields: { label: 'List Fields', placeholder: 'Name=response.name\nPhone=response.contact.phone', multiline: true, help: 'Optional readable list output. One field per line as Label=response.path or Label=path.' },
        listLimit: { label: 'List Limit', placeholder: '10', type: 'number', help: 'Maximum rows included in responseListText.' },
        mediaKind: { label: 'Media Type', placeholder: 'Choose media', options: ['image', 'video', 'audio', 'document'] },
        contentType: { label: 'Content Type', placeholder: 'Choose content', options: ['text', 'image', 'video', 'audio', 'document', 'location', 'contact', 'poll'] },
        chatAction: { label: 'Chat Action', placeholder: 'Choose chat action', options: ['react', 'forward', 'archive', 'mute', 'pin', 'block', 'label', 'disappearing', 'typing', 'recording', 'paused', 'available', 'unavailable', 'presence_subscribe'] },
        presenceAction: { label: 'Presence', placeholder: 'Choose presence', options: ['subscribe', 'available', 'unavailable', 'composing', 'recording', 'paused', 'typing'] },
        groupAction: { label: 'Group Action', placeholder: 'Choose group action', options: ['add', 'remove', 'promote', 'demote', 'approve_join', 'subject', 'description', 'setting'] },
        profileAction: { label: 'Profile / Status Action', placeholder: 'Choose action', options: ['profile_status', 'profile_name', 'text_status'] },
        message: { label: 'Message', placeholder: 'Message to send', multiline: true },
        waitSeconds: { label: 'Wait Since Last Send (s)', placeholder: '0', type: 'number', help: 'Optional minimum gap from the previous completed send to this send. First send does not wait.' },
        replyToSource: { label: 'Reply To Source', placeholder: 'false', options: ['false', 'true'], defaultValue: 'false', help: 'When true, send as a WhatsApp quoted reply to the trigger message.' },
        matchRules: { label: 'Match Rules', placeholder: 'field={node.field}', multiline: true, help: 'Optional legacy filter rules. Prefer Logic Blocks for conditions and Map JSON for data shaping.' },
        logicBlocks: { label: 'Logic Blocks', placeholder: '[{\"rules\":[{\"source\":\"{response.name}\",\"operator\":\"exists\",\"match\":\"\"}]}]', multiline: true },
        listFields: { label: 'List Fields', placeholder: 'Name=response.name\nPhone=response.contact.phone', multiline: true },
        listTemplate: { label: 'List Template', placeholder: 'Name: {response.name} | Batch: {response.batch} | Phone: {response.contact.phone}', multiline: true },
        question: { label: 'Question', placeholder: 'Poll question' },
        options: { label: 'Options', placeholder: 'One per line', multiline: true },
        coordinates: { label: 'Coordinates', placeholder: '23.8103,90.4125' },
        reaction: { label: 'Reaction', placeholder: '👍' },
        messageId: { label: 'Message ID', placeholder: 'BAE5...' },
        subject: { label: 'Subject', placeholder: 'Updated group subject' },
        description: { label: 'Description', placeholder: 'Updated group description', multiline: true },
        setting: { label: 'Setting', placeholder: 'announcement / restrict / memberAddMode / joinApprovalMode', options: ['announcement', 'restrict', 'memberAddMode', 'joinApprovalMode'] },
        settingValue: { label: 'Setting Value', placeholder: 'true / false / value', options: ['true', 'false'] },
        receipt: { label: 'Receipt', placeholder: 'read / delivery / played', options: ['read', 'delivery', 'played'] },
        updateType: { label: 'Update Type', placeholder: 'edit / revoke / receipt / reaction', options: ['edit', 'revoke', 'receipt', 'reaction', 'star', 'media'] },
        presenceState: { label: 'Presence State', placeholder: 'Choose presence state', options: ['available', 'unavailable', 'composing', 'recording', 'paused'] },
        status: { label: 'Status', placeholder: 'New profile status' },
        name: { label: 'Name', placeholder: 'Display name' },
        delay: { label: 'Delay (ms)', placeholder: '1000', type: 'number' },
      };
      return common[key] || { label: titleCase(key), placeholder: '' };
    };

    const generatedNodeId = () => uniqueNodeId(flow, draft.data?.label || baseNodeIdForType(draft.type));
    const previewNodeId = () => nodeIdEdited ? String(customNodeId || '').trim() : generatedNodeId();
    const setCreationStatus = () => {
      const statusDraft = { ...draft, id: previewNodeId() };
      const missingFields = getNodeCreationMissingFields(statusDraft);
      const idErrors = getNodeCreationIdErrors(flow, statusDraft);
      const issues = [...missingFields.map(titleCase), ...idErrors];
      saveStatus.textContent = issues.length
        ? `Fix: ${issues.join(', ')}`
        : 'Ready to add. Node ID locks after save.';
      saveStatus.style.color = issues.length ? '#fecaca' : '#9bd7b5';
      return { missingFields, idErrors };
    };

    const renderSettings = () => {
      const nodeId = previewNodeId();
      draft.id = nodeId;
      const initialInputs = getNodeFields(draft.type, draft.data).inputs || [];
      ['chatId', 'targetChatId', 'groupId'].forEach((key) => {
        if (initialInputs.includes(key) && !String(draft.data?.[key] || '').trim() && state.activeChatId) {
          draft.data[key] = state.activeChatId;
        }
      });
      const requiredFields = new Set(getNodeCreationRequiredFields(draft.type, draft.data));
      const missingFields = getNodeCreationMissingFields(draft);
      const missingFieldSet = new Set(missingFields);
      const idErrors = getNodeCreationIdErrors(flow, draft);
      saveStatus.textContent = [...missingFields.map(titleCase), ...idErrors].length
        ? `Fix: ${[...missingFields.map(titleCase), ...idErrors].join(', ')}`
        : 'Ready to add. Node ID locks after save.';
      saveStatus.style.color = (missingFields.length || idErrors.length) ? '#fecaca' : '#9bd7b5';
      formHost.innerHTML = '';

      const idBox = document.createElement('div');
      idBox.style.cssText = 'grid-column:1 / -1;display:flex;align-items:flex-end;justify-content:space-between;gap:10px;border:1px solid var(--bg-3);border-radius:9px;background:rgba(0,168,132,.08);padding:8px 9px;';
      const idMeta = document.createElement('div');
      idMeta.style.cssText = 'min-width:0;flex:1;';
      const idLabel = document.createElement('div');
      idLabel.textContent = 'Node ID';
      idLabel.style.cssText = 'font-size:10px;color:var(--text-2);';
      const idInput = document.createElement('input');
      idInput.type = 'text';
      idInput.value = nodeId;
      idInput.placeholder = generatedNodeId();
      idInput.spellcheck = false;
      idInput.title = nodeId || 'Use letters, numbers, and underscores, starting with a letter.';
      idInput.style.cssText = `margin-top:4px;width:100%;box-sizing:border-box;background:var(--bg-1);border:1px solid ${idErrors.length ? 'rgba(239,68,68,.7)' : 'var(--bg-4)'};border-radius:8px;padding:7px 9px;color:#9bd7ff;font-family:ui-monospace,Consolas,monospace;font-size:12px;`;
      idInput.oninput = () => {
        nodeIdEdited = true;
        customNodeId = idInput.value;
        draft.id = previewNodeId();
        idInput.title = draft.id || 'Use letters, numbers, and underscores, starting with a letter.';
        const nextIdErrors = getNodeCreationIdErrors(flow, draft);
        idInput.style.borderColor = nextIdErrors.length ? 'rgba(239,68,68,.7)' : 'var(--bg-4)';
        setCreationStatus();
      };
      idInput.onchange = idInput.oninput;
      const idHelp = document.createElement('div');
      idHelp.textContent = 'Used in variables like {node_id.field}.';
      idHelp.style.cssText = 'font-size:9.5px;color:var(--text-3,#8696a0);margin-top:3px;line-height:1.35;';
      idMeta.append(idLabel, idInput, idHelp);
      idBox.appendChild(idMeta);
      formHost._automationIdInput = idInput;
      const copyPreviewBtn = document.createElement('button');
      copyPreviewBtn.type = 'button';
      copyPreviewBtn.title = 'Copy node ID';
      copyPreviewBtn.innerHTML = '<i class="bi bi-copy"></i>';
      copyPreviewBtn.style.cssText = 'width:32px;height:30px;background:var(--bg-2);border:1px solid var(--bg-4);border-radius:7px;color:var(--text-1);cursor:pointer;';
      copyPreviewBtn.onclick = () => copyText(`{${previewNodeId()}}`);
      idBox.appendChild(copyPreviewBtn);

      const nodeInputs = getNodeFields(draft.type, draft.data).inputs || [];
      const extraKeys = [];
      if (draft.type === 'trigger_event' || FLOW_OBJECT_TRIGGER_TYPES.has(draft.type)) extraKeys.push('eventType');
      if (!nodeInputs.length && !String(draft.type || '').startsWith('trigger_')) extraKeys.push('value');
      const fields = ['label', ...new Set([...extraKeys, ...nodeInputs])];
      const grid = document.createElement('div');
      grid.style.cssText = 'display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:8px;';
      formHost.appendChild(grid);

      fields.forEach((key) => {
        const metaField = fieldMetaFor(key);
        if (draft.type === 'condition_logic' && key === 'logicBlocks') {
          const wrap = document.createElement('div');
          renderLogicBlocksEditor(wrap, draft.data, [], setCreationStatus);
          grid.appendChild(wrap);
          return;
        }
        if (['chatId', 'targetChatId', 'groupId'].includes(key) && !String(draft.data?.[key] || '').trim() && state.activeChatId) {
          draft.data[key] = state.activeChatId;
        }
        const isRequired = requiredFields.has(key);
        const isMissing = missingFieldSet.has(key);
        const wrap = document.createElement('div');
        wrap.style.cssText = `min-width:0;${(metaField.multiline || metaField.fullWidth) ? 'grid-column:1 / -1;' : ''}`;
        const labelRow = document.createElement('div');
        labelRow.style.cssText = 'display:flex;align-items:center;gap:5px;margin-bottom:3px;';
        const lbl = document.createElement('div');
        lbl.textContent = metaField.label;
        lbl.style.cssText = 'font-size:10px;color:var(--text-2);';
        labelRow.appendChild(lbl);
        if (isRequired) {
          const req = document.createElement('span');
          req.textContent = isMissing ? 'required' : 'required ok';
          req.style.cssText = `border:1px solid ${isMissing ? 'rgba(239,68,68,.5)' : 'rgba(0,168,132,.45)'};border-radius:999px;padding:1px 5px;font-size:9px;color:${isMissing ? '#fca5a5' : '#7dd3a7'};`;
          labelRow.appendChild(req);
        }
        const fixedSelect = (key === 'eventType') || (Array.isArray(metaField.options) && metaField.options.length);
        const input = fixedSelect ? document.createElement('select') : (metaField.multiline ? document.createElement('textarea') : document.createElement('input'));
        if (key === 'eventType') {
          const objectGroup = FLOW_OBJECT_TRIGGER_TYPES.has(draft.type) ? draft.type.replace(/^trigger_/, '') : '';
          const selectedEventType = FLOW_OBJECT_TRIGGER_TYPES.has(draft.type)
            ? normalizeObjectTriggerEventType(draft.type, draft.data?.eventType)
            : (draft.data?.eventType || 'trigger_incoming_message');
          appendFlowEventOptions(input, selectedEventType, objectGroup);
          input.value = selectedEventType;
        } else if (fixedSelect && metaField.options) {
          const blank = document.createElement('option');
          blank.value = '';
          blank.textContent = metaField.placeholder || 'Select value';
          input.appendChild(blank);
          metaField.options.forEach((optValue) => {
            const opt = document.createElement('option');
            opt.value = optValue;
            opt.textContent = optValue;
            input.appendChild(opt);
          });
          input.value = draft.data?.[key] || metaField.defaultValue || '';
        } else {
          if (!metaField.multiline) {
            const suggestedType = automationInputTypeForField(key, metaField);
            input.type = fieldSupportsVariablePicker(key, metaField) && suggestedType === 'number' ? 'text' : suggestedType;
            if (input.type === 'number') input.step = 'any';
            if (Array.isArray(metaField.options) && metaField.options.length) {
              const listId = `automationNewNodeOptions_${key}`.replace(/[^\w-]/g, '_');
              input.setAttribute('list', listId);
              input._automationDatalist = document.createElement('datalist');
              input._automationDatalist.id = listId;
              metaField.options.forEach((optValue) => {
                const opt = document.createElement('option');
                opt.value = optValue;
                input._automationDatalist.appendChild(opt);
              });
            }
          }
          input.placeholder = metaField.placeholder || '';
          input.value = draft.data?.[key] || '';
        }
        input.style.cssText = `width:100%;box-sizing:border-box;background:var(--bg-1);border:1px solid ${isMissing ? 'rgba(239,68,68,.7)' : 'var(--bg-4)'};border-radius:8px;padding:7px 9px;color:var(--text-1);font-size:11px;${metaField.multiline ? 'min-height:70px;resize:vertical;' : ''}`;
        attachAutomationInputExpansion(input, { label: metaField.label });
        input.oninput = () => {
          draft.data = draft.data || {};
          draft.data[key] = input.value;
          if (key === 'eventType' && FLOW_OBJECT_TRIGGER_TYPES.has(draft.type)) {
            draft.data[key] = normalizeObjectTriggerEventType(draft.type, input.value);
          }
          if (['eventType', 'logicMode', 'mediaKind', 'contentType', 'chatAction', 'groupAction', 'profileAction', 'aiProvider'].includes(key)) {
            renderSettings();
          } else {
            if (key === 'label' && formHost._automationIdInput && !nodeIdEdited) {
              const nextId = previewNodeId();
              formHost._automationIdInput.value = nextId;
              formHost._automationIdInput.title = nextId;
            }
            setCreationStatus();
          }
        };
        input.onchange = input.oninput;
        const inputRow = document.createElement('div');
        inputRow.style.cssText = 'display:flex;gap:6px;align-items:stretch;';
        inputRow.appendChild(input);
        appendAutomationPickButton(inputRow, input, key, metaField.pickMode);
        if (fieldSupportsVariablePicker(key, metaField)) appendAutomationVariableButton(inputRow, input, []);
        wrap.append(labelRow, inputRow);
        if (input._automationDatalist) wrap.appendChild(input._automationDatalist);
        grid.appendChild(wrap);
      });
      grid.appendChild(idBox);
    };

    saveNodeBtn.onclick = () => {
      const nodeId = previewNodeId();
      const finalNode = {
        id: nodeId,
        type: draft.type,
        x: draft.x,
        y: draft.y,
        data: { ...(draft.data || {}), _nodeIdLocked: true },
      };
      const errors = getNodeCreationSettingErrors(flow, finalNode);
      if (errors.length) {
        showFlowValidationErrors(errors, 'Node settings incomplete');
        renderSettings();
        return;
      }
      flow.definition.nodes.push(finalNode);
      selectedNodeId = finalNode.id;
      selectedBlockTab = 'settings';
      close();
      renderEditor();
    };

    renderSettings();
  }

  function fieldSupportsVariablePicker(key, metaField = {}) {
    if (Array.isArray(metaField.options) && metaField.options.length) return false;
    const structuralFields = new Set([
      'nodeId',
      'label',
      'eventType',
      'logicMode',
      'contentType',
      'mediaKind',
      'chatAction',
      'presenceAction',
      'groupAction',
      'profileAction',
      'aiProvider',
      'mapType',
      'responseFormat',
      'replyToSource',
      'setting',
      'settingValue',
      'mediaType',
      'isGroup',
      'fromMe',
      'starred',
      'responseOk',
      'associationType',
      'syncType',
      'role',
      'aiApiKey',
      'apiKey',
      'accountId',
    ]);
    if (structuralFields.has(key)) return false;
    return true;
  }

  function openFlowTestDataModal(flow, preferredNode = null) {
    const nodes = Array.isArray(flow?.definition?.nodes) ? flow.definition.nodes : [];
    const triggerNodes = nodes.filter((item) => String(item.type || '').startsWith('trigger_'));
    if (!triggerNodes.length) {
      showToast('Add a trigger block before testing');
      return Promise.resolve(null);
    }

    return new Promise((resolve) => {
      let selectedTrigger = preferredNode && triggerNodes.some((item) => item.id === preferredNode.id)
        ? preferredNode
        : triggerNodes[0];
      const { card, body, close } = _mkOverlay({ id: 'flowTestDataOverlay', title: 'Test initial data', icon: 'bi-play-fill', zIndex: 9750 });
      let resolved = false;
      const finish = (value) => {
        if (resolved) return;
        resolved = true;
        close();
        resolve(value);
      };
      card.querySelector('button')?.addEventListener('click', () => finish(null), { once: true });
      card.style.width = 'min(600px,94vw)';
      body.style.cssText = 'padding:12px 14px 14px;max-height:min(76vh,620px);overflow:auto;';

      const intro = document.createElement('div');
      intro.style.cssText = 'font-size:11px;color:var(--text-2);line-height:1.45;margin-bottom:10px;';
      intro.textContent = 'This data is used only for this test run and is auto-saved locally for this flow.';
      body.appendChild(intro);
      const autoSaveStatus = document.createElement('div');
      autoSaveStatus.style.cssText = 'font-size:10px;color:#7dd3a7;margin:-4px 0 9px;';
      autoSaveStatus.textContent = 'Saved test data loads automatically.';
      body.appendChild(autoSaveStatus);

      const triggerRow = document.createElement('div');
      triggerRow.style.cssText = 'display:flex;gap:8px;align-items:center;margin-bottom:10px;';
      const triggerLabel = document.createElement('div');
      triggerLabel.textContent = 'Trigger';
      triggerLabel.style.cssText = 'font-size:10px;color:var(--text-2);width:58px;flex-shrink:0;';
      const triggerSelect = document.createElement('select');
      triggerSelect.style.cssText = 'flex:1;min-width:0;background:var(--bg-2);border:1px solid var(--bg-4);border-radius:7px;padding:6px 8px;color:var(--text-1);font-size:11px;';
      triggerNodes.forEach((node) => {
        const meta = FLOW_NODE_TYPES.find((item) => item.type === node.type);
        const opt = document.createElement('option');
        opt.value = node.id;
        opt.textContent = `${node.data?.label || meta?.label || node.type} (${getFlowNodeTypeDetail(node)})`;
        if (node.id === selectedTrigger.id) opt.selected = true;
        triggerSelect.appendChild(opt);
      });
      triggerRow.append(triggerLabel, triggerSelect);
      body.appendChild(triggerRow);

      const grid = document.createElement('div');
      grid.style.cssText = 'display:grid;grid-template-columns:repeat(auto-fit,minmax(210px,1fr));gap:8px;';
      body.appendChild(grid);

      const readPayload = () => {
        const data = {};
        grid.querySelectorAll('[data-test-field]').forEach((input) => {
          const value = String(input.value ?? '');
          if (value.trim()) data[input.dataset.testField] = value;
        });
        return data;
      };
      let autoSaveTimer = null;
      const autoSavePayload = () => {
        clearTimeout(autoSaveTimer);
        autoSaveStatus.textContent = 'Saving...';
        autoSaveTimer = setTimeout(() => {
          const data = readPayload();
          saveTestPayload(flow, selectedTrigger, data);
          flowTestPayloadCache.set(`${flow?.id || 'new'}:${selectedTrigger.id}`, data);
          autoSaveStatus.textContent = 'Auto-saved.';
        }, 180);
      };

      const renderFields = () => {
        grid.innerHTML = '';
        const fields = flowTestFieldsForNode(selectedTrigger);
        const cacheKey = `${flow?.id || 'new'}:${selectedTrigger.id}`;
        const saved = getSavedTestPayload(flow, selectedTrigger);
        const cached = flowTestPayloadCache.get(cacheKey) || saved || {};
        fields.forEach((field) => {
          const required = requiredTestFieldsForTrigger(selectedTrigger).includes(field);
          const wrap = document.createElement('div');
          wrap.style.cssText = 'display:flex;flex-direction:column;gap:3px;min-width:0;font-size:10px;color:var(--text-2);';
          const label = document.createElement('label');
          label.style.cssText = 'display:flex;align-items:center;gap:5px;min-width:0;';
          const labelText = document.createElement('span');
          labelText.textContent = titleCase(field);
          labelText.style.cssText = 'min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;';
          label.appendChild(labelText);
          if (required) {
            const req = document.createElement('span');
            req.textContent = 'required';
            req.style.cssText = 'border:1px solid rgba(239,68,68,.55);border-radius:999px;padding:1px 5px;font-size:9px;color:#fca5a5;flex-shrink:0;';
            label.appendChild(req);
          }
          const selectOptions = automationSelectOptionsForField(field);
          const input = selectOptions
            ? document.createElement('select')
            : (testMultilineFields.has(field) ? document.createElement('textarea') : document.createElement('input'));
          input.dataset.testField = field;
          if (selectOptions) {
            const blank = document.createElement('option');
            blank.value = '';
            blank.textContent = testPlaceholderForField(field) || 'Select value';
            input.appendChild(blank);
            selectOptions.forEach((optionValue) => {
              const opt = document.createElement('option');
              opt.value = optionValue;
              opt.textContent = optionValue;
              input.appendChild(opt);
            });
          }
          if (input.tagName === 'INPUT') {
            input.type = automationInputTypeForField(field);
            if (input.type === 'number') input.step = 'any';
          }
          input.placeholder = testPlaceholderForField(field);
          input.value = Object.prototype.hasOwnProperty.call(cached, field) ? cached[field] : defaultTestValueForField(field);
          input.style.cssText = `width:100%;box-sizing:border-box;background:var(--bg-1);border:1px solid var(--bg-4);border-radius:7px;padding:6px 8px;color:var(--text-1);font-size:11px;${input.tagName === 'TEXTAREA' ? 'min-height:54px;resize:vertical;' : ''}`;
          input.addEventListener('input', autoSavePayload);
          input.addEventListener('change', autoSavePayload);
          const inputRow = document.createElement('div');
          inputRow.style.cssText = 'display:flex;gap:6px;align-items:stretch;';
          inputRow.appendChild(input);
          appendAutomationPickButton(inputRow, input, field);
          wrap.append(label, inputRow);
          grid.appendChild(wrap);
        });
      };

      triggerSelect.onchange = () => {
        const currentPayload = readPayload();
        saveTestPayload(flow, selectedTrigger, currentPayload);
        flowTestPayloadCache.set(`${flow?.id || 'new'}:${selectedTrigger.id}`, currentPayload);
        selectedTrigger = triggerNodes.find((item) => item.id === triggerSelect.value) || selectedTrigger;
        renderFields();
        autoSaveStatus.textContent = 'Saved test data loads automatically.';
      };
      renderFields();

      const footer = document.createElement('div');
      footer.style.cssText = 'display:flex;gap:8px;justify-content:flex-end;align-items:center;padding-top:12px;position:sticky;bottom:0;background:var(--bg-1);';
      const clearBtn = document.createElement('button');
      clearBtn.type = 'button';
      clearBtn.className = 'btn-secondary-sm';
      clearBtn.textContent = 'Clear';
      clearBtn.onclick = () => {
        grid.querySelectorAll('[data-test-field]').forEach((input) => { input.value = ''; });
        autoSavePayload();
      };
      const cancelBtn = document.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.className = 'btn-secondary-sm';
      cancelBtn.textContent = 'Cancel';
      cancelBtn.onclick = () => finish(null);
      const runBtn = document.createElement('button');
      runBtn.type = 'button';
      runBtn.className = 'btn-primary-sm';
      runBtn.innerHTML = '<i class="bi bi-play-fill"></i> Run Test';
      runBtn.onclick = () => {
        const cacheKey = `${flow?.id || 'new'}:${selectedTrigger.id}`;
        const data = readPayload();
        if (!validateTestPayload(selectedTrigger, data)) return;
        saveTestPayload(flow, selectedTrigger, data);
        flowTestPayloadCache.set(cacheKey, data);
        const triggerType = selectedTrigger.type === 'trigger_event'
          ? (selectedTrigger.data?.eventType || 'trigger_incoming_message')
          : (FLOW_OBJECT_TRIGGER_TYPES.has(selectedTrigger.type)
            ? normalizeObjectTriggerEventType(selectedTrigger.type, selectedTrigger.data?.eventType)
            : selectedTrigger.type);
        finish({ triggerType, data });
      };
      footer.append(clearBtn, cancelBtn, runBtn);
      body.appendChild(footer);

      const overlay = document.getElementById('flowTestDataOverlay');
      if (overlay) overlay.onclick = (event) => { if (event.target === overlay) finish(null); };
    });
  }

  async function runFlow(flow, payload = null) {
    const flowSession = flow?.session_id || flow?.sessionId || '';
    const activeSession = state.activeSessionId || '';
    if (flowSession && activeSession && flowSession !== activeSession) {
      openFlowConsoleModal(flow?.name || flow?.id || 'Flow');
      const ts = new Date().toTimeString().slice(0, 8);
      writeConsole([{ text: `[${ts}] ✗ This flow belongs to session "${flowSession}" — connect that session to run it.`, color: '#f59e0b' }]);
      return { success: false, message: 'Session mismatch' };
    }
    openFlowConsoleModal(flow?.name || flow?.id || 'Flow');
    const ts = new Date().toTimeString().slice(0, 8);
    writeConsole([{ text: `[${ts}] ▶ Running "${flow?.name || flow?.id}"…`, color: '#8696a0' }]);
    const body = payload || { text: 'Manual webhook run', chatId: state.activeChatId || '', sender: state.activeChatId || '' };
    let d = {};
    try {
      d = await runFlowWithLiveConsole(flow, body);
    } catch (err) {
      d = { success: false, message: err?.message || String(err) };
      writeConsole(formatConsoleResult(d));
    }
    if (flow?.id && String(runLogModalFlowId) === String(flow.id)) refreshAutomationRunLogs(flow.id);
    if (!d.success) showToast(d.message || 'Trigger failed');
    return d;
  }

  async function testFlow(flow, preferredNode = null) {
    const localErrors = getFlowValidationErrors(flow?.definition || blankDefinition());
    if (localErrors.length) {
      showFlowValidationErrors(localErrors, 'Flow test incomplete');
      return null;
    }
    const payload = await openFlowTestDataModal(flow, preferredNode);
    if (!payload) return null;
    return runFlow(flow, payload);
  }

  async function deleteFlow(flow) {
    const r = await apiFetch('/api/automation/flows/' + flow.id, { method: 'DELETE' });
    let d = {};
    try { d = await r.json(); } catch {}
    if (!r.ok || !d.success) {
      showToast(d.message || 'Delete failed');
      return false;
    }
    if (String(activeFlowId) === String(flow.id)) selectAutomationFlow(null);
    await loadFlows();
    showToast('Flow deleted');
    return true;
  }

  async function duplicateFlow(flow) {
    if (!state.activeSessionId) return showToast('Connect a session first');
    const r = await apiFetch('/api/automation/flows', {
      method: 'POST',
      body: JSON.stringify({
        sessionId: flow.session_id || flow.sessionId || state.activeSessionId,
        name: `${flow.name || 'Untitled flow'} copy`,
        enabled: false,
        definition: normalizeDefinition(flow.definition),
      }),
    });
    const d = await r.json();
    if (!r.ok || !d.success) return showToast(d.message || 'Duplicate failed');
    if (d.data?.id) selectAutomationFlow(d.data.id);
    await loadFlows();
    showToast('Flow duplicated');
  }

  function openFlowSettingsOverlay(flow) {
    if (!flow?.id) return;
    const definition = normalizeDefinition(flow.definition || blankDefinition());
    const contextSettings = definition.settings?.context || {};
    let variableRows = Object.entries(normalizeFlowVariables({ variables: definition.settings?.variables || {} }))
      .map(([key, value]) => ({ key, value }));
    if (!variableRows.length) variableRows = [{ key: '', value: '' }];

    const { card, body, close } = _mkOverlay({
      id: 'automationFlowSettingsOverlay',
      title: 'Flow settings',
      subtitle: 'Configure follow-up context and flow-scoped variables.',
      icon: 'bi-gear',
      zIndex: 9400,
    });
    card.style.width = 'min(640px,94vw)';
    card.style.maxHeight = 'min(86vh,720px)';
    body.style.cssText = 'padding:10px;overflow:auto;display:flex;flex-direction:column;gap:10px;';

    const contextCard = document.createElement('div');
    contextCard.style.cssText = 'border:1px solid var(--bg-3);border-radius:8px;background:var(--bg-2);padding:10px;display:grid;grid-template-columns:minmax(0,1.4fr) minmax(130px,.6fr);gap:9px;';

    const makeLabeledInput = (labelText, placeholder, value, type = 'text') => {
      const wrap = document.createElement('label');
      wrap.style.cssText = 'display:flex;flex-direction:column;gap:5px;min-width:0;';
      const label = document.createElement('span');
      label.style.cssText = 'font-size:10px;color:var(--text-2);font-weight:700;text-transform:uppercase;letter-spacing:.02em;';
      label.textContent = labelText;
      const input = document.createElement('input');
      input.type = type;
      input.placeholder = placeholder;
      input.value = value == null ? '' : String(value);
      input.style.cssText = 'min-width:0;width:100%;box-sizing:border-box;background:var(--bg-1);border:1px solid var(--bg-4);color:var(--text-1);border-radius:7px;padding:7px 9px;font-size:12px;';
      attachAutomationInputExpansion(input, { label: labelText });
      wrap.append(label, input);
      return { wrap, input };
    };

    const contextKeyField = makeLabeledInput('Follow-up context key', 'default or support:{pendingType}', contextSettings.key || 'default');
    const ttlField = makeLabeledInput('Context lifetime', '10', contextSettings.ttlMinutes || 10, 'number');
    ttlField.input.min = '1';
    ttlField.input.max = '10080';
    contextCard.append(contextKeyField.wrap, ttlField.wrap);
    body.appendChild(contextCard);

    const variablesCard = document.createElement('div');
    variablesCard.style.cssText = 'border:1px solid var(--bg-3);border-radius:8px;background:var(--bg-2);overflow:hidden;';
    const variablesHead = document.createElement('div');
    variablesHead.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:8px;padding:9px 10px;border-bottom:1px solid var(--bg-3);';
    variablesHead.innerHTML = '<div style="min-width:0;"><div style="font-size:12px;font-weight:700;color:var(--text-1);">Scoped variables</div><div style="font-size:10px;color:var(--text-2);margin-top:1px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">Reusable values available to every node in this flow.</div></div>';
    const headActions = document.createElement('div');
    headActions.style.cssText = 'display:flex;align-items:center;gap:6px;flex-shrink:0;';
    const pasteBtn = document.createElement('button');
    pasteBtn.type = 'button';
    pasteBtn.className = 'btn-secondary-sm';
    pasteBtn.innerHTML = '<i class="bi bi-clipboard-plus"></i> Paste';
    const addBtn = document.createElement('button');
    addBtn.type = 'button';
    addBtn.className = 'btn-secondary-sm';
    addBtn.innerHTML = '<i class="bi bi-plus-lg"></i> Variable';
    const clearBtn = document.createElement('button');
    clearBtn.type = 'button';
    clearBtn.className = 'btn-secondary-sm';
    clearBtn.title = 'Clear variables';
    clearBtn.setAttribute('aria-label', 'Clear variables');
    clearBtn.innerHTML = '<i class="bi bi-eraser"></i>';
    headActions.append(pasteBtn, addBtn, clearBtn);
    variablesHead.appendChild(headActions);
    const variableList = document.createElement('div');
    variableList.style.cssText = 'display:flex;flex-direction:column;gap:7px;padding:8px;max-height:min(48vh,360px);overflow:auto;';
    variablesCard.append(variablesHead, variableList);
    body.appendChild(variablesCard);

    const status = document.createElement('div');
    status.style.cssText = 'font-size:11px;color:#fca5a5;min-height:16px;';
    body.appendChild(status);

    const collectVariables = () => {
      const variables = {};
      const errors = [];
      const seen = new Set();
      variableRows.forEach((row, index) => {
        const rawKey = String(row.key || '').trim();
        const value = row.value == null ? '' : String(row.value);
        if (!rawKey && !value.trim()) return;
        const key = normalizeFlowVariableKey(rawKey);
        if (!key) {
          errors.push(`Variable row ${index + 1} needs a key like serviceUrl or targetCommunityId.`);
          return;
        }
        if (seen.has(key)) {
          errors.push(`Variable ${key} is declared more than once.`);
          return;
        }
        seen.add(key);
        variables[key] = value;
      });
      return { variables, errors };
    };

    const renderVariables = () => {
      variableList.innerHTML = '';
      status.textContent = '';
      if (!variableRows.length) variableRows.push({ key: '', value: '' });
      variableRows.forEach((rowData, index) => {
        const row = document.createElement('div');
        row.style.cssText = 'display:grid;grid-template-columns:28px minmax(120px,.7fr) minmax(0,1.3fr) 30px;gap:7px;align-items:center;background:var(--bg-1);border:1px solid var(--bg-3);border-radius:8px;padding:7px;min-width:0;';

        const handle = document.createElement('div');
        handle.innerHTML = '<i class="bi bi-grip-vertical"></i>';
        handle.style.cssText = 'width:28px;height:30px;border:1px solid var(--bg-4);border-radius:7px;color:var(--text-2);display:flex;align-items:center;justify-content:center;';

        const keyInput = document.createElement('input');
        keyInput.type = 'text';
        keyInput.placeholder = 'variableName';
        keyInput.value = rowData.key || '';
        keyInput.style.cssText = 'min-width:0;width:100%;box-sizing:border-box;background:var(--bg-2);border:1px solid var(--bg-4);color:var(--text-1);border-radius:7px;padding:7px 8px;font-size:11px;';
        attachAutomationInputExpansion(keyInput, { label: 'Variable key' });
        keyInput.oninput = () => { rowData.key = keyInput.value; };

        const valueWrap = document.createElement('div');
        valueWrap.style.cssText = 'display:flex;gap:5px;align-items:stretch;min-width:0;';
        const valueInput = document.createElement('textarea');
        valueInput.placeholder = 'Value, URL, token, JSON, or {flowData}';
        valueInput.value = rowData.value || '';
        valueInput.style.cssText = 'min-width:0;width:100%;box-sizing:border-box;background:var(--bg-2);border:1px solid var(--bg-4);color:var(--text-1);border-radius:7px;padding:7px 8px;font-size:11px;min-height:34px;max-height:120px;resize:vertical;';
        attachAutomationInputExpansion(valueInput, { label: rowData.key || 'Variable value' });
        valueInput.oninput = () => { rowData.value = valueInput.value; };
        valueWrap.appendChild(valueInput);
        appendAutomationVariableButton(valueWrap, valueInput, []);

        const removeBtn = document.createElement('button');
        removeBtn.type = 'button';
        removeBtn.title = 'Remove variable';
        removeBtn.setAttribute('aria-label', 'Remove variable');
        removeBtn.innerHTML = '<i class="bi bi-x-lg"></i>';
        removeBtn.style.cssText = 'width:30px;height:30px;background:var(--bg-2);border:1px solid var(--bg-4);border-radius:7px;color:var(--text-2);cursor:pointer;display:inline-flex;align-items:center;justify-content:center;';
        removeBtn.onclick = () => {
          variableRows.splice(index, 1);
          renderVariables();
        };

        row.append(handle, keyInput, valueWrap, removeBtn);
        variableList.appendChild(row);
      });
    };

    addBtn.onclick = () => {
      variableRows.push({ key: '', value: '' });
      renderVariables();
      const lastInput = variableList.querySelector('div:last-child input');
      if (lastInput) lastInput.focus();
    };
    clearBtn.onclick = () => {
      variableRows = [{ key: '', value: '' }];
      renderVariables();
    };
    pasteBtn.onclick = () => {
      const pasted = window.prompt('Paste variables as key=value lines or a JSON object:', formatFlowVariablesText(Object.fromEntries(variableRows.filter((row) => String(row.key || '').trim()).map((row) => [row.key, row.value || '']))));
      if (pasted == null) return;
      const parsed = normalizeFlowVariables({ variables: pasted });
      variableRows = Object.entries(parsed).map(([key, value]) => ({ key, value }));
      if (!variableRows.length) variableRows = [{ key: '', value: '' }];
      renderVariables();
    };

    const footer = document.createElement('div');
    footer.style.cssText = 'display:flex;justify-content:flex-end;gap:8px;padding-top:2px;';
    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'btn-secondary-sm';
    cancelBtn.textContent = 'Cancel';
    cancelBtn.onclick = close;
    const saveBtn = document.createElement('button');
    saveBtn.type = 'button';
    saveBtn.className = 'btn-primary-sm';
    saveBtn.innerHTML = '<i class="bi bi-check2"></i> Save settings';
    footer.append(cancelBtn, saveBtn);
    body.appendChild(footer);

    saveBtn.onclick = async () => {
      const key = String(contextKeyField.input.value || 'default').trim() || 'default';
      const ttlMinutes = Math.min(Math.max(Number(ttlField.input.value || 10) || 10, 1), 10080);
      const { variables, errors } = collectVariables();
      if (errors.length) {
        status.textContent = errors[0];
        return;
      }
      saveBtn.disabled = true;
      saveBtn.innerHTML = '<i class="bi bi-hourglass-split"></i> Saving...';
      const nextDefinition = normalizeDefinition({
        ...definition,
        settings: {
          ...(definition.settings || {}),
          context: { key, ttlMinutes },
          variables,
        },
      });
      flow.definition = nextDefinition;
      const result = await persistFlow(flow, !!flow.enabled, 'Flow settings saved');
      saveBtn.disabled = false;
      saveBtn.innerHTML = '<i class="bi bi-check2"></i> Save settings';
      if (result.success) close();
    };

    renderVariables();
  }

  function openFlowContextMenu(flow, event) {
    event.preventDefault();
    event.stopPropagation();
    openAutomationContextMenu([
      { label: 'Select', icon: 'bi-cursor', onClick: () => { selectAutomationFlow(flow.id); renderEditor(); } },
      { label: 'Play', icon: 'bi-play-fill', onClick: () => testFlow(flow) },
      { label: 'Logs', icon: 'bi-clock-history', onClick: () => openAutomationLogsModal(flow) },
      { label: 'Pending Contexts', icon: 'bi-inboxes', onClick: () => openFlowPendingContextsModal(flow) },
      { label: 'Settings', icon: 'bi-gear', onClick: () => openFlowSettingsOverlay(flow) },
      { label: flow.enabled ? 'Deactivate' : 'Activate', icon: flow.enabled ? 'bi-toggle-off' : 'bi-toggle-on', onClick: () => persistFlow(flow, !flow.enabled, flow.enabled ? 'Flow deactivated' : 'Flow activated') },
      { separator: true },
      { label: 'Export', icon: 'bi-download', onClick: () => exportFlowJson(flow, flow.name || flow.id || 'flow') },
      { label: 'Duplicate', icon: 'bi-files', onClick: () => duplicateFlow(flow) },
      { separator: true },
      { label: 'Delete', icon: 'bi-trash', danger: true, onClick: () => deleteFlow(flow) },
    ], event.clientX, event.clientY);
  }

  async function persistFlowOrder(orderedSessionFlows) {
    const sessionId = state.activeSessionId || orderedSessionFlows[0]?.session_id || orderedSessionFlows[0]?.sessionId || '';
    if (!sessionId || !orderedSessionFlows.length) return;
    try {
      const response = await apiFetch('/api/automation/flows/reorder', {
        method: 'PUT',
        body: JSON.stringify({ sessionId, ids: orderedSessionFlows.map((flow) => flow.id) }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.success) throw new Error(data.message || 'Flow reorder failed');
      await loadFlows();
    } catch (error) {
      showToast(error?.message || 'Flow reorder failed');
      await loadFlows();
    }
  }

  function renderFlowList() {
    flowList.innerHTML = '';
    if (!flows.length) {
      flowList.innerHTML = '<div style="padding:16px;color:var(--text-2);font-size:12px;text-align:center;">No flows yet.</div>';
      return;
    }
    const activeSession = state.activeSessionId || '';
    // Separate flows: current session first, others below a divider
    const myFlows = flows.filter((f) => !activeSession || (f.session_id || f.sessionId) === activeSession);
    const otherFlows = flows.filter((f) => activeSession && (f.session_id || f.sessionId) !== activeSession);
    const renderRow = (flow, dimmed) => {
      const row = document.createElement('div');
      row.draggable = !dimmed;
      row.dataset.flowId = flow.id;
      row.style.cssText = `padding:10px;border:1px solid ${String(flow.id) === String(activeFlowId) ? '#00a884' : 'var(--bg-3)'};border-radius:12px;background:var(--bg-2);margin-bottom:8px;cursor:pointer;${dimmed ? 'opacity:.45;' : ''}`;
      row.innerHTML = `<div style="display:flex;align-items:center;gap:8px;">
        <input type="checkbox" ${flow.enabled ? 'checked' : ''} style="accent-color:#00a884;cursor:pointer;">
        <div style="flex:1;min-width:0;">
          <div style="font-size:13px;color:var(--text-1);font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(flow.name || 'Untitled flow')}</div>
          <div style="font-size:11px;color:var(--text-2);">${(flow.definition?.nodes || []).length} nodes / ${(flow.definition?.edges || []).length} links / ${flow.enabled ? 'active' : 'inactive'}</div>
        </div>
        <button type="button" data-run="${flow.id}" title="Run flow" aria-label="Run flow" style="width:28px;height:28px;display:inline-flex;align-items:center;justify-content:center;background:none;border:1px solid var(--bg-4);color:var(--text-2);border-radius:7px;padding:0;font-size:12px;cursor:pointer;"><i class="bi bi-play-fill"></i></button>
        <button type="button" data-menu="${flow.id}" title="Flow menu" aria-label="Flow menu" style="width:28px;height:28px;display:inline-flex;align-items:center;justify-content:center;background:none;border:1px solid var(--bg-4);color:var(--text-2);border-radius:7px;padding:0;font-size:12px;cursor:pointer;"><i class="bi bi-three-dots"></i></button>
      </div>`;
      row.oncontextmenu = (e) => openFlowContextMenu(flow, e);
      row.ondragstart = (e) => {
        if (dimmed) return;
        draggedFlowId = flow.id;
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', String(flow.id));
        row.style.opacity = '.55';
      };
      row.ondragend = () => {
        draggedFlowId = null;
        row.style.opacity = dimmed ? '.45' : '';
      };
      row.ondragover = (e) => {
        if (!draggedFlowId || String(draggedFlowId) === String(flow.id) || dimmed) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
        row.style.borderColor = '#00a884';
      };
      row.ondragleave = () => {
        row.style.borderColor = String(flow.id) === String(activeFlowId) ? '#00a884' : 'var(--bg-3)';
      };
      row.ondrop = async (e) => {
        e.preventDefault();
        row.style.borderColor = String(flow.id) === String(activeFlowId) ? '#00a884' : 'var(--bg-3)';
        const sourceId = draggedFlowId || e.dataTransfer.getData('text/plain');
        if (!sourceId || String(sourceId) === String(flow.id)) return;
        const sessionFlows = flows.filter((item) => !activeSession || (item.session_id || item.sessionId) === activeSession);
        const sourceIndex = sessionFlows.findIndex((item) => String(item.id) === String(sourceId));
        const targetIndex = sessionFlows.findIndex((item) => String(item.id) === String(flow.id));
        if (sourceIndex < 0 || targetIndex < 0) return;
        const [moved] = sessionFlows.splice(sourceIndex, 1);
        const insertIndex = sourceIndex < targetIndex ? targetIndex - 1 : targetIndex;
        sessionFlows.splice(insertIndex, 0, moved);
        const other = flows.filter((item) => activeSession && (item.session_id || item.sessionId) !== activeSession);
        flows = activeSession ? [...sessionFlows, ...other] : sessionFlows;
        renderFlowList();
        await persistFlowOrder(sessionFlows);
      };
      row.onclick = (e) => {
        if (e.target.closest('button') || e.target.closest('input')) return;
        selectAutomationFlow(flow.id);
        renderEditor();
      };
      const toggle = row.querySelector('input');
      toggle.onchange = async (e) => {
        e.stopPropagation();
        const previousEnabled = !!flow.enabled;
        const nextEnabled = !!toggle.checked;
        toggle.disabled = true;
        const result = await persistFlow(flow, nextEnabled, nextEnabled ? 'Flow activated' : 'Flow deactivated');
        if (!result.success) {
          flow.enabled = previousEnabled;
          toggle.checked = previousEnabled;
        }
        toggle.disabled = false;
      };
      row.querySelector('[data-run]').onclick = async (e) => {
        e.stopPropagation();
        await testFlow(flow);
      };
      row.querySelector('[data-menu]').onclick = (e) => openFlowContextMenu(flow, e);
      flowList.appendChild(row);
    };
    if (!myFlows.length && !otherFlows.length) {
      flowList.innerHTML = '<div style="padding:16px;color:var(--text-2);font-size:12px;text-align:center;">No flows for this session.</div>';
      return;
    }
    myFlows.forEach((flow) => renderRow(flow, false));
    // Show other-session flows only if no active session is set (admin view)
    if (!activeSession && otherFlows.length) {
      otherFlows.forEach((flow) => renderRow(flow, true));
    }
  }

  // ── Field definitions derived from FLOW_NODE_REGISTRY (no manual edits needed) ──
  function uniqFields(fields) {
    return [...new Set((fields || []).filter(Boolean))];
  }

  function modeValue(nodeData, key, fallback = '') {
    return String(nodeData?.[key] || fallback).trim().toLowerCase();
  }

  function fieldsForLogicMode(mode) {
    const byMode = {
      advanced: ['logicBlocks'],
      blocks: ['logicBlocks'],
      one_of: ['logicMode', 'source', 'match'],
      exists: ['logicMode', 'source'],
      not_exists: ['logicMode', 'source'],
      equal: ['logicMode', 'source', 'match'],
      not_equal: ['logicMode', 'source', 'match'],
      all: ['logicMode', 'matchRules'],
      any: ['logicMode', 'matchRules'],
      text_contains: ['logicMode', 'text', 'value'],
      regex: ['logicMode', 'text', 'value'],
      sender_match: ['logicMode', 'sender', 'value'],
      is_group: ['logicMode', 'chatId'],
      is_direct: ['logicMode', 'chatId'],
      has_media: ['logicMode', 'mediaType', 'value'],
      contact_known: ['logicMode', 'sender'],
      owner_mentioned_or_direct: ['logicMode', 'text', 'chatId', 'sender', 'mentionedJids'],
      json_found: ['logicMode', 'path'],
      json_missing: ['logicMode', 'path'],
      ai_type: ['logicMode', 'aiType', 'expectedType'],
    };
    return byMode[mode] || ['logicMode'];
  }

  function fieldsForMediaKind(kind) {
    return ['chatId', 'mediaKind', 'url'];
  }

  function fieldsForContentType(kind) {
    const common = ['chatId', 'contentType', 'waitSeconds'];
    if (kind === 'text') return [...common, 'message'];
    if (['image', 'video', 'audio', 'document'].includes(kind)) return [...common, 'url'];
    if (kind === 'location') return [...common, 'coordinates'];
    if (kind === 'contact') return [...common, 'contactId', 'contactName', 'phone', 'sender'];
    if (kind === 'poll') return [...common, 'question', 'options'];
    return common;
  }

  function fieldsForChatAction(action) {
    const byAction = {
      react: ['chatAction', 'chatId', 'messageId', 'reaction'],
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

  function fieldsForGroupAction(action) {
    const byAction = {
      add: ['groupAction', 'chatId', 'participant'],
      remove: ['groupAction', 'chatId', 'participant'],
      promote: ['groupAction', 'chatId', 'participant'],
      demote: ['groupAction', 'chatId', 'participant'],
      approve_join: ['groupAction', 'chatId', 'participant'],
      subject: ['groupAction', 'chatId', 'subject'],
      description: ['groupAction', 'chatId', 'description'],
      setting: ['groupAction', 'chatId', 'setting', 'settingValue'],
    };
    return byAction[action] || ['groupAction'];
  }

  function fieldsForProfileAction(action) {
    const byAction = {
      profile_status: ['profileAction', 'status'],
      profile_name: ['profileAction', 'name'],
      text_status: ['profileAction', 'text'],
    };
    return byAction[action] || ['profileAction'];
  }

  function getNodeFields(nodeType, nodeData = null) {
    if (nodeType === 'trigger_event') {
      const selectedEventType = String(nodeData?.eventType || 'trigger_incoming_message').trim();
      const selectedEntry = FLOW_NODE_REGISTRY[selectedEventType];
      return {
        inputs: ['eventType'],
        outputs: selectedEntry?.outputs || AUTOMATION_EVENT_OUTPUTS,
      };
    }
    if (FLOW_OBJECT_TRIGGER_TYPES.has(nodeType)) {
      const selectedEventType = normalizeObjectTriggerEventType(nodeType, nodeData?.eventType || nodeData?.value);
      const selectedEntry = FLOW_NODE_REGISTRY[selectedEventType];
      return {
        inputs: ['eventType'],
        outputs: selectedEntry?.outputs || AUTOMATION_EVENT_OUTPUTS,
      };
    }
    if (nodeType === 'condition_logic') {
      const mode = modeValue(nodeData, 'logicMode');
      const outputs = ['matched', 'blocks', 'rules', 'result'];
      return { inputs: fieldsForLogicMode(mode), outputs };
    }
    if (nodeType === 'action_ai_generate' || nodeType === 'action_ai') return {
      inputs: ['aiProvider', 'apiKey', ...(automationAiProvider(nodeData) === 'cloudflare' ? ['accountId'] : []), 'model', 'responseFormat', 'maxTokens', 'temperature', 'prompt', 'task', 'schema', 'memory', 'transform', 'aiTools', 'promptBudgetChars', 'contextBudgetChars', 'memoryBudgetChars', 'maxDepth', 'maxKeys', 'maxItems', 'maxString', 'aiDryRun', 'outputFields'],
      outputs: automationAiOutputFields(nodeData),
    };
    if (nodeType === 'action_ai_module') return {
      inputs: ['aiProvider', 'apiKey', ...(automationAiProvider(nodeData) === 'cloudflare' ? ['accountId'] : []), 'model', 'responseFormat', 'maxTokens', 'temperature', 'mode', 'task', 'text', 'context', 'memory', 'transform', 'schema', 'aiTools', 'promptBudgetChars', 'contextBudgetChars', 'memoryBudgetChars', 'maxDepth', 'maxKeys', 'maxItems', 'maxString', 'aiDryRun', 'outputFields'],
      outputs: [...new Set([...automationAiOutputFields(nodeData), 'aiModule', 'aiTools', 'compactContext', 'memorySummary', 'transformedText', 'promptChars', 'promptTokensEstimate', 'promptBudgetChars'])],
    };
    if (nodeType === 'action_ai_memory') return {
      inputs: ['memoryMode', 'contextKey', 'includeAllMemory', 'text', 'transform'],
      outputs: ['result', 'error', 'memory', 'memorySummary', 'memoryContext', 'memoryContexts', 'memoryData', 'memoryType', 'memoryRoute', 'memoryMissing', 'memoryText', 'memoryContextKey', 'memoryCount', 'hasMemory', 'compactContext', 'transformedText'],
    };
    if (nodeType === 'action_ai_context') return {
      inputs: ['context', 'includeFields', 'excludeFields', 'text', 'transform', 'maxDepth', 'maxKeys', 'maxItems', 'maxString'],
      outputs: ['result', 'error', 'contextJson', 'contextText', 'contextKeys', 'compactContext', 'compactData', 'compactText', 'transformedText', 'hasContext'],
    };
    if (nodeType === 'action_ai_transform') return {
      inputs: ['text', 'transform', 'context', 'maxDepth', 'maxKeys', 'maxItems', 'maxString'],
      outputs: ['result', 'error', 'text', 'transformedText', 'originalText', 'transformRules', 'compactContext', 'compactData', 'compactText', 'hasText'],
    };
    if (nodeType === 'action_ai_schema') return {
      inputs: ['schema', 'outputFields', 'requiredFields'],
      outputs: ['result', 'error', 'schema', 'schemaJson', 'schemaText', 'outputFields', 'requiredFields', 'responseFormat', 'hasSchema'],
    };
    if (nodeType === 'action_ai_classify') return {
      inputs: ['apiKey', 'model', 'text', 'prompt', 'outputFields'],
      outputs: automationAiOutputFields(nodeData),
    };
    if (nodeType === 'action_http') return {
      inputs: ['method', 'url', 'body', 'cacheTtlSeconds', 'cacheKey'],
      outputs: ['responseStatus', 'responseOk', 'responseText', 'responseJson', 'responseData', 'responseFirst', 'responseTotal', 'cacheHit'],
    };
    if (nodeType === 'condition_once') return { inputs: ['key', 'ttlMinutes'], outputs: ['matched', 'key', 'ttlMinutes', 'expiresAt'] };
    if (nodeType === 'action_send_media') {
      return { inputs: fieldsForMediaKind(modeValue(nodeData, 'mediaKind')), outputs: ['result', 'error', 'sentMessageId'] };
    }
    if (nodeType === 'action_send' || nodeType === 'action_send_content') {
      const contentType = modeValue(nodeData, 'contentType');
      return { inputs: fieldsForContentType(contentType), outputs: ['result', 'error', 'sentMessageId'] };
    }
    if (nodeType === 'action_chat') {
      return { inputs: fieldsForChatAction(modeValue(nodeData, 'chatAction')), outputs: ['result', 'error'] };
    }
    if (nodeType === 'action_presence') {
      return { inputs: ['chatId', 'presenceAction'], outputs: ['result', 'error', 'presenceAction', 'chatId'] };
    }
    if (nodeType === 'action_group') {
      return { inputs: fieldsForGroupAction(modeValue(nodeData, 'groupAction')), outputs: ['result', 'error'] };
    }
    if (nodeType === 'action_profile') {
      return { inputs: fieldsForProfileAction(modeValue(nodeData, 'profileAction')), outputs: ['result', 'error'] };
    }
    const entry = FLOW_NODE_REGISTRY[nodeType];
    if (entry) return { outputs: entry.outputs || [], inputs: entry.inputs || [] };
    const defaultOut = nodeType.startsWith('trigger_') ? ['sessionId','timestamp','event']
      : nodeType.startsWith('condition_') ? ['matched','text','chatId','sender']
      : ['result','error'];
    const defaultIn = nodeType.startsWith('trigger_') ? []
      : nodeType.startsWith('action_') ? ['chatId','value']
      : ['text','chatId','sender'];
    return { outputs: defaultOut, inputs: defaultIn };
  }

  function getNodeRequiredFields(nodeType, nodeData = null) {
    if (nodeType === 'condition_logic') {
      const mode = modeValue(nodeData, 'logicMode');
      if (['advanced', 'blocks'].includes(mode)) return ['logicBlocks'];
      return fieldsForLogicMode(mode);
    }
    if (nodeType === 'action_send_media') return uniqFields(fieldsForMediaKind(modeValue(nodeData, 'mediaKind')));
    if (nodeType === 'action_send' || nodeType === 'action_send_content') {
      const contentType = modeValue(nodeData, 'contentType');
      if (contentType === 'text') return ['chatId', 'contentType', 'message'];
      if (['image', 'video', 'audio', 'document'].includes(contentType)) return ['chatId', 'contentType', 'url'];
      if (contentType === 'location') return ['chatId', 'contentType', 'coordinates'];
      if (contentType === 'contact') return ['chatId', 'contentType', 'contactId'];
      if (contentType === 'poll') return ['chatId', 'contentType', 'question', 'options'];
      return ['chatId', 'contentType'];
    }
    if (nodeType === 'action_ai_generate' || nodeType === 'action_ai') return ['apiKey', ...(automationAiProvider(nodeData) === 'cloudflare' ? ['accountId'] : []), 'prompt'];
    if (nodeType === 'action_ai_module') return ['apiKey', ...(automationAiProvider(nodeData) === 'cloudflare' ? ['accountId'] : []), 'task'];
    if (nodeType === 'action_ai_memory') return [];
    if (nodeType === 'action_ai_context') return [];
    if (nodeType === 'action_ai_transform') return [];
    if (nodeType === 'action_ai_schema') return [];
    if (nodeType === 'action_chat') return fieldsForChatAction(modeValue(nodeData, 'chatAction')).filter((field) => !['reaction', 'targetChatId', 'muteUntil', 'duration', 'label'].includes(field));
    if (nodeType === 'action_presence') return ['chatId', 'presenceAction'];
    if (nodeType === 'action_group') return fieldsForGroupAction(modeValue(nodeData, 'groupAction')).filter((field) => field !== 'participants');
    if (nodeType === 'action_profile') return fieldsForProfileAction(modeValue(nodeData, 'profileAction'));
    const required = {
      trigger_event: ['eventType'],
      ...Object.fromEntries([...FLOW_OBJECT_TRIGGER_TYPES].map((type) => [type, ['eventType']])),
      condition_logic: ['logicMode'],
      condition_text_contains: ['text', 'value'],
      condition_regex: ['text', 'value'],
      condition_sender_match: ['sender', 'value'],
      condition_group_check: ['chatId'],
      condition_direct_message: ['chatId'],
      condition_has_media: ['mediaType'],
      condition_contact_known: ['sender'],
      condition_owner_mentioned_or_direct: ['chatId'],
      condition_json_found: ['path'],
      condition_json_missing: ['path'],
      condition_ai_type: ['aiType', 'expectedType'],
      action_send: ['chatId', 'contentType'],
      action_send_message: ['chatId', 'message'],
      action_send_content: ['chatId', 'contentType'],
      action_send_media: ['chatId', 'mediaKind', 'url'],
      action_http: ['url'],
      action_contact_lookup: ['sender'],
      action_clear_pending_context: [],
      action_ai_memory: [],
      action_ai_context: [],
      action_ai_transform: [],
      action_ai_schema: [],
      action_db: ['operation', 'table', 'values', 'valuesJson', 'whereJson', 'conflictFields', 'limit', 'dbActions'],
      action_ai_generate: ['apiKey', 'prompt'],
      action_ai: ['apiKey', 'prompt'],
      action_ai_module: ['apiKey', 'task'],
      action_chat: ['chatAction', 'chatId'],
      action_presence: ['chatId', 'presenceAction'],
      action_group: ['groupAction', 'chatId'],
      action_profile: ['profileAction'],
      action_send_image: ['chatId', 'url'],
      action_send_video: ['chatId', 'url'],
      action_send_audio: ['chatId', 'url'],
      action_send_document: ['chatId', 'url'],
      action_send_location: ['chatId', 'coordinates'],
      action_send_contact: ['chatId', 'contactId'],
      action_send_poll: ['chatId', 'question', 'options'],
      action_ai_reply: ['apiKey', 'chatId', 'text', 'prompt'],
      action_add_label: ['chatId', 'label'],
      action_ai_classify: ['apiKey', 'text'],
      action_call_api: ['url'],
      action_call_webhook: ['url'],
      action_forward_to_chat: ['targetChatId'],
      action_react_to_message: ['chatId', 'messageId'],
      action_archive_chat: ['chatId'],
      action_mute_chat: ['chatId'],
      action_pin_chat: ['chatId'],
      action_block_contact: ['sender'],
      action_set_disappearing: ['chatId'],
      action_update_my_status: ['status'],
      action_update_profile_name: ['name'],
      action_send_text_status: ['text'],
      action_group_add_participants: ['chatId', 'participant'],
      action_group_remove_participants: ['chatId', 'participant'],
      action_group_promote_participants: ['chatId', 'participant'],
      action_group_demote_participants: ['chatId', 'participant'],
      action_group_update_subject: ['chatId', 'subject'],
      action_group_update_description: ['chatId', 'description'],
      action_group_update_settings: ['chatId', 'setting'],
      action_remove_from_group: ['chatId', 'participant'],
      action_approve_join_request: ['chatId', 'participant'],
      action_delay: ['delay'],
    };
    return required[nodeType] || [];
  }

  function getNodeCreationRequiredFields(nodeType, nodeData = null) {
    const type = String(nodeType || '');
    const structural = {
      trigger_event: ['eventType'],
      condition_logic: ['logicMode'],
      action_send: ['contentType'],
      action_send_content: ['contentType'],
      action_send_media: ['mediaKind'],
      action_chat: ['chatAction'],
      action_presence: ['presenceAction'],
      action_group: ['groupAction'],
      action_profile: ['profileAction'],
    };
    if ((type === 'action_ai_generate' || type === 'action_ai' || type === 'action_ai_module') && automationAiProvider(nodeData) === 'cloudflare') {
      return ['aiProvider'];
    }
    return structural[type] || [];
  }

  function getNodeCreationMissingFields(node) {
    const requiredFields = getNodeCreationRequiredFields(node?.type, node?.data);
    return requiredFields.filter((key) => !String(node?.data?.[key] ?? '').trim());
  }

  function getNodeCreationIdErrors(flow, node) {
    const label = node?.data?.label || node?.type || 'Node';
    const nodeId = String(node?.id || '').trim();
    const errors = [];
    if (!nodeId) {
      errors.push(`${label} needs Node ID`);
    } else {
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(nodeId)) {
        errors.push('Node ID must start with a letter or underscore and use only letters, numbers, and underscores');
      }
      const duplicate = (flow?.definition?.nodes || []).some((item) => String(item?.id || '') === nodeId);
      if (duplicate) errors.push(`Duplicate node ID: ${nodeId}`);
    }
    return errors;
  }

  function getNodeCreationSettingErrors(flow, node) {
    const label = node?.data?.label || node?.type || 'Node';
    return [
      ...getNodeCreationMissingFields(node).map((field) => `${label} needs ${titleCase(field)}.`),
      ...getNodeCreationIdErrors(flow, node).map((error) => `${error}.`),
    ];
  }

  function getNodeMissingFields(flow, node, options = {}) {
    const upstreamFields = options.includeUpstream === false ? new Set() : getUpstreamFieldsForNode(flow, node.id);
    const requiredFields = new Set(getNodeRequiredFields(node.type, node.data));
    const fieldAvailable = (key) => !!String(node.data?.[key] ?? '').trim() || upstreamFields.has(key);
    const directFieldAvailable = (...keys) => keys.some((key) => !!String(node.data?.[key] ?? '').trim());
    let missingFields = [...requiredFields].filter((key) => !fieldAvailable(key));
    if (node.type === 'action_send_location' && (fieldAvailable('value') || fieldAvailable('coordinates') || (fieldAvailable('latitude') && fieldAvailable('longitude')))) {
      missingFields = missingFields.filter((key) => key !== 'coordinates');
    }
    if ((node.type === 'action_send' || node.type === 'action_send_content') && modeValue(node.data, 'contentType') === 'location' && (fieldAvailable('value') || fieldAvailable('coordinates') || (fieldAvailable('latitude') && fieldAvailable('longitude')))) {
      missingFields = missingFields.filter((key) => key !== 'coordinates');
    }
    if ((node.type === 'action_send' || node.type === 'action_send_content') && modeValue(node.data, 'contentType') === 'contact' && (fieldAvailable('contactId') || fieldAvailable('contactName') || fieldAvailable('phone') || fieldAvailable('sender') || fieldAvailable('value'))) {
      missingFields = missingFields.filter((key) => key !== 'contactId');
    }
    if (node.type === 'action_block_contact' && (fieldAvailable('sender') || fieldAvailable('chatId') || fieldAvailable('value'))) {
      missingFields = missingFields.filter((key) => key !== 'sender');
    }
    if (node.type === 'action_send_contact' && (fieldAvailable('contactId') || fieldAvailable('contactName') || fieldAvailable('phone') || fieldAvailable('sender') || fieldAvailable('value'))) {
      missingFields = missingFields.filter((key) => key !== 'contactId');
    }
    if (node.type === 'action_ai_generate' || node.type === 'action_ai') {
      const hasKey = directFieldAvailable('apiKey', 'openAiApiKey', 'aiApiKey');
      const aiDryRun = automationTruthy(node.data?.aiDryRun || node.data?.dryRun || node.data?.previewOnly || node.data?.tryAi);
      const hasPrompt = fieldAvailable('prompt')
        || ['task', 'schema', 'memory', 'transform', 'aiTools', 'tools', 'mode', 'aiMode', 'text', 'value'].some((field) => fieldAvailable(field));
      const hasCloudflareAccountId = aiDryRun || automationAiProvider(node.data) !== 'cloudflare' || directFieldAvailable('accountId', 'cloudflareAccountId');
      missingFields = missingFields.filter((key) => !['aiProvider', 'apiKey', 'openAiApiKey', 'aiApiKey', 'prompt', 'cloudflareAccountId', 'accountId'].includes(key));
      if (!hasKey && !aiDryRun) missingFields.push('apiKey');
      if (!hasPrompt) missingFields.push('prompt');
      if (!hasCloudflareAccountId) missingFields.push('accountId');
    }
    if (node.type === 'action_ai_module') {
      const hasKey = directFieldAvailable('apiKey', 'openAiApiKey', 'aiApiKey');
      const aiDryRun = automationTruthy(node.data?.aiDryRun || node.data?.dryRun || node.data?.previewOnly || node.data?.tryAi);
      const hasModuleInput = ['task', 'schema', 'context', 'memory', 'transform', 'prompt', 'text', 'value'].some((field) => fieldAvailable(field));
      const hasCloudflareAccountId = aiDryRun || automationAiProvider(node.data) !== 'cloudflare' || directFieldAvailable('accountId', 'cloudflareAccountId');
      missingFields = missingFields.filter((key) => !['aiProvider', 'apiKey', 'openAiApiKey', 'aiApiKey', 'task', 'cloudflareAccountId', 'accountId'].includes(key));
      if (!hasKey && !aiDryRun) missingFields.push('apiKey');
      if (!hasModuleInput) missingFields.push('task');
      if (!hasCloudflareAccountId) missingFields.push('accountId');
    }
    return [...new Set(missingFields)];
  }

  function getNodeSettingErrors(flow, node) {
    const errors = [];
    const label = node?.data?.label || node?.type || 'Node';
    getNodeMissingFields(flow, node).forEach((field) => {
      errors.push(`${label} needs ${titleCase(field)}.`);
    });
    const data = node?.data || {};
    const urlValue = String(data.url || '').trim();
    const isVariableUrl = /\{[^}]+\}/.test(urlValue);
    if (urlValue && !isVariableUrl) {
      try {
        const parsed = new URL(urlValue);
        if (!/^https?:$/.test(parsed.protocol)) errors.push(`${label} URL must start with http:// or https://.`);
      } catch {
        errors.push(`${label} URL is not valid.`);
      }
    }
    const methodValue = String(data.method || '').trim();
    if (methodValue && !/\{[^}]+\}/.test(methodValue) && !['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'].includes(methodValue.toUpperCase())) {
      errors.push(`${label} method must be GET, POST, PUT, PATCH, DELETE, HEAD, or OPTIONS.`);
    }
    if (String(node?.id || '') && !/^[A-Za-z_][A-Za-z0-9_]*$/.test(String(node.id))) {
      errors.push(`${label} has an invalid locked node ID.`);
    }
    const sameIdCount = (flow?.definition?.nodes || []).filter((item) => item.id === node?.id).length;
    if (sameIdCount > 1) errors.push(`${label} has a duplicate node ID.`);
    return [...new Set(errors)];
  }

  function deleteSelectedFlowNodes(flow, ids, options = {}) {
    if (!flow) return false;
    const selected = new Set((Array.isArray(ids) ? ids : [...(ids || [])]).map((id) => String(id || '')).filter(Boolean));
    if (!selected.size) return false;
    const before = captureFlowHistory(flow);
    const beforeCount = Array.isArray(flow.definition?.nodes) ? flow.definition.nodes.length : 0;
    flow.definition.nodes = (flow.definition.nodes || []).filter((item) => !selected.has(String(item.id || '')));
    flow.definition.edges = (flow.definition.edges || []).filter((edge) => !selected.has(String(edge.from || '')) && !selected.has(String(edge.to || '')));
    if ((flow.definition.nodes || []).length === beforeCount) return false;
    selectedNodeId = null;
    selectedNodeIds.clear();
    connectFromId = null;
    connectFromBranch = '';
    linkDragState = null;
    commitFlowHistory(flow, before);
    renderEditor();
    if (blockPopup) closeBlockPopup();
    void persistFlowLayout(flow);
    if (options.toast !== false) showToast(selected.size > 1 ? `${selected.size} blocks deleted` : 'Block deleted');
    return true;
  }

  function getFlowNodeLayoutMetrics(flow, ids) {
    const idSet = new Set((Array.isArray(ids) ? ids : [...(ids || [])]).map((id) => String(id || '')).filter(Boolean));
    const nodes = (flow?.definition?.nodes || []).filter((node) => idSet.has(String(node.id || '')));
    return nodes.map((node) => {
      const el = canvas.querySelector(`.flow-node[data-node-id="${String(node.id || '').replace(/"/g, '\\"')}"]`);
      return {
        node,
        width: Math.max(FLOW_NODE_WIDTH, Number(el?.offsetWidth || 0) || FLOW_NODE_WIDTH),
        height: Math.max(FLOW_NODE_HEIGHT_FALLBACK, Number(el?.offsetHeight || 0) || FLOW_NODE_HEIGHT_FALLBACK),
      };
    });
  }

  function persistCanvasMutation(flow, beforeSnapshot, successMessage = '') {
    if (!flow) return false;
    const changed = commitFlowHistory(flow, beforeSnapshot);
    if (!changed) return false;
    renderEditor();
    void persistFlowLayout(flow);
    if (successMessage) showToast(successMessage);
    return true;
  }

  function autoLayoutFlow(flow) {
    if (!flow) return false;
    const before = captureFlowHistory(flow);
    const definition = normalizeDefinition(flow.definition || blankDefinition());
    const nodes = definition.nodes;
    if (!nodes.length) return false;

    const nodeById = new Map();
    nodes.forEach((node, index) => {
      if (!node.id) node.id = `node_${index + 1}`;
      nodeById.set(String(node.id), node);
    });

    const outgoing = new Map(nodes.map((node) => [String(node.id), []]));
    const validEdges = (definition.edges || [])
      .map((edge, index) => ({
        edge,
        index,
        fromId: String(edge?.from || ''),
        toId: String(edge?.to || ''),
      }))
      .filter((item) => nodeById.has(item.fromId) && nodeById.has(item.toId));

    validEdges.forEach((item) => outgoing.get(item.fromId).push(item));
    outgoing.forEach((items) => {
      items.sort((a, b) => {
        const branchOrder = { true: 0, always: 1, false: 2 };
        const aBranch = normalizeFlowEdgeBranch(a.edge) || '';
        const bBranch = normalizeFlowEdgeBranch(b.edge) || '';
        return (branchOrder[aBranch] ?? 1) - (branchOrder[bBranch] ?? 1) || a.index - b.index;
      });
    });

    const hasSplitBranches = (sourceId) => {
      const source = nodeById.get(sourceId);
      if (!String(source?.type || '').startsWith('condition_')) return false;
      const branches = new Set((outgoing.get(sourceId) || []).map((item) => normalizeFlowEdgeBranch(item.edge) || 'true'));
      return branches.has('true') && branches.has('false');
    };

    const nextLaneForEdge = (sourceId, edge, currentLane) => {
      if (!hasSplitBranches(sourceId)) return currentLane;
      const branch = normalizeFlowEdgeBranch(edge) || 'true';
      if (branch === 'true') return currentLane <= 0 ? -1 : currentLane - 1;
      if (branch === 'false') return currentLane >= 0 ? 1 : currentLane + 1;
      return currentLane;
    };

    const incomingCounts = new Map(nodes.map((node) => [String(node.id), 0]));
    validEdges.forEach(({ toId }) => incomingCounts.set(toId, (incomingCounts.get(toId) || 0) + 1));
    const triggerIds = nodes
      .filter((node) => String(node.type || '').startsWith('trigger_'))
      .map((node) => String(node.id));
    const rootIds = nodes
      .filter((node) => !(incomingCounts.get(String(node.id)) || 0))
      .map((node) => String(node.id));
    const startIds = triggerIds.length ? triggerIds : (rootIds.length ? rootIds : [String(nodes[0].id)]);

    const ranks = new Map();
    const lanes = new Map();
    const queue = [];
    const queued = new Map();
    startIds.forEach((id, index) => {
      ranks.set(id, 0);
      lanes.set(id, index * 2);
      queue.push(id);
      queued.set(id, 1);
    });

    const maxIterations = Math.max(nodes.length * Math.max(validEdges.length, 1) * 2, nodes.length);
    for (let cursor = 0; cursor < queue.length && cursor < maxIterations; cursor += 1) {
      const sourceId = queue[cursor];
      const sourceRank = ranks.get(sourceId) || 0;
      const sourceLane = lanes.get(sourceId) || 0;
      (outgoing.get(sourceId) || []).forEach(({ edge, toId }) => {
        const candidateRank = sourceRank + 1;
        const candidateLane = nextLaneForEdge(sourceId, edge, sourceLane);
        const knownRank = ranks.get(toId);
        const knownLane = lanes.get(toId);
        const betterRank = knownRank == null || candidateRank > knownRank;
        const betterLane = candidateRank === knownRank && Math.abs(candidateLane) < Math.abs(knownLane || 0);
        if (!betterRank && !betterLane) return;
        if (candidateRank > nodes.length + 1) return;
        ranks.set(toId, candidateRank);
        lanes.set(toId, Math.max(-2, Math.min(3, candidateLane)));
        const visitCount = queued.get(toId) || 0;
        if (visitCount < nodes.length) {
          queue.push(toId);
          queued.set(toId, visitCount + 1);
        }
      });
    }

    let orphanIndex = 0;
    const lastRank = ranks.size ? Math.max(...ranks.values()) : 0;
    nodes.forEach((node) => {
      const id = String(node.id);
      if (ranks.has(id)) return;
      ranks.set(id, lastRank + 1 + Math.floor(orphanIndex / 3));
      lanes.set(id, 2 + (orphanIndex % 3));
      orphanIndex += 1;
    });

    const buckets = new Map();
    nodes.forEach((node) => {
      const id = String(node.id);
      const key = `${ranks.get(id) || 0}:${lanes.get(id) || 0}`;
      if (!buckets.has(key)) buckets.set(key, []);
      buckets.get(key).push(node);
    });

    const metricsById = new Map(
      getFlowNodeLayoutMetrics(flow, nodes.map((node) => node.id))
        .map((item) => [String(item.node.id || ''), item])
    );
    const measuredMaxHeight = Math.max(
      FLOW_NODE_HEIGHT_FALLBACK,
      ...[...metricsById.values()].map((item) => Number(item.height || 0) || FLOW_NODE_HEIGHT_FALLBACK)
    );
    const startX = FLOW_NODE_SAFE_X + 20;
    const columnGap = FLOW_NODE_WIDTH + 80;
    const rowGap = 48;
    const laneGap = measuredMaxHeight + rowGap;
    const stackGap = measuredMaxHeight + rowGap;
    const minLane = lanes.size ? Math.min(...lanes.values(), 0) : 0;
    const placements = nodes.map((node, index) => {
      const id = String(node.id);
      const key = `${ranks.get(id) || 0}:${lanes.get(id) || 0}`;
      const stackIndex = buckets.get(key).indexOf(node);
      const rank = ranks.get(id) || 0;
      const lane = lanes.get(id) || 0;
      return {
        node,
        index,
        rank,
        desiredX: Math.round(startX + rank * columnGap),
        desiredY: Math.round(FLOW_NODE_SAFE_Y + (lane - minLane) * laneGap + stackIndex * stackGap),
        height: Math.max(FLOW_NODE_HEIGHT_FALLBACK, Number(metricsById.get(id)?.height || 0) || FLOW_NODE_HEIGHT_FALLBACK),
      };
    });
    const columns = new Map();
    placements.forEach((placement) => {
      if (!columns.has(placement.rank)) columns.set(placement.rank, []);
      columns.get(placement.rank).push(placement);
    });
    columns.forEach((items) => {
      items.sort((a, b) => a.desiredY - b.desiredY || a.index - b.index);
      let cursorY = FLOW_NODE_SAFE_Y;
      items.forEach((placement) => {
        placement.nextY = Math.max(FLOW_NODE_SAFE_Y, placement.desiredY, cursorY);
        cursorY = placement.nextY + placement.height + rowGap;
      });
    });
    let changed = false;
    placements.forEach(({ node, desiredX, nextY }) => {
      const nextX = desiredX;
      const nextYValue = Math.round(nextY);
      if (Math.round(Number(node.x || 0)) !== nextX || Math.round(Number(node.y || 0)) !== nextYValue) changed = true;
      node.x = nextX;
      node.y = nextYValue;
    });

    flow.definition = normalizeDefinition({ ...definition, nodes });
    if (!changed) return false;
    selectedNodeIds.clear();
    connectFromId = null;
    connectFromBranch = '';
    reconnectEdge = null;
    return persistCanvasMutation(flow, before, 'Flow layout applied');
  }

  function alignSelectedFlowNodes(flow, mode) {
    const metrics = getFlowNodeLayoutMetrics(flow, selectedNodeIds);
    if (metrics.length < 2) return false;
    const before = captureFlowHistory(flow);
    if (mode === 'left') {
      const minX = Math.min(...metrics.map(({ node }) => Number(node.x || 0)));
      metrics.forEach(({ node }) => { node.x = Math.max(FLOW_NODE_SAFE_X, minX); });
      return persistCanvasMutation(flow, before, 'Blocks aligned left');
    }
    if (mode === 'center') {
      const center = metrics.reduce((sum, { node, width }) => sum + Number(node.x || 0) + (width / 2), 0) / metrics.length;
      metrics.forEach(({ node, width }) => { node.x = Math.max(FLOW_NODE_SAFE_X, Math.round(center - (width / 2))); });
      return persistCanvasMutation(flow, before, 'Blocks aligned center');
    }
    if (mode === 'right') {
      const maxRight = Math.max(...metrics.map(({ node, width }) => Number(node.x || 0) + width));
      metrics.forEach(({ node, width }) => { node.x = Math.max(FLOW_NODE_SAFE_X, Math.round(maxRight - width)); });
      return persistCanvasMutation(flow, before, 'Blocks aligned right');
    }
    if (mode === 'top') {
      const minY = Math.min(...metrics.map(({ node }) => Number(node.y || 0)));
      metrics.forEach(({ node }) => { node.y = Math.max(FLOW_NODE_SAFE_Y, minY); });
      return persistCanvasMutation(flow, before, 'Blocks aligned top');
    }
    if (mode === 'middle') {
      const middle = metrics.reduce((sum, { node, height }) => sum + Number(node.y || 0) + (height / 2), 0) / metrics.length;
      metrics.forEach(({ node, height }) => { node.y = Math.max(FLOW_NODE_SAFE_Y, Math.round(middle - (height / 2))); });
      return persistCanvasMutation(flow, before, 'Blocks aligned middle');
    }
    if (mode === 'bottom') {
      const maxBottom = Math.max(...metrics.map(({ node, height }) => Number(node.y || 0) + height));
      metrics.forEach(({ node, height }) => { node.y = Math.max(FLOW_NODE_SAFE_Y, Math.round(maxBottom - height)); });
      return persistCanvasMutation(flow, before, 'Blocks aligned bottom');
    }
    return false;
  }

  function distributeSelectedFlowNodes(flow, axis) {
    const metrics = getFlowNodeLayoutMetrics(flow, selectedNodeIds);
    if (metrics.length < 3) return false;
    const before = captureFlowHistory(flow);
    const ordered = [...metrics].sort((a, b) => axis === 'x'
      ? Number(a.node.x || 0) - Number(b.node.x || 0)
      : Number(a.node.y || 0) - Number(b.node.y || 0));
    if (axis === 'x') {
      const first = ordered[0];
      const last = ordered[ordered.length - 1];
      const span = (Number(last.node.x || 0) + last.width) - Number(first.node.x || 0);
      const innerWidth = ordered.slice(1, -1).reduce((sum, item) => sum + item.width, 0);
      const gap = (span - first.width - last.width - innerWidth) / (ordered.length - 1);
      let cursor = Number(first.node.x || 0) + first.width + gap;
      ordered.slice(1, -1).forEach(({ node, width }) => {
        node.x = Math.max(FLOW_NODE_SAFE_X, Math.round(cursor));
        cursor += width + gap;
      });
      return persistCanvasMutation(flow, before, 'Horizontal spacing applied');
    }
    const first = ordered[0];
    const last = ordered[ordered.length - 1];
    const span = (Number(last.node.y || 0) + last.height) - Number(first.node.y || 0);
    const innerHeight = ordered.slice(1, -1).reduce((sum, item) => sum + item.height, 0);
    const gap = (span - first.height - last.height - innerHeight) / (ordered.length - 1);
    let cursor = Number(first.node.y || 0) + first.height + gap;
    ordered.slice(1, -1).forEach(({ node, height }) => {
      node.y = Math.max(FLOW_NODE_SAFE_Y, Math.round(cursor));
      cursor += height + gap;
    });
    return persistCanvasMutation(flow, before, 'Vertical spacing applied');
  }

  function deleteFlowEdge(flow, edge, successMessage = 'Connection removed') {
    if (!flow || !edge) return false;
    const before = captureFlowHistory(flow);
    const beforeCount = (flow.definition.edges || []).length;
    flow.definition.edges = (flow.definition.edges || []).filter((item) => item !== edge && !(item.from === edge.from && item.to === edge.to));
    if ((flow.definition.edges || []).length === beforeCount) return false;
    connectFromId = null;
    connectFromBranch = '';
    if (blockPopup) closeBlockPopup();
    return persistCanvasMutation(flow, before, successMessage);
  }

  function toggleFlowEdgeStop(flow, edge) {
    if (!flow || !edge) return false;
    const before = captureFlowHistory(flow);
    const enabled = !isStoppedFlowEdge(edge);
    if (enabled) edge.stopAfter = true;
    else {
      delete edge.stopAfter;
      delete edge.stop;
    }
    return persistCanvasMutation(flow, before, enabled ? 'Connection stop enabled' : 'Connection stop removed');
  }

  function defaultFlowEdgeOnceKey(flow, edge) {
    const flowPart = String(flow?.id || 'flow').replace(/[^\w-]+/g, '_') || 'flow';
    const fromPart = String(edge?.from || 'from').replace(/[^\w-]+/g, '_') || 'from';
    const toPart = String(edge?.to || 'to').replace(/[^\w-]+/g, '_') || 'to';
    const branchPart = normalizeFlowEdgeBranch(edge) || 'link';
    return `link:${flowPart}:${fromPart}:${branchPart}:${toPart}:{chatId}:{senderDirectJid}`;
  }

  function promptFlowEdgeOnceTtl(edge) {
    const current = String(edge?.onceTtlMinutes || edge?.onceTtl || edge?.once?.ttlMinutes || '1440').trim() || '1440';
    const raw = window.prompt('Run once TTL minutes:', current);
    if (raw == null) return null;
    const minutes = Math.round(Number(String(raw).trim()));
    if (!Number.isFinite(minutes) || minutes < 1) {
      toast('Enter a TTL of at least 1 minute', 'warn');
      return null;
    }
    return String(Math.min(minutes, 525600));
  }

  function toggleFlowEdgeRunOnce(flow, edge) {
    if (!flow || !edge) return false;
    const before = captureFlowHistory(flow);
    const enabled = !String(edge.onceKey || edge.once?.key || '').trim();
    if (enabled) {
      const ttlMinutes = promptFlowEdgeOnceTtl(edge);
      if (!ttlMinutes) return false;
      edge.onceKey = defaultFlowEdgeOnceKey(flow, edge);
      edge.onceTtlMinutes = ttlMinutes;
      delete edge.onceTtl;
      delete edge.once;
    } else {
      delete edge.onceKey;
      delete edge.onceTtlMinutes;
      delete edge.onceTtl;
      delete edge.once;
    }
    return persistCanvasMutation(flow, before, enabled ? 'Run once enabled' : 'Run once removed');
  }

  function openEdgeContextMenu(flow, edge, event) {
    event.preventDefault();
    event.stopPropagation();
    const stopAfter = isStoppedFlowEdge(edge);
    const runOnce = !!String(edge.onceKey || edge.once?.key || '').trim();
    openAutomationContextMenu([
      { label: 'Edit field map', icon: 'bi-diagram-3', onClick: () => openEdgeSettings(edge) },
      { label: stopAfter ? 'Disable stop' : 'Stop here', icon: stopAfter ? 'bi-play' : 'bi-stop-circle', onClick: () => toggleFlowEdgeStop(flow, edge) },
      { label: runOnce ? 'Disable run once' : 'Run once', icon: runOnce ? 'bi-hourglass-split' : 'bi-hourglass', onClick: () => toggleFlowEdgeRunOnce(flow, edge) },
      { separator: true },
      { label: 'Delete connection', icon: 'bi-trash', danger: true, onClick: () => deleteFlowEdge(flow, edge) },
    ], event.clientX, event.clientY);
  }

  function getUpstreamFieldsForNode(flow, nodeId) {
    const nodes = Array.isArray(flow?.definition?.nodes) ? flow.definition.nodes : [];
    const edges = Array.isArray(flow?.definition?.edges) ? flow.definition.edges : [];
    const incomingEdges = new Map(nodes.map((node) => [node.id, []]));
    edges.forEach((edge) => {
      if (incomingEdges.has(edge?.to)) incomingEdges.get(edge.to).push(edge);
    });
    const upstream = new Map(nodes.map((node) => [node.id, new Set()]));
    const outputs = new Map(nodes.map((node) => [
      node.id,
      new Set(String(node.type || '').startsWith('trigger_') ? getNodeFields(node.type, node.data).outputs : []),
    ]));
    const edgeOutputFields = new WeakMap();
    const getEdgeOutputFields = (edge) => {
      if (!edge || typeof edge !== 'object') return [];
      if (!edgeOutputFields.has(edge)) edgeOutputFields.set(edge, flowEdgeMapOutputFields(edge.fieldMap));
      return edgeOutputFields.get(edge);
    };
    let changed = true;
    while (changed) {
      changed = false;
      nodes.forEach((node) => {
        const nextIncoming = new Set(upstream.get(node.id) || []);
        (incomingEdges.get(node.id) || []).forEach((edge) => {
          const sourceId = edge.from;
          (outputs.get(sourceId) || new Set()).forEach((field) => nextIncoming.add(field));
          getEdgeOutputFields(edge).forEach((field) => nextIncoming.add(field));
        });
        if (nextIncoming.size !== (upstream.get(node.id) || new Set()).size) {
          upstream.set(node.id, nextIncoming);
          changed = true;
        }
        const nextOutputs = new Set(nextIncoming);
        getNodeFields(node.type, node.data).outputs.forEach((field) => nextOutputs.add(field));
        if (nextOutputs.size !== (outputs.get(node.id) || new Set()).size) {
          outputs.set(node.id, nextOutputs);
          changed = true;
        }
      });
    }
    return upstream.get(nodeId) || new Set();
  }

  function getUpstreamVariableTokensForNode(flow, nodeId) {
    const nodes = Array.isArray(flow?.definition?.nodes) ? flow.definition.nodes : [];
    const edges = Array.isArray(flow?.definition?.edges) ? flow.definition.edges : [];
    const byId = new Map(nodes.map((node) => [node.id, node]));
    const parents = new Map(nodes.map((node) => [node.id, []]));
    edges.forEach((edge) => {
      if (parents.has(edge?.to) && byId.has(edge?.from)) parents.get(edge.to).push(edge.from);
    });
    const ordered = [];
    const seen = new Set();
    const visit = (id) => {
      (parents.get(id) || []).forEach((parentId) => {
        if (seen.has(parentId)) return;
        seen.add(parentId);
        visit(parentId);
        ordered.push(parentId);
      });
    };
    visit(nodeId);
    const tokens = [];
    const seenTokens = new Set();
    Object.keys(normalizeFlowVariables(flow?.definition?.settings || {})).forEach((field) => {
      const token = `{${field}}`;
      seenTokens.add(token);
      tokens.push(token);
    });
    ordered.forEach((id) => {
      const sourceNode = byId.get(id);
      if (!sourceNode?.id) return;
      (getNodeFields(sourceNode.type, sourceNode.data).outputs || []).forEach((field) => {
        const token = `{${sourceNode.id}.${field}}`;
        if (!seenTokens.has(token)) {
          seenTokens.add(token);
          tokens.push(token);
        }
      });
    });
    return tokens;
  }

  function getUpstreamVariableGroupsForNode(flow, nodeId) {
    const nodes = Array.isArray(flow?.definition?.nodes) ? flow.definition.nodes : [];
    const edges = Array.isArray(flow?.definition?.edges) ? flow.definition.edges : [];
    const byId = new Map(nodes.map((node) => [node.id, node]));
    const parents = new Map(nodes.map((node) => [node.id, []]));
    edges.forEach((edge) => {
      if (parents.has(edge?.to) && byId.has(edge?.from)) parents.get(edge.to).push(edge.from);
    });
    const ordered = [];
    const seen = new Set();
    const visit = (id) => {
      (parents.get(id) || []).forEach((parentId) => {
        if (seen.has(parentId)) return;
        seen.add(parentId);
        visit(parentId);
        ordered.push(parentId);
      });
    };
    visit(nodeId);
    const groups = [];
    const flowVariables = normalizeFlowVariables(flow?.definition?.settings || {});
    const flowFields = Object.keys(flowVariables).map((field) => ({ field, token: `{${field}}` }));
    if (flowFields.length) groups.push({ nodeId: 'flow', label: 'Flow variables', fields: flowFields });
    ordered.forEach((id) => {
      const sourceNode = byId.get(id);
      const seenFields = new Set();
      const fields = (getNodeFields(sourceNode?.type, sourceNode?.data).outputs || [])
        .filter((field) => {
          if (!field || seenFields.has(field)) return false;
          seenFields.add(field);
          return true;
        })
        .map((field) => ({ field, token: `{${id}.${field}}` }));
      if (fields.length) groups.push({
        nodeId: id,
        label: sourceNode?.data?.label || id,
        fields,
      });
    });
    return groups;
  }

  function renderInspector() {
    const flow = getActiveFlow();
    const node = flow?.definition?.nodes?.find((item) => item.id === selectedNodeId) || null;
    inspector.innerHTML = '';
    if (!node) {
      if (blockPopup) closeBlockPopup();
      inspector.innerHTML += '<div style="font-size:12px;color:var(--text-2);">Select a node to edit its trigger, condition, or action fields.</div>';
      return;
    }
    const meta = FLOW_NODE_TYPES.find((item) => item.type === node.type);
    selectedBlockTab = 'settings';

    const nodeLabel = (nodeId) => {
      const linkedNode = flow.definition.nodes.find((item) => item.id === nodeId);
      const linkedMeta = FLOW_NODE_TYPES.find((item) => item.type === linkedNode?.type);
      if (!linkedNode) return nodeId;
      return `${linkedNode.data?.label || linkedMeta?.label || linkedNode.type} (${linkedNode.type})`;
    };

    const outgoing = flow.definition.edges.filter((edge) => edge.from === node.id);
    const incoming = flow.definition.edges.filter((edge) => edge.to === node.id);
    const upstreamFields = getUpstreamFieldsForNode(flow, node.id);
    const requiredFields = new Set(getNodeRequiredFields(node.type, node.data));

    const panel = document.createElement('div');
    panel.style.cssText = 'display:flex;flex-direction:column;gap:8px;min-height:0;height:100%;';

    const configCard = document.createElement('div');
    configCard.style.cssText = 'border:1px solid var(--bg-3);border-radius:9px;background:var(--bg-2);overflow:auto;min-height:0;flex:1;scrollbar-gutter:stable;';
    const configHead = document.createElement('div');
    configHead.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:8px;padding:8px 9px;border-bottom:1px solid var(--bg-3);';
    configHead.innerHTML = '<div><div style="font-size:12px;font-weight:700;color:var(--text-1);">Config & fields</div><div style="font-size:10px;color:var(--text-2);margin-top:1px;">Node settings and available runtime data</div></div>';
    const configGrid = document.createElement('div');
    configGrid.style.cssText = 'display:grid;grid-template-columns:repeat(auto-fit,minmax(190px,1fr));gap:8px;padding:8px;';
    configCard.appendChild(configHead);
    panel.appendChild(configCard);

    const defaultFieldMeta = {
      nodeId: { label: 'Node ID', placeholder: 'lookup_requester', help: 'Auto-generated from label. Edit when you want a stable custom variable prefix.' },
      label: { label: 'Label', placeholder: meta?.label || node.type },
      eventType: { label: 'Event', placeholder: 'Choose an event' },
      value: { label: 'Value', placeholder: 'Keyword / message / URL / delay ms', help: 'Reusable input for compact logic and action modes.' },
      logicMode: { label: 'Logic', placeholder: 'Blocks', options: ['advanced'], defaultValue: 'advanced', help: 'Logic is configured with blocks below. Legacy simple modes are converted automatically.' },
      source: { label: 'Source', placeholder: 'Pick flow data, special data, path, or literal' },
      match: { label: 'Match', placeholder: 'Pick flow data, special data, path, or literal' },
      listFields: { label: 'List Fields', placeholder: 'Name=response.name\nPhone=response.contact.phone', multiline: true, help: 'Optional readable list output. One field per line as Label=response.path or Label=path.' },
      listTemplate: { label: 'List Template', placeholder: 'Name: {response.name} | Batch: {response.batch} | Phone: {response.contact.phone}', multiline: true, help: 'Optional row template for responseListText. Use {response.key} for each array item.' },
      listLimit: { label: 'List Limit', placeholder: '10', type: 'number', help: 'Maximum rows included in responseListText.' },
      contentType: { label: 'Content Type', placeholder: 'Choose content', options: ['text', 'image', 'video', 'audio', 'document', 'location', 'contact', 'poll'] },
      mediaKind: { label: 'Media Type', placeholder: 'Choose media', options: ['image', 'video', 'audio', 'document'] },
      aiProvider: { label: 'Provider', placeholder: 'Choose AI provider', options: AI_PROVIDER_OPTIONS, defaultValue: 'openai', help: 'OpenAI, OpenRouter, DeepSeek, or Cloudflare Workers AI.' },
      apiKey: { label: 'API Key', placeholder: 'Provider API key', help: 'Required for this AI node. Stored in this flow node only.' },
      accountId: { label: 'Cloudflare Account ID', placeholder: 'Cloudflare account id', help: 'Required only for Cloudflare Workers AI.' },
      model: { label: 'Model', placeholder: 'gpt-4o-mini / deepseek-v4-pro / @cf/meta/llama-3.1-8b-instruct' },
      responseFormat: { label: 'Response Format', placeholder: 'Choose format', options: ['auto', 'json', 'text'], defaultValue: 'auto', help: 'JSON mode reduces drift for classifiers and keeps responses compact.' },
      maxTokens: { label: 'Max Tokens', placeholder: '600', type: 'number', help: 'Caps AI output tokens for this node. Keep classification low, e.g. 200-600.' },
      temperature: { label: 'Temperature', placeholder: '0.1', type: 'number', help: 'Lower values reduce random and verbose outputs.' },
      outputFields: { label: 'Output Fields', placeholder: 'type\npriority\ncontactPhone=responseFirst.contact.phone', multiline: true, help: 'Optional visible output names for AI JSON. Runtime still exposes any safe top-level JSON keys automatically.' },
      operation: { label: 'SQL Operation', placeholder: 'upsert', options: ['insert', 'upsert', 'update', 'delete', 'select'], help: 'Parameterized SQL operation. Raw SQL text is not executed.' },
      table: { label: 'Table', placeholder: 'proj_message_info', options: ['proj_message_info'], help: 'Allowed internal table for this DB action.' },
      values: { label: 'Values', placeholder: '{"chat_id":"{chatId}","message_id":"{messageId}","ai_type":"{messageType}"}', multiline: true },
      valuesJson: { label: 'Values JSON', placeholder: '{"chat_id":"{chatId}","message_id":"{messageId}","ai_type":"{messageType}"}', multiline: true },
      whereJson: { label: 'Where JSON', placeholder: '{"chat_id":"{chatId}","message_id":"{messageId}"}', multiline: true },
      conflictFields: { label: 'Conflict Fields', placeholder: 'chat_id,message_id', help: 'Required for upsert.' },
      limit: { label: 'Limit', placeholder: '10', type: 'number' },
      dbActions: { label: 'DB Actions', placeholder: '[{"operation":"upsert","table":"proj_message_info","values":{"chat_id":"{chatId}"}}]', multiline: true, help: 'Optional JSON array for running multiple SQL operations in order.' },
      chatAction: { label: 'Chat Action', placeholder: 'Choose chat action', options: ['react', 'forward', 'archive', 'mute', 'pin', 'block', 'label', 'disappearing', 'typing', 'recording', 'paused', 'available', 'unavailable', 'presence_subscribe'] },
      presenceAction: { label: 'Presence', placeholder: 'Choose presence', options: ['subscribe', 'available', 'unavailable', 'composing', 'recording', 'paused', 'typing'] },
      groupAction: { label: 'Group Action', placeholder: 'Choose group action', options: ['add', 'remove', 'promote', 'demote', 'approve_join', 'subject', 'description', 'setting'] },
      profileAction: { label: 'Profile / Status Action', placeholder: 'Choose action', options: ['profile_status', 'profile_name', 'text_status'] },
      chatId: { label: 'Target Chat', placeholder: state.activeChatId || 'Pick a chat, or comma-separated JIDs/phones', help: 'Send nodes accept multiple targets separated by commas. Use quotes around values containing commas.' },
      text: { label: 'Text', placeholder: 'Message text or keyword' },
      context: { label: 'Context', placeholder: 'Runtime data, conversation context, JSON, or instructions for the model', multiline: true },
      includeFields: { label: 'Include Fields', placeholder: 'text, chatId, sender, pendingData', multiline: true },
      excludeFields: { label: 'Exclude Fields', placeholder: 'apiKey, rawMessage', multiline: true },
      clearMode: { label: 'Clear Mode', placeholder: 'current', options: ['current', 'all'], defaultValue: 'current', help: 'Use all to clear every saved follow-up context for this chat and sender.' },
      contextKey: { label: 'Context Key', placeholder: 'default or *', help: 'Optional. Leave blank to use this flow\'s follow-up context key. Use * to clear all contexts.' },
      message: { label: 'Message', placeholder: 'Message to send', multiline: true },
      waitSeconds: { label: 'Wait Since Last Send (s)', placeholder: '0', type: 'number', help: 'Optional minimum gap from the previous completed send to this send. First send does not wait.' },
      replyToSource: { label: 'Reply To Source', placeholder: 'false', options: ['false', 'true'], defaultValue: 'false', help: 'When true, send as a WhatsApp quoted reply to the trigger message.' },
      url: { label: 'URL', placeholder: 'https://example.com', type: 'url', fullWidth: true },
      token: { label: 'Token', placeholder: 'External API token' },
      requestCampus: { label: 'Request Campus', placeholder: '{campus}' },
      requestBatch: { label: 'Request Batch', placeholder: '{batch}' },
      path: { label: 'JSON Path', placeholder: 'responseFirst', help: 'Use a JSON path from upstream response data.' },
      sourcePath: { label: 'Source Path', placeholder: 'responseData', help: 'JSON path to map. Use donor_filter.responseData, responseData, responseJson, or result.' },
      mapType: { label: 'Type', placeholder: 'json', options: ['json', 'list', 'text'], defaultValue: 'json', help: 'Keep json for structured output; list/text also expose compact responseText.' },
      mapTemplate: { label: 'Map Template', placeholder: '{"name":"{response.name}","phone":"{response.contact.phone}"}', multiline: true, help: 'Optional JSON or text template applied to each row. Leave empty to keep source JSON.' },
      matchRules: { label: 'Match Rules', placeholder: '{node.field}=value\n{node.other}!=value\nexists {node.field}\n{text} contains urgent', multiline: true, help: 'For Logic all/any use {source}=match, {source}!=match, exists/not_exists {source}, {source} contains text, or {source} regex pattern.' },
      logicBlocks: { label: 'Logic Blocks', placeholder: '[{\"rules\":[{\"source\":\"{response.name}\",\"operator\":\"exists\",\"match\":\"\"}]}]', multiline: true, help: 'Advanced Logic uses OR blocks. Rules inside one block are AND; matching any block passes.' },
      assignments: { label: 'Assignments', placeholder: 'outputName={pick_data}\nstaticValue=text', multiline: true, help: 'One output per line in key=value format. Use the pick-data button to insert available variables.' },
      expectedType: { label: 'Expected Type', placeholder: 'support_ticket' },
      method: { label: 'Method', placeholder: 'GET / POST / PUT / PATCH / DELETE', options: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'], defaultValue: 'POST' },
      body: { label: 'Body', placeholder: '{"text":"{text}","chat":"{chatId}"}', multiline: true },
      payload: { label: 'Payload', placeholder: '{"hello":"world"}', multiline: true },
      reaction: { label: 'Reaction', placeholder: '👍' },
      label: { label: 'Label', placeholder: meta?.label || node.type },
      participant: { label: 'Participant', placeholder: 'Pick participants, or comma-separated JIDs/phones' },
      participants: { label: 'Participants', placeholder: 'One JID per line, comma list, or JSON array', multiline: true },
      subject: { label: 'Subject', placeholder: 'Updated group subject' },
      description: { label: 'Description', placeholder: 'Updated group description', multiline: true },
      setting: { label: 'Setting', placeholder: 'announcement / restrict / memberAddMode / joinApprovalMode', options: ['announcement', 'restrict', 'memberAddMode', 'joinApprovalMode'] },
      settingValue: { label: 'Setting Value', placeholder: 'true / false / value', options: ['true', 'false'] },
      status: { label: 'Status', placeholder: 'New profile status', multiline: true },
      name: { label: 'Name', placeholder: 'Display name' },
      event: { label: 'Event', placeholder: 'messages.upsert' },
      question: { label: 'Question', placeholder: 'Poll question' },
      options: { label: 'Options', placeholder: 'One per line, comma list, or JSON array', multiline: true },
      selectableCount: { label: 'Selectable Count', placeholder: '1', type: 'number' },
      filename: { label: 'Filename', placeholder: 'document.pdf' },
      mimetype: { label: 'Mime Type', placeholder: 'application/pdf' },
      caption: { label: 'Caption', placeholder: 'Optional caption', multiline: true },
      latitude: { label: 'Latitude', placeholder: '23.8103', type: 'number' },
      longitude: { label: 'Longitude', placeholder: '90.4125', type: 'number' },
      coordinates: { label: 'Coordinates', placeholder: '23.8103,90.4125', help: 'Use coordinates or separate latitude and longitude.' },
      contactId: { label: 'Contact JID', placeholder: 'Search and pick a contact, or paste JID/phone' },
      newJid: { label: 'New JID', placeholder: 'Search and pick new contact' },
      oldJids: { label: 'Old JIDs', placeholder: 'Pick contacts or paste JSON array', multiline: true },
      newPhone: { label: 'New Phone', placeholder: 'Search and pick new phone', type: 'tel' },
      oldPhones: { label: 'Old Phones', placeholder: 'Pick contacts or paste JSON array', multiline: true },
      contactName: { label: 'Contact Name', placeholder: 'Saved contact name' },
      phone: { label: 'Phone', placeholder: 'Search and pick a contact, or enter phone', type: 'tel' },
      sender: { label: 'Sender JID', placeholder: 'Search and pick sender, or paste JID/phone' },
      mentionedJids: { label: 'Mentioned JIDs', placeholder: 'JSON, comma list, or one JID per line', multiline: true },
      prompt: { label: 'Prompt', placeholder: 'Tell the AI what to do. Insert {variables} here.', multiline: true },
      mode: { label: 'Mode', placeholder: 'understand', options: ['understand', 'extract', 'route', 'reply', 'transform', 'summarize'] },
      task: { label: 'Task', placeholder: 'What should the AI module decide or produce?', multiline: true },
      schema: { label: 'Schema', placeholder: '{"route":"string","type":"string","missing":{"fields":[],"count":0},"reply":"string"}', multiline: true },
      requiredFields: { label: 'Required Fields', placeholder: 'route, type, reply', multiline: true },
      aiTools: { label: 'Tools', placeholder: 'context,compact,memory,transform,schema', help: 'Comma-separated internal tools used before the AI request.' },
      aiDryRun: { label: 'Try AI / Preview', placeholder: 'false', options: ['false', 'true'], help: 'When true, builds the AI request and logs the compacted prompt without calling the provider or requiring an API key.' },
      memory: { label: 'Memory', placeholder: '{pendingContext} or compact memory JSON', multiline: true },
      memoryMode: { label: 'Memory Mode', placeholder: 'current', options: ['current', 'all'], help: 'Use all to expose every saved context for this flow, chat, and sender.' },
      includeAllMemory: { label: 'Include All Memory', placeholder: 'false', options: ['false', 'true'] },
      transform: { label: 'Transform', placeholder: 'trim, normalize_whitespace', multiline: true, help: 'Deterministic text transforms before AI runs.' },
      promptBudgetChars: { label: 'Prompt Budget', placeholder: '6000', type: 'number', help: 'Maximum resolved AI prompt characters before automatic compaction.' },
      contextBudgetChars: { label: 'Context Budget', placeholder: '2000', type: 'number' },
      memoryBudgetChars: { label: 'Memory Budget', placeholder: '1500', type: 'number' },
      maxDepth: { label: 'Max Depth', placeholder: '4', type: 'number' },
      maxKeys: { label: 'Max Keys', placeholder: '24', type: 'number' },
      maxItems: { label: 'Max Items', placeholder: '8', type: 'number' },
      maxString: { label: 'Max String', placeholder: '700', type: 'number' },
      targetChatId: { label: 'Forward To', placeholder: 'Comma-separated JIDs/phones supported' },
      muteUntil: { label: 'Mute For (ms)', placeholder: '3600000', type: 'number' },
      duration: { label: 'Duration (s)', placeholder: '86400', type: 'number' },
      delay: { label: 'Delay (ms)', placeholder: '1000', type: 'number' },
      mediaType: { label: 'Media Type', placeholder: 'image / video / audio / document', options: ['text', 'image', 'video', 'audio', 'document', 'sticker'] },
      messageId: { label: 'Message ID', placeholder: 'BAE5...' },
      messageType: { label: 'Message Type', placeholder: '{responseJson.type}', help: 'Internal AI classification to store for this message.' },
      route: { label: 'Route', placeholder: '{responseJson.route}' },
      confidence: { label: 'Confidence', placeholder: '{responseJson.confidence}', type: 'number' },
      responseJson: { label: 'Response JSON', placeholder: '{responseJson}', multiline: true },
      timestamp: { label: 'Timestamp', placeholder: 'Unix ms', type: 'number' },
      cacheTtlSeconds: { label: 'Cache Timer (s)', placeholder: '0 = disabled, e.g. 300', type: 'number', help: 'Optional. Cache successful GET response for this many seconds. Leave blank or 0 to disable.' },
      cacheKey: { label: 'Cache Key', placeholder: 'identity:{phone}', help: 'Optional. Use variables to share cache across identical lookups. Leave blank to cache by method and URL.' },
      isGroup: { label: 'Is Group', placeholder: 'true / false', options: ['true', 'false'] },
      fromMe: { label: 'From Me', placeholder: 'true / false', options: ['true', 'false'] },
      starred: { label: 'Starred', placeholder: 'true / false', options: ['true', 'false'] },
      responseOk: { label: 'Response OK', placeholder: 'true / false', options: ['true', 'false'] },
      pollUpdates: { label: 'Poll Updates', placeholder: '[{"vote":true}]', multiline: true },
      eventResponses: { label: 'Event Responses', placeholder: '[{"response":true}]', multiline: true },
      associationType: { label: 'Association Type', placeholder: 'chat / message', options: ['chat', 'message'] },
      syncType: { label: 'Sync Type', placeholder: 'initial / recent / full', options: ['initial', 'recent', 'full'] },
      role: { label: 'Role', placeholder: 'admin / subscriber', options: ['admin', 'subscriber'] },
      update: { label: 'Update', placeholder: '{\"name\":\"...\"}', multiline: true },
      lastDisconnectReason: { label: 'Last Disconnect Reason', placeholder: 'connection closed' },
      receipt: { label: 'Receipt', placeholder: 'read / delivery / played', options: ['read', 'delivery', 'played'] },
      updateType: { label: 'Update Type', placeholder: 'edit / revoke / receipt / reaction', options: ['edit', 'revoke', 'receipt', 'reaction', 'star', 'media'] },
      presenceState: { label: 'Presence State', placeholder: 'Choose presence state', options: ['available', 'unavailable', 'composing', 'recording', 'paused'] },
    };
    const nodeFieldMetaOverrides = {
      condition_text_contains: {
        text: { label: 'Source Text', placeholder: 'Usually provided by upstream text' },
        value: { label: 'Contains', placeholder: 'Keyword to find', help: 'The condition passes when Source Text contains this value.' },
      },
      condition_regex: {
        text: { label: 'Source Text', placeholder: 'Usually provided by upstream text' },
        value: { label: 'Regex Pattern', placeholder: 'blood|urgent|^/start', help: 'JavaScript regular expression, case-insensitive.' },
      },
      condition_sender_match: {
        value: { label: 'Sender To Match', placeholder: 'Search/pick contact, phone, or JID', pickMode: 'contact' },
      },
      condition_has_media: {
        value: { label: 'Expected Media', placeholder: 'Leave blank for any media', options: ['image', 'video', 'audio', 'document', 'sticker'] },
      },
      action_call_api: {
        url: { label: 'URL', placeholder: 'https://example.com', type: 'url', fullWidth: true },
        body: { label: 'Request Body', placeholder: '{"hello":"world"}', multiline: true },
      },
      action_http: {
        url: { label: 'URL', placeholder: 'https://example.com', type: 'url', fullWidth: true },
        body: { label: 'Request Body', placeholder: '{"hello":"world"}', multiline: true },
        cacheTtlSeconds: { label: 'Cache Timer (s)', placeholder: '0 = disabled, e.g. 300', type: 'number', help: 'Only applies to GET. The current HTTP node must set this field to use cache.' },
        cacheKey: { label: 'Cache Key', placeholder: 'identity:{phone}', help: 'Optional. Include variables like {phone}; leave blank to use method and URL.' },
      },
      action_call_webhook: {
        url: { label: 'URL', placeholder: 'https://example.com', type: 'url', fullWidth: true },
      },
      action_forward_to_chat: {
        targetChatId: { label: 'Forward To', placeholder: 'Search and pick destination chat' },
      },
      action_block_contact: {
        sender: { label: 'Contact To Block', placeholder: 'Search/pick contact, phone, or JID' },
      },
    };
    const nodeInputs = getNodeFields(node.type, node.data).inputs || [];
    const extraKeys = [];
    if (node.type === 'trigger_event' || FLOW_OBJECT_TRIGGER_TYPES.has(node.type)) extraKeys.push('eventType');
    if (!nodeInputs.length && !String(node.type || '').startsWith('trigger_')) extraKeys.push('value');
    const upstreamVariableTokens = getUpstreamVariableTokensForNode(flow, node.id);
    const scopedVariableGroups = getUpstreamVariableGroupsForNode(flow, node.id);
    const orderedKeys = ['label', ...new Set([...extraKeys, ...nodeInputs])];
    ['chatId', 'targetChatId', 'groupId'].forEach((key) => {
      if (orderedKeys.includes(key) && !String(node.data?.[key] || '').trim() && state.activeChatId) {
        node.data = node.data || {};
        node.data[key] = state.activeChatId;
      }
    });
    const fieldAvailable = (key) => !!String(node.data?.[key] ?? '').trim() || upstreamFields.has(key);
    const missingFields = getNodeMissingFields(flow, node);
    const missingFieldSet = new Set(missingFields);
    const statusBar = document.createElement('div');
    statusBar.style.cssText = `padding:7px 9px;border-bottom:1px solid var(--bg-3);font-size:10.5px;line-height:1.4;color:${missingFields.length ? '#fecaca' : '#9bd7b5'};background:${missingFields.length ? 'rgba(239,68,68,.08)' : 'rgba(0,168,132,.08)'};`;
    statusBar.textContent = missingFields.length
      ? `Missing required: ${missingFields.map(titleCase).join(', ')}`
      : 'Required inputs are configured or available from upstream data.';
    configCard.appendChild(statusBar);
    configCard.appendChild(configGrid);
    orderedKeys.forEach((key) => {
      const metaField = nodeFieldMetaOverrides[node.type]?.[key] || defaultFieldMeta[key] || { label: titleCase(key), placeholder: '' };
      if (node.type === 'condition_logic' && key === 'logicBlocks') {
        const wrap = document.createElement('div');
        renderLogicBlocksEditor(wrap, node.data || (node.data = {}), upstreamVariableTokens, () => {
          renderEditor();
          renderInspector(node);
        });
        configGrid.appendChild(wrap);
        return;
      }
      if (['chatId', 'targetChatId', 'groupId'].includes(key) && !String(node.data?.[key] || '').trim() && state.activeChatId) {
        node.data = node.data || {};
        node.data[key] = state.activeChatId;
      }
      const currentValue = key === 'nodeId' ? node.id : node.data?.[key];
      const hasDirectValue = String(currentValue ?? '').trim();
      const hasUpstreamValue = upstreamFields.has(key);
      const isRequired = requiredFields.has(key);
      const isMissing = missingFieldSet.has(key);
      const fieldWrap = document.createElement('div');
      fieldWrap.style.cssText = `min-width:0;${(metaField.multiline || metaField.fullWidth) ? 'grid-column:1 / -1;' : ''}`;
      const labelRow = document.createElement('div');
      labelRow.style.cssText = 'display:flex;align-items:center;gap:5px;min-width:0;margin:0 0 3px;';
      const lbl = document.createElement('div');
      lbl.textContent = metaField.label;
      lbl.style.cssText = 'font-size:10px;color:var(--text-2);min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;';
      labelRow.appendChild(lbl);
      if (isRequired) {
        const req = document.createElement('span');
        req.textContent = isMissing ? 'required' : 'required ok';
        req.style.cssText = `border:1px solid ${isMissing ? 'rgba(239,68,68,.5)' : 'rgba(0,168,132,.45)'};border-radius:999px;padding:1px 5px;font-size:9px;color:${isMissing ? '#fca5a5' : '#7dd3a7'};flex-shrink:0;`;
        labelRow.appendChild(req);
      } else if (hasUpstreamValue && !hasDirectValue) {
        const upstream = document.createElement('span');
        upstream.textContent = 'upstream';
        upstream.style.cssText = 'border:1px solid rgba(125,211,167,.35);border-radius:999px;padding:1px 5px;font-size:9px;color:#7dd3a7;flex-shrink:0;';
        labelRow.appendChild(upstream);
      }
      if (node.type === 'condition_logic' && key === 'value' && modeValue(node.data, 'logicMode') === 'sender_match') {
        metaField.pickMode = 'contact';
        metaField.label = 'Sender To Match';
        metaField.placeholder = 'Search/pick contact, phone, or JID';
      }
      const fixedSelect = (key === 'eventType') || (Array.isArray(metaField.options) && metaField.options.length);
      const input = fixedSelect ? document.createElement('select') : (metaField.multiline ? document.createElement('textarea') : document.createElement('input'));
      if (key === 'eventType') {
        const objectGroup = FLOW_OBJECT_TRIGGER_TYPES.has(node.type) ? node.type.replace(/^trigger_/, '') : '';
        const selectedEventType = FLOW_OBJECT_TRIGGER_TYPES.has(node.type)
          ? normalizeObjectTriggerEventType(node.type, node.data?.[key])
          : (node.data?.[key] || 'trigger_incoming_message');
        appendFlowEventOptions(input, selectedEventType, objectGroup);
        input.value = selectedEventType;
      } else if (fixedSelect && metaField.options) {
        const blank = document.createElement('option');
        blank.value = '';
        blank.textContent = metaField.placeholder || 'Select value';
        input.appendChild(blank);
        metaField.options.forEach((item) => {
          const opt = document.createElement('option');
          opt.value = item;
          opt.textContent = item;
          input.appendChild(opt);
        });
        input.value = node.data?.[key] || metaField.defaultValue || '';
      } else {
        if (!metaField.multiline) {
          const supportsPicker = fieldSupportsVariablePicker(key, metaField);
          const suggestedType = automationInputTypeForField(key, metaField);
          input.type = supportsPicker && suggestedType === 'number' ? 'text' : suggestedType;
          if (input.type === 'number') input.step = 'any';
          if (Array.isArray(metaField.options) && metaField.options.length) {
            const listId = `automationOptions_${node.id}_${key}`.replace(/[^\w-]/g, '_');
            input.setAttribute('list', listId);
            input._automationDatalist = document.createElement('datalist');
            input._automationDatalist.id = listId;
            metaField.options.forEach((item) => {
              const opt = document.createElement('option');
              opt.value = item;
              input._automationDatalist.appendChild(opt);
            });
          }
        }
        input.placeholder = hasUpstreamValue && !hasDirectValue ? `Provided by upstream: ${key}` : metaField.placeholder;
        input.value = currentValue || '';
      }
      input.style.cssText = `width:100%;box-sizing:border-box;background:var(--bg-1);border:1px solid ${isMissing ? 'rgba(239,68,68,.7)' : 'var(--bg-4)'};border-radius:8px;padding:7px 9px;color:var(--text-1);font-size:11px;${metaField.multiline ? 'min-height:64px;resize:vertical;' : ''}`;
      attachAutomationInputExpansion(input, { label: metaField.label });
      const immediateRefreshKeys = ['eventType', 'logicMode', 'mediaKind', 'contentType', 'chatAction', 'presenceAction', 'groupAction', 'profileAction', 'aiProvider', 'mapType'];
      const deferredRefreshKeys = ['label', 'value', 'outputFields'];
      input.oninput = () => {
        node.data = node.data || {};
        node.data[key] = key === 'eventType' && FLOW_OBJECT_TRIGGER_TYPES.has(node.type)
          ? normalizeObjectTriggerEventType(node.type, input.value)
          : input.value;
        if (immediateRefreshKeys.includes(key)) {
          renderEditor();
          renderInspector(node);
        }
      };
      input.onchange = () => {
        input.oninput();
        if (deferredRefreshKeys.includes(key)) renderEditor();
      };
      input.onblur = () => {
        if (deferredRefreshKeys.includes(key)) renderEditor();
      };
      const inputRow = document.createElement('div');
      inputRow.style.cssText = 'display:flex;gap:6px;align-items:stretch;';
      inputRow.appendChild(input);
      appendAutomationPickButton(inputRow, input, key, metaField.pickMode);
      if (fieldSupportsVariablePicker(key, metaField)) {
        appendAutomationVariableButton(inputRow, input, upstreamVariableTokens);
      }
      fieldWrap.append(labelRow, inputRow);
      if (input._automationDatalist) fieldWrap.appendChild(input._automationDatalist);
      if (metaField.help || (hasUpstreamValue && !hasDirectValue)) {
        const help = document.createElement('div');
        help.textContent = metaField.help || `This can be filled automatically from upstream ${key}.`;
        help.style.cssText = 'font-size:9.5px;color:var(--text-3,#8696a0);margin-top:3px;line-height:1.35;';
        fieldWrap.appendChild(help);
      }
      configGrid.appendChild(fieldWrap);
    });

    const fieldsInfo = document.createElement('div');
    fieldsInfo.style.cssText = 'display:flex;flex-direction:column;gap:8px;';
    const inputFields = getNodeFields(node.type, node.data).inputs || [];
    const outputFields = getNodeFields(node.type, node.data).outputs || [];
    [
      { title: 'Scoped Variables', groups: scopedVariableGroups },
      { title: 'Inputs', items: inputFields },
      { title: 'Outputs', items: outputFields },
    ].forEach((section) => {
      const box = document.createElement('div');
      box.style.cssText = 'border:1px solid var(--bg-3);border-radius:8px;background:var(--bg-1);padding:8px;min-width:0;';
      box.innerHTML = `<div style="font-size:11px;font-weight:700;color:var(--text-1);margin-bottom:7px;">${section.title}</div>`;
      if (section.title === 'Scoped Variables') {
        const groups = Array.isArray(section.groups) ? section.groups : [];
        if (!groups.length) {
          const empty = document.createElement('span');
          empty.textContent = 'none';
          empty.style.cssText = 'border:1px solid var(--bg-4);border-radius:999px;padding:3px 7px;font-size:10px;color:var(--text-2);';
          box.appendChild(empty);
        } else {
          const groupWrap = document.createElement('div');
          groupWrap.style.cssText = 'display:flex;flex-direction:column;gap:8px;';
          groups.forEach((group) => {
            const groupBox = document.createElement('div');
            groupBox.style.cssText = 'min-width:0;';
            const groupTitle = document.createElement('div');
            groupTitle.textContent = group.nodeId;
            groupTitle.title = group.label && group.label !== group.nodeId ? group.label : group.nodeId;
            groupTitle.style.cssText = 'font-size:10px;font-weight:700;color:var(--text-1);margin-bottom:5px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;';
            const chips = document.createElement('div');
            chips.style.cssText = 'display:flex;gap:5px;flex-wrap:wrap;';
            group.fields.forEach((item) => {
              const chip = document.createElement('span');
              chip.textContent = item.field;
              chip.title = item.token;
              chip.style.cssText = 'border:1px solid var(--bg-4);border-radius:999px;padding:3px 7px;font-size:10px;color:var(--text-2);cursor:pointer;';
              chip.onclick = () => {
                copyText(item.token);
                showToast(`Copied ${item.token}`);
              };
              chips.appendChild(chip);
            });
            groupBox.append(groupTitle, chips);
            groupWrap.appendChild(groupBox);
          });
          box.appendChild(groupWrap);
        }
        fieldsInfo.appendChild(box);
        return;
      }
      const chips = document.createElement('div');
      chips.style.cssText = 'display:flex;gap:5px;flex-wrap:wrap;';
      (section.items.length ? section.items : ['none']).forEach((field) => {
        const chip = document.createElement('span');
        const token = field;
        chip.textContent = token;
        chip.title = token;
        chip.style.cssText = `border:1px solid var(--bg-4);border-radius:999px;padding:3px 7px;font-size:10px;color:var(--text-2);${field !== 'none' ? 'cursor:pointer;' : ''}`;
        if (field !== 'none') chip.onclick = () => {
          copyText(token);
          showToast(`Copied ${token}`);
        };
        chips.appendChild(chip);
      });
      box.appendChild(chips);
      fieldsInfo.appendChild(box);
    });
    const fieldsWrap = document.createElement('div');
    fieldsWrap.style.cssText = 'border-top:1px solid var(--bg-3);padding:8px;';
    fieldsWrap.appendChild(fieldsInfo);
    configCard.appendChild(fieldsWrap);

    const footer = document.createElement('div');
    footer.style.cssText = 'z-index:3;margin-top:2px;padding:9px;border:1px solid var(--bg-3);border-radius:9px;background:rgba(17,27,33,.98);display:flex;align-items:center;justify-content:space-between;gap:10px;box-shadow:0 -10px 24px rgba(0,0,0,.28);flex-shrink:0;';
    const footerStatus = document.createElement('div');
    footerStatus.style.cssText = `font-size:10.5px;line-height:1.35;min-width:0;color:${missingFields.length ? '#fecaca' : '#9bd7b5'};`;
    footerStatus.textContent = missingFields.length ? `Fix: ${missingFields.map(titleCase).join(', ')}` : 'Ready to save.';
    const footerActions = document.createElement('div');
    footerActions.style.cssText = 'display:flex;align-items:center;justify-content:flex-end;gap:7px;flex-shrink:0;';
    const removeBtn = document.createElement('button');
    removeBtn.type = 'button';
    removeBtn.innerHTML = '<i class="bi bi-trash"></i>';
    removeBtn.title = 'Delete node';
    removeBtn.setAttribute('aria-label', 'Delete node');
    removeBtn.style.cssText = 'width:34px;height:32px;background:rgba(239,68,68,.08);border:1px solid rgba(239,68,68,.55);color:#f87171;border-radius:8px;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;';
    removeBtn.onclick = () => {
      deleteSelectedFlowNodes(flow, [node.id]);
    };
    const saveNodeBtn = document.createElement('button');
    saveNodeBtn.type = 'button';
    saveNodeBtn.className = 'btn-primary-sm';
    saveNodeBtn.innerHTML = '<i class="bi bi-check2"></i><span>Save</span>';
    saveNodeBtn.style.display = 'inline-flex';
    saveNodeBtn.style.alignItems = 'center';
    saveNodeBtn.style.gap = '6px';
    saveNodeBtn.onclick = async () => {
      const errors = getNodeSettingErrors(flow, node);
      if (errors.length) {
        showFlowValidationErrors(errors, 'Node settings incomplete');
        renderInspector();
        return;
      }
      const result = await persistFlow(flow, !!flow.enabled, 'Node settings saved');
      if (result?.success) closeBlockPopup();
    };
    footerActions.append(removeBtn, saveNodeBtn);
    footer.append(footerStatus, footerActions);
    panel.appendChild(footer);
    inspector.appendChild(panel);
  }

  function deleteFlowNode(flow, node) {
    deleteSelectedFlowNodes(flow, [node?.id]);
  }

  function duplicateFlowNode(flow, node) {
    const clone = JSON.parse(JSON.stringify(node));
    clone.id = uniqueNodeId(flow, `${node.id || node.type}_copy`, node.id);
    clone.x = Number(node.x || 0) + 36;
    clone.y = Number(node.y || 0) + 36;
    clone.data = { ...(clone.data || {}), label: `${clone.data?.label || node.type} copy` };
    flow.definition.nodes.push(clone);
    selectedNodeId = clone.id;
    selectedBlockTab = 'settings';
    renderEditor();
    openBlockPopup();
  }

  function openBlockContextMenu(flow, node, event) {
    event.preventDefault();
    event.stopPropagation();
    const multiCount = selectedNodeIds.size;
    const items = [];
    if (multiCount > 1) {
      items.push({ label: `${multiCount} blocks selected`, icon: 'bi-check2-square', onClick: () => {} });
      items.push({ separator: true });
      items.push({ label: 'Align Left', icon: 'bi-align-start', onClick: () => alignSelectedFlowNodes(flow, 'left') });
      items.push({ label: 'Align Center', icon: 'bi-align-center', onClick: () => alignSelectedFlowNodes(flow, 'center') });
      items.push({ label: 'Align Right', icon: 'bi-align-end', onClick: () => alignSelectedFlowNodes(flow, 'right') });
      items.push({ label: 'Align Top', icon: 'bi-chevron-bar-up', onClick: () => alignSelectedFlowNodes(flow, 'top') });
      items.push({ label: 'Align Middle', icon: 'bi-distribute-vertical', onClick: () => alignSelectedFlowNodes(flow, 'middle') });
      items.push({ label: 'Align Bottom', icon: 'bi-chevron-bar-down', onClick: () => alignSelectedFlowNodes(flow, 'bottom') });
      if (multiCount > 2) {
        items.push({ label: 'Space Horizontally', icon: 'bi-distribute-horizontal', onClick: () => distributeSelectedFlowNodes(flow, 'x') });
        items.push({ label: 'Space Vertically', icon: 'bi-distribute-vertical', onClick: () => distributeSelectedFlowNodes(flow, 'y') });
      }
      items.push({ separator: true });
      items.push({
        label: `Move selection together`,
        icon: 'bi-arrows-move',
        onClick: () => {},
      });
      items.push({
        label: `Delete ${multiCount} blocks`,
        icon: 'bi-trash',
        danger: true,
        onClick: () => {
          deleteSelectedFlowNodes(flow, selectedNodeIds);
        },
      });
    } else {
      const isConditionNode = String(node.type || '').startsWith('condition_');
      items.push({ label: 'Edit', icon: 'bi-pencil', onClick: () => { selectedNodeId = node.id; selectedBlockTab = 'settings'; renderInspector(); openBlockPopup('settings'); } });
      if (isConditionNode) {
        if (connectFromId === node.id) {
          items.push({ label: 'Cancel Link', icon: 'bi-x-lg', onClick: () => { selectedNodeId = node.id; connectFromId = null; connectFromBranch = ''; reconnectEdge = null; renderEditor(); } });
        } else {
          items.push({ label: 'Connect True From', icon: 'bi-check2-circle', onClick: () => { selectedNodeId = node.id; connectFromId = node.id; connectFromBranch = 'true'; reconnectEdge = null; renderEditor(); } });
          items.push({ label: 'Connect False From', icon: 'bi-x-circle', onClick: () => { selectedNodeId = node.id; connectFromId = node.id; connectFromBranch = 'false'; reconnectEdge = null; renderEditor(); } });
        }
      } else {
        items.push({ label: connectFromId === node.id ? 'Cancel Link' : 'Connect From', icon: 'bi-diagram-3', onClick: () => { selectedNodeId = node.id; const cancelling = connectFromId === node.id; connectFromId = cancelling ? null : node.id; connectFromBranch = ''; reconnectEdge = null; renderEditor(); } });
      }
      items.push({ label: 'Clear Links', icon: 'bi-x-lg', onClick: () => { flow.definition.edges = flow.definition.edges.filter((edge) => edge.from !== node.id && edge.to !== node.id); connectFromId = null; connectFromBranch = ''; reconnectEdge = null; renderEditor(); } });
      items.push({ separator: true });
      items.push({ label: 'Duplicate', icon: 'bi-files', onClick: () => duplicateFlowNode(flow, node) });
      items.push({ label: 'Delete', icon: 'bi-trash', danger: true, onClick: () => deleteFlowNode(flow, node) });
    }
    openAutomationContextMenu(items, event.clientX, event.clientY);
  }

  function flowEdgeBranchForSource(sourceNode, edge = {}) {
    if (!String(sourceNode?.type || '').startsWith('condition_')) return '';
    return normalizeFlowEdgeBranch(edge) || 'true';
  }

  function flowNodeOutputAnchorY(node, edgeOrBranch = null) {
    const branch = typeof edgeOrBranch === 'string' ? edgeOrBranch : flowEdgeBranchForSource(node, edgeOrBranch || {});
    if (String(node?.type || '').startsWith('condition_')) {
      if (branch === 'false') return (node.y || 0) + 78;
      if (branch === 'always') return (node.y || 0) + 60;
      return (node.y || 0) + 42;
    }
    return (node.y || 0) + 46;
  }

  function renderCanvas() {
    const flow = getActiveFlow();
    canvas.querySelectorAll('.flow-node,.flow-edge-hotspot').forEach((el) => el.remove());
    edgesSvg.innerHTML = '';
    updateCanvasSize(flow);
    if (!flow) {
      const empty = document.createElement('div');
      empty.className = 'flow-node';
      empty.style.cssText = 'position:absolute;left:40px;top:40px;color:var(--text-2);font-size:12px;';
      empty.textContent = 'Create or select a flow to start building.';
      canvas.appendChild(empty);
      return;
    }
    const graphState = buildFlowExecutionState(flow.definition);
    const stoppedDescendants = new Set(
      [...graphState.rawReachable].filter((nodeId) => !graphState.executableReachable.has(nodeId))
    );
    const defs = document.createElementNS('http://www.w3.org/2000/svg', 'defs');
    const markerColors = {
      default: '#7dd3a7',
      true: '#a3e635',
      false: '#fb923c',
      always: '#38bdf8',
      selected: '#00f0b5',
    };
    Object.entries(markerColors).forEach(([name, color]) => {
      const marker = document.createElementNS('http://www.w3.org/2000/svg', 'marker');
      marker.setAttribute('id', `flowArrowHead-${name}`);
      marker.setAttribute('markerWidth', '10');
      marker.setAttribute('markerHeight', '10');
      marker.setAttribute('refX', '8');
      marker.setAttribute('refY', '5');
      marker.setAttribute('orient', 'auto');
      const arrowPath = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      arrowPath.setAttribute('d', 'M 0 0 L 10 5 L 0 10 z');
      arrowPath.setAttribute('fill', color);
      marker.appendChild(arrowPath);
      defs.appendChild(marker);
    });
    edgesSvg.appendChild(defs);
    (flow.definition.edges || []).forEach((edge) => {
      const from = flow.definition.nodes.find((item) => item.id === edge.from);
      const to = flow.definition.nodes.find((item) => item.id === edge.to);
      if (!from || !to) return;
      const x1 = (from.x || 0) + 180;
      const y1 = flowNodeOutputAnchorY(from, edge);
      const x2 = (to.x || 0);
      const y2 = (to.y || 0) + 46;
      const dx = Math.max(70, Math.abs(x2 - x1) * 0.45);
      const fromIsTrigger = String(from.type || '').startsWith('trigger_');
      const fromIsCondition = String(from.type || '').startsWith('condition_');
      const branch = fromIsCondition ? (normalizeFlowEdgeBranch(edge) || 'true') : '';
      const branchStroke = branch === 'false' ? '#fb923c' : branch === 'always' ? '#38bdf8' : branch === 'true' ? '#a3e635' : '#7dd3a7';
      const connectBranchMatches = !connectFromBranch || !fromIsCondition || (branch || 'true') === connectFromBranch;
      const stroke = connectFromId === edge.from && connectBranchMatches ? '#00f0b5' : branchStroke;
      const markerName = stroke === '#00f0b5' ? 'selected' : branch === 'false' ? 'false' : branch === 'always' ? 'always' : branch === 'true' ? 'true' : 'default';
      const dormantEdge = stoppedDescendants.has(edge.from) || stoppedDescendants.has(edge.to);

      const pathD = `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`;
      // Invisible wider hit path for easier clicking
      const hitPath = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      hitPath.setAttribute('d', pathD);
      hitPath.setAttribute('fill', 'none');
      hitPath.setAttribute('stroke', 'transparent');
      hitPath.setAttribute('stroke-width', '14');
      hitPath.setAttribute('pointer-events', 'stroke');
      hitPath.setAttribute('cursor', 'pointer');
      hitPath.onclick = (e) => {
        e.stopPropagation();
        openEdgeSettings(edge);
      };
      hitPath.addEventListener('contextmenu', (e) => openEdgeContextMenu(flow, edge, e));
      edgesSvg.appendChild(hitPath);
      const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      path.setAttribute('d', pathD);
      path.setAttribute('fill', 'none');
      path.setAttribute('stroke', stroke);
      path.setAttribute('stroke-width', '3');
      path.setAttribute('stroke-linecap', 'round');
      path.setAttribute('marker-end', `url(#flowArrowHead-${markerName})`);
      path.setAttribute('opacity', dormantEdge ? '0.22' : '0.95');
      if (dormantEdge) path.setAttribute('stroke-dasharray', '5 6');
      path.setAttribute('pointer-events', 'none');
      edgesSvg.appendChild(path);

      const endGrip = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
      endGrip.setAttribute('cx', String(x2));
      endGrip.setAttribute('cy', String(y2));
      endGrip.setAttribute('r', '7');
      endGrip.setAttribute('fill', '#111b21');
      endGrip.setAttribute('stroke', stroke);
      endGrip.setAttribute('stroke-width', '2');
      endGrip.setAttribute('pointer-events', 'all');
      endGrip.setAttribute('cursor', 'grab');
      const endGripTitle = document.createElementNS('http://www.w3.org/2000/svg', 'title');
      endGripTitle.textContent = 'Drag this endpoint to reconnect the link';
      endGrip.appendChild(endGripTitle);
      endGrip.addEventListener('mousedown', (e) => {
        e.stopPropagation();
        e.preventDefault();
        selectedNodeId = edge.from;
        reconnectEdge = edge;
        connectFromId = edge.from;
        connectFromBranch = branch || '';
        const point = canvasPointFromEvent(e);
        linkDragState = {
          fromId: edge.from,
          branch: branch || '',
          x: point.x,
          y: point.y,
        };
        renderEditor();
      });
      edgesSvg.appendChild(endGrip);

      const badge = document.createElementNS('http://www.w3.org/2000/svg', 'g');
      badge.setAttribute('pointer-events', 'all');
      badge.setAttribute('cursor', 'pointer');
      const midX = (x1 + x2) / 2;
      const midY = (y1 + y2) / 2 - 14;
      const hasMaps = edge.fieldMap && edge.fieldMap.length > 0;
      const hasOnceGate = !!String(edge.onceKey || edge.once?.key || '').trim();
      const stopAfter = isStoppedFlowEdge(edge);
      const branchLabel = branch === 'false' ? 'F' : branch === 'always' ? 'A' : branch === 'true' ? 'T' : '';
      const showBranchBadge = branchLabel && branchLabel !== 'T';
      const badgeLabel = stopAfter ? (branchLabel ? `stop ${branchLabel}` : 'stop')
        : hasOnceGate ? (hasMaps ? `1x ${edge.fieldMap.length}` : '1x')
        : hasMaps ? `* ${edge.fieldMap.length} map`
        : showBranchBadge ? branchLabel
        : '';
      const branchTitle = branch === 'false' ? 'false branch'
        : branch === 'always' ? 'always branch'
        : branch === 'true' ? 'true branch'
        : hasOnceGate ? `run once per key${hasMaps ? ` with ${edge.fieldMap.length} mapped field${edge.fieldMap.length === 1 ? '' : 's'}` : ''}`
        : hasMaps ? `${edge.fieldMap.length} mapped field${edge.fieldMap.length === 1 ? '' : 's'}`
        : fromIsTrigger ? 'event context link'
        : 'connection';
      const edgeTitleText = `${getFlowNodeTitle(from)} -> ${getFlowNodeTitle(to)} · ${stopAfter ? 'stop before target · ' : ''}${branchTitle}`;
      const hitTitle = document.createElementNS('http://www.w3.org/2000/svg', 'title');
      hitTitle.textContent = edgeTitleText;
      hitPath.appendChild(hitTitle);
      const badgeW = badgeLabel ? (showBranchBadge && !stopAfter ? 24 : Math.max(38, Math.min(76, badgeLabel.length * 6 + 18))) : 18;
      const branchFill = branch === 'false' ? '#3a1f12' : branch === 'always' ? '#10232a' : branch === 'true' ? '#1f2c12' : '#1a2634';
      const branchText = branch === 'false' ? '#fdba74' : branch === 'always' ? '#bae6fd' : branch === 'true' ? '#d9f99d' : '#d1d7db';
      const badgeFill = stopAfter ? '#3b1620' : hasOnceGate ? '#2a2038' : (showBranchBadge ? branchFill : hasMaps ? '#003d2e' : (fromIsTrigger ? '#10232a' : '#111b21'));
      const badgeStroke = stopAfter ? '#f87171' : hasOnceGate ? '#a78bfa' : (showBranchBadge ? branchStroke : hasMaps ? '#00a884' : (fromIsTrigger ? '#38bdf8' : stroke));
      const badgeTextColor = stopAfter ? '#fca5a5' : hasOnceGate ? '#ddd6fe' : (showBranchBadge ? branchText : hasMaps ? '#00d4a0' : (fromIsTrigger ? '#bae6fd' : '#d1d7db'));
      const rect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
      rect.setAttribute('x', String(midX - badgeW / 2));
      rect.setAttribute('y', String(midY - 9));
      rect.setAttribute('width', String(badgeW));
      rect.setAttribute('height', '18');
      rect.setAttribute('rx', '9');
      rect.setAttribute('fill', badgeFill);
      rect.setAttribute('stroke', badgeStroke);
      rect.setAttribute('stroke-width', '1.5');
      const text = document.createElementNS('http://www.w3.org/2000/svg', 'text');
      text.setAttribute('x', String(midX));
      text.setAttribute('y', String(midY + 5));
      text.setAttribute('fill', badgeTextColor);
      text.setAttribute('font-size', '9');
      text.setAttribute('font-weight', hasMaps || hasOnceGate || stopAfter ? '700' : '400');
      text.setAttribute('text-anchor', 'middle');
      text.textContent = badgeLabel;
      const badgeTitle = document.createElementNS('http://www.w3.org/2000/svg', 'title');
      badgeTitle.textContent = edgeTitleText;
      badge.appendChild(badgeTitle);
      badge.appendChild(rect);
      badge.appendChild(text);
      const openThisEdge = (e) => {
        e.stopPropagation();
        openEdgeSettings(edge);
      };
      const openThisEdgeMenu = (e) => openEdgeContextMenu(flow, edge, e);
      // Click badge -> open connection settings for this edge.
      badge.addEventListener('click', openThisEdge);
      badge.addEventListener('contextmenu', openThisEdgeMenu);
      rect.addEventListener('click', openThisEdge);
      rect.addEventListener('contextmenu', openThisEdgeMenu);
      text.addEventListener('click', openThisEdge);
      text.addEventListener('contextmenu', openThisEdgeMenu);
      // Hover highlight
      badge.onmouseenter = () => rect.setAttribute('fill', stopAfter ? '#581c2b' : hasOnceGate ? '#3b2f58' : (showBranchBadge ? '#263040' : hasMaps ? '#005c45' : '#263040'));
      badge.onmouseleave = () => rect.setAttribute('fill', badgeFill);
      edgesSvg.appendChild(badge);
      const hotspot = document.createElement('button');
      hotspot.type = 'button';
      hotspot.className = 'flow-edge-hotspot';
      hotspot.setAttribute('aria-label', `Open connection settings: ${edgeTitleText}`);
      hotspot.title = edgeTitleText;
      hotspot.style.cssText = `position:absolute;left:${midX - badgeW / 2}px;top:${midY - 9}px;width:${badgeW}px;height:18px;z-index:4;background:transparent;border:0;padding:0;cursor:pointer;`;
      hotspot.onclick = openThisEdge;
      hotspot.oncontextmenu = openThisEdgeMenu;
      canvas.appendChild(hotspot);
    });
    if (linkDragState) {
      const from = flow.definition.nodes.find((item) => item.id === linkDragState.fromId);
      if (from) {
        const ghostBranch = String(from.type || '').startsWith('condition_') ? (linkDragState.branch || 'true') : '';
        const ghostStroke = ghostBranch === 'false' ? '#fb923c' : ghostBranch === 'always' ? '#38bdf8' : ghostBranch === 'true' ? '#a3e635' : '#00a884';
        const x1 = (from.x || 0) + 180;
        const y1 = flowNodeOutputAnchorY(from, linkDragState.branch || '');
        const x2 = linkDragState.x;
        const y2 = linkDragState.y;
        const dx = Math.max(70, Math.abs(x2 - x1) * 0.45);
        const ghost = document.createElementNS('http://www.w3.org/2000/svg', 'path');
        ghost.setAttribute('d', `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`);
        ghost.setAttribute('fill', 'none');
        ghost.setAttribute('stroke', ghostStroke);
        ghost.setAttribute('stroke-width', '3');
        ghost.setAttribute('stroke-linecap', 'round');
        ghost.setAttribute('stroke-dasharray', '7 6');
        ghost.setAttribute('opacity', '0.9');
        edgesSvg.appendChild(ghost);
      }
    }
    (flow.definition.nodes || []).forEach((node) => {
      const meta = FLOW_NODE_TYPES.find((item) => item.type === node.type);
      const el = document.createElement('div');
      el.className = 'flow-node';
      el.dataset.nodeId = String(node.id || '');
      const isSelected = selectedNodeId === node.id;
      const isMultiSelected = selectedNodeIds.has(node.id);
      const isStoppedDescendant = stoppedDescendants.has(node.id);
      const nodeBorder = isSelected ? '#00a884' : isMultiSelected ? '#38bdf8' : (meta?.color || '#64748b');
      const nodeShadow = isMultiSelected && !isSelected ? '0 0 0 2px rgba(56,189,248,0.35), 0 10px 30px rgba(0,0,0,.22)' : '0 10px 30px rgba(0,0,0,.22)';
      el.style.cssText = `position:absolute;left:${node.x || 0}px;top:${node.y || 0}px;width:180px;border:2px solid ${nodeBorder};background:var(--bg-2);border-radius:14px;box-shadow:${nodeShadow};cursor:grab;user-select:none;${isStoppedDescendant ? 'opacity:.42;filter:grayscale(.28) blur(.6px);' : ''}`;
      const isConditionNode = String(node.type || '').startsWith('condition_');
      const outputHandlesHtml = isConditionNode
        ? `<span class="flow-out-handle" data-branch="true" title="True output" style="position:absolute;right:-9px;top:34%;transform:translateY(-50%);width:16px;height:16px;border-radius:999px;background:#84cc16;border:2px solid #111b21;cursor:crosshair;display:inline-flex;align-items:center;justify-content:center;color:#10200b;font-size:8px;font-weight:900;">T</span><span class="flow-out-handle" data-branch="false" title="False output" style="position:absolute;right:-9px;top:66%;transform:translateY(-50%);width:16px;height:16px;border-radius:999px;background:#fb923c;border:2px solid #111b21;cursor:crosshair;display:inline-flex;align-items:center;justify-content:center;color:#2a1204;font-size:8px;font-weight:900;">F</span>`
        : '<span class="flow-out-handle" title="Output" style="position:absolute;right:-8px;top:50%;transform:translateY(-50%);width:14px;height:14px;border-radius:999px;background:#7dd3a7;border:2px solid #111b21;cursor:crosshair;"></span>';
      const detailText = getFlowNodeTypeDetail(node);
      const nodeValueText = node.data?.value || (FLOW_OBJECT_TRIGGER_TYPES.has(node.type) ? detailText : '');
      el.innerHTML = `<div style="padding:8px 12px;border-bottom:1px solid var(--bg-3);background:${meta?.color || '#64748b'};color:#fff;border-radius:12px 12px 0 0;position:relative;"><div style="font-size:11px;font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc(node.data?.label || meta?.label || node.type)}</div><div style="display:flex;align-items:center;gap:5px;margin-top:3px;min-width:0;"><span title="${esc(node.id || '')}" style="font-family:ui-monospace,Consolas,monospace;font-size:9px;opacity:.92;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0;">{${esc(node.id || '')}}</span><span class="flow-node-id-copy" title="Copy node ID" style="width:16px;height:16px;border-radius:5px;background:rgba(0,0,0,.18);display:inline-flex;align-items:center;justify-content:center;flex-shrink:0;cursor:pointer;"><i class="bi bi-copy" style="font-size:9px;"></i></span></div>${outputHandlesHtml}<span class="flow-in-handle" style="position:absolute;left:-8px;top:50%;transform:translateY(-50%);width:14px;height:14px;border-radius:999px;background:#38bdf8;border:2px solid #111b21;cursor:crosshair;"></span></div><div style="padding:10px 12px;font-size:11px;color:var(--text-2);min-height:62px;"><div>${esc(node.type)}</div><div style="margin-top:6px;color:var(--text-1);white-space:pre-wrap;word-break:break-word;">${esc(nodeValueText || 'No value')}</div><div style="display:flex;justify-content:space-between;margin-top:10px;font-size:10px;color:#9fb0b9;"><span>in</span><span>${isConditionNode ? 'true / false' : 'out'}</span></div></div>`;
      el.oncontextmenu = (e) => openBlockContextMenu(flow, node, e);
      const outHandles = [...el.querySelectorAll('.flow-out-handle')];
      const inHandle = el.querySelector('.flow-in-handle');
      const idCopy = el.querySelector('.flow-node-id-copy');
      if (idCopy) {
        idCopy.onmousedown = (e) => { e.stopPropagation(); e.preventDefault(); };
        idCopy.onclick = (e) => {
          e.stopPropagation();
          copyText(`{${node.id}}`);
        };
      }
      outHandles.forEach((outHandle) => {
        outHandle.onmousedown = (e) => {
        e.stopPropagation();
        e.preventDefault();
        selectedNodeId = node.id;
        const point = canvasPointFromEvent(e);
        linkDragState = {
          fromId: node.id,
          branch: outHandle.dataset.branch || '',
          x: point.x,
          y: point.y,
        };
        renderEditor();
        };
      });
      inHandle.onmouseup = (e) => {
        e.stopPropagation();
        if (!linkDragState || linkDragState.fromId === node.id) return;
        const fromId = linkDragState.fromId;
        const fromBranch = linkDragState.branch || '';
        const toId = node.id;
        connectFromId = null;
        connectFromBranch = '';
        linkDragState = null;
        const sourceNode = flow.definition.nodes.find((item) => item.id === fromId);
        const sourceIsCondition = String(sourceNode?.type || '').startsWith('condition_');
        const nextBranch = sourceIsCondition ? (fromBranch || 'true') : '';
        const edgeBeingReconnected = reconnectEdge && (flow.definition.edges || []).includes(reconnectEdge) ? reconnectEdge : null;
        reconnectEdge = null;
        const exists = flow.definition.edges.some((edge) => edge !== edgeBeingReconnected && edge.from === fromId && edge.to === toId && (!sourceIsCondition || (normalizeFlowEdgeBranch(edge) || 'true') === nextBranch));
        if (edgeBeingReconnected && !exists) {
          edgeBeingReconnected.to = toId;
          if (sourceIsCondition) edgeBeingReconnected.when = nextBranch;
          else delete edgeBeingReconnected.when;
          renderEditor();
        } else if (!exists) {
          const newEdge = { from: fromId, to: toId, fieldMap: [] };
          if (sourceIsCondition) newEdge.when = nextBranch;
          flow.definition.edges.push(newEdge);
          renderEditor();
        } else {
          renderEditor();
        }
      };
      el.onmousedown = (e) => {
        if (e.button !== 0) return;
        if (e.target.closest('.flow-out-handle') || e.target.closest('.flow-in-handle')) return;
        e.stopPropagation(); // prevent canvasWrap box-select from starting
        if (e.ctrlKey) {
          // Ctrl+click: toggle this node in multi-select
          if (selectedNodeIds.has(node.id)) selectedNodeIds.delete(node.id);
          else selectedNodeIds.add(node.id);
          selectedNodeId = node.id;
          suppressNodeClickUntil = Date.now() + 250;
          renderCanvas();
          return;
        }
        // If clicking a node not in the current multi-selection → single-select it
        if (!selectedNodeIds.has(node.id)) {
          selectedNodeIds.clear();
          selectedNodeId = node.id;
        } else {
          selectedNodeId = node.id;
        }
        // Multi-node drag: if >1 selected, move all of them together
        if (selectedNodeIds.size > 1) {
          multiDragState = {
            startMouseX: e.clientX,
            startMouseY: e.clientY,
            moved: false,
            before: captureFlowHistory(flow),
            nodes: [...selectedNodeIds].map((id) => {
              const n = flow.definition.nodes.find((x) => x.id === id);
              return n ? { node: n, ox: n.x || 0, oy: n.y || 0 } : null;
            }).filter(Boolean),
          };
        } else {
          const point = canvasPointFromEvent(e);
          dragState = {
            node,
            dx: point.x - (node.x || 0),
            dy: point.y - (node.y || 0),
            ox: node.x || 0,
            oy: node.y || 0,
            moved: false,
            before: captureFlowHistory(flow),
          };
        }
      };
      el.onclick = (e) => {
        if (Date.now() < suppressNodeClickUntil) {
          e.stopPropagation();
          return;
        }
        if (connectFromId && connectFromId !== node.id) {
          const sourceNode = flow.definition.nodes.find((item) => item.id === connectFromId);
          const sourceIsCondition = String(sourceNode?.type || '').startsWith('condition_');
          const nextBranch = sourceIsCondition ? (connectFromBranch || 'true') : '';
          const edgeBeingReconnected = reconnectEdge && (flow.definition.edges || []).includes(reconnectEdge) ? reconnectEdge : null;
          const exists = flow.definition.edges.some((edge) => edge !== edgeBeingReconnected && edge.from === connectFromId && edge.to === node.id && (!sourceIsCondition || (normalizeFlowEdgeBranch(edge) || 'true') === nextBranch));
          let newEdge = null;
          if (edgeBeingReconnected && !exists) {
            edgeBeingReconnected.to = node.id;
            if (sourceIsCondition) edgeBeingReconnected.when = nextBranch;
            else delete edgeBeingReconnected.when;
          } else if (!exists) {
            newEdge = { from: connectFromId, to: node.id, fieldMap: [] };
            if (sourceIsCondition) newEdge.when = nextBranch;
            flow.definition.edges.push(newEdge);
          }
          connectFromId = null;
          connectFromBranch = '';
          reconnectEdge = null;
          renderEditor();
          return;
        }
        selectedNodeId = node.id;
        selectedBlockTab = 'settings';
        renderInspector();
        openBlockPopup();
      };
      canvas.appendChild(el);
    });
  }

  function renderEditor() {
    const flow = getActiveFlow();
    syncHistoryFlow(flow);
    nameInput.value = flow?.name || '';
    connectBtn.textContent = connectFromId
      ? connectFromBranch === 'false' ? 'Pick False Target' : connectFromBranch === 'true' ? 'Pick True Target' : 'Pick Target'
      : 'Connect';
    updateUndoRedoButtons();
    renderFlowList();
    renderCanvas();
    renderInspector();
  }

  async function loadFlows() {
    const sessionId = String(state.activeSessionId || '').trim();
    const endpoint = sessionId
      ? `/api/automation/flows?sessionId=${encodeURIComponent(sessionId)}`
      : '/api/automation/flows';
    const r = await apiFetch(endpoint);
    const d = await r.json();
    flows = (d.data || [])
      .filter((flow) => !sessionId || String(flow.session_id || flow.sessionId || '') === sessionId)
      .map((flow) => ({ ...flow, definition: normalizeDefinition(flow.definition) }));
    if (requestedFlowId) {
      const requestedFlow = flows.find((flow) => String(flow.id) === String(requestedFlowId));
      if (requestedFlow) activeFlowId = requestedFlow.id;
      requestedFlowId = '';
    }
    if (!activeFlowId && flows[0]) activeFlowId = flows[0].id;
    if (activeFlowId && !flows.find((flow) => String(flow.id) === String(activeFlowId))) activeFlowId = flows[0]?.id || null;
    syncAutomationFlowUrl();
    renderEditor();
  }

  function normalizeFlowExportPayload(input) {
    if (Array.isArray(input?.flows)) return { version: 1, flows: input.flows };
    if (Array.isArray(input)) return { version: 1, flows: input };
    if (input?.definition || input?.nodes || input?.edges) {
      return {
        version: 1,
        flows: [{
          sourceSessionId: input.sourceSessionId || input.source_session_id || input.sessionId || input.session_id || state.activeSessionId || '',
          name: input.name || 'Imported flow',
          enabled: !!input.enabled,
          definition: input.definition || input,
        }],
      };
    }
    return { version: 1, flows: [] };
  }

  function exportFlowJson(exportFlows, nameHint = 'all') {
    const rows = (Array.isArray(exportFlows) ? exportFlows : [exportFlows]).filter(Boolean);
    if (!rows.length) return showToast('No flows to export');
    const data = {
      version: 1,
      exportedAt: new Date().toISOString(),
      flows: rows.map((flow) => ({
        sourceSessionId: flow.sourceSessionId || flow.source_session_id || flow.session_id || flow.sessionId || state.activeSessionId || '',
        name: flow.name || 'Untitled flow',
        enabled: !!flow.enabled,
        definition: normalizeDefinition(flow.definition),
      })),
    };
    const safeName = String(nameHint || 'flow').replace(/[^a-z0-9._-]+/gi, '-').replace(/^-+|-+$/g, '') || 'flow';
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `automation-flow-${safeName}-${Date.now()}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  newFlowBtn.onclick = () => {
    if (!state.activeSessionId) return showToast('Connect a session first');
    openSimpleFormOverlay({
      title: 'New automation flow',
      submitLabel: 'Create',
      zIndex: 9400,
      fields: [{ name: 'name', label: 'Flow name', type: 'text', placeholder: 'e.g. Lead capture flow' }],
      onSubmit: async (values, ol) => {
        if (!values.name) return showToast('Name required');
        const r = await apiFetch('/api/automation/flows', { method: 'POST', body: JSON.stringify({ sessionId: state.activeSessionId, name: values.name, enabled: false, definition: blankDefinition() }) });
        const d = await r.json();
        if (!d.success) return showToast(d.message || 'Create failed');
        selectAutomationFlow(d.data.id);
        ol.remove();
        await loadFlows();
        showToast('Flow created');
      },
    });
  };

  importFlowBtn.onclick = () => {
    if (!state.activeSessionId) return showToast('Connect a session first');
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'application/json,.json';
    input.onchange = async () => {
      const file = input.files && input.files[0];
      if (!file) return;
      let parsed;
      try {
        parsed = JSON.parse(await file.text());
      } catch {
        return showToast('Flow import must be JSON');
      }
      const payload = normalizeFlowExportPayload(parsed);
      if (!payload.flows.length) return showToast('No flows found in import file');
      payload.flows = payload.flows.map((flow) => ({
        ...flow,
        sessionId: state.activeSessionId,
        sourceSessionId: flow.sourceSessionId || flow.source_session_id || flow.sessionId || flow.session_id || '',
        enabled: !!flow.enabled,
        definition: normalizeDefinition(flow.definition),
      }));
      const r = await apiFetch('/api/automation/import', {
        method: 'POST',
        body: JSON.stringify({ sessionId: state.activeSessionId, data: { version: payload.version || 1, flows: payload.flows, rules: [] } }),
      });
      const d = await r.json();
      if (!d.success) return showToast(d.message || 'Flow import failed');
      showToast(`Imported ${d.data?.flows || payload.flows.length} flows`);
      await loadFlows();
    };
    input.click();
  };

  nameInput.oninput = () => {
    const flow = getActiveFlow();
    if (!flow) return;
    flow.name = nameInput.value;
    renderFlowList();
  };

  saveBtn.onclick = async () => {
    const flow = getActiveFlow();
    if (!flow) return showToast('Select a flow first');
    await persistFlow(flow, !!flow.enabled, 'Flow saved');
  };
  undoBtn.onclick = () => { void undoFlowEdit(); };
  redoBtn.onclick = () => { void redoFlowEdit(); };
  layoutBtn.onclick = () => {
    const flow = getActiveFlow();
    if (!flow) return showToast('Select a flow first');
    if (!autoLayoutFlow(flow)) showToast('Flow layout already clean');
  };
  connectBtn.onclick = () => {
    if (!selectedNodeId) return showToast('Select a node first');
    const flow = getActiveFlow();
    const selectedNode = flow?.definition?.nodes?.find((node) => node.id === selectedNodeId);
    const cancelling = !!connectFromId;
    connectFromId = cancelling ? null : selectedNodeId;
    connectFromBranch = !cancelling && String(selectedNode?.type || '').startsWith('condition_') ? 'true' : '';
    reconnectEdge = null;
    renderEditor();
  };

  clearLinksBtn.onclick = () => {
    const flow = getActiveFlow();
    if (!flow) return;
    if (selectedNodeId) flow.definition.edges = flow.definition.edges.filter((edge) => edge.from !== selectedNodeId && edge.to !== selectedNodeId);
    else flow.definition.edges = [];
    connectFromId = null;
    connectFromBranch = '';
    reconnectEdge = null;
    renderEditor();
  };

  canvasWrap.onmousedown = (e) => {
    closeAutomationContextMenu();
    if (e.target.closest('button, input, select, textarea')) return;
    if (e.target.closest('.flow-node')) return;

    const startCanvasPan = (clearOnClick = false) => {
      e.preventDefault();
      panState = {
        startX: e.clientX,
        startY: e.clientY,
        scrollLeft: canvasWrap.scrollLeft,
        scrollTop: canvasWrap.scrollTop,
        moved: false,
        clearOnClick,
      };
      canvasWrap.style.cursor = 'grabbing';
    };
    const startBoxSelect = () => {
      e.preventDefault();
      const point = canvasPointFromEvent(e);
      const cx = point.x;
      const cy = point.y;
      if (!e.ctrlKey) {
        selectedNodeId = null;
        selectedNodeIds.clear();
        connectFromId = null;
        connectFromBranch = '';
      }
      boxSelectState = { startX: cx, startY: cy, x: cx, y: cy, w: 0, h: 0, additive: e.ctrlKey, armed: boxSelectArmed && !e.ctrlKey };
      renderEditor();
      selectionRect.style.display = 'block';
      selectionRect.style.left = cx + 'px';
      selectionRect.style.top = cy + 'px';
      selectionRect.style.width = '0px';
      selectionRect.style.height = '0px';
    };

    // Middle button still pans without changing selection.
    if (e.button === 1) {
      startCanvasPan(false);
      return;
    }
    if (e.button !== 0) return;
    if (boxSelectArmed || e.ctrlKey) {
      startBoxSelect();
      return;
    }
    // Plain empty-canvas drag pans; a click without movement clears selection.
    startCanvasPan(true);
  };

  const onMove = (e) => {
    if (panState) {
      const dx = e.clientX - panState.startX;
      const dy = e.clientY - panState.startY;
      if (Math.abs(dx) > 2 || Math.abs(dy) > 2) panState.moved = true;
      canvasWrap.scrollLeft = panState.scrollLeft - dx;
      canvasWrap.scrollTop = panState.scrollTop - dy;
      return;
    }
    if (linkDragState) {
      const point = canvasPointFromEvent(e);
      linkDragState.x = point.x;
      linkDragState.y = point.y;
      renderCanvas();
      return;
    }
    if (boxSelectState) {
      const point = canvasPointFromEvent(e);
      const cx = point.x;
      const cy = point.y;
      const rx = Math.min(boxSelectState.startX, cx);
      const ry = Math.min(boxSelectState.startY, cy);
      const rw = Math.abs(cx - boxSelectState.startX);
      const rh = Math.abs(cy - boxSelectState.startY);
      boxSelectState.x = rx; boxSelectState.y = ry;
      boxSelectState.w = rw; boxSelectState.h = rh;
      selectionRect.style.left = rx + 'px';
      selectionRect.style.top  = ry + 'px';
      selectionRect.style.width  = rw + 'px';
      selectionRect.style.height = rh + 'px';
      // Live-highlight nodes inside the box
      const flow = getActiveFlow();
      if (flow) {
        (flow.definition.nodes || []).forEach((node) => {
          const nx = node.x || 0, ny = node.y || 0;
          const inside = nx < rx + rw && nx + 180 > rx && ny < ry + rh && ny + 92 > ry;
          if (inside) selectedNodeIds.add(node.id);
          else if (!boxSelectState.additive) selectedNodeIds.delete(node.id);
        });
        renderCanvas();
      }
      return;
    }
    if (multiDragState) {
      const dx = e.clientX - multiDragState.startMouseX;
      const dy = e.clientY - multiDragState.startMouseY;
      if (Math.abs(dx) > 2 || Math.abs(dy) > 2) multiDragState.moved = true;
      multiDragState.nodes.forEach(({ node, ox, oy }) => {
        node.x = Math.max(FLOW_NODE_SAFE_X, ox + dx);
        node.y = Math.max(FLOW_NODE_SAFE_Y, oy + dy);
      });
      renderCanvas();
      return;
    }
    if (!dragState) return;
    const point = canvasPointFromEvent(e);
    const nextX = point.x - dragState.dx;
    const nextY = point.y - dragState.dy;
    dragState.node.x = Math.max(FLOW_NODE_SAFE_X, nextX);
    dragState.node.y = Math.max(FLOW_NODE_SAFE_Y, nextY);
    if (Math.abs(dragState.node.x - dragState.ox) > 2 || Math.abs(dragState.node.y - dragState.oy) > 2) dragState.moved = true;
    renderCanvas();
  };
  const onUp = () => {
    if (boxSelectState) {
      const disarmBoxSelect = boxSelectState.armed;
      selectionRect.style.display = 'none';
      boxSelectState = null;
      if (disarmBoxSelect) setBoxSelectArmed(false);
      renderCanvas();
    }
    const layoutFlow = getActiveFlow();
    const layoutBefore = multiDragState?.before || dragState?.before || '';
    const shouldSaveLayout = !!((multiDragState && multiDragState.moved) || (dragState && dragState.moved));
    multiDragState = null;
    dragState = null;
    if (shouldSaveLayout) {
      commitFlowHistory(layoutFlow, layoutBefore);
      suppressNodeClickUntil = Date.now() + 250;
      void persistFlowLayout(layoutFlow);
    }
    if (panState) {
      const shouldClearSelection = panState.clearOnClick && !panState.moved;
      panState = null;
      canvasWrap.style.cursor = boxSelectArmed ? 'crosshair' : 'grab';
      if (shouldClearSelection) {
        selectedNodeId = null;
        selectedNodeIds.clear();
        connectFromId = null;
        connectFromBranch = '';
        reconnectEdge = null;
        renderEditor();
      }
    }
    if (linkDragState) {
      linkDragState = null;
      reconnectEdge = null;
      renderCanvas();
    }
  };
  const onResize = () => applyLayout();
  const onDocClick = (e) => {
    if (!e.target.closest('.automation-context-menu')) closeAutomationContextMenu();
  };
  const onCanvasWheel = (e) => {
    if (!e.ctrlKey) return;
    e.preventDefault();
    const direction = e.deltaY > 0 ? -1 : 1;
    setCanvasZoom(canvasZoom + (direction * 0.1), e);
  };
  const onKeyDown = (e) => {
    const target = e.target;
    if (target?.closest?.('input, textarea, select, [contenteditable="true"]')) return;
    const key = String(e.key || '').toLowerCase();
    if ((key === 'delete' || key === 'backspace') && !e.ctrlKey && !e.altKey && !e.metaKey) {
      const flow = getActiveFlow();
      const ids = selectedNodeIds.size ? selectedNodeIds : (selectedNodeId ? [selectedNodeId] : []);
      if (flow && ids.length !== 0) {
        e.preventDefault();
        deleteSelectedFlowNodes(flow, ids);
      }
      return;
    }
    if (!e.ctrlKey || e.altKey || e.metaKey) return;
    if (canvasPointerInside && ['+', '=', '-', '_', '0'].includes(key)) {
      e.preventDefault();
      if (key === '0') setCanvasZoom(1);
      else if (key === '-' || key === '_') setCanvasZoom(canvasZoom - 0.1);
      else setCanvasZoom(canvasZoom + 0.1);
      return;
    }
    if (key === 'z' && !e.shiftKey) {
      e.preventDefault();
      void undoFlowEdit();
    } else if (key === 'y' || (key === 'z' && e.shiftKey)) {
      e.preventDefault();
      void redoFlowEdit();
    }
  };
  const onCanvasEnter = () => { canvasPointerInside = true; };
  const onCanvasLeave = () => { canvasPointerInside = false; };
  canvasWrap.addEventListener('mouseenter', onCanvasEnter);
  canvasWrap.addEventListener('mouseleave', onCanvasLeave);
  canvasWrap.addEventListener('wheel', onCanvasWheel, { passive: false });
  document.addEventListener('click', onDocClick);
  document.addEventListener('keydown', onKeyDown);
  window.addEventListener('mousemove', onMove);
  window.addEventListener('mouseup', onUp);
  window.addEventListener('resize', onResize);
  root.__flowBuilderCleanup = () => {
    window.removeEventListener('mousemove', onMove);
    window.removeEventListener('mouseup', onUp);
    window.removeEventListener('resize', onResize);
    document.removeEventListener('click', onDocClick);
    document.removeEventListener('keydown', onKeyDown);
    canvasWrap.removeEventListener('mouseenter', onCanvasEnter);
    canvasWrap.removeEventListener('mouseleave', onCanvasLeave);
    canvasWrap.removeEventListener('wheel', onCanvasWheel);
    closeAutomationContextMenu();
    closeBlockPopup();
    delete root.__flowBuilderCleanup;
  };
  applyLayout();

  loadFlows().catch((err) => {
    root.innerHTML = '<div style="padding:20px;color:#ef4444;">Error: ' + esc(err.message) + '</div>';
  });
}

window.mountAutomationFlowBuilder = mountAutomationFlowBuilder;
