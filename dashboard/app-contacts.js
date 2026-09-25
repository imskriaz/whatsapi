let _contactsShowHidden = false;
let _contactHighlightJid = null; // JID to scroll-to and highlight after contacts load
let _contactsCurrentSearch = '';
let _contactsType = 'saved';
let _contactsOffset = 0;
let _contactsHasMore = false;
const CONTACTS_PAGE_SIZE = 50;

function invalidateContactBrowserCaches() {
  if (typeof invalidateApiResponseCache !== 'function') return;
  invalidateApiResponseCache({
    sessionId: state.activeSessionId || null,
    families: ['contacts', 'contacts-profile', 'chat-info', 'chats'],
  }).catch(() => {});
}

function _contactIdentityAliases(contactOrJid) {
  if (typeof _collectIdentityAliases === 'function') return _collectIdentityAliases(contactOrJid);
  const source = typeof contactOrJid === 'string' ? { jid: contactOrJid } : (contactOrJid || {});
  const aliases = new Set();
  [
    source.jid,
    source.id,
    source.pnJid,
    source.lid,
  ].forEach((value) => {
    const normalized = typeof _normalizeJid === 'function'
      ? _normalizeJid(String(value || ''))
      : String(value || '');
    if (!normalized) return;
    aliases.add(normalized);
  });
  [
    source.pn,
    source.phone,
    source.phoneNumber,
  ].forEach((value) => {
    const digits = String(value || '').replace(/@.*/, '').replace(/^\+/, '').replace(/\D/g, '');
    if (!digits) return;
    aliases.add(digits);
    aliases.add(`${digits}@s.whatsapp.net`);
  });
  return [...aliases];
}

function updateCachedContactName(contactOrJid, nextName) {
  const cleanName = String(nextName || '').trim();
  if (!cleanName) return;
  const rawJid = typeof contactOrJid === 'string'
    ? contactOrJid
    : (contactOrJid?.jid || contactOrJid?.id || (((contactOrJid?.pn || contactOrJid?.phone || '') + '@s.whatsapp.net')));
  const normalizedJid = typeof _normalizeJid === 'function' ? _normalizeJid(String(rawJid || '')) : String(rawJid || '');
  const phoneDigits = typeof _extractIdentityPhone === 'function'
    ? _extractIdentityPhone(contactOrJid?.pn, contactOrJid?.phone, contactOrJid?.phoneNumber, normalizedJid)
    : normalizedJid.replace(/@.*/, '').replace(/^\+/, '').replace(/\D/g, '');

  const applyName = (item) => {
    if (!item) return;
    item.name = cleanName;
    item.display_name = cleanName;
    item.displayName = cleanName;
    item.displayNameRank = 100;
    item.display_name_rank = 100;
    item.nameSource = item.nameSource || 'dashboard-contact';
    item.notify_name = item.notify_name || cleanName;
  };

  (state.contacts || []).forEach((item) => {
    const itemJid = typeof _normalizeJid === 'function'
      ? _normalizeJid(String(item?.jid || item?.id || ''))
      : String(item?.jid || item?.id || '');
    const itemPhone = typeof _extractIdentityPhone === 'function'
      ? _extractIdentityPhone(item?.pn, item?.phone, item?.phoneNumber, itemJid)
      : String(item?.pn || item?.phone || itemJid || '').replace(/@.*/, '').replace(/^\+/, '').replace(/\D/g, '');
    if ((normalizedJid && itemJid === normalizedJid) || (phoneDigits && itemPhone === phoneDigits)) {
      applyName(item);
    }
  });

  if (state.contactsByJid?.has(normalizedJid)) applyName(state.contactsByJid.get(normalizedJid));
  if (phoneDigits && state.contactsByPhone?.has(phoneDigits)) applyName(state.contactsByPhone.get(phoneDigits));

  (state.chats || []).forEach((chat) => {
    const chatJid = typeof _normalizeJid === 'function'
      ? _normalizeJid(String(chat?.id || ''))
      : String(chat?.id || '');
    const chatPhone = typeof _extractIdentityPhone === 'function'
      ? _extractIdentityPhone(chat?.phone, chat?.pn, chatJid)
      : String(chat?.phone || chatJid || '').replace(/@.*/, '').replace(/^\+/, '').replace(/\D/g, '');
    if ((normalizedJid && chatJid === normalizedJid) || (phoneDigits && chatPhone === phoneDigits)) {
      chat.name = cleanName;
    }
  });

  if (typeof clearDisplayNameCache === 'function') clearDisplayNameCache();
  invalidateContactBrowserCaches();
}

function updateCachedContactHidden(contactOrJid, hidden) {
  const aliases = new Set(_contactIdentityAliases(contactOrJid));
  const matchesAlias = (item) => _contactIdentityAliases(item).some((alias) => aliases.has(alias));
  (state.contacts || []).forEach((item) => {
    if (matchesAlias(item)) item.isHidden = !!hidden;
  });
  invalidateContactBrowserCaches();
}

function removeCachedContact(contactOrJid) {
  const aliases = new Set(_contactIdentityAliases(contactOrJid));
  const matchesAlias = (item) => _contactIdentityAliases(item).some((alias) => aliases.has(alias));

  state.contacts = (state.contacts || []).filter((item) => !matchesAlias(item));

  if (state.contactsByJid instanceof Map) {
    for (const [key, value] of [...state.contactsByJid.entries()]) {
      if (matchesAlias(value) || aliases.has(key)) state.contactsByJid.delete(key);
    }
  }
  if (state.contactsByLid instanceof Map) {
    for (const [key, value] of [...state.contactsByLid.entries()]) {
      if (matchesAlias(value) || aliases.has(key)) state.contactsByLid.delete(key);
    }
  }
  if (state.contactsByPhone instanceof Map) {
    for (const [key, value] of [...state.contactsByPhone.entries()]) {
      if (matchesAlias(value) || aliases.has(key)) state.contactsByPhone.delete(key);
    }
  }

  if (typeof clearDisplayNameCache === 'function') clearDisplayNameCache();
  invalidateContactBrowserCaches();
}

function getContactDisplayName(contact) {
  if (!contact) return '';
  const rawJid = contact.jid || (((contact.pn || contact.phone || '') + '@s.whatsapp.net'));
  const resolved = typeof resolveContactDisplayName === 'function' ? resolveContactDisplayName(rawJid) : '';
  const directName = window.WhatsApiIdentity?.pickDisplayName ? window.WhatsApiIdentity.pickDisplayName(contact) : '';
  const resolvedLooksLikeFallback = !resolved || resolved.includes('@') || /^\+?\d{7,}$/.test(String(resolved).trim());
  return directName
    || (!resolvedLooksLikeFallback ? resolved : '')
    || (typeof identityFallbackLabel === 'function' ? identityFallbackLabel(rawJid || contact.phone || contact.pn) : '')
    || (contact.pn ? `+${contact.pn}` : '')
    || (contact.phone ? `+${contact.phone}` : '')
    || 'Unknown';
}

function getContactEditableName(contact) {
  if (!contact) return '';
  const directName = window.WhatsApiIdentity?.pickDisplayName ? window.WhatsApiIdentity.pickDisplayName(contact) : (contact.name || contact.display_name || contact.displayName || '');
  const clean = String(directName || '').trim();
  if (!clean) return '';
  if (clean.includes('@')) return '';
  if (/^\+?\d{7,}$/.test(clean)) return '';
  return clean;
}

async function loadContactsPanel() {
  const panel = document.getElementById('contactsPanel');
  if (!panel) return;
  if (!state.activeSessionId) {
    panel.innerHTML = '<div class="sidebar-empty px-4 py-3">No session selected.</div>';
    return;
  }
  panel.innerHTML = `
    <div style="padding:10px 12px 6px;flex-shrink:0;">
      <div style="position:relative;margin-bottom:7px;">
        <i class="bi bi-search" style="position:absolute;left:10px;top:50%;transform:translateY(-50%);color:#9ca3af;font-size:14px;pointer-events:none;"></i>
        <input id="contactSearchInput" placeholder="Search by name or phone…" style="width:100%;padding:8px 10px 8px 34px;background:var(--bg-3);border:none;outline:none;border-radius:8px;color:var(--text-1);font-size:13px;box-sizing:border-box;" />
      </div>
      <div style="display:flex;gap:6px;align-items:center;">
        <select id="contactTypeFilter" title="Filter by contact type" style="flex:1;min-width:0;background:var(--bg-3);border:1px solid var(--bg-4);border-radius:8px;padding:6px 10px;color:var(--text-1);cursor:pointer;font-size:13px;outline:none;">
          <option value="saved">Saved</option>
          <option value="all">All</option>
          <option value="personal">Personal</option>
          <option value="business">Business</option>
          <option value="unknown">Unsaved</option>
        </select>
        <button id="btnToggleHidden" type="button" title="Show hidden contacts" style="background:var(--bg-3);border:1px solid var(--bg-4);border-radius:8px;padding:6px 10px;color:var(--text-2);cursor:pointer;flex-shrink:0;font-size:13px;"><i class="bi bi-eye-slash"></i></button>
        <button id="btnIdentityHealth" type="button" title="Contact identity health" style="background:var(--bg-3);border:1px solid var(--bg-4);border-radius:8px;padding:6px 10px;color:var(--text-1);cursor:pointer;flex-shrink:0;font-size:13px;"><i class="bi bi-shield-check"></i></button>
        <button id="btnAddContact" type="button" title="Add Contact" style="background:var(--bg-3);border:1px solid var(--bg-4);border-radius:8px;padding:6px 10px;color:var(--text-1);cursor:pointer;flex-shrink:0;font-size:13px;"><i class="bi bi-person-plus"></i></button>
        <button id="btnExportContacts" type="button" title="Export CSV" style="background:var(--bg-3);border:1px solid var(--bg-4);border-radius:8px;padding:6px 10px;color:var(--text-1);cursor:pointer;flex-shrink:0;font-size:13px;"><i class="bi bi-download"></i></button>
        <button id="btnImportContacts" type="button" title="Import CSV" style="background:var(--bg-3);border:1px solid var(--bg-4);border-radius:8px;padding:6px 10px;color:var(--text-1);cursor:pointer;flex-shrink:0;font-size:13px;"><i class="bi bi-upload"></i></button>
        <button id="btnSyncOptions" type="button" title="Sync options — Google Sheets, Google Contacts, API" style="background:var(--bg-3);border:1px solid var(--bg-4);border-radius:8px;padding:6px 10px;color:var(--text-1);cursor:pointer;flex-shrink:0;font-size:13px;"><i class="bi bi-cloud-arrow-down"></i></button>
        <input id="fileInputImportContacts" type="file" accept=".csv,text/csv" style="display:none;">
      </div>
    </div>
    <div id="contactListBody" style="flex:1;overflow-y:auto;min-height:0;"></div>
  `;
  const input = panel.querySelector('#contactSearchInput');
  const exportBtn = panel.querySelector('#btnExportContacts');
  const addBtn = panel.querySelector('#btnAddContact');
  const toggleHiddenBtn = panel.querySelector('#btnToggleHidden');
  const typeFilter = panel.querySelector('#contactTypeFilter');
  if (typeFilter) {
    typeFilter.value = _contactsType;
    typeFilter.onchange = () => {
      _contactsType = typeFilter.value;
      fetchContactsList(input?.value?.trim() || '');
    };
  }
  let _timer;
  input.addEventListener('input', () => {
    clearTimeout(_timer);
    _timer = setTimeout(() => fetchContactsList(input.value.trim()), 250);
  });
  if (exportBtn) exportBtn.onclick = () => exportContactsCSV();
  if (addBtn) addBtn.onclick = () => openAddContactOverlay();
  const identityHealthBtn = panel.querySelector('#btnIdentityHealth');
  if (identityHealthBtn) identityHealthBtn.onclick = () => openIdentityHealthOverlay();
  if (toggleHiddenBtn) {
    function _updateHiddenBtn() {
      toggleHiddenBtn.title = _contactsShowHidden ? 'Hide hidden contacts' : 'Show hidden contacts';
      toggleHiddenBtn.querySelector('i').className = _contactsShowHidden ? 'bi bi-eye' : 'bi bi-eye-slash';
      toggleHiddenBtn.style.color = _contactsShowHidden ? '#00a884' : 'var(--text-2)';
    }
    _updateHiddenBtn();
    toggleHiddenBtn.onclick = () => {
      _contactsShowHidden = !_contactsShowHidden;
      _updateHiddenBtn();
      fetchContactsList(input?.value?.trim() || '');
    };
  }
  const importBtn = panel.querySelector('#btnImportContacts');
  const importInput = panel.querySelector('#fileInputImportContacts');

  if (window.MAGIC_MODE) {
    // Magic-link sessions are view-only: disable contact management actions.
    if (addBtn) addBtn.style.display = 'none';
    if (importBtn) importBtn.style.display = 'none';
    // Export is read-only, so keep it visible.
  }

  if (importBtn && importInput) {
    importBtn.onclick = () => importInput.click();
    importInput.addEventListener('change', () => {
      const file = importInput.files[0];
      importInput.value = '';
      if (file) importContactsCSV(file);
    });
  }
  const syncOptionsBtn = panel.querySelector('#btnSyncOptions');
  if (syncOptionsBtn) {
    if (window.MAGIC_MODE) {
      syncOptionsBtn.style.display = 'none';
    } else {
      syncOptionsBtn.onclick = () => openSyncOptionsOverlay();
    }
  }
  fetchContactsList('');
}

/* ── Workspace (CRM) sync options: Google Sheets, Google Contacts, API ──── */

