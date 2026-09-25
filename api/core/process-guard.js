function installSqliteProcessGuard(logger = console) {
  const existing = process.listeners('uncaughtException')
    .find((handler) => handler && handler._whatsapiSqliteGuard);
  if (existing) return existing;

  const isTransientSqliteError = (err) => !!err && (
    err.code === 'SQLITE_BUSY'
    || err.code === 'SQLITE_LOCKED'
    || err.code === 'SQLITE_BUSY_SNAPSHOT'
    || err.code === 'SQLITE_LOCKED_SHAREDCACHE'
  );

  const handler = (err) => {
    if (isTransientSqliteError(err)) {
      // Lock contention is expected under concurrent writers; the failing
      // operation simply retries later. Log loudly but keep serving.
      logger.warn?.('[DB] Transient SQLite lock error (ignored):', err.message);
      return;
    }
    if (err && err.code === 'SQLITE_CONSTRAINT') {
      // Constraint violations are real data bugs: the write never happened.
      // Previously these were silently swallowed, hiding data loss. Report
      // them so operators can trace the source, but do not crash a fleet of
      // live sessions over a single dropped row.
      logger.error?.('[DB] SQLite constraint violation (write dropped):', err.message);
      return;
    }
    logger.error?.('[Fatal] Uncaught exception:', err);
    process.exit(1);
  };
  handler._whatsapiSqliteGuard = true;
  process.on('uncaughtException', handler);

  // Node >= 15 defaults unhandled rejections to crash the process. There is
  // no safe way to resume after an arbitrary rejection, but a single stray
  // rejection (e.g. a fire-and-forget event handler) should not take down
  // every live WhatsApp session. Log it and keep running; the individual
  // handlers are being hardened at their source.
  const rejectionHandler = (reason) => {
    const message = reason instanceof Error ? reason.message : String(reason);
    if (isTransientSqliteError(reason)) {
      logger.warn?.('[DB] Unhandled rejection from transient SQLite lock (ignored):', message);
      return;
    }
    logger.error?.('[UnhandledRejection]', reason instanceof Error ? reason.stack || message : reason);
  };
  rejectionHandler._whatsapiSqliteGuard = true;
  if (!process.listeners('unhandledRejection').some((h) => h && h._whatsapiSqliteGuard)) {
    process.on('unhandledRejection', rejectionHandler);
  }

  return handler;
}

module.exports = {
  installSqliteProcessGuard,
};
