// Shared automation node registry. Individual node files register into this object.
(function initializeAutomationNodeRegistry() {
  const eventOutputs = [
  'payload','event','sessionId','flowId','timestamp',
  'text','chatId','sender','senderDirectJid','phone','messageId','isGroup','fromMe','mediaType','type','caption','recipientJids','mentionedJids','mentionedJid','mentionCount','isOwnerMention','upsertType','requestId','updateType',
  'participant','participants','action','method','status','presence','presenceState','lastSeen','starred','pollUpdates','eventResponses',
  'group','groupSettings','groupParticipantCount','groupProfilePicture',
  'community','communityId','communityJid','communitySettings','communitySubject','communityDescription','communityLinkedGroupCount','communityProfilePicture',
  'contactId','name','newJid','newPhone','oldJids','oldPhones','callId','labelId','associationType',
  'pendingContext','pendingContexts','pendingData','pendingType','pendingRoute','pendingMissing','pendingText','contextKey','contextTtlMinutes',
  'lid','pn','syncType','lastDisconnectReason','role','update','subject','description','setting','settingValue','inviteCode','groupSubject','groupDescription',
  'rawMessage','rawUpdate','rawDelete','rawReaction','rawReceipt','rawContact','rawChat','rawPresence','rawGroup','rawGroupParticipants','rawJoinRequest','rawCommunity','rawCall','rawLabel','rawAssociation','rawMapping','rawHistory','rawConnection','rawBlocklist','rawNewsletter',
  'receipt','media','error','deleteAll','oldJid','oldPhone','stubType','dedupeKey','association','blocklist','chatsCount','contactsCount','messagesCount','isLatest','isConnected','count',
];
  const aiBaseOutputs = ['aiText', 'responseText', 'responseJson', 'responseData', 'responseFirst', 'aiType', 'result', 'error', 'aiDryRun', 'aiPreview', 'aiPrompt'];
  window.AUTOMATION_EVENT_OUTPUTS = window.AUTOMATION_EVENT_OUTPUTS || eventOutputs;
  window.AUTOMATION_AI_BASE_OUTPUTS = window.AUTOMATION_AI_BASE_OUTPUTS || aiBaseOutputs;
  window.FLOW_NODE_REGISTRY = window.FLOW_NODE_REGISTRY || {};
  window.registerAutomationNode = function registerAutomationNode(type, meta) {
    if (!type || !meta || typeof meta !== 'object') return;
    window.FLOW_NODE_REGISTRY[type] = meta;
  };
})();
