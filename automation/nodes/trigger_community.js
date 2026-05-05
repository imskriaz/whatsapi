// Automation node definition: trigger_community
(function registertrigger_communityNode() {
  window.registerAutomationNode('trigger_community', { label: 'Community', color: '#7c3aed', category: 'trigger', description: 'Community object events such as community upsert and update', outputs: window.AUTOMATION_EVENT_OUTPUTS || [], inputs: ['eventType'] });
})();
