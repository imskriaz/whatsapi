const {
  normalizeJoinRequests,
} = require('./community-service');

module.exports = function registerGroupRoutes(router, deps) {
  const {
    getSessionRuntimeOrDeny,
    getSessionInfoOrDeny,
    respondCachedThenRefresh,
    requestValue,
    trimText,
    jsonError,
    sendRouteError,
    ensureSessionReady,
    normalizeGroupMetadata,
    normalizeCommunityMetadata,
    normalizeContactJid,
    digitsOnly,
    extractInviteCode,
    parseBoolean,
    normalizeParticipantList,
    normalizeInviteKind,
    decodeBase64Buffer,
    invalidateGroupReadCaches,
    invalidateCommunityReadCaches,
    readModel,
  } = deps;

  function readRouteStatus(error) {
    const message = String(error?.message || '');
    if (/access denied/i.test(message)) return 403;
    if (/session data not found|session not found|not found/i.test(message)) return 404;
    return 500;
  }

  async function ensureLiveSession(scoped, timeoutMs = 20000) {
    await ensureSessionReady(scoped?.session, { timeoutMs });
  }

  function linkedJoinErrorStatus(error) {
    const values = [
      error?.output?.statusCode,
      error?.statusCode,
      error?.status,
      error?.data?.status,
      error?.data?.error,
      error?.data?.message,
      error?.message,
      error,
    ].map((value) => String(value || '').trim()).filter(Boolean);
    const text = values.join(' ').toLowerCase();
    if (/409|already|conflict/.test(text)) return '409';
    if (/401|not.?authorized|not.?authorised/.test(text)) return '401';
    if (/403|forbidden|access denied/.test(text)) return '403';
    if (/404|item-not-found|not found|does not exist/.test(text)) return '404';
    return '';
  }

  function linkedJoinRequestPayload(scoped, groupId, linkedParent, selfJid, results = null, provision = '') {
    return {
      success: true,
      message: 'Join request sent',
      data: {
        groupId: normalizeContactJid(groupId),
        communityId: linkedParent ? normalizeContactJid(linkedParent) : null,
        participant: normalizeContactJid(selfJid),
        requested: true,
        provision: provision || null,
        results,
      },
    };
  }

  function linkedJoinAlreadyPayload(groupId, linkedParent, selfJid, results = null, provision = '') {
    return {
      success: true,
      message: 'Group joined',
      data: {
        groupId: normalizeContactJid(groupId),
        communityId: linkedParent ? normalizeContactJid(linkedParent) : null,
        participant: normalizeContactJid(selfJid),
        alreadyJoined: true,
        provision: provision || null,
        results,
      },
    };
  }

  function linkedJoinSuccessPayload(groupId, linkedParent, selfJid, results = null, provision = '') {
    return {
      success: true,
      message: 'Group joined',
      data: {
        groupId: normalizeContactJid(groupId),
        communityId: linkedParent ? normalizeContactJid(linkedParent) : null,
        participant: normalizeContactJid(selfJid),
        provision: provision || null,
        results,
      },
    };
  }

  function readProjectedGroup(scoped, req, groupId) {
    if (typeof readModel?.getChatInfo !== 'function') return null;
    return readModel.getChatInfo({
      sessionId: scoped.sessionInfo.sessionId,
      user: req.authUser,
      chatId: groupId,
    });
  }

  function shouldTreatLinkedJoinAsRequest(status, linkedParent, projectedGroup) {
    return !!((linkedParent || projectedGroup?.joinApprovalMode || projectedGroup?.joinApproval)
      && ['401', '403', '404'].includes(String(status || '').trim()));
  }

  async function joinCommunityLinkedGroup(scoped, req, groupId, linkedParent = '') {
    await ensureLiveSession(scoped);
    const selfJid = scoped.session.getSelfJid();
    const attempts = [];
    if (linkedParent && typeof scoped.session.updateCommunityParticipants === 'function') {
      attempts.push({
        provision: 'community_linked_group',
        run: () => scoped.session.updateCommunityParticipants(linkedParent, [selfJid], 'add'),
      });
    }
    attempts.push({
      provision: 'group_participants',
      run: () => scoped.session.updateGroupParticipants(groupId, [selfJid], 'add'),
    });

    let results = null;
    let provision = '';
    let thrownError = null;
    for (const attempt of attempts) {
      try {
        results = await attempt.run();
        provision = attempt.provision;
        thrownError = null;
        break;
      } catch (error) {
        thrownError = error;
        provision = attempt.provision;
        if (!linkedParent || attempt === attempts[attempts.length - 1]) break;
      }
    }

    const projectedGroup = readProjectedGroup(scoped, req, groupId);
    if (thrownError) {
      const thrownStatus = linkedJoinErrorStatus(thrownError);
      if (thrownStatus === '409') return linkedJoinAlreadyPayload(groupId, linkedParent, selfJid, null, provision);
      if (shouldTreatLinkedJoinAsRequest(thrownStatus, linkedParent, projectedGroup)) {
        return linkedJoinRequestPayload(scoped, groupId, linkedParent, selfJid, null, provision);
      }
      throw thrownError;
    }

    const primary = Array.isArray(results) ? (results[0] || null) : null;
    const status = String(primary?.status || '200').trim().toLowerCase();
    if (status && status !== '200') {
      if (status === '409' || /already/.test(status)) {
        return linkedJoinAlreadyPayload(groupId, linkedParent, selfJid, results, provision);
      }
      if (shouldTreatLinkedJoinAsRequest(status, linkedParent, projectedGroup)) {
        return linkedJoinRequestPayload(scoped, groupId, linkedParent, selfJid, results, provision);
      }
      throw new Error(primary?.content?.attrs?.error || `Failed to join group (${status})`);
    }
    invalidateGroupReadCaches(scoped.sessionInfo.sessionId);
    if (linkedParent && typeof invalidateCommunityReadCaches === 'function') {
      invalidateCommunityReadCaches(scoped.sessionInfo.sessionId);
    }
    return linkedJoinSuccessPayload(groupId, linkedParent, selfJid, results, provision);
  }

  async function sendGroupList(req, res) {
    const sessionInfo = getSessionInfoOrDeny(req, res, 'viewer', 'view_groups');
    if (!sessionInfo) return;
    // Resolve the runtime BEFORE entering respondCachedThenRefresh: the
    // cache helper owns `res`, so a denial written from inside the loader
    // would trigger a second res.json → ERR_HTTP_HEADERS_SENT. The runtime
    // is only required when the local group list is empty (to force a sync).
    let scoped = null;
    if (!req.authUser?.magicMode) {
      const initial = readModel.listGroups({
        sessionId: sessionInfo.sessionId,
        user: req.authUser,
      });
      if (!Array.isArray(initial) || !initial.length) {
        scoped = getSessionRuntimeOrDeny(req, res, 'viewer', 'view_groups');
        if (!scoped) return;
      }
    }
    try {
      return await respondCachedThenRefresh(req, res, sessionInfo.sessionId, 'groups:list', async () => {
        let data = readModel.listGroups({
          sessionId: sessionInfo.sessionId,
          user: req.authUser,
        });
        if (!req.authUser?.magicMode && Array.isArray(data) && !data.length && scoped) {
          try {
            await ensureLiveSession(scoped);
            if (typeof scoped.session.syncParticipatingResources === 'function') {
              await scoped.session.syncParticipatingResources({ reason: 'groups:list-empty' });
            } else {
              await scoped.session.listParticipatingGroups();
            }
            invalidateGroupReadCaches(sessionInfo.sessionId);
            invalidateCommunityReadCaches(sessionInfo.sessionId);
            data = readModel.listGroups({
              sessionId: sessionInfo.sessionId,
              user: req.authUser,
            });
          } catch {}
        }
        return { success: true, data };
      });
    } catch (error) {
      jsonError(res, readRouteStatus(error), error.message);
    }
  }

  async function updateGroupJoinRequestsRoute(req, res, actionOverride = null) {
    const scoped = getSessionRuntimeOrDeny(req, res, 'participant', 'group_admin_actions');
    if (!scoped) return;

    const groupId = trimText(requestValue(req, 'groupId', 'jid'));
    const participants = normalizeParticipantList(req.body?.participants || req.body?.jids);
    const action = trimText(actionOverride || req.body?.action).toLowerCase();
    if (!groupId) return jsonError(res, 400, 'groupId is required');
    if (!participants.length) return jsonError(res, 400, 'participants must contain at least one entry');
    if (!['approve', 'reject'].includes(action)) return jsonError(res, 400, 'action must be approve or reject');

    try {
      await ensureLiveSession(scoped);
      const data = await scoped.session.updateGroupJoinRequests(groupId, participants, action);
      invalidateGroupReadCaches(scoped.sessionInfo.sessionId);
      res.json({ success: true, message: 'Join requests updated', data });
    } catch (error) {
      sendRouteError(res, error);
    }
  }

  router.post('/groups', sendGroupList);
  router.get('/groups', sendGroupList);

  router.post('/sync/participating', async (req, res) => {
    const scoped = getSessionRuntimeOrDeny(req, res, 'viewer', 'view_groups');
    if (!scoped) return;

    const kind = normalizeInviteKind(requestValue(req, 'kind', 'type', 'resourceType'));
    const includeLinked = parseBoolean(requestValue(req, 'includeLinked', 'withLinkedGroups', 'includeGroups'));
    if (!kind) return jsonError(res, 400, 'kind must be group or community');

    try {
      await ensureLiveSession(scoped);
      return respondCachedThenRefresh(req, res, scoped.sessionInfo.sessionId, 'sync:participating', async () => {
        if (kind === 'group') {
          const groups = await scoped.session.listParticipatingGroups();
          const rows = Object.values(groups || {}).map((metadata) => {
            if (typeof readModel.ingestLiveGroupMetadata === 'function') {
              readModel.ingestLiveGroupMetadata({ sessionId: scoped.sessionInfo.sessionId, metadata });
            }
            return normalizeGroupMetadata(scoped.sessionInfo, req.authUser, metadata);
          });
          invalidateGroupReadCaches(scoped.sessionInfo.sessionId);
          invalidateCommunityReadCaches(scoped.sessionInfo.sessionId);
          return {
            success: true,
            data: {
              kind,
              source: 'baileys',
              count: rows.length,
              groups: rows,
            },
          };
        }

        const communities = await scoped.session.listParticipatingCommunities();
        const rows = await Promise.all(Object.values(communities || {}).map(async (community) => {
          let linkedGroups = [];
          if (includeLinked) {
            try {
              const linked = await scoped.session.getCommunityLinkedGroups(community.id);
              linkedGroups = Array.isArray(linked?.linkedGroups) ? linked.linkedGroups : [];
            } catch {}
          }
          return normalizeCommunityMetadata(scoped.sessionInfo, req.authUser, community, linkedGroups);
        }));
        invalidateCommunityReadCaches(scoped.sessionInfo.sessionId);
        invalidateGroupReadCaches(scoped.sessionInfo.sessionId);
        const visibleRows = typeof readModel?.filterCommunitiesForAccess === 'function'
          ? readModel.filterCommunitiesForAccess({
            sessionId: scoped.sessionInfo.sessionId,
            user: req.authUser,
            communities: rows,
          })
          : rows;
        return {
          success: true,
          data: {
            kind,
            source: 'baileys',
            includeLinked: !!includeLinked,
            count: visibleRows.length,
            communities: visibleRows,
          },
        };
      });
    } catch (error) {
      return sendRouteError(res, error);
    }
  });

  router.post('/groups/metadata', async (req, res) => {
    const scoped = getSessionRuntimeOrDeny(req, res, 'viewer', 'view_groups');
    if (!scoped) return;

    const groupId = trimText(requestValue(req, 'groupId', 'jid'));
    if (!groupId) return jsonError(res, 400, 'groupId is required');

    try {
      return respondCachedThenRefresh(req, res, scoped.sessionInfo.sessionId, 'groups:metadata', async () => {
        try {
          const metadata = await scoped.session.getGroupMetadata(groupId);
          if (typeof readModel.ingestLiveGroupMetadata === 'function') {
            readModel.ingestLiveGroupMetadata({ sessionId: scoped.sessionInfo.sessionId, metadata });
          }
          return { success: true, data: normalizeGroupMetadata(scoped.sessionInfo, req.authUser, metadata) };
        } catch (error) {
          if (!/session not connected|forbidden/i.test(String(error?.message || ''))) throw error;
          const cached = typeof readModel.getChatInfo === 'function'
            ? readModel.getChatInfo({
              sessionId: scoped.sessionInfo.sessionId,
              user: req.authUser,
              chatId: groupId,
            })
            : null;
          if (!cached?.isGroup) throw error;
          return {
            success: true,
            source: 'projection',
            data: cached,
          };
        }
      });
    } catch (error) {
      sendRouteError(res, error);
    }
  });

  router.post('/groups/requests', async (req, res) => {
    const scoped = getSessionRuntimeOrDeny(req, res, 'participant', 'group_admin_actions');
    if (!scoped) return;

    const groupId = trimText(requestValue(req, 'groupId', 'jid'));
    if (!groupId) return jsonError(res, 400, 'groupId is required');

    try {
      return respondCachedThenRefresh(req, res, scoped.sessionInfo.sessionId, 'groups:requests', async () => {
        try {
          const data = await scoped.session.listGroupJoinRequests(groupId);
          return {
            success: true,
            data: normalizeJoinRequests(data, {
              normalizeContactJid,
              digitsOnly,
              trimText,
              readModel,
              sessionId: scoped.sessionInfo.sessionId,
            }),
          };
        } catch (error) {
          if (!/session not connected|forbidden|not authorized|not-authorized|access denied/i.test(String(error?.message || ''))) {
            throw error;
          }
          return {
            success: true,
            source: 'fallback',
            data: [],
          };
        }
      });
    } catch (error) {
      sendRouteError(res, error);
    }
  });

  router.post('/groups/icon', async (req, res) => {
    const scoped = getSessionRuntimeOrDeny(req, res, 'participant', 'manage_group');
    if (!scoped) return;

    const groupId = trimText(requestValue(req, 'groupId', 'jid'));
    const imageData = requestValue(req, 'imageData', 'image', 'base64');
    const remove = parseBoolean(requestValue(req, 'remove', 'clear', 'delete'));
    const buffer = remove ? null : decodeBase64Buffer(imageData);
    if (!groupId) return jsonError(res, 400, 'groupId is required');
    if (!remove && !buffer) return jsonError(res, 400, 'imageData is required');

    try {
      await ensureLiveSession(scoped);
      const data = await scoped.session.updateChatProfilePicture(groupId, buffer, remove);
      invalidateGroupReadCaches(scoped.sessionInfo.sessionId);
      res.json({ success: true, message: remove ? 'Group icon removed' : 'Group icon updated', data });
    } catch (error) {
      sendRouteError(res, error);
    }
  });

  router.post('/groups/create', async (req, res) => {
    const scoped = getSessionRuntimeOrDeny(req, res, 'participant', 'create_group');
    if (!scoped) return;

    const subject = trimText(requestValue(req, 'name', 'subject'));
    const participants = normalizeParticipantList(req.body?.participants);
    if (!subject) return jsonError(res, 400, 'name is required');
    if (!participants.length) return jsonError(res, 400, 'participants must contain at least one entry');

    try {
      await ensureLiveSession(scoped);
      const metadata = await scoped.session.createGroup(subject, participants);
      invalidateGroupReadCaches(scoped.sessionInfo.sessionId);
      res.json({ success: true, message: 'Group created', data: normalizeGroupMetadata(scoped.sessionInfo, req.authUser, metadata) });
    } catch (error) {
      sendRouteError(res, error);
    }
  });

  router.post('/groups/participants', async (req, res) => {
    const scoped = getSessionRuntimeOrDeny(req, res, 'participant', 'group_admin_actions');
    if (!scoped) return;

    const action = trimText(req.body?.action).toLowerCase();
    const groupId = trimText(requestValue(req, 'groupId', 'jid'));
    const participants = normalizeParticipantList(req.body?.participants);
    if (!['add', 'remove', 'promote', 'demote'].includes(action)) {
      return jsonError(res, 400, 'Unsupported group participant action');
    }
    if (!groupId) return jsonError(res, 400, 'groupId is required');
    if (!participants.length) return jsonError(res, 400, 'participants must contain at least one entry');

    try {
      await ensureLiveSession(scoped);
      const results = await scoped.session.updateGroupParticipants(groupId, participants, action);
      invalidateGroupReadCaches(scoped.sessionInfo.sessionId);
      res.json({ success: true, message: 'Group participants updated', data: results });
    } catch (error) {
      sendRouteError(res, error);
    }
  });

  router.post('/groups/invite', async (req, res) => {
    const scoped = getSessionRuntimeOrDeny(req, res, 'viewer', 'view_groups');
    if (!scoped) return;

    const groupId = trimText(requestValue(req, 'groupId', 'jid'));
    if (!groupId) return jsonError(res, 400, 'groupId is required');

    try {
      await ensureLiveSession(scoped);
      const inviteCode = await scoped.session.getGroupInviteCode(groupId);
      res.json({ success: true, data: { inviteCode: inviteCode || null, link: inviteCode ? `https://chat.whatsapp.com/${inviteCode}` : null } });
    } catch (error) {
      sendRouteError(res, error);
    }
  });

  router.post('/groups/revoke', async (req, res) => {
    const scoped = getSessionRuntimeOrDeny(req, res, 'participant', 'manage_group');
    if (!scoped) return;

    const groupId = trimText(requestValue(req, 'groupId', 'jid'));
    if (!groupId) return jsonError(res, 400, 'groupId is required');

    try {
      await ensureLiveSession(scoped);
      const inviteCode = await scoped.session.revokeGroupInvite(groupId);
      invalidateGroupReadCaches(scoped.sessionInfo.sessionId);
      res.json({ success: true, message: 'Group invite revoked', data: { inviteCode: inviteCode || null, link: inviteCode ? `https://chat.whatsapp.com/${inviteCode}` : null } });
    } catch (error) {
      sendRouteError(res, error);
    }
  });

  router.post('/groups/leave', async (req, res) => {
    const scoped = getSessionRuntimeOrDeny(req, res, 'participant', 'view_groups');
    if (!scoped) return;

    const groupId = trimText(requestValue(req, 'groupId', 'jid'));
    if (!groupId) return jsonError(res, 400, 'groupId is required');

    try {
      await ensureLiveSession(scoped);
      await scoped.session.leaveGroup(groupId);
      invalidateGroupReadCaches(scoped.sessionInfo.sessionId);
      res.json({ success: true, message: 'Group left', data: { groupId: normalizeContactJid(groupId) } });
    } catch (error) {
      sendRouteError(res, error);
    }
  });

  router.post('/groups/join', async (req, res) => {
    const scoped = getSessionRuntimeOrDeny(req, res, 'participant', 'view_groups');
    if (!scoped) return;

    const code = extractInviteCode(requestValue(req, 'code', 'inviteCode', 'inviteLink'), 'chat.whatsapp.com/');
    const linkedGroupId = trimText(requestValue(req, 'groupId', 'jid'));
    const linkedParent = trimText(requestValue(req, 'linkedParent', 'communityId'));
    const fromCommunityLinkedGroup = req.body?.fromCommunityLinkedGroup === true
      || String(req.body?.fromCommunityLinkedGroup || '').trim().toLowerCase() === 'true';
    if (!code && !(fromCommunityLinkedGroup && linkedGroupId)) return jsonError(res, 400, 'code is required');

    try {
      if (!code && fromCommunityLinkedGroup && linkedGroupId) {
        return res.json(await joinCommunityLinkedGroup(scoped, req, linkedGroupId, linkedParent));
      }
      await ensureLiveSession(scoped);
      const groupId = await scoped.session.acceptGroupInvite(code);
      invalidateGroupReadCaches(scoped.sessionInfo.sessionId);
      res.json({ success: true, message: 'Group joined', data: { groupId: groupId ? normalizeContactJid(groupId) : null } });
    } catch (error) {
      if (fromCommunityLinkedGroup && linkedGroupId && /item-not-found|not found|does not exist/i.test(String(error?.message || ''))) {
        try {
          return res.json(await joinCommunityLinkedGroup(scoped, req, linkedGroupId, linkedParent));
        } catch (fallbackError) {
          return sendRouteError(res, fallbackError);
        }
      }
      sendRouteError(res, error);
    }
  });

  router.post('/groups/join-linked', async (req, res) => {
    const scoped = getSessionRuntimeOrDeny(req, res, 'participant', 'view_groups');
    if (!scoped) return;

    const groupId = trimText(requestValue(req, 'groupId', 'jid'));
    const linkedParent = trimText(requestValue(req, 'linkedParent', 'communityId'));
    if (!groupId) return jsonError(res, 400, 'groupId is required');

    try {
      return res.json(await joinCommunityLinkedGroup(scoped, req, groupId, linkedParent));
    } catch (error) {
      sendRouteError(res, error);
    }
  });

  router.get('/groups/:groupId/join-requests', async (req, res) => {
    const scoped = getSessionRuntimeOrDeny(req, res, 'participant', 'group_admin_actions');
    if (!scoped) return;

    try {
      await ensureLiveSession(scoped);
      return respondCachedThenRefresh(req, res, scoped.sessionInfo.sessionId, 'groups:join-requests', async () => {
        const data = await scoped.session.listGroupJoinRequests(req.params.groupId);
        return {
          success: true,
          data: normalizeJoinRequests(data, {
            normalizeContactJid,
            digitsOnly,
            trimText,
            readModel,
            sessionId: scoped.sessionInfo.sessionId,
          }),
        };
      });
    } catch (error) {
      sendRouteError(res, error);
    }
  });

  router.post('/groups/requests/update', async (req, res) => {
    await updateGroupJoinRequestsRoute(req, res);
  });

  router.post('/groups/subject', async (req, res) => {
    const scoped = getSessionRuntimeOrDeny(req, res, 'participant', 'manage_group');
    if (!scoped) return;

    const groupId = trimText(requestValue(req, 'groupId', 'jid'));
    const subject = trimText(requestValue(req, 'subject', 'name'));
    if (!groupId) return jsonError(res, 400, 'groupId is required');
    if (!subject) return jsonError(res, 400, 'subject is required');

    try {
      await ensureLiveSession(scoped);
      await scoped.session.updateGroupSubject(groupId, subject);
      invalidateGroupReadCaches(scoped.sessionInfo.sessionId);
      res.json({ success: true, message: 'Group subject updated', data: { groupId: normalizeContactJid(groupId), subject } });
    } catch (error) {
      sendRouteError(res, error);
    }
  });

  router.post('/groups/description', async (req, res) => {
    const scoped = getSessionRuntimeOrDeny(req, res, 'participant', 'manage_group');
    if (!scoped) return;

    const groupId = trimText(requestValue(req, 'groupId', 'jid'));
    const description = String(requestValue(req, 'description') || '');
    if (!groupId) return jsonError(res, 400, 'groupId is required');

    try {
      await ensureLiveSession(scoped);
      await scoped.session.updateGroupDescription(groupId, description);
      invalidateGroupReadCaches(scoped.sessionInfo.sessionId);
      res.json({ success: true, message: 'Group description updated', data: { groupId: normalizeContactJid(groupId), description: trimText(description) } });
    } catch (error) {
      sendRouteError(res, error);
    }
  });

  router.post('/groups/settings', async (req, res) => {
    const scoped = getSessionRuntimeOrDeny(req, res, 'participant', 'manage_group');
    if (!scoped) return;

    const groupId = trimText(requestValue(req, 'groupId', 'jid'));
    const setting = trimText(req.body?.setting);
    const value = parseBoolean(req.body?.value);
    if (!groupId) return jsonError(res, 400, 'groupId is required');
    if (!setting) return jsonError(res, 400, 'setting is required');

    try {
      await ensureLiveSession(scoped);
      await scoped.session.updateGroupSetting(groupId, setting, value);
      invalidateGroupReadCaches(scoped.sessionInfo.sessionId);
      res.json({ success: true, message: 'Group setting updated', data: { groupId: normalizeContactJid(groupId), setting, value } });
    } catch (error) {
      sendRouteError(res, error);
    }
  });
};
