// Automation node definition: action_send
(function registeraction_sendNode() {
  window.registerAutomationNode('action_send', {
    label: 'Send',
    color: '#22c55e',
    category: 'action',
    primary: true,
    description: 'Send text, media, location, contact, or poll content',
    outputs: ['result','error','sentMessageId','sentMessageIds','sentCount','chatIds'],
    inputs: ['chatId','contentType','waitSeconds','message','url','caption','coordinates','latitude','longitude','contactId','contactName','phone','question','options','replyToSource'],
  });
})();
