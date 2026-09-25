const express = require('express');
const cors = require('cors');
const path = require('path');
const compression = require('compression');
const { isProduction, installSecurityGuards, resolveCorsOrigin } = require('../core/security-config');

function registerServerShell(app, { rootDir, corsOrigin } = {}) {
  app.engine('html', require('ejs').__express);
  app.set('view engine', 'html');
  app.set('views', path.join(rootDir, 'dashboard'));
  // Templates are static files; cache their compiled functions in every
  // environment so the first page render does not recompile on each request.
  app.set('view cache', true);

  installSecurityGuards(app);
  app.use(cors({ origin: resolveCorsOrigin(corsOrigin) }));
  // Compress JSON and text assets once; leave live event streams and media uncompressed.
  app.use(compression({
    threshold: 512,
    filter: (req, res) => {
      if (req.headers['x-no-compression']) return false;
      const type = String(res.getHeader('Content-Type') || '');
      if (type.includes('text/event-stream')) return false;
      if (/^(image\/|video\/|audio\/)/i.test(type)) return false;
      if (/\.(png|jpe?g|gif|webp|avif|mp4|webm|mov|mkv|ogg|mp3|wav|zip)$/i.test(req.path)) return false;
      return compression.filter(req, res);
    },
  }));
  app.use(express.json({ limit: process.env.JSON_BODY_LIMIT || '25mb' }));
  app.use(express.urlencoded({ extended: true, limit: process.env.JSON_BODY_LIMIT || '25mb' }));

  app.use((err, req, res, next) => {
    const isBodyParseSyntaxError = err instanceof SyntaxError && err.status === 400 && 'body' in err;
    if (isBodyParseSyntaxError) {
      return res.status(400).json({
        success: false,
        message: 'Malformed JSON body',
      });
    }
    return next(err);
  });

  app.get('/automation', (_req, res) => {
    res.sendFile(path.join(rootDir, 'automation', 'index.html'));
  });
  app.use('/automation', express.static(path.join(rootDir, 'automation'), {
    setHeaders: setVersionedAssetCache,
  }));
  app.use('/app', express.static(path.join(rootDir, 'dashboard'), {
    redirect: false,
    setHeaders: setVersionedAssetCache,
  }));
  app.use(express.static(path.join(rootDir, 'public'), {
    setHeaders: (res, filePath) => {
      if (/\.(png|jpe?g|gif|webp|avif|mp4|webm|mov|mkv|ogg|mp3|wav|pdf)$/i.test(filePath)) {
        res.setHeader('Cache-Control', 'public, max-age=86400');
      } else if (/vendor\//.test(filePath)) {
        // vendored libs are content-stable — long immutable cache
        res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      } else {
        setVersionedAssetCache(res, filePath);
      }
    },
  }));
  app.get('/sw.js', (_req, res) => {
    res.setHeader('Service-Worker-Allowed', '/');
    res.sendFile(path.join(rootDir, 'public', 'sw.js'));
  });
}

function setVersionedAssetCache(res, filePath) {
  // JS/CSS assets are cache-busted via ?v= query strings — safe to cache hard.
  if (/\.(js|css|svg|woff2?)$/i.test(filePath)) {
    res.setHeader('Cache-Control', 'public, max-age=604800');
  }
}

function registerDefaultHttpHandlers(app) {
  app.use((req, res) => {
    res.status(404).json({
      success: false,
      message: 'Route not found',
    });
  });

  app.use((err, req, res, next) => {
    console.error(err.stack);
    res.status(500).json({
      success: false,
      message: 'Internal Server Error',
    });
  });
}

module.exports = {
  registerServerShell,
  registerDefaultHttpHandlers,
};
