function normalizeFlowIds(flowIds) {
  return [...new Set((Array.isArray(flowIds) ? flowIds : [flowIds])
    .map((id) => Number(id))
    .filter((id) => Number.isFinite(id) && id > 0))];
}

function runDeleteByIds(db, sqlPrefix, ids) {
  if (!db || !ids.length) return 0;
  const placeholders = ids.map(() => '?').join(',');
  try {
    return Number(db.prepare(`${sqlPrefix} (${placeholders})`).run(...ids)?.changes || 0) || 0;
  } catch (error) {
    if (!/no such table|no such column/i.test(String(error?.message || error))) throw error;
    return 0;
  }
}

function deleteAutomationFlowRelatedData({ db, logsDb, flowIds } = {}) {
  const ids = normalizeFlowIds(flowIds);
  if (!ids.length) {
    return {
      pendingContexts: 0,
      runLogs: 0,
      compactLogs: 0,
    };
  }

  const negativeRuleIds = ids.map((id) => -Math.abs(id));
  return {
    pendingContexts: runDeleteByIds(db, 'DELETE FROM automation_pending_context WHERE flow_id IN', ids),
    runLogs: runDeleteByIds(logsDb, 'DELETE FROM automation_run_logs WHERE flow_id IN', ids),
    compactLogs: runDeleteByIds(logsDb, 'DELETE FROM automation_logs WHERE rule_id IN', negativeRuleIds),
  };
}

function deleteAutomationFlowsBySession({ db, logsDb, sessionId } = {}) {
  const normalizedSessionId = String(sessionId || '').trim();
  if (!db || !normalizedSessionId) {
    return {
      flows: 0,
      pendingContexts: 0,
      runLogs: 0,
      compactLogs: 0,
    };
  }

  let rows = [];
  try {
    rows = db.prepare('SELECT id FROM automation_flows WHERE session_id = ?').all(normalizedSessionId);
  } catch (error) {
    if (!/no such table/i.test(String(error?.message || error))) throw error;
  }
  const flowIds = rows.map((row) => row.id);
  const related = deleteAutomationFlowRelatedData({ db, logsDb, flowIds });
  let flows = 0;
  try {
    flows = Number(db.prepare('DELETE FROM automation_flows WHERE session_id = ?').run(normalizedSessionId)?.changes || 0) || 0;
  } catch (error) {
    if (!/no such table/i.test(String(error?.message || error))) throw error;
  }

  return { flows, ...related };
}

module.exports = {
  deleteAutomationFlowRelatedData,
  deleteAutomationFlowsBySession,
  normalizeFlowIds,
};
