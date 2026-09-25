/* ═══════════════════════════════════════════════════════════════════════════
   WordPress event templates — management BY EVENT, not by plugin.

   One catalog lists every event the WhatsAPI Connect plugin can fire across
   ALL major WordPress plugins (core, WooCommerce, seven form builders,
   BuddyPress, LearnDash, GiveWP…). Each event carries one locally-stored
   rule: the message template, the WhatsApp DEVICE that sends it, and an
   optional delay. The rules are DESIGNED IN THE PLUGIN — its Events tab
   talks to the key-authenticated /api/v1/events routes. The console has no
   events surface of its own: it only reports what was sent (Outbox). The
   WordPress side stays thin: it only fires events with variables — never
   composed messages.

   Data stays local: rules live in control.sqlite (hub_event_rules) as the
   single execution source of truth. Communication is device-level: every
   send goes through the chosen WhatsApp instance (or any connected one
   when set to Auto).

   ═══════════════════════════════════════════════════════════════════════════ */

'use strict';

const V = (name, example) => ({ name, example: String(example) });

/* plugin key → human label (grouping headers on the Events screen) */
const PLUGIN_META = {
  wordpress: 'WordPress core',
  woocommerce: 'WooCommerce',
  'contact-form-7': 'Contact Form 7',
  wpforms: 'WPForms',
  'gravity-forms': 'Gravity Forms',
  'fluent-forms': 'Fluent Forms',
  'ninja-forms': 'Ninja Forms',
  'elementor-forms': 'Elementor Forms',
  'formidable-forms': 'Formidable Forms',
  buddypress: 'BuddyPress',
  learndash: 'LearnDash',
  givewp: 'GiveWP',
};

/* ── The catalog ────────────────────────────────────────────────────────────
 * key        — the exact event key the plugin posts to /api/v1/ingest/wordpress
 * variables  — what the template may reference as {{var}} (also inserted by
 *              click on the editor's variable chips, used for previews and
 *              the test send).
 * defaultBody— a sensible starter template so "enable" alone is useful.     */
