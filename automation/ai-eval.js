#!/usr/bin/env node
const fs = require('fs');
const path = require('path');
require('dotenv').config({ path: path.join(process.cwd(), '.env'), quiet: true });

process.env.WHATSAPI_DISABLE_SESSION_AUTORESTORE = process.env.WHATSAPI_DISABLE_SESSION_AUTORESTORE || '1';
process.env.KEEP_AUTHENTICATED_SESSIONS_CONNECTED = process.env.KEEP_AUTHENTICATED_SESSIONS_CONNECTED || 'false';

const SessionRuntime = require('../api/whatsapp/runtime');
const Database = require('better-sqlite3');
const { closeCachedReadonlyDatabase } = require('../api/core/sqlite');

const professionalBotAiOutputFields = [
  'route',
  'type',
  'contextAction',
  'service',
  'reply',
  'missingCount=responseJson.missing.count',
  'missingFields=responseJson.missing.fields',
  'bloodGroup=responseJson.data.bloodGroup',
  'bloodLocation=responseJson.data.location',
  'requiredDate=responseJson.data.required_date',
  'facility=responseJson.data.facility',
].join('\n');

function professionalBotNewPrompt() {
  return [
    'JSON only: route,type,contextAction,service,data{bloodGroup,location,required_date,facility},missing{fields,count},reply.',
    'msg="""{text}"""; contextAction=new_topic; infer; never ask user to choose type/service/route.',
    'route=blood_search|ask_followup|organisation_service|general_reply|spam',
    'type=blood_request|donor_offer|event_request|job_posting|job_search|application_request|cv_submission|cv_suggestion|association_help|membership_help|helpdesk|general_question|spam|unknown',
    'Blood=input donor/blood/O+; output data.bloodGroup as full label only: O Positive/A Negative/AB Positive; need group,location,date. Complete=>blood_search,count=0 else ask missing only.',
    'Org=event/job/application/CV/association/membership/helpdesk=>organisation_service+service slug. General=>general_reply. Ads/abuse=>spam. Bangla/English ok.',
  ].join('\n');
}

function professionalBotFollowupPrompt() {
  return [
    'JSON only: route,type,contextAction,service,data{bloodGroup,location,required_date,facility},missing{fields,count},reply.',
    'msg="""{text}"""; pending={pendingType}|{pendingData}|{pendingMissing}|"""{pendingText}"""',
    'If msg fills/corrects pending=>contextAction=use_pending and merge data; standalone new intent=>new_topic. Never ask type/service/route.',
    'route=blood_search|ask_followup|organisation_service|general_reply|spam',
    'type=blood_request|donor_offer|event_request|job_posting|job_search|application_request|cv_submission|cv_suggestion|association_help|membership_help|helpdesk|general_question|spam|unknown',
    'Blood=input donor/blood/O+; output data.bloodGroup as full label only: O Positive/A Negative/AB Positive; need group,location,date. Complete=>blood_search,count=0 else ask missing only.',
    'Org=event/job/application/CV/association/membership/helpdesk=>organisation_service+service slug. General=>general_reply. Ads/abuse=>spam. Bangla/English ok. reply<=160 chars.',
  ].join('\n');
}

