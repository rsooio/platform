import path from 'node:path';
import { readFile, stat } from 'node:fs/promises';
import { Hono } from 'hono';
import type { Context } from 'hono';
import { serve } from '@hono/node-server';
import { Store } from './store.ts';
import { Db } from './db.ts';
import { ensureApps, seedDb, seedStore } from './seed.ts';
import { ensureAppScripts, ensureBootstraps } from './scripts.ts';
import { SnapshotService } from './snapshot.ts';
import { RuntimeHub } from './runtimes.ts';
import { createRequire } from 'node:module';
import { renderAdminHtml, renderAdminRuntime } from './admin-html.ts';
import { PlatformError, errorMessage, errorStatus } from './types.ts';
import type { RecordType } from './types.ts';

export interface PlatformOptions {
  port?: number;
  host?: string;
  dataDir?: string;
  clientDist?: string;
}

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

interface StaticFile {
  data: Buffer;
  type: string;
}

async function loadStatic(baseDir: string, relPath: string): Promise<StaticFile | null> {
  let clean: string;
  try {
    clean = decodeURIComponent(relPath);
  } catch {
    return null;
  }
  if (!clean || clean.includes('\0')) return null;
  const full = path.resolve(baseDir, clean);
  if (full !== baseDir && !full.startsWith(baseDir + path.sep)) return null;
  try {
    const info = await stat(full);
    if (!info.isFile()) return null;
    return { data: await readFile(full), type: MIME[path.extname(full).toLowerCase()] ?? 'application/octet-stream' };
  } catch {
    return null;
  }
}

function fileResponse(c: Context, file: StaticFile) {
  return c.body(new Uint8Array(file.data), 200, {
    'Content-Type': file.type,
    'Cache-Control': 'no-cache',
  });
}

async function serveIndex(c: Context, distDir: string) {
  try {
    const html = await readFile(path.join(distDir, 'index.html'), 'utf8');
    return c.html(html);
  } catch {
    return c.html(
      '<!doctype html><meta charset="utf-8"><title>Platform</title><body style="font-family:system-ui;padding:40px;line-height:1.7"><h2>前端尚未构建</h2><p>请在项目根目录运行 <code>npm run build</code>，然后刷新此页面。</p></body>',
      503,
    );
  }
}

async function readBodyOptional(c: Context): Promise<unknown> {
  const text = await c.req.text();
  if (!text.trim()) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    throw new PlatformError(400, '请求体不是合法的 JSON');
  }
}

