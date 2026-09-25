const {
  buildInClause,
  getAccessibleSessionIds,
  isAdmin,
} = require('../core/route-utils');
const {
  clampInt,
  getUserApiKey,
} = require('./shared');
const { shouldKeepWhatsappApiLogRow } = require('./observability');

function scopedApiLogSessionFilter(sessionId) {
  const normalizedSessionId = String(sessionId || '').trim();
  if (!normalizedSessionId) return { clause: '', params: [] };
  // Escape LIKE wildcards so a session id containing % or _ does not match
  // other sessions' rows.
  const escapedSessionId = normalizedSessionId.replace(/([%_\\])/g, '\\$1');
  return {
    clause: "WHERE (session_id = ? OR (session_id IS NULL AND path LIKE ? ESCAPE '\\\\'))",
    params: [normalizedSessionId, `%${escapedSessionId}%`],
  };
}

// Throttle for the prune-on-read: /api/logs, /api/logs/api and the polled
// /api/logs/counts each used to run the full 5000-row scan + delete
// transaction on EVERY request. Once per minute per api-key scope is plenty.
const pruneLastRunAt = new Map();
const PRUNE_THROTTLE_MS = 60000;

function pruneSuccessfulReadApiLogs(logsDb, apiKey = null) {
  if (!logsDb) return 0;
  const throttleKey = apiKey || '__all__';
  const now = Date.now();
  const lastRunAt = pruneLastRunAt.get(throttleKey) || 0;
  if (now - lastRunAt < PRUNE_THROTTLE_MS) return 0;
  pruneLastRunAt.set(throttleKey, now);
  if (pruneLastRunAt.size > 64) pruneLastRunAt.clear();

  const params = [];
  let where = 'WHERE status < 400';
  if (apiKey) {
    where += ' AND api_key = ?';
    params.push(apiKey);
  }

  const rows = logsDb.prepare(
    `SELECT id, method, path, status, body FROM api_logs ${where} ORDER BY id DESC LIMIT 5000`
  ).all(...params);
  const ids = rows
    .filter((row) => !shouldKeepWhatsappApiLogRow(row))
    .map((row) => Number(row.id))
    .filter((id) => Number.isInteger(id) && id > 0);
  if (!ids.length) return 0;

  const deleteOne = logsDb.prepare('DELETE FROM api_logs WHERE id = ?');
  const deleteRows = logsDb.transaction((rowIds) => {
    for (const id of rowIds) deleteOne.run(id);
  });
  deleteRows(ids);
  return ids.length;
}

function filterApiLogRows(rows) {
  return (Array.isArray(rows) ? rows : []).filter((row) => shouldKeepWhatsappApiLogRow(row));
}

function listApiLogSummary({ db, logsDb, user, limit, sessionId, userId }) {
  const normalizedLimit = clampInt(limit, 50, 200);
  const admin = isAdmin(user);
  const requestApiKey = admin ? '' : getUserApiKey(db, user.id, user);
  pruneSuccessfulReadApiLogs(logsDb, admin ? null : requestApiKey);

  if (sessionId && admin) {
    const scoped = scopedApiLogSessionFilter(sessionId);
    return filterApiLogRows(logsDb.prepare(
      `SELECT id, ts, method, path, status, duration_ms, api_key, login_session_id, session_label, body
       FROM api_logs
       ${scoped.clause}
       ORDER BY id DESC LIMIT ?`
    ).all(...scoped.params, normalizedLimit));
  }

  if (userId && admin) {
    const targetUser = db.prepare('SELECT api_key FROM users WHERE id = ?').get(parseInt(userId, 10));
    if (!targetUser) return [];
    return filterApiLogRows(logsDb.prepare(
      'SELECT id, ts, method, path, status, duration_ms, api_key, login_session_id, session_label, body FROM api_logs WHERE api_key = ? ORDER BY id DESC LIMIT ?'
    ).all(targetUser.api_key, normalizedLimit));
  }

  if (admin) {
    return filterApiLogRows(logsDb.prepare(
      'SELECT id, ts, method, path, status, duration_ms, api_key, login_session_id, session_label, body FROM api_logs ORDER BY id DESC LIMIT ?'
    ).all(normalizedLimit));
  }

  return filterApiLogRows(logsDb.prepare(
    'SELECT id, ts, method, path, status, duration_ms, api_key, login_session_id, session_label, body FROM api_logs WHERE api_key = ? ORDER BY id DESC LIMIT ?'
  ).all(requestApiKey, normalizedLimit));
}

