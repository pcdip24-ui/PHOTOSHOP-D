import type http from 'http';
import crypto from 'crypto';
import { WebSocketServer, WebSocket } from 'ws';
import type { CloudDeltaOp } from './cloudStorage';
import type { ServerJobRecord } from './jobQueue';

interface ClientMeta {
  clientId: string;
  docId: string;
  ownerId: string;
  connectedAt: number;
  lastPingTs: number;
  rttMs: number;
  rateWindowStart: number;
  rateCount: number;
  isAlive: boolean;
}

const MAX_WS_PAYLOAD_BYTES = 2 * 1024 * 1024; // 2 MB cap per WS frame
const MAX_OPS_PER_SECOND = 40;
const MAX_SEEN_OP_IDS = 500;
const SAFE_ROOM_RE = /^[a-zA-Z0-9_.-]{1,80}$/;

function sanitizeRoomId(raw: unknown): string {
  const s = String(raw || 'default').trim();
  return SAFE_ROOM_RE.test(s) && !s.includes('..') ? s : 'default';
}

export class CloudSyncServer {
  private wss: WebSocketServer;
  private clients = new Map<WebSocket, ClientMeta>();
  private rooms = new Map<string, Set<WebSocket>>();
  private docSeq = new Map<string, number>();
  private seenOpIds: string[] = [];
  private seenOpSet = new Set<string>();
  private heartbeatTimer: NodeJS.Timeout;
  private totalOpsBroadcast = 0;

  constructor(httpServer: http.Server) {
    this.wss = new WebSocketServer({
      server: httpServer,
      path: '/ws',
      maxPayload: MAX_WS_PAYLOAD_BYTES,
    });

    this.wss.on('connection', (ws) => this.handleConnection(ws));
    this.heartbeatTimer = setInterval(() => this.runHeartbeat(), 25000);
    this.heartbeatTimer.unref?.();
  }

  private handleConnection(ws: WebSocket) {
    const meta: ClientMeta = {
      clientId: `cli_${crypto.randomBytes(4).toString('hex')}`,
      docId: 'default',
      ownerId: 'workspace-default',
      connectedAt: Date.now(),
      lastPingTs: Date.now(),
      rttMs: 0,
      rateWindowStart: Date.now(),
      rateCount: 0,
      isAlive: true,
    };
    this.clients.set(ws, meta);
    this.joinRoom(ws, meta.docId);

    this.sendJson(ws, {
      type: 'ws:welcome',
      clientId: meta.clientId,
      docId: meta.docId,
      seq: this.docSeq.get(meta.docId) ?? 0,
      serverTs: Date.now(),
    });

    ws.on('pong', () => {
      const m = this.clients.get(ws);
      if (m) {
        m.isAlive = true;
        m.rttMs = Math.max(0, Date.now() - m.lastPingTs);
      }
    });

    ws.on('message', (data) => this.handleMessage(ws, data));
    ws.on('close', () => this.cleanupClient(ws));
    ws.on('error', () => this.cleanupClient(ws));
  }

  private joinRoom(ws: WebSocket, roomId: string) {
    const meta = this.clients.get(ws);
    if (!meta) return;
    const prevRoom = this.rooms.get(meta.docId);
    if (prevRoom) {
      prevRoom.delete(ws);
      if (prevRoom.size === 0) this.rooms.delete(meta.docId);
    }
    meta.docId = roomId;
    let room = this.rooms.get(roomId);
    if (!room) {
      room = new Set();
      this.rooms.set(roomId, room);
    }
    room.add(ws);
  }

  private cleanupClient(ws: WebSocket) {
    const meta = this.clients.get(ws);
    if (meta) {
      const room = this.rooms.get(meta.docId);
      if (room) {
        room.delete(ws);
        if (room.size === 0) this.rooms.delete(meta.docId);
      }
      this.clients.delete(ws);
    }
  }

  private runHeartbeat() {
    const now = Date.now();
    for (const [ws, meta] of this.clients.entries()) {
      if (!meta.isAlive) {
        this.cleanupClient(ws);
        ws.terminate();
        continue;
      }
      meta.isAlive = false;
      meta.lastPingTs = now;
      try {
        ws.ping();
      } catch {
        this.cleanupClient(ws);
      }
    }
  }

  private checkRateLimit(meta: ClientMeta): boolean {
    const now = Date.now();
    if (now - meta.rateWindowStart >= 1000) {
      meta.rateWindowStart = now;
      meta.rateCount = 0;
    }
    meta.rateCount++;
    return meta.rateCount <= MAX_OPS_PER_SECOND;
  }

