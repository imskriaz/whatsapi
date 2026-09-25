// Automation node definition: trigger_group_join_request_rejected
(function registertrigger_group_join_request_rejectedNode() {
  window.registerAutomationNode('trigger_group_join_request_rejected', { label: 'Join Request Rejected', color: '#be123c', category: 'trigger', description: 'Fires when Baileys reports a group join request was rejected by an admin', outputs: ['chatId','participant','sender','phone','action','method','group','groupSettings','groupSubject','groupDescription','groupParticipantCount','groupProfilePicture','community','communityId','communityJid','communitySettings','communitySubject','communityDescription','communityLinkedGroupCount','communityProfilePicture','timestamp','rawJoinRequest'], inputs: [] });
})();
