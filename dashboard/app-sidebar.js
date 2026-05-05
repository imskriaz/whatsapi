function urlBase64ToUint8Array(base64String) {
  const padding = '='.repeat((4 - base64String.length % 4) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; ++i) outputArray[i] = rawData.charCodeAt(i);
  return outputArray;
}

async function requestPushPermission() {
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) return;
  try {
    const permission = await Notification.requestPermission();
    if (permission !== 'granted') return;
    const reg = await navigator.serviceWorker.ready;
    // Get VAPID public key
    const keyRes = await apiFetch('/api/push/vapid-public-key');
    const keyData = await keyRes.json();
    const publicKey = keyData.data?.publicKey;
    if (!publicKey) return;
    const sub = await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(publicKey),
    });
    await apiFetch('/api/push/subscribe', {
      method: 'POST',
      body: JSON.stringify(sub.toJSON()),
    });
    saveUserPref('push_notifications', 'true');
    showToast('Push notifications enabled');
  } catch (e) {
    console.error('Push subscription failed:', e);
  }
}

function _setRailCountBadge(id, count) {
  const badge = document.getElementById(id);
  if (!badge) return;
  const value = Number(count) || 0;
  badge.textContent = value > 99 ? '99+' : String(value);
  badge.style.display = value > 0 ? '' : 'none';
}

function _updateCommunityPanelCounts(partial) {
  const next = {
    communities: 0,
    channels: 0,
    ...(window._communityPanelCounts || {}),
    ...(partial || {}),
  };
  window._communityPanelCounts = next;
  document.querySelectorAll('[data-community-panel-switch]').forEach((btn) => {
    const key = btn.getAttribute('data-community-panel-switch');
    const badge = btn.querySelector('[data-community-panel-count]');
    if (badge) badge.textContent = String(next[key] || 0);
  });
  _setRailCountBadge('badgeCommunitiesRail', Number(next.communities || 0));
  _setRailCountBadge('badgeChannelsRail', Number(next.channels || 0));
}


function _makeRailPanel(id, title, tabs, width) {
  const existing = document.getElementById(id);
  if (existing) { existing.remove(); return null; }

  const wrap = document.createElement('div');
  wrap.id = id;
  wrap.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,0.5);z-index:9000;display:flex;align-items:stretch;justify-content:flex-end;';

  const panel = document.createElement('div');
  panel.style.cssText = `background:var(--bg-0);width:${width}px;max-width:100vw;height:100%;display:flex;flex-direction:column;overflow:hidden;box-shadow:-4px 0 24px rgba(0,0,0,0.5);`;

  // Header
  const hdr = document.createElement('div');
  hdr.style.cssText = 'display:flex;align-items:center;justify-content:space-between;padding:14px 20px;border-bottom:1px solid var(--bg-3);flex-shrink:0;';
  hdr.innerHTML = `<span style="font-size:16px;font-weight:600;color:var(--text-1)">${title}</span>`;
  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.innerHTML = '<i class="bi bi-x-lg"></i>';
  closeBtn.style.cssText = 'background:none;border:none;color:var(--text-2);cursor:pointer;font-size:18px;padding:0;';
  closeBtn.onclick = () => wrap.remove();
  hdr.appendChild(closeBtn);
  panel.appendChild(hdr);

  // Tab bar
  const tabBar = document.createElement('div');
  tabBar.style.cssText = 'display:flex;border-bottom:1px solid var(--bg-3);flex-shrink:0;overflow-x:auto;';

  // Content body
  const body = document.createElement('div');
  body.style.cssText = 'flex:1;min-height:0;overflow:hidden;display:flex;flex-direction:column;';

  function setTabActive(id) {
    tabBar.querySelectorAll('[data-tab]').forEach(b => {
      b.style.color = '#8696a0';
      b.style.borderBottom = '2px solid transparent';
    });
    const active = tabBar.querySelector(`[data-tab="${id}"]`);
    if (active) { active.style.borderBottom = '2px solid #00a884'; active.style.color = '#00a884'; }
  }

  tabs.forEach(tab => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.dataset.tab = tab.id;
    btn.style.cssText = 'flex:1;padding:10px 6px;background:none;border:none;color:var(--text-2);font-size:12px;font-weight:500;cursor:pointer;border-bottom:2px solid transparent;white-space:nowrap;display:flex;align-items:center;justify-content:center;gap:5px;transition:color 0.15s;';
    btn.innerHTML = `<i class="bi ${tab.icon}"></i>${tab.label}`;
    btn.onclick = () => tab.onClick(body, setTabActive);
    tabBar.appendChild(btn);
  });

  panel.appendChild(tabBar);
  panel.appendChild(body);
  wrap.appendChild(panel);
  document.body.appendChild(wrap);
  wrap.addEventListener('mousedown', e => { if (e.target === wrap) wrap.remove(); });

  return { wrap, body, setTabActive };
}


function toggleLiveEventsPanel() {
  const existing = document.getElementById('liveEventsPanel');
  if (existing) { existing.remove(); return; }
  // Clear unread badge when panel opens
  _liveEventsUnread = 0;
  updateLiveEventsBadge();

  const panel = document.createElement('div');
  panel.id = 'liveEventsPanel';
  panel.className = 'live-events-panel';

  const header = document.createElement('div');
  header.className = 'live-events-header';
  const title = document.createElement('span');
  title.textContent = 'Live Events';

  const filterSel = document.createElement('select');
  filterSel.className = 'live-events-filter';
  filterSel.title = 'Filter by event type';
  [
    { value: '', label: 'All events' },
    { value: 'message', label: 'Messages' },
    { value: 'connection', label: 'Connection' },
    { value: 'presence', label: 'Presence' },
    { value: 'chats', label: 'Chats' },
    { value: 'contacts', label: 'Contacts' },
    { value: 'groups', label: 'Groups' },
  ].forEach(({ value, label }) => {
    const opt = document.createElement('option');
    opt.value = value;
    opt.textContent = label;
    filterSel.appendChild(opt);
  });

  const clearBtn = document.createElement('button');
  clearBtn.type = 'button';
  clearBtn.textContent = 'Clear';
  clearBtn.className = 'live-events-clear';
  clearBtn.onclick = () => { _liveEvents.length = 0; list.innerHTML = ''; };

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.textContent = '\u00D7';
  closeBtn.className = 'live-events-close';
  closeBtn.onclick = () => panel.remove();

  header.appendChild(title);
  header.appendChild(filterSel);
  header.appendChild(clearBtn);
  header.appendChild(closeBtn);

  const list = document.createElement('div');
  list.className = 'live-events-list';
  list.id = 'liveEventsList';
  list.addEventListener('mouseenter', () => { _liveEventsPaused = true; });
  list.addEventListener('mouseleave', () => { _liveEventsPaused = false; });

  // Replay existing events
  _liveEvents.forEach((e) => appendLiveEventToList(list, e.event, e.data, e.ts, filterSel.value));

  filterSel.addEventListener('change', () => {
    list.innerHTML = '';
    _liveEvents.forEach((e) => appendLiveEventToList(list, e.event, e.data, e.ts, filterSel.value));
    if (!_liveEventsPaused) list.scrollTop = list.scrollHeight;
  });

  panel.appendChild(header);
  panel.appendChild(list);
  document.body.appendChild(panel);

  // Position next to the live events rail button
  const btn = document.getElementById('btnLiveEvents');
  if (btn) {
    const rect = btn.getBoundingClientRect();
    panel.style.left = (rect.right + 8) + 'px';
    panel.style.top = rect.top + 'px';
  }

  // Store reference to active filter for appending
  panel._filterSel = filterSel;
}


function _normalizeLiveEventData(data) {
  if (data && typeof data === 'object' && ('preview' in data || 'fullText' in data)) {
    return {
      sessionId: data.sessionId || '',
      preview: data.preview || '',
      fullText: data.fullText || data.preview || '(no data)',
    };
  }

  let fullText = '';
  try {
    fullText = data != null ? JSON.stringify(data, null, 2) : '(no data)';
  } catch {
    fullText = String(data);
  }
  return {
    sessionId: data?.sessionId || '',
    preview: fullText.replace(/\s+/g, ' ').slice(0, 180),
    fullText,
  };
}

function appendLiveEventToList(list, event, data, ts, filter) {
  if (filter && !event.includes(filter)) return;
  if (list.children.length === 1) {
    const first = list.firstElementChild;
    if (first && /No events yet\./i.test(first.textContent || '')) {
      list.innerHTML = '';
    }
  }
  const normalized = _normalizeLiveEventData(data);
  const row = document.createElement('div');
  row.className = 'live-event-row';

  const timeEl = document.createElement('span');
  timeEl.className = 'live-event-time';
  const d = new Date(ts || Date.now());
  timeEl.textContent = d.toTimeString().slice(0, 8);

  const sessionId = normalized.sessionId || '';
  const evtEl = document.createElement('span');
  evtEl.className = 'live-event-name';
  evtEl.textContent = event || '(event)';

  const sessionEl = document.createElement('span');
  sessionEl.className = 'live-event-session';
  sessionEl.textContent = sessionId ? sessionId.slice(0, 12) : '';

  const detailEl = document.createElement('span');
  detailEl.className = 'live-event-detail';
  detailEl.textContent = normalized.preview || '';

  row.appendChild(timeEl);
  row.appendChild(evtEl);
  if (sessionId) row.appendChild(sessionEl);
  row.appendChild(detailEl);

  // Click to show full event details
  row.style.cursor = 'pointer';
  row.title = 'Click to view full event data';
  row.onclick = () => {
    const existing = document.getElementById('liveEventDetailOverlay');
    if (existing) existing.remove();
    const ov = document.createElement('div');
    ov.id = 'liveEventDetailOverlay';
    ov.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,0.7);z-index:10000;display:flex;align-items:center;justify-content:center;';
    ov.onclick = (e) => { if (e.target === ov) ov.remove(); };
    const card = document.createElement('div');
    card.style.cssText = 'background:var(--bg-2);border-radius:10px;width:560px;max-width:95vw;max-height:80vh;display:flex;flex-direction:column;overflow:hidden;';
    const hdr = document.createElement('div');
    hdr.style.cssText = 'padding:12px 16px;border-bottom:1px solid var(--bg-3);display:flex;justify-content:space-between;align-items:center;';
    hdr.innerHTML = `<span style="font-weight:600;color:var(--text-1);font-size:14px">${event}</span>`;
    const xBtn = document.createElement('button');
    xBtn.type = 'button';
    xBtn.innerHTML = '&times;';
    xBtn.style.cssText = 'background:none;border:none;color:var(--text-2);font-size:20px;cursor:pointer;padding:0 4px;';
    xBtn.onclick = () => ov.remove();
    hdr.appendChild(xBtn);
    card.appendChild(hdr);
    const pre = document.createElement('pre');
    pre.style.cssText = 'flex:1;overflow:auto;padding:16px;margin:0;font-size:11px;color:var(--text-1);background:var(--bg-0);';
    pre.textContent = normalized.fullText || '(no data)';
    card.appendChild(pre);
    ov.appendChild(card);
    document.body.appendChild(ov);
  };

  list.appendChild(row);
  if (!_liveEventsPaused) list.scrollTop = list.scrollHeight;
}


function appendLiveEvent(event, data) {
  // Increment unread counter if panel is closed
  const panel = document.getElementById('liveEventsPanel');
  if (!panel) {
    _liveEventsUnread++;
    updateLiveEventsBadge();
    return;
  }
  const list = document.getElementById('liveEventsList');
  if (!list) return;
  const filter = panel._filterSel?.value || '';
  appendLiveEventToList(list, event, data, Date.now(), filter);
  // Keep list size bounded in DOM
  while (list.children.length > LIVE_EVENTS_MAX) list.removeChild(list.firstChild);
}


function updateLiveEventsBadge() {
  const btn = document.getElementById('btnLiveEvents');
  if (!btn) return;
  let badge = btn.querySelector('.rail-unread-badge');
  if (_liveEventsUnread > 0) {
    if (!badge) {
      badge = document.createElement('span');
      badge.className = 'rail-unread-badge';
      btn.appendChild(badge);
    }
    badge.textContent = _liveEventsUnread > 99 ? '99+' : String(_liveEventsUnread);
  } else {
    if (badge) badge.remove();
  }
}

// =============================================================
// Desktop notifications
// =============================================================


async function requestNotificationPermission() {
  if (!('Notification' in window)) return;
  if (Notification.permission === 'default') {
    const perm = await Notification.requestPermission();
    _notificationsEnabled = perm === 'granted';
  } else {
    _notificationsEnabled = Notification.permission === 'granted';
  }
}


function showDesktopNotification(title, body, chatId) {
  // Play sound if pref enabled (even when focused)
  if (getPref('sound_notifications', false)) {
    try {
      const ctx = new (window.AudioContext || window.webkitAudioContext)();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.connect(gain); gain.connect(ctx.destination);
      osc.frequency.setValueAtTime(880, ctx.currentTime);
      osc.frequency.exponentialRampToValueAtTime(440, ctx.currentTime + 0.15);
      gain.gain.setValueAtTime(0.15, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.25);
      osc.start(ctx.currentTime); osc.stop(ctx.currentTime + 0.25);
    } catch {}
  }
  if (!getPref('desktop_notifications', false)) return;
  if (!_notificationsEnabled) return;
  if (document.hasFocus()) return;
  try {
    const n = new Notification(title, {
      body,
      icon: '/app/icon-192.png',
      tag: chatId || title,
      renotify: true,
    });
    n.onclick = () => {
      window.focus();
      if (chatId) openChatByJid(chatId);
      n.close();
    };
    setTimeout(() => n.close(), 6000);
  } catch {}
}


function switchRailTab(id, options = {}) {
  if (typeof isGroupScopedMagicLink === 'function' && isGroupScopedMagicLink() && id !== 'railChats') {
    id = 'railChats';
    options = { ...options, skipUrl: true };
  }
  ['railChats','railStatus','railChannels','railCommunities','railContacts'].forEach((rid) => {
    const el = document.getElementById(rid);
    if (el) el.classList.remove('active');
  });
  const dockMap = {
    railChats: 'mobileDockChats',
    railStatus: 'mobileDockStatus',
    railCommunities: 'mobileDockCommunities',
    railContacts: 'mobileDockContacts',
  };
  Object.values(dockMap).forEach((rid) => {
    const el = document.getElementById(rid);
    if (el) el.classList.remove('active');
  });
  const active = document.getElementById(id);
  if (active) active.classList.add('active');
  const activeDock = document.getElementById(dockMap[id] || '');
  if (activeDock) activeDock.classList.add('active');

  const showContacts = id === 'railContacts';
  const showStatus = id === 'railStatus';
  const showChannels = id === 'railChannels';
  const showCommunities = id === 'railCommunities';
  const chatListEl = document.getElementById('chatList');
  const contactsPanel = document.getElementById('contactsPanel');
  const statusPanel = document.getElementById('statusPanel');
  const channelsPanel = document.getElementById('channelsPanel');
  const communitiesPanel = document.getElementById('communitiesPanel');
  const searchWrap = document.querySelector('.sidebar-search-wrap');
  const keepCommunityChatVisible = showCommunities && typeof _shouldKeepCommunityChatVisible === 'function'
    ? _shouldKeepCommunityChatVisible()
    : false;
  const hideMainChatView = showContacts || showStatus || showChannels || (showCommunities && !keepCommunityChatVisible);

  const hideChatList = showContacts || showStatus || showChannels || showCommunities;
  if (chatListEl) chatListEl.classList.toggle('d-none', hideChatList);
  if (contactsPanel) contactsPanel.classList.toggle('d-none', !showContacts);
  if (statusPanel) statusPanel.classList.toggle('d-none', !showStatus);
  if (channelsPanel) channelsPanel.classList.toggle('d-none', !showChannels);
  if (communitiesPanel) communitiesPanel.classList.toggle('d-none', !showCommunities);
  if (searchWrap) searchWrap.classList.toggle('d-none', hideChatList);

  // Hide chat header, compose bar and info pane when non-chat panels are open
  const chatHeader = document.querySelector('.chat-header');
  const composeBar = document.querySelector('.message-input-row');
  const composerNotice = document.getElementById('messageComposerNotice');
  if (chatHeader) chatHeader.classList.toggle('d-none', hideMainChatView);
  if (composeBar) composeBar.classList.toggle('d-none', hideMainChatView);
  if (composerNotice) composerNotice.classList.toggle('d-none', hideMainChatView);
  if (hideMainChatView && window.innerWidth <= 767) {
    document.querySelector('.sidebar')?.classList.remove('mobile-hidden');
    document.querySelector('.main-pane')?.classList.remove('mobile-visible');
    document.querySelector('.wa-layout')?.classList.remove('mobile-chat-visible');
    document.getElementById('chatHeaderBack')?.classList.add('d-none');
  }
  window._setMobileDockVisible?.(true);
  if (hideMainChatView) {
    const infoPane = document.getElementById('infoPane');
    const infoBackdrop = document.getElementById('infoPaneBackdrop');
    if (infoPane) infoPane.classList.add('d-none');
    if (infoBackdrop) infoBackdrop.classList.remove('active');
    const messageList = document.getElementById('messageList');
    const typingWrap = document.getElementById('typingBubbleWrap');
    const scrollFab = document.getElementById('scrollFab');
    const contactDetailPanel = document.getElementById('contactDetailPanel');
    if (messageList) {
      messageList.style.removeProperty('display');
      if (typeof renderWelcomeState === 'function') renderWelcomeState();
    }
    if (typingWrap) typingWrap.style.display = 'none';
    if (scrollFab) scrollFab.style.display = 'none';
    if (contactDetailPanel) contactDetailPanel.style.display = 'none';
  } else {
    // Restore main chat view elements when switching back to chats
    const messageList = document.getElementById('messageList');
    const typingWrap = document.getElementById('typingBubbleWrap');
    const contactDetailPanel = document.getElementById('contactDetailPanel');
    if (contactDetailPanel) { contactDetailPanel.style.display = 'none'; contactDetailPanel.innerHTML = ''; }
    if (messageList) messageList.style.removeProperty('display');
    if (typingWrap) typingWrap.style.removeProperty('display');
    if (id === 'railChats' && hasActiveSessionData() && (!Array.isArray(state.chats) || !state.chats.length)) {
      loadChats();
    }
  }

  if (showContacts) loadContactsPanel();
  if (showStatus) loadStatusPanel();
  if (showChannels) loadChannelsPanel();
  if (showCommunities) loadCommunitiesPanel();

  const screenMap = {
    railChats: 'chats',
    railStatus: 'status',
    railChannels: 'channels',
    railCommunities: 'communities',
    railContacts: 'contacts',
  };
  if (typeof window._setDashboardScreenState === 'function') {
    window._setDashboardScreenState(screenMap[id] || 'chats', { skipUrl: !!options.skipUrl });
  } else {
    state.activeScreen = screenMap[id] || 'chats';
    if (!options.skipUrl && typeof window._updateDashboardUrlState === 'function') {
      window._updateDashboardUrlState({ screen: state.activeScreen, overlay: null });
    }
  }
}