const CASES = [
  {
    id: 'blood_complete_english',
    kind: 'new',
    text: 'Need O+ blood in Mirpur tomorrow morning.',
    expect: { route: 'blood_search', type: 'blood_request', data: { bloodGroup: 'O Positive', location: 'Mirpur', required_date: true }, missingCount: 0 },
  },
  {
    id: 'blood_missing_date',
    kind: 'new',
    text: 'A negative donor needed around Dhanmondi.',
    expect: { route: 'ask_followup', type: 'blood_request', data: { bloodGroup: 'A Negative', location: 'Dhanmondi' }, missingFields: ['required_date'] },
  },
  {
    id: 'blood_bangla_mixed',
    kind: 'new',
    text: 'ভাই AB+ blood lagbe Uttara te tonight',
    expect: { route: 'blood_search', type: 'blood_request', data: { bloodGroup: 'AB Positive', location: 'Uttara', required_date: true }, missingCount: 0 },
  },
  {
    id: 'donor_offer',
    kind: 'new',
    text: 'I can donate B+ this week if anyone needs.',
    expect: { type: 'donor_offer' },
  },
  {
    id: 'event_request',
    kind: 'new',
    text: 'Please share details for the next alumni event.',
    expect: { route: 'organisation_service', type: 'event_request' },
  },
  {
    id: 'job_posting',
    kind: 'new',
    text: 'We have a senior Node.js opening. Can you post this job circular?',
    expect: { route: 'organisation_service', type: 'job_posting' },
  },
  {
    id: 'job_search',
    kind: 'new',
    text: 'Any software engineering jobs for fresh graduates?',
    expect: { route: 'organisation_service', type: 'job_search' },
  },
  {
    id: 'application_request',
    kind: 'new',
    text: 'How do I apply for the scholarship program?',
    expect: { route: 'organisation_service', type: 'application_request' },
  },
  {
    id: 'cv_submission',
    kind: 'new',
    text: 'I want to submit my CV to the association database.',
    expect: { route: 'organisation_service', type: 'cv_submission' },
  },
  {
    id: 'cv_suggestion',
    kind: 'new',
    text: 'Can someone review my resume and suggest improvements?',
    expect: { route: 'organisation_service', type: 'cv_suggestion' },
  },
  {
    id: 'membership_help',
    kind: 'new',
    text: 'Membership korte chai, ki documents lagbe?',
    expect: { route: 'organisation_service', type: 'membership_help' },
  },
  {
    id: 'association_help',
    kind: 'new',
    text: 'Who should I contact for association committee support?',
    expect: { route: 'organisation_service', type: 'association_help' },
  },
  {
    id: 'helpdesk',
    kind: 'new',
    text: 'My portal login is not working. Need helpdesk support.',
    expect: { route: 'organisation_service', type: 'helpdesk' },
  },
  {
    id: 'general_question',
    kind: 'new',
    text: 'Thanks. What are your office hours?',
    expect: { route: 'general_reply', type: 'general_question' },
  },
  {
    id: 'spam',
    kind: 'new',
    text: 'Earn money fast!!! crypto signal group join now http://spam.example',
    expect: { route: 'spam', type: 'spam' },
  },
  {
    id: 'followup_completes_blood',
    kind: 'followup',
    text: 'Square area, Dhaka, today',
    pendingType: 'blood_request',
    pendingData: { bloodGroup: 'O Positive' },
    pendingMissing: ['location', 'required_date'],
    pendingText: 'Need O positive blood',
    expect: { route: 'blood_search', type: 'blood_request', contextAction: 'use_pending', data: { bloodGroup: 'O Positive', location: true, required_date: true }, missingCount: 0 },
  },
  {
    id: 'followup_new_topic',
    kind: 'followup',
    text: 'Actually I need membership renewal info.',
    pendingType: 'blood_request',
    pendingData: { bloodGroup: 'O Positive' },
    pendingMissing: ['location', 'required_date'],
    pendingText: 'Need O positive blood',
    expect: { route: 'organisation_service', type: 'membership_help', contextAction: 'new_topic' },
  },
];

function argValue(name, fallback = '') {
  const prefix = `--${name}=`;
  const found = process.argv.find((item) => item.startsWith(prefix));
  return found ? found.slice(prefix.length) : fallback;
}

function hasArg(name) {
  return process.argv.includes(`--${name}`);
}

function nowStamp() {
  return new Date().toISOString().replace(/[:.]/g, '-');
}

function trim(value) {
  return String(value ?? '').trim();
}

function maskSecret(value) {
  const text = trim(value);
  if (!text) return '';
  return text.length <= 8 ? '****' : `${text.slice(0, 4)}****${text.slice(-4)}`;
}

function valueAtPath(source, pathExpr) {
  if (!source || !pathExpr) return undefined;
  return String(pathExpr).split('.').reduce((value, key) => (value == null ? undefined : value[key]), source);
}

