// Automation node definition: condition_owner_mentioned_or_direct
(function registercondition_owner_mentioned_or_directNode() {
  window.registerAutomationNode('condition_owner_mentioned_or_direct', { label: 'Owner Mention/Direct', color: '#f97316', category: 'condition', hidden: true, description: 'Legacy owner mention comparator; use Logic instead',     outputs: ['matched','text','chatId','sender'],                                                                                                     inputs: ['text','chatId','sender','mentionedJids'] });
})();
