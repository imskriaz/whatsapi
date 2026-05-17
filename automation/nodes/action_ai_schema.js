// Automation node definition: action_ai_schema
(function registerActionAiSchemaNode() {
  window.registerAutomationNode('action_ai_schema', {
    label: 'AI Schema',
    color: '#7c3aed',
    category: 'action',
    primary: true,
    description: 'Build a reusable JSON schema/output contract for downstream AI module tools',
    outputs: ['result', 'error', 'schema', 'schemaJson', 'schemaText', 'outputFields', 'requiredFields', 'responseFormat', 'hasSchema'],
    inputs: ['schema', 'outputFields', 'requiredFields'],
  });
})();
