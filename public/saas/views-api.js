/* ═══ Views: API explorer — the try-it console, moved from the instance UI ═══
   Reads the live OpenAPI catalog (/api-docs.json), groups every endpoint,
   and runs requests with the logged-in session token — same capability the
   instance UI's Tools → API Explorer had, now living in the console. */

(function () {
  'use strict';
  const { el, svgIcon, escapeHtml: escHtml, I, toast, viewHead } = window.SAAS;

  const METHOD_CLASS = { GET: 'm-get', POST: 'm-post', PUT: 'm-put', PATCH: 'm-patch', DELETE: 'm-delete' };
  let catalog = null; // cached endpoint list
  let selected = null;

  async function loadCatalog() {
    const res = await fetch('/api-docs.json', { cache: 'no-store' });
    if (!res.ok) throw new Error(`API docs failed with ${res.status}`);
    const docs = await res.json();
    const categories = Array.isArray(docs['x-api-categories']) && docs['x-api-categories'].length
      ? docs['x-api-categories']
      : [];
    const categoryByGroup = new Map(categories.flatMap((cat) => (cat.groups || []).map((group) => [group, cat.label])));
    const endpoints = [];
    const methods = new Set(['get', 'post', 'put', 'patch', 'delete']);
    Object.entries(docs.paths || {}).forEach(([path, pathItem]) => {
      Object.entries(pathItem || {}).forEach(([methodLower, operation]) => {
        if (!methods.has(methodLower) || !operation) return;
        const method = methodLower.toUpperCase();
        const group = operation['x-group'] || operation.tags?.[0] || 'Other';
        const bodyExample = operation.requestBody?.content?.['application/json']?.example;
        endpoints.push({
          group,
          categoryLabel: categoryByGroup.get(group) || '',
          label: operation['x-endpoint-label'] || `${method} ${String(path).replace(/^\/api/, '') || '/'}`,
          method,
          path,
          body: (method === 'GET' || method === 'DELETE')
            ? null
            : (bodyExample && typeof bodyExample === 'object' ? bodyExample : {}),
          help: operation.summary || operation.description || '',
        });
      });
    });
    endpoints.sort((a, b) => (
      a.group === b.group
        ? String(a.path).localeCompare(String(b.path)) || String(a.method).localeCompare(String(b.method))
        : String(a.group).localeCompare(String(b.group))
    ));
    return endpoints;
  }

  async function renderApiExplorer(root) {
    root.innerHTML = viewHead('API explorer', 'The full WhatsApp + hub API, live from this server — pick an endpoint, fill the blanks, send it. Requests run with your logged-in session; API keys for external calls live in Settings → API.',
      `<a class="btn" href="/api-docs" target="_blank" rel="noopener" title="Open the full Swagger documentation">${svgIcon(I.note)} Swagger docs</a>`) +
      '<div class="card empty apiex-empty">' +
      `<div class="skeleton-row skeleton" style="width:260px"></div><div class="skeleton-row skeleton" style="width:180px"></div>` +
      '</div>';
    if (!catalog) {
      try {
        catalog = await loadCatalog();
      } catch (err) {
        root.innerHTML = viewHead('API explorer', 'The try-it console for every endpoint on this server.') +
          `<div class="card empty">${svgIcon(I.warn)}<strong>Could not load the API catalog</strong>${escHtml(err?.message || String(err))}</div>`;
        return;
      }
    }
    root.innerHTML = viewHead('API explorer', 'The full WhatsApp + hub API, live from this server — pick an endpoint, fill the blanks, send it. Requests run with your logged-in session; API keys for external calls live in Settings → API.',
      `<a class="btn" href="/api-docs" target="_blank" rel="noopener" title="Open the full Swagger documentation">${svgIcon(I.note)} Swagger docs</a>`) + `
      <div class="apiex-wrap">
        <div class="apiex-side">
          <div class="card" style="padding:10px;margin:0;">
            <input class="input" id="axQ" placeholder="Search ${catalog.length} endpoints…" style="width:100%;">
          </div>
          <div class="card" style="padding:8px;margin:0;overflow:hidden;">
            <div class="apiex-list" id="axList"></div>
          </div>
        </div>
        <div class="card apiex-runner" id="axRunner" style="padding:16px;">
          <div class="card empty apiex-empty" style="border:0">${svgIcon(I.bolt)}<strong>Pick an endpoint</strong><small>Choose one on the left to build and send a request.</small></div>
        </div>
      </div>`;

    const list = root.querySelector('#axList');
    const search = root.querySelector('#axQ');

    function paintList(q = '') {
      const needle = q.trim().toLowerCase();
      list.innerHTML = '';
      let lastGroup = null;
      catalog.forEach((ep) => {
        if (needle) {
          const hay = `${ep.group} ${ep.categoryLabel} ${ep.method} ${ep.path} ${ep.label} ${ep.help}`.toLowerCase();
          if (!hay.includes(needle)) return;
        }
        if (ep.group !== lastGroup) {
          lastGroup = ep.group;
          const g = el('div', 'apiex-group', ep.categoryLabel ? `${ep.group} · ${ep.categoryLabel}` : ep.group);
          list.appendChild(g);
        }
        const btn = el('button', 'apiex-ep' + (selected === ep ? ' is-on' : ''));
        btn.type = 'button';
        btn.innerHTML = `<span class="apiex-m ${METHOD_CLASS[ep.method] || 'm-get'}">${ep.method}</span>` +
          `<span class="apiex-path">${escHtml(String(ep.path).replace(/^\/api/, ''))}</span>`;
        btn.title = `${ep.method} ${ep.path}\n${ep.help || ''}`;
        btn.addEventListener('click', () => selectEndpoint(ep, root));
        list.appendChild(btn);
      });
      if (!list.children.length) {
        list.innerHTML = `<div class="list-end">No endpoint matches “${escHtml(q)}”</div>`;
      }
    }

    search.addEventListener('input', () => paintList(search.value));
    paintList();
  }

  function selectEndpoint(ep, root) {
    selected = ep;
    const runner = root.querySelector('#axRunner');
    if (!runner) return;
    // Refresh the highlighted row in the list.
    root.querySelectorAll('.apiex-ep').forEach((b) => {
      b.classList.toggle('is-on', b.querySelector('.apiex-path')?.textContent === String(ep.path).replace(/^\/api/, ''));
    });
    runner.innerHTML = `
      <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
        <span class="apiex-m ${METHOD_CLASS[ep.method] || 'm-get'}" style="font-size:11px;padding:3px 8px;">${ep.method}</span>
        <strong style="font-size:13.5px;">${escHtml(ep.label)}</strong>
        <a class="btn btn-sm" style="margin-left:auto" href="/api-docs" target="_blank" rel="noopener" title="Full documentation for this endpoint">${svgIcon(I.info)} Docs</a>
      </div>
      ${ep.help ? `<p class="cell-soft" style="margin:8px 0 0;font-size:12px;">${escHtml(ep.help)}</p>` : ''}
      <div class="apiex-req" style="margin-top:14px;">
        <input class="input" id="axPath" value="${escHtml(ep.path)}" spellcheck="false" style="flex:1;min-width:260px;" title="Request path — replace {placeholders} with real values">
      </div>
      ${ep.body != null ? `
        <label class="field" style="margin-top:12px;">
          <span>JSON body</span>
          <textarea id="axBody" class="mono" spellcheck="false" style="min-height:120px;font-size:12px;">${escHtml(JSON.stringify(ep.body, null, 2))}</textarea>
        </label>` : ''}
      <div style="display:flex;gap:9px;align-items:center;">
        <button class="btn btn-primary" id="axSend">${svgIcon(I.send)} Send</button>
        <span class="list-count" id="axTime"></span>
      </div>
      <div id="axResWrap" style="margin-top:14px;display:none;">
        <div style="display:flex;align-items:center;gap:10px;margin-bottom:8px;">
          <strong id="axStatus" style="font-size:13px;"></strong>
          <button class="btn btn-sm" id="axCopy" title="Copy the response body">${svgIcon(I.copy)} Copy</button>
        </div>
        <pre class="code-block apiex-res" id="axRes"></pre>
      </div>`;

    runner.querySelector('#axSend').addEventListener('click', async () => {
      const pathInp = runner.querySelector('#axPath');
      const bodyEl = runner.querySelector('#axBody');
      const sendBtn = runner.querySelector('#axSend');
      const timeEl = runner.querySelector('#axTime');
      const resWrap = runner.querySelector('#axResWrap');
      const resEl = runner.querySelector('#axRes');
      const statusEl = runner.querySelector('#axStatus');
      let path = String(pathInp.value || '').trim();
      if (!path) return toast('Path is required', 'err');
      if (!path.startsWith('/')) path = '/' + path;
      let bodyText = null;
      if (ep.body != null) {
        bodyText = String(bodyEl.value || '').trim();
        if (bodyText) {
          try { JSON.parse(bodyText); } catch { return toast('JSON body is not valid JSON', 'err'); }
        }
      }
      sendBtn.disabled = true;
      timeEl.textContent = 'sending…';
      const t0 = performance.now();
      try {
        const headers = { 'X-Session-Token': (window.SAAS.state.user?.loginToken || '') };
        if (bodyText) headers['Content-Type'] = 'application/json';
        const res = await fetch(path, {
          method: ep.method,
          headers,
          cache: 'no-store',
          body: bodyText || undefined,
        });
        const ms = Math.round(performance.now() - t0);
        timeEl.textContent = `${ms} ms`;
        const text = await res.text();
        let pretty = text;
        try { pretty = JSON.stringify(JSON.parse(text), null, 2); } catch {}
        resWrap.style.display = '';
        statusEl.textContent = `HTTP ${res.status} ${res.statusText || ''}`.trim();
        statusEl.style.color = res.ok ? 'var(--green-bright)' : 'var(--red)';
        resEl.textContent = pretty || '(empty response body)';
        runner.querySelector('#axCopy').onclick = async () => {
          try { await navigator.clipboard.writeText(pretty); toast('Response copied'); } catch { toast('Copy failed', 'err'); }
        };
      } catch (err2) {
        timeEl.textContent = '';
        resWrap.style.display = '';
        statusEl.textContent = 'Network error';
        statusEl.style.color = 'var(--red)';
        resEl.textContent = String(err2?.message || err2);
      } finally {
        sendBtn.disabled = false;
      }
    });
  }

  window.SAAS.registerView('api-explorer', { label: 'API explorer', render: renderApiExplorer });
})();
