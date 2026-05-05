// Automation node definition: trigger_label
(function registertrigger_labelNode() {
  window.registerAutomationNode('trigger_label', { label: 'Label', color: '#8b5cf6', category: 'trigger', description: 'Label object events such as label edit and label association', outputs: window.AUTOMATION_EVENT_OUTPUTS || [], inputs: ['eventType'] });
})();
