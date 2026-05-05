// Automation node definition: trigger_group
(function registertrigger_groupNode() {
  window.registerAutomationNode('trigger_group', { label: 'Group', color: '#d97706', category: 'trigger', description: 'Group object events such as updates, participants, settings, and join approval requests', outputs: window.AUTOMATION_EVENT_OUTPUTS || [], inputs: ['eventType'] });
})();
