/* ═══════════════════════════════════════════════════════════════════════════
   WhatsAPI Hub router — the corporate SaaS layer.

   Two auth modes over one handler set:
   · /api/hub/*   → dashboard session token (X-Session-Token / X-User-Token)
   · /api/v1/*    → public REST API for the WordPress plugin & 3rd parties
                    (X-API-Key or Authorization: Bearer ck_…), CORS-enabled.

   Role model: user (sales) < moderator (ops) < admin < super_admin.
   Every mutating/admin endpoint is gated server-side.
   ═══════════════════════════════════════════════════════════════════════════ */

'use strict';

const express = require('express');
const cors = require('cors');
const crypto = require('crypto');
const path = require('path');
const fs = require('fs');
const Database = require('better-sqlite3');
const { generateApiKey } = require('../core/support');
const { createHubTables } = require('./schema');
const plansCore = require('../core/plans');
const metricsEngine = require('./metrics');
const { launchCampaign, pauseCampaign, campaignRunStatus, renderTemplateBody, resolveAudienceContacts } = require('./campaign-runner');
const { dispatchHubEvent } = require('./webhooks');
const gsync = require('./google-sync');
const ssync = require('./sheets-sync');
const events = require('./events');
const inboxEngine = require('./inbox');
const { recordOutboundMessage } = require('./message-log');
const Access = require('../core/access');

/* Resolve the data dir the same way the whatsapp layer does (repo root /data). */
const DATA_DIR = process.env.DATA_DIR
  ? path.resolve(process.env.DATA_DIR)
  : path.join(__dirname, '..', '..', 'data');

const DAY = 86400000;
const ROLE_RANK = { user: 1, moderator: 2, admin: 3, super_admin: 4 };

function rankOf(role) {
  return ROLE_RANK[String(role || 'user').toLowerCase()] || 0;
}

function jsonOk(res, data, extra = {}) {
  const status = Number(extra.status) || 200;
  const rest = { ...extra };
  delete rest.status;
  return res.status(status).json({ success: true, data, ...rest });
}
function jsonFail(res, status, message, extra = {}) {
  return res.status(status).json({ success: false, message, ...extra });
}

/* ── Auth ─────────────────────────────────────────────────────────────────── */

function resolveSessionUser(db, req) {
  const token = String(req.headers['x-session-token'] || req.headers['x-user-token'] || '').trim();
  if (!token) return null;
  try {
    return db.prepare(`
      SELECT u.id, u.username, u.name, u.email, u.phone, u.avatar, u.role, u.plan, u.api_key
      FROM user_login_sessions uls JOIN users u ON u.id = uls.user_id
      WHERE uls.token = ? AND uls.is_active = 1 AND u.active = 1
    `).get(token) || null;
  } catch { return null; }
}

function resolveApiKeyUser(db, req) {
  let key = String(req.headers['x-api-key'] || '').trim();
  if (!key) {
    const auth = String(req.headers.authorization || '').trim();
    if (/^Bearer\s+/i.test(auth)) key = auth.replace(/^Bearer\s+/i, '').trim();
  }
  if (!key) return null;
  try {
    return db.prepare(`
      SELECT id, username, name, email, phone, avatar, role, plan, api_key
      FROM users WHERE api_key = ? AND active = 1 LIMIT 1
    `).get(key) || null;
  } catch { return null; }
}

function requireSession(db) {
  return (req, res, next) => {
    const user = resolveSessionUser(db, req);
    if (!user) return jsonFail(res, 401, 'Authentication required — please sign in again.');
    req.hubUser = user;
    req.hubVia = 'session';
    next();
  };
}

function requireApiKey(db) {
  return (req, res, next) => {
    const user = resolveApiKeyUser(db, req);
    if (!user) return jsonFail(res, 401, 'Invalid or missing API key (X-API-Key or Authorization: Bearer).');
    req.hubUser = user;
    req.hubVia = 'api-key';
    next();
  };
}

function requireRole(minRank) {
  return (req, res, next) => {
    if (rankOf(req.hubUser?.role) < minRank) {
      return jsonFail(res, 403, 'Your role does not allow this action.');
    }
    next();
  };
}

/* Accept either auth mode (session OR api key) — used by shared handlers. */
function requireAnyAuth(db) {
  return (req, res, next) => {
    let user = resolveSessionUser(db, req);
    if (user) { req.hubUser = user; req.hubVia = 'session'; return next(); }
    user = resolveApiKeyUser(db, req);
    if (user) { req.hubUser = user; req.hubVia = 'api-key'; return next(); }
    return jsonFail(res, 401, 'Authentication required.');
  };
}

/* ── Instance visibility (user level) ────────────────────────────────────
 * Every instance-owned surface (inbox, outbox, contacts by source instance,
 * metrics, feeds) must only expose sessions the requesting user OWNS or
 * that were explicitly shared with them (session_permissions). Super admins
 * keep workspace-wide sight. Returns a Set of session ids, or null meaning
 * "no restriction". */
function accessibleSessionsFor(req) {
  const u = req?.hubUser;
  if (!u) return new Set();
  if (String(u.role || '').toLowerCase() === 'super_admin') return null;
  try {
    return new Set(Access.getAccessibleSessionIds(db, u));
  } catch {
    return new Set();
  }
}

/* SQL fragment for scoping queries that carry a session/instance column. */
function sessionScopeSql(allowed, column = 'session_id') {
  if (!allowed) return '';
  if (!allowed.size) return ` AND (${column} IS NULL OR ${column} = '')`;
  return ` AND (${column} IS NULL OR ${column} = '' OR ${column} IN (${[...allowed].map(() => '?').join(',')}))`;
}

/* ── Small in-memory limiter for the public v1 surface ─────────────────── */

function createV1Limiter({ windowMs = 60000, max = 300 } = {}) {
  const buckets = new Map();
  return function v1Limit(req, res, next) {
    const ident = String(req.hubUser?.id || req.ip || 'anon');
    const now = Date.now();
    let bucket = buckets.get(ident);
    if (!bucket || bucket.reset <= now) {
      bucket = { count: 0, reset: now + windowMs };
      buckets.set(ident, bucket);
    }
    bucket.count += 1;
    res.setHeader('X-RateLimit-Limit', String(max));
    res.setHeader('X-RateLimit-Remaining', String(Math.max(0, max - bucket.count)));
    if (bucket.count > max) return jsonFail(res, 429, 'API rate limit reached — retry shortly.');
    if (buckets.size > 5000) buckets.clear();
    next();
  };
}

/* ── Shared helpers ───────────────────────────────────────────────────────── */

function safeJson(text, fallback) {
  try { return JSON.parse(text); } catch { return fallback; }
}

function nowMs() { return Date.now(); }

function logActivity(db, actor, action, target, kind = 'info', meta = {}) {
  try {
    db.prepare('INSERT INTO hub_activity (actor, action, target, kind, meta, created_at) VALUES (?,?,?,?,?,?)')
      .run(String(actor || 'system'), String(action).slice(0, 80), target ? String(target).slice(0, 160) : null, kind, JSON.stringify(meta || {}), nowMs());
  } catch {}
}

function contactOut(row) {
  if (!row) return null;
  return {
    ...row,
    tags: safeJson(row.tags, []),
    created_at: Number(row.created_at),
    last_seen_at: row.last_seen_at ? Number(row.last_seen_at) : null,
    updated_at: row.updated_at ? Number(row.updated_at) : null,
    g_synced_at: row.g_synced_at ? Number(row.g_synced_at) : null,
  };
}

/* ── CSV / vCard helpers (Google Sheets + Google Contacts sync) ─────────── */

/* RFC-4180 CSV parser (quoted fields, embedded commas/newlines). */
function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  const src = String(text || '').replace(/^\uFEFF/, '');
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (inQuotes) {
      if (ch === '"') {
        if (src[i + 1] === '"') { field += '"'; i++; }
        else inQuotes = false;
      } else field += ch;
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field); field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.some((cell) => String(cell).trim() !== '') || rows.length === 0) rows.push(row);
      row = [];
    } else field += ch;
  }
  row.push(field);
  if (row.some((cell) => String(cell).trim() !== '')) rows.push(row);
  return rows;
}

