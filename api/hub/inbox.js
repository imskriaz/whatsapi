/* ═══════════════════════════════════════════════════════════════════════════
   WhatsAPI Hub — unified team Inbox engine.

   One customer-message surface across EVERY WhatsApp device/instance:
     · listConversations()  — every chat on every device, merged with the
       per-conversation support state (status/assignee/priority/notes) and
       mapped onto the CRM (hub_contacts by phone).
     · readThread()         — the message timeline of one conversation,
       WhatsApp-Web visibility rules, sender identities, media kinds.
     · sendReply()          — reply over the owning device's live socket
       (direct chats AND groups — sends to the chat jid, not a phone).
     · updateConversation() — support workflow state (open/pending/resolved,
       assignee, priority, starred, notes, last-read tracking).

   All session reads are readonly + WAL-safe; the support state lives in
   control.sqlite (inbox_conversations) so nothing ever writes to a session
   projection DB from here.
   ═══════════════════════════════════════════════════════════════════════════ */

'use strict';

const path = require('path');
const fs = require('fs');
const Database = require('better-sqlite3');

/* Same visibility rule the WhatsApp Web parity UI applies to chat timelines:
 * invisible protocol stubs + non-content types never surface as messages. */
const INVISIBLE_STUB_TYPES = [
  'E2E_ENCRYPTED', 'E2E_ENCRYPTED_NOW', 'CIPHERTEXT',
  'BIZ_COEX_PRIVACY_TRANSITION', 'BIZ_COEX_PRIVACY_INIT',
  'BIZ_PRIVACY_MODE_TO_FB', 'BIZ_PRIVACY_MODE_INIT_FB',
];
const NON_CONTENT_TYPES = [
  'reaction', 'poll_vote', 'notification', 'system', 'protocol',
  'encEventResponseMessage', 'secretEncryptedMessage',
];
const VISIBLE_MSG_SQL = `(m.is_deleted = 0 OR m.is_deleted IS NULL)
  AND (m.stub_type IS NULL OR m.stub_type = '' OR m.stub_type NOT IN (${INVISIBLE_STUB_TYPES.map(() => '?').join(',')}))
  AND COALESCE(m.type, '') NOT IN (${NON_CONTENT_TYPES.map(() => '?').join(',')})`;
const VISIBLE_MSG_PARAMS = [...INVISIBLE_STUB_TYPES, ...NON_CONTENT_TYPES];

const INBOX_STATUSES = ['open', 'pending', 'resolved'];
const INBOX_PRIORITIES = ['low', 'normal', 'high'];

const CHAT_KIND_LABELS = { direct: 'Direct', group: 'Group', newsletter: 'Channel', community: 'Community', unknown: 'Chat' };

function openSessionDbReadonly(sqlitePath) {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      // `timeout` installs the busy handler inside the open call itself —
      // no more execSync('sleep') backoff, which froze the event loop.
      const handle = new Database(sqlitePath, { readonly: true, fileMustExist: true, timeout: 3000 });
      handle.pragma('busy_timeout = 3000');
      return handle;
    } catch (err) {
      if (attempt === 1 || !/busy|locked/i.test(String(err?.message || ''))) return null;
    }
  }
  return null;
}

function tableExists(db, name) {
  try {
    return !!db.prepare(`SELECT 1 FROM sqlite_master WHERE type='table' AND name=?`).get(name);
  } catch { return false; }
}

function jidToPhone(chatId) {
  const jid = String(chatId || '');
  if (!jid) return null;
  if (/(^|@)g\.us$/.test(jid) || /(^|@)newsletter$/.test(jid) || /(^|@)broadcast$/.test(jid)) return null;
  const m = jid.match(/^(\d{6,20})@/);
  return m ? `+${m[1]}` : null;
}

function chatKind(chatId) {
  const jid = String(chatId || '');
  if (/@g\.us$/.test(jid)) return 'group';
  if (/@newsletter$/.test(jid)) return 'newsletter';
  if (/@s\.whatsapp\.net$/.test(jid)) return 'direct';
  return 'unknown';
}

function previewOf(row) {
  const text = String(row?.text || row?.caption || '').replace(/\s+/g, ' ').trim();
  if (text) return text.slice(0, 90);
  const type = String(row?.type || 'message');
  const nice = { image: '📷 Photo', video: '🎥 Video', audio: '🎧 Audio', sticker: '✨ Sticker', document: '📄 Document', contact: '👤 Contact', location: '📍 Location', poll: '📊 Poll', revoked: '🚫 Deleted message' }[type];
  return nice ? `${nice}` : `[${type}]`;
}

