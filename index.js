const express = require('express');
const http = require('http');
require('dotenv').config();
const {
  generateApiKey,
  isSendRateLimitDisabled,
} = require('./api/core/support');
const { createRateLimiter } = require('./api/core/rate-limit');
const { initCoreDatabases } = require('./api/core/schema');
const { processScheduledMessages } = require('./api/whatsapp/que');
const whatsappManager = require('./api/whatsapp/manager');
const { createMaintenanceRunner } = require('./api/core/maintenance');
const { installSqliteProcessGuard } = require('./api/core/process-guard');
const { initializeWebPush } = require('./api/core/webpush');
const { registerAppShellRoutes } = require('./api/ui/app-shell');
const { registerDocsRoutes } = require('./api/ui/docs');
const { registerObservabilityRoutes } = require('./api/ui/observability');
const { initializeRealtime } = require('./api/ui/realtime');
const { registerServerShell, registerDefaultHttpHandlers } = require('./api/ui/server-shell');

const { webpush } = initializeWebPush({ rootDir: __dirname, logger: console });
installSqliteProcessGuard(console);

const app = express();
const server = http.createServer(app);
const PORT = process.env.PORT || 3000;
registerServerShell(app, { rootDir: __dirname, corsOrigin: process.env.CORS_ORIGIN });

// Import Routes
const { mountBaseRoutes, mountAuthenticatedRoutes } = require('./api');

// Import Middleware
const Auth = require('./api/auth/auth');

initializeRealtime(server, {
  corsOrigin: process.env.CORS_ORIGIN,
  webpush,
});

registerDocsRoutes(app);

// Dashboard / Frontend Auth (ENV super admin or SQLite users table)
const globalDb = require('./api/core/db');
const { db, logsDb } = initCoreDatabases({ generateApiKey });
globalDb.setDb(db);
globalDb.setLogsDb(logsDb);
registerAppShellRoutes(app, { getDb: () => db });
registerObservabilityRoutes(app, { getLogsDb: () => logsDb });

const { rateLimit } = createRateLimiter({ isSendRateLimitDisabled });
mountBaseRoutes(app, rateLimit);

// WhatsApp Routes (with API authentication)
mountAuthenticatedRoutes(app, Auth);

registerDefaultHttpHandlers(app);

createMaintenanceRunner({
  db,
  logsDb,
  manager: whatsappManager,
  processScheduledMessages,
}).start();

// Start Server
server.listen(PORT, () => {
  console.log(`WhatsApp API running on http://localhost:${PORT}`);
});