export async function startPlatform(options: PlatformOptions = {}) {
  const port = options.port ?? Number(process.env.PORT || 3000);
  const host = options.host ?? process.env.HOST ?? '127.0.0.1';
  const dataDir = options.dataDir ?? process.env.DATA_DIR ?? path.resolve(process.cwd(), 'data');
  const clientDist = options.clientDist ?? path.resolve(process.cwd(), 'packages/client/dist');

  const store = new Store(path.join(dataDir, 'store.json'));
  const userApps = store.list('app').filter((appRec) => appRec.name !== 'platform' && appRec.name !== 'runtime');
  if (userApps.length === 0) seedStore(store);
  ensureApps(store);
  ensureAppScripts(store);
  ensureBootstraps(store);
  const db = new Db(path.join(dataDir, 'db.json'), store);
  seedDb(db);

  const snapshots = new SnapshotService(store, dataDir);
  snapshots.refreshWorking();
  const hub = new RuntimeHub(snapshots);

  const sseClients = new Set<(data: { version: string }) => void>();
  const eventsVersion = () => {
    const working = snapshots.getWorking().root;
    const list = snapshots.listSnapshots().snapshots;
    return `${working}:${list.map((item) => `${item.id}:${item.name}:${item.hash}`).join(',')}`;
  };
  const broadcastEvents = () => {
    const version = eventsVersion();
    for (const client of sseClients) client({ version });
  };

  store.onChange(() => {
    try {
      snapshots.refreshWorking();
      hub.broadcastPackage();
      broadcastEvents();
    } catch (err) {
      console.error('[snapshot] 重建失败:', err);
    }
  });

  const getAppRecord = (appKey: string) => {
    const rec = store.find('app', appKey);
    if (!rec) throw new PlatformError(404, `应用不存在: ${appKey}`);
    return rec;
  };

  const hostRequire = createRequire(path.join(process.cwd(), 'package.json'));
  const platformModuleCache = new Map<string, { exports: any }>();

  const loadPlatformModule = (hash: string, manifest: any): any => {
    const cached = platformModuleCache.get(hash);
    if (cached) return cached.exports;
    const object = snapshots.getCodeObject(hash);
    if (object.error) throw new PlatformError(500, `${object.name} 编译失败: ${object.error}`);
    const mod = { exports: {} as any };
    platformModuleCache.set(hash, mod);
    const localRequire = (spec: string): any => {
      const target = manifest.graph?.[hash]?.[spec];
      if (target) return loadPlatformModule(target, manifest);
      try {
        return hostRequire(spec);
      } catch {
        throw new PlatformError(500, `平台接口无法解析模块依赖 "${spec}"（来自 ${object.name}）`);
      }
    };
    try {
      const fn = new Function(
        'exports',
        'require',
        'module',
        '__filename',
        `${object.code}\n//# sourceURL=platform/${object.name}`,
      );
      fn(mod.exports, localRequire, mod, object.name);
    } catch (err) {
      platformModuleCache.delete(hash);
      throw err;
    }
    return mod.exports;
  };

  const matchPlatformPath = (pattern: string, pathname: string): Record<string, string> | null => {
    const patternSegs = pattern.split('/').filter(Boolean);
    const pathSegs = pathname.split('/').filter(Boolean);
    const wildcard = patternSegs[patternSegs.length - 1] === '*';
    if (wildcard) patternSegs.pop();
    if (wildcard ? pathSegs.length < patternSegs.length : patternSegs.length !== pathSegs.length) {
      return null;
    }
    const params: Record<string, string> = {};
    for (let i = 0; i < patternSegs.length; i += 1) {
      const expected = patternSegs[i]!;
      let actual: string;
      try {
        actual = decodeURIComponent(pathSegs[i]!);
      } catch {
        actual = pathSegs[i]!;
      }
      if (expected.startsWith(':')) {
        if (!actual) return null;
        params[expected.slice(1)] = actual;
      } else if (expected !== actual) {
        return null;
      }
    }
    if (wildcard) {
      params['*'] = pathSegs
        .slice(patternSegs.length)
        .map((seg) => {
          try {
            return decodeURIComponent(seg);
          } catch {
            return seg;
          }
        })
        .join('/');
    }
    return params;
  };

  const app = new Hono();

  app.onError((err, c) => {
    const status = errorStatus(err);
    if (status >= 500) console.error(err);
    return c.json({ error: errorMessage(err) }, status as 400);
  });

  // ---------- 平台应用接口（由 platform 应用的 endpoint 记录分发） ----------
  app.all('*', async (c, next) => {
    const method = c.req.method.toUpperCase();
    const url = new URL(c.req.url);
    const pathname = url.pathname;
    const manifest = snapshots.getWorking().manifest as any;
    const endpoints: any[] = manifest.apps?.platform?.endpoints ?? [];
    let matched: any = null;
    let params: Record<string, string> | null = null;
    for (const ep of endpoints) {
      if (String(ep.method).toUpperCase() !== method) continue;
      const candidate = matchPlatformPath(String(ep.path), pathname);
      if (candidate) {
        matched = ep;
        params = candidate;
        break;
      }
    }
    if (!matched || !params) {
      await next();
      return;
    }

    let body: unknown = undefined;
    if (method !== 'GET' && method !== 'HEAD') {
      const text = await c.req.text();
      if (text.trim()) {
        try {
          body = JSON.parse(text);
        } catch {
          throw new PlatformError(400, '请求体不是合法的 JSON');
        }
      }
    }

    const query = Object.fromEntries(url.searchParams.entries());
    const entryExports = loadPlatformModule(matched.entry, manifest);
    const handler =
      typeof entryExports === 'function'
        ? entryExports
        : entryExports?.default ?? entryExports?.main;
    if (typeof handler !== 'function') {
      throw new PlatformError(500, `平台接口未导出处理函数: ${matched.name}`);
    }
    const result = await handler({
      method,
      path: pathname,
      params,
      query,
      body,
      store,
      db,
      snapshots,
      hub,
      broadcastEvents,
      port,
      getAppRecord,
    });
    if (result instanceof Response) return result;
    if (result === undefined) return c.body(null, 204);
    return c.json(result);
  });

  // ---------- 数据中心 ----------
  // ---------- 配置变更订阅（供浏览器端静态预览热刷新） ----------
  app.get('/__platform/events', () => {
    const encoder = new TextEncoder();
    let client: ((data: { version: string }) => void) | null = null;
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
        client({ version: eventsVersion() });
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

  // ---------- 管理后台（平台应用的 admin 前端页面由快照动态加载） ----------
  app.get('/admin', (c) => c.html(renderAdminHtml()));
  app.get('/admin/', (c) => c.html(renderAdminHtml()));
  app.get('/admin/runtime.js', (c) =>
    c.body(renderAdminRuntime(), 200, {
      'Content-Type': 'text/javascript; charset=utf-8',
      'Cache-Control': 'no-cache',
    }),
  );
  app.get('/admin/*', (c) => c.html(renderAdminHtml()));

  // ---------- 前端静态包与预览 shell（平台不再执行用户代码） ----------
  app.get('/assets/*', async (c) => {
    const rel = c.req.path.slice('/'.length);
    const file = await loadStatic(clientDist, rel);
    if (!file) throw new PlatformError(404, '文件不存在');
    return fileResponse(c, file);
  });

  app.get('/__preview/:appKey/:frontendKey', (c) => serveIndex(c, clientDist));
  app.get('/__preview/:appKey/:frontendKey/*', (c) => serveIndex(c, clientDist));

  app.all('*', (c) => {
    const method = c.req.method.toUpperCase();
    const pathname = new URL(c.req.url).pathname;
    if (pathname === '/') return c.redirect('/admin', 302);
    if (pathname === '/__platform' || pathname.startsWith('/__platform/')) {
      return c.json({ error: '接口不存在' }, 404);
    }
    return c.json({ error: `未找到: ${method} ${pathname}` }, 404);
  });

  const server = serve({ fetch: app.fetch, port, hostname: host }) as any;
  hub.attach(server);

  return {
    port,
    host,
    server,
    app,
    store,
    db,
    snapshots,
    hub,
    close: () => {
      hub.close();
      server.close();
    },
  };
}
