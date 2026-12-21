import path from 'node:path';
import fs from 'node:fs';
import { randomBytes } from 'node:crypto';
import { Hono } from 'hono';
import { serve } from '@hono/node-server';
import WebSocket from 'ws';

interface CodeObject {
  name: string;
  code: string;
  error?: string;
}

interface ManifestPage {
  id: string;
  name: string;
  route: string;
  title: string;
  entry: string;
}

interface ManifestFrontend {
  key: string;
  title: string;
  pages: ManifestPage[];
}

interface ManifestApp {
  key: string;
  title: string;
  dependencies: string[];
  frontends: ManifestFrontend[];
  endpoints: Array<{ id: string; name: string; method: string; path: string; entry: string }>;
  crons: Array<{ id: string; name: string; schedule: string; enabled: boolean; entry: string }>;
  models: Array<{ id: string; name: string; config: Record<string, any> }>;
  scripts: { flag: string; frontendBootstrap: string; serverBootstrap: string };
}

interface Manifest {
  modules: Record<string, string>;
  apps: Record<string, ManifestApp>;
  graph: Record<string, Record<string, string>>;
}

interface SnapshotBundle {
  hash: string;
  manifest: Manifest;
  objects: Record<string, CodeObject>;
}

interface SnapshotMeta {
  id: string;
  name: string;
  message?: string;
  hash: string;
  createdAt: number;
}

interface RuntimePackage {
  appKey: string;
  app: { key: string; title: string; dependencies: string[] };
  workingRoot: string;
  snapshots: SnapshotMeta[];
  scripts: ManifestApp['scripts'];
}

const port = Number(process.env.PORT || 4200);
const host = process.env.HOST || '127.0.0.1';
const platformUrl = (process.env.PLATFORM_URL || 'http://127.0.0.1:3000').replace(/\/+$/, '');
const appKey = process.env.APP_KEY || 'demo';
const runtimeId = process.env.RUNTIME_ID || `frontend_${randomBytes(4).toString('hex')}`;
const publicUrl = (process.env.PUBLIC_URL || `http://${host}:${port}`).replace(/\/+$/, '');

const distDir = path.resolve(import.meta.dirname, '../dist');

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.map': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
};

function loadStatic(relPath: string): { data: Buffer; type: string } | null {
  let clean: string;
  try {
    clean = decodeURIComponent(relPath);
  } catch {
    return null;
  }
  if (!clean || clean.includes('\0')) return null;
  const full = path.resolve(distDir, clean);
  if (full !== distDir && !full.startsWith(distDir + path.sep)) return null;
  try {
    if (!fs.statSync(full).isFile()) return null;
    return { data: fs.readFileSync(full), type: MIME[path.extname(full).toLowerCase()] ?? 'application/octet-stream' };
  } catch {
    return null;
  }
}

class FrontendRuntime {
  readonly appKey = appKey;
  pkg: RuntimePackage | null = null;
  bundles = new Map<string, SnapshotBundle>();

  async fetchJson(url: string): Promise<any> {
    const res = await fetch(url, { cache: 'no-store' });
    const text = await res.text();
    let data: any = null;
    if (text) {
      try {
        data = JSON.parse(text);
      } catch {
        data = null;
      }
    }
    if (!res.ok) throw new Error((data && data.error) || `平台请求失败 (${res.status})`);
    return data;
  }

  async init(): Promise<void> {
    const pkg = (await this.fetchJson(
      `${platformUrl}/__platform/runtime/package/${encodeURIComponent(appKey)}`,
    )) as RuntimePackage;
    await this.applyPackage(pkg);
  }

  async applyPackage(pkg: RuntimePackage): Promise<void> {
    this.pkg = pkg;
    await this.ensureBundle(pkg.workingRoot);
  }

  async ensureBundle(hash: string): Promise<SnapshotBundle> {
    const cached = this.bundles.get(hash);
    if (cached) return cached;
    const bundle = (await this.fetchJson(
      `${platformUrl}/__platform/runtime/snapshots/${encodeURIComponent(hash)}`,
    )) as SnapshotBundle;
    this.bundles.set(hash, bundle);
    return bundle;
  }

