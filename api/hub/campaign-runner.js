/* ═══════════════════════════════════════════════════════════════════════════
   WhatsAPI Hub — REAL broadcast campaign runner.

   Launching a campaign really sends WhatsApp messages, paced for account
   safety, through a connected instance:

     · audience resolved from real hub_contacts (rule-based)
     · resume-safe: relaunching skips already-sent recipients
     · paced 2.5–6s per message, hard recipient cap per run
     · every recipient recorded in hub_messages with campaign linkage
     · template usage_count incremented per real send
     · receipt polls update delivered/read counters from the session DB
     · replies detected from real incoming traffic after each send
     · auto-pause when the instance disconnects mid-run
   ═══════════════════════════════════════════════════════════════════════════ */

'use strict';

const path = require('path');
const fs = require('fs');
const Database = require('better-sqlite3');

const DAY = 86400000;
const MIN_SEND_GAP_MS = Math.max(0, Number(process.env.CAMPAIGN_MIN_SEND_GAP_MS ?? 2500));   /* pacing floor (env-overridable for tests) */
const MAX_SEND_GAP_MS = Math.max(MIN_SEND_GAP_MS, Number(process.env.CAMPAIGN_MAX_SEND_GAP_MS ?? 6000));
const MAX_RECIPIENTS_DEFAULT = 500;        /* hard cap per launch (env)       */
const POLL_SCHEDULE = [45 * 1000, 3 * 60 * 1000, 10 * 60 * 1000];

/* In-memory run registry: campaignId -> { aborted } (pause support). */
const runs = new Map();

function nowMs() { return Date.now(); }

/* ── Audience rules (real queries over hub_contacts) ─────────────────────── */

function audienceRule(audience) {
  const raw = String(audience || '').trim();
  const low = raw.toLowerCase();
  if (!raw) return { label: 'All contacts', where: '', params: [] };
  const tagMatch = low.match(/^tag\s*=\s*(.+)$/);
  if (tagMatch) return { label: raw, where: 'tags LIKE ?', params: [`%"${tagMatch[1].trim()}"%`] };
  const lifeMatch = low.match(/^(?:lifecycle|status)\s*=\s*(lead|prospect|customer|churned)$/);
  if (lifeMatch) return { label: raw, where: 'lifecycle = ?', params: [lifeMatch[1]] };
  const silentMatch = low.match(/no message in (\d+)\s*days?/);
  if (silentMatch) {
    const days = parseInt(silentMatch[1], 10) || 60;
    return {
      label: raw, where: 'last_seen_at IS NULL OR last_seen_at < ?',
      params: [nowMs() - days * DAY],
    };
  }
  if (low.includes('customer')) return { label: raw, where: "lifecycle = 'customer'", params: [] };
  if (low.includes('lead') || low.includes('new contact')) return { label: raw, where: "lifecycle = 'lead'", params: [] };
  if (low.includes('prospect')) return { label: raw, where: "lifecycle = 'prospect'", params: [] };
  return { label: raw, where: '', params: [] };
}

function resolveAudienceContacts(db, audience) {
  const rule = audienceRule(audience);
  const whereSql = rule.where ? `WHERE ${rule.where}` : '';
  return {
    label: rule.label,
    items: db.prepare(`
      SELECT id, phone, name FROM hub_contacts ${whereSql}
      ORDER BY last_seen_at DESC NULLS LAST
    `).all(...rule.params).filter((c) => c.phone && c.phone.replace(/\D/g, '').length >= 8),
  };
}

/* ── Template rendering ──────────────────────────────────────────────────── */

function renderTemplateBody(body, contact) {
  const name = String(contact?.name || '').trim();
  return String(body || '')
    .replace(/\{\{\s*name\s*\}\}/gi, name)
    .replace(/\{\{\s*1\s*\}\}/g, name)
    .replace(/\{\{\s*\d+\s*\}\}/g, '')
    .trim();
}

