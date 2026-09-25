// Automation node definition: condition_once
(function registercondition_onceNode() {
  window.registerAutomationNode('condition_once', { label: 'Once Gate', color: '#64748b', category: 'condition', hidden: true, description: 'Pass only the first time a key is seen within a TTL window', outputs: ['matched','key','ttlMinutes','expiresAt'], inputs: ['key','ttlMinutes'] });
})();