  private loadHashInBundle(bundle: SnapshotBundle, hash: string, cache: Map<string, any>): any {
    const cached = cache.get(hash);
    if (cached !== undefined) return cached;
    const object = bundle.objects[hash];
    if (!object) throw new Error(`快照缺少模块 ${hash.slice(0, 12)}`);
    if (object.error) throw new Error(`${object.name} 编译失败: ${object.error}`);
    const mod = { exports: {} as any };
    cache.set(hash, mod.exports);
    const localRequire = (spec: string): any => {
      if (spec === 'db') throw new Error('flag/bootstrap 脚本不能直接使用 db');
      const target = bundle.manifest.graph[hash]?.[spec];
      if (!target) throw new Error(`无法解析模块依赖 "${spec}"（来自 ${object.name}）`);
      return this.loadHashInBundle(bundle, target, cache);
    };
    const fn = new Function(
      'exports',
      'require',
      'module',
      'fetch',
      `${object.code}\n//# sourceURL=runtime/${object.name}`,
    );
    fn(mod.exports, localRequire, mod, globalThis.fetch.bind(globalThis));
    cache.set(hash, mod.exports);
    return mod.exports;
  }

  private async runScript(bundle: SnapshotBundle, hash: string, args: unknown[]): Promise<any> {
    const exports = this.loadHashInBundle(bundle, hash, new Map());
    const fn =
      typeof exports === 'function'
        ? exports
        : exports && typeof exports.default === 'function'
          ? exports.default
          : exports && typeof exports.main === 'function'
            ? exports.main
            : null;
    if (!fn) throw new Error('脚本未导出函数');
    return await fn(...args);
  }

  async selectSnapshot(evalContext: Record<string, unknown>): Promise<{ bundle: SnapshotBundle; hash: string }> {
    if (!this.pkg) throw new Error('运行时配置尚未加载');
    const working = await this.ensureBundle(this.pkg.workingRoot);
    const app = working.manifest.apps[this.appKey];
    if (!app) throw new Error(`快照中不存在应用: ${this.appKey}`);
    const raw = await this.runScript(working, app.scripts.flag, [{ ...evalContext, appKey: this.appKey }]);
    if (raw === null || raw === undefined || raw === '' || raw === 'latest' || raw === 'default' || raw === 'working') {
      return { bundle: working, hash: working.hash };
    }
    if (typeof raw !== 'string') throw new Error('flag 脚本必须返回快照名称、哈希或 id');
    const meta = this.pkg.snapshots.find((item) => item.name === raw || item.hash === raw || item.id === raw);
    if (meta) return { bundle: await this.ensureBundle(meta.hash), hash: meta.hash };
    if (/^[0-9a-f]{64}$/.test(raw)) return { bundle: await this.ensureBundle(raw), hash: raw };
    throw new Error(`flag 选中的快照不存在: ${raw}`);
  }

  workingManifest(): Manifest | null {
    if (!this.pkg) return null;
    return this.bundles.get(this.pkg.workingRoot)?.manifest ?? null;
  }
}

const runtime = new FrontendRuntime();

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
for (;;) {
  try {
    await runtime.init();
    break;
  } catch (err) {
    console.error(`[frontend] 拉取平台配置失败，2 秒后重试: ${err instanceof Error ? err.message : err}`);
    await sleep(2000);
  }
}
console.log(`[frontend] 已加载应用 ${appKey} 工作快照 ${runtime.pkg?.workingRoot.slice(0, 12)}`);

type SseClient = (data: { version: string }) => void;
const sseClients = new Set<SseClient>();
let version = runtime.pkg?.workingRoot ?? '';

function setVersion(next: string): void {
  version = next;
  for (const client of sseClients) client({ version });
}

function serveIndex(): Response | null {
  const file = loadStatic('index.html');
  if (!file) return null;
  return new Response(new Uint8Array(file.data), {
    status: 200,
    headers: { 'Content-Type': file.type, 'Cache-Control': 'no-cache' },
  });
}