function listApiLogs({ db, logsDb, user, limit, offset }) {
  const normalizedLimit = clampInt(limit, 50, 200);
  const normalizedOffset = clampInt(offset, 0, Number.MAX_SAFE_INTEGER);
  const admin = isAdmin(user);
  const requestApiKey = admin ? '' : getUserApiKey(db, user.id, user);
  pruneSuccessfulReadApiLogs(logsDb, admin ? null : requestApiKey);
  const rows = admin
    ? logsDb.prepare(
      'SELECT id, ts, method, path, status, duration_ms, api_key, login_session_id, session_label, body, response FROM api_logs ORDER BY id DESC LIMIT ? OFFSET ?'
    ).all(normalizedLimit, normalizedOffset)
    : logsDb.prepare(
      'SELECT id, ts, method, path, status, duration_ms, api_key, login_session_id, session_label, body, response FROM api_logs WHERE api_key = ? ORDER BY id DESC LIMIT ? OFFSET ?'
    ).all(requestApiKey, normalizedLimit, normalizedOffset);
  return filterApiLogRows(rows);
}

function clearApiLogs({ db, logsDb, user, sessionId, userId }) {
  const admin = isAdmin(user);
  const requestApiKey = admin ? '' : getUserApiKey(db, user.id, user);

  if (!admin) {
    logsDb.prepare('DELETE FROM api_logs WHERE api_key = ?').run(requestApiKey);
    return { message: 'Logs cleared' };
  }

  if (sessionId) {
    const scoped = scopedApiLogSessionFilter(sessionId);
    logsDb.prepare(`DELETE FROM api_logs ${scoped.clause}`).run(...scoped.params);
    return { message: 'Logs cleared' };
  }

  if (userId) {
    const targetUser = db.prepare('SELECT api_key FROM users WHERE id = ?').get(parseInt(userId, 10));
    if (!targetUser) return { message: 'User not found' };
    logsDb.prepare('DELETE FROM api_logs WHERE api_key = ?').run(targetUser.api_key);
    return { message: 'Logs cleared' };
  }

  logsDb.prepare('DELETE FROM api_logs').run();
  return { message: 'Logs cleared' };
}

function listWebhookLogs({ db, logsDb, user, limit, offset }) {
  const normalizedLimit = clampInt(limit, 50, 200);
  const normalizedOffset = clampInt(offset, 0, Number.MAX_SAFE_INTEGER);

  if (isAdmin(user)) {
    return logsDb.prepare(
      'SELECT id, ts, session_id, event, url, status, duration_ms, payload, response FROM webhook_logs ORDER BY id DESC LIMIT ? OFFSET ?'
    ).all(normalizedLimit, normalizedOffset);
  }

  const sessionIds = getAccessibleSessionIds(db, user);
  if (!sessionIds.length) return [];
  const scoped = buildInClause('session_id', sessionIds);
  return logsDb.prepare(
    `SELECT id, ts, session_id, event, url, status, duration_ms, payload, response FROM webhook_logs WHERE 1 = 1${scoped.clause} ORDER BY id DESC LIMIT ? OFFSET ?`
  ).all(...scoped.params, normalizedLimit, normalizedOffset);
}

function clearWebhookLogs({ db, logsDb, user }) {
  if (isAdmin(user)) {
    logsDb.prepare('DELETE FROM webhook_logs').run();
    return { message: 'Webhook logs cleared' };
  }
  const sessionIds = getAccessibleSessionIds(db, user);
  if (sessionIds.length) {
    const scoped = buildInClause('session_id', sessionIds);
    logsDb.prepare(`DELETE FROM webhook_logs WHERE 1 = 1${scoped.clause}`).run(...scoped.params);
  }
  return { message: 'Webhook logs cleared' };
}

