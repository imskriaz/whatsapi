/**
 * Plan / package catalog for the role-based dashboard.
 *
 * Packages gate product surfaces (workspace, API, automation, broadcast,
 * scheduling) and resource limits (sessions, daily message quota, history
 * retention). Per-user overrides:
 *   - users.session_limit      → custom session cap (admin can fine-tune)
 *   - users.feature_*_enabled  → hard per-user kill switches (AND-ed with plan)
 *   - admin / super_admin      → unlimited, all features
 *
 * The catalog is intentionally env-overridable so self-hosters can reshape
 * pricing without touching code: PLANS_JSON (full override) or per-plan
 * PLANS_<ID>_SESSION_LIMIT / PLANS_<ID>_PRICE.
 */

const DEFAULT_USER_SESSION_LIMIT = 3;

const BASE_PLANS = {
  free: {
    id: 'free',
    name: 'Free',
    price: 0,
    currency: 'USD',
    period: 'month',
    tagline: 'Link one phone and chat from the web',
    sessionLimit: 1,
    features: {
      ui: true,
      api: false,
      automation: false,
      workspace: false,
      broadcast: false,
      scheduled: false,
    },
    quotas: { dailyMessages: 500, historyDays: 30 },
    highlight: false,
    sortOrder: 1,
  },
  starter: {
    id: 'starter',
    name: 'Starter',
    price: 9,
    currency: 'USD',
    period: 'month',
    tagline: 'For solo sellers working one inbox',
    sessionLimit: 3,
    features: {
      ui: true,
      api: true,
      automation: false,
      workspace: false,
      broadcast: false,
      scheduled: true,
    },
    quotas: { dailyMessages: 2000, historyDays: 90 },
    highlight: false,
    sortOrder: 2,
  },
  business: {
    id: 'business',
    name: 'Business',
    price: 29,
    currency: 'USD',
    period: 'month',
    tagline: 'Sales teams, automations and campaigns',
    sessionLimit: 10,
    features: {
      ui: true,
      api: true,
      automation: true,
      workspace: true,
      broadcast: true,
      scheduled: true,
    },
    quotas: { dailyMessages: 10000, historyDays: 365 },
    highlight: true,
    sortOrder: 3,
  },
  enterprise: {
    id: 'enterprise',
    name: 'Enterprise',
    price: 99,
    currency: 'USD',
    period: 'month',
    tagline: 'Scale to 100+ devices with everything on',
    sessionLimit: 100,
    features: {
      ui: true,
      api: true,
      automation: true,
      workspace: true,
      broadcast: true,
      scheduled: true,
    },
    quotas: { dailyMessages: 100000, historyDays: 0 },
    highlight: false,
    sortOrder: 4,
  },
};

const PLAN_FEATURE_LABELS = {
  ui: 'WhatsApp web UI',
  api: 'REST API access',
  automation: 'Automation flows & auto-reply',
  workspace: 'Shared workspaces & magic links',
  broadcast: 'Broadcast campaigns',
  scheduled: 'Scheduled messages',
};

const PLAN_QUOTA_LABELS = {
  dailyMessages: 'Messages / day',
  historyDays: 'History retention',
};

