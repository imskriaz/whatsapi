/**
 * Google sync V17 tests — the WP-plugin-Apps-Script patterns.
 *
 *   1. Markers: every pushed Person carries source=wa-sync + contact_id +
 *      contact_hash; the hash is stable and changes with content.
 *   2. Hash skip: a managed Google contact whose local row hashes the same
 *      is pulled with ZERO DB writes (pulledSkipped).
 *   3. Cleanup deletes: a managed Google contact whose local row was deleted
 *      here is removed on Google via batchDeleteContacts.
 *   4. RECREATE_ON_UPDATE: a deterministic batchUpdateContacts failure
 *      (412 etag) falls back to delete + re-create and relinks.
 *   5. Retry: a transient 500 on a batch call retries and succeeds.
 *
 * Run: node test/google-sync-v2.test.js   (wired into test/run-all.js)
 */
const assert = require('assert');
const path = require('path');
const fs = require('fs');
const os = require('os');

process.env.NODE_ENV = process.env.NODE_ENV || 'test';
process.env.GOOGLE_SYNC_REQ_GAP_MS = '1';

const { createHubTables } = require('../api/hub/schema');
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

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'wa-gsync2-'));
const db = new Database(path.join(scratch, 'control.sqlite'));
createHubTables(db);

/* connect a fake Google account */
async function connectAccount(fetchMock) {
  gsync.writeIntegrationConfig(db, { client_id: 'cid', client_secret: 'csecret' });
  const token = await gsync.exchangeCode({ fetchFn: fetchMock, clientId: 'cid', clientSecret: 'csecret', code: 'X', redirectUri: 'http://x/cb' });
  gsync.writeIntegrationConfig(db, {
    refresh_token: token.refresh_token, access_token: token.access_token,
    token_expires_at: Date.now() + 3600 * 1000,
    account_email: 's@t.dev', account_name: 'S',
  }, 'google-contacts', { enabled: 1 });
}

function markerOf(person) {
  return gsync.readPersonMarkers(person);
}

