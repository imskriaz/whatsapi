/* ═══════════════════════════════════════════════════════════════════════════
   Google Sheets TRUE sync — OAuth 2.0 + Sheets API v4 (+ Drive API for the
   "create a spreadsheet" / picker conveniences).

   Same engine patterns as the People API contacts sync (and the WordPress
   plugin's Apps Script it was adopted from):
     · every pushed row carries markers  → Contact ID + Contact Hash +
       Source=wa-sheet-sync trailing columns
     · a content hash rides in the row → rows whose content matches on both
       sides are SKIPPED with zero DB writes (pulledSkipped)
     · managed sheet rows whose local contact disappeared are DELETED from
       the sheet (deleteDimension, bottom-up, paced, retried)
     · writes are batched (append API / values:batchUpdate) with retry +
       growing backoff; deterministic 4xx fail fast
     · two-way, last-writer-wins: sheet edits fill/refresh local fields;
       contacts edited here since the last sync are pushed to the sheet

   The OAuth client credentials are SHARED with the google-contacts
   integration (or GOOGLE_CLIENT_ID/SECRET env); only the tokens differ —
   this service consents to spreadsheets + drive.file scopes.

   fetch is injectable so tests can stub the entire Google surface.
   ═══════════════════════════════════════════════════════════════════════════ */

'use strict';

const crypto = require('crypto');
const gsync = require('./google-sync');

const SHEETS_BASE = 'https://sheets.googleapis.com/v4/';
const DRIVE_BASE = 'https://www.googleapis.com/drive/v3/';
const SCOPE_SHEETS = 'https://www.googleapis.com/auth/spreadsheets';
const SCOPE_DRIVE_FILE = 'https://www.googleapis.com/auth/drive.file';
const SCOPE_USERINFO = 'https://www.googleapis.com/auth/userinfo.email';
const SHEETS_SCOPES = `${SCOPE_SHEETS} ${SCOPE_DRIVE_FILE} ${SCOPE_USERINFO}`;

const { gfetchRetry, writeIntegrationConfig, readIntegration, normPhone } = gsync;

const MAX_RETRIES = 2;
const REQ_GAP_MS = Math.max(Number(process.env.GOOGLE_SYNC_REQ_GAP_MS || 350) || 350, 50);
const APPEND_BATCH = 200;        /* rows per :append call            */
const UPDATE_BATCH = 100;        /* values:batchUpdate data per call */
const DELETE_BATCH = 50;         /* deleteDimension requests per call */
const MAX_ROWS = Math.max(Number(process.env.GOOGLE_SHEETS_MAX_ROWS || 50000) || 50000, 500);

/* Fixed sheet layout — column order IS the contract. Marker columns at the
 * trailing edge keep human-editing territory (A..J) clean. */
const SHEET_COLUMNS = [
  { key: 'contact_id', header: 'Contact ID', marker: true },
  { key: 'name', header: 'Name' },
  { key: 'phone', header: 'Phone' },
  { key: 'email', header: 'Email' },
  { key: 'company', header: 'Company' },
  { key: 'org_title', header: 'Job Title' },
  { key: 'tags', header: 'Tags' },
  { key: 'birthday', header: 'Birthday' },
  { key: 'website', header: 'Website' },
  { key: 'notes', header: 'Notes' },
  { key: 'wa_jid', header: 'WhatsApp JID' },
  { key: 'wa_lid', header: 'WhatsApp LID' },
  { key: 'wa_push_name', header: 'Push Name' },
  { key: 'contact_hash', header: 'Contact Hash', marker: true },
  { key: 'source', header: 'Source', marker: true },
];
const LAST_COL_LETTER = 'O'; /* 15 columns — A..O */

/* Header aliases so an existing human sheet (Name/Phone/…) is adopted
 * without re-formatting rather than rejected. */
