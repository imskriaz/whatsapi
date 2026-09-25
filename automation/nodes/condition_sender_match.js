// Automation node definition: condition_sender_match
(function registercondition_sender_matchNode() {
  window.registerAutomationNode('condition_sender_match', { label: 'Sender Match',                color: '#f97316', category: 'condition', hidden: true, description: 'Legacy sender comparator; use Logic instead',                               outputs: ['matched','text','chatId','sender','messageId'],                                                                                                                 inputs: ['sender','value'] });
})();
