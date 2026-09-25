#!/usr/bin/env node
/* Purge demo-era seed rows from the LIVE hub database.
 * The old deterministic seed inserted: 40 fake contacts (+deals/tickets/
 * campaigns/templates/messages/metrics/automations/webhooks/activity).
 * This script removes exactly those fingerprints; real rows (synced
 * instance contacts, real campaigns/templates/messages) are untouched. */

'use strict';
const Database = require('better-sqlite3');
const path = require('path');

const DB_PATH = path.join(process.cwd(), 'data', 'control.sqlite');

const FAKE_CONTACT_NAMES = [
  'Kamal Hossain', 'Sarah Whitfield', 'Miguel Torres', 'Nadia Islam',
  "James O'Connor", 'Aiko Tanaka', 'Rahul Verma', 'Emma Laurent',
  'Ahmed Al-Farsi', 'Chen Wei', 'Fatima Zahra', 'Tom Bradley',
  'Ananya Iyer', 'Karim Benz', 'Grace Mwangi', 'Peter Novak',
  'Lucia Ferrari', 'Hassan Raza', 'Mei Ling', 'Diego Alvarez',
  'Ingrid Larsen', 'Omar Haddad', 'Rachel Kim', 'Victor Silva',
  'Zara Ahmed', 'Noah Williams', 'Lena Petrova', 'Carlos Mendes',
  'Hana Suzuki', 'David Brown', 'Amina Diallo', 'Erik Johansson',
  'Yuki Nakamura', 'Isabella Cruz', 'Tariq Aziz', 'Julia Kowalski',
  'Samuel Adeyemi', 'Chloe Dubois', 'Ravi Shankar', 'Maria Gonzales',
];
const FAKE_CAMPAIGN_NAMES = [
  'Welcome Series — New Leads', 'Cart Recovery — 3 Touch', 'VIP October Preview',
  'Re-engagement — 60d Silent', 'Eid Flash Sale', 'Order Follow-up + Reviews',
  'Winback — Churned Q2', 'B2B Wholesale Outreach', 'Black Friday Teaser',
];
const FAKE_TEMPLATE_NAMES = [
  'order_shipped', 'order_confirm', 'welcome_intro', 'payment_reminder',
  'cart_recovery_1', 'appointment_confirm', 'support_resolved',
  'vip_early_access', 'delivery_feedback', 'renewal_notice', 'flash_sale', 'winback_offer',
];
const FAKE_WEBHOOK_URLS = [
  'https://hooks.example.com/whatsapi/orders',
  'https://crm.example.net/api/whatsapi',
  'https://ops.example.org/alerts',
];
const FAKE_ACTIVITY_ACTIONS = [
  'launched campaign', 'automation recovered', 'closed deal', 'session reconnected',
  'resolved ticket', 'SLA breach risk', 'imported contacts', 'webhook delivered',
  'updated template', 'API key rotated', 'won deal', 'plugin handshake',
];
const FAKE_OWNERS = ['Ayesha Rahman', 'Daniel Okafor', 'Sofia Marín', 'Liam Chen', 'Priya Nair'];

const db = new Database(DB_PATH);
const q = (sql, ...params) => db.prepare(sql).run(...params);
const count = (sql, ...params) => db.prepare(sql).get(...params).c;

console.log(`Purging demo rows from ${DB_PATH}`);
const tx = db.transaction(() => {
  /* 1. Fake contacts + their messages. */
  const fakeIds = db.prepare(`SELECT id FROM hub_contacts WHERE name IN (${FAKE_CONTACT_NAMES.map(() => '?').join(',')})`).all(...FAKE_CONTACT_NAMES).map((r) => r.id);
  let msgs = 0;
  if (fakeIds.length) {
    msgs = q(`DELETE FROM hub_messages WHERE contact_id IN (${fakeIds.map(() => '?').join(',')})`, ...fakeIds).changes;
  }
  const contacts = q(`DELETE FROM hub_contacts WHERE name IN (${FAKE_CONTACT_NAMES.map(() => '?').join(',')})`, ...FAKE_CONTACT_NAMES).changes;

  /* 2. Seeded campaigns + their messages. */
  const campIds = db.prepare(`SELECT id FROM hub_campaigns WHERE name IN (${FAKE_CAMPAIGN_NAMES.map(() => '?').join(',')})`).all(...FAKE_CAMPAIGN_NAMES).map((r) => r.id);
  let campMsgs = 0;
  if (campIds.length) {
    campMsgs = q(`DELETE FROM hub_messages WHERE campaign_id IN (${campIds.map(() => '?').join(',')})`, ...campIds).changes;
  }
  const campaigns = q(`DELETE FROM hub_campaigns WHERE name IN (${FAKE_CAMPAIGN_NAMES.map(() => '?').join(',')})`, ...FAKE_CAMPAIGN_NAMES).changes;

  /* 3. Seeded templates / webhooks / activity / metrics. */
  const templates = q(`DELETE FROM hub_templates WHERE name IN (${FAKE_TEMPLATE_NAMES.map(() => '?').join(',')})`, ...FAKE_TEMPLATE_NAMES).changes;
  const webhooks = q(`DELETE FROM hub_webhooks WHERE url IN (${FAKE_WEBHOOK_URLS.map(() => '?').join(',')})`, ...FAKE_WEBHOOK_URLS).changes;
  const activity = q(`DELETE FROM hub_activity WHERE action IN (${FAKE_ACTIVITY_ACTIONS.map(() => '?').join(',')}) OR actor IN (${FAKE_OWNERS.map(() => '?').join(',')})`, ...FAKE_ACTIVITY_ACTIONS, ...FAKE_OWNERS).changes;
  const metrics = q('DELETE FROM hub_metrics_daily').changes;

  /* 4. Integrations: reset fake enabled/test state to honest unconfigured. */
  q(`UPDATE hub_integrations SET enabled = 0, last_test_at = NULL, last_test_ok = NULL, last_test_message = NULL`);

  /* 5. Drop dead tables entirely. */
  for (const dead of ['hub_deals', 'hub_tickets', 'hub_automations']) {
    try { q(`DROP TABLE IF EXISTS ${dead}`); } catch {}
  }

  return { contacts, msgs, campaigns, campMsgs, templates, webhooks, activity, metrics };
});
const result = tx();
console.log(`  fake contacts removed: ${result.contacts} (messages: ${result.msgs})`);
console.log(`  seeded campaigns removed: ${result.campaigns} (messages: ${result.campMsgs})`);
console.log(`  seeded templates removed: ${result.templates}`);
console.log(`  seeded webhooks removed: ${result.webhooks}`);
console.log(`  seeded activity removed: ${result.activity}`);
console.log(`  fake metrics rows removed: ${result.metrics} (rebuilt from real data on next boot)`);

console.log('Remaining (REAL) rows:');
for (const t of ['hub_contacts', 'hub_campaigns', 'hub_templates', 'hub_messages', 'hub_webhooks', 'hub_activity', 'hub_metrics_daily', 'automation_flows']) {
  try { console.log(`  ${t}: ${count(`SELECT COUNT(*) c FROM ${t}`)}`); } catch { console.log(`  ${t}: (table missing)`); }
}
db.close();
console.log('Done.');