const HEADER_ALIASES = {
  contact_id: ['contact id', 'contact_id', 'id'],
  name: ['name', 'full name', 'contact', 'customer', 'client'],
  phone: ['phone', 'phone number', 'whatsapp', 'whatsapp number', 'mobile', 'number', 'tel'],
  email: ['email', 'e-mail', 'e-mail address', 'mail'],
  company: ['company', 'organization', 'organisation', 'business'],
  org_title: ['job title', 'title', 'role', 'position'],
  tags: ['tags', 'labels', 'tag'],
  birthday: ['birthday', 'birth date', 'dob', 'bday'],
  website: ['website', 'web site', 'url', 'site'],
  notes: ['notes', 'note', 'comments', 'comment'],
  wa_jid: ['whatsapp jid', 'jid'],
  wa_lid: ['whatsapp lid', 'lid'],
  wa_push_name: ['push name', 'pushname', 'whatsapp name'],
  contact_hash: ['contact hash', 'hash'],
  source: ['source'],
};

/* ── tiny helpers ─────────────────────────────────────────────────────────── */

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const digitsOnly = (value) => String(value || '').replace(/\D/g, '');

const safeJson = (value, fallback) => {
  try { return JSON.parse(value); } catch { return fallback; }
};

function fetcher(override) {
  return typeof override === 'function' ? override : (global.fetch ? global.fetch.bind(global) : null);
}

/* Extract the spreadsheet ID from a full URL or accept a raw ID. */
function parseSpreadsheetId(input) {
  const raw = String(input || '').trim();
  if (!raw) return null;
  const m = /\/spreadsheets\/d\/([a-zA-Z0-9_-]{20,})/.exec(raw);
  if (m) return m[1];
  if (/^[a-zA-Z0-9_-]{20,}$/.test(raw)) return raw;
  return null;
}

function sheetRange(sheetTitle, a1) {
  const quoted = `'${String(sheetTitle).replace(/'/g, "''")}'`;
  return a1 ? `${quoted}!${a1}` : quoted;
}

function spreadsheetUrl(id) {
  return `https://docs.google.com/spreadsheets/d/${id}/edit`;
}

/* ── credentials: shared OAuth client, own token set ─────────────────────── */

function resolveCredentials(db) {
  /* client_id/secret: google-sheets own row → google-contacts row → env */
  const own = readIntegration(db, 'google-sheets');
  const contacts = readIntegration(db, 'google-contacts');
  const clientId = String(own?.cfg?.client_id || contacts?.cfg?.client_id || process.env.GOOGLE_CLIENT_ID || '').trim();
  const clientSecret = String(own?.cfg?.client_secret || contacts?.cfg?.client_secret || process.env.GOOGLE_CLIENT_SECRET || '').trim();
  return {
    clientId, clientSecret,
    integration: own,
    cfg: own?.cfg || {},
    credentialsFrom: own?.cfg?.client_id ? 'sheets' : (contacts?.cfg?.client_id ? 'contacts' : (process.env.GOOGLE_CLIENT_ID ? 'env' : null)),
  };
}

async function ensureSheetsAccessToken(db, { fetchFn } = {}) {
  const { clientId, clientSecret, cfg } = resolveCredentials(db);
  if (!clientId || !clientSecret) throw new Error('Google OAuth client credentials are not configured.');
  if (!cfg.refresh_token) throw new Error('No Google account is connected for Sheets.');
  const now = Date.now();
  if (cfg.access_token && Number(cfg.token_expires_at || 0) > now + 60000) return cfg.access_token;
  const token = await gsync.refreshAccessToken({ fetchFn: fetcher(fetchFn), clientId, clientSecret, refreshToken: cfg.refresh_token });
  writeIntegrationConfig(db, {
    access_token: token.access_token,
    token_expires_at: now + Number(token.expires_in || 3600) * 1000,
    refresh_token: token.refresh_token || cfg.refresh_token,
  }, 'google-sheets');
  return token.access_token;
}

/* ── row ⇄ sheet mapping ──────────────────────────────────────────────────── */

/* Stable content hash over the sheet-mapped columns (markers excluded) —
 * the same idea as the Apps Script's _computeContentHash. */
