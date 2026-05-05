// Automation node definition: trigger_webhook
(function registertrigger_webhookNode() {
  window.registerAutomationNode('trigger_webhook', { label: 'Webhook',                     color: '#7c3aed', category: 'trigger',   outputs: ['payload','event','sessionId','timestamp','chatId','sender','text','phone'],                                   inputs: [] });
})();
