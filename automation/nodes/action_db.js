// Automation node definition: action_db
(function registeraction_dbNode() {
  window.registerAutomationNode('action_db', {
    label: 'DB Action',
    color: '#0f766e',
    category: 'action',
    description: 'Run one or more parameterized internal SQL operations',
    outputs: ['result', 'error', 'actions', 'actionCount', 'operation', 'table', 'rowCount', 'rows', 'chatId', 'messageId', 'messageType', 'aiType', 'route', 'confidence'],
    inputs: ['operation', 'table', 'values', 'valuesJson', 'whereJson', 'conflictFields', 'limit', 'dbActions'],
  });
})();
