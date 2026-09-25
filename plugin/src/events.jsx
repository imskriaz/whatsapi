/* WhatsAPI Connect — Events: per-event WhatsApp message templates.
 *
 * This IS the plugin's own configuration surface: every event the site can
 * fire (WooCommerce, form builders, BuddyPress, LearnDash, GiveWP, WP core)
 * gets one compact rule — the message template, the WhatsApp DEVICE that
 * sends it, an optional delay — designed here in wp-admin and stored on the
 * WhatsAPI server (control.sqlite) through the key-authenticated REST API:
 *
 *   GET    /api/v1/events            catalog + configured rules + devices
 *   PUT    /api/v1/events/:key       save the rule {enabled, body, device, delay}
 *   DELETE /api/v1/events/:key       remove the rule
 *   POST   /api/v1/events/:key/test  render with sample vars + test-send
 *
 * The site only fires events with variables — never composed messages — and
 * sends stay device-level: an offline chosen device queues instead of
 * leaking through another number.
 */

import React, { useEffect, useState, useCallback, useRef } from 'react';
import { api, settings } from './api.js';
import { f, Chip, Modal, toast, Spinner, Empty, Field } from './ui.jsx';

/* Same renderer contract as the server ({{var}} + {{var| prefix}} + cleanup). */
export function renderEventBody(body, vars = {}) {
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

function sampleVars(def) {
  const vars = {};
  (def.variables || []).forEach((v) => { vars[v.name] = v.example; });
  vars.site = vars.site || 'your site';
  return vars;
}

function deviceLabel(devices, id) {
  if (!id) return 'Auto';
  const d = (devices || []).find((x) => x.sessionId === id);
  if (!d) return String(id).replace(/^session_/, '').slice(0, 12);
  return d.label || d.sessionId;
}

/* ═══════════════════════ Event editor modal ═══════════════════════ */

function EventEditor({ ev, devices, onClose, onSaved }) {
  const [enabled, setEnabled] = useState(!!ev.enabled);
  const [body, setBody] = useState(ev.body ?? ev.defaultBody ?? '');
  const [device, setDevice] = useState(ev.device_session_id || '');
  const [delay, setDelay] = useState(Number(ev.delay_seconds || 0));
  const [busy, setBusy] = useState(false);
  const [testTo, setTestTo] = useState('');
  const [testOut, setTestOut] = useState('');
  const taRef = useRef(null);
  const vars = sampleVars(ev);
  const preview = renderEventBody(body, vars);
  const connected = (devices || []).some((d) => d.connected);

  const insertVar = (name) => {
    const ta = taRef.current;
    if (!ta) return;
    const token = `{{${name}}}`;
    /* When the textarea isn't focused its selection is (0,0) — append at the
     * end instead of wedging the token in front of the message. */
    const focused = document.activeElement === ta;
    const start = focused ? (ta.selectionStart ?? ta.value.length) : ta.value.length;
    const end = focused ? (ta.selectionEnd ?? start) : ta.value.length;
    const next = ta.value.slice(0, start) + token + ta.value.slice(end);
    setBody(next);
    requestAnimationFrame(() => {
      ta.focus();
      ta.selectionStart = ta.selectionEnd = start + token.length;
    });
  };

  const save = async () => {
    setBusy(true);
    const res = await api(`/api/v1/events/${encodeURIComponent(ev.key)}`, {
      method: 'PUT',
      body: { enabled, body, device_session_id: device || null, delay_seconds: delay || 0 },
    });
    setBusy(false);
    if (res.ok) {
      toast(enabled ? `"${ev.name}" is live` : 'Template saved (paused)');
      onSaved?.();
      onClose();
    } else toast(res.error || 'Save failed', 'err');
  };

  const remove = async () => {
    if (!window.confirm(`Remove the template for "${ev.name}"? The event stays in the catalog, it just stops sending.`)) return;
    setBusy(true);
    const res = await api(`/api/v1/events/${encodeURIComponent(ev.key)}`, { method: 'DELETE' });
    setBusy(false);
    if (res.ok) { toast('Event template removed'); onSaved?.(); onClose(); }
    else toast(res.error || 'Remove failed', 'err');
  };

  const test = async () => {
    if (!testTo.trim()) { setTestOut('Enter a phone number first.'); return; }
    setTestOut('Sending…');
    const res = await api(`/api/v1/events/${encodeURIComponent(ev.key)}/test`, {
      method: 'POST',
      body: { to: testTo.trim(), body },
    });
    if (res.ok && res.data?.delivered) setTestOut(`Sent ✓ via ${String(res.data.device || '').replace(/^session_/, '').slice(0, 14)}`);
    else setTestOut(res.data?.note || res.error || 'Not delivered');
  };

  return (
    <Modal title={ev.name} onClose={onClose} wide
      foot={<>
        {ev.configured && <button className="wbtn" style={{ marginRight: 'auto' }} onClick={remove} disabled={busy}>Remove</button>}
        <button className="wbtn" onClick={onClose}>Close</button>
        <button className="wbtn wbtn-primary" onClick={save} disabled={busy}>{ev.configured ? 'Save' : 'Create template'}</button>
      </>}>
      <div className="wevt-edit-head">
        <label className="wswitch" title={enabled ? 'Disable this event' : 'Enable — messages start sending'}>
          <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
          <span />
        </label>
        <span className="wevt-state">
          {enabled ? <b className="wok">Enabled</b> : ev.configured ? 'Paused — switch on to activate' : 'Not configured yet'}
          <em>{enabled ? ' messages send when this event fires' : ''}</em>
        </span>
        <Chip>{ev.plugin}</Chip>
      </div>

      <Field label="Message template">
        <textarea ref={taRef} className="winput" rows={4} value={body}
          onChange={(e) => setBody(e.target.value)}
          placeholder="Thanks {{name}}! Order #{{order}} for {{total}} is confirmed." />
      </Field>

      <div className="wevt-vars">
        {(ev.variables || []).map((v) => (
          <button key={v.name} type="button" className="wevt-var" title={`Insert {{${v.name}}} — e.g. ${v.example}`}
            onClick={() => insertVar(v.name)}>{`{{${v.name}}}`}</button>
        ))}
      </div>

      <div className="wevt-preview" aria-live="polite">
        <span className="wevt-preview-label">Preview</span>
        <div className="wbubble wevt-bubble">{preview || <em>— nothing to send yet —</em>}</div>
      </div>

      <div className="wevt-pair">
        <Field label="Sent by device" hint={connected ? 'Auto uses whichever device is connected. Offline chosen devices queue.' : 'No device connected — messages queue until one is.'}>
          <select className="winput" value={device} onChange={(e) => setDevice(e.target.value)}>
            <option value="">Auto — first connected device</option>
            {(devices || []).map((d) => (
              <option key={d.sessionId} value={d.sessionId}>
                {d.label}{d.phone ? ` · ${d.phone}` : ''} {d.connected ? '●' : '○'}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Delay (seconds)" hint="Wait before sending after the event fires.">
          <input className="winput" type="number" min="0" max="86400" value={delay}
            onChange={(e) => setDelay(Math.max(0, Math.min(86400, parseInt(e.target.value, 10) || 0)))} />
        </Field>
      </div>

      <div className="wevt-test">
        <input className="winput mono" placeholder="+1 555 000 0000 — test destination" value={testTo}
          onChange={(e) => setTestTo(e.target.value)} style={{ flex: 1, minWidth: 170 }} />
        <button className="wbtn" onClick={test}>⚡ Test send</button>
        <span className="wevt-test-out">{testOut}</span>
      </div>

      <p className="whint" style={{ marginTop: 10 }}>
        Variables arrive from this site when the event fires. The template and device live on your WhatsAPI server; the message goes out device-level over WhatsApp.
      </p>
    </Modal>
  );
}

/* ═══════════════════════ Events list (the tab) ═══════════════════════ */

export function Events() {
  const [data, setData] = useState(null);
  const [err, setErr] = useState(null);
  const [q, setQ] = useState('');
  const [only, setOnly] = useState('');
  const [edit, setEdit] = useState(null);

  const load = useCallback(() => {
    api('/api/v1/events').then((res) => {
      if (res.ok) { setData(res.data); setErr(null); }
      else setErr(res.error || 'Cannot reach the WhatsAPI server');
    });
  }, []);
  useEffect(load, [load]);

  if (err) return <Empty title="WhatsAPI server unreachable" hint={`${err} — open Settings and check the API URL + key.`} />;
  if (!data) return <Spinner label="Loading events…" />;

  const devices = data.devices || [];
  const ql = q.trim().toLowerCase();
  const groups = [];
  for (const p of data.plugins || []) {
    const events = p.events.filter((e) => {
      if (only === 'on' && !e.enabled) return false;
      if (only === 'set' && !e.configured) return false;
      if (only === 'off' && e.configured) return false;
      if (ql && !`${e.key} ${e.name} ${e.description} ${p.label}`.toLowerCase().includes(ql)) return false;
      return true;
    });
    if (events.length) groups.push({ p, events });
  }

  return (
    <div>
      <div className="wtoolbar" style={{ alignItems: 'center' }}>
        <input className="winput" style={{ flex: 1, minWidth: 200 }} placeholder="Search events — order, form, donation…"
          value={q} onChange={(e) => setQ(e.target.value)} />
        <div className="wseg">
          {[['', 'All'], ['on', 'Firing'], ['set', 'Configured'], ['off', 'Not set']].map(([k, label]) => (
            <button key={k || 'all'} className={only === k ? 'on' : ''} onClick={() => setOnly(k)}>{label}</button>
          ))}
        </div>
        <Chip kind="green">{data.enabled || 0} firing</Chip>
        <Chip>{data.configured || 0} of {data.total || 0} configured</Chip>
      </div>

      <p className="whint" style={{ margin: '0 0 10px' }}>
        One template per event across every major plugin — design the message, pick the WhatsApp device that sends it, set a delay. Nothing sends until you enable it.
      </p>

      {!groups.length ? (
        <Empty title="No events match" hint="Clear the search or filters to see the full catalog." />
      ) : (
        <div className="wevent-groups wevt-groups-rows">
          {groups.map(({ p, events }) => (
            <div key={p.plugin} className="wevent-group">
              <h4>
                {p.label}
                {settings.detected?.[p.plugin] !== undefined && (
                  <span className={`wdetect ${settings.detected[p.plugin] ? 'on' : ''}`}>
                    {settings.detected[p.plugin] ? 'detected' : 'not detected'}
                  </span>
                )}
                <span className="wevt-gmeta">
                  {events.filter((e) => e.enabled).length} on · {events.filter((e) => e.configured).length} set · {events.length}
                </span>
              </h4>
              {events.map((e) => {
                const dot = e.enabled ? 'on' : (e.configured ? 'set' : 'off');
                return (
                  <button key={e.key} type="button" className={`wevt-row${e.enabled ? ' is-on' : ''}`} onClick={() => setEdit(e)}>
                    <span className={`wevt-dot k-${dot}`} title={e.enabled ? 'Enabled' : e.configured ? 'Configured, disabled' : 'Not configured'} />
                    <span className="wevt-main">
                      <span className="wevt-name">{e.name} <small>{e.key}</small></span>
                      <span className="wevt-snippet">{e.configured && e.body ? String(e.body).replace(/\n/g, ' ') : <em>Not configured — click to design the message</em>}</span>
                    </span>
                    <span className="wevt-side">
                      <Chip title={e.device_session_id ? `Sent by ${deviceLabel(devices, e.device_session_id)}` : 'Auto — first connected device'}>◫ {deviceLabel(devices, e.device_session_id)}</Chip>
                      {e.fire_count ? <span className="wevt-fires" title={e.last_fired_at ? `Last fired ${f.ago(e.last_fired_at)}` : ''}>{f.int(e.fire_count)}×</span> : null}
                    </span>
                    <span className="wevt-arrow">›</span>
                  </button>
                );
              })}
            </div>
          ))}
        </div>
      )}

      {edit && <EventEditor ev={edit} devices={devices} onClose={() => setEdit(null)} onSaved={load} />}
    </div>
  );
}
