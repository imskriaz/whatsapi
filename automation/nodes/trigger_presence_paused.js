// Automation node definition: trigger_presence_paused
(function registertrigger_presence_pausedNode() {
  window.registerAutomationNode('trigger_presence_paused', { label: 'Presence Paused',             color: '#0f766e', category: 'trigger',   description: 'Fires when Baileys reports a participant stopped typing or recording',    outputs: ['chatId','sender','participant','phone','presenceState','presence','lastSeen','isGroup','group','groupSettings','groupSubject','groupDescription','groupParticipantCount','groupProfilePicture','community','communityId','communityJid','communitySettings','communitySubject','communityDescription','communityLinkedGroupCount','communityProfilePicture','timestamp','rawPresence'], inputs: [] });
})();
