// Automation node definition: trigger_group_invite
(function registertrigger_group_inviteNode() {
  window.registerAutomationNode('trigger_group_invite', { label: 'Group Invite Link', color: '#06b6d4', category: 'trigger', description: 'Fires when Baileys reports a group invite link update', outputs: ['chatId','sender','inviteCode','group','groupSettings','groupSubject','groupDescription','groupParticipantCount','groupProfilePicture','community','communityId','communityJid','communitySettings','communitySubject','communityDescription','communityLinkedGroupCount','communityProfilePicture','timestamp','rawGroup'], inputs: [] });
})();