(async () => {
  console.log('\nGoogle sync V17 — WP-script patterns\n=====================================');

  /* ── [1] markers + hash ────────────────────────────────────────────── */
  console.log('\n[1] Markers + content hash');
  check('personFromRow carries source/contact_id/contact_hash', () => {
    const row = { id: 7, phone: '+15551112222', name: 'Jane', given_name: 'Jane', family_name: 'Cooper' };
    const person = gsync.personFromRow(row);
    const ud = {};
    for (const entry of person.userDefined || []) ud[entry.key] = entry.value;
    assert.strictEqual(ud.source, 'wa-sync');
    assert.strictEqual(ud.contact_id, '7');
    assert.ok(ud.contact_hash && ud.contact_hash.length > 20, 'hash present');
    assert.ok(!gsync.personFromRow(row, { markers: false }).userDefined, 'markers excluded from hash input');
  });
  check('hash is stable and content-sensitive', () => {
    const base = { id: 7, phone: '+15551112222', given_name: 'Jane' };
    const a = gsync.computeRowHash(base);
    assert.strictEqual(a, gsync.computeRowHash({ ...base }));
    assert.notStrictEqual(a, gsync.computeRowHash({ ...base, given_name: 'Janet' }));
    assert.notStrictEqual(a, gsync.computeRowHash({ ...base, id: 8 }), 'identity is part of the hash');
  });
  check('readPersonMarkers reads them back', () => {
    const person = { userDefined: [
      { key: 'source', value: 'wa-sync' },
      { key: 'contact_id', value: '42' },
      { key: 'contact_hash', value: 'H' },
      { key: 'wa-tags', value: 'vip' },
    ] };
    const m = markerOf(person);
    assert.deepStrictEqual(m, { contactId: '42', hash: 'H', source: 'wa-sync' });
    assert.deepStrictEqual(markerOf({}), { contactId: null, hash: null, source: null });
  });

  /* ── [2..5] the sync job with a scripted Google ───────────────────── */
  console.log('\n[2-5] Sync job (scripted People API)');
  await checkAsync('hash-skip + cleanup deletes + recreate fallback + retry', async () => {
    const calls = [];
    const state = { updateFailures: 0 };
    const mkRes = (json) => ({ ok: true, status: 200, json: async () => json });
    const mkErr = (status) => ({ ok: false, status, json: async () => ({ error: { message: 'boom ' + status } }) });

    /* local rows: managed-clean (skip), managed-dirty (recreate), local-only (push-create) */
    const clean = upsertHubContact(db, { phone: '+15551110000', name: 'Clean C', given_name: 'Clean' }).id;
    const dirty = upsertHubContact(db, { phone: '+15551112222', name: 'Dirty D', given_name: 'Dirty' }).id;
    upsertHubContact(db, { phone: '+15551113333', name: 'Local Lassy' });
    const cleanRow = db.prepare('SELECT * FROM hub_contacts WHERE id = ?').get(clean);
    const dirtyRow = db.prepare('SELECT * FROM hub_contacts WHERE id = ?').get(dirty);
    /* link both managed rows + mark them synced so they are "managed + present";
     * clean has no edits since the last sync (updated_at < g_synced_at) */
    db.prepare('UPDATE hub_contacts SET g_resource = ?, g_etag = ?, g_synced_at = ?, updated_at = ? WHERE id = ?').run('people/clean', 'EC', 5000, 4000, clean);
    db.prepare('UPDATE hub_contacts SET g_resource = ?, g_etag = ?, g_synced_at = ?, updated_at = ? WHERE id = ?').run('people/dirty', 'ED', 5000, 9000, dirty);
    const cleanHash = gsync.computeRowHash(cleanRow);
    const dirtyHash = gsync.computeRowHash(dirtyRow);

    /* a managed Google contact whose local row is GONE (id 999) */
    const ghostHash = gsync.computeRowHash({ id: 999, phone: '+15551119999', name: 'Ghost' });

    const fetchMock = async (url, opts = {}) => {
      const u = String(url);
      calls.push({ url: u, method: opts.method || 'GET', body: opts.body ? JSON.parse(opts.body) : null });
      if (u.includes('oauth2.googleapis.com/token')) {
        if (JSON.stringify(opts.body || '').includes('refresh_token')) return mkRes({ access_token: 'AT2', expires_in: 3600 });
        return mkRes({ access_token: 'AT1', refresh_token: 'RT1', expires_in: 3600 });
      }
      if (u.includes('people/me/connections')) {
        return mkRes({ connections: [
          /* managed + unchanged → hash skip */
          { resourceName: 'people/clean', etag: 'EC1', names: [{ givenName: 'Clean' }], phoneNumbers: [{ canonicalForm: '15551110000' }],
            userDefined: [{ key: 'source', value: 'wa-sync' }, { key: 'contact_id', value: String(clean) }, { key: 'contact_hash', value: cleanHash }] },
          /* managed + locally edited → hash mismatch → upsert (stays dirty → push-update → 412 → recreate) */
          { resourceName: 'people/dirty', etag: 'ED1', names: [{ givenName: 'Dirty' }], phoneNumbers: [{ canonicalForm: '15551112222' }],
            userDefined: [{ key: 'source', value: 'wa-sync' }, { key: 'contact_id', value: String(dirty) }, { key: 'contact_hash', value: dirtyHash }] },
          /* managed but local row deleted → cleanup delete on Google */
          { resourceName: 'people/ghost', etag: 'EG', names: [{ displayName: 'Ghost' }], phoneNumbers: [{ canonicalForm: '15551119999' }],
            userDefined: [{ key: 'source', value: 'wa-sync' }, { key: 'contact_id', value: '999' }, { key: 'contact_hash', value: ghostHash }] },
          /* unmanaged stranger → normal pull */
          { resourceName: 'people/stranger', etag: 'ES', names: [{ displayName: 'Stranger S' }], phoneNumbers: [{ canonicalForm: '15551114444' }] },
        ] });
      }
      if (u.includes('people:batchDeleteContacts')) return mkRes({});
      if (u.includes('people:batchCreateContacts')) {
        return mkRes({ createdPeople: (JSON.parse(opts.body).contacts || []).map((c, i) => ({ resourceName: `people/new${i + 1}`, etag: `N${i + 1}` })) });
      }
      if (u.includes('people:batchUpdateContacts')) {
        state.updateFailures += 1;
        if (state.updateFailures === 1) return mkErr(412); /* deterministic conflict → recreate */
        return mkRes({ totalUpdated: 1 });
      }
      if (u.includes('people/me?')) return mkRes({ names: [{ displayName: 'S' }], emailAddresses: [{ value: 's@t.dev' }] });
      throw new Error('unexpected ' + u);
    };
    await connectAccount(fetchMock);

    const started = gsync.runGoogleSync(db, { direction: 'full', upsertHubContact, logActivity: () => {}, fetchFn: fetchMock });
    assert.ok(started.ok && started.status === 202, JSON.stringify(started));
    assert.ok(await waitUntil(() => !gsync.jobState().running), 'job finishes');
    const st = gsync.jobState();
    assert.strictEqual(st.phase, 'done', 'phase done — ' + st.error);
    assert.strictEqual(st.error, null);

    /* hash-skip: clean row untouched (same updated stamp), counted */
    const cleanAfter = db.prepare('SELECT * FROM hub_contacts WHERE id = ?').get(clean);
    assert.strictEqual(cleanAfter.given_name, 'Clean');
    assert.strictEqual(st.stats.pulledSkipped, 1, 'one unchanged row skipped');
    assert.ok(cleanAfter.g_synced_at > 5000, 'sync stamp refreshed on the skipped row');

    /* cleanup: ghost removed on Google */
    const delCall = calls.find((c) => c.url.includes('people:batchDeleteContacts') && c.body.resourceNames.includes('people/ghost'));
    assert.ok(delCall, 'batchDeleteContacts removed the ghost');
    assert.strictEqual(st.stats.deletedOnGoogle, 1);

    /* recreate: dirty row's update failed with 412 → deleted + recreated + relinked */
    const relinked = db.prepare('SELECT * FROM hub_contacts WHERE id = ?').get(dirty);
    assert.ok(String(relinked.g_resource || '').startsWith('people/new'), 'relinked to the recreated resource: ' + relinked.g_resource);
    assert.strictEqual(st.stats.recreated, 1, 'recreated counter');

    /* push-create for the local-only row carries markers */
    const createCall = calls.find((c) => c.url.includes('people:batchCreateContacts') && (c.body.contacts || []).some((x) => x.person.phoneNumbers?.[0]?.canonicalForm === '15551113333'));
    assert.ok(createCall, 'local-only row pushed');
    const pushed = createCall.body.contacts.find((x) => x.person.phoneNumbers?.[0]?.canonicalForm === '15551113333').person;
    const pushedUd = {};
    for (const entry of pushed.userDefined || []) pushedUd[entry.key] = entry.value;
    assert.strictEqual(pushedUd.source, 'wa-sync');
    assert.strictEqual(pushedUd.contact_id, String(db.prepare("SELECT id FROM hub_contacts WHERE phone = '+15551113333'").get().id));
    assert.ok(pushedUd.contact_hash);

    /* stranger pulled normally */
    assert.ok(db.prepare("SELECT id FROM hub_contacts WHERE phone = '+15551114444'").get());

    /* final stats persisted (ghost is deleted, not pulled) */
    const after = gsync.connectionStatus(db);
    assert.strictEqual(after.lastSyncStats.pulled, 3, 'clean + dirty + stranger pulled, ghost deleted');
    assert.strictEqual(after.lastSyncStats.pulledSkipped, 1);
    assert.strictEqual(after.lastSyncStats.deletedOnGoogle, 1);
    assert.strictEqual(after.lastSyncStats.recreated, 1);

    /* second sync: nothing changed → update succeeds first try (retry counter reset) */
    calls.length = 0;
    const second = gsync.runGoogleSync(db, { direction: 'push', upsertHubContact, logActivity: () => {}, fetchFn: fetchMock });
    assert.ok(second.ok);
    assert.ok(await waitUntil(() => !gsync.jobState().running));
    assert.strictEqual(gsync.jobState().phase, 'done');
  });

  /* ── [3b] retry behavior ──────────────────────────────────────────── */
  console.log('\n[6] Retry with backoff');
  await checkAsync('transient 500 retries and succeeds', async () => {
    let attempts = 0;
    const fetchMock = async (url, opts = {}) => {
      const u = String(url);
      if (u.includes('oauth2.googleapis.com/token')) return { ok: true, status: 200, json: async () => ({ access_token: 'AT', refresh_token: 'RT', expires_in: 3600 }) };
      if (u.includes('people:batchDeleteContacts')) {
        attempts += 1;
        if (attempts < 2) return { ok: false, status: 500, json: async () => ({ error: { message: 'transient' } }) };
        return { ok: true, status: 200, json: async () => ({}) };
      }
      throw new Error('unexpected ' + u);
    };
    await gsync.gfetchRetry(fetchMock, 'https://people.googleapis.com/v1/people:batchDeleteContacts', { method: 'POST', token: 'AT', body: { resourceNames: ['people/x'] } });
    assert.strictEqual(attempts, 2, 'one retry after the transient 500');
    /* deterministic 400 does NOT retry */
    let badAttempts = 0;
    const badMock = async () => { badAttempts += 1; return { ok: false, status: 400, json: async () => ({ error: { message: 'bad' } }) }; };
    await assert.rejects(() => gsync.gfetchRetry(badMock, 'https://x', {}), /400/);
    assert.strictEqual(badAttempts, 1, '4xx fails fast');
  });

  /* summary */
  console.log(`\n${checks - failures.length}/${checks} checks passed`);
  if (failures.length) {
    console.error('\nFAILED:\n' + failures.map((f) => `  · ${f.name}: ${f.error?.message}`).join('\n'));
    process.exit(1);
  }
  db.close();
})().catch((e) => { console.error('FATAL', e); process.exit(1); });
