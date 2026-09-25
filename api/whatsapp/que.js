const BULK_JOB_IDLE_MS = Math.max(Number(process.env.BULK_JOB_IDLE_MS || 3600000) || 3600000, 60000);
const BULK_JOB_MAX = Math.max(Number(process.env.BULK_JOB_MAX || 64) || 64, 8);
const SCHEDULED_MESSAGE_LIMIT_MAX = 200;
const readModel = require('./read');
const urlGuard = require('./url-guard');
const { jidNormalizedUser } = require('@whiskeysockets/baileys');

function trimText(value) {
  return String(value || '').trim();
}

// Scheduled sends happen long after creation, with no request context to
// correct a malformed recipient — normalize to a full JID at creation AND
// defensively at delivery (legacy rows) so a bare phone like "8801628301525"
// does not silently fail hours later.
function normalizeScheduledChatJid(value) {
  const raw = trimText(value).replace('@c.us', '@s.whatsapp.net');
  if (!raw) return '';
  try {
    if (raw.includes('@')) return jidNormalizedUser(raw) || raw;
    const phone = raw.replace(/\D+/g, '');
    return phone ? jidNormalizedUser(`${phone}@s.whatsapp.net`) : raw;
  } catch {
    return raw;
  }
}

function parseSendAt(value) {
  if (value instanceof Date && !Number.isNaN(value.getTime())) return value.getTime();
  if (typeof value === 'number' && Number.isFinite(value)) return Math.floor(value);

  const text = trimText(value);
  if (!text) return 0;

  const numeric = Number(text);
  if (Number.isFinite(numeric)) return Math.floor(numeric);

  const parsed = new Date(text);
  const timestamp = parsed.getTime();
  return Number.isFinite(timestamp) ? timestamp : 0;
}

function normalizeScheduledMessageRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    sessionId: row.sessionId || row.session_id,
    chatId: row.chatId || row.chat_id,
    message: row.message || '',
    mediaUrl: row.mediaUrl || row.media_url || null,
    replyTo: row.replyTo || row.reply_to || null,
    mentionedJids: parseMentionedJids(row.mentionedJids || row.mentioned_jids),
    status: row.status || 'pending',
    sendAt: Number(row.sendAt || row.send_at || 0) || null,
    sentAt: Number(row.sentAt || row.sent_at || 0) || null,
    error: row.error || null,
    createdAt: Number(row.createdAt || row.created_at || 0) || null,
    createdBy: row.createdBy || row.created_by || null,
  };
}

function parseMentionedJids(value) {
  if (Array.isArray(value)) {
    return [...new Set(value.map((item) => trimText(item).replace('@c.us', '@s.whatsapp.net')).filter(Boolean))];
  }
  const raw = trimText(value);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) return parseMentionedJids(parsed);
  } catch {}
  return raw.split(',').map((item) => trimText(item).replace('@c.us', '@s.whatsapp.net')).filter(Boolean);
}

