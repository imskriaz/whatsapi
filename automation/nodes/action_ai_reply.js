// Automation node definition: action_ai_reply
(function registeraction_ai_replyNode() {
window.registerAutomationNode('action_ai_reply', { label: 'AI Reply',                    color: '#8b5cf6', category: 'action',    hidden: true, description: 'Generate and send an AI-composed response',                              outputs: ['result','error','aiText','sentMessageId','sentMessageIds','sentCount','chatIds'],   inputs: ['apiKey','model','chatId','text','prompt'] });
})();
