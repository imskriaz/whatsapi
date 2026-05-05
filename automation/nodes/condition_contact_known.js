// Automation node definition: condition_contact_known
(function registercondition_contact_knownNode() {
  window.registerAutomationNode('condition_contact_known', { label: 'Known Contact',               color: '#a3a3a3', category: 'condition', hidden: true, description: 'Legacy contact comparator; use Logic instead',                                    outputs: ['matched','chatId','sender'],                                                                                                                                    inputs: ['sender'] });
})();