const EVENT_CATALOG = [
  /* WordPress core */
  {
    key: 'wordpress.user.created', plugin: 'wordpress', name: 'New user registered',
    description: 'A new account is created on the site.',
    variables: [V('name', 'Jane Cooper'), V('username', 'jane.cooper'), V('site', 'My Store')],
    defaultBody: 'Welcome to {{site}}, {{name}}! Your account is ready — your username is {{username}}.',
  },
  {
    key: 'wordpress.user.login', plugin: 'wordpress', name: 'User logged in',
    description: 'Someone signs in (send only to yourself as a security alert).',
    variables: [V('name', 'Jane Cooper'), V('username', 'jane.cooper'), V('site', 'My Store')],
    defaultBody: '🔐 {{name}} just signed in to {{site}}. If this wasn’t you, change your password now.',
  },
  {
    key: 'wordpress.comment.created', plugin: 'wordpress', name: 'New comment',
    description: 'A comment lands on a post — notify the author.',
    variables: [V('author', 'Bob'), V('post', 'Summer sale'), V('site', 'My Store')],
    defaultBody: '{{author}} left a comment on “{{post}}” — moderate it when you have a minute.',
  },
  {
    key: 'wordpress.password_reset', plugin: 'wordpress', name: 'Password reset',
    description: 'A user’s password was just reset.',
    variables: [V('name', 'Jane Cooper'), V('site', 'My Store')],
    defaultBody: 'Your {{site}} password was just reset, {{name}}. If this wasn’t you, reply URGENT immediately.',
  },
  {
    key: 'wordpress.form.submitted', plugin: 'wordpress', name: 'Form submitted (other)',
    description: 'Any other form plugin posting through the generic bridge.',
    variables: [V('name', 'Jane Cooper'), V('form', 'Contact us')],
    defaultBody: 'Thanks {{name}}! Your “{{form}}” submission came through — we’ll reply on this number shortly.',
  },

  /* WooCommerce */
  {
    key: 'woocommerce.order.created', plugin: 'woocommerce', name: 'Order placed',
    description: 'Checkout completes — the classic confirmation message.',
    variables: [V('name', 'Jane'), V('order', '1543'), V('total', '$59.00'), V('site', 'My Store')],
    defaultBody: 'Thanks {{name}}! Order #{{order}} for {{total}} is confirmed. We’ll message when it ships.',
  },
  {
    key: 'woocommerce.order.processing', plugin: 'woocommerce', name: 'Order processing',
    description: 'Payment received, order is being prepared.',
    variables: [V('name', 'Jane'), V('order', '1543'), V('total', '$59.00')],
    defaultBody: 'Payment received for order #{{order}}, {{name}} — we’re preparing it now.',
  },
  {
    key: 'woocommerce.order.completed', plugin: 'woocommerce', name: 'Order completed',
    description: 'Order fulfilled/shipped — include tracking when available.',
    variables: [V('name', 'Jane'), V('order', '1543'), V('tracking', '1Z999AA10123456784')],
    defaultBody: 'Good news {{name}}! Order #{{order}} is complete and on its way.{{tracking| Track it here: }}',
  },
  {
    key: 'woocommerce.order.refunded', plugin: 'woocommerce', name: 'Order refunded',
    description: 'A full refund was processed.',
    variables: [V('name', 'Jane'), V('order', '1543'), V('total', '$59.00')],
    defaultBody: 'Your refund of {{total}} for order #{{order}} has been processed, {{name}}. It should appear within 3–5 business days.',
  },
  {
    key: 'woocommerce.order.cancelled', plugin: 'woocommerce', name: 'Order cancelled',
    description: 'An order was cancelled.',
    variables: [V('name', 'Jane'), V('order', '1543'), V('reason', 'out of stock')],
    defaultBody: 'Order #{{order}} was cancelled ({{reason}}). Questions? Just reply here.',
  },
  {
    key: 'woocommerce.order.on_hold', plugin: 'woocommerce', name: 'Order on hold',
    description: 'Awaiting payment or manual review.',
    variables: [V('name', 'Jane'), V('order', '1543'), V('total', '$59.00')],
    defaultBody: 'Order #{{order}} is on hold, {{name}} — complete the {{total}} payment and we’ll release it right away.',
  },
  {
    key: 'woocommerce.order.failed', plugin: 'woocommerce', name: 'Order failed',
    description: 'Payment failed at checkout.',
    variables: [V('name', 'Jane'), V('order', '1543'), V('total', '$59.00')],
    defaultBody: 'Heads up {{name}} — payment of {{total}} for order #{{order}} failed. You can retry checkout here: {{site}}',
  },
  {
    key: 'woocommerce.abandoned_cart', plugin: 'woocommerce', name: 'Abandoned cart',
    description: 'Cart inactive for an hour — the recovery nudge.',
    variables: [V('name', 'Jane'), V('site', 'My Store')],
    defaultBody: 'Your cart at {{site}} misses you, {{name}} — complete checkout and we’ll include a little surprise.',
  },
  {
    key: 'woocommerce.customer.created', plugin: 'woocommerce', name: 'New customer',
    description: 'A customer account is created (synced to Contacts).',
    variables: [V('name', 'Jane Cooper'), V('email', 'jane@shop.test'), V('site', 'My Store')],
    defaultBody: 'Welcome to {{site}}, {{name}}! Your customer account is live — orders and updates come straight to this chat.',
  },
  {
    key: 'woocommerce.review_request', plugin: 'woocommerce', name: 'Review request',
    description: 'Follow-up a few days after completion.',
    variables: [V('name', 'Jane'), V('order', '1543')],
    defaultBody: 'How was order #{{order}}, {{name}}? Reply with a 1–5 rating — we read every one.',
  },

  /* Form builders — one submission event each, same variable contract */
  {
    key: 'contact-form-7.form.submitted', plugin: 'contact-form-7', name: 'CF7 submission',
    description: 'Contact Form 7 submission received.',
    variables: [V('name', 'Jane Cooper'), V('form', 'Contact us'), V('email', 'jane@x.test'), V('phone', '+15551234567')],
    defaultBody: 'Thanks {{name}}! Your “{{form}}” submission came through — we’ll reply on this number shortly.',
  },
  {
    key: 'wpforms.form.submitted', plugin: 'wpforms', name: 'WPForms submission',
    description: 'WPForms entry received.',
    variables: [V('name', 'Jane Cooper'), V('form', 'Request a quote'), V('email', 'jane@x.test'), V('phone', '+15551234567')],
    defaultBody: 'Got it, {{name}} — “{{form}}” received. We’ll get back to you shortly on this number.',
  },
  {
    key: 'gravity-forms.form.submitted', plugin: 'gravity-forms', name: 'Gravity Forms submission',
    description: 'Gravity Forms entry received.',
    variables: [V('name', 'Jane Cooper'), V('form', 'Support request'), V('email', 'jane@x.test'), V('phone', '+15551234567')],
    defaultBody: 'Thanks {{name}}! Your “{{form}}” submission is in — expect our reply here shortly.',
  },
  {
    key: 'fluent-forms.form.submitted', plugin: 'fluent-forms', name: 'Fluent Forms submission',
    description: 'Fluent Forms entry received.',
    variables: [V('name', 'Jane Cooper'), V('form', 'Booking'), V('email', 'jane@x.test'), V('phone', '+15551234567')],
    defaultBody: 'Thanks {{name}}! “{{form}}” received — we’ll confirm your booking on this number.',
  },
  {
    key: 'ninja-forms.form.submitted', plugin: 'ninja-forms', name: 'Ninja Forms submission',
    description: 'Ninja Forms entry received.',
    variables: [V('name', 'Jane Cooper'), V('form', 'Contact'), V('email', 'jane@x.test'), V('phone', '+15551234567')],
    defaultBody: 'Thanks {{name}}! Your “{{form}}” submission came through — we’ll reply here shortly.',
  },
  {
    key: 'elementor-forms.form.submitted', plugin: 'elementor-forms', name: 'Elementor form submission',
    description: 'Elementor Pro form entry received.',
    variables: [V('name', 'Jane Cooper'), V('form', 'Contact'), V('email', 'jane@x.test'), V('phone', '+15551234567')],
    defaultBody: 'Thanks {{name}}! Your “{{form}}” submission came through — we’ll reply here shortly.',
  },
  {
    key: 'formidable-forms.form.submitted', plugin: 'formidable-forms', name: 'Formidable submission',
    description: 'Formidable Forms entry received.',
    variables: [V('name', 'Jane Cooper'), V('form', 'Application'), V('email', 'jane@x.test'), V('phone', '+15551234567')],
    defaultBody: 'Thanks {{name}}! “{{form}}” received — we’ll follow up on this number.',
  },

  /* BuddyPress */
  {
    key: 'buddypress.member.joined', plugin: 'buddypress', name: 'New member joined',
    description: 'A member activates their community account.',
    variables: [V('name', 'Jane Cooper'), V('site', 'My Community')],
    defaultBody: 'Welcome to {{site}}, {{name}}! Say hi in the group — everyone’s friendly here.',
  },
  {
    key: 'buddypress.group.message', plugin: 'buddypress', name: 'Group message',
    description: 'A new group message is posted.',
    variables: [V('group', 'Weekend Hikers'), V('site', 'My Community')],
    defaultBody: 'New message in “{{group}}” — catch up on {{site}}.',
  },
  {
    key: 'buddypress.activity.mention', plugin: 'buddypress', name: 'Activity mention',
    description: 'Someone @mentioned a member.',
    variables: [V('name', 'Jane'), V('author', 'Bob'), V('site', 'My Community')],
    defaultBody: '{{author}} mentioned you on {{site}}, {{name}} — take a look when you can.',
  },
  {
    key: 'buddypress.friendship.requested', plugin: 'buddypress', name: 'Friend request',
    description: 'A member sends a friendship request.',
    variables: [V('name', 'Jane'), V('author', 'Bob')],
    defaultBody: '{{author}} wants to be your friend, {{name}} — accept on your profile.',
  },

  /* LearnDash */
  {
    key: 'learndash.course.enrolled', plugin: 'learndash', name: 'Course enrolled',
    description: 'A student is enrolled into a course.',
    variables: [V('name', 'Jane'), V('course', 'WordPress 101'), V('site', 'My Academy')],
    defaultBody: 'You’re in, {{name}}! {{course}} is unlocked — start whenever you’re ready.',
  },
  {
    key: 'learndash.lesson.completed', plugin: 'learndash', name: 'Lesson completed',
    description: 'A student finishes a lesson.',
    variables: [V('name', 'Jane'), V('lesson', 'Installing WordPress'), V('course', 'WordPress 101')],
    defaultBody: 'Nice work, {{name}} — “{{lesson}}” done! Next lesson of {{course}} is waiting.',
  },
  {
    key: 'learndash.quiz.passed', plugin: 'learndash', name: 'Quiz passed',
    description: 'A student passes a quiz.',
    variables: [V('name', 'Jane'), V('quiz', 'Module 2 quiz'), V('score', '88%')],
    defaultBody: 'Congratulations {{name}} — you passed “{{quiz}}” with {{score}}! 🎉',
  },
  {
    key: 'learndash.course.completed', plugin: 'learndash', name: 'Course completed',
    description: 'A student completes an entire course.',
    variables: [V('name', 'Jane'), V('course', 'WordPress 101'), V('certificate', 'https://cert.link')],
    defaultBody: 'You did it, {{name}} — {{course}} complete! {{certificate}}',
  },

  /* GiveWP */
  {
    key: 'givewp.donation.received', plugin: 'givewp', name: 'Donation received',
    description: 'A donation is completed — thank the donor.',
    variables: [V('name', 'Jane'), V('amount', '$50'), V('cause', 'Clean water'), V('site', 'My Charity')],
    defaultBody: 'Thank you so much, {{name}}! Your {{amount}} donation to {{cause}} just went through. ❤️',
  },
];

