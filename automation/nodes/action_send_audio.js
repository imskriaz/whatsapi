// Automation node definition: action_send_audio
(function registeraction_send_audioNode() {
window.registerAutomationNode('action_send_audio', { label: 'Send Audio',                  color: '#166534', category: 'action',    hidden: true, outputs: ['result','error','sentMessageId','sentMessageIds','sentCount','chatIds'],   inputs: ['chatId','url'] });
})();
