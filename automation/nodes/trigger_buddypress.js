// Automation node definition: trigger_buddypress
(function registertrigger_buddypressNode() {
  window.registerAutomationNode('trigger_buddypress', {
    label: 'BuddyPress',
    color: '#d84800',
    category: 'trigger',
    description: 'Fires when the WordPress plugin pushes a BuddyPress event',
    outputs: ['payload','event','eventName','source','site','summary','text','entityId','userId','activityId','friendshipId','messageId','email','phone','timestamp','rawBuddyPress'],
    inputs: [],
  });
})();
