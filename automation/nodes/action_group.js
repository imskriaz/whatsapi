// Automation node definition: action_group
(function registeraction_groupNode() {
  window.registerAutomationNode('action_group', { label: 'Group',                color: '#14b8a6', category: 'action',    primary: true, description: 'Manage group members, join requests, subject, description, or settings', outputs: ['result','error'], inputs: ['groupAction','chatId','participant','subject','description','setting','settingValue'] });
})();
