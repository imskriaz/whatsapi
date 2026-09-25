/* WhatsAPI Connect — workspace views (all data via the WhatsAPI REST API).
 * WhatsApp-only: the "channel" concept is which DEVICE (instance) sends. */

import React, { useEffect, useState, useCallback } from 'react';
import { api, settings, saveWpSettings, wpPing, saveLocalConfig } from './api.js';
import { f, Chip, statusChip, Kpi, Donut, Bars, LineArea, Funnel, Modal, toast, Spinner, Empty, Field } from './ui.jsx';

/* Shared device list (instances) — fetched once per view that needs it. */
function useDevices() {
  const [devices, setDevices] = useState(null);
  useEffect(() => {
    api('/api/v1/stats/overview?range=7').then((res) => {
      setDevices(res.ok ? (res.data.instances || []) : []);
    });
  }, []);
  return devices;
}

/* ═══════════ Dashboard ═══════════ */

export function Dashboard() {
  const [data, setData] = useState(null);
  const [err, setErr] = useState(null);
  useEffect(() => {
    api('/api/v1/stats/overview?range=30').then((res) => {
      if (res.ok) setData(res.data);
      else setErr(res.error || 'Cannot reach WhatsAPI');
    });
  }, []);
  if (err) return <Empty title="WhatsAPI server unreachable" hint={err + ' — check Settings.'} />;
  if (!data) return <Spinner label="Loading workspace…" />;
  const series = data.analytics.series;
  const labels = series.map((r) => f.day(r.day));
  const c = data.counters;
  const d = data.delivery || {};
  const online = c.instancesOnline || 0;
  return (
    <div>
      <div className="wkpis">
        <Kpi label="Instances online" value={online + ' / ' + (c.instances || 0)} hint="WhatsApp devices linked" />
        <Kpi label="Messages (30d)" value={f.compact(series.reduce((a, r) => a + r.in + r.out, 0))} delta={data.analytics.deltas.messages_in} spark={series.slice(-14).map((r) => r.in)} hint="In + out" />
        <Kpi label="Delivery rate" value={f.pct(d.deliveryRate || 0)} hint={`${f.int(d.sent || 0)} sent · ${f.int(d.acked || 0)} acknowledged`} />
        <Kpi label="Contacts" value={f.int(c.contacts || 0)} hint={`${f.int(c.campaignsActive || 0)} active broadcasts · ${f.int(c.templates || 0)} templates`} />
      </div>
      <div className="wcards">
        <div className="wcard">
          <h3>Traffic — in vs out</h3>
          <LineArea series={[
            { data: series.map((r) => r.in), color: '#53bdeb' },
            { data: series.map((r) => r.out), color: '#00a884' },
          ]} labels={labels} />
        </div>
        <div className="wcard">
          <h3>Message mix</h3>
          {(data.analytics.typeSplit || []).length
            ? <Donut items={data.analytics.typeSplit.map((x) => ({ label: x.label, value: x.value }))} />
            : <Empty title="No messages yet" hint="The mix fills in as WhatsApp traffic flows." />}
        </div>
      </div>
      <div className="wcards">
        <div className="wcard">
          <h3>Campaign funnel</h3>
          <Funnel steps={[
            { label: 'Audience', value: data.analytics.funnel.audience },
            { label: 'Sent', value: data.analytics.funnel.sent },
            { label: 'Delivered', value: data.analytics.funnel.delivered },
            { label: 'Read', value: data.analytics.funnel.read_count },
            { label: 'Replied', value: data.analytics.funnel.replied },
            { label: 'Converted', value: data.analytics.funnel.converted },
          ]} />
        </div>
        <div className="wcard">
          <h3>Latest activity</h3>
          <div className="wfeed">
            {(data.activity || []).slice(0, 8).map((a, i) => (
              <div key={i} className="wfeed-item">
                <b>{a.actor}</b> {a.action} <span>{a.target}</span>
                <time>{f.ago(a.created_at)}</time>
              </div>
            ))}
            {!(data.activity || []).length && <Empty title="No activity yet" hint="Actions appear here as the workspace is used." />}
          </div>
        </div>
      </div>
    </div>
  );
}

