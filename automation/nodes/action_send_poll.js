// Automation node definition: action_send_poll
(function registeraction_send_pollNode() {
window.registerAutomationNode('action_send_poll', { label: 'Send Poll',                   color: '#0d9488', category: 'action',    outputs: ['result','error','sentMessageId','sentMessageIds','sentCount','chatIds'],   inputs: ['chatId','question','options'] });
})();
