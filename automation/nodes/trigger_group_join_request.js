// Automation node definition: trigger_group_join_request
(function registertrigger_group_join_requestNode() {
  window.registerAutomationNode('trigger_group_join_request', { label: 'Join Request',                color: '#0d9488', category: 'trigger',   description: 'Fires when someone requests to join a group via invite link',             outputs: ['chatId','participant','sender','phone','action','method','group','groupSettings','groupSubject','groupDescription','groupParticipantCount','groupProfilePicture','community','communityId','communityJid','communitySettings','communitySubject','communityDescription','communityLinkedGroupCount','communityProfilePicture','timestamp','rawJoinRequest'],                                                                  inputs: [] });
})();
