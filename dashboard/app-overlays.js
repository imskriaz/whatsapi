/**
 * DRY overlay builder â€” returns { overlay, card, header, body, close() }
 * opts: { id, title, subtitle, icon, wide, top, zIndex, onClose }
 * - Appends to document.body automatically
 * - Closes on backdrop click
 */
function _mkOverlay(opts = {}) {
  if (opts.id) {
    const existing = document.getElementById(opts.id);
    if (existing) existing.remove();
  }

  const overlay = document.createElement('div');
  overlay.className = 'overlay' + (opts.top ? ' overlay--top' : '');
  if (opts.id) overlay.id = opts.id;
  if (opts.zIndex) overlay.style.zIndex = opts.zIndex;

  const card = document.createElement('div');
  card.className = 'overlay-card' + (opts.wide ? ' overlay-card--wide' : '');

  // Header
  const header = document.createElement('div');
  header.className = 'overlay-header';

  const titleWrap = document.createElement('div');
  titleWrap.className = 'flex-col gap-xs';
  const titleEl = document.createElement('div');
  titleEl.className = 'text-lg font-600 text-primary';
  if (opts.icon) {
    titleEl.innerHTML = `<i class="bi ${opts.icon} gap-sm"></i>${opts.title || ''}`;
  } else {
    titleEl.textContent = opts.title || '';
  }
  titleWrap.appendChild(titleEl);
  if (opts.subtitle) {
    const subEl = document.createElement('div');
    subEl.style.cssText = 'font-size:12px;color:#aebac2;margin-top:1px;';
    subEl.textContent = opts.subtitle;
    titleWrap.appendChild(subEl);
  }

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'overlay-close';
  closeBtn.innerHTML = '<i class="bi bi-x-lg"></i>';
  const doClose = () => { overlay.remove(); if (opts.onClose) opts.onClose(); };
  closeBtn.onclick = doClose;

  header.appendChild(titleWrap);
  header.appendChild(closeBtn);

  // Body
  const body = document.createElement('div');
  body.className = 'overlay-body';

  card.appendChild(header);
  card.appendChild(body);
  overlay.appendChild(card);
  if (!opts.noBackdropClose) {
    overlay.addEventListener('click', (e) => { if (e.target === overlay) doClose(); });
  }
  document.body.appendChild(overlay);

  return { overlay, card, header, body, close: doClose };
}

function setError(msg) {
  state.lastError = msg || '';
  if (state.lastError) {
    showToast(state.lastError, 4000);
  }
}

function _sessionPhoneFirstLabel(sessionOrId) {
  if (sessionOrId && typeof sessionOrId === 'object') {
    const objectId = String(sessionOrId.sessionId || sessionOrId.session_id || '').trim();
    const known = objectId
      ? (state.sessions || []).find((item) => item?.sessionId === objectId || item?.session_id === objectId) || null
      : null;
    return String(sessionOrId.phoneNumber || sessionOrId.phone || known?.phoneNumber || known?.phone || objectId).trim();
  }
  const sessionId = String(sessionOrId || '').trim();
  const session = (state.sessions || []).find((item) => item?.sessionId === sessionId || item?.session_id === sessionId) || null;
  if (typeof getSessionPhoneFirstLabel === 'function' && session) {
    const label = String(getSessionPhoneFirstLabel(session) || '').trim();
    if (label) return label;
  }
  return String(session?.phoneNumber || session?.phone || sessionId).trim();
}


function openSimpleFormOverlay(options) {
  const existing = document.getElementById('simpleFormOverlay');
  if (existing) existing.remove();

  const overlay = document.createElement('div');
  overlay.id = 'simpleFormOverlay';
  overlay.className = 'overlay';
  if (options.zIndex) overlay.style.zIndex = options.zIndex;

  const card = document.createElement('div');
  card.className = 'overlay-card';

  const header = document.createElement('div');
  header.className = 'overlay-header';
  const titleEl = document.createElement('div');
  titleEl.textContent = options.title || 'Form';
  const closeBtn = document.createElement('button');
  closeBtn.className = 'overlay-close';
  closeBtn.innerHTML = '&times;';
  closeBtn.onclick = () => overlay.remove();
  header.appendChild(titleEl);
  header.appendChild(closeBtn);

  const body = document.createElement('div');
  body.className = 'overlay-body';

  if (options.description) {
    const desc = document.createElement('div');
    desc.className = 'small text-secondary mb-2';
    desc.textContent = options.description;
    body.appendChild(desc);
  }

  const form = document.createElement('form');
  form.className = 'vstack gap-2';

  const fields = options.fields || [];
  const fieldEls = {};

  fields.forEach((f) => {
    const wrapper = document.createElement('div');
    const label = document.createElement('label');
    label.className = 'form-label small text-secondary';
    label.textContent = f.label;
    wrapper.appendChild(label);

    if (f.type === 'textarea') {
      const textarea = document.createElement('textarea');
      textarea.className = 'api-textarea';
      textarea.placeholder = f.placeholder || '';
      if (f.value !== undefined) textarea.value = f.value;
      wrapper.appendChild(textarea);
      fieldEls[f.name] = textarea;
    } else if (f.type === 'select') {
      const select = document.createElement('select');
      select.className = 'form-select form-select-sm bg-dark text-light border-secondary';
      (f.options || []).forEach((opt) => {
        const option = document.createElement('option');
        option.value = opt.value;
        option.textContent = opt.label;
        select.appendChild(option);
      });
      wrapper.appendChild(select);
      fieldEls[f.name] = select;
    } else {
      const input = document.createElement('input');
      input.type = f.type || 'text';
      input.className =
        'form-control form-control-sm bg-dark text-light border-secondary';
      input.placeholder = f.placeholder || '';
      if (f.accept) input.accept = f.accept;
      if (f.value !== undefined) input.value = f.value;
      wrapper.appendChild(input);
      fieldEls[f.name] = input;
    }
    form.appendChild(wrapper);
  });

  const actions = document.createElement('div');
  actions.className = 'd-flex justify-content-end gap-2 mt-2';
  const cancelBtn = document.createElement('button');
  cancelBtn.type = 'button';
  cancelBtn.className = 'btn btn-outline-secondary btn-sm';
  cancelBtn.textContent = 'Cancel';
  cancelBtn.onclick = () => overlay.remove();
  const submitBtn = document.createElement('button');
  submitBtn.type = 'submit';
  submitBtn.className = 'btn btn-success btn-sm';
  submitBtn.textContent = options.submitLabel || 'OK';
  actions.appendChild(cancelBtn);
  actions.appendChild(submitBtn);
  form.appendChild(actions);
  overlay._cancelBtn = cancelBtn;
  overlay._submitBtn = submitBtn;

  form.onsubmit = async (e) => {
    e.preventDefault();
    if (overlay._submitting) return;
    const values = {};
    fields.forEach((f) => {
      const el = fieldEls[f.name];
      if (f.type === 'file') values[f.name] = el.files?.[0] || null;
      else values[f.name] = el.value.trim();
    });
    if (options.onSubmit) {
      overlay._submitting = true;
      cancelBtn.disabled = true;
      submitBtn.disabled = true;
      submitBtn.dataset.label = submitBtn.textContent;
      submitBtn.textContent = 'Sending...';
      try {
        await options.onSubmit(values, overlay);
      } finally {
        overlay._submitting = false;
        if (overlay.isConnected) {
          cancelBtn.disabled = false;
          submitBtn.disabled = false;
          submitBtn.textContent = submitBtn.dataset.label || options.submitLabel || 'OK';
        }
      }
    }
  };

  body.appendChild(form);
  card.appendChild(header);
  card.appendChild(body);
  overlay.appendChild(card);
  document.body.appendChild(overlay);
}



function openManagerOverlay(kind) {
  const existing = document.getElementById('managerOverlay');
  if (existing) {
    existing.remove();
  }

  const overlay = document.createElement('div');
  overlay.id = 'managerOverlay';
  overlay.className = 'overlay';

  const card = document.createElement('div');
  card.className = 'overlay-card';
  if (kind === 'api' || kind === 'logs' || kind === 'webhooklogs' || kind === 'actionlogs') {
    // Keep visual chrome from `.overlay-card`; only adjust height.
    card.style.cssText = 'max-height:90vh;display:flex;flex-direction:column';
  }

  const header = document.createElement('div');
  header.className = 'overlay-header';
  const title = document.createElement('div');
  if (kind === 'sessions') {
    title.textContent = 'Session manager';
  } else if (kind === 'users') {
    title.textContent = 'User manager';
  } else if (kind === 'logs') {
    title.textContent = 'API Logs';
  } else if (kind === 'webhooklogs') {
    title.textContent = 'Webhook Logs';
  } else if (kind === 'actionlogs') {
    title.textContent = 'Action Logs';
  } else {
    title.textContent = 'API explorer';
  }
  const closeBtn = document.createElement('button');
  closeBtn.className = 'overlay-close';
  closeBtn.innerHTML = '&times;';
  closeBtn.onclick = () => overlay.remove();
  header.appendChild(title);
  header.appendChild(closeBtn);

  const body = document.createElement('div');
  body.className = 'overlay-body';
  if (kind === 'api' || kind === 'logs' || kind === 'webhooklogs') body.style.cssText = 'flex:1;min-height:0;overflow-y:auto';

  if (kind === 'sessions') {
    const table = document.createElement('table');
    table.className = 'session-table';
    const thead = document.createElement('thead');
    thead.innerHTML =
      '<tr><th>ID</th><th>Status</th><th>Phone</th><th>Connected</th><th></th></tr>';
    const tbody = document.createElement('tbody');
    (state.sessions || []).forEach((s) => {
      const connectionStatus = typeof getSessionConnectionStatus === 'function'
        ? getSessionConnectionStatus(s)
        : String(s?.status || s?.connectionStatus || '').trim().toLowerCase();
      const connected = connectionStatus === 'connected';
      const tr = document.createElement('tr');
      tr.innerHTML =
        '<td>' +
        escapeHtml(s.name || s.sessionId) +
        '</td>' +
        '<td>' +
        escapeHtml(typeof getSessionConnectionLabel === 'function' ? getSessionConnectionLabel(s) : (s.status || '')) +
        '</td>' +
        '<td>' +
        escapeHtml(s.phoneNumber || '') +
        '</td>' +
        '<td>' +
        (connected ? 'Yes' : 'No') +
        '</td>';
      const actionsTd = document.createElement('td');
      actionsTd.className = 'text-end';

      const focusBtn = document.createElement('button');
      focusBtn.type = 'button';
      focusBtn.className = 'btn btn-outline-light btn-xs btn-sm me-1';
      focusBtn.textContent = 'Focus';
      focusBtn.onclick = () => {
        if (typeof setActiveSessionId === 'function') setActiveSessionId(s.sessionId, { persist: true });
        else {
          state.activeSessionId = s.sessionId;
          if (typeof setActiveChatId === 'function') setActiveChatId(null);
          else state.activeChatId = null;
        }
        renderSessions();
        renderMessages();
        loadChats();
        updateInputEnabled();
      };

      const qrBtn = document.createElement('button');
      qrBtn.type = 'button';
      qrBtn.className = 'btn btn-outline-secondary btn-xs btn-sm me-1';
      qrBtn.textContent = 'QR';
      qrBtn.onclick = () => {
        if (typeof setActiveSessionId === 'function') setActiveSessionId(s.sessionId, { persist: true });
        else {
          state.activeSessionId = s.sessionId;
          if (typeof setActiveChatId === 'function') setActiveChatId(null);
          else state.activeChatId = null;
        }
        const overlay = document.getElementById('managerOverlay');
        if (overlay) overlay.remove();
        renderSessions(); // shows QR screen
        renderMessages();
        updateInputEnabled();
      };

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'btn btn-outline-danger btn-xs btn-sm';
      delBtn.textContent = 'Delete';
      delBtn.onclick = () => deleteSession(s.sessionId);

      actionsTd.appendChild(focusBtn);
      actionsTd.appendChild(qrBtn);
      actionsTd.appendChild(delBtn);
      tr.appendChild(actionsTd);
      tbody.appendChild(tr);
    });
    table.appendChild(thead);
    table.appendChild(tbody);

    body.appendChild(
      document.createRange().createContextualFragment(
        '<div class="small text-secondary mb-2">Manage all WhatsApp sessions from one place.</div>'
      )
    );
    body.appendChild(table);
  } else if (kind === 'users') {
    loadUsersIntoBody(body);
  } else if (kind === 'logs') {
    loadApiLogsIntoBody(body);
  } else if (kind === 'webhooklogs') {
    loadWebhookLogsIntoBody(body);
  } else if (kind === 'actionlogs') {
    loadActionLogsIntoBody(body);
  } else {
    buildApiExplorer(body);
  }

  card.appendChild(header);
  card.appendChild(body);
  overlay.appendChild(card);
  document.body.appendChild(overlay);
}
function isUserActionOrFailedApiLog(row) {
  const status = Number(row?.status || 0);
  if (status >= 400) return true;
  if (row?.api_key && !row?.login_session_id) return true;
  const method = String(row?.method || '').toUpperCase();
  if (method === 'GET') return false;
  let path = String(row?.path || '').split('?')[0] || '';
  path = path.replace(/^\/api(?=\/|$)/i, '') || '/';
  path = path.replace(/\/{2,}/g, '/');
  if (path.length > 1) path = path.replace(/\/+$/, '');
  if (method === 'PATCH' && /^\/sessions\/[^/]+\/heartbeat$/i.test(path)) return false;
  if (path === '/chats/action') {
    let action = '';
    try {
      const body = row?.body ? JSON.parse(row.body) : {};
      action = String(body?.action || '').trim().toLowerCase();
    } catch {}
    if (action === 'markread' || action === 'markunread') return false;
  }
  if (/^\/contacts\/[^/]+$/i.test(path)) return method === 'PATCH' || method === 'DELETE';
  return [
    /^\/(?:send|bulk\/send|status\/send)$/i,
    /^\/messages\/(?:action|edit|schedule)$/i,
    /^\/messages\/scheduled\/[^/]+(?:\/send-now)?$/i,
    /^\/chats\/(?:action|delete|archive|pin|mute|block|disappearing|react|star|delete-message|forward|send-poll-vote)$/i,
    /^\/chats\/messages\/delete$/i,
    /^\/contacts\/(?:add|import|hide)$/i,
    /^\/sessions\/[^/]+\/(?:connect|pairing-code|disconnect|config|webhooks)$/i,
    /^\/sessions\/[^/]+$/i,
    /^\/groups\/(?:icon|create|participants|revoke|leave|join|join-linked|requests\/update|subject|description|settings|gatekeeper)$/i,
    /^\/groups\/[^/]+\/access$/i,
    /^\/communities\/(?:revoke|leave|create|subgroup|link|unlink|requests\/update|participants|subject|description|settings|ephemeral|join)$/i,
    /^\/communities\/[^/]+\/access$/i,
    /^\/invites\/v4$/i,
    /^\/calls\/(?:link|reject)$/i,
    /^\/profile\/update$/i,
    /^\/privacy-settings$/i,
    /^\/newsletters\/(?:create|update|action|follow|unfollow|mute|name|description|picture|react|owner|demote|delete)$/i,
    /^\/newsletters\/[^/]+\/access$/i,
    /^\/business\/(?:products|profile|labels|quickreplies)$/i,
    /^\/admin\/(?:recovery|debug)$/i,
  ].some((pattern) => pattern.test(path));
}

async function loadApiLogsIntoBody(bodyEl, offset = 0) {
  const limit = 50;
  bodyEl.innerHTML = '<div style="font-size:11px;color:var(--text-2);padding:4px 0 8px;">API call history (most recent first).</div>';

  const searchRow = document.createElement('div');
  searchRow.style.cssText = 'display:flex;gap:6px;align-items:center;margin-bottom:8px;flex-wrap:wrap;';
  const filterInput = document.createElement('input');
  filterInput.type = 'text';
  filterInput.placeholder = 'Filter by path...';
  filterInput.style.cssText = 'flex:1;min-width:120px;max-width:220px;padding:5px 10px;border-radius:6px;border:1px solid var(--bg-4);background:var(--bg-3);color:var(--text-1);font-size:12px;outline:none;';

  const reloadBtn = document.createElement('button');
  reloadBtn.type = 'button';
  reloadBtn.style.cssText = 'padding:5px 10px;border-radius:6px;border:1px solid var(--bg-4);background:var(--bg-3);color:var(--text-1);font-size:12px;cursor:pointer;';
  reloadBtn.innerHTML = '<i class="bi bi-arrow-clockwise"></i> Refresh';
  reloadBtn.onclick = () => loadApiLogsIntoBody(bodyEl, 0);

  const clearBtn = document.createElement('button');
  clearBtn.type = 'button';
  clearBtn.style.cssText = 'padding:5px 10px;border-radius:6px;border:1px solid #ef4444;background:transparent;color:#ef4444;font-size:12px;cursor:pointer;';
  clearBtn.textContent = 'Clear all';
  clearBtn.onclick = async () => {
    if (!confirm('Clear all API logs?')) return;
    try {
      await apiFetch('/api/logs/api', { method: 'DELETE' });
      loadApiLogsIntoBody(bodyEl, 0);
    } catch { /* ignore */ }
  };

  const exportCsvBtn = document.createElement('button');
  exportCsvBtn.type = 'button';
  exportCsvBtn.style.cssText = 'padding:5px 10px;border-radius:6px;border:1px solid var(--bg-4);background:var(--bg-3);color:var(--text-1);font-size:12px;cursor:pointer;';
  exportCsvBtn.innerHTML = '<i class="bi bi-download"></i> CSV';
  exportCsvBtn.onclick = () => {
    if (!logs.length) return;
    const rows = [['Time','Method','Path','Status','ms','Session','API Key','Body','Response']];
    logs.forEach(l => rows.push([new Date(l.ts||0).toISOString(),l.method||'',l.path||'',l.status||'',l.duration_ms??'',l.session_label||'',l.api_key||'',l.body||'',l.response||'']));
    const csv = rows.map(r => r.map(v => `"${String(v).replace(/"/g,'""')}"`).join(',')).join('\n');
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([csv],{type:'text/csv'})); a.download = 'api_logs.csv'; a.click();
  };

  searchRow.appendChild(filterInput);
  searchRow.appendChild(reloadBtn);
  searchRow.appendChild(exportCsvBtn);
  searchRow.appendChild(clearBtn);
  bodyEl.appendChild(searchRow);

  const tableWrap = document.createElement('div');
  tableWrap.style.cssText = 'overflow-x:auto';
  const table = document.createElement('table');
  table.className = 'user-table';
  table.style.fontSize = '11px';
  table.innerHTML = '<thead><tr><th>Time</th><th>Method</th><th>Path</th><th>Status</th><th>ms</th><th>Session</th><th>Body</th></tr></thead>';
  const tbody = document.createElement('tbody');

  let logs = [];
  try {
    const res = await apiFetch(`/api/logs/api?limit=${limit}&offset=${offset}`);
    const data = await res.json();
    if (!data.success) throw new Error(data.message);
    logs = (data.data || []).filter(isUserActionOrFailedApiLog);
  } catch {
    tableWrap.insertAdjacentHTML('beforeend', '<div class="text-danger small">Failed to load logs.</div>');
  }

  const renderRows = (filter) => {
    tbody.innerHTML = '';
    const filtered = filter ? logs.filter((l) => l.path && l.path.includes(filter)) : logs;
    filtered.forEach((l) => {
      const tr = document.createElement('tr');
      tr.style.cursor = 'pointer';
      const ts = l.ts ? new Date(l.ts).toLocaleTimeString() : '';
      const statusClass = l.status >= 400 ? 'text-danger' : l.status >= 300 ? 'text-warning' : 'text-success';
      const sessionBadge = l.session_label
        ? `<span style="background:rgba(0,168,132,0.15);color:#00a884;border-radius:4px;padding:1px 6px;font-size:10px;white-space:nowrap;" title="Session #${l.login_session_id||''}">${escapeHtml(l.session_label)}</span>`
        : (l.login_session_id ? `<span style="color:var(--text-2);font-size:10px;">#${l.login_session_id}</span>` : '<span style="color:var(--bg-4);font-size:10px;">-</span>');
      tr.innerHTML =
        `<td style="white-space:nowrap">${escapeHtml(ts)}</td>` +
        `<td><span class="badge bg-secondary">${escapeHtml(l.method || '')}</span></td>` +
        `<td style="max-width:180px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${escapeHtml(l.path || '')}">${escapeHtml(l.path || '')}</td>` +
        `<td class="${statusClass}">${escapeHtml(String(l.status || ''))}</td>` +
        `<td>${l.duration_ms != null ? escapeHtml(String(l.duration_ms)) : ''}</td>` +
        `<td>${sessionBadge}</td>` +
        `<td style="max-width:140px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-family:monospace" title="${escapeHtml(l.body || '')}">${escapeHtml(l.body || '')}</td>`;
      tr.onclick = () => openLogDetailPopup(l);
      tbody.appendChild(tr);
    });
    if (!filtered.length) {
      tbody.innerHTML = '<tr><td colspan="6" class="text-secondary small" style="text-align:center;padding:12px">No logs found.</td></tr>';
    }
  };

  filterInput.addEventListener('input', () => renderRows(filterInput.value.trim()));
  renderRows('');

  table.appendChild(tbody);
  tableWrap.appendChild(table);
  bodyEl.appendChild(tableWrap);

  // Pagination controls
  const pagRow = document.createElement('div');
  pagRow.style.cssText = 'display:flex;gap:8px;align-items:center;margin-top:8px;font-size:12px;color:var(--text-2)';
  if (offset > 0) {
    const prevBtn = document.createElement('button');
    prevBtn.className = 'btn btn-outline-secondary btn-sm';
    prevBtn.textContent = '< Prev';
    prevBtn.onclick = () => loadApiLogsIntoBody(bodyEl, Math.max(0, offset - limit));
    pagRow.appendChild(prevBtn);
  }
  pagRow.appendChild(document.createTextNode(`Showing ${offset + 1}-${offset + logs.length}`));
  if (logs.length === limit) {
    const nextBtn = document.createElement('button');
    nextBtn.className = 'btn btn-outline-secondary btn-sm';
    nextBtn.textContent = 'Next >';
    nextBtn.onclick = () => loadApiLogsIntoBody(bodyEl, offset + limit);
    pagRow.appendChild(nextBtn);
  }
  bodyEl.appendChild(pagRow);
}



async function loadAutomationLogsIntoBody(bodyEl, offset = 0) {
  const limit = 100;
  bodyEl.innerHTML = '<div style="font-size:11px;color:var(--text-2);padding:4px 0 8px;">Automation rule and flow console logs (most recent first).</div>';

  const toolbar = document.createElement('div');
  toolbar.style.cssText = 'display:flex;gap:6px;align-items:center;margin-bottom:8px;flex-wrap:wrap;';
  const filterInput = document.createElement('input');
  filterInput.type = 'text';
  filterInput.placeholder = 'Filter by flow, rule, session, source...';
  filterInput.style.cssText = 'flex:1;min-width:120px;max-width:220px;padding:5px 10px;border-radius:6px;border:1px solid var(--bg-4);background:var(--bg-3);color:var(--text-1);font-size:12px;outline:none;';
  const refreshBtn = document.createElement('button');
  refreshBtn.type = 'button';
  refreshBtn.style.cssText = 'padding:5px 10px;border-radius:6px;border:1px solid var(--bg-4);background:var(--bg-3);color:var(--text-1);font-size:12px;cursor:pointer;';
  refreshBtn.innerHTML = '<i class="bi bi-arrow-clockwise"></i> Refresh';
  refreshBtn.onclick = () => { bodyEl.innerHTML = ''; loadAutomationLogsIntoBody(bodyEl, 0); };
  const clearBtn = document.createElement('button');
  clearBtn.type = 'button';
  clearBtn.style.cssText = 'padding:5px 10px;border-radius:6px;border:1px solid #ef4444;background:transparent;color:#ef4444;font-size:12px;cursor:pointer;';
  clearBtn.textContent = 'Clear all';
  clearBtn.onclick = async () => {
    if (!confirm('Delete all automation logs and saved flow console runs?')) return;
    try { await apiFetch('/api/logs/automation', { method: 'DELETE' }); loadAutomationLogsIntoBody(bodyEl, 0); } catch {}
  };
  toolbar.appendChild(filterInput); toolbar.appendChild(refreshBtn); toolbar.appendChild(clearBtn);
  bodyEl.appendChild(toolbar);

  try {
    const res = await apiFetch(`/api/logs/automation?limit=${limit}&offset=${offset}`);
    const data = await res.json();
    const rows = data.data || [];
    if (!rows.length) {
      bodyEl.insertAdjacentHTML('beforeend', '<div style="font-size:12px;color:var(--text-2);padding:12px;">No automation logs yet.</div>');
      return;
    }
    const table = document.createElement('table');
    table.className = 'data-table';
    table.innerHTML = `<thead><tr style="color:var(--text-2);border-bottom:1px solid var(--bg-3);">
      <th style="padding:6px 8px;white-space:nowrap;">Time</th>
      <th style="padding:6px 8px;">Type</th>
      <th style="padding:6px 8px;">Rule / Flow</th>
      <th style="padding:6px 8px;">Session</th>
      <th style="padding:6px 8px;">Chat</th>
      <th style="padding:6px 8px;">Source</th>
      <th style="padding:6px 8px;">Result</th>
    </tr></thead>`;
    const tbody = document.createElement('tbody');
    table.appendChild(tbody);
    bodyEl.appendChild(table);

    const renderAutoRows = (filter) => {
      tbody.innerHTML = '';
      const filtered = filter
        ? rows.filter(r => (r.rule_name || '').toLowerCase().includes(filter) || (r.session_id || '').toLowerCase().includes(filter) || (r.source || '').toLowerCase().includes(filter) || (r.status || '').toLowerCase().includes(filter) || (r.action_result || '').toLowerCase().includes(filter))
        : rows;
      for (const r of filtered) {
        const tr = document.createElement('tr');
        tr.style.cssText = 'border-bottom:1px solid var(--bg-4);cursor:pointer;';
        const sessionLabel = _sessionPhoneFirstLabel(r.session_id) || r.session_id || '-';
        const resultText = r.summary || r.action_result || r.status || '-';
        const failed = r.matched === false || Number(r.matched) === 0 || ['error', 'failed', 'fail'].includes(String(r.status || '').toLowerCase()) || String(resultText || '').toLowerCase().includes('err');
        const resultColor = failed ? '#ef4444' : '#00a884';
        const logType = r.log_type === 'flow' || r.flow_id ? 'Flow' : 'Rule';
        tr.innerHTML = `
          <td style="padding:5px 8px;color:var(--text-2);white-space:nowrap;">${escapeHtml(new Date(r.ts).toLocaleString())}</td>
          <td style="padding:5px 8px;color:${logType === 'Flow' ? '#7dd3fc' : '#a7f3d0'};font-weight:700;white-space:nowrap;">${escapeHtml(logType)}</td>
          <td style="padding:5px 8px;color:var(--text-1);">${escapeHtml(r.rule_name || r.rule_id)}</td>
          <td style="padding:5px 8px;color:var(--text-2);">${escapeHtml(sessionLabel)}</td>
          <td style="padding:5px 8px;color:var(--text-2);max-width:120px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(typeof resolveContactDisplayName === 'function' ? resolveContactDisplayName(r.chat_id || '') : ((r.chat_id || '').split('@')[0]))}</td>
          <td style="padding:5px 8px;color:var(--text-2);white-space:nowrap;">${escapeHtml(r.source || '-')}</td>
          <td style="padding:5px 8px;color:${resultColor};font-weight:500;">${escapeHtml(resultText)}</td>
        `;
        tr.onmouseenter = () => { tr.style.background = 'var(--hover-overlay)'; };
        tr.onmouseleave = () => { tr.style.background = ''; };
        tr.onclick = () => {
          const existing = document.getElementById('autoLogDetailOverlay');
          if (existing) existing.remove();
          const ov = document.createElement('div');
          ov.id = 'autoLogDetailOverlay';
          ov.className = 'sub-overlay';
          ov.onclick = (e) => { if (e.target === ov) ov.remove(); };
          const card = document.createElement('div');
          card.className = 'overlay-card overlay-card--wide';
          const hdr = document.createElement('div');
          hdr.className = 'overlay-header';
          hdr.innerHTML = `<span style="font-weight:600;color:var(--text-1);font-size:14px">${escapeHtml(r.rule_name || 'Rule #' + r.rule_id)}</span>`;
          const xBtn = document.createElement('button'); xBtn.type = 'button'; xBtn.innerHTML = '&times;';
          xBtn.style.cssText = 'background:none;border:none;color:var(--text-2);font-size:20px;cursor:pointer;';
          xBtn.onclick = () => ov.remove(); hdr.appendChild(xBtn); card.appendChild(hdr);
          const pre = document.createElement('pre');
          pre.className = 'log-block';
          pre.textContent = JSON.stringify({
            time: new Date(r.ts).toLocaleString(),
            type: logType.toLowerCase(),
            rule: { id: r.rule_id, flowId: r.flow_id, name: r.rule_name, trigger: r.trigger_type, action: r.action_type },
            run: { source: r.source, status: r.status, matched: r.matched, summary: r.summary },
            session: r.session_id, chat: r.chat_id, sender: r.sender, result: r.action_result
          }, null, 2);
          card.appendChild(pre); ov.appendChild(card); document.body.appendChild(ov);
        };
        tbody.appendChild(tr);
      }
    };
    renderAutoRows('');
    let _autoFilterTimer;
    filterInput.addEventListener('input', () => {
      clearTimeout(_autoFilterTimer);
      _autoFilterTimer = setTimeout(() => renderAutoRows(filterInput.value.trim().toLowerCase()), 200);
    });

    if (rows.length === limit) {
      const more = document.createElement('button');
      more.style.cssText = 'margin-top:8px;background:var(--bg-3);border:none;color:var(--text-1);border-radius:6px;padding:6px 14px;cursor:pointer;font-size:12px;';
      more.textContent = 'Load more';
      more.onclick = () => { bodyEl.innerHTML = ''; loadAutomationLogsIntoBody(bodyEl, offset + limit); };
      bodyEl.appendChild(more);
    }
  } catch {
    bodyEl.insertAdjacentHTML('beforeend', '<div style="font-size:12px;color:#ef4444;padding:12px;">Failed to load automation logs.</div>');
  }
}


async function loadActionLogsIntoBody(bodyEl, offset = 0) {
  const limit = 100;
  bodyEl.innerHTML = '<div style="font-size:11px;color:var(--text-2);padding:4px 0 8px;">User action log - login, register, profile, and session events.</div>';

  const toolbar = document.createElement('div');
  toolbar.style.cssText = 'display:flex;gap:6px;align-items:center;margin-bottom:8px;flex-wrap:wrap;';
  const filterInput = document.createElement('input');
  filterInput.type = 'text';
  filterInput.placeholder = 'Filter by user or action...';
  filterInput.style.cssText = 'flex:1;min-width:120px;max-width:220px;padding:5px 10px;border-radius:6px;border:1px solid var(--bg-4);background:var(--bg-3);color:var(--text-1);font-size:12px;outline:none;';
  const refreshBtn = document.createElement('button');
  refreshBtn.type = 'button';
  refreshBtn.style.cssText = 'padding:5px 10px;border-radius:6px;border:1px solid var(--bg-4);background:var(--bg-3);color:var(--text-1);font-size:12px;cursor:pointer;';
  refreshBtn.innerHTML = '<i class="bi bi-arrow-clockwise"></i> Refresh';
  refreshBtn.onclick = () => { bodyEl.innerHTML = ''; loadActionLogsIntoBody(bodyEl, 0); };
  const clearBtn = document.createElement('button');
  clearBtn.type = 'button';
  clearBtn.style.cssText = 'padding:5px 10px;border-radius:6px;border:1px solid #ef4444;background:transparent;color:#ef4444;font-size:12px;cursor:pointer;';
  clearBtn.textContent = 'Clear all';
  clearBtn.onclick = async () => {
    if (!confirm('Delete all action logs?')) return;
    try { await apiFetch('/api/logs/actions', { method: 'DELETE' }); loadActionLogsIntoBody(bodyEl, 0); } catch {}
  };
  toolbar.appendChild(filterInput); toolbar.appendChild(refreshBtn); toolbar.appendChild(clearBtn);
  bodyEl.appendChild(toolbar);

  let allRows = [];
  try {
    const res = await apiFetch(`/api/logs/actions?limit=${limit}&offset=${offset}`);
    const data = await res.json();
    allRows = data.data || [];
  } catch {
    bodyEl.insertAdjacentHTML('beforeend', '<div style="font-size:12px;color:#ef4444;padding:12px;">Failed to load action logs.</div>');
    return;
  }

  if (!allRows.length) {
    bodyEl.insertAdjacentHTML('beforeend', '<div style="font-size:12px;color:var(--text-2);padding:12px;">No action logs yet.</div>');
    return;
  }

  const table = document.createElement('table');
  table.className = 'data-table';
  table.innerHTML = `<thead><tr style="color:var(--text-2);border-bottom:1px solid var(--bg-3);">
    <th style="padding:6px 8px;text-align:left;white-space:nowrap;">Time</th>
    <th style="padding:6px 8px;text-align:left;">User</th>
    <th style="padding:6px 8px;text-align:left;">Action</th>
    <th style="padding:6px 8px;text-align:left;">Detail</th>
    <th style="padding:6px 8px;text-align:left;">IP</th>
  </tr></thead>`;
  const tbody = document.createElement('tbody');
  table.appendChild(tbody);
  bodyEl.appendChild(table);
  if (allRows.length === limit) {
    const more = document.createElement('button');
    more.style.cssText = 'margin-top:8px;background:var(--bg-3);border:none;color:var(--text-1);border-radius:6px;padding:6px 14px;cursor:pointer;font-size:12px;';
    more.textContent = 'Load more';
    more.onclick = () => { bodyEl.innerHTML = ''; loadActionLogsIntoBody(bodyEl, offset + limit); };
    bodyEl.appendChild(more);
  }

  const renderRows = (filter) => {
    tbody.innerHTML = '';
    const filtered = filter
      ? allRows.filter(r => (r.username || '').toLowerCase().includes(filter) || (r.action || '').toLowerCase().includes(filter) || (r.ip || '').includes(filter))
      : allRows;
    for (const r of filtered) {
      let detail = '';
      try { detail = r.detail ? JSON.stringify(JSON.parse(r.detail)) : ''; } catch { detail = r.detail || ''; }
      const tr = document.createElement('tr');
      tr.style.cssText = 'border-bottom:1px solid var(--bg-4);';
      tr.innerHTML = `
        <td style="padding:5px 8px;color:var(--text-2);white-space:nowrap;">${escapeHtml(new Date(r.ts).toLocaleString())}</td>
        <td style="padding:5px 8px;color:var(--text-1);">${escapeHtml(r.username || r.user_id || '-')}</td>
        <td style="padding:5px 8px;color:#00a884;font-weight:500;">${escapeHtml(r.action)}</td>
        <td style="padding:5px 8px;color:var(--text-2);max-width:200px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" title="${escapeHtml(detail)}">${escapeHtml(detail)}</td>
        <td style="padding:5px 8px;color:var(--text-2);">${escapeHtml(r.ip || '-')}</td>
      `;
      tr.style.cursor = 'pointer';
      tr.onmouseenter = () => { tr.style.background = 'var(--hover-overlay)'; };
      tr.onmouseleave = () => { tr.style.background = ''; };
      tr.onclick = () => {
        const existing = document.getElementById('actionLogDetailOverlay');
        if (existing) existing.remove();
        const ov = document.createElement('div');
        ov.id = 'actionLogDetailOverlay';
        ov.className = 'sub-overlay';
        ov.onclick = (e) => { if (e.target === ov) ov.remove(); };
        const card = document.createElement('div');
        card.className = 'overlay-card overlay-card--wide';
        const hdr = document.createElement('div');
        hdr.className = 'overlay-header';
        const hdrTitle = document.createElement('span');
        hdrTitle.style.cssText = 'font-weight:600;color:var(--text-1);font-size:14px';
        hdrTitle.textContent = r.action || 'Action';
        hdr.appendChild(hdrTitle);
        const xBtn = document.createElement('button'); xBtn.type = 'button'; xBtn.innerHTML = '&times;';
        xBtn.style.cssText = 'background:none;border:none;color:var(--text-2);font-size:20px;cursor:pointer;';
        xBtn.onclick = () => ov.remove(); hdr.appendChild(xBtn); card.appendChild(hdr);
        const pre = document.createElement('pre');
        pre.className = 'log-block';
        try {
          pre.textContent = JSON.stringify({
            time: new Date(r.ts).toLocaleString(), user: r.username || r.user_id, action: r.action,
            detail: r.detail ? JSON.parse(r.detail) : null, ip: r.ip
          }, null, 2);
        } catch { pre.textContent = JSON.stringify(r, null, 2); }
        card.appendChild(pre); ov.appendChild(card); document.body.appendChild(ov);
      };
      tbody.appendChild(tr);
    }
  };

  renderRows('');
  let _filterTimer;
  filterInput.addEventListener('input', () => {
    clearTimeout(_filterTimer);
    _filterTimer = setTimeout(() => renderRows(filterInput.value.trim().toLowerCase()), 200);
  });
}



async function loadWebhookLogsIntoBody(bodyEl, offset = 0) {
  const limit = 50;
  bodyEl.innerHTML = '<div style="font-size:11px;color:var(--text-2);padding:4px 0 8px;">Webhook delivery history (most recent first).</div>';

  const searchRow = document.createElement('div');
  searchRow.style.cssText = 'display:flex;gap:6px;align-items:center;margin-bottom:8px;flex-wrap:wrap;';
  const filterInput = document.createElement('input');
  filterInput.type = 'text';
  filterInput.placeholder = 'Filter by event or URL...';
  filterInput.style.cssText = 'flex:1;min-width:120px;max-width:220px;padding:5px 10px;border-radius:6px;border:1px solid var(--bg-4);background:var(--bg-3);color:var(--text-1);font-size:12px;outline:none;';

  const reloadBtn = document.createElement('button');
  reloadBtn.type = 'button';
  reloadBtn.style.cssText = 'padding:5px 10px;border-radius:6px;border:1px solid var(--bg-4);background:var(--bg-3);color:var(--text-1);font-size:12px;cursor:pointer;';
  reloadBtn.innerHTML = '<i class="bi bi-arrow-clockwise"></i> Refresh';
  reloadBtn.onclick = () => loadWebhookLogsIntoBody(bodyEl, 0);

  const clearAllBtn = document.createElement('button');
  clearAllBtn.type = 'button';
  clearAllBtn.style.cssText = 'padding:5px 10px;border-radius:6px;border:1px solid #ef4444;background:transparent;color:#ef4444;font-size:12px;cursor:pointer;';
  clearAllBtn.textContent = 'Clear all';
  clearAllBtn.onclick = async () => {
    if (!confirm('Delete all webhook logs?')) return;
    try {
      await apiFetch('/api/logs/webhook', { method: 'DELETE' });
      loadWebhookLogsIntoBody(bodyEl, 0);
    } catch {}
  };

  const exportWhBtn = document.createElement('button');
  exportWhBtn.type = 'button';
  exportWhBtn.style.cssText = 'padding:5px 10px;border-radius:6px;border:1px solid var(--bg-4);background:var(--bg-3);color:var(--text-1);font-size:12px;cursor:pointer;';
  exportWhBtn.innerHTML = '<i class="bi bi-download"></i> CSV';
  exportWhBtn.onclick = () => {
    if (!logs.length) return;
    const rows = [['Time','Session','Event','URL','Status','ms','Payload','Response']];
    logs.forEach(l => rows.push([new Date(l.ts||0).toISOString(),l.session_id||'',l.event||'',l.url||'',l.status||'',l.duration_ms??'',l.payload||'',l.response||'']));
    const csv = rows.map(r => r.map(v => `"${String(v).replace(/"/g,'""')}"`).join(',')).join('\n');
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([csv],{type:'text/csv'})); a.download = 'webhook_logs.csv'; a.click();
  };

  searchRow.appendChild(filterInput);
  searchRow.appendChild(reloadBtn);
  searchRow.appendChild(exportWhBtn);
  searchRow.appendChild(clearAllBtn);
  bodyEl.appendChild(searchRow);

  const tableWrap = document.createElement('div');
  tableWrap.style.cssText = 'overflow-x:auto';
  const table = document.createElement('table');
  table.className = 'user-table';
  table.style.fontSize = '11px';
  table.innerHTML = '<thead><tr><th>Time</th><th>Session</th><th>Event</th><th>URL</th><th>Status</th><th>ms</th></tr></thead>';
  const tbody = document.createElement('tbody');

  let logs = [];
  try {
    const res = await apiFetch(`/api/logs/webhook?limit=${limit}&offset=${offset}`);
    const data = await res.json();
    if (!data.success) throw new Error(data.message);
    logs = data.data || [];
  } catch {
    tableWrap.insertAdjacentHTML('beforeend', '<div class="text-danger small">Failed to load logs.</div>');
  }

  const renderRows = (filter) => {
    tbody.innerHTML = '';
    const filtered = filter
      ? logs.filter(l => (l.event || '').includes(filter) || (l.url || '').includes(filter))
      : logs;
    filtered.forEach((l) => {
      const tr = document.createElement('tr');
      tr.style.cursor = 'pointer';
      const ts = l.ts ? new Date(l.ts).toLocaleTimeString() : '';
      const statusClass = !l.status || l.status >= 400 ? 'text-danger' : 'text-success';
      const shortUrl = l.url ? l.url.replace(/^https?:\/\//, '').slice(0, 40) : '';
      const sessionLabel = _sessionPhoneFirstLabel(l.session_id);
      tr.innerHTML =
        `<td style="white-space:nowrap">${escapeHtml(ts)}</td>` +
        `<td style="max-width:100px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${escapeHtml(sessionLabel || l.session_id || '')}</td>` +
        `<td><span class="badge bg-secondary">${escapeHtml(l.event || '')}</span></td>` +
        `<td style="max-width:160px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${escapeHtml(l.url || '')}">${escapeHtml(shortUrl)}</td>` +
        `<td class="${statusClass}">${escapeHtml(String(l.status || 'err'))}</td>` +
        `<td>${l.duration_ms != null ? escapeHtml(String(l.duration_ms)) : ''}</td>`;
      tr.onclick = () => openLogDetailPopup(l, 'webhook');
      tbody.appendChild(tr);
    });
    if (!filtered.length) {
      tbody.innerHTML = '<tr><td colspan="6" class="text-secondary small" style="text-align:center;padding:12px">No webhook logs found.</td></tr>';
    }
  };

  filterInput.addEventListener('input', () => renderRows(filterInput.value.trim()));
  renderRows('');
  table.appendChild(tbody);
  tableWrap.appendChild(table);
  bodyEl.appendChild(tableWrap);

  const pagRow = document.createElement('div');
  pagRow.style.cssText = 'display:flex;gap:8px;align-items:center;margin-top:8px;font-size:12px;color:var(--text-2)';
  if (offset > 0) {
    const prevBtn = document.createElement('button');
    prevBtn.className = 'btn btn-outline-secondary btn-sm';
    prevBtn.textContent = '< Prev';
    prevBtn.onclick = () => loadWebhookLogsIntoBody(bodyEl, Math.max(0, offset - limit));
    pagRow.appendChild(prevBtn);
  }
  pagRow.appendChild(document.createTextNode(`Showing ${offset + 1}-${offset + logs.length}`));
  if (logs.length === limit) {
    const nextBtn = document.createElement('button');
    nextBtn.className = 'btn btn-outline-secondary btn-sm';
    nextBtn.textContent = 'Next >';
    nextBtn.onclick = () => loadWebhookLogsIntoBody(bodyEl, offset + limit);
    pagRow.appendChild(nextBtn);
  }
  bodyEl.appendChild(pagRow);
}

// =============================================================
// Log detail popup (T3)


function openLogDetailPopup(log, type = 'api') {
  const existing = document.getElementById('logDetailPopup');
  if (existing) existing.remove();

  const overlay = document.createElement('div');
  overlay.id = 'logDetailPopup';
  overlay.className = 'overlay';
  overlay.style.zIndex = 10000;

  const card = document.createElement('div');
  card.className = 'overlay-card';

  const hdr = document.createElement('div');
  hdr.className = 'overlay-header';
  const titleParts = type === 'webhook'
    ? `<span class="badge bg-secondary me-2">${escapeHtml(log.event || '')}</span><span style="font-size:13px;color:var(--text-2)">${escapeHtml(log.url || '')}</span>`
    : `<span class="badge bg-secondary me-2">${escapeHtml(log.method || '')}</span><span style="font-size:13px;color:var(--text-2)">${escapeHtml(log.path || '')}</span>`;
  hdr.innerHTML = `<div>${titleParts}</div>`;
  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.innerHTML = '<i class="bi bi-x-lg"></i>';
  closeBtn.className = 'overlay-close';
  closeBtn.onclick = () => overlay.remove();
  hdr.appendChild(closeBtn);
  card.appendChild(hdr);

  const body = document.createElement('div');
  body.className = 'overlay-body overlay-body--col-gap';

  function metaRow(label, value, cls) {
    const row = document.createElement('div');
    row.style.cssText = 'display:flex;gap:10px;align-items:baseline;';
    row.innerHTML = `<span style="font-size:11px;color:var(--text-2);text-transform:uppercase;letter-spacing:.4px;width:80px;flex-shrink:0">${escapeHtml(label)}</span><span style="font-size:12px;color:${cls || '#e9edef'}">${escapeHtml(value || '-')}</span>`;
    return row;
  }

  function jsonBlock(label, raw) {
    const wrap = document.createElement('div');
    const lbl = document.createElement('div');
    lbl.style.cssText = 'font-size:11px;color:var(--text-2);text-transform:uppercase;letter-spacing:.4px;margin-bottom:4px;display:flex;align-items:center;justify-content:space-between;';
    lbl.innerHTML = `<span>${label}</span>`;
    const copyBtn = document.createElement('button');
    copyBtn.type = 'button';
    copyBtn.textContent = 'Copy';
    copyBtn.style.cssText = 'background:var(--bg-3);border:1px solid var(--bg-4);color:var(--text-1);border-radius:4px;padding:1px 7px;font-size:11px;cursor:pointer;';
    copyBtn.onclick = () => { navigator.clipboard.writeText(raw || '').catch(() => {}); showToast('Copied'); };
    lbl.appendChild(copyBtn);
    wrap.appendChild(lbl);
    const pre = document.createElement('pre');
    pre.style.cssText = 'background:var(--bg-0);border-radius:6px;padding:10px 12px;font-size:11px;color:var(--text-1);overflow-x:auto;max-height:200px;overflow-y:auto;margin:0;word-break:break-all;white-space:pre-wrap;';
    let pretty = raw || '';
    try { pretty = JSON.stringify(JSON.parse(raw), null, 2); } catch {}
    pre.textContent = pretty;
    wrap.appendChild(pre);
    return wrap;
  }

  const ts = log.ts ? new Date(log.ts).toLocaleString() : '-';
  const statusColor = !log.status || log.status >= 400 ? '#ef4444' : log.status >= 300 ? '#f59e0b' : '#00a884';

  if (type === 'api') {
    body.appendChild(metaRow('Time', ts));
    body.appendChild(metaRow('Method', log.method));
    body.appendChild(metaRow('Path', log.path));
    body.appendChild(metaRow('Status', log.status, statusColor));
    body.appendChild(metaRow('Duration', log.duration_ms != null ? log.duration_ms + ' ms' : null));
    body.appendChild(metaRow('API Key', log.api_key ? log.api_key.slice(0, 16) + '...' : null));
    if (log.login_session_id) body.appendChild(metaRow('Login Session', log.session_label ? `${log.session_label} (#${log.login_session_id})` : `#${log.login_session_id}`));
    if (log.body) body.appendChild(jsonBlock('Request Body', log.body));
    if (log.response) body.appendChild(jsonBlock('Response', log.response));
  } else {
    body.appendChild(metaRow('Time', ts));
    body.appendChild(metaRow('Session', _sessionPhoneFirstLabel(log.session_id) || log.session_id));
    body.appendChild(metaRow('Event', log.event));
    body.appendChild(metaRow('URL', log.url));
    body.appendChild(metaRow('Status', log.status, statusColor));
    body.appendChild(metaRow('Duration', log.duration_ms != null ? log.duration_ms + ' ms' : null));
    if (log.payload) body.appendChild(jsonBlock('Payload', log.payload));
    if (log.response) body.appendChild(jsonBlock('Response', log.response));
  }

  card.appendChild(body);
  overlay.appendChild(card);
  document.body.appendChild(overlay);
  overlay.onclick = (e) => { if (e.target === overlay) overlay.remove(); };
}


async function loadUsersIntoBody(bodyEl) {
  bodyEl.innerHTML = '<div class="small text-secondary mb-2">Manage dashboard users and roles.</div>';

  const addBtn = document.createElement('button');
  addBtn.type = 'button';
  addBtn.className = 'btn btn-success btn-sm mb-2';
  addBtn.textContent = '+ New user';
  addBtn.onclick = () => {
    openSimpleFormOverlay({
      title: 'Create user',
      submitLabel: 'Create',
      fields: [
        { name: 'name', label: 'Display Name', type: 'text', placeholder: 'Optional name' },
        { name: 'email', label: 'Email', type: 'email', placeholder: 'name@example.com' },
        { name: 'phone', label: 'Phone', type: 'text', placeholder: '+8801...' },
        { name: 'password', label: 'Password', type: 'password', placeholder: '******' },
        {
          name: 'role', label: 'Role', type: 'select',
          options: [
            { value: 'viewer', label: 'Viewer' },
            { value: 'user', label: 'User' },
            { value: 'moderator', label: 'Moderator' },
            { value: 'admin', label: 'Admin' },
            { value: 'super_admin', label: 'Super Admin' },
          ],
        },
      ],
      onSubmit: async (values, overlay) => {
        if ((!values.email && !values.phone) || !values.password) { showToast('Email or phone and password are required'); return; }
        const res = await apiFetch('/api/register', {
          method: 'POST',
          body: JSON.stringify({
            name: values.name,
            email: values.email,
            phone: values.phone,
            password: values.password,
            role: values.role,
          }),
        });
        const data = await res.json();
        if (!data.success) { showToast(data.message || 'Failed to create user'); return; }
        overlay.remove();
        loadUsersIntoBody(bodyEl);
      },
    });
  };
  bodyEl.appendChild(addBtn);

  let users = [];
  try {
    const res = await apiFetch('/api/users');
    const data = await res.json();
    if (!data.success) throw new Error(data.message);
    users = data.data || [];
  } catch {
    bodyEl.insertAdjacentHTML('beforeend', '<div class="text-danger small">Failed to load users.</div>');
    return;
  }

  const table = document.createElement('table');
  table.className = 'user-table';
  table.innerHTML = '<thead><tr><th>ID</th><th>User</th><th>Role</th><th>Plan</th><th>Features</th><th>Active</th><th>Last login</th><th></th></tr></thead>';
  const tbody = document.createElement('tbody');

  users.forEach((u) => {
    const tr = document.createElement('tr');
    const badgeClass =
      u.role === 'super_admin' ? 'badge-role badge-role-super' :
      u.role === 'admin' ? 'badge-role badge-role-admin' : 'badge-role badge-role-user';
    const lastLogin = u.last_login_at ? new Date(u.last_login_at).toLocaleDateString() : '-';
    const planBadge = u.plan === 'enterprise' ? '#f59e0b' : u.plan === 'pro' ? '#6366f1' : '#8696a0';
    const features = typeof getUserFeatureFlags === 'function' ? getUserFeatureFlags(u) : (u.features || { ui: true, api: true, automation: true });
    tr.innerHTML =
      `<td>${escapeHtml(String(u.id))}</td><td>${escapeHtml(_userPrimaryLabel(u))}</td>` +
      `<td><span class="${escapeHtml(badgeClass)}">${escapeHtml(u.role)}</span></td>` +
      `<td><span style="font-size:11px;color:${planBadge};font-weight:600;">${escapeHtml(u.plan || 'free')}</span></td>` +
      `<td></td>` +
      `<td>${u.active ? 'Yes' : 'No'}</td>` +
      `<td style="font-size:11px;color:var(--text-2);">${escapeHtml(lastLogin)}</td>`;

    const featureCell = tr.querySelectorAll('td')[4];
    const featureWrap = document.createElement('div');
    featureWrap.className = 'admin-package-feature-toggles';
    const featureOptions = [
      { key: 'ui', label: 'UI' },
      { key: 'api', label: 'API' },
      { key: 'automation', label: 'Automation' },
    ];
    featureOptions.forEach(({ key, label }) => {
      const item = document.createElement('label');
      item.className = 'admin-package-feature-toggle';
      const input = document.createElement('input');
      input.type = 'checkbox';
      input.checked = features[key] !== false;
      input.onchange = async () => {
        const next = {
          ui: featureWrap.querySelector('input[data-feature="ui"]')?.checked ?? true,
          api: featureWrap.querySelector('input[data-feature="api"]')?.checked ?? true,
          automation: featureWrap.querySelector('input[data-feature="automation"]')?.checked ?? true,
        };
        if (!next.ui && !next.api) {
          input.checked = true;
          showToast('At least UI or API must stay enabled');
          return;
        }
        input.disabled = true;
        const r = await apiFetch(`/api/users/${u.id}/features`, { method: 'PUT', body: JSON.stringify(next) });
        const rd = await r.json();
        input.disabled = false;
        if (!rd.success) {
          input.checked = !input.checked;
          showToast(rd.message || 'Failed');
          return;
        }
        u.features = rd.data?.features || next;
        showToast('Feature access updated');
      };
      input.dataset.feature = key;
      item.appendChild(input);
      item.appendChild(document.createTextNode(label));
      featureWrap.appendChild(item);
    });
    featureCell.appendChild(featureWrap);

    const td = document.createElement('td');
    td.className = 'd-flex gap-1 justify-content-end';

    // Single Manage action â€” all editing done inside the detail overlay
    const manageBtn = document.createElement('button');
    manageBtn.type = 'button';
    manageBtn.className = 'btn btn-outline-light btn-xs btn-sm';
    manageBtn.textContent = 'Manage';
    manageBtn.onclick = () => _adminViewUserDetail(u.id);
    td.appendChild(manageBtn);
    tr.appendChild(td);
    tbody.appendChild(tr);
  });

  table.appendChild(tbody);
  bodyEl.appendChild(table);
}

const API_ENDPOINT_GROUP_ORDER = [
  'System',
  'Auth',
  'Sessions',
  'Chat History',
  'Messaging',
  'Contacts',
  'Scheduling',
  'Groups',
  'Communities',
  'Newsletters',
  'Invites & Calls',
  'Profile & Privacy',
  'Business',
  'Automation',
  'Links',
  'Admin',
  'Logs',
  'Admin Debug',
];

const API_ENDPOINT_CATEGORIES = [
  {
    id: 'start',
    label: 'Start & Auth',
    description: 'Health, login, API keys, and WhatsApp sessions',
    icon: 'bi-key',
    groups: ['System', 'Auth', 'Sessions'],
  },
  {
    id: 'conversations',
    label: 'Chats & Messages',
    description: 'Read chats, send messages, contacts, and scheduling',
    icon: 'bi-chat-dots',
    groups: ['Chat History', 'Messaging', 'Contacts', 'Scheduling'],
  },
  {
    id: 'spaces',
    label: 'Groups & Channels',
    description: 'Groups, communities, newsletters, invites, and calls',
    icon: 'bi-people',
    groups: ['Groups', 'Communities', 'Newsletters', 'Invites & Calls'],
  },
  {
    id: 'profile_business',
    label: 'Profile & Business',
    description: 'Profile, privacy, catalog, labels, and quick replies',
    icon: 'bi-person-vcard',
    groups: ['Profile & Privacy', 'Business'],
  },
  {
    id: 'automation',
    label: 'Automation',
    description: 'Flows, moderation, and autoresponders',
    icon: 'bi-diagram-3',
    groups: ['Automation'],
  },
  {
    id: 'admin',
    label: 'Admin & Logs',
    description: 'Links, users, permissions, logs, and debug tools',
    icon: 'bi-shield-lock',
    groups: ['Links', 'Admin', 'Logs', 'Admin Debug'],
  },
];

const API_ENDPOINT_CATEGORY_BY_GROUP = new Map(
  API_ENDPOINT_CATEGORIES.flatMap((cat) => cat.groups.map((group) => [group, cat]))
);

function getApiEndpointCategory(group) {
  return API_ENDPOINT_CATEGORY_BY_GROUP.get(group) || {
    id: 'other',
    label: 'Other',
    description: 'Uncategorized endpoints',
    icon: 'bi-box',
    groups: [],
  };
}

function normalizeApiExplorerPath(path) {
  const cleanPath = String(path || '').split('?')[0].trim() || '/';
  const withoutApiPrefix = cleanPath.replace(/^\/api(?=\/|$)/i, '') || '/';
  return withoutApiPrefix.startsWith('/') ? withoutApiPrefix : `/${withoutApiPrefix}`;
}

function apiExplorerEndpointAllowedForFeatures(method, path, features = {}) {
  if (features.api === false) return false;
  if (features.automation === false && /^\/automation(?:\/|$)/i.test(normalizeApiExplorerPath(path))) return false;
  if (features.ui !== false) return true;

  const verb = String(method || 'GET').trim().toUpperCase();
  const normalizedPath = normalizeApiExplorerPath(path);
  if (/^\/sessions(?:\/|$)/i.test(normalizedPath)) return true;
  if (verb === 'POST' && /^\/send$/i.test(normalizedPath)) return true;
  if (verb === 'POST' && /^\/status\/send$/i.test(normalizedPath)) return true;
  if (verb === 'POST' && /^\/bulk\/send$/i.test(normalizedPath)) return true;
  if (verb === 'GET' && /^\/chats\/bulk-status\/[^/]+$/i.test(normalizedPath)) return true;
  if (verb === 'POST' && /^\/chats\/bulk-jobs$/i.test(normalizedPath)) return true;
  if (verb === 'POST' && /^\/messages\/schedule$/i.test(normalizedPath)) return true;
  if (verb === 'GET' && /^\/messages\/scheduled$/i.test(normalizedPath)) return true;
  if (['DELETE', 'PATCH', 'PUT'].includes(verb) && /^\/messages\/scheduled\/[^/]+$/i.test(normalizedPath)) return true;
  if (verb === 'POST' && /^\/messages\/scheduled\/[^/]+\/send-now$/i.test(normalizedPath)) return true;
  return false;
}

async function getApiExplorerEndpoints() {
  const res = await fetch('/api-docs.json', { cache: 'no-store' });
  if (!res.ok) throw new Error(`API docs failed with ${res.status}`);
  const docs = await res.json();
  const categories = Array.isArray(docs['x-api-categories']) && docs['x-api-categories'].length
    ? docs['x-api-categories']
    : API_ENDPOINT_CATEGORIES;
  const categoryByGroup = new Map(categories.flatMap((cat) => (cat.groups || []).map((group) => [group, cat])));
  const endpoints = [];
  const methods = new Set(['get', 'post', 'put', 'patch', 'delete']);

  Object.entries(docs.paths || {}).forEach(([path, pathItem]) => {
    Object.entries(pathItem || {}).forEach(([methodLower, operation]) => {
      if (!methods.has(methodLower) || !operation) return;
      const method = methodLower.toUpperCase();
      const group = operation['x-group'] || operation.tags?.[0] || 'Other';
      const features = typeof getUserFeatureFlags === 'function'
        ? getUserFeatureFlags(state.user)
        : { ui: true, api: true, automation: true };
      if (features.automation === false && group === 'Automation') return;
      if (!apiExplorerEndpointAllowedForFeatures(method, path, features)) return;
      const category = categoryByGroup.get(group) || categories.find((cat) => cat.id === operation['x-category']) || getApiEndpointCategory(group);
      const bodyExample = operation.requestBody?.content?.['application/json']?.example;
      endpoints.push({
        group,
        label: operation['x-endpoint-label'] || `${method} ${String(path).replace(/^\/api/, '') || '/'}`,
        method,
        path,
        body: method === 'GET' || method === 'DELETE' ? null : (bodyExample && typeof bodyExample === 'object' ? bodyExample : {}),
        help: operation.summary || operation.description || '',
        __index: endpoints.length,
        __categoryId: category.id,
        __categoryLabel: category.label,
      });
    });
  });

  const rank = new Map(API_ENDPOINT_GROUP_ORDER.map((group, index) => [group, index]));
  endpoints.sort((a, b) => {
    const rankA = rank.has(a.group) ? rank.get(a.group) : Number.MAX_SAFE_INTEGER;
    const rankB = rank.has(b.group) ? rank.get(b.group) : Number.MAX_SAFE_INTEGER;
    if (rankA !== rankB) return rankA - rankB;
    if (a.group !== b.group) return String(a.group).localeCompare(String(b.group));
    if (a.path !== b.path) return String(a.path).localeCompare(String(b.path));
    return String(a.method).localeCompare(String(b.method));
  });
  endpoints.forEach((endpoint, index) => { endpoint.__index = index; });
  return { endpoints, categories };
}



async function buildApiExplorer(bodyEl, prefill = null) {
  bodyEl.innerHTML = '<div style="color:var(--text-2);font-size:12px;">Loading API catalog...</div>';
  const existingPadding = bodyEl.style.padding || '';
  bodyEl.classList.add('api-explorer-shell');
  bodyEl.style.cssText = 'display:flex;flex-direction:column;gap:8px;min-height:0;overflow-y:auto';
  if (existingPadding) bodyEl.style.padding = existingPadding;
  let catalog;
  try {
    catalog = await getApiExplorerEndpoints();
  } catch (err) {
    bodyEl.innerHTML = `<div style="color:#ef4444;font-size:12px;">${escapeHtml(err.message || 'Failed to load API docs.')}</div>`;
    return;
  }
  bodyEl.innerHTML = '';
  const explorerEndpoints = catalog.endpoints;
  const explorerCategories = catalog.categories;

  // â”€â”€ API Key section â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
  const keySection = document.createElement('div');
  keySection.className = 'api-explorer-key-section';

  const keyTitle = document.createElement('div');
  keyTitle.className = 'api-explorer-section-title';
  keyTitle.textContent = 'Your API Key';

  const keyRow = document.createElement('div');
  keyRow.className = 'api-explorer-key-row';

  const keyInput = document.createElement('input');
  keyInput.type = 'text';
  keyInput.readOnly = true;
  keyInput.value = 'Click Reveal to load';
  keyInput.style.cssText = 'flex:1;background:var(--bg-2);border:1px solid var(--bg-3);border-radius:6px;color:var(--text-1);padding:5px 8px;font-family:monospace;font-size:12px;min-width:0';

  let currentApiKey = null;
  async function loadApiKey() {
    const res = await apiFetch('/api/api-key');
    const data = await res.json();
    if (!data.success) throw new Error(data.message || 'Failed to load API key');
    currentApiKey = data.data?.apiKey || null;
    keyInput.value = currentApiKey || '(no key)';
  }

  const revealBtn = document.createElement('button');
  revealBtn.type = 'button';
  revealBtn.textContent = 'Reveal';
  revealBtn.style.cssText = 'padding:4px 10px;font-size:12px;border-radius:6px;border:1px solid var(--bg-3);background:var(--bg-3);color:var(--text-1);cursor:pointer;white-space:nowrap;flex-shrink:0';
  revealBtn.onclick = async () => {
    revealBtn.disabled = true;
    const prev = revealBtn.textContent;
    revealBtn.textContent = '...';
    try { await loadApiKey(); } catch (err) { showToast(err.message || 'Failed to load API key'); }
    revealBtn.textContent = prev;
    revealBtn.disabled = false;
  };

  const copyBtn = document.createElement('button');
  copyBtn.type = 'button';
  copyBtn.textContent = 'Copy';
  copyBtn.style.cssText = 'padding:4px 10px;font-size:12px;border-radius:6px;border:1px solid var(--bg-3);background:var(--bg-3);color:var(--text-1);cursor:pointer;white-space:nowrap;flex-shrink:0';
  copyBtn.onclick = async () => {
    try {
      if (!currentApiKey) await loadApiKey();
      if (!currentApiKey) return;
      navigator.clipboard.writeText(currentApiKey).then(() => {
      copyBtn.textContent = 'Copied!';
      setTimeout(() => { copyBtn.textContent = 'Copy'; }, 1500);
      });
    } catch (err) { showToast(err.message || 'Failed to load API key'); }
  };

  const resetBtn = document.createElement('button');
  resetBtn.type = 'button';
  resetBtn.textContent = 'Reset';
  resetBtn.style.cssText = 'padding:4px 10px;font-size:12px;border-radius:6px;border:1px solid rgba(239,68,68,.4);background:transparent;color:#ef4444;cursor:pointer;white-space:nowrap;flex-shrink:0';
  resetBtn.onclick = async () => {
    if (!confirm('Generate a new API key? The old key will stop working immediately.')) return;
    resetBtn.disabled = true;
    resetBtn.textContent = '...';
    try {
      const res = await fetch('/api/api-key/reset', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Session-Token': state.user?.loginToken || '',
          'X-User-Token': state.user?.loginToken || '',
        },
        body: JSON.stringify({})
      });
      const data = await res.json();
      if (data.success) {
        currentApiKey = data.data?.apiKey || null;
        keyInput.value = currentApiKey || '(no key)';
        resetBtn.textContent = 'Reset';
        copyBtn.textContent = 'Copy';
      } else {
        showToast(data.message || 'Reset failed');
      }
    } catch (e) {
      showToast('Network error');
    } finally {
      resetBtn.disabled = false;
      if (resetBtn.textContent === '...') resetBtn.textContent = 'Reset';
    }
  };

  keyRow.appendChild(keyInput);
  keyRow.appendChild(revealBtn);
  keyRow.appendChild(copyBtn);
  keyRow.appendChild(resetBtn);
  keySection.appendChild(keyTitle);
  keySection.appendChild(keyRow);

  const divider = document.createElement('hr');
  divider.style.cssText = 'border-color:var(--bg-4);margin:0';

  const endpointSel = document.createElement('select');
  endpointSel.className = 'form-select form-select-sm bg-dark text-light border-secondary mt-1';
  endpointSel.style.display = 'none';

  let currentGroup = null;
  let optGroup = null;
  explorerEndpoints.forEach((ep, i) => {
    if (ep.group !== currentGroup) {
      currentGroup = ep.group;
      optGroup = document.createElement('optgroup');
      optGroup.label = ep.group;
      endpointSel.appendChild(optGroup);
    }
    const opt = document.createElement('option');
    opt.value = i;
    opt.textContent = ep.label;
    optGroup.appendChild(opt);
  });

  const browserWrap = document.createElement('div');
  browserWrap.className = 'api-explorer-browser';

  const categoryRail = document.createElement('div');
  categoryRail.className = 'api-explorer-category-rail';

  const endpointPanel = document.createElement('div');
  endpointPanel.className = 'api-explorer-endpoint-panel';

  const endpointToolbar = document.createElement('div');
  endpointToolbar.className = 'api-explorer-toolbar';

  const groupSelect = document.createElement('select');
  groupSelect.className = 'api-explorer-group-select';
  groupSelect.setAttribute('aria-label', 'Filter endpoint group');

  const searchInput = document.createElement('input');
  searchInput.type = 'search';
  searchInput.className = 'api-explorer-search';
  searchInput.placeholder = 'Search endpoints';
  searchInput.autocomplete = 'off';

  const selectedSummary = document.createElement('div');
  selectedSummary.className = 'api-explorer-selected-summary';

  const endpointList = document.createElement('div');
  endpointList.className = 'api-explorer-endpoint-list';

  endpointToolbar.appendChild(groupSelect);
  endpointToolbar.appendChild(searchInput);
  endpointPanel.appendChild(endpointToolbar);
  endpointPanel.appendChild(endpointList);
  browserWrap.appendChild(endpointPanel);

  const categoryStats = explorerCategories
    .map((cat) => ({
      ...cat,
      count: explorerEndpoints.filter((ep) => ep.__categoryId === cat.id).length,
      groupsText: cat.groups.filter((group) => explorerEndpoints.some((ep) => ep.group === group)).join(', '),
    }))
    .filter((cat) => cat.count > 0);
  const sendDefaultIndex = explorerEndpoints.findIndex((ep) => ep.method === 'POST' && normalizeApiExplorerPath(ep.path) === '/send');
  const firstCategoryId = explorerEndpoints[sendDefaultIndex >= 0 ? sendDefaultIndex : 0]?.__categoryId || categoryStats[0]?.id || 'start';
  let activeCategoryId = firstCategoryId;
  let activeGroupFilter = '';
  let selectorOverlayClose = null;

  function endpointMethodColor(method) {
    if (method === 'GET') return '#22c55e';
    if (method === 'POST') return '#3b82f6';
    if (method === 'DELETE') return '#ef4444';
    if (method === 'PUT' || method === 'PATCH') return '#f59e0b';
    return '#8696a0';
  }

  function getActiveEndpointIndex() {
    const index = Number(endpointSel.value);
    return Number.isFinite(index) ? index : 0;
  }

  function renderSelectedEndpointSummary() {
    const ep = explorerEndpoints[getActiveEndpointIndex()];
    if (!ep) {
      selectedSummary.textContent = '';
      return;
    }
    const color = endpointMethodColor(ep.method);
    selectedSummary.innerHTML =
      `<span class="api-explorer-method" style="color:${color};border-color:${color}55;background:${color}18;">${escapeHtml(ep.method)}</span>` +
      `<span class="api-explorer-selected-path">${escapeHtml(ep.path)}</span>` +
      `<span class="api-explorer-selected-group">${escapeHtml(ep.__categoryLabel)} / ${escapeHtml(ep.group)}</span>`;
  }

  function renderCategoryRail() {
    categoryRail.innerHTML = '';
    categoryStats.forEach((cat) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'api-explorer-category-btn' + (cat.id === activeCategoryId ? ' is-active' : '');
      btn.innerHTML =
        `<i class="bi ${escapeHtml(cat.icon)}"></i>` +
        `<span class="api-explorer-category-copy"><span>${escapeHtml(cat.label)}</span><small>${escapeHtml(cat.description)}</small></span>` +
        `<span class="api-explorer-category-count">${cat.count}</span>`;
      btn.title = cat.groupsText || cat.label;
      btn.onclick = () => {
        activeCategoryId = cat.id;
        activeGroupFilter = '';
        renderCategoryRail();
        renderGroupSelect();
        renderEndpointList();
      };
      categoryRail.appendChild(btn);
    });
  }

  function getGroupsForActiveCategory() {
    return [...new Set(explorerEndpoints
      .map((ep) => ep.group)
      .filter(Boolean))];
  }

  function renderGroupSelect() {
    const groups = getGroupsForActiveCategory();
    if (activeGroupFilter && !groups.includes(activeGroupFilter)) activeGroupFilter = '';
    groupSelect.innerHTML = '';
    const allOpt = document.createElement('option');
    allOpt.value = '';
    allOpt.textContent = 'All groups';
    groupSelect.appendChild(allOpt);
    groups.forEach((group) => {
      const opt = document.createElement('option');
      opt.value = group;
      opt.textContent = group;
      groupSelect.appendChild(opt);
    });
    groupSelect.value = activeGroupFilter;
  }

  function renderEndpointList() {
    const query = searchInput.value.trim().toLowerCase();
    const activeIndex = getActiveEndpointIndex();
    const filtered = explorerEndpoints
      .map((ep, index) => ({ ep, index }))
      .filter(({ ep }) => !activeGroupFilter || ep.group === activeGroupFilter)
      .filter(({ ep }) => {
        if (!query) return true;
        const haystack = `${ep.method} ${ep.path} ${ep.label} ${ep.group} ${ep.help || ''}`.toLowerCase();
        return haystack.includes(query);
      });

    endpointList.innerHTML = '';
    if (!filtered.length) {
      const empty = document.createElement('div');
      empty.className = 'api-explorer-empty';
      empty.textContent = 'No endpoints match this search.';
      endpointList.appendChild(empty);
      return;
    }

    filtered.forEach(({ ep, index }) => {
      const color = endpointMethodColor(ep.method);
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'api-explorer-endpoint-card' + (index === activeIndex ? ' is-active' : '');
      btn.innerHTML =
        `<span class="api-explorer-endpoint-top">` +
          `<span class="api-explorer-method" style="color:${color};border-color:${color}55;background:${color}18;">${escapeHtml(ep.method)}</span>` +
          `<span class="api-explorer-endpoint-group">${escapeHtml(ep.group)}</span>` +
        `</span>` +
        `<span class="api-explorer-endpoint-label">${escapeHtml(ep.label)}</span>` +
        `<code>${escapeHtml(ep.path)}</code>`;
      btn.onclick = () => {
        activateEndpoint(index);
        if (selectorOverlayClose) {
          selectorOverlayClose();
          selectorOverlayClose = null;
        }
      };
      endpointList.appendChild(btn);
    });
  }

  function activateEndpoint(index) {
    if (!explorerEndpoints[index]) return;
    endpointSel.value = String(index);
    activeCategoryId = explorerEndpoints[index].__categoryId || activeCategoryId;
    activeGroupFilter = explorerEndpoints[index].group || '';
    renderGroupSelect();
    renderEndpointList();
    onEndpointChange();
  }

  const selectorBar = document.createElement('div');
  selectorBar.className = 'api-explorer-selector-bar';
  const selectorBtn = document.createElement('button');
  selectorBtn.type = 'button';
  selectorBtn.className = 'api-explorer-selector-btn';
  selectorBtn.innerHTML = '<i class="bi bi-list-ul"></i><span>API Selector</span>';
  selectorBar.appendChild(selectedSummary);
  selectorBar.appendChild(selectorBtn);
  selectedSummary.setAttribute('role', 'button');
  selectedSummary.tabIndex = 0;
  selectedSummary.title = 'Choose an API endpoint';

  function openApiSelectorModal() {
    const { body, close } = _mkOverlay({
      id: 'apiExplorerSelectorOverlay',
      title: 'API Selector',
      subtitle: 'Choose an endpoint by group or search.',
      wide: true,
      zIndex: 9600,
    });
    selectorOverlayClose = close;
    body.classList.add('api-explorer-selector-modal-body');
    body.appendChild(browserWrap);
    renderGroupSelect();
    renderEndpointList();
    const originalClose = selectorOverlayClose;
    selectorOverlayClose = () => {
      originalClose();
      selectorOverlayClose = null;
    };
  }
  selectorBtn.onclick = (event) => {
    event.stopPropagation();
    openApiSelectorModal();
  };
  selectorBar.onclick = (event) => {
    if (event.target.closest('.api-explorer-selector-btn')) return;
    openApiSelectorModal();
  };
  selectedSummary.onclick = (event) => {
    event.stopPropagation();
    openApiSelectorModal();
  };
  selectedSummary.onkeydown = (event) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      openApiSelectorModal();
    }
  };

  const pathParamsWrap = document.createElement('div');
  pathParamsWrap.className = 'api-explorer-path-params';
  pathParamsWrap.style.display = 'none';
  const pathParamInputs = new Map();

  const helpEl = document.createElement('div');
  helpEl.className = 'small';
  helpEl.style.cssText = 'color:#9ca3af;background:var(--bg-0);border-radius:6px;padding:6px 10px;display:none';

  const bodyLabel = document.createElement('div');
  bodyLabel.className = 'api-explorer-section-title';
  bodyLabel.textContent = 'Request Body (JSON)';

  const bodyTa = document.createElement('textarea');
  bodyTa.className = 'api-textarea';
  bodyTa.style.cssText = 'height:210px;font-family:monospace;font-size:12px';

  const sendBtn = document.createElement('button');
  sendBtn.type = 'button';
  sendBtn.className = 'btn btn-success btn-sm api-explorer-send-btn';
  sendBtn.textContent = 'Send Request';

  const responseLabel = document.createElement('div');
  responseLabel.className = 'api-explorer-section-title';
  responseLabel.textContent = 'Response';

  const responsePre = document.createElement('pre');
  responsePre.className = 'mt-1 p-2 rounded small border border-secondary overflow-auto';
  responsePre.style.cssText = 'background:var(--bg-0);color:var(--text-1);max-height:420px;min-height:210px;min-width:0;font-size:11px';
  responsePre.textContent = 'Response will appear here...';

  const rightTabButtons = new Map();
  const rightTabPanels = new Map();
  let activeRightTab = 'response';
  function activateExplorerRightTab(id) {
    activeRightTab = id || 'response';
    rightTabButtons.forEach((btn, key) => {
      btn.classList.toggle('is-active', key === activeRightTab);
    });
    rightTabPanels.forEach((panel, key) => {
      panel.classList.toggle('is-active', key === activeRightTab);
    });
  }

  function extractPathParamNames(path) {
    return [...new Set([...String(path || '').matchAll(/\{([^}]+)\}/g)].map((match) => match[1]))];
  }

  function placeholderForPathParam(name) {
    if (name === 'sessionId') return state.activeSessionId || 'session_xxx';
    if (name === 'jobId') return 'bulk_123456789_abc';
    if (name === 'groupId' || name === 'groupJid' || name === 'communityJid') return '120363...@g.us';
    if (name === 'newsletterJid') return '120363...@newsletter';
    if (name === 'jid') return '8801...@s.whatsapp.net';
    if (name === 'id' || name === 'userId' || name === 'token' || name === 'type') return name;
    return name;
  }

  function renderPathParamInputs(ep, bodyObj = null) {
    pathParamsWrap.innerHTML = '';
    pathParamInputs.clear();
    const names = extractPathParamNames(ep?.path || '');
    if (!names.length) {
      pathParamsWrap.style.display = 'none';
      return;
    }
    pathParamsWrap.style.display = 'flex';
    for (const name of names) {
      const wrap = document.createElement('div');
      wrap.style.cssText = 'flex:1;min-width:180px;';
      const label = document.createElement('div');
      label.className = 'small text-secondary';
      label.textContent = `${name} (for URL)`;
      const input = document.createElement('input');
      input.type = 'text';
      input.className = 'form-control form-control-sm bg-dark text-light border-secondary mt-1';
      input.placeholder = placeholderForPathParam(name);
      input.dataset.pathParam = name;
      if ((name === 'groupId' || name === 'groupJid') && prefill?.groupId) input.value = prefill.groupId;
      else if (name === 'sessionId' && state.activeSessionId) input.value = state.activeSessionId;
      else if (bodyObj && bodyObj[name] != null) input.value = bodyObj[name];
      input.addEventListener('input', updateSnippet);
      wrap.appendChild(label);
      wrap.appendChild(input);
      pathParamsWrap.appendChild(wrap);
      pathParamInputs.set(name, input);
    }
  }

  function buildResolvedPath(ep, bodyObj = null, encode = true) {
    return String(ep?.path || '').replace(/\{([^}]+)\}/g, (_match, key) => {
      const inputValue = pathParamInputs.get(key)?.value?.trim?.() || '';
      const bodyValue = bodyObj && bodyObj[key] != null ? String(bodyObj[key]).trim() : '';
      const fallbackValue = key === 'sessionId' ? String(state.activeSessionId || '').trim() : '';
      const resolved = inputValue || bodyValue || fallbackValue;
      return encode ? encodeURIComponent(resolved) : resolved;
    });
  }

  function onEndpointChange() {
    const ep = explorerEndpoints[+endpointSel.value];
    if (!ep) return;
    renderSelectedEndpointSummary();
    if (ep.help) { helpEl.innerHTML = ep.help; helpEl.style.display = ''; }
    else helpEl.style.display = 'none';
    if (ep.body !== null) {
      const bodyObj = JSON.parse(JSON.stringify(ep.body));
      if ('sessionId' in bodyObj && state.activeSessionId) bodyObj.sessionId = state.activeSessionId;
      if ('groupId' in bodyObj && prefill?.groupId) bodyObj.groupId = prefill.groupId;
      if ('groupJid' in bodyObj && prefill?.groupId) bodyObj.groupJid = prefill.groupId;
      renderPathParamInputs(ep, bodyObj);
      bodyTa.style.display = '';
      bodyLabel.style.display = '';
      bodyTa.value = JSON.stringify(bodyObj, null, 2);
    } else {
      renderPathParamInputs(ep, null);
      bodyTa.style.display = 'none';
      bodyLabel.style.display = 'none';
    }
    updateSnippet();
  }

  // Response history (last 10 calls)
  const responseHistory = [];
  const historyEl = document.createElement('div');
  historyEl.className = 'api-explorer-history-list';

  function renderHistory() {
    historyEl.innerHTML = '';
    if (!responseHistory.length) {
      const empty = document.createElement('div');
      empty.className = 'api-explorer-tab-empty';
      empty.textContent = 'No requests sent yet.';
      historyEl.appendChild(empty);
      return;
    }
    [...responseHistory].reverse().forEach((h) => {
      const row = document.createElement('details');
      row.className = 'api-explorer-history-item';
      const summary = document.createElement('summary');
      summary.style.cssText = 'color:' + (h.ok ? '#00a884' : '#ef4444');
      summary.textContent = `[${h.status}] ${h.method} ${h.path} - ${h.time}`;
      const pre = document.createElement('pre');
      pre.className = 'api-explorer-history-pre';
      pre.textContent = h.text;
      row.appendChild(summary);
      row.appendChild(pre);
      historyEl.appendChild(row);
    });
  }

  sendBtn.onclick = async () => {
    const ep = explorerEndpoints[+endpointSel.value];
    if (!ep) return;
    let parsedBody = null;
    if (ep.method !== 'GET' && ep.body !== null) {
      const raw = bodyTa.value.trim();
      try { parsedBody = JSON.parse(raw); } catch { responsePre.textContent = 'Error: Invalid JSON body.'; return; }
    }
    let path = buildResolvedPath(ep, parsedBody, true);
    if (path.includes('{')) { responsePre.textContent = 'Error: Fill in all required URL fields.'; return; }
    const opts = { method: ep.method, headers: {} };
    if (state.user?.loginToken) {
      opts.headers['X-Session-Token'] = state.user.loginToken;
      opts.headers['X-User-Token'] = state.user.loginToken;
    }
    if (ep.method !== 'GET' && ep.body !== null) {
      opts.body = JSON.stringify(parsedBody);
      opts.headers['Content-Type'] = 'application/json';
    }
    sendBtn.disabled = true;
    sendBtn.textContent = 'Sending...';
    responsePre.textContent = 'Sending...';
    try {
      const res = await fetch(path, opts);
      const text = await res.text();
      let parsed;
      try { parsed = JSON.parse(text); } catch { parsed = text; }
      const result = JSON.stringify({ status: res.status, ok: res.ok, body: parsed }, null, 2);
      responsePre.textContent = result;
      responseHistory.push({ status: res.status, ok: res.ok, method: ep.method, path, text: result, time: new Date().toLocaleTimeString() });
      if (responseHistory.length > 10) responseHistory.shift();
      renderHistory();
      activateExplorerRightTab('response');
    } catch (err) {
      responsePre.textContent = 'Error: ' + (err.message || String(err));
      activateExplorerRightTab('response');
    } finally {
      sendBtn.disabled = false;
      sendBtn.textContent = 'Send Request';
    }
  };

  // â”€â”€ Swagger UI link â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
  const swaggerLink = document.createElement('div');
  swaggerLink.className = 'api-explorer-docs-link';
  swaggerLink.innerHTML = '<div><i class="bi bi-book me-1"></i>Full API docs</div>';
  const swaggerBtn = document.createElement('a');
  swaggerBtn.href = '/api-docs';
  swaggerBtn.target = '_blank';
  swaggerBtn.rel = 'noopener';
  swaggerBtn.style.cssText = 'font-size:11px;background:#00a884;border:none;color:#fff;border-radius:6px;padding:3px 10px;cursor:pointer;text-decoration:none;white-space:nowrap;';
  swaggerBtn.textContent = 'Open Swagger UI';
  swaggerLink.appendChild(swaggerBtn);

  bodyEl.appendChild(keySection);
  bodyEl.appendChild(swaggerLink);
  bodyEl.appendChild(divider);
  bodyEl.appendChild(endpointSel);
  bodyEl.appendChild(selectorBar);

  const requestGrid = document.createElement('div');
  requestGrid.className = 'api-explorer-request-grid';
  const requestCol = document.createElement('div');
  requestCol.className = 'api-explorer-request-col';
  const responseCol = document.createElement('div');
  responseCol.className = 'api-explorer-response-col';
  requestCol.appendChild(pathParamsWrap);
  requestCol.appendChild(helpEl);
  requestCol.appendChild(bodyLabel);
  requestCol.appendChild(bodyTa);
  requestCol.appendChild(sendBtn);

  const responseTabs = document.createElement('div');
  responseTabs.className = 'api-explorer-tabs';
  const responsePanels = document.createElement('div');
  responsePanels.className = 'api-explorer-tab-panels';
  function addRightTab(id, label, panel) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'api-explorer-tab-btn';
    btn.textContent = label;
    btn.onclick = () => activateExplorerRightTab(id);
    responseTabs.appendChild(btn);
    panel.classList.add('api-explorer-tab-panel');
    responsePanels.appendChild(panel);
    rightTabButtons.set(id, btn);
    rightTabPanels.set(id, panel);
  }

  const responsePanel = document.createElement('div');
  responsePanel.appendChild(responseLabel);
  responsePanel.appendChild(responsePre);
  const historyPanel = document.createElement('div');
  historyPanel.appendChild(historyEl);
  const snippetsPanel = document.createElement('div');
  addRightTab('response', 'Response', responsePanel);
  addRightTab('history', 'History', historyPanel);
  addRightTab('snippets', 'Snippets', snippetsPanel);
  responseCol.appendChild(responseTabs);
  responseCol.appendChild(responsePanels);
  requestGrid.appendChild(requestCol);
  requestGrid.appendChild(responseCol);
  bodyEl.appendChild(requestGrid);

  // â”€â”€ Code snippets section â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
  const snippetHeader = document.createElement('div');
  snippetHeader.className = 'api-explorer-section-title';
  snippetHeader.textContent = 'Code Snippets';

  const snippetTabs = document.createElement('div');
  snippetTabs.style.cssText = 'display:flex;gap:4px;margin-top:6px;';

  const snippetPre = document.createElement('pre');
  snippetPre.style.cssText = 'background:var(--bg-0);color:var(--text-1);border:1px solid var(--bg-3);border-radius:6px;padding:10px;font-size:11px;overflow-x:auto;max-height:140px;margin:6px 0 0;white-space:pre';

  const snippetCopyBtn = document.createElement('button');
  snippetCopyBtn.type = 'button';
  snippetCopyBtn.style.cssText = 'padding:3px 10px;font-size:11px;border-radius:6px;border:1px solid var(--bg-3);background:var(--bg-3);color:var(--text-1);cursor:pointer;margin-top:4px';
  snippetCopyBtn.textContent = 'Copy';
  snippetCopyBtn.onclick = () => {
    navigator.clipboard.writeText(snippetPre.textContent).then(() => {
      snippetCopyBtn.textContent = 'Copied!';
      setTimeout(() => { snippetCopyBtn.textContent = 'Copy'; }, 1500);
    });
  };

  let activeSnippetLang = 'curl';

  function buildSnippet(lang) {
    const ep = explorerEndpoints[+endpointSel.value];
    if (!ep) return '';
    let parsedBody = null;
    if (ep.method !== 'GET' && ep.body !== null) {
      try { parsedBody = JSON.parse(bodyTa.value.trim() || '{}'); } catch {}
    }
    let path = buildResolvedPath(ep, parsedBody, false);
    const apiKey = 'YOUR_API_KEY';
    const hasBody = ep.method !== 'GET' && ep.body !== null;
    const bodyStr = hasBody ? (bodyTa.value.trim() || '{}') : null;
    const baseUrl = window.location.origin;

    if (lang === 'curl') {
      let s = `curl -X ${ep.method} '${baseUrl}${path}' \\\n  -H 'X-Api-Key: ${apiKey}'`;
      if (hasBody) s += ` \\\n  -H 'Content-Type: application/json' \\\n  -d '${bodyStr}'`;
      return s;
    } else if (lang === 'js') {
      let s = `const res = await fetch('${baseUrl}${path}', {\n  method: '${ep.method}',\n  headers: {\n    'X-Api-Key': '${apiKey}'`;
      if (hasBody) s += `,\n    'Content-Type': 'application/json'`;
      s += `\n  }`;
      if (hasBody) s += `,\n  body: JSON.stringify(${bodyStr})`;
      s += `\n});\nconst data = await res.json();\nconsole.log(data);`;
      return s;
    } else if (lang === 'python') {
      let s = `import requests\n\nheaders = {'X-Api-Key': '${apiKey}'`;
      if (hasBody) s += `, 'Content-Type': 'application/json'`;
      s += `}\n`;
      if (hasBody) s += `payload = ${bodyStr}\n`;
      s += `\nres = requests.${ep.method.toLowerCase()}(\n  '${baseUrl}${path}',\n  headers=headers`;
      if (hasBody) s += `,\n  json=payload`;
      s += `\n)\nprint(res.json())`;
      return s;
    }
    return '';
  }

  function updateSnippet() {
    snippetPre.textContent = buildSnippet(activeSnippetLang);
  }

  ['curl', 'js', 'python'].forEach((lang) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.style.cssText = 'padding:3px 10px;font-size:11px;border-radius:6px;border:1px solid var(--bg-3);cursor:pointer;';
    btn.textContent = lang === 'js' ? 'JS Fetch' : lang === 'python' ? 'Python' : 'cURL';
    btn.onclick = () => {
      activeSnippetLang = lang;
      snippetTabs.querySelectorAll('button').forEach((b) => {
        b.style.background = b === btn ? 'var(--bg-3)' : 'transparent';
        b.style.color = 'var(--text-1)';
      });
      updateSnippet();
    };
    if (lang === 'curl') { btn.style.background = 'var(--bg-3)'; btn.style.color = 'var(--text-1)'; }
    else { btn.style.background = 'transparent'; btn.style.color = 'var(--text-2)'; }
    snippetTabs.appendChild(btn);
  });

  // Update snippets whenever endpoint or body changes
  searchInput.addEventListener('input', renderEndpointList);
  groupSelect.addEventListener('change', () => {
    activeGroupFilter = groupSelect.value || '';
    renderEndpointList();
  });
  endpointSel.addEventListener('change', () => {
    const ep = explorerEndpoints[getActiveEndpointIndex()];
    if (ep) {
      activeCategoryId = ep.__categoryId || activeCategoryId;
      activeGroupFilter = ep.group || '';
    }
    renderGroupSelect();
    renderEndpointList();
    updateSnippet();
  });
  bodyTa.addEventListener('input', updateSnippet);
  endpointSel.addEventListener('change', onEndpointChange);
  const prefillIndex = prefill?.groupId
    ? explorerEndpoints.findIndex((ep) => ep.group === 'Groups' && String(ep.path || '').includes('/groups/metadata'))
    : -1;
  if (prefillIndex >= 0) activateEndpoint(prefillIndex);
  else if (sendDefaultIndex >= 0) activateEndpoint(sendDefaultIndex);
  else {
    renderGroupSelect();
    renderEndpointList();
    onEndpointChange();
  }
  updateSnippet();

  snippetsPanel.appendChild(snippetHeader);
  snippetsPanel.appendChild(snippetTabs);
  snippetsPanel.appendChild(snippetPre);
  snippetsPanel.appendChild(snippetCopyBtn);
  renderHistory();
  activateExplorerRightTab('response');
}

function renderApiOnlyWorkspace() {
  const mainLayout = document.getElementById('mainLayout');
  if (!mainLayout) return;
  const waLayout = mainLayout.querySelector('.wa-layout');
  const mobileDock = document.getElementById('mobileBottomDock');
  if (waLayout) {
    waLayout.style.display = '';
    waLayout.classList.add('api-only-layout');
  }
  if (mobileDock) mobileDock.style.display = 'none';

  let shell = document.getElementById('apiOnlyWorkspace');
  if (!shell) {
    shell = document.createElement('div');
    shell.id = 'apiOnlyWorkspace';
    shell.style.cssText = 'height:100%;display:flex;flex-direction:column;background:var(--bg-0);color:var(--text-1);min-height:0;flex:1;min-width:0;';
  }
  if (waLayout && shell.parentElement !== waLayout) waLayout.appendChild(shell);
  else if (!waLayout && shell.parentElement !== mainLayout) mainLayout.appendChild(shell);
  shell.style.display = 'flex';
  const featureFlags = typeof getUserFeatureFlags === 'function'
    ? getUserFeatureFlags(state.user)
    : { ui: false, api: true, automation: true };
  const isSuperAdmin = typeof isDashboardSuperAdminRole === 'function'
    ? isDashboardSuperAdminRole(state.user?.role)
    : String(state.user?.role || '').trim().toLowerCase() === 'super_admin';
  shell.innerHTML = `
    <div class="api-only-header">
      <div class="api-only-title">
        <div class="api-only-title-main">API Workspace</div>
      </div>
      <div class="api-only-top-menu" aria-label="API-only navigation">
        <button type="button" id="apiOnlySessionBtn" class="api-only-session-trigger" aria-haspopup="dialog">
          <i class="bi bi-phone"></i><span>Session</span>
        </button>
        <button type="button" id="apiOnlyMenuBtn" class="api-only-menu-trigger" aria-label="Open menu" aria-haspopup="menu" aria-expanded="false">
          <i class="bi bi-grid-3x3-gap"></i><span>Menu</span>
        </button>
      </div>
    </div>
    <div id="apiOnlyExplorerBody" style="flex:1;min-height:0;overflow:auto;padding:18px;"></div>
  `;
  refreshApiOnlySessions().then(() => updateApiOnlySessionTrigger()).catch(() => updateApiOnlySessionTrigger());
  const body = shell.querySelector('#apiOnlyExplorerBody');
  buildApiExplorer(body).catch((error) => {
    body.innerHTML = `<div style="color:#ef4444;font-size:13px;">${escapeHtml(error?.message || 'Failed to load API explorer')}</div>`;
  });
  const menuBtn = shell.querySelector('#apiOnlyMenuBtn');
  if (menuBtn) menuBtn.onclick = () => openApiOnlyContextMenu(menuBtn, { featureFlags, isSuperAdmin });
  const sessionBtn = shell.querySelector('#apiOnlySessionBtn');
  if (sessionBtn) sessionBtn.onclick = () => {
    updateApiOnlySessionTrigger();
    if (typeof openSessionPickerPopup === 'function') openSessionPickerPopup('apiOnlySessionBtn');
  };
  updateApiOnlySessionTrigger();
}

function clearApiOnlyWorkspace() {
  closeApiOnlyContextMenu();
  const shell = document.getElementById('apiOnlyWorkspace');
  if (shell) shell.style.display = 'none';
  const waLayout = document.querySelector('#mainLayout .wa-layout');
  const mobileDock = document.getElementById('mobileBottomDock');
  if (waLayout) {
    waLayout.style.display = '';
    waLayout.classList.remove('api-only-layout');
  }
  if (mobileDock) mobileDock.style.display = '';
}

async function refreshApiOnlySessions() {
  const res = await apiFetch('/api/sessions');
  if (!res.ok) return [];
  const data = await res.json();
  const sessions = data.success && Array.isArray(data.data) ? data.data : [];
  state.sessions = sessions;
  if (!state.activeSessionId && sessions[0]?.sessionId) state.activeSessionId = sessions[0].sessionId;
  updateApiOnlySessionTrigger();
  return sessions;
}

function updateApiOnlySessionTrigger() {
  const btn = document.getElementById('apiOnlySessionBtn');
  if (!btn) return;
  const active = (state.sessions || []).find((s) => s?.sessionId === state.activeSessionId) || (state.sessions || [])[0] || null;
  const label = typeof getSessionPhoneFirstLabel === 'function'
    ? getSessionPhoneFirstLabel(active)
    : String(active?.phoneNumber || active?.sessionId || '').trim();
  btn.innerHTML = `<i class="bi bi-phone"></i><span>${escapeHtml(label || 'No session')}</span>`;
  btn.disabled = !(state.sessions || []).length;
}

function closeApiOnlyContextMenu() {
  const existing = document.getElementById('apiOnlyContextMenu');
  if (existing) existing.remove();
  const trigger = document.getElementById('apiOnlyMenuBtn');
  if (trigger) trigger.setAttribute('aria-expanded', 'false');
}

function openApiOnlyContextMenu(anchor, { featureFlags = {}, isSuperAdmin = false } = {}) {
  const existing = document.getElementById('apiOnlyContextMenu');
  if (existing) {
    closeApiOnlyContextMenu();
    return;
  }
  const menu = document.createElement('div');
  menu.id = 'apiOnlyContextMenu';
  menu.className = 'api-only-context-menu';
  menu.setAttribute('role', 'menu');

  const items = [
    { id: 'logs', icon: 'bi-activity', label: 'Logs', action: () => openLogsGroupOverlay?.() },
    { id: 'tools', icon: 'bi-wrench-adjustable', label: 'Tools', action: () => openToolsGroupOverlay?.({ tab: 'api' }) },
    { id: 'scheduled', icon: 'bi-clock-history', label: 'Scheduled', action: () => openToolsGroupOverlay?.({ tab: 'scheduled' }) },
    ...(featureFlags.automation ? [{ id: 'automation', icon: 'bi-robot', label: 'Automation', action: () => openAutomationOverlay?.() }] : []),
    ...(isSuperAdmin ? [{ id: 'admin', icon: 'bi-shield-lock-fill', label: 'Admin panel', action: () => openAdminPanelOverlay?.() }] : []),
    { id: 'account', icon: 'bi-person-circle', label: 'Account settings', action: () => openUserSettingsOverlay?.('apikey') },
    { id: 'logout', icon: 'bi-box-arrow-right', label: 'Logout', danger: true, action: () => logout() },
  ];

  for (const item of items) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'api-only-context-item' + (item.danger ? ' api-only-context-danger' : '');
    btn.setAttribute('role', 'menuitem');
    btn.innerHTML = `<i class="bi ${item.icon}"></i><span>${escapeHtml(item.label)}</span>`;
    btn.onclick = () => {
      closeApiOnlyContextMenu();
      item.action?.();
    };
    menu.appendChild(btn);
  }

  document.body.appendChild(menu);
  if (anchor) anchor.setAttribute('aria-expanded', 'true');

  const rect = anchor?.getBoundingClientRect?.() || { left: window.innerWidth - 230, right: window.innerWidth - 18, bottom: 56 };
  const width = Math.min(230, window.innerWidth - 16);
  let left = Math.min(rect.right - width, window.innerWidth - width - 8);
  if (left < 8) left = 8;
  let top = rect.bottom + 8;
  const height = menu.offsetHeight || 310;
  if (top + height > window.innerHeight - 8) top = Math.max(8, rect.top - height - 8);
  menu.style.width = `${width}px`;
  menu.style.left = `${left}px`;
  menu.style.top = `${top}px`;

  const closeOnOutside = (event) => {
    if (menu.contains(event.target) || anchor?.contains?.(event.target)) return;
    closeApiOnlyContextMenu();
  };
  const closeOnEscape = (event) => {
    if (event.key !== 'Escape') return;
    closeApiOnlyContextMenu();
    document.removeEventListener('keydown', closeOnEscape);
  };
  setTimeout(() => document.addEventListener('mousedown', closeOnOutside, { once: true }), 0);
  document.addEventListener('keydown', closeOnEscape, { once: true });
}



function openApiExplorerOverlay(prefill) {
  if (typeof userFeatureEnabled === 'function' && !userFeatureEnabled('api')) {
    showToast('API access is disabled for this user');
    return;
  }
  const existing = document.getElementById('apiExplorerOverlay');
  if (existing) { existing.remove(); return; }
  const { overlay, card, body } = _mkOverlay({
    id: 'apiExplorerOverlay', title: 'API Explorer', icon: 'bi-code-slash', top: true, zIndex: 9500, wide: true,
  });
  card.style.width = 'min(1120px, calc(100vw - 24px))';
  card.style.maxWidth = '1120px';
  body.style.cssText = 'padding:16px;overflow-y:auto;flex:1;min-height:0;display:flex;flex-direction:column;';
  buildApiExplorer(body, prefill).then(() => {
    if (!prefill?.groupId) return;
    // Pre-fill groupId in any groupId inputs if present
    requestAnimationFrame(() => {
      body.querySelectorAll('input[data-path-param="groupId"], input[data-path-param="groupJid"], input[id*="groupId"]').forEach(i => {
        i.value = prefill.groupId;
        i.dispatchEvent(new Event('input', { bubbles: true }));
      });
    });
  }).catch(() => {});
}

let _emojiPickerEl = null;
function openEmojiPicker(anchorEl, onSelect) {
  // Close if already open
  if (_emojiPickerEl) { _emojiPickerEl.remove(); _emojiPickerEl = null; return; }
  const wrap = document.createElement('div');
  wrap.id = 'emojiPickerWrap';
  wrap.style.cssText = 'position:fixed;z-index:9200;box-shadow:0 4px 24px rgba(0,0,0,0.5);border-radius:10px;overflow:hidden;';
  _emojiPickerEl = wrap;

  if (window.EmojiMart) {
    const picker = new EmojiMart.Picker({
      theme: 'dark',
      onEmojiSelect: (e) => { onSelect(e.native); wrap.remove(); _emojiPickerEl = null; },
      onClickOutside: () => { wrap.remove(); _emojiPickerEl = null; },
      locale: 'en',
      skinTonePosition: 'none',
      previewPosition: 'none',
    });
    wrap.appendChild(picker);
  } else {
    // Fallback: simple frequently-used grid
    const EMOJIS = ['\uD83D\uDE00','\uD83D\uDE02','\uD83D\uDE0D','\uD83E\uDD70','\uD83D\uDE0A','\uD83D\uDE4F','\uD83D\uDC4D','\u2764\uFE0F','\uD83C\uDF89','\uD83D\uDD25','\u2705','\uD83D\uDCAF','\uD83D\uDE2D','\uD83E\uDD14','\uD83D\uDC40','\uD83D\uDE05','\uD83E\uDD23','\uD83D\uDE0E','\uD83E\uDD73','\uD83D\uDE34','\uD83E\uDD29','\uD83D\uDE24','\uD83D\uDCAA','\uD83D\uDE4C','\uD83D\uDCAC','\uD83D\uDCCC','\uD83C\uDFAF','\u26A1','\uD83C\uDF1F','\uD83D\uDCA1','\uD83D\uDCF1','\uD83D\uDCBB','\uD83D\uDD11','\uD83D\uDE80','\uD83D\uDCB0','\uD83D\uDCC5','\u2709\uFE0F','\uD83D\uDCDD','\uD83D\uDD14','\u2699\uFE0F'];
    wrap.style.cssText += 'background:var(--bg-2);padding:8px;width:280px;';
    const grid = document.createElement('div');
    grid.style.cssText = 'display:grid;grid-template-columns:repeat(8,1fr);gap:2px;';
    EMOJIS.forEach(em => {
      const b = document.createElement('button');
      b.type = 'button';
      b.style.cssText = 'background:none;border:none;font-size:22px;cursor:pointer;border-radius:6px;padding:3px;line-height:1;';
      b.textContent = em;
      b.onmouseenter = () => { b.style.background = 'rgba(255,255,255,0.1)'; };
      b.onmouseleave = () => { b.style.background = ''; };
      b.onclick = () => { onSelect(em); wrap.remove(); _emojiPickerEl = null; };
      grid.appendChild(b);
    });
    wrap.appendChild(grid);
  }

  document.body.appendChild(wrap);
  // Position above anchor
  const rect = anchorEl.getBoundingClientRect();
  const pickerH = 400, pickerW = window.EmojiMart ? 352 : 280;
  let top = rect.top - pickerH - 8;
  if (top < 8) top = rect.bottom + 8;
  let left = rect.left;
  if (left + pickerW > window.innerWidth - 8) left = window.innerWidth - pickerW - 8;
  wrap.style.top = top + 'px';
  wrap.style.left = left + 'px';

  const closeOnOut = (e) => {
    if (!wrap.contains(e.target) && e.target !== anchorEl) {
      wrap.remove(); _emojiPickerEl = null;
      document.removeEventListener('mousedown', closeOnOut);
    }
  };
  setTimeout(() => document.addEventListener('mousedown', closeOnOut), 10);
}


const QUICK_REACTIONS = ['\uD83D\uDC4D', '\u2764\uFE0F', '\uD83D\uDE02', '\uD83D\uDE2E', '\uD83D\uDE22', '\uD83D\uDE4F'];


function openReactionPicker(message, anchorEl) {
  const existing = document.getElementById('reactionPickerEl');
  if (existing) { existing.remove(); return; }
  if (typeof isViewOnlyMagicLink === 'function' && isViewOnlyMagicLink()) return;

  const picker = document.createElement('div');
  picker.id = 'reactionPickerEl';
  picker.className = 'reaction-picker';

  QUICK_REACTIONS.forEach((emoji) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'reaction-picker-btn';
    btn.textContent = emoji;
    btn.onclick = () => { reactToMessage(message, emoji); picker.remove(); };
    picker.appendChild(btn);
  });

  const removeBtn = document.createElement('button');
  removeBtn.type = 'button';
  removeBtn.className = 'reaction-picker-btn';
  removeBtn.textContent = '×';
  removeBtn.title = 'Remove reaction';
  removeBtn.onclick = () => { reactToMessage(message, ''); picker.remove(); };
  picker.appendChild(removeBtn);

  picker.style.position = 'fixed';
  picker.style.visibility = 'hidden';
  picker.style.left = '0px';
  picker.style.top = '0px';
  document.body.appendChild(picker);
  const rect = anchorEl.getBoundingClientRect();
  const pickerWidth = picker.offsetWidth || 260;
  const pickerHeight = picker.offsetHeight || 44;
  picker.style.left = Math.max(8, Math.min(rect.left + (rect.width / 2) - (pickerWidth / 2), window.innerWidth - pickerWidth - 8)) + 'px';
  picker.style.top = Math.max(8, rect.top - pickerHeight - 8) + 'px';
  picker.style.visibility = '';

  const close = (e) => {
    if (!picker.contains(e.target)) {
      picker.remove();
      document.removeEventListener('click', close);
    }
  };
  setTimeout(() => document.addEventListener('click', close), 10);
}


async function openPollResults(pollMsgId, chatId) {
  if (!pollMsgId || !chatId || !state.activeSessionId) return;

  const overlay = document.createElement('div');
  overlay.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,0.62);z-index:9000;display:flex;align-items:center;justify-content:center;';
  const card = document.createElement('div');
  card.className = 'overlay-card';
  card.style.cssText = 'width:560px;max-width:96vw;max-height:88vh;border-radius:10px;overflow:hidden;';

  const hdr = document.createElement('div');
  hdr.style.cssText = 'padding:14px 18px;border-bottom:1px solid var(--bg-3);display:flex;align-items:center;justify-content:space-between;';
  hdr.innerHTML = '<span style="font-size:15px;font-weight:600;color:var(--text-1);display:flex;align-items:center;gap:9px;"><i class="bi bi-bar-chart-fill" style="color:#00a884;"></i> Poll details</span>';
  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.innerHTML = '<i class="bi bi-x-lg"></i>';
  closeBtn.style.cssText = 'background:none;border:none;color:var(--text-2);cursor:pointer;font-size:16px;padding:0;';
  closeBtn.onclick = () => overlay.remove();
  hdr.appendChild(closeBtn);
  card.appendChild(hdr);

  const body = document.createElement('div');
  body.style.cssText = 'padding:18px 22px;max-height:calc(88vh - 54px);overflow:auto;';
  body.innerHTML = '<div style="color:var(--text-2);text-align:center;padding:20px 0;"><i class="bi bi-hourglass-split" style="font-size:22px;"></i><div style="margin-top:8px;font-size:13px;">Loading results...</div></div>';
  card.appendChild(body);
  overlay.appendChild(card);
  document.body.appendChild(overlay);
  overlay.onclick = (e) => { if (e.target === overlay) overlay.remove(); };

  try {
    const res = await apiFetch(`/api/chats/poll-results?sessionId=${encodeURIComponent(state.activeSessionId)}&chatId=${encodeURIComponent(chatId)}&pollMsgId=${encodeURIComponent(pollMsgId)}`);
    const data = await res.json();
    if (!data.success) throw new Error(data.message || 'Failed');

    const { question, options, totalVoters } = data.data;
    body.innerHTML = '';

    // Question
    const qEl = document.createElement('div');
    qEl.style.cssText = 'font-size:14px;font-weight:600;color:var(--text-1);margin-bottom:4px;';
    qEl.textContent = question;
    body.appendChild(qEl);

    const subEl = document.createElement('div');
    subEl.style.cssText = 'font-size:12px;color:var(--text-2);margin-bottom:14px;';
    subEl.textContent = totalVoters === 0 ? 'No votes yet' : `${totalVoters} vote${totalVoters !== 1 ? 's' : ''}`;
    body.appendChild(subEl);

    options.forEach(({ option, votes, count }) => {
      const pct = totalVoters > 0 ? Math.round((count / totalVoters) * 100) : 0;
      const row = document.createElement('div');
      row.style.cssText = 'margin:18px 0 22px;';

      const top = document.createElement('div');
      top.style.cssText = 'display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;';
      const nameEl = document.createElement('span');
      nameEl.style.cssText = 'font-size:15px;font-weight:600;color:var(--text-1);';
      nameEl.textContent = option;
      const pctEl = document.createElement('span');
      pctEl.style.cssText = 'font-size:11px;color:#fff;background:' + (count ? '#0b6b4a' : 'var(--bg-4)') + ';border-radius:999px;padding:2px 8px;';
      pctEl.textContent = `${count} vote${count === 1 ? '' : 's'}`;
      top.appendChild(nameEl);
      top.appendChild(pctEl);
      row.appendChild(top);

      const barBg = document.createElement('div');
      barBg.style.cssText = 'height:4px;background:var(--bg-3);border-radius:2px;overflow:hidden;margin-bottom:4px;';
      const barFill = document.createElement('div');
      barFill.style.cssText = `height:100%;width:${pct}%;background:#00a884;border-radius:2px;transition:width .4s;`;
      barBg.appendChild(barFill);
      row.appendChild(barBg);

      (votes || []).forEach((vote) => {
        const identity = typeof _pollVoterIdentity === 'function'
          ? _pollVoterIdentity(vote)
          : { target: String(vote || ''), name: String(vote || 'Unknown'), pictureUrl: null };
        const voterRow = document.createElement('div');
        voterRow.style.cssText = 'display:flex;align-items:center;gap:12px;margin-top:10px;';
        const avatar = document.createElement('div');
        avatar.style.cssText = 'width:40px;height:40px;border-radius:50%;background:var(--bg-3);display:flex;align-items:center;justify-content:center;font-size:13px;font-weight:700;color:var(--text-1);overflow:hidden;flex-shrink:0;';
        avatar.textContent = getInitial(identity.name || '?');
        if (typeof populateAvatarElement === 'function') {
          populateAvatarElement(avatar, {
            displayName: identity.name,
            pictureUrl: identity.pictureUrl,
            target: identity.target,
            type: 'preview',
          });
        }
        const label = document.createElement('div');
        label.style.cssText = 'min-width:0;';
        const name = document.createElement('div');
        name.style.cssText = 'font-size:13px;font-weight:600;color:var(--text-1);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;';
        name.textContent = identity.name;
        const meta = document.createElement('div');
        meta.style.cssText = 'font-size:12px;color:var(--text-2);';
        meta.textContent = 'Voted';
        label.appendChild(name);
        label.appendChild(meta);
        voterRow.appendChild(avatar);
        voterRow.appendChild(label);
        row.appendChild(voterRow);
      });
      body.appendChild(row);
    });

    if (options.length === 0) {
      const emptyEl = document.createElement('div');
      emptyEl.style.cssText = 'color:var(--text-2);font-size:13px;text-align:center;padding:12px 0;';
      emptyEl.textContent = 'No options found';
      body.appendChild(emptyEl);
    }
  } catch (err) {
    body.innerHTML = `<div style="color:#ef4444;font-size:13px;text-align:center;padding:16px 0;">${escapeHtml(err.message || 'Failed to load results')}</div>`;
  }
}

function openPollVoteDetail(voteMsg) {
  const vote = voteMsg.content || {};
  const pollMsgId = vote.targetMessageId || vote.pollCreationMessageKey?.id;
  if (pollMsgId) {
    openPollResults(pollMsgId, voteMsg.chatId || state.activeChatId);
  }
}



async function reactToMessage(message, emoji) {
  if (!state.activeSessionId || !state.activeChatId) return;
  try {
    const res = await apiFetch('/api/chats/react', {
      method: 'POST',
      body: JSON.stringify({
        sessionId: state.activeSessionId,
        chatId: state.activeChatId,
        messageId: message.id,
        fromMe: message.fromMe,
        emoji,
      }),
    });
    const data = await res.json();
    if (!data.success) {
      setError(data.message || 'Failed to react');
      return;
    }
    if (typeof applyReactionToState === 'function') {
      applyReactionToState(message.id, emoji, '', { fromMe: true });
      const rowEl = document.querySelector(`[data-msg-id="${CSS.escape(message.id)}"]`);
      if (rowEl && typeof updateReactionDisplay === 'function') updateReactionDisplay(rowEl, message.id);
    }
  } catch (err) { setError(err.message || 'Failed to react'); }
}

// =============================================================
// Delete message
// =============================================================


async function deleteMessageAction(message) {
  if (!state.activeSessionId || !state.activeChatId || !message.id) return;

  let forEveryone = false;
  if (message.fromMe) {
    // Ask: delete for everyone or just for me
    const choice = await new Promise((resolve) => {
      const overlay = document.createElement('div');
      overlay.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.55);z-index:9999;display:flex;align-items:center;justify-content:center';
      const card = document.createElement('div');
      card.style.cssText = 'background:var(--bg-2);border-radius:12px;padding:24px;width:960px;max-width:98vw;box-shadow:0 8px 32px rgba(0,0,0,.5)';
      card.innerHTML = '<div style="font-size:15px;font-weight:600;margin-bottom:8px">Delete message?</div><div style="font-size:13px;color:var(--text-2);margin-bottom:20px">This message will be deleted.</div>';
      const btnRow = document.createElement('div');
      btnRow.style.cssText = 'display:flex;flex-direction:column;gap:8px';
      const mkBtn = (label, val, danger) => {
        const b = document.createElement('button');
        b.textContent = label;
        b.style.cssText = `width:100%;padding:10px;border-radius:8px;border:none;cursor:pointer;font-size:14px;font-weight:500;background:${danger ? '#ef4444' : 'var(--bg-3)'};color:${danger ? '#fff' : 'var(--text-1)'}`;
        b.onclick = () => { overlay.remove(); resolve(val); };
        return b;
      };
      btnRow.appendChild(mkBtn('Delete for everyone', 'everyone', true));
      btnRow.appendChild(mkBtn('Delete for me', 'me', false));
      btnRow.appendChild(mkBtn('Cancel', null, false));
      card.appendChild(btnRow);
      overlay.appendChild(card);
      document.body.appendChild(overlay);
    });
    if (!choice) return;
    forEveryone = choice === 'everyone';
  } else {
    const confirmed = await showConfirmDialog('Delete message', 'Delete this message?', 'Delete', 'danger');
    if (!confirmed) return;
  }

  // Optimistic: mark message as deleted in UI immediately
  state.messages = state.messages.map(m =>
    m.id === message.id ? { ...m, type: 'revoked', text: null, content: null, caption: null } : m
  );
  renderMessages();

  try {
    const res = await apiFetch('/api/chats/delete-message', {
      method: 'POST',
      body: JSON.stringify({
        sessionId: state.activeSessionId,
        chatId: state.activeChatId,
        messageId: message.id,
        fromMe: message.fromMe,
        deleteForEveryone: forEveryone,
      }),
    });
    const data = await res.json();
    if (!data.success) {
      setError(data.message || 'Failed to delete message');
      loadMessages(); // reload to restore actual state
    }
  } catch (err) {
    setError(err.message || 'Failed to delete message');
    loadMessages();
  }
}

// =============================================================
// Chat header menu (â‹®)
// =============================================================
// =============================================================
// In-chat message search
// =============================================================


let _chatSearchActive = false;
let _chatSearchMatches = [];
let _chatSearchIdx = -1;
let _chatSearchToken = 0;
// (legacy: _chatSearchPaneWasHidden removed â€” search always closes the pane)

function toggleChatSearchBar() {
  const pane = document.getElementById('infoPane');
  if (_chatSearchActive) {
    // Close search mode â€” always hide info pane after closing
    _chatSearchActive = false;
    _clearChatSearchHighlights();
    _chatSearchMatches = [];
    _chatSearchIdx = -1;
    if (pane) {
      // Restore header HTML (replaced with search UI on open)
      const header = pane.querySelector('.info-pane-header');
      if (header && header.dataset.origHtml) {
        header.innerHTML = header.dataset.origHtml;
        delete header.dataset.origHtml;
        // Re-attach close button listener (lost when innerHTML was replaced)
        const closeBtn = header.querySelector('#btnCloseInfoPane');
        if (closeBtn && typeof window._setInfoPaneOpen === 'function') {
          closeBtn.addEventListener('click', () => window._setInfoPaneOpen(false));
        }
      }
      // Restore body HTML (replaced with search results on open)
      const body = pane.querySelector('.info-pane-body');
      if (body && body.dataset.origHtml) {
        body.innerHTML = body.dataset.origHtml;
        delete body.dataset.origHtml;
      }
      // Clear inline style set on tabBar when search opened
      const tabBar = pane.querySelector('#infoTabBar');
      if (tabBar) tabBar.style.display = '';
      pane.removeAttribute('data-search-mode');
      // Always close the info pane when search is dismissed
      if (typeof window._setInfoPaneOpen === 'function') window._setInfoPaneOpen(false);
    }
    return;
  }
  if (!pane) return;
  _chatSearchActive = true;
  // Open the info pane (works correctly on both desktop and mobile drawer)
  if (typeof window._setInfoPaneOpen === 'function') window._setInfoPaneOpen(true);
  pane.setAttribute('data-search-mode', '1');

  // Build search UI directly into pane
  const header = pane.querySelector('.info-pane-header');
  const body = pane.querySelector('.info-pane-body');
  if (!header || !body) return;

  // Save original header content and replace with search header
  header.dataset.origHtml = header.innerHTML;
  header.innerHTML = `
    <div style="display:flex;align-items:center;gap:8px;padding:2px 0 8px;">
      <button id="chatSearchClose" style="width:34px;height:34px;border-radius:17px;background:var(--bg-3);border:none;color:var(--text-1);cursor:pointer;font-size:16px;line-height:1;display:flex;align-items:center;justify-content:center;flex-shrink:0;" title="Close"><i class="bi bi-arrow-left"></i></button>
      <span style="font-size:14px;font-weight:600;color:var(--text-1);flex:1;">Search in chat</span>
    </div>
    <div style="display:flex;align-items:center;background:var(--bg-3);border:1px solid rgba(255,255,255,0.06);border-radius:999px;padding:6px 8px 6px 10px;gap:6px;margin-top:2px;">
      <i class="bi bi-search" style="color:var(--text-2);font-size:13px;flex-shrink:0;"></i>
      <input id="chatSearchInput" placeholder="Search..." style="flex:1;background:transparent;border:none;outline:none;color:var(--text-1);font-size:13px;min-width:0;" />
      <span id="chatSearchCount" style="color:var(--text-2);font-size:10px;min-width:44px;text-align:right;flex-shrink:0;"></span>
      <button id="chatSearchPrev" title="Previous" style="width:28px;height:28px;border-radius:14px;background:transparent;border:none;color:var(--text-2);cursor:pointer;font-size:13px;padding:0;line-height:1;display:flex;align-items:center;justify-content:center;"><i class="bi bi-chevron-up"></i></button>
      <button id="chatSearchNext" title="Next" style="width:28px;height:28px;border-radius:14px;background:transparent;border:none;color:var(--text-2);cursor:pointer;font-size:13px;padding:0;line-height:1;display:flex;align-items:center;justify-content:center;"><i class="bi bi-chevron-down"></i></button>
    </div>
    <div style="display:flex;align-items:center;gap:7px;margin-top:8px;">
      <i class="bi bi-funnel" style="color:var(--text-2);font-size:12px;"></i>
      <select id="chatSearchType" style="flex:1;min-width:0;background:var(--bg-3);border:1px solid rgba(255,255,255,0.06);border-radius:9px;color:var(--text-1);font-size:12px;padding:7px 8px;outline:none;">
        <option value="">All message types</option>
        <option value="job_posting">Job posting</option>
        <option value="job_search">Job search</option>
        <option value="blood_request">Blood request</option>
        <option value="event_request">Event request</option>
        <option value="association_help">Association help</option>
        <option value="membership_help">Membership help</option>
        <option value="general_question">General question</option>
        <option value="spam">Spam</option>
        <option value="unknown">Unknown</option>
      </select>
    </div>
  `;
  // Hide tab bar if present
  const tabBar = pane.querySelector('#infoTabBar');
  if (tabBar) tabBar.style.display = 'none';

  // Save and replace body with results list
  body.dataset.origHtml = body.innerHTML;
  body.innerHTML = '<div id="chatSearchResults" style="padding:0;overflow-y:auto;height:100%;"></div>';

  const input = header.querySelector('#chatSearchInput');
  const typeSelect = header.querySelector('#chatSearchType');
  input.focus();
  let _searchTimer;
  input.addEventListener('input', () => {
    clearTimeout(_searchTimer);
    _searchTimer = setTimeout(() => runChatSearch(input.value.trim(), typeSelect?.value || ''), 300);
  });
  typeSelect?.addEventListener('change', () => runChatSearch(input.value.trim(), typeSelect.value || ''));
  input.addEventListener('keydown', e => {
    if (e.key === 'Enter') { e.preventDefault(); _navigateChatSearch(e.shiftKey ? -1 : 1); }
    if (e.key === 'Escape') toggleChatSearchBar();
  });
  header.querySelector('#chatSearchClose').addEventListener('click', toggleChatSearchBar);
  header.querySelector('#chatSearchPrev').addEventListener('click', () => _navigateChatSearch(-1));
  header.querySelector('#chatSearchNext').addEventListener('click', () => _navigateChatSearch(1));
}



function _clearChatSearchHighlights() {
  document.querySelectorAll('.msg-search-highlight').forEach(el => {
    el.outerHTML = el.textContent;
  });
  document.querySelectorAll('[data-msg-id].search-match').forEach(el => el.classList.remove('search-match', 'search-match-active'));
}



function _navigateChatSearch(dir) {
  if (!_chatSearchMatches.length) return;
  _chatSearchIdx = (_chatSearchIdx + dir + _chatSearchMatches.length) % _chatSearchMatches.length;
  _updateChatSearchActive();
}



function _updateChatSearchActive() {
  document.querySelectorAll('[data-msg-id].search-match-active').forEach(el => el.classList.remove('search-match-active'));
  const activeId = _chatSearchMatches[_chatSearchIdx];
  if (!activeId) return;
  const activeRow = document.querySelector(`[data-msg-id="${CSS.escape(activeId)}"]`);
  if (activeRow) {
    activeRow.classList.add('search-match-active');
    activeRow.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }
  const countEl = document.getElementById('chatSearchCount');
  if (countEl) countEl.textContent = `${_chatSearchIdx + 1} / ${_chatSearchMatches.length}`;
  // Highlight active result item in results list
  const resultsList = document.getElementById('chatSearchResults');
  if (resultsList) {
    resultsList.querySelectorAll('.cs-result-item').forEach((el, i) => {
      el.classList.toggle('cs-result-active', i === _chatSearchIdx);
      if (i === _chatSearchIdx) el.scrollIntoView({ block: 'nearest' });
    });
  }
}



function _chatSearchHighlightHtml(text, query) {
  const safeText = escapeHtml(String(text || ''));
  const needle = String(query || '').trim();
  if (!needle) return safeText;
  const escapedNeedle = needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`(${escapedNeedle})`, 'gi');
  return safeText.replace(re, '<mark class="msg-search-highlight">$1</mark>');
}

async function runChatSearch(query, aiType = '') {
  _clearChatSearchHighlights();
  _chatSearchMatches = [];
  _chatSearchIdx = -1;
  const searchToken = ++_chatSearchToken;
  const countEl = document.getElementById('chatSearchCount');
  const resultsList = document.getElementById('chatSearchResults');
  const typeValue = String(aiType || document.getElementById('chatSearchType')?.value || '').trim();
  if (!query && !typeValue) {
    if (countEl) countEl.textContent = '';
    if (resultsList) resultsList.innerHTML = '<div style="padding:24px 16px;text-align:center;color:var(--text-2);font-size:13px;">Type to search messages or choose a filter</div>';
    return;
  }
  if (resultsList) resultsList.innerHTML = '<div style="padding:24px 16px;text-align:center;color:var(--text-2);font-size:13px;">Searching...</div>';
  if (countEl) countEl.textContent = '';
  const matchData = [];
  try {
    const response = await apiFetch('/api/search-messages', {
      method: 'POST',
      body: JSON.stringify({
        sessionId: state.activeSessionId,
        chatId: state.activeChatId,
        query,
        aiType: typeValue,
        limit: 100,
      }),
    });
    const payload = await response.json();
    if (searchToken !== _chatSearchToken) return;
    if (!response.ok || !payload.success) throw new Error(payload.message || 'Search failed');
    const rows = Array.isArray(payload.data) ? payload.data : [];
    rows.forEach((item) => {
      const msgId = String(item.message_id || item.id || '').trim();
      if (!msgId) return;
      const renderedRow = document.querySelector(`[data-msg-id="${CSS.escape(msgId)}"]`);
      if (renderedRow) {
        renderedRow.classList.add('search-match');
        const bubble = renderedRow.querySelector('.message-bubble');
        if (query && bubble) {
          bubble.querySelectorAll('.message-text, .message-sender-name').forEach(textEl2 => {
            if (!textEl2.innerText.toLowerCase().includes(String(query).toLowerCase())) return;
            textEl2.innerHTML = _chatSearchHighlightHtml(textEl2.textContent, query);
          });
        }
      }
      _chatSearchMatches.push(msgId);
      const timestamp = Number(item.timestamp || 0);
      const timeStr = timestamp ? formatTime(timestamp) : '';
      const typeLabel = item.aiType ? String(item.aiType).replace(/_/g, ' ') : '';
      matchData.push({
        msgId,
        snippet: String(item.content || `[${item.type || 'message'}]`).trim().slice(0, 160),
        timeStr,
        sender: String(item.sender || '').trim(),
        aiType: typeLabel,
        rendered: !!renderedRow,
        idx: _chatSearchMatches.length - 1,
      });
    });
  } catch (error) {
    if (searchToken !== _chatSearchToken) return;
    if (countEl) countEl.textContent = 'Error';
    if (resultsList) resultsList.innerHTML = `<div style="padding:24px 16px;text-align:center;color:#ef4444;font-size:13px;">${escapeHtml(error.message || 'Search failed')}</div>`;
    return;
  }
  if (countEl) countEl.textContent = _chatSearchMatches.length ? `1 / ${_chatSearchMatches.length}` : 'No results';
  // Build results list in info pane
  if (resultsList) {
    if (!matchData.length) {
      resultsList.innerHTML = '<div style="padding:24px 16px;text-align:center;color:var(--text-2);font-size:13px;">No results</div>';
    } else {
      resultsList.innerHTML = '';
      matchData.forEach((m, i) => {
        const item = document.createElement('div');
        item.className = 'cs-result-item';
        item.dataset.idx = i;
        const snippetHtml = _chatSearchHighlightHtml(m.snippet, query);
        item.innerHTML = `
          <div style="display:flex;justify-content:space-between;align-items:baseline;gap:6px;margin-bottom:2px;">
            ${m.sender ? `<span style="font-size:12px;font-weight:600;color:#00a884;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:120px;">${escapeHtml(m.sender)}</span>` : '<span></span>'}
            <span style="font-size:11px;color:var(--text-2);flex-shrink:0;">${escapeHtml(m.timeStr)}</span>
          </div>
          ${m.aiType ? `<div style="font-size:10px;color:#7dd3a7;text-transform:capitalize;margin-bottom:3px;">${escapeHtml(m.aiType)}</div>` : ''}
          <div style="font-size:13px;color:var(--text-1);line-height:1.4;overflow:hidden;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;">${snippetHtml}</div>
          ${!m.rendered ? '<div style="font-size:10px;color:var(--text-2);margin-top:3px;">Older message, not currently loaded in view</div>' : ''}
        `;
        item.addEventListener('click', () => {
          _chatSearchIdx = i;
          _updateChatSearchActive();
          if (countEl) countEl.textContent = `${i + 1} / ${_chatSearchMatches.length}`;
          if (window.innerWidth <= 767) toggleChatSearchBar();
        });
        resultsList.appendChild(item);
      });
    }
  }
  if (_chatSearchMatches.length) {
    _chatSearchIdx = 0;
    _updateChatSearchActive();
  }
}



function exportChatPrompt() {
  if (!state.activeSessionId || !state.activeChatId) return;
  openSimpleFormOverlay({
    title: 'Export chat',
    submitLabel: 'Export',
    fields: [{
      name: 'format', label: 'Format', type: 'select',
      options: [{ value: 'txt', label: 'Text (.txt)' }, { value: 'csv', label: 'CSV (.csv)' }, { value: 'json', label: 'JSON (.json)' }]
    }],
    onSubmit: async ({ format }, overlay) => {
      overlay.remove();
      await exportChat(format || 'txt');
    }
  });
}


async function exportChat(format = 'txt') {
  const chat = state.chats.find(c => c.id === state.activeChatId);
  const chatName = (chat?.name || state.activeChatId || 'chat').replace(/[^a-zA-Z0-9_\-]/g, '_');
  showToast('Exporting...');
  try {
    // Load up to 2000 messages for export
    const res = await apiFetch('/api/chats/messages', {
      method: 'POST',
      body: JSON.stringify({ sessionId: state.activeSessionId, chatId: state.activeChatId, limit: 2000 }),
    });
    const data = await res.json();
    const msgs = (data.data?.messages || []).reverse(); // oldest first
    let content = '';
    if (format === 'csv') {
      const rows = [['Timestamp', 'From', 'Type', 'Text/Content']];
      msgs.forEach(m => {
        const ts = m.timestamp ? new Date(m.timestamp).toISOString() : '';
        const from = m.fromMe ? 'Me' : (m.senderName || m.senderPhone || m.sender || 'Them');
        const text = (m.text || m.content || m.caption || m.type || '').toString().replace(/"/g, '""');
        rows.push([ts, from, m.type || '', `"${text}"`]);
      });
      content = rows.map(r => r.join(',')).join('\n');
    } else {
      content = msgs.map(m => {
        const ts = m.timestamp ? new Date(m.timestamp).toLocaleString() : '';
        const from = m.fromMe ? 'Me' : (m.senderName || m.senderPhone || 'Them');
        const text = m.text || m.content || m.caption || `[${m.type || 'media'}]`;
        return `[${ts}] ${from}: ${text}`;
      }).join('\n');
    }
    if (format === 'json') {
      const chat = state.chats.find(c => c.id === state.activeChatId);
      content = JSON.stringify({
        exportedAt: new Date().toISOString(),
        sessionId: state.activeSessionId,
        chatId: state.activeChatId,
        chatName: chat?.name || state.activeChatId,
        messageCount: msgs.length,
        messages: msgs.map(m => ({
          id: m.id, timestamp: m.timestamp, fromMe: m.fromMe,
          sender: m.fromMe ? 'me' : (m.senderName || m.sender),
          type: m.type, text: m.text || m.caption || null,
          mediaUrl: m.mediaUrl || null, filename: m.filename || null,
          quoted: m.quotedMessage ? { id: m.quotedMessage.id, type: m.quotedMessage.type } : null,
        })),
      }, null, 2);
    }
    const mimeType = format === 'csv' ? 'text/csv' : format === 'json' ? 'application/json' : 'text/plain';
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = `${chatName}_export.${format}`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('Exported!');
  } catch (e) { showToast('Export failed: ' + e.message); }
}


function openChatHeaderMenu() {
  if (!state.activeSessionId || !state.activeChatId) return;
  const existing = document.getElementById('chatHeaderMenu');
  if (existing) { existing.remove(); return; }

  const chat = state.chats.find((c) => c.id === state.activeChatId);
  const isGroup = !!(chat && chat.isGroup);
  const isMobileHeader = window.matchMedia('(max-width: 767px)').matches;

  const menu = document.createElement('div');
  menu.id = 'chatHeaderMenu';
  menu.className = 'chat-dropdown-menu';
  menu.style.position = 'fixed';

  const items = [
    ...(isMobileHeader ? [
      {
        label: 'Search in chat',
        action: () => document.getElementById('btnChatSearch')?.click(),
      },
      {
        label: 'Chat info',
        action: () => document.getElementById('btnToggleInfoPane')?.click(),
      },
    ] : []),
    { label: chat && chat.archived ? 'Unarchive' : 'Archive', action: toggleArchive },
    { label: chat && chat.muted ? 'Unmute' : 'Mute...', action: openMuteOptions },
    { label: chat && chat.pinned ? 'Unpin' : 'Pin', action: togglePin },
    { label: 'Wallpaper...', action: openWallpaperPicker },
    ...(!isGroup ? [{ label: 'Disappearing messages...', action: openDisappearingOptions }] : []),
    { label: 'Export chat...', action: exportChatPrompt },
    { label: 'Clear chat locally', action: clearChatLocally, danger: true },
    ...(!isGroup ? [{ label: 'Block / Unblock', action: toggleBlockContact }] : []),
    ...(isGroup && !(typeof isViewOnlyMagicLink === 'function' && isViewOnlyMagicLink()) ? [{ label: 'Leave group', action: leaveActiveGroup, danger: true }] : []),
  ];

  items.forEach((item) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'chat-dropdown-item' + (item.danger ? ' danger' : '');
    btn.textContent = item.label;
    btn.onclick = () => { menu.remove(); item.action(); };
    menu.appendChild(btn);
  });

  document.body.appendChild(menu);
  const anchor = document.getElementById('btnChatMenu');
  if (anchor) {
    const rect = anchor.getBoundingClientRect();
    menu.style.right = (window.innerWidth - rect.right) + 'px';
    menu.style.top = (rect.bottom + 4) + 'px';
  }

  const close = (e) => {
    const anchor = document.getElementById('btnChatMenu');
    if (!menu.contains(e.target) && e.target !== anchor) {
      menu.remove();
      document.removeEventListener('click', close);
    }
  };
  setTimeout(() => document.addEventListener('click', close), 10);
}

async function leaveActiveGroup() {
  if (!state.activeSessionId || !state.activeChatId) return;
  const chat = state.chats.find((c) => c.id === state.activeChatId);
  const title = chat?.name || chat?.subject || 'this group';
  const ok = typeof showConfirmDialog === 'function'
    ? await showConfirmDialog('Leave group', `Leave "${title}"? You will need an invite to rejoin.`, 'Leave', 'danger')
    : confirm('Leave this group? You will need an invite to rejoin.');
  if (!ok) return;
  try {
    const res = await apiFetch('/api/groups/leave', {
      method: 'POST',
      body: JSON.stringify({ sessionId: state.activeSessionId, groupId: state.activeChatId }),
    });
    const data = await res.json();
    if (!data.success) {
      showToast(data.message || 'Failed to leave group', 2500, 'error');
      return;
    }
    showToast('Left the group');
    if (typeof setActiveChatId === 'function') setActiveChatId(null);
    else state.activeChatId = null;
    saveActiveChatState();
    loadChats();
    renderMessages();
  } catch (error) {
    showToast(`Failed to leave group: ${error?.message || 'Error'}`, 2500, 'error');
  }
}


function clearChatLocally() {
  if (!confirm('Clear all messages from this chat locally? This only affects your view - messages on the server are not deleted.')) return;
  state.messages = [];
  const msgContainer = document.getElementById('messageList');
  if (msgContainer) msgContainer.innerHTML = '';
  showToast('Chat cleared locally');
}

// =============================================================
// Magic Link QR popup â€” shows QR code for a URL with copy-link button
// =============================================================
async function _showMagicLinkQrPopup(url, label) {
  const backdrop = document.createElement('div');
  backdrop.style.cssText = 'position:fixed;inset:0;z-index:10500;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,0.75);';

  const card = document.createElement('div');
  card.style.cssText = 'background:#1b2430;border-radius:16px;padding:24px;width:320px;max-width:95vw;box-shadow:0 8px 40px rgba(0,0,0,0.6);text-align:center;position:relative;';
  card.innerHTML = `
    <div style="font-size:15px;font-weight:600;color:var(--text-1);margin-bottom:3px;">${escapeHtml(label || 'Magic Link')}</div>
    <div style="font-size:11px;color:var(--text-2);margin-bottom:10px;">Scan this with the WhatsApi to sign in.</div>
    <div style="font-size:11px;color:var(--text-2);margin-bottom:16px;">You can also copy the link and paste it into the app.</div>
    <div id="_mlQrBox" style="width:256px;height:256px;margin:0 auto 16px;background:#fff;border-radius:10px;display:flex;align-items:center;justify-content:center;">
      <div style="color:#666;font-size:12px;">Generating...</div>
    </div>
    <div style="display:flex;gap:8px;justify-content:center;flex-wrap:wrap;">
      <button id="_mlCopyBtn" type="button" style="background:var(--bg-3);border:1px solid var(--bg-4);color:var(--text-1);border-radius:8px;padding:7px 16px;font-size:12px;cursor:pointer;display:flex;align-items:center;gap:5px;"><i class="bi bi-link-45deg"></i>Copy Link</button>
      <button id="_mlCloseBtn" type="button" style="background:#00a884;border:none;color:#111b21;border-radius:8px;padding:7px 18px;font-size:12px;cursor:pointer;font-weight:600;">Done</button>
    </div>`;

  backdrop.appendChild(card);
  document.body.appendChild(backdrop);

  try {
    const r = await apiFetch('/api/qr?url=' + encodeURIComponent(url));
    const d = await r.json();
    const box = card.querySelector('#_mlQrBox');
    if (d.success) {
      box.innerHTML = `<img src="${d.data.dataUrl}" style="width:256px;height:256px;border-radius:10px;" alt="QR">`;
    } else {
      box.innerHTML = `<div style="color:#ef4444;font-size:12px;">Failed: ${escapeHtml(d.message || 'Error')}</div>`;
    }
  } catch (e) {
    card.querySelector('#_mlQrBox').innerHTML = `<div style="color:#ef4444;font-size:12px;">${escapeHtml(e.message)}</div>`;
  }

  card.querySelector('#_mlCopyBtn').onclick = () => {
    navigator.clipboard?.writeText(url).catch(() => {});
    showToast('Link copied!');
  };
  card.querySelector('#_mlCloseBtn').onclick = () => backdrop.remove();
  backdrop.onclick = e => { if (e.target === backdrop) backdrop.remove(); };
}

// =============================================================
// Broadcast (client-side recipient lists + backend bulk jobs)
// =============================================================
const _BCAST_LS_KEY = 'broadcastLists';

function _loadBroadcastLists() {
  try {
    const raw = localStorage.getItem(_BCAST_LS_KEY);
    const arr = raw ? JSON.parse(raw) : [];
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

function _saveBroadcastLists(lists) {
  try {
    localStorage.setItem(_BCAST_LS_KEY, JSON.stringify(Array.isArray(lists) ? lists : []));
  } catch {}
}

function _normalizeRecipientPhones(raw) {
  if (!raw) return [];
  // split on commas/newlines/semicolons/spaces
  const parts = String(raw)
    .split(/[\n,;]+/g)
    .flatMap(s => s.split(/\s+/g));

  const set = new Set();
  for (const p of parts) {
    const digits = String(p).replace(/\D/g, '');
    // WhatsApp-ish: 7..15 digits in this project
    if (digits.length >= 7 && digits.length <= 15) set.add(digits);
  }
  return [...set];
}

function _renderRecipientChips(chipsEl, phones, onRemove) {
  if (!chipsEl) return;
  chipsEl.innerHTML = '';
  if (!phones.length) {
    chipsEl.innerHTML = '<div class="small text-muted" style="padding:8px 0;">No recipients yet.</div>';
    return;
  }
  phones.forEach((ph) => {
    const chip = document.createElement('div');
    chip.style.cssText = 'display:inline-flex;align-items:center;gap:8px;padding:7px 10px;border-radius:999px;background:rgba(0,168,132,0.12);border:1px solid rgba(0,168,132,0.25);color:var(--text-1);font-size:12px;margin:6px 8px 0 0;max-width:100%;';
    const txt = document.createElement('div');
    txt.style.cssText = 'overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:170px;';
    txt.textContent = '+' + ph;
    const x = document.createElement('button');
    x.type = 'button';
    x.style.cssText = 'background:none;border:none;color:var(--text-2);cursor:pointer;font-size:14px;padding:0;line-height:1;';
    x.innerHTML = '&times;';
    x.onclick = () => onRemove && onRemove(ph);
    chip.appendChild(txt);
    chip.appendChild(x);
    chipsEl.appendChild(chip);
  });
}

function _renderBroadcastPanel(body) {
  body.style.cssText = 'padding:16px 18px;display:grid;grid-template-columns:1fr 320px;gap:14px;align-items:start;';

  const left = document.createElement('div');
  const right = document.createElement('div');

  // Compose section
  const recLabel = document.createElement('div');
  recLabel.className = 'small text-secondary mb-1';
  recLabel.textContent = 'Recipients (phone numbers)';

  const recTa = document.createElement('textarea');
  recTa.id = 'broadcastRecipientsInput';
  recTa.rows = 4;
  recTa.placeholder = 'Paste numbers separated by commas or new lines (e.g. 6281..., 6282...)';
  recTa.style.cssText = 'width:100%;background:var(--bg-3);border:1px solid var(--bg-4);border-radius:10px;padding:10px 12px;color:var(--text-1);font-size:13px;outline:none;resize:vertical;box-sizing:border-box;';

  const parseBtn = document.createElement('button');
  parseBtn.type = 'button';
  parseBtn.className = 'btn btn-outline-light btn-sm mt-2';
  parseBtn.textContent = 'Parse';

  const chipsEl = document.createElement('div');
  chipsEl.id = 'broadcastChips';
  chipsEl.style.cssText = 'margin-top:10px;min-height:40px;';

  const messageLabel = document.createElement('div');
  messageLabel.className = 'small text-secondary mb-1';
  messageLabel.textContent = 'Message';

  const msgTa = document.createElement('textarea');
  msgTa.id = 'broadcastMessageInput';
  msgTa.rows = 4;
  msgTa.placeholder = 'Type message to broadcast...';
  msgTa.style.cssText = 'width:100%;background:var(--bg-3);border:1px solid var(--bg-4);border-radius:10px;padding:10px 12px;color:var(--text-1);font-size:13px;outline:none;resize:vertical;box-sizing:border-box;';

  const delayRow = document.createElement('div');
  delayRow.style.cssText = 'display:flex;gap:10px;align-items:center;margin-top:10px;';
  const delayLabel = document.createElement('div');
  delayLabel.className = 'small text-secondary';
  delayLabel.textContent = 'Delay between messages (ms)';

  const delayInput = document.createElement('input');
  delayInput.type = 'number';
  delayInput.min = '0';
  delayInput.max = '10000';
  delayInput.step = '100';
  delayInput.value = '1000';
  delayInput.style.cssText = 'width:120px;background:var(--bg-3);border:1px solid var(--bg-4);border-radius:8px;padding:8px 10px;color:var(--text-1);font-size:13px;outline:none;';
  delayRow.appendChild(delayLabel);
  delayRow.appendChild(delayInput);

  const sendBtn = document.createElement('button');
  sendBtn.type = 'button';
  sendBtn.className = 'btn btn-success';
  sendBtn.style.cssText = 'margin-top:14px;width:100%;';
  sendBtn.textContent = 'Send Broadcast';

  const jobArea = document.createElement('div');
  jobArea.id = 'broadcastJobArea';
  jobArea.style.cssText = 'margin-top:14px;display:none;';

  left.appendChild(recLabel);
  left.appendChild(recTa);
  left.appendChild(parseBtn);
  left.appendChild(chipsEl);
  left.appendChild(messageLabel);
  left.appendChild(msgTa);
  left.appendChild(delayRow);
  left.appendChild(sendBtn);
  left.appendChild(jobArea);

  // Right: saved lists
  const savedTitle = document.createElement('div');
  savedTitle.className = 'small text-secondary mb-2';
  savedTitle.textContent = 'Saved Broadcast Lists';

  const lists = _loadBroadcastLists();
  const listSelect = document.createElement('select');
  listSelect.id = 'broadcastListSelect';
  listSelect.className = 'form-select form-select-sm bg-dark text-light border-secondary';
  listSelect.style.cssText = 'background:var(--bg-3);color:var(--text-1);border:1px solid var(--bg-4);border-radius:10px;';
  listSelect.innerHTML = '<option value="">(none)</option>' + (lists.map(l => `<option value="${l.id}">${l.name}</option>`).join(''));

  const useListBtn = document.createElement('button');
  useListBtn.type = 'button';
  useListBtn.className = 'btn btn-outline-light btn-sm mt-2';
  useListBtn.textContent = 'Use selected list';

  const nameInput = document.createElement('input');
  nameInput.type = 'text';
  nameInput.id = 'broadcastListNameInput';
  nameInput.placeholder = 'New list name...';
  nameInput.className = 'form-control form-control-sm mt-2';
  nameInput.style.cssText = 'background:var(--bg-3);border:1px solid var(--bg-4);color:var(--text-1);border-radius:10px;padding:8px 10px;';

  const saveListBtn = document.createElement('button');
  saveListBtn.type = 'button';
  saveListBtn.className = 'btn btn-primary btn-sm mt-2';
  saveListBtn.textContent = 'Save list';

  const listMeta = document.createElement('div');
  listMeta.className = 'small text-muted mt-2';
  listMeta.id = 'broadcastListMeta';
  listMeta.textContent = lists.length ? `${lists.length} saved` : 'No saved lists yet.';

  right.appendChild(savedTitle);
  right.appendChild(listSelect);
  right.appendChild(useListBtn);
  right.appendChild(nameInput);
  right.appendChild(saveListBtn);
  right.appendChild(listMeta);

  body.appendChild(left);
  body.appendChild(right);

  let _phones = [];
  function _removePhone(ph) {
    _phones = _phones.filter((x) => x !== ph);
    recTa.value = _phones.join(', ');
    _renderRecipientChips(chipsEl, _phones, _removePhone);
  }
  function _syncFromInput() {
    _phones = _normalizeRecipientPhones(recTa.value);
    recTa.value = _phones.join(', ');
    _renderRecipientChips(chipsEl, _phones, _removePhone);
  }

  parseBtn.onclick = () => {
    _syncFromInput();
    showToast(_phones.length ? `Parsed ${_phones.length} recipients` : 'No valid recipients found');
  };

  useListBtn.onclick = () => {
    const id = listSelect.value;
    if (!id) return;
    const selected = _loadBroadcastLists().find(l => String(l.id) === String(id));
    if (!selected) return;
    _phones = Array.isArray(selected.recipients) ? selected.recipients : [];
    recTa.value = _phones.join(', ');
    _renderRecipientChips(chipsEl, _phones, _removePhone);
    showToast('Broadcast list loaded');
  };

  saveListBtn.onclick = () => {
    const name = String(nameInput.value || '').trim();
    if (!name) { showToast('Enter list name'); return; }
    if (!_phones.length) { _phones = _normalizeRecipientPhones(recTa.value); }
    if (!_phones.length) { showToast('No recipients to save'); return; }
    recTa.value = _phones.join(', ');
    _renderRecipientChips(chipsEl, _phones, _removePhone);

    const lists2 = _loadBroadcastLists();
    const id = 'bcast_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8);
    lists2.push({ id, name, recipients: _phones });
    _saveBroadcastLists(lists2);

    // Rebuild select
    listSelect.innerHTML = '<option value="">(none)</option>' + (lists2.map(l => `<option value="${l.id}">${l.name}</option>`).join(''));
    listSelect.value = id;
    listMeta.textContent = `${lists2.length} saved`;
    showToast('Broadcast list saved');
  };

  async function _startBulkSend() {
    const sessionId = state.activeSessionId;
    const recipients = _phones.length ? _phones : _normalizeRecipientPhones(recTa.value);
    const message = String(msgTa.value || '').trim();
    const delayBetweenMessages = Number(delayInput.value || 0);

    if (!recipients.length) { showToast('Add at least one recipient'); return; }
    if (!message) { showToast('Message is required'); return; }

    const btn = sendBtn;
    btn.disabled = true;
    btn.textContent = 'Starting...';

    try {
      const res = await apiFetch('/api/bulk/send', {
        method: 'POST',
        body: JSON.stringify({
          sessionId,
          type: 'text',
          recipients,
          message,
          delayBetweenMessages,
          typingTime: 0,
        }),
      });
      const d = await res.json();
      if (!d.success) throw new Error(d.message || 'Failed to start bulk job');

      const jobId = d.data?.jobId;
      if (!jobId) throw new Error('Missing jobId from response');

      jobArea.style.display = '';
      jobArea.innerHTML = `
        <div style="border:1px solid rgba(0,168,132,0.25);border-radius:12px;padding:12px 12px;background:rgba(0,168,132,0.06);">
          <div class="small text-muted" style="margin-bottom:6px;">Job ID: <span style="color:var(--text-1);">${jobId}</span></div>
          <div style="font-weight:700;color:#00a884;font-variant-numeric:tabular-nums;" id="bcastPct">0%</div>
          <div class="small text-muted" id="bcastMeta" style="margin-top:4px;">Starting...</div>
          <div style="height:8px;border-radius:999px;background:var(--bg-3);overflow:hidden;margin-top:10px;">
            <div id="bcastBar" style="height:100%;width:0%;background:#00a884;transition:width 120ms linear;"></div>
          </div>
          <div class="small text-muted" id="bcastCurrent" style="margin-top:6px;"></div>
        </div>`;

      const pctEl = jobArea.querySelector('#bcastPct');
      const metaEl = jobArea.querySelector('#bcastMeta');
      const barEl = jobArea.querySelector('#bcastBar');
      const currentEl = jobArea.querySelector('#bcastCurrent');

      let timer = null;
      const poll = async () => {
        try {
          const r = await apiFetch(`/api/chats/bulk-status/${jobId}`, { method: 'GET' });
          const jd = await r.json();
          if (!jd.success) throw new Error(jd.message || 'Job not found');
          const job = jd.data || {};
          const status = job.status || '';
          const progress = job.progress ?? 0;
          const sent = job.sent ?? 0;
          const failed = job.failed ?? 0;
          const total = job.total ?? 0;
          const current = job.current || null;

          pctEl.textContent = `${progress}%`;
          metaEl.textContent = `Status: ${status} · ${sent}/${total} sent · ${failed} failed`;
          barEl.style.width = Math.max(0, Math.min(100, Number(progress) || 0)) + '%';
          currentEl.textContent = current ? `Current: ${current}` : '';

          if (status === 'completed') {
            clearInterval(timer);
            timer = null;
            showToast('Broadcast completed');
          }
        } catch (e) {
          metaEl.textContent = 'Failed to fetch job status: ' + (e.message || e);
        }
      };

      await poll();
      timer = setInterval(poll, 1200);

    } catch (err) {
      showToast(err.message || 'Failed to start broadcast');
    } finally {
      btn.disabled = false;
      btn.textContent = 'Send Broadcast';
    }
  }

  sendBtn.onclick = () => {
    _syncFromInput();
    _startBulkSend();
  };
}


async function toggleArchive() {
  const chat = state.chats.find((c) => c.id === state.activeChatId);
  const archive = !(chat && chat.archived);
  try {
    const res = await apiFetch('/api/chats/archive', {
      method: 'POST',
      body: JSON.stringify({ sessionId: state.activeSessionId, chatId: state.activeChatId, archive }),
    });
    const data = await res.json();
    if (!data.success) setError(data.message || 'Failed to archive');
    else loadChats();
  } catch (err) { setError(err.message || 'Failed to archive'); }
}



function openMuteOptions() {
  openSimpleFormOverlay({
    title: 'Mute chat',
    submitLabel: 'Apply',
    fields: [{
      name: 'duration', label: 'Duration', type: 'select',
      options: [
        { value: '3600', label: '1 hour' },
        { value: '28800', label: '8 hours' },
        { value: '604800', label: '1 week' },
        { value: '-1', label: 'Always' },
        { value: '0', label: 'Unmute' },
      ],
    }],
    onSubmit: async (values, overlay) => {
      await muteChat(Number(values.duration));
      overlay.remove();
    },
  });
}



async function muteChat(duration) {
  try {
    const res = await apiFetch('/api/chats/mute', {
      method: 'POST',
      body: JSON.stringify({ sessionId: state.activeSessionId, chatId: state.activeChatId, duration }),
    });
    const data = await res.json();
    if (!data.success) setError(data.message || 'Failed to mute');
    else loadChats();
  } catch (err) { setError(err.message || 'Failed to mute'); }
}



async function togglePin() {
  const chat = state.chats.find((c) => c.id === state.activeChatId);
  const pin = !(chat && chat.pinned);
  try {
    const res = await apiFetch('/api/chats/pin', {
      method: 'POST',
      body: JSON.stringify({ sessionId: state.activeSessionId, chatId: state.activeChatId, pin }),
    });
    const data = await res.json();
    if (!data.success) setError(data.message || 'Failed to pin');
    else loadChats();
  } catch (err) { setError(err.message || 'Failed to pin'); }
}



function openDisappearingOptions() {
  openSimpleFormOverlay({
    title: 'Disappearing messages',
    submitLabel: 'Set',
    fields: [{
      name: 'duration', label: 'Duration', type: 'select',
      options: [
        { value: '0', label: 'Off' },
        { value: '86400', label: '24 hours' },
        { value: '604800', label: '7 days' },
        { value: '7776000', label: '90 days' },
      ],
    }],
    onSubmit: async (values, overlay) => {
      await setDisappearing(Number(values.duration));
      overlay.remove();
    },
  });
}



async function setDisappearing(duration) {
  try {
    const res = await apiFetch('/api/chats/disappearing', {
      method: 'POST',
      body: JSON.stringify({ sessionId: state.activeSessionId, chatId: state.activeChatId, duration }),
    });
    const data = await res.json();
    if (!data.success) setError(data.message || 'Failed to set disappearing messages');
    else {
      state.disappearingByChat = state.disappearingByChat || {};
      state.disappearingByChat[state.activeChatId] = duration;
      const chat = (state.chats || []).find(c => c.id === state.activeChatId) || null;
      if (chat && typeof updateChatHeader === 'function') updateChatHeader(chat);
    }
  } catch (err) { setError(err.message || 'Failed to set disappearing'); }
}



async function toggleBlockContact() {
  const jid = state.activeChatId;
  const block = !(state.activeChatInfo && state.activeChatInfo.blocked);
  if (!confirm(`${block ? 'Block' : 'Unblock'} this contact?`)) return;
  try {
    const phone = typeof _extractIdentityPhone === 'function' ? _extractIdentityPhone(jid) : (jid && jid.includes('@') ? jid.split('@')[0] : jid);
    if (!phone) { setError('Cannot block without a phone mapping'); return; }
    const res = await apiFetch('/api/chats/block', {
      method: 'POST',
      body: JSON.stringify({
        sessionId: state.activeSessionId,
        phone,
        action: block ? 'block' : 'unblock',
      }),
    });
    const data = await res.json();
    if (!data.success) setError(data.message || 'Failed to block');
    else loadChatInfo();
  } catch (err) { setError(err.message || 'Failed to block'); }
}

// =============================================================
// Chat item context menu (right-click)
// =============================================================


function showChatContextMenu(chat, x, y) {
  closeAllMenus();
  if (typeof isViewOnlyMagicLink === 'function' && isViewOnlyMagicLink()) return;

  const menu = document.createElement('div');
  menu.id = 'chatContextMenu';
  menu.className = 'chat-dropdown-menu';
  menu.style.position = 'fixed';
  menu.style.left = Math.min(x, window.innerWidth - 180) + 'px';
  menu.style.top = Math.min(y, window.innerHeight - 160) + 'px';

  const doAction = async (url, body) => {
    try {
      const res = await apiFetch(url, { method: 'POST', body: JSON.stringify(body) });
      const data = await res.json();
      if (!data.success) setError(data.message || 'Failed');
      else loadChats();
    } catch (err) { setError(err.message); }
  };

  const hasUnread = (chat.unreadCount || 0) > 0;
  const items = [
    {
      label: hasUnread ? 'Mark as read' : 'Mark as unread',
      action: async () => {
        if (hasUnread) {
          state.chats = state.chats.map(c => c.id === chat.id ? { ...c, unreadCount: 0 } : c);
          renderChats();
          try {
            await runWhatsappChatAction('markRead', {
              sessionId: state.activeSessionId,
              chatId: chat.id,
            }, {
              legacyPath: '/api/chats/mark-read',
            });
          } catch {}
        } else {
          state.chats = state.chats.map(c => c.id === chat.id ? { ...c, unreadCount: 1 } : c);
          renderChats();
          try {
            await runWhatsappChatAction('markUnread', {
              sessionId: state.activeSessionId,
              chatId: chat.id,
            }, {
              legacyPath: '/api/chats/mark-unread',
            });
          } catch {}
        }
      },
    },
    {
      label: chat.archived ? 'Unarchive' : 'Archive',
      action: () => doAction('/api/chats/archive', {
        sessionId: state.activeSessionId, chatId: chat.id, archive: !chat.archived,
      }),
    },
    {
      label: chat.pinned ? 'Unpin' : 'Pin',
      action: () => doAction('/api/chats/pin', {
        sessionId: state.activeSessionId, chatId: chat.id, pin: !chat.pinned,
      }),
    },
    {
      label: 'Mute',
      action: () => {
        if (typeof setActiveChatId === 'function') setActiveChatId(chat.id, chat);
        else state.activeChatId = chat.id;
        openMuteOptions();
      },
    },
    ...(!chat.isGroup ? [{
      label: 'Block',
      action: async () => {
        const confirmed = await showConfirmDialog('Block contact', 'Block this contact?', 'Block', 'danger');
        if (!confirmed) return;
        const jid = chat.id;
        const phone = typeof _extractIdentityPhone === 'function' ? _extractIdentityPhone(jid) : (jid && jid.includes('@') ? jid.split('@')[0] : jid);
        if (!phone) { setError('Cannot block without a phone mapping'); return; }
        doAction('/api/chats/block', {
          sessionId: state.activeSessionId, phone, action: 'block',
        });
      },
    }] : []),
    {
      label: 'Delete chat',
      danger: true,
      action: async () => {
        const deleteChoices = [
          { label: 'Locally', value: 'local', variant: 'danger' },
          ...((chat?.canDeleteForEveryone || chat?.deleteForEveryoneSupported)
            ? [{ label: 'Everyone', value: 'everyone', variant: 'primary' }]
            : []),
          { label: 'Cancel', value: null, variant: 'secondary' }
        ];
        const deleteMode = await showChoiceDialog(
          'Delete Chat',
          (chat?.canDeleteForEveryone || chat?.deleteForEveryoneSupported)
            ? 'Choose where this chat should be deleted.'
            : 'Messages will be removed locally.',
          deleteChoices
        );
        if (!deleteMode) return;
        if (deleteMode === 'everyone') {
          showToast('Delete for everyone is not available for full chats yet');
          return;
        }
        try {
          const res = await apiFetch('/api/chats/delete', {
            method: 'POST',
            body: JSON.stringify({ sessionId: state.activeSessionId, chatId: chat.id }),
          });
          const data = await res.json();
          if (!data.success) {
            setError(data.message || 'Failed to delete chat');
            return;
          }
          state.chats = state.chats.filter(c => c.id !== chat.id);
          if (state.activeChatId === chat.id) {
            if (typeof setActiveChatId === 'function') setActiveChatId(null);
            else state.activeChatId = null;
            state.activeChatInfo = null;
            state.messages = [];
            renderMessages();
          }
          renderChats();
          showToast('Chat deleted');
        } catch (err) {
          setError(err.message || 'Failed to delete chat');
        }
      },
    },
  ];

  items.forEach((item) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'chat-dropdown-item' + (item.danger ? ' danger' : '');
    btn.textContent = item.label;
    btn.onclick = () => { menu.remove(); item.action(); };
    menu.appendChild(btn);
  });

  document.body.appendChild(menu);

  const close = (e) => {
    if (!menu.contains(e.target)) {
      menu.remove();
      document.removeEventListener('click', close);
    }
  };
  setTimeout(() => document.addEventListener('click', close), 10);
}

// =============================================================
// New Chat popup + contacts
// =============================================================

const NEW_CHAT_CONTACTS_PAGE_SIZE = 60;
let _newChatContactsState = {
  token: 0,
  search: '',
  offset: 0,
  hasMore: false,
  loading: false,
  observer: null,
};

function openNewChatPopup() {
  if (!state.activeSessionId) { setError('Select a session first'); return; }
  const existing = document.getElementById('newChatPopup');
  if (existing) { existing.remove(); return; }

  const overlay = document.createElement('div');
  overlay.id = 'newChatPopup';
  overlay.className = 'overlay';

  const card = document.createElement('div');
  card.className = 'overlay-card new-chat-card';

  const header = document.createElement('div');
  header.className = 'overlay-header';
  const titleEl = document.createElement('div');
  titleEl.textContent = 'New chat';
  const closeBtn = document.createElement('button');
  closeBtn.className = 'overlay-close';
  closeBtn.innerHTML = '&times;';
  closeBtn.onclick = () => overlay.remove();
  header.appendChild(titleEl);
  header.appendChild(closeBtn);

  const body = document.createElement('div');
  body.className = 'overlay-body new-chat-body';

  const phoneWrap = document.createElement('div');
  phoneWrap.className = 'new-chat-phone-wrap';
  phoneWrap.innerHTML = `
    <div class="new-chat-phone-label">Search contacts or enter a phone number</div>
    <div class="new-chat-input-wrap">
      <i class="bi bi-search new-chat-search-icon"></i>
      <input type="text" id="newChatSearch" class="new-chat-input" placeholder="Name or phone (+62812345678)" autocomplete="off" />
    </div>`;
  body.appendChild(phoneWrap);

  // Quick action buttons
  const qActions = document.createElement('div');
  qActions.style.cssText = 'padding:8px 0 4px;';
  const joinBtn = document.createElement('button');
  joinBtn.type = 'button';
  joinBtn.style.cssText = 'width:100%;background:var(--bg-3);border:1px solid var(--bg-4);color:var(--text-1);border-radius:8px;padding:9px 12px;font-size:13px;cursor:pointer;display:flex;align-items:center;justify-content:center;gap:6px;';
  joinBtn.innerHTML = '<i class="bi bi-box-arrow-in-right"></i> Join via Link';
  joinBtn.onclick = () => { overlay.remove(); openJoinGroupOverlay(); };
  qActions.appendChild(joinBtn);
  body.appendChild(qActions);

  const contactsWrap = document.createElement('div');
  contactsWrap.id = 'newChatContactsList';
  contactsWrap.className = 'new-chat-contacts';
  body.appendChild(contactsWrap);

  card.appendChild(header);
  card.appendChild(body);
  overlay.appendChild(card);
  document.body.appendChild(overlay);

  loadAndRenderContacts('', contactsWrap, overlay, { reset: true });

  const searchInput = document.getElementById('newChatSearch');
  let dbt;
  if (searchInput) {
    searchInput.focus();
    searchInput.addEventListener('input', () => {
      clearTimeout(dbt);
      dbt = setTimeout(() => loadAndRenderContacts(searchInput.value.trim(), contactsWrap, overlay, { reset: true }), 300);
    });
  }
  contactsWrap.addEventListener('scroll', () => {
    if (!_newChatContactsState.hasMore || _newChatContactsState.loading) return;
    if (contactsWrap.scrollTop + contactsWrap.clientHeight >= contactsWrap.scrollHeight - 120) {
      loadAndRenderContacts(_newChatContactsState.search, contactsWrap, overlay, { reset: false });
    }
  });

  overlay.addEventListener('click', (e) => { if (e.target === overlay) overlay.remove(); });
}


function _disconnectNewChatContactsObserver() {
  if (_newChatContactsState.observer) {
    _newChatContactsState.observer.disconnect();
    _newChatContactsState.observer = null;
  }
}

function _attachNewChatContactsSentinel(container, overlay) {
  _disconnectNewChatContactsObserver();
  if (!_newChatContactsState.hasMore) return;
  const sentinel = document.createElement('div');
  sentinel.className = 'new-chat-loading';
  sentinel.dataset.newChatSentinel = '1';
  sentinel.textContent = 'Loading more...';
  container.appendChild(sentinel);
  if (!('IntersectionObserver' in window)) return;
  _newChatContactsState.observer = new IntersectionObserver((entries) => {
    if (!entries.some((entry) => entry.isIntersecting)) return;
    loadAndRenderContacts(_newChatContactsState.search, container, overlay, { reset: false });
  }, { root: container, rootMargin: '120px', threshold: 0 });
  _newChatContactsState.observer.observe(sentinel);
}

function _renderNewChatContactRow(c, container, overlay) {
  const identity = window.WhatsApiIdentity?.resolveDirectContactIdentity
    ? window.WhatsApiIdentity.resolveDirectContactIdentity(c)
    : c;
  const phone = typeof _extractIdentityPhone === 'function'
    ? _extractIdentityPhone(identity?.phone, identity?.pn, identity?.phoneNumber, identity?.pnJid, identity?.jid, identity?.id)
    : (identity?.phone || identity?.pn || (identity?.jid || '').replace(/@.*/, ''));
  const chatId = identity?.jid || (phone ? `${phone}@s.whatsapp.net` : '');
  if (!chatId || !phone || (typeof isOpaqueIdentityJid === 'function' && isOpaqueIdentityJid(chatId))) return false;
  const name = identity?.name
    || (typeof resolveContactDisplayName === 'function' ? resolveContactDisplayName(chatId) : '')
    || (phone ? `+${phone}` : '');

  const btn = _makeContactBtn(getInitial(name), name, phone, () => {
    overlay.remove();
    openOrCreateChat(chatId, name);
  });
  const avatar = btn.querySelector('.new-chat-contact-avatar');
  if (avatar && typeof populateAvatarElement === 'function') {
    populateAvatarElement(avatar, {
      displayName: name,
      pictureUrl: identity?.profilePicture || identity?.profilePicUrl || c.profilePicture || c.profilePicUrl || null,
      target: chatId || identity?.lid || c.lid || c.id || c.jid || phone || '',
      type: 'preview',
    });
  }
  container.appendChild(btn);
  return true;
}

async function loadAndRenderContacts(search, container, overlay, { reset = true } = {}) {
  if (_newChatContactsState.loading && !reset) return;
  if (reset) {
    _disconnectNewChatContactsObserver();
    _newChatContactsState = {
      ..._newChatContactsState,
      token: _newChatContactsState.token + 1,
      search: search || '',
      offset: 0,
      hasMore: false,
      loading: false,
      observer: null,
    };
    container.innerHTML = '<div class="new-chat-loading">Loading contacts...</div>';
  }
  const token = _newChatContactsState.token;
  const offset = _newChatContactsState.offset;
  _newChatContactsState.loading = true;
  const oldSentinel = container.querySelector('[data-new-chat-sentinel="1"]');
  if (oldSentinel) oldSentinel.remove();
  try {
    const res = await apiFetch('/api/contacts', {
      method: 'POST',
      body: JSON.stringify({
        sessionId: state.activeSessionId,
        search: search || '',
        limit: NEW_CHAT_CONTACTS_PAGE_SIZE,
        offset,
        contactType: 'saved',
      }),
    });
    const data = await res.json();
    if (token !== _newChatContactsState.token) return;
    if (reset) container.innerHTML = '';

    // "Start chat with phone" option when search looks like a number
    if (reset && search && /^\+?[\d\s\-()]{6,}$/.test(search)) {
      const direct = _makeContactBtn(
        '<i class="bi bi-telephone-fill"></i>',
        `Chat with ${search}`,
        'New conversation',
        () => { overlay.remove(); openChatByPhone(search); }
      );
      container.appendChild(direct);
    }

    const contacts = data.data?.contacts || [];
    _newChatContactsState.offset = Number(data.data?.offset ?? offset) + contacts.length;
    _newChatContactsState.hasMore = !!data.data?.hasMore;
    if (!data.success || (!contacts.length && reset)) {
      const empty = document.createElement('div');
      empty.className = 'new-chat-loading';
      empty.textContent = search ? 'No named contacts found' : 'No named contacts in this session';
      container.appendChild(empty);
      return;
    }

    let rendered = 0;
    contacts.forEach((c) => {
      if (_renderNewChatContactRow(c, container, overlay)) rendered += 1;
    });
    if (reset && !rendered && !container.querySelector('.new-chat-contact')) {
      const empty = document.createElement('div');
      empty.className = 'new-chat-loading';
      empty.textContent = search ? 'No named contacts found' : 'No named contacts in this session';
      container.appendChild(empty);
    }
    _attachNewChatContactsSentinel(container, overlay);
  } catch (err) {
    const errDiv = document.createElement('div');
    errDiv.className = 'new-chat-loading'; errDiv.style.color = '#ef4444';
    errDiv.textContent = 'Failed: ' + err.message;
    if (reset) container.innerHTML = '';
    container.appendChild(errDiv);
  } finally {
    if (token === _newChatContactsState.token) _newChatContactsState.loading = false;
  }
}


function _makeContactBtn(avatarContent, name, sub, onClick) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'new-chat-contact';
  btn.innerHTML = `
    <div class="new-chat-contact-avatar">${avatarContent}</div>
    <div class="new-chat-contact-info">
      <div class="new-chat-contact-name">${escapeHtml(name)}</div>
      ${sub ? `<div class="new-chat-contact-phone">${escapeHtml(sub)}</div>` : ''}
    </div>`;
  btn.onclick = onClick;
  return btn;
}



async function openOrCreateChat(chatId, name) {
  if (!state.activeSessionId) { setError('No active session'); return; }
  if (typeof resolveChatIdFromRouteId === 'function') {
    chatId = resolveChatIdFromRouteId(chatId) || chatId;
  }
  const resolvedName = name
    || (typeof resolveContactDisplayName === 'function' ? resolveContactDisplayName(chatId) : '')
    || (typeof identityFallbackLabel === 'function' ? identityFallbackLabel(chatId) : chatId.replace(/@.*/, ''));
  if (typeof setActiveChatId === 'function') {
    setActiveChatId(chatId, {
      id: chatId,
      name: resolvedName,
      phone: typeof _extractIdentityPhone === 'function' ? _extractIdentityPhone(chatId) : '',
      isGroup: String(chatId || '').endsWith('@g.us'),
      isNewsletter: String(chatId || '').endsWith('@newsletter'),
    });
  } else {
    state.activeChatId = chatId;
  }
  // Reset load guards so any in-flight request from a previous chat is discarded
  _msgLoading = false;
  _msgEmptyTs = 0;
  saveActiveChatState();
  const chatTitle = document.getElementById('chatTitle');
  const chatHeaderAvatar = document.getElementById('chatHeaderAvatar');
  const _resolvedName = resolvedName;
  if (chatTitle) chatTitle.textContent = _resolvedName;
  if (typeof updateChatHeader === 'function') {
    updateChatHeader({ id: chatId, name: _resolvedName, phone: typeof _extractIdentityPhone === 'function' ? _extractIdentityPhone(chatId) : '' });
  } else if (chatHeaderAvatar) {
    chatHeaderAvatar.textContent = getInitial(_resolvedName);
  }
  renderChats();
  loadMessages();
  loadChatInfo();
  mobileShowChat();
}



async function openChatByPhone(phone, displayName = '') {
  const clean = phone.replace(/[\s\-\(\)]/g, '');
  const chatId = clean.includes('@') ? clean : clean + '@s.whatsapp.net';
  await openOrCreateChat(chatId, displayName || phone);
}

// =============================================================
// Welcome / empty state
// =============================================================


function openLogsGroupOverlay(options = {}) {
  const existing = document.getElementById('logsGroupOverlay');
  if (existing) {
    existing.remove();
    window._clearDashboardOverlayState?.({ skipUrl: !!options.skipUrl });
    return;
  }
  window._setDashboardOverlayState?.('logs', { skipUrl: !!options.skipUrl });
  const isAdmin = state.user?.role === 'admin' || state.user?.role === 'super_admin';

  const tabs = [
    {
      id: 'live', label: 'Live Events', icon: 'bi-broadcast',
      onClick(body, setTabActive) {
        setTabActive('live');
        body.removeAttribute('id');
        body._filterSel = null;
        body.innerHTML = '';
        _liveEventsUnread = 0; updateLiveEventsBadge();
        // Filter bar
        const controls = document.createElement('div');
        controls.style.cssText = 'display:flex;align-items:center;gap:8px;padding:8px 12px;border-bottom:1px solid var(--bg-3);flex-shrink:0;';
        const filterSel = document.createElement('select');
        filterSel.style.cssText = 'background:var(--bg-3);border:1px solid var(--bg-4);color:var(--text-1);border-radius:6px;padding:4px 8px;font-size:12px;flex:1;';
        [{ value: '', label: 'All events' }, { value: 'message', label: 'Messages' }, { value: 'connection', label: 'Connection' }, { value: 'presence', label: 'Presence' }, { value: 'chats', label: 'Chats' }, { value: 'contacts', label: 'Contacts' }, { value: 'groups', label: 'Groups' }].forEach(({ value, label }) => {
          const opt = document.createElement('option');
          opt.value = value; opt.textContent = label;
          filterSel.appendChild(opt);
        });
        const clearBtn = document.createElement('button');
        clearBtn.type = 'button';
        clearBtn.textContent = 'Clear';
        clearBtn.style.cssText = 'background:none;border:1px solid var(--bg-4);color:var(--text-2);border-radius:6px;padding:4px 10px;font-size:12px;cursor:pointer;';
        controls.appendChild(filterSel);
        controls.appendChild(clearBtn);
        const lv = document.createElement('div');
        body.id = 'liveEventsPanel';
        body._filterSel = filterSel;
        lv.id = 'liveEventsList';
        lv.style.cssText = 'flex:1;overflow-y:auto;padding:8px 12px;display:flex;flex-direction:column;gap:4px;';
        function _liveEventSummary(event, data) {
          if (!data) return '';
          const sid = data.sessionId ? (_sessionPhoneFirstLabel(data.sessionId) || data.sessionId).slice(0, 16) : '';
          const identityLabel = (value) => {
            if (!value) return '';
            return (typeof resolveContactDisplayName === 'function' ? resolveContactDisplayName(value) : '')
              || (typeof identityFallbackLabel === 'function' ? identityFallbackLabel(value) : String(value).split('@')[0]);
          };
          if (data && typeof data === 'object' && ('preview' in data || 'fullText' in data)) {
            return [sid, data.preview || ''].filter(Boolean).join(' - ').slice(0, 120);
          }
          if (event === 'message' || event === 'message.sent') {
            const m = data.message || {};
            return [sid, m.fromMe ? 'to' : 'from', identityLabel(m.sender), m.text || m.type || '']
              .filter(Boolean)
              .join(' - ')
              .slice(0, 120);
          }
          if (event === 'connection.update') return [sid, data.status || ''].filter(Boolean).join(' - ');
          if (event === 'presence.update') {
            const p = data.presence || data.presences || {};
            const jid = Object.keys(p)[0] || '';
            const pval = jid ? Object.values(p[jid] || {})[0] : {};
            return [sid, identityLabel(jid), pval?.lastKnownPresence || pval?.presence || ''].filter(Boolean).join(' - ');
          }
          if (event === 'message.update') return [sid, `ack ${(data.update || [])[0]?.update?.status ?? ''}`].filter(Boolean).join(' - ');
          if (event === 'chat.update') return [sid, identityLabel((data.chats || [])[0]?.id)].filter(Boolean).join(' - ');
          if (event === 'contact.update') return [sid, identityLabel((data.contacts || [])[0]?.id)].filter(Boolean).join(' - ');
          if (event === 'group.participants') return [sid, `${data.update?.action || ''} ${data.update?.participants?.length || ''} members`.trim()].filter(Boolean).join(' - ');
          try { return [sid, JSON.stringify(data).slice(0, 60)].filter(Boolean).join(' - '); } catch { return sid; }
        }

        function _showLiveEventDetail(event, data, ts) {
          const ov = document.createElement('div');
          ov.className = 'sub-overlay';
          ov.onclick = (e) => { if (e.target === ov) ov.remove(); };
          const card = document.createElement('div');
          card.className = 'overlay-card overlay-card--wide';
          const d = new Date(ts || 0);
          const hdr = document.createElement('div');
          hdr.style.cssText = 'padding:12px 16px;border-bottom:1px solid var(--bg-3);display:flex;justify-content:space-between;align-items:center;flex-shrink:0;';
          hdr.innerHTML = `<span style="font-weight:600;color:var(--text-1);font-size:13px;">${event}</span><span style="color:var(--text-2);font-size:11px;">${d.toLocaleTimeString()}</span>`;
          const xBtn = document.createElement('button');
          xBtn.type = 'button'; xBtn.innerHTML = '&times;';
          xBtn.style.cssText = 'background:none;border:none;color:var(--text-2);font-size:20px;cursor:pointer;padding:0 4px;margin-left:8px;';
          xBtn.onclick = () => ov.remove();
          hdr.appendChild(xBtn);
          card.appendChild(hdr);
          const pre = document.createElement('pre');
          pre.className = 'log-block';
          if (data && typeof data === 'object' && typeof data.fullText === 'string') {
            pre.textContent = data.fullText;
          } else {
            try { pre.textContent = data != null ? JSON.stringify(data, null, 2) : '(no data)'; } catch { pre.textContent = String(data); }
          }
          card.appendChild(pre);
          ov.appendChild(card);
          document.body.appendChild(ov);
        }

        function renderEvents(filter) {
          lv.innerHTML = '';
          const evts = [..._liveEvents].reverse().filter(ev => !filter || ev.event.includes(filter));
          if (!evts.length) { lv.innerHTML = '<div style="color:var(--text-2);padding:24px;text-align:center;">No events yet.</div>'; return; }
          evts.forEach(ev => {
            const row = document.createElement('div');
            row.style.cssText = 'background:var(--bg-2);border-radius:6px;padding:6px 10px;font-size:11px;cursor:pointer;display:flex;gap:8px;align-items:baseline;';
            row.title = 'Click to view full details';
            row.onmouseenter = () => { row.style.background = 'var(--hover-overlay)'; };
            row.onmouseleave = () => { row.style.background = 'var(--bg-2)'; };
            const d = new Date(ev.ts || 0);
            const time = document.createElement('span');
            time.style.cssText = 'color:var(--text-2);flex-shrink:0;font-family:monospace;';
            time.textContent = d.toTimeString().slice(0, 8);
            const name = document.createElement('span');
            name.style.cssText = 'color:#00a884;flex-shrink:0;font-family:monospace;';
            name.textContent = ev.event;
            const summary = document.createElement('span');
            summary.style.cssText = 'color:var(--text-1);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:1;';
            summary.textContent = _liveEventSummary(ev.event, ev.data);
            row.appendChild(time); row.appendChild(name); row.appendChild(summary);
            row.onclick = () => _showLiveEventDetail(ev.event, ev.data, ev.ts);
            lv.appendChild(row);
          });
        }
        filterSel.onchange = () => renderEvents(filterSel.value);
        clearBtn.onclick = () => { _liveEvents.length = 0; renderEvents(''); };
        renderEvents('');
        body.appendChild(controls);
        body.appendChild(lv);
      }
    },
    {
      id: 'api', label: 'API Logs', icon: 'bi-journal-text',
      onClick(body, setTabActive) {
        setTabActive('api');
        body.removeAttribute('id');
        body._filterSel = null;
        body.innerHTML = '';
        body.style.overflowY = 'auto';
        clearLogBadge && clearLogBadge('api');
        loadApiLogsIntoBody(body);
      }
    },
    {
      id: 'webhook', label: 'Webhook Logs', icon: 'bi-send-check',
      onClick(body, setTabActive) {
        setTabActive('webhook');
        body.removeAttribute('id');
        body._filterSel = null;
        body.innerHTML = '';
        body.style.overflowY = 'auto';
        clearLogBadge && clearLogBadge('webhook');
        loadWebhookLogsIntoBody(body);
      }
    },
  ];

  tabs.push({
    id: 'automation', label: 'Automation', icon: 'bi-robot',
    onClick(body, setTabActive) {
      setTabActive('automation');
      body.removeAttribute('id');
      body._filterSel = null;
      body.innerHTML = '';
      body.style.overflowY = 'auto';
      loadAutomationLogsIntoBody(body);
    }
  });

  if (isAdmin) {
    tabs.push({
      id: 'action', label: 'Action Logs', icon: 'bi-shield-check',
      onClick(body, setTabActive) {
        setTabActive('action');
        body.removeAttribute('id');
        body._filterSel = null;
        body.innerHTML = '';
        body.style.overflowY = 'auto';
        loadActionLogsIntoBody(body);
      }
    });
  }

  const result = _makeRailPanel('logsGroupOverlay', 'Logs', tabs, 960);
  if (!result) return;
  const origRemove = result.wrap.remove.bind(result.wrap);
  result.wrap.remove = () => {
    window._clearDashboardOverlayState?.();
    return origRemove();
  };
  // Auto-open first tab
  tabs[0].onClick(result.body, result.setTabActive);
}


function openToolsGroupOverlay(options = {}) {
  const existing = document.getElementById('toolsGroupOverlay');
  if (existing) {
    existing.remove();
    window._clearDashboardOverlayState?.({ skipUrl: !!options.skipUrl });
    return;
  }
  window._setDashboardOverlayState?.('tools', { skipUrl: !!options.skipUrl });
  const tabs = [
    {
      id: 'api', label: 'API Explorer', icon: 'bi-code-slash',
      onClick(body, setTabActive) {
        setTabActive('api');
        body.innerHTML = '';
        body.style.overflowY = 'auto';
        body.style.padding = '16px';
        buildApiExplorer(body);
      }
    },
    {
      id: 'scheduled', label: 'Scheduled', icon: 'bi-clock-history',
      async onClick(body, setTabActive) {
        setTabActive('scheduled');
        body.innerHTML = '';
        body.style.overflowY = 'auto';
        body.style.padding = '0';
        // Toolbar
        const toolbar = document.createElement('div');
        toolbar.style.cssText = 'display:flex;align-items:center;justify-content:flex-end;padding:10px 16px;border-bottom:1px solid var(--bg-3);flex-shrink:0;';
        const newBtn = document.createElement('button');
        newBtn.type = 'button';
        newBtn.textContent = '+ New';
        newBtn.className = 'btn-primary-sm';
        toolbar.appendChild(newBtn);
        const listDiv = document.createElement('div');
        listDiv.style.cssText = 'flex:1;overflow-y:auto;padding:16px;font-size:13px;';
        body.appendChild(toolbar);
        body.appendChild(listDiv);

        async function loadScheduled() {
          listDiv.innerHTML = '<div style="color:var(--text-2);">Loading...</div>';
          try {
            const sid = state.activeSessionId || '';
            const r = await apiFetch('/api/messages/scheduled' + (sid ? '?sessionId=' + sid : ''));
            const rows = (await r.json()).data || [];
            listDiv.innerHTML = '';
            if (!rows.length) { listDiv.innerHTML = '<div style="color:var(--text-2);text-align:center;padding:20px;">No scheduled messages.</div>'; return; }
            rows.forEach(row => {
              const div = document.createElement('div');
              div.style.cssText = 'display:flex;align-items:start;gap:12px;padding:10px 0;border-bottom:1px solid var(--bg-3);';
              const sessionId = row.sessionId || row.session_id || '';
              const chatId = row.chatId || row.chat_id || '';
              const sessionLabel = _sessionPhoneFirstLabel(sessionId) || sessionId;
              const sendAt = row.sendAt || row.send_at || 0;
              const replyTo = row.replyTo || row.reply_to || '';
              const statusColor = row.status === 'sent' ? '#00a884' : row.status === 'failed' ? '#ef4444' : '#8696a0';
              div.innerHTML = `<div style="flex:1;min-width:0;"><div style="font-size:12px;color:var(--text-2);margin-bottom:2px;">${escapeHtml(sessionLabel)} -> ${escapeHtml(chatId)}</div><div style="color:var(--text-1);margin-bottom:4px;white-space:pre-wrap;word-break:break-word;">${escapeHtml(row.message || '')}</div><div style="font-size:11px;"><span style="color:${statusColor};">${escapeHtml(row.status || 'pending')}</span>${replyTo ? ' · Reply' : ''} · Send at: ${escapeHtml(sendAt ? new Date(sendAt).toLocaleString() : '')}</div></div>`;
              if (['pending', 'failed'].includes(row.status)) {
                const sendNow = document.createElement('button');
                sendNow.type = 'button';
                sendNow.style.cssText = 'background:none;border:1px solid #00a884;color:#00a884;border-radius:6px;padding:4px 10px;font-size:11px;cursor:pointer;flex-shrink:0;';
                sendNow.textContent = 'Send now';
                sendNow.onclick = async () => {
                  await sendScheduledMessageNowFromUi(row.id);
                  loadScheduled();
                };
                div.appendChild(sendNow);
                const del = document.createElement('button');
                del.type = 'button';
                del.style.cssText = 'background:none;border:1px solid #ef4444;color:#ef4444;border-radius:6px;padding:4px 10px;font-size:11px;cursor:pointer;flex-shrink:0;';
                del.textContent = 'Delete';
                del.onclick = async () => {
                  await apiFetch('/api/messages/scheduled/' + row.id, { method: 'DELETE' });
                  if (typeof removeScheduledMessageFromTimeline === 'function') removeScheduledMessageFromTimeline(row.id);
                  loadScheduled();
                };
                div.appendChild(del);
              }
              listDiv.appendChild(div);
            });
          } catch (err) { const ed=document.createElement('div');ed.style.color='#ef4444';ed.textContent='Error: '+err.message;listDiv.innerHTML='';listDiv.appendChild(ed); }
        }

        newBtn.onclick = async () => {
          const features = typeof getUserFeatureFlags === 'function' ? getUserFeatureFlags(state.user) : { ui: true };
          if (!features.ui && (!Array.isArray(state.sessions) || !state.sessions.length)) {
            await refreshApiOnlySessions().catch(() => []);
          }
          const uiDisabled = features.ui === false;
          if (!state.activeSessionId && !uiDisabled) { showToast('Connect a session first'); return; }
          const sessionFields = uiDisabled ? [{
            name: 'sessionId',
            label: 'Session',
            type: 'text',
            placeholder: 'Session or phone',
            value: state.activeSessionId || state.sessions?.[0]?.sessionId || '',
          }] : [];
          openSimpleFormOverlay({
            title: 'Schedule message',
            submitLabel: 'Schedule',
            fields: [
              ...sessionFields,
              { name: 'phone', label: 'Phone number (e.g. 628123456789) or leave blank to use current chat', type: 'text', placeholder: state.activeChatId && typeof _extractIdentityPhone === 'function' ? _extractIdentityPhone(state.activeChatId) : (state.activeChatId ? state.activeChatId.replace(/@.*/, '') : '628123456789') },
              { name: 'message', label: 'Message', type: 'textarea', placeholder: 'Type your message...' },
              { name: 'sendAt', label: 'Send at (local time)', type: 'datetime-local', placeholder: '' },
            ],
            onSubmit: async (values, ol) => {
              if (!values.message || !values.sendAt) { showToast('Message and send time required'); return; }
              const sessionId = values.sessionId || state.activeSessionId;
              if (!sessionId) { showToast('Session is required'); return; }
              let chatId = values.phone ? values.phone.replace(/[^0-9]/g, '') + '@s.whatsapp.net' : state.activeChatId;
              if (!chatId) { showToast('Enter a phone number or open a chat'); return; }
              const r = await apiFetch('/api/messages/schedule', { method: 'POST', body: JSON.stringify({ sessionId, chatId, message: values.message, sendAt: new Date(values.sendAt).getTime(), replyTo: state.replyToMessage ? state.replyToMessage.id : undefined }) });
              const d = await r.json();
              if (d.success) {
                ol.remove();
                showToast('Scheduled!');
                loadScheduled();
                if (typeof upsertScheduledMessageInTimeline === 'function') {
                  upsertScheduledMessageInTimeline({
                    ...(d.data || {}),
                    sessionId,
                    chatId,
                    message: values.message,
                    sendAt: new Date(values.sendAt).getTime(),
                    replyTo: state.replyToMessage ? state.replyToMessage.id : undefined,
                    status: 'pending',
                  });
                }
              }
              else showToast('Failed: ' + (d.message || 'Error'));
            },
          });
        };

        loadScheduled();
      }
    },
    {
      id: 'broadcast', label: 'Broadcast', icon: 'bi-megaphone',
      onClick(body, setTabActive) {
        setTabActive('broadcast');
        body.innerHTML = '';
        _renderBroadcastPanel(body);
      }
    },
  ];

  const features = typeof getUserFeatureFlags === 'function' ? getUserFeatureFlags(state.user) : { api: true, automation: true };
  const visibleTabs = tabs.filter(tab => tab.id !== 'automation' && (features.api || tab.id !== 'api'));
  const result = _makeRailPanel('toolsGroupOverlay', 'Tools', visibleTabs, 960);
  if (!result) return;
  const origRemove = result.wrap.remove.bind(result.wrap);
  result.wrap.remove = () => {
    window._clearDashboardOverlayState?.();
    return origRemove();
  };
  // Auto-open first tab
  const initialTab = visibleTabs.find((tab) => tab.id === options.tab) || visibleTabs[0];
  initialTab.onClick(result.body, result.setTabActive);
}


function openChatByJid(jid) {
  if (typeof _navigateToChat === 'function') { _navigateToChat(jid); return; }
  const chat = state.chats.find(c => c.id === jid);
  if (!chat) return;
  if (typeof setActiveChatId === 'function') setActiveChatId(jid, chat);
  else state.activeChatId = jid;
  if (typeof renderChats === 'function') renderChats();
  if (typeof updateChatHeader === 'function') updateChatHeader(chat);
  if (typeof loadMessages === 'function') loadMessages();
  if (typeof loadChatInfo === 'function') loadChatInfo();
  if (typeof markChatRead === 'function') markChatRead();
  if (typeof mobileShowChat === 'function') mobileShowChat();
}


function closeAllMenus() {
  ['msgCtxMenu', 'chatContextMenu', 'reactionPickerEl'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.remove();
  });
}


function showMessageContextMenu(msg, x, y) {
  closeAllMenus();
  if (typeof isViewOnlyMagicLink === 'function' && isViewOnlyMagicLink()) return;
  const menu = document.createElement('div');
  menu.className = 'msg-ctx-menu';
  menu.id = 'msgCtxMenu';

  const starred = isMessageStarred(msg);
  const textContent = msg.text || (typeof msg.content === 'string' ? msg.content : '') || msg.caption || null;
  const canEditMessage = msg.fromMe && ['text', 'poll', 'event'].includes(String(msg.type || ''));
  const scheduledId = msg?.isScheduled ? String(msg.scheduledId || '').trim() : '';
  const scheduledCanAct = ['pending', 'failed'].includes(String(msg?.scheduleStatus || 'pending'));

  const items = scheduledId ? [
    ...(scheduledCanAct ? [{ icon: 'bi-send', label: 'Send now', action: () => sendScheduledMessageNowFromUi(scheduledId) }] : []),
    ...(scheduledCanAct ? [{ icon: 'bi-pencil', label: 'Edit', action: () => openEditScheduledMessageOverlay(msg) }] : []),
    ...(textContent ? [{ icon: 'bi-clipboard', label: 'Copy', action: () => {
      navigator.clipboard?.writeText(textContent).catch(() => {});
      showToast('Copied');
    }}] : []),
    { icon: 'bi-clock-history', label: 'Scheduled messages', action: () => {
      if (typeof openScheduledOverlay === 'function') openScheduledOverlay();
    }},
    { icon: 'bi-trash', label: 'Delete', danger: true, action: async () => {
      try {
        const response = await apiFetch('/api/messages/scheduled/' + encodeURIComponent(scheduledId), { method: 'DELETE' });
        const data = await response.json().catch(() => ({}));
        if (!data?.success) {
          showToast(data?.message || 'Failed to delete scheduled message');
          return;
        }
        if (typeof removeScheduledMessageFromTimeline === 'function') removeScheduledMessageFromTimeline(scheduledId);
        showToast('Deleted');
      } catch {
        showToast('Failed to delete scheduled message');
      }
    }},
  ] : [
    { icon: 'bi-reply', label: 'Reply', action: () => {
      state.replyToMessage = {
        id: msg.id,
        text: textContent || '',
        caption: msg.caption || '',
        fromMe: msg.fromMe,
        senderName: msg.senderName || null,
        type: msg.type,
        thumbnail: msg.thumbnail || null,
        mediaUrl: msg.mediaUrl || null,
        filename: msg.filename || null,
        content: msg.content || null,
      };
      updateReplyPreview();
      const inp = document.getElementById('messageInput');
      if (inp) inp.focus();
    }},
    ...(canEditMessage ? [{ icon: 'bi-pencil', label: 'Edit', action: () => openEditMessageOverlay(msg) }] : []),
    { icon: 'bi-forward', label: 'Forward', action: () => openForwardOverlay(msg) },
    { icon: 'bi-check2-square', label: 'Select', action: () => enterMultiSelectMode(msg.id) },
    ...(textContent ? [{ icon: 'bi-clipboard', label: 'Copy', action: () => {
      navigator.clipboard?.writeText(textContent).catch(() => {});
      showToast('Copied');
    }}] : []),
    { icon: starred ? 'bi-star-fill' : 'bi-star', label: starred ? 'Unstar' : 'Star message', action: () => {
      toggleStarMessage(msg);
      showToast(isMessageStarred(msg) ? 'Starred' : 'Unstarred');
    }},
    ...(msg.fromMe ? [{ icon: 'bi-info-circle', label: 'Message info', action: () => openMessageInfoOverlay(msg) }] : []),
    { icon: 'bi-trash', label: 'Delete', danger: true, action: () => deleteMessageAction(msg) },
  ];

  for (const item of items) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'msg-ctx-item' + (item.danger ? ' danger' : '');
    btn.innerHTML = `<i class="bi ${item.icon}"></i><span>${item.label}</span>`;
    btn.onclick = () => {
      closeAllMenus();
      item.action();
    };
    menu.appendChild(btn);
  }

  // Position menu, keeping it within viewport
  document.body.appendChild(menu);
  const rect = menu.getBoundingClientRect();
  const vw = window.innerWidth, vh = window.innerHeight;
  let left = x, top = y;
  if (left + rect.width > vw) left = vw - rect.width - 8;
  if (top + rect.height > vh) top = y - rect.height;
  if (top < 0) top = 8;
  menu.style.left = left + 'px';
  menu.style.top = top + 'px';

  const close = (e) => {
    if (!menu.contains(e.target)) {
      menu.remove();
      document.removeEventListener('mousedown', close);
    }
  };
  setTimeout(() => document.addEventListener('mousedown', close), 0);
}

async function sendScheduledMessageNowFromUi(scheduledId) {
  const id = String(scheduledId || '').trim();
  if (!id) return;
  try {
    const response = await apiFetch('/api/messages/scheduled/' + encodeURIComponent(id) + '/send-now', { method: 'POST' });
    const data = await response.json().catch(() => ({}));
    if (!data?.success) {
      showToast(data?.message || 'Failed to send scheduled message');
      return;
    }
    if (typeof removeScheduledMessageFromTimeline === 'function') removeScheduledMessageFromTimeline(id);
    if (typeof appendSyncedOlderMessages === 'function') {
      appendSyncedOlderMessages({ limit: 80 }).catch(() => {});
    }
    showToast('Sent now');
  } catch {
    showToast('Failed to send scheduled message');
  }
}

function openEditScheduledMessageOverlay(msg) {
  const scheduledId = String(msg?.scheduledId || '').trim();
  if (!scheduledId) return;
  openSimpleFormOverlay({
    title: 'Edit scheduled message',
    submitLabel: 'Save',
    fields: [
      { name: 'message', label: 'Message', type: 'textarea', value: msg.text || msg.content || '' },
      { name: 'sendAt', label: 'Send at (local time)', type: 'datetime-local', value: _toDatetimeLocalValue(msg.scheduledSendAt || msg.timestamp) },
    ],
    onSubmit: async (values, overlay) => {
      const message = String(values.message || '').trim();
      const sendAt = new Date(values.sendAt).getTime();
      if (!message) {
        showToast('Message required');
        return;
      }
      if (!Number.isFinite(sendAt) || sendAt <= Date.now()) {
        showToast('Choose a future send time');
        return;
      }
      const response = await apiFetch('/api/messages/scheduled/' + encodeURIComponent(scheduledId), {
        method: 'PATCH',
        body: JSON.stringify({
          message,
          sendAt,
          mentionedJids: Array.isArray(msg.mentions) ? msg.mentions : undefined,
        }),
      });
      const data = await response.json().catch(() => ({}));
      if (!data?.success) {
        showToast(data?.message || 'Failed to update scheduled message');
        return;
      }
      if (typeof upsertScheduledMessageInTimeline === 'function') upsertScheduledMessageInTimeline(data.data);
      overlay.remove();
      showToast('Scheduled message updated');
    },
  });
}

function _overlayInputStyle() {
  return 'width:100%;background:var(--bg-3);border:1px solid var(--bg-4);border-radius:var(--radius-sm);padding:9px 11px;color:var(--text-1);font-size:13px;outline:none;box-sizing:border-box;font-family:inherit;';
}

function _messageContentObject(msg) {
  return msg?.content && typeof msg.content === 'object' ? msg.content : {};
}

function _pollEditLabels(msg) {
  const content = _messageContentObject(msg);
  const labels = [];
  const add = (value) => {
    const label = typeof _pollOptionLabel === 'function'
      ? _pollOptionLabel(value)
      : String(value?.option || value?.optionName || value?.name || value || '').trim();
    if (label && !labels.includes(label)) labels.push(label);
  };
  (Array.isArray(content.options) ? content.options : []).forEach(add);
  (Array.isArray(content.values) ? content.values : []).forEach(add);
  (Array.isArray(content.results) ? content.results : []).forEach(add);
  if (labels.length < 2) labels.push('', '');
  return labels.slice(0, 12);
}

function _toDatetimeLocalValue(value) {
  if (!value) return '';
  const date = value instanceof Date
    ? value
    : new Date(Number(value) > 0 ? (Number(value) > 1e12 ? Number(value) : Number(value) * 1000) : value);
  if (Number.isNaN(date.getTime())) return '';
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

function _eventEditCallType(eventData) {
  const link = String(eventData?.joinLink || '');
  if (/\/voice\//i.test(link)) return 'audio';
  if (/\/video\//i.test(link)) return 'video';
  return eventData?.isScheduleCall ? 'video' : '';
}

function _openEditPollOverlay(msg) {
  const poll = _messageContentObject(msg);
  const existing = document.getElementById('editMsgOverlay');
  if (existing) existing.remove();
  const { body, close } = _mkOverlay({ id: 'editMsgOverlay', title: 'Edit poll', icon: 'bi-bar-chart-fill', noBackdropClose: true });
  const question = document.createElement('input');
  question.value = poll.question || poll.name || msg.text || '';
  question.placeholder = 'Question';
  question.style.cssText = _overlayInputStyle();
  const optionsWrap = document.createElement('div');
  optionsWrap.style.cssText = 'display:flex;flex-direction:column;gap:7px;margin-top:10px;';
  const addOption = (value = '') => {
    const row = document.createElement('div');
    row.style.cssText = 'display:flex;align-items:center;gap:7px;';
    const input = document.createElement('input');
    input.value = value;
    input.placeholder = `Option ${optionsWrap.children.length + 1}`;
    input.style.cssText = _overlayInputStyle();
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'btn btn-secondary';
    remove.style.cssText = 'width:34px;height:34px;padding:0;flex-shrink:0;';
    remove.innerHTML = '<i class="bi bi-x"></i>';
    remove.onclick = () => { if (optionsWrap.children.length > 2) row.remove(); };
    row.appendChild(input);
    row.appendChild(remove);
    optionsWrap.appendChild(row);
  };
  _pollEditLabels(msg).forEach(addOption);
  const addBtn = document.createElement('button');
  addBtn.type = 'button';
  addBtn.className = 'btn btn-secondary';
  addBtn.style.cssText = 'margin-top:8px;width:100%;';
  addBtn.innerHTML = '<i class="bi bi-plus-lg"></i><span>Add option</span>';
  addBtn.onclick = () => { if (optionsWrap.children.length < 12) addOption(); };
  const multiLabel = document.createElement('label');
  multiLabel.style.cssText = 'display:flex;align-items:center;gap:8px;margin-top:10px;color:var(--text-2);font-size:12px;cursor:pointer;';
  const multi = document.createElement('input');
  multi.type = 'checkbox';
  multi.style.accentColor = '#00a884';
  const currentSelectable = Number(poll.selectableOptionsCount ?? poll.selectableCount ?? 1) || 1;
  multi.checked = currentSelectable > 1;
  multiLabel.appendChild(multi);
  multiLabel.appendChild(document.createTextNode('Allow multiple answers'));
  const errEl = document.createElement('div');
  errEl.style.cssText = 'color:var(--danger);font-size:12px;margin-top:8px;display:none;';
  const footer = document.createElement('div');
  footer.style.cssText = 'display:flex;gap:8px;justify-content:flex-end;margin-top:14px;';
  const cancelBtn = document.createElement('button');
  cancelBtn.type = 'button';
  cancelBtn.className = 'btn btn-secondary';
  cancelBtn.textContent = 'Cancel';
  cancelBtn.onclick = close;
  const saveBtn = document.createElement('button');
  saveBtn.type = 'button';
  saveBtn.className = 'btn btn-primary';
  saveBtn.textContent = 'Save';
  saveBtn.onclick = async () => {
    const nextQuestion = question.value.trim();
    const options = [...optionsWrap.querySelectorAll('input[type="text"], input:not([type])')]
      .map((input) => input.value.trim())
      .filter(Boolean);
    const selectableCount = multi.checked ? options.length : 1;
    if (!nextQuestion || options.length < 2) {
      errEl.textContent = 'Question and at least 2 options are required';
      errEl.style.display = '';
      return;
    }
    saveBtn.disabled = true;
    saveBtn.textContent = 'Saving...';
    try {
      const res = await apiFetch('/api/messages/edit', {
        method: 'POST',
        body: JSON.stringify({
          sessionId: state.activeSessionId,
          chatId: msg.chatId || state.activeChatId,
          messageId: msg.id,
          editType: 'poll',
          question: nextQuestion,
          options,
          selectableCount,
        }),
      });
      const data = await res.json();
      if (!data.success) throw new Error(data.message || 'Failed to edit poll');
      state.messages = state.messages.map((message) => (
        String(message.id) === String(msg.id)
          ? { ...message, text: nextQuestion, content: { ..._messageContentObject(message), question: nextQuestion, options, selectableOptionsCount: selectableCount }, isEdited: true }
          : message
      ));
      renderMessages();
      close();
      showToast('Poll edited');
      setTimeout(loadMessages, 1200);
    } catch (err) {
      errEl.textContent = err.message || 'Failed to edit poll';
      errEl.style.display = '';
      saveBtn.disabled = false;
      saveBtn.textContent = 'Save';
    }
  };
  footer.appendChild(cancelBtn);
  footer.appendChild(saveBtn);
  body.appendChild(question);
  body.appendChild(optionsWrap);
  body.appendChild(addBtn);
  body.appendChild(multiLabel);
  body.appendChild(errEl);
  body.appendChild(footer);
  setTimeout(() => question.focus(), 50);
}

function _openEditEventOverlay(msg) {
  const eventData = _messageContentObject(msg);
  const existing = document.getElementById('editMsgOverlay');
  if (existing) existing.remove();
  const { body, close } = _mkOverlay({ id: 'editMsgOverlay', title: 'Edit event', icon: 'bi-calendar-event', noBackdropClose: true });
  const location = eventData.location && typeof eventData.location === 'object' ? eventData.location : {};
  body.innerHTML = `
    <div style="display:flex;flex-direction:column;gap:10px;">
      <input id="editEvtTitle" type="text" placeholder="Title" style="${_overlayInputStyle()}">
      <div style="display:flex;gap:8px;">
        <input id="editEvtStart" type="datetime-local" style="${_overlayInputStyle()}">
        <input id="editEvtEnd" type="datetime-local" style="${_overlayInputStyle()}">
      </div>
      <input id="editEvtLocation" type="text" placeholder="Location" style="${_overlayInputStyle()}">
      <select id="editEvtCall" style="${_overlayInputStyle()}">
        <option value="">No call</option>
        <option value="audio">WhatsApp voice call</option>
        <option value="video">WhatsApp video call</option>
      </select>
      <textarea id="editEvtDesc" rows="3" placeholder="Description" style="${_overlayInputStyle()}resize:vertical;"></textarea>
      <div id="editEvtErr" style="color:var(--danger);font-size:12px;display:none;"></div>
      <div style="display:flex;gap:8px;justify-content:flex-end;">
        <button id="editEvtCancel" type="button" class="btn btn-secondary">Cancel</button>
        <button id="editEvtSave" type="button" class="btn btn-primary">Save</button>
      </div>
    </div>
  `;
  const titleInput = body.querySelector('#editEvtTitle');
  const startInput = body.querySelector('#editEvtStart');
  const endInput = body.querySelector('#editEvtEnd');
  const locationInput = body.querySelector('#editEvtLocation');
  const callInput = body.querySelector('#editEvtCall');
  const descInput = body.querySelector('#editEvtDesc');
  const errEl = body.querySelector('#editEvtErr');
  const saveBtn = body.querySelector('#editEvtSave');
  titleInput.value = eventData.name || msg.text || '';
  startInput.value = _toDatetimeLocalValue(eventData.startTime);
  endInput.value = _toDatetimeLocalValue(eventData.endTime);
  locationInput.value = location.name || location.address || '';
  callInput.value = _eventEditCallType(eventData);
  descInput.value = eventData.description || '';
  body.querySelector('#editEvtCancel').onclick = close;
  saveBtn.onclick = async () => {
    const title = titleInput.value.trim();
    const startDate = startInput.value;
    const endDate = endInput.value;
    const locationName = locationInput.value.trim();
    if (!title || !startDate) {
      errEl.textContent = 'Title and start date/time are required';
      errEl.style.display = '';
      return;
    }
    saveBtn.disabled = true;
    saveBtn.textContent = 'Saving...';
    const bodyPayload = {
      sessionId: state.activeSessionId,
      chatId: msg.chatId || state.activeChatId,
      messageId: msg.id,
      editType: 'event',
      title,
      startDate,
      endDate: endDate || undefined,
      description: descInput.value.trim() || undefined,
      callType: callInput.value || undefined,
    };
    if (locationName) {
      bodyPayload.locationName = locationName;
      bodyPayload.latitude = Number.isFinite(Number(location.degreesLatitude)) ? Number(location.degreesLatitude) : 0;
      bodyPayload.longitude = Number.isFinite(Number(location.degreesLongitude)) ? Number(location.degreesLongitude) : 0;
    }
    try {
      const res = await apiFetch('/api/messages/edit', {
        method: 'POST',
        body: JSON.stringify(bodyPayload),
      });
      const data = await res.json();
      if (!data.success) throw new Error(data.message || 'Failed to edit event');
      state.messages = state.messages.map((message) => (
        String(message.id) === String(msg.id)
          ? {
            ...message,
            text: title,
            content: {
              ..._messageContentObject(message),
              name: title,
              description: bodyPayload.description || null,
              startTime: new Date(startDate).getTime(),
              endTime: endDate ? new Date(endDate).getTime() : null,
              location: locationName ? { ...location, name: locationName } : null,
              isScheduleCall: !!bodyPayload.callType,
            },
            isEdited: true,
          }
          : message
      ));
      renderMessages();
      close();
      showToast('Event edited');
      setTimeout(loadMessages, 1200);
    } catch (err) {
      errEl.textContent = err.message || 'Failed to edit event';
      errEl.style.display = '';
      saveBtn.disabled = false;
      saveBtn.textContent = 'Save';
    }
  };
  setTimeout(() => titleInput.focus(), 50);
}

function openEditMessageOverlay(msg) {
  if (msg?.type === 'poll') {
    _openEditPollOverlay(msg);
    return;
  }
  if (msg?.type === 'event') {
    _openEditEventOverlay(msg);
    return;
  }
  const existing = document.getElementById('editMsgOverlay');
  if (existing) existing.remove();
  const { overlay, body, close } = _mkOverlay({ id: 'editMsgOverlay', title: 'Edit message', icon: 'bi-pencil', noBackdropClose: true });
  // For media messages (image/video/doc) the editable content is in msg.caption; fall back to msg.text
  const _editableText = msg.text || msg.caption || '';
  const ta = document.createElement('textarea');
  ta.value = _editableText;
  ta.rows = 4;
  ta.style.cssText = 'width:100%;background:var(--bg-3);border:1px solid var(--bg-4);border-radius:var(--radius-sm);padding:10px 12px;color:var(--text-1);font-size:13px;outline:none;resize:vertical;box-sizing:border-box;font-family:inherit;';
  const errEl = document.createElement('div');
  errEl.style.cssText = 'color:var(--danger);font-size:12px;margin-top:6px;display:none;';
  const footer = document.createElement('div');
  footer.style.cssText = 'display:flex;gap:8px;justify-content:flex-end;margin-top:12px;';
  const cancelBtn = document.createElement('button');
  cancelBtn.type = 'button';
  cancelBtn.className = 'btn btn-secondary';
  cancelBtn.textContent = 'Cancel';
  cancelBtn.onclick = close;
  const saveBtn = document.createElement('button');
  saveBtn.type = 'button';
  saveBtn.className = 'btn btn-primary';
  saveBtn.textContent = 'Save';
  saveBtn.onclick = async () => {
    const newText = ta.value.trim();
    if (!newText) { errEl.textContent = 'Message cannot be empty'; errEl.style.display = ''; return; }
    if (newText === _editableText.trim()) { close(); return; }
    saveBtn.disabled = true; saveBtn.textContent = 'Saving...';
    try {
      const res = await apiFetch('/api/messages/edit', {
        method: 'POST',
        body: JSON.stringify({ sessionId: state.activeSessionId, chatId: msg.chatId || state.activeChatId, messageId: msg.id, newText }),
      });
      const d = await res.json();
      if (d.success) {
        state.messages = state.messages.map((message) => (
          String(message.id) === String(msg.id)
            ? { ...message, text: newText, content: newText, caption: newText, isEdited: true }
            : message
        ));
        renderMessages();
        close();
        showToast('Message edited');
        setTimeout(loadMessages, 1200);
      }
      else { errEl.textContent = d.message || 'Failed to edit'; errEl.style.display = ''; saveBtn.disabled = false; saveBtn.textContent = 'Save'; }
    } catch { errEl.textContent = 'Network error'; errEl.style.display = ''; saveBtn.disabled = false; saveBtn.textContent = 'Save'; }
  };
  footer.appendChild(cancelBtn);
  footer.appendChild(saveBtn);
  body.appendChild(ta);
  body.appendChild(errEl);
  body.appendChild(footer);
  setTimeout(() => ta.focus(), 50);
}

async function openMessageInfoOverlay(msg) {
  const backdrop = document.createElement('div');
  backdrop.style.cssText = 'position:fixed;inset:0;z-index:9500;background:rgba(0,0,0,0.6);display:flex;align-items:center;justify-content:center;';
  const card = document.createElement('div');
  card.style.cssText = 'background:var(--bg-2);border-radius:12px;width:960px;max-width:98vw;max-height:88vh;display:flex;flex-direction:column;overflow:hidden;';
  card.innerHTML =
    `<div style="display:flex;align-items:center;justify-content:space-between;padding:16px 20px 12px;border-bottom:1px solid #3b4a54;">` +
    `<span style="font-weight:600;font-size:15px;color:var(--text-1);">Message info</span>` +
    `<button type="button" id="miClose" style="background:none;border:none;color:var(--text-2);font-size:20px;cursor:pointer;line-height:1;">&times;</button>` +
    `</div>` +
    `<div id="miBody" style="padding:16px 20px;overflow-y:auto;flex:1;font-size:13px;color:var(--text-2);">Loading...</div>`;
  backdrop.appendChild(card);
  document.body.appendChild(backdrop);
  backdrop.onclick = e => { if (e.target === backdrop) backdrop.remove(); };
  card.querySelector('#miClose').onclick = () => backdrop.remove();

  const body = card.querySelector('#miBody');
  try {
    const r = await apiFetch('/api/chats/messages/info', {
      method: 'POST',
      body: JSON.stringify({ sessionId: state.activeSessionId, chatId: state.activeChatId, messageId: msg.id }),
    });
    const d = await r.json();
    body.innerHTML = '';
    if (!d.success) { body.textContent = d.message || 'Failed'; return; }
    const { timestamp, status, receipts } = d.data;
    const fmt = ts => ts ? new Date(ts * 1000).toLocaleString() : '-';
    // Sent time
    const sentRow = document.createElement('div');
    sentRow.style.cssText = 'display:flex;justify-content:space-between;padding:8px 0;border-bottom:1px solid #3b4a54;color:var(--text-1);';
    sentRow.innerHTML = `<span style="color:var(--text-2);"><i class="bi bi-check2" style="margin-right:6px;"></i>Sent</span><span>${fmt(timestamp)}</span>`;
    body.appendChild(sentRow);
    if (!receipts || receipts.length === 0) {
      body.innerHTML += '<div style="padding:16px 0;text-align:center;color:var(--text-2);">No delivery receipts yet.</div>';
    } else {
      const activeChat = state.chats?.find(c => c.id === state.activeChatId) || null;
      const isGroup = !!activeChat?.isGroup;

      const totalMembers = activeChat?.participantCount || activeChat?.participants?.length || receipts.length || 0;
      const readCount = receipts.filter(rc => rc.readAt).length;

      const buildReceiptRows = (intoEl) => {
        receipts.forEach(rc => {
          const name = rc.phone || rc.jid || '?';
          if (rc.readAt) {
            const row = document.createElement('div');
            row.style.cssText = 'display:flex;justify-content:space-between;align-items:center;padding:8px 0;border-bottom:1px solid var(--bg-3);';
            row.innerHTML = `<span style="display:flex;align-items:center;gap:8px;"><i class="bi bi-check2-all" style="color:#53bdeb;font-size:16px;"></i><span style="color:var(--text-1);">${name}</span></span><span>${fmt(rc.readAt)}</span>`;
            intoEl.appendChild(row);
          } else if (rc.deliveredAt) {
            const row = document.createElement('div');
            row.style.cssText = 'display:flex;justify-content:space-between;align-items:center;padding:8px 0;border-bottom:1px solid var(--bg-3);';
            row.innerHTML = `<span style="display:flex;align-items:center;gap:8px;"><i class="bi bi-check2-all" style="font-size:16px;"></i><span style="color:var(--text-1);">${name}</span></span><span>${fmt(rc.deliveredAt)}</span>`;
            intoEl.appendChild(row);
          }
        });
      };

      if (isGroup) {
        // WhatsApp-like summary: "Seen by X of Y" with tap-to-expand list.
        let expanded = false;
        const receiptsWrap = document.createElement('div');
        receiptsWrap.style.display = 'none';

        const summaryBtn = document.createElement('button');
        summaryBtn.type = 'button';
        summaryBtn.style.cssText = 'width:100%;text-align:left;background:transparent;border:none;color:var(--text-2);padding:0;margin:12px 0 8px;cursor:pointer;font-size:13px;';
        summaryBtn.onclick = () => {
          expanded = !expanded;
          receiptsWrap.style.display = expanded ? '' : 'none';
          summaryBtn.textContent = expanded
            ? `Hide seen-by list`
            : `Seen by ${readCount} of ${totalMembers}`;
        };
        summaryBtn.textContent = `Seen by ${readCount} of ${totalMembers}`;

        buildReceiptRows(receiptsWrap);
        body.appendChild(summaryBtn);
        body.appendChild(receiptsWrap);
      } else {
        buildReceiptRows(body);
      }
    }
  } catch (e) { body.textContent = 'Error: ' + e.message; }
}


function getAckIcon(ack, timestamp) {
  if (ack === 4 || ack === 5) return '<i class="bi bi-check2-all" style="color:#53bdeb"></i>'; // Read / Played
  if (ack === 3) return '<i class="bi bi-check2-all" style="color:var(--text-2)"></i>';               // Delivered
  if (ack === 2) return '<i class="bi bi-check2" style="color:var(--text-2)"></i>';                    // Server ACK
  if (ack === 1 || ack === 0) return '<i class="bi bi-check2" style="opacity:0.5"></i>';         // Pending / Error
  // null/undefined ack â€” if message is >30s old it was at minimum server-acked; show single check
  if (timestamp && (Date.now() - timestamp) > 30000) {
    return '<i class="bi bi-check2" style="color:var(--text-2)"></i>';
  }
  return '<i class="bi bi-clock" style="font-size:10px;opacity:0.6"></i>';                       // Sending (very recent)
}


function openLibraryOverlay() {}


function showToast(msg, duration = 2500, type = '') {
  let toast = document.getElementById('appToast');
  if (!toast) {
    toast = document.createElement('div');
    toast.id = 'appToast';
    toast.className = 'toast-message';
    document.body.appendChild(toast);
  }
  toast.textContent = msg;
  toast.classList.toggle('toast-error', type === 'error');
  toast.classList.add('visible');
  clearTimeout(toast._timer);
  toast._timer = setTimeout(() => { toast.classList.remove('visible'); toast.classList.remove('toast-error'); }, duration);
}


// =============================================================
// Scheduled messages overlay (P3-SCHED)
// =============================================================


async function openScheduledOverlay() {
  const existing = document.getElementById('scheduledOverlay');
  if (existing) { existing.remove(); return; }
  const backdrop = document.createElement('div');
  backdrop.id = 'scheduledOverlay';
  backdrop.className = 'overlay-backdrop';
  const card = document.createElement('div');
  card.className = 'overlay-card-lg';
  card.innerHTML =
    '<div style="display:flex;align-items:center;justify-content:space-between;padding:16px 20px;border-bottom:1px solid #3b4a54;">' +
    '<span style="font-weight:600;font-size:15px;color:var(--text-1);"><i class="bi bi-clock-history me-2" style="color:#00a884;"></i>Scheduled Messages</span>' +
    '<div style="display:flex;gap:8px;align-items:center;">' +
    '<button id="schedNewBtn" type="button" style="background:#00a884;border:none;color:#fff;border-radius:6px;padding:6px 14px;font-size:12px;cursor:pointer;">+ New</button>' +
    '<button id="scheduledClose" type="button" style="background:none;border:none;color:var(--text-2);font-size:22px;cursor:pointer;">&times;</button></div></div>' +
    '<div id="schedBody" style="padding:16px;overflow-y:auto;flex:1;font-size:13px;"></div>';
  backdrop.appendChild(card);
  document.body.appendChild(backdrop);
  backdrop.onclick = function(e) { if (e.target === backdrop) backdrop.remove(); };
  card.querySelector('#scheduledClose').onclick = function() { backdrop.remove(); };

  var body = card.querySelector('#schedBody');

  async function loadScheduled() {
    body.innerHTML = '<div style="color:var(--text-2);">Loading\u2026</div>';
    try {
      var sid = state.activeSessionId || '';
      var r = await apiFetch('/api/messages/scheduled' + (sid ? '?sessionId=' + sid : ''));
      var d = await r.json();
      var rows = d.data || [];
      body.innerHTML = '';
      if (!rows.length) { body.innerHTML = '<div style="color:var(--text-2);text-align:center;padding:20px;">No scheduled messages.</div>'; return; }
      rows.forEach(function(row) {
        var div = document.createElement('div');
        div.style.cssText = 'display:flex;align-items:start;gap:12px;padding:10px 0;border-bottom:1px solid var(--bg-3);';
        var sessionId = row.sessionId || row.session_id || '';
        var sessionLabel = _sessionPhoneFirstLabel(sessionId) || sessionId;
        var chatId = row.chatId || row.chat_id || '';
        var sendAt = row.sendAt || row.send_at || 0;
        var replyTo = row.replyTo || row.reply_to || '';
        var sendAtStr = sendAt ? new Date(sendAt).toLocaleString() : '';
        var statusColor = row.status === 'sent' ? '#00a884' : row.status === 'failed' ? '#ef4444' : '#8696a0';
        div.innerHTML = '<div style="flex:1;min-width:0;">' +
          '<div style="font-size:12px;color:var(--text-2);margin-bottom:2px;">' + escapeHtml(sessionLabel) + ' \u2192 ' + escapeHtml(chatId) + '</div>' +
          '<div style="color:var(--text-1);margin-bottom:4px;white-space:pre-wrap;word-break:break-word;">' + escapeHtml(row.message || '') + '</div>' +
          '<div style="font-size:11px;"><span style="color:' + statusColor + ';">' + escapeHtml(row.status || 'pending') + '</span>' + (replyTo ? ' \u00b7 Reply' : '') + ' \u00b7 Send at: ' + escapeHtml(sendAtStr) + '</div>' +
          '</div>';
        if (['pending', 'failed'].includes(row.status)) {
          var sendNow = document.createElement('button');
          sendNow.type = 'button';
          sendNow.style.cssText = 'background:none;border:1px solid #00a884;color:#00a884;border-radius:6px;padding:4px 10px;font-size:11px;cursor:pointer;flex-shrink:0;';
          sendNow.textContent = 'Send now';
          sendNow.onclick = async function() {
            await sendScheduledMessageNowFromUi(row.id);
            loadScheduled();
          };
          div.appendChild(sendNow);
          var del = document.createElement('button');
          del.type = 'button';
          del.style.cssText = 'background:none;border:1px solid #ef4444;color:#ef4444;border-radius:6px;padding:4px 10px;font-size:11px;cursor:pointer;flex-shrink:0;';
          del.textContent = 'Delete';
          del.onclick = async function() {
            await apiFetch('/api/messages/scheduled/' + row.id, { method: 'DELETE' });
            if (typeof removeScheduledMessageFromTimeline === 'function') removeScheduledMessageFromTimeline(row.id);
            loadScheduled();
          };
          div.appendChild(del);
        }
        body.appendChild(div);
      });
    } catch (err) { const ed=document.createElement('div');ed.style.color='#ef4444';ed.textContent='Error: '+err.message;body.innerHTML='';body.appendChild(ed); }
  }

  card.querySelector('#schedNewBtn').onclick = function() {
    if (!state.activeSessionId || !state.activeChatId) { showToast('Open a chat first to schedule a message'); return; }
    openSimpleFormOverlay({
      title: 'Schedule message',
      submitLabel: 'Schedule',
      fields: [
        { name: 'message', label: 'Message', type: 'text', placeholder: 'Type your message\u2026' },
        { name: 'sendAt', label: 'Send at (local time)', type: 'datetime-local', placeholder: '' },
      ],
      onSubmit: async function(values, ol) {
        if (!values.message || !values.sendAt) { showToast('Message and send time required'); return; }
        var r = await apiFetch('/api/messages/schedule', {
          method: 'POST',
          body: JSON.stringify({
            sessionId: state.activeSessionId,
            chatId: state.activeChatId,
            message: values.message,
            sendAt: new Date(values.sendAt).getTime(),
            replyTo: state.replyToMessage ? state.replyToMessage.id : undefined,
          }),
        });
        var d = await r.json();
        if (d.success) {
          ol.remove();
          showToast('Scheduled!');
          loadScheduled();
          if (typeof upsertScheduledMessageInTimeline === 'function') {
            upsertScheduledMessageInTimeline({
              ...(d.data || {}),
              sessionId: state.activeSessionId,
              chatId: state.activeChatId,
              message: values.message,
              sendAt: new Date(values.sendAt).getTime(),
              replyTo: state.replyToMessage ? state.replyToMessage.id : undefined,
              status: 'pending',
            });
          }
        }
        else showToast('Failed: ' + (d.message || 'Error'));
      },
    });
  };

  loadScheduled();
}

// Automation now lives on the dedicated /automation page.
function openAutomationOverlay(options = {}) {
  if (typeof userFeatureEnabled === 'function' && !userFeatureEnabled('automation')) {
    showToast('Automation access is disabled for this user');
    return;
  }
  const params = new URLSearchParams();
  const sessionId = state?.activeSessionId || new URLSearchParams(window.location.search).get('session') || '';
  if (sessionId) params.set('session', sessionId);
  const query = params.toString();
  window.location.href = `/automation${query ? `?${query}` : ''}`;
}

function openAdminPanelOverlay(options = {}) {
  const isSuperAdmin = typeof isDashboardSuperAdminRole === 'function'
    ? isDashboardSuperAdminRole(state.user?.role)
    : String(state.user?.role || '').trim().toLowerCase() === 'super_admin';
  if (!isSuperAdmin) {
    showToast('Super admin access required');
    return;
  }
  const existing = document.getElementById('adminPanelOverlay');
  if (existing) { existing.remove(); window._clearDashboardOverlayState?.({ skipUrl: !!options.skipUrl }); return; }
  window._setDashboardOverlayState?.('admin', { skipUrl: !!options.skipUrl });

  const overlay = document.createElement('div');
  overlay.id = 'adminPanelOverlay';
  overlay.className = 'overlay';
  overlay.style.zIndex = 9500;
  const origRemove = overlay.remove.bind(overlay);
  overlay.remove = () => {
    window._clearDashboardOverlayState?.();
    return origRemove();
  };
  const closeOverlay = () => overlay.remove();
  overlay.onclick = (e) => { if (e.target === overlay) closeOverlay(); };

  const card = document.createElement('div');
  card.className = 'overlay-card overlay-card--wide overlay-card--tall';

  // Header
  const hdr = document.createElement('div');
  hdr.className = 'overlay-header';
  hdr.innerHTML = '<span style="font-size:16px;font-weight:700;color:var(--text-1);"><i class="bi bi-shield-lock-fill" style="color:#00a884;margin-right:8px;"></i>Admin Panel</span>';
  const xBtn = document.createElement('button'); xBtn.type = 'button'; xBtn.innerHTML = '&times;';
  xBtn.className = 'overlay-close';
  xBtn.onclick = closeOverlay; hdr.appendChild(xBtn); card.appendChild(hdr);

  // Tab bar
  const tabBar = document.createElement('div');
  tabBar.style.cssText = 'display:flex;border-bottom:1px solid var(--bg-3);flex-shrink:0;background:var(--bg-0);';
  const TABS = [
    { id: 'users', label: 'Users', icon: 'bi-people' },
    { id: 'sessions', label: 'Sessions', icon: 'bi-phone' },
    { id: 'roles', label: 'Roles', icon: 'bi-person-badge' },
    { id: 'system', label: 'System', icon: 'bi-gear' },
    { id: 'about', label: 'About', icon: 'bi-info-circle' },
  ];
  const tabBtns = {};
  TABS.forEach(t => {
    const btn = document.createElement('button'); btn.type = 'button';
    btn.style.cssText = 'padding:10px 16px;background:none;border:none;border-bottom:2px solid transparent;color:var(--text-2);font-size:12px;cursor:pointer;display:flex;align-items:center;gap:5px;';
    btn.innerHTML = `<i class="bi ${t.icon}"></i>${t.label}`;
    tabBtns[t.id] = btn; tabBar.appendChild(btn);
  });
  card.appendChild(tabBar);

  const body = document.createElement('div');
  body.style.cssText = 'flex:1;overflow-y:auto;padding:20px;';
  card.appendChild(body);
  overlay.appendChild(card);
  document.body.appendChild(overlay);

  function switchTab(id) {
    Object.entries(tabBtns).forEach(([tid, b]) => {
      b.style.color = tid === id ? '#00a884' : '#8696a0';
      b.style.borderBottomColor = tid === id ? '#00a884' : 'transparent';
    });
    body.innerHTML = '';
    if (id === 'users') _adminLoadUsers(body);
    else if (id === 'sessions') _adminLoadSessions(body);
    else if (id === 'roles') _adminLoadRoles(body);
    else if (id === 'system') _adminLoadSystemSettings(body);
    else if (id === 'about') _adminLoadAbout(body);
  }
  TABS.forEach(t => { tabBtns[t.id].onclick = () => switchTab(t.id); });
  switchTab('users');
}

async function _adminLoadUsers(bodyEl, filter = 'all') {
  bodyEl.innerHTML = '';
  const toolbar = document.createElement('div');
  toolbar.style.cssText = 'display:flex;gap:8px;margin-bottom:12px;align-items:center;flex-wrap:wrap;';
  const addBtn = document.createElement('button');
  addBtn.type = 'button'; addBtn.style.cssText = 'background:#00a884;border:none;color:#fff;border-radius:6px;padding:7px 14px;font-size:12px;cursor:pointer;';
  addBtn.innerHTML = '<i class="bi bi-person-plus me-1"></i>New User';
  addBtn.onclick = () => _adminCreateUserOverlay(() => _adminLoadUsers(bodyEl));
  const refreshBtn = document.createElement('button');
  refreshBtn.type = 'button'; refreshBtn.style.cssText = 'background:var(--bg-3);border:1px solid var(--bg-4);color:var(--text-1);border-radius:6px;padding:7px 12px;font-size:12px;cursor:pointer;';
  refreshBtn.textContent = 'Refresh'; refreshBtn.onclick = () => _adminLoadUsers(bodyEl, filter);
  toolbar.appendChild(addBtn); toolbar.appendChild(refreshBtn); bodyEl.appendChild(toolbar);

  const loading = document.createElement('div');
  loading.style.cssText = 'color:var(--text-2);font-size:13px;padding:8px 0;';
  loading.textContent = 'Loading...'; bodyEl.appendChild(loading);

  try {
    const res = await apiFetch('/api/users');
    const d = await res.json();
    loading.remove();
    const allUsers = d.success ? (d.data || []) : [];
    const pendingCount = allUsers.filter(u => u.active === 2).length;

    // Filter tabs
    const filterBar = document.createElement('div');
    filterBar.style.cssText = 'display:flex;gap:6px;margin-bottom:12px;';
    function mkFilter(label, value, count) {
      const btn = document.createElement('button'); btn.type = 'button';
      const isActive = filter === value;
      btn.style.cssText = `border-radius:5px;padding:4px 12px;font-size:12px;cursor:pointer;border:1px solid ${isActive ? '#00a884' : 'var(--bg-4)'};background:${isActive ? 'rgba(0,168,132,0.12)' : 'var(--bg-3)'};color:${isActive ? '#00a884' : 'var(--text-2)'};`;
      btn.textContent = count != null ? `${label} (${count})` : label;
      btn.onclick = () => _adminLoadUsers(bodyEl, value);
      return btn;
    }
    filterBar.appendChild(mkFilter('All', 'all', allUsers.length));
    filterBar.appendChild(mkFilter('Pending', 'pending', pendingCount));
    bodyEl.insertBefore(filterBar, bodyEl.firstChild);

    const users = filter === 'pending' ? allUsers.filter(u => u.active === 2) : allUsers;
    if (!users.length) { bodyEl.insertAdjacentHTML('beforeend', `<div style="color:var(--text-2);font-size:13px;">${filter === 'pending' ? 'No pending registrations.' : 'No users found.'}</div>`); return; }

    const table = document.createElement('table');
    table.className = 'data-table';
    table.innerHTML = `<thead><tr style="color:var(--text-2);border-bottom:1px solid var(--bg-3);background:#131c21;">
      <th style="padding:8px;text-align:left;">User</th>
      <th style="padding:8px;text-align:left;">Contact</th>
      <th style="padding:8px;text-align:left;">Role</th>
      <th style="padding:8px;text-align:left;">Plan</th>
      <th style="padding:8px;text-align:left;">Package</th>
      <th style="padding:8px;text-align:left;">Status</th>
      <th style="padding:8px;text-align:left;">Last Login</th>
      <th style="padding:8px;text-align:left;">Actions</th>
    </tr></thead>`;
    const tbody = document.createElement('tbody');
    users.forEach(u => {
      const tr = document.createElement('tr');
      tr.style.cssText = 'border-bottom:1px solid var(--bg-4);';
      tr.onmouseenter = () => { tr.style.background = '#1e2d35'; };
      tr.onmouseleave = () => { tr.style.background = ''; };
      const lastLogin = u.last_login_at ? new Date(u.last_login_at).toLocaleDateString() : '-';
      const statusLabel = u.active === 2 ? 'Pending' : u.active === 1 ? 'Active' : 'Disabled';
      const statusColor = u.active === 2 ? '#fb923c' : u.active === 1 ? '#00a884' : '#8696a0';
      tr.innerHTML = `
        <td style="padding:7px 8px;color:var(--text-1);font-weight:500;">${escapeHtml(_userPrimaryLabel(u))}</td>
        <td style="padding:7px 8px;color:var(--text-2);max-width:180px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(_userSecondaryLabel(u) || '-')}</td>
        <td style="padding:7px 8px;"></td>
        <td style="padding:7px 8px;"></td>
        <td style="padding:7px 8px;"></td>
        <td style="padding:7px 8px;color:${statusColor};">${statusLabel}</td>
        <td style="padding:7px 8px;color:var(--text-2);">${lastLogin}</td>
        <td style="padding:7px 8px;display:flex;gap:5px;flex-wrap:wrap;"></td>`;

      // Role select
      const roleCell = tr.querySelectorAll('td')[2];
      const roleSelect = document.createElement('select');
      roleSelect.style.cssText = 'background:var(--bg-3);border:1px solid var(--bg-4);color:var(--text-1);border-radius:4px;padding:2px 6px;font-size:11px;';
      ['viewer','user','moderator','admin','super_admin'].forEach(r => { const o = document.createElement('option'); o.value = r; o.textContent = r; if (u.role === r) o.selected = true; roleSelect.appendChild(o); });
      roleSelect.onchange = async () => {
        const res = await apiFetch(`/api/users/${u.id}/role`, { method: 'PUT', body: JSON.stringify({ role: roleSelect.value }) });
        const d = await res.json(); showToast(d.success ? 'Role updated' : (d.message || 'Failed'));
      };
      roleCell.appendChild(roleSelect);

      // Plan select
      const planCell = tr.querySelectorAll('td')[3];
      const planSelect = document.createElement('select');
      planSelect.style.cssText = 'background:var(--bg-3);border:1px solid var(--bg-4);color:var(--text-1);border-radius:4px;padding:2px 6px;font-size:11px;';
      ['free','pro','enterprise'].forEach(p => { const o = document.createElement('option'); o.value = p; o.textContent = p; if (u.plan === p) o.selected = true; planSelect.appendChild(o); });
      planSelect.onchange = async () => {
        const res = await apiFetch(`/api/users/${u.id}/plan`, { method: 'PUT', body: JSON.stringify({ plan: planSelect.value }) });
        const d = await res.json(); showToast(d.success ? 'Plan updated' : (d.message || 'Failed'));
      };
      planCell.appendChild(planSelect);

      // Session limit inline editor
      const limitCell = tr.querySelectorAll('td')[4];
      const limitInp = document.createElement('input');
      limitInp.type = 'number'; limitInp.min = '0'; limitInp.max = '99';
      limitInp.value = u.session_limit ?? 3;
      limitInp.title = 'Session limit';
      limitInp.style.cssText = 'width:52px;background:var(--bg-3);border:1px solid var(--bg-4);color:var(--text-1);border-radius:4px;padding:2px 6px;font-size:11px;text-align:center;';
      limitInp.onchange = async () => {
        const r = await apiFetch(`/api/users/${u.id}/plan`, { method: 'PUT', body: JSON.stringify({ session_limit: parseInt(limitInp.value, 10) }) });
        const d = await r.json(); showToast(d.success ? 'Limit saved' : (d.message || 'Failed'));
      };
      limitCell.appendChild(limitInp);
      const features = typeof getUserFeatureFlags === 'function' ? getUserFeatureFlags(u) : (u.features || { ui: true, api: true, automation: true });
      const featureWrap = document.createElement('div');
      featureWrap.className = 'admin-package-feature-toggles';
      featureWrap.style.marginTop = '5px';
      [
        { key: 'ui', label: 'UI' },
        { key: 'api', label: 'API' },
        { key: 'automation', label: 'Automation' },
      ].forEach(({ key, label }) => {
        const item = document.createElement('label');
        item.className = 'admin-package-feature-toggle';
        const input = document.createElement('input');
        input.type = 'checkbox';
        input.dataset.feature = key;
        input.checked = features[key] !== false;
        input.onchange = async () => {
          const next = {
            ui: featureWrap.querySelector('input[data-feature="ui"]')?.checked ?? true,
            api: featureWrap.querySelector('input[data-feature="api"]')?.checked ?? true,
            automation: featureWrap.querySelector('input[data-feature="automation"]')?.checked ?? true,
          };
          if (!next.ui && !next.api) {
            input.checked = true;
            showToast('At least UI or API must stay enabled');
            return;
          }
          input.disabled = true;
          const r = await apiFetch(`/api/users/${u.id}/features`, { method: 'PUT', body: JSON.stringify(next) });
          const d = await r.json();
          input.disabled = false;
          if (!d.success) {
            input.checked = !input.checked;
            showToast(d.message || 'Failed');
            return;
          }
          u.features = d.data?.features || next;
          showToast('Feature access updated');
        };
        item.appendChild(input);
        item.appendChild(document.createTextNode(label));
        featureWrap.appendChild(item);
      });
      limitCell.appendChild(featureWrap);

      // Action buttons
      const actTd = tr.querySelector('td:last-child');
      if (u.active === 2) {
        // Pending: show quick Approve / Reject inline
        const approveBtn = document.createElement('button'); approveBtn.type = 'button';
        approveBtn.style.cssText = 'background:rgba(0,168,132,0.12);border:1px solid rgba(0,168,132,0.3);color:#00a884;border-radius:5px;padding:4px 10px;font-size:12px;cursor:pointer;white-space:nowrap;';
        approveBtn.innerHTML = '<i class="bi bi-check-lg me-1"></i>Approve';
        approveBtn.onclick = async () => {
          approveBtn.disabled = true;
          await apiFetch(`/api/users/${u.id}/active`, { method: 'PUT', body: JSON.stringify({ active: true }) });
          showToast('User approved');
          refreshPendingBadge();
          _adminLoadUsers(bodyEl, filter);
        };
        const rejectBtn = document.createElement('button'); rejectBtn.type = 'button';
        rejectBtn.style.cssText = 'background:rgba(220,38,38,0.12);border:1px solid rgba(220,38,38,0.3);color:#ef4444;border-radius:5px;padding:4px 10px;font-size:12px;cursor:pointer;white-space:nowrap;';
        rejectBtn.innerHTML = '<i class="bi bi-x-lg me-1"></i>Reject';
        rejectBtn.onclick = async () => {
          rejectBtn.disabled = true;
          await apiFetch(`/api/users/${u.id}/active`, { method: 'PUT', body: JSON.stringify({ active: false }) });
          showToast('User rejected');
          refreshPendingBadge();
          _adminLoadUsers(bodyEl, filter);
        };
        actTd.appendChild(approveBtn);
        actTd.appendChild(rejectBtn);
      }
      const manageBtn = document.createElement('button'); manageBtn.type = 'button';
      manageBtn.style.cssText = 'background:var(--bg-3);border:1px solid var(--bg-4);color:var(--text-1);border-radius:5px;padding:4px 10px;font-size:12px;cursor:pointer;white-space:nowrap;';
      manageBtn.innerHTML = '<i class="bi bi-person-lines-fill me-1"></i>Manage';
      manageBtn.onclick = () => _adminViewUserDetail(u.id);
      actTd.appendChild(manageBtn);

      tbody.appendChild(tr);
    });
    table.appendChild(tbody); bodyEl.appendChild(table);
  } catch (e) {
    bodyEl.insertAdjacentHTML('beforeend', `<div style="color:#ef4444;font-size:12px;">Failed: ${e.message}</div>`);
  }
}

// â”€â”€ Shared helpers for admin detail screens â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
function _adminDetailRow(label, value, opts = {}) {
  const r = document.createElement('div');
  r.style.cssText = 'display:flex;align-items:center;gap:8px;margin-bottom:6px;font-size:12px;';
  const lbl = document.createElement('span'); lbl.style.cssText = 'color:var(--text-2);min-width:130px;flex-shrink:0;'; lbl.textContent = label;
  const val = document.createElement('span'); val.style.cssText = 'color:var(--text-1);font-family:monospace;word-break:break-all;flex:1;' + (opts.style || '');
  val.textContent = value ?? '-';
  r.appendChild(lbl); r.appendChild(val);
  if (opts.copy && value) {
    const cb = document.createElement('button'); cb.type = 'button';
    cb.style.cssText = 'background:var(--bg-3);border:1px solid var(--bg-4);color:var(--text-2);border-radius:4px;padding:1px 7px;font-size:10px;cursor:pointer;flex-shrink:0;';
    cb.textContent = 'Copy'; cb.onclick = () => { navigator.clipboard.writeText(value); showToast('Copied'); };
    r.appendChild(cb);
  }
  return r;
}
function _adminDetailSection(title) {
  const s = document.createElement('div'); s.style.cssText = 'margin-bottom:16px;';
  s.innerHTML = `<div style="font-size:11px;font-weight:600;color:#00a884;text-transform:uppercase;letter-spacing:.5px;margin-bottom:8px;">${title}</div>`;
  return s;
}
function _userPrimaryLabel(u) {
  if (!u) return 'User';
  if (u.name) return u.name;
  if (u.email) return u.email;
  if (u.phone) return u.phone.startsWith('+') ? u.phone : '+' + u.phone;
  if (u.username) return u.username;
  return u.id != null ? `User #${u.id}` : 'User';
}
function _userSecondaryLabel(u) {
  if (!u) return '';
  if (u.email) return u.phone ? `${u.email} / ${u.phone.startsWith('+') ? u.phone : '+' + u.phone}` : u.email;
  if (u.phone) return u.phone.startsWith('+') ? u.phone : '+' + u.phone;
  return '';
}
function _findUserByIdentity(users, rawQuery) {
  const query = String(rawQuery || '').trim();
  if (!query) return null;
  const phoneDigits = query.replace(/\D/g, '');
  return (users || []).find((u) => {
    if (String(u.id || '') === query) return true;
    if (u.email && u.email.toLowerCase() === query.toLowerCase()) return true;
    if (phoneDigits && String(u.phone || '').replace(/\D/g, '') === phoneDigits) return true;
    return !!(u.name && u.name.toLowerCase() === query.toLowerCase());
  }) || null;
}
function _adminDetailOverlay(opts = {}) {
  const ov = document.createElement('div');
  ov.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,0.78);z-index:10500;display:flex;align-items:center;justify-content:center;';
  ov.onclick = (e) => { if (e.target === ov) ov.remove(); };
  const card = document.createElement('div');
  card.style.cssText = `background:var(--bg-2);border-radius:10px;width:${opts.width || 700}px;max-width:98vw;max-height:93vh;display:flex;flex-direction:column;overflow:hidden;`;
  const hdr = document.createElement('div');
  hdr.style.cssText = 'display:flex;align-items:center;justify-content:space-between;padding:14px 18px;border-bottom:1px solid var(--bg-3);flex-shrink:0;';
  const titleEl = document.createElement('span'); titleEl.style.cssText = 'font-size:15px;font-weight:600;color:var(--text-1);';
  titleEl.innerHTML = opts.title || '';
  const xBtn = document.createElement('button'); xBtn.type = 'button'; xBtn.innerHTML = '&times;';
  xBtn.style.cssText = 'background:none;border:none;color:var(--text-2);font-size:22px;cursor:pointer;line-height:1;';
  xBtn.onclick = () => ov.remove();
  hdr.appendChild(titleEl); hdr.appendChild(xBtn);
  // Sub-tab bar
  const tabBar = document.createElement('div');
  tabBar.style.cssText = 'display:flex;border-bottom:1px solid var(--bg-3);flex-shrink:0;background:var(--bg-0);overflow-x:auto;';
  const body = document.createElement('div');
  body.style.cssText = 'flex:1;overflow-y:auto;padding:16px;';
  card.appendChild(hdr); card.appendChild(tabBar); card.appendChild(body);
  ov.appendChild(card); document.body.appendChild(ov);
  const tabs = {};
  function addTab(id, label, icon) {
    const btn = document.createElement('button'); btn.type = 'button';
    btn.style.cssText = 'padding:9px 14px;background:none;border:none;border-bottom:2px solid transparent;color:var(--text-2);font-size:12px;cursor:pointer;white-space:nowrap;display:flex;align-items:center;gap:5px;flex-shrink:0;';
    btn.innerHTML = `<i class="bi ${icon}"></i>${label}`;
    tabs[id] = btn; tabBar.appendChild(btn);
    return btn;
  }
  function switchTab(id, loader) {
    Object.entries(tabs).forEach(([tid, b]) => {
      b.style.color = tid === id ? '#00a884' : '#8696a0';
      b.style.borderBottomColor = tid === id ? '#00a884' : 'transparent';
    });
    body.innerHTML = '';
    if (loader) loader(body);
  }
  return { ov, card, hdr, tabBar, body, tabs, addTab, switchTab, close: () => ov.remove() };
}

// â”€â”€ User detail screen (tabbed) â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
async function _adminViewUserDetail(userId) {
  const d = _adminDetailOverlay({ width: 720, title: '<i class="bi bi-person-lines-fill" style="color:#00a884;margin-right:8px;"></i>User Details' });

  const UTABS = [
    { id: 'profile', label: 'Profile', icon: 'bi-person' },
    { id: 'settings', label: 'Settings', icon: 'bi-sliders' },
    { id: 'sessions', label: 'Sessions', icon: 'bi-phone' },
    { id: 'links', label: 'User Links', icon: 'bi-person-badge' },
    { id: 'logs', label: 'Logs', icon: 'bi-journal-text' },
  ];
  UTABS.forEach(t => d.addTab(t.id, t.label, t.icon));

  let uData = null;
  try {
    const res = await apiFetch(`/api/users/${userId}`);
    const rd = await res.json();
    uData = rd.success ? rd.data : null;
    if (!uData) { d.body.innerHTML = '<div style="color:#ef4444;">User not found.</div>'; return; }
  } catch (e) { d.body.innerHTML = `<div style="color:#ef4444;">${escapeHtml(e.message || 'Error')}</div>`; return; }

  const u = uData;
  const roleBadge = `<span style="background:${u.role==='super_admin'?'#9333ea':u.role==='admin'?'#2563eb':'#374151'};color:#fff;border-radius:4px;padding:1px 7px;font-size:10px;font-weight:600;">${u.role}</span>`;
  const planBadge = `<span style="background:#1a3a2a;color:#00a884;border-radius:4px;padding:1px 7px;font-size:10px;">${u.plan||'free'}</span>`;
  const activeTag = u.active === 2
    ? `<span style="font-size:11px;color:#fb923c;">Pending</span>`
    : `<span style="font-size:11px;color:${u.active===1?'#00a884':'#8696a0'};">${u.active===1?'Active':'Disabled'}</span>`;
  d.hdr.querySelector('span').innerHTML = `<i class="bi bi-person-lines-fill" style="color:#00a884;margin-right:8px;"></i>${escapeHtml(_userPrimaryLabel(u))} ${roleBadge} ${planBadge} ${activeTag}`;

  function loadProfile(el) {
    const s1 = _adminDetailSection('Identity');
    s1.appendChild(_adminDetailRow('User ID', String(u.id)));
    s1.appendChild(_adminDetailRow('Display Name', u.name || '-'));
    s1.appendChild(_adminDetailRow('Email', u.email));
    s1.appendChild(_adminDetailRow('Phone', u.phone ? (u.phone.startsWith('+') ? u.phone : '+' + u.phone) : '-'));
    el.appendChild(s1);
    const s2 = _adminDetailSection('Access');
    s2.appendChild(_adminDetailRow('API Key', u.api_key, { copy: true }));
    s2.appendChild(_adminDetailRow('Last Login', u.last_login_at ? new Date(u.last_login_at).toLocaleString() : '-'));
    s2.appendChild(_adminDetailRow('Last Active', u.last_active ? new Date(u.last_active).toLocaleString() : '-'));
    el.appendChild(s2);
    const actRow = document.createElement('div');
    actRow.style.cssText = 'display:flex;gap:8px;margin-top:4px;flex-wrap:wrap;';
    function mkBtn(label, style, fn) {
      const b = document.createElement('button'); b.type = 'button';
      b.style.cssText = `border-radius:6px;padding:6px 14px;font-size:12px;cursor:pointer;${style}`;
      b.textContent = label; b.onclick = fn; return b;
    }
    actRow.appendChild(mkBtn('Reset Password', 'background:var(--bg-3);border:1px solid var(--bg-4);color:var(--text-1);', () => {
      const pw = prompt('New password (min 6 chars):');
      if (!pw || pw.length < 6) return showToast('Too short');
      apiFetch(`/api/users/${u.id}/password`, { method: 'PUT', body: JSON.stringify({ password: pw }) })
        .then(r => r.json()).then(rd => showToast(rd.success ? 'Password updated' : (rd.message || 'Failed')));
    }));
    actRow.appendChild(mkBtn('Regenerate API Key', 'background:var(--bg-3);border:1px solid var(--bg-4);color:var(--text-1);', async () => {
      if (!confirm('Regenerate API key for ' + _userPrimaryLabel(u) + '?')) return;
      const r = await apiFetch(`/api/users/${u.id}/reset-key`, { method: 'POST' });
      const rd = await r.json();
      if (rd.success) { showToast('New key: ' + (rd.data?.api_key || 'generated')); _adminViewUserDetail(userId); d.close(); }
      else showToast(rd.message || 'Failed');
    }));
    if (u.active === 2) {
      // Pending registration â€” show Activate / Reject buttons
      actRow.appendChild(mkBtn('Activate Account',
        'background:rgba(0,168,132,0.12);border:1px solid rgba(0,168,132,0.3);color:#00a884;',
        async () => {
          await apiFetch(`/api/users/${u.id}/active`, { method: 'PUT', body: JSON.stringify({ active: true }) });
          d.close(); _adminViewUserDetail(userId);
        }));
      actRow.appendChild(mkBtn('Reject & Disable',
        'background:rgba(220,38,38,0.12);border:1px solid rgba(220,38,38,0.3);color:#ef4444;',
        async () => {
          await apiFetch(`/api/users/${u.id}/active`, { method: 'PUT', body: JSON.stringify({ active: false }) });
          d.close(); _adminViewUserDetail(userId);
        }));
    } else {
      actRow.appendChild(mkBtn(u.active !== 0 ? 'Disable Account' : 'Enable Account',
        u.active !== 0 ? 'background:rgba(220,38,38,0.12);border:1px solid rgba(220,38,38,0.3);color:#ef4444;' : 'background:var(--bg-3);border:1px solid var(--bg-4);color:#00a884;',
        async () => {
          await apiFetch(`/api/users/${u.id}/active`, { method: 'PUT', body: JSON.stringify({ active: u.active === 0 }) });
          d.close(); _adminViewUserDetail(userId);
        }));
    }
    el.appendChild(actRow);
  }

  function loadSettings(el) {
    const s = _adminDetailSection('Account Settings');
    // Plan
    const planRow = document.createElement('div'); planRow.style.cssText = 'display:flex;align-items:center;gap:8px;margin-bottom:8px;font-size:12px;';
    const planLbl = document.createElement('span'); planLbl.style.cssText = 'color:var(--text-2);min-width:130px;flex-shrink:0;'; planLbl.textContent = 'Plan';
    const planSel = document.createElement('select'); planSel.style.cssText = 'background:var(--bg-3);border:1px solid var(--bg-4);color:var(--text-1);border-radius:4px;padding:4px 8px;font-size:12px;';
    ['free','pro','enterprise'].forEach(p => { const o = document.createElement('option'); o.value=p; o.textContent=p; if(u.plan===p) o.selected=true; planSel.appendChild(o); });
    const planSave = document.createElement('button'); planSave.type='button'; planSave.style.cssText='background:#00a884;border:none;color:#fff;border-radius:4px;padding:3px 10px;font-size:11px;cursor:pointer;'; planSave.textContent='Save';
    planSave.onclick = async () => { const r=await apiFetch(`/api/users/${u.id}/plan`,{method:'PUT',body:JSON.stringify({plan:planSel.value})}); const rd=await r.json(); showToast(rd.success?'Saved':(rd.message||'Failed')); };
    planRow.appendChild(planLbl); planRow.appendChild(planSel); planRow.appendChild(planSave); s.appendChild(planRow);
    // Session limit
    const limRow = document.createElement('div'); limRow.style.cssText = 'display:flex;align-items:center;gap:8px;margin-bottom:8px;font-size:12px;';
    const limLbl = document.createElement('span'); limLbl.style.cssText='color:var(--text-2);min-width:130px;flex-shrink:0;'; limLbl.textContent='Session Limit';
    const limInp = document.createElement('input'); limInp.type='number'; limInp.min='0'; limInp.max='99'; limInp.value=u.session_limit??3;
    limInp.style.cssText='width:65px;background:var(--bg-3);border:1px solid var(--bg-4);color:var(--text-1);border-radius:4px;padding:4px 8px;font-size:12px;text-align:center;';
    const limSave = document.createElement('button'); limSave.type='button'; limSave.style.cssText='background:#00a884;border:none;color:#fff;border-radius:4px;padding:3px 10px;font-size:11px;cursor:pointer;'; limSave.textContent='Save';
    limSave.onclick = async () => { const r=await apiFetch(`/api/users/${u.id}/plan`,{method:'PUT',body:JSON.stringify({session_limit:parseInt(limInp.value,10)})}); const rd=await r.json(); showToast(rd.success?'Saved':(rd.message||'Failed')); };
    limRow.appendChild(limLbl); limRow.appendChild(limInp); limRow.appendChild(limSave); s.appendChild(limRow);
    // IP Allowlist
    const ipRow = document.createElement('div'); ipRow.style.cssText='display:flex;align-items:center;gap:8px;margin-bottom:8px;font-size:12px;';
    const ipLbl = document.createElement('span'); ipLbl.style.cssText='color:var(--text-2);min-width:130px;flex-shrink:0;'; ipLbl.textContent='IP Allowlist';
    const ipInp = document.createElement('input'); ipInp.type='text'; ipInp.placeholder='1.2.3.4,5.6.7.8 (blank = all)'; ipInp.value=u.ip_allowlist||'';
    ipInp.style.cssText='flex:1;background:var(--bg-3);border:1px solid var(--bg-4);color:var(--text-1);border-radius:4px;padding:4px 8px;font-size:12px;';
    const ipSave = document.createElement('button'); ipSave.type='button'; ipSave.style.cssText='background:#00a884;border:none;color:#fff;border-radius:4px;padding:3px 10px;font-size:11px;cursor:pointer;'; ipSave.textContent='Save';
    ipSave.onclick = async () => { const r=await apiFetch(`/api/users/${u.id}/ip-allowlist`,{method:'PUT',body:JSON.stringify({ip_allowlist:ipInp.value.trim()||null})}); const rd=await r.json(); showToast(rd.success?'Saved':(rd.message||'Failed')); };
    ipRow.appendChild(ipLbl); ipRow.appendChild(ipInp); ipRow.appendChild(ipSave); s.appendChild(ipRow);
    // Role
    const roleRow = document.createElement('div'); roleRow.style.cssText='display:flex;align-items:center;gap:8px;margin-bottom:8px;font-size:12px;';
    const roleLbl = document.createElement('span'); roleLbl.style.cssText='color:var(--text-2);min-width:130px;flex-shrink:0;'; roleLbl.textContent='Role';
    const roleSel = document.createElement('select'); roleSel.style.cssText='background:var(--bg-3);border:1px solid var(--bg-4);color:var(--text-1);border-radius:4px;padding:4px 8px;font-size:12px;';
    ['viewer','user','moderator','admin','super_admin'].forEach(r => { const o=document.createElement('option'); o.value=r; o.textContent=r; if(u.role===r) o.selected=true; roleSel.appendChild(o); });
    const roleSave = document.createElement('button'); roleSave.type='button'; roleSave.style.cssText='background:#00a884;border:none;color:#fff;border-radius:4px;padding:3px 10px;font-size:11px;cursor:pointer;'; roleSave.textContent='Save';
    roleSave.onclick = async () => { const r=await apiFetch(`/api/users/${u.id}/role`,{method:'PUT',body:JSON.stringify({role:roleSel.value})}); const rd=await r.json(); showToast(rd.success?'Role updated':(rd.message||'Failed')); };
    roleRow.appendChild(roleLbl); roleRow.appendChild(roleSel); roleRow.appendChild(roleSave); s.appendChild(roleRow);
    const features = typeof getUserFeatureFlags === 'function' ? getUserFeatureFlags(u) : (u.features || { ui: true, api: true, automation: true });
    const featureRows = [
      { key: 'ui', label: 'WhatsApp UI', help: 'Chat list, contacts, message history, and retained WhatsApp read models.' },
      { key: 'api', label: 'API Access', help: 'External API-key access and API Explorer.' },
      { key: 'automation', label: 'Automation', help: 'Flow builder, automation routes, autoresponders, and moderation tools.' },
    ];
    featureRows.forEach(({ key, label, help }) => {
      const row = document.createElement('label');
      row.style.cssText = 'display:flex;align-items:flex-start;gap:10px;margin:10px 0;font-size:12px;cursor:pointer;';
      const input = document.createElement('input');
      input.type = 'checkbox';
      input.checked = features[key] !== false;
      input.style.cssText = 'margin-top:3px;accent-color:#00a884;';
      const text = document.createElement('span');
      text.innerHTML = `<span style="display:block;color:var(--text-1);font-weight:600;">${escapeHtml(label)}</span><span style="display:block;color:var(--text-2);margin-top:2px;line-height:1.4;">${escapeHtml(help)}</span>`;
      row.appendChild(input);
      row.appendChild(text);
      s.appendChild(row);
      input.onchange = async () => {
        const next = {
          ui: featureRows[0]._input?.checked ?? features.ui,
          api: featureRows[1]._input?.checked ?? features.api,
          automation: featureRows[2]._input?.checked ?? features.automation,
        };
        if (!next.ui && !next.api) {
          input.checked = true;
          showToast('At least UI or API must stay enabled');
          return;
        }
        const r = await apiFetch(`/api/users/${u.id}/features`, { method: 'PUT', body: JSON.stringify(next) });
        const rd = await r.json();
        if (!rd.success) {
          input.checked = !input.checked;
          showToast(rd.message || 'Failed');
          return;
        }
        u.features = rd.data?.features || next;
        showToast('Feature access updated');
      };
      featureRows.find((item) => item.key === key)._input = input;
    });
    el.appendChild(s);
    // Danger zone
    const dz = _adminDetailSection('Danger Zone');
    const revokeBtn = document.createElement('button'); revokeBtn.type='button';
    revokeBtn.style.cssText='background:rgba(251,146,60,0.1);border:1px solid rgba(251,146,60,0.3);color:#fb923c;border-radius:6px;padding:6px 14px;font-size:12px;cursor:pointer;margin-right:8px;';
    revokeBtn.textContent='Revoke All WA Sessions';
    revokeBtn.onclick = async () => {
      if (!confirm('Revoke all WhatsApp sessions for "' + _userPrimaryLabel(u) + '"?')) return;
      const r=await apiFetch(`/api/users/${u.id}/revoke-sessions`,{method:'POST'}); const rd=await r.json(); showToast(rd.success?'Sessions revoked':(rd.message||'Failed'));
    };
    const delBtn = document.createElement('button'); delBtn.type='button';
    delBtn.style.cssText='background:rgba(220,38,38,0.1);border:1px solid rgba(220,38,38,0.3);color:#ef4444;border-radius:6px;padding:6px 14px;font-size:12px;cursor:pointer;';
    delBtn.textContent='Delete User';
    delBtn.onclick = async () => {
      if (!confirm('Delete user "' + _userPrimaryLabel(u) + '"? This cannot be undone.')) return;
      await apiFetch(`/api/users/${u.id}`,{method:'DELETE'}); d.close(); showToast('User deleted');
    };
    dz.appendChild(revokeBtn); dz.appendChild(delBtn); el.appendChild(dz);
  }

  async function loadSessions(el) {
    el.innerHTML = '<div style="color:var(--text-2);font-size:12px;">Loading...</div>';
    try {
      const [sessRes, permRes] = await Promise.all([
        apiFetch(`/api/users/${u.id}/sessions`).then(r => r.json()).catch(() => ({})),
        apiFetch('/api/session-permissions').then(r => r.json()).catch(() => ({})),
      ]);
      el.innerHTML = '';
      const owned = (sessRes.data || []);
      const delegated = (permRes.data || []).filter(p => p.user_id === u.id);

      const makeRow = (sessionLike, role, isDelegated) => {
        const session = sessionLike && typeof sessionLike === 'object' ? sessionLike : { sessionId: sessionLike };
        const sessionId = session.sessionId || '';
        const status = typeof getSessionConnectionStatus === 'function'
          ? getSessionConnectionStatus(session)
          : String(session.status || session.connectionStatus || '').trim().toLowerCase();
        const isConnected = status === 'connected';
        const statusLabel = typeof getSessionConnectionLabel === 'function'
          ? getSessionConnectionLabel(session)
          : (isConnected ? 'Connected' : (status || 'Disconnected'));
        const primaryLabel = typeof getSessionPhoneFirstLabel === 'function'
          ? (getSessionPhoneFirstLabel(session) || sessionId)
          : (session.phoneNumber || sessionId);
        const secondaryLabel = typeof getSessionSecondaryDisplay === 'function'
          ? getSessionSecondaryDisplay(session)
          : (session.name || '');
        const sr = document.createElement('div');
        sr.style.cssText = 'display:flex;align-items:center;gap:10px;margin-bottom:6px;font-size:12px;background:#131c21;border-radius:6px;padding:8px 12px;cursor:pointer;';
        const roleColor = role === 'Owner' ? '#00a884' : role === 'admin' ? '#fb923c' : '#53bdeb';
        sr.innerHTML = `<span style="color:${isConnected?'#00a884':'#8696a0'};">${isConnected ? 'Connected' : 'Offline'}</span><span style="color:var(--text-1);font-weight:500;flex:1;">${escapeHtml(primaryLabel)}</span><span style="color:var(--text-2);font-size:11px;">${escapeHtml(secondaryLabel || '')}</span><span style="font-size:10px;background:var(--bg-3);padding:1px 6px;border-radius:4px;color:var(--text-2);">${statusLabel}</span><span style="font-size:10px;background:#1a3a2a;padding:1px 7px;border-radius:4px;color:${roleColor};">${role}</span>`;
        sr.onclick = () => { d.close(); _adminViewSessionDetail(sessionId); };
        if (isDelegated) {
          const delBtn = document.createElement('button'); delBtn.type = 'button';
          delBtn.style.cssText = 'background:rgba(220,38,38,0.1);border:1px solid rgba(220,38,38,0.3);color:#ef4444;border-radius:4px;padding:2px 8px;font-size:11px;cursor:pointer;margin-left:4px;';
          delBtn.textContent = 'Remove';
          delBtn.onclick = async (e) => { e.stopPropagation(); await apiFetch(`/api/session-permissions/${u.id}/${encodeURIComponent(sessionId)}`, { method: 'DELETE' }); loadSessions(el); };
          sr.appendChild(delBtn);
        }
        return sr;
      };

      if (owned.length) {
        el.insertAdjacentHTML('beforeend', '<div style="font-size:10px;color:var(--text-2);text-transform:uppercase;letter-spacing:.5px;margin-bottom:6px;">Owned</div>');
        owned.forEach(s => el.appendChild(makeRow(s, 'Owner', false)));
      }
      if (delegated.length) {
        el.insertAdjacentHTML('beforeend', '<div style="font-size:10px;color:var(--text-2);text-transform:uppercase;letter-spacing:.5px;margin:10px 0 6px;">Delegated Access</div>');
        delegated.forEach(p => el.appendChild(makeRow({ sessionId: p.session_id }, p.role, true)));
      }
      if (!owned.length && !delegated.length) {
        el.innerHTML = '<div style="color:var(--text-2);font-size:12px;">No sessions.</div>';
        return;
      }
      // Add delegated access form
      el.insertAdjacentHTML('beforeend', '<div style="font-size:10px;color:var(--text-2);text-transform:uppercase;letter-spacing:.5px;margin:12px 0 6px;">Grant Session Access</div>');
      const addForm = document.createElement('div'); addForm.style.cssText = 'display:flex;gap:8px;flex-wrap:wrap;';
      const sessInp = document.createElement('input'); sessInp.type = 'text'; sessInp.placeholder = 'Session or phone';
      sessInp.style.cssText = 'flex:1;background:var(--bg-3);border:1px solid var(--bg-4);color:var(--text-1);border-radius:6px;padding:6px 10px;font-size:12px;min-width:140px;';
      const roleSel = document.createElement('select'); roleSel.style.cssText = 'background:var(--bg-3);border:1px solid var(--bg-4);color:var(--text-1);border-radius:6px;padding:6px 10px;font-size:12px;';
      [
        { value: 'viewer', label: 'Viewer' },
        { value: 'user', label: 'User' },
        { value: 'manager', label: 'Manager' },
      ].forEach(({ value, label }) => { const o = document.createElement('option'); o.value = value; o.textContent = label; roleSel.appendChild(o); });
      const addBtn = document.createElement('button'); addBtn.type = 'button';
      addBtn.className = 'btn-primary-sm';
      addBtn.textContent = 'Add';
      addBtn.onclick = async () => {
        if (!sessInp.value.trim()) return showToast('Enter a session');
        const r = await apiFetch('/api/session-permissions', { method: 'POST', body: JSON.stringify({ userId: u.id, sessionId: sessInp.value.trim(), role: roleSel.value }) });
        const rd = await r.json(); showToast(rd.success ? 'Added' : (rd.message || 'Failed'));
        if (rd.success) { sessInp.value = ''; loadSessions(el); }
      };
      addForm.appendChild(sessInp); addForm.appendChild(roleSel); addForm.appendChild(addBtn);
      el.appendChild(addForm);
    } catch(e) { el.innerHTML = `<div style="color:#ef4444;font-size:12px;">${escapeHtml(e.message || 'Error')}</div>`; }
  }

  async function loadPerms(el) {
    el.innerHTML = '<div style="color:var(--text-2);font-size:12px;margin-bottom:10px;">Session-level access granted to this user.</div>';
    try {
      const r = await apiFetch('/api/session-permissions');
      const rd = await r.json();
      const perms = (rd.data||[]).filter(p => p.user_id === u.id);
      // Add permission form
      const addForm = document.createElement('div'); addForm.style.cssText='display:flex;gap:8px;margin-bottom:12px;flex-wrap:wrap;';
      const sessInp = document.createElement('input'); sessInp.type='text'; sessInp.placeholder='Session or phone';
      sessInp.style.cssText='flex:1;background:var(--bg-3);border:1px solid var(--bg-4);color:var(--text-1);border-radius:6px;padding:6px 10px;font-size:12px;min-width:140px;';
      const roleSel = document.createElement('select'); roleSel.style.cssText='background:var(--bg-3);border:1px solid var(--bg-4);color:var(--text-1);border-radius:6px;padding:6px 10px;font-size:12px;';
  [
    { value: 'viewer', label: 'Viewer' },
    { value: 'user', label: 'User' },
    { value: 'manager', label: 'Manager' },
  ].forEach(({ value, label }) => { const o=document.createElement('option'); o.value=value; o.textContent=label; roleSel.appendChild(o); });
      const addBtn = document.createElement('button'); addBtn.type='button'; addBtn.style.cssText='background:#00a884;border:none;color:#fff;border-radius:6px;padding:6px 14px;font-size:12px;cursor:pointer;'; addBtn.textContent='Add';
      addBtn.onclick = async () => {
        if(!sessInp.value.trim()) return showToast('Enter a session');
        const r=await apiFetch('/api/session-permissions',{method:'POST',body:JSON.stringify({userId:u.id,sessionId:sessInp.value.trim(),role:roleSel.value})});
        const rd=await r.json(); showToast(rd.success?'Added':(rd.message||'Failed')); if(rd.success){sessInp.value=''; loadPerms(el);}
      };
      addForm.appendChild(sessInp); addForm.appendChild(roleSel); addForm.appendChild(addBtn);
      el.appendChild(addForm);
      if(!perms.length){el.insertAdjacentHTML('beforeend','<div style="color:var(--text-2);font-size:12px;">No session permissions set.</div>');return;}
      perms.forEach(p=>{
        const sessionLabel = _sessionPhoneFirstLabel(p.session_id);
        const row=document.createElement('div'); row.style.cssText='display:flex;align-items:center;gap:8px;margin-bottom:5px;background:#131c21;border-radius:6px;padding:6px 10px;font-size:12px;';
        row.innerHTML=`<span style="color:var(--text-1);flex:1;">${escapeHtml(sessionLabel || p.session_id || '')}</span><span style="color:#00a884;background:#1a3a2a;padding:1px 7px;border-radius:4px;font-size:11px;">${escapeHtml(p.role || '')}</span>`;
        const del=document.createElement('button'); del.type='button'; del.style.cssText='background:rgba(220,38,38,0.1);border:1px solid rgba(220,38,38,0.3);color:#ef4444;border-radius:4px;padding:2px 8px;font-size:11px;cursor:pointer;'; del.textContent='Remove';
        del.onclick=async()=>{ await apiFetch(`/api/session-permissions/${p.user_id}/${p.session_id}`,{method:'DELETE'}); loadPerms(el); };
        row.appendChild(del); el.appendChild(row);
      });
    } catch(e){el.insertAdjacentHTML('beforeend',`<div style="color:#ef4444;font-size:12px;">${e.message}</div>`);}
  }

  async function loadUserLinks(el) {
    el.innerHTML = '<div style="color:var(--text-2);font-size:12px;margin-bottom:10px;">Magic login links for this user.</div>';
    const createBtn = document.createElement('button'); createBtn.type='button';
    createBtn.style.cssText='background:#00a884;border:none;color:#fff;border-radius:6px;padding:6px 14px;font-size:12px;cursor:pointer;margin-bottom:12px;';
    createBtn.innerHTML='<i class="bi bi-plus me-1"></i>New User Link';
    createBtn.onclick=()=>_adminCreateUserMagicLinkForm(()=>loadUserLinks(el));
    el.appendChild(createBtn);
    try {
      const r=await apiFetch('/api/user-magic-links'); const rd=await r.json();
      const links=(rd.data||[]).filter(l=>l.user_id===u.id||!l.user_id);
      if(!links.length){el.insertAdjacentHTML('beforeend','<div style="color:var(--text-2);font-size:12px;">No user links.</div>');return;}
      links.forEach(l=>{
        const row=document.createElement('div'); row.style.cssText='display:flex;align-items:center;gap:8px;margin-bottom:5px;background:#131c21;border-radius:6px;padding:6px 10px;font-size:12px;flex-wrap:wrap;';
        const exp=l.expires_at?new Date(l.expires_at).toLocaleString():'Never';
        row.innerHTML=`<span style="color:var(--text-1);flex:1;">${l.label||'Unnamed'}</span><span style="color:var(--text-2);font-size:11px;">${exp}</span><span style="color:var(--text-2);font-size:11px;">${l.used_count??0}/${l.max_uses===0?'∞':l.max_uses} uses</span>`;
        const cpBtn=document.createElement('button'); cpBtn.type='button'; cpBtn.style.cssText='background:var(--bg-3);border:1px solid var(--bg-4);color:var(--text-1);border-radius:4px;padding:2px 8px;font-size:11px;cursor:pointer;'; cpBtn.textContent='QR / Copy';
        cpBtn.onclick=()=>_showMagicLinkQrPopup(`${location.origin}/?utoken=${l.token}`,l.label||'User Link');
        const delBtn=document.createElement('button'); delBtn.type='button'; delBtn.style.cssText='background:rgba(220,38,38,0.1);border:1px solid rgba(220,38,38,0.3);color:#ef4444;border-radius:4px;padding:2px 8px;font-size:11px;cursor:pointer;'; delBtn.textContent='Revoke';
        delBtn.onclick=async()=>{await apiFetch(`/api/user-magic-links/${l.token}`,{method:'DELETE'});loadUserLinks(el);};
        row.appendChild(cpBtn); row.appendChild(delBtn); el.appendChild(row);
      });
    } catch(e){el.insertAdjacentHTML('beforeend',`<div style="color:#ef4444;font-size:12px;">${e.message}</div>`);}
  }

  function loadLogs(el) {
    // Profile header card
    const profCard = document.createElement('div');
    profCard.style.cssText = 'display:flex;align-items:center;gap:14px;padding:14px 16px;background:var(--bg-3);border-radius:10px;margin-bottom:14px;';
    const initials = (_userPrimaryLabel(u) || '?').charAt(0).toUpperCase();
    const roleColor = u.role === 'super_admin' ? '#9333ea' : u.role === 'admin' ? '#2563eb' : '#374151';
    profCard.innerHTML =
      `<div style="width:44px;height:44px;border-radius:50%;background:${roleColor};display:flex;align-items:center;justify-content:center;font-size:18px;font-weight:700;color:#fff;flex-shrink:0;">${initials}</div>` +
      `<div style="min-width:0;flex:1;">` +
        `<div style="font-size:14px;font-weight:600;color:var(--text-1);">${escapeHtml(_userPrimaryLabel(u))}</div>` +
        `<div style="font-size:12px;color:var(--text-2);margin-top:2px;">${escapeHtml(_userSecondaryLabel(u) || u.role)}${_userSecondaryLabel(u) ? ` · ${u.role}` : ''}</div>` +
      `</div>` +
      `<span style="font-size:11px;color:${u.active===1?'#00a884':u.active===2?'#fb923c':'#8696a0'};">${u.active===1?'● Active':u.active===2?'◐ Pending':'○ Disabled'}</span>`;
    el.appendChild(profCard);
    _adminUserLogsOverlay(u.id, _userPrimaryLabel(u), el);
  }

  const loaders = { profile: loadProfile, settings: loadSettings, sessions: loadSessions, links: loadUserLinks, logs: loadLogs };
  UTABS.forEach(t => { d.tabs[t.id].onclick = () => d.switchTab(t.id, loaders[t.id]); });
  d.switchTab('profile', loadProfile);
}

async function _adminLoadSessions(bodyEl) {
  bodyEl.innerHTML = '';
  const toolbar = document.createElement('div');
  toolbar.style.cssText = 'display:flex;gap:8px;margin-bottom:12px;align-items:center;';
  const refreshBtn = document.createElement('button'); refreshBtn.type = 'button';
  refreshBtn.style.cssText = 'background:var(--bg-3);border:1px solid var(--bg-4);color:var(--text-1);border-radius:6px;padding:7px 12px;font-size:12px;cursor:pointer;';
  refreshBtn.textContent = 'Refresh'; refreshBtn.onclick = () => _adminLoadSessions(bodyEl);
  toolbar.appendChild(refreshBtn); bodyEl.appendChild(toolbar);

  const loading = document.createElement('div');
  loading.style.cssText = 'color:var(--text-2);font-size:13px;'; loading.textContent = 'Loading...'; bodyEl.appendChild(loading);
  try {
    const res = await apiFetch('/api/admin/sessions');
    const d = await res.json();
    loading.remove();
    const sessions = d.success ? (d.data || []) : [];
    if (!sessions.length) { bodyEl.insertAdjacentHTML('beforeend', '<div style="color:var(--text-2);">No sessions.</div>'); return; }
    const table = document.createElement('table');
    table.className = 'data-table';
    table.innerHTML = `<thead><tr style="color:var(--text-2);border-bottom:1px solid var(--bg-3);background:#131c21;">
      <th style="padding:8px;text-align:left;">Phone</th>
      <th style="padding:8px;text-align:left;">Name</th>
      <th style="padding:8px;text-align:left;">Owner</th>
      <th style="padding:8px;text-align:left;">Status</th>
      <th style="padding:8px;text-align:left;">Actions</th>
    </tr></thead>`;
    const tbody = document.createElement('tbody');
    sessions.forEach(s => {
      const connectionStatus = typeof getSessionConnectionStatus === 'function'
        ? getSessionConnectionStatus(s)
        : String(s?.status || s?.connectionStatus || '').trim().toLowerCase();
      const connected = connectionStatus === 'connected';
      const connectionLabel = typeof getSessionConnectionLabel === 'function'
        ? getSessionConnectionLabel(s)
        : (connected ? 'Connected' : (connectionStatus || 'Disconnected'));
      const tr = document.createElement('tr'); tr.style.borderBottom = '1px solid #1a2530;';
      tr.onmouseenter = () => { tr.style.background = '#1e2d35'; };
      tr.onmouseleave = () => { tr.style.background = ''; };
      const owner = s.user
        ? (typeof s.user === 'object' ? _userPrimaryLabel(s.user) : s.user)
        : '-';
      const primaryLabel = typeof getSessionPhoneFirstLabel === 'function'
        ? (getSessionPhoneFirstLabel(s) || s.sessionId || '-')
        : (s.phoneNumber || s.sessionId || '-');
      const secondaryLabel = typeof getSessionSecondaryDisplay === 'function'
        ? getSessionSecondaryDisplay(s)
        : (s.name || '');
      tr.innerHTML = `
        <td style="padding:7px 8px;color:var(--text-1);font-weight:600;">${escapeHtml(primaryLabel)}</td>
        <td style="padding:7px 8px;"><div style="color:var(--text-1);">${escapeHtml(secondaryLabel || '-')}</div></td>
        <td style="padding:7px 8px;color:var(--text-2);">${owner}</td>
        <td style="padding:7px 8px;"><span style="color:${connected ? '#00a884' : '#8696a0'};">${connectionLabel}</span></td>
        <td style="padding:7px 8px;display:flex;gap:5px;flex-wrap:wrap;"></td>`;
      const actTd = tr.querySelector('td:last-child');

      const manageBtn = document.createElement('button'); manageBtn.type = 'button';
      manageBtn.style.cssText = 'background:#00a884;border:none;color:#fff;border-radius:4px;padding:3px 10px;font-size:11px;cursor:pointer;';
      manageBtn.textContent = 'Manage';
      manageBtn.onclick = () => _adminViewSessionDetail(s.sessionId);
      actTd.appendChild(manageBtn);

      const logsBtn = document.createElement('button'); logsBtn.type = 'button';
      logsBtn.style.cssText = 'background:var(--bg-3);border:1px solid var(--bg-4);color:#8eb4c8;border-radius:4px;padding:3px 10px;font-size:11px;cursor:pointer;';
      logsBtn.innerHTML = '<i class="bi bi-journal-text"></i> Logs';
      logsBtn.onclick = () => _adminSessionLogsOverlay(s.sessionId);
      actTd.appendChild(logsBtn);

      tbody.appendChild(tr);
    });
    table.appendChild(tbody); bodyEl.appendChild(table);
  } catch (e) {
    bodyEl.insertAdjacentHTML('beforeend', `<div style="color:#ef4444;font-size:12px;">Failed: ${e.message}</div>`);
  }
}

async function _adminLoadPermissions(bodyEl) {
  bodyEl.innerHTML = '<div style="color:var(--text-2);font-size:12px;margin-bottom:12px;">Per-session role assignments â€” control which users can access specific WhatsApp sessions.</div>';

  // Add permission form
  const addForm = document.createElement('div');
  addForm.style.cssText = 'display:flex;gap:8px;margin-bottom:14px;flex-wrap:wrap;align-items:flex-end;';
  function mkInp(ph, w) {
    const el = document.createElement('input'); el.type = 'text'; el.placeholder = ph;
    el.style.cssText = `background:var(--bg-3);border:1px solid var(--bg-4);color:var(--text-1);border-radius:6px;padding:6px 10px;font-size:12px;outline:none;width:${w || 'auto'};`;
    return el;
  }
  const userInp = mkInp('User ID', '80px');
  const sessInp = mkInp('Session or phone', '140px');
  const roleSelPerm = document.createElement('select');
  roleSelPerm.style.cssText = 'background:var(--bg-3);border:1px solid var(--bg-4);color:var(--text-1);border-radius:6px;padding:6px 10px;font-size:12px;';
  [
    { value: 'viewer', label: 'Viewer' },
    { value: 'user', label: 'User' },
    { value: 'manager', label: 'Manager' },
  ].forEach(({ value, label }) => {
    const o = document.createElement('option');
    o.value = value;
    o.textContent = label;
    roleSelPerm.appendChild(o);
  });
  const addBtn = document.createElement('button'); addBtn.type = 'button';
  addBtn.className = 'btn-primary-sm';
  addBtn.textContent = 'Add';
  addBtn.onclick = async () => {
    const uid = userInp.value.trim(); const sid = sessInp.value.trim();
    if (!uid || !sid) return showToast('User and session required');
    const r = await apiFetch('/api/session-permissions', { method: 'POST', body: JSON.stringify({ userId: parseInt(uid, 10), sessionId: sid, role: roleSelPerm.value }) });
    const d = await r.json(); showToast(d.success ? 'Permission added' : (d.message || 'Failed'));
    if (d.success) { userInp.value = ''; sessInp.value = ''; _adminLoadPermissions(bodyEl); }
  };
  addForm.appendChild(userInp); addForm.appendChild(sessInp); addForm.appendChild(roleSelPerm); addForm.appendChild(addBtn);
  bodyEl.appendChild(addForm);

  try {
    const res = await apiFetch('/api/session-permissions');
    const d = await res.json();
    const perms = d.success ? (d.data || []) : [];
    if (!perms.length) { bodyEl.insertAdjacentHTML('beforeend', '<div style="color:var(--text-2);">No custom permissions set.</div>'); return; }
    const table = document.createElement('table');
    table.className = 'data-table';
    table.innerHTML = `<thead><tr style="color:var(--text-2);border-bottom:1px solid var(--bg-3);background:#131c21;">
      <th style="padding:8px;text-align:left;">User</th><th style="padding:8px;text-align:left;">Session</th><th style="padding:8px;text-align:left;">Role</th><th style="padding:8px;text-align:left;">Actions</th>
    </tr></thead>`;
    const tbody = document.createElement('tbody');
    perms.forEach(p => {
      const tr = document.createElement('tr'); tr.style.borderBottom = '1px solid #1a2530;';
      const label = p.name || p.email || p.phone || p.username || ('User #' + p.user_id);
      const sessionLabel = _sessionPhoneFirstLabel(p.session_id);
      tr.innerHTML = `<td style="padding:7px 8px;color:var(--text-1);">${escapeHtml(label)} <span style="color:var(--text-2);font-size:10px;">#${p.user_id}</span></td><td style="padding:7px 8px;color:var(--text-2);">${escapeHtml(sessionLabel || p.session_id || '')}</td><td style="padding:7px 8px;color:#00a884;">${escapeHtml(p.role || '')}</td><td style="padding:7px 8px;"></td>`;
      const delBtn = document.createElement('button'); delBtn.type = 'button';
      delBtn.className = 'btn-danger-sm';
      delBtn.textContent = 'Remove';
      delBtn.onclick = async () => {
        await apiFetch(`/api/session-permissions/${p.user_id}/${p.session_id}`, { method: 'DELETE' });
        _adminLoadPermissions(bodyEl);
      };
      tr.querySelector('td:last-child').appendChild(delBtn);
      tbody.appendChild(tr);
    });
    table.appendChild(tbody); bodyEl.appendChild(table);
  } catch (e) {
    bodyEl.insertAdjacentHTML('beforeend', `<div style="color:#ef4444;font-size:12px;">Failed: ${e.message}</div>`);
  }
}

async function _adminLoadMagicLinks(bodyEl) {
  bodyEl.innerHTML = '<div style="color:var(--text-2);font-size:12px;margin-bottom:12px;">Magic links â€” scoped session access tokens.</div>';
  try {
    const res = await apiFetch('/api/magic-links');
    const d = await res.json();
    const links = d.success ? (d.data || []) : [];

    if (!(typeof isMagicLinkLogin === 'function' ? isMagicLinkLogin() : !!window.MAGIC_MODE)) {
      const createBtn = document.createElement('button'); createBtn.type = 'button';
      createBtn.style.cssText = 'background:#00a884;border:none;color:#fff;border-radius:6px;padding:7px 14px;font-size:12px;cursor:pointer;margin-bottom:12px;';
      createBtn.innerHTML = '<i class="bi bi-plus me-1"></i>New Magic Link';
      createBtn.onclick = async () => {
        const sessionId = await promptLabel('Session', 'Session or phone', '');
        if (!sessionId) return;
        const linkOptions = typeof promptLabelAndRole === 'function'
          ? await promptLabelAndRole(
            'Link label',
            'e.g. Shared with support team...',
            sessionId,
            typeof magicLinkRoleOptions === 'function' ? magicLinkRoleOptions({ groupScoped: false }) : null,
            true
          )
          : { label: await promptLabel('Link label', 'e.g. Shared with support team...', sessionId), oneTime: true, role: 'viewer' };
        if (!linkOptions || linkOptions.label === null) return;
        const label = linkOptions.label;
        const expiresHoursStr = await promptLabel('Expires in hours (0 = never)', '168', '168');
        if (expiresHoursStr === null) return;
        const expiresHours = parseInt(expiresHoursStr || '168', 10);
        const d = await apiFetch('/api/magic-links', {
          method: 'POST',
          body: JSON.stringify({
            sessionId,
            label,
            role: linkOptions.role || 'viewer',
            expiresInMinutes: (expiresHours && expiresHours > 0) ? (expiresHours * 60) : null,
            oneTime: linkOptions.oneTime,
          }),
        }).then(r => r.json()).catch(() => ({ success: false, message: 'Network error' }));
        if (d.success) {
          _showMagicLinkQrPopup(`${location.origin}/app?token=${d.data.token}`, label);
          _adminLoadMagicLinks(bodyEl);
        } else showToast(d.message || 'Failed', 'error');
      };
      bodyEl.appendChild(createBtn);
    }

    if (!links.length) { bodyEl.insertAdjacentHTML('beforeend', '<div style="color:var(--text-2);">No magic links.</div>'); return; }
    const table = document.createElement('table');
    table.className = 'data-table';
    table.innerHTML = `<thead><tr style="color:var(--text-2);border-bottom:1px solid var(--bg-3);background:#131c21;">
      <th style="padding:8px;">Label</th><th style="padding:8px;">Role</th><th style="padding:8px;">Session</th><th style="padding:8px;">Expires</th><th style="padding:8px;">Uses</th><th style="padding:8px;">Actions</th>
    </tr></thead>`;
    const tbody = document.createElement('tbody');
    links.forEach(l => {
      const tr = document.createElement('tr'); tr.style.borderBottom = '1px solid #1a2530;';
      const exp = l.expires_at ? new Date(l.expires_at).toLocaleString() : 'Never';
      const displayLabel = typeof magicLinkDisplayLabel === 'function' ? magicLinkDisplayLabel(l, 'â€”') : (l.label || 'â€”');
      const roleLabel = typeof magicLinkRoleLabel === 'function' ? magicLinkRoleLabel(l.role) : (l.role || 'viewer');
      const sessionLabel = _sessionPhoneFirstLabel(l.session_id) || 'â€”';
      tr.innerHTML = `<td style="padding:7px 8px;color:var(--text-1);">${escapeHtml(displayLabel)}</td><td style="padding:7px 8px;color:var(--text-2);">${escapeHtml(roleLabel)}</td><td style="padding:7px 8px;color:var(--text-2);">${escapeHtml(sessionLabel)}</td><td style="padding:7px 8px;color:var(--text-2);">${escapeHtml(exp)}</td><td style="padding:7px 8px;color:var(--text-2);">${escapeHtml(String(l.use_count ?? 0))}</td><td style="padding:7px 8px;display:flex;gap:5px;"></td>`;
      const copyBtn = document.createElement('button'); copyBtn.type = 'button';
      copyBtn.className = 'btn-neutral-xs';
      copyBtn.textContent = 'QR / Copy';
      copyBtn.onclick = () => _showMagicLinkQrPopup(`${location.origin}/app?token=${l.token}`, displayLabel || l.session_id);
      if (!(typeof isMagicLinkLogin === 'function' ? isMagicLinkLogin() : !!window.MAGIC_MODE)) {
        const revokeBtn = document.createElement('button'); revokeBtn.type = 'button';
        revokeBtn.className = 'btn-danger-sm';
        revokeBtn.textContent = 'Revoke';
        revokeBtn.onclick = async () => {
          await apiFetch(`/api/magic-links/${l.token}`, { method: 'DELETE' });
          _adminLoadMagicLinks(bodyEl);
        };
        tr.querySelector('td:last-child').appendChild(revokeBtn);
      }
      tr.querySelector('td:last-child').insertBefore(copyBtn, tr.querySelector('td:last-child').firstChild);
      tbody.appendChild(tr);
    });
    table.appendChild(tbody); bodyEl.appendChild(table);
  } catch (e) {
    bodyEl.insertAdjacentHTML('beforeend', `<div style="color:#ef4444;font-size:12px;">Failed: ${e.message}</div>`);
  }
}

async function _adminLoadUserMagicLinks(bodyEl) {
  bodyEl.innerHTML = '<div style="color:var(--text-2);font-size:12px;margin-bottom:12px;">User magic links â€” log in or auto-create users via a shareable URL. Credentials are AES-256-GCM encrypted in the database.</div>';
  try {
    const res = await apiFetch('/api/user-magic-links');
    const d = await res.json();
    const links = d.success ? (d.data || []) : [];

    if (!(typeof isMagicLinkLogin === 'function' ? isMagicLinkLogin() : !!window.MAGIC_MODE)) {
      const createBtn = document.createElement('button'); createBtn.type = 'button';
      createBtn.style.cssText = 'background:#00a884;border:none;color:#fff;border-radius:6px;padding:7px 14px;font-size:12px;cursor:pointer;margin-bottom:12px;';
      createBtn.innerHTML = '<i class="bi bi-plus me-1"></i>New User Link';
      createBtn.onclick = () => _adminCreateUserMagicLinkForm(() => _adminLoadUserMagicLinks(bodyEl));
      bodyEl.appendChild(createBtn);
    }

    if (!links.length) { bodyEl.insertAdjacentHTML('beforeend', '<div style="color:var(--text-2);">No user links.</div>'); return; }
    const table = document.createElement('table');
    table.className = 'data-table';
    table.innerHTML = `<thead><tr style="color:var(--text-2);border-bottom:1px solid var(--bg-3);background:#131c21;">
      <th style="padding:8px;">Label</th><th style="padding:8px;">User/Creds</th><th style="padding:8px;">Role</th><th style="padding:8px;">Expires</th><th style="padding:8px;">Uses</th><th style="padding:8px;">Actions</th>
    </tr></thead>`;
    const tbody = document.createElement('tbody');
    links.forEach(l => {
      const tr = document.createElement('tr'); tr.style.borderBottom = '1px solid #1a2530;';
      const exp = l.expires_at ? new Date(l.expires_at).toLocaleString() : 'Never';
      const userInfo = l.user_id ? `User #${l.user_id}` : (l.encrypted_creds ? '\uD83D\uDD12 Embedded creds' : '-');
      const createFlag = l.create_if_not_exists ? ' (auto-create)' : '';
      tr.innerHTML = `<td style="padding:7px 8px;color:var(--text-1);">${l.label || '-'}</td><td style="padding:7px 8px;color:var(--text-2);">${userInfo}${createFlag}</td><td style="padding:7px 8px;color:var(--text-2);">${l.default_role || 'user'}</td><td style="padding:7px 8px;color:var(--text-2);">${exp}</td><td style="padding:7px 8px;color:var(--text-2);">${l.used_count ?? 0} / ${l.max_uses === 0 ? '∞' : l.max_uses}</td><td style="padding:7px 8px;display:flex;gap:5px;flex-wrap:wrap;"></td>`;
      const copyBtn = document.createElement('button'); copyBtn.type = 'button';
      copyBtn.className = 'btn-neutral-xs';
      copyBtn.textContent = 'QR / Copy';
      copyBtn.onclick = () => _showMagicLinkQrPopup(`${location.origin}/?utoken=${l.token}`, l.label || 'User Link');
      const revokeBtn = document.createElement('button'); revokeBtn.type = 'button';
      revokeBtn.className = 'btn-danger-sm';
      revokeBtn.textContent = 'Revoke';
      revokeBtn.onclick = async () => {
        await apiFetch(`/api/user-magic-links/${l.token}`, { method: 'DELETE' });
        _adminLoadUserMagicLinks(bodyEl);
      };
      tr.querySelector('td:last-child').appendChild(copyBtn);
      tr.querySelector('td:last-child').appendChild(revokeBtn);
      tbody.appendChild(tr);
    });
    table.appendChild(tbody); bodyEl.appendChild(table);
  } catch (e) {
    bodyEl.insertAdjacentHTML('beforeend', `<div style="color:#ef4444;font-size:12px;">Failed: ${e.message}</div>`);
  }
}

function _adminCreateUserMagicLinkForm(onDone) {
  const ov = document.createElement('div');
  ov.className = 'sub-overlay';
  const card = document.createElement('div');
  card.style.cssText = 'background:var(--bg-2);border-radius:10px;width:420px;max-width:98vw;padding:24px;';
  const title = document.createElement('div');
  title.style.cssText = 'font-size:15px;font-weight:600;color:var(--text-1);margin-bottom:16px;';
  title.textContent = 'New User Link'; card.appendChild(title);
  function inp(ph, type) {
    const el = document.createElement('input'); el.type = type || 'text'; el.placeholder = ph;
    el.style.cssText = 'width:100%;background:var(--bg-3);border:1px solid var(--bg-4);border-radius:8px;padding:8px 12px;color:var(--text-1);font-size:13px;outline:none;box-sizing:border-box;margin-bottom:10px;';
    return el;
  }
  function lbl(text) { const l = document.createElement('div'); l.style.cssText = 'font-size:11px;color:var(--text-2);margin-bottom:3px;'; l.textContent = text; return l; }
  const labelInp = inp('Label (optional)');
  const modeSelect = document.createElement('select');
  modeSelect.style.cssText = 'width:100%;background:var(--bg-3);border:1px solid var(--bg-4);border-radius:8px;padding:8px 12px;color:var(--text-1);font-size:13px;margin-bottom:10px;';
  ['existing-user - link to a user by ID', 'new-creds - embed email/phone + password', 'registration-invite - invite email/phone to register'].forEach(v => {
    const o = document.createElement('option'); o.value = v.split(' ')[0]; o.textContent = v; modeSelect.appendChild(o);
  });
  const userIdInp = inp('User ID (for existing-user mode)');
  const emInp = inp('Email (for new-creds mode)');
  const phInp = inp('Phone (for new-creds mode)');
  const pwInp = inp('Password (for new-creds mode)', 'password');
  const roleSelect = document.createElement('select');
  roleSelect.style.cssText = 'width:100%;background:var(--bg-3);border:1px solid var(--bg-4);border-radius:8px;padding:8px 12px;color:var(--text-1);font-size:13px;margin-bottom:10px;';
  ['viewer','user','moderator','admin'].forEach(r => { const o = document.createElement('option'); o.value = r; o.textContent = r; roleSelect.appendChild(o); });
  const createCb = document.createElement('input'); createCb.type = 'checkbox'; createCb.id = '_umCb'; createCb.style.marginRight = '6px';
  const createLbl = document.createElement('label'); createLbl.htmlFor = '_umCb'; createLbl.style.cssText = 'font-size:12px;color:var(--text-1);cursor:pointer;display:flex;align-items:center;margin-bottom:10px;';
  createLbl.appendChild(createCb); createLbl.append('Auto-create user if not found');
  const oneTimeCb = document.createElement('input'); oneTimeCb.type = 'checkbox'; oneTimeCb.id = '_umOneTimeCb'; oneTimeCb.checked = true; oneTimeCb.style.marginRight = '6px';
  const oneTimeLbl = document.createElement('label'); oneTimeLbl.htmlFor = '_umOneTimeCb'; oneTimeLbl.style.cssText = 'font-size:12px;color:var(--text-1);cursor:pointer;display:flex;align-items:center;margin-bottom:10px;';
  oneTimeLbl.appendChild(oneTimeCb); oneTimeLbl.append('One-time link');
  const expInp = inp('Expires in hours (0 = never)', 'number'); expInp.value = '168';

  card.appendChild(lbl('Label')); card.appendChild(labelInp);
  card.appendChild(oneTimeLbl);
  card.appendChild(lbl('Mode')); card.appendChild(modeSelect);
  card.appendChild(lbl('User ID')); card.appendChild(userIdInp);
  card.appendChild(lbl('Email')); card.appendChild(emInp);
  card.appendChild(lbl('Phone')); card.appendChild(phInp);
  card.appendChild(lbl('Password')); card.appendChild(pwInp);
  card.appendChild(lbl('Role (for new/create flow)')); card.appendChild(roleSelect);
  card.appendChild(createLbl);
  card.appendChild(lbl('Expires in hours')); card.appendChild(expInp);

  const saveBtn = document.createElement('button'); saveBtn.type = 'button';
  saveBtn.style.cssText = 'background:#00a884;border:none;color:#fff;border-radius:8px;padding:9px;width:100%;font-size:13px;cursor:pointer;margin-top:4px;';
  saveBtn.textContent = 'Create';
  saveBtn.onclick = async () => {
    const mode = modeSelect.value;
    const expHours = parseInt(expInp.value, 10) || 0;
    const body = {
      label: labelInp.value.trim() || undefined,
      role: roleSelect.value,
      createIfNotExists: mode === 'registration-invite' ? true : createCb.checked,
      expiresInMinutes: expHours > 0 ? expHours * 60 : undefined,
      oneTime: oneTimeCb.checked,
      registrationInvite: mode === 'registration-invite',
    };
    if (mode === 'existing-user') {
      const uid = parseInt(userIdInp.value.trim(), 10);
      if (!uid) return showToast('Enter a valid user ID');
      body.userId = uid;
    } else {
      const em = emInp.value.trim();
      const ph = phInp.value.trim();
      const pw = pwInp.value;
      if ((!em && !ph) || (!pw && mode !== 'registration-invite')) return showToast(mode === 'registration-invite' ? 'Email or phone is required' : 'Email or phone and password are required');
      if (em) body.email = em;
      if (ph) body.phone = ph;
      if (pw) body.password = pw;
    }
    try {
      const r = await apiFetch('/api/user-magic-links', { method: 'POST', body: JSON.stringify(body) });
      const d = await r.json();
      if (d.success) {
        const url = d.data.url ? `${location.origin}${d.data.url}` : `${location.origin}/?utoken=${d.data.token}`;
        ov.remove(); if (onDone) onDone();
        _showMagicLinkQrPopup(url, d.data.label || (d.data.registrationInvite ? 'Registration Invite' : 'User Link'));
      } else showToast(d.message || 'Failed');
    } catch (e) { showToast(e.message); }
  };
  const cancelBtn = document.createElement('button'); cancelBtn.type = 'button';
  cancelBtn.style.cssText = 'background:var(--bg-3);border:1px solid var(--bg-4);color:var(--text-1);border-radius:8px;padding:9px;width:100%;font-size:13px;cursor:pointer;margin-top:6px;';
  cancelBtn.textContent = 'Cancel'; cancelBtn.onclick = () => ov.remove();
  card.appendChild(saveBtn); card.appendChild(cancelBtn); ov.appendChild(card); document.body.appendChild(ov);
}

function _adminCreateUserOverlay(onDone) {
  const ov = document.createElement('div');
  ov.className = 'sub-overlay';
  // Create user is a form â€” no backdrop close
  const card = document.createElement('div');
  card.style.cssText = 'background:var(--bg-2);border-radius:10px;width:960px;max-width:98vw;max-height:90vh;padding:24px;overflow:auto;';
  const title = document.createElement('div');
  title.style.cssText = 'font-size:15px;font-weight:600;color:var(--text-1);margin-bottom:16px;';
  title.textContent = 'Create New User'; card.appendChild(title);
  function inp(ph, type) {
    const el = document.createElement('input'); el.type = type || 'text'; el.placeholder = ph;
    el.style.cssText = 'width:100%;background:var(--bg-3);border:1px solid var(--bg-4);border-radius:8px;padding:8px 12px;color:var(--text-1);font-size:13px;outline:none;box-sizing:border-box;margin-bottom:10px;';
    return el;
  }
  const nInp = inp('Display Name (optional)');
  const eInp = inp('Email');
  const phInp = inp('Phone');
  const pInp = inp('Password', 'password');
  const roleSelect = document.createElement('select');
  roleSelect.style.cssText = 'width:100%;background:var(--bg-3);border:1px solid var(--bg-4);border-radius:8px;padding:8px 12px;color:var(--text-1);font-size:13px;margin-bottom:16px;';
  ['viewer','user','moderator','admin','super_admin'].forEach(r => { const o = document.createElement('option'); o.value = r; o.textContent = r; roleSelect.appendChild(o); });
  card.appendChild(nInp); card.appendChild(eInp); card.appendChild(phInp); card.appendChild(pInp); card.appendChild(roleSelect);
  const saveBtn = document.createElement('button'); saveBtn.type = 'button';
  saveBtn.style.cssText = 'background:#00a884;border:none;color:#fff;border-radius:8px;padding:9px;width:100%;font-size:13px;cursor:pointer;';
  saveBtn.textContent = 'Create User';
  saveBtn.onclick = async () => {
    const password = pInp.value;
    if ((!eInp.value.trim() && !phInp.value.trim()) || !password) return showToast('Email or phone and password are required');
    if (password.length < 6) return showToast('Password min 6 chars');
    const r = await apiFetch('/api/register', {
      method: 'POST',
      body: JSON.stringify({
        name: nInp.value.trim(),
        email: eInp.value.trim(),
        phone: phInp.value.trim(),
        password,
        role: roleSelect.value,
      }),
    });
    const d = await r.json();
    if (d.success) { ov.remove(); showToast('User created'); if (onDone) onDone(); }
    else showToast(d.message || 'Failed');
  };
  card.appendChild(saveBtn); ov.appendChild(card); document.body.appendChild(ov);
}

// â”€â”€ Session detail overlay (Info / Permissions / Session Links / Logs) â”€â”€â”€â”€â”€â”€â”€â”€
async function _adminViewSessionDetail(sessionId) {
  const d = _adminDetailOverlay({ width: 720, title: '<i class="bi bi-phone" style="color:#00a884;margin-right:8px;"></i>Session Details' });

  const STABS = [
    { id: 'info', label: 'Info', icon: 'bi-info-circle' },
    { id: 'permissions', label: 'Users', icon: 'bi-people' },
    { id: 'groups', label: 'Group Access', icon: 'bi-shield-lock' },
    { id: 'links', label: 'Session Links', icon: 'bi-link-45deg' },
    { id: 'logs', label: 'Logs', icon: 'bi-journal-text' },
  ];
  STABS.forEach(t => d.addTab(t.id, t.label, t.icon));

  let sData = null;
  try {
    const res = await apiFetch('/api/admin/sessions');
    const rd = await res.json();
    sData = (rd.data || []).find(s => s.sessionId === sessionId) || null;
  } catch (e) {}

  if (!sData) { d.body.innerHTML = '<div style="color:#ef4444;font-size:12px;">Session not found.</div>'; return; }
  const s = sData;
  const connectionStatus = typeof getSessionConnectionStatus === 'function'
    ? getSessionConnectionStatus(s)
    : String(s?.status || s?.connectionStatus || '').trim().toLowerCase();
  const connected = connectionStatus === 'connected';
  const connectionLabel = typeof getSessionConnectionLabel === 'function'
    ? getSessionConnectionLabel(s)
    : (connected ? 'Connected' : (connectionStatus || 'Disconnected'));
  const sessionPrimaryLabel = typeof getSessionPhoneFirstLabel === 'function'
    ? (getSessionPhoneFirstLabel(s) || s.sessionId)
    : (s.phoneNumber || s.sessionId);
  d.hdr.querySelector('span').innerHTML = `<i class="bi bi-phone" style="color:#00a884;margin-right:8px;"></i>${escapeHtml(sessionPrimaryLabel)} <span style="font-size:11px;color:${connected ? '#00a884' : '#8696a0'};">${connected ? '● Connected' : `○ ${connectionLabel}`}</span>`;

  function loadInfo(el) {
    const s1 = _adminDetailSection('Session Info');
    s1.appendChild(_adminDetailRow('Session', sessionPrimaryLabel || s.sessionId || 'â€”', { copy: true }));
    s1.appendChild(_adminDetailRow('Status', connectionLabel || 'â€”'));
    s1.appendChild(_adminDetailRow('Name', s.name || 'â€”'));
    s1.appendChild(_adminDetailRow('Connected', connected ? 'Yes' : 'No'));
    s1.appendChild(_adminDetailRow('Owner ID', s.userId != null ? String(s.userId) : 'â€”'));
    s1.appendChild(_adminDetailRow('Created', s.createdAt ? new Date(s.createdAt).toLocaleString() : 'â€”'));
    el.appendChild(s1);

    const actRow = document.createElement('div');
    actRow.style.cssText = 'display:flex;gap:8px;margin-top:8px;flex-wrap:wrap;';
    function mkBtn(label, style, fn) {
      const b = document.createElement('button'); b.type = 'button';
      b.style.cssText = 'border-radius:6px;padding:6px 14px;font-size:12px;cursor:pointer;' + style;
      b.textContent = label; b.onclick = fn; return b;
    }
    if (!connected) {
      actRow.appendChild(mkBtn('Connect', 'background:#00a884;border:none;color:#fff;', async () => {
        await apiFetch('/api/admin/sessions/' + s.sessionId + '/connect', { method: 'POST' });
        showToast('Connect requested'); d.close();
      }));
    } else {
      actRow.appendChild(mkBtn('Disconnect', 'background:var(--bg-3);border:1px solid var(--bg-4);color:var(--text-1);', async () => {
        await apiFetch('/api/admin/sessions/' + s.sessionId + '/disconnect', { method: 'POST' });
        showToast('Disconnect requested'); d.close();
      }));
    }
    actRow.appendChild(mkBtn('Delete Session', 'background:rgba(220,38,38,0.1);border:1px solid rgba(220,38,38,0.3);color:#ef4444;', async () => {
      const primary = typeof getSessionDisplayName === 'function'
        ? getSessionDisplayName(s)
        : String(s.phoneNumber || s.sessionId || 'Session').trim();
      const secondary = typeof getSessionSecondaryDisplay === 'function'
        ? String(getSessionSecondaryDisplay(s) || '').trim()
        : '';
      const message = secondary
        ? `Delete session "${primary}" (${secondary})? This cannot be undone.`
        : `Delete session "${primary}"? This cannot be undone.`;
      if (!confirm(message)) return;
      await apiFetch('/api/admin/sessions/' + s.sessionId, { method: 'DELETE' });
      showToast('Session deleted'); d.close();
    }));
    el.appendChild(actRow);
  }

  async function loadPerms(el) {
    el.innerHTML = '<div style="color:var(--text-2);font-size:12px;margin-bottom:10px;">Users with access to this session.</div>';
    try {
      const r = await apiFetch('/api/session-permissions');
      const rd = await r.json();
      const perms = (rd.data || []).filter(p => p.session_id === sessionId);
      const addForm = document.createElement('div'); addForm.style.cssText = 'display:flex;gap:8px;margin-bottom:12px;flex-wrap:wrap;';
      const userInp = document.createElement('input'); userInp.type = 'text'; userInp.placeholder = 'Email, phone, name, or user ID';
      userInp.style.cssText = 'flex:1;min-width:100px;background:var(--bg-3);border:1px solid var(--bg-4);color:var(--text-1);border-radius:6px;padding:6px 10px;font-size:12px;';
      const roleSel = document.createElement('select'); roleSel.style.cssText = 'background:var(--bg-3);border:1px solid var(--bg-4);color:var(--text-1);border-radius:6px;padding:6px 10px;font-size:12px;';
      [
        { value: 'viewer', label: 'Viewer' },
        { value: 'user', label: 'User' },
        { value: 'manager', label: 'Manager' },
      ].forEach(({ value, label }) => {
        const o = document.createElement('option');
        o.value = value;
        o.textContent = label;
        roleSel.appendChild(o);
      });
      const addBtn = document.createElement('button'); addBtn.type = 'button';
      addBtn.className = 'btn-primary-sm';
      addBtn.textContent = 'Add';
      addBtn.onclick = async () => {
        const identity = userInp.value.trim();
        if (!identity) return showToast('Enter an email, phone, name, or user ID');
        try {
          const usersRes = await apiFetch('/api/users');
          const usersData = await usersRes.json();
          const targetUser = _findUserByIdentity(usersData.data || [], identity);
          if (!targetUser) return showToast('User "' + identity + '" not found');
          const r = await apiFetch('/api/session-permissions', { method: 'POST', body: JSON.stringify({ userId: targetUser.id, sessionId, role: roleSel.value }) });
          const rd = await r.json(); showToast(rd.success ? 'Added' : (rd.message || 'Failed'));
          if (rd.success) { userInp.value = ''; loadPerms(el); }
        } catch (e) { showToast('Error: ' + e.message); }
      };
      addForm.appendChild(userInp); addForm.appendChild(roleSel); addForm.appendChild(addBtn);
      el.appendChild(addForm);
      if (!perms.length) { el.insertAdjacentHTML('beforeend', '<div style="color:var(--text-2);font-size:12px;">No permissions set.</div>'); return; }
      perms.forEach(p => {
        const row = document.createElement('div'); row.style.cssText = 'display:flex;align-items:center;gap:8px;margin-bottom:5px;background:#131c21;border-radius:6px;padding:6px 10px;font-size:12px;';
        const label = p.name || p.email || p.phone || p.username || ('User #' + p.user_id);
        row.innerHTML = '<span style="color:var(--text-2);min-width:70px;">User ' + p.user_id + '</span><span style="color:var(--text-1);flex:1;">' + escapeHtml(label) + '</span><span style="color:#00a884;background:#1a3a2a;padding:1px 7px;border-radius:4px;font-size:11px;">' + p.role + '</span>';
        const del = document.createElement('button'); del.type = 'button';
        del.className = 'btn-danger-sm';
        del.textContent = 'Remove';
        del.onclick = async () => { await apiFetch('/api/session-permissions/' + p.user_id + '/' + p.session_id, { method: 'DELETE' }); loadPerms(el); };
        row.appendChild(del); el.appendChild(row);
      });
    } catch (e) { el.insertAdjacentHTML('beforeend', '<div style="color:#ef4444;font-size:12px;">' + e.message + '</div>'); }
  }

  async function loadLinks(el) {
    el.innerHTML = '<div style="color:var(--text-2);font-size:12px;margin-bottom:10px;">Magic links scoped to this session.</div>';
    if (!(typeof isMagicLinkLogin === 'function' ? isMagicLinkLogin() : !!window.MAGIC_MODE)) {
      const createBtn = document.createElement('button'); createBtn.type = 'button';
      createBtn.style.cssText = 'background:#00a884;border:none;color:#fff;border-radius:6px;padding:6px 14px;font-size:12px;cursor:pointer;margin-bottom:12px;';
      createBtn.innerHTML = '<i class="bi bi-plus me-1"></i>New Session Link';
      createBtn.onclick = async () => {
        const linkOptions = typeof promptLabelAndRole === 'function'
          ? await promptLabelAndRole(
            'Session link label',
            'e.g. Shared with support team...',
            '',
            typeof magicLinkRoleOptions === 'function' ? magicLinkRoleOptions({ groupScoped: false }) : null,
            true
          )
          : { label: await promptLabel('Session link label', 'e.g. Shared with support team...', ''), oneTime: true, role: 'viewer' };
        if (!linkOptions || linkOptions.label === null) return;
        const label = linkOptions.label;
        const expiresHoursStr = await promptLabel('Expires in hours (0 = never)', '168', '168');
        if (expiresHoursStr === null) return;
        const expiresHours = parseInt(expiresHoursStr || '168', 10);
        const rd = await apiFetch('/api/magic-links', {
          method: 'POST',
          body: JSON.stringify({ sessionId, label, role: linkOptions.role || 'viewer', expiresInMinutes: (expiresHours > 0 ? expiresHours * 60 : null), oneTime: linkOptions.oneTime }),
        }).then(r => r.json()).catch(() => ({ success: false, message: 'Network error' }));
        if (rd.success) { _showMagicLinkQrPopup(location.origin + '/app?token=' + rd.data.token, label || sessionPrimaryLabel || sessionId); loadLinks(el); }
        else showToast(rd.message || 'Failed', 'error');
      };
      el.appendChild(createBtn);
    }
    try {
      const r = await apiFetch('/api/magic-links'); const rd = await r.json();
      const links = (rd.data || []).filter(l => l.session_id === sessionId);
      if (!links.length) { el.insertAdjacentHTML('beforeend', '<div style="color:var(--text-2);font-size:12px;">No session links.</div>'); return; }
      links.forEach(l => {
        const row = document.createElement('div'); row.style.cssText = 'display:flex;align-items:center;gap:8px;margin-bottom:5px;background:#131c21;border-radius:6px;padding:6px 10px;font-size:12px;flex-wrap:wrap;';
        const exp = l.expires_at ? new Date(l.expires_at).toLocaleString() : 'Never';
        const displayLabel = typeof magicLinkDisplayLabel === 'function' ? magicLinkDisplayLabel(l, 'Unnamed') : (l.label || 'Unnamed');
        const roleLabel = typeof magicLinkRoleLabel === 'function' ? magicLinkRoleLabel(l.role) : (l.role || 'viewer');
        row.innerHTML = '<span style="color:var(--text-1);flex:1;">' + escapeHtml(displayLabel) + '</span><span style="color:var(--text-2);font-size:11px;">' + escapeHtml(roleLabel) + '</span><span style="color:var(--text-2);font-size:11px;">' + escapeHtml(exp) + '</span><span style="color:var(--text-2);font-size:11px;">' + (l.used_count || 0) + '/' + (l.max_uses === 0 ? '∞' : l.max_uses) + ' uses</span>';
        const cpBtn = document.createElement('button'); cpBtn.type = 'button';
        cpBtn.className = 'btn-neutral-xs';
        cpBtn.textContent = 'Copy URL';
        cpBtn.onclick = () => _showMagicLinkQrPopup(location.origin + '/app?token=' + l.token, displayLabel || sessionPrimaryLabel || sessionId);
        const delBtn = document.createElement('button'); delBtn.type = 'button';
        delBtn.className = 'btn-danger-sm';
        delBtn.textContent = 'Revoke';
        delBtn.onclick = async () => { await apiFetch('/api/magic-links/' + l.token, { method: 'DELETE' }); loadLinks(el); };
        row.appendChild(cpBtn); row.appendChild(delBtn); el.appendChild(row);
      });
    } catch (e) { el.insertAdjacentHTML('beforeend', '<div style="color:#ef4444;font-size:12px;">' + e.message + '</div>'); }
  }

  function loadLogs(el) { _adminSessionLogsOverlay(sessionId, el); }

  async function loadGroupAccess(el) {
    el.innerHTML = '<div style="color:var(--text-2);font-size:12px;margin-bottom:10px;">Restrict which WhatsApp groups each user can see in this session. Default (no entries) = access to all groups.</div>';
    // Fetch session permissions (users with access) and groups list
    let perms = [], groups = [];
    try {
      const [pr, gr] = await Promise.all([
        apiFetch('/api/session-permissions/' + encodeURIComponent(sessionId)).then(r => r.json()),
        apiFetch('/api/chats', { method: 'POST', body: JSON.stringify({ sessionId, type: 'group', limit: 200 }) }).then(r => r.json()),
      ]);
      perms = pr.data || [];
      groups = (gr.data || []).filter(c => c.id && c.id.includes('@g.us'));
    } catch {}
    if (!perms.length) {
      el.insertAdjacentHTML('beforeend', '<div style="color:var(--text-2);font-size:12px;">No users with session permissions. Add users in the Permissions tab first.</div>');
      return;
    }
    for (const p of perms) {
      const sec = document.createElement('div');
      sec.style.cssText = 'margin-bottom:16px;background:#131c21;border-radius:8px;padding:10px 12px;';
      const secHdr = document.createElement('div');
      secHdr.style.cssText = 'display:flex;align-items:center;gap:8px;margin-bottom:8px;';
      secHdr.innerHTML = `<span style="font-size:12px;font-weight:600;color:var(--text-1);">${escapeHtml(p.name || p.email || p.phone || p.username || ('User ' + p.user_id))}</span><span style="font-size:11px;color:var(--text-2);">(ID: ${p.user_id}, role: ${p.role})</span>`;
      sec.appendChild(secHdr);
      // Fetch current allowed groups for this user
      let allowed = [];
      try {
        const ar = await apiFetch(`/api/session-resource-access/${p.user_id}/${encodeURIComponent(sessionId)}?resourceType=group`);
        const ard = await ar.json(); allowed = ard.data || [];
      } catch {}
      const accessMode = document.createElement('div');
      accessMode.style.cssText = 'font-size:11px;color:var(--text-2);margin-bottom:6px;';
      accessMode.textContent = allowed.length ? `Restricted to ${allowed.length} group(s)` : 'Access: all groups';
      sec.appendChild(accessMode);
      if (groups.length) {
        const gsel = document.createElement('select');
        gsel.style.cssText = 'background:var(--bg-3);border:1px solid var(--bg-4);color:var(--text-1);border-radius:6px;padding:5px 8px;font-size:11px;flex:1;max-width:300px;';
        const defOpt = document.createElement('option'); defOpt.value = ''; defOpt.textContent = 'â€” Select group to add â€”';
        gsel.appendChild(defOpt);
        groups.forEach(g => {
          const o = document.createElement('option'); o.value = g.id;
          o.textContent = (g.name || g.id).slice(0, 50); gsel.appendChild(o);
        });
        const addGBtn = document.createElement('button'); addGBtn.type = 'button';
        addGBtn.style.cssText = 'background:#00a884;border:none;color:#fff;border-radius:6px;padding:5px 12px;font-size:11px;cursor:pointer;';
        addGBtn.textContent = 'Add';
        addGBtn.onclick = async () => {
          if (!gsel.value) return;
          await apiFetch('/api/session-resource-access', { method: 'POST', body: JSON.stringify({ userId: p.user_id, sessionId, resourceType: 'group', resourceId: gsel.value }) });
          loadGroupAccess(el);
        };
        const addRow = document.createElement('div'); addRow.style.cssText = 'display:flex;gap:6px;align-items:center;margin-bottom:6px;';
        addRow.appendChild(gsel); addRow.appendChild(addGBtn); sec.appendChild(addRow);
      }
      // List allowed groups
      if (allowed.length) {
        const listDiv = document.createElement('div'); listDiv.style.cssText = 'display:flex;flex-direction:column;gap:3px;margin-bottom:6px;';
        allowed.forEach(jid => {
          const g = groups.find(gr => gr.id === jid);
          const row = document.createElement('div'); row.style.cssText = 'display:flex;align-items:center;gap:6px;background:#1a2a30;border-radius:4px;padding:4px 8px;font-size:11px;';
          row.innerHTML = `<span style="color:var(--text-1);flex:1;">${(g?.name || jid).slice(0, 50)}</span>`;
          const rm = document.createElement('button'); rm.type = 'button';
          rm.style.cssText = 'background:rgba(220,38,38,0.1);border:1px solid rgba(220,38,38,0.3);color:#ef4444;border-radius:3px;padding:1px 6px;font-size:10px;cursor:pointer;';
          rm.textContent = 'Remove';
          rm.onclick = async () => { await apiFetch(`/api/session-resource-access/${p.user_id}/${encodeURIComponent(sessionId)}/group/${encodeURIComponent(jid)}`, { method: 'DELETE' }); loadGroupAccess(el); };
          row.appendChild(rm); listDiv.appendChild(row);
        });
        sec.appendChild(listDiv);
        const clearBtn = document.createElement('button'); clearBtn.type = 'button';
        clearBtn.style.cssText = 'background:var(--bg-3);border:1px solid var(--bg-4);color:var(--text-2);border-radius:5px;padding:3px 10px;font-size:11px;cursor:pointer;';
        clearBtn.textContent = 'Clear all (allow all groups)';
        clearBtn.onclick = async () => { await apiFetch(`/api/session-resource-access/${p.user_id}/${encodeURIComponent(sessionId)}/group`, { method: 'DELETE' }); loadGroupAccess(el); };
        sec.appendChild(clearBtn);
      }
      el.appendChild(sec);
    }
  }

  const loaders = { info: loadInfo, permissions: loadPerms, groups: loadGroupAccess, links: loadLinks, logs: loadLogs };
  STABS.forEach(t => { d.tabs[t.id].onclick = () => d.switchTab(t.id, loaders[t.id]); });
  d.switchTab('info', loadInfo);
}

// â”€â”€ Session logs inline viewer â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
async function _adminSessionLogsOverlay(sessionId, containerEl) {
  if (!containerEl) {
    const d = _adminDetailOverlay({ width: 860, title: '<i class="bi bi-journal-text" style="color:#00a884;margin-right:8px;"></i>Session Logs: ' + sessionId });
    d.addTab('api', 'API Logs', 'bi-code-slash');
    d.addTab('webhook', 'Webhook Logs', 'bi-send');
    function loadApi(el) { _adminSessionLogsOverlay(sessionId, el); }
    async function loadWebhook(el) {
      el.innerHTML = '<div style="color:var(--text-2);font-size:12px;">Loading...</div>';
      try {
        const r = await apiFetch('/api/logs/webhook?sessionId=' + encodeURIComponent(sessionId) + '&limit=50');
        const rd = await r.json(); el.innerHTML = '';
        const logs = rd.data || [];
        if (!logs.length) { el.innerHTML = '<div style="color:var(--text-2);font-size:12px;">No webhook logs.</div>'; return; }
        logs.forEach(lg => {
          const row = document.createElement('div'); row.className = 'log-entry-row';
          const statusColor = (lg.status_code >= 200 && lg.status_code < 300) ? '#00a884' : '#ef4444';
          row.innerHTML = '<span style="color:var(--text-2);min-width:130px;flex-shrink:0;">' + (lg.created_at ? new Date(lg.created_at).toLocaleString() : '') + '</span><span style="color:' + statusColor + ';min-width:35px;">' + (lg.status_code || 'â€”') + '</span><span style="color:var(--text-1);flex:1;word-break:break-all;">' + (lg.url || '') + '</span><span style="color:var(--text-2);">' + (lg.event || '') + '</span>';
          el.appendChild(row);
        });
      } catch (e) { el.innerHTML = '<div style="color:#ef4444;font-size:12px;">' + escapeHtml(e.message || 'Error') + '</div>'; }
    }
    d.tabs['api'].onclick = () => d.switchTab('api', loadApi);
    d.tabs['webhook'].onclick = () => d.switchTab('webhook', loadWebhook);
    d.switchTab('api', loadApi);
    return;
  }
  // Inline mode â€” populate containerEl with filter + clickable rows
  containerEl.innerHTML = '<div style="color:var(--text-2);font-size:12px;">Loading...</div>';
  try {
    const r = await apiFetch('/api/logs?sessionId=' + encodeURIComponent(sessionId) + '&limit=50');
    const rd = await r.json(); containerEl.innerHTML = '';
    const logs = rd.data || [];

    // Filter bar
    const filterRow = document.createElement('div');
    filterRow.style.cssText = 'display:flex;gap:6px;align-items:center;margin-bottom:8px;';
    const filterInput = document.createElement('input');
    filterInput.placeholder = 'Filter by path...';
    filterInput.style.cssText = 'flex:1;background:var(--bg-3);border:1px solid var(--bg-4);border-radius:6px;padding:5px 10px;color:var(--text-1);font-size:12px;box-sizing:border-box;';
    const clearBtn = document.createElement('button'); clearBtn.type = 'button';
    clearBtn.style.cssText = 'background:rgba(239,68,68,0.1);border:1px solid rgba(239,68,68,0.3);color:#ef4444;border-radius:5px;padding:4px 10px;font-size:11px;cursor:pointer;white-space:nowrap;';
    clearBtn.textContent = 'Clear Logs';
    clearBtn.onclick = async () => {
      if (!confirm('Clear all API logs for this session?')) return;
      await apiFetch('/api/logs/clear?sessionId=' + encodeURIComponent(sessionId), { method: 'DELETE' }).catch(() => null);
      _adminSessionLogsOverlay(sessionId, containerEl);
    };
    filterRow.appendChild(filterInput); filterRow.appendChild(clearBtn);
    containerEl.appendChild(filterRow);

    const listEl = document.createElement('div');
    containerEl.appendChild(listEl);

    function renderLogs(filter) {
      listEl.innerHTML = '';
      const filtered = filter ? logs.filter(lg => (lg.path || '').toLowerCase().includes(filter.toLowerCase())) : logs;
      if (!filtered.length) { listEl.innerHTML = '<div style="color:var(--text-2);font-size:12px;">No matching logs.</div>'; return; }
      filtered.forEach(lg => {
        const row = document.createElement('div'); row.className = 'log-entry-row';
        row.style.cursor = 'pointer';
        const statusColor = (lg.status >= 200 && lg.status < 300) ? '#00a884' : '#ef4444';
        const tsStr = lg.ts ? new Date(lg.ts).toLocaleString() : '';
        const sessBadge = lg.session_label ? `<span style="background:rgba(0,168,132,0.12);color:#00a884;border-radius:3px;padding:0 5px;font-size:10px;margin-left:4px;flex-shrink:0;">${escapeHtml(lg.session_label)}</span>` : '';
        row.innerHTML = '<span style="color:var(--text-2);min-width:130px;flex-shrink:0;">' + tsStr + '</span><span style="color:' + statusColor + ';min-width:35px;">' + (lg.status || 'â€”') + '</span><span style="color:var(--text-2);min-width:55px;">' + (lg.method || '') + '</span><span style="color:var(--text-1);flex:1;word-break:break-all;">' + (lg.path || '') + '</span>' + sessBadge;
        row.onmouseenter = () => { row.style.background = 'rgba(255,255,255,0.04)'; };
        row.onmouseleave = () => { row.style.background = ''; };
        row.onclick = () => openLogDetailPopup(lg, 'api');
        listEl.appendChild(row);
      });
    }
    filterInput.oninput = () => renderLogs(filterInput.value);
    renderLogs('');

    if (!logs.length) { listEl.innerHTML = '<div style="color:var(--text-2);font-size:12px;">No API logs for this session.</div>'; }
  } catch (e) { containerEl.innerHTML = '<div style="color:#ef4444;font-size:12px;">' + escapeHtml(e.message || 'Error') + '</div>'; }
}

// â”€â”€ User logs inline viewer â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
async function _adminUserLogsOverlay(userId, username, containerEl) {
  if (!containerEl) {
    const d = _adminDetailOverlay({ width: 860, title: '<i class="bi bi-journal-text" style="color:#00a884;margin-right:8px;"></i>User Logs: ' + (username || userId) });
    d.addTab('api', 'API Logs', 'bi-code-slash');
    function loadApi(el) { _adminUserLogsOverlay(userId, username, el); }
    d.tabs['api'].onclick = () => d.switchTab('api', loadApi);
    d.switchTab('api', loadApi);
    return;
  }
  containerEl.innerHTML = '<div style="color:var(--text-2);font-size:12px;">Loading...</div>';
  try {
    const r = await apiFetch('/api/logs?userId=' + encodeURIComponent(userId) + '&limit=50');
    const rd = await r.json(); containerEl.innerHTML = '';
    const logs = rd.data || [];

    // Filter bar
    const filterRow = document.createElement('div');
    filterRow.style.cssText = 'display:flex;gap:6px;align-items:center;margin-bottom:8px;';
    const filterInput = document.createElement('input');
    filterInput.placeholder = 'Filter by path...';
    filterInput.style.cssText = 'flex:1;background:var(--bg-3);border:1px solid var(--bg-4);border-radius:6px;padding:5px 10px;color:var(--text-1);font-size:12px;box-sizing:border-box;';
    const clearBtn = document.createElement('button'); clearBtn.type = 'button';
    clearBtn.style.cssText = 'background:rgba(239,68,68,0.1);border:1px solid rgba(239,68,68,0.3);color:#ef4444;border-radius:5px;padding:4px 10px;font-size:11px;cursor:pointer;white-space:nowrap;';
    clearBtn.textContent = 'Clear Logs';
    clearBtn.onclick = async () => {
      if (!confirm('Clear all API logs for this user?')) return;
      await apiFetch('/api/logs/clear?userId=' + encodeURIComponent(userId), { method: 'DELETE' }).catch(() => null);
      _adminUserLogsOverlay(userId, username, containerEl);
    };
    filterRow.appendChild(filterInput); filterRow.appendChild(clearBtn);
    containerEl.appendChild(filterRow);

    const listEl = document.createElement('div');
    containerEl.appendChild(listEl);

    function renderLogs(filter) {
      listEl.innerHTML = '';
      const filtered = filter ? logs.filter(lg => (lg.path || '').toLowerCase().includes(filter.toLowerCase())) : logs;
      if (!filtered.length) { listEl.innerHTML = '<div style="color:var(--text-2);font-size:12px;">No matching logs.</div>'; return; }
      filtered.forEach(lg => {
        const row = document.createElement('div'); row.className = 'log-entry-row';
        row.style.cursor = 'pointer';
        const statusColor = (lg.status >= 200 && lg.status < 300) ? '#00a884' : '#ef4444';
        const tsStr = lg.ts ? new Date(lg.ts).toLocaleString() : '';
        const sessBadge = lg.session_label ? `<span style="background:rgba(0,168,132,0.12);color:#00a884;border-radius:3px;padding:0 5px;font-size:10px;margin-left:4px;flex-shrink:0;">${escapeHtml(lg.session_label)}</span>` : '';
        row.innerHTML = '<span style="color:var(--text-2);min-width:130px;flex-shrink:0;">' + tsStr + '</span><span style="color:' + statusColor + ';min-width:35px;">' + (lg.status || 'â€”') + '</span><span style="color:var(--text-2);min-width:55px;">' + (lg.method || '') + '</span><span style="color:var(--text-1);flex:1;word-break:break-all;">' + (lg.path || '') + '</span>' + sessBadge;
        row.onmouseenter = () => { row.style.background = 'rgba(255,255,255,0.04)'; };
        row.onmouseleave = () => { row.style.background = ''; };
        row.onclick = () => openLogDetailPopup(lg, 'api');
        listEl.appendChild(row);
      });
    }
    filterInput.oninput = () => renderLogs(filterInput.value);
    renderLogs('');

    if (!logs.length) { listEl.innerHTML = '<div style="color:var(--text-2);font-size:12px;">No API logs for this user.</div>'; }
  } catch (e) { containerEl.innerHTML = '<div style="color:#ef4444;font-size:12px;">' + escapeHtml(e.message || 'Error') + '</div>'; }
}

// â”€â”€ Roles tab â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
async function _adminLoadRoles(bodyEl) {
  const MODULES = [
    { id: 'chat', label: 'Chat', caps: [
      { id: 'read_messages', label: 'Read messages' },
      { id: 'send_messages', label: 'Send messages' },
      { id: 'delete_messages', label: 'Delete messages' },
      { id: 'forward_messages', label: 'Forward messages' },
    ]},
    { id: 'contacts', label: 'Contacts', caps: [
      { id: 'view_contacts', label: 'View contacts' },
      { id: 'edit_contacts', label: 'Add / edit contacts' },
      { id: 'delete_contacts', label: 'Delete contacts' },
    ]},
    { id: 'groups', label: 'Groups', caps: [
      { id: 'view_groups', label: 'View groups' },
      { id: 'create_group', label: 'Create group' },
      { id: 'manage_group', label: 'Edit group settings' },
      { id: 'group_admin_actions', label: 'Admin actions (add/remove members)' },
    ]},
    { id: 'channels', label: 'Channels', caps: [
      { id: 'view_channels', label: 'View channels' },
      { id: 'follow_channels', label: 'Follow / unfollow' },
    ]},
    { id: 'tools', label: 'Tools', caps: [
      { id: 'broadcast', label: 'Broadcast messages' },
      { id: 'scheduled_messages', label: 'Scheduled messages' },
      { id: 'export_data', label: 'Export chats / media' },
    ]},
    { id: 'user', label: 'User', caps: [
      { id: 'edit_profile', label: 'Edit own profile' },
      { id: 'manage_sessions', label: 'Manage sessions' },
      { id: 'manage_api_keys', label: 'Manage API keys' },
      { id: 'create_magic_links', label: 'Create magic links' },
      { id: 'manage_links', label: 'Manage magic links' },
    ]},
    { id: 'settings', label: 'Settings', caps: [
      { id: 'manage_preferences', label: 'Edit preferences' },
      { id: 'manage_webhooks', label: 'Configure webhooks' },
    ]},
  ];

  const ROLES = [
    { id: 'viewer', label: 'Viewer', color: '#8696a0' },
    { id: 'user', label: 'User', color: '#00a884' },
    { id: 'moderator', label: 'Moderator', color: '#4d9de0' },
    { id: 'admin', label: 'Admin', color: '#e88c1d' },
    { id: 'super_admin', label: 'Super Admin', color: '#9333ea' },
  ];

  bodyEl.innerHTML = '<div style="color:var(--text-2);font-size:12px;padding:8px 0;">Loading...</div>';

  let perms = {};
  try {
    const res = await apiFetch('/api/role-permissions');
    const d = await res.json();
    if (!d.success) throw new Error(d.message || 'Failed');
    perms = d.data || {};
  } catch (e) {
    bodyEl.innerHTML = `<div style="color:#ef4444;font-size:12px;">Failed to load permissions: ${escapeHtml(e.message)}</div>`;
    return;
  }

  // Deep clone into local state
  const localPerms = {};
  ROLES.forEach(r => {
    localPerms[r.id] = {};
    MODULES.forEach(m => m.caps.forEach(c => {
      localPerms[r.id][c.id] = (perms[r.id] && perms[r.id][c.id] !== undefined) ? perms[r.id][c.id] : 0;
    }));
  });

  bodyEl.innerHTML = '';

  // â”€â”€ Inner sub-tabs: Capabilities / API Explorer â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
  const subTabBar = document.createElement('div');
  subTabBar.style.cssText = 'display:flex;gap:6px;margin-bottom:16px;border-bottom:1px solid var(--bg-3);padding-bottom:2px;';
  const capSubBtn = document.createElement('button'); capSubBtn.type = 'button';
  capSubBtn.style.cssText = 'background:none;border:none;border-bottom:2px solid #00a884;color:#00a884;font-size:12px;font-weight:600;cursor:pointer;padding:6px 14px;';
  capSubBtn.textContent = 'Capabilities';
  const apiSubBtn = document.createElement('button'); apiSubBtn.type = 'button';
  apiSubBtn.style.cssText = 'background:none;border:none;border-bottom:2px solid transparent;color:var(--text-2);font-size:12px;cursor:pointer;padding:6px 14px;';
  apiSubBtn.textContent = 'API Explorer';
  subTabBar.appendChild(capSubBtn); subTabBar.appendChild(apiSubBtn);
  bodyEl.appendChild(subTabBar);

  const capContainer = document.createElement('div');
  bodyEl.appendChild(capContainer);
  const apiContainer = document.createElement('div');
  apiContainer.style.display = 'none';
  bodyEl.appendChild(apiContainer);

  function switchSubTab(tab) {
    if (tab === 'capabilities') {
      capSubBtn.style.borderBottomColor = '#00a884'; capSubBtn.style.color = '#00a884';
      apiSubBtn.style.borderBottomColor = 'transparent'; apiSubBtn.style.color = 'var(--text-2)';
      capContainer.style.display = ''; apiContainer.style.display = 'none';
    } else {
      apiSubBtn.style.borderBottomColor = '#00a884'; apiSubBtn.style.color = '#00a884';
      capSubBtn.style.borderBottomColor = 'transparent'; capSubBtn.style.color = 'var(--text-2)';
      capContainer.style.display = 'none'; apiContainer.style.display = '';
      if (!apiContainer.dataset.loaded) { apiContainer.dataset.loaded = '1'; _buildApiExplorer(apiContainer, perms, ROLES); }
    }
  }
  capSubBtn.onclick = () => switchSubTab('capabilities');
  apiSubBtn.onclick = () => switchSubTab('api');

  // Module tab bar (inside capContainer)
  const modTabBar = document.createElement('div');
  modTabBar.style.cssText = 'display:flex;gap:4px;flex-wrap:wrap;margin-bottom:14px;';
  let activeModule = MODULES[0].id;

  const tableWrap = document.createElement('div');
  tableWrap.style.cssText = 'overflow-x:auto;';
  capContainer.appendChild(modTabBar);
  capContainer.appendChild(tableWrap);

  function renderModuleTable(moduleId) {
    activeModule = moduleId;
    // Update tab styles
    modTabBar.querySelectorAll('button[data-mod]').forEach(b => {
      const active = b.dataset.mod === moduleId;
      b.style.background = active ? '#00a884' : 'var(--bg-3)';
      b.style.color = active ? '#111b21' : 'var(--text-1)';
      b.style.borderColor = active ? '#00a884' : 'var(--bg-4)';
    });

    const mod = MODULES.find(m => m.id === moduleId);
    if (!mod) return;

    tableWrap.innerHTML = '';
    const table = document.createElement('table');
    table.style.cssText = 'width:100%;border-collapse:collapse;';

    // Header row
    const thead = document.createElement('thead');
    const htr = document.createElement('tr');
    const thCap = document.createElement('th');
    thCap.style.cssText = 'text-align:left;padding:8px 10px;color:var(--text-2);font-size:12px;font-weight:500;width:45%;border-bottom:1px solid var(--bg-3);';
    thCap.textContent = 'Capability';
    htr.appendChild(thCap);
    ROLES.forEach(role => {
      const th = document.createElement('th');
      th.style.cssText = 'text-align:center;padding:8px 6px;border-bottom:1px solid var(--bg-3);';
      const badge = document.createElement('span');
      badge.style.cssText = `background:${role.color}22;color:${role.color};border:1px solid ${role.color}44;border-radius:6px;padding:2px 8px;font-size:11px;font-weight:600;white-space:nowrap;`;
      badge.textContent = role.label;
      th.appendChild(badge);
      htr.appendChild(th);
    });
    thead.appendChild(htr);
    table.appendChild(thead);

    const tbody = document.createElement('tbody');
    mod.caps.forEach((cap, idx) => {
      const tr = document.createElement('tr');
      tr.style.background = idx % 2 === 0 ? 'var(--bg-0)' : 'var(--bg-1)';
      const tdLabel = document.createElement('td');
      tdLabel.style.cssText = 'padding:10px 10px;font-size:13px;color:var(--text-1);';
      tdLabel.textContent = cap.label;
      tr.appendChild(tdLabel);
      ROLES.forEach(role => {
        const td = document.createElement('td');
        td.style.cssText = 'text-align:center;padding:8px 6px;';
        const chk = document.createElement('input');
        chk.type = 'checkbox';
        chk.style.cssText = 'accent-color:#00a884;width:16px;height:16px;cursor:pointer;';
        chk.checked = localPerms[role.id][cap.id] === 1;
        if (role.id === 'viewer' && cap.id === 'create_magic_links') {
          chk.disabled = true;
          chk.title = 'Magic link logins can never create links';
          chk.style.opacity = '0.4';
          chk.style.cursor = 'not-allowed';
        }
        chk.onchange = async () => {
          localPerms[role.id][cap.id] = chk.checked ? 1 : 0;
          try {
            const res = await apiFetch('/api/role-permissions', {
              method: 'PUT',
              body: JSON.stringify({ role: role.id, capability: cap.id, allowed: chk.checked ? 1 : 0 }),
            });
            const d = await res.json();
            if (d.success) {
              showToast('Saved');
            } else {
              chk.checked = !chk.checked;
              localPerms[role.id][cap.id] = chk.checked ? 1 : 0;
              showToast('Error: ' + (d.message || 'Failed'));
            }
          } catch {
            chk.checked = !chk.checked;
            localPerms[role.id][cap.id] = chk.checked ? 1 : 0;
            showToast('Error saving permission');
          }
        };
        td.appendChild(chk);
        tr.appendChild(td);
      });
      tbody.appendChild(tr);
    });
    table.appendChild(tbody);
    tableWrap.appendChild(table);
  }

  // Build module tab buttons
  MODULES.forEach(mod => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.dataset.mod = mod.id;
    btn.style.cssText = 'background:var(--bg-3);border:1px solid var(--bg-4);color:var(--text-1);border-radius:6px;padding:5px 12px;font-size:12px;cursor:pointer;';
    btn.textContent = mod.label;
    btn.onclick = () => renderModuleTable(mod.id);
    modTabBar.appendChild(btn);
  });

  // Show first module
  renderModuleTable(MODULES[0].id);
}

// â”€â”€ API Explorer (sub-tab of Roles) â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
function _buildApiExplorer(containerEl, perms, ROLES) {
  const API_MODULES = [
    { tag: 'Sessions', endpoints: [
      { method: 'GET', path: '/sessions', cap: 'manage_sessions', label: 'List sessions' },
      { method: 'POST', path: '/sessions/:id/connect', cap: 'manage_sessions', label: 'Connect session' },
      { method: 'DELETE', path: '/sessions/:id', cap: 'manage_sessions', label: 'Delete session' },
    ]},
    { tag: 'Messaging', endpoints: [
      { method: 'POST', path: '/send', cap: 'send_messages', label: 'Send message' },
      { method: 'POST', path: '/chats/messages/delete', cap: 'delete_messages', label: 'Delete message' },
      { method: 'POST', path: '/chats/messages/forward', cap: 'forward_messages', label: 'Forward message' },
    ]},
    { tag: 'Chat History', endpoints: [
      { method: 'POST', path: '/chats', cap: 'read_messages', label: 'List chats' },
      { method: 'POST', path: '/chats/messages', cap: 'read_messages', label: 'Get messages' },
      { method: 'POST', path: '/chats/info', cap: 'read_messages', label: 'Get chat info' },
    ]},
    { tag: 'Contacts', endpoints: [
      { method: 'POST', path: '/contacts', cap: 'view_contacts', label: 'List contacts' },
      { method: 'POST', path: '/contacts/upsert', cap: 'edit_contacts', label: 'Add/edit contact' },
      { method: 'DELETE', path: '/contacts', cap: 'delete_contacts', label: 'Delete contact' },
    ]},
    { tag: 'Groups', endpoints: [
      { method: 'POST', path: '/groups', cap: 'view_groups', label: 'List groups' },
      { method: 'POST', path: '/groups/create', cap: 'create_group', label: 'Create group' },
      { method: 'POST', path: '/groups/update', cap: 'manage_group', label: 'Update group' },
      { method: 'POST', path: '/groups/participants', cap: 'group_admin_actions', label: 'Update participants' },
    ]},
    { tag: 'Bulk Messaging', endpoints: [
      { method: 'POST', path: '/bulk/send', cap: 'broadcast', label: 'Bulk send' },
    ]},
  ];

  const methodColors = { GET: '#22c55e', POST: '#3b82f6', DELETE: '#ef4444', PUT: '#f97316' };

  // Header with Swagger link
  const hdr = document.createElement('div');
  hdr.style.cssText = 'display:flex;align-items:center;justify-content:space-between;margin-bottom:14px;';
  const hdrTitle = document.createElement('div');
  hdrTitle.style.cssText = 'font-size:13px;font-weight:600;color:var(--text-1);';
  hdrTitle.textContent = 'API Reference by Role';
  const swaggerLink = document.createElement('a');
  swaggerLink.href = '/api-docs';
  swaggerLink.target = '_blank';
  swaggerLink.style.cssText = 'font-size:11px;color:#00a884;text-decoration:none;border:1px solid rgba(0,168,132,0.4);border-radius:5px;padding:3px 9px;';
  swaggerLink.textContent = 'Open Swagger UI';
  hdr.appendChild(hdrTitle); hdr.appendChild(swaggerLink);
  containerEl.appendChild(hdr);

  // Helper: find minimum role with this capability allowed
  function minRoleFor(cap) {
    const order = ['viewer', 'user', 'moderator', 'admin', 'super_admin'];
    for (const rid of order) {
      if (perms[rid] && perms[rid][cap] === 1) return rid;
    }
    return null;
  }

  API_MODULES.forEach(mod => {
    const section = document.createElement('div');
    section.style.cssText = 'margin-bottom:12px;border:1px solid var(--bg-3);border-radius:8px;overflow:hidden;';

    const secHdr = document.createElement('div');
    secHdr.style.cssText = 'display:flex;align-items:center;justify-content:space-between;padding:8px 12px;background:var(--bg-1);cursor:pointer;user-select:none;';
    const secTitle = document.createElement('span');
    secTitle.style.cssText = 'font-size:12px;font-weight:600;color:var(--text-1);';
    secTitle.textContent = mod.tag;
    const chevron = document.createElement('i');
    chevron.className = 'bi bi-chevron-up';
    chevron.style.cssText = 'font-size:11px;color:var(--text-2);transition:transform 0.2s;';
    secHdr.appendChild(secTitle); secHdr.appendChild(chevron);

    const tableWrap = document.createElement('div');
    tableWrap.style.cssText = 'overflow-x:auto;';
    const table = document.createElement('table');
    table.style.cssText = 'width:100%;border-collapse:collapse;';
    const thead = document.createElement('thead');
    const hRow = document.createElement('tr');
    ['Method', 'Path', 'Capability', 'Min. Role'].forEach(h => {
      const th = document.createElement('th');
      th.style.cssText = 'text-align:left;padding:6px 10px;color:var(--text-2);font-size:11px;font-weight:500;border-bottom:1px solid var(--bg-3);background:var(--bg-0);';
      th.textContent = h;
      hRow.appendChild(th);
    });
    thead.appendChild(hRow); table.appendChild(thead);
    const tbody = document.createElement('tbody');
    mod.endpoints.forEach((ep, idx) => {
      const tr = document.createElement('tr');
      tr.style.background = idx % 2 === 0 ? 'var(--bg-0)' : 'var(--bg-1)';
      const methodColor = methodColors[ep.method] || '#8696a0';
      const minRole = minRoleFor(ep.cap);
      const minRoleData = ROLES.find(r => r.id === minRole);
      const minRoleLabel = minRoleData ? `<span style="background:${minRoleData.color}22;color:${minRoleData.color};border:1px solid ${minRoleData.color}44;border-radius:4px;padding:1px 7px;font-size:11px;">${minRoleData.label}</span>` : '<span style="color:var(--text-2);font-size:11px;">-</span>';
      tr.innerHTML = `<td style="padding:7px 10px;"><span style="background:${methodColor}22;color:${methodColor};border:1px solid ${methodColor}44;border-radius:4px;padding:1px 7px;font-size:11px;font-weight:600;">${ep.method}</span></td><td style="padding:7px 10px;font-size:12px;color:var(--text-1);font-family:monospace;">${escapeHtml(ep.path)}</td><td style="padding:7px 10px;font-size:12px;color:var(--text-2);">${escapeHtml(ep.cap)}</td><td style="padding:7px 10px;">${minRoleLabel}</td>`;
      tbody.appendChild(tr);
    });
    table.appendChild(tbody);
    tableWrap.appendChild(table);

    let expanded = true;
    secHdr.onclick = () => {
      expanded = !expanded;
      tableWrap.style.display = expanded ? '' : 'none';
      chevron.style.transform = expanded ? '' : 'rotate(180deg)';
    };

    section.appendChild(secHdr);
    section.appendChild(tableWrap);
    containerEl.appendChild(section);
  });
}

// â”€â”€ About tab (formerly System) â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
async function _adminLoadAbout(bodyEl) {
  bodyEl.innerHTML = '<div style="color:var(--text-2);font-size:12px;">Loading...</div>';
  try {
    const configRes = await apiFetch('/api/config').then(r => r.json()).catch(() => ({}));
    bodyEl.innerHTML = '';

    // Server config (read-only)
    const s2 = _adminDetailSection('Server Configuration');
    const config = configRes.data || configRes || {};
    const configKeys = ['PORT', 'CORS_ORIGIN', 'LOCAL_MEDIA', 'DELETE_CONTACTS', 'SESSION_CLEANUP_DAYS', 'USER_CLEANUP_DAYS', 'MEDIA_CLEANUP_DAYS', 'LOG_RETENTION_DAYS'];
    configKeys.forEach(k => {
      const val = config[k] != null ? String(config[k]) : '-';
      s2.appendChild(_adminDetailRow(k, val));
    });
    bodyEl.appendChild(s2);
  } catch (e) {
    bodyEl.innerHTML = '<div style="color:#ef4444;font-size:12px;">' + escapeHtml(e.message || 'Error') + '</div>';
  }
}

// â”€â”€ System tab (settings) â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
async function _adminLoadSystemSettings(bodyEl) {
  bodyEl.innerHTML = '<div style="color:var(--text-2);font-size:12px;">Loading...</div>';
  try {
    const [configRes, systemSettingsRes] = await Promise.all([
      apiFetch('/api/config').then(r => r.json()).catch(() => ({})),
      apiFetch('/api/system-settings').then(r => r.json()).catch(() => ({})),
    ]);
    bodyEl.innerHTML = '';

    const settings = systemSettingsRes.data || {};

    // Rate limiter toggle
    const s1 = _adminDetailSection('Messaging Controls');
    const throttleRow = document.createElement('div');
    throttleRow.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;';
    const throttleInfo = document.createElement('div');
    throttleInfo.innerHTML = '<div style="color:var(--text-1);font-size:12px;font-weight:600;">Disable send rate limiter</div><div style="color:var(--text-2);font-size:11px;margin-top:2px;">Turns off the WhatsApp send gap and the soft /api throttle so admins can send instantly.</div>';
    const throttleActions = document.createElement('div');
    throttleActions.style.cssText = 'display:flex;align-items:center;gap:8px;';
    const throttleToggle = document.createElement('input');
    throttleToggle.type = 'checkbox';
    throttleToggle.checked = !!settings.disable_send_rate_limit;
    throttleToggle.style.cssText = 'width:18px;height:18px;accent-color:#00a884;cursor:pointer;';
    const throttleSave = document.createElement('button');
    throttleSave.type = 'button';
    throttleSave.className = 'btn-primary-sm';
    throttleSave.textContent = 'Save';
    throttleSave.onclick = async () => {
      throttleSave.disabled = true;
      try {
        const res = await apiFetch('/api/system-settings', {
          method: 'PATCH',
          body: JSON.stringify({ disable_send_rate_limit: throttleToggle.checked }),
        });
        const data = await res.json();
        showToast(data.success ? 'Messaging controls updated' : (data.message || 'Failed'));
      } catch (e) {
        showToast(e.message || 'Failed');
      }
      throttleSave.disabled = false;
    };
    throttleActions.appendChild(throttleToggle);
    throttleActions.appendChild(throttleSave);
    throttleRow.appendChild(throttleInfo);
    throttleRow.appendChild(throttleActions);
    s1.appendChild(throttleRow);
    bodyEl.appendChild(s1);

    // Cleanup settings (read-only from ENV)
    const config = configRes.data || configRes || {};
    const s2 = _adminDetailSection('Cleanup Settings');
    const cleanupNote = document.createElement('div');
    cleanupNote.style.cssText = 'font-size:11px;color:var(--text-2);margin-bottom:8px;';
    cleanupNote.textContent = 'Set via environment variables';
    s2.appendChild(cleanupNote);
    const cleanupKeys = ['SESSION_CLEANUP_DAYS', 'USER_CLEANUP_DAYS', 'MEDIA_CLEANUP_DAYS', 'LOG_RETENTION_DAYS'];
    const cleanupLabels = { SESSION_CLEANUP_DAYS: 'Session Cleanup Days', USER_CLEANUP_DAYS: 'User Cleanup Days', MEDIA_CLEANUP_DAYS: 'Media Cleanup Days', LOG_RETENTION_DAYS: 'Log Retention Days' };
    cleanupKeys.forEach(k => {
      const val = config[k] != null ? String(config[k]) : '-';
      s2.appendChild(_adminDetailRow(cleanupLabels[k] || k, val));
    });
    bodyEl.appendChild(s2);

    // Maintenance
    const s3 = _adminDetailSection('Maintenance');
    const actRow = document.createElement('div'); actRow.style.cssText = 'display:flex;gap:8px;flex-wrap:wrap;';
    actRow.appendChild((() => {
      const b = document.createElement('button'); b.type = 'button';
      b.style.cssText = 'border-radius:6px;padding:6px 14px;font-size:12px;cursor:pointer;background:rgba(251,146,60,0.1);border:1px solid rgba(251,146,60,0.3);color:#fb923c;';
      b.textContent = 'Clear Webhook Logs';
      b.onclick = async () => {
        if (!confirm('Clear all webhook logs?')) return;
        const r = await apiFetch('/api/logs/webhook', { method: 'DELETE' }).catch(() => null);
        showToast(r ? 'Cleared' : 'Failed or endpoint not available');
      };
      return b;
    })());
    s3.appendChild(actRow); bodyEl.appendChild(s3);
  } catch (e) {
    bodyEl.innerHTML = '<div style="color:#ef4444;font-size:12px;">' + escapeHtml(e.message || 'Error') + '</div>';
  }
}
