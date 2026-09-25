// Automation node definition: action_ai_memory
(function registerActionAiMemoryNode() {
  window.registerAutomationNode('action_ai_memory', {
    label: 'AI Memory',
    color: '#7c3aed',
    category: 'action',
    primary: true,
    description: 'Load and compact saved follow-up memory for downstream AI module tools',
    outputs: ['result', 'error', 'memory', 'memorySummary', 'memoryContext', 'memoryContexts', 'memoryData', 'memoryType', 'memoryRoute', 'memoryMissing', 'memoryText', 'memoryContextKey', 'memoryCount', 'hasMemory', 'compactContext', 'transformedText'],
    inputs: ['memoryMode', 'contextKey', 'includeAllMemory', 'text', 'transform'],
  });
})();
