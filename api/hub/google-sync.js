/* ═══════════════════════════════════════════════════════════════════════════
   Google Contacts TRUE sync — OAuth 2.0 + People API.

   This is the real thing: an authorization-code OAuth flow against Google,
   then a People API sync engine that PULLs Google connections and PUSHes
   workspace contacts with batch endpoints (people:batchCreateContacts /
   people:batchUpdateContacts), keeping per-row linkage (g_resource + etag)
   so subsequent syncs update instead of duplicating.

   No CSV files, no manual export/import — that path remains only as a
   fallback in the console UI.

   fetch is injectable so tests can stub the entire Google surface.
   ═══════════════════════════════════════════════════════════════════════════ */

'use strict';

const crypto = require('crypto');

const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const PEOPLE_BASE = 'https://people.googleapis.com/v1/';
const SCOPE_CONTACTS = 'https://www.googleapis.com/auth/contacts';
const SCOPE_USERINFO = 'https://www.googleapis.com/auth/userinfo.email';

/* Patterns adopted from the WordPress plugin's Google Apps Script sync:
 *   · a content hash rides in userDefined (contact_hash) → rows whose
 *     content matches on both sides are SKIPPED with zero DB writes
 *   · managed contacts carry source=wa-sync + contact_id → contacts whose
 *     local row disappeared are DELETED on Google (batch, paced, retried)
 *   · update conflicts fall back to delete + re-create (RECREATE_ON_UPDATE)
 *     so the sync always converges without per-person patch surgery
 *   · batch endpoints retry with growing backoff (MAX_RETRIES)             */
const MAX_RETRIES = 2;
const RETRY_BACKOFF_MS = [800, 2500];

/* Conservative pacing: People API per-user quota is a few hundred requests
 * per minute; batch endpoints move 200 contacts per call, so a 10k-contact
 * workspace stays far under quota. */
const REQ_GAP_MS = Math.max(Number(process.env.GOOGLE_SYNC_REQ_GAP_MS || 350) || 350, 50);
const PAGE_SIZE = 200;                 /* People API connections page cap   */
const MAX_PULL = Math.max(Number(process.env.GOOGLE_SYNC_MAX_PULL || 10000) || 10000, 200);
const BATCH_LIMIT = 200;               /* batchCreateContacts per-request cap */
const STATE_TTL_MS = 10 * 60 * 1000;   /* OAuth round-trip window            */

const PERSON_FIELDS = [
  'names', 'nicknames', 'phoneNumbers', 'emailAddresses', 'organizations',
  'urls', 'birthdays', 'addresses', 'biographies', 'userDefined', 'clientData',
].join(',');

/* ── tiny helpers ─────────────────────────────────────────────────────────── */

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const digitsOnly = (value) => String(value || '').replace(/\D/g, '');
const normPhone = (value) => {
  const d = digitsOnly(value);
  return d ? `+${d}` : '';
};
const clip = (value, max) => {
  const s = String(value == null ? '' : value).trim();
  return s ? s.slice(0, max) : null;
};
const safeJson = (value, fallback) => {
  try { return JSON.parse(value); } catch { return fallback; }
};

function fetcher(override) {
  return typeof override === 'function' ? override : (global.fetch ? global.fetch.bind(global) : null);
}

async function gfetch(fetchFn, url, { method = 'GET', token, body, headers = {} } = {}) {
  const finalHeaders = { ...headers };
  if (token) finalHeaders.Authorization = `Bearer ${token}`;
  if (body !== undefined) finalHeaders['Content-Type'] = 'application/json';
  let res;
  try {
    res = await fetchFn(url, { method, headers: finalHeaders, body: body === undefined ? undefined : JSON.stringify(body) });
  } catch (error) {
    throw new Error(`Google request failed: ${error?.message || 'network error'}`);
  }
  if (!res.ok) {
    let detail = '';
    try {
      const j = await res.json();
      detail = j?.error?.message || '';
    } catch {}
    const error = new Error(`Google API ${res.status}${detail ? ': ' + detail : ''}`);
    error.status = res.status;
    throw error;
  }
  return res.json().catch(() => ({}));
}