const CATALOG_BY_KEY = new Map(EVENT_CATALOG.map((e) => [e.key, e]));
const CATALOG_KEYS = [...CATALOG_BY_KEY.keys()];

/* ── Template rendering ──────────────────────────────────────────────────────
 * {{var}}        — replaced with the value (or the example for previews)
 * {{var| prefix}} — WP-script style convenience: emits " prefix value" only
 *                   when the value exists (great for optional tracking URLs).
 * {{name}} and positional {{1}} map to the recipient name.
 * Unknown tokens are stripped so messages never leak braces.              */
function renderEventBody(body, vars = {}) {
  let out = String(body || '');
  out = out.replace(/\{\{\s*([a-zA-Z_][a-zA-Z0-9_]*)\s*\|([^}]*)\}\}/g, (m, name, prefixRaw) => {
    const value = vars[name];
    if (value == null || String(value).trim() === '') return '';
    return `${prefixRaw}${value}`;
  });
  out = out.replace(/\{\{\s*([a-zA-Z_][a-zA-Z0-9_]*)\s*\}\}/g, (m, name) => {
    const value = vars[name];
    return value == null ? '' : String(value);
  });
  return out.replace(/[ \t]{2,}/g, ' ').trim();
}

function sampleVars(eventDef) {
  const vars = {};
  for (const v of (eventDef?.variables || [])) vars[v.name] = v.example;
  vars.site = vars.site || 'your site';
  return vars;
}

