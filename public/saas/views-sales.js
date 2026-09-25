/* ═══ Views: Contacts (audience) · Broadcasts · legacy Deals (off-nav) ═══ */

(function () {
  'use strict';
  const { el, svgIcon, I, api, toast, modal, closeModal, confirmBox, viewHead, chip, lifecycleChip, statusChip } = window.SAAS;
  const F = () => window.SAASCharts.fmt;

  const escHtml = window.SAAS.escapeHtml;

  /* ═══════════ CONTACTS ═══════════ */

  const contactState = { q: '', lifecycle: '', tag: '', instance: '', page: 1, items: [], total: 0, hasMore: true, loading: false, selected: new Set(), allSelected: false };

  /* Blob download for selection exports (POST + session auth header). */
  async function downloadSelection(format) {
    const ids = [...contactState.selected];
    if (!ids.length) return toast('Select at least one contact first', 'info');
    try {
      const res = await fetch('/api/hub/contacts/export', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Session-Token': (window.SAAS.state.user?.loginToken || ''),
        },
        body: JSON.stringify({ ids, format }),
      });
      if (!res.ok) {
        let message = 'Export failed';
        try { message = (await res.json())?.message || message; } catch {}
        return toast(message, 'err');
      }
      const blob = await res.blob();
      const name = (String(res.headers.get('content-disposition')).match(/filename="([^"]+)"/) || [])[1] || `contacts.${format}`;
      const a = el('a', '');
      a.href = URL.createObjectURL(blob);
      a.download = name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => { try { URL.revokeObjectURL(a.href); } catch {} }, 5000);
      toast(`Exported ${ids.length} contact(s)`);
    } catch (error) {
      toast(error?.message || 'Export failed', 'err');
    }
  }

  async function renderContacts(root) {
    const canModerate = window.SAAS.can('moderator');
    root.innerHTML = viewHead('Contacts', 'Every customer, lead and prospect across your WhatsApp instances — searchable, tagged, assignable. Sync from instances or Google.',
      `<button class="btn btn-primary" id="cAdd">${svgIcon(I.plus)} Add contact</button>`);
    root.insertAdjacentHTML('beforeend', `
      <div class="toolbar" style="flex-wrap:wrap;gap:8px;">
        <input class="input" id="cQ" placeholder="Search name, phone, company, email…" value="${contactState.q.replace(/"/g, '&quot;')}" style="flex:1;min-width:200px;" />
        <select class="input" id="cLife" style="width:auto">
          <option value="">All lifecycles</option>
          ${['lead', 'prospect', 'customer', 'churned'].map((l) => `<option ${contactState.lifecycle === l ? 'selected' : ''} value="${l}">${l}</option>`).join('')}
        </select>
        <select class="input" id="cTag" style="width:auto">
          <option value="">All tags</option>
          ${['vip', 'wholesale', 'retail', 'new', 'newsletter', 'cart-abandoner', 'b2b', 'high-value', 'repeater', 'event'].map((t) => `<option ${contactState.tag === t ? 'selected' : ''} value="${t}">${t}</option>`).join('')}
        </select>
        <select class="input" id="cInstance" style="width:auto;max-width:210px;" title="Filter by source instance">
          <option value="">All sources</option>
          <option value="manual" ${contactState.instance === 'manual' ? 'selected' : ''}>Manual / imported</option>
        </select>
      </div>
      <div class="toolbar" style="flex-wrap:wrap;gap:8px;margin-top:10px;">
        <button class="btn btn-sm" id="cSyncInstances" title="Pull identity-complete contacts from every WhatsApp instance into the workspace">${svgIcon(I.auto)} Sync from instances</button>
        <button class="btn btn-sm" id="cSheets" title="Google Sheets — true two-way sync over the Sheets API (OAuth), or published-CSV fallback">${svgIcon(I.globe)} Google Sheets</button>
        <button class="btn btn-sm" id="cGoogle" title="Google Contacts — true People API sync (OAuth), or CSV fallback">${svgIcon(I.contacts)} Google Contacts</button>
        <button class="btn btn-sm" id="cApi" title="REST API access for contacts">${svgIcon(I.link)} API</button>
        <span style="flex:1"></span>
        <span class="list-count" id="cCount">…</span>
        <button class="btn btn-sm" id="cExportAll" title="Export the whole workspace">${svgIcon(I.download)} Export all</button>
      </div>
      <div class="bulk-bar" id="cBulkBar" hidden>
        <span class="bulk-count"><b id="cSelCount">0</b>&nbsp;selected</span>
        <button class="btn btn-sm" id="cSelAll" title="Select every contact matching the current filters">Select all</button>
        <button class="btn btn-sm btn-ghost" id="cSelClear">Clear</button>
        <span class="bulk-sep"></span>
        <button class="btn btn-sm" id="cBulkTag">${svgIcon(I.tpl)} Add tag</button>
        <button class="btn btn-sm" id="cExpCsv" title="Flat CSV (Google Sheets friendly)">CSV</button>
        <button class="btn btn-sm" id="cExpGcsv" title="Google Contacts import format">Google CSV</button>
        <button class="btn btn-sm" id="cExpVcf" title="vCard with all fields">vCard</button>
        ${canModerate ? `<button class="btn btn-sm btn-danger" id="cBulkDelete">${svgIcon(I.warn)} Delete</button>` : ''}
      </div>
      <div id="cTable"><div class="skeleton-row skeleton"></div><div class="skeleton-row skeleton"></div><div class="skeleton-row skeleton"></div></div>
    `);

    const q = root.querySelector('#cQ');
    let deb;
    q.addEventListener('input', () => { clearTimeout(deb); deb = setTimeout(() => { contactState.q = q.value; contactState.page = 1; load(); }, 240); });
    root.querySelector('#cLife').addEventListener('change', (ev) => { contactState.lifecycle = ev.target.value; contactState.page = 1; load(); });
    root.querySelector('#cTag').addEventListener('change', (ev) => { contactState.tag = ev.target.value; contactState.page = 1; load(); });
    root.querySelector('#cInstance').addEventListener('change', (ev) => { contactState.instance = ev.target.value; contactState.page = 1; load(); });
    root.querySelector('#cAdd').addEventListener('click', () => editContactModal(null, load));
    root.querySelector('#cSyncInstances').addEventListener('click', () => syncInstancesFlow(load));
    root.querySelector('#cSheets').addEventListener('click', () => googleSheetsModal(load));
    root.querySelector('#cGoogle').addEventListener('click', () => googleContactsModal(load));
    root.querySelector('#cApi').addEventListener('click', () => apiInfoModal());
    root.querySelector('#cExportAll').addEventListener('click', () => {
      const menu = el('div', 'pop pop-menu');
      menu.innerHTML = `
        <button class="pop-item" data-x="csv">${svgIcon(I.download)} CSV — flat (Sheets)</button>
        <button class="pop-item" data-x="gcsv">${svgIcon(I.download)} Google CSV — Contacts import</button>
        <button class="pop-item" data-x="vcf">${svgIcon(I.download)} vCard — all fields</button>`;
      window.SAAS.popover(root.querySelector('#cExportAll'), menu);
      menu.querySelectorAll('[data-x]').forEach((b) => b.addEventListener('click', () => {
        window.SAAS.closePopover();
        if (contactState.selected.size) downloadSelection(b.dataset.x);
        else window.open(`/api/hub/contacts/export?format=${b.dataset.x}`, '_blank');
      }));
    });

    /* deep-link from Settings → Integrations: #/contacts?open=sheets|contacts */
    const openParam = new URLSearchParams((location.hash.split('?')[1] || '')).get('open');
    if (openParam === 'sheets' || openParam === 'contacts') {
      history.replaceState(null, '', location.pathname + '#/contacts');
      setTimeout(() => { openParam === 'sheets' ? googleSheetsModal(load) : googleContactsModal(load); }, 60);
    }

    /* selection wiring */
    const bulkBar = root.querySelector('#cBulkBar');
    const selCount = root.querySelector('#cSelCount');
    function updateBulkBar() {
      const n = contactState.selected.size;
      bulkBar.hidden = n === 0;
      selCount.textContent = F().int(n);
      const selAll = root.querySelector('#cSelAll');
      if (selAll) {
        selAll.textContent = contactState.allSelected ? 'All selected' : `Select all ${F().int(contactState.total || 0)}`;
        selAll.disabled = contactState.allSelected;
      }
      const checkAll = root.querySelector('#cCheckAll');
      if (checkAll) {
        const boxes = [...root.querySelectorAll('[data-check]')];
        checkAll.checked = boxes.length > 0 && boxes.every((b) => b.checked);
        checkAll.indeterminate = boxes.some((b) => b.checked) && !checkAll.checked;
      }
    }
    root.querySelector('#cSelClear').addEventListener('click', () => {
      contactState.selected.clear();
      contactState.allSelected = false;
      root.querySelectorAll('[data-check]').forEach((b) => { b.checked = false; b.closest('tr')?.classList.remove('is-selected'); });
      updateBulkBar();
      updateCount();
    });
    /* Select EVERY contact matching the current filters (not just the loaded
     * page) — the ids come from the ids=1 endpoint, so bulk tag/delete/export
     * operate on the full filtered audience. */
    root.querySelector('#cSelAll').addEventListener('click', async () => {
      const btn = root.querySelector('#cSelAll');
      if (contactState.allSelected) return;
      btn.disabled = true;
      btn.textContent = 'Selecting…';
      const params = new URLSearchParams({ ids: '1' });
      if (contactState.q) params.set('q', contactState.q);
      if (contactState.lifecycle) params.set('lifecycle', contactState.lifecycle);
      if (contactState.tag) params.set('tag', contactState.tag);
      if (contactState.instance) params.set('instance', contactState.instance);
      const res = await api('/api/hub/contacts?' + params);
      btn.disabled = false;
      if (!res.ok) { updateBulkBar(); return toast(res.error || 'Could not select all', 'err'); }
      const ids = res.data.ids || [];
      if (!ids.length) { updateBulkBar(); return toast('No matching contacts', 'info'); }
      ids.forEach((id) => contactState.selected.add(id));
      contactState.allSelected = true;
      updateBulkBar();
      updateCount();
      toast(`Selected all ${F().int(res.data.total || ids.length)} matching contacts`);
    });
    root.querySelector('#cExpCsv').addEventListener('click', () => downloadSelection('csv'));
    root.querySelector('#cExpGcsv').addEventListener('click', () => downloadSelection('gcsv'));
    root.querySelector('#cExpVcf').addEventListener('click', () => downloadSelection('vcf'));
    root.querySelector('#cBulkDelete')?.addEventListener('click', async () => {
      const ids = [...contactState.selected];
      if (!ids.length) return;
      if (!(await confirmBox(`Delete ${ids.length} selected contact(s)? This cannot be undone.`, { danger: true, okLabel: 'Delete' }))) return;
      const res = await api('/api/hub/contacts/bulk-delete', { method: 'POST', body: { ids } });
      if (res.ok) {
        toast(`Deleted ${res.data?.deleted ?? ids.length} contact(s)`, 'info');
        contactState.selected.clear();
        load();
      } else toast(res.error || 'Bulk delete failed', 'err');
    });
    root.querySelector('#cBulkTag').addEventListener('click', () => {
      const ids = [...contactState.selected];
      if (!ids.length) return;
      const form = el('form', '');
      form.innerHTML = `
        <div class="field"><span>Tag to add to ${ids.length} contact(s)</span><input name="tag" class="input" placeholder="e.g. vip" maxlength="30" required></div>
        <p class="field-hint">Existing tags are kept — this adds one more.</p>`;
      const foot = el('div', '');
      foot.style.cssText = 'display:flex;gap:9px;justify-content:flex-end';
      const cancel = el('button', 'btn btn-ghost', 'Cancel');
      const save = el('button', 'btn btn-primary', 'Add tag');
      foot.append(cancel, save);
      cancel.onclick = () => closeModal(false);
      save.onclick = async () => {
        const tag = String(form.tag.value || '').trim();
        if (!tag) return;
        const res = await api('/api/hub/contacts/bulk-tag', { method: 'POST', body: { ids, tag } });
        if (res.ok) { toast(`Tagged ${res.data?.updated ?? ids.length} contact(s)`); closeModal(); load(); }
        else toast(res.error || 'Tag failed', 'err');
      };
      modal({ title: 'Tag selected contacts', body: form, foot });
    });

    loadInstances(root.querySelector('#cInstance'));
    load();

    async function loadInstances(selectEl) {
      try {
        const res = await api('/api/hub/contacts/instances');
        if (!res.ok || !Array.isArray(res.data?.instances)) return;
        for (const row of res.data.instances) {
          const label = `${row.instance} (${row.contacts})`;
          if ([...selectEl.options].some((o) => o.value === row.instance)) continue;
          const opt = document.createElement('option');
          opt.value = row.instance;
          opt.textContent = label.length > 34 ? label.slice(0, 33) + '…' : label;
          if (contactState.instance === row.instance) opt.selected = true;
          selectEl.appendChild(opt);
        }
      } catch {}
    }

    async function load({ append = false } = {}) {
      const box = root.querySelector('#cTable');
      if (contactState.loading) return;
      contactState.loading = true;
      if (!append) {
        contactState.page = 1;
        contactState.items = [];
        contactState.hasMore = true;
        contactState.allSelected = false;
        box.innerHTML = '<div class="skeleton-row skeleton"></div><div class="skeleton-row skeleton"></div><div class="skeleton-row skeleton"></div>';
      } else {
        const sentinel = box.querySelector('#cSentinel');
        if (sentinel) sentinel.innerHTML = '<div class="skeleton-row skeleton"></div>';
      }
      const params = new URLSearchParams({ per_page: 40, page: contactState.page });
      if (contactState.q) params.set('q', contactState.q);
      if (contactState.lifecycle) params.set('lifecycle', contactState.lifecycle);
      if (contactState.tag) params.set('tag', contactState.tag);
      if (contactState.instance) params.set('instance', contactState.instance);
      const res = await api('/api/hub/contacts?' + params);
      contactState.loading = false;
      if (!res.ok) { box.innerHTML = `<div class="card empty">${svgIcon(I.warn)}<strong>Could not load contacts</strong>${res.error || ''}</div>`; return; }
      const { items, total } = res.data;
      contactState.total = total;
      contactState.items = append ? [...contactState.items, ...items] : items;
      contactState.hasMore = contactState.items.length < total;
      if (!contactState.items.length) {
        box.innerHTML = `<div class="card empty">${svgIcon(I.contacts)}<strong>No contacts match</strong>Try clearing filters, sync from your instances, or add your first contact.</div>`;
        updateBulkBar();
        updateCount();
        return;
      }
      paintContactsTable(box);
      updateBulkBar();
      updateCount();
    }

    /* Compact 1-line-per-row table + infinite-scroll sentinel. */
    function contactRowHtml(c) {
      const checked = contactState.selected.has(c.id);
      return `
      <tr class="row-link${checked ? ' is-selected' : ''}" data-id="${c.id}">
        <td class="tbl-check"><input type="checkbox" data-check="${c.id}" ${checked ? 'checked' : ''} aria-label="Select ${escHtml(c.name)}"></td>
        <td class="cell-one"><span class="avatar avatar-sm">${(c.name || '?').charAt(0).toUpperCase()}</span><span class="cell-strong">${escHtml(c.name)}</span></td>
        <td class="mono cell-soft">${escHtml(c.phone)}</td>
        <td>${instanceChip(c.source_instance, c.source)}</td>
        <td>${lifecycleChip(c.lifecycle)}</td>
        <td>${(c.tags || []).slice(0, 2).map((t) => chip(t)).join(' ')}${(c.tags || []).length > 2 ? chip('+' + (c.tags.length - 2)) : ''}</td>
        <td class="cell-soft">${c.last_seen_at ? F().ago(c.last_seen_at) : '—'}</td>
        <td><button class="icon-btn" data-msg="${c.id}" title="Message this contact">${svgIcon(I.send)}</button></td>
      </tr>`;
    }

    function paintContactsTable(box) {
      const allShown = contactState.items.length > 0
        && contactState.items.every((c) => contactState.selected.has(c.id));
      box.innerHTML = `
        <div class="table-wrap"><table class="tbl tbl-compact">
          <thead><tr>
            <th class="tbl-check"><input type="checkbox" id="cCheckAll" ${allShown ? 'checked' : ''} aria-label="Select all loaded contacts" title="Select all loaded"></th>
            <th>Contact</th><th>Phone</th><th>Source</th><th>Lifecycle</th><th>Tags</th><th>Last seen</th><th></th>
          </tr></thead>
          <tbody>${contactState.items.map(contactRowHtml).join('')}</tbody>
        </table></div>
        <div id="cSentinel" class="load-sentinel">${contactState.hasMore ? '<div class="skeleton-row skeleton"></div>' : `<div class="list-end">${F().int(contactState.total)} contacts — end of list</div>`}</div>`;
      const checkAll = box.querySelector('#cCheckAll');
      checkAll?.addEventListener('change', async () => {
        const on = checkAll.checked;
        contactState.items.forEach((c) => {
          if (on) contactState.selected.add(c.id);
          else contactState.selected.delete(c.id);
        });
        if (!on) contactState.allSelected = false;
        paintContactsTable(box);
        updateBulkBar();
        updateCount();
      });
      box.querySelectorAll('[data-check]').forEach((b) => b.addEventListener('change', () => {
        const id = Number(b.dataset.check);
        if (b.checked) contactState.selected.add(id);
        else { contactState.selected.delete(id); contactState.allSelected = false; }
        b.closest('tr')?.classList.toggle('is-selected', b.checked);
        updateBulkBar();
        updateCount();
        const allShownNow = contactState.items.length > 0 && contactState.items.every((c) => contactState.selected.has(c.id));
        const hdr = box.querySelector('#cCheckAll');
        if (hdr) { hdr.checked = allShownNow; hdr.indeterminate = !allShownNow && contactState.items.some((c) => contactState.selected.has(c.id)); }
      }));
      box.querySelectorAll('tr.row-link').forEach((tr) => tr.addEventListener('click', (ev) => {
        if (ev.target.closest('[data-msg]') || ev.target.closest('[data-check]')) return;
        const c = contactState.items.find((x) => String(x.id) === tr.dataset.id);
        if (c) openContactModal(c, load);
      }));
      box.querySelectorAll('[data-msg]').forEach((b) => b.addEventListener('click', (ev) => {
        ev.stopPropagation();
        const c = contactState.items.find((x) => String(x.id) === b.dataset.msg);
        if (c) SAAS.composeMessageModal({ to: c.phone, name: c.name }, load);
      }));
      /* Infinite load: fetch the next page when the sentinel scrolls into view. */
      const sentinel = box.querySelector('#cSentinel');
      if (sentinel && contactState.hasMore) {
        const io = new IntersectionObserver((entries) => {
          if (!entries.some((e) => e.isIntersecting)) return;
          io.disconnect();
          if (contactState.loading || !contactState.hasMore) return;
          contactState.page += 1;
          load({ append: true });
        }, { rootMargin: '400px 0px' });
        io.observe(sentinel);
      }
    }

    function updateCount() {
      const counter = root.querySelector('#cCount');
      if (counter) {
        counter.textContent = contactState.selected.size
          ? `${contactState.selected.size} of ${F().int(contactState.total)} selected`
          : `${F().int(contactState.total)} contacts`;
      }
    }
  }

  function instanceChip(instance, source) {
    if (instance) {
      const short = String(instance).replace(/^session_/, '').slice(0, 12);
      const title = String(instance).replace(/"/g, '&quot;');
      return `<span class="chip chip-green" title="Instance ${title}">${short}</span>`;
    }
    const src = String(source || 'manual');
    const label = src === 'google-sheets' ? 'Sheets' : src === 'google-contacts' ? 'Google' : src === 'whatsapp' ? 'WhatsApp' : src === 'import' ? 'Imported' : 'Manual';
    return `<span class="chip chip-blue" title="${src}">${label}</span>`;
  }

  async function syncInstancesFlow(onDone) {
    const body = el('div', '');
    body.innerHTML = `<p class="cell-soft" style="margin:6px 0 10px">Reading every stored WhatsApp instance's contact directory locally — no messages are sent, nothing touches the WhatsApp network.</p><div id="syncOut" class="cell-soft">Working…</div>`;
    modal({ title: 'Sync contacts from instances', body, foot: el('div') });
    try {
      const res = await api('/api/hub/contacts/sync-instances', { method: 'POST', body: {} });
      const out = document.getElementById('syncOut');
      if (!res.ok) { if (out) out.innerHTML = `<span style="color:#ef6b73">${res.error || 'Sync failed'}</span>`; return; }
      const d = res.data;
      if (out) out.innerHTML = `<b>${d.inserted}</b> new · <b>${d.updated}</b> refreshed across ${d.instances} instance(s).` +
        (Array.isArray(d.perInstance) ? '<div style="margin-top:6px">' + d.perInstance.map((p) => `<div>· ${p.instance}: ${p.contacts || 0}${p.skipped ? ' (' + p.skipped + ')' : ''}</div>`).join('') + '</div>' : '');
      toast(`Instance sync complete — ${d.inserted} new contacts`);
      onDone?.();
    } catch (error) {
      const out = document.getElementById('syncOut');
      if (out) out.innerHTML = `<span style="color:#ef6b73">${error?.message || 'Sync failed'}</span>`;
    }
  }

  /* Google Sheets modal — TRUE Sheets API sync over OAuth (same engine as
   * Google Contacts: hash-skip, managed-row cleanup, batched writes, live
   * progress), with the published-CSV pull kept as the no-setup fallback. */
  function googleSheetsModal(onDone) {
    const body = el('div', '');
    body.innerHTML = '<div class="skeleton-row skeleton"></div>';
    let poll = null;
    const stopPoll = () => { if (poll) { clearInterval(poll); poll = null; } };
    modal({ title: 'Google Sheets sync', body, foot: el('div'), onClose: stopPoll });

    const canModerate = window.SAAS.can('moderator');

    function fmtStats(s) {
      if (!s) return '';
      const bits = [];
      if (s.pulled != null) bits.push(`${s.pulled} pulled`);
      if (s.pulledSkipped) bits.push(`${s.pulledSkipped} unchanged skipped`);
      if (s.pushedNew) bits.push(`${s.pushedNew} appended`);
      if (s.pushedUpdated) bits.push(`${s.pushedUpdated} updated`);
      if (s.deletedRows) bits.push(`${s.deletedRows} rows removed`);
      if (s.headerCreated) bits.push('header created');
      if (s.error) bits.push(`error: ${s.error}`);
      return bits.join(' · ');
    }

    function sheetTargetHtml(status) {
      const sp = status.spreadsheet;
      if (!sp) return `
        <div class="cell-soft" style="margin:6px 0 10px">No spreadsheet selected yet — create one, paste any Google Sheets URL, or pick from the list.</div>`;
      return `
        <a class="gc-account" href="${sp.url}" target="_blank" rel="noopener" style="text-decoration:none">
          ${svgIcon(I.globe)}<div><b>${escHtml(sp.title)}</b><small>${sp.sheetTitle ? escHtml(sp.sheetTitle) + ' · ' : ''}open in Google Sheets ↗</small></div>
        </a>`;
    }

    function render(status) {
      const job = status?.job || {};
      const running = !!job.running;
      const progress = running
        ? `<div class="gc-progress">${svgIcon(I.auto)}<span><b>${escHtml(job.phase)}</b> — pulled ${job.stats?.pulled || 0} · appended ${job.stats?.pushedNew || 0} · updated ${job.stats?.pushedUpdated || 0}${job.stats?.deletedRows ? ` · removed ${job.stats.deletedRows}` : ''}</span></div>`
        : (status.lastSyncStats ? `<div class="gc-progress done">${svgIcon(I.check)}<span>Last sync ${F().ago(status.lastSyncAt)} — ${escHtml(fmtStats(status.lastSyncStats))}</span></div>` : '');

      if (!status.configured) {
        /* ── setup state (credentials are SHARED with Google Contacts) ── */
        body.innerHTML = `
          <p class="cell-soft" style="margin:6px 0 12px">True two-way sync with any Google Sheet over the Sheets API — connect once, then create or pick a spreadsheet and sync with one click.</p>
          <p class="field-hint">This uses the same Google OAuth credentials as <b>Google Contacts</b>${status.credentialsFrom === 'env' ? ' (currently from server env)' : ''}. ${window.SAAS.can('admin') ? 'An admin can set them in the Google Contacts panel (Contacts → Google Contacts), or set GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET in the server env.' : 'Ask an admin to add the Google OAuth credentials (Contacts → Google Contacts panel).'}</p>
          ${csvFallback()}
        `;
        wireFallback();
        return;
      }

      if (!status.connected) {
        /* ── ready to connect ── */
        body.innerHTML = `
          <p class="cell-soft" style="margin:6px 0 12px">Credentials are ready${status.credentialsFrom === 'env' ? ' (from server env)' : status.credentialsFrom === 'contacts' ? ' (shared with Google Contacts)' : ''}. Connect once — you will approve <b>Sheets</b> + <b>Drive file</b> scopes in a popup, and this page detects the connection automatically.</p>
          ${canModerate ? `<button class="btn btn-primary" id="gsConnect">${svgIcon(I.globe)} Connect Google account</button>` : '<p class="field-hint">Ask a moderator or admin to connect the workspace Google account.</p>'}
          <div id="gsOut" class="cell-soft" style="margin-top:10px">Waiting for connection… (polling)</div>
          ${csvFallback()}
        `;
        body.querySelector('#gsConnect')?.addEventListener('click', async () => {
          const out = body.querySelector('#gsOut');
          out.textContent = 'Opening Google consent…';
          const res = await api('/api/hub/gauth/start?service=sheets');
          if (!res.ok) { out.innerHTML = `<span style="color:#ef6b73">${res.error || 'Could not start the flow'}</span>`; return; }
          window.open(res.data.url, '_blank', 'noopener,width=520,height=680');
          out.textContent = 'Complete the approval in the popup — this page updates itself when done.';
        });
        wireFallback();
        if (!poll) poll = setInterval(refresh, 1600);
        return;
      }

      /* ── connected: spreadsheet target + sync controls ── */
      body.innerHTML = `
        <div class="gc-account">${svgIcon(I.contacts)}<div><b>${escHtml(status.account || 'Google account')}</b>${status.accountName ? `<small>${escHtml(status.accountName)}</small>` : ''}<small>${status.lastSyncAt ? 'Last sync ' + F().ago(status.lastSyncAt) : 'Never synced yet'}</small></div></div>
        ${sheetTargetHtml(status)}
        ${progress || ''}
        ${running ? '' : canModerate ? `
        <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:12px">
          <button class="btn btn-primary" id="gsSyncFull">${svgIcon(I.auto)} Sync now — both ways</button>
          <button class="btn btn-sm" id="gsSyncPull" title="Pull sheet rows in without pushing">Pull only</button>
          <button class="btn btn-sm" id="gsSyncPush" title="Push workspace contacts out to the sheet">Push only</button>
          <span style="flex:1"></span>
          <button class="btn btn-sm btn-danger" id="gsDisconnect">Disconnect</button>
        </div>` : ''}
        <div id="gsOut" class="cell-soft" style="margin-top:10px"></div>
        ${canModerate && !running ? `
        <div class="gs-picker">
          <div class="gs-picker-title">Spreadsheet</div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">
            <input id="gsUrl" class="input mono" placeholder="Paste any Google Sheets URL…" style="flex:1;min-width:220px">
            <button class="btn btn-sm" id="gsSet">Use this sheet</button>
            <button class="btn btn-sm" id="gsNew" title="Create a fresh spreadsheet in your Drive">${svgIcon(I.plus)} New</button>
          </div>
          <button class="btn btn-sm btn-ghost" id="gsListBtn" style="margin-top:8px">${svgIcon(I.globe)} Show my synced sheets</button>
          <div id="gsList" class="cell-soft" style="margin-top:8px"></div>
        </div>` : ''}
        <p class="field-hint" style="margin-top:10px">Two-way with last-writer-wins: sheet rows fill and refresh contacts here; contacts edited here since the last sync are pushed out. Rows carry Contact&nbsp;ID + hash markers — deleted contacts remove their sheet rows; the sheet's own columns (Name / Phone / Email…) are adopted as-is.</p>
        ${csvFallback()}
      `;
      const out = body.querySelector('#gsOut');
      const start = async (direction) => {
        out.textContent = 'Starting…';
        const res = await api('/api/hub/gsheets/sync', { method: 'POST', body: { direction } });
        if (!res.ok) { out.innerHTML = `<span style="color:#ef6b73">${res.error || 'Sync failed to start'}</span>`; return; }
        toast(`Google Sheets sync started (${direction})`);
        refresh();
      };
      body.querySelector('#gsSyncFull')?.addEventListener('click', () => start('full'));
      body.querySelector('#gsSyncPull')?.addEventListener('click', () => start('pull'));
      body.querySelector('#gsSyncPush')?.addEventListener('click', () => start('push'));
      body.querySelector('#gsDisconnect')?.addEventListener('click', async () => {
        if (!(await confirmBox('Disconnect Google Sheets? Tokens and the spreadsheet target are forgotten — contacts stay in the workspace.', { danger: true, okLabel: 'Disconnect' }))) return;
        const res = await api('/api/hub/gsheets/disconnect', { method: 'POST', body: {} });
        if (res.ok) { toast('Google Sheets disconnected', 'info'); refresh(); onDone?.(); }
        else toast(res.error || 'Disconnect failed', 'err');
      });
      body.querySelector('#gsSet')?.addEventListener('click', async () => {
        const url = body.querySelector('#gsUrl').value.trim();
        if (!url) { out.textContent = 'Paste a Google Sheets URL first.'; return; }
        out.textContent = 'Checking the sheet…';
        const res = await api('/api/hub/gsheets/spreadsheet', { method: 'POST', body: { url } });
        if (!res.ok) { out.innerHTML = `<span style="color:#ef6b73">${res.error || 'Could not use that sheet'}</span>`; return; }
        toast(`Syncing to “${res.data.spreadsheet.title}” now`);
        refresh();
      });
      body.querySelector('#gsNew')?.addEventListener('click', async () => {
        const name = await window.SAAS.promptModal('New spreadsheet', 'Name it something meaningful — it will appear in your Google Drive.', 'WhatsAPI Contacts');
        if (name == null) return;
        out.textContent = 'Creating in your Drive…';
        const res = await api('/api/hub/gsheets/spreadsheet', { method: 'POST', body: { create: true, name } });
        if (!res.ok) { out.innerHTML = `<span style="color:#ef6b73">${res.error || 'Create failed'}</span>`; return; }
        toast(`“${res.data.spreadsheet.title}” created — ready to sync`);
        refresh();
      });
      body.querySelector('#gsListBtn')?.addEventListener('click', async () => {
        const listEl = body.querySelector('#gsList');
        listEl.textContent = 'Loading…';
        const res = await api('/api/hub/gsheets/list');
        if (!res.ok) { listEl.innerHTML = `<span style="color:#ef6b73">${res.error || 'List failed'}</span>`; return; }
        const items = res.data?.items || [];
        if (!items.length) { listEl.innerHTML = 'No spreadsheets created by this workspace yet — use <b>New</b> or paste any URL.'; return; }
        listEl.innerHTML = items.map((f) => `<button class="pop-item gs-sheet-item" data-id="${escHtml(f.id)}"><span>${svgIcon(I.globe)}</span><span style="min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${escHtml(f.title)}</span></button>`).join('');
        listEl.querySelectorAll('.gs-sheet-item').forEach((b) => b.addEventListener('click', async () => {
          out.textContent = 'Selecting…';
          const r2 = await api('/api/hub/gsheets/spreadsheet', { method: 'POST', body: { id: b.dataset.id } });
          if (!r2.ok) { out.innerHTML = `<span style="color:#ef6b73">${r2.error || 'Select failed'}</span>`; return; }
          toast(`Syncing to “${r2.data.spreadsheet.title}” now`);
          refresh();
        }));
      });
      wireFallback();
      if (running && !poll) poll = setInterval(refresh, 1400);
      else if (!running && poll) { stopPoll(); }
    }

    /* Published-CSV fallback — works with zero setup */
    function csvFallback() {
      return `
        <div class="gc-fallback">
          <div class="gc-fallback-title">No-setup fallback — published CSV</div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">
            <input id="gsCsvUrl" class="input mono" placeholder="https://docs.google.com/…/pub?output=csv" style="flex:1;min-width:220px">
            <button class="btn btn-sm" id="gsPull">Pull rows</button>
            <a class="btn btn-sm" href="/api/hub/contacts/export?format=csv" download>Export CSV</a>
          </div>
          <div id="gsCsvOut" class="cell-soft" style="margin-top:8px"></div>
        </div>`;
    }
    function wireFallback() {
      const input = body.querySelector('#gsCsvUrl');
      const pullBtn = body.querySelector('#gsPull');
      const csvOut = body.querySelector('#gsCsvOut');
      if (!input || !pullBtn) return;
      pullBtn.addEventListener('click', async () => {
        const url = input.value.trim();
        if (!url) { csvOut.textContent = 'Paste the published CSV URL first.'; return; }
        csvOut.textContent = 'Fetching sheet…';
        const res = await api('/api/hub/contacts/sheets-pull', { method: 'POST', body: { url } });
        if (!res.ok) { csvOut.innerHTML = `<span style="color:#ef6b73">${res.error || 'Pull failed'}</span>`; return; }
        csvOut.innerHTML = `<b>${res.data.inserted}</b> new · <b>${res.data.updated}</b> refreshed of ${res.data.parsed} row(s).`;
        toast('Google Sheet pulled');
        onDone?.();
      });
    }

    async function refresh() {
      const res = await api('/api/hub/gsheets/status');
      if (!res.ok) { body.innerHTML = `<p style="color:#ef6b73">${res.error || 'Status unavailable'}</p>`; return; }
      const wasRunning = jobRunningNow;
      jobRunningNow = !!res.data?.job?.running;
      render(res.data);
      if (wasRunning && !jobRunningNow) {
        const st = res.data;
        toast(st.lastSyncStats?.error ? 'Google Sheets sync failed' : `Google Sheets sync done — ${fmtStats(st.lastSyncStats)}`, st.lastSyncStats?.error ? 'err' : 'ok');
        onDone?.();
      }
    }
    let jobRunningNow = false;
    refresh();
  }

  /* Google Contacts modal — TRUE People API sync over OAuth, with CSV as the
   * fallback while credentials are not set up. Polls /gcontacts/status while
   * open so connection (completed in the popup) and sync progress are live. */
  function googleContactsModal(onDone) {
    const body = el('div', '');
    body.innerHTML = '<div class="skeleton-row skeleton"></div>';
    let poll = null;
    const stopPoll = () => { if (poll) { clearInterval(poll); poll = null; } };
    modal({
      title: 'Google Contacts sync',
      body,
      foot: el('div'),
      onClose: stopPoll,
    });

    const isAdmin = window.SAAS.can('admin');
    const canModerate = window.SAAS.can('moderator');

    function fmtStats(s) {
      if (!s) return '';
      const bits = [];
      if (s.pulled != null) bits.push(`${s.pulled} pulled`);
      if (s.pulledSkipped) bits.push(`${s.pulledSkipped} unchanged skipped`);
      if (s.pushedNew) bits.push(`${s.pushedNew} created in Google`);
      if (s.pushedUpdated) bits.push(`${s.pushedUpdated} updated in Google`);
      if (s.recreated) bits.push(`${s.recreated} recreated`);
      if (s.deletedOnGoogle) bits.push(`${s.deletedOnGoogle} removed from Google`);
      if (s.error) bits.push(`error: ${s.error}`);
      return bits.join(' · ');
    }

    function render(status) {
      const job = status?.job || {};
      const running = !!job.running;
      const progress = running
        ? `<div class="gc-progress">${svgIcon(I.auto)}<span><b>${job.phase}</b> — pulled ${job.stats?.pulled || 0} · created ${job.stats?.pushedNew || 0} · updated ${job.stats?.pushedUpdated || 0}${job.stats?.deletedOnGoogle ? ` · removed ${job.stats.deletedOnGoogle}` : ''}</span></div>`
        : (status.lastSyncStats ? `<div class="gc-progress done">${svgIcon(I.check)}<span>Last sync ${F().ago(status.lastSyncAt)} — ${escHtml(fmtStats(status.lastSyncStats))}</span></div>` : '');

      if (!status.configured) {
        /* ── setup state ── */
        body.innerHTML = `
          <p class="cell-soft" style="margin:6px 0 12px">True two-way sync with your Google account over the People API — connect once, then pull Google contacts in and push the workspace out with one click.</p>
          ${isAdmin ? `
          <div class="field"><span>Google OAuth client ID</span><input id="gcCid" class="input mono" placeholder="1234567890-abc.apps.googleusercontent.com"></div>
          <div class="field"><span>Google OAuth client secret</span><input id="gcSecret" class="input mono" type="password" placeholder="GOCSPX-…"></div>
          <p class="field-hint">Create these once in <b>Google Cloud Console → APIs &amp; Services → OAuth client ID</b> (type "Web application"), add redirect URI <b class="mono" id="gcRedirect">…</b>, and enable the <b>Google People API</b>. Or set GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET in the server env instead.</p>
          <button class="btn btn-primary" id="gcSave" style="margin-top:10px">Save credentials</button>
          <div id="gcOut" class="cell-soft" style="margin-top:10px"></div>` : `
          <p class="field-hint">An admin needs to add the Google OAuth credentials first (Settings → or ask your admin). Server env variables GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET also work.</p>`}
          ${csvFallback()}
        `;
        const redirectEl = body.querySelector('#gcRedirect');
        if (redirectEl) redirectEl.textContent = `${location.origin}/api/hub/gauth/callback`;
        body.querySelector('#gcSave')?.addEventListener('click', async () => {
          const out = body.querySelector('#gcOut');
          const client_id = body.querySelector('#gcCid').value.trim();
          const client_secret = body.querySelector('#gcSecret').value.trim();
          if (!client_id || !client_secret) { out.textContent = 'Both fields are required.'; return; }
          out.textContent = 'Saving…';
          const res = await api('/api/hub/gcontacts/config', { method: 'POST', body: { client_id, client_secret } });
          if (res.ok) { toast('Google OAuth credentials saved'); refresh(); }
          else out.innerHTML = `<span style="color:#ef6b73">${res.error || 'Save failed'}</span>`;
        });
        wireFallback();
        return;
      }

      if (!status.connected) {
        /* ── ready to connect ── */
        body.innerHTML = `
          <p class="cell-soft" style="margin:6px 0 12px">Credentials are ready${status.credentialsFrom === 'env' ? ' (from server env)' : ''}. Connect your Google account once — you will approve a <b>contacts</b>-only scope in a popup, and this page will detect the connection automatically.</p>
          ${canModerate ? `<button class="btn btn-primary" id="gcConnect">${svgIcon(I.globe)} Connect Google account</button>` : '<p class="field-hint">Ask a moderator or admin to connect the workspace Google account.</p>'}
          <div id="gcOut" class="cell-soft" style="margin-top:10px">Waiting for connection… (polling)</div>
          ${csvFallback()}
        `;
        body.querySelector('#gcConnect')?.addEventListener('click', async () => {
          const out = body.querySelector('#gcOut');
          out.textContent = 'Opening Google consent…';
          const res = await api('/api/hub/gauth/start');
          if (!res.ok) { out.innerHTML = `<span style="color:#ef6b73">${res.error || 'Could not start the flow'}</span>`; return; }
          window.open(res.data.url, '_blank', 'noopener,width=520,height=680');
          out.textContent = 'Complete the approval in the popup — this page updates itself when done.';
        });
        wireFallback();
        if (!poll) poll = setInterval(refresh, 1600);
        return;
      }

      /* ── connected state ── */
      body.innerHTML = `
        <div class="gc-account">${svgIcon(I.contacts)}<div><b>${escHtml(status.account || 'Google account')}</b>${status.accountName ? `<small>${escHtml(status.accountName)}</small>` : ''}<small>${status.lastSyncAt ? 'Last sync ' + F().ago(status.lastSyncAt) : 'Never synced yet'}</small></div></div>
        ${progress || ''}
        ${running ? '' : canModerate ? `
        <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:12px">
          <button class="btn btn-primary" id="gcSyncFull">${svgIcon(I.auto)} Sync now — both ways</button>
          <button class="btn btn-sm" id="gcSyncPull" title="Pull Google connections in without pushing">Pull only</button>
          <button class="btn btn-sm" id="gcSyncPush" title="Push workspace contacts out to Google">Push only</button>
          <span style="flex:1"></span>
          <button class="btn btn-sm btn-danger" id="gcDisconnect">Disconnect</button>
        </div>` : ''}
        <div id="gcOut" class="cell-soft" style="margin-top:10px"></div>
        <p class="field-hint" style="margin-top:10px">Two-way with last-writer-wins: Google refreshes blank fields; contacts you edited here since the last sync are pushed to Google instead. WhatsApp identity fields (JID, LID, push name, about) ride along in every contact.</p>
        ${csvFallback()}
      `;
      const out = body.querySelector('#gcOut');
      const start = async (direction) => {
        out.textContent = 'Starting…';
        const res = await api('/api/hub/gcontacts/sync', { method: 'POST', body: { direction } });
        if (!res.ok) { out.innerHTML = `<span style="color:#ef6b73">${res.error || 'Sync failed to start'}</span>`; return; }
        toast(`Google sync started (${direction})`);
        refresh();
      };
      body.querySelector('#gcSyncFull')?.addEventListener('click', () => start('full'));
      body.querySelector('#gcSyncPull')?.addEventListener('click', () => start('pull'));
      body.querySelector('#gcSyncPush')?.addEventListener('click', () => start('push'));
      body.querySelector('#gcDisconnect')?.addEventListener('click', async () => {
        if (!(await confirmBox('Disconnect Google Contacts? Tokens and Google linkage are forgotten — contacts stay in the workspace.', { danger: true, okLabel: 'Disconnect' }))) return;
        const res = await api('/api/hub/gcontacts/disconnect', { method: 'POST', body: {} });
        if (res.ok) { toast('Google Contacts disconnected', 'info'); refresh(); onDone?.(); }
        else toast(res.error || 'Disconnect failed', 'err');
      });
      wireFallback();
      if (running && !poll) poll = setInterval(refresh, 1400);
      else if (!running && poll) { stopPoll(); }
    }

    /* CSV fallback (always available while API sync is not connected) */
    function csvFallback() {
      if (jobRunningNow) return '';
      return `
        <div class="gc-fallback">
          <div class="gc-fallback-title">File fallback — no setup needed</div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">
            <input type="file" id="gcFile" class="input" accept=".csv,text/csv" style="max-width:230px" hidden>
            <button class="btn btn-sm" id="gcImportBtn">${svgIcon(I.download)} Import Google CSV</button>
            <a class="btn btn-sm" href="/api/hub/contacts/export?format=vcf" download>Export vCard</a>
            <a class="btn btn-sm" href="/api/hub/contacts/export?format=gcsv" download>Export Google CSV</a>
          </div>
          <div id="gcCsvOut" class="cell-soft" style="margin-top:8px"></div>
        </div>`;
    }
    let jobRunningNow = false;
    function wireFallback() {
      const fileInput = body.querySelector('#gcFile');
      const importBtn = body.querySelector('#gcImportBtn');
      const out = body.querySelector('#gcCsvOut');
      if (!fileInput || !importBtn) return;
      importBtn.addEventListener('click', () => fileInput.click());
      fileInput.addEventListener('change', async () => {
        const file = fileInput?.files?.[0];
        if (!file) return;
        out.textContent = 'Parsing…';
        try {
          const csv = await file.text();
          const res = await api('/api/hub/contacts/import', { method: 'POST', body: { csv, source: 'google-contacts' } });
          if (!res.ok) { out.innerHTML = `<span style="color:#ef6b73">${res.error || 'Import failed'}</span>`; return; }
          out.innerHTML = `<b>${res.data.inserted}</b> new · <b>${res.data.updated}</b> refreshed of ${res.data.parsed} row(s).`;
          toast('Google Contacts imported');
          onDone?.();
        } catch (error) {
          out.innerHTML = `<span style="color:#ef6b73">${error?.message || 'Could not read the file'}</span>`;
        }
      });
    }

    async function refresh() {
      const res = await api('/api/hub/gcontacts/status');
      if (!res.ok) { body.innerHTML = `<p style="color:#ef6b73">${res.error || 'Status unavailable'}</p>`; return; }
      const wasRunning = jobRunningNow;
      jobRunningNow = !!res.data?.job?.running;
      render(res.data);
      if (wasRunning && !jobRunningNow) {
        const st = res.data;
        toast(st.lastSyncStats?.error ? 'Google sync failed' : `Google sync done — ${fmtStats(st.lastSyncStats)}`, st.lastSyncStats?.error ? 'err' : 'ok');
        onDone?.();
      }
    }
    refresh();
  }

  async function apiInfoModal() {
    const body = el('div', '');
    body.innerHTML = '<div class="skeleton-row skeleton"></div>';
    modal({ title: 'Contacts API', body, foot: el('div') });
    const res = await api('/api/hub/contacts/api-info');
    if (!res.ok) { body.innerHTML = `<p style="color:#ef6b73">${res.error || 'Unavailable'}</p>`; return; }
    const d = res.data;
    body.innerHTML = `
      <p class="cell-soft" style="margin:6px 0 10px">Manage contacts programmatically with your API key.</p>
      ${d.apiKey ? `<div class="field"><span>Your API key</span><input class="input mono" readonly value="${d.apiKey}" onclick="this.select()"></div>` : '<p class="field-hint">Ask an admin for the workspace API key.</p>'}
      <div class="field-hint" style="margin:6px 0 10px">Authentication: <span class="mono">${d.auth}</span></div>
      <table class="tbl" style="font-size:12.5px">
        <tbody>${d.endpoints.map((e) => `<tr><td class="mono" style="padding:5px 8px">${e.method}</td><td class="mono" style="padding:5px 8px">${e.path}</td><td class="cell-soft" style="padding:5px 8px">${e.note}</td></tr>`).join('')}</tbody>
      </table>`;
  }

  /* Contact detail — opens directly on row click (no popover hop).
   * Google-Contacts-style: compact hero + grouped icon/label/value rows,
   * with Edit/Message/Delete in the footer. */
  function openContactModal(c, onChange) {
    const rows = (entries) => (entries || [])
      .filter((entry) => entry && entry[2] !== null && entry[2] !== undefined && String(entry[2]) !== '')
      .map(([icon, label, value]) => `
        <div class="cd-row">
          <span class="cd-ico">${svgIcon(icon)}</span>
          <div class="cd-main">
            <span class="cd-label">${label}</span>
            <span class="cd-value">${value}</span>
          </div>
        </div>`).join('');

    const contactRows = rows([
      [I.phone, 'Phone', `<span class="mono">${escHtml(c.phone)}</span>`, false],
      c.wa_is_business ? [I.whatsapp, 'Account', 'WhatsApp Business'] : null,
      c.company ? [I.briefcase, 'Company', escHtml(c.company) + (c.org_title ? ` · ${escHtml(c.org_title)}` : '')] : null,
      c.email ? [I.inbox, 'Email', escHtml(c.email)] : null,
      c.website ? [I.globe, 'Website', escHtml(c.website)] : null,
      c.birthday ? [I.calendar, 'Birthday', escHtml(c.birthday)] : null,
    ]);
    const address = [c.address_street, c.address_city, c.address_region, c.address_postcode, c.address_country].filter(Boolean).join(', ');
    const addressRows = address ? rows([[I.location, 'Address', escHtml(address)]]) : '';
    const waRows = rows([
      c.wa_push_name ? [I.whatsapp, 'Push name', escHtml(c.wa_push_name)] : null,
      c.wa_verified_name ? [I.whatsapp, 'Business name', escHtml(c.wa_verified_name)] : null,
      c.wa_about ? [I.info, 'About', escHtml(String(c.wa_about).slice(0, 100))] : null,
      c.wa_jid ? [I.link, 'JID', `<span class="mono">${escHtml(String(c.wa_jid).slice(0, 30))}</span>`, false] : null,
      c.wa_lid ? [I.link, 'LID', `<span class="mono">${escHtml(String(c.wa_lid).slice(0, 24))}</span>`, false] : null,
    ]);
    const crmRows = rows([
      [I.chart, 'Lifecycle', escHtml(c.lifecycle || 'lead')],
      c.owner ? [I.contacts, 'Owner', escHtml(c.owner)] : null,
      c.score ? [I.chart, 'Score', String(c.score)] : null,
      [I.clock, 'Last seen', c.last_seen_at ? `${F().ago(c.last_seen_at)}` : '—'],
    ]);
    const notesRows = c.notes ? rows([[I.note, 'Notes', escHtml(String(c.notes).slice(0, 400))]]) : '';
    const sourceLabel = c.source_instance
      ? `Instance ${String(c.source_instance).replace(/^session_/, '').slice(0, 14)}`
      : (c.source || 'manual');

    const body = el('div', 'cd');
    body.innerHTML = `
      <div class="cd-hero">
        <span class="avatar cd-avatar">${(c.name || '?').charAt(0).toUpperCase()}</span>
        <div class="cd-hero-main">
          <div class="cd-name">${escHtml(c.name)}</div>
          <div class="cd-sub">
            ${lifecycleChip(c.lifecycle)}
            ${c.nickname && c.nickname !== c.name ? `<span class="cd-nick">“${escHtml(c.nickname)}”</span>` : ''}
            <span class="cd-src">${escHtml(sourceLabel)}</span>
          </div>
          ${(c.tags || []).length ? `<div class="cd-tags">${c.tags.map((t) => chip(t)).join('')}</div>` : ''}
        </div>
      </div>
      ${contactRows ? `<div class="cd-group"><div class="cd-group-title">Contact</div>${contactRows}</div>` : ''}
      ${waRows ? `<div class="cd-group"><div class="cd-group-title">WhatsApp</div>${waRows}</div>` : ''}
      ${addressRows ? `<div class="cd-group"><div class="cd-group-title">Address</div>${addressRows}</div>` : ''}
      ${crmRows ? `<div class="cd-group"><div class="cd-group-title">CRM</div>${crmRows}</div>` : ''}
      ${notesRows ? `<div class="cd-group"><div class="cd-group-title">Notes</div>${notesRows}</div>` : ''}`;

    const foot = el('div', '');
    foot.style.cssText = 'display:flex;gap:9px;justify-content:flex-end;flex-wrap:wrap';
    if (window.SAAS.can('moderator')) {
      const del = el('button', 'btn btn-danger', 'Delete');
      del.onclick = async () => {
        if (!(await confirmBox(`Delete “${c.name}”? This cannot be undone.`, { danger: true, okLabel: 'Delete' }))) return;
        const res = await api(`/api/hub/contacts/${c.id}`, { method: 'DELETE' });
        if (res.ok) { toast('Contact deleted', 'info'); closeModal(); onChange?.(); } else toast(res.error || 'Delete failed', 'err');
      };
      foot.appendChild(del);
    }
    const edit = el('button', 'btn', `${svgIcon(I.tpl)} Edit`);
    edit.onclick = () => { closeModal(false); editContactModal(c, onChange); };
    const msg = el('button', 'btn btn-primary', `${svgIcon(I.send)} Message`);
    msg.onclick = () => { closeModal(false); SAAS.composeMessageModal({ to: c.phone, name: c.name }); };
    foot.append(edit, msg);
    modal({ title: c.name, body, foot });
  }
  window.SAAS.openContactModal = openContactModal;

  /* Compact Google-style contact editor. Core fields only (name, phone,
   * email); everything else hides behind an "Add more info" repeater — a
   * field type appears as a labelled row once added, and removes with ×.
   * The WhatsApp identity rides along as a read-only chip strip. */
  function editContactModal(c, onDone) {
    const isNew = !c;
    const val = (k) => (c?.[k] == null ? '' : String(c[k]));
    const bday = val('birthday');

    /* field groups revealed by "Add more info" */
    const GROUPS = [
      { id: 'org', label: 'Organization', fields: [
        ['company', 'Company', 'Acme Inc', 'text'],
        ['org_title', 'Job title', 'Head of Ops', 'text'],
        ['org_department', 'Department', 'Operations', 'text'],
      ] },
      { id: 'website', label: 'Website', fields: [['website', 'Website', 'https://…', 'text']] },
      { id: 'birthday', label: 'Birthday', fields: [['birthday', 'Birthday', '', 'date']] },
      { id: 'address', label: 'Address', fields: [
        ['address_street', 'Street', '1 Main St', 'text'],
        ['address_city', 'City', 'Austin', 'text'],
        ['address_region', 'Region / State', 'TX', 'text'],
        ['address_postcode', 'Postal code', '78701', 'text'],
        ['address_country', 'Country', 'USA', 'text'],
      ] },
      { id: 'notes', label: 'Notes', fields: [['notes', 'Notes', 'Anything worth remembering…', 'textarea']] },
      { id: 'namedetails', label: 'Name details', fields: [
        ['nickname', 'Nickname', c?.wa_push_name || 'JC', 'text'],
        ['middle_name', 'Middle name', 'Q.', 'text'],
        ['name_prefix', 'Prefix', 'Dr.', 'text'],
        ['name_suffix', 'Suffix', 'Jr.', 'text'],
        ['name', 'Display name', val('name') || 'Jane Cooper', 'text'],
      ] },
      { id: 'crm', label: 'CRM', fields: [
        ['lifecycle', 'Lifecycle', '', 'lifecycle'],
        ['score', 'Score (0–100)', '', 'score'],
        ['owner', 'Owner', 'Assign to…', 'text'],
        ['tags', 'Tags (comma separated)', 'vip, wholesale', 'text'],
      ] },
    ];
    const groupHasValue = (g) => g.fields.some(([k]) => (k === 'tags' ? (c?.tags || []).length : (k === 'lifecycle' ? c?.lifecycle : val(k))));

    const form = el('form', '');
    form.innerHTML = `
      <div class="ce-grid">
        <label class="field"><span>First name</span><input name="given_name" value="${val('given_name').replace(/"/g, '&quot;')}" placeholder="Jane"></label>
        <label class="field"><span>Last name</span><input name="family_name" value="${val('family_name').replace(/"/g, '&quot;')}" placeholder="Cooper"></label>
      </div>
      <div class="ce-grid" style="margin-top:10px">
        <label class="field"><span>Phone (WhatsApp) *</span><input name="phone" required class="mono" value="${val('phone')}" placeholder="+88017…" ${isNew ? '' : 'title="Phone is the contact key — changing it re-keys the row on save"'}></label>
        <label class="field"><span>Email</span><input name="email" type="email" value="${val('email').replace(/"/g, '&quot;')}" placeholder="jane@co.com"></label>
      </div>
      <div id="ceGroups"></div>
      <button type="button" class="ce-add" id="ceAdd">${svgIcon(I.plus)} Add more info</button>
      ${!isNew && (c.wa_jid || c.wa_lid || c.wa_push_name || c.wa_about || c.wa_is_business || c.wa_verified_name) ? `
      <div class="ce-wa">${svgIcon(I.whatsapp)}
        ${c.wa_push_name ? `<span>push name <b>${escHtml(c.wa_push_name)}</b></span>` : ''}
        ${c.wa_verified_name ? `<span>business <b>${escHtml(c.wa_verified_name)}</b></span>` : ''}
        ${c.wa_about ? `<span>about <b>${escHtml(String(c.wa_about).slice(0, 60))}</b></span>` : ''}
        ${c.wa_jid ? `<span class="mono" title="JID">${escHtml(String(c.wa_jid).slice(0, 24))}</span>` : ''}
        ${c.wa_lid ? `<span class="mono" title="LID">${escHtml(String(c.wa_lid).slice(0, 18))}</span>` : ''}
        <span style="flex:1"></span><small>synced from instances — read-only</small>
      </div>` : ''}`;

    const groupsHost = form.querySelector('#ceGroups');
    const removed = new Set();

    function groupHtml(g) {
      return `<div class="form-section" data-gh="${g.id}"><span>${g.label}</span>
        <button type="button" class="ce-remove" data-gr="${g.id}" title="Remove ${g.label}">${svgIcon(I.x)}</button></div>
        ${g.id === 'crm' ? `
        <div class="ce-grid">
          <label class="field"><span>Lifecycle</span><select name="lifecycle">
            ${['lead', 'prospect', 'customer', 'churned'].map((l) => `<option ${(c?.lifecycle || 'lead') === l ? 'selected' : ''}>${l}</option>`).join('')}
          </select></label>
          <label class="field"><span>Score (0–100)</span><input name="score" type="number" min="0" max="100" value="${c?.score ?? 0}"></label>
        </div>
        <div class="ce-grid" style="margin-top:8px">
          <label class="field"><span>Owner</span><input name="owner" value="${val('owner').replace(/"/g, '&quot;')}" placeholder="Assign to…"></label>
          <label class="field"><span>Tags (comma separated)</span><input name="tags" value="${(c?.tags || []).join(', ')}" placeholder="vip, wholesale"></label>
        </div>` : `
        <div class="ce-grid">
          ${g.fields.map(([k, label, ph, type]) => {
            if (type === 'date') return `<label class="field"><span>${label}</span><input name="${k}" type="date" value="${/^\d{4}-\d{2}-\d{2}$/.test(bday) ? bday : ''}" title="${bday && !/^\d{4}-\d{2}-\d{2}$/.test(bday) ? 'Stored as ' + escHtml(bday) + ' (month-day only) — pick a date to add the year' : ''}"></label>`;
            if (type === 'textarea') return `<label class="field" style="grid-column:1/-1"><span>${label}</span><textarea name="${k}" rows="2" placeholder="${ph}">${escHtml(val(k))}</textarea></label>`;
            return `<label class="field"><span>${label}</span><input name="${k}" value="${val(k).replace(/"/g, '&quot;')}" placeholder="${escHtml(ph)}"></label>`;
          }).join('')}
        </div>`}`;
    }
    function paintGroups() {
      groupsHost.innerHTML = [...shownGroups]
        .map((id) => GROUPS.find((g) => g.id === id))
        .filter(Boolean)
        .map(groupHtml)
        .join('');
      groupsHost.querySelectorAll('[data-gr]').forEach((b) => b.addEventListener('click', () => {
        removed.add(b.dataset.gr);
        shownGroups.delete(b.dataset.gr);
        paintGroups();
      }));
    }
    const shownGroups = new Set(GROUPS.filter(groupHasValue).map((g) => g.id));
    paintGroups();

    form.querySelector('#ceAdd').addEventListener('click', (ev) => {
      const available = GROUPS.filter((g) => !shownGroups.has(g.id));
      if (!available.length) { toast('Every field type is already shown', 'info'); return; }
      const menu = el('div', 'pop pop-menu');
      menu.innerHTML = '<div class="ce-menu-title">Add field</div>' +
        available.map((g) => `<button type="button" class="pop-item" data-g="${g.id}">${svgIcon(I.plus)} ${g.label}</button>`).join('');
      window.SAAS.popover(ev.currentTarget, menu);
      menu.querySelectorAll('[data-g]').forEach((b) => b.addEventListener('click', () => {
        window.SAAS.closePopover();
        shownGroups.add(b.dataset.g);
        removed.delete(b.dataset.g);
        paintGroups();
        groupsHost.querySelector(`[data-gh="${b.dataset.g}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      }));
    });

    const foot = el('div', '');
    foot.style.cssText = 'display:flex;gap:9px;justify-content:flex-end;flex-wrap:wrap';
    if (!isNew && window.SAAS.can('moderator')) {
      const del = el('button', 'btn btn-danger', 'Delete');
      del.onclick = async () => {
        if (!(await confirmBox(`Delete “${c.name}”? This cannot be undone.`, { danger: true, okLabel: 'Delete' }))) return;
        const res = await api(`/api/hub/contacts/${c.id}`, { method: 'DELETE' });
        if (res.ok) { toast('Contact deleted', 'info'); closeModal(); onDone?.(); } else toast(res.error || 'Delete failed', 'err');
      };
      foot.appendChild(del);
    }
    const cancel = el('button', 'btn btn-ghost', 'Cancel');
    const save = el('button', 'btn btn-primary', isNew ? 'Create contact' : 'Save changes');
    foot.append(cancel, save);
    cancel.onclick = () => closeModal(false);
    save.onclick = async () => {
      const fd = new FormData(form);
      const data = {};
      /* only visible fields are sent — hidden ones keep their stored value */
      const visible = new Set(['given_name', 'family_name', 'phone', 'email']);
      [...shownGroups].forEach((id) => {
        const g = GROUPS.find((x) => x.id === id);
        g.fields.forEach(([k]) => visible.add(k));
      });
      for (const k of visible) {
        if (k === 'tags') continue;
        const v = fd.get(k);
        if (v !== null) data[k] = String(v);
      }
      /* removed groups clear their fields */
      for (const id of removed) {
        const g = GROUPS.find((x) => x.id === id);
        g.fields.forEach(([k]) => { data[k] = ''; });
      }
      /* CRM fields only ride along when the group is visible (hidden ≠ cleared) */
      if (shownGroups.has('crm')) {
        data.tags = String(fd.get('tags') || '').split(',').map((t) => t.trim()).filter(Boolean);
        data.score = parseInt(fd.get('score'), 10) || 0;
      } else {
        delete data.tags; delete data.score; delete data.lifecycle; delete data.owner;
      }
      if (!String(data.phone || '').trim()) { toast('Phone is required', 'err'); return; }
      /* display name: keep stored, else derive, else fall back to first+last */
      const derived = [data.given_name, data.family_name].filter(Boolean).join(' ').trim();
      if (data.name == null || String(data.name).trim() === '') data.name = (c?.name && !isNew ? c.name : '') || derived || data.phone;
      const res = isNew
        ? await api('/api/hub/contacts', { method: 'POST', body: data })
        : await api(`/api/hub/contacts/${c.id}`, { method: 'PATCH', body: data });
      if (res.ok) { toast(isNew ? 'Contact created' : 'Contact updated'); closeModal(); onDone?.(); }
      else toast(res.error || 'Save failed', 'err');
    };
    modal({ title: isNew ? 'New contact' : `Edit — ${c.name}`, body: form, foot });
  }
  window.SAAS.editContactModal = editContactModal;

  /* ═══════════ DEALS / PIPELINE ═══════════ */

  const STAGE_DEFS = [
    ['new', 'New'], ['qualified', 'Qualified'], ['proposal', 'Proposal'],
    ['negotiation', 'Negotiation'], ['won', 'Won'], ['lost', 'Lost'],
  ];

  function dealPopover(deal, anchor, onChange) {
    const body = el('div', '');
    body.appendChild(el('div', 'pop-title', `${svgIcon(I.deal)} ${deal.title}`));
    const kv = el('dl', 'pop-kv');
    kv.innerHTML = `
      <dt>Value</dt><dd>${F().money(deal.value)}</dd>
      <dt>Stage</dt><dd>${deal.stage}</dd>
      <dt>Probability</dt><dd>${deal.probability}%</dd>
      <dt>Contact</dt><dd>${deal.contact_name || '—'}</dd>
      <dt>Owner</dt><dd>${deal.owner || '—'}</dd>
      <dt>Close date</dt><dd>${deal.close_date ? F().day(new Date(deal.close_date).toISOString().slice(0, 10)) : '—'}</dd>`;
    body.appendChild(kv);
    const nextStage = { new: 'qualified', qualified: 'proposal', proposal: 'negotiation', negotiation: 'won' }[deal.stage];
    const actions = el('div', '');
    actions.style.cssText = 'display:flex;gap:7px;margin-top:12px;flex-wrap:wrap';
    if (nextStage) {
      const adv = el('button', 'btn btn-sm btn-primary', `${svgIcon(I.arrowRight)} → ${nextStage}`);
      adv.onclick = async () => {
        SAAS.closePopover();
        const res = await api(`/api/hub/deals/${deal.id}`, { method: 'PATCH', body: { stage: nextStage } });
        if (res.ok) { toast(`Deal moved to ${nextStage}`); onChange?.(); } else toast(res.error || 'Failed', 'err');
      };
      actions.appendChild(adv);
    }
    if (deal.stage !== 'won' && deal.stage !== 'lost') {
      const lost = el('button', 'btn btn-sm btn-danger', 'Mark lost');
      lost.onclick = async () => {
        SAAS.closePopover();
        const res = await api(`/api/hub/deals/${deal.id}`, { method: 'PATCH', body: { stage: 'lost' } });
        if (res.ok) { toast('Deal marked lost', 'info'); onChange?.(); }
      };
      actions.appendChild(lost);
    }
    const edit = el('button', 'btn btn-sm', 'Edit');
    edit.onclick = () => { SAAS.closePopover(); editDealModal(deal, null, onChange); };
    actions.appendChild(edit);
    body.appendChild(actions);
    SAAS.popover(anchor, body, { alignRight: true });
  }

  function editDealModal(deal, presetContact, onDone) {
    const isNew = !deal;
    const form = el('form', '');
    form.innerHTML = `
      <div class="field"><span>Title *</span><input name="title" required value="${deal?.title || ''}" placeholder="Business plan — annual"></div>
      <div class="field-row">
        <label class="field"><span>Value (USD) *</span><input name="value" type="number" min="0" required value="${deal?.value ?? 500}"></label>
        <label class="field"><span>Stage</span><select name="stage">
          ${STAGE_DEFS.map(([id, label]) => `<option value="${id}" ${(deal?.stage || 'new') === id ? 'selected' : ''}>${label}</option>`).join('')}
        </select></label>
      </div>
      <div class="field-row">
        <label class="field"><span>Contact *</span><input name="contact_id" required value="${deal?.contact_id || presetContact?.id || ''}" placeholder="Contact id (see Contacts)"></label>
        <label class="field"><span>Owner</span><input name="owner" value="${deal?.owner || ''}" placeholder="Owner name"></label>
      </div>
      <div class="field"><span>Close date</span><input name="close_date" type="date" value="${deal?.close_date ? new Date(deal.close_date).toISOString().slice(0, 10) : ''}"></div>
      ${presetContact ? `<p class="field-hint">Linked to ${presetContact.name} · ${presetContact.phone}</p>` : '<p class="field-hint">Tip: open a contact and use “New deal” to link automatically.</p>'}`;
    const foot = el('div', '');
    foot.style.cssText = 'display:flex;gap:9px;justify-content:flex-end';
    if (!isNew) {
      const del = el('button', 'btn btn-danger', 'Delete');
      del.onclick = async () => {
        if (!(await confirmBox(`Delete deal “${deal.title}”? This cannot be undone.`, { danger: true, okLabel: 'Delete' }))) return;
        const res = await api(`/api/hub/deals/${deal.id}`, { method: 'DELETE' });
        if (res.ok) { toast('Deal deleted', 'info'); closeModal(); onDone?.(); } else toast(res.error || 'Delete failed', 'err');
      };
      foot.appendChild(del);
    }
    const cancel = el('button', 'btn btn-ghost', 'Cancel');
    const save = el('button', 'btn btn-primary', isNew ? 'Create deal' : 'Save deal');
    foot.append(cancel, save);
    cancel.onclick = () => closeModal(false);
    save.onclick = async () => {
      const data = Object.fromEntries(new FormData(form));
      const res = isNew
        ? await api('/api/hub/deals', { method: 'POST', body: data })
        : await api(`/api/hub/deals/${deal.id}`, { method: 'PATCH', body: data });
      if (res.ok) { toast(isNew ? 'Deal created' : 'Deal updated'); closeModal(); onDone?.(); }
      else toast(res.error || 'Save failed', 'err');
    };
    modal({ title: isNew ? 'New deal' : `Edit — ${deal.title}`, body: form, foot });
  }

  /* ═══════════ CAMPAIGNS ═══════════ */

  async function renderCampaigns(root) {
    root.innerHTML = viewHead('Broadcasts', 'Send to many at once — audience, delivery and replies, live per broadcast.',
      `<button class="btn btn-primary" id="cmpAdd">${svgIcon(I.plus)} New broadcast</button>`) +
      `<div id="cmpList"><div class="skeleton-row skeleton"></div><div class="skeleton-row skeleton"></div></div>`;
    root.querySelector('#cmpAdd').addEventListener('click', () => editCampaignModal(null, load));

    async function load() {
      const res = await api('/api/hub/campaigns');
      const box = root.querySelector('#cmpList');
      if (!res.ok) { box.innerHTML = `<div class="card empty">${svgIcon(I.warn)}<strong>Broadcasts unavailable</strong>${res.error || ''}</div>`; return; }
      const items = res.data.items;
      box.innerHTML = items.length ? `
        <div class="table-wrap"><table class="tbl">
          <thead><tr><th>Broadcast</th><th>Status</th><th class="num">Audience</th><th class="num">Sent</th><th class="num">Delivered</th><th class="num">Read</th><th class="num">Replied</th><th></th></tr></thead>
          <tbody>${items.map((c) => {
            const progress = c.audience_size ? Math.min(100, Math.round(c.sent / c.audience_size * 100)) : 0;
            return `<tr class="row-link" data-id="${c.id}">
              <td><div class="cell-main"><span class="feed-ico k-campaign" style="border-radius:9px">${svgIcon(I.campaign)}</span><div class="meta"><span class="cell-strong">${escHtml(c.name)}</span><small>${escHtml(c.type)} · ${escHtml(c.audience || 'All contacts')}</small>${c.status === 'running' ? `<span class="cell-soft" style="display:block;margin-top:3px">${progress}% sent</span>` : ''}</div></div></td>
              <td>${statusChip(c.status)}</td>
              <td class="num">${F().compact(c.audience_size)}</td>
              <td class="num">${F().compact(c.sent)}</td>
              <td class="num">${F().compact(c.delivered)}</td>
              <td class="num">${F().compact(c.read_count)}</td>
              <td class="num cell-strong">${F().compact(c.replied)}</td>
              <td>${c.status === 'running' || c.status === 'paused' ? `<button class="icon-btn" data-toggle="${c.id}" title="${c.status === 'running' ? 'Pause broadcast' : 'Resume broadcast'}">${c.status === 'running' ? '<svg viewBox="0 0 24 24" width="15" height="15"><path d="M7 5h4v14H7V5Zm6 0h4v14h-4V5Z"/></svg>' : '<svg viewBox="0 0 24 24" width="15" height="15"><path d="M8 5l11 7-11 7V5Z"/></svg>'}</button>` : ''}</td>
            </tr>`;
          }).join('')}</tbody>
        </table></div>` : `<div class="card empty">${svgIcon(I.campaign)}<strong>No broadcasts yet</strong><small>Create one, pick a template and an audience, and launch it through a connected instance.</small></div>`;
      box.querySelectorAll('tr.row-link').forEach((tr) => tr.addEventListener('click', (ev) => {
        if (ev.target.closest('[data-toggle]')) return;
        const c = items.find((x) => String(x.id) === tr.dataset.id);
        if (c) campaignDetailModal(c, load);
      }));
      box.querySelectorAll('[data-toggle]').forEach((b) => b.addEventListener('click', async (ev) => {
        ev.stopPropagation();
        const c = items.find((x) => String(x.id) === b.dataset.toggle);
        const action = c.status === 'running' ? 'pause' : 'launch';
        const res = await api(`/api/hub/campaigns/${c.id}`, { method: 'PATCH', body: { action } });
        if (res.ok) {
          toast(action === 'pause' ? 'Broadcast paused' : `Broadcast sending — ${res.data.recipients || 0} recipients, paced for safety`);
          load();
        } else toast(res.error || 'Failed', 'err');
      }));
    }

    /* While any broadcast is running, refresh the list so progress, receipts
     * and replies update live (stops itself when nothing is running). */
    let pollTimer = null;
    let polls = 0;
    const pollRunning = async () => {
      if (pollTimer) clearTimeout(pollTimer);
      if (!root.isConnected || polls > 360) return;   /* cap: 30 min at 5s */
      const res = await api('/api/hub/campaigns?status=running');
      if (res.ok && res.data.items.length) { polls += 1; load(); pollTimer = setTimeout(pollRunning, 5000); }
      else { polls = 0; }
    };
    (async () => { const r = await api('/api/hub/campaigns?status=running'); if (r.ok && r.data.items.length) pollRunning(); })();
    root.addEventListener('click', (ev) => {
      if (ev.target.closest('[data-toggle]')) { clearTimeout(pollTimer); pollTimer = setTimeout(pollRunning, 3000); }
    });
    load();
  }

  function campaignDetailModal(c, onDone) {
    const body = el('div', '');
    const stats = [
      ['Audience', c.audience_size], ['Sent', c.sent], ['Delivered', c.delivered],
      ['Read', c.read_count], ['Clicked', c.clicked], ['Replied', c.replied],
    ];
    body.innerHTML = `
      <div style="display:flex;gap:8px;align-items:center;margin-bottom:14px;flex-wrap:wrap">
        ${statusChip(c.status)} ${chip(c.type)} ${c.template_name ? chip('tpl: ' + c.template_name, 'violet') : ''}
        ${c.owner ? chip('owner: ' + c.owner) : ''}
        ${c.scheduled_at ? chip('scheduled ' + F().time(c.scheduled_at), 'blue') : ''}
      </div>
      <div class="grid grid-2" style="margin-bottom:14px">
        <div><div class="card-title" style="margin-bottom:8px">Delivery funnel</div><div id="cmpFunnel"></div></div>
        <div><div class="card-title" style="margin-bottom:8px">Totals</div>
          <table class="mini-table">${stats.map(([k, v]) => `<tr><td>${k}</td><td>${F().int(v)}</td></tr>`).join('')}</table>
          <div style="margin-top:12px;display:flex;gap:10px;align-items:center">
            <span class="kpi-value" style="font-size:20px;color:var(--green-bright)">${c.sent ? Math.round(c.replied / Math.max(c.sent, 1) * 1000) / 10 : 0}%</span>
            <span class="cell-soft">reply rate · ${F().int(c.replied)} replies of ${F().int(c.sent)} sent</span>
          </div>
        </div>
      </div>
      ${c.template_body ? `<div class="tpl-body" style="max-height:none">${String(c.template_body).replace(/\{\{\s*(\d+)\s*\}\}/g, '<span class="param">{{$1}}</span>')}</div>` : ''}`;
    const foot = el('div', '');
    foot.style.cssText = 'display:flex;gap:9px;justify-content:flex-end';
    if (c.status === 'draft' || c.status === 'paused' || c.status === 'scheduled') {
      const launch = el('button', 'btn btn-primary', `${svgIcon(I.bolt)} Launch now`);
      launch.onclick = async () => {
        const res = await api(`/api/hub/campaigns/${c.id}/launch`, { method: 'POST', body: {} });
        if (res.ok) { toast(`Broadcast sending — ${res.data?.recipients ?? 0} recipients, paced for safety`); closeModal(); onDone?.(); } else toast(res.error, 'err');
      };
      foot.appendChild(launch);
    }
    if (c.status === 'running') {
      const pause = el('button', 'btn', `${svgIcon(I.warn)} Pause`);
      pause.onclick = async () => {
        const res = await api(`/api/hub/campaigns/${c.id}`, { method: 'PATCH', body: { action: 'pause' } });
        if (res.ok) { toast('Broadcast paused', 'info'); closeModal(); onDone?.(); }
      };
      foot.appendChild(pause);
    }
    const del = el('button', 'btn btn-danger', 'Delete');
    del.onclick = async () => {
      if (!(await confirmBox(`Delete broadcast “${c.name}”?`, { danger: true, okLabel: 'Delete' }))) return;
      const res = await api(`/api/hub/campaigns/${c.id}`, { method: 'DELETE' });
      if (res.ok) { toast('Broadcast deleted', 'info'); closeModal(); onDone?.(); }
    };
    const close = el('button', 'btn btn-ghost', 'Close');
    close.onclick = () => closeModal(false);
    foot.append(del, close);
    modal({ title: c.name, body, foot });
    window.SAASCharts.funnel(body.querySelector('#cmpFunnel'), stats.map(([label, value]) => ({ label, value })));
  }

  async function editCampaignModal(c, onDone) {
    const isNew = !c;
    const tplRes = await api('/api/hub/templates');
    const templates = tplRes.ok ? tplRes.data.items : [];
    const audienceOptions = [
      ['', 'All contacts'],
      ['Lifecycle=customer', 'Customers'],
      ['Lifecycle=lead', 'Leads'],
      ['Lifecycle=prospect', 'Prospects'],
      ['Lifecycle=churned', 'Churned'],
      ['No message in 60 days', 'Silent 60+ days'],
      ['__custom__', 'Custom rule…'],
    ];
    const isCustom = c?.audience && !audienceOptions.some(([v]) => v === c.audience);
    const form = el('form', '');
    form.innerHTML = `
      <div class="field"><span>Name *</span><input name="name" required value="${escHtml(c?.name || '')}" placeholder="VIP November preview"></div>
      <div class="field-row">
        <label class="field"><span>Type</span><select name="type">
          ${['broadcast', 'drip', 'sequence'].map((t) => `<option ${(c?.type || 'broadcast') === t ? 'selected' : ''}>${t}</option>`).join('')}
        </select></label>
        <label class="field"><span>Start status</span><select name="status">
          ${['draft', 'scheduled'].map((s) => `<option ${(c?.status || 'draft') === s ? 'selected' : ''}>${s}</option>`).join('')}
        </select></label>
      </div>
      <div class="field"><span>Message template *</span><select name="template_id" required>
        <option value="">Pick a template…</option>
        ${templates.map((t) => `<option value="${t.id}" ${c?.template_id === t.id ? 'selected' : ''}>${escHtml(t.name)} · ${escHtml(t.category)}</option>`).join('')}
      </select>
      ${templates.length ? '' : '<p class="field-hint">No templates yet — create one in Templates first; broadcasts send a template body to every recipient.</p>'}</div>
      <div class="field"><span>Audience</span><select name="audience_sel" id="audSel">
        ${audienceOptions.map(([v, l]) => `<option value="${escHtml(v)}" ${(isCustom ? '__custom__' : (c?.audience || '')) === v ? 'selected' : ''}>${l}</option>`).join('')}
      </select></div>
      <div class="field" id="audCustomWrap" style="display:${isCustom ? '' : 'none'}"><span>Custom rule</span>
        <input name="audience_custom" value="${escHtml(isCustom ? c.audience : '')}" placeholder="Tag=vip"></div>
      <div class="field-row">
        <label class="field"><span>Schedule</span><input name="scheduled_at" type="datetime-local" value="${c?.scheduled_at ? new Date(c.scheduled_at - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16) : ''}"></label>
      </div>
      <p class="field-hint">Audience size is resolved from your real contacts at launch. Messages send paced (2.5–6s apart) through a connected instance — you can pause and resume.</p>`;
    const audSel = form.querySelector('#audSel');
    const audWrap = form.querySelector('#audCustomWrap');
    audSel.addEventListener('change', () => { audWrap.style.display = audSel.value === '__custom__' ? '' : 'none'; });
    const foot = el('div', '');
    foot.style.cssText = 'display:flex;gap:9px;justify-content:flex-end';
    const cancel = el('button', 'btn btn-ghost', 'Cancel');
    const save = el('button', 'btn btn-primary', isNew ? 'Create broadcast' : 'Save broadcast');
    foot.append(cancel, save);
    cancel.onclick = () => closeModal(false);
    save.onclick = async () => {
      const data = Object.fromEntries(new FormData(form));
      data.audience = data.audience_sel === '__custom__' ? (data.audience_custom || '').trim() : data.audience_sel;
      delete data.audience_sel;
      delete data.audience_custom;
      if (!data.template_id) { toast('Pick a message template first', 'err'); return; }
      const res = isNew
        ? await api('/api/hub/campaigns', { method: 'POST', body: data })
        : await api(`/api/hub/campaigns/${c.id}`, { method: 'PATCH', body: data });
      if (res.ok) { toast(isNew ? 'Broadcast created' : 'Broadcast updated'); closeModal(); onDone?.(); }
      else toast(res.error || 'Save failed', 'err');
    };
    modal({ title: isNew ? 'New broadcast' : `Edit — ${c.name}`, body: form, foot });
  }
  window.SAAS.editCampaignModal = editCampaignModal;

  /* ═══════════ OUTBOX — sent messages + the scheduled queue, one view ═══════════ */

  const outboxState = { tab: 'sent', q: '', status: '', session: '', page: 1, items: [], total: 0, hasMore: true, loading: false };

  async function renderOutbox(root) {
    // Deep link: #/outbox?tab=scheduled opens the scheduled queue directly.
    const wanted = (location.hash.match(/[?&]tab=(\w+)/) || [])[1];
    if (wanted === 'scheduled' || wanted === 'sent') outboxState.tab = wanted;
    root.innerHTML = viewHead('Outbox', 'Every message this workspace sends — queueing, WhatsApp delivery receipts (sent → delivered → read) and failures across all devices and plugins.',
      `<button class="btn btn-primary" id="obCompose">${svgIcon(I.send)} New message</button>`) +
      `<div class="segmented" id="obTabs" style="margin-bottom:12px;">
        <button type="button" data-obtab="sent" class="${outboxState.tab === 'sent' ? 'is-on' : ''}">Sent</button>
        <button type="button" data-obtab="scheduled" class="${outboxState.tab === 'scheduled' ? 'is-on' : ''}">Scheduled</button>
      </div>
      <div id="obSentPane" ${outboxState.tab === 'sent' ? '' : 'hidden'}></div>
      <div id="obSchedPane" ${outboxState.tab === 'scheduled' ? '' : 'hidden'}></div>`;
    const sentPane = root.querySelector('#obSentPane');
    const schedPane = root.querySelector('#obSchedPane');

    sentPane.innerHTML = `
      <div class="ob-stats" id="obStats"><div class="skeleton-row skeleton" style="width:110px"></div><div class="skeleton-row skeleton" style="width:110px"></div><div class="skeleton-row skeleton" style="width:110px"></div></div>
      <div class="toolbar" style="flex-wrap:wrap;gap:8px;">
        <input class="input" id="obQ" placeholder="Search recipient, body…" value="${outboxState.q.replace(/"/g, '&quot;')}" style="flex:1;min-width:190px;" />
        <select class="input" id="obSession" style="width:auto;max-width:220px;" title="Filter by device">
          <option value="">All devices</option>
        </select>
        <span class="list-count" id="obCount">…</span>
        <button class="btn btn-sm" id="obRefresh" title="Refresh delivery receipts">${svgIcon(I.refresh)} Refresh</button>
      </div>
      <div id="obTable"><div class="skeleton-row skeleton"></div><div class="skeleton-row skeleton"></div><div class="skeleton-row skeleton"></div></div>
    `;

    const q = sentPane.querySelector('#obQ');
    let deb;
    q.addEventListener('input', () => { clearTimeout(deb); deb = setTimeout(() => { outboxState.q = q.value; loadOutbox(); }, 240); });
    sentPane.querySelector('#obSession').addEventListener('change', (ev) => { outboxState.session = ev.target.value; loadOutbox(); });
    sentPane.querySelector('#obRefresh').addEventListener('click', () => loadOutbox());
    root.querySelector('#obCompose').addEventListener('click', () => SAAS.composeMessageModal({}, () => loadOutbox()));
    loadOutboxDevices(sentPane.querySelector('#obSession'));
    loadOutbox();

    // Sent ⇄ Scheduled — one outbox, two panes.
    root.querySelector('#obTabs').addEventListener('click', (ev) => {
      const btn = ev.target.closest('[data-obtab]');
      if (!btn || btn.dataset.obtab === outboxState.tab) return;
      outboxState.tab = btn.dataset.obtab;
      root.querySelectorAll('#obTabs [data-obtab]').forEach((b) => b.classList.toggle('is-on', b === btn));
      sentPane.hidden = outboxState.tab !== 'sent';
      schedPane.hidden = outboxState.tab !== 'scheduled';
      if (outboxState.tab === 'scheduled') loadScheduledPane(); else loadOutbox();
    });

    renderScheduledPaneShell();
    if (outboxState.tab === 'scheduled') loadScheduledPane();

    /* Auto-refresh receipts while the page is open (30s, gentle) — whichever
       pane is visible stays fresh. */
    const poll = setInterval(() => {
      if (!document.getElementById('obTable') || window.SAAS.state.currentView !== 'outbox') { clearInterval(poll); return; }
      if (outboxState.tab === 'sent') loadOutbox({ silent: true });
      else loadScheduledPane({ silent: true });
    }, 30000);

    async function loadOutboxDevices(selectEl) {
      try {
        const res = await api('/api/sessions');
        if (!res.ok || !Array.isArray(res.data)) return;
        for (const s of res.data) {
          if (!s?.sessionId) continue;
          if ([...selectEl.options].some((o) => o.value === s.sessionId)) continue;
          const opt = document.createElement('option');
          opt.value = s.sessionId;
          const label = `${s.phoneNumber || s.name || String(s.sessionId).replace(/^session_/, '').slice(0, 14)}${String(s.status || '').toLowerCase() === 'connected' ? '' : ' (offline)'}`;
          opt.textContent = label.length > 30 ? label.slice(0, 29) + '…' : label;
          if (outboxState.session === s.sessionId) opt.selected = true;
          selectEl.appendChild(opt);
        }
      } catch {}
    }

    async function loadOutbox({ silent = false, append = false } = {}) {
      const box = root.querySelector('#obTable');
      if (outboxState.loading) return;
      outboxState.loading = true;
      if (!append) {
        outboxState.page = 1;
        outboxState.items = [];
        outboxState.hasMore = true;
        if (!silent) box.innerHTML = '<div class="skeleton-row skeleton"></div><div class="skeleton-row skeleton"></div><div class="skeleton-row skeleton"></div>';
      }
      const params = new URLSearchParams({ direction: 'out', per_page: 40, page: outboxState.page });
      if (outboxState.q) params.set('q', outboxState.q);
      if (outboxState.status) params.set('status', outboxState.status);
      if (outboxState.session) params.set('session_id', outboxState.session);
      const res = await api('/api/hub/messages?' + params);
      outboxState.loading = false;
      if (!res.ok) { box.innerHTML = `<div class="card empty">${svgIcon(I.warn)}<strong>Could not load the outbox</strong>${res.error || ''}</div>`; return; }
      const { items, total, statusCounts } = res.data;
      outboxState.total = total;
      outboxState.items = append ? [...outboxState.items, ...items] : items;
      outboxState.hasMore = outboxState.items.length < total;
      paintOutboxStats(root, statusCounts || {});
      const counter = root.querySelector('#obCount');
      if (counter) counter.textContent = `${F().int(total)} messages`;
      if (!outboxState.items.length) {
        box.innerHTML = `<div class="card empty">${svgIcon(I.send)}<strong>Nothing sent yet</strong>Messages you send from the console, broadcasts, automations and the WordPress plugin all appear here with live delivery status.</div>`;
        return;
      }
      paintOutboxTable(box);
    }

    function paintOutboxStats(root, counts) {
      const stats = root.querySelector('#obStats');
      if (!stats) return;
      const defs = [
        ['', 'Total', outboxState.total],
        ['queued', 'Queued', counts.queued || 0],
        ['sending', 'Sending', counts.sending || 0],
        ['sent', 'Sent', counts.sent || 0],
        ['delivered', 'Delivered', counts.delivered || 0],
        ['read', 'Read', counts.read || 0],
        ['failed', 'Failed', counts.failed || 0],
      ];
      stats.innerHTML = defs.map(([key, label, n]) => `
        <button type="button" class="ob-stat${outboxState.status === key ? ' is-on' : ''}" data-st="${key}">
          <span class="ob-dot ${key || 'total'}" style="${!key ? 'background:var(--accent-strong)' : ''}"></span>
          <span class="ob-num">${F().int(n)}</span><span class="ob-cap">${label}</span>
        </button>`).join('');
      stats.querySelectorAll('[data-st]').forEach((b) => b.addEventListener('click', () => {
        outboxState.status = b.dataset.st;
        loadOutbox();
      }));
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

    function shortEventLabel(key) {
      const k = String(key || '');
      const rest = k.split('.').slice(1).join(' ');
      return rest || k;
    }

    function paintOutboxTable(box) {
      box.innerHTML = `
        <div class="table-wrap"><table class="tbl tbl-compact">
          <thead><tr><th>Status</th><th>Recipient</th><th>Message</th><th>Channel</th><th>Device</th><th>Progress</th><th></th></tr></thead>
          <tbody>${outboxState.items.map((m) => `
            <tr class="row-link" data-id="${m.id}">
              <td>${statusBadge(m)}${m.error ? `<div class="cell-soft" style="font-size:10.5px">${escHtml(String(m.error).slice(0, 40))}</div>` : ''}</td>
              <td><span class="cell-strong">${escHtml(m.contact_name || m.to_addr || '—')}</span><div class="cell-soft mono" style="font-size:10.5px">${escHtml(m.to_addr || '')}</div></td>
              <td class="ob-body">${escHtml(m.body_preview || '—')}</td>
              <td><span class="chip">${escHtml(m.channel || 'whatsapp')}</span>${m.event_key ? `<div class="cell-soft" style="font-size:10.5px" title="WordPress event — template managed in the plugin">${svgIcon(I.bolt)} ${escHtml(shortEventLabel(m.event_key))}</div>` : (m.campaign_id ? '<div class="cell-soft" style="font-size:10.5px">campaign</div>' : '')}</td>
              <td class="cell-soft">${m.session_id ? escHtml(String(m.session_id).replace(/^session_/, '').slice(0, 12)) : '—'}</td>
              <td>${timeline(m)}</td>
              <td><button class="icon-btn" data-msg-to="${escHtml(m.to_addr || '')}" title="Message this recipient again">${svgIcon(I.send)}</button></td>
            </tr>`).join('')}</tbody>
        </table></div>
        <div id="obSentinel" class="load-sentinel">${outboxState.hasMore ? '<div class="skeleton-row skeleton"></div>' : `<div class="list-end">${F().int(outboxState.total)} messages — end of list</div>`}</div>`;
      box.querySelectorAll('[data-msg-to]').forEach((b) => b.addEventListener('click', (ev) => {
        ev.stopPropagation();
        if (b.dataset.msgTo) SAAS.composeMessageModal({ to: b.dataset.msgTo });
      }));
      const sentinel = box.querySelector('#obSentinel');
      if (sentinel && outboxState.hasMore) {
        const io = new IntersectionObserver((entries) => {
          if (!entries.some((e) => e.isIntersecting)) return;
          io.disconnect();
          if (outboxState.loading || !outboxState.hasMore) return;
          outboxState.page += 1;
          loadOutbox({ append: true });
        }, { rootMargin: '400px 0px' });
        io.observe(sentinel);
      }
    }

    /* ── Scheduled pane: the queue the instance UI's Tools → Scheduled tab managed ── */

    function renderScheduledPaneShell() {
      schedPane.innerHTML = `
        <div class="toolbar" style="flex-wrap:wrap;gap:8px;">
          <span class="list-count" id="scCount">…</span>
          <button class="btn btn-sm" id="scRefresh" title="Refresh the scheduled queue">${svgIcon(I.refresh)} Refresh</button>
          <button class="btn btn-primary btn-sm" id="scNew" style="margin-left:auto;">${svgIcon(I.clock)} Schedule message</button>
        </div>
        <div id="scList"><div class="skeleton-row skeleton"></div><div class="skeleton-row skeleton"></div><div class="skeleton-row skeleton"></div></div>`;
      schedPane.querySelector('#scRefresh').addEventListener('click', () => loadScheduledPane());
      schedPane.querySelector('#scNew').addEventListener('click', () => scheduleMessageModal(() => loadScheduledPane()));
    }

    async function loadScheduledPane({ silent = false } = {}) {
      const box = schedPane.querySelector('#scList');
      if (!box) return;
      if (!silent) box.innerHTML = '<div class="skeleton-row skeleton"></div><div class="skeleton-row skeleton"></div>';
      const res = await api('/api/messages/scheduled');
      if (!res.ok) {
        box.innerHTML = `<div class="card empty">${svgIcon(I.warn)}<strong>Could not load the scheduled queue</strong>${res.error || ''}</div>`;
        return;
      }
      const rows = (Array.isArray(res.data) ? res.data : [])
        .slice()
        .sort((a, b) => Number(a.sendAt || a.send_at || 0) - Number(b.sendAt || b.send_at || 0));
      const counter = schedPane.querySelector('#scCount');
      if (counter) counter.textContent = `${F().int(rows.length)} scheduled`;
      if (!rows.length) {
        box.innerHTML = `<div class="card empty">${svgIcon(I.clock)}<strong>Nothing scheduled</strong>Messages scheduled here send themselves when their time comes — from the console, the WhatsApp app or the API.</div>`;
        return;
      }
      box.innerHTML = '';
      rows.forEach((row) => {
        const sessionId = row.sessionId || row.session_id || '';
        const chatId = row.chatId || row.chat_id || '';
        const sendAt = Number(row.sendAt || row.send_at || 0);
        const status = String(row.status || 'pending');
        const device = String(sessionId).replace(/^session_/, '').slice(0, 14) || '—';
        const chatLabel = String(chatId).replace(/@.*/, '') || '—';
        const statusColor = status === 'failed' ? 'var(--red)' : status === 'sent' ? 'var(--green)' : 'var(--ink-mute)';
        const div = el('div', 'sched-row');
        div.innerHTML = `
          <div class="sched-body">
            <div class="cell-strong mono" style="font-size:12px">${escHtml(device)} → ${escHtml(chatLabel)}</div>
            <div class="sched-msg">${escHtml(row.message || '')}</div>
            <div class="sched-meta">
              <span><b style="color:${statusColor}">${escHtml(status)}</b></span>
              <span>${svgIcon(I.clock)} sends ${sendAt ? F().time(sendAt) : '—'}</span>
              ${(row.replyTo || row.reply_to) ? '<span>in reply</span>' : ''}
            </div>
          </div>`;
        const actions = el('div', 'sched-actions');
        if (status === 'pending' || status === 'failed') {
          const sendNow = el('button', 'btn btn-sm', 'Send now');
          sendNow.onclick = async () => {
            sendNow.disabled = true;
            sendNow.textContent = 'Sending…';
            const r = await api(`/api/messages/scheduled/${encodeURIComponent(String(row.id))}/send-now`, { method: 'POST' });
            if (r.ok) { toast('Sent now'); loadScheduledPane(); }
            else { sendNow.disabled = false; sendNow.textContent = 'Send now'; toast(r.error || 'Send failed', 'err'); }
          };
          actions.appendChild(sendNow);
        }
        const del = el('button', 'btn btn-sm btn-ghost', 'Delete');
        del.style.color = 'var(--red)';
        del.onclick = async () => {
          if (!(await confirmBox('Delete this scheduled message?', { danger: true, okLabel: 'Delete' }))) return;
          const r = await api(`/api/messages/scheduled/${encodeURIComponent(String(row.id))}`, { method: 'DELETE' });
          if (r.ok) { toast('Scheduled message deleted', 'info'); loadScheduledPane(); }
          else toast(r.error || 'Delete failed', 'err');
        };
        actions.appendChild(del);
        div.appendChild(actions);
        box.appendChild(div);
      });
    }
  }

  /* Schedule a one-off message — same endpoint the instance UI used. */
  function scheduleMessageModal(onDone) {
    const form = el('form', '');
    form.innerHTML = `
      <div class="field-row">
        <label class="field"><span>Send from device *</span><select name="device" required></select></label>
        <label class="field"><span>To (phone) *</span><input name="to" required class="mono" placeholder="+88017…"></label>
      </div>
      <div class="field"><span>Message *</span><textarea name="body" required placeholder="Hi — your order ships tomorrow."></textarea></div>
      <div class="field"><span>Send at *</span><input name="sendAt" type="datetime-local" required></div>
      <p class="field-hint">The message queues on the chosen device and delivers when its time comes — even if this tab closes. The device just needs to be connected at send time.</p>`;
    (async () => {
      const sel = form.querySelector('select[name="device"]');
      try {
        const res = await api('/api/sessions');
        if (res.ok && Array.isArray(res.data)) {
          for (const s of res.data) {
            if (!s?.sessionId) continue;
            const opt = document.createElement('option');
            opt.value = s.sessionId;
            const st = String(s?.status || s?.connectionStatus || '').toLowerCase();
            const label = `${s.phoneNumber || s.name || String(s.sessionId).replace(/^session_/, '').slice(0, 14)}${st === 'connected' ? '' : ' (offline)'}`;
            opt.textContent = label.length > 40 ? label.slice(0, 39) + '…' : label;
            sel.appendChild(opt);
          }
        }
      } catch {}
      if (!sel.options.length) {
        const opt = document.createElement('option');
        opt.value = '';
        opt.textContent = 'No devices — link an instance first';
        sel.appendChild(opt);
      }
    })();
    const foot = el('div', '');
    foot.style.cssText = 'display:flex;gap:9px;justify-content:flex-end';
    const cancel = el('button', 'btn btn-ghost', 'Cancel');
    const save = el('button', 'btn btn-primary', `${svgIcon(I.clock)} Schedule`);
    foot.append(cancel, save);
    cancel.onclick = () => closeModal(false);
    save.onclick = async () => {
      const data = Object.fromEntries(new FormData(form));
      if (!data.device || !data.to.trim() || !data.body.trim() || !data.sendAt) {
        return toast('Device, phone, message and time are required', 'err');
      }
      const chatId = data.to.replace(/[^0-9]/g, '') + '@s.whatsapp.net';
      const res = await api('/api/messages/schedule', {
        method: 'POST',
        body: { sessionId: data.device, chatId, message: data.body, sendAt: new Date(data.sendAt).getTime() },
      });
      if (res.ok) { toast('Message scheduled'); closeModal(); onDone?.(); }
      else toast(res.error || 'Schedule failed', 'err');
    };
    modal({ title: 'Schedule message', body: form, foot });
  }
  window.SAAS.scheduleMessageModal = scheduleMessageModal;

  window.SAAS.registerView('contacts', { label: 'Contacts', render: renderContacts });
  window.SAAS.registerView('campaigns', { label: 'Broadcasts', render: renderCampaigns });
  window.SAAS.registerView('outbox', { label: 'Outbox', render: renderOutbox });
})();
