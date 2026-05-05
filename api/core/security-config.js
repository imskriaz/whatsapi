const crypto = require('crypto');

const PLACEHOLDER_SECRETS = new Set([
  '',
  'your_api_key_here',
  'your_master_api_key_here',
  'change_me',
  'changeme',
  'secret',
  'securepassword123',
  'whatsapi_default_secret_change_me',
]);

function normalizeSecret(value) {
  return String(value || '').split('#')[0].trim();
}

function isProduction() {
  return String(process.env.NODE_ENV || '').trim().toLowerCase() === 'production';
}

function isStrongSecret(value, { minLength = 32 } = {}) {
  const secret = normalizeSecret(value);
  if (secret.length < minLength) return false;
  if (PLACEHOLDER_SECRETS.has(secret.toLowerCase())) return false;
  if (/^\d+$/.test(secret)) return false;
  if (/^(.)\1+$/.test(secret)) return false;
  return true;
}

function getMasterApiKey() {
  const key = normalizeSecret(process.env.API_KEY);
  return isStrongSecret(key) ? key : '';
}

function getMagicLinkSecret() {
  const explicit = normalizeSecret(process.env.MAGIC_LINK_SECRET);
  if (isStrongSecret(explicit)) return explicit;

  const masterKey = getMasterApiKey();
  if (masterKey) return masterKey;

  if (isProduction()) {
    throw new Error('MAGIC_LINK_SECRET must be set to a strong 32+ character secret in production.');
  }

  return crypto.createHash('sha256').update('whatsapi development magic link secret').digest('hex');
}

function resolveCorsOrigin(input = process.env.CORS_ORIGIN) {
  const raw = String(input || '').trim();
  if (!raw) return isProduction() ? false : true;
  if (raw === '*') return isProduction() && process.env.ALLOW_INSECURE_CORS !== 'true' ? false : '*';
  return raw
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

function installSecurityGuards(app) {
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    next();
  });

  app.use((req, res, next) => {
    const path = String(req.path || '').replace(/\\/g, '/').toLowerCase();
    const sensitiveRoot = /^\/(?:\.git|\.env(?:\..*)?|data|sessions|node_modules|logs|temp)(?:\/|$)/.test(path);
    const sensitiveFile = /(?:^|\/)(?:package(?:-lock)?\.json|ag(?:ents)?\.md|readme\.md|plan\.md|log\.md)$/i.test(path);
    const sensitiveExt = /\.(?:sqlite|sqlite3|db|db3|bak|backup|dump|pem|key|p12|pfx|crt|csr|env)(?:$|\?)/i.test(path);
    if (sensitiveRoot || sensitiveFile || sensitiveExt) {
      return res.status(404).json({ success: false, message: 'Route not found' });
    }
    return next();
  });
}

module.exports = {
  getMagicLinkSecret,
  getMasterApiKey,
  installSecurityGuards,
  isProduction,
  isStrongSecret,
  resolveCorsOrigin,
};
