// Automation node definition: action_chat
(function registeraction_chatNode() {
  window.registerAutomationNode('action_chat', { label: 'Chat',                 color: '#0ea5e9', category: 'action',    primary: true, description: 'React, forward, archive, mute, pin, block, label, or set disappearing messages', outputs: ['result','error'], inputs: ['chatAction','chatId','targetChatId','messageId','reaction','sender','label'] });
})();
