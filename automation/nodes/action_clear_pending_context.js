(function registerActionClearPendingContextNode() {
  window.registerAutomationNode('action_clear_pending_context', {
    label: 'Clear Follow-up',
    color: '#7c3aed',
    category: 'action',
    description: 'Clear one or all saved pending follow-up contexts for this flow, chat, and sender',
    outputs: ['result', 'error', 'cleared', 'clearedCount', 'flowId', 'clearMode', 'contextKey', 'chatId', 'senderKey'],
    inputs: ['clearMode', 'contextKey'],
  });
})();
