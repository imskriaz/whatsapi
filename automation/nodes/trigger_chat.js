// Automation node definition: trigger_chat
(function registertrigger_chatNode() {
  window.registerAutomationNode('trigger_chat', { label: 'Chat', color: '#0f766e', category: 'trigger', description: 'Chat object events such as chat upsert, update, and delete', outputs: window.AUTOMATION_EVENT_OUTPUTS || [], inputs: ['eventType'] });
})();
