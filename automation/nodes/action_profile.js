// Automation node definition: action_profile
(function registeraction_profileNode() {
  window.registerAutomationNode('action_profile', { label: 'Profile / Status',            color: '#2563eb', category: 'action',    primary: true, description: 'Update profile name/status or send a text status', outputs: ['result','error'], inputs: ['profileAction','name','status','text'] });
})();
