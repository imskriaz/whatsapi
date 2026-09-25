/* ═══════════════════════════════════════════════════════════════════════════
   WhatsApi Console — "Connect an instance" pairing modal.
   Pairing lives IN the console (home): a dialog offering QR code or pair
   code, until the instance links (live socket + poll fallback), then handing
   off to the instance UI at /app/instance/:id. No separate QR page, ever.
   ═══════════════════════════════════════════════════════════════════════════ */
(function () {
  'use strict';

  const QR_POLL_MS = 2000;
  const STATUS_POLL_MS = 1500;
  const QR_POLL_MAX = 150; // ~5 minutes of QR polls, then let the status loop own it
  const QR_STALE_MS = 45000; // no new QR for this long (and not connected) → likely expired

  let timers = { qr: null, status: null, tick: null };
  let qrPollCount = 0;
  let pairingSessionId = null;
  let lastQrKey = '';      // qrSequence@qrUpdatedAt of the rendered QR
  let lastQrAt = 0;        // Date.now() of the last received QR (any source)
  let liveCbs = [];        // SAAS.live subscriptions owned by this modal
  let expiredShown = false;

  function clearTimers() {
    (Object.values(timers)).forEach((t) => { clearTimeout(t); clearInterval(t); });
    timers = { qr: null, status: null, tick: null };
  }

  function newSessionId() {
    return `session_${Date.now().toString(36)}_${Math.random().toString(36).substring(2, 8)}`;
  }

  const esc = window.SAAS.escapeHtml;

  /* ── Modal skeleton ────────────────────────────────────────────────── */
  function shellHtml() {
    return `
      <div class="pm">
        <div class="pm-tabs" role="tablist" aria-label="Linking method">
          <button type="button" id="pmTabQr" class="is-on" role="tab" aria-selected="true">${SAAS.svgIcon(SAAS.I.bolt)} QR code</button>
          <button type="button" id="pmTabPhone" role="tab" aria-selected="false">${SAAS.svgIcon(SAAS.I.phone)} Pair code</button>
        </div>

        <div class="pm-pane" id="pmPaneQr">
          <div class="pm-qr" id="pmQr"><div class="pm-qr-loading">${SAAS.svgIcon(SAAS.I.refresh)}<span>Preparing QR code…</span></div></div>
          <div class="pm-qr-meta" id="pmQrMeta" hidden><span class="pm-qr-pulse" aria-hidden="true"></span><span id="pmQrMetaTxt">QR ready</span></div>
          <ol class="pm-steps">
            <li>Open <b>WhatsApp</b> on your phone</li>
            <li><b>Settings</b> → <b>Linked devices</b> → <b>Link a device</b></li>
            <li>Point your phone at the QR code</li>
          </ol>
        </div>

        <div class="pm-pane d-none" id="pmPanePhone">
          <p class="pm-hint">Enter the WhatsApp phone number of the instance you are linking.</p>
          <div class="pm-phone-row">
            <input type="tel" id="pmPhone" class="pm-phone" placeholder="+1 234 567 8900" autocomplete="tel" />
            <button type="button" class="btn btn-primary" id="pmGetCode">Get code</button>
          </div>
          <div id="pmCodeResult"></div>
          <ol class="pm-steps">
            <li>On your phone: <b>Settings</b> → <b>Linked devices</b> → <b>Link a device</b></li>
            <li>Choose <b>Link with phone number instead</b></li>
            <li>Enter the 8-digit code shown here</li>
          </ol>
        </div>

        <div class="pm-status" id="pmStatus" aria-live="polite">
          <span class="pm-status-dot"></span><span id="pmStatusText">Creating a secure instance…</span>
        </div>
      </div>`;
  }

  function setTab(mode) {
    const qr = mode === 'qr';
    const tabQr = document.getElementById('pmTabQr');
    const tabPhone = document.getElementById('pmTabPhone');
    const paneQr = document.getElementById('pmPaneQr');
    const panePhone = document.getElementById('pmPanePhone');
    if (tabQr) { tabQr.classList.toggle('is-on', qr); tabQr.setAttribute('aria-selected', String(qr)); }
    if (tabPhone) { tabPhone.classList.toggle('is-on', !qr); tabPhone.setAttribute('aria-selected', String(!qr)); }
    if (paneQr) paneQr.classList.toggle('d-none', !qr);
    if (panePhone) panePhone.classList.toggle('d-none', qr);
  }

  function setStatus(text, kind = 'busy') {
    const node = document.getElementById('pmStatus');
    const label = document.getElementById('pmStatusText');
    if (node) node.dataset.kind = kind;
    if (label) label.textContent = text;
  }

  /* ── Instance creation + QR polling ────────────────────────────────── */
  async function createInstance() {
    pairingSessionId = newSessionId();
    SAAS.state.pairingSessionId = pairingSessionId;
    setStatus('Creating a secure instance…');
    const res = await SAAS.api(`/api/sessions/${encodeURIComponent(pairingSessionId)}/connect`, {
      method: 'POST',
      body: { metadata: { label: pairingSessionId } },
    });
    if (!res.ok) {
      const upgrade = Number(res.status) === 402 || res.json?.data?.upgradeRequired;
      if (upgrade) {
        setStatus('Instance limit reached for your plan.', 'err');
        const qr = document.getElementById('pmQr');
        if (qr) qr.innerHTML = `<div class="pm-upgrade">
          <b>Plan limit reached</b>
          <p>Upgrade to link more WhatsApp instances, or remove one first.</p>
          <a class="btn btn-primary" href="#/billing" id="pmBilling">See plans</a>
        </div>`;
        const bill = document.getElementById('pmBilling');
        if (bill) bill.addEventListener('click', () => SAAS.closeModal());
      } else {
        setStatus(res.error || 'Could not create the instance. Try again.', 'err');
      }
      return false;
    }
    attachLive();
    startQrTicker();
    scheduleQrPoll(400);
    scheduleStatusPoll(1500);
    return true;
  }

  /* Paint a QR (from poll or socket) into the modal. Re-renders whenever the
     QR actually rotated (new sequence/timestamp), so an expired code never
     lingers on screen. A short re-paint animation makes the refresh visible. */
  function paintQr(qrCode, seq, updatedAt) {
    const box = document.getElementById('pmQr');
    if (!box || !qrCode) return;
    const key = `${seq || 0}@${updatedAt || 0}`;
    if (key === lastQrKey && box.querySelector('img')) return;
    const isNew = !!lastQrKey;
    lastQrKey = key;
    lastQrAt = Date.now();
    expiredShown = false;
    box.innerHTML = '';
    const img = document.createElement('img');
    img.src = qrCode;
    img.alt = 'WhatsApp pairing QR code';
    if (isNew) img.className = 'pm-qr-in';
    box.appendChild(img);
    const meta = document.getElementById('pmQrMeta');
    if (meta) meta.hidden = false;
    setStatus('QR ready — scan it with WhatsApp.', 'ok');
  }

  /* One-second ticker: "updated Xs ago" under the QR + stale detection. */
  function startQrTicker() {
    clearInterval(timers.tick);
    timers.tick = setInterval(() => {
      const txt = document.getElementById('pmQrMetaTxt');
      if (txt && lastQrAt) txt.textContent = `Auto-refreshes · updated ${Math.max(0, Math.round((Date.now() - lastQrAt) / 1000))}s ago`;
      if (lastQrAt && Date.now() - lastQrAt > QR_STALE_MS && !expiredShown) showQrExpired('no-new');
    }, 1000);
  }

  /* The socket stopped rotating QRs (scan window passed) or the session
     dropped — offer an explicit restart instead of a dead code. */
  function showQrExpired(reason) {
    const box = document.getElementById('pmQr');
    if (!box || expiredShown) return;
    expiredShown = true;
    box.innerHTML = `<div class="pm-qr-expired">
      ${SAAS.svgIcon(SAAS.I.refresh)}
      <b>QR code expired</b>
      <small>${reason === 'closed' ? 'The linking session closed before the code was scanned.' : 'The code was not scanned in time.'}</small>
      <button type="button" class="btn btn-primary btn-sm" id="pmNewQr">Get a new QR code</button>
    </div>`;
    setStatus('QR expired — request a new one.', 'err');
    document.getElementById('pmNewQr')?.addEventListener('click', async () => {
      const btn = document.getElementById('pmNewQr');
      if (btn) { btn.disabled = true; btn.textContent = 'Restarting…'; }
      const res = await SAAS.api(`/api/sessions/${encodeURIComponent(pairingSessionId)}/connect`, {
        method: 'POST',
        body: { metadata: { label: pairingSessionId } },
      });
      if (res.ok) {
        expiredShown = false;
        lastQrKey = '';
        lastQrAt = 0;
        const meta = document.getElementById('pmQrMeta');
        if (meta) meta.hidden = true;
        box.innerHTML = `<div class="pm-qr-loading">${SAAS.svgIcon(SAAS.I.refresh)}<span>Preparing a fresh QR code…</span></div>`;
        setStatus('Requesting a new QR code…');
        qrPollCount = 0;
        scheduleQrPoll(600);
      } else {
        setStatus(res.error || 'Could not restart pairing. Close and try again.', 'err');
      }
    });
  }

  function scheduleQrPoll(delay = QR_POLL_MS) {
    clearTimeout(timers.qr);
    timers.qr = setTimeout(pollQr, delay);
  }

  async function pollQr() {
    if (!pairingSessionId) return;
    if (qrPollCount >= QR_POLL_MAX) return; // stop refreshing; status loop continues
    qrPollCount += 1;
    try {
      const res = await SAAS.api(`/api/sessions/${encodeURIComponent(pairingSessionId)}/qr?_=${Date.now()}`);
      if (res.ok && res.data) {
        const st = String(res.data.status || '').toLowerCase();
        if (res.data.qrCode) {
          paintQr(res.data.qrCode, res.data.qrSequence, res.data.qrUpdatedAt);
        } else if (['disconnected', 'close', 'logged_out', 'conflict'].includes(st) && !expiredShown) {
          showQrExpired('closed');
        }
      }
    } catch {}
    scheduleQrPoll();
  }

  function scheduleStatusPoll(delay = STATUS_POLL_MS) {
    clearTimeout(timers.status);
    timers.status = setTimeout(pollStatus, delay);
  }

  async function pollStatus() {
    if (!pairingSessionId) return;
    let connected = false;
    let phone = '';
    let status = '';
    try {
      const res = await SAAS.api('/api/sessions');
      if (res.ok) {
        const s = (res.data || []).find((x) => x.sessionId === pairingSessionId);
        if (s) {
          const st = String(s.status || s.connectionStatus || '').toLowerCase();
          status = st;
          connected = st === 'connected' || s.isConnected === true;
          phone = s.phoneNumber || s.phone || '';
        } else if (qrPollCount > 2) {
          // Session vanished (deleted elsewhere) — stop polling quietly.
          setStatus('This pairing was cancelled.', 'err');
          return;
        }
      }
    } catch {}
    if (connected) {
      onLinked(phone);
      return;
    }
    if (['logged_out', 'conflict'].includes(status) && !expiredShown && !lastQrAt) {
      setStatus('This number is linked elsewhere. Re-link it from the instance.', 'err');
      return;
    }
    scheduleStatusPoll();
  }

  function onLinked(phone) {
    clearTimers();
    detachLive();
    SAAS.state.pairingSessionId = null;
    const body = document.getElementById('modalBody');
    if (!body) return;
    const sid = pairingSessionId;
    body.innerHTML = `
      <div class="pm pm-success">
        <div class="pm-success-ico">${SAAS.svgIcon(SAAS.I.check)}</div>
        <b>Instance connected</b>
        ${phone ? `<span class="pm-success-phone">${esc(phone)}</span>` : ''}
        <p class="pm-hint">Your WhatsApp number is linked. Open its own UI to start messaging.</p>
        <button type="button" class="btn btn-primary" id="pmOpen">${SAAS.svgIcon(SAAS.I.arrowRight)} Open instance</button>
      </div>`;
    document.getElementById('pmOpen')?.addEventListener('click', () => {
      SAAS.closeModal(false);
      SAAS.openInstance(sid);
    });
    // Refresh data-driven views so the new instance shows up immediately.
    const cur = SAAS.state.currentView;
    if (cur && SAAS.views[cur]?.refresh) SAAS.views[cur].refresh();
    SAAS.refreshNotifs?.();
  }

  /* ── Pair-code flow ────────────────────────────────────────────────── */
  async function requestCode() {
    const inp = document.getElementById('pmPhone');
    const out = document.getElementById('pmCodeResult');
    const btn = document.getElementById('pmGetCode');
    if (!inp || !out || !pairingSessionId) return;
    const phone = inp.value.trim().replace(/\s+/g, '');
    if (!phone) {
      out.className = 'pm-err';
      out.textContent = 'Please enter your phone number.';
      return;
    }
    if (btn) { btn.disabled = true; btn.textContent = 'Getting code…'; }
    out.className = '';
    out.textContent = '';
    const res = await SAAS.api(`/api/sessions/${encodeURIComponent(pairingSessionId)}/pairing-code`, {
      method: 'POST',
      body: { phoneNumber: phone },
    });
    if (btn) { btn.disabled = false; btn.textContent = 'Get code'; }
    if (res.ok && res.data?.code) {
      out.className = 'pm-code';
      out.innerHTML = `<div class="pm-code-value">${esc(res.data.code)}</div>
        <small>Enter this code on your phone — it stays valid for a few minutes.</small>`;
      setStatus('Pair code ready — enter it on your phone.', 'ok');
    } else {
      out.className = 'pm-err';
      out.textContent = res.error || 'Could not get a pairing code. Try again.';
    }
  }

  /* ── Live socket: instant QR rotation + instant "connected" ───────── */
  function attachLive() {
    const live = SAAS.live;
    if (!live?.on) return; // older shell — polling still covers everything
    live.ensure(pairingSessionId);
    const onStatus = (p) => {
      if (p?.sessionId !== pairingSessionId) return;
      const st = String(p?.status || '').toLowerCase();
      if (st === 'connected' || st === 'open') onLinked(p.phoneNumber || p.phone || '');
      else if (['disconnected', 'close', 'logged_out', 'conflict'].includes(st) && lastQrAt && !expiredShown) showQrExpired('closed');
    };
    const onQr = (p) => {
      if (p?.sessionId !== pairingSessionId || !p?.qrCode) return;
      paintQr(p.qrCode, p.qrSequence, p.qrUpdatedAt);
    };
    live.on('connection.update', onStatus);
    live.on('qr', onQr);
    liveCbs.push(['connection.update', onStatus], ['qr', onQr]);
  }

  function detachLive() {
    const live = SAAS.live;
    if (!live?.off) { liveCbs = []; return; }
    liveCbs.forEach(([ev, cb]) => live.off(ev, cb));
    liveCbs = [];
  }

  /* ── Public entry point ────────────────────────────────────────────── */
  function openPairing() {
    clearTimers();
    detachLive();
    qrPollCount = 0;
    pairingSessionId = null;
    lastQrKey = '';
    lastQrAt = 0;
    expiredShown = false;
    SAAS.state.pairingSessionId = null;
    SAAS.modal({
      title: 'Connect an instance',
      body: shellHtml(),
      onClose: () => { clearTimers(); detachLive(); pairingSessionId = null; SAAS.state.pairingSessionId = null; },
    });
    document.getElementById('pmTabQr')?.addEventListener('click', () => setTab('qr'));
    document.getElementById('pmTabPhone')?.addEventListener('click', () => setTab('phone'));
    document.getElementById('pmGetCode')?.addEventListener('click', requestCode);
    document.getElementById('pmPhone')?.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') { ev.preventDefault(); requestCode(); }
    });
    createInstance();
  }

  /* Exported on first boot (saas.js falls back to /app/instance?pair=1). */
  if (window.SAAS) {
    window.SAAS.openPairing = openPairing;
    window.SAAS.registerCommands?.([
      { label: 'Connect an instance', icon: window.SAAS.I?.plus, run: openPairing },
    ]);
  }
})();