function openSyncOptionsOverlay() {
  const overlay = document.createElement('div');
  overlay.className = 'overlay';
  const card = document.createElement('div');
  card.style.cssText = 'background:var(--bg-2);border-radius:12px;width:620px;max-width:94vw;padding:22px;max-height:86vh;overflow-y:auto;';
  overlay.appendChild(card);
  document.body.appendChild(overlay);
  overlay.addEventListener('click', (e) => { if (e.target === overlay) overlay.remove(); });

  const title = document.createElement('div');
  title.style.cssText = 'font-size:15px;font-weight:600;color:var(--text-1);margin-bottom:4px;';
  title.textContent = 'Sync contacts';
  const sub = document.createElement('div');
  sub.style.cssText = 'font-size:12.5px;color:var(--text-2);margin-bottom:16px;line-height:1.5;';
  sub.textContent = 'Sync this instance\u2019s contacts with the workspace CRM, Google Sheets, or Google Contacts — and manage them over the REST API.';
  card.appendChild(title);
  card.appendChild(sub);

  function section(icon, heading, note) {
    const wrap = document.createElement('div');
    wrap.style.cssText = 'border:1px solid var(--bg-4);border-radius:10px;padding:14px;margin-bottom:12px;';
    wrap.innerHTML = `<div style="display:flex;align-items:center;gap:8px;font-size:13.5px;font-weight:600;color:var(--text-1);margin-bottom:4px;"><i class="bi ${icon}"></i>${heading}</div><div style="font-size:12px;color:var(--text-2);line-height:1.5;">${note}</div>`;
    card.appendChild(wrap);
    return wrap;
  }

  function mkBtn(label, primary) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    b.style.cssText = primary
      ? 'background:#00a884;border:none;border-radius:8px;padding:8px 14px;color:#fff;cursor:pointer;font-size:12.5px;font-weight:600;'
      : 'background:var(--bg-3);border:1px solid var(--bg-4);border-radius:8px;padding:8px 14px;color:var(--text-1);cursor:pointer;font-size:12.5px;';
    return b;
  }

  // 1. Workspace sync
  const wsSection = section('bi-arrow-repeat', 'Workspace CRM', 'Push this instance\u2019s identity-complete contacts into the workspace CRM (the console Contacts view). Removing the instance later removes its synced rows — nothing is left dangling.');
  const wsRow = document.createElement('div');
  wsRow.style.cssText = 'display:flex;gap:8px;flex-wrap:wrap;margin-top:10px;';
  const wsBtn = mkBtn('Sync from instances', true);
  const wsOut = document.createElement('span');
  wsOut.style.cssText = 'font-size:12px;color:var(--text-2);align-self:center;';
  wsBtn.onclick = async () => {
    wsOut.textContent = 'Working…';
    try {
      const res = await apiFetch('/api/hub/contacts/sync-instances', { method: 'POST', body: JSON.stringify({}) });
      const data = await res.json();
      if (data?.success) {
        wsOut.textContent = `${data.data.inserted} new · ${data.data.updated} refreshed`;
        if (window.toast) window.toast('Instance contacts synced to workspace');
        fetchContactsList(_contactsCurrentSearch || '');
      } else {
        wsOut.textContent = data?.message || 'Sync failed';
      }
    } catch { wsOut.textContent = 'Sync failed'; }
  };
  wsRow.appendChild(wsBtn);
  wsRow.appendChild(wsOut);
  wsSection.appendChild(wsRow);

  // 2. Google Sheets
  const gsSection = section('bi-file-earmark-spreadsheet', 'Google Sheets', 'Pull a published Google Sheet (File → Share → Publish to web → CSV; columns Name + Phone), or export the workspace as CSV and import it into any sheet. No OAuth setup needed.');
  const gsInput = document.createElement('input');
  gsInput.type = 'text';
  gsInput.placeholder = 'https://docs.google.com/spreadsheets/d/…/pub?output=csv';
  gsInput.style.cssText = 'width:100%;box-sizing:border-box;background:var(--bg-3);border:1px solid var(--bg-4);border-radius:8px;padding:8px 10px;color:var(--text-1);font-size:12.5px;outline:none;margin-top:10px;';
  const gsRow = document.createElement('div');
  gsRow.style.cssText = 'display:flex;gap:8px;flex-wrap:wrap;margin-top:8px;';
  const gsPull = mkBtn('Pull from Sheet', true);
  const gsExport = mkBtn('Export CSV');
  const gsOut = document.createElement('span');
  gsOut.style.cssText = 'font-size:12px;color:var(--text-2);align-self:center;';
  gsPull.onclick = async () => {
    const url = gsInput.value.trim();
    if (!url) { gsOut.textContent = 'Paste the published CSV URL first.'; return; }
    gsOut.textContent = 'Fetching sheet…';
    try {
      const res = await apiFetch('/api/hub/contacts/sheets-pull', { method: 'POST', body: JSON.stringify({ url }) });
      const data = await res.json();
      gsOut.textContent = data?.success ? `${data.data.inserted} new · ${data.data.updated} refreshed` : (data?.message || 'Pull failed');
      if (data?.success) { if (window.toast) window.toast('Google Sheet synced'); fetchContactsList(_contactsCurrentSearch || ''); }
    } catch { gsOut.textContent = 'Pull failed'; }
  };
  gsExport.onclick = () => { window.open('/api/hub/contacts/export?format=csv', '_blank'); };
  gsRow.appendChild(gsPull);
  gsRow.appendChild(gsExport);
  gsRow.appendChild(gsOut);
  gsSection.appendChild(gsInput);
  gsSection.appendChild(gsRow);

  // 3. Google Contacts
  const gcSection = section('bi-person-rolodex', 'Google Contacts', 'Import a Google Contacts CSV export (contacts.google.com → Export → Google CSV), or export vCard to import back into Google. Tags and instance links are carried in the notes.');
  const gcRow = document.createElement('div');
  gcRow.style.cssText = 'display:flex;gap:8px;flex-wrap:wrap;margin-top:10px;';
  const gcImport = mkBtn('Import Google CSV', true);
  const gcExport = mkBtn('Export vCard');
  const gcOut = document.createElement('span');
  gcOut.style.cssText = 'font-size:12px;color:var(--text-2);align-self:center;';
  const gcFile = document.createElement('input');
  gcFile.type = 'file';
  gcFile.accept = '.csv,text/csv';
  gcFile.style.display = 'none';
  gcImport.onclick = () => gcFile.click();
  gcFile.onchange = async () => {
    const file = gcFile.files[0];
    gcFile.value = '';
    if (!file) return;
    gcOut.textContent = 'Importing…';
    try {
      const csv = await file.text();
      const res = await apiFetch('/api/hub/contacts/import', { method: 'POST', body: JSON.stringify({ csv, source: 'google-contacts' }) });
      const data = await res.json();
      gcOut.textContent = data?.success ? `${data.data.inserted} new · ${data.data.updated} refreshed` : (data?.message || 'Import failed');
      if (data?.success) { if (window.toast) window.toast('Google Contacts imported'); fetchContactsList(_contactsCurrentSearch || ''); }
    } catch { gcOut.textContent = 'Could not read the file'; }
  };
  gcExport.onclick = () => { window.open('/api/hub/contacts/export?format=vcf', '_blank'); };
  gcRow.appendChild(gcImport);
  gcRow.appendChild(gcExport);
  gcRow.appendChild(gcOut);
  gcRow.appendChild(gcFile);
  gcSection.appendChild(gcRow);

  // 4. API
  const apiSection = section('bi-braces', 'REST API', 'Manage contacts programmatically with your API key.');
  const apiRow = document.createElement('div');
  apiRow.style.cssText = 'display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-top:10px;';
  const apiBtn = mkBtn('Show endpoints & key');
  const apiOut = document.createElement('div');
  apiOut.style.cssText = 'font-size:12px;color:var(--text-2);margin-top:8px;line-height:1.6;display:none;word-break:break-all;';
  apiBtn.onclick = async () => {
    if (apiOut.style.display !== 'none') { apiOut.style.display = 'none'; return; }
    apiOut.style.display = 'block';
    apiOut.textContent = 'Loading…';
    try {
      const res = await apiFetch('/api/hub/contacts/api-info');
      const data = await res.json();
      if (!data?.success) { apiOut.textContent = data?.message || 'Unavailable'; return; }
      const d = data.data;
      apiOut.innerHTML = (d.apiKey ? `<div style="margin-bottom:6px;">API key: <span class="mono" style="color:var(--text-1);">${window.escapeHtml ? window.escapeHtml(d.apiKey) : d.apiKey}</span></div>` : '')
        + `<div style="margin-bottom:6px;">Auth: <span class="mono">${window.escapeHtml ? window.escapeHtml(d.auth) : d.auth}</span></div>`
        + d.endpoints.map((e) => `<div>· <span class="mono" style="color:var(--text-1);">${e.method}</span> <span class="mono">${window.escapeHtml ? window.escapeHtml(e.path) : e.path}</span> — ${window.escapeHtml ? window.escapeHtml(e.note) : e.note}</div>`).join('');
    } catch { apiOut.textContent = 'Unavailable'; }
  };
  apiRow.appendChild(apiBtn);
  apiSection.appendChild(apiRow);
  apiSection.appendChild(apiOut);

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.textContent = 'Close';
  closeBtn.style.cssText = 'background:#00a884;border:none;border-radius:8px;padding:8px 18px;color:#fff;cursor:pointer;font-size:12.5px;font-weight:600;margin-top:4px;';
  closeBtn.onclick = () => overlay.remove();
  card.appendChild(closeBtn);
}

/* Workspace CRM tags for the visible page of contacts (single batch call). */
async function _hydrateContactCrmTags(contacts) {
  if (window.MAGIC_MODE || !Array.isArray(contacts) || !contacts.length) return;
  const body = document.getElementById('contactListBody');
  if (!body) return;
  const phoneOf = (c) => String(c?.pn || c?.phone || '').replace(/\D/g, '');
  const phones = [...new Set(contacts.map(phoneOf).filter((p) => p.length >= 8))];
  if (!phones.length) return;
  try {
    const res = await apiFetch('/api/hub/contacts/crm-lookup', { method: 'POST', body: JSON.stringify({ phones }) });
    const data = await res.json();
    if (!data?.success || !data.data?.contacts) return;
    const byPhone = data.data.contacts;
    for (const c of contacts) {
      const phone = phoneOf(c);
      if (!phone) continue;
      const record = byPhone['+' + phone] || byPhone[phone] || null;
      const tags = record && record[0] && Array.isArray(record[0].tags) ? record[0].tags : [];
      if (!tags.length) continue;
      const jid = c.jid || c.id || ((c.phone || '') + '@s.whatsapp.net');
      const row = body.querySelector(`[data-jid="${CSS.escape(jid)}"]`);
      if (!row || row.querySelector('.crm-tag-row')) continue;
      const info = row.querySelector('.flex-1-min0');
      if (!info) continue;
      const tagRow = document.createElement('div');
      tagRow.className = 'crm-tag-row';
      tagRow.style.cssText = 'display:flex;gap:4px;flex-wrap:wrap;margin-top:3px;';
      for (const t of tags.slice(0, 3)) {
        const tag = document.createElement('span');
        tag.textContent = t;
        tag.title = t;
        tag.style.cssText = 'font-size:10.5px;line-height:1;padding:3px 7px;border-radius:10px;background:rgba(0,168,132,0.13);color:#25d366;border:1px solid rgba(0,168,132,0.3);max-width:96px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;';
        tagRow.appendChild(tag);
      }
      info.appendChild(tagRow);
    }
  } catch {}
}


function openIdentityHealthOverlay() {
  if (!state.activeSessionId) return;
  const overlay = document.createElement('div');
  overlay.className = 'overlay';
  const card = document.createElement('div');
  card.style.cssText = 'background:var(--bg-2);border-radius:12px;width:560px;max-width:94vw;padding:22px;max-height:86vh;overflow-y:auto;';
  overlay.appendChild(card);
  document.body.appendChild(overlay);
  overlay.addEventListener('click', (e) => { if (e.target === overlay) overlay.remove(); });

  const titleEl = document.createElement('div');
  titleEl.style.cssText = 'font-size:15px;font-weight:600;color:var(--text-1);margin-bottom:4px;';
  titleEl.textContent = 'Contact Identity Health';
  const subEl = document.createElement('div');
  subEl.style.cssText = 'font-size:12px;color:var(--text-2);margin-bottom:14px;';
  subEl.textContent = 'Every contact should carry a name, business name or phone — like WhatsApp Web.';
  card.appendChild(titleEl);
  card.appendChild(subEl);

  const bodyEl = document.createElement('div');
  bodyEl.style.cssText = 'font-size:13px;color:var(--text-1);';
  bodyEl.innerHTML = '<div style="color:var(--text-2);padding:14px 0;">Loading coverage…</div>';
  card.appendChild(bodyEl);

  const actionsEl = document.createElement('div');
  actionsEl.style.cssText = 'display:flex;gap:8px;flex-wrap:wrap;margin-top:16px;';
  card.appendChild(actionsEl);

  function pct(part, total) {
    if (!total) return '0%';
    return Math.round((part / total) * 100) + '%';
  }

  function bar(label, part, total, color) {
    const row = document.createElement('div');
    row.style.cssText = 'margin-bottom:10px;';
    row.innerHTML =
      `<div style="display:flex;justify-content:space-between;margin-bottom:3px;">` +
      `<span style="color:var(--text-2);">${label}</span>` +
      `<span>${part.toLocaleString()} · ${pct(part, total)}</span></div>` +
      `<div style="height:6px;border-radius:4px;background:var(--bg-3);overflow:hidden;">` +
      `<div style="height:100%;width:${total ? Math.min(100, (part / total) * 100) : 0}%;background:${color};"></div></div>`;
    return row;
  }

  function renderCoverage(data) {
    bodyEl.innerHTML = '';
    const c = data.contacts || {};
    const wrap = document.createElement('div');
    wrap.appendChild(bar('Named contacts', c.named || 0, c.total || 0, '#00a884'));
    wrap.appendChild(bar('Business names', c.business || 0, c.total || 0, '#25d366'));
    wrap.appendChild(bar('Phone-only contacts', c.phoneOnly || 0, c.total || 0, '#53bdeb'));
    const unknown = c.unknown || 0;
    if (unknown) {
      const note = document.createElement('div');
      note.style.cssText = 'font-size:12px;color:var(--text-2);margin-top:2px;line-height:1.5;';
      note.textContent = `${unknown.toLocaleString()} contact(s) show no name/phone yet. WhatsApp hides numbers for strict-LID users; they display as "Unknown" and fill in automatically as data arrives.`;
      wrap.appendChild(note);
    }
    const gp = data.groupParticipants || {};
    wrap.appendChild(bar('Group participants with phone', gp.phone || 0, gp.total || 0, '#53bdeb'));
    const lid = data.lidMappings || {};
    if (lid.disk || lid.applied) {
      const lidRow = document.createElement('div');
      lidRow.style.cssText = 'font-size:12px;color:var(--text-2);margin-top:8px;';
      lidRow.textContent = `LID↔phone mappings: ${lid.applied.toLocaleString()} applied of ${lid.disk.toLocaleString()} learned`;
      wrap.appendChild(lidRow);
    }
    const groups = Array.isArray(data.groupsWithUnknownParticipants) ? data.groupsWithUnknownParticipants.slice(0, 3) : [];
    if (groups.length) {
      const gEl = document.createElement('div');
      gEl.style.cssText = 'margin-top:10px;font-size:12px;color:var(--text-2);';
      gEl.textContent = 'Groups with unresolved participants: ' + groups.map((g) => `${g.subject || g.groupJid} (${g.unknownParticipants})`).join(', ');
      wrap.appendChild(gEl);
    }
    bodyEl.appendChild(wrap);
  }

  function mkAction(label, title, onClick) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = label;
    btn.title = title;
    btn.style.cssText = 'background:var(--bg-3);border:1px solid var(--bg-4);border-radius:8px;padding:8px 12px;color:var(--text-1);cursor:pointer;font-size:12.5px;';
    btn.onclick = onClick;
    actionsEl.appendChild(btn);
    return btn;
  }

  function refresh() {
    apiFetch(`/api/sessions/${encodeURIComponent(state.activeSessionId)}/identity/coverage`, { disableBrowserCache: true })
      .then((res) => res.json())
      .then((json) => {
        if (json?.success) renderCoverage(json.data || {});
        else bodyEl.innerHTML = `<div style="color:#ef6b73;padding:10px 0;">${window.escapeHtml ? window.escapeHtml(json?.message || 'Failed to load') : 'Failed to load'}</div>`;
      })
      .catch(() => { bodyEl.innerHTML = '<div style="color:#ef6b73;padding:10px 0;">Failed to load coverage.</div>'; });
  }

  mkAction('Refresh', 'Reload coverage stats', () => { bodyEl.innerHTML = '<div style="color:var(--text-2);padding:14px 0;">Loading coverage…</div>'; refresh(); });
  mkAction('Run backfill', 'Apply learned LID↔phone mappings, re-sweep stored messages, and refresh group metadata (paced)', () => {
    apiFetch(`/api/sessions/${encodeURIComponent(state.activeSessionId)}/identity/backfill`, {
      method: 'POST',
      body: JSON.stringify({ refreshGroups: true, maxGroups: 10, delayMs: 4000 }),
    }).then((r) => r.json()).then((json) => {
      if (json?.success) { refresh(); if (window.toast) window.toast('Identity backfill started (group refresh runs paced in background)'); }
    }).catch(() => {});
  });
  mkAction('Enrich profiles', 'Fetch avatars / about / business names for contacts missing them (paced, safe)', () => {
    apiFetch(`/api/sessions/${encodeURIComponent(state.activeSessionId)}/identity/enrich-profiles`, {
      method: 'POST',
      body: JSON.stringify({ maxContacts: 60, delayMs: 3000 }),
    }).then((r) => r.json()).then((json) => {
      if (json?.success && window.toast) window.toast('Profile enrichment started (paced in background)');
    }).catch(() => {});
  });

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.textContent = 'Close';
  closeBtn.style.cssText = 'background:#00a884;border:none;border-radius:8px;padding:8px 16px;color:#fff;cursor:pointer;font-size:12.5px;';
  closeBtn.onclick = () => overlay.remove();
  actionsEl.appendChild(closeBtn);

  refresh();
}