/* Batch calls retry on network errors / 5xx / 429 with growing backoff.
 * Deterministic 4xx (bad etag, validation) propagate immediately — the
 * caller decides whether delete+recreate is the right recovery. */
async function gfetchRetry(fetchFn, url, opts = {}) {
  let lastError;
  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    try {
      return await gfetch(fetchFn, url, opts);
    } catch (error) {
      lastError = error;
      const status = Number(error?.status || 0);
      const retryable = !status || status >= 500 || status === 429;
      if (!retryable || attempt === MAX_RETRIES) throw error;
      await sleep(RETRY_BACKOFF_MS[Math.min(attempt, RETRY_BACKOFF_MS.length - 1)]);
    }
  }
  throw lastError;
}

/* ── credential resolution (integration row first, env fallback) ──────────── */

function readIntegration(db, key = 'google-contacts') {
  try {
    const row = db.prepare('SELECT key, enabled, config, last_test_at, last_test_ok, last_test_message FROM hub_integrations WHERE key = ?').get(key);
    if (!row) return null;
    return { ...row, cfg: safeJson(row.config, {}) || {} };
  } catch { return null; }
}

function writeIntegrationConfig(db, cfg, key = 'google-contacts', extra = {}) {
  const current = readIntegration(db, key);
  const merged = { ...(current?.cfg || {}), ...cfg };
  db.prepare('UPDATE hub_integrations SET config = ?, enabled = ?, last_test_at = ?, last_test_ok = ?, last_test_message = ? WHERE key = ?')
    .run(JSON.stringify(merged), extra.enabled != null ? (extra.enabled ? 1 : 0) : (current?.enabled || 0),
      extra.last_test_at != null ? extra.last_test_at : (current?.last_test_at || null),
      extra.last_test_ok != null ? (extra.last_test_ok ? 1 : 0) : (current?.last_test_ok || null),
      extra.last_test_message != null ? String(extra.last_test_message).slice(0, 300) : (current?.last_test_message || null),
      key);
  return merged;
}

function resolveCredentials(db) {
  const integration = readIntegration(db);
  const cfg = integration?.cfg || {};
  const clientId = String(cfg.client_id || process.env.GOOGLE_CLIENT_ID || '').trim();
  const clientSecret = String(cfg.client_secret || process.env.GOOGLE_CLIENT_SECRET || '').trim();
  return { clientId, clientSecret, integration, cfg };
}

/* ── OAuth: signed state, URL build, code exchange, refresh ──────────────── */

const pendingStates = new Map(); /* nonce → { userId, role, exp } */

function oauthSecret(db) {
  try {
    let row = db.prepare("SELECT value FROM system_setting WHERE key = 'goauth_secret'").get();
    if (row?.value) return String(row.value);
    const secret = crypto.randomBytes(32).toString('hex');
    db.prepare("INSERT INTO system_setting (key, value) VALUES ('goauth_secret', ?)").run(secret);
    return secret;
  } catch {
    /* system_setting unavailable (scratch test db) → process-scoped secret */
    oauthSecret.fallback = oauthSecret.fallback || crypto.randomBytes(32).toString('hex');
    return oauthSecret.fallback;
  }
}

function signPayload(db, payload) {
  const secret = oauthSecret(db);
  return crypto.createHmac('sha256', secret).update(payload).digest('base64url');
}

function mintState(db, user, svc = 'contacts') {
  const nonce = crypto.randomBytes(16).toString('hex');
  const payload = Buffer.from(JSON.stringify({ n: nonce, s: svc })).toString('base64url');
  const sig = signPayload(db, payload);
  for (const [k, v] of pendingStates) if (Date.now() > v.exp) pendingStates.delete(k);
  pendingStates.set(nonce, { userId: user.id, username: user.username, role: user.role, svc, exp: Date.now() + STATE_TTL_MS });
  return `${payload}.${sig}`;
}

