const Access = require('../core/access');

module.exports = function registerCallRoutes(router, deps) {
  const {
    getSessionInfoOrDeny,
    requestValue,
    trimText,
    jsonError,
    readModel,
  } = deps;

  function readRouteStatus(error) {
    const message = String(error?.message || '');
    if (/access denied/i.test(message)) return 403;
    if (/session data not found|session not found|not found/i.test(message)) return 404;
    return 500;
  }

  function sendCallList(req, res) {
    const sessionInfo = getSessionInfoOrDeny(req, res, 'viewer', 'read_messages');
    if (!sessionInfo) return;
    if (req.authUser?.magicMode && Access.normalizeMagicLinkRole(req.authUser.role) === 'public') {
      return jsonError(res, 403, 'Calls are hidden for public links');
    }

    const limit = Math.min(Math.max(parseInt(requestValue(req, 'limit'), 10) || 20, 1), 100);
    const offset = Math.max(parseInt(requestValue(req, 'offset'), 10) || 0, 0);
    try {
      const data = readModel.listCalls({
        sessionId: sessionInfo.sessionId,
        user: req.authUser,
        limit,
        offset,
      });
      res.json({ success: true, data });
    } catch (error) {
      jsonError(res, readRouteStatus(error), error.message);
    }
  }

  router.post('/calls', sendCallList);
  router.get('/calls', sendCallList);

  router.post('/calls/for-chat', (req, res) => {
    const sessionInfo = getSessionInfoOrDeny(req, res, 'viewer', 'read_messages');
    if (!sessionInfo) return;
    if (req.authUser?.magicMode && Access.normalizeMagicLinkRole(req.authUser.role) === 'public') {
      return jsonError(res, 403, 'Calls are hidden for public links');
    }

    const chatId = trimText(requestValue(req, 'chatId', 'jid'));
    const limit = Math.min(Math.max(parseInt(requestValue(req, 'limit'), 10) || 50, 1), 100);
    if (!chatId) return jsonError(res, 400, 'chatId is required');

    try {
      const data = readModel.listCallsForChat({
        sessionId: sessionInfo.sessionId,
        user: req.authUser,
        chatId,
        limit,
      });
      res.json({ success: true, data });
    } catch (error) {
      jsonError(res, readRouteStatus(error), error.message);
    }
  });
};
