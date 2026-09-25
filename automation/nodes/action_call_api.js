// Automation node definition: action_call_api
(function registeraction_call_apiNode() {
  window.registerAutomationNode('action_call_api', { label: 'Call API',                    color: '#4f46e5', category: 'action',    hidden: true, description: 'Make an HTTP request to any external API endpoint',                       outputs: ['responseStatus','responseOk','responseText','responseJson','responseData','responseFirst','responseTotal'], inputs: ['method','url','body'] });
})();