function getLogCounts({ db, logsDb, user }) {
  const admin = isAdmin(user);
  const requestApiKey = admin ? '' : getUserApiKey(db, user.id, user);
  pruneSuccessfulReadApiLogs(logsDb, admin ? null : requestApiKey);
  const apiRow = admin
    ? logsDb.prepare('SELECT MAX(id) AS maxId FROM api_logs').get()
    : logsDb.prepare('SELECT MAX(id) AS maxId FROM api_logs WHERE api_key = ?').get(requestApiKey);

  let webhookRow;
  if (admin) {
    webhookRow = logsDb.prepare('SELECT MAX(id) AS maxId FROM webhook_logs').get();
  } else {
    const sessionIds = getAccessibleSessionIds(db, user);
    if (!sessionIds.length) {
      webhookRow = { maxId: 0 };
    } else {
      const scoped = buildInClause('session_id', sessionIds);
      webhookRow = logsDb.prepare(`SELECT MAX(id) AS maxId FROM webhook_logs WHERE 1 = 1${scoped.clause}`).get(...scoped.params);
    }
  }

  return {
    apiMaxId: apiRow?.maxId || 0,
    webhookMaxId: webhookRow?.maxId || 0,
  };
}

function listActionLogs({ db, logsDb, user, limit, offset }) {
  const normalizedLimit = clampInt(limit, 100, 500);
  const normalizedOffset = clampInt(offset, 0, Number.MAX_SAFE_INTEGER);
  const sourceDb = logsDb || db;
  return isAdmin(user)
    ? sourceDb.prepare(
      'SELECT id, ts, user_id, username, action, detail, ip FROM action_logs ORDER BY id DESC LIMIT ? OFFSET ?'
    ).all(normalizedLimit, normalizedOffset)
    : sourceDb.prepare(
      'SELECT id, ts, user_id, username, action, detail, ip FROM action_logs WHERE user_id = ? ORDER BY id DESC LIMIT ? OFFSET ?'
    ).all(user.id, normalizedLimit, normalizedOffset);
}

function clearActionLogs({ db, logsDb, user }) {
  const sourceDb = logsDb || db;
  if (isAdmin(user)) sourceDb.prepare('DELETE FROM action_logs').run();
  else sourceDb.prepare('DELETE FROM action_logs WHERE user_id = ?').run(user.id);
  return { message: 'Action logs cleared' };
}

function buildIdMap(db, table, ids, fields) {
  const uniqueIds = [...new Set(ids.map((id) => Number(id || 0)).filter(Boolean))];
  if (!uniqueIds.length) return new Map();
  try {
    const rows = db.prepare(
      `SELECT id, ${fields.join(', ')} FROM ${table} WHERE id IN (${uniqueIds.map(() => '?').join(',')})`
    ).all(...uniqueIds);
    return new Map((rows || []).map((row) => [Number(row.id), row]));
  } catch {
    return new Map();
  }
}

function decorateAutomationLogs(db, rows = []) {
  const ruleIds = [];
  const flowIds = [];
  rows.forEach((row) => {
    const ruleId = Number(row.rule_id || 0);
    const flowId = Number(row.flow_id || 0);
    if (flowId) flowIds.push(flowId);
    else if (ruleId > 0) ruleIds.push(ruleId);
    else if (ruleId < 0) flowIds.push(Math.abs(ruleId));
  });
  const rulesById = buildIdMap(db, 'automation_rules', ruleIds, ['name', 'trigger_type', 'action_type']);
  const flowsById = buildIdMap(db, 'automation_flows', flowIds, ['name']);

  return rows.map((row) => {
    const ruleId = Number(row.rule_id || 0);
    const flowId = Number(row.flow_id || (ruleId < 0 ? Math.abs(ruleId) : 0));
    const rule = ruleId > 0 ? rulesById.get(ruleId) : null;
    const flow = flowId ? flowsById.get(flowId) : null;
    const logType = row.log_type || (flowId ? 'flow' : 'rule');
    return {
      id: row.id,
      log_type: logType,
      rule_id: row.rule_id,
      flow_id: flowId || null,
      session_id: row.session_id,
      chat_id: row.chat_id,
      sender: row.sender || '',
      ts: row.ts || row.created_at || 0,
      created_at: row.created_at || row.ts || 0,
      matched: row.matched,
      source: row.source || (logType === 'flow' ? 'live' : 'rule'),
      status: row.status || '',
      summary: row.summary || '',
      action_result: row.action_result || row.summary || row.status || '',
      rule_name: row.flow_name || rule?.name || flow?.name || (flowId ? `Flow #${flowId}` : `Rule #${ruleId || row.rule_id}`),
      trigger_type: row.trigger_type || rule?.trigger_type || (flowId ? 'flow' : ''),
      action_type: row.action_type || rule?.action_type || (flowId ? 'flow' : ''),
    };
  });
}