function formatStatusPhone(value) {
  const digits = typeof formatPhoneDisplay === 'function'
    ? formatPhoneDisplay(value)
    : '';
  if (digits) return digits;
  const fallback = String(value || '').replace(/^\+/, '').replace(/\D/g, '');
  return fallback ? `+${fallback}` : '';
}

function getStatusIdentity(sender, fallbackName = '') {
  const identity = typeof getChatIdentity === 'function' ? getChatIdentity(sender) : null;
  const resolvedName = (window.WhatsApiIdentity?.pickDisplayName
    ? window.WhatsApiIdentity.pickDisplayName([
        { displayName: identity?.displayName },
        { displayName: fallbackName },
        { displayName: typeof resolveContactDisplayName === 'function' ? resolveContactDisplayName(sender) : '' },
      ])
    : [
        identity?.displayName,
        fallbackName,
        typeof resolveContactDisplayName === 'function' ? resolveContactDisplayName(sender) : '',
      ].find((value) => value && value !== 'Unknown' && !String(value).includes('@') && !/^\+?\d+$/.test(String(value).trim()))) || '';
  const phoneLabel = formatStatusPhone(identity?.phone || sender);
  return {
    displayName: resolvedName || phoneLabel || 'Unknown',
    phoneLabel,
    profilePicture: identity?.profilePicture || null,
  };
}

function isStatusMediaPlaceholderUrl(url = '') {
  const raw = String(url || '').trim().toLowerCase();
  return !raw || raw === 'inline' || raw === '/inline';
}

