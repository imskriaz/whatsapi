/* ═══════════════════════════════════════════════════════════════════════════
   Message log — the single funnel through which EVERY outbound WhatsApp
   message lands in hub_messages, whatever surface produced it:

     · console   — the dashboard compose modal / API sends
     · instance  — the WhatsApp Web parity UI (/app/instance/:id)
     · campaign  — broadcasts
     · event     — WordPress plugin event templates
     · automation— automation flows

   The WhatsApp layer calls recordOutboundMessage() right after a successful
   session send. It must NEVER throw: a logging failure can not fail a send
   that already went out on the wire.
   ═══════════════════════════════════════════════════════════════════════════ */

'use strict';

const globalDb = require('../core/db');

const PREVIEW_MAX = 160;

const VALID_SOURCES = new Set(['console', 'instance', 'campaign', 'event', 'automation', 'inbox']);

/* Bare international phone out of a WhatsApp jid (works for @s.whatsapp.net
 * and LID-style jids alike; groups/newsletters keep their full jid). */
function jidToPhone(chatId) {
  const jid = String(chatId || '');
  if (!jid) return null;
  if (/(^|@)g\.us$/.test(jid) || /(^|@)newsletter$/.test(jid) || /(^|@)broadcast$/.test(jid)) return null;
  const m = jid.match(/^(\d{6,20})@/);
  return m ? `+${m[1]}` : null;
}

function clip(text, max = PREVIEW_MAX) {
  const s = String(text || '').replace(/\s+/g, ' ').trim();
  return s.length > max ? s.slice(0, max - 1) + '…' : s;
}

function recordOutboundMessage(input, options = {}) {
  try {
    const db = options.db || globalDb.getDb();
    if (!db || !input) return null;

    const sessionId = input.sessionId ? String(input.sessionId) : null;
    const chatId = input.chatId ? String(input.chatId) : '';
    const source = VALID_SOURCES.has(input.source) ? input.source : 'instance';
    const messageId = input.messageId ? String(input.messageId) : null;
    const now = Date.now();
    const phone = jidToPhone(chatId);

    /* Resolve / create the contact for 1:1 chats so the log row joins the
     * CRM (same behaviour as the console send path). */
    let contactId = null;
    if (phone) {
      try {
        const existing = db.prepare('SELECT id FROM hub_contacts WHERE phone = ?').get(phone);
        if (existing) {
          contactId = existing.id;
          db.prepare('UPDATE hub_contacts SET last_seen_at = ? WHERE id = ?').run(now, contactId);
        } else {
          contactId = db.prepare(
            'INSERT INTO hub_contacts (phone, name, lifecycle, source, created_at, last_seen_at) VALUES (?,?,?,?,?,?)'
          ).run(phone, input.contactName ? clip(input.contactName, 80) : phone, 'lead', 'whatsapp', now, now).lastInsertRowid;
        }
      } catch { contactId = null; }
    }

    return db.prepare(`
      INSERT INTO hub_messages (channel, direction, contact_id, to_addr, body_preview, status,
        campaign_id, session_id, error, message_id, wa_ack, event_key, source, created_at, updated_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
      'whatsapp', 'out', contactId, chatId || null, clip(input.preview) || null,
      input.status || 'sent',
      input.campaignId ? parseInt(input.campaignId, 10) || null : null,
      sessionId, input.error ? clip(input.error, 500) : null,
      messageId, messageId ? 2 : null,
      input.eventKey ? String(input.eventKey) : null,
      source, now, now
    ).lastInsertRowid;
  } catch {
    return null; /* never fail the caller */
  }
}

module.exports = { recordOutboundMessage, jidToPhone, VALID_SOURCES };
