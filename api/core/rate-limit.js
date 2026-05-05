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

  function rateLimit(windowMs, maxReqs) {
    return (req, res, next) => {
      if (isWhatsappApiRequest(req) && typeof isSendRateLimitDisabled === 'function' && isSendRateLimitDisabled()) {
        return next();
      }
      const key = `${req.headers['x-api-key'] || req.ip || 'anon'}:${req.path}`;
      const now = Date.now();
      pruneRateLimitMap(now);
      const entry = rlMap.get(key);
      if (!entry || now > entry.resetAt) {
        rlMap.set(key, { count: 1, resetAt: now + windowMs });
        return next();
      }
      entry.count += 1;
      if (entry.count > maxReqs) {
        res.setHeader('Retry-After', Math.ceil((entry.resetAt - now) / 1000));
        return res.status(429).json({ success: false, message: 'Too many requests â€” please slow down' });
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
