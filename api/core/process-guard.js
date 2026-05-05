function installSqliteProcessGuard(logger = console) {
  const existing = process.listeners('uncaughtException')
    .find((handler) => handler && handler._whatsapiSqliteGuard);
  if (existing) return existing;

  const handler = (err) => {
    if (err && (err.code === 'SQLITE_BUSY' || err.code === 'SQLITE_LOCKED' || err.code === 'SQLITE_CONSTRAINT')) {
      logger.warn?.('[DB] Ignored transient SQLite error:', err.message);
      return;
    }
    logger.error?.('[Fatal] Uncaught exception:', err);
    process.exit(1);
  };
  handler._whatsapiSqliteGuard = true;
  process.on('uncaughtException', handler);
  return handler;
}

module.exports = {
  installSqliteProcessGuard,
};
