/* Backup worker — runs the workspace snapshot OFF the main event loop.
 *
 * runWorkspaceBackup is deliberately synchronous (VACUUM INTO + copyFileSync
 * for crash-consistent ordering), but on a throttled disk those calls block
 * for minutes — freezing every API request including /api/health. This worker
 * keeps the sync logic untouched while isolating it on its own thread.
 *
 * The backup code needs no live handles: it opens its own readonly SQLite
 * connections and falls back to reading data/sessions when no manager is
 * given, so a bare worker invocation is equivalent to the inline one. */
'use strict';

const { parentPort, workerData } = require('worker_threads');
const { runWorkspaceBackup } = require('./backup');

(async () => {
  try {
    const result = runWorkspaceBackup({ force: !!(workerData && workerData.force) });
    parentPort.postMessage({ ok: true, result });
  } catch (err) {
    parentPort.postMessage({ ok: false, error: (err && err.message) || String(err) });
  }
})();
