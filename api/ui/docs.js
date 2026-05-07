function registerDocsRoutes(app, options = {}) {
  const swaggerUiOptions = options.swaggerUiOptions || {
    customCss: `
        .swagger-ui .topbar { display: none }
        .swagger-ui .info { margin: 20px 0 }
        .swagger-ui .info .title { color: #25D366 }
        .swagger-ui .auth-wrapper .authorize {
          border-color: #25D366;
          color: #25D366;
          border-radius: 4px;
          box-shadow: none;
        }
        .swagger-ui .auth-wrapper .authorize svg {
          fill: #25D366;
        }
        .swagger-ui .auth-wrapper .authorize:hover,
        .swagger-ui .auth-wrapper .authorize:focus {
          background: rgba(37, 211, 102, 0.08);
          border-color: #1fc95f;
          color: #1fc95f;
        }
        .swagger-ui .auth-wrapper .authorize:hover svg,
        .swagger-ui .auth-wrapper .authorize:focus svg {
          fill: #1fc95f;
        }
    `,
    customSiteTitle: 'WhatsApi - Documentation',
    customfavIcon: '/media/favicon.ico',
    swaggerOptions: {
      persistAuthorization: true,
    },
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
