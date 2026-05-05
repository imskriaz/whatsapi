// Automation node definition: trigger_message_update
(function registertrigger_message_updateNode() {
  window.registerAutomationNode('trigger_message_update', { label: 'Message Update',              color: '#38bdf8', category: 'trigger',   description: 'Raw Baileys messages.update event before derived update types are split out', outputs: ['messageId','chatId','sender','status','starred','pollUpdates','eventResponses','updateType','timestamp','rawUpdate'], inputs: [] });
})();
