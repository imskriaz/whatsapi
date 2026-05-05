function registerAppShellRoutes(app, { getDb } = {}) {
  function publicMagicLinkLabel(row) {
    const type = String(row?.resource_type || '').trim().toLowerCase();
    if (type === 'group') return 'Shared Group';
    if (type === 'community') return 'Shared Community';
    if (type === 'channel' || type === 'newsletter') return 'Shared Channel';
    if (type === 'url') return 'Shared URL';
    return 'Shared Workspace';
  }

  function renderApp(req, res) {
    const db = typeof getDb === 'function' ? getDb() : null;
    const token = req.query.token;
    const utoken = req.query.utoken;
    const inviteToken = req.query.invite || req.query.registrationInvite || req.query.registerToken || null;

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
        try {
          db.prepare('UPDATE magic_links SET used_count = used_count + 1 WHERE token = ?').run(token);
        } catch {}
        return res.render('app', {
          magicMode: true,
          magicSessionId: row.session_id,
          magicLabel: row.role === 'public' ? publicMagicLinkLabel(row) : (row.label || row.session_id),
          magicToken: token,
          magicRole: row.role || 'viewer',
          magicResourceType: row.resource_type || null,
          magicResourceId: row.resource_id || null,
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

  app.get('/dashboard', (_req, res) => res.redirect('/'));
  app.get('/', renderApp);
  app.get('/app', renderApp);
}

module.exports = {
  registerAppShellRoutes,
};
