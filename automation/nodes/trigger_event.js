// Automation node definition: trigger_event
(function registertrigger_eventNode() {
  window.registerAutomationNode('trigger_event', { label: 'Legacy Event',                color: '#64748b', category: 'trigger',   hidden: true, description: 'Legacy generic event node. New flows use object trigger nodes.', outputs: window.AUTOMATION_EVENT_OUTPUTS, inputs: ['eventType'] });
})();