function verifyState(db, state) {
  const raw = String(state || '');
  const [payload, sig] = raw.split('.');
  if (!payload || !sig) return null;
  const expect = signPayload(db, payload);
  const a = Buffer.from(sig), b = Buffer.from(expect);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  let nonce = '';
  try { nonce = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')).n; } catch { return null; }
  const pending = pendingStates.get(nonce);
  if (!pending || Date.now() > pending.exp) return null;
  pendingStates.delete(nonce); /* single use */
  return pending;
}

function buildAuthUrl({ clientId, redirectUri, state, scope }) {
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: scope || `${SCOPE_CONTACTS} ${SCOPE_USERINFO}`,
    access_type: 'offline',
    prompt: 'consent',
    include_granted_scopes: 'true',
    state,
  });
  return `${AUTH_URL}?${params}`;
}

async function exchangeCode({ fetchFn, clientId, clientSecret, code, redirectUri }) {
  const token = await gfetch(fetchFn, TOKEN_URL, {
    method: 'POST',
    body: {
      code, client_id: clientId, client_secret: clientSecret,
      redirect_uri: redirectUri, grant_type: 'authorization_code',
    },
  });
  if (!token?.access_token) throw new Error('Google returned no access token.');
  return token;
}

async function refreshAccessToken({ fetchFn, clientId, clientSecret, refreshToken }) {
  const token = await gfetch(fetchFn, TOKEN_URL, {
    method: 'POST',
    body: { refresh_token: refreshToken, client_id: clientId, client_secret: clientSecret, grant_type: 'refresh_token' },
  });
  if (!token?.access_token) throw new Error('Google token refresh returned no access token.');
  return token;
}

async function getAccountInfo(fetchFn, accessToken) {
  const me = await gfetch(fetchFn, `${PEOPLE_BASE}people/me?personFields=names,emailAddresses`, { token: accessToken });
  const email = me?.emailAddresses?.find((e) => e?.metadata?.primary)?.value || me?.emailAddresses?.[0]?.value || '';
  const name = me?.names?.[0]?.displayName || me?.names?.[0]?.unstructuredName || '';
  return { email, name };
}

/* Valid, unexpired access token (refreshing when needed + persisting). */
async function ensureAccessToken(db, { fetchFn } = {}) {
  const { clientId, clientSecret, cfg } = resolveCredentials(db);
  if (!clientId || !clientSecret) throw new Error('Google OAuth client credentials are not configured.');
  if (!cfg.refresh_token) throw new Error('No Google account connected.');
  const now = Date.now();
  if (cfg.access_token && Number(cfg.token_expires_at || 0) > now + 60000) return cfg.access_token;
  const token = await refreshAccessToken({ fetchFn: fetcher(fetchFn), clientId, clientSecret, refreshToken: cfg.refresh_token });
  writeIntegrationConfig(db, {
    access_token: token.access_token,
    token_expires_at: now + Number(token.expires_in || 3600) * 1000,
    refresh_token: token.refresh_token || cfg.refresh_token,
  });
  return token.access_token;
}

/* ── field mappers: workspace row ⇄ Google Person ────────────────────────── */

