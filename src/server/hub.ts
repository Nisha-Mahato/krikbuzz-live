import type { IncomingMessage, Server as HttpServer } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocket, WebSocketServer } from 'ws';
import { config } from './config';
import { createEventBus, type EventBus } from './events';
import { getBallsSince, getLatestSeq, getMatchStateRecord } from './repository';
import { getOpenPrediction, scorecardFromState } from './engine';
import { parseSince } from './validation';
import { MATCH_ID, type BallRow, type ReplayBallMessage, type StateMessage } from '../shared/types';

interface BufferedEvent {
  raw: string;
  ballSeq: number | null;
  order: number;
}

interface ClientState {
  ws: WebSocket;
  matchId: string;
  since: number | null;
  lastSentSeq: number;
  ready: boolean;
  buffer: BufferedEvent[];
  isAlive: boolean;
  connectedAt: number;
}

function replayMessage(row: BallRow): ReplayBallMessage {
  return { type: 'ball', ...row };
}

function rejectUpgrade(socket: Duplex, status: number, message: string): void {
  const reason = status === 404 ? 'Not Found' : status === 400 ? 'Bad Request' : 'Error';
  const body = JSON.stringify({ error: message });
  socket.write(
    `HTTP/1.1 ${status} ${reason}\r\nConnection: close\r\nContent-Type: application/json\r\nContent-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`
  );
  socket.destroy();
}

export class RealtimeHub {
  private readonly wss: WebSocketServer;
  private readonly rooms = new Map<string, Set<ClientState>>();
  private bus: EventBus | null = null;
  private heartbeat: NodeJS.Timeout | null = null;
  private packetOrder = 0;
  private shuttingDown = false;

  constructor(private readonly server: HttpServer) {
    this.wss = new WebSocketServer({
      noServer: true,
      perMessageDeflate: false,
      maxPayload: 16 * 1024,
      clientTracking: false
    });
    this.server.on('upgrade', (req, socket, head) => this.handleUpgrade(req, socket, head));
  }

  async init(): Promise<void> {
    this.bus = await createEventBus((matchId, raw) => this.deliverRaw(matchId, raw));
    this.heartbeat = setInterval(() => this.checkHeartbeats(), config.wsHeartbeatMs);
    this.heartbeat.unref();
  }

  get busKind(): string {
    return this.bus?.kind ?? 'none';
  }

  async publish(matchId: string, payload: object | string): Promise<void> {
    const raw = typeof payload === 'string' ? payload : JSON.stringify(payload);
    if (!this.bus) {
      this.deliverRaw(matchId, raw);
      return;
    }
    await this.bus.publish(matchId, raw);
  }

  clientCount(matchId: string): number {
    return this.rooms.get(matchId)?.size ?? 0;
  }

  totalClients(): number {
    let total = 0;
    for (const room of this.rooms.values()) total += room.size;
    return total;
  }

  private handleUpgrade(req: IncomingMessage, socket: Duplex, head: Buffer): void {
    let url: URL;
    try {
      url = new URL(req.url ?? '/', 'http://localhost');
    } catch {
      rejectUpgrade(socket, 400, 'Malformed WebSocket URL');
      return;
    }
    if (url.pathname !== '/ws') {
      rejectUpgrade(socket, 404, 'WebSocket endpoint is /ws');
      return;
    }
    const matchId = url.searchParams.get('matchId') ?? '';
    if (matchId !== MATCH_ID) {
      rejectUpgrade(socket, 404, 'Unknown matchId');
      return;
    }
    let since: number | null = null;
    if (url.searchParams.has('since')) {
      const parsed = parseSince(url.searchParams.get('since'));
      if (parsed === null) {
        rejectUpgrade(socket, 400, 'since must be a non-negative integer');
        return;
      }
      since = parsed;
    }

    this.wss.handleUpgrade(req, socket, head, (ws) => {
      this.onConnection(ws, matchId, since);
    });
  }

