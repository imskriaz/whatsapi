function registerDocsRoutes(app, options = {}) {
  const swaggerUiOptions = options.swaggerUiOptions || {
    customCss: `
        .swagger-ui .topbar { display: none }
        .swagger-ui .info { margin: 20px 0 }
        .swagger-ui .info .title { color: #25D366 }
    `,
    customSiteTitle: 'WhatsApi - Documentation',
    customfavIcon: '/media/favicon.ico',
  };

  let swaggerUi = null;
  let swaggerSpec = null;

  function getSwaggerSpec() {
    if (!swaggerSpec) {
      swaggerSpec = require('../core/swagger');
    }
    return swaggerSpec;
  }

  function getSwaggerUi() {
    if (!swaggerUi) {
      swaggerUi = require('swagger-ui-express');
    }
    return swaggerUi;
  }

  const swaggerServeMiddlewares = (() => {
    try {
      const currentSwaggerUi = getSwaggerUi();
      return Array.isArray(currentSwaggerUi.serve) ? currentSwaggerUi.serve : [currentSwaggerUi.serve];
    } catch {
      return [(_req, res) => res.status(500).send('Failed to load API documentation assets.')];
    }
  })();

  app.use('/api-docs', ...swaggerServeMiddlewares);
  app.get('/api-docs', (req, res, next) => {
    try {
      const currentSwaggerUi = getSwaggerUi();
      return currentSwaggerUi.setup(getSwaggerSpec(), swaggerUiOptions)(req, res, next);
    } catch (err) {
      console.error('Swagger setup error:', err);
      return res.status(500).send('Failed to render API documentation.');
    }
  });

  app.get('/api-docs.json', (_req, res) => {
    res.setHeader('Content-Type', 'application/json');
    res.send(getSwaggerSpec());
  });
}

module.exports = {
  registerDocsRoutes,
};