/* ── Rule storage (hub_event_rules in control.sqlite) ─────────────────────── */

function getEventRule(db, key) {
  try {
    return db.prepare('SELECT * FROM hub_event_rules WHERE event_key = ?').get(String(key || '')) || null;
  } catch { return null; }
}

function upsertEventRule(db, key, patch = {}, actor = 'system') {
  const def = CATALOG_BY_KEY.get(String(key || ''));
  if (!def) return { ok: false, status: 404, message: `Unknown event "${String(key).slice(0, 60)}".` };
  const now = Date.now();
  const existing = getEventRule(db, def.key);
  const enabled = patch.enabled === undefined
    ? (existing ? !!existing.enabled : false)
    : !!patch.enabled;
  const body = patch.body === undefined
    ? (existing ? existing.body : def.defaultBody)
    : String(patch.body || '').slice(0, 4000);
  const device = patch.device_session_id === undefined
    ? (existing ? existing.device_session_id : null)
    : (patch.device_session_id ? String(patch.device_session_id).slice(0, 120) : null);
  const delay = patch.delay_seconds === undefined
    ? (existing ? existing.delay_seconds : 0)
    : Math.max(0, Math.min(86400, parseInt(patch.delay_seconds, 10) || 0));
  if (enabled && !String(body).trim()) {
    return { ok: false, status: 400, message: 'Enable needs a message body — write the template first.' };
  }
  if (existing) {
    db.prepare('UPDATE hub_event_rules SET enabled = ?, body = ?, device_session_id = ?, delay_seconds = ?, updated_at = ? WHERE id = ?')
      .run(enabled ? 1 : 0, body, device, delay, now, existing.id);
  } else {
    db.prepare('INSERT INTO hub_event_rules (event_key, enabled, body, device_session_id, delay_seconds, created_by, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)')
      .run(def.key, enabled ? 1 : 0, body, device, delay, String(actor || 'system').slice(0, 80), now, now);
  }
  return { ok: true, data: getEventRule(db, def.key) };
}

function deleteEventRule(db, key) {
  const info = db.prepare('DELETE FROM hub_event_rules WHERE event_key = ?').run(String(key || ''));
  return { ok: true, data: { deleted: info.changes } };
}