  private rememberOpId(opId: string): boolean {
    if (this.seenOpSet.has(opId)) return false;
    this.seenOpSet.add(opId);
    this.seenOpIds.push(opId);
    if (this.seenOpIds.length > MAX_SEEN_OP_IDS) {
      const old = this.seenOpIds.shift()!;
      this.seenOpSet.delete(old);
    }
    return true;
  }

  private handleMessage(ws: WebSocket, raw: WebSocket.RawData) {
    const meta = this.clients.get(ws);
    if (!meta) return;
    if (!this.checkRateLimit(meta)) {
      this.sendJson(ws, { type: 'ws:error', code: 'RATE_LIMITED', message: 'Too many sync events per second.' });
      return;
    }

    let msg: Record<string, unknown>;
    try {
      const text = typeof raw === 'string' ? raw : raw.toString('utf8');
      msg = JSON.parse(text) as Record<string, unknown>;
    } catch {
      this.sendJson(ws, { type: 'ws:error', code: 'INVALID_JSON', message: 'Malformed JSON frame.' });
      return;
    }

    const type = String(msg.type || '');
    if (type === 'ws:ping') {
      const clientTs = Number(msg.ts) || Date.now();
      this.sendJson(ws, { type: 'ws:pong', ts: clientTs, serverTs: Date.now() });
      return;
    }

    if (type === 'ws:join') {
      const docId = sanitizeRoomId(msg.docId);
      meta.ownerId = sanitizeRoomId(msg.ownerId || 'workspace-default');
      this.joinRoom(ws, docId);
      const roomCount = this.rooms.get(docId)?.size ?? 1;
      this.sendJson(ws, {
        type: 'ws:joined',
        docId,
        seq: this.docSeq.get(docId) ?? 0,
        peers: roomCount,
      });
      return;
    }

    if (
      type === 'op:create' ||
      type === 'op:update' ||
      type === 'op:transform' ||
      type === 'op:delete' ||
      type === 'op:layer-order' ||
      type === 'op:doc-meta'
    ) {
      const opId =
        typeof msg.opId === 'string' && /^[a-zA-Z0-9_-]{4,80}$/.test(msg.opId)
          ? msg.opId
          : `op_${crypto.randomBytes(6).toString('hex')}`;
      if (!this.rememberOpId(opId)) {
        // Idempotent duplicate op — ignore quietly
        return;
      }
      const docId = sanitizeRoomId(msg.docId || meta.docId);
      const nextSeq = (this.docSeq.get(docId) ?? 0) + 1;
      this.docSeq.set(docId, nextSeq);

      const deltaOp: CloudDeltaOp = {
        opId,
        docId,
        seq: nextSeq,
        type,
        layerId: typeof msg.layerId === 'string' ? msg.layerId.slice(0, 80) : undefined,
        payload:
          msg.payload && typeof msg.payload === 'object' && !Array.isArray(msg.payload)
            ? (msg.payload as Record<string, unknown>)
            : {},
        clientId: meta.clientId,
        timestamp: Date.now(),
      };

      this.totalOpsBroadcast++;
      this.sendJson(ws, { type: 'ws:ack', opId, seq: nextSeq, docId });
      this.broadcastToRoom(docId, deltaOp, ws);
    }
  }

  private sendJson(ws: WebSocket, payload: unknown) {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(payload));
    }
  }

  private broadcastToRoom(docId: string, payload: unknown, exclude?: WebSocket) {
    const room = this.rooms.get(docId);
    if (!room) return;
    const encoded = JSON.stringify(payload);
    for (const peer of room) {
      if (peer !== exclude && peer.readyState === WebSocket.OPEN) {
        peer.send(encoded);
      }
    }
  }

  broadcastJobEvent(job: ServerJobRecord) {
    const encoded = JSON.stringify({ type: 'job:update', job });
    for (const ws of this.clients.keys()) {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(encoded);
      }
    }
  }

  getStats() {
    let avgRttMs = 0;
    let rttSamples = 0;
    for (const m of this.clients.values()) {
      if (m.rttMs > 0) {
        avgRttMs += m.rttMs;
        rttSamples++;
      }
    }
    return {
      activeConnections: this.clients.size,
      activeRooms: this.rooms.size,
      totalOpsBroadcast: this.totalOpsBroadcast,
      avgRttMs: rttSamples > 0 ? Math.round(avgRttMs / rttSamples) : 0,
    };
  }

  close() {
    clearInterval(this.heartbeatTimer);
    this.wss.close();
  }
}
