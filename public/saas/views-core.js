/* ═══ Views: Dashboard (WhatsApp service home) + Analytics ═══════════════ */

(function () {
  'use strict';
  const { el, svgIcon, I, api, toast, kpiCard, paintSparks, viewHead, chip, statusChip, lifecycleChip } = window.SAAS;
  const F = () => window.SAASCharts.fmt;

  /* ─────────────────────────── DASHBOARD ─────────────────────────── */

  const INST_TONE = ['a', 'b', 'c', 'd', 'e', 'f'];

async function renderOverview(root) {
      root.innerHTML = `<div class="loading-inline">${svgIcon(I.refresh)}<span>Loading your service…</span></div>`;
      const [ov, msg] = await Promise.all([
        api('/api/hub/overview?range=30'),
        api('/api/hub/messages/feed?limit=8'),
      ]);
      if (!ov.ok) { root.innerHTML = `<div class="card empty">${svgIcon(I.warn)}<strong>Dashboard unavailable</strong>${ov.error || ''}</div>`; return; }
      const d = ov.data;
      const role = SAAS.effectiveRole();
      const rank = SAAS.rank(role);

      const series = d.analytics.series;
      const labels = series.map((r) => F().day(r.day));

      const c = d.counters || {};
      const onboardSteps = [
        { label: 'Link a WhatsApp instance', done: (c.instances || 0) > 0, hint: 'Pair by QR or pair code', run: () => { if (SAAS.openPairing) SAAS.openPairing(); else SAAS.openInstance(null, { pair: true }); } },
        { label: 'Save a contact', done: (c.contacts || 0) > 0, hint: 'Your audience book', run: () => SAAS.navigate('contacts') },
        { label: 'Save a message template', done: (c.templates || 0) > 0, hint: 'Reusable replies', run: () => SAAS.navigate('templates') },
        ...(rank >= 2 ? [
          { label: 'Activate an automation', done: (c.automations || 0) > 0, hint: 'Flows that reply for you', run: () => SAAS.navigate('automations') },
          { label: 'Invite a teammate', done: (c.team || 0) > 1, hint: 'Roles & permissions', run: () => SAAS.navigate('settings') },
        ] : []),
      ];
      const onboardDone = onboardSteps.filter((s) => s.done).length;
      const onboardDismissed = !!window.SAAS?.store?.get?.('saas_onboarding_dismissed');
      const showOnboard = !onboardDismissed && onboardDone < onboardSteps.length;

      /* KPI row — WhatsApp service health, same for every role */
      const kpis = (d.kpisWa || d.kpis || []).map((k) => {
        if (k.format === 'ratio') {
          const hinted = { ...k, hint: !k.total ? 'Connect your first WhatsApp number' : k.hint };
          const ratioStr = k.total ? `${F().int(k.value)}<small class="kpi-of"> of ${F().int(k.total)}</small>` : `${F().int(k.value)}`;
          return kpiCard(hinted, ratioStr);
        }
        if (k.format === 'pct') return kpiCard(k, `${k.value}%`);
        return kpiCard(k);
      });

      /* Instances (devices) health */
      const inst = d.instances || [];
      const instStatusMeta = {
        connected: { label: 'Connected', cls: 'green' },
        connecting: { label: 'Linking…', cls: 'amber' },
        qr_ready: { label: 'Scan QR', cls: 'amber' },
        logged_out: { label: 'Logged out', cls: 'red' },
        conflict: { label: 'Conflict', cls: 'red' },
        hibernated: { label: 'Hibernated', cls: '' },
        offline: { label: 'Offline', cls: '' },
      };
      const instRows = inst.slice(0, 4).map((s, i) => {
        const meta = instStatusMeta[s.status] || instStatusMeta.offline;
        return `<button class="inst-row" data-inst-go="${encodeURIComponent(s.id)}">
          <span class="inst-av t-${INST_TONE[i % INST_TONE.length]}">${escHtml(String(s.name || '?').charAt(0).toUpperCase())}</span>
          <span class="inst-main"><b>${escHtml(s.name || 'Instance')}</b><small>${escHtml(s.phone || s.id)}</small></span>
          ${chip(meta.label, meta.cls)}
          <span class="inst-open">Inbox →</span>
        </button>`;
      }).join('');

      root.innerHTML = `
        ${viewHead(
          'Dashboard',
          rank >= 2
            ? 'Health of your WhatsApp service — instances, message flow and delivery.'
            : 'Your WhatsApp numbers, messages and audience — at a glance.',
          `<div class="segmented" data-range>
              <button data-r="7">7d</button><button data-r="30" class="is-on">30d</button><button data-r="90">90d</button>
            </div>`
        )}
        ${SAAS.state.viewAs ? `<div class="role-banner">${svgIcon(I.eye)} Viewing the console as <b>&nbsp;${role}&nbsp;</b> — nav and KPIs are filtered to that role's experience. <button class="btn btn-sm btn-ghost" id="exitViewAs" style="margin-left:auto">Exit</button></div>` : ''}
        <div class="ov-compact">
          <div class="grid grid-kpi ov-kpis">${kpis.join('')}</div>
          ${showOnboard ? `
          <div class="onboard-strip" role="group" aria-label="Finish setting up">
            <span class="ob-strip-label">${svgIcon(I.bolt)} <b>Finish setting up</b> ${onboardDone}/${onboardSteps.length}</span>
            <span class="ob-strip-track"><span style="width:${Math.round((onboardDone / onboardSteps.length) * 100)}%"></span></span>
            <div class="ob-strip-steps">
              ${onboardSteps.map((s, i) => `<button class="ob-strip-step ${s.done ? 'is-done' : ''}" data-ob="${i}" title="${s.done ? 'Done' : s.hint}">${s.done ? svgIcon(I.check) : svgIcon(I.plus)}<span>${s.label}</span></button>`).join('')}
            </div>
            <button class="icon-btn" id="onboardDismiss" title="Dismiss setup guide" aria-label="Dismiss setup guide">${svgIcon(I.x)}</button>
          </div>` : ''}
          <div class="grid grid-8-4 ov-charts">
            <div class="card">
              <div class="card-title">Message volume <span class="right">${chip('30 days', 'blue')}</span></div>
              <div id="ovMainChart" class="ov-chart"></div>
            </div>
            <div class="card">
              <div class="card-title">Delivery funnel</div>
              <div id="ovFunnel" class="ov-chart ov-funnel"></div>
            </div>
          </div>
          <div class="grid grid-3 ov-bottom">
            <div class="card">
              <div class="card-title">Instances <a class="card-more" href="#/instances">Manage →</a></div>
              ${inst.length ? `<div class="inst-list">${instRows}</div>` : `
              <div class="inst-empty">
                ${svgIcon(I.phone)}
                <b>No instances yet</b>
                <small>Pair your first WhatsApp number to start messaging.</small>
                <button class="btn btn-primary btn-sm" id="ovPair">${svgIcon(I.plus)} Connect instance</button>
              </div>`}
            </div>
            <div class="card">
              <div class="card-title">Recent messages <a class="card-more" href="#/inbox" title="Unified team inbox">Inbox →</a></div>
              <div id="ovMsgs" class="ov-msgs"></div>
            </div>
            <div class="card">
              <div class="card-title">Latest activity <a class="card-more" href="#/logs" title="Full audit trail">Logs →</a></div>
              <div class="feed ov-feed" id="ovFeed"></div>
            </div>
          </div>
        </div>
      `;

      /* charts — compact heights so the page fits one screen */
      window.SAASCharts.lineArea(root.querySelector('#ovMainChart'), [
        { name: 'Incoming', data: series.map((r) => r.in), labels, color: '#53bdeb' },
        { name: 'Outgoing', data: series.map((r) => r.out), labels, color: '#00a884' },
      ], { valueFormat: F().compact, height: 168 });
      window.SAASCharts.funnel(root.querySelector('#ovFunnel'), [
        { label: 'Sent', value: d.delivery?.sent || 0 },
        { label: 'Acknowledged', value: d.delivery?.acked || 0 },
        { label: 'Delivered', value: d.delivery?.delivered || 0 },
        { label: 'Read', value: d.delivery?.read || 0 },
      ], { emptyMsg: 'Nothing sent yet — delivery stats appear after your first real message.' });
      const funnelBox = root.querySelector('#ovFunnel');
      if (funnelBox && !funnelBox.querySelector('.funnel')) {
        funnelBox.innerHTML = `<div class="ov-funnel-empty">Nothing sent yet — delivery stats appear after your first real message.</div>`;
      }
      const replyRateNote = root.querySelector('#ovFunnel')?.closest('.card');
      if (replyRateNote) {
        const total = series.reduce((a, r) => a + r.replies, 0);
        replyRateNote.insertAdjacentHTML('beforeend', `<div class="funnel-note">${F().compact(total)} replies landed in 30 days across all chats</div>`);
      }

      /* feed */
      const feed = root.querySelector('#ovFeed');
      const icons = { campaign: I.campaign, deal: I.check, ticket: I.support, automation: I.auto, warning: I.warn, alert: I.warn, security: I.check, integration: I.globe, contact: I.contacts, webhook: I.link, message: I.message, template: I.tpl };
      d.activity.slice(0, 6).forEach((a) => {
        feed.appendChild(el('div', 'feed-item',
          `<span class="feed-ico k-${a.kind}">${svgIcon(icons[a.kind] || I.bolt)}</span>
             <div><div class="feed-txt"><span class="actor">${a.actor || 'system'}</span> ${a.action} <span class="target">${a.target || ''}</span></div>
             <div class="feed-time">${F().ago(a.created_at)}</div></div>`));
      });
      if (!d.activity.length) feed.innerHTML = `<div class="empty" style="padding:14px">No activity yet</div>`;

      /* recent messages — real cross-instance traffic */
      const msgs = root.querySelector('#ovMsgs');
      if (msg.ok) {
        const sessionNames = new Map((d.instances || []).map((s) => [s.id, s.name || s.id]));
        msg.data.items.forEach((m) => {
          const ackStatus = m.direction === 'out'
            ? (m.ack >= 4 ? 'read' : m.ack === 3 ? 'delivered' : m.ack === 2 ? 'sent' : 'pending')
            : 'received';
          const row = el('div', 'msg-row',
            `<span class="msg-dir ${m.direction}">${svgIcon(m.direction === 'out' ? I.send : I.inbox)}</span>
             <div class="msg-main"><div class="msg-preview">${escHtml(m.contact_name || m.chat_id || '—')} · ${escHtml(String(m.body_preview || '').slice(0, 46))}</div>
             <div class="msg-meta"><span>${escHtml(sessionNames.get(m.session_id) || 'Instance')}</span> ${statusChip(ackStatus)} <span>${F().ago(m.timestamp)}</span></div></div>`);
          msgs.appendChild(row);
        });
        if (!msg.data.items.length) msgs.innerHTML = `<div class="empty" style="padding:14px">No messages yet — they land here as real conversations happen.</div>`;
      }

      /* interactions */
      root.querySelector('#onboardDismiss')?.addEventListener('click', () => {
        try { window.SAAS.store.set('saas_onboarding_dismissed', 1); } catch {}
        root.querySelector('.onboard-strip')?.remove();
      });
      root.querySelectorAll('[data-ob]').forEach((b) => b.addEventListener('click', () => {
        onboardSteps[Number(b.dataset.ob)]?.run();
      }));
      root.querySelectorAll('[data-range] button').forEach((b) => b.addEventListener('click', async () => {
        root.querySelectorAll('[data-range] button').forEach((x) => x.classList.toggle('is-on', x === b));
        refresh();
      }));
      root.querySelectorAll('[data-inst-go]').forEach((b) => b.addEventListener('click', () => {
        SAAS.openInstance(decodeURIComponent(b.dataset.instGo));
      }));
      root.querySelector('#ovPair')?.addEventListener('click', () => { if (SAAS.openPairing) SAAS.openPairing(); else SAAS.openInstance(null, { pair: true }); });
      root.querySelector('#exitViewAs')?.addEventListener('click', () => {
        SAAS.state.viewAs = null; SAAS.paintUser(); SAAS.buildSidebar(); SAAS.navigate('overview');
      });
      paintSparks(root);

      async function refresh() { await renderOverview(root); }
    }


  const escHtml = window.SAAS.escapeHtml;

  /* ─────────────────────────── ANALYTICS ────────────────────────── */

  async function renderAnalytics(root) {
    root.innerHTML = `<div class="loading-inline">${svgIcon(I.refresh)}<span>Crunching numbers…</span></div>`;
    const res = await api('/api/hub/analytics?range=30');
    if (!res.ok) { root.innerHTML = `<div class="card empty">${svgIcon(I.warn)}<strong>Analytics unavailable</strong>${res.error || ''}</div>`; return; }
    const d = res.data;
    const labels = d.series.map((r) => F().day(r.day));
    const range = { current: 30 };
    const ovRes = await api('/api/hub/overview?range=30');
    const delivery = ovRes.ok ? (ovRes.data.delivery || {}) : {};
    const pctStr = (v) => `${v}%`;

    root.innerHTML = `
      ${viewHead('Analytics', 'Message performance — volume, delivery, replies and when your audience is online.',
        `<div class="segmented" data-range>
            <button data-r="7">7d</button><button data-r="30" class="is-on">30d</button><button data-r="90">90d</button>
          </div>`)}
      <div class="grid grid-kpi" style="margin-bottom:14px">
        ${kpiCard({ label: 'Messages in', value: d.series.reduce((a, r) => a + r.in, 0), delta: d.deltas.messages_in, spark: d.series.slice(-14).map((r) => r.in), hint: 'All devices' })}
        ${kpiCard({ label: 'Messages out', value: d.series.reduce((a, r) => a + r.out, 0), delta: d.deltas.messages_out, spark: d.series.slice(-14).map((r) => r.out), hint: 'All devices' })}
        ${kpiCard({ label: 'Delivery rate', value: delivery.deliveryRate, format: 'int', hint: `${F().int(delivery.delivered || 0)} of ${F().int(delivery.sent || 0)} sent` }, pctStr(delivery.deliveryRate ?? 0))}
        ${kpiCard({ label: 'Read rate', value: delivery.readRate, format: 'int', hint: `${F().int(delivery.read || 0)} read receipts` }, pctStr(delivery.readRate ?? 0))}
      </div>
      <div class="grid grid-2" style="margin-bottom:14px">
        <div class="card"><div class="card-title">Traffic — in vs out</div><div id="anTraffic"></div></div>
        <div class="card"><div class="card-title">Replies <span class="right">${chip('conversations answered', 'blue')}</span></div><div id="anReplies"></div></div>
      </div>
      <div class="grid grid-3" style="margin-bottom:14px">
        <div class="card"><div class="card-title">Message types <span class="right">${chip('30d', 'blue')}</span></div><div id="anChannels"></div></div>
        <div class="card"><div class="card-title">Broadcast funnel</div><div id="anFunnel"></div></div>
        <div class="card"><div class="card-title">Template performance</div><div id="anTpl"></div></div>
      </div>
      <div class="grid grid-8-4">
        <div class="card"><div class="card-title">Busiest hours <span class="right">${chip('14d', 'blue')}</span></div><div id="anHeat"></div></div>
        <div class="card"><div class="card-title">Messages by weekday <span class="right">${chip('14d', 'blue')}</span></div><div id="anDow"></div></div>
      </div>
    `;

    paint();
    function paint() {
      const C = window.SAASCharts;
      C.lineArea(root.querySelector('#anTraffic'), [
        { name: 'In', data: d.series.map((r) => r.in), labels, color: '#53bdeb' },
        { name: 'Out', data: d.series.map((r) => r.out), labels, color: '#00a884' },
      ], { valueFormat: F().compact });
      C.lineArea(root.querySelector('#anReplies'), [
        { name: 'Replies', data: d.series.map((r) => r.replies), labels, color: '#f5b544' },
      ], { valueFormat: F().compact });
      C.donut(root.querySelector('#anChannels'), (d.typeSplit || []).map((c) => ({ label: c.label, value: c.value })));
      C.funnel(root.querySelector('#anFunnel'), [
        { label: 'Audience', value: d.funnel.audience }, { label: 'Sent', value: d.funnel.sent },
        { label: 'Delivered', value: d.funnel.delivered }, { label: 'Read', value: d.funnel.read_count },
        { label: 'Replied', value: d.funnel.replied },
      ]);
      C.heatmap(root.querySelector('#anHeat'), d.hourly);
      const dowNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
      C.bars(root.querySelector('#anDow'), d.dow.map((r) => ({ label: dowNames[r.dow] || String(r.dow), value: r.total })), { valueFormat: F().compact });
      root.querySelector('#anTpl').innerHTML = d.templates.length
        ? `<table class="mini-table">${d.templates.map((t) => `<tr><td><b>${escHtml(t.name)}</b><br><span class="cell-soft">${escHtml(t.category)}</span></td>
          <td style="text-align:right">${F().int(t.usage_count)} uses<br><span class="cell-soft">${t.reply_rate}% reply</span></td></tr>`).join('')}</table>`
        : `<div class="chart-empty">No template activity yet — usage and reply rates appear as templates get used.</div>`;
    }

    root.querySelectorAll('[data-range] button').forEach((b) => b.addEventListener('click', async () => {
      root.querySelectorAll('[data-range] button').forEach((x) => x.classList.toggle('is-on', x === b));
      range.current = Number(b.dataset.r);
      const r = await api(`/api/hub/analytics?range=${range.current}`);
      if (r.ok) { d.series = r.data.series; d.deltas = r.data.deltas; d.funnel = r.data.funnel; d.hourly = r.data.hourly; d.dow = r.data.dow; d.typeSplit = r.data.typeSplit; paint(); paintSparks(root); }
    }));
    paintSparks(root);
  }

  window.SAAS.registerView('overview', { label: 'Dashboard', render: renderOverview, refresh: (root) => renderOverview(root || document.getElementById('content')) });
  window.SAAS.registerView('analytics', { label: 'Analytics', minRank: 2, render: renderAnalytics });
})();
