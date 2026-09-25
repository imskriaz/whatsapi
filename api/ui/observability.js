const { pruneLogTable } = require('../core/db');

function requestValue(req, ...keys) {
  for (const key of keys) {
    if (req.body && Object.prototype.hasOwnProperty.call(req.body, key) && req.body[key] !== undefined) {
      return req.body[key];
    }
    if (req.query && Object.prototype.hasOwnProperty.call(req.query, key) && req.query[key] !== undefined) {
      return req.query[key];
    }
  }
  return undefined;
}

function extractLoggedSessionId(req) {
  const direct = String(requestValue(req, 'sessionId') || '').trim();
  if (direct) return direct;

  const pathMatch = String(req.path || '').match(/^\/sessions\/([^/]+)/i);
  if (pathMatch?.[1]) {
    try {
      return decodeURIComponent(pathMatch[1]).trim();
    } catch {
      return String(pathMatch[1]).trim();
    }
  }

  return '';
}

const DEFAULT_BODY_PREVIEW_BYTES = 160;
const DEFAULT_RESPONSE_PREVIEW_BYTES = 220;
const LOGGED_WRITE_PATHS = [
  /^\/(?:send|bulk\/send|status\/send)$/i,
  /^\/messages\/(?:action|edit|schedule)$/i,
  /^\/messages\/scheduled\/[^/]+(?:\/send-now)?$/i,
  /^\/chats\/(?:action|delete|archive|pin|mute|block|disappearing|react|star|delete-message|forward|send-poll-vote)$/i,
  /^\/chats\/messages\/delete$/i,
  /^\/contacts\/(?:add|import|hide)$/i,
  /^\/sessions\/[^/]+\/(?:connect|pairing-code|disconnect|config|webhooks)$/i,
  /^\/sessions\/[^/]+$/i,
  /^\/groups\/(?:icon|create|participants|revoke|leave|join|join-linked|requests\/update|subject|description|settings|gatekeeper)$/i,
  /^\/groups\/[^/]+\/access$/i,
  /^\/communities\/(?:revoke|leave|create|subgroup|link|unlink|requests\/update|participants|subject|description|settings|ephemeral|join)$/i,
  /^\/communities\/[^/]+\/access$/i,
  /^\/invites\/v4$/i,
  /^\/calls\/(?:link|reject)$/i,
  /^\/profile\/update$/i,
  /^\/privacy-settings$/i,
  /^\/newsletters\/(?:create|update|action|follow|unfollow|mute|name|description|picture|react|owner|demote|delete)$/i,
  /^\/newsletters\/[^/]+\/access$/i,
  /^\/business\/(?:products|profile|labels|quickreplies)$/i,
  /^\/admin\/(?:recovery|debug)$/i,
];

function boundedJsonPreview(value, maxBytes) {
  if (value == null || maxBytes <= 0) return null;
  try {
    // Cheap pre-scan: truncate oversized top-level string fields (base64
    // media uploads) BEFORE the full stringify so multi-MB payloads are
    // never serialized whole just to keep a ~200-byte preview.
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      let oversized = false;
      for (const key of Object.keys(value)) {
        if (typeof value[key] === 'string' && value[key].length > 4096) {
          oversized = true;
          break;
        }
      }
      if (oversized) {
        const trimmed = {};
        for (const key of Object.keys(value)) {
          const entry = value[key];
          trimmed[key] = typeof entry === 'string' && entry.length > 4096
            ? `${entry.slice(0, 64)}...[${entry.length} chars]`
            : entry;
        }
        const text = JSON.stringify(trimmed);
        return text.length > maxBytes ? text.slice(0, maxBytes) : text;
      }
    }
    const text = JSON.stringify(value);
    return text.length > maxBytes ? text.slice(0, maxBytes) : text;
  } catch {
    return null;
  }
}

function readNumberEnv(name, fallback, min, max = Number.MAX_SAFE_INTEGER) {
  const parsed = Number(process.env[name]);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(Math.max(parsed, min), max);
}

function normalizeApiLogPath(path) {
  const raw = String(path || '').trim();
  if (!raw) return '';
  let pathname = raw.split('?')[0] || '';
  pathname = pathname.replace(/^\/api(?=\/|$)/i, '') || '/';
  pathname = pathname.replace(/\/{2,}/g, '/');
  if (pathname.length > 1) pathname = pathname.replace(/\/+$/, '');
  return pathname;
}

function isWhatsappApiPath(path) {
  const pathname = String(path || '').split('?')[0];
  const normalized = normalizeApiLogPath(pathname);
  return /^\/(?:sessions|chats|contacts|groups|sync|communities|newsletters|invites|calls|bots|profile|privacy-settings|blocklist|business|send|status|bulk|messages)(?:\/|$)/i.test(normalized)
    || /^\/admin\/(?:recovery|debug)(?:\/|$)/i.test(normalized);
}

