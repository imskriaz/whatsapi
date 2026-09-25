const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');
const { configureSqlite } = require('./sqlite');

function moveFileIfPresent(fromPath, toPath) {
  if (!fs.existsSync(fromPath) || fs.existsSync(toPath)) return;
  try {
    fs.renameSync(fromPath, toPath);
  } catch {
    try {
      fs.copyFileSync(fromPath, toPath);
      fs.unlinkSync(fromPath);
    } catch {}
  }
}

function removeFileSet(basePath) {
  for (const filePath of [basePath, `${basePath}-wal`, `${basePath}-shm`]) {
    if (!fs.existsSync(filePath)) continue;
    try {
      fs.rmSync(filePath, { force: true });
    } catch {}
  }
}

function migrateLegacyControlDb(dataDir) {
  const legacyBase = path.join(dataDir, 'whatsapp.sqlite');
  const controlBase = path.join(dataDir, 'control.sqlite');
  if (fs.existsSync(controlBase) || !fs.existsSync(legacyBase)) return controlBase;

  moveFileIfPresent(legacyBase, controlBase);
  moveFileIfPresent(`${legacyBase}-wal`, `${controlBase}-wal`);
  moveFileIfPresent(`${legacyBase}-shm`, `${controlBase}-shm`);
  return controlBase;
}

function execIgnore(db, sql) {
  try {
    db.exec(sql);
  } catch {}
}

function runIgnore(db, sql, ...params) {
  try {
    return db.prepare(sql).run(...params);
  } catch {
    return null;
  }
}

function canonicalSystemRoleValue(role) {
  const normalized = String(role || '').trim().toLowerCase();
  if (normalized === 'super_admin' || normalized === 'super-admin' || normalized === 'super admin' || normalized === 'superadmin') {
    return 'super_admin';
  }
  if (['viewer', 'user', 'moderator', 'admin'].includes(normalized)) return normalized;
  return '';
}

function getSystemSetting(db, key, fallback = null) {
  try {
    const row = db.prepare('SELECT value FROM system_setting WHERE key = ?').get(String(key || '').trim());
    return row ? row.value : fallback;
  } catch {
    return fallback;
  }
}

function setSystemSetting(db, key, value) {
  try {
    db.prepare(
      `INSERT INTO system_setting (key, value)
       VALUES (?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`
    ).run(String(key || '').trim(), value == null ? null : String(value));
    return true;
  } catch {
    return false;
  }
}

function sqliteTableExists(db, tableName) {
  try {
    const row = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?").get(String(tableName || '').trim());
    return !!row?.name;
  } catch {
    return false;
  }
}

function sqliteTableColumns(db, tableName) {
  try {
    return new Set((db.prepare(`PRAGMA table_info('${String(tableName || '').replace(/'/g, "''")}')`).all() || [])
      .map((column) => column.name)
      .filter(Boolean));
  } catch {
    return new Set();
  }
}