function parsePlansOverride() {
  const raw = process.env.PLANS_JSON;
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

function buildPlanCatalog() {
  const override = parsePlansOverride();
  const catalog = {};
  for (const [id, base] of Object.entries(BASE_PLANS)) {
    const merged = { ...base, features: { ...base.features }, quotas: { ...base.quotas } };
    const envPrefix = `PLANS_${id.toUpperCase()}_`;
    const limitEnv = Number(process.env[`${envPrefix}SESSION_LIMIT`]);
    if (Number.isFinite(limitEnv) && limitEnv >= 0) merged.sessionLimit = limitEnv;
    const priceEnv = Number(process.env[`${envPrefix}PRICE`]);
    if (Number.isFinite(priceEnv) && priceEnv >= 0) merged.price = priceEnv;
    const ov = override?.[id];
    if (ov && typeof ov === 'object') {
      if (Number.isFinite(Number(ov.sessionLimit)) && Number(ov.sessionLimit) >= 0) {
        merged.sessionLimit = Number(ov.sessionLimit);
      }
      if (Number.isFinite(Number(ov.price)) && Number(ov.price) >= 0) {
        merged.price = Number(ov.price);
      }
      if (ov.name) merged.name = String(ov.name);
      if (ov.tagline) merged.tagline = String(ov.tagline);
      if (typeof ov.features === 'object' && ov.features) {
        for (const key of Object.keys(merged.features)) {
          if (typeof ov.features[key] === 'boolean') merged.features[key] = ov.features[key];
        }
      }
      if (typeof ov.quotas === 'object' && ov.quotas) {
        for (const key of Object.keys(merged.quotas)) {
          const value = Number(ov.quotas[key]);
          if (Number.isFinite(value)) merged.quotas[key] = value;
        }
      }
    }
    catalog[id] = merged;
  }
  return catalog;
}

const PLAN_CATALOG = buildPlanCatalog();
const PLAN_IDS = Object.keys(PLAN_CATALOG);

function normalizePlanId(plan) {
  const value = String(plan || '').trim().toLowerCase();
  return PLAN_IDS.includes(value) ? value : '';
}

function getPlanDefinition(planId) {
  const normalized = normalizePlanId(planId);
  return normalized ? PLAN_CATALOG[normalized] : null;
}

function listPlans() {
  return Object.values(PLAN_CATALOG).sort((a, b) => a.sortOrder - b.sortOrder);
}

/** Admins are never limited by packaging. */
function isUnlimitedRole(role) {
  const normalized = String(role || '').trim().toLowerCase();
  return normalized === 'admin' || normalized === 'super_admin';
}

/**
 * Effective packaging for a user row (needs: role, plan, session_limit and
 * the three feature_*_enabled columns). Per-user feature kill switches are
 * AND-ed with the plan features; the session_limit column wins when it was
 * customized so admins keep per-user control.
 */
function resolveUserPackage(userRow = {}) {
  const role = String(userRow.role || 'user').trim().toLowerCase();
  const planDef = getPlanDefinition(userRow.plan) || PLAN_CATALOG.free;
  const unlimited = isUnlimitedRole(role);
  const planFeatures = planDef.features || {};
  const userFlags = {
    ui: userRow.feature_ui_enabled !== 0 && userRow.feature_ui_enabled !== false,
    api: userRow.feature_api_enabled !== 0 && userRow.feature_api_enabled !== false,
    automation: userRow.feature_automation_enabled !== 0 && userRow.feature_automation_enabled !== false,
  };
  const features = {};
  for (const key of Object.keys(PLAN_FEATURE_LABELS)) {
    if (key === 'ui' || key === 'api' || key === 'automation') {
      features[key] = unlimited ? userFlags[key] : (planFeatures[key] && userFlags[key]);
    } else {
      features[key] = unlimited ? true : !!planFeatures[key];
    }
  }
  const userLimit = Number(userRow.session_limit);
  const sessionLimit = unlimited
    ? 0 // unlimited
    : (Number.isFinite(userLimit) && userLimit >= 0 && userLimit !== DEFAULT_USER_SESSION_LIMIT
      ? userLimit // customized per-user override
      : planDef.sessionLimit);
  return {
    role,
    isAdmin: unlimited,
    plan: planDef.id,
    planName: planDef.name,
    price: planDef.price,
    currency: planDef.currency,
    period: planDef.period,
    tagline: planDef.tagline,
    highlight: planDef.highlight,
    sessionLimit,
    features,
    quotas: { ...planDef.quotas },
  };
}

/** Public catalog payload for the pricing UI (labels included). */
function publicPlanCatalog() {
  return {
    plans: listPlans().map((plan) => ({
      id: plan.id,
      name: plan.name,
      price: plan.price,
      currency: plan.currency,
      period: plan.period,
      tagline: plan.tagline,
      highlight: plan.highlight,
      sessionLimit: plan.sessionLimit,
      features: Object.keys(PLAN_FEATURE_LABELS).map((key) => ({
        key,
        label: PLAN_FEATURE_LABELS[key],
        enabled: !!plan.features[key],
      })),
      quotas: Object.keys(PLAN_QUOTA_LABELS).map((key) => ({
        key,
        label: PLAN_QUOTA_LABELS[key],
        value: plan.quotas[key],
        unlimited: key === 'historyDays' ? plan.quotas[key] === 0 : false,
      })),
    })),
    featureLabels: PLAN_FEATURE_LABELS,
    quotaLabels: PLAN_QUOTA_LABELS,
  };
}

module.exports = {
  PLAN_IDS,
  DEFAULT_USER_SESSION_LIMIT,
  normalizePlanId,
  getPlanDefinition,
  listPlans,
  resolveUserPackage,
  publicPlanCatalog,
  isUnlimitedRole,
};