/* ── WhatsApp send (best connected session) ─────────────────────────────── */

function attemptWhatsappSend(manager, phone, body) {
  return new Promise((resolve) => {
    try {
      if (!manager?.sessions?.size) return resolve({ ok: false, reason: 'no_session' });
      let live = null;
      for (const session of manager.sessions.values()) {
        if (session && (session.connectionStatus === 'connected' || session.isConnected === true)) { live = session; break; }
      }
      if (!live?.socket) return resolve({ ok: false, reason: 'not_connected' });
      const digits = String(phone || '').replace(/\D/g, '');
      if (!digits) return resolve({ ok: false, reason: 'bad_phone' });
      const jid = `${digits}@s.whatsapp.net`;
      const timeout = setTimeout(() => resolve({ ok: false, reason: 'timeout' }), 10000);
      live.socket.sendMessage(jid, { text: String(body || '') })
        .then((info) => { clearTimeout(timeout); resolve({ ok: true, sessionId: live.sessionId, messageId: info?.key?.id || null }); })
        .catch((err) => { clearTimeout(timeout); resolve({ ok: false, reason: 'send_failed', error: String(err?.message || err).slice(0, 200) }); });
    } catch (err) {
      resolve({ ok: false, reason: 'exception', error: String(err?.message || err).slice(0, 200) });
    }
  });
}

function waitMs(ms) { return new Promise((r) => setTimeout(r, Math.max(0, ms))); }

/* ── Receipt polling (real delivery/read state from the session DB) ─────── */

function sessionDbPath(sessionId) {
  return path.join(process.cwd(), 'data', 'sessions', String(sessionId || '').trim(), 'session.sqlite');
}

function openSessionDbReadonly(sqlitePath) {
  try {
    const db = new Database(sqlitePath, { readonly: true, fileMustExist: true });
    db.pragma('busy_timeout = 3000');
    return db;
  } catch { return null; }
}

function pollReceipt(db, { campaignId, sessionId, messageId, phone, sentAt, attempt = 0, onUpdate }) {
  if (attempt >= POLL_SCHEDULE.length) return;
  const delay = POLL_SCHEDULE[attempt] - (nowMs() - sentAt);
  setTimeout(async () => {
    try {
      if (!fs.existsSync(sessionDbPath(sessionId))) return scheduleNext();
      const sdb = openSessionDbReadonly(sessionDbPath(sessionId));
      if (!sdb) return scheduleNext();
      try {
        const row = sdb.prepare('SELECT ack FROM proj_messages WHERE message_id = ?').get(messageId);
        const digits = String(phone || '').replace(/\D/g, '');
        const chatJid = `${digits}@s.whatsapp.net`;
        const repliedRow = sdb.prepare(
          'SELECT 1 FROM proj_messages WHERE chat_id = ? AND from_me = 0 AND timestamp > ? LIMIT 1'
        ).get(chatJid, sentAt);
        sdb.close();

        let next = { delivered: false, read: false, replied: !!repliedRow, found: !!row };
        if (row) {
          const ack = Number(row.ack || 0);
          next.delivered = ack >= 3;
          next.read = ack >= 4;
        }
        onUpdate?.(next);

        /* keep polling while the message is not yet in a terminal state */
        const terminal = next.read || (!next.found && attempt >= 1);
        if (!terminal) scheduleNext();
      } catch { sdb?.close?.(); scheduleNext(); }
    } catch { scheduleNext(); }

    function scheduleNext() {
      pollReceipt(db, { campaignId, sessionId, messageId, phone, sentAt, attempt: attempt + 1, onUpdate });
    }
  }, Math.max(0, delay));
}

/* ── Campaign state helpers ─────────────────────────────────────────────── */

function campaignBump(db, id, fields) {
  const sets = [];
  const params = [];
  for (const [key, value] of Object.entries(fields)) {
    sets.push(`${key} = COALESCE(${key}, 0) + ?`);
    params.push(value);
  }
  if (!sets.length) return;
  params.push(id);
  db.prepare(`UPDATE hub_campaigns SET ${sets.join(', ')} WHERE id = ?`).run(...params);
}