function initializeLogsDb(logsDb) {
  execIgnore(logsDb, `CREATE TABLE IF NOT EXISTS api_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ts INTEGER NOT NULL,
    method TEXT,
    path TEXT,
    status INTEGER,
    duration_ms INTEGER,
    api_key TEXT,
    session_id TEXT,
    login_session_id INTEGER,
    session_label TEXT,
    body TEXT,
    response TEXT
  )`);
  execIgnore(logsDb, `ALTER TABLE api_logs ADD COLUMN session_id TEXT`);
  execIgnore(logsDb, `ALTER TABLE api_logs ADD COLUMN login_session_id INTEGER`);
  execIgnore(logsDb, `ALTER TABLE api_logs ADD COLUMN session_label TEXT`);
  execIgnore(logsDb, `CREATE TABLE IF NOT EXISTS webhook_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ts INTEGER NOT NULL,
    session_id TEXT,
    event TEXT,
    url TEXT,
    status INTEGER,
    duration_ms INTEGER,
    payload TEXT,
    response TEXT
  )`);
  execIgnore(logsDb, 'CREATE INDEX IF NOT EXISTS idx_api_logs_api_key_id ON api_logs (api_key, id DESC)');
  execIgnore(logsDb, 'CREATE INDEX IF NOT EXISTS idx_api_logs_session_id_id ON api_logs (session_id, id DESC)');
  execIgnore(logsDb, 'CREATE INDEX IF NOT EXISTS idx_api_logs_ts ON api_logs (ts DESC)');
  execIgnore(logsDb, 'CREATE INDEX IF NOT EXISTS idx_api_logs_status_duration_id ON api_logs (status, duration_ms DESC, id DESC)');
  execIgnore(logsDb, 'CREATE INDEX IF NOT EXISTS idx_webhook_logs_session_id_id ON webhook_logs (session_id, id DESC)');
  execIgnore(logsDb, 'CREATE INDEX IF NOT EXISTS idx_webhook_logs_ts ON webhook_logs (ts DESC)');

  execIgnore(logsDb, `CREATE TABLE IF NOT EXISTS automation_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    rule_id INTEGER NOT NULL,
    session_id TEXT,
    chat_id TEXT,
    ts INTEGER NOT NULL,
    matched INTEGER NOT NULL DEFAULT 1,
    action_result TEXT
  )`);
  execIgnore(logsDb, 'CREATE INDEX IF NOT EXISTS idx_automation_logs_rule_id_id ON automation_logs (rule_id, id DESC)');
  execIgnore(logsDb, 'CREATE INDEX IF NOT EXISTS idx_automation_logs_session_id_id ON automation_logs (session_id, id DESC)');
  execIgnore(logsDb, 'CREATE INDEX IF NOT EXISTS idx_automation_logs_ts ON automation_logs (ts DESC)');

  execIgnore(logsDb, `CREATE TABLE IF NOT EXISTS automation_run_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    flow_id INTEGER NOT NULL,
    session_id TEXT,
    flow_name TEXT,
    trigger_type TEXT,
    source TEXT NOT NULL DEFAULT 'live',
    status TEXT,
    matched INTEGER NOT NULL DEFAULT 0,
    chat_id TEXT,
    sender TEXT,
    summary TEXT,
    payload_json TEXT,
    result_json TEXT,
    created_at INTEGER NOT NULL
  )`);
  execIgnore(logsDb, 'CREATE INDEX IF NOT EXISTS idx_automation_run_logs_flow_id_id ON automation_run_logs (flow_id, id DESC)');
  execIgnore(logsDb, 'CREATE INDEX IF NOT EXISTS idx_automation_run_logs_session_id_id ON automation_run_logs (session_id, id DESC)');
  execIgnore(logsDb, 'CREATE INDEX IF NOT EXISTS idx_automation_run_logs_created_at ON automation_run_logs (created_at DESC)');

  execIgnore(logsDb, `CREATE TABLE IF NOT EXISTS action_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ts INTEGER NOT NULL,
    user_id INTEGER,
    username TEXT,
    action TEXT NOT NULL,
    detail TEXT,
    ip TEXT,
    login_session_id INTEGER
  )`);
  execIgnore(logsDb, 'CREATE INDEX IF NOT EXISTS idx_action_logs_user_id_id ON action_logs (user_id, id DESC)');
  execIgnore(logsDb, 'CREATE INDEX IF NOT EXISTS idx_action_logs_login_session_id_id ON action_logs (login_session_id, id DESC)');
}

