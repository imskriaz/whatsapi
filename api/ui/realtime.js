const wsManager = require('../whatsapp/socket');
const { resolveCorsOrigin } = require('../core/security-config');

function initializeRealtime(server, { corsOrigin, webpush = null } = {}) {
  wsManager.initialize(server, {
    cors: { origin: resolveCorsOrigin(corsOrigin) },
  });
  if (webpush) wsManager.setWebpush(webpush);
  return wsManager;
}

module.exports = {
  initializeRealtime,
};
