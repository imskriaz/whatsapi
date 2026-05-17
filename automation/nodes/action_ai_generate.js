// Automation node definition: action_ai_generate
(function registeraction_ai_generateNode() {
  window.registerAutomationNode('action_ai_generate', { label: 'AI Generate', color: '#8b5cf6', category: 'action', primary: true, description: 'Generate compact structured text from one resolved prompt', outputs: window.AUTOMATION_AI_BASE_OUTPUTS, inputs: ['aiProvider','apiKey','model','responseFormat','maxTokens','temperature','prompt','task','schema','memory','transform','aiTools','promptBudgetChars','contextBudgetChars','memoryBudgetChars','maxDepth','maxKeys','maxItems','maxString','outputFields'] });
})();
