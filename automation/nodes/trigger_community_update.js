// Automation node definition: trigger_community_update
(function registertrigger_community_updateNode() {
  window.registerAutomationNode('trigger_community_update', { label: 'Community Update',           color: '#6d28d9', category: 'trigger',   description: 'Fires when Baileys reports an update for a known community',             outputs: ['chatId','subject','participants','community','communitySettings','communitySubject','communityDescription','communityLinkedGroupCount','communityProfilePicture','timestamp','rawCommunity'],                                         inputs: [] });
})();
