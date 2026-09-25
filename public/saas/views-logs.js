/* ═══ Views: Logs — every sent message + every system event ═══════════════
   The complete audit surface of the WhatsApp service:
     · Messages   — ALL sent messages, from every surface (console, instance
                    UI, broadcasts, WordPress events, automations), with live
                    WhatsApp delivery receipts.
     · Activity   — who did what in the workspace.
     · API        — every REST request this account made.
     · Webhooks   — outbound webhook deliveries.
     · Automation — rule/flow executions.
   All rows expand for full detail. ═══════════════════════════════════════ */

(function () {
  'use strict';
  const { svgIcon, I, api, toast, viewHead, chip, statusChip } = window.SAAS;
  const F = () => window.SAASCharts.fmt;

  const TABS = [
    { id: 'messages', label: 'Messages' },
    { id: 'activity', label: 'Activity' },
    { id: 'api', label: 'API' },
    { id: 'webhooks', label: 'Webhooks' },
    { id: 'automation', label: 'Automation' },
    { id: 'live', label: 'Live' },
  ];

  const SOURCE_META = {
    console: { label: 'Console' },
    instance: { label: 'Instance UI' },
    inbox: { label: 'Team Inbox' },
    campaign: { label: 'Broadcast' },
    event: { label: 'WordPress' },
    automation: { label: 'Automation' },
  };

  const state = {
    tab: 'messages',
    msg: { q: '', status: '', source: '', session: '', page: 1, items: [], total: 0, statusCounts: {}, sourceCounts: {}, hasMore: true, loading: false },
    offsets: {},
    expanded: new Set(),
    live: { filter: '', count: 0 },
  };

  const esc = window.SAAS.escapeHtml;

  function shortSession(id) {
    return String(id || '').replace(/^session_/, '').slice(0, 12) || '—';
  }

  /* ───────────────────────────── MASTER RENDER ───────────────────────── */

  async function renderLogs(root) {
    // Deep link: #/logs?tab=… opens straight on that tab (e.g. ?tab=live).
    const wantedTab = (location.hash.match(/[?&]tab=(\w+)/) || [])[1];
    if (wantedTab && TABS.some((t) => t.id === wantedTab)) state.tab = wantedTab;
    root.innerHTML = `
      ${viewHead('Logs', 'Every message this service sends and every system event behind it — one complete, honest audit trail.',
        `<button class="btn btn-sm" id="lgRefresh">${svgIcon(I.refresh)} Refresh</button>`)}
      <div class="segmented log-tabs" id="lgTabs">
        ${TABS.map((t) => `<button data-tab="${t.id}" class="${state.tab === t.id ? 'is-on' : ''}">${t.label}</button>`).join('')}
      </div>
      <div id="lgBody"></div>
    `;
    root.querySelector('#lgTabs').addEventListener('click', (ev) => {
      const btn = ev.target.closest('[data-tab]');
      if (!btn) return;
      state.tab = btn.dataset.tab;
      state.expanded.clear();
      root.querySelectorAll('#lgTabs button').forEach((b) => b.classList.toggle('is-on', b === btn));
      paintTab(root);
    });
    root.querySelector('#lgRefresh').addEventListener('click', () => paintTab(root, { fresh: true }));
    paintTab(root);
    /* Gentle live refresh for the messages log while the view is open. */
    const poll = setInterval(() => {
      if (!document.getElementById('lgBody') || window.SAAS.state.currentView !== 'logs') { clearInterval(poll); return; }
      if (state.tab === 'messages') loadMessages(root, { silent: true });
    }, 30000);
  }

  function paintTab(root, { fresh = false } = {}) {
    const body = root.querySelector('#lgBody');
    state.offsets[state.tab] = 0;
    if (state.tab === 'messages') renderMessagesTab(root, body);
    else if (state.tab === 'activity') renderActivityTab(root, body, fresh);
    else if (state.tab === 'api') renderApiTab(root, body, fresh);
    else if (state.tab === 'webhooks') renderWebhooksTab(root, body, fresh);
    else if (state.tab === 'automation') renderAutomationTab(root, body, fresh);
    else if (state.tab === 'live') renderLiveTab(root, body);
  }

  /* ─────────────────────────── MESSAGES (all sent) ───────────────────── */

  function renderMessagesTab(root, body) {
    body.innerHTML = `
      <div class="ob-stats" id="lgStats"><div class="skeleton-row skeleton" style="width:110px"></div><div class="skeleton-row skeleton" style="width:110px"></div><div class="skeleton-row skeleton" style="width:110px"></div></div>
      <div class="log-sources" id="lgSources"></div>
      <div class="toolbar" style="flex-wrap:wrap;gap:8px;">
        <input class="input" id="lgQ" placeholder="Search recipient, message…" value="${esc(state.msg.q)}" style="flex:1;min-width:190px;" />
        <select class="input" id="lgSession" style="width:auto;max-width:220px;" title="Filter by device">
          <option value="">All devices</option>
        </select>
        <span class="list-count" id="lgCount">…</span>
        <button class="btn btn-sm" id="lgExport" title="Export the loaded rows as CSV">${svgIcon(I.download)} CSV</button>
      </div>
      <div id="lgTable"><div class="skeleton-row skeleton"></div><div class="skeleton-row skeleton"></div><div class="skeleton-row skeleton"></div></div>
    `;
    const q = body.querySelector('#lgQ');
    let deb;
    q.addEventListener('input', () => { clearTimeout(deb); deb = setTimeout(() => { state.msg.q = q.value; loadMessages(root); }, 240); });
    body.querySelector('#lgSession').addEventListener('change', (ev) => { state.msg.session = ev.target.value; loadMessages(root); });
    body.querySelector('#lgExport').addEventListener('click', exportMessagesCsv);
    loadDevices(body.querySelector('#lgSession'));
    loadMessages(root);
  }

  async function loadDevices(selectEl) {
    try {
      const res = await api('/api/sessions');
      if (!res.ok || !Array.isArray(res.data)) return;
      for (const s of res.data) {
        if (!s?.sessionId) continue;
        if ([...selectEl.options].some((o) => o.value === s.sessionId)) continue;
        const opt = document.createElement('option');
        opt.value = s.sessionId;
        const label = `${s.phoneNumber || s.name || shortSession(s.sessionId)}${String(s.status || '').toLowerCase() === 'connected' ? '' : ' (offline)'}`;
        opt.textContent = label.length > 30 ? label.slice(0, 29) + '…' : label;
        if (state.msg.session === s.sessionId) opt.selected = true;
        selectEl.appendChild(opt);
      }
    } catch {}
  }

  async function loadMessages(root, { silent = false, append = false } = {}) {
    const box = root.querySelector('#lgTable');
    if (!box || state.msg.loading) return;
    state.msg.loading = true;
    if (!append) {
      state.msg.page = 1;
      state.msg.items = [];
      state.msg.hasMore = true;
      if (!silent) box.innerHTML = '<div class="skeleton-row skeleton"></div><div class="skeleton-row skeleton"></div><div class="skeleton-row skeleton"></div>';
    }
    const params = new URLSearchParams({ direction: 'out', per_page: 40, page: state.msg.page });
    if (state.msg.q) params.set('q', state.msg.q);
    if (state.msg.status) params.set('status', state.msg.status);
    if (state.msg.source) params.set('source', state.msg.source);
    if (state.msg.session) params.set('session_id', state.msg.session);
    const res = await api('/api/hub/messages?' + params);
    state.msg.loading = false;
    if (!res.ok) { box.innerHTML = `<div class="card empty">${svgIcon(I.warn)}<strong>Could not load the message log</strong>${res.error || ''}</div>`; return; }
    const { items, total, statusCounts, sourceCounts } = res.data;
    state.msg.total = total;
    state.msg.items = append ? [...state.msg.items, ...items] : items;
    state.msg.hasMore = state.msg.items.length < total;
    state.msg.statusCounts = statusCounts || {};
    state.msg.sourceCounts = sourceCounts || {};
    paintStats(root);
    paintSources(root);
    const counter = root.querySelector('#lgCount');
    if (counter) counter.textContent = `${F().int(total)} sent`;
    if (!state.msg.items.length) {
      box.innerHTML = `<div class="card empty">${svgIcon(I.log)}<strong>No sent messages yet</strong>Everything the service sends — from the console, any instance UI, broadcasts, the WordPress plugin and automations — lands here with its delivery trail.</div>`;
      return;
    }
    paintMessagesTable(box);
  }

  function paintStats(root) {
    const elx = root.querySelector('#lgStats');
    if (!elx) return;
    const defs = [
      ['', 'Total', state.msg.total],
      ['queued', 'Queued', state.msg.statusCounts.queued || 0],
      ['sending', 'Sending', (state.msg.statusCounts.sending || 0) + (state.msg.statusCounts.scheduled || 0)],
      ['sent', 'Sent', state.msg.statusCounts.sent || 0],
      ['delivered', 'Delivered', state.msg.statusCounts.delivered || 0],
      ['read', 'Read', state.msg.statusCounts.read || 0],
      ['failed', 'Failed', state.msg.statusCounts.failed || 0],
    ];
    elx.innerHTML = defs.map(([key, label, n]) => `
      <button type="button" class="ob-stat${state.msg.status === key ? ' is-on' : ''}" data-st="${key}">
        <span class="ob-dot ${key || 'total'}" style="${!key ? 'background:var(--accent-strong)' : ''}"></span>
        <span class="ob-num">${F().int(n)}</span><span class="ob-cap">${label}</span>
      </button>`).join('');
    elx.querySelectorAll('[data-st]').forEach((b) => b.addEventListener('click', () => {
      state.msg.status = b.dataset.st;
      loadMessages(root);
    }));
  }

  function paintSources(root) {
    const elx = root.querySelector('#lgSources');
    if (!elx) return;
    const defs = [
      ['', 'All surfaces', state.msg.total],
      ...Object.keys(SOURCE_META)
        .filter((k) => state.msg.sourceCounts[k])
        .map((k) => [k, SOURCE_META[k].label, state.msg.sourceCounts[k]]),
    ];
    elx.innerHTML = defs.map(([key, label, n]) => `
      <button type="button" class="log-src${state.msg.source === key ? ' is-on' : ''}" data-src="${key}">
        ${svgIcon(key === 'instance' ? I.phone : key === 'campaign' ? I.campaign : key === 'event' ? I.globe : key === 'automation' ? I.auto : I.bolt)}
        <span>${label}</span><b>${F().int(n)}</b>
      </button>`).join('');
    elx.querySelectorAll('[data-src]').forEach((b) => b.addEventListener('click', () => {
      state.msg.source = b.dataset.src;
      loadMessages(root);
    }));
  }

  function sourceChip(m) {
    const key = m.source || (m.event_key ? 'event' : m.campaign_id ? 'campaign' : 'console');
    const meta = SOURCE_META[key] || { label: key };
    return `<span class="log-src-chip src-${key}">${esc(meta.label)}</span>`;
  }

  function statusBadge(m) {
    const st = String(m.status || 'sent');
    return `<span class="ob-row-status"><span class="ob-dot ${st}"></span>${st.charAt(0).toUpperCase() + st.slice(1)}</span>`;
  }

  function timeline(m) {
    const created = m.created_at ? F().ago(m.created_at) : '';
    const order = ['queued', 'sent', 'delivered', 'read'];
    const st = String(m.status || 'sent');
    const labels = { queued: 'queued', sent: 'sent', delivered: 'delivered', read: 'read' };
    let idx = order.indexOf(st);
    if (st === 'failed' || st === 'sending' || st === 'scheduled') idx = st === 'sending' || st === 'scheduled' ? 1 : 0;
    const steps = order.map((key, i) => {
      const done = i <= idx && st !== 'failed';
      return `${i ? '<span class="tl-sep">›</span>' : ''}<span class="tl-step${done ? ' is-done' : ''}">${labels[key]}</span>`;
    }).join('');
    return `<span class="ob-timeline">${steps}<span style="margin-left:5px">${created}</span></span>`;
  }

  function detailRow(m) {
    const rows = [];
    const meta = (label, value) => value ? `<div class="log-meta-row"><span>${label}</span><b>${value}</b></div>` : '';
    rows.push(meta('Recipient', `${esc(m.contact_name || '')}${m.contact_name ? ' · ' : ''}<span class="mono">${esc(m.to_addr || '—')}</span>`));
    rows.push(meta('Device', m.session_id ? `<span class="mono">${esc(shortSession(m.session_id))}</span>` : null));
    rows.push(meta('WhatsApp message ID', m.message_id ? `<span class="mono">${esc(m.message_id)}</span>` : null));
    if (m.event_key) rows.push(meta('WordPress event', esc(m.event_key)));
    if (m.campaign_id) rows.push(meta('Broadcast', `#${m.campaign_id}`));
    if (m.error) rows.push(`<div class="log-meta-row log-meta-err"><span>Error</span><b>${esc(m.error)}</b></div>`);
    rows.push(meta('Sent', m.created_at ? F().time(m.created_at) + ' · ' + F().ago(m.created_at) : null));
    if (m.delivered_at) rows.push(meta('Delivered', F().ago(m.delivered_at)));
    if (m.read_at) rows.push(meta('Read', F().ago(m.read_at)));
    if (m.updated_at && m.updated_at !== m.created_at) rows.push(meta('Last update', F().ago(m.updated_at)));
    return `<tr class="log-detail${state.expanded.has(m.id) ? '' : ' is-hidden'}" data-detail="${m.id}">
      <td colspan="7">
        <div class="log-detail-body">
          <div class="log-detail-msg">${esc(m.body_preview || '—')}</div>
          <div class="log-meta-grid">${rows.join('')}</div>
          <div class="log-detail-actions">
            ${m.to_addr ? `<button class="btn btn-sm" data-msg-to="${esc(m.to_addr)}">${svgIcon(I.send)} Message again</button>` : ''}
            ${m.message_id ? `<button class="btn btn-sm btn-ghost" data-copy-id="${esc(m.message_id)}">${svgIcon(I.copy)} Copy message ID</button>` : ''}
          </div>
        </div>
      </td>
    </tr>`;
  }

  function paintMessagesTable(box) {
    box.innerHTML = `
      <div class="table-wrap"><table class="tbl tbl-compact">
        <thead><tr><th>Status</th><th>Source</th><th>Recipient</th><th>Message</th><th>Device</th><th>Progress</th><th></th></tr></thead>
        <tbody>${state.msg.items.map((m) => `
          <tr class="row-link${state.expanded.has(m.id) ? ' is-open' : ''}" data-id="${m.id}">
            <td>${statusBadge(m)}</td>
            <td>${sourceChip(m)}</td>
            <td><span class="cell-strong">${esc(m.contact_name || m.to_addr || '—')}</span><div class="cell-soft mono" style="font-size:10.5px">${esc(m.to_addr || '')}</div></td>
            <td class="ob-body">${esc(m.body_preview || '—')}</td>
            <td class="cell-soft mono" style="font-size:10.5px">${esc(shortSession(m.session_id))}</td>
            <td>${timeline(m)}</td>
            <td><span class="log-chev">${svgIcon(I.arrowRight)}</span></td>
          </tr>${detailRow(m)}`).join('')}</tbody>
      </table></div>
      <div id="lgSentinel" class="load-sentinel">${state.msg.hasMore ? '<div class="skeleton-row skeleton"></div>' : `<div class="list-end">${F().int(state.msg.total)} sent messages — end of log</div>`}</div>
    `;
    box.querySelectorAll('tr[data-id]').forEach((tr) => tr.addEventListener('click', () => {
      const id = Number(tr.dataset.id);
      if (state.expanded.has(id)) state.expanded.delete(id); else state.expanded.add(id);
      tr.classList.toggle('is-open', state.expanded.has(id));
      const det = box.querySelector(`[data-detail="${id}"]`);
      if (det) det.classList.toggle('is-hidden', !state.expanded.has(id));
    }));
    box.querySelectorAll('[data-msg-to]').forEach((b) => b.addEventListener('click', (ev) => {
      ev.stopPropagation();
      if (b.dataset.msgTo) SAAS.composeMessageModal({ to: b.dataset.msgTo });
    }));
    box.querySelectorAll('[data-copy-id]').forEach((b) => b.addEventListener('click', (ev) => {
      ev.stopPropagation();
      try { navigator.clipboard.writeText(b.dataset.copyId); toast('Message ID copied'); } catch {}
    }));
    const sentinel = box.querySelector('#lgSentinel');
    if (sentinel && state.msg.hasMore) {
      const io = new IntersectionObserver((entries) => {
        if (!entries.some((e) => e.isIntersecting)) return;
        io.disconnect();
        if (state.msg.loading || !state.msg.hasMore) return;
        state.msg.page += 1;
        loadMessages(document, { append: true });
      }, { rootMargin: '400px 0px' });
      io.observe(sentinel);
    }
  }

  function exportMessagesCsv() {
    if (!state.msg.items.length) { toast('Nothing loaded to export'); return; }
    const header = ['Time', 'Status', 'Source', 'Recipient', 'Name', 'Message', 'Device', 'WhatsApp ID', 'Error'];
    const lines = state.msg.items.map((m) => [
      new Date(m.created_at || 0).toISOString(), m.status || '', m.source || '',
      m.to_addr || '', m.contact_name || '', m.body_preview || '', m.session_id || '', m.message_id || '', m.error || '',
    ]);
    const csv = [header, ...lines].map((r) => r.map((v) => `"${String(v ?? '').replace(/"/g, '""')}"`).join(',')).join('\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
    a.download = `sent-messages-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    toast(`Exported ${state.msg.items.length} rows`);
  }

  /* ───────────────────────────── SHARED LOG TABS ─────────────────────── */
  function logShell(body, { count = '', more = false, loading = false } = {}) {
    return `${body}<div class="log-more">
      ${more || loading
        ? `<button class="btn btn-sm" data-more>${loading ? 'Loading…' : 'Load more'}</button>`
        : `<div class="list-end">End of log</div>`}
    </div>`;
  }

  function fmtTs(ts) {
    const n = Number(ts) || 0;
    if (!n) return '—';
    return `<span title="${esc(new Date(n).toISOString())}">${F().ago(n)}</span>`;
  }

  function preBlock(label, text) {
    if (!text) return '';
    let pretty = String(text);
    try { pretty = JSON.stringify(JSON.parse(pretty), null, 2); } catch {}
    return `<div class="log-pre-wrap"><span class="log-pre-label">${label}</span><pre class="log-pre">${esc(pretty.slice(0, 4000))}</pre></div>`;
  }

  function methodChip(method) {
    const m = String(method || '').toUpperCase();
    const cls = m === 'GET' ? 'get' : m === 'POST' ? 'post' : m === 'PUT' || m === 'PATCH' ? 'put' : 'del';
    return `<span class="log-method ${cls}">${m || '—'}</span>`;
  }

  function codeChip(code) {
    const n = Number(code) || 0;
    const cls = n >= 500 ? 'c5' : n >= 400 ? 'c4' : n >= 200 ? 'c2' : '';
    return `<span class="log-code ${cls}">${n || '—'}</span>`;
  }

  function bindMore(root, loader) {
    root.querySelectorAll('[data-more]').forEach((b) => b.addEventListener('click', () => loader()));
  }

  /* ─────────────────────────────── ACTIVITY ──────────────────────────── */

  async function renderActivityTab(root, body) {
    body.innerHTML = '<div id="lgActList"><div class="skeleton-row skeleton"></div><div class="skeleton-row skeleton"></div></div>';
    await loadActivity(root, body);
  }

  async function loadActivity(root, body, append = false) {
    const list = body.querySelector('#lgActList');
    if (!list) return;
    const limit = 50;
    const offset = append ? (state.offsets.activity || 0) : 0;
    const res = await api(`/api/hub/activity?limit=${limit}&offset=` + offset);
    if (!res.ok) { list.innerHTML = `<div class="card empty">${svgIcon(I.warn)}<strong>Could not load activity</strong>${res.error || ''}</div>`; return; }
    const items = res.data.items || [];
    state.offsets.activity = offset + items.length;
    const prev = append ? (list.querySelectorAll('.feed-item').length) : 0;
    const icons = { campaign: I.campaign, deal: I.check, ticket: I.support, automation: I.auto, warning: I.warn, alert: I.warn, security: I.shield, integration: I.globe, contact: I.contacts, webhook: I.link, message: I.message, template: I.tpl, info: I.info };
    const rows = items.map((a) => `
      <div class="log-act-row" data-act="${a.id}">
        <span class="feed-ico k-${esc(a.kind)}">${svgIcon(icons[a.kind] || I.bolt)}</span>
        <div class="log-act-main">
          <div class="log-act-txt"><span class="actor">${esc(a.actor || 'system')}</span> ${esc(a.action)} <span class="target">${esc(a.target || '')}</span></div>
          <div class="log-act-meta">${fmtTs(a.created_at)}${a.meta && Object.keys(a.meta).length ? ' · <span>details</span>' : ''}</div>
          ${a.meta && Object.keys(a.meta).length ? `<div class="log-act-detail">${esc(JSON.stringify(a.meta, null, 2)).slice(0, 600)}</div>` : ''}
        </div>
      </div>`).join('');
    const more = items.length === limit;
    if (!append && !items.length) {
      list.innerHTML = `<div class="card empty">${svgIcon(I.info)}<strong>No activity yet</strong>Workspace actions — sends, contacts, templates, integrations — are recorded here as they happen.</div>`;
      return;
    }
    if (append) {
      list.querySelector('.log-more')?.remove();
      list.insertAdjacentHTML('beforeend', rows + logShell('', { more }));
    } else {
      list.innerHTML = rows + logShell('', { more });
    }
    list.querySelectorAll('.log-act-row').forEach((r, i) => {
      if (i < prev) return;
      r.addEventListener('click', () => r.classList.toggle('is-open'));
    });
    bindMore(list, () => loadActivity(root, body, true));
  }

  /* ───────────────────────────────── API ─────────────────────────────── */

  async function renderApiTab(root, body) {
    body.innerHTML = `
      <div class="toolbar" style="flex-wrap:wrap;gap:8px;">
        <input class="input" id="lgApiQ" placeholder="Filter by path, method…" style="flex:1;min-width:190px;" />
        <button class="btn btn-sm" id="lgApiCsv">${svgIcon(I.download)} CSV</button>
      </div>
      <div id="lgApiList"><div class="skeleton-row skeleton"></div><div class="skeleton-row skeleton"></div></div>
    `;
    const q = body.querySelector('#lgApiQ');
    let deb;
    q.addEventListener('input', () => { clearTimeout(deb); deb = setTimeout(() => paintApiFilter(body, q.value), 160); });
    body.querySelector('#lgApiCsv').addEventListener('click', exportApiCsv);
    await loadApi(root, body);
  }

  let apiRows = [];

  async function loadApi(root, body, append = false) {
    const list = body.querySelector('#lgApiList');
    if (!list) return;
    const limit = 50;
    const offset = append ? (state.offsets.api || 0) : 0;
    const res = await api(`/api/logs/api?limit=${limit}&offset=` + offset);
    if (!res.ok) { list.innerHTML = `<div class="card empty">${svgIcon(I.warn)}<strong>Could not load API logs</strong>${res.error || ''}</div>`; return; }
    const items = res.data || [];
    apiRows = append ? [...apiRows, ...items] : items;
    state.offsets.api = offset + items.length;
    paintApiList(list, items, append);
    bindMore(list, () => loadApi(root, body, true));
  }

  function apiRowHtml(l) {
    return `<tr class="row-link" data-api="${l.id}">
      <td style="white-space:nowrap">${methodChip(l.method)} ${codeChip(l.status)}</td>
      <td class="mono" style="font-size:11px">${esc(l.path || '')}</td>
      <td class="cell-soft mono" style="font-size:10.5px">${esc(l.session_label || shortSession(l.session_id) || '—')}</td>
      <td class="cell-soft" style="white-space:nowrap">${l.duration_ms != null ? F().int(l.duration_ms) + ' ms' : '—'}</td>
      <td style="white-space:nowrap">${fmtTs(l.ts)}</td>
      <td><span class="log-chev">${svgIcon(I.arrowRight)}</span></td>
    </tr>
    <tr class="log-detail is-hidden" data-api-detail="${l.id}">
      <td colspan="6"><div class="log-detail-body">
        ${preBlock('Request', l.body)}${preBlock('Response', l.response)}
      </div></td>
    </tr>`;
  }

  function paintApiList(list, items, append) {
    const rows = items.map(apiRowHtml).join('');
    const more = items.length === 50;
    if (!append && !items.length) {
      list.innerHTML = `<div class="card empty">${svgIcon(I.bolt)}<strong>No API calls logged yet</strong>Requests made with this account's API key appear here (successful reads are pruned automatically).</div>`;
      return;
    }
    if (append) {
      list.querySelector('.log-more')?.remove();
      list.insertAdjacentHTML('beforeend', rows + logShell('', { more }));
    } else {
      list.innerHTML = `<div class="table-wrap"><table class="tbl tbl-compact"><thead><tr><th>Call</th><th>Path</th><th>Session</th><th>Duration</th><th>When</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>` + logShell('', { more });
    }
    list.querySelectorAll('tr[data-api]').forEach((tr) => tr.addEventListener('click', () => {
      const id = tr.dataset.api;
      tr.classList.toggle('is-open');
      const det = list.querySelector(`[data-api-detail="${id}"]`);
      if (det) det.classList.toggle('is-hidden', !tr.classList.contains('is-open'));
    }));
  }

  function paintApiFilter(body, q) {
    const list = body.querySelector('#lgApiList');
    if (!list || !apiRows.length) return;
    const needle = q.trim().toLowerCase();
    const items = needle ? apiRows.filter((l) => (l.path || '').toLowerCase().includes(needle) || String(l.method || '').toLowerCase().includes(needle) || String(l.status || '').includes(needle)) : apiRows;
    paintApiList(list, items.slice(0, 200), false);
  }

  function exportApiCsv() {
    if (!apiRows.length) { toast('Nothing loaded to export'); return; }
    const header = ['Time', 'Method', 'Path', 'Status', 'ms', 'Session', 'Body', 'Response'];
    const lines = apiRows.map((l) => [new Date(l.ts || 0).toISOString(), l.method || '', l.path || '', l.status || '', l.duration_ms ?? '', l.session_label || '', l.body || '', l.response || '']);
    const csv = [header, ...lines].map((r) => r.map((v) => `"${String(v ?? '').replace(/"/g, '""')}"`).join(',')).join('\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
    a.download = `api-logs-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    toast(`Exported ${apiRows.length} rows`);
  }

  /* ─────────────────────────────── WEBHOOKS ──────────────────────────── */

  async function renderWebhooksTab(root, body) {
    body.innerHTML = '<div id="lgWhList"><div class="skeleton-row skeleton"></div><div class="skeleton-row skeleton"></div></div>';
    await loadWebhooks(root, body);
  }

  async function loadWebhooks(root, body, append = false) {
    const list = body.querySelector('#lgWhList');
    if (!list) return;
    const limit = 50;
    const offset = append ? (state.offsets.webhooks || 0) : 0;
    const res = await api(`/api/logs/webhook?limit=${limit}&offset=` + offset);
    if (!res.ok) { list.innerHTML = `<div class="card empty">${svgIcon(I.warn)}<strong>Could not load webhook logs</strong>${res.error || ''}</div>`; return; }
    const items = res.data || [];
    state.offsets.webhooks = offset + items.length;
    const rows = items.map((l) => `
      <tr class="row-link" data-wh="${l.id}">
        <td>${chip(esc(l.event || 'event'))}</td>
        <td class="mono" style="font-size:11px;max-width:340px;overflow:hidden;text-overflow:ellipsis">${esc(l.url || '')}</td>
        <td>${codeChip(l.status)}</td>
        <td class="cell-soft" style="white-space:nowrap">${l.duration_ms != null ? F().int(l.duration_ms) + ' ms' : '—'}</td>
        <td class="cell-soft mono" style="font-size:10.5px">${esc(shortSession(l.session_id))}</td>
        <td style="white-space:nowrap">${fmtTs(l.ts)}</td>
        <td><span class="log-chev">${svgIcon(I.arrowRight)}</span></td>
      </tr>
      <tr class="log-detail is-hidden" data-wh-detail="${l.id}">
        <td colspan="7"><div class="log-detail-body">${preBlock('Payload', l.payload)}${preBlock('Response', l.response)}</div></td>
      </tr>`).join('');
    const more = items.length === limit;
    if (!append && !items.length) {
      list.innerHTML = `<div class="card empty">${svgIcon(I.link)}<strong>No webhook deliveries yet</strong>Every webhook this service fires — with its HTTP status, payload and response — is logged here.</div>`;
      return;
    }
    if (append) {
      list.querySelector('.log-more')?.remove();
      list.insertAdjacentHTML('beforeend', rows + logShell('', { more }));
    } else {
      list.innerHTML = `<div class="table-wrap"><table class="tbl tbl-compact"><thead><tr><th>Event</th><th>URL</th><th>Status</th><th>Duration</th><th>Session</th><th>When</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>` + logShell('', { more });
    }
    list.querySelectorAll('tr[data-wh]').forEach((tr) => tr.addEventListener('click', () => {
      const id = tr.dataset.wh;
      tr.classList.toggle('is-open');
      const det = list.querySelector(`[data-wh-detail="${id}"]`);
      if (det) det.classList.toggle('is-hidden', !tr.classList.contains('is-open'));
    }));
    bindMore(list, () => loadWebhooks(root, body, true));
  }

  /* ────────────────────────────── AUTOMATION ─────────────────────────── */

  async function renderAutomationTab(root, body) {
    body.innerHTML = '<div id="lgAuList"><div class="skeleton-row skeleton"></div><div class="skeleton-row skeleton"></div></div>';
    await loadAutomation(root, body);
  }

  async function loadAutomation(root, body, append = false) {
    const list = body.querySelector('#lgAuList');
    if (!list) return;
    const limit = 50;
    const offset = append ? (state.offsets.automation || 0) : 0;
    const res = await api(`/api/logs/automation?limit=${limit}&offset=` + offset);
    if (!res.ok) { list.innerHTML = `<div class="card empty">${svgIcon(I.warn)}<strong>Could not load automation logs</strong>${res.error || ''}</div>`; return; }
    const items = res.data || [];
    state.offsets.automation = offset + items.length;
    const rows = items.map((l) => `
      <tr class="row-link" data-au="${l.id}-${l.log_type}">
        <td>${chip(l.log_type === 'flow' ? 'Flow' : 'Rule', l.log_type === 'flow' ? 'blue' : '')}</td>
        <td><span class="cell-strong">${esc(l.rule_name || '—')}</span>${l.trigger_type ? `<div class="cell-soft" style="font-size:10.5px">${esc(l.trigger_type)}</div>` : ''}</td>
        <td class="mono cell-soft" style="font-size:10.5px">${esc(String(l.chat_id || '').split('@')[0] || '—')}</td>
        <td>${l.matched ? chip('Matched', 'green') : chip('No match', 'amber')}</td>
        <td class="cell-soft" style="font-size:11px">${esc(String(l.action_result || l.summary || l.status || '—').slice(0, 60))}</td>
        <td style="white-space:nowrap">${fmtTs(l.ts)}</td>
        <td><span class="log-chev">${svgIcon(I.arrowRight)}</span></td>
      </tr>
      <tr class="log-detail is-hidden" data-au-detail="${l.id}-${l.log_type}">
        <td colspan="7"><div class="log-detail-body">
          <div class="log-meta-grid">
            <div class="log-meta-row"><span>Rule</span><b>${esc(l.rule_name || '—')}</b></div>
            <div class="log-meta-row"><span>Session</span><b class="mono">${esc(shortSession(l.session_id))}</b></div>
            <div class="log-meta-row"><span>Chat</span><b class="mono">${esc(l.chat_id || '—')}</b></div>
            ${l.sender ? `<div class="log-meta-row"><span>Sender</span><b class="mono">${esc(l.sender)}</b></div>` : ''}
            <div class="log-meta-row"><span>Trigger</span><b>${esc(l.trigger_type || '—')}</b></div>
            <div class="log-meta-row"><span>Status</span><b>${esc(l.status || (l.matched ? 'matched' : 'no match'))}</b></div>
          </div>
          ${preBlock('Action result', l.action_result || l.summary)}
        </div></td>
      </tr>`).join('');
    const more = items.length === limit;
    if (!append && !items.length) {
      list.innerHTML = `<div class="card empty">${svgIcon(I.auto)}<strong>No automation runs yet</strong>Rule and flow executions — what triggered, what matched, what ran — appear here.</div>`;
      return;
    }
    if (append) {
      list.querySelector('.log-more')?.remove();
      list.insertAdjacentHTML('beforeend', rows + logShell('', { more }));
    } else {
      list.innerHTML = `<div class="table-wrap"><table class="tbl tbl-compact"><thead><tr><th>Type</th><th>Rule / flow</th><th>Chat</th><th>Match</th><th>Result</th><th>When</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>` + logShell('', { more });
    }
    list.querySelectorAll('tr[data-au]').forEach((tr) => tr.addEventListener('click', () => {
      const id = tr.dataset.au;
      tr.classList.toggle('is-open');
      const det = list.querySelector(`[data-au-detail="${id}"]`);
      if (det) det.classList.toggle('is-hidden', !tr.classList.contains('is-open'));
    }));
    bindMore(list, () => loadAutomation(root, body, true));
  }

  /* ───────────────────────── LIVE (real-time event stream) ──────────────
     The instance UI's Live Events panel, moved to the console: a socket.io
     stream of every WhatsApp event on the connected instances. Events keep
     flowing while the tab is open; leaving the view disconnects the socket. */

  const LIVE_MAX_ROWS = 250;

  function liveEventSummary(event, data) {
    let sid = data?.sessionId || '';
    if (sid) sid = String(sid).replace(/^session_/, '').slice(0, 14);
    let text = '';
    try { text = data != null ? JSON.stringify(data) : ''; } catch { text = String(data); }
    if (data && typeof data === 'object' && typeof data.preview === 'string') text = data.preview;
    text = String(text).replace(/\s+/g, ' ').slice(0, 140);
    return [sid, text].filter(Boolean).join(' — ');
  }

  function renderLiveTab(root, body) {
    body.innerHTML = `
      <div class="toolbar" style="flex-wrap:wrap;gap:8px;">
        <select class="input" id="lvFilter" style="width:auto;max-width:180px;">
          <option value="">All events</option>
          <option value="message">Messages</option>
          <option value="connection">Connection</option>
          <option value="presence">Presence</option>
          <option value="chat">Chats</option>
          <option value="contact">Contacts</option>
          <option value="group">Groups</option>
        </select>
        <span class="chip" id="lvStatus" style="align-items:center;gap:7px;"><span class="lv-dot" id="lvDot"></span><span id="lvState">connecting…</span></span>
        <span class="list-count" id="lvCount">0 events</span>
        <button class="btn btn-sm" id="lvClear" title="Clear the stream">${svgIcon(I.x)} Clear</button>
      </div>
      <div class="live-stream" id="lvList">
        <div class="card empty" style="border:0">${svgIcon(I.bolt)}<strong>Waiting for live events…</strong><small>Every WhatsApp event on your connected instances streams here in real time — click a row for the full payload.</small></div>
      </div>
    `;
    const list = body.querySelector('#lvList');
    const countEl = body.querySelector('#lvCount');
    const stateEl = body.querySelector('#lvState');
    const dotEl = body.querySelector('#lvDot');

    const paintStatus = (on) => {
      stateEl.textContent = on ? 'live' : 'reconnecting…';
      if (dotEl) dotEl.classList.toggle('is-on', !!on);
    };

    function appendRow(ts, event, data) {
      const filter = state.live.filter;
      if (filter && !String(event).includes(filter)) return;
      const emptyCard = list.querySelector('.card.empty');
      if (emptyCard) emptyCard.remove();
      const row = document.createElement('button');
      row.type = 'button';
      row.className = 'live-row';
      row.dataset.ts = String(ts);
      const d = new Date(ts);
      row.innerHTML = `<span class="lv-time">${d.toTimeString().slice(0, 8)}</span>` +
        `<span class="lv-name">${esc(event)}</span>` +
        `<span class="lv-sum">${esc(liveEventSummary(event, data))}</span>`;
      row.addEventListener('click', () => {
        let pretty = '(no data)';
        try { pretty = data != null ? JSON.stringify(data, null, 2) : pretty; } catch { pretty = String(data); }
        window.SAAS.modal({
          title: `${esc(event)} — ${d.toLocaleTimeString()}`,
          body: `<pre class="code-block" style="max-height:60vh;overflow:auto">${esc(pretty)}</pre>`,
          lg: true,
        });
      });
      list.insertBefore(row, list.firstChild);
      while (list.children.length > LIVE_MAX_ROWS) list.removeChild(list.lastChild);
      state.live.count += 1;
      countEl.textContent = `${state.live.count} event${state.live.count === 1 ? '' : 's'}`;
    }

    body.querySelector('#lvFilter').addEventListener('change', (ev) => {
      state.live.filter = ev.target.value;
      // Re-apply the filter to the rows already on screen.
      list.querySelectorAll('.live-row').forEach((r) => {
        const name = r.querySelector('.lv-name')?.textContent || '';
        r.style.display = (!state.live.filter || name.includes(state.live.filter)) ? '' : 'none';
      });
    });
    body.querySelector('#lvClear').addEventListener('click', () => {
      list.innerHTML = '<div class="card empty" style="border:0">' + `${svgIcon(I.bolt)}<strong>Stream cleared</strong><small>New events appear here as they happen.</small></div>`;
      state.live.count = 0;
      countEl.textContent = '0 events';
    });

    // Socket wiring — one connection per open Live tab.
    const transports = Array.isArray(window.WHATSAPI_SOCKET_TRANSPORTS) && window.WHATSAPI_SOCKET_TRANSPORTS.length
      ? window.WHATSAPI_SOCKET_TRANSPORTS
      : ['websocket'];
    const sock = io(window.location.origin, {
      auth: { loginToken: window.SAAS.state.user?.loginToken || '' },
      transports,
      upgrade: transports.includes('polling'),
      rememberUpgrade: true,
    });
    const origOnevent = sock.onevent ? sock.onevent.bind(sock) : null;
    if (origOnevent) {
      sock.onevent = function (packet) {
        origOnevent(packet);
        const [event, ...args] = packet.data || [];
        if (!event || event === 'connect' || event === 'disconnect') return;
        appendRow(Date.now(), event, args[0]);
      };
    }
    sock.on('connect', async () => {
      paintStatus(true);
      try {
        const res = await api('/api/sessions');
        const items = res.ok && Array.isArray(res.data) ? res.data : [];
        items.forEach((s) => { if (s?.sessionId) sock.emit('subscribe', s.sessionId); });
      } catch {}
    });
    sock.on('disconnect', () => paintStatus(false));
    paintStatus(false);

    // Leaving the Logs view (or this tab) tears the socket down.
    const watch = setInterval(() => {
      if (window.SAAS.state.currentView !== 'logs' || !document.getElementById('lvList')) {
        clearInterval(watch);
        try { sock.disconnect(); } catch {}
      }
    }, 1200);
  }

  window.SAAS.registerView('logs', { label: 'Logs', render: renderLogs });
})();
