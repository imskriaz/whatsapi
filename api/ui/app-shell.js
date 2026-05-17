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
    if (Number(row.one_time ?? 1) && Number(row.used_count || 0) > 1) return false;
    return true;
  }

  function hasAppQuery(req) {
    return Boolean(
      req.query.token
        || req.query.stoken
        || req.query.utoken
        || req.query.invite
        || req.query.registrationInvite
        || req.query.registerToken
    );
  }

  function renderLanding(_req, res) {
    res.set({
      'Cache-Control': 'public, max-age=300',
      Vary: 'Accept-Encoding',
    });
    return res.render('landing');
  }

  function renderApp(req, res) {
    const db = typeof getDb === 'function' ? getDb() : null;
    const token = req.query.token;
    const stoken = req.query.stoken;
    const utoken = req.query.utoken;
    const inviteToken = req.query.invite || req.query.registrationInvite || req.query.registerToken || null;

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
      });
    }

    if (token && db) {
      const now = Date.now();
      const row = db.prepare('SELECT * FROM magic_links WHERE token = ?').get(token);
      if (row && (!row.expires_at || row.expires_at > now) && (row.max_uses === 0 || row.used_count < row.max_uses)) {
        const role = Access.normalizeMagicLinkRole(row.role || 'viewer');
        try {
          db.prepare('UPDATE magic_links SET used_count = used_count + 1 WHERE token = ?').run(token);
        } catch {}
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
        });
      }
    }

    if (stoken && db) {
      const now = Date.now();
      const row = db.prepare('SELECT token, session_id, expires_at, used_count, one_time, label, role FROM session_links WHERE token = ?').get(stoken);
      if (isShortSessionLinkUsable(row, now)) {
        const role = Access.normalizeMagicLinkRole(row.role || 'viewer');
        if (Number(row.one_time ?? 1) && Number(row.used_count || 0) < 1) {
          try {
            db.prepare('UPDATE session_links SET used_count = COALESCE(used_count, 0) + 1 WHERE token = ?').run(stoken);
          } catch {}
        }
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
        });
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
    });
  }

  app.get('/dashboard', (_req, res) => res.redirect('/app'));
  app.get('/', (req, res) => (hasAppQuery(req) ? renderApp(req, res) : renderLanding(req, res)));
  app.get('/app', renderApp);
}

module.exports = {
  registerAppShellRoutes,
};
