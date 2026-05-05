// Automation node definition: action_send_media
(function registeraction_send_mediaNode() {
window.registerAutomationNode('action_send_media', { label: 'Send Media',                  color: '#16a34a', category: 'action',    primary: true, description: 'Send image, video, audio, or document by URL',             outputs: ['result','error','sentMessageId','sentMessageIds','sentCount','chatIds'],   inputs: ['chatId','mediaKind','url'] });
})();
