function createNewGroupPrompt() {
  if (!state.activeSessionId) { showToast('Select a session first.'); return; }

  const overlay = document.createElement('div');
  overlay.className = 'overlay';

  const card = document.createElement('div');
  card.className = 'overlay-card';

  const hdr = document.createElement('div');
  hdr.style.cssText = 'padding:16px 20px;border-bottom:1px solid var(--bg-3);display:flex;align-items:center;justify-content:space-between;flex-shrink:0';
  hdr.innerHTML = '<span style="font-size:15px;font-weight:600;color:var(--text-1)">New Group</span>';
  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.innerHTML = '<i class="bi bi-x-lg"></i>';
  closeBtn.style.cssText = 'background:none;border:none;color:var(--text-2);cursor:pointer;font-size:18px;padding:0 4px;';
  closeBtn.onclick = () => overlay.remove();
  hdr.appendChild(closeBtn);
  card.appendChild(hdr);

  const body = document.createElement('div');
  body.style.cssText = 'flex:1;overflow-y:auto;padding:16px 20px;';
  card.appendChild(body);

  // Group name
  const nameInp = document.createElement('input');
  nameInp.type = 'text';
  nameInp.placeholder = 'Group name';
  nameInp.style.cssText = 'width:100%;background:var(--bg-3);border:1px solid var(--bg-4);border-radius:8px;padding:9px 12px;color:var(--text-1);font-size:14px;outline:none;box-sizing:border-box;margin-bottom:14px;';

  const nameLbl = document.createElement('div');
  nameLbl.className = 'label-sm';
  nameLbl.textContent = 'Group Name';
  body.appendChild(nameLbl);
  body.appendChild(nameInp);

  // Selected participants list
  const selectedMap = new Map(); // jid → {name, phone}
  const chipsEl = document.createElement('div');
  chipsEl.style.cssText = 'display:flex;flex-wrap:wrap;gap:6px;margin-bottom:10px;min-height:28px;';
  body.appendChild(chipsEl);

  function updateChips() {
    chipsEl.innerHTML = '';
    selectedMap.forEach((c, jid) => {
      const resolvedName = (typeof resolveContactDisplayName === 'function' ? resolveContactDisplayName(jid) : '') || (window.WhatsApiIdentity?.pickDisplayName ? window.WhatsApiIdentity.pickDisplayName(c) : '') || (c.phone ? '+' + c.phone : '') || 'Unknown';
      const chip = document.createElement('div');
      chip.style.cssText = 'display:flex;align-items:center;gap:6px;background:var(--bg-3);border-radius:20px;padding:3px 8px 3px 3px;';
      const av = document.createElement('div');
      av.style.cssText = 'width:26px;height:26px;border-radius:50%;background:#00a884;display:flex;align-items:center;justify-content:center;font-size:10px;font-weight:600;color:#fff;flex-shrink:0;overflow:hidden;';
      if (c.profilePicture) {
        const img = document.createElement('img');
        img.src = c.profilePicture;
        img.style.cssText = 'width:100%;height:100%;object-fit:cover;';
        img.onerror = () => { img.remove(); av.textContent = getInitial(resolvedName); };
        av.appendChild(img);
      } else { av.textContent = getInitial(resolvedName || '?'); }
      const lbl = document.createElement('span');
      lbl.style.cssText = 'font-size:12px;color:var(--text-1);max-width:90px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;';
      lbl.textContent = resolvedName;
      const xBtn = document.createElement('button');
      xBtn.type = 'button'; xBtn.innerHTML = '&times;';
      xBtn.style.cssText = 'background:none;border:none;color:var(--text-2);cursor:pointer;padding:0;font-size:14px;line-height:1;';
      xBtn.onclick = () => { selectedMap.delete(jid); updateChips(); };
      chip.appendChild(av); chip.appendChild(lbl); chip.appendChild(xBtn);
      chipsEl.appendChild(chip);
    });
  }

  // Contact search
  const searchLbl = document.createElement('div');
  searchLbl.className = 'label-sm';
  searchLbl.textContent = 'Add Participants';
  body.appendChild(searchLbl);

  const searchInp = document.createElement('input');
  searchInp.type = 'text';
  searchInp.placeholder = 'Search contacts or enter phone number…';
  searchInp.style.cssText = 'width:100%;background:var(--bg-3);border:1px solid var(--bg-4);border-radius:8px;padding:8px 12px;color:var(--text-1);font-size:13px;outline:none;box-sizing:border-box;margin-bottom:8px;';

  const resultsEl = document.createElement('div');
  resultsEl.style.cssText = 'max-height:260px;overflow-y:auto;margin-bottom:10px;';

  body.appendChild(searchInp);
  body.appendChild(resultsEl);

  const _pageLimit = 50;
  let _contactOffset = 0;
  let _contactHasMore = true;
  let _contactLoading = false;

  async function _loadContacts(search, reset = false) {
    if (_contactLoading) return;
    if (!reset && !_contactHasMore) return;
    _contactLoading = true;
    if (reset) { _contactOffset = 0; _contactHasMore = true; }
    const returned = await loadGroupContactSuggestions(search, resultsEl, selectedMap, updateChips, {
      offset: _contactOffset,
      limit: _pageLimit,
      append: !reset && _contactOffset > 0,
    });
    _contactHasMore = returned === _pageLimit;
    _contactOffset += returned;
    _contactLoading = false;
  }

  resultsEl.addEventListener('scroll', () => {
    if (resultsEl.scrollTop + resultsEl.clientHeight >= resultsEl.scrollHeight - 60) {
      _loadContacts(searchInp.value.trim());
    }
  });

  let searchTimer;
  searchInp.addEventListener('input', () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => _loadContacts(searchInp.value.trim(), true), 250);
  });
  _loadContacts('');

  const errEl = document.createElement('div');
  errEl.className = 'error-msg';
  body.appendChild(errEl);

  const createBtn = document.createElement('button');
  createBtn.type = 'button';
  createBtn.textContent = 'Create Group';
  createBtn.className = 'btn-primary-full';
  createBtn.onclick = async () => {
    if (createBtn.disabled) return;
    errEl.style.display = 'none';
    const name = nameInp.value.trim();
    if (!name) { errEl.textContent = 'Group name is required'; errEl.style.display = ''; return; }
    if (name.length > 128) {
      errEl.textContent = 'Group name is too long (max 128 characters)';
      errEl.style.display = '';
      return;
    }
    const participants = [...selectedMap.keys()]
      .map((j) => (typeof _extractIdentityPhone === 'function' ? _extractIdentityPhone(j) : String(j).replace(/@.*/, '').replace(/\D/g, '')))
      .filter(Boolean);
    createBtn.disabled = true; // prevent duplicate group creation on double-click
    try {
      await createGroup(name, participants);
      overlay.remove();
    } catch (err) {
      errEl.textContent = err.message || 'Failed to create group';
      errEl.style.display = '';
      createBtn.disabled = false;
    }
  };
  body.appendChild(createBtn);

  overlay.appendChild(card);
  document.body.appendChild(overlay);
  // Create group is a form — no backdrop close
}


