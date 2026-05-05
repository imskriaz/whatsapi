// Automation node definition: condition_json_found
(function registercondition_json_foundNode() {
  window.registerAutomationNode('condition_json_found', { label: 'JSON Found',                  color: '#0d9488', category: 'condition', hidden: true, description: 'Legacy JSON comparator; use Logic instead',        outputs: ['matched','responseJson','responseData','responseFirst'],                                                                                                        inputs: ['path'] });
})();