function openAddContactOverlay() {
  const overlay = document.createElement('div');
  overlay.className = 'overlay';
  const card = document.createElement('div');
  card.style.cssText = 'background:var(--bg-2);border-radius:12px;width:960px;max-width:98vw;padding:24px;';

  function si(placeholder) {
    const el = document.createElement('input');
    el.type = 'text'; el.placeholder = placeholder;
    el.style.cssText = 'width:100%;background:var(--bg-3);border:1px solid var(--bg-4);border-radius:8px;padding:8px 12px;color:var(--text-1);font-size:13px;outline:none;box-sizing:border-box;margin-bottom:12px;';
    return el;
  }
  const titleEl = document.createElement('div');
  titleEl.style.cssText = 'font-size:15px;font-weight:600;color:var(--text-1);margin-bottom:16px;';
  titleEl.textContent = 'Add Contact';
  const nameInp = si('Display name');
  const phoneInp = si('Phone number (e.g. 628123456789)');
  const errEl = document.createElement('div');
  errEl.className = 'error-msg';
  const btnRow = document.createElement('div');
  btnRow.style.cssText = 'display:flex;gap:8px;';
  const saveBtn = document.createElement('button');
  saveBtn.type = 'button';
  saveBtn.style.cssText = 'flex:1;background:#00a884;border:none;color:#111b21;border-radius:8px;padding:9px;font-size:13px;font-weight:600;cursor:pointer;';
  saveBtn.textContent = 'Add';
  const cancelBtn = document.createElement('button');
  cancelBtn.type = 'button';
  cancelBtn.style.cssText = 'flex:1;background:var(--bg-3);border:none;color:var(--text-1);border-radius:8px;padding:9px;font-size:13px;cursor:pointer;';
  cancelBtn.textContent = 'Cancel';
  cancelBtn.onclick = () => overlay.remove();
  saveBtn.onclick = async () => {
    const name = nameInp.value.trim();
    const phone = phoneInp.value.replace(/\D/g, '');
    if (!name || !phone) { errEl.textContent = 'Name and phone are required'; errEl.style.display = ''; return; }
    if (phone.length < 7) { errEl.textContent = 'Phone must be at least 7 digits'; errEl.style.display = ''; return; }
    if (phone.length > 15) { errEl.textContent = 'Phone number too long (max 15 digits)'; errEl.style.display = ''; return; }
    saveBtn.disabled = true; saveBtn.textContent = 'Adding…';
    try {
      const res = await apiFetch('/api/contacts/add', {
        method: 'POST',
        body: JSON.stringify({ sessionId: state.activeSessionId, phone, name }),
      });
      const d = await res.json();
      if (d.success) { showToast('Contact added'); overlay.remove(); loadContactsPanel(); }
      else { errEl.textContent = d.message || 'Failed to add contact'; errEl.style.display = ''; saveBtn.disabled = false; saveBtn.textContent = 'Add'; }
    } catch { errEl.textContent = 'Network error'; errEl.style.display = ''; saveBtn.disabled = false; saveBtn.textContent = 'Add'; }
  };
  btnRow.appendChild(saveBtn); btnRow.appendChild(cancelBtn);
  card.appendChild(titleEl); card.appendChild(nameInp); card.appendChild(phoneInp);
  card.appendChild(errEl); card.appendChild(btnRow);
  overlay.appendChild(card);
  document.body.appendChild(overlay);
  // Add contact is a form — no backdrop close
}


function openMyWAProfileOverlay(sessionId) {
  const sid = sessionId || state.activeSessionId;
  const overlay = document.createElement('div');
  overlay.className = 'overlay';
  const card = document.createElement('div');
  card.style.cssText = 'background:var(--bg-2);border-radius:12px;width:960px;max-width:98vw;overflow:hidden;';

  const hdr = document.createElement('div');
  hdr.style.cssText = 'padding:16px 20px;border-bottom:1px solid var(--bg-3);display:flex;align-items:center;justify-content:space-between;';
  hdr.innerHTML = '<span style="font-size:15px;font-weight:600;color:var(--text-1)">My WhatsApp Profile</span>';
  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.innerHTML = '<i class="bi bi-x-lg"></i>';
  closeBtn.style.cssText = 'background:none;border:none;color:var(--text-2);cursor:pointer;font-size:18px;';
  closeBtn.onclick = () => overlay.remove();
  hdr.appendChild(closeBtn);
  card.appendChild(hdr);

  const body = document.createElement('div');
  body.style.cssText = 'padding:20px;';

  // Avatar upload
  const sess = state.sessions.find(s => s.sessionId === sid);
  const avatarWrap = document.createElement('div');
  avatarWrap.style.cssText = 'display:flex;align-items:center;gap:14px;margin-bottom:18px;';
  const avatarEl = document.createElement('div');
  avatarEl.style.cssText = 'width:68px;height:68px;border-radius:50%;background:var(--bg-3);display:flex;align-items:center;justify-content:center;font-size:26px;font-weight:600;color:var(--text-1);overflow:hidden;flex-shrink:0;';
  avatarEl.textContent = getInitial(sess?.name || sess?.phoneNumber || '?');
  const avatarFileInput = document.createElement('input');
  avatarFileInput.type = 'file'; avatarFileInput.accept = 'image/*'; avatarFileInput.style.display = 'none';
  const avatarBtn = document.createElement('button');
  avatarBtn.type = 'button';
  avatarBtn.textContent = 'Change Photo';
  avatarBtn.style.cssText = 'background:var(--bg-3);border:1px solid var(--bg-4);color:var(--text-1);border-radius:8px;padding:7px 14px;font-size:12px;cursor:pointer;';
  avatarBtn.onclick = () => avatarFileInput.click();
  avatarFileInput.onchange = async () => {
    const file = avatarFileInput.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async (ev) => {
      const base64 = ev.target.result.split(',')[1];
      try {
        const r = await apiFetch('/api/profile/update', {
          method: 'POST',
          body: JSON.stringify({ sessionId: sid, imageData: base64, mimeType: file.type }),
        });
        const d = await r.json();
        if (d.success) {
          avatarEl.innerHTML = '';
          const img = document.createElement('img');
          img.src = ev.target.result;
          img.style.cssText = 'width:100%;height:100%;object-fit:cover;';
          avatarEl.appendChild(img);
          showToast('Profile photo updated');
        } else showToast('Failed: ' + (d.message || 'error'));
      } catch { showToast('Failed to update photo'); }
    };
    reader.readAsDataURL(file);
  };
  avatarWrap.appendChild(avatarEl);
  const avatarActions = document.createElement('div');
  avatarActions.appendChild(avatarBtn);
  avatarActions.appendChild(avatarFileInput);
  avatarWrap.appendChild(avatarActions);
  body.appendChild(avatarWrap);

  function styledInput(val, placeholder) {
    const el = document.createElement('input');
    el.type = 'text'; el.value = val || ''; el.placeholder = placeholder || '';
    el.style.cssText = 'width:100%;background:var(--bg-3);border:1px solid var(--bg-4);border-radius:8px;padding:8px 12px;color:var(--text-1);font-size:13px;outline:none;box-sizing:border-box;margin-bottom:12px;';
    return el;
  }

  const nameLabel = document.createElement('div');
  nameLabel.textContent = 'Display Name'; nameLabel.className = 'label-sm';
  const nameInp = styledInput(sess?.name || '', 'Your name');
  const aboutLabel = document.createElement('div');
  aboutLabel.textContent = 'About / Status'; aboutLabel.className = 'label-sm';
  const aboutInp = styledInput('', 'Loading…');
  aboutInp.disabled = true;
  const errEl = document.createElement('div');
  errEl.className = 'error-msg';
  // Pre-load current name + about from server
  apiFetch('/api/profile/info', { method: 'POST', body: JSON.stringify({ sessionId: sid }) })
    .then(r => r.json()).then(d => {
      if (d.success && d.data) {
        if (d.data.name && !nameInp.value) nameInp.value = d.data.name;
        aboutInp.value = d.data.about || '';
        aboutInp.placeholder = 'Hey there! I am using WhatsApp.';
      }
    }).catch(() => {}).finally(() => { aboutInp.disabled = false; aboutInp.placeholder = 'Hey there! I am using WhatsApp.'; });

  body.appendChild(nameLabel); body.appendChild(nameInp);
  body.appendChild(aboutLabel); body.appendChild(aboutInp);
  body.appendChild(errEl);

  const saveBtn = document.createElement('button');
  saveBtn.type = 'button'; saveBtn.textContent = 'Save';
  saveBtn.className = 'btn-primary-full';
  saveBtn.onclick = async () => {
    errEl.style.display = 'none';
    const name = nameInp.value.trim();
    const about = aboutInp.value.trim();
    if (!name && !about) { overlay.remove(); return; }
    try {
      const r = await apiFetch('/api/profile/update', {
        method: 'POST',
        body: JSON.stringify({ sessionId: sid, name, status: about }),
      });
      const d = await r.json();
      if (!d.success) throw new Error(d.message || 'Failed to update profile');
      if (name && sess) { sess.name = name; renderSessions(); }
      showToast('Profile updated');
      overlay.remove();
    } catch (e) { errEl.textContent = e.message; errEl.style.display = ''; }
  };
  body.appendChild(saveBtn);
  card.appendChild(body);
  overlay.appendChild(card);
  document.body.appendChild(overlay);
  overlay.onclick = (e) => { if (e.target === overlay) overlay.remove(); };
}


async function importContactsCSV(file) {
  showToast('Parsing CSV…');
  try {
    const text = await file.text();
    const lines = text.split(/\r?\n/).filter(l => l.trim());
    if (!lines.length) { showToast('CSV is empty'); return; }
    // Detect header: if first cell is 'name'/'phone' it's a header row
    let startIdx = 0;
    const firstCells = lines[0].split(',').map(c => c.replace(/^"|"$/g, '').trim().toLowerCase());
    if (firstCells.includes('name') || firstCells.includes('phone')) startIdx = 1;
    const nameCol = firstCells.indexOf('name') >= 0 ? firstCells.indexOf('name') : 0;
    const phoneCol = firstCells.indexOf('phone') >= 0 ? firstCells.indexOf('phone') : 1;

    const contacts = [];
    for (let i = startIdx; i < lines.length; i++) {
      const cells = lines[i].split(',').map(c => c.replace(/^"|"$/g, '').trim());
      const name = cells[nameCol] || '';
      const phone = cells[phoneCol] || '';
      if (phone && name) contacts.push({ name, phone });
    }
    if (!contacts.length) { showToast('No valid rows found'); return; }
    showToast(`Importing ${contacts.length} contacts…`);
    const res = await apiFetch('/api/contacts/import', {
      method: 'POST',
      body: JSON.stringify({ sessionId: state.activeSessionId, contacts }),
    });
    const d = await res.json();
    if (d.success) {
      showToast(`Imported ${d.data?.imported || contacts.length} contacts`);
      loadContactsPanel();
    } else {
      showToast('Import failed: ' + (d.message || 'Error'));
    }
  } catch (e) { showToast('Import error: ' + e.message); }
}


