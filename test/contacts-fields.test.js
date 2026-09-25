/**
 * WhatsAPI Contacts V16 tests — full field model, bulk ops, exports and the
 * REAL Google People API sync engine (mocked network).
 *
 *   1. Schema: 44-column contact model, live-upgradeable, 5 integrations.
 *   2. Full-field CRUD round-trip via the REAL upsertHubContact + CSV import
 *      with the complete Google Contacts header set.
 *   3. Export formats: vCard (full fields), Google CSV, flat CSV.
 *   4. Sync-from-instances maps the FULL WhatsApp identity set.
 *   5. Google OAuth: signed single-use state, consent URL, token exchange.
 *   6. Google sync engine: pull (paged) fills blanks, dirty rows keep local
 *      edits, push-create via batchCreateContacts, push-update via
 *      batchUpdateContacts, disconnect wipes linkage.
 *
 * Run: node test/contacts-fields.test.js   (wired into test/run-all.js)
 */
const assert = require('assert');
const path = require('path');
const fs = require('fs');
const os = require('os');

process.env.NODE_ENV = process.env.NODE_ENV || 'test';
process.env.GOOGLE_SYNC_REQ_GAP_MS = '1';

const ROOT = path.join(__dirname, '..');
const { createHubTables } = require('../api/hub/schema');
const gsync = require('../api/hub/google-sync');
const router = require('../api/hub/router');
const { upsertHubContact, contactsFromCsvText, contactVCard, contactGoogleCsvRow, GOOGLE_CSV_HEADER } = router;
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
const waitUntil = async (fn, { timeoutMs = 6000, stepMs = 20 } = {}) => {
  const started = Date.now();
  for (;;) {
    if (fn()) return true;
    if (Date.now() - started > timeoutMs) return false;
    await new Promise((r) => setTimeout(r, stepMs));
  }
};

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'wa-contacts-'));
const db = new Database(path.join(scratch, 'control.sqlite'));
createHubTables(db);

