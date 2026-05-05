const { Server } = require('socket.io');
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

    this.io.on('connection', (socket) => {
      socket.on('subscribe', (sessionId) => {
        if (!sessionId) return;
        socket.join(this.getRoomName(sessionId));
      });

      socket.on('unsubscribe', (sessionId) => {
        if (!sessionId) return;
        socket.leave(this.getRoomName(sessionId));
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