async function exportContactsCSV() {
  try {
    const res = await apiFetch('/api/contacts', {
      method: 'POST',
      body: JSON.stringify({ sessionId: state.activeSessionId, search: '', limit: 5000, contactType: _contactsType }),
    });
    const data = await res.json();
    const contacts = data.data?.contacts || [];
    const rows = [['Name', 'Phone', 'Notify', 'Verified Name', 'About/Notes', 'JID']];
    for (const c of contacts) rows.push([c.displayName || c.name || c.verifiedName || c.shortName || c.pushName || '', c.pn || c.phone || '', c.shortName || '', c.verifiedName || '', c.about || '', c.jid || '']);
    const csv = rows.map(r => r.map(v => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = `contacts_${state.activeSessionId}.csv`; a.click();
    URL.revokeObjectURL(url);
  } catch { showToast('Export failed'); }
}


async function fetchContactsList(search) {
  const body = document.getElementById('contactListBody');
  if (!body) return;
  if (_contactsScrollObserver) { _contactsScrollObserver.disconnect(); _contactsScrollObserver = null; }
  body.innerHTML = '<div class="sidebar-empty px-4 py-3" style="color:var(--text-2);font-size:13px;">Loading…</div>';


  try {
    _contactsCurrentSearch = search;
    _contactsOffset = 0;
    const res = await apiFetch('/api/contacts', {
      method: 'POST',
      body: JSON.stringify({ sessionId: state.activeSessionId, search, limit: CONTACTS_PAGE_SIZE, offset: 0, showHidden: _contactsShowHidden, contactType: _contactsType }),
    });
    const data = await res.json();
    if (!data.success || !data.data?.contacts?.length) {
      body.innerHTML = '<div class="empty-state-center"><i class="bi bi-person-x empty-state-icon"></i><div class="empty-state-text">No contacts found</div></div>';
      return;
    }
    body.innerHTML = '';
    const contacts = data.data.contacts;
    _contactsHasMore = contacts.length >= CONTACTS_PAGE_SIZE;
    _contactsOffset = contacts.length;
    for (const c of contacts) {
      const displayName = getContactDisplayName(c);
      const publicContactText = typeof obfuscatePublicIdentityText === 'function'
        ? obfuscatePublicIdentityText(displayName)
        : displayName;
      const publicPhoneText = typeof obfuscatePublicIdentityText === 'function'
        ? obfuscatePublicIdentityText(c.pn || c.phone || '')
        : (c.pn || c.phone || '');
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.style.cssText = 'display:flex;align-items:center;gap:12px;width:100%;padding:10px 14px;background:transparent;border:none;color:var(--text-1);cursor:pointer;text-align:left;transition:background .1s;';
      btn.onmouseenter = () => { btn.style.background = 'rgba(255,255,255,0.04)'; };
      btn.onmouseleave = () => { btn.style.background = 'transparent'; };

      const avatar = document.createElement('div');
      avatar.style.cssText = 'width:42px;height:42px;border-radius:50%;background:var(--bg-3);display:flex;align-items:center;justify-content:center;font-size:18px;font-weight:600;flex-shrink:0;';
      populateAvatarElement(avatar, {
        displayName: publicContactText || '?',
        pictureUrl: (typeof isPublicMagicLink === 'function' && isPublicMagicLink()) ? null : (c.profilePicture || c.profilePicUrl || null),
        target: (typeof isPublicMagicLink === 'function' && isPublicMagicLink()) ? '' : (c.jid || c.id || c.pn || c.phone || ''),
        type: 'preview',
      });
      btn.appendChild(avatar);
      const info = document.createElement('div');
      info.className = 'flex-1-min0';
      info.innerHTML = `<div style="font-size:14px;font-weight:500;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(publicContactText || '')}</div><div style="font-size:12px;color:var(--text-2);">${(c.pn || c.phone) ? escapeHtml((typeof isPublicMagicLink === 'function' && isPublicMagicLink()) ? publicPhoneText : ('+' + (c.pn || c.phone))) : ''}</div>`;
      btn.appendChild(info);


      const cJid = c.jid || ((c.phone || '') + '@s.whatsapp.net');
      btn.dataset.jid = cJid;
      btn.onclick = () => openContactFromAnywhere(c);
      body.appendChild(btn);
    }
    // Infinite scroll sentinel
    if (_contactsHasMore) _attachContactsSentinel(body);

    // Highlight target contact if requested
    _hydrateContactCrmTags(contacts).catch?.(() => {});
    if (_contactHighlightJid) {
      const target = body.querySelector(`[data-jid="${CSS.escape(_contactHighlightJid)}"]`);
      if (target) {
        target.scrollIntoView({ behavior: 'smooth', block: 'center' });
        target.classList.add('contact-highlight');
        setTimeout(() => target.classList.remove('contact-highlight'), 2000);
      }
      _contactHighlightJid = null;
    }
  } catch {
    body.innerHTML = '<div class="empty-state-center"><i class="bi bi-exclamation-circle empty-state-icon"></i><div class="empty-state-text">Could not load contacts</div></div>';
  }
}


let _contactsScrollObserver = null;

function _attachContactsSentinel(body) {
  // Disconnect any previous observer
  if (_contactsScrollObserver) { _contactsScrollObserver.disconnect(); _contactsScrollObserver = null; }
  const sentinel = document.createElement('div');
  sentinel.id = 'contactsScrollSentinel';
  sentinel.style.cssText = 'height:40px;display:flex;align-items:center;justify-content:center;';
  sentinel.innerHTML = '<span style="font-size:12px;color:var(--text-2);">Loading more…</span>';
  body.appendChild(sentinel);

  _contactsScrollObserver = new IntersectionObserver(async entries => {
    if (!entries[0].isIntersecting) return;
    _contactsScrollObserver.disconnect(); _contactsScrollObserver = null;
    sentinel.remove();
    await _loadMoreContacts(body);
  }, { threshold: 0.1 });
  _contactsScrollObserver.observe(sentinel);
}

async function _loadMoreContacts(body) {
  if (!body) return;
  try {
    const res = await apiFetch('/api/contacts', {
      method: 'POST',
      body: JSON.stringify({ sessionId: state.activeSessionId, search: _contactsCurrentSearch, limit: CONTACTS_PAGE_SIZE, offset: _contactsOffset, showHidden: _contactsShowHidden, contactType: _contactsType }),
    });
    const data = await res.json();
    if (!data.success || !data.data?.contacts?.length) return;
    const contacts = data.data.contacts;
    _contactsOffset += contacts.length;
    _contactsHasMore = contacts.length >= CONTACTS_PAGE_SIZE;
    for (const c of contacts) {
      const displayName = getContactDisplayName(c);
      const publicContactText = typeof obfuscatePublicIdentityText === 'function'
        ? obfuscatePublicIdentityText(displayName)
        : displayName;
      const publicPhoneText = typeof obfuscatePublicIdentityText === 'function'
        ? obfuscatePublicIdentityText(c.pn || c.phone || '')
        : (c.pn || c.phone || '');
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.style.cssText = 'display:flex;align-items:center;gap:12px;width:100%;padding:10px 14px;background:transparent;border:none;color:var(--text-1);cursor:pointer;text-align:left;transition:background .1s;';
      btn.onmouseenter = () => { btn.style.background = 'rgba(255,255,255,0.04)'; };
      btn.onmouseleave = () => { btn.style.background = 'transparent'; };
      const avatar = document.createElement('div');
      avatar.style.cssText = 'width:42px;height:42px;border-radius:50%;background:var(--bg-3);display:flex;align-items:center;justify-content:center;font-size:18px;font-weight:600;flex-shrink:0;';
      populateAvatarElement(avatar, {
        displayName: publicContactText || '?',
        pictureUrl: (typeof isPublicMagicLink === 'function' && isPublicMagicLink()) ? null : (c.profilePicture || c.profilePicUrl || null),
        target: (typeof isPublicMagicLink === 'function' && isPublicMagicLink()) ? '' : (c.jid || c.id || c.pn || c.phone || ''),
        type: 'preview',
      });
      btn.appendChild(avatar);
      const info = document.createElement('div');
      info.className = 'flex-1-min0';
      info.innerHTML = `<div style="font-size:14px;font-weight:500;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(publicContactText || '')}</div><div style="font-size:12px;color:var(--text-2);">${(c.pn || c.phone) ? escapeHtml((typeof isPublicMagicLink === 'function' && isPublicMagicLink()) ? publicPhoneText : ('+' + (c.pn || c.phone))) : ''}</div>`;
      btn.appendChild(info);
      const cJid = c.jid || ((c.phone || '') + '@s.whatsapp.net');
      btn.dataset.jid = cJid;
      btn.onclick = () => openContactFromAnywhere(c);
      body.appendChild(btn);
    }
    if (_contactsHasMore) _attachContactsSentinel(body);
    _hydrateContactCrmTags(contacts).catch?.(() => {});
  } catch {}
}


function openContactFromAnywhere(contact, options = {}) {
  const normalizedContact = normalizeContactTarget(contact);
  const jid = normalizedContact.jid || (((normalizedContact.pn || normalizedContact.phone || '') + '@s.whatsapp.net'));
  // Groups can't be contacts — navigate to the group chat instead
  if (jid.endsWith('@g.us')) {
    if (typeof _navigateToChat === 'function') _navigateToChat(jid);
    return;
  }
  if (typeof isPublicMagicLink === 'function' && isPublicMagicLink()) {
    if (typeof showToast === 'function') showToast('Contact details are hidden for public links');
    return;
  }
  if (options.navigateToDirectChat) {
    const directChat = typeof findDirectChatByTargets === 'function'
      ? findDirectChatByTargets(jid, normalizedContact.phone, normalizedContact.pn, normalizedContact.lid, normalizedContact.id)
      : (typeof findDirectChatByTarget === 'function'
        ? findDirectChatByTarget(jid || normalizedContact.phone || normalizedContact.pn || '')
        : null);
    if (directChat?.id && typeof _navigateToChat === 'function') {
      _navigateToChat(directChat.id);
      return;
    }
  }
  openContactProfileOverlay(normalizedContact);
}

function normalizeContactTarget(contact = {}) {
  const rawJid = typeof _normalizeJid === 'function'
    ? _normalizeJid(String(contact.jid || contact.id || contact.lid || ''))
    : String(contact.jid || contact.id || contact.lid || '');
  const rawPhone = typeof _extractIdentityPhone === 'function'
    ? _extractIdentityPhone(contact.pn, contact.phone, contact.phoneNumber, rawJid)
    : String(contact.pn || contact.phone || contact.phoneNumber || '').replace(/^\+/, '').replace(/\D/g, '');
  const resolved = typeof resolveContact === 'function'
    ? (resolveContact(rawJid || (rawPhone ? `${rawPhone}@s.whatsapp.net` : '')) || {})
    : {};
  const resolvedJid = typeof _normalizeJid === 'function'
    ? _normalizeJid(String(resolved.jid || resolved.id || ''))
    : String(resolved.jid || resolved.id || '');
  const preferredPhone = typeof _extractIdentityPhone === 'function'
    ? _extractIdentityPhone(resolved.pn, resolved.phone, resolved.phoneNumber, rawPhone, resolvedJid)
    : String(resolved.pn || resolved.phone || rawPhone || '').replace(/^\+/, '').replace(/\D/g, '');
  const preferredJid = [resolvedJid, rawJid].find((value) => {
    return value && !value.endsWith('@lid');
  }) || (preferredPhone ? `${preferredPhone}@s.whatsapp.net` : rawJid);
  const merged = {
    ...resolved,
    ...contact,
    jid: preferredJid,
    id: preferredJid,
    lid: contact.lid || resolved.lid || (rawJid.endsWith('@lid') ? rawJid : ''),
    phone: preferredPhone || rawPhone || contact.phone || contact.pn || '',
    pn: preferredPhone || rawPhone || contact.pn || contact.phone || '',
    profilePicture: contact.profilePicture || resolved.profilePicture || resolved.profile_picture || resolved.profilePicUrl || null,
  };
  const editableName = getContactEditableName(merged);
  const displayName = getContactDisplayName(merged);
  if (editableName) merged.name = editableName;
  else if (displayName && displayName !== 'Unknown') merged.name = displayName;
  return merged;
}

async function openUnifiedContactModal(contact) {
  if (typeof isPublicMagicLink === 'function' && isPublicMagicLink()) {
    if (typeof showToast === 'function') showToast('Contact details are hidden for public links');
    return;
  }
  contact = normalizeContactTarget(contact);
  const jid = contact.jid || (((contact.pn || contact.phone || '') + '@s.whatsapp.net'));
  let currentName = getContactEditableName(contact);
  const initialDisplayName = currentName || getContactDisplayName(contact);
  const phone = typeof _extractIdentityPhone === 'function'
    ? _extractIdentityPhone(contact.pn, contact.phone, contact.phoneNumber, jid)
    : (contact.pn || contact.phone || (jid.endsWith('@lid') ? null : jid.replace(/@.*/, '')));
  let currentProfilePicture = contact.profilePicture || null;
  let identityDetails = {
    base: contact,
    chatInfo: null,
    profile: null,
  };

  const activeSession = state.sessions?.find((s) => s.sessionId === state.activeSessionId) || null;
  const ownerUsername = activeSession?.user?.username || null;
  const myUsername = state.user?.username || null;
  const isMagic = !!window.MAGIC_MODE;
  const canHide = !isMagic && !!(ownerUsername && myUsername && ownerUsername === myUsername);
  let isHidden = !!contact.isHidden;

  const overlay = document.createElement('div');
  overlay.className = 'contact-modal-overlay';
  overlay.onclick = (e) => { if (e.target === overlay) overlay.remove(); };

  const card = document.createElement('div');
  card.className = 'contact-modal-card';

  const topBar = document.createElement('div');
  topBar.className = 'contact-modal-header';
  const topTitle = document.createElement('div');
  topTitle.className = 'contact-modal-title';
  const titleNameEl = document.createElement('span');
  titleNameEl.className = 'contact-modal-title-name';
  titleNameEl.textContent = initialDisplayName || 'Contact info';
  const titleMetaEl = document.createElement('span');
  titleMetaEl.className = 'contact-modal-title-meta';
  titleMetaEl.textContent = phone ? ('+' + phone) : jid;
  topTitle.appendChild(titleNameEl);
  topTitle.appendChild(titleMetaEl);
  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.innerHTML = '<i class="bi bi-x-lg"></i>';
  closeBtn.className = 'contact-modal-close';
  closeBtn.onclick = () => overlay.remove();
  topBar.appendChild(topTitle);
  topBar.appendChild(closeBtn);
  card.appendChild(topBar);

  const body = document.createElement('div');
  const isMobileView = window.innerWidth <= 700;
  body.className = 'contact-modal-body' + (isMobileView ? ' is-mobile' : '');

  const leftCol = document.createElement('div');
  leftCol.className = 'contact-modal-rail';

  const avatarEl = document.createElement('div');
  avatarEl.className = 'contact-modal-avatar';
  function paintAvatar(displayName, pictureUrl) {
    avatarEl.innerHTML = '';
    avatarEl.textContent = getInitial(displayName || 'C');
    if (pictureUrl) {
      const img = document.createElement('img');
      img.src = pictureUrl;
      img.style.cssText = 'width:100%;height:100%;object-fit:cover;';
      img.onerror = () => {
        img.remove();
        avatarEl.textContent = getInitial(displayName || 'C');
      };
      avatarEl.textContent = '';
      avatarEl.appendChild(img);
    }
  }
  paintAvatar(initialDisplayName, currentProfilePicture);
  leftCol.appendChild(avatarEl);

  const nameDiv = document.createElement('div');
  nameDiv.className = 'contact-modal-rail-name';
  nameDiv.textContent = initialDisplayName;
  leftCol.appendChild(nameDiv);

  const phoneDiv = document.createElement('div');
  phoneDiv.className = 'contact-modal-rail-meta';
  phoneDiv.textContent = phone ? ('+' + phone) : jid;
  leftCol.appendChild(phoneDiv);

  const presenceEl = document.createElement('div');
  presenceEl.className = 'contact-modal-presence';
  presenceEl.textContent = '';
  leftCol.appendChild(presenceEl);

  const aboutSnippetEl = document.createElement('div');
  aboutSnippetEl.className = 'contact-modal-about';
  aboutSnippetEl.textContent = '';
  leftCol.appendChild(aboutSnippetEl);

  const leftSpacer = document.createElement('div');
  leftSpacer.className = 'contact-modal-rail-spacer';
  leftCol.appendChild(leftSpacer);

  const leftFooter = document.createElement('div');
  leftFooter.className = 'contact-modal-rail-footer';

  const leftIdentifiersSection = document.createElement('div');
  leftIdentifiersSection.className = 'contact-modal-rail-section';
  const leftIdentifiersLabel = document.createElement('div');
  leftIdentifiersLabel.className = 'contact-modal-rail-label';
  leftIdentifiersLabel.textContent = 'Identifiers';
  const leftIdentifiersWrap = document.createElement('div');
  leftIdentifiersWrap.className = 'contact-modal-rail-list';
  leftIdentifiersSection.appendChild(leftIdentifiersLabel);
  leftIdentifiersSection.appendChild(leftIdentifiersWrap);
  leftFooter.appendChild(leftIdentifiersSection);

  const leftActionsSection = document.createElement('div');
  leftActionsSection.className = 'contact-modal-rail-section';
  const leftActionsLabel = document.createElement('div');
  leftActionsLabel.className = 'contact-modal-rail-label';
  leftActionsLabel.textContent = 'Actions';
  const leftActionsWrap = document.createElement('div');
  leftActionsWrap.className = 'contact-modal-rail-actions';
  leftActionsSection.appendChild(leftActionsLabel);
  leftActionsSection.appendChild(leftActionsWrap);
  leftFooter.appendChild(leftActionsSection);
  leftCol.appendChild(leftFooter);

  function leftActionBtn(icon, label, onClick) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'contact-modal-action-btn';
    btn.innerHTML = `<i class="bi ${icon}" style="font-size:15px;flex-shrink:0;"></i><span>${label}</span>`;
    btn.onclick = onClick;
    return btn;
  }

  body.appendChild(leftCol);

  const rightCol = document.createElement('div');
  rightCol.className = 'contact-modal-content';
  const topGrid = document.createElement('div');
  topGrid.className = 'contact-modal-top-grid';
  rightCol.appendChild(topGrid);

  function createSection(title, subtitle) {
    const section = document.createElement('section');
    section.className = 'contact-modal-section';
    const header = document.createElement('div');
    header.className = 'contact-modal-section-header';
    header.innerHTML = '<div class="contact-modal-section-title">'
      + escapeHtml(title)
      + '</div>'
      + (subtitle ? '<div class="contact-modal-section-subtitle">' + escapeHtml(subtitle) + '</div>' : '');
    section.appendChild(header);
    return section;
  }

  function createRow(icon, primary, secondary, onClick) {
    const row = document.createElement(onClick ? 'button' : 'div');
    if (onClick) row.type = 'button';
    row.className = 'contact-modal-row';
    if (onClick) row.style.cursor = 'pointer';
    row.innerHTML =
      '<i class="bi ' + icon + '" style="font-size:15px;color:var(--text-2);margin-top:2px;flex-shrink:0;"></i>'
      + '<div style="min-width:0;flex:1;">'
      + '<div class="contact-overlay-row-primary" style="font-size:13px;color:var(--text-1);word-break:break-word;">' + primary + '</div>'
      + (secondary ? '<div class="contact-overlay-row-secondary" style="font-size:12px;color:var(--text-2);margin-top:4px;word-break:break-word;">' + secondary + '</div>' : '')
      + '</div>';
    return row;
  }

  function createAction(icon, label, onClick, danger = false) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'contact-modal-row-action' + (danger ? ' is-danger' : '');
    btn.innerHTML = '<i class="bi ' + icon + '" style="font-size:14px;"></i><span>' + label + '</span>';
    btn.onclick = onClick;
    return btn;
  }

  function renderLeftColumnMeta(extraButtons = []) {
    leftIdentifiersWrap.innerHTML = '';
    leftActionsWrap.innerHTML = '';

    const createMetaCard = (label, value, onClick = null, extraClass = '') => {
      const item = document.createElement(onClick ? 'button' : 'div');
      if (onClick) item.type = 'button';
      item.className = 'contact-modal-meta-card' + (onClick ? ' is-clickable' : '') + (extraClass ? ' ' + extraClass : '');
      item.innerHTML = `<div class="contact-modal-meta-label">${escapeHtml(label)}</div><div class="contact-modal-meta-value">${escapeHtml(value)}</div>`;
      if (onClick) item.onclick = onClick;
      return item;
    };

    const appendUniqueMeta = (() => {
      const seen = new Set();
      return (label, value, onClick = null, extraClass = '') => {
        const clean = String(value || '').trim();
        if (!clean) return;
        const key = `${String(label || '').toLowerCase()}:${clean.toLowerCase()}`;
        if (seen.has(key)) return;
        seen.add(key);
        leftIdentifiersWrap.appendChild(createMetaCard(label, clean, onClick, extraClass));
      };
    })();

    const appendIdentityNameField = (label, value) => {
      const clean = String(value || '').trim();
      if (!clean || clean === 'Unknown' || clean.includes('@')) return;
      if (typeof isPhoneLikeLabel === 'function' && isPhoneLikeLabel(clean)) return;
      appendUniqueMeta(label, clean, null, 'is-name');
    };

    const mergedIdentity = typeof _mergeIdentityRecord === 'function'
      ? _mergeIdentityRecord(contact, identityDetails.chatInfo, identityDetails.profile)
      : { ...contact, ...(identityDetails.chatInfo || {}), ...(identityDetails.profile || {}) };
    const rankedName = typeof _pickRankedIdentityName === 'function'
      ? _pickRankedIdentityName([contact, identityDetails.chatInfo, identityDetails.profile].filter(Boolean))
      : '';
    const businessProfile = mergedIdentity?.businessProfile && typeof mergedIdentity.businessProfile === 'object'
      ? mergedIdentity.businessProfile
      : null;
    appendIdentityNameField('display_name', mergedIdentity?.display_name || mergedIdentity?.displayName || currentName || rankedName || mergedIdentity?.name || titleNameEl.textContent);
    appendIdentityNameField('push_name', mergedIdentity?.push_name || mergedIdentity?.pushName || contact.push_name || contact.pushName || identityDetails.chatInfo?.push_name || identityDetails.chatInfo?.pushName || identityDetails.profile?.push_name || identityDetails.profile?.pushName || identityDetails.profile?.notify);
    appendIdentityNameField('verified_name', mergedIdentity?.verified_name || mergedIdentity?.verifiedName || businessProfile?.verified_name || businessProfile?.verifiedName);

    const livePhoneText = titleMetaEl.textContent || (phone ? ('+' + phone) : jid);
    appendUniqueMeta('Phone', livePhoneText, phone ? () => {
      navigator.clipboard.writeText(livePhoneText).then(() => showToast('Copied')).catch(() => showToast('Copy failed'));
    } : null);
    const aboutIdentityText = String(aboutSnippetEl.textContent || '').trim();
    if (aboutIdentityText && !/^no (about text|info available)$/i.test(aboutIdentityText)) {
      appendUniqueMeta('About', aboutIdentityText);
    }
    appendUniqueMeta('JID', jid);
    appendUniqueMeta('PN JID', mergedIdentity?.pnJid || contact.pnJid || contact.pn || identityDetails.chatInfo?.pnJid || identityDetails.profile?.pnJid);
    appendUniqueMeta('LID', mergedIdentity?.lid || contact.lid || identityDetails.chatInfo?.lid || identityDetails.profile?.lid);
    appendUniqueMeta('Contact ID', contact.id && contact.id !== jid ? contact.id : '');
    appendUniqueMeta('Profile JID', identityDetails.profile?.jid && identityDetails.profile.jid !== jid ? identityDetails.profile.jid : '');
    const aliasValues = typeof _collectIdentityAliases === 'function'
      ? [contact, identityDetails.chatInfo, identityDetails.profile, mergedIdentity].flatMap((item) => _collectIdentityAliases(item))
      : _contactIdentityAliases(mergedIdentity || contact);
    [...new Set(aliasValues)].forEach((alias) => {
      if (alias && alias !== jid) appendUniqueMeta('Alias', alias);
    });
    leftIdentifiersSection.style.display = leftIdentifiersWrap.children.length ? '' : 'none';

    leftActionsWrap.appendChild(leftActionBtn('bi-chat-dots', 'Message', () => {
      overlay.remove();
      if (typeof _navigateToChat === 'function') {
        const matched = typeof findDirectChatByTargets === 'function'
          ? findDirectChatByTargets(jid, phone, contact.pn, contact.lid, contact.id)
          : (typeof findDirectChatByTarget === 'function' ? findDirectChatByTarget(jid || phone || '') : null);
        if (matched?.id) {
          _navigateToChat(matched.id);
          return;
        }
      }
      if (phone) {
        switchRailTab('railChats');
        openChatByPhone(phone);
      }
    }));

    if (currentProfilePicture) {
      leftActionsWrap.appendChild(leftActionBtn('bi-download', 'Save photo', async () => {
        try {
          const res = await fetch(currentProfilePicture);
          const blob = await res.blob();
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = ((titleNameEl.textContent || 'contact') + '_avatar.jpg').replace(/[\\/:*?"<>|]+/g, '_');
          document.body.appendChild(a);
          a.click();
          a.remove();
          URL.revokeObjectURL(url);
        } catch {
          showToast('Failed to download photo');
        }
      }));
    }

    extraButtons.forEach((button) => leftActionsWrap.appendChild(button));
    leftActionsSection.style.display = leftActionsWrap.children.length ? '' : 'none';
  }

  function formatDurationLabel(seconds) {
    const duration = Number(seconds || 0);
    if (!duration) return 'Off';
    if (duration === 86400) return '24 hours';
    if (duration === 604800) return '7 days';
    if (duration === 7776000) return '90 days';
    const days = Math.floor(duration / 86400);
    if (days > 0) return `${days} day${days === 1 ? '' : 's'}`;
    const hours = Math.floor(duration / 3600);
    if (hours > 0) return `${hours} hour${hours === 1 ? '' : 's'}`;
    const minutes = Math.max(Math.floor(duration / 60), 1);
    return `${minutes} minute${minutes === 1 ? '' : 's'}`;
  }

  async function updateDisappearingForChat(duration) {
    const res = await apiFetch('/api/chats/disappearing', {
      method: 'POST',
      body: JSON.stringify({ sessionId: state.activeSessionId, chatId: jid, duration }),
    });
    const data = await res.json();
    if (!data.success) throw new Error(data.message || 'Failed to update disappearing messages');
    state.disappearingByChat = state.disappearingByChat || {};
    state.disappearingByChat[jid] = duration;
    return data;
  }

  const summarySection = createSection('Overview', 'Saved name and live WhatsApp account state');
  const summaryBody = document.createElement('div');
  summaryBody.className = 'contact-modal-section-body';

  if (!isMagic) {
    const editorWrap = document.createElement('div');
    editorWrap.className = 'contact-modal-editor';
    const nameInput = document.createElement('input');
    nameInput.type = 'text';
    nameInput.value = currentName;
    nameInput.placeholder = 'Saved contact name';
    nameInput.className = 'contact-modal-input';
    const saveBtn = document.createElement('button');
    saveBtn.type = 'button';
    saveBtn.textContent = 'Save';
    saveBtn.className = 'contact-modal-save';
    saveBtn.onclick = async () => {
      const newName = nameInput.value.trim();
      if (!newName || newName === currentName) {
        nameInput.value = currentName;
        return;
      }
      const prev = saveBtn.textContent;
      saveBtn.disabled = true;
      saveBtn.textContent = 'Saving...';
      try {
        const res = await apiFetch('/api/contacts/add', {
          method: 'POST',
          body: JSON.stringify({ sessionId: state.activeSessionId, phone, name: newName }),
        });
        const data = await res.json();
        if (!data.success) throw new Error(data.message || 'Failed to save name');
        updateCachedContactName(jid, newName);
        currentName = newName;
        titleNameEl.textContent = newName;
        nameDiv.textContent = newName;
        if (typeof renderChats === 'function') renderChats();
        showToast('Name saved');
      } catch (error) {
        showToast(error.message || 'Failed to save name');
        nameInput.value = currentName;
      } finally {
        saveBtn.disabled = false;
        saveBtn.textContent = prev;
      }
    };
    nameInput.onkeydown = (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        saveBtn.click();
      }
    };
    editorWrap.appendChild(nameInput);
    editorWrap.appendChild(saveBtn);
    summaryBody.appendChild(editorWrap);
  }

  const presenceRow = createRow('bi-activity', 'Checking activity...', 'Presence and last seen');
  const registrationRow = createRow('bi-shield-check', 'Checking account...', 'Registration status');
  const businessRow = createRow('bi-briefcase', 'Checking business profile...', 'Business details');
  summaryBody.appendChild(presenceRow);
  summaryBody.appendChild(registrationRow);
  summaryBody.appendChild(businessRow);
  summarySection.appendChild(summaryBody);
  topGrid.appendChild(summarySection);

  let disappearingSeconds = Number(state.disappearingByChat?.[jid] || 0);
  let disappearingBusy = false;
  let disappearingPrimary = null;
  let disappearingSecondary = null;
  let disappearingButtons = [];

  function paintDisappearingState() {
    const current = Number(disappearingSeconds || 0);
    if (disappearingPrimary) disappearingPrimary.textContent = formatDurationLabel(current);
    if (disappearingSecondary) disappearingSecondary.textContent = current > 0
      ? 'Messages in this chat will disappear automatically.'
      : 'Messages stay until manually deleted.';
    disappearingButtons.forEach(({ duration, button }) => {
      const active = Number(duration) === current;
      button.style.background = active ? '#00a884' : 'var(--bg-3)';
      button.style.borderColor = active ? '#00a884' : 'var(--bg-4)';
      button.style.color = active ? '#111b21' : 'var(--text-1)';
      button.disabled = disappearingBusy;
      button.style.opacity = disappearingBusy && !active ? '0.72' : '1';
    });
  }

  if (!isMagic) {
    const settingsSection = createSection('Chat settings', 'Editable preferences for this direct chat');
    const settingsBody = document.createElement('div');
    settingsBody.className = 'contact-modal-section-body';
    const card = document.createElement('div');
    card.className = 'contact-modal-setting-card';
    const row = document.createElement('div');
    row.className = 'contact-modal-setting-row';
    row.innerHTML =
      '<i class="bi bi-clock-history" style="font-size:15px;color:var(--text-2);margin-top:2px;flex-shrink:0;"></i>' +
      '<div style="min-width:0;flex:1;">' +
      '<div class="contact-overlay-row-primary" style="font-size:13px;color:var(--text-1);word-break:break-word;"></div>' +
      '<div class="contact-overlay-row-secondary" style="font-size:12px;color:var(--text-2);margin-top:4px;word-break:break-word;"></div>' +
      '</div>';
    disappearingPrimary = row.querySelector('.contact-overlay-row-primary');
    disappearingSecondary = row.querySelector('.contact-overlay-row-secondary');
    card.appendChild(row);

    const options = document.createElement('div');
    options.className = 'contact-modal-timer-options';
    [
      { duration: 0, label: 'Off' },
      { duration: 86400, label: '24h' },
      { duration: 604800, label: '7d' },
      { duration: 7776000, label: '90d' },
    ].forEach((option) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.textContent = option.label;
      btn.className = 'contact-modal-timer-btn';
      btn.onclick = async () => {
        if (disappearingBusy || Number(option.duration) === Number(disappearingSeconds || 0)) return;
        disappearingBusy = true;
        paintDisappearingState();
        try {
          await updateDisappearingForChat(option.duration);
          disappearingSeconds = Number(option.duration);
          showToast(option.duration ? 'Disappearing messages updated' : 'Disappearing messages turned off');
        } catch (error) {
          showToast(error.message || 'Failed to update disappearing messages');
        } finally {
          disappearingBusy = false;
          paintDisappearingState();
        }
      };
      disappearingButtons.push({ duration: option.duration, button: btn });
      options.appendChild(btn);
    });
    card.appendChild(options);
    settingsBody.appendChild(card);
    settingsSection.appendChild(settingsBody);
    topGrid.appendChild(settingsSection);
    paintDisappearingState();
  }

  const actionsBody = document.createElement('div');
  actionsBody.appendChild(createAction('bi-chat-dots', 'Open conversation', () => {
    overlay.remove();
    if (typeof _navigateToChat === 'function') {
      const matched = typeof findDirectChatByTargets === 'function'
        ? findDirectChatByTargets(jid, phone, contact.pn, contact.lid, contact.id)
        : (typeof findDirectChatByTarget === 'function' ? findDirectChatByTarget(jid || phone || '') : null);
      if (matched?.id) {
        _navigateToChat(matched.id);
        return;
      }
    }
    if (phone) openChatByPhone(phone);
  }));
  if (canHide && phone) {
    const hideBtn = createAction(isHidden ? 'bi-eye' : 'bi-eye-slash', isHidden ? 'Unhide contact' : 'Hide contact', async () => {
      try {
        const phoneDigits = String(phone || '').replace(/\D/g, '');
        if (!phoneDigits) throw new Error('Cannot hide: invalid phone');
        const labelSpan = hideBtn.querySelector('span');
        hideBtn.disabled = true;
        if (labelSpan) labelSpan.textContent = isHidden ? 'Unhiding...' : 'Hiding...';
        const res = await apiFetch('/api/contacts/hide', {
          method: 'POST',
          body: JSON.stringify({ sessionId: state.activeSessionId, phones: [phoneDigits], hidden: !isHidden }),
        });
        const data = await res.json();
        if (!data.success) throw new Error(data.message || 'Failed');
        isHidden = !isHidden;
        updateCachedContactHidden(contact, isHidden);
        hideBtn.querySelector('i').className = 'bi ' + (isHidden ? 'bi-eye' : 'bi-eye-slash');
        if (labelSpan) labelSpan.textContent = isHidden ? 'Unhide contact' : 'Hide contact';
        const input = document.getElementById('contactSearchInput');
        fetchContactsList(input?.value?.trim() || '');
        renderLeftColumnMeta([...actionsBody.children].slice(1));
        showToast(isHidden ? 'Contact hidden' : 'Contact unhidden');
      } catch (error) {
        showToast(error.message || 'Update failed');
      } finally {
        hideBtn.disabled = false;
      }
    });
    actionsBody.appendChild(hideBtn);
  }
  if (!isMagic) {
    actionsBody.appendChild(createAction('bi-trash', 'Delete contact', async () => {
      if (!confirm(`Delete ${titleNameEl.textContent || initialDisplayName} from contacts?`)) return;
      try {
        const res = await apiFetch(`/api/contacts/${encodeURIComponent(jid)}?sessionId=${encodeURIComponent(state.activeSessionId)}`, { method: 'DELETE' });
        const data = await res.json();
        if (!data.success) throw new Error(data.message || 'Failed to delete contact');
        removeCachedContact(contact);
        overlay.remove();
        fetchContactsList('');
        if (typeof renderChats === 'function') renderChats();
        showToast('Contact deleted');
      } catch (error) {
        showToast(error.message || 'Failed to delete contact');
      }
    }, true));
  }
  renderLeftColumnMeta([...actionsBody.children].slice(1));

  const activitySection = createSection('Shared history', 'Groups in common and recent conversation');
  activitySection.classList.add('contact-modal-section--history');
  const historyGrid = document.createElement('div');
  historyGrid.className = 'contact-modal-history-grid';
  const groupsWrap = document.createElement('div');
  groupsWrap.className = 'contact-modal-section-body contact-modal-list-block';
  groupsWrap.innerHTML = '<div class="contact-modal-subtitle">Groups in common</div>';
  const groupsList = document.createElement('div');
  groupsList.className = 'contact-modal-scroll-list';
  const groupsPlaceholder = document.createElement('div');
  groupsPlaceholder.className = 'contact-modal-placeholder';
  groupsPlaceholder.textContent = 'Loading...';
  groupsList.appendChild(groupsPlaceholder);
  groupsWrap.appendChild(groupsList);
  historyGrid.appendChild(groupsWrap);

  const messagesWrap = document.createElement('div');
  messagesWrap.className = 'contact-modal-section-body contact-modal-list-block contact-modal-list-block--messages';
  messagesWrap.innerHTML = '<div class="contact-modal-subtitle">Recent messages</div>';
  const messagesList = document.createElement('div');
  messagesList.className = 'contact-modal-scroll-list';
  const msgsPlaceholder = document.createElement('div');
  msgsPlaceholder.className = 'contact-modal-placeholder';
  msgsPlaceholder.textContent = 'Loading...';
  messagesList.appendChild(msgsPlaceholder);
  messagesWrap.appendChild(messagesList);
  historyGrid.appendChild(messagesWrap);
  activitySection.appendChild(historyGrid);
  rightCol.appendChild(activitySection);

  body.appendChild(rightCol);
  card.appendChild(body);
  overlay.appendChild(card);
  document.body.appendChild(overlay);

  (async () => {
    try {
      const r = await apiFetch('/api/groups', { method: 'POST', body: JSON.stringify({ sessionId: state.activeSessionId }) });
      const d = await r.json();
      groupsPlaceholder.remove();
      const targetAliases = new Set(typeof _collectIdentityAliases === 'function' ? _collectIdentityAliases(contact) : _contactIdentityAliases(contact));
      const groups = (d.success ? (d.data || []) : []).filter((g) => Array.isArray(g.participants) && g.participants.some((p) => {
        const participantAliases = typeof _collectIdentityAliases === 'function' ? _collectIdentityAliases(p) : _contactIdentityAliases(p);
        return participantAliases.some((alias) => targetAliases.has(alias));
      }));
      if (!groups.length) {
        const empty = document.createElement('div');
        empty.className = 'contact-modal-placeholder';
        empty.textContent = 'No shared groups';
        groupsList.appendChild(empty);
        return;
      }
      groups.forEach((group) => {
        const row = document.createElement('button');
        row.type = 'button';
        row.className = 'contact-modal-list-item';
        row.innerHTML = '<div class="contact-modal-list-avatar">'
          + escapeHtml(getInitial(group.name || group.id || '?'))
          + '</div><div style="min-width:0;flex:1;"><div class="contact-modal-list-title">'
          + escapeHtml(group.name || group.id)
          + '</div><div class="contact-modal-list-meta">Open group chat</div></div>';
        row.onclick = () => {
          overlay.remove();
          _navigateToChat(group.id);
        };
        groupsList.appendChild(row);
      });
    } catch {
      groupsPlaceholder.textContent = 'Could not load';
    }
  })();

  (async () => {
    try {
      const r = await apiFetch('/api/chats/messages', { method: 'POST', body: JSON.stringify({ sessionId: state.activeSessionId, chatId: jid, limit: 8 }) });
      const d = await r.json();
      msgsPlaceholder.remove();
      const messages = d.success ? (d.data?.messages || d.data || []) : [];
      if (!messages.length) {
        const empty = document.createElement('div');
        empty.className = 'contact-modal-placeholder';
        empty.textContent = 'No message history';
        messagesList.appendChild(empty);
        return;
      }
      messages.slice().reverse().forEach((message) => {
        const row = document.createElement('button');
        row.type = 'button';
        row.className = 'contact-modal-message';
        const ts = message.timestamp ? new Date(message.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '';
        const preview = escapeHtml((message.text || message.caption || '[' + (message.type || 'msg') + ']').substring(0, 80));
        row.innerHTML = '<div class="contact-modal-message-line"><span class="contact-modal-message-preview" style="color:' + (message.fromMe ? '#00a884' : 'var(--text-1)') + ';">' + preview + '</span><span class="contact-modal-message-time">' + ts + '</span></div>';
        row.onclick = () => {
          overlay.remove();
          _navigateToChat(jid);
        };
        messagesList.appendChild(row);
      });
    } catch {
      msgsPlaceholder.textContent = 'Could not load';
    }
  })();

  try {
    const [profileResult, chatInfoResult] = await Promise.allSettled([
      apiFetch('/api/contacts/profile', {
        method: 'POST',
        body: JSON.stringify({ sessionId: state.activeSessionId, jid }),
      }).then((res) => res.json()),
      apiFetch('/api/chats/info', {
        method: 'POST',
        body: JSON.stringify({ sessionId: state.activeSessionId, chatId: jid }),
      }).then((res) => res.json()),
    ]);
    const profileData = profileResult.status === 'fulfilled' && profileResult.value?.success
      ? (profileResult.value.data || {})
      : {};
    const chatInfoData = chatInfoResult.status === 'fulfilled' && chatInfoResult.value?.success
      ? (chatInfoResult.value.data || {})
      : {};
    identityDetails = { base: contact, chatInfo: chatInfoData, profile: profileData };
    const mergedIdentity = typeof _mergeIdentityRecord === 'function'
      ? _mergeIdentityRecord(chatInfoData, profileData)
      : { ...profileData, ...chatInfoData };
    const merged = { ...profileData, ...chatInfoData, ...mergedIdentity, businessProfile: profileData.businessProfile || chatInfoData.businessProfile || null };
    const liveName = (typeof _pickIdentityDisplayName === 'function'
      ? _pickIdentityDisplayName(merged)
      : (window.WhatsApiIdentity?.pickDisplayName ? window.WhatsApiIdentity.pickDisplayName(merged) : String(merged.display_name || merged.displayName || merged.name || merged.verified_name || merged.verifiedName || merged.short_name || merged.shortName || merged.push_name || merged.pushName || '').trim()));
    if (liveName && !liveName.includes('@') && (typeof isPhoneLikeLabel !== 'function' || !isPhoneLikeLabel(liveName))) {
      titleNameEl.textContent = liveName;
      nameDiv.textContent = liveName;
      paintAvatar(liveName, currentProfilePicture);
      renderLeftColumnMeta([...actionsBody.children].slice(1));
    }
    const livePhone = String(merged.phone || merged.pn || phone || '').replace(/^\+/, '');
    if (livePhone) {
      titleMetaEl.textContent = '+' + livePhone;
      phoneDiv.textContent = '+' + livePhone;
      renderLeftColumnMeta([...actionsBody.children].slice(1));
    }
    const livePicture = merged.profilePicture || merged.profilePicUrl || null;
    if (livePicture) {
      currentProfilePicture = livePicture;
      paintAvatar(titleNameEl.textContent, livePicture);
      renderLeftColumnMeta([...actionsBody.children].slice(1));
    }

    const aboutText = merged.about || merged.description || '';
    aboutSnippetEl.textContent = aboutText || '';
    renderLeftColumnMeta([...actionsBody.children].slice(1));

    if (merged.presenceStatus === 'available') {
      presenceRow.style.display = '';
      presenceEl.style.color = '#00a884';
      presenceEl.style.fontStyle = 'normal';
      presenceEl.textContent = 'online';
      presenceRow.querySelector('.contact-overlay-row-primary').textContent = 'Online';
      presenceRow.querySelector('.contact-overlay-row-secondary').textContent = 'Currently active';
    } else if (merged.lastSeen) {
      presenceRow.style.display = '';
      const lastSeenText = 'Last seen ' + _formatLastSeen(merged.lastSeen);
      presenceEl.style.color = '#9ca3af';
      presenceEl.style.fontStyle = 'normal';
      presenceEl.textContent = lastSeenText.toLowerCase();
      presenceRow.querySelector('.contact-overlay-row-primary').textContent = lastSeenText;
      presenceRow.querySelector('.contact-overlay-row-secondary').textContent = 'Recent activity';
    } else {
      presenceRow.style.display = 'none';
    }

    if (merged.isRegistered === false && merged.registrationChecked === true) {
      registrationRow.querySelector('.contact-overlay-row-primary').textContent = 'Not registered on WhatsApp';
      registrationRow.querySelector('.contact-overlay-row-secondary').textContent = 'Registration check completed';
    } else {
      registrationRow.querySelector('.contact-overlay-row-primary').textContent = 'Registered on WhatsApp';
      registrationRow.querySelector('.contact-overlay-row-secondary').textContent = 'Account looks active';
    }

    disappearingSeconds = Number(merged.disappearingDuration || 0);
    if (!Number.isFinite(disappearingSeconds)) disappearingSeconds = 0;
    paintDisappearingState();

    const businessProfile = merged.businessProfile && typeof merged.businessProfile === 'object' ? merged.businessProfile : null;
    if (businessProfile) {
      businessRow.querySelector('.contact-overlay-row-primary').textContent = businessProfile.category || businessProfile.description || businessProfile.email || 'Business account';
      businessRow.querySelector('.contact-overlay-row-secondary').textContent = businessProfile.website?.[0] || businessProfile.address || 'Live WhatsApp business profile';
    } else if (merged.isBusiness) {
      businessRow.querySelector('.contact-overlay-row-primary').textContent = 'Business account';
      businessRow.querySelector('.contact-overlay-row-secondary').textContent = 'No public business profile details';
    } else {
      businessRow.querySelector('.contact-overlay-row-primary').textContent = 'Personal account';
      businessRow.querySelector('.contact-overlay-row-secondary').textContent = 'No business profile';
    }
  } catch {
    aboutSnippetEl.textContent = '';
    renderLeftColumnMeta([...actionsBody.children].slice(1));
    presenceRow.style.display = 'none';
    registrationRow.querySelector('.contact-overlay-row-primary').textContent = 'Registration unavailable';
    businessRow.querySelector('.contact-overlay-row-primary').textContent = 'Unavailable';
    paintDisappearingState();
  }
}


async function openContactProfileOverlay(contact) {
  return openUnifiedContactModal(contact);
  const jid = contact.jid || (((contact.pn || contact.phone || '') + '@s.whatsapp.net'));
  const name = getContactDisplayName(contact);
  const phone = typeof _extractIdentityPhone === 'function'
    ? _extractIdentityPhone(contact.pn, contact.phone, contact.phoneNumber, jid)
    : (contact.pn || contact.phone || (jid.endsWith('@lid') ? null : jid.replace(/@.*/, '')));

  const activeSession = state.sessions?.find(s => s.sessionId === state.activeSessionId) || null;
  const ownerUsername = activeSession?.user?.username || null;
  const myUsername = state.user?.username || null;
  const isMagic = !!window.MAGIC_MODE;
  const canHide = !isMagic && !!(ownerUsername && myUsername && ownerUsername === myUsername);

  // ── Overlay backdrop ──────────────────────────────────────────────────────
  const overlay = document.createElement('div');
  overlay.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,0.6);z-index:9000;display:flex;align-items:center;justify-content:center;';
  overlay.onclick = (e) => { if (e.target === overlay) overlay.remove(); };

  // ── Card shell ────────────────────────────────────────────────────────────
  const card = document.createElement('div');
  card.style.cssText = 'background:var(--bg-2);border-radius:12px;width:580px;max-width:98vw;max-height:90vh;display:flex;flex-direction:column;overflow:hidden;';

  // ── Top bar ───────────────────────────────────────────────────────────────
  const topBar = document.createElement('div');
  topBar.style.cssText = 'display:flex;align-items:center;justify-content:space-between;padding:14px 18px;background:var(--bg-0);flex-shrink:0;border-bottom:1px solid var(--bg-3);';
  const topTitle = document.createElement('span');
  topTitle.style.cssText = 'font-size:15px;font-weight:600;color:var(--text-1);';
  topTitle.textContent = 'Contact info';
  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.innerHTML = '<i class="bi bi-x-lg"></i>';
  closeBtn.style.cssText = 'background:none;border:none;color:var(--text-2);cursor:pointer;font-size:18px;line-height:1;padding:0;';
  closeBtn.onclick = () => overlay.remove();
  topBar.appendChild(topTitle);
  topBar.appendChild(closeBtn);
  card.appendChild(topBar);

  // ── Body (two columns, stacked on mobile) ─────────────────────────────────
  const body = document.createElement('div');
  const _isMobileView = window.innerWidth <= 600;
  body.style.cssText = _isMobileView
    ? 'display:flex;flex-direction:column;flex:1;overflow:auto;min-height:0;'
    : 'display:flex;flex-direction:row;flex:1;overflow:auto;min-height:0;';

  // ── LEFT COLUMN ───────────────────────────────────────────────────────────
  const leftCol = document.createElement('div');
  leftCol.style.cssText = _isMobileView
    ? 'background:var(--bg-1);border-bottom:1px solid var(--bg-4);display:flex;flex-direction:row;align-items:center;padding:16px;gap:14px;flex-shrink:0;flex-wrap:wrap;'
    : 'width:200px;min-width:200px;background:var(--bg-1);border-right:1px solid var(--bg-4);display:flex;flex-direction:column;align-items:center;padding:24px 16px 20px;gap:0;flex-shrink:0;';

  // Avatar
  const avatarEl = document.createElement('div');
  avatarEl.style.cssText = 'width:80px;height:80px;border-radius:50%;background:var(--bg-3);display:flex;align-items:center;justify-content:center;font-size:32px;font-weight:600;color:var(--text-1);overflow:hidden;flex-shrink:0;';
  avatarEl.textContent = getInitial(name);
  if (contact.profilePicture) {
    const img = document.createElement('img');
    img.src = contact.profilePicture;
    img.style.cssText = 'width:100%;height:100%;object-fit:cover;';
    img.onerror = () => img.remove();
    avatarEl.textContent = '';
    avatarEl.appendChild(img);
  }
  leftCol.appendChild(avatarEl);

  // Name
  const nameDiv = document.createElement('div');
  nameDiv.style.cssText = 'font-size:14px;font-weight:600;color:var(--text-1);margin-top:12px;text-align:center;word-break:break-word;';
  nameDiv.textContent = name;
  leftCol.appendChild(nameDiv);

  // Phone
  if (phone) {
    const phoneDiv = document.createElement('div');
    phoneDiv.style.cssText = 'font-size:12px;color:var(--text-2);margin-top:4px;text-align:center;';
    phoneDiv.textContent = '+' + phone;
    leftCol.appendChild(phoneDiv);
  }

  // Presence (placeholder, updated async)
  const presenceEl = document.createElement('div');
  presenceEl.style.cssText = 'font-size:11px;color:var(--text-2);margin-top:4px;text-align:center;font-style:italic;min-height:16px;';
  presenceEl.textContent = '';
  leftCol.appendChild(presenceEl);

  // Spacer
  const spacer = document.createElement('div');
  spacer.style.cssText = 'flex:1;min-height:16px;';
  leftCol.appendChild(spacer);

  // Action buttons (full-width, icon on left)
  function leftActionBtn(icon, label, onClick, extraStyle) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.style.cssText = 'width:100%;background:var(--bg-3);border:none;border-radius:8px;padding:9px 12px;color:var(--text-1);font-size:12px;cursor:pointer;display:flex;align-items:center;gap:8px;margin-top:8px;text-align:left;' + (extraStyle || '');
    btn.innerHTML = `<i class="bi ${icon}" style="font-size:15px;flex-shrink:0;"></i><span>${label}</span>`;
    btn.onmouseenter = () => { btn.style.background = '#354047'; };
    btn.onmouseleave = () => { btn.style.background = '#2a3942'; };
    btn.onclick = onClick;
    return btn;
  }

  if (phone) {
    leftCol.appendChild(leftActionBtn('bi-chat-dots', 'Message', () => {
      overlay.remove();
      switchRailTab('railChats');
      openChatByPhone(phone);
    }));
  }

  if (contact.profilePicture) {
    leftCol.appendChild(leftActionBtn('bi-download', 'Save photo', async () => {
      try {
        const res = await fetch(contact.profilePicture);
        const blob = await res.blob();
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = (name || 'contact') + '_avatar.jpg';
        document.body.appendChild(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(url);
      } catch {
        showToast('Failed to download photo');
      }
    }));
  }

  body.appendChild(leftCol);

  // ── RIGHT COLUMN ──────────────────────────────────────────────────────────
  const rightCol = document.createElement('div');
  rightCol.style.cssText = 'flex:1;overflow-y:auto;padding:20px 20px 24px;display:flex;flex-direction:column;gap:0;';

  function infoRow(icon, html) {
    const row = document.createElement('div');
    row.className = 'detail-row';
    row.innerHTML = `<i class="bi ${icon}" style="color:var(--text-2);font-size:15px;margin-top:2px;flex-shrink:0;"></i><div style="font-size:13px;color:var(--text-1);word-break:break-all;">${html}</div>`;
    return row;
  }

  // Push name
  if (contact.pushName) {
    rightCol.appendChild(infoRow('bi-person', escapeHtml(contact.pushName)));
  }

  // Verified/business name
  if (contact.verifiedName) {
    rightCol.appendChild(infoRow('bi-patch-check', escapeHtml(contact.verifiedName) + ' <span style="font-size:11px;color:var(--text-2);">(Business)</span>'));
  }

  // JID
  rightCol.appendChild(infoRow('bi-hash', `<span style="color:var(--text-2);font-size:12px;">${escapeHtml(jid)}</span>`));

  // About (async placeholder)
  const aboutRow = document.createElement('div');
  aboutRow.className = 'detail-row';
  aboutRow.innerHTML = `<i class="bi bi-info-circle" style="color:var(--text-2);font-size:15px;margin-top:2px;flex-shrink:0;"></i><div style="font-size:13px;color:var(--text-2);font-style:italic;">Loading…</div>`;
  rightCol.appendChild(aboutRow);

  // Divider
  const divider = document.createElement('div');
  divider.style.cssText = 'border-top:1px solid var(--bg-3);margin:16px 0;';
  rightCol.appendChild(divider);

  // ── Edit name form (hidden by default, toggled inline) ────────────────────
  let editFormVisible = false;
  const editSection = document.createElement('div');
  editSection.style.cssText = 'display:none;';
  editSection.innerHTML = `
    <div style="font-size:12px;color:var(--text-2);margin-bottom:6px;">Display name</div>
    <input id="contactEditName" type="text" value="${escapeHtml(name).replace(/"/g, '&quot;')}" style="width:100%;background:var(--bg-3);border:1px solid var(--bg-4);border-radius:6px;padding:7px 10px;color:var(--text-1);font-size:13px;outline:none;box-sizing:border-box;" placeholder="Name" />
    <div id="contactEditError" style="color:#ef4444;font-size:12px;margin-top:6px;display:none;"></div>
    <div style="display:flex;gap:8px;margin-top:10px;">
      <button type="button" id="contactEditCancel" style="flex:1;background:var(--bg-3);border:none;border-radius:6px;padding:8px;color:var(--text-2);font-size:13px;cursor:pointer;">Cancel</button>
      <button type="button" id="contactEditSave" style="flex:2;background:#00a884;border:none;border-radius:6px;padding:8px;color:#fff;font-size:13px;font-weight:600;cursor:pointer;">Save</button>
    </div>`;

  if (!isMagic) {
    const editToggleBtn = document.createElement('button');
    editToggleBtn.type = 'button';
    editToggleBtn.style.cssText = 'width:100%;background:none;border:none;color:var(--text-2);font-size:12px;cursor:pointer;display:flex;align-items:center;gap:6px;padding:4px 0;margin-bottom:8px;';
    editToggleBtn.innerHTML = '<i class="bi bi-pencil" style="font-size:13px;"></i><span>Edit name</span>';
    editToggleBtn.onclick = () => {
      editFormVisible = !editFormVisible;
      editSection.style.display = editFormVisible ? '' : 'none';
      editToggleBtn.querySelector('span').textContent = editFormVisible ? 'Cancel edit' : 'Edit name';
    };
    rightCol.appendChild(editToggleBtn);
    rightCol.appendChild(editSection);
  }

  // ── Hide / Unhide button ──────────────────────────────────────────────────
  if (canHide) {
    const isHidden = !!contact.isHidden;
    const hideBtn = document.createElement('button');
    hideBtn.type = 'button';
    hideBtn.style.cssText = 'width:100%;background:none;border:none;color:var(--text-2);font-size:12px;cursor:pointer;display:flex;align-items:center;gap:6px;padding:4px 0;margin-bottom:8px;';
    hideBtn.innerHTML = `<i class="bi ${isHidden ? 'bi-eye' : 'bi-eye-slash'}" style="font-size:13px;"></i><span>${isHidden ? 'Unhide contact' : 'Hide contact'}</span>`;
    hideBtn.onclick = async () => {
      try {
        const phoneDigits = String(phone || '').replace(/\D/g, '');
        if (!phoneDigits) { showToast('Cannot hide: invalid phone'); return; }
        hideBtn.disabled = true;
        hideBtn.querySelector('span').textContent = isHidden ? 'Unhiding…' : 'Hiding…';

        const res = await apiFetch('/api/contacts/hide', {
          method: 'POST',
          body: JSON.stringify({ sessionId: state.activeSessionId, phones: [phoneDigits], hidden: !isHidden }),
        });
        const d = await res.json();
        if (!d.success) throw new Error(d.message || 'Failed');

        updateCachedContactHidden(contact, !isHidden);
        overlay.remove();
        showToast(isHidden ? 'Contact unhidden' : 'Contact hidden');
        const input = document.getElementById('contactSearchInput');
        fetchContactsList(input?.value?.trim() || '');
      } catch {
        showToast('Update failed');
      } finally {
        hideBtn.disabled = false;
        const labelSpan = hideBtn.querySelector('span');
        if (labelSpan) labelSpan.textContent = isHidden ? 'Unhide contact' : 'Hide contact';
      }
    };
    rightCol.appendChild(hideBtn);
  }

  // ── Delete button ─────────────────────────────────────────────────────────
  if (!isMagic) {
    const deleteBtn = document.createElement('button');
    deleteBtn.type = 'button';
    deleteBtn.style.cssText = 'width:100%;background:none;border:none;color:#ef4444;font-size:12px;cursor:pointer;display:flex;align-items:center;gap:6px;padding:4px 0;';
    deleteBtn.innerHTML = '<i class="bi bi-trash" style="font-size:13px;"></i><span>Delete contact</span>';
    deleteBtn.onclick = async () => {
      if (!confirm(`Delete ${name} from contacts?`)) return;
      try {
        const res = await apiFetch(`/api/contacts/${encodeURIComponent(jid)}?sessionId=${encodeURIComponent(state.activeSessionId)}`, { method: 'DELETE' });
        const d = await res.json();
        if (d.success) {
          removeCachedContact(contact);
          overlay.remove();
          showToast('Contact deleted');
          fetchContactsList('');
          if (typeof renderChats === 'function') renderChats();
        }
        else showToast('Failed: ' + (d.message || 'error'));
      } catch { showToast('Failed to delete contact'); }
    };
    rightCol.appendChild(deleteBtn);
  }

  body.appendChild(rightCol);
  card.appendChild(body);

  // ── Edit form wire-up ─────────────────────────────────────────────────────
  if (!isMagic) {
    editSection.querySelector('#contactEditCancel').onclick = () => {
      editFormVisible = false;
      editSection.style.display = 'none';
      const toggleSpan = rightCol.querySelector('button > span');
      if (toggleSpan) toggleSpan.textContent = 'Edit name';
    };
    editSection.querySelector('#contactEditSave').onclick = async () => {
      const newName = editSection.querySelector('#contactEditName').value.trim();
      const errEl = editSection.querySelector('#contactEditError');
      errEl.style.display = 'none';
      if (!newName) { errEl.textContent = 'Name cannot be empty.'; errEl.style.display = ''; return; }
      const saveBtn = editSection.querySelector('#contactEditSave');
      saveBtn.textContent = 'Saving…'; saveBtn.disabled = true;
      try {
        const res = await apiFetch(`/api/contacts/${encodeURIComponent(jid)}`, {
          method: 'PATCH',
          body: JSON.stringify({ sessionId: state.activeSessionId, name: newName }),
        });
        const data = await res.json();
        if (!data.success) throw new Error(data.error || 'Failed to save');
        updateCachedContactName(jid, newName);
        nameDiv.textContent = newName;
        editFormVisible = false;
        editSection.style.display = 'none';
        if (typeof renderChats === 'function') renderChats();
      } catch (e) {
        errEl.textContent = e.message || 'Save failed';
        errEl.style.display = '';
      } finally {
        saveBtn.textContent = 'Save'; saveBtn.disabled = false;
      }
    };
  }

  overlay.appendChild(card);
  document.body.appendChild(overlay);

  // ── Async: fetch about/status and presence ────────────────────────────────
  try {
    const res = await apiFetch('/api/chats/info', {
      method: 'POST',
      body: JSON.stringify({ sessionId: state.activeSessionId, chatId: jid }),
    });
    const data = await res.json();
    if (!data.success || !data.data) throw new Error(data.message || 'No contact info');

    const info = data.data;

    // Update about row
    const about = info.status || info.about || '';
    if (about) {
      aboutRow.style.display = '';
      aboutRow.innerHTML =
        `<i class="bi bi-info-circle" style="color:var(--text-2);font-size:15px;margin-top:2px;flex-shrink:0;"></i>` +
        `<div style="font-size:13px;color:var(--text-1);">${escapeHtml(about)}</div>`;
    } else {
      aboutRow.style.display = 'none';
    }

    // Update presence element in left column
    const pres = info.presenceStatus || null;
    const lastSeen = info.lastSeen || null;
    if (pres === 'available') {
      presenceEl.style.color = '#00a884';
      presenceEl.style.fontStyle = 'normal';
      presenceEl.textContent = 'online';
    } else if (pres === 'unavailable' || pres === 'away') {
      presenceEl.style.color = '#8696a0';
      presenceEl.style.fontStyle = 'normal';
      presenceEl.textContent = 'offline';
    } else if (lastSeen) {
      presenceEl.style.color = '#9ca3af';
      presenceEl.style.fontStyle = 'normal';
      presenceEl.textContent = 'last seen ' + _formatLastSeen(lastSeen);
    } else {
      presenceEl.textContent = '';
    }
  } catch {
    aboutRow.style.display = 'none';
  }
}