async function loadGroupContactSuggestions(
  search,
  container,
  selectedMap,
  updateChips,
  opts = {}
) {
  const {
    offset = 0,
    limit = 50,
    append = false,
    excludePhones = null,
    excludeJids = null,
  } = opts;
  const excludePhoneSet = excludePhones instanceof Set ? excludePhones : new Set(excludePhones || []);
  const excludeJidSet = excludeJids instanceof Set ? excludeJids : new Set(excludeJids || []);
  const hasExclusions = excludePhoneSet.size > 0 || excludeJidSet.size > 0;

  if (!append) {
    container.innerHTML = '<div style="padding:16px;text-align:center;color:var(--text-2);font-size:13px;">Loading…</div>';
  } else {
    // Prevent double spinners — keep only one loader at a time
    const existingLoader = container.querySelector('#__contactsLoadMoreLoader');
    if (!existingLoader) {
      const loader = document.createElement('div');
      loader.id = '__contactsLoadMoreLoader';
      loader.style.cssText = 'padding:14px 16px;text-align:center;color:var(--text-2);font-size:12px;';
      loader.textContent = 'Loading more…';
      container.appendChild(loader);
    }
  }

  let _apiContactsLen = 0;
  try {
    const res = await apiFetch('/api/contacts', {
      method: 'POST',
      body: JSON.stringify({
        sessionId: state.activeSessionId,
        search,
        limit,
        offset,
        contactType: 'saved',
      }),
    });
    const data = await res.json();
    _apiContactsLen = Array.isArray(data?.data?.contacts) ? data.data.contacts.length : 0;
    // Filter out bogus contacts (phone "0", empty, or same as JID number-only)
    const apiContacts = data.data?.contacts || [];
    const contacts = apiContacts.filter((c) => {
      const identity = window.WhatsApiIdentity?.resolveDirectContactIdentity
        ? window.WhatsApiIdentity.resolveDirectContactIdentity(c)
        : c;
      const phoneDigits = typeof _extractIdentityPhone === 'function'
        ? _extractIdentityPhone(identity?.phone, identity?.pn, identity?.phoneNumber, identity?.pnJid, identity?.jid, identity?.id)
        : String(identity?.phone || identity?.pn || '').replace(/\D/g, '');
      if (!phoneDigits || phoneDigits === '0' || phoneDigits.length < 5) return false;
      const jid = identity?.jid || (phoneDigits ? phoneDigits + '@s.whatsapp.net' : '');
      if (typeof isOpaqueIdentityJid === 'function' && isOpaqueIdentityJid(jid)) return false;
      if (excludePhoneSet.has(phoneDigits)) return false;
      if (excludeJidSet.has(jid)) return false;
      return true;
    });

    if (!append) container.innerHTML = '';
    // Remove loader if present
    const loaderEl = container.querySelector('#__contactsLoadMoreLoader');
    if (loaderEl) loaderEl.remove();

    // "Add by phone" option when search looks like a number (only first page)
    if (!append && search && /^\+?[\d\s\-()]{6,}$/.test(search)) {
      const phone = search.replace(/\D/g, '');
      const jid = phone + '@s.whatsapp.net';
      if (!excludePhoneSet.has(phone) && !selectedMap.has(jid)) {
        const row = _buildContactRow(
          { id: jid, phone, name: null, profilePicture: null },
          false, true
        );
        row.querySelector('.__nameEl').textContent = '+' + phone;
        row.querySelector('.__subEl').textContent = 'Tap to add by number';
        row.onclick = () => {
          selectedMap.set(jid, { name: null, phone, profilePicture: null });
          updateChips();
          row.remove(); // Remove "add by phone" row after it's been added — no reload needed
        };
        container.appendChild(row);
      }
    }

    // Section header
    if (!append && contacts.length) {
      const sec = document.createElement('div');
      sec.style.cssText = 'padding:8px 16px 4px;font-size:11px;font-weight:600;color:var(--text-2);text-transform:uppercase;letter-spacing:0.5px;';
      sec.textContent = search ? 'Contacts' : 'All Contacts';
      container.appendChild(sec);
    }

    contacts.forEach(c => {
      const identity = window.WhatsApiIdentity?.resolveDirectContactIdentity
        ? window.WhatsApiIdentity.resolveDirectContactIdentity(c)
        : c;
      const cPhone = typeof _extractIdentityPhone === 'function'
        ? _extractIdentityPhone(identity?.phone, identity?.pn, identity?.phoneNumber, identity?.pnJid, identity?.jid, identity?.id)
        : String(identity?.phone || identity?.pn || '').replace(/\D/g, '');
      const jid = identity?.jid || (cPhone + '@s.whatsapp.net');
      if (!jid || !cPhone) return;
      const isSelected = selectedMap.has(jid);
      const resolvedName = identity?.name
        || (typeof resolveContactDisplayName === 'function' ? resolveContactDisplayName(jid) : '')
        || `+${cPhone}`;
      const displayName = resolvedName || `+${cPhone}`;
      const subText = cPhone ? `+${cPhone}` : 'WhatsApp contact';
      const row = _buildContactRow(identity, isSelected, false);
      row.querySelector('.__nameEl').textContent = displayName;
      row.querySelector('.__subEl').textContent = subText;
      row.onclick = () => {
        const nowSelected = !selectedMap.has(jid);
        if (nowSelected) selectedMap.set(jid, {
          name: displayName && displayName !== `+${cPhone}` ? displayName : null,
          phone: cPhone,
          profilePicture: identity.profilePicture || identity.profilePicUrl || null,
        });
        else selectedMap.delete(jid);
        // Update row state in-place — no reload, no scroll jump
        row._isSelected = nowSelected;
        row.style.background = nowSelected ? 'rgba(0,168,132,0.08)' : '';
        const avw = row.querySelector('.__avWrap');
        const existingCk = avw?.querySelector('.__ck');
        if (nowSelected && !existingCk && avw) {
          const ck = document.createElement('div');
          ck.className = '__ck';
          ck.style.cssText = 'position:absolute;inset:0;border-radius:50%;background:rgba(0,168,132,0.85);display:flex;align-items:center;justify-content:center;';
          ck.innerHTML = '<i class="bi bi-check-lg" style="color:#fff;font-size:20px;"></i>';
          avw.appendChild(ck);
        } else if (!nowSelected && existingCk) {
          existingCk.remove();
        }
        updateChips();
      };
      container.appendChild(row);
    });

    if (!append && !contacts.length && !search && !hasExclusions) {
      container.innerHTML = '<div style="padding:32px 16px;text-align:center;color:var(--text-2);font-size:13px;"><i class="bi bi-people" style="font-size:28px;display:block;margin-bottom:8px;opacity:0.4;"></i>No named contacts found.<br><span style="font-size:12px;">Enter a phone number above to add manually.</span></div>';
    } else if (!append && !contacts.length && search && !hasExclusions) {
      container.innerHTML += '<div style="padding:12px 16px;color:var(--text-2);font-size:13px;">No named contacts match your search.</div>';
    }
  } catch {
    if (!append) {
      container.innerHTML = '<div style="padding:12px 16px;color:#ef4444;font-size:13px;">Failed to load contacts.</div>';
    }
  }

  // Return API contact count for pagination ("has more" detection)
  return _apiContactsLen;
}