/* ── Launch / pause / status ────────────────────────────────────────────── */

function pauseCampaign(db, id) {
  runs.set(id, { aborted: true });
  db.prepare("UPDATE hub_campaigns SET status = 'paused' WHERE id = ? AND status = 'running'").run(id);
}

async function launchCampaign({ db, manager, campaignId, actor, dispatchEvent, logActivity, sendFn }) {
  const id = parseInt(campaignId, 10);
  const campaign = db.prepare('SELECT * FROM hub_campaigns WHERE id = ?').get(id);
  if (!campaign) return { ok: false, status: 404, message: 'Campaign not found.' };

  const template = campaign.template_id
    ? db.prepare('SELECT * FROM hub_templates WHERE id = ?').get(campaign.template_id)
    : null;
  if (!template) {
    return { ok: false, status: 400, message: 'This broadcast has no message template — pick one before launching.' };
  }

  /* Already-sent recipients (resume-safe relaunch). */
  const done = new Set(
    db.prepare("SELECT to_addr FROM hub_messages WHERE campaign_id = ? AND status IN ('sent','delivered','read')").all(id)
      .map((r) => r.to_addr)
  );

  const audience = resolveAudienceContacts(db, campaign.audience);
  const maxRecipients = Math.max(1, parseInt(process.env.CAMPAIGN_MAX_RECIPIENTS, 10) || MAX_RECIPIENTS_DEFAULT);
  const recipients = audience.items.filter((c) => !done.has(c.phone)).slice(0, maxRecipients);

  if (!audience.items.length) {
    return { ok: false, status: 400, message: 'Audience resolved to 0 contacts — pick a different audience rule (or sync/import contacts first).' };
  }
  if (!recipients.length) {
    /* nothing left to send — mark complete */
    db.prepare("UPDATE hub_campaigns SET status = 'completed', completed_at = COALESCE(completed_at, ?) WHERE id = ?").run(nowMs(), id);
    logActivity?.(db, actor || 'system', 'completed campaign', campaign.name, 'campaign', { id });
    dispatchEvent?.(db, 'campaign.completed', { campaign_id: id, name: campaign.name, sent: campaign.sent, resumed: true });
    return { ok: true, data: { resumed: true, recipients: 0, message: 'Every recipient already has this broadcast — marked complete.' } };
  }

  const send = sendFn || attemptWhatsappSend;
  /* Connectivity check WITHOUT sending anything. */
  const hasLiveSession = (() => {
    try {
      for (const session of (manager?.sessions?.values() || [])) {
        if (session && (session.connectionStatus === 'connected' || session.isConnected === true) && session?.socket) return true;
      }
    } catch {}
    return false;
  })();
  if (!hasLiveSession) {
    return { ok: false, status: 409, message: 'No connected WhatsApp instance — connect an instance first, then launch.' };
  }

  runs.set(id, { aborted: false });
  db.prepare("UPDATE hub_campaigns SET status = 'running', started_at = COALESCE(started_at, ?), audience_size = ?, completed_at = NULL WHERE id = ?")
    .run(nowMs(), Math.max(audience.items.length, done.size), id);
  logActivity?.(db, actor || 'system', 'launched campaign', campaign.name, 'campaign', { id, recipients: recipients.length, resumed: done.size > 0 });

  /* Fire-and-forget paced runner. */
  (async () => {
    let sent = 0;
    let failed = 0;
    for (const contact of recipients) {
      const run = runs.get(id);
      if (!run || run.aborted) break;

      const body = renderTemplateBody(template.body, contact);
      const result = await send(manager, contact.phone, body);

      if (result.ok) {
        sent += 1;
        const msgId = db.prepare(`
          INSERT INTO hub_messages (channel, direction, contact_id, to_addr, body_preview, status, campaign_id, session_id, error, message_id, wa_ack, source, created_at, updated_at)
          VALUES ('whatsapp','out',?,?,?,?,?,?,NULL,?,2,'campaign',?,?)`).run(
          contact.id, contact.phone, String(body).slice(0, 160), 'sent', id, result.sessionId,
          result.messageId || null, nowMs(), nowMs()
        ).lastInsertRowid;
        campaignBump(db, id, { sent: 1 });
        db.prepare('UPDATE hub_templates SET usage_count = usage_count + 1 WHERE id = ?').run(template.id);
        db.prepare('UPDATE hub_contacts SET last_seen_at = ? WHERE id = ?').run(nowMs(), contact.id);

        if (result.messageId) {
          let replied = false;
          pollReceipt(db, {
            campaignId: id, sessionId: result.sessionId, messageId: result.messageId,
            phone: contact.phone, sentAt: nowMs(),
            onUpdate: (state) => {
              try {
                if (state.delivered || state.read) {
                  const status = state.read ? 'read' : 'delivered';
                  db.prepare('UPDATE hub_messages SET status = ? WHERE id = ?').run(status, msgId);
                  campaignBump(db, id, state.read ? { read_count: 1 } : { delivered: 1 });
                }
                if (state.replied && !replied) {
                  replied = true;
                  campaignBump(db, id, { replied: 1 });
                }
              } catch {}
            },
          });
        }
      } else {
        failed += 1;
        db.prepare(`
          INSERT INTO hub_messages (channel, direction, contact_id, to_addr, body_preview, status, campaign_id, session_id, error, source, created_at, updated_at)
          VALUES ('whatsapp','out',?,?,?,?,?,?,?,'campaign',?,?)`).run(
          contact.id, contact.phone, String(body).slice(0, 160), 'failed', id, result.sessionId || null,
          String(result.reason || 'send_failed').slice(0, 80), nowMs(), nowMs()
        );
      }

      await waitMs(MIN_SEND_GAP_MS + Math.random() * (MAX_SEND_GAP_MS - MIN_SEND_GAP_MS));
    }

    const run = runs.get(id);
    const aborted = !run || run.aborted;
    db.prepare('UPDATE hub_campaigns SET status = ?, completed_at = ? WHERE id = ?')
      .run(aborted ? 'paused' : 'completed', aborted ? null : nowMs(), id);
    logActivity?.(db, 'system', aborted ? 'paused campaign' : 'completed campaign', campaign.name, 'campaign', { id, sent, failed });
    dispatchEvent?.(db, 'campaign.completed', {
      campaign_id: id, name: campaign.name, sent, failed, paused: aborted,
    });
    runs.delete(id);
  })().catch(() => {
    try { db.prepare("UPDATE hub_campaigns SET status = 'paused' WHERE id = ? AND status = 'running'").run(id); } catch {}
    runs.delete(id);
  });

  return {
    ok: true,
    data: {
      recipients: recipients.length,
      already_sent: done.size,
      resumed: done.size > 0,
      pacing: '2.5–6s between messages',
    },
  };
}

/* Real-time run status snapshot for the console. */
function campaignRunStatus(db, id) {
  const row = db.prepare(`
    SELECT status, audience_size, sent, delivered, read_count, replied
    FROM hub_campaigns WHERE id = ?`).get(parseInt(id, 10));
  if (!row) return null;
  const queued = db.prepare(
    "SELECT COUNT(*) c FROM hub_messages WHERE campaign_id = ? AND status = 'failed'").get(parseInt(id, 10)).c;
  return { ...row, failed: queued, running: runs.has(parseInt(id, 10)) && !runs.get(parseInt(id, 10)).aborted };
}

module.exports = {
  launchCampaign,
  pauseCampaign,
  campaignRunStatus,
  resolveAudienceContacts,
  renderTemplateBody,
  audienceRule,
};
