const usersRoutes = require('./auth/users');
const accountRoutes = require('./auth/account');
const linksRoutes = require('./auth/links');
const securityRoutes = require('./auth/security');
const controlRoutes = require('./ui/control');
const automationRoutes = require('../automation/routes');
const whatsappRoutes = require('./whatsapp/router');
const whatsappToolsRoutes = require('./whatsapp/tools');
const { dashboardRouter } = require('./ui/ui');
const {
  isWhatsappRouteAllowedWhenUiDisabled,
  normalizeUserFeatures,
} = require('./core/user-features');

function requireWhatsappUiFeature(req, res, next) {
  const features = normalizeUserFeatures(req.authUser || {});
  if (features.ui || isWhatsappRouteAllowedWhenUiDisabled(req.method, req.originalUrl || req.path)) {
    return next();
  }
  return res.status(403).json({
    success: false,
    message: 'WhatsApp UI data access is disabled for this user',
  });
}

function mountBaseRoutes(app, rateLimit) {
  if (typeof rateLimit === 'function') {
    // Login/register buckets are keyed by IP only (see rate-limit.js) so
    // client-supplied token headers cannot bypass brute-force protection.
    const loginRateLimit = rateLimit(60000, 10, { keyByIpOnly: true });
    const registerRateLimit = rateLimit(60000, 5, { keyByIpOnly: true });
    const whatsappRateLimit = rateLimit(60000, 200);
    app.use((req, res, next) => {
      if (req.method === 'POST' && req.path === '/api/login') {
        return loginRateLimit(req, res, next);
      }
      if (req.method === 'POST' && req.path === '/api/register') {
        return registerRateLimit(req, res, next);
      }
      if (isWhatsappApiPath(req.path)) {
        return whatsappRateLimit(req, res, next);
      }
      return next();
    });
  }

  app.use('/api', usersRoutes);
  app.use('/api', linksRoutes);
  app.use('/api', controlRoutes);
  app.use('/api', accountRoutes);
  app.use('/api', whatsappToolsRoutes);
  app.use('/api', automationRoutes);
  app.use('/api', securityRoutes);
  app.use('/api', dashboardRouter);
}

module.exports = {
  mountBaseRoutes,
  mountAuthenticatedRoutes(app, Auth) {
    app.use('/api', Auth.api, requireWhatsappUiFeature, whatsappRoutes);
  },
  requireWhatsappUiFeature,
};

function isWhatsappApiPath(path) {
  const pathname = String(path || '').split('?')[0];
  return /^\/api\/(?:sessions|chats|contacts|groups|sync|communities|newsletters|invites|calls|bots|profile|privacy-settings|blocklist|business|send|status|bulk|messages)(?:\/|$)/.test(pathname)
    || /^\/api\/admin\/(?:recovery|debug)(?:\/|$)/.test(pathname);
}
