/**
 * Google Sheets sync V18 tests — the API-based engine.
 *
 *   1. Row mapping: sheetRowFromContact carries the marker triple
 *      (Contact ID / Contact Hash / Source=wa-sheet-sync); the hash is
 *      stable + content-sensitive; mapHeaderRow adopts our layout AND human
 *      sheets (Name/Phone/E-mail…); readSheetRow round-trips.
 *   2. Empty sheet: sync writes the header and appends every contact with
 *      markers (batched, RAW).
 *   3. Full sync on an existing sheet: hash-skip (zero writes), ghost row
 *      cleanup (deleteDimension), dirty-row push-update, unmanaged-row
 *      adoption (rewritten with markers), local-only append.
 *   4. Guards: no target → 409; concurrent run → 409.
 *   5. parseSpreadsheetId accepts URLs and raw IDs.
 *
 * Run: node test/sheets-sync.test.js   (wired into test/run-all.js)
 */
const assert = require('assert');
const path = require('path');
const fs = require('fs');
const os = require('os');

process.env.NODE_ENV = process.env.NODE_ENV || 'test';
process.env.GOOGLE_SYNC_REQ_GAP_MS = '1';

const { createHubTables } = require('../api/hub/schema');
const ssync = require('../api/hub/sheets-sync');
const gsync = require('../api/hub/google-sync');
const router = require('../api/hub/router');
const { upsertHubContact } = router;
const Database = require('better-sqlite3');

const failures = [];
let checks = 0;
function check(name, fn) {
  checks += 1;
  try {
    fn();
    console.log(`  ok  ${name}`);
  } catch (error) {
    failures.push({ name, error });
    console.error(`FAIL  ${name}\n     ${error && error.stack ? error.stack.split('\n').slice(0, 4).join('\n     ') : error}`);
  }
}
async function checkAsync(name, fn) {
  checks += 1;
  try {
    await fn();
    console.log(`  ok  ${name}`);
  } catch (error) {
    failures.push({ name, error });
    console.error(`FAIL  ${name}\n     ${error && error.stack ? error.stack.split('\n').slice(0, 4).join('\n     ') : error}`);
  }
}
const waitUntil = async (fn, { timeoutMs = 8000, stepMs = 20 } = {}) => {
  const started = Date.now();
  for (;;) {
    if (fn()) return true;
    if (Date.now() - started > timeoutMs) return false;
    await new Promise((r) => setTimeout(r, stepMs));
  }
};

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'wa-ssync-'));
let dbSeq = 0;
function newDb() {
  dbSeq += 1;
  const db = new Database(path.join(scratch, `control-${dbSeq}.sqlite`));
  createHubTables(db);
  return db;
}

const SHEET_ID = '1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789';
const SHEET_TITLE = 'Contacts';
const mkRes = (json) => ({ ok: true, status: 200, json: async () => json });

/* connect a fake Google account + select a target sheet */
function connectSheet(db, cfgExtra = {}) {
  gsync.writeIntegrationConfig(db, {
    client_id: 'cid', client_secret: 'csecret',
    refresh_token: 'RT-S', access_token: 'AT-S',
    token_expires_at: Date.now() + 3600 * 1000,
    account_email: 's@t.dev', account_name: 'S',
    spreadsheet_id: SHEET_ID,
    spreadsheet_title: 'My Sheet',
    sheet_title: SHEET_TITLE,
    ...cfgExtra,
  }, 'google-sheets', { enabled: 1 });
}