/* ═══════════ Messages ═══════════ */

export function Messages() {
  const [items, setItems] = useState(null);
  const [compose, setCompose] = useState(null);
  const [q, setQ] = useState('');
  const devices = useDevices();
  const load = useCallback(() => {
    const params = new URLSearchParams({ per_page: '20' });
    if (q) params.set('q', q);
    api('/api/v1/messages?' + params).then((res) => res.ok && setItems(res.data.items));
  }, [q]);
  useEffect(load, [load]);
  const send = async (to, body, device) => {
    const res = await api('/api/v1/messages/send', { method: 'POST', body: { to, body, device: device || undefined } });
    if (res.ok) {
      toast(res.data.status === 'sent' ? `Sent to ${res.data.to}` : 'Queued — no connected WhatsApp device');
      setCompose(null);
      load();
    } else toast(res.error || 'Send failed', 'err');
  };
  return (
    <div>
      <div className="wtoolbar">
        <input className="winput" placeholder="Search messages…" value={q} onChange={(e) => setQ(e.target.value)} />
        <button className="wbtn wbtn-primary" onClick={() => setCompose({ to: '', body: '', device: '' })}>✎ Compose</button>
      </div>
      {!items ? <Spinner /> : (
        <div className="wcard wlist">
          {items.map((m) => (
            <div key={m.id} className="wmsg">
              <span className={'wdir ' + m.direction}>{m.direction === 'out' ? '↗' : '↙'}</span>
              <div className="wmsg-main">
                <b>{m.contact_name || m.to_addr}</b> · {String(m.body_preview || '').slice(0, 64)}
                <div className="wmeta"><Chip kind={{ sent: 'green', delivered: 'green', read: 'blue', queued: 'amber', failed: 'red' }[m.status] || ''}>{m.status}</Chip>{m.session_id ? <> · device <b>{String(m.session_id).replace(/^session_/, '').slice(0, 10)}</b></> : ''} · {f.ago(m.created_at)}</div>
              </div>
              {m.direction === 'out' && (
                <button className="wicon-btn" title="Send again" onClick={() => setCompose({ to: m.to_addr, body: m.body_preview, device: m.session_id || '' })}>↻</button>
              )}
            </div>
          ))}
          {!items.length && <Empty title="No messages" hint="Compose your first one — it sends through a connected WhatsApp device." />}
        </div>
      )}
      {compose && (
        <Modal title="Compose message" onClose={() => setCompose(null)} foot={
          <button className="wbtn wbtn-primary" onClick={() => send(compose.to, compose.body, compose.device)}>Send</button>
        }>
          <Field label="To (phone)"><input className="winput" value={compose.to} onChange={(e) => setCompose({ ...compose, to: e.target.value })} placeholder="+88017…" /></Field>
          <Field label="Sent by device" hint={devices && !devices.some((d) => d.status === 'connected') ? 'No device is connected — the message will queue until one is.' : 'Auto uses whichever device is connected.'}>
            <select className="winput" value={compose.device} onChange={(e) => setCompose({ ...compose, device: e.target.value })}>
              <option value="">Auto — first connected device</option>
              {(devices || []).map((d) => (
                <option key={d.id} value={d.id}>{d.name}{d.status === 'connected' ? ' · connected' : ' · ' + d.status}</option>
              ))}
            </select>
          </Field>
          <Field label="Message"><textarea rows="4" value={compose.body} onChange={(e) => setCompose({ ...compose, body: e.target.value })} /></Field>
        </Modal>
      )}
    </div>
  );
}

/* ═══════════ Contacts ═══════════ */