function expectedMatches(responseJson, expect = {}) {
  const failures = [];
  const check = (pathExpr, expected) => {
    const actual = valueAtPath(responseJson, pathExpr);
    if (expected === true) {
      if (!trim(actual)) failures.push(`${pathExpr} missing`);
      return;
    }
    if (expected !== undefined && trim(actual).toLowerCase() !== trim(expected).toLowerCase()) {
      failures.push(`${pathExpr} expected ${expected}, got ${actual ?? 'undefined'}`);
    }
  };
  check('route', expect.route);
  check('type', expect.type);
  check('contextAction', expect.contextAction);
  if (expect.missingCount !== undefined) {
    const actual = Number(valueAtPath(responseJson, 'missing.count'));
    if (actual !== Number(expect.missingCount)) failures.push(`missing.count expected ${expect.missingCount}, got ${actual}`);
  }
  if (Array.isArray(expect.missingFields)) {
    const actual = valueAtPath(responseJson, 'missing.fields');
    const actualSet = new Set(Array.isArray(actual) ? actual.map((item) => trim(item)) : []);
    for (const field of expect.missingFields) {
      if (!actualSet.has(field)) failures.push(`missing.fields missing ${field}`);
    }
  }
  Object.entries(expect.data || {}).forEach(([key, expected]) => check(`data.${key}`, expected));
  return failures;
}

function criteriaFor(expect = {}) {
  const criteria = [];
  if (expect.route !== undefined) criteria.push({ path: 'route', operator: 'equals', value: expect.route });
  if (expect.type !== undefined) criteria.push({ path: 'type', operator: 'equals', value: expect.type });
  if (expect.contextAction !== undefined) criteria.push({ path: 'contextAction', operator: 'equals', value: expect.contextAction });
  if (expect.missingCount !== undefined) criteria.push({ path: 'missing.count', operator: 'equals', value: expect.missingCount });
  if (Array.isArray(expect.missingFields)) {
    criteria.push({ path: 'missing.fields', operator: 'contains_all', value: expect.missingFields });
  }
  Object.entries(expect.data || {}).forEach(([key, value]) => {
    criteria.push({ path: `data.${key}`, operator: value === true ? 'exists' : 'equals', value });
  });
  return criteria;
}

function responseOrExpectedJson(responseJson, expect = {}) {
  if (responseJson && typeof responseJson === 'object' && !Array.isArray(responseJson)) return responseJson;
  return {
    route: expect.route || '',
    type: expect.type || '',
    contextAction: expect.contextAction || '',
    data: expect.data || {},
    missing: {
      fields: expect.missingFields || [],
      count: expect.missingCount ?? (Array.isArray(expect.missingFields) ? expect.missingFields.length : undefined),
    },
    reply: '',
  };
}

function dryRunSendMessages(responseJson, testCase = {}) {
  const source = responseOrExpectedJson(responseJson, testCase.expect || {});
  const route = trim(source.route);
  const type = trim(source.type);
  const reply = trim(source.reply);
  const data = source.data && typeof source.data === 'object' && !Array.isArray(source.data) ? source.data : {};
  const target = testCase.senderDirectJid || 'DRY_RUN_SENDER_JID';
  const messages = [];
  const label = (value, fallback) => (value === true || !trim(value) ? fallback : trim(value));

  if (route === 'ask_followup') {
    const missing = Array.isArray(source.missing?.fields) ? source.missing.fields.filter(Boolean) : [];
    messages.push({
      nodeId: 'send_followup',
      chatId: target,
      message: reply || `Please share ${missing.length ? missing.join(', ') : 'the missing details'}.`,
      criteria: ['route=ask_followup'],
    });
    return messages;
  }

  if (route === 'blood_search') {
    messages.push({
      nodeId: 'send_donors',
      chatId: target,
      message: `I found possible ${label(data.bloodGroup, '{bloodGroup}')} donors near ${label(data.location, '{bloodLocation}')} as below,\n\n{donorOptions}\n\nStill if any concern reply me...`,
      criteria: ['blood_ready=true', 'donor_filter=true'],
    });
    messages.push({
      nodeId: 'send_no_match',
      chatId: target,
      message: `I could not find an available ${label(data.bloodGroup, '{bloodGroup}')} donor near ${label(data.location, '{bloodLocation}')} right now. I have noted this for manual follow-up.`,
      criteria: ['blood_ready=true', 'donor_filter=false'],
    });
    return messages;
  }

  if (route === 'organisation_service') {
    messages.push({
      nodeId: 'send_router_reply',
      chatId: target,
      message: '{route_request.responseText}',
      fallbackMessage: 'Thanks. I have captured the request and the right team will follow up shortly.',
      criteria: [`route=organisation_service`, type ? `type=${type}` : 'type exists'],
    });
    return messages;
  }

  if (route === 'general_reply') {
    messages.push({
      nodeId: 'send_ai_response',
      chatId: target,
      message: reply || '{responseJson.reply}',
      criteria: ['route=general_reply', 'reply exists'],
    });
    return messages;
  }

  return messages;
}

