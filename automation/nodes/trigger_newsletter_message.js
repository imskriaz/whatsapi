// Automation node definition: trigger_newsletter_message
(function registertrigger_newsletter_messageNode() {
  window.registerAutomationNode('trigger_newsletter_message', { label: 'Newsletter Message', color: '#9333ea', category: 'trigger', description: 'Newsletter message from Baileys messages.upsert', outputs: ['text','chatId','sender','senderDirectJid','phone','messageId','timestamp','fromMe','mediaType','type','caption','recipientJids','mentionedJids','upsertType','requestId','rawMessage','rawNewsletter'], inputs: [] });
})();