const app = new Hono();

app.onError((err, c) => c.json({ error: err instanceof Error ? err.message : String(err) }, 500));

app.get('/healthz', (c) => c.json({ ok: true, appKey, runtimeId, version }));

app.get('/__runtime/status', (c) =>
  c.json({
    appKey,
    runtimeId,
    workingRoot: runtime.pkg?.workingRoot ?? null,
    snapshots: runtime.pkg?.snapshots.length ?? 0,
    bundles: runtime.bundles.size,
  }),
);

app.get('/__runtime/bootstrap', async (c) => {
  try {
    const requestedApp = c.req.query('app');
    if (requestedApp && requestedApp !== appKey) {
      return c.json({ error: `运行时仅服务应用 ${appKey}` }, 404);
    }
    const frontendKey = c.req.query('frontend') || '';
    const headers = Object.fromEntries(c.req.raw.headers.entries());
    const evalContext = {
      user: c.req.query('user') || headers['x-user'] || null,
      tenant: c.req.query('tenant') || headers['x-tenant'] || null,
      headers,
    };
    const selected = await runtime.selectSnapshot(evalContext);
    const manifest = selected.bundle.manifest;
    const appManifest = manifest.apps[appKey];
    if (!appManifest) return c.json({ error: `快照中不存在应用: ${appKey}` }, 404);
    const frontend = appManifest.frontends.find((item) => item.key === frontendKey);
    if (!frontend) return c.json({ error: `前端应用不存在: ${frontendKey}` }, 404);
    return c.json({
      app: { key: appManifest.key, title: appManifest.title },
      frontend: { key: frontend.key, title: frontend.title },
      snapshot: selected.hash,
      workingRoot: runtime.pkg?.workingRoot ?? selected.hash,
      evalContext: { user: evalContext.user, tenant: evalContext.tenant },
      pages: frontend.pages.map((page) => ({
        id: page.id,
        name: page.name,
        route: page.route,
        title: page.title,
        entry: page.entry,
      })),
      bootstrapHash: appManifest.scripts.frontendBootstrap,
      objects: selected.bundle.objects,
      graph: manifest.graph,
    });
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : String(err) }, 500);
  }
});

app.all('/__runtime/fetch/:targetAppKey/*', async (c) => {
  const targetAppKey = c.req.param('targetAppKey');
  const manifest = runtime.workingManifest();
  const appManifest = manifest?.apps[appKey];
  const targetManifest = manifest?.apps[targetAppKey];
  if (!manifest || !appManifest || !targetManifest) {
    return c.json({ error: `应用不存在: ${targetAppKey}` }, 404);
  }
  if (targetAppKey !== appKey && !appManifest.dependencies.includes(targetAppKey)) {
    return c.json({ error: `应用 ${appKey} 未依赖 ${targetAppKey}，无法访问` }, 403);
  }
  try {
    const runtimes = await runtime.fetchJson(
      `${platformUrl}/__platform/runtimes?kind=backend&appKey=${encodeURIComponent(targetAppKey)}`,
    );
    const backendUrl = (runtimes?.runtimes?.[0]?.url as string | undefined)?.replace(/\/+$/, '');
    if (!backendUrl) {
      return c.json({ error: `未连接后端运行时: ${targetAppKey}` }, 503);
    }
    const url = new URL(c.req.url);
    const match = url.pathname.match(/^\/__runtime\/fetch\/[^/]+(\/.*)?$/);
    const targetPath = match && match[1] ? match[1] : '/';
    const method = c.req.method.toUpperCase();
    const headers = new Headers();
    c.req.raw.headers.forEach((value, key) => {
      if (key === 'host' || key === 'connection' || key === 'content-length') return;
      headers.set(key, value);
    });
    const body = method === 'GET' || method === 'HEAD' ? undefined : await c.req.arrayBuffer();
    const res = await fetch(`${backendUrl}${targetPath}${url.search}`, {
      method,
      headers,
      ...(body !== undefined ? { body: new Uint8Array(body) } : {}),
    });
    const buffer = await res.arrayBuffer();
    return c.body(new Uint8Array(buffer), res.status as any, {
      'Content-Type': res.headers.get('content-type') || 'application/json; charset=utf-8',
    });
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : String(err) }, 502);
  }
});

