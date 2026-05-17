const assert = require('assert');
const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');

process.env.WHATSAPI_DISABLE_SESSION_AUTORESTORE = process.env.WHATSAPI_DISABLE_SESSION_AUTORESTORE || '1';
process.env.KEEP_AUTHENTICATED_SESSIONS_CONNECTED = process.env.KEEP_AUTHENTICATED_SESSIONS_CONNECTED || 'false';

const SessionRuntime = require('../api/whatsapp/runtime');
const manager = require('../api/whatsapp/manager');
const readModel = require('../api/whatsapp/read');
const wsManager = require('../api/whatsapp/socket');
const globalDb = require('../api/core/db');
const Access = require('../api/core/access');
const { closeCachedReadonlyDatabase } = require('../api/core/sqlite');
const {
  isExternalWhatsappApiRequest,
  shouldKeepWhatsappApiLog,
  shouldKeepWhatsappApiLogRow,
  shouldLogWhatsappRequest,
} = require('../api/ui/observability');
const { proto } = require('@whiskeysockets/baileys');
const automationRoutes = require('../automation/routes');
const createSendHelpers = require('../api/whatsapp/send');
const {
  deleteAutomationFlowRelatedData,
  deleteAutomationFlowsBySession,
} = require('../api/core/automation-cleanup');
const {
  isWhatsappRouteAllowedWhenUiDisabled,
  normalizeFeaturePatch,
  validateUserFeatures,
} = require('../api/core/user-features');
const accountRoutes = require('../api/auth/account');

async function runTest(name, fn) {
  try {
    await fn();
    console.log(`ok - ${name}`);
  } catch (error) {
    console.error(`not ok - ${name}`);
    console.error(error);
    process.exitCode = 1;
  }
}

async function withRuntime(fn) {
  const sessionId = `__codex_test_participating_sync_${process.pid}_${Date.now()}`;
  const sessionDir = path.join(process.cwd(), 'data', 'sessions', sessionId);
  const runtime = new SessionRuntime(sessionId, { internal: true });
  try {
    await fn(runtime, sessionId);
  } finally {
    try { runtime.dispose(); } catch {}
    try { closeCachedReadonlyDatabase(path.join(sessionDir, 'session.sqlite')); } catch {}
    for (let attempt = 0; attempt < 5; attempt += 1) {
      try {
        fs.rmSync(sessionDir, { recursive: true, force: true });
        break;
      } catch (error) {
        if (attempt >= 4 || !['EBUSY', 'EPERM'].includes(error?.code)) throw error;
        await new Promise((resolve) => setTimeout(resolve, 50 * (attempt + 1)));
      }
    }
  }
}

async function withPendingContextDb(fn) {
  const previousDb = globalDb.getDb();
  const db = new Database(':memory:');
  db.exec(`
    CREATE TABLE automation_pending_context (
      session_id TEXT NOT NULL,
      flow_id INTEGER NOT NULL,
      chat_id TEXT NOT NULL,
      sender_key TEXT NOT NULL,
      context_key TEXT NOT NULL DEFAULT 'default',
      payload TEXT NOT NULL,
      updated_at INTEGER NOT NULL,
      expires_at INTEGER,
      PRIMARY KEY (session_id, flow_id, chat_id, sender_key, context_key)
    );
  `);
  globalDb.setDb(db);
  try {
    await fn(db);
  } finally {
    globalDb.setDb(previousDb);
    db.close();
  }
}

function createUiPurgeFixtureDb() {
  const db = new Database(':memory:');
  for (const sql of [
    'CREATE TABLE ingest_events (id INTEGER PRIMARY KEY AUTOINCREMENT, event_type TEXT, payload TEXT, created_at INTEGER)',
    'CREATE TABLE proj_contact_unified (contact_uid TEXT PRIMARY KEY)',
    'CREATE TABLE proj_group (group_jid TEXT PRIMARY KEY)',
    'CREATE TABLE proj_group_participant (group_jid TEXT, participant_jid TEXT)',
    'CREATE TABLE proj_community (community_jid TEXT PRIMARY KEY)',
    'CREATE TABLE proj_community_link (community_jid TEXT, group_jid TEXT)',
    'CREATE TABLE proj_newsletters (newsletter_jid TEXT PRIMARY KEY)',
    'CREATE TABLE proj_newsletter_participant (newsletter_jid TEXT, participant_jid TEXT)',
    'CREATE TABLE proj_labels (label_id TEXT PRIMARY KEY)',
    'CREATE TABLE proj_chat_label_assoc (label_id TEXT, chat_id TEXT)',
    'CREATE TABLE proj_message_label_assoc (label_id TEXT, chat_id TEXT, message_id TEXT)',
    'CREATE TABLE proj_poll_vote (message_id TEXT, voter_jid TEXT, option_value TEXT)',
    'CREATE TABLE proj_event_response (message_id TEXT, participant_jid TEXT)',
    'CREATE TABLE proj_calls (call_id TEXT PRIMARY KEY)',
    'CREATE TABLE proj_status (status_message_id TEXT PRIMARY KEY)',
    'CREATE TABLE proj_checkpoint (projector_name TEXT PRIMARY KEY, last_ingest_event_id INTEGER)',
    'CREATE TABLE proj_chats (chat_id TEXT PRIMARY KEY, chat_kind TEXT, canonical_jid TEXT, display_name TEXT, phone TEXT, archived INTEGER DEFAULT 0, pinned INTEGER DEFAULT 0, muted INTEGER, conversation_ts INTEGER, last_message_id TEXT, last_message_ts INTEGER, last_message_preview TEXT, unread_count INTEGER DEFAULT 0, profile_picture TEXT)',
    'CREATE TABLE proj_messages (message_id TEXT PRIMARY KEY, chat_id TEXT, timestamp INTEGER, from_me INTEGER, payload TEXT)',
    'CREATE TABLE proj_message_media (message_id TEXT PRIMARY KEY, media_kind TEXT)',
    'CREATE TABLE proj_message_info (chat_id TEXT, message_id TEXT, updated_at INTEGER, PRIMARY KEY (chat_id, message_id))',
  ]) {
    db.exec(sql);
  }
  return db;
}