export function Contacts() {
  const [data, setData] = useState(null);
  const [q, setQ] = useState('');
  const [edit, setEdit] = useState(null);
  const load = useCallback(() => {
    api('/api/v1/contacts?per_page=15' + (q ? '&q=' + encodeURIComponent(q) : '')).then((res) => res.ok && setData(res.data));
  }, [q]);
  useEffect(load, [load]);
  const save = async () => {
    const res = edit.id
      ? await api('/api/hub/contacts/' + edit.id, { method: 'PATCH', body: edit })
      : await api('/api/v1/contacts', { method: 'POST', body: { ...edit, tags: (edit.tags || []).join ? edit.tags : String(edit.tags || '').split(',').map((t) => t.trim()).filter(Boolean) } });
    if (res.ok) { toast('Contact saved'); setEdit(null); load(); } else toast(res.error, 'err');
  };
  return (
    <div>
      <div className="wtoolbar">
        <input className="winput" placeholder="Search contacts…" value={q} onChange={(e) => setQ(e.target.value)} />
        <button className="wbtn wbtn-primary" onClick={() => setEdit({ name: '', phone: '', email: '', company: '', lifecycle: 'lead', tags: '' })}>+ Add contact</button>
      </div>
      {!data ? <Spinner /> : (
        <table className="wtable">
          <thead><tr><th>Contact</th><th>Phone</th><th>Lifecycle</th><th>Owner</th><th>LTV</th><th>Last seen</th></tr></thead>
          <tbody>
            {data.items.map((ct) => (
              <tr key={ct.id} onClick={() => setEdit({ ...ct, tags: (ct.tags || []).join(', ') })} style={{ cursor: 'pointer' }}>
                <td><b>{ct.name}</b><br /><small>{ct.company || ct.email || '—'}</small></td>
                <td className="mono">{ct.phone}</td>
                <td><Chip kind={ct.lifecycle === 'customer' ? 'green' : ct.lifecycle === 'churned' ? 'red' : ct.lifecycle === 'prospect' ? 'blue' : 'amber'}>{ct.lifecycle}</Chip></td>
                <td>{ct.owner || '—'}</td>
                <td>{ct.lifetime_value ? f.money(ct.lifetime_value) : '—'}</td>
                <td>{ct.last_seen_at ? f.ago(ct.last_seen_at) : '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {edit && (
        <Modal title={edit.id ? 'Edit — ' + edit.name : 'New contact'} onClose={() => setEdit(null)}
          foot={<button className="wbtn wbtn-primary" onClick={save}>{edit.id ? 'Save' : 'Create'}</button>}>
          <Field label="Name"><input className="winput" value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></Field>
          <Field label="Phone"><input className="winput mono" value={edit.phone} onChange={(e) => setEdit({ ...edit, phone: e.target.value })} placeholder="+88017…" /></Field>
          <Field label="Email"><input className="winput" value={edit.email || ''} onChange={(e) => setEdit({ ...edit, email: e.target.value })} /></Field>
          <Field label="Company"><input className="winput" value={edit.company || ''} onChange={(e) => setEdit({ ...edit, company: e.target.value })} /></Field>
          <Field label="Lifecycle">
            <select className="winput" value={edit.lifecycle} onChange={(e) => setEdit({ ...edit, lifecycle: e.target.value })}>
              {['lead', 'prospect', 'customer', 'churned'].map((l) => <option key={l}>{l}</option>)}
            </select>
          </Field>
          <Field label="Tags (comma separated)"><input className="winput" value={edit.tags || ''} onChange={(e) => setEdit({ ...edit, tags: e.target.value })} /></Field>
        </Modal>
      )}
    </div>
  );
}

/* ═══════════ Campaigns ═══════════ */

export function Campaigns() {
  const [items, setItems] = useState(null);
  const [detail, setDetail] = useState(null);
  const [create, setCreate] = useState(null);
  const load = useCallback(() => { api('/api/v1/campaigns').then((res) => res.ok && setItems(res.data.items)); }, []);
  useEffect(load, [load]);
  const act = async (id, action) => {
    const res = await api('/api/hub/campaigns/' + id, { method: 'PATCH', body: { action } });
    if (res.ok) { toast('Campaign ' + (action === 'launch' ? 'launched' : action + 'ed')); load(); setDetail(null); } else toast(res.error, 'err');
  };
  return (
    <div>
      <div className="wtoolbar">
        <button className="wbtn wbtn-primary" onClick={() => setCreate({ name: '', type: 'broadcast', audience: '', audience_size: 500 })}>+ New campaign</button>
      </div>
      {!items ? <Spinner /> : (
        <table className="wtable">
          <thead><tr><th>Campaign</th><th>Status</th><th>Sent</th><th>Read</th><th>Replied</th><th>Revenue</th><th></th></tr></thead>
          <tbody>
            {items.map((cp) => (
              <tr key={cp.id} onClick={() => setDetail(cp)} style={{ cursor: 'pointer' }}>
                <td><b>{cp.name}</b><br /><small>{cp.type} · {cp.audience || '—'}</small></td>
                <td>{statusChip(cp.status)}</td>
                <td>{f.int(cp.sent)}</td>
                <td>{f.int(cp.read_count)}</td>
                <td>{f.int(cp.replied)}</td>
                <td><b style={{ color: 'var(--wa-green)' }}>{f.money(cp.revenue)}</b></td>
                <td>
                  {(cp.status === 'draft' || cp.status === 'paused' || cp.status === 'scheduled') && (
                    <button className="wbtn wbtn-sm" onClick={(e) => { e.stopPropagation(); act(cp.id, 'launch'); }}>▶ Launch</button>
                  )}
                  {cp.status === 'running' && (
                    <button className="wbtn wbtn-sm" onClick={(e) => { e.stopPropagation(); act(cp.id, 'pause'); }}>⏸ Pause</button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {detail && (
        <Modal wide title={detail.name} onClose={() => setDetail(null)} foot={
          <button className="wbtn" onClick={() => setDetail(null)}>Close</button>
        }>
          <div className="wchips">{statusChip(detail.status)} <Chip>{detail.type}</Chip> {detail.template_name && <Chip kind="violet">tpl: {detail.template_name}</Chip>}</div>
          <Funnel steps={[
            { label: 'Audience', value: detail.audience_size }, { label: 'Sent', value: detail.sent },
            { label: 'Delivered', value: detail.delivered }, { label: 'Read', value: detail.read_count },
            { label: 'Replied', value: detail.replied }, { label: 'Converted', value: detail.converted },
          ]} />
          <p className="whint">Attributed revenue: <b>{f.money(detail.revenue)}</b></p>
        </Modal>
      )}
      {create && (
        <Modal title="New campaign" onClose={() => setCreate(null)} foot={
          <button className="wbtn wbtn-primary" onClick={async () => {
            const res = await api('/api/hub/campaigns', { method: 'POST', body: create });
            if (res.ok) { toast('Campaign created'); setCreate(null); load(); } else toast(res.error, 'err');
          }}>Create</button>
        }>
          <Field label="Name"><input className="winput" value={create.name} onChange={(e) => setCreate({ ...create, name: e.target.value })} /></Field>
          <Field label="Type">
            <select className="winput" value={create.type} onChange={(e) => setCreate({ ...create, type: e.target.value })}>
              {['broadcast', 'drip', 'sequence'].map((t) => <option key={t}>{t}</option>)}
            </select>
          </Field>
          <Field label="Audience"><input className="winput" value={create.audience} onChange={(e) => setCreate({ ...create, audience: e.target.value })} placeholder="Tag=vip" /></Field>
          <Field label="Audience size"><input className="winput" type="number" value={create.audience_size} onChange={(e) => setCreate({ ...create, audience_size: Number(e.target.value) })} /></Field>
        </Modal>
      )}
    </div>
  );
}

/* ═══════════ Automations & Templates ═══════════ */

export function Automations() {
  const [items, setItems] = useState(null);
  const load = useCallback(() => { api('/api/v1/automations').then((res) => res.ok && setItems(res.data.items)); }, []);
  useEffect(load, [load]);
  const toggle = async (a) => {
    const res = await api('/api/hub/automations/' + a.id, { method: 'PATCH', body: { status: a.status === 'active' ? 'paused' : 'active' } });
    if (res.ok) { toast('Automation ' + (a.status === 'active' ? 'paused' : 'activated')); load(); } else toast(res.error || 'Toggle failed', 'err');
  };
  if (!items) return <Spinner />;
  if (!items.length) return <Empty title="No automation flows yet" hint="Build flows in the WhatsAPI console — workspace flows run on every connected device and appear here the moment they are saved." />;
  return (
    <div className="wautos">
      {items.map((a) => (
        <div key={a.id} className="wauto">
          <div className="wauto-head">
            <b>{a.name}</b>
            <label className="wswitch" title="Toggle">
              <input type="checkbox" checked={a.status === 'active'} onChange={() => toggle(a)} />
              <span />
            </label>
          </div>
          <p>
            {a.scope === 'workspace' || (!a.session_id && a.scope !== 'device')
              ? 'All devices'
              : a.session_label
                ? 'Device ' + String(a.session_label).slice(0, 18)
                : a.session_id
                  ? 'Instance ' + String(a.session_id).replace(/^session_/, '').slice(0, 14)
                  : 'Live flow'}
          </p>
          <div className="wauto-stats">total runs <b>{f.int(a.runs_total)}</b>{a.last_run_at ? <> · last <b>{f.ago(a.last_run_at)}</b></> : ''}</div>
          <code>{(a.triggers && a.triggers.length) ? a.triggers.slice(0, 3).join(' · ') : (a.trigger || 'flow')}</code>
        </div>
      ))}
    </div>
  );
}

export function Templates() {
  const [items, setItems] = useState(null);
  useEffect(() => { api('/api/v1/templates').then((res) => res.ok && setItems(res.data.items)); }, []);
  if (!items) return <Spinner />;
  return (
    <div className="wtpls">
      {items.map((t) => (
        <div key={t.id} className="wtpl">
          <div className="wtpl-head"><code>{t.name}</code>{statusChip(t.status)}</div>
          <div className="wtpl-body">{t.body}</div>
          <div className="wtpl-foot"><span>{f.int(t.usage_count)} uses</span><span>{t.reply_rate}% reply</span><Chip>{t.language}</Chip></div>
        </div>
      ))}
    </div>
  );
}

/* ═══════════ Analytics ═══════════ */

export function Analytics() {
  const [data, setData] = useState(null);
  const [range, setRange] = useState(30);
  useEffect(() => { api('/api/v1/analytics?range=' + range).then((res) => res.ok && setData(res.data)); }, [range]);
  if (!data) return <Spinner />;
  const labels = data.series.map((r) => f.day(r.day));
  return (
    <div>
      <div className="wtoolbar">
        <div className="wseg">
          {[7, 30, 90].map((r) => <button key={r} className={range === r ? 'on' : ''} onClick={() => setRange(r)}>{r}d</button>)}
        </div>
      </div>
      <div className="wkpis">
        <Kpi label="Messages in" value={f.compact(data.series.reduce((a, r) => a + r.in, 0))} delta={data.deltas.messages_in} />
        <Kpi label="Messages out" value={f.compact(data.series.reduce((a, r) => a + r.out, 0))} delta={data.deltas.messages_out} />
        <Kpi label="Replies" value={f.compact(data.series.reduce((a, r) => a + r.replies, 0))} delta={data.deltas.replies} />
        <Kpi label="Delivery rate" value={f.pct(data.delivery?.deliveryRate || 0)} hint={`${f.int(data.delivery?.sent || 0)} sent · ${f.int(data.delivery?.read || 0)} read`} />
      </div>
      <div className="wcards">
        <div className="wcard">
          <h3>Traffic</h3>
          <LineArea series={[
            { data: data.series.map((r) => r.in), color: '#53bdeb' },
            { data: data.series.map((r) => r.out), color: '#00a884' },
          ]} labels={labels} />
        </div>
        <div className="wcard">
          <h3>Revenue</h3>
          <LineArea series={[{ data: data.series.map((r) => r.revenue), color: '#f5b544' }]} labels={labels} money />
        </div>
      </div>
      <div className="wcards">
        <div className="wcard">
          <h3>Message mix</h3>
          {(data.typeSplit || []).length
            ? <Donut items={data.typeSplit.map((x) => ({ label: x.label, value: x.value }))} />
            : <Empty title="No messages yet" hint="The mix fills in as WhatsApp traffic flows." />}
        </div>
        <div className="wcard">
          <h3>Top templates</h3>
          {(data.templates || []).length
            ? <Bars items={data.templates.slice(0, 6).map((t) => ({ label: t.name.split('_')[0], value: t.usage_count }))} />
            : <Empty title="No templates yet" hint="Save reusable replies in the WhatsAPI console." />}
        </div>
      </div>
    </div>
  );
}

/* ═══════════ Settings ═══════════ */

export function SettingsView() {
  const [apiUrl, setApiUrl] = useState(settings.apiUrl);
  const [apiKey, setApiKey] = useState(settings.apiKey);
  const [widget, setWidget] = useState({ enabled: false, number: '', message: 'Hi! I have a question.' });
  const [ping, setPing] = useState(null);
  const [busy, setBusy] = useState(false);

  const test = async () => {
    setBusy(true);
    saveLocalConfig(apiUrl, apiKey);
    const res = await api('/api/v1/me');
    setPing(res.ok ? { ok: true, who: res.data } : { ok: false, error: res.error });
    setBusy(false);
  };
  const save = async () => {
    setBusy(true);
    saveLocalConfig(apiUrl, apiKey);
    const res = await saveWpSettings({ api_url: apiUrl, api_key: apiKey, chat_widget: widget });
    setBusy(false);
    toast(res.ok === false && res.error === 'not_wp' ? 'Saved locally (preview mode)' : 'Settings saved');
  };

  return (
    <div>
      <div className="wcards">
        <div className="wcard">
          <h3>Connection</h3>
          <Field label="WhatsAPI URL" hint="Your self-hosted server, e.g. https://wa.yourdomain.com">
            <input className="winput" value={apiUrl} onChange={(e) => setApiUrl(e.target.value)} placeholder="https://wa.yourdomain.com" />
          </Field>
          <Field label="API key" hint="WhatsAPI console → Settings → API & WordPress plugin → copy your ck_… key">
            <input className="winput mono" value={apiKey} onChange={(e) => setApiKey(e.target.value)} placeholder="ck_…" />
          </Field>
          <div className="wtoolbar">
            <button className="wbtn" onClick={test} disabled={busy}>⚡ Test connection</button>
            <button className="wbtn wbtn-primary" onClick={save} disabled={busy}>Save settings</button>
          </div>
          {ping && (ping.ok ? (
            <p className="wok">✓ Connected as <b>{ping.who?.username}</b> ({ping.who?.role}) — {ping.who?.plan} plan.</p>
          ) : (
            <p className="werr">⚠ {ping.error}</p>
          ))}
        </div>
        <div className="wcard">
          <h3>Storefront chat widget</h3>
          <p className="whint">Floating WhatsApp button — add <code>[whatsapi_chat]</code> to any page or widget.</p>
          <label className="wcheck">
            <input type="checkbox" checked={widget.enabled} onChange={(e) => setWidget({ ...widget, enabled: e.target.checked })} />
            Enable the floating button
          </label>
          <Field label="WhatsApp number (E.164)"><input className="winput mono" value={widget.number} onChange={(e) => setWidget({ ...widget, number: e.target.value })} placeholder="+8801712345678" /></Field>
          <Field label="Pre-filled message"><input className="winput" value={widget.message} onChange={(e) => setWidget({ ...widget, message: e.target.value })} /></Field>
        </div>
      </div>

      <div className="wcard">
        <h3>Event templates</h3>
        <p className="whint">
          Every event this site can fire — WooCommerce orders, form submissions, LearnDash, GiveWP, WordPress core —
          gets its WhatsApp message designed right here in the plugin: template, sending device and delay.
        </p>
        <div className="wtoolbar">
          <a className="wbtn wbtn-primary" href="#events">🔔 Open the Events tab</a>
        </div>
      </div>

      <div className="wcard">
        <h3>Wire an event from code (any plugin/theme)</h3>
        <pre className="wcode">{`<?php
// Fire any event with variables — the template lives in this plugin's Events tab:
WhatsAPI()->client->ingest('woocommerce.order.completed', [
    'to'   => '+8801712345678',
    'name' => 'Jane',
    'vars' => ['name' => 'Jane', 'order' => '1543', 'total' => '$59.00'],
]);

// or send a fully-formed message directly:
WhatsAPI()->client->send_message('+8801712345678', 'Your table is booked for Friday 7pm!');`}</pre>
      </div>
    </div>
  );
}
