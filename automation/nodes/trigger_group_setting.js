// Automation node definition: trigger_group_setting
(function registertrigger_group_settingNode() {
  window.registerAutomationNode('trigger_group_setting', { label: 'Group Setting', color: '#84cc16', category: 'trigger', description: 'Fires when Baileys reports group setting changes such as announce, restrict, member add mode, or join approval', outputs: ['chatId','sender','setting','settingValue','update','group','groupSettings','groupSubject','groupDescription','groupParticipantCount','groupProfilePicture','community','communityId','communityJid','communitySettings','communitySubject','communityDescription','communityLinkedGroupCount','communityProfilePicture','timestamp','rawGroup'], inputs: [] });
})();
