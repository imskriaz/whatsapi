// Automation node definition: trigger_presence
(function registertrigger_presenceNode() {
  window.registerAutomationNode('trigger_presence', { label: 'Presence', color: '#0891b2', category: 'trigger', description: 'Presence object events such as available, typing, recording, paused, and unavailable', outputs: window.AUTOMATION_EVENT_OUTPUTS || [], inputs: ['eventType'] });
})();
