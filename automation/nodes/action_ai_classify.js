// Automation node definition: action_ai_classify
(function registeraction_ai_classifyNode() {
  window.registerAutomationNode('action_ai_classify', { label: 'AI Classify',                 color: '#8b5cf6', category: 'action',    hidden: true, description: 'Classify message intent and expose the returned JSON fields', outputs: window.AUTOMATION_AI_BASE_OUTPUTS, inputs: ['apiKey','model','text','prompt','outputFields'] });
})();