function inferScheduledMediaKind(mediaUrl) {
  const url = trimText(mediaUrl);
  if (!url) return '';
  const clean = url.split('#')[0].split('?')[0].toLowerCase();
  const ext = clean.includes('.') ? clean.slice(clean.lastIndexOf('.') + 1) : '';
  if (['png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'bmp'].includes(ext)) return 'image';
  if (['mp4', 'mov', 'mkv', 'webm', 'avi', '3gp'].includes(ext)) return 'video';
  if (['mp3', 'ogg', 'wav', 'm4a', 'aac', 'opus', 'flac'].includes(ext)) return 'audio';
  return 'document';
}

function buildScheduledMediaContent(row, mentions = []) {
  const mediaUrl = trimText(row?.media_url || row?.mediaUrl);
  if (!mediaUrl) return null;

  const kind = inferScheduledMediaKind(mediaUrl);
  const message = trimText(row?.message);

  if (kind === 'image') return { image: { url: mediaUrl }, caption: message || undefined, mentions: mentions.length ? mentions : undefined };
  if (kind === 'video') return { video: { url: mediaUrl }, caption: message || undefined, mentions: mentions.length ? mentions : undefined };
  if (kind === 'audio') return { audio: { url: mediaUrl } };
  return {
    document: { url: mediaUrl },
    fileName: mediaUrl.split('/').pop()?.split('?')[0] || 'document',
    caption: message || undefined,
    mentions: mentions.length ? mentions : undefined,
  };
}

function createScheduledMessage(db, { sessionId, chatId, message, mediaUrl, replyTo, mentionedJids, sendAt, createdBy } = {}) {
  const normalizedSessionId = trimText(sessionId);
  const normalizedChatId = normalizeScheduledChatJid(chatId);
  const normalizedMessage = message === undefined || message === null ? '' : String(message);
  const normalizedMediaUrl = trimText(mediaUrl) || null;
  const normalizedReplyTo = trimText(replyTo) || null;
  const normalizedMentionedJids = parseMentionedJids(mentionedJids);
  const sendAtMs = parseSendAt(sendAt);

  if (!normalizedSessionId) throw new Error('sessionId is required');
  if (!normalizedChatId) throw new Error('chatId is required');
  if (!normalizedMessage.trim() && !normalizedMediaUrl) throw new Error('message or mediaUrl is required');
  // SSRF guard: the scheduled media URL is fetched by the server at send
  // time (possibly hours later, with no request context) — validate at
  // creation so private targets can never be scheduled.
  if (normalizedMediaUrl && urlGuard.isPrivateHttpUrl(normalizedMediaUrl)) {
    throw new Error('mediaUrl must not target loopback, private, link-local, or metadata addresses');
  }
  if (!sendAtMs || sendAtMs <= Date.now()) {
    throw new Error('sendAt must be a future time (ISO string or ms timestamp)');
  }

  const createdAt = Date.now();
  const result = db.prepare(
    `INSERT INTO scheduled_messages
      (session_id, chat_id, message, media_url, reply_to, mentioned_jids, send_at, status, created_at, created_by)
      VALUES (?,?,?,?,?,?,?,?,?,?)`
  ).run(
    normalizedSessionId,
    normalizedChatId,
    normalizedMessage,
    normalizedMediaUrl,
    normalizedReplyTo,
    normalizedMentionedJids.length ? JSON.stringify(normalizedMentionedJids) : null,
    sendAtMs,
    'pending',
    createdAt,
    createdBy || null
  );

  return {
    id: result.lastInsertRowid,
    sendAt: new Date(sendAtMs).toISOString(),
    createdAt,
  };
}

function listScheduledMessages(db, { sessionId = '', sessionIds = [], chatId = '', limit = SCHEDULED_MESSAGE_LIMIT_MAX } = {}) {
  const normalizedSessionId = trimText(sessionId);
  const normalizedChatId = trimText(chatId);
  const safeLimit = Math.min(Math.max(Number(limit) || SCHEDULED_MESSAGE_LIMIT_MAX, 1), SCHEDULED_MESSAGE_LIMIT_MAX);

  if (normalizedSessionId) {
    const chatClause = normalizedChatId ? ' AND chat_id = ?' : '';
    const params = normalizedChatId ? [normalizedSessionId, normalizedChatId] : [normalizedSessionId];
    return db.prepare(
      `SELECT id, session_id AS sessionId, chat_id AS chatId, message, media_url AS mediaUrl,
              reply_to AS replyTo, mentioned_jids AS mentionedJids, status,
              send_at AS sendAt, sent_at AS sentAt, error, created_at AS createdAt, created_by AS createdBy
       FROM scheduled_messages
       WHERE session_id = ?${chatClause}
       ORDER BY send_at ASC
       LIMIT ${safeLimit}`
    ).all(...params).map(normalizeScheduledMessageRow);
  }

  const normalizedSessionIds = [...new Set((Array.isArray(sessionIds) ? sessionIds : []).map((value) => trimText(value)).filter(Boolean))];
  if (normalizedSessionIds.length) {
    const placeholders = normalizedSessionIds.map(() => '?').join(',');
    const chatClause = normalizedChatId ? ' AND chat_id = ?' : '';
    const params = normalizedChatId ? [...normalizedSessionIds, normalizedChatId] : normalizedSessionIds;
    return db.prepare(
      `SELECT id, session_id AS sessionId, chat_id AS chatId, message, media_url AS mediaUrl,
              reply_to AS replyTo, mentioned_jids AS mentionedJids, status,
              send_at AS sendAt, sent_at AS sentAt, error, created_at AS createdAt, created_by AS createdBy
       FROM scheduled_messages
       WHERE session_id IN (${placeholders})${chatClause}
       ORDER BY send_at ASC
       LIMIT ${safeLimit}`
    ).all(...params).map(normalizeScheduledMessageRow);
  }

  const chatClause = normalizedChatId ? 'WHERE chat_id = ?' : '';
  const params = normalizedChatId ? [normalizedChatId] : [];
  return db.prepare(
    `SELECT id, session_id AS sessionId, chat_id AS chatId, message, media_url AS mediaUrl,
            reply_to AS replyTo, mentioned_jids AS mentionedJids, status,
            send_at AS sendAt, sent_at AS sentAt, error, created_at AS createdAt, created_by AS createdBy
     FROM scheduled_messages
     ${chatClause}
     ORDER BY send_at ASC
     LIMIT ${safeLimit}`
  ).all(...params).map(normalizeScheduledMessageRow);
}

function getScheduledMessage(db, id) {
  const row = db.prepare(
    `SELECT id, session_id AS sessionId, chat_id AS chatId, message, media_url AS mediaUrl,
            reply_to AS replyTo, mentioned_jids AS mentionedJids, status,
            send_at AS sendAt, sent_at AS sentAt, error, created_at AS createdAt, created_by AS createdBy
     FROM scheduled_messages
     WHERE id = ?`
  ).get(id);
  return normalizeScheduledMessageRow(row);
}

function cancelScheduledMessage(db, id) {
  return db.prepare("DELETE FROM scheduled_messages WHERE id = ? AND status IN ('pending', 'failed')").run(id);
}

function updateScheduledMessage(db, id, updates = {}) {
  const existing = getScheduledMessage(db, id);
  if (!existing) throw new Error('Not found');
  if (!['pending', 'failed'].includes(existing.status)) {
    throw new Error('Only pending or failed scheduled messages can be edited');
  }

  const hasMessage = Object.prototype.hasOwnProperty.call(updates, 'message');
  const hasMediaUrl = Object.prototype.hasOwnProperty.call(updates, 'mediaUrl');
  const hasSendAt = Object.prototype.hasOwnProperty.call(updates, 'sendAt');
  const hasReplyTo = Object.prototype.hasOwnProperty.call(updates, 'replyTo');
  const hasMentionedJids = Object.prototype.hasOwnProperty.call(updates, 'mentionedJids');

  const message = hasMessage ? String(updates.message ?? '') : existing.message;
  const mediaUrl = hasMediaUrl ? (trimText(updates.mediaUrl) || null) : existing.mediaUrl;
  const replyTo = hasReplyTo ? (trimText(updates.replyTo) || null) : existing.replyTo;
  const mentionedJids = hasMentionedJids ? parseMentionedJids(updates.mentionedJids) : existing.mentionedJids;
  const sendAt = hasSendAt ? parseSendAt(updates.sendAt) : existing.sendAt;

  if (!String(message || '').trim() && !mediaUrl) throw new Error('message or mediaUrl is required');
  if (!sendAt || sendAt <= Date.now()) throw new Error('sendAt must be a future time (ISO string or ms timestamp)');

  db.prepare(
    `UPDATE scheduled_messages
     SET message = ?, media_url = ?, reply_to = ?, mentioned_jids = ?, send_at = ?, status = ?, sent_at = NULL, error = NULL
     WHERE id = ? AND status IN ('pending', 'failed')`
  ).run(
    message,
    mediaUrl,
    replyTo,
    mentionedJids.length ? JSON.stringify(mentionedJids) : null,
    sendAt,
    'pending',
    id,
  );
  return getScheduledMessage(db, id);
}

function markScheduledMessageSent(db, id, sentAt = Date.now()) {
  return db.prepare('UPDATE scheduled_messages SET status = ?, sent_at = ?, error = NULL WHERE id = ?').run('sent', sentAt, id);
}

function markScheduledMessageFailed(db, id, error) {
  return db.prepare('UPDATE scheduled_messages SET status = ?, error = ? WHERE id = ?').run('failed', trimText(error) || 'Unknown error', id);
}

async function deliverScheduledMessage(session, row) {
  const mentions = parseMentionedJids(row?.mentioned_jids || row?.mentionedJids);
  const content = buildScheduledMediaContent(row, mentions);
  const replyTo = trimText(row?.reply_to || row?.replyTo);
  const chatJid = normalizeScheduledChatJid(row?.chat_id || row?.chatId);
  const quoted = replyTo
    ? readModel.getRawMessageForSocket({
        sessionId: row.session_id || row.sessionId || session?.sessionId,
        key: { id: replyTo, remoteJid: chatJid },
      })
    : null;
  const options = quoted ? { quoted } : {};
  let sendResult;
  if (content) {
    sendResult = await session.sendMessage(chatJid, content, options);
  } else {
    sendResult = await session.sendTextMessage(chatJid, String(row.message || ''), { ...options, mentions });
  }
  /* Console Logs: scheduled sends are instance-surface messages too — record
   * them with their WhatsApp message id (best-effort, never throws). */
  try {
    const { recordOutboundMessage } = require('../hub/message-log');
    const preview = content
      ? (trimText(row?.message) ? `Scheduled — ${trimText(row.message)}` : 'Scheduled message')
      : String(row?.message || 'Scheduled message');
    recordOutboundMessage({
      sessionId: row?.session_id || row?.sessionId || session?.sessionId || null,
      chatId: chatJid,
      messageId: sendResult?.key?.id || null,
      preview,
      source: 'instance',
      status: 'sent',
    });
  } catch {}
  return sendResult;
}

function claimScheduledMessage(db, id) {
  // Atomically move a row into 'sending' so the maintenance loop and
  // POST /messages/scheduled/:id/send-now (plus concurrent send-now clicks)
  // can never both deliver the same message. Returns the fresh row when this
  // caller won the claim, null otherwise.
  try {
    const result = db.prepare(
      "UPDATE scheduled_messages SET status = 'sending', claimed_at = ? WHERE id = ? AND status IN ('pending', 'failed')"
    ).run(Date.now(), id);
    if (result.changes !== 1) return null;
  } catch {
    return null;
  }
  return db.prepare(
    `SELECT id, session_id, chat_id, message, media_url, reply_to, mentioned_jids, send_at, status
     FROM scheduled_messages
     WHERE id = ?`
  ).get(id) || null;
}

async function sendScheduledMessageNow({ db, manager, id, now = Date.now() } = {}) {
  if (!db || !manager) throw new Error('Queue unavailable');
  const claimed = claimScheduledMessage(db, id);
  if (!claimed) {
    throw new Error('Only pending or failed scheduled messages can be sent now');
  }
  const row = claimed;

  const session = manager.getSession(String(row.session_id || '').trim());
  if (!session) {
    markScheduledMessageFailed(db, row.id, 'Session not connected');
    throw new Error('Session not connected');
  }
  if (typeof session.ensureConnectedForAutomation === 'function') {
    try {
      await session.ensureConnectedForAutomation({ timeoutMs: 30000 });
    } catch (error) {
      markScheduledMessageFailed(db, row.id, error?.message || String(error));
      throw error;
    }
  } else if (session.connectionStatus !== 'connected') {
    markScheduledMessageFailed(db, row.id, 'Session not connected');
    throw new Error('Session not connected');
  }

  try {
    const result = await deliverScheduledMessage(session, row);
    markScheduledMessageSent(db, row.id, now);
    return {
      row: getScheduledMessage(db, row.id),
      result,
    };
  } catch (error) {
    markScheduledMessageFailed(db, row.id, error?.message || String(error));
    throw error;
  }
}

async function processScheduledMessages({ db, manager, now = Date.now() } = {}) {
  if (!db || !manager) return { processed: 0, sent: 0, failed: 0, skipped: 0 };

  // Recover rows stuck in 'sending' (e.g. process crashed mid-delivery):
  // anything still claiming for > 5 minutes is treated as abandoned and
  // re-queued, otherwise a crash would permanently strand the message.
  try {
    db.prepare(
      "UPDATE scheduled_messages SET status = 'pending' WHERE status = 'sending' AND COALESCE(claimed_at, 0) < ? - 300000"
    ).run(now);
  } catch {}

  let rows = [];
  try {
    rows = db.prepare(
      `SELECT id, session_id, chat_id, message, media_url, reply_to, mentioned_jids, send_at, status
       FROM scheduled_messages
       WHERE status = ? AND send_at <= ?
       ORDER BY send_at ASC
       LIMIT ${SCHEDULED_MESSAGE_LIMIT_MAX}`
    ).all('pending', now);
  } catch {
    return { processed: 0, sent: 0, failed: 0, skipped: 0 };
  }

  let sent = 0;
  let failed = 0;
  let skipped = 0;

  for (const row of rows) {
    // Atomic claim before the long WhatsApp delivery await: without it, the
    // maintenance loop and a concurrent send-now request both passed the
    // status='pending' check and the recipient got the message twice.
    const claimed = claimScheduledMessage(db, row.id);
    if (!claimed) {
      skipped += 1;
      continue;
    }
    const session = manager.getSession(String(claimed.session_id || '').trim());
    if (!session) {
      markScheduledMessageFailed(db, claimed.id, 'Session not connected');
      skipped += 1;
      continue;
    }
    if (typeof session.ensureConnectedForAutomation === 'function') {
      try {
        await session.ensureConnectedForAutomation({ timeoutMs: 15000 });
      } catch {
        markScheduledMessageFailed(db, claimed.id, 'Session not connected');
        skipped += 1;
        continue;
      }
    } else if (session.connectionStatus !== 'connected') {
      markScheduledMessageFailed(db, claimed.id, 'Session not connected');
      skipped += 1;
      continue;
    }

    try {
      await deliverScheduledMessage(session, claimed);
      markScheduledMessageSent(db, claimed.id, now);
      sent += 1;
    } catch (error) {
      markScheduledMessageFailed(db, claimed.id, error?.message || String(error));
      failed += 1;
    }
  }

  return {
    processed: rows.length,
    sent,
    failed,
    skipped,
  };
}

function createBulkJobStore() {
  const jobs = new Map();

  function trimJobs(now = Date.now(), preserveId = '') {
    for (const [jobId, job] of jobs.entries()) {
      if (jobId === preserveId) continue;
      if (!job || (now - Number(job.updatedAt || job.createdAt || 0)) >= BULK_JOB_IDLE_MS) {
        jobs.delete(jobId);
      }
    }

    while (jobs.size > BULK_JOB_MAX) {
      const oldest = [...jobs.entries()]
        .filter(([jobId]) => jobId !== preserveId)
        .sort((a, b) => Number(a[1]?.updatedAt || a[1]?.createdAt || 0) - Number(b[1]?.updatedAt || b[1]?.createdAt || 0))[0];
      if (!oldest) break;
      jobs.delete(oldest[0]);
    }
  }

  function jobOutput(job) {
    return {
      jobId: job.jobId,
      sessionId: job.sessionId,
      kind: job.kind,
      status: job.status,
      progress: job.progress,
      total: job.total,
      sent: job.sent,
      failed: job.failed,
      current: job.current || null,
      createdAt: job.createdAt,
      updatedAt: job.updatedAt,
      completedAt: job.completedAt || null,
      error: job.error || null,
      failures: Array.isArray(job.failures) ? job.failures.slice(0, 20) : [],
    };
  }

  function touchJob(job) {
    job.updatedAt = Date.now();
    jobs.set(job.jobId, job);
    trimJobs(job.updatedAt, job.jobId);
  }

  function createJob(sessionId, kind, total) {
    const now = Date.now();
    const job = {
      jobId: `bulk_${now}_${Math.random().toString(36).slice(2, 8)}`,
      sessionId,
      kind,
      status: 'queued',
      progress: 0,
      total: Number(total || 0),
      sent: 0,
      failed: 0,
      current: null,
      error: null,
      failures: [],
      createdAt: now,
      updatedAt: now,
      completedAt: null,
    };
    jobs.set(job.jobId, job);
    trimJobs(now, job.jobId);
    return job;
  }

  function getJob(jobId) {
    trimJobs();
    return jobs.get(String(jobId || '').trim()) || null;
  }

  function listJobs(sessionId = '') {
    trimJobs();
    const normalizedSessionId = String(sessionId || '').trim();
    return [...jobs.values()]
      .filter((job) => !normalizedSessionId || job.sessionId === normalizedSessionId)
      .sort((a, b) => Number(b.updatedAt || b.createdAt || 0) - Number(a.updatedAt || a.createdAt || 0))
      .map((job) => jobOutput(job));
  }

  return {
    jobs,
    trimJobs,
    jobOutput,
    touchJob,
    createJob,
    getJob,
    listJobs,
  };
}

const sharedBulkJobStore = createBulkJobStore();

function buildRuntimeQueueState(session) {
  if (!session) return null;
  const now = Date.now();
  try {
    if (typeof session.pruneSendHistory === 'function') {
      session.pruneSendHistory(now);
    }
  } catch {}

  const sendHistory = Array.isArray(session.sendHistory) ? session.sendHistory : [];
  const chatSendHistory = session.chatSendHistory instanceof Map ? session.chatSendHistory : new Map();
  return {
    sessionId: String(session.sessionId || ''),
    isConnected: !!session.isConnected,
    status: String(session.connectionStatus || session.status || ''),
    queued: !!session.sendQueue,
    sentLastMinute: sendHistory.filter((ts) => now - Number(ts || 0) < 60000).length,
    sentLastTenMinutes: sendHistory.length,
    activeChatsLastMinute: [...chatSendHistory.entries()].filter(([, history]) => (Array.isArray(history) ? history : []).length > 0).length,
    lastSendAt: Number(session.lastSendAt || 0) || null,
    lastSendChatId: session.lastSendChatId || null,
  };
}

function getRuntimeQueueSnapshot(manager, sessionId = '') {
  if (manager && typeof manager.getQueueStates === 'function') {
    return manager.getQueueStates(sessionId);
  }
  const normalizedSessionId = String(sessionId || '').trim();
  const sessions = manager?.sessions instanceof Map
    ? [...manager.sessions.values()]
    : [];
  return sessions
    .filter((session) => !normalizedSessionId || String(session?.sessionId || '') === normalizedSessionId)
    .map((session) => buildRuntimeQueueState(session))
    .filter(Boolean);
}

function getScheduledQueueSnapshot(db, options = {}) {
  const sessionId = String(options.sessionId || '').trim();
  const limit = Math.min(Math.max(Number(options.limit || 50) || 50, 1), SCHEDULED_MESSAGE_LIMIT_MAX);
  if (!db) {
    return {
      counts: {},
      jobs: [],
    };
  }

  const scopedClause = sessionId ? ' WHERE session_id = ?' : '';
  const scopedParams = sessionId ? [sessionId] : [];
  const countsRows = db.prepare(
    `SELECT status, COUNT(*) AS count
     FROM scheduled_messages${scopedClause}
     GROUP BY status`
  ).all(...scopedParams);
  const jobs = db.prepare(
    `SELECT id, session_id AS sessionId, chat_id AS chatId, reply_to AS replyTo, status,
            send_at AS sendAt, sent_at AS sentAt, error, created_at AS createdAt
     FROM scheduled_messages${scopedClause}
     ORDER BY send_at ASC
     LIMIT ${limit}`
  ).all(...scopedParams).map(normalizeScheduledMessageRow);

  const counts = {};
  for (const row of countsRows || []) {
    counts[String(row.status || 'unknown')] = Number(row.count || 0);
  }

  return { counts, jobs };
}

function getQueueSnapshot({ db, manager, bulkStore, sessionId = '', limit = 50 } = {}) {
  return {
    bulk: {
      jobs: bulkStore?.listJobs ? bulkStore.listJobs(sessionId) : [],
    },
    runtime: getRuntimeQueueSnapshot(manager, sessionId),
    scheduled: getScheduledQueueSnapshot(db, { sessionId, limit }),
  };
}

module.exports = {
  createBulkJobStore,
  sharedBulkJobStore,
  parseSendAt,
  createScheduledMessage,
  listScheduledMessages,
  getScheduledMessage,
  cancelScheduledMessage,
  updateScheduledMessage,
  sendScheduledMessageNow,
  processScheduledMessages,
  buildRuntimeQueueState,
  getRuntimeQueueSnapshot,
  getScheduledQueueSnapshot,
  getQueueSnapshot,
};
