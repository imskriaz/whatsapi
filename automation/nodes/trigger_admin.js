// Automation node definition: trigger_admin
(function registertrigger_adminNode() {
  window.registerAutomationNode('trigger_admin', { label: 'Admin', color: '#475569', category: 'trigger', description: 'Admin object events such as LID mapping, history sync, blocklist, and call events', outputs: window.AUTOMATION_EVENT_OUTPUTS || [], inputs: ['eventType'] });
})();
