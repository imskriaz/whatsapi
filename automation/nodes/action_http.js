// Automation node definition: action_http
(function registeraction_httpNode() {
  window.registerAutomationNode('action_http', { label: 'HTTP Request',                color: '#4f46e5', category: 'action',    primary: true, description: 'Call an API or webhook and expose parsed JSON response fields', outputs: ['responseStatus','responseOk','responseText','responseJson','responseData','responseFirst','responseTotal','cacheHit'], inputs: ['method','url','body','cacheTtlSeconds','cacheKey'] });
})();
