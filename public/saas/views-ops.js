/* ═══ Views: Messages · Support · Automations · Templates · WhatsApp Inbox ═ */

(function () {
  'use strict';
  const { el, svgIcon, I, api, toast, modal, closeModal, confirmBox, viewHead, chip, statusChip, priorityChip } = window.SAAS;
  const F = () => window.SAASCharts.fmt;

  const escHtml = window.SAAS.escapeHtml;

  /* ═══════════ MESSAGES (WhatsApp outbox — the channel IS the device) ═══════════ */

  function composeMessageModal(preset = {}, onDone) {
    const form = el('form', '');
    form.innerHTML = `
      <div class="field-row">
        <label class="field"><span>To (phone) *</span><input name="to" required class="mono" value="${preset.to || ''}" placeholder="+88017…"></label>
        <label class="field"><span>Sent by device</span><select name="device">
          <option value="">Auto — first connected device</option>
        </select></label>
      </div>
      ${preset.name ? `<p class="field-hint">To ${preset.name}</p>` : ''}
      <div class="field"><span>Message *</span><textarea name="body" required placeholder="Hi {{1}}, your order {{2}} has shipped…">${preset.body || ''}</textarea></div>
      <p class="field-hint">WhatsApp only. If the chosen device is offline the message queues and delivers when it connects; Auto uses whichever instance is live.</p>`;
    /* Device picker = your WhatsApp instances (the channel shows devices). */
    (async () => {
      const sel = form.querySelector('select[name="device"]');
      try {
        const res = await api('/api/sessions');
        if (res.ok && Array.isArray(res.data)) {
          for (const s of res.data) {
            const st = String(s?.status || s?.connectionStatus || '').toLowerCase();
            const connected = st === 'connected' || s?.isConnected === true;
            const label = `${(s?.metadata?.label || s?.name || s.sessionId || 'Instance')} · ${st.replace('_', ' ')}${connected ? ' ●' : ' ○'}`;
            const opt = document.createElement('option');
            opt.value = s.sessionId;
            opt.textContent = label.length > 42 ? label.slice(0, 41) + '…' : label;
            sel.appendChild(opt);
          }
        }
      } catch {}
    })();
    const foot = el('div', '');
    foot.style.cssText = 'display:flex;gap:9px;justify-content:flex-end';
    const cancel = el('button', 'btn btn-ghost', 'Cancel');
    const send = el('button', 'btn btn-primary', `${svgIcon(I.send)} Send message`);
    foot.append(cancel, send);
    cancel.onclick = () => closeModal(false);
    send.onclick = async () => {
      const data = Object.fromEntries(new FormData(form));
      const res = await api('/api/hub/messages/send', { method: 'POST', body: { to: data.to, body: data.body, device: data.device || null } });
      if (res.ok) {
        toast(res.data.status === 'sent' ? `Message sent to ${res.data.to}` : 'Message queued — no connected WhatsApp device', res.data.status === 'sent' ? 'ok' : 'info', 5200);
        closeModal(); onDone?.();
      } else toast(res.error || 'Send failed', 'err');
    };
    modal({ title: 'Compose message', body: form, foot });
  }
  window.SAAS.composeMessageModal = composeMessageModal;
  window.SAAS.editTemplateModal = editTemplateModal;

  /* ═══════════ AUTOMATIONS (session-irrespective flows — WhatsApp is one part) ═══════════ */

  const AUTO_TRIG_ICONS = {
    webhook: I.link, wordpress: I.globe, woocommerce: I.globe, buddypress: I.globe,
    message: I.message, call: I.call, contact: I.contacts, group: I.contacts,
    chat: I.message, presence: I.eye, status: I.eye, connection: I.plug,
  };

  function autoTriggerIcon(label) {
    const key = String(label || '').toLowerCase();
    for (const [needle, icon] of Object.entries(AUTO_TRIG_ICONS)) {
      if (key.includes(needle)) return icon;
    }
    return I.bolt || I.auto;
  }

  function renderAutomations(root) {
    // One Automation surface: the flow list and the builder are the same view.
    // Deep links (?flow=… opens that flow, ?builder=1 opens a blank canvas)
    // decide which side renders; "Flows" in the embed bar comes back here.
    const qs = new URLSearchParams((location.hash.split('?')[1] || ''));
    if (qs.get('flow') || qs.get('builder') === '1') {
      renderFlowBuilder(root);
      return;
    }
    root.innerHTML = viewHead('Automation', 'Flows that reply, route, follow up and notify — workspace-wide or on one device. No device connection needed to build one.',
      `${SAAS.can('moderator') ? `<button class="btn btn-primary" id="autoNew">${svgIcon(I.plus)} New flow</button>` : ''}
       <a class="btn" href="#/automations?builder=1">${svgIcon(I.auto)} Open builder</a>`) +
      `<div class="ob-stats" id="autoStats"></div>
       <div class="log-sources" id="autoFilters"></div>
       <div class="field" style="max-width:340px;margin:0 0 12px"><input id="autoSearch" placeholder="Search flows…" style="width:100%"></div>
       <div id="aList" class="auto-grid"></div>`;
    refreshAutomations(root, { filter: 'all', q: '' });
    // Search filters the cached list locally — no refetch per keystroke.
    root.querySelector('#autoSearch')?.addEventListener('input', (e) => {
      state.q = e.target.value.trim().toLowerCase();
      drawAutoList(root);
    });
  }

  let state = { filter: 'all', q: '', items: [], sessions: [] };

  async function refreshAutomations(root, next = {}) {
    if (next.q === undefined) delete next.q; // preserve the active search
    Object.assign(state, next);
    const [flowsRes, sessionsRes] = await Promise.all([
      api('/api/hub/automations'),
      api('/api/sessions'),
    ]);
    if (!flowsRes.ok) {
      root.querySelector('#aList').innerHTML = `<div class="card empty">${svgIcon(I.warn)}<strong>Automations unavailable</strong>${flowsRes.error}</div>`;
      return;
    }
    state.items = flowsRes.data.items || [];
    state.sessions = sessionsRes.ok && Array.isArray(sessionsRes.data) ? sessionsRes.data : [];
    drawAutoStats(root);
    drawAutoFilters(root);
    drawAutoList(root);
    const newBtn = root.querySelector('#autoNew');
    if (newBtn && !newBtn.dataset.wired) {
      newBtn.dataset.wired = '1';
      newBtn.addEventListener('click', () => automationCreateModal(root));
    }
  }

  function autoFiltered() {
    return state.items.filter((a) => {
      if (state.filter === 'workspace' && a.scope !== 'workspace') return false;
      if (state.filter === 'device' && a.scope !== 'device') return false;
      if (state.filter === 'active' && a.status !== 'active') return false;
      if (state.filter === 'paused' && a.status !== 'paused') return false;
      if (state.q) {
        const hay = `${a.name || ''} ${a.session_label || ''} ${(a.triggers || []).join(' ')}`.toLowerCase();
        if (!hay.includes(state.q)) return false;
      }
      return true;
    });
  }

  function drawAutoStats(root) {
    const box = root.querySelector('#autoStats');
    if (!box) return;
    const items = state.items;
    const active = items.filter((a) => a.status === 'active').length;
    const workspace = items.filter((a) => a.scope === 'workspace').length;
    const runs = items.reduce((sum, a) => sum + (a.runs_total || 0), 0);
    box.innerHTML = [
      { key: 'all', label: 'flows', value: items.length },
      { key: 'active', label: 'active', value: active },
      { key: 'workspace', label: 'workspace', value: workspace },
      { key: 'device', label: 'on devices', value: items.length - workspace },
    ].map((s) => `<button type="button" class="ob-stat${state.filter === s.key ? ' is-on' : ''}" data-stat="${s.key}">
        <span class="ob-num">${F().int(s.value)}</span><span class="ob-cap">${s.label}</span></button>`).join('') +
      `<span class="ob-stat" style="cursor:default"><span class="ob-num">${F().int(runs)}</span><span class="ob-cap">total runs</span></span>`;
    box.querySelectorAll('[data-stat]').forEach((b) => b.addEventListener('click', () => {
      refreshAutomations(root, { filter: b.dataset.stat });
    }));
  }

  function drawAutoFilters(root) {
    const box = root.querySelector('#autoFilters');
    if (!box) return;
    const defs = [
      { id: 'all', label: 'All flows', count: state.items.length },
      { id: 'workspace', label: 'Workspace', count: state.items.filter((a) => a.scope === 'workspace').length },
      { id: 'device', label: 'Single device', count: state.items.filter((a) => a.scope === 'device').length },
      { id: 'active', label: 'Active', count: state.items.filter((a) => a.status === 'active').length },
      { id: 'paused', label: 'Paused', count: state.items.filter((a) => a.status === 'paused').length },
    ];
    box.innerHTML = defs.map((d) => `<button type="button" class="log-src${state.filter === d.id ? ' is-on' : ''}" data-filter="${d.id}">${d.label} <b>${F().int(d.count)}</b></button>`).join('');
    box.querySelectorAll('[data-filter]').forEach((b) => b.addEventListener('click', () => {
      refreshAutomations(root, { filter: b.dataset.filter });
    }));
  }

  function drawAutoList(root) {
    const box = root.querySelector('#aList');
    if (!box) return;
    const items = autoFiltered();
    if (!items.length) {
      box.innerHTML = `<div class="card empty" style="grid-column:1/-1">${svgIcon(I.auto)}
        <strong>${state.items.length ? 'No flows match this filter' : 'No automation flows yet'}</strong>
        <small>${state.items.length
          ? 'Try a different filter or search term.'
          : 'Build your first flow — triggers, conditions, actions. Flows live at workspace level and run on every connected device; no WhatsApp connection is needed to start.'}</small>
        ${SAAS.can('moderator') && !state.items.length ? `<button class="btn btn-primary btn-sm" id="autoNewEmpty">${svgIcon(I.plus)} Create your first flow</button>` : ''}</div>`;
      box.querySelector('#autoNewEmpty')?.addEventListener('click', () => automationCreateModal(root));
      return;
    }
    box.innerHTML = '';
    items.forEach((a) => {
      const card = el('div', 'auto-card');
      const scopeChip = a.scope === 'workspace'
        ? '<span class="chip chip-violet" title="Runs on every connected device">All devices</span>'
        : `<span class="chip chip-blue" title="Runs only on this device">${escHtml(a.session_label || a.session_id)}</span>`;
      const trigHtml = (a.triggers && a.triggers.length)
        ? a.triggers.map((t) => `<span class="chip">${svgIcon(autoTriggerIcon(t))} ${escHtml(t)}</span>`).join('') +
          (a.trigger_count_raw > a.triggers.length ? `<span class="chip">+${a.trigger_count_raw - a.triggers.length}</span>` : '')
        : '<span class="chip" style="opacity:.6">No trigger yet</span>';
      const editHref = a.scope === 'workspace'
        ? `/automation?flow=${a.flowId}`
        : `/automation?session=${encodeURIComponent(a.session_id)}&flow=${a.flowId}`;
      /* the hash view strips the /automation prefix and keeps the query */
      card.innerHTML = `
        <div class="auto-head">
          <span class="auto-ico">${svgIcon(I.auto)}</span>
          <div style="min-width:0;flex:1">
            <div class="auto-name" title="${escHtml(a.name)}">${escHtml(a.name)}</div>
            <div style="display:flex;gap:6px;margin-top:3px;flex-wrap:wrap">${scopeChip}${a.status === 'paused' ? '<span class="chip chip-amber">Paused</span>' : ''}</div>
          </div>
          <label class="switch" title="${a.status === 'active' ? 'Pause' : 'Activate'}">
            <input type="checkbox" ${a.status === 'active' ? 'checked' : ''} data-auto="${a.id}">
            <span class="track"></span><span class="thumb"></span>
          </label>
        </div>
        <div class="auto-desc" style="display:flex;gap:5px;flex-wrap:wrap;align-items:center">${trigHtml}</div>
        <div class="auto-stats"><span>runs <b>${F().int(a.runs_total)}</b></span><span>steps <b>${F().int(a.steps || 0)}</b></span><span>last <b>${a.last_run_at ? F().ago(a.last_run_at) : 'never'}</b></span></div>
        <div class="auto-foot">
          <a class="btn btn-sm" href="#/automations${editHref.includes('?') ? editHref.slice(editHref.indexOf('?')) : ''}" title="Open this flow in the builder">${svgIcon(I.tpl)} Edit</a>
          ${SAAS.can('moderator') ? `<button class="btn btn-sm btn-ghost" data-dup="${a.flowId}" title="Duplicate flow">Duplicate</button>
          <button class="btn btn-sm btn-ghost" data-del="${a.flowId}" title="Delete flow" style="color:var(--danger)">${svgIcon(I.x)} Delete</button>` : ''}
          <a class="auto-trigger" href="#/automations?builder=1" title="Open the flow builder">${svgIcon(I.auto)} builder</a>
        </div>`;
      box.appendChild(card);
    });
    box.querySelectorAll('[data-auto]').forEach((input) => input.addEventListener('change', async () => {
      const res = await api(`/api/hub/automations/${encodeURIComponent(input.dataset.auto)}`, {
        method: 'PATCH', body: { status: input.checked ? 'active' : 'paused' },
      });
      if (res.ok) { toast(`Automation ${input.checked ? 'activated' : 'paused'}`); refreshAutomations(root); }
      else { toast(res.error || 'Failed', 'err'); input.checked = !input.checked; }
    }));
    box.querySelectorAll('[data-del]').forEach((b) => b.addEventListener('click', async () => {
      const flowId = b.dataset.del;
      const flow = state.items.find((x) => String(x.flowId) === String(flowId));
      if (!(await confirmBox(`Delete flow “${flow?.name || flowId}”? Its runs and logs are removed too.`, { danger: true, okLabel: 'Delete' }))) return;
      const res = await api(`/api/automation/flows/${flowId}`, { method: 'DELETE' });
      if (res.ok) { toast('Flow deleted', 'info'); refreshAutomations(root); }
      else toast(res.error || 'Delete failed', 'err');
    }));
    box.querySelectorAll('[data-dup]').forEach((b) => b.addEventListener('click', async () => {
      const flowId = b.dataset.dup;
      const meta = state.items.find((x) => String(x.flowId) === String(flowId));
      const src = await api(`/api/automation/flows/${flowId}`);
      if (!src.ok) return toast(src.error || 'Could not read the flow', 'err');
      const res = await api('/api/automation/flows', {
        method: 'POST',
        body: {
          sessionId: meta?.session_id || '',
          name: `${meta?.name || 'Flow'} copy`,
          enabled: false,
          definition: src.data?.definition || { nodes: [], edges: [] },
        },
      });
      if (res.ok) { toast('Flow duplicated'); refreshAutomations(root); }
      else toast(res.error || 'Duplicate failed', 'err');
    }));
  }

  function automationCreateModal(root) {
    const form = el('form', '');
    form.innerHTML = `
      <div class="field"><span>Flow name *</span><input name="name" required placeholder="e.g. After-hours auto-reply"></div>
      <div class="field"><span>Runs on</span><select name="scope">
        <option value="">Workspace — every connected device</option>
        ${state.sessions.map((s) => `<option value="${escHtml(s.sessionId)}">${escHtml(String(s?.metadata?.label || s?.name || s?.phoneNumber || s.sessionId))}</option>`).join('')}
      </select></div>
      <p class="field-hint">Flows are session-irrespective — build now, connect a device whenever you like. WhatsApp triggers and send actions use the devices above.</p>`;
    const foot = el('div', '');
    foot.style.cssText = 'display:flex;gap:9px;justify-content:flex-end';
    const cancel = el('button', 'btn btn-ghost', 'Cancel');
    const create = el('button', 'btn btn-primary', `${svgIcon(I.plus)} Create flow`);
    foot.append(cancel, create);
    cancel.onclick = () => closeModal(false);
    create.onclick = async () => {
      const data = Object.fromEntries(new FormData(form));
      if (!data.name.trim()) return toast('Name required', 'err');
      const res = await api('/api/automation/flows', {
        method: 'POST',
        body: { sessionId: data.scope || '', name: data.name.trim(), enabled: false, definition: { nodes: [], edges: [] } },
      });
      if (res.ok) {
        closeModal();
        toast('Flow created — opening the builder');
        const query = data.scope
          ? `session=${encodeURIComponent(data.scope)}&flow=${res.data.id}`
          : `flow=${res.data.id}`;
        // Same view, new deep-link query — assign the hash, then re-render
        // so the fresh flow opens in the builder right away.
        location.hash = `#/automations?${query}`;
        refreshAutomations(root);
      } else toast(res.error || 'Create failed', 'err');
    };
    modal({ title: 'New automation flow', body: form, foot });
  }

  /* ═══════════ TEMPLATES ═══════════ */

  async function renderTemplates(root) {
    root.innerHTML = viewHead('Templates', 'Approved message templates with parameters, usage and reply rates — the fuel for broadcasts and automations.',
      SAAS.can('moderator') ? `<button class="btn btn-primary" id="tplAdd">${svgIcon(I.plus)} New template</button>` : '') +
      `<div id="tplList" class="tpl-grid"><div class="skeleton-row skeleton"></div></div>`;
    const res = await api('/api/hub/templates');
    const box = root.querySelector('#tplList');
    if (!res.ok) { box.innerHTML = `<div class="card empty">${svgIcon(I.warn)}<strong>Templates unavailable</strong>${res.error}</div>`; return; }
    box.innerHTML = '';
    if (!res.data.items.length) {
      root.querySelector('#tplAdd')?.remove(); /* one clear CTA in the empty state, not two */
      box.innerHTML = `<div class="card empty" style="grid-column:1/-1">${svgIcon(I.tpl)}
        <strong>No templates yet</strong>
        <small>Save a reusable message with parameters — templates power broadcasts, inbox quick replies and automations.</small>
        ${SAAS.can('moderator') ? `<button class="btn btn-primary btn-sm" id="tplNewEmpty">${svgIcon(I.plus)} New template</button>` : ''}</div>`;
      box.querySelector('#tplNewEmpty')?.addEventListener('click', () => editTemplateModal(null, () => renderTemplates(root)));
      return;
    }
    res.data.items.forEach((t) => {
      const card = el('div', 'tpl-card');
      const paramBody = String(t.body).replace(/\{\{\s*(\d+)\s*\}\}/g, '<span class="param">{{$1}}</span>');
      card.innerHTML = `
        <div class="tpl-head">
          <span class="tpl-name">${t.name}</span>
          <span style="margin-left:auto">${statusChip(t.status)}</span>
        </div>
        <div class="tpl-body">${paramBody}</div>
        <div class="tpl-foot">
          <div class="stats"><span>uses <b>${F().int(t.usage_count)}</b></span><span>reply <b>${t.reply_rate}%</b></span></div>
          <span class="chip">${t.language}</span><span class="chip">${t.category}</span>
          <div class="tpl-actions">
            <button class="icon-btn" data-copy="${t.id}" title="Copy body">${svgIcon(I.copy)}</button>
            ${SAAS.can('moderator') ? `<button class="icon-btn" data-edit="${t.id}" title="Edit">${svgIcon(I.tpl)}</button><button class="icon-btn" data-del="${t.id}" title="Delete">${svgIcon(I.x)}</button>` : ''}
          </div>
        </div>`;
      box.appendChild(card);
    });
    box.querySelectorAll('[data-copy]').forEach((b) => b.addEventListener('click', async () => {
      const t = res.data.items.find((x) => String(x.id) === b.dataset.copy);
      try { await navigator.clipboard.writeText(t.body); toast('Template copied'); } catch { toast('Copy failed', 'err'); }
    }));
    box.querySelectorAll('[data-edit]').forEach((b) => b.addEventListener('click', () => {
      const t = res.data.items.find((x) => String(x.id) === b.dataset.edit);
      editTemplateModal(t, () => renderTemplates(root));
    }));
    box.querySelectorAll('[data-del]').forEach((b) => b.addEventListener('click', async () => {
      const t = res.data.items.find((x) => String(x.id) === b.dataset.del);
      if (!(await confirmBox(`Delete template “${t.name}”?`, { danger: true, okLabel: 'Delete' }))) return;
      const del = await api(`/api/hub/templates/${t.id}`, { method: 'DELETE' });
      if (del.ok) { toast('Template deleted', 'info'); renderTemplates(root); }
    }));
    root.querySelector('#tplAdd')?.addEventListener('click', () => editTemplateModal(null, () => renderTemplates(root)));
  }

  function editTemplateModal(t, onDone) {
    const isNew = !t;
    const form = el('form', '');
    form.innerHTML = `
      <div class="field-row">
        <label class="field"><span>Name *</span><input name="name" required class="mono" value="${t?.name || ''}" placeholder="order_shipped"></label>
        <label class="field"><span>Category</span><select name="category">
          ${['utility', 'marketing', 'authentication', 'support'].map((c) => `<option ${(t?.category || 'utility') === c ? 'selected' : ''}>${c}</option>`).join('')}
        </select></label>
      </div>
      <div class="field-row">
        <label class="field"><span>Language</span><input name="language" value="${t?.language || 'en'}" placeholder="en"></label>
        <label class="field"><span>Status</span><select name="status">
          ${['approved', 'pending', 'rejected'].map((s) => `<option ${(t?.status || 'approved') === s ? 'selected' : ''}>${s}</option>`).join('')}
        </select></label>
      </div>
      <div class="field"><span>Body * <em style="font-style:normal;color:var(--ink-mute)">(use {{1}} {{2}} for parameters)</span>
        <textarea name="body" required placeholder="Good news {{1}}! Your order {{2}} has shipped.">${t?.body || ''}</textarea></div>`;
    const foot = el('div', '');
    foot.style.cssText = 'display:flex;gap:9px;justify-content:flex-end';
    const cancel = el('button', 'btn btn-ghost', 'Cancel');
    const save = el('button', 'btn btn-primary', isNew ? 'Create template' : 'Save template');
    foot.append(cancel, save);
    cancel.onclick = () => closeModal(false);
    save.onclick = async () => {
      const data = Object.fromEntries(new FormData(form));
      const res = isNew
        ? await api('/api/hub/templates', { method: 'POST', body: data })
        : await api(`/api/hub/templates/${t.id}`, { method: 'PATCH', body: data });
      if (res.ok) { toast(isNew ? 'Template created' : 'Template updated'); closeModal(); onDone?.(); }
      else toast(res.error || 'Save failed', 'err');
    };
    modal({ title: isNew ? 'New template' : `Edit — ${t.name}`, body: form, foot });
  }

  /* The WhatsApp instance UI lives at /app/instance/:id — one URL per
     instance, opened from the console (topbar, instance rows, Alt+1). */

  /* ═══════════ FLOW BUILDER — embedded in the Automation view ═══════════
     The automation flow builder (/automation) runs INSIDE the console as
     a full-bleed surface of the single Automation view. Same login
     (same-origin localStorage), same deep links (?flow=…&session=…),
     workspace or device scope. "Flows" returns to the list. */
  function renderFlowBuilder(root) {
    const qs = (location.hash.split('?')[1] || '');
    const src = '/automation' + (qs ? '?' + qs : '');
    root.innerHTML = `
      <div class="fb-embed">
        <div class="fb-embed-bar">
          <a class="btn btn-sm" href="#/automations" id="fbBackToFlows">${svgIcon(I.auto)} Flows</a>
          <span class="fb-embed-title">${svgIcon(I.layers)} Flow builder</span>
          <span class="fb-embed-note">Workspace &amp; device flows — every change saves live</span>
          <button class="btn btn-sm fb-popout" id="fbPopout" title="Open the builder in its own tab">Pop out ↗</button>
        </div>
        <iframe class="fb-frame" src="${escHtml(src)}" title="Automation flow builder"></iframe>
      </div>`;
    root.querySelector('#fbPopout').addEventListener('click', () => {
      window.open(src, '_blank', 'noopener');
    });
    /* Leaving the builder for the list: a hash WITHOUT a query does not
       re-trigger navigation on its own (same view), so re-render explicitly.
       The plain hash assignment keeps a history entry — browser Back returns
       to the builder. */
    root.querySelector('#fbBackToFlows').addEventListener('click', (ev) => {
      ev.preventDefault();
      if (location.hash !== '#/automations') location.hash = '#/automations';
      SAAS.navigate('automations');
    });
  }
  window.SAAS.registerView('automations', { label: 'Automation', minRank: 2, render: renderAutomations });
  window.SAAS.registerView('templates', { label: 'Templates', render: renderTemplates });
})();
