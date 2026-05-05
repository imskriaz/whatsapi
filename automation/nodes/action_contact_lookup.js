// Automation node definition: action_contact_lookup
(function registeraction_contact_lookupNode() {
  window.registerAutomationNode('action_contact_lookup', { label: 'Contact Lookup',              color: '#64748b', category: 'action',    hidden: true, description: 'Legacy contact lookup. Use Logic with one_of, source {participant}, match {all_contacts}.', outputs: ['contactKnown','contactJid','contactPhone','contactName','contact'], inputs: ['sender'] });
})();
