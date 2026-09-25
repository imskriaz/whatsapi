// Automation node definition: action_send_document
(function registeraction_send_documentNode() {
window.registerAutomationNode('action_send_document', { label: 'Send Document',               color: '#65a30d', category: 'action',    hidden: true, outputs: ['result','error','sentMessageId','sentMessageIds','sentCount','chatIds'],   inputs: ['chatId','url'] });
})();
