const Access = require('../core/access');

function registerAppShellRoutes(app, { getDb } = {}) {
  function publicMagicLinkLabel(row) {
    const type = String(row?.resource_type || '').trim().toLowerCase();
    if (type === 'group') return 'Shared Group';
    if (type === 'community') return 'Shared Community';
    if (type === 'channel' || type === 'newsletter') return 'Shared Channel';
    if (type === 'url') return 'Shared URL';
    return 'Shared Workspace';
  }

  function isShortSessionLinkUsable(row, now) {
    if (!row) return false;
    if (row.expires_at && row.expires_at <= now) return false;
    // One-time links become unusable after the FIRST use (used_count >= 1).
    // The old `> 1` check combined with the guarded increment meant a
    // "one-time" link stayed usable forever.
    if (Number(row.one_time ?? 1) && Number(row.used_count || 0) >= 1) return false;
    return true;
  }

  function hasAppQuery(req) {
    // Deep links (?screen=…&chat=…) and all magic/link tokens keep targeting the
    // classic WhatsApp app so existing notifications & shared links never break.
    return Boolean(
      req.query.token
        || req.query.stoken
        || req.query.utoken
        || req.query.invite
        || req.query.registrationInvite
        || req.query.registerToken
        || req.query.screen
        || req.query.overlay
        || req.query.chat
    );
  }

  function renderSaas(_req, res) {
    res.set({
      'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate, private',
      Pragma: 'no-cache',
      Expires: '0',
    });
    return res.render('saas', { adminMode: false });
  }

  function renderLanding(_req, res) {
    res.set({
      'Cache-Control': 'public, max-age=300',
      Vary: 'Accept-Encoding',
    });
    return res.render('landing');
  }

  /* /admin serves the operator shell — same no-store contract as the console
     so the login gate + role checks always run client-side on fresh HTML. */
  function renderAdmin(_req, res) {
    res.set({
      'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate, private',
      Pragma: 'no-cache',
      Expires: '0',
    });
    return res.render('admin', { adminMode: true });
  }

  /* /app/instance/:id is the canonical WhatsApp instance UI — one URL per
     instance. The console (/app) is the home page; each instance opens as its
     own UI. Legacy deep links (/app/classic, /device/:id, /app?token=…,
     /?session=…) redirect here so existing links never break. */
  function redirectInstance(req, res) {
    const params = new URLSearchParams();
    Object.entries(req.query || {}).forEach(([key, value]) => {
      if (value === undefined || value === null) return;
      (Array.isArray(value) ? value : [value]).forEach((v) => params.append(key, String(v)));
    });
    let target = '/app/instance';
    const pathId = (req.params && req.params.id) ? String(req.params.id) : '';
    let sid = pathId || params.get('session');
    if (sid) {
      params.delete('session');
      target = `/app/instance/${encodeURIComponent(sid)}`;
    }
    const qs = params.toString();
    return res.redirect(302, qs ? `${target}?${qs}` : target);
  }

  function renderApp(req, res) {
    const db = typeof getDb === 'function' ? getDb() : null;
    const token = req.query.token;
    const stoken = req.query.stoken;
    const utoken = req.query.utoken;
    const inviteToken = req.query.invite || req.query.registrationInvite || req.query.registerToken || null;
    const instanceSessionId = (req.params && req.params.id) ? String(req.params.id) : null;

    res.set({
      'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate, private',
      Pragma: 'no-cache',
      Expires: '0',
      Vary: 'Accept-Encoding, Cookie, Authorization, X-User-Token, X-Session-Token, X-Magic-Token',
    });

    if (utoken && db) {
      return res.render('app', {
        magicMode: false,
        magicSessionId: null,
        magicLabel: null,
        magicToken: null,
        magicRole: null,
        magicResourceType: null,
        magicResourceId: null,
        utokenMode: true,
        utoken,
        registrationInviteToken: null,
        instanceSessionId,
      });
    }

    if (token && db) {
      const now = Date.now();
      const row = db.prepare('SELECT * FROM magic_links WHERE token = ?').get(token);
      if (row && (!row.expires_at || row.expires_at > now)) {
        // Atomic claim: the guard lives inside the UPDATE so two concurrent
        // first loads cannot both consume the last use (check-then-increment
        // race). changes === 0 means the link is exhausted.
        let claimed = false;
        try {
          const result = db.prepare(
            'UPDATE magic_links SET used_count = COALESCE(used_count, 0) + 1 WHERE token = ? AND (max_uses = 0 OR COALESCE(used_count, 0) < max_uses)'
          ).run(token);
          claimed = result.changes === 1;
        } catch {}
        if (claimed) {
          const role = Access.normalizeMagicLinkRole(row.role || 'viewer');
          return res.render('app', {
            magicMode: true,
            magicSessionId: row.session_id,
            magicLabel: role === 'public' ? publicMagicLinkLabel(row) : (row.label || row.session_id),
            magicToken: token,
            magicRole: role,
            magicResourceType: row.resource_type || null,
            magicResourceId: row.resource_id || null,
            utokenMode: false,
            utoken: null,
            registrationInviteToken: null,
            instanceSessionId,
          });
        }
      }
    }

    if (stoken && db) {
      const now = Date.now();
      const row = db.prepare('SELECT token, session_id, expires_at, used_count, one_time, label, role FROM session_links WHERE token = ?').get(stoken);
      if (isShortSessionLinkUsable(row, now)) {
        // Atomic single-shot claim: exactly one render ever consumes a
        // one-time link (concurrent first loads cannot both win).
        let allowRender = true;
        if (Number(row.one_time ?? 1)) {
          try {
            const claim = db.prepare(
              'UPDATE session_links SET used_count = COALESCE(used_count, 0) + 1 WHERE token = ? AND COALESCE(used_count, 0) < 1'
            ).run(stoken);
            allowRender = claim.changes === 1;
          } catch {
            allowRender = false;
          }
        }
        if (allowRender) {
          const role = Access.normalizeMagicLinkRole(row.role || 'viewer');
          return res.render('app', {
            magicMode: true,
            magicSessionId: row.session_id,
            magicLabel: row.label || row.session_id,
            magicToken: stoken,
            magicRole: role,
            magicResourceType: null,
            magicResourceId: null,
            utokenMode: false,
            utoken: null,
            registrationInviteToken: null,
            instanceSessionId,
          });
        }
        // Claim lost (or DB write failed): fall through to the default
        // non-magic render so the client lands on the auth screen.
      }
    }

    return res.render('app', {
      magicMode: false,
      magicSessionId: null,
      magicLabel: null,
      magicToken: null,
      magicRole: null,
      magicResourceType: null,
      magicResourceId: null,
      utokenMode: false,
      utoken: null,
      registrationInviteToken: inviteToken ? String(inviteToken) : null,
      instanceSessionId,
    });
  }

  app.get('/dashboard', (_req, res) => res.redirect('/app'));
  /* The ADMIN PANEL — same shell and design system as the console (/app),
     scoped to operator surfaces: platform dashboard, team, storage, billing,
     API & plugin, webhooks and integrations. Views are hash-routed (#/team…)
     and every admin view is role-gated (rank >= 3) in the shell + per API. */
  app.get('/admin', renderAdmin);
  app.get('/admin/:view', renderAdmin);
  // App deep links at the site root keep working — they redirect into /app/instance.
  app.get('/', (req, res) => ((hasAppQuery(req) || req.query.session) ? redirectInstance(req, res) : renderLanding(req, res)));
  // /app is the CONSOLE — the home page where every instance is managed.
  // It always renders the console shell: the console is home, and the WhatsApp
  // web UI is a feature opened per instance. App-style query params (deep
  // links, magic/link tokens, ?session=) still redirect to the instance UI so
  // old links never break.
  app.get('/app', (req, res) => ((hasAppQuery(req) || req.query.session) ? redirectInstance(req, res) : renderSaas(req, res)));
  // The WhatsApp instance UI: one URL per instance, a feature of the console.
  // Bare /app/instance restores the last-used instance or shows the connect
  // screen (pairing happens in a modal — QR or pair code — never a page).
  app.get('/app/instance', renderApp);
  app.get('/app/instance/', renderApp);
  app.get('/app/instance/:id', renderApp);
  // Legacy WhatsApp client routes → /app/instance/:id (session param becomes the path).
  app.get('/app/classic', redirectInstance);
  app.get('/app/classic/', redirectInstance);
  app.get('/app/classic/:id', redirectInstance);
  // Legacy /device routes → /app/instance/:id.
  app.get('/device', redirectInstance);
  app.get('/device/', redirectInstance);
  app.get('/device/:id', redirectInstance);
}

module.exports = {
  registerAppShellRoutes,
};