function isRenderableStatusMediaUrl(url = '') {
  const raw = String(url || '').trim();
  if (isStatusMediaPlaceholderUrl(raw)) return false;
  if (/^(data|blob):/i.test(raw)) return true;
  if (/^\/(?!inline(?:$|[?#]))/i.test(raw)) return true;
  return false;
}

function getRenderableStatusMediaUrl(...values) {
  for (const value of values) {
    const raw = String(value || '').trim();
    if (isRenderableStatusMediaUrl(raw)) return raw;
  }
  return '';
}

function getStatusMediaKind(status = {}) {
  const type = String(status?.type || status?.messageType || '').trim().toLowerCase();
  if (type === 'image' || type === 'imagemessage' || type.includes('image')) return 'image';
  if (type === 'video' || type === 'videomessage' || type.includes('video')) return 'video';
  return '';
}


function statusSenderFromMessage(message = {}) {
  const raw = message?.raw && typeof message.raw === 'object' ? message.raw : {};
  const key = message?.key && typeof message.key === 'object' ? message.key : (raw.key || {});
  return String(
    message?.sender
    || message?.senderJid
    || message?.participant
    || message?.participantJid
    || message?.author
    || key.participantAlt
    || key.participant
    || raw.participantAlt
    || raw.participant
    || message?.from
    || ''
  ).trim();
}

async function loadStatusPanel() {
  const panel = document.getElementById('statusPanel');
  if (!panel) return;
  panel.innerHTML = '';
  panel.style.cssText = 'display:flex;flex-direction:column;flex:1;min-height:0;overflow:hidden;';

  // Scrollable container for all sections
  const scroll = document.createElement('div');
  scroll.style.cssText = 'flex:1;overflow-y:auto;min-height:0;';
  panel.appendChild(scroll);

  if (!hasActiveSessionData()) {
    scroll.innerHTML = '<div class="sidebar-empty px-4 py-3">No session connected.</div>';
    return;
  }

  // â”€â”€ My Status section â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
  const mySection = document.createElement('div');
  mySection.style.cssText = 'padding:8px 0 4px;border-bottom:1px solid var(--bg-4);';

  const myLabel = document.createElement('div');
  myLabel.style.cssText = 'padding:8px 16px 4px;font-size:11px;font-weight:600;color:var(--text-2);text-transform:uppercase;letter-spacing:0.5px;';
  myLabel.textContent = 'My Status';
  mySection.appendChild(myLabel);

  const myRow = document.createElement('div');
  myRow.style.cssText = 'display:flex;align-items:center;gap:12px;padding:8px 16px;cursor:pointer;';
  myRow.onmouseenter = () => { myRow.style.background = '#2a3942'; };
  myRow.onmouseleave = () => { myRow.style.background = ''; };

  // Avatar with + add ring
  const myAvWrap = document.createElement('div');
  myAvWrap.style.cssText = 'position:relative;width:48px;height:48px;flex-shrink:0;';
  const myAv = document.createElement('div');
  myAv.style.cssText = 'width:48px;height:48px;border-radius:50%;background:var(--bg-3);display:flex;align-items:center;justify-content:center;font-size:18px;color:var(--text-1);font-weight:600;border:2px solid #1e2d35;overflow:hidden;';
  myAv.textContent = getInitial(state.user?.name || state.user?.email || state.user?.phone || state.user?.username || 'Me');
  const myAvPlus = document.createElement('div');
  myAvPlus.style.cssText = 'position:absolute;bottom:0;right:0;width:18px;height:18px;border-radius:50%;background:#00a884;display:flex;align-items:center;justify-content:center;border:2px solid #111b21;';
  myAvPlus.innerHTML = '<i class="bi bi-plus" style="font-size:10px;color:#fff;line-height:1;"></i>';
  myAvWrap.appendChild(myAv); myAvWrap.appendChild(myAvPlus);

  const myInfo = document.createElement('div');
  myInfo.style.cssText = 'flex:1;min-width:0;';
  myInfo.innerHTML = `<div style="font-size:13px;font-weight:500;color:var(--text-1);">My status</div>
    <div style="font-size:11px;color:var(--text-2);margin-top:2px;">Tap to add status update</div>`;
  const readOnlyStatusView = !!window.MAGIC_MODE && typeof isReadOnlyMagicRole === 'function' && isReadOnlyMagicRole();
  if (readOnlyStatusView) {
    myInfo.innerHTML = `<div style="font-size:13px;font-weight:500;color:var(--text-1);">My status</div>
      <div style="font-size:11px;color:var(--text-2);margin-top:2px;">Posting is disabled for this link</div>`;
    myRow.style.cursor = 'default';
  } else {
    myRow.onclick = () => openPostStatusOverlay();
  }
  myRow.appendChild(myAvWrap); myRow.appendChild(myInfo);
  mySection.appendChild(myRow);
  scroll.appendChild(mySection);

  // â”€â”€ Recent Updates section â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
  const updatesSection = document.createElement('div');
  updatesSection.style.cssText = 'padding:4px 0;border-bottom:1px solid var(--bg-4);';

  const updLabel = document.createElement('div');
  updLabel.style.cssText = 'padding:8px 16px 4px;font-size:11px;font-weight:600;color:var(--text-2);text-transform:uppercase;letter-spacing:0.5px;';
  updLabel.textContent = 'Recent Updates';
  updatesSection.appendChild(updLabel);

  const updList = document.createElement('div');
  updList.id = 'statusUpdatesList';
  updList.innerHTML = '<div style="padding:12px 16px;font-size:12px;font-style:italic;color:var(--text-2);">Loading...</div>';
  updatesSection.appendChild(updList);
  scroll.appendChild(updatesSection);

  // â”€â”€ Channels section â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
  const chSection = document.createElement('div');
  chSection.style.cssText = 'padding:4px 0;';

  const chHeader = document.createElement('div');
  chHeader.style.cssText = 'display:flex;align-items:center;justify-content:space-between;padding:8px 16px 4px;';
  const chLabel = document.createElement('div');
  chLabel.style.cssText = 'font-size:11px;font-weight:600;color:var(--text-2);text-transform:uppercase;letter-spacing:0.5px;';
  chLabel.textContent = 'Channels';
  const chFollowBtn = document.createElement('button');
  chFollowBtn.type = 'button';
  chFollowBtn.style.cssText = 'background:none;border:none;color:#00a884;font-size:11px;font-weight:500;cursor:pointer;padding:0;';
  chFollowBtn.textContent = 'Follow';
  chFollowBtn.onclick = () => _openFollowNewsletterDialog();
  chHeader.appendChild(chLabel); chHeader.appendChild(chFollowBtn);
  chSection.appendChild(chHeader);

  const chList = document.createElement('div');
  chList.id = 'statusChannelsList';
  chList.innerHTML = '<div style="padding:12px 16px;font-size:12px;font-style:italic;color:var(--text-2);">Loading...</div>';
  chSection.appendChild(chList);
  scroll.appendChild(chSection);

  // â”€â”€ Load status updates â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
  try {
    const res = await apiFetch('/api/chats/messages', {
      method: 'POST',
      body: JSON.stringify({ sessionId: state.activeSessionId, chatId: 'status@broadcast', limit: 50 }),
    });
    const data = await res.json();
    const msgs = data.success ? (data.data?.messages || []) : [];

    // Separate my own statuses from contacts'
    const myStatuses = msgs.filter(m => m.fromMe).sort((a, b) => a.timestamp - b.timestamp);
    // Update "My status" subtitle
    if (myStatuses.length) {
      myInfo.innerHTML = `<div style="font-size:13px;font-weight:500;color:var(--text-1);">My status</div>
        <div style="font-size:11px;color:var(--text-2);margin-top:2px;">${myStatuses.length} update${myStatuses.length > 1 ? 's' : ''} · ${formatTime(myStatuses[myStatuses.length - 1].timestamp)}</div>`;
      myRow.onclick = () => openStatusViewer([{ _groupLabel: 'My status', _statuses: myStatuses }], 0);
      myAvPlus.innerHTML = '<i class="bi bi-pencil" style="font-size:10px;color:#fff;line-height:1;"></i>';
    }

    // Group all non-mine statuses by sender, preserve order (oldest first per contact)
    const byContact = {};
    msgs.forEach(m => {
      if (m.fromMe) return;
      const sender = statusSenderFromMessage(m);
      if (!sender) return;
      if (!byContact[sender]) byContact[sender] = [];
      byContact[sender].push(m);
    });
    // Sort each group oldest->newest; sort contacts by most-recent-status desc
    const contactGroups = Object.entries(byContact).map(([sender, statuses]) => ({
      sender,
      statuses: statuses.sort((a, b) => a.timestamp - b.timestamp),
      latest: Math.max(...statuses.map(s => s.timestamp)),
    })).sort((a, b) => b.latest - a.latest);
    _setRailCountBadge('badgeStatusRail', contactGroups.length);

    updList.innerHTML = '';
    if (!contactGroups.length) {
      updList.innerHTML = '<div style="padding:12px 16px;font-size:12px;color:var(--text-2);">No recent status updates.</div>';
    } else {
      contactGroups.forEach((group, groupIdx) => {
        const m = group.statuses[group.statuses.length - 1]; // most recent for preview
        const sender = group.sender;
        const identity = getStatusIdentity(sender, m.senderName || '');
        const contact = resolveContact(sender) || {};
        const publicStatusObfuscated = typeof isPublicMagicLink === 'function' && isPublicMagicLink();
        const displayName = publicStatusObfuscated && typeof obfuscatePublicIdentityText === 'function'
          ? obfuscatePublicIdentityText(identity.displayName)
          : identity.displayName;
        const phoneLabel = publicStatusObfuscated && typeof obfuscatePublicIdentityText === 'function'
          ? obfuscatePublicIdentityText(identity.phoneLabel)
          : identity.phoneLabel;
        if ((!identity.displayName || identity.displayName === 'Unknown' || /^\+?\d+$/.test(String(identity.displayName).trim())) && typeof ensureDirectIdentityHydrated === 'function') {
          Promise.resolve(ensureDirectIdentityHydrated(sender, { sessionId: state.activeSessionId, force: true }))
            .then(() => {
              const active = document.getElementById('statusPanel');
              if (active && !active.classList.contains('d-none') && state.activeScreen === 'status') loadStatusPanel();
            })
            .catch(() => {});
        }

        const item = document.createElement('div');
        item.style.cssText = 'display:flex;align-items:center;gap:12px;padding:8px 16px;cursor:pointer;';
        item.onmouseenter = () => { item.style.background = '#2a3942'; };
        item.onmouseleave = () => { item.style.background = ''; };
        item.onclick = () => openStatusViewer(contactGroups.map(g => ({
          _groupLabel: g.statuses[g.statuses.length - 1]?.senderName || resolveContactDisplayName(g.sender),
          _statuses: g.statuses,
          _sender: g.sender,
        })), groupIdx);

        // Avatar with colored ring
        const avWrap = document.createElement('div');
        avWrap.style.cssText = 'width:48px;height:48px;border-radius:50%;padding:2px;background:linear-gradient(135deg,#00a884,#25d366);flex-shrink:0;';
        const av = document.createElement('div');
        av.style.cssText = 'width:44px;height:44px;border-radius:50%;background:var(--bg-3);display:flex;align-items:center;justify-content:center;font-weight:600;color:#fff;font-size:16px;overflow:hidden;border:2px solid #111b21;';
        av.textContent = getInitial(displayName);
        const picUrl = publicStatusObfuscated ? null : (contact.profilePicture || contact.profilePicUrl);
        if (picUrl) {
          const img = document.createElement('img');
          img.src = picUrl;
          img.style.cssText = 'width:100%;height:100%;object-fit:cover;border-radius:50%;';
          img.onerror = () => { av.innerHTML = ''; av.textContent = getInitial(displayName); };
          av.appendChild(img);
        }
        avWrap.appendChild(av);

        // Status count and preview
        const mediaKind = getStatusMediaKind(m);
        const rawPreviewText = m.text || m.caption || (mediaKind === 'image' ? 'Photo' : mediaKind === 'video' ? 'Video' : 'Status');
        const previewText = publicStatusObfuscated && typeof obfuscatePublicIdentityText === 'function'
          ? (mediaKind === 'image' ? 'Image hidden' : mediaKind === 'video' ? 'Video hidden' : obfuscatePublicIdentityText(rawPreviewText))
          : rawPreviewText;
        const info = document.createElement('div');
        info.style.cssText = 'flex:1;min-width:0;';
        const countBadge = group.statuses.length > 1 ? ` <span style="background:var(--bg-3);border-radius:8px;padding:1px 5px;font-size:10px;color:var(--text-2);">${group.statuses.length}</span>` : '';
        const metaParts = [phoneLabel, formatTime(m.timestamp), previewText].filter(Boolean);
        info.innerHTML = `<div style="font-size:13px;font-weight:500;color:var(--text-1);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(displayName)}${countBadge}</div>
          <div style="font-size:11px;color:var(--text-2);margin-top:2px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${formatTime(m.timestamp)} · ${escapeHtml(previewText)}</div>`;

        if (info.lastElementChild) info.lastElementChild.textContent = metaParts.join(' · ');

        // Thumbnail for image statuses
        const thumbUrl = getRenderableStatusMediaUrl(m.thumbnail, mediaKind === 'image' ? m.mediaUrl : '');
        if (thumbUrl && !publicStatusObfuscated) {
          const thumb = document.createElement('img');
          thumb.src = thumbUrl;
          thumb.style.cssText = 'width:42px;height:42px;object-fit:cover;border-radius:6px;flex-shrink:0;';
          thumb.onerror = () => thumb.remove();
          item.appendChild(avWrap); item.appendChild(info); item.appendChild(thumb);
        } else {
          item.appendChild(avWrap); item.appendChild(info);
        }
        updList.appendChild(item);
      });
    }
  } catch {
    updList.innerHTML = '<div style="padding:12px 16px;font-size:12px;color:#e06c75;">Failed to load status updates.</div>';
  }

  // â”€â”€ Load channels (newsletter preview) â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
  try {
    const res2 = await apiFetch('/api/newsletters/list', {
      method: 'POST',
      body: JSON.stringify({ sessionId: state.activeSessionId }),
    });
    const d2 = await res2.json();
    const newsletters = d2.success ? (d2.data?.newsletters || []) : [];
    _updateCommunityPanelCounts({ channels: newsletters.length });
    chList.innerHTML = '';

    if (!newsletters.length) {
      chList.innerHTML = `<div style="padding:12px 16px;">
        <div style="font-size:12px;color:var(--text-2);margin-bottom:8px;">Follow channels to see updates here.</div>
        <button type="button" onclick="_openFollowNewsletterDialog()" style="background:#00a884;border:none;color:#111b21;border-radius:20px;padding:6px 16px;font-size:12px;font-weight:600;cursor:pointer;">Find Channels</button>
      </div>`;
    } else {
      newsletters.forEach(nl => {
        const channelName = (typeof resolveChatDisplayName === 'function' ? resolveChatDisplayName(nl) : '') || (typeof resolveContactDisplayName === 'function' ? resolveContactDisplayName(nl.id) : '') || nl.name || 'Channel';
        const row = document.createElement('div');
        row.style.cssText = 'display:flex;align-items:center;gap:12px;padding:8px 16px;cursor:pointer;';
        row.onmouseenter = () => { row.style.background = '#2a3942'; };
        row.onmouseleave = () => { row.style.background = ''; };

        const av = document.createElement('div');
        av.style.cssText = 'width:42px;height:42px;border-radius:10px;background:linear-gradient(135deg,#7c3aed,#4f46e5);display:flex;align-items:center;justify-content:center;font-size:16px;color:#fff;font-weight:700;flex-shrink:0;overflow:hidden;';
        if (nl.profilePicture) {
          const img = document.createElement('img');
          img.src = nl.profilePicture;
          img.style.cssText = 'width:42px;height:42px;object-fit:cover;';
          img.onerror = () => { img.remove(); av.textContent = getInitial(channelName); };
          av.appendChild(img);
        } else {
          av.textContent = getInitial(channelName);
        }

        const txt = document.createElement('div');
        txt.style.cssText = 'flex:1;min-width:0;';
        txt.innerHTML = `<div style="font-size:13px;font-weight:500;color:var(--text-1);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(channelName)}</div>
          <div style="font-size:11px;color:var(--text-2);margin-top:1px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${nl.description || 'Channel'}</div>`;

        row.onclick = () => {
          if (typeof _openNewsletterThreadFromPanel === 'function') {
            _openNewsletterThreadFromPanel(nl);
            return;
          }
          if (typeof setActiveChatId === 'function') setActiveChatId(nl.id, { ...nl, id: nl.id, isNewsletter: true });
          else state.activeChatId = nl.id;
          _msgLoading = false; _msgEmptyTs = 0;
          renderChats(); updateChatHeader(null); loadMessages(); loadChatInfo(); mobileShowChat();
          saveActiveChatState();
          switchRailTab('railChats');
        };

        row.appendChild(av); row.appendChild(txt);
        if (nl.muted) {
          const muteIcon = document.createElement('i');
          muteIcon.className = 'bi bi-bell-slash-fill';
          muteIcon.style.cssText = 'color:var(--text-2);font-size:12px;flex-shrink:0;';
          row.appendChild(muteIcon);
        }
        chList.appendChild(row);
      });

    }
  } catch {
    chList.innerHTML = '<div style="padding:12px 16px;font-size:12px;color:#e06c75;">Failed to load channels.</div>';
  }
}

// entries: array of { _groupLabel, _statuses, _sender } or legacy message objects
function openStatusViewer(entries, startIndex) {
  const panel = document.getElementById('statusViewerPanel');
  if (!panel) return;
  if (typeof window._updateDashboardUrlState === 'function') {
    window._updateDashboardUrlState({ screen: 'status', chatId: 'status@broadcast', overlay: null });
  }

  // Normalize entries to grouped format
  const groups = entries.map(e => {
    if (e._statuses) return e;
    const sender = statusSenderFromMessage(e) || 'Status';
    return { _groupLabel: resolveContactDisplayName(sender), _statuses: [e], _sender: sender };
  });

  // Hide normal chat UI, show status viewer
  const messageList = document.getElementById('messageList');
  const inputRow = document.querySelector('.message-input-row');
  const contactDetailPanel = document.getElementById('contactDetailPanel');
  if (messageList) messageList.style.display = 'none';
  if (inputRow) inputRow.style.display = 'none';
  if (contactDetailPanel) contactDetailPanel.style.display = 'none';
  panel.style.display = 'flex';
  panel.innerHTML = '';

  // Update chat header
  const chatTitle = document.getElementById('chatTitle');
  const chatSubtitle = document.getElementById('chatSubtitle');
  const chatHeaderBack = document.getElementById('chatHeaderBack');
  if (chatSubtitle) chatSubtitle.textContent = '';
  if (chatHeaderBack) {
    chatHeaderBack.classList.remove('d-none');
    chatHeaderBack.onclick = () => _closeStatusViewer();
  }

  // currentGroup = which contact, currentSlide = which status within that contact
  let currentGroup = Math.max(0, Math.min(startIndex, groups.length - 1));
  let currentSlide = 0;
  let autoTimer = null;
  let videoProgressRaf = null;
  let renderToken = 0;
  let activeVideo = null;
  let activeVideoWasPlaying = false;
  let autoAdvanceFillEl = null;
  let autoAdvanceStartedAt = 0;
  let autoAdvanceDuration = 0;
  let autoAdvanceRemaining = 0;
  let autoAdvancePaused = false;
  const pauseReasons = new Set();
  const mediaCache = new Map();
  const displayMs = Object.freeze({
    mediaFallbackMin: 6000,
    mediaFallbackMax: 14000,
    imageMin: 10000,
    imageMax: 18000,
    textMin: 8000,
    textMax: 22000,
    readLead: 2000,
    perWord: 420,
    perChar: 35,
  });

  function getStatusDisplayText(m, fallbackText = '') {
    return String(m?.text || m?.caption || fallbackText || '').replace(/\s+/g, ' ').trim();
  }

  function estimateReadingMs(text) {
    if (!text) return 0;
    const words = text.split(/\s+/).filter(Boolean).length;
    return displayMs.readLead + Math.max(words * displayMs.perWord, text.length * displayMs.perChar);
  }

  function getStatusDisplayMs(kind, m, fallbackText = '') {
    const readingMs = estimateReadingMs(getStatusDisplayText(m, fallbackText));
    if (kind === 'image') {
      return Math.min(displayMs.imageMax, Math.max(displayMs.imageMin, readingMs + 2000));
    }
    if (kind === 'mediaFallback') {
      return Math.min(displayMs.mediaFallbackMax, Math.max(displayMs.mediaFallbackMin, readingMs));
    }
    return Math.min(displayMs.textMax, Math.max(displayMs.textMin, readingMs));
  }

  function _closeStatusViewer() {
    clearTimeout(autoTimer);
    if (videoProgressRaf) {
      cancelAnimationFrame(videoProgressRaf);
      videoProgressRaf = null;
    }
    if (activeVideo) activeVideo.pause();
    activeVideo = null;
    document.removeEventListener('visibilitychange', onStatusVisibilityChange);
    panel.removeEventListener('pointerdown', onStatusPointerDown);
    window.removeEventListener('pointerup', onStatusPointerRelease);
    window.removeEventListener('pointercancel', onStatusPointerRelease);
    panel.style.display = 'none';
    panel.innerHTML = '';
    panel.style.backgroundImage = '';
    panel.style.background = '#111b21';
    if (messageList) messageList.style.removeProperty('display');
    if (inputRow) inputRow.style.removeProperty('display');
    if (chatHeaderBack) chatHeaderBack.classList.add('d-none');
    if (chatTitle) chatTitle.textContent = '';
    if (chatSubtitle) chatSubtitle.textContent = '';
  }

  function advanceSlide() {
    const group = groups[currentGroup];
    if (currentSlide < group._statuses.length - 1) {
      renderStatus(currentGroup, currentSlide + 1);
    } else if (currentGroup < groups.length - 1) {
      renderStatus(currentGroup + 1, 0);
    } else {
      _closeStatusViewer();
    }
  }

  function getStatusCacheKey(m) {
    return m.id || m.mediaUrl || m.thumbnail || `${m.type || 'status'}:${m.timestamp || Date.now()}`;
  }

  function getNextStatusEntry(gIdx, sIdx) {
    const group = groups[gIdx];
    if (!group) return null;
    if (sIdx < group._statuses.length - 1) return group._statuses[sIdx + 1];
    if (gIdx < groups.length - 1) return groups[gIdx + 1]._statuses[0] || null;
    return null;
  }

  async function fetchStatusMedia(m) {
    const mediaKind = getStatusMediaKind(m);
    if (!m || (mediaKind !== 'image' && mediaKind !== 'video')) {
      return { status: 'idle', url: null };
    }
    const cacheKey = getStatusCacheKey(m);
    const cached = mediaCache.get(cacheKey);
    if (cached?.status === 'ready' || cached?.status === 'error') return cached;
    if (cached?.promise) return cached.promise;

    const promise = (async () => {
      try {
        if (isRenderableStatusMediaUrl(m.mediaUrl)) {
          const ready = { status: 'ready', url: m.mediaUrl };
          mediaCache.set(cacheKey, ready);
          return ready;
        }
        const r = await apiFetch('/api/chats/messages/download-media', {
          method: 'POST',
          body: JSON.stringify({ sessionId: state.activeSessionId, chatId: 'status@broadcast', messageId: m.id }),
        });
        const d = await r.json();
        const resolved = d.success && d.data?.url
          ? { status: 'ready', url: d.data.url }
          : { status: 'error', url: null };
        if (resolved.url) m.mediaUrl = resolved.url;
        mediaCache.set(cacheKey, resolved);
        return resolved;
      } catch {
        const failed = { status: 'error', url: null };
        mediaCache.set(cacheKey, failed);
        return failed;
      }
    })();

    mediaCache.set(cacheKey, { status: 'loading', url: null, promise });
    return promise;
  }

  function preloadUpcoming(gIdx, sIdx) {
    const nextEntry = getNextStatusEntry(gIdx, sIdx);
    if (!nextEntry) return;
    fetchStatusMedia(nextEntry).catch(() => {});
  }

  function resetTimedAdvance() {
    clearTimeout(autoTimer);
    autoTimer = null;
    autoAdvanceFillEl = null;
    autoAdvanceStartedAt = 0;
    autoAdvanceDuration = 0;
    autoAdvanceRemaining = 0;
    autoAdvancePaused = false;
  }

  function scheduleTimedAdvance(duration) {
    autoAdvanceStartedAt = Date.now();
    autoTimer = setTimeout(() => advanceSlide(), duration);
  }

  function pauseTimedAdvance() {
    if (activeVideo && !activeVideo.ended) {
      activeVideoWasPlaying = !activeVideo.paused;
      activeVideo.pause();
      return;
    }
    if (!autoTimer || !autoAdvanceDuration || autoAdvancePaused) return;
    const elapsed = Math.max(0, Date.now() - autoAdvanceStartedAt);
    autoAdvanceRemaining = Math.max(0, autoAdvanceDuration - elapsed);
    clearTimeout(autoTimer);
    autoTimer = null;
    autoAdvancePaused = true;
    if (autoAdvanceFillEl) {
      const ratio = elapsed / autoAdvanceDuration;
      setFillProgress(autoAdvanceFillEl, ratio);
    }
  }

  function resumeTimedAdvance() {
    if (pauseReasons.size) return;
    if (activeVideo && activeVideo.paused && !activeVideo.ended) {
      const shouldResumeVideo = activeVideoWasPlaying;
      activeVideoWasPlaying = false;
      if (shouldResumeVideo) activeVideo.play().catch(() => {});
      return;
    }
    if (!autoAdvancePaused || !autoAdvanceRemaining) return;
    const remaining = autoAdvanceRemaining;
    autoAdvancePaused = false;
    scheduleTimedAdvance(remaining);
    if (autoAdvanceFillEl) {
      autoAdvanceFillEl.classList.remove('is-loading');
      requestAnimationFrame(() => {
        autoAdvanceFillEl.style.transition = `width ${remaining}ms linear`;
        autoAdvanceFillEl.style.width = '100%';
      });
    }
  }

  function setStatusPaused(reason, paused) {
    if (paused) {
      if (!pauseReasons.has(reason)) {
        pauseReasons.add(reason);
        pauseTimedAdvance();
      }
      return;
    }
    if (!pauseReasons.delete(reason)) return;
    resumeTimedAdvance();
  }

  function onStatusPointerDown(event) {
    if (event.target?.closest?.('.status-viewer-footer,.status-viewer-close')) return;
    setStatusPaused('hold', true);
  }

  function onStatusPointerRelease() {
    setStatusPaused('hold', false);
  }

  function onStatusVisibilityChange() {
    setStatusPaused('hidden', document.hidden);
  }

  panel.addEventListener('pointerdown', onStatusPointerDown);
  window.addEventListener('pointerup', onStatusPointerRelease);
  window.addEventListener('pointercancel', onStatusPointerRelease);
  document.addEventListener('visibilitychange', onStatusVisibilityChange);
  if (document.hidden) setStatusPaused('hidden', true);

  function startTimedAdvance(fillEl, duration) {
    resetTimedAdvance();
    if (videoProgressRaf) {
      cancelAnimationFrame(videoProgressRaf);
      videoProgressRaf = null;
    }
    autoAdvanceFillEl = fillEl || null;
    autoAdvanceDuration = Math.max(0, Number(duration) || 0);
    autoAdvanceRemaining = autoAdvanceDuration;
    if (fillEl) fillEl.classList.remove('is-loading');
    if (fillEl) {
      fillEl.style.transition = 'none';
      fillEl.style.width = '0%';
    }
    if (!autoAdvanceDuration) return;
    if (pauseReasons.size) {
      autoAdvancePaused = true;
      return;
    }
    scheduleTimedAdvance(autoAdvanceDuration);
    if (fillEl) {
      requestAnimationFrame(() => {
        fillEl.style.transition = `width ${autoAdvanceDuration}ms linear`;
        fillEl.style.width = '100%';
      });
    }
  }

  function setFillProgress(fillEl, ratio) {
    if (!fillEl) return;
    const clamped = Math.max(0, Math.min(1, ratio || 0));
    fillEl.classList.remove('is-loading');
    fillEl.style.transition = 'none';
    fillEl.style.width = `${clamped * 100}%`;
  }

  function setFillLoading(fillEl, enabled) {
    if (!fillEl) return;
    if (enabled) {
      fillEl.style.transition = 'none';
      fillEl.style.width = '100%';
      fillEl.classList.add('is-loading');
      return;
    }
    fillEl.classList.remove('is-loading');
  }

  function renderStatus(gIdx, sIdx) {
    resetTimedAdvance();
    if (videoProgressRaf) {
      cancelAnimationFrame(videoProgressRaf);
      videoProgressRaf = null;
    }
    if (activeVideo) activeVideo.pause();
    activeVideo = null;
    activeVideoWasPlaying = false;
    renderToken += 1;
    const currentRender = renderToken;
    currentGroup = Math.max(0, Math.min(gIdx, groups.length - 1));
    const group = groups[currentGroup];
    currentSlide = Math.max(0, Math.min(sIdx, group._statuses.length - 1));
    const m = group._statuses[currentSlide];
    panel.innerHTML = '';

    const sender = group._sender || statusSenderFromMessage(m) || 'Status';
    const senderIdentity = getStatusIdentity(sender, m.senderName || group._groupLabel || '');
    const publicStatusObfuscated = typeof isPublicMagicLink === 'function' && isPublicMagicLink();
    const name = publicStatusObfuscated && typeof obfuscatePublicIdentityText === 'function'
      ? obfuscatePublicIdentityText(senderIdentity.displayName)
      : senderIdentity.displayName;
    const contact = resolveContact(sender) || {};
    const mediaKind = getStatusMediaKind(m);
    if (chatTitle) chatTitle.textContent = name;

    // Background (blurred thumbnail or solid)
    const mediaUrl = publicStatusObfuscated ? '' : getRenderableStatusMediaUrl(m.mediaUrl, m.thumbnail);
    if (mediaUrl && (mediaKind === 'image' || m.thumbnail)) {
      panel.style.backgroundImage = 'url(' + mediaUrl + ')';
      panel.style.backgroundSize = 'cover';
      panel.style.backgroundPosition = 'center';
      panel.style.filter = 'none';
      const blur = document.createElement('div');
      blur.style.cssText = 'position:absolute;inset:0;backdrop-filter:blur(20px);background:rgba(0,0,0,0.4);';
      panel.appendChild(blur);
    } else {
      panel.style.backgroundImage = '';
      panel.style.background = '#111b21';
    }

    // Progress bar â€” one segment per status in this contact's group
    const progBar = document.createElement('div');
    progBar.className = 'status-progress-bar';
    group._statuses.forEach((_, i) => {
      const seg = document.createElement('div'); seg.className = 'status-progress-seg';
      const fill = document.createElement('div'); fill.className = 'status-progress-seg-fill';
      if (i < currentSlide) fill.style.width = '100%';
      seg.appendChild(fill); progBar.appendChild(seg);
    });
    panel.appendChild(progBar);
    const currentFill = progBar.children[currentSlide]?.querySelector('.status-progress-seg-fill');

    // Header
    const header = document.createElement('div');
    header.className = 'status-viewer-header';
    const av = document.createElement('div'); av.className = 'status-viewer-avatar';
    av.textContent = getInitial(name);
    const picUrl = publicStatusObfuscated ? null : (contact.profilePicture || contact.profilePicUrl);
    if (picUrl) {
      const img = document.createElement('img'); img.src = picUrl;
      img.style.cssText = 'width:100%;height:100%;object-fit:cover;border-radius:50%;';
      img.onerror = () => img.remove();
      av.textContent = ''; av.appendChild(img);
    }
    const nameTime = document.createElement('div');
    nameTime.innerHTML = '<div class="status-viewer-name">' + name + '</div><div class="status-viewer-time">' + (typeof formatTime === 'function' ? formatTime(m.timestamp) : '') + '</div>';
    const closeBtn = document.createElement('button');
    closeBtn.className = 'status-viewer-close'; closeBtn.type = 'button';
    closeBtn.innerHTML = '<i class="bi bi-x-lg"></i>';
    closeBtn.onclick = _closeStatusViewer;
    header.appendChild(av); header.appendChild(nameTime); header.appendChild(closeBtn);
    panel.appendChild(header);

    const downloadBadge = document.createElement('div');
    downloadBadge.style.cssText = 'position:absolute;top:70px;right:16px;z-index:12;display:none;align-items:center;gap:6px;background:rgba(17,27,33,0.72);border:1px solid rgba(255,255,255,0.14);border-radius:999px;padding:6px 10px;color:#fff;font-size:11px;font-weight:600;backdrop-filter:blur(12px);';
    panel.appendChild(downloadBadge);
    function showDownloadBadge(text) {
      downloadBadge.style.display = 'inline-flex';
      downloadBadge.innerHTML = `<i class="bi bi-arrow-down-circle" style="font-size:12px;"></i>${escapeHtml(text || 'Downloading...')}`;
    }
    function hideDownloadBadge() {
      downloadBadge.style.display = 'none';
      downloadBadge.innerHTML = '';
    }

    // Content
    const content = document.createElement('div'); content.className = 'status-viewer-content';
    if (publicStatusObfuscated) {
      const hidden = document.createElement('div');
      hidden.className = 'status-viewer-text';
      const rawText = m.text || m.caption || '';
      const maskedText = rawText && typeof obfuscatePublicIdentityText === 'function'
        ? obfuscatePublicIdentityText(rawText)
        : '';
      hidden.innerHTML = `<i class="bi ${mediaKind === 'video' ? 'bi-camera-video' : mediaKind === 'image' ? 'bi-image' : 'bi-shield-lock'}" style="font-size:32px;display:block;margin-bottom:10px;"></i>${escapeHtml(mediaKind === 'video' ? 'Video hidden' : mediaKind === 'image' ? 'Image hidden' : (maskedText || 'Status hidden'))}`;
      content.appendChild(hidden);
      startTimedAdvance(currentFill, getStatusDisplayMs('text', m, 'Status hidden'));
      preloadUpcoming(currentGroup, currentSlide);
      panel.appendChild(content);
      return;
    }
    const placeholderUrl = getRenderableStatusMediaUrl(m.thumbnail);
    if (placeholderUrl) {
      const placeholder = document.createElement('img');
      placeholder.src = placeholderUrl;
      placeholder.style.cssText = 'max-width:100%;max-height:100%;object-fit:contain;filter:blur(4px);opacity:0.9;';
      content.appendChild(placeholder);
    }
    if (mediaKind === 'image' || mediaKind === 'video') {
      if (!content.childNodes.length) {
        const loader = document.createElement('div');
        loader.className = 'status-viewer-text';
        loader.textContent = mediaKind === 'video' ? 'Loading video...' : 'Loading status...';
        content.appendChild(loader);
      }
      showDownloadBadge('Downloading...');
      setFillLoading(currentFill, true);
      fetchStatusMedia(m).then((mediaState) => {
        if (currentRender !== renderToken) return;
        if (!mediaState?.url) {
          hideDownloadBadge();
          setFillLoading(currentFill, false);
          content.innerHTML = '';
          const txt = document.createElement('div');
          txt.className = 'status-viewer-text';
          txt.textContent = m.text || m.caption || 'Media unavailable';
          content.appendChild(txt);
          startTimedAdvance(currentFill, getStatusDisplayMs('mediaFallback', m, 'Media unavailable'));
          preloadUpcoming(currentGroup, currentSlide);
          return;
        }

        if (mediaKind === 'image') {
          const img = document.createElement('img');
          img.style.cssText = 'max-width:100%;max-height:100%;object-fit:contain;';
          img.onload = () => {
            if (currentRender !== renderToken) return;
            hideDownloadBadge();
            setFillLoading(currentFill, false);
            content.innerHTML = '';
            content.appendChild(img);
            startTimedAdvance(currentFill, getStatusDisplayMs('image', m));
            preloadUpcoming(currentGroup, currentSlide);
          };
          img.onerror = () => {
            if (currentRender !== renderToken) return;
            hideDownloadBadge();
            setFillLoading(currentFill, false);
            content.innerHTML = '';
            const txt = document.createElement('div');
            txt.className = 'status-viewer-text';
            txt.textContent = m.text || m.caption || 'Media unavailable';
            content.appendChild(txt);
            startTimedAdvance(currentFill, getStatusDisplayMs('mediaFallback', m, 'Media unavailable'));
          };
          img.src = mediaState.url;
        } else {
          const vid = document.createElement('video');
          activeVideo = vid;
          vid.style.cssText = 'max-width:100%;max-height:100%;object-fit:contain;';
          vid.playsInline = true;
          vid.autoplay = true;
          vid.muted = true;
          vid.controls = false;
          vid.onloadeddata = () => {
            if (currentRender !== renderToken) return;
            hideDownloadBadge();
            setFillLoading(currentFill, false);
            content.innerHTML = '';
            content.appendChild(vid);
            preloadUpcoming(currentGroup, currentSlide);
            if (pauseReasons.size) {
              activeVideoWasPlaying = true;
            } else {
              vid.play().catch(() => {});
            }
          };
          let videoPlaybackStarted = false;
          const syncVideoProgress = () => {
            if (currentRender !== renderToken) return;
            if (!vid.duration || !Number.isFinite(vid.duration)) {
              setFillLoading(currentFill, true);
            } else {
              setFillProgress(currentFill, vid.currentTime / vid.duration);
            }
            if (!vid.paused && !vid.ended) {
              videoProgressRaf = requestAnimationFrame(syncVideoProgress);
            } else {
              videoProgressRaf = null;
            }
          };
          vid.onplay = () => {
            if (currentRender !== renderToken) return;
            setFillLoading(currentFill, true);
          };
          vid.onplaying = () => {
            if (currentRender !== renderToken) return;
            if (pauseReasons.size) {
              activeVideoWasPlaying = true;
              vid.pause();
              return;
            }
            videoPlaybackStarted = true;
            hideDownloadBadge();
            setFillLoading(currentFill, false);
            if (videoProgressRaf) cancelAnimationFrame(videoProgressRaf);
            videoProgressRaf = requestAnimationFrame(syncVideoProgress);
          };
          vid.onpause = () => {
            if (videoProgressRaf) {
              cancelAnimationFrame(videoProgressRaf);
              videoProgressRaf = null;
            }
          };
          vid.onwaiting = () => {
            if (currentRender !== renderToken) return;
            setFillLoading(currentFill, true);
          };
          vid.oncanplay = () => {
            if (currentRender !== renderToken) return;
            if (videoPlaybackStarted && vid.duration && Number.isFinite(vid.duration)) {
              setFillProgress(currentFill, vid.currentTime / vid.duration);
            }
          };
          vid.onended = () => {
            if (currentRender !== renderToken) return;
            if (videoProgressRaf) {
              cancelAnimationFrame(videoProgressRaf);
              videoProgressRaf = null;
            }
            setFillProgress(currentFill, 1);
            activeVideo = null;
            activeVideoWasPlaying = false;
            advanceSlide();
          };
          vid.onerror = () => {
            if (currentRender !== renderToken) return;
            hideDownloadBadge();
            setFillLoading(currentFill, false);
            activeVideo = null;
            activeVideoWasPlaying = false;
            startTimedAdvance(currentFill, getStatusDisplayMs('mediaFallback', m, 'Media unavailable'));
          };
          vid.src = mediaState.url;
        }
      }).catch(() => {
        if (currentRender !== renderToken) return;
        hideDownloadBadge();
        setFillLoading(currentFill, false);
        startTimedAdvance(currentFill, getStatusDisplayMs('mediaFallback', m, 'Media unavailable'));
      });
    } else if (m.text || m.caption) {
      const txt = document.createElement('div'); txt.className = 'status-viewer-text';
      txt.textContent = m.text || m.caption;
      content.appendChild(txt);
      startTimedAdvance(currentFill, getStatusDisplayMs('text', m));
      preloadUpcoming(currentGroup, currentSlide);
    } else if (getRenderableStatusMediaUrl(m.thumbnail)) {
      const img = document.createElement('img'); img.src = getRenderableStatusMediaUrl(m.thumbnail);
      img.style.cssText = 'max-width:100%;max-height:100%;object-fit:contain;';
      content.appendChild(img);
      startTimedAdvance(currentFill, getStatusDisplayMs('text', m, 'Status update'));
      preloadUpcoming(currentGroup, currentSlide);
    } else {
      const txt = document.createElement('div'); txt.className = 'status-viewer-text';
      txt.textContent = 'Status update';
      content.appendChild(txt);
      startTimedAdvance(currentFill, getStatusDisplayMs('text', m, 'Status update'));
      preloadUpcoming(currentGroup, currentSlide);
    }
    panel.appendChild(content);

    // Nav areas (tap left = prev slide/group, tap right = next slide/group)
    const navPrev = document.createElement('div');
    navPrev.className = 'status-viewer-nav status-viewer-nav-prev';
    navPrev.onclick = () => {
      if (currentSlide > 0) renderStatus(currentGroup, currentSlide - 1);
      else if (currentGroup > 0) renderStatus(currentGroup - 1, groups[currentGroup - 1]._statuses.length - 1);
    };
    const navNext = document.createElement('div');
    navNext.className = 'status-viewer-nav status-viewer-nav-next';
    navNext.onclick = () => advanceSlide();
    panel.appendChild(navPrev); panel.appendChild(navNext);

    // Footer (reply input)
    const footer = document.createElement('div'); footer.className = 'status-viewer-footer';
    if (!m.fromMe && typeof state !== 'undefined' && state.activeSessionId) {
      const replyInp = document.createElement('input');
      replyInp.className = 'status-viewer-reply'; replyInp.type = 'text';
      replyInp.placeholder = 'Reply to ' + name + '...';
      replyInp.addEventListener('focus', () => setStatusPaused('reply', true));
      replyInp.addEventListener('blur', () => setStatusPaused('reply', false));
      const sendBtn = document.createElement('button');
      sendBtn.className = 'status-viewer-send'; sendBtn.type = 'button';
      sendBtn.innerHTML = '<i class="bi bi-send-fill"></i>';
      sendBtn.onclick = async () => {
        const text = replyInp.value.trim();
        if (!text) return;
        const chatId = sender.includes('@') ? sender : sender + '@s.whatsapp.net';
        try {
          await apiFetch('/api/send', { method: 'POST', body: JSON.stringify({ sessionId: state.activeSessionId, chatId, type: 'text', message: text }) });
          replyInp.value = ''; showToast('Reply sent');
        } catch { showToast('Failed to send'); }
      };
      replyInp.onkeydown = (e) => { if (e.key === 'Enter') sendBtn.click(); };
      footer.appendChild(replyInp); footer.appendChild(sendBtn);
    }
    panel.appendChild(footer);
  }

  renderStatus(currentGroup, 0);
}


function openPostStatusOverlay() {
  const overlay = document.createElement('div');
  overlay.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,0.7);z-index:9000;display:flex;align-items:center;justify-content:center;';
  const card = document.createElement('div');
  card.style.cssText = 'background:var(--bg-2);border-radius:12px;width:420px;max-width:96vw;overflow:hidden;display:flex;flex-direction:column;';

  // Header
  const hdr = document.createElement('div');
  hdr.style.cssText = 'padding:16px 20px;border-bottom:1px solid var(--bg-3);display:flex;align-items:center;justify-content:space-between;flex-shrink:0;';
  hdr.innerHTML = '<span style="font-size:15px;font-weight:600;color:var(--text-1)">Post Status Update</span>';
  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.style.cssText = 'background:none;border:none;color:var(--text-2);cursor:pointer;font-size:18px;';
  closeBtn.innerHTML = '<i class="bi bi-x-lg"></i>';
  closeBtn.onclick = () => overlay.remove();
  hdr.appendChild(closeBtn);
  card.appendChild(hdr);

  // Tab bar
  const tabBar = document.createElement('div');
  tabBar.style.cssText = 'display:flex;gap:4px;padding:10px 16px 0;flex-shrink:0;';
  const tabs = { text: null, image: null, video: null };
  [['text', '<i class="bi bi-fonts"></i> Text'], ['image', '<i class="bi bi-image"></i> Photo'], ['video', '<i class="bi bi-play-circle"></i> Video']].forEach(([id, label]) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.innerHTML = label;
    btn.style.cssText = 'flex:1;border:none;border-radius:8px;padding:7px;font-size:12px;cursor:pointer;';
    tabs[id] = btn;
    tabBar.appendChild(btn);
  });
  card.appendChild(tabBar);

  // Body
  const body = document.createElement('div');
  body.style.cssText = 'padding:14px 16px 16px;display:flex;flex-direction:column;gap:10px;';
  card.appendChild(body);

  const SI = (p) => `width:100%;background:var(--bg-3);border:1px solid var(--bg-4);border-radius:8px;padding:8px 12px;color:var(--text-1);font-size:13px;outline:none;box-sizing:border-box;`;
  // Panes
  const paneText = document.createElement('div');
  paneText.innerHTML = `
    <textarea id="_stTxt" rows="5" placeholder="What's on your mind?" style="${SI()}resize:none;font-size:14px;"></textarea>
    <div style="display:flex;align-items:center;gap:8px;margin-top:8px;">
      <label style="font-size:12px;color:var(--text-2);">Background:</label>
      <input type="color" id="_stBg" value="#111b21" style="width:32px;height:22px;border:none;border-radius:4px;cursor:pointer;background:none;" />
      <span style="font-size:11px;color:var(--text-2);">Tap color to change text background</span>
    </div>`;

  const paneImage = document.createElement('div');
  paneImage.style.display = 'none';
  paneImage.innerHTML = `
    <div style="font-size:12px;color:var(--text-2);margin-bottom:6px;">Upload an image file or paste a URL</div>
    <input type="file" id="_stImgFile" accept="image/*" style="display:none;" />
    <div id="_stImgPreview" style="display:none;margin-bottom:8px;border-radius:8px;overflow:hidden;max-height:160px;text-align:center;background:var(--bg-0);"></div>
    <button type="button" id="_stImgFilePick" style="width:100%;background:var(--bg-3);border:1px dashed #3b4a54;color:var(--text-1);border-radius:8px;padding:10px;font-size:13px;cursor:pointer;margin-bottom:8px;"><i class="bi bi-upload"></i> Choose image file</button>
    <input type="text" id="_stImgUrl" placeholder="...or paste image URL (https://...)" style="${SI()}" />
    <input type="text" id="_stImgCaption" placeholder="Caption (optional)" style="${SI()}margin-top:6px;" />`;

  const paneVideo = document.createElement('div');
  paneVideo.style.display = 'none';
  paneVideo.innerHTML = `
    <div style="font-size:12px;color:var(--text-2);margin-bottom:6px;">Upload a video file or paste a URL</div>
    <input type="file" id="_stVidFile" accept="video/*,.mp4,.m4v,.mov,.3gp,.3g2,.webm,.mkv,.avi,.wmv,.flv,.mpg,.mpeg,.ts" style="display:none;" />
    <div id="_stVidPreview" style="display:none;margin-bottom:8px;border-radius:8px;overflow:hidden;max-height:160px;text-align:center;background:var(--bg-0);"></div>
    <button type="button" id="_stVidFilePick" style="width:100%;background:var(--bg-3);border:1px dashed #3b4a54;color:var(--text-1);border-radius:8px;padding:10px;font-size:13px;cursor:pointer;margin-bottom:8px;"><i class="bi bi-upload"></i> Choose video file</button>
    <input type="text" id="_stVidUrl" placeholder="...or paste video URL (https://...)" style="${SI()}" />
    <input type="text" id="_stVidCaption" placeholder="Caption (optional)" style="${SI()}margin-top:6px;" />`;

  body.appendChild(paneText);
  body.appendChild(paneImage);
  body.appendChild(paneVideo);

  const errEl = document.createElement('div');
  errEl.style.cssText = 'color:#ef4444;font-size:12px;display:none;';
  const postBtn = document.createElement('button');
  postBtn.type = 'button';
  postBtn.textContent = 'Post';
  postBtn.style.cssText = 'background:#00a884;border:none;border-radius:8px;padding:10px;color:#fff;font-size:14px;font-weight:600;cursor:pointer;';
  body.appendChild(errEl);
  body.appendChild(postBtn);

  overlay.appendChild(card);
  document.body.appendChild(overlay);
  overlay.onclick = (e) => { if (e.target === overlay) overlay.remove(); };

  // File preview wiring
  function wireFilePick(fileInputId, pickBtnId, previewId, type) {
    const fi = card.querySelector('#' + fileInputId);
    const pb = card.querySelector('#' + pickBtnId);
    const pv = card.querySelector('#' + previewId);
    pb.onclick = () => fi.click();
    fi.onchange = () => {
      const file = fi.files[0];
      if (!file) return;
      pv.innerHTML = '';
      pv.style.display = '';
      if (type === 'image') {
        const img = document.createElement('img');
        img.src = URL.createObjectURL(file);
        img.style.cssText = 'max-height:160px;max-width:100%;object-fit:contain;';
        pv.appendChild(img);
      } else {
        const vid = document.createElement('video');
        vid.src = URL.createObjectURL(file);
        vid.style.cssText = 'max-height:160px;max-width:100%;';
        vid.controls = true;
        pv.appendChild(vid);
      }
    };
  }
  wireFilePick('_stImgFile', '_stImgFilePick', '_stImgPreview', 'image');
  wireFilePick('_stVidFile', '_stVidFilePick', '_stVidPreview', 'video');

  // Tab switching
  let activeTab = 'text';
  function setTab(t) {
    activeTab = t;
    paneText.style.display = t === 'text' ? '' : 'none';
    paneImage.style.display = t === 'image' ? '' : 'none';
    paneVideo.style.display = t === 'video' ? '' : 'none';
    Object.entries(tabs).forEach(([id, btn]) => {
      btn.style.background = id === t ? '#00a884' : '#2a3942';
      btn.style.color = id === t ? '#fff' : '#8696a0';
    });
  }
  tabs.text.onclick = () => setTab('text');
  tabs.image.onclick = () => setTab('image');
  tabs.video.onclick = () => setTab('video');
  setTab('text');

  // Post handler
  postBtn.onclick = async () => {
    errEl.style.display = 'none';
    postBtn.disabled = true; postBtn.textContent = 'Posting...';
    try {
      let r;
      if (activeTab === 'text') {
        const text = card.querySelector('#_stTxt').value.trim();
        const bg = card.querySelector('#_stBg').value;
        if (!text) { errEl.textContent = 'Enter status text'; errEl.style.display = ''; postBtn.disabled = false; postBtn.textContent = 'Post'; return; }
        r = await apiFetch('/api/status/send', {
          method: 'POST',
          body: JSON.stringify({ sessionId: state.activeSessionId, type: 'text', text, backgroundColor: bg }),
        });
      } else {
        const isImg = activeTab === 'image';
        const fileInput = card.querySelector(isImg ? '#_stImgFile' : '#_stVidFile');
        const urlInput = card.querySelector(isImg ? '#_stImgUrl' : '#_stVidUrl');
        const captionInput = card.querySelector(isImg ? '#_stImgCaption' : '#_stVidCaption');
        const caption = captionInput.value.trim();
        const file = fileInput.files?.[0];
        const urlVal = urlInput.value.trim();

        if (file) {
          // File upload: read as base64
          const b64 = await new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(reader.result.split(',')[1]);
            reader.onerror = reject;
            reader.readAsDataURL(file);
          });
          r = await apiFetch('/api/status/send', {
            method: 'POST',
            body: JSON.stringify({
              sessionId: state.activeSessionId,
              type: isImg ? 'image' : 'video',
              fileData: b64,
              mimetype: file.type,
              caption,
            }),
          });
        } else if (urlVal) {
          r = await apiFetch('/api/status/send', {
            method: 'POST',
            body: JSON.stringify({
              sessionId: state.activeSessionId,
              type: isImg ? 'image' : 'video',
              mediaUrl: urlVal,
              caption,
            }),
          });
        } else {
          errEl.textContent = isImg ? 'Choose an image file or enter URL' : 'Choose a video file or enter URL';
          errEl.style.display = ''; postBtn.disabled = false; postBtn.textContent = 'Post'; return;
        }
      }
      const d = await r.json();
      if (d.success) { overlay.remove(); showToast('Status posted!'); setTimeout(loadStatusPanel, 2000); }
      else { errEl.textContent = d.message || 'Failed to post'; errEl.style.display = ''; }
    } catch (e) { errEl.textContent = e.message || 'Network error'; errEl.style.display = ''; }
    postBtn.disabled = false; postBtn.textContent = 'Post';
  };
}

