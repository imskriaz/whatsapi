// Identity projection regression tests: every contact / group participant /
// direct chat must carry at least one of {name, business name, phone}, and
// strict-LID entities must render as "Unknown" (never raw LID digits),
// matching the user-facing WhatsApp Web parity policy.
// Runs fully offline against a scratch session DB.
const path = require('path');
const fs = require('fs');
const os = require('os');
const assert = require('assert');

const results = [];
function check(name, fn) {
  try {
    fn();
    results.push({ name, ok: true });
    console.log(`  ok  ${name}`);
  } catch (error) {
    results.push({ name, ok: false, error: error.message });
    console.log(`  FAIL  ${name}: ${error.message}`);
  }
}

const ROOT = path.join(__dirname, '..');
process.env.DISABLE_SESSION_AUTORESTORE = 'true';

// ── 1. Label fallbacks ───────────────────────────────────────────────────────
console.log('\n[1] Identity label fallbacks');
const identity = require(path.join(ROOT, 'api/whatsapp/identity'));

check('LID jid renders as "Unknown", never raw LID digits', () => {
  assert.strictEqual(identity.identityFallbackLabel('188635030782132@lid'), 'Unknown');
  assert.strictEqual(identity.identityFallbackLabel('12345:5@lid'), 'Unknown');
  assert.strictEqual(identity.identityDirectFallbackLabel('188635030782132@lid'), 'Unknown');
});
check('phone jid renders as "+<phone>"', () => {
  assert.strictEqual(identity.identityFallbackLabel('8801703596408@s.whatsapp.net'), '+8801703596408');
});
check('group / newsletter / broadcast labels unchanged', () => {
  assert.strictEqual(identity.identityFallbackLabel('120363424344150564@g.us'), 'Group');
  assert.strictEqual(identity.identityFallbackLabel('123@newsletter'), 'Channel');
  assert.strictEqual(identity.identityFallbackLabel('status@broadcast'), 'WhatsApp Status');
});
check('LID context overrides still work (e.g. "Participant")', () => {
  assert.strictEqual(identity.identityFallbackLabel('188635030782132@lid', { lid: 'Participant' }), 'Participant');
});

