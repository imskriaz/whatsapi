const {
  normalizeJoinRequests,
  buildCommunityData,
} = require('./community-service');

const COMMUNITY_LIVE_LIST_TIMEOUT_MS = 15000;

module.exports = function registerCommunityRoutes(router, deps) {
  const {
    getSessionRuntimeOrDeny,
    respondCachedThenRefresh,
    requestValue,
    trimText,
    jsonError,
    sendRouteError,
    ensureSessionReady,
    normalizeCommunityMetadata,
    normalizeGroupMetadata,
    normalizeContactJid,
    extractInviteCode,
    parseBoolean,
    normalizeParticipantList,
    invalidateCommunityReadCaches,
    invalidateGroupReadCaches,
    digitsOnly,
    readModel,
  } = deps;

  function isGroupScopedMagicLink(req) {
    const type = String(req.authUser?.magicResourceType || '').trim().toLowerCase();
    return !!(req.authUser?.magicMode && req.authUser?.magicResourceId && (type === 'group' || type === 'groups'));
  }

  function listRetainedCommunities(scoped, req) {
    if (typeof readModel?.listCommunities !== 'function') return [];
    return readModel.listCommunities({
      sessionId: scoped.sessionInfo.sessionId,
      user: req.authUser,
    });
  }

  function communityListPayload(communities, extras = {}) {
    return {
      success: true,
      data: {
        communities: Array.isArray(communities) ? communities : [],
        ...extras,
      },
    };
  }

  function staleCommunityListPayload(communities, warning) {
    return {
      ...communityListPayload(communities, { stale: true }),
      warning: warning || 'Live community sync failed; returned retained community data.',
    };
  }

  function normalizedCommunityGroups(community) {
    return [
      ...(Array.isArray(community?.groups) ? community.groups : []),
      ...(Array.isArray(community?.linkedGroups) ? community.linkedGroups : []),
      ...(Array.isArray(community?.subgroups) ? community.subgroups : []),
    ].filter((group, index, all) => {
      const id = String(group?.id || '').trim();
      return id && all.findIndex((candidate) => String(candidate?.id || '').trim() === id) === index;
    });
  }

  function shouldRefreshThinCommunityGroups(community) {
    if (!community || typeof community !== 'object') return false;
    const groups = normalizedCommunityGroups(community);
    if (groups.length > 1) return false;
    const communityId = trimText(community?.id || community?.communityId);
    const announcementId = trimText(community?.announcementGroup || community?.announcementId);
    const onlyGroupId = trimText(groups[0]?.id);
    if (!communityId && !announcementId) return false;
    if (!groups.length) return true;
    return !!(onlyGroupId && (onlyGroupId === announcementId || onlyGroupId === communityId));
  }

  async function withTimeout(task, timeoutMs, label) {
    let timeoutHandle = null;
    try {
      return await Promise.race([
        Promise.resolve(task),
        new Promise((_, reject) => {
          timeoutHandle = setTimeout(() => {
            const error = new Error(`${label} timed out after ${timeoutMs}ms`);
            error.code = 'ETIMEDOUT';
            reject(error);
          }, timeoutMs);
        }),
      ]);
    } finally {
      if (timeoutHandle) clearTimeout(timeoutHandle);
    }
  }

  async function loadCommunityListPayload(scoped, req, retainedCommunities = null) {
    let retained = Array.isArray(retainedCommunities)
      ? retainedCommunities
      : listRetainedCommunities(scoped, req);
    try {
      if (!retained.length && !req.authUser?.magicMode && typeof scoped.session?.syncParticipatingResources === 'function') {
        await withTimeout(
          scoped.session.syncParticipatingResources({ reason: 'communities:list-empty' }),
          COMMUNITY_LIVE_LIST_TIMEOUT_MS,
          'Participating group sync'
        );
        invalidateGroupReadCaches(scoped.sessionInfo.sessionId);
        invalidateCommunityReadCaches(scoped.sessionInfo.sessionId);
        retained = listRetainedCommunities(scoped, req);
      }
      const liveRows = await withTimeout(
        fetchLiveCommunityList(scoped, req),
        COMMUNITY_LIVE_LIST_TIMEOUT_MS,
        'Live community sync'
      );
      return communityListPayload(liveRows.length ? liveRows : retained);
    } catch (error) {
      const message = String(error?.message || '').trim();
      return staleCommunityListPayload(
        retained,
        message
          ? `Live community sync failed; returned retained community data. ${message}`
          : 'Live community sync failed; returned retained community data.'
      );
    }
  }

  async function ensureCommunitySessionReady(scoped) {
    try {
      await ensureSessionReady(scoped?.session, { timeoutMs: 15000 });
      return true;
    } catch {}
    return !!scoped?.session?.isConnected;
  }

  async function fetchLiveCommunityList(scoped, req) {
    const communities = await scoped.session.listCommunities();
    const rows = await Promise.all(Object.values(communities || {}).map(async (community) => {
      let linkedGroups = [];
      try {
        const linked = await scoped.session.getCommunityLinkedGroups(community.id);
        linkedGroups = Array.isArray(linked?.linkedGroups) ? linked.linkedGroups : [];
      } catch {}
      return normalizeCommunityMetadata(scoped.sessionInfo, req.authUser, community, linkedGroups);
    }));
    const projectedRows = typeof readModel?.listCommunities === 'function'
      ? readModel.listCommunities({ sessionId: scoped.sessionInfo.sessionId, user: req.authUser })
      : [];
    const merged = new Map();
    for (const community of projectedRows || []) {
      if (community?.id) merged.set(community.id, community);
    }
    for (const community of rows) {
      const existing = merged.get(community.id) || {};
      const existingGroups = Array.isArray(existing.subgroups) ? existing.subgroups : [];
      const liveGroups = Array.isArray(community.subgroups) ? community.subgroups : [];
      const liveName = trimText(community.name || community.subject);
      const existingName = trimText(existing.name || existing.subject);
      const weakLiveName = !liveName || liveName === community.id;
      const name = weakLiveName ? (existingName || liveName || community.id) : liveName;
      merged.set(community.id, {
        ...existing,
        ...community,
        name,
        subject: name,
        subgroups: liveGroups.length ? liveGroups : existingGroups,
        linkedGroups: liveGroups.length ? liveGroups : (Array.isArray(existing.linkedGroups) ? existing.linkedGroups : existingGroups),
        groups: liveGroups.length ? liveGroups : (Array.isArray(existing.groups) ? existing.groups : existingGroups),
        announcementGroup: community.announcementGroup || existing.announcementGroup || null,
        announcementId: community.announcementId || existing.announcementId || null,
      });
    }
    const allRows = [...merged.values()];
    return typeof readModel?.filterCommunitiesForAccess === 'function'
      ? readModel.filterCommunitiesForAccess({
        sessionId: scoped.sessionInfo.sessionId,
        user: req.authUser,
        communities: allRows,
      })
      : allRows;
  }

  async function sendCommunityList(req, res) {
    const scoped = getSessionRuntimeOrDeny(req, res, 'viewer', 'view_groups');
    if (!scoped) return;
    if (isGroupScopedMagicLink(req)) {
      return jsonError(res, 403, 'Communities are not available from this scoped magic link');
    }

    try {
      const retainedCommunities = listRetainedCommunities(scoped, req);
      if (!scoped.session.isConnected) {
        if (retainedCommunities.length) {
          return res.json(communityListPayload(retainedCommunities));
        }
        if (!(await ensureCommunitySessionReady(scoped))) {
          return res.json(communityListPayload(retainedCommunities));
        }
        return res.json(await loadCommunityListPayload(scoped, req, retainedCommunities));
      }

      return respondCachedThenRefresh(req, res, scoped.sessionInfo.sessionId, 'communities:list', async () => {
        return loadCommunityListPayload(scoped, req, retainedCommunities);
      }, {
        immediatePayload: retainedCommunities.length
          ? communityListPayload(retainedCommunities)
          : null,
      });
    } catch (error) {
      try {
        const communities = listRetainedCommunities(scoped, req);
        return res.json(staleCommunityListPayload(communities));
      } catch {}
      sendRouteError(res, error);
    }
  }

  async function updateCommunityJoinRequestsRoute(req, res, actionOverride = '') {
    const scoped = getSessionRuntimeOrDeny(req, res, 'participant', 'group_admin_actions');
    if (!scoped) return;

    const communityJid = trimText(requestValue(req, 'jid', 'communityId'));
    const participants = normalizeParticipantList(req.body?.participants || req.body?.jids);
    const action = trimText(actionOverride || req.body?.action).toLowerCase();
    if (!communityJid) return jsonError(res, 400, 'jid is required');
    if (!participants.length) return jsonError(res, 400, 'participants must contain at least one entry');
    if (!['approve', 'reject'].includes(action)) return jsonError(res, 400, 'action must be approve or reject');

    try {
      await ensureSessionReady(scoped.session, { timeoutMs: 20000 });
      const data = await scoped.session.updateCommunityJoinRequests(communityJid, participants, action);
      invalidateCommunityReadCaches(scoped.sessionInfo.sessionId);
      res.json({ success: true, message: 'Community join requests updated', data });
    } catch (error) {
      sendRouteError(res, error);
    }
  }

  router.post('/communities', sendCommunityList);
  router.get('/communities', sendCommunityList);

  router.post('/communities/metadata', async (req, res) => {
    const scoped = getSessionRuntimeOrDeny(req, res, 'viewer', 'view_groups');
    if (!scoped) return;

    const communityJid = trimText(requestValue(req, 'jid', 'groupId', 'communityId'));
    if (!communityJid) return jsonError(res, 400, 'jid is required');

    try {
      if (!scoped.session.isConnected && typeof readModel?.getCommunityInfo === 'function') {
        const community = readModel.getCommunityInfo({
          sessionId: scoped.sessionInfo.sessionId,
          user: req.authUser,
          communityJid,
        });
        if (community) {
          return res.json({ success: true, data: community });
        }
        if (!(await ensureCommunitySessionReady(scoped))) {
          return res.json({ success: true, data: community });
        }
        const liveCommunity = await buildCommunityData(scoped, req, communityJid, null, { normalizeCommunityMetadata });
        return res.json({ success: true, data: liveCommunity });
      }
      return respondCachedThenRefresh(req, res, scoped.sessionInfo.sessionId, 'communities:metadata', async () => {
        const community = await buildCommunityData(scoped, req, communityJid, null, { normalizeCommunityMetadata });
        return { success: true, data: community };
      });
    } catch (error) {
      sendRouteError(res, error);
    }
  });

  router.post('/communities/linked', async (req, res) => {
    const scoped = getSessionRuntimeOrDeny(req, res, 'viewer', 'view_groups');
    if (!scoped) return;
    if (isGroupScopedMagicLink(req)) {
      return jsonError(res, 403, 'Communities are not available from this scoped magic link');
    }

    const communityJid = trimText(requestValue(req, 'jid', 'groupId', 'communityId'));
    if (!communityJid) return jsonError(res, 400, 'jid is required');

    try {
      if (!scoped.session.isConnected && typeof readModel?.getCommunityInfo === 'function') {
        const community = readModel.getCommunityInfo({
          sessionId: scoped.sessionInfo.sessionId,
          user: req.authUser,
          communityJid,
        });
        if (community && !shouldRefreshThinCommunityGroups(community)) {
          return res.json({
            success: true,
            data: {
              community,
              communityJid: normalizeContactJid(community?.id || communityJid),
              isCommunity: !!community,
              announcementGroup: community?.announcementGroup || null,
              announcementId: community?.announcementId || null,
              groups: community?.groups || [],
              linkedGroups: community?.linkedGroups || [],
              subgroups: community?.subgroups || [],
            },
          });
        }
        if (!(await ensureCommunitySessionReady(scoped))) {
          return res.json({
            success: true,
            data: {
              community: community || null,
              communityJid: normalizeContactJid(community?.id || communityJid),
              isCommunity: !!community,
              announcementGroup: community?.announcementGroup || null,
              announcementId: community?.announcementId || null,
              groups: community?.groups || [],
              linkedGroups: community?.linkedGroups || [],
              subgroups: community?.subgroups || [],
            },
          });
        }
        const linked = await scoped.session.getCommunityLinkedGroups(communityJid);
        const resolvedCommunityJid = linked?.communityJid || communityJid;
        let liveCommunity = null;
        try {
          liveCommunity = typeof readModel?.getCommunityInfo === 'function'
            ? readModel.getCommunityInfo({
              sessionId: scoped.sessionInfo.sessionId,
              user: req.authUser,
              communityJid: resolvedCommunityJid,
            })
            : null;
        } catch {}
        if (!liveCommunity) {
          liveCommunity = normalizeCommunityMetadata(
            scoped.sessionInfo,
            req.authUser,
            { id: resolvedCommunityJid },
            Array.isArray(linked?.linkedGroups) ? linked.linkedGroups : []
          );
        }
        return res.json({
          success: true,
          data: {
            community: liveCommunity,
            communityJid: normalizeContactJid(linked?.communityJid || liveCommunity?.id || communityJid),
            isCommunity: !!linked?.isCommunity || !!liveCommunity,
            announcementGroup: liveCommunity?.announcementGroup || null,
            announcementId: liveCommunity?.announcementId || null,
            groups: liveCommunity?.groups || [],
            linkedGroups: liveCommunity?.linkedGroups || [],
            subgroups: liveCommunity?.subgroups || [],
          },
        });
      }
      return respondCachedThenRefresh(req, res, scoped.sessionInfo.sessionId, 'communities:linked', async () => {
        const linked = await scoped.session.getCommunityLinkedGroups(communityJid);
        const resolvedCommunityJid = linked?.communityJid || communityJid;
        let community = null;
        try {
          community = typeof readModel?.getCommunityInfo === 'function'
            ? readModel.getCommunityInfo({
              sessionId: scoped.sessionInfo.sessionId,
              user: req.authUser,
              communityJid: resolvedCommunityJid,
            })
            : null;
        } catch {}
        if (!community) {
          community = normalizeCommunityMetadata(
            scoped.sessionInfo,
            req.authUser,
            { id: resolvedCommunityJid },
            Array.isArray(linked?.linkedGroups) ? linked.linkedGroups : []
          );
        }
        return {
          success: true,
          data: {
            community,
            communityJid: normalizeContactJid(linked?.communityJid || community.id || communityJid),
            isCommunity: !!linked?.isCommunity,
            announcementGroup: community.announcementGroup,
            announcementId: community.announcementId,
            groups: community.groups,
            linkedGroups: community.linkedGroups,
            subgroups: community.subgroups,
          },
        };
      });
    } catch (error) {
      sendRouteError(res, error);
    }
  });

  router.post('/communities/invite', async (req, res) => {
    const scoped = getSessionRuntimeOrDeny(req, res, 'viewer', 'view_groups');
    if (!scoped) return;

    const communityJid = trimText(requestValue(req, 'jid', 'communityId'));
    if (!communityJid) return jsonError(res, 400, 'jid is required');

    try {
      await ensureSessionReady(scoped.session, { timeoutMs: 20000 });
      const inviteCode = await scoped.session.getCommunityInviteCode(communityJid);
      res.json({ success: true, data: { inviteCode: inviteCode || null, link: inviteCode ? `https://chat.whatsapp.com/${inviteCode}` : null } });
    } catch (error) {
      sendRouteError(res, error);
    }
  });

  router.post('/communities/revoke', async (req, res) => {
    const scoped = getSessionRuntimeOrDeny(req, res, 'participant', 'group_admin_actions');
    if (!scoped) return;

    const communityJid = trimText(requestValue(req, 'jid', 'communityId'));
    if (!communityJid) return jsonError(res, 400, 'jid is required');

    try {
      await ensureSessionReady(scoped.session, { timeoutMs: 20000 });
      const inviteCode = await scoped.session.revokeCommunityInvite(communityJid);
      invalidateCommunityReadCaches(scoped.sessionInfo.sessionId);
      res.json({
        success: true,
        message: 'Community invite refreshed',
        data: {
          inviteCode: inviteCode || null,
          link: inviteCode ? `https://chat.whatsapp.com/${inviteCode}` : null,
        },
      });
    } catch (error) {
      sendRouteError(res, error);
    }
  });

  router.post('/communities/info', async (req, res) => {
    const scoped = getSessionRuntimeOrDeny(req, res, 'viewer', 'view_groups');
    if (!scoped) return;

    const code = extractInviteCode(requestValue(req, 'code', 'inviteCode', 'inviteLink'), 'chat.whatsapp.com/');
    if (!code) return jsonError(res, 400, 'code is required');

    try {
      await ensureSessionReady(scoped.session, { timeoutMs: 20000 });
      return respondCachedThenRefresh(req, res, scoped.sessionInfo.sessionId, 'communities:info', async () => {
        const metadata = await scoped.session.getCommunityInviteInfo(code);
        const community = await buildCommunityData(scoped, req, metadata, null, { normalizeCommunityMetadata });
        return {
          success: true,
          data: {
            inviteCode: code,
            inviteLink: `https://chat.whatsapp.com/${code}`,
            community,
          },
        };
      });
    } catch (error) {
      sendRouteError(res, error);
    }
  });

  router.post('/communities/leave', async (req, res) => {
    const scoped = getSessionRuntimeOrDeny(req, res, 'participant', 'view_groups');
    if (!scoped) return;

    const communityJid = trimText(requestValue(req, 'jid', 'communityId'));
    if (!communityJid) return jsonError(res, 400, 'jid is required');

    try {
      await ensureSessionReady(scoped.session, { timeoutMs: 20000 });
      await scoped.session.leaveCommunity(communityJid);
      invalidateCommunityReadCaches(scoped.sessionInfo.sessionId);
      res.json({ success: true, message: 'Community left', data: { jid: normalizeContactJid(communityJid) } });
    } catch (error) {
      sendRouteError(res, error);
    }
  });

  router.post('/communities/create', async (req, res) => {
    const scoped = getSessionRuntimeOrDeny(req, res, 'participant', 'create_group');
    if (!scoped) return;

    const subject = trimText(requestValue(req, 'subject', 'name'));
    const description = String(requestValue(req, 'description') || '');
    if (!subject) return jsonError(res, 400, 'subject is required');

    try {
      await ensureSessionReady(scoped.session, { timeoutMs: 20000 });
      const metadata = await scoped.session.createCommunity(subject, description);
      invalidateCommunityReadCaches(scoped.sessionInfo.sessionId);
      res.json({ success: true, message: 'Community created', data: metadata ? normalizeCommunityMetadata(scoped.sessionInfo, req.authUser, metadata, []) : null });
    } catch (error) {
      sendRouteError(res, error);
    }
  });

  router.post('/communities/subgroup', async (req, res) => {
    const scoped = getSessionRuntimeOrDeny(req, res, 'participant', 'group_admin_actions');
    if (!scoped) return;

    const communityJid = trimText(requestValue(req, 'jid', 'communityId'));
    const subject = trimText(requestValue(req, 'subject', 'name'));
    const participants = normalizeParticipantList(req.body?.participants);
    if (!communityJid) return jsonError(res, 400, 'jid is required');
    if (!subject) return jsonError(res, 400, 'subject is required');

    try {
      await ensureSessionReady(scoped.session, { timeoutMs: 20000 });
      const metadata = await scoped.session.createCommunityGroup(communityJid, subject, participants);
      invalidateCommunityReadCaches(scoped.sessionInfo.sessionId);
      invalidateGroupReadCaches(scoped.sessionInfo.sessionId);
      res.json({
        success: true,
        message: 'Community subgroup created',
        data: metadata ? normalizeGroupMetadata(scoped.sessionInfo, req.authUser, metadata) : null,
      });
    } catch (error) {
      sendRouteError(res, error);
    }
  });

  router.post('/communities/link', async (req, res) => {
    const scoped = getSessionRuntimeOrDeny(req, res, 'participant', 'group_admin_actions');
    if (!scoped) return;

    const communityJid = trimText(requestValue(req, 'jid', 'communityId'));
    const groupId = trimText(requestValue(req, 'groupId', 'linkedGroupId', 'targetGroupId'));
    if (!communityJid) return jsonError(res, 400, 'jid is required');
    if (!groupId) return jsonError(res, 400, 'groupId is required');

    try {
      await ensureSessionReady(scoped.session, { timeoutMs: 20000 });
      await scoped.session.linkCommunityGroup(communityJid, groupId);
      invalidateCommunityReadCaches(scoped.sessionInfo.sessionId);
      invalidateGroupReadCaches(scoped.sessionInfo.sessionId);
      res.json({
        success: true,
        message: 'Group linked to community',
        data: {
          communityJid: normalizeContactJid(communityJid),
          groupId: normalizeContactJid(groupId),
        },
      });
    } catch (error) {
      sendRouteError(res, error);
    }
  });

  router.post('/communities/unlink', async (req, res) => {
    const scoped = getSessionRuntimeOrDeny(req, res, 'participant', 'group_admin_actions');
    if (!scoped) return;

    const communityJid = trimText(requestValue(req, 'jid', 'communityId'));
    const groupId = trimText(requestValue(req, 'groupId', 'linkedGroupId', 'targetGroupId'));
    if (!communityJid) return jsonError(res, 400, 'jid is required');
    if (!groupId) return jsonError(res, 400, 'groupId is required');

    try {
      await ensureSessionReady(scoped.session, { timeoutMs: 20000 });
      await scoped.session.unlinkCommunityGroup(communityJid, groupId);
      invalidateCommunityReadCaches(scoped.sessionInfo.sessionId);
      invalidateGroupReadCaches(scoped.sessionInfo.sessionId);
      res.json({
        success: true,
        message: 'Group unlinked from community',
        data: {
          communityJid: normalizeContactJid(communityJid),
          groupId: normalizeContactJid(groupId),
        },
      });
    } catch (error) {
      sendRouteError(res, error);
    }
  });

  router.post('/communities/requests', async (req, res) => {
    const scoped = getSessionRuntimeOrDeny(req, res, 'participant', 'group_admin_actions');
    if (!scoped) return;

    const communityJid = trimText(requestValue(req, 'jid', 'communityId'));
    if (!communityJid) return jsonError(res, 400, 'jid is required');

    try {
      await ensureSessionReady(scoped.session, { timeoutMs: 20000 });
      return respondCachedThenRefresh(req, res, scoped.sessionInfo.sessionId, 'communities:requests', async () => {
        const data = await scoped.session.listCommunityJoinRequests(communityJid);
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

  router.post('/communities/requests/update', async (req, res) => {
    await updateCommunityJoinRequestsRoute(req, res);
  });

  router.post('/communities/participants', async (req, res) => {
    const scoped = getSessionRuntimeOrDeny(req, res, 'participant', 'group_admin_actions');
    if (!scoped) return;

    const communityJid = trimText(requestValue(req, 'jid', 'communityId'));
    const participants = normalizeParticipantList(req.body?.participants || req.body?.jids);
    const action = trimText(req.body?.action).toLowerCase();
    if (!communityJid) return jsonError(res, 400, 'jid is required');
    if (!participants.length) return jsonError(res, 400, 'participants must contain at least one entry');
    if (!['add', 'remove'].includes(action)) return jsonError(res, 400, 'action must be add or remove');

    try {
      await ensureSessionReady(scoped.session, { timeoutMs: 20000 });
      const data = await scoped.session.updateCommunityParticipants(communityJid, participants, action);
      invalidateCommunityReadCaches(scoped.sessionInfo.sessionId);
      res.json({ success: true, message: 'Community participants updated', data });
    } catch (error) {
      sendRouteError(res, error);
    }
  });

  router.post('/communities/subject', async (req, res) => {
    const scoped = getSessionRuntimeOrDeny(req, res, 'participant', 'group_admin_actions');
    if (!scoped) return;

    const communityJid = trimText(requestValue(req, 'jid', 'communityId'));
    const subject = trimText(requestValue(req, 'subject', 'name'));
    if (!communityJid) return jsonError(res, 400, 'jid is required');
    if (!subject) return jsonError(res, 400, 'subject is required');

    try {
      await ensureSessionReady(scoped.session, { timeoutMs: 20000 });
      await scoped.session.updateCommunitySubject(communityJid, subject);
      invalidateCommunityReadCaches(scoped.sessionInfo.sessionId);
      res.json({ success: true, message: 'Community subject updated', data: { jid: normalizeContactJid(communityJid), subject } });
    } catch (error) {
      sendRouteError(res, error);
    }
  });

  router.post('/communities/description', async (req, res) => {
    const scoped = getSessionRuntimeOrDeny(req, res, 'participant', 'group_admin_actions');
    if (!scoped) return;

    const communityJid = trimText(requestValue(req, 'jid', 'communityId'));
    const description = String(requestValue(req, 'description') || '');
    if (!communityJid) return jsonError(res, 400, 'jid is required');

    try {
      await ensureSessionReady(scoped.session, { timeoutMs: 20000 });
      await scoped.session.updateCommunityDescription(communityJid, description);
      invalidateCommunityReadCaches(scoped.sessionInfo.sessionId);
      res.json({
        success: true,
        message: 'Community description updated',
        data: {
          jid: normalizeContactJid(communityJid),
          description: trimText(description),
        },
      });
    } catch (error) {
      sendRouteError(res, error);
    }
  });

  router.post('/communities/settings', async (req, res) => {
    const scoped = getSessionRuntimeOrDeny(req, res, 'participant', 'group_admin_actions');
    if (!scoped) return;

    const communityJid = trimText(requestValue(req, 'jid', 'communityId'));
    const setting = trimText(req.body?.setting);
    const value = parseBoolean(req.body?.value);
    if (!communityJid) return jsonError(res, 400, 'jid is required');
    if (!setting) return jsonError(res, 400, 'setting is required');

    try {
      await ensureSessionReady(scoped.session, { timeoutMs: 20000 });
      await scoped.session.updateCommunitySetting(communityJid, setting, value);
      invalidateCommunityReadCaches(scoped.sessionInfo.sessionId);
      res.json({
        success: true,
        message: 'Community setting updated',
        data: {
          jid: normalizeContactJid(communityJid),
          setting,
          value,
        },
      });
    } catch (error) {
      sendRouteError(res, error);
    }
  });

  router.post('/communities/ephemeral', async (req, res) => {
    const scoped = getSessionRuntimeOrDeny(req, res, 'participant', 'group_admin_actions');
    if (!scoped) return;

    const communityJid = trimText(requestValue(req, 'jid', 'communityId'));
    const duration = Number(requestValue(req, 'duration', 'expiration'));
    if (!communityJid) return jsonError(res, 400, 'jid is required');
    if (!Number.isFinite(duration) || duration < 0) return jsonError(res, 400, 'duration must be a non-negative number');

    try {
      await ensureSessionReady(scoped.session, { timeoutMs: 20000 });
      await scoped.session.setCommunityEphemeral(communityJid, duration);
      invalidateCommunityReadCaches(scoped.sessionInfo.sessionId);
      res.json({
        success: true,
        message: 'Community disappearing message setting updated',
        data: {
          jid: normalizeContactJid(communityJid),
          duration,
        },
      });
    } catch (error) {
      sendRouteError(res, error);
    }
  });

  router.post('/communities/join', async (req, res) => {
    const scoped = getSessionRuntimeOrDeny(req, res, 'participant', 'view_groups');
    if (!scoped) return;

    const code = extractInviteCode(requestValue(req, 'code', 'inviteCode', 'inviteLink'), 'chat.whatsapp.com/');
    if (!code) return jsonError(res, 400, 'code is required');

    try {
      await ensureSessionReady(scoped.session, { timeoutMs: 20000 });
      const jid = await scoped.session.acceptCommunityInvite(code);
      invalidateCommunityReadCaches(scoped.sessionInfo.sessionId);
      res.json({ success: true, message: 'Community joined', data: { jid: jid ? normalizeContactJid(jid) : null } });
    } catch (error) {
      sendRouteError(res, error);
    }
  });
};