function _newsletterDisplayName(nl) {
  return (typeof resolveChatDisplayName === 'function' ? resolveChatDisplayName(nl) : '')
    || (nl?.id && typeof resolveContactDisplayName === 'function' ? resolveContactDisplayName(nl.id) : '')
    || nl?.name
    || nl?.subject
    || 'Channel';
}

function _newsletterPicture(nl) {
  return nl?.profilePicture || nl?.profilePicUrl || nl?.picture || nl?.profile_picture || null;
}

function _newsletterFollowerCount(nl) {
  return Number(nl?.subscribers ?? nl?.subscribersCount ?? nl?.followers ?? nl?.participantCount ?? 0) || 0;
}

function _renderNewsletterAvatar(target, nl, size = 44) {
  if (!target) return;
  const name = _newsletterDisplayName(nl);
  const picture = _newsletterPicture(nl);
  target.style.cssText = `width:${size}px;height:${size}px;border-radius:50%;background:linear-gradient(135deg,#00a884,#128c7e);display:flex;align-items:center;justify-content:center;font-size:${Math.max(14, Math.round(size * 0.38))}px;color:#fff;font-weight:700;flex-shrink:0;overflow:hidden;`;
  target.textContent = getInitial(name);
  if (!picture) return;
  const img = document.createElement('img');
  img.src = picture;
  img.alt = name;
  img.style.cssText = 'width:100%;height:100%;object-fit:cover;';
  img.onerror = () => { img.remove(); target.textContent = getInitial(name); };
  target.textContent = '';
  target.appendChild(img);
}

