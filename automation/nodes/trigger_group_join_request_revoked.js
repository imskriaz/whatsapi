// Automation node definition: trigger_group_join_request_revoked
(function registertrigger_group_join_request_revokedNode() {
  window.registerAutomationNode('trigger_group_join_request_revoked', { label: 'Join Request Revoked', color: '#0f766e', category: 'trigger', description: 'Fires when Baileys reports a participant revoked their group join request', outputs: ['chatId','participant','sender','phone','action','method','group','groupSettings','groupSubject','groupDescription','groupParticipantCount','groupProfilePicture','community','communityId','communityJid','communitySettings','communitySubject','communityDescription','communityLinkedGroupCount','communityProfilePicture','timestamp','rawJoinRequest'], inputs: [] });
})();
