// Automation node definition: action_send_image
(function registeraction_send_imageNode() {
window.registerAutomationNode('action_send_image', { label: 'Send Image',                  color: '#16a34a', category: 'action',    hidden: true, outputs: ['result','error','sentMessageId','sentMessageIds','sentCount','chatIds'],   inputs: ['chatId','url'] });
})();