app.get('/__runtime/events', () => {
  const encoder = new TextEncoder();
  let client: SseClient | null = null;
  let timer: ReturnType<typeof setInterval> | null = null;
  const stream = new ReadableStream({
    start(controller) {
      client = (data) => {
        try {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(data)}\n\n`));
        } catch {
          // ignore
        }
      };
      sseClients.add(client);
      client({ version });
      timer = setInterval(() => {
        try {
          controller.enqueue(encoder.encode(': ping\n\n'));
        } catch {
          // ignore
        }
      }, 15000);
    },
    cancel() {
      if (client) sseClients.delete(client);
      if (timer) clearInterval(timer);
    },
  });
  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
    },
  });
});

function shellResponse(): Response {
  const index = serveIndex();
  if (index) return index;
  return new Response(
    '<!doctype html><meta charset="utf-8"><title>Frontend Runtime</title><body style="font-family:system-ui;padding:40px"><h2>前端运行时尚未构建</h2><p>请在项目根目录运行 <code>npm run build</code>。</p></body>',
    { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8' } },
  );
}

app.get('/__preview/:appKey/:frontendKey', () => shellResponse());
app.get('/__preview/:appKey/:frontendKey/*', () => shellResponse());

app.get('/assets/*', (c) => {
  const rel = c.req.path.slice('/'.length);
  const file = loadStatic(rel);
  if (!file) return c.json({ error: '文件不存在' }, 404);
  return c.body(new Uint8Array(file.data), 200, {
    'Content-Type': file.type,
    'Cache-Control': 'no-cache',
  });
});

app.get('/', (c) => c.json({ ok: true, runtime: 'frontend', appKey, docs: '/__preview/<appKey>/<frontendKey>/' }));
app.all('*', (c) => c.json({ error: `未找到: ${c.req.method} ${c.req.path}` }, 404));

const server = serve({ fetch: app.fetch, port, hostname: host });

let ws: WebSocket | null = null;
function sendStatus(): void {
  if (ws && ws.readyState === WebSocket.OPEN) {
    try {
      ws.send(
        JSON.stringify({
          type: 'status',
          stats: {
            appKey,
            workingRoot: runtime.pkg?.workingRoot ?? null,
            snapshots: runtime.pkg?.snapshots.length ?? 0,
            bundles: runtime.bundles.size,
          },
        }),
      );
    } catch {
      // ignore
    }
  }
}

function connectWs(): void {
  const wsBase = platformUrl.replace(/^http/i, 'ws');
  const url = `${wsBase}/__platform/runtime/ws?appKey=${encodeURIComponent(appKey)}&kind=frontend&id=${encodeURIComponent(runtimeId)}&url=${encodeURIComponent(publicUrl)}`;
  const socket = new WebSocket(url);
  ws = socket;
  socket.on('open', () => {
    console.log(`[frontend] 已连接平台 ${platformUrl}`);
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
          await runtime.applyPackage(msg.package);
          setVersion(runtime.pkg?.workingRoot ?? '');
          sendStatus();
        } catch (err) {
          console.error('[frontend] 更新配置包失败:', err instanceof Error ? err.message : err);
        }
      }
    })();
  });
  socket.on('close', () => {
    console.log('[frontend] 平台连接断开，2 秒后重连');
    if (ws === socket) ws = null;
    setTimeout(connectWs, 2000);
  });
  socket.on('error', () => {
    // close handler reconnects
  });
}

connectWs();
const statusTimer = setInterval(() => sendStatus(), 2000);
statusTimer.unref?.();

console.log(`Frontend 前端运行时已启动: ${publicUrl}（应用 ${appKey}）`);

const shutdown = () => {
  clearInterval(statusTimer);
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
