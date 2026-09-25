// Automation node definition: action_ai_module
(function registeraction_ai_moduleNode() {
  window.registerAutomationNode('action_ai_module', {
    label: 'AI Module',
    color: '#7c3aed',
    category: 'action',
    primary: true,
    description: 'Run AI with structured context, memory, compaction, transform, and schema tools',
    outputs: [...(window.AUTOMATION_AI_BASE_OUTPUTS || []), 'aiModule', 'aiTools', 'compactContext', 'memorySummary', 'transformedText', 'promptChars', 'promptTokensEstimate', 'promptBudgetChars'],
    inputs: ['aiProvider','apiKey','model','responseFormat','maxTokens','temperature','mode','task','text','context','memory','transform','schema','aiTools','promptBudgetChars','contextBudgetChars','memoryBudgetChars','maxDepth','maxKeys','maxItems','maxString','aiDryRun','outputFields'],
  });
})();
