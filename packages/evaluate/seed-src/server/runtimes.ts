import { randomBytes } from 'node:crypto';
import { WebSocketServer, WebSocket } from 'ws';
import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import { PlatformError } from './types.ts';
import type { SnapshotService } from './snapshot.ts';

export type RuntimeKind = 'backend' | 'frontend';

export interface RuntimeInfo {
  id: string;
  appKey: string;
  kind: RuntimeKind;
  url: string;
  connectedAt: number;
  lastSeen: number;
  stats: Record<string, unknown>;
}

interface Conn {
  info: RuntimeInfo;
  ws: WebSocket;
}

interface PendingRpc {
  resolve: (value: unknown) => void;
  reject: (err: unknown) => void;
  timer: NodeJS.Timeout;
  runtimeId?: string;
}

export class RuntimeHub {
  private snapshot: SnapshotService;
  private conns = new Map<string, Conn>();
  private pending = new Map<string, PendingRpc>();
  private wss: WebSocketServer;

  constructor(snapshot: SnapshotService) {
    this.snapshot = snapshot;
    this.wss = new WebSocketServer({ noServer: true });
  }

  attach(server: any): void {
    server.on('upgrade', (req: IncomingMessage, socket: Duplex, head: Buffer) => {
      let url: URL;
      try {
        url = new URL(req.url || '/', 'http://localhost');
      } catch {
        socket.destroy();
        return;
      }
      if (url.pathname !== '/__platform/runtime/ws') {
        socket.destroy();
        return;
      }
      this.wss.handleUpgrade(req, socket, head, (ws) => {
        this.onConnection(ws, url);
      });
    });
  }

  private send(ws: WebSocket, payload: unknown): void {
    if (ws.readyState !== WebSocket.OPEN) return;
    try {
      ws.send(JSON.stringify(payload));
    } catch {
      // ignore
    }
  }

  private onConnection(ws: WebSocket, url: URL): void {
    const appKey = url.searchParams.get('appKey') || '';
    const kind: RuntimeKind = url.searchParams.get('kind') === 'frontend' ? 'frontend' : 'backend';
    if (!appKey) {
      ws.close(1008, 'missing appKey');
      return;
    }
    let pkg: ReturnType<SnapshotService['packageForApp']>;
    try {
      pkg = this.snapshot.packageForApp(appKey);
    } catch (err) {
      ws.close(1008, err instanceof Error ? err.message : 'app not found');
      return;
    }
    const id = url.searchParams.get('id') || `${kind}_${randomBytes(4).toString('hex')}`;
    const runtimeUrl = (url.searchParams.get('url') || '').replace(/\/+$/, '');
    const now = Date.now();
    const existing = this.conns.get(id);
    if (existing) {
      this.conns.delete(id);
      try {
        existing.ws.close(1000, 'replaced');
      } catch {
        // ignore
      }
    }
    const conn: Conn = {
      info: { id, appKey, kind, url: runtimeUrl, connectedAt: now, lastSeen: now, stats: {} },
      ws,
    };
    this.conns.set(id, conn);
    console.log(`[runtime] ${kind} 已连接: ${id} (${appKey})${runtimeUrl ? ` ${runtimeUrl}` : ''}`);

    this.send(ws, { type: 'package', package: pkg });

    ws.on('message', (raw) => {
      conn.info.lastSeen = Date.now();
      let msg: any;
      try {
        msg = JSON.parse(String(raw));
      } catch {
        return;
      }
      if (!msg || typeof msg !== 'object') return;
      if (msg.type === 'rpc-result') {
        const pending = this.pending.get(String(msg.id ?? ''));
        if (!pending) return;
        this.pending.delete(String(msg.id ?? ''));
        clearTimeout(pending.timer);
        if (msg.ok) pending.resolve(msg.result);
        else pending.reject(new PlatformError(500, String(msg.error ?? '运行时调用失败')));
        return;
      }
      if (msg.type === 'status') {
        conn.info.stats = msg.stats && typeof msg.stats === 'object' ? msg.stats : {};
        return;
      }
      if (msg.type === 'ping') {
        this.send(ws, { type: 'pong' });
      }
    });

    ws.on('close', () => {
      if (this.conns.get(id) === conn) this.conns.delete(id);
      console.log(`[runtime] ${kind} 已断开: ${id} (${appKey})`);
      for (const [rpcId, pending] of this.pending) {
        if (pending.runtimeId === id) {
          clearTimeout(pending.timer);
          this.pending.delete(rpcId);
          pending.reject(new PlatformError(503, '运行时连接已断开'));
        }
      }
    });

    ws.on('error', () => {
      // close handler cleans up
    });
  }

  list(filter: { kind?: string; appKey?: string } = {}): RuntimeInfo[] {
    return [...this.conns.values()]
      .map((conn) => structuredClone(conn.info))
      .filter((info) => (!filter.kind || info.kind === filter.kind) && (!filter.appKey || info.appKey === filter.appKey))
      .sort((a, b) => a.connectedAt - b.connectedAt);
  }

  broadcastPackage(): void {
    for (const conn of this.conns.values()) {
      try {
        this.send(conn.ws, { type: 'package', package: this.snapshot.packageForApp(conn.info.appKey) });
      } catch {
        // app may no longer exist; runtime will reconnect
      }
    }
  }

  has(appKey: string, kind: RuntimeKind): boolean {
    return [...this.conns.values()].some((conn) => conn.info.appKey === appKey && conn.info.kind === kind);
  }

  async rpc(appKey: string, kind: RuntimeKind, method: string, params: unknown): Promise<unknown> {
    const conn = [...this.conns.values()]
      .filter((item) => item.info.appKey === appKey && item.info.kind === kind)
      .sort((a, b) => b.info.connectedAt - a.info.connectedAt)[0];
    if (!conn) {
      const label = kind === 'frontend' ? '前端' : '后端';
      throw new PlatformError(503, `未连接${label}运行时${appKey ? `: ${appKey}` : ''}`);
    }
    if (conn.ws.readyState !== WebSocket.OPEN) {
      throw new PlatformError(503, '运行时连接不可用');
    }
    const id = `rpc_${randomBytes(6).toString('hex')}`;
    return await new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new PlatformError(504, '运行时调用超时'));
      }, 60000);
      this.pending.set(id, { resolve, reject, timer, runtimeId: conn.info.id });
      this.send(conn.ws, { type: 'rpc', id, method, params });
    });
  }

  close(): void {
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer);
      pending.reject(new PlatformError(503, '平台正在关闭'));
    }
    this.pending.clear();
    for (const conn of this.conns.values()) {
      try {
        conn.ws.close(1001, 'platform closing');
      } catch {
        // ignore
      }
    }
    this.conns.clear();
    this.wss.close();
  }
}
