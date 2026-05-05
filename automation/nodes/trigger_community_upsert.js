// Automation node definition: trigger_community_upsert
(function registertrigger_community_upsertNode() {
  window.registerAutomationNode('trigger_community_upsert', { label: 'Community Upsert',           color: '#7c3aed', category: 'trigger',   description: 'Fires when Baileys reports a community through group metadata',          outputs: ['chatId','subject','participants','community','communitySettings','communitySubject','communityDescription','communityLinkedGroupCount','communityProfilePicture','timestamp','rawCommunity'],                                         inputs: [] });
})();
