// Automation node definition: trigger_group_join_request_created
(function registertrigger_group_join_request_createdNode() {
  window.registerAutomationNode('trigger_group_join_request_created', { label: 'Join Request Pending', color: '#0d9488', category: 'trigger', description: 'Fires when Baileys reports a group join request is pending approval', outputs: ['chatId','participant','sender','phone','action','method','group','groupSettings','groupSubject','groupDescription','groupParticipantCount','groupProfilePicture','community','communityId','communityJid','communitySettings','communitySubject','communityDescription','communityLinkedGroupCount','communityProfilePicture','timestamp','rawJoinRequest'], inputs: [] });
})();
