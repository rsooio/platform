import { randomBytes } from 'node:crypto';
import { Hono } from 'hono';
import { serve } from '@hono/node-server';
import WebSocket from 'ws';
import * as cron from 'node-cron';
import { RuntimeEngine } from './engine.ts';
import type { CronEventSystem } from './engine.ts';
import { RuntimeError, errorMessage, errorStatus, evalContextFromHeaders } from './core.ts';

export default async function bootstrap() {
const port = Number(process.env.PORT || 4100);
const host = process.env.HOST || '127.0.0.1';
const platformUrl = (process.env.PLATFORM_URL || 'http://127.0.0.1:3000').replace(/\/+$/, '');
const appKey = process.env.APP_KEY || 'demo';
const runtimeId = process.env.RUNTIME_ID || `backend_${randomBytes(4).toString('hex')}`;
const publicUrl = (process.env.PUBLIC_URL || `http://${host}:${port}`).replace(/\/+$/, '');

const engine = new RuntimeEngine(platformUrl, appKey);
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

for (;;) {
  try {
    await engine.init();
    break;
  } catch (err) {
    console.error(`[runtime] 拉取平台配置失败，2 秒后重试: ${errorMessage(err)}`);
    await sleep(2000);
  }
}
console.log(`[runtime] 已加载应用 ${appKey} 工作快照 ${engine.pkg?.workingRoot.slice(0, 12)}`);

class NodeCronEvents implements CronEventSystem {
  private tasks: Array<{ stop: () => void }> = [];

  schedule(expression: string, handler: () => unknown): { stop: () => void } {
    if (!cron.validate(expression)) throw new RuntimeError(500, `Cron 表达式无效: ${expression}`);
    const task = cron.schedule(expression, () => {
      Promise.resolve(handler()).catch((err) => {
        console.error(`[runtime ${appKey}] 定时任务执行失败:`, errorMessage(err));
      });
    });
    const entry = {
      stop: () => {
        try {
          void task.stop();
        } catch {
          // ignore
        }
      },
    };
    this.tasks.push(entry);
    return entry;
  }

  clear(): void {
    for (const task of this.tasks) task.stop();
    this.tasks = [];
  }
}

const cronEvents = new NodeCronEvents();
let cronSyncChain: Promise<void> = Promise.resolve();

function requestCronSync(): Promise<void> {
  cronSyncChain = cronSyncChain
    .then(async () => {
      cronEvents.clear();
      await engine.syncCrons(cronEvents);
    })
    .catch((err) => {
      cronEvents.clear();
      console.error('[runtime] 同步定时任务失败:', errorMessage(err));
    });
  return cronSyncChain;
}

let ws: WebSocket | null = null;

function sendStatus(): void {
  if (ws && ws.readyState === WebSocket.OPEN) {
    try {
      ws.send(JSON.stringify({ type: 'status', stats: engine.status() }));
    } catch {
      // ignore
    }
  }
}

engine.onChange = () => {
  void requestCronSync();
  sendStatus();
};
await requestCronSync();

const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'content-type,x-user,x-tenant,x-platform-user,x-platform-tenant',
  'Access-Control-Allow-Methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS',
};

const app = new Hono();

app.onError((err, c) => {
  const status = errorStatus(err);
  if (status >= 500) console.error(err);
  return c.json({ error: errorMessage(err) }, status as 400);
});

app.use('*', async (c, next) => {
  if (c.req.method.toUpperCase() === 'OPTIONS') {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }
  await next();
});

app.get('/healthz', (c) => c.json({ ok: true, appKey, runtimeId }));
app.get('/__runtime/status', (c) => c.json({ ...engine.status(), runtimeId, appKey }));

app.all('*', async (c) => {
  const headers = Object.fromEntries(c.req.raw.headers.entries());
  const evalContext = evalContextFromHeaders(headers, {});
  const response = await engine.handleHttpRequest(c.req.raw, evalContext);
  const outHeaders = new Headers(response.headers);
  for (const [key, value] of Object.entries(CORS_HEADERS)) outHeaders.set(key, value);
  return new Response(response.body, { status: response.status, headers: outHeaders });
});

async function handleRpc(msg: any): Promise<unknown> {
  if (msg.method === 'exec') return await engine.invokeExec(msg.params);
  if (msg.method === 'status') return engine.status();
  throw new RuntimeError(404, `未知 RPC 方法: ${String(msg.method)}`);
}

function connectWs(): void {
  const wsBase = platformUrl.replace(/^http/i, 'ws');
  const url = `${wsBase}/__platform/runtime/ws?appKey=${encodeURIComponent(appKey)}&kind=backend&id=${encodeURIComponent(runtimeId)}&url=${encodeURIComponent(publicUrl)}`;
  const socket = new WebSocket(url);
  ws = socket;
  socket.on('open', () => {
    console.log(`[runtime] 已连接平台 ${platformUrl}`);
    sendStatus();
  });
  socket.on('message', (raw) => {
    void (async () => {
      let msg: any;
      try {
        msg = JSON.parse(String(raw));
      } catch {
        return;
      }
      if (!msg || typeof msg !== 'object') return;
      if (msg.type === 'package') {
        try {
          await engine.applyPackage(msg.package);
          sendStatus();
        } catch (err) {
          console.error('[runtime] 更新配置包失败:', errorMessage(err));
        }
        return;
      }
      if (msg.type === 'rpc') {
        try {
          const result = await handleRpc(msg);
          if (socket.readyState === WebSocket.OPEN) {
            socket.send(JSON.stringify({ type: 'rpc-result', id: msg.id, ok: true, result }));
          }
        } catch (err) {
          if (socket.readyState === WebSocket.OPEN) {
            socket.send(JSON.stringify({ type: 'rpc-result', id: msg.id, ok: false, error: errorMessage(err) }));
          }
        }
      }
    })();
  });
  socket.on('close', () => {
    console.log('[runtime] 平台连接断开，2 秒后重连');
    if (ws === socket) ws = null;
    setTimeout(connectWs, 2000);
  });
  socket.on('error', () => {
    // close handler reconnects
  });
}

const server = serve({ fetch: app.fetch, port, hostname: host });
connectWs();

const statusTimer = setInterval(() => sendStatus(), 2000);
statusTimer.unref?.();

console.log(`Runtime 后端运行时已启动: ${publicUrl}（应用 ${appKey}）`);

  const shutdown = () => {
    clearInterval(statusTimer);
    cronEvents.clear();
    engine.close();
    try {
      ws?.close();
    } catch {
      // ignore
    }
    server.close();
  };
  return { host, port, close: shutdown };
}

