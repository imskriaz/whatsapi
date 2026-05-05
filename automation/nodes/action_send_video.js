// Automation node definition: action_send_video
(function registeraction_send_videoNode() {
window.registerAutomationNode('action_send_video', { label: 'Send Video',                  color: '#15803d', category: 'action',    hidden: true, outputs: ['result','error','sentMessageId','sentMessageIds','sentCount','chatIds'],   inputs: ['chatId','url'] });
})();