function initializeControlDb(db, generateApiKey) {
  execIgnore(db, `
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT UNIQUE NOT NULL,
      password TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'user',
      active INTEGER NOT NULL DEFAULT 1,
      api_key TEXT UNIQUE,
      name TEXT,
      email TEXT,
      phone TEXT,
      avatar TEXT,
      last_active INTEGER
    )
  `);
  execIgnore(db, `ALTER TABLE users ADD COLUMN api_key TEXT`);
  execIgnore(db, `ALTER TABLE users ADD COLUMN name TEXT`);
  execIgnore(db, `ALTER TABLE users ADD COLUMN email TEXT`);
  execIgnore(db, `ALTER TABLE users ADD COLUMN phone TEXT`);
  execIgnore(db, `ALTER TABLE users ADD COLUMN avatar TEXT`);
  execIgnore(db, `ALTER TABLE users ADD COLUMN last_active INTEGER`);
  execIgnore(db, `ALTER TABLE users ADD COLUMN last_login_at INTEGER`);
  execIgnore(db, `ALTER TABLE users ADD COLUMN plan TEXT NOT NULL DEFAULT 'free'`);
  execIgnore(db, `ALTER TABLE users ADD COLUMN session_limit INTEGER NOT NULL DEFAULT 3`);
  execIgnore(db, `ALTER TABLE users ADD COLUMN ip_allowlist TEXT`);
  execIgnore(db, `ALTER TABLE users ADD COLUMN totp_secret TEXT`);
  execIgnore(db, `ALTER TABLE users ADD COLUMN totp_enabled INTEGER DEFAULT 0`);
  execIgnore(db, `ALTER TABLE users ADD COLUMN feature_ui_enabled INTEGER NOT NULL DEFAULT 1`);
  execIgnore(db, `ALTER TABLE users ADD COLUMN feature_api_enabled INTEGER NOT NULL DEFAULT 1`);
  execIgnore(db, `ALTER TABLE users ADD COLUMN feature_automation_enabled INTEGER NOT NULL DEFAULT 1`);
  runIgnore(db, `UPDATE users SET feature_ui_enabled = 1 WHERE feature_ui_enabled IS NULL`);
  runIgnore(db, `UPDATE users SET feature_api_enabled = 1 WHERE feature_api_enabled IS NULL`);
  runIgnore(db, `UPDATE users SET feature_automation_enabled = 1 WHERE feature_automation_enabled IS NULL`);

  let usersNoKey = [];
  try {
    usersNoKey = db.prepare('SELECT id FROM users WHERE api_key IS NULL').all();
  } catch {}
  for (const row of usersNoKey) {
    runIgnore(db, 'UPDATE users SET api_key = ? WHERE id = ?', generateApiKey(), row.id);
  }
  runIgnore(
    db,
    `UPDATE users
     SET role = 'super_admin'
     WHERE lower(trim(role)) IN ('super_admin', 'super-admin', 'super admin', 'superadmin')
       AND role != 'super_admin'`
  );

  execIgnore(db, `CREATE TABLE IF NOT EXISTS user_login_sessions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    token TEXT UNIQUE NOT NULL,
    source TEXT NOT NULL DEFAULT 'password',
    device_fingerprint TEXT,
    label TEXT,
    ip TEXT,
    user_agent TEXT,
    created_at INTEGER DEFAULT (strftime('%s','now') * 1000),
    last_seen_at INTEGER DEFAULT (strftime('%s','now') * 1000),
    is_active INTEGER NOT NULL DEFAULT 1,
    FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
  )`);
  execIgnore(db, `ALTER TABLE user_login_sessions ADD COLUMN device_fingerprint TEXT`);
  execIgnore(db, 'CREATE INDEX IF NOT EXISTS idx_user_login_sessions_user_active_device ON user_login_sessions (user_id, is_active, device_fingerprint, last_seen_at DESC)');

  execIgnore(db, `CREATE TABLE IF NOT EXISTS sessions (
    session_id TEXT PRIMARY KEY,
    user TEXT
  )`);
  execIgnore(db, `ALTER TABLE sessions ADD COLUMN user TEXT`);
  execIgnore(db, `ALTER TABLE sessions DROP COLUMN metadata`);
  execIgnore(db, `ALTER TABLE sessions DROP COLUMN webhooks`);

  execIgnore(db, `CREATE TABLE IF NOT EXISTS user_pref (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    key TEXT NOT NULL,
    value TEXT,
    UNIQUE(user_id, key),
    FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
  )`);

  execIgnore(db, `CREATE TABLE IF NOT EXISTS system_setting (
    key TEXT PRIMARY KEY,
    value TEXT
  )`);
  execIgnore(db, `ALTER TABLE system_setting DROP COLUMN updated_at`);

  execIgnore(db, `CREATE TABLE IF NOT EXISTS session_links (
    token TEXT PRIMARY KEY,
    session_id TEXT NOT NULL,
    user_id INTEGER NOT NULL,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    label TEXT,
    role TEXT DEFAULT 'viewer'
  )`);
  execIgnore(db, `ALTER TABLE session_links ADD COLUMN label TEXT`);
  execIgnore(db, `ALTER TABLE session_links ADD COLUMN role TEXT DEFAULT 'viewer'`);
  execIgnore(db, `ALTER TABLE session_links ADD COLUMN one_time INTEGER DEFAULT 1`);
  execIgnore(db, `ALTER TABLE session_links ADD COLUMN used_count INTEGER DEFAULT 0`);

  execIgnore(db, `CREATE TABLE IF NOT EXISTS login_session_contacts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    login_session_id INTEGER NOT NULL,
    session_id TEXT NOT NULL,
    jid TEXT NOT NULL,
    phone TEXT,
    name TEXT,
    deleted_at INTEGER,
    UNIQUE(login_session_id, session_id, jid),
    FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY(login_session_id) REFERENCES user_login_sessions(id) ON DELETE CASCADE
  )`);
  execIgnore(db, `ALTER TABLE login_session_contacts DROP COLUMN notes`);
  execIgnore(db, `ALTER TABLE login_session_contacts DROP COLUMN created_at`);
  execIgnore(db, `ALTER TABLE login_session_contacts DROP COLUMN updated_at`);

  execIgnore(db, `CREATE TABLE IF NOT EXISTS scheduled_messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id TEXT NOT NULL,
    chat_id TEXT NOT NULL,
    message TEXT NOT NULL,
    media_url TEXT,
    reply_to TEXT,
    mentioned_jids TEXT,
    send_at INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    created_at INTEGER NOT NULL,
    sent_at INTEGER,
    error TEXT,
    created_by INTEGER
  )`);
  execIgnore(db, 'ALTER TABLE scheduled_messages ADD COLUMN reply_to TEXT');
  execIgnore(db, 'ALTER TABLE scheduled_messages ADD COLUMN mentioned_jids TEXT');
  execIgnore(db, 'ALTER TABLE scheduled_messages ADD COLUMN claimed_at INTEGER');
  execIgnore(db, 'CREATE INDEX IF NOT EXISTS idx_scheduled_messages_status_send_at ON scheduled_messages (status, send_at ASC)');
  execIgnore(db, 'CREATE INDEX IF NOT EXISTS idx_scheduled_messages_session_send_at ON scheduled_messages (session_id, send_at ASC)');

  execIgnore(db, `CREATE TABLE IF NOT EXISTS automation_rules (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id TEXT NOT NULL,
    name TEXT NOT NULL,
    enabled INTEGER NOT NULL DEFAULT 1,
    trigger_type TEXT NOT NULL,
    trigger_value TEXT,
    condition_type TEXT,
    condition_value TEXT,
    action_type TEXT NOT NULL,
    action_value TEXT,
    last_triggered INTEGER,
    trigger_count INTEGER NOT NULL DEFAULT 0
  )`);
  execIgnore(db, `ALTER TABLE automation_rules DROP COLUMN created_at`);
  execIgnore(db, 'CREATE INDEX IF NOT EXISTS idx_automation_rules_session_id ON automation_rules (session_id)');

  execIgnore(db, `CREATE TABLE IF NOT EXISTS automation_flows (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id TEXT NOT NULL,
    name TEXT NOT NULL,
    enabled INTEGER NOT NULL DEFAULT 1,
    definition TEXT NOT NULL,
    last_triggered INTEGER,
    sort_order INTEGER NOT NULL DEFAULT 0,
    trigger_count INTEGER NOT NULL DEFAULT 0
  )`);
  execIgnore(db, `ALTER TABLE automation_flows DROP COLUMN created_at`);
  execIgnore(db, `ALTER TABLE automation_flows ADD COLUMN sort_order INTEGER NOT NULL DEFAULT 0`);

  execIgnore(db, `CREATE TABLE IF NOT EXISTS automation_pending_context (
    session_id TEXT NOT NULL,
    flow_id INTEGER NOT NULL,
    chat_id TEXT NOT NULL,
    sender_key TEXT NOT NULL,
    context_key TEXT NOT NULL DEFAULT 'default',
    payload TEXT NOT NULL,
    updated_at INTEGER NOT NULL,
    expires_at INTEGER,
    PRIMARY KEY (session_id, flow_id, chat_id, sender_key, context_key)
  )`);
  execIgnore(db, 'CREATE INDEX IF NOT EXISTS idx_automation_pending_context_expires ON automation_pending_context (expires_at)');
  execIgnore(db, 'CREATE INDEX IF NOT EXISTS idx_automation_pending_context_scope ON automation_pending_context (session_id, flow_id, chat_id, sender_key)');

  execIgnore(db, `CREATE TABLE IF NOT EXISTS session_autorespond (
    session_id TEXT PRIMARY KEY,
    enabled INTEGER DEFAULT 0,
    persona TEXT DEFAULT 'You are a helpful assistant.',
    model TEXT DEFAULT 'claude-haiku-4-5-20251001',
    max_tokens INTEGER DEFAULT 150,
    reply_delay_ms INTEGER DEFAULT 1000,
    only_from_contacts INTEGER DEFAULT 0
  )`);
  execIgnore(db, `ALTER TABLE session_autorespond DROP COLUMN created_at`);
  try {
    const autorespondCols = db.prepare("PRAGMA table_info('session_autorespond')").all();
    if ((autorespondCols || []).some((column) => String(column?.name || '').trim().toLowerCase() === 'id')) {
      db.exec(`
        CREATE TABLE IF NOT EXISTS session_autorespond_next (
          session_id TEXT PRIMARY KEY,
          enabled INTEGER DEFAULT 0,
          persona TEXT DEFAULT 'You are a helpful assistant.',
          model TEXT DEFAULT 'claude-haiku-4-5-20251001',
          max_tokens INTEGER DEFAULT 150,
          reply_delay_ms INTEGER DEFAULT 1000,
          only_from_contacts INTEGER DEFAULT 0
        );
        INSERT OR REPLACE INTO session_autorespond_next (session_id, enabled, persona, model, max_tokens, reply_delay_ms, only_from_contacts)
        SELECT session_id, enabled, persona, model, max_tokens, reply_delay_ms, only_from_contacts FROM session_autorespond;
        DROP TABLE session_autorespond;
        ALTER TABLE session_autorespond_next RENAME TO session_autorespond;
      `);
    }
  } catch {}

  execIgnore(db, `CREATE TABLE IF NOT EXISTS group_moderation (
    session_id TEXT NOT NULL,
    group_id TEXT NOT NULL,
    enabled INTEGER DEFAULT 0,
    mode TEXT DEFAULT 'warn',
    spam_threshold INTEGER DEFAULT 3,
    spam_window_secs INTEGER DEFAULT 10,
    url_filter INTEGER DEFAULT 0,
    keyword_blacklist TEXT DEFAULT '',
    warn_message TEXT DEFAULT 'Please avoid spam in this group.',
    PRIMARY KEY(session_id, group_id)
  )`);
  try {
    const moderationCols = db.prepare("PRAGMA table_info('group_moderation')").all();
    if ((moderationCols || []).some((column) => String(column?.name || '').trim().toLowerCase() === 'id')) {
      db.exec(`
        CREATE TABLE IF NOT EXISTS group_moderation_next (
          session_id TEXT NOT NULL,
          group_id TEXT NOT NULL,
          enabled INTEGER DEFAULT 0,
          mode TEXT DEFAULT 'warn',
          spam_threshold INTEGER DEFAULT 3,
          spam_window_secs INTEGER DEFAULT 10,
          url_filter INTEGER DEFAULT 0,
          keyword_blacklist TEXT DEFAULT '',
          warn_message TEXT DEFAULT 'Please avoid spam in this group.',
          PRIMARY KEY(session_id, group_id)
        );
        INSERT OR REPLACE INTO group_moderation_next (session_id, group_id, enabled, mode, spam_threshold, spam_window_secs, url_filter, keyword_blacklist, warn_message)
        SELECT session_id, group_id, enabled, mode, spam_threshold, spam_window_secs, url_filter, keyword_blacklist, warn_message FROM group_moderation;
        DROP TABLE group_moderation;
        ALTER TABLE group_moderation_next RENAME TO group_moderation;
      `);
    }
  } catch {}

  execIgnore(db, `CREATE TABLE IF NOT EXISTS group_gatekeeper (
    session_id TEXT NOT NULL,
    group_id TEXT NOT NULL,
    enabled INTEGER NOT NULL DEFAULT 0,
    check_url TEXT,
    check_field TEXT NOT NULL DEFAULT 'phone',
    approve_message TEXT,
    reject_message TEXT,
    welcome_message TEXT,
    PRIMARY KEY(session_id, group_id)
  )`);
  try {
    const gatekeeperCols = db.prepare("PRAGMA table_info('group_gatekeeper')").all();
    if ((gatekeeperCols || []).some((column) => String(column?.name || '').trim().toLowerCase() === 'id')) {
      db.exec(`
        CREATE TABLE IF NOT EXISTS group_gatekeeper_next (
          session_id TEXT NOT NULL,
          group_id TEXT NOT NULL,
          enabled INTEGER NOT NULL DEFAULT 0,
          check_url TEXT,
          check_field TEXT NOT NULL DEFAULT 'phone',
          approve_message TEXT,
          reject_message TEXT,
          welcome_message TEXT,
          PRIMARY KEY(session_id, group_id)
        );
        INSERT OR REPLACE INTO group_gatekeeper_next (session_id, group_id, enabled, check_url, check_field, approve_message, reject_message, welcome_message)
        SELECT session_id, group_id, enabled, check_url, check_field, approve_message, reject_message, welcome_message FROM group_gatekeeper;
        DROP TABLE group_gatekeeper;
        ALTER TABLE group_gatekeeper_next RENAME TO group_gatekeeper;
      `);
    }
  } catch {}

  execIgnore(db, `CREATE TABLE IF NOT EXISTS push_subscriptions (
    user_id INTEGER,
    endpoint TEXT PRIMARY KEY,
    p256dh TEXT,
    auth TEXT
  )`);
  execIgnore(db, `ALTER TABLE push_subscriptions DROP COLUMN created_at`);
  try {
    const pushCols = db.prepare("PRAGMA table_info('push_subscriptions')").all();
    if ((pushCols || []).some((column) => String(column?.name || '').trim().toLowerCase() === 'id')) {
      db.exec(`
        CREATE TABLE IF NOT EXISTS push_subscriptions_next (
          user_id INTEGER,
          endpoint TEXT PRIMARY KEY,
          p256dh TEXT,
          auth TEXT
        );
        INSERT OR REPLACE INTO push_subscriptions_next (user_id, endpoint, p256dh, auth)
        SELECT user_id, endpoint, p256dh, auth FROM push_subscriptions;
        DROP TABLE push_subscriptions;
        ALTER TABLE push_subscriptions_next RENAME TO push_subscriptions;
      `);
    }
  } catch {}

  execIgnore(db, `CREATE TABLE IF NOT EXISTS role_capabilities (
    role TEXT NOT NULL,
    capability TEXT NOT NULL,
    allowed INTEGER NOT NULL DEFAULT 1,
    PRIMARY KEY(role, capability)
  )`);
  try {
    const roleCapabilityCols = db.prepare("PRAGMA table_info('role_capabilities')").all();
    if ((roleCapabilityCols || []).some((column) => String(column?.name || '').trim().toLowerCase() === 'id')) {
      db.exec(`
        CREATE TABLE IF NOT EXISTS role_capabilities_next (
          role TEXT NOT NULL,
          capability TEXT NOT NULL,
          allowed INTEGER NOT NULL DEFAULT 1,
          PRIMARY KEY(role, capability)
        );
        INSERT OR REPLACE INTO role_capabilities_next (role, capability, allowed)
        SELECT role, capability, allowed FROM role_capabilities;
        DROP TABLE role_capabilities;
        ALTER TABLE role_capabilities_next RENAME TO role_capabilities;
      `);
    }
  } catch {}

  try {
    const defaultRoleCaps = {
      viewer: { read_messages: 1, send_messages: 0, delete_messages: 0, forward_messages: 0, view_contacts: 1, edit_contacts: 0, delete_contacts: 0, view_groups: 1, create_group: 0, manage_group: 0, group_admin_actions: 0, view_channels: 1, follow_channels: 0, manage_channels: 0, broadcast: 0, scheduled_messages: 0, export_data: 0, edit_profile: 0, manage_sessions: 0, manage_api_keys: 0, create_magic_links: 0, manage_links: 0 },
      public: { read_messages: 1, send_messages: 0, delete_messages: 0, forward_messages: 0, view_contacts: 0, edit_contacts: 0, delete_contacts: 0, view_groups: 1, create_group: 0, manage_group: 0, group_admin_actions: 0, view_channels: 1, follow_channels: 0, manage_channels: 0, broadcast: 0, scheduled_messages: 0, export_data: 0, edit_profile: 0, manage_sessions: 0, manage_api_keys: 0, create_magic_links: 0, manage_links: 0 },
      user: { read_messages: 1, send_messages: 1, delete_messages: 1, forward_messages: 1, view_contacts: 1, edit_contacts: 1, delete_contacts: 0, view_groups: 1, create_group: 1, manage_group: 1, group_admin_actions: 0, view_channels: 1, follow_channels: 1, manage_channels: 0, broadcast: 1, scheduled_messages: 1, export_data: 1, edit_profile: 1, manage_sessions: 1, manage_api_keys: 1, create_magic_links: 1, manage_links: 1 },
      moderator: { read_messages: 1, send_messages: 1, delete_messages: 1, forward_messages: 1, view_contacts: 1, edit_contacts: 1, delete_contacts: 1, view_groups: 1, create_group: 1, manage_group: 1, group_admin_actions: 1, view_channels: 1, follow_channels: 1, manage_channels: 1, broadcast: 1, scheduled_messages: 1, export_data: 1, edit_profile: 1, manage_sessions: 1, manage_api_keys: 1, create_magic_links: 1, manage_links: 1 },
      admin: { read_messages: 1, send_messages: 1, delete_messages: 1, forward_messages: 1, view_contacts: 1, edit_contacts: 1, delete_contacts: 1, view_groups: 1, create_group: 1, manage_group: 1, group_admin_actions: 1, view_channels: 1, follow_channels: 1, manage_channels: 1, broadcast: 1, scheduled_messages: 1, export_data: 1, edit_profile: 1, manage_sessions: 1, manage_api_keys: 1, create_magic_links: 1, manage_links: 1 },
      super_admin: { read_messages: 1, send_messages: 1, delete_messages: 1, forward_messages: 1, view_contacts: 1, edit_contacts: 1, delete_contacts: 1, view_groups: 1, create_group: 1, manage_group: 1, group_admin_actions: 1, view_channels: 1, follow_channels: 1, manage_channels: 1, broadcast: 1, scheduled_messages: 1, export_data: 1, edit_profile: 1, manage_sessions: 1, manage_api_keys: 1, create_magic_links: 1, manage_links: 1 },
    };
    const insert = db.prepare('INSERT OR IGNORE INTO role_capabilities (role, capability, allowed) VALUES (?,?,?)');
    for (const [role, caps] of Object.entries(defaultRoleCaps)) {
      for (const [capability, allowed] of Object.entries(caps)) insert.run(role, capability, allowed);
    }
  } catch {}
  runIgnore(
    db,
    `UPDATE OR REPLACE role_capabilities
     SET role = 'super_admin'
     WHERE lower(trim(role)) IN ('super_admin', 'super-admin', 'super admin', 'superadmin')
       AND role != 'super_admin'`
  );

  execIgnore(db, `CREATE TABLE IF NOT EXISTS session_permissions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    session_id TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'viewer',
    created_at INTEGER DEFAULT (strftime('%s','now') * 1000),
    UNIQUE(user_id, session_id)
  )`);

  execIgnore(db, `CREATE TABLE IF NOT EXISTS session_resource_access (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    principal_type TEXT NOT NULL DEFAULT 'user',
    principal_id TEXT NOT NULL,
    session_id TEXT NOT NULL,
    resource_type TEXT NOT NULL,
    resource_id TEXT NOT NULL,
    created_at INTEGER DEFAULT (strftime('%s','now') * 1000),
    UNIQUE(principal_type, principal_id, session_id, resource_type, resource_id)
  )`);
  execIgnore(db, `CREATE INDEX IF NOT EXISTS idx_session_resource_access_lookup
    ON session_resource_access (session_id, resource_type, resource_id)`);

  execIgnore(db, `CREATE TABLE IF NOT EXISTS magic_links (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    token TEXT UNIQUE NOT NULL,
    session_id TEXT NOT NULL,
    user_id INTEGER,
    created_at INTEGER DEFAULT (strftime('%s','now') * 1000),
    expires_at INTEGER,
    used_count INTEGER DEFAULT 0,
    max_uses INTEGER DEFAULT 0,
    label TEXT,
    role TEXT DEFAULT 'viewer',
    resource_type TEXT,
    resource_id TEXT
  )`);
  execIgnore(db, `ALTER TABLE magic_links ADD COLUMN role TEXT DEFAULT 'viewer'`);
  execIgnore(db, `ALTER TABLE magic_links ADD COLUMN resource_type TEXT`);
  execIgnore(db, `ALTER TABLE magic_links ADD COLUMN resource_id TEXT`);

  execIgnore(db, `CREATE TABLE IF NOT EXISTS user_magic_links (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    token TEXT UNIQUE NOT NULL,
    user_id INTEGER,
    encrypted_creds TEXT,
    create_if_not_exists INTEGER DEFAULT 0,
    default_role TEXT DEFAULT 'user',
    created_at INTEGER DEFAULT (strftime('%s','now') * 1000),
    expires_at INTEGER,
    used_count INTEGER DEFAULT 0,
    max_uses INTEGER DEFAULT 1,
    label TEXT
  )`);
  runIgnore(
    db,
    `UPDATE user_magic_links
     SET default_role = 'super_admin'
     WHERE lower(trim(default_role)) IN ('super_admin', 'super-admin', 'super admin', 'superadmin')
       AND default_role != 'super_admin'`
  );

  try {
    const sessionsNoUser = db.prepare("SELECT session_id FROM sessions WHERE user IS NULL OR user = 'null'").all();
    for (const { session_id } of sessionsNoUser) {
      // Escape LIKE wildcards in the session id: `_` and `%` would otherwise
      // match OTHER sessions' connect logs and attribute the session (and
      // therefore ownership/admin powers) to the wrong user.
      const escapedSessionId = String(session_id).replace(/([%_\\])/g, '\\$1');
      const logRow = db.prepare(
        "SELECT user_id, username FROM action_logs WHERE action = 'session_connect' AND detail LIKE ? ESCAPE '\\' AND user_id IS NOT NULL ORDER BY id DESC LIMIT 1"
      ).get(`%${escapedSessionId}%`);
      if (!logRow?.user_id) continue;
      const userRow = db.prepare('SELECT id, username, name, role, api_key FROM users WHERE id = ?').get(logRow.user_id);
      if (!userRow) continue;
      const userObj = { id: userRow.id, username: userRow.username, name: userRow.name, role: userRow.role, apiKey: userRow.api_key };
      runIgnore(db, 'UPDATE sessions SET user = ? WHERE session_id = ?', JSON.stringify(userObj), session_id);
    }
  } catch {}
  try {
    const sessionRows = db.prepare('SELECT session_id, user FROM sessions WHERE user IS NOT NULL AND user != ?').all('null');
    const updateSessionUser = db.prepare('UPDATE sessions SET user = ? WHERE session_id = ?');
    for (const row of sessionRows || []) {
      let userObj = null;
      try {
        userObj = JSON.parse(row.user);
      } catch {}
      if (!userObj || typeof userObj !== 'object') continue;
      const canonicalRole = canonicalSystemRoleValue(userObj.role);
      if (!canonicalRole || canonicalRole === userObj.role) continue;
      updateSessionUser.run(JSON.stringify({ ...userObj, role: canonicalRole }), row.session_id);
    }
  } catch {}

  execIgnore(db, 'DROP TABLE IF EXISTS chat_pins');
  execIgnore(db, 'DROP TABLE IF EXISTS contact_labels');
  execIgnore(db, 'DROP TABLE IF EXISTS support_context');
  execIgnore(db, 'DROP TABLE IF EXISTS chat_notes');
  execIgnore(db, 'DROP TABLE IF EXISTS event_attendance');
  execIgnore(db, 'DROP TABLE IF EXISTS saved_replies');
  execIgnore(db, 'DROP TABLE IF EXISTS message_templates');
}