(async () => {
  await runTest('system roles only accept canonical super_admin', async () => {
    assert.strictEqual(Access.normalizeSystemRole('super_admin'), 'super_admin');
    assert.strictEqual(Access.normalizeSystemRole('super-admin'), '');
    assert.strictEqual(Access.normalizeSystemRole('super admin'), '');
    assert.strictEqual(Access.normalizeSystemRole('superadmin'), '');
    assert.strictEqual(Access.isSuperAdminUser({ role: 'super_admin' }), true);
    assert.strictEqual(Access.isSuperAdminUser({ role: 'super-admin' }), false);
    assert.strictEqual(Access.isAdminUser({ role: 'super admin' }), false);
  });

  await runTest('user feature flags guard UI-disabled WhatsApp data routes', async () => {
    const current = { feature_ui_enabled: 1, feature_api_enabled: 1, feature_automation_enabled: 0 };
    assert.deepStrictEqual(normalizeFeaturePatch({ ui: false }, current), {
      ui: false,
      api: true,
      automation: false,
    });
    assert.strictEqual(validateUserFeatures({ ui: false, api: false }).ok, false);
    assert.deepStrictEqual(normalizeFeaturePatch({ api: false, automation: true }, { ui: true, api: true, automation: false }), {
      ui: true,
      api: false,
      automation: true,
    });
    assert.strictEqual(validateUserFeatures({ ui: true, api: false, automation: true }).ok, true);
    assert.strictEqual(isWhatsappRouteAllowedWhenUiDisabled('POST', '/api/send'), true);
    assert.strictEqual(isWhatsappRouteAllowedWhenUiDisabled('GET', '/api/sessions'), true);
    assert.strictEqual(isWhatsappRouteAllowedWhenUiDisabled('POST', '/api/messages/schedule'), true);
    assert.strictEqual(isWhatsappRouteAllowedWhenUiDisabled('GET', '/api/messages/scheduled'), true);
    assert.strictEqual(isWhatsappRouteAllowedWhenUiDisabled('POST', '/api/messages/scheduled/42/send-now'), true);
    assert.strictEqual(isWhatsappRouteAllowedWhenUiDisabled('POST', '/api/chats/messages'), false);
    assert.strictEqual(isWhatsappRouteAllowedWhenUiDisabled('GET', '/api/groups'), false);
  });

  await runTest('admin public runtime config exposes only non-secret keys', async () => {
    const config = accountRoutes._test.publicRuntimeConfig({
      PORT: '4100',
      CORS_ORIGIN: 'https://example.test',
      LOCAL_MEDIA: 'true',
      MASTER_API_KEY: 'secret',
      OPENAI_API_KEY: 'secret',
    });
    assert.strictEqual(config.PORT, '4100');
    assert.strictEqual(config.CORS_ORIGIN, 'https://example.test');
    assert.strictEqual(config.LOCAL_MEDIA, 'true');
    assert.strictEqual(config.DELETE_CONTACTS, 'false');
    assert.strictEqual(Object.hasOwn(config, 'MASTER_API_KEY'), false);
    assert.strictEqual(Object.hasOwn(config, 'OPENAI_API_KEY'), false);
  });

  await runTest('UI-disabled purge keeps outgoing sent-message projection only', async () => {
    const db = createUiPurgeFixtureDb();
    try {
      db.prepare('INSERT INTO ingest_events (event_type, payload, created_at) VALUES (?, ?, ?)').run('messages.upsert', '{}', 1);
      db.prepare('INSERT INTO proj_contact_unified (contact_uid) VALUES (?)').run('contact-1');
      db.prepare('INSERT INTO proj_chats (chat_id, display_name, last_message_preview) VALUES (?, ?, ?)').run('chat-1', 'Private Name', 'incoming text');
      db.prepare('INSERT INTO proj_messages (message_id, chat_id, timestamp, from_me, payload) VALUES (?, ?, ?, ?, ?)').run('sent-1', 'chat-1', 2, 1, '{"sent":true}');
      db.prepare('INSERT INTO proj_messages (message_id, chat_id, timestamp, from_me, payload) VALUES (?, ?, ?, ?, ?)').run('incoming-1', 'chat-1', 1, 0, '{"incoming":true}');
      db.prepare('INSERT INTO proj_message_media (message_id, media_kind) VALUES (?, ?)').run('incoming-1', 'image');

      const result = SessionRuntime.purgeUiDataDatabase(db, { preserveOutgoingMessages: true });
      assert(result.changes > 0);
      assert.strictEqual(db.prepare('SELECT COUNT(*) AS count FROM ingest_events').get().count, 0);
      assert.strictEqual(db.prepare('SELECT COUNT(*) AS count FROM proj_contact_unified').get().count, 0);
      assert.deepStrictEqual(db.prepare('SELECT message_id, from_me FROM proj_messages ORDER BY message_id').all(), [
        { message_id: 'sent-1', from_me: 1 },
      ]);
      const chat = db.prepare('SELECT display_name, last_message_preview, last_message_id FROM proj_chats WHERE chat_id = ?').get('chat-1');
      assert.strictEqual(chat.display_name, null);
      assert.strictEqual(chat.last_message_preview, null);
      assert.strictEqual(chat.last_message_id, 'sent-1');
    } finally {
      db.close();
    }
  });

  await runTest('UI-disabled runtime retains only outgoing message updates', async () => {
    await withRuntime(async (runtime) => {
      runtime.user = { features: { ui: false, api: true, automation: true } };
      runtime.userFeatureCache = { loadedAt: 0, features: null };
      runtime.db.prepare('INSERT INTO proj_messages (message_id, chat_id, from_me) VALUES (?, ?, ?)')
        .run('sent-update-1', '8801000000001@s.whatsapp.net', 1);
      runtime.db.prepare('INSERT INTO proj_messages (message_id, chat_id, from_me) VALUES (?, ?, ?)')
        .run('incoming-update-1', '8801000000001@s.whatsapp.net', 0);

      assert.strictEqual(runtime.shouldRetainRawEvent('messages.update', [
        { key: { id: 'sent-update-2', remoteJid: '8801000000001@s.whatsapp.net', fromMe: true }, update: { status: 3 } },
      ]), true);
      assert.strictEqual(runtime.shouldRetainRawEvent('messages.update', [
        { key: { id: 'incoming-update-2', remoteJid: '8801000000001@s.whatsapp.net', fromMe: false }, update: { status: 3 } },
      ]), false);
      assert.strictEqual(runtime.shouldRetainRawEvent('messages.update', [
        { key: { id: 'sent-update-1', remoteJid: '8801000000001@s.whatsapp.net' }, update: { status: 3 } },
      ]), true);
      assert.strictEqual(runtime.shouldProjectRawEvent('messages.update', [
        { key: { id: 'incoming-update-1', remoteJid: '8801000000001@s.whatsapp.net' }, update: { status: 3 } },
      ]), false);
    });
  });

  await runTest('magic-link capabilities fall back to role defaults when rows are missing', async () => {
    const db = { prepare: () => ({ get: () => undefined }) };
    assert.strictEqual(Access.roleAllowsCapability(db, 'user', 'create_magic_links'), true);
    assert.strictEqual(Access.roleAllowsCapability(db, 'user', 'manage_links'), true);
    assert.strictEqual(Access.roleAllowsCapability(db, 'viewer', 'create_magic_links'), false);
    assert.strictEqual(Access.roleAllowsCapability(db, 'public', 'manage_links'), false);
  });

  await runTest('automation flow deletion clears flow-scoped data', async () => {
    const db = new Database(':memory:');
    const logsDb = new Database(':memory:');
    try {
      db.exec(`
        CREATE TABLE automation_flows (id INTEGER PRIMARY KEY, session_id TEXT NOT NULL, name TEXT NOT NULL);
        CREATE TABLE automation_pending_context (
          session_id TEXT NOT NULL,
          flow_id INTEGER NOT NULL,
          chat_id TEXT NOT NULL,
          sender_key TEXT NOT NULL,
          context_key TEXT NOT NULL,
          payload TEXT NOT NULL,
          updated_at INTEGER NOT NULL,
          expires_at INTEGER
        );
      `);
      logsDb.exec(`
        CREATE TABLE automation_run_logs (id INTEGER PRIMARY KEY, flow_id INTEGER NOT NULL, session_id TEXT);
        CREATE TABLE automation_logs (id INTEGER PRIMARY KEY, rule_id INTEGER NOT NULL, session_id TEXT);
      `);
      db.prepare('INSERT INTO automation_flows (id, session_id, name) VALUES (?,?,?)').run(11, 'session_a', 'Keep');
      db.prepare('INSERT INTO automation_flows (id, session_id, name) VALUES (?,?,?)').run(12, 'session_a', 'Delete');
      db.prepare('INSERT INTO automation_pending_context (session_id, flow_id, chat_id, sender_key, context_key, payload, updated_at) VALUES (?,?,?,?,?,?,?)')
        .run('session_a', 12, 'chat', 'sender', 'default', '{}', Date.now());
      logsDb.prepare('INSERT INTO automation_run_logs (id, flow_id, session_id) VALUES (?,?,?)').run(1, 12, 'session_a');
      logsDb.prepare('INSERT INTO automation_logs (id, rule_id, session_id) VALUES (?,?,?)').run(1, -12, 'session_a');

      const deleted = deleteAutomationFlowRelatedData({ db, logsDb, flowIds: [12] });
      db.prepare('DELETE FROM automation_flows WHERE id = ?').run(12);

      assert.deepStrictEqual(deleted, { pendingContexts: 1, runLogs: 1, compactLogs: 1 });
      assert.strictEqual(db.prepare('SELECT COUNT(*) AS count FROM automation_flows WHERE id = 12').get().count, 0);
      assert.strictEqual(db.prepare('SELECT COUNT(*) AS count FROM automation_flows WHERE id = 11').get().count, 1);
      assert.strictEqual(db.prepare('SELECT COUNT(*) AS count FROM automation_pending_context WHERE flow_id = 12').get().count, 0);
      assert.strictEqual(logsDb.prepare('SELECT COUNT(*) AS count FROM automation_run_logs WHERE flow_id = 12').get().count, 0);
      assert.strictEqual(logsDb.prepare('SELECT COUNT(*) AS count FROM automation_logs WHERE rule_id = -12').get().count, 0);
    } finally {
      db.close();
      logsDb.close();
    }
  });

  await runTest('automation session flow replacement clears old flow data', async () => {
    const db = new Database(':memory:');
    const logsDb = new Database(':memory:');
    try {
      db.exec(`
        CREATE TABLE automation_flows (id INTEGER PRIMARY KEY, session_id TEXT NOT NULL, name TEXT NOT NULL);
        CREATE TABLE automation_pending_context (
          session_id TEXT NOT NULL,
          flow_id INTEGER NOT NULL,
          chat_id TEXT NOT NULL,
          sender_key TEXT NOT NULL,
          context_key TEXT NOT NULL,
          payload TEXT NOT NULL,
          updated_at INTEGER NOT NULL,
          expires_at INTEGER
        );
      `);
      logsDb.exec(`
        CREATE TABLE automation_run_logs (id INTEGER PRIMARY KEY, flow_id INTEGER NOT NULL, session_id TEXT);
        CREATE TABLE automation_logs (id INTEGER PRIMARY KEY, rule_id INTEGER NOT NULL, session_id TEXT);
      `);
      db.prepare('INSERT INTO automation_flows (id, session_id, name) VALUES (?,?,?)').run(21, 'session_replace', 'Old');
      db.prepare('INSERT INTO automation_flows (id, session_id, name) VALUES (?,?,?)').run(22, 'session_other', 'Other');
      db.prepare('INSERT INTO automation_pending_context (session_id, flow_id, chat_id, sender_key, context_key, payload, updated_at) VALUES (?,?,?,?,?,?,?)')
        .run('session_replace', 21, 'chat', 'sender', 'default', '{}', Date.now());
      logsDb.prepare('INSERT INTO automation_run_logs (id, flow_id, session_id) VALUES (?,?,?)').run(1, 21, 'session_replace');
      logsDb.prepare('INSERT INTO automation_logs (id, rule_id, session_id) VALUES (?,?,?)').run(1, -21, 'session_replace');

      const deleted = deleteAutomationFlowsBySession({ db, logsDb, sessionId: 'session_replace' });

      assert.deepStrictEqual(deleted, { flows: 1, pendingContexts: 1, runLogs: 1, compactLogs: 1 });
      assert.strictEqual(db.prepare('SELECT COUNT(*) AS count FROM automation_flows WHERE session_id = ?').get('session_replace').count, 0);
      assert.strictEqual(db.prepare('SELECT COUNT(*) AS count FROM automation_flows WHERE session_id = ?').get('session_other').count, 1);
      assert.strictEqual(db.prepare('SELECT COUNT(*) AS count FROM automation_pending_context WHERE flow_id = 21').get().count, 0);
      assert.strictEqual(logsDb.prepare('SELECT COUNT(*) AS count FROM automation_run_logs WHERE flow_id = 21').get().count, 0);
      assert.strictEqual(logsDb.prepare('SELECT COUNT(*) AS count FROM automation_logs WHERE rule_id = -21').get().count, 0);
    } finally {
      db.close();
      logsDb.close();
    }
  });

  await runTest('automation flow rows include stale-save revisions', async () => {
    const row = {
      id: 31,
      session_id: 'session_revision',
      name: 'Revision Flow',
      enabled: 1,
      definition: JSON.stringify({ settings: { context: { key: 'default', ttlMinutes: 10 } }, nodes: [], edges: [] }),
    };
    const hydrated = automationRoutes._test.hydrateAutomationFlowRow(null, row);
    assert.ok(hydrated.revision, 'hydrated flow should include a revision token');
    assert.strictEqual(hydrated.revision, automationRoutes._test.automationFlowRevision(hydrated));
    assert.notStrictEqual(
      hydrated.revision,
      automationRoutes._test.automationFlowRevision({ ...hydrated, enabled: 0 }),
      'revision should change when the saved flow state changes'
    );
  });

  await runTest('automation flow save preserves multiline send message fields', async () => {
    const multiline = 'Line one\nLine two\n\nLine four';
    const normalized = automationRoutes._test.normalizeFlowDefinition({
      nodes: [
        { id: 'incoming', type: 'trigger_incoming_message', data: {} },
        { id: 'send', type: 'action_send', data: { contentType: 'text', chatId: '{chatId}', message: multiline } },
      ],
      edges: [
        { from: 'incoming', to: 'send' },
      ],
    });

    assert.strictEqual(normalized.nodes.find((node) => node.id === 'send')?.data?.message, multiline);
  });

  await runTest('automation flow save preserves scoped variables', async () => {
    const normalized = automationRoutes._test.normalizeFlowDefinition({
      settings: {
        context: { key: 'bot_service', ttlMinutes: 45 },
        serviceUrl: 'https://legacy.example/api',
        variables: {
          serviceUrl: 'https://service.example/api',
          serviceToken: 'token-123',
          bad_key: 'kept',
          'bad-key': 'dropped',
        },
      },
      nodes: [],
      edges: [],
    });

    assert.deepStrictEqual(normalized.settings.variables, {
      serviceUrl: 'https://service.example/api',
      serviceToken: 'token-123',
      bad_key: 'kept',
    });
  });

  await runTest('participating sync projects groups and communities', async () => {
    await withRuntime(async (runtime, sessionId) => {
      const emitted = [];
      const originalEmitToSession = wsManager.emitToSession;
      wsManager.emitToSession = (targetSessionId, event, payload) => {
        emitted.push({ targetSessionId, event, payload });
        return true;
      };

      try {
        runtime.isConnected = true;
        runtime.socket = {
          groupFetchAllParticipating: async () => ({
            '120363111111111111@g.us': {
              id: '120363111111111111@g.us',
              subject: 'Test Linked Group',
              linkedParent: '120363999999999999@g.us',
              participants: [
                { id: '8801000000000@s.whatsapp.net', admin: 'admin' },
              ],
            },
          }),
          communityFetchAllParticipating: async () => ({
            '120363999999999999@g.us': {
              id: '120363999999999999@g.us',
              subject: 'Test Community',
              description: 'Community retained from Baileys participating sync',
              participants: [],
            },
          }),
        };

        const result = await runtime.syncParticipatingResources({ reason: 'regression-test' });
        assert.deepStrictEqual(result.errors, []);
        assert.strictEqual(result.groups, 1);
        assert.strictEqual(result.communities, 1);

        const groupRow = runtime.db.prepare('SELECT subject FROM proj_group WHERE group_jid = ?').get('120363111111111111@g.us');
        assert.strictEqual(groupRow?.subject, 'Test Linked Group');

        const communityRow = runtime.db.prepare('SELECT subject, description FROM proj_community WHERE community_jid = ?').get('120363999999999999@g.us');
        assert.strictEqual(communityRow?.subject, 'Test Community');
        assert.strictEqual(communityRow?.description, 'Community retained from Baileys participating sync');

        const linkRow = runtime.db.prepare('SELECT is_announcement_group FROM proj_community_link WHERE community_jid = ? AND group_jid = ?')
          .get('120363999999999999@g.us', '120363111111111111@g.us');
        assert.ok(linkRow, 'expected linked group to be retained under the community');

        const adminUser = { id: 1, username: 'test-admin', role: 'super_admin' };
        const groups = readModel.listGroups({ sessionId, user: adminUser });
        assert.ok(groups.some((group) => group.id === '120363111111111111@g.us'), 'read model should expose synced group');

        const communities = readModel.listCommunities({ sessionId, user: adminUser });
        const community = communities.find((item) => item.id === '120363999999999999@g.us');
        assert.ok(community, 'read model should expose synced community');
        assert.strictEqual((community.groups || community.subgroups || []).length, 1);

        const syncEvent = emitted.find((item) => item.event === 'participating.sync');
        assert.ok(syncEvent, 'dashboard sync event should be emitted');
        assert.strictEqual(syncEvent.targetSessionId, sessionId);
        assert.strictEqual(syncEvent.payload.groups, 1);
        assert.strictEqual(syncEvent.payload.communities, 1);
      } finally {
        wsManager.emitToSession = originalEmitToSession;
      }
    });
  });

  await runTest('projected direct chat messages resolve through retained PN/LID aliases', async () => {
    await withRuntime(async (runtime, sessionId) => {
      const phoneJid = '8801718099882@s.whatsapp.net';
      const lidJid = '232035675336851@lid';
      runtime.db.prepare(`
        INSERT INTO proj_chats (
          chat_id,
          chat_kind,
          conversation_ts,
          last_message_id,
          last_message_ts,
          last_message_preview,
          unread_count
        ) VALUES (?, 'direct', ?, ?, ?, ?, 0)
      `).run(phoneJid, 1712345680000, 'alias-msg-1', 1712345680000, 'projected alias message');
      runtime.db.prepare(`
        INSERT INTO proj_chats (
          chat_id,
          chat_kind,
          conversation_ts,
          last_message_ts,
          unread_count
        ) VALUES (?, 'direct', ?, ?, 1)
      `).run(lidJid, 1712345679000, 1712345679000);
      runtime.db.prepare(`
        INSERT INTO proj_contact_unified (
          contact_uid,
          canonical_jid,
          pn_jid,
          lid_jid,
          phone,
          push_name,
          display_name_rank
        ) VALUES (?, ?, ?, ?, ?, ?, 0)
      `).run(phoneJid, phoneJid, phoneJid, lidJid, '8801718099882', 'Alias Contact');
      runtime.db.prepare(`
        INSERT INTO proj_messages (
          message_id,
          chat_id,
          sender_jid,
          sender_lid,
          sender_pn_jid,
          type,
          text,
          timestamp,
          from_me,
          payload
        ) VALUES (?, ?, ?, ?, ?, 'text', ?, ?, 0, ?)
      `).run(
        'alias-msg-1',
        phoneJid,
        lidJid,
        lidJid,
        phoneJid,
        'projected alias message',
        1712345680000,
        JSON.stringify({
          key: { remoteJid: lidJid, remoteJidAlt: phoneJid, id: 'alias-msg-1', fromMe: false },
          messageTimestamp: 1712345680,
          pushName: 'Alias Contact',
          message: { conversation: 'projected alias message' },
        })
      );

      const adminUser = { id: 1, username: 'test-admin', role: 'super_admin' };
      for (const chatId of [phoneJid, lidJid, 'p8801718099882']) {
        const messages = readModel.listMessages({ sessionId, user: adminUser, chatId, limit: 5 });
        assert.strictEqual(messages.messages.length, 1, `${chatId} should resolve to the PN-backed message row`);
        assert.strictEqual(messages.messages[0].chatId, phoneJid);
        assert.strictEqual(messages.messages[0].text, 'projected alias message');
      }

      const info = readModel.getChatInfo({ sessionId, user: adminUser, chatId: lidJid });
      assert.strictEqual(info.id, phoneJid);
      assert.strictEqual(info.name, 'Alias Contact');
      assert.strictEqual(info.phone, '8801718099882');
    });
  });

  await runTest('session onboarding connect is idempotent while QR is active', async () => {
    const sessionId = `codex_qr_idempotent_${process.pid}_${Date.now()}`;
    let connectCalls = 0;
    let updateConfigCalls = 0;
    const previousSession = manager.sessions.get(sessionId);

    const fakeSession = {
      sessionId,
      isConnected: false,
      connectPromise: null,
      connectionStatus: 'qr_ready',
      updateConfig: () => { updateConfigCalls += 1; },
      getInfo: () => ({
        sessionId,
        status: 'qr_ready',
        connectionStatus: 'qr_ready',
        isConnected: false,
        metadata: {},
        webhooks: [],
      }),
      connect: async () => {
        connectCalls += 1;
        throw new Error('connect should not restart an active QR session');
      },
    };

    manager.sessions.set(sessionId, fakeSession);
    try {
      const result = await manager.createSession(sessionId, { metadata: { test: true } });
      assert.strictEqual(result.success, true);
      assert.strictEqual(result.message, 'Session initialization already in progress');
      assert.strictEqual(connectCalls, 0);
      assert.strictEqual(updateConfigCalls, 1);
      assert.strictEqual(result.data.sessionId, sessionId);
      assert.strictEqual(result.data.connectionStatus, 'qr_ready');
    } finally {
      manager.sessions.delete(sessionId);
      manager.sessionSummaries.delete(sessionId);
      manager.runtimeAccess.delete(sessionId);
      if (previousSession) manager.sessions.set(sessionId, previousSession);
    }
  });

  await runTest('stale connecting runtime resets for fresh reconnect', async () => {
    await withRuntime(async (runtime) => {
      let ended = 0;
      runtime.socket = {
        end: () => {
          ended += 1;
        },
      };
      runtime.connectionStatus = 'connecting';
      runtime.connectionStartedAt = Date.now() - (5 * 60 * 1000);
      runtime.isConnected = false;
      runtime.writeConnectionLock();

      assert.strictEqual(runtime.isConnectingStale(), true);
      assert.strictEqual(runtime.recoverStaleConnecting('test'), true);
      assert.strictEqual(ended, 1);
      assert.strictEqual(runtime.socket, null);
      assert.strictEqual(runtime.connectionStatus, 'disconnected');
      assert.strictEqual(runtime.connectionStartedAt, null);
      assert.strictEqual(runtime.isConnected, false);
      assert.strictEqual(fs.existsSync(runtime.connectionLockPath), false);
      const event = runtime.db.prepare(`
        SELECT event_type, payload
        FROM ingest_events
        WHERE event_type = 'connection.stale_connecting.recovered'
        ORDER BY id DESC
        LIMIT 1
      `).get();
      assert.ok(event, 'expected stale recovery event to be retained');
      assert.match(event.payload, /"reason":"test"/);
    });
  });

  await runTest('session connect restarts stale connecting runtime', async () => {
    const sessionId = `codex_stale_connect_${process.pid}_${Date.now()}`;
    const previousSession = manager.sessions.get(sessionId);
    let connectCalls = 0;
    let recoverCalls = 0;
    const fakeSession = {
      sessionId,
      isConnected: false,
      connectPromise: null,
      connectionStatus: 'connecting',
      updateConfig: () => {},
      recoverStaleConnecting: () => {
        recoverCalls += 1;
        fakeSession.connectionStatus = 'disconnected';
        return true;
      },
      isConnectingStale: () => fakeSession.connectionStatus === 'connecting',
      getInfo: () => ({
        sessionId,
        status: fakeSession.connectionStatus,
        connectionStatus: fakeSession.connectionStatus,
        isConnected: false,
        metadata: {},
        webhooks: [],
      }),
      connect: async () => {
        connectCalls += 1;
        fakeSession.connectionStatus = 'connecting';
      },
    };

    manager.sessions.set(sessionId, fakeSession);
    try {
      const result = await manager.createSession(sessionId, { metadata: { test: true } });
      assert.strictEqual(result.success, true);
      assert.strictEqual(result.message, 'Session initialized');
      assert.strictEqual(recoverCalls, 1);
      assert.strictEqual(connectCalls, 1);
    } finally {
      manager.sessions.delete(sessionId);
      manager.sessionSummaries.delete(sessionId);
      manager.runtimeAccess.delete(sessionId);
      if (previousSession) manager.sessions.set(sessionId, previousSession);
    }
  });

  await runTest('session list hydrates stored sessions before background restore', async () => {
    const sessionId = 'test_restore_visible_session';
    const previousSummaries = manager.sessionSummaries;
    const previousSessions = manager.sessions;
    const previousRuntimeAccess = manager.runtimeAccess;
    const previousStorageReconciled = manager.storageReconciledWithDb;
    const previousListKnownSessionIds = manager.listKnownSessionIds;
    const previousLoadSummary = manager.loadSessionSummaryFromDisk;
    try {
      manager.sessionSummaries = new Map();
      manager.sessions = new Map();
      manager.runtimeAccess = new Map();
      manager.storageReconciledWithDb = true;
      manager.listKnownSessionIds = () => [sessionId];
      manager.loadSessionSummaryFromDisk = (id) => (id === sessionId ? {
        sessionId,
        status: 'disconnected',
        connectionStatus: 'disconnected',
        isConnected: false,
        phoneNumber: '8801887300993',
        name: 'Restored Session',
        user: { id: 1, username: 'skriaz', role: 'super_admin' },
      } : null);

      const sessions = manager.getAllSessions();
      assert.strictEqual(sessions.some((session) => session.sessionId === sessionId), true);
      assert.strictEqual(manager.sessionSummaries.has(sessionId), true);
    } finally {
      manager.sessionSummaries = previousSummaries;
      manager.sessions = previousSessions;
      manager.runtimeAccess = previousRuntimeAccess;
      manager.storageReconciledWithDb = previousStorageReconciled;
      manager.listKnownSessionIds = previousListKnownSessionIds;
      manager.loadSessionSummaryFromDisk = previousLoadSummary;
    }
  });

  await runTest('whatsapp API logs keep successful writes and failed reads only', async () => {
    assert.strictEqual(shouldKeepWhatsappApiLog({ method: 'GET', path: '/sessions' }), false);
    assert.strictEqual(shouldKeepWhatsappApiLog({ method: 'POST', path: '/chats/messages' }), false);
    assert.strictEqual(shouldKeepWhatsappApiLog({ method: 'POST', path: '/groups' }), false);
    assert.strictEqual(shouldKeepWhatsappApiLog({ method: 'POST', path: '/chats/profile-picture' }), false);
    assert.strictEqual(shouldKeepWhatsappApiLog({ method: 'POST', path: '/contacts/profile' }), false);
    assert.strictEqual(shouldKeepWhatsappApiLog({ method: 'DELETE', path: '/contacts/8801000000000@s.whatsapp.net' }), true);
    assert.strictEqual(shouldKeepWhatsappApiLog({ method: 'POST', path: '/chats/messages/sync-history' }), false);
    assert.strictEqual(shouldKeepWhatsappApiLog({ method: 'POST', path: '/groups/invite' }), false);
    assert.strictEqual(shouldKeepWhatsappApiLog({ method: 'POST', path: '/unknown/read-style-post' }), false);
    assert.strictEqual(shouldKeepWhatsappApiLog({ method: 'POST', path: '/send' }), true);
    assert.strictEqual(shouldKeepWhatsappApiLog({ method: 'POST', path: '/api/send' }), true);
    assert.strictEqual(shouldKeepWhatsappApiLog({ method: 'POST', path: '/status/send' }), true);
    assert.strictEqual(shouldKeepWhatsappApiLog({ method: 'POST', path: '/chats/mark-read' }), false);
    assert.strictEqual(shouldKeepWhatsappApiLog({ method: 'POST', path: '/chats/action', body: { action: 'markRead' } }), false);
    assert.strictEqual(shouldKeepWhatsappApiLog({ method: 'POST', path: '/chats/action', body: { action: 'archive' } }), true);
    assert.strictEqual(shouldKeepWhatsappApiLog({ method: 'POST', path: '/chats/presence' }), false);
    assert.strictEqual(shouldKeepWhatsappApiLog({ method: 'POST', path: '/business/products' }), true);
    assert.strictEqual(shouldKeepWhatsappApiLog({ method: 'POST', path: '/communities/participants' }), true);
    assert.strictEqual(shouldKeepWhatsappApiLog({ method: 'POST', path: '/groups/settings' }), true);
    assert.strictEqual(shouldKeepWhatsappApiLog({ method: 'PATCH', path: '/sessions/session_test/config' }), true);
    assert.strictEqual(shouldLogWhatsappRequest({ method: 'POST', path: '/chats/overview' }, 200, 1200), false);
    assert.strictEqual(shouldLogWhatsappRequest({ method: 'POST', path: '/chats/overview', headers: { 'x-api-key': 'external-api-key-value' } }, 200, 1200), true);
    assert.strictEqual(isExternalWhatsappApiRequest({ headers: { 'x-api-key': 'external-api-key-value' }, loginSessionId: null }), true);
    assert.strictEqual(isExternalWhatsappApiRequest({ headers: { 'x-api-key': 'external-api-key-value', 'x-user-token': 'dashboard-token' }, loginSessionId: 9 }), false);
    assert.strictEqual(shouldLogWhatsappRequest({ method: 'POST', path: '/chats/overview' }, 500, 20), true);
    assert.strictEqual(shouldKeepWhatsappApiLogRow({ method: 'POST', path: '/chats/profile-picture', status: 200 }), false);
    assert.strictEqual(shouldKeepWhatsappApiLogRow({ method: 'POST', path: '/chats/profile-picture', status: 200, api_key: 'external-api-key-value', login_session_id: null }), true);
    assert.strictEqual(shouldKeepWhatsappApiLogRow({ method: 'POST', path: '/chats/profile-picture', status: 500 }), true);
  });

  await runTest('automation pending context invalidates when the sender starts a new topic', async () => {
    await withPendingContextDb(async () => {
      await withRuntime(async (runtime) => {
        const flowId = 91001;
        const scope = {
          chatId: '8801000000000@s.whatsapp.net',
          sender: '8801000000000@s.whatsapp.net',
          phone: '8801000000000',
        };
        const pending = {
          flowId,
          route: 'ask_followup',
          type: 'blood_request',
          responseJson: {
            route: 'ask_followup',
            type: 'blood_request',
            data: { bloodGroup: 'O Positive' },
            missing: { fields: ['hospital', 'location', 'required_date'], count: 3 },
            reply: 'Which hospital, location, and date should I use?',
          },
          data: { bloodGroup: 'O Positive' },
          missing: { fields: ['hospital', 'location', 'required_date'], count: 3 },
          originalText: 'Need O positive blood urgently',
        };

        runtime.saveAutomationPendingContext(flowId, scope, pending);
        const followup = runtime.getAutomationPendingContext(flowId, {
          ...scope,
          text: 'Tomorrow at Square Hospital in Dhaka',
        });
        assert.ok(followup, 'answer-like follow-up should keep the pending context');

        runtime.saveAutomationPendingContext(flowId, scope, pending);
        const nextTopic = runtime.getAutomationPendingContext(flowId, {
          ...scope,
          text: 'I want to apply for association membership this week. What documents are needed?',
        });
        assert.strictEqual(nextTopic, null, 'standalone membership request should invalidate blood-search context');

        const afterInvalidation = runtime.getAutomationPendingContext(flowId, {
          ...scope,
          text: 'tomorrow',
        });
        assert.strictEqual(afterInvalidation, null, 'invalidated pending context should be removed from storage');

        runtime.saveAutomationPendingContext(flowId, scope, pending);
        const shortNewTopic = runtime.getAutomationPendingContext(flowId, {
          ...scope,
          text: 'job circular?',
        });
        assert.strictEqual(shortNewTopic, null, 'short standalone new topic should not inherit stale pending context');
      });
    });
  });

  await runTest('automation pending context clears after a consumed branch completes', async () => {
    await withPendingContextDb(async () => {
      await withRuntime(async (runtime) => {
        const flowId = 91002;
        const scope = {
          chatId: '8801000000001@s.whatsapp.net',
          sender: '8801000000001@s.whatsapp.net',
          phone: '8801000000001',
        };
        runtime.saveAutomationPendingContext(flowId, scope, {
          flowId,
          route: 'ask_followup',
          type: 'blood_request',
          responseJson: {
            route: 'ask_followup',
            type: 'blood_request',
            missing: { fields: ['location'], count: 1 },
          },
          missing: { fields: ['location'], count: 1 },
          originalText: 'Need B positive blood',
        });
        const pending = runtime.getAutomationPendingContext(flowId, { ...scope, text: 'Mirpur' });
        assert.ok(pending, 'pending context should be available before branch completion');

        runtime.syncAutomationPendingContext(flowId, { ...scope, text: 'Mirpur', pendingContext: pending }, [
          { nodeType: 'action_send', pass: true, producedOutputs: { sentCount: 1 } },
        ]);

        assert.strictEqual(
          runtime.getAutomationPendingContext(flowId, { ...scope, text: 'Mirpur' }),
          null,
          'successful completion target should clear consumed pending context',
        );
      });
    });
  });

  await runTest('automation clear follow-up action invalidates pending context on demand', async () => {
    await withPendingContextDb(async () => {
      await withRuntime(async (runtime) => {
        const flowId = 91003;
        const scope = {
          chatId: '8801000000002@s.whatsapp.net',
          sender: '8801000000002@s.whatsapp.net',
          phone: '8801000000002',
          text: 'Mirpur',
        };
        runtime.saveAutomationPendingContext(flowId, { ...scope, contextKey: 'blood_request' }, {
          flowId,
          route: 'ask_followup',
          type: 'blood_request',
          responseJson: {
            route: 'ask_followup',
            type: 'blood_request',
            missing: { fields: ['location'], count: 1 },
          },
          missing: { fields: ['location'], count: 1 },
          originalText: 'Need AB positive blood',
        });
        runtime.saveAutomationPendingContext(flowId, { ...scope, contextKey: 'membership' }, {
          flowId,
          route: 'ask_followup',
          type: 'membership_help',
          responseJson: {
            route: 'ask_followup',
            type: 'membership_help',
            missing: { fields: ['batch'], count: 1 },
          },
          missing: { fields: ['batch'], count: 1 },
          originalText: 'Need membership help',
        });
        const beforeContexts = runtime.getAutomationPendingContexts(flowId, scope);
        assert.strictEqual(Boolean(beforeContexts.blood_request), true);
        assert.strictEqual(Boolean(beforeContexts.membership), true);

        const definition = {
          settings: { context: { key: 'blood_request', ttlMinutes: 7 } },
          nodes: [
            { id: 'incoming', type: 'trigger_incoming_message', data: {} },
            { id: 'clear_followup', type: 'action_clear_pending_context', data: { label: 'Clear Follow-up' } },
          ],
          edges: [
            { from: 'incoming', to: 'clear_followup' },
          ],
        };
        const result = await runtime.runAutomationFlow(
          { id: flowId, name: 'Clear Follow-up Test' },
          definition,
          'trigger_incoming_message',
          scope,
          { source: 'test' },
        );
        const clearExecution = result.executions.find((entry) => entry.nodeId === 'clear_followup');

        assert.strictEqual(clearExecution?.pass, true);
        assert.strictEqual(clearExecution?.producedOutputs?.cleared, true);
        assert.strictEqual(clearExecution?.producedOutputs?.flowId, flowId);
        assert.strictEqual(clearExecution?.producedOutputs?.contextKey, 'blood_request');
        assert.strictEqual(
          runtime.getAutomationPendingContext(flowId, { ...scope, contextKey: 'blood_request' }),
          null,
          'clear follow-up action should remove the pending context row',
        );
        assert.ok(
          runtime.getAutomationPendingContext(flowId, { ...scope, contextKey: 'membership' }),
          'clear follow-up action should leave other context keys intact',
        );

        runtime.saveAutomationPendingContext(flowId, { ...scope, contextKey: 'support_ticket' }, {
          flowId,
          route: 'ask_followup',
          type: 'support_ticket',
          responseJson: {
            route: 'ask_followup',
            type: 'support_ticket',
            missing: { fields: ['topic'], count: 1 },
          },
          missing: { fields: ['topic'], count: 1 },
          originalText: 'Need support',
        });
        const otherScope = {
          chatId: '8801000000099@s.whatsapp.net',
          sender: '8801000000099@s.whatsapp.net',
          phone: '8801000000099',
          text: 'Keep this',
        };
        runtime.saveAutomationPendingContext(flowId, { ...otherScope, contextKey: 'support_ticket' }, {
          flowId,
          route: 'ask_followup',
          type: 'support_ticket',
          responseJson: {
            route: 'ask_followup',
            type: 'support_ticket',
            missing: { fields: ['topic'], count: 1 },
          },
          missing: { fields: ['topic'], count: 1 },
          originalText: 'Need support',
        });

        const clearAllDefinition = {
          settings: { context: { key: 'blood_request', ttlMinutes: 7 } },
          nodes: [
            { id: 'incoming', type: 'trigger_incoming_message', data: {} },
            { id: 'clear_followup', type: 'action_clear_pending_context', data: { label: 'Clear Follow-up', clearMode: 'all' } },
          ],
          edges: [
            { from: 'incoming', to: 'clear_followup' },
          ],
        };
        const clearAllResult = await runtime.runAutomationFlow(
          { id: flowId, name: 'Clear All Follow-ups Test' },
          clearAllDefinition,
          'trigger_incoming_message',
          scope,
          { source: 'test' },
        );
        const clearAllExecution = clearAllResult.executions.find((entry) => entry.nodeId === 'clear_followup');
        assert.strictEqual(clearAllExecution?.pass, true);
        assert.strictEqual(clearAllExecution?.producedOutputs?.clearMode, 'all');
        assert.strictEqual(clearAllExecution?.producedOutputs?.contextKey, '*');
        assert.strictEqual(clearAllExecution?.producedOutputs?.clearedCount, 2);
        assert.deepStrictEqual(
          runtime.getAutomationPendingContexts(flowId, scope),
          {},
          'clear all should remove every pending context for the current chat and sender',
        );
        assert.ok(
          runtime.getAutomationPendingContext(flowId, { ...otherScope, contextKey: 'support_ticket' }),
          'clear all should not remove pending contexts for another chat or sender',
        );
      });
    });
  });

  await runTest('automation pending context uses typed keys and selects best follow-up match', async () => {
    await withPendingContextDb(async () => {
      await withRuntime(async (runtime) => {
        const flowId = 91004;
        const scope = {
          chatId: '8801000000004@s.whatsapp.net',
          sender: '8801000000004@s.whatsapp.net',
          phone: '8801000000004',
          contextKey: 'bot_service',
          contextTtlMinutes: 45,
        };

        runtime.syncAutomationPendingContext(flowId, { ...scope, text: 'Need O positive blood' }, [
          {
            nodeType: 'action_ai',
            nodeId: 'ai_understand',
            producedOutputs: {
              aiType: 'blood_request',
              responseJson: {
                route: 'ask_followup',
                type: 'blood_request',
                data: { bloodGroup: 'O Positive' },
                missing: { fields: ['hospital', 'location', 'required_date'], count: 3 },
                reply: 'Please share hospital, location, and date.',
              },
            },
          },
        ]);
        runtime.syncAutomationPendingContext(flowId, { ...scope, text: 'Need membership help' }, [
          {
            nodeType: 'action_ai',
            nodeId: 'ai_understand',
            producedOutputs: {
              aiType: 'membership_help',
              responseJson: {
                route: 'ask_followup',
                type: 'membership_help',
                data: {},
                missing: { fields: ['batch'], count: 1 },
                reply: 'Please share your batch.',
              },
            },
          },
        ]);

        const contexts = runtime.getAutomationPendingContexts(flowId, { ...scope, text: 'Square Hospital Dhaka tomorrow' });
        assert.ok(contexts['bot_service:blood_request'], 'blood request should be saved under typed context key');
        assert.ok(contexts['bot_service:membership_help'], 'membership request should be saved under typed context key');

        const selected = runtime.getAutomationPendingContext(flowId, { ...scope, text: 'Square Hospital Dhaka tomorrow', allowPendingContextFallback: true });
        assert.strictEqual(selected?.contextKey, 'bot_service:blood_request');
        assert.strictEqual(selected?.type, 'blood_request');

        runtime.syncAutomationPendingContext(flowId, { ...scope, text: 'Need membership registration help', pendingContext: selected }, [
          {
            nodeType: 'action_ai',
            nodeId: 'ai_understand',
            producedOutputs: {
              aiType: 'membership_help',
              responseJson: {
                route: 'organisation_service',
                type: 'membership_help',
                contextAction: 'new_topic',
                data: { service: 'membership' },
                missing: { fields: [], count: 0 },
              },
            },
          },
          { nodeType: 'action_send', pass: true, producedOutputs: { sentCount: 1 } },
        ]);

        const afterNewTopic = runtime.getAutomationPendingContexts(flowId, scope);
        assert.strictEqual(Boolean(afterNewTopic['bot_service:blood_request']), true, 'new topic completion should not clear the selected unrelated context');
        assert.strictEqual(Boolean(afterNewTopic['bot_service:membership_help']), true, 'new topic completion should keep other typed contexts');

        runtime.syncAutomationPendingContext(flowId, { ...scope, text: 'Square Hospital Dhaka tomorrow', pendingContext: selected }, [
          {
            nodeType: 'action_ai',
            nodeId: 'ai_understand',
            producedOutputs: {
              aiType: 'blood_request',
              responseJson: {
                route: 'blood_search',
                type: 'blood_request',
                contextAction: 'use_pending',
                data: { bloodGroup: 'O Positive', hospital: 'Square Hospital', location: 'Dhaka', required_date: 'tomorrow' },
                missing: { fields: [], count: 0 },
              },
            },
          },
          { nodeType: 'action_send', pass: true, producedOutputs: { sentCount: 1 } },
        ]);

        const remaining = runtime.getAutomationPendingContexts(flowId, { ...scope, text: 'Need membership help' });
        assert.strictEqual(Boolean(remaining['bot_service:blood_request']), false, 'completed typed blood context should clear');
        assert.strictEqual(Boolean(remaining['bot_service:membership_help']), true, 'unrelated typed context should remain');
      });
    });
  });

  await runTest('automation blood AI normalization keeps blood fields in data and removes hospital ask', async () => {
    await withRuntime(async (runtime) => {
      const completed = runtime.normalizeAutomationAiResponseJson({
        route: 'ask_followup',
        type: '',
        bloodGroup: 'O+',
        service: '',
        data: { hospital: 'Dhaka Medical', location: 'Dhaka', required_date: 'Today' },
        missing: { fields: ['type', 'service', 'hospital', 'location', 'required_date'], count: 5 },
        reply: 'Please provide type, service, hospital, location and required date.',
      }, {
        text: 'Dhaka Medical, Dhaka, Today',
        pendingType: 'blood_request',
        pendingData: { bloodGroup: 'O Positive' },
      });
      assert.strictEqual(completed.route, 'blood_search');
      assert.strictEqual(completed.type, 'blood_request');
      assert.strictEqual(Object.prototype.hasOwnProperty.call(completed, 'bloodGroup'), false);
      assert.strictEqual(completed.data.bloodGroup, 'O Positive');
      assert.strictEqual(completed.data.location, 'Dhaka');
      assert.strictEqual(completed.data.required_date, 'Today');
      assert.deepStrictEqual(completed.missing, { fields: [], count: 0 });
      assert.strictEqual(completed.contextAction, 'use_pending');

      const followup = runtime.normalizeAutomationAiResponseJson({
        route: 'ask_followup',
        type: '',
        bloodGroup: 'A-',
        service: '',
        data: {},
        missing: { fields: ['type', 'service', 'hospital'], count: 3 },
        reply: 'What type of service? Hospital?',
      }, { text: 'A-' });
      assert.strictEqual(followup.route, 'ask_followup');
      assert.strictEqual(followup.type, 'blood_request');
      assert.strictEqual(Object.prototype.hasOwnProperty.call(followup, 'bloodGroup'), false);
      assert.strictEqual(followup.data.bloodGroup, 'A Negative');
      assert.deepStrictEqual(followup.missing, { fields: ['location', 'required_date'], count: 2 });
      assert.ok(!/type|service|hospital/i.test(followup.reply));
      assert.ok(/location/i.test(followup.reply));
      assert.ok(/date/i.test(followup.reply));

      const splitQuestionRepair = runtime.normalizeAutomationAiResponseJson({
        route: 'ask_followup',
        type: 'blood_request',
        data: { bloodGroup: 'O Positive' },
        missing: { fields: ['location', 'required_date'], count: 2 },
        reply: 'Could you please provide a location?',
      }, { text: 'Need O+ blood' });
      assert.strictEqual(splitQuestionRepair.route, 'ask_followup');
      assert.deepStrictEqual(splitQuestionRepair.missing, { fields: ['location', 'required_date'], count: 2 });
      assert.ok(/\blocation\b/i.test(splitQuestionRepair.reply));
      assert.ok(/\bdate\b/i.test(splitQuestionRepair.reply));
    });
  });

  await runTest('automation AI module builds compact tool payload without hand prompt', async () => {
    await withRuntime(async (runtime) => {
      const request = runtime.buildAutomationAiModuleRequest({
        text: '  Need O+ blood   tomorrow in   Dhaka.  ',
        chatId: '8801000000000@s.whatsapp.net',
        sender: '8801999999999@s.whatsapp.net',
        pendingContext: {
          route: 'ask_followup',
          type: 'blood_request',
          responseJson: { data: { bloodGroup: 'O Positive' }, missing: { fields: ['location'], count: 1 } },
          rawMessage: { message: 'this should not be sent to AI context' },
        },
        task: 'Classify and fill blood request fields.',
        schema: '{"route":"string","type":"string","data":"object","missing":"object","reply":"string"}',
        transform: 'trim, normalize_whitespace',
        aiTools: 'context, compact, memory, transform, schema',
      });

      assert.ok(request.prompt.includes('"task":"Classify and fill blood request fields."'));
      assert.ok(request.prompt.includes('"Need O+ blood tomorrow in Dhaka."'));
      assert.strictEqual(request.responseFormat, 'json');
      assert.strictEqual(request.module.mode, 'understand');
      assert.deepStrictEqual(request.module.transform, ['trim', 'normalize_whitespace']);
      assert.strictEqual(request.transformedText, 'Need O+ blood tomorrow in Dhaka.');
      assert.ok(request.memorySummary.responseJson);
      assert.ok(request.module.promptTokensEstimate > 0);
      assert.strictEqual(request.module.promptBudgetChars, 6000);
      assert.ok(!request.prompt.includes('this should not be sent'));
    });
  });

  await runTest('automation AI module budgets prompt tokens while preserving reliable contract', async () => {
    await withRuntime(async (runtime) => {
      const noisyContext = {};
      for (let index = 0; index < 60; index += 1) {
        noisyContext[`field_${index}`] = `Long context value ${index} `.repeat(30);
      }
      noisyContext.rawMessage = { message: 'raw should not leak into compact prompt' };
      const request = runtime.buildAutomationAiModuleRequest({
        text: 'Need urgent help with membership login',
        context: noisyContext,
        memory: { previous: 'Need membership support '.repeat(80) },
        task: 'Classify request and return route/type/reply.',
        schema: 'route:string\ntype:string\nreply:string',
        aiTools: 'context,memory,schema',
        promptBudgetChars: 1400,
        contextBudgetChars: 450,
        memoryBudgetChars: 280,
      });

      assert.strictEqual(request.responseFormat, 'json');
      assert.ok(request.prompt.length <= 1400);
      assert.ok(request.prompt.includes('Return one JSON object'));
      assert.ok(request.prompt.includes('"schema"'));
      assert.ok(request.module.truncated);
      assert.ok(request.module.promptTokensEstimate <= Math.ceil(1400 / 4));
      assert.ok(request.module.contextChars <= 700);
      assert.ok(!request.prompt.includes('raw should not leak'));
    });
  });

  await runTest('automation AI response parser repairs common LLM JSON wrappers', async () => {
    await withRuntime(async (runtime) => {
      const fenced = runtime.parseAutomationAiResponseText([
        'Sure, here is the result:',
        '```json',
        "{ route: 'ask_followup', type: 'membership_help', reply: 'Please share your batch.', missing: { fields: ['batch',], count: 1, }, }",
        '```',
      ].join('\n'));
      assert.deepStrictEqual(fenced, {
        route: 'ask_followup',
        type: 'membership_help',
        reply: 'Please share your batch.',
        missing: { fields: ['batch'], count: 1 },
      });

      const arrayWrapped = runtime.parseAutomationAiResponseText('Before [{"type":"job_search",},] after');
      assert.deepStrictEqual(arrayWrapped, [{ type: 'job_search' }]);
      assert.strictEqual(runtime.parseAutomationAiResponseText('plain text only', null), null);
    });
  });

  await runTest('automation AI response normalization stabilizes provider-shaped JSON', async () => {
    await withRuntime(async (runtime) => {
      const arrayResponse = runtime.normalizeAutomationAiResponseJson([
        {
          intent: 'membership_help',
          message: 'Please share your batch.',
          missingFields: 'batch, phone',
        },
      ], { text: 'Need membership help' });
      assert.strictEqual(arrayResponse.route, 'organisation_service');
      assert.strictEqual(arrayResponse.type, 'membership_help');
      assert.strictEqual(arrayResponse.reply, 'Please share your batch.');
      assert.deepStrictEqual(arrayResponse.missing, { fields: [], count: 0 });
      assert.deepStrictEqual(arrayResponse.data, {});

      const nestedResponse = runtime.normalizeAutomationAiResponseJson({
        result: {
          route: 'ask_followup',
          aiType: 'blood_request',
          bloodGroup: 'B+',
          missing: ['location', 'required_date'],
          text: 'Please share location and date.',
        },
      }, {
        text: 'Need B+ blood',
        pendingData: { requester: 'Riaz' },
      });
      assert.strictEqual(nestedResponse.route, 'ask_followup');
      assert.strictEqual(nestedResponse.type, 'blood_request');
      assert.strictEqual(nestedResponse.data.bloodGroup, 'B Positive');
      assert.strictEqual(nestedResponse.data.requester, 'Riaz');
      assert.deepStrictEqual(nestedResponse.missing, { fields: ['location', 'required_date'], count: 2 });
      assert.match(nestedResponse.reply, /location/i);
    });
  });

  await runTest('automation AI provider response extraction handles common LLM shapes', async () => {
    await withRuntime(async (runtime) => {
      assert.strictEqual(runtime.extractAutomationAiProviderText({
        choices: [{ message: { content: '{"route":"general_reply"}' } }],
      }), '{"route":"general_reply"}');
      assert.strictEqual(runtime.extractAutomationAiProviderText({
        result: { response: '{"route":"cloudflare"}' },
      }), '{"route":"cloudflare"}');
      assert.strictEqual(runtime.extractAutomationAiProviderText({
        output_text: '{"route":"responses"}',
      }), '{"route":"responses"}');
      assert.strictEqual(runtime.extractAutomationAiProviderText({
        output: [
          { content: [{ type: 'output_text', text: '{"route":"parts"}' }] },
        ],
      }), '{"route":"parts"}');
    });
  });

  await runTest('automation AI wraps JSON-mode plain text as reply fallback', async () => {
    await withRuntime(async (runtime) => {
      const fallback = runtime.normalizeAutomationAiResponseJson(
        runtime.buildAutomationPlainTextAiFallback('Please share your membership batch.', {}),
        { text: 'Need membership help' },
      );
      assert.strictEqual(fallback.route, 'organisation_service');
      assert.strictEqual(fallback.type, 'membership_help');
      assert.strictEqual(fallback.reply, 'Please share your membership batch.');
      assert.strictEqual(fallback.aiJsonFallback, true);
      assert.deepStrictEqual(fallback.missing, { fields: [], count: 0 });

      const pendingFallback = runtime.normalizeAutomationAiResponseJson(
        runtime.buildAutomationPlainTextAiFallback('Please share the location.', { pendingType: 'blood_request' }),
        { text: 'Need O+ blood', pendingType: 'blood_request', pendingData: { bloodGroup: 'O Positive' } },
      );
      assert.strictEqual(pendingFallback.route, 'ask_followup');
      assert.strictEqual(pendingFallback.type, 'blood_request');
      assert.strictEqual(pendingFallback.aiJsonFallback, true);
      assert.strictEqual(pendingFallback.data.bloodGroup, 'O Positive');
      assert.match(pendingFallback.reply, /location/i);
    });
  });

  await runTest('automation AI module validation accepts structured task instead of prompt', async () => {
    const definition = automationRoutes._test.normalizeFlowDefinition({
      nodes: [
        { id: 'incoming', type: 'trigger_incoming_message', data: { label: 'Incoming' } },
        {
          id: 'understand',
          type: 'action_ai_module',
          data: {
            label: 'Understand',
            apiKey: 'test-key',
            task: 'Classify request',
            schema: 'route:string\ntype:string\nreply:string',
          },
        },
      ],
      edges: [{ from: 'incoming', to: 'understand' }],
    });
    assert.deepStrictEqual(automationRoutes._test.validateAutomationDefinition(definition), []);
    const fields = automationRoutes._test.flowNodeFields('action_ai_module', definition.nodes[1].data);
    assert.ok(fields.includes('aiModule'));
    assert.ok(fields.includes('promptChars'));
    assert.ok(fields.includes('promptTokensEstimate'));
  });

  await runTest('automation AI memory node compacts saved context for module tools', async () => {
    await withPendingContextDb(async () => {
      await withRuntime(async (runtime) => {
        const flowId = 91101;
        const scope = {
          flowId,
          chatId: '8801000000101@s.whatsapp.net',
          sender: '8801000000101@s.whatsapp.net',
          phone: '8801000000101',
        };
        runtime.saveAutomationPendingContext(flowId, { ...scope, contextKey: 'blood_request' }, {
          flowId,
          route: 'ask_followup',
          type: 'blood_request',
          responseJson: {
            route: 'ask_followup',
            type: 'blood_request',
            data: { bloodGroup: 'O Positive' },
            missing: { fields: ['location'], count: 1 },
            reply: 'Which location should I use?',
          },
          data: { bloodGroup: 'O Positive' },
          missing: { fields: ['location'], count: 1 },
          originalText: 'Need O positive blood',
          rawMessage: { message: 'raw should stay out of compact memory' },
        });
        runtime.saveAutomationPendingContext(flowId, { ...scope, contextKey: 'membership' }, {
          flowId,
          route: 'ask_followup',
          type: 'membership_help',
          responseJson: {
            route: 'ask_followup',
            type: 'membership_help',
            missing: { fields: ['batch'], count: 1 },
          },
          missing: { fields: ['batch'], count: 1 },
          originalText: 'Need membership help',
        });

        const result = await runtime.executeAutomationNode({
          id: 'memory',
          type: 'action_ai_memory',
          data: {
            label: 'AI Memory',
            contextKey: 'blood_request',
            memoryMode: 'all',
            text: '  Dhaka   tomorrow  ',
            transform: 'trim, normalize_whitespace',
          },
        }, scope, {});

        assert.strictEqual(result.pass, true);
        assert.strictEqual(result.producedOutputs.hasMemory, true);
        assert.strictEqual(result.producedOutputs.memoryType, 'blood_request');
        assert.strictEqual(result.producedOutputs.memoryRoute, 'ask_followup');
        assert.strictEqual(result.producedOutputs.memoryContextKey, 'blood_request');
        assert.strictEqual(result.producedOutputs.memoryCount, 2);
        assert.strictEqual(result.producedOutputs.transformedText, 'Dhaka tomorrow');
        assert.deepStrictEqual(result.producedOutputs.memoryData, { bloodGroup: 'O Positive' });
        assert.ok(result.producedOutputs.memoryContexts.membership);
        assert.ok(!JSON.stringify(result.producedOutputs.memorySummary).includes('raw should stay out'));

        const request = runtime.buildAutomationAiModuleRequest({
          ...scope,
          text: 'Dhaka tomorrow',
          task: 'Use the saved follow-up memory to continue the request.',
          aiTools: 'context,memory,schema',
          schema: 'route:string\ntype:string\nreply:string',
          memorySummary: result.producedOutputs.memorySummary,
        });
        assert.ok(request.prompt.includes('O Positive'));
        assert.ok(!request.prompt.includes('raw should stay out'));
      });
    });
  });

  await runTest('automation AI memory node validates without provider settings', async () => {
    const definition = automationRoutes._test.normalizeFlowDefinition({
      nodes: [
        { id: 'incoming', type: 'trigger_incoming_message', data: { label: 'Incoming' } },
        { id: 'memory', type: 'action_ai_memory', data: { label: 'AI Memory', memoryMode: 'current' } },
      ],
      edges: [{ from: 'incoming', to: 'memory' }],
    });
    assert.deepStrictEqual(automationRoutes._test.validateAutomationDefinition(definition), []);
    const fields = automationRoutes._test.flowNodeFields('action_ai_memory', definition.nodes[1].data);
    assert.ok(fields.includes('memorySummary'));
    assert.ok(fields.includes('hasMemory'));
  });

  await runTest('automation AI context node compacts runtime context for module tools', async () => {
    await withRuntime(async (runtime) => {
      const result = await runtime.executeAutomationNode({
        id: 'context',
        type: 'action_ai_context',
        data: {
          label: 'AI Context',
          includeFields: 'text,chatId,sender,pendingData,rawMessage',
          excludeFields: 'sender',
          text: '  Need   support  ',
          transform: 'trim, normalize_whitespace',
        },
      }, {
        text: 'Need support',
        chatId: '8801000000201@s.whatsapp.net',
        sender: '8801000000201@s.whatsapp.net',
        pendingData: { ticket: 'login' },
        rawMessage: { message: 'raw should stay out of compact context' },
      }, {});

      assert.strictEqual(result.pass, true);
      assert.strictEqual(result.producedOutputs.hasContext, true);
      assert.strictEqual(result.producedOutputs.transformedText, 'Need support');
      assert.strictEqual(result.producedOutputs.contextJson.chatId, '8801000000201@s.whatsapp.net');
      assert.deepStrictEqual(result.producedOutputs.contextJson.pendingData, { ticket: 'login' });
      assert.strictEqual(Object.prototype.hasOwnProperty.call(result.producedOutputs.contextJson, 'sender'), false);
      assert.ok(!result.producedOutputs.compactText.includes('raw should stay out'));

      const request = runtime.buildAutomationAiModuleRequest({
        text: result.producedOutputs.transformedText,
        compactData: result.producedOutputs.compactData,
        task: 'Use compact context to route the request.',
        schema: 'route:string\ntype:string',
        aiTools: 'context,schema',
      });
      assert.ok(request.prompt.includes('login'));
      assert.ok(!request.prompt.includes('raw should stay out'));
    });
  });

  await runTest('automation AI context node validates without provider settings', async () => {
    const definition = automationRoutes._test.normalizeFlowDefinition({
      nodes: [
        { id: 'incoming', type: 'trigger_incoming_message', data: { label: 'Incoming' } },
        { id: 'context', type: 'action_ai_context', data: { label: 'AI Context', includeFields: 'text,chatId' } },
      ],
      edges: [{ from: 'incoming', to: 'context' }],
    });
    assert.deepStrictEqual(automationRoutes._test.validateAutomationDefinition(definition), []);
    const fields = automationRoutes._test.flowNodeFields('action_ai_context', definition.nodes[1].data);
    assert.ok(fields.includes('contextJson'));
    assert.ok(fields.includes('compactData'));
  });

  await runTest('automation AI transform node normalizes text and compacts context without provider', async () => {
    await withRuntime(async (runtime) => {
      const result = await runtime.executeAutomationNode({
        id: 'transform',
        type: 'action_ai_transform',
        data: {
          label: 'AI Transform',
          text: '  HELP   Me with https://example.com Membership  ',
          transform: 'trim, normalize_whitespace, lowercase, strip_urls',
          context: {
            text: 'large context',
            rawMessage: { message: 'raw should stay out of compact context' },
            nested: { keep: 'yes' },
          },
          maxString: 120,
        },
      }, {}, {});

      assert.strictEqual(result.pass, true);
      assert.strictEqual(result.producedOutputs.text, 'help me with membership');
      assert.strictEqual(result.producedOutputs.transformedText, 'help me with membership');
      assert.deepStrictEqual(result.producedOutputs.transformRules, ['trim', 'normalize_whitespace', 'lowercase', 'strip_urls']);
      assert.strictEqual(result.producedOutputs.compactData.nested.keep, 'yes');
      assert.ok(!result.producedOutputs.compactText.includes('raw should stay out'));

      const request = runtime.buildAutomationAiModuleRequest({
        text: result.producedOutputs.text,
        compactData: result.producedOutputs.compactData,
        task: 'Route the normalized request.',
        schema: 'route:string\ntype:string',
        aiTools: 'context,schema',
      });
      assert.ok(request.prompt.includes('help me with membership'));
      assert.ok(request.prompt.includes('large context'));
      assert.ok(!request.prompt.includes('https://example.com'));
    });
  });

  await runTest('automation AI transform node validates without provider settings', async () => {
    const definition = automationRoutes._test.normalizeFlowDefinition({
      nodes: [
        { id: 'incoming', type: 'trigger_incoming_message', data: { label: 'Incoming' } },
        { id: 'transform', type: 'action_ai_transform', data: { label: 'AI Transform', transform: 'trim' } },
      ],
      edges: [{ from: 'incoming', to: 'transform' }],
    });
    assert.deepStrictEqual(automationRoutes._test.validateAutomationDefinition(definition), []);
    const fields = automationRoutes._test.flowNodeFields('action_ai_transform', definition.nodes[1].data);
    assert.ok(fields.includes('transformedText'));
    assert.ok(fields.includes('compactData'));
  });

  await runTest('automation AI schema node builds reusable output contract for module tools', async () => {
    await withRuntime(async (runtime) => {
      const result = await runtime.executeAutomationNode({
        id: 'schema',
        type: 'action_ai_schema',
        data: {
          label: 'AI Schema',
          outputFields: 'route:string\ntype:string\nreply:string\nmissing:object',
          requiredFields: 'route,type,reply',
        },
      }, {}, {});

      assert.strictEqual(result.pass, true);
      assert.strictEqual(result.producedOutputs.hasSchema, true);
      assert.strictEqual(result.producedOutputs.responseFormat, 'json');
      assert.strictEqual(result.producedOutputs.schemaJson.type, 'object');
      assert.strictEqual(result.producedOutputs.schemaJson.properties.route.type, 'string');
      assert.deepStrictEqual(result.producedOutputs.requiredFields, ['route', 'type', 'reply']);

      const request = runtime.buildAutomationAiModuleRequest({
        text: 'Need help with membership',
        task: 'Route this request.',
        schemaJson: result.producedOutputs.schemaJson,
        aiTools: 'context,schema',
      });
      assert.strictEqual(request.responseFormat, 'json');
      assert.ok(request.prompt.includes('"required"'));
      assert.ok(request.prompt.includes('"route"'));
    });
  });

  await runTest('automation AI schema node validates without provider settings', async () => {
    const definition = automationRoutes._test.normalizeFlowDefinition({
      nodes: [
        { id: 'incoming', type: 'trigger_incoming_message', data: { label: 'Incoming' } },
        { id: 'schema', type: 'action_ai_schema', data: { label: 'AI Schema', outputFields: 'route:string' } },
      ],
      edges: [{ from: 'incoming', to: 'schema' }],
    });
    assert.deepStrictEqual(automationRoutes._test.validateAutomationDefinition(definition), []);
    const fields = automationRoutes._test.flowNodeFields('action_ai_schema', definition.nodes[1].data);
    assert.ok(fields.includes('schemaJson'));
    assert.ok(fields.includes('responseFormat'));
  });

  await runTest('automation AI dry run previews module and promptless generate without provider key', async () => {
    const definition = automationRoutes._test.normalizeFlowDefinition({
      nodes: [
        { id: 'incoming', type: 'trigger_incoming_message', data: { label: 'Incoming' } },
        {
          id: 'understand',
          type: 'action_ai_module',
          data: {
            label: 'Understand',
            aiDryRun: 'true',
            task: 'Preview request',
            schema: 'route:string\ntype:string',
            text: '{text}',
          },
        },
      ],
      edges: [{ from: 'incoming', to: 'understand' }],
    });
    assert.deepStrictEqual(automationRoutes._test.validateAutomationDefinition(definition), []);

    await withRuntime(async (runtime) => {
      const result = await runtime.executeAutomationNode(definition.nodes[1], { text: 'Need membership help' }, {});
      assert.strictEqual(result.pass, true);
      assert.strictEqual(result.producedOutputs.aiDryRun, true);
      assert.match(result.producedOutputs.aiPrompt, /Preview request/);
      assert.strictEqual(result.producedOutputs.aiPreview.responseFormat, 'json');
      assert.ok(!result.producedOutputs.error);

      const generateResult = await runtime.executeAutomationNode({
        id: 'ai',
        type: 'action_ai_generate',
        data: {
          label: 'AI',
          aiDryRun: 'true',
          task: 'Classify request',
          schema: 'route:string\ntype:string',
          text: '{text}',
        },
      }, { text: 'Need membership help' }, {});
      assert.strictEqual(generateResult.pass, true);
      assert.strictEqual(generateResult.producedOutputs.aiDryRun, true);
      assert.match(generateResult.producedOutputs.aiPreview.prompt, /Need membership help/);
      assert.ok(generateResult.stages.some((stage) => stage.stage === 'prepare_ai_request' && stage.status === 'skipped'));
    });
  });

  await runTest('automation AI generate can use module fields when prompt is omitted', async () => {
    await withRuntime(async (runtime) => {
      const result = await runtime.executeAutomationNode({
        id: 'ai',
        type: 'action_ai_generate',
        data: {
          label: 'AI',
          apiKey: '',
          task: 'Classify request',
          schema: 'route:string\ntype:string',
          text: '{text}',
        },
      }, { text: 'Need membership help' }, {});
      assert.strictEqual(result.pass, false);
      assert.match(result.producedOutputs.error, /API key is not configured/);
      assert.ok(!/prompt is required/i.test(result.resultText));
    });
  });

  await runTest('automation AI normalization repairs professional bot routing drift', async () => {
    await withRuntime(async (runtime) => {
      const donorOffer = runtime.normalizeAutomationAiResponseJson({
        route: 'ask_followup',
        type: 'blood_request',
        data: { bloodGroup: 'B+' },
        missing: { fields: ['location'], count: 1 },
      }, { text: 'I can donate B+ this week if anyone needs.' });
      assert.strictEqual(donorOffer.route, 'organisation_service');
      assert.strictEqual(donorOffer.type, 'donor_offer');
      assert.strictEqual(donorOffer.data.bloodGroup, 'B Positive');
      assert.deepStrictEqual(donorOffer.missing, { fields: [], count: 0 });

      const jobSearch = runtime.normalizeAutomationAiResponseJson([], {
        text: 'Any software engineering jobs for fresh graduates?',
      });
      assert.strictEqual(jobSearch.route, 'organisation_service');
      assert.strictEqual(jobSearch.type, 'job_search');

      const invalidHelpdeskRoute = runtime.normalizeAutomationAiResponseJson({
        route: 'helpdesk',
        type: 'helpdesk',
        missing: { fields: [], count: 0 },
      }, { text: 'My portal login is not working. Need helpdesk support.' });
      assert.strictEqual(invalidHelpdeskRoute.route, 'organisation_service');
      assert.strictEqual(invalidHelpdeskRoute.type, 'helpdesk');

      const newTopicWhileBloodPending = runtime.normalizeAutomationAiResponseJson({
        route: 'ask_followup',
        type: 'blood_request',
        contextAction: 'use_pending',
        service: 'membership',
        data: { bloodGroup: 'O Positive' },
        missing: { fields: ['required_date'], count: 1 },
      }, {
        text: 'Actually I need membership renewal info.',
        pendingType: 'blood_request',
        pendingData: { bloodGroup: 'O Positive' },
      });
      assert.strictEqual(newTopicWhileBloodPending.route, 'organisation_service');
      assert.strictEqual(newTopicWhileBloodPending.type, 'membership_help');
      assert.strictEqual(newTopicWhileBloodPending.contextAction, 'new_topic');

      const bloodFollowupLocation = runtime.normalizeAutomationAiResponseJson({
        route: 'ask_followup',
        type: 'blood_request',
        data: { bloodGroup: 'O Positive', required_date: 'today' },
        missing: { fields: ['location'], count: 1 },
      }, {
        text: 'Square area, Dhaka, today',
        pendingType: 'blood_request',
        pendingData: { bloodGroup: 'O Positive' },
      });
      assert.strictEqual(bloodFollowupLocation.route, 'blood_search');
      assert.strictEqual(bloodFollowupLocation.data.location, 'Square area Dhaka');
      assert.deepStrictEqual(bloodFollowupLocation.missing, { fields: [], count: 0 });

      const staleLocationAsk = runtime.normalizeAutomationAiResponseJson({
        route: 'ask_followup',
        type: 'blood_request',
        data: { bloodGroup: 'O Positive' },
        missing: { fields: ['location', 'required_date'], count: 2 },
        reply: 'Could you please provide a location and required date for the donation?',
      }, {
        text: 'Dhaka',
        pendingType: 'blood_request',
        pendingData: { bloodGroup: 'O Positive' },
      });
      assert.strictEqual(staleLocationAsk.route, 'ask_followup');
      assert.strictEqual(staleLocationAsk.data.location, 'Dhaka');
      assert.deepStrictEqual(staleLocationAsk.missing, { fields: ['required_date'], count: 1 });
      assert.ok(!/\blocation\b/i.test(staleLocationAsk.reply), 'follow-up should not ask for a field already captured');
      assert.ok(/\bdate\b/i.test(staleLocationAsk.reply), 'follow-up should ask for the remaining date');

      const completedFromPendingLocation = runtime.normalizeAutomationAiResponseJson({
        route: 'ask_followup',
        type: 'blood_request',
        data: { bloodGroup: 'O Positive' },
        missing: { fields: ['location', 'required_date'], count: 2 },
        reply: 'Please provide the location and required date for your blood request.',
      }, {
        text: 'tomorrow',
        pendingType: 'blood_request',
        pendingData: { bloodGroup: 'O Positive', location: 'Dhaka' },
      });
      assert.strictEqual(completedFromPendingLocation.route, 'blood_search');
      assert.strictEqual(completedFromPendingLocation.data.location, 'Dhaka');
      assert.strictEqual(completedFromPendingLocation.data.required_date, 'tomorrow');
      assert.deepStrictEqual(completedFromPendingLocation.missing, { fields: [], count: 0 });
      assert.strictEqual(completedFromPendingLocation.reply, '');

      const completedWithShortDateAlias = runtime.normalizeAutomationAiResponseJson({
        route: 'ask_followup',
        type: 'blood_request',
        contextAction: 'use_pending',
        data: { bloodGroup: 'O Positive', location: '', required_date: '' },
        missing: { fields: ['location', 'required_date'], count: 2 },
        reply: 'Please provide the location and required date for your blood request.',
      }, {
        text: 'Uttara tmrw',
        pendingType: 'blood_request',
        pendingData: { bloodGroup: 'O Positive' },
      });
      assert.strictEqual(completedWithShortDateAlias.route, 'blood_search');
      assert.strictEqual(completedWithShortDateAlias.data.location, 'Uttara');
      assert.strictEqual(completedWithShortDateAlias.data.required_date, 'tomorrow');
      assert.deepStrictEqual(completedWithShortDateAlias.missing, { fields: [], count: 0 });
      assert.strictEqual(completedWithShortDateAlias.reply, '');

      const completedWithDayName = runtime.normalizeAutomationAiResponseJson({
        route: 'ask_followup',
        type: 'blood_request',
        contextAction: 'use_pending',
        data: { bloodGroup: 'A Negative', location: '', required_date: '' },
        missing: { fields: ['location', 'required_date'], count: 2 },
        reply: 'Please provide the location and required date for your blood request.',
      }, {
        text: 'Mirpur Friday',
        pendingType: 'blood_request',
        pendingData: { bloodGroup: 'A Negative' },
      });
      assert.strictEqual(completedWithDayName.route, 'blood_search');
      assert.strictEqual(completedWithDayName.data.location, 'Mirpur');
      assert.strictEqual(completedWithDayName.data.required_date, 'Friday');
      assert.deepStrictEqual(completedWithDayName.missing, { fields: [], count: 0 });

      const supportWordsAreNotLocation = runtime.normalizeAutomationAiResponseJson({
        route: 'blood_search',
        type: 'blood_request',
        contextAction: 'new_topic',
        data: { bloodGroup: 'O Positive', location: '', required_date: '' },
        missing: { fields: [], count: 0 },
        reply: '',
      }, {
        text: 'Can you help with O+ blood tomorrow?',
      });
      assert.strictEqual(supportWordsAreNotLocation.route, 'ask_followup');
      assert.strictEqual(supportWordsAreNotLocation.data.bloodGroup, 'O Positive');
      assert.strictEqual(supportWordsAreNotLocation.data.location, '');
      assert.strictEqual(supportWordsAreNotLocation.data.required_date, 'tomorrow');
      assert.deepStrictEqual(supportWordsAreNotLocation.missing, { fields: ['location'], count: 1 });
      assert.ok(/\blocation\b/i.test(supportWordsAreNotLocation.reply));

      const completedWithNamedDate = runtime.normalizeAutomationAiResponseJson({
        route: 'ask_followup',
        type: 'blood_request',
        data: { bloodGroup: 'A Positive', location: '6-may-26 Location: uttara, dhaka', required_date: null },
        missing: { fields: ['required_date'], count: 1 },
        reply: 'Please share the needed date.',
      }, {
        pendingType: 'blood_request',
        pendingData: { bloodGroup: 'A Positive', location: '6-may-26 Location: uttara, dhaka' },
        text: '6-May-2026',
      });
      assert.strictEqual(completedWithNamedDate.route, 'blood_search');
      assert.strictEqual(completedWithNamedDate.data.required_date, '6-May-2026');
      assert.strictEqual(completedWithNamedDate.data.location, 'uttara dhaka');
      assert.deepStrictEqual(completedWithNamedDate.missing, { fields: [], count: 0 });

      const plusVeBloodGroup = runtime.normalizeAutomationAiResponseJson({
        route: 'ask_followup',
        type: 'blood_request',
        data: { bloodGroup: null, location: 'provide +ve group list', required_date: null },
        missing: { fields: ['bloodGroup', 'required_date'], count: 2 },
        reply: 'Please share the blood group and needed date.',
      }, {
        text: 'Can you provide A+ve blood group list?',
      });
      assert.strictEqual(plusVeBloodGroup.data.bloodGroup, 'A Positive');
      assert.strictEqual(plusVeBloodGroup.data.location, '');
      assert.deepStrictEqual(plusVeBloodGroup.missing, { fields: ['location', 'required_date'], count: 2 });

      const plusVeFollowupDate = runtime.normalizeAutomationAiResponseJson({
        route: 'ask_followup',
        type: 'blood_request',
        data: { bloodGroup: null, location: 'provide +ve group list', required_date: '10/05/2026' },
        missing: { fields: ['bloodGroup'], count: 1 },
        reply: 'Please share the blood group.',
      }, {
        pendingType: 'blood_request',
        pendingData: { location: 'provide +ve group list' },
        text: 'A+ve dated 10/05/2026',
      });
      assert.strictEqual(plusVeFollowupDate.data.bloodGroup, 'A Positive');
      assert.strictEqual(plusVeFollowupDate.data.location, '');
      assert.strictEqual(plusVeFollowupDate.data.required_date, '10/05/2026');
      assert.deepStrictEqual(plusVeFollowupDate.missing, { fields: ['location'], count: 1 });
    });
  });

  await runTest('automation blood donor search uses full blood group labels', async () => {
    await withRuntime(async (runtime) => {
      const originalFetch = global.fetch;
      let capturedUrl = '';
      global.fetch = async (url) => {
        capturedUrl = String(url);
        return {
          ok: true,
          status: 200,
          statusText: 'OK',
          text: async () => JSON.stringify({ data: [] }),
        };
      };
      try {
        const result = await runtime.executeAutomationNode({
          id: 'search_blood',
          type: 'action_http',
          data: {
            method: 'GET',
            url: '{serviceUrl}?action=users_crud&method=read&bp_99={bloodGroup}',
          },
        }, {
          serviceUrl: 'https://example.com/api',
          bloodGroup: 'O Positive',
        });

        assert.strictEqual(result.pass, true);
        assert.ok(capturedUrl.includes('bp_99=O Positive'), 'blood donor lookup should use full blood group label');
        assert.strictEqual(capturedUrl.includes('bp_99=O+'), false, 'blood donor lookup should not use compact plus notation');
      } finally {
        global.fetch = originalFetch;
      }
    });
  });

  await runTest('automation pending follow-up replies debounce and combine fragments', async () => {
    await withPendingContextDb(async () => {
      await withRuntime(async (runtime) => {
        const flowId = 92005;
        const flow = {
          id: flowId,
          name: 'Pending Follow-up Debounce Test',
          definition: {
            settings: { context: { key: 'bot_service', ttlMinutes: 45 } },
            nodes: [
              { id: 'incoming', type: 'trigger_incoming_message', data: {} },
              { id: 'send', type: 'action_send', data: { contentType: 'text', chatId: '{chatId}', message: 'ok' } },
            ],
            edges: [{ from: 'incoming', to: 'send', fieldMap: [] }],
          },
        };
        const scope = {
          chatId: '8801000000089@s.whatsapp.net',
          sender: '8801000000089@s.whatsapp.net',
          senderDirectJid: '8801000000089@s.whatsapp.net',
          phone: '8801000000089',
          contextKey: 'bot_service:blood_request',
        };
        runtime.saveAutomationPendingContext(flowId, scope, {
          route: 'ask_followup',
          type: 'blood_request',
          data: { bloodGroup: 'O Positive' },
          missing: { fields: ['hospital', 'date'], count: 2 },
          originalText: 'Need O positive blood',
        });
        runtime.getEnabledAutomationFlows = () => [flow];
        const runs = [];
        const presence = [];
        runtime.isConnected = true;
        runtime.socket = {
          sendPresenceUpdate: async (state, chatId) => {
            presence.push(`${state}:${chatId}`);
          },
        };
        runtime.runAutomationFlow = async (_flow, _definition, triggerType, payload) => {
          runs.push({ triggerType, payload });
          return { status: 'ok', executed: true };
        };

        await runtime.dispatchAutomationEvent('messages.upsert', {
          type: 'notify',
          messages: [{
            id: 'frag-1',
            chatId: scope.chatId,
            sender: scope.sender,
            text: 'Square Hospital',
            type: 'text',
            raw: { key: { remoteJid: scope.chatId, id: 'frag-1', fromMe: false }, message: { conversation: 'Square Hospital' } },
          }],
        });
        await runtime.dispatchAutomationEvent('messages.upsert', {
          type: 'notify',
          messages: [{
            id: 'frag-2',
            chatId: scope.chatId,
            sender: scope.sender,
            text: 'tomorrow morning',
            type: 'text',
            raw: { key: { remoteJid: scope.chatId, id: 'frag-2', fromMe: false }, message: { conversation: 'tomorrow morning' } },
          }],
        });

        assert.strictEqual(runs.length, 0, 'pending follow-up fragments should wait instead of running immediately');
        assert.strictEqual(presence[0], `composing:${scope.chatId}`, 'pending follow-up should show typing immediately');
        assert.ok(!presence.some((entry) => entry.startsWith('paused:')), 'typing should stay active while fragments are pending');
        const key = [...runtime.automationPendingFollowupTimers.keys()][0];
        assert.ok(key, 'expected a pending follow-up debounce entry');
        await runtime.flushAutomationPendingFollowupRun(key);
        assert.strictEqual(runs.length, 1);
        assert.strictEqual(runs[0].triggerType, 'trigger_incoming_message');
        assert.strictEqual(runs[0].payload.text, 'Square Hospital\ntomorrow morning');
        assert.strictEqual(runs[0].payload.automationBatch.messageCount, 2);
        assert.deepStrictEqual(runs[0].payload.automationBatch.messageIds, ['frag-1', 'frag-2']);
        assert.strictEqual(presence[presence.length - 1], `paused:${scope.chatId}`, 'typing should pause after delayed follow-up runs');
      });
    });
  });

  await runTest('automation pending group mention keeps typing during follow-up debounce', async () => {
    await withPendingContextDb(async () => {
      await withRuntime(async (runtime) => {
        const flowId = 92006;
        const groupJid = '120363000000000000@g.us';
        const senderJid = '8801000000090@s.whatsapp.net';
        const ownerJid = '8801999999999@s.whatsapp.net';
        const flow = {
          id: flowId,
          name: 'Pending Group Mention Debounce Test',
          definition: {
            settings: { context: { key: 'bot_service', ttlMinutes: 45 } },
            nodes: [
              { id: 'mention', type: 'trigger_message_mention', data: {} },
              { id: 'send', type: 'action_send', data: { contentType: 'text', chatId: '{chatId}', message: 'ok' } },
            ],
            edges: [{ from: 'mention', to: 'send', fieldMap: [] }],
          },
        };
        runtime.saveAutomationPendingContext(flowId, {
          chatId: groupJid,
          sender: senderJid,
          senderDirectJid: senderJid,
          phone: '8801000000090',
          contextKey: 'bot_service:blood_request',
        }, {
          route: 'ask_followup',
          type: 'blood_request',
          data: { bloodGroup: 'A Positive' },
          missing: { fields: ['hospital', 'date'], count: 2 },
          originalText: 'Need A positive blood',
        });
        runtime.getEnabledAutomationFlows = () => [flow];
        runtime.getAutomationOwnerContext = () => ({ ownerJid, ownerPhone: '8801999999999' });
        runtime.isConnected = true;
        const presence = [];
        const runs = [];
        runtime.socket = {
          sendPresenceUpdate: async (state, chatId) => {
            presence.push(`${state}:${chatId}`);
          },
        };
        runtime.runAutomationFlow = async (_flow, _definition, triggerType, payload) => {
          runs.push({ triggerType, payload });
          return { status: 'ok', executed: true };
        };

        await runtime.dispatchAutomationEvent('messages.upsert', {
          type: 'notify',
          messages: [{
            id: 'mention-frag-1',
            chatId: groupJid,
            sender: senderJid,
            text: '@owner Dhaka Medical',
            type: 'text',
            mentionedJids: [ownerJid],
            raw: {
              key: { remoteJid: groupJid, participant: senderJid, id: 'mention-frag-1', fromMe: false },
              message: { extendedTextMessage: { text: '@owner Dhaka Medical', contextInfo: { mentionedJid: [ownerJid] } } },
            },
          }],
        });
        await runtime.dispatchAutomationEvent('messages.upsert', {
          type: 'notify',
          messages: [{
            id: 'mention-frag-2',
            chatId: groupJid,
            sender: senderJid,
            text: 'after 5pm',
            type: 'text',
            mentionedJids: [ownerJid],
            raw: {
              key: { remoteJid: groupJid, participant: senderJid, id: 'mention-frag-2', fromMe: false },
              message: { extendedTextMessage: { text: 'after 5pm', contextInfo: { mentionedJid: [ownerJid] } } },
            },
          }],
        });

        assert.strictEqual(runs.length, 0);
        assert.strictEqual(presence[0], `composing:${groupJid}`, 'group mention follow-up should type in the group immediately');
        assert.ok(!presence.some((entry) => entry.startsWith('paused:')), 'group mention typing should not stop before flush');
        const key = [...runtime.automationPendingFollowupTimers.keys()][0];
        assert.ok(key, 'expected a group mention pending debounce entry');
        await runtime.flushAutomationPendingFollowupRun(key);
        assert.strictEqual(runs.length, 1);
        assert.strictEqual(runs[0].triggerType, 'trigger_message_mention');
        assert.strictEqual(runs[0].payload.chatId, groupJid);
        assert.strictEqual(runs[0].payload.text, '@owner Dhaka Medical\nafter 5pm');
        assert.strictEqual(presence[presence.length - 1], `paused:${groupJid}`);
      });
    });
  });

  await runTest('automation private reply can consume pending context created from group mention', async () => {
    await withPendingContextDb(async (db) => {
      await withRuntime(async (runtime) => {
        const flowId = 92008;
        const groupJid = '120363000000000001@g.us';
        const senderJid = '8801000000091@s.whatsapp.net';
        const groupScope = {
          chatId: groupJid,
          sender: senderJid,
          senderDirectJid: senderJid,
          phone: '8801000000091',
          contextKey: 'bot_service:blood_request',
        };
        runtime.saveAutomationPendingContext(flowId, groupScope, {
          route: 'ask_followup',
          type: 'blood_request',
          data: { bloodGroup: 'O Positive' },
          missing: { fields: ['location', 'required_date'], count: 2 },
          originalText: 'Need O positive blood',
        });

        const directReply = {
          chatId: senderJid,
          sender: senderJid,
          senderDirectJid: senderJid,
          phone: '8801000000091',
          text: 'Dhaka Medical, Dhaka, Today',
        };
        const pending = runtime.getAutomationPendingContext(flowId, {
          ...directReply,
          contextKey: 'bot_service',
          allowPendingContextFallback: true,
        });
        assert.strictEqual(pending?.contextKey, 'bot_service:blood_request');
        assert.strictEqual(pending?._pendingScope?.chatId, groupJid);

        const sent = [];
        runtime.sendTextMessage = async (chatId, text) => {
          sent.push({ chatId, text });
          return { sentCount: 1 };
        };
        const definition = {
          settings: { context: { key: 'bot_service', ttlMinutes: 45 } },
          nodes: [
            { id: 'incoming', type: 'trigger_incoming_message', data: {} },
            { id: 'done', type: 'action_send', data: { contentType: 'text', chatId: '{chatId}', message: 'done' } },
          ],
          edges: [{ from: 'incoming', to: 'done', fieldMap: [] }],
        };
        await runtime.runAutomationFlow(
          { id: flowId, name: 'Private Follow-up Consumes Group Pending Test' },
          definition,
          'trigger_incoming_message',
          directReply,
          { source: 'test' },
        );

        assert.deepStrictEqual(sent, [{ chatId: senderJid, text: 'done' }]);
        assert.strictEqual(
          db.prepare('SELECT COUNT(*) AS count FROM automation_pending_context WHERE flow_id = ? AND chat_id = ?').get(flowId, groupJid).count,
          0,
          'private completion should clear the group-scoped pending row it consumed',
        );
      });
    });
  });

  await runTest('automation owner mention matches retained LID alias evidence', async () => {
    await withRuntime(async (runtime) => {
      const groupJid = '120363401826166832@g.us';
      const ownerPn = '8801313712494@s.whatsapp.net';
      const ownerLid = '173134560911475@lid';
      const senderJid = '8801628301525@s.whatsapp.net';
      runtime.getAutomationOwnerContext = () => ({ ownerJid: ownerPn, ownerPhone: '8801313712494' });
      runtime.db.prepare(`
        INSERT INTO proj_contact_unified (contact_uid, canonical_jid, pn_jid, lid_jid, phone, display_name)
        VALUES (?, ?, ?, ?, ?, ?)
      `).run(ownerPn, ownerPn, ownerPn, ownerLid, '8801313712494', 'Owner');
      runtime.db.prepare(`
        INSERT INTO proj_group_participant (group_jid, participant_jid, participant_lid, participant_pn_jid, participant_phone)
        VALUES (?, ?, ?, ?, ?)
      `).run(groupJid, ownerLid, ownerLid, ownerPn, '8801313712494');

      const entries = runtime.buildAutomationTriggerEntries('messages.upsert', {
        type: 'notify',
        messages: [{
          id: 'owner-lid-mention',
          chatId: groupJid,
          sender: senderJid,
          text: '@173134560911475 Hi',
          type: 'text',
          raw: {
            key: { remoteJid: groupJid, participant: senderJid, id: 'owner-lid-mention', fromMe: false },
            message: { extendedTextMessage: { text: '@173134560911475 Hi', contextInfo: { mentionedJid: [ownerLid] } } },
          },
        }],
      });
      const mention = entries.find((entry) => entry.triggerType === 'trigger_message_mention');
      assert.ok(mention, 'expected mention trigger entry');
      assert.strictEqual(mention.outputs.isOwnerMention, true, 'LID mention should match owner PN alias evidence');

      const result = await runtime.runAutomationFlow({ id: 92007, name: 'Owner LID Mention Test' }, {
        nodes: [
          { id: 'incoming', type: 'trigger_incoming_message', data: {} },
          { id: 'gate', type: 'condition_owner_mentioned_or_direct', data: {} },
          {
            id: 'generic_gate',
            type: 'condition_logic',
            data: {
              logicMode: 'advanced',
              logicBlocks: JSON.stringify([{ rules: [{ source: '{mentionedJids}', operator: 'one_of', match: '{ownerJid}' }] }]),
            },
          },
        ],
        edges: [
          { from: 'incoming', to: 'gate' },
          { from: 'incoming', to: 'generic_gate' },
        ],
      }, 'trigger_incoming_message', {
        chatId: groupJid,
        sender: senderJid,
        senderDirectJid: senderJid,
        mentionedJids: [ownerLid],
        text: '@173134560911475 Hi',
      }, { source: 'test' });
      const gate = result.executions.find((entry) => entry.nodeId === 'gate');
      assert.strictEqual(gate?.pass, true);
      assert.strictEqual(gate?.producedOutputs?.matched, true);
      const genericGate = result.executions.find((entry) => entry.nodeId === 'generic_gate');
      assert.strictEqual(genericGate?.pass, true, 'generic one_of logic should use retained LID/PN alias evidence');
      assert.strictEqual(genericGate?.producedOutputs?.matched, true);
    });
  });

  await runTest('automation group message derives direct sender JID from retained participant PN', async () => {
    await withRuntime(async (runtime) => {
      const groupJid = '120363000000000001@g.us';
      runtime.db.prepare(`
        INSERT INTO proj_group_participant (group_jid, participant_jid, participant_lid, participant_pn_jid, participant_phone)
        VALUES (?, ?, ?, ?, ?)
      `).run(groupJid, '999999999999999@lid', '999999999999999@lid', '8801888888888@s.whatsapp.net', '8801888888888');

      const entries = runtime.buildAutomationTriggerEntries('messages.upsert', {
        type: 'notify',
        messages: [{
          id: 'job-msg-1',
          chatId: groupJid,
          sender: '999999999999999@lid',
          isGroup: true,
          text: 'Job circular: hiring textile engineer',
          type: 'text',
          raw: {
            key: { remoteJid: groupJid, participant: '999999999999999@lid', id: 'job-msg-1', fromMe: false },
            message: { conversation: 'Job circular: hiring textile engineer' },
          },
        }],
      });
      const incoming = entries.find((entry) => entry.triggerType === 'trigger_incoming_message');
      assert.strictEqual(incoming?.outputs?.senderDirectJid, '8801888888888@s.whatsapp.net');
      assert.strictEqual(incoming?.outputs?.phone, '8801888888888');
    });
  });

  await runTest('automation runs typing presence before slower sibling sends', async () => {
    await withRuntime(async (runtime) => {
      const order = [];
      runtime.sendPresence = async (chatId, presence) => {
        order.push(`presence:${presence}:${chatId}`);
      };
      runtime.sendTextMessage = async (chatId, text) => {
        order.push(`send:start:${text}:${chatId}`);
        await new Promise((resolve) => setTimeout(resolve, 15));
        order.push(`send:end:${text}:${chatId}`);
        return { key: { id: 'stub-message-id' } };
      };

      const definition = {
        nodes: [
          { id: 'incoming', type: 'trigger_incoming_message', data: {} },
          { id: 'send_reply', type: 'action_send', data: { contentType: 'text', message: 'Working on it' } },
          { id: 'show_typing', type: 'action_presence', data: { presenceAction: 'typing' } },
        ],
        edges: [
          { from: 'incoming', to: 'send_reply' },
          { from: 'incoming', to: 'show_typing' },
        ],
      };

      const payload = {
        chatId: '8801000000100@s.whatsapp.net',
        sender: '8801000000100@s.whatsapp.net',
        text: 'hello',
      };
      const result = await runtime.runAutomationFlow({ id: 92002, name: 'Presence First Test' }, definition, 'trigger_incoming_message', payload, { source: 'test' });
      assert.strictEqual(result.status, 'ok');
      assert.strictEqual(order[0], 'presence:composing:8801000000100@s.whatsapp.net');
      assert.strictEqual(order[1], 'send:start:Working on it:8801000000100@s.whatsapp.net');
      assert.deepStrictEqual(result.executions.slice(1, 3).map((entry) => entry.nodeId), ['show_typing', 'send_reply']);
    });
  });

  await runTest('automation shallow sibling send is not overtaken by deeper branch send', async () => {
    await withRuntime(async (runtime) => {
      const order = [];
      runtime.sendPresence = async (chatId, presence) => {
        order.push(`presence:${presence}:${chatId}`);
      };
      runtime.sendTextMessage = async (_chatId, text) => {
        order.push(text);
        return { key: { id: `stub-${order.length}` } };
      };

      const definition = {
        nodes: [
          { id: 'incoming', type: 'trigger_incoming_message', data: {} },
          { id: 'typing', type: 'action_presence', data: { presenceAction: 'typing' } },
          { id: 'ack', type: 'action_send', data: { contentType: 'text', message: 'ack' } },
          { id: 'lookup', type: 'action_delay', data: { delay: '0' } },
          { id: 'invite', type: 'action_send', data: { contentType: 'text', message: 'invite' } },
        ],
        edges: [
          { from: 'incoming', to: 'typing' },
          { from: 'incoming', to: 'ack' },
          { from: 'typing', to: 'lookup' },
          { from: 'lookup', to: 'invite' },
        ],
      };

      const payload = {
        chatId: '8801000000101@s.whatsapp.net',
        sender: '8801000000101@s.whatsapp.net',
        text: 'hello',
      };
      const result = await runtime.runAutomationFlow({ id: 92009, name: 'Sibling Before Descendant Send Test' }, definition, 'trigger_incoming_message', payload, { source: 'test' });
      assert.strictEqual(result.status, 'ok');
      assert.deepStrictEqual(order, [
        'presence:composing:8801000000101@s.whatsapp.net',
        'ack',
        'invite',
      ]);
      assert.deepStrictEqual(result.executions.slice(1).map((entry) => entry.nodeId), ['typing', 'ack', 'lookup', 'invite']);
    });
  });

  await runTest('automation ready branches execute actions by flow link order before layout position', async () => {
    await withRuntime(async (runtime) => {
      const order = [];
      runtime.sendTextMessage = async (_chatId, text) => {
        order.push(text);
        return { key: { id: `stub-${order.length}` } };
      };

      const definition = {
        nodes: [
          { id: 'incoming', type: 'trigger_incoming_message', x: 0, y: 100, data: {} },
          { id: 'left_step', type: 'action_delay', x: 100, y: 50, data: { delay: '0' } },
          { id: 'right_step', type: 'action_delay', x: 200, y: 160, data: { delay: '0' } },
          { id: 'send_early', type: 'action_send', x: 300, y: 160, data: { contentType: 'text', message: 'early' } },
          { id: 'send_late', type: 'action_send', x: 400, y: 50, data: { contentType: 'text', message: 'late' } },
        ],
        edges: [
          { from: 'incoming', to: 'left_step' },
          { from: 'incoming', to: 'right_step' },
          { from: 'left_step', to: 'send_late' },
          { from: 'right_step', to: 'send_early' },
        ],
      };

      const payload = {
        chatId: '8801000000102@s.whatsapp.net',
        sender: '8801000000102@s.whatsapp.net',
        text: 'hello',
      };
      const result = await runtime.runAutomationFlow({ id: 92010, name: 'Flow Position Order Test' }, definition, 'trigger_incoming_message', payload, { source: 'test' });
      assert.strictEqual(result.status, 'ok');
      assert.deepStrictEqual(order, ['late', 'early']);
      assert.deepStrictEqual(result.executions.slice(1).map((entry) => entry.nodeId), ['left_step', 'right_step', 'send_late', 'send_early']);
    });
  });

  await runTest('automation send with empty configured message does not echo incoming text', async () => {
    await withRuntime(async (runtime) => {
      const sent = [];
      runtime.sendTextMessage = async (chatId, text) => {
        sent.push({ chatId, text });
        return { key: { id: 'unexpected' } };
      };
      const definition = {
        nodes: [
          { id: 'incoming', type: 'trigger_incoming_message', data: {} },
          { id: 'send_reply', type: 'action_send', data: { contentType: 'text', chatId: '{chatId}', message: '{responseJson.reply}' } },
        ],
        edges: [{ from: 'incoming', to: 'send_reply' }],
      };
      const result = await runtime.runAutomationFlow(
        { id: 92011, name: 'No Echo Send Test' },
        definition,
        'trigger_incoming_message',
        { chatId: '8801000000103@s.whatsapp.net', sender: '8801000000103@s.whatsapp.net', text: 'Hi' },
        { source: 'test' },
      );
      assert.strictEqual(result.status, 'ok');
      assert.deepStrictEqual(sent, []);
      const send = result.executions.find((entry) => entry.nodeId === 'send_reply');
      assert.strictEqual(send?.pass, false);
      assert.strictEqual(send?.result, 'missing chatId/message');
    });
  });

  await runTest('automation send preserves configured message newlines', async () => {
    await withRuntime(async (runtime) => {
      const sent = [];
      runtime.sendTextMessage = async (chatId, text) => {
        sent.push({ chatId, text });
        return { key: { id: 'multiline' } };
      };
      const multiline = 'First line\nSecond line\n\nFourth line';
      const definition = {
        nodes: [
          { id: 'incoming', type: 'trigger_incoming_message', data: {} },
          { id: 'send_reply', type: 'action_send', data: { contentType: 'text', chatId: '{chatId}', message: multiline } },
        ],
        edges: [{ from: 'incoming', to: 'send_reply' }],
      };
      const result = await runtime.runAutomationFlow(
        { id: 92012, name: 'Multiline Send Test' },
        definition,
        'trigger_incoming_message',
        { chatId: '8801000000104@s.whatsapp.net', sender: '8801000000104@s.whatsapp.net', text: 'Hi' },
        { source: 'test' },
      );
      assert.strictEqual(result.status, 'ok');
      assert.deepStrictEqual(sent, [{ chatId: '8801000000104@s.whatsapp.net', text: multiline }]);
    });
  });

  await runTest('outgoing API send projects and emits message.sent for dashboard', async () => {
    await withRuntime(async (runtime, sessionId) => {
      const previousEmit = wsManager.emitToSession;
      const emitted = [];
      wsManager.emitToSession = (targetSessionId, event, payload) => {
        emitted.push({ sessionId: targetSessionId, event, payload });
        return true;
      };
      try {
        const chatId = '8801000000105@s.whatsapp.net';
        const message = runtime.projectAndEmitOutgoingMessage({
          key: { remoteJid: chatId, id: 'api-sent-1', fromMe: true },
          message: { conversation: 'Sent from API' },
          messageTimestamp: Math.floor(Date.now() / 1000),
          status: 1,
        }, chatId);

        assert.ok(message, 'projected outgoing message should be returned');
        assert.strictEqual(message.text, 'Sent from API');
        assert.strictEqual(message.fromMe, true);
        const stored = readModel.getMessagesByIds({ sessionId, messageIds: ['api-sent-1'] })[0];
        assert.ok(stored, 'sent API message should be in the projected read model');
        assert.strictEqual(stored.text, 'Sent from API');
        assert.strictEqual(stored.fromMe, true);
        assert.ok(emitted.some((entry) => entry.sessionId === sessionId && entry.event === 'message.sent' && entry.payload?.message?.id === 'api-sent-1'));
      } finally {
        wsManager.emitToSession = previousEmit;
      }
    });
  });

  await runTest('automation scoped variables resolve in node settings', async () => {
    await withRuntime(async (runtime) => {
      const previousFetch = global.fetch;
      const requested = [];
      global.fetch = async (url) => {
        requested.push(String(url));
        return {
          ok: true,
          status: 200,
          statusText: 'OK',
          headers: { get: () => 'application/json' },
          text: async () => '{"ok":true}',
        };
      };
      try {
        const definition = {
          settings: {
            context: { key: 'default', ttlMinutes: 10 },
            variables: {
              serviceUrl: 'https://service.example/api',
              serviceToken: 'token-123',
            },
          },
          nodes: [
            { id: 'incoming', type: 'trigger_incoming_message', data: {} },
            { id: 'lookup', type: 'action_http', data: { method: 'GET', url: '{serviceUrl}?action=users_crud&method=read&token={serviceToken}&phone={phone}&limit=1' } },
          ],
          edges: [{ from: 'incoming', to: 'lookup' }],
        };
        const result = await runtime.runAutomationFlow(
          { id: 92013, name: 'Scoped Variables Test' },
          definition,
          'trigger_incoming_message',
          { chatId: '8801000000105@s.whatsapp.net', sender: '8801000000105@s.whatsapp.net', phone: '8801000000105', text: 'Hi' },
          { source: 'test' },
        );
        assert.strictEqual(result.status, 'ok');
        assert.deepStrictEqual(requested, ['https://service.example/api?action=users_crud&method=read&token=token-123&phone=8801000000105&limit=1']);
        const trigger = result.executions.find((entry) => entry.nodeId === 'incoming');
        assert.strictEqual(trigger?.producedOutputs?.serviceUrl, 'https://service.example/api');
        assert.strictEqual(trigger?.producedOutputs?.flowVariables?.serviceToken, 'token-123');
      } finally {
        global.fetch = previousFetch;
      }
    });
  });

  await runTest('automation communityGroups special variable resolves from target community id', async () => {
    await withRuntime(async (runtime) => {
      runtime.db.prepare(`INSERT INTO proj_community (community_jid, subject) VALUES (?, ?)`)
        .run('120363999999999999@g.us', 'Test Community');
      runtime.db.prepare(`INSERT INTO proj_community_link (community_jid, group_jid, is_announcement_group) VALUES (?, ?, ?)`)
        .run('120363999999999999@g.us', '120363111111111111@g.us', 0);
      runtime.db.prepare(`INSERT INTO proj_community_link (community_jid, group_jid, is_announcement_group) VALUES (?, ?, ?)`)
        .run('120363999999999999@g.us', '120363222222222222@g.us', 1);

      assert.deepStrictEqual(runtime.resolveAutomationSpecialValue('communityGroups', {
        targetCommunityId: '120363999999999999@g.us',
      }), ['120363111111111111@g.us', '120363222222222222@g.us']);

      const result = await runtime.executeAutomationNode({
        id: 'community_gate',
        type: 'condition_logic',
        data: {
          logicMode: 'advanced',
          logicBlocks: JSON.stringify([
            { rules: [{ source: '{chatId}', operator: 'one_of', match: '{communityGroups}' }] },
          ]),
        },
      }, {
        chatId: '120363222222222222@g.us',
        targetCommunityId: '120363999999999999@g.us',
      });
      assert.strictEqual(result.pass, true);
    });
  });

  await runTest('automation linked group context exposes parent community id', async () => {
    await withRuntime(async (runtime) => {
      runtime.db.prepare(`INSERT INTO proj_community (community_jid, subject) VALUES (?, ?)`)
        .run('120363999999999999@g.us', 'Test Community');
      runtime.db.prepare(`INSERT INTO proj_community_link (community_jid, group_jid, is_announcement_group) VALUES (?, ?, ?)`)
        .run('120363999999999999@g.us', '120363111111111111@g.us', 0);

      const messageEntries = runtime.buildAutomationTriggerEntries('messages.upsert', {
        type: 'notify',
        messages: [{
          id: 'msg-community-context',
          chatId: '120363111111111111@g.us',
          sender: '8801000000111@s.whatsapp.net',
          text: 'community linked group message',
          isGroup: true,
          fromMe: false,
          raw: {
            key: {
              id: 'msg-community-context',
              remoteJid: '120363111111111111@g.us',
              participant: '8801000000111@s.whatsapp.net',
            },
            message: { conversation: 'community linked group message' },
          },
        }],
      });
      const incoming = messageEntries.find((entry) => entry.triggerType === 'trigger_incoming_message');
      assert.strictEqual(incoming?.outputs?.chatId, '120363111111111111@g.us');
      assert.strictEqual(incoming?.outputs?.communityId, '120363999999999999@g.us');
      assert.strictEqual(incoming?.outputs?.community?.id, '120363999999999999@g.us');

      const groupEntries = runtime.buildAutomationTriggerEntries('groups.update', [{
        id: '120363111111111111@g.us',
        subject: 'Linked Group',
      }]);
      const communityUpdate = groupEntries.find((entry) => entry.triggerType === 'trigger_community_update');
      assert.strictEqual(communityUpdate?.outputs?.chatId, '120363999999999999@g.us');
      assert.strictEqual(communityUpdate?.outputs?.communityId, '120363999999999999@g.us');
      assert.strictEqual(communityUpdate?.outputs?.groupId, '120363111111111111@g.us');
      assert.strictEqual(communityUpdate?.outputs?.sourceChatId, '120363111111111111@g.us');
    });
  });

  await runTest('automation DB action stores internal AI message info', async () => {
    await withRuntime(async (runtime) => {
      runtime.db.prepare(`
        INSERT INTO proj_messages (
          message_id,
          chat_id,
          sender_jid,
          type,
          text,
          timestamp,
          from_me,
          payload
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        'ai-info-msg-1',
        '120363111111111111@g.us',
        '8801000000111@s.whatsapp.net',
        'text',
        'Fabric Technologist vacancy. Send CV.',
        Date.now(),
        0,
        JSON.stringify({ key: { remoteJid: '120363111111111111@g.us', id: 'ai-info-msg-1', fromMe: false } }),
      );

      const result = await runtime.executeAutomationNode({
        id: 'db_action',
        type: 'action_db',
        data: {
          operation: 'upsert',
          table: 'proj_message_info',
          conflictFields: 'chat_id,message_id',
          values: {
            chat_id: '{chatId}',
            message_id: '{messageId}',
            ai_type: '{responseJson.type}',
            route: '{responseJson.route}',
            confidence: '{responseJson.confidence}',
            source: 'automation',
            flow_id: '{flowId}',
            response_json: '{responseJson}',
          },
        },
      }, {
        flowId: 99019,
        chatId: '120363111111111111@g.us',
        messageId: 'ai-info-msg-1',
        responseJson: { type: 'job_posting', route: 'job_posting', confidence: 0.91 },
      });

      assert.strictEqual(result.pass, true);
      assert.strictEqual(result.producedOutputs.messageType, 'job_posting');
      const row = runtime.db.prepare(`
        SELECT chat_id, message_id, ai_type, route, confidence, source, flow_id, node_id, response_json
        FROM proj_message_info
        WHERE chat_id = ? AND message_id = ?
      `).get('120363111111111111@g.us', 'ai-info-msg-1');
      assert.strictEqual(row.ai_type, 'job_posting');
      assert.strictEqual(row.route, 'job_posting');
      assert.strictEqual(row.source, 'automation');
      assert.strictEqual(row.flow_id, 99019);
      assert.strictEqual(row.node_id, 'db_action');
      assert.strictEqual(JSON.parse(row.response_json).type, 'job_posting');
    });
  });

  await runTest('message search can filter by internal AI message type', async () => {
    await withRuntime(async (runtime, sessionId) => {
      runtime.db.prepare(`
        INSERT INTO proj_messages (
          message_id,
          chat_id,
          sender_jid,
          type,
          text,
          timestamp,
          from_me,
          payload
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        'typed-search-msg-1',
        '120363111111111111@g.us',
        '8801000000111@s.whatsapp.net',
        'text',
        'Fabric Technologist vacancy. Send CV.',
        Date.now(),
        0,
        JSON.stringify({ key: { remoteJid: '120363111111111111@g.us', id: 'typed-search-msg-1', fromMe: false } }),
      );
      runtime.db.prepare(`
        INSERT INTO proj_message_info (
          chat_id,
          message_id,
          ai_type,
          route,
          confidence,
          source,
          flow_id,
          node_id,
          updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        '120363111111111111@g.us',
        'typed-search-msg-1',
        'job_posting',
        'job_posting',
        0.91,
        'automation',
        99019,
        'db_action',
        Date.now(),
      );

      const matches = readModel.searchMessages({
        sessionId,
        chatId: '120363111111111111@g.us',
        query: '',
        aiType: 'job_posting',
        limit: 10,
      });
      assert.strictEqual(matches.length, 1);
      assert.strictEqual(matches[0].message_id, 'typed-search-msg-1');
      assert.strictEqual(matches[0].aiType, 'job_posting');
      assert.strictEqual(matches[0].content, 'Fabric Technologist vacancy. Send CV.');
    });
  });

  await runTest('automation HTTP cache reuses requester identification lookups', async () => {
    await withRuntime(async (runtime) => {
      const previousFetch = global.fetch;
      const requested = [];
      global.fetch = async (url) => {
        requested.push(String(url));
        return {
          ok: true,
          status: 200,
          statusText: 'OK',
          headers: { get: () => 'application/json' },
          text: async () => JSON.stringify({
            totalCount: 1,
            data: [{ id: '150', phone: '8801000000106', name: 'Cached User' }],
          }),
        };
      };
      try {
        const definition = {
          settings: {
            variables: {
              serviceUrl: 'https://service.example/api',
              serviceToken: 'token-123',
            },
          },
          nodes: [
            { id: 'incoming', type: 'trigger_incoming_message', data: {} },
            {
              id: 'lookup_requester',
              type: 'action_http',
              data: {
                method: 'GET',
                url: '{serviceUrl}?action=users_crud&method=read&token={serviceToken}&phone={phone}&limit=1',
                cacheTtlSeconds: '300',
                cacheKey: 'identity:{phone}',
              },
            },
          ],
          edges: [{ from: 'incoming', to: 'lookup_requester' }],
        };
        const payload = { chatId: '8801000000106@s.whatsapp.net', sender: '8801000000106@s.whatsapp.net', phone: '8801000000106', text: 'Hi' };
        const first = await runtime.runAutomationFlow({ id: 92014, name: 'HTTP Cache Test' }, definition, 'trigger_incoming_message', payload, { source: 'test' });
        const second = await runtime.runAutomationFlow({ id: 92014, name: 'HTTP Cache Test' }, definition, 'trigger_incoming_message', payload, { source: 'test' });
        assert.strictEqual(first.status, 'ok');
        assert.strictEqual(second.status, 'ok');
        assert.strictEqual(requested.length, 1, 'second requester lookup should use cache');
        const secondLookup = second.executions.find((entry) => entry.nodeId === 'lookup_requester');
        assert.strictEqual(secondLookup?.producedOutputs?.cacheHit, true);
        assert.strictEqual(secondLookup?.producedOutputs?.responseFirst?.name, 'Cached User');
      } finally {
        global.fetch = previousFetch;
      }
    });
  });

  await runTest('automation HTTP cache requires explicit ttl on current node', async () => {
    await withRuntime(async (runtime) => {
      const previousFetch = global.fetch;
      let requestCount = 0;
      global.fetch = async () => {
        requestCount += 1;
        return {
          ok: true,
          status: 200,
          statusText: 'OK',
          headers: { get: () => 'application/json' },
          text: async () => JSON.stringify({ data: [{ id: requestCount }] }),
        };
      };
      try {
        const node = {
          id: 'search_blood',
          type: 'action_http',
          data: {
            method: 'GET',
            url: 'https://service.example/api?action=users_crud&method=read&bp_99=O Positive',
          },
        };
        const inherited = { cacheTtlSeconds: '300', cacheKey: 'identity:8801000000107' };
        const first = await runtime.executeAutomationNode(node, inherited, inherited);
        const second = await runtime.executeAutomationNode(node, inherited, inherited);
        assert.strictEqual(first.pass, true);
        assert.strictEqual(second.pass, true);
        assert.strictEqual(requestCount, 2, 'GET nodes without their own ttl must not inherit another node cache config');
        assert.strictEqual(second.producedOutputs.cacheHit, undefined);
      } finally {
        global.fetch = previousFetch;
      }
    });
  });

  await runTest('automation condition filter result can format downstream donor list', async () => {
    await withRuntime(async (runtime) => {
      const result = await runtime.executeAutomationNode({
        id: 'donor_filter',
        type: 'condition_logic',
        data: {
          logicMode: 'advanced',
          logicBlocks: JSON.stringify([
            { rules: [{ source: '{response.bp_campus}', operator: 'equal', match: '{lookup_requester.responseFirst.bp_campus}' }] },
          ]),
        },
      }, {
        responseData: [
          { display_name: 'Matched One', bp_campus: 'TEC', user_phone: '+8801' },
          { display_name: 'Other Campus', bp_campus: 'CTEC', user_phone: '+8802' },
          { display_name: 'Matched Two', bp_campus: 'TEC', user_phone: '+8803' },
        ],
        lookup_requester: { responseFirst: { bp_campus: 'TEC' } },
      });

      assert.strictEqual(result.pass, true);
      assert.deepStrictEqual(result.producedOutputs.result.map((item) => item.display_name), ['Matched One', 'Matched Two']);

      const mapped = runtime.applyAutomationFieldMap({
        responseData: [{ display_name: 'Unfiltered', bp_campus: 'CTEC', user_phone: '+8800' }],
        result: result.producedOutputs.result,
      }, [{
        from: 'result',
        to: 'donorOptions',
        mapType: 'list',
        mapTemplate: JSON.stringify({
          name: '{response.display_name}',
          campus: '{response.bp_campus}',
          phone: '{response.user_phone}',
        }),
        listTemplate: '{response.name}\n{response.campus}\nPhone: {response.phone}',
        listLimit: '10',
      }]);
      assert.ok(mapped.donorOptions.includes('Matched One'));
      assert.ok(mapped.donorOptions.includes('Matched Two'));
      assert.strictEqual(mapped.donorOptions.includes('Unfiltered'), false);
    });
  });

  await runTest('group participant remove emits derived group leave trigger', async () => {
    await withRuntime(async (runtime) => {
      const entries = runtime.buildAutomationTriggerEntries('group-participants.update', {
        id: '120363111111111111@g.us',
        author: '8801000000000@s.whatsapp.net',
        participants: [{ id: '999999999999999@lid', pn: '8801999999999@s.whatsapp.net' }],
        action: 'remove',
      });
      const types = entries.map((entry) => entry.triggerType);
      assert.ok(types.includes('trigger_group_participants'), 'generic group participants event should still fire');
      assert.ok(types.includes('trigger_group_leave'), 'group leave event should fire for Baileys remove action');
      const leave = entries.find((entry) => entry.triggerType === 'trigger_group_leave');
      assert.strictEqual(leave.outputs.chatId, '120363111111111111@g.us');
      assert.strictEqual(leave.outputs.participant, '999999999999999@lid');
      assert.strictEqual(leave.outputs.phone, '8801999999999');
    });
  });

  await runTest('stopped condition links do not park sibling branches', async () => {
    const nodes = [
      { id: 'incoming', type: 'trigger_incoming_message', data: {} },
      { id: 'gate', type: 'condition_logic', data: { logicMode: 'equal', source: '{text}', match: 'hello' } },
      { id: 'send_true', type: 'action_delay', data: { delay: '0' } },
      { id: 'park_false', type: 'action_delay', data: { delay: '0' } },
    ];
    const edges = [
      { from: 'incoming', to: 'gate' },
      { from: 'gate', to: 'send_true', when: 'true' },
      { from: 'gate', to: 'park_false', when: 'false', stopAfter: true },
    ];
    const state = automationRoutes._test.buildFlowExecutionState(nodes, edges);
    assert.strictEqual(state.executableReachable.has('send_true'), true);
    assert.strictEqual(state.executableReachable.has('park_false'), false);
  });

  await runTest('logic condition does not expose API response aliases', async () => {
    const fields = automationRoutes._test.flowNodeFields('condition_logic', { logicMode: 'advanced' });
    assert.deepStrictEqual(fields, ['matched', 'blocks', 'rules', 'result']);

    await withRuntime(async (runtime) => {
      const result = await runtime.executeAutomationNode({
        id: 'gate',
        type: 'condition_logic',
        data: {
          logicMode: 'advanced',
          arrayPath: 'items',
          logicBlocks: JSON.stringify([{ rules: [{ source: '{response.id}', operator: 'exists', match: '' }] }]),
        },
      }, {
        items: [{ id: '1' }, { name: 'missing' }],
      }, {});

      assert.strictEqual(result.pass, true);
      assert.deepStrictEqual(result.producedOutputs.result, [{ id: '1' }]);
      assert.strictEqual(Object.prototype.hasOwnProperty.call(result.producedOutputs, 'sourceData'), false);
      assert.strictEqual(Object.prototype.hasOwnProperty.call(result.producedOutputs, 'responseData'), false);
      assert.strictEqual(Object.prototype.hasOwnProperty.call(result.producedOutputs, 'responseFirst'), false);
      assert.strictEqual(Object.prototype.hasOwnProperty.call(result.producedOutputs, 'responseTotal'), false);
    });
  });

  await runTest('automation edge run-once skips repeated target within TTL', async () => {
    await withPendingContextDb(async () => {
      await withRuntime(async (runtime) => {
        const definition = {
          nodes: [
            { id: 'incoming', type: 'trigger_incoming_message', data: {} },
            { id: 'notice', type: 'action_delay', data: { delay: '0' } },
          ],
          edges: [
            {
              from: 'incoming',
              to: 'notice',
              onceKey: 'notice:{chatId}:{senderDirectJid}',
              onceTtlMinutes: '30',
              fieldMap: [],
            },
          ],
        };
        const payload = {
          chatId: '8801000000099@s.whatsapp.net',
          sender: '8801000000099@s.whatsapp.net',
          senderDirectJid: '8801000000099@s.whatsapp.net',
          phone: '8801000000099',
          text: 'hello',
        };

        const first = await runtime.runAutomationFlow({ id: 92001, name: 'Once Edge Test' }, definition, 'trigger_incoming_message', payload, { source: 'test' });
        const firstNotice = first.executions.find((entry) => entry.nodeId === 'notice');
        assert.strictEqual(firstNotice?.pass, true);
        assert.strictEqual(firstNotice?.skipped, undefined);

        const second = await runtime.runAutomationFlow({ id: 92001, name: 'Once Edge Test' }, definition, 'trigger_incoming_message', payload, { source: 'test' });
        const secondNotice = second.executions.find((entry) => entry.nodeId === 'notice');
        assert.strictEqual(secondNotice?.pass, false);
        assert.strictEqual(secondNotice?.skipped, true);
        assert.strictEqual(secondNotice?.producedOutputs?.onceMatched, false);
      });
    });
  });

  await runTest('automation run-once link skips when pending context is active and continues downstream', async () => {
    await withPendingContextDb(async (db) => {
      await withRuntime(async (runtime) => {
        const flowId = 92002;
        const order = [];
        runtime.sendTextMessage = async (_chatId, text) => {
          order.push(text);
          return { key: { id: `stub-${text}` } };
        };
        runtime.sendPresence = async (_chatId, presence) => {
          order.push(`presence:${presence}`);
        };

        const definition = {
          nodes: [
            { id: 'incoming', type: 'trigger_incoming_message', data: {} },
            { id: 'ack', type: 'action_send', data: { contentType: 'text', message: 'Ack' } },
            { id: 'typing', type: 'action_presence', data: { presenceAction: 'typing' } },
          ],
          edges: [
            { from: 'incoming', to: 'ack', onceKey: 'ack:{chatId}:{senderDirectJid}', onceTtlMinutes: '30', fieldMap: [] },
            { from: 'ack', to: 'typing', fieldMap: [] },
          ],
        };
        const payload = {
          chatId: '8801000000097@s.whatsapp.net',
          sender: '8801000000097@s.whatsapp.net',
          senderDirectJid: '8801000000097@s.whatsapp.net',
          phone: '8801000000097',
          text: 'Mirpur tomorrow',
        };
        runtime.saveAutomationPendingContext(flowId, payload, {
          flowId,
          route: 'ask_followup',
          type: 'blood_request',
          data: { bloodGroup: 'O Positive' },
          missing: { fields: ['hospital'], count: 1 },
          originalText: 'Need O positive blood',
        });

        const result = await runtime.runAutomationFlow({ id: flowId, name: 'Run Once Pending Context Test' }, definition, 'trigger_incoming_message', payload, { source: 'test' });

        assert.deepStrictEqual(order, ['presence:composing']);
        const ack = result.executions.find((entry) => entry.nodeId === 'ack');
        const typing = result.executions.find((entry) => entry.nodeId === 'typing');
        assert.strictEqual(ack?.skipped, true);
        assert.strictEqual(ack?.result, 'pending context active');
        assert.strictEqual(typing?.pass, true);
        assert.strictEqual(db.prepare("SELECT COUNT(*) AS count FROM automation_pending_context WHERE context_key LIKE 'once:%'").get().count, 0);
      });
    });
  });

  await runTest('automation run-once link skips acknowledgement but continues downstream', async () => {
    await withPendingContextDb(async () => {
      await withRuntime(async (runtime) => {
        const order = [];
        runtime.sendTextMessage = async (_chatId, text) => {
          order.push(text);
          return { key: { id: `stub-${text}` } };
        };
        runtime.sendPresence = async (_chatId, presence) => {
          order.push(`presence:${presence}`);
        };

        const definition = {
          nodes: [
            { id: 'incoming', type: 'trigger_incoming_message', data: {} },
            { id: 'ack', type: 'action_send', data: { contentType: 'text', message: 'Ack' } },
            { id: 'typing', type: 'action_presence', data: { presenceAction: 'typing' } },
          ],
          edges: [
            { from: 'incoming', to: 'ack', onceKey: 'ack:{chatId}:{senderDirectJid}', onceTtlMinutes: '30', fieldMap: [] },
            { from: 'ack', to: 'typing', fieldMap: [] },
          ],
        };
        const payload = {
          chatId: '8801000000098@s.whatsapp.net',
          sender: '8801000000098@s.whatsapp.net',
          senderDirectJid: '8801000000098@s.whatsapp.net',
          text: 'hello',
        };

        await runtime.runAutomationFlow({ id: 92003, name: 'Run Once Continue Test' }, definition, 'trigger_incoming_message', payload, { source: 'test' });
        const second = await runtime.runAutomationFlow({ id: 92003, name: 'Run Once Continue Test' }, definition, 'trigger_incoming_message', payload, { source: 'test' });

        assert.deepStrictEqual(order, ['Ack', 'presence:composing', 'presence:composing']);
        const secondAck = second.executions.find((entry) => entry.nodeId === 'ack');
        const secondTyping = second.executions.find((entry) => entry.nodeId === 'typing');
        assert.strictEqual(secondAck?.skipped, true);
        assert.strictEqual(secondTyping?.pass, true);
      });
    });
  });

  await runTest('send safety waits from previous send, not trigger time', async () => {
    await withRuntime(async (runtime) => {
      runtime.isSendSafetyDisabled = () => false;
      runtime.sendHistory = [];
      runtime.chatSendHistory = new Map();
      runtime.lastSendAt = 0;
      runtime.lastSendChatId = '';
      const firstStart = Date.now();
      await runtime.applySendSafety('8801000000097@s.whatsapp.net', 'text', { sendWaitMs: 250 });
      assert.ok(Date.now() - firstStart < 100, 'first send should not wait without a previous send');

      runtime.lastSendAt = Date.now();
      runtime.lastSendChatId = '8801000000097@s.whatsapp.net';
      const secondStart = Date.now();
      await runtime.applySendSafety('8801000000098@s.whatsapp.net', 'text', { sendWaitMs: 120 });
      assert.ok(Date.now() - secondStart >= 90, 'next send should wait for the remaining previous-send gap');
    });
  });

  await runTest('queued delayed sends keep typing or recording presence until sent', async () => {
    await withRuntime(async (runtime) => {
      runtime.isSendSafetyDisabled = () => false;
      runtime.isConnected = true;
      runtime.sendHistory = [];
      runtime.chatSendHistory = new Map();
      const presence = [];
      runtime.socket = {
        sendPresenceUpdate: async (state, chatId) => {
          presence.push(`${state}:${chatId}`);
        },
      };

      runtime.lastSendAt = Date.now();
      await runtime.queueSend('8801000000096@s.whatsapp.net', { text: 'next' }, async () => {
        presence.push('send:text');
        return { key: { id: 'text-id' } };
      }, { sendWaitMs: 70 });
      assert.deepStrictEqual(presence, [
        'composing:8801000000096@s.whatsapp.net',
        'send:text',
        'paused:8801000000096@s.whatsapp.net',
      ]);

      presence.length = 0;
      runtime.lastSendAt = Date.now();
      await runtime.queueSend('8801000000096@s.whatsapp.net', { audio: { url: 'https://example.com/a.ogg' } }, async () => {
        presence.push('send:audio');
        return { key: { id: 'audio-id' } };
      }, { sendWaitMs: 70 });
      assert.deepStrictEqual(presence, [
        'recording:8801000000096@s.whatsapp.net',
        'send:audio',
        'paused:8801000000096@s.whatsapp.net',
      ]);
    });
  });

  await runTest('bulk send custom delays keep presence until each send attempt finishes', async () => {
    const helpers = createSendHelpers({});
    const events = [];
    const session = {
      sendQueuedDelayPresence: (chatId, kind) => {
        events.push(`presence:${kind}:${chatId}`);
        return async () => events.push(`paused:${chatId}`);
      },
    };
    const job = helpers.bulkStore.createJob('__test_session__', 'text', 2);
    await helpers._test.runBulkSendJob(
      job,
      { session },
      ['8801000000095@s.whatsapp.net', '8801000000094@s.whatsapp.net'],
      {
        kind: 'text',
        send: async (_session, chatId) => {
          events.push(`send:${chatId}`);
        },
      },
      20,
      10
    );
    assert.deepStrictEqual(events, [
      'presence:text:8801000000095@s.whatsapp.net',
      'send:8801000000095@s.whatsapp.net',
      'paused:8801000000095@s.whatsapp.net',
      'presence:text:8801000000094@s.whatsapp.net',
      'send:8801000000094@s.whatsapp.net',
      'paused:8801000000094@s.whatsapp.net',
    ]);
    assert.strictEqual(job.sent, 2);
    assert.strictEqual(job.status, 'completed');
  });

  await runTest('control message sends share the queue without fake typing presence', async () => {
    await withRuntime(async (runtime) => {
      runtime.isConnected = true;
      runtime.ensureConnectedForAutomation = async () => {};
      const sent = [];
      const presences = [];
      const safetyTypes = [];
      runtime.socket = {
        sendMessage: async (chatId, content, options) => {
          sent.push({ chatId, content, options });
          return { key: { id: `sent-${sent.length}` }, message: { protocolMessage: { type: 14, editedMessage: content?.edit ? { conversation: content.text || '' } : undefined, key: content?.edit } } };
        },
        relayMessage: async (chatId, message, options) => {
          sent.push({ chatId, content: { relay: true, message }, options });
          return { key: { id: `relay-${sent.length}` } };
        },
        sendPresenceUpdate: async (presence, chatId) => {
          presences.push(`${presence}:${chatId}`);
        },
      };
      runtime.applySendSafety = async (chatId, contentType, options = {}) => {
        safetyTypes.push(`${contentType}:${chatId}`);
        options.onDelayStart?.({ delayMs: 10, contentType, chatId });
        return 10;
      };

      await runtime.reactToMessage('8801000000093@s.whatsapp.net', { id: 'm1', remoteJid: '8801000000093@s.whatsapp.net' }, ':)');
      await runtime.deleteMessage('8801000000093@s.whatsapp.net', { id: 'm1', remoteJid: '8801000000093@s.whatsapp.net' }, Date.now(), true);
      await runtime.setDisappearingMessages('8801000000093@s.whatsapp.net', 86400);
      await runtime.editMessageContent('8801000000093@s.whatsapp.net', { id: 'm1', remoteJid: '8801000000093@s.whatsapp.net', fromMe: true }, { text: 'edited' });
      await runtime.relayMessage('8801000000093@s.whatsapp.net', { conversation: 'raw' }, { messageId: 'raw-1' });

      assert.deepStrictEqual(safetyTypes, [
        'reaction:8801000000093@s.whatsapp.net',
        'delete:8801000000093@s.whatsapp.net',
        'disappearing:8801000000093@s.whatsapp.net',
        'edit:8801000000093@s.whatsapp.net',
        'relay:8801000000093@s.whatsapp.net',
      ]);
      assert.deepStrictEqual(presences, []);
      assert.strictEqual(sent.length, 5);
    });
  });

  await runTest('group update and participant actions expose all concrete group event triggers', async () => {
    await withRuntime(async (runtime) => {
      const actionTriggers = {
        add: 'trigger_group_add',
        promote: 'trigger_group_promote',
        demote: 'trigger_group_demote',
        modify: 'trigger_group_participant_modify',
      };
      for (const [action, triggerType] of Object.entries(actionTriggers)) {
        const entries = runtime.buildAutomationTriggerEntries('group-participants.update', {
          id: '120363111111111111@g.us',
          author: '8801000000000@s.whatsapp.net',
          participants: ['8801888888888@s.whatsapp.net'],
          action,
        });
        assert.ok(entries.some((entry) => entry.triggerType === triggerType), `expected ${triggerType}`);
      }

      const updateEntries = runtime.buildAutomationTriggerEntries('groups.update', [{
        id: '120363111111111111@g.us',
        author: '8801000000000@s.whatsapp.net',
        subject: 'New subject',
        desc: 'New description',
        inviteCode: 'abc123',
        announce: true,
      }]);
      const types = updateEntries.map((entry) => entry.triggerType);
      assert.ok(types.includes('trigger_group_update'));
      assert.ok(types.includes('trigger_group_subject'));
      assert.ok(types.includes('trigger_group_description'));
      assert.ok(types.includes('trigger_group_invite'));
      assert.ok(types.includes('trigger_group_setting'));
      assert.strictEqual(updateEntries.find((entry) => entry.triggerType === 'trigger_group_setting').outputs.setting, 'announce');
    });
  });

  await runTest('status and newsletter messages expose concrete flow event triggers', async () => {
    await withRuntime(async (runtime) => {
      const statusEntries = runtime.buildAutomationTriggerEntries('messages.upsert', {
        type: 'notify',
        messages: [{
          id: 'status-msg-1',
          chatId: 'status@broadcast',
          sender: '8801000000000@s.whatsapp.net',
          text: 'Story text',
          type: 'text',
          raw: {
            key: { remoteJid: 'status@broadcast', id: 'status-msg-1', participant: '8801000000000@s.whatsapp.net' },
            message: { conversation: 'Story text' },
          },
        }],
      });
      const status = statusEntries.find((entry) => entry.triggerType === 'trigger_status_update');
      assert.ok(status, 'expected WhatsApp Status/story trigger for status@broadcast message');
      assert.strictEqual(status.outputs.chatId, 'status@broadcast');
      assert.strictEqual(status.outputs.messageId, 'status-msg-1');

      const newsletterEntries = runtime.buildAutomationTriggerEntries('messages.upsert', {
        type: 'notify',
        messages: [{
          id: 'newsletter-msg-1',
          chatId: '123456789@newsletter',
          sender: '123456789@newsletter',
          text: 'Newsletter post',
          type: 'text',
          raw: {
            key: { remoteJid: '123456789@newsletter', id: 'newsletter-msg-1' },
            message: { conversation: 'Newsletter post' },
          },
        }],
      });
      const newsletter = newsletterEntries.find((entry) => entry.triggerType === 'trigger_newsletter_message');
      assert.ok(newsletter, 'expected newsletter message trigger for @newsletter message');
      assert.strictEqual(newsletter.outputs.chatId, '123456789@newsletter');
      assert.strictEqual(newsletter.outputs.rawNewsletter.key.id, 'newsletter-msg-1');
    });
  });

  await runTest('group join approval requests expose concrete action triggers', async () => {
    await withRuntime(async (runtime) => {
      const actionTriggers = {
        created: 'trigger_group_join_request_created',
        revoked: 'trigger_group_join_request_revoked',
        rejected: 'trigger_group_join_request_rejected',
      };
      for (const [action, triggerType] of Object.entries(actionTriggers)) {
        const entries = runtime.buildAutomationTriggerEntries('group.join-request', {
          id: '120363111111111111@g.us',
          author: '8801000000000@s.whatsapp.net',
          participant: '999999999999999@lid',
          participantPn: '8801999999999@s.whatsapp.net',
          action,
          method: 'invite_link',
        });
        const types = entries.map((entry) => entry.triggerType);
        assert.ok(types.includes('trigger_group_join_request'), 'generic join request event should still fire');
        assert.ok(types.includes(triggerType), `expected ${triggerType}`);
        const concrete = entries.find((entry) => entry.triggerType === triggerType);
        assert.strictEqual(concrete.outputs.chatId, '120363111111111111@g.us');
        assert.strictEqual(concrete.outputs.participant, '999999999999999@lid');
        assert.strictEqual(concrete.outputs.phone, '8801999999999');
        assert.strictEqual(concrete.outputs.action, action);
        assert.strictEqual(concrete.outputs.method, 'invite_link');
      }
    });
  });

  await runTest('on-demand history sync remains enabled after initial history exists', async () => {
    await withRuntime(async (runtime) => {
      runtime.appendRawEvent('messaging-history.set', {
        syncType: proto.HistorySync.HistorySyncType.FULL,
        chats: [{
          id: '8801000000000@s.whatsapp.net',
          messages: [{
            message: {
              key: {
                remoteJid: '8801000000000@s.whatsapp.net',
                id: 'hist-existing-1',
                fromMe: false,
              },
              messageTimestamp: Math.floor(Date.now() / 1000),
              message: { conversation: 'existing history' },
            },
          }],
        }],
        contacts: [],
        messages: [],
      });

      assert.strictEqual(runtime.shouldRequestFullHistorySync(), true);
      assert.strictEqual(
        runtime.shouldProcessHistorySyncNotification(proto.Message.HistorySyncNotification.create({
          syncType: proto.HistorySync.HistorySyncType.ON_DEMAND,
        })),
        true,
      );
      assert.strictEqual(
        runtime.shouldProcessHistorySyncNotification(proto.Message.HistorySyncNotification.create({
          syncType: proto.HistorySync.HistorySyncType.RECENT,
        })),
        true,
      );
    });
  });

  await runTest('weak retained history does not block full history sync', async () => {
    await withRuntime(async (runtime) => {
      runtime.appendRawEvent('messaging-history.set', {
        syncType: proto.HistorySync.HistorySyncType.ON_DEMAND,
        chats: [],
        contacts: [],
        messages: [],
      });
      runtime.appendRawEvent('messaging-history.set', {
        syncType: proto.HistorySync.HistorySyncType.PUSH_NAME,
        contacts: [{ id: '8801000000000@s.whatsapp.net', notify: 'Saved Name' }],
      });

      assert.strictEqual(runtime.hasStoredHistorySync(), true);
      assert.strictEqual(runtime.hasStoredMessageHistorySync(), false);
      assert.strictEqual(runtime.shouldAutoBackfillInitialHistory(), true);
      assert.strictEqual(runtime.shouldRequestFullHistorySync(), true);
      assert.strictEqual(
        runtime.shouldProcessHistorySyncNotification(proto.Message.HistorySyncNotification.create({
          syncType: proto.HistorySync.HistorySyncType.PUSH_NAME,
        })),
        true,
      );
      assert.strictEqual(
        runtime.shouldProcessHistorySyncNotification(proto.Message.HistorySyncNotification.create({
          syncType: proto.HistorySync.HistorySyncType.RECENT,
        })),
        true,
      );
    });
  });

  await runTest('recent-only retained conversation history does not block full history sync', async () => {
    await withRuntime(async (runtime) => {
      runtime.appendRawEvent('messaging-history.set', {
        syncType: proto.HistorySync.HistorySyncType.RECENT,
        chats: [{
          id: '8801000000000@s.whatsapp.net',
          name: 'Recent Chat',
          messages: [{
            message: {
              key: {
                remoteJid: '8801000000000@s.whatsapp.net',
                id: 'hist-msg-1',
                fromMe: false,
              },
              messageTimestamp: Math.floor(Date.now() / 1000),
              message: { conversation: 'retained history' },
            },
          }],
        }],
        contacts: [],
        messages: [],
      });

      assert.strictEqual(runtime.hasStoredHistorySync(), true);
      assert.strictEqual(runtime.hasStoredMessageHistorySync(), true);
      assert.strictEqual(runtime.shouldAutoBackfillInitialHistory(), false);
      assert.strictEqual(runtime.shouldRequestFullHistorySync(), true);
      assert.strictEqual(
        runtime.shouldProcessHistorySyncNotification(proto.Message.HistorySyncNotification.create({
          syncType: proto.HistorySync.HistorySyncType.RECENT,
        })),
        true,
      );
    });
  });

  await runTest('full retained conversation history still follows Baileys full sync default', async () => {
    await withRuntime(async (runtime) => {
      runtime.appendRawEvent('messaging-history.set', {
        syncType: proto.HistorySync.HistorySyncType.FULL,
        chats: [{
          id: '8801000000000@s.whatsapp.net',
          name: 'Full Chat',
          messages: [{
            message: {
              key: {
                remoteJid: '8801000000000@s.whatsapp.net',
                id: 'hist-full-msg-1',
                fromMe: false,
              },
              messageTimestamp: Math.floor(Date.now() / 1000),
              message: { conversation: 'full retained history' },
            },
          }],
        }],
        contacts: [],
        messages: [],
      });

      assert.strictEqual(runtime.hasStoredHistorySync(), true);
      assert.strictEqual(runtime.hasStoredMessageHistorySync(), true);
      assert.strictEqual(runtime.shouldAutoBackfillInitialHistory(), false);
      assert.strictEqual(runtime.shouldRequestFullHistorySync(), true);
      assert.strictEqual(
        runtime.shouldProcessHistorySyncNotification(proto.Message.HistorySyncNotification.create({
          syncType: proto.HistorySync.HistorySyncType.ON_DEMAND,
        })),
        true,
      );
      assert.strictEqual(
        runtime.shouldProcessHistorySyncNotification(proto.Message.HistorySyncNotification.create({
          syncType: proto.HistorySync.HistorySyncType.RECENT,
        })),
        true,
      );
    });
  });

  await runTest('full history sync uses Baileys desktop browser identity', async () => {
    await withRuntime(async (runtime) => {
      assert.deepStrictEqual(runtime.getBaileysBrowserConfig(true), ['Mac OS', 'Desktop', '14.4.1']);
      assert.strictEqual(runtime.getBaileysBrowserConfig(false), undefined);
    });
  });

  await runTest('initial history backfill anchors use retained raw Baileys keys', async () => {
    await withRuntime(async (runtime) => {
      runtime.isConnected = true;
      runtime.socket = {};
      const calls = [];
      runtime.fetchMessageHistory = async (count, key, timestamp) => {
        calls.push({ count, key, timestamp });
        return 'sync-raw-key';
      };

      runtime.db.prepare(`
        INSERT INTO proj_messages (
          message_id,
          chat_id,
          sender_jid,
          sender_lid,
          sender_pn_jid,
          type,
          text,
          timestamp,
          from_me,
          payload
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        'raw-anchor-1',
        '8801999999999@s.whatsapp.net',
        '8801999999999@s.whatsapp.net',
        '999999999999999@lid',
        '8801999999999@s.whatsapp.net',
        'text',
        'oldest projected message',
        1712345678000,
        0,
        JSON.stringify({
          key: {
            remoteJid: '999999999999999@lid',
            id: 'raw-anchor-1',
            fromMe: false,
          },
          messageTimestamp: 1712345678,
          message: { conversation: 'oldest projected message' },
        }),
      );

      const result = await runtime.requestInitialHistoryBackfill();

      assert.strictEqual(result.requested, 1);
      assert.strictEqual(calls.length, 1);
      assert.strictEqual(calls[0].key.remoteJid, '999999999999999@lid');
      assert.strictEqual(calls[0].key.id, 'raw-anchor-1');
      assert.strictEqual(calls[0].key.fromMe, false);
      assert.strictEqual(calls[0].timestamp, 1712345678000);
    });
  });
})();
