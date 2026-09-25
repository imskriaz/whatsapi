/* ═══ Views: Team · Billing · Settings (incl. WordPress plugin surface) ═══ */

(function () {
  'use strict';
  const { el, svgIcon, I, api, toast, modal, closeModal, confirmBox, viewHead, chip, statusChip } = window.SAAS;
  const F = () => window.SAASCharts.fmt;
  const esc = window.SAAS.escapeHtml;

  /* ═══════════ TEAM ═══════════ */

  async function paintTeamTab(box) {
    box.innerHTML = `
      <div class="toolbar">
        <span class="cell-soft" style="font-size:12px">Invite teammates and set what each one can do — roles decide who manages instances, broadcasts and automation.</span>
        ${SAAS.can('admin') ? `<button class="btn btn-primary" id="tmInvite" style="margin-left:auto">${svgIcon(I.plus)} Invite member</button>` : ''}
      </div>
      <div id="tmList"><div class="skeleton-row skeleton"></div><div class="skeleton-row skeleton"></div></div>`;
    const res = await api('/api/hub/team');
    const list = box.querySelector('#tmList');
    if (!res.ok) { list.innerHTML = `<div class="card empty">${svgIcon(I.warn)}<strong>Team unavailable</strong><small>${esc(res.error || 'Try again in a moment.')}</small></div>`; return; }
    const items = res.data.items;
    const roleChip = (r) => chip(String(r).replace('_', ' '), r === 'admin' || r === 'super_admin' ? 'violet' : r === 'moderator' ? 'blue' : '');
    list.innerHTML = `
      <div class="table-wrap"><table class="tbl">
        <thead><tr><th>Member</th><th>Role</th><th>Plan</th><th>Status</th><th>Instances</th><th>Last active</th><th></th></tr></thead>
        <tbody>${items.map((m) => `
          <tr data-id="${m.id}">
            <td><div class="cell-main"><span class="avatar">${esc((m.name || m.username || '?').charAt(0).toUpperCase())}</span>
              <div class="meta"><span class="cell-strong">${esc(m.name || m.username || 'Unnamed member')}</span><small>${esc(m.email || m.username || 'No email')}</small></div></div></td>
            <td>${roleChip(m.role)}</td>
            <td class="cell-soft">${esc(m.plan || 'free')}</td>
            <td>${m.active === 1 || m.active === true ? statusChip('active') : m.active === 2 ? chip('pending', 'amber') : statusChip('failed')}</td>
            <td class="num">${m.active_sessions || 0}</td>
            <td class="cell-soft">${m.last_active ? F().ago(m.last_active) : '—'}</td>
            <td>${SAAS.can('admin') && !(m.role === 'super_admin' && SAAS.state.bootstrap?.user?.role !== 'super_admin') ? `<button class="icon-btn" type="button" data-role="${m.id}" title="Manage member" aria-label="Manage ${esc(m.name || m.username || 'member')}">${svgIcon(I.settings)}</button>` : ''}</td>
          </tr>`).join('')}</tbody>
      </table></div>
          <div class="role-model-note">${svgIcon(I.bolt)}<span>Role model — <b>user</b>: WhatsApp inbox, contacts, broadcasts, templates · <b>moderator</b>: + automations, analytics, instances · <b>admin</b>: + team, billing, webhooks. Integration events are configured in the WordPress plugin.</span></div>`;
    list.querySelectorAll('[data-role]').forEach((b) => b.addEventListener('click', () => {
      const m = items.find((x) => String(x.id) === b.dataset.role);
      if (m) memberModal(m, load);
    }));
    box.querySelector('#tmInvite')?.addEventListener('click', () => {
      const body = el('div', '');
      body.innerHTML = `<label class="field"><span>Role</span><select id="inviteRole">
        <option value="user">Standard user</option><option value="moderator">Moderator</option><option value="admin">Admin</option>
      </select><small class="field-hint">Choose the access level this invitation grants.</small></label>`;
      const foot = el('div', '');
      foot.style.cssText = 'display:flex;gap:9px;justify-content:flex-end';
      const cancelBtn = el('button', 'btn btn-ghost', 'Cancel');
      const createBtn = el('button', 'btn btn-primary', `${svgIcon(I.link)} Create invite link`);
      cancelBtn.type = createBtn.type = 'button';
      cancelBtn.onclick = () => closeModal(false);
      createBtn.onclick = async () => {
        createBtn.disabled = true;
        createBtn.textContent = 'Creating…';
        const role = body.querySelector('#inviteRole').value;
        const res2 = await api('/api/hub/team/invite', { method: 'POST', body: { role } });
        createBtn.disabled = false;
        if (!res2.ok) { createBtn.textContent = 'Create invite link'; toast(res2.error || 'Invite failed', 'err'); return; }
        const url = res2.data.invite_url;
        body.innerHTML = `<p style="color:var(--ink-soft);font-size:12.5px;margin:0 0 10px">Share this registration link. It expires in 7 days and supports up to 5 registrations.</p>
          <div class="key-box">${svgIcon(I.link)}<code id="inviteUrl">${esc(url)}</code></div>
          <p class="field-hint">New members who use it join as <b>${esc(role.replace('_', ' '))}</b>.</p>`;
        foot.innerHTML = '';
        const copyBtn = el('button', 'btn btn-primary', `${svgIcon(I.copy)} Copy link`);
        const closeBtn = el('button', 'btn btn-ghost', 'Close');
        copyBtn.type = closeBtn.type = 'button';
        copyBtn.onclick = async () => { try { await navigator.clipboard.writeText(url); toast('Invite link copied'); } catch { toast('Copy failed', 'err'); } };
        closeBtn.onclick = () => closeModal(false);
        foot.append(copyBtn, closeBtn);
        copyBtn.focus();
      };
      foot.append(cancelBtn, createBtn);
      modal({ title: 'Invite a team member', body, foot });
    });

    async function load() { paintTeamTab(box); }
  }

  function memberModal(m, onDone) {
    const isSelf = String(m.id) === String(SAAS.state.bootstrap?.user?.id);
    const body = el('div', '');
    body.innerHTML = `
      <label class="field"><span>Role</span><select id="memRole" ${isSelf ? 'disabled' : ''}>
        ${['user', 'moderator', 'admin'].map((r) => `<option value="${r}" ${m.role === r || (m.role === 'super_admin' && r === 'admin') ? 'selected' : ''}>${r === 'user' ? 'user' : r === 'moderator' ? 'moderator' : 'admin'}</option>`).join('')}
      </select></label>
      <label class="member-active-row">
        <span class="switch"><input type="checkbox" id="memActive" ${m.active === 1 || m.active === true ? 'checked' : ''} ${isSelf ? 'disabled' : ''}><span class="track"></span><span class="thumb"></span></span>
        <span>Account active <small>Turn off to revoke access.</small></span>
      </label>`;
    const foot = el('div', '');
    foot.style.cssText = 'display:flex;gap:9px;justify-content:flex-end';
    const save = el('button', 'btn btn-primary', isSelf ? 'This is your account' : 'Save member');
    save.disabled = isSelf;
    const close = el('button', 'btn btn-ghost', 'Cancel');
    foot.append(save, close);
    close.onclick = () => closeModal(false);
    save.onclick = async () => {
      const patch = { role: body.querySelector('#memRole').value, active: body.querySelector('#memActive').checked };
      const res = await api(`/api/hub/team/${m.id}`, { method: 'PATCH', body: patch });
      if (res.ok) { toast('Member updated'); closeModal(); onDone?.(); }
      else toast(res.error || 'Update failed', 'err');
    };
    modal({ title: `Manage — ${esc(m.name || m.username || 'member')}`, body, foot });
  }

  /* ═══════════ BILLING ═══════════ */

  async function renderBilling(root) {
    root.innerHTML = viewHead('Billing & plans', 'Plan, usage against quotas, and upgrade paths.') + '<div id="billHost"></div>';
    paintBillingTab(root.querySelector('#billHost'));
  }

  async function paintBillingTab(body) {
    body.innerHTML = `<div class="loading-inline">${svgIcon(I.refresh)}<span>Loading plans…</span></div>`;
    const res = await api('/api/hub/billing');
    if (!res.ok) { body.innerHTML = `<div class="card empty">${svgIcon(I.warn)}<strong>Billing unavailable</strong>${res.error}</div>`; return; }
    const { current, plans } = res.data;
    const cur = current || {};
    const usagePct = (used, limit) => {
      if (limit === 'unlimited' || !limit) return 0;
      return Math.min(100, Math.round((used / Math.max(Number(limit), 1)) * 100));
    };
    body.innerHTML = `
      <div class="grid grid-3" style="margin-bottom:16px">
        <div class="card"><div class="card-title">Current plan</div>
          <div class="kpi-value">${String(cur.plan || 'free').toUpperCase()}</div>
          <p class="cell-soft" style="margin:6px 0 12px">Session limit: <b>${cur.session_limit ?? '—'}</b> · role: <b>${cur.role || '—'}</b></p>
          <div class="meter"><div class="meter-fill ${usagePct(cur.sessions_used, cur.session_limit) > 85 ? 'hot' : usagePct(cur.sessions_used, cur.session_limit) > 60 ? 'warn' : ''}" style="width:${usagePct(cur.sessions_used, cur.session_limit)}%"></div></div>
          <p class="cell-soft" style="margin-top:6px;font-size:11px">${cur.sessions_used ?? 0} / ${cur.session_limit ?? '∞'} WhatsApp instances in use</p>
        </div>
        <div class="card"><div class="card-title">Messages (30d)</div>
          <div class="kpi-value">${F().compact(cur.messages_30d || 0)}</div>
          <p class="cell-soft" style="margin-top:6px">Outbound WhatsApp messages across every device. Broadcast-heavy months are billed on the Business plan and above.</p>
        </div>
        <div class="card"><div class="card-title">Contacts stored</div>
          <div class="kpi-value">${F().compact(cur.contacts || 0)}</div>
          <p class="cell-soft" style="margin-top:6px">Saved contacts — every plan keeps unlimited contact history.</p>
        </div>
      </div>
      <div class="plan-cards">
        ${plans.map((p) => `
          <div class="plan-card ${p.id === cur.plan ? 'current' : ''}">
            <div class="plan-name-row"><div class="plan-name">${p.name}</div>${p.id === cur.plan ? '<span class="chip chip-green">Current</span>' : ''}</div>
            <div class="plan-price">$${p.price}<small>/mo</small></div>
            <ul class="plan-feats">
              <li>${svgIcon(I.check)} ${p.sessionLimit ?? '—'} WhatsApp instance${Number(p.sessionLimit) === 1 ? '' : 's'}</li>
              ${Object.entries(p.features || {}).filter(([, on]) => on).slice(0, 5).map(([f]) => `<li>${svgIcon(I.check)} ${String(f).charAt(0).toUpperCase() + String(f).slice(1)}</li>`).join('')}
              ${p.tagline ? `<li style="color:var(--ink-mute)">${svgIcon(I.bolt)} ${p.tagline}</li>` : ''}
            </ul>
            ${p.id === cur.plan ? `<button class="btn btn-block btn-current" disabled>${svgIcon(I.check)} Current plan</button>` : `<a class="btn btn-primary btn-block" href="#/billing">Contact sales</a>`}
          </div>`).join('')}
      </div>`;
  }

  /* ═══════════ SETTINGS (all roles: preferences + profile; admins: instances, API, webhooks) ═══ */

  function settingsTabs() {
    /* Personal account only — operator surfaces (instances, team, storage,
       billing, API, webhooks) live in the /admin panel; integration events are configured in the WordPress plugin. */
    return [['preferences', 'Preferences'], ['profile', 'Profile']];
  }

  async function renderSettings(root) {
    const tabs = settingsTabs();
    root.innerHTML = viewHead('Settings', 'Your account — appearance, behavior and profile. Admin surfaces live in the admin panel.') + `
      <div class="settings-nav" id="setTabs">
        ${tabs.map(([id, label], i) => `<button data-tab="${id}" ${i === 0 ? 'class="is-on"' : ''}>${label}</button>`).join('')}
      </div>
      <div id="setBody"></div>`;
    const body = root.querySelector('#setBody');
    root.querySelectorAll('[data-tab]').forEach((b) => b.addEventListener('click', () => {
      root.querySelectorAll('[data-tab]').forEach((x) => x.classList.toggle('is-on', x === b));
      paintTab(b.dataset.tab);
    }));
    const wanted = (location.hash || '').match(/tab=(\w+)/)?.[1];
    const initial = tabs.some(([id]) => id === wanted) ? wanted : tabs[0][0];
    if (initial !== tabs[0][0]) root.querySelector(`[data-tab="${initial}"]`)?.click();
    else paintTab(initial);

    async function paintTab(tab) {
      body.innerHTML = `<div class="loading-inline">${svgIcon(I.refresh)}<span>Loading…</span></div>`;
      if (tab === 'preferences') return paintPreferencesTab(body);
      if (tab === 'profile') return paintProfileTab(body);
    }
  }

  /* ── Storage & backups: disk footprint + survival snapshots (admin) ── */
  async function paintStorageTab(body, { attempt = 0 } = {}) {
    body.innerHTML = `<div class="loading-inline">${svgIcon(I.refresh)}<span>Loading storage…</span></div>`;
    const res = await api('/api/admin/storage');
    if (!res.ok) {
      body.innerHTML = `<div class="card empty">${svgIcon(I.warn)}<strong>Storage unavailable</strong>${esc(res.error || 'Could not read storage stats')}</div>`;
      return;
    }
    /* Cold boot: the endpoint answers instantly with computing:true while
     * the (now async) disk walk fills the cache — retry quietly. */
    if (!res.data) {
      if (attempt < 10 && body.isConnected) {
        body.innerHTML = `<div class="loading-inline">${svgIcon(I.refresh)}<span>Measuring disk usage…</span></div>`;
        setTimeout(() => { if (body.isConnected) paintStorageTab(body, { attempt: attempt + 1 }); }, 2200);
      } else {
        body.innerHTML = `<div class="card empty">${svgIcon(I.warn)}<strong>Storage snapshot unavailable</strong>Try again in a moment — the disk scan is still running.</div>`;
      }
      return;
    }
    const s = res.data;
    const B = (n) => F().bytes ? F().bytes(n || 0) : String(Math.round((n || 0) / 1024 / 1024)) + ' MB';
    const b = s.backups || {};
    const latest = b.latest || null;
    const latestName = latest ? String(latest.name).replace(/^backup-/, '').replace('T', ' ') : null;
    const healthy = !!latest;

    body.innerHTML = `
      <div class="card" style="margin-bottom:14px">
        <div class="card-title">${svgIcon(I.shield)} Backups — your safety net</div>
        <div class="pref-grid" style="grid-template-columns:repeat(auto-fit,minmax(220px,1fr));margin-bottom:10px">
          <div><small class="cell-soft">Latest snapshot</small><div><b>${latestName ? esc(latestName) : 'None yet'}</b> ${latest ? `<span class="cell-soft">· ${B(latest.bytes)}</span>` : ''}</div></div>
          <div><small class="cell-soft">Automatic cadence</small><div>Every <b>${b.intervalHours || 6}h</b> + after each restart</div></div>
          <div><small class="cell-soft">Retention</small><div>Newest <b>${b.keep || 7}</b> snapshots kept</div></div>
          <div><small class="cell-soft">Total backup size</small><div><b>${B(s.totals && s.totals.backupsBytes)}</b></div></div>
        </div>
        <div class="toolbar">
          <span class="cell-soft" style="font-size:12px;align-self:center">Snapshots capture the control database and every instance's credentials + history, so a host restart can always be recovered from.</span>
          <button class="btn btn-primary" id="stBackup" style="margin-left:auto">${svgIcon(I.shield)} Back up now</button>
        </div>
        ${b.history && b.history.length ? `
        <div class="table-wrap" style="margin-top:10px"><table class="tbl">
          <thead><tr><th>Snapshot</th><th>Size</th><th>Files</th></tr></thead>
          <tbody>${b.history.map((h) => `<tr><td class="cell-strong">${esc(String(h.name).replace(/^backup-/, '').replace('T', ' '))}</td><td class="num">${B(h.bytes)}</td><td class="num">${h.files || 0}</td></tr>`).join('')}</tbody>
        </table></div>` : `<div class="empty" style="padding:14px">${svgIcon(I.warn)}<span>No snapshots yet — run one now or wait for the automatic cadence.</span></div>`}
      </div>
      <div class="card">
        <div class="card-title">${svgIcon(I.data)} Storage footprint</div>
        <div class="pref-grid" style="grid-template-columns:repeat(auto-fit,minmax(180px,1fr));margin-bottom:10px">
          <div><small class="cell-soft">Total</small><div><b>${B(s.totals && s.totals.bytes)}</b></div></div>
          <div><small class="cell-soft">Databases</small><div>${B(s.totals && s.totals.databasesBytes)}</div></div>
          <div><small class="cell-soft">Instance data</small><div>${B(s.totals && s.totals.sessionsBytes)} · ${s.totals ? s.totals.sessions : 0} instance(s)</div></div>
          <div><small class="cell-soft">Avatars</small><div>${B(s.totals && s.totals.avatarsBytes)}</div></div>
        </div>
        ${(s.sessions || []).length ? `<div class="table-wrap"><table class="tbl">
          <thead><tr><th>Instance</th><th>Size</th><th>Messages</th><th>Fragmentation</th></tr></thead>
          <tbody>${s.sessions.slice(0, 10).map((x) => `<tr><td class="cell-strong">${esc(x.id)}</td><td class="num">${B(x.bytes)}</td><td class="num">${x.messages == null ? '—' : x.messages}</td><td class="num">${x.fragmentationRatio != null ? (x.fragmentationRatio * 100).toFixed(1) + '%' : '—'}</td></tr>`).join('')}</tbody>
        </table></div>` : ''}
        <div class="toolbar" style="margin-top:12px">
          <button class="btn" id="stCheckpoint">Checkpoint</button>
          <button class="btn" id="stCompact">Compact</button>
          <button class="btn" id="stCleanup">Cleanup</button>
        </div>
      </div>`;

    const act = async (action, okMsg) => {
      const btn = body.querySelector('#stBackup, #stCheckpoint, #stCompact, #stCleanup');
      const r = await api('/api/admin/maintenance', { method: 'POST', body: { action } });
      if (r.ok) { toast(okMsg, 'ok'); if (action === 'backup') paintStorageTab(body); }
      else toast(r.error || 'Action failed', 'err');
    };
    body.querySelector('#stBackup')?.addEventListener('click', () => act('backup', 'Snapshot created'));
    body.querySelector('#stCheckpoint')?.addEventListener('click', () => act('checkpoint', 'WAL checkpointed'));
    body.querySelector('#stCompact')?.addEventListener('click', () => act('compact', 'Compaction started'));
    body.querySelector('#stCleanup')?.addEventListener('click', () => act('cleanup', 'Cleanup started'));
  }

  /* ── Preferences: live-applied customization for every role ── */
  function paintPreferencesTab(body) {
    const p = SAAS.prefs;
    const seg = (prefKey, options) => {
      const cur = p.get(prefKey);
      return `<div class="pref-seg" data-pref="${prefKey}">${options.map(([v, label]) =>
        `<button data-v="${v}" class="${String(cur) === String(v) ? 'is-on' : ''}">${label}</button>`).join('')}</div>`;
    };
    const sw = (on) => `<label class="switch"><input type="checkbox" data-toggle="1" ${on ? 'checked' : ''}><span class="track"></span><span class="thumb"></span></label>`;

    body.innerHTML = `
      <div class="pref-grid">
        <div class="card">
          <div class="card-title">${svgIcon(I.eye)} Appearance</div>
          <div class="pref-row"><div class="pref-label"><b>Theme</b><small>Dark premium, light, or follow your OS setting.</small></div>
            <div class="pref-ctrl">${seg('theme', [['dark', 'Dark'], ['light', 'Light'], ['system', 'Auto']])}</div></div>
          <div class="pref-row"><div class="pref-label"><b>Accent color</b><small>Buttons, highlights and active states across the console.</small></div>
            <div class="pref-ctrl swatches" data-pref="accent">
              ${['green', 'teal', 'blue', 'violet', 'amber', 'rose'].map((c) =>
                `<button class="swatch ${p.get('accent') === c ? 'is-on' : ''}" data-v="${c}" data-c="${c}" title="${c}" aria-label="Accent: ${c}"></button>`).join('')}
            </div></div>
          <div class="pref-row"><div class="pref-label"><b>Density</b><small>Compact fits more on screen; comfortable breathes more.</small></div>
            <div class="pref-ctrl">${seg('density', [['compact', 'Compact'], ['comfortable', 'Comfortable']])}</div></div>
          <div class="pref-row"><div class="pref-label"><b>Text size</b><small>Small, standard or large — applies across the console.</small></div>
            <div class="pref-ctrl">${seg('fontSize', [['sm', 'S'], ['md', 'M'], ['lg', 'L']])}</div></div>
        </div>

        <div class="card">
          <div class="card-title">${svgIcon(I.bolt)} Workspace behavior</div>
          <div class="pref-row"><div class="pref-label"><b>Console is home</b><small>Sign-in always lands on this console — instance UIs open on demand from the topbar, instance rows or Alt+1.</small></div>
            <div class="pref-ctrl">${chip('always on', 'green')}</div></div>
        </div>

        <div class="card" style="grid-column:1/-1">
          <div class="card-title">${svgIcon(I.team)} What each role sees</div>
          <div class="role-guide">
            <div class="rg-card"><b>${chip('user', 'blue')} Day-to-day messaging</b><p>The WhatsApp app for chats, plus contacts, broadcasts and templates here. The Dashboard shows instances online, message volume and delivery.</p></div>
            <div class="rg-card"><b>${chip('moderator', 'violet')} Service &amp; scale</b><p>+ Automations, analytics, and the instance fleet — pair, rename and monitor every linked number.</p></div>
            <div class="rg-card"><b>${chip('admin', 'green')} Full control</b><p>+ Team &amp; roles, billing and plan quotas, API keys and webhooks. Integration events live in the WordPress plugin.</p></div>
          </div>
        </div>

        <div class="card" style="grid-column:1/-1">
          <div class="card-title">${svgIcon(I.refresh)} Reset</div>
          <div class="pref-row" style="border:none">
            <div class="pref-label"><b>Restore defaults</b><small>Theme, accent, density, text size and behavior return to factory settings.</small></div>
            <button class="btn btn-danger" id="prefReset">Reset all preferences</button>
          </div>
        </div>
      </div>`;

    /* wiring — segmented + swatches */
    body.querySelectorAll('.pref-seg').forEach((group) => {
      const key = group.dataset.pref;
      group.querySelectorAll('button').forEach((b) => b.addEventListener('click', () => {
        p.set(key, b.dataset.v);
        group.querySelectorAll('button').forEach((x) => x.classList.toggle('is-on', x === b));
        toast('Preference saved');
      }));
    });
    body.querySelectorAll('.swatches').forEach((group) => {
      const key = group.dataset.pref;
      group.querySelectorAll('.swatch').forEach((b) => b.addEventListener('click', () => {
        p.set(key, b.dataset.v);
        group.querySelectorAll('.swatch').forEach((x) => x.classList.toggle('is-on', x === b));
        toast(`Accent: ${b.dataset.v}`);
      }));
    });
    /* wiring — toggles (kept generic for future preference switches) */
    body.querySelectorAll('[data-toggle]').forEach((input) => input.addEventListener('change', () => {
      toast('Preference saved');
    }));
    body.querySelector('#prefReset').addEventListener('click', async () => {
      if (!(await confirmBox('Restore all preferences to their defaults?', { danger: true, okLabel: 'Reset' }))) return;
      p.reset();
      paintPreferencesTab(body);
      toast('Preferences restored to defaults', 'info');
    });
  }

  /* ── Instances: the WhatsApp instance fleet ── */
  async function paintInstancesTab(body) {
    const res = await api('/api/sessions');
    if (!res.ok) { body.innerHTML = `<div class="card empty">${svgIcon(I.warn)}<strong>Instances unavailable</strong>${res.error}</div>`; return; }
    const items = res.data || [];
    const nameOf = (s) => (s?.metadata?.label || s?.name || s?.sessionId || 'Instance');
    const phoneOf = (s) => s?.phone || s?.phoneNumber || s?.user?.phone || null;
    const st = (s) => String(s?.status || s?.connectionStatus || 'offline').toLowerCase();
    const stMeta = { connected: ['Connected', 'green'], connecting: ['Connecting…', 'amber'], qr_ready: ['Waiting for scan', 'amber'], logged_out: ['Logged out', 'red'], conflict: ['Conflict', 'red'], hibernated: ['Parked (eco)', 'blue'] };
    body.innerHTML = `
      <div class="toolbar">
        <span class="cell-soft" style="font-size:12px">Every connected WhatsApp number is an <b>instance</b> — its own chats, automations and permissions. Each row opens as its own WhatsApp UI.</span>
        <button class="btn btn-primary" id="instAdd" style="margin-left:auto">${svgIcon(I.phone)} Connect instance</button>
      </div>
      ${items.length ? `<div class="table-wrap"><table class="tbl">
        <thead><tr><th>Instance</th><th>Phone</th><th>Status</th><th>Id</th><th></th></tr></thead>
        <tbody>${items.map((s) => `
          <tr data-id="${esc(s.sessionId)}">
            <td><div class="cell-main"><span class="avatar t-${(s.sessionId.charCodeAt(0) % 6)}" style="background:linear-gradient(135deg,var(--accent),var(--blue))">${esc(nameOf(s).charAt(0).toUpperCase())}</span>
              <div class="meta"><span class="cell-strong">${esc(nameOf(s))}</span><small>${esc(s.metadata?.notes || '')}</small></div></div></td>
            <td class="mono cell-soft">${esc(phoneOf(s) || '—')}</td>
            <td><span class="inst-status">${chip((stMeta[st(s)] || ['Offline'])[0], (stMeta[st(s)] || [, ''])[1])}</span></td>
            <td class="mono cell-soft" style="max-width:180px;overflow:hidden;text-overflow:ellipsis">${esc(s.sessionId)}</td>
            <td style="white-space:nowrap">
              <button class="btn btn-sm" data-open="${esc(s.sessionId)}" title="Open this instance's WhatsApp UI" style="margin-right:6px">${svgIcon(I.inbox)} Open</button>
              <button class="icon-btn" data-ren="${esc(s.sessionId)}" title="Rename">${svgIcon(I.tpl)}</button>
              ${SAAS.can('admin') ? `<button class="icon-btn" data-del="${esc(s.sessionId)}" title="Disconnect &amp; remove">${svgIcon(I.x)}</button>` : ''}
            </td>
          </tr>`).join('')}</tbody>
      </table></div>`
      : `<div class="card empty">${svgIcon(I.phone)}<strong>No instances yet</strong>Connect your first WhatsApp number — name it, scan the QR, and its chats go live.</div>`}`;

    body.querySelector('#instAdd')?.addEventListener('click', () => { if (SAAS.openPairing) SAAS.openPairing(); else SAAS.openInstance(null, { pair: true }); });
    body.querySelectorAll('[data-open]').forEach((b) => b.addEventListener('click', () => {
      SAAS.openInstance(b.dataset.open);
    }));
    body.querySelectorAll('[data-ren]').forEach((b) => b.addEventListener('click', () => {
      const s = items.find((x) => x.sessionId === b.dataset.ren);
      renameInstanceModal(s, () => paintInstancesTab(body));
    }));
    body.querySelectorAll('[data-del]').forEach((b) => b.addEventListener('click', async () => {
      const s = items.find((x) => x.sessionId === b.dataset.del);
      if (!(await confirmBox(`Disconnect instance “${nameOf(s)}”? Its WhatsApp link is removed; chats stay in history.`, { danger: true, okLabel: 'Disconnect' }))) return;
      const r = await api(`/api/sessions/${encodeURIComponent(s.sessionId)}`, { method: 'DELETE' });
      if (r.ok) { toast('Instance removed', 'info'); paintInstancesTab(body); }
      else toast(r.error || 'Failed', 'err');
    }));
  }

  function renameInstanceModal(s, onDone) {
    const form = el('form', '');
    form.innerHTML = `
      <div class="field"><span>Instance name *</span><input name="label" required value="${esc(s?.metadata?.label || s?.name || '')}" placeholder="Sales Line"></div>
      <div class="field"><span>Notes (optional)</span><input name="notes" value="${esc(s?.metadata?.notes || '')}" placeholder="Owner: Nadia · office hours 9-18"></div>`;
    const foot = el('div', '');
    foot.style.cssText = 'display:flex;gap:9px;justify-content:flex-end';
    const cancel = el('button', 'btn btn-ghost', 'Cancel');
    const save = el('button', 'btn btn-primary', 'Save');
    foot.append(cancel, save);
    cancel.onclick = () => closeModal(false);
    save.onclick = async () => {
      const label = form.querySelector('[name=label]').value.trim();
      if (!label) return;
      const notes = form.querySelector('[name=notes]').value.trim();
      const r = await api(`/api/sessions/${encodeURIComponent(s.sessionId)}/config`, {
        method: 'PATCH',
        body: { metadata: { ...(s.metadata || {}), label, labelEditedManually: true, notes } },
      });
      if (r.ok) { toast('Instance renamed'); closeModal(); onDone?.(); }
      else toast(r.error || 'Rename failed', 'err');
    };
    modal({ title: `Rename — ${esc(s?.metadata?.label || s.sessionId)}`, body: form, foot });
  }

  async function paintApiTab(body) {
    const [keyRes, bs] = await Promise.all([api('/api/hub/settings/api-key'), api('/api/hub/bootstrap')]);
    const masked = keyRes.ok ? keyRes.data.masked : null;
    const origin = location.origin;
    body.innerHTML = `
      <div class="grid grid-2">
        <div class="card">
          <div class="card-title">${svgIcon(I.bolt)} REST API <span class="right"><a href="/api-docs" target="_blank" rel="noopener" style="font-size:11.5px">Open Swagger docs ↗</a></span></div>
          <p class="cell-soft" style="margin:0 0 12px;font-size:12px">One key unlocks the corporate hub <b>and</b> the full 277-endpoint WhatsApp API — for dashboards, plugins and server-to-server calls.</p>
          <div class="key-box">${svgIcon(I.bolt)}<code>${masked || 'no key'}</code></div>
          <div style="display:flex;gap:8px;margin-top:12px;flex-wrap:wrap">
            ${SAAS.can('moderator') ? `<button class="btn" id="keyRotate">${svgIcon(I.refresh)} Rotate key</button>` : ''}
          </div>
          <p class="field-hint" style="margin-top:10px">Send it as <span class="mono">X-API-Key</span> or <span class="mono">Authorization: Bearer …</span> to <span class="mono">/api/v1/*</span>.</p>
        </div>
        <div class="card">
          <div class="card-title">${svgIcon(I.globe)} WordPress plugin</div>
          <p class="cell-soft" style="margin:0 0 12px;font-size:12px">Install <b>WhatsAPI Connect</b> on any WordPress site and run this whole workspace from wp-admin — event templates are designed in the plugin's own <b>Events</b> tab; WooCommerce order alerts, BuddyPress notifications and campaigns fire from there.</p>
          <div class="key-box">${svgIcon(I.link)}<code>${origin}</code></div>
          <p class="field-hint" style="margin:7px 0 12px">Plugin settings → API URL + API key. That's the whole setup.</p>
          <div style="display:flex;gap:8px;flex-wrap:wrap">
            <a class="btn btn-primary" href="/plugin/whatsapi-connect.zip" download>${svgIcon(I.download)} Download plugin (.zip)</a>
            <a class="btn" href="/plugin-preview/" target="_blank" rel="noopener">${svgIcon(I.eye)} Live preview of plugin UI</a>
          </div>
        </div>
      </div>
      <div class="card" style="margin-top:14px">
        <div class="card-title">Quick start — your first API call</div>
        <div class="code-block"><span class="tok-c"># send a WhatsApp message from anywhere (curl)</span>
curl -X POST <span class="tok-s">${origin}/api/v1/messages/send</span> \\
  -H <span class="tok-s">"X-API-Key: YOUR_KEY"</span> \\
  -H <span class="tok-s">"Content-Type: application/json"</span> \\
  -d <span class="tok-s">'{"to":"+8801712345678","body":"Order shipped!"}'</span>

<span class="tok-c"># push a WooCommerce event from the plugin (PHP does this automatically)</span>
curl -X POST <span class="tok-s">${origin}/api/v1/ingest/wordpress</span> \\
  -H <span class="tok-s">"X-API-Key: YOUR_KEY"</span> \\
  -d <span class="tok-s">'{"event":"woocommerce.order.completed","payload":{"to":"+8801712345678","body":"Order #5001 shipped"}}'</span></div>
      </div>`;
    body.querySelector('#keyRotate')?.addEventListener('click', async () => {
      if (!(await confirmBox('Rotate your API key? The old key stops working immediately — update the WordPress plugin and any integrations afterwards.', { danger: true, okLabel: 'Rotate' }))) return;
      const res = await api('/api/hub/settings/api-key/rotate', { method: 'POST' });
      if (res.ok) {
        const newKey = res.data.api_key;
        const body2 = el('div', '');
        body2.innerHTML = `<p style="color:var(--ink-soft);font-size:12.5px;margin:0 0 10px">Copy your new key now — it will not be shown again:</p>
          <div class="key-box">${svgIcon(I.bolt)}<code>${newKey}</code></div>`;
        const foot = el('div', '');
        foot.style.cssText = 'display:flex;gap:9px;justify-content:flex-end';
        const copyBtn = el('button', 'btn btn-primary', `${svgIcon(I.copy)} Copy & close`);
        copyBtn.onclick = async () => { try { await navigator.clipboard.writeText(newKey); toast('New API key copied'); } catch { toast('Copy failed — select it manually', 'err'); } closeModal(); paintApiTab(body); };
        foot.appendChild(copyBtn);
        modal({ title: 'API key rotated', body: body2, foot });
        toast('API key rotated');
      } else toast(res.error || 'Rotation failed', 'err');
    });
  }

  async function paintWebhooksTab(body) {
    const res = await api('/api/hub/webhooks');
    if (!res.ok) { body.innerHTML = `<div class="card empty">${svgIcon(I.warn)}<strong>Webhooks unavailable</strong>${res.error}</div>`; return; }
    const { items, eventTypes } = res.data;
    body.innerHTML = `
      <div class="toolbar">
        <span class="cell-soft" style="font-size:12px">Outbound HTTP events to your systems. Fire-and-forget with 6s timeout.</span>
        <button class="btn btn-primary" id="whAdd" style="margin-left:auto">${svgIcon(I.plus)} Add webhook</button>
      </div>
      <div class="table-wrap"><table class="tbl">
        <thead><tr><th>URL</th><th>Events</th><th>Description</th><th>Status</th><th>Last fired</th><th></th></tr></thead>
        <tbody>${items.map((w) => `
          <tr>
            <td class="mono cell-strong" style="max-width:260px;overflow:hidden;text-overflow:ellipsis">${w.url}</td>
            <td>${(w.events || []).map((e) => chip(e)).join(' ')}</td>
            <td class="cell-soft">${w.description || '—'}</td>
            <td>${w.enabled ? statusChip('active') : statusChip('paused')}</td>
            <td class="cell-soft">${w.last_fired_at ? F().ago(w.last_fired_at) : '—'}${w.last_status ? ` · HTTP ${w.last_status}` : ''}</td>
            <td style="white-space:nowrap">
              <button class="icon-btn" data-test="${w.id}" title="Send test event">${svgIcon(I.bolt)}</button>
              <button class="icon-btn" data-toggle="${w.id}" title="${w.enabled ? 'Disable' : 'Enable'}">${svgIcon(w.enabled ? I.warn : I.check)}</button>
              <button class="icon-btn" data-del="${w.id}" title="Delete">${svgIcon(I.x)}</button>
            </td>
          </tr>`).join('') || '<tr><td colspan="6" class="empty">No webhooks yet</td></tr>'}</tbody>
      </table></div>`;
    body.querySelector('#whAdd').addEventListener('click', () => {
      const form = el('form', '');
      form.innerHTML = `
        <div class="field"><span>URL *</span><input name="url" required placeholder="https://hooks.example.com/whatsapi"></div>
        <div class="field"><span>Events</span><select name="events" multiple size="${Math.min(8, eventTypes.length)}" style="height:auto">
          ${eventTypes.map((e) => `<option value="${e}">${e}</option>`).join('')}</select></div>
        <div class="field"><span>Description</span><input name="description" placeholder="Order pipeline → ERP"></div>`;
      const foot = el('div', '');
      foot.style.cssText = 'display:flex;gap:9px;justify-content:flex-end';
      const cancel = el('button', 'btn btn-ghost', 'Cancel');
      const save = el('button', 'btn btn-primary', 'Create webhook');
      foot.append(cancel, save);
      cancel.onclick = () => closeModal(false);
      save.onclick = async () => {
        const fd = new FormData(form);
        const payload = { url: fd.get('url'), description: fd.get('description'), events: [...(fd.getAll('events') || [])] };
        const r = await api('/api/hub/webhooks', { method: 'POST', body: payload });
        if (r.ok) { toast('Webhook created'); closeModal(); paintWebhooksTab(body); } else toast(r.error || 'Failed', 'err');
      };
      modal({ title: 'New webhook', body: form, foot });
    });
    body.querySelectorAll('[data-test]').forEach((b) => b.addEventListener('click', async () => {
      toast('Sending test event…', 'info');
      const r = await api(`/api/hub/webhooks/${b.dataset.test}/test`, { method: 'POST' });
      if (r.ok) toast(r.data.ok ? `Test delivered — HTTP ${r.data.status}` : `Test failed — ${r.data.note}`, r.data.ok ? 'ok' : 'err', 5000);
      paintWebhooksTab(body);
    }));
    body.querySelectorAll('[data-toggle]').forEach((b) => b.addEventListener('click', async () => {
      const w = items.find((x) => String(x.id) === b.dataset.toggle);
      const r = await api(`/api/hub/webhooks/${w.id}`, { method: 'PATCH', body: { enabled: !w.enabled } });
      if (r.ok) paintWebhooksTab(body);
    }));
    body.querySelectorAll('[data-del]').forEach((b) => b.addEventListener('click', async () => {
      if (!(await confirmBox('Delete this webhook?', { danger: true, okLabel: 'Delete' }))) return;
      const r = await api(`/api/hub/webhooks/${b.dataset.del}`, { method: 'DELETE' });
      if (r.ok) { toast('Webhook deleted', 'info'); paintWebhooksTab(body); }
    }));
  }

  /* ── Plugin & integrations health strip (API & plugin view) ──
     Integration EVENT CONFIG lives in the WordPress plugin (wp-admin →
     WhatsAPI → Events) — the dashboard only shows connection health. */
  async function paintPluginHealth(body) {
    const res = await api('/api/hub/integrations');
    if (!res.ok) { body.innerHTML = `<div class="card empty">${svgIcon(I.warn)}<strong>Plugin health unavailable</strong>${res.error}</div>`; return; }
    const items = res.data.items;
    const plugin = items.find((x) => x.key === 'plugin');
    const google = (key) => items.find((x) => x.key === key);
    const gc = google('google-contacts');
    const gs = google('google-sheets');
    const hs = plugin?.config?.last_handshake ? F().ago(Date.parse(plugin.config.last_handshake)) : null;
    const row = (ok, name, status, action) => `
      <div class="plug-row">
        <span class="led ${ok ? 'on' : ''}"></span>
        <div class="min-width-0"><b>${name}</b><small>${status}</small></div>
        ${action || ''}
      </div>`;
    body.innerHTML = `
      <div class="card" style="margin-top:14px">
        <div class="card-title">${svgIcon(I.globe)} Plugin & integrations health</div>
        <div class="plug-list">
          ${row(!!hs, 'WhatsAPI Connect (WordPress plugin)', hs ? `Handshake ${hs} · v${plugin?.config?.version || '1.3'}` : 'Awaiting first event — install and connect the plugin',
            `<a class="btn btn-sm" href="/plugin/whatsapi-connect.zip" download style="margin-left:auto">${svgIcon(I.download)} Download</a>`)}
          ${row(!!gc?.config?.account_email, 'Google Contacts sync', gc?.config?.account_email ? `Connected as ${esc(gc.config.account_email)}${gc.config?.last_sync_at ? ' · last sync ' + F().ago(Number(gc.config.last_sync_at)) : ''}` : gc?.config?.credentials_configured ? 'Credentials ready — not connected yet' : 'Not set up',
            `<a class="btn btn-sm" href="/app#/contacts?open=contacts" style="margin-left:auto">${svgIcon(I.auto)} Set up</a>`)}
          ${row(!!gs?.config?.account_email, 'Google Sheets sync', gs?.config?.account_email ? `Connected as ${esc(gs.config.account_email)}${gs.config?.spreadsheet_title ? ' · “' + esc(gs.config.spreadsheet_title) + '”' : ''}${gs.config?.last_sync_at ? ' · last sync ' + F().ago(Number(gs.config.last_sync_at)) : ''}` : gs?.config?.credentials_configured ? 'Credentials ready — not connected yet' : 'Not set up',
            `<a class="btn btn-sm" href="/app#/contacts?open=sheets" style="margin-left:auto">${svgIcon(I.auto)} Set up</a>`)}
        </div>
        <div class="integ-note">${svgIcon(I.bolt)}
          <span><b>Event integrations are configured in the WordPress plugin, not here.</b> WooCommerce order alerts, form-builder notifications, BuddyPress, LearnDash and GiveWP templates — plus the sending device and delay for each — are designed in <b>wp-admin → WhatsAPI → Events</b> and stored on this server automatically.</span>
        </div>
      </div>`;
  }

  async function paintProfileTab(body) {
    const u = SAAS.state.bootstrap?.user || {};
    body.innerHTML = `
      <div class="card" style="max-width:520px">
        <div class="card-title">Profile</div>
        <div style="display:flex;gap:14px;align-items:center;margin-bottom:16px">
          <span class="avatar avatar-lg">${(u.name || u.username || '?').charAt(0)}</span>
          <div><div class="cell-strong" style="font-size:15px">${u.name || u.username}</div>
          <div class="cell-soft">${u.email || '—'} · ${(u.role || '').replace('_', ' ')} · ${u.plan || 'free'} plan</div></div>
        </div>
        <div class="field"><span>Display name</span><input id="profName" value="${u.name || u.username || ''}"></div>
        <p class="cell-soft" style="font-size:11.5px">Full account security (password, 2FA, active sessions) lives in the WhatsApp instance UI — <a href="/app/instance" target="_blank" rel="noopener">open it here ↗</a>.</p>
        <div style="display:flex;gap:8px;margin-top:14px">
          <a class="btn" href="/app/instance" target="_blank" rel="noopener">${svgIcon(I.inbox)} Account & security</a>
        </div>
      </div>`;
  }

  /* ═══════════════════════════════════════════════════════════════════════
     ADMIN PANEL (/admin) — operator views share the console components.
     Dashboard (platform KPIs + fleet + team + activity) → team, storage,
     billing, API & plugin, webhooks. Every view is rank 3+. Integration event config belongs to the WordPress plugin (Events tab).
     ═══════════════════════════════════════════════════════════════════════ */

  const ADM_ST = {
    connected: ['Connected', 'green'], connecting: ['Linking…', 'amber'], qr_ready: ['Scan QR', 'amber'],
    logged_out: ['Logged out', 'red'], conflict: ['Conflict', 'red'], hibernated: ['Parked (eco)', 'blue'],
  };
  const stOf = (s) => String(s?.status || s?.connectionStatus || 'offline').toLowerCase();
  const admNameOf = (s) => (s?.metadata?.label || s?.name || s?.sessionId || 'Instance');
  const admPhoneOf = (s) => s?.phone || s?.phoneNumber || s?.user?.phone || null;
  const INST_TONE_ADM = ['a', 'b', 'c', 'd', 'e', 'f'];

  function bytesFmt(n) {
    const v = Number(n || 0);
    if (v >= 1024 ** 3) return (v / 1024 ** 3).toFixed(1) + ' GB';
    if (v >= 1024 ** 2) return (v / 1024 ** 2).toFixed(1) + ' MB';
    return Math.max(0, Math.round(v / 1024)) + ' KB';
  }
  function uptimeFmt(sec) {
    const d = Math.floor(sec / 86400), h = Math.floor((sec % 86400) / 3600), m = Math.floor((sec % 3600) / 60);
    return (d ? `${d}d ` : '') + (h || d ? `${h}h ` : '') + `${m}m`;
  }

  /* ── Admin dashboard: real platform vitals, nothing demo ── */
  async function renderAdminOverview(root) {
    root.innerHTML = `<div class="loading-inline">${svgIcon(I.refresh)}<span>Loading platform…</span></div>`;
    const [bs, sess, stor, sys, act, bill] = await Promise.all([
      api('/api/hub/bootstrap'),
      api('/api/sessions'),
      api('/api/admin/storage'),   /* super admin only — degrades to a hint */
      api('/api/admin/system'),    /* super admin only — degrades to a hint */
      api('/api/hub/activity?limit=8'),
      api('/api/hub/billing'),
    ]);
    if (!bs.ok) { root.innerHTML = `<div class="card empty">${svgIcon(I.warn)}<strong>Dashboard unavailable</strong>${bs.error || ''}</div>`; return; }

    const u = bs.data.user || {};
    const counts = bs.data.counts || {};
    const team = (bs.data.team || []).filter((m) => m.active === 1 || m.active === true);
    const cur = (bill.ok && bill.data?.current) || {};
    const instances = sess.ok ? (sess.data || []) : [];

    /* Fleet split — real statuses from the session manager */
    const fleet = { connected: 0, linking: 0, down: 0 };
    instances.forEach((s) => {
      const st = stOf(s);
      if (st === 'connected') fleet.connected++;
      else if (st === 'connecting' || st === 'qr_ready') fleet.linking++;
      else fleet.down++;
    });
    const latestBackup = stor.ok ? (stor.data?.backups?.latest || null) : null;

    const tile = (icon, label, value, sub, tone = '') =>
      `<div class="adm-tile ${tone}">${svgIcon(icon)}<div><small>${label}</small><b>${value}</b>${sub ? `<span>${sub}</span>` : ''}</div></div>`;

    root.innerHTML = `
      ${viewHead('Admin dashboard', 'Platform vitals, the instance fleet, the team and system health — all live.', '')}
      <div class="adm-tiles">
        ${tile(I.team, 'Team members', F().int(team.length), 'active accounts')}
        ${tile(I.phone, 'Instances', F().int(instances.length), `${fleet.connected} connected · ${fleet.linking} linking`, fleet.connected ? 'good' : (instances.length ? 'warn' : ''))}
        ${tile(I.message, 'Inbox unread', F().int(counts.inbox_unread || 0), 'across every instance')}
        ${tile(I.contacts, 'Contacts', F().int(counts.contacts || 0), 'workspace audience')}
        ${tile(I.auto, 'Automations', F().int(counts.automations || 0), 'enabled flows')}
        <div class="adm-tile" id="admStorageTile">${svgIcon(I.database)}<div><small>Storage used</small><b>${stor.ok ? (stor.data ? bytesFmt(stor.data.totals?.bytes) : 'measuring…') : '—'}</b><span>${stor.ok ? (stor.data ? `${bytesFmt(stor.data.totals?.backupsBytes)} in ${stor.data.backups?.keep || 7} backups` : 'collecting disk usage…') : 'super admin only'}</span></div></div>
      </div>

      <div class="grid grid-8-4 adm-grid">
        <div class="card">
          <div class="card-title">${svgIcon(I.phone)} Instance fleet <a class="card-more" href="#" data-go-console="instances">Console →</a></div>
          ${instances.length ? `<div class="adm-fleet">${instances.slice(0, 6).map((s) => {
            const meta = ADM_ST[stOf(s)] || ['Offline', ''];
            return `<button class="adm-inst" data-inst-go="${encodeURIComponent(s.sessionId)}">
              <span class="inst-av t-${INST_TONE_ADM[String(s.sessionId).charCodeAt(0) % 6]}">${esc(String(admNameOf(s)).charAt(0).toUpperCase())}</span>
              <span class="inst-main"><b>${esc(admNameOf(s))}</b><small>${esc(admPhoneOf(s) || s.sessionId)}</small></span>
              ${chip(meta[0], meta[1])}
            </button>`;
          }).join('')}
          ${instances.length > 6 ? `<div class="adm-more">+ ${instances.length - 6} more — <a href="#" data-go-console="instances">open the console fleet</a></div>` : ''}</div>`
          : `<div class="empty" style="padding:26px">${svgIcon(I.phone)}<strong>No instances yet</strong><small>Pair the first WhatsApp number from the console.</small></div>`}
        </div>

        <div class="card">
          <div class="card-title">${svgIcon(I.shield)} System health</div>
          <div class="adm-sys">
            <div class="adm-sys-row"><small>Server uptime</small><b>${sys.ok ? uptimeFmt(sys.data.uptime) : '—'}</b></div>
            <div class="adm-sys-row"><small>Runtime</small><b>${sys.ok ? `Node ${sys.data.node}` : 'super admin only'}</b></div>
            <div class="adm-sys-row"><small>Memory</small><b>${sys.ok ? `${bytesFmt(sys.data.heapUsed)} heap · ${bytesFmt(sys.data.rss)} rss` : '—'}</b></div>
            <div class="adm-sys-row"><small>Platform</small><b>${sys.ok ? esc(sys.data.platform) : '—'}</b></div>
            <div class="adm-sys-row" id="admBackupRow"><small>Latest backup</small><b>${latestBackup ? esc(String(latestBackup.name).replace(/^backup-/, '').replace('T', ' ').slice(0, 16)) : (stor.ok ? (stor.data ? 'none yet' : 'measuring…') : '—')}</b></div>
            <div class="adm-sys-row"><small>Plan</small><b>${esc(String(cur.plan || 'free').toUpperCase())} · ${cur.session_limit ?? '∞'} instances</b></div>
          </div>
          <div class="adm-actions">
            <a class="btn btn-sm" href="#/storage">${svgIcon(I.database)} Storage</a>
            <a class="btn btn-sm" href="#/billing">${svgIcon(I.billing)} Plans</a>
            <a class="btn btn-sm" href="#/team">${svgIcon(I.team)} Team</a>
          </div>
        </div>
      </div>

      <div class="grid grid-8-4 adm-grid">
        <div class="card">
          <div class="card-title">${svgIcon(I.team)} Team <a class="card-more" href="#/team">Manage →</a></div>
          ${team.length ? `<div class="adm-team">${team.slice(0, 6).map((m) => `
            <div class="adm-member">
              <span class="avatar">${esc(String(m.name || m.username || '?').charAt(0).toUpperCase())}</span>
              <span class="adm-member-meta"><b>${esc(m.name || m.username || '—')}</b><small>${esc(String(m.role || 'user').replace('_', ' '))} · ${m.last_active ? F().ago(m.last_active) : 'never seen'}</small></span>
              ${m.active === 1 || m.active === true ? chip('active', 'green') : chip('pending', 'amber')}
            </div>`).join('')}
            ${team.length > 6 ? `<div class="adm-more">+ ${team.length - 6} more — <a href="#/team">open Team & roles</a></div>` : ''}</div>`
          : `<div class="empty" style="padding:26px">${svgIcon(I.team)}<strong>No members yet</strong><small>Invite teammates and set what each one can do.</small></div>`}
        </div>
        <div class="card">
          <div class="card-title">${svgIcon(I.log)} Latest activity</div>
          <div class="feed ov-feed" id="admFeed"></div>
        </div>
      </div>`;

    /* activity feed — real audit trail */
    const feed = root.querySelector('#admFeed');
    const icons = { campaign: I.campaign, deal: I.check, ticket: I.support, automation: I.auto, warning: I.warn, alert: I.warn, security: I.check, integration: I.globe, contact: I.contacts, webhook: I.link, message: I.message, template: I.tpl };
    if (act.ok && act.data.items.length) {
      act.data.items.slice(0, 7).forEach((a) => {
        feed.appendChild(el('div', 'feed-item',
          `<span class="feed-ico k-${a.kind}">${svgIcon(icons[a.kind] || I.bolt)}</span>
             <div><div class="feed-txt"><span class="actor">${esc(a.actor || 'system')}</span> ${esc(a.action)} <span class="target">${esc(a.target || '')}</span></div>
             <div class="feed-time">${F().ago(a.created_at)}</div></div>`));
      });
    } else feed.innerHTML = `<div class="empty" style="padding:14px">No activity yet</div>`;

    /* interactions — open a WhatsApp instance, or jump into the console */
    root.querySelectorAll('[data-inst-go]').forEach((b) => b.addEventListener('click', () => {
      SAAS.openInstance(decodeURIComponent(b.dataset.instGo));
    }));
    root.querySelectorAll('[data-go-console]').forEach((a) => a.addEventListener('click', (ev) => {
      ev.preventDefault();
      window.location.assign('/app#/' + a.dataset.goConsole);
    }));

    /* Storage tile: on a cold boot the snapshot is still collecting — the
     dashboard rendered instantly above, fill the tile when numbers land. */
    if (stor.ok && !stor.data) fillStorageWhenReady();
  }

  function fillStorageTiles(stor) {
    const tileEl = document.getElementById('admStorageTile');
    if (tileEl && stor?.data) {
      const value = tileEl.querySelector('b');
      const sub = tileEl.querySelector('span');
      if (value) value.textContent = bytesFmt(stor.data.totals?.bytes);
      if (sub) sub.textContent = `${bytesFmt(stor.data.totals?.backupsBytes)} in ${stor.data.backups?.keep || 7} backups`;
    }
    const backupRow = document.getElementById('admBackupRow');
    const latest = stor?.data?.backups?.latest || null;
    if (backupRow) {
      const value = backupRow.querySelector('b');
      if (value) value.textContent = latest ? String(latest.name).replace(/^backup-/, '').replace('T', ' ').slice(0, 16) : 'none yet';
    }
  }

  async function fillStorageWhenReady(attempt = 0) {
    if (!document.getElementById('admStorageTile')) return; /* view moved on */
    const res = await api('/api/admin/storage');
    if (res.ok && res.data) { fillStorageTiles(res); return; }
    if (attempt < 10) setTimeout(() => fillStorageWhenReady(attempt + 1), 2200);
  }

  /* ── Thin admin view wrappers around the shared tab painters ── */
  function renderTeamView(root) {
    root.innerHTML = viewHead('Team & roles', 'Everyone with access to this workspace — roles decide what each member can do.') + '<div id="teamHost"></div>';
    paintTeamTab(root.querySelector('#teamHost'));
  }
  function renderStorageView(root) {
    root.innerHTML = viewHead('Storage & backups', 'Disk footprint, survival snapshots and maintenance — the recovery story.') + '<div id="storageHost"></div>';
    paintStorageTab(root.querySelector('#storageHost'));
  }
  function renderApiPluginView(root) {
    root.innerHTML = viewHead('API & plugin', 'One key for the REST API — and the WordPress plugin that drives it.') + '<div id="apiHost"></div><div id="pluginHealthHost"></div>';
    paintApiTab(root.querySelector('#apiHost'));
    paintPluginHealth(root.querySelector('#pluginHealthHost'));
  }
  function renderWebhooksView(root) {
    root.innerHTML = viewHead('Webhooks', 'Outbound HTTP events to your systems — fire-and-forget with a 6s timeout.') + '<div id="whHost"></div>';
    paintWebhooksTab(root.querySelector('#whHost'));
  }

  /* ── Registrations ── */
  /* /app console */
  window.SAAS.registerView('settings', { label: 'Settings', render: renderSettings });
  window.SAAS.registerView('instances', {
    label: 'Instances',
    minRank: 2,
    render: (root) => {
      root.innerHTML = viewHead('Instances', 'Your WhatsApp fleet — connect, re-link, rename and monitor every number.') + '<div id="instHost"></div>';
      paintInstancesTab(root.querySelector('#instHost'));
    },
    /* Live layer hook: repaint the fleet table when a status change lands. */
    refresh: () => {
      const host = document.getElementById('instHost');
      if (host) paintInstancesTab(host);
    },
  });
  /* /admin panel — every view is admin-rank gated (rank >= 3). */
  window.SAAS.registerView('admin-overview', {
    label: 'Dashboard',
    minRank: 3,
    render: renderAdminOverview,
    refresh: (host) => renderAdminOverview(host || document.getElementById('content')),
  });
  window.SAAS.registerView('team', { label: 'Team & roles', minRank: 3, render: renderTeamView });
  window.SAAS.registerView('storage', { label: 'Storage & backups', minRank: 3, render: renderStorageView });
  window.SAAS.registerView('billing', { label: 'Billing & plans', minRank: 3, render: renderBilling });
  window.SAAS.registerView('api-plugin', { label: 'API & plugin', minRank: 3, render: renderApiPluginView });
  window.SAAS.registerView('webhooks', { label: 'Webhooks', minRank: 3, render: renderWebhooksView });
})();
