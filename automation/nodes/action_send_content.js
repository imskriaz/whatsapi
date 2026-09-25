// Automation node definition: action_send_content
(function registeraction_send_contentNode() {
window.registerAutomationNode('action_send_content', { label: 'Send Content',                color: '#22c55e', category: 'action',    hidden: true, description: 'Legacy generic send action. Use Send.', outputs: ['result','error','sentMessageId','sentMessageIds','sentCount','chatIds'], inputs: ['chatId','contentType','message','url','coordinates','contactId','question','options'] });
})();
