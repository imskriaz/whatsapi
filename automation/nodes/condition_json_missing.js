// Automation node definition: condition_json_missing
(function registercondition_json_missingNode() {
  window.registerAutomationNode('condition_json_missing', { label: 'JSON Missing',                color: '#b45309', category: 'condition', hidden: true, description: 'Legacy JSON comparator; use Logic instead',                outputs: ['matched','responseJson','responseData'],                                                                                                                        inputs: ['path'] });
})();