function copyLogTableRows(sourceDb, targetDb, tableName, columns) {
  if (!sqliteTableExists(sourceDb, tableName) || !sqliteTableExists(targetDb, tableName)) return;
  const sourceColumns = sqliteTableColumns(sourceDb, tableName);
  const availableColumns = columns.filter((column) => sourceColumns.has(column));
  if (!availableColumns.includes('id')) return;
  const quotedColumns = columns.join(', ');
  const selectColumns = availableColumns.join(', ');
  const placeholders = columns.map(() => '?').join(', ');
  const insert = targetDb.prepare(`INSERT OR IGNORE INTO ${tableName} (${quotedColumns}) VALUES (${placeholders})`);
  for (const row of sourceDb.prepare(`SELECT ${selectColumns} FROM ${tableName} ORDER BY id ASC`).iterate()) {
    insert.run(...columns.map((column) => row[column] ?? null));
  }
}

function migrateControlLogsToLogsDb(controlDb, logsDb) {
  if (!controlDb || !logsDb || controlDb === logsDb) return;
  const migrationMarker = getSystemSetting(controlDb, 'logs_sqlite_split_migrated_at', '');
  if (migrationMarker) return;

  try {
    const copyLogs = logsDb.transaction(() => {
      copyLogTableRows(controlDb, logsDb, 'api_logs', [
        'id', 'ts', 'method', 'path', 'status', 'duration_ms', 'api_key', 'session_id', 'login_session_id', 'session_label', 'body', 'response',
      ]);
      copyLogTableRows(controlDb, logsDb, 'webhook_logs', [
        'id', 'ts', 'session_id', 'event', 'url', 'status', 'duration_ms', 'payload', 'response',
      ]);
      copyLogTableRows(controlDb, logsDb, 'automation_logs', [
        'id', 'rule_id', 'session_id', 'chat_id', 'ts', 'matched', 'action_result',
      ]);
      copyLogTableRows(controlDb, logsDb, 'automation_run_logs', [
        'id', 'flow_id', 'session_id', 'flow_name', 'trigger_type', 'source', 'status', 'matched', 'chat_id', 'sender', 'summary', 'payload_json', 'result_json', 'created_at',
      ]);
      copyLogTableRows(controlDb, logsDb, 'action_logs', [
        'id', 'ts', 'user_id', 'username', 'action', 'detail', 'ip', 'login_session_id',
      ]);
    });
    copyLogs();
    setSystemSetting(controlDb, 'logs_sqlite_split_migrated_at', Date.now());
  } catch {}
}

