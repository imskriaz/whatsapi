const DEFAULT_USER_FEATURES = Object.freeze({
  ui: true,
  api: true,
  automation: true,
});

const USER_FEATURE_COLUMNS = [
  'feature_ui_enabled',
  'feature_api_enabled',
  'feature_automation_enabled',
];

function boolFromDb(value, fallback = true) {
  if (value === undefined || value === null) return !!fallback;
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return value !== 0;
  const text = String(value).trim().toLowerCase();
  if (['0', 'false', 'no', 'off', 'disabled'].includes(text)) return false;
  if (['1', 'true', 'yes', 'on', 'enabled'].includes(text)) return true;
  return !!fallback;
}

function normalizeUserFeatures(rowOrFeatures = {}) {
  const source = rowOrFeatures?.features && typeof rowOrFeatures.features === 'object'
    ? rowOrFeatures.features
    : rowOrFeatures;
  return {
    ui: boolFromDb(source?.ui ?? source?.feature_ui_enabled, DEFAULT_USER_FEATURES.ui),
    api: boolFromDb(source?.api ?? source?.feature_api_enabled, DEFAULT_USER_FEATURES.api),
    automation: boolFromDb(source?.automation ?? source?.feature_automation_enabled, DEFAULT_USER_FEATURES.automation),
  };
}

function normalizeFeaturePatch(body = {}, current = DEFAULT_USER_FEATURES) {
  const base = normalizeUserFeatures(current);
  const next = { ...base };
  if (Object.prototype.hasOwnProperty.call(body || {}, 'ui')) next.ui = boolFromDb(body.ui, base.ui);
  if (Object.prototype.hasOwnProperty.call(body || {}, 'api')) next.api = boolFromDb(body.api, base.api);
  if (Object.prototype.hasOwnProperty.call(body || {}, 'automation')) next.automation = boolFromDb(body.automation, base.automation);
  if (body?.features && typeof body.features === 'object') {
    return normalizeFeaturePatch(body.features, next);
  }
  return next;
}

function validateUserFeatures(features = {}) {
  const normalized = normalizeUserFeatures(features);
  if (!normalized.ui && !normalized.api) {
    return { ok: false, message: 'At least UI or API must be enabled' };
  }
  return { ok: true, features: normalized };
}

function normalizeApiPath(pathname = '') {
  const cleanPath = String(pathname || '').split('?')[0].trim() || '/';
  const withoutApiPrefix = cleanPath.replace(/^\/api(?=\/|$)/i, '') || '/';
  return withoutApiPrefix.startsWith('/') ? withoutApiPrefix : `/${withoutApiPrefix}`;
}

function isWhatsappRouteAllowedWhenUiDisabled(method = 'GET', pathname = '') {
  const verb = String(method || 'GET').trim().toUpperCase();
  const path = normalizeApiPath(pathname);
  if (/^\/sessions(?:\/|$)/i.test(path)) return true;
  if (verb === 'POST' && /^\/send$/i.test(path)) return true;
  if (verb === 'POST' && /^\/status\/send$/i.test(path)) return true;
  if (verb === 'POST' && /^\/bulk\/send$/i.test(path)) return true;
  if (verb === 'GET' && /^\/chats\/bulk-status\/[^/]+$/i.test(path)) return true;
  if (verb === 'POST' && /^\/chats\/bulk-jobs$/i.test(path)) return true;
  if (verb === 'POST' && /^\/messages\/schedule$/i.test(path)) return true;
  if (verb === 'GET' && /^\/messages\/scheduled$/i.test(path)) return true;
  if (['DELETE', 'PATCH', 'PUT'].includes(verb) && /^\/messages\/scheduled\/[^/]+$/i.test(path)) return true;
  if (verb === 'POST' && /^\/messages\/scheduled\/[^/]+\/send-now$/i.test(path)) return true;
  return false;
}

function featureSelectSql(prefix = 'u') {
  const safePrefix = prefix ? `${prefix}.` : '';
  return USER_FEATURE_COLUMNS.map((column) => `${safePrefix}${column}`).join(', ');
}

module.exports = {
  DEFAULT_USER_FEATURES,
  USER_FEATURE_COLUMNS,
  boolFromDb,
  featureSelectSql,
  isWhatsappRouteAllowedWhenUiDisabled,
  normalizeFeaturePatch,
  normalizeUserFeatures,
  validateUserFeatures,
};
