// Automation node definition: action_ai
(function registeraction_aiNode() {
  window.registerAutomationNode('action_ai', { label: 'AI Generate (Legacy)', color: '#8b5cf6', category: 'action', hidden: true, description: 'Legacy alias for AI Generate', outputs: window.AUTOMATION_AI_BASE_OUTPUTS, inputs: ['aiProvider','apiKey','model','responseFormat','maxTokens','temperature','prompt','task','schema','memory','transform','aiTools','promptBudgetChars','contextBudgetChars','memoryBudgetChars','maxDepth','maxKeys','maxItems','maxString','outputFields'] });
})();