function cleanupMigratedControlLogs(controlDb, logsDb) {
  if (!controlDb || !logsDb || controlDb === logsDb) return;
  const migrationMarker = getSystemSetting(controlDb, 'logs_sqlite_split_migrated_at', '');
  if (!migrationMarker) return;
  const cleanupMarker = getSystemSetting(controlDb, 'logs_sqlite_split_cleaned_at', '');
  const logTables = ['api_logs', 'webhook_logs', 'automation_logs', 'automation_run_logs', 'action_logs'];
  const hasLegacyLogTables = logTables.some((tableName) => sqliteTableExists(controlDb, tableName));
  if (cleanupMarker && !hasLegacyLogTables) return;

  try {
    const cleanup = controlDb.transaction(() => {
      for (const tableName of logTables) {
        if (sqliteTableExists(controlDb, tableName)) controlDb.prepare(`DROP TABLE IF EXISTS ${tableName}`).run();
      }
      setSystemSetting(controlDb, 'logs_sqlite_split_cleaned_at', Date.now());
    });
    cleanup();
    try { controlDb.pragma('wal_checkpoint(TRUNCATE)'); } catch {}
    try { controlDb.pragma('optimize'); } catch {}
  } catch {}
}

function removeEmptyLegacyWhatsappDb(dataDir) {
  const legacyBase = path.join(dataDir, 'whatsapp.sqlite');
  const controlBase = path.join(dataDir, 'control.sqlite');
  if (!fs.existsSync(controlBase) || !fs.existsSync(legacyBase)) return;

  let legacyDb = null;
  let isEmpty = false;
  try {
    legacyDb = new Database(legacyBase, { readonly: true, fileMustExist: true });
    const tables = legacyDb.prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'"
    ).all();
    isEmpty = (tables || []).length === 0;
  } catch {
    // Unreadable/corrupt legacy DB: leave it alone (do not delete data we
    // could not inspect), but never leak the handle.
    isEmpty = false;
  } finally {
    // The old code only closed on the success path — a throw inside the
    // table scan leaked the readonly handle forever.
    try { legacyDb?.close(); } catch {}
  }
  if (isEmpty) removeFileSet(legacyBase);
}

function initCoreDatabases({ generateApiKey }) {
  const dataDir = path.join(process.cwd(), 'data');
  if (!fs.existsSync(dataDir)) {
    fs.mkdirSync(dataDir, { recursive: true });
  }

  const dbPath = migrateLegacyControlDb(dataDir);
  const db = configureSqlite(new Database(dbPath));
  const logsPath = path.join(dataDir, 'logs.sqlite');
  const logsDb = configureSqlite(new Database(logsPath));
  initializeControlDb(db, generateApiKey);
  initializeLogsDb(logsDb);
  migrateControlLogsToLogsDb(db, logsDb);
  cleanupMigratedControlLogs(db, logsDb);
  removeEmptyLegacyWhatsappDb(dataDir);

  return { db, logsDb };
}

module.exports = {
  initCoreDatabases,
};
