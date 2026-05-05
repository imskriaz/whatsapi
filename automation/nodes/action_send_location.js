// Automation node definition: action_send_location
(function registeraction_send_locationNode() {
window.registerAutomationNode('action_send_location', { label: 'Send Location',               color: '#0284c7', category: 'action',    outputs: ['result','error','sentMessageId','sentMessageIds','sentCount','chatIds'],   inputs: ['chatId','coordinates'] });
})();