function computeSheetHash(row) {
  try {
    const stable = {
      id: row?.id ?? null,
      name: row?.name ?? null,
      phone: normPhone(row?.phone) || null,
      email: row?.email || null,
      company: row?.company || null,
      org_title: row?.org_title || null,
      tags: Array.isArray(row.tags) ? row.tags : (safeJson(row.tags, []) || []),
      birthday: row?.birthday || null,
      website: row?.website || null,
      notes: row?.notes || null,
      wa_jid: row?.wa_jid || null,
      wa_lid: row?.wa_lid || null,
      wa_push_name: row?.wa_push_name || null,
    };
    return crypto.createHash('sha256').update(JSON.stringify(stable)).digest('base64url');
  } catch { return null; }
}

/* The literal sheet row (marker columns included) for a local contact. */
function sheetRowFromContact(row) {
  const tags = Array.isArray(row.tags) ? row.tags : (safeJson(row.tags, []) || []);
  return [
    row.id != null ? String(row.id) : '',
    String(row.name || row.given_name || ''),
    String(row.phone || ''),
    String(row.email || ''),
    String(row.company || ''),
    String(row.org_title || ''),
    (tags || []).slice(0, 10).join(','),
    String(row.birthday || ''),
    String(row.website || ''),
    String(row.notes || ''),
    String(row.wa_jid || ''),
    String(row.wa_lid || ''),
    String(row.wa_push_name || ''),
    computeSheetHash(row) || '',
    'wa-sheet-sync',
  ];
}

/* Map a header row to column indexes (ours or human aliases). Returns
 * { index: { [key]: colIndex }, known: { [header]: key } } */
function mapHeaderRow(headerValues) {
  const index = {};
  const seen = new Set();
  (headerValues || []).forEach((raw, i) => {
    const h = String(raw || '').trim().toLowerCase();
    if (!h) return;
    for (const [key, aliases] of Object.entries(HEADER_ALIASES)) {
      if (seen.has(key)) continue;
      if (aliases.includes(h) || aliases.includes(h.replace(/[\s_]+/g, ' '))) {
        index[key] = i;
        seen.add(key);
        break;
      }
    }
  });
  return index;
}

/* Read one sheet row into a contact-shaped object + markers. */
function readSheetRow(values, index) {
  const at = (key) => {
    const i = index[key];
    return i == null ? '' : String(values?.[i] == null ? '' : values[i]).trim();
  };
  const phone = normPhone(at('phone'));
  const tags = at('tags') ? at('tags').split(',').map((t) => t.trim()).filter(Boolean).slice(0, 10) : [];
  return {
    phone,
    name: at('name') || null,
    email: at('email') || null,
    company: at('company') || null,
    org_title: at('org_title') || null,
    tags,
    birthday: at('birthday') || null,
    website: at('website') || null,
    notes: at('notes') || null,
    wa_jid: at('wa_jid') || null,
    wa_lid: at('wa_lid') || null,
    wa_push_name: at('wa_push_name') || null,
    markers: {
      contactId: at('contact_id') || null,
      hash: at('contact_hash') || null,
      source: at('source') || null,
    },
  };
}

/* ── spreadsheet metadata / create / list ─────────────────────────────────── */

async function getSpreadsheetMeta(fetchFn, accessToken, spreadsheetId) {
  const meta = await gfetchRetry(fetchFn, `${SHEETS_BASE}spreadsheets/${encodeURIComponent(spreadsheetId)}?fields=properties.title,sheets(properties(sheetId,title))`, { token: accessToken });
  const title = meta?.properties?.title || 'Spreadsheet';
  const sheets = (meta?.sheets || []).map((s) => ({ sheetId: s?.properties?.sheetId, title: s?.properties?.title })).filter((s) => s.title);
  return { id: spreadsheetId, title, sheets, url: spreadsheetUrl(spreadsheetId) };
}

async function createSpreadsheet(fetchFn, accessToken, name) {
  const clean = String(name || '').trim().slice(0, 100) || 'WhatsAPI Contacts';
  const file = await gfetchRetry(fetchFn, `${DRIVE_BASE}files`, {
    method: 'POST', token: accessToken, body: { name: clean, mimeType: 'application/vnd.google-apps.spreadsheet' },
  });
  if (!file?.id) throw new Error('Google did not return the new spreadsheet id.');
  return { id: file.id, title: file.name || clean, url: spreadsheetUrl(file.id) };
}