async function _lookupNewsletterCandidate(value) {
  const raw = String(value || '').trim();
  if (!raw) return null;
  const isInvite = /^https?:\/\//i.test(raw) || raw.includes('whatsapp.com/channel/') || !raw.includes('@newsletter');
  const res = await apiFetch('/api/newsletters/metadata', {
    method: 'POST',
    body: JSON.stringify({
      sessionId: state.activeSessionId,
      ...(isInvite ? { inviteLink: raw } : { jid: raw }),
    }),
  });
  const d = await res.json();
  if (!d.success || !d.data) throw new Error(d.message || 'Channel not found');
  return d.data;
}

async function _followNewsletterCandidate(meta, button) {
  const jid = meta?.id || meta?.jid;
  if (!jid) return;
  const label = _newsletterDisplayName(meta);
  if (button) {
    button.disabled = true;
    button.textContent = 'Following...';
  }
  try {
    await apiFetch('/api/newsletters/follow', {
      method: 'POST',
      body: JSON.stringify({
        sessionId: state.activeSessionId,
        jid,
        name: meta?.name || meta?.subject || null,
        picture: _newsletterPicture(meta),
      }),
    });
    window._channelFollowCandidate = null;
    showToast('Following ' + label);
    loadNewslettersPanel();
  } catch {
    if (button) {
      button.disabled = false;
      button.textContent = 'Follow';
    }
    showToast('Failed to follow channel', 'error');
  }
}

function _renderChannelFollowCandidate(container, meta, followedIds) {
  if (!container || !meta) return;
  const jid = meta.id || meta.jid || '';
  const name = _newsletterDisplayName(meta);
  const description = meta.description || meta.desc || '';
  const followers = _newsletterFollowerCount(meta);
  const isFollowing = !!(jid && followedIds?.has(jid));

  const row = document.createElement('div');
  row.style.cssText = 'display:flex;align-items:center;gap:12px;padding:10px 0;';

  const av = document.createElement('div');
  _renderNewsletterAvatar(av, meta, 48);

  const info = document.createElement('div');
  info.style.cssText = 'flex:1;min-width:0;';
  const title = document.createElement('div');
  title.style.cssText = 'display:flex;align-items:center;gap:6px;min-width:0;';
  const nameEl = document.createElement('span');
  nameEl.style.cssText = 'font-size:14px;font-weight:600;color:var(--text-1);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;';
  nameEl.textContent = name;
  title.appendChild(nameEl);
  if (meta.verification) {
    const verified = document.createElement('i');
    verified.className = 'bi bi-patch-check-fill';
    verified.style.cssText = 'color:#53bdeb;font-size:13px;flex-shrink:0;';
    title.appendChild(verified);
  }
  const sub = document.createElement('div');
  sub.style.cssText = 'font-size:11px;color:var(--text-2);margin-top:3px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;';
  sub.textContent = followers ? `${followers.toLocaleString()} followers` : (description || 'Channel');
  const desc = document.createElement('div');
  desc.style.cssText = 'font-size:11px;color:var(--text-2);margin-top:2px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;';
  desc.textContent = description;
  info.appendChild(title);
  info.appendChild(sub);
  if (description && sub.textContent !== description) info.appendChild(desc);

  const follow = document.createElement('button');
  follow.type = 'button';
  follow.disabled = isFollowing;
  follow.textContent = isFollowing ? 'Following' : 'Follow';
  follow.style.cssText = 'border:none;border-radius:999px;padding:7px 14px;background:#00a884;color:#111b21;font-size:12px;font-weight:700;cursor:pointer;flex-shrink:0;';
  if (isFollowing) {
    follow.style.background = 'var(--bg-4)';
    follow.style.color = 'var(--text-2)';
    follow.style.cursor = 'default';
  }
  follow.onclick = (event) => {
    event.stopPropagation();
    if (!isFollowing) _followNewsletterCandidate(meta, follow);
  };

  row.appendChild(av);
  row.appendChild(info);
  row.appendChild(follow);
  container.appendChild(row);
}

function _renderChannelFollowSuggestions(container, newsletters) {
  if (!container) return;
  const followedIds = new Set((Array.isArray(newsletters) ? newsletters : []).map((nl) => nl?.id || nl?.jid).filter(Boolean));
  const wrap = document.createElement('div');
  wrap.style.cssText = 'padding:14px 16px 12px;border-bottom:1px solid var(--bg-4);display:flex;flex-direction:column;gap:10px;';

  const head = document.createElement('div');
  head.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:10px;';
  const title = document.createElement('div');
  title.style.cssText = 'font-size:15px;font-weight:600;color:var(--text-1);';
  title.textContent = 'Find channels to follow';
  const seeAll = document.createElement('button');
  seeAll.type = 'button';
  seeAll.textContent = 'See all';
  seeAll.style.cssText = 'background:none;border:none;color:#00a884;font-size:12px;font-weight:700;cursor:pointer;padding:3px 0;';
  seeAll.onclick = () => _openFollowNewsletterDialog();
  head.appendChild(title);
  head.appendChild(seeAll);
  wrap.appendChild(head);

  const searchRow = document.createElement('div');
  searchRow.style.cssText = 'display:flex;align-items:center;gap:8px;background:var(--bg-3);border-radius:999px;padding:7px 8px 7px 12px;';
  const icon = document.createElement('i');
  icon.className = 'bi bi-search';
  icon.style.cssText = 'color:var(--text-2);font-size:13px;flex-shrink:0;';
  const input = document.createElement('input');
  input.type = 'text';
  input.placeholder = 'Channel link or JID';
  input.style.cssText = 'flex:1;min-width:0;background:transparent;border:none;outline:none;color:var(--text-1);font-size:13px;';
  const lookup = document.createElement('button');
  lookup.type = 'button';
  lookup.textContent = 'Search';
  lookup.style.cssText = 'border:none;border-radius:999px;background:#00a884;color:#111b21;font-size:12px;font-weight:700;padding:6px 12px;cursor:pointer;flex-shrink:0;';
  searchRow.appendChild(icon);
  searchRow.appendChild(input);
  searchRow.appendChild(lookup);
  wrap.appendChild(searchRow);

  const result = document.createElement('div');
  result.style.cssText = 'min-height:28px;';
  wrap.appendChild(result);

  const renderCandidate = (meta) => {
    result.innerHTML = '';
    if (meta) {
      _renderChannelFollowCandidate(result, meta, followedIds);
    } else {
      result.innerHTML = '<div style="font-size:12px;color:var(--text-2);padding:2px 0;">Paste a WhatsApp channel link to preview it here.</div>';
    }
  };
  renderCandidate(window._channelFollowCandidate || null);

  const runLookup = async () => {
    const value = input.value.trim();
    if (!value) return;
    lookup.disabled = true;
    lookup.textContent = 'Searching...';
    result.innerHTML = '<div style="font-size:12px;color:var(--text-2);padding:8px 0;">Searching...</div>';
    try {
      const meta = await _lookupNewsletterCandidate(value);
      window._channelFollowCandidate = meta;
      renderCandidate(meta);
    } catch (error) {
      result.innerHTML = `<div style="font-size:12px;color:var(--danger);padding:8px 0;">${escapeHtml(error?.message || 'Channel not found')}</div>`;
    } finally {
      lookup.disabled = false;
      lookup.textContent = 'Search';
    }
  };
  lookup.onclick = runLookup;
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') runLookup();
  });

  container.appendChild(wrap);
}

async function _refreshNewsletterList(listEl) {
  const list = listEl || document.getElementById('newsletterList');
  if (!list) return;
  try {
    const res = await apiFetch('/api/newsletters/list', {
      method: 'POST',
      body: JSON.stringify({ sessionId: state.activeSessionId }),
    });
    const d = await res.json();
    const newsletters = d.success ? (d.data?.newsletters || []) : [];
    _updateCommunityPanelCounts({ channels: newsletters.length });
    list.innerHTML = '';

    if (!newsletters.length) {
      _renderChannelFollowSuggestions(list, newsletters);
      list.insertAdjacentHTML('beforeend', `<div style="padding:28px 24px;text-align:center;">
        <i class="bi bi-megaphone-fill" style="font-size:48px;color:var(--bg-4);display:block;margin-bottom:14px;"></i>
        <div style="color:var(--text-1);font-size:14px;font-weight:600;margin-bottom:6px;">No channels yet</div>
        <div style="color:var(--text-2);font-size:12px;line-height:1.7;">Follow channels to receive their updates here.</div>
      </div>`);
      return;
    }

    newsletters.forEach(nl => {
      const row = document.createElement('div');
      row.style.cssText = 'display:flex;align-items:center;gap:12px;padding:10px 16px;cursor:pointer;border-bottom:1px solid var(--bg-4);';
      row.onmouseenter = () => { row.style.background = '#2a3942'; };
      row.onmouseleave = () => { row.style.background = ''; };

      // Avatar
      const av = document.createElement('div');
      _renderNewsletterAvatar(av, nl, 44);

      // Text
      const txt = document.createElement('div');
      txt.style.cssText = 'flex:1;min-width:0;';
      const nameEl = document.createElement('div');
      nameEl.style.cssText = 'font-size:14px;font-weight:500;color:var(--text-1);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;';
      nameEl.textContent = _newsletterDisplayName(nl);
      const subEl = document.createElement('div');
      subEl.style.cssText = 'font-size:11px;color:var(--text-2);margin-top:2px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;';
      subEl.textContent = nl.description || 'Channel';
      txt.appendChild(nameEl);
      txt.appendChild(subEl);

      // Muted indicator
      if (nl.muted) {
        const muteIcon = document.createElement('i');
        muteIcon.className = 'bi bi-bell-slash-fill';
        muteIcon.style.cssText = 'color:var(--text-2);font-size:13px;flex-shrink:0;';
        row.appendChild(av);
        row.appendChild(txt);
        row.appendChild(muteIcon);
      } else {
        row.appendChild(av);
        row.appendChild(txt);
      }

      row.onclick = () => _openNewsletterThreadFromPanel(nl);

      // Long-press / right-click for options
      row.oncontextmenu = (e) => {
        e.preventDefault();
        if (typeof isViewOnlyMagicLink === 'function' && isViewOnlyMagicLink()) return;
        _showNewsletterMenu(nl, e.clientX, e.clientY);
      };

      list.appendChild(row);
    });
    _renderChannelFollowSuggestions(list, newsletters);
  } catch {
    list.innerHTML = '<div style="padding:24px;text-align:center;color:#e06c75;font-size:13px;">Failed to load channels.</div>';
  }
}