// ── Contact 360-view panel (opens in main pane instead of overlay) ────────────
function _showMainChatView() {
  const contactDetailPanel = document.getElementById('contactDetailPanel');
  const messageList = document.getElementById('messageList');
  const typingWrap = document.getElementById('typingBubbleWrap');
  const scrollFab = document.getElementById('scrollFab');
  const inputRow = document.querySelector('.message-input-row');
  const composerNotice = document.getElementById('messageComposerNotice');
  const chatSearchBar = document.getElementById('chatSearchBar');
  if (contactDetailPanel) { contactDetailPanel.style.display = 'none'; contactDetailPanel.innerHTML = ''; }
  if (messageList) messageList.style.removeProperty('display');
  if (typingWrap && !typingWrap.classList.contains('d-none')) typingWrap.style.removeProperty('display');
  if (inputRow) inputRow.style.removeProperty('display');
  if (composerNotice) composerNotice.style.removeProperty('display');
  if (chatSearchBar) chatSearchBar.style.removeProperty('display');
  const chatHeaderBack = document.getElementById('chatHeaderBack');
  if (chatHeaderBack) chatHeaderBack.classList.add('d-none');
}

function _navigateToChat(jid) {
  _showMainChatView();
  const chat = state.chats.find(c => c.id === jid) || null;
  if (typeof setActiveChatId === 'function') setActiveChatId(jid, chat);
  else state.activeChatId = jid;
  if (typeof _msgLoading !== 'undefined') _msgLoading = false;
  if (typeof _msgEmptyTs !== 'undefined') _msgEmptyTs = 0;
  if (typeof saveActiveChatState === 'function') saveActiveChatState();
  if (typeof renderChats === 'function') renderChats();
  if (typeof updateChatHeader === 'function') updateChatHeader(chat || jid);
  if (typeof loadMessages === 'function') loadMessages();
  if (typeof loadChatInfo === 'function') loadChatInfo();
  if (typeof markChatRead === 'function') markChatRead();
  if (typeof mobileShowChat === 'function') mobileShowChat();
  if (typeof subscribePresence === 'function') subscribePresence(jid);
}