async function listSpreadsheets(fetchFn, accessToken) {
  const params = new URLSearchParams({
    q: "mimeType = 'application/vnd.google-apps.spreadsheet' and trashed = false",
    fields: 'files(id,name,modifiedTime)',
    pageSize: '30',
    orderBy: 'modifiedTime desc',
  });
  const out = await gfetchRetry(fetchFn, `${DRIVE_BASE}files?${params}`, { token: accessToken });
  return (out?.files || []).map((f) => ({ id: f.id, title: f.name || 'Untitled', modifiedTime: f.modifiedTime || null }));
}

/* Validate + persist the sync target. Accepts a URL or an ID. */
async function setSpreadsheetTarget(db, { input, fetchFn: fetchFnOverride }) {
  const fetchFn = fetcher(fetchFnOverride);
  if (!fetchFn) return { ok: false, status: 500, message: 'No fetch implementation available.' };
  const id = parseSpreadsheetId(input);
  if (!id) return { ok: false, status: 400, message: 'Paste a Google Sheets URL (https://docs.google.com/spreadsheets/d/…) or a spreadsheet ID.' };
  const accessToken = await ensureSheetsAccessToken(db, { fetchFn });
  const meta = await getSpreadsheetMeta(fetchFn, accessToken, id);
  const first = meta.sheets[0]?.title || 'Sheet1';
  writeIntegrationConfig(db, {
    spreadsheet_id: id,
    spreadsheet_title: meta.title,
    sheet_title: first,
  }, 'google-sheets');
  return { ok: true, data: meta };
}

