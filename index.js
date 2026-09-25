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
const wsManager = require('./api/whatsapp/socket');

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

// Corporate SaaS hub (dashboard workspace + public /api/v1 for WordPress plugin)
const { createHubRouter } = require('./api/hub/router');
app.use(createHubRouter({ db, manager: whatsappManager }));

// WhatsApp Routes (with API authentication)
mountAuthenticatedRoutes(app, Auth);

registerDefaultHttpHandlers(app);

const maintenanceRunner = createMaintenanceRunner({
  db,
  logsDb,
  manager: whatsappManager,
  processScheduledMessages,
});
// Expose the runner to route handlers (super-admin storage stats +
// manual maintenance actions via /api/admin/storage|maintenance).
app.locals.maintenanceRunner = maintenanceRunner;
maintenanceRunner.start();

// Start Server
server.listen(PORT, () => {
  console.log(`WhatsApp API running on http://localhost:${PORT}`);
});

// Graceful shutdown: on SIGINT/SIGTERM close every live WhatsApp socket so
// sessions do not leave stale connection.lock files (which block reconnects
// for the lock TTL after restart) or on-disk summaries claiming 'connected'.
let shuttingDown = false;
async function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`[Shutdown] ${signal} received — closing ${whatsappManager.sessions?.size || 0} session(s)`);
  const forceExit = setTimeout(() => process.exit(0), 12000);
  if (typeof forceExit.unref === 'function') forceExit.unref();
  try {
    if (typeof whatsappManager.shutdown === 'function') {
      await whatsappManager.shutdown({ timeoutMs: 8000 });
    }
  } catch (error) {
    console.error('[Shutdown] Session close error:', error?.message || String(error));
  }
  // Close the realtime layer and checkpoint + close the core DBs so the
  // WAL is folded back into the main files on every restart (previously
  // skipped entirely — every shutdown left -wal files at high-water size).
  try { wsManager?.io?.close?.(); } catch {}
  for (const handle of [db, logsDb]) {
    try { handle?.pragma?.('wal_checkpoint(TRUNCATE)'); } catch {}
    try { handle?.close?.(); } catch {}
  }
  try {
    server.close(() => process.exit(0));
    // If keep-alive sockets hold the server open, still exit promptly.
    setTimeout(() => process.exit(0), 1500).unref?.();
  } catch {}
}
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
