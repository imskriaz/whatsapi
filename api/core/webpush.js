const fs = require('fs');
const path = require('path');

function initializeWebPush({ rootDir = process.cwd(), logger = console } = {}) {
  let webpush = null;
  let publicKey = process.env.VAPID_PUBLIC_KEY || '';
  let privateKey = process.env.VAPID_PRIVATE_KEY || '';

  try {
    webpush = require('web-push');
    const vapidStorePath = path.join(rootDir, 'data', 'system', 'vapid.json');
    if ((!publicKey || !privateKey) && fs.existsSync(vapidStorePath)) {
      try {
        const persisted = JSON.parse(fs.readFileSync(vapidStorePath, 'utf8'));
        publicKey = publicKey || persisted.publicKey || '';
        privateKey = privateKey || persisted.privateKey || '';
      } catch {}
    }
    if (!publicKey || !privateKey) {
      const vapidKeys = webpush.generateVAPIDKeys();
      publicKey = vapidKeys.publicKey;
      privateKey = vapidKeys.privateKey;
      try {
        fs.mkdirSync(path.dirname(vapidStorePath), { recursive: true });
        fs.writeFileSync(vapidStorePath, JSON.stringify({
          publicKey,
          privateKey,
          generatedAt: Date.now(),
        }, null, 2));
      } catch {}
      logger.log?.('Generated VAPID keys and persisted fallback to data/system/vapid.json:');
      logger.log?.(`VAPID_PUBLIC_KEY=${publicKey}`);
      logger.log?.(`VAPID_PRIVATE_KEY=${privateKey}`);
    }
    webpush.setVapidDetails('mailto:admin@whatsapi.app', publicKey, privateKey);
  } catch (error) {
    logger.warn?.('web-push not available:', error.message);
  }

  return {
    webpush,
    publicKey,
    privateKey,
  };
}

module.exports = {
  initializeWebPush,
};