async function createAndSetTarget(db, { name, fetchFn: fetchFnOverride }) {
  const fetchFn = fetcher(fetchFnOverride);
  if (!fetchFn) return { ok: false, status: 500, message: 'No fetch implementation available.' };
  const accessToken = await ensureSheetsAccessToken(db, { fetchFn });
  const created = await createSpreadsheet(fetchFn, accessToken, name);
  writeIntegrationConfig(db, {
    spreadsheet_id: created.id,
    spreadsheet_title: created.title,
    sheet_title: 'Sheet1',
  }, 'google-sheets');
  return { ok: true, data: { ...created, sheets: [{ sheetId: 0, title: 'Sheet1' }] } };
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

/* Intentionally NOT async — guards return synchronously so route handlers
 * get an immediate result while the sync runs in the background. */
function runSheetsSync(db, { direction = 'full', upsertHubContact, logActivity, actor, fetchFn: fetchFnOverride } = {}) {
  if (job.running) return { ok: false, status: 409, message: 'A Google Sheets sync is already running.' };
  if (typeof upsertHubContact !== 'function') return { ok: false, status: 500, message: 'upsertHubContact dependency missing.' };
  const { integration, cfg } = resolveCredentials(db);
  if (!cfg.refresh_token) return { ok: false, status: 409, message: 'No Google account is connected for Sheets yet.' };
  if (!cfg.spreadsheet_id) return { ok: false, status: 409, message: 'No spreadsheet is selected yet — pick or create one first.' };
  const fetchFn = fetcher(fetchFnOverride);
  if (!fetchFn) return { ok: false, status: 500, message: 'No fetch implementation available.' };

  job.running = true; job.phase = 'starting'; job.startedAt = Date.now(); job.finishedAt = 0;
  job.error = null; job.direction = direction;
  job.stats = { pulled: 0, pulledNew: 0, pulledRefreshed: 0, pulledSkipped: 0, pushedNew: 0, pushedUpdated: 0, deletedRows: 0, headerCreated: false, errors: 0 };

  (async () => {
    try {
      const accessToken = await ensureSheetsAccessToken(db, { fetchFn });
      const stats = job.stats;
      const spreadsheetId = cfg.spreadsheet_id;

      /* ── open: resolve sheet title + read everything ── */
      job.phase = 'open';
      let sheetTitle = cfg.sheet_title || '';
      const meta = await getSpreadsheetMeta(fetchFn, accessToken, spreadsheetId);
      const target = meta.sheets.find((s) => s.title === sheetTitle) || meta.sheets[0];
      if (!target) throw new Error('The spreadsheet has no readable worksheet.');
      sheetTitle = target.title;
      if (sheetTitle !== cfg.sheet_title) writeIntegrationConfig(db, { sheet_title: sheetTitle, spreadsheet_title: meta.title }, 'google-sheets');

      let values = [];
      {
        const out = await gfetchRetry(fetchFn, `${SHEETS_BASE}spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(sheetRange(sheetTitle))}`, { token: accessToken });
        values = Array.isArray(out?.values) ? out.values : [];
      }

      /* header detection: empty sheet → we own it (push writes the header);
       * recognizable header (ours or human aliases) → adopt. */
      const headerIndex = values.length ? mapHeaderRow(values[0]) : {};
      const hasPhoneCol = headerIndex.phone != null;
      if (values.length && !hasPhoneCol) {
        throw new Error("The sheet's first row must carry a Name/Phone header (or be empty) — got an unrecognized layout.");
      }
      const colIndex = hasPhoneCol ? headerIndex : {};
      /* when adopting a human sheet, extend the index with our trailing
       * marker columns if they exist (typically not) */
      for (const col of SHEET_COLUMNS) {
        if (colIndex[col.key] == null) {
          const i = (values[0] || []).findIndex((h) => String(h || '').trim().toLowerCase() === col.header.toLowerCase());
          if (i >= 0) colIndex[col.key] = i;
        }
      }

      const findById = db.prepare('SELECT * FROM hub_contacts WHERE id = ?');
      const findByPhone = db.prepare('SELECT * FROM hub_contacts WHERE phone = ?');
      const markSynced = db.prepare('UPDATE hub_contacts SET s_synced_at = ? WHERE id = ?');

      /* sheet-side maps + orphan rows (collected for push-delete) */
      const sheetRowByContactId = new Map(); /* contactId → row number (1-based sheet row) */
      const sheetRowByPhone = new Map();
      const sheetHashByContactId = new Map();
      const toDeleteRows = [];

      /* ── PULL ── */
      if (direction === 'full' || direction === 'pull') {
        job.phase = 'pull';
        let pulled = 0;
        for (let r = 1; r < values.length && pulled < MAX_ROWS; r++) {
          const rowValues = values[r] || [];
          if (!rowValues.length || rowValues.every((v) => String(v == null ? '' : v).trim() === '')) continue;
          const sheet = readSheetRow(rowValues, colIndex);
          const markers = sheet.markers;
          const managed = markers.source === 'wa-sheet-sync' && markers.contactId && /^\d+$/.test(markers.contactId);
          if (managed) {
            sheetRowByContactId.set(markers.contactId, r + 1);
            if (markers.hash) sheetHashByContactId.set(markers.contactId, markers.hash);
          }
          if (sheet.phone) sheetRowByPhone.set(sheet.phone, r + 1);

          if (!sheet.phone) continue; /* no phone → cannot key a local row */
          const byId = managed ? findById.get(Number(markers.contactId) || 0) : null;
          const existing = findByPhone.get(sheet.phone);

          /* cleanup: a managed sheet row whose local contact is gone */
          if (managed && !byId && !existing) {
            toDeleteRows.push(r + 1);
            continue;
          }
          /* hash skip: unchanged on both sides → zero DB writes */
          const dirtyBefore = !!(existing && existing.updated_at && existing.s_synced_at
            && Number(existing.updated_at) > Number(existing.s_synced_at));
          const reference = byId || existing;
          if (reference && markers.hash && !dirtyBefore && computeSheetHash(reference) === markers.hash) {
            markSynced.run(Date.now(), reference.id);
            stats.pulledSkipped += 1;
            pulled += 1;
            continue;
          }
          const result = upsertHubContact(db, { ...sheet, source: 'google-sheets' }, { sheets: true });
          if (result.inserted) stats.pulledNew += 1;
          else if (result.updated) stats.pulledRefreshed += 1;
          if (!dirtyBefore && result.id) markSynced.run(Date.now(), result.id);
          pulled += 1;
        }
        stats.pulled = pulled;
        await sleep(REQ_GAP_MS);
      }

      /* ── PUSH ── */
      if (direction === 'full' || direction === 'push') {
        /* header for an empty / brand-new sheet */
        if (!values.length) {
          job.phase = 'push-header';
          await gfetchRetry(fetchFn, `${SHEETS_BASE}spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(sheetRange(sheetTitle, `A1:${LAST_COL_LETTER}1`))}?valueInputOption=RAW`, {
            method: 'PUT', token: accessToken, body: { values: SHEET_COLUMNS.map((c) => c.header) },
          });
          stats.headerCreated = true;
          await sleep(REQ_GAP_MS);
        }

        /* rebuild sheet maps when pull did not run */
        if (direction === 'push') {
          for (let r = 1; r < values.length; r++) {
            const rowValues = values[r] || [];
            if (!rowValues.length) continue;
            const sheet = readSheetRow(rowValues, colIndex);
            const markers = sheet.markers;
            if (markers.source === 'wa-sheet-sync' && markers.contactId && /^\d+$/.test(markers.contactId)) {
              sheetRowByContactId.set(markers.contactId, r + 1);
              if (markers.hash) sheetHashByContactId.set(markers.contactId, markers.hash);
            }
            if (sheet.phone) sheetRowByPhone.set(sheet.phone, r + 1);
            if (sheet.phone) {
              const existing = findByPhone.get(sheet.phone);
              const byId = markers.contactId && /^\d+$/.test(markers.contactId) ? findById.get(Number(markers.contactId) || 0) : null;
              if (markers.source === 'wa-sheet-sync' && markers.contactId && !byId && !existing) toDeleteRows.push(r + 1);
            }
          }
        }

        const rows = db.prepare(`
            SELECT * FROM hub_contacts
             WHERE phone IS NOT NULL AND length(replace(phone, '+', '')) >= 8
             ORDER BY id LIMIT ?`).all(MAX_ROWS);
        const toAppend = [];
        const toUpdate = []; /* { rowNumber, row } */

        for (const row of rows) {
          const idKey = String(row.id);
          const rowNum = sheetRowByContactId.get(idKey) || sheetRowByPhone.get(row.phone);
          if (!rowNum) { toAppend.push(row); continue; }
          const sheetHash = sheetHashByContactId.get(idKey);
          const localHash = computeSheetHash(row);
          if (sheetHash && localHash && sheetHash === localHash) {
            markSynced.run(Date.now(), row.id); /* already in sync */
            continue;
          }
          toUpdate.push({ rowNumber: rowNum, row });
        }

        /* append new rows (paced batches) */
        if (toAppend.length) {
          job.phase = 'push-append';
          for (let i = 0; i < toAppend.length; i += APPEND_BATCH) {
            const chunk = toAppend.slice(i, i + APPEND_BATCH);
            try {
              await gfetchRetry(fetchFn, `${SHEETS_BASE}spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(sheetRange(sheetTitle))}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`, {
                method: 'POST', token: accessToken, body: { values: chunk.map(sheetRowFromContact) },
              });
              const now = Date.now();
              for (const row of chunk) markSynced.run(now, row.id);
              stats.pushedNew += chunk.length;
            } catch { stats.errors += 1; }
            await sleep(REQ_GAP_MS);
          }
        }

        /* update changed rows (values:batchUpdate, paced) */
        if (toUpdate.length) {
          job.phase = 'push-update';
          for (let i = 0; i < toUpdate.length; i += UPDATE_BATCH) {
            const chunk = toUpdate.slice(i, i + UPDATE_BATCH);
            try {
              await gfetchRetry(fetchFn, `${SHEETS_BASE}spreadsheets/${encodeURIComponent(spreadsheetId)}/values:batchUpdate`, {
                method: 'POST', token: accessToken,
                body: {
                  valueInputOption: 'RAW',
                  data: chunk.map(({ rowNumber, row }) => ({
                    range: sheetRange(sheetTitle, `A${rowNumber}:${LAST_COL_LETTER}${rowNumber}`),
                    values: [sheetRowFromContact(row)],
                  })),
                },
              });
              const now = Date.now();
              for (const { row } of chunk) markSynced.run(now, row.id);
              stats.pushedUpdated += chunk.length;
            } catch { stats.errors += 1; }
            await sleep(REQ_GAP_MS);
          }
        }

        /* delete orphan rows — bottom-up so indexes stay valid, batched */
        if (toDeleteRows.length) {
          job.phase = 'push-delete';
          const sorted = [...new Set(toDeleteRows)].sort((a, b) => b - a);
          for (let i = 0; i < sorted.length; i += DELETE_BATCH) {
            const chunk = sorted.slice(i, i + DELETE_BATCH);
            try {
              await gfetchRetry(fetchFn, `${SHEETS_BASE}spreadsheets/${encodeURIComponent(spreadsheetId)}:batchUpdate`, {
                method: 'POST', token: accessToken,
                body: {
                  requests: chunk.map((rowNumber) => ({
                    deleteDimension: {
                      range: { sheetId: target.sheetId, dimension: 'ROWS', startIndex: rowNumber - 1, endIndex: rowNumber },
                    },
                  })),
                },
              });
              stats.deletedRows += chunk.length;
            } catch { stats.errors += 1; }
            await sleep(REQ_GAP_MS);
          }
        }
      }

      job.phase = 'done';
      writeIntegrationConfig(db, { last_sync_at: Date.now(), last_sync_stats: { ...job.stats, direction } }, 'google-sheets', {
        enabled: 1, last_test_at: Date.now(), last_test_ok: 1,
        last_test_message: `sheet sync ok — ${job.stats.pulled} pulled, ${job.stats.pushedNew + job.stats.pushedUpdated} pushed`,
      });
      if (logActivity) {
        try {
          logActivity(db, actor || 'system', 'synced Google Sheet',
            `${job.stats.pulled} pulled · ${job.stats.pushedNew} appended · ${job.stats.pushedUpdated} updated · ${job.stats.deletedRows} rows removed`, 'contact', {});
        } catch {}
      }
    } catch (error) {
      job.error = error?.message || String(error);
      job.phase = 'failed';
      writeIntegrationConfig(db, { last_sync_stats: { ...job.stats, error: job.error, direction } }, 'google-sheets', {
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
  const { clientId, integration, cfg, credentialsFrom } = resolveCredentials(db);
  const envCreds = !!(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET);
  const hasClientSecret = !!(integration?.cfg?.client_secret || readIntegration(db, 'google-contacts')?.cfg?.client_secret || process.env.GOOGLE_CLIENT_SECRET);
  return {
    configured: !!(clientId && hasClientSecret) || envCreds,
    credentialsFrom,
    connected: !!cfg.refresh_token,
    account: cfg.account_email || null,
    accountName: cfg.account_name || null,
    spreadsheet: cfg.spreadsheet_id
      ? { id: cfg.spreadsheet_id, title: cfg.spreadsheet_title || 'Spreadsheet', url: spreadsheetUrl(cfg.spreadsheet_id), sheetTitle: cfg.sheet_title || null }
      : null,
    lastSyncAt: cfg.last_sync_at || null,
    lastSyncStats: cfg.last_sync_stats || null,
    job: jobState(),
    scopes: SHEETS_SCOPES,
  };
}

function disconnect(db) {
  const integration = readIntegration(db, 'google-sheets');
  if (!integration) return { ok: false, message: 'google-sheets integration row missing.' };
  writeIntegrationConfig(db, {
    refresh_token: '', access_token: '', token_expires_at: 0, account_email: '', account_name: '',
    spreadsheet_id: '', spreadsheet_title: '', sheet_title: '',
    last_sync_at: 0, last_sync_stats: null,
  }, 'google-sheets', { enabled: 0, last_test_at: Date.now(), last_test_ok: null, last_test_message: 'disconnected' });
  try { db.prepare('UPDATE hub_contacts SET s_synced_at = NULL').run(); } catch {}
  return { ok: true };
}

module.exports = {
  /* oauth */
  ensureSheetsAccessToken, SHEETS_SCOPES,
  /* target management */
  parseSpreadsheetId, setSpreadsheetTarget, createAndSetTarget, listSpreadsheets, getSpreadsheetMeta,
  /* sync */
  runSheetsSync, connectionStatus, disconnect, jobState,
  /* mapping helpers (exported for tests) */
  SHEET_COLUMNS, sheetRowFromContact, readSheetRow, mapHeaderRow, computeSheetHash,
  resolveCredentials,
};
