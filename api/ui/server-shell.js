const express = require('express');
const cors = require('cors');
const path = require('path');
const { installSecurityGuards, resolveCorsOrigin } = require('../core/security-config');

function registerServerShell(app, { rootDir, corsOrigin } = {}) {
  app.engine('html', require('ejs').__express);
  app.set('view engine', 'html');
  app.set('views', path.join(rootDir, 'dashboard'));

  installSecurityGuards(app);
  app.use(cors({ origin: resolveCorsOrigin(corsOrigin) }));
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
  app.use('/automation', express.static(path.join(rootDir, 'automation')));
  app.use('/app', express.static(path.join(rootDir, 'dashboard')));
  app.use(express.static(path.join(rootDir, 'public'), {
    setHeaders: (res, filePath) => {
      if (/\.(png|jpe?g|gif|webp|avif|mp4|webm|mov|mkv|ogg|mp3|wav|pdf)$/i.test(filePath)) {
        res.setHeader('Cache-Control', 'public, max-age=86400');
      }
    },
  }));
  app.get('/sw.js', (_req, res) => {
    res.setHeader('Service-Worker-Allowed', '/');
    res.sendFile(path.join(rootDir, 'public', 'sw.js'));
  });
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