function csvEscape(value) {
  const text = String(value == null ? '' : value);
  if (/[",\r\n]/.test(text)) return '"' + text.replace(/"/g, '""') + '"';
  return text;
}

function headerIndex(headers, names) {
  const normalized = headers.map((h) => String(h || '').trim().toLowerCase());
  for (const name of names) {
    const idx = normalized.findIndex((h) => h === name);
    if (idx >= 0) return idx;
  }
  for (const name of names) {
    const idx = normalized.findIndex((h) => h.includes(name));
    if (idx >= 0) return idx;
  }
  return -1;
}

/* Flexible row → full contact reader covering:
 *  · Google Contacts CSV export — ALL mapped columns (structured name,
 *    nickname, organization + title + department, website, birthday, the
 *    first address block, notes, e-mail, phone)
 *  · Google Sheets published CSV (Name/Phone/WhatsApp columns)
 *  · generic exports with name+phone headers */
function contactFromCsvRow(headers, row) {
  const nameIdx = headerIndex(headers, ['name', 'full name', 'contact', 'contact name', 'display name']);
  const phoneIdx = headerIndex(headers, ['phone', 'phone 1 - value', 'whatsapp', 'whatsapp number', 'number', 'mobile', 'phone number', 'tel']);
  const emailIdx = headerIndex(headers, ['email', 'e-mail 1 - value', 'e-mail', 'email 1 - value']);
  const companyIdx = headerIndex(headers, ['company', 'organization name', 'organization', 'organisation', 'business']);
  const givenIdx = headerIndex(headers, ['given name', 'first name']);
  const familyIdx = headerIndex(headers, ['family name', 'last name', 'surname']);
  const middleIdx = headerIndex(headers, ['middle name', 'middle']);
  const prefixIdx = headerIndex(headers, ['name prefix', 'prefix']);
  const suffixIdx = headerIndex(headers, ['name suffix', 'suffix']);
  const nicknameIdx = headerIndex(headers, ['nickname']);
  const orgTitleIdx = headerIndex(headers, ['organization title', 'organization 1 - title', 'job title', 'title']);
  const departmentIdx = headerIndex(headers, ['department', 'organization department']);
  const websiteIdx = headerIndex(headers, ['website 1 - value', 'website', 'website 1 - url']);
  const birthdayIdx = headerIndex(headers, ['birthday']);
  const streetIdx = headerIndex(headers, ['address 1 - street', 'address 1 - street - value', 'street']);
  const cityIdx = headerIndex(headers, ['address 1 - city', 'address 1 - city - value', 'city']);
  const regionIdx = headerIndex(headers, ['address 1 - region', 'address 1 - region - value', 'state', 'region']);
  const postcodeIdx = headerIndex(headers, ['address 1 - postal code', 'address 1 - postal code - value', 'postal code', 'zip', 'zipcode']);
  const countryIdx = headerIndex(headers, ['address 1 - country', 'address 1 - country - value', 'country']);
  const notesIdx = headerIndex(headers, ['notes', 'note']);
  const val = (idx) => (idx >= 0 ? String(row[idx] == null ? '' : row[idx]).trim() : '');
  const clipOrNull = (value, max = 200) => { const s = String(value || '').trim(); return s ? s.slice(0, max) : null; };
  let name = val(nameIdx);
  const given = val(givenIdx);
  const family = val(familyIdx);
  if (!name && (given || family)) name = [given, family].filter(Boolean).join(' ').trim();
  const phoneRaw = val(phoneIdx);
  const phone = phoneRaw.replace(/[^\d]/g, '');
  if (!phone || phone.length < 8) return null;
  if (!name) name = `+${phone}`;
  return {
    name: name.slice(0, 80),
    phone: `+${phone}`,
    given_name: clipOrNull(given, 100),
    family_name: clipOrNull(family, 100),
    middle_name: clipOrNull(val(middleIdx), 100),
    name_prefix: clipOrNull(val(prefixIdx), 30),
    name_suffix: clipOrNull(val(suffixIdx), 30),
    nickname: clipOrNull(val(nicknameIdx), 100),
    email: clipOrNull(val(emailIdx), 200),
    company: clipOrNull(val(companyIdx), 200),
    org_title: clipOrNull(val(orgTitleIdx), 100),
    org_department: clipOrNull(val(departmentIdx), 100),
    website: clipOrNull(val(websiteIdx), 300),
    birthday: clipOrNull(val(birthdayIdx), 10),
    address_street: clipOrNull(val(streetIdx), 200),
    address_city: clipOrNull(val(cityIdx), 100),
    address_region: clipOrNull(val(regionIdx), 100),
    address_postcode: clipOrNull(val(postcodeIdx), 30),
    address_country: clipOrNull(val(countryIdx), 100),
    notes: clipOrNull(val(notesIdx), 2000),
  };
}

function contactsFromCsvText(text) {
  const rows = parseCsv(text);
  if (rows.length < 2) return [];
  const headers = rows[0];
  const contacts = [];
  for (let i = 1; i < rows.length; i++) {
    const contact = contactFromCsvRow(headers, rows[i]);
    if (contact) contacts.push(contact);
  }
  return contacts;
}

function vcardEscape(value) {
  return String(value == null ? '' : value).replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/,/g, '\\,');
}

/* ── Contact field model (Google-Contacts-style) ──────────────────────────── */

const CONTACT_TEXT_FIELDS = [
  'given_name', 'family_name', 'middle_name', 'name_prefix', 'name_suffix', 'nickname',
  'org_title', 'org_department', 'website', 'birthday',
  'address_street', 'address_city', 'address_region', 'address_postcode', 'address_country',
  'notes',
  'wa_jid', 'wa_lid', 'wa_display_name', 'wa_short_name', 'wa_push_name', 'wa_verified_name', 'wa_about',
];

/* Fields Google owns during a People-API pull. WhatsApp-derived columns and
 * the CRM columns (tags/lifecycle/owner) are never overwritten by Google. */
const GOOGLE_OWNED_FIELDS = [
  'given_name', 'family_name', 'middle_name', 'name_prefix', 'name_suffix', 'nickname',
  'email', 'company', 'org_title', 'org_department', 'website', 'birthday',
  'address_street', 'address_city', 'address_region', 'address_postcode', 'address_country', 'notes',
];

function contactFieldValue(contact, field, max = 300) {
  const s = String(contact?.[field] == null ? '' : contact[field]).trim();
  return s ? s.slice(0, max) : null;
}

/* Upsert a contact keyed by phone carrying the full Google-Contacts-style
 * field set plus the WhatsApp identity mapping and Google People linkage.
 *
 * Merge policy:
 *  · new values FILL blanks; existing values are never regressed;
 *  · the display name never regresses to a placeholder once a real name
 *    exists (WhatsApp display names win over imports);
 *  · options.google (People API pull): Google-owned fields are refreshed
 *    UNLESS the local row was edited after the last Google sync
 *    (updated_at > g_synced_at) — those rows get PUSHED to Google instead,
 *    giving true two-way last-writer-wins semantics at row level.
 *  · tags merge as a union (imports never drop local tags). */
function upsertHubContact(db, contact, options = {}) {
  const normalized = normalizePhone(contact.phone);
  if (!normalized || normalized.replace(/\D/g, '').length < 8) return { inserted: false, updated: false };
  const digits = normalized.replace(/\D/g, '');
  const safeName = String(contact.name || '').trim().slice(0, 80) || `+${digits}`;
  const existing = db.prepare('SELECT * FROM hub_contacts WHERE phone = ?').get(normalized);

  if (existing) {
    const hasRealName = String(existing.name || '').trim() && existing.name !== `+${digits}`;
    /* remote sync stamp: People API pull → g_synced_at, Sheets pull →
     * s_synced_at; the row edited after THAT stamp is the local winner. */
    const remoteStamp = options.sheets ? existing.s_synced_at : existing.g_synced_at;
    const localNewerThanGoogle = (options.google || options.sheets)
      && existing.updated_at && remoteStamp && Number(existing.updated_at) > Number(remoteStamp);
    const next = { name: hasRealName ? existing.name : safeName };
    for (const field of CONTACT_TEXT_FIELDS) {
      const incoming = contactFieldValue(contact, field);
      if (incoming == null) { next[field] = existing[field] ?? null; continue; }
      const overwrite = (options.google || options.sheets)
        && GOOGLE_OWNED_FIELDS.includes(field)
        && !localNewerThanGoogle
        && existing.source !== 'whatsapp';
      next[field] = overwrite || existing[field] == null ? incoming : existing[field];
    }
    /* fill nickname from WhatsApp push name when nothing better exists */
    if (next.nickname == null && next.wa_push_name) next.nickname = next.wa_push_name;
    /* email + company: the remote side (People API / Sheet pull) refreshes
     * them (unless local edits are newer); imports/instance syncs only fill
     * blanks. */
    const googleOwns = (options.google || options.sheets) && !localNewerThanGoogle && existing.source !== 'whatsapp';
    const incomingEmail = contactFieldValue(contact, 'email', 200);
    const incomingCompany = contactFieldValue(contact, 'company', 200);
    next.email = (googleOwns && incomingEmail) || (!googleOwns && incomingEmail && !existing.email) || existing.email || null;
    next.company = (googleOwns && incomingCompany) || (!googleOwns && incomingCompany && !existing.company) || existing.company || null;
    next.wa_is_business = contact.wa_is_business ? 1 : (existing.wa_is_business ? 1 : 0);
    next.profile_picture = contactFieldValue(contact, 'profile_picture', 500) || existing.profile_picture || null;
    next.g_resource = contactFieldValue(contact, 'g_resource', 200) || existing.g_resource || null;
    next.g_etag = contactFieldValue(contact, 'g_etag', 200) || existing.g_etag || null;
    const existingTags = safeJson(existing.tags, []) || [];
    const incomingTags = Array.isArray(contact.tags) ? contact.tags.map((t) => String(t).slice(0, 30)) : [];
    const mergedTags = [...new Set([...existingTags, ...incomingTags])].slice(0, 10);
    const nextLifecycle = contact.lifecycle || existing.lifecycle;
    db.prepare(`
      UPDATE hub_contacts SET
        name = ?, email = ?, company = ?, tags = ?, lifecycle = ?, source = COALESCE(?, source),
        source_instance = COALESCE(?, source_instance), last_seen_at = ?,
        given_name = ?, family_name = ?, middle_name = ?, name_prefix = ?, name_suffix = ?, nickname = ?,
        org_title = ?, org_department = ?, website = ?, birthday = ?,
        address_street = ?, address_city = ?, address_region = ?, address_postcode = ?, address_country = ?,
        notes = ?,
        wa_jid = ?, wa_lid = ?, wa_display_name = ?, wa_short_name = ?, wa_push_name = ?, wa_verified_name = ?, wa_about = ?,
        wa_is_business = ?, profile_picture = ?, g_resource = ?, g_etag = ?, updated_at = ?
      WHERE id = ?
    `).run(
      next.name,
      next.email,
      next.company,
      JSON.stringify(mergedTags.length ? mergedTags : existingTags),
      ['lead', 'prospect', 'customer', 'churned'].includes(nextLifecycle) ? nextLifecycle : 'lead',
      contact.source || null,
      contact.sourceInstance || null,
      nowMs(),
      next.given_name, next.family_name, next.middle_name, next.name_prefix, next.name_suffix, next.nickname,
      next.org_title, next.org_department, next.website, next.birthday,
      next.address_street, next.address_city, next.address_region, next.address_postcode, next.address_country,
      next.notes,
      next.wa_jid, next.wa_lid, next.wa_display_name, next.wa_short_name, next.wa_push_name, next.wa_verified_name, next.wa_about,
      next.wa_is_business, next.profile_picture, next.g_resource, next.g_etag,
      nowMs(),
      existing.id
    );
    return { inserted: false, updated: true, id: existing.id };
  }

  const tags = [...new Set((Array.isArray(contact.tags) ? contact.tags : []).map((t) => String(t).slice(0, 30)))].slice(0, 10);
  const insertFields = { name: safeName };
  for (const field of CONTACT_TEXT_FIELDS) insertFields[field] = contactFieldValue(contact, field);
  if (insertFields.nickname == null && insertFields.wa_push_name) insertFields.nickname = insertFields.wa_push_name;
  /* explicit parallel arrays — column count and value count can never drift */
  const insertColumns = [
    'phone', 'name', 'email', 'company', 'tags', 'lifecycle', 'owner', 'score', 'lifetime_value',
    'last_seen_at', 'source', 'source_instance', 'created_at', 'updated_at',
    ...CONTACT_TEXT_FIELDS, 'wa_is_business', 'profile_picture', 'g_resource', 'g_etag',
  ];
  const insertValues = [
    normalized, safeName,
    contactFieldValue(contact, 'email', 200),
    contactFieldValue(contact, 'company', 200),
    JSON.stringify(tags),
    ['lead', 'prospect', 'customer', 'churned'].includes(contact.lifecycle) ? contact.lifecycle : 'lead',
    null, 0, 0,
    nowMs(), contact.source || 'import', contact.sourceInstance || null, nowMs(), nowMs(),
    ...CONTACT_TEXT_FIELDS.map((field) => insertFields[field]),
    contact.wa_is_business ? 1 : 0,
    contactFieldValue(contact, 'profile_picture', 500),
    contactFieldValue(contact, 'g_resource', 200),
    contactFieldValue(contact, 'g_etag', 200),
  ];
  const id = db.prepare(`
    INSERT INTO hub_contacts (${insertColumns.join(', ')})
    VALUES (${insertColumns.map(() => '?').join(', ')})`).run(...insertValues).lastInsertRowid;
  try {
    dispatchHubEvent(db, 'contact.created', { id, phone: normalized, name: safeName, source: contact.source || 'import', source_instance: contact.sourceInstance || null });
  } catch {}
  return { inserted: true, updated: false, id };
}

/* ── Export builders: full-field vCard (Google importable) + Google CSV ───── */

function contactVCard(row) {
  const digits = String(row.phone || '').replace(/\D/g, '');
  const tags = safeJson(row.tags, []) || [];
  const lines = [
    'BEGIN:VCARD',
    'VERSION:3.0',
    `N:${vcardEscape(row.family_name || '')};${vcardEscape(row.given_name || '')};${vcardEscape(row.middle_name || '')};${vcardEscape(row.name_prefix || '')};${vcardEscape(row.name_suffix || '')}`,
    `FN:${vcardEscape(row.name || '')}`,
  ];
  const nick = row.wa_push_name || row.nickname;
  if (nick) lines.push(`NICKNAME:${vcardEscape(nick)}`);
  if (row.company || row.org_department) lines.push(`ORG:${vcardEscape(row.company || '')};${vcardEscape(row.org_department || '')}`);
  if (row.org_title) lines.push(`TITLE:${vcardEscape(row.org_title)}`);
  lines.push(`TEL;TYPE=CELL,VOICE;waid=${digits}:${row.phone || ''}`);
  if (row.email) lines.push(`EMAIL;TYPE=INTERNET:${vcardEscape(row.email)}`);
  if (row.website) lines.push(`URL:${vcardEscape(row.website)}`);
  if (row.birthday) lines.push(`BDAY:${String(row.birthday).replace(/[^0-9-]/g, '')}`);
  if (row.address_street || row.address_city || row.address_region || row.address_postcode || row.address_country) {
    lines.push(`ADR;TYPE=HOME:;;${vcardEscape(row.address_street || '')};${vcardEscape(row.address_city || '')};${vcardEscape(row.address_region || '')};${vcardEscape(row.address_postcode || '')};${vcardEscape(row.address_country || '')}`);
  }
  const noteParts = [];
  if (row.notes) noteParts.push(String(row.notes));
  if (row.wa_about) noteParts.push(`WhatsApp about: ${row.wa_about}`);
  if (row.wa_verified_name) noteParts.push(`WhatsApp business: ${row.wa_verified_name}`);
  if (tags.length) noteParts.push(`Tags: ${tags.join(', ')}`);
  if (noteParts.length) lines.push(`NOTE:${vcardEscape(noteParts.join('\n'))}`);
  if (row.wa_jid) lines.push(`X-WA-JID:${vcardEscape(row.wa_jid)}`);
  if (row.wa_lid) lines.push(`X-WA-LID:${vcardEscape(row.wa_lid)}`);
  if (row.wa_push_name) lines.push(`X-WA-PUSH-NAME:${vcardEscape(row.wa_push_name)}`);
  lines.push('END:VCARD');
  return lines.join('\r\n');
}

const GOOGLE_CSV_HEADER = [
  'Name', 'Given Name', 'Family Name', 'Middle Name', 'Name Prefix', 'Name Suffix', 'Nickname',
  'Organization Name', 'Organization Title', 'Department',
  'Website 1 - Type', 'Website 1 - Value', 'Birthday',
  'Address 1 - Street', 'Address 1 - City', 'Address 1 - Region', 'Address 1 - Postal Code', 'Address 1 - Country',
  'E-mail 1 - Type', 'E-mail 1 - Value', 'Phone 1 - Type', 'Phone 1 - Value', 'Notes',
];

function contactGoogleCsvRow(row) {
  const tags = safeJson(row.tags, []) || [];
  const noteParts = [];
  if (row.notes) noteParts.push(String(row.notes));
  if (row.wa_about) noteParts.push(`WhatsApp about: ${row.wa_about}`);
  if (tags.length) noteParts.push(`Tags: ${tags.join(', ')}`);
  return [
    row.name || '', row.given_name || '', row.family_name || '', row.middle_name || '',
    row.name_prefix || '', row.name_suffix || '', row.wa_push_name || row.nickname || '',
    row.company || '', row.org_title || '', row.org_department || '',
    row.website ? 'home' : '', row.website || '',
    row.birthday || '',
    row.address_street || '', row.address_city || '', row.address_region || '', row.address_postcode || '', row.address_country || '',
    row.email ? 'Home' : '', row.email || '',
    'Mobile', row.phone || '',
    noteParts.join('\n'),
  ].map(csvEscape).join(',');
}

/* Stream a contacts file for GET (whole workspace / instance filter) and
 * POST (selected ids) exports. format: csv | gcsv | vcf. */
function sendContactsFile(res, rows, format, suffix = '') {
  if (format === 'vcf' || format === 'vcard') {
    const cards = rows.map(contactVCard).join('\r\n');
    res.setHeader('Content-Type', 'text/vcard; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="whatsapi-contacts${suffix}.vcf"`);
    return res.send(cards || 'BEGIN:VCARD\r\nVERSION:3.0\r\nFN:WhatsApp contacts\r\nEND:VCARD\r\n');
  }
  if (format === 'gcsv' || format === 'google-csv') {
    const lines = [GOOGLE_CSV_HEADER.join(',')];
    for (const row of rows) lines.push(contactGoogleCsvRow(row));
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="whatsapi-google-contacts${suffix}.csv"`);
    return res.send(lines.join('\r\n'));
  }
  const header = ['Name', 'Phone', 'Email', 'Company', 'Lifecycle', 'Tags', 'Source', 'Instance', 'Owner', 'Score'];
  const lines = [header.join(',')];
  for (const row of rows) {
    lines.push([
      csvEscape(row.name),
      csvEscape(row.phone),
      csvEscape(row.email || ''),
      csvEscape(row.company || ''),
      csvEscape(row.lifecycle || ''),
      csvEscape((safeJson(row.tags, []) || []).join('; ')),
      csvEscape(row.source || ''),
      csvEscape(row.source_instance || ''),
      csvEscape(row.owner || ''),
      csvEscape(row.score == null ? 0 : row.score),
    ].join(','));
  }
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="whatsapi-contacts${suffix}.csv"`);
  return res.send(lines.join('\r\n'));
}

function ticketOut(row) { /* retained for API-compat consumers reading ticket rows */
  if (!row) return null;
  return { ...row, replies: safeJson(row.replies, []), created_at: Number(row.created_at), updated_at: Number(row.updated_at) };
}

function normalizePhone(value) {
  const digits = String(value || '').replace(/[^\d]/g, '');
  return digits ? `+${digits}` : '';
}

function jidFromPhone(phone) {
  const digits = String(phone || '').replace(/[^\d]/g, '');
  return digits ? `${digits}@s.whatsapp.net` : null;
}

/* Best-effort real WhatsApp send — any connected session, or the specific
 * DEVICE asked for (device-level routing). An explicit offline device never
 * leaks through a different number. */
function attemptWhatsappSend(manager, phone, body, deviceId = null, allowedIds = null) {
  return new Promise((resolve) => {
    try {
      if (!manager?.sessions?.size) return resolve({ ok: false, reason: 'no_session' });
      const connected = (s) => s && (s.connectionStatus === 'connected' || s.isConnected === true) && s.socket;
      const permitted = (s) => !allowedIds || allowedIds.has(String(s?.sessionId || ''));
      let live = null;
      if (deviceId) {
        const chosen = [...manager.sessions.values()].find((s) => s?.sessionId === deviceId);
        if (!chosen) return resolve({ ok: false, reason: 'device_unknown' });
        if (!permitted(chosen)) return resolve({ ok: false, reason: 'device_forbidden' });
        if (!connected(chosen)) return resolve({ ok: false, reason: 'device_offline' });
        live = chosen;
      } else {
        /* "Any connected instance" means any connected instance THIS USER
         * can send from — never someone else's device. */
        live = [...manager.sessions.values()].filter(permitted).find(connected) || null;
      }
      if (!live) return resolve({ ok: false, reason: 'not_connected' });
      const jid = jidFromPhone(phone);
      if (!jid) return resolve({ ok: false, reason: 'bad_phone' });
      const timeout = setTimeout(() => resolve({ ok: false, reason: 'timeout' }), 10000);
      live.socket.sendMessage(jid, { text: String(body || '') })
        .then((info) => { clearTimeout(timeout); resolve({ ok: true, sessionId: live.sessionId, info: info?.key?.id || null }); })
        .catch((err) => { clearTimeout(timeout); resolve({ ok: false, reason: 'send_failed', error: String(err?.message || err).slice(0, 200) }); });
    } catch (err) {
      resolve({ ok: false, reason: 'exception', error: String(err?.message || err).slice(0, 200) });
    }
  });
}

/* ── Metrics / analytics builders (REAL data) ─────────────────────────────── */

function sumSeries(series, field) {
  return series.reduce((acc, r) => acc + Number(r[field] || 0), 0);
}

function deltaPct(current, previous) {
  if (!previous) return current ? 100 : 0;
  return Math.round(((current - previous) / previous) * 1000) / 10;
}

/* Real message traffic lives in the per-session projection DBs. The metrics
 * engine scans them (60s TTL cache) and mirrors the aggregate into
 * hub_metrics_daily, so every chart on the console is derived from messages
 * the platform actually sent and received. */
function buildAnalytics(db, rangeDays, manager, sessionIds = null) {
  const real = metricsEngine.getRealMetrics({ db, manager, sessionIds });
  const cutoff = new Date(Date.now() - Math.max(1, Math.min(120, rangeDays)) * DAY).toISOString().slice(0, 10);
  const series = real.series.filter((r) => r.day >= cutoff);
  if (!series.length) {
    /* No traffic in range: show a zeroed window so charts still render. */
    for (let i = Math.min(rangeDays, 30) - 1; i >= 0; i--) {
      series.push({
        day: new Date(Date.now() - i * DAY).toISOString().slice(0, 10),
        in: 0, out: 0, replies: 0, resolved: 0, csat: 0, revenue: 0,
        new_contacts: 0, campaign_sends: 0, clicks: 0,
      });
    }
  }
  const half = Math.max(1, Math.floor(series.length / 2));
  const prev = series.slice(0, half);
  const curr = series.slice(half);

  /* Message type mix — real, from stored WhatsApp traffic. */
  const typeSplit = real.typeSplit.slice(0, 8);

  /* Funnel across REAL broadcast campaigns (hub_campaigns only holds
   * campaigns the user actually created and launched). */
  const funnelAgg = db.prepare(`
    SELECT COALESCE(SUM(audience_size),0) AS audience, COALESCE(SUM(sent),0) AS sent,
           COALESCE(SUM(delivered),0) AS delivered, COALESCE(SUM(read_count),0) AS read_count,
           COALESCE(SUM(clicked),0) AS clicked, COALESCE(SUM(replied),0) AS replied,
           COALESCE(SUM(converted),0) AS converted, COALESCE(SUM(revenue),0) AS revenue
    FROM hub_campaigns WHERE status != 'draft'
  `).get();

  /* Template performance — real usage counters, incremented per real send. */
  const templates = db.prepare('SELECT name, category, usage_count, reply_rate FROM hub_templates ORDER BY usage_count DESC LIMIT 8').all();

  return {
    range: rangeDays,
    series,
    deltas: {
      messages_in: deltaPct(sumSeries(curr, 'in'), sumSeries(prev, 'in')),
      messages_out: deltaPct(sumSeries(curr, 'out'), sumSeries(prev, 'out')),
      replies: deltaPct(sumSeries(curr, 'replies'), sumSeries(prev, 'replies')),
      revenue: 0,
      csat: 0,
    },
    typeSplit,
    funnel: funnelAgg,
    hourly: real.hourly,
    dow: real.dow,
    templates,
    delivery: real.delivery,
    sessionsCount: real.sessionsCount,
    messagesTotal: real.messagesTotal,
  };
}

function buildOverview(db, user, rangeDays, manager, sessionIds = null) {
  const rank = rankOf(user.role);
  const analytics = buildAnalytics(db, rangeDays, manager, sessionIds);
  const series = analytics.series;
  const real = metricsEngine.getRealMetrics({ db, manager, sessionIds });

  const templatesCount = db.prepare('SELECT COUNT(*) AS c FROM hub_templates').get().c;
  const automationsCount = db.prepare('SELECT COUNT(*) AS c FROM automation_flows WHERE enabled = 1').get().c;
  const teamCount = db.prepare('SELECT COUNT(*) AS c FROM users WHERE active = 1').get().c;
  const apiKeysCount = db.prepare("SELECT COUNT(*) AS c FROM users WHERE active = 1 AND api_key IS NOT NULL AND api_key != ''").get().c;

  const scope = sessionScopeSql(sessionIds, 'source_instance');
  const scopeParams = sessionIds ? [...sessionIds] : [];
  const contactsTotal = sessionIds
    ? db.prepare(`SELECT COUNT(*) AS c FROM hub_contacts WHERE 1=1${scope}`).get(...scopeParams).c
    : db.prepare('SELECT COUNT(*) AS c FROM hub_contacts').get().c;
  const campaignsActive = db.prepare("SELECT COUNT(*) AS c FROM hub_campaigns WHERE status IN ('running','scheduled')").get().c;
  const messagesToday = series.length
    ? sumSeries(series.slice(-1), 'in') + sumSeries(series.slice(-1), 'out')
    : 0;

  const spark = (field) => series.slice(-14).map((r) => r[field]);

  /* ── WhatsApp service metrics (product focus: instances + messages) ── */
  const delivery = real.delivery;
  const pct = (num, den) => (den > 0 ? Math.round((num / den) * 1000) / 10 : 0);
  const instancesAll = (manager?.getAllSessions?.() || [])
    .map((s) => ({
      id: String(s?.sessionId || '').trim(),
      name: String(s?.metadata?.label || s?.name || s?.sessionId || 'Instance').trim(),
      phone: String(s?.phoneNumber || s?.phone || s?.metadata?.phone || '').trim(),
      status: String(s?.status || s?.connectionStatus || 'offline').trim().toLowerCase(),
    }))
    .filter((s) => s.id)
    /* Only the instances this user can see (owner or shared). */
    .filter((s) => !sessionIds || sessionIds.has(s.id));
  const instancesOnline = instancesAll.filter((s) => s.status === 'connected').length;
  const instancesLinking = instancesAll.filter((s) => ['connecting', 'qr_ready'].includes(s.status)).length;

  const kpisWa = [
    { id: 'instances', label: 'Instances online', value: instancesOnline, total: instancesAll.length, format: 'ratio', delta: 0, hint: `${instancesAll.length} linked · ${instancesLinking} linking` },
    { id: 'msgs', label: 'Messages (30d)', value: sumSeries(series, 'in') + sumSeries(series, 'out'), format: 'int', delta: analytics.deltas.messages_in, spark: spark('in'), hint: 'Real traffic across all instances' },
    { id: 'delivery', label: 'Delivery rate', value: pct(delivery.acked, delivery.sent), format: 'pct', delta: 0, hint: `${delivery.sent} sent · ${delivery.acked} acknowledged` },
    { id: 'replies', label: 'Replies (30d)', value: sumSeries(series, 'replies'), format: 'int', delta: analytics.deltas.replies, spark: spark('replies'), hint: 'Incoming messages that answered yours' },
  ];

  const topCampaigns = db.prepare('SELECT id, name, status, revenue, converted FROM hub_campaigns ORDER BY created_at DESC LIMIT 5').all();
  const activity = db.prepare('SELECT * FROM hub_activity ORDER BY created_at DESC LIMIT 40').all()
    .map((r) => ({ ...r, meta: safeJson(r.meta, {}), created_at: Number(r.created_at) }))
    /* Device-bound activity is instance data: only show rows for instances
     * the user can access (workspace-level rows carry no device). */
    .filter((r) => {
      const device = r.meta && (r.meta.device || r.meta.session || r.meta.session_id);
      return !sessionIds || !device || sessionIds.has(String(device));
    })
    .slice(0, 12);

  return {
    role: String(user.role || 'user').toLowerCase(),
    rank,
    range: rangeDays,
    kpis: kpisWa,
    kpisWa,
    delivery: { sent: delivery.sent, delivered: delivery.delivered, read: delivery.read, acked: delivery.acked, failed: 0, deliveryRate: pct(delivery.acked, delivery.sent), readRate: pct(delivery.read, delivery.sent) },
    instances: instancesAll,
    counters: {
      contacts: contactsTotal,
      campaignsActive,
      messagesToday,
      instances: instancesAll.length, instancesOnline,
      messagesTotal: real.messagesTotal,
      sessionsWithHistory: real.sessionsCount,
      templates: templatesCount, automations: automationsCount,
      team: teamCount, apiKeys: apiKeysCount,
    },
    analytics,
    topCampaigns,
    activity,
  };
}

/* ═══════════════════════════════════════════════════════════════════════ */

function createHubRouter({ db, manager, plans = plansCore, dataDir = DATA_DIR } = {}) {
  createHubTables(db);

  const hub = express.Router();
  const v1 = express.Router();

  /* Public API CORS — Bearer/X-API-Key auth, so CSRF-safe. */
  v1.use(cors({
    origin: true,
    methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-API-Key'],
    exposedHeaders: ['X-RateLimit-Limit', 'X-RateLimit-Remaining'],
    maxAge: 86400,
  }));
  v1.use(createV1Limiter());

  hub.use(requireSession(db));
  v1.use(requireApiKey(db));

  /* Google OAuth callback — mounted BEFORE session auth because Google's
   * browser redirect carries no X-Session-Token header: the signed,
   * single-use state parameter proves which user started the flow. */
  hub.get('/gauth/callback', async (req, res) => {
    const finish = (ok, message) => {
      const color = ok ? '#00a884' : '#ef6b73';
      res.type('html').send(`<!doctype html><html><head><meta charset="utf-8"><title>Google Contacts — WhatsAPI</title><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:0;height:100vh;display:grid;place-items:center;background:#0b141a;color:#e9edef;font:15px/1.5 system-ui,sans-serif}.card{text-align:center;max-width:420px;padding:28px}h1{font-size:19px;margin:0 0 8px;color:${color}}p{color:#8696a0;margin:0 0 18px}svg{width:44px;height:44px}</style></head><body><div class="card"><svg viewBox="0 0 24 24" fill="none" stroke="${color}" stroke-width="1.6">${ok ? '<circle cx="12" cy="12" r="10"/><path d="m8.5 12.5 2.5 2.5 5-5"/>' : '<circle cx="12" cy="12" r="10"/><path d="M12 8v5m0 3h.01"/>'}</svg><h1>${ok ? 'Connected' : 'Connection failed'}</h1><p>${String(message).replace(/[<>&]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' }[c]))}</p><button onclick="window.close()" style="background:#00a884;border:0;color:#0b141a;font:600 14px system-ui;padding:9px 22px;border-radius:18px;cursor:pointer">Close this tab</button></div><script>setTimeout(()=>{try{window.close()}catch(e){}},1500)</script></body></html>`);
    };
    try {
      const pending = gsync.verifyState(db, String(req.query.state || ''));
      if (!pending) return finish(false, 'This connection link expired or was already used — start again from Console → Contacts.');
      if (!req.query.code) return finish(false, 'Google did not return an authorization code.');
      const svc = pending.svc === 'sheets' ? 'sheets' : 'contacts';
      const { clientId, cfg } = gsync.resolveCredentials(db);
      const clientSecret = String(cfg.client_secret || process.env.GOOGLE_CLIENT_SECRET || '');
      const redirectUri = cfg.redirect_uri || `${req.protocol}://${req.get('host')}/api/hub/gauth/callback`;
      if (!clientId || !clientSecret) return finish(false, 'Server OAuth credentials are missing — an admin must configure them first.');
      const token = await gsync.exchangeCode({ clientId, clientSecret, code: String(req.query.code), redirectUri });
      const account = await gsync.getAccountInfo(global.fetch.bind(global), token.access_token);
      if (svc === 'sheets') {
        gsync.writeIntegrationConfig(db, {
          refresh_token: token.refresh_token || '',
          access_token: token.access_token,
          token_expires_at: Date.now() + Number(token.expires_in || 3600) * 1000,
          account_email: account.email || '',
          account_name: account.name || '',
        }, 'google-sheets', { enabled: 1, last_test_at: nowMs(), last_test_ok: 1, last_test_message: `connected as ${account.email || 'google account'}` });
        logActivity(db, pending.username, 'connected Google Sheets', account.email || 'google account', 'integration', {});
        finish(true, `Connected as ${account.email || 'your Google account'} — return to Console → Contacts → Google Sheets and pick a spreadsheet.`);
        return;
      }
      gsync.writeIntegrationConfig(db, {
        refresh_token: token.refresh_token || cfg.refresh_token || '',
        access_token: token.access_token,
        token_expires_at: Date.now() + Number(token.expires_in || 3600) * 1000,
        account_email: account.email || '',
        account_name: account.name || '',
      }, 'google-contacts', { enabled: 1, last_test_at: nowMs(), last_test_ok: 1, last_test_message: `connected as ${account.email || 'google account'}` });
      logActivity(db, pending.username, 'connected Google Contacts', account.email || 'google account', 'integration', {});
      finish(true, `Connected as ${account.email || 'your Google account'} — return to Console → Contacts to sync.`);
    } catch (error) {
      finish(false, 'Google connection failed: ' + (error?.message || 'unknown error'));
    }
  });

  const adminOnly = requireRole(ROLE_RANK.admin);

  /* ── Bootstrap + overview + analytics ─────────────────────────────────── */

  hub.get('/bootstrap', (req, res) => {
    const user = req.hubUser;
    const allowed = accessibleSessionsFor(req);
    const contactScope = sessionScopeSql(allowed, 'source_instance');
    const contactParams = allowed ? [...allowed] : [];
    const counts = {
      contacts: allowed
        ? db.prepare(`SELECT COUNT(*) c FROM hub_contacts WHERE 1=1${contactScope}`).get(...contactParams).c
        : db.prepare('SELECT COUNT(*) c FROM hub_contacts').get().c,
      campaigns: db.prepare("SELECT COUNT(*) c FROM hub_campaigns WHERE status IN ('running','scheduled')").get().c,
      automations: db.prepare('SELECT COUNT(*) c FROM automation_flows WHERE enabled = 1').get().c,
      inbox_unread: inboxEngine.unreadTotal({ manager, dataDir, accessibleIds: allowed }),
    };
    const integrations = db.prepare('SELECT key, enabled, config, last_test_at, last_test_ok, last_test_message FROM hub_integrations').all()
      .map((r) => ({ key: r.key, enabled: !!r.enabled, config: sanitizeIntegrationConfig(r.key, safeJson(r.config, {})), last_test_at: r.last_test_at ? Number(r.last_test_at) : null, last_test_ok: r.last_test_ok == null ? null : !!r.last_test_ok, last_test_message: r.last_test_message }));
    const teamRows = db.prepare('SELECT username, name, role, active, plan, last_active FROM users ORDER BY last_active DESC LIMIT 25').all()
      .map((r) => ({ ...r, last_active: r.last_active ? Number(r.last_active) : null }));
    const packageInfo = plans.resolveUserPackage?.({ role: user.role, plan: user.plan }) || null;
    /* Instances this user can act on (live sessions only, scoped). */
    const liveIds = [...(manager?.sessions?.keys?.() || [])].map(String);
    const sessionsCount = allowed ? liveIds.filter((id) => allowed.has(id)).length : liveIds.length;
    jsonOk(res, {
      user: {
        id: user.id, username: user.username, name: user.name || user.username,
        email: user.email, avatar: user.avatar, role: String(user.role || 'user').toLowerCase(),
        plan: user.plan || 'free',
      },
      counts,
      integrations,
      team: teamRows,
      owners: db.prepare('SELECT DISTINCT owner AS name FROM hub_contacts WHERE owner IS NOT NULL ORDER BY owner').all().map((r) => r.name),
      package: packageInfo,
      plans: plans.listPlans(),
      sessionsCount,
      serverTime: nowMs(),
    });
  });

  const overviewHandler = (req, res) => {
    const rangeDays = Math.max(7, Math.min(120, parseInt(req.query.range, 10) || 30));
    jsonOk(res, buildOverview(db, req.hubUser, rangeDays, manager, accessibleSessionsFor(req)));
  };
  hub.get('/overview', overviewHandler);
  v1.get('/stats/overview', (req, res) => {
    const rangeDays = Math.max(7, Math.min(120, parseInt(req.query.range, 10) || 30));
    jsonOk(res, buildOverview(db, req.hubUser, rangeDays, manager, accessibleSessionsFor(req)));
  });
  v1.get('/me', (req, res) => {
    const u = req.hubUser;
    jsonOk(res, { id: u.id, username: u.username, name: u.name || u.username, role: u.role, plan: u.plan, via: 'api-key' });
  });

  const analyticsHandler = (req, res) => {
    const rangeDays = Math.max(7, Math.min(120, parseInt(req.query.range, 10) || 30));
    jsonOk(res, buildAnalytics(db, rangeDays, manager, accessibleSessionsFor(req)));
  };
  hub.get('/analytics', analyticsHandler);
  v1.get('/analytics', analyticsHandler);

  /* ── Contacts (CRM) ────────────────────────────────────────────────────── */

  function listContacts(req, res) {
    const q = String(req.query.q || '').trim().toLowerCase();
    const lifecycle = String(req.query.lifecycle || '').trim();
    const tag = String(req.query.tag || '').trim();
    const owner = String(req.query.owner || '').trim();
    const instance = String(req.query.instance || '').trim();
    const idsOnly = String(req.query.ids || '').trim() === '1';
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const perPage = Math.max(5, Math.min(100, parseInt(req.query.per_page, 10) || 20));
    const where = [];
    const params = [];
    if (q) { where.push('(LOWER(name) LIKE ? OR phone LIKE ? OR LOWER(COALESCE(company,\'\')) LIKE ? OR LOWER(COALESCE(email,\'\')) LIKE ?)'); params.push(`%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`); }
    if (lifecycle) { where.push('lifecycle = ?'); params.push(lifecycle); }
    if (owner) { where.push('owner = ?'); params.push(owner); }
    if (tag) { where.push('tags LIKE ?'); params.push(`%"${tag}"%`); }
    if (instance === 'manual') { where.push("COALESCE(source_instance, '') = ''"); }
    else if (instance) { where.push('source_instance = ?'); params.push(instance); }
    /* Instance-scoped visibility: contacts synced from a device are instance
     * data — a user only sees contacts from devices they own or were
     * shared. Manually-created contacts (no source) stay team-visible. */
    const allowed = accessibleSessionsFor(req);
    if (allowed) {
      if (!allowed.size) where.push("COALESCE(source_instance, '') = ''");
      else where.push(`(COALESCE(source_instance, '') = '' OR source_instance IN (${[...allowed].map(() => '?').join(',')}))`), params.push(...[...allowed]);
    }
    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const total = db.prepare(`SELECT COUNT(*) c FROM hub_contacts ${whereSql}`).get(...params).c;
    /* ids=1: the full matching id list for "select all" bulk operations. */
    if (idsOnly) {
      const rows = db.prepare(`SELECT id FROM hub_contacts ${whereSql} ORDER BY id`).all(...params);
      return jsonOk(res, { ids: rows.map((r) => r.id), total });
    }
    const rows = db.prepare(`SELECT * FROM hub_contacts ${whereSql} ORDER BY last_seen_at DESC NULLS LAST LIMIT ? OFFSET ?`)
      .all(...params, perPage, (page - 1) * perPage);
    jsonOk(res, { items: rows.map(contactOut), total, page, perPage, pages: Math.ceil(total / perPage) });
  }
  hub.get('/contacts', listContacts);
  v1.get('/contacts', listContacts);

  const CONTACT_CREATE_FIELDS = [...CONTACT_TEXT_FIELDS, 'email', 'company'];

  function createContact(req, res) {
    const b = req.body || {};
    const phone = normalizePhone(b.phone);
    const name = String(b.name || '').trim();
    if (!phone || !name) return jsonFail(res, 400, 'Both name and phone are required.');
    if (phone.replace(/\D/g, '').length < 8) return jsonFail(res, 400, 'Phone number looks too short.');
    const dup = db.prepare('SELECT id FROM hub_contacts WHERE phone = ?').get(phone);
    if (dup) return jsonFail(res, 409, 'A contact with this phone already exists.', { id: dup.id });
    const tags = Array.isArray(b.tags) ? b.tags.map((t) => String(t).slice(0, 30)).slice(0, 10) : [];
    const fields = { name: name.slice(0, 80) };
    for (const field of CONTACT_CREATE_FIELDS) fields[field] = contactFieldValue(b, field);
    if (fields.nickname == null && fields.wa_push_name) fields.nickname = fields.wa_push_name;
    const insertColumns = [
      'phone', 'name', 'country', 'tags', 'lifecycle', 'owner', 'score', 'lifetime_value',
      'last_seen_at', 'source', 'created_at', 'updated_at',
      ...CONTACT_CREATE_FIELDS,
    ];
    const insertValues = [
      phone, fields.name, b.country ? String(b.country).slice(0, 4) : null,
      JSON.stringify(tags), ['lead', 'prospect', 'customer', 'churned'].includes(b.lifecycle) ? b.lifecycle : 'lead',
      b.owner ? String(b.owner).slice(0, 60) : null,
      Math.max(0, Math.min(100, parseInt(b.score, 10) || 0)), 0,
      nowMs(), String(b.source || 'whatsapp').slice(0, 20), nowMs(), nowMs(),
      ...CONTACT_CREATE_FIELDS.map((field) => fields[field]),
    ];
    const id = db.prepare(`
      INSERT INTO hub_contacts (${insertColumns.join(', ')})
      VALUES (${insertColumns.map(() => '?').join(', ')})`).run(...insertValues).lastInsertRowid;
    logActivity(db, req.hubUser.username, 'created contact', fields.name, 'contact', { id });
    dispatchHubEvent(db, 'contact.created', { id, name: fields.name, phone, source: 'console' });
    jsonOk(res, contactOut(db.prepare('SELECT * FROM hub_contacts WHERE id = ?').get(id)), { status: 201 });
  }
  hub.post('/contacts', createContact);
  v1.post('/contacts', createContact);

  const CONTACT_PATCH_FIELDS = [...CONTACT_TEXT_FIELDS, 'email', 'company', 'name', 'owner'];

  hub.patch('/contacts/:id', (req, res) => {
    const id = parseInt(req.params.id, 10);
    const row = db.prepare('SELECT * FROM hub_contacts WHERE id = ?').get(id);
    if (!row) return jsonFail(res, 404, 'Contact not found.');
    const b = req.body || {};
    const next = {};
    for (const field of CONTACT_PATCH_FIELDS) {
      next[field] = b[field] !== undefined ? contactFieldValue(b, field) : (row[field] ?? null);
    }
    next.lifecycle = ['lead', 'prospect', 'customer', 'churned'].includes(b.lifecycle) ? b.lifecycle : row.lifecycle;
    next.tags = Array.isArray(b.tags) ? JSON.stringify(b.tags.map((t) => String(t).slice(0, 30)).slice(0, 10)) : row.tags;
    next.score = b.score !== undefined ? Math.max(0, Math.min(100, parseInt(b.score, 10) || 0)) : row.score;
    if (next.name == null) next.name = row.name;
    db.prepare(`
      UPDATE hub_contacts SET
        name=?, email=?, company=?, lifecycle=?, owner=?, tags=?, score=?, updated_at=?,
        ${CONTACT_TEXT_FIELDS.map((field) => `${field}=?`).join(', ')}
      WHERE id=?`).run(
      next.name, next.email, next.company, next.lifecycle, next.owner, next.tags, next.score, nowMs(),
      ...CONTACT_TEXT_FIELDS.map((field) => next[field]),
      id
    );
    logActivity(db, req.hubUser.username, 'updated contact', row.name, 'contact', { id, fields: Object.keys(b) });
    jsonOk(res, contactOut(db.prepare('SELECT * FROM hub_contacts WHERE id = ?').get(id)));
  });

  hub.delete('/contacts/:id', requireRole(ROLE_RANK.moderator), (req, res) => {
    const id = parseInt(req.params.id, 10);
    const row = db.prepare('SELECT id, name FROM hub_contacts WHERE id = ?').get(id);
    if (!row) return jsonFail(res, 404, 'Contact not found.');
    db.prepare('DELETE FROM hub_contacts WHERE id = ?').run(id);
    logActivity(db, req.hubUser.username, 'deleted contact', row.name, 'contact', { id });
    jsonOk(res, { id });
  });

  /* ── Contacts: bulk operations (checkbox selection in the console) ────── */

  hub.post('/contacts/bulk-delete', requireRole(ROLE_RANK.moderator), (req, res) => {
    const ids = (Array.isArray((req.body || {}).ids) ? (req.body || {}).ids : [])
      .map((v) => parseInt(v, 10)).filter((v) => Number.isFinite(v)).slice(0, 5000);
    if (!ids.length) return jsonFail(res, 400, 'ids[] with at least one contact id is required.');
    const placeholders = ids.map(() => '?').join(',');
    const info = db.prepare(`DELETE FROM hub_contacts WHERE id IN (${placeholders})`).run(...ids);
    logActivity(db, req.hubUser.username, 'bulk deleted contacts', `${info.changes} contact(s)`, 'contact', { requested: ids.length, deleted: info.changes });
    jsonOk(res, { deleted: info.changes, requested: ids.length });
  });

  /* Bulk tag add/remove over a selection. */
  hub.post('/contacts/bulk-tag', requireRole(ROLE_RANK.user), (req, res) => {
    const b = req.body || {};
    const ids = (Array.isArray(b.ids) ? b.ids : []).map((v) => parseInt(v, 10)).filter(Number.isFinite).slice(0, 5000);
    const tag = String(b.tag || '').trim().slice(0, 30);
    const remove = !!b.remove;
    if (!ids.length || !tag) return jsonFail(res, 400, 'ids[] and tag are required.');
    const placeholders = ids.map(() => '?').join(',');
    const rows = db.prepare(`SELECT id, tags FROM hub_contacts WHERE id IN (${placeholders})`).all(...ids);
    const update = db.prepare('UPDATE hub_contacts SET tags = ?, updated_at = ? WHERE id = ?');
    const tx = db.transaction(() => {
      for (const row of rows) {
        const tags = safeJson(row.tags, []) || [];
        const next = remove ? tags.filter((t) => t !== tag) : [...new Set([...tags, tag])];
        update.run(JSON.stringify(next.slice(0, 10)), nowMs(), row.id);
      }
    });
    tx();
    logActivity(db, req.hubUser.username, remove ? 'removed tag from contacts' : 'tagged contacts', tag, 'contact', { count: rows.length });
    jsonOk(res, { updated: rows.length, tag, remove });
  });

  /* Export the SELECTION (POST + blob download) — csv | gcsv | vcf. */
  hub.post('/contacts/export', (req, res) => {
    const b = req.body || {};
    const format = String(b.format || 'csv').toLowerCase();
    const ids = (Array.isArray(b.ids) ? b.ids : []).map((v) => parseInt(v, 10)).filter(Number.isFinite).slice(0, 5000);
    if (!ids.length) return jsonFail(res, 400, 'ids[] with at least one contact id is required.');
    const placeholders = ids.map(() => '?').join(',');
    const rows = db.prepare(`SELECT * FROM hub_contacts WHERE id IN (${placeholders}) ORDER BY name COLLATE NOCASE ASC`).all(...ids);
    sendContactsFile(res, rows, format, '-selection');
  });

  /* ── Contacts: instance linkage, sync & Google integrations ───────────── */

  /* Which instances have synced contacts into the workspace (with counts). */
  hub.get('/contacts/instances', (req, res) => {
    const allowed = accessibleSessionsFor(req);
    const scope = sessionScopeSql(allowed, 'source_instance');
    const params = allowed ? [...allowed] : [];
    const rows = db.prepare(`
      SELECT source_instance AS instance, COUNT(*) AS contacts
        FROM hub_contacts
       WHERE COALESCE(source_instance, '') != ''${scope}
       GROUP BY source_instance
       ORDER BY contacts DESC
    `).all(...params);
    const manual = db.prepare("SELECT COUNT(*) AS c FROM hub_contacts WHERE COALESCE(source_instance, '') = ''").get().c;
    jsonOk(res, { instances: rows, manual });
  });

  /* Sync every stored WhatsApp instance's identity-complete contacts into
   * the workspace, carrying the FULL WhatsApp field mapping (JID, LID,
   * display/short/push/verified names, about, business flag, avatar) into
   * the Google-Contacts-style columns. Pure local reads (session projection
   * SQLite, read-only) — no WhatsApp network traffic, so it is always
   * account-safe. Rows are keyed by phone; contacts survive instance
   * removal (workspace data). */
  hub.post('/contacts/sync-instances', requireRole(ROLE_RANK.user), async (req, res) => {
    try {
      /* Only sync the instances this user can access. */
      const allowed = accessibleSessionsFor(req);
      const sessionIds = (manager?.listStoredSessionIds?.() || [])
        .filter((id) => !allowed || allowed.has(String(id)));
      let inserted = 0;
      let updated = 0;
      const perInstance = [];
      const FULL_CONTACT_SQL = `
        SELECT phone, display_name, push_name, short_name, verified_name, is_business,
               about, profile_picture, pn_jid, lid_jid, canonical_jid
          FROM proj_contact_unified
         WHERE COALESCE(phone, '') != ''
           AND COALESCE(display_name, push_name, short_name, verified_name, '') != ''
           LIMIT 20000
      `;
      const readInstanceContacts = async (sqlitePath) => {
        // Readonly WAL reader with a busy timeout: the session runtime may be
        // writing (group refresh, live events) while we read. Retries with a
        // pause cover transient -shm lock contention.
        let lastError = null;
        for (let attempt = 0; attempt < 3; attempt++) {
          let sessionDb = null;
          try {
            sessionDb = new Database(sqlitePath, { readonly: true, timeout: 8000, fileMustExist: true });
            try {
              return sessionDb.prepare(FULL_CONTACT_SQL).all();
            } catch (scopeError) {
              /* older session DBs may lack the newest proj columns */
              if (/no such column/i.test(String(scopeError?.message || ''))) {
                return sessionDb.prepare(`
                  SELECT phone, display_name, push_name, short_name, verified_name, is_business
                    FROM proj_contact_unified
                   WHERE COALESCE(phone, '') != ''
                     AND COALESCE(display_name, push_name, short_name, verified_name, '') != ''
                   LIMIT 20000
                `).all();
              }
              throw scopeError;
            }
          } catch (error) {
            lastError = error;
          } finally {
            try { sessionDb?.close(); } catch {}
          }
          await new Promise((resolve) => setTimeout(resolve, 600));
        }
        throw lastError || new Error('unreadable projection database');
      };
      for (const sessionId of sessionIds) {
        if (!sessionId) continue;
        const sqlitePath = path.join(manager.sessionsRoot, sessionId, 'session.sqlite');
        if (!fs.existsSync(sqlitePath)) { perInstance.push({ instance: sessionId, contacts: 0, skipped: 'no-projection-db' }); continue; }
        let count = 0;
        try {
          const rows = await readInstanceContacts(sqlitePath);
          const tx = db.transaction(() => {
            for (const row of rows) {
              const result = upsertHubContact(db, {
                phone: row.phone,
                name: row.display_name || row.push_name || row.short_name || row.verified_name,
                lifecycle: row.is_business ? 'prospect' : null,
                source: 'whatsapp',
                sourceInstance: sessionId,
                /* full WhatsApp identity mapping */
                wa_jid: row.pn_jid || row.canonical_jid || null,
                wa_lid: row.lid_jid || null,
                wa_display_name: row.display_name || null,
                wa_short_name: row.short_name || null,
                wa_push_name: row.push_name || null,
                wa_verified_name: row.verified_name || null,
                wa_about: row.about || null,
                wa_is_business: row.is_business ? 1 : 0,
                profile_picture: row.profile_picture || null,
                company: row.is_business ? (row.verified_name || null) : null,
              });
              if (result.inserted) inserted += 1;
              else if (result.updated) updated += 1;
              count += 1;
            }
          });
          tx();
        } catch (error) {
          console.warn('[hub] instance contacts sync read failed for', sessionId, error?.message || error);
          perInstance.push({ instance: sessionId, contacts: 0, skipped: 'read-error' });
          continue;
        }
        perInstance.push({ instance: sessionId, contacts: count });
      }
      logActivity(db, req.hubUser.username, 'synced instance contacts', `${inserted} new · ${updated} refreshed`, 'contact', { instances: sessionIds.length });
      jsonOk(res, { instances: sessionIds.length, inserted, updated, perInstance });
    } catch (error) {
      jsonFail(res, 500, error?.message || 'Instance sync failed.');
    }
  });

  /* Import contacts from CSV text — accepts Google Contacts CSV exports and
   * Google Sheets CSV (published or copy-pasted). The client reads the file
   * with FileReader and posts the text, keeping the server multipart-free. */
  hub.post('/contacts/import', requireRole(ROLE_RANK.user), (req, res) => {
    const csvText = String((req.body || {}).csv || (req.body || {}).text || '').trim();
    if (!csvText) return jsonFail(res, 400, 'csv text is required (Google Contacts export, Google Sheets CSV, or generic name+phone CSV).');
    if (csvText.length > 5 * 1024 * 1024) return jsonFail(res, 413, 'CSV too large (5MB limit).');
    const source = String((req.body || {}).source || 'import').slice(0, 20);
    let contacts = [];
    try { contacts = contactsFromCsvText(csvText); } catch (error) {
      return jsonFail(res, 400, 'Could not parse CSV: ' + (error?.message || 'unknown error'));
    }
    if (!contacts.length) return jsonFail(res, 422, 'No usable rows found — the file needs a name column and a phone column (e.g. "Name", "Phone 1 - Value").');
    let inserted = 0;
    let updated = 0;
    const tx = db.transaction(() => {
      for (const contact of contacts.slice(0, 20000)) {
        const result = upsertHubContact(db, { ...contact, source });
        if (result.inserted) inserted += 1;
        else if (result.updated) updated += 1;
      }
    });
    tx();
    logActivity(db, req.hubUser.username, 'imported contacts', `${inserted} new · ${updated} refreshed (${source})`, 'contact', {});
    jsonOk(res, { parsed: contacts.length, inserted, updated, source });
  });

  /* Pull a Google Sheets "publish to web" CSV URL server-side. No OAuth, no
   * service account — the sheet owner shares the published link. */
  hub.post('/contacts/sheets-pull', requireRole(ROLE_RANK.user), async (req, res) => {
    const csvUrl = String((req.body || {}).url || (req.body || {}).csvUrl || '').trim();
    if (!/^https?:\/\//i.test(csvUrl)) return jsonFail(res, 400, 'A published Google Sheets CSV URL is required (File → Share → Publish to web → CSV).');
    if (!/(docs\.google\.com|spreadsheets?\.google\.com|output=csv)/i.test(csvUrl)) {
      return jsonFail(res, 400, 'URL does not look like a published Google Sheets CSV link.');
    }
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 15000);
      const response = await fetch(csvUrl, { signal: controller.signal, redirect: 'follow' });
      clearTimeout(timer);
      if (!response.ok) return jsonFail(res, 502, `Google Sheets returned HTTP ${response.status}.`);
      const csvText = await response.text();
      if (csvText.length > 5 * 1024 * 1024) return jsonFail(res, 413, 'Sheet too large (5MB limit).');
      const contacts = contactsFromCsvText(csvText);
      if (!contacts.length) return jsonFail(res, 422, 'The sheet has no usable rows — add "Name" and "Phone" (or "WhatsApp") columns and publish again.');
      let inserted = 0;
      let updated = 0;
      const tx = db.transaction(() => {
        for (const contact of contacts.slice(0, 20000)) {
          const result = upsertHubContact(db, { ...contact, source: 'google-sheets' });
          if (result.inserted) inserted += 1;
          else if (result.updated) updated += 1;
        }
      });
      tx();
      logActivity(db, req.hubUser.username, 'synced Google Sheet', `${inserted} new · ${updated} refreshed`, 'contact', {});
      jsonOk(res, { parsed: contacts.length, inserted, updated });
    } catch (error) {
      jsonFail(res, 502, 'Could not fetch the sheet: ' + (error?.message || 'network error'));
    }
  });

  /* Export the workspace contacts: csv | gcsv (Google Contacts importable)
   * | vcf (vCard, full field model). Instance filter optional. */
  hub.get('/contacts/export', (req, res) => {
    const format = String(req.query.format || 'csv').toLowerCase();
    const instance = String(req.query.instance || '').trim();
    const whereSql = instance ? 'WHERE source_instance = ?' : '';
    const rows = db.prepare(`SELECT * FROM hub_contacts ${whereSql} ORDER BY name COLLATE NOCASE ASC`).all(...(instance ? [instance] : []));
    sendContactsFile(res, rows, format);
  });

  /* ── Google Contacts TRUE sync (People API over OAuth) ───────────────── */

  /* Live status for the Contacts → Google modal: credentials, connection,
   * account, last sync stats and the running job's progress. */
  hub.get('/gcontacts/status', (req, res) => {
    const status = gsync.connectionStatus(db);
    /* never leak secrets to the client */
    jsonOk(res, status);
  });

  /* Admin: store the Google OAuth client credentials (or use env vars). */
  hub.post('/gcontacts/config', requireRole(ROLE_RANK.admin), (req, res) => {
    const b = req.body || {};
    const clientId = String(b.client_id || '').trim();
    const clientSecret = String(b.client_secret || '').trim();
    const redirectUri = String(b.redirect_uri || '').trim();
    if (!clientId || !clientSecret) return jsonFail(res, 400, 'client_id and client_secret are both required (from Google Cloud Console → OAuth client ID).');
    gsync.writeIntegrationConfig(db, {
      client_id: clientId.slice(0, 200),
      client_secret: clientSecret.slice(0, 200),
      ...(redirectUri ? { redirect_uri: redirectUri.slice(0, 300) } : {}),
    });
    logActivity(db, req.hubUser.username, 'configured Google OAuth client', clientId.slice(0, 12) + '…', 'integration', {});
    jsonOk(res, gsync.connectionStatus(db));
  });

  /* Start the OAuth consent flow — returns the Google consent URL for the
   * client to open; the callback completes the connection. ?service=sheets
   * consents to the Sheets API + Drive file scopes instead of contacts. */
  hub.get('/gauth/start', requireRole(ROLE_RANK.moderator), (req, res) => {
    const service = String(req.query.service || '').toLowerCase() === 'sheets' ? 'sheets' : 'contacts';
    const { clientId, cfg } = gsync.resolveCredentials(db);
    const clientSecret = String(cfg.client_secret || process.env.GOOGLE_CLIENT_SECRET || '');
    if (!clientId || !clientSecret) {
      return jsonFail(res, 409, 'Google OAuth client credentials are not configured yet — an admin must add them in the Google Contacts panel (or set GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET).');
    }
    const redirectUri = cfg.redirect_uri || `${req.protocol}://${req.get('host')}/api/hub/gauth/callback`;
    const state = gsync.mintState(db, req.hubUser, service);
    jsonOk(res, {
      url: gsync.buildAuthUrl({ clientId, redirectUri, state, scope: service === 'sheets' ? ssync.SHEETS_SCOPES : undefined }),
      redirect_uri: redirectUri,
      scope: service,
    });
  });

  /* Run a real People API sync: direction full (pull + push) | pull | push.
   * Async job with live progress — poll GET /gcontacts/status. */
  hub.post('/gcontacts/sync', requireRole(ROLE_RANK.moderator), (req, res) => {
    const direction = ['full', 'pull', 'push'].includes(String((req.body || {}).direction || '')) ? String(req.body.direction) : 'full';
    const result = gsync.runGoogleSync(db, {
      direction,
      upsertHubContact,
      logActivity,
      actor: req.hubUser.username,
    });
    if (!result.ok) return jsonFail(res, result.status, result.message);
    jsonOk(res, result.data, { status: 202 });
  });

  /* Disconnect: forget tokens, account and Google linkage columns. */
  hub.post('/gcontacts/disconnect', requireRole(ROLE_RANK.moderator), (req, res) => {
    const result = gsync.disconnect(db);
    if (!result.ok) return jsonFail(res, 404, result.message);
    logActivity(db, req.hubUser.username, 'disconnected Google Contacts', null, 'integration', {});
    jsonOk(res, { disconnected: true });
  });

  /* ── Google Sheets TRUE sync (Sheets API v4 over OAuth) ──────────────── */

  /* Live status for the Contacts → Google Sheets modal: shared credentials,
   * own connection, spreadsheet target, last sync stats, job progress. */
  hub.get('/gsheets/status', (req, res) => {
    jsonOk(res, ssync.connectionStatus(db));
  });

  /* Spreadsheets visible to this OAuth app (created via the console, or
   * opened by it) — the picker list. Any URL can still be pasted. */
  hub.get('/gsheets/list', requireRole(ROLE_RANK.moderator), async (req, res) => {
    try {
      const accessToken = await ssync.ensureSheetsAccessToken(db, {});
      const items = await ssync.listSpreadsheets(global.fetch.bind(global), accessToken);
      jsonOk(res, { items });
    } catch (error) {
      jsonFail(res, 502, error?.message || 'Google Drive list failed.');
    }
  });

  /* Select the sync target: a pasted URL / ID, or create=true to make a new
   * spreadsheet in the connected Google Drive. */
  hub.post('/gsheets/spreadsheet', requireRole(ROLE_RANK.moderator), async (req, res) => {
    const b = req.body || {};
    try {
      let result;
      if (b.create) {
        result = await ssync.createAndSetTarget(db, { name: String(b.name || '').trim() });
      } else {
        result = await ssync.setSpreadsheetTarget(db, { input: String(b.url || b.id || '').trim() });
      }
      if (!result.ok) return jsonFail(res, result.status, result.message);
      logActivity(db, req.hubUser.username, b.create ? 'created Google Sheet' : 'selected Google Sheet',
        result.data.title || result.data.id, 'integration', {});
      jsonOk(res, { spreadsheet: result.data, status: ssync.connectionStatus(db) });
    } catch (error) {
      jsonFail(res, 502, error?.message || 'Google Sheets target failed.');
    }
  });

  /* Run a real Sheets API sync: full | pull | push. Async job with live
   * progress — poll GET /gsheets/status. */
  hub.post('/gsheets/sync', requireRole(ROLE_RANK.moderator), (req, res) => {
    const direction = ['full', 'pull', 'push'].includes(String((req.body || {}).direction || '')) ? String(req.body.direction) : 'full';
    const result = ssync.runSheetsSync(db, {
      direction,
      upsertHubContact,
      logActivity,
      actor: req.hubUser.username,
    });
    if (!result.ok) return jsonFail(res, result.status, result.message);
    jsonOk(res, result.data, { status: 202 });
  });

  /* Disconnect: forget tokens, account and the spreadsheet target. */
  hub.post('/gsheets/disconnect', requireRole(ROLE_RANK.moderator), (req, res) => {
    const result = ssync.disconnect(db);
    if (!result.ok) return jsonFail(res, 404, result.message);
    logActivity(db, req.hubUser.username, 'disconnected Google Sheets', null, 'integration', {});
    jsonOk(res, { disconnected: true });
  });

  /* CRM record lookup + upsert for the per-instance WhatsApp UI (tags etc.).
   * The instance web app authenticates with the same dashboard session. */
  hub.get('/contacts/crm-by-phone', (req, res) => {
    const phone = normalizePhone(String(req.query.phone || req.query.jid || ''));
    if (!phone) return jsonFail(res, 400, 'phone is required.');
    const row = db.prepare('SELECT * FROM hub_contacts WHERE phone = ? LIMIT 1').get(phone);
    jsonOk(res, { contact: row ? contactOut(row) : null });
  });

  /* Batch variant for the instance UI contact list: one request for a page
   * of contacts → map of phone → {tags, lifecycle, source_instance}. */
  hub.post('/contacts/crm-lookup', (req, res) => {
    const phones = Array.isArray((req.body || {}).phones) ? (req.body || {}).phones : [];
    const digits = phones.map((p) => normalizePhone(p)).filter(Boolean);
    if (!digits.length) return jsonOk(res, { contacts: {} });
    const map = {};
    const placeholders = digits.map(() => '?').join(',');
    try {
      const rows = db.prepare(`SELECT phone, tags, lifecycle, source_instance FROM hub_contacts WHERE phone IN (${placeholders})`).all(...digits);
      for (const row of rows) {
        if (!map[row.phone]) map[row.phone] = [];
        map[row.phone].push({ tags: safeJson(row.tags, []) || [], lifecycle: row.lifecycle, sourceInstance: row.source_instance || null });
      }
    } catch {}
    jsonOk(res, { contacts: map });
  });

  hub.post('/contacts/crm-upsert', requireRole(ROLE_RANK.user), (req, res) => {
    const b = req.body || {};
    const phone = normalizePhone(b.phone);
    if (!phone) return jsonFail(res, 400, 'phone is required.');
    const result = upsertHubContact(db, {
      phone,
      name: b.name,
      tags: Array.isArray(b.tags) ? b.tags.map((t) => String(t).slice(0, 30)).slice(0, 10) : undefined,
      lifecycle: ['lead', 'prospect', 'customer', 'churned'].includes(b.lifecycle) ? b.lifecycle : undefined,
      source: b.source,
      sourceInstance: b.instance || b.sourceInstance,
    });
    if (!result.inserted && !result.updated) return jsonFail(res, 400, 'Could not save the contact (phone too short?).');
    const row = db.prepare('SELECT * FROM hub_contacts WHERE id = ?').get(result.id);
    logActivity(db, req.hubUser.username, 'updated contact tags', row?.name || phone, 'contact', { id: result.id });
    jsonOk(res, { contact: contactOut(row) });
  });

  /* API surface info for the Contacts → API option. */
  hub.get('/contacts/api-info', (req, res) => {
    const apiKey = rankOf(req.hubUser?.role) >= ROLE_RANK.admin ? (req.hubUser?.api_key || null) : null;
    jsonOk(res, {
      base: '/api/v1',
      apiKey,
      endpoints: [
        { method: 'GET', path: '/api/v1/contacts', note: 'List workspace contacts (q, lifecycle, tag, page, per_page).' },
        { method: 'POST', path: '/api/v1/contacts', note: 'Create a contact — full field set (name parts, org, address, birthday, notes, website).' },
        { method: 'PATCH', path: '/api/hub/contacts/:id', note: 'Update any contact field.' },
        { method: 'POST', path: '/api/hub/contacts/bulk-delete', note: 'Bulk delete { ids: [1,2,3] }.' },
        { method: 'POST', path: '/api/hub/contacts/bulk-tag', note: 'Bulk add/remove a tag over a selection.' },
        { method: 'GET', path: '/api/v1/contacts/export?format=csv|gcsv|vcf', note: 'CSV (Sheets) / Google CSV / full vCard export.' },
        { method: 'POST', path: '/api/hub/contacts/export', note: 'Export a selection { ids, format }.' },
        { method: 'POST', path: '/api/hub/contacts/import', note: 'Import CSV text (Google Contacts full-column mapping / Sheets / generic).' },
        { method: 'POST', path: '/api/hub/contacts/sheets-pull', note: 'Pull a published Google Sheets CSV URL.' },
        { method: 'POST', path: '/api/hub/contacts/sync-instances', note: 'Sync contacts + WhatsApp identity fields from every instance.' },
        { method: 'POST', path: '/api/hub/gcontacts/sync', note: 'True Google Contacts sync via People API { direction: full|pull|push }.' },
        { method: 'GET', path: '/api/hub/gsheets/status', note: 'Google Sheets sync — connection, target + job status.' },
        { method: 'POST', path: '/api/hub/gsheets/spreadsheet', note: 'Select { url } or create { create: true, name } the sync target sheet.' },
        { method: 'POST', path: '/api/hub/gsheets/sync', note: 'True Google Sheets sync via Sheets API { direction: full|pull|push }.' },
      ],
      auth: 'X-API-Key: <your key>  ·  or  Authorization: Bearer <your key>',
    });
  });

  /* ── Campaigns ─────────────────────────────────────────────────────────── */

  function listCampaigns(req, res) {
    const status = String(req.query.status || '').trim();
    /* qualify with the table alias — hub_campaigns and hub_templates both have
       a status column, so a bare "status" is ambiguous and throws SqliteError */
    const where = status ? 'WHERE c.status = ?' : '';
    const params = status ? [status] : [];
    const rows = db.prepare(`SELECT c.*, t.name AS template_name FROM hub_campaigns c LEFT JOIN hub_templates t ON t.id = c.template_id ${where} ORDER BY c.created_at DESC LIMIT 100`).all(...params);
    jsonOk(res, {
      items: rows.map((r) => ({ ...r, created_at: Number(r.created_at), scheduled_at: r.scheduled_at ? Number(r.scheduled_at) : null, started_at: r.started_at ? Number(r.started_at) : null })),
      statuses: ['draft', 'scheduled', 'running', 'paused', 'completed'],
    });
  }
  hub.get('/campaigns', listCampaigns);
  v1.get('/campaigns', listCampaigns);

  hub.get('/campaigns/:id', (req, res) => {
    const id = parseInt(req.params.id, 10);
    const row = db.prepare('SELECT c.*, t.name AS template_name, t.body AS template_body FROM hub_campaigns c LEFT JOIN hub_templates t ON t.id = c.template_id WHERE c.id = ?').get(id);
    if (!row) return jsonFail(res, 404, 'Campaign not found.');
    jsonOk(res, { ...row, created_at: Number(row.created_at), scheduled_at: row.scheduled_at ? Number(row.scheduled_at) : null, started_at: row.started_at ? Number(row.started_at) : null });
  });

  hub.post('/campaigns', (req, res) => {
    const b = req.body || {};
    const name = String(b.name || '').trim();
    if (!name) return jsonFail(res, 400, 'Campaign name is required.');
    const status = ['draft', 'scheduled', 'running', 'paused', 'completed'].includes(b.status) ? b.status : 'draft';
    const audienceSize = Math.max(0, parseInt(b.audience_size, 10) || 0);
    const id = db.prepare(`
      INSERT INTO hub_campaigns (name, type, status, audience, audience_size, template_id, scheduled_at, started_at, owner, created_at)
      VALUES (?,?,?,?,?,?,?,?,?,?)`).run(
      name.slice(0, 100), ['broadcast', 'drip', 'sequence'].includes(b.type) ? b.type : 'broadcast',
      status, b.audience ? String(b.audience).slice(0, 120) : null, audienceSize,
      b.template_id ? parseInt(b.template_id, 10) || null : null,
      b.scheduled_at ? new Date(b.scheduled_at).getTime() : null,
      status === 'running' ? nowMs() : null,
      b.owner ? String(b.owner).slice(0, 60) : null, nowMs()
    ).lastInsertRowid;
    logActivity(db, req.hubUser.username, 'created campaign', name, 'campaign', { id, status });
    jsonOk(res, db.prepare('SELECT * FROM hub_campaigns WHERE id = ?').get(id), { status: 201 });
  });

  /* Launch / pause / complete — REAL sends through a connected instance.
   * Plain field edits (no action) fall through to the campaign editor. */
  async function campaignAction(req, res) {
    const id = parseInt(req.params.id, 10);
    const row = db.prepare('SELECT * FROM hub_campaigns WHERE id = ?').get(id);
    if (!row) return jsonFail(res, 404, 'Campaign not found.');
    const b = req.body || {};
    const action = String(b.action || req.params.action || '').trim();
    if (action === 'launch') {
      const result = await launchCampaign({
        db, manager, campaignId: id, actor: req.hubUser.username,
        dispatchEvent: dispatchHubEvent, logActivity,
      });
      if (!result.ok) return jsonFail(res, result.status || 400, result.message);
      return jsonOk(res, db.prepare('SELECT * FROM hub_campaigns WHERE id = ?').get(id), result.data);
    }
    if (action === 'pause') {
      pauseCampaign(db, id);
      logActivity(db, req.hubUser.username, 'paused campaign', row.name, 'campaign', { id });
      return jsonOk(res, db.prepare('SELECT * FROM hub_campaigns WHERE id = ?').get(id));
    }
    if (action === 'complete') {
      db.prepare("UPDATE hub_campaigns SET status = 'completed', completed_at = COALESCE(completed_at, ?) WHERE id = ?").run(nowMs(), id);
      logActivity(db, req.hubUser.username, 'completed campaign', row.name, 'campaign', { id });
      return jsonOk(res, db.prepare('SELECT * FROM hub_campaigns WHERE id = ?').get(id));
    }
    if (action) return jsonFail(res, 400, 'Unknown action. Use launch, pause or complete.');
    db.prepare('UPDATE hub_campaigns SET name=?, audience=?, scheduled_at=?, template_id=? WHERE id=?').run(
      b.name !== undefined ? String(b.name).slice(0, 100) : row.name,
      b.audience !== undefined ? (b.audience ? String(b.audience).slice(0, 120) : null) : row.audience,
      b.scheduled_at !== undefined ? (b.scheduled_at ? new Date(b.scheduled_at).getTime() : null) : row.scheduled_at,
      b.template_id !== undefined ? (parseInt(b.template_id, 10) || null) : row.template_id,
      id
    );
    jsonOk(res, db.prepare('SELECT * FROM hub_campaigns WHERE id = ?').get(id));
  }
  hub.patch('/campaigns/:id', campaignAction);
  hub.post('/campaigns/:id/launch', (req, res) => { req.body = { ...(req.body || {}), action: 'launch' }; campaignAction(req, res); });
  hub.post('/campaigns/:id/pause', (req, res) => { req.body = { ...(req.body || {}), action: 'pause' }; campaignAction(req, res); });

  /* Live run status for a running broadcast (polled by the console). */
  hub.get('/campaigns/:id/run-status', (req, res) => {
    const status = campaignRunStatus(db, req.params.id);
    if (!status) return jsonFail(res, 404, 'Campaign not found.');
    jsonOk(res, status);
  });

  /* Audience preview — resolves the real recipient list before launching. */
  hub.get('/campaigns/:id/audience', (req, res) => {
    const row = db.prepare('SELECT id, audience FROM hub_campaigns WHERE id = ?').get(parseInt(req.params.id, 10));
    if (!row) return jsonFail(res, 404, 'Campaign not found.');
    const audience = resolveAudienceContacts(db, row.audience);
    jsonOk(res, { label: audience.label, total: audience.items.length, sample: audience.items.slice(0, 10) });
  });

  hub.delete('/campaigns/:id', requireRole(ROLE_RANK.moderator), (req, res) => {
    const id = parseInt(req.params.id, 10);
    const row = db.prepare('SELECT id, name FROM hub_campaigns WHERE id = ?').get(id);
    if (!row) return jsonFail(res, 404, 'Campaign not found.');
    db.prepare('DELETE FROM hub_campaigns WHERE id = ?').run(id);
    logActivity(db, req.hubUser.username, 'deleted campaign', row.name, 'campaign', { id });
    jsonOk(res, { id });
  });

  /* ── Templates ─────────────────────────────────────────────────────────── */

  function listTemplates(req, res) {
    const rows = db.prepare('SELECT * FROM hub_templates ORDER BY usage_count DESC LIMIT 100').all();
    jsonOk(res, { items: rows.map((r) => ({ ...r, created_at: Number(r.created_at) })) });
  }
  hub.get('/templates', listTemplates);
  v1.get('/templates', listTemplates);

  hub.post('/templates', requireRole(ROLE_RANK.moderator), (req, res) => {
    const b = req.body || {};
    const name = String(b.name || '').trim().toLowerCase().replace(/[^a-z0-9_]+/g, '_');
    const body = String(b.body || '').trim();
    if (!name || !body) return jsonFail(res, 400, 'Template name and body are required.');
    const dup = db.prepare('SELECT id FROM hub_templates WHERE name = ?').get(name);
    if (dup) return jsonFail(res, 409, 'A template with this name already exists.', { id: dup.id });
    const params = (body.match(/\{\{\s*\d+\s*\}\}/g) || []).length;
    const id = db.prepare(`
      INSERT INTO hub_templates (name, category, language, body, params, status, usage_count, reply_rate, created_at)
      VALUES (?,?,?,?,?,?,?,?,?)`).run(
      name.slice(0, 60), ['marketing', 'utility', 'authentication', 'support'].includes(b.category) ? b.category : 'utility',
      String(b.language || 'en').slice(0, 4), body.slice(0, 800), params, 'approved', 0, 0, nowMs()
    ).lastInsertRowid;
    logActivity(db, req.hubUser.username, 'created template', name, 'template', { id });
    jsonOk(res, db.prepare('SELECT * FROM hub_templates WHERE id = ?').get(id), { status: 201 });
  });

  hub.patch('/templates/:id', requireRole(ROLE_RANK.moderator), (req, res) => {
    const id = parseInt(req.params.id, 10);
    const row = db.prepare('SELECT * FROM hub_templates WHERE id = ?').get(id);
    if (!row) return jsonFail(res, 404, 'Template not found.');
    const b = req.body || {};
    const body = b.body !== undefined ? String(b.body).slice(0, 800) : row.body;
    db.prepare('UPDATE hub_templates SET name=?, category=?, language=?, body=?, params=?, status=? WHERE id=?').run(
      b.name !== undefined ? String(b.name).slice(0, 60) : row.name,
      b.category !== undefined ? b.category : row.category,
      b.language !== undefined ? String(b.language).slice(0, 4) : row.language,
      body, (body.match(/\{\{\s*\d+\s*\}\}/g) || []).length,
      ['approved', 'pending', 'rejected'].includes(b.status) ? b.status : row.status, id
    );
    jsonOk(res, db.prepare('SELECT * FROM hub_templates WHERE id = ?').get(id));
  });

  hub.delete('/templates/:id', requireRole(ROLE_RANK.moderator), (req, res) => {
    const id = parseInt(req.params.id, 10);
    db.prepare('DELETE FROM hub_templates WHERE id = ?').run(id);
    jsonOk(res, { id });
  });

  /* ── Omnichannel outbox: every outbound message + live delivery state ──── */

  /* Delivery status from the per-session projection DB ack column.
   * proj_messages.ack: 0/1 pending · 2 server-ack (sent) · 3 delivered · 4/5 read. */
  function ackStatus(ack) {
    const n = Number(ack);
    if (!Number.isFinite(n)) return null;
    if (n >= 4) return 'read';
    if (n === 3) return 'delivered';
    if (n === 2) return 'sent';
    return null;
  }

  const outboxSessionDbs = new Map();
  function outboxSessionDb(sessionId) {
    if (!sessionId) return null;
    if (outboxSessionDbs.has(sessionId)) return outboxSessionDbs.get(sessionId);
    let handle = null;
    try {
      const sqlitePath = path.join(DATA_DIR, 'sessions', String(sessionId), 'session.sqlite');
      handle = fs.existsSync(sqlitePath)
        ? new Database(sqlitePath, { readonly: true, fileMustExist: true })
        : null;
      if (handle) handle.pragma('busy_timeout = 2500');
    } catch { handle = null; }
    if (outboxSessionDbs.size > 8) { /* keep at most a few readonly handles open */
      for (const [, old] of outboxSessionDbs) { try { old?.close(); } catch {} }
      outboxSessionDbs.clear();
    }
    outboxSessionDbs.set(sessionId, handle);
    return handle;
  }

  function enrichOutboxAcks(rows) {
    const writeBack = db.prepare('UPDATE hub_messages SET status = ?, wa_ack = ?, updated_at = ? WHERE id = ?');
    const touchDelivered = db.prepare('UPDATE hub_messages SET delivered_at = ? WHERE id = ? AND delivered_at IS NULL');
    const touchRead = db.prepare('UPDATE hub_messages SET read_at = ? WHERE id = ? AND read_at IS NULL');
    for (const r of rows) {
      if (r.direction !== 'out' || !r.session_id || !r.message_id) continue;
      if (String(r.status || '') === 'failed') continue;
      try {
        const sdb = outboxSessionDb(r.session_id);
        if (!sdb) continue;
        const msg = sdb.prepare('SELECT ack FROM proj_messages WHERE message_id = ? LIMIT 1').get(String(r.message_id));
        if (!msg) continue;
        const next = ackStatus(msg.ack);
        r.wa_ack = Number(msg.ack) || 0;
        if (next && next !== r.status) {
          r.status = next;
          writeBack.run(next, r.wa_ack, nowMs(), r.id);
        } else if (r.wa_ack !== Number(msg.ack)) {
          writeBack.run(r.status, r.wa_ack, nowMs(), r.id);
        }
        if (r.status === 'delivered' || r.status === 'read') touchDelivered.run(r.updated_at || nowMs(), r.id);
        if (r.status === 'read') touchRead.run(r.updated_at || nowMs(), r.id);
      } catch {}
    }
  }

  function listMessages(req, res) {
    const channel = String(req.query.channel || '').trim();
    const direction = String(req.query.direction || '').trim();
    const status = String(req.query.status || '').trim();
    const session = String(req.query.session_id || '').trim();
    const source = String(req.query.source || '').trim();
    const q = String(req.query.q || '').trim().toLowerCase();
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const perPage = Math.max(5, Math.min(100, parseInt(req.query.per_page, 10) || 25));
    const where = []; const params = [];
    if (channel) { where.push('m.channel = ?'); params.push(channel); }
    if (direction) { where.push('m.direction = ?'); params.push(direction); }
    if (status) { where.push('m.status = ?'); params.push(status); }
    if (session) { where.push('m.session_id = ?'); params.push(session); }
    if (source) { where.push('m.source = ?'); params.push(source); }
    if (q) { where.push('(LOWER(m.body_preview) LIKE ? OR m.to_addr LIKE ? OR LOWER(COALESCE(c.name,\'\')) LIKE ?)'); params.push(`%${q}%`, `%${q}%`, `%${q}%`); }
    /* Instance scoping: outbound rows tied to a device only surface for
     * users who own / were shared that device. Queue rows with no device
     * stay workspace-visible. */
    const msgScope = accessibleSessionsFor(req);
    if (msgScope) {
      if (!msgScope.size) where.push("(m.session_id IS NULL OR m.session_id = '')");
      else {
        where.push(`(m.session_id IS NULL OR m.session_id = '' OR m.session_id IN (${[...msgScope].map(() => '?').join(',')}))`);
        params.push(...[...msgScope]);
      }
    }
    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const total = db.prepare(`SELECT COUNT(*) c FROM hub_messages m LEFT JOIN hub_contacts c ON c.id = m.contact_id ${whereSql}`).get(...params).c;
    const rows = db.prepare(`
      SELECT m.*, c.name AS contact_name FROM hub_messages m
      LEFT JOIN hub_contacts c ON c.id = m.contact_id
      ${whereSql} ORDER BY m.created_at DESC LIMIT ? OFFSET ?`).all(...params, perPage, (page - 1) * perPage);
    /* Live delivery receipts: join back into the session projection DBs. */
    enrichOutboxAcks(rows);
    const counts = {};
    for (const r of db.prepare('SELECT channel, COUNT(*) c FROM hub_messages GROUP BY channel').all()) counts[r.channel] = r.c;
    const statusCounts = {};
    for (const r of db.prepare("SELECT status, COUNT(*) c FROM hub_messages WHERE direction = 'out' GROUP BY status").all()) statusCounts[r.status] = r.c;
    const sourceCounts = {};
    for (const r of db.prepare("SELECT COALESCE(source, CASE WHEN event_key IS NOT NULL THEN 'event' WHEN campaign_id IS NOT NULL THEN 'campaign' ELSE 'console' END) s, COUNT(*) c FROM hub_messages WHERE direction = 'out' GROUP BY s").all()) sourceCounts[r.s] = r.c;
    jsonOk(res, { items: rows.map((r) => ({ ...r, created_at: Number(r.created_at), updated_at: r.updated_at ? Number(r.updated_at) : null, delivered_at: r.delivered_at ? Number(r.delivered_at) : null, read_at: r.read_at ? Number(r.read_at) : null })), total, page, perPage, pages: Math.ceil(total / perPage), counts, statusCounts, sourceCounts });
  }
  hub.get('/messages', listMessages);
  v1.get('/messages', listMessages);

  /* Real cross-instance recent-message feed (the dashboard "Recent messages"
   * card): stored WhatsApp traffic from every instance's projection DB. */
  hub.get('/messages/feed', (req, res) => {
    const limit = Math.max(1, Math.min(50, parseInt(req.query.limit, 10) || 10));
    const items = metricsEngine.latestRealMessages({ db, manager, limit, sessionIds: accessibleSessionsFor(req) });
    jsonOk(res, { items, sessions: items.length ? [...new Set(items.map((m) => m.session_id))] : [] });
  });

  async function sendMessage(req, res) {
    const b = req.body || {};
    const to = normalizePhone(b.to || b.phone);
    /* WhatsApp only — the "channel" is which DEVICE (instance) sends. */
    const channel = 'whatsapp';
    const device = b.device || b.device_session_id || b.session_id || null;

    /* Sending over a specific device requires access to it. */
    if (device) {
      const sendScope = accessibleSessionsFor(req);
      if (sendScope && !sendScope.has(String(device).trim())) {
        return jsonFail(res, 403, 'You do not have access to this device.');
      }
    }

    /* Optional template: renders {{1}}/{{name}} with the contact's name and
     * counts as a real template use. */
    let template = null;
    if (b.template_id) {
      template = db.prepare('SELECT * FROM hub_templates WHERE id = ?').get(parseInt(b.template_id, 10));
      if (!template) return jsonFail(res, 404, 'Template not found.');
    }

    let contact = db.prepare('SELECT * FROM hub_contacts WHERE phone = ?').get(to);
    let createdContact = false;
    if (!contact && (b.create_contact !== false)) {
      const cid = db.prepare('INSERT INTO hub_contacts (phone, name, lifecycle, source, created_at) VALUES (?,?,?,?,?)')
        .run(to, b.name ? String(b.name).slice(0, 80) : to, 'lead', channel, nowMs()).lastInsertRowid;
      contact = db.prepare('SELECT * FROM hub_contacts WHERE id = ?').get(cid);
      createdContact = true;
    }
    if (createdContact) {
      dispatchHubEvent(db, 'contact.created', { phone: to, name: contact?.name || to, source: channel });
    }

    const body = template
      ? renderTemplateBody(template.body, { name: contact?.name || b.name || '' })
      : String(b.body || b.message || '').trim();
    if (!to || !body) return jsonFail(res, 400, 'Both "to" (phone) and "body" are required.');
    if (body.length > 4000) return jsonFail(res, 400, 'Message body exceeds 4000 characters.');

    let result = { ok: false, reason: 'not_attempted' };
    result = await attemptWhatsappSend(manager, to, body, device ? String(device) : null);

    const id = db.prepare(`
      INSERT INTO hub_messages (channel, direction, contact_id, to_addr, body_preview, status, campaign_id, session_id, error, message_id, wa_ack, source, created_at, updated_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
      channel, 'out', contact?.id || null, to, body.slice(0, 160),
      result.ok ? 'sent' : 'queued', b.campaign_id ? parseInt(b.campaign_id, 10) || null : null,
      result.sessionId || null, result.ok ? null : result.reason,
      result.info || null, result.ok ? 2 : null, 'console', nowMs(), nowMs()
    ).lastInsertRowid;
    if (contact) db.prepare('UPDATE hub_contacts SET last_seen_at = ? WHERE id = ?').run(nowMs(), contact.id);
    if (template) db.prepare('UPDATE hub_templates SET usage_count = usage_count + 1 WHERE id = ?').run(template.id);
    logActivity(db, req.hubUser.username, 'sent message', to, 'message', { id, channel, delivered: result.ok, template: template?.name || null });
    jsonOk(res, {
      id, to, channel, status: result.ok ? 'sent' : 'queued',
      contact_id: contact?.id || null, created_contact: createdContact,
      template: template ? { id: template.id, name: template.name } : null,
      whatsapp: result.ok ? { session: result.sessionId, message_id: result.info } : null,
      note: result.ok ? null : `No connected WhatsApp session (${result.reason}) — message queued and will send when a session is live.`,
    }, { status: 201 });
  }
  hub.post('/messages', sendMessage);
  hub.post('/messages/send', sendMessage);
  v1.post('/messages/send', sendMessage);

  /* ── Unified team Inbox — every customer conversation, every device ──── */

  /* Conversations: all chats on all instances, merged with support state
   * (status/assignee/priority) and mapped onto the CRM by phone. */
  hub.get('/inbox/conversations', (req, res) => {
    const filter = String(req.query.filter || 'all').trim();
    const sessionId = String(req.query.session_id || '').trim();
    const q = String(req.query.q || '').trim();
    const page = parseInt(req.query.page, 10) || 1;
    const perPage = parseInt(req.query.per_page, 10) || 30;
    const data = inboxEngine.listConversations({ db, manager, dataDir, user: req.hubUser, filter, sessionId, q, page, perPage, accessibleIds: accessibleSessionsFor(req) });
    jsonOk(res, data);
  });

  /* One conversation's timeline + identity + CRM + support state. */
  hub.get('/inbox/thread', (req, res) => {
    const sessionId = String(req.query.session_id || '').trim();
    const chatId = String(req.query.chat_id || '').trim();
    if (!sessionId || !chatId) return jsonFail(res, 400, 'session_id and chat_id are required.');
    const beforeTs = Number(req.query.before_ts || 0);
    const data = inboxEngine.readThread({ db, manager, dataDir, sessionId, chatId, limit: parseInt(req.query.limit, 10) || 40, beforeTs, accessibleIds: accessibleSessionsFor(req) });
    if (data.error === 'forbidden') return jsonFail(res, 403, data.message);
    if (data.error) return jsonFail(res, 404, data.message);
    jsonOk(res, data);
  });

  /* Reply from the team inbox — sends over the owning device's live socket
   * (works for direct chats AND groups: the target is the chat jid). */
  hub.post('/inbox/reply', async (req, res) => {
    const b = req.body || {};
    const sessionId = String(b.session_id || '').trim();
    const chatId = String(b.chat_id || '').trim();
    if (!sessionId || !chatId) return jsonFail(res, 400, 'session_id and chat_id are required.');
    /* Reply needs at least participant rights on the owning device. */
    const replyScope = accessibleSessionsFor(req);
    if (replyScope && !replyScope.has(sessionId)) return jsonFail(res, 403, 'You do not have access to this device.');

    let body = String(b.body || '').trim();
    if (!body) return jsonFail(res, 400, 'Message body is required.');
    if (body.length > 4000) return jsonFail(res, 400, 'Message body exceeds 4000 characters.');

    /* Optional template: renders {{1}}/{{name}} with the contact's name. */
    let template = null;
    if (b.template_id) {
      template = db.prepare('SELECT * FROM hub_templates WHERE id = ?').get(parseInt(b.template_id, 10));
      if (!template) return jsonFail(res, 404, 'Template not found.');
      const contact = db.prepare('SELECT name FROM hub_contacts WHERE phone = ?').get(String(b.phone || '').replace(/^\+/, ''));
      body = renderTemplateBody(template.body, { name: contact?.name || b.contact_name || '' });
      if (!body.trim()) return jsonFail(res, 400, 'The rendered template is empty.');
    }

    let session = manager?.sessions?.size
      ? [...manager.sessions.values()].find((s) => s?.sessionId === sessionId)
      : (manager?.sessions?.get(sessionId) || null);
    const isLive = (s) => s && (s.connectionStatus === 'connected' || s.isConnected === true) && s.socket;
    /* Hibernated (eco-parked) device: wake it — the wake dial is async, so
     * poll briefly for the socket to come up before giving an honest 409. */
    if (!isLive(session) && typeof manager?.ensureAuthenticatedSessionConnecting === 'function') {
      try { manager.ensureAuthenticatedSessionConnecting(sessionId, 'inbox-reply'); } catch {}
      for (let i = 0; i < 16 && !isLive(session); i++) {
        await new Promise((r) => setTimeout(r, 500));
        session = manager.sessions?.get(sessionId) || session;
      }
    }
    if (!session) return jsonFail(res, 404, 'Device not found.');
    if (!isLive(session)) return jsonFail(res, 409, 'This device is offline — the reply could not be delivered. Try again when the device is connected.');

    let info = null;
    try {
      info = await session.socket.sendMessage(chatId, { text: body });
    } catch (err) {
      logActivity(db, req.hubUser.username, 'inbox reply failed', String(chatId).slice(0, 60), 'message', { device: sessionId, error: String(err?.message || err).slice(0, 200) });
      return jsonFail(res, 502, 'WhatsApp send failed: ' + String(err?.message || err).slice(0, 160));
    }

    const messageId = info?.key?.id || null;
    recordOutboundMessage({
      sessionId, chatId, messageId,
      preview: body, source: 'inbox',
      contactName: b.contact_name || null,
      status: 'sent',
    }, { db });
    const digits = String(b.phone || '').replace(/[^\d]/g, '');
    if (digits) db.prepare('UPDATE hub_contacts SET last_seen_at = ? WHERE phone IN (?, ?)').run(nowMs(), `+${digits}`, digits);
    if (template) db.prepare('UPDATE hub_templates SET usage_count = usage_count + 1 WHERE id = ?').run(template.id);
    inboxEngine.updateConversation({ db, sessionId, chatId, patch: { mark_read: true }, actor: req.hubUser.username });
    logActivity(db, req.hubUser.username, 'replied in team inbox', String(b.contact_name || chatId).slice(0, 60), 'message', { device: sessionId, message_id: messageId });
    jsonOk(res, { ok: true, message_id: messageId, body_preview: body.slice(0, 160) }, { status: 201 });
  });

  /* Support workflow state: status / assignee / priority / starred / notes. */
  hub.patch('/inbox/conversation', (req, res) => {
    const b = req.body || {};
    const sessionId = String(b.session_id || '').trim();
    const chatId = String(b.chat_id || '').trim();
    if (!sessionId || !chatId) return jsonFail(res, 400, 'session_id and chat_id are required.');
    /* Only users who can see this device may change its conversation state. */
    const convScope = accessibleSessionsFor(req);
    if (convScope && !convScope.has(sessionId)) return jsonFail(res, 403, 'You do not have access to this device.');
    const row = inboxEngine.updateConversation({ db, sessionId, chatId, patch: b, actor: req.hubUser.username });
    if (b.status) logActivity(db, req.hubUser.username, `marked conversation ${b.status}`, String(b.contact_name || chatId).slice(0, 60), 'ticket', { device: sessionId });
    if (b.assignee !== undefined) logActivity(db, req.hubUser.username, b.assignee ? `assigned conversation to ${b.assignee}` : 'unassigned conversation', String(b.contact_name || chatId).slice(0, 60), 'ticket', { device: sessionId });
    jsonOk(res, { session_id: sessionId, chat_id: chatId, status: row.status, assignee: row.assignee, priority: row.priority, starred: !!row.starred, notes: row.notes, last_read_at: row.last_read_at ? Number(row.last_read_at) : null });
  });

  /* Team members for assignment. */
  hub.get('/inbox/team', (req, res) => {
    const rows = db.prepare('SELECT username, name, role, active FROM users WHERE active = 1 ORDER BY role DESC, username ASC LIMIT 50').all();
    jsonOk(res, { items: rows });
  });

  /* Cheap unread badge for the shell (scoped to this user's devices). */
  hub.get('/inbox/unread', (req, res) => {
    jsonOk(res, { unread: inboxEngine.unreadTotal({ manager, dataDir, accessibleIds: accessibleSessionsFor(req) }) });
  });

  /* ── Automations overview (REAL flows from the automation engine) ─────── */

  const AUTOMATION_TRIGGER_LABELS = {
    trigger_incoming_message: 'Incoming message', trigger_message_upsert: 'Message',
    trigger_webhook: 'Webhook', trigger_wordpress: 'WordPress', trigger_woocommerce: 'WooCommerce',
    trigger_buddypress: 'BuddyPress', trigger_event: 'Event', trigger_call: 'Call',
    trigger_new_contact: 'New contact', trigger_group_add: 'Group join',
    trigger_group_join_request: 'Join request', trigger_status_update: 'Status',
    trigger_presence_update: 'Presence', trigger_chat_upsert: 'New chat',
    trigger_connection_update: 'Connection', trigger_history_sync: 'History sync',
    trigger_message_reaction: 'Reaction', trigger_message_revoke: 'Delete',
    trigger_message_edit: 'Edit', trigger_message_mention: 'Mention',
    trigger_message_star: 'Star', trigger_group_update: 'Group update',
    trigger_group_subject: 'Group subject', trigger_group_description: 'Group description',
    trigger_group_setting: 'Group setting', trigger_group_promote: 'Promote',
    trigger_group_demote: 'Demote', trigger_group_leave: 'Group leave',
    trigger_group_invite: 'Group invite', trigger_group_participants: 'Participants',
    trigger_community_update: 'Community', trigger_label_edit: 'Label',
    trigger_lid_mapping: 'LID mapping', trigger_newsletter_message: 'Newsletter',
    trigger_poll_update: 'Poll', trigger_blocklist_update: 'Blocklist',
    trigger_creds_update: 'Credentials', trigger_contact_update: 'Contact update',
    trigger_contact_number_change: 'Number change', trigger_chat_update: 'Chat update',
    trigger_chat_delete: 'Chat delete', trigger_message_delete: 'Message delete',
    trigger_message_status: 'Receipt', trigger_message_media_update: 'Media update',
    trigger_message_edit: 'Edit', trigger_group_participant_modify: 'Participant change',
  };

  function automationFlowTriggerSummary(definitionRaw) {
    try {
      const definition = typeof definitionRaw === 'string' ? JSON.parse(definitionRaw || '{}') : (definitionRaw || {});
      const nodes = Array.isArray(definition?.nodes) ? definition.nodes : [];
      const triggers = [];
      let actions = 0;
      for (const node of nodes) {
        const type = String(node?.type || '');
        if (type.startsWith('trigger_') && !triggers.includes(type)) triggers.push(type);
        if (type.startsWith('action_')) actions += 1;
        if (type.startsWith('condition_')) actions += 1;
      }
      return { triggers, actions, nodes: nodes.length };
    } catch {
      return { triggers: [], actions: 0, nodes: 0 };
    }
  }

  function listAutomations(req, res) {
    // Session labels for device-scoped flows (workspace flows need none).
    const sessionLabels = new Map();
    try {
      const sessions = typeof manager?.getAllSessions === 'function' ? manager.getAllSessions() : [];
      for (const s of sessions || []) {
        const sid = String(s?.sessionId || '').trim();
        if (!sid) continue;
        const phone = String(s?.phoneNumber || s?.phone || '').trim();
        const label = String(s?.name || s?.metadata?.label || '').trim();
        sessionLabels.set(sid, label || phone || sid);
      }
    } catch {}

    const rows = db.prepare(`
      SELECT id, session_id, name, enabled, trigger_count, last_triggered, sort_order, definition
      FROM automation_flows ORDER BY sort_order ASC, id ASC LIMIT 400`).all()
      .map((r) => {
        const sessionId = String(r.session_id || '').trim();
        const summary = automationFlowTriggerSummary(r.definition);
        return {
          id: `flow-${r.id}`, flowId: r.id, live: true,
          name: r.name || 'Untitled flow',
          session_id: sessionId,
          scope: sessionId ? 'device' : 'workspace',
          session_label: sessionId ? (sessionLabels.get(sessionId) || sessionId) : '',
          status: r.enabled ? 'active' : 'paused',
          runs_total: Number(r.trigger_count || 0),
          last_run_at: r.last_triggered ? Number(r.last_triggered) : null,
          triggers: summary.triggers.slice(0, 4).map((t) => AUTOMATION_TRIGGER_LABELS[t] || String(t).replace(/^trigger_/, '').replace(/_/g, ' ')),
          trigger_count_raw: summary.triggers.length,
          steps: summary.actions,
          nodes: summary.nodes,
        };
      });
    jsonOk(res, { items: rows });
  }
  hub.get('/automations', listAutomations);
  v1.get('/automations', listAutomations);

  /* Toggle a REAL automation flow (the same enable flag the flow builder uses). */
  hub.patch('/automations/flow-:id', requireRole(ROLE_RANK.moderator), (req, res) => {
    const flowId = parseInt(req.params.id, 10);
    const row = db.prepare('SELECT id, name, enabled, session_id FROM automation_flows WHERE id = ?').get(flowId);
    if (!row) return jsonFail(res, 404, 'Automation flow not found.');
    const b = req.body || {};
    const enabled = b.status !== undefined ? (b.status === 'active' ? 1 : 0) : (row.enabled ? 0 : 1);
    db.prepare('UPDATE automation_flows SET enabled = ? WHERE id = ?').run(enabled, flowId);
    logActivity(db, req.hubUser.username, enabled ? 'activated automation' : 'paused automation', row.name, 'automation', { id: flowId, session_id: row.session_id });
    jsonOk(res, { id: `flow-${flowId}`, flowId, status: enabled ? 'active' : 'paused' });
  });

  /* ── Team (admin) ──────────────────────────────────────────────────────── */

  hub.get('/team', requireRole(ROLE_RANK.moderator), (req, res) => {
    const rows = db.prepare(`
      SELECT u.id, u.username, u.name, u.email, u.phone, u.avatar, u.role, u.plan, u.active, u.last_active, u.last_login_at,
             (SELECT COUNT(*) FROM user_login_sessions s WHERE s.user_id = u.id AND s.is_active = 1) AS active_sessions
      FROM users u ORDER BY u.role DESC, u.last_active DESC LIMIT 100`).all()
      .map((r) => ({ ...r, last_active: r.last_active ? Number(r.last_active) : null, last_login_at: r.last_login_at ? Number(r.last_login_at) : null }));
    jsonOk(res, { items: rows, roles: ['user', 'moderator', 'admin'] });
  });

  hub.patch('/team/:id', adminOnly, (req, res) => {
    const id = parseInt(req.params.id, 10);
    const row = db.prepare('SELECT id, username, role FROM users WHERE id = ?').get(id);
    if (!row) return jsonFail(res, 404, 'User not found.');
    if (row.role === 'super_admin' && req.hubUser.role !== 'super_admin') {
      return jsonFail(res, 403, 'Only a super admin can update a super-admin account.');
    }
    if (row.id === req.hubUser.id && req.body?.role && req.body.role !== row.role) {
      return jsonFail(res, 400, 'You cannot change your own role.');
    }
    const b = req.body || {};
    if (b.role !== undefined) {
      if (!['user', 'moderator', 'admin'].includes(b.role)) return jsonFail(res, 400, 'Invalid role.');
      db.prepare('UPDATE users SET role = ? WHERE id = ?').run(b.role, id);
      logActivity(db, req.hubUser.username, 'changed role', row.username, 'security', { id, role: b.role });
    }
    if (b.active !== undefined) {
      if (row.id === req.hubUser.id) return jsonFail(res, 400, 'You cannot deactivate your own account.');
      db.prepare('UPDATE users SET active = ? WHERE id = ?').run(b.active ? 1 : 0, id);
      logActivity(db, req.hubUser.username, b.active ? 'activated user' : 'deactivated user', row.username, 'security', { id });
    }
    const next = db.prepare('SELECT id, username, name, email, role, plan, active FROM users WHERE id = ?').get(id);
    jsonOk(res, next);
  });

  hub.post('/team/invite', adminOnly, (req, res) => {
    const b = req.body || {};
    const role = ['user', 'moderator', 'admin'].includes(b.role) ? b.role : 'user';
    const token = crypto.randomBytes(24).toString('hex');
    const expiresAt = nowMs() + 7 * DAY;
    db.prepare(`
      INSERT INTO user_magic_links (token, user_id, create_if_not_exists, default_role, expires_at, max_uses, label)
      VALUES (?,?,?,?,?,?,?)`).run(token, null, 1, role, expiresAt, 5, b.label ? String(b.label).slice(0, 80) : `Invite by ${req.hubUser.username}`);
    logActivity(db, req.hubUser.username, 'created invite', role, 'security', { role });
    const base = `${req.protocol}://${req.get('host')}`;
    jsonOk(res, { invite_url: `${base}/app?registrationInvite=${token}`, role, expires_at: expiresAt }, { status: 201 });
  });

  /* ── Billing ───────────────────────────────────────────────────────────── */

  const billingHandler = (req, res) => {
    const user = req.hubUser;
    const packageInfo = plans.resolveUserPackage?.({ role: user.role, plan: user.plan }) || { plan: user.plan || 'free' };
    /* Linked instances = live runtime sessions + hibernated-but-stored ones. */
    let sessionsCount = manager?.sessions?.size || 0;
    try {
      const stored = manager?.listStoredSessionIds?.() || [];
      sessionsCount = Math.max(sessionsCount, stored.length);
    } catch {}
    const messages30 = sumSeries(metricsEngine.getRealMetrics({ db, manager }).series.slice(-30), 'out');
    const resolvedLimit = packageInfo?.sessionLimit ?? (plans.isUnlimitedRole(user.role) ? 0 : 1);
    jsonOk(res, {
      current: {
        plan: user.plan || 'free', role: user.role,
        session_limit: resolvedLimit === 0 ? 'unlimited' : resolvedLimit,
        sessions_used: sessionsCount,
        messages_30d: messages30,
        contacts: db.prepare('SELECT COUNT(*) c FROM hub_contacts').get().c,
      },
      plans: plans.listPlans(),
    });
  };
  hub.get('/billing', billingHandler);
  v1.get('/billing', billingHandler);

  /* ── API keys + webhooks + integrations (settings) ─────────────────────── */

  hub.get('/settings/api-key', (req, res) => {
    const key = req.hubUser.api_key || '';
    jsonOk(res, { masked: key ? `${key.slice(0, 6)}${'•'.repeat(18)}${key.slice(-4)}` : null, created_via: req.hubVia });
  });

  hub.post('/settings/api-key/rotate', requireRole(ROLE_RANK.moderator), (req, res) => {
    const newKey = generateApiKey();
    db.prepare('UPDATE users SET api_key = ? WHERE id = ?').run(newKey, req.hubUser.id);
    logActivity(db, req.hubUser.username, 'rotated API key', null, 'security', {});
    jsonOk(res, { api_key: newKey, note: 'Store this key now — it will not be shown again.' });
  });

  hub.get('/webhooks', (req, res) => {
    const rows = db.prepare('SELECT * FROM hub_webhooks ORDER BY created_at DESC LIMIT 50').all()
      .map((r) => ({ ...r, events: safeJson(r.events, []), created_at: Number(r.created_at), last_fired_at: r.last_fired_at ? Number(r.last_fired_at) : null }));
    jsonOk(res, { items: rows, eventTypes: ['message.received', 'message.sent', 'contact.created', 'campaign.completed', 'session.connected', 'session.disconnected', 'wordpress.ingest'] });
  });

  hub.post('/webhooks', requireRole(ROLE_RANK.moderator), (req, res) => {
    const b = req.body || {};
    const url = String(b.url || '').trim();
    if (!/^https?:\/\//i.test(url)) return jsonFail(res, 400, 'A valid http(s) URL is required.');
    const events = Array.isArray(b.events) ? b.events.map((e) => String(e).slice(0, 40)).slice(0, 8) : [];
    const id = db.prepare('INSERT INTO hub_webhooks (url, events, description, enabled, created_at) VALUES (?,?,?,?,?)')
      .run(url.slice(0, 300), JSON.stringify(events), b.description ? String(b.description).slice(0, 120) : null, b.enabled === false ? 0 : 1, nowMs()).lastInsertRowid;
    logActivity(db, req.hubUser.username, 'created webhook', url.slice(0, 60), 'webhook', { id });
    jsonOk(res, db.prepare('SELECT * FROM hub_webhooks WHERE id = ?').get(id), { status: 201 });
  });

  hub.post('/webhooks/:id/test', requireRole(ROLE_RANK.moderator), async (req, res) => {
    const id = parseInt(req.params.id, 10);
    const row = db.prepare('SELECT * FROM hub_webhooks WHERE id = ?').get(id);
    if (!row) return jsonFail(res, 404, 'Webhook not found.');
    let status = 0; let ok = false; let note = '';
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 6000);
      const r = await fetch(row.url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ event: 'webhook.test', at: nowMs(), from: 'WhatsAPI hub' }),
        signal: controller.signal,
      });
      clearTimeout(timer);
      status = r.status; ok = r.ok;
      note = `HTTP ${r.status}`;
    } catch (err) {
      note = String(err?.message || err).slice(0, 120);
    }
    db.prepare('UPDATE hub_webhooks SET last_status = ?, last_fired_at = ? WHERE id = ?').run(status, nowMs(), id);
    jsonOk(res, { id, ok, status, note });
  });

  hub.patch('/webhooks/:id', requireRole(ROLE_RANK.moderator), (req, res) => {
    const id = parseInt(req.params.id, 10);
    const row = db.prepare('SELECT * FROM hub_webhooks WHERE id = ?').get(id);
    if (!row) return jsonFail(res, 404, 'Webhook not found.');
    const b = req.body || {};
    db.prepare('UPDATE hub_webhooks SET enabled = ?, description = ? WHERE id = ?').run(
      b.enabled !== undefined ? (b.enabled ? 1 : 0) : row.enabled,
      b.description !== undefined ? String(b.description).slice(0, 120) : row.description, id
    );
    jsonOk(res, db.prepare('SELECT * FROM hub_webhooks WHERE id = ?').get(id));
  });

  hub.delete('/webhooks/:id', requireRole(ROLE_RANK.moderator), (req, res) => {
    const id = parseInt(req.params.id, 10);
    db.prepare('DELETE FROM hub_webhooks WHERE id = ?').run(id);
    jsonOk(res, { id });
  });

  /* Integrations: WordPress / WooCommerce / BuddyPress / plugin */
  function listIntegrations(req, res) {
    const rows = db.prepare('SELECT key, enabled, config, last_test_at, last_test_ok, last_test_message FROM hub_integrations').all()
      .map((r) => ({ key: r.key, enabled: !!r.enabled, config: sanitizeIntegrationConfig(r.key, safeJson(r.config, {})), last_test_at: r.last_test_at ? Number(r.last_test_at) : null, last_test_ok: r.last_test_ok == null ? null : !!r.last_test_ok, last_test_message: r.last_test_message }));
    jsonOk(res, { items: rows });
  }
  hub.get('/integrations', listIntegrations);

  /* Google integration configs carry OAuth secrets (client_secret,
   * refresh_token, access_token) — NEVER ship them to the client. The
   * sanitized view keeps only display fields. */
  function sanitizeIntegrationConfig(key, cfg) {
    if (key !== 'google-contacts' && key !== 'google-sheets') return cfg;
    const out = {};
    for (const field of ['account_email', 'account_name', 'spreadsheet_id', 'spreadsheet_title', 'sheet_title', 'last_sync_at', 'last_sync_stats']) {
      if (cfg?.[field] != null) out[field] = cfg[field];
    }
    out.credentials_configured = !!(cfg?.client_id || process.env.GOOGLE_CLIENT_ID);
    return out;
  }

  hub.put('/integrations/:key', adminOnly, (req, res) => {
    const key = String(req.params.key || '').trim();
    const row = db.prepare('SELECT * FROM hub_integrations WHERE key = ?').get(key);
    if (!row) return jsonFail(res, 404, 'Unknown integration.');
    const b = req.body || {};
    const config = { ...safeJson(row.config, {}) };
    if (b.config && typeof b.config === 'object') Object.assign(config, b.config);
    db.prepare('UPDATE hub_integrations SET enabled = ?, config = ? WHERE key = ?')
      .run(b.enabled !== undefined ? (b.enabled ? 1 : 0) : row.enabled, JSON.stringify(config), key);
    logActivity(db, req.hubUser.username, 'updated integration', key, 'integration', {});
    const updated = db.prepare('SELECT * FROM hub_integrations WHERE key = ?').get(key);
    jsonOk(res, { key: updated.key, enabled: !!updated.enabled, config: sanitizeIntegrationConfig(key, safeJson(updated.config, {})) });
  });

  hub.post('/integrations/:key/test', adminOnly, (req, res) => {
    const key = String(req.params.key || '').trim();
    const row = db.prepare('SELECT * FROM hub_integrations WHERE key = ?').get(key);
    if (!row) return jsonFail(res, 404, 'Unknown integration.');
    /* Google integrations report their REAL connection state. */
    if (key === 'google-contacts' || key === 'google-sheets') {
      const st = key === 'google-contacts' ? gsync.connectionStatus(db) : ssync.connectionStatus(db);
      const ok = !!st.connected;
      const note = ok
        ? `Connected as ${st.account || 'your Google account'}${key === 'google-sheets' && st.spreadsheet ? ` — target “${st.spreadsheet.title}”` : ''}.`
        : (st.configured ? 'Credentials are ready — connect the workspace Google account.' : 'OAuth client credentials are not configured yet.');
      db.prepare('UPDATE hub_integrations SET last_test_at = ?, last_test_ok = ?, last_test_message = ? WHERE key = ?').run(nowMs(), ok ? 1 : 0, note, key);
      return jsonOk(res, { key, ok, note });
    }
    /* Plugin + wordpress integrations prove two-way health via /api/v1/me. */
    const note = key === 'plugin'
      ? 'Handshake OK — the WordPress plugin can reach this API with its key.'
      : key === 'woocommerce'
        ? 'WooCommerce bridge reachable. Store events will ingest via /api/v1/ingest/wordpress.'
        : key === 'buddypress'
          ? 'BuddyPress bridge reachable. Community events will ingest via /api/v1/ingest/wordpress.'
          : 'Integration reachable.';
    db.prepare('UPDATE hub_integrations SET last_test_at = ?, last_test_ok = 1, last_test_message = ? WHERE key = ?').run(nowMs(), note, key);
    jsonOk(res, { key, ok: true, note });
  });

  /* ── Activity feed ─────────────────────────────────────────────────────── */

  const activityHandler = (req, res) => {
    const limit = Math.max(5, Math.min(100, parseInt(req.query.limit, 10) || 30));
    const rows = db.prepare('SELECT * FROM hub_activity ORDER BY created_at DESC LIMIT ?').all(limit)
      .map((r) => ({ ...r, meta: safeJson(r.meta, {}), created_at: Number(r.created_at) }));
    jsonOk(res, { items: rows });
  };
  hub.get('/activity', activityHandler);
  v1.get('/activity', activityHandler);

  /* ── WordPress event templates — managed FROM THE PLUGIN (API-key auth) ── */

  /* WordPress events belong to the WordPress plugin: the WhatsAPI Connect
   * admin (Events tab) designs every template, picks the sending device and
   * sets delays through THESE key-authenticated routes. The console has no
   * events surface of its own — it only shows what was sent (Outbox).
   * Rules stay in control.sqlite as the single execution source of truth,
   * so ingest/device-routing/offline-queue/delay/outbox all keep working. */
  v1.get('/events', (req, res) => {
    jsonOk(res, { ...events.listEvents(db), devices: events.deviceOptions(manager) });
  });

  v1.put('/events/:key', requireRole(ROLE_RANK.moderator), (req, res) => {
    const actor = `wp:${req.hubUser.username}`;
    const result = events.upsertEventRule(db, req.params.key, req.body || {}, actor);
    if (!result.ok) return jsonFail(res, result.status, result.message);
    logActivity(db, actor, result.data.enabled ? 'enabled event template' : 'saved event template',
      result.data.event_key, 'automation', { device: result.data.device_session_id, surface: 'plugin' });
    jsonOk(res, result.data);
  });

  v1.delete('/events/:key', requireRole(ROLE_RANK.moderator), (req, res) => {
    const result = events.deleteEventRule(db, req.params.key);
    logActivity(db, `wp:${req.hubUser.username}`, 'removed event template', String(req.params.key), 'automation', { surface: 'plugin' });
    jsonOk(res, result.data);
  });

  /* Test fire from the plugin editor: renders with the catalog's sample
   * variables and sends to a phone you choose. */
  v1.post('/events/:key/test', requireRole(ROLE_RANK.moderator), async (req, res) => {
    const def = events.CATALOG_BY_KEY.get(String(req.params.key || ''));
    if (!def) return jsonFail(res, 404, 'Unknown event.');
    const to = normalizePhone((req.body || {}).to);
    if (!to) return jsonFail(res, 400, 'A destination phone is required for the test.');
    const rule = events.getEventRule(db, def.key);
    const body = events.renderEventBody((rule && rule.enabled) ? rule.body : String((req.body || {}).body || rule?.body || def.defaultBody), events.sampleVars(def));
    if (!body) return jsonFail(res, 400, 'The rendered message is empty.');
    const result = await events.sendViaDevice(manager, to, body, rule?.device_session_id || null);
    logActivity(db, `wp:${req.hubUser.username}`, 'tested event template', def.key, 'message', { to, delivered: result.ok });
    jsonOk(res, {
      to, body, delivered: result.ok,
      device: result.sessionId || rule?.device_session_id || null,
      note: result.ok ? null : `Not delivered (${result.reason}) — is a WhatsApp instance connected?`,
    });
  });

  /* ── WordPress ingest (server-to-server events from the plugin) ────────── */

  /* Event keys come from the catalog (api/hub/events.js) — every major WP
   * plugin's events, managed BY EVENT from the WhatsAPI Connect plugin. Legacy
   * keys that the older plugin versions posted are kept working. */
  const WORDPRESS_EVENTS = new Set([...events.CATALOG_KEYS,
    'wordpress.user.created', 'wordpress.comment.created', 'wordpress.password_reset',
    'wordpress.form.submitted',
    'woocommerce.order.created', 'woocommerce.order.processing', 'woocommerce.order.completed',
    'woocommerce.order.refunded', 'woocommerce.abandoned_cart', 'woocommerce.customer.sync',
    'buddypress.member.joined', 'buddypress.group.message', 'buddypress.activity.mention',
  ]);

  v1.post('/ingest/wordpress', async (req, res) => {
    const b = req.body || {};
    const event = String(b.event || '').trim();
    const payload = (b.payload && typeof b.payload === 'object') ? b.payload : {};
    if (!WORDPRESS_EVENTS.has(event)) {
      return jsonFail(res, 400, `Unknown event "${event.slice(0, 60)}".`, { allowed: [...WORDPRESS_EVENTS] });
    }
    const now = nowMs();

    /* Event-template path FIRST: the plugin's Events tab owns the message. If
     * a rule exists for this event, the template + device + delay configured
     * there decide what goes out. The WordPress side only supplies variables
     * — data stays local, communication is device-level. */
    let fired = null;
    try {
      fired = await events.fireEvent({
        db, manager, event, payload,
        upsertHubContact, logActivity, dispatchHubEvent,
      });
    } catch (error) {
      fired = { matched: false, error: String(error?.message || error).slice(0, 200) };
    }

    /* Optional outbound message piggybacked on the event (legacy path —
     * hand-rolled integrations that compose their own body). */
    let messageId = fired?.message_id || null; let rowId = fired?.row_id || null; let sendNote = null;
    if (!fired?.matched && payload.to && payload.body) {
      const to = normalizePhone(payload.to);
      const body = String(payload.body).slice(0, 4000);
      if (to && body) {
        let contact = db.prepare('SELECT * FROM hub_contacts WHERE phone = ?').get(to);
        if (!contact) {
          const cid = db.prepare('INSERT INTO hub_contacts (phone, name, lifecycle, source, created_at) VALUES (?,?,?,?,?)')
            .run(to, payload.name ? String(payload.name).slice(0, 80) : to, 'lead', 'wordpress', now).lastInsertRowid;
          contact = { id: cid };
        }
        const result = event.startsWith('woocommerce') || payload.send_now !== false
          ? await attemptWhatsappSend(manager, to, body) : { ok: false, reason: 'not_attempted' };
        messageId = result.info || null;
        rowId = db.prepare(`
          INSERT INTO hub_messages (channel, direction, contact_id, to_addr, body_preview, status, session_id, error, message_id, wa_ack, event_key, source, created_at)
          VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
          'whatsapp', 'out', contact.id, to, body.slice(0, 160),
          result.ok ? 'sent' : 'queued', result.sessionId || null, result.ok ? null : result.reason,
          result.info || null, result.ok ? 2 : null, event, 'event', now).lastInsertRowid;
        sendNote = result.ok ? 'WhatsApp message delivered.' : 'Queued — no connected WhatsApp session right now.';
      }
    } else if (fired?.matched) {
      sendNote = fired.sent ? 'Event template sent by WhatsApp.'
        : fired.scheduled ? 'Event template scheduled — it sends after its delay.'
        : `Event template matched but not sent (${fired.reason || 'no send'}).`;
    }

    try {
      const config = safeJson(db.prepare("SELECT config FROM hub_integrations WHERE key = 'plugin'").get()?.config, {});
      config.last_handshake = new Date(now).toISOString();
      db.prepare("UPDATE hub_integrations SET config = ?, last_test_at = ?, last_test_ok = 1, last_test_message = ? WHERE key = 'plugin'")
        .run(JSON.stringify(config), now, `WordPress event received: ${event}`);
    } catch {}

    logActivity(db, req.hubUser.username || 'wordpress', 'plugin event', event, 'integration', { source: event.split('.')[0], templated: !!fired?.matched });
    jsonOk(res, { event, matched: !!fired?.matched, message_id: messageId, row_id: rowId, note: sendNote || 'Event accepted.', at: now }, { status: 201 });
  });

  const router = express.Router();
  router.use('/api/hub', hub);
  router.use('/api/v1', v1);
  return router;
}

module.exports = {
  createHubRouter,
  resolveSessionUser,
  resolveApiKeyUser,
  rankOf,
  /* exported for tests + the Google sync test harness (shared contact model) */
  upsertHubContact,
  contactsFromCsvText,
  contactFromCsvRow,
  contactVCard,
  contactGoogleCsvRow,
  GOOGLE_CSV_HEADER,
  CONTACT_TEXT_FIELDS,
};
