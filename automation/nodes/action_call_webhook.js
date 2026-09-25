// Automation node definition: action_call_webhook
(function registeraction_call_webhookNode() {
  window.registerAutomationNode('action_call_webhook', { label: 'Call Webhook',                color: '#6366f1', category: 'action',    hidden: true, description: 'POST a payload to a webhook URL',                                        outputs: ['responseStatus','responseOk','responseText','responseJson','responseData','responseFirst','responseTotal'], inputs: ['url','method'] });
})();