function personFromRow(row, { markers = true } = {}) {
  const person = {};
  const names = {};
  if (row.given_name) names.givenName = String(row.given_name).slice(0, 100);
  if (row.family_name) names.familyName = String(row.family_name).slice(0, 100);
  if (row.middle_name) names.middleName = String(row.middle_name).slice(0, 100);
  if (row.name_prefix) names.honorificPrefix = String(row.name_prefix).slice(0, 30);
  if (row.name_suffix) names.honorificSuffix = String(row.name_suffix).slice(0, 30);
  if (Object.keys(names).length) person.names = [names];
  const digits = digitsOnly(row.phone);
  if (digits) person.phoneNumbers = [{ value: String(row.phone), canonicalForm: digits, type: 'mobile' }];
  if (row.email) person.emailAddresses = [{ value: String(row.email).slice(0, 200) }];
  if (row.company || row.org_title || row.org_department) {
    person.organizations = [{
      name: row.company ? String(row.company).slice(0, 200) : undefined,
      title: row.org_title ? String(row.org_title).slice(0, 100) : undefined,
      department: row.org_department ? String(row.org_department).slice(0, 100) : undefined,
    }];
  }
  const nick = row.wa_push_name || row.nickname;
  if (nick) person.nicknames = [{ value: String(nick).slice(0, 100) }];
  if (row.website) person.urls = [{ value: String(row.website).slice(0, 300) }];
  const bday = parseBirthday(row.birthday);
  if (bday) person.birthdays = [{ date: bday }];
  if (row.address_street || row.address_city || row.address_region || row.address_postcode || row.address_country) {
    person.addresses = [{
      streetAddress: row.address_street ? String(row.address_street).slice(0, 200) : undefined,
      city: row.address_city ? String(row.address_city).slice(0, 100) : undefined,
      region: row.address_region ? String(row.address_region).slice(0, 100) : undefined,
      postalCode: row.address_postcode ? String(row.address_postcode).slice(0, 30) : undefined,
      country: row.address_country ? String(row.address_country).slice(0, 100) : undefined,
    }];
  }
  const noteParts = [];
  if (row.notes) noteParts.push(String(row.notes).slice(0, 800));
  if (row.wa_about) noteParts.push(`WhatsApp about: ${String(row.wa_about).slice(0, 200)}`);
  if (row.wa_verified_name) noteParts.push(`WhatsApp business: ${String(row.wa_verified_name).slice(0, 150)}`);
  if (noteParts.length) person.biographies = [{ value: noteParts.join('\n').slice(0, 1000) }];
  const tags = Array.isArray(row.tags) ? row.tags : safeJson(row.tags, []);
  const userDefined = [];
  if (tags && tags.length) userDefined.push({ key: 'wa-tags', value: tags.slice(0, 10).join(',').slice(0, 250) });
  /* sync markers (the WP-script pattern): managed contact id + content hash
   * let the next pull skip unchanged rows with zero writes and clean up
   * Google contacts whose local row was deleted. */
  if (markers) {
    userDefined.push({ key: 'source', value: 'wa-sync' });
    if (row.id != null) userDefined.push({ key: 'contact_id', value: String(row.id) });
    const hash = computeRowHash(row);
    if (hash) userDefined.push({ key: 'contact_hash', value: hash });
  }
  if (userDefined.length) person.userDefined = userDefined;
  const identity = {
    jid: row.wa_jid || null, lid: row.wa_lid || null,
    push_name: row.wa_push_name || null, about: row.wa_about || null,
    is_business: row.wa_is_business ? 1 : 0,
  };
  if (identity.jid || identity.lid || identity.push_name) {
    person.clientData = [{ key: 'wa-identity', value: JSON.stringify(identity).slice(0, 900) }];
  }
  return person;
}

/* Stable content hash of a row's Google-mapped payload (excludes the
 * markers themselves) — mirrors the Apps Script's _computeContentHash. */
function computeRowHash(row) {
  try {
    const person = personFromRow(row, { markers: false });
    const stable = JSON.stringify({ id: row?.id ?? null, person });
    return crypto.createHash('sha256').update(stable).digest('base64url');
  } catch { return null; }
}

/* Read the sync markers off a Google Person. */
function readPersonMarkers(person) {
  const markers = { contactId: null, hash: null, source: null };
  for (const ud of (person?.userDefined || [])) {
    const key = String(ud?.key || '').toLowerCase();
    if (key === 'contact_id') markers.contactId = String(ud?.value || '') || null;
    else if (key === 'contact_hash') markers.hash = String(ud?.value || '') || null;
    else if (key === 'source') markers.source = String(ud?.value || '') || null;
  }
  return markers;
}

function parseBirthday(value) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value || '').trim());
  if (m) return { year: Number(m[1]), month: Number(m[2]), day: Number(m[3]) };
  const noYear = /^--(\d{2})-(\d{2})$/.exec(String(value || '').trim());
  if (noYear) return { month: Number(noYear[1]), day: Number(noYear[2]) };
  return null;
}