function _buildContactRow(c, isSelected, isPhone) {
  const row = document.createElement('div');
  row.style.cssText = `display:flex;align-items:center;gap:12px;padding:10px 16px;cursor:pointer;background:${isSelected ? 'rgba(0,168,132,0.08)' : ''};transition:background 0.1s;`;
  row._isSelected = isSelected;
  row.onmouseenter = () => { if (!row._isSelected) row.style.background = 'rgba(255,255,255,0.04)'; };
  row.onmouseleave = () => { row.style.background = row._isSelected ? 'rgba(0,168,132,0.08)' : ''; };

  // Avatar
  const avWrap = document.createElement('div');
  avWrap.className = '__avWrap';
  avWrap.style.cssText = 'width:46px;height:46px;border-radius:50%;flex-shrink:0;position:relative;';
  const identity = window.WhatsApiIdentity?.resolveDirectContactIdentity
    ? window.WhatsApiIdentity.resolveDirectContactIdentity(c)
    : c;
  const pic = identity?.profilePicture || identity?.profilePicUrl || c.profilePicture || c.profilePicUrl || '';
  const resolvedName = identity?.name
    || (typeof resolveContactDisplayName === 'function'
      ? resolveContactDisplayName(identity?.jid || c.jid || c.id || ((c.phone || c.pn || '') + '@s.whatsapp.net'))
      : '')
    || (window.WhatsApiIdentity?.pickDisplayName ? window.WhatsApiIdentity.pickDisplayName(c) : '')
    || identity?.phone
    || c.phone
    || '?';
  const initial = isPhone ? '#' : getInitial(resolvedName);
  if (!isPhone && typeof populateAvatarElement === 'function') {
    populateAvatarElement(avWrap, {
      displayName: resolvedName,
      pictureUrl: pic,
      target: identity?.jid || identity?.id || identity?.lid || c.jid || c.id || c.phone || c.pn || '',
      type: 'preview',
    });
  } else if (pic) {
    avWrap.innerHTML = `<img src="${pic}" style="width:100%;height:100%;border-radius:50%;object-fit:cover;" loading="lazy" onerror="this.style.display='none';this.nextSibling.style.display='flex'">` +
      `<div style="display:none;width:46px;height:46px;border-radius:50%;background:var(--bg-3);align-items:center;justify-content:center;font-size:17px;font-weight:600;color:#fff;">${initial}</div>`;
  } else {
    avWrap.innerHTML = `<div style="width:46px;height:46px;border-radius:50%;background:#536471;display:flex;align-items:center;justify-content:center;font-size:18px;font-weight:700;color:#fff;">${initial}</div>`;
  }

  // Check overlay when selected
  if (isSelected) {
    const ck = document.createElement('div');
    ck.className = '__ck';
    ck.style.cssText = 'position:absolute;inset:0;border-radius:50%;background:rgba(0,168,132,0.85);display:flex;align-items:center;justify-content:center;';
    ck.innerHTML = '<i class="bi bi-check-lg" style="color:#fff;font-size:20px;"></i>';
    avWrap.appendChild(ck);
  }

  // Info
  const info = document.createElement('div');
  info.className = 'flex-1-min0';
  const nameEl = document.createElement('div');
  nameEl.className = '__nameEl';
  nameEl.style.cssText = 'font-size:14px;color:var(--text-1);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:500;';
  const subEl = document.createElement('div');
  subEl.className = '__subEl';
  subEl.style.cssText = 'font-size:12px;color:var(--text-2);margin-top:1px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;';
  info.appendChild(nameEl);
  info.appendChild(subEl);

  row.appendChild(avWrap);
  row.appendChild(info);
  return row;
}


