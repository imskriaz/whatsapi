// Automation node definition: trigger_presence_unavailable
(function registertrigger_presence_unavailableNode() {
  window.registerAutomationNode('trigger_presence_unavailable', { label: 'Presence Unavailable',    color: '#64748b', category: 'trigger',   description: 'Fires when Baileys reports a participant as unavailable/offline',        outputs: ['chatId','sender','participant','phone','presenceState','presence','lastSeen','isGroup','group','groupSettings','groupSubject','groupDescription','groupParticipantCount','groupProfilePicture','community','communityId','communityJid','communitySettings','communitySubject','communityDescription','communityLinkedGroupCount','communityProfilePicture','timestamp','rawPresence'], inputs: [] });
})();