async function openContactDetailPanel(contact) {
  return openUnifiedContactModal(contact);
  const panel = document.getElementById('contactDetailPanel');
  if (!panel) { openContactProfileOverlay(contact); return; }

  contact = normalizeContactTarget(contact);
  const jid = contact.jid || (((contact.pn || contact.phone || '') + '@s.whatsapp.net'));
  let currentName = getContactEditableName(contact);
  const displayName = currentName || getContactDisplayName(contact);
  const jidPhone = typeof _extractIdentityPhone === 'function'
    ? _extractIdentityPhone(jid)
    : (jid && !jid.endsWith('@lid') && !jid.endsWith('@g.us') && !jid.endsWith('@newsletter') ? jid.replace(/@.*/, '') : '');
  const phone = jidPhone || contact.pn || contact.phone || contact.phoneNumber || '';
  let currentProfilePicture = contact.profilePicture || null;

  const messageList = document.getElementById('messageList');
  const typingWrap = document.getElementById('typingBubbleWrap');
  const scrollFab = document.getElementById('scrollFab');
  const inputRow = document.querySelector('.message-input-row');
  const composerNotice = document.getElementById('messageComposerNotice');
  const chatSearchBar = document.getElementById('chatSearchBar');
  if (messageList) messageList.style.display = 'none';
  if (typingWrap) typingWrap.style.display = 'none';
  if (scrollFab) scrollFab.style.display = 'none';
  if (inputRow) inputRow.style.display = 'none';
  if (composerNotice) composerNotice.style.display = 'none';
  if (chatSearchBar) chatSearchBar.style.display = 'none';
  panel.style.display = 'flex';
  panel.style.flexDirection = 'column';
  panel.innerHTML = '';

  const chatTitle = document.getElementById('chatTitle');
  const chatSubtitle = document.getElementById('chatSubtitle');
  const chatHeaderBack = document.getElementById('chatHeaderBack');
  const chatHeaderAvatar = document.getElementById('chatHeaderAvatar');
  if (chatTitle) chatTitle.textContent = displayName;
  if (chatSubtitle) chatSubtitle.textContent = phone ? '+' + phone : '';
  if (chatHeaderAvatar) {
    populateAvatarElement(chatHeaderAvatar, {
      displayName,
      pictureUrl: currentProfilePicture,
      target: contact.lid || jid || phone || '',
      type: 'image',
    });
  }
  if (chatHeaderBack) {
    chatHeaderBack.classList.remove('d-none');
    chatHeaderBack.onclick = () => { _showMainChatView(); if (chatHeaderBack) chatHeaderBack.classList.add('d-none'); };
  }

  const activeSession = state.sessions?.find(s => s.sessionId === state.activeSessionId) || null;
  const ownerUsername = activeSession?.user?.username || null;
  const canHideInDetail = !window.MAGIC_MODE && !!(ownerUsername && state.user?.username && ownerUsername === state.user.username);
  let isHidden = !!contact.isHidden;

  const body = document.createElement('div');
  body.className = 'scroll-y contact-inspector';
  panel.appendChild(body);

  let focusEditor = () => {};

  function createSection(title, subtitle) {
    const section = document.createElement('section');
    section.className = 'contact-inspector-section';
    const header = document.createElement('div');
    header.className = 'contact-inspector-section-header';
    header.innerHTML = '<div class="contact-inspector-section-title">' + escapeHtml(title) + '</div>' +
      (subtitle ? '<div class="contact-inspector-section-subtitle">' + escapeHtml(subtitle) + '</div>' : '');
    section.appendChild(header);
    return section;
  }

  function createRow(icon, primary, secondary, onClick) {
    const row = document.createElement(onClick ? 'button' : 'div');
    if (onClick) row.type = 'button';
    row.className = 'contact-inspector-row';
    row.innerHTML =
      '<i class="bi ' + icon + '"></i>' +
      '<div class="contact-inspector-row-text">' +
      '<div class="contact-inspector-row-primary">' + primary + '</div>' +
      (secondary ? '<div class="contact-inspector-row-secondary">' + secondary + '</div>' : '') +
      '</div>';
    if (onClick) row.onclick = onClick;
    return row;
  }

  function createAction(icon, label, onClick, accent = false) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'contact-inspector-action' + (accent ? ' is-accent' : '');
    btn.innerHTML = '<i class="bi ' + icon + '"></i><span>' + label + '</span>';
    btn.onclick = onClick;
    return btn;
  }

  const infoSection = createSection('About and phone number', 'Saved contact details');

  const editor = document.createElement('div');
  editor.className = 'contact-inspector-editor';
  editor.innerHTML = '<div class="contact-inspector-field-label">Edit contact</div>';
  const editorRow = document.createElement('div');
  editorRow.className = 'contact-inspector-editor-row';
  const nameInp = document.createElement('input');
  nameInp.type = 'text';
  nameInp.className = 'contact-inspector-input';
  nameInp.value = currentName;
  nameInp.placeholder = 'Display name';
  async function saveName() {
    const newName = nameInp.value.trim();
    if (!newName || newName === currentName) { nameInp.value = currentName; return; }
    try {
      const r = await apiFetch('/api/contacts/add', { method: 'POST', body: JSON.stringify({ sessionId: state.activeSessionId, phone, name: newName }) });
      const d = await r.json();
      if (!d.success) throw new Error(d.message || 'Failed to save name');
      updateCachedContactName(jid, newName);
      currentName = newName;
      if (chatTitle) chatTitle.textContent = newName;
      if (!currentProfilePicture) {
        if (chatHeaderAvatar) { chatHeaderAvatar.innerHTML = ''; chatHeaderAvatar.textContent = getInitial(newName); }
      }
      if (typeof renderChats === 'function') renderChats();
      showToast('Name saved');
    } catch (e) {
      showToast(e.message || 'Failed to save name');
      nameInp.value = currentName;
    }
  }
  focusEditor = () => {
    editor.scrollIntoView({ behavior: 'smooth', block: 'center' });
    requestAnimationFrame(() => {
      nameInp.focus();
      nameInp.select();
    });
  };
  nameInp.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); saveName(); } };
  const saveBtn = document.createElement('button');
  saveBtn.type = 'button';
  saveBtn.className = 'contact-inspector-inline-btn';
  saveBtn.textContent = 'Save';
  saveBtn.onclick = saveName;
  editorRow.appendChild(nameInp);
  editorRow.appendChild(saveBtn);
  editor.appendChild(editorRow);
  infoSection.appendChild(editor);

  if (phone) infoSection.appendChild(createRow('bi-telephone', '+' + escapeHtml(phone), 'Mobile', () => {
    navigator.clipboard.writeText('+' + phone).then(() => showToast('Copied')).catch(() => showToast('Copy failed'));
  }));

  const aboutRow = createRow('bi-chat-quote', 'Loading about...', 'WhatsApp profile text');
  const presenceRow = createRow('bi-activity', 'Checking activity...', 'Presence and last seen');
  const registrationRow = createRow('bi-shield-check', 'Checking account...', 'Registration status');
  const disappearingRow = createRow('bi-clock-history', 'Checking disappearing messages...', 'Default disappearing timer');
  const businessRow = createRow('bi-briefcase', 'Checking business profile...', 'Business details');
  infoSection.appendChild(aboutRow);
  infoSection.appendChild(presenceRow);
  infoSection.appendChild(registrationRow);
  infoSection.appendChild(disappearingRow);
  infoSection.appendChild(businessRow);

  if (canHideInDetail && phone) {
    const hideBtn = createAction('bi-eye' + (isHidden ? '' : '-slash'), isHidden ? 'Hidden' : 'Hide', async () => {
      try {
        await apiFetch('/api/contacts/hide', { method: 'POST', body: JSON.stringify({ sessionId: state.activeSessionId, phones: [phone.replace(/\D/g, '')], hidden: !isHidden }) });
        isHidden = !isHidden;
        updateCachedContactHidden(contact, isHidden);
        hideBtn.innerHTML = '<i class="bi bi-eye' + (isHidden ? '' : '-slash') + '"></i><span>' + (isHidden ? 'Hidden' : 'Hide') + '</span>';
        showToast(isHidden ? 'Contact hidden' : 'Contact unhidden');
      } catch (e) { showToast('Failed: ' + (e.message || 'Error')); }
    });
    hideBtn.style.margin = '0 16px 16px';
    infoSection.appendChild(hideBtn);
  }
  body.appendChild(infoSection);

  const activitySection = createSection('Shared history', 'Groups in common and recent conversation');
  const groupsWrap = document.createElement('div');
  groupsWrap.className = 'contact-inspector-subsection';
  groupsWrap.innerHTML = '<div class="contact-inspector-subtitle">Groups in common</div>';
  const groupsPlaceholder = document.createElement('div');
  groupsPlaceholder.className = 'contact-inspector-placeholder';
  groupsPlaceholder.textContent = 'Loading...';
  groupsWrap.appendChild(groupsPlaceholder);
  activitySection.appendChild(groupsWrap);
  (async () => {
    try {
      const r = await apiFetch('/api/groups', { method: 'POST', body: JSON.stringify({ sessionId: state.activeSessionId }) });
      const d = await r.json();
      groupsPlaceholder.remove();
      const targetAliases = new Set(typeof _collectIdentityAliases === 'function' ? _collectIdentityAliases(contact) : _contactIdentityAliases(contact));
      const groups = (d.success ? (d.data || []) : []).filter(g => Array.isArray(g.participants) && g.participants.some((p) => {
        const participantAliases = typeof _collectIdentityAliases === 'function' ? _collectIdentityAliases(p) : _contactIdentityAliases(p);
        return participantAliases.some((alias) => targetAliases.has(alias));
      }));
      if (!groups.length) {
        const empty = document.createElement('div');
        empty.className = 'contact-inspector-placeholder';
        empty.textContent = 'No shared groups';
        groupsWrap.appendChild(empty);
        return;
      }
      groups.forEach(g => {
        const row = document.createElement('button');
        row.type = 'button';
        row.className = 'contact-inspector-list-item';
        const av = document.createElement('div');
        av.style.cssText = 'width:32px;height:32px;border-radius:50%;background:var(--bg-3);display:flex;align-items:center;justify-content:center;font-size:13px;font-weight:600;flex-shrink:0;color:var(--text-1);';
        av.textContent = getInitial(g.name || g.id || '?');
        const info = document.createElement('div');
        info.className = 'flex-1-min0';
        info.innerHTML = '<div class="contact-inspector-list-title">' + escapeHtml(g.name || g.id) + '</div><div class="contact-inspector-list-meta">Open group chat</div>';
        row.appendChild(av);
        row.appendChild(info);
        row.onclick = () => _navigateToChat(g.id);
        groupsWrap.appendChild(row);
      });
    } catch { groupsPlaceholder.textContent = 'Could not load'; }
  })();

  const messagesWrap = document.createElement('div');
  messagesWrap.className = 'contact-inspector-subsection';
  messagesWrap.innerHTML = '<div class="contact-inspector-subtitle">Recent messages</div>';
  const msgsPlaceholder = document.createElement('div');
  msgsPlaceholder.className = 'contact-inspector-placeholder';
  msgsPlaceholder.textContent = 'Loading...';
  messagesWrap.appendChild(msgsPlaceholder);
  activitySection.appendChild(messagesWrap);
  (async () => {
    try {
      const r = await apiFetch('/api/chats/messages', { method: 'POST', body: JSON.stringify({ sessionId: state.activeSessionId, chatId: jid, limit: 8 }) });
      const d = await r.json();
      msgsPlaceholder.remove();
      const messages = d.success ? (d.data?.messages || d.data || []) : [];
      if (!messages.length) {
        const empty = document.createElement('div');
        empty.className = 'contact-inspector-placeholder';
        empty.textContent = 'No message history';
        messagesWrap.appendChild(empty);
        return;
      }
      messages.slice().reverse().forEach(m => {
        const row = document.createElement('button');
        row.type = 'button';
        row.className = 'contact-inspector-message';
        const ts = m.timestamp ? new Date(m.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '';
        const preview = escapeHtml((m.text || m.caption || '[' + (m.type || 'msg') + ']').substring(0, 80));
        row.innerHTML = '<div class="contact-inspector-message-top"><span class="contact-inspector-message-preview" style="color:' + (m.fromMe ? '#00a884' : 'var(--text-1)') + ';">' + preview + '</span><span class="contact-inspector-message-time">' + ts + '</span></div>';
        row.onclick = () => _navigateToChat(jid);
        messagesWrap.appendChild(row);
      });
      const openBtn = document.createElement('button');
      openBtn.type = 'button';
      openBtn.className = 'contact-inspector-footer-link';
      openBtn.textContent = 'Open conversation';
      openBtn.onclick = () => _navigateToChat(jid);
      messagesWrap.appendChild(openBtn);
    } catch { msgsPlaceholder.textContent = 'Could not load'; }
  })();
  body.appendChild(activitySection);

  const idSection = createSection('Identifiers', 'Technical WhatsApp identifiers');
  idSection.appendChild(createRow('bi-hash', escapeHtml(jid), 'WhatsApp JID'));
  if (contact.lid) idSection.appendChild(createRow('bi-person-vcard', escapeHtml(contact.lid), 'WhatsApp LID'));
  body.appendChild(idSection);

  (async () => {
    try {
      const [profileResult, chatInfoResult] = await Promise.allSettled([
        apiFetch('/api/contacts/profile', {
          method: 'POST',
          body: JSON.stringify({ sessionId: state.activeSessionId, jid }),
        }).then((res) => res.json()),
        apiFetch('/api/chats/info', {
          method: 'POST',
          body: JSON.stringify({ sessionId: state.activeSessionId, chatId: jid }),
        }).then((res) => res.json()),
      ]);
      const profileData = profileResult.status === 'fulfilled' && profileResult.value?.success
        ? (profileResult.value.data || {})
        : {};
      const chatInfoData = chatInfoResult.status === 'fulfilled' && chatInfoResult.value?.success
        ? (chatInfoResult.value.data || {})
        : {};
      const mergedIdentity = typeof _mergeIdentityRecord === 'function'
        ? _mergeIdentityRecord(chatInfoData, profileData)
        : { ...profileData, ...chatInfoData };
      const merged = { ...profileData, ...chatInfoData, ...mergedIdentity, businessProfile: profileData.businessProfile || chatInfoData.businessProfile || null };
      const aboutText = merged.about || merged.description || '';
      if (aboutText) {
        aboutRow.style.display = '';
        aboutRow.querySelector('.contact-inspector-row-primary').innerHTML = escapeHtml(aboutText);
      } else {
        aboutRow.style.display = 'none';
      }

      const liveName = (typeof _pickIdentityDisplayName === 'function'
        ? _pickIdentityDisplayName(merged)
        : (window.WhatsApiIdentity?.pickDisplayName ? window.WhatsApiIdentity.pickDisplayName(merged) : String(merged.display_name || merged.displayName || merged.name || merged.verified_name || merged.verifiedName || merged.short_name || merged.shortName || merged.push_name || merged.pushName || '').trim()));
      if (liveName && !liveName.includes('@') && (typeof isPhoneLikeLabel !== 'function' || !isPhoneLikeLabel(liveName))) {
        if (chatTitle) chatTitle.textContent = liveName;
      }
      const livePicture = merged.profilePicture || merged.profilePicUrl || null;
      if (livePicture) {
        currentProfilePicture = livePicture;
        if (chatHeaderAvatar) {
          populateAvatarElement(chatHeaderAvatar, {
            displayName: liveName || displayName,
            pictureUrl: livePicture,
            target: contact.lid || jid || phone || '',
            type: 'image',
          });
        }
      }

      if (merged.presenceStatus === 'available') {
        presenceRow.style.display = '';
        presenceRow.querySelector('.contact-inspector-row-primary').textContent = 'Online';
        presenceRow.querySelector('.contact-inspector-row-secondary').textContent = 'Currently active';
      } else if (merged.lastSeen) {
        presenceRow.style.display = '';
        const lastSeenLabel = 'Last seen ' + _formatLastSeen(merged.lastSeen);
        presenceRow.querySelector('.contact-inspector-row-primary').textContent = lastSeenLabel;
        presenceRow.querySelector('.contact-inspector-row-secondary').textContent = 'Recent activity';
      } else {
        presenceRow.style.display = 'none';
      }
      if (merged.isRegistered === false && merged.registrationChecked === true) {
        registrationRow.querySelector('.contact-inspector-row-primary').textContent = 'Not registered on WhatsApp';
        registrationRow.querySelector('.contact-inspector-row-secondary').textContent = 'Registration check completed';
      } else {
        registrationRow.querySelector('.contact-inspector-row-primary').textContent = 'Registered on WhatsApp';
        registrationRow.querySelector('.contact-inspector-row-secondary').textContent = 'Account looks active';
      }
      const disappearingSeconds = Number(merged.disappearingDuration || 0);
      if (disappearingSeconds > 0) {
        const days = Math.floor(disappearingSeconds / 86400);
        const hours = Math.floor((disappearingSeconds % 86400) / 3600);
        const minutes = Math.floor((disappearingSeconds % 3600) / 60);
        const durationLabel = days > 0 ? `${days} day${days === 1 ? '' : 's'}`
          : hours > 0 ? `${hours} hour${hours === 1 ? '' : 's'}`
          : `${Math.max(minutes, 1)} minute${Math.max(minutes, 1) === 1 ? '' : 's'}`;
        disappearingRow.querySelector('.contact-inspector-row-primary').textContent = durationLabel;
        disappearingRow.querySelector('.contact-inspector-row-secondary').textContent = 'Default disappearing timer';
      } else {
        disappearingRow.querySelector('.contact-inspector-row-primary').textContent = 'Off';
        disappearingRow.querySelector('.contact-inspector-row-secondary').textContent = 'No disappearing timer';
      }
      const businessProfile = merged.businessProfile && typeof merged.businessProfile === 'object' ? merged.businessProfile : null;
      if (businessProfile) {
        const businessLabel = businessProfile.category || businessProfile.description || businessProfile.email || 'Business account';
        const businessSecondary = businessProfile.website?.[0] || businessProfile.address || 'Live WhatsApp business profile';
        businessRow.querySelector('.contact-inspector-row-primary').textContent = businessLabel;
        businessRow.querySelector('.contact-inspector-row-secondary').textContent = businessSecondary;
      } else if (merged.isBusiness) {
        businessRow.querySelector('.contact-inspector-row-primary').textContent = 'Business account';
        businessRow.querySelector('.contact-inspector-row-secondary').textContent = 'No public business profile details';
      } else {
        businessRow.querySelector('.contact-inspector-row-primary').textContent = 'Personal account';
        businessRow.querySelector('.contact-inspector-row-secondary').textContent = 'No business profile';
      }
    } catch {
      aboutRow.style.display = 'none';
      presenceRow.style.display = 'none';
      registrationRow.querySelector('.contact-inspector-row-primary').textContent = 'Registration unavailable';
      disappearingRow.querySelector('.contact-inspector-row-primary').textContent = 'Unavailable';
      businessRow.querySelector('.contact-inspector-row-primary').textContent = 'Unavailable';
    }
  })();
}

// =============================================================
