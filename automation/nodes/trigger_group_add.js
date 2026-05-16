// Automation node definition: trigger_group_add
(function registertrigger_group_addNode() {
  window.registerAutomationNode('trigger_group_add', { label: 'Group Add', color: '#16a34a', category: 'trigger', description: 'Fires when Baileys reports participants were added to a group', outputs: ['chatId','sender','participant','participants','action','phone','group','groupSettings','groupSubject','groupDescription','groupParticipantCount','groupProfilePicture','community','communityId','communityJid','communitySettings','communitySubject','communityDescription','communityLinkedGroupCount','communityProfilePicture','timestamp','rawGroupParticipants'], inputs: [] });
})();
