// Automation node definition: action_presence
(function registeraction_presenceNode() {
  window.registerAutomationNode('action_presence', { label: 'Presence',                    color: '#06b6d4', category: 'action',    primary: true, description: 'Subscribe or send WhatsApp presence such as typing, recording, paused, online, or offline', outputs: ['result','error','presenceAction','chatId'], inputs: ['chatId','presenceAction'] });
})();