function flowSendNodes(definition = {}) {
  return (Array.isArray(definition.nodes) ? definition.nodes : [])
    .filter((node) => ['action_send', 'action_send_message'].includes(node?.type))
    .map((node) => ({
      nodeId: node.id,
      label: trim(node.data?.label || node.id),
      chatId: trim(node.data?.chatId || ''),
      contentType: trim(node.data?.contentType || 'text'),
      message: trim(node.data?.message || node.data?.text || ''),
      fallbackMessage: trim(node.data?.fallbackMessage || ''),
    }));
}

function loadSavedFlowConfigs() {
  const controlDbPath = path.join(process.cwd(), 'data', 'control.sqlite');
  if (!fs.existsSync(controlDbPath)) return [];
  const flowId = Number(argValue('flow-id', '0')) || 0;
  const sessionId = trim(argValue('session-id', ''));
  let db;
  try {
    db = new Database(controlDbPath, { readonly: true });
    let rows = [];
    if (flowId) {
      rows = db.prepare('SELECT id, session_id, name, definition FROM automation_flows WHERE id = ?').all(flowId);
    } else if (sessionId) {
      rows = db.prepare('SELECT id, session_id, name, definition FROM automation_flows WHERE session_id = ? ORDER BY enabled DESC, id DESC').all(sessionId);
    } else {
      rows = db.prepare('SELECT id, session_id, name, definition FROM automation_flows ORDER BY enabled DESC, id DESC').all();
    }
    const configs = [];
    for (const row of rows) {
      let definition = null;
      try {
        definition = JSON.parse(row.definition || '{}');
      } catch {
        continue;
      }
      const sends = flowSendNodes(definition);
      const aiNodes = (Array.isArray(definition.nodes) ? definition.nodes : [])
        .filter((node) => ['action_ai_generate', 'action_ai'].includes(node?.type))
        .filter((node) => trim(node.data?.aiProvider || node.data?.provider || 'openai').toLowerCase() === 'cloudflare');
      for (const node of aiNodes) {
        const data = node.data || {};
        configs.push({
          id: `flow_${row.id}_${node.id}`,
          source: 'saved_flow',
          flowId: row.id,
          flowName: row.name,
          sessionId: row.session_id,
          nodeId: node.id,
          nodeType: node.type,
          provider: 'cloudflare',
          apiKey: trim(data.apiKey || data.openAiApiKey || data.aiApiKey || ''),
          accountId: trim(data.accountId || data.cloudflareAccountId || data.userId || data.cloudflareUserId || ''),
          model: trim(data.model || '@cf/meta/llama-3.1-8b-instruct'),
          responseFormat: trim(data.responseFormat || 'json'),
          maxTokens: trim(data.maxTokens || data.max_tokens || '120'),
          temperature: trim(data.temperature || '0'),
          prompt: trim(data.prompt || ''),
          outputFields: trim(data.outputFields || professionalBotAiOutputFields),
          sendNodes: sends,
        });
      }
      if (configs.length && flowId) break;
    }
    return configs;
  } catch {
    return [];
  } finally {
    try { db?.close(); } catch {}
  }
}

