// Automation node definition: trigger_presence_composing
(function registertrigger_presence_composingNode() {
  window.registerAutomationNode('trigger_presence_composing', { label: 'Presence Typing',          color: '#0284c7', category: 'trigger',   description: 'Fires when Baileys reports a participant typing',                         outputs: ['chatId','sender','participant','phone','presenceState','presence','lastSeen','isGroup','group','groupSettings','groupSubject','groupDescription','groupParticipantCount','groupProfilePicture','community','communityId','communityJid','communitySettings','communitySubject','communityDescription','communityLinkedGroupCount','communityProfilePicture','timestamp','rawPresence'], inputs: [] });
})();
