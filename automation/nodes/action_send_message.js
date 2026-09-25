// Automation node definition: action_send_message
(function registeraction_send_messageNode() {
window.registerAutomationNode('action_send_message', { label: 'Send Message',                color: '#22c55e', category: 'action',    primary: true,  description: 'Send a plain-text message to one or more chats',                    outputs: ['result','error','sentMessageId','sentMessageIds','sentCount','chatIds'],   inputs: ['chatId','message','replyToSource'] });
})();