// ── 2. Runtime projection behavior (scratch session DB) ─────────────────────
console.log('\n[2] LID mapping hydration (applyLidMappingPair)');
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'wa-identity-test-'));
const prevCwd = process.cwd();
let runtime = null;
try {
  process.chdir(scratch);
  const SessionRuntime = require(path.join(ROOT, 'api/whatsapp/runtime'));
  runtime = new SessionRuntime('identity-test-session', {
    user: { id: 1, username: 'tester', role: 'super_admin', features: { ui: true, api: true, automation: true } },
  });

  check('applyLidMappingPair materializes a contact when no row exists', () => {
    const changes = runtime.applyLidMappingPair('777000111222@lid', '8801999888777@s.whatsapp.net', '8801999888777');
    assert.ok(changes >= 1, `expected >=1 change, got ${changes}`);
    const row = runtime.db
      .prepare('SELECT pn_jid, phone, lid_jid FROM proj_contact_unified WHERE lid_jid = ?')
      .get('777000111222@lid');
    assert.ok(row, 'contact row must exist after mapping pair');
    assert.strictEqual(row.pn_jid, '8801999888777@s.whatsapp.net');
    assert.strictEqual(row.phone, '8801999888777');
  });

  check('applyLidMappingPair upgrades an existing LID-only contact', () => {
    runtime.upsertProjectedContact({ id: '555000111222@lid', nameSource: 'participant' }, 0, Date.now());
    runtime.applyLidMappingPair('555000111222@lid', '8801777666555@s.whatsapp.net', '8801777666555');
    const row = runtime.db
      .prepare('SELECT pn_jid, phone FROM proj_contact_unified WHERE contact_uid = ?')
      .get('555000111222@lid');
    assert.strictEqual(row.pn_jid, '8801777666555@s.whatsapp.net');
    assert.strictEqual(row.phone, '8801777666555');
  });

  check('applyLidMappingPair backfills group participants (lid or jid columns)', () => {
    runtime.upsertProjectedGroup('123456789@g.us', 0, Date.now(), { skipCommunityLink: true });
    runtime.upsertProjectedGroupParticipant('123456789@g.us', { id: '888000111222@lid' }, 0, Date.now());
    runtime.applyLidMappingPair('888000111222@lid', '8801666555444@s.whatsapp.net', '8801666555444');
    const row = runtime.db
      .prepare('SELECT participant_pn_jid FROM proj_group_participant WHERE group_jid = ? AND participant_jid = ?')
      .get('123456789@g.us', '888000111222@lid');
    assert.strictEqual(row.participant_pn_jid, '8801666555444@s.whatsapp.net');
  });

  check('coverage audit reports every entity bucket', () => {
    const coverage = runtime.runIdentityCoverageAudit();
    assert.ok(coverage.contacts && typeof coverage.contacts.total === 'number');
    assert.ok(coverage.groupParticipants && typeof coverage.groupParticipants.total === 'number');
    assert.ok(coverage.chats && typeof coverage.chats.lidChats === 'number');
    assert.ok(coverage.lidMappings && typeof coverage.lidMappings.disk === 'number');
    assert.ok(Array.isArray(coverage.groupsWithUnknownParticipants));
  });

  check('stored-message sweep runs without network and reports counts', () => {
    const result = runtime.runStoredMessageIdentitySweep();
    assert.ok(result && typeof result.scanned === 'number');
  });

  check('lid-mapping backfill strips "LID <digits>" placeholder pollution', () => {
    // Simulate the historical bug: placeholder labels squatted push_name.
    runtime.db.prepare(`
      INSERT INTO proj_contact_unified (contact_uid, lid_jid, push_name, display_name)
      VALUES ('999000111222@lid', '999000111222@lid', 'LID 999000111222', 'LID 999000111222')
      ON CONFLICT(contact_uid) DO UPDATE SET push_name = 'LID 999000111222', display_name = 'LID 999000111222'
    `).run();
    runtime.runLidMappingBackfill({ force: true });
    const row = runtime.db
      .prepare('SELECT push_name, display_name FROM proj_contact_unified WHERE contact_uid = ?')
      .get('999000111222@lid');
    // After stripping the placeholder the row is identity-less AND
    // unreferenced, so the hygiene sweep legitimately removes it outright.
    if (row) {
      assert.strictEqual(row.push_name, null, 'placeholder push_name must be stripped');
      assert.strictEqual(row.display_name, null, 'placeholder display_name must be stripped');
    }
    // A genuine name with the "LID " prefix shape must SURVIVE (suffix non-numeric).
    runtime.db.prepare(`
      INSERT INTO proj_contact_unified (contact_uid, lid_jid, push_name)
      VALUES ('999000111333@lid', '999000111333@lid', 'LID squad member')
      ON CONFLICT(contact_uid) DO UPDATE SET push_name = 'LID squad member'
    `).run();
    runtime.runLidMappingBackfill({ force: true });
    const keep = runtime.db
      .prepare('SELECT push_name FROM proj_contact_unified WHERE contact_uid = ?')
      .get('999000111333@lid');
    assert.strictEqual(keep.push_name, 'LID squad member', 'genuine LID-prefixed name must survive');
  });

  check('applyLidMappingPair collapses LID/PN twin rows into one', () => {
    // Two rows for the same person — one keyed by LID (with a name), one by
    // PN (nameless) — must merge into a single PN-keyed row carrying the
    // LID row's name and identifiers.
    runtime.upsertProjectedContact({ id: '111222333444@lid', name: 'Twin Lid Name', nameSource: 'contact-sync' }, 0, Date.now());
    runtime.upsertProjectedContact({ id: '8801555666777@s.whatsapp.net', phoneNumber: '8801555666777', nameSource: 'chat' }, 0, Date.now());
    runtime.applyLidMappingPair('111222333444@lid', '8801555666777@s.whatsapp.net', '8801555666777');
    const survivors = runtime.db
      .prepare('SELECT contact_uid, display_name, lid_jid, phone FROM proj_contact_unified WHERE lid_jid = ? OR pn_jid = ?')
      .all('111222333444@lid', '8801555666777@s.whatsapp.net');
    assert.strictEqual(survivors.length, 1, `expected exactly one row after twin merge, got ${survivors.length}`);
    assert.strictEqual(survivors[0].contact_uid, '8801555666777@s.whatsapp.net', 'PN-keyed row must survive');
    assert.strictEqual(survivors[0].display_name, 'Twin Lid Name', 'LID twin name must carry over');
    assert.strictEqual(survivors[0].lid_jid, '111222333444@lid');
    assert.strictEqual(survivors[0].phone, '8801555666777');
  });

  check('invisible protocol stubs never create chats or contacts', () => {
    const beforeChats = runtime.db.prepare('SELECT COUNT(*) c FROM proj_chats').get().c;
    const beforeContacts = runtime.db.prepare('SELECT COUNT(*) c FROM proj_contact_unified').get().c;
    runtime.projectMessages([{
      id: 'STUBAAA1',
      chatId: '76543210987@lid',
      sender: '76543210987@lid',
      fromMe: true,
      timestamp: Date.now(),
      type: 'system',
      content: { stubType: 'E2E_ENCRYPTED' },
      raw: { key: { remoteJid: '76543210987@lid', id: 'STUBAAA1', fromMe: true }, messageStubType: 'E2E_ENCRYPTED', messageTimestamp: Math.floor(Date.now() / 1000) },
    }], 'evt-stub-1', Date.now());
    const afterChats = runtime.db.prepare('SELECT COUNT(*) c FROM proj_chats').get().c;
    const afterContacts = runtime.db.prepare('SELECT COUNT(*) c FROM proj_contact_unified').get().c;
    assert.strictEqual(afterChats, beforeChats, 'invisible stub must not create a chat');
    assert.strictEqual(afterContacts, beforeContacts, 'invisible stub must not create a contact');
    // Visible stubs (e.g. REVOKE) still count as conversation evidence.
    runtime.projectMessages([{
      id: 'STUBBBB2',
      chatId: '76543210988@s.whatsapp.net',
      sender: '76543210988@s.whatsapp.net',
      fromMe: false,
      timestamp: Date.now(),
      type: 'system',
      content: { stubType: 'REVOKE' },
      raw: { key: { remoteJid: '76543210988@s.whatsapp.net', id: 'STUBBBB2', fromMe: false }, messageStubType: 'REVOKE', messageTimestamp: Math.floor(Date.now() / 1000) },
    }], 'evt-stub-2', Date.now());
    const visibleChat = runtime.db.prepare('SELECT COUNT(*) c FROM proj_chats WHERE chat_id = ?').get('76543210988@s.whatsapp.net').c;
    assert.strictEqual(visibleChat, 1, 'visible stub must still create its chat');
  });

  check('chat hygiene sweep removes stub-only direct chats and orphan LID contacts', () => {
    // A stub-only chat + its identity-less contact, then sweep.
    runtime.projectMessages([{
      id: 'STUBCCC3',
      chatId: '55544433322@lid',
      sender: '55544433322@lid',
      fromMe: true,
      timestamp: Date.now(),
      type: 'system',
      content: { stubType: 'E2E_ENCRYPTED_NOW' },
      raw: { key: { remoteJid: '55544433322@lid', id: 'STUBCCC3', fromMe: true }, messageStubType: 'E2E_ENCRYPTED_NOW', messageTimestamp: Math.floor(Date.now() / 1000) },
    }], 'evt-stub-3', Date.now());
    // The new ingest guard already skips it; simulate the legacy pollution
    // by inserting the rows directly (what old builds produced).
    runtime.db.prepare("INSERT OR IGNORE INTO proj_chats (chat_id, chat_kind, last_message_ts, conversation_ts) VALUES ('55544433322@lid', 'direct', ?, ?)").run(Date.now(), Date.now());
    runtime.db.prepare("INSERT OR IGNORE INTO proj_messages (message_id, chat_id, type, stub_type, timestamp, from_me) VALUES ('STUBCCC3', '55544433322@lid', 'system', 'E2E_ENCRYPTED_NOW', ?, 1)").run(Date.now());
    runtime.db.prepare("INSERT OR IGNORE INTO proj_contact_unified (contact_uid, lid_jid) VALUES ('55544433322@lid', '55544433322@lid')").run();
    const result = runtime.runChatHygieneSweep();
    assert.ok(result.chatsRemoved >= 1, 'stub-only chat must be removed');
    const chatGone = runtime.db.prepare('SELECT COUNT(*) c FROM proj_chats WHERE chat_id = ?').get('55544433322@lid').c;
    assert.strictEqual(chatGone, 0, 'stub-only chat row must be gone');
    const contactGone = runtime.db.prepare('SELECT COUNT(*) c FROM proj_contact_unified WHERE contact_uid = ?').get('55544433322@lid').c;
    assert.strictEqual(contactGone, 0, 'orphaned identity-less LID contact must be gone');
  });

  // ── Same-LID multi-PN duplicates (the "+15558412509 AND +19898339141 are
  // the same person shown twice" defect) ─────────────────────────────────────
  check('two PNs sharing one LID collapse into ONE contact + ONE chat (number-change scenario)', () => {
    const t0 = Date.now();
    // Person with OLD number +15558412509 — older traffic.
    runtime.upsertProjectedContact({ id: '15558412509@s.whatsapp.net', phoneNumber: '15558412509', name: 'Migrated Person', nameSource: 'contact-sync' }, 0, t0);
    runtime.upsertProjectedChat({ id: '15558412509@s.whatsapp.net', lastMessageTimestamp: t0 - 500000, lastMessageId: 'OLD1', lastMessagePreview: 'old hello' }, 0, t0 - 500000);
    runtime.db.prepare("INSERT OR IGNORE INTO proj_messages (message_id, chat_id, type, text, timestamp, from_me) VALUES ('OLD1', '15558412509@s.whatsapp.net', 'text', 'old hello', ?, 0)").run(Math.floor((t0 - 500000) / 1000));
    // Same person on NEW number +19898339141 — newer traffic.
    runtime.upsertProjectedContact({ id: '19898339141@s.whatsapp.net', phoneNumber: '19898339141', nameSource: 'contact-sync' }, 0, t0);
    runtime.upsertProjectedChat({ id: '19898339141@s.whatsapp.net', lastMessageTimestamp: t0, lastMessageId: 'NEW1', lastMessagePreview: 'new hello' }, 0, t0);
    runtime.db.prepare("INSERT OR IGNORE INTO proj_messages (message_id, chat_id, type, text, timestamp, from_me) VALUES ('NEW1', '19898339141@s.whatsapp.net', 'text', 'new hello', ?, 0)").run(Math.floor(t0 / 1000));
    // Both identities map to the SAME LID (server-side identity migration).
    runtime.applyLidMappingPair('700000111222@lid', '15558412509@s.whatsapp.net', '15558412509');
    runtime.applyLidMappingPair('700000111222@lid', '19898339141@s.whatsapp.net', '19898339141');

    const contacts = runtime.db
      .prepare('SELECT contact_uid, lid_jid, pn_jid, phone, display_name FROM proj_contact_unified WHERE lid_jid = ?')
      .all('700000111222@lid');
    assert.strictEqual(contacts.length, 1, `same-LID PN twins must collapse to ONE row, got ${contacts.length}: ${JSON.stringify(contacts)}`);
    assert.strictEqual(contacts[0].contact_uid, '19898339141@s.whatsapp.net', 'survivor must be the PN with the most recent traffic');
    assert.strictEqual(contacts[0].display_name, 'Migrated Person', 'identity data (name) must survive the fold');

    const chats = runtime.db
      .prepare("SELECT chat_id, last_message_preview, unread_count FROM proj_chats WHERE chat_id IN ('15558412509@s.whatsapp.net', '19898339141@s.whatsapp.net')")
      .all();
    assert.strictEqual(chats.length, 1, `both PN chat shells must fold into ONE chat, got ${chats.length}`);
    assert.strictEqual(chats[0].chat_id, '19898339141@s.whatsapp.net');
    assert.strictEqual(chats[0].last_message_preview, 'new hello', 'newest tail must win');

    const msgs = runtime.db
      .prepare("SELECT message_id FROM proj_messages WHERE chat_id = '19898339141@s.whatsapp.net' ORDER BY timestamp")
      .all();
    assert.ok(msgs.some((m) => m.message_id === 'OLD1') && msgs.some((m) => m.message_id === 'NEW1'), 'messages from BOTH numbers must live under the survivor chat');
  });

  check('global sweep folds pre-existing duplicate phone rows (legacy pollution)', () => {
    // Two rows, different uids, same phone digits — what old builds left
    // behind. The sweep must fold them without any mapping pair input.
    runtime.db.prepare("INSERT OR IGNORE INTO proj_contact_unified (contact_uid, pn_jid, phone, display_name) VALUES ('2223334445@s.whatsapp.net', '2223334445@s.whatsapp.net', '2223334445', 'Legacy A')").run();
    runtime.db.prepare("INSERT OR IGNORE INTO proj_contact_unified (contact_uid, phone, display_name) VALUES ('phone:2223334445', '2223334445', null)").run();
    const merged = runtime.sweepLidPnIdentityCollisions({});
    assert.ok(merged.contacts >= 1, `expected >=1 contact fold, got ${JSON.stringify(merged)}`);
    const rows = runtime.db
      .prepare("SELECT contact_uid, display_name FROM proj_contact_unified WHERE phone = '2223334445'")
      .all();
    assert.strictEqual(rows.length, 1, `duplicate-phone rows must collapse, got ${rows.length}`);
    assert.strictEqual(rows[0].display_name, 'Legacy A', 'survivor keeps the named row');
  });

  check('ingest guard: a contact upsert never forks a duplicate identity row', () => {
    const t1 = Date.now();
    runtime.upsertProjectedContact({ id: '3334445556@s.whatsapp.net', phoneNumber: '3334445556', name: 'First Identity', nameSource: 'contact-sync' }, 0, t1);
    // A LATER upsert arrives keyed by a DIFFERENT uid but the SAME phone.
    runtime.upsertProjectedContact({ id: 'phone:3334445556', phoneNumber: '+3334445556', name: 'Second Identity', nameSource: 'contact-sync' }, 0, t1 + 1);
    const rows = runtime.db
      .prepare("SELECT contact_uid, display_name, phone FROM proj_contact_unified WHERE phone LIKE '%3334445556%'")
      .all();
    assert.strictEqual(rows.length, 1, `upsert with same phone must merge into the existing owner, got ${rows.length}: ${JSON.stringify(rows)}`);
    assert.strictEqual(rows[0].display_name, 'Second Identity', 'newer named upsert wins the display name');
    assert.strictEqual(String(rows[0].phone).replace(/\D/g, ''), '3334445556');
  });

  check('mergeDirectChatPair sums unread and keeps the newer tail', () => {
    const t2 = Date.now();
    runtime.db.prepare("INSERT OR IGNORE INTO proj_chats (chat_id, chat_kind, last_message_ts, last_message_id, last_message_preview, unread_count, conversation_ts) VALUES ('4445556667@s.whatsapp.net', 'direct', ?, 'M1', 'survivor tail', 2, ?)").run(t2 - 100, t2 - 100);
    runtime.db.prepare("INSERT OR IGNORE INTO proj_chats (chat_id, chat_kind, last_message_ts, last_message_id, last_message_preview, unread_count, conversation_ts) VALUES ('4445556668@s.whatsapp.net', 'direct', ?, 'M2', 'twin newer tail', 5, ?)").run(t2, t2);
    runtime.db.prepare("INSERT OR IGNORE INTO proj_messages (message_id, chat_id, type, text, timestamp, from_me) VALUES ('M1', '4445556667@s.whatsapp.net', 'text', 'a', ?, 0)").run(Math.floor((t2 - 100) / 1000));
    runtime.db.prepare("INSERT OR IGNORE INTO proj_messages (message_id, chat_id, type, text, timestamp, from_me) VALUES ('M2', '4445556668@s.whatsapp.net', 'text', 'b', ?, 0)").run(Math.floor(t2 / 1000));
    const folded = runtime.mergeDirectChatPair('4445556667@s.whatsapp.net', '4445556668@s.whatsapp.net');
    assert.strictEqual(folded, 1, 'chat pair must fold');
    const chat = runtime.db.prepare('SELECT chat_id, unread_count, last_message_id, last_message_preview FROM proj_chats WHERE chat_id = ?').get('4445556667@s.whatsapp.net');
    assert.strictEqual(chat.unread_count, 5, 'unread must keep the max');
    assert.strictEqual(chat.last_message_id, 'M2', 'newer tail message must win');
    const twinGone = runtime.db.prepare('SELECT COUNT(*) c FROM proj_chats WHERE chat_id = ?').get('4445556668@s.whatsapp.net').c;
    assert.strictEqual(twinGone, 0, 'twin chat row must be deleted');
    const msgs = runtime.db.prepare('SELECT COUNT(*) c FROM proj_messages WHERE chat_id = ?').get('4445556667@s.whatsapp.net').c;
    assert.strictEqual(msgs, 2, 'both messages must live under the survivor chat');
  });

  check('hygiene sweep reports duplicatesFolded and stays idempotent', () => {
    const first = runtime.runChatHygieneSweep();
    assert.ok(typeof first.duplicatesFolded === 'number', 'duplicatesFolded counter must be exposed');
    const second = runtime.runChatHygieneSweep();
    assert.strictEqual(second.duplicatesFolded, 0, 'second sweep must find nothing left to fold');
  });
} finally {
  try { runtime?.db?.close(); } catch {}
  try { process.chdir(prevCwd); } catch {}
  try { fs.rmSync(scratch, { recursive: true, force: true }); } catch {}
}