function _openNewsletterThreadFromPanel(nl) {
  if (!nl?.id) return;
  const chat = {
    ...nl,
    id: nl.id,
    name: nl.name || nl.subject || 'Channel',
    subject: nl.name || nl.subject || 'Channel',
    description: nl.description || '',
    isGroup: false,
    isNewsletter: true,
    profilePicture: nl.profilePicture || nl.picture || nl.profilePicUrl || null,
    profilePicUrl: nl.profilePicUrl || nl.profilePicture || nl.picture || null,
  };
  window._activeNewsletterThread = chat;
  if (typeof window._setDashboardScreenState === 'function') {
    window._setDashboardScreenState('channels', { skipUrl: true, clearOverlay: false });
  } else {
    state.activeScreen = 'channels';
  }
  if (typeof setActiveChatId === 'function') setActiveChatId(chat.id, chat);
  else {
    state.activeChatInfo = chat;
    state.activeChatId = chat.id;
  }
  window._activeNewsletterThread = chat;
  _msgLoading = false;
  _msgEmptyTs = 0;

  const chatHeader = document.querySelector('.chat-header');
  const messageList = document.getElementById('messageList');
  const typingWrap = document.getElementById('typingBubbleWrap');
  const scrollFab = document.getElementById('scrollFab');
  const contactDetailPanel = document.getElementById('contactDetailPanel');
  if (chatHeader) chatHeader.classList.remove('d-none');
  if (messageList) messageList.style.removeProperty('display');
  if (typingWrap) typingWrap.style.display = 'none';
  if (scrollFab) scrollFab.style.display = 'none';
  if (contactDetailPanel) { contactDetailPanel.style.display = 'none'; contactDetailPanel.innerHTML = ''; }

  updateChatHeader(chat);
  loadMessages();
  loadChatInfo();
  saveActiveChatState();
  if (window.innerWidth <= 768 && typeof mobileShowChat === 'function') mobileShowChat();
}

function _showNewsletterMenu(nl, x, y) {
  if (typeof isViewOnlyMagicLink === 'function' && isViewOnlyMagicLink()) return;
  const existing = document.getElementById('newsletterCtxMenu');
  if (existing) existing.remove();
  const menu = document.createElement('div');
  menu.id = 'newsletterCtxMenu';
  menu.className = 'chat-dropdown-menu';
  menu.style.cssText = `position:fixed;left:${Math.min(x, window.innerWidth - 180)}px;top:${Math.min(y, window.innerHeight - 120)}px;z-index:9999;`;
  const items = [
    {
      label: nl.muted ? 'Unmute' : 'Mute',
      icon: nl.muted ? 'bi-bell-fill' : 'bi-bell-slash-fill',
      action: async () => {
        await apiFetch('/api/newsletters/mute', {
          method: 'POST',
          body: JSON.stringify({ sessionId: state.activeSessionId, jid: nl.id, mute: !nl.muted }),
        });
        loadNewslettersPanel();
      }
    },
    {
      label: 'Unfollow',
      icon: 'bi-x-circle',
      danger: true,
      action: async () => {
        const ok = await showConfirmDialog('Unfollow channel', `Unfollow "${nl.name}"?`, 'Unfollow', 'danger');
        if (!ok) return;
        await apiFetch('/api/newsletters/unfollow', {
          method: 'POST',
          body: JSON.stringify({ sessionId: state.activeSessionId, jid: nl.id }),
        });
        loadNewslettersPanel();
      }
    },
  ];
  items.forEach(item => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'chat-dropdown-item' + (item.danger ? ' danger' : '');
    btn.innerHTML = `<i class="bi ${item.icon}"></i> ${item.label}`;
    btn.onclick = () => { menu.remove(); item.action(); };
    menu.appendChild(btn);
  });
  document.body.appendChild(menu);
  document.addEventListener('click', () => menu.remove(), { once: true });
}

