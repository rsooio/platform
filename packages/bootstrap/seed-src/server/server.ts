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
import { SelfCodeService } from './selfcode.ts';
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
  if (store.list('app').length === 0) seedStore(store);
  ensureApps(store);
  ensureAppScripts(store);
  ensureBootstraps(store);
  const db = new Db(path.join(dataDir, 'db.json'), store);
  seedDb(db);

  const snapshots = new SnapshotService(store, dataDir);
  snapshots.refreshWorking();
  const hub = new RuntimeHub(snapshots);
  const selfcode = new SelfCodeService(store, dataDir);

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

  const app = new Hono();

  app.onError((err, c) => {
    const status = errorStatus(err);
    if (status >= 500) console.error(err);
    return c.json({ error: errorMessage(err) }, status as 400);
  });

  // ---------- 数据中心 ----------
  app.get('/__platform/data', (c) => {
    const type = c.req.query('type') as RecordType | undefined;
    return c.json({ records: store.list(type || undefined).filter((rec) => rec.type !== 'platform') });
  });

  app.post('/__platform/data', async (c) => {
    const input = await readBodyOptional(c);
    if (!input || typeof input !== 'object') throw new PlatformError(400, '请求体格式错误');
    const record = store.save(input as any);
    if (record.type === 'app') ensureAppScripts(store);
    return c.json({ record });
  });

  app.delete('/__platform/data/:id', (c) => {
    const removed = store.remove(c.req.param('id'));
    if (removed.type === 'model') db.drop(removed.appKey || '', removed.name);
    return c.json({ ok: true });
  });

  // ---------- 快照 ----------
  app.get('/__platform/snapshots', (c) => c.json(snapshots.listSnapshots()));

  app.post('/__platform/snapshots', async (c) => {
    const payload = ((await readBodyOptional(c)) ?? {}) as any;
    const snapshot = snapshots.createSnapshot({
      name: typeof payload.name === 'string' ? payload.name : undefined,
      message: typeof payload.message === 'string' ? payload.message : undefined,
    });
    hub.broadcastPackage();
    broadcastEvents();
    return c.json({ snapshot });
  });

  app.patch('/__platform/snapshots/:id', async (c) => {
    const payload = ((await readBodyOptional(c)) ?? {}) as any;
    const snapshot = snapshots.renameSnapshot(c.req.param('id'), String(payload.name ?? ''));
    hub.broadcastPackage();
    broadcastEvents();
    return c.json({ snapshot });
  });

  app.delete('/__platform/snapshots/:id', (c) => {
    const snapshot = snapshots.removeSnapshot(c.req.param('id'));
    hub.broadcastPackage();
    broadcastEvents();
    return c.json({ ok: true, snapshot });
  });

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

  // ---------- 运行时接口（WS 连接、配置包、快照脚本） ----------
  app.get('/__platform/runtimes', (c) =>
    c.json({
      runtimes: hub.list({
        ...(c.req.query('kind') ? { kind: c.req.query('kind') } : {}),
        ...(c.req.query('appKey') ? { appKey: c.req.query('appKey') } : {}),
      }),
    }),
  );

  app.get('/__platform/runtime/package/:appKey', (c) => c.json(snapshots.packageForApp(c.req.param('appKey'))));
  app.get('/__platform/runtime/snapshots/:hash', (c) => c.json(snapshots.getSnapshotBundle(c.req.param('hash'))));

  // 后台调试运行：转发给已连接的后端运行时，平台内不再执行用户代码
  app.post('/__platform/exec', async (c) => {
    const payload = (await readBodyOptional(c)) as any;
    if (!payload || typeof payload !== 'object') throw new PlatformError(400, '请求体格式错误');
    let appKey = typeof payload.appKey === 'string' ? payload.appKey.trim() : '';
    if (!appKey && typeof payload.recordId === 'string' && payload.recordId) {
      appKey = store.get(payload.recordId)?.appKey ?? '';
    }
    if (!appKey) throw new PlatformError(400, '缺少 appKey');
    getAppRecord(appKey);
    payload.appKey = appKey;
    const result = await hub.rpc(appKey, 'backend', 'exec', payload);
    return c.json(result ?? { ok: false, error: '运行时未返回结果', durationMs: 0 });
  });

  // 定时任务配置（调度与执行由后端运行时负责）
  app.get('/__platform/crons', (c) =>
    c.json({
      jobs: store.list('cron').map((rec) => ({
        id: rec.id,
        name: rec.name,
        schedule: String(rec.config?.schedule ?? ''),
        enabled: rec.config?.enabled !== false,
        running: false,
      })),
    }),
  );

  // ---------- 自动生成部署配置 ----------
  app.get('/__platform/deploy/:appKey', (c) => {
    const appRec = getAppRecord(c.req.param('appKey'));
    const appKey = appRec.name;
    const platformUrl = (c.req.query('platformUrl') || `http://127.0.0.1:${port}`).replace(/\/+$/, '');
    const runtimeUrl = (c.req.query('runtimeUrl') || 'http://127.0.0.1:4100').replace(/\/+$/, '');
    const runtimeEnv = [
      `PLATFORM_URL=${platformUrl}`,
      `APP_KEY=${appKey}`,
      'HOST=127.0.0.1',
      'PORT=4100',
      `PUBLIC_URL=${runtimeUrl}`,
    ].join('\n');
    const dockerCompose = `services:
  platform:
    image: node:24-alpine
    working_dir: /app
    volumes:
      - .:/app
    command: sh -c "npm install && npm run build && npm start"
    ports:
      - "3000:3000"
    environment:
      HOST: 0.0.0.0
      PORT: "3000"
  runtime-${appKey}:
    image: node:24-alpine
    working_dir: /app
    volumes:
      - .:/app
    command: npm run start:runtime
    depends_on:
      - platform
    ports:
      - "4100:4100"
    environment:
      PLATFORM_URL: http://platform:3000
      APP_KEY: ${appKey}
      HOST: 0.0.0.0
      PORT: "4100"
      PUBLIC_URL: http://runtime-${appKey}:4100
`;
    return c.json({
      appKey,
      config: { runtimeEnv, dockerCompose },
    });
  });

  // ---------- 共享数据库的数据 API（供运行时调用；按后端应用区分） ----------
  app.get('/__data/:appKey/:model', (c) => c.json({ rows: db.rows(c.req.param('appKey'), c.req.param('model')) }));

  app.get('/__data/:appKey/:model/:id', (c) => {
    const collection = db.collection(c.req.param('appKey'), c.req.param('model'));
    const row = collection.get(c.req.param('id'));
    if (!row) throw new PlatformError(404, '记录不存在');
    return c.json({ row });
  });

  app.post('/__data/:appKey/:model', async (c) => {
    const payload = await readBodyOptional(c);
    if (payload !== undefined && (typeof payload !== 'object' || payload === null || Array.isArray(payload))) {
      throw new PlatformError(400, '请求体必须是 JSON 对象');
    }
    return c.json({ row: db.create(c.req.param('appKey'), c.req.param('model'), (payload as any) ?? {}) });
  });

  app.patch('/__data/:appKey/:model/:id', async (c) => {
    const payload = await readBodyOptional(c);
    if (payload !== undefined && (typeof payload !== 'object' || payload === null || Array.isArray(payload))) {
      throw new PlatformError(400, '请求体必须是 JSON 对象');
    }
    return c.json({
      row: db.update(c.req.param('appKey'), c.req.param('model'), c.req.param('id'), (payload as any) ?? {}),
    });
  });

  app.delete('/__data/:appKey/:model/:id', (c) => {
    const removed = db.remove(c.req.param('appKey'), c.req.param('model'), c.req.param('id'));
    if (!removed) throw new PlatformError(404, '记录不存在');
    return c.json({ ok: true });
  });

  // ---------- 数据库管理（后台） ----------
  app.get('/__platform/db/:appKey/:model/rows', (c) => {
    const appKey = c.req.param('appKey');
    const model = c.req.param('model');
    const record = store.list('model').find((rec) => rec.appKey === appKey && rec.name === model);
    if (!record) throw new PlatformError(404, `数据模型不存在: ${appKey}/${model}`);
    return c.json({ model: record, rows: db.rows(appKey, model) });
  });

  app.post('/__platform/db/:appKey/:model/rows', async (c) => {
    const appKey = c.req.param('appKey');
    const model = c.req.param('model');
    const payload = (await readBodyOptional(c)) as any;
    if (!payload || typeof payload !== 'object') throw new PlatformError(400, '请求体格式错误');
    if (typeof payload.id === 'string' && payload.id) {
      return c.json({ row: db.update(appKey, model, payload.id, payload) });
    }
    return c.json({ row: db.create(appKey, model, payload) });
  });

  app.delete('/__platform/db/:appKey/:model/rows/:id', (c) => {
    db.remove(c.req.param('appKey'), c.req.param('model'), c.req.param('id'));
    return c.json({ ok: true });
  });

  // ---------- 平台自身代码 ----------
  app.get('/__platform/self-code', (c) =>
    c.json({
      files: selfcode.files(),
      snapshot: selfcode.snapshot(),
    }),
  );

  app.post('/__platform/self-code', async (c) => {
    const payload = (await readBodyOptional(c)) as any;
    if (!payload || typeof payload.name !== 'string') throw new PlatformError(400, '缺少 name');
    const result = await selfcode.save(payload.name, typeof payload.code === 'string' ? payload.code : '');
    return c.json(result);
  });

  app.post('/__platform/self-code/rebuild', async (c) => c.json(await selfcode.rebuild()));

  // ---------- 管理后台（动态 ESM + import map，无本地构建产物） ----------
  app.get('/admin', (c) => c.html(selfcode.adminHtml()));
  app.get('/admin/', (c) => c.html(selfcode.adminHtml()));
  app.get('/admin/app.js', (c) =>
    c.body(selfcode.adminCode(), 200, {
      'Content-Type': 'text/javascript; charset=utf-8',
      'Cache-Control': 'no-cache',
    }),
  );
  app.get('/admin/*', (c) => c.html(selfcode.adminHtml()));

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
    selfcode,
    close: () => {
      hub.close();
      server.close();
    },
  };
}
