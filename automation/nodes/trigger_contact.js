// Automation node definition: trigger_contact
(function registertrigger_contactNode() {
  window.registerAutomationNode('trigger_contact', { label: 'Contact', color: '#0891b2', category: 'trigger', description: 'Contact object events such as new contact, contact update, and number change', outputs: window.AUTOMATION_EVENT_OUTPUTS || [], inputs: ['eventType'] });
})();