function listEvents(db) {
  let rules = new Map();
  try {
    for (const r of db.prepare('SELECT * FROM hub_event_rules').all()) rules.set(r.event_key, r);
  } catch {}
  const plugins = [];
  const byPlugin = new Map();
  for (const def of EVENT_CATALOG) {
    if (!byPlugin.has(def.plugin)) {
      byPlugin.set(def.plugin, { plugin: def.plugin, label: PLUGIN_META[def.plugin] || def.plugin, events: [] });
      plugins.push(byPlugin.get(def.plugin));
    }
    const rule = rules.get(def.key) || null;
    byPlugin.get(def.plugin).events.push({
      key: def.key,
      plugin: def.plugin,
      name: def.name,
      description: def.description,
      variables: def.variables,
      defaultBody: def.defaultBody,
      configured: !!rule,
      enabled: !!(rule && rule.enabled),
      body: rule ? rule.body : null,
      device_session_id: rule ? rule.device_session_id : null,
      delay_seconds: rule ? rule.delay_seconds : 0,
      fire_count: rule ? rule.fire_count : 0,
      last_fired_at: rule && rule.last_fired_at ? Number(rule.last_fired_at) : null,
      updated_at: rule ? Number(rule.updated_at) : null,
    });
  }
  return { plugins, total: EVENT_CATALOG.length, configured: rules.size, enabled: [...rules.values()].filter((r) => r.enabled).length };
}

/* ── Device-level WhatsApp send ────────────────────────────────────────────
 * deviceId null → any connected instance (Auto). An explicit device that is
 * offline queues instead of leaking through another number — device-level
 * control means the number on the message is the number you chose.        */
function sendViaDevice(manager, phone, body, deviceId) {
  return new Promise((resolve) => {
    try {
      if (!manager?.sessions?.size) return resolve({ ok: false, reason: 'no_session' });
      const digits = String(phone || '').replace(/\D/g, '');
      if (!digits) return resolve({ ok: false, reason: 'bad_phone' });
      const jid = `${digits}@s.whatsapp.net`;
      const connected = (s) => s && (s.connectionStatus === 'connected' || s.isConnected === true) && s.socket;
      let live = null;
      if (deviceId) {
        const chosen = [...manager.sessions.values()].find((s) => s?.sessionId === deviceId);
        if (!chosen) return resolve({ ok: false, reason: 'device_unknown' });
        if (!connected(chosen)) return resolve({ ok: false, reason: 'device_offline' });
        live = chosen;
      } else {
        live = [...manager.sessions.values()].find(connected) || null;
      }
      if (!live) return resolve({ ok: false, reason: 'not_connected' });
      const timeout = setTimeout(() => resolve({ ok: false, reason: 'timeout' }), 10000);
      live.socket.sendMessage(jid, { text: String(body || '') })
        .then((info) => { clearTimeout(timeout); resolve({ ok: true, sessionId: live.sessionId, info: info?.key?.id || null }); })
        .catch((err) => { clearTimeout(timeout); resolve({ ok: false, reason: 'send_failed', error: String(err?.message || err).slice(0, 200) }); });
    } catch (err) {
      resolve({ ok: false, reason: 'exception', error: String(err?.message || err).slice(0, 200) });
    }
  });
}

/* ── Fire an inbound event against its rule ────────────────────────────────
 * Called by POST /api/v1/ingest/wordpress. Returns { matched } so the
 * legacy payload.body path stays available for hand-rolled integrations.  */
