// Automation node definition: action_ai_context
(function registerActionAiContextNode() {
  window.registerAutomationNode('action_ai_context', {
    label: 'AI Context',
    color: '#7c3aed',
    category: 'action',
    primary: true,
    description: 'Build a compact runtime context packet for downstream AI module tools',
    outputs: ['result', 'error', 'contextJson', 'contextText', 'contextKeys', 'compactContext', 'compactData', 'compactText', 'transformedText', 'hasContext'],
    inputs: ['context', 'includeFields', 'excludeFields', 'text', 'transform', 'maxDepth', 'maxKeys', 'maxItems', 'maxString'],
  });
})();
