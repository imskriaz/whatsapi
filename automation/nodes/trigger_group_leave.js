// Automation node definition: trigger_group_leave
(function registertrigger_group_leaveNode() {
  window.registerAutomationNode('trigger_group_leave', { label: 'Group Leave', color: '#dc2626', category: 'trigger', description: 'Fires when Baileys reports one or more participants leaving or being removed from a group', outputs: ['chatId','sender','participant','participants','action','phone','group','groupSettings','groupSubject','groupDescription','groupParticipantCount','groupProfilePicture','community','communityId','communityJid','communitySettings','communitySubject','communityDescription','communityLinkedGroupCount','communityProfilePicture','timestamp','rawGroupParticipants'], inputs: [] });
})();