function listAutomationLogs({ db, logsDb, user, limit, offset }) {
  const normalizedLimit = clampInt(limit, 100, 500);
  const normalizedOffset = clampInt(offset, 0, Number.MAX_SAFE_INTEGER);

  let rows = [];
  if (isAdmin(user)) {
    rows = logsDb.prepare(
      `SELECT id, 'rule' AS log_type, rule_id, NULL AS flow_id, session_id, chat_id, NULL AS sender,
              ts, matched, action_result, NULL AS flow_name, NULL AS trigger_type, NULL AS source,
              NULL AS status, NULL AS summary, ts AS created_at
       FROM automation_logs
       UNION ALL
       SELECT id, 'flow' AS log_type, -ABS(flow_id) AS rule_id, flow_id, session_id, chat_id, sender,
              created_at AS ts, matched, COALESCE(summary, status, '') AS action_result, flow_name,
              trigger_type, source, status, summary, created_at
       FROM automation_run_logs
       ORDER BY ts DESC, id DESC LIMIT ? OFFSET ?`
    ).all(normalizedLimit, normalizedOffset);
    return decorateAutomationLogs(db, rows);
  }

  const sessionIds = getAccessibleSessionIds(db, user);
  if (!sessionIds.length) return [];
  const placeholders = sessionIds.map(() => '?').join(',');
  rows = logsDb.prepare(
    `SELECT id, 'rule' AS log_type, rule_id, NULL AS flow_id, session_id, chat_id, NULL AS sender,
            ts, matched, action_result, NULL AS flow_name, NULL AS trigger_type, NULL AS source,
            NULL AS status, NULL AS summary, ts AS created_at
     FROM automation_logs
     WHERE session_id IN (${placeholders})
     UNION ALL
     SELECT id, 'flow' AS log_type, -ABS(flow_id) AS rule_id, flow_id, session_id, chat_id, sender,
            created_at AS ts, matched, COALESCE(summary, status, '') AS action_result, flow_name,
            trigger_type, source, status, summary, created_at
     FROM automation_run_logs
     WHERE session_id IN (${placeholders})
     ORDER BY ts DESC, id DESC LIMIT ? OFFSET ?`
  ).all(...sessionIds, ...sessionIds, normalizedLimit, normalizedOffset);
  return decorateAutomationLogs(db, rows);
}

function clearAutomationLogs({ db, logsDb, user }) {
  if (isAdmin(user)) {
    logsDb.prepare('DELETE FROM automation_logs').run();
    logsDb.prepare('DELETE FROM automation_run_logs').run();
    return { message: 'Automation logs cleared' };
  }
  const sessionIds = getAccessibleSessionIds(db, user);
  if (sessionIds.length) {
    const placeholders = sessionIds.map(() => '?').join(',');
    logsDb.prepare(`DELETE FROM automation_logs WHERE session_id IN (${placeholders})`).run(...sessionIds);
    logsDb.prepare(`DELETE FROM automation_run_logs WHERE session_id IN (${placeholders})`).run(...sessionIds);
  }
  return { message: 'Automation logs cleared' };
}

module.exports = {
  listApiLogSummary,
  listApiLogs,
  clearApiLogs,
  pruneSuccessfulReadApiLogs,
  filterApiLogRows,
  listWebhookLogs,
  clearWebhookLogs,
  getLogCounts,
  listActionLogs,
  clearActionLogs,
  listAutomationLogs,
  clearAutomationLogs,
};