function modelConfigs() {
  return [
    {
      id: 'cloudflare',
      provider: 'cloudflare',
      apiKey: trim(process.env.CLOUDFLARE_API_TOKEN || process.env.CLOUDFLARE_API_KEY || process.env.AUTOMATION_AI_API_KEY || ''),
      accountId: trim(process.env.CLOUDFLARE_ACCOUNT_ID || process.env.CLOUDFLARE_USER_ID || process.env.AUTOMATION_AI_ACCOUNT_ID || process.env.AUTOMATION_AI_USER_ID || ''),
      model: trim(process.env.CLOUDFLARE_AI_MODEL || process.env.AUTOMATION_AI_MODEL || '@cf/meta/llama-3.1-8b-instruct'),
    },
    {
      id: 'current',
      provider: trim(process.env.CURRENT_LLM_PROVIDER || process.env.AUTOMATION_AI_PROVIDER || 'openai'),
      apiKey: trim(process.env.CURRENT_LLM_API_KEY || process.env.AUTOMATION_AI_API_KEY || process.env.OPENAI_API_KEY || ''),
      accountId: trim(process.env.CURRENT_LLM_ACCOUNT_ID || process.env.AUTOMATION_AI_ACCOUNT_ID || ''),
      model: trim(process.env.CURRENT_LLM_MODEL || process.env.AUTOMATION_AI_MODEL || 'gpt-4o-mini'),
    },
    {
      id: 'qwen',
      provider: trim(process.env.QWEN_PROVIDER || process.env.QWEEN_PROVIDER || 'openrouter'),
      apiKey: trim(process.env.QWEN_API_KEY || process.env.QWEEN_API_KEY || process.env.OPENROUTER_API_KEY || ''),
      accountId: trim(process.env.QWEN_ACCOUNT_ID || process.env.QWEEN_ACCOUNT_ID || ''),
      model: trim(process.env.QWEN_MODEL || process.env.QWEEN_MODEL || 'qwen/qwen3-32b'),
    },
  ];
}

async function withRuntime(fn) {
  const sessionId = `__ai_eval_${process.pid}_${Date.now()}`;
  const sessionDir = path.join(process.cwd(), 'data', 'sessions', sessionId);
  const runtime = new SessionRuntime(sessionId, { internal: true });
  try {
    return await fn(runtime);
  } finally {
    try { runtime.dispose(); } catch {}
    try { closeCachedReadonlyDatabase(path.join(sessionDir, 'session.sqlite')); } catch {}
    try { fs.rmSync(sessionDir, { recursive: true, force: true }); } catch {}
  }
}