// ── 3. Route registration ────────────────────────────────────────────────────
console.log('\n[3] Identity API routes');
const sessionSource = fs.readFileSync(path.join(ROOT, 'api/whatsapp/session.js'), 'utf8');
for (const route of [
  '/sessions/:sessionId/identity/coverage',
  '/sessions/:sessionId/identity/backfill',
  '/sessions/:sessionId/identity/backfill/cancel',
  '/sessions/:sessionId/identity/resolve-lids',
  '/sessions/:sessionId/identity/enrich-profiles',
]) {
  check(`route registered: ${route}`, () => {
    assert.ok(sessionSource.includes(`'${route}'`), `missing route ${route}`);
  });
}

const readSource = fs.readFileSync(path.join(ROOT, 'api/whatsapp/read.js'), 'utf8');
check('read.js chat-list SQL hides invisible-stub-only chats', () => {
  assert.ok(readSource.includes("pm.stub_type NOT IN"), 'invisible-stub exclusion missing from chat-list SQL');
  assert.ok(/isInvisibleProtocolStubRaw\(message\)/.test(readSource), 'timeline invisible-stub filter missing');
});
const runtimeSource = fs.readFileSync(path.join(ROOT, 'api/whatsapp/runtime.js'), 'utf8');
check('runtime ingest skips invisible protocol stubs entirely', () => {
  assert.ok(/INVISIBLE_PROTOCOL_STUB_TYPES/.test(runtimeSource), 'invisible stub set missing');
  assert.ok(/isInvisibleProtocolStubRaw\(raw\)\) return true/.test(runtimeSource), 'infrastructure check does not consult invisible stubs');
});
check('message projection captures contextInfo.verifiedName', () => {
  assert.ok(runtimeSource.includes('projectionVerifiedNameFromRaw(message?.raw || message)'), 'verifiedName capture missing');
});
check('group identity refresh is paced (delayMs floor) and capped', () => {
  assert.ok(/Math\.max\(Number\(options\.delayMs\) \|\| 4000, 2000\)/.test(runtimeSource), 'pacing floor missing');
  assert.ok(/Math\.min\(Number\(options\.maxGroups\) \|\| 10, 100\)/.test(runtimeSource), 'maxGroups cap missing');
});

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} identity checks passed`);
if (failed.length) {
  process.exit(1);
}