(async () => {
  console.log('\nGoogle Sheets sync V18 — API engine\n====================================');

  /* ── [1] row mapping + header adoption ──────────────────────────────── */
  console.log('\n[1] Row mapping + header adoption');
  check('sheetRowFromContact carries the marker triple', () => {
    const row = { id: 7, phone: '+15551112222', name: 'Jane', email: 'j@x.dev', tags: '["vip"]' };
    const values = ssync.sheetRowFromContact(row);
    assert.strictEqual(values[0], '7', 'contact id first');
    assert.strictEqual(values[1], 'Jane');
    assert.strictEqual(values[2], '+15551112222');
    assert.strictEqual(values[13].length > 20, true, 'hash present');
    assert.strictEqual(values[14], 'wa-sheet-sync');
    const hashless = ssync.sheetRowFromContact({ ...row, name: 'Janet' });
    assert.notStrictEqual(hashless[13], values[13], 'hash tracks content');
  });
  check('computeSheetHash is stable + identity-sensitive', () => {
    const base = { id: 7, phone: '+15551112222', name: 'Jane' };
    assert.strictEqual(ssync.computeSheetHash(base), ssync.computeSheetHash({ ...base }));
    assert.notStrictEqual(ssync.computeSheetHash(base), ssync.computeSheetHash({ ...base, id: 8 }));
  });
  check('mapHeaderRow adopts our layout and human sheets', () => {
    const ours = ssync.mapHeaderRow(ssync.SHEET_COLUMNS.map((c) => c.header));
    assert.strictEqual(ours.phone, 2);
    assert.strictEqual(ours.contact_hash, 13);
    const human = ssync.mapHeaderRow(['Name', 'Phone Number', 'E-mail', 'Company']);
    assert.deepStrictEqual({ name: human.name, phone: human.phone, email: human.email, company: human.company }, { name: 0, phone: 1, email: 2, company: 3 });
    assert.strictEqual(ssync.mapHeaderRow(['foo', 'bar']).phone, undefined, 'no phone column');
  });
  check('readSheetRow round-trips values + markers', () => {
    const index = ssync.mapHeaderRow(ssync.SHEET_COLUMNS.map((c) => c.header));
    const parsed = ssync.readSheetRow(['9', 'Bob B', '+15550001111', 'b@x.dev', 'Acme', 'CTO', 'vip,ops', '1990-01-02', 'x.dev', 'hi', 'jid', 'lid', 'push', 'HASH', 'wa-sheet-sync'], index);
    assert.strictEqual(parsed.phone, '+15550001111');
    assert.deepStrictEqual(parsed.tags, ['vip', 'ops']);
    assert.deepStrictEqual(parsed.markers, { contactId: '9', hash: 'HASH', source: 'wa-sheet-sync' });
    const foreign = ssync.readSheetRow(['Ann A', '15550002222'], { name: 0, phone: 1 });
    assert.strictEqual(foreign.phone, '+15550002222');
    assert.strictEqual(foreign.markers.contactId, null);
  });
  check('parseSpreadsheetId accepts URL and raw forms', () => {
    assert.strictEqual(ssync.parseSpreadsheetId(`https://docs.google.com/spreadsheets/d/${SHEET_ID}/edit#gid=0`), SHEET_ID);
    assert.strictEqual(ssync.parseSpreadsheetId(`https://docs.google.com/spreadsheets/d/${SHEET_ID}/`), SHEET_ID);
    assert.strictEqual(ssync.parseSpreadsheetId(SHEET_ID), SHEET_ID);
    assert.strictEqual(ssync.parseSpreadsheetId('not a url'), null);
  });

  /* ── [2] empty sheet → header + append all ──────────────────────────── */
  console.log('\n[2] Empty sheet → header + append');
  await checkAsync('header written, every contact appended with markers', async () => {
    const db = newDb();
    connectSheet(db, { spreadsheet_id: 'EMPTYID' });
    upsertHubContact(db, { phone: '+15551110001', name: 'One A' });
    upsertHubContact(db, { phone: '+15551110002', name: 'Two B' });
    const calls = [];
    const fetchMock = async (url, opts = {}) => {
      const u = String(url);
      calls.push({ url: u, method: opts.method || 'GET', body: opts.body ? JSON.parse(opts.body) : null });
      if (u.includes('oauth2.googleapis.com/token')) return mkRes({ access_token: 'AT-S2', expires_in: 3600 });
      if (u.startsWith('https://sheets.googleapis.com/v4/spreadsheets/EMPTYID?')) {
        return mkRes({ properties: { title: 'Fresh' }, sheets: [{ properties: { sheetId: 0, title: SHEET_TITLE } }] });
      }
      if (u.includes('/values/') && (opts.method || 'GET') === 'GET') return mkRes({ values: [] });
      if (u.includes('/values/') && opts.method === 'PUT') return mkRes({ updatedCells: 15 });
      if (u.includes(':append')) return mkRes({ updates: { updatedRows: (JSON.parse(opts.body).values || []).length } });
      if (u.includes('/values:batchUpdate')) return mkRes({ totalUpdatedCells: 1 });
      if (u.includes(':batchUpdate')) return mkRes({});
      throw new Error('unexpected ' + u);
    };
    const started = ssync.runSheetsSync(db, { direction: 'full', upsertHubContact, logActivity: () => {}, fetchFn: fetchMock });
    assert.ok(started.ok && started.status === 202, JSON.stringify(started));
    assert.ok(await waitUntil(() => !ssync.jobState().running), 'job finishes');
    const st = ssync.jobState();
    assert.strictEqual(st.phase, 'done', 'phase done — ' + st.error);
    assert.strictEqual(st.error, null);
    assert.strictEqual(st.stats.headerCreated, true, 'header created');
    assert.strictEqual(st.stats.pushedNew, 2, 'both rows appended');
    const headerPut = calls.find((c) => c.method === 'PUT' && c.url.includes('/values/'));
    assert.ok(headerPut, 'header PUT issued');
    assert.deepStrictEqual(headerPut.body.values, ssync.SHEET_COLUMNS.map((c) => c.header));
    const append = calls.find((c) => c.url.includes(':append'));
    assert.ok(append, 'append issued');
    assert.strictEqual(append.body.values.length, 2);
    assert.ok(append.body.values.every((v) => v[14] === 'wa-sheet-sync' && v[0] && v[13]), 'markers on appended rows');
    const after = ssync.connectionStatus(db);
    assert.ok(after.spreadsheet && after.spreadsheet.id === 'EMPTYID');
  });

  /* ── [3] full sync on an existing sheet ─────────────────────────────── */
  console.log('\n[3] Full sync — skip / ghost / dirty / adoption / append');
  await checkAsync('hash-skip + cleanup + push-update + adoption + append', async () => {
    const db = newDb();
    connectSheet(db); /* back to SHEET_ID */

    /* local cast: clean (skip), dirty (local newer), local-only (append) */
    const clean = upsertHubContact(db, { phone: '+15551110000', name: 'Clean C', given_name: 'Clean' }).id;
    const dirty = upsertHubContact(db, { phone: '+15551112222', name: 'Dirty D v2', given_name: 'Dirty' }).id;
    upsertHubContact(db, { phone: '+15551113333', name: 'Local Lassy' });
    const cleanRow = db.prepare('SELECT * FROM hub_contacts WHERE id = ?').get(clean);
    const cleanHash = ssync.computeSheetHash(cleanRow);
    const oldDirtyHash = ssync.computeSheetHash({ id: dirty, phone: '+15551112222', name: 'Dirty D v1' });
    const ghostHash = ssync.computeSheetHash({ id: 999, phone: '+15551119999', name: 'Ghost G' });

    const HDR = ssync.SHEET_COLUMNS.map((c) => c.header);
    const sheetValues = [
      HDR,
      [String(clean), 'Clean C', '+15551110000', '', '', '', '', '', '', '', '', '', '', cleanHash, 'wa-sheet-sync'],          /* row 2 */
      [String(dirty), 'Dirty D v1', '+15551112222', '', '', '', '', '', '', '', '', '', '', oldDirtyHash, 'wa-sheet-sync'],    /* row 3 */
      ['999', 'Ghost G', '+15551119999', '', '', '', '', '', '', '', '', '', '', ghostHash, 'wa-sheet-sync'],                  /* row 4 */
      ['', 'Stranger S', '+15551114444', 's@t.dev', '', '', '', '', '', '', '', '', '', '', ''],                                /* row 5 — unmanaged */
    ];
    /* clean row is synced + unchanged; dirty row was edited locally */
    db.prepare('UPDATE hub_contacts SET s_synced_at = 5000, updated_at = 4000 WHERE id = ?').run(clean);
    db.prepare('UPDATE hub_contacts SET s_synced_at = 5000, updated_at = 9000 WHERE id = ?').run(dirty);

    const calls = [];
    const fetchMock = async (url, opts = {}) => {
      const u = String(url);
      calls.push({ url: u, method: opts.method || 'GET', body: opts.body ? JSON.parse(opts.body) : null });
      if (u.includes('oauth2.googleapis.com/token')) return mkRes({ access_token: 'AT-S3', expires_in: 3600 });
      if (u.startsWith(`https://sheets.googleapis.com/v4/spreadsheets/${SHEET_ID}?`)) {
        return mkRes({ properties: { title: 'My Sheet' }, sheets: [{ properties: { sheetId: 0, title: SHEET_TITLE } }] });
      }
      if (u.includes('/values/') && (opts.method || 'GET') === 'GET') return mkRes({ values: sheetValues });
      if (u.includes(':append')) return mkRes({ updates: { updatedRows: (JSON.parse(opts.body).values || []).length } });
      if (u.includes('/values:batchUpdate')) return mkRes({ totalUpdatedCells: 1 });
      if (u.includes(':batchUpdate')) return mkRes({});
      throw new Error('unexpected ' + u);
    };

    const started = ssync.runSheetsSync(db, { direction: 'full', upsertHubContact, logActivity: () => {}, fetchFn: fetchMock });
    assert.ok(started.ok, JSON.stringify(started));
    assert.ok(await waitUntil(() => !ssync.jobState().running), 'job finishes');
    const st = ssync.jobState();
    assert.strictEqual(st.phase, 'done', 'phase done — ' + st.error);
    assert.strictEqual(st.error, null, 'no error');

    /* hash-skip: clean row stayed put, counted, stamp refreshed */
    assert.strictEqual(st.stats.pulledSkipped, 1, 'one unchanged row skipped');
    const cleanAfter = db.prepare('SELECT * FROM hub_contacts WHERE id = ?').get(clean);
    assert.ok(cleanAfter.s_synced_at > 5000, 'skip refreshed the sync stamp');

    /* ghost row deleted via deleteDimension on the right row (4 → index 3) */
    const delCall = calls.find((c) => c.url.includes(':batchUpdate') && !c.url.includes('/values:batchUpdate'));
    assert.ok(delCall, 'dimension delete issued');
    assert.deepStrictEqual(delCall.body.requests[0].deleteDimension.range, { sheetId: 0, dimension: 'ROWS', startIndex: 3, endIndex: 4 });
    assert.strictEqual(st.stats.deletedRows, 1);

    /* dirty row pushed: update request at row 3 with local content + fresh hash */
    const updCall = calls.find((c) => c.url.includes('/values:batchUpdate'));
    assert.ok(updCall, 'values batchUpdate issued');
    const dirtyReq = updCall.body.data.find((d) => d.range.includes('!A3:'));
    assert.ok(dirtyReq, 'update targets the dirty row');
    assert.strictEqual(dirtyReq.values[0][1], 'Dirty D v2', 'local content pushed');
    assert.strictEqual(dirtyReq.values[0][14], 'wa-sheet-sync');
    assert.notStrictEqual(dirtyReq.values[0][13], oldDirtyHash, 'hash rewritten');

    /* stranger adopted: pulled in AND its row rewritten with markers */
    const stranger = db.prepare("SELECT * FROM hub_contacts WHERE phone = '+15551114444'").get();
    assert.ok(stranger, 'stranger pulled as a new contact');
    assert.strictEqual(stranger.email, 's@t.dev');
    const strangerReq = updCall.body.data.find((d) => d.range.includes('!A5:'));
    assert.ok(strangerReq, 'unmanaged row adopted with markers');
    assert.strictEqual(strangerReq.values[0][0], String(stranger.id));
    assert.strictEqual(strangerReq.values[0][14], 'wa-sheet-sync');

    /* local-only row appended with markers */
    const append = calls.find((c) => c.url.includes(':append'));
    assert.ok(append, 'append issued');
    const lassy = append.body.values.find((v) => v[2] === '+15551113333');
    assert.ok(lassy, 'local-only row appended');
    assert.strictEqual(lassy[14], 'wa-sheet-sync');

    /* stats */
    assert.strictEqual(st.stats.pulled, 3, 'clean + dirty + stranger (ghost excluded)');
    assert.strictEqual(st.stats.pulledNew, 1);
    assert.strictEqual(st.stats.pulledRefreshed, 1);
    assert.strictEqual(st.stats.pushedNew, 1);
    assert.strictEqual(st.stats.pushedUpdated, 2, 'dirty update + stranger adoption');
    const after = ssync.connectionStatus(db);
    assert.ok(after.lastSyncAt > 0, 'last sync stamped');
    assert.strictEqual(after.lastSyncStats.pulledSkipped, 1);
  });

  /* ── [4] guards ────────────────────────────────────────────────────── */
  console.log('\n[4] Job guards');
  await checkAsync('missing target and concurrent run are rejected', async () => {
    const db = newDb();
    gsync.writeIntegrationConfig(db, { client_id: 'cid', client_secret: 'csecret', refresh_token: 'RT', access_token: 'AT', token_expires_at: Date.now() + 3600e3, spreadsheet_id: '', spreadsheet_title: '', sheet_title: '' }, 'google-sheets');
    const noTarget = ssync.runSheetsSync(db, { upsertHubContact, logActivity: () => {}, fetchFn: async () => mkRes({}) });
    assert.strictEqual(noTarget.ok, false);
    assert.strictEqual(noTarget.status, 409);
    assert.ok(/spreadsheet/i.test(noTarget.message));
    connectSheet(db);
    const fetchMock = async (url, opts = {}) => {
      const u = String(url);
      if (u.includes('oauth2.googleapis.com/token')) return mkRes({ access_token: 'AT', expires_in: 3600 });
      if (u.startsWith(`https://sheets.googleapis.com/v4/spreadsheets/${SHEET_ID}?`)) return mkRes({ properties: { title: 'My Sheet' }, sheets: [{ properties: { sheetId: 0, title: SHEET_TITLE } }] });
      if (u.includes('/values/') && (opts.method || 'GET') === 'GET') return mkRes({ values: [] });
      return mkRes({});
    };
    const first = ssync.runSheetsSync(db, { upsertHubContact, logActivity: () => {}, fetchFn: fetchMock });
    assert.ok(first.ok);
    const second = ssync.runSheetsSync(db, { upsertHubContact, logActivity: () => {}, fetchFn: fetchMock });
    assert.strictEqual(second.ok, false, 'concurrent run rejected');
    assert.strictEqual(second.status, 409);
    assert.ok(await waitUntil(() => !ssync.jobState().running));
    /* disconnect wipes tokens + target + stamps */
    assert.ok(ssync.disconnect(db).ok);
    const status = ssync.connectionStatus(db);
    assert.strictEqual(status.connected, false);
    assert.strictEqual(status.spreadsheet, null);
    assert.strictEqual(db.prepare('SELECT COUNT(*) c FROM hub_contacts WHERE s_synced_at IS NOT NULL').get().c, 0, 'stamps cleared');
  });

  /* summary */
  console.log(`\n${checks - failures.length}/${checks} checks passed`);
  if (failures.length) {
    console.error('\nFAILED:\n' + failures.map((f) => `  · ${f.name}: ${f.error?.message}`).join('\n'));
    process.exit(1);
  }

})().catch((e) => { console.error('FATAL', e); process.exit(1); });
