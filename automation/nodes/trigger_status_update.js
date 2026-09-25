// Automation node definition: trigger_status_update
(function registertrigger_status_updateNode() {
  window.registerAutomationNode('trigger_status_update', { label: 'Status Update', color: '#0ea5e9', category: 'trigger', description: 'WhatsApp Status/story message from Baileys messages.upsert', outputs: ['text','chatId','sender','senderDirectJid','phone','messageId','timestamp','fromMe','mediaType','type','caption','recipientJids','mentionedJids','upsertType','requestId','rawMessage'], inputs: [] });
})();
