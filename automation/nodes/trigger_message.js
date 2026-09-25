// Automation node definition: trigger_message
(function registertrigger_messageNode() {
  window.registerAutomationNode('trigger_message', { label: 'Message', color: '#14b8a6', category: 'trigger', description: 'Message object events such as incoming, mention, edit, reaction, delete, poll, and receipt', outputs: window.AUTOMATION_EVENT_OUTPUTS || [], inputs: ['eventType'] });
})();