function formatBirthday(date) {
  if (!date || typeof date !== 'object') return null;
  const { year, month, day } = date;
  if (year && month && day) return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  if (month && day) return `--${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  return null;
}

function rowFromPerson(person) {
  const name = person?.names?.[0] || {};
  const email = person?.emailAddresses?.find((e) => e?.metadata?.primary)?.value
    || person?.emailAddresses?.[0]?.value || null;
  const phoneEntry = person?.phoneNumbers?.find((p) => /mobile|cell/i.test(String(p?.type || '')))
    || person?.phoneNumbers?.find((p) => !/fax/i.test(String(p?.type || '')))
    || person?.phoneNumbers?.[0] || null;
  const phone = normPhone(phoneEntry?.canonicalForm || phoneEntry?.value || '');
  const org = person?.organizations?.[0] || {};
  const addr = person?.addresses?.[0] || {};
  const nickname = person?.nicknames?.[0]?.value || null;
  const tags = [];
  for (const ud of (person?.userDefined || [])) {
    if (String(ud?.key || '').toLowerCase() === 'wa-tags' && ud?.value) {
      tags.push(...String(ud.value).split(',').map((t) => t.trim()).filter(Boolean).slice(0, 10));
    }
  }
  let wa = {};
  for (const cd of (person?.clientData || [])) {
    if (String(cd?.key || '').toLowerCase() === 'wa-identity' && cd?.value) {
      wa = safeJson(cd.value, {}) || {};
      break;
    }
  }
  return {
    phone,
    name: name.displayName || name.unstructuredName
      || [name.givenName, name.familyName].filter(Boolean).join(' ') || null,
    given_name: clip(name.givenName, 100),
    family_name: clip(name.familyName, 100),
    middle_name: clip(name.middleName, 100),
    name_prefix: clip(name.honorificPrefix, 30),
    name_suffix: clip(name.honorificSuffix, 30),
    nickname,
    email: clip(email, 200),
    company: clip(org.name, 200),
    org_title: clip(org.title, 100),
    org_department: clip(org.department, 100),
    website: clip(person?.urls?.[0]?.value, 300),
    birthday: person?.birthdays?.[0]?.date ? formatBirthday(person.birthdays[0].date) : null,
    address_street: clip(addr.streetAddress, 200),
    address_city: clip(addr.city, 100),
    address_region: clip(addr.region, 100),
    address_postcode: clip(addr.postalCode, 30),
    address_country: clip(addr.country, 100),
    notes: clip(person?.biographies?.[0]?.value, 2000),
    tags,
    wa_jid: wa.jid || null,
    wa_lid: wa.lid || null,
    wa_push_name: wa.push_name || nickname,
    wa_about: wa.about || null,
    wa_is_business: wa.is_business ? 1 : 0,
    g_resource: person?.resourceName || null,
    g_etag: person?.etag || null,
  };
}

/* ── the sync job ─────────────────────────────────────────────────────────── */

const job = {
  running: false, phase: 'idle', startedAt: 0, finishedAt: 0,
  stats: null, error: null, direction: null,
};

function jobState() {
  return {
    running: job.running,
    phase: job.phase,
    direction: job.direction,
    startedAt: job.startedAt || null,
    finishedAt: job.finishedAt || null,
    stats: job.stats,
    error: job.error,
  };
}

/* Field-level merge for PULL: Google fills empty local fields; local
 * WhatsApp-derived fields (separate columns) are never clobbered; the local
 * real name never regresses. */
function mergeGoogleIntoLocal(existing, g) {
  const out = {};
  const pick = (col) => (g[col] != null ? g[col] : existing[col] ?? null);
  for (const col of ['given_name', 'family_name', 'middle_name', 'name_prefix', 'name_suffix',
    'nickname', 'email', 'company', 'org_title', 'org_department', 'website', 'birthday',
    'address_street', 'address_city', 'address_region', 'address_postcode', 'address_country', 'notes']) {
    out[col] = pick(col);
  }
  if (!out.nickname && existing.wa_push_name) out.nickname = existing.wa_push_name;
  out.wa_jid = existing.wa_jid || g.wa_jid || null;
  out.wa_lid = existing.wa_lid || g.wa_lid || null;
  out.wa_push_name = existing.wa_push_name || g.wa_push_name || null;
  out.wa_about = existing.wa_about || g.wa_about || null;
  out.wa_is_business = existing.wa_is_business ? 1 : (g.wa_is_business ? 1 : 0);
  out.g_resource = g.g_resource || existing.g_resource || null;
  out.g_etag = g.g_etag || existing.g_etag || null;
  return out;
}

/* NOTE: intentionally NOT async — the guards must return synchronously so
 * route handlers get an immediate { ok, status, message } / 202 result while
 * the actual sync runs in the background IIFE below. fetchFn is injectable
 * for tests (defaults to global fetch). */
function runGoogleSync(db, { direction = 'full', upsertHubContact, logActivity, actor, fetchFn: fetchFnOverride } = {}) {
  if (job.running) return { ok: false, status: 409, message: 'A Google sync is already running.' };
  if (typeof upsertHubContact !== 'function') return { ok: false, status: 500, message: 'upsertHubContact dependency missing.' };
  const { integration } = resolveCredentials(db);
  if (!integration?.cfg?.refresh_token) return { ok: false, status: 409, message: 'No Google account is connected yet.' };

  const fetchFn = fetcher(fetchFnOverride);
  if (!fetchFn) return { ok: false, status: 500, message: 'No fetch implementation available.' };

  job.running = true; job.phase = 'starting'; job.startedAt = Date.now(); job.finishedAt = 0;
  job.error = null; job.direction = direction;
  job.stats = { pulled: 0, pulledNew: 0, pulledRefreshed: 0, pulledSkipped: 0, pushedNew: 0, pushedUpdated: 0, deletedOnGoogle: 0, recreated: 0, errors: 0 };

  (async () => {
    try {
      const accessToken = await ensureAccessToken(db, { fetchFn });
      const stats = job.stats;

      /* ── PULL ── */
      if (direction === 'full' || direction === 'pull') {
        job.phase = 'pull';
        const markSynced = db.prepare('UPDATE hub_contacts SET g_synced_at = ? WHERE id = ?');
        const findExisting = db.prepare('SELECT id, updated_at, g_synced_at FROM hub_contacts WHERE phone = ?');
        const findById = db.prepare('SELECT * FROM hub_contacts WHERE id = ?');
        const toDeleteOnGoogle = [];
        let pageToken = '';
        let pulled = 0;
        do {
          const url = new URL(`${PEOPLE_BASE}people/me/connections`);
          url.searchParams.set('personFields', PERSON_FIELDS);
          url.searchParams.set('pageSize', String(PAGE_SIZE));
          if (pageToken) url.searchParams.set('pageToken', pageToken);
          const page = await gfetch(fetchFn, url, { token: accessToken });
          for (const person of (page.connections || [])) {
            const g = rowFromPerson(person);
            if (!g.phone) continue; /* no usable phone → cannot key a workspace row */
            const markers = readPersonMarkers(person);
            const managed = markers.source === 'wa-sync' && markers.contactId;
            const byId = managed ? findById.get(Number(markers.contactId) || 0) : null;
            const existing = findExisting.get(g.phone);
            /* Snapshot dirtiness BEFORE upserting: the upsert stamps
             * updated_at, but a row the user edited since the last sync must
             * stay eligible for PUSH (last-writer-wins two-way sync). */
            const dirtyBefore = !!(existing && existing.updated_at && existing.g_synced_at
              && Number(existing.updated_at) > Number(existing.g_synced_at));
            /* Cleanup (WP-script pattern): a managed Google contact whose
             * local row is gone — deleted here since the last sync — gets
             * deleted on Google instead of resurrecting forever. */
            if (managed && !byId && !existing) {
              toDeleteOnGoogle.push(person.resourceName);
              continue;
            }
            /* Hash skip (WP-script pattern): identical content on both sides
             * → zero DB writes, just refresh the sync stamp. */
            if (byId && markers.hash && !dirtyBefore && computeRowHash(byId) === markers.hash) {
              markSynced.run(Date.now(), byId.id);
              stats.pulledSkipped += 1;
              pulled += 1;
              continue;
            }
            const merged = { ...g, source: 'google-contacts' };
            const result = upsertHubContact(db, merged, { google: true });
            if (result.inserted) stats.pulledNew += 1;
            else stats.pulledRefreshed += 1;
            /* clean pulls are marked synced; dirty rows keep their old
             * g_synced_at so the push phase propagates local edits to Google */
            if (!dirtyBefore && result.id) markSynced.run(Date.now(), result.id);
            pulled += 1;
          }
          stats.pulled = pulled;
          pageToken = page.nextPageToken || '';
          await sleep(REQ_GAP_MS);
        } while (pageToken && pulled < MAX_PULL);

        /* Push-deletes: batch, paced, retried. A failed batch is counted as
         * an error and retried on the next sync — never fatal. */
        if (toDeleteOnGoogle.length) {
          job.phase = 'push-delete';
          const unique = [...new Set(toDeleteOnGoogle)];
          for (let i = 0; i < unique.length; i += BATCH_LIMIT) {
            const chunk = unique.slice(i, i + BATCH_LIMIT);
            try {
              await gfetchRetry(fetchFn, `${PEOPLE_BASE}people:batchDeleteContacts`, {
                method: 'POST', token: accessToken, body: { resourceNames: chunk },
              });
              stats.deletedOnGoogle += chunk.length;
            } catch {
              stats.errors += 1;
            }
            await sleep(REQ_GAP_MS);
          }
        }
      }

      /* ── PUSH (create) ── */
      if (direction === 'full' || direction === 'push') {
        const { clientId, clientSecret } = resolveCredentials(db);
        job.phase = 'push-create';
        const fresh = db.prepare(`
          SELECT * FROM hub_contacts
           WHERE COALESCE(g_resource, '') = ''
             AND phone IS NOT NULL AND length(replace(phone, '+', '')) >= 8
           ORDER BY id LIMIT ?`).all(MAX_PULL);
        for (let i = 0; i < fresh.length; i += BATCH_LIMIT) {
          const chunk = fresh.slice(i, i + BATCH_LIMIT);
          const contacts = chunk.map((row) => ({ person: personFromRow(row) }))
            .filter((c) => Object.keys(c.person).length);
          if (!contacts.length) continue;
          const out = await gfetchRetry(fetchFn, `${PEOPLE_BASE}people:batchCreateContacts?readMask=${PERSON_FIELDS}`, {
            method: 'POST', token: accessToken, body: { contacts },
          });
          const created = out?.createdPeople || [];
          const saveResource = db.prepare('UPDATE hub_contacts SET g_resource = ?, g_etag = ?, g_synced_at = ? WHERE id = ?');
          for (let k = 0; k < chunk.length && k < created.length; k++) {
            const person = created[k];
            if (!person?.resourceName) continue;
            saveResource.run(person.resourceName, person.etag || null, Date.now(), chunk[k].id);
            stats.pushedNew += 1;
          }
          await sleep(REQ_GAP_MS);
        }

        /* ── PUSH (update changed rows) — with the WP-script fallback: a
         * deterministic batch failure (etag/validation) falls back to
         * delete + re-create so the sync converges without per-person
         * surgery (RECREATE_ON_UPDATE). ── */
        job.phase = 'push-update';
        const changed = db.prepare(`
          SELECT * FROM hub_contacts
           WHERE COALESCE(g_resource, '') != ''
             AND (g_synced_at IS NULL OR (updated_at IS NOT NULL AND updated_at > g_synced_at))
           ORDER BY id LIMIT ?`).all(MAX_PULL);
        for (let i = 0; i < changed.length; i += BATCH_LIMIT) {
          const chunk = changed.slice(i, i + BATCH_LIMIT);
          const contacts = chunk.map((row) => ({
            person: { ...personFromRow(row), resourceName: row.g_resource, etag: row.g_etag || undefined },
          })).filter((c) => Object.keys(c.person).length > 2);
          if (!contacts.length) continue;
          const mark = db.prepare('UPDATE hub_contacts SET g_synced_at = ?, g_etag = COALESCE(g_etag, ?) WHERE id = ?');
          const now = Date.now();
          try {
            await gfetchRetry(fetchFn, `${PEOPLE_BASE}people:batchUpdateContacts?updatePersonFields=${PERSON_FIELDS}`, {
              method: 'POST', token: accessToken, body: { contacts },
            });
            for (const row of chunk) mark.run(now, null, row.id);
            stats.pushedUpdated += chunk.length;
          } catch (err) {
            if ([400, 403, 404, 409, 412].includes(Number(err?.status || 0))) {
              /* RECREATE_ON_UPDATE: delete the chunk, recreate from the
               * local source of truth, relink resource names. */
              try {
                await gfetchRetry(fetchFn, `${PEOPLE_BASE}people:batchDeleteContacts`, {
                  method: 'POST', token: accessToken, body: { resourceNames: chunk.map((r) => r.g_resource) },
                });
                const out = await gfetchRetry(fetchFn, `${PEOPLE_BASE}people:batchCreateContacts?readMask=${PERSON_FIELDS}`, {
                  method: 'POST', token: accessToken,
                  body: { contacts: chunk.map((row) => ({ person: personFromRow(row) })).filter((c) => Object.keys(c.person).length) },
                });
                const created = out?.createdPeople || [];
                const saveResource = db.prepare('UPDATE hub_contacts SET g_resource = ?, g_etag = ?, g_synced_at = ? WHERE id = ?');
                for (let k = 0; k < chunk.length && k < created.length; k++) {
                  if (!created[k]?.resourceName) continue;
                  saveResource.run(created[k].resourceName, created[k].etag || null, Date.now(), chunk[k].id);
                  stats.recreated += 1;
                }
                stats.pushedUpdated += chunk.length;
              } catch {
                stats.errors += 1;
              }
            } else {
              stats.errors += 1;
            }
          }
          await sleep(REQ_GAP_MS);
        }
      }

      job.phase = 'done';
      writeIntegrationConfig(db, { last_sync_at: Date.now(), last_sync_stats: { ...job.stats, direction } }, 'google-contacts', {
        enabled: 1, last_test_at: Date.now(), last_test_ok: 1,
        last_test_message: `sync ok — ${job.stats.pulled} pulled, ${job.stats.pushedNew + job.stats.pushedUpdated} pushed`,
      });
      if (logActivity) {
        try {
          logActivity(db, actor || 'system', 'synced Google Contacts',
            `${job.stats.pulled} pulled · ${job.stats.pushedNew} created · ${job.stats.pushedUpdated} updated`, 'contact', {});
        } catch {}
      }
    } catch (error) {
      job.error = error?.message || String(error);
      job.phase = 'failed';
      writeIntegrationConfig(db, { last_sync_stats: { ...job.stats, error: job.error, direction } }, 'google-contacts', {
        last_test_at: Date.now(), last_test_ok: 0, last_test_message: job.error.slice(0, 300),
      });
    } finally {
      job.running = false;
      job.finishedAt = Date.now();
    }
  })();

  return { ok: true, status: 202, data: jobState() };
}

/* ── public surface ───────────────────────────────────────────────────────── */

function connectionStatus(db) {
  const { clientId, integration, cfg } = resolveCredentials(db);
  const envCreds = !!(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET);
  return {
    configured: !!(clientId && (integration?.cfg?.client_secret || process.env.GOOGLE_CLIENT_SECRET)) || envCreds,
    credentialsFrom: integration?.cfg?.client_id ? 'integration' : (envCreds ? 'env' : null),
    connected: !!(cfg.refresh_token || integration?.enabled),
    account: cfg.account_email || null,
    accountName: cfg.account_name || null,
    lastSyncAt: cfg.last_sync_at || null,
    lastSyncStats: cfg.last_sync_stats || null,
    job: jobState(),
  };
}

function disconnect(db) {
  const integration = readIntegration(db);
  if (!integration) return { ok: false, message: 'google-contacts integration row missing.' };
  writeIntegrationConfig(db, {
    refresh_token: '', access_token: '', token_expires_at: 0, account_email: '', account_name: '',
    last_sync_at: 0, last_sync_stats: null,
  }, 'google-contacts', { enabled: 0, last_test_at: Date.now(), last_test_ok: null, last_test_message: 'disconnected' });
  try { db.prepare('UPDATE hub_contacts SET g_resource = NULL, g_etag = NULL, g_synced_at = NULL').run(); } catch {}
  return { ok: true };
}

module.exports = {
  /* oauth */
  buildAuthUrl, exchangeCode, refreshAccessToken, getAccountInfo,
  mintState, verifyState, ensureAccessToken,
  /* sync */
  runGoogleSync, connectionStatus, disconnect, jobState,
  /* mappers + helpers (exported for tests) */
  personFromRow, rowFromPerson, mergeGoogleIntoLocal, parseBirthday, formatBirthday,
  computeRowHash, readPersonMarkers, gfetchRetry,
  resolveCredentials, writeIntegrationConfig, readIntegration, normPhone,
  PERSON_FIELDS,
};
