const crypto = require('crypto');
const { Server } = require('socket.io');
const globalDb = require('../core/db');
const { getMasterApiKey } = require('../core/security-config');
const { hasSessionAccess } = require('../core/route-utils');

function safeSecretEqual(a, b) {
  const bufferA = Buffer.from(String(a || ''), 'utf8');
  const bufferB = Buffer.from(String(b || ''), 'utf8');
  if (bufferA.length !== bufferB.length) {
    // Still perform a comparison to keep constant-time behavior.
    crypto.timingSafeEqual(bufferA, bufferA);
    return false;
  }
  return crypto.timingSafeEqual(bufferA, bufferB);
}

const SOCKET_PING_INTERVAL_MS = Math.max(Number(process.env.SOCKET_PING_INTERVAL_MS || 25000) || 25000, 10000);
const SOCKET_PING_TIMEOUT_MS = Math.max(Number(process.env.SOCKET_PING_TIMEOUT_MS || 20000) || 20000, 5000);
const SOCKET_STATUS_DEDUPE_MS = Math.max(Number(process.env.SOCKET_STATUS_DEDUPE_MS || 500) || 500, 0);

class SocketManager {
  constructor() {
    this.io = null;
    this.webpush = null;
    this.lastConnectionStatusEmit = new Map();
  }

  initialize(server, options = {}) {
    if (this.io) return this.io;

    this.io = new Server(server, {
      cors: options.cors || { origin: '*' },
      pingInterval: SOCKET_PING_INTERVAL_MS,
      pingTimeout: SOCKET_PING_TIMEOUT_MS,
      perMessageDeflate: false,
    });

    this.io.use((socket, next) => {
      const db = globalDb.getDb();
      if (!db) return next();
      const token = String(
        socket.handshake.auth?.loginToken
        || socket.handshake.auth?.token
        || socket.handshake.headers?.['x-user-token']
        || socket.handshake.headers?.['x-session-token']
        || socket.handshake.headers?.['x-magic-token']
        || socket.handshake.query?.token
        || ''
      ).trim();
      const apiKey = String(
        socket.handshake.auth?.apiKey
        || socket.handshake.headers?.['x-api-key']
        || socket.handshake.query?.apiKey
        || ''
      ).trim();
      const envKey = getMasterApiKey();
      if (envKey && apiKey && safeSecretEqual(apiKey, envKey)) {
        socket.authUser = { id: null, username: 'env', role: 'super_admin' };
        return next();
      }
      if (token) {
        try {
          const sessionUser = db.prepare(`
            SELECT u.id, u.username, u.role, u.active
            FROM user_login_sessions uls
            JOIN users u ON u.id = uls.user_id
            WHERE uls.token = ? AND uls.is_active = 1 AND u.active = 1
            LIMIT 1
          `).get(token);
          if (sessionUser) {
            socket.authUser = sessionUser;
            return next();
          }
          const magic = db.prepare(`
            SELECT token, session_id, expires_at, role
            FROM magic_links
            WHERE token = ?
            LIMIT 1
          `).get(token);
          if (magic && (!magic.expires_at || magic.expires_at > Date.now())) {
            socket.authUser = {
              id: null,
              username: 'magic-link',
              role: magic.role || 'viewer',
              magicMode: true,
              scopedSessionId: magic.session_id,
            };
            return next();
          }
        } catch {}
      }
      return next();
    });

    this.io.on('connection', (socket) => {
      socket.on('subscribe', (sessionId) => {
        const sid = String(sessionId || '').trim();
        if (!sid || !/^[a-zA-Z0-9_-]+$/.test(sid)) return;
        const db = globalDb.getDb();
        // Enforce per-session authorization: unauthenticated sockets and
        // principals without access to this session must not join its room.
        if (!socket.authUser) return;
        if (db && !hasSessionAccess(db, socket.authUser, sid)) return;
        socket.join(this.getRoomName(sid));
      });

      socket.on('unsubscribe', (sessionId) => {
        const sid = String(sessionId || '').trim();
        if (!sid) return;
        socket.leave(this.getRoomName(sid));
      });
    });

    return this.io;
  }

  setWebpush(instance) {
    this.webpush = instance || null;
  }

  getRoomName(sessionId) {
    return `session:${sessionId}`;
  }

  emitToSession(sessionId, event, payload = {}) {
    if (!this.io || !sessionId) return false;
    this.io.to(this.getRoomName(sessionId)).emit(event, { sessionId, ...payload });
    return true;
  }

  emitConnectionStatus(sessionId, status, payload = {}) {
    if (SOCKET_STATUS_DEDUPE_MS > 0 && sessionId) {
      const now = Date.now();
      const signature = JSON.stringify({ status, payload });
      const previous = this.lastConnectionStatusEmit.get(sessionId);
      if (previous && previous.signature === signature && (now - previous.at) < SOCKET_STATUS_DEDUPE_MS) {
        return false;
      }
      this.lastConnectionStatusEmit.set(sessionId, { signature, at: now });
      if (this.lastConnectionStatusEmit.size > 1000) {
        const cutoff = now - Math.max(SOCKET_STATUS_DEDUPE_MS * 4, 5000);
        for (const [key, value] of this.lastConnectionStatusEmit.entries()) {
          if (!value || value.at < cutoff) this.lastConnectionStatusEmit.delete(key);
        }
      }
    }
    return this.emitToSession(sessionId, 'connection.update', { status, ...payload });
  }

  emitQRCode(sessionId, qrCode, payload = {}) {
    return this.emitToSession(sessionId, 'qr', { qrCode, ...payload });
  }

  emitLoggedOut(sessionId, payload = {}) {
    return this.emitConnectionStatus(sessionId, 'logged_out', { loggedOut: true, ...payload });
  }

  getStats() {
    const io = this.io;
    if (!io) {
      return { initialized: false, clients: 0, rooms: 0 };
    }

    const roomNames = [...io.sockets.adapter.rooms.keys()].filter((name) => String(name).startsWith('session:'));
    return {
      initialized: true,
      clients: io.engine.clientsCount,
      rooms: roomNames.length,
    };
  }
}

module.exports = new SocketManager();