async function createGroup(name, participants) {
  let data = null;
  try {
    const res = await apiFetch('/api/groups/create', {
      method: 'POST',
      body: JSON.stringify({
        sessionId: state.activeSessionId,
        name,
        participants,
      }),
    });
    data = await res.json().catch(() => ({}));
    if (!res.ok || !data.success) {
      // Throw so the caller keeps the form (and the user's participant
      // selection) open with the error visible instead of silently closing.
      throw new Error(data.message || 'Failed to create group');
    }
    loadChats();
  } catch (err) {
    if (err instanceof TypeError && data === null) {
      throw new Error('Network error: failed to reach the server');
    }
    throw err;
  }
}



function exportGroupMembersCSV(info) {
  if (!info || !Array.isArray(info.participants)) return;
  const rows = [['Name', 'Phone', 'JID', 'Admin']];
  info.participants.forEach((p) => {
    const phone = typeof _extractIdentityPhone === 'function'
      ? _extractIdentityPhone(p.phone, p.pn, p.jid, p.id)
      : (p.phone || (p.jid ? p.jid.replace(/@.*/, '') : ''));
    rows.push([p.name || '', phone, p.jid || '', p.isAdmin ? 'Yes' : 'No']);
  });
  const csv = rows.map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\n');
  const blob = new Blob([csv], { type: 'text/csv' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `${(info.name || 'group').replace(/\s+/g, '_')}_members.csv`;
  a.click();
  URL.revokeObjectURL(a.href);
}



function addGroupMembersPrompt() {
  if (!state.activeSessionId || !state.activeChatId) return;

  const overlay = document.createElement('div');
  overlay.className = 'overlay';

  const card = document.createElement('div');
  card.className = 'overlay-card ';

  // Header
  const hdr = document.createElement('div');
  hdr.style.cssText = 'padding:14px 20px;background:var(--bg-2);display:flex;align-items:center;gap:12px;flex-shrink:0;';
  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.innerHTML = '<i class="bi bi-arrow-left"></i>';
  closeBtn.style.cssText = 'background:none;border:none;color:var(--text-2);cursor:pointer;font-size:18px;padding:0;line-height:1;';
  closeBtn.onclick = () => overlay.remove();
  const titleWrap = document.createElement('div');
  titleWrap.className = 'flex-1-min0';
  titleWrap.innerHTML = '<div style="font-size:15px;font-weight:600;color:var(--text-1);">Add Members</div><div id="_addMemberCount" style="font-size:12px;color:var(--text-2);margin-top:1px;">Select contacts to add</div>';
  hdr.appendChild(closeBtn);
  hdr.appendChild(titleWrap);
  card.appendChild(hdr);

  // Selected chips bar (hidden when empty)
  const chipsWrap = document.createElement('div');
  chipsWrap.style.cssText = 'display:none;padding:8px 16px;background:var(--bg-2);border-bottom:1px solid var(--bg-3);flex-wrap:wrap;gap:6px;flex-shrink:0;';
  card.appendChild(chipsWrap);

  // Search bar
  const searchWrap = document.createElement('div');
  searchWrap.style.cssText = 'padding:8px 16px;background:var(--bg-2);border-bottom:1px solid var(--bg-3);flex-shrink:0;';
  const searchInp = document.createElement('input');
  searchInp.type = 'text';
  searchInp.placeholder = 'Search contacts or enter phone…';
  searchInp.style.cssText = 'width:100%;background:var(--bg-3);border:none;border-radius:8px;padding:8px 14px;color:var(--text-1);font-size:13px;outline:none;box-sizing:border-box;';
  searchWrap.appendChild(searchInp);
  card.appendChild(searchWrap);

  // Results list
  const resultsEl = document.createElement('div');
  resultsEl.className = 'scroll-y';
  card.appendChild(resultsEl);

  // Footer
  const footer = document.createElement('div');
  footer.style.cssText = 'padding:12px 16px;background:var(--bg-2);border-top:1px solid var(--bg-3);flex-shrink:0;display:flex;align-items:center;gap:10px;';
  const errEl = document.createElement('div');
  errEl.style.cssText = 'flex:1;color:#ef4444;font-size:12px;display:none;';
  const addBtn = document.createElement('button');
  addBtn.type = 'button';
  addBtn.innerHTML = '<i class="bi bi-person-plus-fill me-2"></i>Add Members';
  addBtn.style.cssText = 'background:#00a884;border:none;color:#111b21;border-radius:20px;padding:9px 22px;font-size:13px;font-weight:600;cursor:pointer;flex-shrink:0;opacity:0.4;pointer-events:none;transition:opacity 0.15s;';
  footer.appendChild(errEl);
  footer.appendChild(addBtn);
  card.appendChild(footer);

  const selectedMap = new Map();

  // Exclude contacts who are already in the group (so they don't show up in suggestions)
  const participants = Array.isArray(state.activeChatInfo?.participants)
    ? state.activeChatInfo.participants
    : [];
  const excludePhones = new Set();
  const excludeJids = new Set();
  participants.forEach((p) => {
    if (p?.jid) excludeJids.add(p.jid);
    const jidPhone = typeof _extractIdentityPhone === 'function'
      ? _extractIdentityPhone(p?.phone, p?.pn, p?.jid, p?.id)
      : (p?.phone || (p?.jid ? p.jid.replace(/@.*/, '') : ''));
    const digits = String(jidPhone || '').replace(/\D/g, '');
    if (digits) excludePhones.add(digits);
  });

  const PAGE_LIMIT = 30;
  let _offset = 0;
  let _hasMore = true;
  let _loadingMore = false;
  let _pageSeq = 0;
  let _activeSearch = '';

  function _optsFor(append, offset) {
    return {
      offset,
      limit: PAGE_LIMIT,
      append,
      excludePhones,
      excludeJids,
    };
  }

  async function resetAndLoad() {
    _offset = 0;
    _hasMore = true;
    _pageSeq++;
    const seq = _pageSeq;
    _activeSearch = searchInp.value.trim();
    const apiLen = await loadGroupContactSuggestions(_activeSearch, resultsEl, selectedMap, updateChips, _optsFor(false, 0));
    if (seq !== _pageSeq) return;
    _hasMore = apiLen === PAGE_LIMIT;
    _offset = apiLen;
  }

  async function loadMore() {
    if (!_hasMore || _loadingMore) return;
    _loadingMore = true;
    _pageSeq++;
    const seq = _pageSeq;
    const currentSearch = searchInp.value.trim();
    const apiLen = await loadGroupContactSuggestions(
      currentSearch,
      resultsEl,
      selectedMap,
      updateChips,
      _optsFor(true, _offset)
    );
    _loadingMore = false;
    if (seq !== _pageSeq) return;
    // returned apiLen is the API contact count for this page
    _hasMore = apiLen === PAGE_LIMIT;
    _offset += apiLen;
    if (!_hasMore && apiLen === 0) {
      // silent; user might be excluding a lot
    } else if (!_hasMore) {
      showToast('No more contacts');
    }
  }

  function updateChips() {
    chipsWrap.innerHTML = '';
    const count = selectedMap.size;
    chipsWrap.style.display = count ? 'flex' : 'none';
    const countEl = card.querySelector('#_addMemberCount');
    if (countEl) countEl.textContent = count ? `${count} selected` : 'Select contacts to add';
    addBtn.style.opacity = count ? '1' : '0.4';
    addBtn.style.pointerEvents = count ? 'auto' : 'none';
    selectedMap.forEach((c, jid) => {
      const resolvedName = (typeof resolveContactDisplayName === 'function' ? resolveContactDisplayName(jid) : '') || (window.WhatsApiIdentity?.pickDisplayName ? window.WhatsApiIdentity.pickDisplayName(c) : '') || (c.phone ? '+' + c.phone : '') || 'Unknown';
      const chip = document.createElement('div');
      chip.style.cssText = 'display:flex;align-items:center;gap:7px;background:var(--bg-3);border-radius:20px;padding:4px 10px 4px 4px;';
      const av = document.createElement('div');
      av.style.cssText = 'width:28px;height:28px;border-radius:50%;background:#00a884;display:flex;align-items:center;justify-content:center;font-size:11px;font-weight:600;color:#fff;flex-shrink:0;overflow:hidden;';
      if (c.profilePicture) {
        const img = document.createElement('img');
        img.src = c.profilePicture;
        img.style.cssText = 'width:100%;height:100%;object-fit:cover;';
        img.onerror = () => { img.remove(); av.textContent = getInitial(resolvedName); };
        av.appendChild(img);
      } else { av.textContent = getInitial(resolvedName); }
      const info = document.createElement('div');
      info.style.cssText = 'display:flex;flex-direction:column;max-width:110px;';
      const lbl = document.createElement('span');
      lbl.style.cssText = 'font-size:12px;color:var(--text-1);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;';
      lbl.textContent = resolvedName;
      info.appendChild(lbl);
      if (resolvedName && c.phone && resolvedName !== ('+' + c.phone)) {
        const ph = document.createElement('span');
        ph.style.cssText = 'font-size:10px;color:var(--text-2);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;';
        ph.textContent = '+' + c.phone;
        info.appendChild(ph);
      }
      const xBtn = document.createElement('button');
      xBtn.type = 'button';
      xBtn.innerHTML = '&times;';
      xBtn.style.cssText = 'background:none;border:none;color:var(--text-2);cursor:pointer;padding:0;font-size:14px;line-height:1;';
      xBtn.onclick = (e) => {
        e.stopPropagation();
        selectedMap.delete(jid);
        updateChips();
        resetAndLoad();
      };
      chip.appendChild(av); chip.appendChild(info); chip.appendChild(xBtn);
      chipsWrap.appendChild(chip);
    });
  }

  let st;
  searchInp.addEventListener('input', () => {
    clearTimeout(st);
    st = setTimeout(() => resetAndLoad(), 250);
  });
  // Initial load + set up infinite scrolling
  resultsEl.addEventListener('scroll', () => {
    // near bottom
    if (!resultsEl || resultsEl.scrollHeight <= resultsEl.clientHeight) return;
    if (resultsEl.scrollTop + resultsEl.clientHeight >= resultsEl.scrollHeight - 120) {
      loadMore();
    }
  });
  resetAndLoad();

  addBtn.onclick = async () => {
    errEl.style.display = 'none';
    if (!selectedMap.size) return;
    addBtn.disabled = true;
    addBtn.textContent = 'Adding…';
    const participants = [...selectedMap.keys()]
      .map((j) => (typeof _extractIdentityPhone === 'function' ? _extractIdentityPhone(j) : String(j).replace(/@.*/, '').replace(/\D/g, '')))
      .filter(Boolean);
    try {
      await updateGroupParticipants('add', participants);
      overlay.remove();
    } catch (err) {
      errEl.textContent = err.message;
      errEl.style.display = '';
      addBtn.disabled = false;
      addBtn.innerHTML = '<i class="bi bi-person-plus-fill me-2"></i>Add Members';
    }
  };

  overlay.appendChild(card);
  document.body.appendChild(overlay);
  // Add members is a form — no backdrop close
  setTimeout(() => searchInp.focus(), 50);
}



function _dedupeGroupParticipants(list = []) {
  if (!Array.isArray(list) || !list.length) return [];
  const merged = [];
  const aliasMap = new Map();
  for (const p of list) {
    if (!p) continue;
    const aliases = new Set();
    const add = (v) => {
      const s = String(v || '').trim();
      if (s) aliases.add(s);
      const ph = typeof _extractIdentityPhone === 'function' ? _extractIdentityPhone(s) : String(s).replace(/\D/g, '');
      if (ph) {
        aliases.add(ph);
        aliases.add(`+${ph}`);
        aliases.add(`${ph}@s.whatsapp.net`);
      }
    };
    add(p.id);
    add(p.jid);
    add(p.lid);
    add(p.pn);
    add(p.phoneNumber);
    add(p.phone);
    let matchIdx = -1;
    for (const a of aliases) {
      if (aliasMap.has(a)) {
        matchIdx = aliasMap.get(a);
        break;
      }
    }
    if (matchIdx < 0) {
      const idx = merged.length;
      merged.push({ ...p });
      for (const a of aliases) aliasMap.set(a, idx);
    } else {
      const existing = merged[matchIdx];
      existing.isAdmin = existing.isAdmin || p.isAdmin;
      existing.isSuperAdmin = existing.isSuperAdmin || p.isSuperAdmin;
      if (!existing.phone && p.phone) existing.phone = p.phone;
      if (!existing.pn && p.pn) existing.pn = p.pn;
      if (!existing.lid && p.lid) existing.lid = p.lid;
      if ((!existing.name || existing.name === 'Unknown') && p.name && p.name !== 'Unknown') existing.name = p.name;
      if (!existing.profilePicture && (p.profilePicture || p.profilePicUrl)) existing.profilePicture = p.profilePicture || p.profilePicUrl;
      for (const a of aliases) aliasMap.set(a, matchIdx);
    }
  }
  return merged;
}

function openAllMembersPopup(info) {
  const isNewsletter = !!info?.isNewsletter || String(info?.id || info?.jid || '').endsWith('@newsletter');
  const publicIdentityObfuscated = typeof isPublicMagicLink === 'function' && isPublicMagicLink();
  const rawParticipants = Array.isArray(info?.participants) && info.participants.length
    ? info.participants
    : (isNewsletter && Array.isArray(info?.participantsObserved) ? info.participantsObserved : (Array.isArray(info?.participants) ? info.participants : []));
  const participants = isNewsletter ? rawParticipants : _dedupeGroupParticipants(rawParticipants);
  const subscriberTotal = Number(info?.subscribersCount || info?.subscribers || info?.followers || info?.participantsCount || info?.participantCount || 0) || participants.length;
  const overlay = document.createElement('div');
  overlay.className = 'overlay participant-list-overlay';
  overlay.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,0.7);z-index:9100;display:flex;align-items:center;justify-content:center;';

  const card = document.createElement('div');
  card.className = 'overlay-card';

  const hdr = document.createElement('div');
  hdr.style.cssText = 'padding:14px 20px;border-bottom:1px solid var(--bg-3);display:flex;align-items:center;justify-content:space-between;flex-shrink:0;';
  const titleEl = document.createElement('span');
  titleEl.style.cssText = 'font-size:15px;font-weight:600;color:var(--text-1);';
  titleEl.textContent = isNewsletter
    ? `${subscriberTotal.toLocaleString()} subscribers${participants.length ? ` (${participants.length.toLocaleString()} observed)` : ''}`
    : `${participants.length.toLocaleString()} participants`;
  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.innerHTML = '<i class="bi bi-x-lg"></i>';
  closeBtn.style.cssText = 'background:none;border:none;color:var(--text-2);cursor:pointer;font-size:18px;padding:0 4px;';
  closeBtn.onclick = () => overlay.remove();
  hdr.appendChild(titleEl); hdr.appendChild(closeBtn);
  card.appendChild(hdr);

  const searchInp = document.createElement('input');
  searchInp.type = 'text';
  searchInp.placeholder = isNewsletter ? 'Search subscribers...' : 'Search participants...';
  searchInp.style.cssText = 'background:var(--bg-3);border:none;border-bottom:1px solid var(--bg-3);padding:10px 16px;color:var(--text-1);font-size:13px;outline:none;width:100%;box-sizing:border-box;';
  card.appendChild(searchInp);

  const list = document.createElement('div');
  list.className = 'scroll-y';
  card.appendChild(list);

  let sortedParticipants = null;
  let searchTimer = null;
  function getSortedParticipants() {
    if (sortedParticipants) return sortedParticipants;
    sortedParticipants = Array.isArray(participants)
      ? [...participants].sort((a, b) => {
          const aIsAdmin = !!a.isAdmin || ['ADMIN', 'OWNER'].includes(String(a.role || '').trim().toUpperCase());
          const bIsAdmin = !!b.isAdmin || ['ADMIN', 'OWNER'].includes(String(b.role || '').trim().toUpperCase());
          if (aIsAdmin !== bIsAdmin) return aIsAdmin ? -1 : 1;
          const aIsSuper = !!a.isSuperAdmin;
          const bIsSuper = !!b.isSuperAdmin;
          if (aIsSuper !== bIsSuper) return aIsSuper ? -1 : 1;

          const aIdentity = typeof getParticipantDisplayIdentity === 'function' ? getParticipantDisplayIdentity(a) : null;
          const bIdentity = typeof getParticipantDisplayIdentity === 'function' ? getParticipantDisplayIdentity(b) : null;
          const aName = aIdentity?.name || ((a.name && !String(a.name).includes('@')) ? a.name : ((a.phone ? `+${a.phone}` : null) || 'Unknown'));
          const bName = bIdentity?.name || ((b.name && !String(b.name).includes('@')) ? b.name : ((b.phone ? `+${b.phone}` : null) || 'Unknown'));
          return String(aName).toLowerCase().localeCompare(String(bName).toLowerCase());
        })
      : [];
    return sortedParticipants;
  }

  function renderList(query) {
    list.innerHTML = '';
    const q = (query || '').toLowerCase();
    const rows = getSortedParticipants().filter((pt) => {
      if (publicIdentityObfuscated) return !q || '***'.includes(q);
      const n = (pt.name || '').toLowerCase();
      const ph = (pt.phone || '').toLowerCase();
      return !q || n.includes(q) || ph.includes(q);
    });
    if (!rows.length) {
      const empty = document.createElement('div');
      empty.style.cssText = 'padding:24px 18px;text-align:center;color:var(--text-2);font-size:13px;line-height:1.6;';
      empty.textContent = !participants.length && isNewsletter
        ? 'Subscriber count is available, but WhatsApp has not exposed individual subscriber identities for this channel yet.'
        : (q ? 'No matches found.' : 'No participants available.');
      list.appendChild(empty);
      return;
    }

    const fragment = document.createDocumentFragment();
    rows.forEach((pt) => {
      const identity = typeof getParticipantDisplayIdentity === 'function' ? getParticipantDisplayIdentity(pt) : null;
      const resolved = (typeof resolveContactDisplayName === 'function' ? resolveContactDisplayName(pt.id || pt.jid || pt.phone || '') : '') || '';
      const cleanName = pt.name && !pt.name.includes('@') ? pt.name : null;
      const resolvedOk = resolved && resolved !== 'Unknown' && !resolved.includes('@');
      const name = identity?.name || cleanName || (resolvedOk ? resolved : null) || (pt.phone ? `+${pt.phone}` : null)
        || 'Unknown';
      const sub = identity?.phone && name !== `+${identity.phone}` ? `+${identity.phone}` : (cleanName && pt.phone && (`+${pt.phone}`) !== cleanName ? `+${pt.phone}` : null);
      const avatarUrl = identity?.profilePicture || pt.profilePicture || pt.profilePicUrl || null;
      const displayName = publicIdentityObfuscated && typeof obfuscatePublicIdentityText === 'function'
        ? obfuscatePublicIdentityText(name)
        : name;
      const displaySub = publicIdentityObfuscated && sub && typeof obfuscatePublicIdentityText === 'function'
        ? obfuscatePublicIdentityText(sub)
        : sub;
      const role = String(pt.role || '').trim().toUpperCase();
      const item = document.createElement('div');
      item.className = 'info-participant-item';
      item.style.padding = '10px 16px';
      item.innerHTML =
        `<div class="info-participant-avatar">${(avatarUrl && !publicIdentityObfuscated) ? '' : getInitial(displayName)}</div>` +
        `<div class="info-participant-info">` +
        `<div class="info-participant-name">${escapeHtml(displayName)}</div>` +
        (displaySub ? `<div class="info-participant-role" style="color:var(--text-2)">${escapeHtml(displaySub)}</div>` : '') +
        ((pt.isAdmin || ['ADMIN', 'OWNER'].includes(role)) ? `<div class="info-participant-role">${isNewsletter ? (role === 'OWNER' ? 'Channel owner' : 'Channel admin') : 'Group admin'}</div>` : '') +
        `</div>`;
      const avatar = item.querySelector('.info-participant-avatar');
      if (avatar && typeof populateAvatarElement === 'function') {
        populateAvatarElement(avatar, {
          displayName,
          pictureUrl: publicIdentityObfuscated ? null : avatarUrl,
          target: publicIdentityObfuscated ? '' : (identity?.jid || pt.id || pt.jid || pt.phone || ''),
          type: 'preview',
        });
      }
      const viewOnlyMagicActionsBlocked = typeof isViewOnlyMagicLink === 'function' && isViewOnlyMagicLink();
      item.style.cursor = (isNewsletter || publicIdentityObfuscated || viewOnlyMagicActionsBlocked) ? 'default' : 'pointer';
      if (!isNewsletter && !publicIdentityObfuscated && !viewOnlyMagicActionsBlocked) {
        // Keep the group list open while context menu is shown (WhatsApp-style behavior)
        item.onclick = (e) => { e.stopPropagation(); openParticipantMenu(pt, info, e); };
        item.oncontextmenu = (e) => { e.preventDefault(); e.stopPropagation(); openParticipantMenu(pt, info, e); };
      }
      fragment.appendChild(item);
    });
    list.appendChild(fragment);
  }

  overlay.appendChild(card);
  document.body.appendChild(overlay);
  overlay.onclick = (e) => { if (e.target === overlay) overlay.remove(); };
  list.innerHTML = '<div style="padding:24px 18px;text-align:center;color:var(--text-2);font-size:13px;">Loading...</div>';
  searchInp.addEventListener('input', () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => renderList(searchInp.value.trim()), 120);
  });
  requestAnimationFrame(() => renderList(''));
  searchInp.focus();
}





async function updateGroupParticipants(mode, participants) {
  try {
    const res = await apiFetch('/api/groups/participants', {
      method: 'POST',
      body: JSON.stringify({
        sessionId: state.activeSessionId,
        groupId: state.activeChatId,
        participants,
        action: mode,
      }),
    });
    const data = await res.json();
    if (!data.success) {
      setError(data.message || 'Failed to update group participants');
      return;
    }
    loadChatInfo();
  } catch (err) {
    setError(err.message || 'Failed to update group participants');
  }
}
