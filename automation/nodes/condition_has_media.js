// Automation node definition: condition_has_media
(function registercondition_has_mediaNode() {
  window.registerAutomationNode('condition_has_media', { label: 'Has Media',                   color: '#ca8a04', category: 'condition', hidden: true, description: 'Legacy media comparator; use Logic instead',                                   outputs: ['matched','chatId','sender','mediaType'],                                                                                                                        inputs: ['mediaType','value'] });
})();
