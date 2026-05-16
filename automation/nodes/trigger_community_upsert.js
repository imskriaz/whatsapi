// Automation node definition: trigger_community_upsert
(function registertrigger_community_upsertNode() {
  window.registerAutomationNode('trigger_community_upsert', { label: 'Community Upsert',           color: '#7c3aed', category: 'trigger',   description: 'Fires when Baileys reports a community through group metadata',          outputs: ['chatId','subject','participants','community','communityId','communityJid','communitySettings','communitySubject','communityDescription','communityLinkedGroupCount','communityProfilePicture','groupId','sourceChatId','timestamp','rawGroup','rawCommunity'],                                         inputs: [] });
})();