function ensureInboxTables(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS inbox_conversations (
      session_id TEXT NOT NULL,
      chat_id TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'open',
      assignee TEXT,
      priority TEXT,
      starred INTEGER NOT NULL DEFAULT 0,
      notes TEXT,
      last_read_at INTEGER,
      assigned_at INTEGER,
      updated_at INTEGER NOT NULL,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (session_id, chat_id)
    );
    CREATE INDEX IF NOT EXISTS idx_inbox_conv_status ON inbox_conversations (status);
    CREATE INDEX IF NOT EXISTS idx_inbox_conv_assignee ON inbox_conversations (assignee);
  `);
}

/* ── Session inventory: disk sessions + live manager labels ────────────── */
function sessionInventory(manager, dataDir, accessibleIds = null) {
  const root = path.join(dataDir, 'sessions');
  let ids = [];
  try {
    if (typeof manager?.listStoredSessionIds === 'function') ids = manager.listStoredSessionIds() || [];
    else ids = fs.readdirSync(root);
  } catch { ids = []; }
  const live = new Map();
  try {
    for (const s of (manager?.getAllSessions?.() || [])) {
      const sid = String(s?.sessionId || '').trim();
      if (!sid) continue;
      live.set(sid, s);
    }
  } catch {}
  return ids
    .map((id) => String(id || '').trim())
    .filter(Boolean)
    /* User scoping: null = every stored session (super admin / internal);
     * a Set = only the sessions this user owns or that were shared. */
    .filter((id) => !accessibleIds || accessibleIds.has(id))
    .map((id) => {
      const sqlitePath = path.join(root, id, 'session.sqlite');
      const s = live.get(id) || null;
      const status = String(s?.status || s?.connectionStatus || '').toLowerCase() || (s?.isConnected ? 'connected' : 'offline');
      return {
        sessionId: id,
        sqlitePath: fs.existsSync(sqlitePath) ? sqlitePath : null,
        live: !!s,
        connected: status === 'connected' || s?.isConnected === true,
        status,
        label: String(s?.name || s?.metadata?.label || s?.phoneNumber || '').trim() || (s?.phoneNumber ? String(s.phoneNumber) : ''),
        phone: s?.phoneNumber ? String(s.phoneNumber) : null,
      };
    });
}

/* ── Conversation list across every device ─────────────────────────────── */
function listConversations({ db, manager, dataDir, user, filter = 'all', sessionId = '', q = '', page = 1, perPage = 30, accessibleIds = null }) {
  ensureInboxTables(db);
  const sessions = sessionInventory(manager, dataDir, accessibleIds)
    .filter((s) => (sessionId ? s.sessionId === sessionId : true));

  const convRows = [];
  const inboxState = new Map(
    db.prepare('SELECT * FROM inbox_conversations').all()
      .map((r) => [`${r.session_id}\u0000${r.chat_id}`, r])
  );

  for (const session of sessions) {
    if (!session.sqlitePath) continue;
    const sdb = openSessionDbReadonly(session.sqlitePath);
    if (!sdb) continue;
    try {
      if (!tableExists(sdb, 'proj_chats')) continue;

      /* Chats + unified contact identity + GROUP SUBJECT (the canonical
       * group name lives in proj_group — proj_chats.display_name is nulled
       * for groups by the schema migration, by design). */
      /* Group names live in proj_group.subject; guard for DBs without it. */
      const hasGroups = tableExists(sdb, 'proj_group');
      const groupJoin = hasGroups ? 'LEFT JOIN proj_group g ON g.group_jid = ch.chat_id' : '';
      const resolved = hasGroups ? "COALESCE(ch.display_name, NULLIF(g.subject, ''))" : 'ch.display_name';
      const chats = sdb.prepare(`
        SELECT ch.chat_id, ch.chat_kind, ch.display_name AS chat_display_name,
               ch.unread_count, ch.pinned, ch.archived, ch.conversation_ts,
               ${resolved} AS resolved_name,
               COALESCE(NULLIF(c.display_name, ''), NULLIF(c.push_name, ''), NULLIF(c.verified_name, ''),
                        NULLIF(c.short_name, ''), CASE WHEN c.phone IS NOT NULL THEN '+' || c.phone END) AS contact_name,
               c.phone AS contact_phone, c.about AS wa_about, c.is_business AS wa_is_business
        FROM proj_chats ch
        ${groupJoin}
        LEFT JOIN proj_contact_unified c
          ON c.canonical_jid = ch.chat_id OR c.pn_jid = ch.chat_id OR c.lid_jid = ch.chat_id
        WHERE ch.chat_kind IN ('direct','group') OR ch.chat_kind IS NULL OR ch.chat_kind = ''
      `).all();

      /* Last VISIBLE message per chat in one windowed query. */
      const lastMsgs = new Map();
      if (tableExists(sdb, 'proj_messages')) {
        const rows = sdb.prepare(`
          SELECT chat_id, message_id, from_me, ack, type, text, caption, timestamp, sender_name
          FROM (
            SELECT m.chat_id, m.message_id, m.from_me, m.ack, m.type, m.text, m.caption, m.timestamp, m.sender_name,
                   ROW_NUMBER() OVER (PARTITION BY m.chat_id ORDER BY m.timestamp DESC, m.message_id DESC) AS rn
            FROM proj_messages m
            WHERE ${VISIBLE_MSG_SQL}
          ) WHERE rn = 1
        `).all(...VISIBLE_MSG_PARAMS);
        for (const r of rows) lastMsgs.set(r.chat_id, r);
      }

      for (const ch of chats) {
        const kind = ch.chat_kind || chatKind(ch.chat_id);
        const last = lastMsgs.get(ch.chat_id) || null;
        const key = `${session.sessionId}\u0000${ch.chat_id}`;
        const state = inboxState.get(key) || null;
        const phone = kind === 'direct' ? (ch.contact_phone ? `+${String(ch.contact_phone).replace(/^\+/, '')}` : jidToPhone(ch.chat_id)) : null;
        convRows.push({
          session_id: session.sessionId,
          session_label: session.label || session.sessionId,
          session_connected: session.connected,
          chat_id: ch.chat_id,
          chat_kind: kind,
          chat_kind_label: CHAT_KIND_LABELS[kind] || 'Chat',
          display_name: ch.resolved_name || ch.contact_name || (phone ? phone : ch.chat_id),
          phone,
          wa_about: ch.wa_about || null,
          wa_is_business: !!ch.wa_is_business,
          unread_count: Math.max(0, Number(ch.unread_count || 0)),
          pinned: !!ch.pinned,
          archived: !!ch.archived,
          last_message: last ? {
            id: last.message_id,
            from_me: !!last.from_me,
            ack: last.ack == null ? null : Number(last.ack),
            type: last.type,
            preview: previewOf(last),
            timestamp: Number(last.timestamp || 0),
            sender_name: last.sender_name || null,
          } : null,
          last_ts: last ? Number(last.timestamp || 0) : Number(ch.conversation_ts || 0),
          has_messages: !!last,
          /* support workflow state (control db) */
          status: state ? state.status : 'open',
          assignee: state ? state.assignee : null,
          priority: state ? state.priority : 'normal',
          starred: state ? !!state.starred : false,
          notes: state ? state.notes : null,
          last_read_at: state?.last_read_at ? Number(state.last_read_at) : null,
        });
      }
    } catch { /* skip unreadable session */ }
    finally { try { sdb.close(); } catch {} }
  }

  /* CRM mapping: hub_contacts by phone for direct chats. */
  const phoneToContact = new Map();
  const phones = [...new Set(convRows.map((r) => r.phone).filter(Boolean))];
  for (let i = 0; i < phones.length; i += 300) {
    const chunk = phones.slice(i, i + 300);
    const rows = db.prepare(
      `SELECT id, phone, name, lifecycle, tags, company, email, owner, notes, last_seen_at FROM hub_contacts WHERE phone IN (${chunk.map(() => '?').join(',')})`
    ).all(...chunk);
    for (const r of rows) if (!phoneToContact.has(r.phone)) phoneToContact.set(r.phone, r);
  }
  for (const r of convRows) {
    const crm = r.phone ? phoneToContact.get(r.phone.replace(/^\+/, '')) || phoneToContact.get(r.phone) : null;
    r.crm = crm ? {
      id: crm.id, name: crm.name, lifecycle: crm.lifecycle,
      tags: (() => { try { return JSON.parse(crm.tags || '[]'); } catch { return []; } })(),
      company: crm.company, email: crm.email, owner: crm.owner,
      notes: crm.notes, last_seen_at: crm.last_seen_at ? Number(crm.last_seen_at) : null,
    } : null;
  }

  /* counts over the full set (before filtering) */
  const counts = {
    all: convRows.length,
    unread: convRows.filter((r) => r.unread_count > 0).length,
    open: convRows.filter((r) => r.status === 'open').length,
    pending: convRows.filter((r) => r.status === 'pending').length,
    resolved: convRows.filter((r) => r.status === 'resolved').length,
    unassigned: convRows.filter((r) => !r.assignee).length,
    mine: convRows.filter((r) => r.assignee === user?.username).length,
  };

  const me = String(user?.username || '');
  let items = convRows;
  if (filter === 'unread') items = items.filter((r) => r.unread_count > 0);
  else if (filter === 'open') items = items.filter((r) => r.status === 'open');
  else if (filter === 'pending') items = items.filter((r) => r.status === 'pending');
  else if (filter === 'resolved') items = items.filter((r) => r.status === 'resolved');
  else if (filter === 'unassigned') items = items.filter((r) => !r.assignee);
  else if (filter === 'mine') items = items.filter((r) => r.assignee === me);
  else if (filter === 'chats') items = items.filter((r) => r.has_messages);

  if (q) {
    const needle = q.toLowerCase();
    items = items.filter((r) =>
      String(r.display_name || '').toLowerCase().includes(needle)
      || String(r.phone || '').toLowerCase().includes(needle)
      || String(r.chat_id || '').toLowerCase().includes(needle)
      || (r.last_message && String(r.last_message.preview || '').toLowerCase().includes(needle))
      || String(r.crm?.company || '').toLowerCase().includes(needle)
      || (r.crm?.tags || []).some((t) => String(t).toLowerCase().includes(needle))
    );
  }

  /* WhatsApp-Web order: pinned first, then freshest last message. */
  items.sort((a, b) => (b.pinned - a.pinned) || (b.last_ts - a.last_ts));

  const total = items.length;
  page = Math.max(1, parseInt(page, 10) || 1);
  perPage = Math.max(5, Math.min(80, parseInt(perPage, 10) || 30));
  const slice = items.slice((page - 1) * perPage, page * perPage);
  return {
    items: slice,
    total, page, perPage,
    pages: Math.max(1, Math.ceil(total / perPage)),
    counts,
    sessions: sessions.map((s) => ({ id: s.sessionId, label: s.label || s.sessionId, connected: s.connected, status: s.status, has_db: !!s.sqlitePath })),
  };
}

/* ── One conversation's timeline + CRM detail ──────────────────────────── */
function readThread({ db, manager, dataDir, sessionId, chatId, limit = 40, beforeTs = 0, accessibleIds = null }) {
  ensureInboxTables(db);
  if (accessibleIds && !accessibleIds.has(String(sessionId || ''))) {
    return { error: 'forbidden', message: 'You do not have access to this device.' };
  }
  const session = sessionInventory(manager, dataDir, accessibleIds).find((s) => s.sessionId === sessionId);
  if (!session?.sqlitePath) return { error: 'not_found', message: 'This device has no stored chats yet.' };
  const sdb = openSessionDbReadonly(session.sqlitePath);
  if (!sdb) return { error: 'not_found', message: 'This device chat store is not readable right now.' };
  try {
    if (!tableExists(sdb, 'proj_messages')) return { error: 'not_found', message: 'This device has no messages yet.' };

    const cap = Math.max(10, Math.min(80, parseInt(limit, 10) || 40));
    const before = Number(beforeTs) > 0 ? Number(beforeTs) : null;
    const rows = sdb.prepare(`
      SELECT m.message_id, m.chat_id, m.sender_jid, m.sender_lid, m.sender_phone, m.sender_name,
             m.type, m.text, m.caption, m.timestamp, m.from_me, m.ack, m.is_edited, m.is_deleted,
             mm.media_kind, mm.mime_type, mm.file_name,
             COALESCE(NULLIF(sc.display_name, ''), NULLIF(sc.push_name, ''), NULLIF(sc.short_name, ''),
                      CASE WHEN sc.phone IS NOT NULL THEN '+' || sc.phone END) AS sender_contact_name
      FROM proj_messages m
      LEFT JOIN proj_message_media mm ON mm.message_id = m.message_id
      LEFT JOIN proj_contact_unified sc
        ON sc.canonical_jid = m.sender_jid OR sc.pn_jid = m.sender_jid OR sc.lid_jid = m.sender_jid
           OR sc.canonical_jid = m.sender_lid OR sc.pn_jid = m.sender_lid OR sc.lid_jid = m.sender_lid
      WHERE m.chat_id = ? ${before ? 'AND m.timestamp < ?' : ''}
        AND ${VISIBLE_MSG_SQL}
      ORDER BY m.timestamp DESC, m.message_id DESC
      LIMIT ?
    `).all(chatId, ...(before ? [before] : []), ...VISIBLE_MSG_PARAMS, cap);

    const messages = rows.reverse().map((r) => ({
      id: r.message_id,
      from_me: !!r.from_me,
      ack: r.ack == null ? null : Number(r.ack),
      type: r.type || 'text',
      text: r.text || r.caption || null,
      media: r.media_kind ? { kind: r.media_kind, mime: r.mime_type, name: r.file_name } : null,
      sender: r.from_me ? null : {
        jid: r.sender_jid || r.sender_lid || null,
        phone: r.sender_phone || jidToPhone(r.sender_jid || r.sender_lid || '') || null,
        name: r.sender_name || r.sender_contact_name || null,
      },
      timestamp: Number(r.timestamp || 0),
      is_edited: !!r.is_edited,
    }));

    /* Conversation identity + CRM (group subject = the group's name) */
    const hasGroups = tableExists(sdb, 'proj_group');
    const groupJoin = hasGroups ? 'LEFT JOIN proj_group g ON g.group_jid = ch.chat_id' : '';
    const resolved = hasGroups ? "COALESCE(ch.display_name, NULLIF(g.subject, ''))" : 'ch.display_name';
    const picResolved = hasGroups ? 'COALESCE(ch.profile_picture, g.profile_picture)' : 'ch.profile_picture';
    const chat = sdb.prepare(`
      SELECT ch.chat_id, ch.chat_kind, ch.unread_count, ch.pinned, ch.archived,
             ${resolved} AS resolved_name,
             COALESCE(NULLIF(c.display_name, ''), NULLIF(c.push_name, ''), NULLIF(c.verified_name, ''),
                      NULLIF(c.short_name, ''), CASE WHEN c.phone IS NOT NULL THEN '+' || c.phone END) AS contact_name,
             c.phone AS contact_phone, c.about AS wa_about, c.is_business AS wa_is_business,
             c.display_name AS wa_display_name, c.push_name AS wa_push_name,
             c.short_name AS wa_short_name, c.verified_name AS wa_verified_name,
             c.canonical_jid AS wa_jid, c.lid_jid AS wa_lid, ${picResolved} AS profile_picture
      FROM proj_chats ch
      ${groupJoin}
      LEFT JOIN proj_contact_unified c
        ON c.canonical_jid = ch.chat_id OR c.pn_jid = ch.chat_id OR c.lid_jid = ch.chat_id
      WHERE ch.chat_id = ? LIMIT 1
    `).get(chatId) || { chat_id: chatId, chat_kind: chatKind(chatId) };
    const kind = chat.chat_kind || chatKind(chatId);
    const phone = kind === 'direct'
      ? (chat.contact_phone ? `+${String(chat.contact_phone).replace(/^\+/, '')}` : jidToPhone(chatId))
      : null;

    let crm = null;
    if (phone) {
      const row = db.prepare('SELECT * FROM hub_contacts WHERE phone = ?').get(phone.replace(/^\+/, ''))
        || db.prepare('SELECT * FROM hub_contacts WHERE phone = ?').get(phone);
      if (row) crm = row;
    }

    const state = db.prepare('SELECT * FROM inbox_conversations WHERE session_id = ? AND chat_id = ?').get(sessionId, chatId) || null;
    const participantCount = kind === 'group' && tableExists(sdb, 'proj_group_participant')
      ? Number(sdb.prepare('SELECT COUNT(*) c FROM proj_group_participant WHERE group_jid = ?').get(chatId)?.c || 0)
      : null;

    return {
      session: { id: session.sessionId, label: session.label || session.sessionId, connected: session.connected, phone: session.phone },
      chat: {
        chat_id: chatId,
        chat_kind: kind,
        chat_kind_label: CHAT_KIND_LABELS[kind] || 'Chat',
        display_name: chat.resolved_name || chat.contact_name || phone || chatId,
        phone,
        unread_count: Math.max(0, Number(chat.unread_count || 0)),
        participant_count: participantCount,
        wa_about: chat.wa_about || null,
        wa_is_business: !!chat.wa_is_business,
        profile_picture: chat.profile_picture || null,
      },
      crm: crm ? {
        id: crm.id, phone: crm.phone, name: crm.name, email: crm.email, company: crm.company,
        lifecycle: crm.lifecycle, tags: (() => { try { return JSON.parse(crm.tags || '[]'); } catch { return []; } })(),
        owner: crm.owner, notes: crm.notes, score: crm.score,
        given_name: crm.given_name, family_name: crm.family_name,
        org_title: crm.org_title, org_department: crm.org_department, website: crm.website,
        birthday: crm.birthday, address_city: crm.address_city, address_country: crm.address_country,
        last_seen_at: crm.last_seen_at ? Number(crm.last_seen_at) : null,
        created_at: crm.created_at ? Number(crm.created_at) : null,
      } : null,
      state: {
        status: state ? state.status : 'open',
        assignee: state ? state.assignee : null,
        priority: state ? state.priority : 'normal',
        starred: state ? !!state.starred : false,
        notes: state ? state.notes : null,
        last_read_at: state?.last_read_at ? Number(state.last_read_at) : null,
      },
      messages,
      has_more: rows.length >= cap,
    };
  } finally {
    try { sdb.close(); } catch {}
  }
}

/* ── Support workflow state upsert ─────────────────────────────────────── */
function updateConversation({ db, sessionId, chatId, patch = {}, actor = '' }) {
  ensureInboxTables(db);
  const now = Date.now();
  const existing = db.prepare('SELECT * FROM inbox_conversations WHERE session_id = ? AND chat_id = ?').get(sessionId, chatId);
  const next = {
    status: INBOX_STATUSES.includes(patch.status) ? patch.status : (existing?.status || 'open'),
    assignee: patch.assignee !== undefined ? (patch.assignee ? String(patch.assignee).slice(0, 80) : null) : (existing?.assignee ?? null),
    priority: patch.priority !== undefined ? (INBOX_PRIORITIES.includes(patch.priority) ? patch.priority : null) : (existing?.priority ?? 'normal'),
    starred: patch.starred !== undefined ? (patch.starred ? 1 : 0) : (existing?.starred ?? 0),
    notes: patch.notes !== undefined ? String(patch.notes || '').slice(0, 2000) : (existing?.notes ?? null),
    last_read_at: patch.mark_read ? now : (existing?.last_read_at ?? null),
  };
  if (patch.assignee && patch.assignee !== existing?.assignee) next.assigned_at = now;
  else next.assigned_at = existing?.assigned_at ?? null;

  db.prepare(`
    INSERT INTO inbox_conversations (session_id, chat_id, status, assignee, priority, starred, notes, last_read_at, assigned_at, updated_at, created_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(session_id, chat_id) DO UPDATE SET
      status = excluded.status, assignee = excluded.assignee, priority = excluded.priority,
      starred = excluded.starred, notes = excluded.notes, last_read_at = excluded.last_read_at,
      assigned_at = excluded.assigned_at, updated_at = excluded.updated_at
  `).run(sessionId, chatId, next.status, next.assignee, next.priority, next.starred, next.notes, next.last_read_at, next.assigned_at, now, existing?.created_at || now);
  return db.prepare('SELECT * FROM inbox_conversations WHERE session_id = ? AND chat_id = ?').get(sessionId, chatId);
}

/* ── Unread badge number for the shell (cheap, no items) ───────────────── */
function unreadTotal({ manager, dataDir, accessibleIds = null }) {
  let total = 0;
  for (const session of sessionInventory(manager, dataDir, accessibleIds)) {
    if (!session.sqlitePath) continue;
    const sdb = openSessionDbReadonly(session.sqlitePath);
    if (!sdb) continue;
    try {
      if (!tableExists(sdb, 'proj_chats')) continue;
      total += Number(sdb.prepare('SELECT COALESCE(SUM(unread_count), 0) c FROM proj_chats WHERE archived = 0').get().c || 0);
    } catch {}
    finally { try { sdb.close(); } catch {} }
  }
  return total;
}

module.exports = {
  listConversations,
  readThread,
  updateConversation,
  unreadTotal,
  ensureInboxTables,
  INVISIBLE_STUB_TYPES,
  NON_CONTENT_TYPES,
};