function parseLoggedBody(body) {
  if (!body || typeof body === 'object') return body || null;
  try {
    return JSON.parse(String(body));
  } catch {
    return null;
  }
}

function shouldLogWhatsappRequest(req, statusCode, _durationMs) {
  if (statusCode >= 400) return true;
  if (isExternalWhatsappApiRequest(req)) return true;
  return shouldKeepWhatsappApiLog(req);
}

function isExternalWhatsappApiRequest(req) {
  const apiKey = String(req?.headers?.['x-api-key'] || '').trim();
  if (!apiKey) return false;
  if (req?.loginSessionId) return false;
  if (String(req?.headers?.['x-user-token'] || req?.headers?.['x-session-token'] || '').trim()) return false;
  if (String(req?.headers?.['x-magic-token'] || '').trim()) return false;
  return true;
}

function shouldKeepWhatsappApiLog(req) {
  const method = String(req?.method || '').toUpperCase();
  if (method === 'GET') return false;
  const path = normalizeApiLogPath(req?.path);
  if (!path) return false;
  if (method === 'PATCH' && /^\/sessions\/[^/]+\/heartbeat$/i.test(path)) return false;
  if (path === '/chats/action') {
    const action = String(requestValue(req, 'action') || '').trim().toLowerCase();
    if (action === 'markread' || action === 'markunread') return false;
  }
  if (/^\/contacts\/[^/]+$/i.test(path)) {
    return method === 'PATCH' || method === 'DELETE';
  }
  return LOGGED_WRITE_PATHS.some((pattern) => pattern.test(path));
}

function shouldKeepWhatsappApiLogRow(row) {
  const statusCode = Number(row?.status || 0);
  if (statusCode >= 400) return true;
  if (row?.api_key && !row?.login_session_id) return true;
  return shouldKeepWhatsappApiLog({
    method: row?.method,
    path: row?.path,
    body: parseLoggedBody(row?.body),
  });
}

function registerObservabilityRoutes(app, { getLogsDb } = {}) {
  app.get('/api/health', (_req, res) => {
    res.json({
      success: true,
      message: 'Server is running',
      timestamp: new Date().toISOString(),
    });
  });

  app.use('/api', (req, res, next) => {
    if (!isWhatsappApiPath(req.originalUrl || req.path || req.url)) return next();
    const logsDb = typeof getLogsDb === 'function' ? getLogsDb() : null;
    const start = Date.now();
    const bodyPreviewBytes = readNumberEnv('API_LOG_BODY_PREVIEW_BYTES', DEFAULT_BODY_PREVIEW_BYTES, 0, 2000);
    const responsePreviewBytes = readNumberEnv('API_LOG_RESPONSE_PREVIEW_BYTES', DEFAULT_RESPONSE_PREVIEW_BYTES, 0, 2000);
    // NOTE: the body preview is stringified lazily inside wrappedJson. The old
    // eager call JSON.stringify-ed the ENTIRE parsed body (up to the 25MB body
    // limit) for every request — including GETs and 4xx short-circuits that
    // are never logged.
    const origJson = res.json.bind(res);

    res.json = function wrappedJson(data) {
      const duration = Date.now() - start;
      if (!shouldLogWhatsappRequest(req, res.statusCode, duration)) {
        return origJson(data);
      }
      const rawBody = boundedJsonPreview(req.body, bodyPreviewBytes);
      const respStr = boundedJsonPreview(data, responsePreviewBytes);
      const apiKey = String(req.headers['x-api-key'] || '').slice(0, 64);
      const sessionId = extractLoggedSessionId(req) || null;
      const loginSessionId = req.loginSessionId || null;
      const sessionLabel = req.loginSessionLabel || null;
      try {
        logsDb?.prepare(
          'INSERT INTO api_logs (ts, method, path, status, duration_ms, api_key, session_id, login_session_id, session_label, body, response) VALUES (?,?,?,?,?,?,?,?,?,?,?)'
        ).run(Date.now(), req.method, req.path, res.statusCode, duration, apiKey, sessionId, loginSessionId, sessionLabel, rawBody, respStr);
        pruneLogTable(logsDb, 'api_logs');
      } catch {}
      return origJson(data);
    };

    next();
  });
}

module.exports = {
  isExternalWhatsappApiRequest,
  normalizeApiLogPath,
  registerObservabilityRoutes,
  shouldKeepWhatsappApiLog,
  shouldKeepWhatsappApiLogRow,
  shouldLogWhatsappRequest,
};