function _openFollowNewsletterDialog() {
  const overlay = document.createElement('div');
  overlay.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,0.7);z-index:9000;display:flex;align-items:center;justify-content:center;';
  const card = document.createElement('div');
  card.style.cssText = 'background:var(--bg-2);border-radius:12px;width:420px;max-width:96vw;display:flex;flex-direction:column;overflow:hidden;';

  const hdr = document.createElement('div');
  hdr.style.cssText = 'padding:16px 20px;border-bottom:1px solid var(--bg-3);display:flex;align-items:center;justify-content:space-between;';
  hdr.innerHTML = '<span style="font-size:15px;font-weight:600;color:var(--text-1)">Follow a Channel</span>';
  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.innerHTML = '<i class="bi bi-x-lg"></i>';
  closeBtn.style.cssText = 'background:none;border:none;color:var(--text-2);cursor:pointer;font-size:18px;';
  closeBtn.onclick = () => overlay.remove();
  hdr.appendChild(closeBtn);
  card.appendChild(hdr);

  const body = document.createElement('div');
  body.style.cssText = 'padding:16px 20px;';

  const lbl = document.createElement('div');
  lbl.style.cssText = 'font-size:12px;color:var(--text-2);margin-bottom:6px;';
  lbl.textContent = 'Paste invite link or enter channel JID';

  const inp = document.createElement('input');
  inp.type = 'text';
  inp.placeholder = 'https://whatsapp.com/channel/... or JID';
  inp.style.cssText = 'width:100%;background:var(--bg-3);border:1px solid var(--bg-4);border-radius:8px;padding:9px 12px;color:var(--text-1);font-size:14px;outline:none;box-sizing:border-box;';

  const preview = document.createElement('div');
  preview.style.cssText = 'margin-top:12px;min-height:60px;';

  const errEl = document.createElement('div');
  errEl.style.cssText = 'color:#ef4444;font-size:12px;margin-top:8px;display:none;';

  const lookupBtn = document.createElement('button');
  lookupBtn.type = 'button';
  lookupBtn.textContent = 'Look up';
  lookupBtn.style.cssText = 'margin-top:10px;width:100%;background:var(--bg-3);border:none;color:var(--text-1);border-radius:8px;padding:9px;font-size:13px;cursor:pointer;';

  let _meta = null;
  lookupBtn.onclick = async () => {
    errEl.style.display = 'none';
    preview.innerHTML = '<span style="color:var(--text-2);font-size:12px;">Looking up...</span>';
    const val = inp.value.trim();
    if (!val) return;
    try {
      const isLink = val.startsWith('http') || val.includes('whatsapp.com/channel');
      const inviteCode = isLink ? val.split('/channel/')[1]?.split(/[/?#]/)[0] : null;
      const res = await apiFetch('/api/newsletters/metadata', {
        method: 'POST',
        body: JSON.stringify({
          sessionId: state.activeSessionId,
          ...(inviteCode ? { inviteLink: inviteCode } : { jid: val }),
        }),
      });
      const d = await res.json();
      if (!d.success || !d.data) { errEl.textContent = d.message || 'Channel not found'; errEl.style.display = ''; preview.innerHTML = ''; return; }
      _meta = d.data;
      const metaName = _meta.name || _meta.subject || 'Channel';
      const metaDescription = _meta.description || _meta.desc || '';
      const metaFollowers = Number(_meta.subscribers ?? _meta.subscribersCount ?? _meta.followers ?? 0) || 0;
      const metaPicture = _meta.picture || _meta.profilePicture || _meta.profile_picture || null;
      const metaId = _meta.id || _meta.jid || null;
      const avatarHtml = metaPicture
        ? `<img src="${escapeHtml(metaPicture)}" alt="${escapeHtml(metaName)}" style="width:40px;height:40px;object-fit:cover;border-radius:10px;" onerror="this.remove()">`
        : `<div style="width:40px;height:40px;border-radius:10px;background:#4f46e5;display:flex;align-items:center;justify-content:center;font-size:16px;color:#fff;font-weight:700;flex-shrink:0;">${escapeHtml(getInitial(metaName || '?'))}</div>`;
      preview.innerHTML = `<div style="display:flex;align-items:center;gap:10px;background:var(--bg-3);border-radius:8px;padding:10px;">
        <div style="width:40px;height:40px;border-radius:10px;background:#4f46e5;display:flex;align-items:center;justify-content:center;font-size:16px;color:#fff;font-weight:700;flex-shrink:0;overflow:hidden;">${avatarHtml}</div>
        <div style="flex:1;min-width:0;">
          <div style="font-size:14px;font-weight:600;color:var(--text-1);">${escapeHtml(metaName)}</div>
          <div style="font-size:11px;color:var(--text-2);">${metaFollowers.toLocaleString()} followers</div>
          <div style="font-size:11px;color:var(--text-2);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(metaDescription)}</div>
        </div>
      </div>`;
      followBtn2.style.display = metaId ? '' : 'none';
    } catch (e) { errEl.textContent = 'Failed to look up channel'; errEl.style.display = ''; }
  };

  const followBtn2 = document.createElement('button');
  followBtn2.type = 'button';
  followBtn2.textContent = 'Follow Channel';
  followBtn2.style.cssText = 'display:none;margin-top:10px;width:100%;background:#00a884;border:none;color:#111b21;border-radius:8px;padding:10px;font-size:14px;font-weight:600;cursor:pointer;';
  followBtn2.onclick = async () => {
    const metaId = _meta?.id || _meta?.jid;
    if (!metaId) return;
    try {
      await apiFetch('/api/newsletters/follow', {
        method: 'POST',
        body: JSON.stringify({
          sessionId: state.activeSessionId,
          jid: metaId,
          name: _meta?.name || _meta?.subject || null,
          picture: _meta?.picture || _meta?.profilePicture || _meta?.profile_picture || null,
        }),
      });
      overlay.remove();
      showToast('Following ' + (_meta?.name || _meta?.subject || 'channel'));
      loadNewslettersPanel();
    } catch { showToast('Failed to follow channel', 'error'); }
  };

  body.appendChild(lbl);
  body.appendChild(inp);
  body.appendChild(lookupBtn);
  body.appendChild(preview);
  body.appendChild(errEl);
  body.appendChild(followBtn2);
  card.appendChild(body);
  overlay.appendChild(card);
  document.body.appendChild(overlay);
  overlay.onclick = (e) => { if (e.target === overlay) overlay.remove(); };
  inp.focus();
}
async function loadChannelsPanel() {
  const panel = document.getElementById('channelsPanel');
  if (!panel) return;
  panel.innerHTML = '';
  panel.style.cssText = 'display:flex;flex-direction:column;flex:1;min-height:0;overflow:hidden;';

  const header = document.createElement('div');
  header.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:12px;padding:12px 16px 10px;flex-shrink:0;border-bottom:1px solid var(--bg-4);';

  const title = document.createElement('span');
  title.style.cssText = 'font-size:15px;font-weight:600;color:var(--text-1);';
  title.textContent = 'Channels';

  const followBtn = document.createElement('button');
  followBtn.type = 'button';
  followBtn.title = 'Follow channel';
  followBtn.style.cssText = 'background:none;border:none;color:#00a884;cursor:pointer;font-size:18px;padding:2px;';
  followBtn.innerHTML = '<i class="bi bi-broadcast-pin"></i>';
  followBtn.onclick = () => _openFollowNewsletterDialog();

  header.appendChild(title);
  header.appendChild(followBtn);
  panel.appendChild(header);

  const newslettersPanel = document.createElement('div');
  newslettersPanel.id = 'newslettersPanel';
  newslettersPanel.style.cssText = 'display:flex;flex-direction:column;flex:1;min-height:0;overflow:hidden;';
  panel.appendChild(newslettersPanel);

  await loadNewslettersPanel();
}

async function loadCommunitiesPanel() {
  const panel = document.getElementById('communitiesPanel');
  if (!panel) return;
  panel.innerHTML = '';
  panel.style.cssText = 'display:flex;flex-direction:column;flex:1;min-height:0;overflow:hidden;';

  const header = document.createElement('div');
  header.style.cssText = 'display:flex;flex-direction:column;gap:10px;padding:12px 16px 10px;flex-shrink:0;border-bottom:1px solid var(--bg-4);';

  const topRow = document.createElement('div');
  topRow.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:12px;';

  const title = document.createElement('span');
  title.style.cssText = 'font-size:15px;font-weight:600;color:var(--text-1);';
  title.textContent = 'Communities';

  const actions = document.createElement('div');
  actions.style.cssText = 'display:flex;gap:8px;align-items:center;';

  const joinBtn = document.createElement('button');
  joinBtn.type = 'button';
  joinBtn.title = 'Join by invite link';
  joinBtn.style.cssText = 'background:none;border:none;color:var(--text-2);cursor:pointer;font-size:18px;padding:2px;';
  joinBtn.innerHTML = '<i class="bi bi-link-45deg"></i>';
  joinBtn.onclick = () => _openJoinCommunityDialog();

  const createBtn = document.createElement('button');
  createBtn.type = 'button';
  createBtn.title = 'Create community';
  createBtn.style.cssText = 'background:none;border:none;color:#00a884;cursor:pointer;font-size:18px;padding:2px;';
  createBtn.innerHTML = '<i class="bi bi-plus-circle"></i>';
  createBtn.onclick = () => _openCreateCommunityDialog();

  actions.appendChild(joinBtn);
  actions.appendChild(createBtn);
  topRow.appendChild(title);
  topRow.appendChild(actions);
  header.appendChild(topRow);
  panel.appendChild(header);

  if (!state.activeSessionId || (typeof hasActiveSessionData === 'function' ? !hasActiveSessionData() : !isActiveSessionConnected())) {
    panel.insertAdjacentHTML('beforeend', '<div style="padding:32px 24px;text-align:center;color:var(--text-2);font-size:13px;">No session available.</div>');
    return;
  }

  const communityList = document.createElement('div');
  communityList.id = 'communityList';
  communityList.style.cssText = 'flex:1;overflow-y:auto;min-height:0;';
  panel.appendChild(communityList);

  communityList.innerHTML = '<div style="padding:24px;text-align:center;color:var(--text-2);font-size:13px;font-style:italic;">Loading...</div>';
  await _refreshCommunityList(communityList);
}

function _getSelectedCommunityPanelId() {
  const id = String(window._communityPanelSelectionId || '').trim();
  return id || null;
}

function _setSelectedCommunityPanel(community) {
  const nextId = String(community?.id || '').trim();
  window._communityPanelSelectionId = nextId || null;
  window._communityPanelSelection = community ? { ...community } : null;
}

function _clearSelectedCommunityPanel() {
  window._communityPanelSelectionId = null;
  window._communityPanelSelection = null;
  window._communityPanelChatId = null;
}

function _openCommunityPanelSelection(community) {
  if (!community) return;
  window._communityPanelChatId = null;
  _setSelectedCommunityPanel(community);
  if (typeof switchRailTab === 'function') {
    switchRailTab('railCommunities');
    return;
  }
  loadCommunitiesPanel();
}

function _primeCommunityMapFromPanelSelection(community) {
  if (!community || typeof community !== 'object') return null;
  const communityId = String(community.id || community.communityId || '').trim();
  if (!communityId) return null;
  const communityName = _communityPanelDisplayName(community);
  const communityDescription = community.description || '';
  const communityPicture = community.picture || community.profilePicture || community.profilePicUrl || null;
  const announcementGroup = community.announcementGroup || community.announcementId || null;
  const siblings = _communityPanelGroups(community).map((group) => ({
    ...group,
    id: String(group?.id || '').trim(),
    name: group?.name || group?.subject || group?.id,
    profilePicture: group?.profilePicture || group?.picture || group?.profilePicUrl || null,
    participantCount: Number(group?.participantCount || group?.participantsCount || 0) || 0,
    isAnnouncement: !!(group?.isAnnouncement || group?.announce || (announcementGroup && group?.id === announcementGroup)),
    isCommunityAnnounce: !!(group?.isCommunityAnnounce || (announcementGroup && group?.id === announcementGroup)),
  })).filter((group) => group.id);
  if (!siblings.length) return null;
  if (!state.communityMap || typeof state.communityMap !== 'object') state.communityMap = {};
  siblings.forEach((group) => {
    state.communityMap[group.id] = {
      communityId,
      communityName,
      communityDescription,
      communityPicture,
      announcementGroup,
      announcementId: announcementGroup,
      isAnnouncement: !!group.isAnnouncement,
      isCommunityAnnounce: !!group.isCommunityAnnounce,
      siblings,
    };
  });
  const existingRoot = state.communityMap[communityId] && typeof state.communityMap[communityId] === 'object'
    ? state.communityMap[communityId]
    : null;
  state.communityMap[communityId] = {
    ...(existingRoot || {}),
    communityId,
    communityName,
    communityDescription,
    communityPicture,
    announcementGroup,
    announcementId: announcementGroup,
    isCommunity: true,
    isAnnouncement: !!(existingRoot?.isAnnouncement || (announcementGroup && announcementGroup === communityId)),
    isCommunityAnnounce: !!(existingRoot?.isCommunityAnnounce || (announcementGroup && announcementGroup === communityId)),
    siblings,
  };
  return state.communityMap[communityId];
}

function _shouldKeepCommunityChatVisible() {
  if (state.activeScreen !== 'communities') return false;
  const pinnedChatId = String(window._communityPanelChatId || '').trim();
  const activeChatId = String(state.activeChatId || '').trim();
  if (!pinnedChatId || !activeChatId || pinnedChatId !== activeChatId) return false;
  return !!(state.communityMap?.[activeChatId] || state.activeChatInfo?.linkedParent || state.activeChatInfo?.communityId);
}

function _showCommunityPanelChatView(chat) {
  if (!chat?.id) return;
  const selectedCommunity = window._communityPanelSelection && typeof window._communityPanelSelection === 'object'
    ? window._communityPanelSelection
    : null;
  if (selectedCommunity) _primeCommunityMapFromPanelSelection(selectedCommunity);
  window._communityPanelChatId = chat.id;
  if (typeof setActiveChatId === 'function') setActiveChatId(chat.id, chat);
  else {
    state.activeChatInfo = chat;
    state.activeChatId = chat.id;
  }
  _msgLoading = false;
  _msgEmptyTs = 0;

  if (typeof _showMainChatView === 'function') {
    _showMainChatView();
  }
  const chatHeader = document.querySelector('.chat-header');
  const messageList = document.getElementById('messageList');
  const typingWrap = document.getElementById('typingBubbleWrap');
  const inputRow = document.querySelector('.message-input-row');
  const composerNotice = document.getElementById('messageComposerNotice');
  const contactDetailPanel = document.getElementById('contactDetailPanel');
  if (chatHeader) chatHeader.classList.remove('d-none');
  if (messageList) messageList.style.removeProperty('display');
  if (typingWrap) typingWrap.style.removeProperty('display');
  if (inputRow) inputRow.classList.remove('d-none');
  if (composerNotice) composerNotice.classList.remove('d-none');
  if (contactDetailPanel) { contactDetailPanel.style.display = 'none'; contactDetailPanel.innerHTML = ''; }
  if (inputRow) {
    inputRow.style.removeProperty('display');
  }
  if (composerNotice) {
    composerNotice.style.removeProperty('display');
  }

  updateChatHeader(chat);
  loadMessages();
  loadChatInfo();
  if (typeof markChatRead === 'function') markChatRead();
  if (typeof updateInputEnabled === 'function') updateInputEnabled();
  saveActiveChatState();
  if (typeof subscribePresence === 'function') subscribePresence(chat.id);
  if (window.innerWidth <= 768 && typeof mobileShowChat === 'function') mobileShowChat();
}

async function _fetchCommunityLinkedGroups(c) {
  const prefetchedGroups = c?.linkedGroups || c?.subgroups || c?.groups || [];
  const mustRefresh = typeof shouldForceCommunityGroupsRefresh === 'function'
    ? shouldForceCommunityGroupsRefresh(c, prefetchedGroups)
    : false;
  if (Array.isArray(prefetchedGroups) && prefetchedGroups.length && !mustRefresh) return prefetchedGroups;
  const r = await apiFetch('/api/communities/linked', {
    method: 'POST',
    body: JSON.stringify({ sessionId: state.activeSessionId, jid: c.id }),
  });
  const d = await r.json();
  if (!d.success) return Array.isArray(prefetchedGroups) ? prefetchedGroups : [];
  const liveCommunity = d.data?.community && typeof d.data.community === 'object' ? d.data.community : null;
  if (liveCommunity) {
    _primeCommunityMapFromPanelSelection(liveCommunity);
    if (window._communityPanelSelection && String(window._communityPanelSelection.id || '') === String(c?.id || '')) {
      window._communityPanelSelection = { ...window._communityPanelSelection, ...liveCommunity };
    }
  }
  const resolved = Array.isArray(d.data) ? d.data : (d.data?.groups || d.data?.linkedGroups || d.data?.subgroups || []);
  return Array.isArray(resolved) && resolved.length ? resolved : (Array.isArray(prefetchedGroups) ? prefetchedGroups : []);
}

function _sortCommunityGroups(groups, community) {
  const announcementId = community?.announcementGroup || community?.announcementId || '';
  return [...(groups || [])].sort((a, b) => {
    const aAnn = !!(a?.isAnnouncement || a?.announce || (announcementId && a?.id === announcementId));
    const bAnn = !!(b?.isAnnouncement || b?.announce || (announcementId && b?.id === announcementId));
    if (aAnn !== bAnn) return aAnn ? -1 : 1;
    return String(a?.subject || a?.name || a?.id || '').localeCompare(String(b?.subject || b?.name || b?.id || ''));
  });
}

function _communityPanelDisplayName(community = {}) {
  const communityId = String(community.id || community.communityId || '').trim();
  const mappedNames = [];
  if (communityId && state.communityMap?.[communityId]?.communityName) {
    mappedNames.push(state.communityMap[communityId].communityName);
  }
  _communityPanelGroups(community).forEach((group) => {
    const groupId = String(group?.id || group?.jid || '').trim();
    if (groupId && state.communityMap?.[groupId]?.communityName) {
      mappedNames.push(state.communityMap[groupId].communityName);
    }
  });
  Object.values(state.communityMap || {}).forEach((entry) => {
    if (entry && typeof entry === 'object' && communityId && String(entry.communityId || '') === communityId) {
      mappedNames.push(entry.communityName);
    }
  });
  const picked = typeof pickMeaningfulDisplayName === 'function'
    ? pickMeaningfulDisplayName(
      ...mappedNames,
      community.communityName,
      community.displayName,
      community.display_name,
      community.name,
      community.subject
    )
    : '';
  if (picked) return picked;
  const text = String(community.communityName || community.name || community.subject || '').trim();
  if (text && !text.includes('@') && (typeof isPhoneLikeLabel !== 'function' || !isPhoneLikeLabel(text))) return text;
  return 'Community';
}

function _openCommunityChatFromPanel(group) {
  const groupId = typeof group === 'string' ? group : (group?.id || group?.jid || '');
  if (!groupId) return;
  const resolvedGroup = typeof resolveKnownGroupChat === 'function'
    ? (resolveKnownGroupChat(group) || group)
    : group;
  const chat = state.chats.find((entry) => entry.id === groupId)
    || (state.activeChatInfo?.id === groupId ? state.activeChatInfo : null)
    || {
      ...(typeof resolvedGroup === 'object' && resolvedGroup ? resolvedGroup : {}),
      id: groupId,
      name: typeof _communityGroupDisplayName === 'function' ? _communityGroupDisplayName(resolvedGroup || {}) : (resolvedGroup?.name || resolvedGroup?.subject || 'Group'),
      isGroup: true,
    };
  _showCommunityPanelChatView(chat);
  if (typeof renderChats === 'function') renderChats();
}

async function _joinCommunityGroupFromPanel(group) {
  if (typeof _joinCommunityGroupFromList === 'function') {
    const groupId = typeof _communityGroupId === 'function'
      ? _communityGroupId(group)
      : String(group?.id || group?.jid || '').trim();
    const linkedParent = group?.linkedParent || group?.communityId || state.communityMap?.[groupId]?.communityId || window._communityPanelSelection?.id || null;
    await _joinCommunityGroupFromList({ ...group, linkedParent, communityId: linkedParent }, null, null);
    return;
  }
  if (typeof showToast === 'function') showToast('Join is not available');
}

function _renderCommunityPanelAvatar(target, pictureUrl, displayName) {
  if (!target) return;
  target.textContent = getInitial(displayName || 'C');
  if (!pictureUrl) return;
  const img = document.createElement('img');
  img.src = pictureUrl;
  img.style.cssText = 'width:100%;height:100%;object-fit:cover;';
  img.onerror = () => { img.remove(); };
  target.textContent = '';
  target.appendChild(img);
}

function _communityPanelGroups(community) {
  return [
    ...(Array.isArray(community?.subgroups) ? community.subgroups : []),
    ...(Array.isArray(community?.linkedGroups) ? community.linkedGroups : []),
    ...(Array.isArray(community?.groups) ? community.groups : []),
  ].filter((group, index, all) => {
    const id = String(group?.id || '').trim();
    return id && all.findIndex((candidate) => String(candidate?.id || '').trim() === id) === index;
  }).map((group) => (
    typeof resolveKnownGroupChat === 'function'
      ? (resolveKnownGroupChat(group) || group)
      : group
  ));
}

function _communityPanelMemberCount(community) {
  const ownCount = Number(community?.participantCount || community?.participantsCount || 0) || 0;
  if (ownCount) return ownCount;
  return _communityPanelGroups(community).reduce((sum, group) => (
    sum + (Number(group?.participantCount || group?.participantsCount || 0) || 0)
  ), 0);
}

async function _renderCommunityDetailPanel(list, community) {
  if (!list || !community) return;
  const communityName = _communityPanelDisplayName(community);
  const communityPicture = community.picture || community.profilePicture || community.profilePicUrl || null;
  list.innerHTML = '';
  list.style.display = 'flex';
  list.style.flexDirection = 'column';
  list.style.flex = '1';
  list.style.minHeight = '0';
  list.style.overflowY = 'auto';
  list.style.gap = '8px';
  list.style.padding = '8px 10px 12px';

  const hero = document.createElement('div');
  hero.className = 'community-detail-hero';
  hero.style.cssText = 'background:var(--bg-2);border:1px solid var(--bg-4);border-radius:12px;padding:10px 10px 9px;display:flex;flex-direction:column;gap:10px;';

  const backBtn = document.createElement('button');
  backBtn.type = 'button';
  backBtn.style.cssText = 'display:inline-flex;align-items:center;gap:8px;width:max-content;background:none;border:none;color:var(--text-2);padding:0;font-size:12px;font-weight:600;cursor:pointer;';
  backBtn.innerHTML = '<i class="bi bi-arrow-left"></i><span>All communities</span>';
  backBtn.onclick = () => {
    _clearSelectedCommunityPanel();
    if (typeof switchRailTab === 'function') {
      switchRailTab('railCommunities', { skipUrl: true });
      return;
    }
    loadCommunitiesPanel();
  };
  hero.appendChild(backBtn);

  const head = document.createElement('div');
  head.style.cssText = 'display:flex;align-items:flex-start;gap:9px;';
  const avatar = document.createElement('div');
  avatar.style.cssText = 'width:42px;height:42px;border-radius:13px;background:linear-gradient(135deg,#059669,#00a884);display:flex;align-items:center;justify-content:center;font-size:18px;font-weight:700;color:#fff;flex-shrink:0;overflow:hidden;';
  _renderCommunityPanelAvatar(avatar, communityPicture, communityName);
  const text = document.createElement('div');
  text.style.cssText = 'flex:1;min-width:0;';
  const title = document.createElement('div');
  title.style.cssText = 'font-size:14px;font-weight:700;color:var(--text-1);line-height:1.3;';
  title.textContent = communityName;
  const subtitle = document.createElement('div');
  subtitle.style.cssText = 'font-size:11px;color:var(--text-2);margin-top:3px;line-height:1.45;';
  const detailGroupCount = _communityPanelGroups(community).length;
  subtitle.textContent = detailGroupCount ? `${detailGroupCount} linked groups` : 'View announcements and linked groups';
  text.appendChild(title);
  text.appendChild(subtitle);
  head.appendChild(avatar);
  head.appendChild(text);
  hero.appendChild(head);

  const statRow = document.createElement('div');
  statRow.style.cssText = 'display:flex;flex-wrap:wrap;gap:6px;';
  const addChip = (label) => {
    if (!label) return;
    const chip = document.createElement('div');
    chip.style.cssText = 'display:inline-flex;align-items:center;gap:5px;background:rgba(0,168,132,0.12);border:1px solid rgba(0,168,132,0.25);color:#00a884;border-radius:999px;padding:4px 8px;font-size:10px;font-weight:600;';
    chip.textContent = label;
    statRow.appendChild(chip);
  };
  if (community.participantCount) addChip(`${community.participantCount} members`);
  hero.appendChild(statRow);
  list.appendChild(hero);

  const section = document.createElement('div');
  section.className = 'community-detail-groups-card';
  section.style.cssText = 'background:var(--bg-2);border:1px solid var(--bg-4);border-radius:12px;padding:8px 0 2px;display:flex;flex-direction:column;overflow:hidden;flex:0 0 auto;min-height:0;';
  const sectionHead = document.createElement('div');
  sectionHead.style.cssText = 'padding:0 10px 6px;';
  sectionHead.innerHTML = '<div style="font-size:11px;font-weight:700;color:var(--text-2);letter-spacing:.04em;text-transform:uppercase;">Groups</div>';
  section.appendChild(sectionHead);
  const groupList = document.createElement('div');
  groupList.className = 'community-panel-groups-list';
  groupList.innerHTML = '<div style="padding:18px 14px;color:var(--text-2);font-size:13px;font-style:italic;">Loading groups...</div>';
  section.appendChild(groupList);
  list.appendChild(section);

  let renderedAnyGroups = false;
  try {
    const knownGroupsHydration = typeof ensureKnownGroupChatsHydrated === 'function'
      ? ensureKnownGroupChatsHydrated(false).catch(() => null)
      : Promise.resolve(null);
    const normalizeDetailGroups = (rawGroups = []) => _sortCommunityGroups(rawGroups, community).map((group) => {
      const withParent = {
        ...group,
        linkedParent: group?.linkedParent || group?.communityId || community.id || null,
        communityId: group?.communityId || group?.linkedParent || community.id || null,
      };
      return typeof resolveKnownGroupChat === 'function'
        ? (resolveKnownGroupChat(withParent) || withParent)
        : withParent;
    });

    let latestGroups = normalizeDetailGroups(_communityPanelGroups(community));
    const renderPanelGroups = (groups = latestGroups) => {
      groupList.innerHTML = '';
      renderedAnyGroups = true;
      if (!groups.length) {
        groupList.innerHTML = '<div style="padding:18px 14px;color:var(--text-2);font-size:13px;font-style:italic;">No linked groups yet.</div>';
        return;
      }

      const joinedGroups = [];
      const canJoinGroups = [];
      groups.forEach((group) => {
        if (typeof _isCommunityGroupJoined === 'function' && _isCommunityGroupJoined(group, state.activeChatId)) joinedGroups.push(group);
        else canJoinGroups.push(group);
      });

      const renderPanelSection = (labelText, sectionGroups, joined) => {
        if (!sectionGroups.length) return;
        const sectionLabel = document.createElement('div');
        sectionLabel.className = 'community-group-section__header';
        sectionLabel.textContent = labelText;
        groupList.appendChild(sectionLabel);
        sectionGroups.forEach((g) => {
        const resolvedGroup = typeof resolveKnownGroupChat === 'function'
          ? (resolveKnownGroupChat(g) || g)
          : g;
        const isAnnouncement = !!(resolvedGroup.isAnnouncement || resolvedGroup.announce || resolvedGroup.id === community.announcementGroup || resolvedGroup.id === community.announcementId);
        const row = document.createElement('button');
        row.type = 'button';
        row.className = 'community-panel-group-row';

        const av = document.createElement('div');
        av.className = 'community-panel-group-row__avatar';
        const groupName = isAnnouncement ? 'Announcements' : (typeof _communityGroupDisplayName === 'function' ? _communityGroupDisplayName(resolvedGroup) : (resolvedGroup.subject || resolvedGroup.name || 'Group'));
        if (typeof populateAvatarElement === 'function') {
          populateAvatarElement(av, {
            displayName: groupName,
            pictureUrl: resolvedGroup.picture || resolvedGroup.profilePicture || resolvedGroup.profilePicUrl || null,
            target: resolvedGroup.id || null,
            type: 'preview',
          });
        } else {
          _renderCommunityPanelAvatar(av, resolvedGroup.picture || resolvedGroup.profilePicture || resolvedGroup.profilePicUrl || null, groupName);
        }

        const info = document.createElement('div');
        info.className = 'community-group-row__body';
        const label = document.createElement('div');
        label.className = 'community-group-row__label';
        const typeIcon = document.createElement('span');
        typeIcon.className = 'community-group-row__type-icon';
        typeIcon.innerHTML = `<i class="bi ${isAnnouncement ? 'bi-megaphone-fill' : 'bi-people-fill'}"></i>`;
        label.appendChild(typeIcon);
        const titleEl = document.createElement('div');
        titleEl.className = 'community-group-row__title';
        titleEl.textContent = isAnnouncement ? 'Announcements' : groupName;
        label.appendChild(titleEl);
        if (isAnnouncement) {
          const badge = document.createElement('span');
          badge.className = 'community-group-row__badge';
          badge.textContent = 'Community';
          label.appendChild(badge);
        }
        const meta = document.createElement('div');
        meta.className = 'community-group-row__meta';
        meta.textContent = isAnnouncement
          ? (communityName || 'Community announcements')
          : (resolvedGroup.participantCount ? `${resolvedGroup.participantCount} members` : (joined ? 'View group' : 'Can join'));
        info.appendChild(label);
        info.appendChild(meta);

        const action = document.createElement('div');
        action.className = `community-group-row__action-icon${joined ? '' : ' is-join'}`;
        action.title = joined ? 'View group' : 'Join group';
        action.innerHTML = `<i class="bi ${joined ? 'bi-eye' : 'bi-plus-lg'}"></i>`;

        row.appendChild(av);
        row.appendChild(info);
        row.appendChild(action);
        row.onclick = () => joined ? _openCommunityChatFromPanel(resolvedGroup) : _joinCommunityGroupFromPanel(resolvedGroup);
        groupList.appendChild(row);
        });
      };
      renderPanelSection('Joined', joinedGroups, true);
      renderPanelSection('Can join', canJoinGroups, false);
    };

    if (latestGroups.length) renderPanelGroups(latestGroups);
    latestGroups = normalizeDetailGroups(await _fetchCommunityLinkedGroups(community));
    if (groupList.isConnected) renderPanelGroups(latestGroups);
    knownGroupsHydration.then(() => {
      if (groupList.isConnected) renderPanelGroups(latestGroups);
    });
  } catch {
    if (renderedAnyGroups) return;
    groupList.innerHTML = '<div style="padding:18px 14px;color:var(--danger);font-size:13px;">Failed to load community groups.</div>';
  }
}

async function loadNewslettersPanel() {
  const panel = document.getElementById('newslettersPanel');
  if (!panel) return;
  panel.innerHTML = '';
  panel.style.cssText = 'display:flex;flex-direction:column;flex:1;min-height:0;overflow:hidden;';

  if (!state.activeSessionId || (typeof hasActiveSessionData === 'function' ? !hasActiveSessionData() : !isActiveSessionConnected())) {
    panel.innerHTML = '<div style="padding:32px 24px;text-align:center;color:var(--text-2);font-size:13px;">No session available.</div>';
    return;
  }

  const list = document.createElement('div');
  list.id = 'newsletterList';
  list.style.cssText = 'flex:1;overflow-y:auto;min-height:0;';
  panel.appendChild(list);
  list.innerHTML = '<div style="padding:24px;text-align:center;color:var(--text-2);font-size:13px;font-style:italic;">Loading...</div>';

  await _refreshNewsletterList(list);
}


async function _refreshCommunityList(listEl) {
  const list = listEl || document.getElementById('communityList');
  if (!list) return;
  try {
    const res = await apiFetch('/api/communities', {
      method: 'POST',
      body: JSON.stringify({ sessionId: state.activeSessionId }),
    });
    const d = await res.json();
    const liveCommunities = d.success ? (d.data?.communities || []) : [];
    const communities = liveCommunities.length
      ? liveCommunities
      : (typeof getCommunityRowsFromMap === 'function' ? getCommunityRowsFromMap() : []);
    _updateCommunityPanelCounts({ communities: communities.length });
    list.innerHTML = '';

    const selectedCommunityId = _getSelectedCommunityPanelId();
    if (selectedCommunityId) {
      const selectedCommunity = communities.find((entry) => entry?.id === selectedCommunityId)
        || (window._communityPanelSelection && window._communityPanelSelection.id === selectedCommunityId ? window._communityPanelSelection : null);
      if (selectedCommunity) {
        _setSelectedCommunityPanel(selectedCommunity);
        await _renderCommunityDetailPanel(list, selectedCommunity);
        return;
      }
      _clearSelectedCommunityPanel();
    }

    if (!communities.length) {
      list.innerHTML = `<div style="padding:40px 24px;text-align:center;">
        <i class="bi bi-people-fill" style="font-size:48px;color:var(--bg-4);display:block;margin-bottom:14px;"></i>
        <div style="color:var(--text-1);font-size:14px;font-weight:600;margin-bottom:6px;">No communities yet</div>
        <div style="color:var(--text-2);font-size:12px;line-height:1.7;">Create a community or join one with an invite link.</div>
        <button type="button" onclick="_openJoinCommunityDialog()" style="margin-top:16px;background:#00a884;border:none;color:#111b21;border-radius:20px;padding:8px 20px;font-size:13px;font-weight:600;cursor:pointer;">Join Community</button>
      </div>`;
      return;
    }

    communities.forEach(c => {
      const row = document.createElement('div');
      row.style.cssText = 'display:flex;align-items:center;gap:12px;padding:10px 16px;cursor:pointer;border-bottom:1px solid var(--bg-4);';
      row.onmouseenter = () => { row.style.background = 'var(--hover-overlay)'; };
      row.onmouseleave = () => { row.style.background = ''; };

      const av = document.createElement('div');
      av.style.cssText = 'width:44px;height:44px;border-radius:12px;background:linear-gradient(135deg,#059669,#00a884);display:flex;align-items:center;justify-content:center;font-size:18px;color:#fff;font-weight:700;flex-shrink:0;overflow:hidden;';
      if (c.picture) {
        const img = document.createElement('img');
        img.src = c.picture;
        img.style.cssText = 'width:44px;height:44px;object-fit:cover;';
        const dispName = c.name || c.subject || 'C';
        img.onerror = () => { img.remove(); av.textContent = getInitial(dispName); };
        av.appendChild(img);
      } else {
        av.textContent = getInitial(c.name || c.subject || 'C');
      }

      const txt = document.createElement('div');
      txt.style.cssText = 'flex:1;min-width:0;';
      const nameEl = document.createElement('div');
      nameEl.style.cssText = 'font-size:14px;font-weight:500;color:var(--text-1);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;';
      nameEl.textContent = c.name || c.subject || 'Community';
      const subEl = document.createElement('div');
      subEl.style.cssText = 'font-size:11px;color:var(--text-2);margin-top:2px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;';
      const sgCount = _communityPanelGroups(c).length;
      subEl.textContent = sgCount ? `${sgCount} groups` : (c.participantCount ? `${c.participantCount} members` : '');
      txt.appendChild(nameEl);
      txt.appendChild(subEl);

      row.appendChild(av);
      row.appendChild(txt);

      row.onclick = () => {
        _openCommunityPanelSelection(c);
      };

      row.oncontextmenu = (e) => {
        e.preventDefault();
        if (typeof isViewOnlyMagicLink === 'function' && isViewOnlyMagicLink()) return;
        _showCommunityMenu(c, e.clientX, e.clientY);
      };

      list.appendChild(row);
    });
  } catch {
    list.innerHTML = '<div style="padding:24px;text-align:center;color:var(--danger);font-size:13px;">Failed to load communities.</div>';
  }
}

function _showCommunityMenu(c, x, y) {
  if (typeof isViewOnlyMagicLink === 'function' && isViewOnlyMagicLink()) return;
  const existing = document.getElementById('communityCtxMenu');
  if (existing) existing.remove();
  const menu = document.createElement('div');
  menu.id = 'communityCtxMenu';
  menu.className = 'ctx-menu';
  menu.style.cssText = `position:fixed;left:${Math.min(x, window.innerWidth - 200)}px;top:${Math.min(y, window.innerHeight - 120)}px;z-index:9999;min-width:180px;`;
  const items = [
    {
      label: 'Open community',
      icon: 'bi-people-fill',
      action: () => _openCommunityPanelSelection(c),
    },
    {
      label: 'Copy invite link',
      icon: 'bi-link-45deg',
      action: async () => {
        const r = await apiFetch('/api/communities/invite', { method: 'POST', body: JSON.stringify({ sessionId: state.activeSessionId, jid: c.id }) });
        const d = await r.json();
        if (d.success) { navigator.clipboard?.writeText(d.data.link).catch(() => {}); showToast('Invite link copied'); }
        else showToast(d.message || 'Failed', 'error');
      },
    },
    {
      label: 'Leave community',
      icon: 'bi-box-arrow-right',
      danger: true,
      action: async () => {
        const ok = await showConfirmDialog('Leave community', `Leave "${c.name || c.subject}"?`, 'Leave', 'danger');
        if (!ok) return;
        const r = await apiFetch('/api/communities/leave', { method: 'POST', body: JSON.stringify({ sessionId: state.activeSessionId, jid: c.id }) });
        const d = await r.json();
        if (d.success) { showToast('Left community'); _refreshCommunityList(); }
        else showToast(d.message || 'Failed', 'error');
      },
    },
  ];
  items.forEach(item => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'ctx-menu-item' + (item.danger ? ' danger' : '');
    btn.innerHTML = `<i class="bi ${item.icon}"></i>${item.label}`;
    btn.onclick = () => { menu.remove(); item.action(); };
    menu.appendChild(btn);
  });
  document.body.appendChild(menu);
  document.addEventListener('click', () => menu.remove(), { once: true });
}

