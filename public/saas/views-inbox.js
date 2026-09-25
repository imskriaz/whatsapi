/* ═══════════════════════════════════════════════════════════════════════════
   Views: Inbox — the unified team-support message surface.

   Every customer conversation, on every WhatsApp device/instance, in one
   place: conversation queue (filters + search + assignment), WhatsApp-style
   thread with full reply functions (text, templates), and the CRM contact
   panel mapped to the conversation. Customer-support focused: status
   workflow (open / pending / resolved), assignee, priority, notes, and
   delivery tracking on every reply.
   ═══════════════════════════════════════════════════════════════════════════ */

(function () {
  'use strict';
  const { el, svgIcon, I, api, toast } = window.SAAS;
  const F = () => window.SAASCharts.fmt;

  const FILTERS = [
    { id: 'all', label: 'All' },
    { id: 'unread', label: 'Unread' },
    { id: 'open', label: 'Open' },
    { id: 'pending', label: 'Pending' },
    { id: 'resolved', label: 'Resolved' },
    { id: 'mine', label: 'Mine' },
    { id: 'unassigned', label: 'Unassigned' },
  ];
  const STATUS_META = {
    open: { label: 'Open', cls: 'amber' },
    pending: { label: 'Pending', cls: 'blue' },
    resolved: { label: 'Resolved', cls: 'green' },
  };
  const AV_TONES = ['a', 'b', 'c', 'd', 'e', 'f'];

  const state = {
    filter: 'all',
    q: '',
    device: '',
    page: 1,
    pages: 1,
    items: [],
    counts: {},
    sessions: [],
    team: [],
    templates: [],
    selected: null,       // { session_id, chat_id }
    thread: null,         // last loaded thread payload
    lastMsgId: null,      // newest message id in the open thread
    loadingList: false,
    loadingThread: false,
    sending: false,
    crmOpen: false,
    pollTimer: null,
    qTimer: null,
  };

  const esc = window.SAAS.escapeHtml;

  function toneFor(seed) {
    let h = 0;
    const s = String(seed || '');
    for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
    return AV_TONES[h % AV_TONES.length];
  }

  function initialsOf(name) {
    const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
    if (!parts.length) return '?';
    return (parts[0].charAt(0) + (parts[1]?.charAt(0) || '')).toUpperCase();
  }

  function timeOf(ts) {
    if (!ts) return '';
    const d = new Date(Number(ts));
    return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }

  function dayOf(ts) {
    if (!ts) return '';
    const d = new Date(Number(ts));
    const today = new Date();
    const isToday = d.toDateString() === today.toDateString();
    if (isToday) return 'Today';
    const yest = new Date(today.getTime() - 86400000);
    if (d.toDateString() === yest.toDateString()) return 'Yesterday';
    return d.toLocaleDateString([], { day: 'numeric', month: 'short' });
  }

  function ackTicks(ack) {
    if (ack == null) return '';
    if (Number(ack) >= 4) return '<span class="ib-ticks is-read" title="Read">✓✓</span>';
    if (Number(ack) === 3) return '<span class="ib-ticks" title="Delivered">✓✓</span>';
    if (Number(ack) === 2) return '<span class="ib-ticks" title="Sent">✓</span>';
    return '<span class="ib-ticks is-pending" title="Pending">🕘</span>';
  }

  function mediaBadge(m) {
    if (!m) return '';
    const map = { image: '📷 Photo', video: '🎥 Video', audio: '🎧 Audio', sticker: '✨ Sticker', document: '📄 ' + (m.name || 'Document'), voice: '🎤 Voice note' };
    return map[m.kind] || `📄 ${m.kind}`;
  }

  /* ───────────────────────────── MASTER RENDER ───────────────────────── */

  async function renderInbox(root) {
    root.innerHTML = `
      <div class="inbox-root">
        <aside class="ib-list" id="ibList">
          <div class="ib-list-head">
            <div class="ib-title">
              <h2>Inbox</h2>
              <span class="ib-sub" id="ibSub">All customer messages, every device</span>
            </div>
            <button class="icon-btn" id="ibRefresh" title="Refresh">${svgIcon(I.refresh)}</button>
          </div>
          <div class="ib-filters" id="ibFilters"></div>
          <div class="ib-search-row">
            <div class="ib-search">
              ${svgIcon(I.search)}
              <input id="ibQ" placeholder="Search chats, people, messages…" autocomplete="off" />
            </div>
            <select id="ibDevice" class="ib-device" title="Filter by device"><option value="">All devices</option></select>
          </div>
          <div class="ib-rows" id="ibRows"></div>
        </aside>

        <section class="ib-thread" id="ibThread">
          <div class="ib-thread-empty" id="ibThreadEmpty">
            <div class="ib-empty-art">${svgIcon(I.inbox)}</div>
            <b>Your team inbox</b>
            <small>Pick a conversation to read, reply and track it — messages from every connected device land here together.</small>
          </div>
          <div class="ib-thread-live d-none" id="ibThreadLive"></div>
        </section>

        <aside class="ib-crm" id="ibCrm">
          <div class="ib-crm-empty">
            <div class="ib-crm-empty-ico">${svgIcon(I.contacts)}</div>
            <small>Contact details appear here</small>
          </div>
        </aside>
      </div>`;

    stopPolling();
    state.page = 1;
    state.selected = null;
    state.thread = null;
    state.lastMsgId = null;

    /* Filters */
    paintFilters();

    /* Search (debounced) + device filter */
    const q = root.querySelector('#ibQ');
    q.addEventListener('input', () => {
      clearTimeout(state.qTimer);
      state.qTimer = setTimeout(() => { state.q = q.value.trim(); state.page = 1; loadList(); }, 260);
    });
    const devSel = root.querySelector('#ibDevice');
    devSel.addEventListener('change', () => { state.device = devSel.value; state.page = 1; loadList(); });
    root.querySelector('#ibRefresh').addEventListener('click', () => { loadList({ fresh: true }); if (state.selected) openThread(state.selected.session_id, state.selected.chat_id, { silent: true }); });

    /* Team + templates for the composer */
    api('/api/hub/inbox/team').then((r) => { if (r.ok) state.team = r.data.items || []; }).catch(() => {});
    api('/api/hub/templates').then((r) => { if (r.ok) state.templates = (r.data.items || []).slice(0, 30); }).catch(() => {});

    await loadList();
    startPolling();
  }

  function paintFilters() {
    const box = document.getElementById('ibFilters');
    if (!box) return;
    const c = state.counts || {};
    box.innerHTML = FILTERS.map((f) => {
      const n = f.id === 'all' ? c.all : (c[f.id] ?? 0);
      return `<button type="button" class="ib-chip${state.filter === f.id ? ' is-on' : ''}" data-f="${f.id}">
        ${f.label}${n != null ? ` <b>${n}</b>` : ''}</button>`;
    }).join('');
    box.querySelectorAll('[data-f]').forEach((b) => b.addEventListener('click', () => {
      state.filter = b.dataset.f;
      state.page = 1;
      paintFilters();
      loadList();
    }));
  }

  /* ───────────────────────────── LIST ─────────────────────────────────── */

  async function loadList({ fresh = false, silent = false } = {}) {
    const rows = document.getElementById('ibRows');
    if (!rows) return;
    if (!silent && !rows.children.length) {
      rows.innerHTML = `<div class="ib-skeleton"></div><div class="ib-skeleton"></div><div class="ib-skeleton"></div><div class="ib-skeleton"></div>`;
    }
    state.loadingList = true;
    try {
      const params = new URLSearchParams({ filter: state.filter, page: String(state.page), per_page: '30' });
      if (state.q) params.set('q', state.q);
      if (state.device) params.set('session_id', state.device);
      const res = await api(`/api/hub/inbox/conversations?${params}`);
      if (!res.ok) { rows.innerHTML = `<div class="ib-row-empty">${svgIcon(I.warn)}<b>Could not load the inbox</b><small>${esc(res.error || '')}</small></div>`; return; }
      state.items = state.page > 1 && !fresh ? state.items.concat(res.data.items || []) : (res.data.items || []);
      state.counts = res.data.counts || {};
      state.pages = res.data.pages || 1;
      state.sessions = res.data.sessions || [];
      paintFilters();
      paintDeviceSelect();
      paintRows();
      const sub = document.getElementById('ibSub');
      if (sub) sub.textContent = `${F().int(state.counts.all || 0)} conversations · ${state.sessions.length} device${state.sessions.length === 1 ? '' : 's'}`;
    } finally {
      state.loadingList = false;
    }
  }

  function paintDeviceSelect() {
    const sel = document.getElementById('ibDevice');
    if (!sel) return;
    const cur = state.device;
    const options = ['<option value="">All devices</option>']
      .concat(state.sessions.map((s) => `<option value="${esc(s.id)}" ${cur === s.id ? 'selected' : ''}>${esc(s.label)}${s.connected ? ' ●' : ' ○'}</option>`));
    const next = options.join('');
    if (sel.dataset.painted !== next) {
      sel.innerHTML = next;
      sel.dataset.painted = next;
      sel.value = cur;
    }
  }

  function paintRows() {
    const rows = document.getElementById('ibRows');
    if (!rows) return;
    rows.innerHTML = '';
    const threadEmpty = document.getElementById('ibThreadEmpty');
    if (!state.items.length) {
      rows.innerHTML = `<div class="ib-row-empty">${svgIcon(I.inbox)}
        <b>${state.q || state.filter !== 'all' ? 'Nothing matches' : 'No conversations yet'}</b>
        <small>${state.q || state.filter !== 'all' ? 'Try another filter or search term.' : 'Connect a WhatsApp device — its chats appear here automatically.'}</small></div>`;
      if (threadEmpty && !state.q && state.filter === 'all' && !state.selected) {
        threadEmpty.innerHTML = `<div class="ib-empty-art">${svgIcon(I.inbox)}</div>
          <b>Your team inbox</b>
          <small>Connect a WhatsApp device and every chat lands here — ready for your team to reply, assign and track together.</small>`;
      }
      return;
    }
    if (threadEmpty && !state.selected) {
      threadEmpty.innerHTML = `<div class="ib-empty-art">${svgIcon(I.inbox)}</div>
        <b>Your team inbox</b>
        <small>Pick a conversation to read, reply and track it — messages from every connected device land here together.</small>`;
    }
    state.items.forEach((it) => {
      const selected = state.selected && state.selected.session_id === it.session_id && state.selected.chat_id === it.chat_id;
      const st = STATUS_META[it.status] || STATUS_META.open;
      const row = el('button', 'ib-row' + (selected ? ' is-sel' : '') + (it.unread_count ? ' has-unread' : ''));
      row.type = 'button';
      row.dataset.session = it.session_id;
      row.dataset.chat = it.chat_id;
      row.innerHTML = `
        <span class="ib-av t-${toneFor(it.chat_id)}">${esc(initialsOf(it.display_name))}</span>
        <span class="ib-row-main">
          <span class="ib-row-top">
            <b class="ib-name">${esc(it.display_name)}</b>
            <span class="ib-time">${it.last_ts ? F().ago(it.last_ts) : ''}</span>
          </span>
          <span class="ib-row-mid">
            <span class="ib-preview">${it.last_message ? `${it.last_message.from_me ? '<i class="ib-you">You:</i> ' : ''}${esc(String(it.last_message.preview).slice(0, 60))}` : '<span class="ib-nomsg">No messages yet</span>'}</span>
            ${it.unread_count ? `<span class="ib-unread">${it.unread_count > 9 ? '9+' : it.unread_count}</span>` : ''}
          </span>
          <span class="ib-row-foot">
            <span class="ib-kind">${it.chat_kind === 'group' ? '👥' : ''}${it.chat_kind_label}</span>
            ${it.assignee ? `<span class="ib-ass" title="Assigned to ${esc(it.assignee)}">@${esc(it.assignee)}</span>` : ''}
            <span class="ib-st st-${it.status}" title="Status: ${st.label}">${st.label}</span>
            <span class="ib-dev" title="Device: ${esc(it.session_label)}${it.session_connected ? ' (connected)' : ' (offline)'}">${esc(String(it.session_label).slice(0, 14))}${it.session_connected ? ' ●' : ' ○'}</span>
          </span>
        </span>`;
      row.addEventListener('click', () => openThread(it.session_id, it.chat_id));
      rows.appendChild(row);
    });
    if (state.page < state.pages) {
      const more = el('button', 'ib-more', `Load more conversations (${state.items.length}/${F().int(state.counts[state.filter] ?? state.counts.all ?? state.items.length)})`);
      more.type = 'button';
      more.addEventListener('click', () => { state.page += 1; loadList(); });
      rows.appendChild(more);
    }
  }

  /* ───────────────────────────── THREAD ───────────────────────────────── */

  async function openThread(sessionId, chatId, { silent = false } = {}) {
    state.selected = { session_id: sessionId, chat_id: chatId };
    paintRows();
    const live = document.getElementById('ibThreadLive');
    const empty = document.getElementById('ibThreadEmpty');
    if (!live || !empty) return;
    if (!silent) {
      empty.classList.add('d-none');
      live.classList.remove('d-none');
      live.innerHTML = `<div class="ib-loading">${svgIcon(I.refresh)}<span>Loading conversation…</span></div>`;
    }
    state.loadingThread = true;
    try {
      const res = await api(`/api/hub/inbox/thread?session_id=${encodeURIComponent(sessionId)}&chat_id=${encodeURIComponent(chatId)}&limit=40`);
      if (!res.ok) {
        live.innerHTML = `<div class="ib-thread-err">${svgIcon(I.warn)}<b>Could not open this conversation</b><small>${esc(res.error || '')}</small></div>`;
        return;
      }
      state.thread = res.data;
      state.lastMsgId = res.data.messages.length ? res.data.messages[res.data.messages.length - 1].id : null;
      /* mark as read (workflow bookkeeping only — WhatsApp unread is the app's) */
      api('/api/hub/inbox/conversation', { method: 'PATCH', body: { session_id: sessionId, chat_id: chatId, mark_read: true } }).catch(() => {});
      paintThread();
      paintCrm();
    } finally {
      state.loadingThread = false;
    }
  }

  function paintThread() {
    const live = document.getElementById('ibThreadLive');
    if (!live || !state.thread) return;
    const t = state.thread;
    const chat = t.chat;

    live.innerHTML = `
      <header class="ib-thread-head">
        <button class="icon-btn ib-back" id="ibBack" title="Back to conversations">${svgIcon('M14.7 6.3 12 9l-2.7-2.7-1.4 1.4L12 11.8l4.1-4.1-1.4-1.4Zm0 11.4-1.4 1.4-4.1-4.1 1.4-1.4L12 15.6l2.7 2.1Z')}</button>
        <span class="ib-av t-${toneFor(chat.chat_id)} ib-head-av">${esc(initialsOf(chat.display_name))}</span>
        <div class="ib-thread-id">
          <b class="ib-thread-name">${esc(chat.display_name)}</b>
          <small>
            ${chat.phone ? `<span class="mono">${esc(chat.phone)}</span> · ` : ''}
            ${chat.chat_kind === 'group' && chat.participant_count ? `${chat.participant_count} members · ` : ''}
            ${esc(t.session.label)}${t.session.connected ? ' <span class="ib-live-dot"></span>' : ' ○'}
          </small>
        </div>
        <div class="ib-thread-tools">
          <label class="ib-tool" title="Support status">
            <select id="ibStatus">
              ${['open', 'pending', 'resolved'].map((s) => `<option value="${s}" ${(t.state.status || 'open') === s ? 'selected' : ''}>${STATUS_META[s].label}</option>`).join('')}
            </select>
          </label>
          <label class="ib-tool" title="Assign to a teammate">
            <select id="ibAssignee">
              <option value="">Unassigned</option>
              ${state.team.map((m) => `<option value="${esc(m.username)}" ${t.state.assignee === m.username ? 'selected' : ''}>${esc(m.name || m.username)}</option>`).join('')}
            </select>
          </label>
          <button class="icon-btn" id="ibStar" title="${t.state.starred ? 'Starred' : 'Star this conversation'}">${svgIcon(t.state.starred ? 'M12 2l2.9 6.3 6.9.8-5.1 4.7 1.4 6.8L12 17l-6.1 3.6 1.4-6.8L2.2 9.1l6.9-.8L12 2Z' : 'M12 2l2.9 6.3 6.9.8-5.1 4.7 1.4 6.8L12 17l-6.1 3.6 1.4-6.8L2.2 9.1l6.9-.8L12 2Z', '0 0 24 24')}</button>
          <button class="icon-btn ib-crm-toggle" id="ibCrmToggle" title="Contact details">${svgIcon(I.contacts)}</button>
        </div>
      </header>
      <div class="ib-msgs" id="ibMsgs"></div>
      <footer class="ib-composer">
        <div class="ib-composer-tools">
          <select id="ibTemplate" class="ib-tpl-select" title="Insert a template">
            <option value="">Template…</option>
            ${state.templates.map((tp) => `<option value="${tp.id}">${esc(tp.name)}</option>`).join('')}
          </select>
          <span class="ib-composer-hint">Enter to send · Shift+Enter for a new line</span>
        </div>
        <div class="ib-composer-row">
          <textarea id="ibInput" rows="1" placeholder="Write a reply…"></textarea>
          <button class="btn btn-primary ib-send" id="ibSend" title="Send (Enter)">${svgIcon(I.send)}<span>Send</span></button>
        </div>
        <div class="ib-composer-offline d-none" id="ibOffline">${svgIcon(I.warn)} This device is offline — replies will fail until it reconnects.</div>
      </footer>`;

    paintMessages();

    /* offline warning */
    const off = live.querySelector('#ibOffline');
    if (off) off.classList.toggle('d-none', !!t.session.connected);

    /* controls */
    live.querySelector('#ibBack').addEventListener('click', () => {
      state.selected = null;
      state.thread = null;
      document.querySelector('.inbox-root')?.classList.remove('thread-open', 'crm-open');
      state.crmOpen = false;
      document.getElementById('ibThreadLive')?.classList.add('d-none');
      document.getElementById('ibThreadEmpty')?.classList.remove('d-none');
      paintRows();
    });
    live.querySelector('#ibStatus').addEventListener('change', (ev) => patchConversation({ status: ev.target.value }));
    live.querySelector('#ibAssignee').addEventListener('change', (ev) => patchConversation({ assignee: ev.target.value || null }));
    live.querySelector('#ibStar').addEventListener('click', () => {
      const next = !t.state.starred;
      t.state.starred = next;
      paintThreadKeepScroll();
      patchConversation({ starred: next ? 1 : 0 });
    });
    live.querySelector('#ibCrmToggle').addEventListener('click', () => {
      state.crmOpen = !state.crmOpen;
      document.querySelector('.inbox-root')?.classList.toggle('crm-open', state.crmOpen);
    });

    /* composer */
    const input = live.querySelector('#ibInput');
    const send = () => sendReply();
    input.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter' && !ev.shiftKey) { ev.preventDefault(); send(); }
    });
    input.addEventListener('input', () => {
      input.style.height = 'auto';
      input.style.height = Math.min(input.scrollHeight, 140) + 'px';
    });
    live.querySelector('#ibSend').addEventListener('click', send);
    live.querySelector('#ibTemplate').addEventListener('change', (ev) => {
      const id = ev.target.value;
      if (!id) return;
      const tp = state.templates.find((x) => String(x.id) === String(id));
      ev.target.value = '';
      if (!tp) return;
      let body = String(tp.body || '');
      if (t.crm?.name) body = body.replace(/\{\{\s*name\s*\}\}/g, t.crm.name.split(' ')[0]);
      input.value = input.value ? input.value + '\n' + body : body;
      input.focus();
      input.dispatchEvent(new Event('input'));
    });

    document.querySelector('.inbox-root')?.classList.toggle('thread-open', true);
    if (window.innerWidth <= 900) live.querySelector('.ib-msgs')?.focus?.();
  }

  function paintThreadKeepScroll() {
    const msgs = document.getElementById('ibMsgs');
    const atBottom = msgs ? (msgs.scrollHeight - msgs.scrollTop - msgs.clientHeight < 60) : true;
    paintThread();
    const again = document.getElementById('ibMsgs');
    if (again && atBottom) again.scrollTop = again.scrollHeight;
  }

  function paintMessages() {
    const box = document.getElementById('ibMsgs');
    if (!box || !state.thread) return;
    const t = state.thread;
    box.innerHTML = '';
    if (!t.messages.length) {
      box.innerHTML = `<div class="ib-msg-empty">${svgIcon(I.message)}<b>No messages in this chat yet</b><small>When a message lands on ${esc(t.session.label)}, it shows up here instantly.</small></div>`;
      return;
    }
    let lastDay = '';
    t.messages.forEach((m) => {
      const day = dayOf(m.timestamp);
      if (day !== lastDay) {
        box.appendChild(el('div', 'ib-day-sep', `<span>${day}</span>`));
        lastDay = day;
      }
      const bubble = el('div', 'ib-msg ' + (m.from_me ? 'from-us' : 'from-them'));
      bubble.innerHTML = `
        <div class="ib-bubble">
          ${(!m.from_me && t.chat.chat_kind === 'group' && m.sender?.name) ? `<div class="ib-sender">${esc(m.sender.name)}</div>` : ''}
          ${m.is_edited ? '<div class="ib-edited-tag">edited</div>' : ''}
          ${m.text ? `<div class="ib-text">${esc(m.text).replace(/\n/g, '<br>')}</div>` : (m.media ? `<div class="ib-media">${mediaBadge(m.media)}</div>` : `<div class="ib-text ib-type-only">[${esc(m.type)}]</div>`)}
          <div class="ib-meta">${timeOf(m.timestamp)} ${m.from_me ? ackTicks(m.ack) : ''}</div>
        </div>`;
      box.appendChild(bubble);
    });
    /* older history control */
    if (t.has_more) {
      const older = el('button', 'ib-load-older', 'Load earlier messages');
      older.type = 'button';
      older.addEventListener('click', async () => {
        const first = t.messages[0];
        if (!first) return;
        const res = await api(`/api/hub/inbox/thread?session_id=${encodeURIComponent(t.session.id)}&chat_id=${encodeURIComponent(t.chat.chat_id)}&limit=40&before_ts=${first.timestamp}`);
        if (!res.ok) return toast(res.error || 'Could not load history', 'err');
        const prevHeight = box.scrollHeight;
        t.messages = res.data.messages.concat(t.messages);
        t.has_more = res.data.has_more;
        paintMessages();
        const nb = document.getElementById('ibMsgs');
        if (nb) nb.scrollTop = nb.scrollHeight - prevHeight;
      });
      box.insertBefore(older, box.firstChild);
    }
    box.scrollTop = box.scrollHeight;
  }

  /* ───────────────────────────── REPLY ───────────────────────────────── */

  async function sendReply() {
    const input = document.getElementById('ibInput');
    if (!input || !state.thread || !state.selected) return;
    const body = input.value.trim();
    if (!body || state.sending) return;
    const t = state.thread;
    state.sending = true;
    const btn = document.getElementById('ibSend');
    if (btn) { btn.disabled = true; btn.classList.add('is-busy'); }
    try {
      const res = await api('/api/hub/inbox/reply', {
        method: 'POST',
        body: {
          session_id: state.selected.session_id,
          chat_id: state.selected.chat_id,
          body,
          phone: t.chat.phone || undefined,
          contact_name: t.chat.display_name,
        },
      });
      if (res.ok) {
        input.value = '';
        input.style.height = 'auto';
        toast('Reply sent');
        /* the device obviously just worked — drop any stale offline banner */
        t.session.connected = true;
        document.getElementById('ibOffline')?.classList.add('d-none');
        /* optimistic append + list refresh */
        t.messages.push({
          id: res.data.message_id || ('local-' + Date.now()),
          from_me: true, ack: 2, type: 'text', text: body, media: null,
          sender: null, timestamp: Date.now(), is_edited: false,
        });
        state.lastMsgId = t.messages[t.messages.length - 1].id;
        paintMessages();
        loadList({ silent: true });
      } else {
        toast(res.error || 'Reply failed', 'err', 6000);
      }
    } finally {
      state.sending = false;
      const b = document.getElementById('ibSend');
      if (b) { b.disabled = false; b.classList.remove('is-busy'); }
      input?.focus();
    }
  }

  /* ───────────────────────── conversation state ───────────────────────── */

  async function patchConversation(patch) {
    if (!state.selected || !state.thread) return;
    const t = state.thread;
    const payload = {
      session_id: state.selected.session_id,
      chat_id: state.selected.chat_id,
      contact_name: t.chat.display_name,
      ...patch,
    };
    const res = await api('/api/hub/inbox/conversation', { method: 'PATCH', body: payload });
    if (res.ok) {
      Object.assign(t.state, {
        status: res.data.status, assignee: res.data.assignee,
        priority: res.data.priority, starred: !!res.data.starred, notes: res.data.notes,
      });
      if (patch.status) toast(`Marked ${STATUS_META[patch.status]?.label || patch.status}`);
      if (patch.assignee !== undefined) toast(patch.assignee ? `Assigned to ${patch.assignee}` : 'Unassigned');
      paintCrm();
      loadList({ silent: true });
    } else {
      toast(res.error || 'Update failed', 'err');
    }
  }

  /* ───────────────────────────── CRM PANEL ────────────────────────────── */

  function paintCrm() {
    const pane = document.getElementById('ibCrm');
    if (!pane || !state.thread) return;
    const t = state.thread;
    const crm = t.crm;
    const st = t.state;

    pane.innerHTML = `
      <div class="ib-crm-head">
        <span class="ib-av t-${toneFor(t.chat.chat_id)}">${esc(initialsOf(t.chat.display_name))}</span>
        <div class="min-width-0">
          <b class="ib-crm-name">${esc(crm?.name || t.chat.display_name)}</b>
          <small>${esc(t.chat.phone || t.chat.chat_kind_label)}${crm?.company ? ' · ' + esc(crm.company) : ''}</small>
        </div>
        <button class="icon-btn ib-crm-close" id="ibCrmClose" title="Close details">${svgIcon('M6 5 5 6l6 6-6 6 1 1 6-6 6 6 1-1-6-6 6-6-1-1-6 6Z', '0 0 24 24')}</button>
      </div>

      ${crm ? `
      <div class="ib-crm-section">
        <div class="ib-crm-label">CRM contact <a class="card-more" href="#/contacts" data-open-contact="${crm.id}">Open →</a></div>
        <div class="ib-crm-tags">
          ${window.SAAS.lifecycleChip(crm.lifecycle)}
          ${(crm.tags || []).slice(0, 6).map((tag) => `<span class="chip">${esc(tag)}</span>`).join('') || ''}
        </div>
        <dl class="ib-kv">
          ${crm.email ? `<div><dt>Email</dt><dd>${esc(crm.email)}</dd></div>` : ''}
          ${crm.company ? `<div><dt>Company</dt><dd>${esc(crm.company)}${crm.org_title ? ` · ${esc(crm.org_title)}` : ''}</dd></div>` : ''}
          ${crm.owner ? `<div><dt>Owner</dt><dd>${esc(crm.owner)}</dd></div>` : ''}
          ${crm.birthday ? `<div><dt>Birthday</dt><dd>${esc(crm.birthday)}</dd></div>` : ''}
          ${crm.address_city ? `<div><dt>Location</dt><dd>${esc([crm.address_city, crm.address_country].filter(Boolean).join(', '))}</dd></div>` : ''}
          ${crm.last_seen_at ? `<div><dt>Last seen</dt><dd>${F().ago(crm.last_seen_at)}</dd></div>` : ''}
          <div><dt>Added</dt><dd>${crm.created_at ? F().ago(crm.created_at) : '—'}</dd></div>
        </dl>
      </div>` : `
      <div class="ib-crm-section">
        <div class="ib-crm-label">CRM contact</div>
        <div class="ib-crm-nocrm">${svgIcon(I.contacts)}
          <b>Not in your contacts yet</b>
          <small>${t.chat.phone ? 'Save them to track lifecycle, tags and notes against this chat.' : 'Group chats are not CRM contacts — members are.'}</small>
          ${t.chat.phone ? `<button class="btn btn-sm btn-primary" id="ibCrmAdd">${svgIcon(I.plus)} Save contact</button>` : ''}
        </div>
      </div>`}

      <div class="ib-crm-section">
        <div class="ib-crm-label">Conversation</div>
        <dl class="ib-kv">
          <div><dt>Status</dt><dd>${STATUS_META[st.status]?.label || esc(st.status)}</dd></div>
          <div><dt>Assignee</dt><dd>${st.assignee ? '@' + esc(st.assignee) : 'Unassigned'}</dd></div>
          <div><dt>Priority</dt><dd>${st.priority ? esc(st.priority) : 'normal'}</dd></div>
          <div><dt>Device</dt><dd>${esc(t.session.label)} ${t.session.connected ? '●' : '○'}</dd></div>
          <div><dt>Unread</dt><dd>${t.chat.unread_count || 0}</dd></div>
        </dl>
      </div>

      <div class="ib-crm-section ib-crm-notes">
        <div class="ib-crm-label">Internal notes <small>(only your team sees these)</small></div>
        <textarea id="ibNotes" placeholder="Context, commitments, follow-ups…">${esc(st.notes || '')}</textarea>
        <button class="btn btn-sm" id="ibNotesSave">Save notes</button>
      </div>`;

    pane.querySelector('#ibCrmClose')?.addEventListener('click', () => {
      state.crmOpen = false;
      document.querySelector('.inbox-root')?.classList.remove('crm-open');
    });
    pane.querySelector('[data-open-contact]')?.addEventListener('click', (ev) => {
      const id = Number(ev.currentTarget.dataset.openContact);
      window.SAAS.navigate('contacts').then(() => {
        window.SAAS.openContactModal?.({ id });
      });
    });
    pane.querySelector('#ibCrmAdd')?.addEventListener('click', async () => {
      const res = await api('/api/hub/contacts', {
        method: 'POST',
        body: { phone: t.chat.phone, name: t.chat.display_name, lifecycle: 'lead' },
      });
      if (res.ok) {
        toast('Contact saved');
        openThread(t.session.id, t.chat.chat_id, { silent: true });
      } else toast(res.error || 'Could not save', 'err');
    });
    pane.querySelector('#ibNotesSave')?.addEventListener('click', () => {
      const val = pane.querySelector('#ibNotes').value;
      patchConversation({ notes: val });
    });
  }

  /* ───────────────────────────── polling ──────────────────────────────── */

  function startPolling() {
    stopPolling();
    state.pollTimer = setInterval(async () => {
      if (window.SAAS.state.currentView !== 'inbox') return stopPolling();
      loadList({ silent: true });
      if (state.selected && state.thread && !state.loadingThread) {
        /* light check: did the thread get a new message? */
        try {
          const res = await api(`/api/hub/inbox/thread?session_id=${encodeURIComponent(state.selected.session_id)}&chat_id=${encodeURIComponent(state.selected.chat_id)}&limit=5`);
          if (!res.ok) return;
          const newest = res.data.messages.length ? res.data.messages[res.data.messages.length - 1].id : null;
          if (newest !== state.lastMsgId) {
            state.lastMsgId = newest;
            const wasAtBottom = (() => { const m = document.getElementById('ibMsgs'); return m ? (m.scrollHeight - m.scrollTop - m.clientHeight < 80) : true; })();
            await openThread(state.selected.session_id, state.selected.chat_id, { silent: true });
            if (!wasAtBottom) toast('New message in this chat', 'info', 2600);
          }
        } catch {}
      }
    }, 20000);
  }
  function stopPolling() { if (state.pollTimer) clearInterval(state.pollTimer); state.pollTimer = null; }

  window.SAAS.registerView('inbox', {
    label: 'Inbox',
    render: renderInbox,
    refresh: () => renderInbox(document.getElementById('content')),
  });
})();
