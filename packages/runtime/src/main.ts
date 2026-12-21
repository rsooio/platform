import { randomBytes } from 'node:crypto';
import { Hono } from 'hono';
import { serve } from '@hono/node-server';
import WebSocket from 'ws';
import * as cron from 'node-cron';
import { RuntimeEngine } from './engine.ts';
import { RuntimeError, errorMessage, errorStatus, evalContextFromHeaders, toJsonSafe } from './core.ts';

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

let scheduledJobs: Array<{ id: string; schedule: string; task: ReturnType<typeof cron.schedule> }> = [];

function stopCrons(): void {
  for (const job of scheduledJobs) {
    try {
      void job.task.stop();
    } catch {
      // ignore
    }
  }
  scheduledJobs = [];
}

function syncCrons(): void {
  stopCrons();
  for (const job of engine.workingCrons()) {
    if (!job.enabled || !job.schedule || !cron.validate(job.schedule)) continue;
    const task = cron.schedule(job.schedule, () => {
      void engine
        .invokeCronById(job.id, { user: null, tenant: null, headers: {}, trigger: 'cron' })
        .catch((err) => console.error(`[runtime] 定时任务 ${job.name} 执行失败:`, errorMessage(err)));
    });
    scheduledJobs.push({ id: job.id, schedule: job.schedule, task });
  }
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
  syncCrons();
  sendStatus();
};
syncCrons();

const app = new Hono();

app.onError((err, c) => {
  const status = errorStatus(err);
  if (status >= 500) console.error(err);
  return c.json({ error: errorMessage(err) }, status as 400);
});

app.use('*', async (c, next) => {
  c.header('Access-Control-Allow-Origin', '*');
  c.header('Access-Control-Allow-Headers', 'content-type,x-user,x-tenant,x-platform-user,x-platform-tenant');
  c.header('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS');
  if (c.req.method.toUpperCase() === 'OPTIONS') return c.body(null, 204);
  await next();
});

app.get('/healthz', (c) => c.json({ ok: true, appKey, runtimeId }));
app.get('/__runtime/status', (c) => c.json({ ...engine.status(), runtimeId, appKey }));

app.all('*', async (c) => {
  const method = c.req.method.toUpperCase();
  const url = new URL(c.req.url);
  const headers = Object.fromEntries(c.req.raw.headers.entries());
  const evalContext = evalContextFromHeaders(headers, {});
  const query: Record<string, string> = {};
  url.searchParams.forEach((value, key) => {
    query[key] = value;
  });
  let body: unknown;
  if (method !== 'GET' && method !== 'HEAD') {
    const text = await c.req.text();
    if (text.trim()) {
      try {
        body = JSON.parse(text);
      } catch {
        throw new RuntimeError(400, '请求体不是合法的 JSON');
      }
    }
  }
  const result = await engine.invokeHttp({
    method,
    path: url.pathname,
    query,
    headers,
    body,
    evalContext,
  });
  if (result === undefined) return c.body(null, 204);
  return c.json(toJsonSafe(result) as any);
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
  stopCrons();
  engine.close();
  try {
    ws?.close();
  } catch {
    // ignore
  }
  server.close();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
