const path = require('path');
const Database = require('better-sqlite3');

const readonlyCache = new Map();
const READONLY_IDLE_MS = Math.max(Number(process.env.SQLITE_READONLY_IDLE_MS || 120000) || 120000, 30000);
const READONLY_CACHE_MAX = Math.max(Number(process.env.SQLITE_READONLY_CACHE_MAX || 12) || 12, 2);
const DEFAULT_BUSY_TIMEOUT_MS = Math.max(Number(process.env.SQLITE_BUSY_TIMEOUT_MS || 2000) || 2000, 250);
const DEFAULT_CACHE_KB = Math.max(Number(process.env.SQLITE_CACHE_KB || 16384) || 16384, 2048);
const DEFAULT_WAL_AUTOCHECKPOINT_PAGES = Math.max(Number(process.env.SQLITE_WAL_AUTOCHECKPOINT_PAGES || 1000) || 1000, 100);
const DEFAULT_WAL_JOURNAL_SIZE_LIMIT_KB = Math.max(Number(process.env.SQLITE_WAL_JOURNAL_SIZE_LIMIT_KB || 2048) || 2048, 256);

function configureSqlite(db, options = {}) {
  const readonly = !!options.readonly;

  if (!readonly) {
    try {
      db.pragma('journal_mode = WAL');
    } catch {}
    try {
      db.pragma(`wal_autocheckpoint = ${DEFAULT_WAL_AUTOCHECKPOINT_PAGES}`);
    } catch {}
    try {
      // Truncate the WAL file after checkpoints instead of leaving it at its
      // high-water mark: with many session DBs on small hosts, idle sessions
      // would otherwise pin megabytes of dead WAL per file (observed 2MB+ per
      // freshly-created, still-unpaired session).
      db.pragma(`journal_size_limit = ${DEFAULT_WAL_JOURNAL_SIZE_LIMIT_KB}`);
    } catch {}
  }

  try {
    db.pragma(`busy_timeout = ${DEFAULT_BUSY_TIMEOUT_MS}`);
  } catch {}
  try {
    db.pragma('foreign_keys = ON');
  } catch {}
  try {
    db.pragma('synchronous = NORMAL');
  } catch {}
  try {
    db.pragma('temp_store = MEMORY');
  } catch {}
  try {
    db.pragma(`cache_size = -${DEFAULT_CACHE_KB}`);
  } catch {}
  if (readonly) {
    try {
      db.pragma('query_only = 1');
    } catch {}
  }

  return db;
}

function closeReadonlyEntry(entry) {
  if (!entry?.db) return;
  try {
    entry.db.close();
  } catch {}
}

function trimReadonlyCache(now = Date.now(), preservePath = null) {
  for (const [filePath, entry] of readonlyCache.entries()) {
    if (filePath === preservePath) continue;
    if (!entry || (now - entry.lastUsedAt) >= READONLY_IDLE_MS) {
      closeReadonlyEntry(entry);
      readonlyCache.delete(filePath);
    }
  }

  while (readonlyCache.size > READONLY_CACHE_MAX) {
    const oldest = [...readonlyCache.entries()]
      .filter(([filePath]) => filePath !== preservePath)
      .sort((a, b) => (a[1]?.lastUsedAt || 0) - (b[1]?.lastUsedAt || 0))[0];
    if (!oldest) break;
    closeReadonlyEntry(oldest[1]);
    readonlyCache.delete(oldest[0]);
  }
}

function openCachedReadonlyDatabase(file) {
  const resolvedPath = path.resolve(String(file || ''));
  const now = Date.now();
  const existing = readonlyCache.get(resolvedPath);
  if (existing?.db?.open) {
    existing.lastUsedAt = now;
    trimReadonlyCache(now, resolvedPath);
    return existing.db;
  }
  if (existing) {
    closeReadonlyEntry(existing);
    readonlyCache.delete(resolvedPath);
  }

  const db = configureSqlite(
    new Database(resolvedPath, { readonly: true, fileMustExist: true }),
    { readonly: true }
  );
  readonlyCache.set(resolvedPath, { db, lastUsedAt: now });
  trimReadonlyCache(now, resolvedPath);
  return db;
}

function compactSqliteDatabase(db, options = {}) {
  if (!db) return false;
  const vacuum = !!options.vacuum;
  // Optional conditional VACUUM: reclaim disk space only when the DB is
  // meaningfully fragmented (default threshold: >25% of pages on the
  // freelist). Without this, mass-deletes left the file at its high-water
  // size — space was "freed" only internally.
  const vacuumThreshold = options.vacuumThreshold == null ? null : Math.max(Number(options.vacuumThreshold) || 0, 0);
  const shouldVacuum = vacuum
    || (vacuumThreshold != null && getFragmentationRatio(db) > vacuumThreshold);

  let ok = false;
  let checkpointBusy = false;
  try {
    const checkpoint = db.pragma('wal_checkpoint(TRUNCATE)');
    // A busy checkpoint (busy=1) means another connection held WAL readers —
    // the checkpoint silently no-ops, so don't count it as success.
    checkpointBusy = checkpoint != null && Number(checkpoint?.busy) === 1;
    ok = !checkpointBusy;
  } catch {}
  try {
    db.pragma('optimize');
    ok = true;
  } catch {}
  if (shouldVacuum) {
    try {
      db.exec('VACUUM');
      ok = true;
    } catch {}
    try {
      const checkpoint = db.pragma('wal_checkpoint(TRUNCATE)');
      if (checkpoint == null || Number(checkpoint?.busy) !== 1) ok = true;
    } catch {}
  }
  return ok && !checkpointBusy;
}

// Ratio of freelist pages to total pages (0..1). High ratio = deleted rows
// whose space is only reclaimable via VACUUM.
function getFragmentationRatio(db) {
  try {
    const freelist = Number(db.pragma('freelist_count', { simple: true }));
    const pageCount = Number(db.pragma('page_count', { simple: true }));
    if (!Number.isFinite(freelist) || !Number.isFinite(pageCount) || pageCount <= 0) return 0;
    return freelist / pageCount;
  } catch {
    return 0;
  }
}

function closeCachedReadonlyDatabase(file) {
  const resolvedPath = path.resolve(String(file || ''));
  const entry = readonlyCache.get(resolvedPath);
  if (!entry) return false;
  closeReadonlyEntry(entry);
  readonlyCache.delete(resolvedPath);
  return true;
}

module.exports = {
  closeCachedReadonlyDatabase,
  compactSqliteDatabase,
  configureSqlite,
  getFragmentationRatio,
  openCachedReadonlyDatabase,
  trimReadonlyCache,
};