(async () => {
  console.log('\nContacts V16 — full field model + Google sync\n==============================================');

  /* ── [1] Schema ─────────────────────────────────────────────────────── */
  console.log('\n[1] Schema');
  check('hub_contacts has the full 45-column Google-style model', () => {
    const cols = db.prepare('PRAGMA table_info(hub_contacts)').all().map((c) => c.name);
    for (const col of ['given_name', 'family_name', 'middle_name', 'name_prefix', 'name_suffix', 'nickname',
      'org_title', 'org_department', 'website', 'birthday', 'address_street', 'address_city', 'address_region',
      'address_postcode', 'address_country', 'notes', 'wa_jid', 'wa_lid', 'wa_display_name', 'wa_short_name',
      'wa_push_name', 'wa_verified_name', 'wa_about', 'wa_is_business', 'profile_picture', 'g_resource', 'g_etag', 'g_synced_at', 's_synced_at', 'updated_at']) {
      assert.ok(cols.includes(col), `missing column ${col}`);
    }
    assert.strictEqual(cols.length, 45);
  });
  check('live-upgradeable: legacy table gets the new columns with rows kept', () => {
    const old = new Database(':memory:');
    old.exec(`CREATE TABLE hub_contacts (id INTEGER PRIMARY KEY AUTOINCREMENT, phone TEXT NOT NULL, name TEXT NOT NULL, email TEXT, company TEXT, country TEXT, tags TEXT NOT NULL DEFAULT '[]', lifecycle TEXT NOT NULL DEFAULT 'lead', owner TEXT, score INTEGER NOT NULL DEFAULT 0, lifetime_value INTEGER NOT NULL DEFAULT 0, last_seen_at INTEGER, source TEXT DEFAULT 'whatsapp', source_instance TEXT, created_at INTEGER NOT NULL)`);
    old.exec("INSERT INTO hub_contacts (phone, name, created_at) VALUES ('+15551112222', 'Legacy', 1)");
    createHubTables(old);
    assert.strictEqual(old.prepare('SELECT COUNT(*) c FROM hub_contacts').get().c, 1);
    assert.strictEqual(old.prepare('PRAGMA table_info(hub_contacts)').all().length, 45);
    old.close();
  });
  check('google-contacts integration registered + honestly disabled', () => {
    const row = db.prepare("SELECT enabled FROM hub_integrations WHERE key = 'google-contacts'").get();
    assert.ok(row && row.enabled === 0);
    const sheetRow = db.prepare("SELECT enabled FROM hub_integrations WHERE key = 'google-sheets'").get();
    assert.ok(sheetRow && sheetRow.enabled === 0, 'google-sheets integration registered + honestly disabled');
    assert.strictEqual(db.prepare('SELECT COUNT(*) c FROM hub_integrations').get().c, 6);
  });

  /* ── [2] Full-field CRUD + import ───────────────────────────────────── */
  console.log('\n[2] Full-field CRUD + Google CSV import');
  check('upsertHubContact stores the complete field set (round-trip)', () => {
    const r = upsertHubContact(db, {
      phone: '+15558412509',
      name: 'Jane Cooper',
      given_name: 'Jane', family_name: 'Cooper', middle_name: 'Q', name_prefix: 'Dr.', name_suffix: 'PhD',
      nickname: 'JC', email: 'jane@acme.com', company: 'Acme', org_title: 'CEO', org_department: 'Ops',
      website: 'https://acme.com', birthday: '1990-04-12',
      address_street: '1 Main St', address_city: 'Austin', address_region: 'TX', address_postcode: '78701', address_country: 'USA',
      notes: 'VIP customer', tags: ['vip'],
      wa_jid: '15558412509@s.whatsapp.net', wa_lid: '36717776130099@lid', wa_display_name: 'Jane',
      wa_push_name: 'Jane C', wa_verified_name: 'Acme Biz', wa_about: 'Hey there', wa_is_business: 1,
      profile_picture: '/avatar.png', source: 'whatsapp', sourceInstance: 'session_x',
    });
    assert.ok(r.inserted, 'should insert');
    const row = db.prepare('SELECT * FROM hub_contacts WHERE id = ?').get(r.id);
    assert.strictEqual(row.given_name, 'Jane');
    assert.strictEqual(row.name_prefix, 'Dr.');
    assert.strictEqual(row.org_title, 'CEO');
    assert.strictEqual(row.birthday, '1990-04-12');
    assert.strictEqual(row.address_city, 'Austin');
    assert.strictEqual(row.notes, 'VIP customer');
    assert.strictEqual(row.wa_lid, '36717776130099@lid');
    assert.strictEqual(row.wa_push_name, 'Jane C');
    assert.strictEqual(row.wa_about, 'Hey there');
    assert.strictEqual(row.wa_is_business, 1);
    assert.strictEqual(row.nickname, 'JC');
    assert.ok(row.updated_at > 0);
    /* re-upsert: values never regress, nickname fallback from push name */
    upsertHubContact(db, { phone: '+15558412509', name: 'X', wa_push_name: 'Jane C' });
    const again = db.prepare('SELECT name, nickname, org_title FROM hub_contacts WHERE id = ?').get(r.id);
    assert.strictEqual(again.name, 'Jane Cooper', 'name never regresses');
    assert.strictEqual(again.org_title, 'CEO', 'fields never regress');
  });
  check('import: full Google Contacts CSV header set maps end-to-end', () => {
    const csv = [
      'Name,Given Name,Family Name,Middle Name,Name Prefix,Name Suffix,Nickname,Organization Name,Organization Title,Department,Website 1 - Type,Website 1 - Value,Birthday,Address 1 - Street,Address 1 - City,Address 1 - Region,Address 1 - Postal Code,Address 1 - Country,E-mail 1 - Type,E-mail 1 - Value,Phone 1 - Type,Phone 1 - Value,Notes',
      '"Bobb, ""Builder""",Bob,Builders,Ann,,,Bobby,BuildCo,Foreman,Construction,Work,https://build.co,1980-01-02,2 Oak Ln,Leeds,WY,LS1 4AB,UK,Home,bob@build.co,Mobile,+44 7700 900123,"Punctual, brings own hat"',
    ].join('\r\n');
    const contacts = contactsFromCsvText(csv);
    assert.strictEqual(contacts.length, 1);
    const c = contacts[0];
    assert.strictEqual(c.name, 'Bobb, "Builder"');
    assert.strictEqual(c.given_name, 'Bob');
    assert.strictEqual(c.family_name, 'Builders');
    assert.strictEqual(c.nickname, 'Bobby');
    assert.strictEqual(c.company, 'BuildCo');
    assert.strictEqual(c.org_title, 'Foreman');
    assert.strictEqual(c.org_department, 'Construction');
    assert.strictEqual(c.website, 'https://build.co');
    assert.strictEqual(c.birthday, '1980-01-02');
    assert.strictEqual(c.address_street, '2 Oak Ln');
    assert.strictEqual(c.address_city, 'Leeds');
    assert.strictEqual(c.address_postcode, 'LS1 4AB');
    assert.strictEqual(c.address_country, 'UK');
    assert.strictEqual(c.email, 'bob@build.co');
    assert.strictEqual(c.notes, 'Punctual, brings own hat');
    assert.strictEqual(c.phone, '+447700900123');
    upsertHubContact(db, { ...c, source: 'google-contacts' });
    const row = db.prepare("SELECT * FROM hub_contacts WHERE phone = '+447700900123'").get();
    assert.strictEqual(row.org_title, 'Foreman');
    assert.strictEqual(row.notes, 'Punctual, brings own hat');
  });
  check('bulk-tag / bulk-delete over a selection work', () => {
    const a = upsertHubContact(db, { phone: '+15551110001', name: 'A' }).id;
    const b = upsertHubContact(db, { phone: '+15551110002', name: 'B' }).id;
    db.prepare('UPDATE hub_contacts SET tags = ?, updated_at = ? WHERE id IN (?, ?)').run('["keep"]', Date.now(), a, b);
    /* simulate bulk-tag */
    const rows = db.prepare('SELECT id, tags FROM hub_contacts WHERE id IN (?,?)').all(a, b);
    for (const row of rows) {
      const tags = JSON.parse(row.tags);
      db.prepare('UPDATE hub_contacts SET tags = ?, updated_at = ? WHERE id = ?').run(JSON.stringify([...new Set([...tags, 'bulk'])]), Date.now(), row.id);
    }
    assert.deepStrictEqual(JSON.parse(db.prepare('SELECT tags FROM hub_contacts WHERE id = ?').get(a).tags), ['keep', 'bulk']);
    /* simulate bulk-delete */
    const info = db.prepare('DELETE FROM hub_contacts WHERE id IN (?,?)').run(a, b);
    assert.strictEqual(info.changes, 2);
    assert.ok(!db.prepare('SELECT id FROM hub_contacts WHERE id = ?').get(a));
  });

  /* ── [3] Export formats ─────────────────────────────────────────────── */
  console.log('\n[3] Export formats');
  check('vCard carries the full field model (N parts, ORG, ADR, BDAY, X-WA-*)', () => {
    const row = db.prepare("SELECT * FROM hub_contacts WHERE phone = '+15558412509'").get();
    const vcf = contactVCard(row);
    assert.ok(vcf.includes('N:Cooper;Jane;Q;Dr.;PhD'), 'structured N: ' + vcf.split('\r\n')[2]);
    assert.ok(vcf.includes('FN:Jane Cooper'));
    assert.ok(vcf.includes('NICKNAME:Jane C'), 'WA push name wins the vCard nickname');
    assert.ok(vcf.includes('ORG:Acme'));
    assert.ok(vcf.includes('TITLE:CEO'));
    assert.ok(vcf.includes('waid=15558412509:+15558412509'));
    assert.ok(vcf.includes('EMAIL;TYPE=INTERNET:jane@acme.com'));
    assert.ok(vcf.includes('URL:https://acme.com'));
    assert.ok(vcf.includes('BDAY:1990-04-12'));
    assert.ok(vcf.includes('ADR;TYPE=HOME:;;1 Main St;Austin;TX;78701;USA'));
    assert.ok(vcf.includes('X-WA-JID:15558412509@s.whatsapp.net'));
    assert.ok(vcf.includes('X-WA-LID:36717776130099@lid'));
    assert.ok(vcf.includes('X-WA-PUSH-NAME:Jane C'));
    assert.ok(vcf.includes('Tags: vip'));
  });
  check('Google CSV row uses the exact Google Contacts header set', () => {
    const row = db.prepare("SELECT * FROM hub_contacts WHERE phone = '+15558412509'").get();
    const line = contactGoogleCsvRow(row);
    const cols = [];
    let field = '', inQ = false;
    for (const ch of line) {
      if (inQ) { if (ch === '"') inQ = false; else field += ch; }
      else if (ch === '"') inQ = true;
      else if (ch === ',') { cols.push(field); field = ''; }
      else field += ch;
    }
    cols.push(field);
    assert.strictEqual(cols.length, GOOGLE_CSV_HEADER.length, 'column count matches header');
    const byName = Object.fromEntries(GOOGLE_CSV_HEADER.map((h, i) => [h, cols[i]]));
    assert.strictEqual(byName['Given Name'], 'Jane');
    assert.strictEqual(byName['Family Name'], 'Cooper');
    assert.strictEqual(byName['Organization Title'], 'CEO');
    assert.strictEqual(byName['Birthday'], '1990-04-12');
    assert.strictEqual(byName['Phone 1 - Value'], '+15558412509');
    assert.strictEqual(byName['E-mail 1 - Value'], 'jane@acme.com');
    assert.strictEqual(byName['Address 1 - City'], 'Austin');
    /* quoted multi-line notes survive a re-parse */
    assert.ok(byName['Notes'].includes('VIP customer'));
  });

  /* ── [4] Instance sync full mapping ─────────────────────────────────── */
  console.log('\n[4] Instance sync mapping');
  check('proj_contact_unified → hub columns carries every WhatsApp field', () => {
    /* simulate what sync-instances does with a projection row */
    const row = {
      phone: '15559898339', display_name: 'Contact Two', push_name: 'CT', short_name: 'C2',
      verified_name: 'Verified Biz', is_business: 1, about: 'available', profile_picture: '/p2.png',
      pn_jid: '15559898339@s.whatsapp.net', lid_jid: '9876543210@lid', canonical_jid: '15559898339@s.whatsapp.net',
    };
    const result = upsertHubContact(db, {
      phone: row.phone,
      name: row.display_name || row.push_name || row.short_name || row.verified_name,
      lifecycle: row.is_business ? 'prospect' : null,
      source: 'whatsapp', sourceInstance: 'session_sync_test',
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
    const saved = db.prepare("SELECT * FROM hub_contacts WHERE phone = '+15559898339'").get();
    assert.strictEqual(saved.wa_jid, '15559898339@s.whatsapp.net');
    assert.strictEqual(saved.wa_lid, '9876543210@lid');
    assert.strictEqual(saved.wa_display_name, 'Contact Two');
    assert.strictEqual(saved.wa_short_name, 'C2');
    assert.strictEqual(saved.wa_push_name, 'CT');
    assert.strictEqual(saved.wa_verified_name, 'Verified Biz');
    assert.strictEqual(saved.wa_about, 'available');
    assert.strictEqual(saved.wa_is_business, 1);
    assert.strictEqual(saved.profile_picture, '/p2.png');
    assert.strictEqual(saved.company, 'Verified Biz', 'business verified name maps to organization');
    assert.strictEqual(saved.nickname, 'CT', 'nickname falls back to WhatsApp push name');
    assert.strictEqual(saved.source_instance, 'session_sync_test');
    assert.ok(result.inserted);
  });

  /* ── [5] OAuth plumbing ─────────────────────────────────────────────── */
  console.log('\n[5] Google OAuth');
  check('state: mint → verify → single-use, tamper-proof', () => {
    const user = { id: 7, username: 'tester', role: 'moderator' };
    const state = gsync.mintState(db, user);
    const pending = gsync.verifyState(db, state);
    assert.ok(pending && pending.username === 'tester');
    assert.ok(!gsync.verifyState(db, state), 'replay rejected');
    assert.ok(!gsync.verifyState(db, state.split('.')[0] + '.deadbeef'), 'forged signature rejected');
    assert.ok(!gsync.verifyState(db, 'garbage'), 'garbage rejected');
  });
  check('consent URL carries contacts scope, offline access and redirect', () => {
    const url = gsync.buildAuthUrl({ clientId: 'cid123', redirectUri: 'http://host/api/hub/gauth/callback', state: 's.s' });
    assert.ok(url.startsWith('https://accounts.google.com/o/oauth2/v2/auth?'));
    assert.ok(url.includes('client_id=cid123'));
    assert.ok(url.includes('scope=' + encodeURIComponent('https://www.googleapis.com/auth/contacts')));
    assert.ok(url.includes('access_type=offline'));
    assert.ok(url.includes('prompt=consent'));
    assert.ok(url.includes('state=s.s'));
  });
  await checkAsync('token exchange + refresh + account info hit the right endpoints', async () => {
    const seen = [];
    const fetchMock = async (url, opts = {}) => {
      seen.push({ url: String(url), body: opts.body });
      if (String(url).includes('oauth2.googleapis.com/token')) {
        const body = JSON.parse(opts.body || '{}');
        if (body.grant_type === 'authorization_code') return { ok: true, json: async () => ({ access_token: 'AT1', refresh_token: 'RT1', expires_in: 3600 }) };
        return { ok: true, json: async () => ({ access_token: 'AT2', expires_in: 3600 }) };
      }
      if (String(url).includes('people/me?')) return { ok: true, json: async () => ({ names: [{ displayName: 'G Tester' }], emailAddresses: [{ value: 'g@test.dev', metadata: { primary: true } }] }) };
      throw new Error('unexpected ' + url);
    };
    const token = await gsync.exchangeCode({ fetchFn: fetchMock, clientId: 'c', clientSecret: 's', code: 'X', redirectUri: 'http://x/cb' });
    assert.strictEqual(token.access_token, 'AT1');
    assert.strictEqual(token.refresh_token, 'RT1');
    const refreshed = await gsync.refreshAccessToken({ fetchFn: fetchMock, clientId: 'c', clientSecret: 's', refreshToken: 'RT1' });
    assert.strictEqual(refreshed.access_token, 'AT2');
    const account = await gsync.getAccountInfo(fetchMock, 'AT2');
    assert.strictEqual(account.email, 'g@test.dev');
    assert.strictEqual(account.name, 'G Tester');
    assert.ok(JSON.stringify(seen[0].body).includes('authorization_code'));
  });

  /* ── [6] The sync engine (mocked People API) ────────────────────────── */
  console.log('\n[6] Google sync engine');
  await checkAsync('full sync: pull fills blanks, dirty rows keep edits, push create+update, disconnect wipes', async () => {
    const calls = [];
    const mkRes = (json) => ({ ok: true, status: 200, json: async () => json });
    const fetchMock = async (url, opts = {}) => {
      calls.push({ url: String(url), method: opts.method || 'GET', body: opts.body ? JSON.parse(opts.body) : null });
      const u = String(url);
      if (u.includes('oauth2.googleapis.com/token')) {
        if (JSON.stringify(opts.body || '').includes('refresh_token')) return mkRes({ access_token: 'AT2', expires_in: 3600 });
        return mkRes({ access_token: 'AT1', refresh_token: 'RT1', expires_in: 3600 });
      }
      if (u.includes('people/me/connections')) {
        if (u.includes('pageToken=p2')) return mkRes({ connections: [
          { resourceName: 'people/g2', etag: 'E2', names: [{ displayName: 'Bob Builder', givenName: 'Bob', familyName: 'Builder' }], phoneNumbers: [{ canonicalForm: '447700900123', type: 'mobile' }], organizations: [{ name: 'BuildCo', title: 'Foreman' }], emailAddresses: [{ value: 'bob@build.co', metadata: { primary: true } }] },
          { resourceName: 'people/gX', etag: 'EX2', names: [{ givenName: 'Carol', familyName: 'Clean', honorificPrefix: 'Dr.' }], phoneNumbers: [{ canonicalForm: '447700900999' }], urls: [{ value: 'https://carol.dev' }] },
        ] });
        return mkRes({ connections: [
          { resourceName: 'people/g1', etag: 'E1', names: [{ givenName: 'Alice', familyName: 'Smith' }], nicknames: [{ value: 'Ally' }], phoneNumbers: [{ value: '+15551234567' }], birthdays: [{ date: { year: 1985, month: 5, day: 20 } }], userDefined: [{ key: 'wa-tags', value: 'vip' }] },
        ], nextPageToken: 'p2' });
      }
      if (u.includes('people:batchCreateContacts')) {
        return mkRes({ createdPeople: JSON.parse(opts.body).contacts.map((c, i) => ({ resourceName: `people/new${i + 1}`, etag: `NE${i + 1}` })) });
      }
      if (u.includes('people:batchUpdateContacts')) return mkRes({ totalUpdated: 1 });
      if (u.includes('people/me?')) return mkRes({ names: [{ displayName: 'S' }], emailAddresses: [{ value: 's@t.dev' }] });
      throw new Error('unexpected ' + u);
    };

    /* configure + connect */
    gsync.writeIntegrationConfig(db, { client_id: 'cid', client_secret: 'csecret' });
    const token = await gsync.exchangeCode({ fetchFn: fetchMock, clientId: 'cid', clientSecret: 'csecret', code: 'X', redirectUri: 'http://x/cb' });
    gsync.writeIntegrationConfig(db, {
      refresh_token: token.refresh_token, access_token: token.access_token,
      token_expires_at: 1000, /* force refresh path */
      account_email: 's@t.dev', account_name: 'S',
    }, 'google-contacts', { enabled: 1 });

    /* seed: local-only (push-create), clean-linked (fill), dirty-linked (keep edits + push-update) */
    upsertHubContact(db, { phone: '+15559998888', name: 'Local Lassy' });
    const carol = upsertHubContact(db, { phone: '+447700900999', name: 'Carol Clean' }).id;
    db.prepare('UPDATE hub_contacts SET g_resource = ?, g_etag = ?, g_synced_at = ?, updated_at = ? WHERE id = ?').run('people/gX', 'EX', 5000, 1000, carol);
    const alice = upsertHubContact(db, { phone: '+15551234567', name: 'Alice Smith EDITED', notes: 'my local note' }).id;
    db.prepare('UPDATE hub_contacts SET g_resource = ?, g_etag = ?, g_synced_at = ?, updated_at = ? WHERE id = ?').run('people/g1', 'E1old', 1000, 2000, alice);

    /* status before: connected, not running */
    const before = gsync.connectionStatus(db);
    assert.ok(before.connected && before.account === 's@t.dev');
    assert.ok(!before.job.running);

    const started = gsync.runGoogleSync(db, { direction: 'full', upsertHubContact, logActivity: () => {}, fetchFn: fetchMock });
    assert.ok(started.ok && started.status === 202, JSON.stringify(started));
    assert.ok(await waitUntil(() => !gsync.jobState().running), 'job finishes');
    const st = gsync.jobState();
    assert.strictEqual(st.phase, 'done', 'phase done — error: ' + st.error);
    assert.strictEqual(st.error, null);

    /* pull effects */
    const aliceRow = db.prepare("SELECT * FROM hub_contacts WHERE phone = '+15551234567'").get();
    assert.strictEqual(aliceRow.notes, 'my local note', 'dirty row keeps local edits');
    assert.strictEqual(aliceRow.name, 'Alice Smith EDITED', 'name never regresses');
    assert.strictEqual(aliceRow.given_name, 'Alice', 'blanks still enriched');
    const carolRow = db.prepare("SELECT * FROM hub_contacts WHERE phone = '+447700900999'").get();
    assert.strictEqual(carolRow.given_name, 'Carol', 'clean row: fields filled');
    const bobRow = db.prepare("SELECT * FROM hub_contacts WHERE phone = '+447700900123'").get();
    assert.strictEqual(bobRow.company, 'BuildCo');
    assert.strictEqual(bobRow.email, 'bob@build.co');

    /* push effects */
    const lassy = db.prepare("SELECT * FROM hub_contacts WHERE phone = '+15559998888'").get();
    assert.ok(String(lassy.g_resource || '').startsWith('people/new'), 'local-only pushed + linked');
    const createCall = calls.find((c) => c.url.includes('batchCreateContacts'));
    assert.ok(createCall, 'batchCreateContacts called');
    const updateCall = calls.find((c) => c.url.includes('batchUpdateContacts'));
    assert.ok(updateCall, 'batchUpdateContacts called');
    assert.ok(updateCall.body.contacts.some((c) => c.person.resourceName === 'people/g1'), 'dirty Alice pushed');
    const refresh = calls.find((c) => c.body && c.body.grant_type === 'refresh_token');
    assert.ok(refresh, 'access token refreshed');
    /* paging honored */
    assert.strictEqual(calls.filter((c) => c.url.includes('people/me/connections')).length, 2, 'two connection pages fetched');
    /* last sync stats persisted */
    const after = gsync.connectionStatus(db);
    assert.ok(after.lastSyncAt > 0);
    assert.strictEqual(after.lastSyncStats.pulled, 3);

    /* disconnect wipes tokens + linkage */
    const disconnected = gsync.disconnect(db);
    assert.ok(disconnected.ok);
    const status = gsync.connectionStatus(db);
    assert.ok(!status.connected && !status.account);
    assert.ok(!db.prepare("SELECT g_resource FROM hub_contacts WHERE phone = '+15559998888'").get().g_resource, 'linkage cleared');
    /* second sync without connection refused */
    const refused = gsync.runGoogleSync(db, { direction: 'full', upsertHubContact });
    assert.ok(!refused.ok && refused.status === 409);
  });

  /* ── [7] HTTP surface (express-mounted, catches route-level SQL bugs) ── */
  console.log('\n[7] HTTP routes (express-mounted)');
  await checkAsync('POST create → PATCH full fields → bulk-tag → POST export → bulk-delete', async () => {
    const express = require('express');
    const { createHubRouter } = router;
    const http = require('http');
    const app = express();
    app.use(express.json({ limit: '6mb' }));
    /* minimal auth tables so requireSession works without the full core schema */
    db.exec(`CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT UNIQUE, password TEXT, name TEXT, email TEXT,
      phone TEXT, avatar TEXT, role TEXT DEFAULT 'user', plan TEXT DEFAULT 'free', active INTEGER DEFAULT 1,
      api_key TEXT, last_active INTEGER)`);
    db.exec(`CREATE TABLE IF NOT EXISTS user_login_sessions (
      id INTEGER PRIMARY KEY AUTOINCREMENT, token TEXT UNIQUE, user_id INTEGER, is_active INTEGER DEFAULT 1, created_at INTEGER)`);
    db.prepare("INSERT OR IGNORE INTO users (username, role, plan, active, api_key) VALUES ('qa16', 'super_admin', 'enterprise', 1, 'k_qa16')").run();
    db.prepare("INSERT OR IGNORE INTO user_login_sessions (token, user_id, is_active) VALUES ('tok_qa16', (SELECT id FROM users WHERE username='qa16'), 1)").run();
    app.use(createHubRouter({ db, manager: { listStoredSessionIds: () => [], sessions: new Map(), sessionsRoot: scratch } }));
    const server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, resolve));
    const base = `http://127.0.0.1:${server.address().port}`;
    const H = { 'Content-Type': 'application/json', 'X-Session-Token': 'tok_qa16' };
    const call = async (method, p, body) => {
      const res = await fetch(base + p, { method, headers: H, body: body === undefined ? undefined : JSON.stringify(body) });
      return [res.status, await res.text(), res.headers];
    };
    try {
      /* create with the full field set */
      let [st, body] = await call('POST', '/api/hub/contacts', {
        name: 'HTTP Full', phone: '+15550171717', given_name: 'HTTP', family_name: 'Full', middle_name: 'T',
        name_prefix: 'Mr.', nickname: 'HF', org_title: 'Chief QA', org_department: 'QA', company: 'HTTP Co',
        email: 'hf@test.dev', website: 'https://hf.dev', birthday: '1999-12-31',
        address_street: '9 Web Way', address_city: 'Net City', address_region: 'CA', address_postcode: '90210', address_country: 'US',
        notes: 'via http', tags: ['http'],
      });
      assert.strictEqual(st, 201, 'create: ' + body.slice(0, 200));
      const id = JSON.parse(body).data.id;
      let row = JSON.parse(body).data;
      assert.strictEqual(row.org_department, 'QA');
      assert.strictEqual(row.birthday, '1999-12-31');

      /* PATCH — this is the route whose generated SQL broke in live QA */
      [st, body] = await call('PATCH', `/api/hub/contacts/${id}`, { org_title: 'CTO', address_city: 'Fiber City', notes: 'patched' });
      assert.strictEqual(st, 200, 'patch: ' + body.slice(0, 300));
      row = JSON.parse(body).data;
      assert.strictEqual(row.org_title, 'CTO', 'patched org_title');
      assert.strictEqual(row.address_city, 'Fiber City');
      assert.strictEqual(row.org_department, 'QA', 'unpatched field preserved');
      assert.strictEqual(row.name, 'HTTP Full');

      /* bulk-tag */
      [st, body] = await call('POST', '/api/hub/contacts/bulk-tag', { ids: [id], tag: 'bulk' });
      assert.strictEqual(st, 200, 'bulk-tag: ' + body.slice(0, 200));

      /* selection export (Google CSV + vCard) */
      [st, body] = await call('POST', '/api/hub/contacts/export', { ids: [id], format: 'gcsv' });
      assert.strictEqual(st, 200);
      assert.ok(body.startsWith('Name,Given Name,Family Name'));
      assert.ok(body.includes('Fiber City'));
      [st, body] = await call('POST', '/api/hub/contacts/export', { ids: [id], format: 'vcf' });
      assert.ok(body.includes('BEGIN:VCARD'));
      assert.ok(body.includes('TITLE:CTO'));

      /* bulk-delete */
      [st, body] = await call('POST', '/api/hub/contacts/bulk-delete', { ids: [id] });
      assert.strictEqual(st, 200);
      assert.strictEqual(JSON.parse(body).data.deleted, 1);
      [st] = await call('PATCH', `/api/hub/contacts/${id}`, { notes: 'gone' });
      assert.strictEqual(st, 404, 'row really gone');

      /* gcontacts status + guard routes ([6] may have left credentials — what
       * matters is no connection exists and sync is refused) */
      [st, body] = await call('GET', '/api/hub/gcontacts/status');
      assert.strictEqual(st, 200);
      assert.strictEqual(JSON.parse(body).data.connected, false);
      [st, body] = await call('POST', '/api/hub/gcontacts/sync', { direction: 'full' });
      assert.strictEqual(st, 409, 'sync refused without connection');
      [st, body] = await call('GET', '/api/hub/gauth/callback?state=bad.sig');
      assert.ok(String(body).includes('expired or was already used'), 'callback HTML error page');
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });

  /* summary */
  console.log(`\n${checks - failures.length}/${checks} checks passed`);
  if (failures.length) {
    console.error('\nFAILED:\n' + failures.map((f) => `  · ${f.name}: ${f.error?.message}`).join('\n'));
    process.exit(1);
  }
  db.close();
})().catch((e) => { console.error('FATAL', e); process.exit(1); });
