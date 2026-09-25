/* ═══════════════════════════════════════════════════════════════════════════
   WhatsApi Workspace — core shell engine.
   Auth gate → role-aware navigation → layered UI (modal/popover/toast)
   → command palette → notifications → theme/density.
   Views register themselves into window.SAAS.views (see views-*.js).
   ═══════════════════════════════════════════════════════════════════════════ */

(function () {
  'use strict';

  const RANK = { user: 1, moderator: 2, admin: 3, super_admin: 4 };

  /* ── Workspace mode ──────────────────────────────────────────────────
     One shell, two workspaces that share the whole design system:
       'app'    → /app    the console every role signs into (messaging work)
       'admin'  → /admin   the operator panel (team, platform, developers)
     The page sets window.SAAS_MODE before this script loads (see
     dashboard/saas.html + dashboard/admin.html). */
  const MODE = window.SAAS_MODE === 'admin' ? 'admin' : 'app';
  const IS_ADMIN_MODE = MODE === 'admin';
  const DEFAULT_VIEW = IS_ADMIN_MODE ? 'admin-overview' : 'overview';
  document.documentElement.dataset.mode = MODE;
  const store = {
    get(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
    del(k) { try { localStorage.removeItem(k); } catch {} },
  };

  const state = {
    user: null,          // persisted user (has loginToken)
    bootstrap: null,     // /api/hub/bootstrap payload
    viewAs: null,        // admin "view workspace as" role
    currentView: null,
    paletteCommands: [],
    notifSeen: 0,
    pairingSessionId: null, // set while the pairing modal is open
    inboxPollTimer: null,
    heartbeatTimer: null,
  };

  /* ── User preferences (live-applied, persisted) ─────────────────── */
  const PREF_DEFAULTS = {
    theme: null,            // 'dark' | 'light' | 'system' (null → migrate from saas_theme)
    accent: 'green',        // green | teal | blue | violet | amber | rose
    density: 'comfortable', // comfortable | compact
    fontSize: 'md',         // sm | md | lg
  };
  const PREFS = Object.assign({}, PREF_DEFAULTS, store.get('saas_prefs', {}));
  if (!PREFS.theme) PREFS.theme = store.get('saas_theme', 'dark');

  function applyPrefs() {
    const html = document.documentElement;
    const theme = PREFS.theme === 'system'
      ? (window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark')
      : PREFS.theme;
    html.dataset.theme = theme;
    html.dataset.accent = PREFS.accent;
    html.dataset.density = PREFS.density;
    html.dataset.fontsize = PREFS.fontSize;
    if (SAAS.state.user && PREFS.theme !== store.get('saas_theme', null)) store.set('saas_theme', theme);
  }
  function setPref(key, value) {
    PREFS[key] = value;
    store.set('saas_prefs', PREFS);
    applyPrefs();
  }
  function resetPrefs() {
    Object.assign(PREFS, PREF_DEFAULTS, { theme: 'dark' });
    store.del('saas_prefs');
    applyPrefs();
  }

  /* ── tiny DOM helpers ──────────────────────────────────────────────── */
  function el(tag, cls, html) {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (html !== undefined) node.innerHTML = html;
    return node;
  }
  function svgIcon(path, viewBox) {
    /* width/height attrs are the safety default — CSS rules override them
       everywhere, but an unsized svg otherwise stretches to 300×300+ and
       blows up its container (seen: 617px offline-warning icon). */
    return `<svg viewBox="${viewBox || '0 0 24 24'}" width="14" height="14" aria-hidden="true"><path d="${path}"/></svg>`;
  }
  function escapeHtml(value) {
    return String(value ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  }
  const I = {
    overview: 'M3 12l9-8 9 8v8a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1v-8Z',
    inbox: 'M4 4h16v12H8l-4 4V4Zm3 4h10v2H7V8Zm0 4h7v2H7v-2Z',
    message: 'M3 4h18v12H7l-4 4V4Zm3 3h12v2H6V7Zm0 4h9v2H6v-2Z',
    contacts: 'M12 4a4 4 0 1 1 0 8 4 4 0 0 1 0-8Zm-7 16c0-3.3 3.1-6 7-6s7 2.7 7 6H5Z',
    whatsapp: 'M12 3.1a8.7 8.7 0 0 0-7.4 13.3L3.4 21l4.8-1.1A8.7 8.7 0 1 0 12 3.1Zm-4 8.5c0-2.5 1.9-4.6 4.3-4.6 2.2 0 4 1.7 4 3.9 0 2.7-2.4 4.8-5.1 4.8H8v-4.1Z',
    deal: 'M4 8h16v3H4V8Zm2-4h5v3H6V4Zm0 11h12a2 2 0 0 1 2 2v3H4v-3a2 2 0 0 1 2-2Zm10-11h3v3h-3V4Z',
    campaign: 'M3 5h18v2H3V5Zm0 6h18v2H3v-2Zm0 6h12v2H3v-2Zm14.6 1.4 4.2 4.2 1.4-1.4-4.2-4.2 4.2-4.2-1.4-1.4-5.6 5.6 1.4 1.4Z',
    support: 'M12 2a8 8 0 0 1 8 8v3.6l1.6 2.8a1 1 0 0 1-.9 1.6H15a3 3 0 0 1-6 0H3.3a1 1 0 0 1-.9-1.6L4 13.6V10a8 8 0 0 1 8-8Zm-1.5 16a1.5 1.5 0 0 0 3 0h-3Z',
    auto: 'M6 3v3H3V3h3Zm4 0v3h3V3h-3ZM6 8v3H3V8h3Zm10 0v3h3V8h3Zm-6 0v3h3V8h-3Zm4 5.5V16h3v3h3v3h-3v-3h-3v-3h-3v-3h3v-2.5h-3Z',
    tpl: 'M5 3h14v18l-7-4-7 4V3Zm3 4h8v2H8V7Z',
    chart: 'M4 20h16v2H2V2h2v18Zm3-3V9h3v8H7Zm5 0V5h3v12h-3Zm5 0v-6h3v6h-3Z',
    team: 'M8 4a3 3 0 1 1 0 6 3 3 0 0 1 0-6Zm8 2a2.5 2.5 0 1 1 0 5 2.5 2.5 0 0 1 0-5Zm-8 6c3 0 6 1.7 6 4v3H2v-3c0-2.3 3-4 6-4Zm8 1c2.4 0 4 1.5 4 3v3h-4v-3c0-1-.3-2-.9-2.8L16 13Z',
    billing: 'M2 6h20v12H2V6Zm10 2a4 4 0 1 0 0 8 4 4 0 0 0 0-8Zm-6 2v2H3v-2h3Zm15 0v2h-3v-2h3Z',
    settings: 'M12 8a4 4 0 1 1 0 8 4 4 0 0 1 0-8Zm8 4-2 .9.6 2-1.5 1.4-2-.6-.9 2H13l-.9-2-2 .6L8.6 16.9l.6-2L7 14v-2l2-.9-.6-2L10 7.7l2 .6.9-2h2.2l.9 2 2-.6 1.5 1.4-.6 2 2 .9v1Z',
    search: 'M10 3a7 7 0 1 0 4.24 12.56l4.1 4.1 1.42-1.42-4.1-4.1A7 7 0 0 0 10 3Zm0 2a5 5 0 1 1 0 10 5 5 0 0 1 0-10Z',
    plus: 'M11 4h2v7h7v2h-7v7h-2v-7H4v-2h7V4Z',
    check: 'M9.5 17.6 4 12.1l1.4-1.4 4.1 4.1 8.1-8.1L19 8.1l-9.5 9.5Z',
    x: 'M6.2 5 5 6.2 10.8 12 5 17.8 6.2 19 12 13.2 17.8 19 19 17.8 13.2 12 19 6.2 17.8 5 12 10.8 6.2 5Z',
    arrowRight: 'M13 5l7 7-7 7-1.4-1.4 4.6-4.6H4v-2h12.2l-4.6-4.6L13 5Z',
    send: 'M3 20.5V3.5L21 12 3 20.5Zm2-3.1 12.6-5.4L5 6.6v3.7l8 1.7-8 1.7v3.7Z',
    clock: 'M12 3a9 9 0 1 1 0 18 9 9 0 0 1 0-18Zm1 4h-2v6l5 3 1-1.7-4-2.3V7Z',
    bolt: 'M13 2 4 14h6l-1 8 9-12h-6l1-8Z',
    warn: 'M12 2 1 21h22L12 2Zm1 14h-2v2h2v-2Zm0-7h-2v5h2V9Z',
    link: 'M10.6 13.4a1 1 0 0 1 0-1.4l2.8-2.8a3 3 0 1 1 4.2 4.2l-1.4 1.4-1.4-1.4 1.4-1.4a1 1 0 1 0-1.4-1.4l-2.8 2.8a1 1 0 0 1-1.4 0Zm2.8-2.8a1 1 0 0 1 0 1.4l-2.8 2.8a3 3 0 1 1-4.2-4.2l1.4-1.4 1.4 1.4-1.4 1.4a1 1 0 1 0 1.4 1.4l2.8-2.8a1 1 0 0 1 1.4 0Z',
    download: 'M11 3h2v9.2l3.6-3.6L18 10l-6 6-6-6 1.4-1.4L11 12.2V3ZM5 19h14v2H5v-2Z',
    copy: 'M8 3h11v14h-2V5H8V3ZM5 7h11v14H5V7Z',
    refresh: 'M12 4a8 8 0 0 1 7.4 5H17l3.5 4L23 9h-2.5A10 10 0 0 0 2.6 7.6l1.9.6A8 8 0 0 1 12 4Zm0 16a8 8 0 0 1-7.4-5H7L3.5 11 1 15h2.5a10 10 0 0 0 17.9 1.4l-1.9-.6A8 8 0 0 1 12 20Z',
    logout: 'M9 3h9a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1H9v-2h8V5H9V3Zm-4.6 4.6L7.8 9H11v2H7.8l1.6 1.4L7.4 14 4 11a2 2 0 0 1 0-2.8l2.4-1.6Z',
    eye: 'M12 5c5 0 9.3 3 11 7-1.7 4-6 7-11 7S2.7 16 1 12c1.7-4 6-7 11-7Zm0 3a4 4 0 1 0 0 8 4 4 0 0 0 0-8Z',
    globe: 'M12 2a10 10 0 1 1 0 20 10 10 0 0 1 0-20Zm0 2a8 8 0 0 0-2.8.5l.8 1.5-1 3 2.5 1.5V13l2 2 3 .5.7-2-1-2 1.8-2.6A8 8 0 0 0 12 4Zm-6.7 5.2.7 2.3 2.5.7.8 2.2-1 2A8 8 0 0 1 4 12c0-1 .5-2 1.3-2.8Z',
    phone: 'M7 2h10a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2Zm2.5 2a.5.5 0 0 0 0 1h5a.5.5 0 0 0 0-1h-5ZM12 19.2a.9.9 0 1 0 0 1.8.9.9 0 0 0 0-1.8Z',
    layers: 'M12 2 1 7.5 12 13l11-5.5L12 2Zm0 11.1-7.2-3.6L1 10.9l11 5.5 11-5.5-3.8-1.4L12 13.1Zm0 4.5-7.2-3.6L1 15.4l11 5.5 11-5.5-3.8-1.4L12 17.6Z',
    shield: 'M12 2l8 3v6c0 5-3.4 9.4-8 11-4.6-1.6-8-6-8-11V5l8-3Zm-1 13.4l6-6L15.6 8 11 12.6 8.4 10 7 11.4l4 4Z',
    database: 'M12 2c4.4 0 8 1.6 8 3.5S16.4 9 12 9 4 7.4 4 5.5 7.6 2 12 2Zm8 6.6v3.9c0 1.9-3.6 3.5-8 3.5s-8-1.6-8-3.5V8.6C5.7 10 8.6 10.8 12 10.8s6.3-.8 8-2.2Zm0 7v3.9c0 1.9-3.6 3.5-8 3.5s-8-1.6-8-3.5v-3.9c1.7 1.4 4.6 2.2 8 2.2s6.3-.8 8-2.2Z',
    briefcase: 'M9 3h6a1 1 0 0 1 1 1v3h4a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V8a1 1 0 0 1 1-1h4V4a1 1 0 0 1 1-1Zm1 2v2h4V5h-4ZM5 12v3h6v-3H5Zm8 0v3h6v-3h-6Z',
    location: 'M12 2a7 7 0 0 1 7 7c0 5-7 13-7 13S5 14 5 9a7 7 0 0 1 7-7Zm0 4.5A2.5 2.5 0 1 0 12 11.5 2.5 2.5 0 0 0 12 6.5Z',
    calendar: 'M7 2v2H4a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h16a1 1 0 0 0 1-1V5a1 1 0 0 0-1-1h-3V2h-2v2H9V2H7Zm13 8v10H4V10h16Zm-9 2v2H8v-2h3Zm5 0v2h-3v-2h3Zm-5 4v2H8v-2h3Zm5 0v2h-3v-2h3Z',
    info: 'M12 2a10 10 0 1 1 0 20 10 10 0 0 1 0-20Zm1 8h-2v8h2v-8Zm0-4h-2v2h2V6Z',
    note: 'M6 2h9l5 5v15H6V2Zm8 1.5V8h4.5L14 3.5ZM8 12v2h8v-2H8Zm0 4v2h6v-2H8Z',
    log: 'M4 4h2v2H4V4Zm4 0h12v2H8V4ZM4 9h2v2H4V9Zm4 0h12v2H8V9ZM4 14h2v2H4v-2Zm4 0h12v2H8v-2ZM4 19h2v2H4v-2Zm4 0h12v2H8v-2Z',
  };

  /* ── API layer ─────────────────────────────────────────────────────── */
  async function api(path, opts = {}) {
    const headers = Object.assign({}, opts.headers || {});
    if (opts.body && typeof opts.body !== 'string') {
      opts = { ...opts, body: JSON.stringify(opts.body) };
      headers['Content-Type'] = 'application/json';
    }
    const token = state.user?.loginToken;
    if (token) headers['X-Session-Token'] = token;
    let res;
    try {
      res = await fetch(path, { ...opts, headers, cache: 'no-store' });
    } catch (err) {
      return { ok: false, status: 0, data: null, error: 'Network unreachable' };
    }
    let json = null;
    try { json = await res.json(); } catch {}
    if (res.status === 401 && state.user) {
      store.del('whatsapi_user');
      state.user = null;
      showLogin();
    }
    return { ok: res.ok && json?.success !== false, status: res.status, data: json?.data ?? null, error: json?.message || null, json };
  }

  /* ── Toasts ────────────────────────────────────────────────────────── */
  function toast(msg, kind = 'ok', ms = 3800) {
    const layer = document.getElementById('toastLayer');
    const node = el('div', `toast toast-${kind}`,
      `${kind === 'ok' ? svgIcon(I.check) : kind === 'err' ? svgIcon(I.warn) : svgIcon(I.bolt)}<span>${msg}</span>`);
    layer.appendChild(node);
    setTimeout(() => { node.classList.add('out'); setTimeout(() => node.remove(), 300); }, ms);
  }

  /* ── Modal (stackable: prompt/confirm over a modal restores it) ────── */
  let modalOnClose = null;
  let modalLastFocus = null;
  const modalStack = []; /* snapshots of LIVE nodes — listeners survive */
  function modal({ title, body, foot, lg = false, onClose = null, headActions = '' }) {
    const veil = document.getElementById('modalVeil');
    const box = document.getElementById('modalBox');
    const titleNode = document.getElementById('modalTitle');
    const bodyNode = document.getElementById('modalBody');
    const footNode = document.getElementById('modalFoot');
    /* an underlying modal is suspended (not destroyed) so it comes back
     * exactly as it was — with its listeners — when this one closes */
    if (!veil.hidden) {
      modalStack.push({
        title: titleNode.innerHTML,
        headActions: document.getElementById('modalHeadActions').innerHTML,
        bodyEl: bodyNode.firstElementChild || null,
        footEl: footNode.hidden ? null : footNode.firstElementChild || null,
        lg: box.classList.contains('modal-lg'),
        onClose: modalOnClose,
        focus: modalLastFocus,
      });
    }
    titleNode.innerHTML = title || '—';
    bodyNode.innerHTML = '';
    if (typeof body === 'string') bodyNode.innerHTML = body;
    else if (body) bodyNode.appendChild(body);
    footNode.innerHTML = '';
    if (foot) {
      footNode.hidden = false;
      if (typeof foot === 'string') footNode.innerHTML = foot;
      else footNode.appendChild(foot);
    } else footNode.hidden = true;
    document.getElementById('modalHeadActions').innerHTML = headActions || '';
    box.classList.toggle('modal-lg', lg);
    veil.hidden = false;
    modalOnClose = onClose;
    if (!modalStack.length) modalLastFocus = document.activeElement;
    setTimeout(() => box.querySelector('input, select, textarea, button.btn, [autofocus]')?.focus(), 40);
  }
  function closeModal(runOnClose = true) {
    const veil = document.getElementById('modalVeil');
    if (veil.hidden) return;
    const closingOnClose = modalOnClose;
    const prev = modalStack.length ? modalStack.pop() : null;
    if (prev) {
      /* restore the suspended modal underneath instead of hiding */
      const box = document.getElementById('modalBox');
      document.getElementById('modalTitle').innerHTML = prev.title;
      const bodyNode = document.getElementById('modalBody');
      bodyNode.innerHTML = '';
      if (prev.bodyEl) bodyNode.appendChild(prev.bodyEl);
      const footNode = document.getElementById('modalFoot');
      footNode.innerHTML = '';
      if (prev.footEl) { footNode.hidden = false; footNode.appendChild(prev.footEl); }
      else footNode.hidden = true;
      document.getElementById('modalHeadActions').innerHTML = prev.headActions || '';
      box.classList.toggle('modal-lg', !!prev.lg);
      modalOnClose = prev.onClose;
      modalLastFocus = prev.focus;
      if (runOnClose && closingOnClose) closingOnClose();
      setTimeout(() => box.querySelector('input, select, textarea, button.btn, [autofocus]')?.focus(), 40);
      return;
    }
    veil.hidden = true;
    document.getElementById('modalBody').innerHTML = '';
    if (runOnClose && modalOnClose) modalOnClose();
    modalOnClose = null;
    modalLastFocus?.focus?.();
    modalLastFocus = null;
  }

  /* ── Popover ───────────────────────────────────────────────────────── */
  let popNode = null;
  let popAnchor = null;
  function popover(anchor, content, opts = {}) {
    closePopover();
    popAnchor = anchor;
    const layer = document.getElementById('popLayer');
    layer.hidden = false;
    popNode = el('div', 'pop');
    if (typeof content === 'string') popNode.innerHTML = content;
    else popNode.appendChild(content);
    layer.appendChild(popNode);
    /* Small screens: menus anchored to the sidebar render as bottom sheets
     * so they never float over the off-canvas drawer. */
    const asSheet = opts.sheet && window.matchMedia('(max-width: 860px)').matches;
    if (asSheet) {
      popNode.classList.add('is-sheet');
      layer.classList.add('is-sheet-veil');
      layer.addEventListener('click', sheetClose, { capture: true });
    } else {
      const rect = anchor.getBoundingClientRect();
      const pw = popNode.offsetWidth, ph = popNode.offsetHeight;
      let left = opts.alignRight ? rect.right - pw : rect.left;
      let top = rect.bottom + 8;
      if (top + ph > window.innerHeight - 10) top = Math.max(10, rect.top - ph - 8);
      if (left + pw > window.innerWidth - 10) left = window.innerWidth - pw - 10;
      if (left < 10) left = 10;
      popNode.style.left = left + 'px';
      popNode.style.top = top + 'px';
    }
    setTimeout(() => {
      document.addEventListener('mousedown', outsideClose, true);
      document.addEventListener('keydown', escClose, true);
    }, 0);
    return popNode;
  }
  function sheetClose(ev) {
    if (popNode && !popNode.contains(ev.target)) closePopover();
  }
  function outsideClose(ev) {
    if (popNode && !popNode.contains(ev.target)) closePopover();
  }
  function escClose(ev) {
    if (ev.key !== 'Escape') return;
    const anchor = popAnchor;
    closePopover();
    anchor?.focus?.();
  }
  function closePopover() {
    const layer = document.getElementById('popLayer');
    /* reset the anchor buttons' state (Escape / outside-close paths never
       run the toggle handlers, leaving aria-expanded stuck on true) */
    document.getElementById('userChip')?.setAttribute('aria-expanded', 'false');
    layer.hidden = true;
    layer.innerHTML = '';
    layer.classList.remove('is-sheet-veil');
    layer.removeEventListener('click', sheetClose, { capture: true });
    popNode = null;
    popAnchor = null;
    document.removeEventListener('mousedown', outsideClose, true);
    document.removeEventListener('keydown', escClose, true);
  }

  /* ── Confirm ───────────────────────────────────────────────────────── */
  function confirmBox(message, { danger = false, okLabel = 'Confirm' } = {}) {
    return new Promise((resolve) => {
      const foot = el('div', '');
      const cancel = el('button', 'btn btn-ghost', 'Cancel');
      const ok = el('button', `btn ${danger ? 'btn-danger' : 'btn-primary'}`, okLabel);
      cancel.type = ok.type = 'button';
      foot.append(cancel, ok);
      cancel.onclick = () => { closeModal(false); resolve(false); };
      ok.onclick = () => { closeModal(false); resolve(true); };
      modal({
        title: danger ? 'Are you sure?' : 'Confirm',
        body: `<p style="margin:0;color:var(--ink-soft);font-size:13px;line-height:1.55">${message}</p>`,
        foot,
        onClose: () => resolve(false),
      });
    });
  }

  /* ── Prompt (modal-first replacement for window.prompt) ────────────── */
  function promptModal(title, hint = '', placeholder = '', initial = '') {
    return new Promise((resolve) => {
      const body = el('div', '');
      body.innerHTML = `
        ${hint ? `<p style="margin:0 0 10px;color:var(--ink-soft);font-size:12.5px;line-height:1.5">${hint}</p>` : ''}
        <input class="input" id="pmInput" placeholder="${String(placeholder).replace(/"/g, '&quot;')}" value="${String(initial).replace(/"/g, '&quot;')}">`;
      const input = body.querySelector('#pmInput');
      const foot = el('div', '');
      const cancel = el('button', 'btn btn-ghost', 'Cancel');
      const ok = el('button', 'btn btn-primary', 'OK');
      cancel.type = ok.type = 'button';
      foot.append(cancel, ok);
      const done = (value) => { closeModal(false); resolve(value); };
      cancel.onclick = () => done(null);
      ok.onclick = () => done(input.value.trim());
      input.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') done(input.value.trim()); });
      modal({ title, body, foot, onClose: () => resolve(null) });
      setTimeout(() => { try { input.focus(); input.select(); } catch {} }, 30);
    });
  }

  /* ── Role helpers ──────────────────────────────────────────────────── */
  function rank(role) { return RANK[String(role || 'user').toLowerCase()] || 0; }
  function effectiveRole() {
    const base = state.bootstrap?.user?.role || state.user?.role || 'user';
    if (state.viewAs && rank(base) >= RANK.admin) return state.viewAs;
    return String(base).toLowerCase();
  }
  function can(feature) {
    const r = effectiveRole();
    const map = {
      admin: r === 'admin' || r === 'super_admin',
      moderator: rank(r) >= 2,
      sales: true,
    };
    return map[feature] ?? false;
  }

  /* ── Navigation config (WhatsApp service console) ──────────────── */
  /* The console is the HOME page — it is all control: instances, messaging,
     automation, insights, payments and management. WhatsApp chats are NOT a
     nav item: each instance opens as its own UI at /app/instance/:id via the
     topbar WhatsApp button, Alt+1, instance rows, or the palette.
     Admin surfaces (team, storage, billing, API keys, webhooks)
     live in the dedicated /admin panel — the console Settings stays personal
     (preferences + profile) for every role. Integration events (WooCommerce,
     forms, BuddyPress…) are configured in the WordPress plugin (wp-admin →
     WhatsAPI → Events), not in this dashboard. */
  const NAV_APP = [
    { group: 'Console', items: [
      { id: 'overview', label: 'Dashboard', icon: I.overview },
      { id: 'instances', label: 'Instances', icon: I.phone },
    ]},
    { group: 'Messaging', items: [
      { id: 'inbox', label: 'Inbox', icon: I.inbox },
      { id: 'contacts', label: 'Contacts', icon: I.contacts },
      { id: 'outbox', label: 'Outbox', icon: I.send },
      { id: 'logs', label: 'Logs', icon: I.log },
      { id: 'campaigns', label: 'Broadcasts', icon: I.campaign },
      { id: 'templates', label: 'Templates', icon: I.tpl },
    ]},
    /* One Automation surface: the flow list and the builder are the same
       module — the builder opens inside this view (deep link ?flow=…). */
    { group: 'Automation', items: [
      { id: 'automations', label: 'Automation', icon: I.auto },
    ], minRank: 2 },
    { group: 'Insights', items: [
      { id: 'analytics', label: 'Analytics', icon: I.chart },
    ], minRank: 2 },
    { group: 'Tools', items: [
      { id: 'api-explorer', label: 'API explorer', icon: I.bolt },
    ]},
  ];

  /* ── Admin panel navigation (/admin) ─────────────────────────────── */
  /* Everything an operator runs: people, platform health, billing and the
     developer surface. Same shell, same components — an admin workspace. */
  const NAV_ADMIN = [
    { group: 'Overview', items: [
      { id: 'admin-overview', label: 'Dashboard', icon: I.overview },
    ]},
    { group: 'Workspace', items: [
      { id: 'team', label: 'Team & roles', icon: I.team },
    ]},
    { group: 'Platform', items: [
      { id: 'storage', label: 'Storage & backups', icon: I.database },
      { id: 'billing', label: 'Billing & plans', icon: I.billing },
    ]},
    { group: 'Developers', items: [
      { id: 'api-plugin', label: 'API & plugin', icon: I.bolt },
      { id: 'webhooks', label: 'Webhooks', icon: I.link },
    ]},
  ];

  const NAV = IS_ADMIN_MODE ? NAV_ADMIN : NAV_APP;

  /* Views that resolve inside the current workspace even though they are not
     nav items (the console Settings page; shared deep links). */
  const MODE_EXTRA_VIEWS = IS_ADMIN_MODE ? [] : ['settings'];

  function viewAllowed(id) {
    const def = SAAS.views[id];
    if (!def) return false;
    if (def.minRank && rank(effectiveRole()) < def.minRank) return false;
    /* Workspace boundary: console views stay in /app, admin views in /admin.
       A stray hash (#/inbox inside /admin) lands on the default view. */
    const inNav = NAV.some((g) => g.items.some((it) => it.id === id));
    if (!inNav && !MODE_EXTRA_VIEWS.includes(id)) return false;
    return true;
  }

  /* ── WhatsApp instance hand-off ─────────────────────────────────────── */
  /* Each instance is its own WhatsApp UI at /app/instance/:id — the console
     is the home page and every "open WhatsApp" affordance lands on an
     instance: the requested one, the last one used, or the first connected
     one. With none linked yet, the pairing modal (QR | pair code) opens
     right here in the console — no separate QR page. */
  function instanceUrl(sessionId) { return '/app/instance/' + encodeURIComponent(String(sessionId)); }
  function rememberInstance(sessionId) { if (sessionId) store.set('saas_last_instance', String(sessionId)); }
  function lastInstanceId() {
    const next = store.get('saas_last_instance', null);
    if (next) return next;
    const legacy = store.get('saas_last_device', null); // one-time migration
    if (legacy) { store.set('saas_last_instance', String(legacy)); store.del('saas_last_device'); return String(legacy); }
    return null;
  }

  async function openInstance(sessionId = null, { pair = false } = {}) {
    if (pair) {
      if (typeof SAAS.openPairing === 'function') { SAAS.openPairing(); return; }
      window.location.assign('/app/instance?pair=1');
      return;
    }
    if (sessionId) {
      rememberInstance(sessionId);
      window.location.assign(instanceUrl(sessionId));
      return;
    }
    const last = lastInstanceId();
    if (last) { window.location.assign(instanceUrl(last)); return; }
    try {
      const res = await api('/api/sessions');
      const items = res.ok ? (res.data || []) : [];
      const stOf = (s) => String(s?.status || s?.connectionStatus || '').toLowerCase();
      const pick = items.find((s) => stOf(s) === 'connected') || items[0];
      if (pick?.sessionId) { rememberInstance(pick.sessionId); window.location.assign(instanceUrl(pick.sessionId)); return; }
    } catch {}
    // No instance yet — pair one here in the console (modal, never a page).
    if (typeof SAAS.openPairing === 'function') { SAAS.openPairing(); return; }
    window.location.assign('/app/instance');
  }
  const goWhatsApp = openInstance; // legacy alias (older views may still call it)

  /* Workspace switch — the Console ⇄ Admin pill admins see above search.
     It is a navigation between two shells that share one design system. */
  function buildModeSwitch() {
    const host = document.getElementById('sideMode');
    if (!host) return;
    const isAdminRole = rank(state.bootstrap?.user?.role || state.user?.role || 'user') >= 3;
    if (!isAdminRole) { host.hidden = true; host.innerHTML = ''; return; }
    host.hidden = false;
    const tab = (label, href, active, title) =>
      `<a class="mode-tab${active ? ' is-on' : ''}" href="${href}" title="${title}">${label}</a>`;
    host.innerHTML =
      tab('Console', '/app', !IS_ADMIN_MODE, 'Messaging workspace — /app') +
      tab('Admin', '/admin', IS_ADMIN_MODE, 'Operator panel — /admin');
  }

  /* Mobile drawer — one closer for the class AND the backdrop element.
     (Previously the backdrop div leaked after nav-item clicks, leaving an
     invisible full-screen layer that blocked every tap until reload.) */
  function closeNavDrawer() {
    document.body.classList.remove('nav-open');
    document.querySelector('.nav-backdrop')?.remove();
    document.getElementById('mobileMenu')?.setAttribute('aria-expanded', 'false');
  }

  function buildSidebar() {
    buildModeSwitch();
    const nav = document.getElementById('sideNav');
    nav.innerHTML = '';
    const counts = state.bootstrap?.counts || {};
    dockStats(counts);
    NAV.forEach((group) => {
      if (group.minRank && rank(effectiveRole()) < group.minRank) return;
      const items = group.items.filter((it) => viewAllowed(it.id));
      if (!items.length) return;
      const grp = el('div', 'nav-group');
      grp.appendChild(el('div', 'nav-group-label', group.group));
      items.forEach((it) => {
        const a = el('a', 'nav-item', `<span class="nav-ico">${svgIcon(it.icon)}</span><span class="nav-label">${it.label}</span>`);
        a.href = '#/' + it.id;
        a.dataset.view = it.id;
        const countKey = { campaigns: 'campaigns', contacts: 'contacts' }[it.id];
        if (countKey && counts[countKey] != null) a.appendChild(el('span', 'nav-count', String(counts[countKey])));
        if (it.badge) a.appendChild(el('span', 'nav-count', it.badge));
        /* Inbox unread badge - live-polled, kept across rebuilds. */
        if (it.id === 'inbox') {
          const badge = el('span', 'nav-count is-hot', '0');
          badge.id = 'inboxNavBadge';
          badge.hidden = true;
          a.appendChild(badge);
        }
        a.addEventListener('click', () => {
          if (window.innerWidth <= 860) closeNavDrawer();
        });
        grp.appendChild(a);
      });
      nav.appendChild(grp);
    });
  }

  function markActiveNav() {
    document.querySelectorAll('.nav-item').forEach((a) => {
      a.classList.toggle('is-active', a.dataset.view === state.currentView);
    });
    const space = IS_ADMIN_MODE ? 'Admin' : 'Console';
    document.title = `WhatsApi ${space} — ${SAAS.views[state.currentView]?.label || (IS_ADMIN_MODE ? 'Admin' : 'Console')}`;
    /* Topbar breadcrumb — workspace / current view */
    const tbSpace = document.getElementById('tbSpace');
    const tbView = document.getElementById('tbView');
    if (tbSpace) tbSpace.textContent = space;
    if (tbView) tbView.textContent = SAAS.views[state.currentView]?.label || 'Dashboard';
  }

  /* Status dock — live socket state + real workspace counts */
  function dockLivePaint(kind, text) {
    const host = document.getElementById('dockLive');
    const txt = document.getElementById('dockLiveTxt');
    if (!host || !txt) return;
    host.classList.toggle('is-live', kind === 'live');
    host.classList.toggle('is-off', kind === 'off');
    txt.textContent = text;
  }
  function dockStats(counts) {
    const i = document.getElementById('dockInstances');
    const c = document.getElementById('dockContacts');
    if (i) i.textContent = counts?.instances != null ? String(counts.instances) : '–';
    if (c) c.textContent = counts?.contacts != null ? String(counts.contacts) : '–';
    /* instances are not part of bootstrap counts — pull the user-scoped
       session list for a real number (fails soft to the em-dash) */
    if (i && counts?.instances == null) {
      api('/api/sessions').then((res) => {
        if (res.ok && Array.isArray(res.data)) {
          i.textContent = String(res.data.length);
          state.bootstrap = state.bootstrap || {};
          state.bootstrap.counts = state.bootstrap.counts || {};
          state.bootstrap.counts.instances = res.data.length;
        }
      }).catch(() => {});
    }
  }

  /* Legacy view ids keep working — they map onto the merged view, and the
     deep-link query (?flow=…&session=…) survives the mapping. */
  function aliasView(id) {
    if (id === 'flowbuilder') return 'automations'; // merged into Automation
    return id;
  }

  async function navigate(id, { replace = false } = {}) {
    if (id === 'wa') id = 'overview'; // legacy hash — the console is home. (#/inbox is the real team inbox view.)
    id = aliasView(id);
    if (!viewAllowed(id)) id = DEFAULT_VIEW;
    const def = SAAS.views[id];
    if (!def) return;
    state.currentView = id;
    const content = document.getElementById('content');
    content.innerHTML = '';
    document.title = `WhatsApi — ${def.label}`;
    // Preserve the hash query (e.g. ?tab=storage) when navigating TO the view
    // the hash already targets — that is deep-link intent the target view
    // reads (Settings tabs, instance focus). Drop it when switching views so
    // a fresh entry starts on the default tab.
    const currentHash = location.hash || '';
    const hashView = aliasView(currentHash.replace(/^#\//, '').split('?')[0]);
    const hashQuery = hashView === id && currentHash.includes('?')
      ? currentHash.slice(currentHash.indexOf('?'))
      : '';
    const target = '#/' + id + hashQuery;
    if (currentHash !== target) {
      if (hashView === id) {
        // Same view reached through a legacy alias (e.g. #/flowbuilder?flow=…
        // → #/automations?flow=…): rewrite silently — assigning location.hash
        // here would fire hashchange and re-render a second time.
        history.replaceState(null, '', target);
      } else if (replace) {
        history.replaceState(null, '', target);
      } else {
        location.hash = target;
      }
    }
    markActiveNav();
    try {
      await def.render(content, SAAS);
    } catch (err) {
      console.error('[view]', id, err);
      content.innerHTML = `<div class="card empty">${svgIcon(I.warn)}<strong>Could not load this view</strong>${String(err?.message || err)}</div>`;
    }
    /* Smooth arrival: the freshly rendered view rises in softly. */
    const first = content.firstElementChild;
    if (first) {
      first.classList.add('view-in');
      setTimeout(() => first.classList.remove('view-in'), 300);
    }
    content.scrollTop = 0;
  }

  /* ── Login / boot ──────────────────────────────────────────────────── */
  function showLogin() {
    liveStop();
    if (state.inboxPollTimer) clearInterval(state.inboxPollTimer);
    if (state.heartbeatTimer) clearInterval(state.heartbeatTimer);
    state.inboxPollTimer = null;
    state.heartbeatTimer = null;
    document.getElementById('shell').hidden = true;
    const veil = document.getElementById('loginVeil');
    veil.hidden = false;
    document.body.classList.remove('saas-booting');
    if (window.matchMedia('(min-width: 881px)').matches) {
      setTimeout(() => document.getElementById('loginUser')?.focus(), 60);
    }
  }

  async function handleLogin(ev) {
    ev.preventDefault();
    const loginInput = document.getElementById('loginUser');
    const passwordInput = document.getElementById('loginPass');
    const totpInput = document.getElementById('loginTotp');
    const totpField = document.getElementById('loginTotpField');
    const errBox = document.getElementById('loginError');
    const btn = document.getElementById('loginSubmit');
    errBox.hidden = true;
    [loginInput, passwordInput, totpInput].forEach((input) => input?.removeAttribute('aria-invalid'));
    if (!loginInput.value.trim() || !passwordInput.value) {
      const invalid = !loginInput.value.trim() ? loginInput : passwordInput;
      invalid.setAttribute('aria-invalid', 'true');
      errBox.textContent = !loginInput.value.trim() ? 'Enter your email address or phone number.' : 'Enter your password.';
      errBox.hidden = false;
      invalid.focus();
      return;
    }
    btn.disabled = true;
    btn.setAttribute('aria-busy', 'true');
    btn.textContent = 'Signing in…';
    const res = await api('/api/login', {
      method: 'POST',
      body: { login: loginInput.value.trim(), password: passwordInput.value, totp: totpInput?.value.replace(/\s+/g, '') || '' },
    });
    btn.disabled = false;
    btn.removeAttribute('aria-busy');
    btn.textContent = 'Sign in';
    if (res.ok && res.data?.loginToken) {
      totpField.hidden = true;
      totpInput.required = false;
      totpInput.value = '';
      state.user = res.data;
      store.set('whatsapi_user', res.data);
      await enterWorkspace();
    } else {
      errBox.textContent = res.error || 'Login failed — check your credentials.';
      errBox.hidden = false;
      const code = res.json?.code;
      if (code === 'TOTP_REQUIRED' || code === 'TOTP_INVALID') {
        totpField.hidden = false;
        totpInput.required = true;
        totpInput.setAttribute('aria-invalid', code === 'TOTP_INVALID' ? 'true' : 'false');
        totpInput.focus();
        if (code === 'TOTP_INVALID') totpInput.select();
      } else if (res.status === 401) {
        passwordInput.setAttribute('aria-invalid', 'true');
        passwordInput.focus();
        passwordInput.select();
      }
    }
  }

  async function enterWorkspace() {
    document.getElementById('loginVeil').hidden = true;
    const shell = document.getElementById('shell');
    shell.hidden = false;
    document.body.classList.remove('saas-booting');
    document.body.classList.add('shell-in');
    const bs = await api('/api/hub/bootstrap');
    if (!bs.ok) { showLogin(); return; }
    state.bootstrap = bs.data;
    state.user = { ...state.user, ...bs.data.user };
    /* Workspace boundary: /admin is an operator surface — non-admins are
       handed back to the console (/app) where their views live. The page
       itself renders no admin data before this check. */
    if (IS_ADMIN_MODE && rank(String(bs.data.user?.role || 'user').toLowerCase()) < 3) {
      window.location.replace('/app');
      return;
    }
    paintUser();
    buildSidebar();
    const hashView = (location.hash || '').replace(/^#\//, '').split('?')[0];
    const defaultView = DEFAULT_VIEW;
    // The console is always home: no post-sign-in hand-off to the WhatsApp
    // app (this was the bug where /app always redirected away). Instance
    // UIs open on demand — topbar button, instance rows, Alt+1.
    store.del('saas_surface'); // legacy surface key from the embedded workspace
    // Migrate the legacy last-device key once so nothing is lost.
    if (!store.get('saas_last_instance', null) && store.get('saas_last_device', null)) {
      store.set('saas_last_instance', store.get('saas_last_device', null));
      store.del('saas_last_device');
    }
    navigate(SAAS.views[hashView] ? hashView : defaultView, { replace: true });
    refreshNotifs();
    refreshInboxBadge();
    liveStart();
    if (state.inboxPollTimer) clearInterval(state.inboxPollTimer);
    if (state.heartbeatTimer) clearInterval(state.heartbeatTimer);
    state.inboxPollTimer = setInterval(refreshInboxBadge, 45000);
    state.heartbeatTimer = setInterval(() => api('/api/login/heartbeat', { method: 'PATCH' }).catch(() => {}), 300000);
  }

  function paintUser() {
    const u = state.bootstrap?.user || state.user || {};
    document.getElementById('userName').textContent = u.name || u.username || '—';
    const roleLabel = state.viewAs ? `${state.viewAs} (viewing)` : (u.role || 'user').replace('_', ' ');
    document.getElementById('userRole').textContent = roleLabel;
    document.getElementById('userAvatar').textContent = (u.name || u.username || '?').trim().charAt(0).toUpperCase();
  }

  /* ── Notifications ─────────────────────────────────────────────────── */
  async function refreshNotifs() {
    try {
      const res = await api('/api/hub/activity?limit=20');
      if (!res.ok) return;
      const alerts = res.data.items.filter((a) => a.kind === 'alert' || a.kind === 'warning');
      const dot = document.getElementById('notifDot');
      dot.hidden = alerts.length === 0;
      dot.dataset.count = String(alerts.length);
      dot.textContent = alerts.length > 9 ? '9+' : String(alerts.length);
      dot.setAttribute('aria-label', `${alerts.length} unread notification${alerts.length === 1 ? '' : 's'}`);
      state.activityCache = res.data.items;
    } catch {}
  }

  /* Inbox unread badge — polled while the shell is up (cheap aggregate). */
  async function refreshInboxBadge() {
    try {
      const res = await api('/api/hub/inbox/unread');
      if (!res.ok) return;
      const n = Number(res.data?.unread || 0);
      const badge = document.getElementById('inboxNavBadge');
      if (!badge) return;
      badge.textContent = n > 99 ? '99+' : String(n);
      badge.hidden = n === 0;
    } catch {}
  }


  /* ── Live layer: one shared socket for instant instance status ──
     The dashboard used to learn about "connected" only when a view was
     re-rendered (poll on open). Now every status change (qr_ready,
     connecting, connected, logged_out…) is pushed to the shell the moment
     the runtime emits it: instance chips update in place, the current
     view refreshes (debounced) and a toast confirms the transition. */
  const LIVE = {
    socket: null, subscribed: new Set(), names: new Map(),
    handlers: new Map(), started: false, resubTimer: null, refreshTimer: null,
  };

  function liveEmit(event, payload) {
    (LIVE.handlers.get(event) || []).forEach((cb) => { try { cb(payload); } catch {} });
  }

  async function liveSyncRooms() {
    if (!LIVE.socket?.connected) return;
    try {
      const res = await api('/api/sessions');
      if (!res.ok || !Array.isArray(res.data)) return;
      res.data.forEach((s) => {
        LIVE.names.set(s.sessionId, { name: s?.metadata?.label || s?.name || s.sessionId, phone: s?.phone || s?.phoneNumber || '' });
        if (!LIVE.subscribed.has(s.sessionId)) {
          LIVE.subscribed.add(s.sessionId);
          LIVE.socket.emit('subscribe', s.sessionId);
        }
      });
    } catch {}
  }

  function liveStart() {
    if (LIVE.started) return;
    if (typeof io !== 'function' || !state.user?.loginToken) return;
    LIVE.started = true;
    const transports = Array.isArray(window.WHATSAPI_SOCKET_TRANSPORTS) && window.WHATSAPI_SOCKET_TRANSPORTS.length
      ? window.WHATSAPI_SOCKET_TRANSPORTS
      : ['websocket'];
    try {
      LIVE.socket = io(window.location.origin, {
        auth: { loginToken: state.user.loginToken },
        transports,
        upgrade: transports.includes('polling'),
        rememberUpgrade: true,
      });
    } catch { LIVE.started = false; return; }
    LIVE.socket.on('connect', () => {
      LIVE.subscribed.clear(); liveSyncRooms();
      dockLivePaint('live', 'Live');
    });
    LIVE.socket.on('disconnect', () => {
      LIVE.subscribed.clear();
      dockLivePaint('off', 'Reconnecting…');
    });
    LIVE.socket.on('connection.update', (p) => liveOnStatus(p));
    clearInterval(LIVE.resubTimer);
    LIVE.resubTimer = setInterval(() => { if (LIVE.socket?.connected) liveSyncRooms(); }, 60000);
  }

  function liveStop() {
    clearInterval(LIVE.resubTimer);
    clearTimeout(LIVE.refreshTimer);
    try { LIVE.socket?.disconnect(); } catch {}
    LIVE.socket = null;
    LIVE.subscribed.clear();
    LIVE.started = false;
  }

  const LIVE_STATUS_META = {
    connected: ['Connected', 'green'],
    connecting: ['Linking…', 'amber'],
    qr_ready: ['Scan QR', 'amber'],
    logged_out: ['Logged out', 'red'],
    conflict: ['Conflict', 'red'],
    hibernated: ['Parked (eco)', 'blue'],
  };

  /* Swap the status chip of one instance in whatever view is open
     (overview instance rows + instances table) — no full re-render. */
  function paintInstanceStatus(sessionId, status) {
    const meta = LIVE_STATUS_META[String(status || '').toLowerCase()];
    if (!meta) return;
    const next = chip(meta[0], meta[1]);
    const swap = (node) => {
      if (!node || node.dataset.status === status) return;
      node.dataset.status = status;
      const fresh = el('span', '');
      fresh.innerHTML = next;
      const freshChip = fresh.firstElementChild;
      if (freshChip) { freshChip.classList.add('pulse'); node.replaceWith(freshChip); }
    };
    const enc = encodeURIComponent(sessionId);
    document.querySelectorAll(`.inst-row[data-inst-go="${CSS.escape(enc)}"] .chip, tr[data-id="${CSS.escape(sessionId)}"] .inst-status .chip`)
      .forEach(swap);
  }

  function liveDebouncedRefresh() {
    clearTimeout(LIVE.refreshTimer);
    LIVE.refreshTimer = setTimeout(() => {
      const cur = state.currentView;
      if (cur !== 'overview' && cur !== 'instances') return;
      const host = document.getElementById('content');
      if (host && SAAS.views[cur]?.refresh) { try { SAAS.views[cur].refresh(host); } catch {} }
    }, 1200);
  }

  function liveOnStatus(p) {
    if (!p?.sessionId) return;
    liveEmit('connection.update', p);
    const st = String(p?.status || '').toLowerCase();
    paintInstanceStatus(p.sessionId, st);
    if (st === 'connected' && !state.pairingSessionId) {
      const nm = LIVE.names.get(p.sessionId) || {};
      const who = nm.name && nm.name !== p.sessionId ? nm.name : (nm.phone || 'Instance');
      toast(`${who} connected`, 'ok');
    }
    liveDebouncedRefresh();
  }

  const live = {
    get connected() { return !!LIVE.socket?.connected; },
    ensure(sessionId) {
      const sid = String(sessionId || '').trim();
      if (!sid) return;
      if (LIVE.socket?.connected) {
        if (!LIVE.subscribed.has(sid)) { LIVE.subscribed.add(sid); LIVE.socket.emit('subscribe', sid); }
      } else { liveStart(); /* connect handler will resync rooms */ }
    },
    on(event, cb) {
      if (!LIVE.handlers.has(event)) LIVE.handlers.set(event, []);
      LIVE.handlers.get(event).push(cb);
    },
    off(event, cb) {
      const list = LIVE.handlers.get(event) || [];
      const i = list.indexOf(cb);
      if (i >= 0) list.splice(i, 1);
    },
  };

  /* ── Settings popover — compact account menu with drill-down panels ── */
  function openSettingsMenu(anchor) {
    const u = state.bootstrap?.user || {};
    const menu = el('div', 'pop-menu pop-settings');

    const row = (iconPath, label, opts = {}) => {
      const b = el('button', opts.danger ? 'danger' : '');
      b.type = 'button';
      b.innerHTML = `<span class="pop-ico">${iconPath ? svgIcon(iconPath) : ''}</span><span class="pop-row-label">${label}</span>` +
        (opts.hint != null ? `<span class="pop-hint">${opts.hint}</span>` : '') +
        (opts.count != null ? `<span class="pop-count">${opts.count}</span>` : '') +
        (opts.sub ? `<span class="pop-chevron">${svgIcon(I.arrowRight)}</span>` : '');
      if (opts.onclick) b.onclick = () => opts.onclick();
      return b;
    };
    const head = (title, onBack) => {
      const h = el('div', 'pop-subhead');
      const back = el('button', 'pop-back');
      back.setAttribute('aria-label', 'Back');
      back.innerHTML = svgIcon(I.arrowRight);
      back.onclick = onBack;
      h.append(back, el('span', 'pop-subhead-title', title));
      return h;
    };
    const sep = () => el('div', 'sep');

    /* ── Root panel: short, scannable, nothing inlined ── */
    const renderRoot = () => {
      menu.innerHTML = '';
      menu.appendChild(el('div', 'pop-section pop-account',
        `<span class="user-avatar pop-avatar">${(u.name || u.username || '?').trim().charAt(0).toUpperCase()}</span>
         <div class="pop-account-meta"><b>${escPop(u.name || u.username || '—')}</b>
         <small>${escPop(String(u.role || 'user').replace('_', ' '))}</small></div>
         <span class="chip chip-green" style="margin-left:auto">${escPop(String(u.planName || u.plan || 'free').replace(/^./, (c) => c.toUpperCase()))}</span>`));
      menu.appendChild(sep());
      menu.appendChild(el('div', 'pop-section', 'Workspace'));
      menu.appendChild(row(I.settings, 'Account settings', {
        sub: true,
        onclick: () => renderPanel('Account settings', (box) => {
          /* Personal surfaces live in the console (/app#/settings); the
             admin panel owns the operator surfaces. Links cross the
             workspace boundary with full page loads. */
          if (IS_ADMIN_MODE) {
            box.appendChild(row(I.settings, 'Preferences — theme, density, text', { onclick: () => { closePopover(); window.location.assign('/app#/settings?tab=preferences'); } }));
            box.appendChild(row(I.contacts, 'Profile — display name', { onclick: () => { closePopover(); window.location.assign('/app#/settings?tab=profile'); } }));
          } else {
            [['profile', 'Profile', I.contacts], ['preferences', 'Preferences', I.eye]].forEach(([tab, label, icon]) =>
              box.appendChild(row(icon, label, { onclick: () => { closePopover(); location.hash = `#/settings?tab=${tab}`; } })));
            if (SAAS.can('admin')) {
              box.appendChild(row(I.shield, 'Admin panel', { onclick: () => { closePopover(); window.location.assign('/admin'); } }));
            }
          }
        }),
      }));
      const alerts = (state.activityCache || []).filter((a) => a.kind === 'alert' || a.kind === 'warning').length;
      menu.appendChild(row(I.message, 'Notifications', {
        sub: true,
        count: alerts || null,
        onclick: () => renderPanel('Notifications', (box) => {
          const notifItems = state.activityCache || [];
          if (!notifItems.length) {
            box.appendChild(el('div', 'pop-notif-empty', 'No notifications yet'));
          } else {
            const notifBox = el('div', 'pop-notifs');
            const icons = { alert: I.warn, warning: I.warn, campaign: I.campaign, deal: I.check, ticket: I.support, automation: I.auto, security: I.check, integration: I.globe, contact: I.contacts, webhook: I.link, message: I.message, template: I.tpl };
            notifItems.slice(0, 8).forEach((a) => {
              notifBox.appendChild(el('div', 'pop-notif-item',
                `<span class="feed-ico k-${a.kind}" style="width:22px;height:22px">${svgIcon(icons[a.kind] || I.bolt)}</span>
                 <div><div class="txt"><b>${escPop(a.actor || 'system')}</b> ${escPop(a.action)} <span style="color:var(--ink-mute)">${escPop(a.target || '')}</span></div>
                 <div class="time">${SAASCharts.fmt.ago(a.created_at)}</div></div>`));
            });
            box.appendChild(notifBox);
            if (notifItems.length > 8) box.appendChild(el('div', 'pop-notif-empty', `+${notifItems.length - 8} earlier`));
          }
          box.appendChild(sep());
          box.appendChild(row(I.log, 'View all activity', { onclick: () => { closePopover(); window.location.assign('/app#/logs?tab=activity'); } }));
        }),
      }));
      /* View-as is a console concept (it re-filters the console nav by role);
         the admin panel always renders at full operator rank. */
      if (rank(u.role) >= 3 && !IS_ADMIN_MODE) {
        menu.appendChild(row(I.team, 'View workspace as', {
          sub: true,
          hint: state.viewAs || null,
          onclick: () => renderPanel('View workspace as', (box) => {
            [['user', 'Standard user'], ['moderator', 'Moderator'], ['admin', 'Admin']].forEach(([r, label]) => {
              box.appendChild(row(effectiveRole() === r ? I.check : null, label, { onclick: () => {
                closePopover();
                state.viewAs = r;
                if (u.role === r || (u.role === 'super_admin' && r === 'admin')) state.viewAs = null;
                paintUser(); buildSidebar();
                navigate(viewAllowed(state.currentView) ? state.currentView : 'overview', { replace: true });
                toast(`Workspace view: ${r}`, 'info');
              } }));
            });
          }),
        }));
      }
      menu.appendChild(sep());
      if (IS_ADMIN_MODE) {
        const consoleBtn = el('a', '', `${svgIcon(I.whatsapp)}<span class="pop-row-label">Back to console</span>`);
        consoleBtn.href = '/app';
        menu.appendChild(consoleBtn);
      }
      const siteBtn = el('a', '', `${svgIcon(I.globe)}<span class="pop-row-label">Back to site</span>`);
      siteBtn.href = '/';
      menu.appendChild(siteBtn);
      menu.appendChild(row(I.logout, 'Sign out', {
        danger: true,
        onclick: async () => {
          closePopover();
          try { await api('/api/logout', { method: 'POST' }); } catch {}
          store.del('whatsapi_user');
          state.user = null;
          state.bootstrap = null;
          location.hash = '';
          showLogin();
        },
      }));
    };

    /* Drill-down: swap the panel inside the SAME popover (no repositioning). */
    function renderPanel(title, build) {
      menu.innerHTML = '';
      menu.appendChild(head(title, renderRoot));
      build(menu);
    }

    renderRoot();
    /* Mobile: the account menu renders as a bottom sheet (never over the
       off-canvas drawer); desktop keeps the anchored popover. */
      const opened = popover(anchor, menu, { alignRight: true, sheet: true });
      setTimeout(() => opened.querySelector('button, a')?.focus(), 0);
  }

  function escPop(s) {
    return escapeHtml(s);
  }

  /* ── Command palette ───────────────────────────────────────────────── */
  let paletteItems = [];
  let paletteCursor = 0;
  function openPalette() {
    document.getElementById('paletteVeil').hidden = false;
    const input = document.getElementById('paletteInput');
    input.value = '';
    input.focus();
    paletteSearch('');
  }
  function closePalette() { document.getElementById('paletteVeil').hidden = true; }

  async function paletteSearch(q) {
    const list = document.getElementById('paletteList');
    q = q.trim().toLowerCase();
    paletteItems = [];
    if (q.startsWith('>')) {
      state.paletteCommands.forEach((c) => {
        if (c.label.toLowerCase().includes(q.slice(1).trim())) paletteItems.push({ label: c.label, kind: 'command', run: c.run, icon: c.icon || I.bolt });
      });
    } else {
      NAV.forEach((g) => g.items.forEach((it) => {
        if (viewAllowed(it.id) && (!q || it.label.toLowerCase().includes(q))) {
          paletteItems.push({ label: it.label, kind: g.group, run: () => navigate(it.id), icon: it.icon });
        }
      }));
      if (!IS_ADMIN_MODE) {
        if (!q || 'whatsapp'.includes(q) || 'instance'.includes(q) || 'chats'.includes(q) || 'app'.includes(q)) {
          paletteItems.push({ label: 'Open instance UI', kind: 'app', icon: I.inbox, run: () => openInstance() });
          paletteItems.push({ label: 'Connect an instance', kind: 'pair', icon: I.plus, run: () => { if (typeof SAAS.openPairing === 'function') SAAS.openPairing(); else openInstance(null, { pair: true }); } });
        }
        if (rank(state.bootstrap?.user?.role || 'user') >= 3 && (!q || 'admin'.includes(q) || 'operator'.includes(q) || 'platform'.includes(q))) {
          paletteItems.push({ label: 'Switch to Admin panel', kind: 'workspace', icon: I.shield, run: () => { window.location.assign('/admin'); } });
        }
      } else if (!q || 'console'.includes(q) || 'messaging'.includes(q) || 'inbox'.includes(q)) {
        paletteItems.push({ label: 'Switch to Console', kind: 'workspace', icon: I.whatsapp, run: () => { window.location.assign('/app'); } });
      }
      if (!IS_ADMIN_MODE && q.length >= 2) {
        const res = await api(`/api/hub/contacts?q=${encodeURIComponent(q)}&per_page=5`);
        if (res.ok) {
          res.data.items.forEach((c) => paletteItems.push({
            label: `${c.name} · ${c.phone}`, kind: 'contact',
            icon: I.contacts,
            run: () => { navigate('contacts').then(() => SAAS.openContactModal?.(c)); },
          }));
        }
      }
    }
    paletteCursor = 0;
    paintPalette(list, q);
  }

  function paintPalette(list, q) {
    list.innerHTML = '';
    if (!paletteItems.length) {
      list.innerHTML = `<div class="palette-empty">Nothing found for “${q}” — try a module name, a contact, or <b>&gt;commands</b></div>`;
      return;
    }
    paletteItems.slice(0, 12).forEach((item, i) => {
      const node = el('div', 'palette-item' + (i === paletteCursor ? ' is-cursor' : ''),
        `<span class="pal-ico">${svgIcon(item.icon)}</span><span class="pal-label">${item.label}</span><span class="kind">${item.kind}</span>`);
      node.addEventListener('click', () => { closePalette(); item.run(); });
      node.addEventListener('mousemove', () => { if (paletteCursor !== i) { paletteCursor = i; paintPalette(list, q); } });
      list.appendChild(node);
    });
    if (paletteItems.length > 12) list.appendChild(el('div', 'palette-empty', `+${paletteItems.length - 12} more…`));
  }

  function paletteKey(ev) {
    const input = document.getElementById('paletteInput');
    const list = document.getElementById('paletteList');
    if (ev.key === 'Escape') { closePalette(); ev.preventDefault(); return; }
    if (ev.key === 'ArrowDown') { paletteCursor = Math.min(paletteCursor + 1, paletteItems.length - 1); paintPalette(list, input.value); ev.preventDefault(); }
    if (ev.key === 'ArrowUp') { paletteCursor = Math.max(paletteCursor - 1, 0); paintPalette(list, input.value); ev.preventDefault(); }
    if (ev.key === 'Enter' && paletteItems[paletteCursor]) { closePalette(); paletteItems[paletteCursor].run(); ev.preventDefault(); }
  }

  /* ── Shared builders (used by views) ───────────────────────────────── */
  function viewHead(title, sub, actionsHtml = '') {
    return `<div class="view-head">
      <div><h2 class="view-title">${title}</h2><p class="view-sub">${sub || ''}</p></div>
      <div class="view-actions">${actionsHtml}</div>
    </div>`;
  }

  function kpiCard(k, valueStr) {
    const deltaHtml = k.delta != null && k.delta !== 0
      ? `<span class="kpi-delta ${k.delta >= 0 ? 'up' : 'down'}">${k.delta >= 0 ? '▲' : '▼'} ${Math.abs(k.delta)}%</span>` : '';
    const sparkHtml = (k.spark && k.spark.length) ? `<span class="kpi-spark" data-spark="${k.spark.join(',')}"></span>` : '';
    return `<div class="kpi" title="${k.hint || ''}">
      <div class="kpi-label">${k.label}</div>
      <div class="kpi-value">${valueStr ?? (k.format === 'money' ? SAASCharts.fmt.moneyCompact(k.value) : SAASCharts.fmt.compact(k.value))}</div>
      <div class="kpi-foot">${deltaHtml}<span class="kpi-hint">${k.hint || ''}</span></div>
      ${sparkHtml}
    </div>`;
  }

  function paintSparks(root) {
    root.querySelectorAll('[data-spark]').forEach((node) => {
      const vals = node.dataset.spark.split(',').map(Number);
      SAASCharts.sparkline(node, vals, { width: 92, height: 26 });
    });
  }

  function chip(text, kind = '') {
    return `<span class="chip ${kind ? 'chip-' + kind : ''}">${text}</span>`;
  }
  function lifecycleChip(lc) {
    return chip(lc, lc === 'customer' ? 'green' : lc === 'prospect' ? 'blue' : lc === 'churned' ? 'red' : 'amber');
  }
  function statusChip(st) {
    const map = { running: 'green', completed: 'blue', active: 'green', paused: 'amber', draft: '', scheduled: 'blue', open: 'amber', pending: 'blue', resolved: 'green', closed: '', approved: 'green', queued: 'amber', sent: 'green', delivered: 'green', read: 'blue', failed: 'red', received: 'blue' };
    return chip(String(st).charAt(0).toUpperCase() + String(st).slice(1), map[st] ?? '');
  }
  function priorityChip(p) {
    return chip(p.charAt(0).toUpperCase() + p.slice(1), p === 'urgent' ? 'red' : p === 'high' ? 'amber' : p === 'low' ? '' : 'blue');
  }

  /* ── Boot ──────────────────────────────────────────────────────────── */
  const views = {};

  const SAAS = {
    state, api, el, svgIcon, escapeHtml, I, toast, modal, closeModal, popover, closePopover,
    confirmBox, promptModal, navigate, rank, can, effectiveRole, viewAllowed, kpiCard, paintSparks,
    viewHead, chip, lifecycleChip, statusChip, priorityChip, store, live, paintInstanceStatus,
    views,
    switchSurface: (surface) => { if (String(surface) === 'wa') openInstance(); }, // legacy compat
    openInstance, goWhatsApp, prefs: { get: (k) => PREFS[k], set: setPref, reset: resetPrefs, defaults: PREF_DEFAULTS },
    registerView(id, def) { views[id] = def; },
    registerCommands(cmds) { state.paletteCommands.push(...cmds); },
    refreshNotifs, refreshInboxBadge,

    async boot() {
      applyPrefs();
      if (store.get('saas_sidebar_collapsed', false)) document.body.classList.add('sidebar-collapsed');

      document.getElementById('loginForm').addEventListener('submit', handleLogin);
      document.getElementById('modalClose').addEventListener('click', () => closeModal());
      document.getElementById('modalVeil').addEventListener('mousedown', (ev) => {
        if (ev.target.id === 'modalVeil') closeModal();
      });
      document.getElementById('userChip').addEventListener('click', (ev) => {
        const btn = ev.currentTarget;
        if (btn.getAttribute('aria-expanded') === 'true') {
          closePopover();
          btn.focus();
          return;
        }
        btn.setAttribute('aria-expanded', 'true');
        openSettingsMenu(btn);
      });
      document.getElementById('topbarSearch').addEventListener('click', openPalette);
      document.getElementById('mobileSearchBtn')?.addEventListener('click', openPalette);
      /* Quick theme toggle (topbar) — one tap dark ⇄ light, syncing the icon
         through the html[data-theme] attribute the CSS already keys on. */
      document.getElementById('themeQuick')?.addEventListener('click', () => {
        const effective = PREFS.theme === 'system'
          ? (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')
          : PREFS.theme;
        setPref('theme', effective === 'dark' ? 'light' : 'dark');
      });
      const collapseBtn = document.getElementById('sidebarCollapse');
      const paintCollapseBtn = () => {
        const collapsed = document.body.classList.contains('sidebar-collapsed');
        collapseBtn.title = collapsed ? 'Expand sidebar' : 'Collapse sidebar';
        collapseBtn.setAttribute('aria-label', collapseBtn.title);
      };
      collapseBtn.addEventListener('click', () => {
        const collapsed = document.body.classList.toggle('sidebar-collapsed');
        store.set('saas_sidebar_collapsed', collapsed);
        paintCollapseBtn();
      });
      paintCollapseBtn();
      document.getElementById('mobileMenu').addEventListener('click', (ev) => {
        const open = document.body.classList.toggle('nav-open');
        ev.currentTarget.setAttribute('aria-expanded', String(open));
        if (open) {
          const bd = el('div', 'nav-backdrop');
          bd.addEventListener('click', closeNavDrawer);
          document.body.appendChild(bd);
        } else {
          document.querySelector('.nav-backdrop')?.remove();
        }
      });
      document.addEventListener('keydown', (ev) => {
        if (ev.key === 'Escape' && document.body.classList.contains('nav-open')) closeNavDrawer();
      });
      document.getElementById('paletteInput').addEventListener('input', (ev) => paletteSearch(ev.target.value));
      document.getElementById('paletteInput').addEventListener('keydown', paletteKey);
      document.getElementById('paletteVeil').addEventListener('mousedown', (ev) => {
        if (ev.target.id === 'paletteVeil') closePalette();
      });

      document.addEventListener('keydown', (ev) => {
        if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'k') {
          ev.preventDefault();
          document.getElementById('paletteVeil').hidden ? openPalette() : closePalette();
        }
        if (ev.altKey && ev.key === '1') {
          ev.preventDefault();
          openInstance();
        }
        if (ev.key === 'Escape') {
          if (!document.getElementById('paletteVeil').hidden) closePalette();
          else if (!document.getElementById('modalVeil').hidden) closeModal();
        }
        if (ev.key === 'Tab' && !document.getElementById('modalVeil').hidden) {
          const box = document.getElementById('modalBox');
          const focusable = [...box.querySelectorAll('a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])')]
            .filter((node) => !node.hidden && node.getClientRects().length);
          if (!focusable.length) {
            ev.preventDefault();
            box.focus();
          } else {
            const first = focusable[0];
            const last = focusable[focusable.length - 1];
            if (ev.shiftKey && document.activeElement === first) { ev.preventDefault(); last.focus(); }
            else if (!ev.shiftKey && document.activeElement === last) { ev.preventDefault(); first.focus(); }
          }
        }
      });

      window.addEventListener('hashchange', () => {
        const raw = location.hash || '';
        const id = aliasView(raw.replace(/^#\//, '').split('?')[0]);
        /* Unknown hash → land on the dashboard instead of silently keeping
           whatever view happened to be rendered last. */
        if (id && !views[id]) { navigate(DEFAULT_VIEW, { replace: true }); return; }
        if (!id || !views[id]) return;
        if (id !== state.currentView) navigate(id);
        // Same view but a new deep-link query (e.g. #/settings?tab=storage):
        // re-render so the view can honor the requested tab/target.
        else if (raw.includes('?')) navigate(id);
      });

      const persisted = store.get('whatsapi_user', null);
      if (persisted?.loginToken) {
        state.user = persisted;
        await enterWorkspace();
      } else {
        showLogin();
      }
    },
  };

  window.SAAS = SAAS;
})();