function _openCreateCommunityDialog() {
  const overlay = document.createElement('div');
  overlay.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,0.7);z-index:9000;display:flex;align-items:center;justify-content:center;';
  const card = document.createElement('div');
  card.style.cssText = 'background:var(--bg-2);border-radius:12px;width:400px;max-width:96vw;overflow:hidden;';

  const hdr = document.createElement('div');
  hdr.style.cssText = 'padding:16px 20px;border-bottom:1px solid var(--bg-4);display:flex;align-items:center;justify-content:space-between;';
  hdr.innerHTML = '<span style="font-size:15px;font-weight:600;color:var(--text-1)">New Community</span>';
  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.innerHTML = '<i class="bi bi-x-lg"></i>';
  closeBtn.style.cssText = 'background:none;border:none;color:var(--text-2);cursor:pointer;font-size:18px;';
  closeBtn.onclick = () => overlay.remove();
  hdr.appendChild(closeBtn);
  card.appendChild(hdr);

  const body = document.createElement('div');
  body.style.cssText = 'padding:16px 20px;display:flex;flex-direction:column;gap:12px;';

  const nameInp = document.createElement('input');
  nameInp.type = 'text';
  nameInp.placeholder = 'Community name';
  nameInp.maxLength = 100;
  nameInp.style.cssText = 'background:var(--bg-3);border:1px solid var(--bg-4);border-radius:8px;padding:9px 12px;color:var(--text-1);font-size:14px;outline:none;';

  const descInp = document.createElement('textarea');
  descInp.placeholder = 'Description (optional)';
  descInp.rows = 3;
  descInp.style.cssText = 'background:var(--bg-3);border:1px solid var(--bg-4);border-radius:8px;padding:9px 12px;color:var(--text-1);font-size:13px;outline:none;resize:none;';

  const errEl = document.createElement('div');
  errEl.style.cssText = 'font-size:12px;color:var(--danger);display:none;';

  const createBtn = document.createElement('button');
  createBtn.type = 'button';
  createBtn.style.cssText = 'background:#00a884;border:none;color:#111b21;border-radius:8px;padding:10px;font-size:14px;font-weight:600;cursor:pointer;';
  createBtn.textContent = 'Create Community';
  createBtn.onclick = async () => {
    const subject = nameInp.value.trim();
    if (!subject) { errEl.textContent = 'Name is required'; errEl.style.display = ''; return; }
    createBtn.disabled = true; createBtn.textContent = 'Creating...';
    errEl.style.display = 'none';
    try {
      const r = await apiFetch('/api/communities/create', {
        method: 'POST',
        body: JSON.stringify({ sessionId: state.activeSessionId, subject, description: descInp.value.trim() }),
      });
      const d = await r.json();
      if (d.success) {
        overlay.remove();
        showToast('Community created');
        _refreshCommunityList();
      } else {
        errEl.textContent = d.message || 'Failed to create community';
        errEl.style.display = '';
        createBtn.disabled = false; createBtn.textContent = 'Create Community';
      }
    } catch { errEl.textContent = 'Network error'; errEl.style.display = ''; createBtn.disabled = false; createBtn.textContent = 'Create Community'; }
  };

  body.appendChild(nameInp);
  body.appendChild(descInp);
  body.appendChild(errEl);
  body.appendChild(createBtn);
  card.appendChild(body);
  overlay.appendChild(card);
  document.body.appendChild(overlay);
  overlay.onclick = (e) => { if (e.target === overlay) overlay.remove(); };
  nameInp.focus();
}

function _openJoinCommunityDialog() {
  const overlay = document.createElement('div');
  overlay.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,0.7);z-index:9000;display:flex;align-items:center;justify-content:center;';
  const card = document.createElement('div');
  card.style.cssText = 'background:var(--bg-2);border-radius:12px;width:400px;max-width:96vw;overflow:hidden;';

  const hdr = document.createElement('div');
  hdr.style.cssText = 'padding:16px 20px;border-bottom:1px solid var(--bg-4);display:flex;align-items:center;justify-content:space-between;';
  hdr.innerHTML = '<span style="font-size:15px;font-weight:600;color:var(--text-1)">Join Community</span>';
  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.innerHTML = '<i class="bi bi-x-lg"></i>';
  closeBtn.style.cssText = 'background:none;border:none;color:var(--text-2);cursor:pointer;font-size:18px;';
  closeBtn.onclick = () => overlay.remove();
  hdr.appendChild(closeBtn);
  card.appendChild(hdr);

  const body = document.createElement('div');
  body.style.cssText = 'padding:16px 20px;display:flex;flex-direction:column;gap:12px;';

  const lbl = document.createElement('div');
  lbl.style.cssText = 'font-size:12px;color:var(--text-2);';
  lbl.textContent = 'Paste a WhatsApp community invite link';

  const inp = document.createElement('input');
  inp.type = 'text';
  inp.placeholder = 'https://chat.whatsapp.com/...';
  inp.style.cssText = 'background:var(--bg-3);border:1px solid var(--bg-4);border-radius:8px;padding:9px 12px;color:var(--text-1);font-size:14px;outline:none;';

  const errEl = document.createElement('div');
  errEl.style.cssText = 'font-size:12px;color:var(--danger);display:none;';

  const joinBtn = document.createElement('button');
  joinBtn.type = 'button';
  joinBtn.style.cssText = 'background:#00a884;border:none;color:#111b21;border-radius:8px;padding:10px;font-size:14px;font-weight:600;cursor:pointer;';
  joinBtn.textContent = 'Join';
  joinBtn.onclick = async () => {
    const code = inp.value.trim();
    if (!code) { errEl.textContent = 'Paste an invite link'; errEl.style.display = ''; return; }
    joinBtn.disabled = true; joinBtn.textContent = 'Joining...';
    errEl.style.display = 'none';
    try {
      const r = await apiFetch('/api/communities/join', {
        method: 'POST',
        body: JSON.stringify({ sessionId: state.activeSessionId, code }),
      });
      const d = await r.json();
      if (d.success) {
        overlay.remove();
        showToast('Joined community');
        _refreshCommunityList();
      } else {
        errEl.textContent = d.message || 'Failed to join';
        errEl.style.display = '';
        joinBtn.disabled = false; joinBtn.textContent = 'Join';
      }
    } catch { errEl.textContent = 'Network error'; errEl.style.display = ''; joinBtn.disabled = false; joinBtn.textContent = 'Join'; }
  };

  body.appendChild(lbl);
  body.appendChild(inp);
  body.appendChild(errEl);
  body.appendChild(joinBtn);
  card.appendChild(body);
  overlay.appendChild(card);
  document.body.appendChild(overlay);
  overlay.onclick = (e) => { if (e.target === overlay) overlay.remove(); };
  inp.focus();
}
