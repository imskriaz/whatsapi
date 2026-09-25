/* ═══════════════════════════════════════════════════════════════════════════
   WhatsAPI Hub — SaaS workspace schema.

   Extends the core SQLite db (never the per-session WhatsApp DBs) with the
   business tables that power the console: CRM contacts, broadcast campaigns,
   message templates, the omnichannel outbox log, daily metrics (mirrored from
   the REAL metrics engine — see api/hub/metrics.js), webhooks, integrations
   (WordPress/WooCommerce/BuddyPress/plugin) and the activity feed.

   No seed data: every row in these tables originates from a real user action
   or a real platform event. The console starts empty and fills with reality.
   ═══════════════════════════════════════════════════════════════════════════ */

'use strict';

function createTables(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS hub_contacts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      phone TEXT NOT NULL,
      name TEXT NOT NULL,
      email TEXT,
      company TEXT,
      country TEXT,
      tags TEXT NOT NULL DEFAULT '[]',
      lifecycle TEXT NOT NULL DEFAULT 'lead',
      owner TEXT,
      score INTEGER NOT NULL DEFAULT 0,
      lifetime_value INTEGER NOT NULL DEFAULT 0,
      last_seen_at INTEGER,
      source TEXT DEFAULT 'whatsapp',
      source_instance TEXT,
      created_at INTEGER NOT NULL,
      /* Google-Contacts-style structured name */
      given_name TEXT,
      family_name TEXT,
      middle_name TEXT,
      name_prefix TEXT,
      name_suffix TEXT,
      nickname TEXT,
      /* Work */
      org_title TEXT,
      org_department TEXT,
      website TEXT,
      /* Personal */
      birthday TEXT,
      address_street TEXT,
      address_city TEXT,
      address_region TEXT,
      address_postcode TEXT,
      address_country TEXT,
      notes TEXT,
      /* WhatsApp identity — full mapping of proj_contact_unified */
      wa_jid TEXT,
      wa_lid TEXT,
      wa_display_name TEXT,
      wa_short_name TEXT,
      wa_push_name TEXT,
      wa_verified_name TEXT,
      wa_about TEXT,
      wa_is_business INTEGER NOT NULL DEFAULT 0,
      profile_picture TEXT,
      /* Google People API sync linkage */
      g_resource TEXT,
      g_etag TEXT,
      g_synced_at INTEGER,
      updated_at INTEGER
    );
    CREATE INDEX IF NOT EXISTS idx_hub_contacts_lifecycle ON hub_contacts (lifecycle);
    CREATE INDEX IF NOT EXISTS idx_hub_contacts_owner ON hub_contacts (owner);
    CREATE INDEX IF NOT EXISTS idx_hub_contacts_phone ON hub_contacts (phone);
    CREATE INDEX IF NOT EXISTS idx_hub_contacts_last_seen ON hub_contacts (last_seen_at DESC);

    CREATE TABLE IF NOT EXISTS hub_campaigns (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      type TEXT NOT NULL DEFAULT 'broadcast',
      status TEXT NOT NULL DEFAULT 'draft',
      audience TEXT,
      audience_size INTEGER NOT NULL DEFAULT 0,
      sent INTEGER NOT NULL DEFAULT 0,
      delivered INTEGER NOT NULL DEFAULT 0,
      read_count INTEGER NOT NULL DEFAULT 0,
      clicked INTEGER NOT NULL DEFAULT 0,
      replied INTEGER NOT NULL DEFAULT 0,
      converted INTEGER NOT NULL DEFAULT 0,
      revenue INTEGER NOT NULL DEFAULT 0,
      template_id INTEGER,
      scheduled_at INTEGER,
      started_at INTEGER,
      completed_at INTEGER,
      owner TEXT,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS hub_templates (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'utility',
      language TEXT NOT NULL DEFAULT 'en',
      body TEXT NOT NULL,
      params INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'approved',
      usage_count INTEGER NOT NULL DEFAULT 0,
      reply_rate REAL NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS hub_messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      channel TEXT NOT NULL DEFAULT 'whatsapp',
      direction TEXT NOT NULL DEFAULT 'out',
      contact_id INTEGER REFERENCES hub_contacts(id) ON DELETE SET NULL,
      to_addr TEXT,
      body_preview TEXT,
      status TEXT NOT NULL DEFAULT 'sent',
      campaign_id INTEGER,
      session_id TEXT,
      error TEXT,
      event_key TEXT,
      source TEXT,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_hub_messages_created ON hub_messages (created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_hub_messages_channel ON hub_messages (channel);
    CREATE INDEX IF NOT EXISTS idx_hub_messages_campaign ON hub_messages (campaign_id);

    CREATE TABLE IF NOT EXISTS hub_metrics_daily (
      day TEXT PRIMARY KEY,
      messages_in INTEGER NOT NULL DEFAULT 0,
      messages_out INTEGER NOT NULL DEFAULT 0,
      replies INTEGER NOT NULL DEFAULT 0,
      resolved INTEGER NOT NULL DEFAULT 0,
      csat REAL NOT NULL DEFAULT 0,
      revenue INTEGER NOT NULL DEFAULT 0,
      new_contacts INTEGER NOT NULL DEFAULT 0,
      campaign_sends INTEGER NOT NULL DEFAULT 0,
      clicks INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS hub_webhooks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      url TEXT NOT NULL,
      events TEXT NOT NULL DEFAULT '[]',
      description TEXT,
      enabled INTEGER NOT NULL DEFAULT 1,
      last_status INTEGER,
      last_fired_at INTEGER,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS hub_integrations (
      key TEXT PRIMARY KEY,
      enabled INTEGER NOT NULL DEFAULT 0,
      config TEXT NOT NULL DEFAULT '{}',
      last_test_at INTEGER,
      last_test_ok INTEGER,
      last_test_message TEXT
    );

    CREATE TABLE IF NOT EXISTS hub_activity (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      actor TEXT,
      action TEXT NOT NULL,
      target TEXT,
      kind TEXT NOT NULL DEFAULT 'info',
      meta TEXT NOT NULL DEFAULT '{}',
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_hub_activity_created ON hub_activity (created_at DESC);

    /* Event templates — one rule per WordPress event (management BY EVENT,
     * not by plugin): the message designed here, the WhatsApp DEVICE that
     * sends it, and an optional delay. Data stays local; sends are
     * device-level. See api/hub/events.js for the catalog. */
    CREATE TABLE IF NOT EXISTS hub_event_rules (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      event_key TEXT NOT NULL UNIQUE,
      enabled INTEGER NOT NULL DEFAULT 0,
      body TEXT NOT NULL DEFAULT '',
      device_session_id TEXT,
      delay_seconds INTEGER NOT NULL DEFAULT 0,
      created_by TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      last_fired_at INTEGER,
      fire_count INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS idx_hub_event_rules_key ON hub_event_rules (event_key);
  `);

  /* Column migration for installs created before instance-linked contacts:
   * hub_contacts.source_instance ties a CRM row to the WhatsApp instance it
   * was synced from, so removing the instance can cascade-remove its rows. */
  try {
    const cols = db.prepare('PRAGMA table_info(hub_contacts)').all().map((c) => c.name);
    if (!cols.includes('source_instance')) {
      db.exec('ALTER TABLE hub_contacts ADD COLUMN source_instance TEXT');
    }
    db.exec('CREATE INDEX IF NOT EXISTS idx_hub_contacts_source_instance ON hub_contacts (source_instance)');
  } catch {}

  /* Column migration for installs created before the Google-Contacts-style
   * contact model: structured name parts, work fields, address, personal
   * fields, the full WhatsApp identity mapping and Google People sync
   * linkage. One idempotent ALTER per column keeps live databases (with
   * rows) upgradeable in place. */
  const contactColumns = [
    ['given_name', 'TEXT'],
    ['family_name', 'TEXT'],
    ['middle_name', 'TEXT'],
    ['name_prefix', 'TEXT'],
    ['name_suffix', 'TEXT'],
    ['nickname', 'TEXT'],
    ['org_title', 'TEXT'],
    ['org_department', 'TEXT'],
    ['website', 'TEXT'],
    ['birthday', 'TEXT'],
    ['address_street', 'TEXT'],
    ['address_city', 'TEXT'],
    ['address_region', 'TEXT'],
    ['address_postcode', 'TEXT'],
    ['address_country', 'TEXT'],
    ['notes', 'TEXT'],
    ['wa_jid', 'TEXT'],
    ['wa_lid', 'TEXT'],
    ['wa_display_name', 'TEXT'],
    ['wa_short_name', 'TEXT'],
    ['wa_push_name', 'TEXT'],
    ['wa_verified_name', 'TEXT'],
    ['wa_about', 'TEXT'],
    ['wa_is_business', 'INTEGER NOT NULL DEFAULT 0'],
    ['profile_picture', 'TEXT'],
    ['g_resource', 'TEXT'],
    ['g_etag', 'TEXT'],
    ['g_synced_at', 'INTEGER'],
    ['s_synced_at', 'INTEGER'],
    ['updated_at', 'INTEGER'],
  ];
  try {
    const cols = new Set(db.prepare('PRAGMA table_info(hub_contacts)').all().map((c) => c.name));
    for (const [column, type] of contactColumns) {
      if (!cols.has(column)) {
        try { db.exec(`ALTER TABLE hub_contacts ADD COLUMN ${column} ${type}`); } catch {}
      }
    }
    db.exec('CREATE INDEX IF NOT EXISTS idx_hub_contacts_g_resource ON hub_contacts (g_resource)');
  } catch {}

  /* Column migration for installs created before campaign completion tracking. */
  try {
    const cols = db.prepare('PRAGMA table_info(hub_campaigns)').all().map((c) => c.name);
    if (!cols.includes('completed_at')) {
      db.exec('ALTER TABLE hub_campaigns ADD COLUMN completed_at INTEGER');
    }
  } catch {}

  /* Outbox delivery tracking: the WhatsApp message id (from the send result)
   * lets the outbox join back to the per-session projection DB for live
   * delivery receipts (ack → sent/delivered/read), plus receipt timestamps.
   * event_key records which WordPress event produced the message so the
   * outbox can badge provenance (config lives in the plugin, not here). */
  try {
    const cols = db.prepare('PRAGMA table_info(hub_messages)').all().map((c) => c.name);
    if (!cols.includes('message_id')) db.exec('ALTER TABLE hub_messages ADD COLUMN message_id TEXT');
    if (!cols.includes('wa_ack')) db.exec('ALTER TABLE hub_messages ADD COLUMN wa_ack INTEGER');
    if (!cols.includes('delivered_at')) db.exec('ALTER TABLE hub_messages ADD COLUMN delivered_at INTEGER');
    if (!cols.includes('read_at')) db.exec('ALTER TABLE hub_messages ADD COLUMN read_at INTEGER');
    if (!cols.includes('updated_at')) db.exec('ALTER TABLE hub_messages ADD COLUMN updated_at INTEGER');
    if (!cols.includes('event_key')) db.exec('ALTER TABLE hub_messages ADD COLUMN event_key TEXT');
    db.exec('CREATE INDEX IF NOT EXISTS idx_hub_messages_message_id ON hub_messages (message_id)');
    db.exec('CREATE INDEX IF NOT EXISTS idx_hub_messages_event_key ON hub_messages (event_key)');
  } catch {}

  /* Provenance for the Logs surface: which surface produced the send —
   * console | instance (the WhatsApp Web parity UI) | campaign | event
   * (WordPress plugin) | automation. Existing rows are backfilled from the
   * linkage they already carry so the filter works on day one. */
  try {
    const cols = db.prepare('PRAGMA table_info(hub_messages)').all().map((c) => c.name);
    if (!cols.includes('source')) {
      db.exec('ALTER TABLE hub_messages ADD COLUMN source TEXT');
      db.exec(`UPDATE hub_messages SET source = CASE
        WHEN event_key IS NOT NULL THEN 'event'
        WHEN campaign_id IS NOT NULL THEN 'campaign'
        ELSE 'console' END`);
    }
    db.exec("CREATE INDEX IF NOT EXISTS idx_hub_messages_source ON hub_messages (source)");
  } catch {}

  /* CRM-era tables removed with their views (deals/tickets/legacy automations
   * overview rows). Drop them so nothing reads stale demo-era data. */
  for (const dead of ['hub_deals', 'hub_tickets', 'hub_automations']) {
    try { db.exec(`DROP TABLE IF EXISTS ${dead}`); } catch {}
  }

  /* Integration registry rows: known bridges, honestly unconfigured until a
   * real store/user tests or uses them (no fake enabled/handshake state). */
  try {
    const ins = db.prepare('INSERT OR IGNORE INTO hub_integrations (key, enabled, config) VALUES (?, 0, ?)');
    ins.run('woocommerce', JSON.stringify({ store_url: '', events: { order_created: true, order_completed: true, order_refunded: true, abandoned_cart: true, customer_sync: true } }));
    ins.run('buddypress', JSON.stringify({ events: { new_member: true, group_message: false, friendship: false, activity_mention: true } }));
    ins.run('wordpress', JSON.stringify({ events: { new_user: true, new_comment: true, password_reset: false, form_submission: true } }));
    ins.run('plugin', JSON.stringify({ version: '1.0.0', last_handshake: null }));
    /* Google People API sync: stays disabled until a real OAuth connection
     * exists (enabled flipped by the connect flow, never seeded). */
    ins.run('google-contacts', JSON.stringify({ client_id: '', redirect_uri: '', refresh_token: '', access_token: '', token_expires_at: 0, account_email: '', account_name: '', last_sync_at: 0, last_sync_stats: null }));
    /* Google Sheets API sync: own tokens (spreadsheets + drive.file scope),
     * shares the OAuth client credentials with google-contacts (or env). */
    ins.run('google-sheets', JSON.stringify({ refresh_token: '', access_token: '', token_expires_at: 0, account_email: '', account_name: '', spreadsheet_id: '', spreadsheet_title: '', sheet_title: '', last_sync_at: 0, last_sync_stats: null }));
  } catch {}
}

module.exports = { createHubTables: createTables };
