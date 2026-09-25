// Automation node definition: condition_direct_message
(function registercondition_direct_messageNode() {
  window.registerAutomationNode('condition_direct_message', { label: 'Direct Message',              color: '#f59e0b', category: 'condition', hidden: true, description: 'Legacy direct comparator; use Logic instead',                                  outputs: ['matched','chatId','sender','isGroup'],                                                                                                                          inputs: ['chatId'] });
})();
