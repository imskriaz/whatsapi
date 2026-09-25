// Automation node definition: condition_regex
(function registercondition_regexNode() {
  window.registerAutomationNode('condition_regex', { label: 'Regex Match',                 color: '#d97706', category: 'condition', hidden: true, description: 'Legacy regex comparator; use Logic instead',                            outputs: ['matched','text','chatId','sender','messageId'],                                                                                                                 inputs: ['text','value'] });
})();
