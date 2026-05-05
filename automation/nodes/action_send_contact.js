// Automation node definition: action_send_contact
(function registeraction_send_contactNode() {
window.registerAutomationNode('action_send_contact', { label: 'Send Contact',                color: '#0f766e', category: 'action',    outputs: ['result','error','sentMessageId','sentMessageIds','sentCount','chatIds'],   inputs: ['chatId','contactId'] });
})();
