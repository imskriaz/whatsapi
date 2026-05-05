// Automation node definition: condition_text_contains
(function registercondition_text_containsNode() {
  window.registerAutomationNode('condition_text_contains', { label: 'Text Contains',               color: '#f59e0b', category: 'condition', hidden: true, description: 'Legacy text comparator; use Logic instead',         outputs: ['matched','text','chatId','sender','messageId'],                                                                                                                 inputs: ['text','value'] });
})();
