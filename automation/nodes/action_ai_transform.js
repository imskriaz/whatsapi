// Automation node definition: action_ai_transform
(function registerActionAiTransformNode() {
  window.registerAutomationNode('action_ai_transform', {
    label: 'AI Transform',
    color: '#7c3aed',
    category: 'action',
    primary: true,
    description: 'Normalize text and compact context for downstream AI module tools without a provider call',
    outputs: ['result', 'error', 'text', 'transformedText', 'originalText', 'transformRules', 'compactContext', 'compactData', 'compactText', 'hasText'],
    inputs: ['text', 'transform', 'context', 'maxDepth', 'maxKeys', 'maxItems', 'maxString'],
  });
})();
