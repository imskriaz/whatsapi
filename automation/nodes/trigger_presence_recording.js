// Automation node definition: trigger_presence_recording
(function registertrigger_presence_recordingNode() {
  window.registerAutomationNode('trigger_presence_recording', { label: 'Presence Recording',       color: '#7c3aed', category: 'trigger',   description: 'Fires when Baileys reports a participant recording audio',                outputs: ['chatId','sender','participant','phone','presenceState','presence','lastSeen','isGroup','group','groupSettings','groupSubject','groupDescription','groupParticipantCount','groupProfilePicture','community','communityId','communityJid','communitySettings','communitySubject','communityDescription','communityLinkedGroupCount','communityProfilePicture','timestamp','rawPresence'], inputs: [] });
})();
