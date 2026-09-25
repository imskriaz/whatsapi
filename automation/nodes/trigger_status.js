// Automation node definition: trigger_status
(function registertrigger_statusNode() {
  window.registerAutomationNode('trigger_status', { label: 'Status', color: '#0ea5e9', category: 'trigger', description: 'WhatsApp Status/story and delivery/read status events', outputs: window.AUTOMATION_EVENT_OUTPUTS || [], inputs: ['eventType'] });
})();