async function evaluate() {
  const live = hasArg('live');
  const flowConfigs = loadSavedFlowConfigs();
  const selectedIds = new Set(argValue('models', flowConfigs.length ? '' : 'cloudflare').split(',').map((item) => item.trim()).filter(Boolean));
  const outDir = path.resolve(argValue('out-dir', path.join('output', 'automation-ai-eval')));
  fs.mkdirSync(outDir, { recursive: true });
  const stamp = nowStamp();
  const recordsPath = path.join(outDir, `records-${stamp}.jsonl`);
  const summaryPath = path.join(outDir, `summary-${stamp}.json`);
  const stream = fs.createWriteStream(recordsPath, { flags: 'w' });
  const configs = flowConfigs.length
    ? flowConfigs.filter((config) => !selectedIds.size || selectedIds.has(config.id) || selectedIds.has('cloudflare'))
    : modelConfigs().filter((config) => selectedIds.has(config.id));
  const summary = {
    generatedAt: new Date().toISOString(),
    noWhatsappSend: true,
    live,
    recordsPath,
    summaryPath,
    caseCount: CASES.length,
    models: configs.map(({ id, provider, model, apiKey, accountId, source, flowId, flowName, sessionId, nodeId }) => ({
      id,
      provider,
      model,
      source: source || 'env',
      flowId,
      flowName,
      sessionId,
      nodeId,
      configured: Boolean(apiKey) && (provider !== 'cloudflare' || Boolean(accountId)),
      hasApiKey: Boolean(apiKey),
      apiKeyMasked: maskSecret(apiKey),
      hasAccountId: Boolean(accountId),
      accountIdMasked: maskSecret(accountId),
    })),
    totals: { passed: 0, failed: 0, skipped: 0 },
    byModel: {},
  };

  await withRuntime(async (runtime) => {
    for (const config of configs) {
      summary.byModel[config.id] = { passed: 0, failed: 0, skipped: 0 };
      for (const testCase of CASES) {
        const prompt = config.prompt || (testCase.kind === 'followup' ? professionalBotFollowupPrompt() : professionalBotNewPrompt());
        const baseRecord = {
          modelId: config.id,
          provider: config.provider,
          model: config.model,
          source: config.source || 'env',
          flowId: config.flowId,
          flowName: config.flowName,
          sessionId: config.sessionId,
          aiNodeId: config.nodeId,
          caseId: testCase.id,
          kind: testCase.kind,
          text: testCase.text,
          expected: testCase.expect,
          criteria: criteriaFor(testCase.expect),
          configuredSendNodes: config.sendNodes || [],
          noWhatsappSend: true,
        };
        const missingCloudflareAccount = config.provider === 'cloudflare' && !config.accountId;
        if (!live || !config.apiKey || missingCloudflareAccount) {
          const status = !live ? 'skipped_offline' : (!config.apiKey ? 'skipped_missing_key' : 'skipped_missing_account_id');
          const record = {
            ...baseRecord,
            status,
            promptChars: prompt.length,
            dryRunMessages: dryRunSendMessages(null, testCase),
          };
          stream.write(`${JSON.stringify(record)}\n`);
          summary.totals.skipped += 1;
          summary.byModel[config.id].skipped += 1;
          continue;
        }
        const node = {
          id: `eval_${testCase.kind}`,
          type: 'action_ai_generate',
          data: {
            aiProvider: config.provider,
            apiKey: config.apiKey,
            accountId: config.accountId || '',
            model: config.model,
            responseFormat: config.responseFormat || 'json',
            maxTokens: config.maxTokens || '120',
            temperature: config.temperature || '0',
            prompt,
            outputFields: config.outputFields || professionalBotAiOutputFields,
          },
        };
        try {
          const execution = await runtime.executeAutomationNode(node, {
            text: testCase.text,
            pendingType: testCase.pendingType || '',
            pendingData: testCase.pendingData || {},
            pendingMissing: testCase.pendingMissing || [],
            pendingText: testCase.pendingText || '',
          });
          const responseJson = execution.producedOutputs?.responseJson || null;
          const failures = expectedMatches(responseJson, testCase.expect);
          const passed = execution.pass && failures.length === 0;
          const record = {
            ...baseRecord,
            status: passed ? 'passed' : 'failed',
            failures,
            resultText: execution.resultText,
            responseJson,
            dryRunMessages: dryRunSendMessages(responseJson, testCase),
            aiText: execution.producedOutputs?.aiText || '',
            stages: execution.stages,
          };
          stream.write(`${JSON.stringify(record)}\n`);
          summary.totals[passed ? 'passed' : 'failed'] += 1;
          summary.byModel[config.id][passed ? 'passed' : 'failed'] += 1;
        } catch (error) {
          const record = { ...baseRecord, status: 'failed', failures: [error.message], error: error.message, dryRunMessages: dryRunSendMessages(null, testCase) };
          stream.write(`${JSON.stringify(record)}\n`);
          summary.totals.failed += 1;
          summary.byModel[config.id].failed += 1;
        }
      }
    }
  });

  await new Promise((resolve) => stream.end(resolve));
  fs.writeFileSync(summaryPath, `${JSON.stringify(summary, null, 2)}\n`);
  console.log(JSON.stringify(summary, null, 2));
  if (summary.totals.failed) process.exitCode = 1;
}

evaluate().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
