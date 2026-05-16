// Automation node definition: trigger_presence_available
(function registertrigger_presence_availableNode() {
  window.registerAutomationNode('trigger_presence_available', { label: 'Presence Available',        color: '#059669', category: 'trigger',   description: 'Fires when Baileys reports a participant as available/online',           outputs: ['chatId','sender','participant','phone','presenceState','presence','lastSeen','isGroup','group','groupSettings','groupSubject','groupDescription','groupParticipantCount','groupProfilePicture','community','communityId','communityJid','communitySettings','communitySubject','communityDescription','communityLinkedGroupCount','communityProfilePicture','timestamp','rawPresence'], inputs: [] });
})();
