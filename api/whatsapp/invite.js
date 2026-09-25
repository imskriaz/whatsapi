module.exports = function registerInviteRoutes(router, deps) {
  const {
    getSessionRuntimeOrDeny,
    getInviteMessageOrDeny,
    respondCachedThenRefresh,
    requestValue,
    trimText,
    jsonError,
    sendRouteError,
    ensureSessionReady,
    normalizeInviteKind,
    extractInviteCode,
    normalizeGroupMetadata,
    normalizeCommunityMetadata,
    normalizeContactJid,
    invalidateGroupReadCaches,
    invalidateCommunityReadCaches,
  } = deps;

  async function ensureLiveSession(scoped, timeoutMs = 20000) {
    await ensureSessionReady(scoped?.session, { timeoutMs });
  }

  router.post('/invites/info', async (req, res) => {
    const scoped = getSessionRuntimeOrDeny(req, res, 'viewer', 'view_groups');
    if (!scoped) return;

    const kind = normalizeInviteKind(requestValue(req, 'kind', 'type', 'resourceType'));
    const code = extractInviteCode(requestValue(req, 'code', 'inviteCode', 'inviteLink'), 'chat.whatsapp.com/');
    if (!kind) return jsonError(res, 400, 'kind must be group or community');
    if (!code) return jsonError(res, 400, 'code is required');

    try {
      await ensureLiveSession(scoped);
      return respondCachedThenRefresh(req, res, scoped.sessionInfo.sessionId, 'invites:info', async () => {
        if (kind === 'group') {
          const metadata = await scoped.session.getGroupInviteInfo(code);
          return { success: true, data: normalizeGroupMetadata(scoped.sessionInfo, req.authUser, metadata) };
        }

        const metadata = await scoped.session.getCommunityInviteInfo(code);
        let linkedGroups = [];
        try {
          const linked = await scoped.session.getCommunityLinkedGroups(metadata?.id || code);
          linkedGroups = Array.isArray(linked?.linkedGroups) ? linked.linkedGroups : [];
        } catch {}
        const community = normalizeCommunityMetadata(scoped.sessionInfo, req.authUser, metadata, linkedGroups);
        return { success: true, data: community };
      });
    } catch (error) {
      sendRouteError(res, error);
    }
  });

  router.post('/invites/v4', async (req, res) => {
    const kind = normalizeInviteKind(requestValue(req, 'kind', 'type', 'resourceType'));
    const action = trimText(requestValue(req, 'action')).toLowerCase();
    if (!kind) return jsonError(res, 400, 'kind must be group or community');
    if (!['accept', 'revoke'].includes(action)) return jsonError(res, 400, 'action must be accept or revoke');

    if (action === 'accept') {
      const scoped = getInviteMessageOrDeny(req, res, kind);
      if (!scoped) return;

      try {
        await ensureLiveSession(scoped);
        const jid = kind === 'group'
          ? await scoped.session.acceptGroupInviteV4(scoped.invite.key, scoped.invite.inviteMessage)
          : await scoped.session.acceptCommunityInviteV4(scoped.invite.key, scoped.invite.inviteMessage);
        if (kind === 'group') {
          invalidateGroupReadCaches(scoped.sessionInfo.sessionId);
        } else {
          invalidateCommunityReadCaches(scoped.sessionInfo.sessionId);
        }
        return res.json({
          success: true,
          message: kind === 'group' ? 'Group invite accepted' : 'Community invite accepted',
          data: {
            jid: normalizeContactJid(jid || scoped.inviteJid),
            messageId: scoped.messageId,
            from: normalizeContactJid(scoped.invite.key?.remoteJid),
          },
        });
      } catch (error) {
        return sendRouteError(res, error);
      }
    }

    const scoped = getSessionRuntimeOrDeny(req, res, 'participant', 'group_admin_actions');
    if (!scoped) return;

    const targetJid = trimText(requestValue(req, 'jid', kind === 'group' ? 'groupId' : 'communityId'));
    const invitedJid = trimText(requestValue(req, 'invitedJid', 'participantJid', 'userJid'));
    if (!targetJid) return jsonError(res, 400, 'jid is required');
    if (!invitedJid) return jsonError(res, 400, 'invitedJid is required');

    try {
      await ensureLiveSession(scoped);
      const revoked = kind === 'group'
        ? await scoped.session.revokeGroupInviteV4(targetJid, invitedJid)
        : await scoped.session.revokeCommunityInviteV4(targetJid, invitedJid);
      if (kind === 'group') {
        invalidateGroupReadCaches(scoped.sessionInfo.sessionId);
      } else {
        invalidateCommunityReadCaches(scoped.sessionInfo.sessionId);
      }
      return res.json({
        success: true,
        message: kind === 'group' ? 'Group invite revoked' : 'Community invite revoked',
        data: {
          jid: normalizeContactJid(targetJid),
          invitedJid: normalizeContactJid(invitedJid),
          revoked: !!revoked,
        },
      });
    } catch (error) {
      return sendRouteError(res, error);
    }
  });
};