  private onConnection(ws: WebSocket, matchId: string, since: number | null): void {
    const client: ClientState = {
      ws,
      matchId,
      since,
      lastSentSeq: since ?? -1,
      ready: false,
      buffer: [],
      isAlive: true,
      connectedAt: Date.now()
    };
    let room = this.rooms.get(matchId);
    if (!room) {
      room = new Set();
      this.rooms.set(matchId, room);
    }
    // Subscribe BEFORE reading storage, buffering anything that arrives while we catch up.
    room.add(client);

    ws.on('pong', () => {
      client.isAlive = true;
    });
    ws.on('message', (data) => {
      client.isAlive = true;
      try {
        const parsed = JSON.parse(data.toString()) as { type?: string };
        if (parsed.type === 'ping' && ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'pong', serverTime: new Date().toISOString() }));
        }
      } catch {
        // Ignore non-JSON client chatter; this socket is a server-push feed.
      }
    });
    ws.on('error', () => {
      // 'close' follows; nothing else to do.
    });
    ws.on('close', () => {
      room?.delete(client);
      if (room && room.size === 0) this.rooms.delete(matchId);
    });

    this.sendRaw(client, {
      type: 'hello',
      matchId,
      latestSeq: since ?? 0,
      clients: this.clientCount(matchId),
      heartbeatSeconds: Math.round(config.wsHeartbeatMs / 1000),
      serverTime: new Date().toISOString()
    });

    void this.initialSync(client).catch((err) => {
      console.error('[ws] initial sync failed:', (err as Error).message);
      try {
        ws.close(1011, 'Unable to synchronise match feed');
      } catch {
        ws.terminate();
      }
    });
  }

  private async initialSync(client: ClientState): Promise<void> {
    let replayed = 0;
    let latestFromDb = 0;

    if (client.since !== null) {
      // Query the miss set only after the socket is subscribed. Anything published during this await
      // is sitting in client.buffer and is de-duplicated against lastSentSeq when flushed.
      const rows = await getBallsSince(client.matchId, client.since);
      for (const row of rows) {
        if (client.ws.readyState !== WebSocket.OPEN) return;
        this.sendRaw(client, replayMessage(row), row.seq);
        replayed += 1;
      }
      latestFromDb = await getLatestSeq(client.matchId);
    } else {
      latestFromDb = await getLatestSeq(client.matchId);
    }

    if (client.ws.readyState !== WebSocket.OPEN) return;

    // Flush buffered live events in arrival order, skipping balls already covered by replay.
    client.ready = true;
    const buffered = client.buffer;
    client.buffer = [];
    for (const item of buffered) {
      if (client.ws.readyState !== WebSocket.OPEN) return;
      if (item.ballSeq !== null && item.ballSeq <= client.lastSentSeq) continue;
      this.sendRaw(client, item.raw, item.ballSeq);
    }

    // A reconnecting fan missed every ball since `since`, but replayed balls carry no scorecard.
    // Send the current persisted snapshot so the scoreboard is correct even before the next live ball.
    try {
      const record = await getMatchStateRecord(client.matchId);
      if (record && client.ws.readyState === WebSocket.OPEN) {
        const now = new Date().toISOString();
        const stateMessage: StateMessage = {
          type: 'state',
          matchId: client.matchId,
          scorecard: scorecardFromState(record.state, now, client.matchId),
          openPrediction: getOpenPrediction(record.state),
          lastResult: record.lastResult,
          latestSeq: record.lastSeq,
          serverTime: now
        };
        this.sendRaw(client, stateMessage);
        latestFromDb = Math.max(latestFromDb, record.lastSeq);
      }
    } catch (err) {
      console.error('[ws] state snapshot failed:', (err as Error).message);
    }

    this.sendRaw(client, {
      type: 'synced',
      matchId: client.matchId,
      replayed,
      latestSeq: Math.max(latestFromDb, client.lastSentSeq),
      serverTime: new Date().toISOString()
    });
  }

  private sendRaw(client: ClientState, payload: object | string, ballSeq: number | null = null): void {
    const ws = client.ws;
    if (ws.readyState !== WebSocket.OPEN) return;
    if (ws.bufferedAmount > config.wsMaxBufferedBytes) {
      // Slow consumer: dropping it is better than letting the live fan-out back up.
      ws.terminate();
      return;
    }
    const raw = typeof payload === 'string' ? payload : JSON.stringify(payload);
    try {
      ws.send(raw);
    } catch {
      ws.terminate();
      return;
    }
    if (ballSeq !== null && ballSeq > client.lastSentSeq) client.lastSentSeq = ballSeq;
  }

  /** Called once per event by the bus. The payload is parsed once; every socket gets the same string. */
  deliverRaw(matchId: string, raw: string): void {
    const room = this.rooms.get(matchId);
    if (!room || room.size === 0) return;
    let ballSeq: number | null = null;
    try {
      const parsed = JSON.parse(raw) as { type?: string; seq?: unknown };
      if (parsed.type === 'ball' && typeof parsed.seq === 'number' && Number.isInteger(parsed.seq)) {
        ballSeq = parsed.seq;
      }
    } catch {
      return;
    }

    for (const client of room) {
      if (client.ws.readyState !== WebSocket.OPEN) continue;
      if (!client.ready) {
        if (client.buffer.length < 500) {
          client.buffer.push({ raw, ballSeq, order: this.packetOrder++ });
        } else {
          client.ws.terminate();
        }
        continue;
      }
      if (ballSeq !== null && ballSeq <= client.lastSentSeq) continue;
      this.sendRaw(client, raw, ballSeq);
    }
  }

  private checkHeartbeats(): void {
    for (const room of this.rooms.values()) {
      for (const client of room) {
        if (client.ws.readyState !== WebSocket.OPEN) continue;
        if (!client.isAlive || client.ws.bufferedAmount > config.wsMaxBufferedBytes) {
          client.ws.terminate();
          continue;
        }
        client.isAlive = false;
        try {
          client.ws.ping();
        } catch {
          client.ws.terminate();
        }
      }
    }
  }

  async shutdown(): Promise<void> {
    if (this.shuttingDown) return;
    this.shuttingDown = true;
    if (this.heartbeat) clearInterval(this.heartbeat);
    for (const room of this.rooms.values()) {
      for (const client of room) {
        try {
          client.ws.close(1001, 'Server shutting down');
        } catch {
          client.ws.terminate();
        }
      }
    }
    this.rooms.clear();
    await new Promise<void>((resolve) => this.wss.close(() => resolve()));
    if (this.bus) await this.bus.close().catch(() => undefined);
  }
}