async function fireEvent({ db, manager, event, payload = {}, upsertHubContact, logActivity, dispatchHubEvent }) {
  const def = CATALOG_BY_KEY.get(String(event || ''));
  const rule = getEventRule(db, String(event || ''));
  if (!def || !rule || !rule.enabled) return { matched: false };

  const now = Date.now();
  const to = String(payload.to || '').replace(/\D/g, '');
  if (!to) {
    bumpFireStats(db, rule.id, now);
    return { matched: true, sent: false, reason: 'no_recipient' };
  }
  const phone = `+${to}`;

  const vars = {
    name: payload.name || payload.vars?.name || '',
    ...(payload.vars || {}),
  };
  let body = renderEventBody(rule.body, vars);
  if (!body && payload.body) body = String(payload.body).slice(0, 4000); /* legacy fallback */
  if (!body) {
    bumpFireStats(db, rule.id, now);
    return { matched: true, sent: false, reason: 'empty_body' };
  }

  /* The recipient becomes (or refreshes) a workspace contact. */
  let contactId = null;
  if (typeof upsertHubContact === 'function') {
    const result = upsertHubContact(db, {
      phone, name: payload.name || vars.name || phone,
      source: 'wordpress', tags: def.plugin ? [def.plugin] : [],
    });
    contactId = result?.id || null;
    if (result?.inserted && typeof dispatchHubEvent === 'function') {
      try { dispatchHubEvent(db, 'contact.created', { phone, name: payload.name || phone, source: 'wordpress' }); } catch {}
    }
  }

  const insertMessage = db.prepare(`
    INSERT INTO hub_messages (channel, direction, contact_id, to_addr, body_preview, status, session_id, error, event_key, source, created_at, updated_at)
    VALUES ('whatsapp','out',?,?,?,?,?,?,?,'event',?,?)`);
  const markSent = db.prepare('UPDATE hub_messages SET status = ?, session_id = ?, error = NULL, message_id = ?, wa_ack = CASE WHEN ? = 2 THEN 2 ELSE NULL END, updated_at = ? WHERE id = ?');
  const deliver = async () => {
    const result = await sendViaDevice(manager, phone, body, rule.device_session_id || null);
    if (result.ok && typeof logActivity === 'function') {
      try { logActivity(db, 'wordpress', 'event message sent', def.key, 'message', { to: phone, device: result.sessionId }); } catch {}
    }
    return result;
  };

  let result;
  let rowId;
  let waMessageId = null;
  if (rule.delay_seconds > 0) {
    rowId = insertMessage.run(contactId, phone, body.slice(0, 160), 'scheduled', null, `delay ${rule.delay_seconds}s`, def.key, now, now).lastInsertRowid;
    setTimeout(async () => {
      try {
        const r = await deliver();
        markSent.run(r.ok ? 'sent' : 'queued', r.sessionId || null, r.info || null, r.ok ? 2 : 0, Date.now(), rowId);
        if (!r.ok) {
          db.prepare('UPDATE hub_messages SET error = ? WHERE id = ?').run(r.reason || 'send_failed', rowId);
        }
      } catch {}
    }, Math.min(rule.delay_seconds, 86400) * 1000).unref?.();
    result = { ok: true, scheduled: true, sessionId: rule.device_session_id || null };
  } else {
    rowId = insertMessage.run(contactId, phone, body.slice(0, 160), 'sending', null, null, def.key, now, now).lastInsertRowid;
    result = await deliver();
    markSent.run(result.ok ? 'sent' : 'queued', result.sessionId || null, result.info || null, result.ok ? 2 : 0, Date.now(), rowId);
    if (!result.ok) db.prepare('UPDATE hub_messages SET error = ? WHERE id = ?').run(result.reason || 'send_failed', rowId);
    waMessageId = result.info || null;
  }

  if (contactId) {
    try { db.prepare('UPDATE hub_contacts SET last_seen_at = ? WHERE id = ?').run(now, contactId); } catch {}
  }
  bumpFireStats(db, rule.id, now);

  return {
    matched: true,
    sent: !!result.ok,
    scheduled: !!result.scheduled,
    reason: result.ok ? null : (result.reason || null),
    message_id: waMessageId, /* the WhatsApp message id (null while scheduled) */
    row_id: rowId, /* the hub_messages row — the Logs/Outbox record */
    session_id: result.sessionId || rule.device_session_id || null,
  };
}

function bumpFireStats(db, ruleId, now) {
  try {
    db.prepare('UPDATE hub_event_rules SET fire_count = fire_count + 1, last_fired_at = ? WHERE id = ?').run(now, ruleId);
  } catch {}
}

/* Connected instances for the device picker (plus stored-but-offline ones
 * surfaced by the caller) — shape matches the console Instances view.    */
function deviceOptions(manager) {
  const out = [];
  try {
    for (const s of (manager?.sessions?.values() || [])) {
      const status = String(s?.status || s?.connectionStatus || '').toLowerCase();
      out.push({
        sessionId: s.sessionId,
        label: s?.metadata?.label || s?.name || s.sessionId,
        phone: s?.phoneNumber || s?.phone || null,
        connected: status === 'connected' || s?.isConnected === true,
        status,
      });
    }
  } catch {}
  return out;
}

module.exports = {
  EVENT_CATALOG,
  PLUGIN_META,
  CATALOG_BY_KEY,
  CATALOG_KEYS,
  renderEventBody,
  sampleVars,
  getEventRule,
  upsertEventRule,
  deleteEventRule,
  listEvents,
  fireEvent,
  sendViaDevice,
  deviceOptions,
};
