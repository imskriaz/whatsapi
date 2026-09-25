function createRateLimiter({ isSendRateLimitDisabled } = {}) {
  const rlMap = new Map();
  const RATE_LIMIT_MAP_SOFT_MAX = 2000;
  let rlSweepCounter = 0;

  function pruneRateLimitMap(now = Date.now()) {
    rlSweepCounter += 1;
    if (rlMap.size <= RATE_LIMIT_MAP_SOFT_MAX && (rlSweepCounter % 250) !== 0) {
      return;
    }
    for (const [key, entry] of rlMap.entries()) {
      if (!entry || now > entry.resetAt) {
        rlMap.delete(key);
      }
    }
    if (rlMap.size <= RATE_LIMIT_MAP_SOFT_MAX) {
      return;
    }
    const overflow = rlMap.size - RATE_LIMIT_MAP_SOFT_MAX;
    let removed = 0;
    for (const key of rlMap.keys()) {
      rlMap.delete(key);
      removed += 1;
      if (removed >= overflow) break;
    }
  }

  function rateLimit(windowMs, maxReqs, options = {}) {
    const keyByIpOnly = options.keyByIpOnly === true;
    return (req, res, next) => {
      if (isWhatsappApiRequest(req) && typeof isSendRateLimitDisabled === 'function' && isSendRateLimitDisabled()) {
        return next();
      }
      // Unauthenticated endpoints (login/register) must be keyed by IP only.
      // Trusting client-supplied token headers there would let an attacker
      // mint a fresh rate-limit bucket on every request and brute-force
      // credentials.
      // The WhatsApp API limiter also runs BEFORE authentication, so it keys
      // by IP as well: keying by the client-supplied token header would (a)
      // let an attacker fill a victim's bucket with forged header values
      // (targeted 429 lockout) and (b) let floods mint a fresh 200-req/min
      // bucket per random token. Per-principal abuse control happens after
      // auth (session send-safety limits, auth failure counters).
      const token = req.ip || 'anon';
      void keyByIpOnly;
      const key = `${token}:${req.path}`;
      const effectiveMax = req.path === '/api/chats/profile-picture' ? Math.max(maxReqs, 600) : maxReqs;
      const now = Date.now();
      pruneRateLimitMap(now);
      const entry = rlMap.get(key);
      if (!entry || now > entry.resetAt) {
        rlMap.set(key, { count: 1, resetAt: now + windowMs });
        return next();
      }
      entry.count += 1;
      if (entry.count > effectiveMax) {
        res.setHeader('Retry-After', Math.ceil((entry.resetAt - now) / 1000));
        return res.status(429).json({ success: false, message: 'Too many requests — please slow down' });
      }
      return next();
    };
  }

  return {
    rateLimit,
  };
}

function isWhatsappApiRequest(req) {
  const pathname = String((req?.baseUrl || '') + (req?.path || '')).split('?')[0];
  return /^\/api\/(?:sessions|chats|contacts|groups|sync|communities|newsletters|invites|calls|bots|profile|privacy-settings|blocklist|business|send|status|bulk|messages)(?:\/|$)/.test(pathname)
    || /^\/api\/admin\/(?:recovery|debug)(?:\/|$)/.test(pathname);
}

module.exports = {
  createRateLimiter,
};
